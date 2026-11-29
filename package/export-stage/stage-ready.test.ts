import { Editor } from '@tiptap/react';
import type { AnyExtension } from '@tiptap/core';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { Pagination } from '../extensions/pagination';
import {
  ExportStageError,
  fontFamiliesIn,
  waitForStageReady,
} from './stage-ready';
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

  it('resolves with a one-page placement for plain text', async () => {
    const p = waitForStageReady(editor, host);
    await vi.advanceTimersByTimeAsync(300);
    expect((await p).pageStarts).toHaveLength(1);
  });
  it('forces a pass on every settle check', async () => {
    const flush = vi.spyOn(editor.storage.pagination, 'flush');
    const p = waitForStageReady(editor, host);
    await vi.advanceTimersByTimeAsync(300);
    await p;
    expect(flush).toHaveBeenCalledWith({ force: true });
    expect(flush.mock.calls.every(([o]) => o?.force === true)).toBe(true);
  });
  it('settles when an image errors', async () => {
    const img = pendingImage();
    const p = waitForStageReady(editor, host);
    img.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(300);
    await expect(p).resolves.toBeTruthy();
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
  it('rejects with stage "layout" when the pass has failed', async () => {
    editor.storage.pagination.failed = true;
    const error = await waitForStageReady(editor, host).catch((e) => e);
    expect(error.stage).toBe('layout');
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
  it('waits for an image added after the call, before the fonts step ends', async () => {
    const p = waitForStageReady(editor, host);
    let resolved = false;
    void p.then(() => (resolved = true));
    const img = pendingImage();
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(false);
    img.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(true);
  });
  it('waits in the settle loop for an image added after the images step', async () => {
    const p = waitForStageReady(editor, host);
    let resolved = false;
    void p.then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(50);
    const img = pendingImage();
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(false);
    img.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(true);
  });
  it('rejects with stage "timeout" when an image added in the settle loop never settles', async () => {
    const caught = waitForStageReady(editor, host).catch((e) => e);
    await vi.advanceTimersByTimeAsync(50);
    pendingImage();
    await vi.advanceTimersByTimeAsync(5000);
    const error = await caught;
    expect(error).toBeInstanceOf(ExportStageError);
    expect(error.stage).toBe('timeout');
  });
  it('does not settle while fonts are still loading', async () => {
    // A late layout can start loading another face after fonts.ready.
    const fonts = { status: 'loading', ready: Promise.resolve() };
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: fonts,
    });
    const p = waitForStageReady(editor, host);
    let resolved = false;
    void p.then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(false);
    fonts.status = 'loaded';
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(true);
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
