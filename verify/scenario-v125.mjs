/**
 * v1.2.5 回归（开发工具）：「作者的话」改规则——每次打开都弹 + “不再提醒”。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v125 verify/scenario-v125.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 360 下用 VIEWPORT_W=360 再跑一次。
 *
 * 桩：同 v118，inject 在每次导航前包一层 window.fetch——只有 author_message
 * 文档读取走桩（文案取自 localStorage pca:test-author-message，'' 表示空文档→404），
 * 其余请求（匿名登录等）全部放行到真实 CloudBase。线上 author_message 文档
 * 一字未动；不碰真实作者口令。
 *
 * 覆盖（v1.2.5 新规则）：
 * (a) 新设备、文案已写 → 打开弹一次；
 * (b) 不勾“不再提醒”关掉 → 重进 → 又弹（每次打开都弹）；
 * (c) 勾“不再提醒”再关 → 重进 → 不弹，且 muted hash = 该文案哈希；
 * (d) 文案改了 → 重进 → 又弹一次（新哈希未被静音）；
 * (e) 文案为空 → 不弹；(f) 作者已验证解锁 → 不弹；
 * (g) 更新公告正在弹时 → 作者弹窗顺延到下次启动。
 */
export const inject = `(() => {
  const ORIG_FETCH = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (typeof url === 'string' && url.includes('/collections/author_message/documents/author-words')) {
      const raw = window.localStorage.getItem('pca:test-author-message')
      if (raw !== null) {
        if (raw === '') {
          return new Response(JSON.stringify({ error: { code: 'DATABASE_DOCUMENT_NOT_EXIST' } }), { status: 404, headers: { 'content-type': 'application/json' } })
        }
        return new Response(JSON.stringify({ _id: 'author-words', text: raw, updatedAt: '2026-12-06T00:00:00.000Z' }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
    }
    return ORIG_FETCH(input, init)
  }
})()`

const WAIT = `(async (ms) => { await new Promise((r) => setTimeout(r, ms || 1000)) })`

const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const djb2 = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(16) };
const modalState = () => {
  const authorEl = document.querySelector('.author-message-modal-text');
  const changelogEl = document.querySelector('.changelog-ok');
  return {
    authorShown: !!authorEl,
    authorText: authorEl ? authorEl.textContent : null,
    authorTitle: document.querySelector('.modal[aria-label="作者的话"] h2')?.textContent ?? null,
    authorHasOk: !!document.querySelector('.author-message-ok'),
    authorHasMute: !!document.querySelector('.author-message-mute-check'),
    authorMuteLabel: document.querySelector('.author-message-mute')?.textContent?.trim() ?? null,
    changelogShown: !!changelogEl,
    mutedHash: localStorage.getItem('pca:author-message-muted-hash'),
  };
};
const click = (sel) => { const el = document.querySelector(sel); if (el) el.click(); return !!el };
`

export const steps = [
  {
    name: 'a0-setup-dismiss-changelog',
    url: 'http://localhost:8001/',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const before = modalState()
      click('.changelog-ok')
      await sleep(500)
      localStorage.setItem('pca:test-author-message', '测试文案A')
      localStorage.removeItem('pca:author-message-muted-hash')
      localStorage.removeItem('pca:author-message-seen-hash')
      return { before, afterDismiss: modalState() }
    })()`,
    shot: 'a0-setup.png',
  },
  {
    name: 'a1-reload',
    eval: `(() => { location.reload(); return 'reloading' })()`,
  },
  {
    name: 'a2-popup-shows',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, expectHash: djb2('测试文案A'), pass: s.authorShown && s.authorText === '测试文案A' && s.authorTitle === '作者的话' && s.authorHasOk && s.authorHasMute && s.authorMuteLabel === '不再提醒' && !s.changelogShown }
    })()`,
    shot: 'a2-popup.png',
  },
  {
    name: 'b1-dismiss-no-mute-reload',
    eval: `(async () => {
      ${H}
      const clicked = click('.author-message-ok')
      await sleep(800)
      const mutedHash = localStorage.getItem('pca:author-message-muted-hash')
      location.reload()
      return { clicked, mutedHash, modalGone: !document.querySelector('.author-message-modal-text') }
    })()`,
  },
  {
    name: 'b2-popup-again-every-open',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, pass: s.authorShown && s.authorText === '测试文案A' && !s.changelogShown }
    })()`,
    shot: 'b2-popup-again.png',
  },
  {
    name: 'c1-mute-and-close-reload',
    eval: `(async () => {
      ${H}
      const box = document.querySelector('.author-message-mute-check')
      if (box) box.checked = true
      const clicked = click('.author-message-ok')
      await sleep(800)
      const mutedHash = localStorage.getItem('pca:author-message-muted-hash')
      location.reload()
      return { clicked, mutedHash, expectHash: djb2('测试文案A') }
    })()`,
  },
  {
    name: 'c2-no-popup-muted',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, pass: !s.authorShown && !s.changelogShown && s.mutedHash === djb2('测试文案A') }
    })()`,
    shot: 'c2-muted.png',
  },
  {
    name: 'd1-change-message-reload',
    eval: `(() => { localStorage.setItem('pca:test-author-message', '测试文案B'); location.reload(); return 'reloading' })()`,
  },
  {
    name: 'd2-popup-again-new-hash',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, expectHash: djb2('测试文案B'), pass: s.authorShown && s.authorText === '测试文案B' }
    })()`,
    shot: 'd2-popup-new.png',
  },
  {
    name: 'd3-dismiss-no-mute-reload',
    eval: `(async () => {
      ${H}
      const clicked = click('.author-message-ok')
      await sleep(800)
      location.reload()
      return { clicked }
    })()`,
  },
  {
    name: 'd4-popup-again-every-open-b',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, pass: s.authorShown && s.authorText === '测试文案B' && s.mutedHash === djb2('测试文案A') }
    })()`,
    shot: 'd4-popup-again-b.png',
  },
  {
    name: 'e1-empty-message-reload',
    eval: `(() => { localStorage.setItem('pca:test-author-message', ''); location.reload(); return 'reloading' })()`,
  },
  {
    name: 'e2-no-popup-empty',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, pass: !s.authorShown }
    })()`,
    shot: 'e2-empty.png',
  },
  {
    name: 'f1-author-unlocked-reload',
    eval: `(() => { localStorage.setItem('pca:test-author-message', '测试文案C'); localStorage.setItem('pca:author-unlocked', '1'); location.reload(); return 'reloading' })()`,
  },
  {
    name: 'f2-no-popup-author',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      localStorage.removeItem('pca:author-unlocked')
      return { ...s, pass: !s.authorShown }
    })()`,
    shot: 'f2-author.png',
  },
  {
    name: 'g1-changelog-blocks-reload',
    eval: `(() => { localStorage.setItem('pca:test-author-message', '测试文案D'); localStorage.removeItem('pca:changelog-seen:1.2.5'); location.reload(); return 'reloading' })()`,
  },
  {
    name: 'g2-changelog-first',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, pass: s.changelogShown && !s.authorShown }
    })()`,
    shot: 'g2-changelog-first.png',
  },
  {
    name: 'g3-dismiss-changelog-reload',
    eval: `(async () => {
      ${H}
      const clicked = click('.changelog-ok')
      await sleep(500)
      location.reload()
      return { clicked }
    })()`,
  },
  {
    name: 'g4-author-deferred-shows',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState()
      return { ...s, pass: s.authorShown && s.authorText === '测试文案D' && !s.changelogShown }
    })()`,
    shot: 'g4-author-deferred.png',
  },
  {
    name: 'g5-cleanup-dismiss',
    eval: `(async () => {
      ${H}
      const clicked = click('.author-message-ok')
      await sleep(500)
      return { clicked }
    })()`,
  },
]
