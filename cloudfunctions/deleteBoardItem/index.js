/**
 * deleteBoardItem：作者管理删除留言板帖子 / 评论（服务端，v1.1.5）。
 *
 * 为什么要走云函数：集合是 READONLY 预设（读取全部、修改本人数据），
 * 客户端直接删只能删本机发的文档，别人的帖子/评论删不了。
 * 云函数用服务端管理员权限操作数据库，作者验证解锁后可删任何帖子与评论。
 *
 * 入参：{ kind, id, password }
 *   kind：'post'（feedback 集合）或 'comment'（feedback_comments 集合）
 *   id：文档 ID
 *   password：作者口令明文（HTTPS 传，函数内算 SHA-256 比对，不记日志、
 *   不落盘；客户端只在内存里留一份，页面一关就没）
 * 返回：{ ok: true } 或 { ok: false, error: '原因' }
 * 删帖子时会连同清掉该帖的评论与点赞，避免孤儿数据。
 * 安全：AUTHOR_PASSWORD_HASH 是公开值（与 App 内 src/config.ts 一致，
 * 只有哈希、没有口令明文）。换口令时改这里 + 重新部署本函数。
 *
 * SDK 注意（2026-12-06 实测）：不要用 wx-server-sdk——它是给微信小程序
 * 云函数用的，在腾讯云开发 SCF 函数里拿不到 secretId/secretKey，数据库
 * 写操作会报 -501007 missing secretId or secretKey。
 * @cloudbase/node-sdk 会自动读 SCF 环境注入的 TENCENTCLOUD_SECRETID /
 * SECRETKEY / SESSIONTOKEN，不用在代码里放任何密钥。
 */
const cloudbase = require('@cloudbase/node-sdk')
const crypto = require('crypto')

const app = cloudbase.init({ env: 'liberal-jay-d1gzr6ef1638e7107', accessKey: process.env.CLOUDBASE_APIKEY })
const db = app.database()

const AUTHOR_PASSWORD_HASH =
  '169faabc3887a7653cb3e9269464e6ed8711e898fb554b5843e143e772c541ec'

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

exports.main = async (event) => {
  const { kind, id, password } = event || {}
  if (typeof password !== 'string' || sha256Hex(password) !== AUTHOR_PASSWORD_HASH) {
    return { ok: false, error: '口令不正确' }
  }
  if (typeof id !== 'string' || !id) {
    return { ok: false, error: '内容不存在' }
  }
  if (kind === 'comment') {
    let doc = null
    try {
      doc = await db.collection('feedback_comments').doc(id).get()
    } catch (e) {
      doc = null
    }
    if (!doc || !doc.data) return { ok: false, error: '评论不存在' }
    await db.collection('feedback_comments').doc(id).remove()
    return { ok: true }
  }
  if (kind !== 'post') return { ok: false, error: '参数错误' }
  let doc = null
  try {
    doc = await db.collection('feedback').doc(id).get()
  } catch (e) {
    doc = null
  }
  if (!doc || !doc.data) return { ok: false, error: '帖子不存在' }
  await db.collection('feedback').doc(id).remove()
  // 连同清掉该帖的评论与点赞，避免孤儿数据。
  const [comments, likes] = await Promise.all([
    db
      .collection('feedback_comments')
      .where({ messageId: id })
      .limit(1000)
      .get()
      .catch(() => ({ data: [] })),
    db
      .collection('feedback_likes')
      .where({ messageId: id })
      .limit(1000)
      .get()
      .catch(() => ({ data: [] })),
  ])
  const removals = []
  for (const row of comments.data || []) {
    removals.push(
      db.collection('feedback_comments').doc(row._id).remove().catch(() => null),
    )
  }
  for (const row of likes.data || []) {
    removals.push(
      db.collection('feedback_likes').doc(row._id).remove().catch(() => null),
    )
  }
  await Promise.all(removals)
  return { ok: true }
}
