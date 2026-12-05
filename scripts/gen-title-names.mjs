/**
 * 生成队伍标题汉化映射种子 src/data/seed/title-names.json。
 * 只覆盖标题里实际出现的英文（队员名 + 超级进化 + 常见昵称 + 模板词），
 * 生僻的 1 次玩家缩写（如 ZardWile / GlimmAura）不硬翻，留英文。
 * 运行：node scripts/gen-title-names.mjs
 */
import fs from 'node:fs'

const teams = JSON.parse(fs.readFileSync('src/data/seed/teams.json', 'utf8'))
const allNames = JSON.parse(fs.readFileSync('src/data/seed/all-species-names.json', 'utf8'))
const nameSlugs = allNames.names

// ---- 队员英文名 -> 中文名（全量 220 个，种子里出现过的都进表） ----
const memberEnToZh = new Map()
for (const t of teams) {
  for (const m of t.members || []) {
    if (m.speciesEn && m.speciesZh && !memberEnToZh.has(m.speciesEn)) {
      memberEnToZh.set(m.speciesEn, m.speciesZh)
    }
  }
}
// 形态名带后缀的队员（如 Tatsugiri Curly / Ninetales Alola），
// 再补一个去掉后缀的基础名（标题里常只写基础名，如 Mega Tatsugiri）。
// Mr. Rime / Mr. Mime 这类名字本身就是两个词的，不拆。
for (const [en, zh] of [...memberEnToZh.entries()]) {
  if (!en.includes(' ')) continue
  const first = en.split(' ')[0]
  if (first === 'Mr.') continue
  if (!memberEnToZh.has(first)) memberEnToZh.set(first, zh)
}

// 超级进化形态：优先用队员自身的 isMega + form 字段（宝冠军有主系列没有的新超级进化，
// 如超级米立龙，PokeAPI 的名字表里没有 -mega；form 是中文，如 超级进化 / 超级进化X/Y/Z）。
// 再用名字表的 -mega / -mega-x / -mega-y 补全（队员里没出现过的超级进化物种）。
const megaBase = new Set() // 有单一超级进化的物种 slug
const megaXY = new Set() // 有 X/Y 两种超级进化的物种 slug
for (const slug of Object.keys(nameSlugs)) {
  if (slug.endsWith('-mega')) megaBase.add(slug.slice(0, -5))
  if (slug.endsWith('-mega-x') || slug.endsWith('-mega-y')) megaXY.add(slug.replace(/-mega-[xy]$/, ''))
}
// Champions 新增的超级进化 Z（队员 form 字段里出现过 超级进化Z 的物种）
const megaZ = new Set(['garchomp', 'lucario', 'absol'])

// 队员 form 字段 -> 超级进化后缀（X/Y/Z 或空）
function megaSuffix(form) {
  if (!form) return null
  if (form === '超级进化') return ''
  if (form === '超级进化X') return 'X'
  if (form === '超级进化Y') return 'Y'
  if (form === '超级进化Z') return 'Z'
  return null
}

const pokemon = {}
for (const [en, zh] of [...memberEnToZh.entries()].sort()) {
  pokemon[en] = zh
}
// 超级进化：按队员 isMega + form 生成（覆盖宝冠军新超级进化）；
// 名字表里的 -mega 物种即使队员里没出现也补一个 Mega {名}，以后新标题用到也能翻。
const megaEnSet = new Map() // speciesEn -> Set of suffixes ('', 'X', 'Y', 'Z')
for (const t of teams) {
  for (const m of t.members || []) {
    if (!m.isMega || !m.speciesEn || !m.speciesZh) continue
    const suf = megaSuffix(m.form)
    if (suf === null) continue
    if (!megaEnSet.has(m.speciesEn)) megaEnSet.set(m.speciesEn, new Set())
    megaEnSet.get(m.speciesEn).add(suf)
  }
}
for (const [en, zh] of memberEnToZh.entries()) {
  const slug = en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (megaBase.has(slug) || megaXY.has(slug) || megaEnSet.has(en)) {
    if (!megaEnSet.has(en)) megaEnSet.set(en, new Set(['']))
  }
}
for (const [en, suffixes] of megaEnSet.entries()) {
  const zh = memberEnToZh.get(en)
  if (!zh) continue
  // 基础 Mega {名} 一定要加（标题里常写 Mega Charizard / Mega CharizardY，不带 X/Y 后缀）
  pokemon[`Mega ${en}`] = `超级${zh}`
  // 形态名带后缀的（如 Tatsugiri Curly），再补基础名的 Mega 写法
  if (en.includes(' ')) {
    const base = en.split(' ')[0]
    if (base !== 'Mr.' && memberEnToZh.has(base)) {
      pokemon[`Mega ${base}`] = `超级${memberEnToZh.get(base)}`
    }
  }
  for (const suf of ['X', 'Y', 'Z']) {
    if (suffixes.has(suf)) {
      pokemon[`Mega ${en} ${suf}`] = `超级${zh}${suf}`
      pokemon[`${en} ${suf}`] = `${zh}${suf}`
    }
  }
  // 名字表里有 X/Y 的物种，即使队员 form 没写后缀也补上（以后标题用到）
  const slug = en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (megaXY.has(slug)) {
    if (!pokemon[`Mega ${en} X`]) pokemon[`Mega ${en} X`] = `超级${zh}X`
    if (!pokemon[`Mega ${en} Y`]) pokemon[`Mega ${en} Y`] = `超级${zh}Y`
    if (!pokemon[`${en} X`]) pokemon[`${en} X`] = `${zh}X`
    if (!pokemon[`${en} Y`]) pokemon[`${en} Y`] = `${zh}Y`
  }
  if (megaZ.has(slug)) {
    if (!pokemon[`Mega ${en} Z`]) pokemon[`Mega ${en} Z`] = `超级${zh}Z`
    if (!pokemon[`${en} Z`]) pokemon[`${en} Z`] = `${zh}Z`
  }
}

// ---- 常见昵称 / 缩写（只收有把握的；生僻的 1 次缩写不收） ----
const nicknames = {
  Dengo: '赛富豪', // Gholdengo 昵称
  FWG: '火水草核心', // Fire/Water/Grass 核心
  ScarfChomp: '围巾烈咬陆鲨', // 讲究围巾烈咬陆鲨
  MHeatran: '超级席多蓝恩',
  Ttar: '班基拉斯',
  Zard: '喷火龙',
  Rilla: '轰擂金刚猩',
  Bax: '戟脊龙',
  Mpod: '具甲武者',
  Venu: '妙蛙花',
  Kanga: '袋兽',
  Aero: '化石翼龙',
  Dramp: '老翁龙',
  Grampa: '老翁龙',
  Chomp: '烈咬陆鲨',
  Goli: '具甲武者',
  'M-Chomp': '超级烈咬陆鲨',
  'M-Garchomp': '超级烈咬陆鲨',
  'm-glim': '超级晶光花',
  DonTatsu: '吃吼霸+米立龙', // Dondozo + Tatsugiri
  // 常见拼写错误（标题里原样出现）
  Salamance: '暴飞龙',
  Gardevior: '沙奈朵',
  Frosslas: '雪妖女',
  Pidgiot: '大比鸟',
  Tyrannitar: '班基拉斯',
  Raichur: '雷丘',
  Floetter: '花叶蒂',
  Torkal: '煤炭龟',
}
Object.assign(pokemon, nicknames)

// ---- 模板词 / 打法名（长短语在前，运行时按长度倒序匹配） ----
// 注意：短词若作子串会误伤别的词（如 Rain 会吃掉 Terrain 里的 rain、
// Ice 会吃掉 Nice 里的 ice），所以 Trick / Room / Ice / Fire / Mega / Six
// 放到 wholeWord（整词匹配），不在这里作子串替换。
const words = {
  'Current Season': '当前赛季',
  'PublicSix-Pokémon Roster': '公开六只队伍',
  'PublicSix-Pokemon Roster': '公开六只队伍',
  PublicTeam: '公开队伍',
  'Hyper Offense': '强攻',
  'Trick Room': '戏法空间',
  Trickroom: '戏法空间',
  Tailroom: '顺风戏法空间',
  Tailwind: '顺风',
  Balance: '平衡',
  'Sandstorm': '沙暴',
  'Psyspam': '超能力压制',
  'terrainspam': '场地压制',
  'Shell Smash': '破壳',
  'ShellSmash': '破壳',
  'BattleRoom': '对战空间',
  'Expanding Force': '广域战力',
  'Grass': '草',
  'Grassy': '青草',
  'Sleep': '睡眠',
  'Toxic': '剧毒',
  'Perish': '灭亡之歌',
  'Counter': '反制',
  'Weather': '天气',
  'Terrain': '场地',
  'Regional': '地区赛',
  'Champion': '冠军',
  'Championships': '锦标赛',
  'Finalist': '决赛选手',
  'Winner': '优胜者',
  'Victory Road': '胜利之路',
  'Victory': '胜利',
  'Worlds': '世界赛',
  'Masterball': '大师球',
  'masterball': '大师球',
  'Second Team': '二队',
  'Second': '第二',
  'Updated': '已更新',
  'Latest': '最新',
  'Teams': '队伍',
  'Team': '队伍',
  'team': '队伍',
  'Doubles': '双打',
  'Singles': '单打',
  'Public': '公开',
  'Score': '分数',
  'Roster': '阵容',
  'Season': '赛季',
  'Current': '当前',
  'Core': '核心',
  'Rain': '雨天',
  'rain': '雨天',
  'Sand': '沙暴',
  'sand': '沙暴',
  'Sun': '晴天',
  'sun': '晴天',
  'Snow': '雪天',
  'snow': '雪天',
  'Psychic': '超能力',
  'Psych': '超能力',
  'Steel': '钢',
  'Dragon': '龙',
  'dragon': '龙',
  'Big': '大',
  'Hard': '硬核',
  'Simple': '简单',
  'Speed': '速度',
  'Anti': '针对',
  'anti': '针对',
  'Super': '超级',
  "'s": '的',
  'Expanding': '广域',
  'Force': '战力',
  'Feather Dance': '羽毛舞',
  'With': '带',
  'with': '带',
  'w/': '带',
  'Base': '基础',
  'Alolan': '阿罗拉',
  'Galarian': '伽勒尔',
  'Hisuian': '洗翠',
  'Paldean': '帕底亚',
  'Alola': '阿罗拉',
  'Galar': '伽勒尔',
  'Hisui': '洗翠',
  'Paldea': '帕底亚',
}

// ---- 短词 / 缩写（必须整词匹配，避免把 Trick 里的 tr、Nice 里的 ice 吃掉） ----
const wholeWord = {
  TR: '戏法空间',
  tr: '戏法空间',
  HO: '强攻',
  MC: '超级',
  Mega: '超级',
  MEGA: '超级',
  mega: '超级',
  Trick: '戏法',
  trick: '戏法',
  Room: '空间',
  room: '空间',
  Ice: '冰',
  Fire: '火',
  Six: '六只',
}

const out = {
  generatedAt: new Date().toISOString(),
  note: '队伍标题汉化映射：pokemon（宝可梦名，含超级进化与常见昵称）、words（模板词/打法名）、wholeWord（短缩写，整词匹配）。种子标题保持英文原文，展示时才替换。',
  pokemon,
  words,
  wholeWord,
}
fs.writeFileSync('src/data/seed/title-names.json', JSON.stringify(out, null, 1), 'utf8')
console.log('pokemon entries:', Object.keys(pokemon).length)
console.log('words entries:', Object.keys(words).length)
console.log('wholeWord entries:', Object.keys(wholeWord).length)
console.log('wrote src/data/seed/title-names.json')
