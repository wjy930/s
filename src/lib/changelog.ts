/**
 * 更新公告：每版一条（版本号 + 几条简短改动），新版在前。
 * v1.0.6 / v1.0.5 写细则；更早的版本只列版本号（notes 为空）。
 * 往后加新版时在数组最前面加一条即可。
 */
import { APP_VERSION } from '../config'

export interface ChangelogEntry {
  version: string
  notes: string[]
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.0.15',
    notes: [
      '锁定页面缩放：双击、双指缩放均不可用，页面固定不再放大（代价是双指缩放也被禁掉）',
    ],
  },
  {
    version: '1.0.14',
    notes: [
      '特性图鉴只显示官方给过的特性：60 个占位特性（无中文名、无说明、无宝可梦拥有）不再列出',
      '面影辉映补上拥有者：厄诡椪',
      '禁掉双击缩放和点输入框放大：所有输入框字号统一 16px，点按不再有灰色闪光',
      '招式/特性详情加能力变化数值：如剑舞“攻击 +2 级（×2）”、威吓“对手攻击 -1 级（×2/3）”',
    ],
  },
  {
    version: '1.0.13',
    notes: [
      '修顶栏：刘海/挖孔屏不再压住导航，导航与下方内容左右对齐',
      '修图鉴网格横向溢出：三列不再被左右裁切',
      '招式名全量补齐：938 招都有中文名，习得表不再出现英文',
      '图鉴详情页点特性看详情；新增招式图鉴、特性图鉴（可搜中文/英文/拼音）',
      '点哪行、详情就贴哪行下面展开（图鉴、计算器、招式/特性图鉴统一）',
      '招式行属性图标按宝冠军色上色、去掉灰色药丸底盘',
      '点搜索框后页面不再左右滑动',
    ],
  },
  {
    version: '1.0.12',
    notes: [
      '图鉴网格去分层：原画直接放在白卡上，不再套灰框',
      '图鉴冷打开更快：首屏先出、其余懒加载，约快一半',
      '修图鉴详情页属性图标变形（所有宝可梦）与大尾立身高丢失',
      '图鉴详情页弱点/抗性/免疫去掉长方形药丸，只留图标+名字+倍率',
      '队伍标题翻干净了：511 支全部是中文，翻不干净的改用成员名组合',
    ],
  },
  {
    version: '1.0.11',
    notes: [
      '图鉴网格改回官方原画（像素图下线）',
      '图鉴图片加缓存：第一次打开后，第二次打开基本秒出',
      '修 PWA 一直停在旧版：新版发布后自动更新',
      '去掉多余的框：相克表总结、队伍标签、计算器攻防区等只留内容本身',
      '布局细节精修：导航、筛选、菜单更像原生 App',
    ],
  },
  {
    version: '1.0.10',
    notes: [
      '图鉴打开更快：网格改用 96px 小图，首屏图像基本秒出',
      '精灵图改走 jsDelivr CDN，国内打开更稳',
      '详情页大图仍是官方原画',
    ],
  },
  {
    version: '1.0.9',
    notes: [
      '队伍标题汉化（宝可梦名、超级进化、打法名都显示中文）',
      '图鉴搜索框切走再回来自动清空',
      '修留言板路由：直接打开 #/feedback 就能进留言板',
      '留言板加作者标识：作者验证后发的留言带“作者”徽标',
    ],
  },
  {
    version: '1.0.8',
    notes: [
      '图鉴详情页形态名全部汉化（米立龙等）',
      '图鉴分类改成简体中文',
      '弱点 / 抗性 / 免疫加上属性图标',
      '宝可梦名联想补全中文名（再搜不到只剩英文的）',
      '搜索支持拼音（输 mililong、xi 都能找到）',
      '盲点计算拆成打击面和联防两块，属性图标带颜色',
      '清掉 8 支违反道具条款的队伍（同一队不能带重复道具）',
    ],
  },
  {
    version: '1.0.6',
    notes: [
      '留言板回来了（腾讯云开发）',
      '玩家投稿回来了',
      '租借码复制统计回来了',
      '相克表说明改成「左侧是攻击属性，顶部是防御属性」',
      '属性图标改成方块',
    ],
  },
  { version: '1.0.5', notes: ['队伍数据同步到 519 支'] },
  { version: '1.0.4', notes: [] },
  { version: '1.0.3', notes: [] },
  { version: '1.0.2', notes: [] },
  { version: '1.0.1', notes: [] },
  { version: '1.0.0', notes: [] },
]

/** 当前版本的公告条目（没有则返回 undefined）。 */
export function currentChangelogEntry(): ChangelogEntry | undefined {
  return CHANGELOG.find((e) => e.version === APP_VERSION)
}

const SEEN_KEY_PREFIX = 'pca:changelog-seen:'

export function hasSeenChangelog(version: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY_PREFIX + version) === '1'
  } catch {
    return false
  }
}

export function markChangelogSeen(version: string): void {
  try {
    localStorage.setItem(SEEN_KEY_PREFIX + version, '1')
  } catch {
    /* 忽略 */
  }
}
