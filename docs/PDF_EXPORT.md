# Print and PDF rework (TEC-3160)

Status: M0 (the export stage) is built on branch `TEC-3160`, on top of `main` with the Tiptap 3.34 upgrade; nothing user-visible uses it yet. Its gate passed in Chrome and Firefox (336/336 each) and in Safari by hand (§6.5); after the rebase onto `main` Chrome was rerun (336/336) and Firefox is still to rerun. M1 and M2 are not built. Scope (decision, 2026-11-26): every print and PDF path takes its layout from one shared off-screen layout, and the output stays the browser's print dialog. A PDF file without the dialog (TEC-3162) is deferred; what was learned about it is in Appendix A. Sub-tickets in scope: TEC-3076 (spacing matches the editor), TEC-2988 (appearance), TEC-3385 (non-white themes), TEC-3253 (blank lines only). Read `docs/PAGES_MODE.md` first: this builds on its layout engine and its print path.

Markers: **decision** = the user decided it, **my call** = the author's proposal the user can overrule, **to prove** = not yet shown to work, with the milestone that proves it.

## 1. Intent

Every PDF and printout goes through `window.print()`, and today the result depends on which path produced it:

- A Pages doc printed from the open tab breaks where the screen does. The same doc exported from the folder view, or any tab except the open one in an all-tabs export, has no layout to take breaks from, so the browser picks them, and it prints in the system font because nothing passes the doc's font (TEC-3160: 10 pages against 9 for one test doc).
- A Pageless doc prints with a separate stylesheet (`CONTENT_STYLES` in `utils/handle-print.ts`: Arial, its own spacing, 0.83 inch margins), so it does not look like the editor (TEC-3076, TEC-2988).
- Output on non-white themes is wrong for some nodes (TEC-3385).

The rework gives every path the layout the Pages engine produces, whether or not the doc is open.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Every printout of a doc, with or without the doc open, for any tab, uses the layout the Pages engine produces. For a Pages doc that is the layout of the open tab.
2. A Pageless doc prints as Pages mode would lay it out on A4 (decision). Its on-screen rendering does not change.
3. The font comes from the doc's saved styling, not from an open editor.
4. Output is light (dark text on white paper) whatever theme is on screen.
5. Acceptance for TEC-3160: a folder-view export and File ▸ Print of the same Pages doc give the same page count and the same first line on every page.

**Non-goals**

- A PDF file without the print dialog (TEC-3162): deferred (decision). Export ▸ PDF keeps opening the dialog.
- Hanging indents (TEC-3253): a new editor feature, separate ticket. Blank lines appearing in the printout are covered (the Pages print copy keeps an empty paragraph's line, `PAGES_MODE.md` §4.3).
- Headers and footers.
- Markdown, HTML, ODT and text exports, and presentation-mode print (`handlePrint(slides)`).
- Changing how Pageless or Pages render on screen.
- The Pageless footer's page estimate (`createPageCounter`); it may now disagree with the printed page count (§10).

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
| The live editor's DOM | Exists only for the open tab, and only when Pages is active. Kept for exactly that case (§5.3). |
| The print host's static HTML (`mountContentPrintHost`) | No ProseMirror view, so the Pages engine cannot place breaks in it. Stays as the input to browser print. |
| A hidden iframe | Full isolation, but package code that uses the global `document` and `window` would silently read the wrong document. Rejected (my call). |
| **An off-screen, inert editor in the same document (the "export stage")** | **Picked (my call).** The same extensions, CSS and Pages engine as the screen, in a subtree of its own. To prove in M0. |

What the output is: the browser's print dialog, as today (decision). The alternatives for a downloadable file, and why the choice is deferred, are in Appendix A.

## 5. Design

### 5.1 Pipeline

```
open tab, Pages active ───────────────► live editor + its placement ──┐
                                                                      ├─► buildPrintHtml ─► handleContentPrint ─► print dialog
everything else ─► Y.Doc fragment ─► export stage + its placement ────┘
                   + styling, fonts
```

Print keeps today's proven mechanism (flat HTML plus forced breaks, `PAGES_MODE.md` §4.3). The only change is that every path now has a placement to give it.

### 5.2 The export stage

A Tiptap editor mounted off screen and made inert, laid out exactly as Pages mode lays out an open tab.

- **Content**: the tab's `Y.XmlFragment` converted with `yXmlFragmentToProsemirrorJSON`, as the temporary editors do today. The stage never reads a live view.
- **Extensions**: the same set the tab editor uses (`buildExtensionsForTab` for in-editor paths, `getHeadlessExtensions` for the headless hook), without Collaboration. Unlike `getTemporaryEditor`, it is rendered through React (`EditorContent`), so React node views render as they do on screen. The stage supplies whatever contexts those node views read (editor context, zoom at scale 1, comment store, editor width) with inert values.
- **It renders what the owner's editor shows** (my call). Some node views draw content differently when the editor is not editable: a code block drops word wrap and line numbers when `!editor.isEditable` (`code-block-node-view.tsx`), while the print HTML wraps by the node's attribute. Paper cannot scroll, so the owner's rendering is the reference. The stage's editor is therefore editable, and its host's `inert` attribute keeps anyone from reaching it. Print reads only the stage's placement, never its DOM, so the editing chrome inside it is harmless. A viewer's printout can therefore differ from that viewer's screen where a code block wraps (§10).
- **Inputs beyond content**: the image fetchers (`ipfsImageFetchFn`, `fetchV1ImageFn`), so secure images take their real height, and the doc's sanitised `customCSS`, which only the live `DdocEditor` injects today.
- **Host**: one element appended to `document.body`, never painted, never focusable, out of the accessibility tree (`aria-hidden`, `inert`), `pointer-events: none`, positioned so it adds nothing to any scroll area. It must be laid out (not `display: none`), because the Pages engine measures it.
- **Nothing leaves the host.** A node view that appends to `document.body` (the table row's controls did) appends to the stage host when its editor's element is inside one. The stage's editor is created with an element already under the host, because Tiptap 3.34 builds node views once in a detached element before `EditorContent` moves them.
- **It never edits its document.** A stage-only plugin refuses every doc-changing transaction. Without it the v1 `TrailingNode` appends an empty block to any editor built with its content in place, and the stage's doc is one block longer than the tab's.
- **Width**: the host gives the editor a fixed desktop width (my call: 1280px), with the container-query class the live root uses and the root's `--ddoc-page-text-h` (media is capped to the page with it), so content rules resolve as on a desktop screen whatever the real window is. Node views that ask for the editor's width in JS get the same number through `EditorWidthContext`; without it they read the window (a code block wraps its gutter differently on a phone). A phone therefore prints the same pages as a laptop. Pages content must not depend on editor width at or above 1024px; M0 checks it at 1024, 1280 and 1600.
- **Pages engine**: `setPagination({ enabled: true, running: true, pageSetup, orientation, zoom: 1 })`, then `storage.pagination.flush()` for the placement. `pageSetup` is the doc's own when its mode is `pages`; otherwise `{ mode: 'pages', paper: 'a4' }` (decision). The stage does not use `isPagesActive`: that gate is about the live editor's width.
- **Styling**: `documentStyling.fontFamily` and `customCSS` apply as they do on the live canvas wrapper. Theme colours do not reach the paper: that is already the job of the print host (`readLightThemeTokens`, `PAGES_MODE.md` §4.4). The stage only has to lay out, and colours do not move a line.
- **Ready** means: the doc's fonts are loaded (`ensureLoaded` for each family used, then `document.fonts.ready`), images have decoded or failed, and the Pages engine reports settled. Each wait has a timeout that fails the print with a named stage (§5.5).
- **Teardown**: the editor is destroyed and the host removed, also on failure. All-tabs print reuses one stage and swaps content tab by tab (M1: the swap needs its own entry point, because the stage refuses doc changes, and readiness must be awaited again after it).

**The stage equals the screen** (to prove, M0). For a Pages doc the stage's placement must equal the live editor's: same page count, same `pageStarts`. The stage runs the same editable node views as the owner's editor, so what can still differ is its surroundings: the width it resolves breakpoints against, the ancestors CSS keys on, the React contexts node views read, and fonts or images that have not loaded. M0 finds what is left. If a difference cannot be removed, M0 stops and the design returns to the user.

### 5.3 Print

`buildPrintHtml` gets an editor and a placement on every path in `PAGES_MODE.md` §13.2:

| Path | Layout source |
| -- | -- |
| Open tab with Pages active: `printCurrentTab()`, Cmd/Ctrl+P, toolbar Print, Export ▸ PDF | The live editor and its placement, as today (my call: this path already matches the screen and adds no wait). |
| Open tab without active Pages: a Pageless doc, an editor under 1024px, Split View, version history | The stage. |
| All-tabs print: the open tab | As the two rows above. |
| All-tabs print: every other tab | The stage, one tab at a time. Each tab and each tab-title page starts a new page, as today. |
| Headless hook (`useExportHeadlessEditorContent`, the folder view) | The stage. |

- **Print shows the clean document** (decision, 2026-11-27): pending suggestions do not take space on paper. Their inline widgets take space on screen, so a tab with pending suggestions takes its layout from the stage even when Pages is active, and the first row of the table applies only to a tab without them. M1 also checks what the print HTML itself carries for a suggestion.
- `rootStyle` is read from whichever editor supplied the layout.
- A Pageless doc prints on A4 through the Pages print CSS (decision). It gains what Pages print has: 1 inch margins, the editor's fonts and spacing, and the page number at the bottom right (my call: no special case).
- The Pageless print sheet (`CONTENT_STYLES`, `MAIN_DOCUMENT_PRINT_BASELINE`, section splitting) is no longer used by the editor's own paths. `handleContentPrint(html)` stays exported with its current behaviour for a consumer that passes raw HTML.
- "Pages wanted but not active prints with the browser's breaks" (`PAGES_MODE.md` §4.3, §13.2) no longer exists as a case.

### 5.4 Themes (TEC-3385)

Every path now prints through the Pages print host, which carries the light colour tokens whatever theme class sits above it. The ticket has no description; the assumption is that it reports the Pageless path printing theme colours, which this removes. M1 checks the ticket's case in each theme and under a custom `canvasBackground`.

### 5.5 Failure

- Every failure reaches `onExportError(error, { format: 'pdf', stage })` with a named stage: `stage-mount`, `fonts`, `images`, `layout`, `timeout`, plus today's.
- If the stage fails, the print fails visibly. There is no silent return to browser-chosen breaks.
- While the stage is preparing, the existing export loader shows; a print that needs no stage opens as fast as today.

### 5.6 Public surface

All additive.

- `HeadlessEditorExportOption` gains `fontFamily?: string`, `fonts?: FontDescriptor[]` (the folder view mounts no editor, so no catalog is registered there today), `customCSS?: string`, `ipfsImageFetchFn` and `fetchV1ImageFn`. `pageSetup` and `orientation` stay. A doc with secure images printed without the fetchers fails with stage `images`; it does not print with wrong heights.
- The headless hook's `onExportError` takes the same `(error, context)` shape as the editor's, and failures reach it.
- `printCurrentTab()` keeps its signature and joins the published typings (ddocs.new's `print-action.ts` notes it is missing).
- ddocs.new: the folder view passes the doc's font, its catalog, its custom CSS and the image fetchers; Sentry wiring for the new stages.

### 5.7 Performance (targets to confirm in M0, my call)

- Stage mount to settled: under 1.5 s for a 20-page text doc on a mid-range laptop.
- ~~The 50,000-word fixture (11) stages without a main-thread block over 200 ms beyond what one Pages pass costs today.~~ Dropped (decision, 2026-11-27): M0 measured one block of about 520 ms for that doc (§6.5), and it is accepted. In return the user must see in-progress feedback: M1 shows it and lets it paint before the stage mount starts, so the block never lands on an unchanged screen.
- The live editor stays responsive while a stage is up.

## 6. Verification

### 6.1 Tools

- **Stage check**: a section in the demo's Pages panel that mounts a stage for the open doc and compares its placement with the live editor's, page start by page start. It runs in any browser by hand.
- **Print check**: `scripts/pages-print-check.cjs` already prints through `Page.printToPDF` and reads the PDF back. It gains the folder-view case (the headless hook against the same doc) so goal 5 is a machine check.

### 6.2 Gates

| Milestone | Gate |
| -- | -- |
| M0 | Stage placement equals live placement on every Pages fixture × v1/v2 × A4/Letter (landscape where the fixture lists it), in dark and light themes, at editor widths 1024, 1280 and 1600, in Chrome, Safari and Firefox. Zero visible change (§6.3). |
| M1 | Goal 5 through the print check: folder-view export and File ▸ Print give the same page count and first lines, on every fixture. A Pageless doc prints as its Pages A4 layout. Dark and custom-background themes print light. The paths in §5.3 each have a test. |
| M2 | The same in ddocs.new on a real doc with a chosen font, secure images and custom CSS. |

### 6.3 The no-visible-change test

While a stage is mounted and a print is prepared, a `MutationObserver` on the document records every attribute and child-list change outside the stage host and the print host, and a layout-shift observer runs. The test passes only if both record nothing, the live editor's scroll position, selection and focused element are unchanged, and any `<style>` added has selectors scoped to those hosts or to `@media print`. This runs in the stage check and as a unit test where jsdom allows.

As built (`package/export-stage/visible-change.ts`): a host is an element that was one when recording started or that arrived on `body` already marked, so marking a live element later hides nothing. Scroll, focus and selection also fail on any event outside a host between start and stop, so a move that returns is caught. Each mutation line names the node added or removed. What a `MutationObserver` cannot see: CSS rule changes (`insertRule`, `adoptedStyleSheets`), `document.fonts.add`, shadow roots and iframes, and a caret inside an `<input>` or `<textarea>`.

### 6.4 Unit tests (vitest)

Stage teardown on failure; the new headless options; each path in §5.3 choosing its layout source; a Pageless doc getting the A4 Pages setup; `onExportError` stages. Behaviour that differs by schema gets a v1 and a v2 case.

### 6.5 M0 results (2026-11-26, Tiptap 3.34)

The check is `window.__ddocPages.stageCheck()` in the demo (the "Stage check" button in the Pages panel). `node scripts/stage-check.cjs` runs it in headless Chrome over the matrix of §6.2: 12 fixtures × v1/v2 × A4/Letter (landscape for 01 and 04) × light/dark × editor widths 1024/1280/1600 = 336 cases. A case passes when all of these hold:

- the page starts and the doc size are equal;
- no top-level block differs in content height by more than 0.5px (the engine's own spacers are subtracted: in headless Chrome an in-text spacer rounds to 228 or 229px between otherwise identical runs);
- the recorder of §6.3 is clean, from before the mount until two frames and 500 ms after the stage is destroyed;
- the live editor's `.ProseMirror` rect, its scroller's `scrollHeight` and `scrollTop`, and its own placement read the same before and after (the only layout measure in Firefox and Safari, which have no layout-shift entries);
- the Yjs state vector is unchanged. A state vector does not show a write that only deletes; M1 should count Yjs updates instead.

A result holds for the Tiptap version it ran on; rerun the matrix when the base changes. The table is the run on the upgrade branch. After the rebase onto `main` (2026-11-29, v7.3.0) Chrome was rerun: 336/336. Firefox has not been rerun on `main` yet.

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

## 7. Milestones

All milestones are built on the one branch `TEC-3160` (decision, 2026-11-29); nothing merges to `main` before it is shippable.

- **M0, the stage.** Build §5.2 and the stage check. No user-visible change. Ends at the M0 gate; a failure that cannot be fixed stops the project for a decision.
- **M1, print through the stage.** §5.3 to §5.6. Closes TEC-3160's acceptance, TEC-3076, TEC-2988, TEC-3385 and the blank-lines half of TEC-3253.
- **M2, ddocs.new.** Folder-view wiring, Sentry stages, manual QA.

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

Found in M0, to settle in M1:

- **The stage's extensions must not be the live editor's.** Extensions taken from a live editor carry its callbacks (outline updates, error toasts, comment callbacks), and a stage calls them: a probe showed the live `onTocUpdate` firing from a stage, with an empty list when the stage held other content. In M0's check the stage holds the same tab, so nothing visible changes. M1 stages other tabs, so it must build the stage's set with inert callbacks and test that live ones never fire.
- **Readiness is "quiet for 100 ms".** It waits for images in the host and for fonts that are loading. It does not know about a node view that takes its height after a fetch (secure images below, tweets, a lazily imported diagram), and in a hidden tab no new pass is scheduled, so it can return the last placement. M1: a readiness signal per async node view, and a forced pass per check.
- **Pending suggestions.** Add and replace suggestions draw inline widgets that take space on screen, and they resolve through the Yjs sync state a stage does not have. A doc with pending suggestions can paginate differently live and staged. The stage is the reference (decision, §5.3): print shows the clean document. No fixture has suggestions, so M1 adds one.
- **Secure images.** `SecureImageV2` shows a 500×300 skeleton with no `<img>` until its fetch resolves, so readiness can settle on the skeleton's height. M1 readiness must wait for that state. The demo has no encrypted images.
- **Not built in M0, small:** no way to cancel a mount in progress; the `schemaVersion` option is not checked against the extensions' schema; Tiptap silently repairs content that does not fit the schema, so a stage could lay out a stripped doc; the check has not been run at a zoom other than 100%; a Pageless doc that stores landscape becomes A4 portrait.
- **A stage with no editor mounted** (the folder view) is not clean under §6.3 today: Tiptap inserts and removes its base `<style>`, and the container-query probe runs once on `body`. Neither is visible, but the headless path has to account for them.
- **The author's custom CSS** reaches a stage only while a live `DdocEditor` has injected it (§5.2 lists it as an input).
- **`TrailingNode` (v1)** appends an empty block to any editor built with its content in place: its plugin `init` tests the last top-level node, which is always a dBlock. `getTemporaryEditor` and the headless editors are built that way, so today's v1 exports and prints may carry a trailing empty block. It stays as it is (decision, 2026-11-27): fixing `init` would change their output. The stage is unaffected, because it refuses doc changes (§5.2).
- **Presentation mode** on a Pages doc in a window 1024–1025px wide loses the narrow 16:9 iframe rule, because its overlay sits inside the Pages root.
- **Print at page width.** Width-keyed `@media` rules can match at the print page's width while the screen's Pages layout is wider. M1's print check should cover a doc with an iframe.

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
