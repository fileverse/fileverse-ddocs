import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { Editor } from '@tiptap/react';
import {
  backspace,
  destroyTracked,
  endOf,
  makeEditor,
  selectText,
  stampBlock,
  textblocks,
  track,
  type,
} from './caret-marks/test-helpers';
import { Editor as TiptapEditor } from '@tiptap/react';
import type { AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyle } from '@tiptap/extension-text-style';
import { FontSize } from './font-size/font-size';
import { LineHeight } from './line-height';

afterEach(destroyTracked);

/** The font size the editor draws block `index` at: what sets its line floor. */
const blockSize = (editor: Editor, index = 0) =>
  (editor.view.nodeDOM(textblocks(editor)[index].pos) as HTMLElement).style
    .fontSize;

const TEN_PX_STAMP = JSON.stringify([
  { type: 'textStyle', attrs: { fontSize: '10px' } },
]);

describe.each([
  ['v1 (dBlock)', 1],
  ['v2 (flat)', 2],
])('line height strut in the editor — %s', (_label, v) => {
  it('draws a paragraph at its text size', () => {
    const editor = track(makeEditor(v, '<p>hello</p>'));
    selectText(editor, 'hello');
    editor.commands.setFontSize('10px');
    expect(blockSize(editor)).toBe('10px');
  });

  it('drops the strut when unsized text joins', () => {
    const editor = track(makeEditor(v, '<p>hello</p>'));
    selectText(editor, 'hello');
    editor.commands.setFontSize('10px');
    expect(blockSize(editor)).toBe('10px');
    editor.commands.setTextSelection(endOf(editor, 'hello'));
    editor.commands.unsetMark('textStyle');
    type(editor, 'z');
    expect(blockSize(editor)).toBe('');
  });

  it('drops the strut when the text goes back to the default size', () => {
    const editor = track(makeEditor(v, '<p>hello</p>'));
    selectText(editor, 'hello');
    editor.commands.setFontSize('10px');
    expect(blockSize(editor)).toBe('10px');
    selectText(editor, 'hello');
    editor.commands.unsetFontSize();
    expect(blockSize(editor)).toBe('');
  });

  it('draws a heading at its text size', () => {
    const editor = track(makeEditor(v, '<h2>title</h2>'));
    selectText(editor, 'title');
    editor.commands.setFontSize('14px');
    expect(blockSize(editor)).toBe('14px');
  });

  it('reaches a paragraph in a list item', () => {
    const editor = track(makeEditor(v, '<ul><li><p>alpha</p></li></ul>'));
    selectText(editor, 'alpha');
    editor.commands.setFontSize('10px');
    expect(blockSize(editor)).toBe('10px');
  });

  it('keeps the size across type and Backspace on a stamped line', () => {
    const editor = track(makeEditor(v, '<p>aa</p><p></p>'));
    stampBlock(editor, textblocks(editor)[1].pos, TEN_PX_STAMP);
    editor.commands.setTextSelection(textblocks(editor)[1].pos + 1);
    type(editor, 'x');
    expect(blockSize(editor, 1)).toBe('10px');
    backspace(editor);
    expect(blockSize(editor, 1)).toBe('10px');
  });

  it('follows undo and redo', () => {
    const editor = track(makeEditor(v, '<p>hello</p>'));
    selectText(editor, 'hello');
    editor.commands.setFontSize('10px');
    editor.commands.undo();
    expect(blockSize(editor)).toBe('');
    editor.commands.redo();
    expect(blockSize(editor)).toBe('10px');
  });

  it("follows a collaborator's size change", () => {
    const ydoc = new Y.Doc();
    const local = track(makeEditor(v, '<p>hello</p>', { ydoc }));
    const remote = track(makeEditor(v, null, { ydoc }));
    selectText(local, 'hello');
    local.commands.setFontSize('10px');
    expect(blockSize(remote)).toBe('10px');
  });

  it('takes the smaller of mixed pt and px sizes', () => {
    const editor = track(
      makeEditor(
        v,
        '<p><span style="font-size: 9pt">a</span><span style="font-size: 10px">b</span></p>',
      ),
    );
    expect(blockSize(editor)).toBe('10px');
  });

  // ProseMirror removes a dropped decoration's properties from the element, so
  // losing the strut must not strip a legacy paragraph's own font size.
  it("keeps a legacy paragraph's size when its strut goes away", () => {
    const editor = track(makeEditor(v, '<p style="font-size: 12px">hello</p>'));
    expect(blockSize(editor)).toBe('12px');
    editor.commands.insertContentAt(
      endOf(editor, 'hello'),
      '<span data-type="inlineMath" data-latex="x"></span>',
    );
    expect(blockSize(editor)).toBe('12px');
  });

  it("leaves an empty legacy paragraph at its stamp's size", () => {
    const editor = track(makeEditor(v, '<p style="font-size: 12px"></p>'));
    stampBlock(
      editor,
      textblocks(editor)[0].pos,
      JSON.stringify([{ type: 'textStyle', attrs: { fontSize: '24px' } }]),
    );
    expect(blockSize(editor)).toBe('24px');
  });

  it('opening an existing doc draws the strut and writes nothing', () => {
    const source = new Y.Doc();
    const author = track(makeEditor(v, '<p>hello</p>', { ydoc: source }));
    selectText(author, 'hello');
    author.commands.setFontSize('10px');

    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
    let updates = 0;
    ydoc.on('update', () => {
      updates += 1;
    });
    const reader = track(makeEditor(v, null, { ydoc }));
    expect(blockSize(reader)).toBe('10px');
    expect(updates).toBe(0);
  });
});

// The ddoc table cell is a React node view, which jsdom never renders; nested
// paragraphs are schema-agnostic, so stock Tiptap tables show the same thing.
it('draws a paragraph in a table cell at its text size', () => {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new TiptapEditor({
    element,
    extensions: [
      StarterKit,
      TableKit,
      TextStyle,
      FontSize,
      LineHeight,
    ] as AnyExtension[],
    content: '<table><tbody><tr><td><p>bravo</p></td></tr></tbody></table>',
  });
  selectText(editor, 'bravo');
  editor.commands.setFontSize('10px');
  const cell = editor.view.dom.querySelector('td p') as HTMLElement;
  expect(cell.style.fontSize).toBe('10px');
  editor.destroy();
  element.remove();
});
