import type { ReactNode } from 'react';
import type { Editor, Range } from '@tiptap/core';

export interface CommandProps {
  editor: Editor;
  range: Range;
}

export type SlashItemId =
  | 'ai-writer'
  | 'text'
  | 'todo-list'
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'bullet-list'
  | 'numbered-list'
  | 'callout'
  | 'page-break'
  | 'divider'
  | 'quote'
  | 'code'
  | 'mermaid'
  | 'plain-text'
  | 'table'
  | 'image'
  | 'video'
  | 'x-post'
  | 'soundcloud'
  | 'columns-2'
  | 'columns-3';

export interface SlashItem {
  id: SlashItemId;
  title: string;
  description: string;
  searchTerms: string[];
  icon: ReactNode;
  isDisabled?: boolean;
  command: (props: CommandProps) => void;
}

// Where the caret is when the menu opens; decides which items are offered.
export interface SlashContext {
  inCallout: boolean;
  inColumn: boolean;
  inTable: boolean;
  isNarrow: boolean;
}
