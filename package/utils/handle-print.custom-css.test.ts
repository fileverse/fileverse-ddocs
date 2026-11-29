import { mountContentPrintHost } from './handle-print';

const sanitize = vi.hoisted(() => vi.fn());
// jsdom gives a detached document no stylesheet, so the real sanitiser
// returns ''; this stand-in records the scope and returns a marker rule.
vi.mock('./sanitize-css', () => ({ sanitizeCustomCss: sanitize }));

const pages = { mode: 'pages', paper: 'a4' } as const;

const printStyle = () =>
  [...document.querySelectorAll('style[data-ddoc-print]')]
    .map((el) => el.textContent)
    .join('\n');

describe('mountContentPrintHost custom CSS', () => {
  beforeEach(() => {
    sanitize.mockReset();
    sanitize.mockReturnValue('.scoped-marker { color: red }');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    document
      .querySelectorAll('style[data-ddoc-print], .ddoc-print-host')
      .forEach((el) => el.remove());
    vi.restoreAllMocks();
  });

  it('scopes the author CSS to the print host in Pages mode', () => {
    mountContentPrintHost('<p>x</p>', {
      pageSetup: pages,
      customCSS: 'p { color: red }',
    });
    expect(sanitize).toHaveBeenCalledWith(
      'p { color: red }',
      '.ddoc-print-host .ProseMirror.ProseMirror',
    );
    expect(printStyle()).toContain('.scoped-marker { color: red }');
  });

  it('adds nothing without customCSS', () => {
    mountContentPrintHost('<p>x</p>', { pageSetup: pages });
    expect(sanitize).not.toHaveBeenCalled();
    expect(printStyle()).not.toContain('.scoped-marker');
  });

  it('ignores customCSS outside Pages mode', () => {
    mountContentPrintHost('<p>x</p>', { customCSS: 'p { color: red }' });
    expect(sanitize).not.toHaveBeenCalled();
  });
});
