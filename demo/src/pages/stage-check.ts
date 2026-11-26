import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import {
  mountExportStage,
  type ExportStage,
} from '../../../package/export-stage/export-stage';
import {
  recordVisibleChanges,
  type VisibleChangeReport,
} from '../../../package/export-stage/visible-change';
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
  mountMs: number;
};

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

const heightAt = (view: EditorView, pos: number) => {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom.getBoundingClientRect().height : null;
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
    const liveHeight = heightAt(live, livePos);
    const stageHeight = heightAt(stage, stagePos);
    if (
      liveHeight !== null &&
      stageHeight !== null &&
      Math.abs(liveHeight / scale - stageHeight) > 0.5
    ) {
      return {
        index,
        type: typeOf(liveDoc.child(index)),
        live: Math.round((liveHeight / scale) * 10) / 10,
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

  const recorder = recordVisibleChanges({
    scroller: getEditorScrollContainer({ targetElement: editor.view.dom }),
  });
  let stage: ExportStage | undefined;
  let visible: VisibleChangeReport;
  let checked: Omit<StageCheckResult, 'visible' | 'ok'> | null = null;
  let placementsMatch = false;
  try {
    const live = pagination.flush();
    if (live) {
      const schemaVersion =
        deps.getYdoc?.()?.getMap('ddocMeta').get('schemaVersion') === 2 ? 2 : 1;
      const liveDoc = editor.state.doc;
      const started = performance.now();
      stage = await mountExportStage({
        extensions: extensionsWithoutCollaboration(editor),
        content: editor.getJSON(),
        schemaVersion,
        documentStyling: styling,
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
    } finally {
      visible = recorder.stop();
    }
  }
  if (!checked) return null;
  return { ...checked, ok: placementsMatch && visible.ok, visible };
}
