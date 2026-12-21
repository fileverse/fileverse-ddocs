import { Editor } from '@tiptap/react';
import { Packer } from 'docx';
import { Blob as NodeBlob } from 'node:buffer';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { getHeadlessExtensions } from '../../hooks/use-headless-editor';
import { createCommentAnchorFromEditor } from '../comment/comment-decoration-plugin';
import { collectDocxTabs, collectDocxThreads } from './comments';
import { buildDocx, buildDocxFromTabs } from './index';
import { collectDocxImages } from './images';

let editor: Editor | undefined;
let ydoc: Y.Doc | undefined;

afterEach(() => {
  vi.unstubAllGlobals();
  editor?.destroy();
  ydoc?.destroy();
});

const makeEditor = (schemaVersion: 1 | 2, html: string) => {
  ydoc = new Y.Doc();
  editor = new Editor({
    extensions: getHeadlessExtensions({ ydoc, schemaVersion }),
  });
  editor.commands.setContent(html);
  return editor;
};

const xml = async (zip: JSZip, path: string) => {
  const part = await zip.file(path)?.async('text');
  if (!part) throw new Error(`Missing ${path}`);
  return new DOMParser().parseFromString(part, 'application/xml');
};

describe('Word export', () => {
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
            selectedContent: 'apple pie',
            replies: [
              {
                commentIndex: 0,
                displayName: 'Sam',
                content: 'Confirmed\nSecond line',
              },
              { commentIndex: 2, displayName: 'Lee', content: 'Agreed' },
              { content: 'local draft reply' },
              { commentIndex: 1, deleted: true, content: 'deleted reply' },
            ],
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
        [{ id: 'thread', ...relative, resolved: false, deleted: false }],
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
          [firstAnchor, secondAnchor, { ...firstAnchor, id: 'mismatch' }],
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
    const images = await collectDocxImages([state.doc], async () => image);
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
      read,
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
