/**
 * v1.2.7 回归（开发工具）：招式图鉴 Z 招式筛选 + toSlug 双横线修 + 招式详情重试。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive-throttled.mjs http://localhost:8001/ verify/out-v127 verify/scenario-v127.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 桩：作者的话读请求走桩（空文档→404，不弹作者弹窗，不碰线上数据）。
 *
 * 覆盖：
 * 1. Z 筛选开关：点「Z招式」只列 53 条且全是 Z 招式；再点恢复全部 938 条。
 * 2. Z + 属性叠加：Z + 电属性 = 5 条（千万伏特、皮卡皮卡必杀击、终极伏特狂雷闪×2、驾雷驭电戏冲浪）。
 * 3. Z + 搜索叠加：Z + 搜「究极巨龙」= 2 条（究极巨龙震天地物理/特殊）。
 * 4. Z 招式详情能打开：究极巨龙震天地特殊版（之前 toSlug 压掉 -- 导致 404）、
 *    物理版都能打开、无报错；英文名显示 Devastating Drake Special（单空格）。
 * 5. toSlug 回归：普通招式（十万伏特）详情、宝可梦详情（皮卡丘）正常打开。
 * 6. Z + 类别叠加：Z + 物理 = 26 条且全是物理；Z + 变化 = 1 条（九彩升华齐聚顶）。
 */
export const inject = `(() => {
  try { localStorage.setItem('pca:test-author-message', '') } catch {}
  const ORIG_FETCH = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (typeof url === 'string' && url.includes('/collections/author_message/documents/author-words')) {
      return new Response(JSON.stringify({ error: { code: 'DATABASE_DOCUMENT_NOT_EXIST' } }), { status: 404, headers: { 'content-type': 'application/json' } })
    }
    return ORIG_FETCH(input, init)
  }
})()`

const H = `
const Z_SLUGS = new Set([
  '10-000-000-volt-thunderbolt',
  'acid-downpour--physical', 'acid-downpour--special',
  'all-out-pummeling--physical', 'all-out-pummeling--special',
  'black-hole-eclipse--physical', 'black-hole-eclipse--special',
  'bloom-doom--physical', 'bloom-doom--special',
  'breakneck-blitz--physical', 'breakneck-blitz--special',
  'catastropika', 'clangorous-soulblaze',
  'continental-crush--physical', 'continental-crush--special',
  'corkscrew-crash--physical', 'corkscrew-crash--special',
  'devastating-drake--physical', 'devastating-drake--special',
  'extreme-evoboost', 'genesis-supernova',
  'gigavolt-havoc--physical', 'gigavolt-havoc--special',
  'guardian-of-alola',
  'hydro-vortex--physical', 'hydro-vortex--special',
  'inferno-overdrive--physical', 'inferno-overdrive--special',
  'lets-snuggle-forever', 'light-that-burns-the-sky',
  'malicious-moonsault', 'menacing-moonraze-maelstrom',
  'never-ending-nightmare--physical', 'never-ending-nightmare--special',
  'oceanic-operetta', 'pulverizing-pancake',
  'savage-spin-out--physical', 'savage-spin-out--special',
  'searing-sunraze-smash',
  'shattered-psyche--physical', 'shattered-psyche--special',
  'sinister-arrow-raid', 'soul-stealing-7-star-strike',
  'splintered-stormshards', 'stoked-sparksurfer',
  'subzero-slammer--physical', 'subzero-slammer--special',
  'supersonic-skystrike--physical', 'supersonic-skystrike--special',
  'tectonic-rage--physical', 'tectonic-rage--special',
  'twinkle-tackle--physical', 'twinkle-tackle--special',
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(2500); return location.hash; };
const waitFor = async (fn, timeoutMs = 30000, intervalMs = 100) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return { ok: true, ms: Date.now() - t0, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, ms: Date.now() - t0, value: null };
};
const openMoveTab = async () => {
  await goTab('dex');
  await waitFor(() => document.querySelector('[data-dex-mode="move"]'));
  document.querySelector('[data-dex-mode="move"]').click();
  const ok = await waitFor(() => document.querySelector('#dexMoveList [data-move]'));
  return ok.ok;
};
const moveRows = () => [...document.querySelectorAll('#dexMoveList [data-move]')].map((b) => b.dataset.move);
const moveTotal = () => {
  const rows = moveRows().length;
  const more = document.querySelector('#dexMoveMore')?.textContent ?? '';
  const m = more.match(/还剩\\s*(\\d+)\\s*条/);
  return rows + (m ? Number(m[1]) : 0);
};
const zChip = () => document.querySelector('#dexMoveZFilter [data-z]');
const zOn = () => zChip()?.classList.contains('active') ?? false;
const setZ = async (on) => {
  if (zOn() !== on) { zChip().click(); await sleep(700); }
  return zOn() === on;
};
const setMoveSearch = async (q) => {
  const input = document.querySelector('#dexMoveSearch');
  input.value = q;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(700);
};
const resetMoveFilters = async () => {
  await setMoveSearch('');
  await setZ(false);
  document.querySelector('#dexMoveTypeFilter [data-type=""]')?.click();
  await sleep(400);
  document.querySelector('#dexMoveCatFilter [data-cat=""]')?.click();
  await sleep(700);
};
const openMoveDetail = async (slug) => {
  const row = document.querySelector('#dexMoveList [data-move="' + slug + '"]');
  if (!row) return { pass: false, stage: 'no-row', slug };
  row.click();
  const box = await waitFor(() => document.querySelector('#dexMoveDexDetail'));
  if (!box.ok) return { pass: false, stage: 'no-detail-box', slug };
  await sleep(600);
  const el = document.querySelector('#dexMoveDexDetail');
  const err = el.querySelector('.dex-error')?.textContent ?? null;
  const text = el.textContent ?? '';
  return { pass: !err, slug, err: err?.slice(0, 120) ?? null, text: text.slice(0, 200) };
};
`

export const steps = [
  {
    name: 'v0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      ${H}
      window.confirm = () => true;
      document.querySelector('.changelog-ok')?.click();
      await sleep(500);
      return { ok: true };
    })()`,
  },
  {
    name: 'v1-z-filter-toggle',
    eval: `(async () => {
      ${H}
      if (!(await openMoveTab())) return { pass: false, stage: 'no-move-tab' };
      await resetMoveFilters();
      const totalBefore = moveTotal();
      const chipExists = !!zChip();
      await setZ(true);
      const rows = moveRows();
      const allZ = rows.every((s) => Z_SLUGS.has(s));
      const nonZ = rows.filter((s) => !Z_SLUGS.has(s));
      await setZ(false);
      await sleep(500);
      const totalAfter = moveTotal();
      return {
        pass: chipExists && totalBefore === 938 && rows.length === 53 && allZ &&
          totalAfter === 938 && !zOn(),
        chipExists, totalBefore, zRows: rows.length, allZ, nonZ,
        totalAfter, zOnAfter: zOn(),
      };
    })()`,
    shot: 'v1-z-filter.png',
  },
  {
    name: 'v2-z-plus-type',
    eval: `(async () => {
      ${H}
      await resetMoveFilters();
      await setZ(true);
      document.querySelector('#dexMoveTypeFilter [data-type="electric"]')?.click();
      await sleep(700);
      const rows = moveRows();
      const expect = ['10-000-000-volt-thunderbolt', 'catastropika', 'gigavolt-havoc--physical', 'gigavolt-havoc--special', 'stoked-sparksurfer'];
      const match = rows.length === expect.length && expect.every((s) => rows.includes(s));
      return { pass: match, rows, expect };
    })()`,
  },
  {
    name: 'v3-z-plus-search',
    eval: `(async () => {
      ${H}
      await resetMoveFilters();
      await setZ(true);
      await setMoveSearch('究极巨龙');
      const rows = moveRows();
      return {
        pass: rows.length === 2 && rows.includes('devastating-drake--physical') && rows.includes('devastating-drake--special'),
        rows,
      };
    })()`,
  },
  {
    name: 'v4-z-detail-opens',
    eval: `(async () => {
      ${H}
      await resetMoveFilters();
      await setZ(true);
      const special = await openMoveDetail('devastating-drake--special');
      const specialOk = special.pass && special.text.includes('究极巨龙震天地') &&
        special.text.includes('Devastating Drake Special') &&
        !special.text.includes('Devastating Drake  Special') &&
        special.text.includes('特殊');
      // 再点物理版：先把搜索清掉（点行会把搜索框写成该招式中文名），否则物理版行不在列表里
      await setMoveSearch('');
      const physical = await openMoveDetail('devastating-drake--physical');
      const physicalOk = physical.pass && physical.text.includes('究极巨龙震天地') &&
        physical.text.includes('Devastating Drake Physical') && physical.text.includes('物理');
      return { pass: specialOk && physicalOk, special, physical };
    })()`,
    shot: 'v4-z-detail.png',
  },
  {
    name: 'v5-toslug-regression',
    eval: `(async () => {
      ${H}
      await resetMoveFilters();
      await setMoveSearch('十万伏特');
      const rows = moveRows();
      const thunder = await openMoveDetail('thunderbolt');
      const thunderOk = thunder.pass && thunder.text.includes('十万伏特') && thunder.text.includes('Thunderbolt');
      // 宝可梦详情：toSlug 没把普通名字改坏
      await goTab('dex');
      const ok = await waitFor(() => document.querySelector('#dexSearch'));
      if (!ok.ok) return { pass: false, stage: 'no-dex-search' };
      const input = document.querySelector('#dexSearch');
      input.value = '皮卡丘';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const sug = await waitFor(() => document.querySelector('.dex-suggest button[data-id="25"]'));
      if (!sug.ok) return { pass: false, stage: 'no-pikachu-suggest' };
      document.querySelector('.dex-suggest button[data-id="25"]').click();
      const painted = await waitFor(() => document.querySelector('.dex-detail-art'));
      const title = document.querySelector('.dex-detail-info h2')?.textContent ?? null;
      return {
        pass: rows.includes('thunderbolt') && thunderOk && painted.ok && (title ?? '').includes('皮卡丘'),
        rows, thunder, painted: painted.ok, title,
      };
    })()`,
  },
  {
    name: 'v6-z-plus-category',
    eval: `(async () => {
      ${H}
      await openMoveTab();
      await resetMoveFilters();
      await setZ(true);
      document.querySelector('#dexMoveCatFilter [data-cat="physical"]')?.click();
      await sleep(700);
      const physRows = moveRows();
      const physTags = [...document.querySelectorAll('#dexMoveList [data-move] .dex-dex-tag')].map((t) => t.textContent);
      const allPhysical = physRows.length === 26 && physTags.every((t) => t !== '特殊' && t !== '变化');
      document.querySelector('#dexMoveCatFilter [data-cat="status"]')?.click();
      await sleep(700);
      const statusRows = moveRows();
      return {
        pass: allPhysical && statusRows.length === 1 && statusRows[0] === 'extreme-evoboost',
        physRows: physRows.length, allPhysical, statusRows,
      };
    })()`,
  },
]
