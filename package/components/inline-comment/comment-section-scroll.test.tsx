import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommentSection } from './comment-section';

const { state, refs } = vi.hoisted(() => ({
  state: { isConnected: true, username: 'Owner', openReplyId: null },
  refs: {
    commentsSectionRef: { current: null },
    replySectionRef: { current: null },
  },
}));

vi.mock('../../stores/comment-store', () => ({
  useCommentStore: (selector: (store: typeof state) => unknown) =>
    selector(state),
}));
vi.mock('../../stores/comment-store-provider', () => ({
  useCommentRefs: () => refs,
}));
vi.mock('../../utils/responsive', () => ({
  useResponsive: () => ({ isBelow1280px: false }),
}));
vi.mock('./use-is-selected-content-deleted', () => ({
  useIsSelectedContentDeleted: () => false,
}));
vi.mock('./comment-card', () => ({ CommentCard: () => null }));
vi.mock('./comment-reply-input', () => ({ CommentReplyInput: () => null }));
vi.mock('./comment-input-field', () => ({ CommentInputField: () => null }));

const original = {
  scrollTo: Element.prototype.scrollTo,
  scrollIntoView: Element.prototype.scrollIntoView,
};

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom has no layout: the list is 400px tall at y=200, the item 100px at y=900.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return this.hasAttribute('data-comment-id')
        ? new DOMRect(0, 900, 300, 100)
        : new DOMRect(0, 200, 300, 400);
    },
  );
  Element.prototype.scrollTo = function (this: Element, options?: unknown) {
    this.scrollTop = (options as ScrollToOptions).top ?? 0;
  } as typeof Element.prototype.scrollTo;
  // The native call scrolls every scrollable ancestor, page included.
  Element.prototype.scrollIntoView = function (this: Element) {
    for (let el = this.parentElement; el; el = el.parentElement) {
      el.scrollTop = 50;
    }
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.assign(Element.prototype, original);
  document.documentElement.scrollTop = 0;
});

it('centres the active comment in the list without scrolling the page', () => {
  const comments = [{ id: 'c1', content: 'hi', createdAt: new Date(0) }];
  const section = (activeCommentId: string | null) => (
    <div data-testid="canvas">
      <CommentSection
        {...({
          activeCommentId,
          comments,
          showNewCommentInput: false,
        } as unknown as Parameters<typeof CommentSection>[0])}
      />
    </div>
  );
  const { rerender, getByTestId } = render(section(null));
  rerender(section('c1'));
  vi.runAllTimers();

  const list = getByTestId('comment-section').firstElementChild;
  expect(list?.scrollTop).toBe(550);
  expect(getByTestId('canvas').scrollTop).toBe(0);
  expect(document.documentElement.scrollTop).toBe(0);
});
