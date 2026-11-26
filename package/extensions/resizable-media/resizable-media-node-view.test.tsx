import { cleanup, waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/react';
import { getHeadlessExtensions } from '../../hooks/use-headless-editor';
import { mountEditorContent } from '../../utils/mount-editor-content';

describe('resizable media node view', () => {
  let editor: Editor;
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => errors.push(event.error);

  beforeEach(() => {
    errors.length = 0;
    window.addEventListener('error', onError);
    editor = new Editor({
      element: document.createElement('div'),
      extensions: getHeadlessExtensions(),
    });
    editor.commands.setContent(
      '<p>a</p><img src="data:image/svg+xml;base64,PHN2Zy8+"><p>b</p>',
    );
  });

  afterEach(() => {
    window.removeEventListener('error', onError);
    cleanup();
    editor.destroy();
  });

  it('ignores an image load event after unmount', async () => {
    mountEditorContent(editor);
    const img = await waitFor(() => {
      const el = editor.view.dom.querySelector('img');
      expect(el?.onload).toBeTypeOf('function');
      return el!;
    });

    cleanup();
    img.dispatchEvent(new Event('load'));

    expect(errors).toEqual([]);
  });
});
