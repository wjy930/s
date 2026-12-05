/**
 * 队伍标题汉化（展示时处理，种子保持英文原文）。
 * 映射表见 src/data/seed/title-names.json（scripts/gen-title-names.mjs 生成）：
 *  - pokemon：宝可梦名（含超级进化、常见昵称），子串替换，最长优先；
 *  - words：模板词 / 打法名，子串替换，最长优先；
 *  - wholeWord：短词 / 缩写，整词匹配（避免把 Trick 里的 tr、Nice 里的 ice 吃掉）。
 * 替换顺序：HTML 实体解码 → pokemon → words → wholeWord。
 * 没进表的英文（如生僻的 1 次玩家缩写、地名、人名）原样保留，不硬翻。
 */

import titleNames from '../data/seed/title-names.json'

interface TitleNames {
  pokemon?: Record<string, string>
  words?: Record<string, string>
  wholeWord?: Record<string, string>
}

const MAP = titleNames as TitleNames

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 按 key 长度倒序（最长优先），避免短名先吃掉长名（如 Mew 吃掉 Mewtwo）。 */
function sortedEntries(map: Record<string, string> | undefined): Array<[string, string]> {
  if (!map) return []
  return Object.entries(map).sort((a, b) => b[0].length - a[0].length)
}

const POKEMON_ENTRIES = sortedEntries(MAP.pokemon)
const WORD_ENTRIES = sortedEntries(MAP.words)
const WHOLE_WORD_ENTRIES = sortedEntries(MAP.wholeWord)

/** HTML 实体解码（标题里有 &amp; / &#x27; 这类来源站转义），同时把弯引号统一成直引号。 */
function decodeEntities(s: string): string {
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

/**
 * 把英文标题翻成中文展示。
 * 只处理英文部分：数字、战绩（11-3-0）、分数、赛制号（M-8/M-9）、已有中文原样保留。
 * 末尾统一收拾空格：删词（如 Place / For）留下的多余空格、标点前的空格都去掉。
 */
export function localizeTitle(title: string): string {
  let out = decodeEntities(title)
  for (const [en, zh] of POKEMON_ENTRIES) {
    if (!en) continue
    out = out.replace(new RegExp(escapeRegExp(en), 'gi'), zh)
  }
  for (const [en, zh] of WORD_ENTRIES) {
    if (!en) continue
    out = out.replace(new RegExp(escapeRegExp(en), 'gi'), zh)
  }
  for (const [en, zh] of WHOLE_WORD_ENTRIES) {
    if (!en) continue
    out = out.replace(new RegExp(`\\b${escapeRegExp(en)}\\b`, 'gi'), zh)
  }
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([，,。；：、）】}])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim()
}

/**
 * 展示标题里允许保留的拉丁字符（不触发回退）：
 * 赛制号 M-D / M-C / M-1~M-9、战绩 11-3-0、数字（含 3.1 这类版本号）、
 * 赛事缩写 VR / VGC（中文圈约定俗成，见“VR十一月挑战赛”）、
 * 超级进化后缀 X / Y / Z（贴在中文名后，如喷火龙Y、烈咬陆鲨Z）。
 * 除此之外还剩拉丁字母的，说明标题没翻干净。
 */
const ALLOW_RE = /M-[DC\d]|VR|VGC|\d+-\d+-\d+|\d+(\.\d+)?/g

export function hasLeftoverEnglish(localized: string): boolean {
  const stripped = localized
    .replace(ALLOW_RE, '')
    .replace(/([一-鿿])\s*[XYZ]\b/g, '$1')
  return /[A-Za-z]/.test(stripped)
}

export interface TitleMember {
  speciesZh?: string
  speciesEn?: string
  isMega?: boolean
}

/** 按队伍前两只成员生成干净中文标题（如“甲贺忍蛙 + 风妖精队”，超级进化带“超级”前缀）。 */
export function memberTitle(members: TitleMember[]): string {
  const names = (members ?? [])
    .slice(0, 2)
    .map((m) => `${m.isMega ? '超级' : ''}${m.speciesZh ?? m.speciesEn ?? ''}`)
    .filter(Boolean)
  if (!names.length) return ''
  return `${names.join(' + ')}队`
}

/**
 * 展示用标题：先按映射表汉化；汉化后还剩英文（原文是无意义代号、玩家缩写、
 * 拼写错误等，翻不干净）的，整条换成按成员生成的干净中文标题，
 * 不再出现“The new 大 6”这种半英半中。
 */
export function displayTitle(
  title: string,
  members?: TitleMember[],
): string {
  const loc = localizeTitle(title)
  if (members?.length && hasLeftoverEnglish(loc)) {
    const fb = memberTitle(members)
    if (fb) return fb
  }
  return loc
}
