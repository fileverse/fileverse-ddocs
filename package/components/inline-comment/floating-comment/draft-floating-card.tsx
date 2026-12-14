import { Avatar, Button, TextAreaFieldV2 } from '@fileverse/ui';
import { useCallback, useEffect, useRef } from 'react';
import { useCommentStore } from '../../../stores/comment-store';
import { resizeInlineCommentTextarea } from '../resize-inline-comment-textarea';
import { FloatingAuthPrompt } from './floating-auth-prompt';
import { FloatingCardShell } from './floating-card-shell';
import type { DraftFloatingCardProps } from './types';
import { InlineCommentDraft } from '../context/types';
import { nameFormatter } from '../../../utils/helpers';
import verifiedMark from '../../../assets/ens-check.svg';
import EnsLogo from '../../../assets/ens.svg';
import { useEnsStatus } from '../use-ens-status';
import { useCommentDraftAutoSubmitCountdown } from '../use-comment-draft-auto-submit-countdown';

export const DraftFloatingCard = ({
  draft,
  isHidden,
  registerCardNode,
}: DraftFloatingCardProps) => {
  const focusFloatingCard = useCommentStore((s) => s.focusFloatingCard);
  const draftState = useCommentStore((s) => s.inlineDrafts[draft.draftId]);
  const username = useCommentStore((s) => s.username);
  const commentDisplayName = useCommentStore((s) => s.commentDisplayName);
  const isConnected = useCommentStore((s) => s.isConnected);
  const draftCardRef = useRef<HTMLDivElement | null>(null);
  const ensStatus = useEnsStatus(username);
  const handleCardNode = useCallback(
    (node: HTMLDivElement | null) => {
      draftCardRef.current = node;
      registerCardNode(draft.floatingCardId, node);
    },
    [draft.floatingCardId, registerCardNode],
  );

  useEffect(() => {
    if (!draftState || !draft.isFocused || isHidden) {
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      const focusTarget = draftCardRef.current?.querySelector<
        HTMLTextAreaElement | HTMLInputElement
      >('textarea, input');

      focusTarget?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [draft.isFocused, draftState, isHidden]);

  if (!draftState) {
    return null;
  }

  return (
    <FloatingCardShell
      ref={handleCardNode}
      floatingCardId={draft.floatingCardId}
      isHidden={isHidden}
      isFocused={draft.isFocused}
      onFocus={() => focusFloatingCard(draft.floatingCardId)}
    >
      {!isConnected ? (
        <FloatingAuthPrompt isDraft={true} />
      ) : (
        <>
          <div className="flex justify-start items-center gap-2 color-border-default px-3 pb-2 pt-3">
            <Avatar
              src={
                ensStatus.isEns
                  ? EnsLogo
                  : `https://api.dicebear.com/9.x/identicon/svg?seed=${encodeURIComponent(
                      ensStatus.name,
                    )}`
              }
              size="sm"
              className="min-w-6"
            />

            <span className="text-body-sm-bold inline-flex items-center gap-1 whitespace-nowrap">
              <p className="truncate max-w-[230px]">
                {commentDisplayName || nameFormatter(ensStatus.name)}
              </p>
              {!commentDisplayName && ensStatus.isEns && (
                <img
                  src={verifiedMark}
                  alt="verified"
                  className="w-3.5 h-3.5"
                />
              )}
            </span>
          </div>
          <InputField draftState={draftState} draft={draft} />
        </>
      )}
    </FloatingCardShell>
  );
};

const InputField = ({
  draftState,
  draft,
}: {
  draftState: InlineCommentDraft;
  draft: DraftFloatingCardProps['draft'];
}) => {
  const submitInlineDraft = useCommentStore((s) => s.submitInlineDraft);
  const updateInlineDraftText = useCommentStore((s) => s.updateInlineDraftText);

  const cancelInlineDraft = useCommentStore((s) => s.cancelInlineDraft);
  const isConnected = useCommentStore((s) => s.isConnected);
  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const handleSubmit = useCallback(() => {
    submitInlineDraft(draft.draftId);
  }, [draft.draftId, submitInlineDraft]);
  const { handleDraftBlur, handleDraftFocus, submitLabel } =
    useCommentDraftAutoSubmitCountdown({
      draftId: draft.draftId,
      canAutoSubmit: isConnected && Boolean(draftState.text.trim()),
      onSubmit: handleSubmit,
    });

  useEffect(() => {
    if (!draftTextareaRef.current) {
      return;
    }

    resizeInlineCommentTextarea(draftTextareaRef.current);
  }, [draftState?.text]);
  return (
    <div className="flex flex-col gap-3 p-3 pb-0 pt-0">
      <div className="border flex px-[12px] py-[8px] gap-[8px] rounded-[4px]">
        <TextAreaFieldV2
          ref={draftTextareaRef}
          value={draftState.text}
          onChange={(event) => {
            // Floating comments and the drawer both edit the same draft record.
            updateInlineDraftText(draft.draftId, event.target.value);
            resizeInlineCommentTextarea(event.currentTarget);
          }}
          onFocus={handleDraftFocus}
          onBlur={handleDraftBlur}
          onInput={(event) => resizeInlineCommentTextarea(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (!event.shiftKey || event.metaKey)) {
              event.preventDefault();
              handleSubmit();
            }
          }}
          className="color-bg-default w-full text-body-sm color-text-default !p-0 !border-none h-[20px] max-h-[296px] overflow-y-auto no-scrollbar whitespace-pre-wrap"
          placeholder="Add a comment"
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="ghost"
          className="!w-[80px] !min-w-[80px]"
          onClick={() => cancelInlineDraft(draft.draftId)}
        >
          Cancel
        </Button>
        <Button
          className="min-w-[96px]"
          disabled={!draftState.text.trim()}
          onClick={handleSubmit}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
};
