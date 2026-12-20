import { dsIcon, escapeDsHtml as e } from './ui-kit.js'

const ROLE_ORDER = ['product', 'design', 'qa', 'engineering', 'ops']

const TOOL_PROFILE_META = {
  readonly: { label: '只读沙箱', code: 'readonly', tone: 'is-muted', group: 'plan' },
  qa_verify: { label: '独立锁卷', code: 'qa_verify', tone: 'is-purple', group: 'qa' },
  scoped_write: { label: 'Worktree 受控写', code: 'scoped_write', tone: 'is-blue', group: 'build' },
}

const AUTONOMY_META = {
  intern: { label: 'L1 实习生', hint: '仅提建议，动作需人工确认', tone: '' },
  partner: { label: 'L2 正式搭档', hint: '可执行原型与常规修订协同', tone: 'is-blue' },
  principal: { label: 'L3 核心骨干', hint: '高度自主推进多步交付与复核', tone: 'is-ok' },
}

function shortModelName(model) {
  const s = String(model || '').trim()
  if (!s) return '未绑模型'
  return s.replace(/^(?:models\/|anthropic\/|openai\/)/, '')
}

function parseMcpScope(emp, mcpServers = []) {
  if (!emp) return '全部已启用 MCP'
  let ids = ['*']
  try {
    const parsed = JSON.parse(String(emp.allowed_mcp_ids || '["*"]'))
    if (Array.isArray(parsed)) ids = parsed
  } catch { /* ignore */ }
  if (ids.includes('*')) return '全部已启用 MCP'
  if (!ids.length) return '已禁用外部 MCP'
  const names = ids.map(mid => mcpServers.find(s => s.id === mid || s.name === mid)?.name ?? mid)
  return names.join('、')
}

export function resolveProjectMembers(board, office = {}) {
  const members = board?.members ?? []
  const roles = board?.roles ?? []
  const companyBindings = board?.companyBindings ?? []
  const roleBindings = board?.roleBindings ?? office?.roleBindings ?? []
  const employees = office?.employees ?? []
  const officeRoles = office?.roles ?? []
  const presenceMap = office?.presence ?? {}
  const statsMap = office?.employeeStats ?? {}
  const allMemories = office?.employeeMemories ?? []
  const allKnowledge = office?.employeeKnowledge ?? []
  const ownerPrefsCount = (office?.ownerPreferences ?? []).length
  const mcpServers = office?.mcpServers ?? []
  const poolByMember = board?.taskPool?.byMember ?? {}
  const runs = board?.runs ?? []
  const analyses = board?.analyses ?? []
  const grants = board?.grants ?? []

  const enriched = members.map(m => {
    const localRole = roles.find(r => r.id === m.role_id && r.version === m.role_version)
    const companyRoleId = companyBindings.find(b => b.local_role === m.role_id)?.role_id ?? m.role_id
    const officeRole = officeRoles.find(r => r.id === companyRoleId || r.id === m.role_id)
    const nativeBind = roleBindings.find(b => b.roleId === companyRoleId || b.roleId === m.role_id)
    const emp = employees.find(x => x.id === m.employee_id) || employees.find(x => x.name === m.name) || null
    const toolProfile = nativeBind?.toolProfile ?? officeRole?.tool_profile ??
      (companyRoleId === 'qa' ? 'qa_verify' : companyRoleId === 'engineering' ? 'scoped_write' : 'readonly')
    const profileMeta = TOOL_PROFILE_META[toolProfile] ?? TOOL_PROFILE_META.readonly
    const model = nativeBind?.model ?? officeRole?.bound_model ?? localRole?.model ?? officeRole?.model ?? ''
    const isHighTier = String(officeRole?.bound_tier || '').toUpperCase() === 'L3' ||
      String(officeRole?.bound_tier || '').toLowerCase() === 'reasoning' ||
      /(pro|opus|sonnet|reasoner|max|ultra)/i.test(String(model))
    const tierShort = (officeRole?.bound_tier && officeRole.bound_tier !== 'non_chat')
      ? String(officeRole.bound_tier)
      : (isHighTier ? 'L3' : 'L1')
    const tierLabel = officeRole?.bound_tier_label ?? (isHighTier ? 'L3 高阶推理' : 'L1 高速协同')
    const autonomyKey = emp?.autonomy_level || 'partner'
    const autonomyMeta = AUTONOMY_META[autonomyKey] ?? AUTONOMY_META.partner
    const webAccess = emp ? emp.web_access !== 0 : true
    const memoriesCount = emp
      ? allMemories.filter(mem => mem.employee_id === emp.id && mem.status !== 'suggested').length
      : 0
    const suggestedCount = emp
      ? allMemories.filter(mem => mem.employee_id === emp.id && mem.status === 'suggested').length
      : 0
    const knowledgeCount = emp
      ? allKnowledge.filter(k => k.employee_id === emp.id && Number(k.enabled ?? 1) !== 0).length
      : 0
    const empStats = (emp ? statsMap[emp.id] : null) ?? {}
    const poolLoad = poolByMember[m.id] ?? { running: 0, queued: 0 }
    const activeRun = runs.find(r => r.member_id === m.id && ['running', 'preparing', 'queued'].includes(r.status))
    const activeAnalysis = analyses.find(a => a.member_id === m.id && ['running', 'queued'].includes(a.state))
    const presenceText = emp ? String(presenceMap[emp.id]?.activity || '') : ''
    const memberGrants = grants.filter(g => g.member_id === m.id)
    const connected = Boolean(nativeBind || board?.executors?.find(ex => ex.id === localRole?.executor_id)?.version)
    const roleTitle = localRole?.title ?? officeRole?.title ?? companyRoleId ?? '成员'
    const activeLabel = presenceText
      || (activeRun ? '正在执行工程切片' : '')
      || (activeAnalysis ? '正在执行阶段分析' : '')
      || (poolLoad.running > 0 ? '正在处理任务池指令' : '')
    const isActive = Boolean(activeLabel || poolLoad.queued > 0)
    const orderIdx = ROLE_ORDER.indexOf(companyRoleId)

    return {
      member: m,
      emp,
      companyRoleId,
      roleTitle,
      localRole,
      officeRole,
      nativeBind,
      connected,
      toolProfile,
      profileMeta,
      model,
      tierShort,
      tierLabel,
      autonomyKey,
      autonomyMeta,
      webAccess,
      mcpScope: parseMcpScope(emp, mcpServers),
      memoriesCount,
      suggestedCount,
      knowledgeCount,
      ownerPrefsCount,
      stats: empStats,
      poolLoad,
      memberGrants,
      activeLabel,
      isActive,
      orderIdx: orderIdx >= 0 ? orderIdx : 99,
    }
  })

  enriched.sort((a, b) => a.orderIdx - b.orderIdx || a.member.name.localeCompare(b.member.name))
  return enriched
}

export function renderProjectRelayStrip({ board, office, page }) {
  if (!board) return ''
  const roster = resolveProjectMembers(board, office)
  if (!roster.length) return ''

  const reviews = board.stageReviews ?? []
  const highFindings = reviews.reduce((sum, rv) => {
    const items = Array.isArray(rv.findings) ? rv.findings : []
    return sum + items.filter(f => f && (f.severity === 'high' || f.severity === 'critical')).length
  }, 0)
  const poolQueued = Number(board.taskPool?.queuedCount ?? 0)
  const poolRunning = Number(board.taskPool?.runningCount ?? 0)

  const chainHtml = roster.map((r, idx) => {
    const prev = idx > 0 ? roster[idx - 1] : null
    const isDualJudge = prev && (
      (prev.companyRoleId === 'qa' && r.companyRoleId === 'engineering') ||
      (prev.companyRoleId === 'engineering' && r.companyRoleId === 'qa')
    )
    const arrow = idx > 0
      ? `<span class="dsh-relay-arrow" aria-hidden="true">${isDualJudge ? '⇄' : '→'}</span>`
      : ''
    const nodeAttrs = page === 'team' && r.emp
      ? `data-person="${e(r.emp.id)}" data-member-tab="profile"`
      : `data-page="team"`
    const activeCls = r.isActive ? ' is-live' : ''
    const dot = r.isActive ? '<span class="presence-dot" aria-hidden="true"></span>' : ''
    return `${arrow}<button type="button" class="dsh-relay-node${activeCls}" ${nodeAttrs} title="${e(r.roleTitle)} · ${e(r.profileMeta.code)} · ${e(shortModelName(r.model))}">
      ${dot}<b>${e(r.member.name)}</b>
      <span class="dsh-relay-role">${e(r.roleTitle)}</span>
      <span class="dsh-relay-tier">${e(r.tierShort)}</span>
    </button>`
  }).join('')

  const statusChips = [
    highFindings > 0 ? `<span class="hero-meta-chip is-warn">${dsIcon('shieldCheck', 12)}<span>高危拦截 ${highFindings}</span></span>` : '',
    reviews.length > 0 && highFindings === 0 ? `<span class="hero-meta-chip is-ok">${dsIcon('checkCircle', 12)}<span>跨角色评审 ${reviews.length}</span></span>` : '',
    (poolRunning + poolQueued) > 0 ? `<span class="hero-meta-chip is-blue ds-num">任务池 ${poolRunning} 跑 / ${poolQueued} 排</span>` : '',
  ].filter(Boolean).join('')

  const rightAction = page === 'team'
    ? `<button type="button" class="ghost dsh-relay-cta" data-page="chat"><span>进入协作对话</span> ›</button>`
    : `<button type="button" class="ghost dsh-relay-cta" data-page="team"><span>团队拓扑 (${roster.length})</span> ›</button>`

  return `<div class="dsh-relay-strip" aria-label="多智能体接力协同">
    <div class="dsh-relay-head">
      <span class="dsh-relay-label">${dsIcon('users', 13)}<span>多角色接力</span></span>
      <div class="dsh-relay-chain">${chainHtml}</div>
    </div>
    <div class="dsh-relay-tail">
      ${statusChips}
      ${rightAction}
    </div>
  </div>`
}

export function renderTeamCommandView({
  board,
  office,
  selected,
  teamMode = 'office',
  selectedOfficeMemberId = '',
  liveTraceEvents = [],
  analysisKinds = {},
  status,
  formatCommit,
  block,
  button,
  item,
  small,
  p,
  empty,
  renderOfficeChatHtml,
}) {
  const roster = resolveProjectMembers(board, office)
  const reviews = board.stageReviews ?? []
  const poolItems = board.taskPool?.items ?? []
  const pendingToolApprovals = (board.toolApprovals ?? []).filter(a => a.status === 'pending')
  const mode = teamMode === 'matrix' ? 'matrix' : 'office'

  const modeBarHtml = `<div class="dsh-team-mode-bar">
    <div class="dsh-team-mode-left">
      <div class="dsh-seg-group" role="tablist" aria-label="团队视图切换">
        <button type="button" class="dsh-seg-btn${mode === 'office' ? ' is-active' : ''}" data-team-mode="office" role="tab" aria-selected="${mode === 'office'}">${dsIcon('grid', 13)}<span>3D 办公室</span></button>
        <button type="button" class="dsh-seg-btn${mode === 'matrix' ? ' is-active' : ''}" data-team-mode="matrix" role="tab" aria-selected="${mode === 'matrix'}">${dsIcon('listChecks', 13)}<span>能力矩阵与拓扑</span></button>
      </div>
      <span class="hero-meta-chip">3 区域物理隔离</span>
      <span class="hero-meta-chip ds-num"><span>智能体</span> <b>${roster.length}</b></span>
    </div>
    <div class="row">
      <button type="button" class="secondary" data-page="employees">工作室专家名册</button>
      ${button('从工作室增派员工', 'companyAssign')}
      <button type="button" class="secondary" data-form="enqueueRoleTaskForm">＋ 派入任务池</button>
      <button type="button" class="secondary" data-page="roles">全局岗位与模型路由</button>
    </div>
  </div>`

  // 1. Judge / Player Separation Topology
  const topoGroups = [
    {
      key: 'plan',
      title: '规划与交互原型组',
      code: 'readonly',
      tone: 'is-muted',
      guard: '仅读取工作区并产出 PRD、流程图与交互原型，严格禁止直接改动源码。',
      members: roster.filter(r => r.profileMeta.group === 'plan'),
    },
    {
      key: 'build',
      title: '受控工程实施组',
      code: 'scoped_write',
      tone: 'is-blue',
      guard: '运行在隔离 Git Worktree 中，受 Plan/Ask/Auto 权限门禁与 Step 检查点约束。',
      members: roster.filter(r => r.profileMeta.group === 'build'),
    },
    {
      key: 'qa',
      title: '独立评测与红队组',
      code: 'qa_verify',
      tone: 'is-purple',
      guard: 'Judge/Player 分离：读取锁卷测试用例与真实浏览器跑测，禁止研发自写自测放行。',
      members: roster.filter(r => r.profileMeta.group === 'qa'),
    },
  ]

  const topoHtml = `<section class="section">
    <div class="heading">
      <h2>Judge / Player 权责隔离与协同拓扑</h2>
      <div class="row">
        <button type="button" class="secondary" data-page="roles">全局岗位与模型路由</button>
        <button type="button" class="secondary" data-form="enqueueRoleTaskForm">＋ 派入任务池</button>
      </div>
    </div>
    <div class="dsh-topo-grid">
      ${topoGroups.map(g => {
        const memberPills = g.members.length
          ? g.members.map(m => `<button type="button" class="dsh-topo-member" data-project-mention="${e(m.member.name)}">
              <b>@${e(m.member.name)}</b>
              <span>${e(m.roleTitle)}</span>
              <span class="hero-meta-chip ds-num">${e(m.tierShort)}</span>
            </button>`).join('')
          : `<span class="small muted">当前未指派成员</span>`
        return `<article class="dsh-topo-card">
          <div class="dsh-topo-card-head">
            <strong>${e(g.title)}</strong>
            <span class="hero-meta-chip ${g.tone}">${e(g.code)}</span>
          </div>
          <p class="dsh-topo-guard">${e(g.guard)}</p>
          <div class="dsh-topo-members">${memberPills}</div>
        </article>`
      }).join('')}
    </div>
  </section>`

  // 2. Member Capability Matrix Cards
  const memberCardsHtml = roster.length
    ? `<div class="dsh-member-grid">${roster.map(r => {
        const { member: m, emp, stats } = r
        const activePool = poolItems.filter(it => (it.assigneeMemberId === m.id || it.assigneeName === m.name) && ['running', 'queued'].includes(it.state))
        const reviewsCount = Number(stats.reviewsCount ?? 0)
        const highCount = Number(stats.highFindingsCount ?? 0)
        const deliveredCount = Number(stats.analysesCount ?? 0) + Number(stats.runsAccepted ?? 0)
        const projCount = Number(stats.projectsCount ?? (emp ? 1 : 0))
        const grantsText = r.memberGrants.length
          ? r.memberGrants.map(g => `${g.repo_id} (${g.access})`).join('、')
          : r.profileMeta.code === 'scoped_write'
            ? '待授予工作区写入权限'
            : '只读访问（不直接修改 Git 源码）'

        const statusBadge = r.isActive
          ? `<span class="hero-meta-chip is-blue"><span class="presence-dot" aria-hidden="true"></span>${e(r.activeLabel || `任务池排队 ${r.poolLoad.queued}`)}</span>`
          : `<span class="hero-meta-chip is-ok">空闲待命</span>`

        const profileBtn = emp
          ? `<button type="button" class="secondary" data-person="${e(emp.id)}" data-member-tab="profile">成长履历</button>`
          : ''

        return `<article class="dsh-member-card">
          <div class="dsh-member-top">
            <div class="dsh-member-id">
              <span class="sm-avatar av-${e(r.companyRoleId || 'project')}">${e(Array.from(m.name || '?')[0].toUpperCase())}</span>
              <div>
                <div class="dsh-member-name-row">
                  <h3>${e(m.name)}</h3>
                  <span class="hero-meta-chip">${e(r.roleTitle)}</span>
                  <span class="hero-meta-chip ${r.autonomyMeta.tone}">${e(r.autonomyMeta.label)}</span>
                </div>
                <small class="dsh-member-model ds-num"><span>${e(shortModelName(r.model))}</span> · <span>${e(r.tierLabel)}</span> · <span>并发 ${m.used}/${m.capacity}</span></small>
              </div>
            </div>
            ${statusBadge}
          </div>

          <p class="dsh-member-specialty">${e(emp?.specialty || r.localRole?.instructions?.slice(0, 120) || '专职团队协同成员')}</p>

          <div class="dsh-member-caps">
            <span class="hero-meta-chip ${r.profileMeta.tone}"><span>${e(r.profileMeta.label)}</span> <code>${e(r.profileMeta.code)}</code></span>
            <span class="hero-meta-chip ds-num"><span>记忆</span> <b>${r.memoriesCount}</b></span>
            <span class="hero-meta-chip ds-num"><span>私有 SOP</span> <b>${r.knowledgeCount}</b></span>
            <span class="hero-meta-chip ds-num">${r.webAccess ? '🌐 联网开启' : '🌐 离线'}</span>
            <span class="hero-meta-chip" title="${e(r.mcpScope)}"><span>🔌</span> <span>${e(r.mcpScope)}</span></span>
          </div>

          <div class="dsh-member-metrics ds-num">
            <span><span>参与项目</span> <b>${projCount}</b></span>
            <span><span>交付/分析</span> <b>${deliveredCount}</b></span>
            <span><span>评审</span> <b>${reviewsCount}</b></span>
            <span><span>高危拦截</span> <b class="${highCount > 0 ? 'is-warn-num' : ''}">${highCount}</b></span>
            <span><span>待办池</span> <b>${activePool.length}</b></span>
          </div>

          <div class="dsh-member-grant">
            <small><b>工程授权：</b><span>${e(grantsText)}</span></small>
          </div>

          <div class="dsh-member-actions">
            <button type="button" class="sm-primary" data-project-mention="${e(m.name)}">@${e(m.name)} 协同</button>
            ${profileBtn}
            <button type="button" class="secondary" data-form="enqueueRoleTaskForm" data-id="${e(m.id)}">派任务池</button>
            ${button('工程授权', 'member', m.id)}
          </div>
        </article>`
      }).join('')}</div>`
    : empty('从工作室名册选择员工加入项目。')

  const matrixSection = block(
    '项目成员能力矩阵与上下文配额',
    memberCardsHtml,
    `<button type="button" class="secondary" data-page="employees">工作室专家名册</button>` + button('从工作室增派员工', 'companyAssign'),
  )

  // 3. Cross-Role Stage Reviews & Judge/Player Handoffs
  const reviewRows = reviews.slice(0, 12).map(rv => {
    const findings = Array.isArray(rv.findings) ? rv.findings : []
    const verdictMap = {
      approved: ['已放行', 'is-ok'],
      changes_requested: ['要求修订', 'is-warn'],
      blocked: ['拦截退回', 'is-warn'],
    }
    const [vLabel, vTone] = verdictMap[rv.verdict] ?? [rv.verdict || '评审', '']
    const findingChips = findings.slice(0, 4).map(f => {
      const sev = f?.severity || 'medium'
      return `<div class="dsh-review-finding">
        <span class="hero-meta-chip ${sev === 'high' || sev === 'critical' ? 'is-warn' : ''}">${e(String(sev).toUpperCase())}</span>
        <span>${e(f?.message || f?.title || JSON.stringify(f))}</span>
      </div>`
    }).join('')
    return `<article class="item dsh-review-card">
      <div class="heading">
        <h3><span>${e(rv.stage_id || rv.target_kind || '跨角色评审')}</span> · <span>${e(rv.reviewer_role || '评审专家')}</span></h3>
        <div class="row"><span class="hero-meta-chip ${vTone}">${e(vLabel)}</span><small class="ds-num">${e(rv.target_kind || '')} · ${e(String(rv.target_id || '').slice(0, 12))}</small></div>
      </div>
      <p class="message">${e(rv.summary || '')}</p>
      ${findingChips}
    </article>`
  }).join('')

  const reviewSection = block(
    '跨角色评审与制衡拦截记录',
    reviewRows || empty('当 QA / 产品 / 架构专家执行跨角色评审或拦截回归风险时，此处将记录每条裁决与证据。'),
  )

  // 4. Project Workspace, Git Repositories & Advanced Overrides (preserved cleanly)
  const settingsSection = `<details class="section dsh-project-infra-fold">
    <summary><span>项目根目录、Git 仓库与底层执行器配置</span><small>${board.repos.length} 个仓库 · ${board.commands.length} 条命令</small></summary>
    <div class="dsh-project-infra-body">
      ${block('项目设置', p(board.project.rootDirectory ?? '待配置根目录') +
        small((board.project.sourceDirectories ?? []).join(' · ') || '尚未添加资料目录'),
        (board.project.rootDirectory ? `<button class="secondary" data-quick-action="openPath" data-id="${e(board.project.rootDirectory)}">打开本地目录 ↗</button>` : '') + button('编辑项目', 'project', selected))}
      ${block('工程', board.repos.map(x => item(x.repoId, p(x.directory) + small(`${x.baselineBranch} · ${formatCommit(x.baselineCommit)}`),
        `<button class="secondary" data-quick-action="openPath" data-id="${e(x.directory)}">打开文件夹 ↗</button>` + button('编辑', 'repo', x.repoId) + button('盘点工程', 'ask', x.repoId, 'engineering'))).join('') || empty('绑定项目需要的本地 Git 仓库。'), button('绑定工程', 'repo'))}
      ${block('登记命令', board.commands.map(x => item(`${x.repo_id} / ${x.id} · v${x.version}`, p(x.executable + ' ' + JSON.parse(x.args).join(' ')), button('新版本', 'command', x.id, x.repo_id))).join('') || empty('登记准备或验收所需命令。'), button('登记命令', 'command'))}
      ${block('项目执行器', board.executors.filter(x => !board.companyBindings.some(b => b.local_executor === x.id)).map(x => item(x.id, p(x.kind + ' · ' + x.version), button('配置与探测', 'executor', x.id))).join('') || empty('此项目尚未登记专用执行器。'), button('添加执行器', 'executor'))}
      ${block('项目岗位', board.roles.filter(x => !board.companyBindings.some(b => b.local_role === x.id)).map(x => item(x.title + ' · v' + x.version, p(x.instructions), button('新版本', 'role', x.id))).join('') || empty('此项目尚未设置专用岗位。'), button('新建角色预设', 'role') + button('添加项目成员', 'member'))}
    </div>
  </details>`

  const activeOfficeMember = roster.find(r => r.member.id === selectedOfficeMemberId) ?? null
  const fs = board.featureSummary ?? { total: 0, passing: 0 }
  const latestTrace = liveTraceEvents.length ? liveTraceEvents[liveTraceEvents.length - 1] : null
  const activeCount = roster.filter(r => r.isActive).length

  const inspectorHtml = activeOfficeMember
    ? (() => {
        const r = activeOfficeMember
        const { member: m, emp, stats } = r
        const highCount = Number(stats.highFindingsCount ?? 0)
        const pendingApproval = pendingToolApprovals[0] ?? null
        const showInlineApprove = Boolean(pendingApproval && r.companyRoleId === 'engineering')
        return `<div class="dsh-office-inspector">
          <div class="dsh-office-insp-head">
            <div class="dsh-member-id">
              <span class="sm-avatar av-${e(r.companyRoleId || 'project')}">${e(Array.from(m.name || '?')[0].toUpperCase())}</span>
              <div>
                <div class="dsh-member-name-row">
                  <strong>${e(m.name)}</strong>
                  <span class="hero-meta-chip">${e(r.roleTitle)}</span>
                  <span class="hero-meta-chip ${r.autonomyMeta.tone}">${e(r.autonomyMeta.label)}</span>
                </div>
                <small class="dsh-member-model ds-num"><span>${e(shortModelName(r.model))}</span> · <span>${e(r.tierShort)}</span></small>
              </div>
            </div>
            <span class="hero-meta-chip ${r.isActive ? 'is-blue' : 'is-ok'}">${e(r.isActive ? (r.activeLabel || '工作中') : '空闲待命')}</span>
          </div>
          <p class="dsh-office-insp-spec">${e(emp?.specialty || r.localRole?.instructions?.slice(0, 95) || '专职团队协同成员')}</p>
          <div class="dsh-member-caps">
            <code class="dsh-reply-chip">${e(r.profileMeta.code)}</code>
            <span class="hero-meta-chip ds-num"><span>记忆</span> <b>${r.memoriesCount}</b></span>
            <span class="hero-meta-chip ds-num"><span>私有 SOP</span> <b>${r.knowledgeCount}</b></span>
            ${highCount > 0 ? `<span class="hero-meta-chip is-warn ds-num"><span>高危拦截</span> <b>${highCount}</b></span>` : ''}
          </div>
          ${showInlineApprove ? `<div class="dsh-office-ask-box">
            <small>Ask 审批待放行：<code>${e(pendingApproval.tool_name)}</code></small>
            <div class="row">
              <button type="button" class="sm-primary" data-quick-action="decideToolApproval" data-id="${e(pendingApproval.id)}" data-extra="approved">批准本次</button>
              <button type="button" class="secondary" data-quick-action="decideToolApproval" data-id="${e(pendingApproval.id)}" data-extra="approved_session">本轮免批</button>
            </div>
          </div>` : ''}
          <div class="dsh-office-insp-actions">
            ${emp ? `<button type="button" class="secondary" data-person="${e(emp.id)}" data-member-tab="profile">成长履历</button>` : ''}
            <button type="button" class="secondary" data-form="enqueueRoleTaskForm" data-id="${e(m.id)}">派任务池</button>
            ${button('工程授权', 'member', m.id)}
          </div>
        </div>`
      })()
    : `<div class="dsh-office-inspector">
        <div class="dsh-office-insp-head">
          <strong>实时办公大厅 · 接力协同</strong>
          <span class="hero-meta-chip ${activeCount > 0 ? 'is-blue' : 'is-ok'} ds-num">${activeCount > 0 ? `${activeCount} 位执行中` : '全员在线就绪'}</span>
        </div>
        <div class="dsh-office-kpi-row ds-num">
          <span><span>已通过条款</span> <b>${fs.passing}/${fs.total}</b></span>
          <span><span>跨角色评审</span> <b>${reviews.length}</b></span>
          <span><span>待审审批</span> <b>${pendingToolApprovals.length}</b></span>
        </div>
        ${latestTrace ? `<div class="dsh-office-trace-line ds-num"><code>${e(latestTrace.kind || 'event')}</code> <span>${e(latestTrace.body || '')}</span></div>` : ''}
        <div class="dsh-office-quick-prompts">
          <button type="button" class="secondary" data-dm-prompt="@Maya 审一下当前 V1 范围与遗漏">@Maya 审一下当前 V1 范围与遗漏</button>
          <button type="button" class="secondary" data-dm-prompt="@Ethan 汇报当前切片与风险边界">@Ethan 汇报当前切片与风险边界</button>
          <button type="button" class="secondary" data-dm-prompt="@Claire 对最新交付跑独立 QA 核验">@Claire 对最新交付跑独立 QA 核验</button>
        </div>
      </div>`

  const officeChatBody = typeof renderOfficeChatHtml === 'function'
    ? renderOfficeChatHtml({ board, office, status, analysisKinds, defaultMemberId: selectedOfficeMemberId, limit: 14 })
    : ''

  const officeShellHtml = `<div class="dsh-office-shell">
    <div class="dsh-office-stage">
      <div class="dsh-office-hud">
        <div class="dsh-office-hud-left">
          <span class="hero-meta-chip">${dsIcon('compass', 12)}<span>3D 等轴测实时工位</span></span>
          ${pendingToolApprovals.length ? `<button type="button" class="dsh-office-warn-btn" data-page="approvals">⚠ Ask 审批 (${pendingToolApprovals.length})</button>` : ''}
        </div>
        <div class="dsh-office-cam-bar">
          <button type="button" class="ghost" data-office-cam="rotate" title="旋转 90°">${dsIcon('refresh', 12)}<span>旋转视角</span></button>
          <button type="button" class="ghost" data-office-cam="zoomOut" aria-label="缩小">−</button>
          <button type="button" class="ghost" data-office-cam="zoomIn" aria-label="放大">+</button>
          <button type="button" class="ghost" data-office-cam="reset">重置视角</button>
        </div>
      </div>
      <canvas id="bench-office-3d-canvas" class="dsh-office-canvas" aria-label="Bench Studio 3D 协同办公室"></canvas>
      <div class="dsh-office-legend">
        <button type="button" class="dsh-legend-pill${!selectedOfficeMemberId ? ' is-selected' : ''}" data-office-select="">全景群聊</button>
        ${roster.map(r => `<button type="button" class="dsh-legend-pill${selectedOfficeMemberId === r.member.id ? ' is-selected' : ''}" data-office-select="${e(r.member.id)}">
          <span class="sm-avatar av-${e(r.companyRoleId || 'project')}">${e(Array.from(r.member.name || '?')[0].toUpperCase())}</span>
          <span>${e(r.member.name)}</span>
          ${r.isActive ? '<span class="presence-dot" aria-hidden="true"></span>' : ''}
        </button>`).join('')}
      </div>
    </div>
    <aside class="dsh-office-drawer" aria-label="工位详情与实时协同聊天">
      ${inspectorHtml}
      <div class="dsh-office-chat">
        <div class="dsh-office-chat-head">
          <strong>实时协作对话</strong>
          <button type="button" class="ghost" data-page="chat"><span>打开完整对话</span> ›</button>
        </div>
        ${officeChatBody}
      </div>
    </aside>
  </div>`

  if (mode === 'office') {
    return modeBarHtml + officeShellHtml
  }

  return modeBarHtml + topoHtml + matrixSection + reviewSection + settingsSection
}
