// jsdom 验证入口（v1.3.0，开发工具，不随 App 发版）：
// 直接静态挂载“我的配队”+ 投稿表单，绕开计算器里 import('./my-teams')
// 的动态 import，让 esbuild 能打成单个 IIFE 在 jsdom 里跑。
// 用法见 verify/scenario-v130.mjs。
import { mountMyTeams } from '../src/tabs/my-teams'
import { mountUpload } from '../src/tabs/upload'

const app = document.getElementById('app')
if (!app) throw new Error('no #app')
const teamsHost = document.createElement('div')
teamsHost.id = 'teamsHost'
const uploadHost = document.createElement('div')
uploadHost.id = 'uploadHost'
app.append(teamsHost, uploadHost)
mountMyTeams(teamsHost)
mountUpload(uploadHost)
