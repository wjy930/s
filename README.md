# 宝冠军绘卷 — 独立版 PWA / Android 应用

非官方粉丝工具，与 Nintendo / Creatures Inc. / GAME FREAK inc. 无关。
Pokémon © Nintendo / Creatures Inc. / GAME FREAK inc.

Pokémon Champions 高手队伍配置、官方使用率、图鉴与伤害计算。
呈现效果与「宝冠军高手队伍配置」空间一致，只多出「更多」菜单里的
打赏作者 / 联系作者入口。

Vite + vanilla TypeScript（无框架），移动优先，iPhone 优先，桌面端可用。

## 平台

只做两条线：**安卓 APK**（GitHub Releases 直接下载安装）+ **iOS PWA**
（GitHub Pages + 添加到主屏幕）。**鸿蒙不适配**，不加任何鸿蒙相关内容。

## 功能

- **队伍配置**：MetaPulse / poch.ms / pokemonchamp.club 三站种子队伍
  （构建时同步，当前 704 支），来源筛选、双打/单打切换、中英文名搜索
  （高亮，子序列匹配：如「布拨」可搜到巴布土拨，连续匹配排前、跳字排后）、
  收藏、展开看完整六只配置（道具/特性/性格/能力点数/招式）、
  胜率/对局数/使用人数、名次徽章、租借码展示与复制、52px 精灵图；
  列表分页（先显示 30 支，点“显示更多”每次 +30）。
- **使用率**：Pokémon HOME 官方排位数据，经 championsbattledata.com API
  浏览器实时拉取；赛季选择器 M9·当前～M1、双打/单打切换；榜单只有名次，
  没有每只宝可梦的使用率百分比；点宝可梦看详情（招式/道具/特性/性格
  带占比、最常见能力点数分配、队友只显示名次）。
- **图鉴**：PokeAPI 实时拉取，九个世代可点开；世代列表与详情页右下角
  有橙红悬浮按钮「← 世代目录」「← 返回这一世代」；形态切换（含 Mega
  X/Y/Z 等新形态）与闪光切换；宝可梦名搜索用子序列匹配
  （前缀 > 连续包含 > 跳字）；习得表明确标注为主系列习得表，
  不是宝冠军习得表。
- **计算器**：宝冠军 50 级规则（能力点数每项 0–32、合计 66，无个体值）；
  伤害计算 / 能力值 / 速度线 / 数据对比 / 打击联防盲点（×4 描红边并有
  「最高 ×4！」行）/ 队伍编辑（Showdown 导出）。所有宝可梦名选择器
  用子序列匹配；招式合法性分三档标注（M9 实战出现 / 核心表收录 / 未核验），
  未核验的绝不写成“宝冠军可学”。
- **常用资料**：18×18 属性相克表（OP.GG CDN 官方宝冠军属性图标）、
  性格修正、能力等级、招式优先度、异常状态、天气、场地、规则速记；
  八个板块标题用游戏内道具像素图。天气名称按游戏内正式叫法：
  晴天 / 雨天 / 沙暴 / 雪天（「大晴天」是招式名，不是天气名）。
- **玩家上传**：只保留「粘贴配置（Showdown 文本）」和「逐只填写」
  两种方式（没有租借码导入——没有任何公开接口能解析任意租借码）；
  逐只填写的宝可梦中文名输入框带联想下拉（子序列匹配）；
  提交前做服务端同款校验。云端同步走 Supabase `user_teams` 表；
  未配置时仅保存在本机并明确提示。
- **更多菜单**：打赏作者 / 联系作者 / 关于本应用。

## 数据：实时 vs 构建时种子

- **浏览器实时拉取**（CORS 开放）：championsbattledata.com（使用率）、
  PokeAPI（图鉴/招式/属性）、OP.GG CDN（属性图标）。
- **构建时种子**（打包进应用、离线可用）：三站队伍
  （`src/data/seed/teams.json`）、中文名映射（`names.json`）、
  成员精灵图地址（`sprites.json`）。种子用 `npm run sync-data` /
  `npm run sync-sprites` 刷新；队伍数据每天变，种子会过期，
  刷新节奏见 `.github/workflows/` 的定时任务（如有）。
- 队伍种子里来源没公布的字段（如 poch.ms 不公布能力点数）显示“未公布”，
  绝不编造；47 个无中文译名的名称（如宝冠军原创超级石/招式）显示英文原文。

## 开发

```bash
npm install
npm run dev        # 开发服务器
npm run build      # tsc + vite build → dist/
npm run preview    # 预览生产构建
npm run sync-data      # 同步队伍种子到 src/data/seed/（MetaPulse / poch.ms / pokemonchamp.club）
npm run sync-sprites   # 解析种子队伍成员精灵图到 src/data/seed/sprites.json
npm run cap:sync   # 同步 web 资源到 Android 工程
```

## 结构

- `src/main.ts` — hash 路由（#/teams、#/usage、#/dex、#/calculator、#/reference、#/about），桌面顶栏 / 移动底栏
- `src/more.ts` — “更多”菜单：打赏作者 / 联系作者 / 关于本应用
- `src/config.ts` — Supabase 配置 + 作者/打赏配置位（GitHub、微信号、收款码图片路径）
- `src/styles.css` — 设计系统令牌（颜色/圆角/阴影只定义在这里；Modern Minimal，橙红主色 #E8382A）
- `src/lib/types.ts` — 共享类型契约（Team / UsageEntry / DexEntry 等）
- `src/lib/api.ts` — 数据层（种子队伍 + 使用率 API）
- `src/lib/pokeapi.ts` — PokeAPI 客户端（图鉴/招式，内存 + localStorage 缓存）
- `src/lib/calc.ts` — 伤害/能力值/速度线/联防计算（纯函数）
- `src/lib/reference-data.ts` — 常用资料静态数据
- `src/lib/names.ts` — 中文名映射（种子 + 懒加载 PokeAPI）
- `src/lib/search.ts` — 宝可梦名检索：前缀 > 连续包含 > 跳字子序列
- `src/lib/user-teams.ts` — 玩家上传队伍的本地存储与云端合并
- `src/lib/supabase.ts` — Supabase `user_teams` 接入（原生 fetch 调 PostgREST）
- `src/lib/store.ts` — localStorage（收藏 / 最近页签 / 图鉴状态）
- `src/tabs/*.ts` — 五个页签 + 上传页（各配独立 CSS）
- `scripts/sync-data.mjs` — 队伍种子同步（MetaPulse / poch.ms / pokemonchamp.club）
- `scripts/resolve-sprites.mjs` — 成员精灵图解析（PokeAPI）
- `docs/data-sources.md` — 各数据源可拉取性与 CORS 实测（2026-12-04）
- `docs/publish-plan.md` — 发布计划（推送、Release 验证、下载二维码）
- `public/sw.js` — Service Worker（App Shell cache-first，API network-first 永不缓存）
- `public/icons/` — 应用图标：用户提供的吃饼干仙子伊布图（暖白底+柔光+三颗小星星，无框）

## 部署

- GitHub Pages：push 到 main 自动部署 `dist/`（`.github/workflows/pages.yml`）
- Android APK：发布 Release 时自动构建 debug APK（`.github/workflows/android-apk.yml`）
- 发布后必须实际验证：从 Release 下载 APK 校验能安装、Pages 的 PWA 能打开安装，
  不要只看 CI 变绿。详见 `docs/publish-plan.md`。

## 环境变量

复制 `.env.example` 为 `.env`，填入 Supabase URL 与 anon key（后续提供）。
未配置时玩家上传仅保存在本机，界面会明确提示“云端同步未配置”。

Supabase 建表（`user_teams`，含 RLS 策略）见 `src/lib/supabase.ts` 顶部注释；
service_role key 绝不能放进前端或发给任何人。

## 打赏与联系作者

- 入口：顶栏右侧「更多」→ 打赏作者 / 联系作者 / 关于本应用（关于页 `#/about`）。
- 打赏：微信 / 支付宝收款码。图片由用户提供后放进 `public/donate/`，在 `src/config.ts` 填 `DONATE_WECHAT_QR` / `DONATE_ALIPAY_QR`（相对路径，如 `donate/wechat.png`）；未提供时显示“收款码待作者提供”，不用假二维码占位。
- 联系作者：先链 GitHub https://github.com/wjy930；微信号等用户提供后填 `src/config.ts` 的 `AUTHOR_WECHAT_ID`。
