// jsdom + static-CSS verification for v1.3.9-beta.1 follow-ups (Mark 2026-12-11 15:22):
// (1) desktop calculator still not adapted — subnav one row on desktop, damage
//     result empty state is a dashed placeholder panel (not a bare 36px line),
//     wide-screen container cap raised (2560px viewport left 600px margins);
// (2) teams item icon still blocks the sprite on desktop — hanging top-left
//     corner on desktop too (was bottom-left 20px, left:-4px; Raichu self-cover
//     1305px at 1280px). Desktop-only changes: every new rule lives in a
//     min-width:768px (or wider) media query; mobile (<768px) rules untouched.
// jsdom cannot evaluate media queries, so the layout rules are locked in by
// static assertions scoped to their media-query blocks; the drive
// (verify/drive-v139b-calc-icon.mjs) is the real layout verification at
// 1280/1440/360/390 (+1920/2560 for the container cap).
// Harness adapted from verify/scenario-v139-megastones.mjs.
// Usage: node verify/scenario-v139b-calc-desktop-icon.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
import { readFileSync } from 'node:fs';

const urlPlugin = {
  name: 'url-assets',
  setup(build) {
    build.onResolve({ filter: /\?url$/ }, (args) => {
      const clean = args.path.replace(/\?url$/, '');
      const abs = clean.startsWith('.')
        ? new URL(clean, `file://${args.resolveDir}/`).pathname
        : clean;
      return { path: abs, namespace: 'url-asset' };
    });
    build.onLoad({ filter: /.*/, namespace: 'url-asset' }, (args) => {
      const base = args.path.split('/').pop();
      return { contents: `export default "/seed/${base}";`, loader: 'js' };
    });
  },
};

await esbuild.build({
  entryPoints: [`${ROOT}/src/main.ts`],
  bundle: true,
  format: 'iife',
  outfile: '/tmp/jsdom-verify/app-v139b-calc-desktop-icon.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
console.log('bundled ok');

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file;
    if (url.startsWith('/seed/')) file = join(ROOT, 'src/data/seed', url.slice(6));
    else if (url === '/' || url === '/index.html') file = join(ROOT, 'dist/index.html');
    else file = join(ROOT, 'dist', url);
    if (!existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
});
await new Promise((r) => server.listen(4208, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

/* --- static CSS assertions, scoped to media-query blocks --- */
// Extract the *last* @media block matching the query (rules are appended at
// the end of each file, so the last match is the newest one).
function mediaBlock(css, query) {
  const re = new RegExp(`@media\\s*\\(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)\\s*\\{`, 'g');
  let m, last = -1;
  while ((m = re.exec(css)) !== null) last = m.index;
  if (last === -1) return null;
  let depth = 0;
  for (let i = last; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') { depth--; if (depth === 0) return css.slice(last, i + 1); }
  }
  return null;
}
const calcCss = readFileSync(`${ROOT}/src/tabs/calculator.css`, 'utf8');
const stylesCss = readFileSync(`${ROOT}/src/styles.css`, 'utf8');
const teamsCss = readFileSync(`${ROOT}/src/tabs/teams.css`, 'utf8');

const calcDesktop = mediaBlock(calcCss, 'min-width: 768px');
const calcMobile = mediaBlock(calcCss, 'max-width: 767px');
check('calc desktop >=768px block exists', !!calcDesktop);
check('calc mobile <768px block exists', !!calcMobile);
check('desktop: subnav one row (flex 1 1 0)', !!calcDesktop && /\.calc-title-card\s+\.calc-subnav\s+button\s*\{[^}]*flex:\s*1\s+1\s+0/.test(calcDesktop));
check('desktop: damage empty-state placeholder (dashed, 220px)',
  !!calcDesktop && /#dmgResult\s*>\s*\.calc-note\s*\{[^}]*min-height:\s*220px/.test(calcDesktop)
  && !!calcDesktop && /#dmgResult\s*>\s*\.calc-note\s*\{[^}]*border:\s*1\.5px\s+dashed/.test(calcDesktop));
check('desktop: damage grid still 2-col options/results',
  !!calcDesktop && /\.calc-panel\[data-panel="damage"\]:not\(\[hidden\]\)\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/.test(calcDesktop));
check('mobile: subnav still 3-col (flex 1 1 calc(33.333%))',
  !!calcMobile && /\.calc-title-card\s+\.calc-subnav\s+button\s*\{[^}]*flex:\s*1\s+1\s+calc\(33\.333%/.test(calcMobile));
check('mobile: no desktop placeholder rule leaked in',
  !!calcMobile && !/#dmgResult\s*>\s*\.calc-note/.test(calcMobile));
check('mobile: no one-row subnav rule leaked in',
  !!calcMobile && !/flex:\s*1\s+1\s+0/.test(calcMobile));

check('wide: 1920px cap 1600px', /@media\s*\(min-width:\s*1920px\)\s*\{[^}]*--max-width:\s*1600px/.test(stylesCss));
check('wide: 2560px cap 1920px', /@media\s*\(min-width:\s*2560px\)\s*\{[^}]*--max-width:\s*1920px/.test(stylesCss));
check('wide: 1024px cap still 1120px', /@media\s*\(min-width:\s*1024px\)\s*\{[^}]*--max-width:\s*1120px/.test(stylesCss));
check('wide: 1440px cap still 1360px', /@media\s*\(min-width:\s*1440px\)\s*\{[^}]*--max-width:\s*1360px/.test(stylesCss));
check('wide: base cap still 768px', /--max-width:\s*768px/.test(stylesCss));

const teamsDesktop = mediaBlock(teamsCss, 'min-width: 768px');
const teamsMobile = mediaBlock(teamsCss, 'max-width: 767px');
check('teams desktop >=768px block exists', !!teamsDesktop);
check('teams mobile <768px block exists', !!teamsMobile);
check('desktop: icon hanging top-left corner (16px, -12px/-12px)',
  !!teamsDesktop && /\.team-members\s+\.member-item-icon\s*\{[^}]*left:\s*-12px/.test(teamsDesktop)
  && !!teamsDesktop && /\.team-members\s+\.member-item-icon\s*\{[^}]*top:\s*-12px/.test(teamsDesktop)
  && !!teamsDesktop && /\.team-members\s+\.member-item-icon\s*\{[^}]*width:\s*16px/.test(teamsDesktop));
check('desktop: icon bottom reset (no bottom:0 hang)',
  !!teamsDesktop && /\.team-members\s+\.member-item-icon\s*\{[^}]*bottom:\s*auto/.test(teamsDesktop));
check('mobile: icon rule untouched (16px, -12px/-12px)',
  !!teamsMobile && /\.team-members\s+\.member-item-icon\s*\{[^}]*left:\s*-12px/.test(teamsMobile)
  && !!teamsMobile && /\.team-members\s+\.member-item-icon\s*\{[^}]*top:\s*-12px/.test(teamsMobile)
  && !!teamsMobile && /\.team-members\s+\.member-item-icon\s*\{[^}]*width:\s*16px/.test(teamsMobile));

/* --- jsdom behavior smoke tests (rules above are layout; these guard the DOM) --- */
const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4208/#/calculator',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4208${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v139b-calc-desktop-icon.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 30000, stepMs = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="calculator"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('#dmgAtk'), 15000, 100);
check('calculator damage panel mounts (#dmgAtk/#dmgDef)', !!q('#dmgAtk') && !!q('#dmgDef'));
check('damage empty state still renders .calc-note placeholder in #dmgResult',
  !!q('#dmgResult .calc-note') && q('#dmgResult .calc-note').textContent.includes('请先在上方选好'));
check('six calc subnav buttons render', qa('.calc-subnav button').length === 6,
  qa('.calc-subnav button').map((b) => b.textContent.trim()).join('/'));

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="teams"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => qa('.team-card').length > 0, 20000, 200);
const icons = qa('.member-item-icon');
check('teams page renders member item icons', icons.length > 0, `${icons.length} icons on first page`);
check('member icons are <img> (no layout change)', icons.every((im) => im.tagName === 'IMG'));

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
