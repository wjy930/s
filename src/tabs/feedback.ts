/**
 * 留言板页（#/feedback）：内置留言板，所有人可见、能点赞。
 * 表单：称呼可选、类型四种、内容必填限 1000 字；
 * 列表：最新在前；点赞每人每条一次（本机记录 + 服务端 unique 去重），
 * 点赞数 = 服务端行数。未配置 CloudBase 时显示“即将上线”。
 */

import './feedback.css'
import {
  FEEDBACK_COMMENT_MAX,
  FEEDBACK_CONTENT_MAX,
  FEEDBACK_KINDS,
  deleteBoardItemAdmin,
  getLikedIds,
  likeFeedback,
  listComments,
  listFeedback,
  postComment,
  postFeedback,
  updateOwnPost,
  validateComment,
  validateFeedback,
  type FeedbackComment,
  type FeedbackKind,
  type FeedbackMessage,
} from '../lib/feedback'
import { navigateTo } from '../lib/router'
import { cloudbaseConfigured, getDeviceId } from '../lib/cloudbase'
import { getAuthorPassphrase, isAuthorUnlocked, lockAuthor } from '../lib/author'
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

function messageHtml(
  m: FeedbackMessage,
  editing: { id: string; draft: string } | null,
): string {
  const name = m.nickname ? esc(m.nickname) : '匿名'
  const authorBadge = m.isAuthor
    ? '<span class="feedback-author-badge">作者</span>'
    : ''
  const isEditing = editing !== null && editing.id === m.id
  // 作者管理（v1.1.5）：解锁后，带作者徽标的帖子可编辑；任何帖子都可删。
  const canEdit = isAuthorUnlocked() && m.isAuthor
  const canDelete = isAuthorUnlocked()
  const editBtn =
    canEdit && !isEditing
      ? `<button type="button" class="feedback-edit" data-edit="${esc(m.id)}" aria-label="编辑这条留言">编辑</button>`
      : ''
  const deleteBtn = canDelete
    ? `<button type="button" class="feedback-delete" data-delete="${esc(m.id)}" aria-label="删除这条留言">删除</button>`
    : ''
  const contentHtml = isEditing
    ? `<div class="feedback-edit-box"><textarea class="feedback-edit-input" rows="4" maxlength="${FEEDBACK_CONTENT_MAX}">${esc(editing.draft)}</textarea><div class="feedback-edit-row"><button type="button" class="feedback-edit-save" data-edit-save="${esc(m.id)}">保存</button><button type="button" class="secondary feedback-edit-cancel" data-edit-cancel="${esc(m.id)}">取消</button></div><p class="feedback-edit-error" role="alert"></p></div>`
    : `<p class="feedback-content">${esc(m.content)}</p>`
  return `
    <article class="card feedback-msg" data-msg-id="${esc(m.id)}">
      <div class="feedback-msg-head">
        <strong>${name}</strong>${authorBadge}
        <span class="feedback-kind">${esc(m.kind)}</span>
        <span class="feedback-time">${esc(timeText(m.createdAt))}</span>
      </div>
      ${contentHtml}
      <div class="feedback-msg-actions">
        <button type="button" class="feedback-like ${m.likedByMe ? 'liked' : ''}" data-like="${esc(m.id)}" ${m.likedByMe ? 'disabled' : ''} aria-label="点赞">${m.likedByMe ? '♥' : '♡'} ${m.likes}</button>
        <button type="button" class="feedback-comments-toggle" data-comments="${esc(m.id)}" aria-expanded="false">评论（${m.comments}）</button>
        ${editBtn}
        ${deleteBtn}
      </div>
      <div class="feedback-comments" data-comments-box="${esc(m.id)}" hidden></div>
    </article>
  `
}

function commentHtml(c: FeedbackComment): string {
  const name = c.nickname ? esc(c.nickname) : '匿名'
  const authorBadge = c.isAuthor
    ? '<span class="feedback-author-badge">作者</span>'
    : ''
  // 作者管理（v1.1.5）：解锁后任何评论都可删。
  const deleteBtn = isAuthorUnlocked()
    ? `<button type="button" class="feedback-comment-delete" data-comment-delete="${esc(c.id)}" aria-label="删除这条评论">删除</button>`
    : ''
  return `
    <div class="feedback-comment" data-comment-id="${esc(c.id)}">
      <div class="feedback-comment-head">
        <strong>${name}</strong>${authorBadge}
        <span class="feedback-time">${esc(timeText(c.createdAt))}</span>
        ${deleteBtn}
      </div>
      <p class="feedback-comment-content">${esc(c.content)}</p>
    </div>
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
    navigateTo('#/teams')
  })

  const body = el.querySelector('.feedback-body') as HTMLElement

  if (!cloudbaseConfigured()) {
    body.innerHTML = `<section class="card"><p>即将上线</p></section>`
    return
  }

  let messages: FeedbackMessage[] = []
  let loading = false
  /** 正在编辑的帖子（v1.1.5）：id 与草稿；重绘时据此画出编辑框。 */
  let editing: { id: string; draft: string } | null = null

  /**
   * 管理操作拿口令（v1.1.5）：内存里有刚验证过的口令直接用；
   * 没有（上次会话解锁的）就再弹一次口令框，验证成功后内存里就有了，
   * 本会话内不再问。fn 自己处理错误并显示。
   */
  const runWithPassword = (fn: (pw: string) => Promise<void>): void => {
    const cached = getAuthorPassphrase()
    if (cached) {
      void fn(cached)
      return
    }
    openAuthorVerifyModal(() => {
      const pw = getAuthorPassphrase()
      if (pw) void fn(pw)
    }, true)
  }
  /** 已展开评论区的留言 id（点赞/刷新重绘后按此恢复展开状态）。 */
  const expandedComments = new Set<string>()
  /** 已拉到的评论（messageId → 时间正序列表），展开恢复时直接用缓存。 */
  const commentsCache = new Map<string, FeedbackComment[]>()
  /** 正在拉评论的留言 id（避免重复请求）。 */
  const commentsLoading = new Set<string>()

  /** 评论区内容（列表 + 发评论框）。list 为 null 时列表处显示“加载中……”。 */
  const commentsBoxHtml = (list: FeedbackComment[] | null): string => `
    <div class="feedback-comments-list">
      ${
        list === null
          ? '<p class="feedback-comments-loading">加载中……</p>'
          : list.length === 0
            ? '<p class="feedback-no-comments">暂无评论</p>'
            : list.map(commentHtml).join('')
      }
    </div>
    <div class="feedback-comment-form">
      <input type="text" class="feedback-comment-nickname" placeholder="称呼（可选）" maxlength="30" autocomplete="nickname" />
      <textarea class="feedback-comment-content-input" rows="2" maxlength="${FEEDBACK_COMMENT_MAX}" placeholder="写评论…"></textarea>
      <span class="feedback-count"><span class="feedback-comment-count">0</span>/${FEEDBACK_COMMENT_MAX}</span>
      <p class="feedback-comment-error" role="alert"></p>
      <button type="button" class="feedback-comment-submit">发表评论</button>
    </div>
  `

  /** 把评论区画进某条留言下方的盒子里（已展开的才画）。 */
  const renderCommentsBox = (messageId: string): void => {
    const box = body.querySelector<HTMLElement>(
      `[data-comments-box="${CSS.escape(messageId)}"]`,
    )
    if (!box) return
    box.innerHTML = commentsBoxHtml(commentsCache.get(messageId) ?? null)
    bindCommentForm(box, messageId)
    bindCommentDeletes(box, messageId)
  }

  /** 展开一条留言的评论区（有缓存直接画，没缓存先拉一次）。 */
  const expandComments = async (messageId: string): Promise<void> => {
    expandedComments.add(messageId)
    const box = body.querySelector<HTMLElement>(
      `[data-comments-box="${CSS.escape(messageId)}"]`,
    )
    const toggle = body.querySelector<HTMLButtonElement>(
      `[data-comments="${CSS.escape(messageId)}"]`,
    )
    if (!box || !toggle) return
    box.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
    if (commentsCache.has(messageId)) {
      renderCommentsBox(messageId)
      return
    }
    if (commentsLoading.has(messageId)) return
    commentsLoading.add(messageId)
    renderCommentsBox(messageId) // 先画“加载中……”+ 发评论框
    const list = await listComments(messageId)
    commentsLoading.delete(messageId)
    commentsCache.set(messageId, list)
    if (expandedComments.has(messageId)) renderCommentsBox(messageId)
  }

  const collapseComments = (messageId: string): void => {
    expandedComments.delete(messageId)
    const box = body.querySelector<HTMLElement>(
      `[data-comments-box="${CSS.escape(messageId)}"]`,
    )
    const toggle = body.querySelector<HTMLButtonElement>(
      `[data-comments="${CSS.escape(messageId)}"]`,
    )
    if (box) box.hidden = true
    if (toggle) toggle.setAttribute('aria-expanded', 'false')
  }

  const bindCommentForm = (box: HTMLElement, messageId: string): void => {
    const contentInput = box.querySelector<HTMLTextAreaElement>(
      '.feedback-comment-content-input',
    )
    const nicknameInput = box.querySelector<HTMLInputElement>(
      '.feedback-comment-nickname',
    )
    const countEl = box.querySelector<HTMLElement>('.feedback-comment-count')
    const errorEl = box.querySelector<HTMLElement>('.feedback-comment-error')
    const submitBtn = box.querySelector<HTMLButtonElement>('.feedback-comment-submit')
    if (!contentInput || !nicknameInput || !countEl || !errorEl || !submitBtn) return
    contentInput.addEventListener('input', () => {
      countEl.textContent = String(contentInput.value.length)
    })
    submitBtn.addEventListener('click', async () => {
      const input = { nickname: nicknameInput.value, content: contentInput.value }
      const err = validateComment(input)
      if (err) {
        errorEl.textContent = err
        return
      }
      errorEl.textContent = ''
      submitBtn.disabled = true
      submitBtn.textContent = '发表中…'
      try {
        const comment = await postComment(messageId, input)
        // 立即出现在列表里、计数 +1，不用刷新整页。
        const list = commentsCache.get(messageId) ?? []
        list.push(comment)
        commentsCache.set(messageId, list)
        const m = messages.find((x) => x.id === messageId)
        if (m) m.comments += 1
        const toggle = body.querySelector<HTMLButtonElement>(
          `[data-comments="${CSS.escape(messageId)}"]`,
        )
        if (toggle) toggle.textContent = `评论（${m ? m.comments : list.length}）`
        renderCommentsBox(messageId)
      } catch (e) {
        errorEl.textContent = e instanceof Error ? e.message : '评论失败，请稍后再试'
      } finally {
        submitBtn.disabled = false
        submitBtn.textContent = '发表评论'
      }
    })
  }

  const bindCommentToggles = () => {
    body.querySelectorAll<HTMLButtonElement>('[data-comments]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.comments ?? ''
        if (!id) return
        if (expandedComments.has(id)) collapseComments(id)
        else void expandComments(id)
      })
    })
  }

  const renderList = () => {
    const list = body.querySelector('.feedback-list')
    if (!list) return
    list.innerHTML =
      messages.length === 0
        ? '<section class="card"><p>还没有留言，来写第一条吧。</p></section>'
        : messages.map((m) => messageHtml(m, editing)).join('')
    bindLikeButtons()
    bindDeleteButtons()
    bindEditButtons()
    bindCommentToggles()
    // 恢复之前展开的评论区（点赞/刷新重绘后不收起）。
    for (const id of [...expandedComments]) {
      const box = body.querySelector<HTMLElement>(
        `[data-comments-box="${CSS.escape(id)}"]`,
      )
      const toggle = body.querySelector<HTMLButtonElement>(
        `[data-comments="${CSS.escape(id)}"]`,
      )
      if (!box || !toggle) {
        expandedComments.delete(id)
        continue
      }
      box.hidden = false
      toggle.setAttribute('aria-expanded', 'true')
      if (commentsCache.has(id)) renderCommentsBox(id)
      else void expandComments(id)
    }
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

  /** 作者管理删除（v1.1.5）：解锁后任何帖子都可删，二次确认，删完即时消失。 */
  const bindDeleteButtons = () => {
    body.querySelectorAll<HTMLButtonElement>('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delete ?? ''
        if (!id) return
        if (!window.confirm('确定删除这条留言吗？')) return
        if (!window.confirm('删除后无法恢复，确定删除吗？')) return
        const target = messages.find((x) => x.id === id)
        const isOwnDevice =
          target !== undefined &&
          target.deviceId !== null &&
          target.deviceId === getDeviceId()
        btn.disabled = true
        runWithPassword(async (pw) => {
          try {
            await deleteBoardItemAdmin('post', id, pw, isOwnDevice)
            // 即时消失，不用整页重拉。
            messages = messages.filter((x) => x.id !== id)
            if (editing !== null && editing.id === id) editing = null
            expandedComments.delete(id)
            commentsCache.delete(id)
            renderList()
          } catch (e) {
            btn.disabled = false
            showError(e instanceof Error ? e.message : '删除失败，请稍后再试')
          }
        })
      })
    })
  }

  /** 作者编辑自己的帖子（v1.1.5）：点编辑出现输入框，保存后即时更新。 */
  const bindEditButtons = () => {
    body.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.edit ?? ''
        const target = messages.find((x) => x.id === id)
        if (!id || !target) return
        editing = { id, draft: target.content }
        renderList()
        const input = body.querySelector<HTMLTextAreaElement>('.feedback-edit-input')
        input?.focus()
      })
    })
    body.querySelectorAll<HTMLButtonElement>('[data-edit-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.editSave ?? ''
        const box = btn.closest('.feedback-edit-box')
        const input = box?.querySelector<HTMLTextAreaElement>('.feedback-edit-input')
        const errorEl = box?.querySelector<HTMLElement>('.feedback-edit-error')
        if (!id || !input) return
        const text = input.value.trim()
        if (!text) {
          if (errorEl) errorEl.textContent = '请写留言内容'
          return
        }
        if (text.length > FEEDBACK_CONTENT_MAX) {
          if (errorEl) errorEl.textContent = `留言最多 ${FEEDBACK_CONTENT_MAX} 字`
          return
        }
        btn.disabled = true
        runWithPassword(async (pw) => {
          try {
            await updateOwnPost(id, text, pw)
            const target = messages.find((x) => x.id === id)
            if (target) target.content = text
            editing = null
            renderList()
          } catch (e) {
            btn.disabled = false
            if (errorEl) {
              errorEl.textContent = e instanceof Error ? e.message : '保存失败，请稍后再试'
            } else {
              showError(e instanceof Error ? e.message : '保存失败，请稍后再试')
            }
          }
        })
      })
    })
    body.querySelectorAll<HTMLButtonElement>('[data-edit-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editing = null
        renderList()
      })
    })
  }

  /** 作者管理删除评论（v1.1.5）：解锁后任何评论都可删，二次确认，删完即时消失。 */
  const bindCommentDeletes = (box: HTMLElement, messageId: string) => {
    box.querySelectorAll<HTMLButtonElement>('[data-comment-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const commentId = btn.dataset.commentDelete ?? ''
        if (!commentId) return
        if (!window.confirm('确定删除这条评论吗？')) return
        if (!window.confirm('删除后无法恢复，确定删除吗？')) return
        btn.disabled = true
        runWithPassword(async (pw) => {
          try {
            await deleteBoardItemAdmin('comment', commentId, pw, false)
            const list = (commentsCache.get(messageId) ?? []).filter(
              (c) => c.id !== commentId,
            )
            commentsCache.set(messageId, list)
            const m = messages.find((x) => x.id === messageId)
            if (m) m.comments = Math.max(0, m.comments - 1)
            const toggle = body.querySelector<HTMLButtonElement>(
              `[data-comments="${CSS.escape(messageId)}"]`,
            )
            if (toggle) toggle.textContent = `评论（${m ? m.comments : list.length}）`
            renderCommentsBox(messageId)
          } catch (e) {
            btn.disabled = false
            const errorEl = box.querySelector<HTMLElement>('.feedback-comment-error')
            if (errorEl) {
              errorEl.textContent = e instanceof Error ? e.message : '删除失败，请稍后再试'
            } else {
              showError(e instanceof Error ? e.message : '删除失败，请稍后再试')
            }
          }
        })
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
