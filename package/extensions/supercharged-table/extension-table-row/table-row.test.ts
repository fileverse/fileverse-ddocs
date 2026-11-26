import { makeEditor } from '../../../utils/make-editor';

describe('TableRow node view', () => {
  it('appends its row controls to body and removes them on destroy', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const editor = makeEditor(
      '<table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table>',
    );
    host.append(editor.options.element as HTMLElement);
    const sections = () =>
      document.querySelectorAll('body > section[contenteditable="false"]');
    expect(sections()).toHaveLength(2);
    editor.destroy();
    host.remove();
    expect(sections()).toHaveLength(0);
  });
});
