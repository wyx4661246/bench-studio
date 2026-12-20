import type { FeatureSpec, Spec } from './contracts.ts'

export function renderStructuredPrdMarkdown(
  spec: Spec,
  ordinal: number,
  options: { prevSpec?: Spec | null; statusLabel?: string; constitutionTitle?: string } = {},
): string {
  const lines: string[] = [
    `# Stage 1 需求与范围定义（提案 v${ordinal}${options.statusLabel ? ` · ${options.statusLabel}` : ''}）`,
    '',
  ]
  if (options.constitutionTitle) {
    lines.push(`> 适用工程宪法：**${options.constitutionTitle}**`, '')
  }

  // 0. Automatic + LLM-provided Delta when revising v(N-1) -> vN
  const autoDeltas: string[] = []
  if (options.prevSpec) {
    const prevFeatMap = new Map((options.prevSpec.features ?? []).map(f => [f.id, f]))
    const addedFeats = (spec.features ?? []).filter(f => !prevFeatMap.has(f.id))
    const changedFeats = (spec.features ?? []).filter(f => {
      const old = prevFeatMap.get(f.id)
      return old && (old.title !== f.title || old.acceptance !== f.acceptance)
    })
    if (addedFeats.length) autoDeltas.push(`新增功能条款 ${addedFeats.length} 项：${addedFeats.map(f => `${f.id} ${f.title}`).join('、')}`)
    if (changedFeats.length) autoDeltas.push(`细化/修订已有条款 ${changedFeats.length} 项：${changedFeats.map(f => f.id).join('、')}`)
    const prevMs = (options.prevSpec.milestones ?? []).map(m => `${m.id}[${m.stageKind ?? 'build'}]`).join(' → ')
    const curMs = (spec.milestones ?? []).map(m => `${m.id}[${m.stageKind ?? 'build'}]`).join(' → ')
    if (prevMs !== curMs && curMs) autoDeltas.push(`里程碑排布调整：\`${prevMs || '无'}\` → \`${curMs}\``)
  }
  const combinedDelta = [...(spec.revisionDelta ?? []), ...autoDeltas]
  if (combinedDelta.length) {
    lines.push(ordinal > 1 ? `## 0. 相对 v${ordinal - 1} 的修订变更（Delta）` : '## 0. 首版基线依据（吸收 Stage 0 调研与 Gate 0 澄清）', '')
    for (const d of combinedDelta) lines.push(`- ${d}`)
    lines.push('')
  }

  // 1. Business Background, Commercial Bet, Metrics & Competitor Benchmark
  lines.push('## 1. 业务背景、商业押注与目标指标', '', spec.description, '')
  if (spec.businessContext) {
    const bc = spec.businessContext
    if (bc.background) lines.push(`- **业务背景与现状**：${bc.background}`)
    if (bc.problemStatement) lines.push(`- **核心用户痛点**：${bc.problemStatement}`)
    if (bc.targetUsers) lines.push(`- **目标用户群**：${bc.targetUsers}`)
    if (bc.commercialModel) lines.push(`- **商业定价与单位经济**：${bc.commercialModel}`)
    if (bc.appetite) lines.push(`- **本周期投入胃口（Appetite）**：${bc.appetite}`)
    if (bc.assumptions.length) {
      lines.push('', '### 1.1 待核实业务假设（Assumptions）')
      for (const a of bc.assumptions) {
        const trimmed = a.trim()
        if (/^\[已确认\]|^\[已修正\]/.test(trimmed)) lines.push(`- ✅ ${trimmed}`)
        else lines.push(`- [待核实] ${trimmed.replace(/^\[待核实\]\s*/, '')}`)
      }
    }
    if (bc.successMetrics.length) {
      lines.push('', '### 1.2 成功指标与反向护栏（Primary & Guardrail Metrics）', '')
      lines.push('| 指标类型 | 指标名称 | 量化目标 |', '| :--- | :--- | :--- |')
      for (const m of bc.successMetrics) {
        lines.push(`| ${m.type === 'guardrail' ? '🛡️ 护栏指标' : '🎯 核心指标'} | ${m.metric.replaceAll('|', '\\|')} | ${m.target.replaceAll('|', '\\|')} |`)
      }
    }
    lines.push('')
  }
  if (spec.competitorBenchmark?.length) {
    const compNames = Array.from(new Set(spec.competitorBenchmark.flatMap(c => Object.keys(c.competitors ?? {})))).slice(0, 4)
    lines.push('### 1.3 竞品能力对标矩阵', '')
    lines.push(
      `| 编号 | 能力项 | ${compNames.map(n => n.replaceAll('|', '\\|')).join(' | ')}${compNames.length ? ' | ' : ''}我们 V1 策略 | 建议 | V1 纳入 |`,
      `| :--- | :--- | ${compNames.map(() => ':---').join(' | ')}${compNames.length ? ' | ' : ''}:--- | :--- | :--- |`,
    )
    for (const c of spec.competitorBenchmark) {
      const recLabel = c.recommendation === 'must' ? '标配必选' : c.recommendation === 'optional' ? '可选加装' : '首版暂缓'
      const picked = c.checked ?? (c.recommendation === 'must')
      const compCols = compNames.map(n => String(c.competitors?.[n] ?? '-').replaceAll('|', '\\|')).join(' | ')
      lines.push(`| ${c.id} | **${c.capability.replaceAll('|', '\\|')}** | ${compCols}${compNames.length ? ' | ' : ''}${c.ourApproach.replaceAll('|', '\\|')} | ${recLabel} | ${picked ? '✅ 已纳入' : '⬜ 未纳入'} |`)
    }
    if (spec.researchSources?.length) {
      lines.push('', '#### 联网调研参考来源（Research Citations）')
      for (const rs of spec.researchSources) {
        lines.push(`- **${rs.title}**：\`${rs.url}\`${rs.note ? ` — ${rs.note}` : ''}`)
      }
    }
    lines.push('')
  }

  // 2. Analysis Process, Scope Cut, Clarifications & Decision Log
  const hasCh2 = Boolean(
    spec.analysisProcess?.length ||
    (spec.scope && (spec.scope.inScope.length || spec.scope.outOfScope.length)) ||
    spec.clarifications?.length ||
    spec.decisionLog?.length,
  )
  if (hasCh2) {
    lines.push('## 2. 产品分析推演与关键拍板', '')
    if (spec.analysisProcess?.length) {
      lines.push('### 2.1 产品分析与推演过程（Analysis Process）', '')
      lines.push('| 推演阶段 | 依据事实与证据 | 备选方案权衡与推演逻辑 | 推导结论 / 待拍板项 |', '| :--- | :--- | :--- | :--- |')
      for (const st of spec.analysisProcess) {
        const ref = st.decisionRef ? `（关联交互选择 \`${st.decisionRef}\`）` : ''
        lines.push(`| **${st.step.replaceAll('|', '\\|')}** | ${st.inputFacts.replaceAll('|', '\\|')} | ${st.reasoning.replaceAll('|', '\\|')} | ${st.conclusion.replaceAll('|', '\\|')}${ref} |`)
      }
      lines.push('')
    }
    if (spec.scope && (spec.scope.inScope.length || spec.scope.outOfScope.length)) {
      lines.push('### 2.2 范围边界（In Scope vs Non-Goals）', '')
      lines.push('| 类别 | 具体边界说明 |', '| :--- | :--- |')
      for (const s of spec.scope.inScope) lines.push(`| ✅ V1 必做 | ${s.replaceAll('|', '\\|')} |`)
      for (const s of spec.scope.outOfScope) lines.push(`| 🚫 明确不做 (Non-Goal) | ${s.replaceAll('|', '\\|')} |`)
      lines.push('')
    }
    if (spec.clarifications?.length) {
      lines.push('### 2.3 高杠杆分叉拍板（Clarifications）', '')
      for (const q of spec.clarifications) {
        const chosen = q.answer ? `已拍板：${q.answer}` : `推荐：${q.recommended ?? q.options[0]?.value ?? ''}`
        lines.push(`- **${q.id} · ${q.question}**（${chosen}）`)
      }
      lines.push('')
    }
    if (spec.decisionLog?.length) {
      lines.push('### 2.4 关键取舍决策日志（Decision Log）', '')
      lines.push('| 决策点 | 采纳方案 | 放弃备选 | 取舍理由 |', '| :--- | :--- | :--- | :--- |')
      for (const d of spec.decisionLog) {
        lines.push(`| ${d.topic.replaceAll('|', '\\|')} | ${d.decision.replaceAll('|', '\\|')} | ${d.rejected.replaceAll('|', '\\|')} | ${d.rationale.replaceAll('|', '\\|')} |`)
      }
      lines.push('')
    }
  }

  // 3. Core Business Flows, Screen Navigation & Interaction Design
  const hasCh3 = Boolean(spec.roles?.length || spec.journeys?.length || spec.wireframes?.length || spec.designSystem)
  if (hasCh3) {
    lines.push('## 3. 核心业务流程与交互设计（产品主线）', '')
    if (spec.roles?.length || spec.wireframes?.length) {
      lines.push('### 3.1 角色、入口与页面跳转流转图', '')
      if (spec.roles?.length) {
        lines.push('| 角色 | 可访问页面/入口 | 允许核心操作 | 明确禁止与越权响应 |', '| :--- | :--- | :--- | :--- |')
        for (const r of spec.roles) {
          lines.push(`| **${r.role}** | ${r.pages.join('、') || '-'} | ${r.permissions.join('；') || '-'} | ${r.forbidden.join('；') || '-'} |`)
        }
        lines.push('')
      }
      if (spec.wireframes?.length) {
        const sfPayload = {
          screens: spec.wireframes.map(w => ({
            route: w.route,
            title: w.title,
            actor: w.actor,
            keyActions: w.keyActions.slice(0, 4),
            states: w.states.slice(0, 4),
          })),
        }
        lines.push('```prd-screenflow', JSON.stringify(sfPayload), '```', '')
      }
    }
    if (spec.journeys?.length) {
      lines.push('### 3.2 端到端核心业务与交互流程图（全量旅程）', '')
      const allEdges = spec.edgeCases ?? []
      for (let ji = 0; ji < spec.journeys.length; ji++) {
        const j = spec.journeys[ji]
        lines.push(`#### 流程 ${ji + 1}：${j.name}（主角色：${j.actor}）`, '')
        const relatedEdges = allEdges.filter(ec => {
          const kws = [j.name, j.actor, ...j.steps].join(' ')
          const sc = ec.scenario.slice(0, 6)
          return sc.length >= 2 && (kws.includes(sc) || /转人工|拒答|超时|失败|空态|越权|冷启动/.test(ec.scenario))
        }).slice(0, 2)
        lines.push('```prd-flow', JSON.stringify({
          index: ji + 1,
          name: j.name,
          actor: j.actor,
          steps: j.steps,
          branches: relatedEdges.map(ec => ({ when: ec.scenario, then: ec.handling })),
        }), '```', '')
        j.steps.forEach((st, idx) => lines.push(`${idx + 1}. ${st}`))
        lines.push('')
      }
    }
    if (spec.wireframes?.length) {
      lines.push('### 3.3 核心页面交互规格与多态线框（Wireframes）', '')
      for (const w of spec.wireframes) {
        lines.push(`#### ${w.title} \`${w.route}\`（${w.actor}）`, '')
        if (w.keyActions.length) lines.push(`- **核心操作与主 CTA**：${w.keyActions.join('；')}`)
        if (w.states.length) lines.push(`- **页面状态流转（正常 / 空态 / 拒答 / 异常 / 超时）**：${w.states.join('；')}`)
        lines.push('', '```text', w.layout, '```', '')
      }
    }
    if (spec.designSystem) {
      const ds = spec.designSystem
      lines.push('### 3.4 产品视觉与交互设计规范（Design System）', '')
      if (ds.aestheticDirection) lines.push(`- **视觉气质与风格定位**：${ds.aestheticDirection}`)
      if (ds.navigationLayout) lines.push(`- **导航与布局骨架**：${ds.navigationLayout}`)
      if (ds.typographyAndSpacing) lines.push(`- **排版与留白节奏**：${ds.typographyAndSpacing}`)
      if (ds.designReferences.length) {
        lines.push('', '#### 竞品设计借鉴亮点')
        for (const ref of ds.designReferences) lines.push(`- ${ref}`)
      }
      if (ds.colorTokens.length) {
        lines.push('', '#### 色彩与状态语义 Token 表', '')
        lines.push('| CSS Token | 色值 | 适用语义与场景 |', '| :--- | :--- | :--- |')
        for (const tk of ds.colorTokens) {
          lines.push(`| \`${tk.name.replaceAll('|', '\\|')}\` | \`${tk.value.replaceAll('|', '\\|')}\` | ${tk.usage.replaceAll('|', '\\|')} |`)
        }
      }
      if (ds.componentGuidelines.length) {
        lines.push('', '#### 核心组件与微交互规范')
        for (const cg of ds.componentGuidelines) lines.push(`- ${cg}`)
      }
      if (ds.antiPatterns.length) {
        lines.push('', '#### 明确禁止的设计反模式（Anti-Patterns）')
        for (const ap of ds.antiPatterns) lines.push(`- 🚫 ${ap}`)
      }
      lines.push('')
    }
  }

  // 4. EARS Acceptance Clauses
  if (spec.features?.length || spec.defaultInclusions?.length) {
    const hasContext = (spec.features ?? []).some(f => f.context?.trim())
    lines.push(hasContext ? '## 4. 按限界上下文归组的 EARS 原子验收条款' : '## 4. 按模块分组的 EARS 原子验收条款', '')
    if (spec.features?.length) {
      const groups = new Map<string, FeatureSpec[]>()
      for (const f of spec.features) {
        const mod = f.context?.trim() || f.module?.trim() || '核心功能与质量条款'
        const arr = groups.get(mod) ?? []
        arr.push(f)
        groups.set(mod, arr)
      }
      for (const [mod, items] of groups) {
        lines.push(`### ${mod}`)
        for (const f of items) {
          const prio = f.priority ? `[${f.priority}] ` : ''
          const subMod = f.context?.trim() && f.module?.trim() && f.module.trim() !== f.context.trim() ? `（${f.module.trim()}）` : ''
          lines.push(`- **${f.id} ${prio}${f.title}${subMod}**：${f.acceptance}`)
        }
        lines.push('')
      }
    }
    if (spec.defaultInclusions?.length) {
      lines.push('### 默认补齐系统基线（成熟产品标配）', '')
      for (const i of spec.defaultInclusions) {
        lines.push(`- [${i.checked !== false ? 'x' : ' '}] **${i.title}** (${i.id})：${i.rationale}`)
      }
      lines.push('')
    }
  }

  // 5. Strategic DDD Domain Model, Event Storming, State Machines & Edge Cases
  const hasCh5 = Boolean(spec.domainModel || spec.stateMachines?.length || spec.edgeCases?.length)
  if (hasCh5) {
    lines.push('## 5. 战略 DDD 领域建模与状态边界', '')
    if (spec.domainModel) {
      const dm = spec.domainModel
      if (dm.ubiquitousLanguage?.length) {
        lines.push('### 5.1 统一语言术语表（Ubiquitous Language）', '')
        lines.push('| 术语 | 英文标识 | 精准定义 | 概念边界区分 |', '| :--- | :--- | :--- | :--- |')
        for (const u of dm.ubiquitousLanguage) {
          lines.push(`| **${u.term.replaceAll('|', '\\|')}** | \`${(u.english || '-').replaceAll('|', '\\|')}\` | ${u.definition.replaceAll('|', '\\|')} | ${(u.boundary || '-').replaceAll('|', '\\|')} |`)
        }
        lines.push('')
      }
      if (dm.boundedContexts?.length) {
        const subLabel = (s: string) => s === 'core' ? '🔥 核心域 Core' : s === 'supporting' ? '🧩 支撑域 Supporting' : '⚙️ 通用域 Generic'
        lines.push('### 5.2 子域分级与限界上下文地图（与架构 L3 领域层 1:1 对齐）', '')
        lines.push('| 编号 | 限界上下文 | 子域级别 | 核心职责 | 聚合根（Aggregates） | 不可违背不变量（Invariants） | 发布领域事件 |', '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |')
        for (const bc of dm.boundedContexts) {
          lines.push(`| ${bc.id} | **${bc.name.replaceAll('|', '\\|')}** | ${subLabel(bc.subdomain)} | ${bc.responsibility.replaceAll('|', '\\|')} | ${(bc.aggregates ?? []).join('、') || '-'} | ${(bc.invariants ?? []).join('；') || '-'} | ${(bc.publishes ?? []).join('、') || '-'} |`)
        }
        lines.push('')
      }
      if (dm.contextMap?.length) {
        lines.push('### 5.3 上下文集成边界（Context Map · 严禁跨上下文直查底表）', '')
        lines.push('| 上游上下文 | 下游上下文 | 集成模式 | 接口 / 事件契约 |', '| :--- | :--- | :--- | :--- |')
        for (const rel of dm.contextMap) {
          lines.push(`| **${rel.upstream.replaceAll('|', '\\|')}** | **${rel.downstream.replaceAll('|', '\\|')}** | \`${rel.pattern.replaceAll('|', '\\|')}\` | ${rel.contract.replaceAll('|', '\\|')} |`)
        }
        lines.push('')
      }
      if (dm.eventFlows?.length) {
        lines.push('### 5.4 轻量事件风暴主链（Event Storming: Command → Aggregate → Event → Policy）', '')
        lines.push('| 业务主链 | 触发角色 | 命令 (Command) | 聚合根与不变量 | 领域事件 (Event) | 下游自动策略 (Policy) |', '| :--- | :--- | :--- | :--- | :--- | :--- |')
        for (const ef of dm.eventFlows) {
          lines.push(`| **${ef.name.replaceAll('|', '\\|')}** | ${ef.actor.replaceAll('|', '\\|')} | ${ef.command.replaceAll('|', '\\|')} | ${ef.aggregate.replaceAll('|', '\\|')} | \`${ef.event.replaceAll('|', '\\|')}\` | ${ef.policy.replaceAll('|', '\\|')} |`)
        }
        lines.push('')
      }
    }
    if (spec.stateMachines?.length || spec.edgeCases?.length) {
      lines.push('### 5.5 领域状态机流转图与异常边界（State Machines & Edge Cases）', '')
      for (const sm of (spec.stateMachines ?? [])) {
        lines.push(`#### 对象状态机：${sm.entity}`, '')
        lines.push('```prd-state', JSON.stringify(sm), '```', '')
        if (sm.transitions.length) lines.push(`- **合法迁移**：${sm.transitions.join('；')}`)
        if (sm.illegalRules.length) lines.push(`- **非法迁移拦截**：${sm.illegalRules.join('；')}`)
        lines.push('')
      }
      if (spec.edgeCases?.length) {
        lines.push('| 异常 / 边界场景 | 处理策略与可观察结果 |', '| :--- | :--- |')
        for (const ec of spec.edgeCases) {
          lines.push(`| ${ec.scenario.replaceAll('|', '\\|')} | ${ec.handling.replaceAll('|', '\\|')} |`)
        }
        lines.push('')
      }
    }
  }

  // 6. Milestones & AGI Auto-Evolution Contract
  if (spec.milestones?.length || spec.evolutionContract) {
    lines.push('## 6. 里程碑规划与 AGI 自动演化契约', '')
    if (spec.milestones?.length) {
      lines.push('### 6.1 阶段里程碑规划与门禁映射', '')
      for (const m of spec.milestones) {
        const fids = m.featureIds?.length ? `（覆盖：${m.featureIds.join(', ')}）` : ''
        lines.push(`- **${m.id} ${m.title}** \`[${m.stageKind ?? 'build'}]\`${fids}：${m.goal}`)
      }
      if (spec.runtimeChecks?.length) {
        lines.push('', `- **外环运行时硬门禁**：${spec.runtimeChecks.map(c => `\`${c}\``).join('、')}`)
      }
      lines.push('')
    }
    if (spec.evolutionContract) {
      const ec = spec.evolutionContract
      const autoBadge = (a: string) => a === 'L1_auto' ? '🟢 L1 全自动灰度' : a === 'L3_gate' ? '🔴 L3 人工门禁拍板' : '🟡 L2 生成待一键确认'
      lines.push('### 6.2 AGI 自动演化契约（Signals · Triggers · 自治边界）', '')
      if (ec.northStarFormula) lines.push(`- **演化目标函数与护栏**：${ec.northStarFormula}`)
      if (ec.triggers?.length) {
        lines.push('', '| 所属限界上下文 | 监听信号（Signal） | 触发阈值（Threshold） | 自治分级 | 触发后增量动作 |', '| :--- | :--- | :--- | :--- | :--- |')
        for (const tr of ec.triggers) {
          lines.push(`| **${tr.context.replaceAll('|', '\\|')}** | ${tr.signal.replaceAll('|', '\\|')} | ${tr.threshold.replaceAll('|', '\\|')} | ${autoBadge(tr.autonomy)} | ${tr.action.replaceAll('|', '\\|')} |`)
        }
      }
      if (ec.antiPatternLedger?.length) {
        lines.push('', '#### 反模式墓地（禁止未来自动更新重蹈覆辙）')
        for (const ap of ec.antiPatternLedger) lines.push(`- 🪦 ${ap}`)
      }
    }
  }
  return lines.join('\n').trim()
}

export type CapabilityPortal = 'frontend' | 'workbench' | 'admin' | 'platform'
export type CapabilityDimension = 'core' | 'input' | 'action_modal' | 'feedback_lifecycle' | 'edge_governance'
export type CapabilityRisk = 'L0' | 'L1' | 'L2'
export type CapabilityUiMode = 'inline' | 'drawer' | 'modal' | 'page'
export type CapabilityTier = 'v1_must' | 'v1_nice' | 'v2' | 'cut'

export type CapabilityItem = {
  id: string
  project_id: string
  code: string
  portal: CapabilityPortal
  dimension: CapabilityDimension
  title: string
  description: string
  risk_level: CapabilityRisk
  ui_mode: CapabilityUiMode
  tier: CapabilityTier
  source: string
  created_at: string
  updated_at: string
}

export type RawCapabilityInput = {
  portal?: string
  dimension?: string
  title: string
  description?: string
  riskLevel?: string
  uiMode?: string
  tier?: string
  source?: string
}

export type CapabilityCoverageReport = {
  totalV1: number
  coveredCount: number
  coveragePct: number
  covered: { id: string; code: string; title: string; portal: CapabilityPortal; dimension: CapabilityDimension }[]
  missing: { id: string; code: string; title: string; portal: CapabilityPortal; dimension: CapabilityDimension; risk_level: CapabilityRisk; ui_mode: CapabilityUiMode }[]
}

export function normalizeCapText(s: string): string {
  return String(s ?? '').toLowerCase().replace(/[\s\-_·•()（）【】[\]「」『』/\\,:;，。：；、|]+/g, '')
}

function stripNonGoalPrdSections(prdText: string): string {
  const lines = String(prdText ?? '').split('\n')
  const kept: string[] = []
  let skipHeadingLevel = 0
  const nonGoalHeadingRe = /^(#+)\s*(?:[\d.]+\s*)?(?:non[-_\s]*goals?|out[-_\s]*of[-_\s]*scope|明确不做|非目标|本期不做|暂缓范围)\b/i

  for (const line of lines) {
    const trimmed = line.trim()
    const headingMatch = trimmed.match(/^(#+)\s+/)
    if (headingMatch) {
      const level = headingMatch[1].length
      if (skipHeadingLevel > 0 && level <= skipHeadingLevel) {
        skipHeadingLevel = 0
      }
      if (nonGoalHeadingRe.test(trimmed)) {
        skipHeadingLevel = level
        continue
      }
    }
    if (skipHeadingLevel > 0) continue

    // Drop explicit Non-Goal / Out-of-Scope table rows and bullet lines inside mixed Scope sections
    if (
      /^\|\s*(?:🚫|❌|Non-Goal|Out\s+of\s+Scope|明确不做|暂不实现)/i.test(trimmed) ||
      /^\|\s*[^|]*\|\s*[^|]*\|\s*[^|]*(?:首版暂缓|⬜\s*未纳入)/i.test(trimmed) ||
      /^[-*]\s*(?:🚫|\[Non-Goal\]|Non-Goal:|Out\s+of\s+Scope:|明确不做[:：])/i.test(trimmed)
    ) {
      continue
    }
    kept.push(line)
  }
  return kept.join('\n')
}

function extractCapTokens(title: string): string[] {
  const stop = new Set(['功能', '模块', '能力', '支持', '系统', '管理', '页面', '交互', '处理', '闭环', '机制', '流程', '弹窗', '卡片', '展示', '查看'])
  const rawParts = String(title ?? '')
    .replace(/[()（）【】[\]「」『』·•/\\,:;，。：；、&+\-—]+/g, ' ')
    .split(/\s+/)
    .map(p => p.trim())
    .filter(Boolean)
  const tokens: string[] = []
  for (const part of rawParts) {
    const low = part.toLowerCase()
    if (/^[a-z0-9]+$/.test(low)) {
      if (low.length >= 2) tokens.push(low)
      continue
    }
    if (part.length <= 2) {
      if (part.length >= 2 && !stop.has(part)) tokens.push(part)
    } else {
      for (let i = 0; i <= part.length - 2; i++) {
        const sub = part.slice(i, i + 2)
        if (sub.length === 2 && !stop.has(sub)) tokens.push(sub)
      }
    }
  }
  return [...new Set(tokens)]
}

export function computePrdCapabilityCoverage(capabilities: CapabilityItem[], prdText: string): CapabilityCoverageReport {
  const v1 = capabilities.filter(c => c.tier === 'v1_must')
  const inScopePrd = stripNonGoalPrdSections(prdText)
  const hay = inScopePrd.toLowerCase()
  const hayNorm = normalizeCapText(inScopePrd)
  const covered: CapabilityCoverageReport['covered'] = []
  const missing: CapabilityCoverageReport['missing'] = []

  for (const cap of v1) {
    const codeHit = cap.code && hay.includes(cap.code.toLowerCase())
    const titleNorm = normalizeCapText(cap.title)
    const exactHit = titleNorm.length >= 3 && hayNorm.includes(titleNorm)
    let tokenHit = false
    if (!codeHit && !exactHit) {
      const toks = extractCapTokens(cap.title)
      if (toks.length > 0) {
        const hits = toks.filter(t => hay.includes(t.toLowerCase()) || hayNorm.includes(t.toLowerCase())).length
        tokenHit = hits >= Math.max(1, Math.ceil(toks.length * 0.5))
      }
    }
    if (codeHit || exactHit || tokenHit) {
      covered.push({ id: cap.id, code: cap.code, title: cap.title, portal: cap.portal, dimension: cap.dimension })
    } else {
      missing.push({
        id: cap.id,
        code: cap.code,
        title: cap.title,
        portal: cap.portal,
        dimension: cap.dimension,
        risk_level: cap.risk_level,
        ui_mode: cap.ui_mode,
      })
    }
  }
  const totalV1 = v1.length
  const coveredCount = covered.length
  const coveragePct = totalV1 === 0 ? 100 : Math.round((coveredCount / totalV1) * 100)
  return { totalV1, coveredCount, coveragePct, covered, missing }
}
