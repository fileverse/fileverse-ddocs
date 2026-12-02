import { Component, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { Extension, type AnyExtension, type JSONContent } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Editor, EditorContent } from '@tiptap/react';
import { EditorProvider } from '../context/editor-context';
import { EditingProvider } from '../hooks/use-editing-context';
import { EditorWidthContext } from '../hooks/use-editor-media-query';
import { TAB_EDITOR_ATTRIBUTES } from '../utils/tab-editor-attributes';
import type { Placement } from '../extensions/pagination/place';
import type { DocumentStyling } from '../types';
import { schemaHasDBlock } from '../utils/block-schema';
import type { EditorWidthStore } from '../utils/editor-width-store';
import { sanitizeCustomCss } from '../utils/sanitize-css';
import {
  createStageHost,
  STAGE_HOST_ATTR,
  STAGE_WIDTH,
  type StageHost,
} from './stage-host';
import { resolveStagePageSetup, type StagePageSetup } from './stage-page-setup';
import {
  setStageMermaidViews,
  type StageMermaidViews,
} from './stage-mermaid-views';
import { setStageTweetHeights } from './stage-tweet-heights';
import {
  ExportStageError,
  waitForStageReady,
  type StageTimeouts,
} from './stage-ready';

export type ExportStageOptions = {
  // Must include Pagination; must not include Collaboration. Extensions taken
  // from a live editor carry its callbacks (outline updates, error toasts,
  // comment callbacks), and a stage will call them.
  extensions: AnyExtension[];
  content: JSONContent;
  schemaVersion: 1 | 2;
  documentStyling?: Pick<
    DocumentStyling,
    'fontFamily' | 'pageSetup' | 'orientation'
  >;
  customCSS?: string; // raw author CSS; sanitised and scoped to the stage here
  width?: number;
  timeouts?: Partial<StageTimeouts>;
  // How each Mermaid block shows; absent, every block shows its diagram.
  mermaidViews?: StageMermaidViews;
  // The height the open editor shows for each tweet, in document order.
  tweetHeights?: number[];
  // Aborting tears the stage down and rejects with the signal's reason.
  signal?: AbortSignal;
};

export type ExportStage = StagePageSetup & {
  editor: Editor;
  host: HTMLElement;
  readonly placement: Placement; // the latest settled one
  setContent(
    content: JSONContent,
    options?: { mermaidViews?: StageMermaidViews; tweetHeights?: number[] },
  ): Promise<Placement>; // swap, then settle
  destroy: () => void; // idempotent
};

const SWAP_META = 'exportStageSwap';

// A tab nobody typed in is an empty fragment, which the schema rejects.
const isChildlessDoc = (json: JSONContent) =>
  json.type === 'doc' && !json.content?.length;

// The stage lays out the doc it was given: no plugin or command may edit it.
// Only setContent's swap passes; transactions appended in response (v1's
// TrailingNode) carry no meta and are refused with the rest.
const NoDocChanges = Extension.create({
  name: 'exportStageNoDocChanges',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('exportStageNoDocChanges'),
        filterTransaction: (tr) =>
          !tr.docChanged || tr.getMeta(SWAP_META) === true,
      }),
    ];
  },
});

// React unmounts a tree that throws without a boundary, which moves the
// editor out of the host; this one reports the error so the mount fails.
class StageErrorBoundary extends Component<
  { onError: (error: unknown) => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export async function mountExportStage({
  extensions,
  content,
  schemaVersion,
  documentStyling,
  customCSS,
  width,
  timeouts,
  mermaidViews,
  tweetHeights,
  signal,
}: ExportStageOptions): Promise<ExportStage> {
  let stageHost: StageHost | undefined;
  let editor: Editor | undefined;
  let root: Root | undefined;
  let destroyed = false;
  let renderError: { error: unknown } | undefined;
  let contentError: { error: unknown } | undefined;
  let rejectRender: (error: unknown) => void = () => {};
  const renderFailed = new Promise<never>((_, reject) => {
    rejectRender = reject;
  });
  renderFailed.catch(() => {});
  const onRenderError = (error: unknown) => {
    renderError ??= { error };
    rejectRender(error);
  };

  let rejectAborted: (reason: unknown) => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectAborted = reject;
  });
  aborted.catch(() => {});
  const onAbort = () => {
    try {
      destroy();
    } finally {
      rejectAborted(signal?.reason);
    }
  };

  // The React root unmounts before the editor is destroyed (Tiptap 3.34).
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    signal?.removeEventListener('abort', onAbort);
    try {
      root?.unmount();
    } finally {
      try {
        editor?.destroy();
      } finally {
        stageHost?.remove();
      }
    }
  };

  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', onAbort, { once: true });
    const setup = resolveStagePageSetup(documentStyling);
    stageHost = createStageHost({
      ...setup,
      width,
      fontFamily: documentStyling?.fontFamily,
    });

    const css = sanitizeCustomCss(
      customCSS,
      `[${STAGE_HOST_ATTR}] .ProseMirror.ProseMirror`,
    );
    if (css) {
      const style = document.createElement('style');
      style.textContent = css;
      stageHost.host.appendChild(style);
    }

    setStageMermaidViews(stageHost.host, mermaidViews);
    setStageTweetHeights(stageHost.host, tweetHeights);
    // Node views are first built at construction; build them under the host.
    const stageEditor = new Editor({
      element: stageHost.host.appendChild(document.createElement('div')),
      extensions: [...extensions, NoDocChanges],
      content: isChildlessDoc(content) ? undefined : content,
      enableContentCheck: true,
      onContentError: ({ error }) => {
        contentError ??= { error };
      },
      editable: true,
      autofocus: false,
      textDirection: 'auto',
      editorProps: {
        attributes: {
          ...TAB_EDITOR_ATTRIBUTES,
          'data-schema-version': String(schemaVersion),
        },
      },
    });
    editor = stageEditor;
    if (schemaHasDBlock(stageEditor.schema) !== (schemaVersion === 1)) {
      throw new ExportStageError(
        'stage-mount',
        'schemaVersion does not match the extensions',
      );
    }
    if (contentError) {
      throw new ExportStageError(
        'stage-mount',
        'The content does not fit the schema',
        { cause: contentError.error },
      );
    }

    // Node views answer width queries from the stage, never from the window.
    const stageWidth = width ?? STAGE_WIDTH;
    const widthStore: EditorWidthStore = {
      get: () => stageWidth,
      set: () => {},
      subscribe: () => () => {},
    };

    const stageRoot = createRoot(stageHost.mountPoint);
    root = stageRoot;
    flushSync(() => {
      stageRoot.render(
        <StageErrorBoundary onError={onRenderError}>
          <EditorWidthContext.Provider value={widthStore}>
            <EditorProvider documentStyling={documentStyling} theme="light">
              <EditingProvider isPreviewMode={false}>
                <EditorContent editor={stageEditor} className="w-full h-auto" />
              </EditingProvider>
            </EditorProvider>
          </EditorWidthContext.Provider>
        </StageErrorBoundary>,
      );
    });
    if (renderError) throw renderError.error;

    stageEditor.commands.setPagination({
      enabled: true,
      running: true,
      pageSetup: setup.pageSetup,
      orientation: setup.orientation,
      zoom: 1,
    });

    const host = stageHost.host;
    const settle = () =>
      waitForStageReady(stageEditor, host, {
        fontFamily: documentStyling?.fontFamily,
        timeouts,
        signal,
      });
    let latest = await Promise.race([settle(), renderFailed, aborted]);
    if (!stageHost.host.contains(stageEditor.view.dom)) {
      throw new ExportStageError(
        'stage-mount',
        'The stage editor is not mounted in its host',
      );
    }

    const setContent = async (
      next: JSONContent,
      options?: { mermaidViews?: StageMermaidViews; tweetHeights?: number[] },
    ) => {
      signal?.throwIfAborted();
      if (destroyed) {
        throw new ExportStageError('stage-mount', 'The stage is destroyed');
      }
      const { schema } = stageEditor;
      let node;
      try {
        node = isChildlessDoc(next)
          ? schema.topNodeType.createAndFill()!
          : schema.nodeFromJSON(next);
        if (node.type !== schema.topNodeType) {
          throw new RangeError('The content is not a document');
        }
        node.check();
      } catch (cause) {
        throw new ExportStageError(
          'stage-mount',
          'The content does not fit the schema',
          { cause },
        );
      }
      // Before the swap, so no settle reads a block in its previous view.
      setStageMermaidViews(host, options?.mermaidViews);
      setStageTweetHeights(host, options?.tweetHeights);
      const { tr, doc } = stageEditor.state;
      stageEditor.view.dispatch(
        tr
          .replaceWith(0, doc.content.size, node.content)
          .setMeta(SWAP_META, true)
          .setMeta('addToHistory', false),
      );
      // Another plugin's filterTransaction may refuse it: never lay out the
      // previous tab under the next one's title.
      if (!stageEditor.state.doc.eq(node)) {
        throw new ExportStageError(
          'stage-mount',
          'The stage did not take the new content',
        );
      }
      latest = await Promise.race([settle(), renderFailed, aborted]);
      return latest;
    };

    return {
      ...setup,
      editor: stageEditor,
      host,
      get placement() {
        return latest;
      },
      setContent,
      destroy,
    };
  } catch (error) {
    try {
      destroy();
    } catch {
      // The mount's own failure is the one to report.
    }
    if (signal?.aborted) throw signal.reason;
    if (error instanceof ExportStageError) throw error;
    throw new ExportStageError(
      'stage-mount',
      'The export stage failed to mount',
      {
        cause: error,
      },
    );
  }
}
