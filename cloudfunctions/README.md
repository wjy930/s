# 云函数（v1.1.5）

作者编辑自己的帖子、删除任何帖子/评论、改“作者的话”，要走服务端——集合是 READONLY 预设，
客户端直接改/删只能动本机发的文档。这里三个函数都用服务端管理员权限操作数据库，
调用前先验作者口令（服务端算 SHA-256 比对）。

## 函数

| 函数 | 入参 | 作用 |
| --- | --- | --- |
| `updateBoardItem` | `{ id, content, password }` | 改作者自己帖子的内容（只许 `isAuthor === true` 的帖子） |
| `deleteBoardItem` | `{ kind: 'post' \| 'comment', id, password }` | 删任何帖子或评论；删帖子连同清掉它的评论与点赞 |
| `setAuthorMessage` | `{ text, password }` | 改“作者的话”：upsert `author_message/author-words` 的 `text`（≤500 字，空字符串表示清空回占位文案） |

三个函数里的 `AUTHOR_PASSWORD_HASH` 是公开值（与 App 内 `src/config.ts` 一致，
只有哈希、没有口令明文）。**换口令时要同步改这三个文件里的哈希并重新部署。**

`setAuthorMessage` 写完后要在控制台新建 `author_message` 集合，权限模板选“所有用户可读，仅创建者可读写”（READONLY 预设）：读是公开的（所有用户看关于页都能读到），写只走云函数（服务端管理员权限，不受规则限制）。

## 部署（控制台，环境 liberal-jay-d1gzr6ef1638e7107）

1. 云开发控制台 → 云函数 → 新建云函数，函数名填 `updateBoardItem`（或 `deleteBoardItem`、`setAuthorMessage`），
   运行环境选 Node.js，创建方式选“空白模板”/“从头创建”。
2. 把对应文件夹里的 `index.js` 与 `package.json` 内容贴进去（或本地上传整个文件夹）。
3. 点“部署”/“上传并部署”，等状态变成“部署成功”。控制台会自动按 `package.json` 装 `wx-server-sdk`。
4. 三个函数都部署完后，在 App 里验证：作者解锁 → 编辑自己的帖子能保存、删别人的帖子/评论能成功、关于页“作者的话”改完刷新还在。
5. 不用改数据库安全规则（READONLY 预设不动），不用给函数配触发器（App 直接调）。

## 本地测试（可选）

```bash
node -e "const f=require('./cloudfunctions/deleteBoardItem/index.js'); f.main({kind:'comment',id:'x',password:'错口令'}).then(console.log)"
# 应返回 { ok: false, error: '口令不正确' }（不连数据库也能验口令逻辑）
```

`wx-server-sdk` 只在云函数运行环境里装，本地没有时上面这条会报找不到模块——
鉴权逻辑可用桩测：见 `/tmp/test-setAuthorMessage.cjs`（拦截 `wx-server-sdk` 后
调 `setAuthorMessage`，错口令/空口令/缺口令都应返回 `{ ok: false, error: '口令不正确' }`，
且不碰数据库）。只测鉴权拒绝路径，不要用真实口令、不要往真实集合写测试数据。

注意：函数里不要写口令明文、不要记口令日志。
