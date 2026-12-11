// jsdom verification for v1.3.4 (dev tool, not shipped with the app).
// Checks the v1.3.2 tournament entry + teams-tab logic/performance work
// (kept as regression), plus v1.3.3: team-sprite seed coverage + runtime
// fallback wiring, dex-jump return state, sprite prefetch mechanics,
// dex-prefetch bundled seed queue, usage-img fallback:
//  - view switch [队伍 | 赛事] at the top, teams view by default;
//  - teams view contains zero tournament-source teams (poch / pikalytics),
//    no "天梯·赛事" source chip in the main list;
//  - tournament view contains only tournament-source teams, with
//    全部 / 赛事 / 天梯 sub-filter counts and rank-block behaviour;
//  - counts are view + format scoped (search/source filters do not move them);
//  - empty states name the layer that is empty;
//  - source / tourney chips toggle off when clicked again;
//  - premium + daily picks exclude tournament-source teams (daily = 20);
//  - favorites still work; filter/search/sort only re-render the list
//    (toolbar + search input nodes survive a filter click);
//  - performance timings for filter / search / show-more / view switch;
//  - versions: APP_VERSION 1.3.9, CACHE_VERSION v1.3.9, versionCode 45,
//    versionName 1.3.9, changelog has a 1.3.4 entry (history) and a 1.3.9 entry.
//    2026-12-11 v1.3.9 正式版: 版本钉子从 1.3.9-beta.3 升到 1.3.9（发版时 APP_VERSION /
//    CACHE_VERSION / versionCode / versionName / 公告首条同步升版）；
//    1.3.4 旧条目仍在 changelog 里，历史断言（435/436/803 行）保留。
// Real seed data (1083 teams, incl. 188 pikalytics) is used. MOCK_PIKA=1 injects
// 3 mock pikalytics teams (cloned from poch teams, source rewritten,
// rental code removed) to verify the tournament-source handling; that run
// is labelled MOCK and is not the final verification — re-run without the
// flag once the real pikalytics seed lands.
// Harness adapted from verify/scenario-v131.mjs: esbuild IIFE bundle,
// jsdom against a local static server serving dist/ + seed JSONs.
// Usage: node verify/scenario-v133.mjs
//        MOCK_PIKA=1 node verify/scenario-v133.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
import { readFileSync } from 'node:fs';

const MOCK_PIKA = process.env.MOCK_PIKA === '1';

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
  outfile: '/tmp/jsdom-verify/app-v134.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
console.log('bundled ok');

// --- expected numbers from the real local seed (ground truth, not hardcoded) ---
const seed = JSON.parse(readFileSync(`${ROOT}/src/data/seed/teams.json`, 'utf8'));
const seedTeams = Array.isArray(seed) ? seed : seed.teams;
const isTourneySeed = (t) => t.source === 'poch' || t.source === 'pikalytics';
const TEAMS_TOTAL = seedTeams.filter((t) => !isTourneySeed(t)).length;
const TOURNEY_TOTAL = seedTeams.filter(isTourneySeed).length;
const TOURNEY_RANK = seedTeams.filter((t) => isTourneySeed(t) && t.rank != null).length;
const TOURNEY_LADDER = TOURNEY_TOTAL - TOURNEY_RANK;
const TEAMS_DOUBLE = seedTeams.filter((t) => !isTourneySeed(t) && t.format === 'double').length;
const TEAMS_SINGLE = TEAMS_TOTAL - TEAMS_DOUBLE;
// v1.3.5: 默认只看最新规则 M-D；以下为默认视图的口径（计数与列表一致）。
const TEAMS_MD = seedTeams.filter((t) => !isTourneySeed(t) && t.regulation === 'M-D').length;
const TEAMS_MD_DOUBLE = seedTeams.filter((t) => !isTourneySeed(t) && t.regulation === 'M-D' && t.format === 'double').length;
const TEAMS_MD_SINGLE = TEAMS_MD - TEAMS_MD_DOUBLE;
const TOURNEY_MD = seedTeams.filter((t) => isTourneySeed(t) && t.regulation === 'M-D').length;
const TOURNEY_MD_RANK = seedTeams.filter((t) => isTourneySeed(t) && t.regulation === 'M-D' && t.rank != null).length;
const MAX_RATING = Math.max(0, ...seedTeams.filter((t) => isTourneySeed(t)).map((t) => t.rating ?? 0));
const mockPika = [];
if (MOCK_PIKA) {
  const poch = seedTeams.filter((t) => t.source === 'poch').slice(0, 3);
  poch.forEach((t, i) => {
    const c = JSON.parse(JSON.stringify(t));
    c.id = `mock-pika-${i + 1}`;
    c.source = 'pikalytics';
    delete c.rentalCode;
    mockPika.push(c);
  });
}
/** The app sees seed + injected mocks; expectations must use the same set. */
const allSeedTeams = [...seedTeams, ...mockPika];
const EXP_TOURNEY_TOTAL = TOURNEY_TOTAL + mockPika.length;
const MOCK_MD = mockPika.filter((t) => t.regulation === 'M-D').length;
const MOCK_MD_RANK = mockPika.filter((t) => t.regulation === 'M-D' && t.rank != null).length;
const EXP_TOURNEY_MD = TOURNEY_MD + MOCK_MD;
const EXP_TOURNEY_MD_RANK = TOURNEY_MD_RANK + MOCK_MD_RANK;
console.log(
  `seed: total ${seedTeams.length}, teams view ${TEAMS_TOTAL} (double ${TEAMS_DOUBLE} / single ${TEAMS_SINGLE}), ` +
    `tournament ${TOURNEY_TOTAL} (rank ${TOURNEY_RANK} / ladder ${TOURNEY_LADDER}), max rating ${MAX_RATING}` +
    (MOCK_PIKA ? `, +${mockPika.length} mock pikalytics -> tournament ${EXP_TOURNEY_TOTAL}` : ''),
);

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file;
    if (url === '/seed/teams.json' && MOCK_PIKA) {
      // 真实 teams.json 是裸数组，别包成 { teams: [...] }。
      const body = JSON.stringify([...seedTeams, ...mockPika]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
      return;
    }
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
await new Promise((r) => server.listen(4201, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4201/#/teams',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
/** v1.3.4：按 URL 类别计数的 fetch 包装（预取暂停 / 种子化断言用）。 */
const fetchCounts = new Map();
const countFetch = (url) => {
  let key = url;
  if (url.includes('pokeapi.co')) key = 'pokeapi:' + url.split('pokeapi.co')[1].slice(0, 60);
  else if (url.includes('cdn.jsdelivr.net')) key = 'jsdelivr';
  else if (url.includes('cdn.pikalytics.com')) key = 'pikalytics';
  else if (url.includes('/seed/')) key = 'seed:' + url.split('/seed/')[1].split('?')[0];
  else key = 'other';
  fetchCounts.set(key, (fetchCounts.get(key) ?? 0) + 1);
};
const fetchCount = (pred) => {
  let n = 0;
  for (const [k, v] of fetchCounts) if (pred(k)) n += v;
  return n;
};
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4201${input}` : input;
  countFetch(String(u));
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v134.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 15000, stepMs = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const cards = () => qa('.team-card');
const cardSources = () =>
  cards().map((c) => {
    const badge = c.querySelector('.source-badge');
    if (!badge) return '?';
    const cls = [...badge.classList].find((x) => x.startsWith('source-') && x !== 'source-badge');
    return cls ? cls.slice('source-'.length) : '?';
  });
const cardIds = () => cards().map((c) => c.dataset.teamId);
const seedById = new Map(seedTeams.map((t) => [t.id, t]));
/** Harness-side mirror of teamMatches (src/tabs/teams.ts), minus pinyin
 * (pinyin only matters for pinyin queries; Grim/Tato/轰擂金刚猩 are not). */
const isSubseq = (q, s) => {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
};
const seedMatches = (team, query) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (
    team.members.some(
      (m) =>
        isSubseq(q, (m.speciesEn ?? '').toLowerCase()) ||
        isSubseq(q, (m.speciesZh ?? '').toLowerCase()),
    )
  )
    return true;
  const hay = [
    team.title,
    ...team.members.flatMap((m) => [
      m.itemZh ?? '',
      m.itemEn ?? '',
      m.abilityZh ?? '',
      m.abilityEn ?? '',
      m.natureZh ?? '',
      m.natureEn ?? '',
      ...(m.movesZh ?? []),
      ...(m.movesEn ?? []),
    ]),
  ];
  return hay.some((h) => h.toLowerCase().includes(q));
};
const chipCount = (key) => q(`[data-count="${key}"]`)?.textContent?.trim();
const timings = {};
const timedSync = async (name, fn) => {
  const t0 = window.performance.now();
  fn();
  timings[name] = Math.round((window.performance.now() - t0) * 10) / 10;
};
const setSearch = async (text) => {
  const input = q('.teams-search');
  input.value = text;
  const t0 = window.performance.now();
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await waitFor(() => true, 400, 50);
  await sleep(350); // debounce 150ms + render
  timings.search = Math.round((window.performance.now() - t0) * 10) / 10;
};
/** Page through "显示更多" until exhausted; returns total rendered cards. */
const pageThroughAll = async () => {
  for (let i = 0; i < 60; i++) {
    const more = q('[data-show-more]');
    if (!more) break;
    click(more);
    await sleep(30);
  }
  return cards().length;
};

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="teams"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('.teams-toolbar') && cards().length > 0, 15000, 200);

/* --- 1. view switch exists, teams view by default --- */
check('view switch has [队伍 | 赛事]', !!q('[data-view="teams"]') && !!q('[data-view="tournament"]'));
check('default view is teams', q('[data-view="teams"]')?.classList.contains('active') === true);
check('view counts: teams', chipCount('view-teams') === String(TEAMS_MD), chipCount('view-teams'));
check('view counts: tournament', chipCount('view-tournament') === String(EXP_TOURNEY_MD), chipCount('view-tournament'));

/* --- 2. teams view: counts are view + format scoped --- */
check('format count 全部对战 = teams view total', chipCount('format-all') === String(TEAMS_MD), chipCount('format-all'));
check('format count 双打', chipCount('format-double') === String(TEAMS_MD_DOUBLE), chipCount('format-double'));
check('format count 单打', chipCount('format-single') === String(TEAMS_MD_SINGLE), chipCount('format-single'));
check('no 天梯·赛事 source chip in main list', !qa('[data-source]').some((b) => b.textContent.includes('天梯·赛事')));
check('no poch source chip in main list', !q('[data-source="poch"]'));
check('premium chip exists in teams view', !!q('[data-pick="premium"]'));
check('daily chip exists in teams view', !!q('[data-pick="daily"]'));
const premiumChipCount = Number(chipCount('premium'));

/* --- 3. counts do not move with search; empty state names the layer --- */
const countsBefore = [chipCount('format-all'), chipCount('format-double'), chipCount('format-single')];
await setSearch('不存在的宝可梦zzz');
check('search with no match shows 0 cards', cards().length === 0);
check('counts unchanged after empty search', chipCount('format-all') === countsBefore[0] && chipCount('format-double') === countsBefore[1] && chipCount('format-single') === countsBefore[2], countsBefore.join('/') + ' -> ' + [chipCount('format-all'), chipCount('format-double'), chipCount('format-single')].join('/'));
const emptyText = q('.teams-list')?.textContent ?? '';
check('empty state names the search term', emptyText.includes('不存在的宝可梦zzz'), emptyText.slice(0, 80));
await setSearch('轰擂金刚猩');
const expectedRilla = seedTeams
  .filter((t) => !isTourneySeed(t) && t.regulation === 'M-D' && seedMatches(t, '轰擂金刚猩'))
  .slice(0, 30)
  .map((t) => t.id);
check('search 轰擂金刚猩 finds the exact expected first page', JSON.stringify(cardIds()) === JSON.stringify(expectedRilla), `${cards().length} cards, expected ${expectedRilla.length}`);
check('counts unchanged after matching search', chipCount('format-all') === String(TEAMS_MD));
await setSearch('');

/* --- 4. source chip toggles off; filter click does not rebuild the toolbar --- */
const searchBefore = q('.teams-search');
const toolbarBefore = q('.teams-toolbar');
const pokefeedBtn = q('[data-source="pokefeed"]');
await timedSync('filter click (source)', () => click(pokefeedBtn));
check('PokeFeed filter shrinks the list', cards().length > 0 && cards().every((c) => c.querySelector('.source-badge')?.className.includes('source-pokefeed')), `${cards().length} cards`);
check('counts unchanged after source filter', chipCount('format-all') === String(TEAMS_MD));
check('toolbar node survives filter click (no full redraw)', q('.teams-toolbar') === toolbarBefore);
check('search input node survives filter click (keeps focus)', q('.teams-search') === searchBefore);
await timedSync('filter toggle-off (source)', () => click(q('[data-source="pokefeed"]')));
check('clicking the selected source again cancels to all', !q('[data-source="pokefeed"]')?.classList.contains('active') && cards().length === 30, `${cards().length} cards`);

/* --- 5. teams view, paged through: zero tournament-source teams --- */
const teamsPaged = await pageThroughAll();
check('teams view total paged through', teamsPaged === TEAMS_MD, `${teamsPaged} vs ${TEAMS_MD}`);
const teamsSrcs = cardSources();
check('teams view has zero poch cards', !teamsSrcs.includes('poch'), `sources seen: ${[...new Set(teamsSrcs)].join(',')}`);
if (MOCK_PIKA) check('teams view has zero pikalytics cards', !teamsSrcs.includes('pikalytics'));

/* --- 6. premium + daily exclude tournament-source teams --- */
await timedSync('pick click (premium)', () => click(q('[data-pick="premium"]')));
const premPaged = await pageThroughAll();
check('premium total matches chip count', premPaged === premiumChipCount && premiumChipCount > 0, `${premPaged} vs chip ${premiumChipCount}`);
check('premium has zero poch cards', !cardSources().includes('poch'));
if (MOCK_PIKA) check('premium has zero pikalytics cards', !cardSources().includes('pikalytics'));
await timedSync('pick toggle-off (premium)', () => click(q('[data-pick="premium"]')));
check('premium toggle-off returns to full list', cards().length === 30);
await timedSync('pick click (daily)', () => click(q('[data-pick="daily"]')));
const dailyIds1 = cards().map((c) => c.dataset.teamId);
check('daily picks = 20 cards', dailyIds1.length === 20, `${dailyIds1.length}`);
check('daily picks have zero poch cards', !cardSources().includes('poch'));
if (MOCK_PIKA) check('daily picks have zero pikalytics cards', !cardSources().includes('pikalytics'));

/* --- 7. favorites: toggle, filter, count chip --- */
const favBtn = cards()[0]?.querySelector('[data-fav]');
const favId = favBtn?.dataset.fav;
await timedSync('fav toggle', () => click(favBtn));
check('favorites chip count becomes 1', chipCount('favorites') === '1', chipCount('favorites'));
await timedSync('filter click (favorites)', () => click(q('[data-source="favorites"]')));
check('favorites filter shows exactly that team', cards().length === 1 && cards()[0].dataset.teamId === favId, `${cards().length} cards`);
check('favorites filter does not rebuild toolbar', q('.teams-toolbar') === toolbarBefore);
click(cards()[0].querySelector('[data-fav]'));
await sleep(100);
check('un-favoriting under favorites filter empties the list with a filter empty state', cards().length === 0 && (q('.teams-list')?.textContent ?? '').includes('当前筛选下暂无队伍'), q('.teams-list')?.textContent?.slice(0, 60));
click(q('[data-source="favorites"]')); // toggle off
await sleep(100);
check('favorites chip count back to 0', chipCount('favorites') === '0', chipCount('favorites'));
// daily picks are deterministic for the same day; after the favorites
// sequence the daily filter is still on, so the list should already be
// the same batch again — no extra click (clicking would toggle it off).
const dailyIds2 = cardIds();
check('daily picks same batch on re-open', JSON.stringify(dailyIds1) === JSON.stringify(dailyIds2), `${dailyIds2.length} cards`);
check('daily list still shows 20 after favorites round-trip', dailyIds2.length === 20);
click(q('[data-pick="daily"]')); // toggle off
await sleep(100);

/* --- 8. tournament view --- */
await timedSync('view switch to tournament', () => click(q('[data-view="tournament"]')));
check('tournament view active', q('[data-view="tournament"]')?.classList.contains('active') === true);
check('tournament format count 全部对战', chipCount('format-all') === String(EXP_TOURNEY_MD), chipCount('format-all'));
check('tournament sub-filter counts', chipCount('tourney-all') === String(EXP_TOURNEY_MD) && chipCount('tourney-tourney') === String(EXP_TOURNEY_MD_RANK) && chipCount('tourney-ladder') === String(EXP_TOURNEY_MD - EXP_TOURNEY_MD_RANK), `all=${chipCount('tourney-all')} tourney=${chipCount('tourney-tourney')} ladder=${chipCount('tourney-ladder')}`);
check('tournament view has no premium/daily chips', !q('[data-pick="premium"]') && !q('[data-pick="daily"]'));
check('tournament view has no source filter chips', !q('[data-source="pokefeed"]') && !q('[data-source="pokemonchamp"]'));
check('tournament search placeholder mentions event/player', (q('.teams-search')?.getAttribute('placeholder') ?? '').includes('赛事名'));
const tourneyPaged = await pageThroughAll();
check('tournament view total paged through', tourneyPaged === EXP_TOURNEY_MD, `${tourneyPaged} vs ${EXP_TOURNEY_MD}`);
const tourneySrcs = cardSources();
check('tournament view has zero non-tournament cards', tourneySrcs.every((s) => s === 'poch' || s === 'pikalytics'), `sources seen: ${[...new Set(tourneySrcs)].join(',')}`);
if (MOCK_PIKA) check('mock pikalytics cards appear in tournament view', tourneySrcs.includes('pikalytics'), `pika cards: ${tourneySrcs.filter((s) => s === 'pikalytics').length}`);

/* --- 9. tournament sub-filters: 赛事 = has rank, 天梯 = no rank --- */
await timedSync('tourney sub-filter (赛事)', () => click(q('[data-tourney="tourney"]')));
check('赛事 sub-filter shows only ranked cards', cards().length > 0 && cards().every((c) => c.querySelector('.rank-block')), `${cards().length} on first page`);
click(q('[data-tourney="tourney"]')); // toggle off
await sleep(100);
check('赛事 sub-filter toggles off', !q('[data-tourney="tourney"]')?.classList.contains('active') && cards().length === 30);
await timedSync('tourney sub-filter (天梯)', () => click(q('[data-tourney="ladder"]')));
check('天梯 sub-filter shows only unranked cards', cards().length > 0 && cards().every((c) => !c.querySelector('.rank-block')), `${cards().length} on first page`);
click(q('[data-tourney="ladder"]')); // toggle off
await sleep(100);

/* --- 10. tournament search: event name + player --- */
await setSearch('Grim');
const expectedGrim = allSeedTeams
  .filter((t) => isTourneySeed(t) && seedMatches(t, 'Grim'))
  .slice(0, 30)
  .map((t) => t.id);
check('tournament search by event name finds the exact expected first page', JSON.stringify(cardIds()) === JSON.stringify(expectedGrim), `${cards().length} cards, expected ${expectedGrim.length}`);
await setSearch('Tato');
const expectedTato = allSeedTeams
  .filter((t) => isTourneySeed(t) && seedMatches(t, 'Tato'))
  .slice(0, 30)
  .map((t) => t.id);
check('tournament search by player finds the exact expected first page', JSON.stringify(cardIds()) === JSON.stringify(expectedTato), `${cards().length} cards, expected ${expectedTato.length}`);
await setSearch('不存在的赛事zzz');
check('tournament empty search names the term', cards().length === 0 && (q('.teams-list')?.textContent ?? '').includes('不存在的赛事zzz'));
await setSearch('');

/* --- 11. tournament sort: rank asc, rating desc --- */
click(q('[data-sort="rank"]'));
await sleep(100);
check('sort by rank puts #1 first', cards()[0]?.querySelector('.rank-block')?.textContent?.trim() === '#1', cards()[0]?.querySelector('.rank-block')?.textContent);
if (MAX_RATING > 0) {
  click(q('[data-sort="rating"]'));
  await sleep(100);
  const firstStats = cards()[0]?.textContent ?? '';
  check('sort by rating puts the highest rating first', firstStats.includes('评分') && firstStats.includes(String(MAX_RATING)), firstStats.slice(0, 120));
}

/* --- 12. tournament card: points 未公布, rental code shown --- */
const pikaOrPochCard = cards().find((c) => c.querySelector('.rental-code'));
check('a tournament card with a rental code shows it', !!pikaOrPochCard, pikaOrPochCard?.querySelector('.rental-code')?.textContent?.slice(0, 40));
const expandBtn = cards()[0]?.querySelector('[data-expand]');
click(expandBtn);
await sleep(200);
const detail = cards()[0]?.querySelector('.team-detail')?.textContent ?? '';
check('expanded tournament member shows 能力点 未公布', detail.includes('未公布'), detail.slice(0, 120));

/* --- 13. show-more pagination timing + counts --- */
// 默认 M-D 只有 47 支，翻不到 60：先切到全部规则再测翻页。
click(q('[data-view="teams"]'));
await waitFor(() => cards().length === 30, 5000, 100);
click(q('[data-regulation="all"]'));
await waitFor(() => cards().length === 30, 5000, 100);
await timedSync('show-more click', () => click(q('[data-show-more]')));
check('show-more grows the list to 60', cards().length === 60, `${cards().length}`);

/* --- 14. versions --- */
const config = readFileSync(`${ROOT}/src/config.ts`, 'utf8');
check('APP_VERSION is 1.3.10', config.includes(`APP_VERSION = '1.3.10'`));
const sw = readFileSync(`${ROOT}/public/sw.js`, 'utf8');
check('CACHE_VERSION is v1.3.10', sw.includes(`CACHE_VERSION = 'v1.3.10'`));
const gradle = readFileSync(`${ROOT}/android/app/build.gradle`, 'utf8');
check('versionCode 46', /versionCode 46/.test(gradle));
check('versionName 1.3.10', gradle.includes('versionName "1.3.10"'));
const changelog = readFileSync(`${ROOT}/src/lib/changelog.ts`, 'utf8');
check('changelog has a 1.3.4 entry', changelog.includes(`version: '1.3.4'`));
check('changelog 1.3.4 entry mentions 搜索', /1\.3\.4[\s\S]{0,600}搜索/.test(changelog));

/* --- 15. CSS: two-column view switch reuses the segmented style --- */
const teamsCss = readFileSync(`${ROOT}/src/tabs/teams.css`, 'utf8');
check('CSS has .teams-segmented--2col (2 columns)', /\.teams-segmented--2col\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*1fr\)/s.test(teamsCss));

/* --- 16. v1.3.3 立绘种子全量覆盖（Node 侧，真实种子文件） --- */
{
  const normKey = (se, form, mega) =>
    `${se.toLowerCase().replace(/[^a-z0-9]+/g, '')}|${form ?? (mega ? '超级进化' : '')}`;
  const rkey = (se, form, mega) => `${se}|${form ?? (mega ? '超级进化' : '')}`;
  const sprites = JSON.parse(readFileSync(`${ROOT}/src/data/seed/sprites.json`, 'utf8'));
  const fallbacks = JSON.parse(readFileSync(`${ROOT}/src/data/seed/sprite-fallbacks.json`, 'utf8'));
  const spriteNorm = new Map();
  for (const [k, v] of Object.entries(sprites)) {
    const [se, fm] = k.split('|');
    spriteNorm.set(normKey(se, fm === '' ? undefined : fm, false), v);
  }
  let members = 0;
  let noSprite = 0;
  let noFallback = 0;
  for (const t of seedTeams) {
    for (const m of t.members) {
      members++;
      const hit = sprites[rkey(m.speciesEn, m.form, m.isMega)] ?? spriteNorm.get(normKey(m.speciesEn, m.form, m.isMega));
      if (!hit) noSprite++;
      const fb = fallbacks[rkey(m.speciesEn, m.form, m.isMega)];
      if (!fb || (!fb.artwork && !fb.pixel)) noFallback++;
    }
  }
  check('all seed members have a sprite (exact or normalized)', noSprite === 0, `${members - noSprite}/${members} covered`);
  check('all seed members have a fallback address', noFallback === 0, `${members - noFallback}/${members} covered`);
  check(
    'Registeel sprite is pika registeel',
    sprites['Registeel|'] === 'https://cdn.pikalytics.com/images/championssprites/registeel.png',
    sprites['Registeel|'],
  );
  check(
    'Ninetales (Alola) sprite is pika ninetales_alola',
    sprites['Ninetales (Alola)|'] === 'https://cdn.pikalytics.com/images/championssprites/ninetales_alola.png',
    sprites['Ninetales (Alola)|'],
  );
  check(
    'Floette (Eternal) mega sprite is pika floette_eternal',
    sprites['Floette (Eternal)|超级进化'] === 'https://cdn.pikalytics.com/images/championssprites/floette_eternal.png',
    sprites['Floette (Eternal)|超级进化'],
  );
  check(
    'Tatsugiri mega sprite is pika tatsugiri_curly_mega',
    sprites['Tatsugiri|超级进化'] === 'https://cdn.pikalytics.com/images/championssprites/tatsugiri_curly_mega.png',
    sprites['Tatsugiri|超级进化'],
  );
  check('sprites.json covers all 359 member pairs', Object.keys(sprites).length === 359, `${Object.keys(sprites).length}`);
  check('sprite-fallbacks.json covers all 359 member pairs', Object.keys(fallbacks).length === 359, `${Object.keys(fallbacks).length}`);
}

/* --- 17. v1.3.3 DOM：全列表无灰球 + 四只必现有图与回落 --- */
{
  const memberImgs = () => qa('.team-card img[data-species-en]');
  const checkImgs = (label) => {
    const imgs = memberImgs();
    const grey = imgs.filter((im) => im.getAttribute('src') === '/icons/poke-ball-grey.png');
    const noArt = imgs.filter((im) => !im.getAttribute('data-artwork'));
    check(`${label}: zero grey-ball member imgs`, grey.length === 0, `${grey.length}/${imgs.length} grey`);
    check(`${label}: every member img has data-artwork fallback`, noArt.length === 0, `${noArt.length}/${imgs.length} without artwork`);
    return imgs;
  };
  const four = [
    ['Registeel', 'img[data-species-en="Registeel"]'],
    ['Ninetales (Alola)', 'img[data-species-en="Ninetales (Alola)"]'],
    ['Floette (Eternal) mega', 'img[data-species-en="Floette (Eternal)"][data-mega="1"]'],
    ['Tatsugiri mega', 'img[data-species-en="Tatsugiri"][data-mega="1"]'],
  ];
  const foundFour = new Set();
  const checkFour = (label) => {
    for (const [name, sel] of four) {
      const im = q(sel);
      if (!im) continue;
      foundFour.add(name);
      const src = im.getAttribute('src') ?? '';
      check(
        `${label}: ${name} shows a real sprite, not grey ball`,
        src.startsWith('https://') && !src.includes('poke-ball-grey'),
        src.slice(0, 90),
      );
      check(`${label}: ${name} has data-artwork`, !!im.getAttribute('data-artwork'), im.getAttribute('data-artwork')?.slice(0, 90) ?? '');
    }
  };
  // 四名上报队员在非 M-D 队伍上：先切到全部规则再翻页核对。
  click(q('[data-view="teams"]'));
  await waitFor(() => cards().length === 30, 5000, 100);
  click(q('[data-regulation="all"]'));
  await waitFor(() => cards().length === 30, 5000, 100);
  await pageThroughAll();
  check('teams view paged through all cards', cards().length === TEAMS_TOTAL, `${cards().length} vs ${TEAMS_TOTAL}`);
  checkImgs('teams view');
  checkFour('teams view');
  click(q('[data-view="tournament"]'));
  await waitFor(() => cards().length === 30, 5000, 100);
  await pageThroughAll();
  check('tournament view paged through all cards', cards().length === EXP_TOURNEY_TOTAL, `${cards().length} vs ${EXP_TOURNEY_TOTAL}`);
  checkImgs('tournament view');
  checkFour('tournament view');
  check('all four reported members found with real sprites', foundFour.size === 4, [...foundFour].join(', '));
}

/* --- 18. v1.3.3 导航：进图鉴退出后回到原队伍页（FAB 与左滑两路） --- */
{
  const stateSnapshot = () => ({
    view: q('[data-view="tournament"]')?.classList.contains('active'),
    tourney: q('[data-tourney="tourney"]')?.classList.contains('active'),
    sortRank: q('[data-sort="rank"]')?.classList.contains('active'),
    search: q('.teams-search')?.value ?? '',
  });
  // 赛事视图 + 赛事子筛 + 名次排序 + 搜索，翻到末页点最后一支队的队员。
  click(q('[data-view="tournament"]'));
  await waitFor(() => cards().length === 30, 5000, 100);
  click(q('[data-tourney="tourney"]'));
  await waitFor(() => cards().length > 0 && cards().every((c) => c.querySelector('.rank-block')), 5000, 100);
  click(q('[data-sort="rank"]'));
  await waitFor(() => cards()[0]?.querySelector('.rank-block')?.textContent?.trim() === '#1', 5000, 100);
  await setSearch('Grim');
  const totalAfterSearch = cards().length;
  await pageThroughAll();
  const lastCard = cards()[cards().length - 1];
  const targetId = lastCard?.dataset.teamId ?? '';
  const jumpBtn = lastCard?.querySelector('[data-jump-species]');
  check('nav setup: found a last card to jump from', !!targetId && !!jumpBtn, `id=${targetId} total=${cards().length} (first page ${totalAfterSearch})`);
  const before = stateSnapshot();
  check('nav setup: state is tournament/tourney/rank/Grim', before.view === true && before.tourney === true && before.sortRank === true && before.search === 'Grim', JSON.stringify(before));
  // FAB 路：点队员 → 图鉴详情 → 点“← 返回队伍”。
  click(jumpBtn);
  await waitFor(() => {
    const fab = q('#dexFab');
    return fab && !fab.hidden && fab.textContent.includes('返回队伍');
  }, 30000, 200);
  const tFab0 = window.performance.now();
  click(q('#dexFab'));
  await waitFor(() => q('.teams-toolbar') && cards().length > 0, 15000, 200);
  timings['nav return via FAB'] = Math.round((window.performance.now() - tFab0) * 10) / 10;
  const afterFab = stateSnapshot();
  check('FAB return keeps tournament view', afterFab.view === true, JSON.stringify(afterFab));
  check('FAB return keeps tourney sub-filter', afterFab.tourney === true, JSON.stringify(afterFab));
  check('FAB return keeps rank sort', afterFab.sortRank === true, JSON.stringify(afterFab));
  check('FAB return keeps search text', afterFab.search === 'Grim', JSON.stringify(afterFab));
  check('FAB return renders the jumped-from team', cardIds().includes(targetId), `target ${targetId} in ${cardIds().length} cards`);
  // 左滑路：再点队员进图鉴 → history.back()（popstate）→ 回到队伍页。
  const lastCard2 = cards().find((c) => c.dataset.teamId === targetId) ?? cards()[cards().length - 1];
  const jumpBtn2 = lastCard2?.querySelector('[data-jump-species]');
  click(jumpBtn2);
  await waitFor(() => {
    const fab = q('#dexFab');
    return fab && !fab.hidden && fab.textContent.includes('返回队伍');
  }, 30000, 200);
  const tBack0 = window.performance.now();
  window.history.back();
  await waitFor(() => q('.teams-toolbar') && cards().length > 0, 15000, 200);
  timings['nav return via history.back()'] = Math.round((window.performance.now() - tBack0) * 10) / 10;
  const afterBack = stateSnapshot();
  check('history.back() return keeps tournament view', afterBack.view === true, JSON.stringify(afterBack));
  check('history.back() return keeps tourney sub-filter', afterBack.tourney === true, JSON.stringify(afterBack));
  check('history.back() return keeps rank sort', afterBack.sortRank === true, JSON.stringify(afterBack));
  check('history.back() return keeps search text', afterBack.search === 'Grim', JSON.stringify(afterBack));
  check('history.back() return renders the jumped-from team', cardIds().includes(targetId), `target ${targetId} in ${cardIds().length} cards`);
}

/* --- 19. v1.3.3 预取机制 + 全量预取 URL 构成 --- */
{
  // 全量构成（Node 侧）：队伍立绘 + 回落 + 使用率立绘，去重后去掉图鉴已覆盖的 1–1025 号原画。
  const sprites = JSON.parse(readFileSync(`${ROOT}/src/data/seed/sprites.json`, 'utf8'));
  const fallbacks = JSON.parse(readFileSync(`${ROOT}/src/data/seed/sprite-fallbacks.json`, 'utf8'));
  const usageSprites = JSON.parse(readFileSync(`${ROOT}/src/data/seed/usage-sprites.json`, 'utf8'));
  const isDexCovered = (u) => {
    const m = /\/official-artwork\/(\d+)\.png$/.exec(u);
    return !!m && Number(m[1]) <= 1025;
  };
  const allUrls = new Set();
  for (const u of Object.values(sprites)) allUrls.add(u);
  for (const fb of Object.values(fallbacks)) {
    if (fb.artwork) allUrls.add(fb.artwork);
    if (fb.pixel) allUrls.add(fb.pixel);
  }
  const teamUrls = [...allUrls].filter((u) => !isDexCovered(u));
  // v1.3.5 混合方案：使用率预取只覆盖形态条目的图（39 张，双打；其中
  // maushold-four 的映射值是 925 号物种原画、图鉴已覆盖，滤掉后剩 38）。
  // 无形态条目的原画 1–1025 号已由图鉴预取覆盖，不在这里重复拉。
  const speciesSeed = JSON.parse(readFileSync(`${ROOT}/src/data/seed/species.json`, 'utf8')).species;
  const speciesSlugById = new Map(speciesSeed.map((s) => [s.id, s.slug]));
  const usageSeed = JSON.parse(readFileSync(`${ROOT}/src/data/seed/usage.json`, 'utf8'));
  const usageUrls = [
    ...new Set(
      usageSeed.rankings.double
        .filter((e) => speciesSlugById.get(e.id) !== undefined && speciesSlugById.get(e.id) !== e.slug)
        .map((e) => usageSprites[e.slug])
        .filter(Boolean),
    ),
  ].filter((u) => !isDexCovered(u));
  console.log(`prefetch URL sets: team ${teamUrls.length} (unique ${allUrls.size} minus dex-covered), usage ${usageUrls.length} (form entries only)`);
  check('team prefetch set is non-empty', teamUrls.length > 100, `${teamUrls.length}`);
  check('usage prefetch set is exactly the form-entry sprites (hybrid)', usageUrls.length === 38, `${usageUrls.length}`);
  check(
    'team prefetch set has no dex-covered artwork',
    teamUrls.every((u) => !isDexCovered(u)),
    `${teamUrls.length} urls`,
  );
  check(
    'usage prefetch set has no dex-covered artwork',
    usageUrls.every((u) => !isDexCovered(u)),
    `${usageUrls.length} urls`,
  );
  // 机制（jsdom 内跑真实模块）：伪造 fetch/caches，只验小列表。
  const fetchedSpriteUrls = [];
  window.__fetchedSpriteUrls = fetchedSpriteUrls;
  const fetchedSet = new Set();
  window.caches = {
    open: async () => ({
      match: async (url) => (fetchedSet.has(String(url)) ? {} : null),
    }),
  };
  const realFetch = window.fetch;
  window.fetch = (input, ...rest) => {
    const u = String(typeof input === 'string' ? input : input.url);
    if (u.includes('pikalytics.com') || u.includes('jsdelivr.net') || u.includes('raw.githubusercontent.com')) {
      fetchedSpriteUrls.push(u);
      fetchedSet.add(u);
      return Promise.resolve(new Response('', { status: 200 }));
    }
    return realFetch(input, ...rest);
  };
  await esbuild.build({
    entryPoints: [`${ROOT}/verify/sprite-check-entry.ts`],
    bundle: true,
    format: 'iife',
    outfile: '/tmp/jsdom-verify/sprite-check.iife.js',
    loader: { '.css': 'empty' },
    plugins: [urlPlugin],
    logLevel: 'silent',
  });
  window.eval(await readFile('/tmp/jsdom-verify/sprite-check.iife.js', 'utf8'));
  const spriteResults = await waitFor(() => window.__spriteCheck, 60000, 200);
  window.fetch = realFetch;
  if (Array.isArray(spriteResults)) {
    for (const r of spriteResults) check(`sprite-check: ${r.name}`, r.ok, r.detail);
  } else {
    check('sprite-check entry produced results', false, 'no __spriteCheck');
  }
}

/* --- 20. v1.3.3 源码 wiring 检查 --- */
{
  const dexPrefetch = readFileSync(`${ROOT}/src/lib/dex-prefetch.ts`, 'utf8');
  check('dex-prefetch builds queue from bundled species seed', dexPrefetch.includes('getBundledSpeciesIds()'), '');
  check('dex-prefetch no longer calls live getAllSpecies', !dexPrefetch.includes('getAllSpecies'), '');
  const usageTs = readFileSync(`${ROOT}/src/tabs/usage.ts`, 'utf8');
  check('usage img has onerror fallback', usageTs.includes('__usageSpriteFallback'), '');
  // v1.3.5 混合方案：榜单到手后按形态优先预取（形态 3D/形态原画在前，
  // 无形态原画随后；见 warmUsageArtwork），映射表到了再补一次。
  check('usage triggers hybrid sprite prefetch after rankings load', usageTs.includes('warmUsageArtwork()') && /prefetchUsageSprites\(\s*\[\.\.\.formUrls/.test(usageTs), '');
  const teamsTs = readFileSync(`${ROOT}/src/tabs/teams.ts`, 'utf8');
  check('teams mount triggers sprite prefetch', teamsTs.includes('prefetchTeamSprites()'), '');
  check('teams member img passes artwork/pixel fallback', teamsTs.includes('artwork: m.spriteArtwork') && teamsTs.includes('pixel: m.spritePixel'), '');
  const navHandoff = readFileSync(`${ROOT}/src/lib/nav-handoff.ts`, 'utf8');
  check('nav-handoff has clearTeamsReturn/clearUsageReturn', navHandoff.includes('clearTeamsReturn') && navHandoff.includes('clearUsageReturn'), '');
  const teamSprites = readFileSync(`${ROOT}/src/lib/team-sprites.ts`, 'utf8');
  check('resolveTeamSprite prefers bundled fallback over live dex lookup', teamSprites.includes('getSeedSpriteFallback'), '');
}

/* --- 21. v1.3.4 图鉴搜索不卡 + 预取暂停/续跑 + 公告简版 --- */
{
  // 进图鉴页签。
  const dexTab = q('[data-tab="dex"]');
  click(dexTab);
  await waitFor(() => q('#dexSearch'), 15000, 100);
  await sleep(500);
  const searchInput = q('#dexSearch');
  const suggestBox = q('#dexSuggest');
  const suggestCount = () => qa('#dexSuggest button').length;

  // 21a. 目录页搜“冰”：联想出来（上限 30 条，v1.3.5 联想放宽后 11 条），且联想图先占位、空闲后才填真地址。
  const allNamesBefore = fetchCount((k) => k === 'seed:all-species-names.json');
  const pokeBefore = fetchCount((k) => k.startsWith('pokeapi:'));
  const t0 = window.performance.now();
  searchInput.value = '冰';
  searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  await waitFor(() => suggestCount() > 0, 8000, 50);
  timings['dex suggest 冰'] = Math.round((window.performance.now() - t0) * 10) / 10;
  check('dex suggest 冰 appears', suggestCount() > 0 && suggestCount() <= 30, `${suggestCount()} buttons`);
  check('dex suggest includes 冰鬼护', [...qa('#dexSuggest button')].some((b) => b.textContent.includes('冰鬼护')));
  // 刚出来时图还是占位（data-src），不等网络。
  const imgsAtOnce = [...qa('#dexSuggest img')];
  check('dex suggest imgs deferred (data-src placeholder)', imgsAtOnce.length > 0 && imgsAtOnce.every((im) => im.dataset.src && im.src.startsWith('data:')), `${imgsAtOnce.length} imgs`);
  await sleep(1200); // requestIdleCallback(600ms 超时) / setTimeout(300ms) 兜底后应填好
  const imgsFilled = [...qa('#dexSuggest img')];
  check('dex suggest imgs filled after idle', imgsFilled.length > 0 && imgsFilled.every((im) => !im.dataset.src && im.src.startsWith('https://')), `${imgsFilled.length} imgs`);
  // 21b. 联想不再每次拉全量中文名表、不再调现网 PokeAPI 物种列表。
  check('all-species-names.json not re-fetched per suggestion', fetchCount((k) => k === 'seed:all-species-names.json') - allNamesBefore <= 1, `delta=${fetchCount((k) => k === 'seed:all-species-names.json') - allNamesBefore}`);
  check('getAllSpecies no longer calls live PokeAPI', fetchCount((k) => k.startsWith('pokeapi:')) - pokeBefore === 0, `delta=${fetchCount((k) => k.startsWith('pokeapi:')) - pokeBefore}`);
  const pokeapiTs = readFileSync(`${ROOT}/src/lib/pokeapi.ts`, 'utf8');
  check('getAllSpecies uses bundled species seed', pokeapiTs.includes('loadSpeciesSeed()') && /export async function getAllSpecies[\s\S]{0,800}loadSpeciesSeed/.test(pokeapiTs), '');

  // 21c. 进第一世代网格，快打 4 个字只重渲染一次网格。
  searchInput.value = '';
  searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(400);
  const genRow = qa('#dexBody button').find((b) => b.textContent.includes('151'));
  check('gen1 row found', !!genRow);
  if (genRow) {
    click(genRow);
    await waitFor(() => qa('.dex-cell').length > 100, 15000, 100);
    check('gen1 grid has 151 cells', qa('.dex-cell').length === 151, `${qa('.dex-cell').length}`);
    let rebuilds = 0;
    const obs = new window.MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1 && (n.classList?.contains('dex-grid') || n.querySelector?.('.dex-grid'))) rebuilds++;
        }
      }
    });
    obs.observe(q('#dexBody'), { childList: true, subtree: true });
    const t1 = window.performance.now();
    for (const text of ['妙', '妙蛙', '妙蛙种', '妙蛙种子']) {
      searchInput.value = text;
      searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
      await sleep(40);
    }
    await sleep(700);
    obs.disconnect();
    timings['dex grid fast typing (4 keys)'] = Math.round((window.performance.now() - t1) * 10) / 10;
    check('fast typing rebuilds grid once (debounced 150ms)', rebuilds === 1, `${rebuilds} rebuilds`);
    check('grid filtered to 妙蛙种子 only', qa('.dex-cell').length === 1, `${qa('.dex-cell').length} cells`);
    // 清空立即渲染回 151。
    searchInput.value = '';
    searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    await sleep(300);
    check('clearing search restores 151 cells at once', qa('.dex-cell').length === 151, `${qa('.dex-cell').length}`);
  }

  // 21d. 预取暂停：打字时不新发预取请求；停下 1.5s 后续跑。
  const prefetchBefore = fetchCount((k) => k === 'jsdelivr' || k === 'pikalytics');
  for (let i = 0; i < 5; i++) {
    searchInput.value = ['冰', '冰雪', '冰雪龙', '冰雪', '冰'][i];
    searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    await sleep(400);
  }
  const prefetchDuring = fetchCount((k) => k === 'jsdelivr' || k === 'pikalytics') - prefetchBefore;
  check('no new prefetch fetches while typing', prefetchDuring === 0, `${prefetchDuring} fetches`);
  await sleep(6500); // v1.3.6 性能修：RESUME_DELAY_MS 从 1.5s 改成 5s（prefetch-pause.ts），
  // 打字停下后要等满 5s 预取才续跑，再留 1.5s 给泵发下一批。
  const prefetchAfter = fetchCount((k) => k === 'jsdelivr' || k === 'pikalytics') - prefetchBefore - prefetchDuring;
  check('prefetch resumes after idle', prefetchAfter > 0, `${prefetchAfter} fetches`);
  const pauseTs = readFileSync(`${ROOT}/src/lib/prefetch-pause.ts`, 'utf8');
  check('prefetch-pause module installed in main', readFileSync(`${ROOT}/src/main.ts`, 'utf8').includes('installPrefetchPauseListeners'));
  check('both pumps respect the pause flag', readFileSync(`${ROOT}/src/lib/dex-prefetch.ts`, 'utf8').includes('isPrefetchPaused()') && readFileSync(`${ROOT}/src/lib/sprite-prefetch.ts`, 'utf8').includes('isPrefetchPaused()'));

  // 21e. 公告全部简版：每版至多 4 条、每条至多 40 字；1.3.4 只有 2 条。
  const changelogTs = readFileSync(`${ROOT}/src/lib/changelog.ts`, 'utf8');
  const noteMatches = [...changelogTs.matchAll(/notes: \[([\s\S]*?)\]/g)];
  let worstLen = 0;
  let worstCount = 0;
  for (const m of noteMatches) {
    const notes = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
    worstCount = Math.max(worstCount, notes.length);
    for (const n of notes) worstLen = Math.max(worstLen, n.length);
  }
  check('changelog notes are all short (<=40 chars)', worstLen <= 40, `worst=${worstLen}`);
  check('changelog entries have at most 4 notes', worstCount <= 4, `worst=${worstCount}`);
  const v134 = changelogTs.match(/version: '1\.3\.4',\s*notes: \[([\s\S]*?)\]/);
  const v134Notes = v134 ? [...v134[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [];
  check('changelog 1.3.4 has exactly 2 short notes', v134Notes.length === 2 && v134Notes.every((n) => n.length <= 40), JSON.stringify(v134Notes));
  // 公告弹窗渲染：“更新公告”入口打开的是全量列表（新版在前），
  // 首条应为 1.3.9 且有 4 条短文案；启动时自动弹的则是单条（见 maybeShowChangelogModal）。
  const moreBtn = q('#moreBtn');
  click(moreBtn);
  await sleep(300);
  const changelogBtn = [...qa('[data-action="changelog"]')][0];
  check('more sheet has 更新公告 entry', !!changelogBtn);
  if (changelogBtn) {
    click(changelogBtn);
    await sleep(300);
    const entries = qa('.changelog-entry');
    const first = entries[0];
    check('changelog modal first entry is 1.3.10', entries.length > 0 && first.textContent.includes('1.3.10'), `${entries.length} entries`);
    check('changelog modal 1.3.10 entry has 4 short notes', first?.querySelectorAll('li').length === 4, `${first?.querySelectorAll('li').length} notes`);
  }
}

console.log('\n--- performance (jsdom, ms) ---');
for (const [k, v] of Object.entries(timings)) console.log(`${k}: ${v} ms`);
console.log(`\n${passed} passed, ${failed} failed${MOCK_PIKA ? ' (MOCK_PIKA run — not final verification)' : ''}`);
server.close();
process.exit(failed ? 1 : 0);
