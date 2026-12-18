import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'

test('v0.31 generic dynamic architecture clarification works for any domain (e-commerce flash-sale) with dynamic questions, 4-layer masterFlow & profile sync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v31-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'workspace.sqlite'))
  try {
    // Configure native connection so claimArchClarification can claim
    store.companyCommand('companyModelConnection', 'conn-v31', {
      id: 'conn-test',
      name: 'Test LLM',
      protocol: 'openai',
      baseUrl: 'http://127.0.0.1:9999/v1',
      credentialEnv: '',
      defaultModel: 'test-model',
      thinking: false,
      applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-e', {
      id: 'emp-ethan', roleId: 'engineering', expected: 0, name: 'Ethan', concurrency: 1,
    })
    const ov = store.companyOverview()
    store.issueProject('iss-v31', {
      projectId: 'proj-flashsale',
      name: '高并发电商秒杀与库存中心',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '构建支持 50,000 QPS 峰值抢购、绝对防超卖、支付回调自动对账的电商秒杀系统',
      autoInitRepo: true,
      autoPipeline: false,
    })

    // 1. Start dynamic architecture clarification with custom focus
    const started = store.dispatch('proj-flashsale', 'startArchClarification', 'cmd-v31-start', {
      focus: '重点关注库存防超卖与支付对账一致性',
    }) as { id: string; state: string; focus: string }
    assert.equal(started.state, 'queued')
    assert.ok(started.focus.includes('防超卖'))

    // 2. Claim queued session
    const claimed = store.claimArchClarification()
    assert.ok(claimed)
    assert.equal(claimed.id, started.id)
    assert.equal(claimed.projectName, '高并发电商秒杀与库存中心')
    assert.ok(claimed.issueGoal.includes('防超卖'))

    // 3. Finish generation with domain-specific e-commerce questions + 4-layer masterFlow
    const dynamicQuestions = [
      {
        key: 'backend_lang',
        scope: 'foundation',
        category: '语言与运行时',
        title: '后端主语言栈',
        whyItMatters: '决定高并发抢购网关与订单服务吞吐。',
        options: [
          { value: 'go_gin', label: 'Go 1.23 + Gin', stackTag: 'Go + Gin', recommended: true, pros: '协程高并发', tradeoff: '模板代码略多', implImpact: '独立 Go 服务', latencyHint: 'P95 <15ms', costHint: '极低内存' },
          { value: 'java_spring', label: 'Java 21 + Spring Boot', stackTag: 'Java 21', recommended: false, pros: '金融生态完备', tradeoff: '内存占用较高', implImpact: 'JVM 容器需 2G+', latencyHint: 'P95 <30ms', costHint: '中等' },
        ],
      },
      {
        key: 'deploy_mode',
        scope: 'foundation',
        category: '部署底座',
        title: '部署与弹性扩容形态',
        whyItMatters: '决定大促峰值扩缩容速度。',
        options: [
          { value: 'k8s_hpa', label: 'Kubernetes + HPA 自动扩容', stackTag: 'K8s HPA', recommended: true, pros: '秒级弹性扛峰', tradeoff: '运维门槛高', implImpact: '需 Helm Chart 与探针', latencyHint: '扩容 <30s', costHint: '按峰计费' },
          { value: 'self_hosted_cluster', label: '私有化内网集群部署', stackTag: '私有化集群', recommended: false, pros: '数据不出内网', tradeoff: '弹性受限于物理机', implImpact: '离线安装包交付', latencyHint: '内网 <5ms', costHint: '固定硬件' },
        ],
      },
      {
        key: 'inventory_lock',
        scope: 'domain',
        category: '秒杀防超卖',
        title: '库存扣减与防超卖机制',
        whyItMatters: '高并发下绝对不可出现负库存或热点行锁雪崩。',
        options: [
          { value: 'redis_lua_async', label: 'Redis Lua 原子预扣 + MQ 异步建单', stackTag: 'Redis Lua+MQ', recommended: true, pros: '单分片 10w TPS 无 DB 锁', tradeoff: '需处理回滚补偿', implImpact: '增加库存预热与超时回补 Worker', latencyHint: '扣减 <3ms', costHint: '低' },
          { value: 'db_optimistic', label: 'DB 乐观锁分段库存', stackTag: 'DB分段乐观锁', recommended: false, pros: '强一致无缓存漂移', tradeoff: '峰值易出现大量重试', implImpact: '库存表拆分为 N 个桶', latencyHint: '扣减 25-60ms', costHint: '中' },
        ],
      },
    ]
    const dynamicFlow = {
      lanes: [
        { id: 'L1', name: 'L1 买家触点', sub: 'App / H5 / 运营台' },
        { id: 'L2', name: 'L2 流量削峰', sub: 'CDN / 限流 / 风控' },
        { id: 'L3', name: 'L3 交易核心', sub: '秒杀 / 订单 / 对账' },
        { id: 'L4', name: 'L4 数据底座', sub: 'Redis / MySQL / MQ' },
      ],
      nodes: [
        { id: 'N1', lane: 'L1', title: '📱 秒杀活动页', subtitle: '静态化 + 验证码防刷', kind: 'primary' },
        { id: 'N2', lane: 'L2', title: '🛡️ 令牌桶限流网关', subtitle: '拦截 95% 无效峰值流量', kind: 'risk' },
        { id: 'N3', lane: 'L3', title: '⚡ 库存预扣引擎', subtitle: '零超卖核心路径', kind: 'tx', linkedQuestion: 'inventory_lock' },
        { id: 'N4', lane: 'L4', title: '🚀 运行底座', subtitle: '可观测与弹性扩容', kind: 'infra', linkedQuestion: 'deploy_mode' },
      ],
      edges: [
        { from: 'N1', to: 'N2', kind: 'sync', label: '抢购请求' },
        { from: 'N2', to: 'N3', kind: 'tx', label: '扣减库存' },
        { from: 'N3', to: 'N4', kind: 'async', label: '异步建单' },
      ],
      legend: [
        { kind: 'sync', label: '同步抢购快路径' },
        { kind: 'tx', label: '防超卖强一致扣减' },
        { kind: 'async', label: 'MQ 削峰建单与超时回补' },
      ],
    }

    store.finishArchClarificationGeneration(started.id, {
      ok: true,
      questions: dynamicQuestions,
      masterFlow: dynamicFlow,
    })

    let bd = store.board('proj-flashsale')
    assert.equal(bd.archClarifications.length, 1)
    assert.equal(bd.archClarifications[0].state, 'awaiting_user')
    assert.equal(bd.archClarifications[0].questions.length, 3)
    assert.equal(bd.archClarifications[0].master_flow.nodes.length, 4)

    // 4. User locks choices with custom notes
    const submitted = store.dispatch('proj-flashsale', 'submitArchClarification', 'cmd-v31-submit', {
      id: started.id,
      answers: {
        backend_lang: 'go_gin',
        deploy_mode: 'self_hosted_cluster',
        inventory_lock: 'redis_lua_async',
      },
      customNotes: '大促期间单 SKU 峰值不超过 50,000 QPS',
      regenerate: false,
    }) as { id: string; answers: Record<string, string>; confirmedFacts: string[] }

    assert.equal(submitted.answers.inventory_lock, 'redis_lua_async')
    assert.equal(submitted.confirmedFacts.length, 3)
    assert.ok(submitted.confirmedFacts.some(f => f.includes('Redis Lua 原子预扣')))

    // 5. Verify persistence & profile sync
    bd = store.board('proj-flashsale')
    assert.equal(bd.archClarifications[0].state, 'confirmed')
    assert.equal(bd.archClarifications[0].custom_notes, '大促期间单 SKU 峰值不超过 50,000 QPS')
    assert.equal(bd.architectureProfile.deployMode, 'self_hosted')
    assert.equal(bd.architectureProfile.archChoices?.inventory_lock, 'redis_lua_async')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
