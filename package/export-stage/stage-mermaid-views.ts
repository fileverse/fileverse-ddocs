import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

export type MermaidView = 'source' | 'preview';

// blocks[i] is the view of the i-th Mermaid code block, in document order.
export type StageMermaidViews = {
  blocks?: MermaidView[];
  fallback: MermaidView;
};

export const DEFAULT_STAGE_MERMAID_VIEWS: StageMermaidViews = {
  fallback: 'preview',
};

const isMermaidBlock = (node: PMNode) =>
  node.type.name === 'codeBlock' && node.attrs.language === 'mermaid';

type Entry = { views: StageMermaidViews; listeners: Set<() => void> };
const store = new WeakMap<Element, Entry>();

const entryFor = (host: Element) => {
  let entry = store.get(host);
  if (!entry) {
    entry = { views: DEFAULT_STAGE_MERMAID_VIEWS, listeners: new Set() };
    store.set(host, entry);
  }
  return entry;
};

export function setStageMermaidViews(
  host: Element,
  views: StageMermaidViews = DEFAULT_STAGE_MERMAID_VIEWS,
): void {
  const entry = entryFor(host);
  entry.views = views;
  entry.listeners.forEach((listener) => listener());
}

export function getStageMermaidViews(host: Element): StageMermaidViews {
  return store.get(host)?.views ?? DEFAULT_STAGE_MERMAID_VIEWS;
}

export function subscribeStageMermaidViews(
  host: Element,
  listener: () => void,
): () => void {
  const { listeners } = entryFor(host);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// How many Mermaid code blocks start before pos.
export function mermaidIndexAt(doc: PMNode, pos: number): number {
  let index = 0;
  doc.descendants((node, nodePos) => {
    if (nodePos >= pos) return false;
    if (isMermaidBlock(node)) {
      index += 1;
      return false;
    }
    return true;
  });
  return index;
}

export function viewForStageBlock(
  views: StageMermaidViews,
  index: number,
): MermaidView {
  return views.blocks?.[index] ?? views.fallback;
}

// What the screen shows for each Mermaid code block, read from its node view.
export function mermaidBlockViews(
  editor: Editor,
): { pos: number; view: MermaidView }[] {
  const out: { pos: number; view: MermaidView }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!isMermaidBlock(node)) return true;
    let el: Node | null = null;
    try {
      el = editor.view.nodeDOM(pos);
    } catch {
      // An editor without a mounted view shows nothing.
    }
    const pre =
      el instanceof HTMLElement
        ? (el.closest('pre') ?? el.querySelector('pre') ?? el)
        : null;
    out.push({
      pos,
      view:
        pre?.getAttribute('data-mermaid-view') === 'source'
          ? 'source'
          : 'preview',
    });
    return false;
  });
  return out;
}

export function readMermaidViews(editor: Editor): MermaidView[] {
  return mermaidBlockViews(editor).map((block) => block.view);
}
