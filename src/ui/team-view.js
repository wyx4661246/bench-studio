import { dsIcon, escapeDsHtml as e } from './ui-kit.js'
import { t } from './i18n.js'

const ROLE_ORDER = ['product', 'design', 'qa', 'engineering', 'ops']

const getToolProfileMeta = code => ({
  readonly: { label: t('只读沙箱', 'Read-Only'), code: 'readonly', tone: 'is-muted', group: 'plan' },
  qa_verify: { label: t('独立锁卷', 'Sealed QA'), code: 'qa_verify', tone: 'is-purple', group: 'qa' },
  scoped_write: { label: t('Worktree 受控写', 'Scoped Write'), code: 'scoped_write', tone: 'is-blue', group: 'build' },
}[code] ?? { label: t('只读沙箱', 'Read-Only'), code: 'readonly', tone: 'is-muted', group: 'plan' })

const getAutonomyMeta = key => ({
  intern: { label: t('L1 实习生', 'L1 Intern'), hint: t('仅提建议，动作需人工确认', 'Suggests plans only; actions require human approval'), tone: '' },
  partner: { label: t('L2 正式搭档', 'L2 Partner'), hint: t('可执行原型与常规修订协同', 'Can build prototypes & collaborate on revisions'), tone: 'is-blue' },
  principal: { label: t('L3 核心骨干', 'L3 Principal'), hint: t('高度自主推进多步交付与复核', 'High autonomy for multi-step delivery & review'), tone: 'is-ok' },
}[key] ?? { label: t('L2 正式搭档', 'L2 Partner'), hint: t('可执行原型与常规修订协同', 'Can build prototypes & collaborate on revisions'), tone: 'is-blue' })

function shortModelName(model) {
  const s = String(model || '').trim()
  if (!s) return t('未绑模型', 'Model Unset')
  return s.replace(/^(?:models\/|anthropic\/|openai\/)/, '')
}

function parseMcpScope(emp, mcpServers = []) {
  if (!emp) return t('全部已启用 MCP', 'All Enabled MCPs')
  let ids = ['*']
  try {
    const parsed = JSON.parse(String(emp.allowed_mcp_ids || '["*"]'))
    if (Array.isArray(parsed)) ids = parsed
  } catch { /* ignore */ }
  if (ids.includes('*')) return t('全部已启用 MCP', 'All Enabled MCPs')
  if (!ids.length) return t('已禁用外部 MCP', 'External MCP Disabled')
  const names = ids.map(mid => mcpServers.find(s => s.id === mid || s.name === mid)?.name ?? mid)
  return names.join(t('、', ', '))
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
    const profileMeta = getToolProfileMeta(toolProfile)
    const model = nativeBind?.model ?? officeRole?.bound_model ?? localRole?.model ?? officeRole?.model ?? ''
    const isHighTier = String(officeRole?.bound_tier || '').toUpperCase() === 'L3' ||
      String(officeRole?.bound_tier || '').toLowerCase() === 'reasoning' ||
      /(pro|opus|sonnet|reasoner|max|ultra)/i.test(String(model))
    const tierShort = (officeRole?.bound_tier && officeRole.bound_tier !== 'non_chat')
      ? String(officeRole.bound_tier)
      : (isHighTier ? 'L3' : 'L1')
    const tierLabel = officeRole?.bound_tier_label ?? (isHighTier ? t('L3 高阶推理', 'L3 Reasoning') : t('L1 高速协同', 'L1 Fast'))
    const autonomyKey = emp?.autonomy_level || 'partner'
    const autonomyMeta = getAutonomyMeta(autonomyKey)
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
    const roleTitle = localRole?.title ?? officeRole?.title ?? companyRoleId ?? t('成员', 'Member')
    const activeLabel = presenceText
      || (activeRun ? t('正在执行工程切片', 'Executing Slice') : '')
      || (activeAnalysis ? t('正在执行阶段分析', 'Running Stage Analysis') : '')
      || (poolLoad.running > 0 ? t('正在处理任务池指令', 'Processing Task Pool') : '')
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
    highFindings > 0 ? `<span class="hero-meta-chip is-warn">${dsIcon('shieldCheck', 12)}<span>${t(`高危拦截 ${highFindings}`, `${highFindings} High Catches`)}</span></span>` : '',
    reviews.length > 0 && highFindings === 0 ? `<span class="hero-meta-chip is-ok">${dsIcon('checkCircle', 12)}<span>${t(`跨角色评审 ${reviews.length}`, `${reviews.length} Reviews`)}</span></span>` : '',
    (poolRunning + poolQueued) > 0 ? `<span class="hero-meta-chip is-blue ds-num">${t(`任务池 ${poolRunning} 跑 / ${poolQueued} 排`, `Pool ${poolRunning} run / ${poolQueued} queued`)}</span>` : '',
  ].filter(Boolean).join('')

  const rightAction = page === 'team'
    ? `<button type="button" class="ghost dsh-relay-cta" data-page="chat"><span>${t('进入协作对话', 'Open Chat')}</span> ›</button>`
    : `<button type="button" class="ghost dsh-relay-cta" data-page="team"><span>${t(`团队拓扑 (${roster.length})`, `Team (${roster.length})`)}</span> ›</button>`

  return `<div class="dsh-relay-strip" aria-label="${t('多智能体接力协同', 'Multi-Agent Relay')}">
    <div class="dsh-relay-head">
      <span class="dsh-relay-label">${dsIcon('users', 13)}<span>${t('多角色接力', 'Agent Relay')}</span></span>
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
  teamMode = 'matrix',
  expandSettings = false,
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
  const mode = teamMode === 'office' ? 'office' : 'matrix'

  const modeBarHtml = `<div class="dsh-team-mode-bar">
    <div class="dsh-team-mode-left">
      <div class="dsh-seg-group" role="tablist" aria-label="${t('团队视图切换', 'Team View Mode')}">
        <button type="button" class="dsh-seg-btn${mode === 'matrix' ? ' is-active' : ''}" data-team-mode="matrix" role="tab" aria-selected="${mode === 'matrix'}">${dsIcon('listChecks', 13)}<span>${t('能力矩阵与拓扑', 'Capability Matrix')}</span></button>
        <button type="button" class="dsh-seg-btn${mode === 'office' ? ' is-active' : ''}" data-team-mode="office" role="tab" aria-selected="${mode === 'office'}">${dsIcon('grid', 13)}<span>${t('3D 办公室', '3D Office')}</span></button>
      </div>
      <span class="hero-meta-chip ds-num"><span>${t('智能体', 'Agents')}</span> <b>${roster.length}</b></span>
    </div>
    <div class="row">
      <button type="button" class="secondary" data-page="employees">${t('工作室专家名册', 'Studio Roster')}</button>
      ${button(t('从工作室增派员工', 'Assign Studio Agent'), 'companyAssign')}
    </div>
  </div>`

  // 1. Judge / Player Separation Topology
  const topoGroups = [
    {
      key: 'plan',
      title: t('规划与交互原型组', 'Planning & UX Prototype Group'),
      code: 'readonly',
      tone: 'is-muted',
      guard: t('仅读取工作区并产出 PRD、流程图与交互原型，严格禁止直接改动源码。', 'Read-only workspace inspection for PRDs, flows & prototypes; source edits strictly blocked.'),
      members: roster.filter(r => r.profileMeta.group === 'plan'),
    },
    {
      key: 'build',
      title: t('受控工程实施组', 'Scoped Build Group'),
      code: 'scoped_write',
      tone: 'is-blue',
      guard: t('运行在隔离 Git Worktree 中，受 Plan/Ask/Auto 权限门禁与 Step 检查点约束。', 'Runs in isolated Git worktrees gated by Plan/Ask/Auto permissions & step checkpoints.'),
      members: roster.filter(r => r.profileMeta.group === 'build'),
    },
    {
      key: 'qa',
      title: t('独立评测与红队组', 'Independent QA & Red-Team'),
      code: 'qa_verify',
      tone: 'is-purple',
      guard: t('Judge/Player 分离：读取锁卷测试用例与真实浏览器跑测，禁止研发自写自测放行。', 'Judge/Player split: verifies sealed test contracts & real Chromium smoke; blocks self-grading.'),
      members: roster.filter(r => r.profileMeta.group === 'qa'),
    },
  ]

  const topoHtml = `<section class="section">
    <div class="heading">
      <h2>${t('Judge / Player 权责隔离与协同拓扑', 'Judge / Player Isolation & Role Topology')}</h2>
      <div class="row">
        <button type="button" class="secondary" data-page="roles">${t('全局岗位与模型路由', 'Studio Roles & Routing')}</button>
        <button type="button" class="secondary" data-form="enqueueRoleTaskForm">${t('＋ 派入任务池', '+ Enqueue Task')}</button>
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
          : `<span class="small muted">${t('当前未指派成员', 'No member assigned yet')}</span>`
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
          ? r.memberGrants.map(g => `${g.repo_id} (${g.access})`).join(t('、', ', '))
          : r.profileMeta.code === 'scoped_write'
            ? t('待授予工作区写入权限', 'Pending workspace write grant')
            : t('只读访问（不直接修改 Git 源码）', 'Read-only access (cannot mutate Git source)')

        const statusBadge = r.isActive
          ? `<span class="hero-meta-chip is-blue"><span class="presence-dot" aria-hidden="true"></span>${e(r.activeLabel || t(`任务池排队 ${r.poolLoad.queued}`, `Pool queued ${r.poolLoad.queued}`))}</span>`
          : `<span class="hero-meta-chip is-ok">${t('空闲待命', 'Standby')}</span>`

        const profileBtn = emp
          ? `<button type="button" class="secondary" data-person="${e(emp.id)}" data-member-tab="profile">${t('成长履历', 'Dossier')}</button>`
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
                <small class="dsh-member-model ds-num"><span>${e(shortModelName(r.model))}</span> · <span>${e(r.tierLabel)}</span> · <span>${t('并发', 'Concurrency')} ${m.used}/${m.capacity}</span></small>
              </div>
            </div>
            ${statusBadge}
          </div>

          <p class="dsh-member-specialty">${e(emp?.specialty || r.localRole?.instructions?.slice(0, 120) || t('专职团队协同成员', 'Dedicated Agent Member'))}</p>

          <div class="dsh-member-caps">
            <span class="hero-meta-chip ${r.profileMeta.tone}"><span>${e(r.profileMeta.label)}</span> <code>${e(r.profileMeta.code)}</code></span>
            <span class="hero-meta-chip ds-num"><span>${t('记忆', 'Memories')}</span> <b>${r.memoriesCount}</b></span>
            <span class="hero-meta-chip ds-num"><span>${t('私有 SOP', 'Private SOPs')}</span> <b>${r.knowledgeCount}</b></span>
            <span class="hero-meta-chip ds-num">${r.webAccess ? t('🌐 联网开启', '🌐 Web Enabled') : t('🌐 离线', '🌐 Offline')}</span>
            <span class="hero-meta-chip" title="${e(r.mcpScope)}"><span>🔌</span> <span>${e(r.mcpScope)}</span></span>
          </div>

          <div class="dsh-member-metrics ds-num">
            <span><span>${t('参与项目', 'Projects')}</span> <b>${projCount}</b></span>
            <span><span>${t('交付/分析', 'Outputs')}</span> <b>${deliveredCount}</b></span>
            <span><span>${t('评审', 'Reviews')}</span> <b>${reviewsCount}</b></span>
            <span><span>${t('高危拦截', 'High Catches')}</span> <b class="${highCount > 0 ? 'is-warn-num' : ''}">${highCount}</b></span>
            <span><span>${t('待办池', 'Queue')}</span> <b>${activePool.length}</b></span>
          </div>

          <div class="dsh-member-grant">
            <small><b>${t('工程授权：', 'Repo Access: ')}</b><span>${e(grantsText)}</span></small>
          </div>

          <div class="dsh-member-actions">
            <button type="button" class="sm-primary" data-project-mention="${e(m.name)}">${t(`@${e(m.name)} 协同`, `@${e(m.name)}`)}</button>
            ${profileBtn}
            <button type="button" class="secondary" data-form="enqueueRoleTaskForm" data-id="${e(m.id)}">${t('派任务池', 'Enqueue Task')}</button>
            ${button(t('工程授权', 'Repo Access'), 'member', m.id)}
          </div>
        </article>`
      }).join('')}</div>`
    : empty(t('从工作室名册选择员工加入项目。', 'Assign agents from your Studio roster into this project.'))

  const matrixSection = block(
    t('项目成员能力矩阵与上下文配额', 'Member Capability Matrix & Context Quotas'),
    memberCardsHtml,
  )

  // 3. Cross-Role Stage Reviews & Judge/Player Handoffs
  const reviewRows = reviews.slice(0, 12).map(rv => {
    const findings = Array.isArray(rv.findings) ? rv.findings : []
    const verdictMap = {
      approved: [t('已放行', 'Approved'), 'is-ok'],
      changes_requested: [t('要求修订', 'Changes Requested'), 'is-warn'],
      blocked: [t('拦截退回', 'Blocked'), 'is-warn'],
    }
    const [vLabel, vTone] = verdictMap[rv.verdict] ?? [rv.verdict || t('评审', 'Review'), '']
    const findingChips = findings.slice(0, 4).map(f => {
      const sev = f?.severity || 'medium'
      return `<div class="dsh-review-finding">
        <span class="hero-meta-chip ${sev === 'high' || sev === 'critical' ? 'is-warn' : ''}">${e(String(sev).toUpperCase())}</span>
        <span>${e(f?.message || f?.title || JSON.stringify(f))}</span>
      </div>`
    }).join('')
    return `<article class="item dsh-review-card">
      <div class="heading">
        <h3><span>${e(rv.stage_id || rv.target_kind || t('跨角色评审', 'Cross-Role Review'))}</span> · <span>${e(rv.reviewer_role || t('评审专家', 'Reviewer'))}</span></h3>
        <div class="row"><span class="hero-meta-chip ${vTone}">${e(vLabel)}</span><small class="ds-num">${e(rv.target_kind || '')} · ${e(String(rv.target_id || '').slice(0, 12))}</small></div>
      </div>
      <p class="message">${e(rv.summary || '')}</p>
      ${findingChips}
    </article>`
  }).join('')

  const reviewSection = block(
    t('跨角色评审与制衡拦截记录', 'Cross-Role Stage Reviews & Gate Catches'),
    reviewRows || empty(t('当 QA / 产品 / 架构专家执行跨角色评审或拦截回归风险时，此处将记录每条裁决与证据。', 'Verdicts and evidence appear here when QA, PM, or Architects run cross-role reviews or catch regressions.')),
  )

  // 4. Project Workspace, Git Repositories & Advanced Overrides (auto-expanded when navigating via ⚙ Settings)
  const settingsSection = `<details class="section dsh-project-infra-fold"${expandSettings ? ' open' : ''}>
    <summary><span>${t('项目根目录、Git 仓库与底层执行器配置', 'Project Root, Git Repos & Executor Settings')}</span><small>${t(`${board.repos.length} 个仓库 · ${board.commands.length} 条命令`, `${board.repos.length} repos · ${board.commands.length} cmds`)}</small></summary>
    <div class="dsh-project-infra-body">
      ${block(t('项目设置', 'Project Workspace'), p(board.project.rootDirectory ?? t('待配置根目录', 'Root directory unset')) +
        small((board.project.sourceDirectories ?? []).join(' · ') || t('尚未添加资料目录', 'No reference directories linked')),
        (board.project.rootDirectory ? `<button class="secondary" data-quick-action="openPath" data-id="${e(board.project.rootDirectory)}">${t('打开本地目录 ↗', 'Open Folder ↗')}</button>` : '') + button(t('编辑项目', 'Edit Project'), 'project', selected))}
      ${block(t('工程', 'Repositories'), board.repos.map(x => item(x.repoId, p(x.directory) + small(`${x.baselineBranch} · ${formatCommit(x.baselineCommit)}`),
        `<button class="secondary" data-quick-action="openPath" data-id="${e(x.directory)}">${t('打开文件夹 ↗', 'Reveal ↗')}</button>` + button(t('编辑', 'Edit'), 'repo', x.repoId) + button(t('盘点工程', 'Inspect Repo'), 'ask', x.repoId, 'engineering'))).join('') || empty(t('绑定项目需要的本地 Git 仓库。', 'Link local Git repositories required by this project.')), button(t('绑定工程', 'Link Repo'), 'repo'))}
      ${block(t('登记命令', 'Commands'), board.commands.map(x => item(`${x.repo_id} / ${x.id} · v${x.version}`, p(x.executable + ' ' + JSON.parse(x.args).join(' ')), button(t('新版本', 'New Version'), 'command', x.id, x.repo_id))).join('') || empty(t('登记准备或验收所需命令。', 'Register commands used for checks and verification.')), button(t('登记命令', 'Commands'), 'command'))}
      ${block(t('项目执行器', 'Project Executors'), board.executors.filter(x => !board.companyBindings.some(b => b.local_executor === x.id)).map(x => item(x.id, p(x.kind + ' · ' + x.version), button(t('配置与探测', 'Configure'), 'executor', x.id))).join('') || empty(t('此项目尚未登记专用执行器。', 'No project-specific executors configured.')), button(t('添加执行器', 'Add Executor'), 'executor'))}
      ${block(t('项目岗位', 'Project Roles'), board.roles.filter(x => !board.companyBindings.some(b => b.local_role === x.id)).map(x => item(x.title + ' · v' + x.version, p(x.instructions), button(t('新版本', 'New Version'), 'role', x.id))).join('') || empty(t('此项目尚未设置专用岗位。', 'No project-specific roles configured.')), button(t('新建角色预设', 'New Role Preset'), 'role') + button(t('添加项目成员', 'Add Project Member'), 'member'))}
    </div>
  </details>`

  const activeOfficeMember = roster.find(r => r.member.id === selectedOfficeMemberId) ?? null
  const latestTrace = liveTraceEvents.length ? liveTraceEvents[liveTraceEvents.length - 1] : null
  const activeCount = roster.filter(r => r.isActive).length

  const inspectorHtml = activeOfficeMember
    ? (() => {
        const r = activeOfficeMember
        const { member: m, emp, stats } = r
        const highCount = Number(stats.highFindingsCount ?? 0)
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
            <span class="hero-meta-chip ${r.isActive ? 'is-blue' : 'is-ok'}">${e(r.isActive ? (r.activeLabel || t('工作中', 'Active')) : t('空闲待命', 'Standby'))}</span>
          </div>
          <p class="dsh-office-insp-spec">${e(emp?.specialty || r.localRole?.instructions?.slice(0, 95) || t('专职团队协同成员', 'Dedicated Agent Member'))}</p>
          <div class="dsh-member-caps">
            <code class="dsh-reply-chip">${e(r.profileMeta.code)}</code>
            <span class="hero-meta-chip ds-num"><span>${t('记忆', 'Memories')}</span> <b>${r.memoriesCount}</b></span>
            <span class="hero-meta-chip ds-num"><span>${t('私有 SOP', 'Private SOPs')}</span> <b>${r.knowledgeCount}</b></span>
            ${highCount > 0 ? `<span class="hero-meta-chip is-warn ds-num"><span>${t('高危拦截', 'High Catches')}</span> <b>${highCount}</b></span>` : ''}
          </div>
          <div class="dsh-office-insp-actions">
            ${emp ? `<button type="button" class="secondary" data-person="${e(emp.id)}" data-member-tab="profile">${t('成长履历', 'Dossier')}</button>` : ''}
            <button type="button" class="secondary" data-form="enqueueRoleTaskForm" data-id="${e(m.id)}">${t('派任务池', 'Enqueue Task')}</button>
            ${button(t('工程授权', 'Repo Access'), 'member', m.id)}
          </div>
        </div>`
      })()
    : `<div class="dsh-office-inspector">
        <div class="dsh-office-insp-head">
          <strong>${t('实时办公大厅 · 接力协同', 'Live Studio Floor · Relay')}</strong>
          <span class="hero-meta-chip ${activeCount > 0 ? 'is-blue' : 'is-ok'} ds-num">${activeCount > 0 ? t(`${activeCount} 位执行中`, `${activeCount} Active`) : t('全员在线就绪', 'All Online')}</span>
        </div>
        ${latestTrace ? `<div class="dsh-office-trace-line ds-num"><code>${e(latestTrace.kind || 'event')}</code> <span>${e(latestTrace.body || '')}</span></div>` : ''}
        <div class="dsh-office-quick-prompts">
          <button type="button" class="secondary" data-dm-prompt="${t('@Maya 审一下当前 V1 范围与遗漏', '@Maya Review V1 scope & gaps')}">${t('@Maya 审一下当前 V1 范围与遗漏', '@Maya Review V1 scope & gaps')}</button>
          <button type="button" class="secondary" data-dm-prompt="${t('@Ethan 汇报当前切片与风险边界', '@Ethan Report current slice & risks')}">${t('@Ethan 汇报当前切片与风险边界', '@Ethan Report current slice & risks')}</button>
          <button type="button" class="secondary" data-dm-prompt="${t('@Claire 对最新交付跑独立 QA 核验', '@Claire Run QA verification check')}">${t('@Claire 对最新交付跑独立 QA 核验', '@Claire Run QA verification check')}</button>
        </div>
      </div>`

  const officeChatBody = typeof renderOfficeChatHtml === 'function'
    ? renderOfficeChatHtml({ board, office, status, analysisKinds, defaultMemberId: selectedOfficeMemberId, limit: 14 })
    : ''

  const officeShellHtml = `<div class="dsh-office-shell">
    <div class="dsh-office-stage">
      <div class="dsh-office-hud">
        <div class="dsh-office-hud-left">
          <span class="hero-meta-chip">${dsIcon('compass', 12)}<span>${t('3D 等轴测实时工位', 'Isometric Live Floor')}</span></span>
          ${pendingToolApprovals.length ? `<button type="button" class="dsh-office-warn-btn" data-page="approvals">${t(`⚠ Ask 审批 (${pendingToolApprovals.length})`, `⚠ Ask Approval (${pendingToolApprovals.length})`)}</button>` : ''}
        </div>
        <div class="dsh-office-cam-bar">
          <button type="button" class="ghost" data-office-cam="rotate" title="${t('旋转 90°', 'Orbit 90°')}">${dsIcon('refresh', 12)}<span>${t('旋转视角', 'Orbit 90°')}</span></button>
          <button type="button" class="ghost" data-office-cam="zoomOut" aria-label="${t('缩小', 'Zoom Out')}">−</button>
          <button type="button" class="ghost" data-office-cam="zoomIn" aria-label="${t('放大', 'Zoom In')}">+</button>
          <button type="button" class="ghost" data-office-cam="reset">${t('重置视角', 'Reset View')}</button>
        </div>
      </div>
      <canvas id="bench-office-3d-canvas" class="dsh-office-canvas" aria-label="${t('Bench Studio 3D 协同办公室', 'Bench Studio 3D Collaborative Office')}"></canvas>
      <div class="dsh-office-legend">
        <button type="button" class="dsh-legend-pill${!selectedOfficeMemberId ? ' is-selected' : ''}" data-office-select="">${t('全景群聊', 'All Agents')}</button>
        ${roster.map(r => `<button type="button" class="dsh-legend-pill${selectedOfficeMemberId === r.member.id ? ' is-selected' : ''}" data-office-select="${e(r.member.id)}">
          <span class="sm-avatar av-${e(r.companyRoleId || 'project')}">${e(Array.from(r.member.name || '?')[0].toUpperCase())}</span>
          <span>${e(r.member.name)}</span>
          ${r.isActive ? '<span class="presence-dot" aria-hidden="true"></span>' : ''}
        </button>`).join('')}
      </div>
    </div>
    <aside class="dsh-office-drawer" aria-label="${t('工位详情与实时协同聊天', 'Workstation Inspector & Live Chat')}">
      ${inspectorHtml}
      <div class="dsh-office-chat">
        <div class="dsh-office-chat-head">
          <strong>${t('实时协作对话', 'Live Office Chat')}</strong>
          <button type="button" class="ghost" data-page="chat"><span>${t('打开完整对话', 'Full Chat')}</span> ›</button>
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
