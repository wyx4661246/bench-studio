import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { probeTargetMockLedger, runAntiStubGate } from '../src/quality-gates.ts'
import { loadSkillByName } from '../src/skills-loader.ts'

test('v36: builtin skill anti-illusion-and-mock-ledger is discoverable for R&D and QA agents', () => {
  const skill = loadSkillByName('anti-illusion-and-mock-ledger')
  assert.ok(skill)
  assert.match(skill.content, /GET \/api\/health/)
  assert.match(skill.content, /executionMode/)
  assert.match(skill.content, /进程重启存活测试/)
})

test('v36: runAntiStubGate catches universal OTP backdoors and setTimeout fake-LLM illusions', () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'bench-v36-stub-'))
  try {
    execFileSync('git', ['init'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'test@bench.local'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'Bench Test'], { cwd: repoDir })
    writeFileSync(join(repoDir, 'README.md'), '# init\n')
    execFileSync('git', ['add', '.'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'base'], { cwd: repoDir })
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()

    mkdirSync(join(repoDir, 'src'), { recursive: true })
    writeFileSync(join(repoDir, 'src/illusion.mjs'), [
      'export function checkOtp(verifyCode) { if (verifyCode === "123456") return true; return false; }',
      'export function askAi() { return new Promise(r => setTimeout(() => r("模拟大模型回答完毕"), 500)); }',
    ].join('\n'))
    execFileSync('git', ['add', '.'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'illusions'], { cwd: repoDir })
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()

    const report = runAntiStubGate(repoDir, base, head)
    assert.equal(report.ok, false)
    assert.equal(report.violations.length, 2)
  } finally {
    rmSync(repoDir, { recursive: true, force: true })
  }
})

test('v36: probeTargetMockLedger rejects undeclared silent impersonation and accepts explicit /api/health mock ledger', async () => {
  const wsSilent = mkdtempSync(join(tmpdir(), 'bench-v36-silent-'))
  const wsHonest = mkdtempSync(join(tmpdir(), 'bench-v36-honest-'))

  const silentSrv = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    res.writeHead(404); res.end()
  })

  const honestSrv = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        ok: true,
        integrations: [
          { id: 'llm_rag', label: 'RAG 问答引擎', mode: 'local_engine', isMock: true, envKey: 'TARGET_LLM_API_KEY', note: '本地 SQLite BM25 直答' },
          { id: 'wechat_pay', label: '微信支付网关', mode: 'sandbox_stub', isMock: true, envKey: 'WECHAT_MCH_KEY', note: '沙箱受控桩' },
        ],
      }))
      return
    }
    res.writeHead(404); res.end()
  })

  await new Promise<void>(r => silentSrv.listen(0, '127.0.0.1', () => r()))
  await new Promise<void>(r => honestSrv.listen(0, '127.0.0.1', () => r()))

  try {
    mkdirSync(join(wsSilent, 'src'), { recursive: true })
    writeFileSync(join(wsSilent, 'src/pay.mjs'), 'export function pay() { return { msg: "模拟微信支付成功" }; }\n')

    const silentPort = (silentSrv.address() as { port: number }).port
    const silentRes = await probeTargetMockLedger(`http://127.0.0.1:${silentPort}`, wsSilent)
    assert.equal(silentRes.ok, false)
    assert.deepEqual(silentRes.undeclaredSuspectFiles, ['src/pay.mjs'])

    mkdirSync(join(wsHonest, 'src'), { recursive: true })
    writeFileSync(join(wsHonest, 'src/pay.mjs'), 'export function pay() { return { executionMode: "sandbox_stub", msg: "沙箱仿真支付" }; }\n')

    const honestPort = (honestSrv.address() as { port: number }).port
    const honestRes = await probeTargetMockLedger(`http://127.0.0.1:${honestPort}`, wsHonest)
    assert.equal(honestRes.ok, true)
    assert.equal(honestRes.declaredIntegrations.length, 2)
    assert.equal(honestRes.mockOrDegradedCount, 2)
    assert.equal(honestRes.undeclaredSuspectFiles.length, 0)
  } finally {
    silentSrv.closeAllConnections?.()
    honestSrv.closeAllConnections?.()
    await new Promise<void>(r => silentSrv.close(() => r()))
    await new Promise<void>(r => honestSrv.close(() => r()))
    rmSync(wsSilent, { recursive: true, force: true })
    rmSync(wsHonest, { recursive: true, force: true })
  }
})
