/**
 * v1.2.1 回归（开发工具）：空槽位灰白球 + 弹层检索默认在最上面。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v121 verify/scenario-v121.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 覆盖：我的配队 16 空行 × 6 灰白球（已加载、无白框、无红白球）；
 * 计算器全部格子 + 弹层面板（联防/伤害/队伍编辑）与单个选择器（能力值）：
 * 点格子打开弹层，检索输入框在吸顶标题区内、弹层顶部、滚动后仍可见、
 * 模拟 iOS 聚焦滚动（scrollTop=60）后仍可见；球图鉴精灵球仍是红白（/balls/poke-ball.png）。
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
const myTeams = () => { try { return JSON.parse(localStorage.getItem('pca:myTeams') || '[]') } catch { return [] } };
const imgState = (img) => {
  if (!img) return null;
  const src = img.currentSrc || img.getAttribute('src') || '';
  return {
    srcTail: src.split('/').slice(-1)[0] || src.slice(0, 60),
    complete: img.complete, naturalWidth: img.naturalWidth,
    display: getComputedStyle(img).display,
  };
};
const bgChain = (el, depth = 4) => {
  const out = [];
  let n = el;
  for (let i = 0; i < depth && n; i++) {
    out.push({ cls: (n.className.baseVal ?? n.className ?? '').toString().split(' ').slice(0, 2).join('.'), bg: getComputedStyle(n).backgroundColor });
    n = n.parentElement;
  }
  return out;
};
const openCalcPanel = async (panel) => {
  await goTab('calculator');
  click('.calc-subnav button[data-panel="' + panel + '"]');
  await sleep(800);
};
const openTeamPanel = async () => {
  await openCalcPanel('team');
  return waitFor(() => document.querySelector('#mySearch'));
};
// 弹层检索位置断言：输入框在吸顶标题区内、可见、滚动后仍可见。
const sheetSearchCheck = async (label) => {
  const sheet = document.querySelector('.calc-sheet');
  const input = document.querySelector('.calc-sheet .calc-poke-search');
  if (!sheet || !input) return { ok: false, stage: label + ':no-sheet-or-input' };
  const inHead = !!input.closest('.calc-sheet-head');
  const headRow = document.querySelector('.calc-sheet-head-row');
  const r0 = input.getBoundingClientRect();
  const visible0 = r0.top >= 0 && r0.bottom <= innerHeight && r0.width > 0;
  const belowTitle = headRow ? r0.top >= headRow.getBoundingClientRect().bottom - 1 : null;
  // 模拟 iOS 聚焦/键盘把弹层顶起约一格输入框高度：旧布局下输入框会藏到吸顶标题行下面
  sheet.scrollTop = 60;
  await sleep(300);
  const r1 = input.getBoundingClientRect();
  const visibleAfterNudge = r1.top >= 0 && r1.bottom <= innerHeight;
  // 滚到底：检索必须仍在视野内（吸顶）
  sheet.scrollTop = sheet.scrollHeight;
  await sleep(300);
  const r2 = input.getBoundingClientRect();
  const visibleAfterScroll = r2.top >= 0 && r2.bottom <= innerHeight && Math.abs(r2.top - r0.top) < 2;
  // 复位，供后续输入
  sheet.scrollTop = 0;
  await sleep(200);
  return {
    ok: inHead && visible0 && belowTitle !== false && visibleAfterNudge && visibleAfterScroll,
    inHead, visible0, belowTitle, visibleAfterNudge, visibleAfterScroll,
    rect0: { top: Math.round(r0.top), bottom: Math.round(r0.bottom) },
    rectNudge: { top: Math.round(r1.top), bottom: Math.round(r1.bottom) },
    rectScroll: { top: Math.round(r2.top), bottom: Math.round(r2.bottom) },
    vh: innerHeight,
  };
};
// 点开格子 → 断言检索在顶部 → 搜名字 → 点第一条联想 → 点完成。
const pickViaSheet = async (cellListSel, idx, name) => {
  const cell = document.querySelectorAll(cellListSel)[idx];
  if (!cell) return { ok: false, stage: 'no-cell' };
  cell.click();
  await sleep(700);
  const chk = await sheetSearchCheck('pick-' + name);
  if (!chk.ok) return { ok: false, stage: 'search-not-on-top', chk };
  const input = document.querySelector('.calc-sheet .calc-poke-search');
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const sug = await waitFor(() => document.querySelector('.calc-sheet .calc-suggest button'));
  if (!sug.ok) return { ok: false, stage: 'no-suggest', chk };
  document.querySelector('.calc-sheet .calc-suggest button').click();
  await sleep(600);
  click('.calc-sheet .calc-sheet-done');
  await sleep(500);
  return { ok: true, chk };
};
`

export const steps = [
  {
    name: 'v0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.confirm = () => true;
      localStorage.removeItem('pca:myTeams');
      localStorage.removeItem('pca:userTeams');
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { ok: true };
    })()`,
  },
  {
    name: 'v1-grey-empty-team',
    eval: `(async () => {
      ${H}
      const opened = await openTeamPanel();
      if (!opened.ok) return { pass: false, stage: 'no-team-panel' };
      const empties = [...document.querySelectorAll('.myteam-empty-row')];
      const balls = empties.map((row) => {
        const imgs = [...row.querySelectorAll('img')];
        return {
          n: imgs.length,
          srcs: [...new Set(imgs.map((i) => (i.getAttribute('src') || '').split('/').slice(-1)[0]))],
          loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
        };
      });
      const firstImg = document.querySelector('.myteam-empty-row img');
      return {
        pass: empties.length === 16 && balls.every((b) => b.n === 6 && b.srcs.length === 1 && b.srcs[0] === 'poke-ball-grey.png' && b.loaded === 6),
        emptyRows: empties.length,
        balls: balls.slice(0, 2),
        whiteBox: firstImg ? bgChain(firstImg, 5) : null,
      };
    })()`,
    shot: 'v1-grey-empty.png',
  },
  {
    name: 'v2-sheet-search-coverage',
    eval: `(async () => {
      ${H}
      await openCalcPanel('coverage');
      const r1 = await pickViaSheet('#covSlots .calc-cell', 0, '炽焰咆哮虎');
      if (!r1.ok) return { pass: false, stage: 'pick1', ...r1 };
      await sleep(1200);
      // 已填格子再打开：表单很长，弹层可滚，检索仍要在顶部
      const cell = document.querySelectorAll('#covSlots .calc-cell')[0];
      cell.click();
      await sleep(700);
      const chk2 = await sheetSearchCheck('coverage-filled');
      click('.calc-sheet .calc-sheet-done');
      await sleep(400);
      const img = document.querySelector('#covSlots .calc-cell img');
      return {
        pass: chk2.ok && img && !(img.getAttribute('src') || '').includes('poke-ball'),
        pickChk: r1.chk, filledChk: chk2,
        cellImg: img ? imgState(img) : null,
      };
    })()`,
    shot: 'v2-coverage-sheet.png',
  },
  {
    name: 'v3-sheet-search-damage',
    eval: `(async () => {
      ${H}
      await openCalcPanel('damage');
      const r = await pickViaSheet('#dmgSides .calc-cell', 0, '轰擂金刚猩');
      if (!r.ok) return { pass: false, stage: 'pick-atk', ...r };
      await sleep(800);
      const img = document.querySelector('#dmgSides .calc-cell img');
      return {
        pass: !!img && !(img.getAttribute('src') || '').includes('poke-ball'),
        chk: r.chk, cellImg: img ? imgState(img) : null,
      };
    })()`,
    shot: 'v3-damage-sheet.png',
  },
  {
    name: 'v4-sheet-search-single-stats',
    eval: `(async () => {
      ${H}
      await openCalcPanel('stats');
      const r = await pickViaSheet('#statsPicker .calc-cell', 0, '仙子伊布');
      if (!r.ok) return { pass: false, stage: 'pick-stats', ...r };
      await sleep(800);
      const img = document.querySelector('#statsPicker .calc-cell img');
      return {
        pass: !!img && !(img.getAttribute('src') || '').includes('poke-ball'),
        chk: r.chk, cellImg: img ? imgState(img) : null,
      };
    })()`,
    shot: 'v4-stats-sheet.png',
  },
  {
    name: 'v4b-sheet-search-speed',
    eval: `(async () => {
      ${H}
      await openCalcPanel('speed');
      const r = await pickViaSheet('#speedPicker .calc-cell', 0, '快龙');
      if (!r.ok) return { pass: false, stage: 'pick-speed', ...r };
      await sleep(800);
      const img = document.querySelector('#speedPicker .calc-cell img');
      return {
        pass: !!img && !(img.getAttribute('src') || '').includes('poke-ball'),
        chk: r.chk, cellImg: img ? imgState(img) : null,
      };
    })()`,
    shot: 'v4b-speed-sheet.png',
  },
  {
    name: 'v4c-sheet-search-compare',
    eval: `(async () => {
      ${H}
      await openCalcPanel('compare');
      const r = await pickViaSheet('#cmpA .calc-cell', 0, '耿鬼');
      if (!r.ok) return { pass: false, stage: 'pick-compare', ...r };
      await sleep(800);
      const img = document.querySelector('#cmpA .calc-cell img');
      return {
        pass: !!img && !(img.getAttribute('src') || '').includes('poke-ball'),
        chk: r.chk, cellImg: img ? imgState(img) : null,
      };
    })()`,
    shot: 'v4c-compare-sheet.png',
  },
  {
    name: 'v5-sheet-search-team-editor',
    eval: `(async () => {
      ${H}
      await openTeamPanel();
      const row = document.querySelector('.myteam-empty-row');
      if (!row) return { pass: false, stage: 'no-empty-row' };
      row.click();
      const ed = await waitFor(() => document.querySelector('#myTeamSlots'));
      if (!ed.ok) return { pass: false, stage: 'no-editor' };
      await sleep(800);
      const r = await pickViaSheet('#myTeamSlots .calc-cell', 0, '班基拉斯');
      if (!r.ok) return { pass: false, stage: 'pick-editor', ...r };
      await sleep(800);
      const img = document.querySelector('#myTeamSlots .calc-cell img');
      const slots = document.querySelectorAll('#myTeamSlots .calc-cell').length;
      return {
        pass: slots === 6 && !!img && !(img.getAttribute('src') || '').includes('poke-ball'),
        chk: r.chk, slots, cellImg: img ? imgState(img) : null,
      };
    })()`,
    shot: 'v5-editor-sheet.png',
  },
  {
    name: 'v6-ball-dex-redwhite',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      const btns = [...document.querySelectorAll('[data-dex-mode]')];
      const ballBtn = btns.find((b) => b.textContent.trim().includes('精灵球'));
      if (!ballBtn) return { pass: false, stage: 'no-ball-tab' };
      ballBtn.click();
      const ok = await waitFor(() => document.querySelector('img[src*="/balls/"]'));
      if (!ok.ok) return { pass: false, stage: 'no-ball-img' };
      await sleep(800);
      const imgs = [...document.querySelectorAll('img[src*="/balls/"]')];
      const srcs = imgs.map((i) => (i.getAttribute('src') || '').split('/').slice(-1)[0]);
      const pokeBall = imgs.find((i) => (i.getAttribute('src') || '').endsWith('/balls/poke-ball.png'));
      return {
        pass: imgs.length >= 30 && !!pokeBall && !srcs.includes('poke-ball-grey.png'),
        count: imgs.length,
        pokeBallSrc: pokeBall ? pokeBall.getAttribute('src') : null,
        first8: srcs.slice(0, 8),
      };
    })()`,
    shot: 'v6-ball-dex.png',
  },
  {
    name: 'v7-teams-smoke',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.team-card'));
      if (!ok.ok) return { pass: false, stage: 'no-team-card' };
      const h3 = document.querySelector('.team-card h3');
      const chips = [...document.querySelectorAll('.team-card .member-chip')].slice(0, 6);
      const nameEls = [...document.querySelectorAll('.team-card .member-name')].slice(0, 6);
      const formEls = document.querySelectorAll('.team-card .member-form').length;
      const nameStyles = nameEls.map((n) => ({ size: getComputedStyle(n).fontSize, ws: getComputedStyle(n).whiteSpace }));
      const rects = nameEls.map((n) => n.getBoundingClientRect());
      const noOverlap = rects.every((r, i) => i === 0 || r.left >= rects[i - 1].right - 0.5);
      return {
        pass: getComputedStyle(h3).fontSize === '14px' && getComputedStyle(h3).fontWeight === '600' && formEls === 0 && chips.every((c) => c.querySelector('img') && c.querySelector('.member-name') && (c.textContent || '').trim() !== '') && nameStyles.every((s) => s.size === '9px' && s.ws === 'nowrap') && noOverlap,
        h3Size: getComputedStyle(h3).fontSize,
        formEls, noOverlap, nameStyles,
        chips: chips.map((c) => ({ hasImg: !!c.querySelector('img'), text: (c.textContent || '').trim() })),
      };
    })()`,
    shot: 'v7-teams.png',
  },
]
