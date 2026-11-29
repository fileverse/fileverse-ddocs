import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { toUint8Array } from 'js-base64';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import {
  createHeadlessEditorRuntime,
  TabbedJSONContent,
} from './use-headless-editor';
import {
  HeadlessEditorExportOption,
  useExportHeadlessEditorContent,
} from './use-export-headless-editor-content';
import { handleContentPrint } from '../utils/handle-print';
import { getTemporaryEditor } from '../utils/helpers';
import { setPrintInputs } from '../extensions/pagination/print';
import { buildHeadlessStageExtensions } from '../export-stage/stage-extensions';
import type { PageSetup, FontDescriptor } from '../types';

const mocks = vi.hoisted(() => ({
  runPrintJob: vi.fn(),
  buildPrintDocument: vi.fn(),
  registerFonts: vi.fn(),
}));

vi.mock('../utils/handle-print', () => ({ handleContentPrint: vi.fn() }));
vi.mock('../export-stage/print-job', () => ({
  runPrintJob: mocks.runPrintJob,
}));
vi.mock('../export-stage/print-document', () => ({
  buildPrintDocument: mocks.buildPrintDocument,
}));
vi.mock('../utils/font-loader', async () => {
  const actual = await vi.importActual<typeof import('../utils/font-loader')>(
    '../utils/font-loader',
  );
  return { ...actual, registerFonts: mocks.registerFonts };
});
vi.mock('../extensions/pagination/print', async () => {
  const actual = await vi.importActual<
    typeof import('../extensions/pagination/print')
  >('../extensions/pagination/print');
  return { ...actual, setPrintInputs: vi.fn(actual.setPrintInputs) };
});
vi.mock('../export-stage/stage-extensions', async () => {
  const actual = await vi.importActual<
    typeof import('../export-stage/stage-extensions')
  >('../export-stage/stage-extensions');
  return {
    ...actual,
    buildHeadlessStageExtensions: vi.fn(actual.buildHeadlessStageExtensions),
  };
});
vi.mock('../utils/helpers', async () => {
  const actual =
    await vi.importActual<typeof import('../utils/helpers')>(
      '../utils/helpers',
    );
  return { ...actual, getTemporaryEditor: vi.fn(actual.getTemporaryEditor) };
});

const pages: PageSetup = { mode: 'pages', paper: 'a4' };

const paragraph = (text: string): JSONContent => ({
  type: 'doc',
  content: [
    text
      ? { type: 'paragraph', content: [{ type: 'text', text }] }
      : { type: 'paragraph' },
  ],
});

const encodedDoc = (text: string, schemaVersion: 1 | 2 = 2) => {
  const { convertJSONContentToYjsEncodedString, cleanup } =
    createHeadlessEditorRuntime().getYjsConvertor({ schemaVersion });
  const content = convertJSONContentToYjsEncodedString(paragraph(text));
  cleanup();
  return content;
};

const encodedTabbedDoc = (texts: string[], schemaVersion: 1 | 2 = 2) => {
  const { convertTabbedJSONContentToYjsEncodedString, cleanup } =
    createHeadlessEditorRuntime().getYjsConvertor({ schemaVersion });
  const template: TabbedJSONContent = {
    type: 'tabbed-doc',
    title: 'Doc',
    tabs: texts.map((text, index) => ({
      name: `Tab ${index + 1}`,
      emoji: null,
      content: paragraph(text),
    })),
  };
  const content = convertTabbedJSONContentToYjsEncodedString(template);
  cleanup();
  return content;
};

type HookProps = Parameters<typeof useExportHeadlessEditorContent>[0];

const openSession = (
  option: HeadlessEditorExportOption,
  hookProps?: HookProps,
) => {
  const rendered = renderHook(() => useExportHeadlessEditorContent(hookProps));
  act(() => rendered.result.current.exportContent(option));
  return rendered;
};

const exportPdf = async (
  option: HeadlessEditorExportOption,
  tab: 'current' | 'all' = 'current',
  hookProps?: HookProps,
) => {
  const rendered = openSession(option, hookProps);
  await act(async () => {
    await rendered.result.current.exportModalProps.onExport({
      format: 'pdf',
      tab,
    });
  });
  return rendered;
};

const lastBuild = () => {
  const calls = mocks.buildPrintDocument.mock.calls;
  return calls[calls.length - 1][0];
};

describe('useExportHeadlessEditorContent PDF', () => {
  beforeEach(() => {
    mocks.runPrintJob.mockImplementation(async (args) => {
      await args.build(args.signal ?? new AbortController().signal);
      return 'printed';
    });
    mocks.buildPrintDocument.mockResolvedValue({ html: '<p/>', options: {} });
  });

  afterEach(() => {
    mocks.runPrintJob.mockReset();
    mocks.buildPrintDocument.mockReset();
    mocks.registerFonts.mockReset();
    vi.mocked(handleContentPrint).mockReset();
    vi.mocked(getTemporaryEditor).mockClear();
    vi.mocked(setPrintInputs).mockClear();
    vi.mocked(buildHeadlessStageExtensions).mockClear();
  });

  it('prints the active tab through a stage with the doc’s font, CSS and fetchers', async () => {
    const fonts: FontDescriptor[] = [
      { name: 'Lora', family: 'Lora, serif', url: 'https://f.test/lora.woff2' },
    ];
    const ipfsImageFetchFn = vi.fn();
    const fetchV1ImageFn = vi.fn();
    const content = encodedDoc('Hello');
    const decoded = new Y.Doc();
    Y.applyUpdate(decoded, toUint8Array(content));
    const activeTabJson = yXmlFragmentToProsemirrorJSON(
      decoded.getXmlFragment('default'),
    );
    await exportPdf({
      content,
      pageSetup: pages,
      fontFamily: 'Lora',
      customCSS: 'p{}',
      fonts,
      ipfsImageFetchFn,
      fetchV1ImageFn,
    });

    expect(mocks.registerFonts).toHaveBeenCalledWith(fonts);
    expect(mocks.runPrintJob).toHaveBeenCalledOnce();
    expect(mocks.runPrintJob.mock.calls[0][0]).toMatchObject({
      showProgress: true,
      progressText: 'Exporting PDF file ...',
      format: 'pdf',
      stage: 'headless:pdf',
    });
    const { parts, stage } = lastBuild();
    expect(parts).toEqual([{ kind: 'stage', content: activeTabJson }]);
    expect(JSON.stringify(activeTabJson)).toContain('Hello');
    expect(stage.documentStyling).toEqual({
      fontFamily: 'Lora',
      pageSetup: pages,
      orientation: undefined,
    });
    expect(stage.customCSS).toBe('p{}');
    expect(stage.ipfsImageFetchFn).toBe(ipfsImageFetchFn);
    expect(stage.fetchV1ImageFn).toBe(fetchV1ImageFn);
    expect(buildHeadlessStageExtensions).toHaveBeenCalledWith(
      expect.objectContaining({ ipfsImageFetchFn, fetchV1ImageFn }),
    );
    expect(stage.extensions).toBe(
      vi.mocked(buildHeadlessStageExtensions).mock.results[0].value,
    );
    expect(handleContentPrint).not.toHaveBeenCalled();
    expect(getTemporaryEditor).not.toHaveBeenCalled();
  });

  it('does not register fonts when none are given', async () => {
    await exportPdf({ content: encodedDoc('Hello'), pageSetup: pages });
    expect(mocks.registerFonts).not.toHaveBeenCalled();
  });

  it('stages a Pageless doc as well', async () => {
    await exportPdf({ content: encodedDoc('Hello') });
    expect(mocks.buildPrintDocument).toHaveBeenCalledOnce();
    expect(lastBuild().parts[0].kind).toBe('stage');
    expect(lastBuild().stage.documentStyling.pageSetup).toBeUndefined();
    expect(handleContentPrint).not.toHaveBeenCalled();

    mocks.buildPrintDocument.mockClear();
    await exportPdf({
      content: encodedDoc('Hello'),
      pageSetup: { mode: 'pageless', paper: 'a4' },
    });
    expect(mocks.buildPrintDocument).toHaveBeenCalledOnce();
    expect(handleContentPrint).not.toHaveBeenCalled();
  });

  it.each([
    [1, 1],
    [2, 2],
  ] as const)(
    'builds the stage set for the doc’s schema (v%i blob)',
    async (blobVersion, expected) => {
      await exportPdf({
        content: encodedDoc('Hello', blobVersion),
        pageSetup: pages,
      });
      expect(buildHeadlessStageExtensions).toHaveBeenCalledWith(
        expect.objectContaining({ schemaVersion: expected }),
      );
      expect(lastBuild().stage.schemaVersion).toBe(expected);
    },
  );

  it('prints the active tab’s fragment, not the first tab', async () => {
    await exportPdf({ content: encodedTabbedDoc(['First', 'Second']) });
    const text = JSON.stringify(lastBuild().parts[0].content);
    expect(text).toContain('First');
    expect(text).not.toContain('Second');
  });

  it('prints an empty tab', async () => {
    await exportPdf({ content: encodedDoc('') });
    expect(lastBuild().parts).toHaveLength(1);
    expect(lastBuild().parts[0].kind).toBe('stage');
  });

  it.each([
    [1, 1],
    [2, 2],
  ] as const)(
    'all tabs: every tab is a stage part from its fragment and the source is the session’s (v%i)',
    async (blobVersion, expected) => {
      await exportPdf(
        {
          content: encodedTabbedDoc(['First', 'Second'], blobVersion),
          pageSetup: pages,
          fontFamily: 'Lora',
          customCSS: 'p{}',
        },
        'all',
      );
      expect(mocks.runPrintJob).toHaveBeenCalledOnce();
      expect(mocks.runPrintJob.mock.calls[0][0].stage).toBe('all-tabs:pages');
      const { parts, stage } = lastBuild();
      const stageParts = parts.filter(
        (part: { kind: string }) => part.kind === 'stage',
      );
      expect(stageParts).toHaveLength(2);
      expect(JSON.stringify(stageParts[0].content)).toContain('First');
      expect(JSON.stringify(stageParts[1].content)).toContain('Second');
      expect(stage.customCSS).toBe('p{}');
      expect(stage.schemaVersion).toBe(expected);
      expect(stage.documentStyling.fontFamily).toBe('Lora');
      expect(buildHeadlessStageExtensions).toHaveBeenCalledOnce();
      expect(handleContentPrint).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['Pages', pages],
    ['Pageless', undefined],
  ] as const)(
    'registers print inputs for the session editor in %s mode',
    (_label, pageSetup) => {
      const onExportError = vi.fn();
      const ipfsImageFetchFn = vi.fn();
      const fetchV1ImageFn = vi.fn();
      openSession(
        {
          content: encodedDoc('Hello'),
          pageSetup,
          orientation: 'landscape',
          fontFamily: 'Lora',
          ipfsImageFetchFn,
          fetchV1ImageFn,
        },
        { onExportError },
      );
      expect(setPrintInputs).toHaveBeenCalledOnce();
      const inputs = vi.mocked(setPrintInputs).mock.calls[0][1]!();
      expect(inputs).toMatchObject({
        pageSetup,
        orientation: 'landscape',
        isPagesActive: false,
        fontFamily: 'Lora',
        ipfsImageFetchFn,
        fetchV1ImageFn,
      });
      const error = new Error('x');
      inputs.onExportError?.(error, { format: 'pdf', stage: 'layout' });
      expect(onExportError).toHaveBeenCalledWith(error, {
        format: 'pdf',
        stage: 'layout',
      });
    },
  );

  it('passes failures to onExportError with a context', async () => {
    const onExportError = vi.fn();
    const error = new Error('fonts failed');
    mocks.runPrintJob.mockImplementation(async (args) => {
      args.onExportError(error, { format: 'pdf', stage: 'fonts' });
      return 'failed';
    });
    await exportPdf({ content: encodedDoc('Hello') }, 'current', {
      onExportError,
    });
    expect(onExportError).toHaveBeenCalledOnce();
    expect(onExportError).toHaveBeenCalledWith(error, {
      format: 'pdf',
      stage: 'fonts',
    });
  });

  it('still accepts a handler that takes only the error', async () => {
    const onExportError = vi.fn((error: unknown) => void error);
    const error = new Error('boom');
    mocks.runPrintJob.mockImplementation(async (args) => {
      args.onExportError(error, { format: 'pdf', stage: 'layout' });
      return 'failed';
    });
    await exportPdf({ content: encodedDoc('Hello') }, 'all', {
      onExportError,
    });
    expect(onExportError).toHaveBeenCalledOnce();
    expect(onExportError.mock.calls[0][0]).toBe(error);
  });

  it('passes no handler to the job when the hook has none', async () => {
    await exportPdf({ content: encodedDoc('Hello') });
    expect(mocks.runPrintJob.mock.calls[0][0].onExportError).toBeUndefined();
  });

  it('aborts the job’s signal once the session is cleared', async () => {
    await exportPdf({ content: encodedDoc('Hello') });
    const signal: AbortSignal = mocks.runPrintJob.mock.calls[0][0].signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
  });

  it('aborts a job in flight when the hook unmounts', async () => {
    let signal: AbortSignal | undefined;
    mocks.runPrintJob.mockImplementation(async (args) => {
      signal = args.signal;
      await new Promise(() => {});
    });
    const rendered = openSession({ content: encodedDoc('Hello') });
    act(() => {
      void rendered.result.current.exportModalProps.onExport({
        format: 'pdf',
        tab: 'current',
      });
    });
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal!.aborted).toBe(false);
    rendered.unmount();
    expect(signal!.aborted).toBe(true);
  });

  it('aborts an all-tabs job in flight when the hook unmounts', async () => {
    let signal: AbortSignal | undefined;
    mocks.runPrintJob.mockImplementation(async (args) => {
      signal = args.signal;
      await new Promise(() => {});
    });
    const rendered = openSession({
      content: encodedTabbedDoc(['First', 'Second']),
    });
    act(() => {
      void rendered.result.current.exportModalProps.onExport({
        format: 'pdf',
        tab: 'all',
      });
    });
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal!.aborted).toBe(false);
    rendered.unmount();
    expect(signal!.aborted).toBe(true);
  });

  it('keeps the other formats on a temporary editor', async () => {
    const createObjectURL = vi.fn(() => 'blob:text');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const rendered = openSession({ content: encodedDoc('Hello') });
    await act(async () => {
      await rendered.result.current.exportModalProps.onExport({
        format: 'txt',
        tab: 'current',
      });
    });
    expect(getTemporaryEditor).toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(mocks.runPrintJob).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    click.mockRestore();
  });
});
