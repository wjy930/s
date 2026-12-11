// 生成 v1.3.9 桌面重做前的手机端 CSS 基线（dev tool，不随 App 发布）。
// 用法：node verify/make-v139-mobile-baseline.mjs
// 在改动任何 CSS 之前跑一次，写出 verify/out-v139-desktop/baseline-mobile-css.json；
// 改后用 verify/check-v139-mobile-css.mjs 对比，证明 <768px 不动。
// 基线 = 当前工作树状态（v1.3.8 已上线代码 + 同批其他 worker 未提交的改动，
// 含 B 的 teams.css 手机端道具图标与 C 的 calculator.css 速度线——
// 本任务只动 ≥768px 规则，基线拍下后这两处后续变动也会被检出，需以
// 本文件的拍下时刻为准，只认本任务自己的改动前后对比）。
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { mobileCss, sha256 } from './v136-css-util.mjs';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
const FILES = [
  'src/styles.css',
  'src/tabs/teams.css',
  'src/tabs/dex.css',
  'src/tabs/usage.css',
  'src/tabs/calculator.css',
  'src/tabs/reference.css',
  'src/tabs/feedback.css',
  'src/tabs/my-teams.css',
  'src/tabs/upload.css',
];
const files = {};
let all = '';
for (const f of FILES) {
  const m = mobileCss(readFileSync(`${ROOT}/${f}`, 'utf8'));
  files[f] = { sha256: sha256(m), chars: m.length };
  all += m + '\n';
}
mkdirSync(`${ROOT}/verify/out-v139-desktop`, { recursive: true });
writeFileSync(
  `${ROOT}/verify/out-v139-desktop/baseline-mobile-css.json`,
  JSON.stringify({ scenario: 'v1.3.9 desktop redo pre-change baseline', files, combinedSha256: sha256(all) }, null, 2),
);
console.log('baseline written:', Object.keys(files).length, 'files, combined', sha256(all).slice(0, 16));
