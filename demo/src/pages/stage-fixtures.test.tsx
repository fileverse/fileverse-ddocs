import type { AnyExtension } from '@tiptap/core';
import { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { getHeadlessExtensions } from '../../../package/hooks/use-headless-editor';
import { Pagination } from '../../../package/extensions/pagination';
import {
  mountExportStage,
  type ExportStage,
} from '../../../package/export-stage/export-stage';
import { STAGE_HOST_ATTR } from '../../../package/export-stage/stage-host';
import { ExportStageError } from '../../../package/export-stage/stage-ready';
import { stubLayout } from '../../../package/export-stage/test-layout';
import {
  recordVisibleChanges,
  type VisibleChangeReport,
} from '../../../package/export-stage/visible-change';
import { canUseEditorContainerQueries } from '../../../package/utils/container-query-support';
import { PAGES_FIXTURES } from '../fixtures/pages';

const withoutCollaboration = (schemaVersion: 1 | 2): AnyExtension[] =>
  getHeadlessExtensions({ schemaVersion }).filter(
    (e) => !e.name.toLowerCase().startsWith('collaboration'),
  );

const toJSON = (html: string, schemaVersion: 1 | 2) => {
  const editor = new Editor({
    extensions: withoutCollaboration(schemaVersion),
    content: html,
  });
  const json = editor.getJSON();
  editor.destroy();
  return json;
};

const describeError = (error: unknown) => {
  if (!(error instanceof Error)) return String(error);
  const stage = error instanceof ExportStageError ? `${error.stage}: ` : '';
  const cause = (error as { cause?: unknown }).cause;
  const causeText =
    cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
  return `${stage}${error.message}; cause: ${causeText}`;
};

const CONTEXT_ERRORS = ['must be used within', 'The above error occurred'];

const rows = PAGES_FIXTURES.filter(
  (f) => !('perfOnly' in f && f.perfOnly),
).flatMap((fixture) =>
  ([1, 2] as const).map((schemaVersion) => ({
    id: fixture.id,
    title: fixture.title,
    html: fixture.html,
    schemaVersion,
  })),
);

describe('the stage mounts every Pages fixture', () => {
  let stage: ExportStage | undefined;
  let errors: ReturnType<typeof vi.spyOn>;
  let imagesComplete: ReturnType<typeof vi.spyOn>;
  let live: Editor;
  // React reports a caught render error as a window error event too.
  const onWindowError = (event: ErrorEvent) => event.preventDefault();

  // What the product has already done before any stage mounts: a live editor
  // holds Tiptap's <style>, and the container-query probe has run.
  beforeEach(async () => {
    live = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [StarterKit],
    });
    canUseEditorContainerQueries();
    await new Promise((resolve) => setTimeout(resolve, 0));
    stubLayout();
    // jsdom never loads an image, so the stage would wait out its timeout.
    imagesComplete = vi
      .spyOn(HTMLImageElement.prototype, 'complete', 'get')
      .mockReturnValue(true);
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.addEventListener('error', onWindowError);
  });

  afterEach(() => {
    stage?.destroy();
    stage = undefined;
    const liveElement = live.options.element as HTMLElement;
    live.destroy();
    liveElement.remove();
    window.removeEventListener('error', onWindowError);
    errors.mockRestore();
    imagesComplete.mockRestore();
    vi.unstubAllGlobals();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  it.each(rows)(
    'fixture $id ($title), schema v$schemaVersion',
    async ({ html, schemaVersion }) => {
      const content = toJSON(html, schemaVersion);
      const recorder = recordVisibleChanges();
      let result: unknown;
      let visible: VisibleChangeReport;
      try {
        result = await mountExportStage({
          extensions: [...withoutCollaboration(schemaVersion), Pagination],
          content,
          schemaVersion,
        }).catch((error: unknown) => error);
        if (!(result instanceof Error)) (result as ExportStage).destroy();
      } finally {
        visible = recorder.stop();
      }
      expect(result, describeError(result)).not.toBeInstanceOf(Error);
      stage = result as ExportStage;

      const logged = errors.mock.calls
        .flat()
        .map((arg) => (arg instanceof Error ? arg.message : String(arg)))
        .join('\n');
      for (const text of CONTEXT_ERRORS) {
        expect(logged, logged).not.toContain(text);
      }
      expect(stage.placement.pageStarts.length).toBeGreaterThanOrEqual(1);
      expect(visible, JSON.stringify(visible)).toMatchObject({
        ok: true,
        mutations: [],
      });
    },
    30_000,
  );
});
