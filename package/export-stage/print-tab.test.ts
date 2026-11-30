import { Editor } from '@tiptap/react';
import type * as Y from 'yjs';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import {
  CommentDecorationExtension,
  type CommentAnchor,
} from '../extensions/comment/comment-decoration-plugin';
import {
  setPrintInputs,
  type PrintInputs,
} from '../extensions/pagination/print';
import {
  hasPendingSuggestions,
  layoutSourceFor,
  printTabThroughLayout,
  stageSourceFor,
  tabPrintPart,
} from './print-tab';

const mocks = vi.hoisted(() => ({
  runPrintJob: vi.fn(),
  buildPrintDocument: vi.fn(),
  buildHeadlessStageExtensions: vi.fn(),
}));

vi.mock('./print-job', () => ({ runPrintJob: mocks.runPrintJob }));
vi.mock('./print-document', () => ({
  buildPrintDocument: mocks.buildPrintDocument,
}));
vi.mock('./stage-extensions', () => ({
  buildHeadlessStageExtensions: mocks.buildHeadlessStageExtensions,
}));

const pages = { mode: 'pages', paper: 'a4' } as const;
const relative = {} as Y.RelativePosition;

const anchor = (overrides: Partial<CommentAnchor> = {}): CommentAnchor => ({
  id: 'a1',
  anchorFrom: relative,
  anchorTo: relative,
  resolved: false,
  deleted: false,
  ...overrides,
});

let editors: Editor[] = [];
let anchors: CommentAnchor[] = [];
let anchorReads = 0;

const makeEditor = (schemaVersion: 1 | 2 = 1, withDecoration = true) => {
  const editor = new Editor({
    extensions: [
      ...getHeadlessExtensions({ schemaVersion }),
      ...(withDecoration
        ? [
            CommentDecorationExtension.configure({
              getAnchors: () => ((anchorReads += 1), anchors),
            }),
          ]
        : []),
    ],
    textDirection: 'auto',
  });
  editor.commands.setContent('<p>alpha beta</p>');
  editors.push(editor);
  return editor;
};

beforeEach(() => {
  vi.clearAllMocks();
  anchors = [];
  mocks.runPrintJob.mockImplementation(async (args) => {
    await args.build(new AbortController().signal);
    return 'printed';
  });
  mocks.buildPrintDocument.mockResolvedValue({ html: '<p>x</p>', options: {} });
  mocks.buildHeadlessStageExtensions.mockReturnValue([]);
});
afterEach(() => {
  editors.forEach((editor) => editor.destroy());
  editors = [];
});

describe('hasPendingSuggestions', () => {
  it('ignores resolved and deleted suggestions and plain comments', () => {
    const editor = makeEditor();
    anchors = [
      anchor({ id: 'c', isSuggestion: false }),
      anchor({ id: 'r', isSuggestion: true, resolved: true }),
      anchor({ id: 'd', isSuggestion: true, deleted: true }),
    ];
    expect(hasPendingSuggestions(editor)).toBe(false);
    anchors = [...anchors, anchor({ id: 'p', isSuggestion: true })];
    expect(hasPendingSuggestions(editor)).toBe(true);
  });

  it('is false when the editor has no comment decoration extension', () => {
    expect(hasPendingSuggestions(makeEditor(1, false))).toBe(false);
  });
});

describe('layoutSourceFor', () => {
  it.each([
    [{ pageSetup: pages, isPagesActive: true }, false, 'live'],
    [{ pageSetup: pages, isPagesActive: true }, true, 'stage'],
    [{ pageSetup: pages, isPagesActive: false }, false, 'stage'],
    [
      { pageSetup: { mode: 'pageless', paper: 'a4' }, isPagesActive: false },
      false,
      'stage',
    ],
    [undefined, false, 'stage'],
  ] as const)(
    'layoutSourceFor(%j, pending %s) is %s',
    (inputs, pending, source) => {
      const editor = makeEditor();
      anchors = pending ? [anchor({ isSuggestion: true })] : [];
      expect(layoutSourceFor(editor, inputs as PrintInputs | undefined)).toBe(
        source,
      );
    },
  );
});

describe.each([1, 2] as const)('stageSourceFor (v%i)', (schemaVersion) => {
  it('uses the registered stage extensions and font', () => {
    const editor = makeEditor(schemaVersion);
    const registered = [{ name: 'registered' }];
    const ipfsImageFetchFn = vi.fn();
    const source = stageSourceFor(
      editor,
      {
        pageSetup: pages,
        orientation: 'landscape',
        isPagesActive: true,
        fontFamily: 'Georgia',
        stageExtensions: () => registered as never,
        ipfsImageFetchFn,
      },
      { ipfsImageFetchFn: vi.fn() },
    );
    expect(source.extensions).toBe(registered);
    expect(source.schemaVersion).toBe(schemaVersion);
    expect(source.documentStyling).toEqual({
      fontFamily: 'Georgia',
      pageSetup: pages,
      orientation: 'landscape',
    });
    expect(source.ipfsImageFetchFn).toBe(ipfsImageFetchFn);
    expect(mocks.buildHeadlessStageExtensions).not.toHaveBeenCalled();
  });

  it('falls back to the headless set and the editor’s computed font', () => {
    const editor = makeEditor(schemaVersion);
    const headless = [{ name: 'headless' }];
    mocks.buildHeadlessStageExtensions.mockReturnValue(headless);
    editor.view.dom.style.fontFamily = 'Courier';
    const fetchers = { ipfsImageFetchFn: vi.fn(), fetchV1ImageFn: vi.fn() };
    const source = stageSourceFor(editor, undefined, fetchers);
    expect(mocks.buildHeadlessStageExtensions).toHaveBeenCalledWith({
      schemaVersion,
      ...fetchers,
    });
    expect(source.extensions).toBe(headless);
    expect(source.schemaVersion).toBe(schemaVersion);
    expect(source.documentStyling?.fontFamily).toBe(
      getComputedStyle(editor.view.dom).fontFamily,
    );
    expect(source.documentStyling?.fontFamily).toContain('Courier');
    expect(source.ipfsImageFetchFn).toBe(fetchers.ipfsImageFetchFn);
    expect(source.fetchV1ImageFn).toBe(fetchers.fetchV1ImageFn);
  });
});

describe('tabPrintPart', () => {
  it('a stage part carries editor.getJSON() and previews a doc without Mermaid', () => {
    const editor = makeEditor();
    const part = tabPrintPart(editor);
    expect(part).toEqual({
      kind: 'stage',
      content: editor.getJSON(),
      mermaidViews: { blocks: [], fallback: 'preview' },
    });
  });

  it('a live part carries the editor and its inputs', () => {
    const editor = makeEditor();
    const inputs = { pageSetup: pages, isPagesActive: true };
    expect(tabPrintPart(editor, inputs)).toEqual({
      kind: 'live',
      editor,
      inputs,
    });
  });

  it('a stage part for a tab with a pending suggestion carries none of its text', () => {
    const editor = makeEditor();
    anchors = [
      anchor({
        isSuggestion: true,
        suggestionType: 'add',
        suggestedContent: 'ZZZ',
      }),
    ];
    const part = tabPrintPart(editor, {
      pageSetup: pages,
      isPagesActive: true,
    });
    expect(part.kind).toBe('stage');
    expect(
      JSON.stringify((part as { content: unknown }).content),
    ).not.toContain('ZZZ');
    expect(JSON.stringify((part as { content: unknown }).content)).toContain(
      'alpha beta',
    );
  });
});

describe('printTabThroughLayout', () => {
  const liveInputs = (extra: Partial<PrintInputs> = {}): PrintInputs => ({
    pageSetup: pages,
    isPagesActive: true,
    ...extra,
  });

  it('shows progress for a stage source even when the caller did not ask', async () => {
    await printTabThroughLayout(makeEditor(), { format: 'print' });
    expect(mocks.runPrintJob.mock.calls[0][0]).toMatchObject({
      showProgress: true,
      progressText: 'Preparing to print ...',
      format: 'print',
      stage: 'pages-build',
    });
    expect(mocks.buildPrintDocument.mock.calls[0][0].stage).toBeDefined();
  });

  it('does not show progress for a live source unless asked', async () => {
    const editor = makeEditor();
    setPrintInputs(editor, () => liveInputs());
    await printTabThroughLayout(editor, { format: 'print' });
    expect(mocks.runPrintJob.mock.calls[0][0].showProgress).toBe(false);
    expect(mocks.buildPrintDocument.mock.calls[0][0].stage).toBeUndefined();

    await printTabThroughLayout(editor, {
      format: 'pdf',
      showProgress: true,
    });
    expect(mocks.runPrintJob.mock.calls[1][0]).toMatchObject({
      showProgress: true,
      progressText: 'Exporting PDF file ...',
    });
  });

  it('uses the registered onExportError when the caller passes none', async () => {
    const editor = makeEditor();
    const registered = vi.fn();
    const own = vi.fn();
    setPrintInputs(editor, () => liveInputs({ onExportError: registered }));
    await printTabThroughLayout(editor, { format: 'print' });
    expect(mocks.runPrintJob.mock.calls[0][0].onExportError).toBe(registered);
    await printTabThroughLayout(editor, {
      format: 'print',
      onExportError: own,
    });
    expect(mocks.runPrintJob.mock.calls[1][0].onExportError).toBe(own);
  });

  it('passes rethrow through and returns the job result', async () => {
    mocks.runPrintJob.mockResolvedValueOnce('busy');
    const result = await printTabThroughLayout(makeEditor(), {
      format: 'print',
      rethrow: true,
    });
    expect(result).toBe('busy');
    expect(mocks.runPrintJob.mock.calls[0][0].rethrow).toBe(true);
  });

  it('aborts its job when the editor is destroyed, and stops listening once it ends', async () => {
    const editor = makeEditor();
    let release!: () => void;
    mocks.runPrintJob.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve('cancelled'))),
    );
    const job = printTabThroughLayout(editor, { format: 'print' });
    const signal: AbortSignal = mocks.runPrintJob.mock.calls[0][0].signal;
    expect(signal.aborted).toBe(false);
    editor.destroy();
    expect(signal.aborted).toBe(true);
    release();
    expect(await job).toBe('cancelled');

    const next = makeEditor();
    await printTabThroughLayout(next, { format: 'print' });
    const done: AbortSignal = mocks.runPrintJob.mock.calls[1][0].signal;
    next.destroy();
    expect(done.aborted).toBe(false);
  });

  it('serialises the tab inside the job, so a busy request reads nothing', async () => {
    const editor = makeEditor();
    const getJSON = vi.spyOn(editor, 'getJSON');
    mocks.runPrintJob.mockResolvedValueOnce('busy');
    expect(await printTabThroughLayout(editor, { format: 'print' })).toBe(
      'busy',
    );
    expect(getJSON).not.toHaveBeenCalled();

    getJSON.mockImplementation(() => {
      throw new Error('serialise failed');
    });
    let built: Promise<unknown> | undefined;
    mocks.runPrintJob.mockImplementationOnce(async (args) => {
      built = args.build(new AbortController().signal);
      return 'failed';
    });
    await printTabThroughLayout(editor, { format: 'print' });
    await expect(built).rejects.toThrow('serialise failed');
  });

  it('decides the layout source once per print', async () => {
    const editor = makeEditor();
    setPrintInputs(editor, () => liveInputs());
    anchorReads = 0;
    await printTabThroughLayout(editor, { format: 'print' });
    expect(anchorReads).toBe(1);
    expect(mocks.buildPrintDocument.mock.calls[0][0].parts[0].kind).toBe(
      'live',
    );
  });

  it('prints a tab with a pending suggestion from the stage, without its text', async () => {
    const editor = makeEditor();
    setPrintInputs(editor, () => liveInputs());
    anchors = [
      anchor({
        isSuggestion: true,
        suggestionType: 'add',
        suggestedContent: 'ZZZ',
      }),
    ];
    await printTabThroughLayout(editor, { format: 'print' });
    const args = mocks.buildPrintDocument.mock.calls[0][0];
    expect(args.stage).toBeDefined();
    expect(args.parts[0].kind).toBe('stage');
    expect(JSON.stringify(args.parts[0].content)).not.toContain('ZZZ');
  });
});
