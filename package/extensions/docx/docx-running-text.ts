import type JSZip from 'jszip';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

function readParagraphs(root: Element): string[] {
  const fields: { code: string; separated: boolean }[] = [];
  const paragraphs: string[] = [];
  const fieldText = (code: string) => /^\s*PAGE(?:\s|$)/i.test(code) ? '[page number]' : '';

  function visit(node: Element, emit: (text: string) => void) {
    if (node.namespaceURI === WORD) {
      switch (node.localName) {
        case 'p':
        case 'del':
          return;
        case 'fldSimple':
          if (!fields.length) emit(fieldText(node.getAttributeNS(WORD, 'instr') ?? ''));
          return;
        case 'fldChar': {
          const type = node.getAttributeNS(WORD, 'fldCharType');
          if (type === 'begin') fields.push({ code: '', separated: false });
          const field = fields[fields.length - 1];
          if (type === 'separate' && field && !field.separated) {
            field.separated = true;
            if (fields.length === 1) emit(fieldText(field.code));
          }
          if (type === 'end' && field) {
            fields.pop();
            if (!fields.length && !field.separated) emit(fieldText(field.code));
          }
          return;
        }
        case 'instrText': {
          const field = fields[fields.length - 1];
          if (field && !field.separated) field.code += node.textContent ?? '';
          return;
        }
        case 't':
          if (!fields.length) emit(node.textContent ?? '');
          return;
        case 'br':
        case 'cr':
        case 'tab':
          if (!fields.length) emit(' ');
          return;
      }
    }
    for (const child of Array.from(node.children)) visit(child, emit);
  }

  for (const paragraph of Array.from(root.getElementsByTagNameNS(WORD, 'p'))) {
    // Ignore text from embedded drawings' nested paragraphs.
    let ancestor = paragraph.parentElement;
    while (ancestor && ancestor !== root && !(ancestor.namespaceURI === WORD &&
      ['p', 'del', 'sectPrChange'].includes(ancestor.localName))) ancestor = ancestor.parentElement;
    if (ancestor !== root) continue;
    let text = '';
    for (const child of Array.from(paragraph.children)) visit(child, (part) => { text += part; });
    if (text.trim()) paragraphs.push(text.trim());
  }
  return paragraphs;
}

/** Read only referenced, internal Word headers/footers; return labeled body HTML. */
export async function readDocxRunningText(zip: JSZip, documentDom?: Document): Promise<string> {
  const parser = new DOMParser();
  const read = async (path: string) => {
    const xml = await zip.file(path)?.async('string');
    return xml ? parser.parseFromString(xml, 'application/xml') : null;
  };
  const source = documentDom ?? await read('word/document.xml');
  if (!source) return '';
  const sections = Array.from(source.getElementsByTagNameNS(WORD, 'sectPr'));
  if (!sections.length) return '';
  const relationships = await read('word/_rels/document.xml.rels');
  if (!relationships) return '';
  const refs = new Map(Array.from(relationships.getElementsByTagNameNS(PACKAGE_REL, 'Relationship'),
    (rel) => [rel.getAttribute('Id'), rel]));
  const out = document.createElement('div');
  const appendText = (tag: string, text: string) => {
    const node = document.createElement(tag);
    node.textContent = text;
    out.append(node);
  };
  const seen = new Set<string>();

  for (const section of sections) {
    const parent = section.parentElement;
    if (parent?.namespaceURI !== WORD || !['body', 'pPr'].includes(parent.localName)) continue;
    for (const ref of Array.from(section.children)) {
      if (ref.namespaceURI !== WORD) continue;
      const kind = ref.localName === 'headerReference' ? 'header' :
        ref.localName === 'footerReference' ? 'footer' : null;
      if (!kind) continue;
      const id = ref.getAttributeNS(OFFICE_REL, 'id');
      if (!id) continue;
      const relation = refs.get(id);
      const mode = relation?.getAttribute('TargetMode');
      if (relation?.getAttribute('Type') !== `${OFFICE_REL}/${kind}` || (mode && mode !== 'Internal'))
        continue;
      const target = relation.getAttribute('Target') ?? '';
      // Accept only simple local XML part names relative to word/, or the same
      // package-absolute path. No URL, traversal, fragments or subdirectories.
      const match = /^(?:\/word\/)?([a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.xml)$/.exec(target);
      if (!match) continue;
      const path = `word/${match[1]}`;
      if (seen.has(path)) continue;
      const part = (await read(path))?.documentElement;
      if (part?.namespaceURI !== WORD || part.localName !== (kind === 'header' ? 'hdr' : 'ftr')) continue;
      seen.add(path);
      const paragraphs = readParagraphs(part);
      if (!paragraphs.length) continue;
      if (!out.childElementCount) appendText('h2', 'Imported headers and footers (text only)');
      appendText('h3', kind === 'header' ? 'Header' : 'Footer');
      for (const paragraph of paragraphs) appendText('p', paragraph);
    }
  }
  return out.innerHTML;
}
