import { Schema } from '@tiptap/pm/model';
import { expect, it, vi } from 'vitest';
import { searchForSecureImageNodeAndEmbedImageContent } from './index';

it.each([true, false])(
  'releases the private image URL even when reading its file fails (%s)',
  async (readSucceeds) => {
    const schema = new Schema({
      nodes: {
        doc: { content: 'image' },
        text: {},
        image: {
          attrs: {
            'media-type': { default: 'secure-img' },
            version: { default: '2' },
            mimeType: { default: 'image/png' },
            src: { default: null },
          },
        },
      },
    });
    const image = schema.nodes.image.create();
    const doc = schema.nodes.doc.create(null, image);
    const file = new File([], 'image.png');
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => {
        if (!readSucceeds) throw new Error('Image file could not be read');
        return new Uint8Array([1, 2, 3]).buffer;
      },
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, { revokeObjectURL }),
    );
    const loggedError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await searchForSecureImageNodeAndEmbedImageContent(
        doc,
        async () => ({ file, url: 'blob:private-image' }),
      );

      expect(result.firstChild?.attrs.src).toBe(
        readSucceeds ? 'data:image/png;base64,AQID' : null,
      );
      expect(revokeObjectURL.mock.calls).toEqual([['blob:private-image']]);
    } finally {
      loggedError.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);
