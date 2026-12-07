/**
 * v1.2.6 回归（开发工具）：图鉴详情三修——形态 404、冷详情慢、重进跳位置。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive-throttled.mjs http://localhost:8001/ verify/out-v126 verify/scenario-v126.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 桩：作者的话读请求走桩（空文档→404，不弹作者弹窗，不碰线上数据）。
 *
 * 覆盖：
 * 1. 米立龙三种形态：队伍跳转（挺直）能打开且选中挺直的样子；形态行
 *    切到弯曲/下垂也正常；6 个形态按钮全在。
 * 2. 同类 A 组（形态是宝可梦条目、不是物种）：洛托姆-加热/清洗、
 *    低调的样子铝钢桥龙、永恒花叶蒂、暮黄鬃岩狼人，队伍跳转打开且选对形态。
 * 3. 同类 B 组（App 简写）：雌性巴斯卡巨鱼、雌性爱管侍、帕底亚水澜
 *    样子肯泰罗，队伍跳转打开且选对形态。
 * 4. 地区形态不受影响：洗翠风速狗、阿罗拉九尾仍按独立物种打开。
 * 5. 冷详情更快：皮卡丘首屏 < 900ms（v1.2.5 三次 899/1072/1168），
 *    阿尔宙斯首屏 < 700ms（v1.2.5 三次 454/584/502）。
 * 6. 磁盘缓存：看过的宝可梦重进（跨加载）直接从本机缓存出，首屏 < 400ms，
 *    localStorage 里有该物种的详情缓存。
 * 7. 重进详情回顶部：网格滚到底点开 → 展开招式/特性 → 回网格 → 再点
 *    同一只，scrollY 回 0，招式/特性卡都不残留；网格滚动恢复仍在。
 * 8. 招式展开/收起正常；形态切换后仍恢复之前展开的招式（既有行为）。
 */
export const inject = `(() => {
  try { localStorage.setItem('pca:test-author-message', '') } catch {}
  const ORIG_FETCH = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (typeof url === 'string' && url.includes('/collections/author_message/documents/author-words')) {
      return new Response(JSON.stringify({ error: { code: 'DATABASE_DOCUMENT_NOT_EXIST' } }), { status: 404, headers: { 'content-type': 'application/json' } })
    }
    return ORIG_FETCH(input, init)
  }
})()`

const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(2500); return location.hash; };
const waitFor = async (fn, timeoutMs = 30000, intervalMs = 100) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return { ok: true, ms: Date.now() - t0, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, ms: Date.now() - t0, value: null };
};
const detailState = () => {
  const activeForm = [...document.querySelectorAll('[data-form]')].find((b) => !b.classList.contains('secondary'));
  return {
    hasArt: !!document.querySelector('.dex-detail-art'),
    err: document.querySelector('.dex-error')?.textContent?.slice(0, 160) ?? null,
    title: document.querySelector('.dex-detail-info h2')?.textContent ?? null,
    activeFormKey: activeForm?.dataset.form ?? null,
    activeFormLabel: activeForm?.textContent ?? null,
    formsCount: document.querySelectorAll('[data-form]').length,
  };
};
const jumpFromTeams = async (searchZh, jumpSpecies) => {
  await goTab('teams');
  const ok = await waitFor(() => document.querySelector('.teams-search'));
  if (!ok.ok) return { pass: false, stage: 'no-teams-search' };
  const input = document.querySelector('.teams-search');
  input.value = searchZh;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  // 子序列搜索可能命中几十支队伍：芯片不在第一页（分页 30）时点“显示更多”翻页找
  let chip = null;
  for (let i = 0; i < 6; i++) {
    chip = await waitFor(() => document.querySelector('[data-jump-species="' + jumpSpecies + '"]'), 3000);
    if (chip.ok) break;
    const more = document.querySelector('[data-show-more]');
    if (!more) break;
    more.click();
    await sleep(800);
  }
  if (!chip || !chip.ok) return { pass: false, stage: 'no-chip', jumpSpecies };
  const t0 = performance.now();
  document.querySelector('[data-jump-species="' + jumpSpecies + '"]').click();
  const painted = await waitFor(() => document.querySelector('.dex-detail-art') || document.querySelector('.dex-error'), 30000);
  await sleep(1200);
  return { ...detailState(), ms: Math.round(performance.now() - t0), painted: painted.ok };
};
const openViaSearch = async (name, id) => {
  await goTab('dex');
  const ok = await waitFor(() => document.querySelector('#dexSearch'));
  if (!ok.ok) return { pass: false, stage: 'no-search' };
  const input = document.querySelector('#dexSearch');
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const sug = await waitFor(() => document.querySelector('.dex-suggest button[data-id="' + id + '"]'));
  if (!sug.ok) return { pass: false, stage: 'no-suggest', name };
  const t0 = performance.now();
  document.querySelector('.dex-suggest button[data-id="' + id + '"]').click();
  const painted = await waitFor(() => document.querySelector('.dex-detail-art'));
  const firstPaintMs = painted.ok ? Math.round(performance.now() - t0) : null;
  // 等形态按钮数稳定（第二阶段补齐后才算全）
  let formsCount = document.querySelectorAll('[data-form]').length;
  let stable = 0;
  for (let i = 0; i < 60 && stable < 4; i++) {
    await sleep(250);
    const n = document.querySelectorAll('[data-form]').length;
    if (n === formsCount) stable++;
    else { formsCount = n; stable = 0; }
  }
  return { ...detailState(), firstPaintMs, pass: painted.ok };
};
`

export const steps = [
  {
    name: 'v0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      ${H}
      window.confirm = () => true;
      document.querySelector('.changelog-ok')?.click();
      await sleep(500);
      return { ok: true };
    })()`,
  },
  {
    name: 'v1-tatsugiri-three-forms',
    eval: `(async () => {
      ${H}
      const jump = await jumpFromTeams('米立龙', 'Tatsugiri Stretchy');
      if (!jump.hasArt) return { pass: false, stage: 'stretchy-not-open', ...jump };
      // 形态行切到弯曲 / 下垂
      const clickForm = async (key) => {
        const btn = document.querySelector('[data-form="' + key + '"]');
        if (!btn) return { found: false, key };
        btn.click();
        await sleep(700);
        return { found: true, ...detailState() };
      };
      const curly = await clickForm('tatsugiri-curly');
      const droopy = await clickForm('tatsugiri-droopy');
      const back = await clickForm('tatsugiri-stretchy');
      return {
        pass: jump.activeFormKey === 'tatsugiri-stretchy' && jump.formsCount === 6 &&
          curly.activeFormKey === 'tatsugiri-curly' && droopy.activeFormKey === 'tatsugiri-droopy' &&
          back.activeFormKey === 'tatsugiri-stretchy' && !jump.err,
        jump, curly, droopy, back,
      };
    })()`,
    shot: 'v1-tatsugiri.png',
  },
  {
    name: 'v2-group-a',
    eval: `(async () => {
      ${H}
      const cases = [
        ['洛托姆', 'Rotom Heat', 'rotom-heat'],
        ['洛托姆', 'Rotom Wash', 'rotom-wash'],
        ['颤弦蝾螈', 'Toxtricity Low Key', 'toxtricity-low-key'],
        ['鬃岩狼人', 'Lycanroc Dusk', 'lycanroc-dusk'],
      ];
      const out = [];
      for (const [zh, species, form] of cases) {
        const r = await jumpFromTeams(zh, species);
        out.push({ species, pass: r.hasArt && r.activeFormKey === form && !r.err, activeFormKey: r.activeFormKey, title: r.title, err: r.err });
        // 回队伍页继续测下一个
        click('#dexFab');
        await sleep(1200);
      }
      // 永恒花叶蒂：线上队伍数据同步后已无此队员（脏数据队被洗掉），改走图鉴内
      // 形态行——开花叶蒂详情，点 floette-eternal 形态钮，应选中且无报错
      const floette = await openViaSearch('花叶蒂', 670);
      let floetteEternal = { pass: false, stage: 'not-open', ...floette };
      if (floette.pass) {
        const btn = document.querySelector('[data-form="floette-eternal"]');
        if (btn) {
          btn.click();
          await sleep(700);
          const s = detailState();
          floetteEternal = { species: 'Floette-Eternal', pass: s.hasArt && s.activeFormKey === 'floette-eternal' && !s.err, activeFormKey: s.activeFormKey, title: s.title, err: s.err };
        } else {
          floetteEternal = { species: 'Floette-Eternal', pass: false, stage: 'no-eternal-form-btn', formsCount: floette.formsCount };
        }
      }
      out.push(floetteEternal);
      return { pass: out.every((o) => o.pass), out };
    })()`,
  },
  {
    name: 'v3-group-b',
    eval: `(async () => {
      ${H}
      const cases = [
        ['幽尾玄鱼', 'Basculegion Female', 'basculegion-female'],
        ['爱管侍', 'Indeedee Female', 'indeedee-female'],
        ['肯泰罗', 'Tauros Paldea Aqua', 'tauros-paldea-aqua-breed'],
      ];
      const out = [];
      for (const [zh, species, form] of cases) {
        const r = await jumpFromTeams(zh, species);
        out.push({ species, pass: r.hasArt && r.activeFormKey === form && !r.err, activeFormKey: r.activeFormKey, title: r.title, err: r.err });
        click('#dexFab');
        await sleep(1200);
      }
      return { pass: out.every((o) => o.pass), out };
    })()`,
  },
  {
    name: 'v4-regional-untouched',
    eval: `(async () => {
      ${H}
      const cases = [
        ['风速狗', 'Arcanine Hisui', 'arcanine-hisui'],
        ['九尾', 'Ninetales Alola', 'ninetales-alola'],
      ];
      const out = [];
      for (const [zh, species, form] of cases) {
        const r = await jumpFromTeams(zh, species);
        out.push({ species, pass: r.hasArt && r.activeFormKey === form && !r.err, activeFormKey: r.activeFormKey, title: r.title, err: r.err });
        click('#dexFab');
        await sleep(1200);
      }
      return { pass: out.every((o) => o.pass), out };
    })()`,
  },
  {
    name: 'v5-cold-faster',
    eval: `(async () => {
      ${H}
      const pika = await openViaSearch('皮卡丘', 25);
      const arceus = await openViaSearch('阿尔宙斯', 493);
      return {
        pass: pika.pass && pika.firstPaintMs !== null && pika.firstPaintMs < 900 &&
          arceus.pass && arceus.firstPaintMs !== null && arceus.firstPaintMs < 700 &&
          pika.formsCount === 17 && arceus.formsCount === 19,
        pikaFirstPaintMs: pika.firstPaintMs, pikaForms: pika.formsCount,
        arceusFirstPaintMs: arceus.firstPaintMs, arceusForms: arceus.formsCount,
      };
    })()`,
  },
  {
    name: 'v6a-reload',
    eval: `(() => { location.reload(); return 'reloading' })()`,
  },
  {
    name: 'v6-disk-cache-reopen',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      document.querySelector('.changelog-ok')?.click();
      await sleep(500);
      // 皮卡丘在 v5 已打开过（跨加载）：磁盘里应有它的详情；再打开应直接出
      const diskReady = await waitFor(() => {
        try {
          const raw = localStorage.getItem('pca:dex-detail-cache:v1');
          if (!raw) return false;
          return !!JSON.parse(raw)['pikachu'];
        } catch { return false; }
      }, 10000);
      const diskKeys = (() => {
        try { return Object.keys(JSON.parse(localStorage.getItem('pca:dex-detail-cache:v1') || '{}')).length; }
        catch { return -1; }
      })();
      const r = await openViaSearch('皮卡丘', 25);
      return { pass: diskReady.ok && r.pass && r.firstPaintMs !== null && r.firstPaintMs < 400, diskReady: diskReady.ok, diskKeys, firstPaintMs: r.firstPaintMs };
    })()`,
  },
  {
    name: 'v7-reopen-scroll-top',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      await waitFor(() => document.querySelector('.dex-gen-row[data-gen="1"]'));
      document.querySelector('.dex-gen-row[data-gen="1"]').click();
      await waitFor(() => document.querySelector('.dex-cell[data-id="25"]'));
      await sleep(800);
      window.scrollTo(0, 2500);
      await sleep(300);
      document.querySelector('.dex-cell[data-id="25"]').click();
      const painted = await waitFor(() => document.querySelector('.dex-detail-art'));
      const scrollYAfterOpen = Math.round(window.scrollY);
      const moveBtn = document.querySelector('[data-move]');
      let moveExpanded = false;
      if (moveBtn) { moveBtn.click(); const w = await waitFor(() => document.querySelector('#dexMoveDetail')); moveExpanded = w.ok; await sleep(600); }
      const abBtn = document.querySelector('[data-ability]');
      let abilityExpanded = false;
      if (abBtn) { abBtn.click(); const w = await waitFor(() => document.querySelector('#dexAbilityDetail')); abilityExpanded = w.ok; await sleep(600); }
      click('#dexFab');
      const backToGrid = await waitFor(() => document.querySelector('.dex-cell[data-id="25"]'));
      await sleep(800);
      const gridScrollYAfterBack = Math.round(window.scrollY);
      window.scrollTo(0, 2500);
      await sleep(300);
      document.querySelector('.dex-cell[data-id="25"]').click();
      const painted2 = await waitFor(() => document.querySelector('.dex-detail-art'));
      await sleep(800);
      return {
        pass: painted.ok && painted2.ok && moveExpanded && abilityExpanded &&
          scrollYAfterOpen === 0 && backToGrid.ok && gridScrollYAfterBack === 2500 &&
          Math.round(window.scrollY) === 0 &&
          !document.querySelector('#dexMoveDetail') && !document.querySelector('#dexAbilityDetail'),
        scrollYAfterOpen, moveExpanded, abilityExpanded,
        backToGrid: backToGrid.ok, gridScrollYAfterBack,
        scrollYAfterReopen: Math.round(window.scrollY),
        moveDetailStillThere: !!document.querySelector('#dexMoveDetail'),
        abilityDetailStillThere: !!document.querySelector('#dexAbilityDetail'),
      };
    })()`,
    shot: 'v7-reopen.png',
  },
  {
    name: 'v8-move-toggle-and-form-restore',
    eval: `(async () => {
      ${H}
      // 当前仍在皮卡丘详情页（v7 末尾）：点招式展开，再点收起
      const moveBtn = document.querySelector('[data-move]');
      if (!moveBtn) return { pass: false, stage: 'no-move-btn' };
      const moveEn = moveBtn.dataset.move;
      moveBtn.click();
      const expanded = await waitFor(() => document.querySelector('#dexMoveDetail'));
      moveBtn.click();
      await sleep(400);
      const collapsed = !document.querySelector('#dexMoveDetail');
      // 再展开一次，切形态（第二个形态按钮），应恢复展开的招式（既有行为）
      moveBtn.click();
      const expanded2 = await waitFor(() => document.querySelector('#dexMoveDetail'));
      const formBtns = [...document.querySelectorAll('[data-form]')];
      const otherFormBtn = formBtns.find((b) => b.classList.contains('secondary'));
      let restoredAfterFormSwitch = null;
      let switchedTo = null;
      if (otherFormBtn) {
        switchedTo = otherFormBtn.dataset.form;
        otherFormBtn.click();
        await sleep(800);
        restoredAfterFormSwitch = !!document.querySelector('#dexMoveDetail');
      }
      return {
        pass: expanded.ok && collapsed && expanded2.ok && restoredAfterFormSwitch === true,
        moveEn, expanded: expanded.ok, collapsed, expanded2: expanded2.ok, switchedTo, restoredAfterFormSwitch,
      };
    })()`,
  },
]
