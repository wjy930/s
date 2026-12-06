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
  const hit = tiers.filter((t) => t >= 0)
  return hit.length ? Math.min(...hit) : -1
}
