import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { declaredValue } from './list-toggle/marker-font';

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
