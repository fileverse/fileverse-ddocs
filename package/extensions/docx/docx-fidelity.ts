import type JSZip from 'jszip';
import {
  removeDisabledDocxTableHeaders,
  restoreDocxBlocks,
} from './docx-blocks';
import {
  preserveDocxMath,
  restoreDocxHeadingLinks,
  restoreDocxMath,
} from './docx-content-fidelity';
import { prepareDocxLayout } from './docx-layout-fidelity';
import { readDocxRunningText } from './docx-running-text';

/** Prepare only an in-memory copy before Mammoth reads it. */
export async function prepareDocxFidelity(archive: JSZip) {
  const headersChanged = await removeDisabledDocxTableHeaders(archive);
  const original = await archive.file('word/document.xml')?.async('string');
  const formulas = new Map<string, { latex: string; fallback: string }>();
  const key = crypto.randomUUID();
  const math = original && preserveDocxMath(original, (latex, fallback) => {
    const marker = `\uE000docxmath${key}:${formulas.size}\uE001`;
    formulas.set(marker, { latex, fallback });
    return marker;
  });
  const mathChanged = math !== undefined && math !== original;
  if (mathChanged) archive.file('word/document.xml', math);
  const layout = await prepareDocxLayout(archive);
  const runningText = original?.match(/(?:header|footer)Reference\b/)
    ? await readDocxRunningText(archive)
    : '';
  const trackedChanges = /<w:(?:ins|del)(?=[\s>])/.test(original ?? '');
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
