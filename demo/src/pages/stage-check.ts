import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import {
  mountExportStage,
  type ExportStage,
} from '../../../package/export-stage/export-stage';
import { readMermaidViews } from '../../../package/export-stage/stage-mermaid-views';
import { readTweetHeights } from '../../../package/export-stage/stage-tweet-heights';
import {
  recordVisibleChanges,
  type VisibleChangeReport,
} from '../../../package/export-stage/visible-change';
import { SPACER_CLASS } from '../../../package/extensions/pagination/collect-leaves';
import { SPACER_HEADER_CLASS } from '../../../package/extensions/pagination/spacers';
import { getEditorScrollContainer } from '../../../package/utils/get-editor-scroll-container';
import { extensionsWithoutCollaboration } from '../../../package/utils/helpers';
import { getZoomScale } from '../../../package/utils/zoom';
import type { PagesDebugDeps } from './pages-debug';

export type PageStartLike = { pos: number; kind: string };

export type StageCheckResult = {
  ok: boolean;
  pages: { live: number; stage: number };
  docSize: { live: number; stage: number };
  firstMismatch: null | {
    page: number;
    live: { pos: number; kind: string; text: string } | null;
    stage: { pos: number; kind: string; text: string } | null;
  };
  firstHeightDiff: null | {
    index: number;
    type: string;
    live: number;
    stage: number;
  };
  visible: VisibleChangeReport;
  // Live box, scroll and page starts: unchanged from before the mount.
  live: { ok: boolean; rect: boolean; scroll: boolean; placement: boolean };
  yjsUnchanged: boolean;
  mountMs: number;
};

// Teardown effects land late: the outline at rAF + 100 ms, Pagination's
// debounce at 300 ms, scroll events on the next frame.
const LATE_EFFECTS_MS = 500;

export function comparePlacements(
  live: { pageStarts: PageStartLike[] },
  stage: { pageStarts: PageStartLike[] },
): { ok: boolean; firstMismatch: number | null } {
  const count = Math.max(live.pageStarts.length, stage.pageStarts.length);
  for (let i = 0; i < count; i += 1) {
    const a = live.pageStarts[i];
    const b = stage.pageStarts[i];
    if (!a || !b || a.pos !== b.pos || a.kind !== b.kind) {
      return { ok: false, firstMismatch: i };
    }
  }
  return { ok: true, firstMismatch: null };
}

const startAt = (doc: ProseMirrorNode, start?: PageStartLike) =>
  start
    ? {
        pos: start.pos,
        kind: start.kind,
        text: doc
          .textBetween(
            start.pos,
            Math.min(start.pos + 200, doc.content.size),
            ' ',
          )
          .trim()
          .slice(0, 40),
      }
    : null;

// A v1 top-level node is a dBlock; its first child names what it holds.
const typeOf = (node: ProseMirrorNode) =>
  node.type.name === 'dBlock'
    ? (node.firstChild?.type.name ?? 'dBlock')
    : node.type.name;

type LiveReading = { rect: number[]; scroll: number[]; placement: string };

const readLive = (
  dom: HTMLElement,
  scroller: HTMLElement | null,
  placement: { pageStarts: PageStartLike[] } | null,
): LiveReading => {
  const r = dom.getBoundingClientRect();
  return {
    rect: [r.x, r.y, r.width, r.height],
    scroll: [scroller?.scrollHeight ?? 0, scroller?.scrollTop ?? 0],
    placement:
      placement?.pageStarts.map((s) => `${s.pos}:${s.kind}`).join(',') ?? '',
  };
};

const near = (a: number[], b: number[]) =>
  a.every((value, i) => Math.abs(value - b[i]) <= 0.5);

const compareLive = (
  before: LiveReading,
  after: LiveReading,
): StageCheckResult['live'] => {
  const rect = near(before.rect, after.rect);
  const scroll = near(before.scroll, after.scroll);
  const placement = before.placement === after.placement;
  return { ok: rect && scroll && placement, rect, scroll, placement };
};

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function waitForLateEffects() {
  await nextFrame();
  await nextFrame();
  await new Promise((resolve) => setTimeout(resolve, LATE_EFFECTS_MS));
}

// In-text spacers and table spacer rows; a repeated header clone is content.
const SPACERS = `.${SPACER_CLASS}:not(.${SPACER_HEADER_CLASS})`;

// The engine's spacers are judged by the page starts, so compare content only.
const contentHeightAt = (view: EditorView, pos: number, scale: number) => {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return null;
  let height = dom.getBoundingClientRect().height;
  dom.querySelectorAll(SPACERS).forEach((spacer) => {
    height -= spacer.getBoundingClientRect().height;
  });
  return height / scale;
};

function findHeightDiff(
  live: EditorView,
  stage: EditorView,
): StageCheckResult['firstHeightDiff'] {
  const scale = getZoomScale(live.dom);
  const liveDoc = live.state.doc;
  const stageDoc = stage.state.doc;
  const count = Math.min(liveDoc.childCount, stageDoc.childCount);
  let livePos = 0;
  let stagePos = 0;
  for (let index = 0; index < count; index += 1) {
    const liveHeight = contentHeightAt(live, livePos, scale);
    const stageHeight = contentHeightAt(stage, stagePos, 1);
    if (
      liveHeight !== null &&
      stageHeight !== null &&
      Math.abs(liveHeight - stageHeight) > 0.5
    ) {
      return {
        index,
        type: typeOf(liveDoc.child(index)),
        live: Math.round(liveHeight * 10) / 10,
        stage: Math.round(stageHeight * 10) / 10,
      };
    }
    livePos += liveDoc.child(index).nodeSize;
    stagePos += stageDoc.child(index).nodeSize;
  }
  return null;
}

// Lays the open tab out again on an export stage and compares page starts.
// Rejects with the stage's ExportStageError when the stage fails to mount.
export async function runStageCheck(
  deps: PagesDebugDeps,
): Promise<StageCheckResult | null> {
  const editor = deps.getEditor();
  const styling = deps.getStyling();
  const pagination = editor?.storage.pagination;
  if (
    !editor ||
    editor.isDestroyed ||
    styling?.pageSetup?.mode !== 'pages' ||
    !pagination
  ) {
    return null;
  }

  const scroller = getEditorScrollContainer({ targetElement: editor.view.dom });
  const recorder = recordVisibleChanges({ scroller });
  const ydoc = deps.getYdoc?.() ?? null;
  // Counted, not compared: a state vector does not show a write that only deletes.
  let yjsUpdates = 0;
  const onUpdate = () => (yjsUpdates += 1);
  ydoc?.on('update', onUpdate);
  let liveBefore: LiveReading | null = null;
  let stage: ExportStage | undefined;
  let visible: VisibleChangeReport;
  let checked: Omit<
    StageCheckResult,
    'visible' | 'ok' | 'live' | 'yjsUnchanged'
  > | null = null;
  let placementsMatch = false;
  try {
    const live = pagination.flush();
    if (live) {
      liveBefore = readLive(editor.view.dom, scroller, live);
      const schemaVersion =
        ydoc?.getMap('ddocMeta').get('schemaVersion') === 2 ? 2 : 1;
      const liveDoc = editor.state.doc;
      const started = performance.now();
      stage = await mountExportStage({
        extensions: extensionsWithoutCollaboration(editor),
        content: editor.getJSON(),
        schemaVersion,
        documentStyling: styling,
        mermaidViews: { blocks: readMermaidViews(editor), fallback: 'preview' },
        tweetHeights: readTweetHeights(editor),
      });
      const mountMs = Math.round(performance.now() - started);

      const stageDoc = stage.editor.state.doc;
      const { ok, firstMismatch } = comparePlacements(live, stage.placement);
      placementsMatch = ok && liveDoc.content.size === stageDoc.content.size;
      checked = {
        pages: {
          live: live.pageStarts.length,
          stage: stage.placement.pageStarts.length,
        },
        docSize: { live: liveDoc.content.size, stage: stageDoc.content.size },
        firstMismatch:
          firstMismatch === null
            ? null
            : {
                page: firstMismatch + 1,
                live: startAt(liveDoc, live.pageStarts[firstMismatch]),
                stage: startAt(
                  stageDoc,
                  stage.placement.pageStarts[firstMismatch],
                ),
              },
        firstHeightDiff: findHeightDiff(editor.view, stage.editor.view),
        mountMs,
      };
    }
  } finally {
    try {
      stage?.destroy();
      if (stage) await waitForLateEffects();
    } finally {
      visible = recorder.stop();
      ydoc?.off('update', onUpdate);
    }
  }
  if (!checked || !liveBefore) return null;
  const live = compareLive(
    liveBefore,
    readLive(editor.view.dom, scroller, pagination.flush()),
  );
  const yjsUnchanged = yjsUpdates === 0;
  const ok =
    placementsMatch &&
    checked.firstHeightDiff === null &&
    visible.ok &&
    live.ok &&
    yjsUnchanged;
  return { ...checked, ok, visible, live, yjsUnchanged };
}
