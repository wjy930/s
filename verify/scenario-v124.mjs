/**
 * v1.2.4 回归（开发工具）：「更多」页官方配信表排序改规则——进行中在前、已结束在后。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v124 verify/scenario-v124.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 覆盖：
 * 1. 更多弹层里有「官方配信」入口，点开进入 #/distributions。
 * 2. 6 个游戏分组，顺序：朱/紫、传说 Z-A、宝可梦 Champions、Pokémon HOME、Pokémon GO、剑/盾。
 * 3. 共 50 条；汇总 30 进行中 · 20 已结束（以 2026-12-06 当日为准）。
 * 4. 每组内两级排序：先按状态分（进行中/即将开始在前、已结束在后），再在同状态内
 *    按开始日期倒序（最新在前），开始日期未知的排最后。
 * 5. 已过期行：class dist-expired，整行灰字（color = --muted），状态「已结束」；
 *    有效行：正常黑色（color = --text），状态「进行中」/「即将开始」。
 * 6. 抽查：CELEBRATE30TH 在传说 Z-A 组且有效；W0R1DCHAMP10NS26 在 Champions 组且已过期灰色；
 *    朱/紫组前三行是狗仔包、朱版手机壳、紫版手机壳，第一个已结束行是木槿花的洗翠火暴兽。
 */
const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const waitFor = async (fn, timeoutMs = 30000, intervalMs = 150) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return { ok: true, ms: Date.now() - t0, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, ms: Date.now() - t0, value: null };
};
const parseStart = (row) => {
  const meta = row.querySelector('.dist-meta')?.textContent || '';
  const idx = meta.indexOf('·');
  const range = (idx >= 0 ? meta.slice(idx + 1) : meta).trim();
  if (range.startsWith('至 ') || range === '无截止') return null;
  const m = range.match(/(\\d{4}-\\d{2}-\\d{2})/);
  return m ? m[1] : null;
};
`

export const steps = [
  {
    name: 'v0-setup',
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
    name: 'v1-more-entry',
    eval: `(async () => {
      ${H}
      const moreBtn = [...document.querySelectorAll('.topnav-link')].find((b) => b.textContent.trim() === '更多');
      if (!moreBtn) return { pass: false, stage: 'no-more-btn' };
      moreBtn.click();
      await sleep(600);
      const item = document.querySelector('.sheet-item[data-action="distributions"]');
      if (!item) return { pass: false, stage: 'no-dist-item' };
      item.click();
      await sleep(1200);
      const onPage = location.hash === '#/distributions' && document.querySelectorAll('.dist-group').length === 6;
      return { pass: onPage, hash: location.hash, groups: document.querySelectorAll('.dist-group').length };
    })()`,
    shot: 'v1-distributions-top.png',
  },
  {
    name: 'v2-groups-counts-sort',
    eval: `(async () => {
      ${H}
      const groups = [...document.querySelectorAll('.dist-group')];
      const groupNames = groups.map((g) => g.querySelector('h2')?.childNodes[0]?.textContent?.trim());
      const expected = ['朱 / 紫', '传说 Z-A', '宝可梦 Champions', 'Pokémon HOME', 'Pokémon GO', '剑 / 盾'];
      const rows = document.querySelectorAll('.dist-row');
      const summary = document.querySelector('.card p')?.textContent?.trim();
      const sortOk = groups.map((g) => {
        const seq = [...g.querySelectorAll('.dist-row')].map((r) => ({
          expired: r.classList.contains('dist-expired'),
          start: parseStart(r),
        }));
        // 一级：全部非过期行在前、全部已过期行在后
        let seenExpired = false;
        for (const s of seq) {
          if (s.expired) seenExpired = true;
          else if (seenExpired) return false;
        }
        // 二级：同状态内按开始日期倒序（最新在前），未知日期排最后
        for (const part of [false, true]) {
          const starts = seq.filter((s) => s.expired === part).map((s) => s.start);
          const known = starts.filter(Boolean);
          const expectedOrder = [...known].sort().reverse().concat(starts.filter((s) => s === null));
          if (JSON.stringify(starts) !== JSON.stringify(expectedOrder)) return false;
        }
        return true;
      });
      const perGroup = groups.map((g) => g.querySelectorAll('.dist-row').length);
      return {
        pass:
          groups.length === 6 &&
          JSON.stringify(groupNames) === JSON.stringify(expected) &&
          rows.length === 50 &&
          summary === '30 个进行中 · 20 个已结束' &&
          sortOk.every(Boolean) &&
          JSON.stringify(perGroup) === JSON.stringify([12, 9, 12, 5, 8, 4]),
        groupNames,
        perGroup,
        totalRows: rows.length,
        summary,
        sortOk,
      };
    })()`,
  },
  {
    name: 'v3-grey-black',
    eval: `(async () => {
      ${H}
      const mutedRef = getComputedStyle(document.querySelector('.card p')).color;
      const textRef = getComputedStyle(document.querySelector('.card h2')).color;
      const expiredRows = [...document.querySelectorAll('.dist-row.dist-expired')];
      const activeRows = [...document.querySelectorAll('.dist-row:not(.dist-expired)')];
      const expiredNames = expiredRows.map((r) => r.querySelector('.dist-name'));
      const activeNames = activeRows.map((r) => r.querySelector('.dist-name'));
      const expiredAllGrey = expiredNames.every((el) => getComputedStyle(el).color === mutedRef);
      const activeAllBlack = activeNames.every((el) => getComputedStyle(el).color === textRef);
      const expiredStatusOk = expiredRows.every((r) => r.querySelector('.dist-status')?.textContent?.trim() === '已结束');
      const activeStatusOk = activeRows.every((r) => ['进行中', '即将开始'].includes(r.querySelector('.dist-status')?.textContent?.trim()));
      return {
        pass:
          expiredRows.length === 20 &&
          activeRows.length === 30 &&
          expiredAllGrey &&
          activeAllBlack &&
          expiredStatusOk &&
          activeStatusOk,
        expiredRows: expiredRows.length,
        activeRows: activeRows.length,
        mutedRef,
        textRef,
        expiredAllGrey,
        activeAllBlack,
        expiredStatusOk,
        activeStatusOk,
      };
    })()`,
  },
  {
    name: 'v4-spot-check',
    eval: `(async () => {
      ${H}
      const findRowByCode = (code) => {
        const rows = [...document.querySelectorAll('.dist-row')];
        return rows.find((r) => (r.querySelector('code')?.textContent || '').trim() === code);
      };
      const xerneas = findRowByCode('CELEBRATE30TH');
      const worlds = findRowByCode('W0R1DCHAMP10NS26');
      const xGroup = xerneas?.closest('.dist-group')?.querySelector('h2')?.childNodes[0]?.textContent?.trim();
      const wGroup = worlds?.closest('.dist-group')?.querySelector('h2')?.childNodes[0]?.textContent?.trim();
      const xOk =
        !!xerneas &&
        !xerneas.classList.contains('dist-expired') &&
        xerneas.querySelector('.dist-status')?.textContent?.trim() === '进行中' &&
        xGroup === '传说 Z-A';
      const wOk =
        !!worlds &&
        worlds.classList.contains('dist-expired') &&
        worlds.querySelector('.dist-status')?.textContent?.trim() === '已结束' &&
        wGroup === '宝可梦 Champions' &&
        getComputedStyle(worlds.querySelector('.dist-name')).color === getComputedStyle(document.querySelector('.card p')).color;
      // 朱/紫组：进行中全在前——前三行是狗仔包、朱版手机壳、紫版手机壳；
      // 第一个已结束行是木槿花的洗翠火暴兽（第 8 行，前面 7 行全是进行中）。
      const svGroup = [...document.querySelectorAll('.dist-group')].find(
        (g) => g.querySelector('h2')?.childNodes[0]?.textContent?.trim() === '朱 / 紫',
      );
      const svNames = [...svGroup.querySelectorAll('.dist-row')].map((r) => r.querySelector('.dist-name')?.textContent?.trim());
      const svExpiredIdx = [...svGroup.querySelectorAll('.dist-row')].findIndex((r) => r.classList.contains('dist-expired'));
      const svOk =
        svNames[0] === '2026-27 宝可梦中心生日 狗仔包' &&
        svNames[1] === '朱版手机壳' &&
        svNames[2] === '紫版手机壳' &&
        svExpiredIdx === 7 &&
        svNames[7] === '木槿花的洗翠火暴兽';
      return {
        pass: xOk && wOk && svOk,
        xOk,
        wOk,
        svOk,
        xGroup,
        wGroup,
        svNames,
        svExpiredIdx,
        xName: xerneas?.querySelector('.dist-name')?.textContent?.trim(),
        wName: worlds?.querySelector('.dist-name')?.textContent?.trim(),
      };
    })()`,
    shot: 'v4-spot-check.png',
  },
  {
    name: 'v5-bottom-shot',
    eval: `(async () => {
      ${H}
      window.scrollTo({ top: document.body.scrollHeight });
      await sleep(600);
      return { ok: true, scrollY: Math.round(window.scrollY), max: document.body.scrollHeight - innerHeight };
    })()`,
    shot: 'v5-distributions-bottom.png',
  },
]
