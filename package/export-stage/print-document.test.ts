import type { Editor, JSONContent } from '@tiptap/core';
import { buildPrintHtml } from '../extensions/pagination/print';
import { mountExportStage } from './export-stage';
import {
  buildPrintDocument,
  PRINT_PART_BREAK,
  type StagePrintSource,
} from './print-document';
import { buildHeadlessStageExtensions } from './stage-extensions';
import { STAGE_HOST_ATTR } from './stage-host';
import { stubLayout } from './test-layout';

vi.mock('./export-stage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./export-stage')>();
  return { ...actual, mountExportStage: vi.fn(actual.mountExportStage) };
});
vi.mock('../extensions/pagination/print', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../extensions/pagination/print')>();
  return { ...actual, buildPrintHtml: vi.fn(actual.buildPrintHtml) };
});

const pageSetup = { mode: 'pages', paper: 'a4' } as const;
const orientation = 'portrait' as const;
const docA = { type: 'doc', content: [{ type: 'a' }] } as JSONContent;
const docB = { type: 'doc', content: [{ type: 'b' }] } as JSONContent;

const stageSource: StagePrintSource = {
  extensions: [],
  schemaVersion: 1,
  customCSS: 'p { color: red }',
};

describe('buildPrintDocument', () => {
  const fakeStage = {
    editor: { fake: true } as unknown as Editor,
    pageSetup,
    orientation,
    placement: { breaks: [], pageStarts: [], pageCount: 1, spacers: [] },
    setContent: vi.fn(),
    destroy: vi.fn(),
  };
  let label = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    label = 0;
    fakeStage.setContent.mockResolvedValue(fakeStage.placement);
    vi.mocked(mountExportStage).mockResolvedValue(fakeStage as never);
    vi.mocked(buildPrintHtml).mockImplementation(
      async () =>
        ({
          html: `<p>${++label}</p>`,
          options: { pageSetup, orientation },
        }) as never,
    );
  });

  it('gives a print stage 30 s for its images', async () => {
    await buildPrintDocument({
      parts: [{ kind: 'stage', content: docA }],
      stage: stageSource,
    });
    expect(vi.mocked(mountExportStage).mock.calls[0][0].timeouts).toEqual({
      images: 30000,
    });
  });

  it('mounts one stage for several stage parts and swaps in order, each with its Mermaid views', async () => {
    const out = await buildPrintDocument({
      parts: [
        { kind: 'html', html: '<h1>A</h1>' },
        {
          kind: 'stage',
          content: docA,
          mermaidViews: { blocks: ['source'], fallback: 'preview' },
        },
        { kind: 'html', html: '<h1>B</h1>' },
        { kind: 'stage', content: docB, mermaidViews: { fallback: 'source' } },
      ],
      stage: stageSource,
    });
    expect(mountExportStage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(mountExportStage).mock.calls[0][0]).toMatchObject({
      content: docA,
      mermaidViews: { blocks: ['source'], fallback: 'preview' },
    });
    expect(fakeStage.setContent).toHaveBeenCalledTimes(1);
    expect(fakeStage.setContent).toHaveBeenCalledWith(docB, {
      mermaidViews: { fallback: 'source' },
    });
    expect(out.html).toBe(
      ['<h1>A</h1>', '<p>1</p>', '<h1>B</h1>', '<p>2</p>'].join(
        PRINT_PART_BREAK,
      ),
    );
    expect(fakeStage.destroy).toHaveBeenCalledTimes(1);
  });

  it('prints each stage part with the stage layout', async () => {
    await buildPrintDocument({
      parts: [{ kind: 'stage', content: docA }],
      stage: { ...stageSource, schemaVersion: 2 },
      debugMarkers: true,
    });
    expect(buildPrintHtml).toHaveBeenCalledWith(
      expect.objectContaining({
        editor: fakeStage.editor,
        pageSetup,
        orientation,
        isPagesActive: true,
        placement: fakeStage.placement,
        debugMarkers: true,
      }),
    );
  });

  it('destroys the stage when a part fails', async () => {
    const failure = new Error('second part');
    vi.mocked(buildPrintHtml)
      .mockResolvedValueOnce({ html: '<p>1</p>', options: {} } as never)
      .mockRejectedValueOnce(failure);
    await expect(
      buildPrintDocument({
        parts: [
          { kind: 'stage', content: docA },
          { kind: 'stage', content: docB },
        ],
        stage: stageSource,
      }),
    ).rejects.toBe(failure);
    expect(fakeStage.destroy).toHaveBeenCalledTimes(1);
  });

  it('takes options from the live part when there is one', async () => {
    const liveOptions = {
      pageSetup,
      orientation,
      rootStyle: { fontSize: '9' },
    };
    vi.mocked(buildPrintHtml)
      .mockResolvedValueOnce({
        html: '<p>s</p>',
        options: { rootStyle: {} },
      } as never)
      .mockResolvedValueOnce({
        html: '<p>l</p>',
        options: liveOptions,
      } as never);
    const out = await buildPrintDocument({
      parts: [
        { kind: 'stage', content: docA },
        {
          kind: 'live',
          editor: { storage: {} } as unknown as Editor,
          inputs: { isPagesActive: false, pageSetup },
        },
      ],
      stage: stageSource,
    });
    expect(out.options).toEqual({
      ...liveOptions,
      customCSS: 'p { color: red }',
    });
  });

  it('mounts no stage when every part is live or html', async () => {
    const out = await buildPrintDocument({
      parts: [
        { kind: 'html', html: '<h1>A</h1>' },
        {
          kind: 'live',
          editor: { storage: {} } as unknown as Editor,
          inputs: { isPagesActive: false, pageSetup },
        },
      ],
    });
    expect(mountExportStage).not.toHaveBeenCalled();
    expect(out.html).toBe(`<h1>A</h1>${PRINT_PART_BREAK}<p>1</p>`);
    expect(out.options).toEqual({ pageSetup, orientation });
  });

  it('passes customCSS to the stage and into options', async () => {
    const out = await buildPrintDocument({
      parts: [{ kind: 'stage', content: docA }],
      stage: stageSource,
    });
    expect(vi.mocked(mountExportStage).mock.calls[0][0].customCSS).toBe(
      'p { color: red }',
    );
    expect(out.options.customCSS).toBe('p { color: red }');
  });

  it('forwards the abort signal to the stage', async () => {
    const { signal } = new AbortController();
    await buildPrintDocument({
      parts: [{ kind: 'stage', content: docA }],
      stage: stageSource,
      signal,
    });
    expect(vi.mocked(mountExportStage).mock.calls[0][0].signal).toBe(signal);
  });

  describe("with Tiptap's base style on the page", () => {
    const addTiptapStyle = () => {
      const el = document.createElement('style');
      el.setAttribute('data-tiptap-style', '');
      el.textContent = '.ProseMirror { white-space: break-spaces; }';
      document.head.appendChild(el);
      return el;
    };
    afterEach(() => {
      document
        .querySelectorAll('style[data-tiptap-style]')
        .forEach((el) => el.remove());
    });

    it('returns the style text read while the stage was mounted', async () => {
      vi.mocked(mountExportStage).mockImplementationOnce(async () => {
        const el = addTiptapStyle();
        fakeStage.destroy.mockImplementationOnce(() => el.remove());
        return fakeStage as never;
      });
      const out = await buildPrintDocument({
        parts: [{ kind: 'stage', content: docA }],
        stage: stageSource,
      });
      expect(document.querySelector('style[data-tiptap-style]')).toBeNull();
      expect(out.options.baseCSS).toBe(
        '.ProseMirror { white-space: break-spaces; }',
      );
    });

    it('returns none for live parts only', async () => {
      addTiptapStyle();
      const out = await buildPrintDocument({
        parts: [
          {
            kind: 'live',
            editor: { storage: {} } as unknown as Editor,
            inputs: { isPagesActive: false, pageSetup },
          },
        ],
      });
      expect(out.options.baseCSS).toBeUndefined();
    });
  });

  it('throws stage-mount for a stage part without a stage source', async () => {
    await expect(
      buildPrintDocument({ parts: [{ kind: 'stage', content: docA }] }),
    ).rejects.toMatchObject({ name: 'ExportStageError', stage: 'stage-mount' });
    expect(mountExportStage).not.toHaveBeenCalled();
  });
});

describe('buildPrintDocument through a real stage', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    stubLayout();
    const [stageMod, printMod] = await Promise.all([
      vi.importActual<typeof import('./export-stage')>('./export-stage'),
      vi.importActual<typeof import('../extensions/pagination/print')>(
        '../extensions/pagination/print',
      ),
    ]);
    vi.mocked(mountExportStage).mockImplementation(stageMod.mountExportStage);
    vi.mocked(buildPrintHtml).mockImplementation(printMod.buildPrintHtml);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  const paragraph: JSONContent = { type: 'paragraph' };
  const docs = (schemaVersion: 1 | 2) => {
    const wrap = (block: JSONContent): JSONContent =>
      schemaVersion === 1 ? { type: 'dBlock', content: [block] } : block;
    return {
      empty: { type: 'doc', content: [wrap(paragraph)] } as JSONContent,
      pageBreak: {
        type: 'doc',
        content: [{ type: 'pageBreak' }], // top level in both schemas
      } as JSONContent,
    };
  };

  it.each([1, 2] as const)(
    'prints an empty doc and a page-break-only doc, schema v%i',
    async (schemaVersion) => {
      const content = docs(schemaVersion);
      for (const doc of [content.empty, content.pageBreak]) {
        const out = await buildPrintDocument({
          parts: [{ kind: 'stage', content: doc }],
          stage: {
            extensions: buildHeadlessStageExtensions({ schemaVersion }),
            schemaVersion,
          },
        });
        expect(typeof out.html).toBe('string');
      }
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    },
  );

  it.each([1, 2] as const)(
    'prints an empty tab between two non-empty ones, schema v%i',
    async (schemaVersion) => {
      const text = (value: string): JSONContent => {
        const block: JSONContent = {
          type: 'paragraph',
          content: [{ type: 'text', text: value }],
        };
        return {
          type: 'doc',
          content: [
            schemaVersion === 1 ? { type: 'dBlock', content: [block] } : block,
          ],
        };
      };
      const out = await buildPrintDocument({
        parts: [
          { kind: 'stage', content: text('first') },
          { kind: 'stage', content: { type: 'doc', content: [] } },
          { kind: 'stage', content: text('third') },
        ],
        stage: {
          extensions: buildHeadlessStageExtensions({ schemaVersion }),
          schemaVersion,
        },
      });
      const sections = out.html.split(PRINT_PART_BREAK);
      expect(sections).toHaveLength(3);
      expect(sections[0]).toContain('first');
      expect(sections[2]).toContain('third');
      expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
    },
  );
});
