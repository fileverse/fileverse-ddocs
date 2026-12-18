import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { writeJSONContentToYjsField } from '../hooks/use-headless-editor';

const hasTopLevelDBlock = (fragment: Y.XmlFragment): boolean =>
  fragment
    .toArray()
    .some(
      (child) => child instanceof Y.XmlElement && child.nodeName === 'dBlock',
    );

/**
 * Rewrites one tab's v1 (dBlock) body as flat v2 blocks, in place, through
 * the same unwrap path templates use. For docs that are not bound to an
 * editor (a scratch copy); a bound v2 editor would delete the dBlocks first.
 */
export const convertTabFragmentToSchema = (
  doc: Y.Doc,
  tabId: string,
  schemaVersion: number,
): void => {
  if (schemaVersion < 2) {
    throw new Error('Converting a tab to the v1 schema is not supported');
  }
  const fragment = doc.getXmlFragment(tabId);
  if (!hasTopLevelDBlock(fragment)) return;

  const content = yXmlFragmentToProsemirrorJSON(fragment) as JSONContent;
  doc.transact(() => {
    fragment.delete(0, fragment.length);
    writeJSONContentToYjsField({
      content,
      field: tabId,
      schemaVersion,
      ydoc: doc,
    });
  });
};
