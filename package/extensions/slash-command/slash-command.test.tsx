import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Editor, EditorContent, type JSONContent } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { getHeadlessExtensions } from '../../hooks/use-headless-editor';
import SlashCommand, { SlashCommandPluginKey } from './slash-comand';

let editor: Editor | null = null;

// jsdom has no layout, so no scrollIntoView.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  editor?.destroy();
  editor = null;
});

const p = (text = '') =>
  text
    ? { type: 'paragraph', content: [{ type: 'text', text }] }
    : { type: 'paragraph' };

const mount = (doc: JSONContent, caretAt: number) => {
  const ed = new Editor({
    extensions: [
      ...getHeadlessExtensions({ schemaVersion: 2 }),
      SlashCommand(),
    ],
  });
  editor = ed;
  render(<EditorContent editor={ed} />);
  act(() => {
    ed.commands.setContent(doc);
    ed.view.dispatch(
      ed.state.tr.setSelection(TextSelection.create(ed.state.doc, caretAt)),
    );
  });
  return ed;
};

const type = (ed: Editor, text: string) =>
  act(() => {
    ed.commands.insertContent(text);
  });

const key = (ed: Editor, k: string) =>
  act(() => {
    fireEvent.keyDown(ed.view.dom, { key: k });
  });

const blocks = (ed: Editor) =>
  ed.state.doc.content.content.map((node) => [
    node.type.name,
    node.attrs.level ?? null,
    node.textContent,
  ]);

const optionNames = () =>
  screen.queryAllByRole('option').map((o) => o.querySelector('p')?.textContent);

describe('slash menu', () => {
  it('moves the highlight with ArrowDown and leaves the caret alone', async () => {
    const ed = mount({ type: 'doc', content: [p(), p('below')] }, 1);
    type(ed, '/head');
    await screen.findByRole('listbox');
    const caret = ed.state.selection.from;

    key(ed, 'ArrowDown');

    const selected = screen
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected?.textContent).toContain('Heading 2');
    expect(ed.state.selection.from).toBe(caret);
  });

  it('runs the highlighted item on Enter without splitting the block', async () => {
    const ed = mount({ type: 'doc', content: [p(), p('below')] }, 1);
    type(ed, '/head');
    await screen.findByRole('listbox');

    key(ed, 'Enter');

    expect(blocks(ed)).toEqual([
      ['heading', 1, ''],
      ['paragraph', null, 'below'],
    ]);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('closes on Escape, and the next Enter is a normal line break', async () => {
    const ed = mount({ type: 'doc', content: [p(), p('below')] }, 1);
    type(ed, '/head');
    await screen.findByRole('listbox');

    key(ed, 'Escape');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    key(ed, 'Enter');

    expect(blocks(ed)).toEqual([
      ['paragraph', null, '/head'],
      ['paragraph', null, ''],
      ['paragraph', null, 'below'],
    ]);
  });

  it('does not open inside a code block', async () => {
    const ed = mount(
      { type: 'doc', content: [{ type: 'codeBlock', content: [] }] },
      1,
    );
    type(ed, '/');
    await new Promise((r) => setTimeout(r, 0));

    expect(SlashCommandPluginKey.getState(ed.state)?.active).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('offers no columns, callout or quote inside a callout', async () => {
    const ed = mount(
      { type: 'doc', content: [{ type: 'callout', content: [p()] }] },
      2,
    );
    type(ed, '/');
    await screen.findByRole('listbox');

    const names = optionNames();
    expect(names).toContain('Heading 1');
    expect(names).not.toContain('2 Columns');
    expect(names).not.toContain('3 Columns');
    expect(names).not.toContain('Callout');
    expect(names).not.toContain('Quote');
    expect(names).not.toContain('Page breaker');
  });
});
