import { describe, it, expect, vi } from 'vitest';
import type { DocxImportCallback } from '../../../../package/types';
import { createDemoAppActions } from './demo-app-actions';

describe('demo app actions', () => {
  it('passes imported Word comments to the demo consumer', () => {
    const comments = [
      {
        author: 'Alice',
        content: 'A Word comment',
        selectedContent: 'the second phrase',
        tabId: 'default',
        anchorFrom: 'start',
        anchorTo: 'end',
      },
    ];
    const onDocxImport = vi.fn();
    const actions = createDemoAppActions({
      liveEditor: {
        commands: {
          uploadDocxFile: (
            _upload: unknown,
            _onError: unknown,
            onImport: DocxImportCallback,
          ) => onImport(comments),
        },
      },
      onDocxImport,
    } as unknown as Parameters<typeof createDemoAppActions>[0]);
    actions['file.import.docx'].run();
    expect(onDocxImport).toHaveBeenCalledWith(comments);
  });

  it('file.print runs the editor ref printCurrentTab', () => {
    const printCurrentTab = vi.fn();
    const actions = createDemoAppActions({
      printCurrentTab,
    } as unknown as Parameters<typeof createDemoAppActions>[0]);
    actions['file.print'].run();
    expect(printCurrentTab).toHaveBeenCalledTimes(1);
  });

  it('file.print.allTabs prints every tab and is offered only with several tabs', () => {
    const printCurrentTab = vi.fn();
    const printAllTabs = vi.fn();
    const actionsFor = (tabCount: number) =>
      createDemoAppActions({
        printCurrentTab,
        printAllTabs,
        tabCount,
      } as unknown as Parameters<typeof createDemoAppActions>[0]);
    actionsFor(2)['file.print.allTabs'].run();
    expect(printAllTabs).toHaveBeenCalledTimes(1);
    expect(printCurrentTab).not.toHaveBeenCalled();
    expect(actionsFor(2)['file.print.allTabs'].isEnabled).toBe(true);
    expect(actionsFor(1)['file.print.allTabs'].isEnabled).toBe(false);
  });
});
