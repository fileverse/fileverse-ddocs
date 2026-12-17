import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  AlignmentType,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  TextRun,
  type ICommentOptions,
  type INumberingOptions,
  type IParagraphOptions,
  type ParagraphChild,
} from 'docx';

type Range = { from: number; to: number };
export type DocxThread = {
  author: string;
  text: string;
  replies: { author: string; text: string }[];
  resolved?: boolean;
  range: Range;
};

export type DocxTab = {
  doc: ProseMirrorNode;
  threads?: DocxThread[];
  heading?: { text: string; level: number };
};

type Boundary = { pos: number; id: number; start: boolean };
const headings = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

const firstMatching = <T>(items: T[], matches: (value: T) => boolean) => {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (matches(items[mid])) high = mid;
    else low = mid + 1;
  }
  return low;
};

// Word comments anchor to runs. Keep absolute positions from the live
// ProseMirror doc, even when wrappers (e.g. dBlock) aren't written to Word.
function mapComments(
  doc: ProseMirrorNode,
  threads: DocxThread[],
  offset: number,
) {
  const spans: Range[] = [];
  if (threads.length) {
    doc.descendants((node, pos) => {
      if (node.isText) spans.push({ from: pos, to: pos + node.nodeSize });
    });
  }

  const comments: ICommentOptions[] = [];
  const boundaries = new Map<number, Boundary[]>();

  threads.forEach((thread) => {
    const { range } = thread;
    const first = spans[firstMatching(spans, (span) => span.to > range.from)];
    const last =
      spans[firstMatching(spans, (span) => span.from >= range.to) - 1];
    if (!first || !last || first.from > last.from) return;

    const id = offset + comments.length;
    const add = (span: Range, pos: number, start: boolean) => {
      const boundary = { pos, id, start };
      const list = boundaries.get(span.from);
      if (list) list.push(boundary);
      else boundaries.set(span.from, [boundary]);
    };
    add(first, Math.max(first.from, range.from), true);
    add(last, Math.min(last.to, range.to), false);
    comments.push({
      id,
      author: thread.author,
      children: threadParagraphs(thread),
    });
  });

  return { comments, boundaries };
}

const threadParagraphs = (thread: DocxThread) =>
  [
    ...(thread.resolved ? ['[Resolved]'] : []),
    thread.text,
    ...thread.replies.map(({ author, text }) => `${author}: ${text}`),
  ].flatMap((text) => text.split(/\r?\n/).map((line) => new Paragraph(line)));

function safeLink(href: unknown) {
  if (typeof href !== 'string') return null;
  try {
    const url = new URL(href);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function textChildren(
  node: ProseMirrorNode,
  pos: number,
  boundaries: Boundary[],
) {
  const output: ParagraphChild[] = [];
  const marks = new Map(node.marks.map((mark) => [mark.type.name, mark]));
  const link = safeLink(marks.get('link')?.attrs.href);
  const text = node.text ?? '';
  const append = (value: string) => {
    if (!value) return;
    const run = new TextRun({
      text: value,
      bold: marks.has('bold'),
      italics: marks.has('italic'),
      underline: marks.has('underline') || link ? {} : undefined,
      strike: marks.has('strike'),
      superScript: marks.has('superscript'),
      subScript: marks.has('subscript'),
      font: marks.has('code') ? 'Consolas' : undefined,
      style: link ? 'Hyperlink' : undefined,
    });
    output.push(link ? new ExternalHyperlink({ link, children: [run] }) : run);
  };

  let offset = 0;
  for (const { pos: boundary, id, start } of boundaries.sort(
    (a, b) => a.pos - b.pos || Number(a.start) - Number(b.start),
  )) {
    append(text.slice(offset, boundary - pos));
    offset = boundary - pos;
    if (start) output.push(new CommentRangeStart(id));
    else {
      output.push(new CommentRangeEnd(id));
      output.push(new TextRun({ children: [new CommentReference(id)] }));
    }
  }
  append(text.slice(offset));
  return output;
}

const blockPlaceholder = (node: ProseMirrorNode) => {
  const name = node.type.name;
  if (name === 'horizontalRule') return '────────';
  const label = node.attrs.alt || node.attrs.title || node.attrs.latex;
  return `[${name === 'resizableMedia' || name === 'image' ? 'Media' : name} not embedded${typeof label === 'string' && label ? `: ${label}` : ''}]`;
};

const inlinePlaceholder = (node: ProseMirrorNode) =>
  new TextRun(
    typeof node.attrs.latex === 'string'
      ? node.attrs.latex
      : blockPlaceholder(node),
  );

function writeDocxTab(
  doc: ProseMirrorNode,
  boundaries: Map<number, Boundary[]>,
  paragraphs: Paragraph[],
  numbering: INumberingOptions['config'][number][],
) {
  function writeBlock(
    node: ProseMirrorNode,
    pos: number,
    list?: IParagraphOptions['numbering'],
    depth = 0,
  ) {
    const type = node.type.name;
    if (node.isTextblock) {
      const children: ParagraphChild[] = [];
      node.forEach((inline, offset) => {
        const start = pos + 1 + offset;
        if (inline.isText) {
          for (const child of textChildren(
            inline,
            start,
            boundaries.get(start) ?? [],
          )) {
            children.push(child);
          }
        } else if (inline.type.name === 'hardBreak') {
          children.push(new TextRun({ break: 1 }));
        } else {
          children.push(inlinePlaceholder(inline));
        }
      });
      paragraphs.push(
        new Paragraph({
          children,
          heading:
            type === 'heading'
              ? headings[Number(node.attrs.level) - 1]
              : undefined,
          numbering: list,
        }),
      );
      return;
    }

    if (
      type === 'orderedList' ||
      type === 'bulletList' ||
      type === 'taskList'
    ) {
      const ordered = type === 'orderedList';
      const reference = `list-${numbering.length}`;
      numbering.push({
        reference,
        levels: [
          {
            level: 0,
            format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
            text: ordered ? '%1.' : '•',
            alignment: AlignmentType.LEFT,
            start: Number(node.attrs.start) || 1,
            style: {
              paragraph: {
                indent: { left: 720 + depth * 360, hanging: 360 },
              },
            },
          },
        ],
      });
      node.forEach((item, offset) => {
        item.forEach((child, itemOffset, index) => {
          writeBlock(
            child,
            pos + 2 + offset + itemOffset,
            index === 0 ? { reference, level: 0 } : undefined,
            depth + 1,
          );
        });
      });
      return;
    }

    if (type === 'table') paragraphs.push(new Paragraph('[Table: text only]'));
    if (node.isLeaf || node.childCount === 0) {
      paragraphs.push(new Paragraph(blockPlaceholder(node)));
      return;
    }
    node.forEach((child, offset, index) => {
      writeBlock(
        child,
        pos + 1 + offset,
        index === 0 ? list : undefined,
        depth,
      );
    });
  }

  doc.forEach((child, pos) => writeBlock(child, pos));
}

export function buildDocxFromTabs(tabs: DocxTab[], title: string) {
  const paragraphs: Paragraph[] = [];
  const numbering: INumberingOptions['config'][number][] = [];
  const comments: ICommentOptions[] = [];

  for (const { doc, heading, threads = [] } of tabs) {
    if (heading) {
      paragraphs.push(
        new Paragraph({
          text: heading.text,
          heading: headings[heading.level - 1],
        }),
      );
    }
    const tab = mapComments(doc, threads, comments.length);
    for (const comment of tab.comments) comments.push(comment);
    writeDocxTab(doc, tab.boundaries, paragraphs, numbering);
  }

  return new Document({
    title,
    comments: comments.length ? { children: comments } : undefined,
    numbering: { config: numbering },
    sections: [
      { children: paragraphs.length ? paragraphs : [new Paragraph('')] },
    ],
  });
}

export const buildDocx = (
  doc: ProseMirrorNode,
  title: string,
  threads: DocxThread[] = [],
) => buildDocxFromTabs([{ doc, threads }], title);

export async function downloadDocx(tabs: DocxTab[], title: string) {
  const url = URL.createObjectURL(
    await Packer.toBlob(buildDocxFromTabs(tabs, title)),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = (title.replace(/\.docx$/i, '') || 'Untitled') + '.docx';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
