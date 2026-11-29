import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import {
  createHeadlessEditorRuntime,
  TabbedJSONContent,
} from './use-headless-editor';
import { useExportHeadlessEditorContent } from './use-export-headless-editor-content';
import { handleContentPrint } from '../utils/handle-print';
import { stubLayout } from '../export-stage/test-layout';

// The real job, build and stage; only the print dialog is stubbed.
vi.mock('../utils/handle-print', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/handle-print')>()),
  handleContentPrint: vi.fn(async () => {}),
}));

const flatDoc = (text: string): JSONContent => ({
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text }] },
    { type: 'paragraph', content: [{ type: 'text', text: `${text} body` }] },
  ],
});

const wrap = (doc: JSONContent): JSONContent => ({
  type: 'doc',
  content: doc.content!.map((block) => ({ type: 'dBlock', content: [block] })),
});

const encode = (schemaVersion: 1 | 2, texts: string[]) => {
  const convertor = createHeadlessEditorRuntime().getYjsConvertor({
    schemaVersion,
  });
  const content = (text: string) =>
    schemaVersion === 1 ? wrap(flatDoc(text)) : flatDoc(text);
  const template: TabbedJSONContent = {
    type: 'tabbed-doc',
    title: 'Doc',
    tabs: texts.map((text, index) => ({
      name: `Tab ${index + 1}`,
      emoji: null,
      content: content(text),
    })),
  };
  const blob =
    texts.length === 1
      ? convertor.convertJSONContentToYjsEncodedString(content(texts[0]))
      : convertor.convertTabbedJSONContentToYjsEncodedString(template);
  convertor.cleanup();
  return blob;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.each([1, 2] as const)(
  'headless PDF through the real job and stage (v%i)',
  (schemaVersion) => {
    beforeEach(() => {
      stubLayout();
      vi.mocked(handleContentPrint).mockClear();
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each([
      ['current', ['Alpha']],
      ['all', ['Alpha', 'Beta']],
    ] as const)(
      'prints the %s tab(s)',
      async (tab, texts) => {
        const onExportError = vi.fn();
        const { result, unmount } = renderHook(() =>
          useExportHeadlessEditorContent({ onExportError }),
        );
        act(() =>
          result.current.exportContent({
            content: encode(schemaVersion, [...texts]),
          }),
        );
        // Long enough for the session editor's write-back to its fragment.
        await act(() => sleep(400));
        await act(async () => {
          await result.current.exportModalProps.onExport({
            format: 'pdf',
            tab,
          });
        });
        await vi.waitFor(
          () => {
            expect(onExportError).not.toHaveBeenCalled();
            expect(handleContentPrint).toHaveBeenCalledOnce();
          },
          { timeout: 5000 },
        );
        const html = vi.mocked(handleContentPrint).mock.calls[0][0];
        for (const text of texts) expect(html).toContain(`${text} body`);
        unmount();
      },
      15000,
    );
  },
);
