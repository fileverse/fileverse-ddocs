import {
  Button,
  IconButton,
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  TextField,
  Tooltip,
} from '@fileverse/ui';
import { useShallow } from 'zustand/shallow';
import { useSearchReplaceStore } from '../../../../package/stores/search-replace-store';
import { useMemo, useCallback, useEffect } from 'react';
import { debounce } from '../../../utils/debounce';
import { AnimatePresence, motion } from 'framer-motion';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { scrollIntoView } from '../../../utils/get-editor-scroll-container';
import {
  applySearchTerm,
  setShowReplacePopoverWithData,
  syncFindState,
} from '../utils';
import { useEventListener } from 'usehooks-ts';

const SearchReplace = ({
  editor,
  viewerMode,
}: {
  editor: Editor | null;
  viewerMode?: 'suggest' | 'view-only';
}) => {
  const isNonOwner = typeof viewerMode !== 'undefined';
  const {
    searchTerm,
    replaceTerm,
    wholeWord,
    showSearchReplacePopover,
    showReplace,
  } = useSearchReplaceStore(
    useShallow((s) => ({
      searchTerm: s.searchTerm,
      replaceTerm: s.replaceTerm,
      wholeWord: s.wholeWord,
      showReplace: s.showReplace,
      showSearchReplacePopover: s.showSearchReplacePopover,
    })),
  );

  const {
    setShowReplacePopover,
    setSearchTerm,
    setReplaceTerm,
    setWholeWord,
    setShowReplace,
    toggleShowReplace,
  } = useSearchReplaceStore((s) => s.actions);
  // Read the result count only while find is open. After an editor swap `e`
  // stays the outgoing editor until the new one's first transaction, and
  // Tiptap 3.34 empties a destroyed editor's storage.
  const searchState = useEditorState({
    editor,
    selector: ({ editor: e }: { editor: Editor | null }) => {
      const search = showSearchReplacePopover
        ? e?.storage.findAndReplace
        : undefined;
      return {
        resultCount: search?.results.length,
        resultIndex: search?.currentIndex,
      };
    },
  });
  const resultCount = searchState?.resultCount;
  const resultIndex = searchState?.resultIndex;

  const gotoSelection = useCallback(
    function gotoSelection() {
      if (!editor) return;
      const search = editor.storage.findAndReplace;
      if (!search || search.currentIndex === null) return;
      const current = search.results[search.currentIndex];
      if (!current) return;

      const { node } = editor.view.domAtPos(current.from);

      if (node instanceof HTMLElement) {
        scrollIntoView({
          el: node,
          editorRoot: editor.view.dom as HTMLElement,
          isNativeMobile: false,
        });
      }
    },
    [editor],
  );

  const pushSearchToEditor = useMemo(
    () =>
      debounce((value: string) => {
        if (!editor) return;
        applySearchTerm(editor, value);
        gotoSelection();
      }, 350),
    [editor, gotoSelection],
  );

  // Find state lives in each tab's editor: push it into the one now visible
  // and take it off the one left behind.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !showSearchReplacePopover) return;
    syncFindState(editor);
    return () => {
      pushSearchToEditor.cancel();
      if (!editor.isDestroyed) editor.commands.clearSearch();
    };
  }, [editor, showSearchReplacePopover, pushSearchToEditor]);

  function hidePopover() {
    pushSearchToEditor.cancel();
    if (editor) {
      editor.commands.clearSearch();
      editor.commands.setReplaceTerm('');
    }
    setReplaceTerm('');
    setShowReplace(false);
    setShowReplacePopover(false);
  }

  const handleSearchReplaceOnKeydown = (ev: KeyboardEvent) => {
    if (ev.code === 'KeyF' && ev.metaKey && !ev.shiftKey) {
      ev.preventDefault();
      if (editor) {
        setShowReplacePopoverWithData(editor);
      }
      return;
    }
    // Cmd+Shift+H on Mac, Ctrl+H elsewhere: open with the replace row shown.
    const isReplaceShortcut =
      ev.code === 'KeyH' &&
      !ev.altKey &&
      (navigator.platform.includes('Mac')
        ? ev.metaKey && ev.shiftKey && !ev.ctrlKey
        : ev.ctrlKey && !ev.shiftKey && !ev.metaKey);
    if (isReplaceShortcut && editor && !isNonOwner) {
      ev.preventDefault();
      setShowReplacePopoverWithData(editor, { withReplaceOpen: true });
    }
  };

  //opens popover on cmd+f, or cmd+shift+h / ctrl+h with replace, across the editor
  useEventListener<'keydown'>('keydown', handleSearchReplaceOnKeydown);

  function toggleReplace() {
    if (isNonOwner) {
      setShowReplace(false);
    }
    toggleShowReplace();
  }

  function toggleWholeWord() {
    if (!editor) return;
    pushSearchToEditor.cancel();
    setWholeWord(!wholeWord);
    syncFindState(editor, true);
    gotoSelection();
  }

  function handleSearchTerm(e: React.ChangeEvent<HTMLInputElement>) {
    if (!editor) return;
    const { value } = e.target;
    setSearchTerm(value);
    pushSearchToEditor(value);
  }

  function handleReplaceTerm(e: React.ChangeEvent<HTMLInputElement>) {
    if (!editor) return;
    const { value } = e.target;
    setReplaceTerm(value);
    editor.commands.setReplaceTerm(value);
  }

  function handleReplace() {
    if (!editor) return;
    pushSearchToEditor.flush();
    editor.commands.replace();
    gotoSelection();
  }

  function handleReplaceAll() {
    if (!editor) return;
    pushSearchToEditor.flush();
    editor.commands.replaceAll();
  }

  function handleNext() {
    if (!editor) return;
    pushSearchToEditor.flush();
    editor.commands.goToNextResult();
    gotoSelection();
  }

  function handlePrevious() {
    if (!editor) return;
    pushSearchToEditor.flush();
    editor.commands.goToPreviousResult();
    gotoSelection();
  }

  function handleSearchInputKeydown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.code === 'Enter') {
      if (e.shiftKey) {
        handlePrevious();
        return;
      }
      handleNext();
    }
    return;
  }

  return (
    <Popover open={showSearchReplacePopover} onOpenChange={hidePopover}>
      <PopoverAnchor className="absolute right-0" />
      <PopoverContent
        sideOffset={12}
        alignOffset={12}
        align="start"
        side="left"
        arrowPadding={12}
        container={document.querySelector<HTMLDivElement>('#editor-canvas')}
        className="pt-2 border-none bg-transparent"
      >
        <motion.div className="p-2 border color-border-default w-80 max-w-full rounded-lg space-y-2 color-bg-default">
          {/* Search */}
          <div className="flex items-center gap-2 pr-1 pl-2 border rounded-md">
            <TextField
              placeholder="Search text..."
              value={searchTerm}
              className="border-none p-0"
              onChange={handleSearchTerm}
              onKeyDown={handleSearchInputKeydown}
            />
            {resultCount !== undefined && (
              <>
                {resultCount > 0 ? (
                  <span className="color-text-secondary text-sm">
                    {`${typeof resultIndex === 'number' ? resultIndex + 1 : '?'}/${resultCount}`}
                  </span>
                ) : searchTerm !== '' ? (
                  <span className="color-text-secondary text-sm">0/0</span>
                ) : null}
              </>
            )}
            {resultCount !== undefined && (
              <div className="flex items-center">
                <div className="flex items-center">
                  <Tooltip text="Previous" asTriggerChild>
                    <IconButton
                      icon={'ArrowUp'}
                      variant={'ghost'}
                      size="sm"
                      disabled={resultCount < 1}
                      className="disabled:bg-transparent"
                      onClick={handlePrevious}
                    />
                  </Tooltip>
                  <Tooltip text="Next" asTriggerChild>
                    <IconButton
                      icon={'ArrowDown'}
                      variant={'ghost'}
                      size="sm"
                      disabled={resultCount < 1}
                      className="disabled:bg-transparent"
                      onClick={handleNext}
                    />
                  </Tooltip>
                </div>
                <Tooltip text="Match whole word" asTriggerChild>
                  <IconButton
                    icon={'WholeWord'}
                    variant={'ghost'}
                    size="sm"
                    isActive={wholeWord}
                    aria-label="Match whole word"
                    aria-pressed={wholeWord}
                    onClick={toggleWholeWord}
                  />
                </Tooltip>
                {!isNonOwner && (
                  <Tooltip text="Replace">
                    <IconButton
                      icon={'Replace'}
                      variant={'ghost'}
                      size="sm"
                      disabled={isNonOwner}
                      onClick={toggleReplace}
                    />
                  </Tooltip>
                )}
              </div>
            )}
            <PopoverClose asChild onClick={hidePopover}>
              <IconButton icon={'X'} variant={'ghost'} size="sm" />
            </PopoverClose>
          </div>
          {/* Replace */}
          <AnimatePresence>
            {showReplace && !isNonOwner && (
              <motion.div
                className="space-y-2 overflow-clip"
                key={'replace'}
                initial={{ height: 0 }}
                animate={{ height: 'auto' }}
                exit={{ height: 0 }}
                layout="size"
              >
                <div className="flex items-center gap-2 px-2 border rounded-md">
                  <TextField
                    placeholder="Replace with..."
                    value={replaceTerm}
                    onChange={handleReplaceTerm}
                    className="border-none p-0"
                  />
                </div>
                <div className="flex justify-end items-center gap-2">
                  <Button
                    variant={'secondary'}
                    size={'sm'}
                    className="min-w-0 text-body-sm-bold"
                    onClick={handleReplaceAll}
                    disabled={resultCount ? resultCount < 1 : true}
                  >
                    Replace All
                  </Button>
                  <Button
                    variant={'default'}
                    size={'sm'}
                    className="min-w-0 text-body-sm-bold"
                    onClick={handleReplace}
                    disabled={resultCount ? resultCount < 1 : true}
                  >
                    Replace
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </PopoverContent>
    </Popover>
  );
};

export default SearchReplace;
