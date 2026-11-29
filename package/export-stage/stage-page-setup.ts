import type { DocumentStyling, PageSetup } from '../types';
import type { Orientation } from '../extensions/pagination/page-grid';

export type StagePageSetup = {
  pageSetup: PageSetup & { mode: 'pages' };
  orientation: Orientation;
};

export function resolveStagePageSetup(
  styling?: Pick<DocumentStyling, 'pageSetup' | 'orientation'>,
): StagePageSetup {
  if (styling?.pageSetup?.mode === 'pages') {
    return {
      pageSetup: { mode: 'pages', paper: styling.pageSetup.paper },
      orientation: styling.orientation ?? 'portrait',
    };
  }
  return {
    pageSetup: { mode: 'pages', paper: 'a4' },
    orientation: styling?.orientation ?? 'portrait',
  };
}
