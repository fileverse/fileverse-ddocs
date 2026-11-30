import {
  Extension,
  Node,
  type AnyExtension,
  type JSONContent,
} from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Editor, ReactNodeViewRenderer } from '@tiptap/react';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { Pagination } from '../extensions/pagination';
import { mountExportStage, type ExportStageOptions } from './export-stage';
import { STAGE_HOST_ATTR } from './stage-host';
import { ExportStageError } from './stage-ready';
import { stubLayout } from './test-layout';

// jsdom gives a detached document no stylesheet, so the real sanitiser returns
// ''. This stand-in keeps its contract: scope the rules.
vi.mock('../utils/sanitize-css', () => ({
  sanitizeCustomCss: (raw: string | undefined, scope: string) =>
    raw ? `${scope} ${raw}` : '',
}));

const headless = (schemaVersion: 1 | 2): AnyExtension[] =>
  getHeadlessExtensions({ schemaVersion }).filter(
    (e) => !e.name.toLowerCase().startsWith('collaboration'),
  );

// Read before any transaction, so no plugin has appended to it yet.
const toJSON = (html: string, schemaVersion: 1 | 2) => {
  const editor = new Editor({
    extensions: headless(schemaVersion),
    content: html,
    textDirection: 'auto',
  });
  const json = editor.getJSON();
  editor.destroy();
  return json;
};

const baseFor = (schemaVersion: 1 | 2, html = '<p>a</p>') => ({
  extensions: [...headless(schemaVersion), Pagination],
  content: toJSON(html, schemaVersion),
  schemaVersion,
});

const mount = (
  html = '<p>Hello</p>',
  extra: Partial<ExportStageOptions> = {},
) => mountExportStage({ ...baseFor(1, html), ...extra });

const hostLeft = () => document.querySelector(`[${STAGE_HOST_ATTR}]`);

describe('mountExportStage', () => {
  beforeEach(stubLayout);

  afterEach(() => {
    vi.unstubAllGlobals();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  it('mounts an inert, editable editor under a hidden host', async () => {
    const stage = await mount();
    expect(stage.host.parentElement).toBe(document.body);
    const pm = stage.host.querySelector('.ProseMirror') as HTMLElement;
    expect(pm.classList.contains('main-doc-editor')).toBe(true);
    expect(pm.getAttribute('data-schema-version')).toBe('1');
    expect(stage.editor.isEditable).toBe(true);
    expect(stage.placement.pageStarts.length).toBeGreaterThanOrEqual(1);
    stage.destroy();
  });

  it('destroy() removes the host and destroys the editor, twice safely', async () => {
    const stage = await mount();
    stage.destroy();
    stage.destroy();
    expect(hostLeft()).toBeNull();
    expect(stage.editor.isDestroyed).toBe(true);
  });

  it('reports a layout failure, not the teardown error, and leaves no host', async () => {
    // onBeforeCreate runs synchronously in the constructor; onCreate does not.
    const failing = Extension.create({
      name: 'failLayoutAndTeardown',
      onBeforeCreate() {
        this.editor.storage.pagination.failed = true;
      },
      onDestroy() {
        throw new Error('teardown');
      },
    });
    const base = baseFor(1, '<p>x</p>');
    const error = await mountExportStage({
      ...base,
      extensions: [...base.extensions, failing],
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ExportStageError);
    expect(error.stage).toBe('layout');
    expect(hostLeft()).toBeNull();
  });

  it('fails the mount promptly when a node view throws on render', async () => {
    const boom = new Error('boom');
    const Exploding = Node.create({
      name: 'exploding',
      group: 'block',
      atom: true,
      renderHTML: () => ['div'],
      addNodeView: () =>
        ReactNodeViewRenderer(() => {
          throw boom;
        }),
    });
    const base = baseFor(1);
    base.content.content!.push({
      type: 'dBlock',
      content: [{ type: 'exploding' }],
    });
    // React reports a caught render error on console.error and, in dev, as a
    // window error event; vitest turns an unhandled one into a failed run.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onWindowError = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', onWindowError);
    try {
      const started = performance.now();
      const error = await mountExportStage({
        ...base,
        extensions: [...base.extensions, Exploding],
        timeouts: { layout: 30_000 },
      }).catch((e) => e);
      expect(performance.now() - started).toBeLessThan(5000);
      expect(error).toBeInstanceOf(ExportStageError);
      expect(error.stage).toBe('stage-mount');
      expect(error.cause).toBe(boom);
      expect(hostLeft()).toBeNull();
    } finally {
      window.removeEventListener('error', onWindowError);
      errors.mockRestore();
    }
  });

  it('gives node views the stage width, not a phone window width', async () => {
    const phone = (query: string) => {
      const m = /\((min|max)-width:\s*([\d.]+)px\)/.exec(query);
      const px = Number(m?.[2]);
      return !!m && (m[1] === 'max' ? px >= 400 : px <= 400);
    };
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: phone(query),
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    );
    // The code block's own React warnings (nested buttons, refs) are not ours.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let stage: Awaited<ReturnType<typeof mount>> | undefined;
    try {
      // On a phone the code block wraps this line at 36 characters, so two rows.
      stage = await mount(
        `<pre data-word-wrap="true" data-line-numbers="true"><code>${'x'.repeat(60)}</code></pre>`,
      );
      const rows = stage.host.querySelectorAll(
        '[data-code-body] .text-right > .leading-5',
      );
      expect(rows).toHaveLength(1);
    } finally {
      stage?.destroy();
      matchMedia.mockRestore();
      errors.mockRestore();
    }
  });

  describe('never edits its document', () => {
    it('keeps a v1 doc that ends in a heading as given', async () => {
      const given = baseFor(1, '<p>a</p><h2>b</h2>');
      const stage = await mountExportStage(given);
      expect(given.content.content?.at(-1)?.content?.[0]?.type).toBe('heading');
      expect(stage.editor.getJSON()).toEqual(given.content);
      expect(() =>
        stage.editor.view.dispatch(stage.editor.state.tr.setMeta('x', 1)),
      ).not.toThrow();
      expect(stage.editor.getJSON()).toEqual(given.content);
      stage.destroy();
    });

    it('keeps a v2 doc that ends in a table as given', async () => {
      const given = baseFor(
        2,
        '<p>a</p><table><tr><td><p>b</p></td></tr></table>',
      );
      const stage = await mountExportStage(given);
      expect(given.content.content?.at(-1)?.type).toBe('table');
      expect(stage.editor.getJSON()).toEqual(given.content);
      stage.destroy();
    });
  });

  describe('options', () => {
    const base = baseFor(1);
    const invalid = { type: 'doc', content: [{ type: 'noSuchNode' }] };

    it('puts sanitised custom CSS inside the host, scoped to the stage', async () => {
      const stage = await mountExportStage({
        ...base,
        customCSS: 'p { color: red }',
      });
      const style = stage.host.querySelector('style')!;
      expect(style.textContent).toContain(
        '[data-ddoc-export-stage] .ProseMirror.ProseMirror',
      );
      expect(
        [...document.head.querySelectorAll('style')].some((el) =>
          el.textContent?.includes(STAGE_HOST_ATTR),
        ),
      ).toBe(false);
      stage.destroy();
    });

    it('rejects with the abort reason and leaves no host when aborted', async () => {
      const controller = new AbortController();
      const mounting = mountExportStage({ ...base, signal: controller.signal });
      controller.abort(new DOMException('gone', 'AbortError'));
      await expect(mounting).rejects.toMatchObject({ name: 'AbortError' });
      expect(hostLeft()).toBeNull();
    });

    it('rejects with the reason when already aborted, without a host', async () => {
      const reason = new Error('before');
      const mounting = mountExportStage({
        ...base,
        signal: AbortSignal.abort(reason),
      });
      await expect(mounting).rejects.toBe(reason);
      expect(hostLeft()).toBeNull();
    });

    it('fails as stage-mount on content the schema would repair', async () => {
      await expect(
        mountExportStage({ ...base, content: invalid }),
      ).rejects.toMatchObject({ stage: 'stage-mount' });
      expect(hostLeft()).toBeNull();
    });

    it('fails as stage-mount when schemaVersion does not match the extensions', async () => {
      await expect(
        mountExportStage({ ...baseFor(2), schemaVersion: 1 }),
      ).rejects.toMatchObject({
        stage: 'stage-mount',
        message: 'schemaVersion does not match the extensions',
      });
      await expect(
        mountExportStage({ ...base, schemaVersion: 2 }),
      ).rejects.toMatchObject({ stage: 'stage-mount' });
    });

    describe('setContent', () => {
      const given = baseFor(1, '<p>a</p><h2>last</h2>');
      const docB = toJSON('<p>b</p><p>c</p>', 1);

      it('swaps the doc, returns the new placement and still refuses other changes', async () => {
        const stage = await mountExportStage(given);
        const placement = await stage.setContent(docB);
        expect(stage.editor.getJSON()).toEqual(docB);
        expect(stage.placement).toBe(placement);
        stage.editor.commands.insertContent('x');
        expect(stage.editor.getJSON()).toEqual(docB);
        stage.destroy();
      });

      it('fails as stage-mount when another plugin refuses the swap', async () => {
        const refuseAll = Extension.create({
          name: 'refuseAll',
          addProseMirrorPlugins: () => [
            new Plugin({
              key: new PluginKey('refuseAll'),
              filterTransaction: () => false,
            }),
          ],
        });
        const stage = await mountExportStage({
          ...given,
          extensions: [...given.extensions, refuseAll],
        });
        await expect(stage.setContent(docB)).rejects.toMatchObject({
          stage: 'stage-mount',
        });
        expect(stage.editor.getJSON()).toEqual(given.content);
        stage.destroy();
      });

      it('fails as stage-mount on invalid content and keeps the doc', async () => {
        const stage = await mountExportStage(given);
        await expect(stage.setContent(invalid)).rejects.toMatchObject({
          stage: 'stage-mount',
        });
        expect(stage.editor.getJSON()).toEqual(given.content);
        stage.destroy();
      });

      it('aborted mid-swap rejects with the reason and destroys the stage', async () => {
        const controller = new AbortController();
        const stage = await mountExportStage({
          ...base,
          signal: controller.signal,
        });
        const swap = stage.setContent(toJSON('<p>b</p>', 1));
        controller.abort(new DOMException('gone', 'AbortError'));
        await expect(swap).rejects.toMatchObject({ name: 'AbortError' });
        expect(stage.editor.isDestroyed).toBe(true);
        expect(hostLeft()).toBeNull();
      });
    });

    describe.each([
      [1, 'doc(dBlock(paragraph))'],
      [2, 'doc(paragraph)'],
    ] as const)('childless doc, schema v%i', (version, empty) => {
      it.each([
        ['an empty content array', { type: 'doc', content: [] }],
        ['no content key', { type: 'doc' }],
      ] as [string, JSONContent][])(
        'mounts %s as one empty page',
        async (_, content) => {
          const stage = await mountExportStage({
            ...baseFor(version),
            content,
          });
          expect(stage.editor.state.doc.toString()).toBe(empty);
          expect(stage.placement.pageStarts).toHaveLength(1);
          stage.destroy();
        },
      );

      it('setContent swaps a non-empty doc for the schema empty document', async () => {
        const stage = await mountExportStage(baseFor(version, '<p>text</p>'));
        await stage.setContent({ type: 'doc', content: [] });
        expect(stage.editor.state.doc.toString()).toBe(empty);
        stage.destroy();
      });
    });
  });

  it('keeps two stages independent', async () => {
    const [a, b] = await Promise.all([mount('<p>a</p>'), mount('<p>b</p>')]);
    expect(document.querySelectorAll(`[${STAGE_HOST_ATTR}]`)).toHaveLength(2);
    a.destroy();
    expect(b.host.isConnected).toBe(true);
    expect(b.editor.getText()).toContain('b');
    b.destroy();
  });
});
