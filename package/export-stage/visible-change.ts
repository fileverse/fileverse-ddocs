import { STAGE_HOST_ATTR } from './stage-host';

export type VisibleChangeReport = {
  ok: boolean;
  mutations: string[];
  layoutShifts: number;
  scrollMoved: boolean;
  selectionMoved: boolean;
  focusMoved: boolean;
};

const MAX_MUTATIONS = 20;
const HOST_SELECTOR = `[${STAGE_HOST_ATTR}], .ddoc-print-host`;

const asElement = (node: Node): Element | null =>
  node instanceof Element ? node : node.parentElement;

const insideHost = (node: Node) => !!asElement(node)?.closest(HOST_SELECTOR);

const isHost = (node: Node) =>
  node instanceof Element && node.matches(HOST_SELECTOR);

const isIgnored = (record: MutationRecord) => {
  if (insideHost(record.target)) return true;
  // A subtree detached from the page (the stage's, once React unmounts it)
  // cannot be seen; its removal from a connected parent is recorded itself.
  if (!record.target.isConnected) return true;
  if (record.type !== 'childList' || record.target !== document.body) {
    return false;
  }
  const nodes = [...record.addedNodes, ...record.removedNodes];
  return nodes.length > 0 && nodes.every(isHost);
};

const describeRecord = (record: MutationRecord) => {
  const element = asElement(record.target);
  const tag = element?.tagName.toLowerCase() ?? '#unknown';
  const firstClass = element?.classList[0];
  const target = firstClass ? `${tag}.${firstClass}` : tag;
  return [record.type, target, record.attributeName].filter(Boolean).join(' ');
};

const selectionOf = () => {
  const s = window.getSelection();
  return s && [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset];
};

const scrollOf = (scroller?: Element | null) => [
  scroller?.scrollTop,
  scroller?.scrollLeft,
  window.scrollX,
  window.scrollY,
];

const sameValues = (a: unknown[] | null, b: unknown[] | null) =>
  a === b || (!!a && !!b && a.every((value, i) => value === b[i]));

export function recordVisibleChanges(
  options: {
    scroller?: Element | null;
  } = {},
): { stop: () => VisibleChangeReport } {
  const { scroller } = options;
  const mutations: string[] = [];
  let layoutShifts = 0;

  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      if (mutations.length >= MAX_MUTATIONS) return;
      if (!isIgnored(record)) mutations.push(describeRecord(record));
    }
  };
  const mutationObserver = new MutationObserver(collect);
  mutationObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  let shiftObserver: PerformanceObserver | undefined;
  if (
    typeof PerformanceObserver !== 'undefined' &&
    PerformanceObserver.supportedEntryTypes?.includes('layout-shift')
  ) {
    shiftObserver = new PerformanceObserver((list) => {
      layoutShifts += list.getEntries().length;
    });
    shiftObserver.observe({ type: 'layout-shift' });
  }

  const startScroll = scrollOf(scroller);
  const startSelection = selectionOf();
  const startFocus = document.activeElement;

  return {
    stop: () => {
      collect(mutationObserver.takeRecords());
      mutationObserver.disconnect();
      if (shiftObserver) {
        layoutShifts += shiftObserver.takeRecords().length;
        shiftObserver.disconnect();
      }
      const scrollMoved = !sameValues(startScroll, scrollOf(scroller));
      const selectionMoved = !sameValues(startSelection, selectionOf());
      const focusMoved = document.activeElement !== startFocus;
      return {
        ok:
          mutations.length === 0 &&
          layoutShifts === 0 &&
          !scrollMoved &&
          !selectionMoved &&
          !focusMoved,
        mutations,
        layoutShifts,
        scrollMoved,
        selectionMoved,
        focusMoved,
      };
    },
  };
}
