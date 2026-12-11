import type { Editor, JSONContent } from '@tiptap/core';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type * as Y from 'yjs';
import {
  getTabHeadingLevel,
  type Tab,
} from '../components/tabs/utils/tab-utils';
import { getPrintInputs } from '../extensions/pagination/print';
import type { ExportErrorHandler } from '../utils/export-watchdog';
import {
  buildPrintDocument,
  type PrintPart,
  type StagePrintSource,
} from './print-document';
import { runPrintJob, type PrintJobResult } from './print-job';
import { abortOnDestroy, layoutSourceFor, stageSourceFor } from './print-tab';
import {
  readMermaidViews,
  type StageMermaidViews,
} from './stage-mermaid-views';
import { readTweetHeights } from './stage-tweet-heights';

export const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const normalizeTabTitle = (title?: string) =>
  (title || 'Untitled').replace(/\s+/g, ' ').trim();

// Prints every tab as one job: a title page, then the tab, each on a new page.
export async function printAllTabsThroughLayout(
  editor: Editor,
  options: {
    tabs: Tab[];
    ydoc: Y.Doc;
    format: 'pdf' | 'print';
    // The headless hook's stored doc and stage, built when the job asks.
    headlessPdf?: () => { contentDoc: Y.Doc; stageSource: StagePrintSource };
    onExportError?: ExportErrorHandler;
    signal?: AbortSignal;
    rethrow?: boolean;
  },
): Promise<PrintJobResult> {
  const { tabs, ydoc, headlessPdf } = options;
  const inputs = getPrintInputs(editor);
  const activeField = editor.extensionManager.extensions.find(
    (extension) => extension.name === 'collaboration',
  )?.options?.field;
  const activeTabId =
    typeof activeField === 'string' && activeField ? activeField : 'default';
  const openTabInputs =
    inputs && layoutSourceFor(editor, inputs) === 'live' ? inputs : null;

  // In the editor, the open tab's Mermaid blocks print as shown and the
  // others as the editor opens them; the headless hook previews them all.
  const mermaidViewsFor = (tabId: string): StageMermaidViews | undefined => {
    if (headlessPdf) return undefined;
    if (tabId === activeTabId) {
      return { blocks: readMermaidViews(editor), fallback: 'preview' };
    }
    const isPreviewMode = inputs?.isPreviewMode ?? !editor.isEditable;
    return { fallback: isPreviewMode ? 'preview' : 'source' };
  };

  const buildParts = (contentDoc: Y.Doc): PrintPart[] => {
    const parts: PrintPart[] = [];
    for (const tab of tabs) {
      const level = getTabHeadingLevel(tab);
      parts.push({
        kind: 'html',
        html: `<section class="tab-title-page"><h${level} class="tab-title-page__text">${escapeHtml(normalizeTabTitle(tab.name))}</h${level}></section>`,
      });
      parts.push(
        openTabInputs && tab.id === activeTabId
          ? { kind: 'live', editor, inputs: openTabInputs }
          : {
              kind: 'stage',
              content: yXmlFragmentToProsemirrorJSON(
                contentDoc.getXmlFragment(tab.id),
              ) as JSONContent,
              mermaidViews: mermaidViewsFor(tab.id),
              // Only the open tab has cards on screen to measure.
              tweetHeights:
                !headlessPdf && tab.id === activeTabId
                  ? readTweetHeights(editor)
                  : undefined,
            },
      );
    }
    return parts;
  };

  // The hook passes its own signal; in the editor the job ends with it.
  const job = options.signal ? null : abortOnDestroy(editor);
  return runPrintJob({
    build: async (signal) => {
      signal.throwIfAborted();
      const headless = headlessPdf?.();
      const parts = buildParts(headless?.contentDoc ?? ydoc);
      const stage = parts.some((part) => part.kind === 'stage')
        ? (headless?.stageSource ?? stageSourceFor(editor, inputs))
        : undefined;
      return buildPrintDocument({
        parts,
        stage,
        debugMarkers: inputs?.debugMarkers,
        signal,
      });
    },
    showProgress: true,
    progressText:
      options.format === 'pdf'
        ? 'Exporting PDF file ...'
        : 'Preparing to print ...',
    format: options.format,
    stage: 'all-tabs:pages',
    onExportError: options.onExportError ?? inputs?.onExportError,
    signal: options.signal ?? job?.signal,
    rethrow: options.rethrow,
  }).finally(() => job?.release());
}
