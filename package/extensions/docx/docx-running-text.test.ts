import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { readDocxRunningText } from './docx-running-text';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const P = 'http://schemas.openxmlformats.org/package/2006/relationships';

const paragraph = (runs: string) => `<w:p>${runs}</w:p>`;
const run = (content: string) => `<w:r>${content}</w:r>`;
const staticText = (value: string) => run(`<w:t>${value}</w:t>`);
const field = (type: string) => run(`<w:fldChar w:fldCharType="${type}"/>`);
const part = (kind: 'hdr' | 'ftr', body: string) => `<w:${kind} xmlns:w="${W}">${body}</w:${kind}>`;

describe('DOCX running text fallback', () => {
  it('keeps referenced static text once, escapes it, and does not retain cached page results', async () => {
    const section = '<w:sectPr><w:headerReference r:id="head"/><w:footerReference r:id="foot"/><w:headerReference r:id="external"/><w:footerReference r:id="traversal"/></w:sectPr>';
    const zip = new JSZip()
      .file('word/document.xml', `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body><w:p><w:pPr>${section}</w:pPr></w:p>${section}</w:body></w:document>`)
      .file('word/_rels/document.xml.rels', `<Relationships xmlns="${P}">
        <Relationship Id="head" Type="${R}/header" Target="header1.xml"/>
        <Relationship Id="foot" Type="${R}/footer" Target="/word/footer1.xml"/>
        <Relationship Id="external" Type="${R}/header" TargetMode="External" Target="header2.xml"/>
        <Relationship Id="traversal" Type="${R}/footer" Target="../footer2.xml"/>
      </Relationships>`)
      .file('word/header1.xml', part('hdr', paragraph(staticText('QA &lt;header&gt; &amp; notes'))))
      .file('word/footer1.xml', part('ftr',
        paragraph(staticText('Page ') + field('begin') + run('<w:instrText> PA</w:instrText>') +
          run('<w:instrText>GE </w:instrText>') + field('separate') + staticText('123')) +
        paragraph(staticText('456') + field('end') + staticText(' of ') +
          '<w:fldSimple w:instr="NUMPAGES"><w:r><w:t>789</w:t></w:r></w:fldSimple>' +
          '<w:fldSimple w:instr="PAGE"><w:r><w:t>000</w:t></w:r></w:fldSimple>')))
      .file('word/header2.xml', part('hdr', paragraph(staticText('external'))))
      .file('word/header3.xml', part('hdr', paragraph(staticText('unreferenced'))))
      .file('footer2.xml', part('ftr', paragraph(staticText('traversal'))));

    expect(await readDocxRunningText(zip)).toBe(
      '<h2>Imported headers and footers (text only)</h2><h3>Header</h3><p>QA &lt;header&gt; &amp; notes</p>' +
      '<h3>Footer</h3><p>Page [page number]</p><p>of [page number]</p>',
    );
  });

  it('omits the appendix for a document without references', async () => {
    const zip = new JSZip().file('word/document.xml', `<w:document xmlns:w="${W}"><w:body/></w:document>`);
    expect(await readDocxRunningText(zip)).toBe('');
  });

  const fixturePath = process.env.DDOC_RUNNING_TEXT_FIXTURE;
  it.runIf(Boolean(fixturePath))('keeps only static running text from the Google Docs QA export', async () => {
    const zip = await JSZip.loadAsync(await readFile(fixturePath!));
    const html = await readDocxRunningText(zip);
    expect(html).toContain('QA-HEADER · Running header for advanced import tests');
    expect(html).toContain('QA-FOOTER · Page [page number]');
  });
});
