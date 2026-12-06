/**
 * v1.2.0 补测（开发工具）：v118 f2 失败是场景写死 1.1.10 的旧 key 导致，
 * 不是 App 回归。用当前版本 1.2.0 的 key 重测“更新公告优先、作者的话顺延”。
 * 用法：RELAY_PORT=18081 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v120-v118fix verify/scenario-v118fix.mjs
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

const H = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false };
const modalState = () => {
  const authorEl = document.querySelector('.author-message-modal-text');
  return {
    changelogShown: !!document.querySelector('.changelog-ok'),
    authorShown: !!authorEl,
    authorText: authorEl ? authorEl.textContent : null,
  };
};
`

export const steps = [
  {
    name: 'g0-setup',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      window.confirm = () => true;
      localStorage.setItem('pca:test-author-message', '测试文案D');
      localStorage.removeItem('pca:author-message-seen-hash');
      // 先把当前版本更新公告点掉（模拟用户已看过 1.2.0 公告）
      document.querySelector('.changelog-ok')?.click();
      await new Promise((r) => setTimeout(r, 500));
      return { seen120: localStorage.getItem('pca:changelog-seen:1.2.0') };
    })()`,
  },
  {
    name: 'g1-changelog-blocks',
    eval: `(() => {
      // 把 1.2.0 公告改回“未看过”，同时作者的话也是新的 → 应先弹公告，作者的话顺延
      localStorage.setItem('pca:test-author-message', '测试文案D');
      localStorage.removeItem('pca:author-message-seen-hash');
      localStorage.removeItem('pca:changelog-seen:1.2.0');
      location.reload();
      return 'reloading';
    })()`,
  },
  {
    name: 'g2-changelog-first',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState();
      return { ...s, pass: s.changelogShown && !s.authorShown };
    })()`,
    shot: 'g2-changelog-first.png',
  },
  {
    name: 'g3-dismiss-changelog-reload',
    eval: `(async () => {
      ${H}
      const clicked = click('.changelog-ok');
      await sleep(500);
      location.reload();
      return { clicked };
    })()`,
  },
  {
    name: 'g4-author-deferred-shows',
    waitMs: 8000,
    eval: `(async () => {
      ${H}
      const s = modalState();
      return { ...s, pass: s.authorShown && s.authorText === '测试文案D' && !s.changelogShown };
    })()`,
    shot: 'g4-author-deferred.png',
  },
]
