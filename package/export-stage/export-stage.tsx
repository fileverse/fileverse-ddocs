import { Component, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { Extension, type AnyExtension, type JSONContent } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Editor, EditorContent } from '@tiptap/react';
import { EditorProvider } from '../context/editor-context';
import { EditingProvider } from '../hooks/use-editing-context';
import { EditorWidthContext } from '../hooks/use-editor-media-query';
import { TAB_EDITOR_ATTRIBUTES } from '../hooks/use-tab-editor';
import type { Placement } from '../extensions/pagination/place';
import type { DocumentStyling } from '../types';
import type { EditorWidthStore } from '../utils/editor-width-store';
import { createStageHost, STAGE_WIDTH, type StageHost } from './stage-host';
import { resolveStagePageSetup, type StagePageSetup } from './stage-page-setup';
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
  width?: number;
  timeouts?: Partial<StageTimeouts>;
};

export type ExportStage = StagePageSetup & {
  editor: Editor;
  host: HTMLElement;
  placement: Placement;
  destroy: () => void; // idempotent
};

// The stage lays out the doc it was given: no plugin or command may edit it.
// Appended transactions are filtered too; Pagination's carry no steps.
const NoDocChanges = Extension.create({
  name: 'exportStageNoDocChanges',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('exportStageNoDocChanges'),
        filterTransaction: (tr) => !tr.docChanged,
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
  width,
  timeouts,
}: ExportStageOptions): Promise<ExportStage> {
  let stageHost: StageHost | undefined;
  let editor: Editor | undefined;
  let root: Root | undefined;
  let destroyed = false;
  let renderError: { error: unknown } | undefined;
  let rejectRender: (error: unknown) => void = () => {};
  const renderFailed = new Promise<never>((_, reject) => {
    rejectRender = reject;
  });
  renderFailed.catch(() => {});
  const onRenderError = (error: unknown) => {
    renderError ??= { error };
    rejectRender(error);
  };

  // The React root unmounts before the editor is destroyed (Tiptap 3.34).
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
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
    const setup = resolveStagePageSetup(documentStyling);
    stageHost = createStageHost({
      ...setup,
      width,
      fontFamily: documentStyling?.fontFamily,
    });

    // Node views are first built at construction; build them under the host.
    const stageEditor = new Editor({
      element: stageHost.host.appendChild(document.createElement('div')),
      extensions: [...extensions, NoDocChanges],
      content,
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

    const placement = await Promise.race([
      waitForStageReady(stageEditor, stageHost.host, {
        fontFamily: documentStyling?.fontFamily,
        timeouts,
      }),
      renderFailed,
    ]);
    if (!stageHost.host.contains(stageEditor.view.dom)) {
      throw new ExportStageError(
        'stage-mount',
        'The stage editor is not mounted in its host',
      );
    }

    return {
      ...setup,
      editor: stageEditor,
      host: stageHost.host,
      placement,
      destroy,
    };
  } catch (error) {
    try {
      destroy();
    } catch {
      // The mount's own failure is the one to report.
    }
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
