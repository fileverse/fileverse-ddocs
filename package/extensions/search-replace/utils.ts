import type { Editor } from '@tiptap/core';
import { FindAndReplacePluginKey } from '@tiptap/extension-find-and-replace';
import { useSearchReplaceStore } from '../../stores/search-replace-store';

// Whitespace-only terms find nothing, as before the engine swap.
export function applySearchTerm(editor: Editor, term: string) {
  if (term.trim() === '') {
    editor.commands.clearSearch();
    return;
  }
  editor.commands.setSearchTerm(term);
  if (editor.storage.findAndReplace.results.length === 0) return;
  // The popover already shows match 1, so mark it visited: the first Enter
  // then moves to match 2 instead of staying put.
  editor.view.dispatch(
    editor.state.tr.setMeta(FindAndReplacePluginKey, { currentIndex: 0 }),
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
  const { getState, setState } = useSearchReplaceStore;
  const prevSearchTerm = getState().searchTerm;

  if (selectedText === '') {
    applySearchTerm(editor, prevSearchTerm);
  } else {
    setState({
      searchTerm: selectedText,
    });
    applySearchTerm(editor, selectedText);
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
