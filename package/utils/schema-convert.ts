import { getSchema } from '@tiptap/core';
import * as Y from 'yjs';
import { v4 as uuidv4 } from 'uuid';
import { BLOCK_ID_ATTR, BLOCK_ID_TYPES } from '../extensions/block-id';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';

let v2MarkNames: Set<string> | null = null;
const getV2MarkNames = () => {
  v2MarkNames ??= new Set(
    Object.keys(getSchema(getHeadlessExtensions({ schemaVersion: 2 })).marks),
  );
  return v2MarkNames;
};

type DeltaOp = { insert: unknown; attributes?: Record<string, unknown> };

// y-tiptap drops a whole text run when one of its marks is unknown, so
// strip just those marks and keep the text.
const stripUnknownMarks = (
  node: Y.XmlFragment | Y.XmlElement,
  known: Set<string>,
) => {
  node.toArray().forEach((child) => {
    if (child instanceof Y.XmlElement) {
      stripUnknownMarks(child, known);
      return;
    }
    if (!(child instanceof Y.XmlText)) return;
    let index = 0;
    (child.toDelta() as DeltaOp[]).forEach((op) => {
      const length = typeof op.insert === 'string' ? op.insert.length : 1;
      const unknown = Object.keys(op.attributes ?? {}).filter(
        (name) => !known.has(name),
      );
      if (unknown.length > 0) {
        child.format(
          index,
          length,
          Object.fromEntries(unknown.map((name) => [name, null])),
        );
      }
      index += length;
    });
  });
};

const isDBlock = (node: unknown): node is Y.XmlElement =>
  node instanceof Y.XmlElement && node.nodeName === 'dBlock';

// Replaces every dBlock under `parent` with copies of its children, the
// Yjs-level counterpart of unwrapDBlocksInJSON. An empty one becomes an
// empty paragraph.
const unwrapDBlocks = (parent: Y.XmlFragment | Y.XmlElement): boolean => {
  let changed = false;
  let index = 0;
  while (index < parent.length) {
    const child = parent.get(index);
    if (isDBlock(child)) {
      const children = child.toArray().map((c) => c.clone()) as Array<
        Y.XmlElement | Y.XmlText
      >;
      parent.delete(index, 1);
      parent.insert(
        index,
        children.length > 0 ? children : [new Y.XmlElement('paragraph')],
      );
      changed = true;
      continue;
    }
    if (child instanceof Y.XmlElement && unwrapDBlocks(child)) changed = true;
    index += 1;
  }
  return changed;
};

// Content written straight to Yjs gets no ids from the editor (remote
// changes are skipped), so stamp them like the JSON path would.
const assignBlockIds = (fragment: Y.XmlFragment) => {
  fragment.toArray().forEach((node) => {
    if (
      node instanceof Y.XmlElement &&
      BLOCK_ID_TYPES.includes(node.nodeName) &&
      !node.getAttribute(BLOCK_ID_ATTR)
    ) {
      node.setAttribute(BLOCK_ID_ATTR, uuidv4());
    }
  });
};

/**
 * Rewrites one tab's v1 (dBlock) body as flat v2 blocks, in place. Works on
 * the Yjs nodes directly, so one node the schema no longer has is dropped
 * alone by the live editor, as in v1, instead of emptying the tab.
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
  doc.transact(() => {
    if (!unwrapDBlocks(fragment)) return;
    assignBlockIds(fragment);
    stripUnknownMarks(fragment, getV2MarkNames());
  });
};
