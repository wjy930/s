/**
 * updateBoardItem：作者编辑自己的留言板帖子（服务端，v1.1.5）。
 *
 * 为什么要走云函数：集合是 READONLY 预设（读取全部、修改本人数据），
 * 客户端直接改只能改本机发的文档；作者换设备后改不了自己的帖子。
 * 云函数用服务端管理员权限操作数据库，归属按“作者身份”（isAuthor）
 * 不按 deviceId，换设备也能改。
 *
 * 入参：{ id, content, password }
 *   id：帖子文档 ID（feedback 集合）
 *   content：新内容（必填，≤1000 字）
 *   password：作者口令明文（HTTPS 传，函数内算 SHA-256 比对，不记日志、
 *   不落盘；客户端只在内存里留一份，页面一关就没）
 * 返回：{ ok: true } 或 { ok: false, error: '原因' }
 * 安全：只许改 isAuthor === true 的帖子（别人的帖子直接拒绝）；
 * AUTHOR_PASSWORD_HASH 是公开值（与 App 内 src/config.ts 一致，
 * 只有哈希、没有口令明文）。换口令时改这里 + 重新部署本函数。
 *
 * SDK 注意（2026-12-06 实测）：不要用 wx-server-sdk——它是给微信小程序
 * 云函数用的，在腾讯云开发 SCF 函数里拿不到 secretId/secretKey，数据库
 * 写操作会报 -501007 missing secretId or secretKey。
 * @cloudbase/node-sdk 会自动读 SCF 环境注入的 TENCENTCLOUD_SECRETID /
 * SECRETKEY / SESSIONTOKEN，不用在代码里放任何密钥。
 * 另外 node-sdk 的 doc.set/update 直接传原始数据，不要包 { data }，
 * 那是 wx-server-sdk 4.x 的写法。
 */
const cloudbase = require('@cloudbase/node-sdk')
const crypto = require('crypto')

const app = cloudbase.init({ env: 'liberal-jay-d1gzr6ef1638e7107', accessKey: process.env.CLOUDBASE_APIKEY })
const db = app.database()

const AUTHOR_PASSWORD_HASH =
  '169faabc3887a7653cb3e9269464e6ed8711e898fb554b5843e143e772c541ec'
const CONTENT_MAX = 1000

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

exports.main = async (event) => {
  const { id, content, password } = event || {}
  if (typeof password !== 'string' || sha256Hex(password) !== AUTHOR_PASSWORD_HASH) {
    return { ok: false, error: '口令不正确' }
  }
  if (typeof id !== 'string' || !id) {
    return { ok: false, error: '帖子不存在' }
  }
  const text = typeof content === 'string' ? content.trim() : ''
  if (!text) return { ok: false, error: '请写留言内容' }
  if (text.length > CONTENT_MAX) return { ok: false, error: `留言最多 ${CONTENT_MAX} 字` }
  let doc = null
  try {
    doc = await db.collection('feedback').doc(id).get()
  } catch (e) {
    doc = null
  }
  if (!doc || !doc.data) return { ok: false, error: '帖子不存在' }
  if (doc.data.isAuthor !== true) {
    return { ok: false, error: '只能编辑作者本人的帖子' }
  }
  await db.collection('feedback').doc(id).update({
    content: text,
    updatedAt: new Date().toISOString(),
  })
  return { ok: true }
}
