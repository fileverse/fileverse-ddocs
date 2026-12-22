import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import { CommentReplyInput } from "./comment-reply-input";
import { ThreadFloatingCard } from "./floating-comment/thread-floating-card";

const { state } = vi.hoisted(() => ({
  state: {
    isConnected: true,
    isDDocOwner: true,
    username: "Owner",
    reply: "",
    handleReplySubmit: vi.fn(),
    handleReplyKeyDown: vi.fn(),
    handleAddReply: vi.fn(),
  },
}));

vi.mock("../../stores/comment-store", () => ({
  useCommentStore: (selector: (store: typeof state) => unknown) =>
    selector(state),
}));
vi.mock("../../utils/responsive", () => ({
  useResponsive: () => ({ isBelow1280px: false }),
}));
vi.mock("./use-ens-status", () => ({
  useEnsStatus: () => ({ name: "Owner" }),
}));
vi.mock("./comment-card", () => ({ CommentCard: () => null }));
vi.mock("./delete-confirm-overlay", () => ({
  DeleteConfirmOverlay: () => null,
}));
vi.mock("./floating-comment/floating-auth-prompt", () => ({
  FloatingAuthPrompt: () => null,
}));
vi.mock("./floating-comment/floating-card-shell", async () => {
  const { forwardRef } = await import("react");
  return {
    FloatingCardShell: forwardRef<HTMLDivElement, { children: ReactNode }>(
      (props, ref) => <div ref={ref}>{props.children}</div>,
    ),
  };
});
vi.mock("@fileverse/ui", async () => {
  const { forwardRef } = await import("react");
  return {
    Avatar: () => null,
    Button: ({
      variant: _variant,
      ...props
    }: ComponentProps<"button"> & { variant?: string }) => (
      <button {...props} />
    ),
    IconButton: () => null,
    TextAreaFieldV2: forwardRef<
      HTMLTextAreaElement,
      ComponentProps<"textarea">
    >((props, ref) => <textarea {...props} ref={ref} />),
    cn: (...values: unknown[]) => values.filter(Boolean).join(" "),
  };
});

const sidebar = (pending: boolean) => (
  <CommentReplyInput
    commentId="thread"
    isImportPending={pending}
    replyCount={2}
  />
);
const floating = (pending: boolean) => (
  <ThreadFloatingCard
    thread={{
      floatingCardId: "thread:thread",
      type: "thread",
      commentId: "thread",
      selectedText: "",
      isFocused: true,
    }}
    comment={{ id: "thread", isImportPending: pending }}
    tabName="Tab 1"
    isHidden={false}
    registerCardNode={vi.fn()}
  />
);

describe.each([
  ["sidebar", sidebar],
  ["floating card", floating],
] as const)("%s reply input", (_, surface) => {
  beforeEach(() => {
    state.isConnected = true;
    state.reply = "";
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("blocks replies during import and opens the same input after indexing", () => {
    const { rerender } = render(surface(true));
    const input = screen.getByPlaceholderText(
      "Available in a moment",
    ) as HTMLTextAreaElement;
    expect(input.disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(state.handleAddReply).not.toHaveBeenCalled();
    expect(state.handleReplyKeyDown).not.toHaveBeenCalled();
    rerender(surface(false));
    expect(
      (screen.getByPlaceholderText("Add a reply") as HTMLTextAreaElement)
        .disabled,
    ).toBe(false);
  });

  it("shows Login to reply for disconnected users even during an import", () => {
    state.isConnected = false;
    const { rerender } = render(surface(true));
    expect(
      (screen.getByPlaceholderText("Login to reply") as HTMLTextAreaElement)
        .disabled,
    ).toBe(true);
    rerender(surface(false));
    expect(
      (screen.getByPlaceholderText("Login to reply") as HTMLTextAreaElement)
        .disabled,
    ).toBe(true);
  });
});
