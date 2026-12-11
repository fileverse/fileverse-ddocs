# Line height follows font size (TEC-2946)

Status: design, not built.

## 1. Problem

A fanfic writer shrank their text and the lines stayed as far apart as before.
In Google Docs, line spacing is a multiple of the text's own size, so smaller
text sits on tighter lines and larger text on looser ones. In ddoc, line
spacing ignores the text size.

Measured in Chrome on the demo (v2 doc, default line height 1.15 in the UI,
`138%` stored), long wrapped paragraphs, distance from one line to the next:

| Text size | Today | Expected (size × 1.38) |
|---|---|---|
| 16px (no size set) | 22.1px | 22.1px |
| 10px | **24.6px** (looser than 16px) | 13.8px |
| 36px | **29.6px** (lines nearly touch) | 49.7px |

Two causes, both confirmed by running each fix on cloned paragraphs:

1. **The value is a percentage.** `LineHeight.renderHTML` writes
   `line-height: 138%` on the block. CSS resolves a percentage once, against
   the block's own font size (16px → 22.08px), and the text spans inherit that
   fixed length. A 36px span gets 22px lines. A 10px span gets a 22px inline
   box whose baseline does not line up with the block's own 16px line, which
   pushes each line to 24.6px.
2. **The block's own font size sets a floor.** Every line box contains the
   block's "strut": an empty box at the block's font size and line height.
   With a ratio (`1.38`) the 36px case is fixed (49.7px), but 10px text still
   sits on 22.1px lines, because the `<p>` is still 16px. Only when the block
   is also drawn at 10px do the lines drop to 13.8px.

Text sizes live on the `textStyle` mark of each run (`<span style="font-size">`),
not on the block, so the block never learns that its text is small. The only
block-level size is the legacy `paragraph.fontSize` attr (old docs, frozen,
see `FORMATTING_INHERITANCE.md` §7).

## 2. Goals

- A line's height is the line-height ratio times the largest text on that
  line, as in Google Docs. Uniformly sized paragraphs are the common case
  (the ticket); mixed sizes follow per line.
- Applies to every document, existing ones included, the moment they open.
  Existing docs with resized text will reflow, and page counts in Pages mode
  can change. Agreed with the product owner.
- Pages-mode print draws every line at the height the screen did, so page
  breaks still land where the layout put them.

**Non-goals:** changing how line height is stored, the line-height menu, the
custom spacing dialog, or paragraph spacing (space before/after is in `pt`;
the editor's default block gaps are in `rem`, so neither depends on the
block's font size).

**Anti-goals** (a failure even if lines look right):

- Writing anything to the document. No new attrs, no Yjs updates, no `onChange`
  on open.
- Changing the size of document content. No text, math or list marker may
  render at a different size than today. Editor UI drawn inside a block and
  sized in `em` (suggestion previews, autocomplete ghost text, the v2
  read-only heading controls) follows the block's display size, which now
  matches its text. That is intended: ghost text matches the text it
  continues, and the heading controls stay centred on the first line, which
  is what their `em` sizing is for.
- The editor and Pages-mode print disagreeing about a line's height.

## 3. Approaches considered

1. **Display-only decoration (chosen).** Render the ratio unitless, and draw
   the block at its text's smallest size through a ProseMirror node
   decoration. Nothing is stored; it reaches existing docs for free; same
   pattern as list markers (`LIST_TOGGLE.md` §3.9) and empty-line caret styles
   (`caret-marks.ts`).
2. **Write the size onto the block when the font size changes.** Doc writes
   that every collaborator receives, stale after typing or pasting, and no
   effect on existing docs. Rejected.
3. **Unitless ratio only, CSS change.** Fixes large text, not the small text
   in the ticket (cause 2). Rejected on its own; it is half of approach 1.

## 4. Behaviour

### 4.1 The ratio is rendered unitless

`LineHeight.renderHTML` keeps reading the stored attr (`138%`) and writes the
ratio: a percentage `N%` becomes `N / 100`, rounded to 4 decimal places and
written in shortest form (`138%` → `1.38`, `180%` → `1.8`, `240%` → `2.4`,
`115.2%` → `1.152`, not JavaScript's `1.1520000000000001`). A stored value that is not a
percentage (an absolute length pasted from elsewhere, kept by
`normalizeLineHeight`) is written unchanged: a fixed line height has nothing
to scale.

`parseHTML` already turns a unitless ratio back into the stored percentage
(`normalizeLineHeight`), so copy and paste between ddocs and the Split View
round-trip keep the stored value. Google Docs' own clipboard uses unitless
ratios, so pasting into it gets closer than before.

Applies to all three `LineHeight` types: `paragraph`, `heading`, `listItem`.

### 4.2 The strut size

For every non-empty `paragraph` and `heading` anywhere in the doc (top level,
list items, table cells, quotes, callouts, columns), the **strut size** is
computed from its inline content:

- **Voting content:** text nodes, except whitespace-only ones; inline atoms
  other than `hardBreak` (today `inlineMath`). `hardBreak` and whitespace-only
  text do not vote; they render at the strut size, as they do inside any
  styled span.
- **A text run's size:** its `textStyle.fontSize`, else the block's legacy
  `fontSize` attr. `''` counts as unset (`declaredValue` in
  `list-toggle/marker-font.ts`).
- **An atom's size:** its own `textStyle.fontSize` mark if it has one, else
  unset. An atom inherits the block's font size, so drawing the block smaller
  would shrink it; an unsized atom therefore blocks the rule (anti-goal 2).
- **Only absolute sizes vote:** `px`, `pt`, `pc`, `in`, `cm`, `mm`, `q`,
  compared through their fixed CSS ratios to px. Anything else (`em`, `%`,
  `rem`, keywords, `calc()`, `var()`, a value containing `;`, `{` or `}`) is
  unset.
- **Result:** when there is at least one voting item and every voting item
  has a size, the strut size is the
  smallest, written as that run's own value in canonical form (`12.0px` →
  `12px`; `9pt` stays `9pt`). When any voting item is unset, there is no strut
  size and the block renders exactly as it does today; so does a block with no
  voting item (only whitespace or `hardBreak`s). Ties keep the first.

Why the smallest: with a unitless ratio every inline box already contributes
its own size × ratio to its line. A strut no taller than the smallest text
never makes a line taller than its own text, which is the Google Docs rule.

Why "every item sized": text with no size inherits the block's size. Drawing
the block smaller would shrink that text too. An unsized run means 16px text
(or the heading's CSS size) is in the block, so today's strut is already right
for it.

Examples (the rule's unit tests):

| Block content | Strut size |
|---|---|
| all runs `10px` | `10px` |
| runs `10px` and `12px` | `10px` |
| runs `9pt` and `10px` | `10px` (9pt = 12px) |
| run `10px`, then unsized text | none |
| run `10px`, an unsized whitespace-only run, run `10px` | `10px` |
| run `10px`, `hardBreak`, run `10px` | `10px` |
| run `10px`, unsized `inlineMath` | none |
| legacy block `fontSize: 12px`, unsized runs | `12px` |
| legacy block `fontSize: 12px`, runs `10px` | `10px` |
| run `0.8em` | none |
| heading, all runs `14px` | `14px` |
| a single space, sized `10px` or not | none |
| `hardBreak` only | none |

Empty blocks are not handled here: the caret-marks decoration already draws an
empty stamped block at its stamp's font size (`caret-marks.ts`,
`emptyLineStyle`), which with the unitless ratio gives it the right height.
Typing into a stamped empty line, or deleting a line back to empty, hands the
block from one plugin to the other inside one transaction, so the view applies
both changes in one DOM update and the line never draws at the default size
in between.

**Nothing else on the block is sized from its font.** Checked in
`styles/editor.css` and `styles/index.css`: the editor's `p` and `h1`–`h6` gaps
are `rem` (`.ProseMirror > p`, `.ProseMirror h1`… outrank the `1.5em` on
`.ProseMirror > *`); quote, callout and list offsets sit on their own
elements, not on the block; the only `em` rule on a `p` is the
suggestion-list preview caret (`> p::after`), editor UI that should track the
text. The `em` heading margins in `.ai-preview-editor` belong to an editor
built from `aiWriterEditorExtensions`, which has no `LineHeight`, so the
plugin never runs there.

### 4.3 Editor: a display-only decoration

A ProseMirror plugin, owned by the `LineHeight` extension
(`addProseMirrorPlugins`) so every editor that has line height gets it: the
main editor, `PreviewDdocEditor`, version history and the export stage, in
both schemas.

- Puts a node decoration `{ style: 'font-size: <strut size>' }` on each block
  with a strut size. ProseMirror appends a decoration's style to the block's
  inline style, so it wins over the legacy `fontSize` attr (probed in jsdom,
  v1 and v2).
- Nothing is written to the doc.
- Upkeep as in `markerFontPlugin`: on `docChanged`, rescan only the top-level
  ranges from `changedBlockRanges(tr)` (exported from `marker-font.ts`; mark
  and attr steps included), diff fresh decorations against the mapped ones,
  and add or remove only the difference.
- The schema fork (`defaultExtensions({ schemaVersion })`) needs no `Flat*`
  counterpart: the plugin is not inside `createDBlockExtension`, and it walks
  every textblock in either schema.

### 4.4 Print

**Pages mode.** Pages print does not use `getHTML`: `buildPrintHtml`
(`extensions/pagination/print.ts`) serializes the doc with
`serializeWithBreaks` and a print schema, and passes per-block values measured
on the live editor through its `blockAttrs` channel (as `orderedListMargins`
does). Add one more provider: for each `paragraph` and `heading`, read the
inline `font-size` of its live DOM element (`view.nodeDOM(pos).style.fontSize`)
and, when set, pass `{ style: 'font-size: <value>' }`. `withAttrs` appends it
after the serialized style, so it wins over the legacy attr as on screen.
Reading the screen, not re-running the rule, makes print match the editor by
construction. Two facts it relies on, both checked: `paragraph` and `heading`
have no node view in either schema (v1's `dBlock` node view wraps them, but
`nodeDOM` of the paragraph is the `<p>` that carries the decoration, probed in
jsdom), and the editor renders every block, with no virtualization or
`content-visibility`, so `nodeDOM` is never null for a mounted doc.

The same provider also carries the caret-marks size of empty stamped lines,
which today print at the default size (pre-existing gap, closed as a side
effect). The legacy attr's size is already in the HTML; passing it again is
harmless. The provider runs only when the structure is unchanged
(`sameStructure`), like the others.

**Pageless print** (`handleContentPrint` without Pages, and its page-count
measurement root) gets the unitless ratio from 4.1 and nothing else. It has its
own print stylesheet with heading gaps in `em`
(`MAIN_DOCUMENT_PRINT_BASELINE`) and a measurement root whose `p` keeps the
browser's `1em` margin, so drawing a block smaller there would shrink its gaps
too (anti-goal 2). Large text is fixed there; small text keeps the floor. See
Known gaps.

### 4.5 Markdown with CSS

`styledBlockDeclarations` (`mardown-paste-handler/index.ts`) gates
`line-height` on `lineHeight !== DEFAULT_LINE_HEIGHT`, comparing the rendered
string with `'138%'`. Once 4.1 ships the rendered value is `1.38`, the gate
would always pass, and every block in the "Markdown with CSS" export and the
Split View pane would become raw HTML. Compare
`normalizeLineHeight(lineHeight)` instead. The emitted value may be the
unitless one; import reads it back to the same stored value.

## 5. What does not change

- Storage: `lineHeight` stays `138%` and friends in the Y doc; the menu reads
  and writes the same values; no migration.
- ODT export (reads no line height, `PARAGRAPH_SPACING.md`), docx import
  (writes a percentage, parsed as today), plain text and plain Markdown.
- HTML export gets the unitless ratio, which fixes large text there, but not
  the strut (it has no decorations). Accepted, as for list markers.
- Paragraph spacing, block gaps, alignment.

## 6. Tests

Per the repo conventions: each names the bug it catches, literal expected
values.

- **renderHTML** (`line-height.test.ts`): `138%` renders `line-height: 1.38`,
  `240%` renders `2.4`, `24px` renders `24px`; pasting `<p style="line-height:
  1.38">` stores `138%`. Catches a regression to a percentage, which brings
  back the inherited fixed height.
- **Rule** (pure function): every row of the 4.2 table. Catches a block
  drawn smaller than unsized text, or a mixed block not using the smallest.
- **renderHTML precision:** `115.2%` renders `1.152`. Catches float noise in
  the inline style.
- **Editor DOM**, v1 and v2 (`makeEditor`-style with a mounted element): set
  10px over a paragraph → its `<p>` style carries `font-size: 10px`; type
  unsized text in it → the decoration is gone; undo → back; a heading; a
  paragraph in a table cell and in a list item; no doc change and no Yjs
  update from the plugin; on a line stamped 10px, type a character, then
  Backspace it: the `<p>` carries `font-size: 10px` after each transaction. Catches stale decorations and schema-specific
  misses.
- **Pages print:** with a mounted editor holding a 10px paragraph, a mixed
  paragraph with unsized text, and an empty line stamped 10px, the
  `serializeWithBreaks` output gives the first and third `<p>` a
  `font-size: 10px` and the second none. Catches print drawing lines at a
  different height than the layout measured, which misplaces page breaks.
- **Markdown:** a block with the default line height is not emitted as raw
  HTML; a block with `180%` is, and importing that output stores `180%` again.
  Catches 4.5 and a unitless value that does not round-trip.

## 7. Manual QA

In the demo, v1 (`?v1=1`) and v2:

- The ticket: a long paragraph at 10px; lines are clearly tighter than 16px.
- 36px paragraph; lines no longer touch.
- One paragraph with a 10px run and a 24px run on different lines; each line
  is sized by its own text.
- 10px text with an inline math formula unsized: unchanged from today.
- Pages mode with a page of 10px text and a blank line stamped 10px: screen
  page count equals the printed PDF's, and breaks land on the same lines.
- Read-only v2 doc with a heading whose text is 14px: the collapse controls
  sit centred on its first line.
- Suggestion mode: a suggested insertion inside 10px text previews at 10px.
- Copy a 10px paragraph into Google Docs: its line spacing stays 1.15.

## 8. Known gaps

- **Empty lines after a range size change.** Select All → 10px does not stamp
  empty paragraphs (range font commands do not write `caretMarks`, probed;
  `FORMATTING_INHERITANCE.md` §6 keeps them unchanged), so blank lines between
  shrunk paragraphs stay 22px tall. Follow-up ticket (9).
- Pageless print, HTML export and presentation mode get the ratio but not
  the strut: large text is fixed, small text keeps today's line floor (4.4).
  Print is due for a rework; this stays out of it.

## 9. Decided

- **Empty lines after a range size change** stay out of this change (8,
  first bullet). Stamping them is a document write and a change to the
  `FORMATTING_INHERITANCE.md` contract; it gets its own ticket, once this
  ships, if users hit it. Agreed in spec review.
