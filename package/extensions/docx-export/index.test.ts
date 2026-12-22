import { Editor } from '@tiptap/react';
import { Packer } from 'docx';
import { Blob as NodeBlob, Buffer } from 'node:buffer';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { getHeadlessExtensions } from '../../hooks/use-headless-editor';
import { createCommentAnchorFromEditor } from '../comment/comment-decoration-plugin';
import { collectDocxTabs, collectDocxThreads } from './comments';
import { buildDocx, buildDocxFromTabs, prepareDocx } from './index';
import { collectDocxImages } from './images';
import { renderMermaid } from '../code-block/render-mermaid-html';

vi.mock('../code-block/render-mermaid-html', () => ({ renderMermaid: vi.fn() }));

let editor: Editor | undefined;
let ydoc: Y.Doc | undefined;

afterEach(() => {
  vi.unstubAllGlobals();
  editor?.destroy();
  ydoc?.destroy();
});

const makeEditor = (
  schemaVersion: 1 | 2,
  html: string,
  optionalExtensions?: string[],
) => {
  ydoc = new Y.Doc();
  editor = new Editor({
    textDirection: 'auto',
    extensions: getHeadlessExtensions({
      ydoc,
      schemaVersion,
      optionalExtensions,
    }),
  });
  editor.commands.setContent(html);
  return editor;
};

const xml = async (zip: JSZip, path: string) => {
  const part = await zip.file(path)?.async('text');
  if (!part) throw new Error(`Missing ${path}`);
  return new DOMParser().parseFromString(part, 'application/xml');
};

describe("Word export", () => {
  it.each([1, 2] as const)(
    'embeds Mermaid previews without losing source, comments or normal code (schema %s)',
    async (schemaVersion) => {
      const { state } = makeEditor(
        schemaVersion,
        '<pre data-language="mermaid"><code>graph LR; A--&gt;B</code></pre>' +
          '<pre data-language="mermaid"><code>invalid diagram</code></pre>' +
          '<pre data-language="javascript"><code>const x = 1;</code></pre>',
      );
      const bytes = Uint8Array.from(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAY5sPOUAAAAASUVORK5CYII=',
          'base64',
        ),
      );
      vi.mocked(renderMermaid).mockImplementation(async (_id, source) => {
        if (source === 'invalid diagram') throw new Error('Invalid Mermaid');
        return {
          diagramType: 'flowchart',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80"><rect width="160" height="80"/></svg>',
        };
      });
      vi.stubGlobal('Blob', NodeBlob);
      vi.stubGlobal(
        'Image',
        class {
          naturalWidth = 320;
          naturalHeight = 160;
          async decode() {}
        },
      );
      const context = vi
        .spyOn(HTMLCanvasElement.prototype, 'getContext')
        .mockImplementation(
          () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
        );
      const toBlob = vi
        .spyOn(HTMLCanvasElement.prototype, 'toBlob')
        .mockImplementation((callback) =>
          callback(
            new NodeBlob([bytes], { type: 'image/png' }) as unknown as Blob,
          ),
        );
      let from = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText && node.text?.includes('graph LR')) from = pos;
      });
      try {
        const word = await prepareDocx(
          [
            {
              doc: state.doc,
              threads: [
                {
                  author: 'Alex',
                  text: 'Diagram source',
                  replies: [],
                  range: { from, to: from + 8 },
                },
              ],
            },
          ],
          'Mermaid',
        );
        const zip = await JSZip.loadAsync(await Packer.toBuffer(word));
        const document = await xml(zip, 'word/document.xml');
        const parts = zip.file(/^word\/media\/.+\.png$/);
        expect(parts).toHaveLength(1);
        expect(await parts[0].async('uint8array')).toEqual(bytes);
        expect(document.getElementsByTagName('w:drawing')).toHaveLength(1);
        const [anchor] = [
          ...document.getElementsByTagName('w:commentRangeStart'),
        ];
        expect(anchor.nextElementSibling?.textContent).toBe('graph LR');
        const paragraphs = [...document.getElementsByTagName('w:p')];
        expect(paragraphs.map((p) => p.textContent)).toEqual([
          '',
          'graph LR; A-->B',
          'invalid diagram',
          'const x = 1;',
          '',
        ]);
        expect(
          document.getElementsByTagName('wp:extent')[0].getAttribute('cx'),
        ).toBe('1524000');
      } finally {
        context.mockRestore();
        toBlob.mockRestore();
        vi.mocked(renderMermaid).mockReset();
      }
    },
  );

  it.each([1, 2] as const)(
    'keeps code line breaks, tabs, and an explicit page break (schema %s)',
    async (schemaVersion) => {
      const { state } = makeEditor(
        schemaVersion,
        '<pre><code>before\nCURRENT\n\t  next\nafter</code></pre>' +
          '<div data-type="page-break"></div><p>New page</p>',
      );
      let from = -1;
      state.doc.descendants((node, pos) => {
        if (node.text?.startsWith('before\n')) from = pos + 'before\n'.length;
      });
      expect(from).toBeGreaterThan(0);
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(
          buildDocx(state.doc, 'Code', [
            {
              author: 'Alex',
              text: 'Check these lines',
              replies: [],
              range: { from, to: from + 'CURRENT\n\t  next'.length },
            },
          ]),
        ),
      );
      const document = await xml(zip, 'word/document.xml');
      const [start] = [...document.getElementsByTagName('w:commentRangeStart')];
      const highlighted: string[] = [];
      for (
        let run = start.nextElementSibling;
        run && run.tagName !== 'w:commentRangeEnd';
        run = run.nextElementSibling
      ) {
        for (const child of run.children) {
          if (child.tagName === 'w:t') highlighted.push(child.textContent!);
          if (child.tagName === 'w:br') highlighted.push('\n');
          if (child.tagName === 'w:tab') highlighted.push('\t');
        }
      }
      expect(highlighted.join('')).toBe('CURRENT\n\t  next');
      const [code, pageBreak, nextPage] =
        document.getElementsByTagName('w:p');
      expect(code.getElementsByTagName('w:br')).toHaveLength(3);
      expect(
        pageBreak.getElementsByTagName('w:br')[0]?.getAttribute('w:type'),
      ).toBe('page');
      expect(pageBreak.textContent).toBe('');
      expect(nextPage.textContent).toBe('New page');
    },
  );

  it.each([1, 2] as const)(
    "preserves checked and unchecked tasks (schema %s)",
    async (schemaVersion) => {
      const { state } = makeEditor(
        schemaVersion,
        '<ul data-type="taskList">' +
          '<li data-type="taskItem" data-checked="true"><p>Done</p></li>' +
          '<li data-type="taskItem" data-checked="false"><p>Pending</p></li>' +
          "</ul>",
      );
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(buildDocx(state.doc, "Tasks")),
      );
      const document = await xml(zip, "word/document.xml");

      const paragraphs = [...document.getElementsByTagName('w:p')].filter(
        (p) => p.textContent?.trim(),
      );
      expect(paragraphs.map((p) => p.textContent?.trim())).toEqual([
        'Done',
        'Pending',
      ]);
      expect(paragraphs.map((p) =>
        p.getElementsByTagName('w14:checkbox')[0]
          ?.getElementsByTagName('w14:checked')[0]?.getAttribute('w14:val'),
      )).toEqual(['1', '0']);
      expect(document.getElementsByTagName("w:numPr")).toHaveLength(0);
    },
  );

  it.each([1, 2] as const)(
    "preserves native table cells and their comment ranges (schema %s)",
    async (schemaVersion) => {
      const { state } = makeEditor(
        schemaVersion,
        "<table><tbody>" +
          '<tr><th colspan="2"><p>Budget</p></th></tr>' +
          "<tr><td><p>Travel</p></td><td><p>50</p></td></tr>" +
          "</tbody></table>",
      );
      let from = -1;
      state.doc.descendants((node, pos) => {
        if (node.text === "50") from = pos;
      });
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(
          buildDocx(state.doc, "Budget", [
            {
              author: "Alex",
              text: "Check amount",
              replies: [],
              range: { from, to: from + 2 },
            },
          ]),
        ),
      );
      const document = await xml(zip, "word/document.xml");
      expect(document.getElementsByTagName("w:tbl")).toHaveLength(1);
      const [header, body] = [...document.getElementsByTagName("w:tr")];
      expect(header.textContent).toBe("Budget");
      expect(header.getElementsByTagName('w:tblHeader')).toHaveLength(1);
      expect(
        header.getElementsByTagName('w:shd')[0]?.getAttribute('w:fill'),
      ).toBe('F3F4F6');
      const [bold] = [...header.getElementsByTagName('w:b')];
      expect(bold).toBeDefined();
      expect(bold.getAttribute('w:val')).not.toBe('false');
      expect(body.getElementsByTagName('w:tblHeader')).toHaveLength(0);
      expect(body.getElementsByTagName('w:shd')).toHaveLength(0);
      expect(
        header.getElementsByTagName("w:gridSpan")[0]?.getAttribute("w:val"),
      ).toBe("2");
      const cells = [...body.getElementsByTagName("w:tc")];
      expect(cells.map((cell) => cell.textContent)).toEqual(["Travel", "50"]);
      expect(cells[0].getElementsByTagName("w:commentRangeStart")).toHaveLength(
        0,
      );
      const [start] = [...cells[1].getElementsByTagName("w:commentRangeStart")];
      expect(start?.nextElementSibling?.textContent).toBe("50");
      expect(cells[1].getElementsByTagName("w:commentReference")).toHaveLength(
        1,
      );
    },
  );

  it.each([1, 2] as const)(
    'keeps side-by-side columns, a shaded callout and a real divider (schema %s)',
    async (schemaVersion) => {
      const { state } = makeEditor(
        schemaVersion,
        '<div data-type="columns" data-layout="align-right">' +
          '<div data-type="column"><p>Wide</p></div>' +
          '<div data-type="column"><p>Narrow</p></div></div>' +
          '<div data-type="columns"><div data-type="column"><p>Left</p></div>' +
          '<div data-type="column"><p>Middle</p><p>Middle again</p></div>' +
          '<div data-type="column"><p>Right</p></div></div>' +
          '<aside data-type="callout"><p>Important <em>detail</em></p>' +
          '<p>Second paragraph</p></aside><hr><p>After divider</p>',
      );
      let from = -1;
      state.doc.descendants((node, pos) => {
        if (node.text === 'Middle again') from = pos;
      });
      expect(from).toBeGreaterThan(0);
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(
          buildDocx(state.doc, 'Layout', [
            {
              author: 'Alex',
              text: 'Review this column',
              replies: [],
              range: { from, to: from + 'Middle again'.length },
            },
          ]),
        ),
      );
      const document = await xml(zip, 'word/document.xml');
      const [wideColumns, columns, callout] = [
        ...document.getElementsByTagName('w:tbl'),
      ];
      expect(
        [...wideColumns.getElementsByTagName('w:gridCol')].map((cell) =>
          cell.getAttribute('w:w'),
        ),
      ).toEqual(['6240', '3120']);
      expect(wideColumns.nextElementSibling?.tagName).toBe('w:p');
      expect(wideColumns.nextElementSibling?.nextElementSibling).toBe(columns);
      const cells = [...columns.getElementsByTagName('w:tc')];
      expect(cells.map((cell) => cell.textContent)).toEqual([
        'Left',
        'MiddleMiddle again',
        'Right',
      ]);
      expect(
        [...columns.getElementsByTagName('w:gridCol')].map((cell) =>
          cell.getAttribute('w:w'),
        ),
      ).toEqual(['3120', '3120', '3120']);
      expect(
        columns.getElementsByTagName('w:insideV')[0]?.getAttribute('w:val'),
      ).toBe('nil');
      const [anchor] = [
        ...cells[1].getElementsByTagName('w:commentRangeStart'),
      ];
      expect(anchor?.nextElementSibling?.textContent).toBe('Middle again');
      expect(callout.getElementsByTagName('w:tc')).toHaveLength(1);
      expect(
        [...callout.getElementsByTagName('w:p')].map(
          (paragraph) => paragraph.textContent,
        ),
      ).toEqual(['Important detail', 'Second paragraph']);
      expect(
        callout.getElementsByTagName('w:shd')[0]?.getAttribute('w:fill'),
      ).toBe('F3F4F6');
      expect(
        callout.getElementsByTagName('w:left')[0]?.getAttribute('w:val'),
      ).toBe('single');
      const border = document.getElementsByTagName('w:pBdr')[0];
      expect(
        border.getElementsByTagName('w:bottom')[0]?.getAttribute('w:val'),
      ).toBe('single');
      expect(border.parentElement?.parentElement?.textContent).toBe('');
      expect(document.documentElement.textContent).not.toContain('────────');
    },
  );

  it.each([1, 2] as const)(
    'writes paragraph direction without reversing a mixed Latin run (schema %s)',
    async (schemaVersion) => {
      const { state } = makeEditor(
        schemaVersion,
        '<p dir="rtl" style="text-align:right">مرحبا <strong>DOCX</strong> 123</p>' +
          '<p dir="auto">123 שלום</p><p dir="ltr">مرحبا</p>' +
          '<p dir="auto">123 Latin שלום</p>',
      );
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(buildDocx(state.doc, 'RTL')),
      );
      const document = await xml(zip, 'word/document.xml');
      const paragraphs = [...document.getElementsByTagName('w:p')];
      expect(
        paragraphs.map(
          (paragraph) => paragraph.getElementsByTagName('w:bidi').length,
        ),
      ).toEqual([1, 1, 0, 0]);
      expect(
        paragraphs[0].getElementsByTagName('w:jc')[0]?.getAttribute('w:val'),
      ).toBe('left'); // With w:bidi, DOCX encodes right alignment as left.
      const runs = [...paragraphs[0].getElementsByTagName('w:r')];
      expect(
        runs
          .find((run) => run.textContent?.includes('مرحبا'))
          ?.getElementsByTagName('w:rtl'),
      ).toHaveLength(1);
      expect(
        runs
          .find((run) => run.textContent === 'DOCX')
          ?.getElementsByTagName('w:rtl'),
      ).toHaveLength(0);
      expect(paragraphs[3].getElementsByTagName('w:rtl')).toHaveLength(0);
    },
  );

  it('keeps H4–H6 native and regular without dropping explicit bold', async () => {
    const { state } = makeEditor(
      2,
      '<h3>Heading three</h3><h4>Regular <strong>bold</strong></h4>' +
        '<h5>Heading five</h5><h6>Heading six</h6>',
    );
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(buildDocx(state.doc, 'Heading weights')),
    );
    const doc = await xml(zip, 'word/document.xml');
    const paragraphs = [...doc.getElementsByTagName('w:p')].filter(
      (paragraph) => paragraph.textContent?.trim(),
    );
    expect(
      paragraphs.map((p) =>
        p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val'),
      ),
    ).toEqual(['Heading3', 'Heading4', 'Heading5', 'Heading6']);
    const bolds = (p: Element) =>
      [...p.getElementsByTagName('w:b')].map(
        (b) => b.getAttribute('w:val') !== 'false',
      );
    expect(paragraphs.map(bolds)).toEqual([
      [true],
      [false, true],
      [false],
      [false],
    ]);
    const styles = await xml(zip, 'word/styles.xml');
    for (const id of ['Heading4', 'Heading5', 'Heading6']) {
      const style = [...styles.getElementsByTagName('w:style')].find(
        (s) => s.getAttribute('w:styleId') === id,
      );
      expect(style?.getElementsByTagName('w:b')[0]?.getAttribute('w:val')).toBe(
        'false',
      );
    }
  });

  it('resolves only the generic monospace family and preserves named fonts', async () => {
    const { state } = makeEditor(
      2,
      '<p><span style="font-family:monospace">Generic</span>' +
        '<span style="font-family:Consolas, monospace">Named</span></p>' +
        '<p>Default</p>',
    );
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(
        buildDocxFromTabs([{ doc: state.doc }], 'Fonts', {
          fontFamily: 'monospace',
        }),
      ),
    );
    const doc = await xml(zip, 'word/document.xml');
    const runs = [...doc.getElementsByTagName('w:r')];
    expect(
      runs.map((r) => [
        r.textContent,
        r.getElementsByTagName('w:rFonts')[0]?.getAttribute('w:ascii'),
      ]),
    ).toEqual([
      ['Generic', 'Courier New'],
      ['Named', 'Consolas'],
      ['Default', 'Courier New'],
    ]);
  });

  it.each([1, 2] as const)(
    'exports safe media links instead of embed placeholders (schema %s)',
    async (schemaVersion) => {
      const { state } = makeEditor(schemaVersion, '<p>before</p>');
      const { schema } = state;
      const media = [
        schema.nodes.iframe.create({
          src: 'https://www.youtube-nocookie.com/embed/abcdefghijk?start=90',
        }),
        schema.nodes.iframe.create({
          src: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fartist%2Ftrack',
        }),
        schema.nodes.embeddedTweet.create({ tweetId: '896523232098078720' }),
        schema.nodes.iframe.create({
          src: 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com.example.com%2Fartist%2Ftrack',
        }),
        schema.nodes.iframe.create({
          src: 'https://www.youtube.com.example.com/embed/abcdefghijk',
        }),
        schema.nodes.embeddedTweet.create({ tweetId: 'not-a-status-id' }),
      ];
      const doc = schema.nodes.doc.createChecked(
        null,
        schemaVersion === 1
          ? media.map((n) => schema.nodes.dBlock.createChecked(null, n))
          : media,
      );
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(buildDocx(doc, 'Embedded media')),
      );
      const result = await xml(zip, 'word/document.xml');
      const rels = await xml(zip, 'word/_rels/document.xml.rels');
      const relationships = new Map(
        [...rels.getElementsByTagName('Relationship')].map((r) => [
          r.getAttribute('Id'),
          r.getAttribute('Target'),
        ]),
      );
      expect(
        [...result.getElementsByTagName('w:hyperlink')].map((link) => [
          link.textContent,
          relationships.get(link.getAttribute('r:id')),
        ]),
      ).toEqual([
        [
          'Watch on YouTube',
          'https://www.youtube.com/watch?v=abcdefghijk&t=90',
        ],
        ['Listen on SoundCloud', 'https://soundcloud.com/artist/track'],
        ['View post on X', 'https://twitter.com/i/status/896523232098078720'],
      ]);
      expect(
        [...result.getElementsByTagName('w:p')]
          .slice(-3)
          .map((p) => p.textContent),
      ).toEqual([
        '[iframe not embedded]',
        '[iframe not embedded]',
        '[embeddedTweet not embedded]',
      ]);
    },
  );

  for (const schemaVersion of [1, 2] as const) {
    it(`anchors a posted thread to the second repeated phrase across formatting (schema ${schemaVersion})`, async () => {
      const { state } = makeEditor(
        schemaVersion,
        '<p>apple pie</p><p>Another apple <strong>pie</strong> here</p><p>Last line</p>',
      );
      let from = -1;
      state.doc.descendants((node, pos) => {
        if (node.text?.startsWith('Another apple')) from = pos + 8;
      });
      const relative = createCommentAnchorFromEditor(editor!, from, from + 9)!;
      const threads = collectDocxThreads(
        state,
        [
          {
            id: 'thread',
            commentIndex: 0,
            displayName: 'Alex',
            content: 'Check & confirm',
            createdAt: new Date('2023-01-02T09:12:34Z'),
            selectedContent: 'apple pie',
            replies: [
              {
                commentIndex: 0,
                displayName: 'Sam',
                content: 'Confirmed\nSecond line',
                createdAt: new Date('2023-01-03T16:37:45Z'),
              },
              { commentIndex: 2, displayName: 'Lee', content: 'Agreed' },
              { content: 'local draft reply' },
              { commentIndex: 1, deleted: true, content: 'deleted reply' },
            ],
          },
          {
            id: 'resolved',
            commentIndex: 6,
            resolved: true,
            content: 'Resolved thread',
            replies: [{ commentIndex: 0, content: 'Reply to resolved thread' }],
          },
          {
            id: 'missing',
            commentIndex: 1,
            content: 'Lost anchor',
            selectedContent: 'Old quote',
          },
          {
            id: 'other',
            commentIndex: 2,
            tabId: 'other',
            content: 'other tab',
          },
          {
            id: 'whole-doc',
            commentIndex: 5,
            content: 'Whole document comment',
          },
          { id: 'draft', content: 'local draft' },
          {
            id: 'deleted',
            deleted: true,
            commentIndex: 3,
            content: 'deleted thread',
          },
          {
            id: 'suggestion',
            isSuggestion: true,
            commentIndex: 4,
            content: 'a suggestion',
          },
        ],
        [
          { id: 'thread', ...relative, resolved: false, deleted: false },
          { id: 'resolved', ...relative, resolved: true, deleted: false },
        ],
        'default',
      );
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(buildDocx(state.doc, 'Review', threads)),
      );
      const document = await xml(zip, 'word/document.xml');
      const comments = await xml(zip, 'word/comments.xml');
      const starts = Array.from(
        document.getElementsByTagName('w:commentRangeStart'),
      );
      const ends = Array.from(
        document.getElementsByTagName('w:commentRangeEnd'),
      );
      const references = Array.from(
        document.getElementsByTagName('w:commentReference'),
      );
      for (const markers of [starts, ends, references]) {
        expect(markers.map((marker) => marker.getAttribute('w:id'))).toEqual([
          '0',
          '1',
          '2',
        ]);
      }
      const runs: Element[] = [];
      for (
        let run = starts[2].nextElementSibling;
        run && run !== ends[0];
        run = run.nextElementSibling
      ) {
        runs.push(run);
      }
      expect(runs.map((run) => run.textContent)).toEqual(['apple ', 'pie']);
      expect(runs[1].getElementsByTagName('w:b')).toHaveLength(1);
      expect(starts[0].parentElement?.textContent).toBe(
        'Another apple pie here',
      );

      const entries = Array.from(comments.getElementsByTagName('w:comment'));
      expect(
        entries.map((entry) => [
          entry.getAttribute('w:author'),
          entry.textContent,
        ]),
      ).toEqual([
        ['Alex', 'Check & confirm'],
        ['Sam', 'ConfirmedSecond line'],
        ['Lee', 'Agreed'],
      ]);
      expect(entries[0].getAttribute('w:date')).toBe(
        '2023-01-02T09:12:34.000Z',
      );
      expect(entries[1].getAttribute('w:date')).toBe(
        '2023-01-03T16:37:45.000Z',
      );
      const paragraphIds = entries.map((entry) =>
        Array.from(entry.getElementsByTagName('w:p'))
          .at(-1)
          ?.getAttribute('w14:paraId'),
      );
      expect(paragraphIds.every((id) => id && /^[0-9A-F]{8}$/i.test(id))).toBe(
        true,
      );
      const extended = await xml(zip, 'word/commentsExtended.xml');
      expect(
        Array.from(extended.getElementsByTagName('w15:commentEx')).map(
          (entry) => [
            entry.getAttribute('w15:paraId'),
            entry.getAttribute('w15:paraIdParent'),
          ],
        ),
      ).toEqual([
        [paragraphIds[0], null],
        [paragraphIds[1], paragraphIds[0]],
        [paragraphIds[2], paragraphIds[0]],
      ]);
      expect(
        await zip.file('word/_rels/document.xml.rels')?.async('string'),
      ).toContain('relationships/commentsExtended');
      expect(await zip.file('[Content_Types].xml')?.async('string')).toContain(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml',
      );
      expect(threads).toHaveLength(1);
      expect(document.documentElement.textContent).not.toMatch(
        /Comments without a text anchor|Old quote|Lost anchor|Whole document comment|other tab|local draft|deleted thread|a suggestion/,
      );
    });
  }

  it.each([1, 2] as const)(
    'keeps comments on their own tab in one Word file (schema %s)',
    async (schemaVersion) => {
      const first = makeEditor(schemaVersion, '<p>First repeated phrase</p>');
      const second = new Editor({
        extensions: getHeadlessExtensions({
          ydoc,
          field: 'second',
          schemaVersion,
        }),
      });
      try {
        second.commands.setContent('<p>Second repeated phrase</p>');
        const makeAnchor = (tab: Editor, id: string) => {
          let from = -1;
          tab.state.doc.descendants((node, pos) => {
            if (node.text?.endsWith('repeated phrase'))
              from = pos + node.text.length - 'repeated phrase'.length;
          });
          expect(from).toBeGreaterThan(0);
          const anchor = createCommentAnchorFromEditor(
            tab,
            from,
            from + 'repeated phrase'.length,
          );
          if (!anchor) throw new Error('Expected comment anchor');
          return { id, ...anchor, resolved: false, deleted: false };
        };
        const firstAnchor = makeAnchor(first, 'first-comment');
        const secondAnchor = makeAnchor(second, 'second-comment');
        const before = Y.encodeStateAsUpdate(ydoc!);
        const tabs = collectDocxTabs(
          first.state,
          ydoc!,
          [
            { id: 'default', name: 'First tab', emoji: null },
            { id: 'second', name: 'Second tab', emoji: null, depth: 2 },
          ],
          [
            {
              id: 'first-comment',
              commentIndex: 0,
              content: 'First annotation',
              replies: [{ commentIndex: 0, content: 'First reply' }],
            },
            {
              id: 'second-comment',
              tabId: 'second',
              commentIndex: 1,
              content: 'Second annotation',
            },
            {
              id: 'resolved',
              tabId: 'second',
              commentIndex: 4,
              resolved: true,
              content: 'Resolved thread on another tab',
              replies: [{ commentIndex: 0, content: 'Reply to resolved thread' }],
            },
            {
              id: 'mismatch',
              tabId: 'second',
              commentIndex: 2,
              content: 'Wrong-tab annotation',
            },
            {
              id: 'unanchored',
              tabId: 'second',
              commentIndex: 3,
              content: 'Unanchored annotation',
            },
          ],
          [
            firstAnchor,
            secondAnchor,
            { ...secondAnchor, id: 'resolved', resolved: true },
            { ...firstAnchor, id: 'mismatch' },
          ],
          'default',
        );
        expect(Y.encodeStateAsUpdate(ydoc!)).toEqual(before);
        const zip = await JSZip.loadAsync(
          await Packer.toBuffer(buildDocxFromTabs(tabs, 'All tabs')),
        );
        const document = await xml(zip, 'word/document.xml');
        const comments = await xml(zip, 'word/comments.xml');
        const starts = [
          ...document.getElementsByTagName('w:commentRangeStart'),
        ];
        expect(starts.map((start) => start.getAttribute('w:id'))).toEqual([
          '0',
          '1',
          '2',
        ]);
        expect(starts.map((start) => start.parentElement?.textContent)).toEqual(
          [
            'First repeated phrase',
            'First repeated phrase',
            'Second repeated phrase',
          ],
        );
        expect(
          [starts[1], starts[2]].map(
            (start) => start.nextElementSibling?.textContent,
          ),
        ).toEqual(['repeated phrase', 'repeated phrase']);
        expect(
          [...comments.getElementsByTagName('w:comment')].map((comment) => [
            comment.getAttribute('w:id'),
            comment.textContent,
          ]),
        ).toEqual([
          ['0', 'First annotation'],
          ['1', 'First reply'],
          ['2', 'Second annotation'],
        ]);
        expect(
          [...document.getElementsByTagName('w:pStyle')].map((style) =>
            style.getAttribute('w:val'),
          ),
        ).toEqual(['Heading1', 'Heading2']);
        expect(document.documentElement.textContent).toContain(
          'First tabFirst repeated phraseSecond tabSecond repeated phrase',
        );
      } finally {
        second.destroy();
      }
    },
  );

  for (const schemaVersion of [1, 2] as const) {
    it(`writes fonts, sizes and paragraph alignment in schema ${schemaVersion}`, async () => {
      const { state } = makeEditor(
        schemaVersion,
        '<p style="text-align:center"><span style="font-family:Georgia;font-size:20px">Center</span></p>' +
          '<p style="text-align:right">Right</p><p style="text-align:justify">Justify</p>',
      );
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(
          buildDocxFromTabs([{ doc: state.doc }], 'Formatting', {
            fontFamily: 'Arial, sans-serif',
          }),
        ),
      );
      const document = await xml(zip, 'word/document.xml');
      expect(
        [...document.getElementsByTagName('w:jc')].map((x) =>
          x.getAttribute('w:val'),
        ),
      ).toEqual(['center', 'right', 'both']);
      expect(
        [...document.getElementsByTagName('w:r')].map((run) =>
          run.getElementsByTagName('w:rFonts')[0]?.getAttribute('w:ascii'),
        ),
      ).toEqual(['Georgia', 'Arial', 'Arial']);
      expect(
        document
          .getElementsByTagName('w:r')[0]
          .getElementsByTagName('w:sz')[0]
          .getAttribute('w:val'),
      ).toBe('30');
    });
  }

  for (const schemaVersion of [1, 2] as const) {
    it(`keeps dDocs heading rhythm, explicit zero and line spacing in schema ${schemaVersion}`, async () => {
      const { state } = makeEditor(
        schemaVersion,
        '<h1>Take your time</h1>' +
          '<p style="margin-top:5pt;margin-bottom:0pt;line-height:1.8">Just breathe</p>' +
          '<p style="line-height:21px">Again</p>',
      );
      const zip = await JSZip.loadAsync(
        await Packer.toBuffer(
          buildDocxFromTabs([{ doc: state.doc }], 'Rhythm'),
        ),
      );
      const doc = await xml(zip, 'word/document.xml');
      const spacings = [...doc.getElementsByTagName('w:spacing')];
      expect(
        spacings.map((el) =>
          ['before', 'after', 'line', 'lineRule'].map((attr) =>
            el.getAttribute(`w:${attr}`),
          ),
        ),
      ).toEqual([
        ['0', '360', '276', 'auto'],
        ['100', '0', '360', 'auto'],
        ['0', '0', '315', 'atLeast'],
      ]);
      const h1 = doc.getElementsByTagName('w:p')[0];
      expect(h1.getElementsByTagName('w:pStyle')[0].getAttribute('w:val')).toBe(
        'Heading1',
      );
      const run = h1.getElementsByTagName('w:r')[0];
      expect(run.getElementsByTagName('w:sz')[0].getAttribute('w:val')).toBe(
        '48',
      );
      expect(run.getElementsByTagName('w:b')).toHaveLength(1);
      expect(run.getElementsByTagName('w:color')[0].getAttribute('w:val')).toBe(
        '222222',
      );
    });
  }

  it('exports the light palette color selected in the editor', async () => {
    const activeEditor = makeEditor(2, '<p>Rose text</p>');
    activeEditor.chain().selectAll().setColor('var(--color-editor-rose)').run();

    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(buildDocx(activeEditor.state.doc, 'Palette')),
    );
    const document = await xml(zip, 'word/document.xml');
    expect(
      document.getElementsByTagName('w:color')[0]?.getAttribute('w:val'),
    ).toBe('B30000');
  });

  it('exports authored text and highlight colors as native Word formatting', async () => {
    const { state } = makeEditor(
      2,
      '<p><span style="color:rgb(31, 72, 100)">Color</span><mark data-color="#fbdb85">Highlight</mark></p>',
    );
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(buildDocx(state.doc, 'Colors')),
    );
    const doc = await xml(zip, 'word/document.xml');
    expect(doc.getElementsByTagName('w:color')[0].getAttribute('w:val')).toBe(
      '1F4864',
    );
    expect(doc.getElementsByTagName('w:shd')[0].getAttribute('w:fill')).toBe(
      'FBDB85',
    );
  });

  it('uses the chosen paper size without upscaling the intrinsic-size image', async () => {
    const { state } = makeEditor(
      2,
      '<img src="https://example.org/breathe.gif" width="100%">',
    );
    const image = {
      data: new Uint8Array([71, 73, 70, 56, 57, 97]).buffer,
      type: 'gif' as const,
      width: 500,
      height: 260,
    };
    const images = await collectDocxImages([state.doc], {
      read: async () => image,
    });
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(
        buildDocxFromTabs(
          [{ doc: state.doc }],
          'Paper',
          { paper: 'a4', orientation: 'landscape' },
          images,
        ),
      ),
    );
    const doc = await xml(zip, 'word/document.xml');
    const page = doc.getElementsByTagName('w:pgSz')[0];
    expect(
      ['w:w', 'w:h', 'w:orient'].map((attr) => page.getAttribute(attr)),
    ).toEqual(['16845', '11910', 'landscape']);
    const extent = doc.getElementsByTagName('wp:extent')[0];
    expect([extent.getAttribute('cx'), extent.getAttribute('cy')]).toEqual([
      '4762500',
      '2476500',
    ]);
  });

  it('packages decrypted private image bytes directly', async () => {
    const { state } = makeEditor(2, '<p>Before</p>');
    const media = state.schema.nodes.resizableMedia.create({
      'media-type': 'secure-img',
      version: '2',
      mimeType: 'image/png',
      ipfsHash: 'available',
    });
    const missing = state.schema.nodes.resizableMedia.create({
      ...media.attrs,
      ipfsHash: 'missing',
      alt: 'Unavailable private image',
    });
    const doc = state.doc.copy(
      state.doc.content.addToEnd(media).addToEnd(missing),
    );
    const data = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAY5sPOUAAAAASUVORK5CYII=',
        'base64',
      ),
    ).buffer;
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('atob', () => {
      throw new Error('Unexpected base64 decoding');
    });
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:decode',
      revokeObjectURL,
    });
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 1;
        naturalHeight = 1;
        async decode() {}
      },
    );

    const word = await prepareDocx([{ doc }], 'Private image', {
      ipfsImageFetchFn: async ({ ipfsHash }) => {
        if (ipfsHash === 'missing') throw new Error('Image unavailable');
        return {
          file: Object.assign(new File([], 'image.png'), {
            arrayBuffer: async () => data,
          }),
          url: 'blob:decrypted',
        };
      },
    });
    const zip = await JSZip.loadAsync(await Packer.toBuffer(word));
    const parts = zip.file(/^word\/media\/.+\.png$/);
    expect(parts).toHaveLength(1);
    expect(await parts[0].async('uint8array')).toEqual(new Uint8Array(data));
    expect(
      (await xml(zip, 'word/document.xml')).documentElement.textContent,
    ).toContain('[Media not embedded: Unavailable private image]');
    expect(revokeObjectURL.mock.calls).toEqual([
      ['blob:decrypted'],
      ['blob:decode'],
    ]);
  });

  it('embeds local image bytes even when the browser rejects data URL fetches', async () => {
    const base64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAY5sPOUAAAAASUVORK5CYII=';
    const { state } = makeEditor(2, '<p>Before</p>');
    const media = state.schema.nodes.resizableMedia.create({
      'media-type': 'secure-img',
      src: `data:image/png;base64,${base64}`,
    });
    const doc = state.doc.copy(state.doc.content.addToEnd(media));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Blocked by CSP')),
    );
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:decoded-image',
      revokeObjectURL: () => undefined,
    });
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 1;
        naturalHeight = 1;
        async decode() {}
      },
    );

    const images = await collectDocxImages([doc]);
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(
        buildDocxFromTabs([{ doc }], 'Private image', {}, images),
      ),
    );
    const parts = zip.file(/^word\/media\/.+\.png$/);
    expect(parts).toHaveLength(1);
    expect(await parts[0].async('base64')).toBe(base64);
    expect(
      (await xml(zip, 'word/document.xml')).getElementsByTagName('w:drawing'),
    ).toHaveLength(1);
  });

  it('embeds an image across tabs and does not fail export when another image is unavailable', async () => {
    const { state } = makeEditor(
      2,
      '<p>Before</p><img src="https://example.org/good.png" alt="Good image">' +
        '<img src="https://example.org/unavailable.png" alt="Missing image"><p>After</p>',
    );
    const bytes = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAY5sPOUAAAAASUVORK5CYII=',
      ),
      (char) => char.charCodeAt(0),
    );
    const read = vi.fn(async (src: string) => {
      if (src.endsWith('unavailable.png'))
        throw new Error('Image fetch failed');
      return { data: bytes.buffer, type: 'png' as const, width: 1, height: 1 };
    });
    const tabs = [{ doc: state.doc }, { doc: state.doc }];
    const images = await collectDocxImages(
      tabs.map(({ doc }) => doc),
      { read },
    );
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(buildDocxFromTabs(tabs, 'Images', {}, images)),
    );
    const document = await xml(zip, 'word/document.xml');
    const media = zip.file(/^word\/media\/.+\.png$/);
    expect(media).toHaveLength(1);
    expect(await media[0].async('uint8array')).toEqual(bytes);
    expect(document.getElementsByTagName('w:drawing')).toHaveLength(2);
    expect(document.documentElement.textContent).toContain(
      '[Media not embedded: Missing image]',
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps the full range of each legacy comment across styled runs', () => {
    const { state } = makeEditor(
      2,
      '<p>Before <span data-comment-id="first">apple <strong>pie</strong></span> after</p>' +
        '<p><span data-comment-id="second">Other phrase</span></p>',
      ['comment'],
    );
    const threads = collectDocxThreads(
      state,
      [
        {
          id: 'first',
          commentIndex: 0,
          selectedContent: 'apple pie',
          content: 'First note',
        },
        {
          id: 'second',
          commentIndex: 1,
          selectedContent: 'Other phrase',
          content: 'Second note',
        },
        { id: 'missing', commentIndex: 2, selectedContent: 'Not in the document' },
      ],
      [],
      'default',
    );
    expect(
      threads.map(({ text, range }) => [
        text,
        state.doc.textBetween(range.from, range.to),
      ]),
    ).toEqual([
      ['First note', 'apple pie'],
      ['Second note', 'Other phrase'],
    ]);
  });

it("keeps quote and code block formatting distinct from body text", async () => {
  const { state } = makeEditor(
    2,
    "<blockquote><p>Quoted text</p></blockquote><pre><code>print(x)</code></pre><p>Body</p>",
  );
  const zip = await JSZip.loadAsync(
    await Packer.toBuffer(buildDocx(state.doc, "Formatting")),
  );
  const document = await xml(zip, "word/document.xml");
  const [quote, code, body] = document.getElementsByTagName("w:p");
  expect(quote.textContent).toBe("Quoted text");
  expect(quote.getElementsByTagName("w:pBdr")).toHaveLength(1);
  expect(code.textContent).toBe("print(x)");
  expect(code.getElementsByTagName("w:rFonts")[0].getAttribute("w:ascii")).toBe(
    "Consolas",
  );
  expect(code.getElementsByTagName("w:shd")).toHaveLength(1);
  expect(body.getElementsByTagName("w:pBdr")).toHaveLength(0);
  expect(body.getElementsByTagName("w:shd")).toHaveLength(0);
});

it.each([1, 2] as const)(
  "keeps start=0 and independent nested list sequences (schema %s)",
  async (schemaVersion) => {
    const { state } = makeEditor(
      schemaVersion,
      '<ol start="0"><li><p>Zero</p><ol start="4"><li><p>First nested</p></li></ol></li>' +
        '<li><p>One</p><ol start="4"><li><p>Second nested</p></li></ol></li></ol>',
    );
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(buildDocx(state.doc, "Numbering")),
    );
    const document = await xml(zip, "word/document.xml");
    const numbering = await xml(zip, "word/numbering.xml");
    const markers = [...document.getElementsByTagName("w:numPr")];
    expect(
      markers.map((marker) => marker.parentElement?.parentElement?.textContent),
    ).toEqual(["Zero", "First nested", "One", "Second nested"]);
    expect(
      markers.map((marker) =>
        marker.getElementsByTagName("w:ilvl")[0].getAttribute("w:val"),
      ),
    ).toEqual(["0", "1", "0", "1"]);

    const lists = new Map(
      [...numbering.getElementsByTagName("w:num")].map((entry) => [
        entry.getAttribute("w:numId"),
        entry,
      ]),
    );
    const [outer, nested, nextOuter, nextNested] = markers.map((marker) =>
      marker.getElementsByTagName("w:numId")[0].getAttribute("w:val"),
    );
    expect(nextOuter).toBe(outer);
    expect(new Set([outer, nested, nextNested]).size).toBe(3);
    expect(
      [outer, nested, nextNested].map((id) =>
        lists
          .get(id)
          ?.getElementsByTagName("w:startOverride")[0]
          ?.getAttribute("w:val"),
      ),
    ).toEqual(["0", "4", "4"]);
    expect(
      lists
        .get(nested)
        ?.getElementsByTagName("w:abstractNumId")[0]
        .getAttribute("w:val"),
    ).toBe(
      lists
        .get(nextNested)
        ?.getElementsByTagName("w:abstractNumId")[0]
        .getAttribute("w:val"),
    );
    const nestedDefinition = [...numbering.getElementsByTagName("w:lvl")].find(
      (level) =>
        level.getElementsByTagName("w:start")[0]?.getAttribute("w:val") === "4",
    );
    expect(
      nestedDefinition
        ?.getElementsByTagName("w:lvlText")[0]
        .getAttribute("w:val"),
    ).toBe("%2.");
  },
);

  it('writes alphabetic and Roman nested list markers', async () => {
    const { state } = makeEditor(
      2,
      '<ol start="0"><li><p>Zero</p><ol><li><p>Alpha</p><ol><li><p>Roman</p></li></ol></li></ol></li></ol>',
    );
    const zip = await JSZip.loadAsync(await Packer.toBuffer(buildDocx(state.doc, 'Parity')));
    const numbering = await xml(zip, 'word/numbering.xml');
    const formats = [...numbering.getElementsByTagName('w:lvl')].reduce(
      (found, level) => {
        found[level.getAttribute('w:ilvl')!] ??= [];
        found[level.getAttribute('w:ilvl')!].push(
          level.getElementsByTagName('w:numFmt')[0]?.getAttribute('w:val'),
        );
        return found;
      }, {} as Record<string, (string | null | undefined)[]>,
    );
    expect(formats['0']).toContain('decimal');
    expect(formats['1']).toContain('lowerLetter');
    expect(formats['2']).toContain('lowerRoman');
  });

  it('exports editable heading, list and link without including comments by default', async () => {
    const { state } = makeEditor(
      2,
      '<h2>Plan</h2><ol start="3"><li><p>First item</p></li><li><p><a href="https://example.org/">Read more</a></p></li></ol>',
    );
    const zip = await JSZip.loadAsync(
      await Packer.toBuffer(buildDocx(state.doc, 'Plan')),
    );
    const document = await xml(zip, 'word/document.xml');
    const numberings = await xml(zip, 'word/numbering.xml');
    const rels = await xml(zip, 'word/_rels/document.xml.rels');
    expect(
      document.getElementsByTagName('w:pStyle')[0].getAttribute('w:val'),
    ).toBe('Heading2');
    expect(document.getElementsByTagName('w:numPr')).toHaveLength(2);
    expect(
      [...numberings.getElementsByTagName('w:start')].map((el) =>
        el.getAttribute('w:val'),
      ),
    ).toContain('3');
    expect(document.getElementsByTagName('w:hyperlink')[0].textContent).toBe(
      'Read more',
    );
    expect(
      [...rels.getElementsByTagName('Relationship')].map((el) =>
        el.getAttribute('Target'),
      ),
    ).toContain('https://example.org/');
    expect(document.getElementsByTagName('w:commentReference')).toHaveLength(0);
  });
});
