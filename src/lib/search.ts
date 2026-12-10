/**
 * 宝可梦名字检索：子序列（跳字）匹配（与空间一致的标准）。
 *
 * 规则：
 *  - 连续匹配排前面：前缀（tier 0）> 连续包含（tier 1）
 *  - 跳字子序列匹配排后面（tier 2）：查询串的每个字按顺序出现在名字里，
 *    中间可以隔着别的字，如「布拨」命中巴布土拨（布第 2 字、拨第 4 字），
 *    「巴土拨」同样命中。
 *  - 英文不区分大小写；查询串里的空白会被忽略。
 */

/** 子序列判定：query 的每个字符是否按顺序出现在 text 里（可跳字）。 */
export function isSubsequence(query: string, text: string): boolean {
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  if (!q) return true
  let qi = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++
  }
  return qi === q.length
}

/** 匹配档位：0 前缀 / 1 连续包含 / 2 跳字子序列 / -1 不匹配。 */
export function matchTier(query: string, text: string): number {
  const q = query.replace(/\s+/g, '').toLowerCase()
  if (!q) return -1
  const t = text.toLowerCase()
  if (t.startsWith(q)) return 0
  if (t.includes(q)) return 1
  if (isSubsequence(q, t)) return 2
  return -1
}

/** 拼音预处理缓存：同一条拼音串（如 "lei qiu"）在每次查询里都会被
 * 反复 split/join/toLowerCase 并重建音节边界集合；1388 条拼音是固定
 * 的，算一次缓存起来，后续查询直接复用拍平后的小写全拼与边界。 */
const pinyinPrepCache = new Map<string, { flat: string; boundaries: Set<number> }>()
function prepPinyin(pinyin: string): { flat: string; boundaries: Set<number> } {
  const hit = pinyinPrepCache.get(pinyin)
  if (hit) return hit
  // pinyin 是按音节分开的字符串（如 "xi duo lan en"）；拼合后即全拼。
  const syllables = pinyin.split(/\s+/).filter(Boolean)
  const flat = syllables.join('').toLowerCase()
  // 音节边界：前缀长度恰好是前 k 个音节之和（或整串）。
  const boundaries = new Set<number>()
  let acc = 0
  for (const s of syllables) {
    acc += s.length
    boundaries.add(acc)
  }
  const prep = { flat, boundaries }
  if (pinyinPrepCache.size < 8192) pinyinPrepCache.set(pinyin, prep)
  return prep
}

/** 拼音匹配档位（按音节边界加权）：0 音节对齐的前缀 / 1 普通前缀或连续包含 / 2 跳字子序列 / -1 不匹配。 */
export function matchPinyinTier(query: string, pinyin: string): number {
  const q = query.replace(/\s+/g, '').toLowerCase()
  if (!q) return -1
  const { flat, boundaries } = prepPinyin(pinyin)
  if (!flat) return -1
  if (!flat.startsWith(q) && !flat.includes(q) && !isSubsequence(q, flat)) return -1
  if (flat.startsWith(q) && boundaries.has(q.length)) return 0
  if (flat.startsWith(q) || flat.includes(q)) return 1
  return 2
}

/** 对中/英文名/拼音取最好档位（任一命中即命中；-1 为都不命中）。 */
export function bestNameTier(
  query: string,
  nameZh: string | undefined,
  nameEn: string,
  pinyin?: string | undefined,
): number {
  const tiers = [matchTier(query, nameEn)]
  if (nameZh) tiers.push(matchTier(query, nameZh))
  if (pinyin) tiers.push(matchPinyinTier(query, pinyin))
  if (nameZh && pinyin) tiers.push(matchMixedTier(query, nameZh, pinyin))
  const hit = tiers.filter((t) => t >= 0)
  return hit.length ? Math.min(...hit) : -1
}

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

/** 查询是不是纯拉丁字母（拼音/英文输入）：含汉字的不算。 */
export function isLatinQuery(query: string): boolean {
  const q = query.trim()
  return q.length > 0 && /[a-z]/i.test(q) && !CJK_RE.test(q)
}

export interface NameMatchTiers {
  /** 中文名匹配档位（-1 为不匹配）。 */
  zh: number
  /** 英文名匹配档位。 */
  en: number
  /** 中文名拼音匹配档位（含中文+拼音混打）。 */
  py: number
}

/**
 * 分来源取各档位（拼音优先排序用：bestNameTier 只取最小值，分不出
 * 拼音匹配还是英文匹配——同档内热门英文名总把拼音匹配挤到后面）。
 */
export function matchSourceTiers(
  query: string,
  nameZh: string | undefined,
  nameEn: string,
  pinyin?: string | undefined,
): NameMatchTiers {
  const minOrNeg = (a: number, b: number): number => {
    const hit = [a, b].filter((t) => t >= 0)
    return hit.length ? Math.min(...hit) : -1
  }
  return {
    zh: nameZh ? matchTier(query, nameZh) : -1,
    en: matchTier(query, nameEn),
    // 混合查询（中文+拼音混打，如 “大niu”）算拼音来源：它本质上是按拼音找中文名。
    py: minOrNeg(
      pinyin ? matchPinyinTier(query, pinyin) : -1,
      nameZh && pinyin ? matchMixedTier(query, nameZh, pinyin) : -1,
    ),
  }
}
const CJK_OR_LATIN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]|[a-z]+/gi

/**
 * 混合查询匹配（中文 + 拼音混打，如 “大niu” / “da狃”）：
 * 查询按汉字 / 拼音段切成单元，名字按汉字（配音节）切成单元，单元按顺序
 * 对上：汉字单元要字相同，拼音单元要音节前缀相同。iOS 拼音输入常把已选
 * 的字和未选的拼音段拼在一起（如 “大niu”），不处理就什么都搜不到。
 * 档位：从名字开头连续对上 0 / 中间连续对上 1 / 跳字对上 2 / 不匹配 -1。
 */
export function matchMixedTier(query: string, nameZh: string, pinyin: string): number {
  const q = query.replace(/\s+/g, '')
  if (!q) return -1
  // 纯中文或纯拼音走原有匹配，这里只处理两者混打。
  const hasCjk = CJK_RE.test(q)
  const hasLatin = /[a-z]/i.test(q)
  if (!hasCjk || !hasLatin) return -1
  const syllables = pinyin.split(/\s+/).filter(Boolean)
  if (!nameZh || syllables.length === 0 || syllables.length !== [...nameZh].length) return -1
  type QUnit = { ch?: string; py?: string }
  const qUnits: QUnit[] = []
  for (const m of q.matchAll(CJK_OR_LATIN_RE)) {
    const s = m[0]
    if (CJK_RE.test(s)) {
      for (const ch of s) qUnits.push({ ch })
    } else {
      qUnits.push({ py: s.toLowerCase() })
    }
  }
  if (qUnits.length === 0) return -1
  const nameUnits = [...nameZh].map((ch, i) => ({ ch, py: syllables[i]?.toLowerCase() ?? '' }))
  const matchesAt = (start: number): boolean => {
    for (let k = 0; k < qUnits.length; k++) {
      const u = qUnits[k]
      const n = nameUnits[start + k]
      if (!n) return false
      if (u.ch !== undefined) {
        if (n.ch !== u.ch) return false
      } else if (u.py !== undefined) {
        if (!n.py || !n.py.startsWith(u.py)) return false
      }
    }
    return true
  }
  if (matchesAt(0)) return 0
  for (let s = 1; s + qUnits.length <= nameUnits.length; s++) {
    if (matchesAt(s)) return 1
  }
  // 跳字：各单元按顺序出现即可（汉字对字、拼音对音节前缀）。
  let qi = 0
  for (let ni = 0; ni < nameUnits.length && qi < qUnits.length; ni++) {
    const u = qUnits[qi]
    const n = nameUnits[ni]
    const ok = u.ch !== undefined ? n.ch === u.ch : !!n.py && n.py.startsWith(u.py ?? '')
    if (ok) qi++
  }
  return qi === qUnits.length ? 2 : -1
}
