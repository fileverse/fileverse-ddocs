const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const CODE_BLOCK_START_MARKER = "\uEC03";
const CODE_BLOCK_END_MARKER = "\uEC02";

// Mammoth tests for the presence of tblHeader, ignoring an explicit off value.
export function removeDisabledDocxTableHeaders(doc: Document): boolean {
  const disabled = Array.from(
    doc.getElementsByTagNameNS(WORD_NS, "tblHeader"),
  ).filter((header) => {
    const parent = header.parentElement;
    return (
      parent?.namespaceURI === WORD_NS &&
      parent.localName === "trPr" &&
      ["0", "false", "off"].includes(
        header.getAttributeNS(WORD_NS, "val") ?? "",
      )
    );
  });
  if (!disabled.length) return false;
  disabled.forEach((header) => header.remove());
  return true;
}

function paragraphText(paragraph: Element): string {
  for (const br of paragraph.querySelectorAll("br")) br.replaceWith("\n");
  return paragraph.textContent ?? "";
}

function replaceWithCodeBlock(paragraphs: Element[], text: string) {
  const first = paragraphs[0] as HTMLElement;
  const doc = first.ownerDocument;
  const pre = doc.createElement("pre");
  const code = doc.createElement("code");
  pre.style.cssText = first.style.cssText;
  code.textContent = text;
  pre.append(code);
  first.replaceWith(pre);
  paragraphs.slice(1).forEach((paragraph) => paragraph.remove());
}

// Some DOCX exporters (including Google Docs) delimit code using private-use
// characters rather than a paragraph style. Recognize the marker pair, not the producer.
function restoreMarkerDelimitedCodeBlocks(doc: Document) {
  for (const first of doc.querySelectorAll("p")) {
    if (
      !first.isConnected ||
      first.querySelector("img, input") ||
      !first.textContent?.startsWith(CODE_BLOCK_START_MARKER)
    )
      continue;

    const lines: Element[] = [first];
    let end = first.nextElementSibling;
    while (
      end?.matches("p:not(.ddoc-word-code)") &&
      !end.querySelector("img, input")
    ) {
      const text = end.textContent ?? "";
      if (text === CODE_BLOCK_END_MARKER) {
        const content = lines.map(paragraphText);
        content[0] = content[0].slice(CODE_BLOCK_START_MARKER.length);
        replaceWithCodeBlock([...lines, end], content.join("\n"));
        break;
      }
      if (text.includes(CODE_BLOCK_START_MARKER) || text.includes(CODE_BLOCK_END_MARKER))
        break;
      lines.push(end);
      end = end.nextElementSibling;
    }
  }
}

export const DOCX_BLOCK_STYLE_MAP = [
  "p[style-name='dDocs Code'] => p.ddoc-word-code:fresh",
  "p[style-name='Code Block'] => p.ddoc-word-code:fresh",
  "p[style-name='dDocs Quote'] => blockquote > p:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh",
  "p[style-name='dDocs Task Checked'] => p.ddoc-word-checked:fresh",
  "p[style-name='dDocs Task Unchecked'] => p.ddoc-word-unchecked:fresh",
];

// Run after spacing so each Word paragraph still has a single HTML counterpart.
export function restoreDocxBlocks(html: string): string {
  if (
    !html.includes("ddoc-word-") &&
    !html.includes('type="checkbox"') &&
    !html.includes(CODE_BLOCK_START_MARKER)
  )
    return html;

  const doc = new DOMParser().parseFromString(html, "text/html");
  restoreMarkerDelimitedCodeBlocks(doc);
  for (const paragraph of doc.querySelectorAll("p.ddoc-word-code")) {
    if (paragraph.querySelector('img, input')) continue;
    replaceWithCodeBlock([paragraph], paragraphText(paragraph));
  }

  const items = doc.querySelectorAll<HTMLParagraphElement>(
    'p.ddoc-word-checked, p.ddoc-word-unchecked, p:has(input[type="checkbox"])',
  );
  for (const paragraph of items) {
    const input = paragraph.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    if (input) {
      const prefix = doc.createRange();
      prefix.setStart(paragraph, 0);
      prefix.setEndBefore(input);
      if (prefix.toString().trim()) continue; // An inline checkbox is not a task.
    }

    const checked =
      input?.checked ?? paragraph.classList.contains("ddoc-word-checked");
    input?.remove();
    const firstText = doc
      .createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      .nextNode();
    if (firstText?.nodeValue) {
      // If an editor flattened a styled checkbox to text, remove only its
      // leading marker. Never reinterpret an ordinary paragraph using a glyph.
      firstText.nodeValue = input
        ? firstText.nodeValue.replace(/^ /, "")
        : firstText.nodeValue.replace(/^[☑☒☐] ?/, "");
    }
    const before = paragraph.previousElementSibling;
    const list = before?.matches('ul[data-type="taskList"]')
      ? before
      : doc.createElement("ul");
    if (list !== before) {
      list.setAttribute("data-type", "taskList");
      paragraph.before(list);
    }
    const item = doc.createElement("li");
    item.setAttribute("data-type", "taskItem");
    item.setAttribute("data-checked", String(checked));
    paragraph.classList.remove("ddoc-word-checked", "ddoc-word-unchecked");
    item.append(paragraph);
    list.append(item);
  }
  return doc.body.innerHTML;
}
