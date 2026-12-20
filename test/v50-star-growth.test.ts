import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startApp } from '../src/server.ts'
import { DEMO_PROJECT_ID } from '../src/demo-seed.ts'

function extractMeta(html: string, name: string): string {
  const m = html.match(new RegExp(`name="${name}" content="([^"]*)"`))
  assert.ok(m, `expected meta ${name}`)
  return m[1]
}

test('v50: bin CLI --version, --help, --demo --lang en boot, and interactive zero-key demo APIs', async () => {
  const root = new URL('..', import.meta.url).pathname
  const cliPath = join(root, 'bin', 'bench-studio.mjs')

  const ver = execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim()
  assert.match(ver, /^\d+\.\d+\.\d+$/)

  const help = execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' })
  assert.ok(help.includes('--demo'))
  assert.ok(help.includes('--lang'))

  // Spawn real CLI process in --demo --lang en --port 0 --no-open mode
  const demoDir = mkdtempSync(join(tmpdir(), 'bench-v50-cli-'))
  const child = spawn(process.execPath, [cliPath, '--demo', '--lang', 'en', '--port', '0', '--no-open', '--data-dir', demoDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BENCH_NO_BROWSER: '1' },
  })
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let buf = ''
      const timer = setTimeout(() => reject(new Error(`CLI startup timed out: ${buf}`)), 25000)
      child.stdout.on('data', chunk => {
        buf += chunk.toString('utf8')
        const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/)
        if (m) {
          clearTimeout(timer)
          resolve(m[0])
        }
      })
      child.stderr.on('data', chunk => { buf += chunk.toString('utf8') })
      child.once('exit', code => {
        clearTimeout(timer)
        reject(new Error(`CLI exited early (${code}): ${buf}`))
      })
    })

    const html = await (await fetch(`${url}/`)).text()
    const token = extractMeta(html, 'harness-session')
    assert.equal(extractMeta(html, 'harness-lang'), 'en')
    assert.ok(html.includes('id="lang-toggle"'))

    const i18nRes = await fetch(`${url}/i18n.js`)
    assert.equal(i18nRes.status, 200)
    const i18nSrc = await i18nRes.text()
    assert.equal(/\sstyle="/.test(i18nSrc), false, 'i18n.js must contain zero inline styles')

    const headers = { 'x-harness-session': token, 'x-harness-studio': 'default' }
    const projects = await (await fetch(`${url}/api/projects`, { headers })).json() as { projectId: string; name: string }[]
    assert.ok(projects.some(p => p.projectId === DEMO_PROJECT_ID), 'CLI --demo must auto-seed Support Copilot showcase project')

    const board = await (await fetch(`${url}/api/board?project=${DEMO_PROJECT_ID}`, { headers })).json() as {
      runs: { id: string; status: string }[]
      usage: { cacheHitRate: number; estimatedCostUsd: number; parallelToolBatches: number }
      repoInstructions: { path: string }[]
      archClarifications: { master_flow: { nodes: unknown[] } }[]
      featureSummary: { total: number; passing: number; mockedPass: number }
    }
    assert.equal(board.runs.length, 4)
    assert.ok(board.usage.cacheHitRate > 50)
    assert.ok(board.usage.estimatedCostUsd > 0)
    assert.ok(board.usage.parallelToolBatches >= 10)
    assert.ok(board.repoInstructions.some(f => f.path === 'AGENTS.md'))
    assert.ok(board.archClarifications[0]?.master_flow?.nodes?.length >= 6)
    assert.equal(board.featureSummary.total, 3)

    const diffJson = await (await fetch(`${url}/api/git-diff?project=${DEMO_PROJECT_ID}&base=HEAD~1&head=HEAD`, { headers })).json() as {
      isGitRepo: boolean
      files: { path: string; diff: string }[]
    }
    assert.equal(diffJson.isGitRepo, true)
    assert.ok(diffJson.files.some(f => f.path === 'src/server.mjs' && f.diff.includes('+import { resolveBillingChannel }') && f.diff.includes('/api/tickets')))
  } finally {
    child.kill('SIGTERM')
    await new Promise<void>(resolve => {
      const t = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 1500)
      child.once('exit', () => { clearTimeout(t); resolve() })
    })
    rmSync(demoDir, { recursive: true, force: true })
  }
})

test('v50: loadDemoProject action idempotently seeds fresh studio & latest eval artifact schema is valid', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bench-v50-api-'))
  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(`${app.url}/`)).text()
    const token = extractMeta(html, 'harness-session')
    const headers = {
      'x-harness-session': token,
      'x-harness-studio': 'default',
      'Content-Type': 'application/json',
      Origin: app.url,
    }
    const r1 = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'loadDemoProject', commandId: 'demo-1', args: {} }),
    })
    assert.equal(r1.status, 200)
    const d1 = await r1.json() as { projectId: string; alreadyExisted: boolean }
    assert.equal(d1.projectId, DEMO_PROJECT_ID)
    assert.equal(d1.alreadyExisted, false)

    const r2 = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'loadDemoProject', commandId: 'demo-2', args: {} }),
    })
    assert.equal(r2.status, 200)
    const d2 = await r2.json() as { projectId: string; alreadyExisted: boolean }
    assert.equal(d2.alreadyExisted, true)
  } finally {
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }

  const latestRaw = readFileSync(new URL('../benchmarks/latest-results.json', import.meta.url), 'utf8')
  const latest = JSON.parse(latestRaw) as {
    schemaVersion?: string
    summary?: { totalScenarios?: number; harnessScore?: string; cdpExecuted?: boolean | null }
    scenarios?: { id: string; detail: string; harnessCaught: boolean }[]
  }
  assert.equal(latest.schemaVersion, 'bench.eval.v1')
  assert.equal(latest.summary?.totalScenarios, 10)
  assert.equal(latest.summary?.harnessScore, '10/10')
  assert.equal(/[\u4e00-\u9fff]/.test(latestRaw), false, 'latest-results.json must remain 100% English')
  assert.ok(Array.isArray(latest.scenarios) && latest.scenarios.every(s => s.harnessCaught))
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { bin?: Record<string, string> }
  assert.equal(pkg.bin?.['bench-studio'], './bin/bench-studio.mjs')
})
