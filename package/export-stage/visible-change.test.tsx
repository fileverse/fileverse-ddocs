import type { AnyExtension } from '@tiptap/core';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { Pagination } from '../extensions/pagination';
import { makeEditor } from '../utils/make-editor';
import { mountExportStage } from './export-stage';
import { STAGE_HOST_ATTR } from './stage-host';
import { showExportProgress } from './progress';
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
    let recorder: ReturnType<typeof recordVisibleChanges> | undefined;
    try {
      document.body.appendChild(live.view.dom);
      live.commands.focus();
      live.commands.setTextSelection({ from: 2, to: 5 });
      // Tiptap applies focus() on the next frame; settle it before recording.
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      expect(document.activeElement).toBe(live.view.dom);
      expect(
        live.view.dom.contains(window.getSelection()?.anchorNode ?? null),
      ).toBe(true);
      recorder = recordVisibleChanges();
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
      recorder?.stop();
      live.destroy();
    }
  });

  it('counts the export progress element as a host', async () => {
    const recorder = recordVisibleChanges();
    const progress = showExportProgress('Preparing ...');
    await new Promise((r) => setTimeout(r, 0));
    progress.remove();
    await new Promise((r) => setTimeout(r, 0));
    expect(recorder.stop()).toEqual({
      ok: true,
      mutations: [],
      layoutShifts: 0,
      scrollMoved: false,
      selectionMoved: false,
      focusMoved: false,
    });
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

  it('does not go blind to a live element that is later marked as a host', async () => {
    const recorder = recordVisibleChanges();
    let extra: HTMLElement | undefined;
    try {
      document.body.classList.add('ddoc-print-host');
      extra = document.body.appendChild(document.createElement('div'));
      extra.setAttribute('data-x', '1');
      await new Promise((r) => setTimeout(r, 0));
      const report = recorder.stop();
      expect(report.ok).toBe(false);
      expect(report.mutations).toContain(
        'attributes body.ddoc-print-host class',
      );
      expect(report.mutations).toContain('childList body.ddoc-print-host +div');
      expect(report.mutations).toContain('attributes div data-x');
    } finally {
      recorder.stop();
      extra?.remove();
      document.body.classList.remove('ddoc-print-host');
    }
  });

  it('reports a change to an element that is removed in the same tick', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    const recorder = recordVisibleChanges();
    try {
      el.setAttribute('data-x', '1');
      el.remove();
      await new Promise((r) => setTimeout(r, 0));
      const report = recorder.stop();
      expect(report.ok).toBe(false);
      expect(report.mutations).toContain('childList body -div');
    } finally {
      recorder.stop();
      el.remove();
    }
  });

  it('names the first added, or else removed, node of a childList change', async () => {
    const recorder = recordVisibleChanges();
    const section = document.createElement('section');
    section.className = 'hidden';
    const text = document.createTextNode('x');
    try {
      document.body.append(section);
      document.body.append(text);
      section.remove();
      await new Promise((r) => setTimeout(r, 0));
      expect(recorder.stop().mutations).toEqual([
        'childList body +section.hidden',
        'childList body +#text',
        'childList body -section.hidden',
      ]);
    } finally {
      recorder.stop();
      section.remove();
      text.remove();
    }
  });

  it('reports focus that moves away and back', () => {
    const start = document.body.appendChild(document.createElement('button'));
    const input = document.body.appendChild(document.createElement('input'));
    start.focus();
    const recorder = recordVisibleChanges();
    try {
      input.focus();
      start.focus();
      const report = recorder.stop();
      expect(document.activeElement).toBe(start);
      expect(report.focusMoved).toBe(true);
      expect(report.ok).toBe(false);
    } finally {
      recorder.stop();
      start.remove();
      input.remove();
    }
  });

  it('reports a scroll that moves away and back', () => {
    const scroller = document.body.appendChild(document.createElement('div'));
    const recorder = recordVisibleChanges({ scroller });
    try {
      scroller.scrollTop = 50;
      scroller.dispatchEvent(new Event('scroll'));
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll'));
      const report = recorder.stop();
      expect(scroller.scrollTop).toBe(0);
      expect(report.scrollMoved).toBe(true);
      expect(report.ok).toBe(false);
    } finally {
      recorder.stop();
      scroller.remove();
    }
  });

  it('reports a selection that moves away and back', () => {
    const a = document.body.appendChild(document.createElement('p'));
    const b = document.body.appendChild(document.createElement('p'));
    a.textContent = 'first';
    b.textContent = 'second';
    const selection = window.getSelection()!;
    selection.setBaseAndExtent(a.firstChild!, 0, a.firstChild!, 2);
    const recorder = recordVisibleChanges();
    try {
      selection.setBaseAndExtent(b.firstChild!, 0, b.firstChild!, 2);
      document.dispatchEvent(new Event('selectionchange'));
      selection.setBaseAndExtent(a.firstChild!, 0, a.firstChild!, 2);
      document.dispatchEvent(new Event('selectionchange'));
      const report = recorder.stop();
      expect(selection.anchorNode).toBe(a.firstChild);
      expect(report.selectionMoved).toBe(true);
      expect(report.ok).toBe(false);
    } finally {
      recorder.stop();
      selection.removeAllRanges();
      a.remove();
      b.remove();
    }
  });

  it('ignores a selectionchange that changes nothing', () => {
    const a = document.body.appendChild(document.createElement('p'));
    a.textContent = 'first';
    const selection = window.getSelection()!;
    selection.setBaseAndExtent(a.firstChild!, 0, a.firstChild!, 2);
    const recorder = recordVisibleChanges();
    try {
      document.dispatchEvent(new Event('selectionchange'));
      expect(recorder.stop().selectionMoved).toBe(false);
    } finally {
      recorder.stop();
      selection.removeAllRanges();
      a.remove();
    }
  });
});
