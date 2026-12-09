// jsdom verification for v1.3.1 (dev tool, not shipped with the app).
// Checks the damage-panel alignment fix only:
//  - stage labels shortened to one line ("攻击方等级" / "防守方等级");
//  - both stage fields share one .calc-sides grid, labels + selects aligned;
//  - CSS guard: .calc-sides/.calc-fields-2col .calc-field are column flex
//    with the label flex:1, so a wrapping label can never push a control
//    out of line again (jsdom has no layout engine, so pixel heights cannot
//    be measured — this is stated honestly; the checks below verify the
//    structure and the stylesheet rules that guarantee alignment);
//  - no long stage label remains anywhere in src/;
//  - version strings: APP_VERSION 1.3.1, CACHE_VERSION v1.3.1, versionCode 37,
//    versionName 1.3.1, changelog has a 1.3.1 entry;
//  - damage panel still renders and the calc note is intact.
// Harness adapted from verify/scenario-v130.mjs: esbuild IIFE bundle,
// jsdom against a local static server serving dist/ + seed JSONs.
// Usage: node verify/scenario-v131.mjs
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
  outfile: '/tmp/jsdom-verify/app-v131.iife.js',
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
await new Promise((r) => server.listen(4198, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4198/#/calculator',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4198${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v131.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 10000, stepMs = 100) {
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
await waitFor(() => q('#calcPanels'), 10000, 200);
await waitFor(() => q('#dmgAtkStage'), 15000, 100);

/* --- stage labels: shortened, both in the same .calc-sides grid --- */
const atkStage = q('#dmgAtkStage');
const defStage = q('#dmgDefStage');
check('dmgAtkStage select exists', !!atkStage);
check('dmgDefStage select exists', !!defStage);
const atkLabel = atkStage?.closest('.calc-field')?.querySelector('label')?.textContent?.trim();
const defLabel = defStage?.closest('.calc-field')?.querySelector('label')?.textContent?.trim();
check('atk stage label shortened to 攻击方等级', atkLabel === '攻击方等级', atkLabel);
check('def stage label shortened to 防守方等级', defLabel === '防守方等级', defLabel);
check('labels are one line each (no slash, no /)', !atkLabel?.includes('/') && !defLabel?.includes('/'), `${atkLabel} | ${defLabel}`);
const sides = q('.calc-dmg-opts .calc-sides');
check('both stage fields live in the same .calc-sides grid', !!sides && sides.contains(atkStage) && sides.contains(defStage));
const stageFields = sides ? [...sides.querySelectorAll('.calc-field')] : [];
check('stage fields are direct grid children of .calc-sides', stageFields.length >= 4 && stageFields.includes(atkStage.closest('.calc-field')) && stageFields.includes(defStage.closest('.calc-field')), `fields in grid: ${stageFields.length}`);
/* weather / other-mult row in the same grid: labels present, controls present */
const weather = q('#dmgWeather');
const otherMult = q('#dmgOtherMult');
check('weather + other-mult row still in the same grid', !!weather && !!otherMult && sides.contains(weather) && sides.contains(otherMult));
const note = q('.calc-dmg-opts .calc-note');
check('calc note about auto phys/spec mapping still present', !!note && note.textContent.includes('随招式物特自动对应'), note?.textContent?.slice(0, 60));

/* --- CSS guard rules exist in the shipped stylesheet --- */
const css = readFileSync(`${ROOT}/src/tabs/calculator.css`, 'utf8');
const guardBlock = /\.calc-sides \.calc-field,\s*\.calc-fields-2col \.calc-field\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column/s.test(css);
check('CSS guard: .calc-sides/.calc-fields-2col .calc-field is column flex', guardBlock);
const labelFlex = /\.calc-sides \.calc-field label,\s*\.calc-fields-2col \.calc-field label\s*\{[^}]*flex:\s*1/s.test(css);
check('CSS guard: labels flex:1 so controls bottom-align', labelFlex);
/* dist CSS carries the guard too (what the phone actually loads) */
import { readdir } from 'node:fs/promises';
const distFiles = await readdir(join(ROOT, 'dist/assets'));
const distCssFile = distFiles.find((x) => x.endsWith('.css'));
const distCss = distCssFile ? await readFile(join(ROOT, 'dist/assets', distCssFile), 'utf8') : '';
check('dist CSS contains the flex guard', distCss.includes('flex-direction:column') && distCss.includes('.calc-sides'), '(dist css present)');

/* --- no long stage label remains in src --- */
const { execSync } = await import('node:child_process');
const hits = execSync(`grep -rn "攻击方攻击 / 特攻等级\\|防守方防御 / 特防等级" ${ROOT}/src/ --include=*.ts --include=*.css || true`, { encoding: 'utf8' });
const hitsOutsideChangelog = hits.split('\n').filter((l) => l.trim() && !l.includes('changelog.ts'));
check('no long stage label left in src (except 1.3.0 changelog history)', hitsOutsideChangelog.length === 0, hitsOutsideChangelog.join('; '));

/* --- other two-col rows: same guard covers them --- */
check('nature/ability two-col uses .calc-fields-2col (guard applies)', css.includes('.calc-fields-2col .calc-field'));
const picker2col = css.match(/\.calc-fields-2col\s*\{[^}]*grid-template-columns:\s*1fr 1fr/s);
check('.calc-fields-2col is a 1fr 1fr grid', !!picker2col);
check('points grid rows are uniform flex rows (no label wrap risk)', /\.calc-point-row\s*\{[^}]*display:\s*flex/s.test(css));
check('moves grid has no labels (nothing to misalign)', !/\.calc-moves-grid[^{]*label/.test(css));

/* --- versions --- */
const config = readFileSync(`${ROOT}/src/config.ts`, 'utf8');
check('APP_VERSION is 1.3.1', config.includes(`APP_VERSION = '1.3.1'`));
const sw = readFileSync(`${ROOT}/public/sw.js`, 'utf8');
check('CACHE_VERSION is v1.3.1', sw.includes(`CACHE_VERSION = 'v1.3.1'`));
const gradle = readFileSync(`${ROOT}/android/app/build.gradle`, 'utf8');
check('versionCode 37', /versionCode 37/.test(gradle));
check('versionName 1.3.1', gradle.includes('versionName "1.3.1"'));
const changelog = readFileSync(`${ROOT}/src/lib/changelog.ts`, 'utf8');
check('changelog has a 1.3.1 entry', changelog.includes(`version: '1.3.1'`));
check('changelog 1.3.1 entry mentions alignment fix', /1\.3\.1[\s\S]{0,400}对不齐/.test(changelog));

/* --- damage calc smoke: panel renders, no crash --- */
check('damage result element exists', !!q('#dmgResult'));

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
