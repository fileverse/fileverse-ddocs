import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  AlignmentType,
  BorderStyle,
  CheckBox,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageBreak,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  Tab,
  TextRun,
  type ICommentOptions,
  type INumberingOptions,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx';
import type { DdocProps, PageSetup } from '../../types';
import { cssColorOnWhite } from '../../utils/color-utils';
import { resolveEditorColorVars } from '../../utils/colors';
import {
  getPaperPx,
  PAGE_MARGIN,
  type Orientation,
} from '../pagination/page-grid';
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
type DocxComment = {
  author: string;
  text: string;
  createdAt?: Date;
};

export type DocxThread = DocxComment & {
  replies: DocxComment[];
  range: Range;
};

export type DocxTab = {
  doc: ProseMirrorNode;
  threads?: DocxThread[];
  heading?: { text: string; level: number };
};

type Boundary = { pos: number; id: number; start: boolean };
type WordBlock = Paragraph | Table;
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

    const addComment = (
      { author, text, createdAt }: DocxComment,
      parentId?: number,
    ) => {
      const id = offset + comments.length;
      const addBoundary = (span: Range, pos: number, start: boolean) => {
        const boundary = { pos, id, start };
        const list = boundaries.get(span.from);
        if (list) list.push(boundary);
        else boundaries.set(span.from, [boundary]);
      };
      addBoundary(first, Math.max(first.from, range.from), true);
      addBoundary(last, Math.min(last.to, range.to), false);
      const date = createdAt == null ? undefined : new Date(createdAt);
      comments.push({
        id,
        author,
        date: date && Number.isFinite(date.getTime()) ? date : undefined,
        parentId,
        children: commentParagraphs(text),
      });
      return id;
    };
    const parentId = addComment(thread);
    // Word-compatible exports anchor each reply to the same range as its root.
    // parentId writes the separate metadata that links them as one thread.
    for (const reply of thread.replies) {
      addComment(reply, parentId);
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

const wordColor = (value: unknown) =>
  typeof value === 'string'
    ? cssColorOnWhite(resolveEditorColorVars(value))
    : undefined;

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
    wordColor(textStyle?.['data-original-color']) ??
    wordColor(textStyle?.color);
  const background = wordColor(marks.get('highlight')?.attrs.color);
  const formatting = {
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
  } satisfies IRunOptions;
  const append = (value: string) => {
    if (!value) return;
    const parts = /[\r\n\t]/.test(value)
      ? value.split(/(\r\n|[\r\n\t])/).filter(Boolean)
      : [value];
    const runs = parts.map((part) => {
      if (part === '\t')
        return new TextRun({ ...formatting, children: [new Tab()] });
      if (part === '\r\n' || part === '\n' || part === '\r')
        return new TextRun({ ...formatting, break: 1 });
      return new TextRun({ ...formatting, text: part });
    });
    if (link) output.push(new ExternalHyperlink({ link, children: runs }));
    else for (const run of runs) output.push(run);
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

type BlockOptions = {
  checked?: boolean;
  list?: IParagraphOptions['numbering'];
  depth?: number;
  parentFont?: string;
  parentAlignment?: unknown;
  gapAfter?: number;
  itemAttrs?: Record<string, unknown>;
  quoted?: boolean;
};

type ListDefinitions = Map<
  string,
  { definition: INumberingOptions['config'][number]; nextInstance: number }
>;

function writeDocxTab(
  doc: ProseMirrorNode,
  boundaries: Map<number, Boundary[]>,
  blocks: WordBlock[],
  numbering: ListDefinitions,
  images: Awaited<ReturnType<typeof collectDocxImages>>,
  contentWidth: number,
  defaultFont?: string,
  defaultSize?: number,
) {
  function writeBlock(
    output: WordBlock[],
    node: ProseMirrorNode,
    pos: number,
    {
      list,
      depth = 0,
      parentFont = defaultFont,
      parentAlignment,
      gapAfter = blockGapPoints,
      itemAttrs,
      quoted = false,
      checked,
    }: BlockOptions,
  ) {
    const type = node.type.name;
    const isCodeBlock = type === 'codeBlock';
    const font = isCodeBlock
      ? 'Consolas'
      : (firstFont(node.attrs.fontFamily) ?? parentFont);
    const align = node.attrs.textAlign || parentAlignment;
    if (isDocxImage(node)) {
      const image = images.get(node);
      output.push(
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
        writeBlock(output, child, pos + 1 + offset, {
          depth,
          parentFont: font,
          parentAlignment: align,
          gapAfter,
          quoted,
          checked,
        }),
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
      const children: ParagraphChild[] =
        checked === undefined
          ? []
          : [new CheckBox({ checked }), new TextRun(' ')];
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
      output.push(
        new Paragraph({
          children,
          heading: headings[headingIndex],
          style: isCodeBlock
            ? 'DdocsCode'
            : quoted && !list && headingIndex < 0 && checked === undefined
              ? 'DdocsQuote'
              : checked === undefined
                ? undefined
                : checked
                  ? 'DdocsTaskChecked'
                  : 'DdocsTaskUnchecked',
          numbering: list,
          indent:
            checked !== undefined
              ? { left: 360 * depth }
              : quoted && !list
                ? { left: 360 }
                : undefined,
          border: quoted
            ? {
                left: {
                  style: BorderStyle.SINGLE,
                  size: 12,
                  color: 'B7B7B7',
                  space: 8,
                },
              }
            : undefined,
          shading: isCodeBlock
            ? { type: ShadingType.CLEAR, fill: 'F3F4F6' }
            : undefined,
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
      const isTaskList = type === 'taskList';
      let listNumbering: IParagraphOptions['numbering'];
      if (!isTaskList) {
        const ordered = type === 'orderedList';
        const requestedStart = Number(node.attrs.start ?? 1);
        const start =
          ordered && Number.isInteger(requestedStart) ? requestedStart : 1;
        const level = Math.min(depth, 8); // Word supports nine levels.
        const format = !ordered
          ? LevelFormat.BULLET
          : level === 0
            ? LevelFormat.DECIMAL
            : level === 1
              ? LevelFormat.LOWER_LETTER
              : LevelFormat.LOWER_ROMAN;
        const reference = `list-${format}-${level}-${start}`;
        let entry = numbering.get(reference);
        if (!entry) {
          entry = {
            definition: {
              reference,
              levels: [
                {
                  level,
                  format,
                  text: ordered ? `%${level + 1}.` : '•',
                  alignment: AlignmentType.LEFT,
                  start,
                  style: {
                    paragraph: {
                      indent: { left: 720 + level * 360, hanging: 360 },
                    },
                  },
                },
              ],
            },
            nextInstance: 0,
          };
          numbering.set(reference, entry);
        }
        // Each source list starts its own sequence, even when the style matches.
        listNumbering = { reference, level, instance: entry.nextInstance++ };
      }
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
          writeBlock(output, child, pos + 2 + offset + itemOffset, {
            list: index === 0 ? listNumbering : undefined,
            checked:
              isTaskList && index === 0
                ? Boolean(item.attrs.checked)
                : undefined,
            depth: depth + 1,
            parentFont: font,
            parentAlignment: align,
            gapAfter: last ? itemGap : nestedGapPoints,
            itemAttrs: spacing,
            quoted,
          });
        });
      });
      return;
    }

    if (type === 'table') {
      const rows: TableRow[] = [];
      node.forEach((row, rowOffset) => {
        const cells: TableCell[] = [];
        row.forEach((cell, cellOffset) => {
          const children: WordBlock[] = [];
          // Include the opening positions of the table, row, and cell.
          const cellContentStart = pos + 3 + rowOffset + cellOffset;
          cell.forEach((child, offset, index) => {
            writeBlock(children, child, cellContentStart + offset, {
              parentFont: font,
              parentAlignment: align,
              quoted,
              gapAfter: index === cell.childCount - 1 ? 0 : nestedGapPoints,
            });
          });
          cells.push(
            new TableCell({
              children,
              columnSpan: cell.attrs.colspan,
              rowSpan: cell.attrs.rowspan,
            }),
          );
        });
        rows.push(new TableRow({ children: cells }));
      });
      output.push(new Table({ rows }));
      return;
    }
    if (type === 'pageBreak') {
      output.push(new Paragraph({ children: [new PageBreak()] }));
      return;
    }
    if (node.isLeaf || node.childCount === 0) {
      output.push(new Paragraph(blockPlaceholder(node)));
      return;
    }
    node.forEach((child, offset, index) => {
      writeBlock(output, child, pos + 1 + offset, {
        list: index === 0 ? list : undefined,
        depth,
        parentFont: font,
        parentAlignment: align,
        gapAfter:
          type === 'dBlock' || index === node.childCount - 1
            ? gapAfter
            : nestedGapPoints,
        itemAttrs,
        quoted: quoted || type === 'blockquote',
      });
    });
  }

  doc.forEach((child, pos, index) =>
    writeBlock(blocks, child, pos, {
      gapAfter: index === doc.childCount - 1 ? 0 : blockGapPoints,
    }),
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
  const blocks: WordBlock[] = [];
  const numbering: ListDefinitions = new Map();
  const comments: ICommentOptions[] = [];

  for (const { doc, heading, threads = [] } of tabs) {
    if (heading) {
      blocks.push(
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
      blocks,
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
      paragraphStyles: [
        { id: 'DdocsCode', name: 'dDocs Code', basedOn: 'Normal' },
        { id: 'DdocsQuote', name: 'dDocs Quote', basedOn: 'Normal' },
        {
          id: 'DdocsTaskChecked',
          name: 'dDocs Task Checked',
          basedOn: 'Normal',
        },
        {
          id: 'DdocsTaskUnchecked',
          name: 'dDocs Task Unchecked',
          basedOn: 'Normal',
        },
      ],
    },
    comments: comments.length ? { children: comments } : undefined,
    numbering: {
      config: Array.from(numbering.values(), ({ definition }) => definition),
    },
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
        children: blocks.length ? blocks : [new Paragraph('')],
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
  const images = await collectDocxImages(
    tabs.map(({ doc }) => doc),
    options,
  );
  return buildDocxFromTabs(tabs, title, options, images);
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
