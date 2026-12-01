import type { AnyExtension, Editor, JSONContent } from '@tiptap/core';
import {
  buildPrintHtml,
  resolvePrintPlacement,
  type PrintInputs,
} from '../extensions/pagination/print';
import type { DdocProps, DocumentStyling } from '../types';
import type { ContentPrintOptions } from '../utils/handle-print';
import { mountExportStage, type ExportStage } from './export-stage';
import { ExportStageError } from './stage-ready';
import type { StageMermaidViews } from './stage-mermaid-views';

export type StagePrintSource = {
  extensions: AnyExtension[];
  schemaVersion: 1 | 2;
  documentStyling?: Pick<
    DocumentStyling,
    'fontFamily' | 'pageSetup' | 'orientation'
  >;
  customCSS?: string;
  ipfsImageFetchFn?: DdocProps['ipfsImageFetchFn'];
  fetchV1ImageFn?: DdocProps['fetchV1ImageFn'];
};

export type PrintPart =
  | { kind: 'live'; editor: Editor; inputs: PrintInputs }
  | {
      kind: 'stage';
      content: JSONContent;
      mermaidViews?: StageMermaidViews;
      tweetHeights?: number[];
    }
  | { kind: 'html'; html: string }; // a tab title page

// A secure image may take 60 s with a retry; a print allows 30 s for a tab's
// images, behind the progress element and the 60 s watchdog.
const PRINT_TIMEOUTS = { images: 30000 };

export const PRINT_PART_BREAK =
  '\n<div data-type="page-break" data-page-break="true"></div>\n';

export async function buildPrintDocument(args: {
  parts: PrintPart[];
  stage?: StagePrintSource;
  debugMarkers?: boolean;
  signal?: AbortSignal;
}): Promise<{ html: string; options: ContentPrintOptions }> {
  const { parts, stage: source, debugMarkers, signal } = args;
  if (!source && parts.some((part) => part.kind === 'stage')) {
    throw new ExportStageError(
      'stage-mount',
      'A stage part needs a stage source',
    );
  }

  let stage: ExportStage | undefined;
  try {
    const htmls: string[] = [];
    let liveOptions: ContentPrintOptions | undefined;
    let stageOptions: ContentPrintOptions | undefined;
    let baseCSS: string | undefined;

    for (const part of parts) {
      signal?.throwIfAborted();
      if (part.kind === 'html') {
        htmls.push(part.html);
      } else if (part.kind === 'live') {
        const built = await buildPrintHtml({
          editor: part.editor,
          ...part.inputs,
          placement: resolvePrintPlacement(
            part.editor,
            part.inputs.isPagesActive,
          ),
        });
        liveOptions ??= built.options;
        htmls.push(built.html);
      } else {
        if (stage) {
          await stage.setContent(part.content, {
            mermaidViews: part.mermaidViews,
            tweetHeights: part.tweetHeights,
          });
        } else {
          stage = await mountExportStage({
            extensions: source!.extensions,
            content: part.content,
            schemaVersion: source!.schemaVersion,
            documentStyling: source!.documentStyling,
            customCSS: source!.customCSS,
            timeouts: PRINT_TIMEOUTS,
            mermaidViews: part.mermaidViews,
            tweetHeights: part.tweetHeights,
            signal,
          });
        }
        const built = await buildPrintHtml({
          editor: stage.editor,
          pageSetup: stage.pageSetup,
          orientation: stage.orientation,
          isPagesActive: true,
          placement: stage.placement,
          ipfsImageFetchFn: source!.ipfsImageFetchFn,
          fetchV1ImageFn: source!.fetchV1ImageFn,
          debugMarkers,
        });
        stageOptions ??= built.options;
        // Gone once the stage unmounts if no other editor is on the page.
        baseCSS ??=
          document.querySelector('style[data-tiptap-style]')?.textContent ??
          undefined;
        htmls.push(built.html);
      }
    }

    const options: ContentPrintOptions = {
      ...(liveOptions ?? stageOptions),
    };
    if (source?.customCSS !== undefined) options.customCSS = source.customCSS;
    if (baseCSS) options.baseCSS = baseCSS;
    return { html: htmls.join(PRINT_PART_BREAK), options };
  } finally {
    stage?.destroy();
  }
}
