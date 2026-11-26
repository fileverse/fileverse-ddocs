import { PageGrid } from '../extensions/pagination/page-grid';
import { createStageHost, STAGE_HOST_ATTR } from './stage-host';

const a4 = {
  pageSetup: { mode: 'pages', paper: 'a4' } as const,
  orientation: 'portrait' as const,
};

describe('createStageHost', () => {
  afterEach(() =>
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((n) => n.remove()),
  );

  it('appends a hidden, inert host to body', () => {
    const { host } = createStageHost(a4);
    expect(host.parentElement).toBe(document.body);
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.hasAttribute('inert')).toBe(true);
    expect(host.style.visibility).toBe('hidden');
    expect(host.style.position).toBe('fixed');
    expect(host.style.width).toBe('0px');
    expect(host.style.overflow).toBe('hidden');
    expect(host.style.pointerEvents).toBe('none');
  });
  it('gives Pages CSS the ancestors it keys on', () => {
    const { host, mountPoint } = createStageHost({
      ...a4,
      fontFamily: 'Inter, sans-serif',
    });
    const root = host.firstElementChild as HTMLElement;
    expect(root.classList.contains('ddoc-editor-root')).toBe(true);
    expect(root.getAttribute('data-page-mode')).toBe('pages');
    expect(root.style.width).toBe('1280px');
    expect(mountPoint.parentElement).toBe(root);
    expect(mountPoint.style.width).toBe('794px');
    expect(mountPoint.style.fontFamily).toContain('Inter');
  });
  it('uses the landscape and Letter widths', () => {
    const { mountPoint } = createStageHost({
      pageSetup: { mode: 'pages', paper: 'letter' },
      orientation: 'landscape',
    });
    expect(mountPoint.style.width).toBe('1056px');
  });
  it('gives the root the page text height that caps Pages media', () => {
    const textH = (host: HTMLElement) =>
      (host.firstElementChild as HTMLElement).style.getPropertyValue(
        '--ddoc-page-text-h',
      );
    const portrait = createStageHost(a4);
    expect(textH(portrait.host)).toBe(
      `${new PageGrid('a4', 'portrait').textHeight}px`,
    );
    expect(textH(portrait.host)).toBe('931px');
    const landscape = createStageHost({
      pageSetup: { mode: 'pages', paper: 'letter' },
      orientation: 'landscape',
    });
    expect(textH(landscape.host)).toBe(
      `${new PageGrid('letter', 'landscape').textHeight}px`,
    );
  });
  it('remove() detaches the host and can be called twice', () => {
    const stage = createStageHost(a4);
    stage.remove();
    stage.remove();
    expect(document.querySelector(`[${STAGE_HOST_ATTR}]`)).toBeNull();
  });
});
