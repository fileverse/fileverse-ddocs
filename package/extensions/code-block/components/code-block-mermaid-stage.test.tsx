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

const FIRST = 'graph TD; A-->B';
const SECOND = 'graph TD; C-->D';

const mermaidDoc = (
  schemaVersion: 1 | 2,
  codes: string[] = [FIRST],
): JSONContent => ({
  type: 'doc',
  content: codes.map((code) => {
    const block: JSONContent = {
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: code }],
    };
    return schemaVersion === 1 ? { type: 'dBlock', content: [block] } : block;
  }),
});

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

const shownViews = (root: ParentNode) =>
  [...root.querySelectorAll('pre[data-mermaid-view]')].map((pre) =>
    pre.getAttribute('data-mermaid-view'),
  );

const renderedCodes = () =>
  mermaid.render.mock.calls.map((call) => call[1] as string);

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

  it('with no views given, starts in preview, is pending until the SVG arrives, and prints as a diagram', async () => {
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
    expect(shownViews(stageHost()!)).toEqual(['preview']);
    // Mermaid's scratch element stays inside the stage host.
    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalled());
    const scratch = mermaid.render.mock.calls[0][2] as HTMLElement;
    expect(scratch.closest(`[${STAGE_HOST_ATTR}]`)).toBe(stageHost());
    svg.resolve({ svg: '<svg data-test="diagram"></svg>' });
    const stage = await mounting;
    expect(scratch.isConnected).toBe(false);
    expect(stage.host.querySelector(`[${STAGE_PENDING_ATTR}]`)).toBeNull();
    expect(shownViews(stage.host)).toEqual(['preview']);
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

  it('shows each block in the view given for it: source is never rendered, preview is pending until its SVG', async () => {
    const svg = deferred();
    mermaid.render.mockReturnValue(svg.promise);
    const mounting = mountExportStage({
      ...sourceFor(v),
      content: mermaidDoc(v, [FIRST, SECOND]),
      mermaidViews: { blocks: ['source', 'preview'], fallback: 'preview' },
    });
    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalled());
    const pending = stageHost()!.querySelectorAll(`[${STAGE_PENDING_ATTR}]`);
    expect(pending).toHaveLength(1);
    expect(pending[0].textContent).toContain(SECOND);
    expect(shownViews(stageHost()!)).toEqual(['source', 'preview']);
    svg.resolve({ svg: '<svg data-test="diagram"></svg>' });
    const stage = await mounting;
    expect(renderedCodes()).toEqual([SECOND]);
    expect(stage.host.querySelector(`[${STAGE_PENDING_ATTR}]`)).toBeNull();
    expect(stage.host.querySelectorAll('[data-test="diagram"]')).toHaveLength(
      1,
    );
    stage.destroy();

    mermaid.render.mockResolvedValue({ svg: '<svg></svg>' });
    await buildPrintDocument({
      parts: [
        {
          kind: 'stage',
          content: mermaidDoc(v, [FIRST, SECOND]),
          mermaidViews: { blocks: ['source', 'preview'], fallback: 'preview' },
        },
      ],
      stage: sourceFor(v),
    });
    expect(skipped).toEqual([true, false]);
  });

  it('setContent with other views changes the state of an identical block', async () => {
    mermaid.render.mockResolvedValue({
      svg: '<svg data-test="diagram"></svg>',
    });
    const stage = await mountExportStage({
      ...sourceFor(v),
      content: mermaidDoc(v),
      mermaidViews: { blocks: ['source'], fallback: 'preview' },
    });
    expect(shownViews(stage.host)).toEqual(['source']);
    expect(mermaid.render).not.toHaveBeenCalled();

    await stage.setContent(mermaidDoc(v), {
      mermaidViews: { fallback: 'preview' },
    });
    expect(shownViews(stage.host)).toEqual(['preview']);
    expect(stage.host.querySelector('[data-test="diagram"]')).not.toBeNull();

    await stage.setContent(mermaidDoc(v), {
      mermaidViews: { fallback: 'source' },
    });
    expect(shownViews(stage.host)).toEqual(['source']);
    stage.destroy();
  });

  it('a block to show preview whose code does not render falls back to its source and error', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 1'));
    const stage = await mountExportStage({
      ...sourceFor(v),
      content: mermaidDoc(v),
    });
    expect(shownViews(stage.host)).toEqual(['source']);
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
    expect(shownViews(view.container)).toEqual(['source']);
    expect(view.container.querySelector(`[${STAGE_PENDING_ATTR}]`)).toBeNull();
    expect(mermaid.render).not.toHaveBeenCalled();
    view.unmount();
    editor.destroy();
    element.remove();
  });
});
