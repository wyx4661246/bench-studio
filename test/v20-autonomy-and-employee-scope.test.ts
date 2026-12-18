import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.20 per-employee private knowledge isolation, MCP server scoping, and autonomy policy CRUD', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v20-scope-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    try {
      store.companyCommand('companyEmployee', 'emp-s', { id: 'emp-sora', name: 'Sora', roleId: 'design', concurrency: 1, expected: 0 })
      store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })

      // Register two MCP servers
      store.companyCommand('companyMCPServer', 'mcp-1', {
        id: 'mcp-tavily', name: 'Tavily Search', command: '/usr/bin/env', args: ['true'], envKeys: [], enabled: true,
      })
      store.companyCommand('companyMCPServer', 'mcp-2', {
        id: 'mcp-context7', name: 'Context7 Docs', command: '/usr/bin/env', args: ['true'], envKeys: [], enabled: true,
      })

      // Default wildcard policy sees both enabled MCP servers
      assert.equal(store.resolveMCPServersForEmployee('emp-sora').length, 2)

      // Scope Sora to Tavily only & upgrade to principal; set Ethan to Context7 only + offline + intern
      store.companyCommand('companyEmployeeAutonomy', 'auto-sora', {
        employeeId: 'emp-sora',
        autonomyLevel: 'principal',
        webAccess: true,
        allowedMcpIds: ['mcp-tavily'],
      })
      store.companyCommand('companyEmployeeAutonomy', 'auto-ethan', {
        employeeId: 'emp-ethan',
        autonomyLevel: 'intern',
        webAccess: false,
        allowedMcpIds: ['mcp-context7'],
      })

      assert.deepEqual(store.resolveMCPServersForEmployee('emp-sora').map(s => s.id), ['mcp-tavily'])
      assert.deepEqual(store.resolveMCPServersForEmployee('emp-ethan').map(s => s.id), ['mcp-context7'])
      assert.equal(store.getEmployeePolicy('emp-sora').autonomyLevel, 'principal')
      assert.equal(store.getEmployeePolicy('emp-ethan').autonomyLevel, 'intern')
      assert.equal(store.getEmployeePolicy('emp-ethan').webAccess, false)

      // Add private knowledge playbook to Sora ONLY
      const kb = store.companyCommand('companyEmployeeKnowledge', 'kb-sora-1', {
        employeeId: 'emp-sora',
        kind: 'playbook',
        title: '暗色舞台票务选座规范手册',
        content: '舞台底色 #0B0E14，主 CTA #FF1268，所有价格与倒计时采用 tabular-nums 等宽对齐。',
        enabled: true,
      }) as { id: string }
      assert.ok(kb.id)

      // Verify Sora's prompt includes her private playbook + L3 principal autonomy
      const soraPrompt = store.renderEmployeePersonaPrompt('emp-sora')
      assert.ok(soraPrompt.includes('暗色舞台票务选座规范手册'))
      assert.ok(soraPrompt.includes('L3 核心骨干'))

      // Verify Ethan does NOT see Sora's private knowledge, sees L1 intern + offline notice
      const ethanPrompt = store.renderEmployeePersonaPrompt('emp-ethan')
      assert.equal(ethanPrompt.includes('暗色舞台票务选座规范手册'), false)
      assert.ok(ethanPrompt.includes('L1 实习生'))
      assert.ok(ethanPrompt.includes('严格离线模式'))

      // Delete private knowledge
      store.companyCommand('companyDeleteEmployeeKnowledge', 'kb-del-1', { id: kb.id })
      assert.equal(store.listEmployeeKnowledge('emp-sora').length, 0)
    } finally {
      store.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.20 intern autonomy level blocks automatic DM build_prototype execution and emits guardrail notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v20-guard-'))
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const content = '我先帮你拟好了选座原型的设计方案。\n\n```delegate\n{"action":"build_prototype","themeId":"dark-stage","title":"被拦截的实习生原型","brief":"含座位选区与弹层"}\n```'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'chatcmpl-v20-guard',
        model: 'mock-sora',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 90 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V20_MOCK_KEY
  process.env.V20_MOCK_KEY = 'mock-key-v20'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v20', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V20_MOCK_KEY',
      defaultModel: 'mock-sora', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-intern', {
      id: 'emp-intern-sora', name: 'Sora Intern', roleId: 'design', concurrency: 1, expected: 0,
      autonomyLevel: 'intern', webAccess: false,
    })

    store.companyCommand('companyMessage', 'dm-guard-1', {
      employeeId: 'emp-intern-sora',
      body: '帮我直接生成一个选座交互原型',
    })

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.roomMessages('emp-intern-sora')
        if (msgs[0]?.reply_state === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      const msgs = store.roomMessages('emp-intern-sora')
      assert.equal(msgs[0].reply_state, 'done')
      assert.ok(String(msgs[0].reply_body).includes('信任等级拦截（当前：L1 实习生 · 仅建议）'))
      assert.equal(store.listUIPrototypes().length, 0, 'intern should NOT have persisted any prototype automatically')
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V20_MOCK_KEY
    else process.env.V20_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
