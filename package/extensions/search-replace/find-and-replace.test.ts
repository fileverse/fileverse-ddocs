import { Editor } from '@tiptap/react';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHeadlessExtensions } from '../../hooks/use-headless-editor';
import { applySearchTerm } from './utils';

const ITEMS =
  '<ul><li><p>cat one</p></li><li><p>cat two</p></li><li><p>cat three</p></li>' +
  '<li><p>cat four</p></li><li><p>cat five</p></li></ul>';
const LIST = `${ITEMS}<p>cat para</p>`;

const paragraphs = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'paragraph') out.push(node.textContent);
  });
  return out;
};

const startOf = (editor: Editor, text: string) => {
  let pos = -1;
  editor.state.doc.descendants((node, at) => {
    if (node.isText && node.text === text) pos = at;
  });
  return pos;
};

const typeAtEndOf = (editor: Editor, text: string, typed: string) =>
  editor.commands.insertContentAt(startOf(editor, text) + text.length, typed);

// One step set: a match appears before "cat one", the one in "cat five" goes.
const moveAMatch = (editor: Editor) => {
  const five = startOf(editor, 'cat five');
  const intro = startOf(editor, 'intro') + 'intro'.length;
  editor.view.dispatch(
    editor.state.tr
      .delete(five, five + 'cat '.length)
      .insertText(' cat', intro),
  );
};

const next = (editor: Editor, times: number) => {
  for (let i = 0; i < times; i++) editor.commands.goToNextResult();
};

const replaceWith = (editor: Editor, term: string) => {
  editor.commands.setReplaceTerm(term);
  editor.commands.replace();
};

describe.each([
  ['v1', 1],
  ['v2', 2],
])(
  'current find match and other people’s edits — %s',
  (_label, schemaVersion) => {
    let a: Editor;
    let b: Editor;

    beforeEach(() => {
      const docA = new Y.Doc();
      const docB = new Y.Doc();
      docA.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== 'remote') Y.applyUpdate(docB, update, 'remote');
      });
      docB.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== 'remote') Y.applyUpdate(docA, update, 'remote');
      });
      const make = (ydoc: Y.Doc) =>
        new Editor({
          extensions: getHeadlessExtensions({ ydoc, schemaVersion }),
          textDirection: 'auto',
        });
      a = make(docA);
      b = make(docB);
    });

    afterEach(() => {
      a.destroy();
      b.destroy();
    });

    it('keeps the match you navigated to when a peer edits the same list', () => {
      a.commands.setContent(LIST);
      applySearchTerm(a, 'cat');
      next(a, 1);
      typeAtEndOf(b, 'cat four', '!');
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'cat one',
        'dog two',
        'cat three',
        'cat four!',
        'cat five',
        'cat para',
      ]);
    });

    it('keeps the first match of a fresh search when a peer edits the same list', () => {
      a.commands.setContent(LIST);
      a.commands.setTextSelection(a.state.doc.content.size - 1);
      applySearchTerm(a, 'cat');
      typeAtEndOf(b, 'cat four', '!');
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'dog one',
        'cat two',
        'cat three',
        'cat four!',
        'cat five',
        'cat para',
      ]);
    });

    it('keeps the navigated match when a peer adds a match before it', () => {
      a.commands.setContent(LIST);
      applySearchTerm(a, 'cat');
      next(a, 4);
      typeAtEndOf(b, 'cat one', ' cat');
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'cat one cat',
        'cat two',
        'cat three',
        'cat four',
        'dog five',
        'cat para',
      ]);
    });

    it('keeps the first match of a fresh search when a peer adds a match after it', () => {
      a.commands.setContent(LIST);
      a.commands.setTextSelection(a.state.doc.content.size - 1);
      applySearchTerm(a, 'cat');
      typeAtEndOf(b, 'cat four', ' cat');
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'dog one',
        'cat two',
        'cat three',
        'cat four cat',
        'cat five',
        'cat para',
      ]);
    });

    it('keeps the first match when one peer update changes matches on both sides', () => {
      a.commands.setContent(`<p>intro</p>${LIST}`);
      a.commands.setTextSelection(a.state.doc.content.size - 1);
      applySearchTerm(a, 'cat');
      moveAMatch(b);
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'intro cat',
        'dog one',
        'cat two',
        'cat three',
        'cat four',
        'five',
        'cat para',
      ]);
    });

    it('moves on with Enter after a peer edits the list holding every match', () => {
      a.commands.setContent(ITEMS);
      applySearchTerm(a, 'cat');
      typeAtEndOf(b, 'cat four', '!');
      next(a, 1);
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'cat one',
        'dog two',
        'cat three',
        'cat four!',
        'cat five',
        '', // the editor keeps an empty paragraph after a list
      ]);
    });

    it('follows the engine for your own edit that moves a match', () => {
      a.commands.setContent(`<p>intro</p>${LIST}`);
      a.commands.setTextSelection(a.state.doc.content.size - 1);
      applySearchTerm(a, 'cat');
      moveAMatch(a);
      replaceWith(a, 'dog');
      expect(paragraphs(a)).toEqual([
        'intro cat',
        'dog one',
        'cat two',
        'cat three',
        'cat four',
        'five',
        'cat para',
      ]);
    });
  },
);
