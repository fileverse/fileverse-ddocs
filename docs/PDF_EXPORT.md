# Print and PDF rework (TEC-3160)

Status: M0 (the export stage) and M1 (print through the stage) are built on the one branch `TEC-3160`, on top of `main` with the Tiptap 3.34 upgrade. Every print and PDF path of the editor and the headless export hook now takes its breaks from the live Pages layout or from the stage. M0's gate passed in Chrome and Firefox (336/336 each) and in Safari by hand (§6.5); after the rebase onto `main` Chrome was rerun (336/336). M1's gate passed in headless Chrome, and its stage check passed in Firefox (336/336); the print check, which compares PDFs, runs in Chrome only (§6.6). Safari has not been run for M1. M2 is not built. Scope (decision, 2026-11-26): every print and PDF path takes its layout from one shared off-screen layout, and the output stays the browser's print dialog. A PDF file without the dialog (TEC-3162) is deferred; what was learned about it is in Appendix A. Sub-tickets in scope: TEC-3076 (spacing matches the editor), TEC-2988 (appearance), TEC-3385 (non-white themes), TEC-3253 (blank lines only). Read `docs/PAGES_MODE.md` first: this builds on its layout engine and its print path.

Markers: **decision** = the user decided it, **my call** = the author's proposal the user can overrule, **to prove** = not yet shown to work, with the milestone that proves it.

## 1. Intent

Every PDF and printout goes through `window.print()`. Before M1 the result depended on which path produced it:

- A Pages doc printed from the open tab breaks where the screen does. The same doc exported from the folder view, or any tab except the open one in an all-tabs export, has no layout to take breaks from, so the browser picks them, and it prints in the system font because nothing passes the doc's font (TEC-3160: 10 pages against 9 for one test doc).
- A Pageless doc prints with a separate stylesheet (`CONTENT_STYLES` in `utils/handle-print.ts`: Arial, its own spacing, 0.83 inch margins), so it does not look like the editor (TEC-3076, TEC-2988).
- Output on non-white themes is wrong for some nodes (TEC-3385).

The rework gives every path the layout the Pages engine produces, whether or not the doc is open.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Every printout of a doc, with or without the doc open, for any tab, uses the layout the Pages engine produces. For a Pages doc that is the layout of the open tab.
2. A Pageless doc prints as Pages mode would lay it out on the paper it stores, A4 when it stores none (decision; first "on A4", changed 2026-12-01, §5.3). Its on-screen rendering does not change.
3. The font comes from the doc's saved styling, not from an open editor.
4. Output is light (dark text on white paper) whatever theme is on screen.
5. Acceptance for TEC-3160: a folder-view export and File ▸ Print of the same Pages doc give the same page count and the same first line on every page.

**Non-goals**

- A PDF file without the print dialog (TEC-3162): deferred (decision). Export ▸ PDF keeps opening the dialog.
- Hanging indents (TEC-3253): a new editor feature, separate ticket. Blank lines appearing in the printout are covered (the Pages print copy keeps an empty paragraph's line, `PAGES_MODE.md` §4.3).
- Headers and footers.
- Markdown, HTML, ODT and text exports, and presentation-mode print (`handlePrint(slides)`).
- Changing how Pageless or Pages render on screen.
- The Pageless footer's page estimate (`createPageCounter`); it now disagrees with the printed page count (§10; a doc showed `~36` and printed 53 pages). Making it exact is TEC-3433: a version that counts through a warm stage was built and parked, because a hidden second editor in the page broke ddocs.new's test selectors.

**Anti-goals** (a build that does any of these has failed, even if the printout is right)

- **Any visible change to the live editor during a print or export** (decision, stated as "under no circumstance"): no theme flash, no background change, no scroll, focus, selection or layout change. Tested in §6.3.
- Document content leaving the device (decision).
- A Yjs write of any kind.
- A new runtime dependency.
- A silent return to browser-chosen breaks. If the shared layout cannot be built, the print fails visibly and reports it (§5.5).

## 3. Constraints

- `DdocEditor` supports one instance per page (AGENTS.md, Layout contract). Several bare Tiptap `Editor`s on one page are normal (the tab cache keeps four).
- The Tiptap 3.34 upgrade (PR #639) is on `main`; this work sits on top of it.
- Every push to `main` publishes. Work stays on a branch until a milestone is shippable; ddocs.new trials use a prerelease tag (AGENTS.md, Release).
- Nothing in AGENTS.md's ddocs.new integration list may change name or shape.

## 4. Approaches

Where the layout comes from when there is no laid-out open tab:

| Layout source | Outcome |
| -- | -- |
| The live editor's DOM | Exists only for the open tab, and only when Pages is active. Kept for that case when the tab has no pending suggestions (§5.3). |
| The print host's static HTML (`mountContentPrintHost`) | No ProseMirror view, so the Pages engine cannot place breaks in it. Stays as the input to browser print. |
| A hidden iframe | Full isolation, but package code that uses the global `document` and `window` would silently read the wrong document. Rejected (my call). |
| **An off-screen, inert editor in the same document (the "export stage")** | **Picked (my call).** The same extensions, CSS and Pages engine as the screen, in a subtree of its own. To prove in M0. |

What the output is: the browser's print dialog, as today (decision). The alternatives for a downloadable file, and why the choice is deferred, are in Appendix A.

## 5. Design

### 5.1 Pipeline

```
open tab, Pages active, no pending
suggestions ──────────────────────────► live editor + its placement ──┐
                                                                      ├─► buildPrintHtml ─► handleContentPrint ─► print dialog
everything else ─► Y.Doc fragment ─► export stage + its placement ────┘
                   + styling, fonts
```

Print keeps today's proven mechanism (flat HTML plus forced breaks, `PAGES_MODE.md` §4.3). The only change is that every path now has a placement to give it.

### 5.2 The export stage

A Tiptap editor mounted off screen and made inert, laid out exactly as Pages mode lays out an open tab.

- **Content**: the tab's `Y.XmlFragment` converted with `yXmlFragmentToProsemirrorJSON`, as the temporary editors do today. The stage never reads a live view. The print path reads one thing from the open editor for it: the state each Mermaid block shows (§5.3).
- **Extensions**: the set the tab editor uses without Collaboration, built with inert callbacks so a stage never calls the live editor's outline, error or comment callbacks: `buildTabExtensions(deps, null)` (the tab editor's builder with no tab, exposed as `buildStageExtensions`) for in-editor paths, `buildHeadlessStageExtensions` (`export-stage/stage-extensions.ts`) for the headless hook. Unlike `getTemporaryEditor`, it is rendered through React (`EditorContent`), so React node views render as they do on screen. The stage supplies whatever contexts those node views read (editor context, zoom at scale 1, comment store, editor width) with inert values.
- **It renders what the owner's editor shows** (my call). Some node views draw content differently when the editor is not editable: a code block drops word wrap and line numbers when `!editor.isEditable` (`code-block-node-view.tsx`), while the print HTML wraps by the node's attribute. Paper cannot scroll, so the owner's rendering is the reference. The stage's editor is therefore editable, and its host's `inert` attribute keeps anyone from reaching it. Print reads only the stage's placement, never its DOM, so the editing chrome inside it is harmless. A viewer's printout can therefore differ from that viewer's screen where a code block wraps (§10).
- **Mermaid follows the screen** (decision, user, 2026-11-30). A Mermaid block's view is `'source'` or `'preview'`, and every print shows each block in the view §5.3's Mermaid table gives it. A stage takes the views as `mermaidViews: { blocks?, fallback }` (`ExportStageOptions`, and `setContent(content, { mermaidViews })`; absent means `{ fallback: 'preview' }`): `blocks[i]` is the view of the doc's i-th Mermaid code block in document order, and a missing entry uses `fallback`. The views sit in a store keyed by the stage host (`export-stage/stage-mermaid-views.ts`), set before the stage editor is created and before each swap is dispatched, so readiness never settles on a block's previous view. Inside a stage the code-block node view derives its view on every render from that store and its index (the number of Mermaid code blocks before `getPos()`), through a subscription, because ProseMirror may keep a node view across `setContent` for an identical block; the toggle's own state is not used there. A block to show its diagram marks itself pending from its mount until the diagram or its error arrives, and a block whose code fails to render shows its source and the error, as a read-only editor does. `readMermaidViews(editor)` reads what a live editor shows (`data-mermaid-view` on each block's node view), and the live print path's source-block list uses the same read. Mermaid measures a diagram in a temporary element it adds to `body` unless it is given one, so the stage's node views and print's `renderMermaidBlocks`, for a stage editor, render into a scratch element inside the stage host. The live editor is unchanged.
- **Inputs beyond content**: the image fetchers (`ipfsImageFetchFn`, `fetchV1ImageFn`), so secure images take their real height, and the doc's `customCSS`, which the stage sanitises and scopes to its host (`sanitizeCustomCss`).
- **Host**: one element appended to `document.body`, never painted, never focusable, out of the accessibility tree (`aria-hidden`, `inert`), `pointer-events: none`, positioned so it adds nothing to any scroll area. It must be laid out (not `display: none`), because the Pages engine measures it.
- **Nothing leaves the host.** A node view that appends to `document.body` (the table row's controls did) appends to the stage host when its editor's element is inside one; the table row now attaches its controls only when a row is first hovered, so an editor nobody sees adds nothing at all (§6.6). The stage's editor is created with an element already under the host, because Tiptap 3.34 builds node views once in a detached element before `EditorContent` moves them.
- **It never edits its document.** A stage-only plugin refuses every doc-changing transaction. Without it the v1 `TrailingNode` appends an empty block to any editor built with its content in place, and the stage's doc is one block longer than the tab's.
- **Width**: the host gives the editor a fixed desktop width (my call: 1280px), with the container-query class the live root uses and the root's `--ddoc-page-text-h` (media is capped to the page with it), so content rules resolve as on a desktop screen whatever the real window is. Node views that ask for the editor's width in JS get the same number through `EditorWidthContext`; without it they read the window (a code block wraps its gutter differently on a phone). A phone therefore prints the same pages as a laptop. Pages content must not depend on editor width at or above 1024px; M0 checks it at 1024, 1280 and 1600.
- **Pages engine**: `setPagination({ enabled: true, running: true, pageSetup, orientation, zoom: 1 })`, then `storage.pagination.flush()` for the placement. `pageSetup` is the doc's own when its mode is `pages`; otherwise `{ mode: 'pages', paper: 'a4' }` (decision). The stage does not use `isPagesActive`: that gate is about the live editor's width.
- **Styling**: `documentStyling.fontFamily` and `customCSS` apply as they do on the live canvas wrapper. Theme colours do not reach the paper: that is already the job of the print host (`readLightThemeTokens`, `PAGES_MODE.md` §4.4). The stage only has to lay out, and colours do not move a line.
- **Ready** means: the doc's fonts are loaded (`ensureLoaded` for each family used, then `document.fonts.ready`), images have decoded or failed, no node view still marks itself pending, and the Pages engine reports the same placement on two checks 100 ms apart. Each check forces a layout pass (`flush({ force: true })`), so a hidden tab cannot return a stale placement. Each wait has a timeout that fails the print with a named stage (§5.5).
- **Late node views mark themselves.** A node view whose height can change after the mount sets `data-ddoc-pending` while it waits (a secure image before its fetch resolves, a Mermaid block from its mount until its diagram or error arrives), and readiness does not settle while one is in the host. A tweet never waits: a stage lays it out as its link and does not load the card (§5.3). A secure image that can never load (no fetcher, a fetcher that returns an empty url, missing key material) sets `data-ddoc-load-failed` and shows "Failed to load image" with Retry; readiness then fails with stage `images`. This is also visible in the live editor (decision, user, 2026-11-30): such an image used to throw or show its skeleton for good.
- **Teardown**: the editor is destroyed and the host removed, also on failure or when the `signal` passed to `mountExportStage` aborts. All-tabs print reuses one stage and swaps content tab by tab with `stage.setContent(json)`: it replaces the document in one transaction that carries its own meta, which the no-edit plugin lets through, then waits for readiness again. Content that does not fit the schema fails as `stage-mount` (Tiptap's content check is on, so a stripped doc is never laid out), as does a `schemaVersion` that does not match the extensions, and a swap that another plugin's `filterTransaction` refused (the doc is compared with the swapped-in node after the dispatch). An empty tab (its fragment converts to a doc with no children) becomes the schema's empty document, so it prints.

**The stage equals the screen** (to prove, M0). For a Pages doc the stage's placement must equal the live editor's: same page count, same `pageStarts`. The stage runs the same editable node views as the owner's editor, so what can still differ is its surroundings: the width it resolves breakpoints against, the ancestors CSS keys on, the React contexts node views read, and fonts or images that have not loaded. M0 finds what is left. If a difference cannot be removed, M0 stops and the design returns to the user.

### 5.3 Print (built in M1)

`printTabThroughLayout(editor, options)` in `export-stage/print-tab.ts` prints the open tab. Cmd/Ctrl+P (`printTab`, `use-tab-editor.tsx`), toolbar Print and Export ▸ PDF for the current tab (`printAsPdf`, `editor-utils.tsx`) and `printCurrentTab()` all call it. It chooses a layout source, then hands a build function to the job runner.

**The layout-source rule.** `layoutSourceFor(editor, inputs)` returns `'live'` when the doc's `pageSetup.mode` is `pages`, Pages is active in the open editor (`inputs.isPagesActive`) and `hasPendingSuggestions(editor)` is false. Every other case returns `'stage'`. A pending suggestion is a suggestion anchor in the comment-decoration extension that is neither resolved nor deleted.

| Path | Layout source |
| -- | -- |
| Open tab with Pages active and no pending suggestion: `printCurrentTab()`, Cmd/Ctrl+P, toolbar Print, Export ▸ PDF | The live editor and its placement (my call: this path already matches the screen and adds no wait). |
| Open tab otherwise: a Pageless doc, an editor under 1024px, Split View, version history, a tab with a pending suggestion | The stage. |
| All-tabs print: the open tab | As the two rows above. |
| All-tabs print: every other tab | The stage, one tab at a time, content swapped with `setContent`. Each tab and each tab-title page starts a new page. |
| Headless hook (`useExportHeadlessEditorContent`, the folder view), current tab and all tabs | The stage. |

**The job runner.** `runPrintJob` (`export-stage/print-job.ts`) runs every print and PDF export that the package starts, one at a time.

- It takes a `build(signal)` function that returns the print HTML and options, and it ends in `handleContentPrint`. It returns `'printed'`, `'busy'`, `'failed'` or `'cancelled'`.
- A job already running makes the next request return `'busy'`. Nothing is shown and nothing is reported (decision, user, 2026-11-30).
- It starts the 60 s export watchdog, and stops it just before the print dialog opens, because `requestAnimationFrame` pauses in a hidden tab and a parked dialog is not a hang (my call).
- When `showProgress` is set it shows the progress element and waits until it has painted (two frames, with a 100 ms timer behind them) before `build` starts, so the main-thread block of a large stage never lands on an unchanged screen.
- An abort of the caller's `signal` ends the job as `'cancelled'`, with no toast and no report. An abort while the progress element paints ends it before `build` runs.
- In the editor, `printTabThroughLayout` and the all-tabs PDF (when the caller gives no signal) pass a signal that the editor's `destroy` event aborts; the listener is removed when the job ends. A tab switch does not destroy the tab's editor, so such a job prints the tab that was asked for. `printTabThroughLayout` decides the layout source once and serialises the tab inside `build`, so a request that gets `'busy'` reads nothing and a throw there reaches the failure path.
- Any other failure runs the failure path of §5.5.

`buildPrintDocument` (`print-document.ts`) is the build. It takes parts: `live` (an editor and its print inputs), `stage` (a tab's JSON and its Mermaid views, handed to `mountExportStage` for the first stage part and to `setContent` for the others) and `html` (a tab-title page). It mounts one stage for the first stage part, reuses it for the others, destroys it when done, and joins the parts with a forced page-break block (`PRINT_PART_BREAK`). A print stage allows 30 s for a tab's images (decision, user, 2026-11-30; `STAGE_TIMEOUTS` keeps 8 s), because a secure image may take 60 s with a retry and the progress element and the 60 s watchdog already cover a hang. The print options (`pageSetup`, orientation, root style) come from the first live part, else the first stage part. It also returns the author's `customCSS` and `baseCSS` (§6.6, the folder-view row) in the options.

- The stage's source for an in-editor print is `stageSourceFor`: the schema version from the editor's schema, the extensions from `inputs.stageExtensions()` (else the headless set), the doc's font (`inputs.fontFamily`, else the editor's computed `font-family`), the page setup, and the image fetchers from the inputs or the caller. It passes no custom CSS (§10).
- An all-tabs PDF finds the open tab through the Collaboration extension's `field` (`'default'` when there is none).

**The progress element.** `showExportProgress(text)` (`export-stage/progress.ts`) puts a floating `div[data-ddoc-export-progress]` with `role="status"` on `body`, styled as the pill the inline loader used. It shows for every PDF export and for any print that needs a stage. The text is "Exporting PDF file ..." for PDF and "Preparing to print ..." for print (decision, user, 2026-11-30: the element and its two texts). It is the one visible addition a print makes, and it sits outside the editor. A print that takes its layout from the live editor and is not a PDF export shows nothing and opens as fast as before.

**Calls made in M1** (the user confirmed those marked decision on 2026-11-30; the rest are still my call):

- A Pageless doc prints through the Pages print CSS on the paper and orientation it stores, A4 portrait when it stores none (`resolveStagePageSetup`). It gains 1 inch margins, the editor's fonts and spacing, and the page number at the bottom right (my call: no special case). M1 first printed every Pageless doc on A4, whatever paper it stored. Manual QA in ddocs.new (2026-12-01) found the result: a Letter doc printed 88 pages in Pages mode and 83 after a switch to Pageless, because switching the mode keeps the stored paper. Now both print the same. A doc in Pages mode keeps its own paper and orientation.
- Print and PDF export show the progress element on `body`, and PDF export no longer uses the in-text inline loader (decision, user, 2026-11-30).
- Mermaid: a print shows each block in the state the screen shows it, whatever the layout source (§5.2):

  | Print | Each Mermaid block prints as |
  | -- | -- |
  | Open tab, layout from the live editor | The state the live block shows (`PAGES_MODE.md` §4.4). |
  | Open tab, layout from a stage (a Pageless doc, an editor under 1024px, Split View, version history, a tab with a pending suggestion) | The state the matching live block shows, block by block in document order: `{ blocks: readMermaidViews(editor), fallback: 'preview' }` (decision, user, 2026-11-30). |
  | The other tabs of an in-editor all-tabs print (no screen shows them) | The state the editor opens a block in: `'preview'` when the open editor shows blocks in preview mode (the node view's `isPreviewMode`, `!editor.isEditable` or suggestion mode, registered as `PrintInputs.isPreviewMode`; `!editor.isEditable` when absent), else `'source'` (decision, user, 2026-11-30). |
  | The headless hook (`useExportHeadlessEditorContent`, the folder view), current tab and all tabs | `'preview'` for every block, as a read-only viewer shows the doc (decision, user, 2026-11-30). |

  A block to show `'preview'` whose render fails prints its source and the error.
- Tweets (decision, user, 2026-12-01, from review): a tweet prints as a bordered box with its link inside, underlined and clickable in the PDF. The box is as wide as the text and as tall as the card the editor shows. No print asks the tweet API for a card.

  | Print | A tweet takes |
  | -- | -- |
  | Layout from the live editor | The height of its box on screen: the card, or the loading or failure box if that is what shows. |
  | Open tab, layout from a stage | The same height, read from the open editor tweet by tweet in document order (`readTweetHeights`) and passed with the stage part, as the Mermaid views are. The stage shows the link in a box of that height. |
  | No editor shows the tweet (the folder view, the tabs that are not open in an all-tabs print) | The box around one line of link (74px): there is no card to measure. |

  `buildPrintHtml` reads each tweet's box from the layout it prints (`tweetBoxes`) and writes it on the block as `--ddoc-tweet-h`; the print schema wraps the URL in an anchor, and the print sheet draws the box (24px padding, a 1px border, inside the reserved height). A stage draws the same frame, so a tweet with no height given takes what its printed box needs. Before this a tweet printed as one line of plain text while the pages were broken around its card, so the page holding it ended early (a 279px card cost fixture 10 a sixteenth page), and a stage fetched the card itself: a print waited on the tweet API, and with the API down the stage laid out the failure box and broke the pages differently from the editor (15 pages against 16).
- The editor's own print paths no longer fall back to printing `editor.getHTML()` or to the plain Pageless path when the layout cannot be built (decision, user, 2026-11-30). Cmd/Ctrl+P, toolbar Print and Export ▸ PDF used to fall back to the plain Pageless path when the Pages print threw.

**What else changed.**

- The Pageless print sheet (`CONTENT_STYLES`, `MAIN_DOCUMENT_PRINT_BASELINE`, section splitting) is no longer used by the editor's own paths. `handleContentPrint(html)` stays exported with its current behaviour for a consumer that passes raw HTML.
- "Pages wanted but not active prints with the browser's breaks" (`PAGES_MODE.md` §4.3, §13.2) no longer exists as a case: such a tab takes its breaks from the stage.
- `buildPrintHtml` throws a stage `images` error when image embedding changes the document's size while a Pages placement is in use, because the breaks no longer fit. It used to print without breaks.
- Print shows the clean document (decision, 2026-11-27): pending suggestions do not take space on paper. Their inline widgets take space on screen, which is why a tab with one takes its layout from the stage. Whether the print HTML itself carries any suggestion content is not checked by a test (§10).
- Presentation-mode print (`handlePrint(slides)`) is unchanged.

### 5.4 Themes (TEC-3385)

Every path now prints through the Pages print host, which carries the light colour tokens whatever theme class sits above it. The ticket has no description; the assumption is that it reports the Pageless path printing theme colours, which this removes. The M1 check compares the print host's computed colours, read under print media, in the light theme, the dark theme and light with a custom `canvasBackground`; they are identical (§6.6). A real print dialog in each theme is a manual QA case.

### 5.5 Failure

- A failed print or PDF export does three things (decision, user, 2026-11-30): it logs the error to the console, it shows a toast, "Couldn’t prepare the document for printing. Please try again." (`PRINT_FAILED_TOAST`, `variant: 'error'`), and it calls `onExportError(error, { format, stage })`. `printCurrentTab()` also rejects with the error, so a caller that awaits it can handle it too (decision, user, 2026-11-30); every other entry point resolves.
- `stage` is the `ExportStageError`'s own: `stage-mount`, `fonts`, `images`, `layout` or `timeout`. For any other error it is the job's fallback: `pages-build` (a single tab), `all-tabs:pages` (the editor's all-tabs PDF) or `headless:pdf`; once the build has returned, a failure of `handleContentPrint` (for example `window.print` throwing) is reported as `print`. When a handler is set, the 60 s watchdog reports `timeout:<stage>` and stops when the dialog opens. A job that passes 60 s and then fails is reported twice, once for each.
- If the stage fails, the print fails visibly. There is no silent return to browser-chosen breaks.
- A cancelled job (the caller's signal aborted, for example when the headless hook unmounts) reports nothing.
- While the stage is preparing, the progress element shows (§5.3).

### 5.6 Public surface

All additive.

- `HeadlessEditorExportOption` (the argument of `exportContent`) gains five options. The folder view mounts no editor, so it carries everything the stage needs:
  - `fontFamily?: string`: the doc's base font.
  - `fonts?: FontDescriptor[]`: the font catalog, registered with `registerFonts` before the stage loads fonts.
  - `customCSS?: string`: the doc's custom CSS; the stage and the print host apply it, sanitised and scoped.
  - `ipfsImageFetchFn` and `fetchV1ImageFn`: how secure images are fetched. A doc with secure images printed without them fails with stage `images`; it does not print with wrong heights.
  `pageSetup` and `orientation` stay.
- The PDF decodes the content into a second `Y.Doc` that no editor is bound to and reads the tab fragments and the schema stamp from it (current tab, and all tabs through `useDdocExport`'s optional `headlessPdf`). The session editor, which the other formats use, has the v1 schema and rewrites the fragments of its own `Y.Doc` in that schema (§6.6, C1). That second doc and the stage's extension set are built when a PDF is first asked for, inside the print job, so opening the export and the other formats do not pay for them (review, 2026-12-01); they are kept with the session and destroyed with it. A doc stored as JSON has no Yjs state, so its copy is taken from the session doc.
- `PreviewDdocEditor` (version history, the blog preview) registers print inputs like `DdocEditor`: its page setup, orientation and font, the image fetchers, its stage extensions and `onExportError`, with `isPagesActive: false`, so its prints use the doc's paper and can load secure images.
- The headless hook's `onExportError` takes the same `(error, context)` shape as the editor's. Non-PDF export failures and the 60 s watchdog now reach it too (decision, user, 2026-11-30), with `{ format, stage: 'current-tab' | 'all-tabs' }` (the first argument is unchanged). Without a handler a non-PDF failure propagates as before.
- Closing the export modal does not cancel an export (decision, user, 2026-11-30), because closing and starting an export are the same event in `DdocExportModal`. Unmounting the hook does: it aborts the session's signal, which ends a PDF job in the middle of staging as `'cancelled'` and destroys the session's `Y.Doc`.
- `printCurrentTab()` keeps its signature and has a published type, `DdocEditorPrintHandle = { printCurrentTab: () => Promise<void> }`, exported from `@fileverse-dev/ddoc/types`. `DdocEditor`'s ref is not declared with this type yet (ddocs.new's `print-action.ts` noted it was missing).
- `ContentPrintOptions` (`utils/handle-print.ts`) gains `customCSS` and `baseCSS`. `handleContentPrint` is otherwise unchanged.
- ddocs.new (M2): the folder view passes the doc's font, its catalog, its custom CSS and the image fetchers; Sentry wiring for the new stages.

### 5.7 Performance (targets to confirm in M0, my call)

- Stage mount to settled: under 1.5 s for a 20-page text doc on a mid-range laptop.
- ~~The 50,000-word fixture (11) stages without a main-thread block over 200 ms beyond what one Pages pass costs today.~~ Dropped (decision, 2026-11-27): M0 measured one block of about 520 ms for that doc (§6.5), and it is accepted. In return the user must see in-progress feedback: M1 shows it and lets it paint before the stage mount starts, so the block never lands on an unchanged screen.
- The live editor stays responsive while a stage is up.

## 6. Verification

### 6.1 Tools

- **Stage check**: a section in the demo's Pages panel that mounts a stage for the open doc and compares its placement with the live editor's, page start by page start. It runs in any browser by hand.
- **Print check**: `scripts/pages-print-check.cjs` already prints through `Page.printToPDF` and reads the PDF back. Its `--stage` mode compares the live, stage and tab prints of the same doc. Through M1 it also printed a folder-view stand-in through the headless hook, which made goal 5 a machine check; that stand-in was removed after M2 (§6.6), and goal 5 is now a manual case in ddocs.new.

### 6.2 Gates

| Milestone | Gate |
| -- | -- |
| M0 | Stage placement equals live placement on every Pages fixture × v1/v2 × A4/Letter (landscape where the fixture lists it), in dark and light themes, at editor widths 1024, 1280 and 1600, in Chrome, Safari and Firefox. Zero visible change (§6.3). |
| M1 | Goal 5 through the print check: folder-view export and File ▸ Print give the same page count and the same text on every line of every page, on every fixture. A Pageless doc prints as the Pages layout of the paper it stores. Dark and custom-background themes print light. The paths in §5.3 each have a test. |
| M2 | The same in ddocs.new on a real doc with a chosen font, secure images and custom CSS. |

### 6.3 The no-visible-change test

While a stage is mounted and a print is prepared, a `MutationObserver` on the document records every attribute and child-list change outside the stage host and the print host, and a layout-shift observer runs. The test passes only if both record nothing, the live editor's scroll position, selection and focused element are unchanged, and any `<style>` added has selectors scoped to those hosts or to `@media print`. This runs in the stage check and as a unit test where jsdom allows.

As built (`package/export-stage/visible-change.ts`): a host is an element that was one when recording started or that arrived on `body` already marked, so marking a live element later hides nothing. Scroll, focus and selection also fail on any event outside a host between start and stop, so a move that returns is caught. Each mutation line names the node added or removed. What a `MutationObserver` cannot see: CSS rule changes (`insertRule`, `adoptedStyleSheets`), `document.fonts.add`, shadow roots and iframes, and a caret inside an `<input>` or `<textarea>`.

### 6.4 Unit tests (vitest)

Stage teardown on failure; the new headless options; each path in §5.3 choosing its layout source; a Pageless doc getting the Pages setup of its stored paper; `onExportError` stages. Behaviour that differs by schema gets a v1 and a v2 case. The "suggestions fixture" planned for M1 is a unit test (`layoutSourceFor` and `hasPendingSuggestions`) plus a manual QA case, because the demo has no suggestion support (my call).

### 6.5 M0 results (2026-11-26, Tiptap 3.34)

The check is `window.__ddocPages.stageCheck()` in the demo (the "Stage check" button in the Pages panel). `node scripts/stage-check.cjs` runs it in headless Chrome over the matrix of §6.2: 12 fixtures × v1/v2 × A4/Letter (landscape for 01 and 04) × light/dark × editor widths 1024/1280/1600 = 336 cases. A case passes when all of these hold:

- the page starts and the doc size are equal;
- no top-level block differs in content height by more than 0.5px (the engine's own spacers are subtracted: in headless Chrome an in-text spacer rounds to 228 or 229px between otherwise identical runs);
- the recorder of §6.3 is clean, from before the mount until two frames and 500 ms after the stage is destroyed;
- the live editor's `.ProseMirror` rect, its scroller's `scrollHeight` and `scrollTop`, and its own placement read the same before and after (the only layout measure in Firefox and Safari, which have no layout-shift entries);
- the Yjs state vector is unchanged. A state vector does not show a write that only deletes; M1 counts Yjs updates instead (`ydoc.on('update')`, §6.6).

A result holds for the Tiptap version it ran on; rerun the matrix when the base changes. The table is the run on the upgrade branch. After the rebase onto `main` (2026-11-29, v7.3.0) Chrome was rerun: 336/336. Firefox was rerun on `main` with M1's code (§6.6).

| Browser | Result |
| -- | -- |
| Chrome (headless) | 336/336, no page error. One earlier run had 335/336: one case's demo page never became ready, before any stage was mounted; 120 reruns of that fixture passed. |
| Firefox 160 | 336/336, run through same-origin iframes of the demo sized to the editor width, one batch per schema, theme and width. The window must stay visible, or its timers are throttled and cases time out. |
| Safari | By hand with the Pages panel's "Stage check" (2026-11-27): every fixture, all ok. The schema, paper, theme and width of each run were not recorded, so this is not the 336-case matrix. |

What the check found, and the fix for each:

| Found | Fix |
| -- | -- |
| A stage added one hidden `<section>` per table row to `document.body` | The table-row node view appends its controls to the stage host when inside one (`table-row.ts`). |
| v1: the stage's doc was one empty block longer than the tab's (`TrailingNode`) | The stage refuses doc-changing transactions. `TrailingNode` itself is unchanged (see §10). |
| Media taller than a page: 931px live, 2004px in the stage | The stage root sets `--ddoc-page-text-h` as the live root does. |
| Fixture 12 at width 1024: an iframe 169px tall live, page-tall in the stage | The live editor's width leaked into its Pages layout: `editor.css` forced iframes to 16:9 at 1025px and below, and Pages turns on at 1024px. Those rules no longer match inside a Pages root. Pageless is unchanged. |
| `Cannot read properties of null (reading 'naturalWidth')`, once in 336 cases | An image's `load` handler ran after its node view unmounted; it now returns when the ref is null. |
| A node view that throws on render left the stage waiting for its timeout | An error boundary fails the mount at once as `stage-mount`, with teardown. |
| Images rendered by React node views were not waited for (they render a microtask after the mount on 3.34) | Readiness watches the host for `load` and `error` from the start and waits for any image still pending. |
| Found by review, not by the matrix: a code block asks for the editor width in JS and got the window's, so a stage on a phone would wrap its gutter differently | The stage provides `EditorWidthContext` with its own width. The matrix cannot see this: it runs at 1024px and above, where the window and the stage agree. |
| Found by review: readiness could settle before a bold or italic face had loaded | Readiness does not settle while `document.fonts.status` is `loading`. |

No fixture needed a React context beyond `EditorProvider`, `EditingProvider` and the width above. That is not proof that none is needed: a context that falls back to the window, as the width did, cannot show in this matrix.

Performance (headless Chrome, v2, A4, width 1280, three runs each), against §5.7:

| Doc | Stage mount, median | Longest main-thread task | Target |
| -- | -- | -- | -- |
| Fixture 01, 15 pages | 160 ms | 53–61 ms | Under 1.5 s: met. |
| Fixture 11, about 50,000 words, 179 pages | 624 ms | One task of about 520 ms | No block over 200 ms beyond a Pages pass: not met. The live editor's steady pass on this doc is about 15 ms, and its worst task while the page loads is 151 ms. Accepted (decision, 2026-11-27), with in-progress feedback shown first (§5.7). |

### 6.6 M1 results (2026-11-30)

The M1 gate ran in headless Chrome against the demo (`http://localhost:5173/`). The stage check also ran in Firefox 161 (2026-11-30), through same-origin iframes as in M0 (§6.5): the full matrix at `d01a789f`, 336/336, when a stage still showed every Mermaid block as a diagram and the check switched the live blocks to match; then, at `41162f14`, the two fixtures with a Mermaid block (06 and 12) over the whole matrix in both states, as loaded and switched to diagrams, 96/96. This also stands for the Firefox rerun of the M0 matrix on `main`. The print check compares PDFs written through Chrome's `Page.printToPDF`, so no Firefox PDF has been compared. Safari has not been run for M1.

| Command | Result |
| -- | -- |
| `node scripts/stage-check.cjs` | 336/336, 624 s, no page error (at `5fca739a`). Mermaid blocks as the page loads them (source), in the live editor and the stage. Two earlier runs at `5bbcdb9e` had one harness flake each (below). |
| `node scripts/stage-check.cjs --only 06,12 --mermaid preview` | 48/48, 136 s (at `5fca739a`). Every live Mermaid block switched to its diagram first; the stage shows the diagrams too. |
| `node scripts/stage-check.cjs --only 01,04,12 --zoom 1.5` | 120/120, 281 s (at `5fca739a`). The stage's placement equals the live editor's with the zoom layer at 1.5. |
| `node scripts/pages-print-check.cjs --stage` | 108/108 cases, 0 other checks failed (at `5fca739a`): the 100 cases of `5bbcdb9e`, plus a second Mermaid state (diagrams) for fixtures 06 and 12 at A4 and Letter, v1 and v2. |

A stage shows each Mermaid block as the live editor does (§5.2), so both scripts compare like with like. The stage check's main matrix runs with the blocks as the page loads them (source); `--mermaid preview` first switches every live block to its diagram through its node view's own toggle and waits for the diagram and the layout. The `--stage` print check prints the live, stage and tab prints of a fixture with Mermaid in both states, as loaded and after the switch, and the Pageless tab print in both states too. The folder print always shows diagrams (§5.3), so it is compared with the diagram-state prints only. The switch checks that the page holds as many Mermaid views as the doc holds Mermaid blocks; a block it cannot switch, or one that fails to render, fails the case. The two states differ: the live blocks are 78px of source against 352px (fixture 06) and 931px (fixture 12) of diagram. The stage check also gives every CDP call a 120 s timeout, after a run hung on one.

The stage check also changed how it detects a Yjs write: it counts `ydoc.on('update')` events from before the mount to after the late-effects wait, and zero means unchanged, so a write that only deletes is caught (the state vector of §6.5 cannot show one).

> **The folder stand-in is gone (2026-12-01).** Through M1 the demo had a page that stood in for ddocs.new's folder view (`demo/src/pages/FolderExport.tsx`, `/?folderExport=<id>`), and the gate printed through it: the fourth print below, the all-tabs case, and the check that the folder page does not visibly change. All of that was removed once ddocs.new had the real wiring (M2, §7). The results below stand as recorded. Today's gate compares the live, stage and tab prints on the editor page. The headless hook's PDF path is covered by its unit tests (one mounts a real stage) and by manual cases 16 to 20 of TEC-3408; nothing automated runs it in a browser any more.

The `--stage` print check prints through `Page.printToPDF` and reads each PDF back with pdf.js, grouped by baseline into lines. Per non-perf fixture and schema, at A4 and Letter (portrait), it compares four prints of the same doc, and every line of every page must be equal, not only the page count and first line:

- the live editor's print (`mountPrint`, which also passes the §Pn§ marker check against the placement);
- the editor page's stage print (`mountStagePrint`);
- the tab print, built as `printTabThroughLayout` builds it (`mountTabPrint`);
- the folder view's print (`/?folderExport=<id>`): a page that mounts no `DdocEditor`, converts the fixture to a Yjs blob and runs the real headless hook: `useExportHeadlessEditorContent`, `exportContent` (with the font catalog), then the modal's `onExport({ format: 'pdf', tab: 'current' })`, so the session, its content copy, the schema stamp, `runPrintJob`, the progress element and `handleContentPrint` all run. The page replaces `window.print` with a no-op, and the script prints the print host that stays mounted. Goal 5 of §2 is this comparison. The folder page's no-visible-change record runs from `exportContent` until `window.print` and may show only Tiptap's base style (and the print host's copy of it), the container-query probe element, and the print host's own style sheets when every rule is scoped to `.ddoc-print-host`, sits in `@media print`, or is a `@page` or `@font-face` rule.

Per schema, at A4, a two-tab doc (fixture 03, then fixture 06, which holds a Mermaid block) goes through the hook's all-tabs PDF (`tab: 'all'`): one stage reused through `setContent`, the title pages and `PRINT_PART_BREAK`. Its pages must equal tab 1's title page, tab 1's own folder PDF, tab 2's title page and tab 2's own folder PDF, every line; each page's last line, its page number, is checked against its position in its own PDF.

It also checks that a Pageless doc, through the tab print and the folder view, equals the fixture's Pages print on the paper it stores (A4 and, since 2026-12-01, Letter; the gate ran A4 only before, which is why the Letter case above was missed); that the print host's computed colours (`color`, `backgroundColor`, `borderColor`) and the paper's (`backgroundColor` of `html` and `body`), read under print media, are identical in the light theme, the dark theme and light with `canvasBackground=#1e3a5f`; and, on fixture 01 for each schema, that custom CSS (`p { font-size: 20px; line-height: 1.9; }`) gives the same pages in all four prints (22 pages, against 15 without it).

Fixtures 06 and 12 hold a Mermaid block; fixture 12 holds an iframe. All cases pass, so no width-keyed `@media` rule moved a break at the print page's width ("Print at page width" in M0's list).

What M1's gate and reviews found, and the fix for each:

| Found | Fix |
| -- | -- |
| Folder view: the PDF's lines wrapped differently from the stage's on most pages of every fixture (every folder case failed, 6/26 passing on fixtures 01, 03 and 07). With no editor on the page, the stage's teardown removes Tiptap's base style (`white-space: break-spaces`, ligatures off) before the print host mounts. The first version of the check compared page count and first text per page, so it passed. | The check compares every line. `buildPrintDocument` reads the Tiptap style text while the stage is mounted and returns it as `options.baseCSS`; `mountContentPrintHost` adds it (`style[data-ddoc-print="base"]`, before its own print style) only when the page has no `style[data-tiptap-style]`, and removes it on cleanup. A page with a live editor is unchanged. |
| An all-tabs print failed on a tab nobody had typed in: its fragment converts to a doc with no children, which the schema rejects. | The stage maps a childless doc to the schema's empty document, at mount and in `setContent`. The parts and the stage source are also built inside the job, so a throw there reaches the toast and `onExportError`. |
| Import cycles: `editor-utils` and `default-extension` each reached the other, through `FONT_SIZES` and through `IMG_UPLOAD_SETTINGS`, once the print code was imported from the editor's click paths. | `FONT_SIZES` is imported from `utils`. `IMG_UPLOAD_SETTINGS` moved to `utils/img-upload-settings.ts` and `TAB_EDITOR_ATTRIBUTES` to `utils/tab-editor-attributes.ts`; both are still re-exported from their old homes. No cycle passes through `export-stage/`. |
| The all-tabs PDF from the headless hook took no abort signal: unmounting the hook in the middle of staging still printed, and read a destroyed `Y.Doc`. | `useDdocExport` takes a `signal` and passes it to the job; the session's abort controller supplies it. |
| Found by review: the tab print had no page markers and the colours were read in screen media, so neither compared what prints. | `mountTabPrint(true)` prints debug markers; `printColors()` reads under print media. |
| C1, found by the whole-branch review: the folder-view PDF failed for every flat-schema (v2) doc through the real hook (`stage-mount`, `Unknown node type: dBlock`). The session editor is built with the v1 schema, and Collaboration's write-back rewrote the session `Y.Doc`'s fragment as dBlock content a moment after `setContent`, while the stamp still said 2. The unit tests mocked the build, so they read the fragment before the write-back; the folder page called `buildPrintDocument` itself. | The PDF reads its content and the stamp from a second `Y.Doc` no editor is bound to (§5.6). A unit test runs the real job, build and stage, v1 and v2, current tab and all tabs, after a 400 ms wait. |
| C2, found by the review: every stage print kept Mermaid as source. The stage editor is editable, so each block started in source, and print keeps a block that shows source as code. The gate passed because the demo's live editor shows source too. | First, a stage started every block in preview. Then the user decided a print follows the screen (2026-11-30): a stage shows each block in the state §5.3's Mermaid table gives it, from the live editor's blocks for the open tab, and the gates compare both states (above). |
| Found by the rerun: with diagrams in the stage, the recorder saw 20 mutations on `body` per Mermaid case. Mermaid measures a diagram in a temporary element it adds to `body`. | The stage's node views and print's `renderMermaidBlocks`, for a stage editor, render into a scratch element in the stage host. The live print path still uses `body` (§10). |
| Found by the rerun: on fixture 06 at A4 the live print's page 6, which opens with the diagram, had no page marker. `renderMermaidBlocks` replaced the `<pre>` with the bare SVG and dropped its `data-print-break-before` and `data-print-page-start`, so the break before a diagram that opens a page came only from the diagram overflowing. This was true of every live Pages print with a diagram at a page start before M1. | A rendered diagram that carried print attributes is wrapped in a `div` that keeps them. |
| Found by the review: `PreviewDdocEditor` registered no print inputs, so its prints fell back to A4 portrait, no image fetchers and no `onExportError`. | It registers them (§5.6). |
| Found by the review: in-editor jobs took no signal. A stage for a destroyed editor still finished and opened the dialog; a live part threw on the destroyed editor and the user got a toast and a report. | `printTabThroughLayout` and the editor's all-tabs PDF pass a signal the editor's `destroy` aborts (§5.3). The job runner also stops before `build` on an abort during the progress paint, cannot leave its busy flag set, and reports a failure after the build as `print`. |
| Found by the review: the gate did not run the hook. The folder page called `buildPrintDocument`, and no browser case covered all tabs. | The folder page drives the real hook, and an all-tabs case runs per schema (above). |
| Found by the hook-driven folder page: on fixtures 04, 10 and 12 the folder record saw one hidden `<section>` added to `body` per table row. The hook's session editor (a detached element, never shown) built table-row node views, and each appended its controls to `body` at construction, as every headless and temporary export editor did before M1. | The table row attaches its controls when a row is first hovered (decision, user, 2026-11-30). |
| Also in the final wave: `setContent` did not check that its swap was applied; a print stage gave all of a tab's images 8 s. | A refused swap fails as `stage-mount` (§5.2); a print stage allows 30 s (§5.3). |
| Script artefacts, not product defects: 14 of 98 cases first differed by a space, and a debug marker made Chrome emit a run out of reading order. | The reader sorts text by position and ignores whitespace in the first-text compare; the line compare strips markers and whitespace and drops empty lines. |
| Harness flakes in the final runs, none reproduced: a print-check case (12 v2 Letter) ended with a CDP evaluation that returned no result (`reading 'exceptionDetails'`), and passed on the rerun of fixtures 04, 10 and 12 and in the full rerun; one stage-check run timed out a `stageCheck` (02c v1 Letter dark w1024) and then hung on a CDP call with no timeout; another had one demo page that never became ready (09 v1 Letter light w1600, before any stage, as in §6.5). Each of the two stage-check cases passed three runs out of three alone. | None. |

What the gate could not cover:

- No fixture holds a tweet. The print check has a tweet case instead (added 2026-12-01): it adds a tweet to fixture 01 with the tweet API blocked, so the editor shows its failure box, and the live, stage, tab and Pageless prints must have the same lines on every page, the printed box the editor's height, the link its URL, and no request for a card during a print. A real card was checked by hand the same day (fixture 10, both schemas): the four PDFs are the same pixel for pixel, with no request to the API. Mermaid's readiness marker has run in a browser: the stage check with `--mermaid preview` compares the stage's diagrams with the live editor's on fixtures 06 and 12, and the all-tabs case through the hook prints fixture 06's diagram from a tab that is not open. The in-editor all-tabs print (other tabs in the editor's opening state) is covered by unit tests only.
- The custom-CSS sanitiser returns an empty string under jsdom (a detached document has no style sheet), so unit tests of custom CSS mock it. Only this browser gate exercises the real one.
- Colours are read from computed styles under print media, not from the PDF.
- No fixture uses a catalog font (fixture 07 uses system fonts), so `fonts` registration on the folder page is not exercised. No fixture holds a secure image; the demo has no encrypted images.
- The `--stage` print check is portrait only. Landscape is covered by the stage-check matrix.
- No fixture has a pending suggestion (the demo has no suggestion support). The layout-source rule is covered by a unit test (the `layoutSourceFor` table, `print-tab.test.ts`) plus a manual QA case: a doc with a pending add suggestion, printed with Pages active (my call, in place of the fixture §10 planned).
- The print dialog itself cannot be driven by a script, so the manual cases (every entry point, a narrow window, Split View, version history, dark theme, a failure toast) are not run.

Found by manual QA of the print dialog (2026-11-30, TEC-3408). Both are older than M1: `main` prints the same.

| Found | Fix |
| -- | -- |
| Chrome, dark theme: the last page was dark from the end of the text to the bottom margin. The print sheet sets `print-color-adjust: exact` on `html, body`, so the app's dark `body` printed wherever the white print root did not reach. The colour check read only the print host. | The Pages print sheet sets `background: #fff !important` on `html, body` under print media. The colour check reads the paper too. The non-Pages sheet of `handleContentPrint` (no caller in the package or in ddocs.new) has the same defect and is unchanged: its output is pinned byte for byte (`PAGES_MODE.md` §2). |
| Firefox: a doc with an image that failed to load printed one page more than the footer's count. Gecko prints a failed image as a square of its width (its placeholder has a 1:1 ratio); the screen shows it 24px tall. | `failedMediaHeights` (`pagination/print.ts`) writes the height the screen shows onto the block (`--ddoc-failed-media-h`) for each image the editor shows as failed, and the print sheet uses it. Checked in Firefox 161 on fixture 01 with a failed image: 16 pages before, 15 after, as the editor counts. No fixture holds a failed image. |

Checked on real PDFs after that QA (2026-11-30), because the colour check had read computed styles only. Headless Chrome on the demo, every page rendered and compared pixel for pixel:

- Dark against light: identical on every fixture, v1 and v2, for the live, stage, tab, Pageless and folder prints (120 pairs). The four colour themes of ddocs.new (`theme-sepia`, `theme-pink`, `theme-green`, `theme-palm`) against light: identical on every fixture, v2 (192 pairs). Firefox 161, dark against light on fixtures 06 and 10: identical.
- The stage, tab, Pageless and folder prints against the live print: identical on every fixture, v1 and v2 (96 pairs).
- A catalog font in the doc's styling (`fontFamily: 'Inter, sans-serif'`, fixture 01, v1 and v2): all five prints embed `Inter-Regular` and are identical. No gate case had printed a catalog font before.
- A doc with empty paragraphs and a centred line (TEC-3253): the print keeps the blank lines and the alignment.

The print check now runs two more cases per schema: the doc font case above (same pages on every path, and each PDF embeds the font) and the four colour themes in the colour check. With them it is 110/110. The pixel comparison used a scratch rasteriser (PDFKit) and is not part of the gate.

Since 2026-12-01 the Pageless case also runs for a doc that stores Letter (above, §5.3): 134/134.

Seen by looking at a printed page, older than this rework and not changed: a code block with word wrap off cuts a long line at the block's edge, where the screen scrolls (`PAGES_MODE.md` §4.4 mirrors `white-space: pre`). Wrapping it in print would change the block's height, so the screen layout would have to wrap too.

The unit tests of M0 and M1 were audited against the testing rules of `AGENTS.md` (2026-11-30): tests that could not fail, restated a browser gate through mocks, or repeated a schema the code does not branch on were removed, 4,468 added lines to 3,367. Nine deliberate breaks of the print code (content read from the session doc, the busy flag, the layout-source rule, a failed image, the per-block Mermaid views and others) each fail a remaining test.

## 7. Milestones

All milestones are built on the one branch `TEC-3160` (decision, 2026-11-29); nothing merges to `main` before it is shippable.

- **M0, the stage.** Build §5.2 and the stage check. No user-visible change. Ends at the M0 gate; a failure that cannot be fixed stops the project for a decision.
- **M1, print through the stage (built).** §5.3 to §5.6. Closes TEC-3160's acceptance, TEC-3076, TEC-2988, TEC-3385 and the blank-lines half of TEC-3253.
- **M2, ddocs.new (code built 2026-11-30).** On ddocs.new's branch `TEC-3160` (base `staging`), pinned to the prerelease `7.3.1-pdf-rework.2` of this branch (npm tag `pdf-rework`; the checks below ran on `.0`, `.1` adds the Pageless paper rule of §5.3, and `.2` the review changes of 2026-12-01):
  - The folder view's `exportContent` call passes the doc's `fontFamily` and `customCSS` (from its decrypted styling), the font catalog and both image fetchers, and the hook gets `onExportError`.
  - The viewers that can print (document view, viewer edit, owner read-only, folder document viewer, version history) pass `onExportError`; before, only the main editor did, so a failed print from a viewer reached nobody.
  - The menu's print action no longer reports a rejected `printCurrentTab()` itself: the editor's `onExportError` already reports it with its stage, and the two made one failure two Sentry events.
  - Checked in the real app, signed out, in headless Chrome: a 53-page local doc printed with Cmd+P in Pageless (stage, progress pill shown) and in Pages (live, no pill) under light, dark and the four colour themes. The twelve PDFs are identical page for page, pixel for pixel, and have the 53 pages the editor's footer counts.
  - Not checked, because it needs an account: the folder-view export itself on a real doc with a chosen font, secure images and custom CSS, and a print from version history. Version history passes no document styling to `PreviewDdocEditor` (it shows the doc unstyled too), so it prints on A4 in the default font.
  - Manual QA (TEC-3408) passed on the ddocs.new preview with `.0`, the folder-view export on a real doc included (2026-12-01).
  - Left to do: resetting this package's version from the prerelease before the PR merges to `main`. The review changes of 2026-12-01 are in `.2` and have not been through manual QA in ddocs.new.

## 8. Left to the builder

Module boundaries and names; how the stage is hidden; how its contexts are supplied; whether one stage is cached between prints; chunking. Anything marked "to prove" is the builder's to probe before building on it, in jsdom where layout is not involved and in a real browser where it is.

## 9. Open questions

None that block this scope. The three questions that belong to the deferred download are in Appendix A.5.

## 10. Known gaps

- Export ▸ PDF still opens the print dialog (TEC-3162, deferred).
- A viewer's printout follows the owner's rendering, so it can differ from the viewer's own screen where a code block has word wrap or line numbers on.
- A browser that fails the container-query safety check resolves the stage's breakpoints from the window, so a narrow window there may lay out differently.
- The Pageless footer's page estimate uses the old print sheet and can disagree with the printed count.
- A default ddocs.new doc is in the operating system's font (Appendix A.3), so the same Pages doc can paginate differently on two operating systems. Print is correct on each device; this rework does not change it.

Open after M1:

- **Release condition: do not repin ddocs.new before M2.** A doc with an encrypted image fails from the folder view (stage `images`) until the consumer passes `ipfsImageFetchFn` and `fetchV1ImageFn` to `exportContent` (§5.6), which is M2's wiring.
- **`printCurrentTab()` both rejects and calls `onExportError`** (§5.5; decision, user, 2026-11-30), so a consumer that reports in both places logs one failure twice.
- **The headless hook's handler also receives watchdog timeouts** (`timeout:<stage>`; decision, user, 2026-11-30), so a job that passes 60 s and then fails reaches it twice (§5.5).
- **Each stage print fetches and decrypts every secure image twice**: once for the stage's node views, then again in the embed step of `buildPrintHtml`.
- **The progress element is `absolute` on `body`**, so on a host page that scrolls it can sit off screen.
- **Custom CSS is scoped one class higher in the stage and the print host** (`[data-ddoc-export-stage] .ProseMirror.ProseMirror`, `.ddoc-print-host .ProseMirror.ProseMirror`) than in the live editor (suspected; no doc known to be affected): a rule that relies on specificity can win on screen and lose on paper.
- **The strict content check on raw fragments** can fail a tab that the live editor would silently repair (suspected). The failure is reported as `stage-mount`; its `cause` names the node.
- **The live print path still renders Mermaid on `body`.** A print from the live layout that shows a diagram runs `renderMermaidBlocks` with no container, so mermaid adds and removes its temporary element on `body` during the build, as it did before M1. Only stage prints render inside the stage host (§5.2).

- **Custom CSS on in-editor stage prints.** `stageSourceFor` and `PrintInputs` carry no `customCSS`. A stage built for an in-editor print (a Pageless doc, an editor under 1024px, Split View, the other tabs of an all-tabs print) gets the author's CSS only because `DdocEditor` injects it as a global style (`.ProseMirror.ProseMirror`). If that injection is ever scoped to the editor's root, those prints lose it. The folder view and the headless hook pass it explicitly and do not depend on this.
- **Presentation mode** on a Pages doc in a window 1024–1025px wide loses the narrow 16:9 iframe rule, because its overlay sits inside the Pages root.
- **A second print request while a job runs is ignored without a message** (`'busy'`, §5.3; decision, user, 2026-11-30).
- **A new async node view must mark itself.** Readiness waits only for images, fonts and node views that set `data-ddoc-pending`. A node view whose height arrives after a fetch or a lazy import and sets no marker can settle on its placeholder's height. When one secure image has failed and another is still pending, the failure shows only after the images timeout ("Images did not load in time"), not at once.
- **`setContent` called twice at once** can resolve out of order, and after a swap whose settle fails `stage.placement` still holds the previous placement. Callers destroy the stage on failure and call it one at a time, so neither happens today. A refused swap now fails as `stage-mount` (§5.2).
- **Pending suggestions.** The layout-source rule is unit-tested, but nothing checks that the print HTML carries no suggestion content. Suggestions are decorations over the document, not content (AGENTS.md), and the print copy is built from the document, so it should not; no test shows it.
- **Tweets.** A tweet's reserved height is the one the open editor shows at its own width, so an editor narrower than the card's full width reserves a taller box than a wide one. A print with no editor on the tweet (the folder view, the other tabs of an all-tabs print) reserves only the box around the link, so the same doc can take fewer pages there than from the editor (§5.3). The gate's tweet case runs on the failure box, not a real card (§6.6).
- **A Mermaid block left in source whose code does not parse** shows its error box about 400 ms after the stage mounts, with no pending marker, so the stage can settle before or after the box appears and the breaks after such a block can differ by its height.
- **Only the open tab's Mermaid toggles are read.** An in-editor all-tabs print reads the open tab's blocks from its editor; every other tab prints in the state the editor opens a block in (§5.3), even when that tab's warm cached editor still shows a block toggled to the other state.
- **Not run for M1:** Safari, and the print check (the PDF compare) in any browser but Chrome. Firefox ran the stage check only (§6.6).
- **`TrailingNode` (v1)** appends an empty block to any editor built with its content in place: its plugin `init` tests the last top-level node, which is always a dBlock. `getTemporaryEditor` and the headless editors are built that way, so today's v1 exports and prints may carry a trailing empty block. It stays as it is (decision, 2026-11-27): fixing `init` would change their output. The stage is unaffected, because it refuses doc changes (§5.2).

Found in M0, settled in M1:

- **The stage's extensions are not the live editor's.** The stage's set is built with inert callbacks (§5.2), so a stage cannot call the live outline, error or comment callbacks.
- **Progress feedback.** Print and PDF export show the floating progress element on `body` (§5.3), not the in-text loader (decision, user, 2026-11-30).
- **Readiness.** Node views that load late mark themselves pending, and each check forces a layout pass, so a hidden tab no longer returns the last placement (§5.2).
- **Pending suggestions.** Print shows the clean document: a tab with a pending suggestion takes its layout from the stage (§5.3).
- **Secure images.** Readiness waits for the pending state and fails with stage `images` when an image cannot load (§5.2).
- **Not built in M0:** a mount can be cancelled with a signal; `schemaVersion` is checked against the extensions' schema; Tiptap's content check fails a mount whose content does not fit the schema; the stage check has run at zoom 1.5 on fixtures 01, 04 and 12 (§6.6); a Pageless doc that stores landscape prints landscape (§5.3).
- **A stage with no editor mounted** (the folder view) added and removed Tiptap's base style, and the print host then mounted without it. The print host now takes the style text from the stage (§6.6), and the folder page's no-visible-change record allows the base style and the container-query probe, which are not visible.
- **The author's custom CSS** reaches a stage through `customCSS` for the headless paths. For in-editor paths see the first open item.
- **Print at page width.** Fixture 12 (an iframe) prints the same lines as the live editor at A4 and Letter (§6.6).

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
