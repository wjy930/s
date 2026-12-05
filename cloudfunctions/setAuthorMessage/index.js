/**
 * setAuthorMessage：作者改“作者的话”（服务端，v1.1.5）。
 *
 * 为什么要走云函数：集合是 READONLY 预设（公开读），客户端直接写
 * 不可靠（匿名身份跨设备不一致）；云函数用服务端管理员权限写
 * author_message/author-words 单条文档，改完所有用户都能看到，不用等发版。
 *
 * 入参：{ text, password }
 *   text：新内容（≤500 字；空字符串表示清空回占位文案）
 *   password：作者口令明文（HTTPS 传，函数内算 SHA-256 比对，不记日志、
 *   不落盘；客户端只在内存里留一份，页面一关就没）
 * 返回：{ ok: true } 或 { ok: false, error: '原因' }
 * 安全：AUTHOR_PASSWORD_HASH 是公开值（与 App 内 src/config.ts 一致，
 * 只有哈希、没有口令明文）。换口令时改这里 + 重新部署本函数。
 *
 * SDK 注意（2026-12-06 实测）：不要用 wx-server-sdk——它是给微信小程序
 * 云函数用的，在腾讯云开发 SCF 函数里拿不到 secretId/secretKey，数据库
 * 写操作会报 document.set:fail -501007 missing secretId or secretKey。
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
const TEXT_MAX = 500

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

exports.main = async (event) => {
  const { text, password } = event || {}
  if (typeof password !== 'string' || sha256Hex(password) !== AUTHOR_PASSWORD_HASH) {
    return { ok: false, error: '口令不正确' }
  }
  const t = typeof text === 'string' ? text.trim() : ''
  if (t.length > TEXT_MAX) return { ok: false, error: `作者的话最多 ${TEXT_MAX} 字` }
  await db.collection('author_message').doc('author-words').set({
    text: t,
    updatedAt: new Date().toISOString(),
  })
  return { ok: true }
}
