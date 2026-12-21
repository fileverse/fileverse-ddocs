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
  PageOrientation,
  Paragraph,
  ShadingType,
  TextRun,
  type ICommentOptions,
  type INumberingOptions,
  type IParagraphOptions,
  type ParagraphChild,
} from 'docx';
import type { DdocProps, PageSetup } from '../../types';
import { cssColorOnWhite } from '../../utils/color-utils';
import {
  getPaperPx,
  PAGE_MARGIN,
  type Orientation,
} from '../pagination/page-grid';
import { searchForSecureImageNodeAndEmbedImageContent } from '../mardown-paste-handler';
import { collectDocxImages, imageRunFor, isDocxImage } from './images';
import { docxSpacing, fontSizeInHalfPoints, pxToTwips } from './formatting';

type DocxOptions = {
  fontFamily?: string;
  fontSize?: string;
  paper?: PageSetup['paper'];
  orientation?: Orientation;
  ipfsImageFetchFn?: DdocProps['ipfsImageFetchFn'];
  fetchV1ImageFn?: DdocProps['fetchV1ImageFn'];
};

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

// dDocs uses 32/24/18px for its first three heading levels.
const headingSizes = [48, 36, 27, 24, 24, 24];
const blockGapPoints = 18; // editor's 24px gap for top-level blocks
const nestedGapPoints = 6; // 8px between list items and nested paragraphs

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

    const addComment = (author: string, text: string, parentId?: number) => {
      const id = offset + comments.length;
      const addBoundary = (span: Range, pos: number, start: boolean) => {
        const boundary = { pos, id, start };
        const list = boundaries.get(span.from);
        if (list) list.push(boundary);
        else boundaries.set(span.from, [boundary]);
      };
      addBoundary(first, Math.max(first.from, range.from), true);
      addBoundary(last, Math.min(last.to, range.to), false);
      comments.push({
        id,
        author,
        parentId,
        children: commentParagraphs(text),
      });
      return id;
    };
    const parentId = addComment(
      thread.author,
      thread.resolved ? `[Resolved]\n${thread.text}` : thread.text,
    );
    // Word-compatible exports anchor each reply to the same range as its root.
    // parentId writes the separate metadata that links them as one thread.
    for (const reply of thread.replies) {
      addComment(reply.author, reply.text, parentId);
    }
  });

  return { comments, boundaries };
}

const commentParagraphs = (text: string) =>
  text.split(/\r?\n/).map((line) => new Paragraph(line));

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

const firstFont = (value: unknown) =>
  typeof value === 'string'
    ? value
        .split(',')[0]
        .trim()
        .replace(/^['"]|['"]$/g, '') || undefined
    : undefined;

const paragraphAlignment = (value: unknown) => {
  switch (value) {
    case 'left':
    case 'start':
      return AlignmentType.LEFT;
    case 'center':
      return AlignmentType.CENTER;
    case 'right':
    case 'end':
      return AlignmentType.RIGHT;
    case 'justify':
      return AlignmentType.JUSTIFIED;
    default:
      return undefined;
  }
};

function textChildren(
  node: ProseMirrorNode,
  pos: number,
  boundaries: Boundary[],
  fallbackFont?: string,
  fallbackSize?: number,
  isHeading = false,
) {
  const output: ParagraphChild[] = [];
  const marks = new Map(node.marks.map((mark) => [mark.type.name, mark]));
  const link = safeLink(marks.get('link')?.attrs.href);
  const text = node.text ?? '';
  const textStyle = marks.get('textStyle')?.attrs;
  const font =
    firstFont(textStyle?.fontFamily) ??
    (marks.has('code') ? 'Consolas' : fallbackFont);
  const size = fontSizeInHalfPoints(textStyle?.fontSize) ?? fallbackSize;
  const color =
    cssColorOnWhite(textStyle?.['data-original-color']) ??
    cssColorOnWhite(textStyle?.color);
  const background = cssColorOnWhite(marks.get('highlight')?.attrs.color);
  const append = (value: string) => {
    if (!value) return;
    const run = new TextRun({
      text: value,
      bold: marks.has('bold') || isHeading,
      italics: marks.has('italic'),
      underline: marks.has('underline') || link ? {} : undefined,
      strike: marks.has('strike'),
      superScript: marks.has('superscript'),
      subScript: marks.has('subscript'),
      font,
      size,
      color: color ?? (isHeading && !link ? '222222' : undefined),
      shading: background
        ? { type: ShadingType.CLEAR, fill: background }
        : undefined,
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
  images: Awaited<ReturnType<typeof collectDocxImages>>,
  contentWidth: number,
  defaultFont?: string,
  defaultSize?: number,
) {
  function writeBlock(
    node: ProseMirrorNode,
    pos: number,
    list?: IParagraphOptions['numbering'],
    depth = 0,
    parentFont = defaultFont,
    parentAlignment?: unknown,
    gapAfter = blockGapPoints,
    itemAttrs?: Record<string, unknown>,
  ) {
    const type = node.type.name;
    const font = firstFont(node.attrs.fontFamily) ?? parentFont;
    const align = node.attrs.textAlign || parentAlignment;
    if (isDocxImage(node)) {
      const image = images.get(node);
      paragraphs.push(
        image
          ? new Paragraph({
              alignment: paragraphAlignment(node.attrs.dataAlign),
              spacing: docxSpacing(
                { spaceBefore: 6 },
                node.childCount ? 3 : gapAfter,
                '120%',
              ),
              children: [imageRunFor(node, image, contentWidth)],
            })
          : new Paragraph(blockPlaceholder(node)),
      );
      node.forEach((child, offset) =>
        writeBlock(
          child,
          pos + 1 + offset,
          undefined,
          depth,
          font,
          align,
          gapAfter,
        ),
      );
      return;
    }
    if (node.isTextblock) {
      const headingIndex =
        type === 'heading' ? Number(node.attrs.level) - 1 : -1;
      const size =
        fontSizeInHalfPoints(node.attrs.fontSize) ??
        (headingIndex >= 0 ? headingSizes[headingIndex] : undefined) ??
        (type === 'mediaCaption' ? 18 : defaultSize);
      const spacing = docxSpacing({ ...node.attrs, ...itemAttrs }, gapAfter);
      const children: ParagraphChild[] = [];
      node.forEach((inline, offset) => {
        const start = pos + 1 + offset;
        if (inline.isText) {
          for (const child of textChildren(
            inline,
            start,
            boundaries.get(start) ?? [],
            font,
            size,
            headingIndex >= 0,
          )) {
            children.push(child);
          }
        } else if (inline.type.name === 'hardBreak') {
          children.push(new TextRun({ break: 1 }));
        } else {
          const image = images.get(inline);
          children.push(
            image
              ? imageRunFor(inline, image, contentWidth)
              : inlinePlaceholder(inline),
          );
        }
      });
      paragraphs.push(
        new Paragraph({
          children,
          heading: headings[headingIndex],
          numbering: list,
          alignment: paragraphAlignment(align),
          spacing,
          run: { size, font },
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
      node.forEach((item, offset, itemIndex) => {
        item.forEach((child, itemOffset, index) => {
          const last = index === item.childCount - 1;
          const itemGap =
            itemIndex === node.childCount - 1 ? gapAfter : nestedGapPoints;
          const spacing = {
            ...(index === 0 && item.attrs.spaceBefore != null
              ? { spaceBefore: item.attrs.spaceBefore }
              : {}),
            ...(last && item.attrs.spaceAfter != null
              ? { spaceAfter: item.attrs.spaceAfter }
              : {}),
          };
          writeBlock(
            child,
            pos + 2 + offset + itemOffset,
            index === 0 ? { reference, level: 0 } : undefined,
            depth + 1,
            font,
            align,
            last ? itemGap : nestedGapPoints,
            spacing,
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
        font,
        align,
        type === 'dBlock' || index === node.childCount - 1
          ? gapAfter
          : nestedGapPoints,
        itemAttrs,
      );
    });
  }

  doc.forEach((child, pos, index) =>
    writeBlock(
      child,
      pos,
      undefined,
      0,
      defaultFont,
      undefined,
      index === doc.childCount - 1 ? 0 : blockGapPoints,
    ),
  );
}

export function buildDocxFromTabs(
  tabs: DocxTab[],
  title: string,
  {
    fontFamily,
    fontSize,
    paper = 'letter',
    orientation = 'portrait',
  }: DocxOptions = {},
  images: Awaited<ReturnType<typeof collectDocxImages>> = new Map(),
) {
  const page = getPaperPx(paper);
  const contentWidth =
    (orientation === 'landscape' ? page.height : page.width) - 2 * PAGE_MARGIN;
  const defaultSize = fontSizeInHalfPoints(fontSize) ?? 24;
  const paragraphs: Paragraph[] = [];
  const numbering: INumberingOptions['config'][number][] = [];
  const comments: ICommentOptions[] = [];

  for (const { doc, heading, threads = [] } of tabs) {
    if (heading) {
      paragraphs.push(
        new Paragraph({
          heading: headings[heading.level - 1],
          spacing: docxSpacing({}, blockGapPoints),
          children: [
            new TextRun({
              text: heading.text,
              font: firstFont(fontFamily),
              size: headingSizes[heading.level - 1],
              color: '222222',
              bold: true,
            }),
          ],
        }),
      );
    }
    const tab = mapComments(doc, threads, comments.length);
    for (const comment of tab.comments) comments.push(comment);
    writeDocxTab(
      doc,
      tab.boundaries,
      paragraphs,
      numbering,
      images,
      contentWidth,
      firstFont(fontFamily),
      defaultSize,
    );
  }

  return new Document({
    title,
    styles: {
      default: {
        document: { run: { font: firstFont(fontFamily), size: defaultSize } },
      },
    },
    comments: comments.length ? { children: comments } : undefined,
    numbering: { config: numbering },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: pxToTwips(page.width),
              height: pxToTwips(page.height),
              orientation:
                orientation === 'landscape'
                  ? PageOrientation.LANDSCAPE
                  : PageOrientation.PORTRAIT,
            },
          },
        },
        children: paragraphs.length ? paragraphs : [new Paragraph('')],
      },
    ],
  });
}

export const buildDocx = (
  doc: ProseMirrorNode,
  title: string,
  threads: DocxThread[] = [],
) => buildDocxFromTabs([{ doc, threads }], title);

export async function prepareDocx(
  tabs: DocxTab[],
  title: string,
  options: DocxOptions = {},
) {
  const prepared: DocxTab[] = [];
  for (const tab of tabs) {
    let hasSecureImage = false;
    tab.doc.descendants((node) => {
      if (node.attrs['media-type'] === 'secure-img') hasSecureImage = true;
      return !hasSecureImage;
    });
    prepared.push(
      hasSecureImage
        ? {
            ...tab,
            doc: await searchForSecureImageNodeAndEmbedImageContent(
              tab.doc,
              options.ipfsImageFetchFn,
              options.fetchV1ImageFn,
            ),
          }
        : tab,
    );
  }
  const images = await collectDocxImages(prepared.map(({ doc }) => doc));
  return buildDocxFromTabs(prepared, title, options, images);
}

export async function downloadDocx(
  tabs: DocxTab[],
  title: string,
  options?: DocxOptions,
) {
  const url = URL.createObjectURL(
    await Packer.toBlob(await prepareDocx(tabs, title, options)),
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
