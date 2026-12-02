import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Editor, JSONContent } from '@tiptap/react';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import * as Y from 'yjs';
import { toUint8Array } from 'js-base64';
import {
  DdocExportModalProps,
  ExportTabOption,
} from '../components/export-modal';
import { IEditorToolElement } from '../components/editor-utils';
import {
  DEFAULT_TAB_ID,
  deriveTabsFromEncodedState,
  mergeTabAwareYjsUpdates,
  Tab,
} from '../components/tabs/utils/tab-utils';
import { useDdocExport } from './use-ddoc-export';
import { extractTitleFromContent } from '../utils/extract-title-from-content';
import { getTemporaryEditor } from '../utils/helpers';
import { setPrintInputs } from '../extensions/pagination/print';
import {
  buildPrintDocument,
  type StagePrintSource,
} from '../export-stage/print-document';
import { runPrintJob } from '../export-stage/print-job';
import { buildHeadlessStageExtensions } from '../export-stage/stage-extensions';
import { registerFonts } from '../utils/font-loader';
import { getDocSchemaVersion } from '../utils/schema-version';
import { isJSONString } from '../utils/isJsonString';
import type {
  DdocProps,
  ExportErrorContext,
  FontDescriptor,
  PageSetup,
} from '../types';
import {
  useHeadlessEditor,
  UseHeadlessEditorProps,
} from './use-headless-editor';

export type HeadlessEditorExportFormat = 'pdf' | 'md' | 'html' | 'txt' | 'odt';

export interface HeadlessEditorExportOption {
  content: string;
  fileName?: string;
  initialFormat?: HeadlessEditorExportFormat;
  // The doc's styling; the PDF prints on this paper with the layout built in
  // an off-screen stage (the folder view mounts no editor).
  pageSetup?: PageSetup;
  orientation?: 'portrait' | 'landscape';
  fontFamily?: string;
  fonts?: FontDescriptor[];
  customCSS?: string;
  ipfsImageFetchFn?: DdocProps['ipfsImageFetchFn'];
  fetchV1ImageFn?: DdocProps['fetchV1ImageFn'];
}

interface PdfSource {
  // The doc as stored, bound to no editor: the session editor rewrites its
  // own fragments in its (v1) schema, so print content is read from here.
  contentDoc: Y.Doc;
  stageSource: StagePrintSource;
}

// Only a PDF needs these, so they are built when one is first asked for.
const lazyPdfSource = (build: () => PdfSource) => {
  let source: PdfSource | null = null;
  return {
    get: () => (source ??= build()),
    destroy: () => source?.contentDoc.destroy(),
  };
};

interface DdocExportSession {
  editor: Editor;
  ydoc: Y.Doc;
  pdfSource: ReturnType<typeof lazyPdfSource>;
  tabs: Tab[];
  activeTabId: string;
  exportName: string;
  initialFormat: HeadlessEditorExportFormat;
  abortController: AbortController;
}

const HEADLESS_EXPORT_FORMATS: HeadlessEditorExportFormat[] = [
  'pdf',
  'md',
  'html',
  'txt',
  'odt',
];

// The same decoding as the headless setContent; JSON content (an object at
// run time) has no stored doc, so its copy is taken from the session doc.
const decodeContent = (content: unknown, sessionDoc: Y.Doc) => {
  if (Array.isArray(content)) {
    return toUint8Array(mergeTabAwareYjsUpdates(content));
  }
  if (typeof content === 'string' && !isJSONString(content)) {
    return toUint8Array(content);
  }
  return Y.encodeStateAsUpdate(sessionDoc);
};

const isSupportedFormat = (
  format?: string,
): format is HeadlessEditorExportFormat =>
  format !== undefined &&
  HEADLESS_EXPORT_FORMATS.includes(format as HeadlessEditorExportFormat);

export const useExportHeadlessEditorContent = (
  props?: UseHeadlessEditorProps & {
    onExportError?: (error: unknown, context?: ExportErrorContext) => void;
  },
) => {
  const activeSessionRef = useRef<DdocExportSession | null>(null);
  const isExportInProgressRef = useRef(false);
  const [ddocExportSession, setDdocExportSession] =
    useState<DdocExportSession | null>(null);
  const [isExportModalOpen, setDdocExportModalOpen] = useState(false);

  const headlessEditor = useHeadlessEditor(props);
  const { getEditor, setContent } = headlessEditor;

  const onExportErrorRef = useRef(props?.onExportError);
  onExportErrorRef.current = props?.onExportError;
  const hasExportErrorHandler = Boolean(props?.onExportError);
  const reportExportError = useCallback(
    (error: unknown, context: ExportErrorContext) =>
      onExportErrorRef.current?.(error, context),
    [],
  );
  const exportErrorHandler = hasExportErrorHandler
    ? reportExportError
    : undefined;

  const destroyEditorAndDoc = useCallback(
    (editor?: Editor | null, ydoc?: Y.Doc | null) => {
      if (editor && !editor.isDestroyed) {
        editor.destroy();
      }
      if (ydoc && !ydoc.isDestroyed) {
        ydoc.destroy();
      }
    },
    [],
  );

  const setExportSession = useCallback(
    (nextSession: DdocExportSession | null) => {
      const previousSession = activeSessionRef.current;

      if (previousSession) {
        previousSession.abortController.abort();
        destroyEditorAndDoc(previousSession.editor, previousSession.ydoc);
        previousSession.pdfSource.destroy();
      }

      activeSessionRef.current = nextSession;
      setDdocExportSession(nextSession);
    },
    [destroyEditorAndDoc],
  );

  const clearExportSession = useCallback(() => {
    setDdocExportModalOpen(false);
    setExportSession(null);
  }, [setExportSession]);

  const onExportModalVisibilityChange = useCallback(
    (open: boolean) => {
      setDdocExportModalOpen(open);

      if (open) return;
      if (isExportInProgressRef.current) return;

      setExportSession(null);
    },
    [setExportSession],
  );

  useEffect(() => {
    return () => {
      if (activeSessionRef.current) {
        activeSessionRef.current.abortController.abort();
        destroyEditorAndDoc(
          activeSessionRef.current.editor,
          activeSessionRef.current.ydoc,
        );
        activeSessionRef.current.pdfSource.destroy();
        activeSessionRef.current = null;
      }
    };
  }, [destroyEditorAndDoc]);

  const getTabContent = useCallback((ydoc: Y.Doc, tabId: string) => {
    const fragment = ydoc.getXmlFragment(tabId);
    return yXmlFragmentToProsemirrorJSON(fragment) as JSONContent;
  }, []);

  const extractTabTitle = useCallback((tabContent: JSONContent) => {
    return (
      extractTitleFromContent(
        tabContent as unknown as { content: JSONContent },
      ) || null
    );
  }, []);

  const triggerUrlDownload = useCallback((url: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, []);

  const createTempEditorForActiveTab = useCallback(() => {
    if (!ddocExportSession) return null;
    const tabId = ddocExportSession.activeTabId;
    const tabContent = getTabContent(ddocExportSession.ydoc, tabId);

    return getTemporaryEditor(ddocExportSession.editor, tabContent);
  }, [getTabContent, ddocExportSession]);

  const exportOptions = useMemo<(IEditorToolElement | null)[]>(() => {
    if (!ddocExportSession) return [];
    return [
      {
        icon: 'FileExport',
        title: 'PDF document (.pdf)',
        onClick: async () => {
          const { pdfSource, activeTabId, abortController } = ddocExportSession;
          await runPrintJob({
            build: async (signal) => {
              signal.throwIfAborted();
              const { contentDoc, stageSource } = pdfSource.get();
              return buildPrintDocument({
                parts: [
                  {
                    kind: 'stage',
                    content: getTabContent(contentDoc, activeTabId),
                  },
                ],
                stage: stageSource,
                signal,
              });
            },
            showProgress: true,
            progressText: 'Exporting PDF file ...',
            format: 'pdf',
            stage: 'headless:pdf',
            onExportError: exportErrorHandler,
            signal: abortController.signal,
          });
        },
        isActive: false,
      },
      {
        icon: 'FileText',
        title: 'Web page (.html)',
        onClick: async (name?: string) => {
          const tempEditor = createTempEditorForActiveTab();
          if (!tempEditor) return;

          try {
            const fileName =
              name ||
              ddocExportSession.exportName ||
              extractTabTitle(tempEditor.getJSON()) ||
              'Untitled';
            const generateDownloadUrl =
              await tempEditor.commands.exportHtmlFile({
                title: fileName,
              });
            if (generateDownloadUrl) {
              triggerUrlDownload(generateDownloadUrl, `${fileName}.html`);
            }
          } finally {
            tempEditor.destroy();
          }
        },
        isActive: false,
      },
      {
        icon: 'FileText',
        title: 'Plain Text (.txt)',
        onClick: async (name?: string) => {
          const tempEditor = createTempEditorForActiveTab();
          if (!tempEditor) return;

          try {
            const title = extractTabTitle(tempEditor.getJSON());
            const fileName =
              name || ddocExportSession.exportName || title || 'Untitled';
            const generateDownloadUrl = await tempEditor.commands.exportTxtFile(
              {
                title: fileName,
              },
            );
            if (generateDownloadUrl) {
              triggerUrlDownload(generateDownloadUrl, `${fileName}.txt`);
            }
          } finally {
            tempEditor.destroy();
          }
        },
        isActive: false,
      },
      {
        icon: 'FileOutput',
        title: 'Markdown (.md)',
        onClick: async (name?: string) => {
          const tempEditor = createTempEditorForActiveTab();
          if (!tempEditor) return;

          try {
            const fileName =
              name ||
              ddocExportSession.exportName ||
              extractTabTitle(tempEditor.getJSON()) ||
              'Untitled';
            const generateDownloadUrl =
              await tempEditor.commands.exportMarkdownFile({
                title: fileName,
              });
            if (generateDownloadUrl) {
              triggerUrlDownload(generateDownloadUrl, `${fileName}.md`);
            }
          } finally {
            tempEditor.destroy();
          }
        },
        isActive: false,
      },
      // Mirrors the option in editor-utils.tsx. Without it the headless lane
      // produces different output from the toolbar for the same document:
      // block styles (spacing, alignment, line height) and inline styles are
      // only emitted when includeStyles is on.
      {
        icon: 'FileOutput',
        title: 'Markdown with CSS (.md)',
        subtitle: 'Keeps colors, fonts & highlights',
        onClick: async (name?: string) => {
          const tempEditor = createTempEditorForActiveTab();
          if (!tempEditor) return;

          try {
            const fileName =
              name ||
              ddocExportSession.exportName ||
              extractTabTitle(tempEditor.getJSON()) ||
              'Untitled';
            const generateDownloadUrl =
              await tempEditor.commands.exportMarkdownFile({
                title: fileName,
                includeStyles: true,
              });
            if (generateDownloadUrl) {
              triggerUrlDownload(generateDownloadUrl, `${fileName}.md`);
            }
          } finally {
            tempEditor.destroy();
          }
        },
        isActive: false,
      },
      {
        icon: 'FileText',
        title: 'OpenDocument (.odt)',
        subtitle: 'Image support is coming soon',
        onClick: async (name?: string) => {
          const tempEditor = createTempEditorForActiveTab();
          if (!tempEditor) return;

          try {
            const fileName =
              name ||
              ddocExportSession.exportName ||
              extractTabTitle(tempEditor.getJSON()) ||
              'Untitled';
            const generateDownloadUrl = await tempEditor.commands.exportOdtFile(
              {
                title: fileName,
              },
            );
            if (generateDownloadUrl) {
              triggerUrlDownload(generateDownloadUrl, `${fileName}.odt`);
            }
          } finally {
            tempEditor.destroy();
          }
        },
        isActive: false,
      },
    ];
  }, [
    createTempEditorForActiveTab,
    exportErrorHandler,
    extractTabTitle,
    getTabContent,
    ddocExportSession,
    triggerUrlDownload,
  ]);

  const {
    formatSelectOptions: formatOptions,
    handleExportAsync: handleExportContent,
  } = useDdocExport({
    editor: ddocExportSession?.editor ?? null,
    tabs: ddocExportSession?.tabs ?? [],
    ydoc: ddocExportSession?.ydoc ?? null,
    headlessPdf: ddocExportSession?.pdfSource.get,
    exportOptions,
    onExportError: exportErrorHandler,
    signal: ddocExportSession?.abortController.signal,
  });

  const tabOptions = useMemo<ExportTabOption[]>(() => {
    if (!ddocExportSession || ddocExportSession.tabs.length <= 1) {
      return [{ id: 'current', label: 'Current tab' }];
    }

    return [
      { id: 'current', label: 'Current tab' },
      { id: 'all', label: 'All tabs' },
    ];
  }, [ddocExportSession]);

  const exportContent = useCallback(
    (option: HeadlessEditorExportOption) => {
      if (isExportInProgressRef.current) return;

      setDdocExportModalOpen(false);
      setExportSession(null);

      const { editor, ydoc } = getEditor();

      try {
        setContent(option.content, editor, ydoc);

        const { tabList, activeTabId } = deriveTabsFromEncodedState(
          option.content,
          ydoc,
        );
        const resolvedActiveTabId =
          activeTabId || tabList[0]?.id || DEFAULT_TAB_ID;
        const exportName = option.fileName || 'Untitled';

        const {
          content,
          pageSetup,
          orientation,
          fontFamily,
          customCSS,
          ipfsImageFetchFn,
          fetchV1ImageFn,
        } = option;
        if (option.fonts) registerFonts(option.fonts);

        const pdfSource = lazyPdfSource(() => {
          const contentDoc = new Y.Doc();
          Y.applyUpdate(contentDoc, decodeContent(content, ydoc));
          const schemaVersion = getDocSchemaVersion(contentDoc) >= 2 ? 2 : 1;
          return {
            contentDoc,
            stageSource: {
              extensions: buildHeadlessStageExtensions({
                schemaVersion,
                ipfsImageFetchFn,
                fetchV1ImageFn,
              }),
              schemaVersion,
              documentStyling: { fontFamily, pageSetup, orientation },
              customCSS,
              ipfsImageFetchFn,
              fetchV1ImageFn,
            },
          };
        });

        const nextSession: DdocExportSession = {
          editor,
          ydoc,
          pdfSource,
          tabs: tabList,
          activeTabId: resolvedActiveTabId,
          exportName,
          initialFormat: isSupportedFormat(option.initialFormat)
            ? option.initialFormat
            : 'pdf',
          abortController: new AbortController(),
        };
        setPrintInputs(editor, () => ({
          pageSetup,
          orientation,
          isPagesActive: false,
          fontFamily,
          ipfsImageFetchFn,
          fetchV1ImageFn,
          onExportError: onExportErrorRef.current
            ? reportExportError
            : undefined,
        }));

        setExportSession(nextSession);
        setDdocExportModalOpen(true);
      } catch (error) {
        destroyEditorAndDoc(editor, ydoc);
        throw error;
      }
    },
    [
      destroyEditorAndDoc,
      getEditor,
      reportExportError,
      setContent,
      setExportSession,
      setDdocExportModalOpen,
    ],
  );

  const onExport = useCallback(
    async ({ format, tab }: { format: string; tab: string }) => {
      if (!ddocExportSession) return;

      isExportInProgressRef.current = true;
      handleExportContent({
        format,
        tab,
        name: ddocExportSession.exportName,
      })
        .finally(() => {
          isExportInProgressRef.current = false;
          clearExportSession();
        })
        .catch((error) => {
          console.log('Export failed:', error);
          onExportErrorRef.current?.(error, { format, stage: 'headless' });
        });
    },
    [clearExportSession, handleExportContent, ddocExportSession],
  );

  const exportModalProps = useMemo<DdocExportModalProps>(
    () => ({
      open: isExportModalOpen && ddocExportSession !== null,
      onOpenChange: onExportModalVisibilityChange,
      onExport,
      formatOptions,
      tabOptions,
      initialFormat: ddocExportSession?.initialFormat ?? 'pdf',
      initialTab: 'current',
    }),
    [
      ddocExportSession,
      formatOptions,
      tabOptions,
      isExportModalOpen,
      onExportModalVisibilityChange,
      onExport,
    ],
  );

  return {
    ...headlessEditor,
    exportContent,
    exportModalProps,
  };
};
