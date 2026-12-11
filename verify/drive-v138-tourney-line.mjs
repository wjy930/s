// Real-Chromium checks for the v1.3.8 tournament-card player/tournament line.
// Runs via verify/drive.mjs (no build; dev server serves current source):
//   npx vite --port 8931 --host 127.0.0.1 --strictPort
//   VIEWPORT_W=390  node verify/drive.mjs http://127.0.0.1:8931 verify/out-v138-tourney-line/390  verify/drive-v138-tourney-line.mjs
//   VIEWPORT_W=1280 node verify/drive.mjs http://127.0.0.1:8931 verify/out-v138-tourney-line/1280 verify/drive-v138-tourney-line.mjs
//
// Covers: Pikalytics line (new-field priority + old-title fallback),
// poch ladder line (player + tier), poch tournament line (player + tournament
// + placement, player inside parens in the title), no line on main-list cards,
// search hits for "vegas" / player name / tournament name, and no overflow
// of the new line at 390px / 1280px.
//
// New-field path is exercised by inject: it wraps window.fetch and adds
// player/tournament/record to the first Pikalytics team (TKL) and the first
// poch team (glacy) of whichever teams payload the app loads (bundled seed
// or remote), before the app reads it. Everything else uses the real seed.
const BASE = 'http://127.0.0.1:8931';

export const inject = `
(() => {
  const _fetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const res = await _fetch(...args);
    try {
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return res;
      const data = await res.clone().json();
      if (!Array.isArray(data) || !data.length || !Array.isArray(data[0]?.members)) return res;
      const pik = data.find((t) => t.source === 'pikalytics');
      if (pik) { pik.player = 'InjectedPlayer'; pik.tournament = 'Injected Cup'; pik.record = '9-1'; }
      const poch = data.find((t) => t.source === 'poch');
      if (poch) { poch.player = 'InjectedPoch'; poch.tournament = 'Injected Ladder Cup'; poch.record = '第1名'; }
      return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
    } catch (e) { return res; }
  };
})();
`;

const waitForCards = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, t = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = fn(); if (v) return v; await sleep(200); } return fn(); };
  document.querySelectorAll('.modal-close').forEach((b) => b.click());
  await waitFor(() => document.querySelectorAll('.team-card').length > 0);
  await sleep(1000);
`;

const gotoTournament = `
  const btn = document.querySelector('[data-view="tournament"]');
  if (btn) btn.click();
  await sleep(900);
`;

const setSearch = `
  const setSearch = async (q) => {
    const input = document.querySelector('.teams-search');
    if (!input) return false;
    input.value = q;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(1200);
    return true;
  };
`;

const lineTexts = `
  const lineTexts = () => [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
`;

export const steps = [
  {
    name: 'tourney-lines',
    url: `${BASE}/#/teams`,
    waitMs: 8000,
    eval: `(async () => {
      ${waitForCards}
      ${gotoTournament}
      ${lineTexts}
      const cards = [...document.querySelectorAll('.team-card')];
      const lines = lineTexts();
      const withLine = cards.filter((c) => c.querySelector('[data-tourney-line]')).length;
      // overflow: every rendered line + its card must fit the viewport
      let worstLineRight = 0, worstCardRight = 0, clipped = [];
      for (const c of cards.slice(0, 12)) {
        c.scrollIntoView({ block: 'center' });
        await sleep(250);
        const line = c.querySelector('[data-tourney-line]');
        if (line) {
          if (line.scrollWidth > line.clientWidth + 1) clipped.push({ team: c.dataset.teamId, scrollW: line.scrollWidth, clientW: line.clientWidth });
          worstLineRight = Math.max(worstLineRight, line.getBoundingClientRect().right);
        }
        worstCardRight = Math.max(worstCardRight, c.getBoundingClientRect().right);
      }
      const firstLine = document.querySelector('[data-tourney-line]');
      return {
        innerW: window.innerWidth,
        docScrollW: document.documentElement.scrollWidth,
        docScrollWEqualsViewport: document.documentElement.scrollWidth === window.innerWidth,
        cards: cards.length,
        cardsWithLine: withLine,
        allCardsHaveLine: cards.length > 0 && withLine === cards.length,
        lineColor: firstLine ? getComputedStyle(firstLine).color : null,
        lineFontSize: firstLine ? getComputedStyle(firstLine).fontSize : null,
        // new-field priority (inject): first Pikalytics + first poch team
        injectedPikPresent: lines.includes('InjectedPlayer · Injected Cup · 9-1'),
        injectedPochPresent: lines.includes('InjectedPoch · Injected Ladder Cup · 第1名'),
        // old-title fallback: Pikalytics 2nd team (MagoVGC, TKL itself is injected)
        pikFallbackPresent: lines.includes('MagoVGC · HeroicTitan’s VGC Battle Arena · 7-3'),
        // old-title fallback: some poch ladder line "player · Master Ball单打/双打"
        pochLadderFallbackPresent: lines.some((t) => / · Master Ball(单打|双打)$/.test(t)),
        sampleLines: lines.slice(0, 4),
        worstLineRight: +worstLineRight.toFixed(1),
        worstCardRight: +worstCardRight.toFixed(1),
        linePastViewport: +(worstLineRight - window.innerWidth).toFixed(1),
        cardPastViewport: +(worstCardRight - window.innerWidth).toFixed(1),
        clippedLines: clipped,
      };
    })()`,
    shot: '01-tourney-lines.png',
  },
  {
    name: 'search-vegas-relaxed',
    eval: `(async () => {
      ${waitForCards}
      ${setSearch}
      // v1.3.8：有搜索词时规则筛选放宽到全部规则——默认“最新规则 M-D”下
      // 搜 "vegas" 也要找到 8 支 M-C 的 Pre-Vegas 队，不用手动切“全部规则”。
      const regLatest = document.querySelector('[data-regulation="latest"]');
      if (regLatest) regLatest.click();
      await sleep(900);
      await setSearch('vegas');
      const cards = [...document.querySelectorAll('.team-card')];
      const lines = [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
      const found = {
        cards: cards.length,
        hit8: cards.length === 8,
        allLinesMentionVegas: lines.length > 0 && lines.every((t) => t.toLowerCase().includes('vegas')),
        spudspudLinePresent: lines.includes('spudspud · Pre-Vegas Reg MC #2 · 第1名'),
        sampleLines: lines.slice(0, 3),
      };
      // 清空搜索即恢复 M-D：Pre-Vegas 行消失。
      await setSearch('');
      const linesAfterClear = [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
      return {
        ...found,
        clearedCards: document.querySelectorAll('.team-card').length,
        noVegasAfterClear: !linesAfterClear.some((t) => t.toLowerCase().includes('vegas')),
      };
    })()`,
  },
  {
    name: 'search-vegas',
    eval: `(async () => {
      ${waitForCards}
      ${setSearch}
      // Pre-Vegas 的 8 支全是 M-C：默认只看最新规则 M-D 时搜不到是规则筛选
      // 的本意（v1.3.5），不是搜索问题；先切"全部规则"再搜，验的是搜索本身。
      const regAll = document.querySelector('[data-regulation="all"]');
      if (regAll) regAll.click();
      await sleep(900);
      await setSearch('vegas');
      const cards = [...document.querySelectorAll('.team-card')];
      const lines = [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
      return {
        cards: cards.length,
        hit: cards.length > 0,
        allLinesMentionVegas: lines.length > 0 && lines.every((t) => t.toLowerCase().includes('vegas')),
        spudspudLinePresent: lines.includes('spudspud · Pre-Vegas Reg MC #2 · 第1名'),
        sampleLines: lines.slice(0, 3),
      };
    })()`,
  },
  {
    name: 'search-player',
    eval: `(async () => {
      ${waitForCards}
      ${setSearch}
      await setSearch('MagoVGC');
      const cards = [...document.querySelectorAll('.team-card')];
      const lines = [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
      return {
        cards: cards.length,
        hit: cards.length > 0,
        lineIsMago: lines.includes('MagoVGC · HeroicTitan’s VGC Battle Arena · 7-3'),
        sampleLines: lines.slice(0, 3),
      };
    })()`,
  },
  {
    name: 'search-tournament',
    eval: `(async () => {
      ${waitForCards}
      ${setSearch}
      await setSearch('HeroicTitan');
      const cards = [...document.querySelectorAll('.team-card')];
      const lines = [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
      // 8 支里有注入的 TKL：它靠标题含 HeroicTitan 命中，但行显示的是注入
      // 的新字段（Injected Cup），所以行里含 HeroicTitan 的是其余 7 支。
      return {
        cards: cards.length,
        hit: cards.length > 0,
        heroicLines: lines.filter((t) => t.includes('HeroicTitan')).length,
        injectedLineStillThere: lines.includes('InjectedPlayer · Injected Cup · 9-1'),
        sampleLines: lines.slice(0, 3),
      };
    })()`,
  },
  {
    name: 'search-poch-tourney-player',
    eval: `(async () => {
      ${waitForCards}
      ${setSearch}
      // poch 赛事队标题是"赛事名 · 第N名（选手）"：搜括号里的选手名，
      // 行应显示"选手 · 赛事 · 第N名"，而不是把赛事名当成选手。
      // 搜 "Tato ." 而不是 "Tato"："Tato" 是 Staraptor 的子序列，
      // 按宝可梦名子序列规则会命中 90 多支带 Staraptor 的队。
      await setSearch('Tato .');
      const cards = [...document.querySelectorAll('.team-card')];
      const lines = [...document.querySelectorAll('[data-tourney-line]')].map((el) => el.textContent.trim());
      return {
        cards: cards.length,
        hit: cards.length > 0,
        tatoLinePresent: lines.includes('Tato . · [Shiny Rillaboom to 1st] The Grim Challenge #15 · 第1名'),
        sampleLines: lines.slice(0, 3),
      };
    })()`,
  },
  {
    name: 'main-list-no-line',
    eval: `(async () => {
      ${waitForCards}
      ${setSearch}
      await setSearch('');
      const btn = document.querySelector('[data-view="teams"]');
      if (btn) btn.click();
      await sleep(900);
      const cards = [...document.querySelectorAll('.team-card')];
      return {
        cards: cards.length,
        tourneyLines: document.querySelectorAll('[data-tourney-line]').length,
        noLineOnMainList: document.querySelectorAll('[data-tourney-line]').length === 0,
      };
    })()`,
    shot: '02-main-list.png',
  },
];
