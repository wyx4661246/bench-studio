import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { discoverSkills, loadSkillByName } from '../src/skills-loader.ts'
import { runAntiStubGate, runBrowserRuntimeSmoke } from '../src/quality-gates.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

test('v0.6 SKILL.md loader discovers builtin + project skills and Anti-Stub + Chrome CDP gates catch real defects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v6-unit-'))
  try {
    // 1. Project-local SKILL.md discovery
    const skillDir = join(root, '.skills', 'my-custom-sop')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: my-custom-sop\ndescription: Custom project engineering rule\n---\nAlways check boundaries.\n')
    const list = discoverSkills(root, false)
    assert.ok(list.some(s => s.name === 'verification-before-completion' && s.source === 'builtin'))
    assert.ok(list.some(s => s.name === 'my-custom-sop' && s.source === 'project'))
    const loaded = loadSkillByName('my-custom-sop', root, false)
    assert.ok(loaded?.content.includes('Always check boundaries'))

    // 2. Anti-Stub static gate catches TODO, window.alert, empty handler
    const repo = join(root, 'repo')
    mkdirSync(join(repo, 'public'), { recursive: true })
    git(repo, 'init', '-b', 'main')
    writeFileSync(join(repo, 'README.md'), 'init\n')
    git(repo, 'add', '-A')
    git(repo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')
    const base = git(repo, 'rev-parse', 'HEAD')

    writeFileSync(join(repo, 'public', 'app.js'), 'function run() {\n  // TODO: implement save\n  window.alert("bad");\n}\n')
    git(repo, 'add', '-A')
    git(repo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'stub')
    const stubCommit = git(repo, 'rev-parse', 'HEAD')
    const stubRes = runAntiStubGate(repo, base, stubCommit)
    assert.equal(stubRes.ok, false)
    assert.ok(stubRes.violations.some(v => v.rule.includes('TODO')))
    assert.ok(stubRes.violations.some(v => v.rule.includes('原生弹窗')))

    // 3. Real Chrome CDP runtime smoke gate catches uncaught JS exception & passes interactive clean page
    let serveBroken = true
    const webSrv = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      if (serveBroken) {
        res.end('<!doctype html><html><body><h1>Broken App</h1><script>window.nonExistentCrashFn();</script></body></html>')
      } else {
        res.end(`<!doctype html><html><body>
          <nav><button role="tab" onclick="document.getElementById('v').textContent='Tab1'">概览</button>
          <button role="tab" onclick="document.getElementById('v').textContent='Tab2'">台账</button></nav>
          <main><h1>同栈工作台实时测试</h1><p id="v">默认加载正常数据内容</p></main>
        </body></html>`)
      }
    })
    await new Promise<void>(done => webSrv.listen(0, '127.0.0.1', () => done()))
    const webUrl = `http://127.0.0.1:${(webSrv.address() as { port: number }).port}`
    try {
      const badSmoke = await runBrowserRuntimeSmoke(webUrl)
      if (badSmoke.mode === 'chrome-cdp') {
        assert.equal(badSmoke.ok, false, 'CDP smoke should fail on runtime JS exception')
        assert.ok(badSmoke.pageErrors.length > 0, 'CDP should capture pageErrors')
      }
      serveBroken = false
      const goodSmoke = await runBrowserRuntimeSmoke(webUrl, { expect: ['同栈工作台实时测试'] })
      assert.equal(goodSmoke.ok, true, `Clean page should pass CDP smoke: ${goodSmoke.error ?? ''}`)
      if (goodSmoke.mode === 'chrome-cdp') {
        assert.ok(goodSmoke.clickedTabs >= 2, 'CDP should click visible navigation tabs')
        assert.equal(goodSmoke.pageErrors.length, 0)
      }
    } finally {
      await new Promise<void>(done => { webSrv.closeAllConnections?.(); webSrv.close(() => done()) })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v0.6 end-to-end closed loop: Anti-Stub reject -> Independent QA rejects missing F-02 -> Auto-Repair -> 100% PASS', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v6-e2e-'))
  const dataDir = join(root, 'data')
  const repoDir = join(root, 'app')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  git(repoDir, 'init', '-b', 'main')
  writeFileSync(join(repoDir, 'src', 'mod.mjs'), 'export const ready = false;\n')
  writeFileSync(join(repoDir, 'check.mjs'), 'process.exit(0)\n')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

  let sawAntiStubRepair = false
  let sawQARepair = false
  let qaCalls = 0

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const messages = body.messages as { role: string; content: string | null }[]
    const sys = messages[0]?.content ?? ''
    const user = messages.find(m => m.role === 'user')?.content ?? ''
    const lastTool = [...messages].reverse().find(m => m.role === 'tool')?.content ?? ''

    // Independent Cold-Start QA Evaluator branch
    if (sys.includes('独立验收测试评审官')) {
      qaCalls++
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-qa', usage: { total_tokens: 40 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'qa_r', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/mod.mjs' }) } }] } }],
        }))
        return
      }
      const hasF2 = lastTool.includes('exportFeatureTwo')
      const verdict = hasF2
        ? { verdict: 'PASS', features: [{ id: 'F-01', status: 'passing', evidence: 'exportFeatureOne verified' }, { id: 'F-02', status: 'passing', evidence: 'exportFeatureTwo verified' }], defects: [] }
        : { verdict: 'FAIL', features: [{ id: 'F-01', status: 'passing', evidence: 'exportFeatureOne present' }, { id: 'F-02', status: 'missing', evidence: '缺少 exportFeatureTwo 函数' }], defects: ['缺少 F-02 要求的 exportFeatureTwo'] }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ model: 'mock-qa', usage: { total_tokens: 50 }, choices: [{ message: { role: 'assistant', content: JSON.stringify(verdict) } }] }))
      return
    }

    // Generator (阿远) branch
    if (user.includes('反偷懒静态门禁未通过')) sawAntiStubRepair = true
    if (user.includes('独立 QA')) sawQARepair = true

    if (!lastTool) {
      let code: string
      if (user.includes('独立 QA')) {
        // Attempt 3: both F-01 and F-02 clean!
        code = 'export function exportFeatureOne() { return 1 }\nexport function exportFeatureTwo() { return 2 }\n'
      } else if (user.includes('反偷懒静态门禁未通过')) {
        // Attempt 2: removed TODO, but forgot F-02!
        code = 'export function exportFeatureOne() { return 1 }\n'
      } else {
        // Attempt 1: lazy stub with TODO!
        code = 'export function exportFeatureOne() { return 1 }\n// TODO: implement feature two\n'
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev', usage: { total_tokens: 60 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'dev_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/mod.mjs', content: code }) } }] } }],
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-dev', usage: { total_tokens: 30 },
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'dev_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'submitted' }) } }] } }],
    }))
  })
  await new Promise<void>(done => mockAI.listen(0, '127.0.0.1', () => done()))
  const mockUrl = `http://127.0.0.1:${(mockAI.address() as { port: number }).port}/v1`

  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(app.url + '/')).text()
    const token = html.match(/name="harness-session" content="([0-9a-f]+)"/)?.[1]
    assert.ok(token)
    const headers = { 'x-harness-session': token, 'x-harness-studio': 'default' }
    const get = async (p: string) => { const r = await fetch(app.url + p, { headers }); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d }
    const act = async (action: string, args: Record<string, unknown>, projectId = '') => {
      const r = await fetch(app.url + '/api/action', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', origin: app.url },
        body: JSON.stringify({ action, commandId: `${action}-${Math.random().toString(36).slice(2)}`, projectId, args }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'v6-mock', name: 'V6 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-pro',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const dev = await act('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa1', name: '林清', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    assert.ok(ov.availableSkills.length >= 4, 'companyOverview should expose standard SKILL.md catalog')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    const issued = await act('companyIssue', {
      projectId: 'v6-proj', name: 'V6 Quality Gate', goal: 'Implement F-01 and F-02 cleanly',
      rootDirectory: repoDir,
      employees: [
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })
    await act('repo', { repoId: 'app', directory: repoDir, baselineBranch: 'main', expectedRevision: 0 }, 'v6-proj')
    const b0 = await get('/api/board?project=v6-proj')
    const devM = b0.members.find((m: { name: string }) => m.name === '阿远')
    await act('member', { id: devM.id, name: devM.name, roleId: devM.role_id, roleVersion: devM.role_version, concurrency: 2, grants: { app: 'write' } }, 'v6-proj')
    await act('command', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['check.mjs'], directory: '.', timeout: 10000 }, 'v6-proj')

    const spec = await act('spec', {
      issueId: issued.issueId,
      description: '实现 F-01 和 F-02',
      rules: [{ repoId: 'app', paths: ['src'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '特性一', acceptance: '导出 exportFeatureOne 返回 1' },
        { id: 'F-02', title: '特性二', acceptance: '导出 exportFeatureTwo 返回 2' },
      ],
    }, 'v6-proj')
    await act('approveAndDispatch', { id: spec.id, digest: spec.digest }, 'v6-proj')

    const deadline = Date.now() + 15000
    let acceptedRun: { id: string; attempt: number; status: string } | undefined
    while (Date.now() < deadline) {
      const b = await get('/api/board?project=v6-proj')
      acceptedRun = b.runs.find((r: { status: string; attempt: number }) => r.status === 'accepted' && r.attempt === 3)
      if (acceptedRun) break
      await new Promise(r => setTimeout(r, 150))
    }

    assert.ok(acceptedRun, 'Attempt 3 should pass after Anti-Stub (att1) and Independent QA (att2) auto-repairs')
    assert.equal(sawAntiStubRepair, true, 'Attempt 2 must receive Anti-Stub rejection feedback')
    assert.equal(sawQARepair, true, 'Attempt 3 must receive Independent QA missing-feature feedback')
    assert.ok(qaCalls >= 2, 'Independent QA Evaluator should run on attempts 2 and 3')

    const finalBoard = await get('/api/board?project=v6-proj')
    assert.equal(finalBoard.featureSummary.total, 2)
    assert.equal(finalBoard.featureSummary.passing, 2)
    const detail = await get(`/api/run?project=v6-proj&id=${acceptedRun.id}`)
    assert.equal(detail.qualityReport.antiStub.ok, true)
    assert.equal(detail.qualityReport.qaEvaluation.verdict, 'PASS')
  } finally {
    await app.close()
    await new Promise<void>(done => { mockAI.closeAllConnections?.(); mockAI.close(() => done()) })
    rmSync(root, { recursive: true, force: true })
  }
})
