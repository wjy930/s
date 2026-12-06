/**
* v1.1.10 核对（开发工具）：390px / 360px 真实浏览器，验证三件事：
* A. 队伍数据运行时拉取：启动时后台拉远端种子，有新数据就缓存、下次打开
* （或切回队伍页）即生效；拉不到就用包里种子兜底；没变不重复下载。
* B. 顶栏：往下放了一点（.topbar-inner 上留白 14px）、行高取整 14px、
* 顶栏实底；各页签正常、滚动后仍 sticky、几何尺寸取整。
* C. 安卓拼音组字搜索：见 verify/scenario-v110c.mjs（composition 桩）。
* 用法：RELAY_PORT=18081 DEBUG_PORT=9223 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v110 verify/scenario-v110.mjs
* （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
*
* 桩：inject 在每次导航前包一层 window.fetch——只有远端种子 URL
* （raw.githubusercontent.com / cdn.jsdelivr.net 的 /src/data/seed/）
* 与 author_message 文档读取走桩，其余请求全部放行到真实网络。
* 远端种子内容取自 localStorage 测试键；pca:test-remote-passthrough=1
* 时远端种子也走真实网络（用于 d 组真实拉取验证）。线上仓库与
* CloudBase 数据一字未动；不碰真实作者口令。
*
* 覆盖：(a) 远端更新 → 下载并缓存、切回队伍页即生效；(b) 远端没变 →
* 不重复下载 teams.json；(c) 远端拉取失败 → 回落包里种子；(d) 真实
* 网络拉取 raw.githubusercontent.com 成功：远端比包里新时 App 缓存
* 新数据，远端与包里同代（种子刚同步过）时 App 正确跳过、不写缓存；
* (e) 顶栏几何（留白/行高/取整/实底/滚动后 sticky/页签切换）。
*/
import fs from 'node:fs'

const bundledTeams = JSON.parse(
fs.readFileSync(new URL('../src/data/seed/teams.json', import.meta.url), 'utf8'),
)
const bundledUsage = JSON.parse(
fs.readFileSync(new URL('../src/data/seed/usage.json', import.meta.url), 'utf8'),
)
/** 包里种子的 generatedAt（d2 用它判断远端是否比包里新）。 */
const bundledStatus = JSON.parse(
fs.readFileSync(new URL('../src/data/seed/_sync-status.json', import.meta.url), 'utf8'),
)
const BUNDLED_GEN = bundledStatus.generatedAt
/** 桩远端队伍：包里前 2 支改标题（加【远程测试】前缀以便与种子区分，成员全真，isTeam 一定过）。 */
const markerTeams = bundledTeams.slice(0, 2).map((t, i) => ({
...t,
id: `test-remote-${i}`,
title: `【远程测试】${t.title}`,
}))
const MARKER_TITLE = markerTeams[0].title
const FIRST_BUNDLED_TITLE = bundledTeams[0].title
/** 桩远端使用率：包里前 3 名双打榜单（非空，校验才过）。 */
const stubUsage = {
generatedAt: '2026-12-07T00:00:00.000Z',
seasons: bundledUsage.seasons,
currentSeason: bundledUsage.currentSeason,
rankings: {
double: bundledUsage.rankings.double.slice(0, 3),
single: bundledUsage.rankings.single.slice(0, 3),
},
details: {},
}

export const inject = `(() => {
const ORIG_FETCH = window.fetch.bind(window)
window.__fetchCounts = {}
const count = (url) => {
for (const k of ['_sync-status.json', 'teams.json', 'usage.json']) {
if (url.includes(k)) window.__fetchCounts[k] = (window.__fetchCounts[k] || 0) + 1
}
}
window.fetch = async (input, init) => {
const url = typeof input === 'string'? input: input instanceof URL? input.href: input.url
if (typeof url === 'string' && url.includes('/collections/author_message/documents/author-words')) {
return new Response(JSON.stringify({ error: { code: 'DATABASE_DOCUMENT_NOT_EXIST'}}), { status: 404, headers: { 'content-type': 'application/json'}})
}
const isRemoteData = typeof url === 'string' && (url.includes('raw.githubusercontent.com/wjy930/s/main/src/data/seed/') || url.includes('cdn.jsdelivr.net/gh/wjy930/s@main/src/data/seed/'))
if (isRemoteData) {
if (window.localStorage.getItem('pca:test-remote-passthrough') === '1') return ORIG_FETCH(input, init)
count(url)
const mode = window.localStorage.getItem('pca:test-remote-mode') || 'ok'
if (mode === 'fail') throw new TypeError('fetch failed (test stub)')
if (mode === 'http500') return new Response('err', { status: 500})
if (url.includes('_sync-status.json')) {
const raw = window.localStorage.getItem('pca:test-remote-status')
return new Response(raw?? JSON.stringify({ generatedAt: '2026-12-06T00:40:54.497Z', totalTeams: 520}), { status: 200, headers: { 'content-type': 'application/json'}})
}
if (url.includes('teams.json')) {
const raw = window.localStorage.getItem('pca:test-remote-teams')
return new Response(raw?? '[]', { status: 200, headers: { 'content-type': 'application/json'}})
}
if (url.includes('usage.json')) {
const raw = window.localStorage.getItem('pca:test-remote-usage')
return new Response(raw?? JSON.stringify({ generatedAt: '2026-12-06T00:43:07.476Z', seasons: ['Current'], currentSeason: 9, rankings: { double: [], single: []}, details: {}}), { status: 200, headers: { 'content-type': 'application/json'}})
}
}
return ORIG_FETCH(input, init)
}
})()`

const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pageText = () => document.body.innerText || '';
const topbarGeometry = () => {
const inner = document.querySelector('.topbar-inner');
const bar = document.querySelector('.topbar');
const nav = document.querySelector('.topnav');
const links = [...document.querySelectorAll('.topnav-link')];
const cs = (el, prop) => el? getComputedStyle(el)[prop]: null;
const rects = links.map((el) => { const r = el.getBoundingClientRect(); return { top: r.top, height: r.height, intTop: Number.isInteger(r.top), intHeight: Number.isInteger(r.height)};});
const navRect = nav? nav.getBoundingClientRect(): null;
return {
innerPaddingTop: cs(inner, 'paddingTop'),
linkLineHeight: links.length? cs(links[0], 'lineHeight'): null,
barBackground: cs(bar, 'backgroundColor'),
barTop: bar? bar.getBoundingClientRect().top: null,
navHeight: navRect? navRect.height: null,
navHeightInt: navRect? Number.isInteger(navRect.height): null,
linksAllInt: rects.every((r) => r.intTop && r.intHeight),
linkCount: links.length,
};
};
const cachedStatusGen = async () => {
try {
const cache = await caches.open('pca-data-v1');
const res = await cache.match('https://pca-data.local/_sync-status.json');
if (!res) return null;
const data = await res.json();
return data.generatedAt?? null;
} catch { return null;}
};
const click = (sel) => { const el = document.querySelector(sel); if (el) el.click(); return!!el};
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(2500); return location.hash;};
const waitForTeamsRendered = async (timeoutMs = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (document.querySelector('.team-card-title')) return true;
    await sleep(250);
  }
  return !!document.querySelector('.team-card-title');
};
`

const MARKER_JSON = JSON.stringify(markerTeams)
const STUB_USAGE_JSON = JSON.stringify(stubUsage)

export const steps = [
{
name: 's0-setup-topbar',
url: 'http://localhost:8001/',
waitMs: 8000,
eval: `(async () => {
${H}
click('.changelog-ok')
await sleep(500)
const g = topbarGeometry()
await caches.delete('pca-data-v1').catch(() => {})
localStorage.setItem('pca:test-remote-mode', 'ok')
localStorage.setItem('pca:test-remote-status', JSON.stringify({ generatedAt: '2026-12-07T00:00:00.000Z', totalTeams: 522}))
localStorage.setItem('pca:test-remote-teams', ${JSON.stringify(MARKER_JSON)})
localStorage.setItem('pca:test-remote-usage', ${JSON.stringify(STUB_USAGE_JSON)})
localStorage.removeItem('pca:test-remote-passthrough')
return {...g, pass: g.innerPaddingTop === '14px' && g.linkLineHeight === '14px' && g.linksAllInt && g.navHeightInt && g.barBackground!== 'rgba(0, 0, 0, 0)'}
})()`,
shot: 's0-topbar.png',
},
{
name: 'a1-reload-remote-newer',
eval: `(() => { location.reload(); return 'reloading'})()`,
},
{
name: 'a2-remote-effective',
waitMs: 9000,
eval: `(async () => {
${H}
click('.changelog-ok')
await sleep(500)
const firstRenderHasMarker = pageText().includes(${JSON.stringify(MARKER_TITLE)})
await goTab('usage')
await goTab('teams')
await waitForTeamsRendered()
const text = pageText()
const cachedGen = await cachedStatusGen()
const counts = window.__fetchCounts || {}
return {
firstRenderHasMarker,
markerAfterRevisit: text.includes(${JSON.stringify(MARKER_TITLE)}),
cachedGen,
counts,
pass: text.includes(${JSON.stringify(MARKER_TITLE)}) && cachedGen === '2026-12-07T00:00:00.000Z' && (counts['teams.json'] || 0) >= 1,
}
})()`,
shot: 'a2-remote.png',
},
{
name: 'b1-reload-same-status',
eval: `(() => { location.reload(); return 'reloading'})()`,
},
{
name: 'b2-no-redownload',
waitMs: 9000,
eval: `(async () => {
${H}
click('.changelog-ok')
await sleep(500)
await goTab('usage')
await goTab('teams')
await waitForTeamsRendered()
const counts = window.__fetchCounts || {}
const text = pageText()
return {
counts,
markerStillThere: text.includes(${JSON.stringify(MARKER_TITLE)}),
pass: (counts['teams.json'] || 0) === 0 && (counts['_sync-status.json'] || 0) >= 1 && text.includes(${JSON.stringify(MARKER_TITLE)}),
}
})()`,
shot: 'b2-no-redownload.png',
},
{
name: 'c1-fail-reload',
eval: `(async () => {
await caches.delete('pca-data-v1').catch(() => {})
localStorage.setItem('pca:test-remote-mode', 'fail')
location.reload()
return 'reloading'
})()`,
},
{
name: 'c2-bundled-fallback',
waitMs: 9000,
eval: `(async () => {
${H}
click('.changelog-ok')
await sleep(500)
await goTab('usage')
await goTab('teams')
await waitForTeamsRendered()
const text = pageText()
const counts = window.__fetchCounts || {}
return {
counts,
hasBundledFirst: text.includes(${JSON.stringify(FIRST_BUNDLED_TITLE)}),
markerAbsent:!text.includes(${JSON.stringify(MARKER_TITLE)}),
pass: text.includes(${JSON.stringify(FIRST_BUNDLED_TITLE)}) &&!text.includes(${JSON.stringify(MARKER_TITLE)}),
}
})()`,
shot: 'c2-fallback.png',
},
{
name: 'd1-real-reload',
eval: `(async () => {
await caches.delete('pca-data-v1').catch(() => {})
localStorage.setItem('pca:test-remote-mode', 'ok')
localStorage.setItem('pca:test-remote-passthrough', '1')
location.reload()
return 'reloading'
})()`,
},
{
name: 'd2-real-fetch',
waitMs: 10000,
eval: `(async () => {
${H}
click('.changelog-ok')
await sleep(500)
let probe = null
try {
const res = await fetch('https://raw.githubusercontent.com/wjy930/s/main/src/data/seed/_sync-status.json')
const data = await res.json()
probe = { ok: res.ok, generatedAt: data.generatedAt, totalTeams: data.totalTeams}
} catch (e) {
probe = { error: String(e)}
}
const cachedGen = await cachedStatusGen()
localStorage.removeItem('pca:test-remote-passthrough')
return {
probe,
cachedGen,
bundledGen: ${JSON.stringify(BUNDLED_GEN)},
// 远端比包里新：App 应下载并缓存；远端与包里同代（种子刚同步过）：
// App 应跳过下载、不写缓存——cachedGen 为 null 是正确行为，不是失败。
pass: probe && probe.ok && typeof probe.generatedAt === 'string' && probe.generatedAt.length > 0 && (
  probe.generatedAt > ${JSON.stringify(BUNDLED_GEN)}
    ? cachedGen === probe.generatedAt
    : cachedGen === null
),
}
})()`,
shot: 'd2-real.png',
},
{
name: 'e1-topbar-scroll',
eval: `(async () => {
${H}
const before = topbarGeometry()
window.scrollTo(0, 900)
await sleep(1200)
const after = topbarGeometry()
const navOk = await goTab('usage')
const backOk = await goTab('teams')
return {
before,
after,
navOk,
backOk,
pass: before.innerPaddingTop === '14px' && before.linkLineHeight === '14px' && before.linksAllInt && after.barTop === 0 && after.linksAllInt && navOk === '#/usage' && backOk === '#/teams',
}
})()`,
shot: 'e1-scrolled.png',
},
]
