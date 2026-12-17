import type { EditorState } from '@tiptap/pm/state';
import { DEFAULT_TAB_ID } from '../../components/tabs/utils/tab-utils';
import { nameFormatter } from '../../utils/helpers';
import { getCommentMarkRange, type IComment } from '../comment/comment';
import {
  resolveCommentAnchorRangeInState,
  type CommentAnchor,
} from '../comment/comment-decoration-plugin';
import type { DocxThread } from './index';

const author = (comment: IComment) =>
  nameFormatter(comment.displayName || comment.username || 'Unknown author');

// The host adds commentIndex when a thread/reply has been posted. A local
// queued comment (or a draft) is not part of this portable copy.
const posted = (comment: IComment) =>
  !comment.deleted && !comment.isSuggestion && comment.commentIndex != null;

export function collectDocxThreads(
  state: EditorState,
  comments: IComment[],
  anchors: CommentAnchor[],
  activeTabId: string,
): DocxThread[] {
  const byId = new Map(anchors.map((anchor) => [anchor.id, anchor]));
  return comments.flatMap((comment) => {
    if (
      !comment.id ||
      !posted(comment) ||
      (comment.tabId || DEFAULT_TAB_ID) !== activeTabId
    ) {
      return [];
    }
    const anchor = byId.get(comment.id);
    const range = anchor
      ? !anchor.deleted &&
        !anchor.isDraft &&
        resolveCommentAnchorRangeInState(anchor, state)
      : comment.selectedContent
        ? getCommentMarkRange(state, comment.id)
        : null;
    if (!range) return [];
    return [
      {
        author: author(comment),
        text: comment.content ?? '',
        replies: (comment.replies ?? []).filter(posted).map((reply) => ({
          author: author(reply),
          text: reply.content ?? '',
        })),
        resolved: comment.resolved,
        range,
      },
    ];
  });
}
