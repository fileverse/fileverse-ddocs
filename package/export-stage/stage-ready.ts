import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Placement } from '../extensions/pagination/place';
import { ensureLoaded } from '../utils/font-loader';
import { STAGE_FAILED_ATTR, STAGE_PENDING_ATTR } from './stage-pending-attr';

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
// Node views whose height arrives late (secure images, mermaid, tweets) mark
// themselves pending, and a secure image that gave up marks itself failed.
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
    ) || host.querySelector(`[${STAGE_PENDING_ATTR}]`) !== null;
  const assertNoFailure = () => {
    if (host.querySelector(`[${STAGE_FAILED_ATTR}]`)) {
      throw new ExportStageError('images', 'A secure image failed to load');
    }
  };
  const settle = () =>
    new Promise<void>((resolve) => {
      if (!pending()) return resolve();
      const check = () => {
        if (!pending()) resolve();
      };
      listen(check);
      const observer = new MutationObserver(check);
      observer.observe(host, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [STAGE_PENDING_ATTR, STAGE_FAILED_ATTR],
      });
      signal.addEventListener('abort', () => observer.disconnect(), {
        once: true,
      });
    });
  return { pending, settle, assertNoFailure };
}

const placementKey = (p: Placement) =>
  p.pageStarts.map((s) => `${s.pos}:${s.kind}`).join(',');

async function settledPlacement(
  editor: Editor,
  images: ReturnType<typeof watchImages>,
  signal: AbortSignal,
): Promise<Placement> {
  const pagination = editor.storage.pagination;
  let previous: string | null = null;
  for (;;) {
    images.assertNoFailure();
    const placement = pagination.flush({ force: true });
    if (!placement || pagination.failed) {
      throw new ExportStageError('layout', 'The page layout pass failed');
    }
    const key = placementKey(placement);
    // Layout can start loading faces that fonts.ready did not wait for.
    if (
      key === previous &&
      pagination.isIdle() &&
      !images.pending() &&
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
  options: {
    fontFamily?: string;
    timeouts?: Partial<StageTimeouts>;
    signal?: AbortSignal;
  } = {},
): Promise<Placement> {
  const { signal } = options;
  signal?.throwIfAborted();
  const timeouts = { ...STAGE_TIMEOUTS, ...options.timeouts };
  const abort = new AbortController();
  let onOuterAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return;
    onOuterAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onOuterAbort, { once: true });
  });
  const ready = async () => {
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
    images.assertNoFailure();
    return within(
      settledPlacement(editor, images, abort.signal),
      timeouts.layout,
      'timeout',
      'The page layout did not settle in time',
    );
  };
  try {
    return await Promise.race([ready(), aborted]);
  } finally {
    abort.abort();
    if (onOuterAbort) signal?.removeEventListener('abort', onOuterAbort);
  }
}
