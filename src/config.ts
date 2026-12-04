/**
 * 应用级配置。Supabase 凭据只从环境变量读（.env / CI secrets），
 * 未配置时为空字符串，supabase.ts 会据此判断“未配置”并给出明确报错。
 */

export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? ''
export const SUPABASE_ANON_KEY: string =
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''

export const APP_VERSION = '1.0.1'

/**
 * 作者与打赏配置位。收款码图片、微信号等用户提供后填入；
 * 留空时界面显示“待提供”，绝不用假二维码占位。
 */
export const AUTHOR_GITHUB = 'https://github.com/wjy930'
export const AUTHOR_WECHAT_ID = '' // 用户提供微信号后填入

/** 收款码图片：把图片放进 public/donate/，填相对路径（如 'donate/wechat.png'）；留空表示待提供。 */
export const DONATE_WECHAT_QR = ''
export const DONATE_ALIPAY_QR = 'donate/alipay.png'
