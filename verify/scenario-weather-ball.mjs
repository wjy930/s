// jsdom verification for the 2026-12-13 calculator bugs (dev tool, not shipped).
// (1) Move options list ONLY champions-learnable moves (2026-12-13 Mark):
//     Sylveon exactly its 55 champions moves incl. Weather Ball, no
//     main-series-only moves (Swift); pool-out species fall back to the
//     main-series learnset with a distinguishing label.
// (2) Weather Ball must change type/power with weather in damage calc
//     (none Normal/50, sun Fire/100, rain Water/100, sand Rock/100,
//     snow Ice/100), with weather multiplier stacked on the changed type.
// Also: champions seed moves all resolve to a display name in move-details,
// and weatherAdjustedMove unit checks (Solar Beam/Blade, Steam Eruption,
// Blizzard/Thunder/Hurricane accuracy).
// Usage: node verify/scenario-weather-ball.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

/* --- 0. seed audit: every champions move resolves in move-details --- */
const champions = JSON.parse(readFileSync(join(ROOT, 'src/data/seed/champions-learnsets.json'), 'utf8'));
const moveDetails = JSON.parse(readFileSync(join(ROOT, 'src/data/seed/move-details.json'), 'utf8'));
const seedByKey = new Map();
for (const d of Object.values(moveDetails)) {
  const k = d.en.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!seedByKey.has(k)) seedByKey.set(k, d);
}
const champKeys = new Set();
for (const ms of Object.values(champions.species)) for (const m of ms) champKeys.add(m);
const missing = [...champKeys].filter((k) => !seedByKey.has(k));
const noZh = [...champKeys].filter((k) => seedByKey.has(k) && !seedByKey.get(k).zh);
check(`champions moves all in move-details (${champKeys.size} unique)`, missing.length === 0, missing.join(','));
check('champions moves all have zh name in move-details', noZh.length === 0, noZh.join(','));
check('sylveon champions learnset includes weatherball', champions.species.sylveon?.includes('weatherball') === true);

/* --- 1. weatherAdjustedMove unit checks (bundle calc.ts alone) --- */
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/calc.ts`],
  bundle: true, format: 'esm', outfile: '/tmp/jsdom-verify/calc-weather.mjs', logLevel: 'silent',
});
const { weatherAdjustedMove } = await import('/tmp/jsdom-verify/calc-weather.mjs');
const wb = (w) => weatherAdjustedMove('Weather Ball', 'normal', 50, 100, w);
check('weather ball none = normal/50/x1', JSON.stringify(wb('')) === JSON.stringify({ type: 'normal', power: 50, accuracy: 100, weatherMult: 1 }), JSON.stringify(wb('')));
check('weather ball sun = fire/100/x1.5', JSON.stringify(wb('sun')) === JSON.stringify({ type: 'fire', power: 100, accuracy: 100, weatherMult: 1.5 }), JSON.stringify(wb('sun')));
check('weather ball rain = water/100/x1.5', JSON.stringify(wb('rain')) === JSON.stringify({ type: 'water', power: 100, accuracy: 100, weatherMult: 1.5 }), JSON.stringify(wb('rain')));
check('weather ball sand = rock/100/x1', JSON.stringify(wb('sand')) === JSON.stringify({ type: 'rock', power: 100, accuracy: 100, weatherMult: 1 }), JSON.stringify(wb('sand')));
check('weather ball snow = ice/100/x1', JSON.stringify(wb('snow')) === JSON.stringify({ type: 'ice', power: 100, accuracy: 100, weatherMult: 1 }), JSON.stringify(wb('snow')));
check('solar beam rain power halved 120->60', weatherAdjustedMove('Solar Beam', 'grass', 120, 100, 'rain').power === 60);
check('solar blade snow power halved 125->62', weatherAdjustedMove('Solar Blade', 'grass', 125, 100, 'snow').power === 62);
check('solar beam sun power stays 120', weatherAdjustedMove('Solar Beam', 'grass', 120, 100, 'sun').power === 120);
check('steam eruption sun x1.5 (not x0.5)', weatherAdjustedMove('Steam Eruption', 'water', 110, 95, 'sun').weatherMult === 1.5);
check('plain water move sun x0.5', weatherAdjustedMove('Surf', 'water', 90, 100, 'sun').weatherMult === 0.5);
check('blizzard snow accuracy 100', weatherAdjustedMove('Blizzard', 'ice', 110, 70, 'snow').accuracy === 100);
check('thunder rain accuracy 100 / sun 50', weatherAdjustedMove('Thunder', 'electric', 110, 70, 'rain').accuracy === 100 && weatherAdjustedMove('Thunder', 'electric', 110, 70, 'sun').accuracy === 50);
check('hurricane rain accuracy 100 / sun 50', weatherAdjustedMove('Hurricane', 'flying', 110, 70, 'rain').accuracy === 100 && weatherAdjustedMove('Hurricane', 'flying', 110, 70, 'sun').accuracy === 50);

/* --- 2. jsdom drive: Sylveon Weather Ball vs Rillaboom, 5 weathers --- */
const urlPlugin = {
  name: 'url-assets',
  setup(build) {
    build.onResolve({ filter: /\?url$/ }, (args) => {
      const clean = args.path.replace(/\?url$/, '');
      const abs = clean.startsWith('.') ? new URL(clean, `file://${args.resolveDir}/`).pathname : clean;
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
  bundle: true, format: 'iife', outfile: '/tmp/jsdom-verify/app-weather-ball.iife.js',
  loader: { '.css': 'empty' }, plugins: [urlPlugin], logLevel: 'silent',
});
console.log('bundled ok');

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
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((r) => server.listen(4213, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));
const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4213/#/calculator',
  resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4213${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-weather-ball.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 30000, stepMs = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { const v = fn(); if (v) return v; await sleep(stepMs); }
  return fn();
}
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const setSelect = (sel, value) => {
  const el = q(sel);
  if (!el) return false;
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
  return el.value === value;
};
const setPoints = (points) => {
  for (const [k, v] of Object.entries(points)) {
    const input = q(`.calc-sheet-body [data-point="${k}"]`);
    if (input) { input.value = String(v); input.dispatchEvent(new window.Event('input', { bubbles: true })); }
  }
};
async function selectInSheet(cellSel, zhName) {
  click(q(`${cellSel} button`));
  await waitFor(() => q('.calc-poke-search'), 10000, 100);
  const input = q('.calc-poke-search');
  input.value = zhName;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  const btn = await waitFor(() => qa('.calc-suggest button').find((b) => b.textContent.includes(zhName)), 15000, 100);
  if (!btn) return false;
  click(btn);
  const name = await waitFor(() => {
    const t = q('.calc-sheet-body .calc-picker-name')?.textContent ?? '';
    return t.includes(zhName) ? t : null;
  }, 30000, 150);
  return !!name;
}

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="calculator"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('#dmgAtk'), 15000, 100);
check('calculator damage panel mounts', !!q('#dmgAtk') && !!q('#dmgDef'));

/* attacker: Sylveon */
check('select 仙子伊布 as attacker', await selectInSheet('#dmgAtk', '仙子伊布'));
// let auto-fill settle before overriding fields
await waitFor(() => qa('.calc-sheet-body .calc-move').some((s) => s.value), 15000, 200);
await sleep(500);
const moveOpts = qa('.calc-sheet-body .calc-move')[0]
  ? [...qa('.calc-sheet-body .calc-move')[0].options].map((o) => `${o.value}|${o.textContent.trim()}`)
  : [];
check('Sylveon move options include Weather Ball 气象球', moveOpts.some((o) => o.startsWith('Weather Ball|') && o.includes('气象球')), moveOpts.filter((o) => o.includes('气象')).join(' '));
const label = qa('.calc-sheet-body label').map((l) => l.textContent).find((t) => t.startsWith('招式'));
check('move label says 只列宝冠军能学的', label === '招式（只列宝冠军能学的）', label ?? '');
check('Sylveon options exactly 55 champions moves', moveOpts.length - 1 === 55, `${moveOpts.length - 1} options`);
check('Sylveon options exclude main-series-only Swift 高速星星', !moveOpts.some((o) => o.startsWith('Swift|')));
// no duplicate options by stripped key (U Turn vs U-Turn guard)
const optKeys = moveOpts.slice(1).map((o) => o.split('|')[0].toLowerCase().replace(/[^a-z0-9]/g, ''));
check('no duplicate move options', new Set(optKeys).size === optKeys.length, `${optKeys.length} options`);

setSelect('.calc-sheet-body .calc-nature', 'Modest');
setSelect('.calc-sheet-body .calc-item', '');
setSelect('.calc-sheet-body .calc-ability', 'Cute Charm');
setPoints({ hp: 0, atk: 0, def: 0, spa: 32, spd: 0, spe: 0 });
const moveSelects = qa('.calc-sheet-body .calc-move');
moveSelects.forEach((sel, i) => {
  sel.value = i === 0 ? 'Weather Ball' : '';
  sel.dispatchEvent(new window.Event('change', { bubbles: true }));
});
check('slot 1 set to Weather Ball', qa('.calc-sheet-body .calc-move')[0]?.value === 'Weather Ball');
click(q('.calc-sheet-done'));
await sleep(300);

/* defender: Rillaboom, neutral, no points, no item */
check('select 轰擂金刚猩 as defender', await selectInSheet('#dmgDef', '轰擂金刚猩'));
await sleep(1500); // auto-fill settle
setSelect('.calc-sheet-body .calc-nature', 'Hardy');
setSelect('.calc-sheet-body .calc-item', '');
setPoints({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });
click(q('.calc-sheet-done'));
await sleep(500);

// Hand calc: Sylveon SpA (110+20+32)*1.1 floor = 178; Rillaboom SpD 70+20 = 90, HP 100+75 = 175.
// base(power) = floor(floor(22*power*178/90)/50)+2 -> power50: 45, power100: 89.
const cases = [
  ['', '一般', '威力 50', '38 – 45'],   // eff x1, weather x1
  ['sun', '火', '威力 100', '226 – 267'], // eff x2 (grass), weather x1.5
  ['rain', '水', '威力 100', '56 – 66'],  // eff x0.5, weather x1.5
  ['sand', '岩石', '威力 100', '75 – 89'], // eff x1
  ['snow', '冰', '威力 100', '151 – 178'], // eff x2
];
for (const [weather, typeZh, powerText, range] of cases) {
  const sel = q('#dmgWeather');
  sel.value = weather;
  sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  sel.dispatchEvent(new window.Event('input', { bubbles: true }));
  const card = await waitFor(() => {
    const c = q('.calc-dmg-card');
    const t = c?.textContent.replace(/\s+/g, ' ') ?? '';
    return t.includes('气象球') && t.includes(range) ? t : null;
  }, 10000, 150);
  check(`weather=${weather || 'none'} card: ${typeZh} ${powerText} ${range}`,
    !!card && card.includes(typeZh) && card.includes(powerText), card ?? q('.calc-dmg-card')?.textContent.replace(/\s+/g, ' '));
  check(`weather=${weather || 'none'} badge not 未核验`, !!card && !card.includes('未核验') && (card.includes('宝冠军可学') || card.includes('实战出现')), card ?? '');
}

/* pool-out species: Amoonguss not in champions pool -> mainline fallback,
   distinguishing label, Spore （未知招式） retained */
check('select 败露球菇 (pool-out) as attacker', await selectInSheet('#dmgAtk', '败露球菇'));
await sleep(800);
const fallbackLabel = qa('.calc-sheet-body label').map((l) => l.textContent).find((t) => t.startsWith('招式'));
check('pool-out label distinguishes mainline fallback', fallbackLabel === '招式（不在宝冠军池里，列主系列习得表）', fallbackLabel ?? '');
const fallbackOpts = [...qa('.calc-sheet-body .calc-move')[0].options].map((o) => o.value);
check('pool-out options non-empty and include Spore', fallbackOpts.length > 10 && fallbackOpts.includes('Spore'), `${fallbackOpts.length} options`);

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
