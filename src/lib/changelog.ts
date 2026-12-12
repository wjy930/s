/**
 * 更新公告：每版一条（版本号 + 一两句简短改动），新版在前。
 * 全部简版（v1.3.4 起）：每条一句话，不写长篇细则；旧版也已全部改短。
 * 往后加新版时在数组最前面加一条即可。
 */
import { APP_VERSION } from '../config'

export interface ChangelogEntry {
  version: string
  notes: string[]
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.4.0',
    notes: [
      '招式列表只列宝冠军能学的',
      '气象球按天气变属性和威力',
      '日光束等天气招式修正',
    ],
  },
  {
    version: '1.3.10',
    notes: [
      '速度线缓存修好，杀后台重进秒开',
      '搜索打一半拼音也能联想',
      '桌面端重排，图放大不拉宽',
      '联防按弱抗免算，不乱警报',
    ],
  },
  {
    version: '1.3.9',
    notes: [
      '队伍标题改为两只宝可梦名字',
      '速度线表照 Handy 版式，加双精灵比速',
      '图鉴招式表补全，超进化石加回',
      '桌面端重排，计算器四招一屏',
    ],
  },
  {
    version: '1.3.8',
    notes: [
      '赛事卡片显选手名，搜词时不限规则',
      '图鉴去掉“招式学习器”标签',
      '队伍卡片标题改成配队总结',
      '道具图标不再盖住宝可梦立绘',
    ],
  },
  {
    version: '1.3.7',
    notes: [
      '速度线速查表改成立绘格子，桌面端重做了',
      '图鉴和使用率图片秒开，队伍页冷启动不卡了',
      '队伍卡片不再裁边，计算器布局收紧了',
      '使用率小标题更清楚，桌面计算器左右分栏',
    ],
  },
  {
    version: '1.3.6',
    notes: [
      '修卡顿：图片加载与预取优化，桌面和手机都顺了',
      '租借码手机端回卡片头，队员携带物图标往左挪了点',
      '速度线自动填配置，还加了 M-D 速查表',
      '桌面端宽屏布局，配信名修正，双打默认不开',
    ],
  },
  {
    version: '1.3.5',
    notes: [
      '队伍配置页租借码收进卡片头，队员立绘上多了携带物小图标',
      '计算器收拾了一遍：一键填热门、四招一起算、结果改成卡片',
      '图鉴能左右滑切宝可梦，招式按宝冠军 / 朱紫 / 剑盾分，还标能不能学',
      '顶部页签也能左右滑；“更多”里能下载 App；闪光伊裴尔塔尔配信码已更新',
    ],
  },
  {
    version: '1.3.4',
    notes: [
      '图鉴搜索不卡了：打字时网格不再每敲一下重画',
      '联想图片等空闲再加载，后台预取打字时暂停',
    ],
  },
  {
    version: '1.3.3',
    notes: [
      '队伍里几只宝可梦没图修好了',
      '进图鉴退出能回到原来的队伍页',
      '队伍和用率页的图片会提前在后台缓存',
    ],
  },
  {
    version: '1.3.2',
    notes: [
      '队伍配置页多了“队伍 / 赛事”切换',
      '赛事队单独放赛事里，能力点显示“未公布”',
      '顶上计数和筛选顺了一遍',
    ],
  },
  {
    version: '1.3.1',
    notes: ['伤害计算两列对齐修好了'],
  },
  {
    version: '1.3.0',
    notes: [
      '队员编辑器改紧凑了，还能一键填热门',
      '伤害计算、数据对比改成卡片式',
      '道具下拉换成宝冠军可带的 92 种',
      '招式、道具名按官方中文名统一了一遍',
    ],
  },
  {
    version: '1.2.10',
    notes: ['道具图鉴删了贵重物品和剧情道具组'],
  },
  {
    version: '1.2.9',
    notes: ['道具图鉴删了招式学习组', '道具图标换成 40 像素大图，全部打进安装包'],
  },
  {
    version: '1.2.8',
    notes: ['图鉴多了“道具”分类'],
  },
  {
    version: '1.2.7',
    notes: ['招式图鉴多了 Z 招式筛选'],
  },
  {
    version: '1.2.6',
    notes: ['米立龙三种形态能正常打开了', '图鉴详情打开更快了'],
  },
  {
    version: '1.2.5',
    notes: ['“作者的话”每次打开都弹'],
  },
  {
    version: '1.2.4',
    notes: ['官方配信表进行中的排前面'],
  },
  {
    version: '1.2.3',
    notes: ['“更多”里新增“官方配信”', '图鉴原画后台全量缓存，断网也能看'],
  },
  {
    version: '1.2.2',
    notes: ['空槽位灰白球换清晰版', '队伍配置页翻起来不卡了'],
  },
  {
    version: '1.2.1',
    notes: ['空槽位换成灰白球', '队员名字恢复了'],
  },
  {
    version: '1.2.0',
    notes: ['“我的配队”搬进计算器', '计算器改成点格子选宝可梦'],
  },
  {
    version: '1.1.10',
    notes: ['队伍数据每天自动更新，不用等发版', '新增「我的配队」'],
  },
  {
    version: '1.1.8',
    notes: ['“作者的话”改版后弹一次'],
  },
  {
    version: '1.1.7',
    notes: ['招式介绍汉化', '顶栏去阴影'],
  },
  {
    version: '1.1.6',
    notes: ['胜率榜按胜率排', '超极巨形态改名'],
  },
  {
    version: '1.1.5',
    notes: ['安卓更新不用每次卸载重装', '精灵球图标改成本地内置'],
  },
  {
    version: '1.1.4',
    notes: ['属性、道具图标改走本地内置', '新增深色模式'],
  },
  {
    version: '1.1.3',
    notes: ['使用率数据内置，没网也能看', '图鉴新增精灵球、蛋群图鉴和按游戏浏览'],
  },
  {
    version: '1.1.2',
    notes: ['全 App 滚动不再卡顿', '队伍页点队员直接跳图鉴详情'],
  },
  {
    version: '1.1.1',
    notes: ['锁定页面缩放', '种族值条按属性着色'],
  },
  {
    version: '1.0.14',
    notes: ['特性图鉴只显示官方给过的特性'],
  },
  {
    version: '1.0.13',
    notes: ['招式名全量补齐', '新增招式、特性图鉴'],
  },
  {
    version: '1.0.12',
    notes: ['图鉴网格去分层', '图鉴冷打开更快'],
  },
  {
    version: '1.0.11',
    notes: ['图鉴网格改回官方原画', '图鉴图片加缓存'],
  },
  {
    version: '1.0.10',
    notes: ['图鉴打开更快', '精灵图改走 jsDelivr'],
  },
  {
    version: '1.0.9',
    notes: ['队伍标题汉化', '留言板加作者标识'],
  },
  {
    version: '1.0.8',
    notes: ['图鉴详情形态名全部汉化', '搜索支持拼音'],
  },
  {
    version: '1.0.6',
    notes: ['留言板、玩家投稿、租借码统计回来了'],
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
