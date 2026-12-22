import type JSZip from 'jszip';
import {
  removeDisabledDocxTableHeaders,
  restoreDocxBlocks,
} from './docx-blocks';
import {
  preserveDocxMathInDocument,
  restoreDocxHeadingLinks,
  restoreDocxMath,
} from './docx-content-fidelity';
import { prepareDocxLayoutInDocument } from './docx-layout-fidelity';
import { readDocxRunningText } from './docx-running-text';

/** Prepare only an in-memory copy before Mammoth reads it. */
export async function prepareDocxFidelity(archive: JSZip, document: Document) {
  const headersChanged = removeDisabledDocxTableHeaders(document);
  const formulas = new Map<string, { latex: string; fallback: string }>();
  const key = crypto.randomUUID();
  const mathChanged = preserveDocxMathInDocument(document, (latex, fallback) => {
    const marker = `\uE000docxmath${key}:${formulas.size}\uE001`;
    formulas.set(marker, { latex, fallback });
    return marker;
  });
  const layout = prepareDocxLayoutInDocument(document);
  const ns = document.documentElement.namespaceURI;
  const hasWordElement = (name: string) =>
    document.getElementsByTagNameNS(ns, name).length > 0;
  const runningText = hasWordElement('headerReference') || hasWordElement('footerReference')
    ? await readDocxRunningText(archive, document)
    : '';
  const trackedChanges = hasWordElement('ins') || hasWordElement('del');
  return {
    trackedChanges,
    layoutLimited: layout.limited,
    changed: headersChanged || mathChanged || layout.changed,
    restoreHtml(html: string) {
      return (
        restoreDocxMath(
          restoreDocxHeadingLinks(restoreDocxBlocks(layout.restoreHtml(html))),
          formulas,
        ) +
        runningText
      );
    },
  };
}
