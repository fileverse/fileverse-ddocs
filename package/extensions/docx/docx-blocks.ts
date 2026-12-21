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
  if (!html.includes("ddoc-word-") && !html.includes('type="checkbox"'))
    return html;

  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const paragraph of doc.querySelectorAll<HTMLParagraphElement>(
    "p.ddoc-word-code",
  )) {
    const pre = doc.createElement("pre");
    const code = doc.createElement("code");
    pre.style.cssText = paragraph.style.cssText;
    for (const br of paragraph.querySelectorAll("br")) br.replaceWith("\n");
    code.textContent = paragraph.textContent;
    pre.append(code);
    paragraph.replaceWith(pre);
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
