import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { SuggestionKeyDownProps } from '@tiptap/suggestion';
import { cn } from '@fileverse/ui';
import type { SlashItem } from './types';

export interface SlashMenuProps {
  items: SlashItem[];
  command: (item: SlashItem) => void;
}

export interface SlashMenuHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

const nextEnabled = (items: SlashItem[], from: number, step: 1 | -1) => {
  for (let i = 1; i <= items.length; i++) {
    const index = (from + step * i + items.length) % items.length;
    if (!items[index].isDisabled) return index;
  }
  return from;
};

export const SlashMenu = forwardRef<SlashMenuHandle, SlashMenuProps>(
  ({ items, command }, ref) => {
    const [selectedIndex, setSelectedIndex] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => setSelectedIndex(0), [items]);

    useEffect(() => {
      listRef.current?.children[selectedIndex]?.scrollIntoView({
        block: 'nearest',
      });
    }, [selectedIndex]);

    const select = (index: number) => {
      const item = items[index];
      if (item && !item.isDisabled) command(item);
    };

    useImperativeHandle(ref, () => ({
      onKeyDown: ({ event }) => {
        if (!items.length) return false;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          const step = event.key === 'ArrowUp' ? -1 : 1;
          setSelectedIndex((index) => nextEnabled(items, index, step));
          return true;
        }
        if (event.key === 'Enter') {
          select(selectedIndex);
          return true;
        }
        return false;
      },
    }));

    if (!items.length) return null;

    return (
      <div
        id="slash-command"
        ref={listRef}
        role="listbox"
        aria-label="Insert block"
        className="h-auto max-h-[330px] w-72 overflow-y-auto scroll-smooth rounded-lg border color-border-default color-bg-default p-2 shadow-elevation-3"
      >
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === selectedIndex}
            disabled={item.isDisabled}
            // Keep focus (and the suggestion range) in the editor.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => select(index)}
            className={cn(
              'flex w-full items-center space-x-2 rounded-md px-2 py-1 text-left text-sm border border-transparent transition-all',
              index === selectedIndex && 'color-bg-default-hover',
              item.isDisabled
                ? 'cursor-not-allowed color-text-disabled'
                : 'hover:color-bg-default-hover cursor-pointer',
            )}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-md border color-border-default color-bg-default">
              {item.icon}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium">{item.title}</p>
              <p
                className={cn(
                  'text-xs',
                  item.isDisabled && 'color-text-disabled',
                )}
              >
                {item.description}
              </p>
            </div>
          </button>
        ))}
      </div>
    );
  },
);

SlashMenu.displayName = 'SlashMenu';
