import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { CommentCard, CommentReply } from "./comment-card";
import { DraftFloatingCard } from "./floating-comment/draft-floating-card";
import {
  CommentStoreContext,
  createCommentStore,
} from "../../stores/comment-store";

vi.mock("@fileverse/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@fileverse/ui")>()),
  DynamicDropdown: ({ content }: { content: ReactNode }) => content,
  PopoverClose: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("./use-ens-status", () => ({
  useEnsStatus: (username?: string) => ({ name: username ?? "", isEns: false }),
}));

describe("comment author labels", () => {
  it("labels the imported comment and imported replies, not new replies in the same thread", () => {
    const originalScrollTo = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollTo",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value: vi.fn(),
    });
    try {
      renderMixedThread();
    } finally {
      if (originalScrollTo) {
        Object.defineProperty(
          HTMLElement.prototype,
          "scrollTo",
          originalScrollTo,
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
      }
    }
  });

  function renderMixedThread() {
    const store = createCommentStore();
    render(
      <CommentStoreContext.Provider value={store}>
        <CommentCard
          id="word"
          comment="Original comment"
          isImported
          isFocused
          replies={[
            { id: "r1", content: "Original reply", isImported: true },
            { id: "r2", content: "New dDocs reply" },
          ]}
        />
        <CommentCard id="native" comment="New dDocs comment" />
      </CommentStoreContext.Provider>,
    );

    const importedThread = within(screen.getByTestId("comment-card-word"));
    expect(importedThread.getByText("Original comment")).not.toBeNull();
    expect(importedThread.getByText("Original reply")).not.toBeNull();
    expect(importedThread.getByText("New dDocs reply")).not.toBeNull();
    expect(importedThread.getAllByText("From imported document")).toHaveLength(
      2,
    );
    expect(
      within(screen.getByTestId("comment-card-native")).queryByText(
        "From imported document",
      ),
    ).toBeNull();
  }

  it("shows the display name on an unsent draft and falls back to the wallet", () => {
    const store = createCommentStore();
    store.setState({
      username: "0x1234567890abcdef1234567890abcdef12345678",
      isConnected: true,
      inlineDrafts: {
        draft: {
          draftId: "draft",
          tabId: "default",
          selectedText: "Selected text",
          text: "Unsent comment",
          location: "floating",
          isAuthPending: false,
        },
      },
    });
    render(
      <CommentStoreContext.Provider value={store}>
        <DraftFloatingCard
          draft={{
            type: "draft",
            draftId: "draft",
            floatingCardId: "draft",
            selectedText: "Selected text",
            isFocused: false,
          }}
          isHidden={false}
          registerCardNode={() => {}}
        />
      </CommentStoreContext.Provider>,
    );

    expect(screen.getByText("0x123...45678")).not.toBeNull();
    act(() => store.setState({ commentDisplayName: "Test_Handle" }));
    expect(screen.getByText("Test_Handle")).not.toBeNull();
    expect(screen.queryByText("0x123...45678")).toBeNull();
    act(() => store.setState({ commentDisplayName: undefined }));
    expect(screen.getByText("0x123...45678")).not.toBeNull();
    expect(screen.getByRole("textbox")).toHaveProperty(
      "value",
      "Unsent comment",
    );
  });

  it("keeps the old label and does not use the new label to grant author actions", () => {
    const store = createCommentStore();
    const username = "0x1234567890abcdef1234567890abcdef12345678";
    store.setState({ username, isDDocOwner: false });
    render(
      <CommentStoreContext.Provider value={store}>
        <CommentCard
          id="old"
          username={username}
          comment="Old comment"
          version="2"
        />
        <CommentCard
          id="new"
          username={username}
          displayName="Test_Handle"
          comment="New comment"
          version="2"
        />
        <CommentReply
          commentId="old"
          replyId="new"
          username={username}
          displayName="Test_Handle"
          reply="New reply"
          createdAt={new Date(0)}
          isLast
        />
      </CommentStoreContext.Provider>,
    );

    expect(screen.getByText("0x123...45678")).not.toBeNull();
    expect(screen.getAllByText("Test_Handle")).toHaveLength(2);
    // Matching the visible label is not enough to manage someone else's reply.
    expect(screen.getByRole("button", { name: "Delete" })).not.toBeNull();
    act(() => store.setState({ username: "Test_Handle" }));
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});
