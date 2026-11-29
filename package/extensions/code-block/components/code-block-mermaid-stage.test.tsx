import { act, render } from '@testing-library/react';
import type { JSONContent } from '@tiptap/core';
import { Editor, EditorContent } from '@tiptap/react';
import { mountExportStage } from '../../../export-stage/export-stage';
import { buildPrintDocument } from '../../../export-stage/print-document';
import { buildHeadlessStageExtensions } from '../../../export-stage/stage-extensions';
import { STAGE_HOST_ATTR } from '../../../export-stage/stage-host-attr';
import { STAGE_PENDING_ATTR } from '../../../export-stage/stage-pending-attr';
import { stubLayout } from '../../../export-stage/test-layout';

const mermaid = vi.hoisted(() => ({
  render: vi.fn(),
  parse: vi.fn(async () => true),
}));
vi.mock('../lazy-mermaid', () => ({ getMermaid: async () => mermaid }));

const skipped: boolean[] = [];
const printContainers: (Element | null | undefined)[] = [];
vi.mock('../render-mermaid-html', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../render-mermaid-html')>()),
  renderMermaidBlocks: async (
    html: string,
    options: {
      skip?: (pre: HTMLElement) => boolean;
      container?: Element | null;
    } = {},
  ) => {
    printContainers.push(options.container);
    new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelectorAll<HTMLElement>('pre[data-language="mermaid"]')
      .forEach((pre) => skipped.push(Boolean(options.skip?.(pre))));
    return html;
  },
}));

const mermaidDoc = (schemaVersion: 1 | 2): JSONContent => {
  const block: JSONContent = {
    type: 'codeBlock',
    attrs: { language: 'mermaid' },
    content: [{ type: 'text', text: 'graph TD; A-->B' }],
  };
  return {
    type: 'doc',
    content: [
      schemaVersion === 1 ? { type: 'dBlock', content: [block] } : block,
    ],
  };
};

const deferred = () => {
  let resolve: (value: { svg: string }) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<{ svg: string }>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const sourceFor = (schemaVersion: 1 | 2) => ({
  extensions: buildHeadlessStageExtensions({ schemaVersion }),
  schemaVersion,
});

const stageHost = () =>
  document.querySelector<HTMLElement>(`[${STAGE_HOST_ATTR}]`);

describe.each([1, 2] as const)('Mermaid in an export stage (v%i)', (v) => {
  beforeEach(() => {
    stubLayout();
    skipped.length = 0;
    printContainers.length = 0;
    mermaid.render.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  it('starts in preview, is pending until the SVG arrives, and prints as a diagram', async () => {
    const svg = deferred();
    mermaid.render.mockReturnValue(svg.promise);
    const mounting = mountExportStage({
      ...sourceFor(v),
      content: mermaidDoc(v),
    });
    await vi.waitFor(() =>
      expect(
        stageHost()?.querySelector(`[${STAGE_PENDING_ATTR}]`),
      ).not.toBeNull(),
    );
    expect(
      stageHost()!.querySelector('pre')!.getAttribute('data-mermaid-view'),
    ).toBe('preview');
    // Mermaid's scratch element stays inside the stage host.
    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalled());
    const scratch = mermaid.render.mock.calls[0][2] as HTMLElement;
    expect(scratch.closest(`[${STAGE_HOST_ATTR}]`)).toBe(stageHost());
    svg.resolve({ svg: '<svg data-test="diagram"></svg>' });
    const stage = await mounting;
    expect(scratch.isConnected).toBe(false);
    expect(stage.host.querySelector(`[${STAGE_PENDING_ATTR}]`)).toBeNull();
    expect(
      stage.host.querySelector('pre')!.getAttribute('data-mermaid-view'),
    ).toBe('preview');
    expect(stage.host.querySelector('[data-test="diagram"]')).not.toBeNull();
    stage.destroy();

    mermaid.render.mockResolvedValue({ svg: '<svg></svg>' });
    await buildPrintDocument({
      parts: [{ kind: 'stage', content: mermaidDoc(v) }],
      stage: sourceFor(v),
    });
    expect(skipped).toEqual([false]);
    expect(printContainers[0]?.hasAttribute(STAGE_HOST_ATTR)).toBe(true);
  });

  it('falls back to the source and its error when the code does not render', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 1'));
    const stage = await mountExportStage({
      ...sourceFor(v),
      content: mermaidDoc(v),
    });
    const pre = stage.host.querySelector('pre')!;
    expect(pre.getAttribute('data-mermaid-view')).toBe('source');
    expect(stage.host.textContent).toContain('Parse error on line 1');
    expect(stage.host.querySelector(`[${STAGE_PENDING_ATTR}]`)).toBeNull();
    stage.destroy();
  });

  it('a live editable editor still starts in source', async () => {
    mermaid.render.mockResolvedValue({ svg: '<svg></svg>' });
    const element = document.body.appendChild(document.createElement('div'));
    const editor = new Editor({
      element,
      extensions: buildHeadlessStageExtensions({ schemaVersion: v }),
      content: mermaidDoc(v),
      editable: true,
    });
    const view = render(<EditorContent editor={editor} />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const pre = view.container.querySelector('pre')!;
    expect(pre.getAttribute('data-mermaid-view')).toBe('source');
    expect(view.container.querySelector(`[${STAGE_PENDING_ATTR}]`)).toBeNull();
    expect(mermaid.render).not.toHaveBeenCalled();
    view.unmount();
    editor.destroy();
    element.remove();
  });
});
