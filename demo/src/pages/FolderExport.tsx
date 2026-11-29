import { useEffect, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import { generateJSON } from '@tiptap/core';
import { toUint8Array } from 'js-base64';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import * as Y from 'yjs';
import { buildPrintDocument } from '../../../package/export-stage/print-document';
import { buildHeadlessStageExtensions } from '../../../package/export-stage/stage-extensions';
import {
  recordVisibleChanges,
  type VisibleChangeReport,
} from '../../../package/export-stage/visible-change';
import { createHeadlessEditorRuntime } from '../../../package/hooks/use-headless-editor';
import { registerFonts } from '../../../package/utils/font-loader';
import { mountContentPrintHost } from '../../../package/utils/handle-print';
import { demoFonts } from '../demo-fonts';
import { PAGES_FIXTURES } from '../fixtures/pages';
import { fixtureStyling } from './fixture-url';

// What a stage with no editor mounted may add and remove (docs/PDF_EXPORT.md
// §10): Tiptap's base style in head and the one-time container-query probe.
type FolderVisibleReport = VisibleChangeReport & { allowed: string[] };

export type FolderExportApi = {
  ready: boolean;
  mountPrint: (debugMarkers: boolean) => Promise<void>;
  unmountPrint: () => void;
  visible: () => FolderVisibleReport | null;
};

declare global {
  interface Window {
    __ddocFolder?: FolderExportApi;
  }
}

const isAllowedNode = (parent: Node, node: Node) =>
  node instanceof Element &&
  ((parent === document.head && node.matches('style[data-tiptap-style]')) ||
    (parent === document.body && node.matches('[data-ddoc-cq-probe]')));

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

// The folder view's PDF export (use-export-headless-editor-content.tsx) for
// a Pages fixture: the doc goes through Yjs and prints from a stage.
export function FolderExport() {
  const [status, setStatus] = useState('Converting');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fixture = PAGES_FIXTURES.find(
      (f) => f.id === params.get('folderExport'),
    );
    if (!fixture) {
      setStatus(`No fixture ${params.get('folderExport')}`);
      return;
    }
    const schemaVersion = params.get('v1') === '1' ? 1 : 2;
    const { pageSetup, orientation } = fixtureStyling(params);
    const customCSS = params.get('customCSS') ?? undefined;
    registerFonts(demoFonts);

    const encoded = createHeadlessEditorRuntime()
      .getYjsConvertor({ schemaVersion })
      .convertJSONContentToYjsEncodedString(
        generateJSON(
          fixture.html,
          buildHeadlessStageExtensions({ schemaVersion }),
        ),
      );
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, toUint8Array(encoded));
    const content = yXmlFragmentToProsemirrorJSON(
      ydoc.getXmlFragment('default'),
    ) as JSONContent;

    let cleanup: (() => void) | null = null;
    let report: FolderVisibleReport | null = null;
    const api: FolderExportApi = {
      ready: false,
      mountPrint: async (debugMarkers) => {
        cleanup?.();
        cleanup = null;
        const stopAllowed = watchAllowed();
        const recorder = recordVisibleChanges();
        let built;
        try {
          built = await buildPrintDocument({
            parts: [{ kind: 'stage', content }],
            stage: {
              extensions: buildHeadlessStageExtensions({ schemaVersion }),
              schemaVersion,
              documentStyling: { pageSetup, orientation },
              customCSS,
            },
            debugMarkers,
          });
        } finally {
          const raw = recorder.stop();
          report = withoutAllowed(raw, stopAllowed());
        }
        cleanup = mountContentPrintHost(built.html, built.options).cleanup;
      },
      unmountPrint: () => {
        cleanup?.();
        cleanup = null;
      },
      visible: () => report,
    };
    window.__ddocFolder = api;
    api.ready = true;
    setStatus(`Fixture ${fixture.id} ready`);
    return () => {
      cleanup?.();
      ydoc.destroy();
      delete window.__ddocFolder;
    };
  }, []);

  return <p className="p-4 text-sm">Folder export: {status}</p>;
}
