/**
 * v1.1.10 任务 F 测量（开发工具）：图鉴网格首开 + 网格→详情跳转分步骤耗时。
 * 6× 节流下跑（drive-throttled.mjs），390px 下跑（drive.mjs）各一次，数字分开列。
 * 桌面 Chrome 只能近似低端机，复现不了 iOS Safari 的真实解码与 SW 行为——
 * 结论里写清这个局限，最终以用户真机为准。
 *
 * 用法：
 *   RELAY_PORT=18081 node verify/drive.mjs http://localhost:8001/ verify/out-v110f-390 verify/scenario-v110f.mjs
 *   RELAY_PORT=18081 node verify/drive-throttled.mjs http://localhost:8001/ verify/out-v110f-6x verify/scenario-v110f.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 *
 * 测点：网格冷开（首屏 18 张原画就绪）、详情冷开（皮卡丘 1 形态：点按→加载态→
 * 详情可看 + PokeAPI 请求拆解 + 原画 + 长任务）、详情重复开（detailCache 命中）、
 * 详情冷开（阿尔宙斯 18 形态：4 并发限流下的分批成本）、网格热开（SW 图片缓存）。
 */
const F = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(2500); return location.hash; };
const waitFor = async (fn, timeoutMs = 30000, intervalMs = 100) => {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return { ok: true, ms: Math.round(performance.now() - t0), value: v };
    await sleep(intervalMs);
  }
  return { ok: false, ms: Math.round(performance.now() - t0), value: null };
};
const resStats = (t0, pred) => {
  const list = performance.getEntriesByType('resource').filter((e) => e.startTime >= t0 && pred(e));
  const durs = list.map((e) => Math.round(e.duration)).sort((a, b) => a - b);
  const bytes = list.reduce((s, e) => s + (e.transferSize || 0), 0);
  return {
    count: list.length,
    medianMs: durs.length ? durs[Math.floor(durs.length / 2)] : null,
    maxMs: durs.length ? durs[durs.length - 1] : null,
    sumMs: durs.reduce((a, b) => a + b, 0),
    totalBytes: bytes,
  };
};
// 每步开头清资源计时：只量本步的新请求，不被前面步骤的条目淹没。
const clearRes = () => { try { performance.clearResourceTimings() } catch {} };
// 详情大图就绪：容器出现不等于图出来了，等 img complete 且有宽高。
const waitDetailImg = async (timeoutMs = 30000) => {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    const im = document.querySelector('.dex-detail-art img');
    if (im && im.complete && im.naturalWidth > 0) return { ok: true, ms: Math.round(performance.now() - t0), src: im.currentSrc || im.src };
    await sleep(100);
  }
  const im = document.querySelector('.dex-detail-art img');
  return { ok: false, ms: Math.round(performance.now() - t0), src: im ? (im.currentSrc || im.src) : null };
};
const ltStats = (t0) => {
  const list = (window.__longtasks || []).filter((e) => e.start >= t0);
  return { count: list.length, totalMs: list.reduce((s, e) => s + e.dur, 0), maxMs: list.reduce((m, e) => Math.max(m, e.dur), 0) };
};
`

export const steps = [
  {
    name: 'f0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.__longtasks = []
      try {
        const po = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) window.__longtasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) })
        })
        po.observe({ entryTypes: ['longtask'] })
        window.__ltOk = true
      } catch (e) { window.__ltOk = false }
      // 资源计时默认缓冲只有 150 条，网格 151 张图就塞满了，后面的详情
      // 请求记不下来；调大缓冲，每步开头再清一次，只量本步的请求。
      try { performance.setResourceTimingBufferSize(2000) } catch {}
      document.querySelector('.changelog-ok')?.click()
      await new Promise((r) => setTimeout(r, 500))
      return { swController: !!navigator.serviceWorker.controller, ltOk: window.__ltOk === true }
    })()`,
  },
  {
    name: 'f1-grid-cold',
    eval: `(async () => {
      ${F}
      clearRes()
      await goTab('dex')
      const listOk = await waitFor(() => document.querySelector('.dex-gen-row[data-gen="1"]'))
      if (!listOk.ok) return { pass: false, stage: 'gen-list' }
      // 从点世代开始计（旧口径含 goTab 的 2500ms 固定等待，会把 250ms 级的
      // 真实渲染埋进 2760ms 里，优化前后看不出差别）。
      const t0 = performance.now()
      click('.dex-gen-row[data-gen="1"]')
      const cells = await waitFor(() => { const n = document.querySelectorAll('.dex-cell').length; return n >= 151 ? n : null })
      const tCells = Math.round(performance.now() - t0)
      const imgs = await waitFor(() => {
        const all = [...document.querySelectorAll('.dex-cell img')].slice(0, 18)
        const done = all.filter((im) => im.complete && im.naturalWidth > 0).length
        return done >= 18 ? done : null
      })
      const tImgs = Math.round(performance.now() - t0)
      const art = resStats(t0, (e) => e.name.includes('official-artwork') && e.initiatorType === 'img')
      return {
        tCellsMs: tCells, cellsOk: cells.ok, tImgs18Ms: tImgs, imgsOk: imgs.ok,
        artImg: art, lt: ltStats(t0), swController: !!navigator.serviceWorker.controller,
        pass: cells.ok && imgs.ok,
      }
    })()`,
    shot: 'f1-grid-cold.png',
  },
  {
    name: 'f2-detail-pikachu-cold',
    eval: `(async () => {
      ${F}
      clearRes()
      const t0 = performance.now()
      click('.dex-cell[data-id="25"]')
      const loading = await waitFor(() => document.querySelector('.dex-loading'), 5000)
      const tLoading = Math.round(performance.now() - t0)
      const art = await waitFor(() => document.querySelector('.dex-detail-art'), 30000)
      const tArt = Math.round(performance.now() - t0)
      const imgReady = await waitDetailImg()
      const tImgReady = Math.round(performance.now() - t0)
      const rows = document.querySelectorAll('.dex-move-list button').length
      const groups = document.querySelectorAll('.dex-learnset-group').length
      const api = resStats(t0, (e) => e.name.includes('pokeapi.co/api/v2/'))
      const artImg = resStats(t0, (e) => e.name.includes('official-artwork') && e.initiatorType === 'img')
      const pokeReqs = performance.getEntriesByType('resource')
        .filter((e) => e.startTime >= t0 && e.name.includes('pokeapi.co/api/v2/'))
        .map((e) => ({ url: e.name.replace('https://pokeapi.co/api/v2/', ''), ms: Math.round(e.duration) }))
      return {
        tLoadingMs: tLoading, loadingOk: loading.ok, tArtMs: tArt, artOk: art.ok,
        tImgReadyMs: tImgReady, imgReadyOk: imgReady.ok, imgSrc: imgReady.src,
        learnsetRows: rows, learnsetGroups: groups, api, artImg, pokeReqs, lt: ltStats(t0),
        pass: art.ok && imgReady.ok,
      }
    })()`,
    shot: 'f2-pikachu.png',
  },
  {
    name: 'f3-detail-pikachu-repeat',
    eval: `(async () => {
      ${F}
      click('#dexFab')
      const cells = await waitFor(() => document.querySelectorAll('.dex-cell').length >= 151)
      if (!cells.ok) return { pass: false, stage: 'back-grid' }
      clearRes()
      const t0 = performance.now()
      click('.dex-cell[data-id="25"]')
      const art = await waitFor(() => document.querySelector('.dex-detail-art'), 10000)
      const tArt = Math.round(performance.now() - t0)
      const imgReady = await waitDetailImg(10000)
      const tImgReady = Math.round(performance.now() - t0)
      const artImg = resStats(t0, (e) => e.name.includes('official-artwork') && e.initiatorType === 'img')
      const api = resStats(t0, (e) => e.name.includes('pokeapi.co/api/v2/'))
      return {
        tArtMs: tArt, artOk: art.ok, tImgReadyMs: tImgReady, imgReadyOk: imgReady.ok,
        artImg, api, lt: ltStats(t0),
        pass: art.ok && imgReady.ok,
      }
    })()`,
  },
  {
    name: 'f4-detail-arceus-cold',
    eval: `(async () => {
      ${F}
      click('#dexFab')
      await waitFor(() => document.querySelectorAll('.dex-cell').length >= 151)
      click('#dexFab')
      const gen4 = await waitFor(() => document.querySelector('.dex-gen-row[data-gen="4"]'))
      if (!gen4.ok) return { pass: false, stage: 'gen-list' }
      click('.dex-gen-row[data-gen="4"]')
      const cells = await waitFor(() => document.querySelectorAll('.dex-cell').length >= 107)
      if (!cells.ok) return { pass: false, stage: 'gen4-grid' }
      clearRes()
      const t0 = performance.now()
      click('.dex-cell[data-id="493"]')
      const loading = await waitFor(() => document.querySelector('.dex-loading'), 5000)
      const tLoading = Math.round(performance.now() - t0)
      const art = await waitFor(() => document.querySelector('.dex-detail-art'), 30000)
      const tArt = Math.round(performance.now() - t0)
      const imgReady = await waitDetailImg()
      const tImgReady = Math.round(performance.now() - t0)
      const rows = document.querySelectorAll('.dex-move-list button').length
      const groups = document.querySelectorAll('.dex-learnset-group').length
      const api = resStats(t0, (e) => e.name.includes('pokeapi.co/api/v2/'))
      const artImg = resStats(t0, (e) => e.name.includes('official-artwork') && e.initiatorType === 'img')
      const pokeReqs = performance.getEntriesByType('resource')
        .filter((e) => e.startTime >= t0 && e.name.includes('pokeapi.co/api/v2/'))
        .map((e) => ({ url: e.name.replace('https://pokeapi.co/api/v2/', ''), ms: Math.round(e.duration) }))
      const varietyCount = pokeReqs.filter((r) => r.url.startsWith('pokemon/')).length
      return {
        tLoadingMs: tLoading, loadingOk: loading.ok, tArtMs: tArt, artOk: art.ok,
        tImgReadyMs: tImgReady, imgReadyOk: imgReady.ok, imgSrc: imgReady.src,
        learnsetRows: rows, learnsetGroups: groups, api, artImg, pokeReqs,
        varietyCount, lt: ltStats(t0),
        pass: art.ok && imgReady.ok,
      }
    })()`,
    shot: 'f4-arceus.png',
  },
  {
    name: 'f5-grid-warm',
    eval: `(async () => {
      ${F}
      click('#dexFab')
      await waitFor(() => document.querySelectorAll('.dex-cell').length >= 107)
      click('#dexFab')
      await waitFor(() => document.querySelector('.dex-gen-row[data-gen="1"]'))
      clearRes()
      const t0 = performance.now()
      click('.dex-gen-row[data-gen="1"]')
      const cells = await waitFor(() => document.querySelectorAll('.dex-cell').length >= 151)
      const tCells = Math.round(performance.now() - t0)
      const imgs = await waitFor(() => {
        const all = [...document.querySelectorAll('.dex-cell img')].slice(0, 18)
        const done = all.filter((im) => im.complete && im.naturalWidth > 0).length
        return done >= 18 ? done : null
      })
      const tImgs = Math.round(performance.now() - t0)
      const art = resStats(t0, (e) => e.name.includes('official-artwork') && e.initiatorType === 'img')
      return {
        tCellsMs: tCells, cellsOk: cells.ok, tImgs18Ms: tImgs, imgsOk: imgs.ok,
        artImg: art, lt: ltStats(t0),
        pass: cells.ok && imgs.ok,
      }
    })()`,
    shot: 'f5-grid-warm.png',
  },
]

