/**
 * v1.2.0 白框定位探针（开发工具）：图背后白色方块的容器是哪一层。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v120wb verify/scenario-v120-whitebox.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 *
 * 覆盖：计算器盲点面板选炽焰咆哮虎后，格子图 / 格子按钮 / 灰条 / 卡片的
 * 计算背景色；队伍配置页首张卡片、图鉴网格首屏、使用率首行、球图鉴首屏
 * 同样逐层取背景色。白框的容器 = 最靠近图的那层非透明背景。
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
const bgChain = (el, depth = 5) => {
  const out = [];
  let n = el;
  for (let i = 0; i < depth && n; i++) {
    const cs = getComputedStyle(n);
    out.push({ tag: n.tagName.toLowerCase(), cls: (n.className.baseVal ?? n.className ?? '').toString().split(' ').slice(0, 3).join('.'), bg: cs.backgroundColor, bgImg: cs.backgroundImage === 'none' ? '' : 'yes' });
    n = n.parentElement;
  }
  return out;
};
const imgInfo = (img) => {
  if (!img) return null;
  const r = img.getBoundingClientRect();
  return {
    srcTail: (img.currentSrc || img.getAttribute('src') || '').split('/').slice(-1)[0],
    complete: img.complete, natural: [img.naturalWidth, img.naturalHeight],
    rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
    chain: bgChain(img, 5),
  };
};
`

export const steps = [
  {
    name: 'w0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.confirm = () => true;
      localStorage.removeItem('pca:myTeams');
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { ok: true };
    })()`,
  },
  {
    name: 'w1-calc-incineroar',
    eval: `(async () => {
      ${H}
      await goTab('calculator');
      // 切到盲点面板
      click('.calc-subnav button[data-panel="coverage"]');
      await sleep(800);
      // 点第一个格子开弹层
      const cell = document.querySelector('#covSlots .calc-cell');
      if (!cell) return { pass: false, stage: 'no-cov-cell' };
      cell.click();
      await sleep(800);
      const input = document.querySelector('.calc-sheet .calc-poke-search');
      if (!input) return { pass: false, stage: 'no-sheet-input' };
      input.value = '炽焰咆哮虎';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const sug = await waitFor(() => {
        const b = document.querySelector('.calc-sheet .calc-suggest button');
        return b ? b.textContent : null;
      });
      if (!sug.ok) return { pass: false, stage: 'no-suggest', value: sug };
      document.querySelector('.calc-sheet .calc-suggest button').click();
      const loaded = await waitFor(() => {
        const img = document.querySelector('#covSlots .calc-cell img');
        return img && img.complete && img.naturalWidth > 0 ? img.getAttribute('src') : null;
      });
      if (!loaded.ok) return { pass: false, stage: 'cell-img-not-loaded' };
      // 关弹层
      click('.calc-sheet .calc-sheet-done');
      await sleep(600);
      const img = document.querySelector('#covSlots .calc-cell img');
      const bar = document.querySelector('#covSlots');
      const card = bar?.closest('.calc-panel');
      return {
        pass: true,
        cellImg: imgInfo(img),
        barBg: bar ? getComputedStyle(bar).backgroundColor : null,
        barClass: bar?.className ?? null,
        cardBg: card ? getComputedStyle(card).backgroundColor : null,
      };
    })()`,
    shot: 'w1-cov-incineroar.png',
  },
  {
    name: 'w2-teams-first-card',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.team-card .team-members img'));
      if (!ok.ok) return { pass: false, stage: 'no-team-card-img' };
      const img = document.querySelector('.team-card .team-members img');
      return { pass: true, firstCardImg: imgInfo(img) };
    })()`,
    shot: 'w2-teams-first.png',
  },
  {
    name: 'w3-dex-grid',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      const ok = await waitFor(() => document.querySelector('.dex-grid img, .dex-grid-item img'));
      if (!ok.ok) return { pass: false, stage: 'no-dex-grid-img' };
      const img = document.querySelector('.dex-grid img, .dex-grid-item img');
      return { pass: true, dexGridImg: imgInfo(img) };
    })()`,
    shot: 'w3-dex-grid.png',
  },
  {
    name: 'w4-usage-first-row',
    eval: `(async () => {
      ${H}
      await goTab('usage');
      const ok = await waitFor(() => document.querySelector('.usage-row img, .usage-list img'));
      if (!ok.ok) return { pass: false, stage: 'no-usage-img' };
      const img = document.querySelector('.usage-row img, .usage-list img');
      return { pass: true, usageImg: imgInfo(img) };
    })()`,
    shot: 'w4-usage-first.png',
  },
  {
    name: 'w5-ball-dex',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      // 球图鉴在图鉴页的子切换里：找“精灵球”入口
      const btns = [...document.querySelectorAll('button')];
      const ballBtn = btns.find((b) => b.textContent.trim().includes('精灵球'));
      if (!ballBtn) return { pass: false, stage: 'no-ball-tab-btn' };
      ballBtn.click();
      const ok = await waitFor(() => document.querySelector('img[src*="/balls/"]'));
      if (!ok.ok) return { pass: false, stage: 'no-ball-img' };
      const img = document.querySelector('img[src*="/balls/"]');
      return { pass: true, ballImg: imgInfo(img) };
    })()`,
    shot: 'w5-ball-dex.png',
  },
]
