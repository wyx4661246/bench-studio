import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore, computePrdCapabilityCoverage } from '../src/team-store.ts'

test('v0.28 5D capability discovery persistence, tier toggle, custom add, and PRD coverage gate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v28-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'workspace.sqlite'))
  try {
    store.companyCommand('companyEmployee', 'emp-p', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    const ov = store.companyOverview()
    store.issueProject('iss-v28', {
      projectId: 'proj-v28',
      name: '智能客服系统',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '搭建带确认支付弹窗与运营后台的可信 RAG 智能客服',
      autoInitRepo: true,
      autoPipeline: false,
    })
    const pid = 'proj-v28'

    // Upsert capabilities across 3 portals & 5 dimensions (with duplicate ignored)
    const up = store.upsertCapabilities(pid, [
      { portal: 'frontend', dimension: 'input', title: '语音输入与ASR转写编辑', description: '按住录音60s转写', riskLevel: 'L0', uiMode: 'inline', tier: 'v1_must', source: 'P12' },
      { portal: 'frontend', dimension: 'action_modal', title: '对话内确认支付弹窗', description: 'L2金额核对与6位PIN幂等锁', riskLevel: 'L2', uiMode: 'modal', tier: 'v1_must', source: 'P13' },
      { portal: 'admin', dimension: 'edge_governance', title: '知识库版本Diff与回滚', description: '支持回滚旧版本', riskLevel: 'L1', uiMode: 'modal', tier: 'v1_must', source: 'P12' },
      { portal: 'frontend', dimension: 'input', title: '语音输入与ASR转写编辑', description: '重复项应自动去重', riskLevel: 'L0', uiMode: 'inline', tier: 'v1_must', source: 'dup' },
    ])
    assert.equal(up.addedCount, 3)
    assert.equal(up.totalCount, 3)

    // Add custom capability via dispatch
    const added = store.dispatch(pid, 'addCustomCapability', 'cmd-v28-2', {
      title: '确认原路退款弹窗',
      portal: 'frontend',
      dimension: 'action_modal',
      riskLevel: 'L2',
      uiMode: 'modal',
      description: 'L2退款金额核对与防重入',
      tier: 'v1_must',
    }) as { capability: { id: string; code: string }; totalCount: number }
    assert.equal(added.totalCount, 4)
    assert.equal(added.capability.code, 'CAP-04')

    // Toggle one capability to v2
    store.dispatch(pid, 'updateCapabilityTier', 'cmd-v28-3', {
      capabilityId: added.capability.id,
      tier: 'v2',
    })

    // Check coverage gate against partial PRD text (covers 语音输入 + 知识库版本回滚, misses 确认支付弹窗)
    const caps = store.listCapabilities(pid)
    const cov = computePrdCapabilityCoverage(caps, '本版支持语音输入与ASR转写编辑，以及知识库版本Diff与回滚功能。')
    assert.equal(cov.totalV1, 3)
    assert.equal(cov.coveredCount, 2)
    assert.equal(cov.coveragePct, 67)
    assert.equal(cov.missing.length, 1)
    assert.match(cov.missing[0].title, /确认支付/)

    // Queue discovery run & finish it
    const queued = store.dispatch(pid, 'discoverCapabilities', 'cmd-v28-4', { focus: '支付与退款确认弹窗' }) as { id: string; state: string }
    assert.equal(queued.state, 'queued')
    const done = store.finishCapabilityDiscoveryRun(queued.id, {
      ok: true,
      summary: '补齐1项弹窗能力',
      capabilities: [
        { portal: 'frontend', dimension: 'action_modal', title: '实名短信核身弹窗', description: 'L2高危操作前短信验证', riskLevel: 'L2', uiMode: 'modal', tier: 'v1_must' },
      ],
    })
    assert.equal(done?.addedCount, 1)

    const bd = store.board(pid)
    assert.equal(bd.capabilities.length, 5)
    assert.equal(bd.capabilityDiscoveryRuns.length, 1)
    assert.equal(bd.capabilityDiscoveryRuns[0].state, 'done')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
