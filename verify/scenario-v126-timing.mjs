/**
 * v1.2.6 冷详情耗时基线 / 对比探针（开发工具）：同一脚本跑两次——
 * 改前（v1.2.5）与改后（v1.2.6）各一次，数字直接对比。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive-throttled.mjs http://localhost:8001/ verify/out-v126-timing verify/scenario-v126-timing.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 *
 * 桩：作者的话读请求走桩（空文档→404，不弹作者弹窗，不碰线上数据）。
 *
 * 覆盖：
 * 1. 冷详情首屏耗时：皮卡丘（单形态）、阿尔宙斯（18 形态）从点开到
 *    详情卡出现（firstPaintMs）与大图出图（imgReadyMs）、形态按钮数。
 * 2. 米立龙队伍跳转：队伍页搜“米立龙”点队员，看详情是否打开、
 *    选中的是不是对应的形态（v1.2.5 这里是 404 报错）。
 * 3. 重进详情位置：网格滚到底点开皮卡丘 → 展开一个招式/一个特性 →
 *    回网格 → 再点同一只，看 scrollY 与展开态是否残留。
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
const openViaSearch = async (name, id) => {
  await goTab('dex');
  const ok = await waitFor(() => document.querySelector('#dexSearch'));
  if (!ok.ok) return { pass: false, stage: 'no-search' };
  const input = document.querySelector('#dexSearch');
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const sug = await waitFor(() => document.querySelector('.dex-suggest button[data-id="' + id + '"]'));
  if (!sug.ok) return { pass: false, stage: 'no-suggest', name };
  const t0 = performance.now();
  document.querySelector('.dex-suggest button[data-id="' + id + '"]').click();
  const painted = await waitFor(() => document.querySelector('.dex-detail-art'));
  const firstPaintMs = painted.ok ? Math.round(performance.now() - t0) : null;
  const scrollYAtPaint = Math.round(window.scrollY);
  let imgReadyMs = null;
  for (let i = 0; i < 120; i++) {
    const img = document.querySelector('.dex-detail-art img');
    if (img && img.complete && img.naturalWidth > 0) { imgReadyMs = Math.round(performance.now() - t0); break; }
    if (document.querySelector('.dex-error')) break;
    await sleep(250);
  }
  // 等全部形态按钮到齐（多形态物种第二阶段的标志）
  let formsCount = document.querySelectorAll('[data-form]').length;
  for (let i = 0; i < 40; i++) {
    const n = document.querySelectorAll('[data-form]').length;
    if (n > formsCount) formsCount = n;
    await sleep(250);
    if (i > 8 && n === formsCount) break;
  }
  const err = document.querySelector('.dex-error')?.textContent?.slice(0, 200) ?? null;
  return { pass: painted.ok, firstPaintMs, imgReadyMs, formsCount, scrollYAtPaint, err,
    title: document.querySelector('.dex-detail-info h2')?.textContent ?? null };
};
`

export const steps = [
  {
    name: 'b0-setup',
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
    name: 'b1-cold-pikachu',
    eval: `(async () => {
      ${H}
      return await openViaSearch('皮卡丘', 25);
    })()`,
  },
  {
    name: 'b2-cold-arceus',
    eval: `(async () => {
      ${H}
      return await openViaSearch('阿尔宙斯', 493);
    })()`,
  },
  {
    name: 'b3-tatsugiri-jump',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.teams-search'));
      if (!ok.ok) return { pass: false, stage: 'no-teams-search' };
      const input = document.querySelector('.teams-search');
      input.value = '米立龙';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const chip = await waitFor(() => document.querySelector('[data-jump-species="Tatsugiri Stretchy"]'));
      if (!chip.ok) return { pass: false, stage: 'no-tatsugiri-chip' };
      const t0 = performance.now();
      document.querySelector('[data-jump-species="Tatsugiri Stretchy"]').click();
      const painted = await waitFor(() => document.querySelector('.dex-detail-art') || document.querySelector('.dex-error'), 30000);
      const ms = Math.round(performance.now() - t0);
      const activeForm = [...document.querySelectorAll('[data-form]')].find((b) => !b.classList.contains('secondary'));
      return {
        pass: !!document.querySelector('.dex-detail-art'),
        ms,
        err: document.querySelector('.dex-error')?.textContent?.slice(0, 200) ?? null,
        title: document.querySelector('.dex-detail-info h2')?.textContent ?? null,
        activeFormKey: activeForm?.dataset.form ?? null,
        activeFormLabel: activeForm?.textContent ?? null,
        formsCount: document.querySelectorAll('[data-form]').length,
      };
    })()`,
  },
  {
    name: 'b4a-reload',
    eval: `(() => { location.reload(); return 'reloading' })()`,
  },
  {
    name: 'b4-reopen-scroll',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      document.querySelector('.changelog-ok')?.click();
      await sleep(500);
      // 回网格：第一世代，滚到底再点皮卡丘（复现用户“网格往下翻着点进去”的路径）
      await goTab('dex');
      await waitFor(() => document.querySelector('.dex-gen-row[data-gen="1"]'));
      document.querySelector('.dex-gen-row[data-gen="1"]').click();
      await waitFor(() => document.querySelector('.dex-cell[data-id="25"]'));
      await sleep(800);
      window.scrollTo(0, 2500);
      await sleep(300);
      const gridScrollY = Math.round(window.scrollY);
      document.querySelector('.dex-cell[data-id="25"]').click();
      const painted = await waitFor(() => document.querySelector('.dex-detail-art'));
      const scrollYAfterOpen = Math.round(window.scrollY);
      // 展开一个招式 + 一个特性
      const moveBtn = document.querySelector('[data-move]');
      let moveExpanded = false;
      if (moveBtn) { moveBtn.click(); const w = await waitFor(() => document.querySelector('#dexMoveDetail')); moveExpanded = w.ok; await sleep(600); }
      const scrollYAfterMove = Math.round(window.scrollY);
      const abBtn = document.querySelector('[data-ability]');
      let abilityExpanded = false;
      if (abBtn) { abBtn.click(); const w = await waitFor(() => document.querySelector('#dexAbilityDetail')); abilityExpanded = w.ok; await sleep(600); }
      // 点 FAB 回第一世代网格（网格滚动恢复应正常工作），再滚到底重进同一只
      click('#dexFab');
      const backToGrid = await waitFor(() => document.querySelector('.dex-cell[data-id="25"]'));
      await sleep(800);
      const gridScrollYAfterBack = Math.round(window.scrollY);
      window.scrollTo(0, 2500);
      await sleep(300);
      const t0 = performance.now();
      document.querySelector('.dex-cell[data-id="25"]').click();
      const painted2 = await waitFor(() => document.querySelector('.dex-detail-art'));
      await sleep(800);
      const scrollYAfterReopen = Math.round(window.scrollY);
      return {
        pass: painted.ok && painted2.ok,
        gridScrollY, scrollYAfterOpen, moveExpanded, scrollYAfterMove, abilityExpanded,
        backToGrid: backToGrid.ok, gridScrollYAfterBack,
        scrollYAfterReopen,
        moveDetailStillThere: !!document.querySelector('#dexMoveDetail'),
        abilityDetailStillThere: !!document.querySelector('#dexAbilityDetail'),
        reopenMs: Math.round(performance.now() - t0),
      };
    })()`,
  },
]
