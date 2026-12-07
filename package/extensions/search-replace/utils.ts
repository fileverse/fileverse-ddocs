import type { Editor } from '@tiptap/core';
import { useSearchReplaceStore } from '../../stores/search-replace-store';

// Whitespace-only terms find nothing, as before the engine swap.
export function applySearchTerm(editor: Editor, term: string) {
  if (term.trim() === '') editor.commands.clearSearch();
  else editor.commands.setSearchTerm(term);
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
