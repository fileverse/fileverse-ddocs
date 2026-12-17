import type { EditorState } from '@tiptap/pm/state';
import { initProseMirrorDoc } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import {
  DEFAULT_TAB_ID,
  getTabHeadingLevel,
  type Tab,
} from '../../components/tabs/utils/tab-utils';
import { normalizeTabTitle } from '../../export-stage/print-all-tabs';
import { nameFormatter } from '../../utils/helpers';
import { getCommentMarkRange, type IComment } from '../comment/comment';
import {
  resolveCommentAnchorRangeInState,
  resolveCommentAnchorRange,
  type CommentAnchor,
} from '../comment/comment-decoration-plugin';
import type { DocxTab, DocxThread } from './index';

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
  return collectThreads(state, comments, anchors, activeTabId, (anchor) =>
    resolveCommentAnchorRangeInState(anchor, state),
  );
}

function collectThreads(
  state: Pick<EditorState, 'doc'>,
  comments: IComment[],
  anchors: CommentAnchor[],
  activeTabId: string,
  resolveAnchor: (anchor: CommentAnchor) => DocxThread['range'] | null,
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
      ? !anchor.deleted && !anchor.isDraft && resolveAnchor(anchor)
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

export function collectDocxTabs(
  state: EditorState,
  ydoc: Y.Doc,
  tabs: Tab[],
  comments: IComment[] = [],
  anchors: CommentAnchor[] = [],
  activeTabId?: string,
): DocxTab[] {
  // Copy Yjs item IDs for comment resolution without letting schema conversion
  // normalize or delete nodes in the synced document.
  const snapshot = new Y.Doc({ gc: false });
  try {
    Y.applyUpdate(snapshot, Y.encodeStateAsUpdate(ydoc));
    return tabs.map((tab) => {
      const heading = {
        text: normalizeTabTitle(tab.name),
        level: getTabHeadingLevel(tab),
      };
      if (tab.id === activeTabId) {
        return {
          doc: state.doc,
          heading,
          threads: collectDocxThreads(state, comments, anchors, tab.id),
        };
      }
      const fragment = snapshot.getXmlFragment(tab.id);
      const { doc, mapping } = initProseMirrorDoc(fragment, state.schema);
      return {
        doc,
        heading,
        threads: collectThreads({ doc }, comments, anchors, tab.id, (anchor) =>
          resolveCommentAnchorRange(
            anchor,
            snapshot,
            fragment,
            mapping,
            doc.content.size,
          ),
        ),
      };
    });
  } finally {
    snapshot.destroy();
  }
}
