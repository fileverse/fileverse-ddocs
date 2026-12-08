import type { Editor } from '@tiptap/core';
import { FindAndReplacePluginKey } from '@tiptap/extension-find-and-replace';
import { useSearchReplaceStore } from '../../stores/search-replace-store';
import { scrollIntoView } from '../../utils/get-editor-scroll-container';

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

export function scrollToCurrentMatch(editor: Editor) {
  const search = editor.storage.findAndReplace;
  if (!search || search.currentIndex === null) return;
  const current = search.results[search.currentIndex];
  if (!current) return;

  const { node } = editor.view.domAtPos(current.from);
  if (node instanceof HTMLElement) {
    scrollIntoView({
      el: node,
      editorRoot: editor.view.dom as HTMLElement,
      isNativeMobile: false,
    });
  }
}

export function setShowReplacePopoverWithData(
  editor: Editor,
  meta?: {
    withReplaceOpen: boolean;
  },
) {
  const { from, to } = editor.state.selection;

  const selectedText = editor.state.doc.textBetween(from, to, ' ');
  const { getState, setState } = useSearchReplaceStore;

  if (selectedText !== '') {
    setState({
      searchTerm: selectedText,
    });
  }
  // A selected match becomes the current one, where it is. Otherwise opening
  // shows match 1, and Cmd+F while find is already open keeps your place.
  const opening = !getState().showSearchReplacePopover;
  syncFindState(editor, opening);
  const results = FindAndReplacePluginKey.getState(editor.state)?.results ?? [];
  const selected = results.findIndex((r) => r.from === from && r.to === to);
  if (selected !== -1) {
    editor.view.dispatch(
      editor.state.tr.setMeta(FindAndReplacePluginKey, {
        currentIndex: selected,
      }),
    );
  } else if (opening) {
    scrollToCurrentMatch(editor);
  }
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
