/**
 * 测试 localizeTitle：对 511 个标题跑一遍，打印抽样前后对照，
 * 并统计仍含英文单词的标题（看有没有漏翻的大项）。
 */
import fs from 'node:fs'

const titleNames = JSON.parse(fs.readFileSync('src/data/seed/title-names.json', 'utf8'))

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
function sortedEntries(map) {
  return Object.entries(map || {}).sort((a, b) => b[0].length - a[0].length)
}
const POKEMON = sortedEntries(titleNames.pokemon)
const WORDS = sortedEntries(titleNames.words)
const WHOLE = sortedEntries(titleNames.wholeWord)

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/’/g, "'")
    .replace(/‘/g, "'")
}
function localizeTitle(title) {
  let out = decodeEntities(title)
  for (const [en, zh] of POKEMON) out = out.replace(new RegExp(escapeRegExp(en), 'gi'), zh)
  for (const [en, zh] of WORDS) out = out.replace(new RegExp(escapeRegExp(en), 'gi'), zh)
  for (const [en, zh] of WHOLE) out = out.replace(new RegExp(`\\b${escapeRegExp(en)}\\b`, 'gi'), zh)
  return out
}

const teams = JSON.parse(fs.readFileSync('src/data/seed/teams.json', 'utf8'))

// 抽样：每种来源各取有代表性的
const samples = []
const want = [
  'Froslass + Heatran Balance',
  'Hyper Offense Regidrago + Dengo',
  'Core FWG + Mega Salamence',
  'Sand Regirock team',
  'Reg M-D Second Team',
  'M-9Doubles｜近期 Public完整构筑',
  'M-8Singles｜Public Score 2315',
  'Dragonite + MiloticTeam',
  '斯图加特赛 · 第14名｜Mega Charizard Y + Basculegion 11-3-0',
  'Current Season PublicSix-Pokémon Roster · Scrafty + Blastoise M-8Doubles PublicTeam',
  'Mega Garchomp Z + Mega Charizard X Singles Team',
  'Mega Froslass Mega CharizardY Team - Puebla Regional Winner',
  'MEGA CAMERUPT TRICK ROOM',
  'Mega Lucario Z + Rillaboom Tailwind Team - Reg M-C',
  "Wolfe's Mega Sceptile Team: Updated",
  'Dondozo + Mega Tatsugiri &amp; Glimmora',
  'Excadrill&#x27;s Sandstorm',
  '斯图加特赛 · 第13名：Mega Raichu Y领衔，Mega Floette补位',
  'Torkal+Mega Golurk Trickroom',
  'Nice · 第29名：Incineroar领衔，Whimsicott补位',
]
for (const w of want) {
  const t = teams.find((x) => x.title === w) || teams.find((x) => (x.title || '').includes(w.slice(0, 12)))
  if (t) samples.push(t.title)
}
console.log('=== 抽样对照 ===')
for (const s of samples) {
  console.log('原：' + s)
  console.log('改：' + localizeTitle(s))
  console.log('')
}

// 统计：汉化后仍含英文字母的标题占比（排除已知保留项：M-8/M-9、数字、人名地名）
let stillEn = 0
const stillEnSamples = []
for (const t of teams) {
  const loc = localizeTitle(t.title || '')
  // 去掉赛制号 M-数字、数字、战绩后看还剩不剩英文
  const stripped = loc.replace(/M-\d+/g, '').replace(/\d+-\d+-\d+/g, '').replace(/\d+/g, '')
  if (/[A-Za-z]/.test(stripped)) {
    stillEn++
    if (stillEnSamples.length < 25) stillEnSamples.push(loc)
  }
}
console.log('=== 汉化后仍含英文的标题：' + stillEn + ' / ' + teams.length + ' ===')
for (const s of stillEnSamples) console.log('  ' + s)
