import { Extension, type AnyExtension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Editor } from '@tiptap/react';
import * as Y from 'yjs';
import { getHeadlessExtensions } from '../../../package/hooks/use-headless-editor';
import { Pagination } from '../../../package/extensions/pagination';
import { SPACER_CLASS } from '../../../package/extensions/pagination/collect-leaves';
import { mountExportStage } from '../../../package/export-stage/export-stage';
import { STAGE_HOST_ATTR } from '../../../package/export-stage/stage-host';
import { stubLayout } from '../../../package/export-stage/test-layout';
import type { DocumentStyling } from '../../../package/types';
import type { PagesDebugDeps } from './pages-debug';
import { comparePlacements, runStageCheck } from './stage-check';

vi.mock(
  '../../../package/export-stage/export-stage',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../package/export-stage/export-stage')
      >();
    return { ...actual, mountExportStage: vi.fn(actual.mountExportStage) };
  },
);

const actualMount = async () =>
  (
    await vi.importActual<
      typeof import('../../../package/export-stage/export-stage')
    >('../../../package/export-stage/export-stage')
  ).mountExportStage;

// An engine-style spacer widget inside the "Hello" paragraph.
const spacerPlugin = () =>
  new Plugin({
    props: {
      decorations(state) {
        let at = -1;
        state.doc.descendants((node, pos) => {
          if (node.isText && node.text?.includes('Hello')) at = pos + 2;
        });
        const spacer = () => {
          const el = document.createElement('div');
          el.className = SPACER_CLASS;
          return el;
        };
        return DecorationSet.create(state.doc, [
          Decoration.widget(at, spacer, { side: -1, key: 'test-spacer' }),
        ]);
      },
    },
  });

describe('comparePlacements', () => {
  const before = (pos: number) => ({ pos, kind: 'before' });
  const inText = (pos: number) => ({ pos, kind: 'inText' });
  it.each([
    [
      'passes equal placements',
      [before(0), inText(40)],
      [before(0), inText(40)],
      { ok: true, firstMismatch: null },
    ],
    [
      'names the first page whose start differs',
      [before(0), inText(40)],
      [before(0), inText(44)],
      { ok: false, firstMismatch: 1 },
    ],
    [
      'fails on a different page count at the first missing page',
      [before(0)],
      [before(0), before(9)],
      { ok: false, firstMismatch: 1 },
    ],
  ])('%s', (_name, live, stage, expected) => {
    expect(
      comparePlacements({ pageStarts: live }, { pageStarts: stage }),
    ).toEqual(expected);
  });
});

describe.each([1, 2] as const)('runStageCheck, schema v%i', (schemaVersion) => {
  const pages: DocumentStyling = { pageSetup: { mode: 'pages', paper: 'a4' } };
  let host: HTMLDivElement;
  let editor: Editor;
  let ydoc: Y.Doc;
  let styling: DocumentStyling;
  const deps: PagesDebugDeps = {
    getEditor: () => editor,
    getStyling: () => styling,
    setZoomLevel: () => {},
    getYdoc: () => ydoc,
  };

  // Runs the real mount, then `after` before the check sees the stage.
  const afterMount = async (after: () => void) => {
    const mount = await actualMount();
    vi.mocked(mountExportStage).mockImplementationOnce(async (options) => {
      const stage = await mount(options);
      after();
      return stage;
    });
  };

  // The check waits out late effects after teardown; fake time skips that wait.
  const check = async () => {
    let done = false;
    const result = runStageCheck(deps).finally(() => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(50);
    return result;
  };

  beforeEach(() => {
    stubLayout();
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
      ],
    });
    styling = pages;
    ydoc = new Y.Doc();
    // No marker means v1.
    if (schemaVersion === 2) ydoc.getMap('ddocMeta').set('schemaVersion', 2);
    host = document.body.appendChild(document.createElement('div'));
    editor = new Editor({
      element: host,
      extensions: [
        ...getHeadlessExtensions({ ydoc, schemaVersion }),
        Pagination,
      ] as AnyExtension[],
      textDirection: 'auto',
    });
    editor.commands.setContent('<h1>Title</h1><p>Hello</p>');
    editor.commands.setPagination({
      enabled: true,
      running: true,
      pageSetup: { mode: 'pages', paper: 'a4' },
      orientation: 'portrait',
      zoom: 1,
    });
    // A live editor has settled; its first pass would write min-height.
    editor.storage.pagination.flush();
  });

  afterEach(() => {
    editor.destroy();
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('matches the live layout and leaves nothing behind', async () => {
    const result = await check();
    expect(result).toMatchObject({
      ok: true,
      pages: { live: 1, stage: 1 },
      firstMismatch: null,
      firstHeightDiff: null,
      visible: { ok: true },
      live: { ok: true, rect: true, scroll: true, placement: true },
      yjsUnchanged: true,
    });
    expect(result!.docSize.stage).toBe(result!.docSize.live);
    expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
  });

  it('names the first top-level node whose height differs', async () => {
    // Every block is 10px tall, except the stage's "Hello" block at 30px.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        const text = this.textContent ?? '';
        const tall =
          !!this.closest(`[${STAGE_HOST_ATTR}]`) &&
          text.includes('Hello') &&
          !text.includes('Title');
        return new DOMRect(0, 0, 100, tall ? 30 : 10);
      },
    );
    const result = await check();
    expect(result?.firstHeightDiff).toEqual({
      index: 1,
      type: 'paragraph',
      live: 10,
      stage: 30,
    });
    expect(result?.ok).toBe(false);
  });

  describe('with an engine spacer inside a block', () => {
    // Live and stage spacers, and the whole "Hello" block, in px.
    const withSpacer = async (heights: {
      spacer: [number, number];
      block: [number, number];
    }) => {
      const mount = await actualMount();
      vi.mocked(mountExportStage).mockImplementationOnce((options) =>
        mount({
          ...options,
          extensions: [
            ...options.extensions,
            Extension.create({
              name: 'testSpacer',
              addProseMirrorPlugins: () => [spacerPlugin()],
            }),
          ],
        }),
      );
      editor.registerPlugin(spacerPlugin());
      expect(editor.view.dom.querySelector(`.${SPACER_CLASS}`)).not.toBeNull();
      vi.spyOn(
        HTMLElement.prototype,
        'getBoundingClientRect',
      ).mockImplementation(function (this: HTMLElement) {
        const side = this.closest(`[${STAGE_HOST_ATTR}]`) ? 1 : 0;
        if (this.classList.contains(SPACER_CLASS)) {
          return new DOMRect(0, 0, 100, heights.spacer[side]);
        }
        const text = this.textContent ?? '';
        const hello = text.includes('Hello') && !text.includes('Title');
        return new DOMRect(0, 0, 100, hello ? heights.block[side] : 10);
      });
      return check();
    };

    it('ignores a height difference that is only the spacer', async () => {
      const result = await withSpacer({ spacer: [229, 228], block: [239, 238] });
      expect(result).toMatchObject({ ok: true, firstHeightDiff: null });
    });

    it('still names a block whose content height differs', async () => {
      const result = await withSpacer({ spacer: [229, 229], block: [239, 241] });
      expect(result?.firstHeightDiff).toEqual({
        index: 1,
        type: 'paragraph',
        live: 10,
        stage: 12,
      });
      expect(result?.ok).toBe(false);
    });
  });

  it.each([
    [
      'after the stage is torn down',
      // Fires after destroy(), inside the wait before the recorder stops.
      () => setTimeout(() => ydoc.getMap('stageCheckMap').set('w', 1), 50),
    ],
    [
      'that only deletes',
      // A delete leaves the state vector as it was.
      () => ydoc.transact(() => ydoc.getText('stageCheckTest').delete(0, 1)),
    ],
  ])('fails on a Yjs write %s', async (_name, write) => {
    ydoc.getText('stageCheckTest').insert(0, 'abc');
    await afterMount(write);
    const result = await check();
    expect(result).toMatchObject({ ok: false, yjsUnchanged: false });
  });

  it('fails when the live editor box changes during the check', async () => {
    let mounted = false;
    await afterMount(() => (mounted = true));
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this !== editor.view.dom) return original.call(this);
        return new DOMRect(0, 0, 600, mounted ? 120 : 100);
      },
    );
    const result = await check();
    expect(result).toMatchObject({
      ok: false,
      live: { ok: false, rect: false, scroll: true, placement: true },
    });
  });
});
