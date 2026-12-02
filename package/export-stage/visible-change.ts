import { EXPORT_PROGRESS_ATTR } from './progress';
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
const HOST_SELECTOR = `[${STAGE_HOST_ATTR}], [${EXPORT_PROGRESS_ATTR}], .ddoc-print-host`;
const LISTEN = { capture: true, passive: true } as const;

const asElement = (node: Node): Element | null =>
  node instanceof Element ? node : node.parentElement;

const describeElement = (element: Element | null) => {
  const tag = element?.tagName.toLowerCase() ?? '#unknown';
  const firstClass = element?.classList[0];
  return firstClass ? `${tag}.${firstClass}` : tag;
};

const describeNode = (node: Node) =>
  node instanceof Element ? describeElement(node) : node.nodeName;

const describeRecord = (record: MutationRecord) => {
  const target = describeElement(asElement(record.target));
  const line = [record.type, target, record.attributeName]
    .filter(Boolean)
    .join(' ');
  const [added] = record.addedNodes;
  const [removed] = record.removedNodes;
  if (added) return `${line} +${describeNode(added)}`;
  if (removed) return `${line} -${describeNode(removed)}`;
  return line;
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
  let scrollEvents = 0;
  let focusEvents = 0;
  let selectionEvents = 0;

  // Only elements that were hosts at the start, or arrived on body already
  // marked, count: marking a live element later must not silence the recorder.
  const hosts = new WeakSet<Element>();
  document.querySelectorAll(HOST_SELECTOR).forEach((el) => hosts.add(el));

  const insideHost = (node: Node | null) => {
    for (let el = node && asElement(node); el; el = el.parentElement) {
      if (hosts.has(el)) return true;
    }
    return false;
  };

  const isIgnored = (record: MutationRecord) => {
    if (insideHost(record.target)) return true;
    // A subtree detached from the page (the stage's, once React unmounts it)
    // cannot be seen; its removal from a connected parent is recorded itself.
    if (!record.target.isConnected) return true;
    if (record.type !== 'childList' || record.target !== document.body) {
      return false;
    }
    const nodes = [...record.addedNodes, ...record.removedNodes];
    return (
      nodes.length > 0 &&
      nodes.every((n) => n instanceof Element && hosts.has(n))
    );
  };

  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.target === document.body) {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element && node.matches(HOST_SELECTOR)) {
            hosts.add(node);
          }
        });
      }
      if (mutations.length >= MAX_MUTATIONS) continue;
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
  let lastSelection = startSelection;

  const outsideHost = (event: Event) =>
    !(event.target instanceof Node && insideHost(event.target));
  const onScroll = (event: Event) => {
    if (outsideHost(event)) scrollEvents++;
  };
  const onFocus = (event: Event) => {
    if (outsideHost(event)) focusEvents++;
  };
  const onSelectionChange = () => {
    const now = selectionOf();
    const moved = !sameValues(lastSelection, now);
    lastSelection = now;
    const s = window.getSelection();
    if (
      moved &&
      !insideHost(s?.anchorNode ?? null) &&
      !insideHost(s?.focusNode ?? null)
    ) {
      selectionEvents++;
    }
  };
  document.addEventListener('scroll', onScroll, LISTEN);
  document.addEventListener('focusin', onFocus, LISTEN);
  document.addEventListener('focusout', onFocus, LISTEN);
  document.addEventListener('selectionchange', onSelectionChange, LISTEN);

  return {
    stop: () => {
      document.removeEventListener('scroll', onScroll, LISTEN);
      document.removeEventListener('focusin', onFocus, LISTEN);
      document.removeEventListener('focusout', onFocus, LISTEN);
      document.removeEventListener(
        'selectionchange',
        onSelectionChange,
        LISTEN,
      );
      collect(mutationObserver.takeRecords());
      mutationObserver.disconnect();
      if (shiftObserver) {
        layoutShifts += shiftObserver.takeRecords().length;
        shiftObserver.disconnect();
      }
      const scrollMoved =
        scrollEvents > 0 || !sameValues(startScroll, scrollOf(scroller));
      const selectionMoved =
        selectionEvents > 0 || !sameValues(startSelection, selectionOf());
      const focusMoved =
        focusEvents > 0 || document.activeElement !== startFocus;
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
