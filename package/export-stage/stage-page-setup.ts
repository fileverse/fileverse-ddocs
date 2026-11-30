import type { DocumentStyling, PageSetup } from '../types';
import type { Orientation } from '../extensions/pagination/page-grid';

export type StagePageSetup = {
  pageSetup: PageSetup & { mode: 'pages' };
  orientation: Orientation;
};

export function resolveStagePageSetup(
  styling?: Pick<DocumentStyling, 'pageSetup' | 'orientation'>,
): StagePageSetup {
  // A Pageless doc prints on the paper it stores, as it would in Pages mode.
  return {
    pageSetup: { mode: 'pages', paper: styling?.pageSetup?.paper ?? 'a4' },
    orientation: styling?.orientation ?? 'portrait',
  };
}
