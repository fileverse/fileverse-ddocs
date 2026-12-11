import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createCommentStore } from './comment-store';
import {
  CommentDecorationExtension,
  type CommentAnchor,
} from '../extensions/comment/comment-decoration-plugin';
import { SuggestionTrackingExtension } from '../extensions/suggestion/suggestion-tracking-extension';
import {
  destroyTracked,
  endOf,
  makeEditor,
  pressKey,
  selectText,
  track,
} from '../extensions/caret-marks/test-helpers';

describe('editing within a suggestion draft', () => {
  afterEach(destroyTracked);

  function setup(
    schemaVersion: number,
    content = '<p>ABC old DEF</p>',
    original = 'ABC old DEF',
  ) {
    const ydoc = new Y.Doc();
    const store = createCommentStore();
    const submitted = { current: [] as CommentAnchor[] };
    const drafts = { current: [] as CommentAnchor[] };
    let suggesting = false;
    const editor = track(
      makeEditor(schemaVersion, content, {
        ydoc,
        extensions: [
          CommentDecorationExtension.configure({
            getAnchors: () => [...submitted.current, ...drafts.current],
            getDraftCaret: () => store.getState().suggestionCaret,
          }),
          SuggestionTrackingExtension.configure({
            getIsSuggestionMode: () => suggesting,
            onDraftArrow: (direction) =>
              store.getState().moveSuggestionCaret(direction),
            onDraftClick: (caret) =>
              store.getState().focusSuggestionCaret(caret),
            onDeleteAtCursor: (direction) =>
              store.getState().deleteAtCursorOrUndoActiveDraft(direction),
            onUndo: () => store.getState().undoLastKeystrokeInActiveDraft(),
          }),
        ],
      }),
    );
    suggesting = true;
    const type = (value: string) =>
      store.getState().appendToDraftAtCursor(value);
    store.getState().setExternalDepsRef({
      current: {
        editor,
        ydoc,
        commentAnchorsRef: submitted,
        draftAnchorsRef: drafts,
        setActiveCommentId: () => {},
        focusCommentWithActiveId: () => {},
        ensResolutionUrl: '',
      },
    });
    editor.on('selectionUpdate', () =>
      store.getState().syncActiveSuggestionDraftAtCursor(),
    );
    editor.view.focus();
    const preview = () => editor.view.dom.querySelector('.suggestion-add');
    const textBeforeCaret = () =>
      preview()?.querySelector('.suggestion-draft-caret')?.previousSibling
        ?.textContent;
    const submitAndAccept = () => {
      store.getState().submitDraft(drafts.current[0].id);
      expect(submitted.current).toHaveLength(1);
      expect(preview()?.querySelector('.suggestion-draft-caret')).toBeNull();
      expect(editor.state.doc.textContent).toBe(original);
      suggesting = false;
      store.getState().acceptSuggestion(submitted.current[0].id);
    };
    return { editor, store, type, preview, textBeforeCaret, submitAndAccept };
  }

  it.each([1, 2])(
    'inserts in the middle without editing the document (v%s)',
    (version) => {
      const { editor, type, preview, store, textBeforeCaret, submitAndAccept } =
        setup(version);
      editor.commands.setTextSelection(endOf(editor, 'ABC'));
      type(' Thusday');
      for (let step = 0; step < 4; step++) pressKey(editor, 'ArrowLeft');
      expect(textBeforeCaret()).toBe(' Thu');
      expect(store.getState().activeSuggestionDraftIdAtCursor).not.toBeNull();
      type('r');
      expect(preview()?.textContent).toBe(' Thursday');
      expect(textBeforeCaret()).toBe(' Thur');
      editor.commands.setTextSelection(endOf(editor, 'DEF'));
      expect(store.getState().activeSuggestionDraftIdAtCursor).toBeNull();
      expect(preview()?.querySelector('.suggestion-draft-caret')).toBeNull();
      submitAndAccept();
      expect(editor.state.doc.textContent).toBe('ABC Thursday old DEF');
    },
  );

  it('deletes beside the caret and undoes that edit in the same Replace draft', () => {
    const { editor, store, type, preview, textBeforeCaret, submitAndAccept } =
      setup(2);
    selectText(editor, 'old');
    const { from, to } = editor.state.selection;
    store.getState().startDeleteDraft(from, to);
    type('ne👩🏾‍💻w');
    pressKey(editor, 'ArrowLeft');
    pressKey(editor, 'Backspace');
    expect(preview()?.textContent).toBe('new');
    store.getState().undoLastKeystrokeInActiveDraft();
    expect(preview()?.textContent).toBe('ne👩🏾‍💻w');
    expect(textBeforeCaret()).toBe('ne👩🏾‍💻');
    pressKey(editor, 'Delete');
    expect(preview()?.textContent).toBe('ne👩🏾‍💻');
    store.getState().undoLastKeystrokeInActiveDraft();
    pressKey(editor, 'Backspace');
    submitAndAccept();
    expect(editor.state.doc.textContent).toBe('ABC new DEF');
  });

  it.each([
    { shift: false, kind: 'block', nodes: ['paragraph', 'paragraph'] },
    { shift: true, kind: 'soft', nodes: ['paragraph', 'hardBreak'] },
  ])(
    'edits both sides of a $kind break without removing it',
    ({ shift, kind, nodes }) => {
      const { editor, store, type, preview, textBeforeCaret, submitAndAccept } =
        setup(2);
      editor.commands.setTextSelection(endOf(editor, 'ABC'));
      type('first');
      store.getState().appendBreakToDraftAtCursor(shift);
      type('lne');
      for (let step = 0; step < 3; step++) pressKey(editor, 'ArrowLeft');
      pressKey(editor, 'Backspace'); // At start of the second line: keep the break.
      pressKey(editor, 'ArrowRight');
      type('i');
      expect(textBeforeCaret()).toBe('li');
      store.getState().undoLastKeystrokeInActiveDraft();
      expect(textBeforeCaret()).toBe('l');
      type('i');
      for (let step = 0; step < 3; step++) pressKey(editor, 'ArrowLeft');
      pressKey(editor, 'Delete'); // At end of the first line: keep the break.
      type('!');
      expect(
        preview()?.querySelector(`[data-suggestion-break="${kind}"]`),
      ).not.toBeNull();
      expect(textBeforeCaret()).toBe('first!');
      submitAndAccept();
      expect(editor.state.doc.textContent).toBe('ABCfirst!line old DEF');
      const structure: string[] = [];
      editor.state.doc.descendants((node) => {
        if (node.isTextblock || node.type.name === 'hardBreak')
          structure.push(node.type.name);
      });
      expect(structure).toEqual(nodes);
    },
  );

  it('edits the next list item without mixing the decoration marker into the text', () => {
    const { editor, store, type, preview, textBeforeCaret, submitAndAccept } =
      setup(
        2,
        '<ol><li><p>First</p></li><li><p>Last</p></li></ol>',
        'FirstLast',
      );
    editor.commands.setTextSelection(endOf(editor, 'First'));
    store.getState().appendBreakToDraftAtCursor(false);
    type('scnd');
    pressKey(editor, 'ArrowLeft');
    pressKey(editor, 'ArrowLeft');
    pressKey(editor, 'ArrowLeft');
    expect(preview()?.classList.contains('suggestion-list-item-preview')).toBe(
      true,
    );
    expect(textBeforeCaret()).toBe('s');
    type('e');
    pressKey(editor, 'ArrowRight');
    type('o');
    submitAndAccept();
    const items: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'listItem') items.push(node.textContent);
    });
    expect(items).toEqual(['First', 'second', 'Last']);
  });

  it('does not bring back text when Backspace reaches a break', () => {
    const { editor, store, type, preview } = setup(2);
    editor.commands.setTextSelection(endOf(editor, 'ABC'));
    type('first');
    store.getState().appendBreakToDraftAtCursor(false);
    type('b');
    pressKey(editor, 'Backspace');
    pressKey(editor, 'Backspace');
    expect(
      preview()?.querySelector('.suggestion-paragraph-line')?.textContent,
    ).toBe('​');
    expect(
      preview()?.querySelector('[data-suggestion-break="block"]'),
    ).not.toBeNull();
  });
});
