// jsdom verification for the v1.3.9 dex artwork prefetch fix (dev tool, not shipped).
// 根因（2026-12-11 用户反馈：安卓版图鉴页“图鉴缓存 x/1025”一直不涨）：
// 预取的缓存写入完全依赖 SW 拦截页面 fetch 后在 sw.js 里 cache.put；
// 安卓 Capacitor WebView 里 SW 若未接管页面（首装时序 / WebView 差异），
// fetch 直连网络、响应正常，但永远写不进 pca-img-v1；页面侧验缓存永远
// miss，每只最多重排 3 次后静默丢弃，markArtworkDone 永不触发，计数
// 永远是 0——而网格 <img> 直连网络仍能出图，所以唯一可见症状就是计数不动。
// 修复：页面在 fetch 成功后自己把响应写进同一份 Cache Storage（与 SW
// 共享），SW 接管与否都能进缓存；同时图鉴页显示预取状态/卡住原因。
//
// 本场景只打包 src/lib/dex-prefetch.ts（+ pokeapi/prefetch-pause 依赖），
// jsdom 里没有真正的 SW：fetch 桩直接回 200、不写缓存——这正是
// “SW 未接管”的沙箱模型。修之前 case 1/6 的计数应停在 0（复现），
// 修之后应涨到满（页面直写缓存兜底）。
// Usage: node verify/scenario-v139-dex-prefetch.mjs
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
  entryPoints: [`${ROOT}/src/lib/dex-prefetch.ts`],
  bundle: true,
  format: 'iife',
  globalName: 'DexPrefetch',
  outfile: '/tmp/jsdom-verify/app-v139-dexprefetch.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
console.log('bundled ok');
const bundleCode = readFileSync('/tmp/jsdom-verify/app-v139-dexprefetch.iife.js', 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0, skipped = 0;
const check = (name, ok, detail = '') => {
  if (ok === 'skip') { skipped++; console.log(`SKIP ${name} ${String(detail).slice(0, 200)}`); return; }
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

const { JSDOM, VirtualConsole } = await import('jsdom');

/** 内存版 Cache Storage 桩（与 SW 共享同一份 pca-img-v1 的模型）。 */
function makeCaches({ putThrows = false } = {}) {
  const stores = new Map();
  const api = {
    _stores: stores,
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        match: async (req) => store.get(typeof req === 'string' ? req : req.url),
        put: async (url, res) => {
          if (putThrows) throw new Error('quota/put failed');
          store.set(typeof url === 'string' ? url : url.url, res);
        },
        keys: async () => [...store.keys()].map((u) => ({ url: u })),
        delete: async (req) => store.delete(typeof req === 'string' ? req : req.url),
      };
    },
  };
  return api;
}

async function waitFor(fn, timeoutMs = 30000, stepMs = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}

/**
 * 每个 case 一个全新 JSDOM（模块级状态 doneSet/running/queue 不串台）。
 * opts: speciesIds / online / saveData / swControlled / putThrows / seedDone
 */
async function runCase(opts) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 200)));
  const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
    url: 'http://127.0.0.1:4211/#/dex',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const { window } = dom;
  const caches = makeCaches({ putThrows: !!opts.putThrows });
  window.caches = caches;
  Object.defineProperty(window.navigator, 'onLine', { value: opts.online !== false, configurable: true });
  if (opts.saveData) {
    Object.defineProperty(window.navigator, 'connection', { value: { saveData: true }, configurable: true });
  }
  if (opts.swControlled) {
    // 仅表示“SW 已接管页面”（controller 存在）；jsdom 里没有真正的 SW
    // 拦截，所以它仍写不进缓存——这正是要验证的点：即使有 controller，
    // 没有页面直写兜底时计数也涨不上去。
    Object.defineProperty(window.navigator, 'serviceWorker', { value: { controller: {} }, configurable: true });
  }
  const speciesIds = opts.speciesIds || [1, 2, 3, 4, 5, 6];
  const NodeResponse = Response; // jsdom 没有 window.Response，用 Node 的 undici Response
  window.fetch = async (input) => {
    const u = String(typeof input === 'string' ? input : input.url);
    if (u.endsWith('/seed/species.json')) {
      return new NodeResponse(JSON.stringify({ species: speciesIds.map((id) => ({ id, slug: `s${id}`, zh: `宝可梦${id}` })) }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.startsWith('https://cdn.jsdelivr.net/')) {
      return new NodeResponse(new Uint8Array([137, 80, 78, 71]), {
        status: 200, headers: { 'Content-Type': 'image/png' },
      });
    }
    return new NodeResponse('nf', { status: 404 });
  };
  if (opts.seedDone) {
    window.localStorage.setItem('pca:dexArtworkDone', JSON.stringify(opts.seedDone));
  }
  // bundle 以 "use strict" 开头，var 不会挂到 window 上；用 eval 的返回值取。
  const DP = window.eval(bundleCode + '\n;DexPrefetch;');
  return { window, caches, DP };
}

const hasStatusApi = (DP) => typeof DP.getDexPrefetchStatus === 'function';

/* --- case 1：无 SW 接管（安卓故障模型）——页面直写缓存兜底，计数应涨满 --- */
{
  const { window, caches, DP } = await runCase({ speciesIds: [1, 2, 3, 4, 5, 6] });
  let last = { done: 0, total: 0 };
  DP.startDexArtworkPrefetch([], (done, total) => { last = { done, total }; });
  const ok = await waitFor(() => DP.dexPrefetchDoneCount() === 6, 30000, 200);
  check('无SW接管：计数涨到 6/6', !!ok, `done=${DP.dexPrefetchDoneCount()} last=${last.done}/${last.total}`);
  const store = caches._stores.get('pca-img-v1');
  check('无SW接管：6 张原画都在 pca-img-v1 里', !!store && store.size === 6, `cache size=${store ? store.size : 'no store'}`);
  // saveDone 是 2s 防抖（泵结束时 saveDoneNow 立即写），等落盘再断言。
  const savedOk = await waitFor(() => JSON.parse(window.localStorage.getItem('pca:dexArtworkDone') || '[]').length === 6, 5000, 200);
  const saved = JSON.parse(window.localStorage.getItem('pca:dexArtworkDone') || '[]');
  check('无SW接管：进度已持久化到 localStorage', !!savedOk, `saved=${JSON.stringify(saved)}`);
  check('无SW接管：状态文案为已完成', hasStatusApi(DP) ? DP.dexPrefetchStatusText() === '已完成' : 'skip', hasStatusApi(DP) ? DP.dexPrefetchStatusText() : '旧代码无诊断 API');
}

/* --- case 2：省流量模式挡住启动门 --- */
{
  const { DP } = await runCase({ saveData: true });
  DP.startDexArtworkPrefetch([], () => {});
  await sleep(4000);
  check('省流量：计数保持 0', DP.dexPrefetchDoneCount() === 0, `done=${DP.dexPrefetchDoneCount()}`);
  check('省流量：状态文案说清被省流量挡住', hasStatusApi(DP) ? DP.dexPrefetchStatusText().includes('省流量') : 'skip', hasStatusApi(DP) ? DP.dexPrefetchStatusText() : '旧代码无诊断 API');
}

/* --- case 3：离线挡住启动门 --- */
{
  const { DP } = await runCase({ online: false });
  DP.startDexArtworkPrefetch([], () => {});
  await sleep(4000);
  check('离线：计数保持 0', DP.dexPrefetchDoneCount() === 0, `done=${DP.dexPrefetchDoneCount()}`);
  check('离线：状态文案说清离线', hasStatusApi(DP) ? DP.dexPrefetchStatusText().includes('离线') : 'skip', hasStatusApi(DP) ? DP.dexPrefetchStatusText() : '旧代码无诊断 API');
}

/* --- case 4：计数谎报时实核纠正（localStorage 有 3 只、缓存是空的） --- */
{
  const { DP } = await runCase({ speciesIds: [1, 2, 3], seedDone: [1, 2, 3] });
  const r = await DP.verifyDexArtworkCache();
  check('实核纠正：缓存空时 3 只谎报计数全划掉', r.verified === 0 && r.missing === 3, `verified=${r.verified} missing=${r.missing}`);
  check('实核纠正后计数归 0', DP.dexPrefetchDoneCount() === 0, `done=${DP.dexPrefetchDoneCount()}`);
}

/* --- case 5：缓存写不进（配额/异常）时不静默丢弃、诊断要说清 --- */
{
  const { DP } = await runCase({ speciesIds: [1, 2, 3], putThrows: true });
  DP.startDexArtworkPrefetch([], () => {});
  // 3 只 × 最多 3 次重排 × 每次后台验证约 5.5s 轮询，约 22s 跑完。
  await sleep(28000);
  const st = hasStatusApi(DP) ? DP.getDexPrefetchStatus() : null;
  check('写缓存失败：计数保持 0（不谎报已缓存）', DP.dexPrefetchDoneCount() === 0, `done=${DP.dexPrefetchDoneCount()}`);
  check('写缓存失败：失败次数被记下来', st ? st.putFailures > 0 : 'skip', st ? `putFailures=${st.putFailures}` : '旧代码无诊断 API');
  check('写缓存失败：状态文案说清写入失败', st ? DP.dexPrefetchStatusText().includes('写入失败') : 'skip', st ? DP.dexPrefetchStatusText() : '旧代码无诊断 API');
}

/* --- case 6：SW 已接管时仍正常（直写与 SW put 双写同一 URL 无害） --- */
{
  const { caches, DP } = await runCase({ speciesIds: [1, 2, 3], swControlled: true });
  DP.startDexArtworkPrefetch([], () => {});
  const ok = await waitFor(() => DP.dexPrefetchDoneCount() === 3, 30000, 200);
  check('SW已接管：计数涨到 3/3', !!ok, `done=${DP.dexPrefetchDoneCount()}`);
  const store = caches._stores.get('pca-img-v1');
  check('SW已接管：3 张原画在缓存里', !!store && store.size === 3, `cache size=${store ? store.size : 'no store'}`);
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed ? 1 : 0);
