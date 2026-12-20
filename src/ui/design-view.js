// ============================================================================
// Design Studio Flow Workbench (Step 1 Clarify & Scope -> Step 2 PRD & Proto -> Step 3 Architecture)
// Strict CSP safe (zero inline styles/handlers) · Bilingual EN/ZH via t()
// ============================================================================

import { t } from './i18n.js'
import { dsIcon } from './ui-kit.js'
import { renderPrdDiagramBoard } from './diagrams.js'

export function renderDesignFlowView({
  board,
  selected,
  activePlanProject,
  activePlanStage,
  activeStep1Sub,
  activeStep3Sub,
  archViewMode,
  archPathFilter,
  archSelectedNodeId,
  archFaultNodeId,
  archShowLatency,
  archShowDiff,
  e,
  empty,
  tag,
  small,
  p,
  button,
  item,
  renderLifecycleRail,
}) {
  let nextPlanProject = activePlanProject
  let nextPlanStage = activePlanStage
  let nextStep1Sub = activeStep1Sub
  let nextStep3Sub = activeStep3Sub
  let nextArchSelectedNodeId = archSelectedNodeId
  let nextArchFaultNodeId = archFaultNodeId

  if (nextPlanProject !== selected) {
    nextPlanProject = selected
    nextPlanStage = null
  }

  const projSources = board.sources ?? []
  const modelSources = projSources.filter(s => s.status === 'model')
  const researchList = board.researchSessions ?? []
  const researchRunning = researchList.some(r => r.state === 'queued' || r.state === 'running')
  const researchDone = researchList.find(r => r.state === 'done')
  const researchArt = (board.artifacts ?? []).find(a => a.stage_id === '00-research')

  const clList = board.clarificationSessions ?? []
  const clRunning = clList.some(c => c.state === 'queued' || c.state === 'running')
  const clAwaiting = clList.find(c => c.state === 'awaiting_user')
  const clConfirmed = clList.find(c => c.state === 'confirmed')

  const prdArt = (board.artifacts ?? []).find(a => a.stage_id === '01-prd')
  const uiSpecArt = (board.artifacts ?? []).find(a => a.stage_id === '01-interaction-spec')
  const protoArt = (board.artifacts ?? []).find(a => a.stage_id === '01-prototype')
  const archMapArt = (board.artifacts ?? []).find(a => a.stage_id === '02-architecture')
  const uiRunning = (board.analyses ?? []).some(a => a.kind === 'ui_design' && (a.state === 'queued' || a.state === 'running'))
  const prdUpdatedAt = prdArt?.updated_at || ''
  const hasPrd = Boolean(prdArt) || board.proposals.length > 0
  const latestProp = board.proposals[0] ?? null
  const pendingProp = board.proposals.find(pr => pr.status === 'pending') ?? null
  let latestSpec = null
  if (latestProp?.content) {
    try {
      latestSpec = typeof latestProp.content === 'string' ? JSON.parse(latestProp.content) : latestProp.content
    } catch {
      latestSpec = null
    }
  }

  const archSessions = (board.redTeamSessions ?? []).filter(r => r.target_kind !== 'prd')
  const archRunning = archSessions.some(r => r.state === 'queued' || r.state === 'running')
  const adrArt = (board.artifacts ?? []).find(a => a.stage_id === '02-adr' || a.stage_id === '02-design')
  const archDone = archSessions.find(r => r.state === 'done')
  const hasAdr = Boolean(adrArt || archDone)
  const adrUpdatedAt = adrArt?.updated_at || archDone?.updated_at || ''
  const archOutdated = Boolean(hasAdr && prdUpdatedAt && adrUpdatedAt && adrUpdatedAt < prdUpdatedAt)
  const approvedProp = board.proposals.find(pr => pr.status === 'approved') ?? null
  const archStale = hasAdr && (!approvedProp || archOutdated)

  const activePlanRun = (board.analyses ?? []).find(a => a.kind === 'plan' && (a.state === 'queued' || a.state === 'running'))
  const planRunning = Boolean(activePlanRun)
  const latestDonePlan = !hasPrd ? (board.analyses ?? []).find(a => a.kind === 'plan' && a.state === 'done') : null

  const stepBadge = st => (
    st === 'done' ? t('已完成', 'Done')
      : st === 'active' ? t('进行中', 'Active')
      : st === 'stale' ? t('待重跑', 'Stale')
      : st === 'locked' ? t('待解锁', 'Locked')
      : t('待启动', 'Pending')
  )

  if (nextPlanStage === null) {
    if (clAwaiting || clRunning || researchRunning) nextPlanStage = 1
    else if (planRunning || uiRunning || pendingProp || hasPrd) nextPlanStage = 2
    else nextPlanStage = 1
  }
  if (nextPlanStage === 0) {
    nextPlanStage = 1
    nextStep1Sub = 'sources'
  }
  if (nextPlanStage > 3) nextPlanStage = 3

  const s1Done = Boolean(clConfirmed || hasPrd)
  const s1StepState = (clRunning || clAwaiting || researchRunning) ? 'active' : (s1Done ? 'done' : 'active')
  const s2StepState = (planRunning || uiRunning) ? 'active' : (hasPrd && protoArt ? 'done' : (hasPrd ? 'active' : 'pending'))
  const s3StepState = archRunning ? 'active' : (hasAdr && archMapArt && !archStale ? 'done' : (hasAdr ? 'active' : (!hasPrd ? 'locked' : 'pending')))

  const s1Sub = clRunning
    ? t('正在生成澄清单…', 'Generating questions…')
    : clAwaiting
      ? t(`${(clAwaiting.questions ?? []).length} 项待拍板`, `${(clAwaiting.questions ?? []).length} awaiting decision`)
      : t(
          `${(clConfirmed?.confirmed_facts ?? []).length} 项事实 · ${(board.capabilities ?? []).filter(c => c.tier === 'v1_must').length} 项 V1 能力`,
          `${(clConfirmed?.confirmed_facts ?? []).length} facts · ${(board.capabilities ?? []).filter(c => c.tier === 'v1_must').length} V1 items`,
        )
  const s2Sub = planRunning
    ? t('Maya 编制 PRD 中…', 'Maya drafting PRD…')
    : uiRunning
      ? t('Sora 构建原型中…', 'Sora building prototype…')
      : hasPrd
        ? t(
            `PRD ${board.prdQuality?.totalScore ?? '--'}分 · 流程图 & 原型${protoArt ? '已就绪' : '待补'}`,
            `PRD ${board.prdQuality?.totalScore ?? '--'}/100 · Flow & Proto ${protoArt ? 'ready' : 'pending'}`,
          )
        : t('待生成 PRD / 流程图 / 原型', 'Awaiting PRD, flow & prototype')
  const s3Sub = archRunning
    ? t('Ethan 生成架构中…', 'Ethan designing architecture…')
    : (hasAdr && archMapArt)
      ? t(
          `架构体检 ${board.architectureQuality?.totalScore ?? '--'}/100 · 四视图蓝图已就绪`,
          `Arch Score ${board.architectureQuality?.totalScore ?? '--'}/100 · 4-View Blueprint Ready`,
        )
      : hasAdr
        ? t('SDD 文档已落盘', 'SDD saved on disk')
        : t('待生成架构文档与蓝图', 'Awaiting SDD & blueprint')

  const stepperHtml = `<div class="core-stepper is-3col" role="tablist" aria-label="${t('产品与架构设计 3 步工作台', '3-Step Product & Architecture Workbench')}">
    ${[
      [1, t('需求与功能澄清', 'Requirements & Scope'), s1Sub, s1StepState],
      [2, t('产品定盘（PRD · 流程图 · 原型）', 'PRD · Flow Diagrams · Prototype'), s2Sub, s2StepState],
      [3, t('架构设计（文档 · 四视图蓝图）', 'Architecture SDD · 4-View Blueprint'), s3Sub, s3StepState],
    ].map(([idx, title, sub, st]) => `<button type="button" class="core-step is-${st}${nextPlanStage === idx ? ' is-selected' : ''}" data-plan-stage="${idx}" role="tab" aria-selected="${nextPlanStage === idx ? 'true' : 'false'}">
      <span class="core-step-num">${idx}</span>
      <div><b>${title}</b><small>${sub}</small></div>
      <span class="core-step-pill">${stepBadge(st)}</span>
    </button>`).join('')}
  </div>`

  // Context & Market Research pane (Step 1 Subtab 3)
  const hasCat = (...kws) => modelSources.some(s =>
    kws.some(kw => (s.origin || '').toLowerCase().includes(`/${kw}/`) || (s.label + ' ' + (s.excerpt || '')).toLowerCase().includes(kw)),
  )
  const contextSlots = [
    {
      key: 'business',
      ready: hasCat('business', 'pricing', 'goal', '定价', '目标') || Boolean(researchDone),
      title: t('业务背景与定价', 'Business Context & Pricing'),
      hint: t('目标客群、收费方式、成功指标', 'Target buyers, pricing model & North Star metrics'),
    },
    {
      key: 'competitor',
      ready: hasCat('competitor', 'research') || Boolean(researchDone),
      title: t('行业与竞品拆解', 'Market & Competitor Teardown'),
      hint: t('标杆对标、差异化切入点（支持 AI 一键调研）', 'Benchmarks & differentiation wedges (AI research supported)'),
    },
    {
      key: 'legacy',
      ready: hasCat('legacy', 'erp', 'crm', 'sso', 'api', '接口') ,
      title: t('存量系统与接口', 'Legacy Systems & APIs'),
      hint: t('CRM/ERP/SSO/工单等需对接的存量边界', 'CRM/ERP/SSO/ticketing integration boundaries'),
    },
    {
      key: 'compliance',
      ready: hasCat('compliance', 'budget', 'security', '合规', '红线', '预算'),
      title: t('合规与成本红线', 'Compliance & Cost Guardrails'),
      hint: t('数据不出域、隐私脱敏、单次调用预算上限', 'Data residency, PII redaction & per-request budget caps'),
    },
  ]

  const stage0Html = `<section class="plan-stage-card">
    <div class="plan-stage-head">
      <div>
        <h2>${t('背景资料与 AI 行业调研', 'Context Sources & AI Market Research')}</h2>
        <p>${t('补齐业务输入与竞品基准，已收录资料会自动喂给 Gate 0 澄清与 Maya PRD 编制。', 'Add business inputs and competitor benchmarks. Authorized sources automatically feed Gate 0 & Maya’s PRD.')}</p>
      </div>
      <div class="row">
        ${researchArt ? button(t('阅读完整调研报告', 'Read Research Report'), 'viewArtifact', '00-research', researchArt.issue_id) : ''}
        <button type="button" class="secondary" data-plan-stage="1" data-step1-sub="clarify">${t('返回核心拍板', 'Back to Clarify')}</button>
      </div>
    </div>

    <div class="plan-slots">
      ${contextSlots.map(sl => `<div class="plan-slot${sl.ready ? ' is-ready' : ''}">
        <b>${sl.ready ? '✓' : '○'} ${sl.title}</b>
        <small>${sl.ready ? t('已有资料覆盖', 'Source coverage ready') : sl.hint}</small>
      </div>`).join('')}
    </div>

    <form class="brief-form" data-submit="runProductResearch">
      <strong>${t('AI 行业与竞品自动调研（产出 docs/00-research.md 并收录为项目资料）', 'Automated Market & Competitor Research (generates docs/00-research.md)')}</strong>
      <div class="research-bar">
        <input type="text" name="focus" placeholder="${t('可选：指定调研侧重点，如「重点拆解竞品定价、冷启动与高危异常处理」…', 'Optional research focus, e.g. competitor pricing tiers, cold-start onboarding, exception workflows…')}">
        <button type="submit" class="sm-primary"${researchRunning ? ' disabled' : ''}>${researchRunning ? t('正在检索并撰写简报…', 'Researching…') : (researchDone ? t('重新发起行业调研', '↻ Re-run Research') : t('一键发起行业调研', 'Run AI Research'))}</button>
      </div>
      <p class="form-error" aria-live="polite"></p>
    </form>

    ${researchDone ? `<div class="plan-mini-box">
      <h4><span>${t('最新调研核心洞察（已收录进资料库）', 'Latest Research Insights (Saved to Sources)')}</span><small>${e(researchDone.updated_at || '')}</small></h4>
      <p class="message">${e(researchDone.summary || '')}</p>
      ${(researchDone.competitors ?? []).length ? `<div class="plan-comp-grid">
        ${researchDone.competitors.map(c => `<div class="plan-comp-card">
          <strong>${e(c.name)}</strong>
          ${c.pricingModel ? `<small><b>${t('定价/定位：', 'Pricing / Fit: ')}</b>${e(c.pricingModel)}${c.positioning ? ' · ' + e(c.positioning) : ''}</small>` : ''}
          ${c.strengths ? `<small><b>${t('优势：', 'Strengths: ')}</b>${e(c.strengths)}</small>` : ''}
          ${c.opportunity ? `<small><b>${t('我方机会：', 'Wedge: ')}</b>${e(c.opportunity)}</small>` : ''}
        </div>`).join('')}
      </div>` : ''}
      ${(researchDone.gaps ?? []).length ? `<small><b>${t('建议您补充的私有资料：', 'Suggested Private Sources: ')}</b>${e(researchDone.gaps.join('; '))}</small>` : ''}
    </div>` : ''}

    <form class="brief-form" data-submit="addBriefSource">
      <strong>${t('手动补充业务资料 / 客户样本 / 存量接口说明（提交后立即授权给 AI 团队）', 'Add Business Brief, Customer Samples, or Legacy API Specs (Auto-Authorized for Agents)')}</strong>
      <div class="brief-form-row">
        <select name="category">
          <option value="business">${t('业务背景与商业定价', 'Business & Pricing')}</option>
          <option value="competitor">${t('竞品参考与截图笔记', 'Competitor Notes')}</option>
          <option value="legacy">${t('存量系统与接口文档', 'Legacy APIs & Schemas')}</option>
          <option value="compliance">${t('合规与成本红线', 'Compliance & Cost Caps')}</option>
          <option value="sample">${t('真实业务/客诉样本', 'Customer / Ticket Samples')}</option>
        </select>
        <input type="text" name="label" required placeholder="${t('资料标题（例如：现有企微/订单系统接口说明）', 'Source title (e.g. Existing CRM / Order API contract)')}">
      </div>
      <textarea name="body" required placeholder="${t('直接粘贴业务背景、定价口径、真实工单样本、存量 API 字段或老板红线要求…', 'Paste business context, pricing rules, sample tickets, legacy API payloads, or hard constraints…')}"></textarea>
      <div class="row">
        <button type="submit" class="sm-primary">${t('＋ 收录并授权给 AI 团队', '+ Save & Authorize for AI Team')}</button>
        <small>${t(`已收录 ${projSources.length} 份资料（其中 ${modelSources.length} 份已授权 AI 读取）`, `${projSources.length} saved (${modelSources.length} model-authorized)`)}</small>
      </div>
      <p class="form-error" aria-live="polite"></p>
    </form>

    ${projSources.length ? `<div class="list">${projSources.map(s => item(
      `${s.label}`,
      `${tag(s.status)} ${small(`${s.origin} · ${Number(s.body_len ?? 0)} ${t('字符', 'chars')}`)}${s.excerpt ? p(s.excerpt + (Number(s.body_len ?? 0) > 320 ? '…' : '')) : ''}`,
      `<button type="button" class="secondary" data-quick-action="viewSource" data-id="${e(s.id)}">${t('查看全文', 'View Full')}</button>` +
      `<button type="button" class="secondary" data-quick-action="deleteSource" data-id="${e(s.id)}">${t('移除', 'Remove')}</button>`,
    )).join('')}</div>` : empty(t('当前项目还没有任何背景资料。建议先点上方「一键发起 AI 行业与竞品调研」，或粘贴一段您的真实业务背景。', 'No sources yet. Run AI Market Research above or paste your business context to ground Gate 0 & PRD.'))}
  </section>`

  // Stage 1: Gate 0 Multi-Dimensional Clarification Interview
  const renderGate0Question = q => {
    const picked = q.recommended || q.options?.[0]?.value || ''
    const isDesignQ = ['ux_paradigm', 'ux_density', 'ux_trust'].includes(q.kind)
    const isScaleQ = q.kind === 'scale' || q.kind === 'deploy'
    const badgeCls = isDesignQ ? ' is-design' : (isScaleQ ? ' is-scale' : '')
    const badgeLabel = isDesignQ
      ? t('产品设计取舍', 'UX Tradeoff')
      : (q.kind === 'scale' ? t('联动规模定标', 'Scale Tier') : q.kind === 'deploy' ? t('联动部署形态', 'Deploy Mode') : q.dimension || t('关键分叉', 'Decision'))
    return `<fieldset class="prd-q-box${isDesignQ ? ' is-design-q' : ''}">
      <legend>${e(q.dimension || q.id)} · ${e(q.question)} <span class="prd-q-badge${badgeCls}">${e(badgeLabel)}</span></legend>
      ${q.rationale ? `<small class="gate0-why">${t('为何要澄清：', 'Why it matters: ')}${e(q.rationale)}</small>` : ''}
      <div class="prd-opt-list">
        ${(q.options ?? []).map(opt => {
          const isChecked = opt.value === picked
          const isRec = opt.value === q.recommended
          return `<label class="prd-opt${isChecked ? ' is-selected' : ''}">
            <input type="radio" name="cl:${e(q.id)}" value="${e(opt.value)}"${isChecked ? ' checked' : ''}>
            <span><b>${e(opt.label)}${isRec ? ` <em class="prd-rec">${t('推荐', 'Recommended')}</em>` : ''}</b>${opt.impact ? `<small>${e(opt.impact)}</small>` : ''}</span>
          </label>`
        }).join('')}
      </div>
      <input type="text" class="gate0-custom-input" name="clcustom:${e(q.id)}" placeholder="${t('如有特殊口径，可在此自定义覆盖（选填）', 'Optional custom override rule…')}">
    </fieldset>`
  }

  const clQs = clAwaiting?.questions ?? []
  const clDesignQs = clQs.filter(q => ['ux_paradigm', 'ux_density', 'ux_trust'].includes(q.kind))
  const clBizArchQs = clQs.filter(q => !['ux_paradigm', 'ux_density', 'ux_trust'].includes(q.kind))
  const gate0FormHtml = clAwaiting
    ? `<section class="gate0-panel">
        <form data-submit="submitClarification" data-clarify-id="${e(clAwaiting.id)}">
          <div class="gate0-head">
            <div><strong>${t(`Gate 0 · 前置多维需求澄清单（${clQs.length} 项高杠杆取舍）`, `Gate 0 · High-Leverage Clarification (${clQs.length} Decisions)`)}</strong><p>${e(clAwaiting.analysis_summary || '')}</p></div>
            <div class="row">
              <button type="button" class="secondary" data-quick-action="submitClarifyRecommended" data-id="${e(clAwaiting.id)}">${t('按推荐直出 PRD', 'Accept Defaults & Draft PRD')}</button>
              <button type="submit" class="sm-primary">${t('确认澄清并生成 PRD', 'Lock Decisions & Draft PRD')}</button>
            </div>
          </div>
          ${clDesignQs.length ? `<div class="gate0-group-head is-design">${t(`产品设计与体验取舍（${clDesignQs.length} 项）`, `UX & Interaction Tradeoffs (${clDesignQs.length})`)}</div>
          <div class="prd-choices-grid">${clDesignQs.map(renderGate0Question).join('')}</div>` : ''}
          ${clBizArchQs.length ? `<div class="gate0-group-head">${t(`商业、范围与架构定标（${clBizArchQs.length} 项）`, `Business, Scope & Scale Decisions (${clBizArchQs.length})`)}</div>
          <div class="prd-choices-grid">${clBizArchQs.map(renderGate0Question).join('')}</div>` : ''}
          <div class="gate0-footer">
            <input type="text" class="gate0-notes-input" name="customNotes" placeholder="${t('补充其他产品体验偏好、业务背景、合规红线或存量系统接口（选填）…', 'Optional extra UX preferences, domain context, compliance rules, or legacy APIs…')}">
            <button type="submit" class="sm-primary">${t('确认澄清并生成 PRD', 'Lock Decisions & Draft PRD')}</button>
          </div>
          <p class="form-error" aria-live="polite"></p>
        </form>
      </section>`
    : ''

  const caps = board.capabilities ?? []
  const capRuns = board.capabilityDiscoveryRuns ?? []
  const capRunning = capRuns.some(r => r.state === 'queued' || r.state === 'running')
  const capV1Count = caps.filter(c => c.tier === 'v1_must').length
  const capL2Count = caps.filter(c => c.risk_level === 'L2' || c.dimension === 'action_modal').length
  const portalMeta = [
    { key: 'frontend', label: t('端用户前台 (/chat)', 'End-User Frontend (/chat)') },
    { key: 'workbench', label: t('业务协同工作台 (/workbench)', 'Operator Workbench (/workbench)') },
    { key: 'admin', label: t('运营治理后台 (/admin)', 'Admin & Governance (/admin)') },
    { key: 'platform', label: t('平台底座与安全', 'Platform & Security') },
  ]
  const dimLabel = {
    core: t('主链路', 'Core Flow'),
    input: t('多模态输入', 'Multimodal Input'),
    action_modal: t('事务/弹窗', 'Action Modal'),
    feedback_lifecycle: t('反馈/生命周期', 'Feedback & Lifecycle'),
    edge_governance: t('异常/治理', 'Edge & Governance'),
  }

  const capMatrixHtml = `<div class="cap-board">
    <div class="cap-board-head">
      <div>
        <h4>${t('五维领域功能全景勾选板（P12 防漏骨架 · P13 事务弹窗协议）', '5D Domain Capability Scope Matrix (P12 Anti-Omission · P13 Action Modals)')}</h4>
        <p>${t('写 PRD 前先把前台、工作台、运营后台与支付/退款等功能弹窗一次摊开，勾选为「V1 必做」的能力将成为 Maya PRD 与 Sora 原型的强制硬契约。', 'Surface frontend, workbench, admin & confirmation modal surfaces before writing the PRD. Items marked V1 Must become hard contracts for Maya & Sora.')}</p>
      </div>
      <div class="row">
        ${tag(t(`总计 ${caps.length} 项`, `${caps.length} Total`))}
        ${tag(t(`V1 必做 ${capV1Count}`, `${capV1Count} V1 Must`))}
        ${tag(t(`事务/高危 ${capL2Count}`, `${capL2Count} L2/Modals`))}
        <button type="button" class="sm-primary" data-quick-action="discoverCapabilities" data-id="${e(selected)}"${capRunning ? ' disabled' : ''}>${capRunning ? t('正在 5 维发现中…', 'Discovering 5D Scope…') : (caps.length ? t('↻ 补充 5 维发现', '↻ Expand 5D Scope') : t('一键 5 维发现全量功能', 'Discover 5D Capabilities'))}</button>
      </div>
    </div>

    <form class="cap-deep-bar" data-submit="discoverCapabilities">
      <input type="text" name="focus" placeholder="${t('专项对抗深挖：输入容易遗漏的模块（如「确认支付/退款/核身等交易弹窗」「质检与离线留言」）…', 'Targeted deep-dive: enter easily missed surfaces (e.g. refund confirmation modals, offline handoff, QA sampling)…')}">
      <button type="submit" class="secondary"${capRunning ? ' disabled' : ''}>${capRunning ? t('深挖中…', 'Analyzing…') : t('专项深挖遗漏项', 'Deep-Dive Gaps')}</button>
    </form>
    <div class="cap-quick-chips">
      <span class="cap-chip-label">${t('专项深挖：', 'Quick Focus: ')}</span>
      <button type="button" class="cap-chip-btn" data-quick-action="deepDiveCap" data-extra="${t('对话内确认支付、申请退款、改地址、开发票与身份核验等功能弹窗（遵循 P13 L1/L2 协议）', 'In-chat confirmation modals for payments, refunds, address changes, invoicing & verification (P13 L1/L2)')}"${capRunning ? ' disabled' : ''}>${t('交易与确认支付弹窗', 'Payment & Action Modals')}</button>
      <button type="button" class="cap-chip-btn" data-quick-action="deepDiveCap" data-extra="${t('语音输入异常态、图片附件、CSAT满意度评价、超时结束与非工作时间留言工单', 'Voice input error states, image attachments, CSAT ratings, idle timeout & after-hours ticket creation')}"${capRunning ? ' disabled' : ''}>${t('多模态与生命周期闭环', 'Multimodal & Lifecycle')}</button>
      <button type="button" class="cap-chip-btn" data-quick-action="deepDiveCap" data-extra="${t('坐席质检抽检、知识库灰度回滚、评测红线门禁、多租户计费与合规审计日志', 'Agent QA sampling, knowledge base canary rollback, eval regression gates, billing & compliance audit logs')}"${capRunning ? ' disabled' : ''}>${t('坐席质检与运营治理', 'QA Sampling & Governance')}</button>
    </div>

    ${caps.length ? `<div class="cap-portal-groups">
      ${portalMeta.map(pm => {
        const rows = caps.filter(c => c.portal === pm.key)
        if (!rows.length) return ''
        return `<div class="cap-portal-group">
          <div class="cap-portal-title"><span>${pm.label}</span><small>${rows.filter(r => r.tier === 'v1_must').length} / ${rows.length} ${t('项纳入 V1', 'in V1')}</small></div>
          <div class="cap-list">
            ${rows.map(c => `<div class="cap-row is-tier-${e(c.tier)}">
              <div class="cap-row-main">
                <div class="cap-row-top">
                  <span class="cap-code">${e(c.code)}</span>
                  <span class="cap-dim is-dim-${e(c.dimension)}">${e(dimLabel[c.dimension] || c.dimension)}</span>
                  ${c.risk_level !== 'L0' ? `<span class="cap-risk is-risk-${e(c.risk_level)}">${e(c.risk_level)} ${c.ui_mode === 'modal' ? t('确认弹窗', 'Modal') : c.ui_mode === 'drawer' ? t('抽屉', 'Drawer') : t('交互卡', 'Card')}</span>` : ''}
                  <strong>${e(c.title)}</strong>
                </div>
                ${c.description ? `<p class="cap-desc">${e(c.description)}</p>` : ''}
              </div>
              <div class="cap-tier-group" role="group" aria-label="${t('选择分层', 'Select scope tier')}">
                <button type="button" class="cap-tier-btn${c.tier === 'v1_must' ? ' is-v1' : ''}" data-cap-id="${e(c.id)}" data-cap-tier="v1_must">${t('V1 必做', 'V1 Must')}</button>
                <button type="button" class="cap-tier-btn${c.tier === 'v2' ? ' is-v2' : ''}" data-cap-id="${e(c.id)}" data-cap-tier="v2">V2</button>
                <button type="button" class="cap-tier-btn${c.tier === 'cut' ? ' is-cut' : ''}" data-cap-id="${e(c.id)}" data-cap-tier="cut">${t('不做', 'Cut')}</button>
              </div>
            </div>`).join('')}
          </div>
        </div>`
      }).join('')}
    </div>` : empty(t('尚未生成 5 维领域功能全景清单。点击右上角「一键 5 维发现全量功能」，AI 会结合 Bench Vault P12/P13 一次性拆出 30+ 项前台、工作台、运营后台与事务弹窗能力。', 'No 5D capability inventory yet. Click Discover 5D Capabilities to generate frontend, workbench, admin & action-modal specs.'))}

    <details class="cap-add-fold">
      <summary>${t('＋ 手动补充自定义能力或功能弹窗', '+ Add Custom Capability or Action Modal')}</summary>
      <form class="cap-add-form" data-submit="addCustomCapability">
        <input type="text" name="title" placeholder="${t('能力名称（如：订单改收货地址确认弹窗）', 'Capability name (e.g. Shipping address change confirmation modal)')}" required>
        <select name="portal">
          <option value="frontend">${t('端用户前台 (/chat)', 'End-User Frontend (/chat)')}</option>
          <option value="workbench">${t('坐席工作台 (/workbench)', 'Operator Workbench (/workbench)')}</option>
          <option value="admin">${t('运营治理后台 (/admin)', 'Admin Governance (/admin)')}</option>
          <option value="platform">${t('平台底座', 'Platform Core')}</option>
        </select>
        <select name="dimension">
          <option value="action_modal">${t('事务动作与功能弹窗', 'Action Modal / Transaction')}</option>
          <option value="core">${t('核心主链路', 'Core Journey')}</option>
          <option value="input">${t('多模态输入', 'Multimodal Input')}</option>
          <option value="feedback_lifecycle">${t('反馈与生命周期', 'Feedback & Lifecycle')}</option>
          <option value="edge_governance">${t('异常兜底与运营治理', 'Edge Cases & Governance')}</option>
        </select>
        <select name="riskLevel">
          <option value="L2">${t('L2 高危强确认弹窗', 'L2 High-Risk Modal')}</option>
          <option value="L1">${t('L1 轻量交互卡/抽屉', 'L1 Light Card / Drawer')}</option>
          <option value="L0">${t('L0 只读信息展示', 'L0 Read-Only Display')}</option>
        </select>
        <input type="text" name="description" placeholder="${t('一句话描述触发时机、校验方式与业务闭环（选填）', 'Trigger condition, validation rule, and closed-loop outcome (optional)')}">
        <button type="submit" class="sm-primary">${t('加入 V1 必做清单', 'Add to V1 Must')}</button>
      </form>
    </details>
  </div>`

  const step1ClarifyPane = `${gate0FormHtml}
    ${clConfirmed ? `<div class="plan-mini-box">
      <h4><span>${t(`已锁定的核心拍板（${(clConfirmed.confirmed_facts ?? []).length} 项）`, `Locked Gate 0 Decisions (${(clConfirmed.confirmed_facts ?? []).length})`)}</span><small>${e(clConfirmed.updated_at || '')}</small></h4>
      <div class="facts-grid">
        ${(clConfirmed.confirmed_facts ?? []).map(f => `<div class="fact-row">✓ ${e(f)}</div>`).join('')}
      </div>
    </div>` : (!clAwaiting ? empty(t('点击右上角「发起多维澄清」，Maya 会生成产品设计与规模选择题。', 'Click Start Clarification above so Maya can generate product & scale tradeoff questions.')) : '')}`

  const stage1Html = `<section class="plan-stage-card">
    <div class="plan-stage-head">
      <div>
        <h2>${t('Step 1 · 需求与功能澄清', 'Step 1 · Requirements & Scope Clarification')}</h2>
        <p>${t('完成核心拍板、五维功能查漏与背景资料补充后，进入 Step 2 生成 PRD、流程图与原型。', 'Complete Gate 0 choices, 5D scope review, and background sources, then advance to Step 2 for PRD & prototype.')}</p>
      </div>
      <div class="row">
        <button type="button" class="secondary" data-quick-action="startClarification" data-id="${e(selected)}"${clRunning ? ' disabled' : ''}>${clRunning ? t('生成澄清单中…', 'Generating…') : (clConfirmed ? t('↻ 重跑澄清', '↻ Re-run Clarify') : t('发起多维澄清', 'Start Clarification'))}</button>
        <button type="button" class="sm-primary" data-plan-stage="2">${t('进入产品定盘 →', 'Go to PRD & Prototype →')}</button>
      </div>
    </div>
    <div class="studio-subtabs" role="tablist" aria-label="${t('Step 1 子视图', 'Step 1 Views')}">
      <button type="button" class="studio-subtab${nextStep1Sub === 'clarify' ? ' is-active' : ''}" data-step1-sub="clarify" role="tab" aria-selected="${nextStep1Sub === 'clarify' ? 'true' : 'false'}">${t('① 核心拍板', '1. Gate 0 Choices')} (${(clConfirmed?.confirmed_facts ?? []).length})</button>
      <button type="button" class="studio-subtab${nextStep1Sub === 'caps' ? ' is-active' : ''}" data-step1-sub="caps" role="tab" aria-selected="${nextStep1Sub === 'caps' ? 'true' : 'false'}">${t('② 5 维功能查漏板', '2. 5D Scope Matrix')} (${capV1Count}/${caps.length})</button>
      <button type="button" class="studio-subtab${nextStep1Sub === 'sources' ? ' is-active' : ''}" data-step1-sub="sources" role="tab" aria-selected="${nextStep1Sub === 'sources' ? 'true' : 'false'}">${t('③ 背景资料与调研', '3. Context & Research')} (${modelSources.length})</button>
    </div>
    ${nextStep1Sub === 'clarify' ? step1ClarifyPane : nextStep1Sub === 'caps' ? capMatrixHtml : stage0Html}
  </section>`

  // Step 2: Living Product Plan (PRD, Flow Diagrams, Prototype)
  const prdQ = board.prdQuality
  const prdTr = board.prdTraceability
  const capCov = board.capabilityCoverage
  const inScopeList = latestSpec?.scope?.inScope ?? []
  const outScopeList = latestSpec?.scope?.outOfScope ?? []
  const bcList = latestSpec?.domainModel?.boundedContexts ?? []

  const planRunningBanner = planRunning ? `<div class="plan-running-banner">
    <div>
      <strong>${t(`⏳ Maya 正在按您锁定的 ${(clConfirmed?.confirmed_facts ?? []).length || 8} 项确认事实编制 6 章节活体 PRD…`, `Maya is drafting the 6-chapter Living PRD from ${(clConfirmed?.confirmed_facts ?? []).length || 8} locked facts…`)}</strong>
      <p>${e(activePlanRun?.detail || t('正在综合调研简报与澄清约束编写完整 PRD（含战略 DDD、状态机、线框、EARS 与 AGI 演化契约），通常需 2–4 分钟，完成后会自动刷新落盘。', 'Synthesizing research insights and Gate 0 constraints into DDD domains, state machines, wireframes, and EARS acceptance clauses (typically 2–4 mins).'))}</p>
    </div>
    <div class="row">
      <button type="button" class="secondary" data-page="chat">${t('查看群聊实时动态 →', 'View Live Chat →')}</button>
    </div>
  </div>` : (uiRunning ? `<div class="plan-running-banner">
    <div>
      <strong>${t('🎨 Sora 正在编写《交互细节与微交互规格书》并构建三端一体可点击 HTML 原型…', 'Sora is writing the Interaction Spec & building the clickable multi-surface prototype…')}</strong>
      <p>${t('覆盖语音输入、点赞/点踩回流坏例闭环、坐席快捷键与运营管理后台，约 40–60 秒自动落盘。', 'Covers multimodal inputs, feedback loops, operator shortcuts & admin console (~40–60s).')}</p>
    </div>
    <div class="row">
      <button type="button" class="secondary" data-page="chat">${t('查看群聊动态 →', 'View Live Chat →')}</button>
    </div>
  </div>` : '')

  const inlineFlowHtml = latestSpec ? `<div class="studio-inline-flow" id="studio-inline-flow">
    <div class="studio-inline-flow-head">
      <h3>${t('交互式业务总流程与多端页面原型图（点击节点可展开详情）', 'Interactive Business Flows & Screen Wireframes (Click nodes to inspect)')}</h3>
      ${prdArt ? `<button type="button" class="secondary" data-form="viewArtifact" data-id="01-prd" data-extra="${e(prdArt.issue_id)}">${t('在完整 PRD 中阅读 →', 'Open Full PRD →')}</button>` : ''}
    </div>
    ${renderPrdDiagramBoard(latestSpec, board.prdTraceability)}
  </div>` : ''

  const stage2Html = `<section class="plan-stage-card">
    <div class="plan-stage-head">
      <div>
        <h2>${t('Step 2 · 产品定盘（PRD · 流程图 · 可试玩原型）', 'Step 2 · PRD · User Flows · Clickable Prototype')}</h2>
        <p>${t('聚焦三大核心产品交付物：结构化 PRD、可交互业务与页面流程图、高保真可试玩原型。', 'Three core product artifacts: structured Living PRD, interactive flow/wireframe board, and stateful clickable prototype.')}</p>
      </div>
      <div class="row">
        ${pendingProp ? `<button type="button" class="sm-primary" data-quick-action="approvePlanOnly" data-id="${e(pendingProp.id)}" data-extra="${e(pendingProp.digest)}">${t('锁定定盘并进入架构设计', 'Lock PRD & Go to Architecture')}</button>` : `<button type="button" class="sm-primary" data-plan-stage="3">${t('进入架构设计 →', 'Go to Architecture →')}</button>`}
      </div>
    </div>

    ${planRunningBanner}
    ${capCov && capCov.missing.length > 0 ? `<div class="studio-cov-line">
      <span>${t(
        `Step 1 勾选的 <b>${capCov.totalV1}</b> 项 V1 能力当前 PRD 覆盖 <b>${capCov.coveragePct}%</b>（尚有 ${capCov.missing.length} 项待补：${e(capCov.missing.slice(0, 4).map(m => m.title).join('、'))}${capCov.missing.length > 4 ? '…' : ''}）`,
        `<b>${capCov.totalV1}</b> V1 capabilities from Step 1 covered <b>${capCov.coveragePct}%</b> (${capCov.missing.length} missing: ${e(capCov.missing.slice(0, 4).map(m => m.title).join(', '))}${capCov.missing.length > 4 ? '…' : ''})`,
      )}</span>
      <button type="button" class="secondary" data-plan-stage="1" data-step1-sub="caps">${t('去查漏板调整', 'Edit 5D Scope')}</button>
    </div>` : ''}

    <div class="hero-cards-3">
      <article class="hero-card">
        <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('fileText', 16)}</span>${prdQ ? `<span class="hero-meta-chip ${prdQ.totalScore >= 85 ? 'is-ok' : ''}">${t(`体检 ${prdQ.totalScore}/100 (${e(prdQ.grade)})`, `Quality ${prdQ.totalScore}/100 (${e(prdQ.grade)})`)}</span>` : `<span class="hero-meta-chip">${t('待生成', 'Pending')}</span>`}</div>
        <h3>${t('结构化 PRD 文档', 'Structured Living PRD')}</h3>
        <p>${hasPrd
          ? t(
              `提案 v${latestProp?.ordinal ?? 1} · 覆盖 ${bcList.length} 个限界上下文、${(latestSpec?.features ?? []).length} 条 EARS 验收需求与竞品取舍。`,
              `Proposal v${latestProp?.ordinal ?? 1} · Covers ${bcList.length} bounded contexts, ${(latestSpec?.features ?? []).length} EARS acceptance clauses, and benchmark tradeoffs.`,
            )
          : t('完成 Step 1 澄清后由 Maya 自动产出 6 章节活体 PRD。', 'Automatically drafted by Maya into a 6-chapter Living PRD once Step 1 closes.')}</p>
        <div class="hero-card-meta">
          ${inScopeList.length ? `<span class="hero-meta-chip">${t(`做 ${inScopeList.length} · 砍 ${outScopeList.length}`, `${inScopeList.length} In · ${outScopeList.length} Out`)}</span>` : ''}
          ${prdTr ? `<span class="hero-meta-chip is-blue">${t(`可追溯 ${prdTr.coveragePercent ?? 0}%`, `Traceability ${prdTr.coveragePercent ?? 0}%`)}</span>` : ''}
        </div>
        <div class="hero-card-actions">
          ${prdArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="01-prd" data-extra="${e(prdArt.issue_id)}">${dsIcon('fileText', 14)}<span>${t('阅读完整 PRD', 'Read Full PRD')}</span></button>` : (latestDonePlan ? button(t('采纳为 PRD', 'Adopt as PRD'), 'adopt', latestDonePlan.id) : '')}
          ${pendingProp ? `<button type="button" class="secondary" data-form="reviseProposalForm" data-id="${e(pendingProp.id)}">${dsIcon('refresh', 14)}<span>${t('修订新版', 'Revise PRD')}</span></button>` : ''}
        </div>
      </article>

      <article class="hero-card">
        <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('gitBranch', 16)}</span><span class="hero-meta-chip is-blue">${t('内联可交互', 'Inline Interactive')}</span></div>
        <h3>${t('业务总流程与页面原型图', 'Business Flows & Wireframe Map')}</h3>
        <p>${t('多泳道核心业务流（含异常拦截与反馈回流）+ 核心页面信息架构骨架，下方直接展开查阅。', 'Multi-lane user journeys (with edge guards & feedback loops) plus screen IA wireframes embedded directly below.')}</p>
        <div class="hero-card-meta">
          <span class="hero-meta-chip">${t('点击节点展开 F1–F4', 'Inspect Flows F1–F4')}</span>
          <span class="hero-meta-chip">${t('点击页面查 P1–P5', 'Inspect Screens P1–P5')}</span>
        </div>
        <div class="hero-card-actions">
          ${latestSpec ? `<button type="button" class="secondary" data-scroll-target="studio-inline-flow">${dsIcon('chevronDown', 14)}<span>${t('定位到下方流程图', 'Jump to Flow Board')}</span></button>` : `<span class="hero-meta-chip">${t('待 PRD 生成', 'Awaiting PRD')}</span>`}
        </div>
      </article>

      <article class="hero-card">
        <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('layers', 16)}</span>${protoArt ? `<span class="hero-meta-chip is-ok">${t('可点击试玩', 'Interactive')}</span>` : `<span class="hero-meta-chip">${t('待构建', 'Pending')}</span>`}</div>
        <h3>${t('高保真可试玩交互原型', 'Stateful Clickable Prototype')}</h3>
        <p>${protoArt
          ? t('基于 Geist / Linear 精工原语与行业皮肤构建的真实状态驱动交互原型，附带完整微交互规格书。', 'State-driven interactive prototype crafted with shared UI Kit primitives and domain skin, paired with interaction specs.')
          : t('由 Sora 基于 PRD 与同源 UI 原语库生成可试玩原型与开发级微交互规格。', 'Generated by Sora from the PRD and shared UI primitives along with micro-interaction specs.')}</p>
        <div class="hero-card-meta">
          ${uiSpecArt ? `<span class="hero-meta-chip is-blue">${t('含微交互规格书', 'With Interaction Spec')}</span>` : ''}
          ${protoArt ? `<span class="hero-meta-chip">${t('桌面 / 手机双端', 'Desktop & Mobile')}</span>` : ''}
        </div>
        <div class="hero-card-actions">
          ${protoArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="01-prototype" data-extra="${e(protoArt.issue_id)}">${dsIcon('play', 14)}<span>${t('试玩原型', 'Launch Prototype')}</span></button>` : ''}
          ${uiSpecArt ? `<button type="button" class="secondary" data-form="viewArtifact" data-id="01-interaction-spec" data-extra="${e(uiSpecArt.issue_id)}">${dsIcon('sparkles', 14)}<span>${t('交互规格', 'Interaction Spec')}</span></button>` : ''}
          ${hasPrd ? `<button type="button" class="ghost" data-quick-action="runInteractionDesign" data-id="${e(selected)}"${uiRunning ? ' disabled' : ''}>${dsIcon('refresh', 14)}<span>${uiRunning ? t('生成中…', 'Building…') : t('重做', 'Rebuild')}</span></button>` : ''}
        </div>
      </article>
    </div>

    ${inlineFlowHtml}
  </section>`

  // Step 3: Generic Dynamic Architecture Design
  const archProf = board.architectureProfile ?? { scaleTier: 'growth', qpsHint: '50–1,000 QPS', deployMode: 'saas', specialists: [], archChoices: {} }
  const scaleNames = {
    mvp: t('MVP 轻量验证', 'MVP Lightweight'),
    growth: t('成长商用 SaaS', 'Growth Commercial SaaS'),
    enterprise: t('高并发企业级', 'High-Scale Enterprise'),
  }
  const archQ = board.architectureQuality
  const archCatalog = board.archDecisionCatalog ?? []
  const savedArchChoices = archProf.archChoices && typeof archProf.archChoices === 'object' ? archProf.archChoices : {}
  const archClList = board.archClarifications ?? []
  const archClRunning = archClList.some(c => c.state === 'queued' || c.state === 'running')
  const activeArchCl = archClList.find(c =>
    (c.state === 'awaiting_user' || c.state === 'confirmed') &&
    ((Array.isArray(c.questions) && c.questions.length > 0) || (c.master_flow && Array.isArray(c.master_flow.nodes) && c.master_flow.nodes.length >= 3)),
  )
  const failedArchCl = !activeArchCl && !archClRunning ? archClList.find(c => c.state === 'failed') : null

  const activeQuestions = (activeArchCl && Array.isArray(activeArchCl.questions) && activeArchCl.questions.length > 0)
    ? activeArchCl.questions
    : archCatalog.map(d => ({
        ...d,
        scope: ['backend_lang', 'deploy_mode', 'data_vector', 'data_storage'].includes(d.key) ? 'foundation' : 'domain',
      }))
  const activeAnswers = activeArchCl
    ? { ...savedArchChoices, ...(activeArchCl.answers && typeof activeArchCl.answers === 'object' ? activeArchCl.answers : {}) }
    : savedArchChoices
  const archChoicesLocked = Boolean((activeArchCl && activeArchCl.state === 'confirmed') || (!activeArchCl && Object.keys(savedArchChoices).length >= 4))
  if (nextStep3Sub === null) nextStep3Sub = archChoicesLocked ? 'flow' : 'clarify'

  const pickOptForQ = q => {
    if (!q || !Array.isArray(q.options) || !q.options.length) return null
    const v = activeAnswers[q.key]
    return q.options.find(o => o.value === v) || q.options.find(o => o.recommended) || q.options[0]
  }
  const pickedByKey = key => pickOptForQ(activeQuestions.find(q => q.key === key))
  const pLang = pickedByKey('backend_lang')
  const pDeploy = pickedByKey('deploy_mode')
  const pData = pickedByKey('data_storage') || pickedByKey('data_vector')

  const buildFallbackMasterFlow = () => ({
    lanes: [
      { id: 'L1', name: t('L1 触点层', 'L1 Surfaces'), sub: t('多端界面入口', 'Client Entries') },
      { id: 'L2', name: t('L2 网关风控', 'L2 Edge & Guards'), sub: t('鉴权/限流/守卫', 'Auth / Rate Limit / Guards') },
      { id: 'L3', name: t('L3 核心业务', 'L3 Domain Core'), sub: pLang?.stackTag || t('后端核心服务', 'Core Services') },
      { id: 'L4', name: t('L4 存储部署', 'L4 Data & Runtime'), sub: pDeploy?.stackTag || t('运行底座', 'Infra Stack') },
    ],
    nodes: [
      { id: 'N1', lane: 'L1', title: t('主用户端', 'End-User Client'), subtitle: t('核心交互与状态反馈', 'Primary UX & state'), kind: 'primary' },
      { id: 'N2', lane: 'L1', title: t('协同工作台', 'Operator Workbench'), subtitle: t('人工处理与异常兜底', 'Human handoff & edge cases'), kind: 'primary' },
      { id: 'N3', lane: 'L1', title: t('管理配置台', 'Admin Console'), subtitle: t('策略治理与数据看板', 'Policies & telemetry'), kind: 'primary' },
      { id: 'N4', lane: 'L2', title: t('API 网关层', 'API Gateway'), subtitle: t('协议接入 / 限流 / 路由', 'Ingress / rate limit / route'), kind: 'primary' },
      { id: 'N5', lane: 'L2', title: t('安全风控守卫', 'Safety & Risk Guard'), subtitle: t('敏感校验 / 频控 / 拦截', 'Validation & abuse block'), kind: 'risk' },
      { id: 'N6', lane: 'L2', title: t('权限与事务墙', 'Auth & Idempotency'), subtitle: t('RBAC / 幂等防重校验', 'RBAC & lock guards'), kind: 'tx' },
      { id: 'N7', lane: 'L3', title: t('核心领域服务', 'Core Domain Service'), subtitle: t('主业务流程与状态机', 'Workflows & state machine'), kind: 'primary', linkedQuestion: 'backend_lang' },
      { id: 'N8', lane: 'L3', title: t('关键能力引擎', 'Capability Engine'), subtitle: t('领域编排与外部集成', 'Orchestration & adapters'), kind: 'primary' },
      { id: 'N9', lane: 'L3', title: t('异步任务与治理', 'Async Jobs & Audit'), subtitle: t('离线计算 / 审计回流', 'Background jobs & audit'), kind: 'async' },
      { id: 'N10', lane: 'L4', title: t('核心数据存储', 'Primary Data Store'), subtitle: t('主库模型与索引', 'Schema & indexes'), kind: 'infra', linkedQuestion: pData ? (activeQuestions.find(q => q.key === 'data_storage') ? 'data_storage' : 'data_vector') : undefined },
      { id: 'N11', lane: 'L4', title: t('缓存与轻队列', 'Cache & Lightweight Queue'), subtitle: t('热点缓存 / 幂等键 / 异步队列', 'Hot cache / keys / queue'), kind: 'infra' },
      { id: 'N12', lane: 'L4', title: t('部署与可观测', 'Deploy & Observability'), subtitle: t('容器编排 / Trace / 告警', 'Containers / traces / alerts'), kind: 'infra', linkedQuestion: 'deploy_mode' },
    ],
    edges: [
      { from: 'N1', to: 'N4', kind: 'sync', label: t('主请求', 'Primary') },
      { from: 'N4', to: 'N5', kind: 'sync' },
      { from: 'N4', to: 'N7', kind: 'sync' },
      { from: 'N7', to: 'N8', kind: 'sync' },
      { from: 'N7', to: 'N10', kind: 'tx', label: t('写事务', 'Write TX') },
      { from: 'N8', to: 'N11', kind: 'sync' },
      { from: 'N1', to: 'N6', kind: 'tx', label: t('高危确认', 'L2 Confirm') },
      { from: 'N6', to: 'N7', kind: 'tx' },
      { from: 'N5', to: 'N2', kind: 'fallback', label: t('拦截兜底', 'Fallback') },
      { from: 'N3', to: 'N6', kind: 'async' },
      { from: 'N6', to: 'N9', kind: 'async' },
      { from: 'N9', to: 'N8', kind: 'async', label: t('策略回流', 'Feedback') },
    ],
    legend: [
      { kind: 'sync', label: t('同步主路径调用流', 'Synchronous Primary Path') },
      { kind: 'tx', label: t('强一致写事务与防重校验', 'ACID Write & Idempotency') },
      { kind: 'fallback', label: t('高危拦截 / 降级兜底路径', 'Risk Block / Fallback Path') },
      { kind: 'async', label: t('异步任务 / 配置治理回流', 'Async Jobs & Governance Loop') },
    ],
  })

  const hasDynamicFlow = Boolean(activeArchCl?.master_flow && Array.isArray(activeArchCl.master_flow.nodes) && activeArchCl.master_flow.nodes.length >= 4)
  const activeFlowSpec = hasDynamicFlow ? activeArchCl.master_flow : buildFallbackMasterFlow()
  const archCov = board.archFlowCoverage ?? null
  const archDiff = board.archFlowDiff ?? null
  const allCapsMap = new Map((board.capabilities ?? []).map(c => [String(c.code || '').toUpperCase(), c]))

  const activeNodeIds = new Set((activeFlowSpec.nodes ?? []).map(n => n.id))
  if (nextArchSelectedNodeId && !activeNodeIds.has(nextArchSelectedNodeId)) nextArchSelectedNodeId = null
  if (nextArchFaultNodeId && !activeNodeIds.has(nextArchFaultNodeId)) nextArchFaultNodeId = null

  const lastArchExportCtx = {
    projectId: selected,
    projectName: board.project?.name || selected,
    flowSpec: activeFlowSpec,
    questions: activeQuestions,
    answers: activeAnswers,
    coverage: archCov,
  }

  const renderGenericArchFlowSvg = (flowSpec, questions, answers) => {
    const bandMeta = [
      { id: 'L1', y: 10, h: 92, fill: '#F8FAFC', stroke: '#E2E8F0', defName: t('L1 触点层', 'L1 Surfaces'), defSub: t('客户端入口', 'Client Entry') },
      { id: 'L2', y: 132, h: 92, fill: '#EFF6FF', stroke: '#BFDBFE', defName: t('L2 网关风控', 'L2 Gateway'), defSub: t('鉴权/路由/守卫', 'Auth / Guards') },
      { id: 'L3', y: 254, h: 92, fill: '#F8FAFC', stroke: '#E2E8F0', defName: t('L3 核心业务', 'L3 Core Logic'), defSub: t('领域服务层', 'Domain Services') },
      { id: 'L4', y: 376, h: 96, fill: '#F1F5F9', stroke: '#CBD5E1', defName: t('L4 存储部署', 'L4 Storage'), defSub: t('数据与运行底座', 'Data & Runtime') },
    ]
    const rawLanes = Array.isArray(flowSpec?.lanes) ? flowSpec.lanes : []
    const rawNodes = Array.isArray(flowSpec?.nodes) ? flowSpec.nodes : []
    const rawEdges = Array.isArray(flowSpec?.edges) ? flowSpec.edges : []
    const rawLegend = Array.isArray(flowSpec?.legend) ? flowSpec.legend : []
    const rawProcessGroups = Array.isArray(flowSpec?.processGroups) ? flowSpec.processGroups : []
    const pgMap = new Map(rawProcessGroups.map(g => [g.id, g]))

    const pickedMap = new Map()
    const patchByNode = new Map()
    for (const q of (questions ?? [])) {
      const opts = Array.isArray(q.options) ? q.options : []
      const picked = opts.find(o => o.value === answers?.[q.key]) || opts.find(o => o.recommended) || opts[0]
      if (picked) {
        pickedMap.set(q.key, picked)
        if (picked.nodePatch?.nodeId && picked.nodePatch?.subtitle) {
          patchByNode.set(picked.nodePatch.nodeId, picked.nodePatch.subtitle)
        }
      }
    }

    const impactedNodes = new Set()
    const fallbackEdgesActive = new Set()
    const faultNodeObj = nextArchFaultNodeId ? rawNodes.find(n => n.id === nextArchFaultNodeId) : null
    if (nextArchFaultNodeId) {
      const queue = [nextArchFaultNodeId]
      const seen = new Set([nextArchFaultNodeId])
      while (queue.length) {
        const cur = queue.shift()
        for (const ed of rawEdges) {
          if (ed.from === cur && (ed.kind === 'sync' || ed.kind === 'tx' || !ed.kind) && !seen.has(ed.to)) {
            seen.add(ed.to)
            impactedNodes.add(ed.to)
            queue.push(ed.to)
          }
        }
      }
      rawEdges.forEach((ed, idx) => {
        if (ed.kind === 'fallback' && (ed.from === nextArchFaultNodeId || ed.to === nextArchFaultNodeId || impactedNodes.has(ed.from))) {
          fallbackEdgesActive.add(idx)
        }
      })
    }

    const pathActiveNodes = new Set()
    if (archPathFilter) {
      for (const ed of rawEdges) {
        if ((ed.kind || 'sync') === archPathFilter) {
          pathActiveNodes.add(ed.from)
          pathActiveNodes.add(ed.to)
        }
      }
    }

    const selNeighborNodes = new Set()
    if (nextArchSelectedNodeId) {
      selNeighborNodes.add(nextArchSelectedNodeId)
      for (const ed of rawEdges) {
        if (ed.from === nextArchSelectedNodeId) selNeighborNodes.add(ed.to)
        if (ed.to === nextArchSelectedNodeId) selNeighborNodes.add(ed.from)
      }
    }

    const addedSet = new Set((archDiff?.addedNodes ?? []).map(n => n.id))
    const changedSet = new Set((archDiff?.changedNodes ?? []).map(n => n.id))

    const areaX = 132
    const areaW = 892
    const gap = 18
    const nodeH = 66
    const pos = new Map()
    const nodeObjById = new Map()
    const laneBandsHtml = []
    const nodesHtml = []
    const pgBoxes = new Map()

    const tzMeta = {
      public: { label: t('公网', 'Public'), stroke: '#2563EB', fill: '#EFF6FF' },
      dmz: { label: 'DMZ', stroke: '#D97706', fill: '#FFFBEB' },
      vpc: { label: 'VPC', stroke: '#0F766E', fill: '#ECFDF5' },
      external: { label: t('外部', 'External'), stroke: '#DC2626', fill: '#FEF2F2' },
    }

    bandMeta.forEach((bm, li) => {
      const lObj = rawLanes.find(l => String(l.id || '').toUpperCase() === bm.id) || rawLanes[li]
      let lSub = String(lObj?.sub || bm.defSub)
      if (bm.id === 'L3' && pickedMap.get('backend_lang')?.stackTag) lSub = pickedMap.get('backend_lang').stackTag
      if (bm.id === 'L4' && pickedMap.get('deploy_mode')?.stackTag) lSub = pickedMap.get('deploy_mode').stackTag
      laneBandsHtml.push(
        `<rect x="8" y="${bm.y}" width="1024" height="${bm.h}" rx="10" fill="${bm.fill}" stroke="${bm.stroke}"/>`,
        `<text x="18" y="${bm.y + 30}" class="af-lane">${e(String(lObj?.name || bm.defName).slice(0, 14))}</text>`,
        `<text x="18" y="${bm.y + 49}" class="af-lanesub">${e(String(lSub).slice(0, 16))}</text>`,
      )
      const laneNodes = rawNodes.filter(n => String(n.lane || '').toUpperCase() === bm.id).slice(0, 4)
      const cnt = laneNodes.length || 1
      const w = Math.floor((areaW - gap * (cnt - 1)) / cnt)
      const ny = bm.y + Math.floor((bm.h - nodeH) / 2)
      const maxTitleChars = cnt >= 4 ? 14 : cnt === 3 ? 20 : 28
      const maxLineChars = cnt >= 4 ? 20 : cnt === 3 ? 28 : 38

      laneNodes.forEach((n, ni) => {
        const nx = areaX + ni * (w + gap)
        const pgId = n.processGroup || (bm.id === 'L1' ? 'client-web' : bm.id === 'L4' ? 'data-infra' : 'core-api')
        const tzId = n.trustZone || (bm.id === 'L1' ? 'public' : bm.id === 'L2' ? 'dmz' : 'vpc')
        pos.set(n.id, { x: nx, y: ny, w, h: nodeH, cx: Math.round(nx + w / 2), cy: Math.round(ny + nodeH / 2), laneIdx: li, colIdx: ni, pgId, tzId })
        nodeObjById.set(n.id, { ...n, processGroup: pgId, trustZone: tzId })

        if (!pgBoxes.has(pgId)) pgBoxes.set(pgId, { id: pgId, minX: nx, minY: ny, maxX: nx + w, maxY: ny + nodeH, count: 0 })
        const pgb = pgBoxes.get(pgId)
        pgb.minX = Math.min(pgb.minX, nx)
        pgb.minY = Math.min(pgb.minY, ny)
        pgb.maxX = Math.max(pgb.maxX, nx + w)
        pgb.maxY = Math.max(pgb.maxY, ny + nodeH)
        pgb.count++

        const linkedOpt = n.linkedQuestion ? pickedMap.get(n.linkedQuestion) : null
        const isDarkAnchor = bm.id === 'L4' && ni === laneNodes.length - 1 && archViewMode === 'topology' && !nextArchFaultNodeId
        const kind = String(n.kind || 'primary')
        let boxFill = '#FFFFFF', boxStroke = '#CBD5E1', boxSw = '1.3', boxDash = ''
        if (isDarkAnchor) { boxFill = '#0F172A'; boxStroke = '#0F172A'; boxSw = '1.4' }
        else if (archViewMode === 'trust') {
          const tzm = tzMeta[tzId] || tzMeta.vpc
          boxFill = tzm.fill; boxStroke = tzm.stroke; boxSw = '1.6'
        } else if (kind === 'risk') { boxFill = '#FEF2F2'; boxStroke = '#FCA5A5'; boxSw = '1.5' }
        else if (kind === 'tx') { boxFill = '#FFFBEB'; boxStroke = '#FCD34D'; boxSw = '1.5' }
        else if (kind === 'async') { boxFill = '#ECFDF5'; boxStroke = '#6EE7B7'; boxSw = '1.5' }
        else if (kind === 'infra') { boxFill = '#FFFFFF'; boxStroke = '#334155'; boxSw = '1.4' }
        else if (linkedOpt || ni === 0) { boxFill = '#FFFFFF'; boxStroke = '#2563EB'; boxSw = '1.6' }

        const isFaultSrc = nextArchFaultNodeId === n.id
        const isImpacted = impactedNodes.has(n.id)
        if (isFaultSrc) { boxFill = '#FEE2E2'; boxStroke = '#DC2626'; boxSw = '2.4' }
        else if (isImpacted) { boxFill = '#FFF1F2'; boxStroke = '#EF4444'; boxSw = '1.9'; boxDash = ' stroke-dasharray="4 3"' }
        else if (archShowDiff && addedSet.has(n.id)) { boxStroke = '#059669'; boxSw = '2.2' }
        else if (archShowDiff && changedSet.has(n.id)) { boxStroke = '#D97706'; boxSw = '2.2' }

        const isSelected = nextArchSelectedNodeId === n.id
        let dimCls = ''
        if (nextArchFaultNodeId && !isFaultSrc && !isImpacted && !rawEdges.some((ed, idx) => fallbackEdgesActive.has(idx) && (ed.from === n.id || ed.to === n.id))) {
          dimCls = ' is-dim'
        } else if (archPathFilter && !pathActiveNodes.has(n.id)) {
          dimCls = ' is-dim'
        } else if (nextArchSelectedNodeId && !nextArchFaultNodeId && !archPathFilter && !selNeighborNodes.has(n.id)) {
          dimCls = ' is-dim'
        }

        const rawTitle = String(n.title || n.id)
        const rawSub = patchByNode.get(n.id) || String(n.subtitle || '')
        const stackTag = linkedOpt ? String(linkedOpt.stackTag || '') : ''
        const clip = (s, lim) => (s.length > lim ? s.slice(0, lim - 1) + '…' : s)
        const titleCls = isDarkAnchor ? 'af-title-inv' : 'af-title'
        const subCls = isDarkAnchor ? 'af-sub-inv' : 'af-sub'
        const tagCls = isDarkAnchor ? 'af-tag-inv' : 'af-tag'

        let badgeHtml = ''
        if (isFaultSrc) {
          badgeHtml = `<rect x="${nx + w - 58}" y="${ny + 6}" width="52" height="16" rx="4" fill="#DC2626"/><text x="${nx + w - 32}" y="${ny + 17}" text-anchor="middle" class="af-badge-inv">${t('💥 故障源', 'Fault Src')}</text>`
        } else if (isImpacted) {
          badgeHtml = `<rect x="${nx + w - 58}" y="${ny + 6}" width="52" height="16" rx="4" fill="#FEE2E2" stroke="#EF4444" stroke-width="0.7"/><text x="${nx + w - 32}" y="${ny + 17}" text-anchor="middle" class="af-badge-red">${t('⚠️ 受波及', 'Impacted')}</text>`
        } else if (archShowDiff && addedSet.has(n.id)) {
          badgeHtml = `<rect x="${nx + w - 44}" y="${ny + 6}" width="38" height="16" rx="4" fill="#059669"/><text x="${nx + w - 25}" y="${ny + 17}" text-anchor="middle" class="af-badge-inv">${t('+新增', '+New')}</text>`
        } else if (archShowDiff && changedSet.has(n.id)) {
          badgeHtml = `<rect x="${nx + w - 44}" y="${ny + 6}" width="38" height="16" rx="4" fill="#D97706"/><text x="${nx + w - 25}" y="${ny + 17}" text-anchor="middle" class="af-badge-inv">${t('~变更', '~Diff')}</text>`
        } else if (archViewMode === 'trust') {
          const tzm = tzMeta[tzId] || tzMeta.vpc
          badgeHtml = `<rect x="${nx + w - 54}" y="${ny + 6}" width="48" height="16" rx="4" fill="#FFFFFF" stroke="${tzm.stroke}" stroke-width="0.8"/><text x="${nx + w - 30}" y="${ny + 17}" text-anchor="middle" class="af-badge-dk">${e(tzm.label)}</text>`
        } else if (archShowLatency && typeof n.latencyMs === 'number' && n.latencyMs > 0) {
          const hot = n.latencyMs >= 300
          const lText = `${n.latencyMs}ms`
          const bw = Math.max(36, lText.length * 6.5 + 10)
          badgeHtml = `<rect x="${nx + w - bw - 6}" y="${ny + 6}" width="${bw}" height="15" rx="4" fill="${hot ? '#FEE2E2' : (isDarkAnchor ? '#1E293B' : '#EFF6FF')}" stroke="${hot ? '#EF4444' : '#93C5FD'}" stroke-width="0.7"/><text x="${nx + w - bw / 2 - 6}" y="${ny + 16.5}" text-anchor="middle" class="${hot ? 'af-badge-red' : (isDarkAnchor ? 'af-badge-inv' : 'af-badge-blue')}">${e(lText)}</text>`
        }

        const innerText = stackTag
          ? `<text x="${nx + 12}" y="${ny + 21}" class="${titleCls}">${e(clip(rawTitle, maxTitleChars))}</text>` +
            `<text x="${nx + 12}" y="${ny + 39}" class="${tagCls}">⚡ ${e(clip(stackTag, maxLineChars - 2))}</text>` +
            `<text x="${nx + 12}" y="${ny + 55}" class="${subCls}">${e(clip(rawSub, maxLineChars))}</text>`
          : `<text x="${nx + 12}" y="${ny + 26}" class="${titleCls}">${e(clip(rawTitle, maxTitleChars))}</text>` +
            `<text x="${nx + 12}" y="${ny + 48}" class="${subCls}">${e(clip(rawSub, maxLineChars))}</text>`

        const selHalo = isSelected ? `<rect x="${nx - 3}" y="${ny - 3}" width="${w + 6}" height="${nodeH + 6}" rx="10" fill="none" stroke="#2563EB" stroke-width="2.2"/>` : ''
        const nodeLabel = t(`点击查看「${rawTitle}」研发实现与上下游详情`, `Inspect engineering details and dependencies for ${rawTitle}`)
        nodesHtml.push(
          `<g class="af-node is-clickable${dimCls}${isSelected ? ' is-selected' : ''}" data-arch-node="${e(n.id)}" role="button" tabindex="0" aria-label="${e(nodeLabel)}"><title>${e(nodeLabel)}</title>`,
          selHalo,
          `<rect x="${nx}" y="${ny}" width="${w}" height="${nodeH}" rx="8" fill="${boxFill}" stroke="${boxStroke}" stroke-width="${boxSw}"${boxDash}/>`,
          innerText,
          badgeHtml,
          `</g>`,
        )
      })
    })

    const processOverlayHtml = []
    if (archViewMode === 'process') {
      const pgColors = ['#2563EB', '#0F766E', '#7C3AED', '#D97706', '#475569']
      let ci = 0
      for (const [pgId, box] of pgBoxes) {
        const col = pgColors[ci % pgColors.length]
        ci++
        const meta = pgMap.get(pgId)
        const lbl = t(
          `📦 ${meta?.label || pgId} (${box.count}模块${box.count > 1 ? '同进程' : ''})`,
          `📦 ${meta?.label || pgId} (${box.count} mod${box.count > 1 ? 's' : ''})`,
        )
        const lw = Math.min(260, Math.max(120, lbl.length * 8.5 + 16))
        processOverlayHtml.push(
          `<rect x="${box.minX - 6}" y="${box.minY - 7}" width="${box.maxX - box.minX + 12}" height="${box.maxY - box.minY + 14}" rx="11" fill="${col}" fill-opacity="0.05" stroke="${col}" stroke-width="1.6" stroke-dasharray="6 4"/>`,
          `<rect x="${box.maxX - lw + 4}" y="${box.minY - 15}" width="${lw}" height="17" rx="4" fill="${col}"/>`,
          `<text x="${box.maxX - lw / 2 + 4}" y="${box.minY - 3.5}" text-anchor="middle" class="af-badge-inv">${e(lbl.slice(0, 26))}</text>`,
        )
      }
    }

    const edgeStyle = {
      sync: { color: '#2563EB', marker: 'af-blue', dash: '' },
      tx: { color: '#D97706', marker: 'af-amber', dash: '' },
      fallback: { color: '#DC2626', marker: 'af-red', dash: ' stroke-dasharray="5 3"' },
      async: { color: '#0F766E', marker: 'af-green', dash: ' stroke-dasharray="5 3"' },
    }
    const outUse = new Map()
    const inUse = new Map()
    const gutterPills = new Map()
    const edgesHtml = []
    const labelsHtml = []

    const tryPlacePill = (gutterKey, lx, ly, lbl, color, dim) => {
      const clean = String(lbl || '').trim().slice(0, 10)
      if (!clean) return
      const pw = Math.max(42, clean.length * 8.5 + 12)
      const used = gutterPills.get(gutterKey) || []
      const x1 = lx - pw / 2
      const x2 = lx + pw / 2
      if (used.some(u => !(x2 + 6 < u.x1 || x1 - 6 > u.x2))) return
      used.push({ x1, x2 })
      gutterPills.set(gutterKey, used)
      labelsHtml.push(
        `<g class="${dim ? 'is-dim' : ''}">`,
        `<rect x="${Math.round(x1)}" y="${Math.round(ly - 8)}" width="${pw}" height="16" rx="4" fill="#FFFFFF" stroke="${color}" stroke-width="0.8"/>`,
        `<text x="${Math.round(lx)}" y="${Math.round(ly + 3)}" text-anchor="middle" class="af-edge-lbl">${e(clean)}</text>`,
        `</g>`,
      )
    }

    rawEdges.forEach((ed, eIdx) => {
      const a = pos.get(ed.from)
      const b = pos.get(ed.to)
      if (!a || !b) return
      const kind = ed.kind || 'sync'
      const st = edgeStyle[kind] || edgeStyle.sync
      const oi = outUse.get(ed.from) || 0
      const ii = inUse.get(ed.to) || 0
      outUse.set(ed.from, oi + 1)
      inUse.set(ed.to, ii + 1)
      const oShift = ((oi % 3) - 1) * 18
      const iShift = ((ii % 3) - 1) * 18

      let edgeDim = false
      let edgeStrokeW = '1.8'
      let edgeColor = st.color
      let edgeMarker = st.marker
      if (nextArchFaultNodeId) {
        const isBlastEdge = (ed.from === nextArchFaultNodeId || impactedNodes.has(ed.from)) && (kind === 'sync' || kind === 'tx') && impactedNodes.has(ed.to)
        const isFbEdge = fallbackEdgesActive.has(eIdx)
        if (isBlastEdge) { edgeColor = '#DC2626'; edgeMarker = 'af-red'; edgeStrokeW = '2.4' }
        else if (isFbEdge) { edgeColor = '#059669'; edgeMarker = 'af-green'; edgeStrokeW = '2.6' }
        else edgeDim = true
      } else if (archPathFilter) {
        if (kind !== archPathFilter) edgeDim = true
        else edgeStrokeW = '2.4'
      } else if (nextArchSelectedNodeId) {
        if (ed.from !== nextArchSelectedNodeId && ed.to !== nextArchSelectedNodeId) edgeDim = true
        else edgeStrokeW = '2.3'
      }

      let d = ''
      if (a.laneIdx === b.laneIdx) {
        const adjacent = Math.abs(a.colIdx - b.colIdx) === 1
        if (adjacent) {
          const goRight = a.cx <= b.cx
          const x1 = goRight ? a.x + a.w : a.x
          const x2 = goRight ? b.x - 2 : b.x + b.w + 2
          const yy = a.cy + ((oi % 2) === 0 ? -5 : 7)
          d = `M${x1},${yy} L${x2},${yy}`
        } else {
          const x1 = Math.max(a.x + 18, Math.min(a.x + a.w - 18, a.cx + oShift))
          const x2 = Math.max(b.x + 18, Math.min(b.x + b.w - 18, b.cx + iShift))
          const gY = a.laneIdx < 3 ? bandMeta[a.laneIdx].y + bandMeta[a.laneIdx].h + 15 : bandMeta[a.laneIdx].y - 15
          const y1 = a.laneIdx < 3 ? a.y + a.h : a.y
          const y2 = a.laneIdx < 3 ? b.y + b.h + 2 : b.y - 2
          d = `M${x1},${y1} L${x1},${gY} L${x2},${gY} L${x2},${y2}`
          if (ed.label) tryPlacePill(`g${a.laneIdx}`, Math.round((x1 + x2) / 2), gY, ed.label, edgeColor, edgeDim)
        }
      } else if (a.laneIdx < b.laneIdx) {
        const x1 = Math.max(a.x + 18, Math.min(a.x + a.w - 18, a.cx + oShift))
        const y1 = a.y + a.h
        const x2 = Math.max(b.x + 18, Math.min(b.x + b.w - 18, b.cx + iShift))
        const y2 = b.y - 2
        const gutterY = bandMeta[a.laneIdx].y + bandMeta[a.laneIdx].h + 15
        d = Math.abs(x1 - x2) < 8 ? `M${x1},${y1} L${x2},${y2}` : `M${x1},${y1} L${x1},${gutterY} L${x2},${gutterY} L${x2},${y2}`
        if (ed.label && b.laneIdx - a.laneIdx === 1) {
          tryPlacePill(`d${a.laneIdx}`, Math.round((x1 + x2) / 2), gutterY, ed.label, edgeColor, edgeDim)
        }
      } else {
        const x1 = Math.max(a.x + 18, Math.min(a.x + a.w - 18, a.cx + oShift))
        const y1 = a.y
        const x2 = Math.max(b.x + 18, Math.min(b.x + b.w - 18, b.cx + iShift))
        const y2 = b.y + b.h + 2
        const gutterY = bandMeta[a.laneIdx].y - 15
        d = Math.abs(x1 - x2) < 8 ? `M${x1},${y1} L${x2},${y2}` : `M${x1},${y1} L${x1},${gutterY} L${x2},${gutterY} L${x2},${y2}`
        if (ed.label && a.laneIdx - b.laneIdx === 1) {
          tryPlacePill(`d${b.laneIdx}`, Math.round((x1 + x2) / 2), gutterY, ed.label, edgeColor, edgeDim)
        }
      }
      edgesHtml.push(`<path class="${edgeDim ? 'is-dim' : ''}" d="${d}" stroke="${edgeColor}" stroke-width="${edgeStrokeW}" fill="none"${st.dash} marker-end="url(#${edgeMarker})"><title>${e(ed.label || `${ed.from} → ${ed.to}`)}${ed.latencyMs ? ` (${ed.latencyMs}ms)` : ''}</title></path>`)
    })

    const legendItems = rawLegend.length ? rawLegend : [
      { kind: 'sync', label: t('同步主路径调用流', 'Synchronous Primary Path') },
      { kind: 'tx', label: t('强一致事务与防重校验', 'ACID Write & Idempotency') },
      { kind: 'fallback', label: t('高危拦截 / 降级兜底路径', 'Risk Block / Fallback Path') },
      { kind: 'async', label: t('异步任务 / 离线治理回流', 'Async Jobs & Governance Loop') },
    ]
    const dotCls = { sync: 'is-blue', tx: 'is-amber', fallback: 'is-red', async: 'is-green' }

    const faultBannerHtml = faultNodeObj ? (() => {
      const hasFb = fallbackEdgesActive.size > 0 || Boolean(faultNodeObj.fallbackNote)
      const impactedTitles = [...impactedNodes].map(id => nodeObjById.get(id)?.title || id)
      return `<div class="arch-fault-banner${hasFb ? '' : ' is-spof'}">
        <div>
          <strong>${t(`💥 故障推演：「${e(faultNodeObj.title)}」宕机 / 超时`, `Fault Injection: "${e(faultNodeObj.title)}" Down / Timeout`)}</strong>
          <p>${t(
            `波及下游 <b>${impactedTitles.length}</b> 个节点${impactedTitles.length ? `（${e(impactedTitles.join(' → '))}）` : '（终端节点，无下游扩散）'} · ${hasFb ? `✅ 降级兜底：${e(faultNodeObj.fallbackNote || '已配置降级边（图上绿色加粗）')}` : '⚠️ 单点风险（SPOF）：未检测到降级边或熔断策略，建议补充兜底路径！'}`,
            `Impacts <b>${impactedTitles.length}</b> downstream node(s)${impactedTitles.length ? ` (${e(impactedTitles.join(' -> '))})` : ' (terminal node)'} · ${hasFb ? `Fallback: ${e(faultNodeObj.fallbackNote || 'Fallback edge configured (green)')}` : 'SPOF Risk: no fallback path or circuit breaker detected!'}`,
          )}</p>
        </div>
        <button type="button" class="secondary" data-arch-fault="">${t('退出推演', 'Exit Simulation')}</button>
      </div>`
    })() : ''

    const selNode = nextArchSelectedNodeId ? nodeObjById.get(nextArchSelectedNodeId) : null
    const drawerHtml = selNode ? (() => {
      const linkedOpt = selNode.linkedQuestion ? pickedMap.get(selNode.linkedQuestion) : null
      const pgMeta = pgMap.get(selNode.processGroup)
      const tzm = tzMeta[selNode.trustZone] || tzMeta.vpc
      const upstreams = rawEdges.filter(ed => ed.to === selNode.id).map(ed => `${nodeObjById.get(ed.from)?.title || ed.from}${ed.label ? `(${ed.label})` : ''}`)
      const downstreams = rawEdges.filter(ed => ed.from === selNode.id).map(ed => `${nodeObjById.get(ed.to)?.title || ed.to}${ed.label ? `(${ed.label})` : ''}`)
      const mappedCaps = (archCov?.covered ?? []).filter(c => (c.nodeIds ?? []).includes(selNode.id)).map(c => ({ code: c.code, title: c.title }))
      const explicitCaps = (selNode.capabilities ?? []).map(code => {
        const hit = allCapsMap.get(String(code).toUpperCase())
        return { code, title: hit?.title || code }
      })
      const capChips = (explicitCaps.length ? explicitCaps : mappedCaps).slice(0, 8)
      const isFaultOn = nextArchFaultNodeId === selNode.id
      return `<div class="arch-node-drawer">
        <div class="arch-drawer-head">
          <div>
            <strong>${e(selNode.title)}</strong>
            <span class="hero-meta-chip">${e(selNode.lane)}</span>
            ${linkedOpt ? `<span class="hero-meta-chip is-blue">${e(linkedOpt.stackTag)}</span>` : ''}
            <span class="hero-meta-chip">${e(pgMeta?.label || selNode.processGroup)}</span>
            <span class="hero-meta-chip">${e(tzm.label)}</span>
            ${selNode.latencyMs ? `<span class="hero-meta-chip ds-num">${selNode.latencyMs}ms</span>` : ''}
          </div>
          <div class="row">
            <button type="button" class="${isFaultOn ? 'sm-primary' : 'secondary'}" data-arch-fault="${e(isFaultOn ? '' : selNode.id)}">${isFaultOn ? t('✓ 正在模拟故障', '✓ Simulating Fault') : t('模拟此节点故障', 'Simulate Fault')}</button>
            <button type="button" class="secondary" data-arch-select="">${t('关闭', 'Close')}</button>
          </div>
        </div>
        <div class="arch-drawer-grid">
          <div class="arch-drawer-cell">
            <small>${t('📁 建议代码目录 & 进程说明', 'Suggested Code Directory & Process')}</small>
            <code>${e(selNode.codeDir || `apps/${selNode.processGroup}/${selNode.id.toLowerCase()}`)}</code>
            <span>${e(pgMeta?.note || selNode.subtitle || t('核心职责模块', 'Core responsibility module'))}</span>
          </div>
          <div class="arch-drawer-cell">
            <small>${t('🔌 核心接口 / 通信协议', 'Core APIs & Protocols')}</small>
            <div class="arch-chip-row">${(selNode.apis?.length ? selNode.apis : [t('内部模块调用 / 待细分', 'Internal module call / TBD')]).map(a => `<code class="arch-code-chip">${e(a)}</code>`).join('')}</div>
          </div>
          <div class="arch-drawer-cell">
            <small>${t('🗄️ 数据表读写归属', 'Owned Tables & Storage')}</small>
            <div class="arch-chip-row">${(selNode.tables?.length ? selNode.tables : [t('无直接落库 / 经领域层访问', 'No direct DB write / via domain layer')]).map(tb => `<code class="arch-code-chip">${e(tb)}</code>`).join('')}</div>
          </div>
          <div class="arch-drawer-cell">
            <small>${t('🔗 上下游调用 & 故障降级策略', 'Callers / Callees & Fallback')}</small>
            <span><b>${t('上游：', 'Upstream: ')}</b>${e(upstreams.join(', ') || t('入口节点', 'Ingress'))} → <b>${t('下游：', 'Downstream: ')}</b>${e(downstreams.join(', ') || t('终端存储/输出', 'Terminal store'))}</span>
            <span><b>${t('🛡️ 降级：', 'Fallback: ')}</b>${e(selNode.fallbackNote || t('建议点击上方「重新动态出题」自动补全节点降级策略', 'Run dynamic architecture clarification to generate fallback policy'))}</span>
          </div>
        </div>
        ${capChips.length ? `<div class="arch-drawer-caps">
          <small>${t(`🎯 承接的 Step 1 V1 必做能力（${capChips.length} 项）：`, `Mapped V1 Capabilities (${capChips.length}):`)}</small>
          <div class="arch-chip-row">${capChips.map(c => `<span class="hero-meta-chip is-ok">${e(c.code)} ${e(c.title)}</span>`).join('')}</div>
        </div>` : ''}
      </div>`
    })() : `<p class="arch-click-hint">${t('💡 提示：点击图中任意节点可下钻查看「代码目录 / API / 数据表 / V1 能力映射」并模拟节点故障；点击下方图例可单独聚焦一条业务链路。', 'Tip: Click any node to inspect code paths, APIs, database tables, V1 capability coverage, or simulate a fault; click legend items below to isolate flows.')}</p>`

    const lat = archCov?.latency
    const slaBadge = lat && lat.syncNodeCount > 0
      ? `<span class="hero-meta-chip ${lat.overBudget ? 'is-warn' : 'is-ok'}">${t(`⏱ 同步预算 ${lat.syncTotalMs}ms / SLA ≤${lat.slaTargetMs}ms ${lat.overBudget ? '⚠️ 超标' : '✓'}`, `Sync ${lat.syncTotalMs}ms / SLA ≤${lat.slaTargetMs}ms ${lat.overBudget ? 'Over' : 'OK'}`)}</span>`
      : ''

    return `<div class="arch-svg-wrap">
      <div class="arch-sandbox-bar">
        <div class="arch-view-pills" role="group" aria-label="${t('架构视角切换', 'Architecture Perspective')}">
          <button type="button" class="arch-pill${archViewMode === 'topology' ? ' is-on' : ''}" data-arch-view="topology">${t('调用拓扑', 'Call Topology')}</button>
          <button type="button" class="arch-pill${archViewMode === 'process' ? ' is-on' : ''}" data-arch-view="process">${t('进程边界', 'Process Bounds')}</button>
          <button type="button" class="arch-pill${archViewMode === 'trust' ? ' is-on' : ''}" data-arch-view="trust">${t('信任边界', 'Trust Zones')}</button>
        </div>
        <div class="arch-overlay-tools">
          <button type="button" class="arch-pill${archShowLatency ? ' is-on' : ''}" data-arch-toggle="latency">${t('延迟标注', 'Latency')}</button>
          ${archDiff?.hasDiff ? `<button type="button" class="arch-pill${archShowDiff ? ' is-on' : ''}" data-arch-toggle="diff">${t('演进 Diff', 'Diff')} (+${archDiff.addedNodes.length}/~${archDiff.changedNodes.length})</button>` : ''}
          ${(archPathFilter || nextArchSelectedNodeId || nextArchFaultNodeId) ? `<button type="button" class="arch-pill" data-arch-reset="1">${t('↺ 清除高亮', '↺ Reset')}</button>` : ''}
          ${slaBadge}
        </div>
        <div class="arch-export-tools">
          <button type="button" class="arch-pill" data-arch-export="svg">SVG</button>
          <button type="button" class="arch-pill" data-arch-export="mermaid">Mermaid</button>
          <button type="button" class="arch-pill" data-arch-export="json">${t('JSON 契约', 'JSON Spec')}</button>
        </div>
      </div>
      ${faultBannerHtml}
      <svg id="arch-master-svg" class="arch-flow-svg" viewBox="0 0 1040 482" role="img" aria-label="${t('系统技术架构总流程图', 'Master Technical Architecture Flow')}">
        <defs>
          <marker id="af-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#2563EB"/></marker>
          <marker id="af-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#D97706"/></marker>
          <marker id="af-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#DC2626"/></marker>
          <marker id="af-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#0F766E"/></marker>
        </defs>
        ${laneBandsHtml.join('\n')}
        ${processOverlayHtml.join('\n')}
        ${edgesHtml.join('\n')}
        ${nodesHtml.join('\n')}
        ${labelsHtml.join('\n')}
      </svg>
      <div class="arch-svg-legend">
        ${legendItems.map(lg => `<button type="button" class="arch-legend-btn${archPathFilter === lg.kind ? ' is-on' : ''}" data-arch-path="${e(lg.kind)}"><i class="af-dot ${dotCls[lg.kind] || 'is-blue'}"></i> ${e(lg.label)}</button>`).join('')}
      </div>
      ${drawerHtml}
    </div>`
  }

  const renderArchQCard = def => {
    const picked = pickOptForQ(def)
    const curVal = picked?.value
    return `<div class="arch-dec-card">
      <div class="arch-dec-head">
        <div class="arch-dec-title-row">
          <strong>${e(def.title)}</strong>
          <span class="hero-meta-chip${def.scope === 'domain' ? ' is-blue' : ''}">${def.scope === 'domain' ? t('🎯 本项目领域分叉', 'Domain Decision') : t('🧱 通用底座', 'Foundation')} · ${e(def.category || '')}</span>
        </div>
        <small>${e(def.whyItMatters || '')}</small>
      </div>
      <div class="arch-opt-grid">
        ${(def.options ?? []).map(opt => `<label class="arch-opt${curVal === opt.value ? ' is-picked' : ''}">
          <input type="radio" name="arch_${e(def.key)}" value="${e(opt.value)}"${curVal === opt.value ? ' checked' : ''}>
          <div class="arch-opt-body">
            <div class="arch-opt-top">
              <b>${e(opt.label)}</b>
              ${opt.recommended ? `<span class="hero-meta-chip is-blue">${t('推荐', 'Recommended')}</span>` : ''}
            </div>
            <div class="arch-opt-lines">
              ${opt.pros ? `<span><b>${t('✅ 收益：', 'Pros: ')}</b>${e(opt.pros)}</span>` : ''}
              ${opt.tradeoff ? `<span><b>${t('⚠️ 代价：', 'Tradeoff: ')}</b>${e(opt.tradeoff)}</span>` : ''}
              ${opt.implImpact ? `<span><b>${t('🔧 实现影响：', 'Code Impact: ')}</b>${e(opt.implImpact)}</span>` : ''}
            </div>
            <div class="arch-opt-pills">
              ${opt.latencyHint ? `<span class="hero-meta-chip">⏱ ${e(opt.latencyHint)}</span>` : ''}
              ${opt.costHint ? `<span class="hero-meta-chip">💰 ${e(opt.costHint)}</span>` : ''}
            </div>
          </div>
        </label>`).join('')}
      </div>
    </div>`
  }

  const foundationQs = activeQuestions.filter(q => q.scope === 'foundation')
  const domainQs = activeQuestions.filter(q => q.scope !== 'foundation')

  const step3ClarifyPane = `<div class="arch-clarify-wrap">
    <form class="arch-gen-bar" data-submit="startArchClarification">
      <input type="text" name="focus" placeholder="${t('可选补充架构侧重点（如：团队主用 Go / 需私有化交付 / 高并发防超卖 / 低延迟要求）', 'Optional architecture focus (e.g. Go backend / self-hosted Docker / low-latency SLA / idempotent writes)')}" value="${e(activeArchCl?.focus || '')}">
      <button type="submit" class="sm-primary"${archClRunning ? ' disabled' : ''}>${archClRunning ? t('动态生成中…', 'Generating…') : (activeArchCl ? t('↻ 按最新 PRD 重新出题与绘图', '↻ Regenerate from Latest PRD') : t('动态生成架构澄清与流程图', 'Generate Arch Choices & Flow'))}</button>
    </form>

    ${archClRunning ? `<div class="plan-running-banner">
      <div>
        <strong>${t('Ethan 正在结合本项目 PRD 与 V1 能力清单，动态推导「通用底座 + 领域分叉」选型题并构建 4 层架构总流程图…', 'Ethan is deriving stack + domain decisions from the PRD and generating the 4-layer architecture flow…')}</strong>
        <p>${t('预计 20–40 秒自动呈现在下方。', 'Typically finishes in 20–40 seconds.')}</p>
      </div>
      <button type="button" class="secondary" data-page="chat">${t('查看进度 →', 'View Progress →')}</button>
    </div>` : ''}

    ${failedArchCl ? `<div class="studio-cov-line"><span>${t('上次动态生成架构澄清未成功：', 'Last architecture generation failed: ')}${e(failedArchCl.custom_notes || t('请重试', 'Please retry'))}</span></div>` : ''}

    <form class="arch-choice-form" data-submit="${activeArchCl ? 'submitArchClarification' : 'saveArchitectureChoices'}"${activeArchCl ? ` data-arch-clarify-id="${e(activeArchCl.id)}"` : ''}>
      <div class="arch-choice-banner">
        <div>
          <strong>${activeArchCl ? t(`本项目动态架构选型澄清单（${foundationQs.length} 项通用底座 + ${domainQs.length} 项领域分叉）`, `Project Architecture Tradeoffs (${foundationQs.length} Foundation + ${domainQs.length} Domain)`) : t('架构选型基础预设（建议点击上方按钮按本项目 PRD 动态出题与绘图）', 'Baseline Architecture Choices (click Generate above to customize for this PRD)')}</strong>
          <p>${t('每项列出「收益 / 代价 / 代码实现影响 / 延迟 / 成本」5 维对照，锁定后自动联动右侧总流程图与 8 章架构定稿。', 'Compare pros, tradeoffs, code impact, latency & cost. Locking updates the topology diagram and 8-chapter SDD.')}</p>
        </div>
        ${archChoicesLocked ? `<span class="hero-meta-chip is-ok">${t(`✓ 已锁定 ${activeQuestions.length} 项选型`, `✓ ${activeQuestions.length} Locked`)}</span>` : `<span class="hero-meta-chip">${t('待拍板确认', 'Needs Lock')}</span>`}
      </div>

      ${foundationQs.length ? `<div class="arch-group-label">${t('第一部分：通用技术底座选型（语言 / 部署 / 存储）', 'Part 1: Core Infrastructure Stack (Runtime / Deploy / Storage)')}</div>
      <div class="arch-decision-list">${foundationQs.map(renderArchQCard).join('')}</div>` : ''}

      ${domainQs.length ? `<div class="arch-group-label">${t('第二部分：本项目领域关键架构分叉（基于当前 PRD 与 V1 能力推导）', 'Part 2: Domain-Specific Architecture Decisions (Derived from PRD & V1 Scope)')}</div>
      <div class="arch-decision-list">${domainQs.map(renderArchQCard).join('')}</div>` : ''}

      ${activeArchCl ? `<label class="arch-notes-box">
        <span>${t('补充架构约束或团队背景（可选，将直接写入架构定稿硬约束）', 'Additional Architecture Constraints or Team Context (Optional)')}</span>
        <input type="text" name="customNotes" value="${e(activeArchCl.custom_notes || '')}" placeholder="${t('例如：团队已有现成 RDS / 预算不超过 5000 元/月 / 必须支持国密或信创', 'e.g. Existing PostgreSQL RDS / monthly budget cap / strict tenant isolation')}">
      </label>` : ''}

      <div class="arch-choice-foot">
        <button type="submit" class="secondary" data-arch-regen="0">${t('锁定选型并更新流程图', 'Lock & Update Diagram')}</button>
        <button type="submit" class="sm-primary" data-arch-regen="1"${archRunning ? ' disabled' : ''}>${archRunning ? t('正在重生成架构…', 'Regenerating SDD…') : t('锁定选型并重生成文档与蓝图', 'Lock & Regenerate SDD + Blueprint')}</button>
      </div>
      <p class="form-error" aria-live="polite"></p>
    </form>
  </div>`

  const covGateHtml = archCov ? `<details class="arch-cov-box">
    <summary>
      <span>
        📊 <b>${t('全链路覆盖校验', 'End-to-End Coverage Check')}</b>: ${t('Step 1 必做能力落位架构图', 'V1 capabilities mapped to architecture')} <b>${archCov.coveredCount}/${archCov.totalV1} (${archCov.coveragePct}%)</b>
        ${archCov.uncovered.length > 0 ? `<span class="hero-meta-chip is-warn">${t(`⚠️ ${archCov.uncovered.length} 项待落位`, `⚠️ ${archCov.uncovered.length} Unmapped`)}</span>` : `<span class="hero-meta-chip is-ok">${t('✓ 全量落位', '✓ All Mapped')}</span>`}
        ${archCov.orphanNodes.length > 0 ? `<span class="hero-meta-chip">${t(`🧩 ${archCov.orphanNodes.length} 个孤儿节点待核查`, `${archCov.orphanNodes.length} Orphan Node(s)`)}</span>` : ''}
        ${archDiff?.hasDiff ? `<span class="hero-meta-chip is-blue">🔀 +${archDiff.addedNodes.length} / ~${archDiff.changedNodes.length} / -${archDiff.removedNodes.length}</span>` : ''}
      </span>
      <small>${t('点击展开明细', 'Expand details')}</small>
    </summary>
    <div class="arch-cov-body">
      ${archCov.uncovered.length > 0 ? `<div class="arch-cov-sec">
        <b>${t(`⚠️ 尚未显式落位到架构节点的 V1 必做能力（${archCov.uncovered.length} 项）：`, `V1 Capabilities not yet mapped to nodes (${archCov.uncovered.length}):`)}</b>
        <div class="arch-chip-row">${archCov.uncovered.slice(0, 12).map(u => `<span class="hero-meta-chip is-warn">${e(u.code)} ${e(u.title)}</span>`).join('')}${archCov.uncovered.length > 12 ? `<span class="hero-meta-chip">+${archCov.uncovered.length - 12}</span>` : ''}</div>
      </div>` : `<p class="arch-cov-ok">${t('✅ 所有 Step 1 勾选的 V1 必做能力均已在架构节点中找到对应承接模块。', 'All V1 Must capabilities from Step 1 are mapped to architecture nodes.')}</p>`}
      ${archCov.orphanNodes.length > 0 ? `<div class="arch-cov-sec">
        <b>${t('🧩 疑似孤儿业务节点（未映射任何 V1 能力，请防过度设计）：', 'Unmapped Nodes (check against over-engineering):')}</b>
        <div class="arch-chip-row">${archCov.orphanNodes.map(o => `<span class="hero-meta-chip">${e(o.id)} ${e(o.title)} (${e(o.lane)})</span>`).join('')}</div>
      </div>` : ''}
      ${archDiff?.hasDiff ? `<div class="arch-cov-sec">
        <b>${t('🔀 架构图版本演进 Diff（对比上一轮生成）：', 'Architecture Diff vs Previous Version:')}</b>
        <div class="arch-chip-row">
          ${archDiff.addedNodes.map(n => `<span class="hero-meta-chip is-ok">+ ${e(n.title)}</span>`).join('')}
          ${archDiff.changedNodes.map(n => `<span class="hero-meta-chip is-blue">~ ${e(n.title)} (${e(n.changes.join('/'))})</span>`).join('')}
          ${archDiff.removedNodes.map(n => `<span class="hero-meta-chip is-warn">- ${e(n.title)}</span>`).join('')}
        </div>
      </div>` : ''}
    </div>
  </details>` : ''

  const step3FlowPane = `<div class="arch-flow-pane">
    <div class="studio-inline-flow">
      <div class="studio-inline-flow-head">
        <h3>${hasDynamicFlow ? t('本项目交互式架构沙盘（点击节点下钻 · 视角切换 · 故障推演 · 导出）', 'Interactive Architecture Sandbox (Click Nodes · Perspectives · Fault Simulation · Export)') : t('通用系统架构骨架图（点击「动态生成」构建本项目专属架构沙盘）', 'Baseline System Skeleton (Generate above for a PRD-tailored Sandbox)')}</h3>
        <div class="row">
          ${hasDynamicFlow
            ? `<span class="hero-meta-chip is-ok">${t('✓ 真实模型动态拓扑', '✓ Dynamic Model Topology')}</span>`
            : `<span class="hero-meta-chip is-warn">${t('本地默认骨架预览（非模型生成）', 'Static Local Skeleton (0 Tokens)')}</span>`}
          <button type="button" class="secondary" data-step3-sub="clarify">${t(`修改 ${activeQuestions.length} 项选型`, `Edit ${activeQuestions.length} Choices`)}</button>
          ${archMapArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(archMapArt.stage_id)}" data-extra="${e(archMapArt.issue_id)}">${t('打开四视图蓝图', 'Open 4-View Blueprint')}</button>` : ''}
        </div>
      </div>
      ${!hasDynamicFlow ? `<div class="lh-attest-row is-mock"><b>${t('来源提示：', 'Source: ')}</b>${t('当前沙盘尚未发起大模型架构澄清，展示的是<b>本地静态默认骨架模板</b>（0 Token）。请前往「① 架构选型澄清」发起真实大模型推导。', 'Showing the <b>local default skeleton</b> (0 tokens). Switch to 1. Architecture Choices to generate a project-specific topology.')}</div>` : ''}
      ${renderGenericArchFlowSvg(activeFlowSpec, activeQuestions, activeAnswers)}
      ${covGateHtml}
    </div>
    <div class="plan-mini-box">
      <h4><span>${t(`已锁定选型 → 实现与工程影响总矩阵（${activeQuestions.length} 项）`, `Locked Stack Decisions -> Implementation Impact Matrix (${activeQuestions.length})`)}</span><small>${t('通用底座与领域分叉的取舍与升档边界', 'Tradeoffs & upgrade thresholds')}</small></h4>
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>${t('归属 / 维度', 'Dimension')}</th><th>${t('已拍板方案', 'Chosen Stack')}</th><th>${t('对代码与实现的直接影响', 'Implementation Impact')}</th><th>${t('延迟 / 成本', 'Latency / Cost')}</th><th>${t('代价与规避边界', 'Tradeoff & Guardrail')}</th></tr></thead>
          <tbody>
            ${activeQuestions.map(def => {
              const picked = pickOptForQ(def)
              if (!picked) return ''
              return `<tr>
                <td><b>${e(def.title)}</b><br><small>${def.scope === 'domain' ? t('🎯 领域分叉', 'Domain') : t('🧱 通用底座', 'Foundation')}</small></td>
                <td><span class="hero-meta-chip is-blue">${e(picked.stackTag || picked.label)}</span></td>
                <td>${e(picked.implImpact || '-')}</td>
                <td>${e(picked.latencyHint || '-')}<br><small>${e(picked.costHint || '-')}</small></td>
                <td>${e(picked.tradeoff || '-')}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </div>`

  const step3DeliverablesPane = `<div class="hero-cards-2">
      <article class="hero-card">
        <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('bookOpen', 16)}</span>${archQ ? `<span class="hero-meta-chip ${archQ.totalScore >= 85 ? 'is-ok' : ''}">${t(`体检 ${archQ.totalScore}/100 (${e(archQ.grade)})`, `Quality ${archQ.totalScore}/100 (${e(archQ.grade)})`)}</span>` : `<span class="hero-meta-chip">${t('待生成', 'Pending')}</span>`}</div>
        <h3>${t('技术架构设计定稿（SDD + SQL DDL + ADR）', 'Architecture Design Document (SDD + SQL DDL + ADR)')}</h3>
        <p>${adrArt
          ? t(
              `已对齐「${e(pLang?.stackTag || '已选语言栈')} / ${e(pData?.stackTag || '已选存储')} / ${e(pDeploy?.stackTag || '已选部署')}」：8 章节完整文档，含 SQL DDL、接口契约、Mermaid 时序图、延迟账本与成本算账。`,
              `Aligned to "${e(pLang?.stackTag || 'Runtime')} / ${e(pData?.stackTag || 'Storage')} / ${e(pDeploy?.stackTag || 'Deploy')}": 8-chapter SDD with SQL DDL, API contracts, Mermaid sequences, latency budget & unit cost math.`,
            )
          : t('先在「① 架构选型澄清」动态出题并拍板，再点右上角生成 8 章架构定稿。', 'Lock decisions in Step 3 sub-tab 1, then generate the 8-chapter SDD.')}</p>
        <div class="hero-card-meta">
          ${(archQ?.dimensions ?? []).slice(0, 4).map(d => `<span class="hero-meta-chip">${e(d.label)} ${d.score}/${d.max}</span>`).join('')}
        </div>
        <div class="hero-card-actions">
          ${adrArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(adrArt.stage_id)}" data-extra="${e(adrArt.issue_id)}">${dsIcon('bookOpen', 14)}<span>${t('阅读 8 章架构文档', 'Read 8-Chapter SDD')}</span></button>` : ''}
        </div>
      </article>

      <article class="hero-card">
        <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('layers', 16)}</span>${archMapArt ? `<span class="hero-meta-chip is-ok">${t('四视图可交互', '4 Interactive Views')}</span>` : `<span class="hero-meta-chip">${t('待绘制', 'Pending')}</span>`}</div>
        <h3>${t('研发级四视图架构实现蓝图', '4-View Engineering Implementation Blueprint')}</h3>
        <p>${archMapArt
          ? t('① 分层技术栈拓扑与代码抽屉 · ② 可逐步推演工程核心流程 · ③ 工程目录树与可执行 DDL · ④ 部署拓扑与升档模拟。', '1. Layered topology & code drawer · 2. Step-through request flows · 3. Repo tree & SQL DDL · 4. Deploy topology & scale simulator.')
          : t('自动生成四视图工程架构蓝图，点击任意模块直接看代码目录、API、SQL 与降级逻辑。', 'Generates an interactive 4-view blueprint mapping modules to folders, APIs, tables & fallbacks.')}</p>
        <div class="hero-card-meta">
          <span class="hero-meta-chip is-blue">${e(pLang?.stackTag || t('待定语言栈', 'Runtime TBD'))}</span>
          <span class="hero-meta-chip">${e(pDeploy?.stackTag || t('待定部署', 'Deploy TBD'))}</span>
        </div>
        <div class="hero-card-actions">
          ${archMapArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(archMapArt.stage_id)}" data-extra="${e(archMapArt.issue_id)}">${dsIcon('layers', 14)}<span>${t('打开四视图架构蓝图', 'Open 4-View Blueprint')}</span></button>` : ''}
        </div>
      </article>
    </div>

    <details class="studio-fold">
      <summary><span>${t(`参与评审的架构专家团（${(archProf.specialists ?? []).length} 位：${e((archProf.specialists ?? []).map(s => s.code).join(' / ') || '待编组')}）与规模设置`, `Architecture Review Specialists (${(archProf.specialists ?? []).length}: ${e((archProf.specialists ?? []).map(s => s.code).join(' / ') || 'Unassigned')}) & Scale`)}</span><small>${t('点击展开', 'Expand')}</small></summary>
      <div class="studio-fold-body">
        <div class="row">
          <button type="button" class="secondary" data-quick-action="recomposeArchitectureTeam" data-id="${e(selected)}">${t('↻ 按 Step 1 功能重编专家团', '↻ Recompose Team from V1 Scope')}</button>
          ${button(t('手动勾选专家与规模档位', 'Configure Scale & Specialists'), 'setArchitectureProfile')}
        </div>
        <div class="spec-grid">
          ${(archProf.specialists ?? []).map(sp => `<div class="spec-card"><strong>${e(sp.name)} ${tag(sp.code || 'CUSTOM')}</strong><small>${e(sp.focus || '')}</small></div>`).join('') || small(t('暂未编组架构专家。', 'No architecture specialists assigned yet.'))}
        </div>
      </div>
    </details>`

  const stage3Html = `<section class="plan-stage-card">
    <div class="plan-stage-head">
      <div>
        <h2>${t('Step 3 · 架构设计（选型澄清 · 交互沙盘 · 文档与蓝图）', 'Step 3 · Architecture Design (Choices · Sandbox · SDD & Blueprint)')}</h2>
        <p>${t('当前定标：', 'Active Target: ')}<b>${scaleNames[archProf.scaleTier] || archProf.scaleTier}</b> · <b>${e(pLang?.stackTag || t('待选语言', 'Runtime TBD'))}</b> · <b>${e(pDeploy?.stackTag || t('待选部署', 'Deploy TBD'))}</b> · <b>${e(pData?.stackTag || t('待选存储', 'Storage TBD'))}</b></p>
      </div>
      <div class="row">
        ${button(t('规模与专家', 'Scale & Experts'), 'setArchitectureProfile')}
        <button type="button" class="secondary" data-quick-action="runRedTeamReview" data-id="${e(selected)}"${archRunning ? ' disabled' : ''}>${archRunning ? t('生成架构中…', 'Generating SDD…') : (hasAdr ? t('↻ 重生成架构', '↻ Regenerate Arch') : t('生成架构定稿', 'Generate SDD'))}</button>
        <button type="button" class="sm-primary" data-quick-action="launchBuildPipeline" data-id="${e(selected)}">${t('启动长程开发 →', 'Launch Build Pipeline →')}</button>
      </div>
    </div>

    ${archRunning ? `<div class="plan-running-banner">
      <div>
        <strong>${t(`Ethan 与 ${(archProf.specialists ?? []).length} 位架构专家正在按您锁定的 ${activeQuestions.length} 项选型生成 8 章架构定稿与四视图蓝图…`, `Ethan and ${(archProf.specialists ?? []).length} specialists are generating the 8-chapter SDD & 4-view blueprint from ${activeQuestions.length} locked choices…`)}</strong>
        <p>${t('预计 60–90 秒自动落盘。', 'Typically finishes in 60–90 seconds.')}</p>
      </div>
      <button type="button" class="secondary" data-page="chat">${t('查看进度 →', 'View Progress →')}</button>
    </div>` : ''}

    <div class="studio-subtabs" role="tablist" aria-label="${t('Step 3 子视图', 'Step 3 Views')}">
      <button type="button" class="studio-subtab${nextStep3Sub === 'clarify' ? ' is-active' : ''}" data-step3-sub="clarify" role="tab" aria-selected="${nextStep3Sub === 'clarify' ? 'true' : 'false'}">${t('① 架构选型澄清 & 影响', '1. Decisions & Impact')} (${activeArchCl ? (archChoicesLocked ? t('已锁定', 'Locked') : t('待拍板', 'Pending')) : t('待动态出题', 'Not Run')})</button>
      <button type="button" class="studio-subtab${nextStep3Sub === 'flow' ? ' is-active' : ''}" data-step3-sub="flow" role="tab" aria-selected="${nextStep3Sub === 'flow' ? 'true' : 'false'}">${t('② 架构总流程图 & 影响矩阵', '2. Interactive Sandbox & Matrix')}</button>
      <button type="button" class="studio-subtab${nextStep3Sub === 'deliverables' ? ' is-active' : ''}" data-step3-sub="deliverables" role="tab" aria-selected="${nextStep3Sub === 'deliverables' ? 'true' : 'false'}">${t('③ 架构文档与四视图蓝图', '3. SDD & 4-View Blueprint')} (${archQ ? `${archQ.totalScore}${t('分', '/100')}` : t('待生成', 'Pending')})</button>
    </div>

    ${nextStep3Sub === 'clarify' ? step3ClarifyPane : nextStep3Sub === 'flow' ? step3FlowPane : step3DeliverablesPane}
  </section>`

  const activeStageHtml = nextPlanStage === 1 ? stage1Html : nextPlanStage === 3 ? stage3Html : stage2Html
  return {
    html: renderLifecycleRail() + stepperHtml + activeStageHtml,
    activePlanProject: nextPlanProject,
    activePlanStage: nextPlanStage,
    activeStep1Sub: nextStep1Sub,
    activeStep3Sub: nextStep3Sub,
    archSelectedNodeId: nextArchSelectedNodeId,
    archFaultNodeId: nextArchFaultNodeId,
    lastArchExportCtx,
  }
}
