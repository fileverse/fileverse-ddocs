import JSZip from 'jszip';
import {
  SPACING_MAX_PT,
  SPACING_MIN_PT,
  toEditorFontStack,
} from '../../utils/typography';
import { isBlackOrWhiteShade } from '../../utils/color-utils';

export type DocxRunFormatting = {
  text: string;
  color: string | null;
  fontSize: string | null;
  fontFamily: string | null;
  highlight?: string;
};

/**
 * Paragraph spacing and formatting read straight out of the OOXML.
 *
 * Mammoth is a *semantic* converter — its README is explicit that it uses "the
 * semantic information in the document, and ignoring other details" — so it
 * never parses presentation attributes (spacing, text color, font size, font family).
 * Structure comes from mammoth; presentation values are merged here.
 */
export type DocxParagraphSpacing = {
  spaceBefore: number | null;
  spaceAfter: number | null;
  lineHeight: string | null;
  textAlign: string | null;
  hasImage: boolean;
  numbering?: { id: string; start: number };
  /** Paragraph text, used to verify alignment against mammoth's output. */
  text: string;
  runs: DocxRunFormatting[];
};

/** Word measures spacing in twips — a twentieth of a point. */
const TWIPS_PER_PT = 20;

/** Auto line spacing is in 240ths of a line; ddoc stores a percentage on a
 * 120 base, so percentage = line / 240 * 120 = line / 2. */
const AUTO_LINE_PER_PERCENT = 2;

/** How far ahead to hunt for a paragraph's block after a count skew. Small, so
 *  a coincidental text match cannot pull the pairing far out of order. */
const RESYNC_LOOKAHEAD = 3;

/** Max channel spread still treated as grey rather than a chosen colour. */
const NEAR_GREY_CHROMA = 16;

type RawSpacing = {
  before?: string;
  after?: string;
  line?: string;
  lineRule?: string;
  jc?: string;
};

type RawRunProperties = {
  color?: string;
  fontSize?: string;
  fontFamily?: string;
  highlight?: string;
};

const toPt = (twips: string | undefined): number | null => {
  if (twips === undefined) return null;
  const parsed = Number.parseFloat(twips);
  if (Number.isNaN(parsed)) return null;
  return Math.min(
    SPACING_MAX_PT,
    Math.max(SPACING_MIN_PT, Math.round(parsed / TWIPS_PER_PT)),
  );
};

const toLineHeight = (raw: RawSpacing): string | null => {
  // 'exact' and 'atLeast' are absolute measurements with no multiplier
  // equivalent, and ddoc's lineHeight is a percentage — so they are dropped
  // rather than guessed at from an assumed font size.
  if (raw.line === undefined || raw.lineRule !== 'auto') return null;
  const parsed = Number.parseFloat(raw.line);
  if (Number.isNaN(parsed)) return null;
  return `${Math.round(parsed / AUTO_LINE_PER_PERCENT)}%`;
};

const normalizeAlignment = (val?: string): string | null => {
  if (!val) return null;
  switch (val.toLowerCase()) {
    case 'left':
    case 'start':
      return 'left';
    case 'center':
      return 'center';
    case 'right':
    case 'end':
      return 'right';
    case 'both':
    case 'distribute':
      return 'justify';
    default:
      return null;
  }
};

const parseXml = (xml: string): Document => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  // DOMParser reports malformed XML as a <parsererror> root instead of
  // throwing, which would otherwise read as a document with no paragraphs.
  if (doc.getElementsByTagName('parsererror').length > 0)
    throw new Error('Malformed OOXML');
  return doc;
};

/** A direct child, never a descendant. w:pPrChange and w:rPrChange nest a copy
 *  of the PREVIOUS properties, and w:txbxContent nests a whole paragraph — a
 *  descendant query reads either as though it were this element's own. */
const ownChild = (
  parent: Element | null | undefined,
  tag: string,
): Element | undefined =>
  parent
    ? Array.from(parent.children).find(
        (child) =>
          (child.localName || child.nodeName.replace(/^w:/, '')) === tag,
      )
    : undefined;

/** The w:spacing child of a w:pPr, as raw attributes. */
const readSpacingElement = (pPr: Element | null | undefined): RawSpacing => {
  const spacing = ownChild(pPr, 'spacing');
  const jc = ownChild(pPr, 'jc')?.getAttribute('w:val') ?? undefined;

  const attr = (name: string) => {
    const value = spacing?.getAttribute(`w:${name}`);
    return value === null ? undefined : value;
  };
  return {
    before: attr('before'),
    after: attr('after'),
    line: attr('line'),
    lineRule: attr('lineRule'),
    jc,
  };
};

/** ST_HexColor is six digits, but this reader has always taken 3-8 so a sloppy
 *  exporter still gets a colour. Normalising here is what keeps isThemeUnsafe's
 *  six-digit test total — #000 and #000000FF used to walk straight past it.
 *  An 8-digit value loses its alpha pair, and 4/5/7 digits are not a colour. */
const normalizeHexColor = (value: string): string | undefined => {
  const hex = value.replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex))
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return `#${hex.slice(0, 6)}`;
  return undefined;
};

/** Read direct run properties (w:color, w:sz, w:rFonts) */
const readRunPropertiesElement = (
  rPr: Element | null | undefined,
): RawRunProperties => {
  if (!rPr) return {};

  const colorVal = ownChild(rPr, 'color')?.getAttribute('w:val');
  const color =
    colorVal && colorVal !== 'auto' ? normalizeHexColor(colorVal) : undefined;

  const szVal = ownChild(rPr, 'sz')?.getAttribute('w:val');
  let fontSize: string | undefined;
  if (szVal) {
    const halfPoints = Number.parseFloat(szVal);
    if (!Number.isNaN(halfPoints) && halfPoints > 0) {
      // px, not pt: the size stepper parseInts the stored value and writes back
      // px, so a pt value shrinks the text the first time it is nudged.
      fontSize = `${Math.round((halfPoints / 2) * (96 / 72))}px`;
    }
  }

  const fontEl = ownChild(rPr, 'rFonts');
  const fontFamily =
    fontEl?.getAttribute('w:ascii') ||
    fontEl?.getAttribute('w:hAnsi') ||
    fontEl?.getAttribute('w:cs') ||
    undefined;

  // Preserve run shading as a text highlight when w:highlight is absent.
  const shade = ownChild(rPr, 'shd');
  const fill = shade?.getAttribute('w:fill');
  const highlight =
    !ownChild(rPr, 'highlight') && fill ? normalizeHexColor(fill) : undefined;

  return {
    color,
    fontSize,
    fontFamily,
    ...(highlight && { highlight }),
  };
};

/** Later layers win, but attribute by attribute — a style supplying only
 * w:before must survive direct formatting that supplies only w:after. */
const mergeSpacing = (...layers: RawSpacing[]): RawSpacing =>
  layers.reduce<RawSpacing>((merged, layer) => {
    const next = { ...merged };
    (['before', 'after', 'line', 'lineRule', 'jc'] as const).forEach((key) => {
      if (layer[key] !== undefined) next[key] = layer[key];
    });
    return next;
  }, {});

const mergeRunProperties = (...layers: RawRunProperties[]): RawRunProperties =>
  layers.reduce<RawRunProperties>((merged, layer) => {
    const next = { ...merged };
    (['color', 'fontSize', 'fontFamily', 'highlight'] as const).forEach(
      (key) => {
        if (layer[key] !== undefined) next[key] = layer[key];
      },
    );
    return next;
  }, {});

type StyleTable = {
  docDefaults: RawSpacing;
  /** Read only to recognise a direct value that restates it — never applied. */
  defaultRun: RawRunProperties;
  byId: Map<
    string,
    { spacing: RawSpacing; run: RawRunProperties; basedOn: string | null }
  >;
};

const readStyles = (stylesXml: string): StyleTable => {
  const doc = parseXml(stylesXml);

  const defaultPPr = ownChild(
    doc.getElementsByTagName('w:pPrDefault')[0],
    'pPr',
  );
  const defaultRPr = ownChild(
    doc.getElementsByTagName('w:rPrDefault')[0],
    'rPr',
  );

  const byId = new Map<
    string,
    { spacing: RawSpacing; run: RawRunProperties; basedOn: string | null }
  >();

  Array.from(doc.getElementsByTagName('w:style')).forEach((style) => {
    const id = style.getAttribute('w:styleId');
    if (!id) return;
    byId.set(id, {
      spacing: readSpacingElement(ownChild(style, 'pPr')),
      run: readRunPropertiesElement(ownChild(style, 'rPr')),
      basedOn: ownChild(style, 'basedOn')?.getAttribute('w:val') ?? null,
    });
  });

  return {
    docDefaults: readSpacingElement(defaultPPr),
    defaultRun: readRunPropertiesElement(defaultRPr),
    byId,
  };
};

/** Walk basedOn to the root, then merge back down so the nearest style wins. */
const resolveStyleSpacing = (
  styleId: string | null,
  styles: StyleTable,
): RawSpacing => {
  const chain: RawSpacing[] = [];
  const seen = new Set<string>();
  let current = styleId;

  while (current && !seen.has(current)) {
    seen.add(current); // a malformed basedOn cycle must not hang the import
    const style = styles.byId.get(current);
    if (!style) break;
    chain.unshift(style.spacing);
    current = style.basedOn;
  }

  return mergeSpacing(styles.docDefaults, ...chain);
};

/** Only the layers a person applied to a selection: a named character style,
 *  then direct formatting. Paragraph styles and docDefaults are the source
 *  app's factory look — ddoc owns that. */
const resolveRunProperties = (
  rPr: Element | null | undefined,
  characterStyleId: string | null,
  styles: StyleTable,
): RawRunProperties => {
  const chain: RawRunProperties[] = [];
  const seen = new Set<string>();
  let current = characterStyleId;

  while (current && !seen.has(current)) {
    seen.add(current); // a malformed basedOn cycle must not hang the import
    const style = styles.byId.get(current);
    if (!style) break;
    chain.unshift(style.run);
    current = style.basedOn;
  }

  const resolved = mergeRunProperties(...chain, readRunPropertiesElement(rPr));

  // Exporters restate the document default as direct formatting on some runs —
  // Word does it for list items. Keeping it where it is spelled out while
  // dropping it everywhere else is what made imported lists differ.
  (['color', 'fontSize', 'fontFamily', 'highlight'] as const).forEach((key) => {
    if (resolved[key] !== undefined && resolved[key] === styles.defaultRun[key])
      delete resolved[key];
  });

  return resolved;
};

// Character-for-character parity with mammoth matters twice: the alignment gate
// compares this text against the DOM's, and spans are placed by offset into it.
// w:tab stays a space — mammoth emits a literal tab and `normalize` collapses both.
/** Runs this paragraph owns. A text box carries its own w:p, and letting its
 *  runs bleed upward makes the container's text unmatchable against mammoth. */
const ownRunElements = (node: Element): Element[] => {
  const runs: Element[] = [];
  for (const child of Array.from(node.children)) {
    const tag = child.localName || child.nodeName.replace(/^w:/, '');
    if (tag === 'p' || tag === 'txbxContent') continue;
    if (tag === 'r') runs.push(child);
    else runs.push(...ownRunElements(child));
  }
  return runs;
};

const isInsideTextBox = (paragraph: Element): boolean => {
  let node = paragraph.parentElement;
  while (node) {
    const tag = node.localName || node.nodeName.replace(/^w:/, '');
    if (tag === 'txbxContent') return true;
    node = node.parentElement;
  }
  return false;
};

const runText = (run: Element): string => {
  let text = '';
  for (const child of Array.from(run.childNodes)) {
    if (child.nodeType === 1 /* ELEMENT_NODE */) {
      const el = child as Element;
      const tagName = el.localName || el.nodeName.replace(/^w:/, '');
      if (tagName === 't') {
        text += el.textContent ?? '';
      } else if (tagName === 'tab') {
        text += ' ';
      } else if (tagName === 'noBreakHyphen') {
        text += '\u2011';
      } else if (tagName === 'softHyphen') {
        text += '\u00AD';
      }
    }
  }
  return text;
};

const getParagraphRuns = (
  paragraph: Element,
  styles: StyleTable,
): DocxRunFormatting[] => {
  const runElements = ownRunElements(paragraph);
  return runElements
    .map((r) => {
      const rPr = ownChild(r, 'rPr');
      const rStyleId = ownChild(rPr, 'rStyle')?.getAttribute('w:val') ?? null;
      const resolved = resolveRunProperties(rPr, rStyleId, styles);
      return {
        text: runText(r),
        color: resolved.color ?? null,
        fontSize: resolved.fontSize ?? null,
        fontFamily: resolved.fontFamily ?? null,
        ...(resolved.highlight && { highlight: resolved.highlight }),
      };
    })
    .filter((run) => run.text.length > 0);
};

const paragraphText = (paragraph: Element): string =>
  ownRunElements(paragraph)
    .map((run) => runText(run))
    .join('');

function readOrderedListStarts(xml?: string): Map<string, number> {
  const starts = new Map<string, number>();
  if (!xml) return starts;
  const root = parseXml(xml).documentElement;
  const children = (el: Element, name: string) =>
    Array.from(el.children).filter((child) => child.localName === name);
  const abstracts = new Map(
    children(root, 'abstractNum').map((el) => [
      el.getAttribute('w:abstractNumId'),
      el,
    ]),
  );
  for (const num of children(root, 'num')) {
    const numId = num.getAttribute('w:numId');
    const abstract = abstracts.get(
      ownChild(num, 'abstractNumId')?.getAttribute('w:val') ?? null,
    );
    if (!numId || !abstract) continue;
    const overrides = new Map(
      children(num, 'lvlOverride').map((el) => [el.getAttribute('w:ilvl'), el]),
    );
    for (const level of children(abstract, 'lvl')) {
      const index = level.getAttribute('w:ilvl') ?? '0';
      const override = overrides.get(index);
      const effectiveLevel = ownChild(override, 'lvl') ?? level;
      const format = ownChild(effectiveLevel, 'numFmt')?.getAttribute('w:val');
      if (!format || format === 'bullet' || format === 'none') continue;
      const value =
        ownChild(override, 'startOverride')?.getAttribute('w:val') ??
        ownChild(effectiveLevel, 'start')?.getAttribute('w:val') ??
        '1';
      const start = Number(value);
      if (
        /^\d+$/.test(value) &&
        Number.isSafeInteger(start) &&
        start <= 2147483647
      )
        starts.set(`${numId}:${index}`, start);
    }
  }
  return starts;
}

/**
 * One entry per w:p, in document order — the same order mammoth emits its
 * blocks in, which is what makes them zippable.
 */
export const readDocxSpacing = (
  documentXml: string | Document,
  stylesXml: string,
  numberingXml?: string,
): DocxParagraphSpacing[] => {
  const styles = readStyles(stylesXml);
  const doc = typeof documentXml === "string" ? parseXml(documentXml) : documentXml;
  const starts = readOrderedListStarts(numberingXml);

  return Array.from(doc.getElementsByTagName('w:p'))
    .filter((paragraph) => !isInsideTextBox(paragraph))
    .map((paragraph) => {
      const pPr = ownChild(paragraph, 'pPr');
      const styleId = ownChild(pPr, 'pStyle')?.getAttribute('w:val') ?? null;

      const raw = mergeSpacing(
        resolveStyleSpacing(styleId, styles),
        readSpacingElement(pPr),
      );

      const hasImage =
        paragraph.getElementsByTagName('w:drawing').length > 0 ||
        paragraph.getElementsByTagName('w:pict').length > 0 ||
        paragraph.getElementsByTagName('v:imagedata').length > 0;

      const runs = getParagraphRuns(paragraph, styles);
      const numPr = ownChild(pPr, 'numPr');
      const numId = ownChild(numPr, 'numId')?.getAttribute('w:val');
      const level = ownChild(numPr, 'ilvl')?.getAttribute('w:val') ?? '0';
      const id = `${numId}:${level}`;
      const start = starts.get(id);

      return {
        ...(start !== undefined && { numbering: { id, start } }),
        spaceBefore: toPt(raw.before),
        spaceAfter: toPt(raw.after),
        lineHeight: toLineHeight(raw),
        textAlign: normalizeAlignment(raw.jc),
        hasImage,
        text: paragraphText(paragraph),
        runs,
      };
    });
};

/** Blocks mammoth emits that map one-to-one onto a w:p. */
const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li';

/** Mammoth's footnote/endnote list. Its paragraphs come from footnotes.xml,
 *  which is not read, so they have no w:p to zip against — and the li plus its
 *  nested p would otherwise be counted twice. */
const FOOTNOTE_BLOCK_SELECTOR = 'li[id^="footnote-"], li[id^="endnote-"]';

/** The injected [1] marker. Keyed on the anchor, not on sup — a document's own
 *  superscript must survive. */
const FOOTNOTE_REF_SELECTOR = 'a[href^="#footnote-"], a[href^="#endnote-"]';

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Greys carry no authorial signal, and the editor's dark-mode passes run only
 *  at document load — so every near-achromatic value goes, letting the
 *  theme-responsive CSS own text colour. Chroma, not a shade list: the shared
 *  helper's hex list and rgb range together still leave whole bands uncovered. */
const isThemeUnsafe = (color: string): boolean => {
  if (isBlackOrWhiteShade(color)) return true;
  const rgb = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!rgb) return false;
  const [r, g, b] = rgb.slice(1).map((pair) => Number.parseInt(pair, 16));
  return Math.max(r, g, b) - Math.min(r, g, b) <= NEAR_GREY_CHROMA;
};

/** Text nodes this block owns directly. A nested block owns its own text, and
 *  mammoth's injected footnote marker has no OOXML counterpart — excluding both
 *  is what keeps run offsets and the text comparison describing the same string. */
const ownTextNodes = (block: Element): Text[] => {
  const nodes: Text[] = [];
  for (const node of Array.from(block.childNodes)) {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      nodes.push(node as Text);
    } else if (node.nodeType === 1 /* ELEMENT_NODE */) {
      const el = node as Element;
      if (el.matches(BLOCK_SELECTOR)) continue;
      if (el.matches(FOOTNOTE_REF_SELECTOR)) continue;
      nodes.push(...ownTextNodes(el));
    }
  }
  return nodes;
};

const blockOwnText = (block: Element): string =>
  ownTextNodes(block)
    .map((node) => node.nodeValue ?? '')
    .join('');

/**
 * Apply run styling (color, fontSize, fontFamily) to DOM Text nodes within a block.
 */
export const applyRunStylesToBlock = (
  block: HTMLElement,
  runs: DocxRunFormatting[],
): void => {
  // Imported colour is literal hex, and the editor's dark-mode passes run only
  // at document load — an import into an open editor never reaches them. Black
  // on a dark background is invisible, so drop the shades that flip.
  const safeColor = (color: string | null) =>
    color && !isThemeUnsafe(color) ? color : null;

  const styledRuns = runs.filter(
    (r) =>
      safeColor(r.color) !== null ||
      r.fontSize !== null ||
      r.fontFamily !== null ||
      Boolean(r.highlight),
  );
  if (styledRuns.length === 0) return;

  let offset = 0;
  const intervals: { start: number; end: number; run: DocxRunFormatting }[] =
    [];
  for (const run of runs) {
    const start = offset;
    const end = offset + run.text.length;
    if (
      safeColor(run.color) ||
      run.fontSize ||
      run.fontFamily ||
      run.highlight
    ) {
      intervals.push({ start, end, run });
    }
    offset = end;
  }
  if (intervals.length === 0) return;

  const textNodes = ownTextNodes(block);

  let curOffset = 0;
  for (const node of textNodes) {
    const nodeLen = node.nodeValue ? node.nodeValue.length : 0;
    if (nodeLen === 0) continue;
    const nodeStart = curOffset;
    const nodeEnd = curOffset + nodeLen;
    curOffset = nodeEnd;

    let activeNode = node;
    let activeStart = nodeStart;

    for (const interval of intervals) {
      if (interval.end <= activeStart || interval.start >= nodeEnd) continue;

      const overlapStart = Math.max(interval.start, activeStart);
      const overlapEnd = Math.min(interval.end, nodeEnd);

      const splitOffset1 = overlapStart - activeStart;
      let targetNode = activeNode;

      if (splitOffset1 > 0) {
        targetNode = activeNode.splitText(splitOffset1);
        activeStart = overlapStart;
      }

      const overlapLen = overlapEnd - overlapStart;
      if (targetNode.nodeValue && targetNode.nodeValue.length > overlapLen) {
        const remaining = targetNode.splitText(overlapLen);
        activeNode = remaining;
        activeStart = overlapEnd;
      }

      const span = block.ownerDocument.createElement('span');
      const color = safeColor(interval.run.color);
      if (color) span.style.color = color;
      if (interval.run.fontSize) span.style.fontSize = interval.run.fontSize;
      if (interval.run.fontFamily)
        span.style.fontFamily = toEditorFontStack(interval.run.fontFamily);

      targetNode.parentNode?.replaceChild(span, targetNode);
      if (interval.run.highlight && !span.closest('mark')) {
        const mark = block.ownerDocument.createElement('mark');
        mark.setAttribute('data-color', interval.run.highlight);
        mark.style.backgroundColor = interval.run.highlight;
        span.append(mark);
        mark.append(targetNode);
      } else {
        span.append(targetNode);
      }
    }
  }
};

/**
 * Zip spacing, alignment, image alignment, and run formatting onto mammoth's HTML.
 */
export const applyDocxSpacingToHtml = (
  html: string,
  spacings: DocxParagraphSpacing[],
): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const numberingByItem = new Map<
    Element,
    NonNullable<DocxParagraphSpacing['numbering']>
  >();
  const blocks = Array.from(doc.body.querySelectorAll(BLOCK_SELECTOR)).filter(
    (block) =>
      !block.matches(FOOTNOTE_BLOCK_SELECTOR) &&
      !block.closest(FOOTNOTE_BLOCK_SELECTOR),
  );

  // Positional, so every block is verified rather than trusted — mammoth
  // relocates text boxes and appends footnotes. A block that does not match is
  // skipped alone, rather than costing the whole document its formatting.
  let skipped = 0;
  let cursor = 0;

  blocks.forEach((block) => {
    try {
      // Pair by text rather than by position: an inserted or dropped block
      // otherwise shifts every later one, which is how a single stray element
      // used to cost the whole document its formatting.
      const text = normalize(blockOwnText(block));
      const limit = Math.min(cursor + 1 + RESYNC_LOOKAHEAD, spacings.length);
      let found = -1;
      for (let i = cursor; i < limit; i += 1) {
        if (normalize(spacings[i].text) === text) {
          found = i;
          break;
        }
      }
      if (found === -1) {
        skipped += 1;
        return;
      }
      const spacing = spacings[found];
      cursor = found + 1;

      const { spaceBefore, spaceAfter, lineHeight, textAlign, hasImage, runs } =
        spacing;
      const element = block as HTMLElement;
      if (spacing.numbering) {
        const item = block.matches('li') ? block : block.closest('li');
        if (item?.parentElement?.matches('ol') && !numberingByItem.has(item))
          numberingByItem.set(item, spacing.numbering);
      }
      // Absent spacing in OOXML means zero, not "unspecified" — Word renders it
      // flush, so editor.css's default gap must not stack on top of it (TEC-2900).
      // Line-height keeps the opposite rule: it is house typography, not authorial rhythm.
      element.style.marginTop = `${spaceBefore ?? 0}pt`;
      element.style.marginBottom = `${spaceAfter ?? 0}pt`;
      if (lineHeight !== null) element.style.lineHeight = lineHeight;
      if (textAlign !== null) element.style.textAlign = textAlign;

      if (hasImage || element.querySelectorAll('img').length > 0) {
        const images = element.querySelectorAll('img');
        images.forEach((img) => {
          const align =
            textAlign === 'center'
              ? 'center'
              : textAlign === 'right'
                ? 'end'
                : 'start';
          img.setAttribute('data-align', align);
          img.setAttribute('dataalign', align);
        });
      }

      if (runs && runs.length > 0) {
        applyRunStylesToBlock(element, runs);
      }
    } catch {
      // One malformed block must not cost the document its formatting —
      // a whole-document bail is the bug this pass exists to remove.
      skipped += 1;
    }
  });

  if (skipped > 0) {
    console.warn(
      `Skipped ${skipped} of ${blocks.length} blocks while applying .docx formatting`,
    );
  }

  // Mammoth does not preserve a list's start and may coalesce adjacent
  // Word numbering IDs at the same level into a single HTML list.
  if (numberingByItem.size) {
    for (const list of doc.querySelectorAll('ol')) {
      let current = list;
      let previousId: string | undefined;
      for (const item of Array.from(list.children)) {
        const numbering = numberingByItem.get(item);
        if (numbering && previousId && numbering.id !== previousId) {
          const next = list.cloneNode(false) as HTMLOListElement;
          current.after(next);
          current = next;
        }
        if (current !== list) current.append(item);
        if (numbering) {
          if (current.firstElementChild === item)
            current.start = numbering.start;
          previousId = numbering.id;
        }
      }
    }
  }

  return doc.body.innerHTML;
};

/**
 * Read spacing, alignment, image presence, and run formatting from .docx archive
 * and apply onto mammoth's HTML.
 */
export const readDocxSpacingFromArchive = async (
  arrayBuffer: ArrayBuffer,
  html: string,
  archive?: JSZip,
  document?: Document,
): Promise<string> => {
  try {
    const zip = archive ?? (await JSZip.loadAsync(arrayBuffer));

    const documentXml = document ?? await zip.file('word/document.xml')?.async('string');
    if (!documentXml) return html;

    // styles.xml is optional — a document can carry direct formatting only.
    const stylesXml =
      (await zip.file('word/styles.xml')?.async('string')) ??
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>';

    return applyDocxSpacingToHtml(
      html,
      readDocxSpacing(
        documentXml,
        stylesXml,
        await zip.file('word/numbering.xml')?.async('string'),
      ),
    );
  } catch (error) {
    // Reported, not swallowed silently: a failure here is invisible in the
    // imported document (formatting simply does not appear) and is otherwise
    // very hard to tell apart from a document that had none.
    console.warn('Could not read formatting from .docx', error);
    return html;
  }
};
