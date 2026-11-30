import { useEffect, useRef, useState } from 'react';
import { generateJSON } from '@tiptap/core';
import { buildHeadlessStageExtensions } from '../../../package/export-stage/stage-extensions';
import {
  recordVisibleChanges,
  type VisibleChangeReport,
} from '../../../package/export-stage/visible-change';
import { createHeadlessEditorRuntime } from '../../../package/hooks/use-headless-editor';
import { useExportHeadlessEditorContent } from '../../../package/hooks/use-export-headless-editor-content';
import { demoFonts } from '../demo-fonts';
import { PAGES_FIXTURES } from '../fixtures/pages';
import { fixtureStyling } from './fixture-url';

// What a stage with no editor mounted may add and remove (docs/PDF_EXPORT.md
// §10): Tiptap's base style in head and the one-time container-query probe;
// and the print host's own styles, when every rule is scoped to it or to print.
type FolderVisibleReport = VisibleChangeReport & { allowed: string[] };

export type FolderExportApi = {
  ready: boolean;
  // Runs the hook's PDF export; window.print is a no-op, so the print host
  // stays mounted until unmountPrint.
  mountPrint: (tab: 'current' | 'all') => Promise<void>;
  unmountPrint: () => void;
  visible: () => FolderVisibleReport | null;
};

declare global {
  interface Window {
    __ddocFolder?: FolderExportApi;
  }
}

const PRINT_SCOPE = '.ddoc-print-host';

// A selector list split at its top-level commas, not those inside :is().
const selectorsOf = (list: string) => {
  const out = [''];
  let depth = 0;
  for (const char of list) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) out.push('');
    else out[out.length - 1] += char;
  }
  return out;
};

const scopedToPrint = (rules: CSSRuleList): boolean =>
  [...rules].every((rule) => {
    if (rule instanceof CSSMediaRule) {
      return rule.media.mediaText === 'print' || scopedToPrint(rule.cssRules);
    }
    // A page rule styles paper only; a font face declares, it selects nothing.
    if (rule instanceof CSSPageRule || rule instanceof CSSFontFaceRule) {
      return true;
    }
    if (rule instanceof CSSStyleRule) {
      return selectorsOf(rule.selectorText).every((selector) =>
        selector.trim().startsWith(PRINT_SCOPE),
      );
    }
    return false;
  });

const isAllowedNode = (parent: Node, node: Node) => {
  if (!(node instanceof Element)) return false;
  if (parent === document.body) return node.matches('[data-ddoc-cq-probe]');
  if (parent !== document.head) return false;
  if (node.matches('style[data-tiptap-style], style[data-ddoc-print="base"]')) {
    return true;
  }
  // A removed sheet can no longer be read; its addition was checked.
  if (!node.isConnected) return node.matches('style[data-ddoc-print]');
  return (
    node.matches('style[data-ddoc-print]') &&
    !!(node as HTMLStyleElement).sheet &&
    scopedToPrint((node as HTMLStyleElement).sheet!.cssRules)
  );
};

// The recorder's line for a childList record (visible-change.ts describeRecord).
const lineFor = (record: MutationRecord) => {
  const parent = record.target === document.head ? 'head' : 'body';
  const [added] = record.addedNodes;
  const node = (added ?? record.removedNodes[0]) as Element;
  return `childList ${parent} ${added ? '+' : '-'}${node.tagName.toLowerCase()}`;
};

function watchAllowed() {
  const lines: string[] = [];
  const observer = new MutationObserver((records) => {
    records.forEach((record) => {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (nodes.length && nodes.every((n) => isAllowedNode(record.target, n))) {
        lines.push(lineFor(record));
      }
    });
  });
  observer.observe(document.head, { childList: true });
  observer.observe(document.body, { childList: true });
  return () => {
    observer.disconnect();
    return lines;
  };
}

const withoutAllowed = (
  report: VisibleChangeReport,
  allowed: string[],
): FolderVisibleReport => {
  const pending = [...allowed];
  const mutations = report.mutations.filter((line) => {
    const i = pending.indexOf(line);
    if (i < 0) return true;
    pending.splice(i, 1);
    return false;
  });
  return {
    ...report,
    mutations,
    allowed,
    ok:
      mutations.length === 0 &&
      report.layoutShifts === 0 &&
      !report.scrollMoved &&
      !report.selectionMoved &&
      !report.focusMoved,
  };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The folder view's PDF export for a Pages fixture: the doc goes through
// Yjs and prints through the headless hook (use-export-headless-editor-content).
// ?allTabs=<id> adds a second tab holding that fixture.
export function FolderExport() {
  const [status, setStatus] = useState('Converting');
  const exportErrors = useRef<unknown[]>([]);
  const hook = useExportHeadlessEditorContent({
    onExportError: (error) => exportErrors.current.push(error),
  });
  const hookRef = useRef(hook);
  hookRef.current = hook;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const find = (id: string | null) => PAGES_FIXTURES.find((f) => f.id === id);
    const fixture = find(params.get('folderExport'));
    const second = params.has('allTabs') ? find(params.get('allTabs')) : null;
    if (!fixture || second === undefined) {
      setStatus(`No fixture ${params.get('folderExport')}`);
      return;
    }
    const schemaVersion = params.get('v1') === '1' ? 1 : 2;
    const { pageSetup, orientation } = fixtureStyling(params);
    const customCSS = params.get('customCSS') ?? undefined;
    const fontFamily = params.get('fontFamily') ?? undefined;
    const json = (html: string) =>
      generateJSON(html, buildHeadlessStageExtensions({ schemaVersion }));

    const convertor = createHeadlessEditorRuntime().getYjsConvertor({
      schemaVersion,
    });
    const content = second
      ? convertor.convertTabbedJSONContentToYjsEncodedString({
          type: 'tabbed-doc',
          title: 'Folder export',
          tabs: [fixture, second].map((f) => ({
            name: `Fixture ${f.id}`,
            emoji: null,
            content: json(f.html),
          })),
        })
      : convertor.convertJSONContentToYjsEncodedString(json(fixture.html));
    convertor.cleanup();

    const realPrint = window.print;
    let cleanup: (() => void) | null = null;
    let report: FolderVisibleReport | null = null;
    const api: FolderExportApi = {
      ready: false,
      mountPrint: async (tab) => {
        cleanup?.();
        cleanup = null;
        exportErrors.current = [];
        const stopAllowed = watchAllowed();
        const recorder = recordVisibleChanges();
        let stopped = false;
        const stop = () => {
          if (stopped) return;
          stopped = true;
          report = withoutAllowed(recorder.stop(), stopAllowed());
        };
        try {
          const printed = new Promise<void>((resolve) => {
            window.print = () => {
              stop();
              resolve();
            };
          });
          hookRef.current.exportContent({
            content,
            fileName: 'Folder export',
            pageSetup,
            orientation,
            customCSS,
            fontFamily,
            fonts: demoFonts,
          });
          for (let i = 0; !hookRef.current.exportModalProps.open; i += 1) {
            if (i > 100) throw new Error('the export modal never opened');
            await sleep(50);
          }
          const { onExport } = hookRef.current.exportModalProps;
          if (!onExport) throw new Error('the export modal has no onExport');
          await onExport({ format: 'pdf', tab });
          const deadline = Date.now() + 60000;
          let done = false;
          void printed.then(() => (done = true));
          while (!done) {
            if (exportErrors.current.length) throw exportErrors.current[0];
            if (Date.now() > deadline) throw new Error('the export never printed');
            await sleep(50);
          }
          // handleContentPrint removes its host on afterprint.
          cleanup = () => window.dispatchEvent(new Event('afterprint'));
        } finally {
          stop();
        }
      },
      unmountPrint: () => {
        cleanup?.();
        cleanup = null;
      },
      visible: () => report,
    };
    window.__ddocFolder = api;
    api.ready = true;
    setStatus(`Fixture ${fixture.id}${second ? ` + ${second.id}` : ''} ready`);
    return () => {
      cleanup?.();
      window.print = realPrint;
      delete window.__ddocFolder;
    };
  }, []);

  return <p className="p-4 text-sm">Folder export: {status}</p>;
}
