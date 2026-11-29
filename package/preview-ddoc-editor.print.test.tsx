import { createRef } from 'react';
import { act, render } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { PreviewDdocEditor } from './preview-ddoc-editor';
import { getPrintInputs } from './extensions/pagination/print';

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

describe('PreviewDdocEditor print inputs', () => {
  it('registers its styling, fetchers, stage set and error handler, and clears them on unmount', async () => {
    const ipfsImageFetchFn = vi.fn();
    const fetchV1ImageFn = vi.fn();
    const onExportError = vi.fn();
    const ref = createRef<{ getEditor: () => Editor | null }>();
    const { unmount } = render(
      <PreviewDdocEditor
        ref={ref}
        documentStyling={{
          pageSetup: { mode: 'pages', paper: 'letter' },
          orientation: 'landscape',
          fontFamily: 'Lora',
        }}
        ipfsImageFetchFn={ipfsImageFetchFn}
        fetchV1ImageFn={fetchV1ImageFn}
        onExportError={onExportError}
      />,
    );
    await act(async () => {});
    const editor = ref.current!.getEditor()!;
    expect(editor).toBeTruthy();

    const inputs = getPrintInputs(editor)!;
    expect(inputs).toMatchObject({
      pageSetup: { mode: 'pages', paper: 'letter' },
      orientation: 'landscape',
      fontFamily: 'Lora',
      isPagesActive: false,
      fetchV1ImageFn,
      onExportError,
    });
    expect(inputs.ipfsImageFetchFn).toBeTypeOf('function');
    expect(inputs.stageExtensions).toBeTypeOf('function');
    const extensions = inputs.stageExtensions!();
    expect(extensions.some((e) => e.name === 'pagination')).toBe(true);
    expect(
      extensions.some((e) => e.name.toLowerCase().startsWith('collaboration')),
    ).toBe(false);

    unmount();
    expect(getPrintInputs(editor)).toBeUndefined();
  });
});
