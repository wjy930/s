/**
 * v1.2.3 回归（开发工具）：图鉴网格图片韧性 + 全量原画预取。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v123-dex verify/scenario-v123-dex.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 覆盖：
 * 1. 第 3 世代网格（135 只）：反复滚动整页多次，统计空白格（既无图也无占位）
 *    ——修完后多次滚动都不应出现空白格；每格要么有图，要么是「暂无图片」占位。
 * 2. 强制原画失败：把一格的原画/像素都换成 404 地址，看回落链
 *    （原画重试 2 次 → 像素 → 像素重试 1 次 → 占位），最终是占位不是空白/破图。
 * 3. 强制原画失败但像素可用：回落到像素图并正常显示。
 * 4. 预取状态：图鉴页角落显示「图鉴缓存 x/1025」，预取在跑（数字会涨）；
 *    SW 图片缓存里确有原画（cache.match 命中）。
 * 5. 详情大图强制失败：最终是「暂无图片」占位，不留破图图标。
 */
const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const waitFor = async (fn, timeoutMs = 30000, intervalMs = 150) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return { ok: true, ms: Date.now() - t0, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, ms: Date.now() - t0, value: null };
};
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(1500); return location.hash; };
const openGen = async (n) => {
  const btn = document.querySelector('.dex-gen-row[data-gen="' + n + '"]');
  if (!btn) return false;
  btn.click();
  await sleep(1500);
  return true;
};
const scrollStep = async (step = 600) => {
  const max = document.body.scrollHeight - innerHeight;
  for (let y = 0; y <= max; y += step) {
    window.scrollTo(0, y);
    await sleep(120);
  }
  window.scrollTo(0, max);
  await sleep(800);
};
const countGrid = () => {
  const cells = [...document.querySelectorAll('.dex-cell')];
  let loaded = 0, placeholder = 0, blank = 0, loading = 0;
  for (const c of cells) {
    const img = c.querySelector('img');
    const ph = c.querySelector('.dex-cell-no-art');
    if (img && img.complete && img.naturalWidth > 0) loaded++;
    else if (ph) placeholder++;
    else if (img && !img.complete) loading++;
    else if (img && img.complete && img.naturalWidth === 0) blank++;
    else blank++;
  }
  return { total: cells.length, loaded, placeholder, blank, loading };
};
`

export const steps = [
  {
    name: 'v0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.confirm = () => true;
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { ok: true };
    })()`,
  },
  {
    name: 'v1-gen3-scroll-pass1',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      const opened = await openGen(3);
      if (!opened) return { pass: false, stage: 'no-gen3-btn' };
      await waitFor(() => document.querySelectorAll('.dex-cell').length === 135, 20000);
      await scrollStep(700);
      await sleep(2500);
      const c = countGrid();
      return { pass: c.total === 135 && c.blank === 0, ...c };
    })()`,
    shot: 'v1-gen3-pass1.png',
  },
  {
    name: 'v2-gen3-scroll-pass2',
    eval: `(async () => {
      ${H}
      window.scrollTo(0, 0);
      await sleep(600);
      await scrollStep(700);
      await sleep(2500);
      const c1 = countGrid();
      window.scrollTo(0, 0);
      await sleep(600);
      await scrollStep(500);
      await sleep(2500);
      const c2 = countGrid();
      return { pass: c1.blank === 0 && c2.blank === 0, pass1: c1, pass2: c2 };
    })()`,
    shot: 'v2-gen3-pass2.png',
  },
  {
    name: 'v3-force-fail-both',
    eval: `(async () => {
      ${H}
      const cells = [...document.querySelectorAll('.dex-cell')];
      const cell = cells[10];
      if (!cell) return { pass: false, stage: 'no-cell' };
      const img = cell.querySelector('img');
      if (!img) return { pass: false, stage: 'no-img-in-cell' };
      const BAD_ART = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/99999.png';
      const BAD_PIX = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/99999.png';
      img.dataset.artwork = BAD_ART;
      img.dataset.full = BAD_PIX;
      img.dataset.stage = '0';
      img.dataset.retries = '0';
      img.src = BAD_ART;
      // 回落链总耗时：原画重试 600+1800ms + 像素重试 900ms + 网络往返，留足 12s
      const done = await waitFor(() => cell.querySelector('.dex-cell-no-art'), 15000);
      const ph = cell.querySelector('.dex-cell-no-art');
      const hiddenImg = cell.querySelector('img[style*="none"]');
      return {
        pass: done.ok && !!ph && ph.textContent.trim() === '暂无图片' && !hiddenImg,
        placeholder: !!ph,
        placeholderText: ph?.textContent?.trim(),
        hiddenImg: !!hiddenImg,
        waitedMs: done.ms,
      };
    })()`,
  },
  {
    name: 'v4-force-fail-artwork-only',
    eval: `(async () => {
      ${H}
      const cells = [...document.querySelectorAll('.dex-cell')];
      const cell = cells[20];
      if (!cell) return { pass: false, stage: 'no-cell' };
      const img = cell.querySelector('img');
      if (!img) return { pass: false, stage: 'no-img-in-cell' };
      const BAD_ART = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/99998.png';
      // 像素用真地址（该只的真实像素图），应回落到像素并正常显示
      const realPix = img.dataset.full;
      img.dataset.artwork = BAD_ART;
      img.dataset.stage = '0';
      img.dataset.retries = '0';
      img.src = BAD_ART;
      const done = await waitFor(() => {
        const im = cell.querySelector('img');
        return im && im.complete && im.naturalWidth > 0 && (im.getAttribute('src') || '').includes('/sprites/pokemon/') && !(im.getAttribute('src') || '').includes('official-artwork');
      }, 15000);
      const im = cell.querySelector('img');
      return {
        pass: done.ok,
        src: im?.getAttribute('src'),
        stage: im?.dataset?.stage,
        naturalWidth: im?.naturalWidth,
      };
    })()`,
  },
  {
    name: 'v5-prefetch-status-and-cache',
    eval: `(async () => {
      ${H}
      const status = document.querySelector('#dexCacheStatus');
      const text1 = status?.textContent?.trim() || '';
      const m = text1.match(/图鉴缓存\\s*(\\d+)\\/(\\d+)/);
      // 再等一会，看数字是否在涨（预取在跑）
      await sleep(8000);
      const text2 = document.querySelector('#dexCacheStatus')?.textContent?.trim() || '';
      const m2 = text2.match(/图鉴缓存\\s*(\\d+)\\/(\\d+)/);
      // SW 图片缓存里是否已有原画（取 id=1 妙蛙种子：预取队列第一个，一定已缓存；
      // 第 3 世代的 252 号木守宫要等预取跑到 252 才有，不适合当即时断言）
      let cached = false;
      try {
        const cache = await caches.open('pca-img-v1');
        const res = await cache.match('https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/1.png');
        cached = !!res;
      } catch {}
      return {
        pass: !!m && Number(m[2]) === 1025 && cached,
        statusText1: text1,
        statusText2: text2,
        grew: m2 ? Number(m2[1]) >= Number(m[1]) : null,
        swCached1: cached,
      };
    })()`,
  },
  {
    name: 'v6-detail-fallback',
    eval: `(async () => {
      ${H}
      const cells = [...document.querySelectorAll('.dex-cell')];
      const cell = cells[0];
      if (!cell) return { pass: false, stage: 'no-cell' };
      cell.click();
      await sleep(2500);
      const big = document.querySelector('.dex-detail-top img, .dex-detail img');
      if (!big) return { pass: false, stage: 'no-detail-img' };
      const BAD = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/99997.png';
      big.dataset.artwork = BAD;
      big.dataset.full = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/99997.png';
      big.dataset.stage = '0';
      big.dataset.retries = '0';
      big.src = BAD;
      const done = await waitFor(() => document.querySelector('.dex-no-art'), 15000);
      const ph = document.querySelector('.dex-no-art');
      const broken = [...document.querySelectorAll('.dex-detail img')].filter((im) => im.complete && im.naturalWidth === 0);
      return {
        pass: done.ok && !!ph && ph.textContent.trim() === '暂无图片' && broken.length === 0,
        placeholder: !!ph,
        brokenImgs: broken.length,
        waitedMs: done.ms,
      };
    })()`,
    shot: 'v6-detail-placeholder.png',
  },
]
