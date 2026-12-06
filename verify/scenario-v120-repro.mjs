/**
 * v1.2.0 复现（开发工具）：任务 2 导入队伍不显示宝可梦图。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v120repro verify/scenario-v120-repro.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 *
 * 覆盖：租借码 4XPNQA9CK0 导入（用户 12:44 截图的同一支队）后已存成员的
 * sprite 字段 + 渲染出的 img 加载状态；Showdown 粘贴导入同一支队（含两只
 * 单体超级进化）；玩家上传队伍（无 sprite）在主列表的成员图。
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
const waitForTeamsRendered = async (timeoutMs = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (document.querySelector('.team-card-title')) return true;
    await sleep(250);
  }
  return !!document.querySelector('.team-card-title');
};
const openMyTeams = async () => {
  await goTab('teams');
  await waitForTeamsRendered();
  click('[data-my-teams]');
  return waitFor(() => document.querySelector('#mySearch'));
};
const imgState = (img) => {
  const src = img.getAttribute('src') || '';
  return {
    srcTail: src.split('/').slice(-1)[0] || src.slice(0, 60),
    host: (() => { try { return new URL(src, location.href).hostname } catch { return '' } })(),
    complete: img.complete,
    naturalWidth: img.naturalWidth,
    display: getComputedStyle(img).display,
    stage: img.dataset.stage ?? null,
  };
};
const dumpStored = (t) => t ? t.members.map((m) => m ? { sp: m.speciesEn, form: m.form ?? null, isMega: !!m.isMega, sprite: m.sprite ? m.sprite.split('/').slice(-1)[0] : null } : null) : null;
const dumpRowImgs = (row) => [...row.querySelectorAll('.myteam-sprites img')].map(imgState);
`

export const steps = [
  {
    name: 'r0-setup',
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
    name: 'r1-code-import',
    eval: `(async () => {
      ${H}
      const opened = await openMyTeams();
      if (!opened.ok) return { pass: false, stage: 'open-my-teams' };
      const input = document.querySelector('#myCode');
      input.value = '4XPNQA9CK0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myCodeBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return msg.includes('已导入') ? msg : null;
      });
      await sleep(2500);
      const stored = myTeams();
      const row = document.querySelector('.myteam-row:not(.myteam-row-empty)');
      const imgs = row ? dumpRowImgs(row) : [];
      const title = row?.querySelector('.myteam-title')?.textContent ?? '';
      const meta = row?.querySelector('.myteam-meta')?.textContent ?? '';
      return {
        msg: done.value, count: document.querySelector('#myCount')?.textContent ?? '',
        title, meta,
        stored: dumpStored(stored[0]),
        imgs,
        pass: done.ok && stored.length === 1,
      };
    })()`,
    shot: 'r1-code-import.png',
  },
  {
    name: 'r2-paste-import',
    eval: `(async () => {
      ${H}
      const paste = [
        'Regidrago @ Life Orb',
        'Ability: Dragon\\'s Maw',
        'EVs: 252 HP / 252 SpA / 4 SpD',
        'Timid Nature',
        '- Draco Meteor',
        '- Dragon Pulse',
        '- Earth Power',
        '- Protect',
        '',
        'Zangoose @ Toxic Orb',
        'Ability: Toxic Boost',
        'EVs: 252 Atk / 4 SpD / 252 Spe',
        'Jolly Nature',
        '- Facade',
        '- Close Combat',
        '- Knock Off',
        '- Protect',
        '',
        'Armarouge @ Weakness Policy',
        'Ability: Flash Fire',
        'EVs: 252 HP / 252 SpA / 4 SpD',
        'Modest Nature',
        '- Armor Cannon',
        '- Expanding Force',
        '- Aura Sphere',
        '- Protect',
        '',
        'Indeedee @ Psychic Seed',
        'Ability: Psychic Surge',
        'EVs: 252 HP / 252 Def / 4 SpD',
        'Bold Nature',
        '- Follow Me',
        '- Helping Hand',
        '- Psychic',
        '- Protect',
        '',
        'Golisopod-Mega @ Golisopodite',
        'Ability: Emergency Exit',
        'EVs: 252 HP / 252 Atk / 4 Def',
        'Adamant Nature',
        '- First Impression',
        '- Liquidation',
        '- Leech Life',
        '- Protect',
        '',
        'Salamence-Mega @ Salamencite',
        'Ability: Intimidate',
        'EVs: 252 Atk / 4 SpD / 252 Spe',
        'Jolly Nature',
        '- Double-Edge',
        '- Earthquake',
        '- Dragon Claw',
        '- Protect',
      ].join('\\n');
      const toggle = document.querySelector('#myPasteToggle');
      if (toggle) toggle.click();
      await sleep(300);
      const ta = document.querySelector('#myPaste');
      ta.value = paste;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myPasteBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return /已导入 \\d+ 只/.test(msg) ? msg : null;
      });
      await sleep(2500);
      const stored = myTeams();
      const row = document.querySelector('.myteam-row:not(.myteam-row-empty)');
      const imgs = row ? dumpRowImgs(row) : [];
      return {
        msg: done.value, count: document.querySelector('#myCount')?.textContent ?? '',
        stored: dumpStored(stored[0]),
        imgs,
        pass: done.ok,
      };
    })()`,
    shot: 'r2-paste-import.png',
  },
  {
    name: 'r3-user-team-list',
    eval: `(async () => {
      ${H}
      const userTeam = {
        id: 'user-repro-1',
        title: '复现用上传队伍',
        format: 'double',
        source: 'user',
        rentalCode: 'REPRO12345',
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
      await waitForTeamsRendered();
      const search = document.querySelector('.teams-search');
      if (search) {
        search.value = '复现用上传队伍';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(1500);
      }
      await sleep(2000);
      const cards = [...document.querySelectorAll('.team-card')];
      const card = cards.find((c) => c.textContent.includes('复现用上传队伍'));
      if (!card) return { pass: false, stage: 'card-not-found', cardCount: cards.length };
      const chips = [...card.querySelectorAll('.member-chip')].map((chip) => {
        const img = chip.querySelector('img');
        return img ? imgState(img) : { noImg: true, name: chip.querySelector('.member-name')?.textContent ?? '' };
      });
      return { cardCount: cards.length, chips, pass: true };
    })()`,
    shot: 'r3-user-team.png',
  },
]
