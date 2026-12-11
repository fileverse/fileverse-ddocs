import { useCallback, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/core';
import type * as Y from 'yjs';
import {
  getTabListFromNodes,
  getTabsYdocNodes,
} from '../components/tabs/utils/tab-utils';

// Every tab's editor is bound to the same Y.Doc, so any of them finds it.
const ydocOf = (editor: Editor | null): Y.Doc | null =>
  editor?.extensionManager.extensions.find(
    (extension) => extension.name === 'collaboration',
  )?.options?.document ?? null;

/**
 * How many tabs the editor's document has, subtabs included, kept current as
 * tabs are added and removed. 0 while there is no editor or no tab yet.
 */
export const useTabCount = (editor: Editor | null): number => {
  const ydoc = ydocOf(editor);

  const subscribe = useCallback(
    (notify: () => void) => {
      if (!ydoc) return () => {};
      const { order, nameById, deletedById, parentById } =
        getTabsYdocNodes(ydoc);
      const roots = [order, nameById, deletedById, parentById];
      roots.forEach((root) => root.observe(notify));
      return () => roots.forEach((root) => root.unobserve(notify));
    },
    [ydoc],
  );

  const getCount = useCallback(
    () => (ydoc ? getTabListFromNodes(getTabsYdocNodes(ydoc)).length : 0),
    [ydoc],
  );

  return useSyncExternalStore(subscribe, getCount, getCount);
};
