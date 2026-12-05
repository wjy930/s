/**
 * 分析 511 支队伍标题里的英文词：提取所有字母 token，统计出现次数，
 * 并标出哪些是队员英文名（speciesEn）、哪些是形态/模板词。
 * 输出到 /tmp/title-tokens.json（供人工核对建映射表）。
 */
import fs from 'node:fs'
const teams = JSON.parse(fs.readFileSync('src/data/seed/teams.json', 'utf8'))
const allNames = JSON.parse(fs.readFileSync('src/data/seed/all-species-names.json', 'utf8'))
const nameMap = allNames.names // slug -> {zh, pinyin}

// slug -> 展示用英文名（首字母大写、连字符转空格/保留特殊形式）
function slugToDisplay(slug) {
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

// 所有队员英文名集合（speciesEn）-> 中文名
const memberEnToZh = new Map()
for (const t of teams) {
  for (const m of t.members || []) {
    if (m.speciesEn && m.speciesZh && !memberEnToZh.has(m.speciesEn)) {
      memberEnToZh.set(m.speciesEn, m.speciesZh)
    }
  }
}

// 标题 token 统计（只取 pokefeed + pokemonchamp，因为只有它们要汉化）
const tokenCount = new Map()
const tokenSources = new Map()
for (const t of teams) {
  if (t.source !== 'pokefeed' && t.source !== 'pokemonchamp') continue
  const title = t.title || ''
  // 拆出字母序列（含连字符内的词，如 PublicSix-Pokémon 拆成 PublicSix / Pok / mon——先按空白/符号拆）
  const parts = title.split(/[\s｜·：:,\/()\[\]]+/).filter(Boolean)
  for (const p of parts) {
    // 去掉首尾非字母
    const tok = p.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
    if (!tok) continue
    tokenCount.set(tok, (tokenCount.get(tok) || 0) + 1)
    if (!tokenSources.has(tok)) tokenSources.set(tok, new Set())
    tokenSources.get(tok).add(t.source)
  }
}

const rows = [...tokenCount.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(([tok, n]) => ({
    tok,
    n,
    sources: [...(tokenSources.get(tok) || [])].join(','),
    isMemberEn: memberEnToZh.has(tok),
    memberZh: memberEnToZh.get(tok) || null,
  }))

fs.writeFileSync('/tmp/title-tokens.json', JSON.stringify(rows, null, 1), 'utf8')
console.log('distinct tokens:', rows.length)
console.log('memberEn count:', memberEnToZh.size)
console.log('--- top 60 tokens ---')
for (const r of rows.slice(0, 60)) {
  console.log(`${r.n}\t${r.tok}\t${r.isMemberEn ? 'MEMBER:' + r.memberZh : ''}\t${r.sources}`)
}
console.log('--- tokens that are member En names (all) ---')
const memberToks = rows.filter((r) => r.isMemberEn)
console.log('count:', memberToks.length)
console.log(memberToks.map((r) => r.tok).join(', '))
