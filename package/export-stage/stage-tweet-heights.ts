import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

// heights[i] is the height the open editor shows for the i-th tweet, in
// document order. A stage reserves it and never fetches the card; a tweet
// without one is laid out as its link alone.
type Entry = { heights: number[]; listeners: Set<() => void> };

// The frame a tweet's link prints in; a stage draws the same one, so a tweet
// with no height given takes the room its printed box needs.
export const TWEET_BOX_PADDING = 24;
const store = new WeakMap<Element, Entry>();

const entryFor = (host: Element) => {
  let entry = store.get(host);
  if (!entry) {
    entry = { heights: [], listeners: new Set() };
    store.set(host, entry);
  }
  return entry;
};

export function setStageTweetHeights(
  host: Element,
  heights: number[] = [],
): void {
  const entry = entryFor(host);
  entry.heights = heights;
  entry.listeners.forEach((listener) => listener());
}

export function getStageTweetHeight(
  host: Element,
  index: number,
): number | undefined {
  return store.get(host)?.heights[index] || undefined;
}

export function subscribeStageTweetHeights(
  host: Element,
  listener: () => void,
): () => void {
  const { listeners } = entryFor(host);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const isTweet = (node: PMNode) => node.type.name === 'embeddedTweet';

// How many tweets start before pos.
export function tweetIndexAt(doc: PMNode, pos: number): number {
  let index = 0;
  doc.descendants((node, nodePos) => {
    if (nodePos >= pos) return false;
    if (isTweet(node)) index += 1;
    return !isTweet(node);
  });
  return index;
}

// The box each tweet takes in the editor's layout: its card in an open
// editor, the reserved box or the link line in a stage.
export function tweetBoxes(editor: Editor): { pos: number; height: number }[] {
  const out: { pos: number; height: number }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!isTweet(node)) return true;
    let el: Node | null = null;
    try {
      el = editor.view.nodeDOM(pos);
    } catch {
      // An editor without a mounted view shows nothing.
    }
    out.push({ pos, height: el instanceof HTMLElement ? el.offsetHeight : 0 });
    return false;
  });
  return out;
}

export function readTweetHeights(editor: Editor): number[] {
  return tweetBoxes(editor).map((box) => box.height);
}
