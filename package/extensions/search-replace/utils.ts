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

// The one place the popover's state is pushed into an editor.
export function syncFindState(editor: Editor) {
  const { searchTerm, replaceTerm, wholeWord } =
    useSearchReplaceStore.getState();
  editor.commands.setWholeWord(wholeWord);
  editor.commands.setReplaceTerm(replaceTerm);
  applySearchTerm(editor, searchTerm);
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
