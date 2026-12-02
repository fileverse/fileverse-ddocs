import type { AnyExtension } from '@tiptap/core';
import { defaultExtensions } from '../extensions/default-extension';
import { PageBreak } from '../extensions/page-break';
import { Pagination } from '../extensions/pagination';
import { CommentExtension as Comment } from '../extensions/comment';
import customTextInputRules from '../extensions/customTextInputRules';
import type { DdocProps } from '../types';

/**
 * The extension set for a doc with no live editor (folder view, preview): the
 * headless nodes and marks plus the comment mark and Pagination, with no
 * Collaboration and no live callbacks.
 */
export function buildHeadlessStageExtensions(options: {
  schemaVersion: 1 | 2;
  ipfsImageFetchFn?: DdocProps['ipfsImageFetchFn'];
  fetchV1ImageFn?: DdocProps['fetchV1ImageFn'];
}): AnyExtension[] {
  const { schemaVersion, ipfsImageFetchFn, fetchV1ImageFn } = options;
  return [
    ...defaultExtensions({
      onError: () => null,
      schemaVersion,
      ipfsImageFetchFn,
      fetchV1ImageFn,
    }).filter((extension) => extension.name !== 'characterCount'),
    customTextInputRules,
    PageBreak,
    Pagination,
    Comment.configure({ HTMLAttributes: { class: 'inline-comment' } }),
  ] as unknown as AnyExtension[];
}
