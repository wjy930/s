/**
 * v1.2.0 滚动掉帧探针（开发工具）：三页签连续滚动的掉帧率。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive-throttled.mjs http://localhost:8001/ verify/out-v120scroll verify/scenario-v120-scroll.mjs
 * 掉帧 = 两帧间隔 > 33.4ms（约丢一帧）；6× 节流下与 v1.1.10（队伍 0% / 使用率 3.7% / 图鉴 0.7%）对比。
 */
const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
// 3 秒内每 120ms 向下滚 260px，同时用 rAF 记帧间隔。
const measureScroll = async (seconds = 3) => {
  const deltas = [];
  let last = performance.now();
  let running = true;
  const tick = (t) => {
    if (!running) return;
    deltas.push(t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const t0 = performance.now();
  const timer = setInterval(() => { window.scrollBy(0, 260); }, 120);
  await sleep(seconds * 1000);
  clearInterval(timer);
  running = false;
  await sleep(100);
  const dropped = deltas.filter((d) => d > 33.4).length;
  const sorted = [...deltas].sort((a, b) => a - b);
  return {
    frames: deltas.length,
    dropped,
    droppedRate: deltas.length ? +(100 * dropped / deltas.length).toFixed(1) : 0,
    medianMs: sorted.length ? +sorted[Math.floor(sorted.length / 2)].toFixed(1) : null,
    maxMs: sorted.length ? +sorted[sorted.length - 1].toFixed(1) : null,
    scrolledTo: Math.round(window.scrollY),
  };
};
`

export const steps = [
  {
    name: 's0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.confirm = () => true;
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { ok: true };
    })()`,
  },
  {
    name: 's1-teams-scroll',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.team-card'));
      if (!ok.ok) return { pass: false, stage: 'no-teams' };
      window.scrollTo(0, 0);
      await sleep(500);
      return { pass: true, ...(await measureScroll(3)) };
    })()`,
  },
  {
    name: 's2-usage-scroll',
    eval: `(async () => {
      ${H}
      await goTab('usage');
      const ok = await waitFor(() => document.querySelector('.usage-row'));
      if (!ok.ok) return { pass: false, stage: 'no-usage' };
      window.scrollTo(0, 0);
      await sleep(500);
      return { pass: true, ...(await measureScroll(3)) };
    })()`,
  },
  {
    name: 's3-dex-scroll',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      const ok = await waitFor(() => document.querySelector('.dex-gen-row[data-gen="1"]'));
      if (!ok.ok) return { pass: false, stage: 'no-gen-list' };
      document.querySelector('.dex-gen-row[data-gen="1"]').click();
      const cells = await waitFor(() => document.querySelectorAll('.dex-cell').length >= 151);
      if (!cells.ok) return { pass: false, stage: 'no-grid' };
      // 先等首屏+接下来两屏的图都解码完，再量滚动（排除图片解码对帧率的干扰）
      await waitFor(() => { const all = [...document.querySelectorAll('.dex-cell img')].slice(0, 36); return all.filter((im) => im.complete && im.naturalWidth > 0).length >= 36 ? true : null; }, 30000);
      window.scrollTo(0, 0);
      await sleep(500);
      return { pass: true, ...(await measureScroll(3)) };
    })()`,
  },
]
