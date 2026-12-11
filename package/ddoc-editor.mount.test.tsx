import { createRef } from 'react';
import type { Editor } from '@tiptap/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import DdocEditor from './ddoc-editor';
import { canUseEditorContainerQueries } from './utils/container-query-support';
import { printAllTabsThroughLayout } from './export-stage/print-all-tabs';
import { useTabCount } from './hooks/use-tab-count';

vi.mock('./utils/container-query-support', () => ({
  canUseEditorContainerQueries: vi.fn(() => true),
}));
vi.mock('./export-stage/print-all-tabs', () => ({
  printAllTabsThroughLayout: vi.fn().mockResolvedValue('printed'),
}));

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.scrollBy = vi.fn();
  // The bubble menu's node selector nests a button in a button; React's
  // warning about it is not what this file tests.
  const error = console.error;
  vi.spyOn(console, 'error').mockImplementation((...args) => {
    if (!String(args[0]).includes('validateDOMNesting')) error(...args);
  });
});

const mount = async () => {
  const { container } = render(<DdocEditor />);
  // Let the editor's post-mount state updates settle.
  await act(async () => {});
  return container.querySelector<HTMLElement>('.ddoc-editor-root')!;
};

// The mounted tree, with no UI-state props (AGENTS.md, Layout contract).
describe('DdocEditor mounted structure', () => {
  it('lays out toolbar, canvas and tab-panel slot under the root', async () => {
    const root = await mount();
    const rows = Array.from(root.children);
    const canvas = root.querySelector('#editor-canvas')!;

    expect(rows.at(-3)).toBe(canvas);
    expect(rows.at(-2)?.classList.contains('ddoc-tab-panel-slot')).toBe(true);
    expect(rows.at(-1)?.classList.contains('ddoc-mobile-comment-slot')).toBe(
      true,
    );
    expect(rows.indexOf(root.querySelector('#toolbar')!)).toBeGreaterThan(-1);
    expect(rows.indexOf(root.querySelector('#toolbar')!)).toBeLessThan(
      rows.indexOf(canvas),
    );

    const scrollers = document.querySelectorAll(
      '[data-editor-scroll-container="true"]',
    );
    expect(Array.from(scrollers)).toEqual([canvas]);
    expect(
      canvas.firstElementChild?.classList.contains('ddoc-drawer-anchor'),
    ).toBe(true);
  });

  it('hides an in-flow navbar but leaves a portalled one to the host', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const renderNavbar = () => <span>nav</span>;

    for (const state of [{ isFocusMode: true }, { isNavbarVisible: false }]) {
      render(<DdocEditor {...state} renderNavbar={renderNavbar} />);
      await act(async () => {});
      expect(screen.getByText('nav').parentElement?.className).toContain(
        'ddoc-navbar-row--hidden',
      );
      cleanup();

      render(
        <DdocEditor
          {...state}
          renderNavbar={renderNavbar}
          navbarContainer={host}
        />,
      );
      await act(async () => {});
      expect(host.textContent).toBe('nav');
      cleanup();
    }
    host.remove();
  });

  it('renders the collapse chevron unless showNavbarToggle is false', async () => {
    const chevron = () => document.querySelector('.lucide-chevron-up');

    render(<DdocEditor />);
    await act(async () => {});
    expect(chevron()).not.toBeNull();
    cleanup();

    render(<DdocEditor showNavbarToggle={false} />);
    await act(async () => {});
    expect(chevron()).toBeNull();
  });

  it('hides the Split View toggle when isSplitView is fixed with no callback', async () => {
    const toggle = () => document.querySelector('#split-view-button');

    render(<DdocEditor />);
    await act(async () => {});
    expect(toggle()).not.toBeNull();
    cleanup();

    render(<DdocEditor isSplitView={false} />);
    await act(async () => {});
    expect(toggle()).toBeNull();
    cleanup();

    render(<DdocEditor isSplitView={false} onSplitViewChange={vi.fn()} />);
    await act(async () => {});
    expect(toggle()).not.toBeNull();
  });

  it('is a query container only when the safety check passes', async () => {
    expect((await mount()).classList.contains('ddoc-editor-cq')).toBe(true);
    cleanup();
    vi.mocked(canUseEditorContainerQueries).mockReturnValue(false);
    expect((await mount()).classList.contains('ddoc-editor-cq')).toBe(false);
  });

  it('reports the live tab count to a host hook and prints the tabs open at call time', async () => {
    const counts: number[] = [];
    const HostNavbar = ({ liveEditor }: { liveEditor: Editor | null }) => {
      counts.push(useTabCount(liveEditor));
      return <span>nav</span>;
    };
    const ref = createRef<{
      createTab: () => void;
      printAllTabs: () => Promise<void>;
    }>();
    render(
      <DdocEditor
        ref={ref}
        isDDocOwner
        renderNavbar={({ liveEditor }) => (
          <HostNavbar liveEditor={liveEditor} />
        )}
      />,
    );
    await act(async () => {});
    expect(counts.at(-1)).toBe(1);

    await act(async () => ref.current!.createTab());
    expect(counts.at(-1)).toBe(2);

    await act(async () => ref.current!.printAllTabs());
    const [, options] = vi.mocked(printAllTabsThroughLayout).mock.calls[0];
    expect(options.tabs).toHaveLength(2);
    expect(options.format).toBe('print');
    cleanup();
  });
});
