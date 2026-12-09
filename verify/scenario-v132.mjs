// jsdom verification for v1.3.2 (dev tool, not shipped with the app).
// Checks the tournament entry + teams-tab logic/performance work:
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
//  - versions: APP_VERSION 1.3.2, CACHE_VERSION v1.3.2, versionCode 38,
//    versionName 1.3.2, changelog has a 1.3.2 entry.
// Real seed data (900 teams, 364 poch) is used. Pikalytics has not landed
// in the seed yet (remote main is still 0d503d25), so MOCK_PIKA=1 injects
// 3 mock pikalytics teams (cloned from poch teams, source rewritten,
// rental code removed) to verify the tournament-source handling; that run
// is labelled MOCK and is not the final verification — re-run without the
// flag once the real pikalytics seed lands.
// Harness adapted from verify/scenario-v131.mjs: esbuild IIFE bundle,
// jsdom against a local static server serving dist/ + seed JSONs.
// Usage: node verify/scenario-v132.mjs
//        MOCK_PIKA=1 node verify/scenario-v132.mjs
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
  outfile: '/tmp/jsdom-verify/app-v132.iife.js',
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
await new Promise((r) => server.listen(4199, '127.0.0.1', r));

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
  url: 'http://127.0.0.1:4199/#/teams',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4199${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v132.iife.js', 'utf8'));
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
check('view counts: teams', chipCount('view-teams') === String(TEAMS_TOTAL), chipCount('view-teams'));
check('view counts: tournament', chipCount('view-tournament') === String(EXP_TOURNEY_TOTAL), chipCount('view-tournament'));

/* --- 2. teams view: counts are view + format scoped --- */
check('format count 全部对战 = teams view total', chipCount('format-all') === String(TEAMS_TOTAL), chipCount('format-all'));
check('format count 双打', chipCount('format-double') === String(TEAMS_DOUBLE), chipCount('format-double'));
check('format count 单打', chipCount('format-single') === String(TEAMS_SINGLE), chipCount('format-single'));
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
  .filter((t) => !isTourneySeed(t) && seedMatches(t, '轰擂金刚猩'))
  .slice(0, 30)
  .map((t) => t.id);
check('search 轰擂金刚猩 finds the exact expected first page', JSON.stringify(cardIds()) === JSON.stringify(expectedRilla), `${cards().length} cards, expected ${expectedRilla.length}`);
check('counts unchanged after matching search', chipCount('format-all') === String(TEAMS_TOTAL));
await setSearch('');

/* --- 4. source chip toggles off; filter click does not rebuild the toolbar --- */
const searchBefore = q('.teams-search');
const toolbarBefore = q('.teams-toolbar');
const pokefeedBtn = q('[data-source="pokefeed"]');
await timedSync('filter click (source)', () => click(pokefeedBtn));
check('PokeFeed filter shrinks the list', cards().length > 0 && cards().every((c) => c.querySelector('.source-badge')?.className.includes('source-pokefeed')), `${cards().length} cards`);
check('counts unchanged after source filter', chipCount('format-all') === String(TEAMS_TOTAL));
check('toolbar node survives filter click (no full redraw)', q('.teams-toolbar') === toolbarBefore);
check('search input node survives filter click (keeps focus)', q('.teams-search') === searchBefore);
await timedSync('filter toggle-off (source)', () => click(q('[data-source="pokefeed"]')));
check('clicking the selected source again cancels to all', !q('[data-source="pokefeed"]')?.classList.contains('active') && cards().length === 30, `${cards().length} cards`);

/* --- 5. teams view, paged through: zero tournament-source teams --- */
const teamsPaged = await pageThroughAll();
check('teams view total paged through', teamsPaged === TEAMS_TOTAL, `${teamsPaged} vs ${TEAMS_TOTAL}`);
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
check('tournament format count 全部对战', chipCount('format-all') === String(EXP_TOURNEY_TOTAL), chipCount('format-all'));
check('tournament sub-filter counts', chipCount('tourney-all') === String(EXP_TOURNEY_TOTAL) && chipCount('tourney-tourney') === String(TOURNEY_RANK + (MOCK_PIKA ? mockPika.filter((t) => t.rank != null).length : 0)) && chipCount('tourney-ladder') === String(EXP_TOURNEY_TOTAL - TOURNEY_RANK - (MOCK_PIKA ? mockPika.filter((t) => t.rank != null).length : 0)), `all=${chipCount('tourney-all')} tourney=${chipCount('tourney-tourney')} ladder=${chipCount('tourney-ladder')}`);
check('tournament view has no premium/daily chips', !q('[data-pick="premium"]') && !q('[data-pick="daily"]'));
check('tournament view has no source filter chips', !q('[data-source="pokefeed"]') && !q('[data-source="pokemonchamp"]'));
check('tournament search placeholder mentions event/player', (q('.teams-search')?.getAttribute('placeholder') ?? '').includes('赛事名'));
const tourneyPaged = await pageThroughAll();
check('tournament view total paged through', tourneyPaged === EXP_TOURNEY_TOTAL, `${tourneyPaged} vs ${EXP_TOURNEY_TOTAL}`);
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
click(q('[data-view="teams"]'));
await waitFor(() => cards().length === 30, 5000, 100);
await timedSync('show-more click', () => click(q('[data-show-more]')));
check('show-more grows the list to 60', cards().length === 60, `${cards().length}`);

/* --- 14. versions --- */
const config = readFileSync(`${ROOT}/src/config.ts`, 'utf8');
check('APP_VERSION is 1.3.2', config.includes(`APP_VERSION = '1.3.2'`));
const sw = readFileSync(`${ROOT}/public/sw.js`, 'utf8');
check('CACHE_VERSION is v1.3.2', sw.includes(`CACHE_VERSION = 'v1.3.2'`));
const gradle = readFileSync(`${ROOT}/android/app/build.gradle`, 'utf8');
check('versionCode 38', /versionCode 38/.test(gradle));
check('versionName 1.3.2', gradle.includes('versionName "1.3.2"'));
const changelog = readFileSync(`${ROOT}/src/lib/changelog.ts`, 'utf8');
check('changelog has a 1.3.2 entry', changelog.includes(`version: '1.3.2'`));
check('changelog 1.3.2 entry mentions 赛事', /1\.3\.2[\s\S]{0,600}赛事/.test(changelog));

/* --- 15. CSS: two-column view switch reuses the segmented style --- */
const teamsCss = readFileSync(`${ROOT}/src/tabs/teams.css`, 'utf8');
check('CSS has .teams-segmented--2col (2 columns)', /\.teams-segmented--2col\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*1fr\)/s.test(teamsCss));

console.log('\n--- performance (jsdom, ms) ---');
for (const [k, v] of Object.entries(timings)) console.log(`${k}: ${v} ms`);
console.log(`\n${passed} passed, ${failed} failed${MOCK_PIKA ? ' (MOCK_PIKA run — not final verification)' : ''}`);
server.close();
process.exit(failed ? 1 : 0);
