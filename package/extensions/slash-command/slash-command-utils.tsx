import type { Editor } from '@tiptap/core';
import { LucideIcon } from '@fileverse/ui';
import { startImageUpload } from '../../utils/upload-images';
import { IMG_UPLOAD_SETTINGS } from '../../utils/img-upload-settings';
import { validateImageExtension } from '../../utils/check-image-type';
import type {
  CommandProps,
  SlashContext,
  SlashItem,
  SlashItemId,
} from './types';
import { insertCommands } from '../../utils/insert-commands';
import { IpfsImageUploadResponse } from '../../types';
import type { WindowWithModelContext } from '../ai-writer/types';

export const getSuggestionItems = ({
  onError,
  ipfsImageUploadFn,
  editor,
}: {
  onError?: (errorString: string) => void;
  ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>;
  editor: Editor;
}): SlashItem[] => {
  const modelContext = (window as WindowWithModelContext).__MODEL_CONTEXT__;
  const isAIAgentEnabled = Boolean(
    modelContext?.isAIAgentEnabled && modelContext?.activeModel,
  );

  let hasActiveAIWriter = false;
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'aiWriter') hasActiveAIWriter = true;
    return !hasActiveAIWriter;
  });
  const canCreateAIWriter = !hasActiveAIWriter && isAIAgentEnabled;

  return [
    {
      id: 'ai-writer',
      title: 'AI Writer',
      description: 'Generate text with AI assistance.',
      searchTerms: ['ai', 'generate', 'writer', 'assistant', 'text'],
      icon: <LucideIcon name="Sparkles" size={'md'} />,
      command: ({ editor, range }: CommandProps) => {
        if (!canCreateAIWriter) {
          if (onError) {
            onError('Only one AI Writer can be active at a time.');
          }
          return;
        }
        editor.chain().focus().deleteRange(range).run();
        if (editor.commands.insertAIWriter) {
          editor.commands.insertAIWriter({
            prompt: '',
            content: '',
            tone: 'neutral',
          });
        } else {
          console.warn('AIWriter extension is not available');
          if (onError) {
            onError(
              'AIWriter is not available. Make sure the extension is properly configured.',
            );
          }
        }
      },
      isDisabled: !canCreateAIWriter,
    },
    {
      id: 'text',
      title: 'Text',
      description: 'Just start typing with plain text.',
      searchTerms: ['p', 'paragraph'],
      icon: <LucideIcon name="Text" size={'md'} />,
      command: ({ editor, range }: CommandProps) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleNode('paragraph', 'paragraph')
          .run();
      },
    },
    {
      id: 'todo-list',
      title: 'To-do List',
      description: 'Track tasks with a to-do list.',
      searchTerms: ['todo', 'task', 'list', 'check', 'checkbox'],
      icon: <LucideIcon name="ListChecks" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.todoList(editor, range),
    },
    {
      id: 'heading-1',
      title: 'Heading 1',
      description: 'Big section heading.',
      searchTerms: ['title', 'big', 'large'],
      icon: <LucideIcon name="Heading1" size={'md'} />,
      command: ({ editor, range }: CommandProps) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode('heading', { level: 1 })
          .run();
      },
    },
    {
      id: 'heading-2',
      title: 'Heading 2',
      description: 'Medium section heading.',
      searchTerms: ['subtitle', 'medium'],
      icon: <LucideIcon name="Heading2" size={'md'} />,
      command: ({ editor, range }: CommandProps) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode('heading', { level: 2 })
          .run();
      },
    },
    {
      id: 'heading-3',
      title: 'Heading 3',
      description: 'Small section heading.',
      searchTerms: ['subtitle', 'small'],
      icon: <LucideIcon name="Heading3" size={'md'} />,
      command: ({ editor, range }: CommandProps) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode('heading', { level: 3 })
          .run();
      },
    },
    {
      id: 'bullet-list',
      title: 'Bullet List',
      description: 'Create a simple bullet list.',
      searchTerms: ['unordered', 'point'],
      icon: <LucideIcon name="List" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.bulletList(editor, range),
    },
    {
      id: 'numbered-list',
      title: 'Numbered List',
      description: 'Create a list with numbering.',
      searchTerms: ['ordered'],
      icon: <LucideIcon name="ListOrdered" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.numberedList(editor, range),
    },
    {
      id: 'callout',
      title: 'Callout',
      description: 'Make writing stand out',
      searchTerms: ['callout', 'note', 'highlight', 'box'],
      icon: <LucideIcon name="Callout" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.callout(editor, range),
    },
    {
      id: 'page-break',
      title: 'Page breaker',
      description:
        'Insert page break that will split your document into pages.',
      searchTerms: ['pagebreak', 'break', 'line', 'page'],
      icon: <LucideIcon name="PageBreak" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.pageBreak(editor, range),
    },
    {
      id: 'divider',
      title: 'Divider',
      description: 'Visually divide content.',
      searchTerms: ['hr', 'divider', 'break', 'line', 'delimiter'],
      icon: <LucideIcon name="Minus" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.divider(editor, range),
    },
    {
      id: 'quote',
      title: 'Quote',
      description: 'Capture a quote.',
      searchTerms: ['blockquote'],
      icon: <LucideIcon name="TextQuote" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.quote(editor, range),
    },
    {
      id: 'code',
      title: 'Code',
      description: 'Capture a code snippet.',
      searchTerms: ['codeblock'],
      icon: <LucideIcon name="Code" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.codeBlock(editor, range),
    },
    {
      id: 'mermaid',
      title: 'Mermaid Diagram',
      description: 'Author a diagram in Mermaid syntax.',
      searchTerms: ['mermaid', 'diagram', 'flowchart', 'sequence', 'gantt'],
      icon: <LucideIcon name="GitGraph" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.mermaid(editor, range),
    },
    {
      id: 'plain-text',
      title: 'Plain text',
      description: 'Create a plain text block',
      searchTerms: ['plaintext', 'txt', 'plain', 'text'],
      icon: <LucideIcon name="NotepadText" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.plainText(editor, range),
    },
    {
      id: 'table',
      title: 'Table',
      description: 'Create a table.',
      searchTerms: ['table'],
      icon: <LucideIcon name="Table" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.table(editor, range),
    },
    {
      id: 'image',
      title: 'Image',
      description: 'Upload an image from your computer.',
      searchTerms: ['photo', 'picture', 'media'],
      icon: <LucideIcon name="ImageUp" size={'md'} />,
      command: ({ editor, range }: CommandProps) => {
        editor.chain().focus().deleteRange(range).run();
        // upload image
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/png, image/jpeg, image/gif, image/svg+xml';
        input.onchange = async () => {
          if (input.files?.length) {
            const file = input.files[0];
            if (!validateImageExtension(file, onError)) {
              return;
            }
            const size = file.size;
            const imgConfig = ipfsImageUploadFn
              ? IMG_UPLOAD_SETTINGS.Extended
              : IMG_UPLOAD_SETTINGS.Base;
            if (size > imgConfig.maxSize) {
              if (onError && typeof onError === 'function') {
                onError(imgConfig.errorMsg);
              }
              return;
            }
            const pos = editor.view.state.selection.from;
            startImageUpload(file, editor.view, pos, ipfsImageUploadFn);
          }
        };
        input.click();
      },
    },
    {
      id: 'video',
      title: 'Video Embed',
      description: 'Embed a video from YouTube, Vimeo, etc.',
      searchTerms: ['iframe', 'embed', 'video', 'youtube'],
      icon: <LucideIcon name="Youtube" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.video(editor, range),
    },
    {
      id: 'x-post',
      title: 'X',
      description: 'Embed a X post.',
      searchTerms: ['X', 'embed', 'twitter', 'tweet'],
      icon: <LucideIcon name="XSocial" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.tweet(editor, range),
    },
    {
      id: 'soundcloud',
      title: 'Soundcloud Embed',
      description: 'Embed an audio from Soundcloud.',
      searchTerms: ['audio', 'music', 'soundcloud', 'sc', 'embed'],
      icon: <LucideIcon name="Soundcloud" size={'md'} />,
      command: ({ editor, range }: CommandProps) =>
        insertCommands.soundcloud(editor, range),
    },
    {
      id: 'columns-2',
      title: '2 Columns',
      description: 'Create 2 columns of block',
      searchTerms: ['col', 'column', '2', 'layout'],
      icon: <LucideIcon name="Columns2" size={'md'} />,
      command: ({ editor }: CommandProps) => insertCommands.columns2(editor),
    },
    {
      id: 'columns-3',
      title: '3 Columns',
      description: 'Create 3 columns of block',
      searchTerms: ['col', 'column', '3', 'layout'],
      icon: <LucideIcon name="Columns3" size={'md'} />,
      command: ({ editor }: CommandProps) => insertCommands.columns3(editor),
    },
  ];
};

const HIDDEN_WHEN: Record<keyof SlashContext, SlashItemId[]> = {
  isNarrow: ['columns-2', 'columns-3', 'x-post', 'video'],
  inCallout: ['columns-2', 'columns-3', 'callout', 'quote', 'page-break'],
  inColumn: ['ai-writer'],
  inTable: ['ai-writer'],
};

export const filterSlashItems = (
  items: SlashItem[],
  query: string,
  context: SlashContext,
): SlashItem[] => {
  const hidden = new Set(
    (Object.keys(HIDDEN_WHEN) as (keyof SlashContext)[])
      .filter((key) => context[key])
      .flatMap((key) => HIDDEN_WHEN[key]),
  );
  const search = query.toLowerCase();
  return items.filter((item) => {
    if (hidden.has(item.id)) return false;
    if (item.id === 'ai-writer' && item.isDisabled) return false;
    if (!search) return true;
    return (
      item.title.toLowerCase().includes(search) ||
      item.description.toLowerCase().includes(search) ||
      item.searchTerms.some((term) => term.toLowerCase().includes(search))
    );
  });
};
