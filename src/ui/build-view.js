import { dsIcon } from './ui-kit.js'
import { esc as e } from './markdown.js'
import { t, uiLocale } from './i18n.js'

function formatTokenRange(tokBudget) {
  if (!tokBudget || !tokBudget.low || !tokBudget.high) return ''
  const toWan = n => Math.max(1, Math.round(n / 10000))
  const toK = n => Math.max(10, Math.round(n / 1000))
  return t(
    `约 ${toWan(tokBudget.low)}–${toWan(tokBudget.high)} 万 tok`,
    `~${toK(tokBudget.low)}k–${toK(tokBudget.high)}k tok`,
  )
}

export function renderBuildWorkbenchView({
  board,
  buildSliceMode,
  previewState,
  enforceRealLLM,
  liveTraceEvents = [],
  status,
  memberName,
  formatCommit,
  button,
}) {
  const pipe = (board.pipelines ?? [])[0] ?? null
  const runs = board.runs ?? []
  const tasksList = (board.tasks ?? []).filter(t => t.title)
  const features = board.features ?? []
  const archPlan = board.archSlicePlan ?? null
  const verticalPlan = board.verticalStoryPlan ?? null
  const activePlan = (buildSliceMode === 'arch_topology' ? archPlan : verticalPlan) ?? verticalPlan ?? archPlan ?? null
  const connProv = board.connectionProvenance ?? null
  const effectiveMode = buildSliceMode === 'compact'
    ? 'compact'
    : (buildSliceMode === 'arch_topology' && archPlan)
    ? 'arch_topology'
    : verticalPlan
    ? 'vertical_story'
    : archPlan
    ? 'arch_topology'
    : 'compact'
  const activeRuns = runs.filter(r => ['queued', 'preparing', 'running'].includes(r.status))
  const acceptedRuns = runs.filter(r => r.status === 'accepted')
  const totalRunSteps = runs.reduce((acc, r) => acc + Number(r.steps_count || 0), 0)
  const totalRunTokens = runs.reduce((acc, r) => acc + Number(r.tokens_used || 0), 0)
  const passingFeats = features.filter(f => f.status === 'passing').length
  const mockedFeats = features.filter(f => f.status === 'mocked_pass').length
  const latestAcceptedQr = (() => {
    const ar = acceptedRuns[0]
    if (!ar?.quality_report) return null
    try { return JSON.parse(ar.quality_report) } catch { return null }
  })()
  const activeMockDebtCount = Number(latestAcceptedQr?.targetMockLedger?.mockOrDegradedCount || 0) + mockedFeats

  const latestPropObj = (() => {
    const p = (board.proposals ?? [])[0]
    if (!p?.content) return null
    try { return JSON.parse(p.content) } catch { return null }
  })()
  const specMsMap = new Map(((latestPropObj?.milestones ?? activePlan?.milestones) || []).map(m => [m.id, m]))

  const stageMap = {
    awaiting_spec: t('待启动长程开发', 'Ready to Start Build'),
    planning: t('方案编制中', 'Planning Pipeline'),
    building: t('多里程碑自主编码与门禁核验中', 'Autonomous Slice Coding & Gate Checks'),
    awaiting_design_gate: t('待架构契约停点确认', 'Awaiting Architecture Gate'),
    awaiting_milestone_gate: t('待阶段里程碑确认', 'Awaiting Milestone Gate'),
    awaiting_release: t('全部里程碑与外环门禁已通关（可预览与同步）', 'All Milestones & Gates Passed (Ready to Preview & Sync)'),
    released: t('当前波次已验收发布（可预览、同步或启动下一波次）', 'Current wave released (preview, sync, or launch next wave)'),
  }
  const stageText = stageMap[pipe?.stage] || pipe?.stage || t('就绪', 'Ready')
  const plannedStageCount = effectiveMode === 'compact' ? 3 : (activePlan?.milestones?.length || 3)
  const plannedStepBudget = effectiveMode === 'compact'
    ? 90
    : (activePlan?.estimatedStepsBudget || (plannedStageCount * 36))
  const tokRangeText = formatTokenRange(
    effectiveMode === 'vertical_story' && verticalPlan?.estimatedTokensBudget
      ? verticalPlan.estimatedTokensBudget
      : { low: plannedStepBudget * 5500, high: plannedStepBudget * 11500 },
  )

  const pvMockChip = previewState?.running && previewState?.mockLedger
    ? (previewState.mockLedger.mockOrDegradedCount > 0
        ? `<span class="hero-meta-chip is-warn" title="${e(previewState.mockLedger.summary)}">${t(`预览含 ${previewState.mockLedger.mockOrDegradedCount} 项挂牌沙箱桩`, `Preview uses ${previewState.mockLedger.mockOrDegradedCount} declared sandbox mock(s)`)}</span>`
        : `<span class="hero-meta-chip is-ok">${t('预览 0 外部 Mock 桩', 'Preview 0 External Mocks')}</span>`)
    : ''
  const readyRuns = runs.filter(r => r.status === 'ready')
  const primaryActionHtml = activeRuns.length > 0
    ? `<span class="hero-meta-chip is-blue">${t(`${activeRuns.length} 个阶段执行中…`, `${activeRuns.length} stage(s) running…`)}</span>`
    : previewState?.running
    ? `${pvMockChip}<a class="button-link sm-primary" href="${e(previewState.url)}" target="_blank" rel="noopener">${dsIcon('external', 13)}<span>${t('打开运行预览', 'Open Preview')}</span></a><button type="button" class="secondary" data-quick-action="stopPreview">${t('停止预览', 'Stop Preview')}</button>`
    : (acceptedRuns.length > 0 || readyRuns.length > 0)
    ? `<button type="button" class="sm-primary" data-quick-action="startPreview">${dsIcon('play', 13)}<span>${t('启动本地预览', 'Start Preview')}</span></button>`
    : `<button type="button" class="sm-primary" data-quick-action="launchBuildPipeline" data-id="${e(effectiveMode)}">${dsIcon('play', 13)}<span>${t(`启动开发 (${plannedStageCount} 阶段 · ≤${plannedStepBudget} 步)`, `Start Build (${plannedStageCount} stages · <=${plannedStepBudget} steps)`)}</span></button>`

  const syncRepoHtml = acceptedRuns.length > 0
    ? (activeMockDebtCount > 0
        ? `<button type="button" class="secondary" data-form="syncReleaseMockConfirm">${t('带桩同步', 'Sync (With Sandbox)')}</button>`
        : `<button type="button" class="secondary" data-quick-action="syncRelease">${t('同步回仓库', 'Sync to Repo')}</button>`)
    : ''

  const overflowMenuHtml = `<details class="dsh-more-menu">
    <summary class="secondary">${t('更多 ▾', 'More ▾')}</summary>
    <div class="dsh-menu-popover">
      ${(activeRuns.length === 0 && runs.length > 0)
        ? `<button type="button" class="dsh-menu-item" data-quick-action="launchBuildPipeline" data-id="${e(effectiveMode)}" data-extra="restart">${dsIcon('refresh', 13)}<span>${t(`重跑流水线 (${plannedStageCount} 阶段 · ${tokRangeText})`, `Re-run Pipeline (${plannedStageCount} stages · ${tokRangeText})`)}</span></button>`
        : ''}
      <button type="button" class="dsh-menu-item" data-form="enqueueRoleTaskForm">${dsIcon('layers', 13)}<span>${t('批量派入任务池', 'Batch Enqueue Tasks')}</span></button>
      ${runs.length > 0 ? `<button type="button" class="dsh-menu-item" data-form="promoteRetroSkill">${dsIcon('sparkles', 13)}<span>${t('沉淀为可复用 SKILL', 'Promote Reusable SKILL')}</span></button>` : ''}
      <button type="button" class="dsh-menu-item" data-form="referenceBlueprintModal">${dsIcon('gitBranch', 13)}<span>${t('标杆仓定标拆解', 'Reference Repo Teardown')}</span></button>
      <button type="button" class="dsh-menu-item" data-quick-action="planProjectWaves">${dsIcon('refresh', 13)}<span>${t('刷新波次规划', 'Refresh Wave Roadmap')}</span></button>
    </div>
  </details>`

  const kindMeta = {
    design: { badge: t('架构契约', 'Arch Contract'), desc: t('产出 docs/02-design.md 并过结构核验与跨角色同行评审', 'Generates docs/02-design.md and runs structure & peer review gates') },
    qa_contract: { badge: t('QA 锁卷', 'QA Lock'), desc: t('独立 QA 按切片落盘测试文件，SHA-256 锁定为只读锚点防篡改', 'Independent QA writes slice tests and locks anchors with SHA-256') },
    build: { badge: t('切片编码', 'Slice Build'), desc: t('继承上游提交增量开发 → 前缀累进回归 → Anti-Stub → 终局 CDP 与独立 QA', 'Builds incrementally -> progressive regression -> Anti-Stub -> Chrome CDP & Cold QA') },
  }

  const hasTasksDoc = (board.stageArtifacts ?? []).some(a => a.stage_id === '03-tasks')
  const dm = verticalPlan?.designManifest ?? null
  const subSliceChips = (verticalPlan?.storyComplexityReport ?? [])
    .filter(r => r.subSliceCount > 1)
    .map(r => `<span class="hero-meta-chip is-blue">${e(r.storyCode)} → ${e(r.subSliceCodes.join(' + '))}</span>`)
    .join('')
  const wbsPreviewHtml = activePlan ? `<details class="arch-cov-box lh-wbs-box"${tasksList.length === 0 ? ' open' : ''}>
    <summary>
      <span>
        ${effectiveMode === 'vertical_story'
          ? t(`<b>垂直用户故事拆单计划 (docs/03-tasks.md)</b> · 2 契约阶段 + ${activePlan.totalSlices} 编码切片 · 上限 ≤${plannedStepBudget} 步（${tokRangeText}）`, `<b>Vertical Story Slice Plan (docs/03-tasks.md)</b> · 2 contract stages + ${activePlan.totalSlices} coding slices · max <=${plannedStepBudget} steps (${tokRangeText})`)
          : t(`<b>架构拓扑拆单与测试矩阵</b> · 2 契约阶段 + ${activePlan.totalSlices} 编码切片`, `<b>Architecture Topology Slice Matrix</b> · 2 contract stages + ${activePlan.totalSlices} coding slices`)}
        ${subSliceChips}
        ${dm?.hasPrototype ? `<span class="hero-meta-chip is-ok">${t(`已挂载原型 (${Math.round((dm.prototypeBytes || 0) / 1024)} KB)`, `Prototype Attached (${Math.round((dm.prototypeBytes || 0) / 1024)} KB)`)}</span>` : ''}
      </span>
      <small>${t('展开拆单明细', 'Expand Slice Matrix')}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="lh-qa-callout">
        ${effectiveMode === 'vertical_story'
          ? `<strong>${t('垂直全栈拆单与防退化机制：', 'Vertical Full-Stack Slicing & Regression Guards:')}</strong>
             <span>${t('① 设计事实源自动挂载至 <code>_upstream/design-specs/</code>；② 底座与业务种子先行（<code>src/seed.mjs</code>）；③ 每个 <code>[US]</code> 切片声明 <code>ownedFiles</code>，同步交付后端路由与前端视图；④ M2 锁定 API + UI 双轨测试卷，终审执行 Chrome CDP 实测与冷启动独立 QA。', '(1) Design specs mounted at <code>_upstream/design-specs/</code>; (2) Foundation + deterministic seed first (<code>src/seed.mjs</code>); (3) Each <code>[US]</code> slice declares <code>ownedFiles</code> across routes & UI; (4) M2 locks API + UI test contracts, followed by Chrome CDP & cold-start QA.')}</span>
             ${hasTasksDoc ? ` ${button(t('查看完整 03-tasks.md', 'Open 03-tasks.md'), 'viewArtifact', '03-tasks')}` : ''}`
          : `<strong>${t('分层测试介入原则：', 'Layered Test Verification:')}</strong>
             <span>${t(`M2 一次性预埋 ${activePlan.totalSlices} 套只读测试卷；中间切片确定性前缀回归零额外 LLM 消耗；终局全量测试 + Chrome CDP + 冷启动独立 QA。`, `M2 pre-locks ${activePlan.totalSlices} read-only test suites; intermediate slices run deterministic prefix regressions; final build runs full tests + Chrome CDP + cold QA.`)}</span>`}
      </div>
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>${t('阶段', 'Stage')}</th><th>${effectiveMode === 'vertical_story' ? t('切片与目标文件 (ownedFiles)', 'Slice & Target Files (ownedFiles)') : t('架构切片职责', 'Slice Responsibility')}</th><th>${effectiveMode === 'vertical_story' ? t('前端门户与微交互 (uiAnchors)', 'Portals & UI Anchors') : t('架构节点与目录', 'Arch Nodes & Dirs')}</th><th>${t('关联节点 / 条款', 'Nodes / Clauses')}</th><th>${t('双轨测试卷与门禁', 'Test Contract & Gates')}</th></tr></thead>
          <tbody>
            ${activePlan.milestones.map(m => `<tr>
              <td><b><code>${e(m.id)}</code></b>${m.storyCode ? `<br><span class="hero-meta-chip is-blue">${e(m.storyCode)}</span>` : ''}</td>
              <td>
                <b>${e(m.title)}</b>
                ${m.hasHighRiskL2 ? `<br><span class="hero-meta-chip is-warn">${t('L2 高危事务', 'L2 High-Risk Tx')}</span>` : ''}
                ${(m.ownedFiles?.length) ? `<br><small class="dsh-file-links">${m.ownedFiles.slice(0, 5).map(f => `<button type="button" class="dsh-inline-file-btn" data-open-file="${e(f)}" title="${t(`在「文件」视图中打开 ${e(f)}`, `Open ${e(f)} in Files view`)}"><code>${e(f)}</code></button>`).join(' ')}${m.ownedFiles.length > 5 ? ` +${m.ownedFiles.length - 5}` : ''}</small>` : ''}
              </td>
              <td>
                ${m.portalId ? `<span class="hero-meta-chip is-ok">[data-portal="${e(m.portalId)}"] ${e(m.portalTitle || '')}</span><br>` : ''}
                ${(m.uiAnchors?.length)
                  ? `<small>${m.uiAnchors.slice(0, 4).map(ua => `• ${e(ua)}`).join('<br>')}</small>`
                  : (m.archNodeTitles?.length ? m.archNodeTitles.map(nt => `<span class="hero-meta-chip">${e(nt)}</span>`).join(' ') : `<small>${t('全局全栈契约', 'Full-Stack Contract')}</small>`)}
              </td>
              <td>
                ${(m.archNodeTitles?.length) ? m.archNodeTitles.map(nt => `<span class="hero-meta-chip">${e(nt)}</span>`).join(' ') : ''}
                ${(m.featureIds?.length) ? `<br><small class="lh-feat-ref">${t('条款', 'Clauses')}: ${e(m.featureIds.join(', '))}</small>` : (!m.archNodeTitles?.length ? '<small>-</small>' : '')}
              </td>
              <td>
                <span class="lh-qa-badge">${e(m.qaPolicyLabel || '')}</span>
                ${m.cumulativeTestFiles?.length ? `<br><small><code>${e(m.stageKind === 'qa_contract' ? t(`生成 ${m.cumulativeTestFiles.length} 套 API+UI 测试`, `Generates ${m.cumulativeTestFiles.length} API+UI suites`) : `${t('累进', 'Prefix')}: ${m.cumulativeTestFiles.map(f => f.replace('test/', '')).join(' + ')}`)}</code></small>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </details>` : ''

  const milestoneCards = tasksList.length ? tasksList.map((taskRow, idx) => {
    const taskRuns = runs.filter(r => r.task_id === taskRow.id)
    const latestRun = taskRuns[0] ?? null
    const msMeta = taskRow.milestone_id ? specMsMap.get(taskRow.milestone_id) : null
    const km = kindMeta[taskRow.stage_kind] || kindMeta.build
    const st = latestRun?.status || 'pending'
    const isLive = ['queued', 'preparing', 'running'].includes(st)
    const isPass = st === 'accepted'
    const isFail = ['failed', 'rejected'].includes(st)
    const isFinalBuild = idx === tasksList.length - 1 && taskRow.stage_kind === 'build'
    const actions = []
    if (latestRun) {
      actions.push(button(t('轨迹与证据', 'Trace & Evidence'), 'runDetails', latestRun.id))
      if (isLive) actions.push(button(t('暂停存盘', 'Pause & Save'), 'stop', latestRun.id), button(t('客诉插单', 'Interrupt'), 'interrupt', latestRun.id))
      if (st === 'unknown') actions.push(button(t('核查退出', 'Reconcile'), 'reconcile', latestRun.id))
      if (st === 'ready') {
        if (pipe?.pending_gate_run_id === latestRun.id) {
          actions.push(`<button type="button" class="sm-primary" data-quick-action="quickApproveStageGate" data-id="${e(latestRun.id)}">${t('批准放行', 'Approve Gate')}</button>`)
          actions.push(button(t('审阅 / 打回', 'Review / Reject'), 'stageGateReview', latestRun.id))
        } else {
          actions.push(button(t('通过', 'Accept'), 'acceptRun', latestRun.id), button(t('退回重修', 'Auto-Repair'), 'rejectAndRepair', latestRun.id))
        }
      }
      if (latestRun.commit_sha) {
        actions.push(`<button type="button" class="ghost" data-open-run-diff="${e(latestRun.id)}" title="${t('在文件工作台审阅本切片红绿 Diff', 'Inspect commit diff in Files view')}">${dsIcon('gitBranch', 12)}<span>Diff</span></button>`)
        if (st === 'accepted') {
          actions.push(`<button type="button" class="ghost" data-form="revertCommitConfirm" data-id="${e(latestRun.commit_sha)}" data-extra="${e(taskRow.title || '')}" title="${t('通过非破坏性 git revert 回滚该提交', 'Revert this commit safely via git revert')}">${t('回滚', 'Revert')}</button>`)
        }
      }
      if (isFail) actions.push(button(t('↻ 自动重修', '↻ Auto-Repair'), 'rejectAndRepair', latestRun.id))
      if (['paused', 'failed'].includes(st) && (latestRun.resume_commit || latestRun.commit_sha)) {
        actions.push(`<button type="button" class="sm-primary" data-quick-action="resumeFromCheckpoint" data-id="${e(latestRun.id)}">${t('从检查点恢复', 'Resume Checkpoint')}</button>`)
      }
    }
    const latestQr = (() => {
      if (!latestRun?.quality_report) return null
      try { return JSON.parse(latestRun.quality_report) } catch { return null }
    })()
    const att = latestQr?.llmAttestation ?? null
    const attestHtml = att
      ? (att.callFailed
          ? `<div class="lh-attest-row is-err"><b>${t('远端调用阻断（零 Mock 兜底）：', 'Remote Call Blocked (Zero-Mock Fallback): ')}</b><code>${e(att.endpointHost)}</code> · <code>${e(att.requestedModel || att.returnedModel)}</code>${att.quotaExhausted ? ` · ${t('API 余额不足', 'Insufficient quota')}${att.remainingBalance ? ` (${e(att.remainingBalance)})` : ''}` : ` · ${t('调用异常', 'Call failed')}`}</div>`
          : att.callKind === 'loopback_or_mock'
          ? `<div class="lh-attest-row is-mock"><b>${t('本地回环 / Mock 告警：', 'Loopback / Mock Warning: ')}</b><code>${e(att.endpointHost)}</code> · <code>${e(att.returnedModel)}</code> · ${t(`${att.httpCalls || 0} 次请求（非真实远端模型）`, `${att.httpCalls || 0} call(s) (non-remote)`)}</div>`
          : att.callKind === 'local_ollama'
          ? `<div class="lh-attest-row is-ollama"><b>${t('本机 Ollama：', 'Local Ollama: ')}</b><code>${e(att.returnedModel)}</code> · ${t(`${att.httpCalls || 0} 次请求`, `${att.httpCalls || 0} calls`)} · ${(att.totalTokens || 0).toLocaleString(uiLocale())} tok · ${((att.elapsedMs || 0) / 1000).toFixed(1)}s</div>`
          : `<div class="lh-attest-row is-real"><b>${t('实调回执：', 'Verified Call: ')}</b><code>${e(att.returnedModel)}</code> @ <code>${e(att.endpointHost)}</code> · <span class="ds-num">${att.httpCalls || 0}</span> ${t('次请求', 'calls')} · <span class="ds-num">${(att.totalTokens || 0).toLocaleString(uiLocale())}</span> tok · <span class="ds-num">${((att.elapsedMs || 0) / 1000).toFixed(1)}s</span>${att.sampleRequestId ? ` · Req <code>${e(String(att.sampleRequestId).slice(0, 18))}</code>` : ''}</div>`)
      : (isLive
          ? `<div class="lh-attest-row ${connProv?.isMockOrLoopback ? 'is-mock' : 'is-real'}">${connProv?.isMockOrLoopback ? t(`正在调用本地回环端点 ${e(connProv?.endpointHost || '')}…`, `Calling local loopback endpoint ${e(connProv?.endpointHost || '')}…`) : t(`正在调用远端模型 ${e(connProv?.primaryModel || '')} @ ${e(connProv?.endpointHost || '')}…`, `Calling remote model ${e(connProv?.primaryModel || '')} @ ${e(connProv?.endpointHost || '')}…`)}</div>`
          : '')
    return `<article class="lh-stage-card${isLive ? ' is-live' : isPass ? ' is-pass' : isFail ? ' is-fail' : ''}">
      <div class="lh-stage-top">
        <div class="lh-stage-title">
          <span class="lh-step-num">${idx + 1}</span>
          <div>
            <strong>${e(taskRow.title)}</strong>
            <div class="lh-stage-chips">
              <span class="hero-meta-chip${taskRow.stage_kind === 'qa_contract' ? ' is-blue' : ''}">${e(km.badge)}</span>
              ${latestRun ? `<span class="hero-meta-chip ${isPass ? 'is-ok' : isFail ? 'is-warn' : isLive ? 'is-blue' : ''}">${e(status(st))}${latestRun.attempt > 1 ? t(` · 第 ${latestRun.attempt} 轮`, ` · Round ${latestRun.attempt}`) : ''}</span>` : `<span class="hero-meta-chip">${t('待执行', 'Pending')}</span>`}
              ${latestRun ? `<span class="hero-meta-chip">${e(memberName(latestRun.member_id))}</span>` : ''}
              ${latestRun?.steps_count ? `<span class="hero-meta-chip ds-num">${latestRun.steps_count} ${t('步', 'steps')} · ${(latestRun.tokens_used || 0).toLocaleString(uiLocale())} tok</span>` : ''}
              ${latestRun?.commit_sha ? `<span class="hero-meta-chip ds-num">${e(formatCommit(latestRun.commit_sha))}</span>` : (latestRun?.resume_commit ? `<span class="hero-meta-chip is-blue ds-num">${t('检查点', 'Checkpoint')} ${e(formatCommit(latestRun.resume_commit))}</span>` : '')}
            </div>
          </div>
        </div>
        <div class="row">${actions.join('')}</div>
      </div>
      ${attestHtml}
      ${(!isPass && (msMeta?.ownedFiles?.length || msMeta?.cumulativeTestFiles?.length)) ? `<div class="lh-node-map">${msMeta?.ownedFiles?.length ? msMeta.ownedFiles.slice(0, 3).map(f => `<button type="button" class="hero-meta-chip dsh-chip-link" data-open-file="${e(f)}">${e(f)}</button>`).join('') : ''}${msMeta?.cumulativeTestFiles?.length ? msMeta.cumulativeTestFiles.slice(0, 2).map(f => `<button type="button" class="hero-meta-chip is-blue dsh-chip-link" data-open-file="${e(f)}">${t('测试', 'Test')}: ${e(f.replace('test/', ''))}</button>`).join('') : ''}</div>` : ''}
      <p class="lh-stage-desc">${e(latestRun?.detail || msMeta?.qaPolicyLabel || km.desc)}</p>
      ${taskRow.stage_kind === 'build' && isPass ? `<div class="lh-gate-strip">
        <span class="hero-meta-chip is-ok">${t('✓ 锚点完好', '✓ Anchors Intact')}</span>
        <span class="hero-meta-chip is-ok">✓ ${msMeta?.sliceOrder && !isFinalBuild ? t(`前缀回归 (01..0${msMeta.sliceOrder})`, `Prefix Regression (01..0${msMeta.sliceOrder})`) : t('全量契约测试', 'Full Contract Suite')}</span>
        <span class="hero-meta-chip is-ok">✓ Anti-Stub</span>
        ${latestQr?.targetMockLedger ? `<span class="hero-meta-chip ${latestQr.targetMockLedger.mockOrDegradedCount > 0 ? 'is-warn' : 'is-ok'}">${latestQr.targetMockLedger.mockOrDegradedCount > 0 ? t(`挂牌 ${latestQr.targetMockLedger.mockOrDegradedCount} 项沙箱桩`, `${latestQr.targetMockLedger.mockOrDegradedCount} Sandbox Mock(s)`) : t('✓ 0 外部仿真桩', '✓ 0 External Mocks')}</span>` : ''}
        ${isFinalBuild ? `<span class="hero-meta-chip is-ok">${t('✓ Chrome CDP 零报错', '✓ Chrome CDP Clean')}</span><span class="hero-meta-chip is-ok">${t('✓ 独立 QA 终审通过', '✓ Cold-Start QA Pass')}</span>` : ''}
      </div>` : ''}
    </article>`
  }).join('') : `<div class="lh-empty-box">
    <strong>${t('尚未启动长程多里程碑开发任务', 'Long-Horizon Multi-Slice Build Not Started')}</strong>
    <p>${t(`系统已根据 Step 3 架构图规划好 ${plannedStageCount} 个开发切片与测试策略（上限 ≤${plannedStepBudget} 步 · ${tokRangeText}），点击右上角启动即可在隔离 Git Worktree 中推进。`, `Planned ${plannedStageCount} delivery slices from your Step 3 architecture (max <=${plannedStepBudget} steps · ${tokRangeText}). Click Start Build above to run in isolated Git worktrees.`)}</p>
  </div>`

  const curGateMode = pipe?.gate_mode || 'fast'
  const curPermMode = board.permissionMode || pipe?.permission_mode || 'auto'
  const pendingToolApprovals = (board.toolApprovals ?? []).filter(a => a.status === 'pending')
  const recentCheckpoints = board.recentCheckpoints ?? []
  const infraSuggested = board.suggestedInfraSpecs ?? []
  const infraSum = board.infraSummary ?? { total: 0, realCount: 0, dockerCount: 0, fallbackCount: 0, reachableCount: 0, unreachableCount: 0, uninitializedSuggestedCount: 0 }

  const compactControlsBarHtml = `<div class="dsh-strategy-bar">
    ${(verticalPlan || archPlan) ? `<div class="dsh-strat-group" role="group" aria-label="${t('拆单策略', 'Slicing Mode')}">
      <span class="dsh-strat-lbl">${t('切单', 'Slices')}</span>
      <div class="ds-seg">
        ${verticalPlan ? `<button type="button" class="ds-seg-btn${effectiveMode === 'vertical_story' ? ' is-active' : ''}" data-slice-mode="vertical_story">${t(`垂直故事 (${verticalPlan.milestones.length})`, `Stories (${verticalPlan.milestones.length})`)}</button>` : ''}
        ${archPlan ? `<button type="button" class="ds-seg-btn${effectiveMode === 'arch_topology' ? ' is-active' : ''}" data-slice-mode="arch_topology">${t(`架构拓扑 (${archPlan.milestones.length})`, `Topology (${archPlan.milestones.length})`)}</button>` : ''}
        <button type="button" class="ds-seg-btn${effectiveMode === 'compact' ? ' is-active' : ''}" data-slice-mode="compact">${t('紧凑 (3)', 'Compact (3)')}</button>
      </div>
      <span class="dsh-budget-hint ds-num" title="${t('启动前预估阶段步数上限与大模型 Token 区间', 'Estimated step ceiling & LLM token range')}">${t(`上限 ≤${plannedStepBudget} 步`, `max <=${plannedStepBudget} steps`)} · ${tokRangeText}</span>
    </div>` : ''}

    <div class="dsh-strat-group" role="group" aria-label="${t('执行权限模式', 'Permission Mode')}">
      <span class="dsh-strat-lbl">${t('权限', 'Permission')}</span>
      <div class="ds-seg">
        <button type="button" class="ds-seg-btn${curPermMode === 'plan' ? ' is-active' : ''}" data-permission-mode="plan" title="${t('只读分析与规划，拦截写文件与 Shell 命令', 'Read-only planning: blocks file writes & shell')}">${t('Plan 只读', 'Plan Read-Only')}</button>
        <button type="button" class="ds-seg-btn${curPermMode === 'ask' ? ' is-active' : ''}" data-permission-mode="ask" title="${t('写入文件与执行 Shell 前暂停等待人工审批', 'Pause for approval before mutating files or running shell')}">${t('Ask 逐次', 'Ask Each')}</button>
        <button type="button" class="ds-seg-btn${curPermMode === 'auto' ? ' is-active' : ''}" data-permission-mode="auto" title="${t('工作区内自动放行工具执行（高危命令仍拦截）', 'Auto-approve workspace actions (destructive shell still gated)')}">${t('Auto 自动', 'Auto Allow')}</button>
      </div>
    </div>

    <div class="dsh-strat-group" role="group" aria-label="${t('阶段停点策略', 'Stage Gate Mode')}">
      <span class="dsh-strat-lbl">${t('停点', 'Gates')}</span>
      <div class="ds-seg">
        <button type="button" class="ds-seg-btn${curGateMode === 'step_by_step' ? ' is-active' : ''}" data-gate-mode="step_by_step" title="${t('每做完一个阶段立即暂停供预览检查', 'Pause after every slice')}">${t('逐阶段停', 'Every Slice')}</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'milestone' ? ' is-active' : ''}" data-gate-mode="milestone" title="${t('架构与中间里程碑完成后暂停确认', 'Pause at architecture & milestone boundaries')}">${t('里程碑', 'Milestones')}</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'standard' ? ' is-active' : ''}" data-gate-mode="standard" title="${t('仅在 M1 架构契约完成后暂停', 'Pause only after M1 architecture contract')}">${t('仅架构', 'Arch Only')}</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'fast' ? ' is-active' : ''}" data-gate-mode="fast" title="${t('全自动连跑至终局验收', 'Run continuously to final QA gate')}">${t('全自动', 'Full Auto')}</button>
      </div>
    </div>

    <div class="dsh-strat-right">
      ${connProv ? `<button type="button" class="dsh-ghost-pill ${connProv.isMockOrLoopback ? 'is-warn' : 'is-ok'}" data-toggle-real-only="1" title="${t('点击切换强制真实大模型网关保护', 'Toggle real remote LLM enforcement')}">
        <span class="ds-badge-dot"></span>
        <span>${e(connProv.primaryModel || connProv.endpointHost)}</span>
        <small>${enforceRealLLM ? t('禁Mock', 'No-Mock') : t('允许回环', 'Loopback OK')}</small>
      </button>` : ''}
      ${(infraSum.total === 0 && infraSuggested.length > 0)
        ? `<button type="button" class="dsh-ghost-pill" data-quick-action="syncInfraManifest">${dsIcon('plus', 12)}<span>${t('生成环境契约', 'Generate Infra Contract')}</span></button>`
        : ''}
      ${infraSum.total > 0
        ? `<button type="button" class="dsh-ghost-pill" data-quick-action="hotBindAndReverifyInfra" title="${t('注入真连接串热重启预览并复测转正', 'Hot-bind real credentials and re-verify')}">${dsIcon('refresh', 12)}<span>${t('热重启复测', 'Hot Re-Verify')}</span></button>`
        : ''}
      <button type="button" class="dsh-ghost-pill" data-form="infraBindingsModal">
        ${dsIcon('database', 12)}
        <span>${t('环境', 'Infra')} (${infraSum.realCount ? `${infraSum.realCount}${t('真',' real')}` : ''}${infraSum.realCount && infraSum.fallbackCount ? '/' : ''}${infraSum.fallbackCount ? `${infraSum.fallbackCount}${t('降级',' sandbox')}` : (!infraSum.realCount ? (infraSum.total || infraSuggested.length) : '')})</span>
      </button>
    </div>
  </div>`

  const refBp = board.referenceBlueprint ?? null
  const waveMap = board.waveRoadmap ?? { currentWave: 1, nextLaunchableWave: null, waves: [] }
  const waveList = Array.isArray(waveMap.waves) ? waveMap.waves : []
  const nextWaveNum = waveMap.nextLaunchableWave
  const waveCellsHtml = waveList.map(w => {
    const stTone = w.status === 'released' ? 'ds-badge-success' : w.status === 'building' ? 'ds-badge-brand' : ''
    const stText = w.status === 'released' ? t('已发布', 'Released') : w.status === 'building' ? t('演进构建中', 'Building') : t('待演进', 'Planned')
    const featCount = Array.isArray(w.features) ? w.features.length : 0
    const lockCount = Array.isArray(w.lockedTestFiles) ? w.lockedTestFiles.length : 0
    return `<div class="wave-cell${w.waveNumber === waveMap.currentWave ? ' is-active' : ''}">
      <div class="wave-cell-top">
        <strong class="wave-cell-title">Wave ${w.waveNumber}</strong>
        <span class="ds-badge ${stTone}"><span class="ds-badge-dot"></span>${stText}</span>
      </div>
      <div class="wave-cell-meta">${e(String(w.title || '').replace(/^Wave\s*\d+\s*·\s*/, ''))}</div>
      <div class="wave-cell-meta ds-num">${t(`条款 ${featCount} 项`, `${featCount} clauses`)}${lockCount > 0 ? t(` · 锁定前序测试 ${lockCount} 套`, ` · ${lockCount} locked tests`) : ''}${w.releasedCommit ? ` · <code>${e(String(w.releasedCommit).slice(0, 8))}</code>` : ''}</div>
    </div>`
  }).join('')

  const waveAndBlueprintBarHtml = `<div class="wave-blueprint-box">
    <div class="wave-head">
      <div class="wave-head-main">
        ${dsIcon('layers', 15)}
        <b>${t('多波次渐进演进与标杆定标', 'Multi-Wave Evolution & Reference Benchmark')}</b>
        ${refBp
          ? `<span class="hero-meta-chip is-ok">${t(`已对标 ${e(refBp.repoName)} (${e(refBp.complexityTier)} · ${(refBp.totals?.totalLines || 0).toLocaleString()} LOC · ${refBp.recommendedPlanningBudget?.recommendedSubSlicesPerHeavyPortal || 2} 子切片)`, `Benchmarked ${e(refBp.repoName)} (${e(refBp.complexityTier)} · ${(refBp.totals?.totalLines || 0).toLocaleString()} LOC · ${refBp.recommendedPlanningBudget?.recommendedSubSlicesPerHeavyPortal || 2} sub-slices)`)}</span>`
          : `<span class="hero-meta-chip">${t('可绑定本地标杆代码仓以校准拆单深度并沉淀 Vault 模式', 'Bind a reference repo to calibrate slicing depth')}</span>`}
      </div>
      <div class="row">
        <button type="button" class="secondary" data-form="referenceBlueprintModal">${dsIcon('gitBranch', 13)}<span>${refBp ? `${t('标杆定标', 'Reference Repo')} (${e(refBp.repoName)})` : t('标杆定标', 'Reference Repo')}</span></button>
        ${(nextWaveNum && activeRuns.length === 0)
          ? `<button type="button" class="secondary is-accent" data-quick-action="launchNextWave" data-id="${nextWaveNum}">${dsIcon('zap', 13)}<span>${t(`启动 Wave ${nextWaveNum} 演进`, `Launch Wave ${nextWaveNum}`)}</span></button>`
          : ''}
      </div>
    </div>
    ${waveCellsHtml ? `<div class="wave-strip">${waveCellsHtml}</div>` : ''}
  </div>`

  const pausedGateRun = (pipe?.pending_gate_run_id ? runs.find(r => r.id === pipe.pending_gate_run_id) : null)
    || readyRuns[0]
    || null
  const pausedGateTask = pausedGateRun ? tasksList.find(x => x.id === pausedGateRun.task_id) : null
  const isGateStop = Boolean(pausedGateRun && pausedGateRun.status === 'ready')
  const stageStopBannerHtml = isGateStop ? `<div class="lh-qa-callout">
    <strong>${t('阶段停点已就绪：', 'Stage Gate Ready: ')}<code>${e(pausedGateTask?.milestone_id || 'STAGE')}</code> ${e(pausedGateTask?.title || '')}</strong>
    <span>${t(`当前阶段已完成编码与门禁核验（${pausedGateRun.commit_sha ? `提交 <code>${e(formatCommit(pausedGateRun.commit_sha))}</code> · ` : ''}${e(pausedGateRun.detail || '门禁已通过')}），流水线已按停点策略暂停推进。`, `Stage finished coding & gate checks (${pausedGateRun.commit_sha ? `commit <code>${e(formatCommit(pausedGateRun.commit_sha))}</code> · ` : ''}${e(pausedGateRun.detail || 'checks passed')}). Paused per gate policy.`)}</span>
    <div class="row">
      ${previewState?.running
        ? `<a class="button-link" href="${e(previewState.url)}" target="_blank" rel="noopener">${t(`打开本地预览 (${e(previewState.url)}) ↗`, `Open Preview (${e(previewState.url)}) ↗`)}</a><button type="button" class="secondary" data-quick-action="startPreview">${t('重启预览', 'Restart Preview')}</button>`
        : `<button type="button" class="secondary" data-quick-action="startPreview">${t('启动本地预览', 'Start Preview')}</button>`}
      ${pipe?.pending_gate_run_id === pausedGateRun.id
        ? `<button type="button" class="sm-primary" data-quick-action="quickApproveStageGate" data-id="${e(pausedGateRun.id)}">${t('批准放行下一阶段', 'Approve Next Stage')}</button>${button(t('审阅 / 打回重修', 'Review / Reject'), 'stageGateReview', pausedGateRun.id)}`
        : `${button(t('确认验收通过', 'Accept Deliverable'), 'acceptRun', pausedGateRun.id)}${button(t('提意见退回重修', 'Request Changes'), 'rejectAndRepair', pausedGateRun.id)}`}
    </div>
  </div>` : ''

  const allFeatsPassing = features.length > 0 && passingFeats === features.length && mockedFeats === 0
  const featLedgerHtml = features.length ? `<details class="arch-cov-box dsh-ledger-fold"${allFeatsPassing ? '' : ' open'}>
    <summary>
      <span>
        <b>${t('原子功能验收账本', 'Atomic Feature Verification Ledger')}</b> · ${t('真链路通过', 'Real-Path Pass')} <b class="ds-num">${passingFeats}/${features.length}</b>${mockedFeats ? ` · ${t('带桩待转正', 'Sandbox Pending')} <b class="ds-num">${mockedFeats}</b>` : ''}
        <span class="hero-meta-chip ${allFeatsPassing ? 'is-ok' : 'is-warn'}">${allFeatsPassing ? t('✓ 全部真链路通过', '✓ All Real-Path Passing') : t('含待核验/带桩项', 'Has Pending / Sandbox')}</span>
      </span>
      <small>${allFeatsPassing ? t('点击展开完整明细', 'Click to expand ledger') : t('点击收起', 'Collapse')}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>${t('编号', 'ID')}</th><th>${t('功能模块', 'Feature')}</th><th>${t('可观察验收标准', 'Acceptance Criteria')}</th><th>${t('状态与独立 QA 证据', 'Status & QA Evidence')}</th></tr></thead>
          <tbody>
            ${features.map(f => `<tr>
              <td><code>${e(f.id)}</code></td>
              <td><b>${e(f.title)}</b></td>
              <td>${e(f.acceptance)}</td>
              <td>
                <span class="hero-meta-chip ${f.status === 'passing' ? 'is-ok' : f.status === 'mocked_pass' ? 'is-warn' : ''}">${f.status === 'passing' ? t('✓ 真链路通过', '✓ Real-Path Pass') : f.status === 'mocked_pass' ? t('带桩通过 (待转正)', 'Sandbox Pass (Pending Live Key)') : t('○ 待核验', '○ Pending')}</span>
                ${f.evidence ? `<br><small>${e(f.evidence)}</small>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </details>` : ''

  const tp = board.taskPool ?? null
  const taskPoolActiveOpen = Boolean(tp && (tp.queuedCount > 0 || (activeRuns.length > 0 && tp.runningCount > 0)))
  const taskPoolBoxHtml = tp ? `<details class="arch-cov-box lh-wbs-box"${taskPoolActiveOpen ? ' open' : ''}>
    <summary>
      <span>
        <b>${t('角色优先级任务池', 'Role Priority Task Pool')}</b> · ${t('执行中', 'Running')} <b class="ds-num">${tp.runningCount}</b> · ${t('排队中', 'Queued')} <b class="ds-num">${tp.queuedCount}</b>
      </span>
      <small>${t(`展开任务池 (${(tp.items ?? []).length})`, `Expand Task Pool (${(tp.items ?? []).length})`)}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="row">
        <button type="button" class="secondary" data-form="enqueueRoleTaskForm">${t('＋ 批量派入任务', '+ Enqueue Tasks')}</button>
      </div>
      ${(tp.items ?? []).length ? `<div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>${t('优先级', 'Priority')}</th><th>${t('执行角色', 'Assignee')}</th><th>${t('通道', 'Lane')}</th><th>${t('任务与路由依据', 'Task & Routing Reason')}</th><th>${t('状态', 'Status')}</th><th>${t('操作 / 摘要', 'Actions / Summary')}</th></tr></thead>
          <tbody>
            ${(tp.items ?? []).slice(0, 14).map(it => {
              const pLbl = it.priority === 0 ? t('P0 抢占', 'P0 Preempt') : it.priority === 1 ? t('P1 协同', 'P1 Collab') : it.priority === 2 ? t('P2 工程', 'P2 Build') : t('P3 巡检', 'P3 Watch')
              const stLbl = it.state === 'running' ? t('执行中', 'Running') : it.state === 'queued' ? t('排队中', 'Queued') : it.state === 'superseded' ? t('插话合并', 'Superseded') : it.state === 'cancelled' ? t('已取消', 'Cancelled') : it.state === 'failed' ? t('阻断', 'Blocked') : t('✓ 已完成', '✓ Done')
              return `<tr>
                <td><span class="hero-meta-chip ${it.priority === 0 ? 'is-warn' : it.priority === 1 ? 'is-blue' : ''}">${e(pLbl)}</span></td>
                <td><b>@${e(it.assigneeName)}</b></td>
                <td><small>${it.lane === 'heavy_work' ? t('Worktree 重通道', 'Heavy Worktree Lane') : t('只读快通道', 'Fast Read-Only Lane')}</small></td>
                <td><b>${e(it.title)}</b>${it.routeReason ? `<br><small class="tp-reason">${e(it.routeReason)}</small>` : ''}</td>
                <td><span class="hero-meta-chip ${it.state === 'done' ? 'is-ok' : it.state === 'running' ? 'is-blue' : (it.state === 'failed' || it.state === 'superseded') ? 'is-warn' : ''}">${e(stLbl)}</span></td>
                <td>${it.state === 'queued' ? `<div class="row"><button type="button" class="secondary" data-quick-action="prioritizePoolTask" data-id="${e(it.id)}">${t('插队 P0', 'Boost P0')}</button><button type="button" class="secondary" data-quick-action="cancelPoolTask" data-id="${e(it.id)}">${t('取消', 'Cancel')}</button></div>` : `<small>${e((it.resultSummary || '-').slice(0, 48))}</small>`}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>` : `<p class="empty">${t('当前任务池空闲，在群聊发话、批量派单或启动流水线后会自动按角色与优先级入池调度。', 'Task pool is idle. Messages, dispatches, and pipeline tasks schedule here by priority.')}</p>`}
    </div>
  </details>` : ''

  const usage = board.usage ?? {}
  const repoInst = board.repoInstructions ?? []
  const cacheRate = Number(usage.cacheHitRate ?? 0)
  const estUsd = Number(usage.estimatedCostUsd ?? 0)
  const parBatches = Number(usage.parallelToolBatches ?? 0)
  const parCalls = Number(usage.parallelToolCalls ?? 0)
  const byMember = Array.isArray(usage.byMember) ? usage.byMember : []
  const traceCount = Array.isArray(liveTraceEvents) ? liveTraceEvents.length : 0
  const toolApprovalBannerHtml = pendingToolApprovals.length
    ? `<div class="dsh-approval-panel">${pendingToolApprovals.slice(0, 3).map(ap => `<article class="dsh-approval-card">
        <div class="dsh-approval-head">
          <div class="row">
            <span class="hero-meta-chip is-warn">${t('待人工放行', 'Needs Approval')}</span>
            <b><code>${e(ap.tool_name)}</code></b>
            <small class="ds-num">Step ${ap.step} · ${e(ap.risk_level)}</small>
          </div>
          <div class="row">
            <button type="button" class="sm-primary" data-quick-action="decideToolApproval" data-id="${e(ap.id)}" data-extra="approved">${t('批准本次', 'Approve Once')}</button>
            <button type="button" class="secondary" data-quick-action="decideToolApproval" data-id="${e(ap.id)}" data-extra="approved_session">${t('本轮免批', 'Allow Session')}</button>
            <button type="button" class="secondary" data-form="rejectToolApproval" data-id="${e(ap.id)}">${t('拒绝', 'Reject')}</button>
          </div>
        </div>
        ${ap.preview_diff ? `<pre class="dsh-approval-preview">${e(ap.preview_diff)}</pre>` : ''}
      </article>`).join('')}${pendingToolApprovals.length > 3 ? `<button type="button" class="ghost" data-page="approvals">${t(`查看全部 ${pendingToolApprovals.length} 项待审工具调用 ›`, `View all ${pendingToolApprovals.length} pending approvals ›`)}</button>` : ''}</div>`
    : ''

  const checkpointsBoxHtml = recentCheckpoints.length
    ? `<div class="dsh-checkpoint-strip">
        <div class="dsh-checkpoint-head"><strong>${t('最近步骤检查点 (Git Tree Snapshot)', 'Recent Step Checkpoints (Git Snapshots)')}</strong><small>${t('支持 1 键无损回退工作区到任意写入前/后状态', '1-click lossless workspace rewind to any recorded step')}</small></div>
        <div class="dsh-checkpoint-list">
          ${recentCheckpoints.slice(0, 6).map(ck => `<div class="dsh-checkpoint-row">
            <span class="hero-meta-chip ds-num">Step ${ck.step}</span>
            <b><code>${e(ck.tool_name)}</code></b>
            <span class="dsh-checkpoint-path">${e(ck.touched_path || ck.summary || '')}</span>
            <code class="dsh-checkpoint-sha">${e(String(ck.tree_commit || '').slice(0, 10))}</code>
            <button type="button" class="secondary" data-quick-action="rewindCheckpoint" data-id="${e(ck.id)}" data-extra="${e(ck.run_id)}">${t('回退至此步', 'Rewind Here')}</button>
          </div>`).join('')}
        </div>
      </div>`
    : ''

  const traceListHtml = traceCount
    ? `<div class="lh-trace-feed" id="live-trace-feed">${liveTraceEvents.slice(-30).reverse().map(ev =>
        `<div class="lh-trace-row is-${e(ev.kind || 'tool')}"><span class="lh-trace-time ds-num">${e(ev.time || '')}</span><span class="lh-trace-kind">${e(ev.kind || 'event')}</span><span class="lh-trace-body">${e(ev.body || '')}</span></div>`,
      ).join('')}</div>`
    : `<div class="lh-trace-feed" id="live-trace-feed"><p class="empty">${t('运行切片或发起分析时，这里会通过 SSE 实时滚动展示工具调用、并行读取加速、压缩与门禁事件。', 'SSE streams live tool calls, parallel read batches, context compaction, and gate checks here during execution.')}</p></div>`

  const observatoryHtml = `<details class="arch-cov-box lh-observatory"${activeRuns.length > 0 ? ' open' : ''}>
    <summary>
      <span>
        ${dsIcon('activity', 13)}
        <b>${t('成本、缓存与实时执行观测', 'Cost, Cache & Live Execution Telemetry')}</b>
        <span class="hero-meta-chip ds-num">${t('预估费用', 'Est.')} $${estUsd.toFixed(estUsd < 0.01 && estUsd > 0 ? 4 : 2)}</span>
        <span class="hero-meta-chip ${cacheRate >= 20 ? 'is-ok' : ''} ds-num">${t('Cache 命中', 'Cache Hit')} ${cacheRate.toFixed(1)}%</span>
        ${parBatches > 0 ? `<span class="hero-meta-chip is-blue ds-num">${t(`⚡ 并行只读 ${parBatches} 批 (${parCalls} 次)`, `⚡ ${parBatches} Parallel Batches (${parCalls} calls)`)}</span>` : ''}
        ${repoInst.length ? `<span class="hero-meta-chip is-ok">${t(`✓ 已继承 ${e(repoInst.map(r => r.path).join(' / '))}`, `✓ Loaded ${e(repoInst.map(r => r.path).join(' / '))}`)}</span>` : ''}
      </span>
      <small>${t('展开明细与实时流', 'Expand Metrics & Trace')}${traceCount ? ` (${traceCount})` : ''}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="lh-obs-grid">
        <div class="lh-obs-stat"><span>${t('累计总 Token', 'Total Tokens')}</span><strong class="ds-num">${Number(usage.totalTokens || totalRunTokens || 0).toLocaleString(uiLocale())}</strong><small class="ds-num">${t('输入', 'In')} ${(usage.promptTokens || 0).toLocaleString(uiLocale())} · ${t('输出', 'Out')} ${(usage.completionTokens || 0).toLocaleString(uiLocale())}</small></div>
        <div class="lh-obs-stat"><span>${t('Prompt Cache 命中', 'Prompt Cache Hit Rate')}</span><strong class="ds-num">${cacheRate.toFixed(1)}%</strong><small class="ds-num">${t('命中', 'Cached')} ${(usage.cachedInputTokens || 0).toLocaleString(uiLocale())} tok</small></div>
        <div class="lh-obs-stat"><span>${t('参考费用估算', 'Estimated Cost')}</span><strong class="ds-num">$${estUsd.toFixed(estUsd < 0.01 && estUsd > 0 ? 4 : 2)}</strong><small>${t('按公开单价估算 · Ollama 为 $0', 'Estimated from public pricing · $0 for local Ollama')}</small></div>
        <div class="lh-obs-stat"><span>${t('只读工具并行加速', 'Parallel Read Batches')}</span><strong class="ds-num">${parBatches} ${t('批', 'batches')} / ${parCalls} ${t('次', 'calls')}</strong><small>${t('多文件 read/search 自动并发', 'Concurrent read/grep/glob batches')}</small></div>
      </div>
      ${byMember.length ? `<div class="arch-impact-wrap"><table class="trace-table"><thead><tr><th>${t('角色成员', 'Agent')}</th><th>${t('岗位与权限', 'Role & Profile')}</th><th>${t('执行轮次', 'Runs')}</th><th>${t('累计步数', 'Steps')}</th><th>${t('Token 消耗', 'Tokens')}</th><th>${t('参考费用', 'Cost')}</th></tr></thead><tbody>${byMember.map(m => {
        const bm = (board.members ?? []).find(row => row.id === m.memberId || row.name === m.name)
        const role = bm ? (board.roles ?? []).find(r => r.id === bm.role_id && r.version === bm.role_version) : null
        const cRole = bm ? (board.companyBindings ?? []).find(b => b.local_role === bm.role_id)?.role_id : ''
        const nBind = (board.roleBindings ?? []).find(b => b.roleId === cRole || b.roleId === bm?.role_id)
        const tProfile = nBind?.toolProfile ?? (cRole === 'qa' ? 'qa_verify' : cRole === 'engineering' ? 'scoped_write' : 'readonly')
        return `<tr><td><b>${e(m.name)}</b></td><td>${role ? `<span class="hero-meta-chip">${e(role.title)}</span> ` : ''}<code class="dsh-inline-code">${e(tProfile)}</code></td><td class="ds-num">${m.runs}</td><td class="ds-num">${m.steps}</td><td class="ds-num">${m.tokens.toLocaleString(uiLocale())}</td><td class="ds-num">$${Number(m.costUsd || 0).toFixed(4)}</td></tr>`
      }).join('')}</tbody></table></div>` : ''}
      <div class="lh-trace-box">
        <div class="lh-trace-head">
          <strong>${t('实时执行与工具轨迹流 (SSE)', 'Live Tool & Gate Trace Stream (SSE)')}</strong>
          <div class="row">
            <button type="button" class="ghost" data-open-project-diff="1">${dsIcon('gitBranch', 12)}<span>${t('审阅当前仓库 Diff', 'Inspect Repo Diff')}</span></button>
          </div>
        </div>
        ${traceListHtml}
      </div>
      ${checkpointsBoxHtml}
    </div>
  </details>`

  return `<section class="plan-stage-card dsh-build-stage">
    <div class="plan-stage-head">
      <div>
        <h2>${t('长程开发与外环验收', 'Long-Horizon Build & Verification')}</h2>
        <p>${e(stageText)} · ${t('累计', 'Total')} <span class="ds-num">${totalRunSteps}</span> ${t('步', 'steps')} / <span class="ds-num">${totalRunTokens.toLocaleString(uiLocale())}</span> tok · ${t('预估', 'Est.')} <span class="ds-num">$${estUsd.toFixed(estUsd < 0.01 && estUsd > 0 ? 4 : 2)}</span> · ${t('条款', 'Clauses')} <b class="ds-num">${passingFeats}/${features.length}</b></p>
      </div>
      <div class="row">
        ${syncRepoHtml}
        ${primaryActionHtml}
        ${overflowMenuHtml}
      </div>
    </div>

    <div id="live-trace" class="live-trace"${activeRuns.length ? '' : ' hidden'}>${activeRuns.length ? t('正在实时监听内置 Agent Loop 执行步骤、工具调用与外环质量门禁事件…', 'Streaming live Agent Loop tool calls and verification gates…') : ''}</div>

    ${compactControlsBarHtml}
    ${toolApprovalBannerHtml}
    ${observatoryHtml}
    ${waveAndBlueprintBarHtml}
    ${stageStopBannerHtml}
    ${taskPoolBoxHtml}
    ${wbsPreviewHtml}
    <div class="lh-stage-list">${milestoneCards}</div>
    ${featLedgerHtml}
  </section>`
}
