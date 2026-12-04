/**
 * 应用级配置。作者与打赏配置位：收款码图片、微信号、抖音号等用户提供后填入；
 * 留空时界面显示“待提供”，绝不用假二维码占位。
 * 注意：服务器已去掉（v1.0.4），不再有 Supabase / Worker 后端配置。
 */

export const APP_VERSION = '1.0.5'

export const AUTHOR_GITHUB = 'https://github.com/wjy930'
export const AUTHOR_WECHAT_ID = '' // 用户提供微信号后填入
export const AUTHOR_DOUYIN_ID = '' // 用户提供抖音号后填入

/** 收款码图片：把图片放进 public/donate/，填相对路径（如 'donate/wechat.png'）；留空表示待提供。 */
export const DONATE_WECHAT_QR = 'donate/wechat.png'
