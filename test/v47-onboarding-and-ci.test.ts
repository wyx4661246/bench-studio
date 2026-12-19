import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { defaultDataDir, startApp } from '../src/server.ts'
import { fetchModelCatalog, probeModelConnection } from '../src/agent-loop.ts'

function extractToken(html: string): string {
  const m = html.match(/name="harness-session" content="([^"]+)"/)
  assert.ok(m?.[1], 'expected harness-session meta token')
  return m[1]
}

test('v47: health endpoint, encrypted model key vault (zero plaintext leak), onboarding readiness, and live secret resolution', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bench-v47-'))
  let observedAuth = ''
  const stubLlm = createServer((req, res) => {
    observedAuth = String(req.headers.authorization ?? '')
    res.setHeader('Content-Type', 'application/json')
    if (req.url?.endsWith('/models')) {
      res.end(JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }))
      return
    }
    res.end(JSON.stringify({
      id: 'chatcmpl-v47',
      model: 'deepseek-chat',
      choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    }))
  })

  await new Promise<void>(resolve => stubLlm.listen(0, '127.0.0.1', () => resolve()))
  const stubAddr = stubLlm.address()
  assert.ok(stubAddr && typeof stubAddr === 'object')
  const stubBaseUrl = `http://127.0.0.1:${stubAddr.port}/v1`

  const app = await startApp(dataDir, 0)
  try {
    // 1. Lightweight /api/health endpoint
    const healthRes = await fetch(`${app.url}/api/health`)
    assert.equal(healthRes.status, 200)
    const health = await healthRes.json() as { ok: boolean; service: string; version: string }
    assert.equal(health.ok, true)
    assert.equal(health.service, 'bench-studio')

    // 2. Fresh-start studio reports onboarding.needsSetup === true
    const html = await (await fetch(`${app.url}/`)).text()
    const token = extractToken(html)
    const headers = {
      'x-harness-session': token,
      'x-harness-studio': 'default',
      'Content-Type': 'application/json',
      Origin: app.url,
    }
    const freshOverview = await (await fetch(`${app.url}/api/company`, { headers })).json() as {
      onboarding: { needsSetup: boolean; hasReadyConnection: boolean; readyConnectionCount: number }
      connections: unknown[]
    }
    assert.equal(freshOverview.onboarding.needsSetup, true)
    assert.equal(freshOverview.onboarding.hasReadyConnection, false)
    assert.equal(freshOverview.onboarding.readyConnectionCount, 0)

    // 3. Save a model connection with inline browser API Key (no env var required) + live probe & catalog fetch
    const secretKey = 'sk-v47-super-secret-onboarding-key-9988'
    const saveRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'companyModelConnection',
        commandId: 'cmd-v47-save-key',
        args: {
          name: 'Local Stub DeepSeek',
          protocol: 'openai',
          baseUrl: stubBaseUrl,
          credentialEnv: 'BENCH_UNSET_V47_TEST_ENV',
          apiKey: secretKey,
          defaultModel: 'deepseek-chat',
          thinking: true,
          smartBindRoles: true,
          fetchCatalog: true,
          liveTest: true,
        },
      }),
    })
    assert.equal(saveRes.status, 200)
    const saved = await saveRes.json() as { id: string; saved: boolean }
    assert.equal(saved.saved, true)
    assert.equal(observedAuth, `Bearer ${secretKey}`, 'live probe must authenticate using the provided inline API key')

    // 4. Verify onboarding flips to ready & HTTP responses NEVER expose plaintext secret or ciphertext
    const afterRes = await fetch(`${app.url}/api/company`, { headers })
    const afterRaw = await afterRes.text()
    assert.ok(!afterRaw.includes(secretKey), 'HTTP /api/company must never leak plaintext API key')
    assert.ok(!afterRaw.includes('secret_ciphertext'), 'HTTP /api/company must never expose raw ciphertext column')
    const afterOverview = JSON.parse(afterRaw) as {
      onboarding: { needsSetup: boolean; hasReadyConnection: boolean; readyConnectionCount: number }
      connections: { id: string; hasStoredSecret: boolean; secretPreview: string; credentialReady: boolean; catalog: { id: string }[] }[]
    }
    assert.equal(afterOverview.onboarding.needsSetup, false)
    assert.equal(afterOverview.onboarding.hasReadyConnection, true)
    assert.equal(afterOverview.onboarding.readyConnectionCount, 1)
    const conn = afterOverview.connections.find(c => c.id === saved.id)
    assert.ok(conn)
    assert.equal(conn.hasStoredSecret, true)
    assert.equal(conn.credentialReady, true)
    assert.ok(conn.secretPreview.includes('***'))
    assert.ok(conn.catalog.some(m => m.id === 'deepseek-reasoner'))

    // 5. Verify SQLite tables (events & model_connections) contain ZERO plaintext secret
    const dbPath = join(dataDir, 'workspace.sqlite')
    const inspectDb = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const evRows = inspectDb.prepare('SELECT input FROM events').all() as { input: string }[]
      for (const r of evRows) {
        assert.ok(!r.input.includes(secretKey), 'events.input audit log must redact inline API key')
      }
      const mcRow = inspectDb.prepare('SELECT secret_ciphertext, secret_preview FROM model_connections WHERE id=?').get(saved.id) as {
        secret_ciphertext: string
        secret_preview: string
      }
      assert.ok(mcRow.secret_ciphertext.startsWith('v1:'), 'stored key must use AES-256-GCM v1 envelope')
      assert.ok(!mcRow.secret_ciphertext.includes(secretKey))
      assert.ok(!mcRow.secret_preview.includes(secretKey))
    } finally {
      inspectDb.close()
    }

    // 6. Verify subsequent runtime calls resolve encrypted key automatically via connection id without env var
    observedAuth = ''
    const cat = await fetchModelCatalog({
      id: saved.id,
      protocol: 'openai',
      baseUrl: stubBaseUrl,
      credentialEnv: 'BENCH_UNSET_V47_TEST_ENV',
    })
    assert.equal(observedAuth, `Bearer ${secretKey}`)
    assert.ok(cat.some(m => m.id === 'deepseek-chat'))

    observedAuth = ''
    const liveProbe = await probeModelConnection({
      id: saved.id,
      protocol: 'openai',
      baseUrl: stubBaseUrl,
      credentialEnv: 'BENCH_UNSET_V47_TEST_ENV',
      defaultModel: 'deepseek-chat',
    }, true)
    assert.equal(liveProbe.reachable, true)
    assert.equal(observedAuth, `Bearer ${secretKey}`)

    // 7. Clearing stored secret revokes credential readiness
    const clearRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'companyModelConnection',
        commandId: 'cmd-v47-clear-key',
        args: {
          id: saved.id,
          name: 'Local Stub DeepSeek',
          protocol: 'openai',
          baseUrl: stubBaseUrl,
          credentialEnv: 'BENCH_UNSET_V47_TEST_ENV',
          defaultModel: 'deepseek-chat',
          clearStoredSecret: true,
        },
      }),
    })
    assert.equal(clearRes.status, 200)
    const clearedOverview = await (await fetch(`${app.url}/api/company`, { headers })).json() as {
      onboarding: { needsSetup: boolean }
      connections: { id: string; hasStoredSecret: boolean; credentialReady: boolean }[]
    }
    const clearedConn = clearedOverview.connections.find(c => c.id === saved.id)
    assert.ok(clearedConn)
    assert.equal(clearedConn.hasStoredSecret, false)
    assert.equal(clearedConn.credentialReady, false)
    assert.equal(clearedOverview.onboarding.needsSetup, true)
  } finally {
    await app.close()
    await new Promise<void>(resolve => stubLlm.close(() => resolve()))
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('v47: open-source engineering hygiene (defaultDataDir, CI workflow, .env.example, strict CSP zero inline styles)', () => {
  const prevDir = process.env.HARNESS_DATA_DIR
  try {
    process.env.HARNESS_DATA_DIR = '/tmp/bench-custom-dir'
    assert.equal(defaultDataDir(), '/tmp/bench-custom-dir')
    delete process.env.HARNESS_DATA_DIR
    assert.ok(defaultDataDir().length > 0)
  } finally {
    if (prevDir !== undefined) process.env.HARNESS_DATA_DIR = prevDir
    else delete process.env.HARNESS_DATA_DIR
  }

  const root = new URL('..', import.meta.url).pathname
  const ciYaml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  assert.ok(ciYaml.includes('npm run typecheck'))
  assert.ok(ciYaml.includes('npm test'))
  assert.ok(ciYaml.includes('ELECTRON_SKIP_BINARY_DOWNLOAD'))

  const envExample = readFileSync(join(root, '.env.example'), 'utf8')
  assert.ok(envExample.includes('DEEPSEEK_API_KEY'))
  assert.ok(envExample.includes('HARNESS_PORT'))

  for (const uiFile of ['src/ui/app.js', 'src/ui/company.js', 'src/ui/messenger.js', 'src/ui/files-view.js', 'src/ui/index.html']) {
    const src = readFileSync(join(root, uiFile), 'utf8')
    assert.equal(/\sstyle="/.test(src), false, `${uiFile} must remain strict-CSP clean with zero inline style attributes`)
  }
})
