// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/react';
import * as Y from 'yjs';
import {
  getHeadlessExtensions,
  writeJSONContentToYjsField,
} from '../hooks/use-headless-editor';
import { docHasV1Blocks } from './schema-version';
import { convertTabFragmentToSchema } from './schema-convert';

const V1_CONTENT = {
  type: 'doc',
  content: [
    {
      type: 'dBlock',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'August notes' }],
        },
      ],
    },
    {
      type: 'dBlock',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Keep ' },
            { type: 'text', text: 'this', marks: [{ type: 'bold' }] },
          ],
        },
      ],
    },
  ],
};

const writeV1Tab = (doc: Y.Doc, field: string) =>
  writeJSONContentToYjsField({
    content: V1_CONTENT,
    field,
    schemaVersion: 1,
    ydoc: doc,
  });

describe('convertTabFragmentToSchema', () => {
  const editors: Editor[] = [];
  afterEach(() => {
    editors.splice(0).forEach((editor) => editor.destroy());
  });

  // Binds a v2 editor the way the open DdocEditor is bound to a tab.
  const bindV2Editor = (doc: Y.Doc, field: string) => {
    const editor = new Editor({
      extensions: getHeadlessExtensions({
        ydoc: doc,
        field,
        schemaVersion: 2,
      }),
    });
    editors.push(editor);
    return editor;
  };

  it('turns a v1 tab into flat blocks a v2 editor keeps', () => {
    const doc = new Y.Doc();
    writeV1Tab(doc, 'default');

    convertTabFragmentToSchema(doc, 'default', 2);

    expect(docHasV1Blocks(doc)).toBe(false);
    const editor = bindV2Editor(doc, 'default');
    expect(editor.getText({ blockSeparator: '\n' })).toBe(
      'August notes\nKeep this',
    );
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual([
      'heading',
      'paragraph',
    ]);
    expect(editor.getJSON().content?.[1].content?.[1]).toMatchObject({
      text: 'this',
      marks: [{ type: 'bold' }],
    });
    // The editor's own sync must not have dropped anything from the Y.Doc.
    expect(doc.getXmlFragment('default').length).toBe(2);
  });

  it('only converts the named tab', () => {
    const doc = new Y.Doc();
    writeV1Tab(doc, 'default');
    writeV1Tab(doc, 'second');

    convertTabFragmentToSchema(doc, 'default', 2);

    const second = doc.getXmlFragment('second');
    expect((second.get(0) as Y.XmlElement).nodeName).toBe('dBlock');
  });

  it('leaves a tab that is already flat unchanged', () => {
    const doc = new Y.Doc();
    writeJSONContentToYjsField({
      content: V1_CONTENT,
      field: 'default',
      schemaVersion: 2,
      ydoc: doc,
    });
    const before = Y.encodeStateVector(doc);

    convertTabFragmentToSchema(doc, 'default', 2);

    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

  it('refuses to convert to v1', () => {
    const doc = new Y.Doc();
    expect(() => convertTabFragmentToSchema(doc, 'default', 1)).toThrow(/v1/);
  });
});
