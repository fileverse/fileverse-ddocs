export type {
  DocxImportedComment,
  DocxImportCallback,
  DocxSkippedContent,
} from "./extensions/docx/docx-comments";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { TagType } from "@fileverse/ui";
import { Extension, JSONContent } from "@tiptap/core";
import { EditorProps } from "@tiptap/pm/view";
import { Editor } from "@tiptap/react";
import React, { SetStateAction } from "react";
import { IComment } from "./extensions/comment";
import { CollaborationProps } from "./sync-local/types";

// Re-export collaboration types for consumer access via @fileverse-dev/ddoc/types
export type {
  CollaborationProps,
  CollabConnectionConfig,
  CollabSessionMeta,
  CollabServices,
  CollabCallbacks,
  CollabState,
  CollabError,
  CollabErrorCode,
  CollabStatus,
} from "./sync-local/types";

export const DdocEditorProps: EditorProps = {
  attributes: {
    class: `prose-lg prose-headings:font-display prose prose-p:my-2 prose-h1:my-2 prose-h2:my-2 prose-h3:my-2 prose-ul:my-2 prose-ol:my-2 max-w-none focus:outline-none w-full main-doc-editor`,
    spellcheck: "true",
    suppressContentEditableWarning: "true",
  },
};

export interface IDocCollabUsers {
  clientId: string | number;
  name: string;
  isEns: string;
  color: string;
  isPlaceholder?: boolean;
}

export type InlineCommentData = {
  inlineCommentText: string;
  highlightedTextContent: string;
  handleClick: boolean;
};

export type CommentMutationType =
  | "create"
  | "edit"
  | "resolve"
  | "unresolve"
  | "delete";

export type SuggestionType = "add" | "replace" | "delete" | "link";

export type SuggestionStructureType = "block" | "listItem" | "soft" | "text";

export interface SuggestionMultilineStructure {
  version: 1;
  insertedTexts: string[];
  structureType: SuggestionStructureType[];
}

export interface CommentMutationMeta {
  type: CommentMutationType;
  updateChunk?: string;
  anchorFrom?: string;
  anchorTo?: string;
  selectedContent?: string;
  content?: string;
  suggestionType?: SuggestionType;
  originalContent?: string;
  suggestedContent?: string;
  multilineStructure?: SuggestionMultilineStructure;
  followsSuggestionId?: string;
}

export interface SerializedCommentAnchor {
  id: string;
  anchorFrom: string;
  anchorTo: string;
  resolved: boolean;
  deleted: boolean;
  isSuggestion?: boolean;
  suggestionType?: SuggestionType;
  originalContent?: string;
  suggestedContent?: string;
  multilineStructure?: SuggestionMultilineStructure;
  followsSuggestionId?: string;
}

export interface CommentAccountProps {
  isConnected?: boolean;
  connectViaWallet?: () => Promise<void>;
  isLoading?: boolean;
  connectViaUsername?: (username: string) => Promise<void>;
  isDDocOwner?: boolean;
}

export interface CustomModel {
  id?: string;
  label: string;
  modelName: string;
  endpoint: string;
  contextSize: number;
  apiKey: string;
  systemPrompt: string;
}

export type ThemeKey =
  | "light"
  | "dark"
  | "theme-sepia"
  | "theme-pink"
  | "theme-green"
  | "theme-palm"
  | "theme-ultra-dark"
  | "theme-blue";

export interface ThemeVariantValue {
  light: string;
  dark: string;
  sepia?: string;
  [key: string]: string | undefined;
}

export type DocumentStylingValue = string | ThemeVariantValue;

/**
 * Document styling configuration interface
 * @description Defines the styling options available for customizing the document editor appearance
 */
export interface DocumentStyling {
  /**
   * Outer page/document background
   * @description Controls the background of the entire editor area. Supports solid colors and CSS gradients.
   * @example "#f8f9fa" | "linear-gradient(135deg, #667eea 0%, #764ba2 100%)" | { light: "#f8f9fa", dark: "#1e1f22" }
   */
  background?: DocumentStylingValue;

  /**
   * Editor content area background
   * @description Controls the background color of the actual editor content where text is written. Should be solid colors for readability.
   * @example "#ffffff" | "#f5f5f5" | { light: "#ffffff", dark: "#1e1f22" }
   */
  canvasBackground?: DocumentStylingValue;

  /**
   * Text color
   * @description Controls the color of the text content in the editor.
   * @example "#000000" | "#1a1a1a" | { light: "#1a1a1a", dark: "#e8ebec" }
   */
  textColor?: DocumentStylingValue;

  /**
   * Font family
   * @description Controls the font family used for the editor content.
   * @example "Inter" | "Arial" | "Georgia"
   */
  fontFamily?: string;

  /**
   * Canvas orientation
   * @description Controls the orientation and dimensions of the editor canvas. Portrait is the default orientation with standard document width. Landscape provides a wider canvas for horizontal content layouts.
   * @default "portrait"
   * @example "portrait" | "landscape"
   */
  orientation?: "portrait" | "landscape";

  /**
   * Page setup
   * @description Pages shows the document as paper sheets that print page for
   * page; Pageless is one continuous canvas. Absent means Pageless.
   * @example { mode: "pages", paper: "a4" }
   */
  pageSetup?: PageSetup;

  /**
   * Custom CSS
   * @description The author's escape hatch for styling the document beyond the
   * structured options above. Write BARE selectors (`h1 { … }`, `p { … }`,
   * `blockquote { … }`) — they are auto-scoped to the document content, so rules
   * can't leak into the toolbar or the host app. Bare top-level declarations
   * (e.g. `background`, `font-family`) style the document surface itself.
   * Applies live in the editor, in preview, and in exports (Markdown/HTML).
   * @example "h1 { letter-spacing: -0.02em } p { line-height: 1.8 }"
   */
  customCSS?: string;
}
export type PageSetup = {
  mode: "pages" | "pageless";
  paper: "a4" | "letter";
};

export type DdocEditorPrintHandle = {
  printCurrentTab: () => Promise<void>;
  /** Prints every tab as one job, each behind its title page, a one-tab doc
   *  included: offer it when `useTabCount` is above 1. */
  printAllTabs: () => Promise<void>;
};

export type ExportErrorContext = {
  format: string;
  /** Last step reached before the failure, e.g. `embed-images`, `print`, `timeout`. */
  stage: string;
};

export type DdocStats = {
  words: number;
  characters: number;
  selectedWords: number;
  /** null until the active tab has been measured. */
  pages: number | null;
};

export interface DdocProps extends CommentAccountProps {
  /**
   * Optional catalog of fonts available to the editor in addition to the
   * package baseline (system fonts only). Each entry is loaded lazily via the
   * CSS Font Loading API when first selected in the picker or when a document
   * references its family.
   */
  fonts?: FontDescriptor[];
  tabConfig?: {
    onCopyTabLink?: (tabId: string) => void;
    defaultTabId?: string;
    /**
     * Shows "Add subtab" in the tab menu. Off by default. Docs that already
     * have subtabs show them either way.
     */
    enableSubtabs?: boolean;
  };
  versionHistoryState?: {
    enabled: boolean;
    versionId: string;
    content: string | string[];
    onActiveTabChange?: (tabId: string | null) => void;
  };
  tabSectionContainer?: HTMLElement;
  isCollabDocumentPublished?: boolean;
  /**
   * Storage-agnostic image fetch function. Receives the stored location of an
   * encrypted image (`url` + `contentRef`, e.g. an IPFS gateway URL + CID or a
   * Swarm URL + reference) along with its decryption parameters, and returns
   * the decrypted image. Preferred over the deprecated `ipfsImageFetchFn`;
   * when both are provided, `imageFetchFn` wins.
   */
  imageFetchFn?: ImageFetchFn;
  /** @deprecated Use the storage-agnostic `imageFetchFn` instead. */
  ipfsImageFetchFn?: (
    _data: IpfsImageFetchPayload,
  ) => Promise<{ url: string; file: File }>;
  fetchV1ImageFn?: (url: string) => Promise<ArrayBuffer | undefined>;
  disableInlineComment?: boolean;
  //Comments V2 Props
  commentDrawerOpen?: boolean;
  onCommentDrawerOpenChange?: (open: boolean) => void;
  /** @deprecated Use onCommentDrawerOpenChange. */
  setCommentDrawerOpen?: React.Dispatch<SetStateAction<boolean>>;
  initialComments?: IComment[];
  initialCommentAnchors?: SerializedCommentAnchor[];
  setInitialComments?: React.Dispatch<SetStateAction<IComment[]>>;
  onCommentReply?: (activeCommentId: string, reply: IComment) => void;
  onNewComment?: (newComment: IComment, meta?: CommentMutationMeta) => void;
  onEditComment?: (activeCommentId: string, meta?: CommentMutationMeta) => void;
  onEditReply?: (
    activeCommentId: string,
    replyId: string,
    meta?: CommentMutationMeta,
  ) => void;
  onResolveComment?: (
    activeCommentId: string,
    meta?: CommentMutationMeta,
  ) => void;
  onUnresolveComment?: (
    activeCommentId: string,
    meta?: CommentMutationMeta,
  ) => void;
  onDeleteComment?: (
    activeCommentId: string,
    meta?: CommentMutationMeta,
  ) => void;
  onDeleteReply?: (activeCommentId: string, replyId: string) => void;
  //Comments V2 Props
  showTOC?: boolean;
  onShowTOCChange?: (show: boolean) => void;
  /** @deprecated Use onShowTOCChange. */
  setShowTOC?: React.Dispatch<SetStateAction<boolean>>;
  extensions?: Record<string, Extension | any>;
  selectedTags?: TagType[];
  setSelectedTags?: React.Dispatch<SetStateAction<TagType[]>>;
  collaboration?: CollaborationProps;
  setIsCommentSectionOpen?: React.Dispatch<SetStateAction<boolean>>;
  inlineCommentData?: InlineCommentData;
  setInlineCommentData?: React.Dispatch<
    React.SetStateAction<InlineCommentData>
  >;
  theme?: ThemeKey;
  /** Defaults to '1' when omitted. */
  zoomLevel?: string;
  onZoomLevelChange?: (zoomLevel: string) => void;
  /** @deprecated Use onZoomLevelChange. */
  setZoomLevel?: React.Dispatch<SetStateAction<string>>;
  /** Defaults to true when omitted. */
  isNavbarVisible?: boolean;
  onNavbarVisibleChange?: (visible: boolean) => void;
  /** @deprecated Use onNavbarVisibleChange. */
  setIsNavbarVisible?: React.Dispatch<SetStateAction<boolean>>;
  editorCanvasClassNames?: string;
  isCommentSectionOpen?: boolean;
  isPreviewMode?: boolean;
  viewerMode?: "suggest" | "view-only";
  /** Omit to hide the owner mode menu, or pass null for a blank draft that cannot suggest yet. */
  onOwnerModeChange?: ((mode: "edit" | "suggest") => void) | null;
  ensResolutionUrl?: string;
  /**
   * Storage-agnostic image upload function. Encrypts and stores the file on
   * the host's storage backend (IPFS, Swarm, ...) and returns its location
   * (`url` + `contentRef`) plus the decryption parameters. Preferred over the
   * deprecated `ipfsImageUploadFn`; when both are provided, `imageUploadFn`
   * wins.
   */
  imageUploadFn?: ImageUploadFn;
  /** @deprecated Use the storage-agnostic `imageUploadFn` instead. */
  ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>;
  enableIndexeddbSync?: boolean;
  ddocId?: string;
  /** Host document title used for Word downloads. */
  documentTitle?: string;
  initialContent?: JSONContent | string | string[] | null;
  /**
   * Schema for newly created docs only: 1 = dBlock (default), 2 = flat.
   * Ignored for existing docs, which always follow the schemaVersion marker
   * stored inside the doc itself.
   */
  preferredSchemaVersion?: 1 | 2;
  walletAddress?: string | null;
  username?: string | null;
  /** Visible author label for new comment drafts; not used for ownership. */
  commentDisplayName?: string;
  setUsername?: React.Dispatch<SetStateAction<string>>;
  /**
   * Host element to render the navbar into. Omit to render it as the editor's
   * first row. Pass null while the element is not attached yet.
   */
  navbarContainer?: HTMLElement | null;
  /** Show the toolbar's navbar collapse chevron. Default true. */
  showNavbarToggle?: boolean;
  renderNavbar?: ({
    editor,
    liveEditor,
  }: {
    /** JSON snapshot — legacy field, unchanged. */
    editor: JSONContent;
    /** Live Tiptap editor instance (D8) — null until the editor is ready. */
    liveEditor: Editor | null;
  }) => JSX.Element;
  onChange?: (
    updatedDocContent: string | JSONContent,
    updateChunk: string,
  ) => void;
  /**
   * Called when the document changes, from the same places as `onChange`
   * (after typing pauses, on a flushed structural change, and when a
   * collaborator's update arrives), but with no arguments. A host that passes
   * this and not `onChange` never pays for encoding the whole document on
   * every change. A host that keeps the content elsewhere (the package's
   * y-indexeddb store) only needs to know that an edit happened.
   */
  onLocalChange?: () => void;
  /**
   * Whether this is a brand-new document. When omitted the editor derives it
   * as "owner, no collaboration, no `initialContent`". A host that loads an
   * existing document from the package's y-indexeddb store passes no
   * `initialContent`, so it must pass `false` here: a new document is stamped
   * with the preferred schema version, which would relabel an existing older
   * document.
   */
  isNewDocument?: boolean;
  onCollaboratorChange?: (collaborators: undefined | IDocCollabUsers[]) => void;
  onTextSelection?: (data: IEditorSelectionData) => void;
  onCommentInteraction?: (data: IEditorSelectionData) => void;
  handleCommentButtonClick?: (e: Editor) => void;
  showCommentButton?: boolean;
  disableBottomToolbar?: boolean;
  /**
   * Replaces the default To-do quick template with the Fanfic template.
   * Disabled by default so hosts must explicitly opt in where Fanfic is available.
   */
  enableFanficTemplate?: boolean;
  onError?: (error: string) => void;
  /** Pages mode pagination failed; the editor renders as one column. */
  onPagesError?: (error: unknown) => void;
  /** Active-tab stats. Fires with all four fields whenever one changes. */
  onStatsChange?: (stats: DdocStats) => void;
  /** @deprecated Use onStatsChange. */
  setCharacterCount?: React.Dispatch<SetStateAction<number>>;
  /** @deprecated Use onStatsChange. */
  setWordCount?: React.Dispatch<SetStateAction<number>>;
  /** @deprecated Use onStatsChange. */
  setSelectedWordCount?: React.Dispatch<SetStateAction<number>>;
  /** @deprecated Use onStatsChange. */
  setPageCount?: React.Dispatch<SetStateAction<number>>;
  tags?: Array<{ name: string; color: string }>;
  className?: string;
  unFocused?: boolean;
  isPresentationMode?: boolean;
  onPresentationModeChange?: (active: boolean) => void;
  /** @deprecated Use onPresentationModeChange. */
  setIsPresentationMode?: React.Dispatch<SetStateAction<boolean>>;
  /** Split View: edit markdown on the left, see the read-only ddoc render on the right. */
  isSplitView?: boolean;
  onSplitViewChange?: (active: boolean) => void;
  /** @deprecated Use onSplitViewChange. */
  setIsSplitView?: React.Dispatch<SetStateAction<boolean>>;
  onComment?: () => void;
  onInlineComment?: () => void;
  /** @deprecated Use onFocusModeChange. Still fires on every change. */
  onFocusMode?: (isFocusMode: boolean) => void;
  /** Controlled focus mode (D6). Omit for the legacy internal-state behavior. */
  isFocusMode?: boolean;
  onFocusModeChange?: (isFocusMode: boolean) => void;
  onMarkdownExport?: () => void;
  onMarkdownImport?: () => void;
  onPdfExport?: () => void;
  onHtmlExport?: () => void;
  onTxtExport?: () => void;
  onOdtExport?: () => void;
  onExportError?: (error: unknown, context: ExportErrorContext) => void;
  onDocxImport?: import("./extensions/docx/docx-comments").DocxImportCallback;
  sharedSlidesLink?: string;
  documentName?: string;
  onInvalidContentError?: (e: unknown) => void;
  ignoreCorruptedData?: boolean;
  onSlidesShare?: () => void;
  renderThemeToggle?: () => JSX.Element;
  /**
   * Host UI rendered as the first item of the desktop toolbar, before the
   * import/export button (e.g. ddocs.new's "Explore ddocs" button), with no
   * divider between the two. Return null to render nothing.
   */
  renderToolbarLeading?: () => React.ReactNode;
  onCopyHeadingLink?: (link: string) => void;
  /** @deprecated No effect. The host footer sits outside the editor. */
  footerHeight?: string;
  activeModel?: CustomModel;
  maxTokens?: number;
  isAIAgentEnabled?: boolean;
  /**
   * Document styling configuration
   * @description Customize the appearance of the document editor
   */
  documentStyling?: DocumentStyling;
  /**
   * Callback when local saving to IndexedDB has a problem
   * @description Called when the IndexedDB persistence provider fails to initialize (e.g., private browsing, corrupted DB), when a save is rejected (e.g., quota exceeded), when the browser closes or another tab deletes the database (the editor detaches from it), and when a corrupt store was repaired on load. The editor keeps working in memory; `refreshYjsIndexedDbProvider` attaches again and saves what it holds.
   */
  onIndexedDbError?: (error: Error) => void;
  /**
   * Called when the schema-version stamp was refused or reverted
   * @description The editor stamps brand-new docs with the preferred schema. If the host passed an empty body for a doc that turns out to hold v1 content, the stamp is blocked (or reverted when the content arrived late). Hosts report these to see how often an existing doc is mounted without its body.
   */
  onSchemaStampGuard?: (event: SchemaStampGuardEvent) => void;
}

export type SchemaStampGuardEvent =
  | { kind: "blocked"; preferredSchemaVersion: number }
  | { kind: "reverted"; preferredSchemaVersion: number }
  // Mounted as "owner, no collab, no body" without isNewDocument: the old
  // inference would have stamped; now the doc opens unstamped (TEC-3272).
  | { kind: "unasserted-new"; preferredSchemaVersion: number };

export interface IEditorSelectionData {
  from: number;
  to: number;
  text: string;
  isHighlightedYellow: boolean;
}

export interface Data {
  editorJSONData: string | JSONContent;
}
export interface IUser {
  name: string;
  color: string;
  isEns: boolean;
}

export { type IComment };
/**
 * Storage-agnostic result of an image upload. The editor treats both fields
 * as opaque: `url` is a fetchable location of the encrypted blob (e.g. an
 * IPFS gateway URL or a Swarm `/bytes` URL) and `contentRef` is the backend's
 * content address (IPFS CID, Swarm reference, ...). Both are stored in the
 * document and handed back verbatim to `imageFetchFn`.
 */
export interface StorageImageUploadResponse {
  encryptionKey: string;
  nonce: string;
  authTag: string;
  url: string;
  contentRef: string;
}
/**
 * Storage-agnostic payload handed to `imageFetchFn`: the `url`/`contentRef`
 * returned by `imageUploadFn` at upload time, plus the parameters needed to
 * decrypt the blob.
 */
export interface StorageImageFetchPayload {
  encryptionKey: string;
  nonce: string;
  authTag: string;
  mimeType: string;
  url: string;
  contentRef: string;
}
export type ImageUploadFn = (file: File) => Promise<StorageImageUploadResponse>;
export type ImageFetchFn = (
  _data: StorageImageFetchPayload,
) => Promise<{ url: string; file: File }>;
/** @deprecated Use the storage-agnostic {@link StorageImageUploadResponse} instead. */
export interface IpfsImageUploadResponse {
  encryptionKey: string;
  nonce: string;
  ipfsUrl: string;
  ipfsHash: string;
  authTag: string;
}
/** @deprecated Use the storage-agnostic {@link StorageImageFetchPayload} instead. */
export interface IpfsImageFetchPayload {
  encryptionKey: string;
  nonce: string;
  ipfsUrl: string;
  ipfsHash: string;
  mimeType: string;
  authTag: string;
}

export type FontDescriptor = {
  /**
   * Cosmetic display name shown in the picker, e.g. "Poppins". Does not affect
   * font matching — the CSS face name is derived from the first token of
   * `family`, so this can differ freely (e.g. "Poppins (Brand)").
   */
  name: string;
  /**
   * CSS font-family stack stored in textStyle marks, e.g. "Poppins, sans-serif".
   * Its first token is used as the registered face name, so it must match the
   * family the woff2 in `url` provides.
   */
  family: string;
  /**
   * woff2 source(s).
   *   - string: single file covering all weights (variable font).
   *   - Record<number, string>: per-weight map, e.g. { 400: '/p-400.woff2', 700: '/p-700.woff2' }.
   *   - omitted: pure system font, no loading.
   */
  url?: string | Record<number, string>;
  /**
   * SVG preview rendered in the picker. Any React node that renders an <svg>.
   * Falls back to the font name in the default font when absent.
   */
  preview?: React.ReactNode;
};
