import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { classifyModel, recommendBindingsForRoles } from '../src/model-tiers.ts'
import { extractJsonObject } from '../src/analysis-loop.ts'

test('v0.14 migration 016 provisions UI Designer role (design), tier routing, and ui_design skill', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v14-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    const company = store.companyOverview()
    assert.equal(company.roles.length, 6)
    const designRole = company.roles.find(r => r.id === 'design')
    assert.ok(designRole, 'preset role "design" should exist after migration 016')
    assert.equal(designRole.title, 'UI 设计师')
    const skills = JSON.parse(String(designRole.skills)) as string[]
    assert.ok(skills.includes('ui_design'), 'UI Designer role must include ui_design skill')
    assert.ok(skills.includes('review'), 'UI Designer role must include review skill')

    const catalog = [
      classifyModel('deepseek-reasoner'),
      classifyModel('deepseek-chat'),
      classifyModel('glm-4-flash'),
    ]
    const recs = recommendBindingsForRoles(catalog, 'deepseek-chat', ['product', 'design', 'engineering', 'qa', 'pm', 'ops'])
    const designRec = recs.find(r => r.roleId === 'design')
    assert.equal(designRec?.tier, 'L3', 'UI Designer should be routed to L3 tier')
    assert.ok(catalog[0].recommendedRoles.includes('design'), 'L3 model recommendedRoles should include design')
    // Verify extractJsonObject handles Chinese preamble + fenced JSON + trailing commas safely
    const parsed = extractJsonObject('基于联网调研交付如下：\n\n```json\n{"description":"ok","note":"keep, } inside string","items":[1,2,],}\n```\n')
    assert.equal(parsed.description, 'ok')
    assert.equal(parsed.note, 'keep, } inside string')
    assert.deepEqual(parsed.items, [1, 2])
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.14 UI Designer employee can be hired, assigned, queried for ui_design, and resolved as peer reviewer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v14-peer-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'cmd-conn', {
      id: 'conn-v14',
      name: 'TestConn',
      protocol: 'openai',
      baseUrl: 'https://api.example.invalid/v1',
      credentialEnv: 'TEST_KEY',
      defaultModel: 'deepseek-reasoner',
      applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'cmd-emp', {
      id: 'emp-suhe',
      name: '苏禾',
      roleId: 'design',
      concurrency: 1,
      expected: 0,
    })

    const company = store.companyOverview()
    const designRole = company.roles.find(r => r.id === 'design')!
    const emp = company.employees.find(e => e.id === 'emp-suhe')!
    assert.equal(emp.name, '苏禾')

    const root = mkdtempSync(join(dir, 'proj-'))
    const projId = 'proj-v14-ui'
    const issued = store.issueProject('cmd-issue', {
      projectId: projId,
      name: 'v14 UI 测试项目',
      rootDirectory: root,
      goal: '需要完成列表页与选座页流程设计',
      employees: [{ id: 'emp-suhe', revision: emp.revision, roleVersion: designRole.version }],
    }) as { issueId: string }

    // Peer reviewer lookup for 'design' resolves 苏禾 with native connection
    const reviewer = store.findPeerReviewerConnection(projId, ['design'])
    assert.ok(reviewer, 'findPeerReviewerConnection should find assigned UI Designer')
    assert.equal(reviewer.roleId, 'design')
    assert.equal(reviewer.memberName, '苏禾')

    // Can invoke ui_design analysis even before a proposal exists
    const asked = store.dispatch(projId, 'ask', 'cmd-ask', { kind: 'ui_design', memberId: reviewer.memberId, issueId: issued.issueId }) as { id: string }
    assert.ok(asked.id, 'ui_design analysis run should be queued cleanly')

    // Verify modular UI scripts have zero inline style attributes and contain SVG visual diagram renderers + shared Markdown swatches
    const appJs = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
    const diagramsJs = readFileSync(new URL('../src/ui/diagrams.js', import.meta.url), 'utf8')
    const markdownJs = readFileSync(new URL('../src/ui/markdown.js', import.meta.url), 'utf8')
    const buildViewJs = readFileSync(new URL('../src/ui/build-view.js', import.meta.url), 'utf8')
    assert.equal(appJs.includes('style="'), false, 'src/ui/app.js must contain zero inline styles for strict CSP')
    assert.equal(diagramsJs.includes('style="'), false, 'src/ui/diagrams.js must contain zero inline styles for strict CSP')
    assert.equal(markdownJs.includes('style="'), false, 'src/ui/markdown.js must contain zero inline styles for strict CSP')
    assert.equal(buildViewJs.includes('style="'), false, 'src/ui/build-view.js must contain zero inline styles for strict CSP')
    assert.ok(diagramsJs.includes('function renderPageFlowSvg('), 'renderPageFlowSvg should exist in diagrams.js')
    assert.ok(diagramsJs.includes('function renderBusinessFlowSvg('), 'renderBusinessFlowSvg should exist in diagrams.js')
    assert.ok(markdownJs.includes('class="color-swatch"'), 'inline SVG color swatch should exist in shared markdown.js')
    // Verify extractJsonObject handles Chinese preamble + fenced JSON + trailing commas safely
    const parsed = extractJsonObject('基于联网调研交付如下：\n\n```json\n{"description":"ok","note":"keep, } inside string","items":[1,2,],}\n```\n')
    assert.equal(parsed.description, 'ok')
    assert.equal(parsed.note, 'keep, } inside string')
    assert.deepEqual(parsed.items, [1, 2])
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
