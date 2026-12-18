import type { FeatureSpec, Spec } from './contracts.ts'
import type { CapabilityItem } from './prd-markdown.ts'
import type { ReferenceRepoBlueprint } from './repo-teardown.ts'

export type WaveDefinition = {
  waveNumber: 1 | 2 | 3
  title: string
  theme: string
  capabilityCodes: string[]
  features: FeatureSpec[]
}

/**
 * Pure project-derived Multi-Wave roadmap generator (v0.45):
 * Derives Wave 2 & Wave 3 from the project's own deferred capabilities,
 * PRD outOfScope items, and evolution triggers rather than hardcoding
 * domain-irrelevant boilerplate.
 */
export function deriveProjectWaveDefinitions(input: {
  projName: string
  capabilities: CapabilityItem[]
  existingFeatures: { id: string; title: string; acceptance: string }[]
  latestSpec: Spec | null
  refBp: ReferenceRepoBlueprint | null
}): WaveDefinition[] {
  const { projName, capabilities, existingFeatures, latestSpec, refBp } = input
  const wave1Feats: FeatureSpec[] = existingFeatures
    .filter(f => !/^W[2-9]-/i.test(f.id))
    .map(f => ({ id: f.id, title: f.title, acceptance: f.acceptance }))

  const v1Caps = capabilities.filter(c => c.tier === 'v1_must').map(c => c.code)
  const deferredCaps = capabilities.filter(c => c.tier === 'v1_nice' || c.tier === 'v2')
  const w3Rx = /成本|配额|限流|缓存|防刷|压测|评测|审计|治理|私有化|多角色|监控|sla|计费|安全|权限/i
  const wave2CapItems = deferredCaps.filter(c => !w3Rx.test(`${c.title} ${c.description}`))
  const wave3CapItems = deferredCaps.filter(c => w3Rx.test(`${c.title} ${c.description}`))

  const wave2Features: FeatureSpec[] = wave2CapItems.slice(0, 5).map((c, idx) => ({
    id: `W2-F${String(idx + 1).padStart(2, '0')}`,
    title: `${c.title}（${c.code}）`,
    acceptance: c.description || `完整交付 ${c.title} 的后端持久化与前端可交互闭环，并通过独立契约测试`,
  }))

  const outOfScopeItems = (latestSpec?.scope?.outOfScope ?? []).filter(s => typeof s === 'string' && s.trim().length >= 4)
  for (const item of outOfScopeItems) {
    if (wave2Features.length >= 4) break
    if (wave2Features.some(f => f.title.includes(item.slice(0, 8)))) continue
    wave2Features.push({
      id: `W2-F${String(wave2Features.length + 1).padStart(2, '0')}`,
      title: item.slice(0, 80),
      acceptance: `按 PRD 二期演进范围补齐「${item.slice(0, 120)}」的端到端可用闭环与回归测试`,
    })
  }

  const projectContextText = `${projName} ${latestSpec?.description || ''} ${wave1Feats.map(f => f.title).join(' ')}`
  const isAiOrConversational = /ai|客服|助手|对话|rag|检索|agent|问答|大模型|copilot/i.test(projectContextText)
  const hasStatefulTx =
    /订单|工单|交易|支付|审批|库存|协同|坐席|预约|抢票|流转/i.test(projectContextText) ||
    Boolean(refBp?.depthSignals.optimisticConcurrencyAndIdempotency)

  if (wave2Features.length < 2) {
    if (isAiOrConversational || refBp?.depthSignals.statefulGuardsAndLoopBreaker) {
      wave2Features.push({
        id: `W2-F${String(wave2Features.length + 1).padStart(2, '0')}`,
        title: '前置实体查库防幻觉与未决状态升级',
        acceptance: `在 ${projName} 核心查询/会话接口中，虚构不存在的编号确定性返回 404/未核验（0 编造），连续未决触发状态升级与交接摘要`,
      })
    }
    if (hasStatefulTx || wave2Features.length === 0) {
      wave2Features.push({
        id: `W2-F${String(wave2Features.length + 1).padStart(2, '0')}`,
        title: '并发乐观锁 (version/409) 与高危操作两步幂等确认',
        acceptance: '核心写操作与状态变更校验 version 乐观锁（过期返回 409 Conflict），高危变更走一次性 action_token 幂等确认并渲染结构化富卡片',
      })
    }
  }

  const wave3Features: FeatureSpec[] = wave3CapItems.slice(0, 4).map((c, idx) => ({
    id: `W3-F${String(idx + 1).padStart(2, '0')}`,
    title: `${c.title}（${c.code}）`,
    acceptance: c.description || `完整实现 ${c.title} 运营治理与监控闭环，并通过独立回归测试`,
  }))

  for (const trig of (latestSpec?.evolutionContract?.triggers ?? [])) {
    if (wave3Features.length >= 4) break
    wave3Features.push({
      id: `W3-F${String(wave3Features.length + 1).padStart(2, '0')}`,
      title: `${trig.context} · ${trig.signal}`.slice(0, 90),
      acceptance: `当命中阈值「${trig.threshold}」时执行「${trig.action}」（自治级别 ${trig.autonomy}）`,
    })
  }

  if (wave3Features.length === 0 && (refBp?.depthSignals.costAndQuotaShield || refBp?.depthSignals.evalsAndLoadHarness || isAiOrConversational)) {
    wave3Features.push(
      {
        id: 'W3-F01',
        title: '成本配额防护与缓存限流治理',
        acceptance: '为外部计量接口增加持久化响应缓存、单 IP 速率限制（429）与每日预算硬顶及诚实降级披露',
      },
      {
        id: 'W3-F02',
        title: '多角色权限隔离与生产环境 Fail-Fast 审计',
        acceptance: '完善多角色 RBAC 越权拦截（403）及生产模式缺失强密钥/连接串启动期 Fail-Fast 校验',
      },
    )
  }

  const result: WaveDefinition[] = [
    {
      waveNumber: 1,
      title: `Wave 1 · ${projName} 核心闭环交付`,
      theme: 'core_foundation_and_host_ui',
      capabilityCodes: v1Caps,
      features: wave1Feats,
    },
    {
      waveNumber: 2,
      title: wave2CapItems.length > 0
        ? `Wave 2 · 二期扩展能力与深水区加固（${wave2CapItems.length} 项延后能力）`
        : 'Wave 2 · 边界并发加固、防幻觉卫兵与富交互演进',
      theme: 'stateful_guards_and_rich_cards',
      capabilityCodes: wave2CapItems.map(c => c.code),
      features: wave2Features,
    },
  ]

  if (wave3Features.length > 0 || refBp?.recommendedPlanningBudget.recommendedWaveCount === 3) {
    result.push({
      waveNumber: 3,
      title: wave3CapItems.length > 0
        ? `Wave 3 · 生产治理、配额安全与观测演进（${wave3CapItems.length} 项治理能力）`
        : 'Wave 3 · 成本配额防刷、权限审计与评测治理',
      theme: 'cost_shield_and_eval_governance',
      capabilityCodes: wave3CapItems.map(c => c.code),
      features: wave3Features.length > 0 ? wave3Features : [{
        id: 'W3-F01',
        title: '生产级观测、限流配额与发布审计闭环',
        acceptance: '具备关键接口限流保护、操作审计追踪与生产配置 Fail-Fast 预检',
      }],
    })
  }

  return result
}
