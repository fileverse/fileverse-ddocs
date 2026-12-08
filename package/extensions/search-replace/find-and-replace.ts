import UpstreamFindAndReplace, {
  FindAndReplacePluginKey,
} from '@tiptap/extension-find-and-replace';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';

// y-tiptap applies a remote change by replacing the whole changed block, so
// the engine cannot map the current match through it and jumps to the first
// match after that block. Put it back.
const pinCurrentMatch = new Plugin({
  key: new PluginKey('findAndReplacePin'),
  appendTransaction(trs, oldState, newState) {
    const isRemoteEdit = trs.some(
      (tr) => tr.docChanged && tr.getMeta(ySyncPluginKey)?.isChangeOrigin,
    );
    if (!isRemoteEdit) return null;
    const before = FindAndReplacePluginKey.getState(oldState);
    const after = FindAndReplacePluginKey.getState(newState);
    if (!before || !after) return null;
    if (before.currentIndex === null || after.results.length === 0) return null;

    const was = before.results[before.currentIndex];
    let index = -1;
    // A match the user navigated to is the selection, which y-tiptap restores.
    if (
      was.from === oldState.selection.from &&
      was.to === oldState.selection.to
    ) {
      const { from, to } = newState.selection;
      index = after.results.findIndex((r) => r.from === from && r.to === to);
    }
    if (index === -1 && after.results.length === before.results.length) {
      index = before.currentIndex;
    }
    if (index === -1 || index === after.currentIndex) return null;
    return newState.tr.setMeta(FindAndReplacePluginKey, {
      currentIndex: index,
    });
  },
});

// The package owns the highlight CSS; the popover debounces itself.
export const FindAndReplace = UpstreamFindAndReplace.extend({
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), pinCurrentMatch];
  },
}).configure({ injectCSS: false, searchDebounceMs: 0 });

export default FindAndReplace;
