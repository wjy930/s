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

/** 对中/英文名取最好档位（任一命中即命中；-1 为都不命中）。 */
export function bestNameTier(
  query: string,
  nameZh: string | undefined,
  nameEn: string,
): number {
  const tiers = [matchTier(query, nameEn)]
  if (nameZh) tiers.push(matchTier(query, nameZh))
  const hit = tiers.filter((t) => t >= 0)
  return hit.length ? Math.min(...hit) : -1
}
