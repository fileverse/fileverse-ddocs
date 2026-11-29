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
import { makeEditor } from '../utils/make-editor';
import { mountExportStage, type ExportStageOptions } from './export-stage';
import { STAGE_HOST_ATTR } from './stage-host';
import { ExportStageError } from './stage-ready';
import { stubLayout } from './test-layout';

// jsdom gives a detached document no stylesheet, so the real sanitiser returns
// ''. This stand-in keeps its contract: scope the rules, drop @import.
vi.mock('../utils/sanitize-css', () => ({
  sanitizeCustomCss: (raw: string | undefined, scope: string) => {
    const rules = (raw ?? '').replace(/@import[^;]*;?/g, '').trim();
    return rules ? `${scope} ${rules}` : '';
  },
}));

const exts = (): AnyExtension[] => [
  ...getHeadlessExtensions().filter(
    (e) => !e.name.toLowerCase().startsWith('collaboration'),
  ),
  Pagination,
];

const doc = (html: string) => {
  const editor = makeEditor(html);
  const json = editor.getJSON();
  editor.destroy();
  return json;
};

const mount = (
  html = '<p>Hello</p>',
  extra: Partial<ExportStageOptions> = {},
) =>
  mountExportStage({
    extensions: exts(),
    content: doc(html),
    schemaVersion: 1,
    ...extra,
  });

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

  it('runs a Pageless doc as Pages on A4', async () => {
    const stage = await mount('<p>x</p>', {
      documentStyling: { pageSetup: { mode: 'pageless', paper: 'letter' } },
    });
    expect(stage.editor.storage.pagination.pageSetup).toEqual({
      mode: 'pages',
      paper: 'a4',
    });
    expect(stage.pageSetup).toEqual({ mode: 'pages', paper: 'a4' });
    stage.destroy();
  });

  it('gives an empty doc exactly one page', async () => {
    const stage = await mount('<p></p>');
    expect(stage.placement.pageStarts).toHaveLength(1);
    stage.destroy();
  });

  it('renders a page break without a context error', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stage = await mount(
      '<p>a</p><div data-type="page-break" data-page-break="true"></div><p>b</p>',
    );
    expect(errors.mock.calls.flat().join(' ')).not.toContain(
      'must be used within',
    );
    expect(stage.placement.pageStarts.length).toBe(2);
    stage.destroy();
    errors.mockRestore();
  });

  it('destroy() removes the host and destroys the editor, twice safely', async () => {
    const stage = await mount();
    stage.destroy();
    stage.destroy();
    expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    expect(stage.editor.isDestroyed).toBe(true);
  });

  it('tears down and reports the stage when layout fails', async () => {
    // onBeforeCreate runs synchronously in the constructor; onCreate does not.
    const failing = Extension.create({
      name: 'failLayout',
      onBeforeCreate() {
        this.editor.storage.pagination.failed = true;
      },
    });
    const error = await mountExportStage({
      extensions: [...exts(), failing],
      content: doc('<p>x</p>'),
      schemaVersion: 1,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ExportStageError);
    expect(error.stage).toBe('layout');
    expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
  });

  it('keeps the original failure when teardown throws too', async () => {
    const failing = Extension.create({
      name: 'failLayoutAndTeardown',
      onBeforeCreate() {
        this.editor.storage.pagination.failed = true;
      },
      onDestroy() {
        throw new Error('teardown');
      },
    });
    const error = await mountExportStage({
      extensions: [...exts(), failing],
      content: doc('<p>x</p>'),
      schemaVersion: 1,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ExportStageError);
    expect(error.stage).toBe('layout');
    expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
  });

  it('wraps an unexpected throw as stage "stage-mount"', async () => {
    // No extensions means no schema: `new Editor` throws synchronously.
    const error = await mountExportStage({
      extensions: [],
      content: doc('<p>x</p>'),
      schemaVersion: 1,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ExportStageError);
    expect(error.stage).toBe('stage-mount');
    expect(error.cause).toBeInstanceOf(Error);
    expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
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
    const content = doc('<p>a</p>');
    content.content!.push({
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
        extensions: [...exts(), Exploding],
        content,
        schemaVersion: 1,
        timeouts: { layout: 30_000 },
      }).catch((e) => e);
      expect(performance.now() - started).toBeLessThan(5000);
      expect(error).toBeInstanceOf(ExportStageError);
      expect(error.stage).toBe('stage-mount');
      expect(error.cause).toBe(boom);
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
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

  it('adds nothing to body but the stage host, even with table rows', async () => {
    const content = doc(
      '<table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table>',
    );
    const added: Node[] = [];
    const observer = new MutationObserver((records) =>
      records.forEach((r) => added.push(...r.addedNodes)),
    );
    observer.observe(document.body, { childList: true });
    const stage = await mountExportStage({
      extensions: exts(),
      content,
      schemaVersion: 1,
    });
    expect(stage.host.querySelectorAll('tr')).toHaveLength(2);
    stage.destroy();
    added.push(...observer.takeRecords().flatMap((r) => [...r.addedNodes]));
    observer.disconnect();
    expect(added).toEqual([stage.host]);
  });

  describe('never edits its document', () => {
    const headless = (schemaVersion: 1 | 2) =>
      getHeadlessExtensions({ schemaVersion }).filter(
        (e) => !e.name.toLowerCase().startsWith('collaboration'),
      );
    // Read before any transaction, so no plugin has appended to it yet.
    const source = (html: string, schemaVersion: 1 | 2) => {
      const editor = new Editor({
        extensions: headless(schemaVersion),
        content: html,
        textDirection: 'auto',
      });
      const json = editor.getJSON();
      const size = editor.state.doc.content.size;
      editor.destroy();
      return { json, size };
    };
    const mountFrom = (html: string, schemaVersion: 1 | 2) => {
      const { json, size } = source(html, schemaVersion);
      return mountExportStage({
        extensions: [...headless(schemaVersion), Pagination],
        content: json,
        schemaVersion,
      }).then((stage) => ({ stage, json, size }));
    };

    it('keeps a v1 doc that ends in a heading as given', async () => {
      const { stage, json, size } = await mountFrom('<p>a</p><h2>b</h2>', 1);
      expect(json.content?.at(-1)?.content?.[0]?.type).toBe('heading');
      expect(stage.editor.state.doc.content.size).toBe(size);
      expect(stage.editor.getJSON()).toEqual(json);
      expect(() =>
        stage.editor.view.dispatch(stage.editor.state.tr.setMeta('x', 1)),
      ).not.toThrow();
      expect(stage.editor.getJSON()).toEqual(json);
      stage.destroy();
    });

    it('keeps a v2 doc that ends in a table as given', async () => {
      const { stage, json, size } = await mountFrom(
        '<p>a</p><table><tr><td><p>b</p></td></tr></table>',
        2,
      );
      expect(json.content?.at(-1)?.type).toBe('table');
      expect(stage.editor.state.doc.content.size).toBe(size);
      expect(stage.editor.getJSON()).toEqual(json);
      stage.destroy();
    });

    it('refuses an edit made with a command', async () => {
      const { stage, json } = await mountFrom('<p>a</p>', 2);
      stage.editor.commands.insertContent('x');
      expect(stage.editor.getJSON()).toEqual(json);
      stage.destroy();
    });
  });

  describe('options', () => {
    const headless = (schemaVersion: 1 | 2) =>
      getHeadlessExtensions({ schemaVersion }).filter(
        (e) => !e.name.toLowerCase().startsWith('collaboration'),
      );
    const json = (html: string, schemaVersion: 1 | 2) => {
      const editor = new Editor({
        extensions: headless(schemaVersion),
        content: html,
        textDirection: 'auto',
      });
      const out = editor.getJSON();
      editor.destroy();
      return out;
    };
    const baseFor = (schemaVersion: 1 | 2, html = '<p>a</p>') => ({
      extensions: [...headless(schemaVersion), Pagination],
      content: json(html, schemaVersion),
      schemaVersion,
    });
    const base = baseFor(1);
    const v2Base = baseFor(2);
    const invalid = { type: 'doc', content: [{ type: 'noSuchNode' }] };

    it('puts sanitised custom CSS inside the host, scoped to the stage', async () => {
      const stage = await mountExportStage({
        ...base,
        customCSS: 'p { color: red } @import url(x);',
      });
      const style = stage.host.querySelector('style')!;
      expect(style.textContent).toContain(
        '[data-ddoc-export-stage] .ProseMirror.ProseMirror',
      );
      expect(style.textContent).not.toContain('@import');
      expect(
        [...document.head.querySelectorAll('style')].some((el) =>
          el.textContent?.includes(STAGE_HOST_ATTR),
        ),
      ).toBe(false);
      stage.destroy();
    });

    it('adds no style element when the custom CSS sanitises to nothing', async () => {
      const stage = await mountExportStage({
        ...base,
        customCSS: '@import url(x);',
      });
      expect(stage.host.querySelector('style')).toBeNull();
      stage.destroy();
    });

    it('rejects with the abort reason and leaves no host when aborted', async () => {
      const controller = new AbortController();
      const mount = mountExportStage({ ...base, signal: controller.signal });
      controller.abort(new DOMException('gone', 'AbortError'));
      await expect(mount).rejects.toMatchObject({ name: 'AbortError' });
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    });

    it('rejects with the reason when already aborted, without a host', async () => {
      const reason = new Error('before');
      const mount = mountExportStage({
        ...base,
        signal: AbortSignal.abort(reason),
      });
      await expect(mount).rejects.toBe(reason);
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    });

    it('fails as stage-mount on content the schema would repair', async () => {
      await expect(
        mountExportStage({ ...base, content: invalid }),
      ).rejects.toMatchObject({ stage: 'stage-mount' });
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    });

    it('fails as stage-mount when schemaVersion does not match the extensions', async () => {
      await expect(
        mountExportStage({ ...v2Base, schemaVersion: 1 }),
      ).rejects.toMatchObject({
        stage: 'stage-mount',
        message: 'schemaVersion does not match the extensions',
      });
      await expect(
        mountExportStage({ ...base, schemaVersion: 2 }),
      ).rejects.toMatchObject({ stage: 'stage-mount' });
    });

    describe.each([
      [1, '<p>a</p><h2>last</h2>', '<p>b</p><p>c</p>'],
      [2, '<p>a</p><h2>last</h2>', '<p>b</p><p>c</p>'],
    ] as const)('schema v%i', (version, htmlA, htmlB) => {
      const given = baseFor(version, htmlA);
      const docB = json(htmlB, version);

      it('setContent swaps the doc and returns the new placement', async () => {
        const stage = await mountExportStage(given);
        const placement = await stage.setContent(docB);
        expect(stage.editor.getJSON()).toEqual(docB);
        expect(stage.placement).toBe(placement);
        stage.destroy();
      });

      it('still refuses other doc changes after a swap', async () => {
        const stage = await mountExportStage(given);
        await stage.setContent(docB);
        stage.editor.commands.insertContent('x');
        expect(stage.editor.getJSON()).toEqual(docB);
        stage.destroy();
      });

      it('setContent fails as stage-mount when another plugin refuses the swap', async () => {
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

      it('setContent fails as stage-mount on invalid content and keeps the stage usable', async () => {
        const stage = await mountExportStage(given);
        await expect(stage.setContent(invalid)).rejects.toMatchObject({
          stage: 'stage-mount',
        });
        expect(stage.editor.getJSON()).toEqual(given.content);
        stage.destroy();
      });
    });

    describe.each([1, 2] as const)('childless doc, schema v%i', (version) => {
      const childless = { type: 'doc', content: [] } as JSONContent;

      it('mounts and holds the schema empty document', async () => {
        const given = baseFor(version);
        const stage = await mountExportStage({ ...given, content: childless });
        expect(stage.editor.state.doc.childCount).toBeGreaterThanOrEqual(1);
        expect(
          stage.editor.state.doc.eq(
            stage.editor.schema.topNodeType.createAndFill()!,
          ),
        ).toBe(true);
        stage.destroy();
      });

      it('mounts a doc with no content key', async () => {
        const stage = await mountExportStage({
          ...baseFor(version),
          content: { type: 'doc' },
        });
        expect(stage.editor.state.doc.childCount).toBeGreaterThanOrEqual(1);
        stage.destroy();
      });

      it('setContent swaps a non-empty doc for the schema empty document', async () => {
        const stage = await mountExportStage(baseFor(version, '<p>text</p>'));
        await stage.setContent(childless);
        expect(
          stage.editor.state.doc.eq(
            stage.editor.schema.topNodeType.createAndFill()!,
          ),
        ).toBe(true);
        expect(stage.editor.getText()).not.toContain('text');
        stage.destroy();
      });
    });

    it('setContent aborted mid-swap rejects with the reason and destroys the stage', async () => {
      const controller = new AbortController();
      const stage = await mountExportStage({
        ...base,
        signal: controller.signal,
      });
      const swap = stage.setContent(json('<p>b</p>', 1));
      controller.abort(new DOMException('gone', 'AbortError'));
      await expect(swap).rejects.toMatchObject({ name: 'AbortError' });
      expect(stage.editor.isDestroyed).toBe(true);
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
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
