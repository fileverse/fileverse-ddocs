import type JSZip from 'jszip';
import {
  removeDisabledDocxTableHeaders,
  restoreDocxBlocks,
} from './docx-blocks';
import {
  preserveDocxMath,
  restoreDocxHeadingLinks,
} from './docx-content-fidelity';
import { prepareDocxLayout } from './docx-layout-fidelity';
import { readDocxRunningText } from './docx-running-text';

/** Prepare only an in-memory copy before Mammoth reads it. */
export async function prepareDocxFidelity(archive: JSZip) {
  const headersChanged = await removeDisabledDocxTableHeaders(archive);
  const original = await archive.file('word/document.xml')?.async('string');
  const math = original && preserveDocxMath(original);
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
        restoreDocxHeadingLinks(restoreDocxBlocks(layout.restoreHtml(html))) +
        runningText
      );
    },
  };
}
