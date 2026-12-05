/**
 * 留言板页（#/feedback）：内置留言板，所有人可见、能点赞。
 * 表单：称呼可选、类型四种、内容必填限 1000 字；
 * 列表：最新在前；点赞每人每条一次（本机记录 + 服务端 unique 去重），
 * 点赞数 = 服务端行数。未配置 CloudBase 时显示“即将上线”。
 */

import './feedback.css'
import {
  FEEDBACK_CONTENT_MAX,
  FEEDBACK_KINDS,
  deleteFeedback,
  getLikedIds,
  likeFeedback,
  listFeedback,
  postFeedback,
  validateFeedback,
  type FeedbackKind,
  type FeedbackMessage,
} from '../lib/feedback'
import { getLastTab } from '../lib/store'
import { navigateTo } from '../lib/router'
import { cloudbaseConfigured, getDeviceId } from '../lib/cloudbase'
import { isAuthorUnlocked, lockAuthor } from '../lib/author'
import { openAuthorVerifyModal } from '../more'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 作者身份变化时刷新当前留言板（作者行 + 列表）。
 * window 上只绑一个监听，回调指向最近一次挂载的刷新函数；
 * 挂载不存在时调用旧闭包只会操作已脱离的 DOM，无可见影响。
 */
let currentRefreshAuthor: (() => void) | null = null
let authorChangedBound = false

function bindAuthorChanged(): void {
  if (authorChangedBound) return
  authorChangedBound = true
  window.addEventListener('author:changed', () => {
    currentRefreshAuthor?.()
  })
}

function timeText(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function messageHtml(m: FeedbackMessage): string {
  const name = m.nickname ? esc(m.nickname) : '匿名'
  const authorBadge = m.isAuthor
    ? '<span class="feedback-author-badge">作者</span>'
    : ''
  // 作者已验证的本机上，本机发的留言可删（清理测试留言 / 删自己的帖子）。
  const canDelete = isAuthorUnlocked() && m.deviceId !== null && m.deviceId === getDeviceId()
  const deleteBtn = canDelete
    ? `<button type="button" class="feedback-delete" data-delete="${esc(m.id)}" aria-label="删除这条留言">删除</button>`
    : ''
  return `
    <article class="card feedback-msg" data-msg-id="${esc(m.id)}">
      <div class="feedback-msg-head">
        <strong>${name}</strong>${authorBadge}
        <span class="feedback-kind">${esc(m.kind)}</span>
        <span class="feedback-time">${esc(timeText(m.createdAt))}</span>
      </div>
      <p class="feedback-content">${esc(m.content)}</p>
      <div class="feedback-msg-actions">
        <button type="button" class="feedback-like ${m.likedByMe ? 'liked' : ''}" data-like="${esc(m.id)}" ${m.likedByMe ? 'disabled' : ''} aria-label="点赞">${m.likedByMe ? '♥' : '♡'} ${m.likes}</button>
        ${deleteBtn}
      </div>
    </article>
  `
}

export function mountFeedback(el: HTMLElement): void {
  el.innerHTML = `
    <button type="button" class="secondary feedback-back">← 返回</button>
    <section class="card feedback-head">
      <h2>留言板</h2>
    </section>
    <div class="feedback-body"><section class="card"><p>加载中……</p></section></div>
  `

  el.querySelector('.feedback-back')?.addEventListener('click', () => {
    navigateTo(`#/${getLastTab() ?? 'teams'}`)
  })

  const body = el.querySelector('.feedback-body') as HTMLElement

  if (!cloudbaseConfigured()) {
    body.innerHTML = `<section class="card"><p>即将上线</p></section>`
    return
  }

  let messages: FeedbackMessage[] = []
  let loading = false

  const renderList = () => {
    const list = body.querySelector('.feedback-list')
    if (!list) return
    list.innerHTML =
      messages.length === 0
        ? '<section class="card"><p>还没有留言，来写第一条吧。</p></section>'
        : messages.map(messageHtml).join('')
    bindLikeButtons()
    bindDeleteButtons()
  }

  const showError = (text: string) => {
    const err = body.querySelector('.feedback-load-error')
    if (err) err.textContent = text
  }

  const load = async () => {
    if (loading) return
    loading = true
    try {
      messages = await listFeedback()
      renderList()
      showError('')
    } catch (e) {
      showError(e instanceof Error ? e.message : '加载失败，请稍后再试')
      // 加载失败时去掉一直转的“加载中……”占位，错误信息在上面一行
      const list = body.querySelector('.feedback-list')
      if (list) list.innerHTML = ''
    } finally {
      loading = false
    }
  }

  const bindDeleteButtons = () => {
    body.querySelectorAll<HTMLButtonElement>('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.delete ?? ''
        if (!id) return
        if (!window.confirm('确定删除这条留言吗？')) return
        btn.disabled = true
        try {
          await deleteFeedback(id)
          await load()
        } catch (e) {
          btn.disabled = false
          showError(e instanceof Error ? e.message : '删除失败，请稍后再试')
        }
      })
    })
  }

  const bindLikeButtons = () => {
    body.querySelectorAll<HTMLButtonElement>('[data-like]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.like ?? ''
        if (!id || getLikedIds().has(id)) return
        btn.disabled = true
        try {
          await likeFeedback(id)
          await load()
        } catch (e) {
          btn.disabled = false
          showError(e instanceof Error ? e.message : '点赞失败，请稍后再试')
        }
      })
    })
  }

  body.innerHTML = `
    <section class="card feedback-form">
      <div class="feedback-field">
        <label for="fbNickname">称呼（可选）</label>
        <input id="fbNickname" type="text" maxlength="30" autocomplete="nickname" />
      </div>
      <div class="feedback-field">
        <label for="fbKind">类型</label>
        <select id="fbKind">
          ${FEEDBACK_KINDS.map((k) => `<option value="${k}">${k}</option>`).join('')}
        </select>
      </div>
      <div class="feedback-field">
        <label for="fbContent">内容</label>
        <textarea id="fbContent" rows="4" maxlength="${FEEDBACK_CONTENT_MAX}"></textarea>
        <span class="feedback-count"><span id="fbCount">0</span>/${FEEDBACK_CONTENT_MAX}</span>
      </div>
      <p class="feedback-error" role="alert"></p>
      <button type="button" class="feedback-submit">发布留言</button>
      <div class="feedback-author-row">
        ${
          isAuthorUnlocked()
            ? `<span class="feedback-author-on">已验证作者身份 · 将以作者身份发布</span><button type="button" class="feedback-author-lock">退出</button>`
            : `<button type="button" class="feedback-author-verify">作者验证</button>`
        }
      </div>
    </section>
    <p class="feedback-load-error" role="alert"></p>
    <div class="feedback-list"><section class="card"><p>加载中……</p></section></div>
  `

  const nicknameInput = body.querySelector('#fbNickname') as HTMLInputElement
  const kindSelect = body.querySelector('#fbKind') as HTMLSelectElement
  const contentInput = body.querySelector('#fbContent') as HTMLTextAreaElement
  const countEl = body.querySelector('#fbCount') as HTMLElement
  const errorEl = body.querySelector('.feedback-error') as HTMLElement
  const submitBtn = body.querySelector('.feedback-submit') as HTMLButtonElement

  contentInput.addEventListener('input', () => {
    countEl.textContent = String(contentInput.value.length)
  })

  submitBtn.addEventListener('click', async () => {
    const input = {
      nickname: nicknameInput.value,
      kind: kindSelect.value as FeedbackKind,
      content: contentInput.value,
    }
    const err = validateFeedback(input)
    if (err) {
      errorEl.textContent = err
      return
    }
    errorEl.textContent = ''
    submitBtn.disabled = true
    submitBtn.textContent = '发布中…'
    try {
      await postFeedback(input)
      nicknameInput.value = ''
      contentInput.value = ''
      countEl.textContent = '0'
      await load()
    } catch (e) {
      errorEl.textContent = e instanceof Error ? e.message : '发布失败，请稍后再试'
    } finally {
      submitBtn.disabled = false
      submitBtn.textContent = '发布留言'
    }
  })

  /** 按当前作者身份重绘表单底部的作者行，并绑好按钮。 */
  const renderAuthorRow = () => {
    const row = body.querySelector('.feedback-author-row')
    if (!row) return
    if (isAuthorUnlocked()) {
      row.innerHTML = `<span class="feedback-author-on">已验证作者身份 · 将以作者身份发布</span><button type="button" class="feedback-author-lock">退出</button>`
      row.querySelector('.feedback-author-lock')?.addEventListener('click', () => {
        lockAuthor()
        renderAuthorRow()
        renderList()
      })
    } else {
      row.innerHTML = `<button type="button" class="feedback-author-verify">作者验证</button>`
      row.querySelector('.feedback-author-verify')?.addEventListener('click', () => {
        openAuthorVerifyModal(() => {
          renderAuthorRow()
          renderList()
        })
      })
    }
  }
  renderAuthorRow()
  // 作者身份变化（如在“更多”菜单里验证）时刷新本页作者行与列表。
  currentRefreshAuthor = () => {
    renderAuthorRow()
    renderList()
  }
  bindAuthorChanged()

  void load()
}
