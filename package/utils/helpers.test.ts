import { Editor } from '@tiptap/core';
import { extensionsWithoutCollaboration } from './helpers';
import { makeEditor } from './make-editor';

describe('extensionsWithoutCollaboration', () => {
  it('extensionsWithoutCollaboration drops Collaboration and keeps the rest once', () => {
    const editor = makeEditor('<p>x</p>');
    const extensions = extensionsWithoutCollaboration(editor);
    const names = extensions.map((e) => e.name);
    expect(names.some((n) => n.toLowerCase().startsWith('collaboration'))).toBe(
      false,
    );
    // StarterKit's children (paragraph, ...) are dropped: it regenerates them.
    expect(names).toContain('starterKit');
    expect(new Set(names).size).toBe(names.length);
    const rebuilt = new Editor({ extensions });
    expect(rebuilt.schema.nodes.paragraph).toBeDefined();
    rebuilt.destroy();
    editor.destroy();
  });
});
