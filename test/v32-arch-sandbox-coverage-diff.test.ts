import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeArchFlowCoverage, computeArchFlowDiff } from '../src/specialists.ts'
import type { ArchFlowSpec } from '../src/specialists.ts'
import { TeamStore } from '../src/team-store.ts'

test('v0.32 computeArchFlowCoverage detects uncovered V1 caps, L3 orphan nodes, and SLA latency budget overrun (domain-agnostic IoT project)', () => {
  const flow: ArchFlowSpec = {
    slaTargetMs: 250,
    processGroups: [
      { id: 'edge-gw', label: 'MQTT 接入网关', runtime: 'Go' },
      { id: 'core-api', label: '核心平台服务', runtime: 'Go' },
    ],
    nodes: [
      { id: 'N1', lane: 'L1', title: '设备端 SDK', kind: 'primary', processGroup: 'device', trustZone: 'public', latencyMs: 30, capabilities: ['CAP-01'] },
      { id: 'N2', lane: 'L2', title: 'MQTT 接入网关', kind: 'primary', processGroup: 'edge-gw', trustZone: 'dmz', latencyMs: 40, capabilities: ['CAP-01'] },
      { id: 'N3', lane: 'L3', title: '规则告警引擎', kind: 'primary', processGroup: 'core-api', trustZone: 'vpc', latencyMs: 210, capabilities: ['CAP-02'], fallbackNote: '规则超时降级走默认阈值' },
      { id: 'N4', lane: 'L3', title: '冗余推荐模块', kind: 'async', processGroup: 'core-api', trustZone: 'vpc', capabilities: [] },
      { id: 'N5', lane: 'L4', title: '时序数据库', kind: 'infra', processGroup: 'data-infra', trustZone: 'vpc', latencyMs: 25, capabilities: ['CAP-01', 'CAP-02'] },
    ],
    edges: [
      { from: 'N1', to: 'N2', kind: 'sync', label: '上报' },
      { from: 'N2', to: 'N3', kind: 'sync', label: '规则判定' },
      { from: 'N3', to: 'N5', kind: 'tx', label: '落盘' },
    ],
  }
  const caps = [
    { code: 'CAP-01', title: '设备心跳与遥测上报', portal: '设备端', risk_level: 'L0', tier: 'v1_must' },
    { code: 'CAP-02', title: '阈值越界实时告警', portal: '运维台', risk_level: 'L1', tier: 'v1_must' },
    { code: 'CAP-03', title: '固件 OTA 灰度升级', portal: '运维台', risk_level: 'L2', tier: 'v1_must' },
    { code: 'CAP-04', title: '大屏 3D 孪生', portal: '运维台', risk_level: 'L0', tier: 'v2_later' },
  ]

  const cov = computeArchFlowCoverage(flow, caps)
  assert.equal(cov.totalV1, 3)
  assert.equal(cov.coveredCount, 2)
  assert.equal(cov.coveragePct, 67)
  assert.equal(cov.uncovered.length, 1)
  assert.equal(cov.uncovered[0].code, 'CAP-03')
  assert.equal(cov.orphanNodes.length, 1)
  assert.equal(cov.orphanNodes[0].id, 'N4')
  // Sync path nodes: N1(30) + N2(40) + N3(210) = 280ms > 250ms SLA
  assert.equal(cov.latency.syncTotalMs, 280)
  assert.equal(cov.latency.slaTargetMs, 250)
  assert.equal(cov.latency.overBudget, true)
})

test('v0.32 computeArchFlowDiff & board() expose v1->v2 architecture evolution diff and coverage gate', () => {
  const v1: ArchFlowSpec = {
    slaTargetMs: 500,
    nodes: [
      { id: 'N1', lane: 'L1', title: '租户控制台', subtitle: '基础配置', processGroup: 'web', trustZone: 'public', latencyMs: 20, capabilities: ['CAP-01'] },
      { id: 'N2', lane: 'L3', title: '审批流服务', subtitle: '单进程执行', processGroup: 'core-api', trustZone: 'vpc', latencyMs: 60, capabilities: ['CAP-01'] },
      { id: 'N3', lane: 'L4', title: 'Postgres 主库', subtitle: '单库', processGroup: 'db', trustZone: 'vpc', latencyMs: 15, capabilities: ['CAP-01'] },
    ],
    edges: [{ from: 'N1', to: 'N2', kind: 'sync' }, { from: 'N2', to: 'N3', kind: 'tx' }],
  }
  const v2: ArchFlowSpec = {
    slaTargetMs: 500,
    nodes: [
      { id: 'N1', lane: 'L1', title: '租户控制台', subtitle: '基础配置', processGroup: 'web', trustZone: 'public', latencyMs: 20, capabilities: ['CAP-01'] },
      { id: 'N2', lane: 'L3', title: '审批流服务', subtitle: '独立引擎执行', processGroup: 'workflow-svc', trustZone: 'vpc', latencyMs: 45, capabilities: ['CAP-01'] },
      { id: 'N3', lane: 'L4', title: 'Postgres 主库', subtitle: '单库', processGroup: 'db', trustZone: 'vpc', latencyMs: 15, capabilities: ['CAP-01'] },
      { id: 'N4', lane: 'L4', title: 'Redis 缓存', subtitle: '状态缓存', processGroup: 'cache', trustZone: 'vpc', latencyMs: 4, capabilities: ['CAP-01'] },
    ],
    edges: [{ from: 'N1', to: 'N2', kind: 'sync' }, { from: 'N2', to: 'N3', kind: 'tx' }, { from: 'N2', to: 'N4', kind: 'sync' }],
  }

  const diff = computeArchFlowDiff(v1, v2)
  assert.equal(diff.hasDiff, true)
  assert.equal(diff.addedNodes.length, 1)
  assert.equal(diff.addedNodes[0].title, 'Redis 缓存')
  assert.equal(diff.changedNodes.length, 1)
  assert.equal(diff.changedNodes[0].title, '审批流服务')
  assert.ok(diff.changedNodes[0].changes.some(c => c.includes('45ms')))
  assert.equal(diff.addedEdgesCount, 1)

  const dir = mkdtempSync(join(tmpdir(), 'bench-v32-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'workspace.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-v32', {
      id: 'conn-test', name: 'Test', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1',
      credentialEnv: '', defaultModel: 'test', thinking: false, applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-v32', { id: 'emp-ethan', roleId: 'engineering', expected: 0, name: 'Ethan', concurrency: 1 })
    const ov = store.companyOverview()
    store.issueProject('iss-v32', {
      projectId: 'proj-erp',
      name: '企业审批流 ERP',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '构建多租户企业审批流系统',
      autoInitRepo: true,
      autoPipeline: false,
    })

    const s1 = store.dispatch('proj-erp', 'startArchClarification', 'c-1', {}) as { id: string }
    store.finishArchClarificationGeneration(s1.id, { ok: true, questions: [{ key: 'backend_lang', title: '语言', options: [{ value: 'go', label: 'Go' }] }], masterFlow: v1 as Record<string, unknown> })
    const s2 = store.dispatch('proj-erp', 'startArchClarification', 'c-2', {}) as { id: string }
    store.finishArchClarificationGeneration(s2.id, { ok: true, questions: [{ key: 'backend_lang', title: '语言', options: [{ value: 'go', label: 'Go' }] }], masterFlow: v2 as Record<string, unknown> })

    const bd = store.board('proj-erp')
    assert.ok(bd.archFlowCoverage)
    assert.ok(bd.archFlowDiff?.hasDiff)
    assert.equal(bd.archFlowDiff.addedNodes.length, 1)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
