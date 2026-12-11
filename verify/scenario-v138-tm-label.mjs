// jsdom verification for the v1.3.8 dex "招式学习器" label removal (dev tool, not shipped).
// 宝冠军里没有招式学习器（TM）系统，这个标签是误导：详情页招式列表里
// “招式学习器”徽标/分组标题去掉，招式行原样保留——集合与顺序前后一致。
// Harness adapted from verify/scenario-dex-champions-split.mjs (esbuild bundle
// of src/main.ts into JSDOM, real PokeAPI over the network for the detail).
// Expected values computed from PokeAPI on 2026-12-11, NOT hand-guessed:
//   轰擂金刚猩 (Rillaboom): v1.3.9 冠军视图改成全部版本组习得表并集
//   （buildLearnsetUnion），不再是只取朱/紫：并集 77 招 = 朱/紫 66 招 +
//   剑/盾独有 11 招（assurance、attract、brutal-swing、darkest-lariat、
//   focus-energy、mega-kick、mega-punch、round、snore、superpower、work-up）。
//   朱/紫视图仍是 66 招去重（71 行，按习得方式分开展示）。泰山压顶 /
//   舍身冲撞 / 守住 are all machine moves in scarlet-violet.
// Usage: node verify/scenario-v138-tm-label.mjs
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
  outfile: '/tmp/jsdom-verify/app-v138-tm.iife.js',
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
await new Promise((r) => server.listen(4210, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

/* --- jsdom setup --- */
const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4210/#/dex',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4210${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v138-tm.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 60000, stepMs = 200) {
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
  const tab = q('[data-tab="dex"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('#dexSearch'), 15000, 100);

const typeDexSearch = async (text, expect) => {
  const input = q('#dexSearch');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  return waitFor(() => {
    const btns = qa('#dexSuggest button');
    return btns.length > 0 && btns.some((b) => b.textContent.includes(expect)) ? btns.length : null;
  }, 15000, 100);
};
const openSpecies = async (zh) => {
  await typeDexSearch(zh, zh);
  const btn = qa('#dexSuggest button').find((b) => b.textContent.includes(zh));
  if (!btn) return false;
  click(btn);
  return !!(await waitFor(() => {
    const t = q('#dexBody')?.textContent ?? '';
    return t.includes(zh) && !t.includes('正在加载') ? true : null;
  }, 60000, 200));
};
const learnsetEl = () => q('[data-learnset]');
const learnsetText = () => learnsetEl()?.textContent ?? '';
const moveButtons = () => qa('[data-learnset] [data-move]');
const moveNames = () => moveButtons().map((b) => b.textContent ?? '');
const hasNoTmLabel = () => !learnsetText().includes('招式学习器');
const tmBadges = () => qa('[data-learnset] .dex-move-method').filter((el) => (el.textContent ?? '').includes('招式学习器'));
const groupHeadings = () => qa('[data-learnset] .dex-learnset-group h3').map((el) => el.textContent.trim());

/* --- 1. 轰擂金刚猩详情（冠军视图，默认） --- */
check('open 轰擂金刚猩 detail', await openSpecies('轰擂金刚猩'));
await waitFor(() => qa('[data-learnset] .dex-learnset-group').length > 0, 60000, 200);
check('冠军视图：习得表里没有“招式学习器”这几个字', hasNoTmLabel(), `learnset chars=${learnsetText().length}`);
check('冠军视图：没有任何招式带“招式学习器”徽标', tmBadges().length === 0, `${tmBadges().length} badges`);
check('冠军视图：泰山压顶在', moveNames().some((t) => t.includes('泰山压顶')));
check('冠军视图：舍身冲撞在', moveNames().some((t) => t.includes('舍身冲撞')));
check('冠军视图：守住在', moveNames().some((t) => t.includes('守住')));
check('冠军视图：招式总数 77（去重后，与 PokeAPI 全部版本组并集一致）', moveButtons().length === 77, `${moveButtons().length} buttons`);

/* --- 2. 切到朱 / 紫版本视图 --- */
const svBtn = q('[data-dex-version="scarlet-violet"]');
check('朱 / 紫切换按钮存在', !!svBtn);
if (svBtn) {
  click(svBtn);
  await waitFor(() => (q('[data-learnset]')?.closest('.card')?.querySelector('h2')?.textContent ?? '').includes('朱 / 紫'), 15000, 200);
  await waitFor(() => qa('[data-learnset] .dex-learnset-group').length > 0, 60000, 200);
  check('朱 / 紫视图：习得表里没有“招式学习器”这几个字', hasNoTmLabel(), `learnset chars=${learnsetText().length}`);
  check('朱 / 紫视图：没有任何分组标题是“招式学习器”', !groupHeadings().includes('招式学习器'), `headings=${groupHeadings().join(' / ')}`);
  check('朱 / 紫视图：泰山压顶在', moveNames().some((t) => t.includes('泰山压顶')));
  check('朱 / 紫视图：舍身冲撞在', moveNames().some((t) => t.includes('舍身冲撞')));
  check('朱 / 紫视图：守住在', moveNames().some((t) => t.includes('守住')));
  check('朱 / 紫视图：拍落（招式学习器组代表）在', moveNames().some((t) => t.includes('拍落')));
  check('朱 / 紫视图：招式总数 71（升级 16 + 招式学习器 55，组内去重）', moveButtons().length === 71, `${moveButtons().length} buttons`);
}

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
