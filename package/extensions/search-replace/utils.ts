import type { Editor } from '@tiptap/core';
import { FindAndReplacePluginKey } from '@tiptap/extension-find-and-replace';
import { useSearchReplaceStore } from '../../stores/search-replace-store';

// Whitespace-only terms find nothing, as before the engine swap.
const cleanTerm = (term: string) => (term.trim() === '' ? '' : term);

// For a term the popover then scrolls to: match 1 counts as visited, so the
// first Enter moves to match 2.
export function applySearchTerm(editor: Editor, term: string) {
  editor.view.dispatch(
    editor.state.tr.setMeta(FindAndReplacePluginKey, {
      searchTerm: cleanTerm(term),
      currentIndex: 0,
    }),
  );
}

// Pushes the popover's whole state into an editor as one transaction, so one
// search. Pass `shown` when the caller scrolls to match 1 (see above).
export function syncFindState(editor: Editor, shown = false) {
  const store = useSearchReplaceStore.getState();
  const next = {
    searchTerm: cleanTerm(store.searchTerm),
    replaceTerm: store.replaceTerm,
    wholeWord: store.wholeWord,
  };
  const now = FindAndReplacePluginKey.getState(editor.state);
  const unchanged =
    now?.searchTerm === next.searchTerm &&
    now.replaceTerm === next.replaceTerm &&
    now.wholeWord === next.wholeWord;
  if (unchanged && !shown) return;
  editor.view.dispatch(
    editor.state.tr.setMeta(FindAndReplacePluginKey, {
      ...next,
      ...(shown && { currentIndex: 0 }),
    }),
  );
}

export function setShowReplacePopoverWithData(
  editor: Editor,
  meta?: {
    withReplaceOpen: boolean;
  },
) {
  const { from, to } = editor.state.selection;

  const selectedText = editor.state.doc.textBetween(from, to, ' ');
  const { setState } = useSearchReplaceStore;

  if (selectedText !== '') {
    setState({
      searchTerm: selectedText,
    });
  }
  syncFindState(editor);
  if (meta?.withReplaceOpen) {
    setState({
      showSearchReplacePopover: true,
      showReplace: true,
    });
  } else {
    setState({
      showSearchReplacePopover: true,
    });
  }
}
