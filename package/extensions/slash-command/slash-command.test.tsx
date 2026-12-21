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

// v1 wraps every top-level block in a dBlock, one position deeper.
const mount = (
  schemaVersion: 1 | 2,
  blocks: JSONContent[],
  caretAt: number,
) => {
  const ed = new Editor({
    extensions: [...getHeadlessExtensions({ schemaVersion }), SlashCommand()],
  });
  editor = ed;
  render(<EditorContent editor={ed} />);
  const content =
    schemaVersion === 1
      ? blocks.map((block) => ({ type: 'dBlock', content: [block] }))
      : blocks;
  const caret = schemaVersion === 1 ? caretAt + 1 : caretAt;
  act(() => {
    ed.commands.setContent({ type: 'doc', content });
    ed.view.dispatch(
      ed.state.tr.setSelection(TextSelection.create(ed.state.doc, caret)),
    );
  });
  return ed;
};

const type = (ed: Editor, text: string) =>
  act(() => {
    ed.commands.insertContent(text);
  });

// Returns false when the editor consumed the key (preventDefault).
const key = (ed: Editor, k: string) => {
  let notConsumed = true;
  act(() => {
    notConsumed = fireEvent.keyDown(ed.view.dom, { key: k });
  });
  return notConsumed;
};

const blocks = (ed: Editor) =>
  ed.state.doc.content.content
    .map((node) => (node.type.name === 'dBlock' ? node.firstChild! : node))
    .map((node) => [
      node.type.name,
      node.attrs.level ?? null,
      node.textContent,
    ]);

const optionNames = () =>
  screen.queryAllByRole('option').map((o) => o.querySelector('p')?.textContent);

describe.each([1, 2] as const)('slash menu (schema v%i)', (schema) => {
  it('moves the highlight with ArrowDown and keeps the key from the editor', async () => {
    const ed = mount(schema, [p(), p('below')], 1);
    type(ed, '/head');
    await screen.findByRole('listbox');

    expect(key(ed, 'ArrowDown')).toBe(false);

    const selected = screen
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected?.textContent).toContain('Heading 2');
  });

  it('runs the highlighted item on Enter without splitting the block', async () => {
    const ed = mount(schema, [p(), p('below')], 1);
    type(ed, '/head');
    await screen.findByRole('listbox');

    expect(key(ed, 'Enter')).toBe(false);

    expect(blocks(ed)).toEqual([
      ['heading', 1, ''],
      ['paragraph', null, 'below'],
    ]);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('closes on Escape, and the next Enter is a normal line break', async () => {
    const ed = mount(schema, [p(), p('below')], 1);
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

  it('leaves Enter to the editor when nothing matches the query', async () => {
    const ed = mount(schema, [p(), p('below')], 1);
    type(ed, '/zzzz');
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('listbox')).toBeNull();

    key(ed, 'Enter');

    expect(blocks(ed)).toEqual([
      ['paragraph', null, '/zzzz'],
      ['paragraph', null, ''],
      ['paragraph', null, 'below'],
    ]);
  });

  it('does not open inside a code block', async () => {
    const ed = mount(schema, [{ type: 'codeBlock', content: [] }], 1);
    type(ed, '/');
    await new Promise((r) => setTimeout(r, 0));

    expect(SlashCommandPluginKey.getState(ed.state)?.active).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('offers no columns, callout or quote inside a callout', async () => {
    const ed = mount(schema, [{ type: 'callout', content: [p()] }], 2);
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
