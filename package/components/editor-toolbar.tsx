import React, { useCallback, useMemo } from 'react';
import { useEditorToolbar } from './editor-utils';
import { Editor } from '@tiptap/react';
import { useEditorStates } from '../hooks/use-editor-states';
import {
  Tooltip,
  IconButton,
  Popover,
  PopoverTrigger,
  PopoverContent,
} from '@fileverse/ui';
import ToolbarButton from '../common/toolbar-button';
import { useEditorMediaQuery } from '../hooks/use-editor-media-query';
import {
  FontDescriptor,
  IpfsImageFetchPayload,
  IpfsImageUploadResponse,
} from '../types';
import { ImportExportButton } from './import-export-button';
import { ExportErrorHandler } from '../utils/export-watchdog';
import { Tab } from './tabs/utils/tab-utils';
import * as Y from 'yjs';
import { ZoomLevelDropdown } from './editor-toolbar/zoom-level';
import { FontFamilyDropdown } from './editor-toolbar/font-family';
import { HeadingDropdown } from './editor-toolbar/heading';
import { FontSizeDropdown } from './editor-toolbar/font-size';
import { LineHeightDropdown } from './editor-toolbar/line-height';
import { HighlightDropdown } from './editor-toolbar/highlight';
import { TextColorDropdown } from './editor-toolbar/text-color';
import { AlignmentDropdown } from './editor-toolbar/alignment';
import { LinkPopover } from './editor-toolbar/link';
import { useSuggestionHistoryTools } from './editor-toolbar/use-suggestion-history-tools';

const TiptapToolBar = ({
  editor,
  documentTitle,
  onError,
  isPresentationMode,
  setIsPresentationMode,
  enableCollaboration,
  isNavbarVisible,
  setIsNavbarVisible,
  showNavbarToggle = true,
  ipfsImageUploadFn,
  onMarkdownExport,
  onMarkdownImport,
  onPdfExport,
  onHtmlExport,
  onTxtExport,
  onOdtExport,
  onExportError,
  onDocxImport,
  ipfsImageFetchFn,
  fetchV1ImageFn,
  isConnected,
  tabs,
  ydoc,
  onRegisterExportTrigger,
  toggleFocusMode,
  isSplitView,
  onToggleSplitView,
  fonts: consumerFonts,
  renderToolbarLeading,
  ownerModeMenu,
  suggestionOnly = false,
}: {
  editor: Editor | null;
  documentTitle?: string;
  onError?: (errorString: string) => void;
  isPresentationMode?: boolean;
  setIsPresentationMode: () => void;
  enableCollaboration?: boolean;
  isNavbarVisible: boolean;
  setIsNavbarVisible: React.Dispatch<React.SetStateAction<boolean>>;
  showNavbarToggle?: boolean;
  ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>;
  onMarkdownExport?: () => void;
  onMarkdownImport?: () => void;
  onPdfExport?: () => void;
  onHtmlExport?: () => void;
  onTxtExport?: () => void;
  onOdtExport?: () => void;
  onExportError?: ExportErrorHandler;
  onDocxImport?: import('../extensions/docx/docx-comments').DocxImportCallback;
  fetchV1ImageFn?: (url: string) => Promise<ArrayBuffer | undefined>;
  ipfsImageFetchFn?: (
    _data: IpfsImageFetchPayload,
  ) => Promise<{ url: string; file: File }>;
  isConnected?: boolean;
  tabs: Tab[];
  ydoc: Y.Doc;
  toggleFocusMode?: () => void;
  isSplitView?: boolean;
  onToggleSplitView?: () => void;
  onRegisterExportTrigger?:
    | ((trigger: ((format?: string, name?: string) => void) | null) => void)
    | undefined;
  fonts?: FontDescriptor[];
  renderToolbarLeading?: () => React.ReactNode;
  ownerModeMenu?: React.ReactNode;
  suggestionOnly?: boolean;
}) => {
  const {
    toolbar,
    undoRedoTools,
    importOptions,
    exportOptions,
    copyAo3Html,
    fileExportsOpen,
    setFileExportsOpen,
  } = useEditorToolbar({
    editor: suggestionOnly ? null : editor,
    isPresentationMode,
    setIsPresentationMode,
    enableCollaboration,
    onError,
    ipfsImageUploadFn,
    onMarkdownExport,
    onMarkdownImport,
    onPdfExport,
    onHtmlExport,
    onTxtExport,
    onOdtExport,
    onExportError,
    ipfsImageFetchFn,
    onDocxImport,
    fetchV1ImageFn,
    isConnected,
  });

  const editorStates = useEditorStates(suggestionOnly ? null : editor);
  const noopSetEditorValue = useCallback(() => {}, []);
  const currentSize = editor ? editorStates.currentSize : undefined;
  const onSetFontSize = editor
    ? editorStates.onSetFontSize
    : noopSetEditorValue;
  const currentLineHeight = editor ? editorStates.currentLineHeight : undefined;
  const onSetLineHeight = editor
    ? editorStates.onSetLineHeight
    : noopSetEditorValue;

  const isBelow1560px = useEditorMediaQuery('(max-width: 1560px)');
  const isBelow1370px = useEditorMediaQuery('(max-width: 1370px)');
  const isBelow1270px = useEditorMediaQuery('(max-width: 1270px)');
  const isBelow1160px = useEditorMediaQuery('(max-width: 1160px)');
  const isBelow1030px = useEditorMediaQuery('(max-width: 1030px)');

  const toolbarBreakpoint = useMemo(() => {
    switch (true) {
      case isBelow1030px:
        return 1030;
      case isBelow1160px:
        return 1160;
      case isBelow1270px:
        return 1270;
      case isBelow1370px:
        return 1370;
      case isBelow1560px:
        return 1560;
      default:
        return 3120;
    }
  }, [
    isBelow1030px,
    isBelow1160px,
    isBelow1270px,
    isBelow1370px,
    isBelow1560px,
  ]);
  const handleNavbarVisibilityToggle = useCallback(
    () => setIsNavbarVisible((prev) => !prev),
    [setIsNavbarVisible],
  );

  const suggestionHistoryTools = useSuggestionHistoryTools(
    suggestionOnly ? editor : null,
  );
  const historyTools = suggestionOnly ? suggestionHistoryTools : undoRedoTools;

  if (!editor) return null;

  const editingLeading = !suggestionOnly && (
    <>
      {renderToolbarLeading?.()}
      {/* Export/Import Dropdown */}
      <ImportExportButton
        documentTitle={documentTitle}
        fileExportsOpen={fileExportsOpen}
        setFileExportsOpen={setFileExportsOpen}
        exportOptions={exportOptions}
        importOptions={importOptions}
        editor={editor}
        tabs={tabs}
        ydoc={ydoc}
        copyAo3Html={copyAo3Html}
        onRegisterExportTrigger={onRegisterExportTrigger}
        onExportError={onExportError}
      />

      <div className="w-[1px] h-4 vertical-divider mx-1"></div>
    </>
  );

  const renderFormattingTools = () => {
    return (
      <>
        {/* Zoom Levels Dropdown */}
        <ZoomLevelDropdown />

        <div className="w-[1px] h-4 vertical-divider mx-1"></div>

        {/* Font Family Dropdown */}
        <FontFamilyDropdown editor={editor} consumerFonts={consumerFonts} />
        <div className="w-[1px] h-4 vertical-divider mx-1"></div>

        {/* Heading Dropdown */}
        <HeadingDropdown editor={editor} />
        <div className="w-[1px] h-4 vertical-divider mx-1"></div>
        {/* Text Size Dropdown */}
        <FontSizeDropdown
          editor={editor}
          currentSize={currentSize}
          onSetFontSize={onSetFontSize}
        />

        <div className="w-[1px] h-4 vertical-divider mx-1"></div>

        {/* Toolbar Items */}
        <div className="flex gap-2 justify-center items-center">
          {toolbar.map((tool, index) => {
            const breakpoint = toolbarBreakpoint;

            if (!tool) {
              if (
                isBelow1560px &&
                (toolbar[index - 1]?.notVisible ?? 0) >= breakpoint
              ) {
                return null;
              }
              return (
                <div
                  key={index}
                  className="w-[1px] h-4 vertical-divider mx-1"
                ></div>
              );
            }

            if (tool.group === 'More' && (tool.notVisible ?? 0) >= breakpoint) {
              const firstCollapsedItem =
                toolbar.findIndex(
                  (t) =>
                    t?.group === 'More' && (t?.notVisible ?? 0) >= breakpoint,
                ) === index;
              if (!firstCollapsedItem) return null;

              return (
                <Popover key={tool.title}>
                  <PopoverTrigger asChild>
                    <IconButton
                      id="more-dropdown"
                      icon="Ellipsis"
                      variant="ghost"
                      size="sm"
                    />
                  </PopoverTrigger>
                  <PopoverContent>
                    <div className="flex p-1 gap-1">
                      {toolbar
                        .filter(
                          (t) =>
                            t?.group === 'More' &&
                            (t?.notVisible ?? 0) >= breakpoint,
                        )
                        .map((moreTool) => {
                          if (moreTool === null) return;
                          if (moreTool.title === 'Line Height') {
                            return (
                              <LineHeightDropdown
                                key={moreTool.title}
                                tool={moreTool}
                                editor={editor}
                                currentLineHeight={currentLineHeight}
                                onSetLineHeight={onSetLineHeight}
                              />
                            );
                          }
                          if (moreTool.title === 'Highlight') {
                            return (
                              <HighlightDropdown
                                key={moreTool.title}
                                tool={moreTool}
                                editor={editor}
                              />
                            );
                          }
                          if (moreTool.title === 'Text Color') {
                            return (
                              <TextColorDropdown
                                key={moreTool.title}
                                tool={moreTool}
                                editor={editor}
                              />
                            );
                          }
                          if (moreTool.title === 'Alignment') {
                            return (
                              <AlignmentDropdown
                                key={moreTool.title}
                                tool={moreTool}
                                editor={editor}
                              />
                            );
                          }
                          if (moreTool.title === 'Link') {
                            return (
                              <LinkPopover
                                key={moreTool.title}
                                tool={moreTool}
                                editor={editor}
                                onError={onError}
                              />
                            );
                          }
                          return (
                            <ToolbarButton
                              key={moreTool.title}
                              size="sm"
                              icon={moreTool.icon}
                              onClick={moreTool.onClick || (() => {})}
                              isActive={moreTool.isActive || false}
                              disabled={moreTool.disabled}
                            />
                          );
                        })}
                    </div>
                  </PopoverContent>
                </Popover>
              );
            }

            if (tool.title === 'Line Height') {
              return (
                <LineHeightDropdown
                  key={tool.title}
                  tool={tool}
                  editor={editor}
                  currentLineHeight={currentLineHeight}
                  onSetLineHeight={onSetLineHeight}
                />
              );
            }

            if (tool.title === 'Highlight') {
              return (
                <HighlightDropdown
                  key={tool.title}
                  tool={tool}
                  editor={editor}
                />
              );
            }

            if (tool.title === 'Text Color') {
              return (
                <TextColorDropdown
                  key={tool.title}
                  tool={tool}
                  editor={editor}
                />
              );
            }

            if (tool.title === 'Alignment') {
              return (
                <AlignmentDropdown
                  key={tool.title}
                  tool={tool}
                  editor={editor}
                />
              );
            }

            if (tool.title === 'Link') {
              return (
                <LinkPopover
                  key={tool.title}
                  tool={tool}
                  editor={editor}
                  onError={onError}
                />
              );
            }

            // Regular toolbar button
            return (
              <Tooltip key={tool.title} text={tool.title} asTriggerChild>
                <ToolbarButton
                  icon={tool.icon}
                  onClick={tool.onClick}
                  size="sm"
                  isActive={tool.isActive}
                  disabled={tool.disabled}
                />
              </Tooltip>
            );
          })}
        </div>
      </>
    );
  };

  return (
    <div
      onKeyDown={(e) => {
        // Escape from anywhere in the toolbar returns focus to the editor,
        // letting keyboard users leave the toolbar's tabbing order.
        if (e.key === 'Escape') {
          e.preventDefault();
          editor.commands.focus();
        }
      }}
      className="w-full bg-transparent px-2 py-1 items-center h-9 flex justify-between relative"
    >
      <div className="flex h-9 items-center gap-1 justify-center">
        {editingLeading}
        {/* Undo/Redo Tools */}
        <div className="flex gap-1 justify-center items-center">
          {historyTools.map((tool, _index) => {
            if (tool) {
              return (
                <Tooltip key={tool.title} text={tool.title} asTriggerChild>
                  <IconButton
                    className="disabled:bg-transparent"
                    variant={'ghost'}
                    icon={tool.icon}
                    aria-label={tool.title}
                    // Keep the draft caret when using the toolbar with a mouse.
                    onMouseDown={
                      suggestionOnly
                        ? (event) => event.preventDefault()
                        : undefined
                    }
                    onClick={tool.onClick ? () => tool.onClick?.() : undefined}
                    size="sm"
                    disabled={!tool.isActive}
                  />
                </Tooltip>
              );
            } else {
              return (
                <div
                  key={_index}
                  className="w-[1px] h-4 vertical-divider mx-1"
                ></div>
              );
            }
          })}
        </div>

        {!suggestionOnly && renderFormattingTools()}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {ownerModeMenu}
        <div className="w-[1px] h-4 vertical-divider mx-2"></div>
        {onToggleSplitView && (
          <Tooltip
            text={isSplitView ? 'Back to editor' : 'Markdown view'}
            asTriggerChild
          >
            <IconButton
              // Icon swaps to signal the action: split icon → enter markdown
              // view; pencil → return to the normal editor.
              icon={isSplitView ? 'PenLine' : 'SquareSplitHorizontal'}
              size="sm"
              variant="ghost"
              onClick={onToggleSplitView}
              disabled={suggestionOnly}
              id="split-view-button"
            />
          </Tooltip>
        )}
        <Tooltip text="Enter focus mode" asTriggerChild>
          <IconButton
            icon={'Focus'}
            size="sm"
            variant="ghost"
            onClick={toggleFocusMode}
            id="focus-mode-button"
          />
        </Tooltip>
        {showNavbarToggle && (
          <IconButton
            size="sm"
            variant="ghost"
            icon={isNavbarVisible ? 'ChevronUp' : 'ChevronDown'}
            onClick={handleNavbarVisibilityToggle}
          />
        )}
      </div>
    </div>
  );
};

const MemoizedTiptapToolBar = React.memo(TiptapToolBar);
MemoizedTiptapToolBar.displayName = 'TiptapToolBar';

export default MemoizedTiptapToolBar;
