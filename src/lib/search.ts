/**
 * 宝可梦名字检索：子序列（跳字）匹配（与空间一致的标准）。
 *
 * 规则：
 *  - 连续匹配排前面：前缀（tier 0）> 连续包含（tier 1）
 *  - 跳字子序列匹配排后面（tier 2）：查询串的每个字按顺序出现在名字里，
 *    中间可以隔着别的字，如「布拨」命中巴布土拨（布第 2 字、拨第 4 字），
 *    「巴土拨」同样命中。
 *  - 英文不区分大小写；查询串里的空白会被忽略。
 *  - iOS 输入法组字时会在音节间加空格（显示「la di」）或撇号
 *    （「la'di」），归一化时一并去掉，匹配只看字母本身。
 */

/** 查询归一化：去空白与撇号、转小写（组字分隔符不参与匹配）。 */
export function normalizeQuery(query: string): string {
  return query.replace(/[\s'’‘`´]/g, '').toLowerCase()
}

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
  const q = normalizeQuery(query)
  if (!q) return -1
  const t = normalizeQuery(text)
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
  const q = normalizeQuery(query)
  if (!q) return -1
  const { flat, boundaries } = prepPinyin(pinyin)
  if (!flat) return -1
  if (!flat.startsWith(q) && !flat.includes(q) && !isSubsequence(q, flat)) return -1
  if (flat.startsWith(q) && boundaries.has(q.length)) return 0
  if (flat.startsWith(q) || flat.includes(q)) return 1
  return 2
}

/**
 * 地区形态的中文名前缀别名：名表里地区形态的 zh 只有基础名
 * （arcanine-hisui 的 zh 是「风速狗」，没有「洗翠」），搜「洗」
 * 永远命中不了。按英文名后缀（slug 的 -hisui 或展示名的 Hisui）
 * 补一个「洗翠风速狗」别名参与匹配，只影响检索、不改显示名。
 */
const REGIONAL_ALIASES: Array<{ suffix: string; zh: string; pinyin: string }> = [
  { suffix: 'hisui', zh: '洗翠', pinyin: 'xi cui' },
  { suffix: 'alola', zh: '阿罗拉', pinyin: 'a luo la' },
  { suffix: 'galar', zh: '伽勒尔', pinyin: 'jia le er' },
  { suffix: 'paldea', zh: '帕底亚', pinyin: 'pa di ya' },
]

function regionalAlias(
  nameZh: string | undefined,
  nameEn: string,
  pinyin?: string | undefined,
): { zh: string; pinyin?: string } | null {
  if (!nameZh) return null
  const en = nameEn.toLowerCase()
  for (const r of REGIONAL_ALIASES) {
    if ((en.endsWith(`-${r.suffix}`) || en.endsWith(` ${r.suffix}`)) && !nameZh.startsWith(r.zh)) {
      return { zh: r.zh + nameZh, pinyin: pinyin ? `${r.pinyin} ${pinyin}` : undefined }
    }
  }
  return null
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
  if (nameZh) tiers.push(mixedZhFallbackTier(query, nameZh))
  const alias = regionalAlias(nameZh, nameEn, pinyin)
  if (alias) {
    tiers.push(matchTier(query, alias.zh))
    if (alias.pinyin) {
      tiers.push(matchPinyinTier(query, alias.pinyin))
      tiers.push(matchMixedTier(query, alias.zh, alias.pinyin))
    }
  }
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
  const alias = regionalAlias(nameZh, nameEn, pinyin)
  return {
    zh: nameZh
      ? minOrNeg(
          minOrNeg(matchTier(query, nameZh), mixedZhFallbackTier(query, nameZh)),
          alias ? matchTier(query, alias.zh) : -1,
        )
      : -1,
    en: matchTier(query, nameEn),
    // 混合查询（中文+拼音混打，如 “大niu”）算拼音来源：它本质上是按拼音找中文名。
    py: minOrNeg(
      minOrNeg(
        pinyin ? matchPinyinTier(query, pinyin) : -1,
        nameZh && pinyin ? matchMixedTier(query, nameZh, pinyin) : -1,
      ),
      alias?.pinyin
        ? minOrNeg(matchPinyinTier(query, alias.pinyin), matchMixedTier(query, alias.zh, alias.pinyin))
        : -1,
    ),
  }
}
const CJK_OR_LATIN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]|[a-z]+/gi

/**
 * 混合查询的汉字兜底档位（tier 3，排在真组合匹配之后）：
 * 查询是汉字+拼音混打、但拼音段对不上这个名字（或这条数据根本
 * 没有拼音表，如计算器招式筛选）时，只要已提交的汉字部分对得上
 * 名字就保留——组字中途不该把列表刷空。如「拉帝ya」对拉帝欧斯：
 * 拼音段 ya 对不上 ou，不算组合命中，但汉字「拉帝」对得上，
 * 以 tier 3 排在拉帝亚斯（tier 0）后面；鸭嘴火兽汉字部分对不上，
 * 不会出现（之前只按 ya 匹配时它排最前，就是这个 bug）。
 */
export function mixedZhFallbackTier(query: string, nameZh: string): number {
  const q = normalizeQuery(query)
  if (!CJK_RE.test(q) || !/[a-z]/i.test(q)) return -1
  const cjk = [...q].filter((ch) => CJK_RE.test(ch)).join('')
  if (!cjk) return -1
  return matchTier(cjk, nameZh) >= 0 ? 3 : -1
}

/**
 * 混合查询匹配（中文 + 拼音混打，如 “拉帝ya” / “da狃” / “拉diya”）：
 * 查询按汉字 / 拼音段切成单元，名字按汉字（配音节）切成单元，单元按顺序
 * 对上：汉字单元要字相同；拼音段可以是一个音节的前缀（ya → 亚），
 * 也可以跨多个音节——全拼前缀（diya → 帝亚、diy → 帝亚打一半）或
 * 首字母串（ys → 亚斯）。拼音输入中途部分上屏时就会出现这种串：
 * 打 “ladiya” 先选了「拉帝」，剩下 “ya” 还在组字，查询是「拉帝ya」；
 * 先选了「拉」，剩下 “diya”，查询是「拉diya」。
 * 档位：从名字开头连续对上 0 / 中间连续对上 1 / 跳字对上 2 / 不匹配 -1。
 */
export function matchMixedTier(query: string, nameZh: string, pinyin: string): number {
  const q = normalizeQuery(query)
  if (!q) return -1
  // 纯中文或纯拼音走原有匹配，这里只处理两者混打。
  const hasCjk = CJK_RE.test(q)
  const hasLatin = /[a-z]/i.test(q)
  if (!hasCjk || !hasLatin) return -1
  const syllables = pinyin.split(/\s+/).filter(Boolean).map((s) => s.toLowerCase())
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
  const nameChars = [...nameZh]

  /** 拼音段从名字第 ni 字起能吃掉几字（全拼前缀跨音节 / 首字母串），
   * 返回所有可能的吃法（字数）。 */
  const latinConsumptions = (py: string, ni: number): number[] => {
    const out: number[] = []
    // 全拼前缀：py 是 syllables[ni..] 拼合串的前缀，且恰好伸进最后一字。
    let flat = ''
    for (let k = 1; ni + k <= syllables.length; k++) {
      const before = flat.length
      flat += syllables[ni + k - 1]
      if (flat.startsWith(py) && py.length > before) out.push(k)
      if (flat.length >= py.length) break
    }
    // 首字母串：py 的每个字母是连续音节的首字母（ys → ya si）。
    if (
      py.length >= 2 &&
      ni + py.length <= syllables.length &&
      [...py].every((c, j) => syllables[ni + j].startsWith(c))
    ) {
      if (!out.includes(py.length)) out.push(py.length)
    }
    return out
  }

  /** 连续匹配：qUnits[qi..] 能否从名字第 ni 字起不跳字地对完。 */
  const memo = new Map<string, boolean>()
  const matchContiguous = (qi: number, ni: number): boolean => {
    if (qi === qUnits.length) return true
    if (ni >= nameChars.length) return false
    const key = `${qi},${ni}`
    const hit = memo.get(key)
    if (hit !== undefined) return hit
    const u = qUnits[qi]
    let ok = false
    if (u.ch !== undefined) {
      ok = nameChars[ni] === u.ch && matchContiguous(qi + 1, ni + 1)
    } else if (u.py !== undefined) {
      ok = latinConsumptions(u.py, ni).some((k) => matchContiguous(qi + 1, ni + k))
    }
    memo.set(key, ok)
    return ok
  }
  if (matchContiguous(0, 0)) return 0
  for (let s = 1; s < nameChars.length; s++) {
    if (matchContiguous(0, s)) return 1
  }
  // 跳字：各单元按顺序出现即可（汉字对字、拼音段按上面的吃法）。
  const memoSkip = new Map<string, boolean>()
  const matchSkipping = (qi: number, ni: number): boolean => {
    if (qi === qUnits.length) return true
    if (ni >= nameChars.length) return false
    const key = `${qi},${ni}`
    const hit = memoSkip.get(key)
    if (hit !== undefined) return hit
    const u = qUnits[qi]
    let ok = matchSkipping(qi, ni + 1)
    if (!ok && u.ch !== undefined) {
      ok = nameChars[ni] === u.ch && matchSkipping(qi + 1, ni + 1)
    } else if (!ok && u.py !== undefined) {
      ok = latinConsumptions(u.py, ni).some((k) => matchSkipping(qi + 1, ni + k))
    }
    memoSkip.set(key, ok)
    return ok
  }
  return matchSkipping(0, 0) ? 2 : -1
}
