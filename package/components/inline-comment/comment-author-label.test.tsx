import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { CommentCard, CommentReply } from './comment-card';
import {
  CommentStoreContext,
  createCommentStore,
} from '../../stores/comment-store';

vi.mock('@fileverse/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fileverse/ui')>()),
  DynamicDropdown: ({ content }: { content: ReactNode }) => content,
  PopoverClose: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('./use-ens-status', () => ({
  useEnsStatus: (username?: string) => ({ name: username ?? '', isEns: false }),
}));

describe('comment author labels', () => {
  it('keeps the old label and does not use the new label to grant author actions', () => {
    const store = createCommentStore();
    const username = '0x1234567890abcdef1234567890abcdef12345678';
    store.setState({ username, isDDocOwner: false });
    render(
      <CommentStoreContext.Provider value={store}>
        <CommentCard
          id="old"
          username={username}
          comment="Old comment"
          version="2"
        />
        <CommentCard
          id="new"
          username={username}
          displayName="Test_Handle"
          comment="New comment"
          version="2"
        />
        <CommentReply
          commentId="old"
          replyId="new"
          username={username}
          displayName="Test_Handle"
          reply="New reply"
          createdAt={new Date(0)}
          isLast
        />
      </CommentStoreContext.Provider>,
    );

    expect(screen.getByText('0x123...45678')).not.toBeNull();
    expect(screen.getAllByText('Test_Handle')).toHaveLength(2);
    // Matching the visible label is not enough to manage someone else's reply.
    expect(screen.getByRole('button', { name: 'Delete' })).not.toBeNull();
    act(() => store.setState({ username: 'Test_Handle' }));
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});
