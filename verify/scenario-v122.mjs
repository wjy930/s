/**
 * v1.2.2 回归（开发工具）：弹层打开自动进视野 + 灰白球清晰版。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v122 verify/scenario-v122.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 覆盖：
 * 1. 灰白球清晰版：我的配队 16 空行 × 6 灰白球，naturalWidth 必须是 320
 *    （1.2.1 那张 160 抠图放大是糊的根因），无白框。
 * 2. 弹层打开自动进视野：点计算器任意格子，弹层 + 检索输入框立刻在视口内，
 *    全程不用手动滚动；弹层 inline top/height 与 visualViewport 同步。
 * 3. iOS 键盘模拟（mock visualViewport）：键盘弹起后可见高度 844→500，
 *    弹层跟随缩到 500、检索仍在键盘线上方；键盘收起恢复 844；关闭弹层
 *    后监听解绑。
 * 4. 球图鉴精灵球仍是红白；队伍页队名 14px、队员名 9px 不折行（冒烟）。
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
const inViewport = (r, vh) => r && r.width > 0 && r.top >= -1 && r.bottom <= vh + 1;
const sheetInView = () => {
  const sheet = document.querySelector('.calc-sheet');
  const input = document.querySelector('.calc-sheet .calc-poke-search');
  const overlay = document.querySelector('.sheet-overlay');
  if (!sheet || !input || !overlay) return { ok: false, stage: 'no-sheet' };
  const sr = sheet.getBoundingClientRect();
  const ir = input.getBoundingClientRect();
  return {
    ok: inViewport(sr, innerHeight) && inViewport(ir, innerHeight),
    sheetRect: { top: Math.round(sr.top), bottom: Math.round(sr.bottom) },
    inputRect: { top: Math.round(ir.top), bottom: Math.round(ir.bottom) },
    vh: innerHeight,
    overlayStyle: { top: overlay.style.top, height: overlay.style.height },
    sheetMaxHeight: sheet.style.maxHeight,
    inputInHead: !!input.closest('.calc-sheet-head'),
  };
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
const closeSheet = async () => {
  click('.calc-sheet .calc-sheet-done');
  await sleep(400);
  return !document.querySelector('.calc-sheet');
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
    name: 'v1-grey-crisp',
    eval: `(async () => {
      ${H}
      const opened = await openTeamPanel();
      if (!opened.ok) return { pass: false, stage: 'no-team-panel' };
      const empties = [...document.querySelectorAll('.myteam-empty-row')];
      const firstImg = document.querySelector('.myteam-empty-row img');
      const balls = empties.map((row) => {
        const imgs = [...row.querySelectorAll('img')];
        return {
          n: imgs.length,
          srcs: [...new Set(imgs.map((i) => (i.getAttribute('src') || '').split('/').slice(-1)[0]))],
          widths: [...new Set(imgs.map((i) => i.naturalWidth))],
          loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
        };
      });
      const bgChain = (el, depth = 4) => {
        const out = [];
        let n = el;
        for (let i = 0; i < depth && n; i++) {
          out.push({ cls: (n.className.baseVal ?? n.className ?? '').toString().split(' ').slice(0, 2).join('.'), bg: getComputedStyle(n).backgroundColor });
          n = n.parentElement;
        }
        return out;
      };
      return {
        pass: empties.length === 16 && balls.every((b) => b.n === 6 && b.srcs.length === 1 && b.srcs[0] === 'poke-ball-grey.png' && b.loaded === 6 && b.widths.length === 1 && b.widths[0] === 320),
        emptyRows: empties.length,
        balls: balls.slice(0, 2),
        whiteBox: firstImg ? bgChain(firstImg, 5) : null,
      };
    })()`,
    shot: 'v1-grey-crisp.png',
  },
  {
    name: 'v2-sheet-in-view-coverage',
    eval: `(async () => {
      ${H}
      await openCalcPanel('coverage');
      const cell = document.querySelector('#covSlots .calc-cell');
      if (!cell) return { pass: false, stage: 'no-cell' };
      cell.click();
      await sleep(700);
      const chk = sheetInView();
      const vv = window.visualViewport;
      const closed = await closeSheet();
      return {
        pass: chk.ok && chk.overlayStyle.top === '0px' && chk.overlayStyle.height === vv.height + 'px' && chk.sheetMaxHeight === (vv.height - 24) + 'px' && chk.inputInHead && closed,
        ...chk,
        vvHeight: vv.height,
      };
    })()`,
    shot: 'v2-coverage-inview.png',
  },
  {
    name: 'v3-keyboard-mock',
    eval: `(async () => {
      ${H}
      const desc = Object.getOwnPropertyDescriptor(window, 'visualViewport');
      const configurable = !!desc?.configurable;
      const realVV = window.visualViewport;
      const listeners = { resize: [], scroll: [] };
      const mock = {
        height: 844, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1,
        addEventListener: (t, fn) => { if (listeners[t]) listeners[t].push(fn); },
        removeEventListener: (t, fn) => { const a = listeners[t]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
        dispatchEvent: (e) => { (listeners[e.type] || []).slice().forEach((fn) => fn(e)); return true; },
      };
      let installed = false;
      try {
        Object.defineProperty(window, 'visualViewport', { value: mock, configurable: true });
        installed = window.visualViewport === mock;
      } catch (e) { installed = false; }
      if (!installed) return { pass: false, stage: 'mock-install-failed', configurable };
      try {
        await openCalcPanel('coverage');
        const cell = document.querySelector('#covSlots .calc-cell');
        if (!cell) return { pass: false, stage: 'no-cell' };
        cell.click();
        await sleep(700);
        const overlay = document.querySelector('.sheet-overlay');
        const openSync = overlay && overlay.style.top === '0px' && overlay.style.height === '844px';
        const listenersOn = listeners.resize.length === 1 && listeners.scroll.length === 1;
        const inView0 = sheetInView();
        // 模拟 iOS 键盘弹起：可见高度 844 -> 500（键盘约 344 高）
        mock.height = 500;
        mock.dispatchEvent(new Event('resize'));
        await sleep(400);
        const sheet = document.querySelector('.calc-sheet');
        const input = document.querySelector('.calc-sheet .calc-poke-search');
        const sr = sheet.getBoundingClientRect();
        const ir = input.getBoundingClientRect();
        const kbSync = overlay.style.height === '500px' && sheet.style.maxHeight === '476px';
        const aboveKeyboard = sr.bottom <= 501 && ir.top >= -1 && ir.bottom <= 501;
        // 模拟键盘收起
        mock.height = 844;
        mock.dispatchEvent(new Event('resize'));
        await sleep(400);
        const restored = overlay.style.height === '844px';
        const closed = await closeSheet();
        const listenersOff = listeners.resize.length === 0 && listeners.scroll.length === 0;
        return {
          pass: openSync && listenersOn && inView0.ok && kbSync && aboveKeyboard && restored && closed && listenersOff,
          configurable, openSync, listenersOn, inView0,
          kbSync, aboveKeyboard,
          sheetRectKb: { top: Math.round(sr.top), bottom: Math.round(sr.bottom) },
          inputRectKb: { top: Math.round(ir.top), bottom: Math.round(ir.bottom) },
          restored, closed, listenersOff,
        };
      } finally {
        try { Object.defineProperty(window, 'visualViewport', { value: realVV, configurable: true }); } catch {}
      }
    })()`,
    shot: 'v3-keyboard-mock.png',
  },
  {
    name: 'v4-sheet-in-view-damage-stats',
    eval: `(async () => {
      ${H}
      await openCalcPanel('damage');
      document.querySelector('#dmgSides .calc-cell')?.click();
      await sleep(700);
      const chkDmg = sheetInView();
      await closeSheet();
      await openCalcPanel('stats');
      document.querySelector('#statsPicker .calc-cell')?.click();
      await sleep(700);
      const chkStats = sheetInView();
      await closeSheet();
      return {
        pass: chkDmg.ok && chkStats.ok && chkDmg.inputInHead && chkStats.inputInHead,
        damage: chkDmg, stats: chkStats,
      };
    })()`,
    shot: 'v4-damage-stats-inview.png',
  },
  {
    name: 'v5-sheet-in-view-filled',
    eval: `(async () => {
      ${H}
      await openCalcPanel('coverage');
      // 先填一只，表单变长；再打开弹层，检索仍要在视野内（吸顶 + 内部滚动）
      const cell0 = document.querySelector('#covSlots .calc-cell');
      cell0.click();
      await sleep(700);
      const input = document.querySelector('.calc-sheet .calc-poke-search');
      input.value = '炽焰咆哮虎';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const sug = await waitFor(() => document.querySelector('.calc-sheet .calc-suggest button'));
      if (!sug.ok) return { pass: false, stage: 'no-suggest' };
      document.querySelector('.calc-sheet .calc-suggest button').click();
      await sleep(600);
      click('.calc-sheet .calc-sheet-done');
      await sleep(500);
      // 已填格子再打开
      document.querySelector('#covSlots .calc-cell').click();
      await sleep(700);
      const chk = sheetInView();
      const sheet = document.querySelector('.calc-sheet');
      // 滚到底：检索仍吸顶可见
      sheet.scrollTop = sheet.scrollHeight;
      await sleep(300);
      const chkScrolled = sheetInView();
      await closeSheet();
      return {
        pass: chk.ok && chkScrolled.ok,
        open: chk, scrolled: chkScrolled,
      };
    })()`,
    shot: 'v5-filled-sheet.png',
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
      const formEls = document.querySelectorAll('.team-card .member-form').length;
      return {
        pass: getComputedStyle(h3).fontSize === '14px' && getComputedStyle(h3).fontWeight === '600' && formEls === 0,
        h3Size: getComputedStyle(h3).fontSize,
        formEls,
      };
    })()`,
    shot: 'v7-teams.png',
  },
  {
    name: 'v8-search-debounce',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.teams-list .team-card'));
      if (!ok.ok) return { pass: false, stage: 'no-team-card' };
      let rebuilds = 0;
      const list = document.querySelector('.teams-list');
      const mo = new MutationObserver(() => { rebuilds++; });
      mo.observe(list, { childList: true });
      const input = document.querySelector('.teams-search');
      const t0 = performance.now();
      // 快速打字“皮卡丘”（60ms 一敲，全部落在 200ms 防抖窗口内）
      const type = async (val) => {
        input.value = val;
        input.dispatchEvent(new CompositionEvent('compositionupdate', { data: val }));
        await sleep(60);
      };
      await type('p');
      await type('pi');
      await type('pika');
      input.dispatchEvent(new CompositionEvent('compositionend', { data: '皮卡丘' }));
      input.value = '皮卡丘';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      // 等防抖触发 + 渲染完成
      await sleep(800);
      mo.disconnect();
      // 过滤后首屏图出齐
      let doneAt = null;
      for (let i = 0; i < 40; i++) {
        const imgs = [...document.querySelectorAll('.teams-list .member-sprite')].slice(0, 12);
        if (imgs.length === 12 && imgs.every((im) => im.complete && im.naturalWidth > 0)) { doneAt = Math.round(performance.now() - t0); break; }
        await sleep(250);
      }
      const imgs = [...document.querySelectorAll('.teams-list .member-sprite')];
      return {
        pass: rebuilds === 1 && doneAt !== null && imgs.slice(0, 12).every((im) => im.complete && im.naturalWidth > 0),
        rebuilds, doneAtMs: doneAt,
        filteredCards: document.querySelectorAll('.teams-list .team-card').length,
        first12Loaded: imgs.slice(0, 12).filter((im) => im.complete && im.naturalWidth > 0).length,
      };
    })()`,
    shot: 'v8-search-debounce.png',
  },
  {
    name: 'v9-sw-cache-pikalytics',
    eval: `(async () => {
      ${H}
      const cache = await caches.open('pca-img-v1');
      const keys = await cache.keys();
      const pikaKeys = keys.filter((k) => k.url.includes('pikalytics'));
      const sample = pikaKeys.length ? await cache.match(pikaKeys[0]) : null;
      // Pikalytics 经 SW no-cors 透传缓存，响应是 opaque（status 0、type opaque），
      // 不是 200——能命中缓存条目即证明缓存生效。
      return {
        pass: pikaKeys.length > 0 && !!sample && (sample.status === 200 || sample.type === 'opaque'),
        pikaCached: pikaKeys.length,
        sampleStatus: sample ? sample.status : null,
        sampleType: sample ? sample.type : null,
        sampleUrl: pikaKeys.length ? pikaKeys[0].url.split('/').slice(-1)[0] : null,
      };
    })()`,
  },
  {
    name: 'v9b-reload-fast',
    url: 'http://localhost:8001/',
    waitMs: 6000,
    eval: `(async () => {
      ${H}
      window.confirm = () => true;
      document.querySelector('.changelog-ok')?.click();
      await sleep(500);
      const t0 = performance.now();
      await goTab('teams');
      let doneAt = null;
      for (let i = 0; i < 40; i++) {
        const imgs = [...document.querySelectorAll('.teams-list .member-sprite')].slice(0, 12);
        if (imgs.length === 12 && imgs.every((im) => im.complete && im.naturalWidth > 0)) { doneAt = Math.round(performance.now() - t0); break; }
        await sleep(250);
      }
      const imgs = [...document.querySelectorAll('.teams-list .member-sprite')];
      return {
        pass: doneAt !== null && doneAt < 3000,
        first12Ms: doneAt,
        first12Loaded: imgs.slice(0, 12).filter((im) => im.complete && im.naturalWidth > 0).length,
      };
    })()`,
    shot: 'v9b-reload-fast.png',
  },
  {
    name: 'v10-teams-scroll-images',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.teams-list .team-card'));
      if (!ok.ok) return { pass: false, stage: 'no-team-card' };
      // 清空搜索（v8 留下的“皮卡丘”过滤），回到全量列表
      const input = document.querySelector('.teams-search');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(800);
      const scrollProbe = async (px) => {
        const frames = [];
        let last = performance.now();
        let rafId;
        const loop = (t) => { frames.push(t - last); last = t; rafId = requestAnimationFrame(loop); };
        rafId = requestAnimationFrame(loop);
        window.scrollTo(0, window.scrollY + px);
        await sleep(1200);
        cancelAnimationFrame(rafId);
        const dropped = frames.filter((d) => d > 34).length;
        return { frames: frames.length, dropped, droppedRate: frames.length ? +(100 * dropped / frames.length).toFixed(1) : 0 };
      };
      const imgState = () => {
        const imgs = [...document.querySelectorAll('.teams-list .member-sprite')];
        return {
          total: imgs.length,
          loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
          failed: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
          pending: imgs.filter((i) => !i.complete).length,
        };
      };
      const p1 = await scrollProbe(2000);
      const s1 = imgState();
      const p2 = await scrollProbe(2500);
      const s2 = imgState();
      await sleep(3000);
      const s3 = imgState();
      return {
        pass: s3.failed === 0 && s3.loaded > s1.loaded && p1.droppedRate < 10 && p2.droppedRate < 10,
        scroll1: p1, scroll2: p2, afterScroll1: s1, afterScroll2: s2, settled: s3,
      };
    })()`,
    shot: 'v10-scroll-images.png',
  },
]
