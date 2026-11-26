import { resolveStagePageSetup } from './stage-page-setup';

describe('resolveStagePageSetup', () => {
  it('keeps a Pages doc on its own paper and orientation', () => {
    expect(
      resolveStagePageSetup({
        pageSetup: { mode: 'pages', paper: 'letter' },
        orientation: 'landscape',
      }),
    ).toEqual({
      pageSetup: { mode: 'pages', paper: 'letter' },
      orientation: 'landscape',
    });
  });

  it('lays a Pageless doc out as Pages on A4, whatever paper it stores', () => {
    expect(
      resolveStagePageSetup({
        pageSetup: { mode: 'pageless', paper: 'letter' },
      }),
    ).toEqual({
      pageSetup: { mode: 'pages', paper: 'a4' },
      orientation: 'portrait',
    });
  });

  it('treats missing styling as Pageless', () => {
    expect(resolveStagePageSetup()).toEqual({
      pageSetup: { mode: 'pages', paper: 'a4' },
      orientation: 'portrait',
    });
  });
});
