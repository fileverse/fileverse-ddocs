import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { Editor } from '@tiptap/react';
import { makeEditor } from '../utils/make-editor';
import { getTemporaryEditor } from '../utils/helpers';
import { getHeadlessExtensions } from './use-headless-editor';
import { useDdocExport } from './use-ddoc-export';
import { handleContentPrint } from '../utils/handle-print';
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

describe.each([1, 2] as const)(
  'useDdocExport all-tabs PDF (v%i)',
  (schemaVersion) => {
    const tabs = [
      { id: 'default', name: 'One', emoji: null },
      { id: 'b', name: 'Two & <Co>', emoji: null },
      { id: 'c', name: 'Three', emoji: null },
    ];
    const pages = { mode: 'pages', paper: 'a4' } as const;
    let ydoc: Y.Doc;
    let editor: Editor;
    let tabEditors: Editor[];

    const fillTab = (id: string, text: string) => {
      const tabEditor = new Editor({
        extensions: getHeadlessExtensions({ ydoc, field: id, schemaVersion }),
        textDirection: 'auto',
      });
      tabEditor.commands.setContent(`<p>${text}</p>`);
      tabEditors.push(tabEditor);
      return tabEditor;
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

    const builtParts = () => mocks.buildPrintDocument.mock.calls[0][0].parts;

    beforeEach(() => {
      ydoc = new Y.Doc();
      tabEditors = [];
      fillTab('default', 'first');
      editor = fillTab('b', 'second');
      fillTab('c', 'third');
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
      const parts = builtParts();
      expect(parts.map((p: { kind: string }) => p.kind)).toEqual([
        'html',
        'stage',
        'html',
        'live',
        'html',
        'stage',
      ]);
      expect(parts[1].content).toEqual(
        yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment('default')),
      );
      expect(parts[3].editor).toBe(editor);
      expect(parts[3].inputs).toEqual({
        pageSetup: pages,
        isPagesActive: true,
      });
      expect(parts[5].content).toEqual(
        yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment('c')),
      );
    });

    it('stages the open tab too when Pages is not active', async () => {
      vi.mocked(getPrintInputs).mockReturnValue({
        pageSetup: pages,
        isPagesActive: false,
      });
      await exportAll();
      const { parts, stage } = mocks.buildPrintDocument.mock.calls[0][0];
      expect(parts.map((p: { kind: string }) => p.kind)).toEqual([
        'html',
        'stage',
        'html',
        'stage',
        'html',
        'stage',
      ]);
      expect(parts[3].content).toEqual(
        yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment('b')),
      );
      expect(stage.schemaVersion).toBe(schemaVersion);
    });

    it('stages every tab when the editor has no print inputs', async () => {
      vi.mocked(getPrintInputs).mockReturnValue(undefined);
      await exportAll();
      const kinds = builtParts().map((p: { kind: string }) => p.kind);
      expect(kinds.filter((kind: string) => kind === 'stage')).toHaveLength(3);
      expect(kinds).not.toContain('live');
    });

    it('takes the open tab content from the fragment, not the editor', async () => {
      vi.mocked(getPrintInputs).mockReturnValue({
        pageSetup: pages,
        isPagesActive: false,
      });
      const getJSON = vi.spyOn(editor, 'getJSON');
      await exportAll();
      expect(getJSON).not.toHaveBeenCalled();
    });

    it('uses the given stage source as-is', async () => {
      const stageSource = {
        extensions: [],
        schemaVersion: 2 as const,
      };
      await exportAll({ stageSource });
      expect(mocks.buildPrintDocument.mock.calls[0][0].stage).toBe(stageSource);
      expect(mocks.buildHeadlessStageExtensions).not.toHaveBeenCalled();
    });

    it('prints the other tabs’ Mermaid blocks as source from an editable editor', async () => {
      await exportAll();
      const parts = builtParts();
      expect(parts[1].mermaidViews).toEqual({ fallback: 'source' });
      expect(parts[5].mermaidViews).toEqual({ fallback: 'source' });
    });

    it('prints the other tabs’ Mermaid blocks as diagrams from a read-only editor', async () => {
      editor.setEditable(false);
      await exportAll();
      const parts = builtParts();
      expect(parts[1].mermaidViews).toEqual({ fallback: 'preview' });
      expect(parts[5].mermaidViews).toEqual({ fallback: 'preview' });
    });

    it('takes the preview mode from the print inputs when they give it', async () => {
      vi.mocked(getPrintInputs).mockReturnValue({
        pageSetup: pages,
        isPagesActive: true,
        isPreviewMode: true,
      });
      await exportAll();
      expect(builtParts()[1].mermaidViews).toEqual({ fallback: 'preview' });
    });

    it('a staged open tab prints its Mermaid blocks as its editor shows them', async () => {
      vi.mocked(getPrintInputs).mockReturnValue({
        pageSetup: pages,
        isPagesActive: false,
      });
      await exportAll();
      expect(builtParts()[3].mermaidViews).toEqual({
        blocks: [],
        fallback: 'preview',
      });
    });

    it('passes no Mermaid views with a given stage source (the headless hook)', async () => {
      await exportAll({ stageSource: { extensions: [], schemaVersion: 2 } });
      const views = builtParts().map(
        (p: { mermaidViews?: unknown }) => p.mermaidViews,
      );
      expect(views.every((value: unknown) => value === undefined)).toBe(true);
    });

    it('builds no stage when every tab has a live layout', async () => {
      await exportAll({}, [tabs[1]]);
      const { parts, stage } = mocks.buildPrintDocument.mock.calls[0][0];
      expect(parts.map((p: { kind: string }) => p.kind)).toEqual([
        'html',
        'live',
      ]);
      expect(stage).toBeUndefined();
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
        {
          id: 'c',
          name: '  Three\n  3 ',
          emoji: null,
          parentId: 'b',
          depth: 3,
        },
      ];
      await exportAll({}, subtabs);
      const htmls = builtParts()
        .filter((p: { kind: string }) => p.kind === 'html')
        .map((p: { html: string }) => p.html);
      expect(htmls).toEqual([
        '<section class="tab-title-page"><h1 class="tab-title-page__text">One</h1></section>',
        '<section class="tab-title-page"><h2 class="tab-title-page__text">Two &amp; &lt;Co&gt;</h2></section>',
        '<section class="tab-title-page"><h3 class="tab-title-page__text">Three 3</h3></section>',
      ]);
    });

    it('runs one print job with the all-tabs settings', async () => {
      await exportAll();
      expect(mocks.runPrintJob).toHaveBeenCalledOnce();
      expect(mocks.runPrintJob.mock.calls[0][0]).toMatchObject({
        showProgress: true,
        progressText: 'Exporting PDF file ...',
        format: 'pdf',
        stage: 'all-tabs:pages',
      });
      expect(mocks.runPrintJob.mock.calls[0][0].rethrow).toBeUndefined();
    });

    it('hands the given signal to the print job', async () => {
      const { signal } = new AbortController();
      await exportAll({ signal });
      expect(mocks.runPrintJob.mock.calls[0][0].signal).toBe(signal);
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

    it('stops listening for the editor’s destroy once the job ends', async () => {
      await exportAll();
      const signal: AbortSignal = mocks.runPrintJob.mock.calls[0][0].signal;
      editor.destroy();
      expect(signal.aborted).toBe(false);
    });

    it('does not read the Y.Doc when the job is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const getXmlFragment = vi.spyOn(ydoc, 'getXmlFragment');
      let buildError: unknown;
      mocks.runPrintJob.mockImplementation(async (args) => {
        buildError = await args.build(args.signal).then(
          () => undefined,
          (error: unknown) => error,
        );
        return 'cancelled';
      });
      await exportAll({ signal: controller.signal });
      expect(buildError).toBe(controller.signal.reason);
      expect(getXmlFragment).not.toHaveBeenCalled();
      expect(mocks.buildPrintDocument).not.toHaveBeenCalled();
    });

    it('hands the job to runPrintJob after stopping its own watchdog', async () => {
      await exportAll();
      expect(mocks.stopWatchdog.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.runPrintJob.mock.invocationCallOrder[0],
      );
    });

    it('reports a failure once', async () => {
      const onExportError = vi.fn();
      const error = new Error('boom');
      mocks.runPrintJob.mockImplementation(async (args) => {
        args.onExportError(error, { format: 'pdf', stage: 'all-tabs:pages' });
        return 'failed';
      });
      await exportAll({ onExportError });
      expect(onExportError).toHaveBeenCalledOnce();
      expect(onExportError).toHaveBeenCalledWith(error, {
        format: 'pdf',
        stage: 'all-tabs:pages',
      });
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

    it('falls back to the print inputs error handler', async () => {
      const inputsHandler = vi.fn();
      vi.mocked(getPrintInputs).mockReturnValue({
        pageSetup: pages,
        isPagesActive: true,
        onExportError: inputsHandler,
      });
      await exportAll();
      expect(mocks.runPrintJob.mock.calls[0][0].onExportError).toBe(
        inputsHandler,
      );
    });

    it('never prints the plain HTML of a tab', async () => {
      await exportAll();
      expect(handleContentPrint).not.toHaveBeenCalled();
      expect(getTemporaryEditor).not.toHaveBeenCalled();
    });
  },
);

describe('useDdocExport PDF watchdog', () => {
  let editor: Editor;

  afterEach(() => {
    editor?.destroy();
    mocks.stopWatchdog.mockReset();
  });

  it('stops its own watchdog before a single-tab PDF runs', async () => {
    editor = makeEditor('<p>Hello</p>');
    const onClick = vi.fn();
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [{ id: 'default', name: 'One', emoji: null }],
        ydoc: new Y.Doc(),
        exportOptions: [
          { icon: 'FileExport', title: 'PDF (.pdf)', onClick, isActive: false },
        ],
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({ format: 'pdf', tab: 'current' });
    });

    expect(onClick).toHaveBeenCalledOnce();
    expect(mocks.stopWatchdog.mock.invocationCallOrder[0]).toBeLessThan(
      onClick.mock.invocationCallOrder[0],
    );
  });

  it('keeps its watchdog running through a single-tab export of another format', async () => {
    editor = makeEditor('<p>Hello</p>');
    const onClick = vi.fn();
    const { result } = renderHook(() =>
      useDdocExport({
        editor,
        tabs: [{ id: 'default', name: 'One', emoji: null }],
        ydoc: new Y.Doc(),
        exportOptions: [
          {
            icon: 'FileText',
            title: 'Plain Text (.txt)',
            onClick,
            isActive: false,
          },
        ],
      }),
    );

    await act(async () => {
      await result.current.handleExportAsync({ format: 'txt', tab: 'current' });
    });

    expect(mocks.stopWatchdog).toHaveBeenCalledOnce();
    expect(mocks.stopWatchdog.mock.invocationCallOrder[0]).toBeGreaterThan(
      onClick.mock.invocationCallOrder[0],
    );
  });
});
