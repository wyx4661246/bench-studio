import { dsIcon } from './ui-kit.js'
import { esc as e } from './markdown.js'

function formatTokenRange(tokBudget) {
  if (!tokBudget || !tokBudget.low || !tokBudget.high) return ''
  const toWan = n => Math.max(1, Math.round(n / 10000))
  return `约 ${toWan(tokBudget.low)}–${toWan(tokBudget.high)} 万 tok`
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
    awaiting_spec: '待启动长程开发',
    planning: '方案编制中',
    building: '多里程碑自主编码与门禁核验中',
    awaiting_design_gate: '待架构契约停点确认',
    awaiting_milestone_gate: '待阶段里程碑确认',
    awaiting_release: '全部里程碑与外环门禁已通关（可预览与同步）',
    released: '当前波次已验收发布（可预览、同步或启动下一波次）',
  }
  const stageText = stageMap[pipe?.stage] || pipe?.stage || '就绪'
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
        ? `<span class="hero-meta-chip is-warn" title="${e(previewState.mockLedger.summary)}">预览含 ${previewState.mockLedger.mockOrDegradedCount} 项挂牌沙箱桩</span>`
        : `<span class="hero-meta-chip is-ok">预览 0 外部 Mock 桩</span>`)
    : ''
  const readyRuns = runs.filter(r => r.status === 'ready')
  const primaryActionHtml = activeRuns.length > 0
    ? `<span class="hero-meta-chip is-blue">${activeRuns.length} 个阶段执行中…</span>`
    : previewState?.running
    ? `${pvMockChip}<a class="button-link sm-primary" href="${e(previewState.url)}" target="_blank" rel="noopener">${dsIcon('external', 13)}<span>打开运行预览</span></a><button type="button" class="secondary" data-quick-action="stopPreview">停止预览</button>`
    : (acceptedRuns.length > 0 || readyRuns.length > 0)
    ? `<button type="button" class="sm-primary" data-quick-action="startPreview">${dsIcon('play', 13)}<span>启动本地预览</span></button>`
    : `<button type="button" class="sm-primary" data-quick-action="launchBuildPipeline" data-id="${e(effectiveMode)}">${dsIcon('play', 13)}<span>启动开发 (${plannedStageCount} 阶段 · ≤${plannedStepBudget} 步)</span></button>`

  const syncRepoHtml = acceptedRuns.length > 0
    ? (activeMockDebtCount > 0
        ? `<button type="button" class="secondary" data-form="syncReleaseMockConfirm">带桩同步</button>`
        : `<button type="button" class="secondary" data-quick-action="syncRelease">同步回仓库</button>`)
    : ''

  const overflowMenuHtml = `<details class="dsh-more-menu">
    <summary class="secondary">更多 ▾</summary>
    <div class="dsh-menu-popover">
      ${(activeRuns.length === 0 && runs.length > 0)
        ? `<button type="button" class="dsh-menu-item" data-quick-action="launchBuildPipeline" data-id="${e(effectiveMode)}" data-extra="restart">${dsIcon('refresh', 13)}<span>重跑流水线 (${plannedStageCount} 阶段 · ${tokRangeText})</span></button>`
        : ''}
      <button type="button" class="dsh-menu-item" data-form="enqueueRoleTaskForm">${dsIcon('layers', 13)}<span>批量派入任务池</span></button>
      ${runs.length > 0 ? `<button type="button" class="dsh-menu-item" data-form="promoteRetroSkill">${dsIcon('sparkles', 13)}<span>沉淀为可复用 SKILL</span></button>` : ''}
      <button type="button" class="dsh-menu-item" data-form="referenceBlueprintModal">${dsIcon('gitBranch', 13)}<span>标杆仓定标拆解</span></button>
      <button type="button" class="dsh-menu-item" data-quick-action="planProjectWaves">${dsIcon('refresh', 13)}<span>刷新波次规划</span></button>
    </div>
  </details>`

  const kindMeta = {
    design: { badge: '架构契约', desc: '产出 docs/02-design.md 并过结构核验与跨角色同行评审' },
    qa_contract: { badge: 'QA 锁卷', desc: '独立 QA 按切片落盘测试文件，SHA-256 锁定为只读锚点防篡改' },
    build: { badge: '切片编码', desc: '继承上游提交增量开发 → 前缀累进回归 → Anti-Stub → 终局 CDP 与独立 QA' },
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
          ? `<b>垂直用户故事拆单计划 (docs/03-tasks.md)</b> · 2 契约阶段 + ${activePlan.totalSlices} 编码切片 · 上限 ≤${plannedStepBudget} 步（${tokRangeText}）`
          : `<b>架构拓扑拆单与测试矩阵</b> · 2 契约阶段 + ${activePlan.totalSlices} 编码切片`}
        ${subSliceChips}
        ${dm?.hasPrototype ? `<span class="hero-meta-chip is-ok">已挂载原型 (${Math.round((dm.prototypeBytes || 0) / 1024)} KB)</span>` : ''}
      </span>
      <small>展开拆单明细</small>
    </summary>
    <div class="arch-cov-body">
      <div class="lh-qa-callout">
        ${effectiveMode === 'vertical_story'
          ? `<strong>垂直全栈拆单与防退化机制：</strong>
             <span>① 设计事实源自动挂载至 <code>_upstream/design-specs/</code>；② 底座与业务种子先行（<code>src/seed.mjs</code>）；③ 每个 <code>[US]</code> 切片声明 <code>ownedFiles</code>，同步交付后端路由与前端视图；④ M2 锁定 API + UI 双轨测试卷，终审执行 Chrome CDP 实测与冷启动独立 QA。</span>
             ${hasTasksDoc ? ` ${button('查看完整 03-tasks.md', 'viewArtifact', '03-tasks')}` : ''}`
          : `<strong>分层测试介入原则：</strong>
             <span>M2 一次性预埋 ${activePlan.totalSlices} 套只读测试卷；中间切片确定性前缀回归零额外 LLM 消耗；终局全量测试 + Chrome CDP + 冷启动独立 QA。</span>`}
      </div>
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>阶段</th><th>${effectiveMode === 'vertical_story' ? '切片与目标文件 (ownedFiles)' : '架构切片职责'}</th><th>${effectiveMode === 'vertical_story' ? '前端门户与微交互 (uiAnchors)' : '架构节点与目录'}</th><th>关联节点 / 条款</th><th>双轨测试卷与门禁</th></tr></thead>
          <tbody>
            ${activePlan.milestones.map(m => `<tr>
              <td><b><code>${e(m.id)}</code></b>${m.storyCode ? `<br><span class="hero-meta-chip is-blue">${e(m.storyCode)}</span>` : ''}</td>
              <td>
                <b>${e(m.title)}</b>
                ${m.hasHighRiskL2 ? '<br><span class="hero-meta-chip is-warn">L2 高危事务</span>' : ''}
                ${(m.ownedFiles?.length) ? `<br><small class="dsh-file-links">${m.ownedFiles.slice(0, 5).map(f => `<button type="button" class="dsh-inline-file-btn" data-open-file="${e(f)}" title="在「文件」视图中打开 ${e(f)}"><code>${e(f)}</code></button>`).join(' ')}${m.ownedFiles.length > 5 ? ` +${m.ownedFiles.length - 5}` : ''}</small>` : ''}
              </td>
              <td>
                ${m.portalId ? `<span class="hero-meta-chip is-ok">[data-portal="${e(m.portalId)}"] ${e(m.portalTitle || '')}</span><br>` : ''}
                ${(m.uiAnchors?.length)
                  ? `<small>${m.uiAnchors.slice(0, 4).map(ua => `• ${e(ua)}`).join('<br>')}</small>`
                  : (m.archNodeTitles?.length ? m.archNodeTitles.map(nt => `<span class="hero-meta-chip">${e(nt)}</span>`).join(' ') : '<small>全局全栈契约</small>')}
              </td>
              <td>
                ${(m.archNodeTitles?.length) ? m.archNodeTitles.map(nt => `<span class="hero-meta-chip">${e(nt)}</span>`).join(' ') : ''}
                ${(m.featureIds?.length) ? `<br><small class="lh-feat-ref">条款: ${e(m.featureIds.join(', '))}</small>` : (!m.archNodeTitles?.length ? '<small>-</small>' : '')}
              </td>
              <td>
                <span class="lh-qa-badge">${e(m.qaPolicyLabel || '')}</span>
                ${m.cumulativeTestFiles?.length ? `<br><small><code>${e(m.stageKind === 'qa_contract' ? `生成 ${m.cumulativeTestFiles.length} 套 API+UI 测试` : `累进: ${m.cumulativeTestFiles.map(f => f.replace('test/', '')).join(' + ')}`)}</code></small>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </details>` : ''

  const milestoneCards = tasksList.length ? tasksList.map((t, idx) => {
    const taskRuns = runs.filter(r => r.task_id === t.id)
    const latestRun = taskRuns[0] ?? null
    const msMeta = t.milestone_id ? specMsMap.get(t.milestone_id) : null
    const km = kindMeta[t.stage_kind] || kindMeta.build
    const st = latestRun?.status || 'pending'
    const isLive = ['queued', 'preparing', 'running'].includes(st)
    const isPass = st === 'accepted'
    const isFail = ['failed', 'rejected'].includes(st)
    const isFinalBuild = idx === tasksList.length - 1 && t.stage_kind === 'build'
    const actions = []
    if (latestRun) {
      actions.push(button('轨迹与证据', 'runDetails', latestRun.id))
      if (isLive) actions.push(button('暂停存盘', 'stop', latestRun.id), button('客诉插单', 'interrupt', latestRun.id))
      if (st === 'unknown') actions.push(button('核查退出', 'reconcile', latestRun.id))
      if (st === 'ready') {
        if (pipe?.pending_gate_run_id === latestRun.id) {
          actions.push(`<button type="button" class="sm-primary" data-quick-action="quickApproveStageGate" data-id="${e(latestRun.id)}">批准放行</button>`)
          actions.push(button('审阅 / 打回', 'stageGateReview', latestRun.id))
        } else {
          actions.push(button('通过', 'acceptRun', latestRun.id), button('退回重修', 'rejectAndRepair', latestRun.id))
        }
      }
      if (latestRun.commit_sha) {
        actions.push(`<button type="button" class="ghost" data-open-run-diff="${e(latestRun.id)}" title="在文件工作台审阅本切片红绿 Diff">${dsIcon('gitBranch', 12)}<span>Diff</span></button>`)
        if (st === 'accepted') {
          actions.push(`<button type="button" class="ghost" data-form="revertCommitConfirm" data-id="${e(latestRun.commit_sha)}" data-extra="${e(t.title || '')}" title="通过非破坏性 git revert 回滚该提交">回滚</button>`)
        }
      }
      if (isFail) actions.push(button('↻ 自动重修', 'rejectAndRepair', latestRun.id))
      if (['paused', 'failed'].includes(st) && (latestRun.resume_commit || latestRun.commit_sha)) {
        actions.push(`<button type="button" class="sm-primary" data-quick-action="resumeFromCheckpoint" data-id="${e(latestRun.id)}">从检查点恢复</button>`)
      }
    }
    const latestQr = (() => {
      if (!latestRun?.quality_report) return null
      try { return JSON.parse(latestRun.quality_report) } catch { return null }
    })()
    const att = latestQr?.llmAttestation ?? null
    const attestHtml = att
      ? (att.callFailed
          ? `<div class="lh-attest-row is-err"><b>远端调用阻断（零 Mock 兜底）：</b><code>${e(att.endpointHost)}</code> · <code>${e(att.requestedModel || att.returnedModel)}</code>${att.quotaExhausted ? ` · API 余额不足${att.remainingBalance ? `（剩余 ${e(att.remainingBalance)}）` : ''}` : ' · 调用异常'}</div>`
          : att.callKind === 'loopback_or_mock'
          ? `<div class="lh-attest-row is-mock"><b>本地回环 / Mock 告警：</b><code>${e(att.endpointHost)}</code> · <code>${e(att.returnedModel)}</code> · ${att.httpCalls || 0} 次请求（非真实远端模型）</div>`
          : att.callKind === 'local_ollama'
          ? `<div class="lh-attest-row is-ollama"><b>本机 Ollama：</b><code>${e(att.returnedModel)}</code> · ${att.httpCalls || 0} 次请求 · ${(att.totalTokens || 0).toLocaleString()} tok · ${((att.elapsedMs || 0) / 1000).toFixed(1)}s</div>`
          : `<div class="lh-attest-row is-real"><b>实调回执：</b><code>${e(att.returnedModel)}</code> @ <code>${e(att.endpointHost)}</code> · <span class="ds-num">${att.httpCalls || 0}</span> 次请求 · <span class="ds-num">${(att.totalTokens || 0).toLocaleString()}</span> tok · <span class="ds-num">${((att.elapsedMs || 0) / 1000).toFixed(1)}s</span>${att.sampleRequestId ? ` · Req <code>${e(String(att.sampleRequestId).slice(0, 18))}</code>` : ''}</div>`)
      : (isLive
          ? `<div class="lh-attest-row ${connProv?.isMockOrLoopback ? 'is-mock' : 'is-real'}">${connProv?.isMockOrLoopback ? `正在调用本地回环端点 ${e(connProv?.endpointHost || '')}…` : `正在调用远端模型 ${e(connProv?.primaryModel || '')} @ ${e(connProv?.endpointHost || '')}…`}</div>`
          : '')
    return `<article class="lh-stage-card${isLive ? ' is-live' : isPass ? ' is-pass' : isFail ? ' is-fail' : ''}">
      <div class="lh-stage-top">
        <div class="lh-stage-title">
          <span class="lh-step-num">${idx + 1}</span>
          <div>
            <strong>${e(t.title)}</strong>
            <div class="lh-stage-chips">
              <span class="hero-meta-chip${t.stage_kind === 'qa_contract' ? ' is-blue' : ''}">${e(km.badge)}</span>
              ${latestRun ? `<span class="hero-meta-chip ${isPass ? 'is-ok' : isFail ? 'is-warn' : isLive ? 'is-blue' : ''}">${e(status(st))}${latestRun.attempt > 1 ? ` · 第 ${latestRun.attempt} 轮` : ''}</span>` : '<span class="hero-meta-chip">待执行</span>'}
              ${latestRun ? `<span class="hero-meta-chip">${e(memberName(latestRun.member_id))}</span>` : ''}
              ${latestRun?.steps_count ? `<span class="hero-meta-chip ds-num">${latestRun.steps_count} 步 · ${(latestRun.tokens_used || 0).toLocaleString()} tok</span>` : ''}
              ${latestRun?.commit_sha ? `<span class="hero-meta-chip ds-num">${e(formatCommit(latestRun.commit_sha))}</span>` : (latestRun?.resume_commit ? `<span class="hero-meta-chip is-blue ds-num">检查点 ${e(formatCommit(latestRun.resume_commit))}</span>` : '')}
            </div>
          </div>
        </div>
        <div class="row">${actions.join('')}</div>
      </div>
      ${attestHtml}
      ${(!isPass && (msMeta?.ownedFiles?.length || msMeta?.cumulativeTestFiles?.length)) ? `<div class="lh-node-map">${msMeta?.ownedFiles?.length ? msMeta.ownedFiles.slice(0, 3).map(f => `<button type="button" class="hero-meta-chip dsh-chip-link" data-open-file="${e(f)}">${e(f)}</button>`).join('') : ''}${msMeta?.cumulativeTestFiles?.length ? msMeta.cumulativeTestFiles.slice(0, 2).map(f => `<button type="button" class="hero-meta-chip is-blue dsh-chip-link" data-open-file="${e(f)}">测试: ${e(f.replace('test/', ''))}</button>`).join('') : ''}</div>` : ''}
      <p class="lh-stage-desc">${e(latestRun?.detail || msMeta?.qaPolicyLabel || km.desc)}</p>
      ${t.stage_kind === 'build' && isPass ? `<div class="lh-gate-strip">
        <span class="hero-meta-chip is-ok">✓ 锚点完好</span>
        <span class="hero-meta-chip is-ok">✓ ${msMeta?.sliceOrder && !isFinalBuild ? `前缀回归 (01..0${msMeta.sliceOrder})` : '全量契约测试'}</span>
        <span class="hero-meta-chip is-ok">✓ Anti-Stub</span>
        ${latestQr?.targetMockLedger ? `<span class="hero-meta-chip ${latestQr.targetMockLedger.mockOrDegradedCount > 0 ? 'is-warn' : 'is-ok'}">${latestQr.targetMockLedger.mockOrDegradedCount > 0 ? `挂牌 ${latestQr.targetMockLedger.mockOrDegradedCount} 项沙箱桩` : '✓ 0 外部仿真桩'}</span>` : ''}
        ${isFinalBuild ? '<span class="hero-meta-chip is-ok">✓ Chrome CDP 零报错</span><span class="hero-meta-chip is-ok">✓ 独立 QA 终审通过</span>' : ''}
      </div>` : ''}
    </article>`
  }).join('') : `<div class="lh-empty-box">
    <strong>尚未启动长程多里程碑开发任务</strong>
    <p>系统已根据 Step 3 架构图规划好 ${plannedStageCount} 个开发切片与测试策略（上限 ≤${plannedStepBudget} 步 · ${tokRangeText}），点击右上角启动即可在隔离 Git Worktree 中推进。</p>
  </div>`

  const curGateMode = pipe?.gate_mode || 'fast'
  const curPermMode = board.permissionMode || pipe?.permission_mode || 'auto'
  const pendingToolApprovals = (board.toolApprovals ?? []).filter(a => a.status === 'pending')
  const recentCheckpoints = board.recentCheckpoints ?? []
  const infraSuggested = board.suggestedInfraSpecs ?? []
  const infraSum = board.infraSummary ?? { total: 0, realCount: 0, dockerCount: 0, fallbackCount: 0, reachableCount: 0, unreachableCount: 0, uninitializedSuggestedCount: 0 }

  const compactControlsBarHtml = `<div class="dsh-strategy-bar">
    ${(verticalPlan || archPlan) ? `<div class="dsh-strat-group" role="group" aria-label="拆单策略">
      <span class="dsh-strat-lbl">切单</span>
      <div class="ds-seg">
        ${verticalPlan ? `<button type="button" class="ds-seg-btn${effectiveMode === 'vertical_story' ? ' is-active' : ''}" data-slice-mode="vertical_story">垂直故事 (${verticalPlan.milestones.length})</button>` : ''}
        ${archPlan ? `<button type="button" class="ds-seg-btn${effectiveMode === 'arch_topology' ? ' is-active' : ''}" data-slice-mode="arch_topology">架构拓扑 (${archPlan.milestones.length})</button>` : ''}
        <button type="button" class="ds-seg-btn${effectiveMode === 'compact' ? ' is-active' : ''}" data-slice-mode="compact">紧凑 (3)</button>
      </div>
      <span class="dsh-budget-hint ds-num" title="启动前预估阶段步数上限与大模型 Token 区间">上限 ≤${plannedStepBudget} 步 · ${tokRangeText}</span>
    </div>` : ''}

    <div class="dsh-strat-group" role="group" aria-label="执行权限模式">
      <span class="dsh-strat-lbl">权限</span>
      <div class="ds-seg">
        <button type="button" class="ds-seg-btn${curPermMode === 'plan' ? ' is-active' : ''}" data-permission-mode="plan" title="只读分析与规划，拦截写文件与 Shell 命令">Plan 只读</button>
        <button type="button" class="ds-seg-btn${curPermMode === 'ask' ? ' is-active' : ''}" data-permission-mode="ask" title="写入文件与执行 Shell 前暂停等待人工审批">Ask 逐次</button>
        <button type="button" class="ds-seg-btn${curPermMode === 'auto' ? ' is-active' : ''}" data-permission-mode="auto" title="工作区内自动放行工具执行（高危命令仍拦截）">Auto 自动</button>
      </div>
    </div>

    <div class="dsh-strat-group" role="group" aria-label="阶段停点策略">
      <span class="dsh-strat-lbl">停点</span>
      <div class="ds-seg">
        <button type="button" class="ds-seg-btn${curGateMode === 'step_by_step' ? ' is-active' : ''}" data-gate-mode="step_by_step" title="每做完一个阶段立即暂停供预览检查">逐阶段停</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'milestone' ? ' is-active' : ''}" data-gate-mode="milestone" title="架构与中间里程碑完成后暂停确认">里程碑</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'standard' ? ' is-active' : ''}" data-gate-mode="standard" title="仅在 M1 架构契约完成后暂停">仅架构</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'fast' ? ' is-active' : ''}" data-gate-mode="fast" title="全自动连跑至终局验收">全自动</button>
      </div>
    </div>

    <div class="dsh-strat-right">
      ${connProv ? `<button type="button" class="dsh-ghost-pill ${connProv.isMockOrLoopback ? 'is-warn' : 'is-ok'}" data-toggle-real-only="1" title="点击切换强制真实大模型网关保护">
        <span class="ds-badge-dot"></span>
        <span>${e(connProv.primaryModel || connProv.endpointHost)}</span>
        <small>${enforceRealLLM ? '禁Mock' : '允许回环'}</small>
      </button>` : ''}
      ${(infraSum.total === 0 && infraSuggested.length > 0)
        ? `<button type="button" class="dsh-ghost-pill" data-quick-action="syncInfraManifest">${dsIcon('plus', 12)}<span>生成环境契约</span></button>`
        : ''}
      ${infraSum.total > 0
        ? `<button type="button" class="dsh-ghost-pill" data-quick-action="hotBindAndReverifyInfra" title="注入真连接串热重启预览并复测转正">${dsIcon('refresh', 12)}<span>热重启复测</span></button>`
        : ''}
      <button type="button" class="dsh-ghost-pill" data-form="infraBindingsModal">
        ${dsIcon('database', 12)}
        <span>环境 (${infraSum.realCount ? `${infraSum.realCount}真` : ''}${infraSum.realCount && infraSum.fallbackCount ? '/' : ''}${infraSum.fallbackCount ? `${infraSum.fallbackCount}降级` : (!infraSum.realCount ? (infraSum.total || infraSuggested.length) : '')})</span>
      </button>
    </div>
  </div>`

  const refBp = board.referenceBlueprint ?? null
  const waveMap = board.waveRoadmap ?? { currentWave: 1, nextLaunchableWave: null, waves: [] }
  const waveList = Array.isArray(waveMap.waves) ? waveMap.waves : []
  const nextWaveNum = waveMap.nextLaunchableWave
  const waveCellsHtml = waveList.map(w => {
    const stTone = w.status === 'released' ? 'ds-badge-success' : w.status === 'building' ? 'ds-badge-brand' : ''
    const stText = w.status === 'released' ? '已发布' : w.status === 'building' ? '演进构建中' : '待演进'
    const featCount = Array.isArray(w.features) ? w.features.length : 0
    const lockCount = Array.isArray(w.lockedTestFiles) ? w.lockedTestFiles.length : 0
    return `<div class="wave-cell${w.waveNumber === waveMap.currentWave ? ' is-active' : ''}">
      <div class="wave-cell-top">
        <strong class="wave-cell-title">Wave ${w.waveNumber}</strong>
        <span class="ds-badge ${stTone}"><span class="ds-badge-dot"></span>${stText}</span>
      </div>
      <div class="wave-cell-meta">${e(String(w.title || '').replace(/^Wave\s*\d+\s*·\s*/, ''))}</div>
      <div class="wave-cell-meta ds-num">条款 ${featCount} 项${lockCount > 0 ? ` · 锁定前序测试 ${lockCount} 套` : ''}${w.releasedCommit ? ` · <code>${e(String(w.releasedCommit).slice(0, 8))}</code>` : ''}</div>
    </div>`
  }).join('')

  const waveAndBlueprintBarHtml = `<div class="wave-blueprint-box">
    <div class="wave-head">
      <div class="wave-head-main">
        ${dsIcon('layers', 15)}
        <b>多波次渐进演进与标杆定标</b>
        ${refBp
          ? `<span class="hero-meta-chip is-ok">已对标 ${e(refBp.repoName)} (${e(refBp.complexityTier)} · ${(refBp.totals?.totalLines || 0).toLocaleString()} LOC · ${refBp.recommendedPlanningBudget?.recommendedSubSlicesPerHeavyPortal || 2} 子切片)</span>`
          : `<span class="hero-meta-chip">可绑定本地标杆代码仓以校准拆单深度并沉淀 Vault 模式</span>`}
      </div>
      <div class="row">
        <button type="button" class="secondary" data-form="referenceBlueprintModal">${dsIcon('gitBranch', 13)}<span>${refBp ? `标杆定标 (${e(refBp.repoName)})` : '标杆定标'}</span></button>
        ${(nextWaveNum && activeRuns.length === 0)
          ? `<button type="button" class="secondary is-accent" data-quick-action="launchNextWave" data-id="${nextWaveNum}">${dsIcon('zap', 13)}<span>启动 Wave ${nextWaveNum} 演进</span></button>`
          : ''}
      </div>
    </div>
    ${waveCellsHtml ? `<div class="wave-strip">${waveCellsHtml}</div>` : ''}
  </div>`

  const pausedGateRun = (pipe?.pending_gate_run_id ? runs.find(r => r.id === pipe.pending_gate_run_id) : null)
    || readyRuns[0]
    || null
  const pausedGateTask = pausedGateRun ? tasksList.find(t => t.id === pausedGateRun.task_id) : null
  const isGateStop = Boolean(pausedGateRun && pausedGateRun.status === 'ready')
  const stageStopBannerHtml = isGateStop ? `<div class="lh-qa-callout">
    <strong>阶段停点已就绪：<code>${e(pausedGateTask?.milestone_id || 'STAGE')}</code> ${e(pausedGateTask?.title || '')}</strong>
    <span>当前阶段已完成编码与门禁核验（${pausedGateRun.commit_sha ? `提交 <code>${e(formatCommit(pausedGateRun.commit_sha))}</code> · ` : ''}${e(pausedGateRun.detail || '门禁已通过')}），流水线已按停点策略暂停推进。</span>
    <div class="row">
      ${previewState?.running
        ? `<a class="button-link" href="${e(previewState.url)}" target="_blank" rel="noopener">打开本地预览 (${e(previewState.url)}) ↗</a><button type="button" class="secondary" data-quick-action="startPreview">重启预览</button>`
        : `<button type="button" class="secondary" data-quick-action="startPreview">启动本地预览</button>`}
      ${pipe?.pending_gate_run_id === pausedGateRun.id
        ? `<button type="button" class="sm-primary" data-quick-action="quickApproveStageGate" data-id="${e(pausedGateRun.id)}">批准放行下一阶段</button>${button('审阅 / 打回重修', 'stageGateReview', pausedGateRun.id)}`
        : `${button('确认验收通过', 'acceptRun', pausedGateRun.id)}${button('提意见退回重修', 'rejectAndRepair', pausedGateRun.id)}`}
    </div>
  </div>` : ''

  const allFeatsPassing = features.length > 0 && passingFeats === features.length && mockedFeats === 0
  const featLedgerHtml = features.length ? `<details class="arch-cov-box dsh-ledger-fold"${allFeatsPassing ? '' : ' open'}>
    <summary>
      <span>
        <b>原子功能验收账本</b> · 真链路通过 <b class="ds-num">${passingFeats}/${features.length}</b>${mockedFeats ? ` · 带桩待转正 <b class="ds-num">${mockedFeats}</b>` : ''}
        <span class="hero-meta-chip ${allFeatsPassing ? 'is-ok' : 'is-warn'}">${allFeatsPassing ? '✓ 全部真链路通过' : '含待核验/带桩项'}</span>
      </span>
      <small>${allFeatsPassing ? '点击展开完整明细' : '点击收起'}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>编号</th><th>功能模块</th><th>可观察验收标准</th><th>状态与独立 QA 证据</th></tr></thead>
          <tbody>
            ${features.map(f => `<tr>
              <td><code>${e(f.id)}</code></td>
              <td><b>${e(f.title)}</b></td>
              <td>${e(f.acceptance)}</td>
              <td>
                <span class="hero-meta-chip ${f.status === 'passing' ? 'is-ok' : f.status === 'mocked_pass' ? 'is-warn' : ''}">${f.status === 'passing' ? '✓ 真链路通过' : f.status === 'mocked_pass' ? '带桩通过 (待转正)' : '○ 待核验'}</span>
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
        <b>角色优先级任务池</b> · 执行中 <b class="ds-num">${tp.runningCount}</b> · 排队中 <b class="ds-num">${tp.queuedCount}</b>
      </span>
      <small>展开任务池 (${(tp.items ?? []).length})</small>
    </summary>
    <div class="arch-cov-body">
      <div class="row">
        <button type="button" class="secondary" data-form="enqueueRoleTaskForm">＋ 批量派入任务</button>
      </div>
      ${(tp.items ?? []).length ? `<div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>优先级</th><th>执行角色</th><th>通道</th><th>任务与路由依据</th><th>状态</th><th>操作 / 摘要</th></tr></thead>
          <tbody>
            ${(tp.items ?? []).slice(0, 14).map(it => {
              const pLbl = it.priority === 0 ? 'P0 抢占' : it.priority === 1 ? 'P1 协同' : it.priority === 2 ? 'P2 工程' : 'P3 巡检'
              const stLbl = it.state === 'running' ? '执行中' : it.state === 'queued' ? '排队中' : it.state === 'superseded' ? '插话合并' : it.state === 'cancelled' ? '已取消' : it.state === 'failed' ? '阻断' : '✓ 已完成'
              return `<tr>
                <td><span class="hero-meta-chip ${it.priority === 0 ? 'is-warn' : it.priority === 1 ? 'is-blue' : ''}">${e(pLbl)}</span></td>
                <td><b>@${e(it.assigneeName)}</b></td>
                <td><small>${it.lane === 'heavy_work' ? 'Worktree 重通道' : '只读快通道'}</small></td>
                <td><b>${e(it.title)}</b>${it.routeReason ? `<br><small class="tp-reason">${e(it.routeReason)}</small>` : ''}</td>
                <td><span class="hero-meta-chip ${it.state === 'done' ? 'is-ok' : it.state === 'running' ? 'is-blue' : (it.state === 'failed' || it.state === 'superseded') ? 'is-warn' : ''}">${e(stLbl)}</span></td>
                <td>${it.state === 'queued' ? `<div class="row"><button type="button" class="secondary" data-quick-action="prioritizePoolTask" data-id="${e(it.id)}">插队 P0</button><button type="button" class="secondary" data-quick-action="cancelPoolTask" data-id="${e(it.id)}">取消</button></div>` : `<small>${e((it.resultSummary || '-').slice(0, 48))}</small>`}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>` : '<p class="empty">当前任务池空闲，在群聊发话、批量派单或启动流水线后会自动按角色与优先级入池调度。</p>'}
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
            <span class="hero-meta-chip is-warn">待人工放行</span>
            <b><code>${e(ap.tool_name)}</code></b>
            <small class="ds-num">Step ${ap.step} · ${e(ap.risk_level)}</small>
          </div>
          <div class="row">
            <button type="button" class="sm-primary" data-quick-action="decideToolApproval" data-id="${e(ap.id)}" data-extra="approved">批准本次</button>
            <button type="button" class="secondary" data-quick-action="decideToolApproval" data-id="${e(ap.id)}" data-extra="approved_session">本轮免批</button>
            <button type="button" class="secondary" data-form="rejectToolApproval" data-id="${e(ap.id)}">拒绝</button>
          </div>
        </div>
        ${ap.preview_diff ? `<pre class="dsh-approval-preview">${e(ap.preview_diff)}</pre>` : ''}
      </article>`).join('')}${pendingToolApprovals.length > 3 ? `<button type="button" class="ghost" data-page="approvals">查看全部 ${pendingToolApprovals.length} 项待审工具调用 ›</button>` : ''}</div>`
    : ''

  const checkpointsBoxHtml = recentCheckpoints.length
    ? `<div class="dsh-checkpoint-strip">
        <div class="dsh-checkpoint-head"><strong>最近步骤检查点 (Git Tree Snapshot)</strong><small>支持 1 键无损回退工作区到任意写入前/后状态</small></div>
        <div class="dsh-checkpoint-list">
          ${recentCheckpoints.slice(0, 6).map(ck => `<div class="dsh-checkpoint-row">
            <span class="hero-meta-chip ds-num">Step ${ck.step}</span>
            <b><code>${e(ck.tool_name)}</code></b>
            <span class="dsh-checkpoint-path">${e(ck.touched_path || ck.summary || '')}</span>
            <code class="dsh-checkpoint-sha">${e(String(ck.tree_commit || '').slice(0, 10))}</code>
            <button type="button" class="secondary" data-quick-action="rewindCheckpoint" data-id="${e(ck.id)}" data-extra="${e(ck.run_id)}">回退至此步</button>
          </div>`).join('')}
        </div>
      </div>`
    : ''

  const traceListHtml = traceCount
    ? `<div class="lh-trace-feed" id="live-trace-feed">${liveTraceEvents.slice(-30).reverse().map(ev =>
        `<div class="lh-trace-row is-${e(ev.kind || 'tool')}"><span class="lh-trace-time ds-num">${e(ev.time || '')}</span><span class="lh-trace-kind">${e(ev.kind || 'event')}</span><span class="lh-trace-body">${e(ev.body || '')}</span></div>`,
      ).join('')}</div>`
    : `<div class="lh-trace-feed" id="live-trace-feed"><p class="empty">运行切片或发起分析时，这里会通过 SSE 实时滚动展示工具调用、并行读取加速、压缩与门禁事件。</p></div>`

  const observatoryHtml = `<details class="arch-cov-box lh-observatory"${activeRuns.length > 0 ? ' open' : ''}>
    <summary>
      <span>
        ${dsIcon('activity', 13)}
        <b>成本、缓存与实时执行观测</b>
        <span class="hero-meta-chip ds-num">预估费用 $${estUsd.toFixed(estUsd < 0.01 && estUsd > 0 ? 4 : 2)}</span>
        <span class="hero-meta-chip ${cacheRate >= 20 ? 'is-ok' : ''} ds-num">Cache 命中 ${cacheRate.toFixed(1)}%</span>
        ${parBatches > 0 ? `<span class="hero-meta-chip is-blue ds-num">⚡ 并行只读 ${parBatches} 批 (${parCalls} 次)</span>` : ''}
        ${repoInst.length ? `<span class="hero-meta-chip is-ok">✓ 已继承 ${e(repoInst.map(r => r.path).join(' / '))}</span>` : ''}
      </span>
      <small>展开明细与实时流${traceCount ? ` (${traceCount})` : ''}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="lh-obs-grid">
        <div class="lh-obs-stat"><span>累计总 Token</span><strong class="ds-num">${Number(usage.totalTokens || totalRunTokens || 0).toLocaleString()}</strong><small class="ds-num">输入 ${(usage.promptTokens || 0).toLocaleString()} · 输出 ${(usage.completionTokens || 0).toLocaleString()}</small></div>
        <div class="lh-obs-stat"><span>Prompt Cache 命中</span><strong class="ds-num">${cacheRate.toFixed(1)}%</strong><small class="ds-num">命中 ${(usage.cachedInputTokens || 0).toLocaleString()} tok</small></div>
        <div class="lh-obs-stat"><span>参考费用估算</span><strong class="ds-num">$${estUsd.toFixed(estUsd < 0.01 && estUsd > 0 ? 4 : 2)}</strong><small>按公开单价估算 · Ollama 为 $0</small></div>
        <div class="lh-obs-stat"><span>只读工具并行加速</span><strong class="ds-num">${parBatches} 批 / ${parCalls} 次</strong><small>多文件 read/search 自动并发</small></div>
      </div>
      ${byMember.length ? `<div class="arch-impact-wrap"><table class="trace-table"><thead><tr><th>角色成员</th><th>岗位与权限</th><th>执行轮次</th><th>累计步数</th><th>Token 消耗</th><th>参考费用</th></tr></thead><tbody>${byMember.map(m => {
        const bm = (board.members ?? []).find(row => row.id === m.memberId || row.name === m.name)
        const role = bm ? (board.roles ?? []).find(r => r.id === bm.role_id && r.version === bm.role_version) : null
        const cRole = bm ? (board.companyBindings ?? []).find(b => b.local_role === bm.role_id)?.role_id : ''
        const nBind = (board.roleBindings ?? []).find(b => b.roleId === cRole || b.roleId === bm?.role_id)
        const tProfile = nBind?.toolProfile ?? (cRole === 'qa' ? 'qa_verify' : cRole === 'engineering' ? 'scoped_write' : 'readonly')
        return `<tr><td><b>${e(m.name)}</b></td><td>${role ? `<span class="hero-meta-chip">${e(role.title)}</span> ` : ''}<code class="dsh-inline-code">${e(tProfile)}</code></td><td class="ds-num">${m.runs}</td><td class="ds-num">${m.steps}</td><td class="ds-num">${m.tokens.toLocaleString()}</td><td class="ds-num">$${Number(m.costUsd || 0).toFixed(4)}</td></tr>`
      }).join('')}</tbody></table></div>` : ''}
      <div class="lh-trace-box">
        <div class="lh-trace-head">
          <strong>实时执行与工具轨迹流 (SSE)</strong>
          <div class="row">
            <button type="button" class="ghost" data-open-project-diff="1">${dsIcon('gitBranch', 12)}<span>审阅当前仓库 Diff</span></button>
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
        <h2>长程开发与外环验收</h2>
        <p>${e(stageText)} · 累计 <span class="ds-num">${totalRunSteps}</span> 步 / <span class="ds-num">${totalRunTokens.toLocaleString()}</span> tok · 预估 <span class="ds-num">$${estUsd.toFixed(estUsd < 0.01 && estUsd > 0 ? 4 : 2)}</span> · 条款 <b class="ds-num">${passingFeats}/${features.length}</b></p>
      </div>
      <div class="row">
        ${syncRepoHtml}
        ${primaryActionHtml}
        ${overflowMenuHtml}
      </div>
    </div>

    <div id="live-trace" class="live-trace"${activeRuns.length ? '' : ' hidden'}>${activeRuns.length ? '正在实时监听内置 Agent Loop 执行步骤、工具调用与外环质量门禁事件…' : ''}</div>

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
