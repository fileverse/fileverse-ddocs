import { fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { FindAndReplacePluginKey } from '@tiptap/extension-find-and-replace';
import { Editor as ReactEditor } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getHeadlessExtensions } from '../../../hooks/use-headless-editor';
import { makeEditor } from '../../../utils/make-editor';
import { useSearchReplaceStore } from '../../../stores/search-replace-store';
import SearchReplace from './search-replace-popover';

const setPlatform = (platform: string) =>
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);

const state = () => useSearchReplaceStore.getState();

describe('find and replace shortcut', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = makeEditor();
    useSearchReplaceStore.setState({
      showSearchReplacePopover: false,
      showReplace: false,
    });
  });

  afterEach(() => {
    editor.destroy();
    vi.restoreAllMocks();
  });

  it('opens with replace shown on Ctrl+H off Mac', () => {
    setPlatform('Win32');
    render(<SearchReplace editor={editor} />);
    fireEvent.keyDown(window, { code: 'KeyH', ctrlKey: true });
    expect(state().showSearchReplacePopover).toBe(true);
    expect(state().showReplace).toBe(true);
  });

  it('opens with replace shown on Cmd+Shift+H on Mac', () => {
    setPlatform('MacIntel');
    render(<SearchReplace editor={editor} />);
    fireEvent.keyDown(window, { code: 'KeyH', metaKey: true, shiftKey: true });
    expect(state().showSearchReplacePopover).toBe(true);
    expect(state().showReplace).toBe(true);
  });

  it('does not toggle highlight on the same chord', () => {
    editor.commands.setContent('<p>hello</p>');
    editor.commands.selectAll();
    const event = new KeyboardEvent('keydown', {
      key: 'H',
      code: 'KeyH',
      keyCode: 72,
      // jsdom is not a Mac, so Mod resolves to Ctrl
      ctrlKey: true,
      shiftKey: true,
    });
    editor.view.someProp('handleKeyDown', (f) => f(editor.view, event));
    expect(editor.isActive('highlight')).toBe(false);
    expect(editor.can().toggleHighlight()).toBe(true);
  });

  it('leaves Ctrl+H and Cmd+H alone on Mac', () => {
    setPlatform('MacIntel');
    render(<SearchReplace editor={editor} />);
    fireEvent.keyDown(window, { code: 'KeyH', ctrlKey: true });
    fireEvent.keyDown(window, { code: 'KeyH', metaKey: true });
    expect(state().showSearchReplacePopover).toBe(false);
  });

  it('survives the tab editor being destroyed and replaced', () => {
    const { rerender } = render(<SearchReplace editor={editor} />);
    editor.commands.setContent('<p>hello</p>');
    editor.destroy();
    const next = makeEditor();
    expect(() => rerender(<SearchReplace editor={next} />)).not.toThrow();
    next.destroy();
  });

  it('survives the swap with find open', () => {
    useSearchReplaceStore.setState({ showSearchReplacePopover: true });
    const { rerender } = render(<SearchReplace editor={editor} />);
    editor.commands.setContent('<p>hello</p>');
    editor.destroy();
    const next = makeEditor();
    expect(() => rerender(<SearchReplace editor={next} />)).not.toThrow();
    next.destroy();
  });

  it('does nothing for viewers, who cannot replace', () => {
    setPlatform('Win32');
    render(<SearchReplace editor={editor} viewerMode="view-only" />);
    const event = new KeyboardEvent('keydown', {
      code: 'KeyH',
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(state().showSearchReplacePopover).toBe(false);
  });
});

const paragraphs = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'paragraph') out.push(node.textContent);
  });
  return out;
};

const highlight = (editor: Editor) =>
  editor.view.dom.querySelector('.find-and-replace-result');

// Counts the transactions that make the engine search the whole document.
const countSearches = (editor: Editor) => {
  let count = 0;
  editor.on('transaction', ({ transaction }) => {
    const meta = transaction.getMeta(FindAndReplacePluginKey);
    if (meta && ('searchTerm' in meta || 'wholeWord' in meta)) count += 1;
  });
  return () => count;
};

// Selects the nth occurrence (from 1) of `term` in the editor.
const selectOccurrence = (editor: Editor, term: string, nth: number) => {
  const starts: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(term) : -1;
    if (at !== -1) starts.push(pos + at);
  });
  const from = starts[nth - 1];
  editor.commands.setTextSelection({ from, to: from + term.length });
};

const searchInput = () => screen.getByPlaceholderText('Search text...');
const typeSearch = (value: string) =>
  fireEvent.change(searchInput(), { target: { value } });
const typeReplace = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('Replace with...'), {
    target: { value },
  });
const wholeWord = () =>
  screen.getByRole('button', { name: 'Match whole word' });
// Enter flushes the search debounce and moves to the next match.
const pressEnter = () => fireEvent.keyDown(searchInput(), { code: 'Enter' });

const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

const openFind = () => {
  // framer-motion calls window.scrollTo after measuring the replace row;
  // jsdom does not implement it.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useSearchReplaceStore.setState({
    showSearchReplacePopover: true,
    showReplace: true,
    searchTerm: '',
    replaceTerm: '',
    wholeWord: false,
  });
};

describe.each([
  ['v1', 1],
  ['v2', 2],
])('replace — %s', (_label, schemaVersion) => {
  let editor: Editor;

  beforeEach(() => {
    editor = new ReactEditor({
      extensions: getHeadlessExtensions({ schemaVersion }),
      textDirection: 'auto',
    });
    openFind();
  });

  afterEach(() => {
    editor.destroy();
    vi.restoreAllMocks();
  });

  it('replaces the match you navigated to, not the first one', async () => {
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    typeReplace('dog');
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['cat one', 'dog two', 'cat three']);
    expect(await screen.findByText('2/2')).toBeTruthy();
  });
});

describe('find', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = makeEditor();
    openFind();
  });

  afterEach(() => {
    editor.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // Inside the container-query root the popover lands off by the root's
  // offset from the window, over the toolbar.
  it('renders the popover outside the editor root', () => {
    const root = document.createElement('div');
    root.className = 'ddoc-editor-cq';
    root.innerHTML = '<div id="editor-canvas"></div>';
    document.body.appendChild(root);
    render(<SearchReplace editor={editor} />);
    expect(searchInput().closest('.ddoc-editor-cq')).toBeNull();
    root.remove();
  });

  it('treats regex characters in the search term as plain text', () => {
    editor.commands.setContent('<p>a.b axb</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('a.b');
    pressEnter();
    typeReplace('z');
    fireEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(paragraphs(editor)).toEqual(['z axb']);
  });

  it('scrolls to the next match after Replace', async () => {
    const scroller = document.createElement('div');
    scroller.setAttribute('data-editor-scroll-container', 'true');
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    const scrollBy = vi.fn();
    scroller.scrollBy = scrollBy;
    document.body.appendChild(scroller);

    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    typeReplace('dog');
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    // one scroll for the search, one for Enter, one for Replace
    await vi.waitFor(() => expect(scrollBy).toHaveBeenCalledTimes(3));
    scroller.remove();
  });

  it('finds nothing for a whitespace-only term', async () => {
    editor.commands.setContent('<p>a b c</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch(' ');
    pressEnter();
    expect(await screen.findByText('0/0')).toBeTruthy();
  });

  it('finds nothing when reopened with a whitespace-only term', async () => {
    editor.commands.setContent('<p>a b c</p>');
    useSearchReplaceStore.setState({
      showSearchReplacePopover: false,
      searchTerm: ' ',
    });
    render(<SearchReplace editor={editor} />);
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    expect(await screen.findByText('0/0')).toBeTruthy();
  });

  it('moves between matches in a view-only editor', async () => {
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    editor.setEditable(false);
    render(<SearchReplace editor={editor} viewerMode="view-only" />);
    typeSearch('cat');
    pressEnter();
    expect(await screen.findByText('2/3')).toBeTruthy();
  });

  it('replaces with the typed term after switching tabs', () => {
    editor.commands.setContent('<p>cat a1</p>');
    const other = makeEditor('<p>cat b1</p><p>cat b2</p>');
    const { rerender } = render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    typeReplace('dog');
    rerender(<SearchReplace editor={other} />);
    fireEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(paragraphs(other)).toEqual(['dog b1', 'dog b2']);
    other.destroy();
  });

  it('clears the highlights on the tab you left', () => {
    editor.commands.setContent('<p>cat a1</p>');
    const other = makeEditor('<p>cat b1</p>');
    const { rerender } = render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    rerender(<SearchReplace editor={other} />);
    expect(highlight(editor)).toBeNull();
    expect(highlight(other)).toBeTruthy();
    other.destroy();
  });

  it('does not apply a pending search to the tab you left', () => {
    vi.useFakeTimers();
    editor.commands.setContent('<p>cat a1</p>');
    const other = makeEditor('<p>cat b1</p>');
    const { rerender } = render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    rerender(<SearchReplace editor={other} />);
    vi.advanceTimersByTime(400);
    expect(highlight(editor)).toBeNull();
    other.destroy();
  });

  it('goes to the last match on Shift+Enter after a new search', async () => {
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    fireEvent.keyDown(searchInput(), { code: 'Enter', shiftKey: true });
    expect(await screen.findByText('3/3')).toBeTruthy();
  });

  it('highlights the current match', () => {
    editor.commands.setContent('<p>cat one</p><p>cat two</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    expect(
      editor.view.dom.querySelectorAll('.find-and-replace-result'),
    ).toHaveLength(2);
    expect(
      editor.view.dom.querySelectorAll('.find-and-replace-result-current'),
    ).toHaveLength(1);
  });

  it('matches whole words only when the toggle is on', async () => {
    editor.commands.setContent('<p>bo box both</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('bo');
    pressEnter();
    expect(await screen.findByText('2/3')).toBeTruthy();
    fireEvent.click(wholeWord());
    expect(await screen.findByText('1/1')).toBeTruthy();
    expect(wholeWord().getAttribute('aria-pressed')).toBe('true');
    typeReplace('al');
    fireEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(paragraphs(editor)).toEqual(['al box both']);
  });

  it('keeps whole-word on after closing and reopening', async () => {
    editor.commands.setContent('<p>bo box both</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('bo');
    pressEnter();
    fireEvent.click(wholeWord());
    pressEscape();
    expect(screen.queryByPlaceholderText('Search text...')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    expect(await screen.findByText('1/1')).toBeTruthy();
    expect(wholeWord().getAttribute('aria-pressed')).toBe('true');
  });

  it('applies whole-word to the tab you switch to', async () => {
    editor.commands.setContent('<p>bo box both</p>');
    const other = makeEditor('<p>bo box</p>');
    const { rerender } = render(<SearchReplace editor={editor} />);
    typeSearch('bo');
    pressEnter();
    fireEvent.click(wholeWord());
    rerender(<SearchReplace editor={other} />);
    expect(await screen.findByText('1/1')).toBeTruthy();
    other.destroy();
  });

  it('searches the document once when find opens with a stored term', () => {
    editor.commands.setContent('<p>cat one</p>');
    useSearchReplaceStore.setState({
      showSearchReplacePopover: false,
      searchTerm: 'cat',
    });
    render(<SearchReplace editor={editor} />);
    const searches = countSearches(editor);
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    expect(searches()).toBe(1);
  });

  it('searches the document once when whole-word is toggled', () => {
    editor.commands.setContent('<p>bo box both</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('bo');
    pressEnter();
    const searches = countSearches(editor);
    fireEvent.click(wholeWord());
    expect(searches()).toBe(1);
  });

  it('goes to the first match on Enter after switching tabs', () => {
    editor.commands.setContent('<p>cat a1</p>');
    const other = makeEditor('<p>cat b1</p><p>cat b2</p>');
    const { rerender } = render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    typeReplace('dog');
    rerender(<SearchReplace editor={other} />);
    pressEnter();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(other)).toEqual(['dog b1', 'cat b2']);
    other.destroy();
  });

  it('goes to the second match on Enter after reopening with a stored term', () => {
    setPlatform('MacIntel');
    editor.commands.setContent('<p>cat one</p><p>cat two</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEscape();
    fireEvent.keyDown(window, { code: 'KeyH', metaKey: true, shiftKey: true });
    typeReplace('dog');
    pressEnter();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['cat one', 'dog two']);
  });

  it('scrolls to the first match when find opens with a stored term', async () => {
    const scroller = document.createElement('div');
    scroller.setAttribute('data-editor-scroll-container', 'true');
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    const scrollBy = vi.fn();
    scroller.scrollBy = scrollBy;
    document.body.appendChild(scroller);

    editor.commands.setContent('<p>cat one</p><p>cat two</p>');
    useSearchReplaceStore.setState({
      showSearchReplacePopover: false,
      searchTerm: 'cat',
    });
    render(<SearchReplace editor={editor} />);
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    await vi.waitFor(() => expect(scrollBy).toHaveBeenCalledTimes(1));
    scroller.remove();
  });

  it('starts from the selected match when find opens', () => {
    setPlatform('MacIntel');
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    useSearchReplaceStore.setState({ showSearchReplacePopover: false });
    render(<SearchReplace editor={editor} />);
    selectOccurrence(editor, 'cat', 2);
    fireEvent.keyDown(window, { code: 'KeyH', metaKey: true, shiftKey: true });
    typeReplace('dog');
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['cat one', 'dog two', 'cat three']);
  });

  it('moves on from the selected match on the first Enter', () => {
    setPlatform('MacIntel');
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    useSearchReplaceStore.setState({ showSearchReplacePopover: false });
    render(<SearchReplace editor={editor} />);
    selectOccurrence(editor, 'cat', 2);
    fireEvent.keyDown(window, { code: 'KeyH', metaKey: true, shiftKey: true });
    typeReplace('dog');
    pressEnter();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['cat one', 'cat two', 'dog three']);
  });

  it('does not scroll when find opens on a selected match', async () => {
    const scroller = document.createElement('div');
    scroller.setAttribute('data-editor-scroll-container', 'true');
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    const scrollBy = vi.fn();
    scroller.scrollBy = scrollBy;
    document.body.appendChild(scroller);

    editor.commands.setContent('<p>cat one</p><p>cat two</p>');
    useSearchReplaceStore.setState({ showSearchReplacePopover: false });
    render(<SearchReplace editor={editor} />);
    selectOccurrence(editor, 'cat', 2);
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(scrollBy).not.toHaveBeenCalled();
    scroller.remove();
  });

  it('moves to a match selected while find is open on Cmd+F', () => {
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    typeReplace('dog');
    selectOccurrence(editor, 'cat', 3);
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['cat one', 'cat two', 'dog three']);
  });

  it('keeps your place on Cmd+F while find is open', () => {
    editor.commands.setContent('<p>cat one</p><p>cat two</p><p>cat three</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('cat');
    pressEnter();
    typeReplace('dog');
    fireEvent.keyDown(window, { code: 'KeyF', metaKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['cat one', 'dog two', 'cat three']);
  });

  it('goes to the second match on Enter after toggling whole word', () => {
    editor.commands.setContent('<p>bo box</p><p>bo both</p>');
    render(<SearchReplace editor={editor} />);
    typeSearch('bo');
    pressEnter();
    fireEvent.click(wholeWord());
    typeReplace('al');
    pressEnter();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(paragraphs(editor)).toEqual(['bo box', 'al both']);
  });

  it('offers the toggle to viewers', async () => {
    editor.commands.setContent('<p>bo box both</p>');
    editor.setEditable(false);
    render(<SearchReplace editor={editor} viewerMode="view-only" />);
    typeSearch('bo');
    pressEnter();
    fireEvent.click(wholeWord());
    expect(await screen.findByText('1/1')).toBeTruthy();
  });
});
