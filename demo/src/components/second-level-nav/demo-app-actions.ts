import { Editor } from '@tiptap/react';
import { generateDocId } from '../../utils';
import type { ActionRegistry } from './action-registry';
import type {
  DocxImportCallback,
  DocumentStyling,
  PageSetup,
} from '../../../../package/types';

/** Demo analog of the consumer's app-action registry (buckets 2–4). */
export type DemoAppActionDeps = {
  liveEditor: Editor | null;
  printCurrentTab: () => void; // editorRef.printCurrentTab
  printAllTabs: () => void; // editorRef.printAllTabs
  tabCount: number;
  exportModal: (format?: string) => void; // editorRef.exportCurrentTabOrOpenExportModal
  exportMarkdown: () => void; // editorRef.exportContentAsMarkDown(title)
  onError: (msg: string) => void;
  onDocxImport: DocxImportCallback;
  isFocusMode: boolean;
  setIsFocusMode: (v: boolean) => void;
  showTOC: boolean;
  setShowTOC: (v: boolean) => void;
  openCommentsDrawer: () => void;
  canvasCommentsHidden: boolean;
  toggleCanvasComments: () => void;
  isSplitView: boolean;
  toggleSplitView: () => void;
  createTab: () => void;
  toggleStyling: () => void;
  zoomLevel: string;
  setZoomLevel: (v: string) => void;
  documentStyling: DocumentStyling | undefined;
  setDocumentStyling: (s: DocumentStyling) => void;
  /** null toggles between pages and pageless. */
  setPageMode: (mode: PageSetup['mode'] | null) => void;
  startPresentation: () => void;
  openWordCountModal: () => void;
  /** Opens the Swarm version-history dropdown (no-op when Swarm is off). */
  openVersionHistory: () => void;
};

/** Plain factory (not a hook) — safe to call inside renderNavbar's closure. */
export const createDemoAppActions = (d: DemoAppActionDeps): ActionRegistry => ({
  'file.new.blank': {
    run: () => {
      const id = generateDocId();
      window.location.href = `${window.location.pathname}?doc=${id}`;
    },
  },
  'file.import.md': {
    run: () => d.liveEditor?.commands.uploadMarkdownFile(undefined, d.onError),
  },
  'file.import.docx': {
    run: () =>
      d.liveEditor?.commands.uploadDocxFile(undefined, d.onError, d.onDocxImport),
  },
  'file.export.pdf': { run: () => d.exportModal('pdf') },
  'file.export.html': { run: () => d.exportModal('html') },
  'file.export.txt': { run: () => d.exportModal('txt') },
  'file.export.md': { run: () => d.exportMarkdown() },
  'file.export.viewerModal': { run: () => d.exportModal() },
  'file.print': {
    run: () => d.printCurrentTab(),
  },
  // Enabled only with several tabs; the tree shows the Print submenu on it.
  'file.print.allTabs': {
    run: () => d.printAllTabs(),
    isEnabled: d.tabCount > 1,
  },
  'file.versionHistory': { run: () => d.openVersionHistory() },
  // Canvas visibility toggle (Hide comments / Show comments).
  'view.comments.toggleCanvas': {
    run: () => d.toggleCanvasComments(),
    isActive: d.canvasCommentsHidden,
  },
  // Opens the comments sidebar/drawer.
  'view.comments.showAll': { run: () => d.openCommentsDrawer() },
  'view.splitView': {
    run: () => d.toggleSplitView(),
    isActive: d.isSplitView,
  },
  'insert.tab': { run: () => d.createTab() },
  'view.focusMode': {
    run: () => d.setIsFocusMode(!d.isFocusMode),
    isActive: d.isFocusMode,
  },
  'view.outlines.toggle': {
    run: () => d.setShowTOC(!d.showTOC),
    isActive: d.showTOC,
  },
  'view.styles': { run: () => d.toggleStyling() },
  'view.zoom': {
    run: (v) => {
      if (!v) return;
      d.setZoomLevel(v === 'fit' ? 'fit' : String(Number(v) / 100));
    },
    current:
      d.zoomLevel === 'fit' || d.zoomLevel === '1.4'
        ? 'fit'
        : String(Math.round(Number(d.zoomLevel) * 100)),
  },
  'format.pageOrientation': {
    run: (v) =>
      d.setDocumentStyling({
        ...(d.documentStyling ?? {}),
        orientation: v as 'portrait' | 'landscape',
      }),
    current: d.documentStyling?.orientation ?? 'portrait',
  },
  // A value sets the mode (Page setup radios); no value toggles it.
  'format.pageMode': {
    run: (v) => d.setPageMode(v === 'pages' || v === 'pageless' ? v : null),
    current: d.documentStyling?.pageSetup?.mode ?? 'pageless',
  },
  'tools.slides': { run: () => d.startPresentation() },
  // Word count modal (TEC-2705) — demo/src/components/WordCountModal.tsx,
  // mirroring the consumer app's `tools.wordCount` (editor-ui-store flag).
  'tools.wordCount': { run: () => d.openWordCountModal() },
});
