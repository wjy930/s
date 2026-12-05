/**
 * 应用级配置。作者与打赏配置位：收款码图片、微信号、抖音号等用户提供后填入；
 * 留空时界面显示“待提供”，绝不用假二维码占位。
 * 后端：腾讯云开发 CloudBase（直连数据库，匿名登录，不用云函数）。
 * 环境 ID 不是密钥，可写进代码；App 内绝不放 SecretId / SecretKey。
 */

export const APP_VERSION = '1.0.6'

/** 腾讯云开发 CloudBase 环境 ID（免费环境，控制台 → 环境总览可查）。 */
export const CLOUDBASE_ENV_ID = 'liberal-jay-d1gzr6ef1638e7107'

export const AUTHOR_GITHUB = 'https://github.com/wjy930'
export const AUTHOR_WECHAT_ID = '' // 用户提供微信号后填入
export const AUTHOR_DOUYIN_ID = '' // 用户提供抖音号后填入

/** 收款码图片：把图片放进 public/donate/，填相对路径（如 'donate/wechat.png'）；留空表示待提供。 */
export const DONATE_WECHAT_QR = 'donate/wechat.png'
