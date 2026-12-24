import { Extension } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    fontFamilyPersistence: {
      setFontFamily: (fontFamily: string) => ReturnType;
      unsetFontFamily: () => ReturnType;
    };
  }
}

export const FontFamilyPersistence = Extension.create({
  name: 'fontFamilyPersistence',

  addCommands() {
    // Only a cursor needs these carried over. Over a range setMark merges each
    // run's own attrs; spreading one run's attrs would overwrite every colour.
    const getExistingTextStyleAttrs = (editor: typeof this.editor) => {
      const attrs = editor.getAttributes('textStyle');
      // Read paragraph node directly — storedMarks can be cleared by blur,
      // but node attrs persist reliably
      const { selection } = editor.state;
      const $pos = selection.$from;
      const node = $pos.node($pos.depth);
      if (node?.type.name === 'paragraph') {
        if (!attrs.fontFamily && node.attrs.fontFamily) {
          attrs.fontFamily = node.attrs.fontFamily;
        }
        if (!attrs.fontSize && node.attrs.fontSize) {
          attrs.fontSize = node.attrs.fontSize;
        }
      }
      return attrs;
    };

    return {
      setFontFamily:
        (fontFamily: string) =>
        ({ chain, state }) => {
          const existing = getExistingTextStyleAttrs(this.editor);
          const { selection } = state;
          return chain()
            .setMark(
              'textStyle',
              selection.empty ? { ...existing, fontFamily } : { fontFamily },
            )
            .run();
        },
      unsetFontFamily:
        () =>
        ({ chain, state, tr }) => {
          const existing = getExistingTextStyleAttrs(this.editor);
          const { selection } = state;
          const { from, to, empty } = selection;
          const textStyleMark = state.schema.marks.textStyle;
          const pending = tr.storedMarks ?? state.storedMarks;

          // Push a paragraph-level legacy/pasted fontFamily down onto
          // unselected runs so clearing the paragraph attr only resets the
          // selected range (or newly typed text at a collapsed caret).
          const preserveRangeFont = (
            rangeFrom: number,
            rangeTo: number,
            family: string,
          ) => {
            if (!textStyleMark || rangeFrom >= rangeTo) return;
            state.doc.nodesBetween(rangeFrom, rangeTo, (child, childPos) => {
              if (!child.isText) return;
              const start = Math.max(childPos, rangeFrom);
              const end = Math.min(childPos + child.nodeSize, rangeTo);
              if (start >= end) return;
              const current = child.marks.find((m) => m.type === textStyleMark);
              if (current?.attrs?.fontFamily) return;
              tr.addMark(
                start,
                end,
                textStyleMark.create({
                  ...(current?.attrs ?? {}),
                  fontFamily: family,
                }),
              );
            });
          };

          let clearedParagraphAttr = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (
              node.type.name !== 'paragraph' ||
              node.attrs.fontFamily === null
            ) {
              return;
            }

            const paragraphFont = node.attrs.fontFamily as string;
            const contentStart = pos + 1;
            const contentEnd = pos + node.nodeSize - 1;

            if (contentStart < contentEnd) {
              if (empty) {
                preserveRangeFont(contentStart, contentEnd, paragraphFont);
              } else {
                const selStart = Math.max(from, contentStart);
                const selEnd = Math.min(to, contentEnd);
                preserveRangeFont(contentStart, selStart, paragraphFont);
                preserveRangeFont(selEnd, contentEnd, paragraphFont);
              }
            }

            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              fontFamily: null,
            });
            clearedParagraphAttr = true;
          });

          if (clearedParagraphAttr && pending) {
            // setNodeMarkup/addMark are steps, and a step nulls tr.storedMarks;
            // put the pending marks back so the chain's setMark merges into them.
            tr.setStoredMarks(pending);
          }

          return chain()
            .setMark(
              'textStyle',
              empty ? { ...existing, fontFamily: null } : { fontFamily: null },
            )
            .removeEmptyTextStyle()
            .run();
        },
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          fontFamily: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) =>
              element.style.fontFamily?.replace(/['"]+/g, '') || null,
            renderHTML: (attributes) => {
              if (!attributes.fontFamily) {
                return {};
              }
              return {
                style: `font-family: ${attributes.fontFamily}`,
              };
            },
          },
        },
      },
    ];
  },
});
