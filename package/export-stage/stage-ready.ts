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

function imagesSettled(host: HTMLElement, signal: AbortSignal) {
  const pending = [...host.querySelectorAll('img')].filter((i) => !i.complete);
  return Promise.all(
    pending.map(
      (img) =>
        new Promise<void>((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true, signal });
          img.addEventListener('error', done, { once: true, signal });
        }),
    ),
  );
}

const placementKey = (p: Placement) =>
  p.pageStarts.map((s) => `${s.pos}:${s.kind}`).join(',');

async function settledPlacement(
  editor: Editor,
  signal: AbortSignal,
): Promise<Placement> {
  const pagination = editor.storage.pagination;
  let previous: string | null = null;
  for (;;) {
    const placement = pagination.flush();
    if (!placement || pagination.failed) {
      throw new ExportStageError('layout', 'The page layout pass failed');
    }
    const key = placementKey(placement);
    if (key === previous && pagination.isIdle()) return placement;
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
    // Listen now, so an image that settles while fonts load is not missed.
    const images = imagesSettled(host, abort.signal);
    // ensureLoaded swallows a failed load: the screen falls back too.
    const fonts = Promise.all(
      fontFamiliesIn(editor.state.doc, options.fontFamily).map(ensureLoaded),
    ).then(() => document.fonts?.ready);
    await within(fonts, timeouts.fonts, 'fonts', 'Fonts did not load in time');
    await within(
      images,
      timeouts.images,
      'images',
      'Images did not load in time',
    );
    return await within(
      settledPlacement(editor, abort.signal),
      timeouts.layout,
      'timeout',
      'The page layout did not settle in time',
    );
  } finally {
    abort.abort();
  }
}
