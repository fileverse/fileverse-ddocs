/* Pages mode gate: on-screen sheets, and does Chrome's print break pages where
 * the screen does? (docs/PAGES_MODE.md §6.3, §12.12)
 *
 * Usage:
 *   cd demo && npx vite --port 5174       # in another terminal
 *   npm i --no-save pdfjs-dist@4.10.38     # once; kept out of package.json
 *   node scripts/pages-print-check.cjs "$(mktemp -d)" [--base http://localhost:5174/] [--only 01,04]
 *   node scripts/pages-print-check.cjs "$(mktemp -d)" --invariants   # I1, I2, Enter at the end
 *   node scripts/pages-print-check.cjs --pdf-dir <folder>   # PDFs printed by hand, debug markers on
 *   node scripts/pages-print-check.cjs [dir] --stage   # print through the export stage (M1 gate)
 *
 * Each case loads a fixture in a real (headless) Chrome, waits for the passes
 * to settle (and checks none runs in the next 2 s), checks every leaf sits on a
 * sheet (I4), checks screen vs print-root block heights, prints to PDF with
 * §Pn§ markers on every page start of the plugin's placement, and reads them
 * back: page n must carry exactly §Pn§, and the PDF has the store's page count.
 *
 * --stage (docs/PDF_EXPORT.md §6.2, M1): per fixture, schema and paper, the
 * live print, the editor page's stage print, the tab print and the folder
 * page's export through the headless hook have the same pages, every line of
 * every page compared (live Mermaid blocks switched to preview first); a
 * two-tab doc's all-tabs export equals its title pages and each tab's own PDF;
 * the folder export changes nothing visible; Pageless prints as the Pages
 * layout of the paper it stores; the stage print's colours and the paper's do not follow the theme
 * (dark, the four colour themes) or the canvas background; custom CSS and a
 * catalog doc font reach the folder export as they reach the editor.
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const WebSocket = require(path.join(REPO, 'node_modules/ws'));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9381;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadPdfText() {
  let pdfjs;
  try {
    pdfjs = await import(
      path.join(REPO, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')
    );
  } catch {
    console.error('pdfjs-dist missing: npm i --no-save pdfjs-dist@4.10.38');
    process.exit(2);
  }
  // `byPosition`: items top to bottom, then left to right, not in stream
  // order (Chrome emits a run with a debug marker after its neighbours);
  // `pages.lines` then holds each page's text grouped by baseline.
  return async (bytes, { byPosition = false } = {}) => {
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(bytes),
      disableFontFace: true,
      verbosity: 0,
    }).promise;
    const pages = [];
    pages.lines = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const content = await (await doc.getPage(n)).getTextContent();
      const items = content.items.filter((item) => item.str);
      if (byPosition) {
        const y = (item) => Math.round(item.transform[5]);
        items.sort((a, b) => y(b) - y(a) || a.transform[4] - b.transform[4]);
        pages.lines.push(groupLines(items));
      }
      pages.push(items.map((item) => item.str).join(''));
    }
    return pages;
  };
}

const stripText = (text) =>
  text.replace(/§\s*P\s*\d+\s*§/g, '').replace(/\s+/g, '');

// Items sorted top to bottom; a line ends where the baseline moves by > 2pt.
function groupLines(items) {
  const lines = [];
  let line = null;
  for (const item of items) {
    const y = item.transform[5];
    if (!line || Math.abs(line.y - y) > 2) {
      line = { y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }
  return lines
    .map((l) =>
      stripText(
        l.items
          .sort((a, b) => a.transform[4] - b.transform[4])
          .map((item) => item.str)
          .join(''),
      ),
    )
    .filter(Boolean);
}

const firstText = (text) =>
  text
    .replace(/§\s*P\s*\d+\s*§/g, '')
    .trim()
    .slice(0, 40);

async function checkFolder(dir, pdfText, checkMarkers) {
  let failed = 0;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.pdf'))) {
    const pages = await pdfText(fs.readFileSync(path.join(dir, file)));
    const result = checkMarkers(pages);
    if (!result.ok) failed += 1;
    console.log(
      `${result.ok ? 'PASS' : 'FAIL'}  ${file}  pages ${pages.length}${
        result.ok ? '' : `  ${result.problems[0]}`
      }`,
    );
  }
  process.exit(failed ? 1 : 0);
}

const getJson = (p) =>
  new Promise((res, rej) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
        let d = '';
        r.on('data', (c) => (d += c));
        r.on('end', () => res(JSON.parse(d)));
      })
      .on('error', rej);
  });

async function openChrome(profile) {
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--window-size=1600,1100',
    'about:blank',
  ]);
  let targets = null;
  for (let i = 0; i < 40 && !targets; i += 1) {
    try {
      targets = await getJson('/json/list');
    } catch {
      await sleep(500);
    }
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 256e6 });
  await new Promise((r) => ws.on('open', r));
  let msgId = 0;
  const pending = new Map();
  const errors = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(
        (m.params.exceptionDetails.exception?.description || '').slice(0, 160),
      );
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      const text = m.params.args.map((a) => a.value ?? '').join(' ');
      if (text.includes('ddoc pagination')) errors.push(text.slice(0, 160));
    }
  });
  const send = (method, params = {}) =>
    new Promise((res) => {
      const id = ++msgId;
      pending.set(id, res);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      timeout: 120000,
    });
    if (r.result.exceptionDetails) {
      throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    }
    return r.result.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  const close = async () => {
    ws.close();
    chrome.kill();
    await sleep(800);
  };
  return { send, ev, errors, close };
}

// Waits for this navigation's page: right after Page.navigate the previous
// page (already ready) can still answer, so the whole query must match.
const waitReady = (ev, search) =>
  ev(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 60000;
    const tick = () => {
      const isThisPage = location.search === ${JSON.stringify(`?${search}`)};
      if (isThisPage && window.__ddocPages?.ready) return resolve(true);
      if (Date.now() > deadline) return reject(new Error('fixture never ready'));
      setTimeout(tick, 150);
    };
    tick();
  })`);

// Resolves with pass() once no pass is pending, two frames later.
const waitSettled = (ev) =>
  ev(`new Promise((resolve) => {
    const deadline = Date.now() + 20000;
    const frames = () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const tick = async () => {
      const p = window.__ddocPages.pass();
      if (p && p.passCount > 0 && p.settled) {
        await frames();
        const again = window.__ddocPages.pass();
        if (again.settled) return resolve(again);
      }
      if (Date.now() > deadline) return resolve(p);
      setTimeout(tick, 50);
    };
    tick();
  })`);

const THEMES = { light: 'Light mode', dark: 'Dark mode' };

async function setTheme(ev, theme) {
  const clicked = await ev(`(() => {
    const button = document.querySelector('button[aria-label=${JSON.stringify(THEMES[theme])}]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`theme button "${THEMES[theme]}" missing`);
  const matched = await ev(`new Promise((resolve) => {
    const deadline = Date.now() + 5000;
    const tick = () => {
      const classes = document.documentElement.classList;
      if (classes.contains(${JSON.stringify(theme)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(tick, 50);
    };
    tick();
  })`);
  if (!matched) {
    const className = await ev('document.documentElement.className');
    throw new Error(`theme ${theme} not applied (html class "${className}")`);
  }
}

// The demo's live editor shows Mermaid source until toggled: switch every
// live block through its own toggle and wait for its SVG. Any block left
// unswitched throws.
const PREVIEW_MERMAID_JS = `new Promise((resolve) => {
  const outside = (el) =>
    !el.closest('[data-ddoc-export-stage], .ddoc-print-host');
  const editor = window.__ddoc.current.getEditor();
  let expected = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === 'mermaid') {
      expected += 1;
    }
  });
  const blocks = () =>
    [...editor.view.dom.querySelectorAll('pre[data-mermaid-view]')].filter(outside);
  const found = blocks();
  if (found.length !== expected) {
    return resolve({ error: found.length + ' Mermaid views in the page, ' + expected + ' in the doc' });
  }
  for (const pre of found) {
    if (pre.getAttribute('data-mermaid-view') === 'preview') continue;
    const toggle = pre.querySelector('button[role="switch"][data-testid="toggle"]');
    if (!toggle) return resolve({ error: 'a Mermaid block has no toggle' });
    toggle.click();
  }
  const deadline = Date.now() + 15000;
  const tick = () => {
    const now = blocks();
    const failed = now.find((pre) => pre.querySelector('.color-text-danger'));
    if (failed) {
      return resolve({ error: 'a Mermaid block failed to render: ' + failed.querySelector('.color-text-danger').textContent.slice(0, 120) });
    }
    const done = now.every(
      (pre) =>
        pre.getAttribute('data-mermaid-view') === 'preview' &&
        pre.querySelector('svg[id^="mermaid-"]') &&
        !pre.closest('[data-ddoc-pending]'),
    );
    if (done) return resolve({ switched: now.length });
    if (Date.now() > deadline) {
      const left = now.filter((pre) => pre.getAttribute('data-mermaid-view') !== 'preview').length;
      return resolve({ error: left + ' of ' + now.length + ' Mermaid blocks not in preview after 15 s' });
    }
    setTimeout(tick, 100);
  };
  tick();
})`;

async function previewLiveMermaid(ev) {
  const out = await ev(PREVIEW_MERMAID_JS);
  if (!out || out.error) {
    throw new Error(`live Mermaid preview: ${out ? out.error : 'no result'}`);
  }
  return out.switched;
}

let navigations = 0;
async function open(chrome, base, c, extra = {}) {
  // One doc per schema: the schema is stamped when a doc is created.
  const doc = extra.doc || `pages-m0-${c.schema}`;
  const query = new URLSearchParams({
    doc,
    pagesFixture: c.id,
    paper: c.paper || 'a4',
  });
  if (c.landscape) query.set('orientation', 'landscape');
  if (c.schema === 'v1') query.set('v1', '1');
  if (extra.mode) query.set('mode', extra.mode);
  Object.entries(extra.params ?? {}).forEach(([k, v]) => query.set(k, v));
  // A fresh URL every time, so waitReady never sees the previous page.
  query.set('n', String((navigations += 1)));
  await chrome.send('Page.navigate', { url: `${base}?${query}` });
  await waitReady(chrome.ev, query.toString());
  const stamp = await chrome.ev(
    `window.__ddoc.current.getYdoc().getMap('ddocMeta').get('schemaVersion') ?? null`,
  );
  return (stamp === 2 ? 'v2' : 'v1') === c.schema
    ? null
    : `schema stamp ${stamp}`;
}

const editorJs = 'window.__ddoc.current.getEditor()';

async function runCase(chrome, base, c, pdfText, checkMarkers, pdfDir) {
  const wrongSchema = await open(chrome, base, c);
  if (wrongSchema) return { ...c, result: 'SKIP', problems: [wrongSchema] };
  const problems = [];
  if (c.id === '02c') {
    const collapsed = await chrome.ev(`(() => {
      let n = 0;
      ${editorJs}.state.doc.descendants((node) => { if (node.attrs.isCollapsed) n += 1; });
      return n;
    })()`);
    if (!collapsed) problems.push('02c: no collapsed heading in the doc');
  }
  // Settles: passes stop, and none runs without a trigger.
  const settled = await waitSettled(chrome.ev);
  await sleep(2000);
  const later = await chrome.ev('window.__ddocPages.pass()');
  const settleOk =
    settled?.settled && later.passCount === settled.passCount && later.settled;
  if (!settleOk) {
    problems.push(
      `settle: ${settled?.passCount} passes, ${later.passCount} after 2 s`,
    );
  }
  const sheets = await chrome.ev('window.__ddocPages.sheetCheck()');
  problems.push(...(sheets?.problems ?? ['sheetCheck: no store']).slice(0, 3));
  const storePages = later.pageCount;
  const breaks = await chrome.ev('window.__ddocPages.breaks()');
  const parity = await chrome.ev('window.__ddocPages.parity()');
  await chrome.ev('window.__ddocPages.mountPrint(true)');
  const pdf = await chrome.send('Page.printToPDF', {
    preferCSSPageSize: true,
    printBackground: true,
  });
  await chrome.ev('window.__ddocPages.unmountPrint()');
  const bytes = Buffer.from(pdf.result.data, 'base64');
  const name = `${c.id}-${c.schema}-${c.paper}${c.landscape ? '-landscape' : ''}.pdf`;
  fs.writeFileSync(path.join(pdfDir, name), bytes);
  const pages = await pdfText(bytes);
  const continued = breaks.pageStarts
    .map((start, i) => (start.kind === 'continued' ? i + 1 : 0))
    .filter(Boolean);
  const markers = checkMarkers(pages, storePages, continued);
  if (breaks.pageCount !== storePages) {
    problems.push(`placement ${breaks.pageCount} pages, store ${storePages}`);
  }
  problems.push(
    ...(parity.ok
      ? []
      : parity.mismatches
          .slice(0, 2)
          .map(
            (m) =>
              `parity #${m.index} ${m.tag} screen ${m.screen} print ${m.print} "${m.text}"`,
          )),
    ...markers.problems.slice(0, 2),
  );
  // First text of the first mismatched page, to find it on screen.
  const badPage = markers.problems
    .map((p) => /^page (\d+)/.exec(p)?.[1])
    .find(Boolean);
  if (badPage) {
    problems.push(
      `printed page ${badPage} starts "${firstText(pages[badPage - 1])}", predicted "${
        breaks.pageFirstText[badPage - 1] ?? '-'
      }"`,
    );
  }
  const sheetOk = !!sheets?.ok;
  return {
    ...c,
    sheets: sheetOk ? 'ok' : `${sheets?.problems.length ?? '-'} bad`,
    markers: markers.ok ? 'ok' : `${markers.problems.length} bad`,
    parity: parity.ok ? 'ok' : `${parity.mismatches.length} diff`,
    pages: `${storePages}/${pages.length}`,
    settle: settleOk ? `ok (${later.passCount})` : 'FAIL',
    result:
      markers.ok && parity.ok && sheetOk && settleOk && problems.length === 0
        ? 'PASS'
        : 'FAIL',
    problems,
  };
}

// Fixture 01 at zoom 1.5, Fit and 0.75: same placement as 1, every leaf on a
// sheet, and the zoom's pass does not dispatch (breaks do not move with zoom).
async function zoomCheck(chrome, base, schema) {
  await open(chrome, base, { id: '01', schema, paper: 'a4' });
  // Counts every dispatching pass, so a transient A -> A' -> A shows too.
  const at = async (zoom) => {
    const before = await waitSettled(chrome.ev);
    await chrome.ev(`window.__ddocPages.setZoomLevel(${JSON.stringify(zoom)})`);
    await sleep(400);
    const pass = await waitSettled(chrome.ev);
    const b = await chrome.ev('window.__ddocPages.breaks()');
    const sheets = await chrome.ev('window.__ddocPages.sheetCheck()');
    return {
      placement: JSON.stringify(b.spacers),
      dispatched: pass.dispatches !== before.dispatches,
      sheets,
    };
  };
  const one = await at('1');
  const results = [];
  let ok = true;
  for (const zoom of ['1.5', 'fit', '0.75']) {
    const r = await at(zoom);
    const same = r.placement === one.placement;
    ok = ok && same && !r.dispatched && r.sheets.ok;
    results.push(
      `${zoom}: ${same ? 'same' : 'DIFFERENT'}, sheets ${
        r.sheets.ok ? 'ok' : r.sheets.problems[0]
      }${r.dispatched ? ', DISPATCHED' : ''}`,
    );
  }
  await at('1');
  return { ok, text: results.join('; ') };
}

const KEYS = {
  Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Backspace: { code: 'Backspace', windowsVirtualKeyCode: 8 },
};
async function press(chrome, key) {
  await chrome.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key,
    ...KEYS[key],
  });
  await chrome.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    ...KEYS[key],
  });
}

const activeTab = (ev) =>
  ev(
    `document.querySelector('[data-testid^="tab-item-"][data-active="true"]')?.dataset.testid ?? null`,
  );

// I1 (§12.12): no Yjs write from 50+ passes driven by zooms, resizes and tab
// switches. A tab switch writes the host's tab-manager map (tabs_state) itself,
// so the check is: every tab's XmlFragment content is unchanged, and no Yjs
// transaction touched anything outside tabs_state.
async function noWrites(chrome, base, schema) {
  const doc = `pages-inv-${schema}`;
  await open(chrome, base, { id: '10', schema }, { doc });
  let tabs = await chrome.ev(
    `[...document.querySelectorAll('[data-testid^="tab-item-"]')].map((e) => e.dataset.testid)`,
  );
  if (tabs.length < 2) {
    await chrome.ev('window.__ddoc.current.createTab()');
    await sleep(1000);
    tabs = await chrome.ev(
      `[...document.querySelectorAll('[data-testid^="tab-item-"]')].map((e) => e.dataset.testid)`,
    );
  }
  const click = (id) =>
    chrome.ev(`document.querySelector('[data-testid="${id}"]').click()`);
  await click('tab-item-default');
  await sleep(500);
  await waitSettled(chrome.ev);

  await chrome.ev('window.__ddocPages.watchWrites()');
  const before = await chrome.ev('window.__ddocPages.tabContent()');
  // Per tab editor: its pass and dispatch counters (they restart on enable).
  const seen = {};
  let passes = 0;
  let dispatches = 0;
  const count = async () => {
    const tab = await activeTab(chrome.ev);
    const p = await waitSettled(chrome.ev);
    if (!p) return;
    const last = seen[tab] ?? { passCount: 0, dispatches: 0 };
    const grew = p.passCount >= last.passCount;
    passes += grew ? p.passCount - last.passCount : p.passCount;
    dispatches += grew ? p.dispatches - last.dispatches : p.dispatches;
    seen[tab] = p;
  };
  await count();
  passes = 0;
  dispatches = 0;
  const zooms = ['1.5', 'fit', '0.75', '1'];
  for (let i = 0; i < 60 && passes < 50; i += 1) {
    if (i % 5 === 4) {
      await click(tabs.find((t) => t !== 'tab-item-default'));
      await sleep(300);
      await count();
      await click('tab-item-default');
    } else if (i % 5 === 2) {
      await chrome.send('Emulation.setDeviceMetricsOverride', {
        width: i % 2 ? 1300 : 1600,
        height: 1100,
        deviceScaleFactor: 1,
        mobile: false,
      });
    } else {
      await chrome.ev(
        `window.__ddocPages.setZoomLevel(${JSON.stringify(zooms[i % 4])})`,
      );
    }
    await sleep(300);
    await count();
  }
  await chrome.send('Emulation.clearDeviceMetricsOverride');
  await chrome.ev(`window.__ddocPages.setZoomLevel('1')`);
  const after = await chrome.ev('window.__ddocPages.tabContent()');
  const writes = await chrome.ev('window.__ddocPages.writes()');
  const foreign = writes.filter((w) => !w.startsWith('tabs_state'));
  const fragments = JSON.parse(after).length;
  const ok =
    passes >= 50 && dispatches === 0 && before === after && !foreign.length;
  return {
    ok,
    text: `${passes} passes, ${dispatches} dispatched, content of ${fragments} tabs ${
      before === after ? 'equal' : 'CHANGED'
    }, writes outside tabs_state: ${
      foreign.length ? [...new Set(foreign)].join(', ') : 'none'
    } (tab manager: ${writes.length - foreign.length})`,
  };
}

const SCRIPT = [
  ['text', 'Alpha beta gamma delta'],
  ['wait'],
  ['key', 'Enter'],
  ['text', 'Second line typed here'],
  ['wait'],
  ['text', ' and more words'],
  ['wait'],
  ['key', 'Enter'],
  ['key', 'Enter'],
  ['text', 'Third block'],
  ['wait'],
  ['key', 'Backspace'],
  ['key', 'Backspace'],
  ['wait'],
];

// I2 (§12.12): the same typing undoes in the same steps in Pages and
// Pageless. Each pause outlasts the undo capture (500 ms) and the pass
// debounce (300 ms), so a pass runs between typing groups and between undos.
// Then a dispatching pass inside the capture window: Enter at the end until
// the caret pass opens a page, and type at once. A pass that split the undo
// group would cost Pages one more step. Pageless presses the same Enters.
async function undoSteps(chrome, base, schema, mode, enters) {
  // A fresh doc: the v1 loader sometimes appends to an existing one.
  const doc = `pages-i2-${schema}-${mode}-${Date.now()}`;
  await open(chrome, base, { id: '10', schema }, { doc, mode });
  await chrome.ev(`(() => {
    const ed = ${editorJs};
    const ids = [...document.querySelectorAll('[data-testid^="tab-item-"]')];
    ids.find((e) => e.dataset.testid === 'tab-item-default')?.click();
    return ed ? true : false;
  })()`);
  await sleep(1000);
  const baseline = await chrome.ev(`JSON.stringify(${editorJs}.getJSON())`);
  // End of the second textblock, under the title.
  await chrome.ev(`(() => {
    const ed = ${editorJs};
    let seen = 0;
    let at = null;
    ed.state.doc.descendants((node, pos) => {
      if (at === null && node.isTextblock && ++seen === 2) at = pos + node.nodeSize - 1;
    });
    ed.commands.focus(at);
  })()`);
  for (const [kind, arg] of SCRIPT) {
    if (kind === 'text') await chrome.send('Input.insertText', { text: arg });
    if (kind === 'key') await press(chrome, arg);
    if (kind === 'wait') await sleep(800);
  }
  await chrome.ev(`${editorJs}.commands.focus('end')`);
  const dispatchesNow = () =>
    chrome.ev('window.__ddocPages.pass()?.dispatches ?? 0');
  const d0 = await dispatchesNow();
  let n = 0;
  let windowMs = 0;
  while (n < (enters ?? 80)) {
    await press(chrome, 'Enter');
    n += 1;
    const last = n === enters;
    // In the page, so the text follows the pass by one frame: wait two
    // frames, and if that Enter's pass dispatched (or it is Pageless's last
    // Enter), type right away.
    windowMs = await chrome.ev(`new Promise((resolve) => {
      const t0 = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const d = window.__ddocPages.pass()?.dispatches ?? 0;
        if (${last} || (${enters === undefined} && d > ${d0})) {
          const ed = ${editorJs};
          ed.view.dispatch(ed.state.tr.insertText('after the break'));
          resolve(performance.now() - t0);
        } else resolve(null);
      }));
    })`);
    if (windowMs !== null) break;
  }
  const dispatched = (await dispatchesNow()) > d0;
  await sleep(800);
  const typed = await chrome.ev(`${editorJs}.state.doc.textContent`);
  let steps = 0;
  let back = false;
  for (; steps < 60; steps += 1) {
    back = await chrome.ev(
      `JSON.stringify(${editorJs}.getJSON()) === ${JSON.stringify(baseline)}`,
    );
    if (back) break;
    await chrome.ev(`${editorJs}.commands.undo()`);
    await sleep(450);
  }
  return { steps, back, typed, enters: n, windowMs, dispatched };
}

// Review focus 1: Enter held at the end of the last page. After each key and
// two frames, the caret is on a sheet and the store has grown to hold it.
// Prose (01), so a tall table (10) does not mask the result.
async function enterAtEnd(chrome, base, schema) {
  await open(
    chrome,
    base,
    { id: '01', schema },
    { doc: `pages-inv-${schema}` },
  );
  await waitSettled(chrome.ev);
  const start = await chrome.ev('window.__ddocPages.pass().pageCount');
  await chrome.ev(`${editorJs}.commands.focus('end')`);
  const bad = [];
  for (let i = 0; i < 60; i += 1) {
    await press(chrome, 'Enter');
    const r =
      await chrome.ev(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const ed = ${editorJs};
      const view = ed.view;
      const scale = view.dom.getBoundingClientRect().height / view.dom.offsetHeight;
      const caret = view.coordsAtPos(view.state.selection.head);
      const bottom = (caret.bottom - view.dom.getBoundingClientRect().top) / scale;
      const pages = window.__ddocPages.pass().pageCount;
      const grid = ${JSON.stringify({ height: 1123, gap: 16 })};
      resolve({ bottom, pages, lastSheetBottom: pages * (grid.height + grid.gap) - grid.gap - 96 });
    })))`);
    if (r.bottom > r.lastSheetBottom + 1) {
      bad.push(
        `Enter ${i + 1}: caret at ${Math.round(r.bottom)}, last sheet text ends ${r.lastSheetBottom} (${r.pages} pages)`,
      );
    }
    await sleep(30);
  }
  const p = await waitSettled(chrome.ev);
  const sheets = await chrome.ev('window.__ddocPages.sheetCheck()');
  const ok = bad.length === 0 && p.pageCount > start && sheets.ok;
  return {
    ok,
    text: `pages ${start} -> ${p.pageCount}; ${bad.length ? bad.slice(0, 2).join('; ') : 'caret always on a sheet'}; sheets ${sheets.ok ? 'ok' : sheets.problems[0]}`,
  };
}

async function invariants(chrome, base, schema) {
  const results = [];
  const report = (ok, text) => {
    results.push(ok);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  };
  const i1 = await noWrites(chrome, base, schema);
  report(i1.ok, `I1 ${schema}: ${i1.text}`);
  const pages = await undoSteps(chrome, base, schema, 'pages');
  const pageless = await undoSteps(
    chrome,
    base,
    schema,
    'pageless',
    pages.enters,
  );
  const sameText = pages.typed === pageless.typed;
  // The pass must land inside the 500 ms capture window to test anything.
  const inWindow = pages.dispatched && pages.windowMs < 500;
  report(
    pages.back &&
      pageless.back &&
      pages.steps === pageless.steps &&
      sameText &&
      inWindow,
    `I2 ${schema}: undo steps Pages ${pages.steps}${
      pages.back ? '' : ' (not back)'
    }, Pageless ${pageless.steps}${pageless.back ? '' : ' (not back)'}${
      sameText ? '' : ', typed text differs'
    }; Enter x${pages.enters}, pass ${
      pages.dispatched ? 'dispatched' : 'DID NOT dispatch'
    }, typed ${Math.round(pages.windowMs ?? -1)} ms after the last Enter`,
  );
  const enter = await enterAtEnd(chrome, base, schema);
  report(enter.ok, `Enter at end ${schema}: ${enter.text}`);
  return results;
}

// --stage: the folder page renders FolderExport, no editor.
async function openFolder(chrome, base, c, extra = {}) {
  const query = new URLSearchParams({ folderExport: c.id, paper: c.paper });
  if (c.schema === 'v1') query.set('v1', '1');
  if (extra.mode) query.set('mode', extra.mode);
  Object.entries(extra.params ?? {}).forEach(([k, v]) => query.set(k, v));
  query.set('n', String((navigations += 1)));
  await chrome.send('Page.navigate', { url: `${base}?${query}` });
  await chrome.ev(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 60000;
    const tick = () => {
      const isThisPage = location.search === ${JSON.stringify(`?${query}`)};
      if (isThisPage && window.__ddocFolder?.ready) return resolve(true);
      if (Date.now() > deadline) return reject(new Error('folder page never ready'));
      setTimeout(tick, 150);
    };
    tick();
  })`);
}

// Mounts a print host with `mountJs`, prints it, unmounts, reads the text back.
async function printWith(chrome, ctx, mountJs, unmountJs, name) {
  await chrome.ev(mountJs);
  const pdf = await chrome.send('Page.printToPDF', {
    preferCSSPageSize: true,
    printBackground: true,
  });
  await chrome.ev(unmountJs);
  if (!pdf.result) throw new Error(`printToPDF: ${JSON.stringify(pdf.error)}`);
  const bytes = Buffer.from(pdf.result.data, 'base64');
  fs.writeFileSync(path.join(ctx.pdfDir, `${name}.pdf`), bytes);
  const pages = await ctx.pdfText(bytes, { byPosition: true });
  // Stream order for the marker check.
  pages.stream = await ctx.pdfText(bytes);
  pages.file = name;
  return pages;
}

const LIVE = [
  'window.__ddocPages.mountPrint(true)',
  'window.__ddocPages.unmountPrint()',
];
const STAGE = [
  'window.__ddocPages.mountStagePrint(true)',
  'window.__ddocPages.unmountPrint()',
];
const TAB = [
  'window.__ddocPages.mountTabPrint(true)',
  'window.__ddocPages.unmountPrint()',
];
// The folder page runs the headless hook's PDF export (current tab or all).
const FOLDER = [
  "window.__ddocFolder.mountPrint('current')",
  'window.__ddocFolder.unmountPrint()',
];
const FOLDER_ALL = [
  "window.__ddocFolder.mountPrint('all')",
  'window.__ddocFolder.unmountPrint()',
];

// Same page count and the same lines on every page as `ref`. Whitespace is
// left out: pdf.js emits spaces as items or not, by run.
// Around the first character where the two lines part.
function describeLineDiff(page, line, got, want) {
  let i = 0;
  while (i < got.length && got[i] === want[i]) i += 1;
  const at = (text) => text.slice(Math.max(0, i - 20), i + 20);
  return `page ${page + 1} line ${line + 1} "…${at(got)}…", expected "…${at(want)}…"`;
}

function samePages(what, ref, pages) {
  if (ref.length !== pages.length) {
    return [`${what}: ${pages.length} pages, expected ${ref.length}`];
  }
  let differing = 0;
  let first = null;
  ref.lines.forEach((refLines, p) => {
    const lines = pages.lines[p];
    const count = Math.max(refLines.length, lines.length);
    for (let l = 0; l < count; l += 1) {
      if (refLines[l] !== lines[l]) {
        differing += 1;
        first ??= describeLineDiff(p, l, lines[l] ?? '-', refLines[l] ?? '-');
        break;
      }
    }
  });
  return first
    ? [
        `${what}: ${differing}/${ref.length} pages differ (${pages.file} vs ${ref.file}); first: ${first}`,
      ]
    : [];
}

// Each page's lines without its last, the page number, which must be n.
function bodyLines(pages, problems) {
  return pages.lines.map((lines, p) => {
    if (lines[lines.length - 1] !== String(p + 1)) {
      problems.push(
        `${pages.file}: page ${p + 1} does not end with its number`,
      );
    }
    return lines.slice(0, -1);
  });
}

// An all-tabs PDF equals each tab's title page, then its own PDF, in order.
function joinedPages(joined, parts) {
  const problems = [];
  const expected = parts.flatMap((part) =>
    part.title
      ? [{ lines: [part.title], from: `title page "${part.title}"` }]
      : bodyLines(part, problems).map((lines, p) => ({
          lines,
          from: `${part.file} page ${p + 1}`,
        })),
  );
  const got = bodyLines(joined, problems);
  if (got.length !== expected.length) {
    problems.push(
      `all tabs: ${got.length} pages, expected ${expected.length} (${joined.file})`,
    );
    return problems;
  }
  let differing = 0;
  let first = null;
  expected.forEach((want, p) => {
    const count = Math.max(want.lines.length, got[p].length);
    for (let l = 0; l < count; l += 1) {
      if (want.lines[l] !== got[p][l]) {
        differing += 1;
        first ??= `${describeLineDiff(p, l, got[p][l] ?? '-', want.lines[l] ?? '-')} (${want.from})`;
        break;
      }
    }
  });
  if (first) {
    problems.push(
      `all tabs: ${differing}/${got.length} pages differ (${joined.file}); first: ${first}`,
    );
  }
  return problems;
}

async function folderVisible(chrome) {
  const v = await chrome.ev('window.__ddocFolder.visible()');
  if (!v) return ['folder: no visible-change report'];
  if (v.ok) return [];
  const flags = ['scrollMoved', 'selectionMoved', 'focusMoved'].filter(
    (k) => v[k],
  );
  if (v.layoutShifts) flags.push(`layoutShifts=${v.layoutShifts}`);
  return [
    `folder visible change: ${[...flags, ...v.mutations.slice(0, 3)].join(', ')}`,
  ];
}

// The custom CSS case: paragraph text enlarged, through the demo's styling.
const CUSTOM_CSS = 'p { font-size: 20px; line-height: 1.9; }';

const MERMAID_COUNT_JS = `(() => {
  let count = 0;
  window.__ddoc.current.getEditor().state.doc.descendants((node) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === 'mermaid') {
      count += 1;
    }
  });
  return count;
})()`;

// The live, stage and tab prints of the page as it stands, against the live one.
async function editorPrints(chrome, ctx, name) {
  const problems = [];
  await waitSettled(chrome.ev);
  const breaks = await chrome.ev('window.__ddocPages.breaks()');
  const live = await printWith(chrome, ctx, ...LIVE, `${name}-live`);
  const continued = breaks.pageStarts
    .map((start, i) => (start.kind === 'continued' ? i + 1 : 0))
    .filter(Boolean);
  const markers = ctx.checkMarkers(live.stream, breaks.pageCount, continued);
  problems.push(...markers.problems.slice(0, 2).map((p) => `live ${p}`));
  const stage = await printWith(chrome, ctx, ...STAGE, `${name}-stage`);
  problems.push(...samePages('stage', live, stage));
  const tab = await printWith(chrome, ctx, ...TAB, `${name}-tab`);
  problems.push(...samePages('tab print', live, tab));
  return { live, stage, problems };
}

// Prints follow the screen's Mermaid state: a doc with Mermaid is compared as
// loaded (source) and with every block switched to its diagram. The folder
// print always shows diagrams, so it is compared with the diagram state only.
async function stageCase(chrome, base, ctx, c) {
  const name = `${c.id}-${c.schema}-${c.paper}`;
  await open(chrome, base, c);
  const loaded = await editorPrints(chrome, ctx, name);
  let diagrams = null;
  if (await chrome.ev(MERMAID_COUNT_JS)) {
    await previewLiveMermaid(chrome.ev);
    await sleep(300);
    diagrams = await editorPrints(chrome, ctx, `${name}-diagrams`);
  }
  const ref = diagrams ?? loaded;
  await openFolder(chrome, base, c);
  const folder = await printWith(chrome, ctx, ...FOLDER, `${name}-folder`);
  ref.problems.push(...samePages('folder', ref.live, folder));
  ref.problems.push(...(await folderVisible(chrome)));
  return { loaded, diagrams };
}

// Pageless prints as the Pages PDF of the paper it stores, on the editor and
// folder pages, in each Mermaid state that paper's case printed.
async function pagelessCase(chrome, base, ctx, c, a4) {
  const name = `${c.id}-${c.schema}-${c.paper}-pageless`;
  const problems = [];
  await open(chrome, base, c, { mode: 'pageless' });
  const editor = await printWith(chrome, ctx, ...TAB, `${name}-tab`);
  problems.push(...samePages('pageless tab print', a4.loaded, editor));
  if (a4.diagrams) {
    await previewLiveMermaid(chrome.ev);
    await sleep(300);
    const shown = await printWith(chrome, ctx, ...TAB, `${name}-diagrams-tab`);
    problems.push(
      ...samePages('pageless tab print (diagrams)', a4.diagrams, shown),
    );
  }
  await openFolder(chrome, base, c, { mode: 'pageless' });
  const folder = await printWith(chrome, ctx, ...FOLDER, `${name}-folder`);
  problems.push(
    ...samePages('pageless folder', a4.diagrams ?? a4.loaded, folder),
  );
  problems.push(...(await folderVisible(chrome)));
  return problems;
}

const COLOR_THEMES = ['theme-sepia', 'theme-pink', 'theme-green', 'theme-palm'];

// A4 only: the stage print's colours and the paper's in light, dark, the
// four colour themes and a custom canvas.
async function colorsCase(chrome, base, c) {
  const read = async () => {
    await chrome.ev(STAGE[0]);
    // Under print media, where the print host's @media print rules apply.
    await chrome.send('Emulation.setEmulatedMedia', { media: 'print' });
    const colors = await chrome.ev('window.__ddocPages.printColors()');
    await chrome.send('Emulation.setEmulatedMedia', { media: '' });
    await chrome.ev(STAGE[1]);
    return colors;
  };
  await open(chrome, base, c);
  await setTheme(chrome.ev, 'light');
  const light = await read();
  await setTheme(chrome.ev, 'dark');
  const dark = await read();
  await setTheme(chrome.ev, 'light');
  // ddocs.new's colour themes are a root class; the demo has no control.
  const themed = [];
  for (const theme of COLOR_THEMES) {
    await chrome.ev(`(() => {
      const root = document.documentElement;
      root.classList.remove('light', ...${JSON.stringify(COLOR_THEMES)});
      root.classList.add(${JSON.stringify(theme)});
    })()`);
    const body = await chrome.ev(
      'getComputedStyle(document.body).backgroundColor',
    );
    if (body === 'rgb(255, 255, 255)') {
      themed.push([theme, null]);
    } else {
      themed.push([theme, await read()]);
    }
  }
  await open(chrome, base, c, { params: { canvasBackground: '#1e3a5f' } });
  const canvas = await read();
  const diff = (what, other) => {
    if (!light.length) return [`colors: nothing read in light`];
    const i = light.findIndex((value, n) => value !== other[n]);
    return i < 0 && light.length === other.length
      ? []
      : [`colors ${what}: #${i} ${light[i]} -> ${other[i]}`];
  };
  return [
    ...diff('dark', dark),
    ...themed.flatMap(([theme, colors]) =>
      colors ? diff(theme, colors) : [`colors: ${theme} is not applied`],
    ),
    ...diff('canvasBackground', canvas),
  ];
}

// A4: a two-tab doc through the hook's all-tabs PDF equals each tab's
// title page followed by that tab's own folder PDF. Tab 2 holds a Mermaid block.
const ALL_TABS = ['03', '06'];
async function allTabsCase(chrome, base, ctx, schema) {
  const problems = [];
  const own = [];
  for (const id of ALL_TABS) {
    await openFolder(chrome, base, { id, schema, paper: 'a4' });
    own.push(
      await printWith(chrome, ctx, ...FOLDER, `all-tabs-${schema}-${id}`),
    );
    problems.push(...(await folderVisible(chrome)));
  }
  const [first, second] = ALL_TABS;
  await openFolder(
    chrome,
    base,
    { id: first, schema, paper: 'a4' },
    { params: { allTabs: second } },
  );
  const joined = await printWith(
    chrome,
    ctx,
    ...FOLDER_ALL,
    `all-tabs-${schema}-joined`,
  );
  problems.push(...(await folderVisible(chrome)));
  problems.push(
    ...joinedPages(joined, [
      { title: `Fixture${first}` },
      own[0],
      { title: `Fixture${second}` },
      own[1],
    ]),
  );
  return { pages: `${joined.length}`, problems };
}

// Custom CSS on the editor page and the folder page: the same pages.
async function customCssCase(chrome, base, ctx, c) {
  const name = `${c.id}-${c.schema}-${c.paper}-css`;
  const params = { customCSS: CUSTOM_CSS };
  await open(chrome, base, c, { params });
  await waitSettled(chrome.ev);
  const live = await printWith(chrome, ctx, ...LIVE, `${name}-live`);
  const stage = await printWith(chrome, ctx, ...STAGE, `${name}-stage`);
  const tab = await printWith(chrome, ctx, ...TAB, `${name}-tab`);
  await openFolder(chrome, base, c, { params });
  const folder = await printWith(chrome, ctx, ...FOLDER, `${name}-folder`);
  return {
    pages: `${live.length}/${stage.length}/${folder.length}`,
    problems: [
      ...samePages('css stage', live, stage),
      ...samePages('css tab print', live, tab),
      ...samePages('css folder', live, folder),
      ...(await folderVisible(chrome)),
    ],
  };
}

// A catalog font saved in the doc's styling (TEC-3160): the same pages on
// every path, and every PDF embeds that font.
const DOC_FONT = { family: 'Inter, sans-serif', embedded: 'Inter-Regular' };
async function fontCase(chrome, base, ctx, c) {
  const name = `${c.id}-${c.schema}-${c.paper}-font`;
  const params = { fontFamily: DOC_FONT.family };
  await open(chrome, base, c, { params });
  await waitSettled(chrome.ev);
  const live = await printWith(chrome, ctx, ...LIVE, `${name}-live`);
  const stage = await printWith(chrome, ctx, ...STAGE, `${name}-stage`);
  const tab = await printWith(chrome, ctx, ...TAB, `${name}-tab`);
  await openFolder(chrome, base, c, { params });
  const folder = await printWith(chrome, ctx, ...FOLDER, `${name}-folder`);
  const embeds = (kind) =>
    fs
      .readFileSync(path.join(ctx.pdfDir, `${name}-${kind}.pdf`))
      .includes(`+${DOC_FONT.embedded}`);
  return {
    pages: `${live.length}/${stage.length}/${folder.length}`,
    problems: [
      ...samePages('font stage', live, stage),
      ...samePages('font tab print', live, tab),
      ...samePages('font folder', live, folder),
      ...['live', 'stage', 'tab', 'folder']
        .filter((kind) => !embeds(kind))
        .map(
          (kind) => `font: the ${kind} PDF does not embed ${DOC_FONT.embedded}`,
        ),
    ],
  };
}

async function runStageGate(chrome, ctx, base, fixtures, schema, rows) {
  const report = (label, problems, pages) => {
    const result = problems.length ? 'FAIL' : 'PASS';
    rows.push({ result });
    console.log(
      `${result.padEnd(5)} ${label}${pages ? `  pages ${pages}` : ''}`,
    );
    problems.forEach((p) => console.log(`        ${p}`));
  };
  const guard = async (label, fn) => {
    try {
      return await fn();
    } catch (e) {
      report(label, [`ERROR ${String(e.message || e).slice(0, 200)}`]);
      return null;
    }
  };
  for (const f of fixtures) {
    const printed = {};
    for (const paper of ['a4', 'letter']) {
      const c = { id: f.id, schema, paper };
      const label = `${f.id} ${schema} ${paper} live/stage/tab`;
      const r = await guard(`${label}/folder`, () =>
        stageCase(chrome, base, ctx, c),
      );
      if (!r) continue;
      const pages = (p) => `${p.live.length}/${p.stage.length}`;
      if (r.diagrams) {
        report(
          `${label} (Mermaid as loaded)`,
          r.loaded.problems,
          pages(r.loaded),
        );
        report(
          `${label}/folder (Mermaid diagrams)`,
          r.diagrams.problems,
          pages(r.diagrams),
        );
      } else {
        report(`${label}/folder`, r.loaded.problems, pages(r.loaded));
      }
      printed[paper] = {
        loaded: r.loaded.live,
        diagrams: r.diagrams?.live ?? null,
      };
    }
    for (const [paper, pages] of Object.entries(printed)) {
      const label = `${f.id} ${schema} pageless storing ${paper} -> ${paper} Pages`;
      const problems = await guard(label, () =>
        pagelessCase(chrome, base, ctx, { id: f.id, schema, paper }, pages),
      );
      if (problems) report(label, problems, String(pages.loaded.length));
    }
    const c = { id: f.id, schema, paper: 'a4' };
    const colorsLabel = `${f.id} ${schema} colors light/dark/colour themes/canvasBackground`;
    const colors = await guard(colorsLabel, () => colorsCase(chrome, base, c));
    if (colors) report(colorsLabel, colors);
  }
  const cssLabel = `01 ${schema} a4 custom CSS live/stage/folder`;
  const css = await guard(cssLabel, () =>
    customCssCase(chrome, base, ctx, { id: '01', schema, paper: 'a4' }),
  );
  if (css) report(cssLabel, css.problems, css.pages);
  const fontLabel = `01 ${schema} a4 doc font live/stage/folder`;
  const font = await guard(fontLabel, () =>
    fontCase(chrome, base, ctx, { id: '01', schema, paper: 'a4' }),
  );
  if (font) report(fontLabel, font.problems, font.pages);
  const allLabel = `${ALL_TABS.join('+')} ${schema} a4 all tabs through the hook`;
  const all = await guard(allLabel, () =>
    allTabsCase(chrome, base, ctx, schema),
  );
  if (all) report(allLabel, all.problems, all.pages);
}

async function main() {
  const { checkMarkers } = await import(
    path.join(REPO, 'demo/src/pages/pdf-markers.ts')
  );
  const pdfText = await loadPdfText();
  if (flag('--pdf-dir'))
    return checkFolder(flag('--pdf-dir'), pdfText, checkMarkers);

  const profile =
    args[0] && !args[0].startsWith('--')
      ? args[0]
      : fs.mkdtempSync(path.join(require('os').tmpdir(), 'ddoc-print-check-'));
  const base = flag('--base') || 'http://localhost:5174/';
  const only = flag('--only')?.split(',');
  const { PAGES_FIXTURES_META } = await import(
    path.join(REPO, 'demo/src/fixtures/pages/meta.ts')
  );
  const fixtures = PAGES_FIXTURES_META.filter((f) =>
    only ? only.includes(f.id) : !f.perfOnly,
  );
  const pdfDir = path.join(profile, 'pdfs');
  fs.mkdirSync(pdfDir, { recursive: true });

  const rows = [];
  const extra = [];
  const runInvariants = args.includes('--invariants');
  const runStage = args.includes('--stage');
  for (const schema of ['v2', 'v1']) {
    // The schema is stamped once per new doc, so each gets its own profile.
    const chrome = await openChrome(path.join(profile, schema));
    await chrome.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    try {
      if (runInvariants) {
        extra.push(...(await invariants(chrome, base, schema)));
      }
      if (runStage) {
        const ctx = { pdfDir, pdfText, checkMarkers };
        await runStageGate(chrome, ctx, base, fixtures, schema, rows);
      }
      for (const f of runInvariants || runStage ? [] : fixtures) {
        for (const paper of ['a4', 'letter']) {
          const cases = [{ id: f.id, schema, paper }];
          if (f.landscape)
            cases.push({ id: f.id, schema, paper, landscape: true });
          for (const c of cases) {
            let row;
            try {
              row = await runCase(
                chrome,
                base,
                c,
                pdfText,
                checkMarkers,
                pdfDir,
              );
            } catch (e) {
              row = {
                ...c,
                result: 'ERROR',
                problems: [String(e.message || e).slice(0, 200)],
              };
            }
            rows.push(row);
            console.log(
              `${row.result.padEnd(5)} ${c.id} ${c.schema} ${c.paper}${
                c.landscape ? ' landscape' : ''
              }  sheets ${row.sheets ?? '-'}  markers ${row.markers ?? '-'}  pages ${
                row.pages ?? '-'
              }  parity ${row.parity ?? '-'}  settle ${row.settle ?? '-'}`,
            );
            (row.problems || []).forEach((p) => console.log(`        ${p}`));
          }
        }
      }
      if (!runInvariants && !runStage && (!only || only.includes('01'))) {
        const zoom = await zoomCheck(chrome, base, schema);
        extra.push(zoom.ok);
        console.log(
          `${zoom.ok ? 'PASS' : 'FAIL'}  zoom (fixture 01, ${schema}, A4): ${zoom.text}`,
        );
      }
      if (chrome.errors.length) {
        console.log(
          `page errors (${schema}): ${chrome.errors.slice(0, 3).join(' | ')}`,
        );
        if (chrome.errors.some((e) => e.includes('ddoc pagination'))) {
          extra.push(false);
        }
      }
    } finally {
      await chrome.close();
    }
  }
  const failed = rows.filter((r) => r.result !== 'PASS');
  const extraFailed = extra.filter((ok) => !ok).length;
  console.log(
    `\n${rows.length - failed.length}/${rows.length} cases passed, ${
      extra.length - extraFailed
    }/${extra.length} other checks. PDFs in ${pdfDir}`,
  );
  process.exit(failed.length || extraFailed ? 1 : 0);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = {
  openChrome,
  open,
  waitReady,
  setTheme,
  previewLiveMermaid,
  THEMES,
};
