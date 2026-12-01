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
  layoutSourceFor,
  printTabThroughLayout,
  stageSourceFor,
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

const makeEditor = (schemaVersion: 1 | 2 = 1, withDecoration = true) => {
  const editor = new Editor({
    extensions: [
      ...getHeadlessExtensions({ schemaVersion }),
      ...(withDecoration
        ? [
            CommentDecorationExtension.configure({
              getAnchors: () => anchors,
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

describe('layoutSourceFor', () => {
  const live = { pageSetup: pages, isPagesActive: true };
  const pending = anchor({ isSuggestion: true });
  const settled = [
    anchor({ id: 'c', isSuggestion: false }),
    anchor({ id: 'r', isSuggestion: true, resolved: true }),
    anchor({ id: 'd', isSuggestion: true, deleted: true }),
  ];
  it.each([
    { name: 'active Pages', inputs: live, anchors: [], source: 'live' },
    {
      name: 'a pending suggestion',
      inputs: live,
      anchors: [pending],
      source: 'stage',
    },
    {
      name: 'settled suggestions and comments',
      inputs: live,
      anchors: settled,
      source: 'live',
    },
    {
      name: 'no comment extension',
      inputs: live,
      anchors: [],
      source: 'live',
      noDecoration: true,
    },
    {
      name: 'inactive Pages',
      inputs: { pageSetup: pages, isPagesActive: false },
      anchors: [],
      source: 'stage',
    },
    {
      name: 'Pageless',
      inputs: {
        pageSetup: { mode: 'pageless', paper: 'a4' },
        isPagesActive: false,
      },
      anchors: [],
      source: 'stage',
    },
    { name: 'no inputs', inputs: undefined, anchors: [], source: 'stage' },
  ] as const)('$name prints from $source', (row) => {
    const editor = makeEditor(1, !('noDecoration' in row));
    anchors = [...row.anchors];
    expect(layoutSourceFor(editor, row.inputs as PrintInputs | undefined)).toBe(
      row.source,
    );
  });
});

describe('stageSourceFor', () => {
  it('uses the registered stage extensions and font', () => {
    const registered = [{ name: 'registered' }];
    const ipfsImageFetchFn = vi.fn();
    const source = stageSourceFor(
      makeEditor(),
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
    expect(source.documentStyling).toEqual({
      fontFamily: 'Georgia',
      pageSetup: pages,
      orientation: 'landscape',
    });
    expect(source.ipfsImageFetchFn).toBe(ipfsImageFetchFn);
  });

  it.each([1, 2] as const)(
    'falls back to the headless set and the editor’s computed font, v%i',
    (schemaVersion) => {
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
      expect(source.documentStyling?.fontFamily).toContain('Courier');
      expect(source.ipfsImageFetchFn).toBe(fetchers.ipfsImageFetchFn);
      expect(source.fetchV1ImageFn).toBe(fetchers.fetchV1ImageFn);
    },
  );
});

describe('printTabThroughLayout', () => {
  const liveInputs = (extra: Partial<PrintInputs> = {}): PrintInputs => ({
    pageSetup: pages,
    isPagesActive: true,
    ...extra,
  });

  it.each([
    {
      name: 'a stage source always shows progress',
      live: false,
      options: { format: 'print' },
      job: { showProgress: true, progressText: 'Preparing to print ...' },
      part: {
        kind: 'stage',
        mermaidViews: { blocks: [], fallback: 'preview' },
      },
      stage: true,
    },
    {
      name: 'a live source shows none unless asked',
      live: true,
      options: { format: 'print' },
      job: { showProgress: false, progressText: 'Preparing to print ...' },
      part: { kind: 'live' },
      stage: false,
    },
    {
      name: 'a live source shows progress when asked',
      live: true,
      options: { format: 'pdf', showProgress: true },
      job: { showProgress: true, progressText: 'Exporting PDF file ...' },
      part: { kind: 'live' },
      stage: false,
    },
  ] as const)('$name', async (row) => {
    const editor = makeEditor();
    if (row.live) setPrintInputs(editor, () => liveInputs());
    await printTabThroughLayout(editor, row.options);
    expect(mocks.runPrintJob.mock.calls[0][0]).toMatchObject({
      ...row.job,
      format: row.options.format,
      stage: 'pages-build',
    });
    const built = mocks.buildPrintDocument.mock.calls[0][0];
    expect(built.parts[0]).toMatchObject(row.part);
    expect(built.stage !== undefined).toBe(row.stage);
  });

  // Without the heights a stage lays every tweet out as one line of link.
  it('gives the stage the height the open tab shows for each tweet', async () => {
    const editor = makeEditor(2);
    editor.commands.setContent('<div data-tweet-id="20"></div>');
    const card = document.createElement('div');
    Object.defineProperty(card, 'offsetHeight', { value: 279 });
    vi.spyOn(editor.view, 'nodeDOM').mockImplementation(() => card);
    await printTabThroughLayout(editor, { format: 'print' });
    const built = mocks.buildPrintDocument.mock.calls[0][0];
    expect(built.parts[0].tweetHeights).toEqual([279]);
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

  it('serialises the tab inside the job, so its failure is the job’s', async () => {
    const editor = makeEditor();
    vi.spyOn(editor, 'getJSON').mockImplementation(() => {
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

  it('keeps the layout source it chose when a suggestion arrives during the print', async () => {
    const editor = makeEditor();
    setPrintInputs(editor, () => liveInputs());
    mocks.runPrintJob.mockImplementationOnce(async (args) => {
      anchors = [anchor({ isSuggestion: true })];
      await args.build(new AbortController().signal);
      return 'printed';
    });
    await printTabThroughLayout(editor, { format: 'print' });
    const { parts, stage } = mocks.buildPrintDocument.mock.calls[0][0];
    expect(parts[0].kind).toBe('live');
    expect(stage).toBeUndefined();
  });
});
