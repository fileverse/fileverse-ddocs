import { useCallback, useMemo } from 'react';
import { Editor } from '@tiptap/react';
import { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { CopyAo3Html, IEditorToolElement } from '../components/editor-utils';
import { getTabHeadingLevel, Tab } from '../components/tabs/utils/tab-utils';
import { stripFrontmatter } from '../extensions/mardown-paste-handler';
import { extractTitleFromContent } from '../utils/extract-title-from-content';
import { getTemporaryEditor } from '../utils/helpers';
import { getPrintInputs } from '../extensions/pagination/print';
import {
  buildPrintDocument,
  type PrintPart,
  type StagePrintSource,
} from '../export-stage/print-document';
import { runPrintJob } from '../export-stage/print-job';
import {
  abortOnDestroy,
  layoutSourceFor,
  stageSourceFor,
} from '../export-stage/print-tab';
import {
  readMermaidViews,
  type StageMermaidViews,
} from '../export-stage/stage-mermaid-views';
import { readTweetHeights } from '../export-stage/stage-tweet-heights';
import { htmlToOdt } from 'odf-kit';
import { preprocessHtml } from '../extensions/odt-export';
import {
  ExportErrorHandler,
  startExportWatchdog,
} from '../utils/export-watchdog';

interface UseDdocExportArgs {
  editor: Editor | null;
  tabs: Tab[];
  ydoc: Y.Doc | null;
  // The headless hook's stored doc and stage, built when a PDF asks for them.
  headlessPdf?: () => { contentDoc: Y.Doc; stageSource: StagePrintSource };
  exportOptions: (IEditorToolElement | null)[];
  copyAo3Html?: CopyAo3Html;
  onExportError?: ExportErrorHandler;
  signal?: AbortSignal;
}

const useDdocExport = ({
  editor,
  tabs,
  ydoc,
  headlessPdf,
  exportOptions,
  copyAo3Html,
  onExportError,
  signal: jobSignal,
}: UseDdocExportArgs) => {
  const normalizeTabTitle = useCallback(
    (title?: string) => (title || 'Untitled').replace(/\s+/g, ' ').trim(),
    [],
  );

  const escapeHtml = useCallback(
    (value: string) =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;'),
    [],
  );

  const getOptionFormat = useCallback((title: string) => {
    if (title === 'Copy HTML') return 'ao3-html';
    if (title.includes('(.pdf)')) return 'pdf';
    // Check "with CSS" before "(.md)" — its title contains both.
    if (title.includes('with CSS')) return 'md-css';
    if (title.includes('(.md)')) return 'md';
    if (title.includes('(.html)')) return 'html';
    if (title.includes('(.txt)')) return 'txt';
    if (title.includes('(.odt)')) return 'odt';
    return '';
  }, []);

  const formatOptionMap = useMemo(
    () =>
      exportOptions
        .filter((option): option is IEditorToolElement => option !== null)
        .reduce<Record<string, IEditorToolElement>>((acc, option) => {
          const format = getOptionFormat(option.title);
          if (format) {
            acc[format] = option;
          }
          return acc;
        }, {}),
    [exportOptions, getOptionFormat],
  );

  const formatSelectOptions = useMemo(
    () =>
      Object.entries(formatOptionMap)
        .filter(([, option]) => !option.disabled)
        .map(([id, option]) => ({
          id,
          label: option.title,
        })),
    [formatOptionMap],
  );

  const getTitle = useCallback(() => {
    if (!editor) return 'Untitled';
    const editorContent = editor.getJSON();
    return (
      extractTitleFromContent(
        editorContent as unknown as { content: JSONContent },
      ) || 'Untitled'
    );
  }, [editor]);

  const triggerSingleTabExport = useCallback(
    async (format: string, name?: string) => {
      const option = formatOptionMap[format];
      if (!option || option.disabled) return;
      await option.onClick(name);
    },
    [formatOptionMap],
  );

  const createTempEditorForTab = useCallback(
    (tabId: string) => {
      if (!editor || !ydoc) return null;
      const fragment = ydoc.getXmlFragment(tabId);
      const tabContent = yXmlFragmentToProsemirrorJSON(fragment);

      return getTemporaryEditor(editor, tabContent as JSONContent);
    },
    [editor, ydoc],
  );

  const exportAllTabsAsPdf = useCallback(async () => {
    if (!editor || !ydoc || tabs.length === 0) return;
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
    const job = jobSignal ? null : abortOnDestroy(editor);
    await runPrintJob({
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
      progressText: 'Exporting PDF file ...',
      format: 'pdf',
      stage: 'all-tabs:pages',
      onExportError: onExportError ?? inputs?.onExportError,
      signal: jobSignal ?? job?.signal,
    }).finally(() => job?.release());
  }, [
    editor,
    escapeHtml,
    headlessPdf,
    jobSignal,
    normalizeTabTitle,
    onExportError,
    tabs,
    ydoc,
  ]);

  const exportAllTabsAsMarkdown = useCallback(
    async (name?: string, includeStyles?: boolean) => {
      if (!editor || !ydoc || tabs.length === 0) return;
      const baseTitle = name || getTitle();
      const tempEditors: Editor[] = [];
      try {
        const allTabMd: string[] = [];

        for (const tab of tabs) {
          const tempEditor = createTempEditorForTab(tab.id);
          if (!tempEditor) continue;
          tempEditors.push(tempEditor);
          const tabTitle = normalizeTabTitle(tab.name);
          const markdown = await tempEditor.commands.exportMarkdownFile({
            title: tabTitle,
            returnMDFile: true,
            includeStyles,
          });
          const tabMarkdown = stripFrontmatter(markdown).trim();
          const hashes = '#'.repeat(getTabHeadingLevel(tab));
          allTabMd.push(`${hashes} ${tabTitle}\n\n${tabMarkdown}`.trim());
        }

        const combinedMarkdown = allTabMd.join('\n\n');
        const blob = new Blob([combinedMarkdown], {
          type: 'text/markdown;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${baseTitle}.md`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } finally {
        tempEditors.forEach((tempEditor) => tempEditor.destroy());
      }
    },
    [createTempEditorForTab, editor, getTitle, normalizeTabTitle, tabs, ydoc],
  );

  const downloadAllTabsAsHtmlFile = useCallback(
    async (name?: string) => {
      if (!editor || !ydoc || tabs.length === 0) return;
      const baseTitle = name || getTitle();
      const tempEditors: Editor[] = [];
      try {
        const allTabHtml: string[] = [];

        for (const tab of tabs) {
          const tempEditor = createTempEditorForTab(tab.id);
          if (!tempEditor) continue;
          tempEditors.push(tempEditor);
          const tabTitle = normalizeTabTitle(tab.name);
          const level = getTabHeadingLevel(tab);
          allTabHtml.push(
            `<h${level}>${escapeHtml(tabTitle)}</h${level}>\n${tempEditor.getHTML()}`,
          );
        }

        const combinedHtml = allTabHtml.join('\n');
        const htmlDocument = `<!DOCTYPE html><html><head><title>${baseTitle}</title></head><body>${combinedHtml}</body></html>`;
        const blob = new Blob([htmlDocument], {
          type: 'text/html;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${baseTitle}.html`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } finally {
        tempEditors.forEach((tempEditor) => tempEditor.destroy());
      }
    },
    [
      createTempEditorForTab,
      editor,
      escapeHtml,
      getTitle,
      normalizeTabTitle,
      tabs,
      ydoc,
    ],
  );

  const copyAllTabsAsAo3Html = useCallback(async () => {
    if (!editor || !ydoc || tabs.length === 0 || !copyAo3Html) return;

    await copyAo3Html(async () => {
      const tempEditors: Editor[] = [];
      try {
        const allTabHtml: string[] = [];

        for (const tab of tabs) {
          const tempEditor = createTempEditorForTab(tab.id);
          if (!tempEditor) continue;
          tempEditors.push(tempEditor);

          if (tempEditor.isEmpty) continue;

          const bodyHtml = await tempEditor.commands.exportHtmlContent();
          if (!bodyHtml?.trim()) continue;

          const tabTitle = normalizeTabTitle(tab.name);
          const level = getTabHeadingLevel(tab);
          allTabHtml.push(
            `<h${level}>${escapeHtml(tabTitle)}</h${level}>\n${bodyHtml}`,
          );
        }

        if (allTabHtml.length === 0) {
          throw new Error('HTML export returned no tab content');
        }

        return allTabHtml.join('\n');
      } finally {
        tempEditors.forEach((tempEditor) => tempEditor.destroy());
      }
    });
  }, [
    copyAo3Html,
    createTempEditorForTab,
    editor,
    escapeHtml,
    normalizeTabTitle,
    tabs,
    ydoc,
  ]);

  const exportAllTabsAsText = useCallback(
    async (name?: string) => {
      if (!editor || !ydoc || tabs.length === 0) return;
      const baseTitle = name || getTitle();
      const tempEditors: Editor[] = [];
      try {
        const allTabText: string[] = [];

        for (const tab of tabs) {
          const tempEditor = createTempEditorForTab(tab.id);
          if (!tempEditor) continue;
          tempEditors.push(tempEditor);
          const text = tempEditor
            .getText()
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          allTabText.push(text);
        }

        const combinedText = allTabText.join('\n\n===\n\n');
        const blob = new Blob([combinedText], {
          type: 'text/plain;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${baseTitle}.txt`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } finally {
        tempEditors.forEach((tempEditor) => tempEditor.destroy());
      }
    },
    [createTempEditorForTab, editor, getTitle, tabs, ydoc],
  );

  const exportAllTabsAsOdt = useCallback(
    async (name?: string) => {
      if (!editor || !ydoc || tabs.length === 0) return;
      const baseTitle = name || getTitle();
      const tempEditors: Editor[] = [];
      try {
        const allTabHtml: string[] = [];

        for (const tab of tabs) {
          const tempEditor = createTempEditorForTab(tab.id);
          if (!tempEditor) continue;
          tempEditors.push(tempEditor);
          const tabTitle = normalizeTabTitle(tab.name);
          const level = getTabHeadingLevel(tab);
          allTabHtml.push(
            `<h${level}>${escapeHtml(tabTitle)}</h${level}>\n${tempEditor.getHTML()}`,
          );
        }

        const combinedHtml = allTabHtml.join('\n');
        const { html: cleanHtml } = preprocessHtml(combinedHtml);
        const odtBytes = await htmlToOdt(
          `<html><head><title>${baseTitle}</title></head><body>${cleanHtml}</body></html>`,
          { metadata: { title: baseTitle } },
        );
        const blob = new Blob([new Uint8Array(odtBytes)], {
          type: 'application/vnd.oasis.opendocument.text',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${baseTitle}.odt`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } finally {
        tempEditors.forEach((tempEditor) => tempEditor.destroy());
      }
    },
    [
      createTempEditorForTab,
      editor,
      escapeHtml,
      getTitle,
      normalizeTabTitle,
      tabs,
      ydoc,
    ],
  );

  const runExport = useCallback(
    async ({
      format,
      tab,
      name,
    }: {
      format: string;
      tab: string;
      name?: string;
    }) => {
      if (!editor) return;
      const isAllTabs = tab === 'all';
      const stage = isAllTabs ? 'all-tabs' : 'current-tab';
      const stopWatchdog = startExportWatchdog(
        format,
        () => stage,
        onExportError,
      );

      try {
        // runPrintJob owns the watchdog and the failure report for every PDF.
        if (format === 'pdf') stopWatchdog();

        if (isAllTabs) {
          if (format === 'ao3-html') {
            await copyAllTabsAsAo3Html();
            return;
          }
          if (format === 'pdf') {
            await exportAllTabsAsPdf();
            return;
          }
          if (format === 'md') {
            await exportAllTabsAsMarkdown(name);
            return;
          }
          if (format === 'md-css') {
            await exportAllTabsAsMarkdown(name, true);
            return;
          }
          if (format === 'html') {
            await downloadAllTabsAsHtmlFile(name);
            return;
          }
          if (format === 'txt') {
            await exportAllTabsAsText(name);
            return;
          }
          if (format === 'odt') {
            await exportAllTabsAsOdt(name);
            return;
          }
          return;
        }

        await triggerSingleTabExport(format, name);
      } catch (error) {
        if (!onExportError) throw error;
        onExportError(error, { format, stage });
      } finally {
        stopWatchdog();
      }
    },
    [
      editor,
      onExportError,
      copyAllTabsAsAo3Html,
      downloadAllTabsAsHtmlFile,
      exportAllTabsAsMarkdown,
      exportAllTabsAsOdt,
      exportAllTabsAsPdf,
      exportAllTabsAsText,
      triggerSingleTabExport,
    ],
  );

  const handleExport = useCallback(
    ({ format, tab, name }: { format: string; tab: string; name?: string }) => {
      void runExport({ format, tab, name });
    },
    [runExport],
  );

  const handleExportAsync = useCallback(
    async ({
      format,
      tab,
      name,
    }: {
      format: string;
      tab: string;
      name?: string;
    }) => {
      await runExport({ format, tab, name });
    },
    [runExport],
  );

  return {
    getOptionFormat,
    formatSelectOptions,
    handleExport,
    handleExportAsync,
  };
};

export { useDdocExport };
