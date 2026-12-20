import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCENARIO_IDS, runBenchmarkSuite } from '../benchmarks/run-eval.mjs'
import {
  BUILTIN_TOOL_NAMES,
  PARALLEL_READONLY_TOOLS,
  registerConnectionSecretResolver,
  runNativeAgentLoop,
} from '../src/agent-loop.ts'
import { detectHostOSInfo } from '../src/os-tools.ts'
import { buildRepoMap, buildRepoMapDigest, extractFileSymbols } from '../src/repo-map.ts'
import { buildWorkspaceExportDigest } from '../src/runtime-helpers.ts'

test('v53: cross-language AST/symbol repo-map indexes TS AST, Python, Go, Rust, SQL & HTML with symlink safety & centrality', () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v53-repomap-'))
  const outside = mkdtempSync(join(tmpdir(), 'harness-v53-outside-'))
  try {
    mkdirSync(join(ws, 'src', 'core'), { recursive: true })
    mkdirSync(join(ws, 'services', 'worker'), { recursive: true })
    mkdirSync(join(ws, 'cmd', 'api'), { recursive: true })
    mkdirSync(join(ws, 'crates', 'crypto'), { recursive: true })
    mkdirSync(join(ws, 'db'), { recursive: true })
    mkdirSync(join(ws, 'public'), { recursive: true })

    writeFileSync(join(ws, 'src', 'core', 'ledger.ts'), [
      'export interface LedgerEntry { id: string; amountCents: number }',
      'export type PostingStatus = "pending" | "settled"',
      'export class LedgerEngine {',
      '  postTransaction(entry: LedgerEntry): PostingStatus { return "settled" }',
      '  get balance(): number { return 0 }',
      '}',
      'export function summarizeLedger(entries: LedgerEntry[]): number { return entries.length }',
    ].join('\n'))

    // Consumers importing ledger boost its centrality score
    writeFileSync(join(ws, 'src', 'routes.ts'), [
      'import { LedgerEngine } from "./core/ledger.ts"',
      'export function registerOrderRoutes() { return new LedgerEngine() }',
    ].join('\n'))
    writeFileSync(join(ws, 'src', 'jobs.ts'), [
      'import { summarizeLedger } from "./core/ledger.ts"',
      'export function runNightlyClose() { return summarizeLedger([]) }',
    ].join('\n'))

    writeFileSync(join(ws, 'services', 'worker', 'sync.py'), [
      'from datetime import datetime',
      'class SyncPipeline:',
      '    async def sync_batch(self, tenant_id: str) -> int:',
      '        return 1',
      'def normalize_payload(raw: dict) -> dict:',
      '    return raw',
    ].join('\n'))

    writeFileSync(join(ws, 'cmd', 'api', 'server.go'), [
      'package main',
      'type HealthGateway struct { Port int }',
      'func (h *HealthGateway) ServeHTTP() {}',
      'func StartCluster() {}',
    ].join('\n'))

    writeFileSync(join(ws, 'crates', 'crypto', 'seal.rs'), [
      'pub struct VaultKey {}',
      'impl VaultKey {',
      '    pub fn seal_secret(&self) -> Vec<u8> { vec![] }',
      '}',
      'pub fn derive_salt() {}',
    ].join('\n'))

    writeFileSync(join(ws, 'db', '001.sql'), 'CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY);\n')
    writeFileSync(join(ws, 'public', 'index.html'), '<main data-portal="merchant-home"><script src="/app.js"></script></main>\n')
    writeFileSync(join(outside, 'secret.ts'), 'export function leakedOutsideSymbol() {}')
    try { symlinkSync(join(outside, 'secret.ts'), join(ws, 'src', 'escape.ts')) } catch { /* ignore */ }

    const directTs = extractFileSymbols('src/core/ledger.ts', [
      'export class Alpha { run(a: string) {} }',
      'export const helper = (x: number) => x + 1',
    ].join('\n'))
    assert.equal(directTs.language, 'typescript')
    assert.ok(directTs.symbols.some(s => s.name === 'Alpha' && s.kind === 'class'))
    assert.ok(directTs.symbols.some(s => s.name === 'Alpha.run' && s.kind === 'method'))
    assert.ok(directTs.symbols.some(s => s.name === 'helper' && s.kind === 'function'))

    const map = buildRepoMap(ws, { maxFiles: 20, maxChars: 9000 })
    assert.ok(map.includedFiles >= 7)
    assert.ok(!map.files.some(f => f.path.includes('escape.ts')), 'symlinks escaping root must be skipped')
    assert.ok(!map.formatted.includes('leakedOutsideSymbol'))
    // Centrality puts ledger.ts ahead of unrelated files
    assert.equal(map.files[0].path, 'src/core/ledger.ts')

    const symNames = new Set(map.files.flatMap(f => f.symbols.map(s => s.name)))
    for (const expected of [
      'LedgerEntry',
      'PostingStatus',
      'LedgerEngine',
      'LedgerEngine.postTransaction',
      'summarizeLedger',
      'SyncPipeline',
      'SyncPipeline.sync_batch',
      'normalize_payload',
      'HealthGateway',
      'HealthGateway.ServeHTTP',
      'StartCluster',
      'VaultKey',
      'VaultKey.seal_secret',
      'derive_salt',
      'invoices',
      'merchant-home',
    ]) {
      assert.ok(symNames.has(expected), `Repo Map missing symbol ${expected}`)
    }

    // Focus ranking lifts targeted file to position 0
    const focused = buildRepoMap(ws, { focus: 'VaultKey seal_secret', maxFiles: 10 })
    assert.equal(focused.files[0].path, 'crates/crypto/seal.rs')

    // Digest & buildWorkspaceExportDigest use the unified Repo Map
    const digest = buildWorkspaceExportDigest(ws)
    assert.match(digest, /(?:跨语言符号与文件索引图谱|Repo Map)/)
    assert.match(digest, /LedgerEngine\.postTransaction/)
    assert.match(digest, /SyncPipeline\.sync_batch/)
    assert.match(buildRepoMapDigest(ws), /(?:跨语言符号与文件索引图谱|Repo Map)/)
  } finally {
    rmSync(ws, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('v53: repo_map builtin readonly tool works inside runNativeAgentLoop (readonly & parallel batching)', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v53-tool-'))
  let turn = 0
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
    turn++
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (turn === 1) {
      const toolNames = ((body.tools as { function: { name: string } }[]) ?? []).map(t => t.function.name)
      assert.ok(toolNames.includes('repo_map'), 'repo_map must be exposed even in readonly toolProfile')
      res.end(JSON.stringify({
        model: 'deepseek-chat',
        usage: { total_tokens: 15 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'r1', type: 'function', function: { name: 'repo_map', arguments: '{"focus":"OrderService"}' } },
              { id: 'r2', type: 'function', function: { name: 'list_files', arguments: '{"path":"."}' } },
            ],
          },
        }],
      }))
    } else {
      res.end(JSON.stringify({
        model: 'deepseek-chat',
        usage: { total_tokens: 10 },
        choices: [{ message: { role: 'assistant', content: JSON.stringify(body.messages) } }],
      }))
    }
  })
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r))
  const addr = srv.address()
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/v1`
  const unregister = registerConnectionSecretResolver(() => 'test-key')

  try {
    assert.ok(BUILTIN_TOOL_NAMES.includes('repo_map'))
    assert.ok(PARALLEL_READONLY_TOOLS.has('repo_map'))
    assert.ok(detectHostOSInfo(true).builtinTools.includes('repo_map'))

    mkdirSync(join(ws, 'src'), { recursive: true })
    writeFileSync(join(ws, 'src', 'order.ts'), 'export class OrderService { createOrder(sku: string) { return sku } }\n')
    const events: string[] = []
    const res = await runNativeAgentLoop({
      connection: {
        id: 'c-v53',
        name: 'Mock',
        protocol: 'openai',
        baseUrl,
        credentialEnv: 'BENCH_TEST_API_KEY',
        model: 'deepseek-chat',
        thinking: false,
        toolProfile: 'readonly',
      },
      systemPrompt: 'Inspect codebase.',
      userPrompt: 'Find OrderService.',
      workspace: ws,
      enableHooks: false,
      onEvent: (k, b) => events.push(`${k}:${b}`),
    })
    assert.match(res.answer, /OrderService\.createOrder/)
    assert.ok(events.some(ev => /(?:并行执行\s*2\s*项只读工具|Parallel.*2.*read)/i.test(ev) && ev.includes('repo_map')), 'repo_map should batch concurrently with list_files')
  } finally {
    unregister()
    await new Promise<void>(r => srv.close(() => r()))
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v53: benchmark suite targeted runner (E1, E5, B5) & latest-results.json schema integrity', async () => {
  const targeted = await runBenchmarkSuite({ save: false, only: ['E1', 'E5', 'B5'] })
  assert.equal(targeted.schemaVersion, 'bench.eval.v1')
  assert.equal(targeted.summary.totalScenarios, 3)
  assert.equal(targeted.summary.baselineScore, '0/3')
  assert.equal(targeted.summary.harnessScore, '3/3')
  assert.ok(targeted.summary.parallelReadSpeedup > 1)
  for (const s of targeted.scenarios) {
    assert.equal(s.baselineCaught, false, `${s.id} naive baseline should fail`)
    assert.equal(s.harnessCaught, true, `${s.id} Bench harness should pass`)
    assert.equal(/[\u4e00-\u9fff]/.test(s.detail), false, `${s.id} detail must be English`)
  }

  const savedRaw = readFileSync(new URL('../benchmarks/latest-results.json', import.meta.url), 'utf8')
  const saved = JSON.parse(savedRaw) as {
    schemaVersion: string
    summary: { totalScenarios: number; baselineScore: string; harnessScore: string; cdpExecuted: boolean | null }
    scenarios: { id: string; baselineCaught: boolean; harnessCaught: boolean; cdpExecuted?: boolean; detail: string }[]
  }
  assert.equal(saved.schemaVersion, 'bench.eval.v1')
  assert.equal(saved.summary.totalScenarios, SCENARIO_IDS.length)
  assert.equal(saved.summary.harnessScore, `${SCENARIO_IDS.length}/${SCENARIO_IDS.length}`)
  assert.equal(typeof saved.summary.cdpExecuted, 'boolean')
  assert.equal(/[\u4e00-\u9fff]/.test(savedRaw), false)
  for (const id of SCENARIO_IDS) {
    const entry = saved.scenarios.find(s => s.id === id)
    assert.ok(entry, `Missing scenario ${id} in latest-results.json`)
    assert.equal(entry.harnessCaught, true)
    if (id === 'E4') assert.equal(typeof entry.cdpExecuted, 'boolean')
  }
})
