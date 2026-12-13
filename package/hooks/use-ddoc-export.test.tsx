import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Editor } from '@tiptap/react';
import { makeEditor } from '../utils/make-editor';
import { getTemporaryEditor } from '../utils/helpers';
import { getHeadlessExtensions } from './use-headless-editor';
import { useDdocExport } from './use-ddoc-export';
import { getPrintInputs } from '../extensions/pagination/print';

const mocks = vi.hoisted(() => ({
  runPrintJob: vi.fn(),
  buildPrintDocument: vi.fn(),
  buildHeadlessStageExtensions: vi.fn(),
  stopWatchdog: vi.fn(),
}));

vi.mock('../utils/handle-print', () => ({ handleContentPrint: vi.fn() }));
vi.mock('../extensions/pagination/print', async () => {
  const actual = await vi.importActual<
    typeof import('../extensions/pagination/print')
  >('../extensions/pagination/print');
  return { ...actual, getPrintInputs: vi.fn() };
});
vi.mock('../export-stage/print-job', () => ({
  runPrintJob: mocks.runPrintJob,
}));
vi.mock('../export-stage/print-document', () => ({
  buildPrintDocument: mocks.buildPrintDocument,
}));
vi.mock('../export-stage/stage-extensions', () => ({
  buildHeadlessStageExtensions: mocks.buildHeadlessStageExtensions,
}));
vi.mock('../utils/export-watchdog', () => ({
  startExportWatchdog: vi.fn(() => mocks.stopWatchdog),
}));

vi.mock('../utils/helpers', async () => {
  const actual =
    await vi.importActual<typeof import('../utils/helpers')>(
      '../utils/helpers',
    );
  return { ...actual, getTemporaryEditor: vi.fn() };
});

describe('useDdocExport AO3 copy routing', () => {
  let editor: Editor;

  afterEach(() => {
    editor?.destroy();
    vi.mocked(getTemporaryEditor).mockReset();
  });

  it('routes current-tab AO3 export through the active editor option', async () => {
    editor = makeEditor('<p>Active chapter</p>');
    const onClick = vi.fn();
    const copyAo3Html = vi.fn();
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [
          { id: 'chapter-1', name: 'Chapter 1', emoji: null },
          { id: 'chapter-2', name: 'Chapter 2', emoji: null },
        ],
        ydoc: new Y.Doc(),
        exportOptions: [
          {
            icon: 'FileText',
            title: 'Copy HTML',
            onClick,
            isActive: false,
          },
        ],
        copyAo3Html,
      }),
    );

    expect(result.current.getOptionFormat('Copy HTML')).toBe('ao3-html');

    await act(async () => {
      await result.current.handleExportAsync({
        format: 'ao3-html',
        tab: 'current',
      });
    });

    expect(onClick).toHaveBeenCalledOnce();
    expect(copyAo3Html).not.toHaveBeenCalled();
  });

  it('combines all tabs in order and copies body HTML once', async () => {
    editor = makeEditor('<p>Active chapter</p>');
    const firstEditor = {
      commands: {
        exportHtmlContent: vi.fn().mockResolvedValue('<p>First body</p>'),
      },
      destroy: vi.fn(),
    } as unknown as Editor;
    const secondEditor = {
      commands: {
        exportHtmlContent: vi.fn().mockResolvedValue('<p>Second body</p>'),
      },
      destroy: vi.fn(),
    } as unknown as Editor;
    vi.mocked(getTemporaryEditor)
      .mockReturnValueOnce(firstEditor)
      .mockReturnValueOnce(secondEditor);

    let copiedHtml = '';
    const copyAo3Html = vi.fn(async (getHtml: () => Promise<string>) => {
      copiedHtml = await getHtml();
      return true;
    });
    const onClick = vi.fn();
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [
          { id: 'chapter-1', name: 'Chapter & One', emoji: null },
          { id: 'chapter-2', name: 'Chapter 2', emoji: null },
        ],
        ydoc: new Y.Doc(),
        exportOptions: [
          {
            icon: 'FileText',
            title: 'Copy HTML',
            onClick,
            isActive: false,
          },
        ],
        copyAo3Html,
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({
        format: 'ao3-html',
        tab: 'all',
      });
    });

    expect(onClick).not.toHaveBeenCalled();
    expect(copyAo3Html).toHaveBeenCalledOnce();
    expect(copiedHtml).toBe(
      '<h1>Chapter &amp; One</h1>\n<p>First body</p>\n' +
        '<h1>Chapter 2</h1>\n<p>Second body</p>',
    );
    expect(copiedHtml).not.toMatch(/<html|<head|<body|<style/i);
    expect(firstEditor.destroy).toHaveBeenCalledOnce();
    expect(secondEditor.destroy).toHaveBeenCalledOnce();
  });

  it('skips blank tabs while copying populated tabs', async () => {
    editor = makeEditor('<p>Active chapter</p>');
    const populatedEditor = {
      isEmpty: false,
      commands: {
        exportHtmlContent: vi.fn().mockResolvedValue('<p>Chapter body</p>'),
      },
      destroy: vi.fn(),
    } as unknown as Editor;
    const blankEditor = {
      isEmpty: true,
      commands: { exportHtmlContent: vi.fn() },
      destroy: vi.fn(),
    } as unknown as Editor;
    vi.mocked(getTemporaryEditor)
      .mockReturnValueOnce(populatedEditor)
      .mockReturnValueOnce(blankEditor);

    let copiedHtml = '';
    const copyAo3Html = vi.fn(async (getHtml: () => Promise<string>) => {
      copiedHtml = await getHtml();
      return true;
    });
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [
          { id: 'chapter-1', name: 'Chapter 1', emoji: null },
          { id: 'chapter-2', name: 'Blank chapter', emoji: null },
        ],
        ydoc: new Y.Doc(),
        exportOptions: [],
        copyAo3Html,
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({
        format: 'ao3-html',
        tab: 'all',
      });
    });

    expect(copiedHtml).toBe('<h1>Chapter 1</h1>\n<p>Chapter body</p>');
    expect(blankEditor.commands.exportHtmlContent).not.toHaveBeenCalled();
    expect(populatedEditor.destroy).toHaveBeenCalledOnce();
    expect(blankEditor.destroy).toHaveBeenCalledOnce();
  });

  it('copies nothing when every tab is blank', async () => {
    editor = makeEditor('<p>Active chapter</p>');
    const emptyEditor = {
      isEmpty: true,
      commands: { exportHtmlContent: vi.fn() },
      destroy: vi.fn(),
    } as unknown as Editor;
    const sanitizedEmptyEditor = {
      isEmpty: false,
      commands: { exportHtmlContent: vi.fn().mockResolvedValue('   ') },
      destroy: vi.fn(),
    } as unknown as Editor;
    vi.mocked(getTemporaryEditor)
      .mockReturnValueOnce(emptyEditor)
      .mockReturnValueOnce(sanitizedEmptyEditor);

    let copiedHtml: string | undefined;
    const copyAo3Html = vi.fn(async (getHtml: () => Promise<string>) => {
      try {
        copiedHtml = await getHtml();
        return true;
      } catch {
        return false;
      }
    });
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [
          { id: 'chapter-1', name: 'Blank chapter 1', emoji: null },
          { id: 'chapter-2', name: 'Blank chapter 2', emoji: null },
        ],
        ydoc: new Y.Doc(),
        exportOptions: [],
        copyAo3Html,
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({
        format: 'ao3-html',
        tab: 'all',
      });
    });

    expect(copiedHtml).toBeUndefined();
    expect(emptyEditor.commands.exportHtmlContent).not.toHaveBeenCalled();
    expect(sanitizedEmptyEditor.commands.exportHtmlContent).toHaveBeenCalled();
    expect(emptyEditor.destroy).toHaveBeenCalledOnce();
    expect(sanitizedEmptyEditor.destroy).toHaveBeenCalledOnce();
  });
});

describe('useDdocExport with subtabs', () => {
  let editor: Editor;

  afterEach(() => {
    editor?.destroy();
    vi.mocked(getTemporaryEditor).mockReset();
  });

  // Research > Interviews > Round 1, then Plan.
  const tree = [
    { id: 'r', name: 'Research', emoji: null, parentId: null, depth: 1 },
    { id: 'i', name: 'Interviews', emoji: null, parentId: 'r', depth: 2 },
    { id: 'r1', name: 'Round 1', emoji: null, parentId: 'i', depth: 3 },
    { id: 'plan', name: 'Plan', emoji: null, parentId: null, depth: 1 },
  ];

  const tabEditor = (body: string) =>
    ({
      isEmpty: false,
      commands: {
        exportHtmlContent: vi.fn().mockResolvedValue(`<p>${body}</p>`),
        exportMarkdownFile: vi.fn().mockResolvedValue(body),
      },
      destroy: vi.fn(),
    }) as unknown as Editor;

  const mockTabEditors = () =>
    tree.forEach((tab) =>
      vi.mocked(getTemporaryEditor).mockReturnValueOnce(tabEditor(tab.id)),
    );

  it('copies each title at the heading level of its depth', async () => {
    editor = makeEditor('<p>Active</p>');
    mockTabEditors();
    let copiedHtml = '';
    const copyAo3Html = vi.fn(async (getHtml: () => Promise<string>) => {
      copiedHtml = await getHtml();
      return true;
    });
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: tree,
        ydoc: new Y.Doc(),
        exportOptions: [],
        copyAo3Html,
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({
        format: 'ao3-html',
        tab: 'all',
      });
    });

    expect(copiedHtml).toBe(
      '<h1>Research</h1>\n<p>r</p>\n' +
        '<h2>Interviews</h2>\n<p>i</p>\n' +
        '<h3>Round 1</h3>\n<p>r1</p>\n' +
        '<h1>Plan</h1>\n<p>plan</p>',
    );
  });

  it('writes Markdown titles with one # per level', async () => {
    editor = makeEditor('<p>Active</p>');
    mockTabEditors();
    let saved: Blob | null = null;
    const createObjectURL = vi.fn((blob: Blob) => {
      saved = blob;
      return 'blob:subtabs';
    });
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    // jsdom cannot follow the download link; the saved Blob is what we check.
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    try {
      const { result } = renderHook(() =>
        useDdocExport({
          editor,
          tabs: tree,
          ydoc: new Y.Doc(),
          exportOptions: [
            {
              icon: 'FileText',
              title: 'Markdown (.md)',
              onClick: vi.fn(),
              isActive: false,
            },
          ],
        }),
      );
      await act(async () => {
        await result.current.handleExportAsync({
          format: 'md',
          tab: 'all',
          name: 'Doc',
        });
      });
    } finally {
      vi.unstubAllGlobals();
      click.mockRestore();
    }

    expect(saved).not.toBeNull();
    const markdown = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(saved!);
    });
    expect(markdown).toBe(
      '# Research\n\nr\n\n## Interviews\n\ni\n\n### Round 1\n\nr1\n\n# Plan\n\nplan',
    );
  });
});

describe('useDdocExport all-tabs PDF', () => {
  const tabs = [
    { id: 'default', name: 'One', emoji: null },
    { id: 'b', name: 'Two & <Co>', emoji: null },
    { id: 'c', name: 'Three', emoji: null },
  ];
  const pages = { mode: 'pages', paper: 'a4' } as const;
  let ydoc: Y.Doc;
  let editor: Editor;
  let tabEditors: Editor[];

  // The all-tabs path does not branch on schema; only the stage's version does.
  const fillTabs = (schemaVersion: 1 | 2) => {
    tabEditors.forEach((tabEditor) => tabEditor.destroy());
    ydoc = new Y.Doc();
    tabEditors = [];
    for (const [id, text] of [
      ['default', 'first'],
      ['b', 'second'],
      ['c', 'third'],
    ]) {
      const tabEditor = new Editor({
        extensions: getHeadlessExtensions({ ydoc, field: id, schemaVersion }),
        textDirection: 'auto',
      });
      tabEditor.commands.setContent(`<p>${text}</p>`);
      tabEditors.push(tabEditor);
    }
    editor = tabEditors[1];
  };

  const exportAll = async (
    args: Partial<Parameters<typeof useDdocExport>[0]> = {},
    tabList = tabs,
  ) => {
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: tabList,
        ydoc,
        exportOptions: [],
        ...args,
      }),
    );
    await act(async () => {
      await result.current.handleExportAsync({ format: 'pdf', tab: 'all' });
    });
  };

  const built = () => mocks.buildPrintDocument.mock.calls[0][0];
  const kinds = () => built().parts.map((p: { kind: string }) => p.kind);
  const text = (part: { content: unknown }) => JSON.stringify(part.content);

  beforeEach(() => {
    tabEditors = [];
    fillTabs(2);
    vi.mocked(getPrintInputs).mockReturnValue({
      pageSetup: pages,
      isPagesActive: true,
    });
    mocks.buildHeadlessStageExtensions.mockReturnValue([]);
    mocks.buildPrintDocument.mockResolvedValue({
      html: '<p>x</p>',
      options: {},
    });
    mocks.runPrintJob.mockImplementation(async (args) => {
      await args.build(new AbortController().signal);
      return 'printed';
    });
  });

  afterEach(() => {
    tabEditors.forEach((tabEditor) => tabEditor.destroy());
    vi.clearAllMocks();
    vi.mocked(getPrintInputs).mockReset();
  });

  it('builds title page and tab parts in tab order, the open tab from its editor', async () => {
    await exportAll();
    const { parts } = built();
    expect(kinds()).toEqual(['html', 'stage', 'html', 'live', 'html', 'stage']);
    expect(text(parts[1])).toContain('first');
    expect(parts[3].editor).toBe(editor);
    expect(parts[3].inputs).toEqual({ pageSetup: pages, isPagesActive: true });
    expect(text(parts[5])).toContain('third');
  });

  it.each([
    ['Pages is not active (v2)', { pageSetup: pages, isPagesActive: false }, 2],
    ['Pages is not active (v1)', { pageSetup: pages, isPagesActive: false }, 1],
    ['the editor has no print inputs', undefined, 2],
  ] as const)(
    'stages the open tab too when %s',
    async (_label, inputs, schemaVersion) => {
      if (schemaVersion === 1) fillTabs(1);
      vi.mocked(getPrintInputs).mockReturnValue(inputs);
      await exportAll();
      const { parts, stage } = built();
      expect(kinds()).toEqual([
        'html',
        'stage',
        'html',
        'stage',
        'html',
        'stage',
      ]);
      expect(text(parts[3])).toContain('second');
      // A staged open tab prints its Mermaid blocks as its editor shows them.
      expect(parts[3].mermaidViews).toEqual({
        blocks: [],
        fallback: 'preview',
      });
      // Only the open tab has tweet cards on screen to measure.
      expect(parts[3].tweetHeights).toEqual([]);
      expect(parts[1].tweetHeights).toBeUndefined();
      expect(stage.schemaVersion).toBe(schemaVersion);
    },
  );

  it('uses the given stage source as-is, with no Mermaid views', async () => {
    const stageSource = { extensions: [], schemaVersion: 2 as const };
    await exportAll({
      headlessPdf: () => ({ contentDoc: ydoc, stageSource }),
    });
    expect(built().stage).toBe(stageSource);
    expect(mocks.buildHeadlessStageExtensions).not.toHaveBeenCalled();
    const views = built().parts.map(
      (p: { mermaidViews?: unknown }) => p.mermaidViews,
    );
    expect(views.every((value: unknown) => value === undefined)).toBe(true);
    expect(
      built().parts.every(
        (p: { tweetHeights?: unknown }) => p.tweetHeights === undefined,
      ),
    ).toBe(true);
  });

  it.each([
    ['source from an editable editor', () => {}, 'source'],
    [
      'diagrams from a read-only editor',
      () => editor.setEditable(false),
      'preview',
    ],
    [
      'diagrams when the print inputs say preview mode',
      () =>
        vi.mocked(getPrintInputs).mockReturnValue({
          pageSetup: pages,
          isPagesActive: true,
          isPreviewMode: true,
        }),
      'preview',
    ],
  ] as const)(
    'prints the other tabs’ Mermaid blocks as %s',
    async (_label, arrange, fallback) => {
      arrange();
      await exportAll();
      const { parts } = built();
      expect(parts[1].mermaidViews).toEqual({ fallback });
      expect(parts[5].mermaidViews).toEqual({ fallback });
    },
  );

  it('builds no stage when every tab has a live layout', async () => {
    await exportAll({}, [tabs[1]]);
    expect(kinds()).toEqual(['html', 'live']);
    expect(built().stage).toBeUndefined();
  });

  it('escapes the tab title and keeps its heading level', async () => {
    const subtabs = [
      { id: 'default', name: 'One', emoji: null, parentId: null, depth: 1 },
      {
        id: 'b',
        name: 'Two & <Co>',
        emoji: null,
        parentId: 'default',
        depth: 2,
      },
      { id: 'c', name: '  Three\n  3 ', emoji: null, parentId: 'b', depth: 3 },
    ];
    await exportAll({}, subtabs);
    const htmls = built()
      .parts.filter((p: { kind: string }) => p.kind === 'html')
      .map((p: { html: string }) => p.html);
    expect(htmls).toEqual([
      '<section class="tab-title-page"><h1 class="tab-title-page__text">One</h1></section>',
      '<section class="tab-title-page"><h2 class="tab-title-page__text">Two &amp; &lt;Co&gt;</h2></section>',
      '<section class="tab-title-page"><h3 class="tab-title-page__text">Three 3</h3></section>',
    ]);
  });

  it('without a signal, aborts its job when the editor is destroyed', async () => {
    let release: () => void = () => {};
    mocks.runPrintJob.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve('cancelled'))),
    );
    const { result } = renderHook(() =>
      useDdocExport({ editor, tabs, ydoc, exportOptions: [] }),
    );
    const job = result.current.handleExportAsync({
      format: 'pdf',
      tab: 'all',
    });
    try {
      await vi.waitFor(() => expect(mocks.runPrintJob).toHaveBeenCalled());
      const signal: AbortSignal = mocks.runPrintJob.mock.calls[0][0].signal;
      expect(signal.aborted).toBe(false);
      editor.destroy();
      expect(signal.aborted).toBe(true);
    } finally {
      release();
      await job;
    }
  });

  it.each([
    [
      'building the parts',
      () => {
        vi.spyOn(ydoc, 'getXmlFragment').mockImplementation(() => {
          throw new Error('fragment boom');
        });
      },
      'fragment boom',
    ],
    [
      'resolving the stage source',
      () => {
        vi.mocked(getPrintInputs).mockReturnValue(undefined);
        mocks.buildHeadlessStageExtensions.mockImplementation(() => {
          throw new Error('stage boom');
        });
      },
      'stage boom',
    ],
  ])(
    'a throw while %s rejects the job build and is not reported by runExport',
    async (_label, arrange, message) => {
      const onExportError = vi.fn();
      let buildError: unknown;
      mocks.runPrintJob.mockImplementation(async (args) => {
        buildError = await args.build(new AbortController().signal).then(
          () => undefined,
          (error: unknown) => error,
        );
        return 'failed';
      });
      arrange();
      await exportAll({ onExportError });
      expect(buildError).toEqual(new Error(message));
      expect(mocks.buildPrintDocument).not.toHaveBeenCalled();
      expect(onExportError).not.toHaveBeenCalled();
    },
  );

  it('reports failures to its own handler, else to the print inputs’ one', async () => {
    const inputsHandler = vi.fn();
    const propHandler = vi.fn();
    vi.mocked(getPrintInputs).mockReturnValue({
      pageSetup: pages,
      isPagesActive: true,
      onExportError: inputsHandler,
    });
    await exportAll();
    await exportAll({ onExportError: propHandler });
    const [first, second] = mocks.runPrintJob.mock.calls.map(([args]) => args);
    expect(first.onExportError).toBe(inputsHandler);
    expect(first.stage).toBe('all-tabs:pages');
    expect(second.onExportError).toBe(propHandler);
  });

  it('runs as a print, not a PDF export, when asked to print all tabs', async () => {
    const { result } = renderHook(() =>
      useDdocExport({ editor, tabs, ydoc, exportOptions: [] }),
    );
    await act(async () => {
      await result.current.printAllTabs();
    });
    const [job] = mocks.runPrintJob.mock.calls[0];
    expect(job.format).toBe('print');
    expect(job.progressText).toBe('Preparing to print ...');
    expect(kinds()).toEqual(['html', 'stage', 'html', 'live', 'html', 'stage']);
  });

  it('prints only the open tab, with no title page, from printCurrentTab', async () => {
    const { result } = renderHook(() =>
      useDdocExport({ editor, tabs, ydoc, exportOptions: [] }),
    );
    await act(async () => {
      await result.current.printCurrentTab();
    });
    const [job] = mocks.runPrintJob.mock.calls[0];
    expect(job.format).toBe('print');
    expect(kinds()).toEqual(['live']);
    expect(built().parts[0].editor).toBe(editor);
  });
});

describe('useDdocExport PDF watchdog', () => {
  let editor: Editor;

  afterEach(() => {
    editor?.destroy();
    mocks.stopWatchdog.mockReset();
  });

  it.each([
    ['stops it before a single-tab PDF runs', 'PDF (.pdf)', 'pdf', true],
    [
      'keeps it running through a TXT export',
      'Plain Text (.txt)',
      'txt',
      false,
    ],
  ] as const)('%s', async (_label, title, format, stopsFirst) => {
    editor = makeEditor('<p>Hello</p>');
    const onClick = vi.fn();
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [{ id: 'default', name: 'One', emoji: null }],
        ydoc: new Y.Doc(),
        exportOptions: [{ icon: 'FileText', title, onClick, isActive: false }],
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({ format, tab: 'current' });
    });

    expect(onClick).toHaveBeenCalledOnce();
    const stoppedFirst =
      mocks.stopWatchdog.mock.invocationCallOrder[0] <
      onClick.mock.invocationCallOrder[0];
    expect(stoppedFirst).toBe(stopsFirst);
  });
});
