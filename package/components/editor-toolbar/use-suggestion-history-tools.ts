import { type Editor, useEditorState } from '@tiptap/react';
import {
  findDraftAtEditorCursor,
  useCommentStoreOptional,
} from '../../stores/comment-store';

export function useSuggestionHistoryTools(editor: Editor | null) {
  const drafts = useCommentStoreOptional((state) =>
    editor ? state.drafts : undefined,
  );
  const caret = useCommentStoreOptional((state) =>
    editor ? state.suggestionCaret : undefined,
  );
  const undoSuggestion = useCommentStoreOptional(
    (state) => state.undoLastKeystrokeInActiveDraft,
  );
  const canRedoSuggestion = useCommentStoreOptional(
    (state) => Boolean(editor) && state.suggestionRedoStack.length > 0,
  );
  const redoSuggestion = useCommentStoreOptional(
    (state) => state.redoSuggestionDraftEdit,
  );
  // Drafts update independently of editor transactions. Recompute after
  // changes to either the draft store or the editor selection.
  const suggestionSelection = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null;
      const { from, to } = editor.state.selection;
      return [from, to];
    },
  });
  const canUndoSuggestion = Boolean(
    suggestionSelection &&
      editor &&
      drafts &&
      findDraftAtEditorCursor(drafts, editor.state, caret),
  );
  return [
    {
      icon: 'Undo',
      title: 'Undo',
      onClick: undoSuggestion,
      isActive: canUndoSuggestion,
    },
    {
      icon: 'Redo',
      title: 'Redo',
      onClick: redoSuggestion,
      isActive: Boolean(canRedoSuggestion),
    },
  ];
}
