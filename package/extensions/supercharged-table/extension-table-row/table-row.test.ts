import { makeEditor } from '../../../utils/make-editor';

const TABLE =
  '<table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table>';

const sections = () =>
  document.querySelectorAll('body > section[contenteditable="false"]');

describe('TableRow node view', () => {
  it('adds nothing to body until a row is hovered', () => {
    const editor = makeEditor(TABLE);
    expect(sections()).toHaveLength(0);
    editor.destroy();
  });

  it('appends a row’s controls to body when it is hovered and removes them on destroy', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const editor = makeEditor(TABLE);
    host.append(editor.options.element as HTMLElement);
    const rows = host.querySelectorAll('tr');
    rows[0].dispatchEvent(new MouseEvent('mouseenter'));
    expect(sections()).toHaveLength(1);
    expect(sections()[0].classList.contains('hidden')).toBe(false);
    rows[0].dispatchEvent(new MouseEvent('mouseenter'));
    rows[1].dispatchEvent(new MouseEvent('mouseenter'));
    expect(sections()).toHaveLength(2);
    editor.destroy();
    host.remove();
    expect(sections()).toHaveLength(0);
  });
});
