import type { JSONContent } from '@tiptap/core';
import { mountExportStage } from '../../export-stage/export-stage';
import { buildHeadlessStageExtensions } from '../../export-stage/stage-extensions';
import { STAGE_HOST_ATTR } from '../../export-stage/stage-host-attr';
import { stubLayout } from '../../export-stage/test-layout';

const tweetDoc = (schemaVersion: 1 | 2, ids: string[]): JSONContent => ({
  type: 'doc',
  content: ids.map((tweetId) => {
    const tweet: JSONContent = { type: 'embeddedTweet', attrs: { tweetId } };
    return schemaVersion === 1 ? { type: 'dBlock', content: [tweet] } : tweet;
  }),
});

// The tweet index walks through v1's dBlock wrappers, so both schemas.
describe.each([1, 2] as const)('a tweet in an export stage (v%i)', (v) => {
  const fetchCard = vi.fn(async () => {
    throw new Error('offline');
  });

  beforeEach(() => {
    stubLayout();
    fetchCard.mockClear();
    vi.stubGlobal('fetch', fetchCard);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  // The stage fetched each card: a print waited on the tweet API, and broke
  // its pages differently when the API was down.
  it('shows each tweet as its link, in the height given for it, without fetching the card', async () => {
    const stage = await mountExportStage({
      extensions: buildHeadlessStageExtensions({ schemaVersion: v }),
      schemaVersion: v,
      content: tweetDoc(v, ['20', '21']),
      tweetHeights: [279],
    });
    const boxes = [
      ...stage.host.querySelectorAll<HTMLElement>('[data-page-atom]'),
    ];
    expect(boxes.map((box) => box.textContent)).toEqual([
      'https://twitter.com/i/status/20',
      'https://twitter.com/i/status/21',
    ]);
    expect(boxes.map((box) => box.style.height)).toEqual(['279px', '']);
    expect(fetchCard).not.toHaveBeenCalled();
    stage.destroy();
  });
});
