import { getPrintInputs } from '../extensions/pagination/print';
import { useCallback, useContext, useMemo } from 'react';
import { Editor } from '@tiptap/react';
import { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { CopyAo3Html, IEditorToolElement } from '../components/editor-utils';
import { getTabHeadingLevel, Tab } from '../components/tabs/utils/tab-utils';
import { stripFrontmatter } from '../extensions/mardown-paste-handler';
import { extractTitleFromContent } from '../utils/extract-title-from-content';
import { getTemporaryEditor } from '../utils/helpers';
import { CommentStoreContext } from '../stores/comment-store';
import { collectDocxTabs } from '../extensions/docx-export/comments';
import type { StagePrintSource } from '../export-stage/print-document';
import {
  escapeHtml,
  normalizeTabTitle,
  printAllTabsThroughLayout,
} from '../export-stage/print-all-tabs';
import { printTabThroughLayout } from '../export-stage/print-tab';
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
  const commentStore = useContext(CommentStoreContext);

  const getOptionFormat = useCallback((title: string) => {
    if (title === 'Copy HTML') return 'ao3-html';
    if (title.includes('(.pdf)')) return 'pdf';
    // Check "with CSS" before "(.md)" — its title contains both.
    if (title.includes('with CSS')) return 'md-css';
    if (title.includes('(.md)')) return 'md';
    if (title.includes('(.html)')) return 'html';
    if (title.includes('(.txt)')) return 'txt';
    if (title.includes('(.odt)')) return 'odt';
    if (title.includes('(.docx)')) return 'docx';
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

  const exportAllTabsAsDocx = useCallback(
    async (name?: string) => {
      if (!editor || editor.isDestroyed || !ydoc || !tabs.length) return;
      const { downloadDocx } = await import('../extensions/docx-export');
      if (editor.isDestroyed || jobSignal?.aborted) return;
      const current = commentStore?.getState();
      const deps = current?._externalDepsRef?.current;
      const bound = current && deps?.editor === editor ? current : undefined;
      const documents = collectDocxTabs(
        editor.state,
        ydoc,
        tabs,
        bound?.initialComments,
        bound ? deps?.commentAnchorsRef?.current : undefined,
        bound?.activeTabId,
      );
      const inputs = getPrintInputs(editor);
      const docStyle = getComputedStyle(editor.view.dom);
      const mediaOptions = editor.extensionManager.extensions.find(
        ({ name }) => name === 'resizableMedia',
      )?.options;
      await downloadDocx(documents, name || getTitle(), {
        fontFamily: inputs?.fontFamily ?? docStyle.fontFamily,
        fontSize: docStyle.fontSize,
        paper: inputs?.pageSetup?.paper,
        orientation: inputs?.orientation,
        ipfsImageFetchFn: inputs?.ipfsImageFetchFn ?? mediaOptions?.ipfsImageFetchFn,
        fetchV1ImageFn: inputs?.fetchV1ImageFn ?? mediaOptions?.fetchV1ImageFn,
      });
    },
    [commentStore, editor, getTitle, jobSignal, tabs, ydoc],
  );

  const runAllTabsJob = useCallback(
    async (format: 'pdf' | 'print') => {
      if (!editor || !ydoc || tabs.length === 0) return;
      await printAllTabsThroughLayout(editor, {
        tabs,
        ydoc,
        format,
        headlessPdf,
        onExportError,
        signal: jobSignal,
      });
    },
    [editor, headlessPdf, jobSignal, onExportError, tabs, ydoc],
  );

  const exportAllTabsAsPdf = useCallback(
    () => runAllTabsJob('pdf'),
    [runAllTabsJob],
  );

  const printAllTabs = useCallback(
    () => runAllTabsJob('print'),
    [runAllTabsJob],
  );

  // For the editor's toolbar only: it prints the live editor, not the
  // headless hook's stored doc.
  const printCurrentTab = useCallback(async () => {
    if (!editor) return;
    await printTabThroughLayout(editor, { format: 'print', onExportError });
  }, [editor, onExportError]);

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
    [createTempEditorForTab, editor, getTitle, tabs, ydoc],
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
    [createTempEditorForTab, editor, getTitle, tabs, ydoc],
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
  }, [copyAo3Html, createTempEditorForTab, editor, tabs, ydoc]);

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
    [createTempEditorForTab, editor, getTitle, tabs, ydoc],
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
          if (format === 'docx') {
            await exportAllTabsAsDocx(name);
            return;
          }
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
      exportAllTabsAsDocx,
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
    printCurrentTab,
    printAllTabs,
  };
};

export { useDdocExport };
