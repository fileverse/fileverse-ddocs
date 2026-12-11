import { afterEach, describe, expect, it } from 'vitest';
import { resolveStrutSize, strutSize } from './line-height-strut';
import {
  destroyTracked,
  makeEditor,
  textblocks,
  track,
} from './caret-marks/test-helpers';

// docs/LINE_HEIGHT.md §4.2. A wrong answer either leaves small text on 16px
// lines (null where a size belongs) or shrinks unsized text (a size where
// null belongs).
describe('resolveStrutSize', () => {
  it('takes the size every run shares', () => {
    expect(resolveStrutSize(['10px', '10px'])).toBe('10px');
  });

  it('takes the smallest of mixed sizes', () => {
    expect(resolveStrutSize(['10px', '12px'])).toBe('10px');
  });

  it('compares units through their px ratios', () => {
    expect(resolveStrutSize(['9pt', '10px'])).toBe('10px');
    expect(resolveStrutSize(['1in', '97px'])).toBe('1in');
  });

  it('keeps the first of equal sizes', () => {
    expect(resolveStrutSize(['10px', '7.5pt'])).toBe('10px');
  });

  it('gives none when any item is unsized', () => {
    expect(resolveStrutSize(['10px', null])).toBeNull();
  });

  it('gives none with nothing to vote', () => {
    expect(resolveStrutSize([])).toBeNull();
  });

  it('gives none for sizes that are not absolute', () => {
    ['0.8em', '50%', '1rem', 'small', 'calc(10px)', 'var(--x)'].forEach(
      (size) => expect(resolveStrutSize([size])).toBeNull(),
    );
  });

  it('refuses a value that would break out of the inline style', () => {
    expect(resolveStrutSize(['10px; color: red'])).toBeNull();
  });

  it('writes the canonical form', () => {
    expect(resolveStrutSize(['12.0PX'])).toBe('12px');
  });
});

describe('strutSize', () => {
  afterEach(destroyTracked);

  const block = (html: string, index = 0) => {
    const editor = track(makeEditor(2, html));
    return textblocks(editor)[index].node;
  };
  const px = (size: number, text: string) =>
    `<span style="font-size: ${size}px">${text}</span>`;

  it('a paragraph at one size', () => {
    expect(strutSize(block(`<p>${px(10, 'small')}</p>`))).toBe('10px');
  });

  it('a paragraph at two sizes takes the smaller', () => {
    expect(strutSize(block(`<p>${px(10, 'a')}${px(12, 'b')}</p>`))).toBe(
      '10px',
    );
  });

  it('none when unsized text is present', () => {
    expect(strutSize(block(`<p>${px(10, 'a')}b</p>`))).toBeNull();
  });

  it('an unsized space between sized words does not vote', () => {
    expect(strutSize(block(`<p>${px(10, 'a')} ${px(10, 'b')}</p>`))).toBe(
      '10px',
    );
  });

  it('a hard break does not vote', () => {
    expect(strutSize(block(`<p>${px(10, 'a')}<br>${px(10, 'b')}</p>`))).toBe(
      '10px',
    );
  });

  it('none when an unsized formula would shrink', () => {
    expect(
      strutSize(
        block(
          `<p>${px(10, 'a')}<span data-type="inlineMath" data-latex="x"></span></p>`,
        ),
      ),
    ).toBeNull();
  });

  it('a formula carrying a size votes with it', () => {
    const editor = track(
      makeEditor(
        2,
        '<p>a<span data-type="inlineMath" data-latex="x"></span></p>',
      ),
    );
    editor.chain().selectAll().setFontSize('10px').run();
    expect(strutSize(textblocks(editor)[0].node)).toBe('10px');
  });

  it('unsized runs take a legacy paragraph size', () => {
    expect(strutSize(block('<p style="font-size: 12px">ab</p>'))).toBe('12px');
  });

  it('a sized run below a legacy paragraph size wins', () => {
    expect(
      strutSize(block(`<p style="font-size: 12px">${px(10, 'a')}b</p>`)),
    ).toBe('10px');
  });

  it('a heading at one size', () => {
    expect(strutSize(block(`<h2>${px(14, 't')}</h2>`))).toBe('14px');
  });

  it('none for whitespace or a hard break alone', () => {
    expect(strutSize(block('<p> </p>'))).toBeNull();
    expect(strutSize(block(`<p>${px(10, ' ')}</p>`))).toBeNull();
    expect(strutSize(block('<p><br></p>'))).toBeNull();
  });

  it('none for an empty paragraph', () => {
    expect(strutSize(block('<p></p>'))).toBeNull();
  });

  it('none for a list item itself', () => {
    const editor = track(
      makeEditor(2, `<ul><li><p>${px(10, 'a')}</p></li></ul>`),
    );
    const item = editor.state.doc.firstChild!.firstChild!;
    expect(item.type.name).toBe('listItem');
    expect(strutSize(item)).toBeNull();
  });
});
