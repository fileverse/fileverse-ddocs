import { renderMermaidBlocks } from './render-mermaid-html';

vi.mock('./lazy-mermaid', () => ({
  getMermaid: async () => ({
    render: async (id: string) => ({ svg: `<svg id="${id}"></svg>` }),
  }),
}));

const parse = (html: string) => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
};

describe('renderMermaidBlocks', () => {
  it('keeps a page break and page start that sat on the block', async () => {
    const root = parse(
      await renderMermaidBlocks(
        '<p>a</p><pre data-language="mermaid" data-print-break-before="" data-print-page-start="6">graph TD; A--&gt;B</pre>',
      ),
    );
    const wrapper = root.querySelector('[data-print-break-before]')!;
    expect(wrapper.tagName).toBe('DIV');
    expect(wrapper.getAttribute('data-print-page-start')).toBe('6');
    expect(wrapper.firstElementChild!.tagName.toLowerCase()).toBe('svg');
    expect(root.querySelector('pre')).toBeNull();
  });

  it('puts a bare SVG in place of a block with no print attributes', async () => {
    const root = parse(
      await renderMermaidBlocks(
        '<pre data-language="mermaid">graph TD; A--&gt;B</pre>',
      ),
    );
    expect(root.firstElementChild!.tagName.toLowerCase()).toBe('svg');
  });
});
