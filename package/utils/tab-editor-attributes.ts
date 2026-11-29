import { DdocEditorProps } from '../types';

// The single source of truth for the tab editor's construction-time
// `editorProps.attributes` (the `main-doc-editor`/prose classes,
// `spellcheck`, `suppressContentEditableWarning`). Extracted to a named,
// independently-testable constant so a future local `attributes:` key
// added inline at the `new Editor({ editorProps: { ... } })` call site
// in use-tab-editor can't silently collide with — and replace — the spread of
// `DdocEditorProps` the way the pre-existing bug did (a later `attributes:`
// key in the same object literal overwrites the earlier one from
// `...DdocEditorProps`, rather than merging).
export const TAB_EDITOR_ATTRIBUTES: Record<string, string> = {
  ...(DdocEditorProps.attributes as Record<string, string>),
};
