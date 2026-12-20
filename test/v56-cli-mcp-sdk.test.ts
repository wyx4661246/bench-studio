import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildRepoMap,
  createBenchMcpServer,
  detectProjectStack,
  MCP_TOOL_DEFINITIONS,
  probeTargetMockLedger,
  runAntiStubGate,
  startApp,
  verifyWorkspace,
} from '../src/index.ts'
import { StdioMCPClient } from '../src/mcp-client.ts'

const REPO_ROOT = realpathSync(new URL('..', import.meta.url).pathname)
const CLI_PATH = join(REPO_ROOT, 'bin', 'bench-studio.mjs')
const CJK_RE = /[\u4e00-\u9fff]/

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

function extractMeta(html: string, name: string): string {
  const m = html.match(new RegExp(`name="${name}" content="([^"]*)"`))
  assert.ok(m, `expected meta ${name}`)
  return m[1]
}

test('v56: CLI --version and --help lazy-load cleanly (<1s) without touching SQLite', () => {
  for (const flag of ['--version', '--help']) {
    const t0 = performance.now()
    const res = spawnSync(process.execPath, [CLI_PATH, flag], { encoding: 'utf8', timeout: 5000 })
    const elapsedMs = performance.now() - t0
    assert.equal(res.status, 0, `${flag} failed: ${res.stderr}`)
    assert.ok(!res.stderr.includes('ExperimentalWarning: SQLite'), `${flag} must lazy-import server/sqlite`)
    assert.ok(elapsedMs < 1500, `expected ${flag} fast startup, took ${elapsedMs.toFixed(1)}ms`)
    if (flag === '--help') {
      assert.ok(res.stdout.includes('bench-studio verify'))
      assert.ok(res.stdout.includes('bench-studio mcp'))
      assert.ok(res.stdout.includes('--cwd'))
      assert.ok(res.stdout.includes('--host'))
    } else {
      assert.match(res.stdout.trim(), /^\d+\.\d+\.\d+$/)
    }
  }
})

test('v56: headless CLI verify catches stubs, expired mocks, infra violations, QA lock tampering, and missing CDP', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bench-v56-verify-')))
  try {
    mkdirSync(join(root, 'src'), { recursive: true })
    mkdirSync(join(root, 'test'), { recursive: true })
    const lockedTest = "import assert from 'node:assert/strict'\nimport test from 'node:test'\ntest('ok', () => { assert.equal(1 + 1, 2) })\n"
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'sample-app', type: 'module', scripts: { test: 'node --test' } }))
    writeFileSync(join(root, 'src', 'app.mjs'), 'export function add(a, b) { return a + b }\n')
    writeFileSync(join(root, 'test', 'contract.test.mjs'), lockedTest)
    git(root, 'init', '-b', 'main')
    git(root, 'add', '-A')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=t@test.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'base')
    const baseCommit = git(root, 'rev-parse', 'HEAD')

    writeFileSync(join(root, 'src', 'math.mjs'), 'export const mul = (a, b) => a * b\n')
    git(root, 'add', '-A')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=t@test.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'clean slice')

    // 1. Clean repo passes with 0 CJK in JSON report
    const cleanRun = spawnSync(process.execPath, [CLI_PATH, 'verify', '--cwd', root, '--json'], { encoding: 'utf8' })
    assert.equal(cleanRun.status, 0, `expected exit 0 on clean repo, got ${cleanRun.status}: ${cleanRun.stdout} ${cleanRun.stderr}`)
    assert.equal(CJK_RE.test(cleanRun.stdout), false, `CLI JSON output must not leak CJK: ${cleanRun.stdout}`)
    const cleanJson = JSON.parse(cleanRun.stdout) as {
      schemaVersion: string
      ok: boolean
      antiStub: { ok: boolean }
      mockLedger: { ok: boolean }
      diagnostics: { ok: boolean }
    }
    assert.equal(cleanJson.schemaVersion, 'bench.verify.v1')
    assert.equal(cleanJson.ok, true)
    assert.equal(cleanJson.antiStub.ok, true)
    assert.equal(cleanJson.mockLedger.ok, true)
    assert.equal(cleanJson.diagnostics.ok, true)

    // 2. Stub violation in working diff fails with exit 1
    mkdirSync(join(root, 'public'), { recursive: true })
    writeFileSync(join(root, 'public', 'ui.js'), 'export function pay() {\n  // TODO: implement payment\n  window.alert("paid");\n}\n')
    git(root, 'add', '-A')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=t@test.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'stub')

    const stubRun = spawnSync(process.execPath, [CLI_PATH, 'verify', '--cwd', root, '--json'], { encoding: 'utf8' })
    assert.equal(stubRun.status, 1)
    assert.equal(CJK_RE.test(stubRun.stdout), false)
    const stubJson = JSON.parse(stubRun.stdout) as { ok: boolean; antiStub: { ok: boolean; violations: { rule: string }[] } }
    assert.equal(stubJson.ok, false)
    assert.equal(stubJson.antiStub.ok, false)
    assert.ok(stubJson.antiStub.violations.length >= 2)

    // 3. Remove stub, plant QA lock tamper + expired TEMP_MOCK + missing DATABASE_URL infra
    writeFileSync(join(root, 'public', 'ui.js'), 'export function pay() { return true }\n')
    git(root, 'add', '-A')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=t@test.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'clean ui')
    const lockedBase = git(root, 'rev-parse', 'HEAD')
    mkdirSync(join(root, '.bench'), { recursive: true })
    writeFileSync(join(root, '.bench', 'qa-lock.json'), JSON.stringify({
      baselineCommit: lockedBase,
      paths: ['src', 'test', 'public'],
      anchors: [{ file: 'test/contract.test.mjs', sha256: sha256(lockedTest) }],
    }))
    writeFileSync(join(root, 'src', 'billing.mjs'), '// TEMP_MOCK(sunset=S1)\nexport const fake = true\n')
    writeFileSync(join(root, 'test', 'contract.test.mjs'), "import test from 'node:test'\ntest('ok', () => {})\n")
    git(root, 'add', 'src/billing.mjs', 'test/contract.test.mjs')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=t@test.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'tamper+mock')

    const failReport = await verifyWorkspace({ cwd: root, envKeys: ['DATABASE_URL'], requireCdp: true })
    assert.equal(failReport.ok, false)
    assert.equal(failReport.mockLedger.ok, false)
    assert.ok(failReport.mockLedger.expiredMocks.length >= 1)
    assert.equal(failReport.infraContract.ok, false)
    assert.equal(failReport.qaLock.ok, false)
    assert.match(failReport.qaLock.error ?? '', /Locked QA contract modified/)
    assert.equal(failReport.browser.ok, false)

    // 4. --require-cdp with --url catches console errors in real Chrome CDP OR fails loudly if Chrome is absent
    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
      res.end('<!doctype html><html><body><h1>OK</h1><script>console.error("cli-cdp-error")</script></body></html>')
    })
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()))
    const addr = srv.address()
    assert.ok(addr && typeof addr === 'object')
    try {
      const cdpRun = spawnSync(
        process.execPath,
        [CLI_PATH, 'verify', '--cwd', root, '--url', `http://127.0.0.1:${addr.port}`, '--require-cdp', '--json'],
        { encoding: 'utf8' },
      )
      assert.equal(cdpRun.status, 1)
      assert.equal(CJK_RE.test(cdpRun.stdout), false, `CDP verify JSON must not leak CJK: ${cdpRun.stdout}`)
      const cdpJson = JSON.parse(cdpRun.stdout) as { browser: { ok: boolean; mode: string; consoleErrors: string[]; error?: string } }
      assert.equal(cdpJson.browser.ok, false)
      assert.ok(
        (cdpJson.browser.mode === 'chrome-cdp' && (cdpJson.browser.consoleErrors.length >= 1 || Boolean(cdpJson.browser.error))) ||
        (cdpJson.browser.mode === 'static-fallback' && /--require-cdp/.test(cdpJson.browser.error ?? '')),
        `expected either real CDP failure or --require-cdp fallback rejection, got ${JSON.stringify(cdpJson.browser)}`,
      )
    } finally {
      srv.closeAllConnections?.()
      await new Promise<void>(r => srv.close(() => r()))
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v56: stdio MCP server interoperates with StdioMCPClient and exposes 4 guardrail tools', async () => {
  const ws = realpathSync(mkdtempSync(join(tmpdir(), 'bench-v56-mcp-')))
  try {
    mkdirSync(join(ws, 'src'), { recursive: true })
    writeFileSync(join(ws, 'src', 'service.ts'), 'export class OrderService {\n  createOrder(id: string): boolean { return Boolean(id) }\n}\n')
    git(ws, 'init', '-b', 'main')
    git(ws, 'add', '-A')
    git(ws, '-c', 'user.name=Test', '-c', 'user.email=t@test.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

    // In-process protocol sanity
    const inProc = createBenchMcpServer({ defaultCwd: ws })
    assert.equal(MCP_TOOL_DEFINITIONS.length, 4)
    const pingRes = await inProc.handleMessage({ jsonrpc: '2.0', id: 1, method: 'ping' })
    assert.deepEqual(pingRes?.result, {})
    const unknownMethod = await inProc.handleMessage({ jsonrpc: '2.0', id: 2, method: 'nonexistent/method' })
    assert.equal(unknownMethod?.error?.code, -32601)

    // Real spawned stdio MCP process via StdioMCPClient
    const client = new StdioMCPClient({
      id: 'bench-self-mcp',
      name: 'bench-studio',
      command: process.execPath,
      args: [CLI_PATH, 'mcp', '--cwd', ws],
      envKeys: [],
      enabled: true,
    }, ws)

    try {
      await client.initialize()
      const tools = await client.listTools()
      const names = tools.map(t => t.name).sort()
      assert.deepEqual(names, ['anti_stub_check', 'mock_ledger_audit', 'repo_map', 'verify_workspace'])

      const mapOut = JSON.parse(await client.callTool('repo_map', { cwd: ws, focus: 'OrderService' })) as {
        includedFiles: number
        files: { path: string; symbols: { name: string }[] }[]
      }
      assert.equal(mapOut.includedFiles, 1)
      assert.ok(mapOut.files[0].symbols.some(s => s.name === 'OrderService.createOrder'))

      const verifyOut = JSON.parse(await client.callTool('verify_workspace', { cwd: ws })) as { ok: boolean }
      assert.equal(verifyOut.ok, true)

      const stubOut = JSON.parse(await client.callTool('anti_stub_check', { cwd: ws })) as { ok: boolean }
      assert.equal(stubOut.ok, true)

      const mockOut = JSON.parse(await client.callTool('mock_ledger_audit', { cwd: ws })) as { ok: boolean }
      assert.equal(mockOut.ok, true)
    } finally {
      await client.close()
    }
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v56: package.json SDK exports/engines, server locale defaults, content-type, dynamic UI serving & open containment', async () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
    name: string
    bin: Record<string, string>
    engines: { node: string }
    exports: Record<string, string>
    scripts: Record<string, string>
  }
  assert.equal(pkg.name, 'bench-studio')
  assert.equal(pkg.bin['bench-studio'], './bin/bench-studio.mjs')
  assert.equal(pkg.engines.node, '>=22.18.0')
  assert.equal(pkg.exports['.'], './src/index.ts')
  assert.equal(pkg.exports['./gates'], './src/quality-gates.ts')
  assert.equal(pkg.exports['./repo-map'], './src/repo-map.ts')
  assert.equal(pkg.exports['./loop'], './src/agent-loop.ts')
  assert.equal(pkg.exports['./mcp-server'], './src/mcp-server.ts')
  assert.ok(pkg.scripts.verify)

  assert.equal(typeof runAntiStubGate, 'function')
  assert.equal(typeof probeTargetMockLedger, 'function')
  assert.equal(typeof buildRepoMap, 'function')
  assert.equal(typeof detectProjectStack, 'function')
  assert.ok(existsSync(join(REPO_ROOT, '.github/actions/verify/action.yml')))

  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'bench-v56-srv-data-')))
  const repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'bench-v56-srv-repo-')))
  const outsideDir = realpathSync(mkdtempSync(join(tmpdir(), 'bench-v56-srv-out-')))
  writeFileSync(join(repoDir, 'README.md'), '# Repo\n')
  writeFileSync(join(repoDir, '.env'), 'SECRET=1\n')
  writeFileSync(join(outsideDir, 'secret.txt'), 'OUTSIDE\n')

  const prevBenchLang = process.env.BENCH_LANG
  delete process.env.BENCH_LANG
  const app = await startApp(dataDir, 0, { cwd: repoDir, host: '127.0.0.1' })
  try {
    // 1. Default locale resolves to English unless zh requested via ?lang=zh or Accept-Language
    const defaultHtml = await (await fetch(`${app.url}/`)).text()
    assert.equal(extractMeta(defaultHtml, 'harness-lang'), 'en')
    assert.ok(defaultHtml.includes('<html lang="en"'))

    const zhHeaderHtml = await (await fetch(`${app.url}/`, { headers: { 'Accept-Language': 'zh-CN,zh;q=0.9' } })).text()
    assert.equal(extractMeta(zhHeaderHtml, 'harness-lang'), 'zh')

    const zhQueryHtml = await (await fetch(`${app.url}/?lang=zh`)).text()
    assert.equal(extractMeta(zhQueryHtml, 'harness-lang'), 'zh')

    // 2. Dynamic safe UI asset serving + path traversal rejection
    assert.equal((await fetch(`${app.url}/app.js`)).status, 200)
    assert.equal((await fetch(`${app.url}/style.css`)).status, 200)
    const travRes = await fetch(`${app.url}/../package.json`)
    assert.ok(travRes.status === 403 || travRes.status === 404)

    // 3. Health includes cwd + auto-attached cwd project
    const health = await (await fetch(`${app.url}/api/health`)).json() as { ok: boolean; cwd?: string }
    assert.equal(health.ok, true)
    assert.equal(health.cwd, repoDir)

    const token = extractMeta(defaultHtml, 'harness-session')
    const projectsRes = await fetch(`${app.url}/api/projects`, {
      headers: { 'x-harness-session': token, 'x-harness-studio': 'default' },
    })
    const projects = await projectsRes.json() as { rootDirectory: string }[]
    assert.ok(projects.some(p => p.rootDirectory === repoDir))

    // 4. Content-Type: application/json; charset=utf-8 is accepted (previously rejected)
    const postCharsetRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers: {
        'x-harness-session': token,
        'x-harness-studio': 'default',
        'Content-Type': 'application/json; charset=utf-8',
        Origin: app.url,
      },
      body: JSON.stringify({
        action: 'companyOpenPath',
        commandId: 'v56-open-repo',
        args: { path: repoDir },
      }),
    })
    assert.equal(postCharsetRes.status, 200)
    const openOk = await postCharsetRes.json() as { opened: string }
    assert.equal(openOk.opened, repoDir)

    // 5. English error messages by default when auth fails or companyOpenPath escapes root
    const badCtRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers: {
        'x-harness-session': token,
        'x-harness-studio': 'default',
        'Content-Type': 'text/plain',
        Origin: app.url,
      },
      body: '{}',
    })
    assert.equal(badCtRes.status, 400)
    const badCtJson = await badCtRes.json() as { error: string }
    assert.equal(CJK_RE.test(badCtJson.error), false)

    const escRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers: {
        'x-harness-session': token,
        'x-harness-studio': 'default',
        'Content-Type': 'application/json',
        Origin: app.url,
      },
      body: JSON.stringify({
        action: 'companyOpenPath',
        commandId: 'v56-open-outside',
        args: { path: join(outsideDir, 'secret.txt') },
      }),
    })
    assert.equal(escRes.status, 400)
    const escJson = await escRes.json() as { error: string }
    assert.match(escJson.error, /outside allowed workspace/i)

    const envRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers: {
        'x-harness-session': token,
        'x-harness-studio': 'default',
        'Content-Type': 'application/json',
        Origin: app.url,
      },
      body: JSON.stringify({
        action: 'companyOpenPath',
        commandId: 'v56-open-env',
        args: { path: join(repoDir, '.env') },
      }),
    })
    assert.equal(envRes.status, 400)
  } finally {
    if (prevBenchLang !== undefined) process.env.BENCH_LANG = prevBenchLang
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
    rmSync(repoDir, { recursive: true, force: true })
    rmSync(outsideDir, { recursive: true, force: true })
  }
})
