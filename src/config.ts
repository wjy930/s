/**
 * 应用级配置。Supabase 凭据优先从环境变量读（.env / CI secrets），
 * 未配置时用内置的公开值兜底——Publishable key 本来就是公开密钥，
 * 设计上要嵌进客户端，数据安全由 RLS 策略保证；service_role key
 * 绝不能出现在这里。
 */

export const SUPABASE_URL: string =
  import.meta.env.VITE_SUPABASE_URL || 'https://exsrzmuadx.supabase.co'
export const SUPABASE_ANON_KEY: string =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_uvVdmtlVd0Eb4p1uFE-sCw_2W3ADyUb'

export const APP_VERSION = '1.0.3'

/**
 * 作者与打赏配置位。收款码图片、微信号等用户提供后填入；
 * 留空时界面显示“待提供”，绝不用假二维码占位。
 */
export const AUTHOR_GITHUB = 'https://github.com/wjy930'
export const AUTHOR_WECHAT_ID = '' // 用户提供微信号后填入

/** 收款码图片：把图片放进 public/donate/，填相对路径（如 'donate/wechat.png'）；留空表示待提供。 */
export const DONATE_WECHAT_QR = 'donate/wechat.png'
