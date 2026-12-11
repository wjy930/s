// v1.3.10 发版冒烟：队伍/计算器/图鉴截图（dev tool，不随 App 发布）。
const BASE = 'http://127.0.0.1:8937';
const click = (hash) => `(async () => { const a = document.querySelector('a[href="${hash}"]'); if (!a) return 'no-link'; a.click(); await new Promise(r => setTimeout(r, 3500)); return location.hash; })()`;
export const steps = [
  { name: 'teams', url: `${BASE}/#/teams`, waitMs: 6000, shot: '01-teams.png' },
  { name: 'calculator', eval: click('#/calculator'), shot: '02-calculator.png' },
  { name: 'dex', eval: click('#/dex'), shot: '03-dex.png' },
];
