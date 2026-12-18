import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { ARCH_DECISION_CATALOG, formatArchitectureChoicesPrompt } from '../src/specialists.ts'

test('v0.30 architecture clarification choices persist, sync deployMode/scaleTier, and format strict prompt constraints', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v30-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'workspace.sqlite'))
  try {
    store.companyCommand('companyEmployee', 'emp-p', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    const ov = store.companyOverview()
    store.issueProject('iss-v30', {
      projectId: 'proj-v30',
      name: '智能客服系统',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '构建智能客服系统',
      autoInitRepo: true,
      autoPipeline: false,
    })

    const saved = store.dispatch('proj-v30', 'saveArchitectureChoices', 'cmd-v30-1', {
      choices: {
        backend_lang: 'go_gin',
        deploy_mode: 'self_hosted',
        data_vector: 'pg_qdrant',
        realtime_proto: 'ws_unified',
        llm_strategy: 'private_vllm',
        p13_safety: 'full_p13_l2',
      },
      regenerate: false,
    }) as { profile: { deployMode: string; archChoices: Record<string, string> } }

    assert.equal(saved.profile.deployMode, 'self_hosted')
    assert.equal(saved.profile.archChoices.backend_lang, 'go_gin')
    assert.equal(saved.profile.archChoices.data_vector, 'pg_qdrant')

    const bd = store.board('proj-v30')
    assert.equal(bd.archDecisionCatalog.length, ARCH_DECISION_CATALOG.length)
    assert.equal(bd.architectureProfile.archChoices?.llm_strategy, 'private_vllm')

    const prompt = formatArchitectureChoicesPrompt(bd.architectureProfile.archChoices)
    assert.ok(prompt.includes('Go 1.23 + Gin'))
    assert.ok(prompt.includes('私有化内网部署'))
    assert.ok(prompt.includes('Qdrant'))
    assert.ok(prompt.includes('vLLM'))
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
