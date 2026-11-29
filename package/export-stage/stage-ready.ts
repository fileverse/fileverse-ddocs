import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Placement } from '../extensions/pagination/place';
import { ensureLoaded } from '../utils/font-loader';

export type StageFailure =
  | 'stage-mount'
  | 'fonts'
  | 'images'
  | 'layout'
  | 'timeout';

export class ExportStageError extends Error {
  readonly cause?: unknown;

  constructor(
    public readonly stage: StageFailure,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message);
    this.name = 'ExportStageError';
    if (options && 'cause' in options) this.cause = options.cause;
  }
}

export type StageTimeouts = { fonts: number; images: number; layout: number };

export const STAGE_TIMEOUTS: StageTimeouts = {
  fonts: 5000,
  images: 8000,
  layout: 5000,
};

export const SETTLE_INTERVAL_MS = 100;

/** The base family plus every textStyle mark's fontFamily in the doc, deduplicated. */
export function fontFamiliesIn(doc: ProseMirrorNode, base?: string): string[] {
  const families = new Set<string>();
  if (base) families.add(base);
  doc.descendants((node) => {
    for (const mark of node.marks) {
      if (mark.type.name !== 'textStyle') continue;
      const family = mark.attrs.fontFamily;
      if (typeof family === 'string' && family) families.add(family);
    }
  });
  return [...families];
}

function within<T>(
  work: Promise<T>,
  ms: number,
  stage: StageFailure,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ExportStageError(stage, message)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

// Node views render images late, so images are found when asked, not at call
// time; load and error do not bubble but reach the host in the capture phase.
function watchImages(host: HTMLElement, signal: AbortSignal) {
  const settled = new WeakSet<EventTarget>();
  const listen = (handler: (event: Event) => void) => {
    host.addEventListener('load', handler, { capture: true, signal });
    host.addEventListener('error', handler, { capture: true, signal });
  };
  listen((event) => event.target && settled.add(event.target));
  const pending = () =>
    [...host.querySelectorAll('img')].some(
      (img) => !img.complete && !settled.has(img),
    );
  const settle = () =>
    new Promise<void>((resolve) => {
      if (!pending()) return resolve();
      listen(() => {
        if (!pending()) resolve();
      });
    });
  return { pending, settle };
}

const placementKey = (p: Placement) =>
  p.pageStarts.map((s) => `${s.pos}:${s.kind}`).join(',');

async function settledPlacement(
  editor: Editor,
  imagesPending: () => boolean,
  signal: AbortSignal,
): Promise<Placement> {
  const pagination = editor.storage.pagination;
  let previous: string | null = null;
  for (;;) {
    const placement = pagination.flush({ force: true });
    if (!placement || pagination.failed) {
      throw new ExportStageError('layout', 'The page layout pass failed');
    }
    const key = placementKey(placement);
    // Layout can start loading faces that fonts.ready did not wait for.
    if (
      key === previous &&
      pagination.isIdle() &&
      !imagesPending() &&
      document.fonts?.status !== 'loading'
    ) {
      return placement;
    }
    previous = key;
    await sleep(SETTLE_INTERVAL_MS, signal);
  }
}

/** Resolves with the settled placement, or rejects with an ExportStageError. */
export async function waitForStageReady(
  editor: Editor,
  host: HTMLElement,
  options: { fontFamily?: string; timeouts?: Partial<StageTimeouts> } = {},
): Promise<Placement> {
  const timeouts = { ...STAGE_TIMEOUTS, ...options.timeouts };
  const abort = new AbortController();
  try {
    const images = watchImages(host, abort.signal);
    // ensureLoaded swallows a failed load: the screen falls back too.
    const fonts = Promise.all(
      fontFamiliesIn(editor.state.doc, options.fontFamily).map(ensureLoaded),
    ).then(() => document.fonts?.ready);
    await within(fonts, timeouts.fonts, 'fonts', 'Fonts did not load in time');
    await within(
      images.settle(),
      timeouts.images,
      'images',
      'Images did not load in time',
    );
    return await within(
      settledPlacement(editor, images.pending, abort.signal),
      timeouts.layout,
      'timeout',
      'The page layout did not settle in time',
    );
  } finally {
    abort.abort();
  }
}
