import { isChangeOrigin } from '@tiptap/extension-collaboration';
import UpstreamFindAndReplace, {
  FindAndReplacePluginKey,
} from '@tiptap/extension-find-and-replace';
import type { Fragment } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';

// Where the text at from..to of `before` starts in `after`, or null when the
// change touched it. Narrows to the range that differs, then into the child
// holding the text while that range still spans it.
function mapThroughDiff(
  before: Fragment,
  after: Fragment,
  from: number,
  to: number,
): number | null {
  const start = before.findDiffStart(after);
  const ends = before.findDiffEnd(after);
  if (start === null || !ends) return from;
  // A repeated character makes the two scans overlap.
  const overlap = Math.max(0, start - Math.min(ends.a, ends.b));
  const endA = ends.a + overlap;
  const endB = ends.b + overlap;
  if (to <= start) return from;
  if (from >= endA) return from + endB - endA;
  if (before.childCount !== after.childCount) return null;

  let offset = 0;
  let otherOffset = 0;
  for (let i = 0; i < before.childCount; i++) {
    const child = before.child(i);
    const other = after.child(i);
    if (from > offset && to < offset + child.nodeSize) {
      if (child.isLeaf || child.type !== other.type) return null;
      const inner = mapThroughDiff(
        child.content,
        other.content,
        from - offset - 1,
        to - offset - 1,
      );
      return inner === null ? null : otherOffset + 1 + inner;
    }
    offset += child.nodeSize;
    otherOffset += other.nodeSize;
  }
  return null;
}

// y-tiptap applies a remote change by replacing the whole changed block, so
// the engine cannot map the current match through it and jumps to the first
// match after that block. Put it back.
const pinCurrentMatch = new Plugin({
  key: new PluginKey('findAndReplacePin'),
  appendTransaction(trs, oldState, newState) {
    if (!trs.some((tr) => tr.docChanged && isChangeOrigin(tr))) return null;
    const before = FindAndReplacePluginKey.getState(oldState);
    const after = FindAndReplacePluginKey.getState(newState);
    if (!before || !after || before.currentIndex === null) return null;

    const was = before.results[before.currentIndex];
    const from = mapThroughDiff(
      oldState.doc.content,
      newState.doc.content,
      was.from,
      was.to,
    );
    const index = after.results.findIndex((result) => result.from === from);
    if (index === -1) return null;
    // The engine also forgets that the match was visited; the meta restores it.
    const kept =
      index === after.currentIndex &&
      after.currentResultVisited === before.currentResultVisited;
    return kept
      ? null
      : newState.tr.setMeta(FindAndReplacePluginKey, { currentIndex: index });
  },
});

// The package owns the highlight CSS; the popover debounces itself.
export const FindAndReplace = UpstreamFindAndReplace.extend({
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), pinCurrentMatch];
  },
}).configure({ injectCSS: false, searchDebounceMs: 0 });
