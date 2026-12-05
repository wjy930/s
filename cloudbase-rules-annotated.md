# CloudBase 数据库安全规则 · 中文注释版

对应文件：`cloudbase-rules.json`（控制台粘贴用，每集合复制其中一块）。

## 先说清楚：规则能防什么、不能防什么

CloudBase 的安全规则是一种「文档级」开关，写在每个集合上。它能做的只有三件事：

1. **谁能读**（`read`）、**谁能新建**（`create`）、**谁能改**（`update`）、**谁能删**（`delete`）。
2. **新建时检查几个字段的值**——比如「留言类型必须是这四种之一」。
3. **彻底关掉某类操作**——比如「点赞记录只许新建，不许改、不许删」。

它**做不到**下面这些（规则的表达式语言里没有「字符串长度」「数组长度」「类型判断」这些函数）：

- 拦不住「留言内容超过 1000 字」「称呼超过 30 字」——这个由 App 端校验（`src/lib/feedback.ts` 的 `validateFeedback`），超了根本发不出去。
- 拦不住「队伍不是 6 只」「招式不是 4 个」「特性没填」「能力点合计不是 66」——这个由 App 端严格校验（`src/tabs/upload.ts` 的 `validateDrafts`，与 Worker 服务端校验同一套标准），不合规的直接拒掉，不提交。
- 拦不住「有人故意刷很多条留言」——没有服务器就做不到服务端限流。App 端有本机限流（同一台设备 1 小时内最多发 5 条），但懂技术的人绕过 App 直接调接口是拦不住的。留言量很小，真有人刷时在控制台手动删即可。

所以这套规则是「防君子 + 防误操作」，真正的细校验在 App 里。两者加起来，才是完整的防护。

---

## 四个集合的规则（逐条说明）

### 1. feedback（留言）

```json
{
  "read": true,
  "create": "doc.kind in ['反馈问题','提建议','提供收款码','其他']",
  "update": false,
  "delete": false
}
```

- `read: true`——所有人都能读留言列表。留言板本来就是公开的，所有人可见。
- `create`——新建留言时，只允许 `kind`（留言类型）是「反馈问题 / 提建议 / 提供收款码 / 其他」这四种之一。防的是：有人往里写类型乱填的脏数据（比如 kind 写成别的东西），App 读到后无法分类。
- `update: false`——谁都不能改别人的留言。防的是：有人把别人的留言内容改掉。
- `delete: false`——谁都不能删留言。防的是：有人把别人的留言删掉。真要删脏留言时，由你在控制台手动删。

### 2. feedback_likes（点赞）

```json
{
  "read": true,
  "create": true,
  "update": false,
  "delete": false
}
```

- `read: true`——所有人都能读点赞记录。App 靠读它来算每条留言有几个赞。
- `create: true`——允许新建点赞。这里没有枚举字段可校验，所以直接放行；真正的去重靠「文档 ID」。
- `update: false` / `delete: false`——**只许新建，不许改、不许删**。防的是：
  - 有人改掉一条点赞记录的 `messageId`，把赞挪到别的留言上；
  - 有人删掉别人的点赞，让一条留言的赞数变少；
  - 有人重复点赞：点赞的文档 ID 是 `留言ID_设备ID`，同一个人对同一条留言只能建一条记录，重复点时因为文档已存在、这次操作算「改」，会被 `update: false` 挡下，App 收到错误后视为「已点过」，不会重复计数。

### 3. user_teams（玩家上传的队伍）

```json
{
  "read": true,
  "create": "doc.format in ['double','single']",
  "update": false,
  "delete": false
}
```

- `read: true`——所有人都能读玩家上传的队伍。队伍列表本来就是公开的。
- `create`——新建队伍时，只允许 `format`（赛制）是 `double`（双打）或 `single`（单打）。防的是：赛制乱填的脏数据进列表，App 筛选双打/单打时会出错。
- `update: false`——谁都不能改别人上传的队伍。防的是：有人把别人的队伍配置改掉。
- `delete: false`——谁都不能删别人上传的队伍。防的是：有人把别人的队伍删掉。真要删违规队伍时，由你在控制台手动删。

### 4. team_copy_events（租借码复制统计）

```json
{
  "read": true,
  "create": true,
  "update": false,
  "delete": false
}
```

- `read: true`——所有人都能读统计记录（App 目前只写不读，留着以后做「复制次数榜」时用）。
- `create: true`——允许新建统计行。这里没有枚举字段可校验，直接放行。
- `update: false` / `delete: false`——**只许新建，不许改、不许删**。防的是：有人改掉或删掉统计记录，让某支队伍的复制次数变多或变少。统计的次数就是行数，行数只能涨不能改，数字才可信。

---

## 字段名说明（给以后维护的人）

CloudBase 文档里的字段名用**驼峰**（和 App 的类型一致），与 Supabase / Worker 数据库里的下划线字段名一一对应：

| CloudBase 文档字段 | Supabase / Worker 字段 | 含义 |
|---|---|---|
| `nickname` | `nickname` | 留言称呼 |
| `kind` | `type` | 留言类型 |
| `content` | `content` | 留言内容 |
| `deviceId` | `device_id` | 设备匿名 ID |
| `createdAt` | `created_at` | 创建时间 |
| `messageId` | `message_id` | 被点赞的留言 ID |
| `voter` | `voter` | 点赞人的设备 ID |
| `teamKey` | `team_key` | 被复制租借码的队伍 ID |
| `rentalCode` | `rental_code` | 租借码 |
| `format` | `format` | 赛制 double / single |
| `winRate` | `win_rate` | 胜率 |
| `rentalCode` | `rental_code` | 租借码 |
| `updatedAt` | `updated_at` | 更新时间 |
