import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { loadSkillByName } from '../src/skills-loader.ts'
import {
  decryptInfraSecret,
  deriveInfraRequirementsFromArch,
  encryptInfraSecret,
  formatInfraContractPrompt,
  maskInfraSecret,
  runInfraContractGate,
} from '../src/infra-contract.ts'
import type { InfraBindingContract } from '../src/infra-contract.ts'

test('v0.41 unit: P17 skill, AES-256-GCM secret vault, URL masking, and NODE_ENV=production Fail-Fast gate', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'harness-v41-unit-'))
  try {
    // 1. Builtin P17 skill discovery
    const skill = loadSkillByName('dual-mode-infra-adapter')
    assert.ok(skill, 'builtin skill dual-mode-infra-adapter must be discoverable')
    assert.match(skill!.content, /NODE_ENV === "production"/)
    assert.match(skill!.content, /\.env\.example/)

    // 2. AES-256-GCM vault encryption & masking
    const vaultDir = join(tmp, 'vault')
    const rawSecret = 'postgresql://cs_app:UltraSecret987!@127.0.0.1:5432/cs_prod'
    const cipher = encryptInfraSecret(vaultDir, rawSecret)
    assert.ok(cipher.startsWith('v1:'), 'encrypted format starts with v1:')
    assert.equal(cipher.includes('UltraSecret987!'), false, 'ciphertext must never contain plaintext password')
    assert.equal(decryptInfraSecret(vaultDir, cipher), rawSecret)

    const maskedUrl = maskInfraSecret(rawSecret)
    assert.equal(maskedUrl, 'postgresql://cs_app:***@127.0.0.1:5432/cs_prod')
    assert.equal(maskInfraSecret('sk-abcdefgh12345678'), 'sk-a***...5678')

    // 3. Arch-to-Infra extractor
    const specs = deriveInfraRequirementsFromArch({
      archAnswers: {
        data_storage: 'postgres_pgvector',
        realtime_channel: 'sse_post_redis',
        rag_retrieval: 'pgvector_hybrid',
      },
      hasAiCapability: true,
    })
    const keys = specs.map(s => s.envKey)
    assert.ok(keys.includes('DATABASE_URL'))
    assert.ok(keys.includes('REDIS_URL'))
    assert.ok(keys.includes('PRIMARY_LLM_URL'))
    assert.ok(keys.includes('PRIMARY_LLM_API_KEY'))

    const bindings: InfraBindingContract[] = [{
      envKey: 'DATABASE_URL',
      category: 'database',
      label: '主数据库连接串',
      targetEngine: 'PostgreSQL 16 + pgvector',
      requiredInProd: true,
      provisionMode: 'adapter_fallback',
      hasSecret: true,
      maskedPreview: maskedUrl,
      probeStatus: 'fallback_active',
      probeDetail: '本地降级中',
      probedAt: null,
    }]
    const promptTxt = formatInfraContractPrompt(bindings)
    assert.match(promptTxt, /DATABASE_URL/)
    assert.equal(promptTxt.includes('UltraSecret987!'), false, 'prompt must never expose plaintext secret')

    // 4. InfraContractGate catches hardcoded single-node app without deliverables & silent production 200 OK
    const ws = join(tmp, 'work')
    mkdirSync(join(ws, 'src'), { recursive: true })
    writeFileSync(join(ws, 'src', 'server.mjs'), `
      import { createServer } from 'node:http';
      const port = Number(process.env.PORT || 3000);
      createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }).listen(port, '127.0.0.1');
    `)

    const badReport = await runInfraContractGate(ws, bindings, {
      previewCommand: `${process.execPath} src/server.mjs`,
      forbiddenSecrets: [rawSecret],
    })
    assert.equal(badReport.ok, false)
    assert.equal(badReport.hasEnvExample, false)
    assert.equal(badReport.hasDockerCompose, false)
    assert.equal(badReport.hasSqlMigrations, false)
    assert.ok(badReport.unreferencedEnvKeysInCode.includes('DATABASE_URL'))

    // Add deliverables + DATABASE_URL reference, BUT omit NODE_ENV=production fail-fast -> gate must STILL block silent prod fallback!
    mkdirSync(join(ws, 'db', 'migrations'), { recursive: true })
    writeFileSync(join(ws, '.env.example'), 'DATABASE_URL=postgresql://user:change_me@127.0.0.1:5432/app\n')
    writeFileSync(join(ws, 'docker-compose.yml'), 'services:\n  postgres:\n    image: pgvector/pgvector:pg16\n')
    writeFileSync(join(ws, 'db', 'migrations', '001_init.sql'), 'CREATE EXTENSION IF NOT EXISTS vector;\nCREATE TABLE items (id TEXT PRIMARY KEY);\n')
    writeFileSync(join(ws, 'src', 'server.mjs'), `
      import { createServer } from 'node:http';
      const dbUrl = process.env.DATABASE_URL || '';
      // BUG: no NODE_ENV === 'production' fail-fast check!
      const port = Number(process.env.PORT || 3000);
      createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, mode: dbUrl ? 'real_db' : 'sqlite_fallback' }));
      }).listen(port, '127.0.0.1');
    `)
    const silentProdReport = await runInfraContractGate(ws, bindings, {
      previewCommand: `${process.execPath} src/server.mjs`,
    })
    assert.equal(silentProdReport.ok, false, 'gate MUST reject server that silently boots 200 OK in NODE_ENV=production without DATABASE_URL')
    assert.equal(silentProdReport.prodFailFastVerified, false)
    assert.ok(silentProdReport.violations.some(v => v.includes('NODE_ENV=production')))

    // Fix NODE_ENV=production Fail-Fast -> gate passes 100%!
    writeFileSync(join(ws, 'src', 'server.mjs'), `
      import { createServer } from 'node:http';
      const dbUrl = process.env.DATABASE_URL || '';
      if (process.env.NODE_ENV === 'production' && !dbUrl) {
        console.error('FATAL: Missing required DATABASE_URL in production');
        process.exit(1);
      }
      const port = Number(process.env.PORT || 3000);
      createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, mode: dbUrl ? 'real_db' : 'sqlite_fallback' }));
      }).listen(port, '127.0.0.1');
    `)
    const goodReport = await runInfraContractGate(ws, bindings, {
      previewCommand: `${process.execPath} src/server.mjs`,
      forbiddenSecrets: [rawSecret],
    })
    assert.equal(goodReport.ok, true, `expected pass, got violations: ${goodReport.violations.join('; ')}`)
    assert.equal(goodReport.prodFailFastVerified, true)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('v0.41 E2E: missing DB credentials auto-fallback + InfraContractGate auto-repair + Hot-Bind TCP probe & mocked_pass promotion', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v41-e2e-'))
  const dataDir = join(base, 'data')
  const repoDir = join(base, 'dualmode-app')

  let buildAttempt = 0
  let promptSawInfraContract = false

  // Fake TCP listener standing in for a real Postgres port when owner hot-binds DATABASE_URL
  const tcpDb = createTcpServer(socket => {
    socket.on('error', () => {})
  })
  await new Promise<void>(r => tcpDb.listen(0, '127.0.0.1', () => r()))
  const pgPort = (tcpDb.address() as { port: number }).port

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      messages: { role: string; content: string | null }[]
    }
    const sys = String(body.messages.find(m => m.role === 'system')?.content ?? '')
    const user = String(body.messages.find(m => m.role === 'user')?.content ?? '')
    const toolMsgs = body.messages.filter(m => m.role === 'tool').map(m => String(m.content ?? ''))

    // Peer reviews
    if (sys.includes('同行评审') || user.includes('同行评审')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: JSON.stringify({ verdict: 'approved', summary: '通过', findings: [] }) } }],
      }))
      return
    }

    // Cold-start Independent QA: marks F-01 as mocked_pass while running on local_sqlite_fallback
    if (sys.includes('独立验收测试评审官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 30 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: 'PASS',
              features: [
                { id: 'F-01', status: 'mocked_pass', evidence: '未配置 DATABASE_URL，当前通过 StorageAdapter 本地 SQLite 降级闭环（待绑定真实 PostgreSQL 转正）' },
              ],
              defects: [],
            }),
          },
        }],
      }))
      return
    }

    // Build task: Attempt 1 forgets .env.example & prod fail-fast -> InfraContractGate catches it -> Attempt 2 delivers full Dual-Mode Adapter + 4 deliverables!
    if (user.includes('S1 双模存储服务')) {
      if (user.includes('基础设施与环境变量双模契约（P17')) promptSawInfraContract = true
      if (!toolMsgs.length) {
        buildAttempt++
        if (buildAttempt === 1) {
          // Attempt 1: naive hardcoded server ignoring DATABASE_URL and missing .env.example
          const badServer = [
            "import { createServer } from 'node:http';",
            "const port = Number(process.env.PORT || 3000);",
            "createServer((req, res) => {",
            "  res.writeHead(200, { 'Content-Type': 'application/json' });",
            "  res.end(JSON.stringify({ ok: true, integrations: [] }));",
            "}).listen(port, '127.0.0.1');",
          ].join('\n')
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({
            model: 'mock-dev',
            usage: { total_tokens: 40 },
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  { id: 'w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/server.mjs', content: badServer }) } },
                ],
              },
            }],
          }))
          return
        }

        // Attempt 2 (Auto-repair after InfraContractGate violation): writes full Dual-Mode Adapter + .env.example + docker-compose.yml + migrations + NODE_ENV=production Fail-Fast!
        const dualModeServer = [
          "import { createServer } from 'node:http';",
          "const dbUrl = (process.env.DATABASE_URL || '').trim();",
          "if (process.env.NODE_ENV === 'production' && !dbUrl) {",
          "  console.error('Missing required env in production: DATABASE_URL');",
          "  process.exit(1);",
          "}",
          "const isRealDb = Boolean(dbUrl);",
          "const port = Number(process.env.PORT || 3000);",
          "createServer((req, res) => {",
          "  if (req.url === '/api/health') {",
          "    res.writeHead(200, { 'Content-Type': 'application/json' });",
          "    res.end(JSON.stringify({",
          "      ok: true,",
          "      executionMode: isRealDb ? 'real_api' : 'local_sqlite_fallback',",
          "      integrations: [{",
          "        id: 'primary_db',",
          "        label: '主数据库存储',",
          "        envKey: 'DATABASE_URL',",
          "        mode: isRealDb ? 'real_api' : 'local_sqlite_fallback',",
          "        scope: isRealDb ? 'real' : 'external_sandbox',",
          "        isMock: !isRealDb,",
          "      }]",
          "    }));",
          "    return;",
          "  }",
          "  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });",
          "  res.end('<!doctype html><html><body><main><h1>双模存储客服台</h1><button type=\"button\">发送咨询</button></main></body></html>');",
          "}).listen(port, '127.0.0.1');",
        ].join('\n')

        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 60 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'fix_srv', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/server.mjs', content: dualModeServer }) } },
                { id: 'fix_env', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: '.env.example', content: 'DATABASE_URL=postgresql://app:change_me@127.0.0.1:5432/app_db\nREDIS_URL=redis://127.0.0.1:6379/0\nPRIMARY_LLM_URL=https://api.openai.com/v1/chat/completions\nPRIMARY_LLM_API_KEY=sk-your-key\n' }) } },
                { id: 'fix_dc', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'docker-compose.yml', content: 'services:\n  postgres:\n    image: pgvector/pgvector:pg16\n' }) } },
                { id: 'fix_sql', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'db/migrations/001_init.sql', content: 'CREATE EXTENSION IF NOT EXISTS vector;\nCREATE TABLE sessions (id TEXT PRIMARY KEY);\n' }) } },
              ],
            },
          }],
        }))
        return
      }

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 15 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'sub', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: '双模驱动与四件套已交付' }) } }],
          },
        }],
      }))
      return
    }

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-dev',
      usage: { total_tokens: 10 },
      choices: [{ message: { role: 'assistant', content: 'ok' } }],
    }))
  })
  await new Promise<void>(r => mockAI.listen(0, '127.0.0.1', () => r()))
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
        body: JSON.stringify({ action, commandId: `v41-${++seq}`, args, ...(projectId ? { projectId } : {}) }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'v41-mock', name: 'V41 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-dev',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const dev = await act('companyEmployee', { id: 'dev41', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa41', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    const issued = await act('companyIssue', {
      projectId: 'v41-proj', name: '双模基础设施契约测试', goal: '构建支持 Postgres+pgvector 双模降级与热绑定的客服系统',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false,
      employees: [
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })

    // Confirm Architecture Clarification choosing PostgreSQL + pgvector & Redis WITHOUT providing credentials
    const ac = app.store.dispatch('v41-proj', 'startArchClarification', 'ac-v41', {}) as { id: string }
    app.store.finishArchClarificationGeneration(ac.id, {
      ok: true,
      questions: [
        { key: 'data_storage', title: '主存储选型', options: [{ value: 'postgres_pgvector', label: 'PostgreSQL + pgvector', recommended: true }] },
        { key: 'realtime_channel', title: '实时通道', options: [{ value: 'sse_post_redis', label: 'SSE + Redis', recommended: true }] },
      ],
      masterFlow: { slaTargetMs: 500, nodes: [], edges: [] },
    })
    await act('submitArchClarification', {
      id: ac.id,
      answers: { data_storage: 'postgres_pgvector', realtime_channel: 'sse_post_redis' },
    }, 'v41-proj')

    // Verify project_infra_bindings auto-populated in adapter_fallback mode
    const bdAfterArch = await get('/api/board?project=v41-proj')
    assert.ok(Array.isArray(bdAfterArch.infraBindings))
    const dbBind = bdAfterArch.infraBindings.find((b: { envKey: string }) => b.envKey === 'DATABASE_URL')
    assert.ok(dbBind, 'DATABASE_URL binding auto-extracted from confirmed Postgres+pgvector choice')
    assert.equal(dbBind.provisionMode, 'adapter_fallback')
    assert.equal(dbBind.requiredInProd, true)

    await act('setGateMode', { issueId: issued.issueId, gateMode: 'fast' }, 'v41-proj')
    await act('setPreviewCommand', { command: `${process.execPath} src/server.mjs` }, 'v41-proj')

    const prop = await act('spec', {
      issueId: issued.issueId,
      description: '双模存储交付方案',
      rules: [{
        repoId: 'app',
        paths: ['src', 'db', '.env.example', 'docker-compose.yml'],
        anchors: [],
        checks: [{ id: 'verify', version: 1 }],
      }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '主数据库持久化与向量检索', acceptance: '支持 DATABASE_URL 真库与本地降级双模切换' },
      ],
      milestones: [
        { id: 'S1', title: 'S1 双模存储服务', stageKind: 'build', goal: '实现 S1 双模存储服务', featureIds: ['F-01'] },
      ],
    }, 'v41-proj')
    const propRow = (await get('/api/board?project=v41-proj')).proposals[0]
    await act('approveAndDispatch', { id: prop.id, digest: propRow.digest }, 'v41-proj')

    // Wait for Attempt 1 (InfraContractGate fail) -> Attempt 2 (auto-repair pass -> accepted)
    const deadline = Date.now() + 25000
    let readyBoard: Record<string, unknown> | null = null
    let lastBoard: Record<string, unknown> | null = null
    while (Date.now() < deadline) {
      const b = await get('/api/board?project=v41-proj')
      lastBoard = b
      const hasAccepted = (b.runs ?? []).some((r: { status: string }) => r.status === 'accepted' || r.status === 'ready')
      if (hasAccepted) {
        readyBoard = b
        break
      }
      await new Promise(r => setTimeout(r, 200))
    }
    assert.ok(readyBoard, `pipeline must produce accepted/ready run after InfraContractGate auto-repair, got runs: ${JSON.stringify((lastBoard as { runs?: unknown })?.runs)}`)
    assert.equal(promptSawInfraContract, true, 'coding agent prompt received non-secret P17 infra contract')
    assert.equal(buildAttempt, 2, 'Attempt 1 blocked by InfraContractGate -> Attempt 2 auto-repaired and passed')

    // Start preview in fallback mode -> mockLedger reports 1 degraded integration, syncRelease blocks silent release
    const prevFallback = await act('startPreview', {}, 'v41-proj')
    assert.equal(prevFallback.running, true)
    assert.equal(prevFallback.mockLedger?.mockOrDegradedCount, 1)

    await assert.rejects(
      () => act('syncRelease', {}, 'v41-proj'),
      /防带桩静默上线拦截/,
      'syncRelease must block silent release before real DATABASE_URL is hot-bound',
    )

    // Owner now provides real DATABASE_URL via Hot-Bind & Re-Verify!
    const realDbUrl = `postgresql://cs_admin:SuperVaultSecret777!@127.0.0.1:${pgPort}/cs_production`
    const hotRes = await act('hotBindAndReverifyInfra', {
      items: [
        {
          envKey: 'DATABASE_URL',
          category: 'database',
          label: '主关系库与向量存储连接串',
          targetEngine: 'PostgreSQL 16 + pgvector',
          requiredInProd: true,
          provisionMode: 'real_url',
          secretValue: realDbUrl,
        },
      ],
    }, 'v41-proj')

    // Verify TCP probe reachable, preview hot-restarted into real_api mode, and F-01 promoted from mocked_pass -> passing!
    const probedDb = hotRes.bindings.find((b: { envKey: string }) => b.envKey === 'DATABASE_URL')
    assert.equal(probedDb.probeStatus, 'reachable', `expected reachable TCP probe, got: ${JSON.stringify(probedDb)}`)
    assert.equal(probedDb.maskedPreview, `postgresql://cs_admin:***@127.0.0.1:${pgPort}/cs_production`)
    assert.equal(hotRes.preview?.running, true)
    assert.equal(hotRes.preview?.mockLedger?.mockOrDegradedCount, 0, 'hot-restarted preview switched /api/health to real_api')
    assert.deepEqual(hotRes.promotedFeatures, ['F-01'], 'mocked_pass feature F-01 auto-promoted to passing!')

    // Verify zero plaintext secret leakage anywhere in /api/board JSON
    const finalBoardRaw = JSON.stringify(await get('/api/board?project=v41-proj'))
    assert.equal(finalBoardRaw.includes('SuperVaultSecret777!'), false, 'board JSON must NEVER leak plaintext secret')

    // Now syncRelease succeeds cleanly without needing acknowledgeMockDebt waiver!
    const synced = await act('syncRelease', {}, 'v41-proj')
    assert.equal(synced.synced?.length, 1)
  } finally {
    await app.close()
    await new Promise<void>(r => mockAI.close(() => r()))
    await new Promise<void>(r => tcpDb.close(() => r()))
    rmSync(base, { recursive: true, force: true })
  }
})
