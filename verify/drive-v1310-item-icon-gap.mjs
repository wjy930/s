// v1.3.10 反馈：队伍卡片道具图标离瘦立绘身体太远（dev tool，不随 App 发布）。
// 用法（relay 18080 + vite dev 8937 在跑）：
//   VIEWPORT_W=390 DEBUG_PORT=9251 node verify/drive.mjs http://127.0.0.1:8937 verify/out-v1310-icon/before-390 verify/drive-v1310-item-icon-gap.mjs
// 量测：目标队（轰擂金刚猩/大狃拉/席多蓝恩/西狮海壬/雷丘/暴飞龙）与一支
// 煤炭龟队，每只算图标不透明右缘到立绘下部 alpha 左缘的间隙（负数=已贴上/重叠）、
// 图标压住立绘的像素、图标与名字行重叠。
const BASE = 'http://127.0.0.1:8937';

const lib = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, t = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = fn(); if (v) return v; await sleep(200); } return fn(); };
  const r = (el) => { if (!el) return null; const x = el.getBoundingClientRect(); return { left: +x.left.toFixed(1), top: +x.top.toFixed(1), right: +x.right.toFixed(1), bottom: +x.bottom.toFixed(1), w: +x.width.toFixed(1), h: +x.height.toFixed(1) }; };
  const alphaGrid = async (img) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    const ok = await new Promise((res) => { im.onload = () => res(true); im.onerror = () => res(false); im.src = img.currentSrc || img.src; });
    if (!ok) return { error: 'load-failed' };
    const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
    const ctx = cv.getContext('2d'); ctx.drawImage(im, 0, 0);
    let d; try { d = ctx.getImageData(0, 0, cv.width, cv.height).data; } catch { return { error: 'tainted' }; }
    return { d, w: cv.width, h: cv.height };
  };
  const measureChip = async (chip) => {
    const sprite = chip.querySelector('.member-sprite');
    const wrap = chip.querySelector('.member-sprite-wrap');
    const icon = chip.querySelector('.member-item-icon');
    const name = chip.querySelector('.member-name');
    const out = { name: name?.textContent ?? null, wrap: r(wrap), icon: r(icon), nameRect: r(name),
      iconLeftVar: icon ? getComputedStyle(icon).left : null };
    if (!sprite || !icon) return out;
    const [sa, ia] = await Promise.all([alphaGrid(sprite), alphaGrid(icon)]);
    if (sa.error || ia.error) return { ...out, error: sa.error || ia.error };
    const sr = sprite.getBoundingClientRect();
    const sScale = Math.min(sr.width / sa.w, sr.height / sa.h);
    const sdw = sa.w * sScale, sdh = sa.h * sScale;
    const sdx = sr.left + (sr.width - sdw) / 2, sdy = sr.top + (sr.height - sdh) / 2;
    const ir = icon.getBoundingClientRect();
    const iScale = Math.min(ir.width / ia.w, ir.height / ia.h);
    const idw = ia.w * iScale, idh = ia.h * iScale;
    const idx = ir.left + (ir.width - idw) / 2, idy = ir.top + (ir.height - idh) / 2;
    // 图标不透明像素的右缘（页面坐标）
    let iconRight = null;
    for (let y = 0; y < ia.h; y++) for (let x = 0; x < ia.w; x++) {
      if (ia.d[(y * ia.w + x) * 4 + 3] > 10) {
        const px = idx + (x + 1) / ia.w * idw;
        if (iconRight === null || px > iconRight) iconRight = px;
      }
    }
    // 立绘下部（图标纵向带 ± 一半图标高）alpha 左缘 + 图标压住的立绘像素
    const bandTop = ir.top - ir.height / 2, bandBottom = ir.bottom;
    let bodyLeft = null, cover = 0;
    for (let y = 0; y < sa.h; y++) {
      const py = sdy + (y + 0.5) / sa.h * sdh;
      for (let x = 0; x < sa.w; x++) {
        if (sa.d[(y * sa.w + x) * 4 + 3] <= 10) continue;
        const px = sdx + x / sa.w * sdw;
        if (py >= bandTop && py <= bandBottom && (bodyLeft === null || px < bodyLeft)) bodyLeft = px;
        if (px >= ir.left && px < ir.right && py >= ir.top && py < ir.bottom) {
          const ix = Math.floor((px - idx) / idw * ia.w), iy = Math.floor((py - idy) / idh * ia.h);
          if (ix >= 0 && ix < ia.w && iy >= 0 && iy < ia.h && ia.d[(iy * ia.w + ix) * 4 + 3] > 10) cover++;
        }
      }
    }
    out.gapPx = bodyLeft !== null && iconRight !== null ? +(bodyLeft - iconRight).toFixed(1) : null;
    out.coverSpritePx = cover;
    out.nameOverlap = !!(name && ir.bottom > name.getBoundingClientRect().top + 0.5);
    return out;
  };
  const findCard = async (query, mustHave) => {
    const search = document.querySelector('.teams-search');
    search.value = query;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(1200);
    await waitFor(() => document.querySelectorAll('.team-card').length > 0);
    await sleep(600);
    const cards = [...document.querySelectorAll('.team-card')];
    return cards.find((c) => {
      const names = [...c.querySelectorAll('.member-name')].map((n) => n.textContent);
      return mustHave.every((m) => names.some((n) => n.includes(m)));
    }) ?? cards[0] ?? null;
  };
  const measureCard = async (card) => {
    if (!card) return { error: 'card-not-found' };
    card.scrollIntoView({ block: 'center' });
    await sleep(1500);
    const members = [];
    for (const chip of card.querySelectorAll('.member-chip')) members.push(await measureChip(chip));
    return { title: card.querySelector('.team-card-title')?.textContent?.trim() ?? null, members };
  };
`;

export const steps = [
  {
    name: 'sneasler-team',
    url: `${BASE}/#/teams`,
    waitMs: 9000,
    eval: `(async () => {
      ${lib}
      document.querySelectorAll('.modal-close').forEach((b) => b.click());
      await waitFor(() => document.querySelectorAll('.team-card').length > 0);
      const card = await findCard('大狃拉', ['轰擂金刚猩', '大狃拉', '席多蓝恩', '暴飞龙']);
      return { innerW: window.innerWidth, ...(await measureCard(card)) };
    })()`,
    shot: '01-sneasler-team.png',
  },
  {
    name: 'torkoal-team',
    eval: `(async () => {
      ${lib}
      const card = await findCard('煤炭龟', ['煤炭龟']);
      return { innerW: window.innerWidth, ...(await measureCard(card)) };
    })()`,
    shot: '02-torkoal-team.png',
  },
];
