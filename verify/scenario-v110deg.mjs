/**
 * v1.1.10 任务 D/E/G 核对（开发工具）：
 *  D：队伍页巴布土拨等原画回落成员显示清晰原画（非像素风），128 立绘不受影响。
 *  E：详情大图原画 404 → 像素图；像素图也 404 → 「暂无图片」占位，不破图。
 *  G：世代网格 / 按游戏网格滑到中间 → 进详情 → 返回 → 停在原位置。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v110deg verify/scenario-v110deg.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 */
const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(2500); return location.hash; };
const waitFor = async (fn, timeoutMs = 30000, intervalMs = 150) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return { ok: true, ms: Date.now() - t0, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, ms: Date.now() - t0, value: null };
};
const waitForTeamsRendered = async (timeoutMs = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (document.querySelector('.team-card-title')) return true;
    await sleep(250);
  }
  return !!document.querySelector('.team-card-title');
};
const searchTeams = async (q) => {
  const input = document.querySelector('.teams-search');
  input.focus();
  input.value = q;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(1200);
};
const imgState = (img) => img ? { src: img.getAttribute('src'), complete: img.complete, naturalWidth: img.naturalWidth } : null;
const waitImgLoaded = async (img) => {
  if (!img) return false;
  if (img.complete && img.naturalWidth > 0) return true;
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    if (img.complete && img.naturalWidth > 0) return true;
    if (img.complete && img.naturalWidth === 0) return false;
    await sleep(200);
  }
  return img.complete && img.naturalWidth > 0;
};
const clickFab = (text) => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text));
  if (btn) { btn.click(); return true }
  return false;
};
`

export const steps = [
  {
    name: 'deg0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { ready: true };
    })()`,
  },
  {
    name: 'd1-pawmot-artwork',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      await waitForTeamsRendered();
      await searchTeams('巴布土拨');
      const chip = await waitFor(() => document.querySelector('.member-chip[data-jump-species="Pawmot"]'));
      if (!chip.ok) return { pass: false, stage: 'no-pawmot-chip' };
      const img = document.querySelector('.member-chip[data-jump-species="Pawmot"] .member-sprite');
      const loaded = await waitImgLoaded(img);
      const st = imgState(img);
      return { loaded, ...st, pass: loaded && !!st.src && st.src.includes('official-artwork/923.png') && st.naturalWidth === 475 };
    })()`,
    shot: 'd1-pawmot.png',
  },
  {
    name: 'd2-mr-rime-artwork',
    eval: `(async () => {
      ${H}
      await searchTeams('踏冰人偶');
      const chip = await waitFor(() => document.querySelector('.member-chip[data-jump-species="Mr. Rime"]'));
      if (!chip.ok) return { pass: false, stage: 'no-mr-rime-chip' };
      const img = document.querySelector('.member-chip[data-jump-species="Mr. Rime"] .member-sprite');
      const loaded = await waitImgLoaded(img);
      const st = imgState(img);
      return { loaded, ...st, pass: loaded && !!st.src && st.src.includes('official-artwork') && st.naturalWidth === 475 };
    })()`,
  },
  {
    name: 'd3-dragonite-128-unaffected',
    eval: `(async () => {
      ${H}
      await searchTeams('快龙');
      const chip = await waitFor(() => document.querySelector('.member-chip[data-jump-species="Dragonite"]'));
      if (!chip.ok) return { pass: false, stage: 'no-dragonite-chip' };
      const img = document.querySelector('.member-chip[data-jump-species="Dragonite"] .member-sprite');
      const loaded = await waitImgLoaded(img);
      const st = imgState(img);
      return { loaded, ...st, pass: loaded && !!st.src && st.src.includes('pikalytics') && st.naturalWidth === 128 };
    })()`,
  },
  {
    name: 'e1-ogerpon-cornerstone-real',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      await sleep(1500);
      const genBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('第九世代'));
      if (!genBtn) return { pass: false, stage: 'no-gen9-btn' };
      genBtn.click();
      const cell = await waitFor(() => document.querySelector('.dex-cell[data-id="1017"]'));
      if (!cell.ok) return { pass: false, stage: 'no-ogerpon-cell' };
      document.querySelector('.dex-cell[data-id="1017"]').click();
      const img = await waitFor(() => {
        const el = document.querySelector('.dex-detail-art img');
        return el && el.complete && el.naturalWidth > 0 ? el : null;
      });
      if (!img.ok) return { pass: false, stage: 'no-detail-img' };
      const formBtn = [...document.querySelectorAll('[data-form]')].find((b) => b.textContent.includes('础石面具'));
      if (!formBtn) return { pass: false, stage: 'no-cornerstone-btn' };
      formBtn.click();
      const art = await waitFor(() => {
        const el = document.querySelector('.dex-detail-art img');
        return el && el.complete && el.naturalWidth > 0 && el.getAttribute('src').includes('10275') ? el : null;
      });
      const st = imgState(document.querySelector('.dex-detail-art img'));
      return { art: art.ok, ...st, pass: art.ok && !!st.src && st.src.includes('official-artwork/10275.png') };
    })()`,
    shot: 'e1-ogerpon-cornerstone.png',
  },
  {
    name: 'e2-artwork-404-falls-to-pixel',
    eval: `(async () => {
      ${H}
      const img = document.querySelector('.dex-detail-art img');
      if (!img) return { pass: false, stage: 'no-img' };
      img.src = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/999999.png';
      const pixel = await waitFor(() => {
        const el = document.querySelector('.dex-detail-art img');
        return el && el.complete && el.naturalWidth > 0 && el.getAttribute('src').includes('sprites/pokemon/10275.png') ? el : null;
      });
      const st = imgState(document.querySelector('.dex-detail-art img'));
      return { pixel: pixel.ok, ...st, pass: pixel.ok && !!st.src && st.src.includes('sprites/pokemon/10275.png') };
    })()`,
    shot: 'e2-pixel-fallback.png',
  },
  {
    name: 'e3-pixel-404-shows-placeholder',
    eval: `(async () => {
      ${H}
      const img = document.querySelector('.dex-detail-art img');
      if (!img) return { pass: false, stage: 'no-img' };
      img.src = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/999998.png';
      const holder = await waitFor(() => document.querySelector('.dex-no-art'));
      const brokenImg = document.querySelector('.dex-detail-art img[src*="999998"]');
      return { holder: holder.ok, brokenImgStillThere: !!brokenImg, pass: holder.ok && !brokenImg };
    })()`,
    shot: 'e3-placeholder.png',
  },
  {
    name: 'g1-gen-grid-scroll-restore',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      await sleep(1500);
      const genBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('第一世代'));
      if (!genBtn) return { pass: false, stage: 'no-gen1-btn' };
      genBtn.click();
      const cell = await waitFor(() => document.querySelector('.dex-cell[data-id="100"]'));
      if (!cell.ok) return { pass: false, stage: 'no-cell-100' };
      window.scrollTo(0, 1500);
      await sleep(600);
      const before = window.scrollY;
      document.querySelector('.dex-cell[data-id="100"]').click();
      const detail = await waitFor(() => document.querySelector('.dex-detail-art'));
      if (!detail.ok) return { pass: false, stage: 'no-detail', before };
      const fab = clickFab('返回这一世代');
      if (!fab) return { pass: false, stage: 'no-fab', before };
      await waitFor(() => document.querySelector('.dex-cell[data-id="100"]'));
      await sleep(900);
      const after = window.scrollY;
      return { before, after, diff: Math.abs(after - before), pass: Math.abs(after - before) <= 80 };
    })()`,
    shot: 'g1-restored.png',
  },
  {
    name: 'g2-game-grid-scroll-restore',
    eval: `(async () => {
      ${H}
      const gameTab = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '按游戏浏览' || b.textContent.includes('按游戏'));
      if (!gameTab) return { pass: false, stage: 'no-game-tab' };
      gameTab.click();
      await sleep(1200);
      const gameBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('朱') || b.textContent.includes('紫'));
      if (!gameBtn) return { pass: false, stage: 'no-game-btn' };
      gameBtn.click();
      const cell = await waitFor(() => document.querySelector('.dex-cell[data-id]'));
      if (!cell.ok) return { pass: false, stage: 'no-cell' };
      window.scrollTo(0, 800);
      await sleep(600);
      const before = window.scrollY;
      const cellId = document.querySelectorAll('.dex-cell')[20]?.dataset.id;
      document.querySelectorAll('.dex-cell')[20]?.click();
      const detail = await waitFor(() => document.querySelector('.dex-detail-art'));
      if (!detail.ok) return { pass: false, stage: 'no-detail', before, cellId };
      const fab = clickFab('返回该游戏图鉴');
      if (!fab) return { pass: false, stage: 'no-fab', before, cellId };
      await waitFor(() => document.querySelector('.dex-cell[data-id]'));
      await sleep(900);
      const after = window.scrollY;
      return { before, after, diff: Math.abs(after - before), cellId, pass: Math.abs(after - before) <= 80 };
    })()`,
  },
]
