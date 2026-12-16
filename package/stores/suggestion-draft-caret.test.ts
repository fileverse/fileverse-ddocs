import { afterEach, describe, expect, it, vi } from 'vitest';
import { Plugin } from '@tiptap/pm/state';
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
    const onResolveComment = vi.fn();
    const onDeleteComment = vi.fn();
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
            onTextInput: (text) => store.getState().appendToDraftAtCursor(text),
            onDraftArrow: (direction) =>
              store.getState().moveSuggestionCaret(direction),
            onDraftClick: (caret) =>
              store.getState().focusSuggestionCaret(caret),
            onDeleteAtCursor: (direction) =>
              store.getState().deleteAtCursorOrUndoActiveDraft(direction),
            onUndo: () => store.getState().undoLastKeystrokeInActiveDraft(),
            onRedo: () => store.getState().redoSuggestionDraftEdit(),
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
        onResolveComment,
        onDeleteComment,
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
    const submit = () => {
      const id = drafts.current[0].id;
      store.getState().submitDraft(id);
      return id;
    };
    const submitAndAccept = () => {
      submit();
      expect(submitted.current).toHaveLength(1);
      expect(preview()?.querySelector('.suggestion-draft-caret')).toBeNull();
      expect(editor.state.doc.textContent).toBe(original);
      suggesting = false;
      store.getState().acceptSuggestion(submitted.current[0].id);
    };
    return {
      editor,
      store,
      type,
      preview,
      textBeforeCaret,
      submit,
      submitAndAccept,
      onResolveComment,
      onDeleteComment,
      setSuggesting: (value: boolean) => {
        suggesting = value;
      },
    };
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

  it.each([
    ['add', 'ABC new old DEF'],
    ['delete', 'ABC DEF'],
    ['replace', 'ABC new DEF'],
    ['link', 'ABC old DEF'],
    ['multiline', 'ABC newsecond old DEF'],
  ] as const)(
    'accepts a submitted %s without leaving Suggesting',
    (kind, expected) => {
      const { editor, store, type, submit, onResolveComment } = setup(2);
      if (kind === 'add' || kind === 'multiline') {
        editor.commands.setTextSelection(endOf(editor, 'ABC'));
        type(' new');
        if (kind === 'multiline') {
          store.getState().appendBreakToDraftAtCursor(false);
          type('second');
        }
      } else {
        selectText(editor, 'old');
        const { from, to } = editor.state.selection;
        if (kind === 'link') {
          store.getState().startLinkDraft(from, to, 'https://example.com');
        } else {
          store.getState().startDeleteDraft(from, to);
          if (kind === 'replace') type('new');
        }
      }

      const id = submit();
      expect(editor.state.doc.textContent).toBe('ABC old DEF');
      store.getState().acceptSuggestion(id);

      expect(editor.state.doc.textContent).toBe(expected);
      if (kind === 'link') {
        expect(editor.getHTML()).toContain('href="https://example.com"');
      }
      expect(onResolveComment).toHaveBeenCalledTimes(1);
      expect(onResolveComment).toHaveBeenCalledWith(
        id,
        expect.objectContaining({ type: 'resolve' }),
      );
    },
  );

  it('leaves the suggestion open if the document change is blocked', () => {
    const { editor, store, type, submit, preview, onResolveComment } = setup(2);
    editor.commands.setTextSelection(endOf(editor, 'ABC'));
    type(' new');
    const id = submit();
    editor.registerPlugin(
      new Plugin({ filterTransaction: (tr) => !tr.docChanged }),
    );
    store.getState().acceptSuggestion(id);

    expect(editor.state.doc.textContent).toBe('ABC old DEF');
    expect(preview()?.textContent).toBe(' new');
    expect(onResolveComment).not.toHaveBeenCalled();
  });

  it('declines a submitted deletion without changing the original text', () => {
    const { editor, store, submit, onDeleteComment } = setup(2);
    selectText(editor, 'old');
    const { from, to } = editor.state.selection;
    store.getState().startDeleteDraft(from, to);
    const id = submit();
    expect(
      editor.view.dom.querySelector('.suggestion-delete')?.textContent,
    ).toBe('old');

    store.getState().deleteComment(id);
    expect(editor.state.doc.textContent).toBe('ABC old DEF');
    expect(editor.view.dom.querySelector('.suggestion-delete')).toBeNull();
    expect(onDeleteComment).toHaveBeenCalledTimes(1);
    expect(onDeleteComment).toHaveBeenCalledWith(id, { type: 'delete' });
  });

  function historyKey(editor: ReturnType<typeof makeEditor>, redo = false) {
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: redo ? 'Z' : 'z',
        ctrlKey: true,
        shiftKey: redo,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  it.each([1, 2])(
    'redoes multiple edits, even after the draft is gone (v%s)',
    (version) => {
      const { editor, store, type, preview, submitAndAccept } = setup(version);
      editor.commands.setTextSelection(endOf(editor, 'ABC'));
      type('x');
      type('y');

      historyKey(editor);
      expect(preview()?.textContent).toBe('x');
      historyKey(editor);
      expect(preview()).toBeNull();

      historyKey(editor, true);
      expect(preview()?.textContent).toBe('x');
      historyKey(editor, true);
      expect(preview()?.textContent).toBe('xy');
      expect(store.getState().floatingCards).toEqual([
        expect.objectContaining({
          type: 'suggestion-draft',
          insertedText: 'xy',
        }),
      ]);
      submitAndAccept();
      expect(editor.state.doc.textContent).toBe('ABCxy old DEF');
    },
  );

  it('does not redo after typing a different edit', () => {
    const { editor, type, preview } = setup(2);
    editor.commands.setTextSelection(endOf(editor, 'ABC'));
    type('x');
    type('y');
    historyKey(editor);
    type('z');
    historyKey(editor, true);

    expect(preview()?.textContent).toBe('xz');
    expect(editor.state.doc.textContent).toBe('ABC old DEF');
  });

  it('restores a fully undone deletion as a suggestion, not a document edit', () => {
    const { editor, store } = setup(2);
    selectText(editor, 'old');
    const { from, to } = editor.state.selection;
    store.getState().startDeleteDraft(from, to);
    const deletion = () => editor.view.dom.querySelector('.suggestion-delete');
    expect(deletion()?.textContent).toBe('old');
    historyKey(editor);
    expect(deletion()).toBeNull();
    historyKey(editor, true);
    expect(deletion()?.textContent).toBe('old');
    expect(editor.state.doc.textContent).toBe('ABC old DEF');
  });

  it('does not restore a deletion draft over text changed since Undo', () => {
    const { editor, store, setSuggesting } = setup(2);
    selectText(editor, 'old');
    const { from, to } = editor.state.selection;
    store.getState().startDeleteDraft(from, to);
    historyKey(editor);
    setSuggesting(false);
    editor.view.dispatch(editor.state.tr.insertText('pen', from, to));
    setSuggesting(true);
    historyKey(editor, true);
    expect(editor.view.dom.querySelector('.suggestion-delete')).toBeNull();
    expect(editor.state.doc.textContent).toBe('ABC pen DEF');
  });

  it('does not redo a partly undone draft after it is submitted', () => {
    const { editor, store, type, preview } = setup(2);
    editor.commands.setTextSelection(endOf(editor, 'ABC'));
    type('x');
    type('y');
    historyKey(editor);
    store.getState().submitDraft(Object.values(store.getState().drafts)[0].id);
    historyKey(editor, true);

    expect(preview()?.textContent).toBe('x');
    expect(store.getState().floatingCards).toEqual([
      expect.objectContaining({ type: 'thread' }),
    ]);
  });

  it('redoes a multiline edit with its caret and break intact', () => {
    const { editor, store, type, preview, textBeforeCaret } = setup(2);
    editor.commands.setTextSelection(endOf(editor, 'ABC'));
    type('first');
    store.getState().appendBreakToDraftAtCursor(false);
    type('lne');
    pressKey(editor, 'ArrowLeft');
    pressKey(editor, 'ArrowLeft');
    type('i');
    historyKey(editor);
    expect(textBeforeCaret()).toBe('l');
    historyKey(editor, true);

    expect(textBeforeCaret()).toBe('li');
    expect(
      preview()?.querySelector('[data-suggestion-break="block"]'),
    ).not.toBeNull();
    expect(preview()?.textContent).toContain('line');
    expect(editor.state.doc.textContent).toBe('ABC old DEF');
  });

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
