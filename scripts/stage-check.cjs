/* Export stage gate (M0): in headless Chrome, for every fixture, schema,
 * paper, orientation, theme and editor width, window.__ddocPages.stageCheck()
 * lays the open tab out again on an export stage and compares page starts.
 *
 * Usage:
 *   cd demo && npx vite --port 5174       # in another terminal
 *   node scripts/stage-check.cjs [--base http://localhost:5174/] [--only 01,04]
 *     [--widths 1024,1280,1600] [--themes light,dark] [--zoom 1.5]
 *     [--mermaid preview]
 *
 * The stage shows each Mermaid block as the live editor does; live blocks
 * stay as the page loads them (source) unless --mermaid preview switches
 * them to their diagrams first. --zoom sets the demo's zoom level before each case. Width is the width of
 * .ddoc-editor-root. Prints one line per case, then N/M passed; exits 1 if
 * any case fails or a page error was logged.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { spawnSync } = require('child_process');
const {
  openChrome,
  open,
  setTheme,
  previewLiveMermaid,
  THEMES,
} = require('./pages-print-check.cjs');

const REPO = path.resolve(__dirname, '..');
const PORT = 9381;
const HEIGHT = 1100;
const CHECK_TIMEOUT = 90000;
const OPEN_TIMEOUT = 90000;
// Above stageCheck's own limit: a CDP call that never answers fails its case.
const CDP_TIMEOUT = 120000;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const withTimeout = (promise, ms, what) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${what} timed out after ${ms / 1000} s`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
};

const withCdpTimeout = (chrome) => ({
  ...chrome,
  send: (method, params) =>
    withTimeout(chrome.send(method, params), CDP_TIMEOUT, method),
  ev: (expression) =>
    withTimeout(chrome.ev(expression), CDP_TIMEOUT, 'Runtime.evaluate'),
});

const portInUse = () =>
  new Promise((resolve) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: '/json/version' }, (r) => {
        r.resume();
        resolve(true);
      })
      .on('error', () => resolve(false));
  });

// openChrome talks to whatever answers on PORT, so it must be ours.
async function waitPortFree() {
  for (let i = 0; i < 20; i += 1) {
    if (!(await portInUse())) return;
    await sleep(250);
  }
  throw new Error(`port ${PORT} is in use by another Chrome`);
}

const setWidth = (chrome, width) =>
  chrome.send('Emulation.setDeviceMetricsOverride', {
    width,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });

const measureJs = `(() => {
  const root = document.querySelector('.ddoc-editor-root');
  return {
    inner: window.innerWidth,
    root: root ? root.getBoundingClientRect().width : null,
  };
})()`;

// Settled: the page count reads the same twice, 300 ms apart, and no pass is pending.
async function waitStable(ev) {
  const read = () =>
    ev(`(() => {
      const p = window.__ddocPages?.pass();
      return p ? { pages: p.pageCount, settled: p.settled } : null;
    })()`);
  const deadline = Date.now() + 20000;
  let prev = await read();
  while (Date.now() < deadline) {
    await sleep(300);
    const now = await read();
    if (now?.pages && prev?.pages === now.pages && now.settled) return;
    prev = now;
  }
  throw new Error(`layout never settled (last ${JSON.stringify(prev)})`);
}

const STAGE_CHECK_JS = `window.__ddocPages.stageCheck().then(
  (result) => ({ result }),
  (e) => ({
    error: {
      stage: e && e.stage ? String(e.stage) : null,
      message: String((e && e.message) || e),
      cause: e && e.cause ? String(e.cause.message || e.cause) : null,
    },
  }),
)`;

const at = (start) =>
  start ? `${start.pos} ${start.kind} "${start.text}"` : 'none';

function describeResult(r) {
  const out = [];
  if (r.firstMismatch) {
    const m = r.firstMismatch;
    out.push(`page ${m.page} live ${at(m.live)} → stage ${at(m.stage)}`);
  }
  if (r.docSize.live !== r.docSize.stage) {
    out.push(`docSize ${r.docSize.live} → ${r.docSize.stage}`);
  }
  if (r.firstHeightDiff) {
    const h = r.firstHeightDiff;
    out.push(`firstHeightDiff ${h.type} #${h.index} ${h.live} → ${h.stage}`);
  }
  const v = r.visible;
  if (!v.ok) {
    const flags = [];
    if (v.mutations.length) flags.push(`mutations=${v.mutations.length}`);
    if (v.layoutShifts) flags.push(`layoutShifts=${v.layoutShifts}`);
    if (v.scrollMoved) flags.push('scrollMoved');
    if (v.selectionMoved) flags.push('selectionMoved');
    if (v.focusMoved) flags.push('focusMoved');
    const lines = v.mutations.slice(0, 3).join(' | ');
    out.push(`visible: ${flags.join(' ')}${lines ? ` [${lines}]` : ''}`);
  }
  if (!r.live.ok) {
    const changed = ['rect', 'scroll', 'placement'].filter((k) => !r.live[k]);
    out.push(`live: ${changed.join(' ')}`);
  }
  if (!r.yjsUnchanged) out.push('yjs written');
  if (!out.length) out.push('ok false');
  return out;
}

async function runCase(chrome, base, c, rootDiff, zoom, mermaid) {
  const errorsBefore = chrome.errors.length;
  const problems = [];
  let result = null;
  try {
    if (rootDiff === null) throw new Error('no width calibration');
    await setWidth(chrome, Math.round(c.width + rootDiff));
    const wrongSchema = await withTimeout(
      open(chrome, base, c),
      OPEN_TIMEOUT,
      'open',
    );
    if (wrongSchema) throw new Error(wrongSchema);
    await setTheme(chrome.ev, c.theme);
    if (zoom) {
      await chrome.ev(
        `window.__ddocPages.setZoomLevel(${JSON.stringify(zoom)})`,
      );
      await sleep(400);
    }
    if (mermaid === 'preview' && (await previewLiveMermaid(chrome.ev))) {
      await sleep(300);
    }
    await waitStable(chrome.ev);
    const { root } = await chrome.ev(measureJs);
    if (root === null || Math.abs(root - c.width) > 1) {
      throw new Error(`root width ${root} != ${c.width}`);
    }
    // Nothing touches the page from here until the check returns.
    const out = await withTimeout(
      chrome.ev(STAGE_CHECK_JS),
      CHECK_TIMEOUT,
      'stageCheck',
    );
    if (out.error) {
      const e = out.error;
      problems.push(
        `${e.stage ?? 'error'}: ${e.message}${e.cause ? ` (cause: ${e.cause})` : ''}`,
      );
    } else if (out.result === null || out.result === undefined) {
      problems.push('null result');
    } else {
      result = out.result;
      if (result.ok !== true) problems.push(...describeResult(result));
    }
  } catch (e) {
    problems.push(String(e.message || e).slice(0, 300));
  }
  const newErrors = chrome.errors.slice(errorsBefore);
  if (newErrors.length) {
    problems.push(`page error: ${newErrors.slice(0, 2).join(' | ')}`);
  }
  return {
    ok: problems.length === 0 && result !== null && result.ok === true,
    pages: result ? `${result.pages.live}/${result.pages.stage}` : '-/-',
    problems,
  };
}

const label = (c, zoom, mermaid) =>
  `${c.id} ${c.schema} ${c.paper}${c.landscape ? ' landscape' : ''} ${
    c.theme
  } w${c.width}${zoom ? ` zoom ${zoom}` : ''}${
    mermaid ? ` mermaid ${mermaid}` : ''
  }`;

const usage = () => {
  console.error(
    'usage: node scripts/stage-check.cjs [--base url] [--only 01,04] [--widths 1024,1280,1600] [--themes light,dark] [--zoom 1.5] [--mermaid preview]',
  );
  process.exit(2);
};

async function main(profileRoot) {
  const base = flag('--base') || 'http://localhost:5174/';
  const only = flag('--only')?.split(',');
  const widths = (flag('--widths') || '1024,1280,1600').split(',').map(Number);
  const themes = (flag('--themes') || 'light,dark').split(',');
  const zoom = flag('--zoom');
  const mermaid = flag('--mermaid');
  if (
    widths.some((w) => !Number.isInteger(w) || w <= 0) ||
    themes.some((t) => !THEMES[t]) ||
    (mermaid !== undefined && mermaid !== 'preview')
  ) {
    usage();
  }
  const { PAGES_FIXTURES_META } = await import(
    path.join(REPO, 'demo/src/fixtures/pages/meta.ts')
  );
  const fixtures = PAGES_FIXTURES_META.filter((f) =>
    only ? only.includes(f.id) : !f.perfOnly,
  );
  if (!fixtures.length) usage();

  let passed = 0;
  let total = 0;
  let strayErrors = false;
  const started = Date.now();
  for (const schema of ['v2', 'v1']) {
    const cases = [];
    for (const f of fixtures) {
      for (const paper of ['a4', 'letter']) {
        for (const landscape of f.landscape ? [false, true] : [false]) {
          for (const theme of themes) {
            for (const width of widths) {
              cases.push({ id: f.id, schema, paper, landscape, theme, width });
            }
          }
        }
      }
    }
    await waitPortFree();
    // The schema is stamped once per new doc, so each gets its own profile.
    const chrome = withCdpTimeout(
      await openChrome(path.join(profileRoot, schema)),
    );
    try {
      await chrome.send('Emulation.setFocusEmulationEnabled', {
        enabled: true,
      });
      let rootDiff = null;
      try {
        await setWidth(chrome, 1600);
        const wrongSchema = await withTimeout(
          open(chrome, base, cases[0]),
          OPEN_TIMEOUT,
          'open',
        );
        if (wrongSchema) throw new Error(wrongSchema);
        const m = await chrome.ev(measureJs);
        if (m.root === null) throw new Error('.ddoc-editor-root missing');
        rootDiff = m.inner - m.root;
      } catch (e) {
        console.log(`calibration (${schema}) failed: ${e.message || e}`);
      }
      const errorsBefore = chrome.errors.length;
      if (errorsBefore) {
        strayErrors = true;
        console.log(
          `page error (${schema}, calibration): ${chrome.errors.slice(0, 2).join(' | ')}`,
        );
      }
      for (const c of cases) {
        const row = await runCase(chrome, base, c, rootDiff, zoom, mermaid);
        total += 1;
        if (row.ok) passed += 1;
        console.log(
          `${row.ok ? 'PASS' : 'FAIL'} ${label(c, zoom, mermaid)}  ${row.pages}${
            row.ok ? '' : `  ${row.problems.join('; ')}`
          }`,
        );
      }
    } finally {
      await chrome.close();
    }
  }
  console.log(`${passed}/${total} passed`);
  const seconds = (Date.now() - started) / 1000;
  console.error(
    `${seconds.toFixed(0)} s, ${(seconds / Math.max(total, 1)).toFixed(1)} s per case`,
  );
  return passed === total && !strayErrors ? 0 : 1;
}

const profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ddoc-stage-check-'));
// Runs on every exit path; kills any Chrome on our profile, then removes it.
process.on('exit', () => {
  spawnSync('pkill', ['-f', `user-data-dir=${profileRoot}`]);
  fs.rmSync(profileRoot, { recursive: true, force: true, maxRetries: 3 });
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

main(profileRoot).then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
