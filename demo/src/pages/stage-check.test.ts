import type { AnyExtension } from '@tiptap/core';
import { Editor } from '@tiptap/react';
import * as Y from 'yjs';
import { getHeadlessExtensions } from '../../../package/hooks/use-headless-editor';
import { Pagination } from '../../../package/extensions/pagination';
import { mountExportStage } from '../../../package/export-stage/export-stage';
import { STAGE_HOST_ATTR } from '../../../package/export-stage/stage-host';
import { ExportStageError } from '../../../package/export-stage/stage-ready';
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

describe('comparePlacements', () => {
  it('passes equal placements', () => {
    const p = {
      pageStarts: [
        { pos: 0, kind: 'before' },
        { pos: 40, kind: 'inText' },
      ],
    };
    expect(comparePlacements(p, structuredClone(p))).toEqual({
      ok: true,
      firstMismatch: null,
    });
  });

  it('names the first page whose start differs', () => {
    const live = {
      pageStarts: [
        { pos: 0, kind: 'before' },
        { pos: 40, kind: 'inText' },
      ],
    };
    const stage = {
      pageStarts: [
        { pos: 0, kind: 'before' },
        { pos: 44, kind: 'inText' },
      ],
    };
    expect(comparePlacements(live, stage)).toEqual({
      ok: false,
      firstMismatch: 1,
    });
  });

  it('fails on a different page count at the first missing page', () => {
    const live = { pageStarts: [{ pos: 0, kind: 'before' }] };
    const stage = {
      pageStarts: [
        { pos: 0, kind: 'before' },
        { pos: 9, kind: 'before' },
      ],
    };
    expect(comparePlacements(live, stage)).toEqual({
      ok: false,
      firstMismatch: 1,
    });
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

  beforeEach(() => {
    stubLayout();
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns null for a Pageless doc', async () => {
    styling = { pageSetup: { mode: 'pageless', paper: 'a4' } };
    expect(await runStageCheck(deps)).toBeNull();
  });

  // v1 is out until TrailingNode's init is fixed: it is always true for a
  // dBlock doc, so a stage built from content gains an empty trailing block.
  it.skipIf(schemaVersion === 1)(
    'matches the live layout and leaves nothing behind',
    async () => {
      const result = await runStageCheck(deps);
      expect(result).toMatchObject({
        ok: true,
        pages: { live: 1, stage: 1 },
        firstMismatch: null,
        visible: { ok: true },
      });
      expect(result!.docSize.stage).toBe(result!.docSize.live);
      expect(vi.mocked(mountExportStage)).toHaveBeenCalledWith(
        expect.objectContaining({ schemaVersion }),
      );
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    },
  );

  it('passes the schema version and the live doc to the stage', async () => {
    await runStageCheck(deps);
    expect(vi.mocked(mountExportStage)).toHaveBeenCalledWith(
      expect.objectContaining({ schemaVersion, content: editor.getJSON() }),
    );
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
    const result = await runStageCheck(deps);
    expect(result?.firstHeightDiff).toEqual({
      index: 1,
      type: 'paragraph',
      live: 10,
      stage: 30,
    });
  });

  it('stops the recorder and rejects when the stage fails to mount', async () => {
    const failure = new ExportStageError('fonts', 'Fonts did not load in time');
    vi.mocked(mountExportStage).mockRejectedValueOnce(failure);
    const removed = vi.spyOn(document, 'removeEventListener');
    await expect(runStageCheck(deps)).rejects.toBe(failure);
    expect(removed).toHaveBeenCalledWith(
      'selectionchange',
      expect.any(Function),
      expect.objectContaining({ capture: true }),
    );
  });
});
