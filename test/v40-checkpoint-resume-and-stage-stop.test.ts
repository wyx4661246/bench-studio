import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'

test('v0.40 abnormal quota stop saves & preserves git checkpoint -> resumeFromCheckpoint recovers files -> step_by_step pauses after every stage', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v40-resume-'))
  const dataDir = join(base, 'data')
  const repoDir = join(base, 'demo-app')

  let quotaExhausted = false
  let s1SawPreservedPart1 = false
  let s2SawFullS1 = false

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      messages: { role: string; content: string | null }[]
    }
    const user = String(body.messages.find(m => m.role === 'user')?.content ?? '')
    const toolMsgs = body.messages.filter(m => m.role === 'tool').map(m => String(m.content ?? ''))

    // Peer reviews
    if (user.includes('跨角色方案同行评审官') || user.includes('阶段同行评审官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 30 },
        choices: [{ message: { role: 'assistant', content: JSON.stringify({ verdict: 'approved', summary: '通过', findings: [] }) } }],
      }))
      return
    }

    // Cold-start Independent QA
    if (user.includes('冷启动独立验收官') || user.includes('独立质量验收官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 40 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: 'PASS',
              results: [
                { id: 'F-01', status: 'passing', evidence: 'src/part1.mjs + src/part2.mjs 已核验' },
                { id: 'F-02', status: 'passing', evidence: 'src/final.mjs 已核验' },
              ],
              defects: [],
            }),
          },
        }],
      }))
      return
    }

    // M0 Design stage
    if (user.includes('docs/02-design.md')) {
      if (!toolMsgs.length) {
        const doc = [
          '# 架构设计契约',
          '## 架构与模块边界',
          '- `src/part1.mjs` 与 `src/part2.mjs`: S1 核心底座模块；`src/final.mjs`: S2 聚合门户模块。',
          '## 数据模型与状态流转',
          '- 本地持久化状态流转：`created -> active -> resolved`，幂等键防重放。',
          '## 接口契约与并发/权限策略',
          '- `GET /api/health` 返回 `200 {"ok":true}`，租户权限服务端硬校验。',
        ].join('\n')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 40 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'd_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'docs/02-design.md', content: doc }) } }],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 20 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'd_sub', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'M0 设计完成' }) } }],
          },
        }],
      }))
      return
    }

    // Simulate quota exhaustion mid-flight when flag is enabled
    if (quotaExhausted) {
      res.writeHead(403, { 'Content-Type': 'application/json', 'x-request-id': 'req_quota_test_001' })
      res.end(JSON.stringify({
        error: {
          message: '预扣费额度失败, 用户剩余额度: ¥0.005200, 需要预扣费额度: ¥0.017800',
          code: 'insufficient_user_quota',
        },
      }))
      return
    }

    // S1 Stage: First writes src/part1.mjs, then quota runs out on Step 2! When resumed after top-up, checks src/part1.mjs exists, writes src/part2.mjs & submits!
    if (user.includes('S1 核心底座')) {
      const resumed = user.includes('无损恢复续跑')
      if (!resumed) {
        if (!toolMsgs.length) {
          // After writing src/part1.mjs on Step 1, flip quotaExhausted=true so Step 2 crashes mid-run!
          quotaExhausted = true
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({
            model: 'mock-dev',
            usage: { total_tokens: 35 },
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{ id: 's1_p1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/part1.mjs', content: 'export const PART1 = "preserved_across_crash"\n' }) } }],
              },
            }],
          }))
          return
        }
      } else {
        if (!toolMsgs.length) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({
            model: 'mock-dev',
            usage: { total_tokens: 25 },
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{ id: 's1_rd', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/part1.mjs' }) } }],
              },
            }],
          }))
          return
        }
        if (toolMsgs.length === 1) {
          if (toolMsgs[0].includes('preserved_across_crash')) s1SawPreservedPart1 = true
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({
            model: 'mock-dev',
            usage: { total_tokens: 35 },
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{ id: 's1_p2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/part2.mjs', content: 'import { PART1 } from "./part1.mjs"\nexport const PART2 = PART1 + "_and_resumed"\n' }) } }],
              },
            }],
          }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 20 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 's1_sub', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'S1 从检查点恢复并完成' }) } }],
            },
          }],
        }))
        return
      }
    }

    // S2 Final Stage
    if (user.includes('S2 业务门户')) {
      if (!toolMsgs.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 25 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 's2_rd', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/part2.mjs' }) } }],
            },
          }],
        }))
        return
      }
      if (toolMsgs.length === 1) {
        if (toolMsgs[0].includes('_and_resumed')) s2SawFullS1 = true
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 30 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 's2_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/final.mjs', content: 'import { PART2 } from "./part2.mjs"\nexport const FINAL = PART2 + "_done"\n' }) } }],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 20 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 's2_sub', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'S2 完成' }) } }],
          },
        }],
      }))
      return
    }

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ model: 'mock', choices: [{ message: { role: 'assistant', content: 'ok' } }] }))
  })
  await new Promise<void>(done => mockAI.listen(0, '127.0.0.1', () => done()))
  const mockUrl = `http://127.0.0.1:${(mockAI.address() as { port: number }).port}/v1`

  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(app.url + '/')).text()
    const token = html.match(/name="harness-session" content="([0-9a-f]+)"/)?.[1]
    assert.ok(token)
    const get = async (p: string) => (await fetch(app.url + p, { headers: { 'x-harness-session': token } })).json()
    let seq = 0
    const act = async (action: string, args: Record<string, unknown>, projectId?: string) => {
      const r = await fetch(app.url + '/api/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: app.url, 'x-harness-session': token },
        body: JSON.stringify({ action, commandId: `v40-${++seq}`, args, ...(projectId ? { projectId } : {}) }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'v40-mock', name: 'V40 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-dev',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const dev = await act('companyEmployee', { id: 'dev40', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa40', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    const issued = await act('companyIssue', {
      projectId: 'v40-proj', name: '检查点恢复与单阶段停点测试', goal: '验证异常中断恢复与逐阶段必停',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false,
      employees: [
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })

    // Configure step_by_step ("做到一个阶段就停止")
    await act('setGateMode', { issueId: issued.issueId, gateMode: 'step_by_step' }, 'v40-proj')

    const prop = await act('spec', {
      issueId: issued.issueId,
      description: '两阶段增量开发方案',
      rules: [{ repoId: 'app', paths: ['docs', 'src'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: 'S1 底座', acceptance: 'part1 + part2 就绪' },
        { id: 'F-02', title: 'S2 门户', acceptance: 'final 模块就绪' },
      ],
      milestones: [
        { id: 'M0', title: '架构设计', stageKind: 'design', artifactPath: 'docs/02-design.md', goal: '编写 docs/02-design.md' },
        { id: 'S1', title: 'S1 核心底座', stageKind: 'build', goal: '实现 S1 核心底座 part1 + part2', featureIds: ['F-01'] },
        { id: 'S2', title: 'S2 业务门户', stageKind: 'build', goal: '实现 S2 业务门户 final', featureIds: ['F-02'] },
      ],
    }, 'v40-proj')

    const waitUntil = async (pred: (b: Record<string, unknown>) => boolean, label: string) => {
      const deadline = Date.now() + 10000
      let last: Record<string, unknown> | null = null
      while (Date.now() < deadline) {
        const b = await get('/api/board?project=v40-proj')
        last = b
        if (pred(b)) return b
        await new Promise(r => setTimeout(r, 150))
      }
      throw new Error(`Timed out waiting for ${label}: pipe=${JSON.stringify(last?.pipelines)} runs=${JSON.stringify((last?.runs as any[] ?? []).map(r => ({ id: r.id, status: r.status, detail: r.detail, resume_commit: r.resume_commit })))}`)
    }

    const boardReadyProp = await waitUntil(b => ((b.proposals as any[])?.[0]?.digest != null), 'proposal ready')
    const p0 = (boardReadyProp.proposals as any[])[0]
    await act('approveAndDispatch', { id: p0.id, digest: p0.digest }, 'v40-proj')

    // 1. M0 finishes and PAUSES at awaiting_design_gate (S1 NOT started yet)
    const atM0Stop = await waitUntil(
      b => (b.pipelines as any[])[0]?.stage === 'awaiting_design_gate' && Boolean((b.pipelines as any[])[0]?.pending_gate_run_id),
      'M0 pause at design gate',
    )
    const m0RunId = (atM0Stop.pipelines as any[])[0].pending_gate_run_id
    assert.equal((atM0Stop.runs as any[]).length, 1, 'Only M0 must have run before owner approval')

    // 2. Owner approves M0 -> S1 starts, writes src/part1.mjs, then hits HTTP 403 quota exhaustion on Step 2!
    await act('approveStageGate', { runId: m0RunId, approve: true }, 'v40-proj')
    const atS1Crash = await waitUntil(
      b => (b.runs as any[]).some(r => r.id !== m0RunId && r.status === 'failed' && String(r.detail).includes('insufficient_user_quota')),
      'S1 quota crash with saved checkpoint',
    )
    const crashedS1 = (atS1Crash.runs as any[]).find(r => r.id !== m0RunId)!
    assert.ok(crashedS1.resume_commit, 'Quota-crashed S1 MUST auto-save valid git checkpoint SHA')

    // 3. Even if user clicks resume BEFORE recharging (crashing on Step 0 before new edits!), inherited checkpoint MUST NOT be wiped to null!
    const prematureResume = await act('resumeFromCheckpoint', { id: crashedS1.id }, 'v40-proj')
    const atSecondCrash = await waitUntil(
      b => (b.runs as any[]).some(r => r.id === prematureResume.runId && r.status === 'failed'),
      'Premature resume quota crash on Step 0',
    )
    const crashedAgain = (atSecondCrash.runs as any[]).find(r => r.id === prematureResume.runId)!
    assert.equal(crashedAgain.resume_commit, crashedS1.resume_commit, 'Step-0 crash MUST preserve inherited git checkpoint SHA!')

    // 4. User recharges API key -> clicks resumeFromCheckpoint -> S1 recovers src/part1.mjs, writes src/part2.mjs, and PAUSES at S1 Stage Stop (S2 still NOT started!)
    quotaExhausted = false
    const goodResume = await act('resumeFromCheckpoint', { id: crashedAgain.id }, 'v40-proj')
    const atS1StageStop = await waitUntil(
      b => (b.pipelines as any[])[0]?.stage === 'awaiting_milestone_gate' && (b.pipelines as any[])[0]?.pending_gate_run_id === goodResume.runId,
      'S1 resumed & paused at stage gate (step_by_step)',
    )
    assert.equal(s1SawPreservedPart1, true, 'Resumed S1 agent MUST see src/part1.mjs preserved from pre-crash checkpoint')
    const s2Task = (atS1StageStop.tasks as any[]).find(t => t.milestone_id === 'S2')!
    assert.equal((atS1StageStop.runs as any[]).some(r => r.task_id === s2Task.id), false, 'Under step_by_step, S2 MUST NOT start while S1 is paused for owner inspection')

    // 5. Owner approves S1 -> S2 (final stage) runs, sees S1 files, passes Independent QA, AND ALSO PAUSES at S2 Stage Stop under step_by_step!
    await act('approveStageGate', { runId: goodResume.runId, approve: true, note: 'S1 效果验收通过' }, 'v40-proj')
    const atS2StageStop = await waitUntil(
      b => {
        const p = (b.pipelines as any[])[0]
        const gateRun = (b.runs as any[]).find(r => r.id === p?.pending_gate_run_id)
        return p?.stage === 'awaiting_milestone_gate' && gateRun?.task_id === s2Task.id && gateRun?.status === 'ready'
      },
      'Final S2 ALSO pauses at awaiting_milestone_gate under step_by_step',
    )
    assert.equal(s2SawFullS1, true, 'S2 MUST inherit resumed S1 commit')
    const s2GateRunId = (atS2StageStop.pipelines as any[])[0].pending_gate_run_id

    // 6. Owner approves final S2 -> transitions cleanly to awaiting_release!
    await act('approveStageGate', { runId: s2GateRunId, approve: true, note: 'S2 终验通过' }, 'v40-proj')
    const finalBoard = await waitUntil(b => (b.pipelines as any[])[0]?.stage === 'awaiting_release', 'awaiting_release after final approval')
    assert.equal((finalBoard.pipelines as any[])[0].stage, 'awaiting_release')
  } finally {
    await app.close()
    mockAI.close()
    rmSync(base, { recursive: true, force: true })
  }
})
