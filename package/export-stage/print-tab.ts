import type { Editor } from '@tiptap/core';
import {
  getPrintInputs,
  type PrintInputs,
} from '../extensions/pagination/print';
import type { CommentDecorationOptions } from '../extensions/comment/comment-decoration-plugin';
import { schemaHasDBlock } from '../utils/block-schema';
import type { ExportErrorHandler } from '../utils/export-watchdog';
import {
  buildPrintDocument,
  type PrintPart,
  type StagePrintSource,
} from './print-document';
import { runPrintJob, type PrintJobResult } from './print-job';
import { buildHeadlessStageExtensions } from './stage-extensions';

type Fetchers = Pick<PrintInputs, 'ipfsImageFetchFn' | 'fetchV1ImageFn'>;

export function hasPendingSuggestions(editor: Editor): boolean {
  const extension = editor.extensionManager.extensions.find(
    (candidate) => candidate.name === 'commentDecoration',
  );
  const anchors =
    (
      extension?.options as Partial<CommentDecorationOptions> | undefined
    )?.getAnchors?.() ?? [];
  return anchors.some(
    (anchor) => anchor.isSuggestion && !anchor.resolved && !anchor.deleted,
  );
}

// Pending suggestions draw inline widgets that take space on screen only, so
// the live layout would not match the clean document that prints.
export function layoutSourceFor(
  editor: Editor,
  inputs?: PrintInputs,
): 'live' | 'stage' {
  return inputs?.pageSetup?.mode === 'pages' &&
    inputs.isPagesActive &&
    !hasPendingSuggestions(editor)
    ? 'live'
    : 'stage';
}

export function stageSourceFor(
  editor: Editor,
  inputs?: PrintInputs,
  fetchers?: Fetchers,
): StagePrintSource {
  const schemaVersion = schemaHasDBlock(editor.schema) ? 1 : 2;
  const ipfsImageFetchFn =
    inputs?.ipfsImageFetchFn ?? fetchers?.ipfsImageFetchFn;
  const fetchV1ImageFn = inputs?.fetchV1ImageFn ?? fetchers?.fetchV1ImageFn;
  return {
    extensions:
      inputs?.stageExtensions?.() ??
      buildHeadlessStageExtensions({
        schemaVersion,
        ipfsImageFetchFn,
        fetchV1ImageFn,
      }),
    schemaVersion,
    documentStyling: {
      fontFamily:
        inputs?.fontFamily ?? getComputedStyle(editor.view.dom).fontFamily,
      pageSetup: inputs?.pageSetup,
      orientation: inputs?.orientation,
    },
    ipfsImageFetchFn,
    fetchV1ImageFn,
  };
}

export function tabPrintPart(editor: Editor, inputs?: PrintInputs): PrintPart {
  if (inputs && layoutSourceFor(editor, inputs) === 'live') {
    return { kind: 'live', editor, inputs };
  }
  return { kind: 'stage', content: editor.getJSON() };
}

export function printTabThroughLayout(
  editor: Editor,
  options: {
    format: 'pdf' | 'print';
    showProgress?: boolean;
    rethrow?: boolean;
    onExportError?: ExportErrorHandler;
    fetchers?: Fetchers;
  },
): Promise<PrintJobResult> {
  const inputs = getPrintInputs(editor);
  const source = layoutSourceFor(editor, inputs);
  const part = tabPrintPart(editor, inputs);
  return runPrintJob({
    build: (signal) =>
      buildPrintDocument({
        parts: [part],
        stage:
          source === 'stage'
            ? stageSourceFor(editor, inputs, options.fetchers)
            : undefined,
        debugMarkers: inputs?.debugMarkers,
        signal,
      }),
    showProgress: Boolean(options.showProgress) || source === 'stage',
    progressText:
      options.format === 'pdf'
        ? 'Exporting PDF file ...'
        : 'Preparing to print ...',
    format: options.format,
    stage: 'pages-build',
    onExportError: options.onExportError ?? inputs?.onExportError,
    rethrow: options.rethrow,
  });
}
