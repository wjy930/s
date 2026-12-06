/**
 * v1.2.0 导航探针（开发工具）：队伍页返回定位 + 连续点返回的卡顿。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v120nav verify/scenario-v120-nav.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 *
 * 覆盖：队伍列表滚到 #8 卡片（雷吉洛奇）→ 点成员进图鉴详情 → 点「← 返回队伍」
 * → 量返回前后 scrollY 与视口内卡片；再连续 3 次往返，量 longtask。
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
const longtasks = () => (window.__lt || []).map((e) => Math.round(e.duration));
const cardAtY = (y) => {
  const el = document.elementFromPoint(195, y);
  const card = el?.closest?.('[data-team-id]');
  return card ? card.dataset.teamId : null;
};
const installLT = () => {
  window.__lt = [];
  try {
    const po = new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__lt.push(e); });
    po.observe({ entryTypes: ['longtask'] });
    window.__ltPo = po;
  } catch (e) { /* headless 可能不支持 */ }
  return true;
};
`

export const steps = [
  {
    name: 'n0-setup',
    url: 'http://localhost:8001/#/teams',
    waitMs: 10000,
    eval: `(async () => {
      window.confirm = () => true;
      ${H}
      installLT();
      document.querySelector('.changelog-ok')?.click();
      const ok = await waitFor(() => document.querySelector('.team-card'));
      return { listReady: ok.ok, cards: document.querySelectorAll('.team-card').length };
    })()`,
  },
  {
    name: 'n1-jump-to-card8',
    eval: `(async () => {
      ${H}
      // 用户实拍是 #8 卡片里的雷吉洛奇：直接取第 8 张卡片的队员 chip
      const cards = [...document.querySelectorAll('.team-card')];
      if (cards.length < 8) return { pass: false, stage: 'fewer-than-8-cards', count: cards.length };
      const card = cards[7];
      const chip = card.querySelector('.member-chip');
      if (!chip) return { pass: false, stage: 'no-chip-card8' };
      const teamId = card.dataset.teamId ?? null;
      const memberLabel = chip.getAttribute('aria-label') ?? '';
      // 滚到该卡片顶部贴近视口上沿（模拟用户真实停留位置）
      window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 120);
      await sleep(1000);
      const y1 = window.scrollY;
      return {
        pass: true, teamId, memberLabel, yBeforeJump: Math.round(y1),
        scrollH: document.documentElement.scrollHeight,
        cardTop: Math.round(card.getBoundingClientRect().top),
        cardAtViewportTop: cardAtY(140),
      };
    })()`,
    shot: 'n1-before-jump.png',
  },
  {
    name: 'n2-detail-and-back',
    eval: `(async () => {
      ${H}
      window.__lt.length = 0;
      const yBefore = window.scrollY;
      const card = [...document.querySelectorAll('.team-card')][7];
      if (!card) return { pass: false, stage: 'no-card8' };
      const chip = card.querySelector('.member-chip');
      if (!chip) return { pass: false, stage: 'chip-gone' };
      const teamId = card.dataset.teamId ?? null;
      chip.click();
      const detail = await waitFor(() => {
        const fab = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回队伍'));
        return fab ? true : null;
      });
      if (!detail.ok) return { pass: false, stage: 'no-detail-fab', ms: detail.ms };
      const fab = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回队伍'));
      const t0 = performance.now();
      fab.click();
      const back = await waitFor(() => document.querySelector('.team-card'));
      if (!back.ok) return { pass: false, stage: 'no-list-after-back' };
      await sleep(1500);
      const yAfter = window.scrollY;
      return {
        pass: true, teamId, yBefore: Math.round(yBefore), yAfter: Math.round(yAfter),
        delta: Math.round(yAfter - yBefore), backMs: Math.round(performance.now() - t0),
        cardAtViewportTop: cardAtY(140), cardAtCenter: cardAtY(400),
        scrollH: document.documentElement.scrollHeight,
        longtasks: longtasks(),
      };
    })()`,
    shot: 'n2-after-back.png',
  },
  {
    name: 'n3-rapid-roundtrips',
    eval: `(async () => {
      ${H}
      window.__lt.length = 0;
      const times = [];
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        // 列表里找第一张卡片的第一个队员，点进详情
        const chip = document.querySelector('.team-card .member-chip');
        if (!chip) return { pass: false, stage: 'no-chip-round-' + i };
        chip.click();
        const detail = await waitFor(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回队伍')));
        if (!detail.ok) return { pass: false, stage: 'no-detail-round-' + i };
        const fab = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回队伍'));
        fab.click();
        const back = await waitFor(() => document.querySelector('.team-card'));
        if (!back.ok) return { pass: false, stage: 'no-list-round-' + i };
        await sleep(400);
        times.push(Math.round(performance.now() - t0));
      }
      const lt = longtasks();
      return {
        pass: true, roundTripMs: times,
        longtaskCount: lt.length, longtaskTotalMs: lt.reduce((a, b) => a + b, 0),
        longtaskMaxMs: lt.length ? Math.max(...lt) : 0, longtasks: lt.slice(0, 20),
        finalScrollY: Math.round(window.scrollY),
      };
    })()`,
  },
]
