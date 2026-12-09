// Sprite lookup + prefetch mechanics checks for v1.3.3 (dev tool, not shipped).
// Bundled with esbuild (same urlPlugin as scenario-v133.mjs) and eval'd in
// the jsdom window, so it exercises the REAL getSeedSpriteUrl /
// getSeedSpriteFallback / startSpritePrefetch, not a reimplementation.
// The harness stubs window.fetch (sprite hosts -> fake 200 + record) and
// window.caches (match returns a hit for fetched URLs) before eval'ing this.
import { getSeedSpriteFallback, getSeedSpriteUrl } from '../src/lib/api'
import { startSpritePrefetch } from '../src/lib/sprite-prefetch'

interface CheckResult {
  name: string
  ok: boolean
  detail: string
}

const results: CheckResult[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok, detail })
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

async function main(): Promise<void> {
  // --- 1. 归一化查找：括号/空格/连字符写法都命中同一张图 ---
  const cases: Array<[string, string | undefined, boolean | undefined, string]> = [
    ['Ninetales (Alola)', undefined, undefined, 'https://cdn.pikalytics.com/images/championssprites/ninetales_alola.png'],
    ['Ninetales Alola', undefined, undefined, 'https://cdn.pikalytics.com/images/championssprites/ninetales_alola.png'],
    ['Ninetales-Alola', undefined, undefined, 'https://cdn.pikalytics.com/images/championssprites/ninetales_alola.png'],
    ['Floette (Eternal)', '超级进化', true, 'https://cdn.pikalytics.com/images/championssprites/floette_eternal.png'],
    ['Floette-Eternal', '超级进化', true, 'https://cdn.pikalytics.com/images/championssprites/floette_eternal.png'],
    ['Tatsugiri', '超级进化', true, 'https://cdn.pikalytics.com/images/championssprites/tatsugiri_curly_mega.png'],
    ['Tatsugiri (Droopy)', '超级进化', true, 'https://cdn.pikalytics.com/images/championssprites/tatsugiri_droopy_mega.png'],
    ['Tatsugiri Stretchy', '超级进化', true, 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/10324.png'],
    ['Tatsugiri (Droopy)', undefined, undefined, 'https://cdn.pikalytics.com/images/championssprites/tatsugiri_droopy.png'],
    ['Registeel', undefined, undefined, 'https://cdn.pikalytics.com/images/championssprites/registeel.png'],
    ['Phalanx', '超级进化', true, 'https://cdn.pikalytics.com/images/championssprites/falinks_mega.png'],
    ['Latias (Mega)', undefined, undefined, 'https://cdn.pikalytics.com/images/championssprites/latias_mega.png'],
  ]
  for (const [en, form, mega, expected] of cases) {
    const got = await getSeedSpriteUrl(en, form, mega)
    check(`lookup ${en}|${form ?? ''}`, got === expected, `got ${got ?? '(null)'}`)
  }

  // --- 2. 回落地址：构建期预解析，不现网查 ---
  const fbTatsu = await getSeedSpriteFallback('Tatsugiri', '超级进化', true)
  check(
    'fallback Tatsugiri mega artwork is 10322',
    !!fbTatsu.artwork && fbTatsu.artwork.includes('/10322.png'),
    fbTatsu.artwork ?? '(none)',
  )
  check(
    'fallback Tatsugiri mega pixel is 10322',
    !!fbTatsu.pixel && fbTatsu.pixel.includes('/10322.png'),
    fbTatsu.pixel ?? '(none)',
  )
  const fbNine = await getSeedSpriteFallback('Ninetales (Alola)', undefined, undefined)
  check(
    'fallback Ninetales Alola artwork is 10104',
    !!fbNine.artwork && fbNine.artwork.includes('/10104.png'),
    fbNine.artwork ?? '(none)',
  )
  const fbRegi = await getSeedSpriteFallback('Registeel', undefined, undefined)
  check(
    'fallback Registeel artwork is 379',
    !!fbRegi.artwork && fbRegi.artwork.includes('/379.png'),
    fbRegi.artwork ?? '(none)',
  )

  // --- 3. 预取机制：小列表，伪造 fetch/caches ---
  // 用 App 永远不会拉的假地址，避免与 App 自身的后台预取互相污染。
  const fetched: string[] = ((window as unknown as { __fetchedSpriteUrls?: string[] }).__fetchedSpriteUrls ?? [])
  const KEY = 'pca:__spriteCheckDone'
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
  const before = fetched.length
  startSpritePrefetch(KEY, [
    'https://cdn.pikalytics.com/images/championssprites/__check_registeel.png',
    'https://cdn.pikalytics.com/images/championssprites/__check_ninetales.png',
    'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/19999.png',
    'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/19999.png',
    // 图鉴已覆盖的 1–1025 号原画：必须跳过，不拉。
    'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/25.png',
  ])
  // 2s 延迟启动 + 300ms 验缓存 × 批；等完成。
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    try {
      const done = JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as string[]
      if (done.length >= 4) break
    } catch {
      /* ignore */
    }
  }
  const isOurs = (u: string) => u.includes('__check_') || u.includes('19999')
  const added = fetched.slice(before).filter(isOurs)
  check('prefetch fetched the 4 non-covered urls', added.length === 4, added.join(', '))
  check(
    'prefetch skipped dex-covered artwork 25',
    !added.some((u) => u.includes('/official-artwork/25.png')),
    added.join(', '),
  )
  let done: string[] = []
  try {
    done = JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as string[]
  } catch {
    /* ignore */
  }
  check('prefetch marked 4 done in localStorage', done.length === 4, done.join(', '))
  // 幂等：再启动一次不再拉。（只数本测试自己的假地址：App 自己的后台预取也在跑。）
  const before2 = fetched.filter(isOurs).length
  startSpritePrefetch(KEY, [
    'https://cdn.pikalytics.com/images/championssprites/__check_registeel.png',
    'https://cdn.pikalytics.com/images/championssprites/__check_ninetales.png',
  ])
  await sleep(3500)
  const after2 = fetched.filter(isOurs).length
  check('prefetch second start refetches nothing', after2 === before2, `before ${before2} after ${after2}`)

  ;(window as unknown as { __spriteCheck: CheckResult[] }).__spriteCheck = results
}

void main()
