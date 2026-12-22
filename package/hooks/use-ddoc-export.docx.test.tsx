import { act, renderHook } from '@testing-library/react';
import { Editor } from '@tiptap/react';
import JSZip from 'jszip';
import { flushSync } from 'react-dom';
import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createCommentAnchorFromEditor } from '../extensions/comment/comment-decoration-plugin';
import { CommentStoreProvider } from '../stores/comment-store-provider';
import { useDdocExport } from './use-ddoc-export';
import { getHeadlessExtensions } from './use-headless-editor';

it('includes posted comments when the active tab changes during a Word export', async () => {
  const ydoc = new Y.Doc();
  const first = new Editor({
    extensions: getHeadlessExtensions({ ydoc, schemaVersion: 2 }),
  });
  const second = new Editor({
    extensions: getHeadlessExtensions({
      ydoc,
      field: 'second',
      schemaVersion: 2,
    }),
  });
  let unmount: (() => void) | undefined;
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:word-export');
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  try {
    first.commands.setContent('<p>First tab text</p>');
    second.commands.setContent('<p>Second tab text</p>');
    const anchor = createCommentAnchorFromEditor(first, 1, 6)!;
    const commentAnchorsRef = {
      current: [
        { ...anchor, id: 'thread-1', resolved: false, deleted: false },
      ],
    };
    const comments = [
      {
        id: 'thread-1',
        commentIndex: 0,
        selectedContent: 'First',
        content: 'Keep this posted comment',
      },
    ];
    const tabs = [
      { id: 'default', name: 'First tab', emoji: null },
      { id: 'second', name: 'Second tab', emoji: null },
    ];
    let activeEditor = first;
    const NativeURL = URL;
    vi.stubGlobal(
      'URL',
      Object.assign(class extends NativeURL {}, {
        createObjectURL,
        revokeObjectURL: () => {},
      }),
    );
    const hook = renderHook(
      () =>
        useDdocExport({
          editor: activeEditor,
          tabs,
          ydoc,
          exportOptions: [
            { icon: 'FileText', title: 'Microsoft Word (.docx)', isActive: false },
          ],
        }),
      {
        wrapper: ({ children }) => (
          <CommentStoreProvider
            editor={activeEditor}
            activeTabId={activeEditor === first ? 'default' : 'second'}
            ydoc={ydoc}
            initialComments={comments}
            commentAnchorsRef={commentAnchorsRef}
          >
            {children}
          </CommentStoreProvider>
        ),
      },
    );
    unmount = hook.unmount;
    await act(async () => {
      const pendingExport = hook.result.current.handleExportAsync({
        format: 'docx',
        tab: 'all',
        name: 'Review',
      });
      // Commit the new provider props before the import can resume.
      flushSync(() => {
        activeEditor = second;
        hook.rerender();
      });
      await pendingExport;
    });

    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0][0];
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    const zip = await JSZip.loadAsync(bytes);
    const documentXml = await zip.file('word/document.xml')?.async('text');
    const commentsXml = await zip.file('word/comments.xml')?.async('text');
    expect(documentXml).toContain('Second tab text');
    expect(commentsXml).toContain('Keep this posted comment');
    expect(documentXml).toContain('w:commentReference');
  } finally {
    unmount?.();
    first.destroy();
    second.destroy();
    ydoc.destroy();
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each([
  {
    tab: 'current',
    title: 'TEST EXPORT',
    name: undefined,
    expected: 'TEST EXPORT.docx',
  },
  {
    tab: 'all',
    title: 'TEST EXPORT',
    name: undefined,
    expected: 'TEST EXPORT.docx',
  },
  {
    tab: 'current',
    title: 'Renamed document',
    name: undefined,
    expected: 'Renamed document.docx',
  },
  {
    tab: 'current',
    title: 'TEST EXPORT',
    name: 'Explicit name',
    expected: 'Explicit name.docx',
  },
  {
    tab: 'current',
    title: undefined,
    name: undefined,
    expected: 'First heading.docx',
  },
])(
  'uses $expected for a $tab Word export',
  async ({ tab, title, name, expected }) => {
    const ydoc = new Y.Doc();
    const editor = new Editor({
      extensions: getHeadlessExtensions({ ydoc, schemaVersion: 2 }),
    });
    const files: string[] = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        files.push(this.download);
      });
    const NativeURL = URL;
    vi.stubGlobal(
      'URL',
      Object.assign(class extends NativeURL {}, {
        createObjectURL: () => 'blob:word-export',
        revokeObjectURL: () => {},
      }),
    );
    let unmount: (() => void) | undefined;
    try {
      editor.commands.setContent('<h1>First heading</h1><p>Body text</p>');
      const hook = renderHook(
        ({ documentTitle }) =>
          useDdocExport({
            editor,
            ydoc,
            tabs: [{ id: 'default', name: 'First tab', emoji: null }],
            documentTitle,
            exportOptions: [
              {
                icon: 'FileText',
                title: 'Microsoft Word (.docx)',
                isActive: false,
              },
            ],
          }),
        {
          initialProps: {
            documentTitle: 'Original title' as string | undefined,
          },
        },
      );
      unmount = hook.unmount;
      hook.rerender({ documentTitle: title });
      await act(async () => {
        await hook.result.current.handleExportAsync({
          format: 'docx',
          tab,
          name,
        });
      });
      expect(files).toEqual([expected]);
    } finally {
      unmount?.();
      editor.destroy();
      ydoc.destroy();
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);
