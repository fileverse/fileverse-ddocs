import { Editor } from '@tiptap/react';
import type { AnyExtension } from '@tiptap/core';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { Pagination } from '../extensions/pagination';
import {
  ExportStageError,
  fontFamiliesIn,
  waitForStageReady,
} from './stage-ready';
import { STAGE_FAILED_ATTR, STAGE_PENDING_ATTR } from './stage-pending-attr';
import { stubLayout } from './test-layout';

describe('waitForStageReady', () => {
  let editor: Editor;
  let host: HTMLDivElement;

  // jsdom treats an img without a src as complete and never fetches one with
  // a src, so a src keeps it pending until a test fires load or error.
  const pendingImage = () => {
    const img = host.appendChild(document.createElement('img'));
    img.src = 'https://example.test/a.png';
    return img;
  };
  const mark = (attr: string) => {
    const el = host.appendChild(document.createElement('div'));
    el.setAttribute(attr, '');
    return el;
  };
  const track = (p: Promise<unknown>) => {
    let resolved = false;
    void p.then(() => (resolved = true));
    return () => resolved;
  };

  beforeEach(() => {
    stubLayout();
    vi.useFakeTimers();
    host = document.body.appendChild(document.createElement('div'));
    editor = new Editor({
      element: host,
      extensions: [
        ...getHeadlessExtensions().filter(
          (e) => !e.name.toLowerCase().startsWith('collaboration'),
        ),
        Pagination,
      ] as AnyExtension[],
      content: '<p>hello</p>',
    });
    editor.commands.setPagination({
      enabled: true,
      running: true,
      pageSetup: { mode: 'pages', paper: 'a4' },
      orientation: 'portrait',
      zoom: 1,
    });
  });

  afterEach(() => {
    editor.destroy();
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (document as { fonts?: unknown }).fonts;
  });

  it('rejects with stage "images" when an image never settles', async () => {
    pendingImage();
    const p = waitForStageReady(editor, host);
    const caught = p.catch((e) => e);
    await vi.advanceTimersByTimeAsync(8001);
    const error = await caught;
    expect(error).toBeInstanceOf(ExportStageError);
    expect(error.stage).toBe('images');
  });
  it('rejects with stage "timeout" when the placement keeps changing', async () => {
    let n = 0;
    editor.storage.pagination.flush = () =>
      ({
        pageStarts: [{ pos: (n += 1), kind: 'before' }],
        breaks: [],
        spacers: [],
      }) as never;
    const caught = waitForStageReady(editor, host).catch((e) => e);
    await vi.advanceTimersByTimeAsync(5200);
    expect((await caught).stage).toBe('timeout');
  });
  // 0 ms: before the images step runs; 50 ms: in the settle loop.
  it.each([0, 50])(
    'waits for an image added %i ms after the call',
    async (delay) => {
      const p = waitForStageReady(editor, host);
      const done = track(p);
      await vi.advanceTimersByTimeAsync(delay);
      const img = pendingImage();
      await vi.advanceTimersByTimeAsync(300);
      expect(done()).toBe(false);
      img.dispatchEvent(new Event('load'));
      await vi.advanceTimersByTimeAsync(300);
      expect(done()).toBe(true);
    },
  );
  it('does not settle while fonts are still loading', async () => {
    // A late layout can start loading another face after fonts.ready.
    const fonts = { status: 'loading', ready: Promise.resolve() };
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: fonts,
    });
    const done = track(waitForStageReady(editor, host));
    await vi.advanceTimersByTimeAsync(300);
    expect(done()).toBe(false);
    fonts.status = 'loaded';
    await vi.advanceTimersByTimeAsync(300);
    expect(done()).toBe(true);
  });
  it('waits while an element in the host is marked pending', async () => {
    const marker = host.appendChild(document.createElement('div'));
    marker.setAttribute(STAGE_PENDING_ATTR, '');
    const done = track(waitForStageReady(editor, host));
    await vi.advanceTimersByTimeAsync(250);
    expect(done()).toBe(false);
    marker.removeAttribute(STAGE_PENDING_ATTR);
    await vi.advanceTimersByTimeAsync(300);
    expect(done()).toBe(true);
  });
  it.each([
    ['at the call', () => mark(STAGE_FAILED_ATTR)],
    [
      'while it was pending',
      async () => {
        const marker = mark(STAGE_PENDING_ATTR);
        await vi.advanceTimersByTimeAsync(150);
        marker.removeAttribute(STAGE_PENDING_ATTR);
        marker.setAttribute(STAGE_FAILED_ATTR, '');
      },
    ],
    [
      'in the settle loop',
      async () => {
        await vi.advanceTimersByTimeAsync(50);
        mark(STAGE_FAILED_ATTR);
      },
    ],
  ])('fails as images when a node view is marked failed %s', async (_, act) => {
    const caught = waitForStageReady(editor, host).catch((e) => e);
    await act();
    await vi.advanceTimersByTimeAsync(300);
    expect((await caught).stage).toBe('images');
  });
  it('does not fail on a plain image that errors', async () => {
    const img = pendingImage();
    const ready = waitForStageReady(editor, host);
    img.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(300);
    await expect(ready).resolves.toBeDefined();
  });
  it('lists the base family and every marked family once', () => {
    editor.commands.setContent(
      '<p><span style="font-family: Poppins, sans-serif">a</span><span style="font-family: Poppins, sans-serif">b</span></p>',
    );
    expect(fontFamiliesIn(editor.state.doc, 'Inter, sans-serif')).toEqual([
      'Inter, sans-serif',
      'Poppins, sans-serif',
    ]);
  });
});
