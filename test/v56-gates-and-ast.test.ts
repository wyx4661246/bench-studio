import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runPostEditDiagnostics } from '../src/brownfield.ts'
import { ensureDemoProjectSeeded } from '../src/demo-seed.ts'
import { deriveInfraRequirementsFromArch, runInfraContractGate, verifyProductionFailFast } from '../src/infra-contract.ts'
import { computePrdCapabilityCoverage } from '../src/prd-markdown.ts'
import { planningSkills } from '../src/presets.ts'
import {
  checkDesignArtifact,
  checkQaContractDepth,
  probeTargetMockLedger,
  runAntiStubGate,
  runBrowserRuntimeSmoke,
  runDesignCraftGate,
} from '../src/quality-gates.ts'
import { buildRepoMap, extractFileSymbols } from '../src/repo-map.ts'
import {
  ARCH_DECISION_CATALOG,
  canonicalizeArchChoices,
  computeArchitectureQualityScore,
  formatArchitectureChoicesPrompt,
  planVerticalStorySlices,
} from '../src/specialists.ts'
import { TeamStore } from '../src/team-store.ts'

test('v56 M3.1: TypeScript 7 diagnostics catch broken .ts/.tsx/.mts/.cts/.rs/.html syntax reliably', () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v56-diag-'))
  try {
    mkdirSync(join(ws, 'src'), { recursive: true })
    writeFileSync(join(ws, 'src', 'bad.ts'), 'export const broken: number = ;\n')
    writeFileSync(join(ws, 'src', 'good.ts'), 'export interface Item { id: string }\nexport const ok = (x: Item): string => x.id;\n')
    writeFileSync(join(ws, 'src', 'bad.tsx'), 'export function App() { return <section><div>unclosed</section>; }\n')
    writeFileSync(join(ws, 'src', 'good.tsx'), 'export function App() { return <section className="ok">ready</section>; }\n')
    writeFileSync(join(ws, 'src', 'bad.mts'), 'export const dup = 1;\nexport const dup = 2;\n')
    writeFileSync(join(ws, 'src', 'bad.cts'), 'const fn = (a: string => a;\nmodule.exports = { fn };\n')
    writeFileSync(join(ws, 'src', 'good.rs'), "pub fn parse<'a>(input: &'a str) -> &'a str { let _raw = r#\"ok { unclosed inside string\"#; input }\n")
    writeFileSync(join(ws, 'src', 'bad.rs'), 'pub fn broken() { let x = (1 + 2; }\n')
    writeFileSync(join(ws, 'src', 'good.html'), '<!doctype html><html><body><!-- ok --><script>const a = 1 + 2;</script></body></html>\n')
    writeFileSync(join(ws, 'src', 'bad.html'), '<!doctype html><html><body><script>const broken = (;</script></body></html>\n')

    const badTs = runPostEditDiagnostics(ws, 'src/bad.ts')
    assert.equal(badTs.checked, true)
    assert.equal(badTs.ok, false)

    const goodTs = runPostEditDiagnostics(ws, 'src/good.ts')
    assert.equal(goodTs.checked, true)
    assert.equal(goodTs.ok, true)

    const badTsx = runPostEditDiagnostics(ws, 'src/bad.tsx')
    assert.equal(badTsx.checked, true)
    assert.equal(badTsx.ok, false)

    const goodTsx = runPostEditDiagnostics(ws, 'src/good.tsx')
    assert.equal(goodTsx.checked, true)
    assert.equal(goodTsx.ok, true)

    const badMts = runPostEditDiagnostics(ws, 'src/bad.mts')
    assert.equal(badMts.checked, true)
    assert.equal(badMts.ok, false)

    const badCts = runPostEditDiagnostics(ws, 'src/bad.cts')
    assert.equal(badCts.checked, true)
    assert.equal(badCts.ok, false)

    const goodRs = runPostEditDiagnostics(ws, 'src/good.rs')
    assert.equal(goodRs.checked, true)
    assert.equal(goodRs.ok, true)

    const badRs = runPostEditDiagnostics(ws, 'src/bad.rs')
    assert.equal(badRs.checked, true)
    assert.equal(badRs.ok, false)

    const goodHtml = runPostEditDiagnostics(ws, 'src/good.html')
    assert.equal(goodHtml.checked, true)
    assert.equal(goodHtml.ok, true)

    const badHtml = runPostEditDiagnostics(ws, 'src/bad.html')
    assert.equal(badHtml.checked, true)
    assert.equal(badHtml.ok, false)
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v56 M3.1: RepoMap parses >12 class methods, multiline imports, scans >250 files, and resolves relative canonical paths', () => {
  const methods = Array.from({ length: 16 }, (_, i) => `  method${i + 1}(arg${i + 1}: string): number { return ${i + 1} }`).join('\n')
  const sampleTs = [
    'import {',
    '  AlphaCore,',
    '  BetaHelper,',
    "} from '../shared/index.ts'",
    'export interface BigConfig { retries: number }',
    'export type BigStatus = "idle" | "busy"',
    'export enum BigMode { Fast = 1, Safe = 2 }',
    'export class GiantService {',
    methods,
    '}',
    'export const runGiant = (cfg: BigConfig): number => cfg.retries',
  ].join('\n')

  const parsed = extractFileSymbols('src/giant.ts', sampleTs)
  assert.equal(parsed.usedTsAst, true)
  assert.ok(parsed.imports.includes('../shared/index.ts'), 'must capture multiline import')
  assert.ok(parsed.symbols.some(s => s.name === 'BigConfig' && s.kind === 'interface'))
  assert.ok(parsed.symbols.some(s => s.name === 'BigStatus' && s.kind === 'type'))
  assert.ok(parsed.symbols.some(s => s.name === 'BigMode' && s.kind === 'enum'))
  assert.ok(parsed.symbols.some(s => s.name === 'GiantService.method16' && s.kind === 'method'), 'must not truncate after 12 methods')
  assert.ok(parsed.symbols.some(s => s.name === 'runGiant' && s.kind === 'function'))

  const ws = mkdtempSync(join(tmpdir(), 'harness-v56-repomap-'))
  try {
    mkdirSync(join(ws, 'src', 'a'), { recursive: true })
    mkdirSync(join(ws, 'src', 'b'), { recursive: true })
    mkdirSync(join(ws, 'src', 'many'), { recursive: true })

    // Create 260 decoy files before `z_utils` alphabetically so old 250-file cap would skip central files
    for (let i = 0; i < 260; i++) {
      const tag = String(i).padStart(3, '0')
      writeFileSync(join(ws, 'src', 'many', `f_${tag}.ts`), `export const item${tag} = ${i}\n`)
    }
    writeFileSync(join(ws, 'src', 'a', 'utils.ts'), 'export function unusedUtils(): number { return 0 }\n')
    writeFileSync(join(ws, 'src', 'b', 'utils.ts'), 'export function targetUtils(): number { return 1 }\n')
    writeFileSync(join(ws, 'src', 'b', 'index.ts'), 'export * from "./utils.ts"\n')
    for (let j = 0; j < 6; j++) {
      writeFileSync(join(ws, 'src', `caller${j}.ts`), [
        'import { targetUtils } from "./b/utils"',
        'import * as bIdx from "./b/index"',
        `export function runCaller${j}() { return targetUtils() + (bIdx ? 1 : 0) }`,
      ].join('\n'))
    }

    const map = buildRepoMap(ws, { maxFiles: 12, maxChars: 12000 })
    assert.ok(map.totalFilesScanned >= 268, `expected full tree scan >=268 files, got ${map.totalFilesScanned}`)
    assert.equal(map.usedTypeScriptAst, true)

    const bUtilsIdx = map.files.findIndex(f => f.path === 'src/b/utils.ts')
    const bIndexIdx = map.files.findIndex(f => f.path === 'src/b/index.ts')
    const aUtilsIdx = map.files.findIndex(f => f.path === 'src/a/utils.ts')
    assert.ok(bUtilsIdx >= 0 && bUtilsIdx <= 3, `expected src/b/utils.ts in top 4 via relative centrality, got idx ${bUtilsIdx}`)
    assert.ok(bIndexIdx >= 0 && bIndexIdx <= 4, `expected src/b/index.ts resolved via ./b/index centrality, got idx ${bIndexIdx}`)
    assert.ok(aUtilsIdx === -1 || bUtilsIdx < aUtilsIdx, 'src/a/utils.ts must not collide with ./b/utils centrality')
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v56 M3.2: Schema unification, domain-agnostic Go/Python gates, demo-seed & PRD Non-Goal exclusion', () => {
  // 1. Canonical & legacy schema unification
  assert.ok(ARCH_DECISION_CATALOG.every(d => Boolean(d.canonicalKey)))
  const canon = canonicalizeArchChoices({
    data_vector: 'pg_qdrant',
    realtime_proto: 'ws_unified',
    llm_strategy: 'private_vllm',
    p13_safety: 'full_p13_l2',
  })
  assert.equal(canon.data_storage, 'pg_qdrant')
  assert.equal(canon.realtime_channel, 'ws_unified')
  assert.equal(canon.ai_provider, 'private_vllm')

  const legacyPrompt = formatArchitectureChoicesPrompt({ data_storage: 'mysql_es', realtime_channel: 'ws_unified', ai_provider: 'private_vllm' })
  assert.match(legacyPrompt, /MySQL 8 \+ Elasticsearch 8/)
  assert.match(legacyPrompt, /WebSocket/)
  assert.match(legacyPrompt, /vLLM/)

  const fromLegacy = deriveInfraRequirementsFromArch({
    archAnswers: { data_vector: 'pg_qdrant', realtime_proto: 'ws_unified', llm_strategy: 'private_vllm' },
  })
  const fromCanonical = deriveInfraRequirementsFromArch({
    archAnswers: { data_storage: 'postgres_pgvector', realtime_channel: 'sse_post_redis', ai_provider: 'cloud_multi_fallback' },
  })
  assert.ok(fromLegacy.some(s => s.envKey === 'DATABASE_URL' && s.targetEngine.includes('Qdrant')))
  assert.ok(fromLegacy.some(s => s.envKey === 'PRIMARY_LLM_URL'))
  assert.ok(fromCanonical.some(s => s.envKey === 'DATABASE_URL'))
  assert.ok(fromCanonical.some(s => s.envKey === 'REDIS_URL'))

  // 2. Domain-agnostic Go backend API plan, design gate, QA gate & arch quality score
  const goPlan = planVerticalStorySlices(
    {
      nodes: [
        { id: 'N1', lane: 'L2', title: 'HTTP Router & Rate Limit' },
        { id: 'N2', lane: 'L3', title: 'Telemetry Ingest Handler', apis: ['POST /v1/events'] },
        { id: 'N3', lane: 'L4', title: 'Postgres Event Store', tables: ['events'] },
      ],
      edges: [
        { from: 'N1', to: 'N2' },
        { from: 'N2', to: 'N3' },
      ],
    },
    [{ code: 'CAP-01', title: 'Batch Event Ingestion', tier: 'v1_must' }],
    [{ id: 'F-01', title: 'Validate batch payload', acceptance: 'Return 400 on malformed JSON' }],
    { ecosystem: 'go', hasFrontend: false, hasStatefulTx: false, hasAi: false },
  )
  assert.ok(goPlan)
  assert.ok(goPlan.milestones.some(m => (m.ownedFiles ?? []).some(f => f.endsWith('.go'))))
  assert.ok(goPlan.milestones.every(m => !(m.ownedFiles ?? []).some(f => f.includes('public/portal'))), 'headless Go project must not generate public/portal-*.js boilerplate')
  assert.ok(goPlan.milestones.every(m => (m.requiredPortalIds ?? []).length === 0))

  const goDesignMd = [
    '# Go Telemetry Collector Architecture',
    '## 1. Module Layout',
    '- `cmd/server/main.go`, `internal/handlers/s1.go`, `internal/domain/s1.go`, `internal/store/store.go`',
    '## 2. Schema & Boundary Errors',
    '- Struct `IngestBatch` validated before write; invalid payload returns `400`, rate-limit `429`, retry with exponential backoff.',
    '## 3. HTTP Contract',
    '- `POST /v1/events` returns JSON status `202` `{ accepted: int }`, `GET /api/health` returns `200`.',
    '## 4. Storage Migration',
    '- `CREATE TABLE events (id TEXT PRIMARY KEY, ts BIGINT NOT NULL);` migration executed on boot.',
  ].join('\n')
  const goDesignRes = checkDesignArtifact(goDesignMd, {
    requireDeepContract: true,
    ecosystem: 'go',
    hasFrontend: false,
    hasStatefulTx: false,
    hasAi: false,
  })
  assert.equal(goDesignRes.ok, true, goDesignRes.summary)

  const goQaRes = checkQaContractDepth(
    [{
      path: 'test/slice_01_test.go',
      content: `
        package main
        import (
          "net/http"
          "net/http/httptest"
          "sync"
          "testing"
        )
        func TestIngestContract(t *testing.T) {
          req := httptest.NewRequest(http.MethodPost, "/v1/events", nil)
          if req == nil { t.Fatal("nil") }
          assert.Equal(t, 400, statusBad)
          assert.Equal(t, "application/json", contentType)
          var wg sync.WaitGroup
          _ = wg
          assert.Equal(t, 429, rateLimitStatus)
          assert.Equal(t, "processed", retryState)
        }
      `,
    }],
    { requireAdversarialDepth: true, ecosystem: 'go', hasFrontend: false, hasStatefulTx: false, hasAi: false },
  )
  assert.equal(goQaRes.ok, true, goQaRes.summary)

  const goArchScore = computeArchitectureQualityScore({
    adrContent: [
      '## Stack: Go 1.23 + Gin + Postgres 16',
      'ADR-001 ADR-002 ADR-003 ADR-004 ADR-005 adopt single binary, reject Kafka until threshold > 5000 msg/s.',
      'BC-01 CREATE TABLE events (id TEXT PRIMARY KEY);',
      'POST /api/v1/events GET /api/v1/events GET /api/health POST /api/v1/flush',
      '```mermaid\nflowchart LR\nClient-->Router-->Store\n```\n```mermaid\nsequenceDiagram\nClient->>Router: POST\n```',
      'Latency p95 <= 25 ms, graceful shutdown timeout 5s, retry backoff + idempotent batch key.',
    ].join('\n'),
    hasPanorama: false,
    projectName: 'Go Telemetry',
    boundedContextIds: ['BC-01'],
    profile: { ecosystem: 'go', hasFrontend: false, hasStatefulTx: false, hasAi: false },
  })
  assert.equal(goArchScore.grade, 'A')
  assert.ok(goArchScore.totalScore >= 85)
  assert.match(planningSkills.ui_design.instructions, /无前端界面的纯 CLI|按项目领域自适应/)

  // 3. PRD Non-Goal exclusion + sliding CJK bigrams
  const capBase = { project_id: 'p', description: '', tier: 'v1_must' as const, source: 'test', created_at: '2026-01-01', updated_at: '2026-01-01' }
  const covNonGoalOnly = computePrdCapabilityCoverage(
    [{ ...capBase, id: '1', code: 'CAP-VOICE', title: '实时语音通话转写', portal: 'frontend', dimension: 'input', risk_level: 'L0', ui_mode: 'inline' }],
    [
      '## 1. Overview',
      'Core ticketing CRUD workflow.',
      '### 2.2 范围边界（In Scope vs Non-Goals）',
      '| 类别 | 具体边界说明 |',
      '| ✅ V1 必做 | 工单创建与详情查看 |',
      '| 🚫 明确不做 (Non-Goal) | 实时语音通话转写 CAP-VOICE |',
      '## Out of Scope',
      '- 实时语音通话转写不纳入一期',
    ].join('\n'),
  )
  assert.equal(covNonGoalOnly.coveredCount, 0, 'Non-Goal sections must be excluded from V1 coverage hits')

  const covBigram = computePrdCapabilityCoverage(
    [{ ...capBase, id: '2', code: 'CAP-TENANT', title: '多租户权限隔离', portal: 'admin', dimension: 'edge_governance', risk_level: 'L1', ui_mode: 'page' }],
    '## Core Spec\n系统必须保障租户之间的权限数据严格隔离。',
  )
  assert.equal(covBigram.coveredCount, 1, 'Sliding CJK bigrams (租户/权限/隔离) must match')

  // 4. Demo-seed coherence & cycle-free typing
  const demoDir = mkdtempSync(join(tmpdir(), 'harness-v56-demo-'))
  try {
    const store = new TeamStore(join(demoDir, 'studio.sqlite'))
    try {
      const db = (store as unknown as { db: DatabaseSync }).db
      const seeded = ensureDemoProjectSeeded(store, db, demoDir)
      assert.equal(seeded.alreadyExisted, false)
      const bd = store.board(seeded.projectId)
      const archChoices = bd.architectureProfile.archChoices ?? {}
      assert.equal(archChoices.backend_lang, 'node22_zero_dep')
      assert.equal(archChoices.data_storage, 'sqlite_fts5')
      const archArt = bd.artifacts.find(a => a.stage_id === '02-architecture')
      const protoArt = bd.artifacts.find(a => a.stage_id === '01-prototype')
      assert.ok(archArt && protoArt)
      assert.notEqual(archArt.content, protoArt.content)
      assert.match(archArt.content, /4-View Architecture Blueprint/)
    } finally {
      store.close()
    }
  } finally {
    rmSync(demoDir, { recursive: true, force: true })
  }
})

test('v56 M3.3: Hardened Anti-Stub, Mock Ledger (non-exempt + >60 files), Fail-Fast timeout & Chrome CDP Craft Gate', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v56-gates-'))
  try {
    // 1. Multi-line Anti-Stub & zero false positive on benign confirmOrder/buildPrompt
    execFileSync('git', ['init'], { cwd: ws })
    execFileSync('git', ['config', 'user.email', 'test@bench.local'], { cwd: ws })
    execFileSync('git', ['config', 'user.name', 'Bench Test'], { cwd: ws })
    mkdirSync(join(ws, 'src'), { recursive: true })
    mkdirSync(join(ws, 'public'), { recursive: true })
    writeFileSync(join(ws, 'src', 'app.mjs'), 'export const v = 1;\n')
    execFileSync('git', ['add', '.'], { cwd: ws })
    execFileSync('git', ['commit', '-m', 'base'], { cwd: ws })

    writeFileSync(join(ws, 'src', 'app.mjs'), [
      '/* TODO: replace with real queue */',
      'export function askModel() {',
      '  return new Promise(resolve => setTimeout(() => {',
      '    resolve("fake_llm response");',
      '  }, 250));',
      '}',
      'export async function confirm(id) { return { confirmed: id }; }',
      'export function buildPrompt(q) { return q.trim(); }',
    ].join('\n'))
    writeFileSync(join(ws, 'public', 'ui.js'), [
      'export function confirmOrder(id) { return fetch("/api/orders/" + id); }',
      'const btn = document.getElementById("save");',
      'btn.addEventListener("click", () => {',
      '});',
      'export function danger() { if (confirm("Proceed?")) return true; }',
    ].join('\n'))
    writeFileSync(join(ws, 'public', 'index.html'), '<html><body><button>Confirm (Optional)</button></body></html>\n')
    execFileSync('git', ['add', '.'], { cwd: ws })
    execFileSync('git', ['commit', '-m', 'stubs'], { cwd: ws })

    const stubRes = runAntiStubGate(ws, 'HEAD~1', 'HEAD')
    assert.equal(stubRes.ok, false)
    assert.ok(stubRes.violations.some(v => v.rule.includes('TODO/FIXME')), 'must catch block TODO')
    assert.ok(stubRes.violations.some(v => v.rule.includes('setTimeout')), 'must catch multiline setTimeout stub')
    assert.ok(stubRes.violations.some(v => v.rule.includes('空点击')), 'must catch multiline empty listener')
    assert.ok(stubRes.violations.some(v => v.rule.includes('alert/confirm/prompt')), 'must catch bare confirm("Proceed?")')
    assert.ok(!stubRes.violations.some(v => v.snippet.includes('Confirm (Optional)')), 'must not false-positive on HTML label text')
    assert.ok(!stubRes.violations.some(v => v.snippet.includes('async function confirm')), 'must not false-positive on method/function declaration')

    // 2. Mock Ledger: removes self-exemption when >=1 integration declared, scans >60 files
    const wsLedger = join(ws, 'ledger-repo')
    mkdirSync(join(wsLedger, 'src', 'many'), { recursive: true })
    for (let i = 0; i < 72; i++) {
      writeFileSync(join(wsLedger, 'src', 'many', `m${String(i).padStart(3, '0')}.mjs`), `export const n${i} = ${i};\n`)
    }
    writeFileSync(join(wsLedger, 'src', 'z_billing_stub.mjs'), 'export function pay() { return { ok: true, msg: "模拟微信支付成功" }; }\n')

    const ledgerSrv = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, integrations: [{ id: 'redis', mode: 'real_api', isMock: false }] }))
    })
    await new Promise<void>(r => ledgerSrv.listen(0, '127.0.0.1', () => r()))
    try {
      const lPort = (ledgerSrv.address() as { port: number }).port
      const ledgerReport = await probeTargetMockLedger(`http://127.0.0.1:${lPort}`, wsLedger)
      assert.equal(ledgerReport.ok, false, 'declared redis integration must NOT exempt silent mock in file #73')
      assert.ok(ledgerReport.undeclaredSuspectFiles.includes('src/z_billing_stub.mjs'))
    } finally {
      await new Promise<void>(r => ledgerSrv.close(() => r()))
    }

    // 2b. Self-repo relative-cwd verify check (#27)
    const selfRepoLedger = await probeTargetMockLedger('', process.cwd(), { isFinalMilestone: true })
    assert.equal(selfRepoLedger.expiredMocks.length, 0, `Bench Studio repo should not self-match TEMP_MOCK docs: ${JSON.stringify(selfRepoLedger.expiredMocks)}`)

    // 3. Infra Fail-Fast: missing start script marks skipped explicitly & slow boot fails closed
    const wsNoCmd = join(ws, 'no-cmd-repo')
    mkdirSync(join(wsNoCmd, 'src'), { recursive: true })
    mkdirSync(join(wsNoCmd, 'db'), { recursive: true })
    writeFileSync(join(wsNoCmd, '.env.example'), 'DATABASE_URL=postgres://localhost/app\n')
    writeFileSync(join(wsNoCmd, 'docker-compose.yml'), 'services:\n  db:\n    image: postgres:16\n')
    writeFileSync(join(wsNoCmd, 'db', '001.sql'), 'CREATE TABLE t (id INT);\n')
    writeFileSync(join(wsNoCmd, 'src', 'db.ts'), 'export const dsn = process.env.DATABASE_URL;\n')

    const noCmdReport = await runInfraContractGate(wsNoCmd, [{
      envKey: 'DATABASE_URL',
      category: 'database',
      label: 'PG',
      targetEngine: 'PostgreSQL 16',
      requiredInProd: true,
      provisionMode: 'adapter_fallback',
      hasSecret: false,
      maskedPreview: '',
      probeStatus: 'fallback_active',
      probeDetail: 'unset',
      probedAt: null,
    }])
    assert.equal(noCmdReport.prodFailFastSkipped, true)
    assert.equal(noCmdReport.prodFailFastVerified, false, 'skipped start command must NOT claim prodFailFastVerified=true')

    const slowBootDir = join(ws, 'slow-boot')
    mkdirSync(join(slowBootDir, 'src'), { recursive: true })
    writeFileSync(join(slowBootDir, 'src', 'server.mjs'), 'setTimeout(() => process.exit(0), 6000);\n')
    const slowRes = await verifyProductionFailFast(slowBootDir, `${process.execPath} src/server.mjs`, ['DATABASE_URL'], 600)
    assert.equal(slowRes.ok, false, 'slow boot hitting timeout without Fail-Fast exit must fail-closed')
    assert.equal(slowRes.skipped, false)

    // 4. Hardened Chrome CDP Craft Gate (4.5:1 on span/input, .ds-card depth>2, full innerText expect)
    const craftHtml = [
      '<!doctype html><html><head><style>',
      'body{background:#fff;color:#111;font-family:sans-serif}',
      '.ds-card{border:1px solid #d0d7de;padding:8px;margin:4px}',
      '.subtle-span{color:#888888;font-size:13px}',
      '.bad-input{color:#94a3b8;background:#fff;border:1px solid #ccc}',
      '.sm-primary{background:#1d4ed8;color:#fff;padding:6px 12px;border:none}',
      '</style></head><body>',
      '<div class="ds-card"><div class="ds-card"><div class="ds-card"><span class="subtle-span">Too faint text</span></div></div></div>',
      '<input class="bad-input" value="Low contrast input" />',
      '<div class="modal-foot"><button class="sm-primary">Save</button><button class="sm-primary">Publish</button></div>',
      `<p>${'padding '.repeat(90)} TAIL_SENTINEL_V56</p>`,
      '</body></html>',
    ].join('')
    const craftSrv = createServer((_, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(craftHtml)
    })
    await new Promise<void>(r => craftSrv.listen(0, '127.0.0.1', () => r()))
    try {
      const cUrl = `http://127.0.0.1:${(craftSrv.address() as { port: number }).port}/`
      const craft = await runDesignCraftGate(cUrl, { requireCdp: true })
      assert.equal(craft.ok, false)
      assert.ok(craft.lowContrastHits.some(h => h.includes('span') || h.includes('input')), `must catch <4.5:1 contrast on span/input, got: ${JSON.stringify(craft)}`)
      assert.ok(craft.buttonCraftHits.some(h => h.includes('实心主按钮')), `must catch duplicate .sm-primary in .modal-foot, got: ${JSON.stringify(craft)}`)
      assert.ok(craft.structuralSlopHits.some(h => h.includes('嵌套达 3 层')), `must catch nested .ds-card with padding 8px, got: ${JSON.stringify(craft)}`)
      const fullExpectSmoke = await runBrowserRuntimeSmoke(cUrl, {
        enforceDesignCraft: false,
        requireCdp: true,
        expect: ['TAIL_SENTINEL_V56'],
      })
      assert.equal(fullExpectSmoke.mode, 'chrome-cdp')
      assert.equal(fullExpectSmoke.ok, true, `full document.body.innerText should match expect beyond 400 chars: ${fullExpectSmoke.error || ''}`)
    } finally {
      await new Promise<void>(r => craftSrv.close(() => r()))
    }
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})
