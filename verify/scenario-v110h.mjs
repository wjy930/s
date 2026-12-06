/**
 * v1.1.10 任务 H 核对（开发工具）：「我的配队」16 槽位。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v110h verify/scenario-v110h.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 *
 * 覆盖：入口（队伍配置页内）、新建（空槽位→编辑器 6 选择器）、只选 1 只宝可梦
 * 保存（不编造性格/点数/道具/特性/招式）、搜索（队伍名/宝可梦名）、复制/删除、
 * 租借码导入（查到 / 查不到两种）、粘贴 Showdown（1 只部分队伍）+ 之后补填、
 * 16 槽满提示。删除确认框桩成 true（headless 默认会点掉）。
 * 租借码用种子第一支有码队伍的码（与包里种子一致；远端拉取不到时回落包里种子也有）。
 */
import fs from 'node:fs'

const seedTeams = JSON.parse(
  fs.readFileSync(new URL('../src/data/seed/teams.json', import.meta.url), 'utf8'),
)
const KNOWN_CODE = seedTeams.find((t) => t.rentalCode)?.rentalCode ?? 'EAF7RMYLVQ'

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
`

export const steps = [
  {
    name: 'h0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.confirm = () => true;
      localStorage.removeItem('pca:myTeams');
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { myTeams: JSON.parse(localStorage.getItem('pca:myTeams') || '[]').length };
    })()`,
  },
  {
    name: 'h1-entry',
    eval: `(async () => {
      ${H}
      const opened = await openMyTeams();
      const count = document.querySelector('#myCount')?.textContent ?? '';
      const emptyRows = document.querySelectorAll('.myteam-row-empty').length;
      return { opened: opened.ok, count, emptyRows, pass: opened.ok && count.includes('0 支队伍') && emptyRows === 16 };
    })()`,
    shot: 'h1-list-empty.png',
  },
  {
    name: 'h2-new-editor',
    eval: `(async () => {
      ${H}
      click('.myteam-row-empty [data-new]');
      const editor = await waitFor(() => document.querySelector('#myTeamTitle'));
      const pickers = document.querySelectorAll('.myteam-slot .calc-poke-search').length;
      const title = document.querySelector('#myTeamTitle')?.value ?? '';
      return { editor: editor.ok, pickers, title, pass: editor.ok && pickers === 6 && title === '我的队伍 1' };
    })()`,
    shot: 'h2-editor.png',
  },
  {
    name: 'h3-pick-one-save',
    eval: `(async () => {
      ${H}
      const input = document.querySelectorAll('.myteam-slot .calc-poke-search')[0];
      input.focus();
      input.value = '皮卡丘';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const sug = await waitFor(() => document.querySelector('.myteam-slot .calc-suggest button'));
      if (!sug.ok) return { pass: false, stage: 'no-suggest' };
      document.querySelector('.myteam-slot .calc-suggest button').click();
      const named = await waitFor(() => {
        const el = document.querySelector('.myteam-slot .calc-picker-name');
        return el && el.textContent.includes('皮卡丘') ? el.textContent : null;
      });
      await sleep(1500);
      const stored = myTeams();
      const m = stored[0]?.members?.[0];
      click('#myEditBack');
      const back = await waitFor(() => document.querySelector('#mySearch'));
      const count = document.querySelector('#myCount')?.textContent ?? '';
      const rowMeta = document.querySelector('.myteam-row .myteam-meta')?.textContent ?? '';
      return {
        named: named.ok, count, rowMeta, storedCount: stored.length,
        member: m ? { speciesZh: m.speciesZh, hasNature: 'natureEn' in m, hasPoints: 'points' in m, hasItem: 'itemEn' in m, hasAbility: 'abilityEn' in m, hasMoves: 'movesEn' in m } : null,
        pass: named.ok && back.ok && count.includes('1 支队伍') && rowMeta.includes('1 只') && stored.length === 1 && m && m.speciesZh === '皮卡丘' && !('natureEn' in m) && !('points' in m) && !('itemEn' in m) && !('abilityEn' in m) && !('movesEn' in m),
      };
    })()`,
    shot: 'h3-one-member.png',
  },
  {
    name: 'h4-search',
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#mySearch');
      input.value = '皮卡丘';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(400);
      const hitRows = document.querySelectorAll('.myteam-row:not(.myteam-row-empty)').length;
      input.value = '不存在的名字xyz';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(400);
      const noHit = document.body.innerText.includes('没有匹配的队伍');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(400);
      const backRows = document.querySelectorAll('.myteam-row:not(.myteam-row-empty)').length;
      return { hitRows, noHit, backRows, pass: hitRows === 1 && noHit && backRows === 1 };
    })()`,
  },
  {
    name: 'h5-copy-delete',
    eval: `(async () => {
      ${H}
      click('.myteam-row [data-copy]');
      await sleep(800);
      const count2 = document.querySelector('#myCount')?.textContent ?? '';
      click('.myteam-row [data-del]');
      await sleep(800);
      const count1 = document.querySelector('#myCount')?.textContent ?? '';
      return { count2, count1, pass: count2.includes('2 支队伍') && count1.includes('1 支队伍') };
    })()`,
  },
  {
    name: 'h6-code-found',
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#myCode');
      input.value = ${JSON.stringify(KNOWN_CODE)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myCodeBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return msg.includes('已导入') ? msg : null;
      });
      const count = document.querySelector('#myCount')?.textContent ?? '';
      return { msg: done.value, count, pass: done.ok && count.includes('2 支队伍') };
    })()`,
    shot: 'h6-code-found.png',
  },
  {
    name: 'h7-code-missing',
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#myCode');
      input.value = 'AAAAAAAAAA';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myCodeBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return msg.includes('找不到') ? msg : null;
      });
      const pasteVisible = (() => {
        const box = document.querySelector('#myPasteBox');
        return !!box && !box.hidden;
      })();
      return { msg: done.value, pasteVisible, pass: done.ok && pasteVisible };
    })()`,
  },
  {
    name: 'h8-paste-partial-fill-later',
    eval: `(async () => {
      ${H}
      const ta = document.querySelector('#myPaste');
      ta.value = 'Pikachu\\nAbility: Static\\n- Thunderbolt\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myPasteBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return msg.includes('已导入 1 只') ? msg : null;
      });
      const count = document.querySelector('#myCount')?.textContent ?? '';
      if (!done.ok) return { pass: false, stage: 'paste-import', msg: document.querySelector('.myteams-msg')?.textContent ?? '', count };
      click('.myteam-row [data-edit]');
      const editor = await waitFor(() => document.querySelector('#myTeamTitle'));
      if (!editor.ok) return { pass: false, stage: 'editor' };
      const loaded = await waitFor(() => {
        const el = document.querySelector('.myteam-slot .calc-picker-name');
        return el && el.textContent.includes('皮卡丘') ? el.textContent : null;
      });
      if (!loaded.ok) return { pass: false, stage: 'load-pasted' };
      const natureSel = document.querySelectorAll('.myteam-slot .calc-nature')[0];
      natureSel.value = 'Adamant';
      natureSel.dispatchEvent(new Event('change', { bubbles: true }));
      const atkInput = document.querySelectorAll('.myteam-slot [data-point="atk"]')[0];
      atkInput.value = '32';
      atkInput.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(1200);
      const stored = myTeams();
      const m = stored[0]?.members?.[0];
      return {
        msg: done.value, count, loaded: loaded.ok,
        member: m ? { speciesZh: m.speciesZh, natureEn: m.natureEn, atk: m.points?.atk, abilityEn: m.abilityEn, movesEn: m.movesEn } : null,
        pass: count.includes('3 支队伍') && loaded.ok && m && m.speciesZh === '皮卡丘' && m.natureEn === 'Adamant' && m.points?.atk === 32 && m.abilityEn === 'Static',
      };
    })()`,
    shot: 'h8-paste-fill.png',
  },
  {
    name: 'h9-full-16',
    eval: `(async () => {
      ${H}
      click('#myEditBack');
      await waitFor(() => document.querySelector('#mySearch'));
      window.__backupMyTeams = localStorage.getItem('pca:myTeams');
      const seed16 = Array.from({ length: 16 }, (_, i) => ({
        id: 'seed-full-' + i, title: '满槽测试 ' + (i + 1), format: 'double',
        members: [null, null, null, null, null, null], updatedAt: new Date().toISOString(),
      }));
      localStorage.setItem('pca:myTeams', JSON.stringify(seed16));
      click('#myBack');
      await waitForTeamsRendered();
      click('[data-my-teams]');
      const opened = await waitFor(() => document.querySelector('#mySearch'));
      const count = document.querySelector('#myCount')?.textContent ?? '';
      const emptyRows = document.querySelectorAll('.myteam-row-empty').length;
      const input = document.querySelector('#myCode');
      input.value = ${JSON.stringify(KNOWN_CODE)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      click('#myCodeBtn');
      const done = await waitFor(() => {
        const msg = document.querySelector('.myteams-msg')?.textContent ?? '';
        return msg.includes('槽位满了') ? msg : null;
      });
      if (window.__backupMyTeams) localStorage.setItem('pca:myTeams', window.__backupMyTeams);
      else localStorage.removeItem('pca:myTeams');
      return { opened: opened.ok, count, emptyRows, msg: done.value, pass: opened.ok && count.includes('16 支队伍') && emptyRows === 0 && done.ok };
    })()`,
  },
]
