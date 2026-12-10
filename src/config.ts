/**
 * 应用级配置。作者与打赏配置位：收款码图片、微信号、抖音号等用户提供后填入；
 * 留空时界面显示“待提供”，绝不用假二维码占位。
 * 后端：腾讯云开发 CloudBase（直连数据库，匿名登录，不用云函数）。
 * 环境 ID 不是密钥，可写进代码；App 内绝不放 SecretId / SecretKey。
 */

export const APP_VERSION = '1.3.5-beta.1'

/**
 * 内测版构建开关（仅 beta 分支为 true，公开版 main 永远 false）。
 * 为 true 时 App 启动先走作者口令门禁（见 src/lib/beta-gate.ts），
 * 未验证不渲染、不注册 SW、不拉数据；公开版不受任何影响。
 */
export const BETA_BUILD = true

/** 安卓 APK 下载地址：腾讯云开发静态托管固定地址，每次发版后新 APK 都会传到这里。 */
export const APK_DOWNLOAD_URL =
  'https://liberal-jay-d1gzr6ef1638e7107-1551118673.tcloudbaseapp.com/app-debug.apk'

/** 腾讯云开发 CloudBase 环境 ID（免费环境，控制台 → 环境总览可查）。 */
export const CLOUDBASE_ENV_ID = 'liberal-jay-d1gzr6ef1638e7107'

export const AUTHOR_GITHUB = 'https://github.com/wjy930'
/** 开源仓库（Star 入口跳这里；更新检查也走这个仓库的 Release）。 */
export const REPO_URL = 'https://github.com/wjy930/s'
export const AUTHOR_WECHAT_ID = '' // 用户提供微信号后填入
export const AUTHOR_DOUYIN_ID = '' // 用户提供抖音号后填入

/**
 * 作者验证口令的 SHA-256（只存哈希，不存明文口令）。
 * 口令本身不写进代码，由助理另行转告作者；作者在 App 内“更多 → 作者验证”
 * 输一次即解锁本机作者身份（存 localStorage），之后发的留言自动带“作者”标识。
 * 注意：这是客户端校验，只能挡住随手冒充——懂行的人直接调数据库接口仍可伪造，
 * 真要彻底防伪造得靠服务端校验；本应用这个量级用口令门槛已够用。
 * 换口令：算新口令的 SHA-256 替换这里，重新发版。
 */
export const AUTHOR_PASSWORD_HASH =
  '169faabc3887a7653cb3e9269464e6ed8711e898fb554b5843e143e772c541ec'

/** 收款码图片：把图片放进 public/donate/，填相对路径（如 'donate/wechat.png'）；留空表示待提供。 */
export const DONATE_WECHAT_QR = 'donate/wechat.png'
