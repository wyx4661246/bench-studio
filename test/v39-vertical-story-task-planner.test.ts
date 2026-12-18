import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planVerticalStorySlices } from '../src/specialists.ts'
import type { ArchFlowSpec } from '../src/specialists.ts'
import { TeamStore } from '../src/team-store.ts'
import { runAntiStubGate, runBrowserRuntimeSmoke } from '../src/quality-gates.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

test('v0.39 vertical story task planner (DSH / Spec-Kit / Superpowers benchmark) + Docs-in-Repo mount + Anti-Debug-UI & Multi-Portal Smoke Gates', async () => {
  const samplePrototypeHtml = `<!DOCTYPE html>
<html><head><title>智能客服系统 · 三端一体高保真原型</title>
<style>:root { --brand: #2563EB; --bg: #F4F5F7; --surface: #FFFFFF; --border: #E2E8F0; }</style>
</head><body>
<button>🎙 语音输入</button>
<button>👍 有帮助</button>
<button>🎧 一键转人工坐席</button>
<button>✓ 采纳并回填输入框</button>
<button>✨ 改写语气</button>
<button>📥 记入待补录知识库</button>
</body></html>`

  const sampleInteractionSpec = [
    '# 交互细节规格书',
    '## 2. 端用户前台微交互细节（/chat）',
    '### 2.1 多模态语音输入转写闭环',
    '### 2.2 点赞与点踩坏例反馈弹窗',
    '### 2.3 可信引用角标 [1] 展开抽屉',
    '## 3. 坐席协同工作台微交互细节（/workbench）',
    '### 3.1 高密度三栏响应式比例与折叠',
    '### 3.2 五字段交接包摘要卡片展开',
    '### 3.3 Copilot 三键草稿回填',
    '## 4. 运营与知识治理后台（/admin）',
    '### 4.1 坏例待补录一键转 FAQ 索引',
    '### 4.2 离线金标安全红线评测门禁面板',
  ].join('\n')

  const flow: ArchFlowSpec = {
    slaTargetMs: 800,
    nodes: [
      { id: 'N1', lane: 'L1', title: '客户会话入口', subtitle: 'RAG 对话与引用溯源', capabilities: ['CAP-01'] },
      { id: 'N2', lane: 'L1', title: '坐席工作台', subtitle: '三栏协同与 Copilot', capabilities: ['CAP-02'] },
      { id: 'N3', lane: 'L1', title: '知识运营后台', subtitle: '冷启动补录与评测门禁', capabilities: ['CAP-03'] },
      { id: 'N4', lane: 'L2', title: 'API 鉴权与限流网关', apis: ['GET /api/health', 'POST /api/v1/auth/login'] },
      { id: 'N5', lane: 'L3', title: '混合检索与会话状态机', kind: 'primary', apis: ['POST /api/v1/chat/messages'] },
      { id: 'N6', lane: 'L3', title: '转人工交接包与 Copilot', kind: 'tx', apis: ['POST /api/v1/chat/sessions/:id/handoff'] },
      { id: 'N7', lane: 'L3', title: '知识导入与红线评测引擎', kind: 'async', apis: ['POST /api/v1/eval/runs'] },
      { id: 'N8', lane: 'L4', title: 'SQLite WAL 主存储', kind: 'infra', tables: ['tenants', 'documents', 'sessions', 'handoffs'] },
    ],
    edges: [
      { from: 'N1', to: 'N5', kind: 'sync' },
      { from: 'N2', to: 'N6', kind: 'tx' },
      { from: 'N3', to: 'N7', kind: 'async' },
    ],
  }

  const plan = planVerticalStorySlices(
    flow,
    [
      { code: 'CAP-01', title: 'RAG 问答与引用', tier: 'v1_must', risk_level: 'L1' },
      { code: 'CAP-02', title: '五字段交接包与坐席三栏', tier: 'v1_must', risk_level: 'L2' },
      { code: 'CAP-03', title: '知识补录与红线评测', tier: 'v1_must', risk_level: 'L1' },
    ],
    [
      { id: 'F-01', title: '客户端问答与点踩反馈', acceptance: '展示引用角标与点踩坏例回流' },
      { id: 'F-02', title: '三栏坐席台与 Copilot', acceptance: '左队列中对话右三键草稿' },
      { id: 'F-03', title: '知识导入与红线评测', acceptance: '支持导入建索引与 0 漏拦评测' },
    ],
    {
      repoId: 'app',
      isZeroDep: true,
      prototypeHtml: samplePrototypeHtml,
      prototypeTitle: '智能客服系统 · 三端一体高保真原型',
      interactionSpec: sampleInteractionSpec,
      prdMarkdown: '# 智能客服 PRD\n核心价值链闭环',
    },
  )

  assert.ok(plan)
  assert.equal(plan.mode, 'vertical_story')
  assert.equal(plan.totalSlices, 4, '1 Foundation/Seed/Shell + 3 Vertical [US1..US3] Story Slices')
  assert.deepEqual(plan.milestones.map(m => m.id), ['M1', 'M2', 'S1', 'S2', 'S3', 'S4'])
  assert.deepEqual(
    plan.milestones.slice(2).map(m => m.storyCode),
    ['FOUNDATION', 'US1', 'US2', 'US3'],
  )
  assert.deepEqual(
    plan.milestones.slice(3).map(m => m.portalId),
    ['chat', 'workbench', 'admin'],
  )
  assert.ok(plan.milestones[2].ownedFiles?.includes('src/seed.mjs'), 'S1 Foundation owns out-of-the-box src/seed.mjs')
  assert.ok(plan.milestones[3].ownedFiles?.includes('public/portal-us1.js'), 'S2 [US1] owns modular frontend portal-us1.js')
  assert.ok(plan.milestones[4].ownedFiles?.includes('public/portal-us2.js'), 'S3 [US2] owns modular frontend portal-us2.js')
  assert.ok(plan.milestones[5].ownedFiles?.includes('public/portal-us3.js'), 'S4 [US3] owns modular frontend portal-us3.js')
  assert.ok(plan.milestones[3].uiAnchors?.some(a => a.includes('语音') || a.includes('引用')), 'S2 extracts Sora interaction spec UI anchors')
  assert.match(plan.tasksMarkdown, /docs\/03-tasks\.md/)
  assert.match(plan.tasksMarkdown, /\[data-portal="workbench"\]/)

  // 2. Verify TeamStore default launchBuildPipeline materializes _upstream/design-specs/ + 03-tasks.md
  const root = mkdtempSync(join(tmpdir(), 'bench-v39-'))
  const repoDir = join(root, 'cs-repo')
  mkdirSync(repoDir, { recursive: true })
  git(repoDir, 'init', '-b', 'main')
  writeFileSync(join(repoDir, 'README.md'), '# CS\n')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

  const store = new TeamStore(join(root, 'workspace.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-v39', {
      id: 'conn-test', name: 'Test', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1',
      credentialEnv: '', defaultModel: 'test', thinking: false,
    })
    store.companyCommand('companyEmployee', 'emp-p', { id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1 })
    store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', roleId: 'engineering', expected: 0, name: 'Ethan', concurrency: 2 })
    store.companyCommand('companyEmployee', 'emp-q', { id: 'emp-claire', roleId: 'qa', expected: 0, name: 'Claire', concurrency: 2 })
    const ov = store.companyOverview()
    const issued = store.issueProject('cmd-issue-v39', {
      projectId: 'proj-v39',
      name: '智能客服 v39',
      rootDirectory: repoDir,
      goal: '构建三端一体智能客服系统',
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      autoInitRepo: true,
      autoPipeline: false,
    })
    const bd0 = store.board('proj-v39')
    store.dispatch('proj-v39', 'spec', 'cmd-spec-v39', {
      issueId: issued.issueId,
      description: '三端智能客服方案',
      rules: [{
        repoId: bd0.repos[0].repoId,
        baseline: bd0.repos[0].baselineCommit,
        paths: ['docs', 'test', 'src', 'public', 'package.json'],
        anchors: [],
        checks: [{ repoId: bd0.repos[0].repoId, id: 'verify', version: 1 }],
      }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '客户端问答', acceptance: '支持检索引用与点踩' },
        { id: 'F-02', title: '三栏坐席台', acceptance: '支持交接包与 Copilot' },
      ],
    })
    assert.ok(issued.issueId)
    store.saveStageArtifact('proj-v39', issued.issueId, {
      stageId: '01-prd',
      title: 'PRD',
      path: 'docs/01-prd.md',
      kind: 'prd',
      content: '# 智能客服 PRD\n完整业务范围',
      checkStatus: 'passed',
      checkDetail: 'ok',
    })
    assert.ok(issued.issueId)
    store.saveStageArtifact('proj-v39', issued.issueId, {
      stageId: '01-interaction-spec',
      title: '交互规格书',
      path: 'docs/01-interaction-spec.md',
      kind: 'design',
      content: sampleInteractionSpec,
      checkStatus: 'passed',
      checkDetail: 'ok',
    })
    store.saveUIPrototype({
      projectId: 'proj-v39',
      employeeId: String(ov.employees[0].id),
      themeId: 'industrial-blue',
      title: '智能客服三端高保真原型',
      summary: '三端联动',
      html: samplePrototypeHtml,
    })

    const ac = store.dispatch('proj-v39', 'startArchClarification', 'ac-v39', {}) as { id: string }
    store.finishArchClarificationGeneration(ac.id, {
      ok: true,
      questions: [{ key: 'backend_lang', title: '语言', options: [{ value: 'node22', label: 'Node 22', recommended: true }] }],
      masterFlow: flow,
    })

    const bdBefore = store.board('proj-v39')
    assert.ok(bdBefore.verticalStoryPlan, 'board() exposes verticalStoryPlan')
    assert.equal(bdBefore.verticalStoryPlan?.designManifest.hasPrototype, true)

    // Launch without specifying sliceMode -> defaults to 'vertical_story'!
    const launched = store.dispatch('proj-v39', 'launchBuildPipeline', 'cmd-launch-v39', {
      gateMode: 'fast',
    }) as unknown as { sliceMode: string; createdTasks: string[] }
    assert.equal(launched.sliceMode, 'vertical_story')
    assert.equal(launched.createdTasks.length, 6, 'M1 + M2 + S1 + S2 + S3 + S4')

    const upstreams = store.upstreamWorkspaces('proj-v39', launched.createdTasks[0])
    const designMount = upstreams.find(u => u.repoId === 'design-specs')
    assert.ok(designMount, 'upstreamWorkspaces mounts _upstream/design-specs read-only bundle')
    assert.equal(existsSync(join(designMount!.directory, '01-prd.md')), true)
    assert.equal(existsSync(join(designMount!.directory, '01-interaction-spec.md')), true)
    assert.equal(existsSync(join(designMount!.directory, '01-prototype.html')), true)
    assert.equal(existsSync(join(designMount!.directory, '03-tasks.md')), true)
    assert.match(readFileSync(join(designMount!.directory, '01-prototype.html'), 'utf8'), /三端一体高保真原型/)

    // 3. Anti-Debug-Scaffold Gate catches S1 debug page masquerading as product UI
    const baseCommit = git(repoDir, 'rev-parse', 'HEAD')
    mkdirSync(join(repoDir, 'public'), { recursive: true })
    writeFileSync(join(repoDir, 'public', 'index.html'), '<html><body><p>登录接口（演示 401 与 200 拓扑字段）</p></body></html>')
    git(repoDir, 'add', '-A')
    git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'debug-ui')
    const badCommit = git(repoDir, 'rev-parse', 'HEAD')
    const antiStubBad = runAntiStubGate(repoDir, baseCommit, badCommit)
    assert.equal(antiStubBad.ok, false, 'Anti-Stub MUST block API debug harness HTML masquerading as user UI')
    assert.ok(antiStubBad.violations.some(v => v.rule.includes('调试脚手架')))

    // 4. Multi-Portal Browser Runtime Smoke Gate verifies all required data-portal panels render real content AND isolate inactive panels
    let portalMode: 'missing' | 'leaking' | 'isolated' = 'missing'
    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      if (portalMode === 'missing') {
        res.end('<html><body><button data-portal="chat">对话</button><section data-portal-panel="chat"><p>欢迎使用智能客服对话系统</p></section></body></html>')
      } else if (portalMode === 'leaking') {
        res.end(`<html><body>
          <nav>
            <button role="tab" data-portal="chat">客户端对话</button>
            <button role="tab" data-portal="workbench">坐席工作台</button>
            <button role="tab" data-portal="admin">运营后台</button>
          </nav>
          <section data-portal-panel="chat"><input placeholder="输入问题" /><button>发送</button></section>
          <section data-portal-panel="workbench"><article>待接工单队列 #101 · 5 字段交接包</article></section>
          <section data-portal-panel="admin"><article>知识库索引 4 篇 · 红线评测 100% 拦截</article></section>
        </body></html>`)
      } else {
        res.end(`<html><head><style>[data-portal-panel]{display:none;}[data-portal-panel].active{display:block;}</style></head><body>
          <nav>
            <button role="tab" data-portal="chat">客户端对话</button>
            <button role="tab" data-portal="workbench">坐席工作台</button>
            <button role="tab" data-portal="admin">运营后台</button>
          </nav>
          <section class="active" data-portal-panel="chat"><input placeholder="输入问题" /><button>发送</button></section>
          <section data-portal-panel="workbench"><article>待接工单队列 #101 · 5 字段交接包</article></section>
          <section data-portal-panel="admin"><article>知识库索引 4 篇 · 红线评测 100% 拦截</article></section>
          <script>
            document.querySelectorAll('[data-portal]').forEach(btn => {
              btn.addEventListener('click', () => {
                const pid = btn.getAttribute('data-portal');
                document.querySelectorAll('[data-portal-panel]').forEach(p => p.classList.toggle('active', p.getAttribute('data-portal-panel') === pid));
              });
            });
          </script>
        </body></html>`)
      }
    })
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()))
    const addr = srv.address() as { port: number }
    try {
      const smokeMissing = await runBrowserRuntimeSmoke(`http://127.0.0.1:${addr.port}`, {
        requiredPortalIds: ['chat', 'workbench', 'admin'],
      })
      assert.equal(smokeMissing.ok, false, 'Missing workbench & admin portals MUST fail browser smoke gate')
      assert.ok((smokeMissing.missingPortals ?? []).includes('workbench'))

      portalMode = 'leaking'
      const smokeLeak = await runBrowserRuntimeSmoke(`http://127.0.0.1:${addr.port}`, {
        requiredPortalIds: ['chat', 'workbench', 'admin'],
      })
      assert.equal(smokeLeak.ok, false, 'CSS bleed-through showing multiple portals simultaneously MUST fail smoke gate')
      assert.ok((smokeLeak.missingPortals ?? []).some(x => x.includes('多端视图未隔离')))

      portalMode = 'isolated'
      const smokeFull = await runBrowserRuntimeSmoke(`http://127.0.0.1:${addr.port}`, {
        requiredPortalIds: ['chat', 'workbench', 'admin'],
      })
      assert.equal(smokeFull.ok, true, `All 3 portals present, non-empty & CSS-isolated should pass: ${smokeFull.error || ''}`)
    } finally {
      await new Promise<void>(r => srv.close(() => r()))
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
