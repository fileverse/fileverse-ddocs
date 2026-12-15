import { createRef } from "react";
import type { Editor } from "@tiptap/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import DdocEditor from "./ddoc-editor";
import { canUseEditorContainerQueries } from "./utils/container-query-support";
import { printAllTabsThroughLayout } from "./export-stage/print-all-tabs";
import { useTabCount } from "./hooks/use-tab-count";

vi.mock("./utils/container-query-support", () => ({
  canUseEditorContainerQueries: vi.fn(() => true),
}));
vi.mock("./export-stage/print-all-tabs", () => ({
  printAllTabsThroughLayout: vi.fn().mockResolvedValue("printed"),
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
  vi.spyOn(console, "error").mockImplementation((...args) => {
    if (!String(args[0]).includes("validateDOMNesting")) error(...args);
  });
});

const mount = async () => {
  const { container } = render(<DdocEditor />);
  // Let the editor's post-mount state updates settle.
  await act(async () => {});
  return container.querySelector<HTMLElement>(".ddoc-editor-root")!;
};

// The mounted tree, with no UI-state props (AGENTS.md, Layout contract).
describe("DdocEditor mounted structure", () => {
  it("lays out toolbar, canvas and tab-panel slot under the root", async () => {
    const root = await mount();
    const rows = Array.from(root.children);
    const canvas = root.querySelector("#editor-canvas")!;

    expect(rows.at(-3)).toBe(canvas);
    expect(rows.at(-2)?.classList.contains("ddoc-tab-panel-slot")).toBe(true);
    expect(rows.at(-1)?.classList.contains("ddoc-mobile-comment-slot")).toBe(
      true,
    );
    expect(rows.indexOf(root.querySelector("#toolbar")!)).toBeGreaterThan(-1);
    expect(rows.indexOf(root.querySelector("#toolbar")!)).toBeLessThan(
      rows.indexOf(canvas),
    );

    const scrollers = document.querySelectorAll(
      '[data-editor-scroll-container="true"]',
    );
    expect(Array.from(scrollers)).toEqual([canvas]);
    expect(
      canvas.firstElementChild?.classList.contains("ddoc-drawer-anchor"),
    ).toBe(true);
  });

  it("hides an in-flow navbar but leaves a portalled one to the host", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const renderNavbar = () => <span>nav</span>;

    for (const state of [{ isFocusMode: true }, { isNavbarVisible: false }]) {
      render(<DdocEditor {...state} renderNavbar={renderNavbar} />);
      await act(async () => {});
      expect(screen.getByText("nav").parentElement?.className).toContain(
        "ddoc-navbar-row--hidden",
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
      expect(host.textContent).toBe("nav");
      cleanup();
    }
    host.remove();
  });

  it("renders the collapse chevron unless showNavbarToggle is false", async () => {
    const chevron = () => document.querySelector(".lucide-chevron-up");

    render(<DdocEditor />);
    await act(async () => {});
    expect(chevron()).not.toBeNull();
    cleanup();

    render(<DdocEditor showNavbarToggle={false} />);
    await act(async () => {});
    expect(chevron()).toBeNull();
  });

  it("hides the Split View toggle when isSplitView is fixed with no callback", async () => {
    const toggle = () => document.querySelector("#split-view-button");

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

  it("keeps the same editor and a way back to Editing while the owner suggests", async () => {
    let activeEditor: Editor | null = null;
    const renderNavbar = ({ liveEditor }: { liveEditor: Editor | null }) => {
      activeEditor = liveEditor;
      return <span>Owner navbar</span>;
    };
    const onOwnerModeChange = vi.fn();
    const { rerender } = render(
      <DdocEditor
        isDDocOwner
        onOwnerModeChange={onOwnerModeChange}
        renderNavbar={renderNavbar}
      />,
    );
    await act(async () => {});
    const editor = activeEditor as unknown as Editor;
    expect(editor).not.toBeNull();
    await act(async () => {
      editor.commands.insertContent("Some document text");
      editor.commands.setTextSelection(6);
    });
    const editingMenu = screen.getAllByRole("button", {
      name: "Document mode: Editing",
    })[0];
    fireEvent.keyDown(editingMenu, { key: "Enter" });
    expect(
      screen
        .getByRole("menuitemradio", { name: "Editing Edit document directly" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("menuitemradio", {
        name: "Suggesting Edits become suggestions",
      }),
    );
    expect(onOwnerModeChange).toHaveBeenCalledWith("suggest");

    rerender(
      <DdocEditor
        isDDocOwner
        isPreviewMode
        viewerMode="suggest"
        onOwnerModeChange={onOwnerModeChange}
        renderNavbar={renderNavbar}
      />,
    );
    await act(async () => {});
    expect(activeEditor).toBe(editor);
    const toolbar = document.querySelector<HTMLElement>("#toolbar")!;
    const undo = within(toolbar).getByRole<HTMLButtonElement>("button", {
      name: "Undo",
    });
    const redo = within(toolbar).getByRole<HTMLButtonElement>("button", {
      name: "Redo",
    });
    const suggestingMenu = within(toolbar).getByRole("button", {
      name: "Document mode: Suggesting",
    });
    const mobileToolbar = screen.getByRole("toolbar", {
      name: "Mobile editor toolbar",
    });
    const mobileUndo = within(mobileToolbar).getByRole<HTMLButtonElement>(
      "button",
      { name: "Undo" },
    );
    const mobileRedo = within(mobileToolbar).getByRole<HTMLButtonElement>(
      "button",
      { name: "Redo" },
    );
    const mobileChevron = within(mobileToolbar).getByRole("button", {
      name: "Hide navigation",
    });
    expect(within(mobileToolbar).getAllByRole("button")).toEqual([
      mobileUndo,
      mobileRedo,
      mobileChevron,
    ]);
    expect(mobileChevron.parentElement?.lastElementChild).toBe(mobileChevron);
    fireEvent.click(mobileChevron);
    const showNavigation = within(mobileToolbar).getByRole("button", {
      name: "Show navigation",
    });
    fireEvent.click(showNavigation);
    expect(screen.getAllByRole("button", { name: "Document mode: Suggesting" }))
      .toHaveLength(1);
    const splitView = toolbar.querySelector<HTMLButtonElement>(
      "#split-view-button",
    );
    expect(splitView?.disabled).toBe(true);
    expect(suggestingMenu.parentElement).toBe(splitView?.parentElement);
    expect(suggestingMenu.nextElementSibling?.nextElementSibling).toBe(
      splitView,
    );
    expect(undo.parentElement).toBe(redo.parentElement);
    expect(
      undo.compareDocumentPosition(suggestingMenu) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(true);

    // The existing draft history is used, not the underlying document history.
    const original = editor.state.doc.textContent;
    await act(async () => {
      const { view } = editor;
      const { from, to } = editor.state.selection;
      view.someProp("handleTextInput", (handler) =>
        handler(view, from, to, "A", () => view.state.tr),
      );
    });
    expect(editor.view.dom.querySelector(".suggestion-add")?.textContent).toBe("A");
    expect(undo.disabled).toBe(false);
    expect(mobileUndo.disabled).toBe(false);
    fireEvent.click(mobileUndo);
    expect(editor.view.dom.querySelector(".suggestion-add")).toBeNull();
    expect(editor.state.doc.textContent).toBe(original);
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(false);
    expect(mobileRedo.disabled).toBe(false);
    fireEvent.click(mobileRedo);
    expect(editor.view.dom.querySelector(".suggestion-add")?.textContent).toBe("A");
    expect(editor.state.doc.textContent).toBe(original);
    expect(redo.disabled).toBe(true);
    expect(suggestingMenu.className).toContain("color-bg-brand-light");
    const triggerIcon = suggestingMenu.querySelector<HTMLElement>(
      'span[aria-hidden="true"]',
    );
    expect(triggerIcon?.style.maskImage).toContain("suggesting.svg");
    fireEvent.keyDown(suggestingMenu, { key: "Enter" });
    const suggestingOption = screen.getByRole("menuitemradio", {
      name: "Suggesting Edits become suggestions",
    });
    expect(suggestingOption.getAttribute("aria-checked")).toBe("true");
    expect(
      suggestingOption.querySelector<HTMLElement>(
        'span[aria-hidden="true"][style]',
      )?.style.maskImage,
    ).toBe(triggerIcon?.style.maskImage);
    fireEvent.click(
      screen.getByRole("menuitemradio", {
        name: "Editing Edit document directly",
      }),
    );
    expect(onOwnerModeChange).toHaveBeenLastCalledWith("edit");
  });

  it("shows why Suggesting is unavailable until the new owner doc is ready", async () => {
    const onOwnerModeChange = vi.fn();
    const { rerender } = render(
      <DdocEditor isDDocOwner onOwnerModeChange={null} />,
    );
    await act(async () => {});
    const trigger = screen.getByRole("button", { name: "Document mode: Editing" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const option = screen.getByRole("menuitemradio", {
      name: "Suggesting Add some text to start suggesting",
    });
    expect(option.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitemradio", {
      name: "Editing Edit document directly",
    }).getAttribute("aria-checked")).toBe("true");

    rerender(<DdocEditor isDDocOwner onOwnerModeChange={onOwnerModeChange} />);
    const enabledOption = screen.getByRole("menuitemradio", {
      name: "Suggesting Edits become suggestions",
    });
    expect(enabledOption.hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(enabledOption);
    expect(onOwnerModeChange).toHaveBeenCalledWith("suggest");
  });

  it("does not offer Editing to a read-only owner or a collaborator", async () => {
    const onOwnerModeChange = vi.fn();
    const { rerender } = render(
      <DdocEditor
        isDDocOwner
        isPreviewMode
        viewerMode="view-only"
        onOwnerModeChange={onOwnerModeChange}
      />,
    );
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /Document mode/ })).toBeNull();

    rerender(
      <DdocEditor
        isPreviewMode
        viewerMode="suggest"
        onOwnerModeChange={onOwnerModeChange}
      />,
    );
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /Document mode/ })).toBeNull();
  });

  it("is a query container only when the safety check passes", async () => {
    expect((await mount()).classList.contains("ddoc-editor-cq")).toBe(true);
    cleanup();
    vi.mocked(canUseEditorContainerQueries).mockReturnValue(false);
    expect((await mount()).classList.contains("ddoc-editor-cq")).toBe(false);
  });

  it("reports the live tab count to a host hook and prints the tabs open at call time", async () => {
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
    expect(options.format).toBe("print");
    cleanup();
  });
});
