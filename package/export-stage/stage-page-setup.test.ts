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

  // Switching a Letter doc to Pageless must not change its printout's paper.
  it('lays a Pageless doc out as Pages on the paper it stores', () => {
    expect(
      resolveStagePageSetup({
        pageSetup: { mode: 'pageless', paper: 'letter' },
      }),
    ).toEqual({
      pageSetup: { mode: 'pages', paper: 'letter' },
      orientation: 'portrait',
    });
  });

  it('uses A4 and keeps the orientation when a doc stores no paper', () => {
    expect(resolveStagePageSetup({ orientation: 'landscape' })).toEqual({
      pageSetup: { mode: 'pages', paper: 'a4' },
      orientation: 'landscape',
    });
  });
});
