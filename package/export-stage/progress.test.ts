import { EXPORT_PROGRESS_ATTR, showExportProgress } from './progress';

const find = () => document.querySelector(`[${EXPORT_PROGRESS_ATTR}]`);

describe('showExportProgress', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.querySelectorAll(`[${EXPORT_PROGRESS_ATTR}]`).forEach((el) => {
      el.remove();
    });
  });

  it('puts a floating element with the text on body', () => {
    showExportProgress('Preparing PDF ...');
    const el = find() as HTMLElement;
    expect(el.parentElement).toBe(document.body);
    expect(el.textContent).toBe('Preparing PDF ...');
    expect(el.style.bottom).toBe('30px');
  });

  it('removes the element, and removing twice is safe', () => {
    const progress = showExportProgress('x');
    progress.remove();
    expect(find()).toBeNull();
    expect(() => progress.remove()).not.toThrow();
  });

  it('resolves painted after two animation frames', async () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      callbacks.push(cb);
      return callbacks.length;
    });
    let done = false;
    const { painted } = showExportProgress('x');
    painted.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    callbacks.shift()!(0);
    await Promise.resolve();
    expect(done).toBe(false);
    callbacks.shift()!(0);
    await painted;
    expect(done).toBe(true);
  });

  it('resolves painted after 100 ms when frames never run', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    let done = false;
    showExportProgress('x').painted.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});
