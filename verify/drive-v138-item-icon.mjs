// Real-Chromium layout measurement for the v1.3.8 item-icon overlap fix.
// jsdom cannot measure layout, so this runs via verify/drive.mjs:
//   npx vite --port 8932 --host 127.0.0.1 --strictPort   (serves current source)
//   VIEWPORT_W=360 DEBUG_PORT=9223 node verify/drive.mjs http://127.0.0.1:8932 verify/out-v138-item-icon/drive-360 verify/drive-v138-item-icon.mjs
//   VIEWPORT_W=390 DEBUG_PORT=9223 node verify/drive.mjs http://127.0.0.1:8932 verify/out-v138-item-icon/drive-390 verify/drive-v138-item-icon.mjs
//   VIEWPORT_W=1280 DEBUG_PORT=9223 node verify/drive.mjs http://127.0.0.1:8932 verify/out-v138-item-icon/drive-1280 verify/drive-v138-item-icon.mjs
// Mobile (<768px): the item icon moved out of the sprite (below the member
// name); asserts each member's sprite rect and its item-icon rect do NOT
// intersect, and the members row does not overflow the card.
// Desktop (>=768px): icon stays overlaid on the sprite by design; asserts
// the icon is still rendered, sits inside its chip, and nothing overflows.
// Worst case is Raichu (small artwork): the scenario searches "雷丘" and
// measures that card first.
const BASE = 'http://127.0.0.1:8932';

const waitForCards = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, t = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { const v = fn(); if (v) return v; await sleep(200); } return fn(); };
  document.querySelectorAll('.modal-close').forEach((b) => b.click());
  await waitFor(() => document.querySelectorAll('.team-card').length > 0);
  await sleep(1000);
`;

const measureLib = `
  const r = (el) => { if (!el) return null; const x = el.getBoundingClientRect(); return { left: +x.left.toFixed(1), top: +x.top.toFixed(1), right: +x.right.toFixed(1), bottom: +x.bottom.toFixed(1), w: +x.width.toFixed(1), h: +x.height.toFixed(1) }; };
  const intersects = (a, b) => a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const measureCard = async (card) => {
    card.scrollIntoView({ block: 'center' });
    await sleep(500);
    const members = card.querySelector('.team-members');
    const chips = [...card.querySelectorAll('.member-chip')];
    const out = {
      teamId: card.dataset.teamId,
      card: r(card),
      cardRightGap: +(window.innerWidth - card.getBoundingClientRect().right).toFixed(1),
      membersScrollW: members ? members.scrollWidth : null,
      membersClientW: members ? members.clientWidth : null,
      membersOverflow: members ? members.scrollWidth > members.clientWidth + 0.5 : null,
      members: [],
    };
    chips.forEach((chip, i) => {
      const sprite = chip.querySelector('.member-sprite');
      const icon = chip.querySelector('.member-item-icon');
      const name = chip.querySelector('.member-name');
      const sr = r(sprite), ir = r(icon), nr = r(name);
      out.members.push({
        i,
        name: name ? name.textContent : null,
        hasIcon: !!icon,
        sprite: sr, icon: ir, nameRect: nr, chip: r(chip),
        intersects: intersects(sr, ir),
        // mobile: icon must sit below the name row, not over the sprite
        iconBelowName: ir && nr ? +(ir.top - nr.bottom).toFixed(1) : null,
        iconInsideChip: ir ? (ir.left >= chip.getBoundingClientRect().left - 0.5 && ir.right <= chip.getBoundingClientRect().right + 0.5) : null,
      });
    });
    return out;
  };
`;

export const steps = [
  {
    name: 'raichu-card',
    url: `${BASE}/#/teams`,
    waitMs: 8000,
    eval: `(async () => {
      ${waitForCards}
      ${measureLib}
      const isDesktop = window.innerWidth >= 768;
      const search = document.querySelector('.teams-search');
      if (!search) return { error: 'no .teams-search input' };
      search.value = '雷丘';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(1500);
      await waitFor(() => document.querySelectorAll('.team-card').length > 0);
      await sleep(800);
      const cards = [...document.querySelectorAll('.team-card')];
      const raichu = cards.find((c) => [...c.querySelectorAll('.member-name')].some((n) => n.textContent.includes('雷丘')));
      if (!raichu) return { error: 'no card with 雷丘 in filtered list', cards: cards.length, bodyText: document.body.innerText.slice(0, 200) };
      const m = await measureCard(raichu);
      const withIcon = m.members.filter((x) => x.hasIcon);
      return {
        innerW: window.innerWidth, isDesktop,
        cardsAfterSearch: cards.length,
        raichu: m,
        raichuIconCount: withIcon.length,
        // mobile pass: no sprite/icon intersection on any member with an icon
        raichuNoIntersect: withIcon.every((x) => !x.intersects),
        raichuIconBelowName: withIcon.every((x) => x.iconBelowName !== null && x.iconBelowName >= -0.5),
        raichuNoOverflow: !m.membersOverflow && m.cardRightGap >= -0.5,
      };
    })()`,
    shot: '01-raichu.png',
  },
  {
    name: 'sample-other-cards',
    eval: `(async () => {
      ${waitForCards}
      ${measureLib}
      const isDesktop = window.innerWidth >= 768;
      const search = document.querySelector('.teams-search');
      if (search && search.value) {
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(1500);
        await waitFor(() => document.querySelectorAll('.team-card').length > 0);
        await sleep(800);
      }
      const cards = [...document.querySelectorAll('.team-card')].slice(0, 4);
      const measured = [];
      for (const c of cards) measured.push(await measureCard(c));
      const allMembers = measured.flatMap((m) => m.members);
      const withIcon = allMembers.filter((x) => x.hasIcon);
      return {
        innerW: window.innerWidth, isDesktop,
        cardsMeasured: measured.length,
        membersChecked: allMembers.length,
        iconsChecked: withIcon.length,
        intersectCount: withIcon.filter((x) => x.intersects).length,
        // mobile pass: zero intersections; desktop: icons still rendered inside chips
        sampleNoIntersect: isDesktop ? null : withIcon.every((x) => !x.intersects),
        sampleIconBelowName: isDesktop ? null : withIcon.every((x) => x.iconBelowName !== null && x.iconBelowName >= -0.5),
        sampleIconsInsideChip: withIcon.every((x) => x.iconInsideChip),
        sampleNoOverflow: measured.every((m) => !m.membersOverflow && m.cardRightGap >= -0.5),
        cards: measured.map((m) => ({ teamId: m.teamId, cardRightGap: m.cardRightGap, membersOverflow: m.membersOverflow, intersects: m.members.filter((x) => x.intersects).map((x) => x.name) })),
      };
    })()`,
    shot: '02-sample.png',
  },
];
