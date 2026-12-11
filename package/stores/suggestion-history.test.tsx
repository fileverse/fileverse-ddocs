import { Editor } from '@tiptap/react';
import { act, render } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { IComment } from '../extensions/comment';
import {
  CommentDecorationExtension,
  createCommentAnchorFromEditor,
  createCommentAnchorPointFromEditor,
  type CommentAnchor,
} from '../extensions/comment/comment-decoration-plugin';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { createCommentStore } from './comment-store';
import { CommentStoreProvider } from './comment-store-provider';

describe('Undo an accepted suggestion', () => {
  it.each([
    {
      schemaVersion: 1,
      suggestionType: 'replace',
      accepted: 'Budget is final.',
    },
    {
      schemaVersion: 2,
      suggestionType: 'add',
      accepted: 'Budget is draft final.',
    },
  ] as const)(
    'reopens the same $suggestionType suggestion in schema v$schemaVersion',
    ({ schemaVersion, suggestionType, accepted }) => {
      const ydoc = new Y.Doc();
      const commentAnchorsRef = { current: [] as CommentAnchor[] };
      const storeApiRef = {
        current: null as ReturnType<typeof createCommentStore> | null,
      };
      const editor = new Editor({
        extensions: [
          ...getHeadlessExtensions({ ydoc, schemaVersion }),
          CommentDecorationExtension.configure({
            getAnchors: () => commentAnchorsRef.current,
            getActiveCommentId: () => null,
          }),
        ],
        textDirection: 'auto',
      });

      editor.commands.setContent('<p>Budget is draft.</p>');
      let from = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText) from = pos + node.text!.indexOf('draft');
      });
      const to = from + 'draft'.length;
      const isAdd = suggestionType === 'add';
      const anchor = isAdd
        ? createCommentAnchorPointFromEditor(editor, to)!
        : createCommentAnchorFromEditor(editor, from, to)!;
      const comment: IComment = {
        id: 'suggestion-1',
        createdAt: new Date(),
        username: 'author',
        isSuggestion: true,
        suggestionType,
        suggestedContent: isAdd ? ' final' : 'final',
        originalContent: isAdd ? '' : 'draft',
        resolved: false,
        replies: [{ id: 'reply-1', content: 'Keep this reply' }],
      };
      commentAnchorsRef.current = [
        {
          ...anchor,
          ...comment,
          id: 'suggestion-1',
          deleted: false,
          resolved: false,
        },
      ];

      function Host() {
        const [comments, setComments] = useState([comment]);
        const setResolved = (id: string, resolved: boolean) =>
          setComments((current) =>
            current.map((entry) =>
              entry.id === id ? { ...entry, resolved } : entry,
            ),
          );

        return (
          <CommentStoreProvider
            editor={editor}
            ydoc={ydoc}
            commentAnchorsRef={commentAnchorsRef}
            storeApiRef={storeApiRef}
            initialComments={comments}
            activeCommentId={null}
            activeTabId="default"
            username="owner"
            setActiveCommentId={() => {}}
            focusCommentWithActiveId={() => {}}
            onResolveComment={(id) => setResolved(id, true)}
            onUnresolveComment={(id) => setResolved(id, false)}
            ensResolutionUrl=""
            isDDocOwner
          >
            {null}
          </CommentStoreProvider>
        );
      }

      const mounted = render(<Host />);
      const store = storeApiRef.current!;
      const thread = () => store.getState().tabComments[0];
      const preview = () =>
        editor.view.dom.querySelector('.suggestion-add')?.textContent?.trim();

      try {
        act(() => {
          store.getState().acceptSuggestion('suggestion-1');
          editor.commands.insertContentAt(
            editor.state.selection.$from.end(),
            ' Note',
          );
        });
        expect(editor.state.doc.textContent).toBe(accepted + ' Note');
        expect(thread().resolved).toBe(true);
        expect(preview()).toBeUndefined();

        act(() => {
          editor.commands.undo();
        });
        expect(editor.state.doc.textContent).toBe(accepted);
        expect(thread().resolved).toBe(true);

        act(() => {
          editor.commands.undo();
        });
        expect(editor.state.doc.textContent).toBe('Budget is draft.');
        expect(thread()).toMatchObject({
          id: 'suggestion-1',
          resolved: false,
          replies: [{ id: 'reply-1', content: 'Keep this reply' }],
        });
        expect(preview()).toBe('final');

        act(() => {
          editor.commands.redo();
        });
        expect(editor.state.doc.textContent).toBe(accepted);
        expect(thread().resolved).toBe(true);
        expect(preview()).toBeUndefined();
      } finally {
        mounted.unmount();
        editor.destroy();
        ydoc.destroy();
      }
    },
  );
});
