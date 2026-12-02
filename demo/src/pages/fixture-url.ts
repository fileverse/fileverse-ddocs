import type { DocumentStyling } from '../../../package/types';

// The page setup a ?pagesFixture= URL asks for.
export const fixtureStyling = (
  params: URLSearchParams,
): Pick<DocumentStyling, 'pageSetup' | 'orientation'> => ({
  pageSetup: {
    mode: params.get('mode') === 'pageless' ? 'pageless' : 'pages',
    paper: params.get('paper') === 'letter' ? 'letter' : 'a4',
  },
  orientation:
    params.get('orientation') === 'landscape' ? 'landscape' : 'portrait',
});
