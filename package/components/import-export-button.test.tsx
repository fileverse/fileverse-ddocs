import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { ImportExportButton } from './import-export-button';

const mocks = vi.hoisted(() => ({
  handleExport: vi.fn(),
  printCurrentTab: vi.fn(),
  printAllTabs: vi.fn(),
}));

vi.mock('@fileverse/ui', () => {
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    IconButton: () => <button />,
    cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
    LucideIcon: () => null,
    DropdownMenu: Wrapper,
    DropdownMenuTrigger: Wrapper,
    DropdownMenuContent: Wrapper,
    DropdownMenuSub: Wrapper,
    DropdownMenuSubTrigger: Wrapper,
    DropdownMenuSubContent: Wrapper,
    DropdownMenuItem: ({
      children,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
  };
});

vi.mock('../hooks/use-ddoc-export', () => ({
  useDdocExport: () => ({
    formatSelectOptions: [
      { id: 'html', label: 'Web page (.html)' },
      { id: 'ao3-html', label: 'Copy HTML' },
      { id: 'docx', label: 'Microsoft Word (.docx)' },
    ],
    handleExport: mocks.handleExport,
    printCurrentTab: mocks.printCurrentTab,
    printAllTabs: mocks.printAllTabs,
    getOptionFormat: (title: string) =>
      title === 'Copy HTML'
        ? 'ao3-html'
        : title === 'Microsoft Word (.docx)'
          ? 'docx'
          : 'html',
  }),
}));

vi.mock('./export-modal', () => ({
  DdocExportModal: ({
    open,
    initialFormat,
    formatOptions,
    onExport,
  }: {
    open: boolean;
    initialFormat: string;
    formatOptions: Array<{ id: string }>;
    onExport: (data: { format: string; tab: string }) => void;
  }) =>
    open ? (
      <button
        data-testid="export-modal"
        data-format={initialFormat}
        data-options={formatOptions.map((option) => option.id).join(',')}
        onClick={() => onExport({ format: initialFormat, tab: 'all' })}
      >
        Export all tabs
      </button>
    ) : null,
}));

describe('ImportExportButton AO3 modal routing', () => {
  beforeEach(() => mocks.handleExport.mockReset());

  const renderButton = (tabCount: number) => {
    let registeredTrigger: ((format?: string, name?: string) => void) | null =
      null;

    render(
      <ImportExportButton
        fileExportsOpen={false}
        setFileExportsOpen={vi.fn()}
        exportOptions={[
          {
            icon: 'FileText',
            title: 'Copy HTML',
            onClick: vi.fn(),
            isActive: false,
          },
          {
            icon: 'FileText',
            title: 'Microsoft Word (.docx)',
            onClick: vi.fn(),
            isActive: false,
          },
        ]}
        importOptions={[]}
        editor={{} as Editor}
        tabs={Array.from({ length: tabCount }, (_, index) => ({
          id: `tab-${index + 1}`,
          name: `Tab ${index + 1}`,
          emoji: null,
        }))}
        ydoc={new Y.Doc()}
        copyAo3Html={vi.fn()}
        onRegisterExportTrigger={(trigger) => {
          registeredTrigger = trigger;
        }}
      />,
    );

    return () => registeredTrigger;
  };

  it('opens the existing modal with AO3 selected for multi-tab documents', async () => {
    const getRegisteredTrigger = renderButton(2);
    await waitFor(() => expect(getRegisteredTrigger()).toBeTypeOf('function'));

    act(() => getRegisteredTrigger()?.('ao3-html'));

    const modal = screen.getByTestId('export-modal');
    expect(modal.getAttribute('data-format')).toBe('ao3-html');
    expect(modal.getAttribute('data-options')).toBe('html,ao3-html,docx');

    fireEvent.click(modal);
    expect(mocks.handleExport).toHaveBeenCalledWith({
      format: 'ao3-html',
      tab: 'all',
      name: undefined,
    });
  });

  it('offers tab scope in the existing modal for a multi-tab Word export', () => {
    renderButton(2);
    expect(
      screen.getAllByRole('button', { name: /Microsoft Word/i }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByTestId('export-docx'));
    const modal = screen.getByTestId('export-modal');
    expect(modal.getAttribute('data-format')).toBe('docx');
    expect(mocks.handleExport).not.toHaveBeenCalled();
    fireEvent.click(modal);
    expect(mocks.handleExport).toHaveBeenCalledWith({
      format: 'docx',
      tab: 'all',
      name: undefined,
    });
  });

  it('exports directly to Word when there is only one tab', () => {
    renderButton(1);
    fireEvent.click(screen.getByTestId('export-docx'));
    expect(screen.queryByTestId('export-modal')).toBeNull();
    expect(mocks.handleExport).toHaveBeenCalledWith({
      format: 'docx',
      tab: 'current',
      name: undefined,
    });
  });

  it('copies the current tab immediately for single-tab documents', async () => {
    const getRegisteredTrigger = renderButton(1);
    await waitFor(() => expect(getRegisteredTrigger()).toBeTypeOf('function'));

    act(() => getRegisteredTrigger()?.('ao3-html'));

    expect(screen.queryByTestId('export-modal')).toBeNull();
    expect(mocks.handleExport).toHaveBeenCalledWith({
      format: 'ao3-html',
      tab: 'current',
      name: undefined,
    });
  });
});

describe('ImportExportButton print', () => {
  const tabsOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `tab-${index + 1}`,
      name: `Tab ${index + 1}`,
      emoji: null,
    }));
  const editor = {} as Editor;

  const renderButton = (tabCount: number) =>
    render(
      <ImportExportButton
        fileExportsOpen={false}
        setFileExportsOpen={vi.fn()}
        exportOptions={[]}
        importOptions={[]}
        editor={editor}
        tabs={tabsOf(tabCount)}
        ydoc={new Y.Doc()}
        copyAo3Html={vi.fn()}
      />,
    );

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.printCurrentTab.mockReset();
    mocks.printAllTabs.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('prints every tab of a multi-tab document from "Print all tabs"', () => {
    renderButton(3);
    fireEvent.click(screen.getByText('Print all tabs'));
    act(() => vi.runAllTimers());

    expect(mocks.printCurrentTab).not.toHaveBeenCalled();
    expect(mocks.printAllTabs).toHaveBeenCalledTimes(1);
  });

  it('keeps "Print current tab" on the current tab', () => {
    renderButton(2);
    fireEvent.click(screen.getByText('Print current tab'));
    act(() => vi.runAllTimers());

    expect(mocks.printCurrentTab).toHaveBeenCalledTimes(1);
    expect(mocks.printAllTabs).not.toHaveBeenCalled();
  });

  it('offers a single Print for a one-tab document', () => {
    renderButton(1);
    expect(screen.queryByText('Print all tabs')).toBeNull();
    fireEvent.click(screen.getByText('Print'));
    act(() => vi.runAllTimers());

    expect(mocks.printCurrentTab).toHaveBeenCalledTimes(1);
  });
});
