/**
 * v1.2.0 回归（开发工具）：我的配队重做 + 导入队伍图 + 计算器重做 + 白框 + 滚动恢复。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v120 verify/scenario-v120.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 覆盖：队伍页无我的配队入口 + h3 13px + 队员 chip 只有图；计算器队伍编辑面板
 * = 我的配队（空/半满/填满三态、编辑器、队伍码导入、Showdown 粘贴导入含双超级进化）；
 * 玩家上传队伍主列表 6 图；计算器各面板格子 + 弹层选角；联防表 2 列、无「最怕」、
 * typePill 徽标、顶部 ×4 行；高清红白球；灰条 #ececef；无白框（计算背景色链）；
 * 球图鉴高清球；队伍页返回定位 delta=0。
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
const chipStates = (root) => [...root.querySelectorAll('.member-chip, .calc-cell')].map((chip) => {
  const img = chip.querySelector('img');
  return {
    hasImg: !!img, img: imgState(img),
    text: (chip.textContent || '').trim(),
    hasNameEl: !!chip.querySelector('.member-name, .member-form'),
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
const openCalcPanel = async (panel) => {
  await goTab('calculator');
  click('.calc-subnav button[data-panel="' + panel + '"]');
  await sleep(800);
};
const openTeamPanel = async () => {
  await openCalcPanel('team');
  return waitFor(() => document.querySelector('#mySearch'));
};
// 弹层选角：点开第 idx 个格子 → 搜名字 → 点第一条联想 → 点完成。
const pickViaSheet = async (cellListSel, idx, name) => {
  const cell = document.querySelectorAll(cellListSel)[idx];
  if (!cell) return { ok: false, stage: 'no-cell' };
  cell.click();
  await sleep(700);
  const input = document.querySelector('.calc-sheet .calc-poke-search');
  if (!input) return { ok: false, stage: 'no-sheet-input' };
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const sug = await waitFor(() => document.querySelector('.calc-sheet .calc-suggest button'));
  if (!sug.ok) return { ok: false, stage: 'no-suggest' };
  document.querySelector('.calc-sheet .calc-suggest button').click();
  await sleep(600);
  click('.calc-sheet .calc-sheet-done');
  await sleep(500);
  return { ok: true };
};
const PASTE_6 = [
  'Regidrago @ Life Orb', 'Ability: Dragon\\'s Maw', 'EVs: 252 HP / 252 SpA / 4 SpD', 'Timid Nature', '- Draco Meteor', '- Dragon Pulse', '- Earth Power', '- Protect', '',
  'Zangoose @ Toxic Orb', 'Ability: Toxic Boost', 'EVs: 252 Atk / 4 SpD / 252 Spe', 'Jolly Nature', '- Facade', '- Close Combat', '- Knock Off', '- Protect', '',
  'Armarouge @ Weakness Policy', 'Ability: Flash Fire', 'EVs: 252 HP / 252 SpA / 4 SpD', 'Modest Nature', '- Armor Cannon', '- Expanding Force', '- Aura Sphere', '- Protect', '',
  'Indeedee @ Psychic Seed', 'Ability: Psychic Surge', 'EVs: 252 HP / 252 Def / 4 SpD', 'Bold Nature', '- Follow Me', '- Helping Hand', '- Psychic', '- Protect', '',
  'Golisopod-Mega @ Golisopodite', 'Ability: Emergency Exit', 'EVs: 252 HP / 252 Atk / 4 Def', 'Adamant Nature', '- First Impression', '- Liquidation', '- Leech Life', '- Protect', '',
  'Salamence-Mega @ Salamencite', 'Ability: Intimidate', 'EVs: 252 Atk / 4 SpD / 252 Spe', 'Jolly Nature', '- Double-Edge', '- Earthquake', '- Dragon Claw', '- Protect',
].join('\\n');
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
    name: 'v1-teams-page',
    eval: `(async () => {
      ${H}
      await goTab('teams');
      const ok = await waitFor(() => document.querySelector('.team-card'));
      if (!ok.ok) return { pass: false, stage: 'no-team-card' };
      const h3 = document.querySelector('.team-card h3');
      const h3Size = h3 ? getComputedStyle(h3).fontSize : null;
      const h3Weight = h3 ? getComputedStyle(h3).fontWeight : null;
      const card = document.querySelector('.team-card');
      const bar = card.querySelector('.team-members');
      const chips = chipStates(card);
      const myTeamsEntry = !!document.querySelector('[data-my-teams]');
      return {
        pass: !myTeamsEntry && h3Size === '13px' && chips.every((c) => c.hasImg && !c.hasNameEl && c.text === ''),
        myTeamsEntry, h3Size, h3Weight,
        barBg: bar ? getComputedStyle(bar).backgroundColor : null,
        chips: chips.slice(0, 6),
        nameEls: card.querySelectorAll('.member-name, .member-form').length,
      };
    })()`,
    shot: 'v1-teams.png',
  },
  {
    name: 'v2-team-panel-empty',
    eval: `(async () => {
      ${H}
      const opened = await openTeamPanel();
      if (!opened.ok) return { pass: false, stage: 'no-team-panel' };
      const empties = [...document.querySelectorAll('.myteam-empty-row')];
      const balls = empties.map((row) => {
        const imgs = [...row.querySelectorAll('img')];
        return { n: imgs.length, srcs: [...new Set(imgs.map((i) => (i.getAttribute('src') || '').split('/').slice(-1)[0]))] };
      });
      const cards = document.querySelectorAll('.myteam-card').length;
      const hasLoadBtn = !!document.querySelector('.calc-load-btn');
      const hints = (document.querySelector('#teamPanelHost')?.textContent.match(/先在上方搜索/g) || []).length;
      return {
        pass: empties.length === 16 && cards === 0 && balls.every((b) => b.n === 6 && b.srcs.includes('poke-ball-sv.png')) && !hasLoadBtn && hints === 0,
        emptyRows: empties.length, cards, balls: balls.slice(0, 2), hasLoadBtn, hints,
      };
    })()`,
    shot: 'v2-team-empty.png',
  },
  {
    name: 'v3-code-import',
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#myCode');
      input.value = '4XPNQA9CK0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myCodeBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return msg.includes('已导入') ? msg : null;
      });
      if (!done.ok) return { pass: false, stage: 'no-import-msg' };
      await sleep(2500);
      const card = document.querySelector('.myteam-card');
      if (!card) return { pass: false, stage: 'no-card-after-import' };
      const chips = chipStates(card);
      const loaded = chips.filter((c) => c.img && c.img.complete && c.img.naturalWidth > 0).length;
      // 复制/删除按钮不得压在图上：取最后一只图的 rect 与两个图标按钮的 rect 比对
      const imgs = [...card.querySelectorAll('.team-members img')];
      const lastImg = imgs[imgs.length - 1]?.getBoundingClientRect();
      const btns = [...card.querySelectorAll('.myteam-iconbtn')].map((b) => b.getBoundingClientRect());
      const overlap = lastImg && btns.some((r) => !(r.right < lastImg.left || r.left > lastImg.right || r.bottom < lastImg.top || r.top > lastImg.bottom));
      const nameEl = card.querySelector('.myteam-card-name');
      const nameSize = nameEl ? getComputedStyle(nameEl).fontSize : null;
      const bar = card.querySelector('.team-members');
      return {
        pass: loaded === 6 && !overlap && nameSize === '12px' && chips.every((c) => !c.hasNameEl && c.text === ''),
        msg: done.value, count: document.querySelector('#myCount')?.textContent ?? '',
        loaded, chips, overlap, nameSize,
        barBg: bar ? getComputedStyle(bar).backgroundColor : null,
        stored: myTeams().map((t) => ({ title: t.title, n: t.members.filter(Boolean).length })),
      };
    })()`,
    shot: 'v3-code-import.png',
  },
  {
    name: 'v4-paste-import',
    eval: `(async () => {
      ${H}
      click('#myPasteToggle');
      await sleep(300);
      const ta = document.querySelector('#myPaste');
      ta.value = PASTE_6;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myPasteBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return /已导入 \\d+ 只/.test(msg) ? msg : null;
      });
      if (!done.ok) return { pass: false, stage: 'no-paste-msg' };
      await sleep(2500);
      const cards = [...document.querySelectorAll('.myteam-card')];
      const card = cards[cards.length - 1];
      const chips = chipStates(card);
      const loaded = chips.filter((c) => c.img && c.img.complete && c.img.naturalWidth > 0).length;
      return {
        pass: loaded === 6, msg: done.value, cards: cards.length, loaded, chips,
        stored: myTeams().map((t) => ({ title: t.title, n: t.members.filter(Boolean).length })),
      };
    })()`,
    shot: 'v4-paste-import.png',
  },
  {
    name: 'v5-editor',
    eval: `(async () => {
      ${H}
      const card = document.querySelector('.myteam-card');
      card.click();
      const ed = await waitFor(() => document.querySelector('#myTeamSlots'));
      if (!ed.ok) return { pass: false, stage: 'no-editor' };
      await sleep(1200);
      const slots = [...document.querySelectorAll('#myTeamSlots .calc-cell')];
      const chips = chipStates(document.querySelector('#myTeamSlots'));
      const loaded = chips.filter((c) => c.img && c.img.complete && c.img.naturalWidth > 0).length;
      const hints = (document.querySelector('#teamPanelHost')?.textContent.match(/先在上方搜索/g) || []).length;
      const hasLoadBtn = !!document.querySelector('.calc-load-btn');
      const hasCov = !!document.querySelector('#teamPanelHost')?.textContent.includes('联防');
      return {
        pass: slots.length === 6 && loaded === 6 && hints === 0 && !hasLoadBtn,
        slots: slots.length, loaded, chips, hints, hasLoadBtn, hasCov,
      };
    })()`,
    shot: 'v5-editor.png',
  },
  {
    name: 'v6-coverage',
    eval: `(async () => {
      ${H}
      click('#myEditBack');
      await sleep(600);
      await openCalcPanel('coverage');
      const r1 = await pickViaSheet('#covSlots .calc-cell', 0, '炽焰咆哮虎');
      if (!r1.ok) return { pass: false, stage: 'pick1', ...r1 };
      const r2 = await pickViaSheet('#covSlots .calc-cell', 1, '轰擂金刚猩');
      if (!r2.ok) return { pass: false, stage: 'pick2', ...r2 };
      await sleep(1500);
      const cells = [...document.querySelectorAll('#covSlots .calc-cell')];
      const cellImgs = cells.map((c) => { const i = c.querySelector('img'); return i ? imgState(i) : null; });
      const balls = cells.filter((c) => (c.querySelector('img')?.getAttribute('src') || '').includes('poke-ball-sv.png')).length;
      const result = document.querySelector('#covResult');
      const hasZuiPa = result?.textContent.includes('最怕') ?? false;
      const hasTopLine = /最高|没有 ×4 弱点/.test(result?.textContent ?? '');
      const pills = result?.querySelectorAll('.type-pill, [class*="type-pill"]').length ?? 0;
      const headers = [...document.querySelectorAll('#covResult table th')].map((th) => th.textContent.trim());
      const firstCell = cells[0]?.querySelector('img');
      return {
        pass: balls === 4 && !hasZuiPa && hasTopLine && pills > 0 && !headers.includes('最怕的成员'),
        cellImgs, balls, hasZuiPa, hasTopLine, pills, headers,
        whiteBox: firstCell ? bgChain(firstCell, 5) : null,
      };
    })()`,
    shot: 'v6-coverage.png',
  },
  {
    name: 'v7-damage',
    eval: `(async () => {
      ${H}
      await openCalcPanel('damage');
      const r1 = await pickViaSheet('#dmgSides .calc-cell', 0, '炽焰咆哮虎');
      if (!r1.ok) return { pass: false, stage: 'pick-atk', ...r1 };
      const r2 = await pickViaSheet('#dmgSides .calc-cell', 1, '轰擂金刚猩');
      if (!r2.ok) return { pass: false, stage: 'pick-def', ...r2 };
      await sleep(1200);
      const cells = [...document.querySelectorAll('#dmgSides .calc-cell')];
      const texts = cells.map((c) => (c.textContent || '').trim());
      const imgs = cells.map((c) => { const i = c.querySelector('img'); return i ? imgState(i) : null; });
      const hints = (document.querySelector('[data-panel="damage"]')?.textContent.match(/先在上方搜索/g) || []).length;
      return {
        pass: texts.every((t) => t === '') && imgs.every((i) => i && i.complete && i.naturalWidth > 0) && hints === 0,
        texts, imgs, hints,
      };
    })()`,
    shot: 'v7-damage.png',
  },
  {
    name: 'v8-ball-dex',
    eval: `(async () => {
      ${H}
      await goTab('dex');
      const btns = [...document.querySelectorAll('button')];
      const ballBtn = btns.find((b) => b.textContent.trim().includes('精灵球'));
      if (!ballBtn) return { pass: false, stage: 'no-ball-tab' };
      ballBtn.click();
      const ok = await waitFor(() => document.querySelector('img[src*="/balls/"]'));
      if (!ok.ok) return { pass: false, stage: 'no-ball-img' };
      await sleep(1500);
      const imgs = [...document.querySelectorAll('img[src*="/balls/"]')].slice(0, 8);
      const states = imgs.map(imgState);
      return {
        pass: states.every((s) => s && s.naturalWidth >= 128),
        states,
      };
    })()`,
    shot: 'v8-ball-dex.png',
  },
  {
    name: 'v9-user-team-main-list',
    eval: `(async () => {
      ${H}
      const userTeam = {
        id: 'user-v120-1', title: '回归用上传队伍', format: 'double', source: 'user', rentalCode: 'V120CHECK',
        members: [
          { speciesZh: '轰擂金刚猩', speciesEn: 'Rillaboom', points: { hp: 0, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 }, movesZh: [], movesEn: [] },
          { speciesZh: '巨钳蟹', speciesEn: 'Golisopod', isMega: true, points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, movesZh: [], movesEn: [] },
          { speciesZh: '洗翠大狃拉', speciesEn: 'Sneasler', form: '洗翠的样子', points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, movesZh: [], movesEn: [] },
          { speciesZh: '皮卡丘', speciesEn: 'Pikachu', points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, movesZh: [], movesEn: [] },
          { speciesZh: '耿鬼', speciesEn: 'Gengar', points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, movesZh: [], movesEn: [] },
          { speciesZh: '快龙', speciesEn: 'Dragonite', points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, movesZh: [], movesEn: [] },
        ],
        updatedAt: new Date().toISOString(),
      };
      localStorage.setItem('pca:userTeams', JSON.stringify([userTeam]));
      await goTab('teams');
      await waitFor(() => document.querySelector('.team-card'));
      const search = document.querySelector('.teams-search');
      search.value = '回归用上传队伍';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(2000);
      const cards = [...document.querySelectorAll('.team-card')];
      const card = cards.find((c) => c.textContent.includes('回归用上传队伍'));
      if (!card) return { pass: false, stage: 'card-not-found', cardCount: cards.length };
      const chips = chipStates(card);
      const loaded = chips.filter((c) => c.img && c.img.complete && c.img.naturalWidth > 0).length;
      return { pass: loaded === 6, loaded, chips };
    })()`,
    shot: 'v9-user-team.png',
  },
  {
    name: 'v10-teams-back-scroll',
    eval: `(async () => {
      ${H}
      const search = document.querySelector('.teams-search');
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(1500);
      const cards = [...document.querySelectorAll('.team-card')];
      const card = cards[7];
      window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 120);
      await sleep(800);
      const yBefore = window.scrollY;
      const chip = card.querySelector('.member-chip');
      chip.click();
      const detail = await waitFor(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回队伍')));
      if (!detail.ok) return { pass: false, stage: 'no-detail' };
      const fab = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回队伍'));
      fab.click();
      await waitFor(() => document.querySelector('.team-card'));
      await sleep(1500);
      const yAfter = window.scrollY;
      return { pass: Math.abs(yAfter - yBefore) <= 2, yBefore: Math.round(yBefore), yAfter: Math.round(yAfter), delta: Math.round(yAfter - yBefore) };
    })()`,
    shot: 'v10-after-back.png',
  },
]
