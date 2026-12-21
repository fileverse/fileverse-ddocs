# Print and PDF (TEC-3160)

Status: shipped in 7.3.2. Every print and PDF path of the editor and of the headless export hook takes its page breaks from one Pages layout: the open editor's, or an off-screen copy of the tab (the "export stage"). The output is the browser's print dialog. A PDF file without the dialog (TEC-3162) is deferred; what was learned about it is in Appendix A. Read `docs/PAGES_MODE.md` first: this builds on its layout engine and its print path.

**Decision** marks a rule the user decided; do not change one without asking.

## 1. Intent

Every PDF and printout goes through `window.print()`. Before this work the result depended on the path: a Pages doc printed from the open tab broke where the screen does, but the same doc from the folder view, or any tab but the open one in an all-tabs export, had no layout to take breaks from, so the browser chose them and printed in the system font. A Pageless doc printed with a stylesheet of its own and did not look like the editor. Now every path gets the layout the Pages engine produces, whether or not the doc is open.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Every printout of a doc, with or without the doc open, for any tab, uses the layout the Pages engine produces. For a Pages doc that is the layout of the open tab.
2. A Pageless doc prints as Pages mode would lay it out on the paper it stores, A4 when it stores none (decision). Its on-screen rendering does not change.
3. The font comes from the doc's saved styling, not from an open editor.
4. Output is light (dark text on white paper) whatever theme is on screen. Printing the canvas colour set in the doc's own styling is TEC-3439.
5. A folder-view export and File ▸ Print of the same Pages doc give the same pages.

**Non-goals**

- A PDF file without the print dialog (TEC-3162, deferred, decision). Export ▸ PDF opens the dialog.
- Hanging indents (TEC-3253). Blank lines are kept (`PAGES_MODE.md` §4.3).
- Headers and footers.
- Markdown, HTML, ODT and text exports, and presentation-mode print (`handlePrint(slides)`).
- The footer's page estimate outside Pages mode (`createPageCounter`). It uses the old print sheet and can be far from the printed count (TEC-3433).

**Anti-goals** (a change that does any of these is wrong, even if the printout is right)

- **Any visible change to the live editor during a print or export** (decision, "under no circumstance"): no theme flash, no background change, no scroll, focus, selection or layout change. Checked by §6.3.
- Document content leaving the device (decision).
- A Yjs write of any kind.
- A new runtime dependency.
- A silent return to browser-chosen breaks. If the layout cannot be built, the print fails visibly and reports it (§5.5).

## 3. Constraints

- `DdocEditor` supports one instance per page (AGENTS.md, Layout contract). Several bare Tiptap `Editor`s on one page are normal (the tab cache keeps four).
- Nothing in AGENTS.md's ddocs.new integration list may change name or shape; this work only added to it (§5.6).

## 4. Approaches

Where the layout comes from when there is no laid-out open tab:

| Layout source | Outcome |
| -- | -- |
| The live editor's DOM | Exists only for the open tab with Pages active. Used for that case (§5.3). |
| The print host's static HTML (`mountContentPrintHost`) | No ProseMirror view, so the Pages engine cannot place breaks in it. It is the input to browser print. |
| A hidden iframe | Rejected: package code that uses the global `document` and `window` would silently read the wrong document. |
| **An off-screen, inert editor in the same document (the export stage)** | **Picked.** The same extensions, CSS and Pages engine as the screen, in a subtree of its own. |

## 5. Design

### 5.1 Pipeline

```
open tab, Pages active, no pending
suggestions ──────────────────────────► live editor + its placement ──┐
                                                                      ├─► buildPrintHtml ─► handleContentPrint ─► print dialog
everything else ─► Y.Doc fragment ─► export stage + its placement ────┘
                   + styling, fonts
```

Print is flat HTML plus forced breaks (`PAGES_MODE.md` §4.3). Every path has a placement to give it.

### 5.2 The export stage

A Tiptap editor mounted off screen and made inert, laid out exactly as Pages mode lays out an open tab (`package/export-stage/`, `mountExportStage`). Nothing in the folder is exported from `index.ts`.

- **Content**: the tab's `Y.XmlFragment` converted with `yXmlFragmentToProsemirrorJSON`. The stage never reads a live view. The print path reads two things from the open editor for it: the state each Mermaid block shows and the height of each tweet (§5.3).
- **Extensions**: the set the tab editor uses without Collaboration, built with inert callbacks so a stage never calls the live outline, error or comment callbacks: `buildTabExtensions(deps, null)` (exposed as `buildStageExtensions`) for in-editor paths, `buildHeadlessStageExtensions` (`stage-extensions.ts`) for the headless hook. It is rendered through React (`EditorContent`), so React node views render as on screen. The stage supplies the contexts they read (editor context, zoom at scale 1, comment store, editor width) with inert values.
- **It renders what the owner's editor shows.** Some node views draw differently when the editor is not editable (a code block drops word wrap and line numbers). Paper cannot scroll, so the owner's rendering is the reference: the stage's editor is editable, and its host's `inert` attribute keeps anyone from reaching it. Print reads only the stage's placement, never its DOM.
- **Host** (`stage-host.ts`): one element appended to `document.body` and marked `data-ddoc-export-stage` (`STAGE_HOST_ATTR`). Never painted, never focusable, out of the accessibility tree (`aria-hidden`, `inert`), `pointer-events: none`, adding nothing to any scroll area. It must be laid out (not `display: none`), because the Pages engine measures it.
- **Nothing leaves the host.** A node view must not write outside its editor's root: when its editor's element is inside a stage host, it appends there. The table row attaches its hidden controls when a row is first hovered, so an editor nobody sees adds nothing to `body`. Mermaid measures a diagram in a temporary element on `body` unless given one, so a stage's node views and print's `renderMermaidBlocks` render into a scratch element inside the host. The stage's editor is created with an element already under the host, because Tiptap 3.34 builds node views once in a detached element before `EditorContent` moves them.
- **It never edits its document.** A stage-only plugin refuses every doc-changing transaction. Without it the v1 `TrailingNode` appends an empty block and the stage's doc is one block longer than the tab's.
- **Width**: a fixed 1280px root with the container-query class the live root uses and the root's `--ddoc-page-text-h` (media is capped to the page with it), so content rules resolve as on a desktop whatever the window is. Node views that ask for the editor's width in JS get the same number through `EditorWidthContext`; without it they read the window. A phone therefore prints the same pages as a laptop. Pages content must not depend on editor width at or above 1024px.
- **Pages engine**: `setPagination({ enabled: true, running: true, pageSetup, orientation, zoom: 1 })`, then `storage.pagination.flush()` for the placement. The page setup is the doc's own paper and orientation, A4 portrait when it stores none (`resolveStagePageSetup`). The stage does not use `isPagesActive`: that gate is about the live editor's width.
- **Styling**: `documentStyling.fontFamily` and `customCSS` (sanitised and scoped to the host, `sanitizeCustomCss`) apply as on the live canvas. Theme colours are the print host's job (`readLightThemeTokens`, `PAGES_MODE.md` §4.4); colours do not move a line.
- **Inputs beyond content**: the image fetchers (`ipfsImageFetchFn`, `fetchV1ImageFn`), so secure images take their real height.
- **Ready** (`stage-ready.ts`) means: the doc's fonts are loaded (`ensureLoaded` per family, `document.fonts.ready`, and `document.fonts.status` not `loading`), images have decoded or failed, no node view still marks itself pending, and the Pages engine reports the same placement on two checks 100 ms apart. Each check forces a layout pass (`flush({ force: true })`), so a hidden tab cannot return a stale placement. Each wait has a timeout that fails the print with a named stage (§5.5).
- **Late node views mark themselves.** A node view whose height can change after the mount sets `data-ddoc-pending` while it waits (a secure image before its fetch resolves, a Mermaid block until its diagram or error arrives). A tweet never waits (§5.3). A secure image that can never load sets `data-ddoc-load-failed` and shows "Failed to load image" with Retry, in the live editor too (decision); readiness then fails with stage `images`.
- **Mermaid**: a stage takes `mermaidViews: { blocks?, fallback }`: `blocks[i]` is the view (`'source'` or `'preview'`) of the doc's i-th Mermaid block in document order. The views sit in a store keyed by the stage host (`stage-mermaid-views.ts`), set before the editor is created and before each swap. Inside a stage the code-block node view derives its view from that store and its index on every render, because ProseMirror may keep a node view across `setContent`. A block whose code fails to render shows its source and the error. Tweet heights use the same shape (`stage-tweet-heights.ts`).
- **Teardown**: the editor is destroyed and the host removed, also on failure or when the `signal` given to `mountExportStage` aborts. `stage.setContent(json)` swaps the document in one transaction the no-edit plugin lets through, then waits for readiness again. These fail as `stage-mount`: content that does not fit the schema (Tiptap's content check is on), a `schemaVersion` that does not match the extensions, a swap another plugin refused, and a node view that throws on render. A tab with no content becomes the schema's empty document, so it prints.

For a Pages doc the stage's placement equals the live editor's: same page count, same page starts. The stage check (§6.2) holds that.

### 5.3 Print

`printTabThroughLayout(editor, options)` (`export-stage/print-tab.ts`) prints the open tab. Cmd/Ctrl+P (`printTab`, `use-tab-editor.tsx`), Export ▸ PDF for the current tab (`exportTabAsPdf`, `editor-utils.tsx`), toolbar Print (`useDdocExport`'s `printCurrentTab`) and the handle's `printCurrentTab()` all call it. In-editor paths find the tab's print inputs in the per-editor registry in `extensions/pagination/print.ts` (`setPrintInputs`).

`printAllTabsThroughLayout(editor, { tabs, ydoc, format })` (`export-stage/print-all-tabs.ts`) prints every tab as one job. `useDdocExport` calls it for Export ▸ PDF ▸ All tabs (format `pdf`) and for the toolbar's Print ▸ Print all tabs (its `printAllTabs`, format `print`, "Preparing to print ..."); the editor handle's `printAllTabs()` calls it with `print` too. The toolbar's Print is a submenu (Print current tab, Print all tabs) only when the doc has more than one tab; Cmd/Ctrl+P always prints the open tab. A host menu makes the same choice with `useTabCount(liveEditor)`, exported from the package index.

**The layout-source rule.** `layoutSourceFor(editor, inputs)` returns `'live'` when the doc's `pageSetup.mode` is `pages`, Pages is active in the open editor and `hasPendingSuggestions(editor)` is false. Every other case returns `'stage'`.

| Path | Layout source |
| -- | -- |
| Open tab with Pages active and no pending suggestion | The live editor and its placement. It shows no progress and opens as fast as a plain print. |
| Open tab otherwise: a Pageless doc, an editor under 1024px, Split View, version history, a tab with a pending suggestion | The stage. |
| All-tabs print: the open tab | As the two rows above. |
| All-tabs print: every other tab | The stage, one tab at a time, content swapped with `setContent`. Each tab and each tab-title page starts a new page. |
| Headless hook (`useExportHeadlessEditorContent`, the folder view), current tab and all tabs | The stage. |

**The job runner.** `runPrintJob` (`print-job.ts`) runs every print and PDF export the package starts, one at a time.

- It takes a `build(signal)` that returns the print HTML and options, ends in `handleContentPrint`, and returns `'printed'`, `'busy'`, `'failed'` or `'cancelled'`.
- A job already running makes the next request return `'busy'`. Nothing is shown and nothing is reported (decision).
- It starts the 60 s export watchdog and stops it just before the print dialog opens: `requestAnimationFrame` pauses in a hidden tab, and a parked dialog is not a hang.
- With `showProgress` it shows the progress element and waits until it has painted (two frames, with a 100 ms timer behind them) before `build` starts, so the main-thread block of a large stage never lands on an unchanged screen.
- An abort of the caller's `signal` ends the job as `'cancelled'`, with no toast and no report. In the editor the signal is aborted by the editor's `destroy` event. A tab switch does not destroy the tab's editor, so the job prints the tab that was asked for.
- Any other failure runs the failure path of §5.5.

**The build.** `buildPrintDocument` (`print-document.ts`) takes parts: `live` (an editor and its print inputs), `stage` (a tab's JSON, its Mermaid views and tweet heights) and `html` (a tab-title page). It mounts one stage for the first stage part, reuses it for the others, destroys it when done, and joins the parts with a forced page-break block (`PRINT_PART_BREAK`). A print stage allows 30 s for a tab's images (decision; `STAGE_TIMEOUTS` keeps 8 s). The print options come from the first live part, else the first stage part. With no editor on the page, the stage's teardown removes Tiptap's base style (`white-space: break-spaces`, ligatures off), so the build returns that style text as `options.baseCSS` and `mountContentPrintHost` adds it only when the page has no `style[data-tiptap-style]`.

`stageSourceFor` builds the stage's source for an in-editor print: the schema version from the editor's schema, the extensions from `inputs.stageExtensions()`, the doc's font, the page setup and the image fetchers. It passes no custom CSS (§10).

**The progress element.** `showExportProgress(text)` (`progress.ts`) puts a floating `div[data-ddoc-export-progress]` with `role="status"` on `body`. It shows for every PDF export and for any print that needs a stage: "Exporting PDF file ..." or "Preparing to print ..." (decision). It is the one visible addition a print makes, and it sits outside the editor.

**A Pageless doc** prints through the Pages print CSS on the paper and orientation it stores, so switching a doc between Pages and Pageless does not change its printout. It gains 1 inch margins and the editor's fonts and spacing.

**No page numbers** (TEC-3487): print adds no `@page` margin box. Chrome drew `@bottom-right { content: counter(page) }` and its "Headers and footers" checkbox cannot remove it, which broke strict formats such as APA; Firefox and Safari never drew it.

**Mermaid** (decision): a print shows each block in the state the screen shows it.

| Print | Each Mermaid block prints as |
| -- | -- |
| Layout from the live editor | The state the live block shows (`PAGES_MODE.md` §4.4). |
| Open tab, layout from a stage | The state the matching live block shows, in document order: `{ blocks: readMermaidViews(editor), fallback: 'preview' }`. |
| The other tabs of an in-editor all-tabs print | The state the editor opens a block in: `'preview'` when the open editor is in preview mode (`PrintInputs.isPreviewMode`), else `'source'`. |
| The headless hook | `'preview'` for every block, as a read-only viewer shows the doc. |

A rendered diagram that carried print attributes is wrapped in a `div` that keeps them, so a diagram that opens a page keeps its break.

**Tweets** (decision): a tweet prints as a bordered box with its link inside, underlined and clickable. The box is as wide as the text and as tall as the card the editor shows. No print asks the tweet API for a card.

| Print | A tweet takes |
| -- | -- |
| Layout from the live editor | The height of its box on screen: the card, or the loading or failure box if that is what shows. |
| Open tab, layout from a stage | The same height, read from the open editor in document order (`readTweetHeights`) and passed with the stage part. The stage shows the link in a box of that height. |
| No editor shows the tweet (the folder view, the tabs not open in an all-tabs print) | The box around one line of link (74px). |

`buildPrintHtml` reads each tweet's box from the layout it prints and writes it on the block as `--ddoc-tweet-h`; the print schema wraps the URL in an anchor, and the print sheet draws the box (24px padding, 1px border, inside the reserved height).

**Also true.**

- No path prints `editor.getHTML()` or falls back to browser-chosen breaks when the layout cannot be built (decision).
- The Pageless print sheet (`CONTENT_STYLES`, section splitting) is not used by the editor's own paths. `handleContentPrint(html)` stays exported with its old behaviour for a consumer that passes raw HTML.
- `buildPrintHtml` throws a stage `images` error when image embedding changes the document's size while a placement is in use, because the breaks no longer fit.
- Print shows the clean document (decision): pending suggestions take no space on paper. Their inline widgets take space on screen, which is why such a tab takes its layout from the stage.
- A failed image prints at the height the screen shows (`failedMediaHeights`, `--ddoc-failed-media-h`); Firefox would otherwise print it as a square of its width.
- Presentation-mode print (`handlePrint(slides)`) is unchanged.

### 5.4 Themes

Every path prints through the Pages print host, which carries the light colour tokens whatever theme class sits above it. The print sheet also sets `background: #fff !important` on `html, body` under print media: it sets `print-color-adjust: exact` there, so the app's dark `body` would otherwise print wherever the print root does not reach. The non-Pages sheet of `handleContentPrint` has that defect and is unchanged: its output is pinned byte for byte (`PAGES_MODE.md` §2).

### 5.5 Failure

- A failed print or PDF export does three things (decision): it logs the error, shows a toast, "Couldn’t prepare the document for printing. Please try again." (`PRINT_FAILED_TOAST`), and calls `onExportError(error, { format, stage })`. `printCurrentTab()` and `printAllTabs()` also reject with the error; every other entry point resolves.
- `stage` is the `ExportStageError`'s own: `stage-mount`, `fonts`, `images`, `layout` or `timeout`. For any other error it is the job's fallback: `pages-build` (a single tab), `all-tabs:pages` (the editor's all-tabs PDF and print) or `headless:pdf`. A failure of `handleContentPrint` after the build is reported as `print`. The 60 s watchdog reports `timeout:<stage>`, so a job that passes 60 s and then fails is reported twice.
- A cancelled job reports nothing.

### 5.6 Public surface

All additive.

- `HeadlessEditorExportOption` (the argument of `exportContent`) has five options beyond `pageSetup` and `orientation`. The folder view mounts no editor, so it carries everything the stage needs:
  - `fontFamily?: string`: the doc's base font.
  - `fonts?: FontDescriptor[]`: the font catalog, registered before the stage loads fonts.
  - `customCSS?: string`: the doc's custom CSS; the stage and the print host apply it, sanitised and scoped.
  - `ipfsImageFetchFn` and `fetchV1ImageFn`: how secure images are fetched. A doc with secure images printed without them fails with stage `images`; it does not print with wrong heights.
- The headless PDF reads its content from a second `Y.Doc` that no editor is bound to (current tab, and all tabs through `useDdocExport`'s `headlessPdf`). The session editor, which the other formats use, has the v1 schema and rewrites the fragments of its own `Y.Doc` in that schema a moment after `setContent`, so a v2 doc read from it fails. The second doc and the stage's extension set are built when a PDF is first asked for, inside the print job, and destroyed with the session. Content stored as JSON has no Yjs state, so its copy is taken from the session doc.
- The headless hook's `onExportError` takes the editor's `(error, context)` shape. Non-PDF failures and the watchdog reach it too (decision), with `{ format, stage: 'current-tab' | 'all-tabs' }`. Without a handler a non-PDF failure propagates.
- Closing the export modal does not cancel an export (decision): closing and starting an export are the same event in `DdocExportModal`. Unmounting the hook does: it aborts the session's signal and destroys the session's `Y.Doc`.
- `PreviewDdocEditor` (version history, the blog preview) registers print inputs like `DdocEditor`, with `isPagesActive: false`.
- `DdocEditorPrintHandle = { printCurrentTab: () => Promise<void>; printAllTabs: () => Promise<void> }` is exported from `@fileverse-dev/ddoc/types`. `DdocEditor`'s ref is not declared with it yet.
- `ContentPrintOptions` (`utils/handle-print.ts`) has `customCSS` and `baseCSS`.
- ddocs.new: the folder view passes the doc's font, the catalog, its custom CSS and both image fetchers; every viewer that can print passes `onExportError`; the menu's print action does not report a rejected `printCurrentTab()` itself, because `onExportError` already does.

### 5.7 Performance

Headless Chrome, v2, A4, width 1280: a 15-page doc stages in about 160 ms with no task over 61 ms. A 50,000-word, 179-page doc stages in about 620 ms with one main-thread task of about 520 ms. That block is accepted (decision) because the progress element paints first (§5.3).

## 6. Verification

### 6.1 Tools

Both scripts drive headless Chrome against the demo (`cd demo && npx vite --port 5174`). Do not edit a file under `package/` while one runs: the demo reloads and a case fails.

- **Stage check**: `node scripts/stage-check.cjs` runs `window.__ddocPages.stageCheck()` (also the "Stage check" button in the demo's Pages panel, for any browser by hand). It lays the open tab out again on a stage and compares it with the live editor.
- **Print check**: `node scripts/pages-print-check.cjs <dir> --stage` prints through `Page.printToPDF` and reads each PDF back with pdf.js, line by line.

### 6.2 Gates

Rerun both when the Tiptap version or the Pages engine changes.

**Stage check.** 12 fixtures × v1/v2 × A4/Letter (landscape for 01 and 04) × light/dark × editor widths 1024/1280/1600. `--only 06,12 --mermaid preview` reruns the two Mermaid fixtures with their blocks switched to diagrams; `--zoom 1.5` runs with the zoom layer scaled. A case passes when:

- the page starts and the doc size are equal, and no top-level block differs in content height by more than 0.5px;
- the recorder of §6.3 is clean, from before the mount until 500 ms after the stage is destroyed;
- the live editor's `.ProseMirror` rect, its scroller's `scrollHeight` and `scrollTop`, and its own placement read the same before and after;
- no Yjs update fired (`ydoc.on('update')`; a state vector does not show a write that only deletes).

**Print check.** Per fixture and schema, at A4 and Letter, the live print, the stage print and the tab print (built as `printTabThroughLayout` builds it) must have the same lines on every page, with Mermaid in both states on fixtures 06 and 12. It also checks that a Pageless doc equals the fixture's Pages print on the paper it stores (A4 and Letter); that the print host's and the paper's computed colours under print media are the same in light, dark, the four ddocs.new colour themes and with a custom `canvasBackground`; that custom CSS gives the same pages on every path; that a catalog font is embedded on every path; and, with the tweet API blocked, that a tweet's printed box has the editor's height on every path with no request for a card.

Browsers: Chrome runs both. Firefox has run the stage check only (through same-origin iframes of the demo sized to the editor width; the window must stay visible or its timers are throttled). Safari ran the stage check by hand before the print paths were built and has not been run since.

### 6.3 The no-visible-change test

`package/export-stage/visible-change.ts`. While a stage is mounted and a print is prepared, a `MutationObserver` on the document records every attribute and child-list change outside the stage host and the print host, and a layout-shift observer runs. It passes only if both record nothing, the live editor's scroll position, selection and focused element are unchanged, and any `<style>` added has selectors scoped to those hosts or to `@media print`. A host is an element that was one when recording started or that arrived on `body` already marked. Scroll, focus and selection also fail on any event between start and stop, so a move that returns is caught.

What a `MutationObserver` cannot see: CSS rule changes (`insertRule`, `adoptedStyleSheets`), `document.fonts.add`, shadow roots and iframes, and a caret inside an `<input>` or `<textarea>`.

### 6.4 Unit tests (vitest)

- `export-stage/export-stage.test.tsx`: mount, teardown on failure and abort, `setContent`, the no-edit plugin.
- `export-stage/stage-ready.test.ts`, `stage-host.test.ts`, `stage-page-setup.test.ts`, `stage-extensions.test.ts`, `progress.test.ts`, `visible-change.test.tsx`: one module each.
- `export-stage/print-job.test.ts`: busy, cancel, the progress paint, the watchdog, the failure path.
- `export-stage/print-tab.test.ts`: the layout-source rule and `stageSourceFor`.
- `export-stage/print-document.test.ts`: the parts, and a build through a real stage.
- `export-stage/stage-mermaid-views.test.tsx`, `extensions/code-block/components/code-block-mermaid-stage.test.tsx`, `extensions/code-block/render-mermaid-html.test.ts`: Mermaid views in a stage and in the print HTML.
- `extensions/twitter-embed/tweet-stage.test.tsx`: a tweet in a stage shows its link at the given height and does not fetch.
- `extensions/pagination/print.test.ts`, `utils/handle-print.pages.test.ts`: the print HTML and the print sheet.
- `hooks/use-ddoc-export.test.tsx`: the all-tabs parts, in the editor and headless.
- `hooks/use-export-headless-editor-content.test.tsx` and `.print.test.tsx`: the hook's PDF path; the second runs the real job, build and stage on v1 and v2.
- `preview-ddoc-editor.print.test.tsx`, `hooks/use-tab-editor.test.ts`: print inputs and `printTab`.
- `components/secure-image-v2.test.tsx`: a secure image marks itself pending while its fetch runs.
- `extensions/supercharged-table/extension-table-row/table-row.test.ts`: a row adds nothing to `body` until it is hovered.
- `extensions/resizable-media/resizable-media-node-view.test.tsx`: an image load event after unmount is ignored.
- `extensions/pagination/index.test.ts`: `flush({ force: true })` runs a pass when none is pending.
- `utils/helpers.test.ts`: `extensionsWithoutCollaboration`.
- `demo/src/pages/stage-fixtures.test.tsx`: mounts every Pages fixture in a stage and fails when a node view writes outside the host. `demo/src/pages/stage-check.test.ts`: the stage check's own comparison.

The custom-CSS sanitiser returns an empty string under jsdom (a detached document has no style sheet), so unit tests of custom CSS mock it; only the print check runs the real one.

### 6.5 What the checks do not cover

- The headless hook does not run in a browser check. Through M1 the demo had a stand-in for ddocs.new's folder view and the print check printed through it; it was removed once ddocs.new had the real wiring. The hook's unit tests and the manual folder cases (TEC-3408) cover it.
- The print check's tweet case runs on the failure box, not a real card.
- Colours are read from computed styles under print media, not from the PDF.
- No fixture holds a secure image, a failed image or a pending suggestion; the demo has no encrypted images and no suggestion support.
- The print check is portrait only. Landscape is covered by the stage check.
- The in-editor all-tabs print is covered by unit tests only.
- The print dialog cannot be driven by a script: every entry point, a narrow window, Split View, version history and a failure toast are manual cases (TEC-3408).
- A React context that falls back to the window, as the editor width did, cannot show in the stage check: it runs at 1024px and above, where the window and the stage agree.

### 6.6 Harness notes

- The stage check gives every CDP call a 120 s timeout, after a run hung on one.
- Rare harness flakes pass when the case is rerun alone with `--only`: a demo page that never became ready, and a CDP evaluation that returned no result (`reading 'exceptionDetails'`).
- The PDF reader sorts text by position and ignores whitespace and debug markers when it compares lines: Chrome can emit a run out of reading order.

## 7. Milestones

M0 (the stage), M1 (print through the stage) and M2 (ddocs.new wiring) shipped together in 7.3.2. The work closed TEC-3160's acceptance, TEC-3076 (spacing matches the editor), TEC-2988 (appearance), TEC-3385 (non-white themes) and the blank-lines half of TEC-3253.

## 8. Left to the builder

Nothing open.

## 9. Open questions

None in this scope. The questions that belong to the deferred download are in Appendix A.5.

## 10. Known gaps

- Export ▸ PDF opens the print dialog (TEC-3162, deferred).
- The footer's page estimate outside Pages mode can be far from the printed count (TEC-3433).
- The paper is always white; a canvas colour set in the doc's styling does not print (TEC-3439).
- Safari has not been run for the print paths, and the print check (the PDF compare) runs in Chrome only.
- A viewer's printout follows the owner's rendering, so it can differ from the viewer's own screen where a code block has word wrap or line numbers on.
- A code block with word wrap off cuts a long line at the block's edge, where the screen scrolls. Wrapping it in print would change the block's height, so the screen layout would have to wrap too.
- A browser that fails the container-query safety check resolves the stage's breakpoints from the window, so a narrow window there may lay out differently.
- A default ddocs.new doc is in the operating system's font (Appendix A.3), so the same Pages doc can paginate differently on two operating systems. Print is correct on each device.
- Version history in ddocs.new passes no document styling to `PreviewDdocEditor`, so it prints on A4 in the default font.
- **`printCurrentTab()` both rejects and calls `onExportError`** (§5.5), so a consumer that reports in both places logs one failure twice.
- **A second print request while a job runs is ignored without a message** (`'busy'`, §5.3).
- **Each stage print fetches and decrypts every secure image twice**: once for the stage's node views, then again in the embed step of `buildPrintHtml`.
- **The progress element is `absolute` on `body`**, so on a host page that scrolls it can sit off screen.
- **Custom CSS is scoped one class higher in the stage and the print host** (`[data-ddoc-export-stage] .ProseMirror.ProseMirror`, `.ddoc-print-host .ProseMirror.ProseMirror`) than in the live editor (suspected; no doc known to be affected): a rule that relies on specificity can win on screen and lose on paper.
- **Custom CSS on in-editor stage prints.** `stageSourceFor` and `PrintInputs` carry no `customCSS`. A stage built for an in-editor print gets the author's CSS only because `DdocEditor` injects it as a global style (`.ProseMirror.ProseMirror`). If that injection is ever scoped to the editor's root, those prints lose it. The headless hook passes it explicitly.
- **The strict content check on raw fragments** can fail a tab that the live editor would silently repair (suspected). The failure is reported as `stage-mount`; its `cause` names the node.
- **The live print path renders Mermaid on `body`.** A print from the live layout that shows a diagram runs `renderMermaidBlocks` with no container, so mermaid adds and removes its temporary element on `body` during the build. Only stage prints render inside the stage host.
- **A new async node view must mark itself.** Readiness waits only for images, fonts and node views that set `data-ddoc-pending`. A node view whose height arrives after a fetch or a lazy import and sets no marker can settle on its placeholder's height. When one secure image has failed and another is still pending, the failure shows only after the images timeout.
- **`setContent` called twice at once** can resolve out of order, and after a swap whose settle fails `stage.placement` still holds the previous placement. Callers destroy the stage on failure and call it one at a time.
- **Pending suggestions.** Nothing checks that the print HTML carries no suggestion content. Suggestions are decorations over the document and the print copy is built from the document, so it should not.
- **Tweets.** A tweet's reserved height is the one the open editor shows at its own width, so a narrow editor reserves a taller box than a wide one. A print with no editor on the tweet reserves only the box around the link, so the same doc can take fewer pages there than from the editor.
- **A Mermaid block left in source whose code does not parse** shows its error box about 400 ms after the stage mounts, with no pending marker, so the breaks after such a block can differ by its height.
- **Only the open tab's Mermaid toggles are read.** Every other tab of an in-editor all-tabs print uses the state the editor opens a block in, even when that tab's cached editor shows a block toggled the other way.
- **Presentation mode** on a Pages doc in a window 1024–1025px wide loses the narrow 16:9 iframe rule: `editor.css` forces iframes to 16:9 at 1025px and below, those rules do not match inside a Pages root (the live editor's width would otherwise leak into its Pages layout), and the presentation overlay sits inside that root.
- **`TrailingNode` (v1)** appends an empty block to any editor built with its content in place. `getTemporaryEditor` and the headless editors are built that way, so v1 exports of other formats may carry a trailing empty block. It stays as it is (decision): fixing it would change their output. The stage refuses doc changes and is unaffected.
- **Import order.** `FONT_SIZES` is imported from `utils`, `IMG_UPLOAD_SETTINGS` lives in `utils/img-upload-settings.ts` and `TAB_EDITOR_ATTRIBUTES` in `utils/tab-editor-attributes.ts` (both re-exported from their old homes), because the print code is imported from the editor's click paths and `editor-utils` and `default-extension` otherwise reach each other. No import cycle may pass through `export-stage/`.

## Appendix A. A PDF file without the dialog (deferred)

Kept so the deferred decision starts from what is known. Nothing here is in scope.

### A.1 Decisions that stand

- Text must be sharp at any zoom and links must work; raster pages are rejected (decision).
- The document never leaves the device; no render service (decision).
- If a file is built by measuring the browser's layout, the writer is our own on PDFKit, not dompdf.js (decision).

### A.2 The routes

| Route | For | Against |
| -- | -- | -- |
| Stay on the print dialog | The browser's own PDF engine: every font, script and embed works. Proton Docs does this. | No file without the dialog. |
| A second layout engine fed from the document (Typst in WASM as BlockNote does now, react-pdf as Standard Notes does, pdfmake as AFFiNE's flagged exporter does) | Always produces a file, also from the folder view; needs no stage and no screen fonts, because it substitutes its own. | Its pages never match Pages mode, custom CSS is not honoured, every block type needs a mapping, and it brings megabytes of WASM or fonts. |
| Our measured writer: read each line's position from the stage and write it with PDFKit | Matches the screen exactly (A.4). Its failure mode is falling back to the dialog, never wrong output. | The largest build, and conditional: it must decline a doc whose fonts it cannot embed. |

No open-source editor found does the third. Others checked: Outline (server-side Gotenberg), Docmost (a server render page, inferred), Tiptap's own export (paid cloud service), CryptPad (ONLYOFFICE's converter as WASM), Plate (raster, removed September 2026), Edentext (raster plus a text layer).

### A.3 Facts that decide the measured writer

- A PDF can embed only fonts whose files can be fetched. System fonts cannot be embedded.
- A default ddocs.new doc renders in the system font, not Inter: `providers/document-style-provider.tsx` passes `styling.fontFamily` only when the font is not Inter, and `app/globals.css` sets `body { font-family: system-ui, … !important }`. The writer would decline most docs unless that changes.
- ddocs.new's catalog is static woff2, Latin subset, weights 400 and 700, no italics. Cyrillic, CJK and Arabic text falls back to system fonts on screen and cannot be embedded.
- Code blocks compute to `ui-monospace` (the node view's `font-mono` class wins over `editor.css`).
- PDFKit could not embed the catalog's woff2 directly; it needs decoding to TrueType.
- A capture must never restyle the live editor (the anti-goal in §2), so it has to read the stage.

### A.4 Spike evidence (2026-11-25; the spike code is deleted)

The spike read line rects from the live Pages DOM in the demo, wrote PDFs three ways, read them back with pdf.js and compared every text item with the DOM. Fonts: ddocs.new's Inter 400 and 700, decoded to TrueType.

| | Own writer (PDFKit 0.21) | dompdf.js 2.0.8 | dom-to-svg + jsPDF |
| -- | -- | -- | -- |
| x and y drift vs the browser | 0 px on every run (Chrome, Firefox 154 and 160) | 0 px x, 1.2 px y | far off on many items |
| Width drift per line | 0 px Chrome; 0.2 px p95 Firefox | 0.5 px median, 1.8 px p95 | up to 3 px, text lost |
| Synthetic italic | yes | no | not checked |
| 30 pages | 37 ms, 57 KB | 79 ms, 48 KB | 297 ms, 42 KB |

Other findings: link annotations worked and were clicked in Chrome's viewer; text was sharp at 500% and selectable; with `white-space: break-spaces` a line's trailing space has its own client rect, so rects must be merged per line before a text node is split into runs; in dark mode a capture of the live DOM copied the dark theme, and forcing light tokens on the live layer fixed the output but flashed the editor.

Sketch of the writer, if this route is taken: one PDF page per sheet; text drawn run by run at measured positions with the embedded face; a self-check that compares PDFKit's width with the browser's and, on a mismatch, places word by word or draws that run as an image; boxes, borders, images and links painted from the stage's DOM; the writer declines, and the dialog opens, when the base font is not embeddable or more than a set share of characters would be images.

### A.5 Questions to answer when this is resumed

1. Should ddocs.new render its stated default, Inter, on screen? It would make default docs embeddable and pagination equal across operating systems, at the cost of every default doc reflowing once.
2. Should code blocks use a catalog font on screen?
3. Is a bordered placeholder with a link acceptable for embeds (iframes, video) in a downloaded file?
