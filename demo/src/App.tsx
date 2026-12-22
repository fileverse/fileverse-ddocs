import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import DdocEditor from '../../package/ddoc-editor';
import { Editor, JSONContent } from '@tiptap/react';
import { SecondLevelNav } from './components/second-level-nav/second-level-nav';
import { demoMenuTree } from './components/second-level-nav/menu-tree';
import { deriveCapabilities } from './components/second-level-nav/capabilities';
import {
  getActiveTabIdFromNodes,
  getTabListFromNodes,
  getTabsYdocNodes,
} from '../../package/components/tabs/utils/tab-utils';
import { createDemoAppActions } from './components/second-level-nav/demo-app-actions';
import type { ActionRegistry } from './components/second-level-nav/action-registry';
import type { DocumentCapabilities } from './components/second-level-nav/capabilities';
import { useTabCount } from '../../package/hooks/use-tab-count';
import { WordCountModal } from './components/WordCountModal';
import { DemoFooter } from './components/DemoFooter';
import { demoFonts } from './demo-fonts';
import { fixtureStyling } from './pages/fixture-url';
import {
  Button,
  Tag,
  IconButton,
  LucideIcon,
  toast,
  Toaster,
  TagType,
  DynamicDropdown,
  ThemeToggle,
} from '@fileverse/ui';
import { useMediaQuery } from 'usehooks-ts';
import { IComment } from '../../package/extensions/comment';
import { fromUint8Array } from 'js-base64';
import { crypto as cryptoUtils } from './crypto';
import { collabStore } from './storage/collab-store';
import { docStore } from './storage/doc-store';
import {
  readDdocContent,
  repairDdocContent,
} from '../../package/persistence';
import { DocumentStylingPanel } from './DocumentStylingPanel';
import { PAGES_FIXTURES } from './fixtures/pages';
import { PagesPanel } from './pages/PagesPanel';
import { installPagesDebug, waitForLayout } from './pages/pages-debug';
import {
  DocumentStyling,
  PageSetup,
  CollaborationProps,
  CollabState,
  SerializedCommentAnchor,
  CommentMutationMeta,
  DocxImportCallback,
} from '../../package/types';
import {
  getKeyFromURLParams,
  generateDocId,
  getDocIdFromURL,
  getTabIdFromURL,
  setURLParams,
  buildDocTabURL,
} from './utils';
import { DevBar } from './components/DevBar';
import { DocSwitcher } from './components/DocSwitcher';

// renderNavbar is not a component, so the tab count hook is read here.
const DemoMenuBar = ({
  liveEditor,
  caps,
  buildAppActions,
}: {
  liveEditor: Editor | null;
  caps: DocumentCapabilities;
  buildAppActions: (tabCount: number) => ActionRegistry;
}) => (
  <SecondLevelNav
    tree={demoMenuTree}
    liveEditor={liveEditor}
    caps={caps}
    appActions={buildAppActions(useTabCount(liveEditor))}
  />
);

function App() {
  // --- Document identity ---
  const [docId] = useState<string>(() => {
    const urlDocId = getDocIdFromURL();
    if (urlDocId) {
      const list = docStore.getDocList();
      if (!list.find((d) => d.id === urlDocId)) {
        docStore.addDoc({
          id: urlDocId,
          title: 'Untitled',
          createdAt: Date.now(),
          lastModifiedAt: Date.now(),
        });
      }
      docStore.setCurrentDocId(urlDocId);
      return urlDocId;
    }

    const storedDocId = docStore.getCurrentDocId();
    if (storedDocId) {
      setURLParams({ doc: storedDocId });
      return storedDocId;
    }

    const newId = generateDocId();
    docStore.addDoc({
      id: newId,
      title: 'Untitled',
      createdAt: Date.now(),
      lastModifiedAt: Date.now(),
    });
    docStore.setCurrentDocId(newId);
    setURLParams({ doc: newId });
    return newId;
  });

  const urlTabId = getTabIdFromURL();

  const isOwnerEdSecretSet = import.meta.env.VITE_OWNER_ED_SECRET;
  // --- Persistence ---
  // Use undefined (not null) when no saved content — null has special meaning
  // in use-tab-editor.tsx (it signals "content explicitly not ready yet")
  const [initialContent] = useState<string | undefined>(
    () => docStore.getContent(docId) || undefined,
  );
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleContentChange = useCallback(
    (
      updatedDocContent: string | JSONContent,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _updateChunk: string,
    ) => {
      if (typeof updatedDocContent === 'string') {
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
        }
        saveTimeoutRef.current = setTimeout(() => {
          docStore.setContent(docId, updatedDocContent);
          setLastSavedAt(Date.now());
        }, 100);
      }
    },
    [docId],
  );

  // --- Where the doc is kept ---
  // By default the demo works like ddocs.new: the doc lives only in the
  // package's y-indexeddb store. It reads the store before mounting the
  // editor (the editor waits while initialContent is null) and passes what
  // the store holds as initialContent, with isNewDocument false so the editor
  // does not take it for a new doc. It saves nothing itself (onLocalChange,
  // no onChange) and shows store errors.
  // The stored body must be passed: left to load the store by itself, the
  // editor builds before the store loads, cannot see the doc's schema marker,
  // and binding a schema-2 doc with the schema-1 editor deletes its text from
  // the store. A store that cannot be read keeps the editor waiting.
  // `?localCopy=1` keeps the older host behaviour instead: a localStorage copy
  // saved through onChange and passed back as initialContent.
  const storeOnly = useMemo(
    () => new URLSearchParams(window.location.search).get('localCopy') !== '1',
    [],
  );
  const [storeCheck, setStoreCheck] = useState<
    | { status: 'pending' | 'new' | 'unreadable' }
    | { status: 'existing'; content: string }
  >({ status: 'pending' });
  useEffect(() => {
    if (!storeOnly) return;
    let cancelled = false;
    setStoreCheck({ status: 'pending' });
    void (async () => {
      let stored = await readDdocContent(docId);
      if (stored.status === 'corrupt') {
        await repairDdocContent(docId);
        stored = await readDdocContent(docId);
      }
      if (cancelled) return;
      if (stored.status === 'available' && stored.encodedState) {
        setStoreCheck({ status: 'existing', content: stored.encodedState });
      } else if (stored.status === 'missing' || stored.status === 'empty') {
        setStoreCheck({ status: 'new' });
      } else {
        console.error('[demo] could not read the store:', stored.status);
        toast({
          title: "Couldn't read this doc's store",
          description: `Status: ${stored.status}. Reload to try again.`,
          variant: 'error',
          iconType: 'icon',
        });
        setStoreCheck({ status: 'unreadable' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeOnly, docId]);
  const handleLocalChange = useCallback(() => {
    setLastSavedAt(Date.now());
  }, []);
  const handleIndexedDbError = useCallback((error: Error) => {
    console.error('[demo] local save problem:', error);
    toast({
      title: 'Local save problem',
      description: error.message,
      variant: 'error',
      iconType: 'icon',
    });
  }, []);

  // --- Tab deep linking ---
  const handleCopyTabLink = useCallback(
    (tabId: string) => {
      const url = buildDocTabURL(docId, tabId);
      navigator.clipboard.writeText(url).then(() => {
        toast({
          title: 'Tab link copied to clipboard',
          variant: 'success',
          toastType: 'mini',
          iconType: 'icon',
        });
      });
    },
    [docId],
  );

  const tabConfig = useMemo(
    () => ({
      defaultTabId: urlTabId,
      onCopyTabLink: handleCopyTabLink,
      enableSubtabs: true,
    }),
    [urlTabId, handleCopyTabLink],
  );

  // --- Dev bar state ---
  const [activeTabInfo, setActiveTabInfo] = useState({
    activeTabId: 'default',
    tabCount: 0,
  });

  const [collabEnabled, setCollabEnabled] = useState(false);
  const [collabStatus, setCollabStatus] = useState<string>('off');
  const [username, setUsername] = useState('username');
  const isMobile = useMediaQuery('(max-width: 768px)');
  const isMediaMax1280px = useMediaQuery('(max-width: 1280px)');
  const [selectedTags, setSelectedTags] = useState<TagType[]>([]);
  const [isCommentSectionOpen, setIsCommentSectionOpen] = useState(false);
  const [isPresentationMode, setIsPresentationMode] = useState(false);
  const [isSplitView, setIsSplitView] = useState(false);
  const [showTOC, setShowTOC] = useState<boolean>(true);
  const [collaborationId, setCollaborationId] = useState<string>('');
  const [collabRoomKey, setCollabRoomKey] = useState<string>('');

  const [characterCount, setCharacterCount] = useState(0);
  const [wordCount, setWordCount] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [wordCountModalOpen, setWordCountModalOpen] = useState(false);

  // --- Title with persistence ---
  const [title, setTitle] = useState(() => {
    const list = docStore.getDocList();
    const doc = list.find((d) => d.id === docId);
    return doc?.title || 'Untitled';
  });

  const handleTitleChange = useCallback(
    (newTitle: string) => {
      setTitle(newTitle);
      docStore.updateDocTitle(docId, newTitle);
    },
    [docId],
  );

  // Document styling state - starts undefined to allow dark mode to work.
  // ?pagesFixture=<id>&paper=a4|letter&orientation=landscape opens a Pages M0
  // fixture (docs/PAGES_MODE.md §6); &mode=pageless opens it in Pageless.
  // &canvasBackground=, &customCSS= and &fontFamily= set those styling
  // fields too.
  const [documentStyling, setDocumentStyling] = useState<
    DocumentStyling | undefined
  >(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get('pagesFixture')) return undefined;
    return {
      ...fixtureStyling(params),
      canvasBackground: params.get('canvasBackground') ?? undefined,
      customCSS: params.get('customCSS') ?? undefined,
      fontFamily: params.get('fontFamily') ?? undefined,
    };
  });
  const [showStylingControls, setShowStylingControls] = useState(false);
  // null toggles. Keeps the paper size the document already has.
  const setPageMode = useCallback((mode: PageSetup['mode'] | null) => {
    setDocumentStyling((prev) => {
      const current = prev?.pageSetup?.mode ?? 'pageless';
      return {
        ...(prev ?? {}),
        pageSetup: {
          paper: prev?.pageSetup?.paper ?? 'a4',
          mode: mode ?? (current === 'pages' ? 'pageless' : 'pages'),
        },
      };
    });
  }, []);

  const [inlineCommentData, setInlineCommentData] = useState({
    inlineCommentText: '',
    highlightedTextContent: '',
    handleClick: false,
  });

  const [zoomLevel, setZoomLevel] = useState<string>('1');
  const [isNavbarVisible, setIsNavbarVisible] = useState(true);
  const [navbarHost, setNavbarHost] = useState<HTMLElement | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  // Controlled focus mode (D6) — the second-level nav's View menu drives it.
  const [isFocusMode, setIsFocusMode] = useState(false);
  const isOnline = useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => navigator.onLine,
  );
  const [disableInlineComment, setDisableInlineComment] = useState(false);
  const [isDDocOwner, setIsDDocOwner] = useState(true);
  const [viewerMode, setViewerMode] = useState<
    'suggest' | 'view-only' | undefined
  >(undefined);

  // Single mode picker for the demo navbar — cycles
  // Owner → Viewer/Suggest → Viewer/View-only → Owner.
  const cycleMode = () => {
    if (isDDocOwner) {
      setIsDDocOwner(false);
      setIsPreviewMode(true);
      setViewerMode('suggest');
    } else if (viewerMode === 'suggest') {
      setViewerMode('view-only');
    } else {
      setIsDDocOwner(true);
      setIsPreviewMode(false);
      setViewerMode(undefined);
    }
  };
  const modeIcon = isDDocOwner
    ? 'Crown'
    : viewerMode === 'suggest'
      ? 'PenLine'
      : 'Eye';
  const modeLabel = isDDocOwner
    ? 'Owner'
    : viewerMode === 'suggest'
      ? 'Suggest'
      : 'View-only';
  const nextModeLabel = isDDocOwner
    ? 'Suggest'
    : viewerMode === 'suggest'
      ? 'View-only'
      : 'Owner';
  const [initialCommentAnchors, setInitialCommentAnchors] = useState<
    SerializedCommentAnchor[]
  >([]);

  const searchParams = new URLSearchParams(window.location.search);
  const paramCollaborationId = searchParams.get('collaborationId');
  const paramKey = getKeyFromURLParams(searchParams);
  const [collabIsOwner, setCollabIsOwner] = useState(false);
  const [collabExtras, setCollabExtras] = useState<{
    ownerEdSecret?: string;
    contractAddress?: string;
    ownerAddress?: string;
    isEns?: boolean;
  }>({});

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editorRef = useRef<any>(null);

  // Dev affordance: expose the editor handle for automated smoke tests.
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__ddoc = editorRef;
  }, []);

  const documentStylingRef = useRef(documentStyling);
  documentStylingRef.current = documentStyling;
  const pagesDeps = useMemo(
    () => ({
      getEditor: () => editorRef.current?.getEditor(),
      getStyling: () => documentStylingRef.current,
      setZoomLevel: (zoom: string) => setZoomLevel(zoom),
      getYdoc: () => editorRef.current?.getYdoc(),
    }),
    [],
  );
  // Pages M0: window.__ddocPages, and the ?pagesFixture= loader.
  useEffect(() => {
    const api = installPagesDebug(pagesDeps);
    const fixture = PAGES_FIXTURES.find(
      (f) =>
        f.id === new URLSearchParams(window.location.search).get('pagesFixture'),
    );
    if (!fixture) return;
    let cancelled = false;
    const load = async () => {
      let editor = pagesDeps.getEditor();
      while (!cancelled && (!editor || editor.isDestroyed)) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        editor = pagesDeps.getEditor();
      }
      // A v2 doc is stamped once content resolves; content set before that
      // blocks the stamp and leaves the doc v1.
      const wantsV2 =
        new URLSearchParams(window.location.search).get('v1') !== '1';
      const deadline = Date.now() + 10000;
      while (
        wantsV2 &&
        !cancelled &&
        Date.now() < deadline &&
        editorRef.current?.getYdoc()?.getMap('ddocMeta').get('schemaVersion') ==
          null
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      editor = pagesDeps.getEditor();
      if (cancelled || !editor) return;
      editor.commands.setContent(fixture.html);
      await waitForLayout(editor.view.dom);
      if (!cancelled) api.ready = true;
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [pagesDeps]);

  // Poll tab state from Y.Doc for DevBar
  useEffect(() => {
    const interval = setInterval(() => {
      if (!editorRef.current) return;
      try {
        const ydoc = editorRef.current.getYdoc();
        if (!ydoc) return;
        const nodes = getTabsYdocNodes(ydoc);
        const next = {
          activeTabId: getActiveTabIdFromNodes(nodes) || 'default',
          tabCount: getTabListFromNodes(nodes).length,
        };
        setActiveTabInfo((prev) =>
          prev.activeTabId === next.activeTabId &&
          prev.tabCount === next.tabCount
            ? prev
            : next,
        );
      } catch {
        // Editor not ready yet
      }
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (paramCollaborationId && paramKey) {
      const name = prompt('Whats your username');
      if (!name) return;

      setCollabRoomKey(paramKey);
      setCollaborationId(paramCollaborationId);
      setUsername(name);
      setCollabIsOwner(false);
      setCollabEnabled(true);
    }
  }, [paramCollaborationId, paramKey]);
  //To handle comments from consumer side

  const [commentDrawerOpen, setCommentDrawerOpen] = useState(false);
  const [initialComments, setInitialComment] = useState<IComment[]>([]);

  const handleReplyOnComment = (id: string, reply: IComment) => {
    setInitialComment((prev) =>
      prev.map((comment) => {
        if (comment.id === id) {
          return {
            ...comment,
            replies: [
              ...(comment.replies || []),
              { ...reply, commentIndex: comment.replies?.length },
            ],
          };
        }
        return comment; // Ensure you return the unchanged comment
      }),
    );
  };
  const handleNewComment = (comment: IComment, meta?: CommentMutationMeta) => {
    setInitialComment((prev) => [
      ...prev,
      { ...comment, commentIndex: prev.length, version: '2' },
    ]);

    // Register the serialized anchor for every new comment that came in with
    // anchor positions (both regular comments and suggestions). The package's
    // initialCommentAnchors useEffect resets `commentAnchorsRef.current` to
    // whatever this prop holds whenever it changes — if a regular comment
    // isn't included here, a subsequent suggestion submit (which DOES
    // re-set this state) wipes the regular comment's anchor and its
    // decoration disappears.
    if (comment.id && meta?.anchorFrom && meta?.anchorTo) {
      const anchor: SerializedCommentAnchor = {
        id: comment.id,
        anchorFrom: meta.anchorFrom,
        anchorTo: meta.anchorTo,
        resolved: false,
        deleted: false,
        ...(comment.isSuggestion && {
          isSuggestion: true,
          suggestionType: meta.suggestionType,
          originalContent: meta.originalContent,
          suggestedContent: meta.suggestedContent,
        }),
      };
      setInitialCommentAnchors((prev) => [...prev, anchor]);
    }
  };
  const handleDocxImport: DocxImportCallback = (comments) => {
    for (const comment of comments ?? []) {
      const { author, anchorFrom, anchorTo, replies, ...data } = comment;
      handleNewComment(
        {
          ...data,
          id: generateDocId(),
          username,
          displayName: author,
          isImported: true,
          replies: replies?.map(({ author: displayName, content }) => ({
            id: generateDocId(),
            username,
            displayName,
            isImported: true,
            content,
            createdAt: new Date(),
          })),
          createdAt: new Date(),
        },
        { type: 'create', anchorFrom, anchorTo },
      );
    }
  };
  const handleResolveComment = (commentId: string) => {
    setInitialComment(
      initialComments.map((comment) =>
        comment.id === commentId ? { ...comment, resolved: true } : comment,
      ),
    );
  };

  const handleUnresolveComment = (commentId: string) => {
    setInitialComment(
      initialComments.map((comment) =>
        comment.id === commentId ? { ...comment, resolved: false } : comment,
      ),
    );
  };
  const handleDeleteComment = (commentId: string) => {
    setInitialComment(
      initialComments.map((comment) => {
        if (comment.id === commentId) {
          return {
            ...comment,
            deleted: true,
          };
        } else {
          return { ...comment };
        }
      }),
    );
  };

  //To handle comments from consumer side

  const [isConnected, setIsConnected] = useState(true);

  useEffect(() => {
    const stored = collabStore.getCollabConf();
    if (stored) {
      setCollabRoomKey(stored.roomKey);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setCollaborationId(stored.roomId || (stored as any).collaborationId);
      setUsername(stored.username);
      setCollabIsOwner(stored.isOwner);
      setCollabExtras({
        ownerEdSecret: stored.ownerEdSecret,
        contractAddress: stored.contractAddress,
        ownerAddress: stored.ownerAddress,
        isEns: stored.isEns,
      });
      setCollabEnabled(true);
    }
  }, []);

  const onToggleCollaboration = async () => {
    const name = prompt('Whats your username');
    if (!name) return;
    const { privateKey } = cryptoUtils.generateKeyPair();

    const newCollabId = crypto.randomUUID();
    const privateKeyBase64 = fromUint8Array(privateKey, true);

    const extras = {
      ownerEdSecret: import.meta.env.VITE_OWNER_ED_SECRET,
      contractAddress: import.meta.env.VITE_COLLAB_CONTRACT_ADDRESS,
      ownerAddress: import.meta.env.VITE_COLLAB_OWNER_ADDRESS,
      isEns: true as const,
    };

    collabStore.setCollabConf({
      roomKey: privateKeyBase64,
      roomId: newCollabId,
      wsUrl: import.meta.env.VITE_COLLAB_WS_URL,
      isOwner: true,
      username: name,
      ...extras,
    });

    setCollabRoomKey(privateKeyBase64);
    setCollaborationId(newCollabId);
    setUsername(name);
    setCollabIsOwner(true);
    setCollabExtras(extras);
    setCollabEnabled(true);

    console.log(
      `${window.location.origin}?collaborationId=${newCollabId}#key=${privateKeyBase64}`,
    );

    await navigator.clipboard.writeText(
      `${window.location.origin}?collaborationId=${newCollabId}#key=${privateKeyBase64}`,
    );

    toast({
      title: 'Collaboration link copied to clipboard',
      variant: 'success',
      toastType: 'mini',
      iconType: 'icon',
    });
  };

  // --- Second-level nav wiring (capability engine, consumer-mirror) ---
  // isCommentUsable: demo has no publish/IPFS-availability concept (unlike
  // the consumer's comments.available/isDocumentPublished), so this derives
  // from the closest equivalents already tracked here: `isOnline` (network,
  // consumer's comments.available proxy) and `!collabEnabled` (RTC gate,
  // consumer's !enableCollaboration). No unpublished-doc gate to mirror.
  const caps = deriveCapabilities({
    isPreviewMode,
    isCollaboratorMode: collabEnabled && !collabIsOwner,
    isDDocOwner,
    isAuthenticated: isConnected,
    isOnline,
    hasSelection: false, // refined inside SecondLevelNav from the registry
    permissionAllowsComment: !disableInlineComment,
    isRtcEnabled: collabEnabled,
    isCommentUsable: isOnline && !collabEnabled,
  });

  const renderNavbar = ({
    editor,
    liveEditor,
  }: {
    editor: JSONContent;
    liveEditor: Editor | null;
  }): JSX.Element => {
    const publishDoc = () => console.log(editor, title);
    const buildAppActions = (tabCount: number) =>
      createDemoAppActions({
        liveEditor,
        printCurrentTab: () => editorRef.current?.printCurrentTab(),
        printAllTabs: () => editorRef.current?.printAllTabs(),
        tabCount,
        exportModal: (format?: string) =>
          editorRef.current?.exportCurrentTabOrOpenExportModal(format),
        exportMarkdown: () =>
          editorRef.current?.exportContentAsMarkDown(title || 'Untitled'),
        onDocxImport: handleDocxImport,
        onError: (msg) =>
          toast({
            title: 'Error',
            description: msg,
            variant: 'error',
            iconType: 'icon',
          }),
        isFocusMode,
        setIsFocusMode,
        showTOC,
        setShowTOC,
        openCommentsDrawer: () => setCommentDrawerOpen(true),
        canvasCommentsHidden: disableInlineComment,
        toggleCanvasComments: () => setDisableInlineComment((v) => !v),
        isSplitView,
        toggleSplitView: () => setIsSplitView((v: boolean) => !v),
        createTab: () => editorRef.current?.createTab?.(),
        toggleStyling: () => setShowStylingControls((v) => !v),
        zoomLevel,
        setZoomLevel,
        documentStyling,
        setDocumentStyling,
        setPageMode,
        startPresentation: () => setIsPresentationMode(true),
        openWordCountModal: () => setWordCountModalOpen(true),
      });

    return (
      <nav className="color-bg-default p-2 flex gap-10 items-center justify-between w-full shrink-0 border-b color-border-default z-[45]">
        {/* Split view's markdown pane is the sole input surface — the doc
            menus must not be reachable while it is active. */}
        {!isSplitView && (
          <DemoMenuBar
            liveEditor={liveEditor}
            caps={caps}
            buildAppActions={buildAppActions}
          />
        )}
        <div className="flex gap-2 items-center">
          <DocSwitcher currentDocId={docId} currentTitle={title} />
          <div className="relative truncate inline-block xl:!max-w-[300px] !max-w-[108px] color-bg-default text-[14px] font-medium leading-[20px]">
            <span className="invisible whitespace-pre">
              {title || 'Untitled'}
            </span>
            <input
              className="focus:outline-none truncate color-bg-default absolute top-0 left-0 right-0 bottom-0 select-text"
              type="text"
              placeholder="Untitled"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
            />
          </div>
          <Tag
            icon="CircleCheck"
            variant="transparent"
            className="h-6 rounded border color-border-default color-text-secondary text-[12px] font-normal hidden xl:flex"
            style={{ backgroundColor: 'hsl(var(--color-bg-secondary))' }}
          >
            {lastSavedAt ? 'Saved' : 'Not saved yet'}
          </Tag>
          <div className="w-6 h-6 rounded color-bg-secondary flex justify-center items-center border color-border-default xl:hidden">
            <LucideIcon
              name="BadgeCheck"
              size="sm"
              className="color-text-secondary"
            />
          </div>
        </div>
        <div className="flex gap-2">
          <ThemeToggle />

          {isMediaMax1280px ? (
            <DynamicDropdown
              key="navbar-more-actions"
              align="center"
              sideOffset={10}
              anchorTrigger={
                <IconButton
                  icon={'EllipsisVertical'}
                  variant="ghost"
                  size="md"
                />
              }
              content={
                <div className="flex flex-col gap-1 p-2 w-fit shadow-elevation-3 ">
                  <Button
                    variant={'ghost'}
                    onClick={() => setShowTOC(true)}
                    className="flex justify-start gap-2"
                  >
                    <LucideIcon name="List" size="sm" />
                    Document Outline
                  </Button>
                  <Button
                    variant={'ghost'}
                    onClick={cycleMode}
                    className="flex justify-start gap-2"
                  >
                    <LucideIcon name={modeIcon} size="sm" />
                    {modeLabel}
                  </Button>
                  <Button
                    variant={'ghost'}
                    onClick={() => setDisableInlineComment((v) => !v)}
                    className="flex justify-start gap-2"
                  >
                    <LucideIcon
                      name={disableInlineComment ? 'EyeOff' : 'Eye'}
                      size="sm"
                    />
                    {disableInlineComment
                      ? 'Show inline comments'
                      : 'Hide inline comments'}
                  </Button>
                  <Button
                    variant={'ghost'}
                    onClick={() => {}}
                    className="flex justify-start gap-2"
                  >
                    <LucideIcon name="Share2" size="sm" />
                    Share
                  </Button>
                  <Button
                    variant={'ghost'}
                    onClick={() => setShowStylingControls(!showStylingControls)}
                    className="flex justify-start gap-2"
                  >
                    <LucideIcon name="Palette" size="sm" />
                    Styling
                  </Button>
                </div>
              }
            />
          ) : (
            <>
              <IconButton
                variant={'ghost'}
                icon={modeIcon}
                size="md"
                title={`${modeLabel} mode — click to switch to ${nextModeLabel}`}
                onClick={cycleMode}
              />
              <IconButton
                variant={'ghost'}
                icon="Share2"
                className="flex xl:hidden"
                size="md"
              />
              <IconButton
                variant={'ghost'}
                icon="Palette"
                size="md"
                onClick={() => setShowStylingControls(!showStylingControls)}
              />
            </>
          )}
          <IconButton
            variant={'ghost'}
            icon="MessageSquareText"
            size="md"
            onClick={() => setCommentDrawerOpen((prev) => !prev)}
          />
          {!collabEnabled ? (
            <IconButton
              variant={'ghost'}
              disabled={!isOwnerEdSecretSet}
              icon="Users"
              size="md"
              onClick={onToggleCollaboration}
            />
          ) : (
            <DynamicDropdown
              key="navbar-more-actions"
              align="center"
              sideOffset={10}
              anchorTrigger={
                <IconButton icon={'Users'} variant="ghost" size="md" />
              }
              content={
                <div className="flex flex-col gap-1 p-2 w-fit shadow-elevation-3 ">
                  {collabIsOwner ? (
                    <Button
                      variant={'ghost'}
                      onClick={() => {
                        editorRef.current?.terminateSession();
                        setCollabEnabled(false);
                        setCollaborationId('');
                        setCollabRoomKey('');
                        setUsername('');
                        setCollabIsOwner(false);
                        setCollabExtras({});
                        setCollabStatus('off');
                        collabStore.clearCollabConf();
                      }}
                    >
                      Stop Collaboration
                    </Button>
                  ) : null}
                  <Button
                    onClick={() => {
                      const base_name = 'sussy_baka';
                      const random_number = Math.floor(Math.random() * 1000000);
                      const new_name = `${base_name}_${random_number}`;
                      editorRef.current?.updateCollaboratorName(new_name);
                    }}
                    variant={'ghost'}
                  >
                    Update Collaborator Name
                  </Button>
                </div>
              }
            />
          )}

          <Button
            onClick={publishDoc}
            toggleLeftIcon={true}
            leftIcon="Share2"
            variant={'ghost'}
            className="!min-w-[90px] !px-0 hidden xl:flex"
          >
            Share
          </Button>
          <div className="flex gap-2 px-2 justify-center items-center">
            <LucideIcon name="Farcaster" />
            <div className="flex-col hidden xl:flex">
              <p className="text-heading-xsm">@[username]</p>
              <p className="text-helper-text-sm">Farcaster</p>
            </div>
          </div>
        </div>
      </nav>
    );
  };

  const handleConnectViaUsername = async (username: string) => {
    setUsername(username);
    setIsConnected(true);
  };

  const onCollaboratorChange = (collaborators: unknown[] | undefined) => {
    console.log('onCollaboratorChange', collaborators);
  };

  const collaboration = useMemo((): CollaborationProps => {
    if (!collabEnabled || !collaborationId || !collabRoomKey) {
      return { enabled: false };
    }
    return {
      enabled: true,
      connection: {
        roomKey: collabRoomKey,
        roomId: collaborationId,
        wsUrl: import.meta.env.VITE_COLLAB_WS_URL,
        isOwner: collabIsOwner,
        ownerEdSecret: collabExtras.ownerEdSecret,
        contractAddress: collabExtras.contractAddress,
        ownerAddress: collabExtras.ownerAddress,
      },
      session: {
        username,
        isEns: collabExtras.isEns,
      },
      services: {},
      on: {
        onStateChange: (state: CollabState) => {
          console.log('onStateChange', state);
          if (state.status === 'syncing') {
            setCollabStatus(
              state.hasUnmergedPeerUpdates ? 'merging' : 'syncing',
            );
          } else {
            setCollabStatus(state.status);
          }
          if (state.status === 'syncing' && state.hasUnmergedPeerUpdates) {
            toast({
              title: 'Syncing all new changes',
              variant: 'info',
              toastType: 'mini',
              iconType: 'icon',
            });
          } else if (state.status === 'reconnecting') {
            toast({
              title: `Reconnecting (${state.attempt}/${state.maxAttempts})...`,
              variant: 'warning',
              toastType: 'mini',
              iconType: 'icon',
            });
          } else if (state.status === 'error') {
            toast({
              title: 'Collaboration error',
              description: state.error.message,
              variant: 'error',
              iconType: 'icon',
            });
          }
        },
        onError: (error) => {
          console.log('onError', error);
          toast({
            title: 'Collaboration error',
            description: error.message,
            variant: 'error',
            iconType: 'icon',
          });
        },
      },
    };
  }, [
    collabEnabled,
    collaborationId,
    collabRoomKey,
    collabIsOwner,
    collabExtras,
    username,
  ]);

  return (
    <div className="h-[100dvh] w-full flex flex-col">
      <DocumentStylingPanel
        isOpen={showStylingControls}
        onClose={() => setShowStylingControls(false)}
        documentStyling={documentStyling}
        onStylingChange={setDocumentStyling}
      >
        <PagesPanel
          {...pagesDeps}
          documentStyling={documentStyling ?? {}}
          onStylingChange={(updates) =>
            setDocumentStyling((prev) => ({ ...(prev ?? {}), ...updates }))
          }
        />
      </DocumentStylingPanel>
      <div
        ref={setNavbarHost}
        className={`ddoc-navbar-row ${
          isFocusMode || !isNavbarVisible ? 'ddoc-navbar-row--hidden' : ''
        }`}
      />
      <div className="flex-1 min-h-0">
        <DdocEditor
          ref={editorRef}
          navbarContainer={navbarHost}
          fonts={demoFonts}
          collaboration={collaboration}
          username={username}
          setUsername={setUsername}
          isPreviewMode={isPreviewMode}
          disableInlineComment={disableInlineComment}
          onChange={storeOnly ? undefined : handleContentChange}
          onLocalChange={storeOnly ? handleLocalChange : undefined}
          initialContent={
            storeOnly
              ? storeCheck.status === 'existing'
                ? storeCheck.content
                : storeCheck.status === 'new'
                  ? undefined
                  : null
              : initialContent
          }
          isNewDocument={
            storeOnly && storeCheck.status !== 'pending'
              ? storeCheck.status === 'new'
              : undefined
          }
          onIndexedDbError={handleIndexedDbError}
          enableIndexeddbSync={true}
          ddocId={docId}
          // Only consulted at doc creation; existing docs follow their marker.
          preferredSchemaVersion={
            new URLSearchParams(window.location.search).get('v1') === '1'
              ? 1
              : 2
          }
          tabConfig={tabConfig}
          onError={(error) => {
            toast({
              title: 'Error',
              description: error,
              variant: 'error',
              iconType: 'icon',
            });
          }}
          renderNavbar={renderNavbar}
          ensResolutionUrl={import.meta.env.ENS_RESOLUTION_URL}
          selectedTags={selectedTags}
          setSelectedTags={setSelectedTags}
          isCommentSectionOpen={isCommentSectionOpen}
          setIsCommentSectionOpen={setIsCommentSectionOpen}
          setInlineCommentData={setInlineCommentData}
          inlineCommentData={inlineCommentData}
          commentDrawerOpen={commentDrawerOpen}
          onCommentDrawerOpenChange={setCommentDrawerOpen}
          isPresentationMode={isPresentationMode}
          onPresentationModeChange={setIsPresentationMode}
          isFocusMode={isFocusMode}
          onFocusModeChange={setIsFocusMode}
          isSplitView={isSplitView}
          onSplitViewChange={setIsSplitView}
          zoomLevel={zoomLevel}
          onZoomLevelChange={setZoomLevel}
          isNavbarVisible={isNavbarVisible}
          onNavbarVisibleChange={setIsNavbarVisible}
          onComment={(): void => {}}
          onInlineComment={(): void => {}}
          onMarkdownImport={(): void => {}}
          onMarkdownExport={(): void => {}}
          onPdfExport={(): void => {}}
          onHtmlExport={(): void => {}}
          onTxtExport={(): void => {}}
          onDocxImport={handleDocxImport}
          initialComments={initialComments}
          onCommentReply={handleReplyOnComment}
          onNewComment={handleNewComment}
          setInitialComments={setInitialComment}
          onResolveComment={handleResolveComment}
          onUnresolveComment={handleUnresolveComment}
          onDeleteComment={handleDeleteComment}
          showTOC={showTOC}
          onShowTOCChange={setShowTOC}
          isConnected={isConnected}
          connectViaWallet={async () => {}}
          isLoading={false}
          connectViaUsername={handleConnectViaUsername}
          onCopyHeadingLink={(link: string) => {
            navigator.clipboard.writeText(link);
            // Mirror the consumer (protected-document-context.tsx): the
            // package only supplies the slug; feedback is the host's job.
            toast({
              title: 'Anchor link copied to clipboard',
              toastType: 'mini',
              iconType: 'icon',
              customIcon: 'Link',
            });
          }}
          onCollaboratorChange={onCollaboratorChange}
          documentStyling={documentStyling}
          isDDocOwner={isDDocOwner}
          viewerMode={isDDocOwner ? undefined : viewerMode}
          initialCommentAnchors={initialCommentAnchors}
          onStatsChange={(stats) => {
            setCharacterCount(stats.characters);
            setWordCount(stats.words);
            setPageCount(stats.pages ?? 0);
          }}
        />
      </div>
      <DemoFooter
        wordCount={wordCount}
        pageCount={pageCount}
        isPagesMode={documentStyling?.pageSetup?.mode === 'pages'}
        onTogglePageMode={() => setPageMode(null)}
      />
      <WordCountModal
        open={wordCountModalOpen}
        onOpenChange={setWordCountModalOpen}
        pageCount={pageCount}
        wordCount={wordCount}
        characterCount={characterCount}
      />
      <Toaster
        position={!isMobile ? 'bottom-right' : 'center-top'}
        duration={3000}
      />
      <DevBar
        pageCount={pageCount}
        docId={docId}
        activeTabId={activeTabInfo.activeTabId}
        tabCount={activeTabInfo.tabCount}
        characterCount={characterCount}
        wordCount={wordCount}
        collabStatus={collabStatus}
        lastSavedAt={lastSavedAt}
      />
    </div>
  );
}

export default App;
