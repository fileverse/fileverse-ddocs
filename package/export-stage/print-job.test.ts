import { runPrintJob, PRINT_FAILED_TOAST } from './print-job';
import { ExportStageError } from './stage-ready';

const mocks = vi.hoisted(() => ({
  handleContentPrint: vi.fn(),
  toast: vi.fn(),
  showExportProgress: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../utils/handle-print', () => ({
  handleContentPrint: mocks.handleContentPrint,
}));
vi.mock('@fileverse/ui', () => ({ toast: mocks.toast }));
vi.mock('./progress', () => ({
  showExportProgress: mocks.showExportProgress,
}));

const { handleContentPrint, toast, showExportProgress, remove } = mocks;

const build = vi.fn(async () => ({ html: '<p>a</p>' }));
const args = {
  build,
  showProgress: false,
  progressText: 'Preparing ...',
  format: 'pdf',
  stage: 'pages-build',
};

beforeEach(() => {
  vi.clearAllMocks();
  handleContentPrint.mockResolvedValue(undefined);
  showExportProgress.mockReturnValue({ painted: Promise.resolve(), remove });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('runPrintJob', () => {
  it('prints what the build returns', async () => {
    const options = { customCSS: 'p{}' };
    build.mockResolvedValueOnce({ html: '<p>x</p>', options } as never);
    expect(await runPrintJob(args)).toBe('printed');
    expect(handleContentPrint).toHaveBeenCalledWith('<p>x</p>', options);
    expect(showExportProgress).not.toHaveBeenCalled();
  });

  it('ignores a second job while one is running', async () => {
    let release!: () => void;
    const slow = vi.fn(
      () =>
        new Promise<{ html: string }>((r) => {
          release = () => r({ html: '<p>a</p>' });
        }),
    );
    const first = runPrintJob({ ...args, build: slow });
    expect(await runPrintJob({ ...args, build: slow })).toBe('busy');
    release();
    expect(await first).toBe('printed');
    expect(slow).toHaveBeenCalledTimes(1);
    expect(handleContentPrint).toHaveBeenCalledTimes(1);
  });

  it('lets the progress element paint before the build starts', async () => {
    const order: string[] = [];
    showExportProgress.mockReturnValue({
      painted: Promise.resolve().then(() => void order.push('painted')),
      remove: () => void order.push('removed'),
    });
    handleContentPrint.mockImplementation(async () => void order.push('print'));
    await runPrintJob({
      ...args,
      showProgress: true,
      build: async () => (order.push('build'), { html: '' }),
    });
    expect(order.slice(0, 4)).toEqual(['painted', 'build', 'removed', 'print']);
  });

  it('reports a stage failure once, with its stage, and shows the toast', async () => {
    const onExportError = vi.fn();
    const result = await runPrintJob({
      ...args,
      onExportError,
      showProgress: true,
      build: async () => {
        throw new ExportStageError('fonts', 'x');
      },
    });
    expect(result).toBe('failed');
    expect(onExportError).toHaveBeenCalledTimes(1);
    expect(onExportError.mock.calls[0][1]).toEqual({
      format: 'pdf',
      stage: 'fonts',
    });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: PRINT_FAILED_TOAST }),
    );
    expect(handleContentPrint).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
    // The failed job does not leave the next one busy.
    expect(await runPrintJob(args)).toBe('printed');
  });

  it('removes the progress element and reports when window.print throws', async () => {
    handleContentPrint.mockRejectedValue(new Error('no bridge'));
    const onExportError = vi.fn();
    expect(
      await runPrintJob({ ...args, onExportError, showProgress: true }),
    ).toBe('failed');
    expect(remove).toHaveBeenCalled();
    expect(onExportError).toHaveBeenCalledTimes(1);
    // The build succeeded, so the failure is the print's.
    expect(onExportError.mock.calls[0][1]).toEqual({
      format: 'pdf',
      stage: 'print',
    });
  });

  it.each(['before the job', 'while progress paints'] as const)(
    'is cancelled without building when the signal aborts %s',
    async (when) => {
      const controller = new AbortController();
      const onExportError = vi.fn();
      if (when === 'before the job') controller.abort();
      else {
        showExportProgress.mockReturnValue({
          painted: Promise.resolve().then(() => controller.abort()),
          remove,
        });
      }
      const result = await runPrintJob({
        ...args,
        onExportError,
        showProgress: true,
        signal: controller.signal,
      });
      expect(result).toBe('cancelled');
      expect(build).not.toHaveBeenCalled();
      expect(onExportError).not.toHaveBeenCalled();
    },
  );

  it('returns cancelled without a report when the signal aborts', async () => {
    const controller = new AbortController();
    const onExportError = vi.fn();
    const result = await runPrintJob({
      ...args,
      onExportError,
      showProgress: true,
      signal: controller.signal,
      build: (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
          controller.abort();
        }),
    });
    expect(result).toBe('cancelled');
    expect(onExportError).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(handleContentPrint).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });

  it('rethrows with rethrow: true', async () => {
    const error = new Error('boom');
    const onExportError = vi.fn();
    await expect(
      runPrintJob({
        ...args,
        onExportError,
        rethrow: true,
        build: async () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
    expect(onExportError).toHaveBeenCalledTimes(1);
  });

  it('stops the watchdog before the print dialog opens', async () => {
    vi.useFakeTimers();
    try {
      const onExportError = vi.fn();
      handleContentPrint.mockImplementation(async () => {
        vi.advanceTimersByTime(120_000);
      });
      await runPrintJob({ ...args, onExportError });
      expect(onExportError).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
