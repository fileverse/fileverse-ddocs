import { Extension, Node, type AnyExtension } from '@tiptap/core';
import { Editor, ReactNodeViewRenderer } from '@tiptap/react';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { Pagination } from '../extensions/pagination';
import { makeEditor } from '../utils/make-editor';
import { mountExportStage, type ExportStageOptions } from './export-stage';
import { STAGE_HOST_ATTR } from './stage-host';
import { ExportStageError } from './stage-ready';
import { stubLayout } from './test-layout';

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

  it('keeps two stages independent', async () => {
    const [a, b] = await Promise.all([mount('<p>a</p>'), mount('<p>b</p>')]);
    expect(document.querySelectorAll(`[${STAGE_HOST_ATTR}]`)).toHaveLength(2);
    a.destroy();
    expect(b.host.isConnected).toBe(true);
    expect(b.editor.getText()).toContain('b');
    b.destroy();
  });
});
