import type { Spec } from './contracts.ts'

export type PrdQualityDimension = {
  id: 'clarification' | 'business' | 'ddd' | 'edges' | 'ears' | 'evolution'
  label: string
  score: number
  max: number
  status: 'pass' | 'warn' | 'fail'
  gaps: string[]
}

export type PrdQualityReport = {
  totalScore: number
  grade: 'A' | 'B' | 'C' | 'D'
  dimensions: PrdQualityDimension[]
  topGaps: string[]
}

export type PrdTraceabilityRow = {
  contextId: string
  contextName: string
  subdomain: 'core' | 'supporting' | 'generic'
  aggregates: string[]
  eventFlows: string[]
  featureIds: string[]
  milestones: string[]
  triggers: string[]
}

export type PrdTraceabilityMatrix = {
  rows: PrdTraceabilityRow[]
  orphanFeatures: { id: string; title: string; reason: string }[]
  coveragePercent: number
}

function statusOf(score: number, max: number): 'pass' | 'warn' | 'fail' {
  const ratio = max > 0 ? score / max : 0
  if (ratio >= 0.8) return 'pass'
  if (ratio >= 0.5) return 'warn'
  return 'fail'
}

export function computePrdQualityScore(spec: Spec, opts: { confirmedFactsCount?: number } = {}): PrdQualityReport {
  const dims: PrdQualityDimension[] = []

  // D1: Clarification Completeness (15 pts)
  {
    const max = 15
    let score = 0
    const gaps: string[] = []
    const qs = spec.clarifications ?? []
    const answered = qs.filter(q => Boolean(q.answer?.trim())).length
    const hasScaleQ = qs.some(q => q.kind === 'scale' || /scale|使用量|规模|qps/i.test(`${q.id} ${q.question}`))
    const verifiedAssumptions = (spec.businessContext?.assumptions ?? []).filter(a => /^\[已确认\]|^\[已修正\]/.test(a.trim())).length
    const totalAssumptions = (spec.businessContext?.assumptions ?? []).length

    if (qs.length >= 2) score += 4
    else gaps.push('缺少至少 2 项高杠杆澄清选择题')
    if (hasScaleQ) score += 3
    else gaps.push('缺少「预计使用量/规模档位」可选澄清项')
    if (qs.length > 0 && answered === qs.length) score += 4
    else if (answered > 0) { score += 2; gaps.push(`仍有 ${qs.length - answered} 项关键分叉未拍板`) }
    else if (qs.length > 0) gaps.push(`全部 ${qs.length} 项关键分叉尚未拍板`)

    if ((opts.confirmedFactsCount ?? 0) > 0 || (totalAssumptions > 0 && verifiedAssumptions >= Math.ceil(totalAssumptions / 2))) {
      score += 4
    } else if (totalAssumptions === 0) {
      score += 2
    } else {
      gaps.push(`尚有 ${totalAssumptions - verifiedAssumptions} 条业务假设待确认/修正`)
    }
    score = Math.min(max, score)
    dims.push({ id: 'clarification', label: '澄清完整度', score, max, status: statusOf(score, max), gaps })
  }

  // D2: Business Background & Guardrail Metrics (15 pts)
  {
    const max = 15
    let score = 0
    const gaps: string[] = []
    const bc = spec.businessContext
    if (bc?.background?.trim() || bc?.problemStatement?.trim()) score += 4
    else gaps.push('缺少业务背景与核心痛点陈述')
    if (bc?.commercialModel?.trim()) score += 4
    else gaps.push('缺少商业定价与单位经济 ROI 口径')
    if (bc?.appetite?.trim() || (spec.scope?.outOfScope?.length ?? 0) >= 2) score += 3
    else gaps.push('缺少本周期投入胃口（Appetite）或 Non-Goals 边界')
    const metrics = bc?.successMetrics ?? []
    const hasPrimary = metrics.some(m => m.type === 'primary')
    const hasGuardrail = metrics.some(m => m.type === 'guardrail')
    if (hasPrimary && hasGuardrail) score += 4
    else {
      if (hasPrimary || hasGuardrail) score += 2
      gaps.push('成功指标需同时包含「核心北极星 + 反向护栏指标」以防刷指标')
    }
    score = Math.min(max, score)
    dims.push({ id: 'business', label: '商业与护栏', score, max, status: statusOf(score, max), gaps })
  }

  // D3: Strategic DDD Spine (20 pts)
  {
    const max = 20
    let score = 0
    const gaps: string[] = []
    const dm = spec.domainModel
    if ((dm?.ubiquitousLanguage?.length ?? 0) >= 4) score += 4
    else gaps.push('统一语言术语表不足 4 条')
    const bcs = dm?.boundedContexts ?? []
    if (bcs.length >= 3 && bcs.some(b => b.subdomain === 'core') && bcs.some(b => (b.invariants?.length ?? 0) > 0)) score += 6
    else gaps.push('限界上下文需 ≥3 个并标明核心域与不可违背不变量')
    if ((dm?.contextMap?.length ?? 0) >= 2) score += 3
    else gaps.push('缺少上下游上下文集成契约（Context Map）')
    if ((dm?.eventFlows?.length ?? 0) >= 3) score += 4
    else gaps.push('轻量事件风暴主链不足 3 条')
    const feats = spec.features ?? []
    const mapped = feats.filter(f => Boolean(f.context?.trim())).length
    if (feats.length > 0 && mapped === feats.length) score += 3
    else if (feats.length > 0) gaps.push(`有 ${feats.length - mapped} 条功能验收条款未归属到具体限界上下文`)
    score = Math.min(max, score)
    dims.push({ id: 'ddd', label: 'DDD 领域边界', score, max, status: statusOf(score, max), gaps })
  }

  // D4: Analysis Process, State Machines & Edge Cases (15 pts)
  {
    const max = 15
    let score = 0
    const gaps: string[] = []
    if ((spec.analysisProcess?.length ?? 0) >= 3) score += 5
    else gaps.push('缺少至少 3 步透明的产品分析与推演过程（analysisProcess）')
    const sms = spec.stateMachines ?? []
    if (sms.length >= 1 && sms.some(s => (s.illegalRules?.length ?? 0) > 0)) score += 5
    else gaps.push('状态机需明确合法迁移与非法迁移拦截规则')
    const edges = spec.edgeCases ?? []
    if (edges.length >= 4) score += 5
    else gaps.push('异常与边界态覆盖不足 4 项（需含冷启动/并发/越权/兜底）')
    score = Math.min(max, score)
    dims.push({ id: 'edges', label: '推演与边界态', score, max, status: statusOf(score, max), gaps })
  }

  // D5: EARS Testability & Milestone Order (20 pts)
  {
    const max = 20
    let score = 0
    const gaps: string[] = []
    const feats = spec.features ?? []
    if (feats.length >= 6) score += 5
    else gaps.push('原子验收条款不足 6 条')
    const earsOk = feats.filter(f => /当.+时|系统必须|SHALL|WHEN/i.test(f.acceptance)).length
    const quantOk = feats.filter(f => /\d+|403|404|409|401|500|ms|%|≤|>=|<=/.test(f.acceptance)).length
    if (feats.length > 0 && earsOk / feats.length >= 0.8) score += 5
    else gaps.push('部分条款未采用「当……时，系统必须……」EARS 句式')
    if (feats.length > 0 && quantOk / feats.length >= 0.7) score += 5
    else gaps.push('部分条款缺少可量化阈值或 HTTP 错误码')
    const ms = spec.milestones ?? []
    const kinds = ms.map(m => m.stageKind ?? 'build')
    const hasDesignFirst = kinds[0] === 'design'
    const qaIdx = kinds.indexOf('qa_contract')
    const buildIdx = kinds.indexOf('build')
    if (hasDesignFirst && qaIdx > 0 && (buildIdx < 0 || qaIdx < buildIdx)) score += 5
    else gaps.push('里程碑需满足 M1[design] → M2[qa_contract] → M3..MN[build] 顺序')
    score = Math.min(max, score)
    dims.push({ id: 'ears', label: 'EARS 可测性', score, max, status: statusOf(score, max), gaps })
  }

  // D6: AGI Auto-Evolution Readiness (15 pts)
  {
    const max = 15
    let score = 0
    const gaps: string[] = []
    const ec = spec.evolutionContract
    if (ec?.northStarFormula?.trim()) score += 5
    else gaps.push('缺少 AGI 演化目标函数与护栏公式')
    const trs = ec?.triggers ?? []
    const hasLevels = new Set(trs.map(t => t.autonomy)).size >= 2
    if (trs.length >= 2 && hasLevels) score += 6
    else gaps.push('演化触发器需 ≥2 条并区分 L1/L2/L3 自治分级')
    if ((ec?.antiPatternLedger?.length ?? 0) >= 2) score += 4
    else gaps.push('缺少反模式墓地记录（防未来自动更新振荡）')
    score = Math.min(max, score)
    dims.push({ id: 'evolution', label: 'AGI 演化就绪', score, max, status: statusOf(score, max), gaps })
  }

  const totalScore = dims.reduce((sum, d) => sum + d.score, 0)
  const grade: PrdQualityReport['grade'] = totalScore >= 85 ? 'A' : totalScore >= 70 ? 'B' : totalScore >= 55 ? 'C' : 'D'
  const topGaps = dims.flatMap(d => d.gaps).slice(0, 6)
  return { totalScore, grade, dimensions: dims, topGaps }
}

export function buildPrdTraceabilityMatrix(spec: Spec): PrdTraceabilityMatrix {
  const bcs = spec.domainModel?.boundedContexts ?? []
  const feats = spec.features ?? []
  const milestones = spec.milestones ?? []
  const flows = spec.domainModel?.eventFlows ?? []
  const triggers = spec.evolutionContract?.triggers ?? []

  const normalize = (s: string) => s.replace(/^BC-\d+\s*[:：-]?\s*/i, '').trim().toLowerCase()

  const rows: PrdTraceabilityRow[] = bcs.map(bc => {
    const bcKey = normalize(bc.name)
    const bcIdLow = bc.id.toLowerCase()
    const matchName = (val?: string) => {
      if (!val) return false
      const n = normalize(val)
      return n === bcKey || n.includes(bcKey) || bcKey.includes(n) || val.toLowerCase().includes(bcIdLow)
    }
    const matchedFeats = feats.filter(f => matchName(f.context) || (!f.context && matchName(f.module)))
    const featSet = new Set(matchedFeats.map(f => f.id))
    const matchedMs = milestones.filter(m => (m.featureIds ?? []).some(fid => featSet.has(fid))).map(m => `${m.id} ${m.title}`)
    const matchedFlows = flows.filter(fl => matchName(fl.context) || matchName(fl.aggregate) || matchName(fl.name)).map(fl => `${fl.name} (${fl.event})`)
    const matchedTriggers = triggers.filter(tr => matchName(tr.context)).map(tr => `[${tr.autonomy}] ${tr.signal}`)
    return {
      contextId: bc.id,
      contextName: bc.name,
      subdomain: bc.subdomain,
      aggregates: bc.aggregates ?? [],
      eventFlows: matchedFlows,
      featureIds: matchedFeats.map(f => f.id),
      milestones: matchedMs,
      triggers: matchedTriggers,
    }
  })

  const coveredFeatIds = new Set(rows.flatMap(r => r.featureIds))
  const milestoneFeatIds = new Set(milestones.flatMap(m => m.featureIds ?? []))
  const orphanFeatures: { id: string; title: string; reason: string }[] = []
  for (const f of feats) {
    const missCtx = bcs.length > 0 && !coveredFeatIds.has(f.id)
    const missMs = milestones.length > 0 && !milestoneFeatIds.has(f.id)
    if (missCtx || missMs) {
      orphanFeatures.push({
        id: f.id,
        title: f.title,
        reason: [missCtx ? '未归属限界上下文' : '', missMs ? '未纳入任何里程碑' : ''].filter(Boolean).join(' · '),
      })
    }
  }
  const coveragePercent = feats.length > 0 ? Math.round(((feats.length - orphanFeatures.length) / feats.length) * 100) : 100
  return { rows, orphanFeatures, coveragePercent }
}
