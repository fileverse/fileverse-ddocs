import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { fromUint8Array, toUint8Array } from 'js-base64';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import {
  createHeadlessEditorRuntime,
  TabbedJSONContent,
} from './use-headless-editor';
import {
  HeadlessEditorExportOption,
  useExportHeadlessEditorContent,
} from './use-export-headless-editor-content';
import { buildHeadlessStageExtensions } from '../export-stage/stage-extensions';
import {
  ACTIVE_TAB_STATE_KEY,
  getTabsYdocNodes,
} from '../components/tabs/utils/tab-utils';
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
vi.mock('../export-stage/stage-extensions', async () => {
  const actual = await vi.importActual<
    typeof import('../export-stage/stage-extensions')
  >('../export-stage/stage-extensions');
  return {
    ...actual,
    buildHeadlessStageExtensions: vi.fn(actual.buildHeadlessStageExtensions),
  };
});

const pages: PageSetup = { mode: 'pages', paper: 'a4' };

const paragraph = (text: string): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const encodedDoc = (text: string, schemaVersion: 1 | 2 = 2) => {
  const { convertJSONContentToYjsEncodedString, cleanup } =
    createHeadlessEditorRuntime().getYjsConvertor({ schemaVersion });
  const content = convertJSONContentToYjsEncodedString(paragraph(text));
  cleanup();
  return content;
};

const encodedTabbedDoc = (texts: string[]) => {
  const { convertTabbedJSONContentToYjsEncodedString, cleanup } =
    createHeadlessEditorRuntime().getYjsConvertor({ schemaVersion: 2 });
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
  hookProps?: HookProps,
) => {
  const rendered = openSession(option, hookProps);
  await act(async () => {
    await rendered.result.current.exportModalProps.onExport({
      format: 'pdf',
      tab: 'current',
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
    expect(mocks.runPrintJob.mock.calls[0][0].stage).toBe('headless:pdf');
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
  });

  it.each([1, 2] as const)(
    'builds the stage set for the doc’s schema (v%i blob)',
    async (schemaVersion) => {
      await exportPdf({
        content: encodedDoc('Hello', schemaVersion),
        pageSetup: pages,
      });
      expect(buildHeadlessStageExtensions).toHaveBeenCalledWith(
        expect.objectContaining({ schemaVersion }),
      );
      expect(lastBuild().stage.schemaVersion).toBe(schemaVersion);
    },
  );

  it('prints only the open tab of a tabbed doc', async () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, toUint8Array(encodedTabbedDoc(['First', 'Second'])));
    const tabNodes = getTabsYdocNodes(doc);
    tabNodes.tabState.set(ACTIVE_TAB_STATE_KEY, tabNodes.order.get(1));
    await exportPdf({ content: fromUint8Array(Y.encodeStateAsUpdate(doc)) });
    const text = JSON.stringify(lastBuild().parts[0].content);
    expect(text).toContain('Second');
    expect(text).not.toContain('First');
  });

  it('prints a doc stored as JSON, with no Yjs state', async () => {
    await exportPdf({ content: paragraph('Legacy') as unknown as string });
    expect(JSON.stringify(lastBuild().parts[0].content)).toContain('Legacy');
  });

  it('passes failures to onExportError with a context', async () => {
    const onExportError = vi.fn();
    const error = new Error('fonts failed');
    mocks.runPrintJob.mockImplementation(async (args) => {
      args.onExportError(error, { format: 'pdf', stage: 'fonts' });
      return 'failed';
    });
    await exportPdf({ content: encodedDoc('Hello') }, { onExportError });
    expect(onExportError).toHaveBeenCalledOnce();
    expect(onExportError).toHaveBeenCalledWith(error, {
      format: 'pdf',
      stage: 'fonts',
    });
  });

  it.each([
    ['current', encodedDoc('Hello')],
    ['all', encodedTabbedDoc(['First', 'Second'])],
  ])(
    'aborts a %s-tab job in flight when the hook unmounts',
    async (tab, content) => {
      let signal: AbortSignal | undefined;
      mocks.runPrintJob.mockImplementation(async (args) => {
        signal = args.signal;
        await new Promise(() => {});
      });
      const rendered = openSession({ content });
      act(() => {
        void rendered.result.current.exportModalProps.onExport({
          format: 'pdf',
          tab,
        });
      });
      await vi.waitFor(() => expect(signal).toBeDefined());
      expect(signal!.aborted).toBe(false);
      rendered.unmount();
      expect(signal!.aborted).toBe(true);
    },
  );

  it('keeps the other formats off the print job', async () => {
    const createObjectURL = vi.fn(() => 'blob:text');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    try {
      const rendered = openSession({ content: encodedDoc('Hello') });
      await act(async () => {
        await rendered.result.current.exportModalProps.onExport({
          format: 'txt',
          tab: 'current',
        });
      });
      expect(createObjectURL).toHaveBeenCalledOnce();
      expect(mocks.runPrintJob).not.toHaveBeenCalled();
      expect(buildHeadlessStageExtensions).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      click.mockRestore();
    }
  });
});
