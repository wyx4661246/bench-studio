import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { safeWebSearch } from '../src/os-tools.ts'

test('v0.12 safeWebSearch returns structured results and validates non-empty query', async () => {
  await assert.rejects(() => safeWebSearch('   '), /搜索关键词不能为空/)

  const searchSrv = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string; maxResults: number }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      provider: 'mock-search',
      results: [
        { title: `大麦网竞品功能调研：${body.query}`, url: 'https://example.com/damai-benchmark', snippet: '支持分区选座、15分钟锁座与回流票候补。' },
      ],
    }))
  })
  await new Promise<void>(done => searchSrv.listen(0, '127.0.0.1', () => done()))
  const prev = process.env.HARNESS_WEB_SEARCH_ENDPOINT
  process.env.HARNESS_WEB_SEARCH_ENDPOINT = `http://127.0.0.1:${(searchSrv.address() as { port: number }).port}/search`
  try {
    const out = await safeWebSearch('大麦网 猫眼演出 选座', 4)
    assert.equal(out.provider, 'mock-search')
    assert.equal(out.results.length, 1)
    assert.equal(out.results[0].url, 'https://example.com/damai-benchmark')
  } finally {
    if (prev === undefined) delete process.env.HARNESS_WEB_SEARCH_ENDPOINT
    else process.env.HARNESS_WEB_SEARCH_ENDPOINT = prev
    searchSrv.close()
  }
})

test('v0.12 plan analysis invokes built-in web_search + mounted stdio MCP server and cites researchSources in PRD', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v12-search-mcp-'))
  const dataDir = join(base, 'data')
  const repoDir = join(base, 'repo')

  // Minimal stdio JSON-RPC 2.0 MCP Search Server script
  const mcpScript = join(base, 'mock-search-mcp.mjs')
  writeFileSync(mcpScript, `
import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin });
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock-search-mcp', version: '1.0.0' } } }) + '\\n');
    return;
  }
  if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'competitor_lookup', description: '查询竞品核心能力矩阵', inputSchema: { type: 'object', properties: { domain: { type: 'string' } }, required: ['domain'] } }] } }) + '\\n');
    return;
  }
  if (msg.method === 'tools/call') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify({ competitors: ['大麦网', '猫眼演出'], source: 'https://mcp.example.com/ticketing-report' }) }] } }) + '\\n');
  }
});
`, 'utf8')

  const searchSrv = createServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      provider: 'mock-tavily',
      results: [{ title: '演出票务竞品分析 2026', url: 'https://search.example.com/damai-vs-maoyan', snippet: '大麦网支持候补排队，猫眼演出支持选座缩略图。' }],
    }))
  })
  await new Promise<void>(done => searchSrv.listen(0, '127.0.0.1', () => done()))
  const prevEndpoint = process.env.HARNESS_WEB_SEARCH_ENDPOINT
  process.env.HARNESS_WEB_SEARCH_ENDPOINT = `http://127.0.0.1:${(searchSrv.address() as { port: number }).port}/search`

  let sawWebSearchTool = false
  let sawMcpTool = false
  let sawBothToolOutputs = false

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      tools?: { function?: { name?: string } }[]
      messages: { role: string; content: string | null }[]
    }
    const toolNames = (body.tools ?? []).map(t => t.function?.name ?? '')
    const user = String(body.messages.find(m => m.role === 'user')?.content ?? '')
    const toolOutputs = body.messages.filter(m => m.role === 'tool').map(m => String(m.content ?? ''))

    // Proposal QA Peer Review
    if (user.includes('跨角色方案同行评审官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ model: 'mock-qa', choices: [{ message: { role: 'assistant', content: JSON.stringify({ verdict: 'approved', summary: '竞品调研有真实来源引用，结构完备。', findings: [] }) } }] }))
      return
    }

    // Planner calls web_search + mounted MCP tool on Step 1, then emits full JSON plan with researchSources on Step 2!
    if (user.includes('delivery-analysis/1')) {
      if (toolNames.includes('web_search')) sawWebSearchTool = true
      const mcpToolName = toolNames.find(n => n.startsWith('mcp__') && n.endsWith('competitor_lookup'))
      if (mcpToolName) sawMcpTool = true
      if (!toolOutputs.length && mcpToolName) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-pm',
          usage: { total_tokens: 40 },
          choices: [{
            message: {
              role: 'assistant', content: null,
              tool_calls: [
                { id: 'c_ws', type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ query: '大麦网 猫眼演出 选座对比' }) } },
                { id: 'c_mcp', type: 'function', function: { name: mcpToolName, arguments: JSON.stringify({ domain: 'ticketing' }) } },
              ],
            },
          }],
        }))
        return
      }
      const joined = toolOutputs.join('\n')
      if (joined.includes('search.example.com/damai-vs-maoyan') && joined.includes('mcp.example.com/ticketing-report')) {
        sawBothToolOutputs = true
      }
      const planJson = {
        description: '基于联网搜索与 MCP 竞品调研产出的演出票务方案。',
        rules: [{ repoId: 'app', paths: ['src', 'docs'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
        scenarios: [],
        competitorBenchmark: [
          { id: 'COMP-01', capability: '分区选座图', competitors: { '大麦网': '支持', '猫眼演出': '支持' }, ourApproach: '矩形分区座位图', recommendation: 'must', rationale: '标配', checked: true },
        ],
        researchSources: [
          { title: '演出票务竞品分析 2026', url: 'https://search.example.com/damai-vs-maoyan', note: '通过内置 web_search 获取' },
          { title: 'MCP 行业竞品报告', url: 'https://mcp.example.com/ticketing-report', note: '通过外部搜索 MCP 获取' },
        ],
        features: [{ id: 'F-01', module: '核心选座', priority: 'P0', title: '选座锁座', acceptance: '当买家锁座时系统必须原子更新。' }],
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ model: 'mock-pm', usage: { total_tokens: 60 }, choices: [{ message: { role: 'assistant', content: JSON.stringify(planJson) } }] }))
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
        body: JSON.stringify({ action, commandId: `v12-${++seq}`, args, ...(projectId ? { projectId } : {}) }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'v12-mock', name: 'V12 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-pm',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    await act('companyMCPServer', {
      id: 'search-mcp', name: 'Mock Search MCP', command: process.execPath,
      args: [mcpScript], envKeys: [], enabled: true, probeTools: true,
    })
    const prod = await act('companyEmployee', { id: 'p1', name: '小顾', roleId: 'product', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'q1', name: '林清', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    await act('companyIssue', {
      projectId: 'v12-damai', name: '大麦联网调研测试', goal: '做一个大麦网票务系统',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: true, gateMode: 'standard',
      employees: [
        { id: prod.id, revision: 1, roleVersion: rv('product') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })

    const deadline = Date.now() + 12000
    let doneBoard: Record<string, unknown> | null = null
    while (Date.now() < deadline) {
      const b = await get('/api/board?project=v12-damai')
      if (((b.proposals as { status: string }[]) ?? []).some(p => p.status === 'pending')) {
        doneBoard = b
        break
      }
      await new Promise(r => setTimeout(r, 200))
    }
    assert.ok(doneBoard, 'Proposal v1 should land')
    assert.equal(sawWebSearchTool, true, 'Planner must receive built-in web_search tool')
    assert.equal(sawMcpTool, true, 'Planner must receive mounted stdio MCP server tools during #analyze')
    assert.equal(sawBothToolOutputs, true, 'Planner must receive real outputs from both web_search and MCP tool')

    const prdArt = (doneBoard.artifacts as { stage_id: string; content: string }[]).find(a => a.stage_id === '01-prd')
    assert.ok(prdArt && prdArt.content.includes('联网调研参考来源'))
    assert.ok(prdArt.content.includes('https://search.example.com/damai-vs-maoyan'))
    assert.ok(prdArt.content.includes('https://mcp.example.com/ticketing-report'))
  } finally {
    if (prevEndpoint === undefined) delete process.env.HARNESS_WEB_SEARCH_ENDPOINT
    else process.env.HARNESS_WEB_SEARCH_ENDPOINT = prevEndpoint
    await app.close()
    mockAI.close()
    searchSrv.close()
    rmSync(base, { recursive: true, force: true })
  }
})
