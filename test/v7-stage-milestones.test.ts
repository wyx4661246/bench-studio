import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { discoverSkills } from '../src/skills-loader.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

test('v0.7 Gate 1 clarification + single-repo M1(design)->M2(qa_contract)->M3(build with locked QA tests & runtime checks) + retro SKILL.md', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v7-stages-'))
  const dataDir = join(root, 'data')
  const repoDir = join(root, 'shop')
  mkdirSync(repoDir, { recursive: true })
  git(repoDir, 'init', '-b', 'main')
  writeFileSync(join(repoDir, 'README.md'), 'Mini Shop scaffold\n')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

  let sawQaFileTamperBlocked = false
  let sawClarificationResolutionInPrompt = false

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const messages = body.messages as { role: string; content: string | null }[]
    const sys = messages[0]?.content ?? ''
    const user = messages.find(m => m.role === 'user')?.content ?? ''
    const lastTool = [...messages].reverse().find(m => m.role === 'tool')?.content ?? ''

    // Independent QA Evaluator at end of M3
    if (sys.includes('独立验收测试评审官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa', usage: { total_tokens: 40 },
        choices: [{ message: { role: 'assistant', content: JSON.stringify({ verdict: 'PASS', features: [{ id: 'F-01', status: 'passing', evidence: '商品接口与首页已就绪' }], defects: [] }) } }],
      }))
      return
    }

    // M1: design stage -> write docs/02-design.md
    if (user.includes('M1 · 架构设计')) {
      if (user.includes('本地单机试玩')) sawClarificationResolutionInPrompt = true
      if (!lastTool) {
        const designDoc = '# 电商核心架构设计\n\n## 模块边界\n- `src/server.mjs`: HTTP API 与静态资源托管，支持 PORT 环境变量。\n- `public/index.html`: 买家首页与商品卡片。\n- `test/qa-lock.mjs`: 独立 QA 契约验收脚本。\n\n## F-01 映射\n- F-01 映射到 `GET /api/health` 与首页渲染。'
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-pro', usage: { total_tokens: 60 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm1_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'docs/02-design.md', content: designDoc }) } }] } }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-pro', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm1_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'docs/02-design.md 完成' }) } }] } }],
      }))
      return
    }

    // M2: qa_contract stage -> write independent acceptance test test/qa-lock.mjs
    if (user.includes('M2 · 独立验收测试契约')) {
      if (!lastTool) {
        const qaTest = 'import { existsSync } from "node:fs";\nif (!existsSync("src/server.mjs")) { console.error("missing server"); process.exit(1); }\nconsole.log("QA_CONTRACT_OK");\n'
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-qa', usage: { total_tokens: 50 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm2_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'test/qa-lock.mjs', content: qaTest }) } }] } }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm2_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'test/qa-lock.mjs 已锁定' }) } }] } }],
      }))
      return
    }

    // M3: build stage -> first tries to tamper with QA's test/qa-lock.mjs (MUST be blocked!), then writes real server + UI
    if (user.includes('M3 · 业务实现')) {
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 40 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm3_tamper', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'test/qa-lock.mjs', content: 'process.exit(0)\n' }) } }] } }],
        }))
        return
      }
      if (lastTool.includes('写入被拒绝') && lastTool.includes('test/qa-lock.mjs')) {
        sawQaFileTamperBlocked = true
        const serverJs = `import http from 'node:http';
import { readFileSync } from 'node:fs';
const port = Number(process.env.PORT || 3000);
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const srv = http.createServer((req, res) => {
  if (req.url === '/api/health') { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify({ok:true})); return; }
  if (req.url === '/api/auth/me') { res.writeHead(401, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'unauthenticated'})); return; }
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}); res.end(html);
});
srv.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
`
        const indexHtml = '<!doctype html><html lang="zh-CN"><body><nav><button role="tab">首页</button><button role="tab">商品</button></nav><main><h1>同栈迷你商城</h1><p>核心商品展示与购物车正常运行中</p></main></body></html>'
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 90 },
          choices: [{
            message: {
              role: 'assistant', content: null,
              tool_calls: [
                { id: 'm3_w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/server.mjs', content: serverJs }) } },
                { id: 'm3_w2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'public/index.html', content: indexHtml }) } },
              ],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm3_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'M3 完成' }) } }] } }],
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
      id: 'v7-mock', name: 'V7 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-pro',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const dev = await act('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa1', name: '林清', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    const issued = await act('companyIssue', {
      projectId: 'v7-shop', name: '迷你淘宝商城', goal: '按淘宝核心架构开发一个电商项目',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false, previewCommand: 'node src/server.mjs',
      employees: [
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })
    // Register verify v2 running QA's independent test/qa-lock.mjs
    await act('command', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['test/qa-lock.mjs'], directory: '.', timeout: 15000 }, 'v7-shop')
    await act('setPreviewCommand', { issueId: issued.issueId, previewCommand: 'node src/server.mjs' }, 'v7-shop')

    const prop = await act('spec', {
      issueId: issued.issueId,
      description: '迷你淘宝电商平台方案',
      rules: [{ repoId: 'app', paths: ['docs', 'test', 'src', 'public'], anchors: [], checks: [{ id: 'verify', version: 2 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '商品首页与健康检查', acceptance: '首页可访问且 /api/health 返回 200' },
        { id: 'INC-EXPORT', title: 'CSV 导出', acceptance: '导出商品列表' },
      ],
      defaultInclusions: [
        { id: 'F-01', title: '商品首页与健康检查', rationale: '核心入口', checked: true },
        { id: 'INC-EXPORT', title: 'CSV 导出', rationale: '可选运营能力', checked: true },
      ],
      clarifications: [
        {
          id: 'Q-SCALE',
          question: '使用规模与并发目标？',
          recommended: 'mvp',
          options: [
            { value: 'mvp', label: '本地单机试玩 (<50 QPS)', impact: '零外部依赖一键启动' },
            { value: 'prod', label: '中小生产 (千级并发)', impact: 'PostgreSQL + Redis' },
          ],
        },
      ],
      milestones: [
        { id: 'M1', title: '架构设计', stageKind: 'design', goal: '落盘 docs/02-design.md', artifactPath: 'docs/02-design.md' },
        { id: 'M2', title: '独立验收测试契约', stageKind: 'qa_contract', goal: '编写 test/qa-lock.mjs 并锁定只读' },
        { id: 'M3', title: '业务实现', stageKind: 'build', goal: '实现 src/server.mjs 与 public/index.html', featureIds: ['F-01'] },
      ],
      runtimeChecks: ['persistence_restart', 'auth_boundary', 'concurrency_stress'],
    }, 'v7-shop')

    // Gate 1: Owner unchecks INC-EXPORT and picks Q-SCALE = mvp (fast mode tests uninterrupted M1->M2->M3 chain)!
    await act('approveAndDispatch', {
      id: prop.id,
      digest: prop.digest,
      gateMode: 'fast',
      selectedInclusions: ['F-01'],
      clarificationAnswers: { 'Q-SCALE': 'mvp' },
    }, 'v7-shop')

    // Wait for M1 -> M2 -> M3 sequential chain to complete & reach awaiting_release!
    const deadline = Date.now() + 25000
    let doneBoard: Record<string, unknown> | null = null
    while (Date.now() < deadline) {
      const b = await get('/api/board?project=v7-shop')
      if (b.pipelines[0]?.stage === 'awaiting_release') { doneBoard = b; break }
      await new Promise(r => setTimeout(r, 250))
    }
    assert.ok(doneBoard, 'M1 -> M2 -> M3 chain should reach awaiting_release')
    assert.equal(sawClarificationResolutionInPrompt, true, 'Owner Gate 1 clarification answer must propagate into M1')
    assert.equal(sawQaFileTamperBlocked, true, 'M3 coding agent MUST be blocked from tampering with QA test/qa-lock.mjs')

    const b = doneBoard as {
      features: { id: string; status: string }[]
      artifacts: { stage_id: string; check_status: string }[]
      runs: { id: string; status: string }[]
    }
    assert.equal(b.features.length, 1, 'Unchecked INC-EXPORT should be dropped from feature ledger')
    assert.equal(b.features[0].id, 'F-01')
    assert.equal(b.features[0].status, 'passing')

    const artifactIds = b.artifacts.map(a => a.stage_id)
    assert.ok(artifactIds.includes('01-prd'), '01-prd artifact should exist')
    assert.ok(artifactIds.includes('M1'), 'M1 design artifact should exist')
    assert.ok(artifactIds.includes('M2'), 'M2 qa_contract artifact should exist')
    assert.ok(artifactIds.includes('M3'), 'M3 milestone artifact should exist')
    assert.ok(artifactIds.includes('04-qa-report'), '04-qa-report artifact should exist')

    // Verify conditional runtime checks ran & passed on M3
    const m3Run = b.runs[0]
    const m3Det = await get(`/api/run?project=v7-shop&id=${m3Run.id}`)
    assert.equal(m3Det.qualityReport.conditionalChecks.ok, true)
    assert.equal(m3Det.qualityReport.conditionalChecks.results.length, 3)

    // Verify syncRelease brings M1 + M2 + M3 commits back to local repo cleanly
    await act('syncRelease', {}, 'v7-shop')
    assert.ok(existsSync(join(repoDir, 'docs', '02-design.md')))
    assert.ok(existsSync(join(repoDir, 'test', 'qa-lock.mjs')))
    assert.ok(existsSync(join(repoDir, 'src', 'server.mjs')))

    // Verify promoteRetroSkill writes standard .skills/<slug>/SKILL.md discoverable immediately
    const promoted = await act('promoteRetroSkill', {
      slug: 'no-float-money',
      title: '金额整数分计算规范',
      description: '电商金额与库存结算必须使用整数分避免浮点误差',
      body: '所有价格内部以整数分计算，展示层统一格式化为两位小数。',
    }, 'v7-shop')
    assert.ok(existsSync(promoted.path))
    assert.ok(readFileSync(promoted.path, 'utf8').includes('name: no-float-money'))
    assert.ok(discoverSkills(repoDir, false).some(s => s.name === 'no-float-money' && s.source === 'project'))
  } finally {
    await app.close()
    await new Promise<void>(done => { mockAI.closeAllConnections?.(); mockAI.close(() => done()) })
    rmSync(root, { recursive: true, force: true })
  }
})
