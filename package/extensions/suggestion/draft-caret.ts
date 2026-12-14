/// <reference lib="es2022.intl" />

export type SuggestionDraftCaret = { id: string; offset: number };

const editableDraft = '[data-editable-suggestion-draft]';
const draftLine = '[data-suggestion-line-start]';
const caretClass = 'suggestion-draft-caret';
const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

export function adjacentDraftOffset(
  text: string,
  offset: number,
  direction: 'backward' | 'forward',
): number {
  const back = direction === 'backward';
  const segment = segmenter
    ?.segment(text)
    .containing(back ? offset - 1 : offset);
  if (segment)
    return back ? segment.index : segment.index + segment.segment.length;
  return back
    ? offset - (Array.from(text.slice(0, offset)).at(-1)?.length ?? 0)
    : offset + (Array.from(text.slice(offset))[0]?.length ?? 0);
}

function lineStart(line: HTMLElement) {
  return Number(line.dataset.suggestionLineStart);
}

function lineLength(line: HTMLElement) {
  return Number(line.dataset.suggestionLineLength);
}

export function draftCaretFromClick(
  root: HTMLElement,
  event: MouseEvent,
): SuggestionDraftCaret | null {
  const target = event.target as Node | null;
  const element = target instanceof Element ? target : target?.parentElement;
  const widget = element?.closest<HTMLElement>(editableDraft);
  const id = widget?.dataset.suggestionId;
  if (!widget || !id || !root.contains(widget)) return null;

  const doc = root.ownerDocument;
  const point = doc.caretPositionFromPoint?.(event.clientX, event.clientY);
  const range = !point
    ? doc.caretRangeFromPoint?.(event.clientX, event.clientY)
    : null;
  const node = point?.offsetNode ?? range?.startContainer;
  const offset = point?.offset ?? range?.startOffset;
  const line = (
    node instanceof Element ? node : node?.parentElement
  )?.closest<HTMLElement>(draftLine);
  if (!node || offset === undefined || !line || !widget.contains(line))
    return null;

  const prefix = doc.createRange();
  prefix.selectNodeContents(line);
  prefix.setEnd(node, offset);
  return {
    id,
    offset:
      lineStart(line) + Math.min(prefix.toString().length, lineLength(line)),
  };
}

/** Only the active widget changes on arrow navigation; no editor transaction. */
export function paintDraftCaret(
  root: HTMLElement,
  caret: SuggestionDraftCaret | null,
): boolean {
  const oldCaret = root.querySelector<HTMLElement>('.' + caretClass);
  const oldLine = oldCaret?.parentElement;
  if (
    caret &&
    oldLine?.closest<HTMLElement>(editableDraft)?.dataset.suggestionId ===
      caret.id &&
    oldCaret?.dataset.offset === String(caret.offset)
  )
    return true;
  if (oldLine && oldCaret) {
    oldCaret.remove();
    oldLine.normalize();
  }
  if (!caret) return false;

  const widget = Array.from(
    root.querySelectorAll<HTMLElement>(editableDraft),
  ).find((entry) => entry.dataset.suggestionId === caret.id);
  const line =
    widget &&
    Array.from(widget.querySelectorAll<HTMLElement>(draftLine)).find(
      (entry) =>
        caret.offset >= lineStart(entry) &&
        caret.offset <= lineStart(entry) + lineLength(entry),
    );
  const text = line?.firstChild;
  // The special following-list-item preview only renders its second line.
  if (!line || !(text instanceof Text)) return false;

  const marker = root.ownerDocument.createElement('span');
  marker.className = caretClass;
  marker.dataset.offset = String(caret.offset);
  marker.setAttribute('aria-hidden', 'true');
  const range = root.ownerDocument.createRange();
  range.setStart(text, caret.offset - lineStart(line));
  range.collapse(true);
  range.insertNode(marker);
  return true;
}
