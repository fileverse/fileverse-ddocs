import { vi } from 'vitest';

/**
 * Test helper: the layout APIs Pagination reads, which jsdom lacks.
 * Call in beforeEach; vi.unstubAllGlobals() in afterEach.
 */
export function stubLayout(): void {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}
