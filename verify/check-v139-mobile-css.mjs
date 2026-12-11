// 核对手机端 CSS 未动（dev tool，不随 App 发布）。
// 用法：node verify/check-v139-mobile-css.mjs
// 对照 verify/out-v139-desktop/baseline-mobile-css.json（改动前拍的基线），
// 逐文件比 mobileCss()（<768px 也生效的全部内容）的 sha256。
import { readFileSync } from 'node:fs';
import { mobileCss, sha256 } from './v136-css-util.mjs';
const ROOT = '/home/hatch/workspace/pokemon-champions-app';
const base = JSON.parse(readFileSync(`${ROOT}/verify/out-v139-desktop/baseline-mobile-css.json`, 'utf8'));
let ok = true, all = '';
for (const f of Object.keys(base.files)) {
  const m = mobileCss(readFileSync(`${ROOT}/${f}`, 'utf8'));
  const h = sha256(m);
  const same = h === base.files[f].sha256;
  if (!same) ok = false;
  console.log(`${same ? 'SAME' : 'DIFF'} ${f} (${m.length} chars)`);
  all += m + '\n';
}
console.log('combined:', sha256(all) === base.combinedSha256 ? 'SAME' : 'DIFF', sha256(all));
process.exit(ok ? 0 : 1);
