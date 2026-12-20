import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Input } from './contracts.ts'

export interface DemoSeedStore {
  getProject(id: string): { rootDirectory?: string | null } | undefined
  companyOverview(): { employees: unknown[]; roles: unknown[] }
  companyCommand(kind: string, commandId: string, args: Input): unknown
  saveOwnerPreference(args: { category?: string; title: string; body: string; source?: string; pinned?: boolean }): unknown
  saveEmployeeMemory(memberId: string, args: { kind?: string; title: string; body: string; pinned?: boolean }): unknown
  saveEmployeeKnowledge(memberId: string, args: { kind?: string; title: string; content: string }): unknown
  issueProject(commandId: string, args: Input): { issueId?: string | number }
  bindRepository(args: Input): unknown
  saveUIPrototype(args: { projectId: string; themeId?: string; title: string; summary?: string; html: string }): { id: string }
}

export const DEMO_PROJECT_ID = 'demo-support-copilot'
export const DEMO_ISSUE_ID = 'issue-demo-copilot-v1'

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function runGit(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

function createDemoRepoOnDisk(repoDir: string): { canonicalDir: string; commit1: string; commit2: string; commit3: string; test1Sha: string } {
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  mkdirSync(join(repoDir, 'public'), { recursive: true })
  mkdirSync(join(repoDir, 'test'), { recursive: true })
  mkdirSync(join(repoDir, 'docs'), { recursive: true })
  const canonical = realpathSync(repoDir)

  if (existsSync(join(canonical, '.git'))) {
    try {
      const head = runGit(canonical, 'rev-parse', 'HEAD')
      const c2 = runGit(canonical, 'rev-parse', 'HEAD~1')
      const c1 = runGit(canonical, 'rev-parse', 'HEAD~2')
      return { canonicalDir: canonical, commit1: c1, commit2: c2, commit3: head, test1Sha: sha256('demo') }
    } catch {
      // Fall through if partially initialized
    }
  } else {
    runGit(canonical, 'init', '-b', 'main')
  }

  // Commit 1: Repository instructions & design spec foundation
  writeFileSync(join(canonical, 'AGENTS.md'), [
    '# Repository Engineering Rules (Auto-Inherited by Bench Studio)',
    '',
    '1. Zero external runtime dependencies: use native Node.js 22 (`node:http`, `node:sqlite`, `node:test`).',
    '2. Never fall back silently to fake arrays when `DATABASE_URL` or `WEBHOOK_SECRET` is missing — always surface explicit `executionMode` (`real` vs `external_sandbox`) and fail fast under `NODE_ENV=production`.',
    '3. Keep test contract files under `test/` unmodified during build slices; QA anchors lock SHA-256 digests after M2.',
  ].join('\n') + '\n')

  writeFileSync(join(canonical, 'README.md'), [
    '# Support Copilot (Bench Studio Showcase)',
    '',
    'Reference multi-slice customer support workbench generated & verified by Bench Studio.',
    '',
    '```bash',
    'node --test test/*.test.mjs',
    '```',
  ].join('\n') + '\n')

  writeFileSync(join(canonical, 'DESIGN.md'), [
    '# Design System Contract',
    '- Skin: crisp-saas (Flat Tonal Hierarchy, zero Russian-doll nested cards)',
    '- Primary Accent: #1D4ED8 · Ink contrast >= 4.7:1 · Strict CSP (zero inline styles)',
  ].join('\n') + '\n')

  writeFileSync(join(canonical, 'docs', '02-design.md'), [
    '# Technical Architecture Design (SDD)',
    '',
    '## Bounded Contexts',
    '- `src/server.mjs`: HTTP API router & SSE stream',
    '- `src/anti-mock.mjs`: Explicit `executionMode` & production fail-fast guard',
    '- `public/index.html`: Split-pane operator desk',
  ].join('\n') + '\n')

  const t1Content = [
    "import assert from 'node:assert/strict'",
    "import test from 'node:test'",
    "import { evaluateHandoffRisk } from '../src/server.mjs'",
    '',
    "test('S1: classifies high-risk refund & payment requests accurately', () => {",
    "  assert.equal(evaluateHandoffRisk('I want an immediate refund for order #9012').escalate, true)",
    "  assert.equal(evaluateHandoffRisk('How do I reset my password?').escalate, false)",
    '})',
  ].join('\n') + '\n'
  writeFileSync(join(canonical, 'test', 'slice-01.test.mjs'), t1Content)

  writeFileSync(join(canonical, 'src', 'server.mjs'), [
    "import { createServer } from 'node:http'",
    '',
    'const HIGH_RISK_RX = /(refund|chargeback|fraud|invoice|legal)/i',
    '',
    'export function evaluateHandoffRisk(message) {',
    '  const text = String(message || "").trim()',
    '  const escalate = HIGH_RISK_RX.test(text)',
    '  return {',
    '    escalate,',
    "    reason: escalate ? 'financial_or_risk_policy' : 'standard_kb_eligible',",
    '  }',
    '}',
    '',
    'export function createApp() {',
    '  return createServer((req, res) => {',
    "    res.setHeader('Content-Type', 'application/json')",
    "    if (req.url === '/api/health') return res.end(JSON.stringify({ ok: true }))",
    '    res.statusCode = 404',
    "    res.end(JSON.stringify({ error: 'Not Found' }))",
    '  })',
    '}',
  ].join('\n') + '\n')

  runGit(canonical, 'add', '-A')
  runGit(canonical, '-c', 'user.name=Bench Demo', '-c', 'user.email=demo@bench.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'M1: design contract & M2 locked QA anchor')
  const commit1 = runGit(canonical, 'rev-parse', 'HEAD')

  // Commit 2: Anti-mock ledger + provenance module
  writeFileSync(join(canonical, 'src', 'anti-mock.mjs'), [
    'export function resolveBillingChannel() {',
    '  const key = process.env.STRIPE_API_KEY?.trim() || ""',
    '  if (!key) {',
    '    return {',
    "      executionMode: 'sandbox_stub',",
    "      scope: 'external_sandbox',",
    '      isMock: true,',
    "      provider: 'stripe_sandbox_ledger',",
    '    }',
    '  }',
    '  return {',
    "    executionMode: 'real_api',",
    "    scope: 'real',",
    '    isMock: false,',
    "    provider: 'stripe_live',",
    '  }',
    '}',
  ].join('\n') + '\n')

  writeFileSync(join(canonical, 'test', 'slice-02.test.mjs'), [
    "import assert from 'node:assert/strict'",
    "import test from 'node:test'",
    "import { resolveBillingChannel } from '../src/anti-mock.mjs'",
    '',
    "test('S2: never masks missing STRIPE_API_KEY as real_api', () => {",
    '  const prev = process.env.STRIPE_API_KEY',
    '  delete process.env.STRIPE_API_KEY',
    '  try {',
    '    const ch = resolveBillingChannel()',
    "    assert.equal(ch.executionMode, 'sandbox_stub')",
    '    assert.equal(ch.isMock, true)',
    '  } finally {',
    '    if (prev !== undefined) process.env.STRIPE_API_KEY = prev',
    '  }',
    '})',
  ].join('\n') + '\n')

  runGit(canonical, 'add', '-A')
  runGit(canonical, '-c', 'user.name=Bench Demo', '-c', 'user.email=demo@bench.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'US1: add anti-mock billing channel & explicit provenance guard')
  const commit2 = runGit(canonical, 'rev-parse', 'HEAD')

  // Commit 3: Upgrade server.mjs + operator UI portal (rich diff between commit2 and commit3)
  writeFileSync(join(canonical, 'src', 'server.mjs'), [
    "import { createServer } from 'node:http'",
    "import { resolveBillingChannel } from './anti-mock.mjs'",
    '',
    'const HIGH_RISK_RX = /(refund|chargeback|fraud|invoice|legal|cancel)/i',
    'const SEED_TICKETS = [',
    "  { id: 'TK-101', customer: 'Acme Cloud', topic: 'SSO SAML metadata refresh', confidence: 0.94, status: 'auto_resolved' },",
    "  { id: 'TK-102', customer: 'Northstar AI', topic: 'Request annual invoice #INV-882', confidence: 0.41, status: 'handoff_queued' },",
    ']',
    '',
    'export function evaluateHandoffRisk(message) {',
    '  const text = String(message || "").trim()',
    '  const escalate = HIGH_RISK_RX.test(text)',
    '  return {',
    '    escalate,',
    "    reason: escalate ? 'financial_or_risk_policy' : 'standard_kb_eligible',",
    '    slaMinutes: escalate ? 5 : 30,',
    '  }',
    '}',
    '',
    'export function createApp() {',
    '  return createServer((req, res) => {',
    "    res.setHeader('Content-Type', 'application/json')",
    "    if (req.url === '/api/health') return res.end(JSON.stringify({ ok: true, billing: resolveBillingChannel() }))",
    "    if (req.url === '/api/tickets') return res.end(JSON.stringify({ items: SEED_TICKETS, billing: resolveBillingChannel() }))",
    '    res.statusCode = 404',
    "    res.end(JSON.stringify({ error: 'Not Found' }))",
    '  })',
    '}',
  ].join('\n') + '\n')

  writeFileSync(join(canonical, 'public', 'index.html'), [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><title>Support Copilot</title></head>',
    '<body>',
    '  <header data-portal="workbench"><strong>Support Copilot Desk</strong></header>',
    '  <main id="tickets">Queue ready: TK-101 (Auto), TK-102 (Handoff SLA 5m)</main>',
    '</body></html>',
  ].join('\n') + '\n')

  runGit(canonical, 'add', '-A')
  runGit(canonical, '-c', 'user.name=Bench Demo', '-c', 'user.email=demo@bench.local', '-c', 'commit.gpgsign=false', 'commit', '-m', 'US2: add ticket queue API, risk SLA & operator portal')
  const commit3 = runGit(canonical, 'rev-parse', 'HEAD')

  return { canonicalDir: canonical, commit1, commit2, commit3, test1Sha: sha256(t1Content) }
}

export function ensureDemoProjectSeeded(
  store: DemoSeedStore,
  db: DatabaseSync,
  demoRootParent: string,
): { projectId: string; alreadyExisted: boolean; repoDir: string } {
  const existing = store.getProject(DEMO_PROJECT_ID)
  if (existing) {
    return {
      projectId: DEMO_PROJECT_ID,
      alreadyExisted: true,
      repoDir: existing.rootDirectory || '',
    }
  }

  const repoPath = join(demoRootParent, 'demo-workspaces', 'support-copilot')
  const { canonicalDir, commit1, commit2, commit3, test1Sha } = createDemoRepoOnDisk(repoPath)

  let overview = store.companyOverview()
  let employeesList = overview.employees as { id: string; role_id: string; revision: number }[]
  if (!employeesList.length) {
    const starterRoster: [string, string, string, string, 'intern' | 'partner' | 'principal', boolean][] = [
      ['emp-demo-maya', 'Maya', 'product', 'PRD Structuring · Competitor Teardown · Gate 0 Clarification', 'principal', true],
      ['emp-demo-noah', 'Noah', 'pm', 'Vertical Slicing · Milestones · Risk Prioritization', 'partner', false],
      ['emp-demo-ethan', 'Ethan', 'engineering', 'Node.js 22 Zero-Dep Architecture · Anti-Mock Ledger · Slice Delivery', 'partner', false],
      ['emp-demo-claire', 'Claire', 'qa', 'Locked QA Contract Suites · Chrome CDP · Cold-Start Audit', 'principal', false],
      ['emp-demo-sora', 'Sora', 'design', 'Geist/Linear UI Prototypes · 4-View Architecture Sandbox · Craft Gate', 'partner', false],
    ]
    for (const [eid, ename, erole, espec, eLevel, eWeb] of starterRoster) {
      store.companyCommand('companyEmployee', `demo-hire-${eid}`, {
        id: eid,
        name: ename,
        roleId: erole,
        concurrency: 2,
        expected: 0,
        specialty: espec,
        autonomyLevel: eLevel,
        webAccess: eWeb,
      })
    }
    try {
      store.saveOwnerPreference({
        category: 'engineering',
        title: 'Strict Zero-Dep & Explicit Sandbox Provenance',
        body: 'Keep zero runtime dependencies in Node 22 ESM and declare any missing external API credentials explicitly in mock_ledger.',
        source: 'Demo Showcase Preset',
        pinned: true,
      })
      store.saveEmployeeMemory('emp-demo-maya', {
        kind: 'preference',
        title: 'Force Gate 0 Clarification Before PRD',
        body: 'Always resolve high-leverage risk boundaries (refunds/SLA/cost caps) before locking V1 scope.',
        pinned: true,
      })
      store.saveEmployeeKnowledge('emp-demo-maya', {
        kind: 'checklist',
        title: 'EARS & Competitor Differentiation Checklist',
        content: '1. Map every V1 must-have to testable EARS clauses.\n2. Document explicit non-goals for Wave 2.',
      })
      store.saveEmployeeMemory('emp-demo-ethan', {
        kind: 'lesson',
        title: 'Fail-Fast Guard Under NODE_ENV=production',
        body: 'Never return silent empty arrays when DATABASE_URL or STRIPE_API_KEY is missing in production.',
        pinned: true,
      })
      store.saveEmployeeKnowledge('emp-demo-ethan', {
        kind: 'playbook',
        title: 'Node 22 Surgical Edit & Checkpoint SOP',
        content: 'Use repo_map first, apply_patch for multi-hunk edits, and verify diagnostics before submit_deliverable.',
      })
      store.saveEmployeeMemory('emp-demo-claire', {
        kind: 'skill',
        title: 'SHA-256 Anchor Verification Before Final Pass',
        body: 'Verify M2 test contracts remain untouched and run Chrome CDP + zero-key cold start.',
        pinned: true,
      })
      store.saveEmployeeKnowledge('emp-demo-claire', {
        kind: 'checklist',
        title: 'Cold-Start Independent QA Verification',
        content: 'Audit antiStub, mock_ledger mode flags, and zero console/HTTP errors via headless CDP.',
      })
      store.saveEmployeeMemory('emp-demo-sora', {
        kind: 'style',
        title: 'Crisp Flat Tonal UI (No AI Gradient Slop)',
        body: 'Enforce >=4.5:1 text contrast, monospace metrics, and zero nested Russian-doll containers.',
        pinned: true,
      })
    } catch { /* ignore if already seeded */ }
    overview = store.companyOverview()
    employeesList = overview.employees as { id: string; role_id: string; revision: number }[]
  }

  const empBindings = employeesList.map(emp => {
    const r = (overview.roles as { id: string; version: number }[]).find(role => role.id === emp.role_id)
    return { id: emp.id, revision: emp.revision, roleVersion: r?.version ?? 1 }
  })

  const issueRes = store.issueProject('demo-seed-issue-v1', {
    projectId: DEMO_PROJECT_ID,
    name: 'Support Copilot (Demo)',
    rootDirectory: canonicalDir,
    sourceDirectories: [canonicalDir],
    goal: 'Build a trustworthy AI Support Copilot with confidence-gated RAG, SLA human handoff packets, an explicit external sandbox ledger (zero silent mocks), and dual Web + Operator consoles.',
    employees: empBindings as unknown as Input,
    autoInitRepo: false,
    autoPipeline: false,
  })
  const issueId = String(issueRes.issueId ?? DEMO_ISSUE_ID)

  store.bindRepository({
    commandId: 'demo-seed-repo-v1',
    projectId: DEMO_PROJECT_ID,
    repoId: 'app',
    expectedRevision: 0,
    directory: canonicalDir,
    baselineBranch: 'main',
  })

  // 1. Confirmed Gate 0 Clarification
  db.prepare(`INSERT OR REPLACE INTO prd_clarifications(id, project_id, issue_id, state, analysis_summary, questions_json, answers_json, custom_notes, confirmed_facts_json)
    VALUES (?, ?, ?, 'confirmed', ?, ?, ?, ?, ?)`).run(
    'cl-demo-v1',
    DEMO_PROJECT_ID,
    issueId,
    'Aligned V1 around deterministic RAG refusal + structured SLA handoff + explicit billing sandbox disclosure.',
    JSON.stringify([
      { id: 'q_scale', title: 'Expected Daily Volume', options: [{ value: 'mvp', label: 'MVP (1k–5k tickets/day)' }] },
      { id: 'q_handoff', title: 'High-Risk Intent Policy', options: [{ value: 'strict', label: 'Force immediate agent handoff on refund/billing/legal' }] },
    ]),
    JSON.stringify({ q_scale: 'mvp', q_handoff: 'strict' }),
    'Never fake live Stripe billing checks when STRIPE_API_KEY is unset.',
    JSON.stringify([
      'V1 ships single-channel Web widget + Operator Handoff Desk',
      'Confidence < 0.72 or financial keywords force structured human handoff',
      'All external billing/CRM adapters register explicit executionMode in mock_ledger',
    ]),
  )

  // 2. V1 Capabilities Blueprint
  const caps = [
    ['CAP-01', 'frontend', 'core', 'Confidence-Gated RAG Answer', 'Cited KB answer with strict refusal below threshold 0.72', 'L0', 'inline', 'v1_must'],
    ['CAP-02', 'frontend', 'action_modal', 'Refund / Chargeback Instant Handoff', 'Immediate escalation + SLA countdown + context packet', 'L2', 'modal', 'v1_must'],
    ['CAP-03', 'workbench', 'core', 'Operator Claim & Handoff Queue', 'Optimistic lock claim preventing double-handling across agents', 'L1', 'inline', 'v1_must'],
    ['CAP-04', 'platform', 'edge_governance', 'Anti-Mock Billing & DB Guard', 'Explicit sandbox_stub provenance + production fail-fast', 'L2', 'inline', 'v1_must'],
  ]
  for (const [code, portal, dim, title, desc, risk, uiMode, tier] of caps) {
    db.prepare(`INSERT OR REPLACE INTO project_capabilities(id, project_id, code, portal, dimension, title, description, risk_level, ui_mode, tier, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo')`).run(`cap-${code}`, DEMO_PROJECT_ID, code, portal, dim, title, desc, risk, uiMode, tier)
  }

  // 3. Architecture Profile + Dynamic Clarifications + L1-L4 Master Flow Sandbox
  const masterFlow = {
    title: 'Support Copilot L1–L4 Execution & Governance Topology',
    lanes: [
      { id: 'L1', name: 'L1 Portals', sub: 'UI & Entry', role: 'user' },
      { id: 'L2', name: 'L2 Guard', sub: 'Auth & Risk', role: 'agent' },
      { id: 'L3', name: 'L3 Domain', sub: 'Node 22 ESM', role: 'ai' },
      { id: 'L4', name: 'L4 Infra', sub: 'Anti-Mock', role: 'system' },
    ],
    nodes: [
      { id: 'N1', lane: 'L1', title: 'Customer Widget', kind: 'start', subtitle: 'Chat · Voice · Citations', codeDir: 'public/index.html', latencyMs: 18, capabilities: ['CAP-01'] },
      { id: 'N2', lane: 'L1', title: 'Operator Handoff Desk', kind: 'action', subtitle: 'Queue · Claim · SLA', codeDir: 'public/index.html', latencyMs: 22, capabilities: ['CAP-03'] },
      { id: 'N3', lane: 'L2', title: 'Policy & Risk Guard', kind: 'decision', subtitle: 'Refund/Fraud Force Escalate', codeDir: 'src/server.mjs', apis: ['GET /api/tickets'], latencyMs: 12, capabilities: ['CAP-02'] },
      { id: 'N4', lane: 'L3', title: 'RAG Retrieval Engine', kind: 'action', subtitle: 'Hybrid BM25 + Confidence Gate', codeDir: 'src/server.mjs', latencyMs: 110, capabilities: ['CAP-01'] },
      { id: 'N5', lane: 'L3', title: 'SLA Handoff Router', kind: 'handoff', subtitle: 'Optimistic Lock + Summary', codeDir: 'src/server.mjs', latencyMs: 35, capabilities: ['CAP-03'] },
      { id: 'N6', lane: 'L4', title: 'Anti-Mock Billing Adapter', kind: 'end', subtitle: 'Real Stripe or Explicit Sandbox', codeDir: 'src/anti-mock.mjs', apis: ['GET /api/health'], latencyMs: 24, capabilities: ['CAP-04'] },
    ],
    edges: [
      { from: 'N1', to: 'N3', kind: 'sync', label: 'HTTPS' },
      { from: 'N2', to: 'N3', kind: 'sync', label: 'Claim' },
      { from: 'N3', to: 'N4', kind: 'sync', label: 'Standard' },
      { from: 'N3', to: 'N5', kind: 'fallback', label: 'SLA <5m' },
      { from: 'N5', to: 'N6', kind: 'sync', label: 'Provenance' },
    ],
  }

  db.prepare(`INSERT OR REPLACE INTO project_architecture_profiles(project_id, scale_tier, qps_hint, deploy_mode, specialists, adr_summary, arch_choices_json)
    VALUES (?, 'mvp', '50–200 QPS', 'saas', '[]', ?, ?)`).run(
    DEMO_PROJECT_ID,
    'Zero-dep Node 22 modular monolith with explicit Anti-Mock ledger and SHA-256 QA contract anchors.',
    JSON.stringify({
      backend_lang: 'node22_zero_dep',
      deploy_mode: 'docker_single',
      data_storage: 'sqlite_fts5',
      data_vector: 'sqlite_fts5',
      realtime_channel: 'sse_stream',
      realtime_proto: 'sse_plus_ws',
      ai_provider: 'cloud_multi_fallback',
      llm_strategy: 'cloud_multi_fallback',
      anti_mock_policy: 'explicit_sandbox_ledger',
    }),
  )

  db.prepare(`INSERT OR REPLACE INTO arch_clarifications(id, project_id, issue_id, focus, state, questions_json, master_flow_json, answers_json, confirmed_facts_json)
    VALUES (?, ?, ?, 'mvp-topology', 'confirmed', ?, ?, ?, ?)`).run(
    'arch-cl-demo-v1',
    DEMO_PROJECT_ID,
    issueId,
    JSON.stringify([
      {
        key: 'backend_lang',
        title: '1. Core Backend Runtime',
        scope: 'foundation',
        category: 'Runtime',
        whyItMatters: 'Determines SSE streaming efficiency, dependency footprint, and test isolation.',
        options: [{
          value: 'node22_zero_dep',
          label: 'Node.js 22 Zero-Dep ESM (node:http + node:sqlite)',
          stackTag: 'Node 22 ESM',
          recommended: true,
          pros: 'Zero npm runtime bloat, native SQLite WAL, instant isolated test spawning',
          tradeoff: 'CPU-heavy embeddings should call external vector/LLM gateway',
          implImpact: 'Modular src/routes-*.mjs + single src/server.mjs entry',
          latencyHint: 'Gateway overhead ~4ms',
          costHint: 'Lowest TCO (MVP ready)',
        }],
      },
      {
        key: 'deploy_mode',
        title: '2. Deployment Topology',
        scope: 'foundation',
        category: 'Infra',
        whyItMatters: 'Controls horizontal scaling, local dev parity, and container footprint.',
        options: [{
          value: 'docker_single',
          label: 'Single Container + Local Worktree Parity',
          stackTag: 'Single Docker',
          recommended: true,
          pros: '1-command local reproduce and production container parity',
          tradeoff: 'Split worker queues later when exceeding 500 concurrent SSE rooms',
          implImpact: 'Stateless HTTP layer + WAL file volume mount',
          latencyHint: 'Cold start < 400ms',
          costHint: '$12/mo baseline VPS',
        }],
      },
      {
        key: 'data_layer',
        title: '3. Knowledge Retrieval & State Store',
        scope: 'foundation',
        category: 'Storage',
        whyItMatters: 'Drives RAG precision, optimistic claim locking, and citation latency.',
        options: [{
          value: 'sqlite_fts5',
          label: 'SQLite WAL + FTS5 Hybrid Index',
          stackTag: 'SQLite FTS5',
          recommended: true,
          pros: 'Zero separate DB process needed, sub-5ms BM25 retrieval + ACID transactions',
          tradeoff: 'Migrate to pgvector when indexing > 2M embeddings',
          implImpact: 'Immediate optimistic lock (`UPDATE ... WHERE version=?`) on ticket claim',
          latencyHint: 'Query < 6ms',
          costHint: '$0 local / embedded',
        }],
      },
      {
        key: 'anti_mock_policy',
        title: '4. External Billing & Fail-Fast Provenance (P13)',
        scope: 'domain',
        category: 'Governance',
        whyItMatters: 'Prevents AI agents from faking live Stripe/CRM success during local tests.',
        options: [{
          value: 'explicit_sandbox_ledger',
          label: 'Explicit mock_ledger + NODE_ENV=production Fail-Fast',
          stackTag: 'Anti-Mock Guard',
          recommended: true,
          pros: 'Surfaces every stubbed provider openly and promotes F-03 only after real hot-bind',
          tradeoff: 'Requires configuring env secret before production release sync',
          implImpact: 'src/anti-mock.mjs reports scope: external_sandbox until STRIPE_API_KEY bound',
          latencyHint: '0ms deterministic check',
          costHint: 'Zero silent prod incidents',
        }],
      },
    ]),
    JSON.stringify(masterFlow),
    JSON.stringify({
      backend_lang: 'node22_zero_dep',
      deploy_mode: 'docker_single',
      data_storage: 'sqlite_fts5',
      data_layer: 'sqlite_fts5',
      anti_mock_policy: 'explicit_sandbox_ledger',
    }),
    JSON.stringify(['N3 routes refund/fraud directly to N5 SLA handoff', 'N6 enforces explicit sandbox_stub provenance']),
  )

  // 4. Proposal + Prototype + Artifacts
  const protoHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;margin:24px;background:#f6f8fa;color:#111827}h2{margin:0 0 12px}.card{background:#fff;border:1px solid #dce2ec;border-radius:10px;padding:16px;margin-bottom:12px}.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;background:#eff4ff;color:#1d4ed8;font-weight:600}</style></head><body><h2>Support Copilot · Interactive Demo Prototype</h2><div class="card"><span class="badge">TK-101 · Auto Resolved</span><p><strong>Customer:</strong> SSO SAML metadata refresh — Confidence 0.94 (Cited KB #14)</p></div><div class="card"><span class="badge">TK-102 · Escalated (SLA 5m)</span><p><strong>Trigger:</strong> Invoice / refund intent detected by Policy Guard → Context packet attached.</p></div></body></html>'
  const proto = store.saveUIPrototype({
    projectId: DEMO_PROJECT_ID,
    themeId: 'crisp-saas',
    title: 'Support Copilot Dual-Portal Prototype',
    summary: 'Interactive customer widget & SLA operator queue preview.',
    html: protoHtml,
  })

  const prdMarkdown = '# Support Copilot · PRD v1.0\n\n## Core Value Chain\nAnswer confidently with KB citations, escalate immediately on high-risk billing/refund intents, and never disguise unconfigured sandbox stubs as live checks.\n\n## Acceptance Clauses\n- `F-01`: Health check exposes explicit billing provenance (`real_api` vs `sandbox_stub`).\n- `F-02`: Financial/refund keywords trigger deterministic SLA 5-minute handoff.\n- `F-03`: Unconfigured `STRIPE_API_KEY` fails fast under `NODE_ENV=production`.\n'

  const propSpec = {
    description: 'Support Copilot Demo (pre-seeded zero-key showcase)',
    rules: ['Zero silent mocks', 'SHA-256 locked QA tests'],
    scenarios: ['Customer asks for refund -> instant SLA escalation'],
    masterFlow,
    features: [
      { id: 'F-01', title: 'Health & Provenance Endpoint', acceptance: 'GET /api/health returns billing executionMode' },
      { id: 'F-02', title: 'High-Risk Intent Escalation', acceptance: 'Refund/invoice requests trigger escalate=true & slaMinutes=5' },
      { id: 'F-03', title: 'Anti-Mock Billing Guard', acceptance: 'Missing STRIPE_API_KEY explicitly sets isMock=true, never real_api' },
    ],
    milestones: [
      { id: 'M1', title: 'M1 · Design Contract Freeze', stageKind: 'design', goal: 'Freeze docs/02-design.md & API boundaries', ownedFiles: ['docs/02-design.md', 'DESIGN.md'] },
      { id: 'M2', title: 'M2 · Locked QA Test Suite', stageKind: 'qa_contract', goal: 'Author read-only QA contract tests locked via SHA-256', ownedFiles: ['test/slice-01.test.mjs'], cumulativeTestFiles: ['test/slice-01.test.mjs'] },
      { id: 'S1', title: 'US1 · Anti-Mock Billing Provenance', stageKind: 'build', storyCode: 'US1', sliceOrder: 1, goal: 'Implement explicit billing executionMode guard', ownedFiles: ['src/anti-mock.mjs'], cumulativeTestFiles: ['test/slice-01.test.mjs', 'test/slice-02.test.mjs'], archNodeTitles: ['Anti-Mock Billing Adapter'] },
      { id: 'S2', title: 'US2 · Ticket Queue & SLA Handoff Portal', stageKind: 'build', storyCode: 'US2', sliceOrder: 2, goal: 'Deliver ticket API, risk guard & Chrome CDP verified UI', ownedFiles: ['src/server.mjs', 'public/index.html'], cumulativeTestFiles: ['test/slice-01.test.mjs', 'test/slice-02.test.mjs'], archNodeTitles: ['Policy & Risk Guard', 'Operator Handoff Desk'] },
    ],
  }

  db.prepare(`INSERT OR REPLACE INTO proposals(id, project_id, issue_id, ordinal, expected_revision, digest, content, status)
    VALUES (?, ?, ?, 1, 1, ?, ?, 'approved')`).run(
    'prop-demo-v1',
    DEMO_PROJECT_ID,
    issueId,
    sha256(JSON.stringify(propSpec)),
    JSON.stringify(propSpec),
  )

  const architectureSummaryHtml = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>',
    'body{font-family:system-ui,sans-serif;margin:24px;background:#f8fafc;color:#0f172a}h2{margin:0 0 12px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.box{background:#fff;border:1px solid #dbe2ea;border-radius:8px;padding:12px}.lane{font-size:11px;font-weight:700;text-transform:uppercase;color:#1d4ed8;margin-bottom:4px}',
    '</style></head><body>',
    '<h2>4-View Architecture Blueprint · Support Copilot (Node 22 + SQLite FTS5)</h2>',
    '<div class="grid">',
    '<div class="box"><div class="lane">L1 · Channels</div><strong>Customer Widget + Operator Handoff Desk</strong><p>GET /api/tickets, GET /api/health (P15 Provenance)</p></div>',
    '<div class="box"><div class="lane">L3 · Domain & Guards</div><strong>RAG Guard & SLA Handoff Router</strong><p>src/server.mjs routes refund/fraud intents to SLA &lt;5m escalation</p></div>',
    '<div class="box"><div class="lane">L4 · Storage & Ledger</div><strong>SQLite WAL + FTS5 + Explicit Sandbox Ledger</strong><p>src/anti-mock.mjs reports executionMode=sandbox_stub unless STRIPE_API_KEY is hot-bound</p></div>',
    '<div class="box"><div class="lane">Governance · Quality Gates</div><strong>SHA-256 QA Lock + Fail-Fast</strong><p>NODE_ENV=production fail-fast guard verified on M2 locked tests</p></div>',
    '</div></body></html>',
  ].join('')

  const artifacts: [string, string, string, string, string][] = [
    ['01-prd', 'PRD v1.0 · Support Copilot', 'docs/01-prd.md', 'prd', prdMarkdown],
    ['01-prototype', 'Interactive Support Desk Prototype', 'docs/01-prototype.html', 'design', `<!-- prototype-id: ${proto.id} -->\n${protoHtml}`],
    ['02-adr', 'SDD & Architecture Decision Record', 'docs/02-design.md', 'design', '# Technical Architecture ADR\n\n- Stack: Zero-Dep Node 22 ESM + SQLite FTS5\n- Governance: SHA-256 QA Lock + Anti-Mock Ledger\n- Latency SLA: P95 <= 350ms\n'],
    ['02-architecture', '4-View Interactive Architecture Blueprint', 'docs/02-architecture.html', 'design', `<!-- architecture-blueprint: ${DEMO_PROJECT_ID} -->\n${architectureSummaryHtml}`],
    ['03-tasks', 'Vertical Story Slicing Plan', 'docs/03-tasks.md', 'doc', '# Vertical Story Slicing\n\n- M1 -> M2 (SHA-256 QA Lock) -> US1 -> US2\n'],
  ]
  for (const [stageId, title, path, kind, content] of artifacts) {
    db.prepare(`INSERT OR REPLACE INTO project_artifacts(project_id, issue_id, stage_id, title, path, kind, content, check_status, check_detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'passed', 'Verified Demo Artifact')`).run(
      DEMO_PROJECT_ID,
      issueId,
      stageId,
      title,
      path,
      kind,
      content,
    )
  }

  // 5. Pipeline + Features + Tasks + Runs (with realistic cache/cost/parallel attestation & commit SHAs for Diff & Revert!)
  db.prepare(`INSERT OR REPLACE INTO project_pipelines(project_id, issue_id, mode, stage, max_auto_repairs, preview_command, gate_mode, constitution)
    VALUES (?, ?, 'auto', 'released', 2, 'node src/server.mjs', 'standard', 'zero-dep-node22')`).run(
    DEMO_PROJECT_ID,
    issueId,
  )

  const feats: [string, string, string, string, string][] = [
    ['F-01', 'Health & Provenance Endpoint', 'GET /api/health returns billing executionMode', 'passing', 'Verified in US2 HTTP smoke + node:test'],
    ['F-02', 'High-Risk Intent Escalation', 'Refund/invoice requests trigger escalate=true & slaMinutes=5', 'passing', 'Verified via M2 locked QA anchor (test/slice-01.test.mjs)'],
    ['F-03', 'Anti-Mock Billing Guard', 'Missing STRIPE_API_KEY explicitly reports sandbox_stub, never real_api', 'mocked_pass', 'Stripe adapter running in declared external_sandbox mode (awaiting STRIPE_API_KEY hot-bind)'],
  ]
  for (const [fid, title, acceptance, status, evidence] of feats) {
    db.prepare(`INSERT OR REPLACE INTO project_features(project_id, issue_id, id, title, acceptance, status, evidence)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(DEMO_PROJECT_ID, issueId, fid, title, acceptance, status, evidence)
  }

  const demoMembers = db.prepare('SELECT id, name FROM members WHERE project_id=? ORDER BY id').all(DEMO_PROJECT_ID) as { id: string; name: string }[]
  const engMember = demoMembers.find(m => m.name === 'Ethan')?.id || demoMembers[0]?.id || 'engineering'
  const qaMember = demoMembers.find(m => m.name === 'Claire')?.id || demoMembers[1]?.id || engMember

  const runTasks: [string, string, string, string, string, string, string, number, number, Record<string, unknown>][] = [
    [
      'task-demo-m1', 'M1', 'M1 · Design Contract Freeze', 'design', engMember, commit1,
      'Design contract verified & peer-reviewed', 6, 42100,
      {
        llmAttestation: {
          callKind: 'real_remote_llm', endpointHost: 'api.deepseek.com', returnedModel: 'deepseek-chat',
          httpCalls: 6, promptTokens: 32400, completionTokens: 9700, totalTokens: 42100, cachedInputTokens: 21000,
          cacheHitRate: 64.8, estimatedCostUsd: 0.0142, parallelToolBatches: 2, parallelToolCalls: 6, elapsedMs: 6400,
        },
      },
    ],
    [
      'task-demo-m2', 'M2', 'M2 · Locked QA Contract Suite (SHA-256)', 'qa_contract', qaMember, commit1,
      `QA contract locked (SHA-256 ${test1Sha.slice(0, 12)})`, 5, 31800,
      {
        llmAttestation: {
          callKind: 'real_remote_llm', endpointHost: 'api.deepseek.com', returnedModel: 'deepseek-chat',
          httpCalls: 5, promptTokens: 24600, completionTokens: 7200, totalTokens: 31800, cachedInputTokens: 16200,
          cacheHitRate: 65.9, estimatedCostUsd: 0.0106, parallelToolBatches: 1, parallelToolCalls: 3, elapsedMs: 4900,
        },
      },
    ],
    [
      'task-demo-us1', 'S1', 'US1 · Anti-Mock Billing Provenance', 'build', engMember, commit2,
      'Anti-Stub clean · Prefix tests passing · Declared sandbox_stub ledger', 9, 68500,
      {
        targetMockLedger: {
          mockOrDegradedCount: 1,
          summary: 'Stripe payment adapter declared as external_sandbox (STRIPE_API_KEY unset)',
          declaredIntegrations: [{ id: 'stripe', label: 'Stripe Billing', mode: 'sandbox_stub', isMock: true, envKey: 'STRIPE_API_KEY' }],
        },
        llmAttestation: {
          callKind: 'real_remote_llm', endpointHost: 'api.deepseek.com', returnedModel: 'deepseek-chat',
          httpCalls: 9, promptTokens: 54000, completionTokens: 14500, totalTokens: 68500, cachedInputTokens: 39000,
          cacheHitRate: 72.2, estimatedCostUsd: 0.0228, parallelToolBatches: 3, parallelToolCalls: 10, elapsedMs: 9200,
        },
      },
    ],
    [
      'task-demo-us2', 'S2', 'US2 · Ticket Queue & SLA Handoff Portal', 'build', engMember, commit3,
      'All gates passed · Chrome CDP zero errors · QA anchor verified', 11, 89200,
      {
        targetMockLedger: {
          mockOrDegradedCount: 1,
          summary: 'Stripe payment adapter declared as external_sandbox (STRIPE_API_KEY unset)',
          declaredIntegrations: [{ id: 'stripe', label: 'Stripe Billing', mode: 'sandbox_stub', isMock: true, envKey: 'STRIPE_API_KEY' }],
        },
        llmAttestation: {
          callKind: 'real_remote_llm', endpointHost: 'api.deepseek.com', returnedModel: 'deepseek-chat',
          httpCalls: 11, promptTokens: 71200, completionTokens: 18000, totalTokens: 89200, cachedInputTokens: 51400,
          cacheHitRate: 72.2, estimatedCostUsd: 0.0273, parallelToolBatches: 4, parallelToolCalls: 13, elapsedMs: 11800,
        },
      },
    ],
  ]

  for (let idx = 0; idx < runTasks.length; idx++) {
    const [tid, msId, title, stageKind, memId, shaCommit, detail, stepsCount, tokensUsed, qr] = runTasks[idx]
    const prevCommit = idx <= 1 ? commit1 : idx === 2 ? commit1 : commit2
    db.prepare(`INSERT OR REPLACE INTO tasks(id, issue_id, repo_id, revision, generation, title, member_id, milestone_id, milestone_goal, stage_kind)
      VALUES (?, ?, 'app', 1, 1, ?, ?, ?, ?, ?)`).run(tid, issueId, title, memId, msId, title, stageKind)
    const runId = `run-${tid}`
    const snap = {
      projectId: DEMO_PROJECT_ID,
      taskId: tid,
      issueId,
      memberId: memId,
      repoId: 'app',
      directory: canonicalDir,
      baselineCommit: prevCommit,
      resumeCommit: prevCommit,
      model: 'deepseek-chat',
    }
    db.prepare(`INSERT OR REPLACE INTO work_runs(id, project_id, task_id, member_id, status, snapshot, workspace, commit_sha, resume_commit, detail, attempt, auto_accept, tokens_used, steps_count, quality_report)
      VALUES (?, ?, ?, ?, 'accepted', ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`).run(
      runId,
      DEMO_PROJECT_ID,
      tid,
      memId,
      JSON.stringify(snap),
      canonicalDir,
      shaCommit,
      prevCommit,
      detail,
      tokensUsed,
      stepsCount,
      JSON.stringify(qr),
    )
    db.prepare('UPDATE tasks SET current_run_id=NULL WHERE id=?').run(tid)
  }

  db.prepare(`INSERT OR REPLACE INTO stage_reviews(id, project_id, issue_id, stage_id, target_kind, target_id, reviewer_role, reviewer_name, verdict, summary, findings, created_at)
    VALUES (?, ?, ?, 'M1', 'design', 'run-task-demo-m1', 'qa', 'Claire', 'approved', ?, ?, CURRENT_TIMESTAMP)`).run(
    'rev-demo-claire-m1',
    DEMO_PROJECT_ID,
    issueId,
    'Verified M1 contracts enforce SHA-256 test anchors and explicit sandbox_stub billing disclosure.',
    JSON.stringify([{ severity: 'high', title: 'Stripe Sandbox Guard', detail: 'Confirmed STRIPE_API_KEY unset paths disclose sandbox_stub in /api/health.' }]),
  )
  db.prepare(`INSERT OR REPLACE INTO stage_reviews(id, project_id, issue_id, stage_id, target_kind, target_id, reviewer_role, reviewer_name, verdict, summary, findings, created_at)
    VALUES (?, ?, ?, '01-prd', 'proposal', 'prop-demo-v1', 'product', 'Maya', 'approved', ?, '[]', CURRENT_TIMESTAMP)`).run(
    'rev-demo-maya-prd',
    DEMO_PROJECT_ID,
    issueId,
    'All 4 V1 capabilities map 1:1 into M1–US2 slices and Gate 0 high-risk refund policy.',
  )

  const mayaEmp = demoMembers.find(m => m.name === 'Maya')
  const ethanEmp = demoMembers.find(m => m.name === 'Ethan')
  if (mayaEmp && ethanEmp) {
    db.prepare(`INSERT OR IGNORE INTO messages(id, project_id, member_id, body) VALUES (?, ?, ?, ?)`).run(
      'msg-demo-1',
      DEMO_PROJECT_ID,
      mayaEmp.id,
      'Align Gate 0 refund escalation threshold and hand off billing adapter guard to @Ethan for US1 implementation.',
    )
    db.prepare(`INSERT OR IGNORE INTO chat_replies(message_id, project_id, room, employee_id, member_id, name, model, state, snapshot, question, answer, actions)
      VALUES (?, ?, ?, ?, ?, 'Maya', 'deepseek-chat', 'done', ?, ?, ?, '[]')`).run(
      'msg-demo-1',
      DEMO_PROJECT_ID,
      `project:${DEMO_PROJECT_ID}`,
      'emp-demo-maya',
      mayaEmp.id,
      JSON.stringify({
        title: '产品经理 (Product)',
        tool_profile: 'readonly',
        autonomy_level: 'principal',
        routeReason: 'Product Gate 0 Clarification & Spec Ownership',
        contextCounts: { memories: 1, knowledge: 1, ownerPrefs: 1 },
      }),
      'Align Gate 0 refund escalation threshold and hand off billing adapter guard to @Ethan for US1 implementation.',
      'Locked threshold `0.72` for RAG escalation and capped refund intents to `5m` SLA. Handing off `src/anti-mock.mjs` provenance contract to `@Ethan` (`scoped_write`).\n\n↪ Handoff → @Ethan',
    )
    db.prepare(`INSERT OR IGNORE INTO messages(id, project_id, member_id, body) VALUES (?, ?, ?, ?)`).run(
      'msg-demo-2',
      DEMO_PROJECT_ID,
      ethanEmp.id,
      '__AGENT__:handoff:Ethan · Handoff from Maya · Anti-Mock Billing Adapter Done\nImplemented `src/anti-mock.mjs` (`sandbox_stub` explicitly disclosed on `/api/health` when `STRIPE_API_KEY` is unset; fail-fast under `NODE_ENV=production`). Triggered `@Claire` (`qa_verify`) for independent QA check.',
    )
  }

  db.prepare(`INSERT OR REPLACE INTO project_infra_bindings(project_id, env_key, category, label, target_engine, required_in_prod, provision_mode, probe_status, probe_detail)
    VALUES (?, 'STRIPE_API_KEY', 'external_api', 'Stripe Billing API', 'Stripe Sandbox Ledger', 1, 'adapter_fallback', 'fallback_active', 'Explicit sandbox_stub active — bind STRIPE_API_KEY to promote F-03')`).run(
    DEMO_PROJECT_ID,
  )

  db.prepare(`INSERT OR REPLACE INTO project_waves(project_id, issue_id, wave_number, title, theme, status, capability_codes_json, baseline_commit, released_commit)
    VALUES (?, ?, 1, 'Wave 1 · Core Handoff & Anti-Mock Guard', 'Customer widget + SLA handoff + explicit provenance', 'released', '["CAP-01","CAP-02","CAP-03","CAP-04"]', ?, ?)`).run(
    DEMO_PROJECT_ID,
    issueId,
    commit1,
    commit3,
  )
  db.prepare(`INSERT OR REPLACE INTO project_waves(project_id, issue_id, wave_number, title, theme, status, capability_codes_json)
    VALUES (?, ?, 2, 'Wave 2 · Multi-Channel & Live Billing Hot-Bind', 'Webhook channels + production Stripe hot-bind', 'planned', '[]')`).run(
    DEMO_PROJECT_ID,
    issueId,
  )

  return { projectId: DEMO_PROJECT_ID, alreadyExisted: false, repoDir: canonicalDir }
}
