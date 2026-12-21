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
