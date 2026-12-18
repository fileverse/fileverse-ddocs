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

  // Builds a v1 tab straight in Yjs, so it can hold nodes and marks the
  // current schema no longer has (e.g. reminderBlock, removed 2026-03-30).
  const yParagraph = (text: string, attrs?: Record<string, unknown>) => {
    const p = new Y.XmlElement('paragraph');
    const t = new Y.XmlText();
    p.insert(0, [t]);
    t.insert(0, text, attrs);
    return p;
  };
  const yWrap = (name: string, children: Y.XmlElement[]) => {
    const el = new Y.XmlElement(name);
    el.insert(0, children);
    return el;
  };
  const dBlock = (child?: Y.XmlElement) =>
    yWrap('dBlock', child ? [child] : []);

  it('keeps the rest of the tab when one block is unknown to v2', () => {
    const doc = new Y.Doc();
    doc
      .getXmlFragment('default')
      .insert(0, [
        dBlock(yParagraph('first')),
        dBlock(new Y.XmlElement('reminderBlock')),
        dBlock(yParagraph('third')),
      ]);

    convertTabFragmentToSchema(doc, 'default', 2);

    const editor = bindV2Editor(doc, 'default');
    expect(editor.getText({ blockSeparator: '\n' })).toBe('first\nthird');
  });

  it('keeps text that carries a mark unknown to v2', () => {
    const doc = new Y.Doc();
    doc
      .getXmlFragment('default')
      .insert(0, [dBlock(yParagraph('kept', { retiredMark: {}, bold: {} }))]);

    convertTabFragmentToSchema(doc, 'default', 2);

    const editor = bindV2Editor(doc, 'default');
    expect(editor.getJSON().content?.[0].content?.[0]).toMatchObject({
      text: 'kept',
      marks: [{ type: 'bold' }],
    });
  });

  it('unwraps the dBlocks inside columns', () => {
    const doc = new Y.Doc();
    const column = (text: string) =>
      yWrap('column', [dBlock(yParagraph(text))]);
    doc
      .getXmlFragment('default')
      .insert(0, [dBlock(yWrap('columns', [column('left'), column('right')]))]);

    convertTabFragmentToSchema(doc, 'default', 2);

    const editor = bindV2Editor(doc, 'default');
    expect(editor.getText().split(/\s+/).filter(Boolean)).toEqual([
      'left',
      'right',
    ]);
    expect(doc.getXmlFragment('default').toString()).not.toContain('dBlock');
  });

  it('turns an empty dBlock into an empty paragraph', () => {
    const doc = new Y.Doc();
    doc.getXmlFragment('default').insert(0, [dBlock()]);

    convertTabFragmentToSchema(doc, 'default', 2);

    expect(
      doc
        .getXmlFragment('default')
        .toArray()
        .map((n) => (n as Y.XmlElement).nodeName),
    ).toEqual(['paragraph']);
  });

  it('gives every converted top-level block its own block id', () => {
    const doc = new Y.Doc();
    doc
      .getXmlFragment('default')
      .insert(0, [dBlock(yParagraph('a')), dBlock(yParagraph('b'))]);

    convertTabFragmentToSchema(doc, 'default', 2);

    const ids = doc
      .getXmlFragment('default')
      .toArray()
      .map((n) => (n as Y.XmlElement).getAttribute('blockId'));
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(
      true,
    );
    expect(new Set(ids).size).toBe(2);
  });

  it('refuses to convert to v1', () => {
    const doc = new Y.Doc();
    expect(() => convertTabFragmentToSchema(doc, 'default', 1)).toThrow(/v1/);
  });
});
