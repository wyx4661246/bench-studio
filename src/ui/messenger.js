import { dsIcon } from './ui-kit.js'
import { esc, renderChatMarkdown, renderInlineMarkdown } from './markdown.js'
import { t, uiLocale } from './i18n.js'

const formatClock = time => {
  const date = time && new Date(String(time).replace(' ', 'T') + (String(time).includes('Z') ? '' : 'Z'))
  return date && !Number.isNaN(date.valueOf())
    ? date.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })
    : ''
}

const formatChatInline = raw => renderInlineMarkdown(raw, { mode: 'chat' })
const first = name => {
  const s = String(name || 'C').trim()
  if (/^[A-Za-z0-9]/.test(s)) return s[0].toUpperCase()
  return Array.from(s).at(-1) || 'C'
}
const stripUuid = text => String(text ?? '').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '').replace(/\s{2,}/g, ' ').trim()

function badge(label, color = '') {
  const tint = ['project', 'product', 'pm', 'engineering', 'qa', 'design', 'ops'].includes(color) ? ' av-' + color : ''
  return `<span class="sm-avatar${tint}" aria-hidden="true">${esc(label)}</span>`
}

function contact(name, sub, attributes, icon, tint, current = false, liveText = '') {
  const liveCls = liveText ? ' is-live' : ''
  const dot = liveText ? '<span class="presence-dot" aria-hidden="true"></span>' : ''
  return `<button type="button" class="sm-contact${liveCls}" ${attributes} aria-current="${current}">${badge(icon, tint)}<span><b>${dot}${esc(name)}</b><small>${esc(liveText || sub)}</small></span></button>`
}

function tabButton(id, label, active) {
  return `<button type="button" data-page="${esc(id)}" aria-pressed="${active === id}">${esc(label)}</button>`
}

function card(mark, title, sub, attributes) {
  return `<button type="button" class="sm-card" ${attributes}><span class="sm-filemark">${esc(mark)}</span><span class="sm-recordtext"><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="sm-arrow" aria-hidden="true">›</span></button>`
}

function bubble(name, role, time, body, attached = '', own = false, tint = '', extraMeta = '') {
  const clock = formatClock(time)
  const rendered = body ? (own ? `<p class="sm-bubble">${formatChatInline(body)}</p>` : `<div class="sm-bubble is-md">${renderChatMarkdown(body)}</div>`) : ''
  if (own) {
    return `<article class="sm-line sm-own"><div>${rendered}${attached}</div></article>`
  }
  return `<article class="sm-line">${badge(first(name), tint)}<div><span class="sm-sender"><strong>${esc(name)}</strong>${role ? `<span class="sm-role-meta">${esc(role)}</span>` : ''}${clock ? `<time>${esc(clock)}</time>` : ''}</span>${extraMeta}${rendered}${attached}</div></article>`
}

function header({ name, sub, tools = '', tabs = '', minimal = false }) {
  const topbar = document.getElementById('main-topbar')
  if (topbar) topbar.classList.toggle('is-minimal', Boolean(minimal))
  const roomEl = document.getElementById('room-heading')
  if (roomEl) {
    roomEl.innerHTML = minimal
      ? `<div class="dsh-crumb"><span class="dsh-crumb-muted">${dsIcon('folder', 14)} ${esc(name)}</span></div>`
      : `<div class="dsh-crumb"><h1 id="page-title">${esc(name)}</h1>${sub ? `<small class="dsh-crumb-sub">${esc(sub)}</small>` : ''}</div>`
  }
  const navEl = document.getElementById('navigation')
  if (navEl) navEl.innerHTML = tabs
  const toolsEl = document.getElementById('topbar-tools')
  if (toolsEl) toolsEl.innerHTML = tools
}

function sidebar({ office, studios, sid, page, selected, person }) {
  const sum = s => s.projects.reduce((n, p) => n + p.pending, 0)
  const totalPending = studios.reduce((n, s) => n + sum(s), 0)

  // Quick top capability rows (3 crisp non-overlapping DSH entries)
  const quickNavEl = document.getElementById('dsh-quick-nav')
  if (quickNavEl) {
    const isHome = page === 'company' && !selected && !person
    const navItems = [
      { id: 'company', icon: 'compass', label: t('总台对话', 'Studio Lobby'), active: isHome, badge: '' },
      { id: 'roles', icon: 'sliders', label: t('团队与配置', 'Team & Settings'), active: ['roles', 'employees', 'settings', 'portfolio'].includes(page), badge: '' },
      { id: 'queue', icon: 'clock', label: t('待办审批', 'Approvals'), active: page === 'queue', badge: totalPending ? String(totalPending) : '' },
    ]
    quickNavEl.innerHTML = navItems.map(it =>
      `<button type="button" class="dsh-nav-row" data-page="${esc(it.id)}" aria-current="${it.active}">${dsIcon(it.icon, 15)}<span>${esc(it.label)}</span>${it.badge ? `<span class="dsh-row-count ds-num">${esc(it.badge)}</span>` : ''}</button>`
    ).join('')
  }

  // Footer status pill (shows active model or Planning 2.0 badge in soft DSH blue)
  const gwPill = document.getElementById('dsh-gateway-pill')
  if (gwPill) {
    const readyConn = (office?.connections ?? []).find(c => c.credentialReady) ?? (office?.connections ?? [])[0]
    const needsSetup = Boolean(office?.onboarding?.needsSetup)
    const shortModel = readyConn?.defaultModel
      ? String(readyConn.defaultModel).replace(/^deepseek-/i, 'DS-').slice(0, 14)
      : t('配置模型', 'Configure Model')
    gwPill.innerHTML = `${dsIcon('zap', 12)}<span>${esc(needsSetup ? t('待配模型', 'Setup Model') : shortModel)}</span>`
    gwPill.classList.toggle('is-needs-setup', needsSetup)
    gwPill.setAttribute('aria-current', String(page === 'settings'))
    if (needsSetup) {
      gwPill.removeAttribute('data-page')
      gwPill.dataset.form = 'companyModelConnection'
      gwPill.dataset.id = 'preset:deepseek'
    } else {
      delete gwPill.dataset.form
      delete gwPill.dataset.id
      gwPill.dataset.page = 'settings'
    }
  }

  // Build unified DSH Workspace Tree inside #inbox
  const studioTrees = studios.map(s => {
    const isCurrentStudio = s.id === sid
    const studioPending = sum(s)
    if (!isCurrentStudio) {
      return `<div class="dsh-ws-group">
        <button type="button" class="dsh-folder-row" data-studio="${esc(s.id)}" aria-current="false">
          ${dsIcon('folder', 15)}
          <span class="dsh-row-title">${esc(s.name)}</span>
          ${studioPending ? `<span class="dsh-row-count ds-num">${studioPending}</span>` : `<span class="dsh-row-meta ds-num">${s.projects.length}</span>`}
        </button>
      </div>`
    }

    const projectRows = (office.projects ?? []).map(p => {
      const count = s.projects.find(r => r.id === p.projectId)?.pending ?? 0
      const staffCount = (office.assignments ?? []).filter(a => a.project_id === p.projectId).length
      const meta = count ? t(`${count} 待办`, `${count} pending`) : t(`${staffCount} 成员`, `${staffCount} members`)
      return `<button type="button" class="dsh-tree-item" data-project="${esc(p.projectId)}" aria-current="${p.projectId === selected}">
        <span class="dsh-row-title">${esc(p.name)}</span>
        <span class="dsh-row-meta ds-num">${esc(meta)}</span>
      </button>`
    }).join('')

    const peopleRows = (office.employees ?? []).map(emp => {
      const role = (office.roles ?? []).find(r => r.id === emp.role_id)
      const load = (office.assignments ?? []).find(a => a.employee_id === emp.id)?.used ?? 0
      const pool = (office.taskPool?.byEmployee ?? {})[emp.id] || { running: 0, queued: 0 }
      const live = (office.presence ?? {})[emp.id]?.activity || ''
      const isWorking = Boolean(live || load > 0 || (pool.running || 0) > 0)
      const shortRole = t(
        String(role?.title ?? '专家').replace(/工程师|经理|设计师/g, ''),
        String(role?.title ?? 'Agent').replace(/\s*(Engineer|Manager|Designer|Specialist)$/i, ''),
      )
      return `<button type="button" class="dsh-tree-item dsh-emp-item${isWorking ? ' is-live' : ''}" data-person="${esc(emp.id)}" data-emp-row="${esc(emp.id)}" aria-current="${emp.id === person}">
        <span class="dsh-row-title"><b>${isWorking ? '<span class="presence-dot" aria-hidden="true"></span>' : ''}${esc(emp.name)}</b></span>
        <small class="dsh-row-meta">${esc(live ? t('执行中', 'Active') : shortRole)}</small>
      </button>`
    }).join('')

    const teamFold = (office.employees ?? []).length
      ? `<details class="dsh-team-fold"${person || (office.projects ?? []).length <= 3 ? ' open' : ''}>
          <summary class="dsh-subkicker"><span>${t(`团队成员 (${office.employees.length})`, `Team Members (${office.employees.length})`)}</span></summary>
          <div class="dsh-emp-list">${peopleRows}</div>
        </details>`
      : `<button type="button" class="dsh-tree-item" data-form="companyEmployee"><span class="dsh-row-title">${t('＋ 聘用首位专家', '+ Hire First Agent')}</span></button>`

    return `<div class="dsh-ws-group is-open">
      <button type="button" class="dsh-folder-row is-open" data-studio="${esc(s.id)}" aria-current="true">
        <span class="dsh-folder-icon">${dsIcon('folder', 15)}</span>
        <span class="dsh-row-title">${esc(office.company?.name || s.name)}</span>
        ${studioPending ? `<span class="dsh-row-count ds-num">${studioPending}</span>` : ''}
      </button>
      <div class="dsh-tree-children">
        ${projectRows}
        ${teamFold}
      </div>
    </div>`
  }).join('')

  const inboxEl = document.getElementById('inbox')
  if (inboxEl) {
    inboxEl.innerHTML = `<div class="dsh-ws-head">
      <span class="dsh-ws-label">${t('工作区', 'Workspaces')}</span>
      <div class="dsh-ws-actions">
        <button type="button" class="dsh-icon-btn ghost" data-page="search" title="${t('搜索记录', 'Search Records')}" aria-label="${t('搜索记录', 'Search Records')}">${dsIcon('search', 14)}</button>
        <button type="button" class="dsh-icon-btn ghost" data-page="settings" title="${t('插件与运行环境', 'Plugins & Runtime')}" aria-label="${t('插件与运行环境', 'Plugins & Runtime')}">${dsIcon('plug', 14)}</button>
        <button type="button" class="dsh-icon-btn ghost" data-form="studioCreate" title="${t('新建工作区', 'New Studio')}" aria-label="${t('新建工作区', 'New Studio')}">${dsIcon('folderPlus', 14)}</button>
      </div>
    </div>
    <div class="dsh-ws-list">${studioTrees}</div>`
  }
}

function resolveComposerModelLabel(board, office) {
  if (board?.connectionProvenance?.primaryModel) return board.connectionProvenance.primaryModel
  const firstConn = (office?.connections ?? [])[0]
  return firstConn?.defaultModel || t('待配置模型', 'Select Model')
}

function resolveComposerMetricPill(board, office) {
  if (board?.featureSummary?.total > 0) {
    return `${board.featureSummary.passing}/${board.featureSummary.total}`
  }
  if (board?.usage?.totalTokens > 0) {
    return String(board.usage.totalTokens)
  }
  const projCount = (office?.projects ?? []).length
  const empCount = (office?.employees ?? []).length
  return `${empCount || 5}A · ${projCount}P`
}

function composer(name, board, office = null, opts = {}) {
  const defaultMemberId = opts.defaultMemberId || ''
  const compact = Boolean(opts.compact)
  const modelLabel = resolveComposerModelLabel(board, office)
  const metricText = resolveComposerMetricPill(board, office)

  const plusMenu = board
    ? `<details class="dsh-plus-menu">
        <summary class="dsh-plus-circle" aria-label="${t('添加文件或资料', 'Add file or source')}" title="${t('上传本机文件 / 打开项目文件 / 粘贴资料', 'Upload file / Browse workspace / Paste source')}">${dsIcon('plus', 15)}</summary>
        <div class="dsh-plus-popover">
          <button type="button" class="dsh-menu-item" data-trigger-file-upload="chat">${dsIcon('upload', 13)}<span>${t('上传本机文件（附带并入库）', 'Upload Local File (Attach & Save)')}</span></button>
          <button type="button" class="dsh-menu-item" data-page="files">${dsIcon('folderOpen', 13)}<span>${t('浏览项目文件与交付物', 'Browse Project Files & Artifacts')}</span></button>
          <button type="button" class="dsh-menu-item" data-form="sourcePaste">${dsIcon('fileText', 13)}<span>${t('粘贴文本资料 / 竞品文档', 'Paste Text / Spec Doc')}</span></button>
        </div>
      </details>`
    : `<details class="dsh-plus-menu">
        <summary class="dsh-plus-circle" aria-label="${t('上传文件或新建项目', 'Upload file or create project')}" title="${t('上传本机文件 / 新建项目', 'Upload file / New project')}">${dsIcon('plus', 15)}</summary>
        <div class="dsh-plus-popover">
          <button type="button" class="dsh-menu-item" data-trigger-file-upload="chat">${dsIcon('upload', 13)}<span>${t('附带本机文件提问', 'Attach Local File')}</span></button>
          <button type="button" class="dsh-menu-item" data-form="companyIssue">${dsIcon('folderPlus', 13)}<span>${t('新建工程项目', 'New Engineering Project')}</span></button>
        </div>
      </details>`

  const leftTools = board
    ? `${plusMenu}
       <label class="dsh-scope-pill">
         ${dsIcon('shield', 13)}
         <select name="kind" aria-label="${t('消息类型', 'Message Type')}">
           <option value="note">${t('工作区内协同', 'Workspace Note')}</option>
           <option value="feature">${t('新需求', 'Feature')}</option>
           <option value="bug">${t('缺陷修复', 'Bug Fix')}</option>
           <option value="complaint">${t('紧急插单', 'Urgent')}</option>
         </select>
       </label>
       <label class="dsh-scope-pill">
         ${dsIcon('users', 13)}
         <select name="memberId" aria-label="${t('提及成员', 'Mention Agent')}">
           <option value="">${t('智能意图路由', 'Auto Intent Route')}</option>
           ${board.members.map(x => `<option value="${esc(x.id)}"${x.id === defaultMemberId ? ' selected' : ''}>@${esc(x.name)}</option>`).join('')}
         </select>
       </label>
       ${compact ? '' : `<button type="button" class="dsh-ghost-pill" data-form="enqueueRoleTaskForm">${dsIcon('layers', 13)}<span>${t('派任务池', 'Enqueue Task')}</span></button>`}`
    : `${plusMenu}
       <button type="button" class="dsh-ghost-pill" data-form="companyIssue">${dsIcon('shield', 13)}<span>${t('工作区内立项 ▾', 'Scoped Project ▾')}</span></button>`

  const placeholder = board
    ? t(
        `发给 ${name}…（支持按专业自动路由、一句话跨角色拆单、点击 ＋ 附带本机文件，或 @同事 接力）`,
        `Message ${name}… (auto role routing, subtask dispatch, + attach files, or @mention agent)`,
      )
    : t(
        `描述你想构建的系统目标，点击 ＋ 附带本机需求文档，或直接 @专家 探讨方案…`,
        `Describe what you want to build, click + to attach local specs, or @mention an agent…`,
      )

  return `<form class="composer sm-compose dsh-composer" data-submit="${board ? 'post' : 'companyMessage'}">
    <div id="dsh-attach-tray" class="dsh-attach-tray" hidden></div>
    <textarea id="compose" name="body" aria-label="${esc(t(`发给${name}`, `Message ${name}`))}" placeholder="${esc(placeholder)}" required></textarea>
    ${board ? `<input name="title" aria-label="${t('工单标题', 'Issue Title')}" placeholder="${t('工单标题', 'Issue Title')}" hidden>` : ''}
    <footer class="dsh-composer-bar">
      <div class="dsh-comp-left">${leftTools}</div>
      <div class="dsh-comp-right">
        <span class="dsh-quota-pill ds-num" title="${t('验收进度 / 上下文计量', 'Acceptance Progress / Context Usage')}">${esc(metricText)}</span>
        <button type="button" class="dsh-model-pill" data-page="${board ? 'team' : 'roles'}" title="${t('查看或切换岗位模型路由', 'Inspect or switch role model routing')}">
          <span>${esc(modelLabel)}</span>
          ${dsIcon('chevronDown', 13)}
        </button>
        <button type="submit" class="dsh-send-circle sm-primary" aria-label="${t('发送消息', 'Send message')}" title="${t('发送 (Enter)', 'Send (Enter)')}">${dsIcon('arrowUp', 16)}</button>
      </div>
    </footer>
  </form>`
}

function analysisExcerpt(analysis) {
  if (!analysis.output?.trim() || analysis.state !== 'done') return analysis.detail
  const output = analysis.output.trim().replace(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i, '$1')
  let excerpt
  try {
    const data = JSON.parse(output)
    if (data.description) excerpt = data.description
    else if (data.questions?.length) excerpt = data.questions[0]
    else if (data.scenarios?.length) excerpt = data.scenarios.length + t(' 个独立场景。', ' isolated scenario(s). ') + data.scenarios[0].body
  } catch {
    excerpt = output.split('\n').map(s => s.trim()).find(s => s && !s.startsWith('#'))?.replaceAll('**', '')
  }
  if (!excerpt) return analysis.detail
  const clean = stripUuid(excerpt)
  return clean.length > 125 ? clean.slice(0, 125) + '…' : clean
}

function formatReplyMetaBar(meta) {
  if (!meta || typeof meta !== 'object') return ''
  const autonomyMap = {
    principal: t('L3 核心骨干', 'L3 Principal'),
    partner: t('L2 正式搭档', 'L2 Partner'),
    intern: t('L1 实习生', 'L1 Intern'),
  }
  const pills = []
  if (meta.toolProfile) pills.push(`<code class="dsh-reply-chip">${esc(meta.toolProfile)}</code>`)
  if (meta.autonomyLevel) pills.push(`<span class="dsh-reply-chip">${esc(autonomyMap[meta.autonomyLevel] ?? meta.autonomyLevel)}</span>`)
  const cc = meta.contextCounts || {}
  if (Number(cc.memories) > 0) pills.push(`<span class="dsh-reply-chip ds-num"><span>${t('记忆', 'Memories')}</span> <b>${Number(cc.memories)}</b></span>`)
  if (Number(cc.knowledge) > 0) pills.push(`<span class="dsh-reply-chip ds-num"><span>${t('SOP', 'SOPs')}</span> <b>${Number(cc.knowledge)}</b></span>`)
  if (Number(cc.ownerPrefs) > 0) pills.push(`<span class="dsh-reply-chip ds-num"><span>${t('偏好', 'Prefs')}</span> <b>${Number(cc.ownerPrefs)}</b></span>`)
  if (meta.routeReason) pills.push(`<span class="dsh-reply-chip is-route" title="${esc(meta.routeReason)}">${esc(meta.routeReason)}</span>`)
  if (!pills.length) return ''
  return `<div class="dsh-reply-meta">${pills.join('')}</div>`
}

function replyBubble(m) {
  if (!m.reply_state) return ''
  const body = m.reply_state === 'queued'
    ? t('正在排队…', 'Queued…')
    : m.reply_state === 'running'
    ? t('正在思考与回复…', 'Thinking & replying…')
    : m.reply_state === 'failed'
    ? t('回复失败 · ', 'Reply failed · ') + m.reply_body
    : m.reply_body
  let actionButtons = ''
  if (m.reply_state === 'done' && m.reply_actions) {
    try {
      const list = typeof m.reply_actions === 'string' ? JSON.parse(m.reply_actions) : m.reply_actions
      if (Array.isArray(list) && list.length) {
        actionButtons = '<div class="chat-actions">' + list.map(a =>
          `<button type="button" class="secondary" data-chat-action="${esc(a.type)}" data-chat-payload="${esc(JSON.stringify(a.payload ?? {}))}">${esc(a.label)}</button>`
        ).join('') + '</div>'
      }
    } catch { /* ignore */ }
  }
  const metaHtml = formatReplyMetaBar(m.reply_meta)
  return '<div data-reply="' + esc(m.id) + '" data-state="' + esc(m.reply_state) + '">' +
    bubble(m.reply_name, m.reply_model, m.replied_at, body, actionButtons, false, '', metaHtml) + '</div>'
}

function buildProjectMessageRecords({ board, status, analysisKinds, includeTasks = true }) {
  const records = []
  const member = id => board.members.find(m => m.id === id)
  const author = id => {
    const m = member(id)
    const r = board.roles.find(x => x.id === m?.role_id && x.version === m?.role_version)
    const tint = board.companyBindings.find(b => b.local_role === r?.id)?.role_id
    return [m?.name ?? t('团队', 'Team'), r?.title ?? '', tint]
  }
  for (const m of board.messages) {
    const i = board.issues.find(i => i.origin_message_id === m.id)
    const rawBody = String(m.body ?? '')
    const isSubtaskTagged = rawBody.startsWith('__SUBTASK__:')
    if (isSubtaskTagged) {
      const rest = rawBody.slice('__SUBTASK__:'.length)
      const sep = rest.indexOf(':')
      const targetName = sep >= 0 ? rest.slice(0, sep) : (m.reply_name || t('专家', 'Agent'))
      const subQ = sep >= 0 ? rest.slice(sep + 1) : rest
      records.push([m.created_at, `<div class="subtask-dispatch-note"><span class="hero-meta-chip is-blue">${t('并行子任务拆单', 'Parallel Subtask Dispatch')}</span> <b class="dsh-subtask-target">@${esc(targetName)}</b> <span class="dsh-subtask-text">${esc(subQ)}</span></div>` + replyBubble(m)])
      continue
    }
    const isAgentTagged = rawBody.startsWith('__AGENT__:')
    const isLegacySystemNote = !m.reply_state && !i && /^(🔍|🎨|🔄|✅|↩️|【待负责人拍板】)/.test(rawBody)
    if (isAgentTagged || isLegacySystemNote) {
      let [aName, aRole, aTint] = m.member_id ? author(m.member_id) : [t('Bench 流水线', 'Bench Pipeline'), t('系统通知', 'System'), 'project']
      let tagHtml = ''
      let displayBody = rawBody
      let extraCls = ''
      if (isAgentTagged) {
        const nl = rawBody.indexOf('\n')
        const headerLine = nl >= 0 ? rawBody.slice(0, nl) : rawBody
        displayBody = nl >= 0 ? rawBody.slice(nl + 1) : ''
        const parts = headerLine.split(':')
        const kind = parts[1] || 'handoff'
        const title = parts.slice(2).join(':') || t('同事接力', 'Agent Relay')
        const tagCls = kind === 'redteam' ? 'redteam-tag' : (kind === 'adr' || kind === 'arch_clarify' || kind === 'research') ? 'adr-tag' : kind === 'prodreview' ? 'prodreview-tag' : (kind === 'prddecision' || kind === 'clarify_done') ? 'prddecision-tag' : kind === 'clarify' ? 'clarify-tag' : kind === 'permission' ? 'permission-tag' : 'handoff-tag'
        tagHtml = `<div class="${tagCls}">${esc(title)}</div>`
        extraCls = kind === 'redteam' ? ' is-redteam' : (kind === 'adr' || kind === 'arch_clarify' || kind === 'research') ? ' is-adr' : kind === 'prodreview' ? ' is-prodreview' : (kind === 'prddecision' || kind === 'clarify_done') ? ' is-prddecision' : kind === 'clarify' ? ' is-clarify' : kind === 'permission' ? ' is-permission' : ' is-handoff'
        if (kind === 'redteam') { aName = t('架构专家红队', 'Arch Red-Team'); aRole = t('Gate 2 · 架构压测', 'Gate 2 · Stress Test'); aTint = 'qa' }
        if (kind === 'prodreview') { aName = t('产品专家评审团', 'Product Review'); aRole = t('Gate 1 · 范围评审', 'Gate 1 · Scope Review'); aTint = 'product' }
        if (kind === 'clarify' || kind === 'clarify_done') { aName = aName === t('Bench 流水线', 'Bench Pipeline') ? 'Maya' : aName; aRole = t('Gate 0 · 需求澄清', 'Gate 0 · Clarification'); aTint = 'product' }
        if (kind === 'research') { aName = aName === t('Bench 流水线', 'Bench Pipeline') ? 'Maya' : aName; aRole = t('Stage 0 · 行业调研', 'Stage 0 · Research'); aTint = 'product' }
        if (kind === 'permission') { aName = t('权限策略', 'Permission Policy'); aRole = 'Human-in-the-Loop'; aTint = 'ops' }
      }
      const clock = formatClock(m.created_at)
      records.push([m.created_at, `<article class="sm-line${extraCls}">${badge(first(aName), aTint)}<div><span class="sm-sender"><strong>${esc(aName)}</strong><span class="sm-role-meta">${esc(aRole)}</span><time>${esc(clock)}</time></span><div class="sm-bubble is-md">${tagHtml}${renderChatMarkdown(displayBody)}</div></div></article>`])
      continue
    }
    const attached = i ? card('REQ', i.title, t('需求记录', 'Issue'), `data-form="issueDetails" data-id="${esc(i.id)}"`) : ''
    records.push([m.created_at, bubble(t('我', 'Me'), m.member_id ? '@' + (member(m.member_id)?.name ?? t('成员', 'Member')) : t('负责人', 'Owner'), m.created_at, m.body, attached, true) + replyBubble(m)])
  }
  if (includeTasks) {
    const latestDoneByKind = new Map()
    for (const a of board.analyses) {
      if (a.state === 'done') {
        const prev = latestDoneByKind.get(a.kind)
        if (!prev || String(a.created_at) >= String(prev)) latestDoneByKind.set(a.kind, a.created_at)
      }
    }
    for (const a of board.analyses) {
      if (a.state === 'failed' && latestDoneByKind.has(a.kind) && String(latestDoneByKind.get(a.kind)) >= String(a.created_at)) {
        continue
      }
      const [name, role, tint] = author(a.member_id)
      records.push([a.created_at, bubble(name, role, a.created_at, analysisExcerpt(a),
        card(t('记录', 'Record'), analysisKinds[a.kind], status(a.state), `data-form="analysis" data-id="${esc(a.id)}"`), false, tint)])
    }
    for (const r of board.runs) {
      const tk = board.tasks.find(x => x.id === r.task_id)
      const [name, role, tint] = author(r.member_id)
      const round = r.attempt && r.attempt > 1 ? t(` · 第 ${r.attempt} 轮`, ` · Round ${r.attempt}`) : ''
      const usage = r.tokens_used > 0 ? t(` · ${r.steps_count || 0} 步 · ${r.tokens_used} tok`, ` · ${r.steps_count || 0} steps · ${r.tokens_used} tok`) : ''
      records.push([r.created_at, bubble(name, role, r.created_at, r.detail, card('DEV', tk?.title ?? t('执行交接', 'Execution Handoff'), status(r.status) + round + usage + (r.commit_sha ? ' · ' + r.commit_sha.slice(0, 9) : ''), `data-form="runDetails" data-id="${esc(r.id)}"`), false, tint)])
    }
  }
  return records.sort((a, b) => a[0].localeCompare(b[0])).map(x => x[1])
}

function renderCompactOfficeChat({ board, office, status, analysisKinds, defaultMemberId = '', limit = 16 }) {
  const rows = buildProjectMessageRecords({ board, status, analysisKinds, includeTasks: false }).slice(-limit).join('')
  return '<div id="live-trace" class="live-trace" hidden></div>' +
    `<div class="sm-thread dsh-office-thread" id="message-list">${rows || `<div class="dsh-empty-thread"><h3>${t('办公室频道就绪', 'Office Channel Ready')}</h3><p>${t('点击左侧 3D 工位或直接输入消息，与专家面对面讨论或下发任务。', 'Click any 3D workstation or send a message below to talk directly with agents.')}</p></div>`}</div>` +
    composer(board.project.name, board, office, { compact: true, defaultMemberId })
}

function projectThread({ board, status, analysisKinds, pending, preview }) {
  const issueOf = id => board.issues.find(i => i.id === id)
  const rows = buildProjectMessageRecords({ board, status, analysisKinds, includeTasks: true }).join('')

  // Distilled, single compact status strip instead of 4 loud stacked banners!
  const waiting = board.proposals.find(x => x.status === 'pending')
  const activePipe = (board.pipelines ?? [])[0]
  const pendingGateRun = activePipe?.pending_gate_run_id
    ? board.runs.find(r => r.id === activePipe.pending_gate_run_id && r.status === 'ready')
    : null
  const pendingClarify = (board.clarificationSessions ?? []).find(c => c.state === 'awaiting_user')
  const pendingToolApproval = (board.toolApprovals ?? []).find(a => a.status === 'pending')
  const banners = []

  if (pendingToolApproval) {
    banners.push(`<div class="gate-bar"><span>${t(`Ask 权限审批：<b>${esc(pendingToolApproval.tool_name)}</b> (Step ${pendingToolApproval.step}) 等待放行`, `Ask Approval: <b>${esc(pendingToolApproval.tool_name)}</b> (Step ${pendingToolApproval.step}) awaiting decision`)}</span><div class="row"><button type="button" class="sm-primary" data-quick-action="decideToolApproval" data-id="${esc(pendingToolApproval.id)}" data-extra="approved">${t('批准本次', 'Approve Once')}</button><button type="button" class="secondary" data-quick-action="decideToolApproval" data-id="${esc(pendingToolApproval.id)}" data-extra="approved_session">${t('本轮免批', 'Allow Session')}</button><button type="button" class="secondary" data-page="approvals">${t('查看详情', 'Details')}</button></div></div>`)
  } else if (pendingClarify) {
    banners.push(`<div class="gate-bar"><span>${t(`待完成 <b>Gate 0 多维需求澄清</b>（${(pendingClarify.questions ?? []).length} 项分叉）`, `Pending <b>Gate 0 Clarification</b> (${(pendingClarify.questions ?? []).length} questions)`)}</span><div class="row"><button type="button" class="secondary" data-quick-action="submitClarifyRecommended" data-id="${esc(pendingClarify.id)}">${t('按推荐直出 PRD', 'Use Recommended → PRD')}</button><button type="button" class="sm-primary" data-page="flow">${t('填写澄清单', 'Open Clarification')}</button></div></div>`)
  } else if (waiting) {
    let specObj = {}
    try { specObj = JSON.parse(waiting.content) } catch { /* ignore */ }
    const hasChoices = Boolean(specObj.competitorBenchmark?.length || specObj.defaultInclusions?.length || specObj.clarifications?.length || specObj.milestones?.length)
    const primaryBtn = hasChoices
      ? `<button type="button" class="sm-primary" data-form="gate1Confirm" data-id="${esc(waiting.id)}">${t('确认范围并开工', 'Confirm Scope & Launch')}</button>`
      : `<button type="button" class="sm-primary" data-quick-action="approveAndDispatch" data-id="${esc(waiting.id)}" data-extra="${esc(waiting.digest)}">${t('批准并开工', 'Approve & Launch')}</button>`
    banners.push(`<div class="gate-bar"><span>${t(`待确认：<b>${esc(issueOf(waiting.issue_id)?.title ?? '方案')}</b>（提案 v${waiting.ordinal}）`, `Pending: <b>${esc(issueOf(waiting.issue_id)?.title ?? 'Proposal')}</b> (v${waiting.ordinal})`)}</span><div class="row"><button type="button" class="secondary" data-quick-action="runProductReview" data-id="${esc(waiting.id)}">${t('产品评审', 'PM Review')}</button><button type="button" class="secondary" data-quick-action="runRedTeamReview" data-id="${esc(waiting.id)}">${t('红队压测', 'Red-Team')}</button>${primaryBtn}</div></div>`)
  } else if (pendingGateRun) {
    const gateTask = board.tasks.find(x => x.id === pendingGateRun.task_id)
    banners.push(`<div class="gate-bar"><span>${t(`阶段停点待确认：<b>${esc(gateTask?.title ?? '阶段产物')}</b>`, `Stage Gate: <b>${esc(gateTask?.title ?? 'Stage Deliverable')}</b> awaiting review`)}</span><div class="row"><button type="button" class="secondary" data-page="flow">${t('查看产物', 'View Deliverable')}</button><button type="button" class="sm-primary" data-form="stageGateConfirm" data-id="${esc(pendingGateRun.id)}">${t('审阅拍板', 'Review & Decide')}</button></div></div>`)
  } else if (pending) {
    banners.push(`<button type="button" class="sm-pin" data-page="approvals">${t(`待你确认 · ${pending} 项待办 ›`, `Needs Decision · ${pending} pending ›`)}</button>`)
  }

  const fs = board.featureSummary
  const hasPreviewable = board.runs.some(r => ['ready', 'accepted'].includes(r.status))
  const hasAcceptedRuns = board.runs.some(r => r.status === 'accepted')
  if (preview?.running || hasPreviewable || (fs && fs.total > 0)) {
    const featChip = fs && fs.total > 0
      ? `<button type="button" class="dsh-ghost-pill" data-form="featureList">${dsIcon('checkCircle', 13)}<span>${t(`验收 ${fs.passing}/${fs.total}`, `Pass ${fs.passing}/${fs.total}`)}</span></button>`
      : ''
    const pvPart = preview?.running
      ? `<a class="button-link" href="${esc(preview.url)}" target="_blank" rel="noopener">${dsIcon('external', 13)}<span>${t(`打开预览 (${esc(preview.url)})`, `Open Preview (${esc(preview.url)})`)}</span></a><button type="button" class="ghost" data-quick-action="stopPreview">${t('停止', 'Stop')}</button>`
      : hasPreviewable
      ? `<button type="button" class="secondary" data-quick-action="startPreview">${dsIcon('play', 13)}<span>${t('启动预览', 'Start Preview')}</span></button>`
      : ''
    banners.push(`<div class="dsh-thread-strip">
      <div class="row">${featChip}<button type="button" class="dsh-ghost-pill" data-form="infraBindingsModal">${dsIcon('plug', 13)}<span>${t('环境装配', 'Environment')}</span></button></div>
      <div class="row">${pvPart}${hasAcceptedRuns ? `<button type="button" class="ghost" data-quick-action="syncRelease">${t('同步仓库', 'Sync Release')}</button>` : ''}</div>
    </div>`)
  }

  const bannerWrap = banners.length ? `<div class="conv-banners">${banners.join('')}</div>` : ''
  return bannerWrap + '<div id="live-trace" class="live-trace" hidden></div>' + `<div class="sm-thread" id="message-list">${rows || `<div class="dsh-empty-thread"><h3>${t('开始构建或探讨需求', 'Start Building or Discuss Requirements')}</h3><p>${t('直接描述目标、追问设计细节，或 @某位专家 协同推进。', 'Describe your goal, ask design details, or @mention an agent to collaborate.')}</p></div>`}</div>` + composer(board.project.name, board)
}

function proactiveBubble(m, tint = '') {
  const parts = String(m.body ?? '').split(':')
  const kind = parts[1] || 'studio_briefing'
  const title = parts.slice(2).join(':') || t('主动巡检简报', 'Proactive Studio Briefing')
  const kindLabel = kind === 'competitor_watch' ? t('主动竞品巡检', 'Competitor Watch') : kind === 'blocker_nudge' ? t('卡点提醒', 'Blocker Nudge') : kind === 'studio_briefing' ? t('工作室简报', 'Studio Briefing') : t('主动巡检', 'Proactive Watch')
  const clock = formatClock(m.replied_at)
  let actionButtons = ''
  if (m.reply_actions) {
    try {
      const list = typeof m.reply_actions === 'string' ? JSON.parse(m.reply_actions) : m.reply_actions
      if (Array.isArray(list) && list.length) {
        actionButtons = '<div class="chat-actions">' + list.map(a =>
          `<button type="button" class="secondary" data-chat-action="${esc(a.type)}" data-chat-payload="${esc(JSON.stringify(a.payload ?? {}))}">${esc(a.label)}</button>`
        ).join('') + '</div>'
      }
    } catch { /* ignore */ }
  }
  return `<div data-reply="${esc(m.id)}" data-state="done"><article class="sm-line is-proactive">${badge(first(m.reply_name), tint)}<div><span class="sm-sender"><strong>${esc(m.reply_name)}</strong><span class="sm-role-meta">${esc(m.reply_model)}</span><time>${esc(clock)}</time></span><div class="sm-bubble is-md"><div class="proactive-tag">${esc(kindLabel)} · ${esc(title)}</div>${renderChatMarkdown(m.reply_body)}</div>${actionButtons}</div></article></div>`
}

export { replyBubble, proactiveBubble, renderChatMarkdown, renderCompactOfficeChat, esc, badge, contact, tabButton, card, bubble, header, sidebar, composer, projectThread }
