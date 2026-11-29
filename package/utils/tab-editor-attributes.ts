import { DdocEditorProps } from '../types';

// The tab editor's construction-time `editorProps.attributes`, kept as a named
// constant so an inline `attributes:` key at the call site cannot replace it.
export const TAB_EDITOR_ATTRIBUTES: Record<string, string> = {
  ...(DdocEditorProps.attributes as Record<string, string>),
};
