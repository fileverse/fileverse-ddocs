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
    expect(root.style.getPropertyValue('--ddoc-page-text-h')).toBe('931px');
  });
  it('sizes the mount point and text height for Letter landscape', () => {
    const { host, mountPoint } = createStageHost({
      pageSetup: { mode: 'pages', paper: 'letter' },
      orientation: 'landscape',
    });
    expect(mountPoint.style.width).toBe('1056px');
    expect(
      (host.firstElementChild as HTMLElement).style.getPropertyValue(
        '--ddoc-page-text-h',
      ),
    ).toBe('624px');
  });
});
