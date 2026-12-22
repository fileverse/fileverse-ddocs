import { Extension, type Editor } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { ReactRenderer } from '@tiptap/react';
import Suggestion, { type SuggestionOptions } from '@tiptap/suggestion';
import { shift } from '@floating-ui/dom';
import { filterSlashItems, getSuggestionItems } from './slash-command-utils';
import {
  SlashMenu,
  type SlashMenuHandle,
  type SlashMenuProps,
} from './slash-menu';
import type { SlashContext, SlashItem } from './types';
import type { IpfsImageUploadResponse } from '../../types';

export const SlashCommandPluginKey = new PluginKey('slash-command');

const VIEWPORT_PADDING = 8;
const NARROW_EDITOR_PX = 640;

const getSlashContext = (editor: Editor): SlashContext => {
  const { $from } = editor.state.selection;
  const ancestors = new Set<string>();
  for (let depth = $from.depth; depth > 0; depth--) {
    ancestors.add($from.node(depth).type.name);
  }
  // Same width useEditorMediaQuery answers from: the editor root's.
  const root = editor.view.dom.closest('.ddoc-editor-root');
  const width = root?.clientWidth || window.innerWidth;
  return {
    inCallout: ancestors.has('callout'),
    inColumn: ancestors.has('column'),
    inTable: ancestors.has('table'),
    isNarrow: width <= NARROW_EDITOR_PX,
  };
};

const renderSlashMenu: NonNullable<
  SuggestionOptions<SlashItem, SlashItem>['render']
> = () => {
  let component: ReactRenderer<SlashMenuHandle, SlashMenuProps> | null = null;
  let unmount: (() => void) | null = null;

  return {
    onStart: (props) => {
      component = new ReactRenderer(SlashMenu, {
        props: { items: props.items, command: props.command },
        editor: props.editor,
      });
      component.element.style.zIndex = '9999';
      // Positions with floating-ui and re-measures on resize, so the menu
      // flips once its items have rendered (TEC-3477).
      unmount = props.mount(component.element);
    },
    onUpdate: (props) => {
      component?.updateProps({ items: props.items, command: props.command });
    },
    onKeyDown: (props) => component?.ref?.onKeyDown(props) ?? false,
    onExit: () => {
      unmount?.();
      component?.destroy();
      unmount = null;
      component = null;
    },
  };
};

const SlashCommand = (
  onError?: (errorString: string) => void,
  ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>,
) =>
  Extension.create({
    name: 'slash-command',
    // Above dBlock (1000) and suggestion tracking (1001), so the open menu
    // gets Enter before v1's dBlock Enter splits the block.
    priority: 1100,
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem, SlashItem>({
          editor: this.editor,
          pluginKey: SlashCommandPluginKey,
          char: '/',
          allow: ({ state, range }) =>
            state.doc.resolve(range.from).parent.type.name !== 'codeBlock',
          items: ({ query, editor }) =>
            filterSlashItems(
              getSuggestionItems({ onError, ipfsImageUploadFn, editor }),
              query,
              getSlashContext(editor),
            ),
          command: ({ editor, range, props }) =>
            props.command({ editor, range }),
          floatingUi: { middleware: [shift({ padding: VIEWPORT_PADDING })] },
          render: renderSlashMenu,
        }),
      ];
    },
  });

export default SlashCommand;
