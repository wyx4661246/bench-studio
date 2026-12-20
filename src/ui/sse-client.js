// ============================================================================
// SSE Event Stream, Live Trace Buffer & Pending Reply Reconciler
// Zero polling leaks · Strictly bilingual EN/ZH traces via t()
// ============================================================================

import { t } from './i18n.js'
import { replyBubble, renderChatMarkdown } from './messenger.js'

export function createSseClient({
  byId,
  dialog,
  cmdkDialog,
  token,
  getSid,
  getSelected,
  getPerson,
  getPage,
  getBoard,
  getOffice,
  getOfficeSelectedMemberId,
  getOfficeControls,
  getViewEl,
  roomKey,
  api,
  scoped,
  refresh,
  announce,
  applyDomI18n,
  buildOfficeScene,
  escapeHtml,
}) {
  const liveTraceByProject = new Map()
  const replyStreamText = new Map()
  const replyStreamStep = new Map()
  let eventStream = null
  let eventStreamStudio = ''
  let sseRefreshTimer = null
  let pollingReplies = false
  let lastFallbackRefreshAt = Date.now()

  function pushLiveTrace(projectId, kind, body) {
    if (!projectId) return
    const list = liveTraceByProject.get(projectId) ?? []
    const now = new Date()
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
    list.push({ time, kind: String(kind || 'event'), body: String(body || '').slice(0, 320) })
    if (list.length > 80) list.splice(0, list.length - 80)
    liveTraceByProject.set(projectId, list)
    const feed = byId('live-trace-feed')
    if (feed && projectId === getSelected()) {
      feed.innerHTML = list.slice(-30).reverse().map(ev =>
        `<div class="lh-trace-row is-${escapeHtml(ev.kind)}"><span class="lh-trace-time ds-num">${escapeHtml(ev.time)}</span><span class="lh-trace-kind">${escapeHtml(ev.kind)}</span><span class="lh-trace-body">${escapeHtml(ev.body)}</span></div>`,
      ).join('')
    }
  }

  function scheduleSSERefresh() {
    if (sseRefreshTimer) return
    sseRefreshTimer = setTimeout(() => {
      sseRefreshTimer = null
      if (!dialog.open && !document.querySelector('#view details[open]') && !byId('compose')?.value) {
        refresh().catch(() => {})
      }
    }, 350)
  }

  async function refreshPendingReplies() {
    const pending = Array.from(document.querySelectorAll('#message-list [data-state="queued"],#message-list [data-state="running"]'))
    if (!pending.length || pollingReplies) return
    pollingReplies = true
    const key = roomKey()
    const selected = getSelected()
    const person = getPerson()
    try {
      const rows = selected ? (await api(scoped('board'))).messages : await api('/api/room?' + new URLSearchParams({ employee: person }))
      const log = byId('message-list')
      if (roomKey() !== key || !log) return
      const atEnd = log.scrollHeight - log.clientHeight - log.scrollTop < 20
      for (const el of pending) {
        const reply = rows.find(row => row.id === el.dataset.reply)
        if (reply && el.isConnected && reply.reply_state !== el.dataset.state) el.outerHTML = replyBubble(reply)
      }
      if (log) applyDomI18n(log)
      if (atEnd) log.scrollTop = log.scrollHeight
    } finally {
      pollingReplies = false
    }
  }

  function connectEventStream() {
    if (typeof EventSource === 'undefined') return
    const sid = getSid()
    if (eventStream && eventStreamStudio === sid) return
    if (eventStream) {
      eventStream.close()
      eventStream = null
    }
    eventStreamStudio = sid
    const es = new EventSource('/api/events?' + new URLSearchParams({ token, studio: sid }))
    eventStream = es
    es.onmessage = event => {
      let payload
      try { payload = JSON.parse(event.data) } catch { return }
      const selected = getSelected()
      const office = getOffice()
      const officeControls = getOfficeControls()
      const officeSelectedMemberId = getOfficeSelectedMemberId()

      if (payload.type === 'reply_delta' && payload.messageId && payload.chunk) {
        const prevStep = replyStreamStep.get(payload.messageId)
        const curStep = payload.step ?? prevStep ?? 1
        const base = (prevStep !== undefined && curStep !== prevStep) ? '' : (replyStreamText.get(payload.messageId) ?? '')
        replyStreamStep.set(payload.messageId, curStep)
        const next = base + payload.chunk
        replyStreamText.set(payload.messageId, next)
        const box = document.querySelector(`#message-list [data-reply="${CSS.escape(payload.messageId)}"]`)
        const bubbleEl = box?.querySelector('.sm-bubble')
        if (bubbleEl) {
          const log = byId('message-list')
          const atEnd = log && (log.scrollHeight - log.clientHeight - log.scrollTop < 32)
          bubbleEl.innerHTML = renderChatMarkdown(next)
          if (atEnd) log.scrollTop = log.scrollHeight
        }
        return
      }
      if (payload.type === 'reply_done' && payload.messageId) {
        replyStreamText.delete(payload.messageId)
        replyStreamStep.delete(payload.messageId)
        refreshPendingReplies().catch(() => {})
        return
      }
      if (payload.type === 'run_event' && payload.projectId === selected) {
        const fallbackTok = payload.tokens ? t(`${payload.steps} 步 · ${payload.tokens} tokens`, `${payload.steps} steps · ${payload.tokens} tokens`) : ''
        const lineBody = String(payload.body ?? fallbackTok)
        pushLiveTrace(payload.projectId, payload.kind, lineBody)
        const trace = byId('live-trace')
        if (trace) {
          trace.hidden = false
          trace.textContent = `[${t('实时执行', 'Live Run')} · ${payload.kind}] ${lineBody.slice(0, 140)}`
        }
        const nextScene = buildOfficeScene()
        if (nextScene && officeControls) officeControls.update({ sceneData: nextScene, selectedMemberId: officeSelectedMemberId })
        return
      }
      if (payload.type === 'run_delta' && payload.projectId === selected && payload.kind === 'shell' && payload.chunk) {
        const snippet = String(payload.chunk).trim().slice(-140)
        if (snippet) pushLiveTrace(payload.projectId, 'shell', `[step ${payload.step || 1}] ${snippet}`)
        const trace = byId('live-trace')
        if (trace) {
          trace.hidden = false
          trace.textContent = `[${t('Shell 实时流', 'Shell Stream')} · step ${payload.step || 1}] ${snippet}`
        }
        return
      }
      if (payload.type === 'tool_approval_needed' && payload.projectId === selected) {
        pushLiveTrace(
          payload.projectId,
          'approval',
          t(`[Ask 模式] ${payload.toolName} @ step ${payload.step || 1} 等待放行`, `[Ask Mode] ${payload.toolName} @ step ${payload.step || 1} awaiting approval`),
        )
        const trace = byId('live-trace')
        if (trace) {
          trace.hidden = false
          trace.textContent = t(
            `[Ask 审批暂停] ${payload.toolName} (Step ${payload.step || 1}) 等待人工批准…`,
            `[Ask Paused] ${payload.toolName} (Step ${payload.step || 1}) awaiting approval…`,
          )
        }
        announce(
          t(
            `🛡️ Ask 权限审批暂停：${payload.toolName} (Step ${payload.step || 1}) 等待放行`,
            `Ask Approval Required: ${payload.toolName} (Step ${payload.step || 1})`,
          ),
          'warn',
        )
        const nextScene = buildOfficeScene()
        if (nextScene && officeControls) officeControls.update({ sceneData: nextScene, selectedMemberId: officeSelectedMemberId })
        scheduleSSERefresh()
        return
      }
      if (payload.type === 'run_checkpoint' && payload.projectId === selected) {
        pushLiveTrace(
          payload.projectId,
          'checkpoint',
          t(
            `Step ${payload.step || 1} 检查点已落盘 (${payload.toolName}${payload.touchedPath ? ' · ' + payload.touchedPath : ''})`,
            `Step ${payload.step || 1} checkpoint saved (${payload.toolName}${payload.touchedPath ? ' · ' + payload.touchedPath : ''})`,
          ),
        )
        scheduleSSERefresh()
        return
      }
      if (payload.type === 'run_todo' && payload.projectId === selected) {
        const trace = byId('live-trace')
        if (trace && Array.isArray(payload.todos)) {
          const done = payload.todos.filter(td => td.status === 'done').length
          const cur = payload.todos.find(td => td.status === 'in_progress')?.content ?? payload.todos.at(-1)?.content ?? ''
          pushLiveTrace(payload.projectId, 'todo', `[${done}/${payload.todos.length}] ${cur}`)
          trace.hidden = false
          trace.textContent = t(`[任务清单 ${done}/${payload.todos.length}] ${cur}`, `[Tasks ${done}/${payload.todos.length}] ${cur}`)
        }
        return
      }
      if (payload.type === 'presence' && payload.employeeId && office) {
        office.presence = office.presence || {}
        if (payload.activity) office.presence[payload.employeeId] = { activity: payload.activity, projectId: payload.projectId ?? null, updatedAt: Date.now() }
        else delete office.presence[payload.employeeId]
        const rowEl = document.querySelector(`[data-emp-row="${CSS.escape(payload.employeeId)}"]`)
        if (rowEl) {
          rowEl.classList.toggle('is-live', Boolean(payload.activity))
          const subEl = rowEl.querySelector('small')
          const bEl = rowEl.querySelector('b')
          if (bEl) {
            const existingDot = bEl.querySelector('.presence-dot')
            if (payload.activity && !existingDot) bEl.insertAdjacentHTML('afterbegin', '<span class="presence-dot" aria-hidden="true"></span>')
            else if (!payload.activity && existingDot) existingDot.remove()
          }
          if (subEl && payload.activity) subEl.textContent = payload.activity
          else if (!payload.activity) scheduleSSERefresh()
        }
        return
      }
      if (
        payload.type === 'run_status' ||
        payload.type === 'analysis_status' ||
        payload.type === 'features_updated' ||
        payload.type === 'stage_review' ||
        payload.type === 'employee_memory' ||
        payload.type === 'proactive_done' ||
        payload.type === 'handoff_done' ||
        payload.type === 'prototype_created' ||
        payload.type === 'redteam_done' ||
        payload.type === 'research_done' ||
        payload.type === 'clarification_done' ||
        payload.type === 'clarification_ready' ||
        payload.type === 'capability_discovery_done' ||
        payload.type === 'arch_clarification_ready' ||
        payload.type === 'wave_updated' ||
        payload.type === 'blueprint_updated' ||
        payload.type === 'task_pool_updated'
      ) {
        const trace = byId('live-trace')
        if (trace && ['ready', 'accepted', 'failed', 'paused'].includes(payload.status)) trace.hidden = true
        scheduleSSERefresh()
      }
    }
  }

  function start() {
    connectEventStream()
    setInterval(() => {
      connectEventStream()
      if (document.visibilityState === 'hidden') return
      if (document.querySelector('#message-list [data-state="queued"],#message-list [data-state="running"]')) {
        refreshPendingReplies().catch(error => announce(error.message, 'danger'))
        return
      }
      const sseHealthy = Boolean(eventStream && eventStream.readyState === 1)
      const board = getBoard()
      const hasActiveWork = Boolean(
        (board?.runs ?? []).some(r => ['queued', 'preparing', 'running'].includes(r.status)) ||
        (board?.analyses ?? []).some(a => ['queued', 'running'].includes(a.state)),
      )
      const intervalMs = sseHealthy ? (hasActiveWork ? 15000 : 60000) : 12000
      if (Date.now() - lastFallbackRefreshAt < intervalMs) return
      const page = getPage()
      const viewEl = getViewEl()
      if (['runs', 'approvals', 'chat', 'dm', 'company', 'floor'].includes(page) && !dialog.open && !cmdkDialog?.open && !document.querySelector('#view details[open]') && !byId('compose')?.value && !viewEl?.contains(document.activeElement)) {
        lastFallbackRefreshAt = Date.now()
        refresh().catch(error => announce(error.message, 'danger'))
      }
    }, 4000)
  }

  return {
    liveTraceByProject,
    pushLiveTrace,
    start,
  }
}
