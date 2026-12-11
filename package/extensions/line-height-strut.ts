import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { changedBlockRanges, declaredValue } from './list-toggle/marker-font';

// A block's own font size and line height set a minimum height for each of its
// lines (the CSS strut). Drawing the block at its text's smallest size lets the
// lines follow the text (docs/LINE_HEIGHT.md §4.2).

const PX_PER_UNIT: Record<string, number> = {
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
};
const ABSOLUTE_SIZE = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-z]+)$/;

const absoluteSize = (raw: string) => {
  if (/[;{}]/.test(raw)) return null;
  const match = ABSOLUTE_SIZE.exec(raw.trim().toLowerCase());
  if (!match || !(match[2] in PX_PER_UNIT)) return null;
  const number = Number(match[1]);
  return {
    canonical: `${number}${match[2]}`,
    px: number * PX_PER_UNIT[match[2]],
  };
};

/** The smallest of the voting sizes, or null when any is unset or not absolute. */
export const resolveStrutSize = (
  sizes: readonly (string | null)[],
): string | null => {
  let smallest: { canonical: string; px: number } | null = null;
  for (const size of sizes) {
    const parsed = size === null ? null : absoluteSize(size);
    if (!parsed) return null;
    if (!smallest || parsed.px < smallest.px) smallest = parsed;
  }
  return smallest?.canonical ?? null;
};

const STRUT_TYPES = new Set(['paragraph', 'heading']);

/** The strut size of a non-empty paragraph or heading; null for anything else. */
export const strutSize = (block: ProseMirrorNode): string | null => {
  if (!STRUT_TYPES.has(block.type.name) || block.content.size === 0) {
    return null;
  }
  const sizes: (string | null)[] = [];
  block.forEach((child) => {
    if (child.type.name === 'hardBreak') return;
    if (child.isText && !/\S/.test(child.text ?? '')) return;
    const textStyle = child.marks.find(
      (mark) => mark.type.name === 'textStyle',
    );
    const own = textStyle?.attrs.fontSize;
    sizes.push(
      child.isText
        ? (declaredValue(own, block.attrs.fontSize)?.value ?? null)
        : (declaredValue(own, null)?.value ?? null),
    );
  });
  return resolveStrutSize(sizes);
};

const decorationsIn = (doc: ProseMirrorNode, from: number, to: number) => {
  const decorations: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    // A legacy paragraph keeps a decoration at its own size when it has no
    // strut: dropping the decoration would strip that size from the element.
    const legacy = node.attrs.fontSize;
    const size =
      strutSize(node) ??
      (typeof legacy === 'string' && legacy.trim() && !/[;{}]/.test(legacy)
        ? legacy
        : null);
    if (size) {
      decorations.push(
        Decoration.node(
          pos,
          pos + node.nodeSize,
          { style: `font-size: ${size}` },
          { style: size },
        ),
      );
    }
    return false;
  });
  return decorations;
};

export const lineHeightStrutPluginKey = new PluginKey<DecorationSet>(
  'lineHeightStrut',
);

/** Display only: draws each block at its strut size; the doc is never written. */
export const lineHeightStrutPlugin = () =>
  new Plugin<DecorationSet>({
    key: lineHeightStrutPluginKey,
    state: {
      init: (_, state) =>
        DecorationSet.create(
          state.doc,
          decorationsIn(state.doc, 0, state.doc.content.size),
        ),
      apply: (tr, set) => {
        if (!tr.docChanged) return set;
        let next = set.map(tr.mapping, tr.doc);
        // Diff, as markerFontPlugin does: re-adding every decoration of a long
        // block range on each keystroke is quadratic in ProseMirror.
        const key = (d: Decoration) => `${d.from}:${d.to}:${d.spec.style}`;
        changedBlockRanges(tr).forEach(([from, to]) => {
          const current = next
            .find(from, to)
            .filter((d) => d.from >= from && d.to <= to);
          const fresh = decorationsIn(tr.doc, from, to);
          const kept = new Set(current.map(key));
          const wanted = new Set(fresh.map(key));
          const stale = current.filter((d) => !wanted.has(key(d)));
          const added = fresh.filter((d) => !kept.has(key(d)));
          if (stale.length) next = next.remove(stale);
          if (added.length) next = next.add(tr.doc, added);
        });
        return next;
      },
    },
    props: {
      decorations: (state) => lineHeightStrutPluginKey.getState(state),
    },
  });
