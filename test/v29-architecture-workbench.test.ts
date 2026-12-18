import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { computeArchitectureQualityScore } from '../src/specialists.ts'

test('v0.29 capability-aware architecture team recomposition (P11/P12/P6/P3) and 6-dim quality score', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v29-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'workspace.sqlite'))
  try {
    store.companyCommand('companyEmployee', 'emp-p', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    const ov = store.companyOverview()
    store.issueProject('iss-v29', {
      projectId: 'proj-v29',
      name: '智能客服系统',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '搭建可信 RAG 智能客服系统',
      autoInitRepo: true,
      autoPipeline: false,
    })

    // Seed Stage 1 capabilities covering IM/voice, payment/refund modals, and multi-tenant DB
    store.upsertCapabilities('proj-v29', [
      { portal: 'frontend', dimension: 'input', title: '语音输入 ASR 与 SSE 流式对话', description: '实时长连接', riskLevel: 'L1', uiMode: 'inline', tier: 'v1_must' },
      { portal: 'frontend', dimension: 'action_modal', title: '确认支付弹窗与确认退款弹窗', description: 'L2 资金幂等锁', riskLevel: 'L2', uiMode: 'modal', tier: 'v1_must' },
      { portal: 'admin', dimension: 'edge_governance', title: '多租户 PostgreSQL pgvector 知识库审计', description: 'SQL DDL 隔离', riskLevel: 'L2', uiMode: 'page', tier: 'v1_must' },
    ])

    const recomposed = store.dispatch('proj-v29', 'recomposeArchitectureTeam', 'cmd-v29-1', { maxSpecialists: 6 }) as {
      specialists: { code: string; name: string }[]
    }
    const codes = new Set(recomposed.specialists.map(s => s.code))
    assert.ok(codes.has('P9'), 'should include P9 AI/RAG')
    assert.ok(codes.has('P6'), 'should include P6 IM/SSE realtime')
    assert.ok(codes.has('P3'), 'should include P3 Payment/Refund')
    assert.ok(codes.has('P11'), 'should include P11 Frontend/Modal')
    assert.ok(codes.has('P12'), 'should include P12 Data/DDL')

    // Quality score detects Bench Vault pollution & missing DDL/sequenceDiagram
    const bad = computeArchitectureQualityScore({
      adrContent: '目录 bench-vault/ 语音 ASR 全部 Non-Goal V2',
      hasPanorama: false,
      projectName: '智能客服系统',
      boundedContextIds: ['BC-01', 'BC-02'],
    })
    assert.ok(bad.totalScore < 50)
    assert.ok(bad.deductions.some(d => d.includes('Bench Vault')))
    assert.ok(bad.deductions.some(d => d.includes('SQL DDL')))

    // Quality score gives Grade A for complete 8-chapter SDD + ADR + rich panorama
    const good = computeArchitectureQualityScore({
      adrContent: [
        '## 1. 技术栈定标：TypeScript + PostgreSQL + pgvector',
        'ADR-001 ADR-002 ADR-003 ADR-004 ADR-005 采纳改法，升档触发阈值 QPS > 200',
        'BC-01 BC-02 CREATE TABLE sessions (id UUID PRIMARY KEY, tenant_id TEXT NOT NULL);',
        'POST /api/v1/sessions/:id/messages:stream POST /api/v1/actions/:id/confirm WebSocket SSE GET /api/v1/health',
        '```mermaid\nsequenceDiagram\nA->>B: hi\n```\n```mermaid\nsequenceDiagram\nA->>B: pay\n```',
        '逐跳延迟账本 TTFT 740ms ActionIntent idempotency_key completed_locked',
      ].join('\n'),
      hasPanorama: true,
      panoramaHtml: 'x'.repeat(23000) + ' POST /api/v1/actions ADR-001 BC-01',
      projectName: '智能客服系统',
      boundedContextIds: ['BC-01', 'BC-02'],
    })
    assert.equal(good.grade, 'A')
    assert.equal(good.totalScore, 100)
    assert.equal(good.deductions.length, 0)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
