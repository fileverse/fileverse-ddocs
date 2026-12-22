import type JSZip from 'jszip';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const DRAWING =
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';

type FloatSide = 'left' | 'right';
type ImageLayout = {
  side: FloatSide;
  alt: string | null;
  width: string | null;
};

function child(
  element: Element | null,
  ns: string,
  name: string,
): Element | null {
  return (
    Array.from(element?.children ?? []).find(
      (node) => node.namespaceURI === ns && node.localName === name,
    ) ?? null
  );
}

// Only use the existing binary float attribute when the horizontal anchor
// has an actual side. dDocs does not position arbitrary floating objects.
// Google Docs writes near-edge anchors as EMU offsets (including rounding).
const EDGE_OFFSET_EMU = 3 * 9525;

function readFloatSide(anchor: Element): FloatSide | null {
  if (
    anchor.getAttribute('behindDoc') === '1' ||
    anchor.getAttribute('behindDoc') === 'true'
  )
    return null;
  const square = child(anchor, DRAWING, 'wrapSquare');
  const position = child(anchor, DRAWING, 'positionH');
  if (
    !square ||
    !['column', 'margin'].includes(position?.getAttribute('relativeFrom') ?? '')
  )
    return null;
  const align = child(position, DRAWING, 'align')?.textContent?.trim();
  const offset = child(position, DRAWING, 'posOffset')?.textContent?.trim();
  const side =
    align === 'right'
      ? 'right'
      : align === 'left' ||
          (!align && offset && Math.abs(Number(offset)) <= EDGE_OFFSET_EMU)
        ? 'left'
        : null;
  const wrap = square.getAttribute('wrapText');
  return side &&
    (wrap === 'bothSides' || wrap === (side === 'left' ? 'right' : 'left'))
    ? side
    : null;
}

function restoreBreaks(doc: Document, marker: string) {
  // Match top-level paragraphs only: a dDocs page break is a document-level
  // node, not valid content inside a table cell, list item, or quote.
  for (const block of Array.from(doc.body.children)) {
    if (
      !/^P$|^H[1-6]$/.test(block.tagName) ||
      !block.textContent?.includes(marker)
    )
      continue;
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const fragments = doc.createDocumentFragment();
    const range = doc.createRange();
    range.setStart(block, 0);
    const appendTextFragment = () => {
      const content = range.cloneContents();
      // The break-only Word paragraph should not leave a blank styled heading.
      if (!content.textContent && !content.querySelector('img, br, input'))
        return;
      const paragraph = block.cloneNode(false) as Element;
      if (fragments.hasChildNodes()) paragraph.removeAttribute('id');
      paragraph.append(content);
      fragments.append(paragraph);
    };
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue ?? '';
      for (
        let at = text.indexOf(marker);
        at !== -1;
        at = text.indexOf(marker, at + marker.length)
      ) {
        range.setEnd(node, at);
        appendTextFragment();
        const pageBreak = doc.createElement('div');
        pageBreak.setAttribute('data-type', 'page-break');
        fragments.append(pageBreak);
        range.setEnd(node, at + marker.length);
        range.collapse(false);
      }
    }
    range.setEnd(block, block.childNodes.length);
    appendTextFragment();
    block.replaceWith(fragments);
  }
  // A style map can put a marked source paragraph inside another block. Use
  // an ordinary hard break there rather than leaking internal marker text.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const leftover: Text[] = [];
  let textNode: Node | null;
  while ((textNode = walker.nextNode())) {
    if (textNode.nodeValue?.includes(marker)) leftover.push(textNode as Text);
  }
  for (const text of leftover) {
    const parts = text.data.split(marker);
    text.replaceWith(
      ...parts.flatMap((part, index) =>
        index ? [doc.createElement('br'), part] : [part],
      ),
    );
  }
}

export async function prepareDocxLayout(zip: JSZip) {
  const xml = await zip.file('word/document.xml')?.async('string');
  const doc = xml ? new DOMParser().parseFromString(xml, 'application/xml') : null;
  const layout = prepareDocxLayoutInDocument(doc);
  if (layout.changed && doc) {
    zip.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  }
  return layout;
}

export function prepareDocxLayoutInDocument(doc: Document | null): {
  changed: boolean;
  limited: boolean;
  restoreHtml: (html: string) => string;
} {
  const unchanged = {
    changed: false,
    limited: false,
    restoreHtml: (html: string) => html,
  };
  if (!doc || doc.getElementsByTagName('parsererror').length) return unchanged;

  const prefix = `\uE000layout${crypto.randomUUID().replace(/-/g, '')}:`;
  const breakMarker = `${prefix}page\uE001`;
  let hasPageBreak = false;
  for (const br of Array.from(doc.getElementsByTagNameNS(WORD, 'br'))) {
    if (br.getAttributeNS(WORD, 'type') !== 'page') continue;
    const run = br.parentElement;
    let paragraph = run?.parentElement;
    while (
      paragraph &&
      !(paragraph.namespaceURI === WORD && paragraph.localName === 'p')
    )
      paragraph = paragraph.parentElement;
    if (
      run?.namespaceURI !== WORD ||
      run.localName !== 'r' ||
      paragraph?.namespaceURI !== WORD ||
      paragraph.parentElement?.namespaceURI !== WORD ||
      paragraph.parentElement.localName !== 'body' ||
      child(child(paragraph, WORD, 'pPr'), WORD, 'numPr')
    )
      continue;
    const text = doc.createElementNS(WORD, 'w:t');
    text.textContent = breakMarker;
    br.replaceWith(text);
    hasPageBreak = true;
  }

  let limited = Array.from(doc.getElementsByTagNameNS(WORD, 'cols')).some(
    (columns) =>
      Number(columns.getAttributeNS(WORD, 'num')) > 1 ||
      Array.from(columns.children).filter(
        (col) => col.namespaceURI === WORD && col.localName === 'col',
      ).length > 1,
  );
  const images = new Map<string, ImageLayout>();
  for (const anchor of Array.from(
    doc.getElementsByTagNameNS(DRAWING, 'anchor'),
  )) {
    const side = readFloatSide(anchor);
    const properties = child(anchor, DRAWING, 'docPr');
    if (!side || !properties) {
      limited = true;
      continue;
    }
    const marker = `${prefix}image${images.size}\uE001`;
    const emuWidth = Number(
      child(anchor, DRAWING, 'extent')?.getAttribute('cx'),
    );
    images.set(marker, {
      side,
      alt: properties.getAttribute('descr')?.trim()
        ? properties.getAttribute('descr')
        : properties.getAttribute('title'),
      width: emuWidth > 0 ? String(Math.round(emuWidth / 9525)) : null,
    });
    // Mammoth passes the description to HTML alt; use it as an identity
    // channel independent of text runs, comments, media upload, and image order.
    properties.setAttribute('descr', marker);
  }

  if (!hasPageBreak && !images.size) return { ...unchanged, limited };
  return {
    changed: true,
    limited,
    restoreHtml(html) {
      const htmlDoc = new DOMParser().parseFromString(html, 'text/html');
      if (hasPageBreak) restoreBreaks(htmlDoc, breakMarker);
      for (const image of htmlDoc.querySelectorAll('img[alt]')) {
        const layout = images.get(image.getAttribute('alt') ?? '');
        if (!layout) continue;
        if (layout.alt === null) image.removeAttribute('alt');
        else image.setAttribute('alt', layout.alt);
        if (layout.width) image.setAttribute('width', layout.width);
        image.setAttribute('datafloat', layout.side);
        // A Word anchor belongs to its paragraph. A CSS float must precede
        // that text to let it wrap, regardless of the drawing run's position.
        const paragraph = image.parentElement;
        if (
          paragraph?.tagName === 'P' &&
          paragraph.parentElement === htmlDoc.body &&
          paragraph.textContent?.trim()
        ) {
          paragraph.before(image);
        }
      }
      return htmlDoc.body.innerHTML;
    },
  };
}
