import { act, fireEvent, render } from '@testing-library/react';
import type { JSONContent } from '@tiptap/core';
import { Editor, EditorContent } from '@tiptap/react';
import { printTabThroughLayout } from './print-tab';
import { buildHeadlessStageExtensions } from './stage-extensions';
import { STAGE_HOST_ATTR } from './stage-host-attr';
import { readMermaidViews } from './stage-mermaid-views';
import { stubLayout } from './test-layout';

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  parse: vi.fn(async () => true),
  runPrintJob: vi.fn(),
}));
vi.mock('../extensions/code-block/lazy-mermaid', () => ({
  getMermaid: async () => ({ render: mocks.render, parse: mocks.parse }),
}));
vi.mock('./print-job', () => ({ runPrintJob: mocks.runPrintJob }));

const FIRST = 'graph TD; A-->B';
const SECOND = 'graph TD; C-->D';

const doc = (schemaVersion: 1 | 2): JSONContent => ({
  type: 'doc',
  content: [FIRST, SECOND].map((code) => {
    const block: JSONContent = {
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: code }],
    };
    return schemaVersion === 1 ? { type: 'dBlock', content: [block] } : block;
  }),
});

describe.each([1, 2] as const)('what the screen shows (v%i)', (v) => {
  let editor: Editor;
  let element: HTMLElement;
  let view: ReturnType<typeof render>;

  beforeEach(async () => {
    stubLayout();
    mocks.render.mockResolvedValue({ svg: '<svg class="diagram"></svg>' });
    mocks.runPrintJob.mockImplementation(async (args) =>
      args.build(new AbortController().signal),
    );
    element = document.body.appendChild(document.createElement('div'));
    editor = new Editor({
      element,
      extensions: buildHeadlessStageExtensions({ schemaVersion: v }),
      content: doc(v),
      editable: true,
    });
    view = render(<EditorContent editor={editor} />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    // The first block through its own toggle; the second stays in source.
    const toggle = view.container.querySelector<HTMLElement>(
      'button[role="switch"][data-testid="toggle"]',
    )!;
    await act(async () => {
      fireEvent.click(toggle);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  });

  afterEach(() => {
    view.unmount();
    editor.destroy();
    element.remove();
    vi.unstubAllGlobals();
    mocks.render.mockReset();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  it('readMermaidViews returns each block’s shown state in document order', () => {
    expect(readMermaidViews(editor)).toEqual(['preview', 'source']);
  });

  // The block index mapping per schema is covered in code-block-mermaid-stage.
  if (v === 2)
    it('a tab printed through a stage shows each block as the screen does', async () => {
      const { html } = (await printTabThroughLayout(editor, {
        format: 'print',
      })) as unknown as { html: string };
      const printed = new DOMParser().parseFromString(html, 'text/html');
      expect(printed.querySelectorAll('svg.diagram')).toHaveLength(1);
      const code = [
        ...printed.querySelectorAll('pre[data-language="mermaid"]'),
      ].map((pre) => pre.textContent);
      expect(code).toEqual([SECOND]);
    });
});
