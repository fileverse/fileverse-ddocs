import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { describe, expect, it } from 'vitest';
import { prepareDocxLayout } from './docx-layout-fidelity';
import { readDocxSpacingFromArchive } from './docx-spacing';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';

async function createFixture(body: string) {
  return new JSZip().file('word/document.xml',
    `<w:document xmlns:w="${WORD}" xmlns:wp="${DRAWING}"><w:body>${body}</w:body></w:document>`,
  );
}

describe('DOCX layout import', () => {
  it('preserves inline formatting around an explicit page break and ignores other break kinds', async () => {
    const zip = await createFixture('<w:p><w:r><w:t>one</w:t><w:br w:type="page"/><w:t>two</w:t><w:br/><w:t>three</w:t></w:r></w:p>');
    const layout = await prepareDocxLayout(zip);
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const { value } = await mammoth.convertToHtml({ buffer } as never);
    const html = layout.restoreHtml(await readDocxSpacingFromArchive(
      Uint8Array.from(buffer).buffer, value,
    ));
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(Array.from(doc.body.children).map(node => [node.tagName, node.textContent]))
      .toEqual([['P', 'one'], ['DIV', ''], ['P', 'twothree']]);
    expect(doc.body.querySelector('div[data-type="page-break"]')).not.toBeNull();
    expect(doc.body.querySelector('p:last-child br')).not.toBeNull();
  });

  it('replaces a dedicated break paragraph and leaves comment markers and soft breaks alone', async () => {
    const zip = await createFixture('<w:p><w:r><w:br w:type="page"/><w:br w:type="page"/></w:r></w:p>');
    const layout = await prepareDocxLayout(zip);
    const xml = await zip.file('word/document.xml')!.async('string');
    const marker = new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(WORD, 't')[0].textContent;
    expect(layout.restoreHtml(`<p>before<br>comment-marker</p><h2>${marker}${marker}</h2><p>next</p>`)).toBe(
      '<p>before<br>comment-marker</p><div data-type="page-break"></div><div data-type="page-break"></div><p>next</p>',
    );
  });

  it('maps side-aligned square wrapping without matching image descriptions or order', async () => {
    const zip = await createFixture(`<w:p><w:r><w:drawing>
      <wp:anchor behindDoc="0"><wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH>
      <wp:extent cx="952500"/><wp:wrapSquare wrapText="left"/><wp:docPr descr="original description"/>
      </wp:anchor>
      <wp:anchor><wp:positionH relativeFrom="column"><wp:posOffset>952500</wp:posOffset></wp:positionH>
      <wp:wrapSquare wrapText="bothSides"/><wp:docPr descr="different"/>
      </wp:anchor></w:drawing></w:r></w:p>`);
    const layout = await prepareDocxLayout(zip);
    expect(layout.changed).toBe(true);
    const xml = await zip.file('word/document.xml')!.async('string');
    const marker = new DOMParser().parseFromString(xml, 'application/xml')
      .getElementsByTagNameNS(DRAWING, 'docPr')[0].getAttribute('descr');
    expect(layout.restoreHtml(`<p><img src="/ordinary" alt="original description"><img src="/run" alt="${marker}"></p>`))
      .toBe('<p><img src="/ordinary" alt="original description"><img src="/run" alt="original description" width="100" datafloat="right"></p>');
  });

  it.runIf(Boolean(process.env.DOCX_LAYOUT_QA_FIXTURE))('restores the fixture page break', async () => {
    const zip = await JSZip.loadAsync(await readFile(process.env.DOCX_LAYOUT_QA_FIXTURE!));
    const layout = await prepareDocxLayout(zip);
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const { value } = await mammoth.convertToHtml({ buffer } as never, { ignoreEmptyParagraphs: false });
    const html = layout.restoreHtml(await readDocxSpacingFromArchive(Uint8Array.from(buffer).buffer, value));
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.body.querySelector('div[data-type="page-break"]')?.nextElementSibling?.textContent)
      .toContain('Page break, PNG and code block');
  });
});
