import {
  getPagesBaseWidth,
  PageGrid,
} from '../extensions/pagination/page-grid';
import { canUseEditorContainerQueries } from '../utils/container-query-support';
import { STAGE_HOST_ATTR } from './stage-host-attr';
import type { StagePageSetup } from './stage-page-setup';

export { STAGE_HOST_ATTR };
export const STAGE_WIDTH = 1280;

export type StageHost = {
  host: HTMLDivElement;
  mountPoint: HTMLDivElement;
  remove: () => void;
};

export function createStageHost({
  pageSetup,
  orientation,
  width = STAGE_WIDTH,
  fontFamily,
}: StagePageSetup & { width?: number; fontFamily?: string }): StageHost {
  const host = document.createElement('div');
  host.setAttribute(STAGE_HOST_ATTR, '');
  host.setAttribute('aria-hidden', 'true');
  host.setAttribute('inert', '');
  // Zero-size and clipped, so the wide subtree adds no scroll area on any window.
  host.style.cssText =
    'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';

  const root = document.createElement('div');
  root.className = canUseEditorContainerQueries()
    ? 'ddoc-editor-root ddoc-editor-cq'
    : 'ddoc-editor-root';
  root.setAttribute('data-page-mode', 'pages');
  root.style.width = `${width}px`;
  root.style.setProperty(
    '--ddoc-page-text-h',
    `${new PageGrid(pageSetup.paper, orientation).textHeight}px`,
  );

  const mountPoint = document.createElement('div');
  mountPoint.style.width = `${getPagesBaseWidth(pageSetup, orientation)}px`;
  if (fontFamily) mountPoint.style.fontFamily = fontFamily;

  root.appendChild(mountPoint);
  host.appendChild(root);
  document.body.appendChild(host);

  return { host, mountPoint, remove: () => host.remove() };
}
