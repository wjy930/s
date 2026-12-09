/**
 * 队伍成员立绘（共享）：Pikalytics 3D 立绘 → 官方原画 → 96px 像素图的
 * 回落链（v1.1.10 任务 D 同款），供「我的配队」列表、队伍配置主列表
 * 的成员图共用。主图加载失败时自动换下一级，全部失败才隐藏——
 * 单个 CDN 抖动不再让整行变空白（v1.2.0 任务 2 的根因）。
 *
 * 未预存原画/像素地址的成员，失败时按需查一次图鉴（getPokemonDetail，
 * 带缓存）再回落；已存的无图队伍渲染时同样兜底。
 */

import { getSeedSpriteFallback, getSeedSpriteUrl, spriteMapKey } from './api'
import { getPokemonDetail, type DexDetail, type DexFormData } from './pokeapi'

/** 灰白球（用户参考图直接抠出 160×160，透明底）：未选格子 / 空槽位的占位图（v1.2.1：用户要空槽位用灰白球，照抄参考图；红白球只留在球图鉴里）。 */
export const HD_BALL_URL = '/icons/poke-ball-grey.png'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 按已存成员推断形态键（租借码/粘贴导入的队伍没存 formKey 时用）：
 * 超级进化先按特性区分 X/Y（喷火龙 X 坚硬爪子 / Y 日照），再取第一个；
 * 其它形态按中文标签匹配；都匹配不上用默认形态，编辑器里可再切。
 * （原在 my-teams.ts，移到此处供导入/回落两路共用。）
 */
export function inferFormKey(
  detail: DexDetail,
  m: { isMega?: boolean; abilityEn?: string; form?: string },
): string {
  if (m.isMega) {
    const megas = detail.forms.filter((f) => f.isMega)
    if (megas.length === 0) return detail.defaultFormKey
    if (m.abilityEn) {
      const byAbility = megas.find((f) => f.abilities.some((a) => a.nameEn === m.abilityEn))
      if (byAbility) return byAbility.key
    }
    return megas[0].key
  }
  if (m.form) {
    const byLabel = detail.forms.find((f) => f.labelZh === m.form)
    if (byLabel) return byLabel.key
  }
  return detail.defaultFormKey
}

function formOf(detail: DexDetail, formKey: string): DexFormData | undefined {
  return detail.forms.find((f) => f.key === formKey) ?? detail.forms[0]
}

/** 某成员的原画/像素回落地址（查图鉴，带缓存；查不到返回空对象）。 */
const artworkCache = new Map<string, Promise<{ artwork?: string; pixel?: string }>>()

export function resolveMemberArtwork(
  speciesEn: string,
  form?: string,
  isMega?: boolean,
): Promise<{ artwork?: string; pixel?: string }> {
  const key = spriteMapKey(speciesEn, form, isMega)
  const hit = artworkCache.get(key)
  if (hit) return hit
  const p = (async (): Promise<{ artwork?: string; pixel?: string }> => {
    try {
      const detail = await getPokemonDetail(speciesEn)
      const formKey = inferFormKey(detail, { form, isMega })
      const f = formOf(detail, formKey)
      if (!f) return {}
      return {
        ...(f.sprite ? { artwork: f.sprite } : {}),
        ...(f.spritePixel && f.spritePixel !== f.sprite ? { pixel: f.spritePixel } : {}),
      }
    } catch {
      return {}
    }
  })()
  artworkCache.set(key, p)
  return p
}

/**
 * 队伍立绘回落（供 img 内联 onerror 调用，挂在 window 上）：
 * Pikalytics 3D → 官方原画（data-artwork）→ 96px 像素图（data-pixel）→
 * 按需查图鉴补原画 → 隐藏。data-stage 记当前处在哪一级，避免循环。
 */
function teamSpriteFallback(img: HTMLImageElement): void {
  const stage = img.dataset.stage ?? '0'
  const src = img.getAttribute('src') ?? ''
  const artwork = img.dataset.artwork ?? ''
  const pixel = img.dataset.pixel ?? ''
  if (stage === '0') {
    if (artwork && src !== artwork) {
      img.dataset.stage = '1'
      img.src = artwork
      return
    }
    img.dataset.stage = '1'
    teamSpriteFallback(img)
    return
  }
  if (stage === '1') {
    if (pixel && src !== pixel) {
      img.dataset.stage = '2'
      img.src = pixel
      return
    }
    img.dataset.stage = '2'
    teamSpriteFallback(img)
    return
  }
  // 全部预存地址都试过：没查过图鉴就按需查一次（只查一次），再无回落就隐藏。
  const speciesEn = img.dataset.speciesEn ?? ''
  if (speciesEn && !img.dataset.lazy) {
    img.dataset.lazy = '1'
    void resolveMemberArtwork(speciesEn, img.dataset.form || undefined, img.dataset.mega === '1').then(
      ({ artwork: art, pixel: pix }) => {
        if (!img.isConnected) return
        if (art) img.dataset.artwork = art
        if (pix) img.dataset.pixel = pix
        if (art) {
          img.dataset.stage = '1'
          img.src = art
          return
        }
        if (pix) {
          img.dataset.stage = '2'
          img.src = pix
          return
        }
        img.onerror = null
        img.style.display = 'none'
      },
    )
    return
  }
  img.onerror = null
  img.style.display = 'none'
}

;(window as unknown as { __teamSpriteFallback: (img: HTMLImageElement) => void }).__teamSpriteFallback =
  teamSpriteFallback

export interface TeamSpriteImgOpts {
  /** 主图（Pikalytics 3D 立绘；没有时调用方先放高清球占位再由填充补上）。 */
  src: string
  alt?: string
  cls?: string
  artwork?: string
  pixel?: string
  speciesEn?: string
  form?: string
  isMega?: boolean
  /** 无主图时先放占位、稍后由 fillPendingTeamSprites 补图。 */
  pending?: boolean
}

/** 队伍成员图 img（带回落链；data-species-en 供失败时按需查图鉴）。 */
export function teamSpriteImgHtml(o: TeamSpriteImgOpts): string {
  const attrs: string[] = [
    `src="${esc(o.src)}"`,
    `alt="${esc(o.alt ?? '')}"`,
    'loading="lazy"',
    'decoding="async"',
    'referrerpolicy="no-referrer"',
    'onerror="window.__teamSpriteFallback(this)"',
  ]
  if (o.cls) attrs.push(`class="${esc(o.cls)}"`)
  if (o.artwork) attrs.push(`data-artwork="${esc(o.artwork)}"`)
  if (o.pixel) attrs.push(`data-pixel="${esc(o.pixel)}"`)
  if (o.speciesEn) attrs.push(`data-species-en="${esc(o.speciesEn)}"`)
  if (o.form) attrs.push(`data-form="${esc(o.form)}"`)
  if (o.isMega) attrs.push('data-mega="1"')
  if (o.pending) attrs.push('data-sprite-pending="1"')
  return `<img ${attrs.join(' ')}>`
}

/** 一只成员的完整立绘地址：种子立绘（Pikalytics 3D）+ 原画/像素回落。
 * 回落地址优先用构建期预解析的 sprite-fallbacks.json；种子里没有的
 * 成员（玩家上传的生僻形态）才按需查一次图鉴（v1.3.3：有种子立绘时
 * 不再同时调图鉴，渲染时不给现网加请求）。 */
const spriteCache = new Map<
  string,
  Promise<{ sprite?: string; artwork?: string; pixel?: string }>
>()

export function resolveTeamSprite(
  speciesEn: string,
  form?: string,
  isMega?: boolean,
): Promise<{ sprite?: string; artwork?: string; pixel?: string }> {
  const key = spriteMapKey(speciesEn, form, isMega)
  const hit = spriteCache.get(key)
  if (hit) return hit
  const p = (async () => {
    const sprite = await getSeedSpriteUrl(speciesEn, form, isMega)
    const fb = await getSeedSpriteFallback(speciesEn, form, isMega)
    if (sprite || fb.artwork || fb.pixel) {
      return {
        ...(sprite ? { sprite } : {}),
        ...(fb.artwork ? { artwork: fb.artwork } : {}),
        ...(fb.pixel ? { pixel: fb.pixel } : {}),
      }
    }
    // 种子里没有的成员才按需查一次图鉴（玩家上传的生僻形态）。
    const { artwork, pixel } = await resolveMemberArtwork(speciesEn, form, isMega)
    return {
      ...(artwork ? { artwork } : {}),
      ...(pixel ? { pixel } : {}),
    }
  })()
  spriteCache.set(key, p)
  return p
}

/**
 * 补齐无主图的成员图（队伍配置主列表：玩家上传队伍的成员在 fetchTeams
 * 里已套过种子立绘，仍缺图的才走到这里——按需查一次，补上就换图，
 * 查不到就留高清球占位，不留空白）。
 */
export async function fillPendingTeamSprites(root: ParentNode): Promise<void> {
  const imgs = [...root.querySelectorAll<HTMLImageElement>('img[data-sprite-pending]')]
  if (imgs.length === 0) return
  await Promise.all(
    imgs.map(async (img) => {
      const speciesEn = img.dataset.speciesEn ?? ''
      if (!speciesEn || !img.isConnected) return
      const { sprite, artwork, pixel } = await resolveTeamSprite(
        speciesEn,
        img.dataset.form || undefined,
        img.dataset.mega === '1',
      )
      if (!img.isConnected) return
      if (artwork) img.dataset.artwork = artwork
      if (pixel) img.dataset.pixel = pixel
      if (sprite) {
        img.dataset.stage = '0'
        img.src = sprite
      } else if (artwork) {
        img.dataset.stage = '1'
        img.src = artwork
      }
      img.removeAttribute('data-sprite-pending')
    }),
  )
}
