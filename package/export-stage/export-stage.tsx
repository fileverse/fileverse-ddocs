import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { AnyExtension, JSONContent } from '@tiptap/core';
import { Editor, EditorContent } from '@tiptap/react';
import { EditorProvider } from '../context/editor-context';
import { EditingProvider } from '../hooks/use-editing-context';
import { TAB_EDITOR_ATTRIBUTES } from '../hooks/use-tab-editor';
import type { Placement } from '../extensions/pagination/place';
import type { DocumentStyling } from '../types';
import { createStageHost, type StageHost } from './stage-host';
import { resolveStagePageSetup, type StagePageSetup } from './stage-page-setup';
import {
  ExportStageError,
  waitForStageReady,
  type StageTimeouts,
} from './stage-ready';

export type ExportStageOptions = {
  extensions: AnyExtension[]; // must include Pagination; must not include Collaboration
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

    const stageEditor = new Editor({
      extensions,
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

    const stageRoot = createRoot(stageHost.mountPoint);
    root = stageRoot;
    flushSync(() => {
      stageRoot.render(
        <EditorProvider documentStyling={documentStyling} theme="light">
          <EditingProvider isPreviewMode={false}>
            <EditorContent editor={stageEditor} className="w-full h-auto" />
          </EditingProvider>
        </EditorProvider>,
      );
    });

    stageEditor.commands.setPagination({
      enabled: true,
      running: true,
      pageSetup: setup.pageSetup,
      orientation: setup.orientation,
      zoom: 1,
    });

    const placement = await waitForStageReady(stageEditor, stageHost.host, {
      fontFamily: documentStyling?.fontFamily,
      timeouts,
    });

    return {
      ...setup,
      editor: stageEditor,
      host: stageHost.host,
      placement,
      destroy,
    };
  } catch (error) {
    destroy();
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
