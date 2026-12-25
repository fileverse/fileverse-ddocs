import { EditorContent, isTextSelection } from '@tiptap/react';
import { EditorBubbleMenu } from './components/editor-bubble-menu/editor-bubble-menu';
import { DdocProps } from './types';
import {
  resolveImageFetchFn,
  resolveImageUploadFn,
} from './utils/storage-adapter';
import type { CollaborationProps } from './sync-local/types';

// A LIVE collaboration session (peers/presence — what users know as "real-time
// collab mode") vs a durable background connection (connectOnOpen sync, which
// every doc now has). UI restrictions — slides, split view, comment surfaces —
// key off the live session; sync plumbing keys off `enabled`. Hosts that
// predate `livePresence` never send it → fall back to `enabled`, preserving
// their old semantics.
const isLiveCollabSession = (collaboration?: CollaborationProps): boolean =>
  Boolean(
    collaboration?.enabled && (collaboration.connection.livePresence ?? true),
  );
import { ColumnsMenu } from './extensions/multi-column/menus';
import { EditingProvider } from './hooks/use-editing-context';
import EditorToolBar from './components/editor-toolbar';
import { OwnerModeMenu } from './components/editor-toolbar/owner-mode-menu';
import './styles/editor.css';
import 'tippy.js/animations/shift-toward-subtle.css';
import { useDdocEditor } from './use-ddoc-editor';
import './styles/index.css';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import cn from 'classnames';
import {
  Button,
  LucideIcon,
  Tag,
  TagType,
  TagInput,
  Skeleton,
} from '@fileverse/ui';
import { useOnClickOutside } from 'usehooks-ts';
import { AnimatePresence, motion } from 'framer-motion';
import * as Y from 'yjs';
import MobileToolbar from './components/mobile-toolbar';
import { toUint8Array } from 'js-base64';
import { PresentationMode } from './components/presentation-mode/presentation-mode';
import { CommentDrawer } from './components/inline-comment/comment-drawer';
import { useResponsive } from './utils/responsive';
import { CommentStoreProvider } from './stores/comment-store-provider';
import { useHasFloatingComments } from './hooks/use-has-floating-comments';
import { CommentBubbleCard } from './components/inline-comment/comment-bubble-card';
import { CommentFloatingContainer } from './components/inline-comment/comment-floating-container';
import { DocumentOutline } from './components/toc/document-outline';
import { EditorProvider } from './context/editor-context';
import { fadeInTransition, slideUpTransition } from './components/motion-div';
import { ToolbarReveal } from './components/toolbar-reveal';
import { PreviewContentLoader } from './components/preview-content-loader';
import { PasteAsMenu } from './extensions/paste-as/paste-as-menu';
import { CustomSpacingDialogHost } from './components/editor-toolbar/custom-spacing-dialog';
import {
  DEFAULT_TAB_ID,
  DEFAULT_TAB_NAME,
} from './components/tabs/utils/tab-utils';
import { PreviewModeExportTrigger } from './components/preview-export-trigger';
import {
  getResponsiveThemeTextColor,
  getThemeStyle,
} from './utils/document-styling';
import { sanitizeCustomCss } from './utils/sanitize-css';
import { useFocusMode } from './hooks/use-focus-mode';
import { isFocusModeCanvasClick } from './utils/focus-mode-canvas-click';
import { FullScreenToolbar } from './components/fullscreen-toolbar';
import { mergeTabAwareYjsUpdates } from './components/tabs/utils/tab-utils';
import { DBlockToolbarProvider } from './extensions/d-block/dblock-toolbar';
import SearchReplace from './extensions/search-replace/components/search-replace-popover';
import { SplitViewMarkdownPane } from './components/split-view/split-view-markdown-pane';
import { SplitViewRightHeader } from './components/split-view/split-view-right-header';
import { useMarkdownSync } from './hooks/use-markdown-sync';
import { useSplitResize } from './hooks/use-split-resize';
import { applyTabbedTemplate } from './utils/apply-tabbed-template';
import type { TabbedJSONContent } from './hooks/use-headless-editor';
import { useTabPositionMemory } from './hooks/use-tab-position-memory';
import { useControllableState } from './hooks/use-controllable-state';
import { useCanvasMetrics } from './hooks/use-canvas-metrics';
import { ZoomProvider } from './hooks/use-zoom';
import { useZoomedPage } from './hooks/use-zoomed-page';
import { usePaginationSync } from './hooks/use-pagination-sync';
import { useZoomShortcuts } from './hooks/use-zoom-shortcuts';
import {
  canChangeZoom,
  COMMENT_COLUMN_WIDTH,
  FIT_GUTTER,
  PAGE_NUMBER_GUTTER,
  getFitReservedWidth,
  normalizeZoomLevel,
  resolveZoomScale,
  stepZoomLevel,
} from './utils/zoom';
import {
  getPagesBaseWidth,
  isPagesActive,
  PageGrid,
} from './extensions/pagination/page-grid';
import { PageSheets } from './components/page-sheets';
import { type PrintInputs } from './extensions/pagination/print';
import { printTabThroughLayout } from './export-stage/print-tab';
import { printAllTabsThroughLayout } from './export-stage/print-all-tabs';
import {
  EditorWidthContext,
  useEditorMediaQuery,
} from './hooks/use-editor-media-query';
import {
  createEditorWidthStore,
  EditorWidthStore,
} from './utils/editor-width-store';
import { canUseEditorContainerQueries } from './utils/container-query-support';
import { EditorNavbar } from './components/editor-navbar';

const DdocEditor = forwardRef(
  (
    {
      isPreviewMode = false,
      viewerMode,
      onOwnerModeChange,
      initialContent,
      collaboration,
      username,
      commentDisplayName,
      setUsername,
      renderNavbar,
      navbarContainer,
      showNavbarToggle,
      walletAddress,
      onChange,
      onLocalChange,
      onCollaboratorChange,
      onTextSelection,
      onCommentInteraction,
      handleCommentButtonClick,
      showCommentButton,
      ensResolutionUrl,
      imageUploadFn,
      ipfsImageUploadFn: ipfsImageUploadFnProp,
      disableBottomToolbar,
      enableFanficTemplate = false,
      onError,
      onPagesError,
      setCharacterCount,
      setWordCount,
      setSelectedWordCount,
      setPageCount,
      onStatsChange,
      tags,
      selectedTags,
      setSelectedTags,
      isCommentSectionOpen,
      setIsCommentSectionOpen,
      setInlineCommentData,
      inlineCommentData,
      enableIndexeddbSync,
      ddocId,
      documentTitle,
      zoomLevel: zoomLevelProp,
      setZoomLevel: setZoomLevelProp,
      onZoomLevelChange,
      isPresentationMode: isPresentationModeProp,
      setIsPresentationMode: setIsPresentationModeProp,
      onPresentationModeChange,
      isSplitView: isSplitViewProp,
      setIsSplitView: setIsSplitViewProp,
      onSplitViewChange,
      isNavbarVisible: isNavbarVisibleProp,
      setIsNavbarVisible: setIsNavbarVisibleProp,
      onNavbarVisibleChange,
      onComment,
      onInlineComment,
      onFocusMode,
      isFocusMode: isFocusModeProp,
      onFocusModeChange,
      onMarkdownExport,
      onMarkdownImport,
      onPdfExport,
      onHtmlExport,
      onTxtExport,
      onOdtExport,
      onExportError,
      onDocxImport,
      editorCanvasClassNames,
      sharedSlidesLink,
      documentName,
      onInvalidContentError,
      ignoreCorruptedData,
      commentDrawerOpen: commentDrawerOpenProp,
      setCommentDrawerOpen: setCommentDrawerOpenProp,
      onCommentDrawerOpenChange,
      initialComments = [],
      initialCommentAnchors,
      onNewComment,
      onEditComment,
      onEditReply,
      onCommentReply,
      setInitialComments,
      onSlidesShare,
      onResolveComment,
      onUnresolveComment,
      onDeleteComment,
      onDeleteReply,
      theme,
      showTOC: showTOCProp,
      setShowTOC: setShowTOCProp,
      onShowTOCChange,
      isConnected,
      connectViaWallet,
      isLoading,
      connectViaUsername,
      isDDocOwner,
      isCollabDocumentPublished = true,
      disableInlineComment,
      renderThemeToggle,
      renderToolbarLeading,
      extensions,
      onCopyHeadingLink,
      tabConfig,
      imageFetchFn,
      ipfsImageFetchFn: ipfsImageFetchFnProp,
      fetchV1ImageFn,
      activeModel,
      maxTokens,
      isAIAgentEnabled,
      // Document styling object
      documentStyling,
      fonts,
      ...rest
    }: DdocProps,
    ref,
  ) => {
    const [rawZoomLevel, setZoomLevel] = useControllableState(
      zoomLevelProp,
      '1',
      onZoomLevelChange,
      setZoomLevelProp,
    );
    const [isNavbarVisible, setIsNavbarVisible] = useControllableState(
      isNavbarVisibleProp,
      true,
      onNavbarVisibleChange,
      setIsNavbarVisibleProp,
    );
    const [showTOC, setShowTOC] = useControllableState(
      showTOCProp,
      false,
      onShowTOCChange,
      setShowTOCProp,
    );
    const [commentDrawerOpen, setCommentDrawerOpen] = useControllableState(
      commentDrawerOpenProp,
      false,
      onCommentDrawerOpenChange,
      setCommentDrawerOpenProp,
    );
    const [isPresentationMode, setIsPresentationMode] = useControllableState(
      isPresentationModeProp,
      false,
      onPresentationModeChange,
      setIsPresentationModeProp,
    );
    const [isSplitView, setIsSplitView] = useControllableState(
      isSplitViewProp,
      false,
      onSplitViewChange,
      setIsSplitViewProp,
    );
    // Resolve the storage-agnostic image fns (preferred) against the
    // deprecated ipfs-prefixed ones; internals keep the legacy interface.
    const ipfsImageUploadFn = useMemo(
      () => resolveImageUploadFn(imageUploadFn, ipfsImageUploadFnProp),
      [imageUploadFn, ipfsImageUploadFnProp],
    );
    const ipfsImageFetchFn = useMemo(
      () => resolveImageFetchFn(imageFetchFn, ipfsImageFetchFnProp),
      [imageFetchFn, ipfsImageFetchFnProp],
    );
    const { isFocusMode, toggleFocusMode } = useFocusMode({
      isFocusMode: isFocusModeProp,
      onFocusModeChange,
      onFocusMode: (value) => {
        if (commentDrawerOpen) {
          setCommentDrawerOpen?.(false);
        }
        onFocusMode?.(value);
      },
    });
    const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const exportTriggerRef = useRef<
      ((format?: string, name?: string) => void) | null
    >(null);
    // Latest print inputs for the imperative handle, which is memoised on
    // [editor, awareness] and created before isPagesMode is computed.
    const printInputsRef = useRef<PrintInputs>({ isPagesActive: false });

    /**
     * Document styling system with dark mode support
     * When no document styling exists, CSS classes handle theming (including dark mode)
     * When document styling exists, it applies custom styles
     */

    // Helper to merge document styling with dark mode requirements
    const getMergedStyles = () => {
      // If no document styling is provided, return undefined to let CSS classes handle everything
      if (!documentStyling) {
        return { canvas: undefined, background: undefined };
      }

      const canvas: CSSProperties = {};
      const background: CSSProperties = {};
      const currentTheme = theme ?? 'light';

      // Apply custom document styling
      if (documentStyling.canvasBackground) {
        const themeCanvasBackground = getThemeStyle(
          documentStyling.canvasBackground,
          currentTheme,
        );
        canvas.backgroundColor = themeCanvasBackground;
      }
      if (documentStyling.textColor) {
        const responsiveTextColor = getResponsiveThemeTextColor(
          documentStyling.textColor,
          currentTheme,
        );
        if (responsiveTextColor) {
          canvas.color = responsiveTextColor;
        }
      }
      if (documentStyling.fontFamily) {
        canvas.fontFamily = documentStyling.fontFamily;
      }
      if (documentStyling.background) {
        const themeBackgroundStyle = getThemeStyle(
          documentStyling.background,
          currentTheme,
        );
        background.background = themeBackgroundStyle;
      }

      return {
        canvas: Object.keys(canvas).length > 0 ? canvas : undefined,
        background: Object.keys(background).length > 0 ? background : undefined,
      };
    };

    const mergedStyles = getMergedStyles();

    // Helper functions that return styles only when they should override CSS classes
    const getCanvasStyle = () => mergedStyles.canvas;
    const getBackgroundStyle = () => mergedStyles.background;

    const btn_ref = useRef(null);
    const contentWrapperRef = useRef<HTMLDivElement | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLDivElement | null>(null);
    const [tabPanelSlot, setTabPanelSlot] = useState<HTMLDivElement | null>(
      null,
    );
    const [mobileCommentSlot, setMobileCommentSlot] =
      useState<HTMLDivElement | null>(null);
    const editorWrapperRef = useRef<HTMLDivElement | null>(null);
    const editorWidthStoreRef = useRef<EditorWidthStore | null>(null);
    if (!editorWidthStoreRef.current) {
      editorWidthStoreRef.current = createEditorWidthStore();
    }
    const editorWidthStore = editorWidthStoreRef.current;
    // False on the server and on the first render; set before the first paint.
    const [isContainerQueryRoot, setIsContainerQueryRoot] = useState(false);
    useLayoutEffect(() => {
      setIsContainerQueryRoot(canUseEditorContainerQueries());
    }, []);
    const { isBelow1150px, isBelow1280px, isNativeMobile } =
      useResponsive(editorWidthStore);

    const [isHiddenTagsVisible, setIsHiddenTagsVisible] = useState(false);
    const tagsContainerRef = useRef(null);

    const visibleTags = selectedTags?.slice(0, 4) || [];
    const hiddenTagsCount = selectedTags
      ? Math.max(0, selectedTags.length - 4)
      : 0;

    useOnClickOutside(tagsContainerRef, () => {
      setIsHiddenTagsVisible(false);
    });

    useEffect(() => {
      if (selectedTags && selectedTags.length <= 4) {
        setIsHiddenTagsVisible(false);
      }
    }, [selectedTags]);
    const [dropdownOpen, setDropdownOpen] = useState(false);

    const {
      editor,
      cachedEditorEntries,
      ref: editorRef,
      isContentLoading,
      ydoc,
      awareness,
      refreshYjsIndexedDbProvider,
      activeCommentId,
      setActiveCommentId,
      focusCommentWithActiveId,
      slides,
      setSlides,
      tocItems,
      setTocItems,
      terminateSession,
      updateTitle,
      tabs,
      setTabs,
      activeTabId,
      setActiveTabId: setActiveTabIdRaw,
      createTab,
      createSubtab,
      renameTab,
      duplicateTab,
      orderTab,
      reparentTab,
      deleteTab,
      buildStageExtensions,
      commentAnchorsRef,
      draftAnchorsRef,
      storeApiRef,
      dBlockRuntimeState,
      isSchemaUnsupported,
      flushPendingUpdate,
    } = useDdocEditor({
      editorWidthStore,
      documentStyling,
      ipfsImageFetchFn,
      fetchV1ImageFn,
      enableIndexeddbSync,
      ddocId,
      isPreviewMode,
      viewerMode,
      initialContent,
      collaboration,
      walletAddress,
      username,
      onChange,
      onLocalChange,
      onCollaboratorChange,
      onCommentInteraction,
      onTextSelection,
      ensResolutionUrl,
      onError,
      setCharacterCount,
      setWordCount,
      setSelectedWordCount,
      setPageCount,
      onStatsChange,
      ipfsImageUploadFn,
      isCommentSectionOpen,
      setIsCommentSectionOpen,
      setInlineCommentData,
      inlineCommentData,
      initialCommentAnchors,
      theme,
      isNavbarVisible,
      setIsNavbarVisible,
      onDocxImport,
      onInvalidContentError,
      ignoreCorruptedData,
      isPresentationMode,
      extensions,
      onCopyHeadingLink,
      disableInlineComment,
      isFocusMode,
      isConnected,
      activeModel,
      maxTokens,
      isAIAgentEnabled,
      isDDocOwner,
      tabConfig,
      onNewComment,
      fonts,
      ...rest,
    });
    const currentTabName = useMemo(
      () =>
        tabs.find((tab) => tab.id === (activeTabId || DEFAULT_TAB_ID))?.name ||
        DEFAULT_TAB_NAME,
      [activeTabId, tabs],
    );

    const handleApplyTabbedTemplate = useCallback(
      (template: TabbedJSONContent) => {
        if (!editor || editor.isDestroyed || !activeTabId) return;
        applyTabbedTemplate({
          activeTabId,
          editor,
          flushPendingUpdate,
          template,
          ydoc,
        });
      },
      [activeTabId, editor, flushPendingUpdate, ydoc],
    );

    // All tabs share one scroll container; on switch, land on the user's last
    // position in the incoming tab (TEC-2710, docs/adr/tab-position-restore.md)
    // instead of hard-resetting to the top.
    const { switchTab: setActiveTabId } = useTabPositionMemory({
      editor,
      activeTabId,
      ddocId,
      setActiveTabId: setActiveTabIdRaw,
      isContentLoading,
      isNativeMobile,
      disabled:
        Boolean(rest.versionHistoryState?.enabled) ||
        Boolean(isPresentationMode),
    });

    // Split View (markdown left, read-only doc right). Disabled in preview.
    // Desktop-only for v1: two side-by-side panes don't fit below the 960px
    // `mobile` breakpoint (which also hides the toolbar that holds the toggle).
    // Disabled during a LIVE collaboration session: the markdown→doc sync is a
    // one-way full-doc replace, so editing the left pane would clobber a
    // collaborator's changes. A durable-only connection (no live peers) is fine.
    const isDesktopWidth = useEditorMediaQuery(
      '(min-width: 960px)',
      editorWidthStore,
    );
    const isCollabEnabled = isLiveCollabSession(collaboration);
    const isSplitViewActive =
      Boolean(isSplitView) &&
      !isPreviewMode &&
      isDesktopWidth &&
      !isCollabEnabled;
    // Exit Split View if it becomes unavailable while open — the window shrank
    // below the breakpoint, or a collaboration session started.
    useEffect(() => {
      if ((!isDesktopWidth || isCollabEnabled) && isSplitView) {
        setIsSplitView?.(false);
      }
    }, [isDesktopWidth, isCollabEnabled, isSplitView, setIsSplitView]);
    // The right pane is read-only in Split View — let the dBlock toolbar know so
    // it hides editing affordances there (e.g. the empty-doc template picker).
    const splitAwareDBlockRuntimeState = useMemo(
      () => ({ ...dBlockRuntimeState, isSplitView: isSplitViewActive }),
      [dBlockRuntimeState, isSplitViewActive],
    );
    // Resizable split: each pane's flex-grow is driven by splitRatio (left-pane
    // fraction); the divider drags it. See useSplitResize for drag teardown.
    const {
      containerRef: splitContainerRef,
      leftRatio: splitRatio,
      onSeparatorMouseDown: handleSplitterDown,
    } = useSplitResize();
    const [showSplitTabsPanel, setShowSplitTabsPanel] = useState(false);
    const {
      markdown: splitViewMarkdown,
      onMarkdownChange: onSplitViewMarkdownChange,
      rightScrollRef: splitViewScrollRef,
    } = useMarkdownSync({
      editor,
      isSplitView: isSplitViewActive,
      isPreviewMode,
      activeTabId,
      ipfsImageUploadFn,
      onSeedError: () => {
        onError?.('Could not open Markdown view — please try again.');
        setIsSplitView?.(false);
      },
    });

    // Mirror custom CSS into the markdown extension's storage so the
    // exportMarkdownFile command can embed it as a <style> block (the export
    // has no other access to documentStyling).
    useEffect(() => {
      const storage = editor?.storage?.markdownPasteHandler;
      if (storage) storage.customCSS = documentStyling?.customCSS ?? '';
    }, [editor, documentStyling?.customCSS]);

    // Sanitize + scope the author's custom CSS before injecting it (it reaches
    // viewers of published docs, so it's untrusted). Returns '' on SSR; the
    // client re-renders with the sanitized rule after hydration.
    // Scope with a DOUBLED class (`.ProseMirror.ProseMirror`) so author custom
    // CSS reliably wins over the editor's own element/class defaults without
    // needing !important. The editor styles links via `.ProseMirror
    // .custom-text-link` (specificity 0,2,0), which would otherwise beat a
    // plain author `a { … }` (0,1,1); doubling makes author rules 0,2,1.
    const safeCustomCss = useMemo(
      () =>
        sanitizeCustomCss(
          documentStyling?.customCSS,
          '.ProseMirror.ProseMirror',
        ),
      [documentStyling?.customCSS],
    );

    // The handle is rebuilt only with the editor, so it reads tabs from a ref.
    const tabsRef = useRef(tabs);
    tabsRef.current = tabs;

    useImperativeHandle(
      ref,
      () => ({
        getEditor: () => editor,
        getYdoc: () => ydoc,
        createTab,
        refreshYjsIndexedDbProvider,
        mergeYjsContents: (_contents: string[]) => {
          const mergedContent = mergeTabAwareYjsUpdates(_contents);
          Y.applyUpdate(
            ydoc as unknown as Y.Doc,
            toUint8Array(mergedContent),
            'self',
          );

          return mergedContent;
        },
        exportContentAsMarkDown: async (filename: string) => {
          if (editor) {
            const generateDownloadUrl =
              await editor.commands.exportMarkdownFile();
            if (generateDownloadUrl) {
              const url = generateDownloadUrl;
              const link = document.createElement('a');
              link.href = url;
              link.download = filename;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
            }
          }
        },
        updateCollaboratorName: (name: string) => {
          if (!editor || !awareness) {
            console.debug('collab: cannot find editor or awareness');
            return;
          }

          const localState = awareness.getLocalState();
          const existingUser = localState?.user as
            | Record<string, unknown>
            | undefined;

          const newUser = {
            name,
            color: existingUser?.color,
            isEns: existingUser?.isEns,
          };

          awareness.setLocalStateField('user', newUser);
          editor.setEditable(true);
        },
        exportCurrentTabOrOpenExportModal: (format = 'pdf', name?: string) => {
          exportTriggerRef.current?.(format, name);
        },
        printCurrentTab: async () => {
          if (!editor) return;
          await printTabThroughLayout(editor, {
            format: 'print',
            rethrow: true,
          });
        },
        printAllTabs: async () => {
          const tabs = tabsRef.current;
          if (!editor || tabs.length === 0) return;
          await printAllTabsThroughLayout(editor, {
            tabs,
            ydoc,
            format: 'print',
            rethrow: true,
          });
        },
        terminateSession,
        updateSessionTitle: (args: {
          encryptedTitle: string;
          documentTitle: string;
        }) => {
          updateTitle(args);
        },
      }),

      // eslint-disable-next-line react-hooks/exhaustive-deps
      [editor, awareness],
    );

    const handleAddTag = (tag: TagType) => {
      setSelectedTags?.((prevTags) => {
        if (prevTags.length >= 6) {
          // If we already have 6 tags, don't add any more
          return prevTags;
        }

        const newTags = tag.name.split(',').map((name) => {
          const trimmedName = name.trim();
          const existingTag = tags?.find(
            (t) => t.name.toLowerCase() === trimmedName.toLowerCase(),
          );
          return existingTag || { name: trimmedName, color: tag.color };
        });

        const uniqueTags = [...prevTags];
        newTags.forEach((newTag) => {
          if (
            !uniqueTags.some(
              (t) => t.name.toLowerCase() === newTag.name.toLowerCase(),
            )
          ) {
            uniqueTags.push(newTag);
          }
        });

        // Ensure we don't exceed 6 tags
        return uniqueTags.slice(0, 6);
      });
    };

    const handleRemoveTag = (tagName: string) => {
      setSelectedTags?.((prevTags) =>
        prevTags.filter((tag) => tag.name !== tagName),
      );
    };
    const handleClosePresentationMode = () => {
      setIsPresentationMode?.(false);

      // Remove slides parameter from URL
      const url = new URL(window.location.href);
      const hash = url.hash;

      // Split the hash to preserve the key parameter
      const [hashPath, keyParam] = hash.split('&');
      if (keyParam && keyParam.startsWith('slides=')) {
        // Remove only the slides parameter while keeping the key
        url.hash = hashPath;
        window.history.replaceState({}, '', url.toString());
      }
    };

    const handlePresentationMode = () => {
      setIsPresentationMode?.(true);
      commentDrawerOpen && setCommentDrawerOpen?.(false);
    };

    useEffect(() => {
      if (!editor) return;
      if (isNativeMobile) {
        const { selection } = editor.state;
        const isTextSelected = isTextSelection(selection);

        const handleKeyboardShow = () => {
          setIsKeyboardVisible(true);
        };

        const handleKeyboardHide = () => {
          setIsKeyboardVisible(false);
        };

        !isTextSelected && editor.on('focus', handleKeyboardShow);
        isTextSelected && editor.on('blur', handleKeyboardHide);

        return () => {
          editor.off('focus', handleKeyboardShow);
          editor.off('blur', handleKeyboardHide);
        };
      }
    }, [isNativeMobile, editor]);

    useEffect(() => {
      if (!editor) return;

      try {
        const editorElement = editor.view.dom;
        if (!editorElement) return;

        // Pressing the enter key will scroll the editor to the current selection
        const handleEnterKey = (event: KeyboardEvent) => {
          if (event.key === 'Enter') {
            editor.commands.scrollIntoView();
          }
        };

        editorElement.addEventListener('keydown', handleEnterKey);

        return () => {
          editorElement.removeEventListener('keydown', handleEnterKey);
        };
      } catch (error) {
        // View not ready yet, skip this effect
        return;
      }
    }, [editor]);

    // Push the editor to the top when the keyboard is visible
    useEffect(() => {
      if (!isNativeMobile || !editor) return;

      try {
        const editorElement = editor.view.dom;
        if (!editorElement) return;

        const handleKeyboardShow = () => {
          if (editorRef.current) {
            editorRef.current.scrollIntoView();
          }
        };

        editorElement.addEventListener('resize', handleKeyboardShow);

        return () => {
          editorElement.removeEventListener('resize', handleKeyboardShow);
        };
      } catch (error) {
        // View not ready yet, skip this effect
        return;
      }
    }, [editor, editorRef, isNativeMobile]);

    // Entering focus mode should put the caret in the editor so the user can
    // start typing immediately.
    useEffect(() => {
      if (!isFocusMode || !editor || editor.isDestroyed) return;
      editor.commands.focus();
    }, [isFocusMode, editor]);

    const isMobile = useEditorMediaQuery(
      '(max-width: 850px)',
      editorWidthStore,
    );
    const tabCommentCounts = useMemo(() => {
      return (initialComments || []).reduce<Record<string, number>>(
        (acc, comment) => {
          if (comment.deleted) return acc;
          const tabId = comment.tabId || DEFAULT_TAB_ID;
          acc[tabId] = (acc[tabId] || 0) + 1;
          return acc;
        },
        {},
      );
    }, [initialComments]);
    // The column shows while the tab has floating cards, unless the drawer or
    // the host's "Hide comments" (disableInlineComment) hides it.
    const hasFloatingComments = useHasFloatingComments(storeApiRef);
    const isFloatingCommentHidden =
      Boolean(commentDrawerOpen) || Boolean(disableInlineComment);
    const isCommentColumnVisible =
      hasFloatingComments && !isFloatingCommentHidden;
    const isLandscapeMode = documentStyling?.orientation === 'landscape';
    const isWideEnoughForPages = useEditorMediaQuery(
      '(min-width: 1024px)',
      editorWidthStore,
    );
    const pageSetup = documentStyling?.pageSetup;
    const isPagesMode = isPagesActive({
      pageSetup,
      isWideEnough: isWideEnoughForPages,
      isSplitViewActive,
      isVersionHistory: Boolean(rest.versionHistoryState?.enabled),
    });
    printInputsRef.current = {
      pageSetup,
      orientation: documentStyling?.orientation,
      isPagesActive: isPagesMode,
      ipfsImageFetchFn,
      fetchV1ImageFn,
      fontFamily: documentStyling?.fontFamily,
      stageExtensions: buildStageExtensions,
      onExportError,
      // Read at print time: the editable flag is set outside render.
      get isPreviewMode() {
        return (
          !editor?.isEditable || (isPreviewMode && viewerMode === 'suggest')
        );
      },
    };
    const baseWidth =
      isPagesMode && pageSetup
        ? getPagesBaseWidth(pageSetup, documentStyling?.orientation)
        : isLandscapeMode
          ? 1190
          : 850;

    const zoomLevel = normalizeZoomLevel(rawZoomLevel);
    // Zoom shares Split View's 960px gate: below it the toolbar holding its
    // control hides.
    const isZoomEnabled = isDesktopWidth && !isSplitViewActive;
    const isFit = isZoomEnabled && zoomLevel === 'fit';
    const shouldRenderDocumentOutline =
      // Hidden in Split View — the right pane has its own tabs panel (the
      // List button in the split header), so the editor's native left rail
      // would just duplicate it.
      !isSplitViewActive &&
      (tabs.length > 0 ||
        (tocItems.length > 0 && !rest.versionHistoryState?.enabled)) &&
      (!isFocusMode || showTOC);

    const leftWidth = shouldRenderDocumentOutline ? 148 : 0;
    // Below 1280px the tabs move to the bottom panel and the rail is empty.
    const hasLeftRail = shouldRenderDocumentOutline && !isBelow1150px;
    const fitReservedWidth = getFitReservedWidth({
      hasLeftRail,
      isCommentColumnVisible,
      isLandscape: isLandscapeMode,
      isPagesMode,
    });
    const { shouldHideRight, shouldScroll, fitScale } = useCanvasMetrics({
      canvasRef,
      rootRef,
      scaledWidth:
        baseWidth * (isZoomEnabled ? resolveZoomScale(zoomLevel, 1) : 1),
      leftWidth,
      widthStore: isContainerQueryRoot ? editorWidthStore : undefined,
      baseWidth,
      fitReservedWidth,
      isFit,
    });
    const zoom = isZoomEnabled ? resolveZoomScale(zoomLevel, fitScale) : 1;
    const hasCanvasBorder =
      !isPagesMode && !isFocusMode && !isSplitViewActive && !isMobile;
    useZoomShortcuts({
      enabled:
        isZoomEnabled &&
        !isPresentationMode &&
        canChangeZoom(zoomLevelProp, onZoomLevelChange, setZoomLevelProp),
      onStep: (direction) => {
        const next = stepZoomLevel(zoomLevel, direction, fitScale);
        if (next !== zoomLevel) setZoomLevel(next);
      },
    });
    const scaledWidth = baseWidth * zoom;

    // Primitives, so a new documentStyling object does not re-run a pass.
    const pagesMode = pageSetup?.mode;
    const pagesPaper = pageSetup?.paper;
    const pagesOrientation = documentStyling?.orientation;
    const pagesSetup = useMemo(
      () =>
        pagesMode && pagesPaper
          ? { mode: pagesMode, paper: pagesPaper }
          : undefined,
      [pagesMode, pagesPaper],
    );
    const pageGrid = useMemo(
      () =>
        pagesPaper ? new PageGrid(pagesPaper, pagesOrientation) : undefined,
      [pagesPaper, pagesOrientation],
    );
    usePaginationSync(editor, {
      pageSetup: pagesSetup,
      orientation: pagesOrientation,
      zoom,
      isPagesMode,
      onPagesError,
      printInputs: () => printInputsRef.current,
    });
    // Pages mode: the sheets take the canvas fill; the rest shows the desk.
    const contentCanvasStyle = (() => {
      const style = getCanvasStyle();
      return isPagesMode && style
        ? { ...style, backgroundColor: undefined }
        : style;
    })();

    // The scroller is the canvas, except in Split View where it stays on the
    // inner wrapper. The ref object
    // itself switches, so effects keyed on it re-bind to the new element.
    const editorScrollContainerRef = isSplitViewActive
      ? contentWrapperRef
      : canvasRef;
    useZoomedPage({
      wrapperRef: editorWrapperRef,
      layerRef: editorRef,
      scrollerRef: editorScrollContainerRef,
      scale: zoom,
      enabled: isZoomEnabled,
    });
    const setCanvasNode = useCallback((node: HTMLDivElement | null) => {
      canvasRef.current = node;
    }, []);
    const setContentWrapperNode = useCallback((node: HTMLDivElement | null) => {
      contentWrapperRef.current = node;
    }, []);
    const editorContentRef = useRef<HTMLDivElement | null>(null);
    const setActiveEditorContentRef = useCallback(
      (node: HTMLDivElement | null, isActive: boolean) => {
        if (isActive) {
          editorContentRef.current = node;
          return;
        }

        if (node && editorContentRef.current === node) {
          editorContentRef.current = null;
        }
      },
      [],
    );

    const handleFocusModeMouseDown = (event: React.MouseEvent) => {
      if (!isFocusMode || !editor || event.button !== 0) return;

      // Clicks in the editor or on floating UI (bubble menu, dialogs,
      // popovers) keep the selection; only the bare canvas moves the caret.
      if (
        !isFocusModeCanvasClick(
          event.target as Element,
          editorContentRef.current,
        )
      ) {
        return;
      }

      event.preventDefault();

      editor.commands.focus('end', { scrollIntoView: false });
    };

    // Extracted so the formatting toolbar renders in BOTH normal and Split View
    // modes (Split View bypasses the rest of renderComp but must keep the toolbar).
    const isToolbarReady = !!editor && !isContentLoading;

    const ownerModeMenu =
      isDDocOwner &&
      onOwnerModeChange !== undefined &&
      (!isPreviewMode || viewerMode === 'suggest') ? (
        <OwnerModeMenu
          suggesting={viewerMode === 'suggest'}
          onChange={onOwnerModeChange}
        />
      ) : null;

    const editorToolbar =
      !isPreviewMode || ownerModeMenu ? (
        <div
          id="toolbar"
          className={cn(
            'z-[45] items-center color-bg-secondary justify-center w-full h-11 shrink-0',
            isFocusMode && !isPreviewMode
              ? 'hidden'
              : 'hidden ddoc-mobile:flex',
          )}
        >
          <ToolbarReveal
            isReady={isToolbarReady}
            className="flex items-center justify-center w-full h-full color-bg-default border-b color-border-default"
          >
            <div className="justify-center items-center grow relative color-text-default">
              <EditorToolBar
                documentTitle={documentTitle}
                isPresentationMode={isPresentationMode}
                setIsPresentationMode={handlePresentationMode}
                enableCollaboration={isLiveCollabSession(collaboration)}
                onError={onError}
                editor={editor}
                isNavbarVisible={isNavbarVisible}
                setIsNavbarVisible={setIsNavbarVisible}
                showNavbarToggle={showNavbarToggle}
                ipfsImageUploadFn={ipfsImageUploadFn}
                onMarkdownExport={onMarkdownExport}
                onMarkdownImport={onMarkdownImport}
                onPdfExport={onPdfExport}
                onHtmlExport={onHtmlExport}
                onTxtExport={onTxtExport}
                onOdtExport={onOdtExport}
                onExportError={onExportError}
                onDocxImport={onDocxImport}
                ipfsImageFetchFn={ipfsImageFetchFn}
                fetchV1ImageFn={fetchV1ImageFn}
                isConnected={isConnected}
                tabs={tabs}
                ydoc={ydoc}
                toggleFocusMode={toggleFocusMode}
                isSplitView={isSplitView}
                onToggleSplitView={
                  // Hidden during collaboration (Split View is solo-only in v1)
                  // and when the host fixed `isSplitView` with no callback: the
                  // toggle would compute a new value and notify nobody.
                  !isCollabEnabled &&
                  (isSplitViewProp === undefined ||
                    onSplitViewChange ||
                    setIsSplitViewProp)
                    ? () => setIsSplitView((open) => !open)
                    : undefined
                }
                onRegisterExportTrigger={(trigger) => {
                  exportTriggerRef.current = trigger;
                }}
                fonts={fonts}
                renderToolbarLeading={renderToolbarLeading}
                ownerModeMenu={ownerModeMenu}
                suggestionOnly={isPreviewMode}
              />
            </div>
          </ToolbarReveal>
        </div>
      ) : null;

    const mobileToolbar =
      (!isPreviewMode || ownerModeMenu) &&
      !disableBottomToolbar &&
      !isFocusMode ? (
        <div
          role="toolbar"
          aria-label="Mobile editor toolbar"
          className={cn(
            'flex ddoc-mobile:hidden w-full h-[52px] shrink-0 z-10 color-bg-default',
            isKeyboardVisible && !isPreviewMode && 'hidden',
          )}
        >
          <ToolbarReveal
            isReady={isToolbarReady}
            className="flex items-center w-full h-full px-4 border-b border-color-default"
          >
            <MobileToolbar
              suggestionOnly={isPreviewMode}
              onError={onError}
              editor={editor}
              isKeyboardVisible={isKeyboardVisible}
              isNavbarVisible={isNavbarVisible}
              setIsNavbarVisible={setIsNavbarVisible}
              showNavbarToggle={showNavbarToggle}
              ipfsImageUploadFn={ipfsImageUploadFn}
              ipfsImageFetchFn={ipfsImageFetchFn}
              fetchV1ImageFn={fetchV1ImageFn}
              fonts={fonts}
            />
          </ToolbarReveal>
        </div>
      ) : null;

    const renderComp = () => {
      return (
        <AnimatePresence>
          <>
            {/* The export trigger normally registers via the toolbar's
                ImportExportButton. When that toolbar is unmounted (preview
                mode, Split View), mount the hidden registrar instead so the
                exportCurrentTabOrOpenExportModal ref keeps working. */}
            {(isPreviewMode || isSplitViewActive) && editor && (
              <PreviewModeExportTrigger
                documentTitle={documentTitle}
                editor={editor}
                ydoc={ydoc}
                tabs={tabs}
                onRegisterExportTrigger={(trigger) => {
                  exportTriggerRef.current = trigger;
                }}
                onError={onError}
                ipfsImageUploadFn={ipfsImageUploadFn}
                onMarkdownExport={onMarkdownExport}
                onMarkdownImport={onMarkdownImport}
                onPdfExport={onPdfExport}
                onHtmlExport={onHtmlExport}
                onTxtExport={onTxtExport}
                onOdtExport={onOdtExport}
                onExportError={onExportError}
                ipfsImageFetchFn={ipfsImageFetchFn}
                onDocxImport={onDocxImport}
                fetchV1ImageFn={fetchV1ImageFn}
                isConnected={isConnected}
              />
            )}
            {isPresentationMode && editor && (
              // Viewport-level overlay: its width checks stay on the window.
              <EditorWidthContext.Provider value={null}>
                <PresentationMode
                  editor={editor}
                  onClose={handleClosePresentationMode}
                  isFullscreen={isFullscreen}
                  setIsFullscreen={setIsFullscreen}
                  onError={onError}
                  setCommentDrawerOpen={setCommentDrawerOpen}
                  sharedSlidesLink={sharedSlidesLink}
                  isPreviewMode={isPreviewMode}
                  documentName={documentName as string}
                  onSlidesShare={onSlidesShare}
                  slides={slides}
                  setSlides={setSlides}
                  renderThemeToggle={renderThemeToggle}
                  isContentLoading={isContentLoading}
                  ipfsImageFetchFn={ipfsImageFetchFn}
                  documentStyling={documentStyling}
                  fetchV1ImageFn={fetchV1ImageFn}
                  theme={theme ?? 'light'}
                />
              </EditorWidthContext.Provider>
            )}
            <div
              ref={setContentWrapperNode}
              data-editor-scroll-container={
                isSplitViewActive ? 'true' : undefined
              }
              className={cn(
                'flex flex-none overflow-visible',
                // Landscape in the canvas column: stretch sizes it, so the
                // margins do not add horizontal overflow.
                (!isLandscapeMode || isSplitViewActive) && 'w-full',
                isLandscapeMode && 'mx-[24px]',
              )}
            >
              {/* Both rails live INSIDE this scroller so it keeps spanning the full
                  width — its scrollbar then sits at the container edge, not beside
                  the page — while the rails split the leftover space symmetrically. */}
              <div
                className={cn(
                  'editor-left-rail',
                  shouldRenderDocumentOutline && 'editor-left-rail-has-outline',
                  !isMobile &&
                    'max-w-[263px] w-full sticky top-0 self-start z-[2]',
                  // The top gap is padding, not margin: a sticky rail with a
                  // margin rests below top-0 and jumps up when the page scrolls.
                  !isPreviewMode &&
                    !isFocusMode &&
                    isNavbarVisible &&
                    '-mt-[1.5rem] ddoc-md:mt-0 ddoc-md:pt-[0.8rem]',
                  isPreviewMode && 'ddoc-md:pt-[1rem]',
                  { 'ddoc-md:pt-[0.7rem]': !isPreviewMode && !isFocusMode },
                  {
                    '-mt-[1.5rem] ddoc-md:mt-0 ddoc-md:pt-[0.7rem]':
                      !isNavbarVisible && !isPreviewMode,
                  },
                  isFocusMode && 'pt-[48px]',
                  isFocusMode && !showTOC && shouldHideRight && 'hidden',
                )}
              >
                {editor && shouldRenderDocumentOutline && (
                  <DocumentOutline
                    editor={editor}
                    hasToC={true}
                    items={tocItems}
                    setItems={setTocItems}
                    showTOC={showTOC}
                    setShowTOC={setShowTOC}
                    isPreviewMode={isPreviewMode || !isNavbarVisible}
                    orientation={documentStyling?.orientation}
                    tabs={tabs}
                    setTabs={setTabs}
                    activeTabId={activeTabId}
                    setActiveTabId={setActiveTabId}
                    createTab={createTab}
                    createSubtab={createSubtab}
                    renameTab={renameTab}
                    duplicateTab={duplicateTab}
                    orderTab={orderTab}
                    reparentTab={isPreviewMode ? undefined : reparentTab}
                    deleteTab={deleteTab}
                    ydoc={ydoc}
                    tabCommentCounts={tabCommentCounts}
                    tabConfig={tabConfig}
                    isConnected={isConnected}
                    isFocusMode={isFocusMode}
                    layout="contained"
                    tabPanelSlot={tabPanelSlot}
                    ddocId={ddocId}
                  />
                )}
              </div>
              {/* Split View: drop w-full — inside the flex scroll container it
                  pins this to the fixed page width and leaves dead space; letting
                  it size naturally lets the content fill the pane. */}
              <div
                className={cn(isSplitViewActive ? 'h-full' : 'w-full h-full')}
              >
                <div
                  className={cn(
                    'flex min-h-full items-start',
                    // Split View: wrap to the right pane's width (no min-w-max),
                    // so there's no horizontal scroll.
                    !isMobile && !isSplitViewActive && 'min-w-max',
                  )}
                >
                  <div
                    className={cn(
                      'editor-main-lane flex-grow min-w-0 flex overflow-visible items-stretch',
                      isPagesMode && !isSplitViewActive && 'mb-12',
                      shouldScroll ? 'justify-start' : 'justify-center',
                      isMobile && 'w-full',
                      !isSplitViewActive &&
                        !isPreviewMode &&
                        !isFocusMode &&
                        (isNavbarVisible ? 'ddoc-md:mt-[0.8rem]' : null),
                      !isSplitViewActive &&
                        isPreviewMode &&
                        'ddoc-md:mt-[1rem]',
                      {
                        'ddoc-md:mt-[0.7rem]':
                          !isSplitViewActive && !isPreviewMode && !isFocusMode,
                      },
                      {
                        '-mt-[1.5rem] ddoc-md:mt-[0.7rem]':
                          !isSplitViewActive &&
                          !isNavbarVisible &&
                          !isPreviewMode,
                      },
                      // Split View: no full-screen top spacing.
                      isSplitViewActive && 'mt-0',
                      isFocusMode && 'mt-[48px]',
                    )}
                    data-zoom-below-100={zoom < 1 ? 'true' : 'false'}
                    style={{
                      // Split View: the content flows inside the right pane.
                      minHeight: isSplitViewActive
                        ? 'auto'
                        : 'var(--ddoc-canvas-h)',
                    }}
                  >
                    <div
                      className={cn(
                        'editor-comment-layout relative shrink-0 overflow-visible',
                        isMobile && 'w-full',
                      )}
                      // Visual-only lift for the mobile focused-thread case.
                      // The actual scroll position still lives on the container.
                      style={{
                        ...(isBelow1280px && {
                          transform:
                            'translateY(var(--mobile-comment-drawer-canvas-offset, 0px))',
                        }),
                        // The rail absorbs the left gutter; this keeps the right
                        // one. With no rail, the left gutter is a margin too.
                        ...(isFit && {
                          marginRight:
                            FIT_GUTTER +
                            (isPagesMode ? PAGE_NUMBER_GUTTER : 0) +
                            (isCommentColumnVisible ? COMMENT_COLUMN_WIDTH : 0),
                          marginLeft: hasLeftRail ? undefined : FIT_GUTTER,
                        }),
                      }}
                    >
                      {isMobile && isPreviewMode && (
                        <p className="text-center color-text-secondary text-helper-text-sm flex gap-2 items-center justify-center py-1.5">
                          <LucideIcon
                            name={'LockKeyhole'}
                            className="w-[14px] h-[14px]"
                          />
                          <span>End-to-end Encrypted</span>
                        </p>
                      )}
                      <div
                        id="editor-wrapper"
                        ref={editorWrapperRef}
                        className={cn(
                          'w-full flex-grow min-w-0 no-scrollbar rounded mx-auto',
                          !isFit &&
                            'transition-[width,max-width] duration-300 ease-in-out',
                          !documentStyling?.canvasBackground &&
                            !isFocusMode &&
                            !isPagesMode &&
                            'color-bg-default',
                          // Inset ring, not a border: it keeps the zoom layer's
                          // width and paints under page-break bands.
                          hasCanvasBorder &&
                            'shadow-[inset_0_0_0_1px_hsl(var(--color-border-default))]',
                        )}
                        style={{
                          // Page-break edges use this width: in layer units,
                          // so it is 1px on screen at any zoom.
                          ...(hasCanvasBorder && {
                            '--ddoc-break-edge': `${1 / zoom}px`,
                          }),
                          ...(isMobile
                            ? {}
                            : {
                                width: `${scaledWidth}px`,
                                maxWidth: `${scaledWidth}px`,
                              }),
                          flexShrink: 0,
                          minHeight: '100%',
                          ...(!isFocusMode ? contentCanvasStyle || {} : {}),
                          // Split View: fill the right pane instead of the
                          // fixed page width (kept last so it wins).
                          ...(isSplitViewActive
                            ? { width: '100%', maxWidth: '100%' }
                            : {}),
                        }}
                        data-mode={isFocusMode ? 'focus' : 'normal'}
                      >
                        <div
                          ref={editorRef}
                          className={cn(
                            'w-full',
                            isPreviewMode && 'pt-3',
                            isPagesMode && 'relative isolate',
                          )}
                          data-ddoc-zoom-layer=""
                          data-ddoc-zoom={String(zoom)}
                          style={
                            isMobile
                              ? {}
                              : isSplitViewActive
                                ? // Split View: fill the pane, no page width / zoom.
                                  { width: '100%' }
                                : {
                                    width: `${baseWidth}px`,
                                    transform: `scale(${zoom})`,
                                    transformOrigin: 'top left',
                                  }
                          }
                        >
                          {isPagesMode && pageGrid && (
                            <PageSheets
                              editor={editor}
                              grid={pageGrid}
                              canvasStyle={
                                !isFocusMode ? getCanvasStyle() : undefined
                              }
                              deskStyle={
                                !isFocusMode ? getBackgroundStyle() : undefined
                              }
                            />
                          )}
                          <div>
                            {editor && (
                              <>
                                <EditorBubbleMenu
                                  editor={editor}
                                  //@ts-expect-error error mismatch here
                                  onError={onError}
                                  disableInlineComment={
                                    disableInlineComment || false
                                  }
                                  setIsCommentSectionOpen={
                                    setIsCommentSectionOpen
                                  }
                                  inlineCommentData={inlineCommentData}
                                  setInlineCommentData={setInlineCommentData}
                                  isPreviewMode={isPreviewMode}
                                  username={username as string}
                                  walletAddress={walletAddress as string}
                                  onInlineComment={onInlineComment}
                                  setCommentDrawerOpen={setCommentDrawerOpen}
                                  activeCommentId={activeCommentId}
                                  isCollabDocumentPublished={
                                    isCollabDocumentPublished
                                  }
                                  ipfsImageFetchFn={ipfsImageFetchFn}
                                  fetchV1ImageFn={fetchV1ImageFn}
                                  ipfsImageUploadFn={ipfsImageUploadFn}
                                  enableCollaboration={isLiveCollabSession(
                                    collaboration,
                                  )}
                                  isCollabDocOwner={
                                    collaboration?.enabled
                                      ? collaboration.connection.isOwner
                                      : true
                                  }
                                />
                                <PasteAsMenu editor={editor} />
                                {/* The only instance — the toolbar dropdown,
                                    the bubble menu and a host app's menu all
                                    open it through the store. */}
                                <CustomSpacingDialogHost editor={editor} />
                              </>
                            )}

                            {editor && (
                              <ColumnsMenu
                                editor={editor}
                                appendTo={editorRef}
                              />
                            )}
                          </div>
                          {!editor || isContentLoading
                            ? fadeInTransition(
                                <div
                                  className={`${!isMobile ? 'p-20' : 'px-9 pt-6'}`}
                                >
                                  {isPreviewMode ? (
                                    <PreviewContentLoader />
                                  ) : (
                                    <Skeleton
                                      className={`${isMobile ? 'w-full' : 'w-[400px]'}  h-[32px] rounded-sm mb-4`}
                                    />
                                  )}
                                </div>,
                                'content-transition',
                              )
                            : slideUpTransition(
                                <div>
                                  <EditingProvider
                                    isPreviewMode={isPreviewMode}
                                    isSuggestionMode={
                                      isPreviewMode && viewerMode === 'suggest'
                                    }
                                    isCollaboratorsDoc={
                                      collaboration?.enabled === true &&
                                      !collaboration.connection.isOwner
                                    }
                                  >
                                    {tags && tags.length > 0 && (
                                      <div
                                        ref={tagsContainerRef}
                                        className={cn(
                                          'flex flex-wrap px-4 ddoc-md:px-8 ddoc-lg:px-[80px] mb-8 items-center gap-1 mt-4 ddoc-lg:mt-0',
                                          { 'pt-12': isPreviewMode },
                                        )}
                                        {...(!isFocusMode &&
                                          contentCanvasStyle && {
                                            style: contentCanvasStyle,
                                          })}
                                      >
                                        {visibleTags.map((tag, index) => (
                                          <Tag
                                            key={index}
                                            style={{
                                              backgroundColor: tag?.color,
                                            }}
                                            onRemove={() =>
                                              handleRemoveTag(tag?.name)
                                            }
                                            isRemovable={!isPreviewMode}
                                            className="!h-6 rounded"
                                          >
                                            {tag?.name}
                                          </Tag>
                                        ))}
                                        {hiddenTagsCount > 0 &&
                                          !isHiddenTagsVisible && (
                                            <Button
                                              variant="ghost"
                                              className="!h-6 rounded min-w-fit !px-2 color-bg-secondary text-helper-text-sm"
                                              onClick={() =>
                                                setIsHiddenTagsVisible(true)
                                              }
                                            >
                                              +{hiddenTagsCount}
                                            </Button>
                                          )}

                                        {isHiddenTagsVisible && (
                                          <motion.div
                                            initial={{ opacity: 0, height: 0 }}
                                            animate={{
                                              opacity: 1,
                                              height: 'auto',
                                            }}
                                            exit={{ opacity: 0, height: 0 }}
                                            transition={{ duration: 0.3 }}
                                            className="flex flex-wrap items-center gap-1"
                                          >
                                            {selectedTags
                                              ?.slice(4)
                                              .map((tag, index) => (
                                                <Tag
                                                  key={index + 4}
                                                  style={{
                                                    backgroundColor: tag?.color,
                                                  }}
                                                  onRemove={() =>
                                                    handleRemoveTag(tag?.name)
                                                  }
                                                  isRemovable={!isPreviewMode}
                                                  className="!h-6 rounded"
                                                >
                                                  {tag?.name}
                                                </Tag>
                                              ))}
                                          </motion.div>
                                        )}

                                        {selectedTags &&
                                        selectedTags?.length < 6 ? (
                                          <TagInput
                                            tags={tags || []}
                                            selectedTags={
                                              selectedTags as TagType[]
                                            }
                                            onAddTag={handleAddTag}
                                            isPreviewMode={isPreviewMode}
                                          />
                                        ) : null}
                                      </div>
                                    )}
                                    <DBlockToolbarProvider
                                      editor={editor}
                                      enableFanficTemplate={
                                        enableFanficTemplate
                                      }
                                      runtimeState={
                                        splitAwareDBlockRuntimeState
                                      }
                                      onApplyTabbedTemplate={
                                        handleApplyTabbedTemplate
                                      }
                                      onCopyHeadingLink={onCopyHeadingLink}
                                    >
                                      <div className="grammarly-wrapper">
                                        {(cachedEditorEntries?.length
                                          ? cachedEditorEntries
                                          : editor
                                            ? [
                                                {
                                                  tabId: activeTabId,
                                                  editor,
                                                  isActive: true,
                                                },
                                              ]
                                            : []
                                        ).map((entry) => (
                                          <div
                                            key={entry.tabId}
                                            data-ddoc-editor-panel="true"
                                            data-ddoc-editor-tab-id={
                                              entry.tabId
                                            }
                                            // editor.css scopes heading-chevron reveals on
                                            // [data-ddoc-editor-panel][aria-hidden='true'].
                                            aria-hidden={!entry.isActive}
                                            style={{
                                              position: entry.isActive
                                                ? 'relative'
                                                : 'absolute',
                                              inset: entry.isActive
                                                ? undefined
                                                : 0,
                                              width: '100%',
                                              visibility: entry.isActive
                                                ? 'visible'
                                                : 'hidden',
                                              pointerEvents: entry.isActive
                                                ? undefined
                                                : 'none',
                                              // Inactive tabs stay mounted (for
                                              // instant switching) but are
                                              // collapsed to the wrapper height
                                              // via inset:0. Without clipping,
                                              // their taller content overflows
                                              // this box and inflates the shared
                                              // scroll container's scrollHeight —
                                              // so switching long→short leaves a
                                              // ghost "void" the browser won't
                                              // scroll-clamp away. Clip it.
                                              overflow: entry.isActive
                                                ? undefined
                                                : 'hidden',
                                            }}
                                          >
                                            <EditorContent
                                              editor={entry.editor}
                                              data-ddoc-editor-root="true"
                                              data-ddoc-editor-tab-id={
                                                entry.tabId
                                              }
                                              ref={(node) =>
                                                setActiveEditorContentRef(
                                                  node,
                                                  entry.isActive,
                                                )
                                              }
                                              className={cn(
                                                'w-full h-auto',
                                                isPreviewMode && 'preview-mode',
                                                activeModel !== undefined &&
                                                  isAIAgentEnabled &&
                                                  'has-available-models',
                                                disableInlineComment &&
                                                  'hide-inline-comments',
                                              )}
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    </DBlockToolbarProvider>
                                  </EditingProvider>
                                </div>,
                                'editor-transition',
                              )}
                        </div>
                      </div>
                      {editor && !isFocusMode && (
                        <div
                          className={cn(
                            'comment-floating-slot absolute left-full top-0 ml-[12px]',
                            // Hidden cards keep their box, so clip the column
                            // or it widens the canvas's scroll area.
                            isFloatingCommentHidden
                              ? 'w-0 overflow-hidden'
                              : 'overflow-visible',
                          )}
                        >
                          <CommentFloatingContainer
                            editor={editor}
                            editorWrapperRef={editorWrapperRef}
                            scrollContainerRef={editorScrollContainerRef}
                            tabName={currentTabName}
                            isHidden={isFloatingCommentHidden}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div
                className={cn(
                  'editor-right-rail',
                  !isMobile && 'max-w-[263px] w-full ddoc-xl:shrink-[2]',
                  !isPreviewMode &&
                    !isFocusMode &&
                    isNavbarVisible &&
                    '-mt-[1.5rem] ddoc-md:mt-[0.8rem]',
                  isPreviewMode && 'ddoc-md:mt-[1rem]',
                  { 'ddoc-md:mt-[0.7rem]': !isPreviewMode && !isFocusMode },
                  {
                    '-mt-[1.5rem] ddoc-md:mt-[0.7rem]':
                      !isNavbarVisible && !isPreviewMode,
                  },
                  isFocusMode && 'mt-[48px]',
                  isFocusMode && !showTOC && shouldHideRight && 'hidden',
                )}
              ></div>
            </div>

            {showCommentButton && !isNativeMobile && (
              <Button
                ref={btn_ref}
                onClick={() => {
                  if (!editor) return;
                  handleCommentButtonClick?.(editor);
                }}
                variant="ghost"
                className={cn(
                  'absolute w-12 h-12 color-bg-default rounded-full shadow-xl top-[70px] right-[-23px]',
                )}
              >
                <LucideIcon name="MessageSquareText" size="sm" />
              </Button>
            )}
            <div>
              {editor && isBelow1280px && !isFocusMode && (
                <CommentBubbleCard
                  editor={editor}
                  activeCommentId={activeCommentId}
                  commentDrawerOpen={commentDrawerOpen as boolean}
                  isCollabDocumentPublished={isCollabDocumentPublished}
                  disableInlineComment={disableInlineComment}
                />
              )}
            </div>
          </>
        </AnimatePresence>
      );
    };

    // A doc created on a newer schema must never bind editors in this build;
    // useDdocEditor already blocks editor creation via the schema guard, this
    // branch replaces the editor surface with a refresh prompt.
    if (isSchemaUnsupported) {
      return (
        <div className="w-full h-full color-bg-secondary flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-4 text-center max-w-[24rem]">
            <LucideIcon name="RefreshCw" size="md" />
            <div className="flex flex-col gap-2">
              <p className="text-heading-sm color-text-default">
                Update needed to open this document
              </p>
              <p className="text-body-sm color-text-secondary">
                This document was created with a newer version of the app.
                Refresh the page to update and open it.
              </p>
            </div>
            <Button onClick={() => window.location.reload()}>Refresh</Button>
          </div>
        </div>
      );
    }

    return (
      <EditorProvider
        documentStyling={documentStyling}
        theme={theme ?? 'light'}
        isFocusMode={isFocusMode}
      >
        <div
          ref={rootRef}
          className={cn(
            'ddoc-editor-root h-full w-full flex flex-col overflow-hidden relative',
            !isPresentationMode ? 'color-bg-secondary' : 'color-bg-default',
            isContainerQueryRoot && 'ddoc-editor-cq',
          )}
          data-page-mode={isPagesMode ? 'pages' : undefined}
          style={
            isPagesMode && pageGrid
              ? ({
                  '--ddoc-page-text-h': `${pageGrid.textHeight}px`,
                } as CSSProperties)
              : undefined
          }
        >
          <EditorWidthContext.Provider value={editorWidthStore}>
            <ZoomProvider
              zoomLevel={zoomLevel}
              scale={zoom}
              fitScale={fitScale}
              setZoomLevel={setZoomLevel}
            >
              {/* Author's custom CSS escape hatch. The author writes bare selectors
                (`h1 { … }`, `p { … }`); sanitizeCustomCss scopes every rule to the
                document (`.ProseMirror { … }`) AND strips injection vectors —
                breakout via `}`, url()/@import exfiltration, position:fixed
                overlays, expression()/behavior. Custom CSS reaches viewers of a
                published doc, so it is treated as untrusted input, not a trusted
                stylesheet. Applies live while editing, in preview, and published. */}
              {safeCustomCss ? (
                <style dangerouslySetInnerHTML={{ __html: safeCustomCss }} />
              ) : null}
              <CommentStoreProvider
                isInlineCommentAvailable={
                  !isCollabEnabled &&
                  !disableInlineComment &&
                  isCollabDocumentPublished
                }
                editor={editor ?? null}
                ydoc={ydoc}
                isFocusMode={isFocusMode}
                username={username as string}
                commentDisplayName={commentDisplayName}
                setUsername={setUsername}
                activeCommentId={activeCommentId}
                setActiveCommentId={setActiveCommentId}
                activeTabId={activeTabId}
                focusCommentWithActiveId={focusCommentWithActiveId}
                initialComments={initialComments}
                setInitialComments={setInitialComments}
                onNewComment={onNewComment}
                onEditComment={onEditComment}
                onEditReply={onEditReply}
                onCommentReply={onCommentReply}
                onResolveComment={onResolveComment}
                onUnresolveComment={onUnresolveComment}
                onDeleteComment={onDeleteComment}
                onDeleteReply={onDeleteReply}
                ensResolutionUrl={ensResolutionUrl as string}
                isConnected={isConnected}
                connectViaWallet={connectViaWallet}
                isLoading={isLoading}
                connectViaUsername={connectViaUsername}
                isDDocOwner={isDDocOwner}
                onInlineComment={onInlineComment}
                onComment={onComment}
                setCommentDrawerOpen={setCommentDrawerOpen}
                commentAnchorsRef={commentAnchorsRef}
                draftAnchorsRef={draftAnchorsRef}
                storeApiRef={storeApiRef}
                initialCommentAnchors={initialCommentAnchors}
              >
                <EditorNavbar
                  editor={editor ?? null}
                  renderNavbar={renderNavbar}
                  container={navbarContainer}
                  // A portalled navbar sits in the host's layout, so focus mode
                  // and the collapse toggle leave it to the host's callbacks.
                  isHidden={
                    isPresentationMode ||
                    (!navbarContainer && (isFocusMode || !isNavbarVisible))
                  }
                />
                {!isSplitViewActive && editorToolbar}
                {mobileToolbar}
                {/* Pinned to the root's corner, outside the scroller. */}
                {isFocusMode && (
                  <FullScreenToolbar
                    dropdownOpen={dropdownOpen}
                    setDropdownOpen={setDropdownOpen}
                    showTOC={showTOC}
                    setShowTOC={setShowTOC}
                    toggleFocusMode={toggleFocusMode}
                  />
                )}
                <div
                  id="editor-canvas"
                  ref={setCanvasNode}
                  data-editor-scroll-container={
                    isSplitViewActive ? undefined : 'true'
                  }
                  onMouseDown={handleFocusModeMouseDown}
                  className={cn(
                    // 0px, not 0%: a % basis is content-sized in an auto-height
                    // parent, and the canvas would then grow without bound.
                    'flex-[1_1_0px] min-h-0 w-full flex flex-col relative',
                    // Split View: the right-pane wrapper owns the scroll.
                    isSplitViewActive ? 'overflow-hidden' : 'overflow-auto',
                    !isPresentationMode
                      ? 'color-bg-secondary'
                      : 'color-bg-default',
                    editorCanvasClassNames,
                  )}
                  style={!isFocusMode ? getBackgroundStyle() : undefined}
                >
                  <div
                    className={cn(
                      'ddoc-drawer-anchor',
                      isPresentationMode && 'ddoc-drawer-anchor--presenting',
                    )}
                  >
                    <SearchReplace editor={editor} viewerMode={viewerMode} />
                    <div className="ddoc-drawer-clip">
                      {editor && (
                        <CommentDrawer
                          isOpen={commentDrawerOpen}
                          onClose={() => setCommentDrawerOpen(false)}
                          isNavbarVisible={isNavbarVisible}
                          isPresentationMode={isPresentationMode}
                          activeCommentId={activeCommentId}
                          activeTabId={activeTabId}
                          onTabChange={setActiveTabId}
                          isPreviewMode={isPreviewMode}
                          tabs={tabs}
                          mobileContainer={mobileCommentSlot}
                        />
                      )}
                    </div>
                  </div>
                  {/*
                  Split View keeps the REAL editor mounted in place — it is never
                  moved into a second <EditorContent>, which would orphan every
                  React node view (tables, images, embeds). `display: contents`
                  makes these wrappers invisible in normal mode (renderComp lays
                  out exactly as before) and turns them into the 2-pane split
                  layout when active, without changing renderComp's tree position.
                */}
                  <div
                    ref={splitContainerRef}
                    className={cn(
                      isSplitViewActive
                        ? 'flex w-full flex-1 min-h-0 p-4 color-bg-secondary overflow-hidden'
                        : 'contents',
                    )}
                  >
                    {editor && isSplitViewActive && (
                      <SplitViewMarkdownPane
                        markdown={splitViewMarkdown}
                        onMarkdownChange={onSplitViewMarkdownChange}
                        ipfsImageUploadFn={ipfsImageUploadFn}
                        onError={onError}
                        customCSS={documentStyling?.customCSS}
                        style={{ flexGrow: splitRatio }}
                      />
                    )}

                    {/* Draggable divider to resize the two panes. */}
                    {editor && isSplitViewActive && (
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-valuenow={Math.round(splitRatio * 100)}
                        aria-valuemin={20}
                        aria-valuemax={80}
                        onMouseDown={handleSplitterDown}
                        className="group flex w-2 shrink-0 cursor-col-resize items-center justify-center"
                      >
                        <div className="h-10 w-[3px] rounded-full color-bg-default-hover transition-colors group-hover:color-bg-brand" />
                      </div>
                    )}

                    {/* RIGHT pane (split) / passthrough (normal) — the real editor. */}
                    <div
                      style={
                        isSplitViewActive
                          ? { flexGrow: 1 - splitRatio }
                          : undefined
                      }
                      className={cn(
                        isSplitViewActive
                          ? 'flex-1 min-w-0 h-full flex flex-col color-bg-default rounded border color-border-default overflow-hidden relative'
                          : 'contents',
                      )}
                    >
                      {editor && isSplitViewActive && (
                        <SplitViewRightHeader
                          editor={editor}
                          onExitSplitView={() => setIsSplitView?.(false)}
                          showTabsPanel={showSplitTabsPanel}
                          onToggleTabsPanel={() =>
                            setShowSplitTabsPanel((open) => !open)
                          }
                        />
                      )}

                      <div
                        className={cn(
                          isSplitViewActive
                            ? 'flex-1 min-h-0 relative overflow-hidden'
                            : 'contents',
                        )}
                      >
                        <div
                          ref={splitViewScrollRef}
                          {...(isSplitViewActive
                            ? { 'data-split-view-preview': 'true' }
                            : {})}
                          className={cn(
                            isSplitViewActive
                              ? 'absolute inset-0 overflow-y-auto overflow-x-hidden'
                              : 'contents',
                          )}
                        >
                          {renderComp()}
                        </div>

                        {/* Document-tabs overlay (existing DocumentOutline). */}
                        {editor && isSplitViewActive && showSplitTabsPanel && (
                          <div className="absolute top-0 left-0 h-full w-[263px] z-20 color-bg-default border-r color-border-default shadow-elevation-3 overflow-y-auto">
                            <DocumentOutline
                              editor={editor}
                              hasToC={true}
                              items={tocItems}
                              setItems={setTocItems}
                              showTOC={showTOC}
                              setShowTOC={setShowTOC}
                              isPreviewMode={false}
                              orientation={documentStyling?.orientation}
                              tabs={tabs}
                              setTabs={setTabs}
                              activeTabId={activeTabId}
                              setActiveTabId={setActiveTabId}
                              createTab={createTab}
                              createSubtab={createSubtab}
                              renameTab={renameTab}
                              duplicateTab={duplicateTab}
                              orderTab={orderTab}
                              reparentTab={
                                isPreviewMode ? undefined : reparentTab
                              }
                              deleteTab={deleteTab}
                              ydoc={ydoc}
                              tabCommentCounts={tabCommentCounts}
                              tabConfig={tabConfig}
                              isConnected={isConnected}
                              isFocusMode={isFocusMode}
                              layout="contained"
                              tabPanelSlot={tabPanelSlot}
                              ddocId={ddocId}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <div
                  ref={setTabPanelSlot}
                  className="ddoc-tab-panel-slot relative shrink-0 w-full z-[9]"
                  style={{
                    height:
                      isBelow1150px && shouldRenderDocumentOutline ? 50 : 0,
                  }}
                />
                {/* Same layer as the drawer anchor, but outside the scrolling canvas. */}
                <div
                  ref={setMobileCommentSlot}
                  className={cn(
                    'ddoc-mobile-comment-slot relative shrink-0',
                    isPresentationMode ? 'z-[60]' : 'z-40',
                  )}
                />
              </CommentStoreProvider>
            </ZoomProvider>
          </EditorWidthContext.Provider>
        </div>
      </EditorProvider>
    );
  },
);

export default DdocEditor;
