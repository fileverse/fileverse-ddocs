import { toast } from '@fileverse/ui';
import { handleContentPrint } from '../utils/handle-print';
import type { ContentPrintOptions } from '../utils/handle-print';
import {
  startExportWatchdog,
  type ExportErrorHandler,
} from '../utils/export-watchdog';
import { showExportProgress } from './progress';
import { ExportStageError } from './stage-ready';

export type PrintJobResult = 'printed' | 'busy' | 'failed' | 'cancelled';

export const PRINT_FAILED_TOAST =
  'Couldn’t prepare the document for printing. Please try again.';

let running = false;

export async function runPrintJob(args: {
  build: (
    signal: AbortSignal,
  ) => Promise<{ html: string; options?: ContentPrintOptions }>;
  showProgress: boolean;
  progressText: string;
  format: string;
  stage: string; // reported for a build error that is not an ExportStageError
  onExportError?: ExportErrorHandler;
  signal?: AbortSignal;
  rethrow?: boolean;
}): Promise<PrintJobResult> {
  if (running) return 'busy';

  const { format, stage, onExportError, rethrow } = args;
  const signal = args.signal ?? new AbortController().signal;
  let stopWatchdog = () => {};
  let progress: ReturnType<typeof showExportProgress> | undefined;
  let built = false;
  running = true;
  try {
    stopWatchdog = startExportWatchdog(format, () => stage, onExportError);
    signal.throwIfAborted();
    if (args.showProgress) {
      progress = showExportProgress(args.progressText);
      await progress.painted;
      signal.throwIfAborted();
    }
    const { html, options } = await args.build(signal);
    built = true;
    signal.throwIfAborted();
    progress?.remove();
    // rAF pauses in a hidden tab, so a parked print is not a hang.
    stopWatchdog();
    await handleContentPrint(html, options);
    return 'printed';
  } catch (error) {
    if (signal.aborted) return 'cancelled';
    console.error('Print failed', error);
    toast({
      title: PRINT_FAILED_TOAST,
      toastType: 'mini',
      variant: 'error',
    });
    onExportError?.(error, {
      format,
      stage:
        error instanceof ExportStageError
          ? error.stage
          : built
            ? 'print'
            : stage,
    });
    if (rethrow) throw error;
    return 'failed';
  } finally {
    stopWatchdog();
    progress?.remove();
    running = false;
  }
}
