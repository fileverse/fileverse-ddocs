import type { AnyExtension } from '@tiptap/core';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { Pagination } from '../extensions/pagination';
import { makeEditor } from '../utils/make-editor';
import { mountExportStage } from './export-stage';
import { STAGE_HOST_ATTR } from './stage-host';
import { stubLayout } from './test-layout';
import { recordVisibleChanges } from './visible-change';

const exts = (): AnyExtension[] => [
  ...getHeadlessExtensions().filter(
    (e) => !e.name.toLowerCase().startsWith('collaboration'),
  ),
  Pagination,
];

describe('recordVisibleChanges', () => {
  beforeEach(stubLayout);

  afterEach(() => {
    vi.unstubAllGlobals();
    document
      .querySelectorAll(`[${STAGE_HOST_ATTR}]`)
      .forEach((host) => host.remove());
  });

  it('is clean across a stage mount and teardown, with focus and selection kept', async () => {
    const live = makeEditor('<p>Live text</p>');
    try {
      document.body.appendChild(live.view.dom);
      live.commands.focus();
      live.commands.setTextSelection({ from: 2, to: 5 });
      // Tiptap applies focus() on the next frame; settle it before recording.
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const recorder = recordVisibleChanges();
      const stage = await mountExportStage({
        extensions: exts(),
        content: live.getJSON(),
        schemaVersion: 1,
      });
      stage.destroy();
      await new Promise((r) => setTimeout(r, 0));
      expect(recorder.stop()).toEqual({
        ok: true,
        mutations: [],
        layoutShifts: 0,
        scrollMoved: false,
        selectionMoved: false,
        focusMoved: false,
      });
      expect(live.state.selection.from).toBe(2);
    } finally {
      live.destroy();
    }
  });

  it('reports a mutation outside the host', async () => {
    const recorder = recordVisibleChanges();
    document.body.classList.add('dark');
    await new Promise((r) => setTimeout(r, 0));
    const report = recorder.stop();
    document.body.classList.remove('dark');
    expect(report.ok).toBe(false);
    expect(report.mutations[0]).toContain('attributes');
  });

  it('reports a moved focus', () => {
    const input = document.body.appendChild(document.createElement('input'));
    try {
      const recorder = recordVisibleChanges();
      input.focus();
      expect(recorder.stop().focusMoved).toBe(true);
    } finally {
      input.remove();
    }
  });
});
