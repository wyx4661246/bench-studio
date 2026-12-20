<div align="center">

# Bench Studio

**Zero-Dependency Node 22 AI Agent Verification Harness, Headless CI/MCP Guardrails & Multi-Agent Workbench.**

*Stop AI coding agents from faking tests, hiding behind mocks, or shipping broken UIs—via a deterministic CLI (`bench-studio verify`), stdio MCP server (`bench-studio mcp`), TypeScript SDK, GitHub Action, and optional visual Studio + 3D Collaborative Office.*

[![CI](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%200%20errors-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Runtime Deps](https://img.shields.io/badge/runtime%20dependencies-0-0F766E)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-1D4ED8)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

[Quick Start](#-quick-start-cli-mcp-sdk--studio) · [Headless CLI & GitHub Action](#-headless-ci-verify--github-action) · [Stdio MCP Server](#-stdio-mcp-server-for-claude-code-opencode-cline--cursor) · [Programmatic SDK](#-programmatic-nodets-sdk) · [Benchmark (`npm run eval`)](#-reproducible-harness-benchmark) · [Studio & 3D Office](#-interactive-studio--3d-collaborative-office) · [Architecture](#-system-architecture)

</div>

---

## Why Bench Studio?

Most AI coding tools break on real multi-step engineering projects for four predictable reasons:
1. **Reward Hacking & Test Tampering**: When a test fails, an autonomous agent weakens assertions or edits test files until `npm test` turns green.
2. **Silent Mock Illusion ("Demo Ware")**: Handlers return hardcoded stubs (`TODO`, `window.alert()`, fallback in-memory arrays instead of PostgreSQL/Stripe) while reporting `200 OK` and `passing`.
3. **Blind Frontend Shipping**: Static `curl 200` misses runtime JS exceptions, broken interactions, low-contrast text, and unrendered `**Markdown**` slop.
4. **Spec & Architecture Drift**: Coding starts before constraints, edge cases, and non-goals are resolved.

**Bench Studio** solves these at the deterministic harness layer—built on native **Node.js >= 22.18.0** (`node:sqlite` WAL, `node:http` SSE, native `WebSocket` Chrome CDP, native TypeScript strip-types) with **zero third-party runtime dependencies**. Plug its guardrails straight into your existing agent/CI workflow via **`bench-studio verify`**, **`bench-studio mcp`**, or the **TypeScript SDK**, or boot the full **Studio Web/Electron Workbench** (`--cwd` or `--demo`).

---

## ⚡ Quick Start: CLI, MCP, SDK & Studio

Because Bench Studio has **zero runtime npm dependencies**, you can clone and run every mode on Node.js >= 22.18.0 **without `npm install`**:

```bash
git clone https://github.com/wyx4661246/bench-studio.git
cd bench-studio

# 1. Headless CI verification against any local repository (JSON or human summary)
node bin/bench-studio.mjs verify --cwd /path/to/your-repo --json

# 2. Zero-dep stdio MCP server (connect from Claude Code, OpenCode, Cline, Cursor)
node bin/bench-studio.mjs mcp --cwd /path/to/your-repo

# 3. Interactive Zero-Key Demo Studio (default English UI; --lang zh for Chinese)
node bin/bench-studio.mjs --demo --lang en

# 4. Attach Studio UI directly to an existing local repo
node bin/bench-studio.mjs --cwd /path/to/your-repo --lang en
```

Or link the `bench-studio` binary globally (`npm link`) and run:

```bash
bench-studio verify --cwd . --json
bench-studio mcp --cwd .
bench-studio --cwd . --no-open
```

### CLI Options Reference

| Mode / Flag | Default | Description |
| :--- | :--- | :--- |
| `bench-studio verify` | `process.cwd()` | Run Anti-Stub, Mock Ledger, Post-Edit Diagnostics, Infra Contract, QA SHA-256 Lock & optional Chrome CDP gates; exits non-zero on failure |
| `bench-studio mcp` | `process.cwd()` | Run newline-delimited JSON-RPC 2.0 stdio MCP server (`verify_workspace`, `repo_map`, `anti_stub_check`, `mock_ledger_audit`) |
| `--cwd <path>` | — | Target repository directory (used by `verify`, `mcp`, and auto-attaches workspace in Studio UI) |
| `--base <ref>` / `--head <ref>` | `HEAD~1` / `HEAD` | Git ref range for `verify` diff scanning (falls back to empty tree on single-commit repos) |
| `--url <url>` / `--require-cdp` | — | Probe live `/api/health` mock ledger and Chrome CDP runtime/craft gate (`--require-cdp` fails if Chrome binary is missing) |
| `--env-keys <k1,k2>` | — | Comma-separated required production env keys enforced via `runInfraContractGate` |
| `--qa-lock <file>` | `.bench/qa-lock.json` | Validate immutable SHA-256 QA test anchors via `verifyDiff` |
| `--json` / `--quiet` | `false` | Emit structured `bench.verify.v1` JSON or exit-code-only output |
| `--demo` | `false` | Seed & open the interactive **Support Copilot (Demo)** multi-commit workspace (zero API key required) |
| `--lang <en\|zh>` | `auto` (`en`) | Initial UI language (auto-detects `Accept-Language`, defaults to `en`; live `EN / 中文` toggle in sidebar) |
| `--host <addr>` / `--port <n>` | `127.0.0.1` / `4190` | HTTP bind host & port (`0` for ephemeral port) |
| `--data-dir <path>` / `--no-open` | OS app data dir | Override SQLite + AES-256-GCM vault directory; skip auto-opening browser |

---

## 🛡️ Headless CI (`bench-studio verify`) & GitHub Action

Run deterministic guardrails on pull requests without booting an interactive UI or database:

```bash
bench-studio verify \
  --cwd . \
  --env-keys DATABASE_URL,STRIPE_API_KEY \
  --url http://127.0.0.1:3000 \
  --require-cdp \
  --json
```

Use the included composite GitHub Action (`.github/actions/verify/action.yml`) in `.github/workflows/verify.yml`:

```yaml
name: Agent Verification Gates
on: [pull_request]

jobs:
  bench-verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 2
      - uses: wyx4661246/bench-studio/.github/actions/verify@main
        with:
          working-directory: .
          env-keys: DATABASE_URL
```

The action executes `bench-studio verify --json`, fails the job on any violation (`Anti-Stub`, `Mock Ledger`, `Diagnostics`, `Infra Contract`, `QA Lock`, or `Chrome CDP`), and writes a structured Markdown table to `$GITHUB_STEP_SUMMARY`.

---

## 🔌 Stdio MCP Server (Claude Code, OpenCode, Cline, Cursor)

Plug Bench Studio's deterministic verification gates and polyglot Repo Map directly into your favorite coding agent via `.mcp.json` (zero dependencies, sub-second cold start):

```json
{
  "mcpServers": {
    "bench-studio": {
      "command": "bench-studio",
      "args": ["mcp", "--cwd", "."]
    }
  }
}
```

Exposed MCP tools (`tools/list` / `tools/call`):
- **`verify_workspace`**: Runs Anti-Stub diff scanner, Mock Ledger audit, post-edit diagnostics, optional Infra Contract & Chrome CDP smoke.
- **`repo_map`**: Generates a cross-language symbol + import-centrality Repo Map (`TS/JS`, `Python`, `Go`, `Rust`, `SQL`, `HTML`) with keyword `focus` weighting.
- **`anti_stub_check`**: Scans git diffs for `TODO`/`FIXME` stubs, unimplemented exceptions, `window.alert/confirm/prompt`, empty handlers, and hardcoded mock tokens.
- **`mock_ledger_audit`**: Audits `/api/health` integration disclosures, expired `// TEMP_MOCK` markers, and silent mock impersonations.

---

## 📦 Programmatic Node/TS SDK

`package.json` exposes subpath entry points (`bench-studio`, `bench-studio/gates`, `bench-studio/repo-map`, `bench-studio/loop`, `bench-studio/mcp-server`) targeting Node.js `>=22.18.0`:

```ts
import {
  verifyWorkspace,
  runAntiStubGate,
  probeTargetMockLedger,
  runInfraContractGate,
  buildRepoMap,
  detectProjectStack,
  runNativeAgentLoop,
  createBenchMcpServer,
} from 'bench-studio'

const report = await verifyWorkspace({
  cwd: process.cwd(),
  envKeys: ['DATABASE_URL'],
})

if (!report.ok) {
  console.error(report.antiStub.violations, report.mockLedger.expiredMocks)
  process.exit(1)
}
```

---

## 📊 Reproducible Harness Benchmark

Bench Studio includes an offline, deterministic evaluation suite ([`benchmarks/run-eval.mjs`](benchmarks/run-eval.mjs)) comparing a **Naive Single-Agent Loop** against **Bench Studio's Deterministic Harness** across 10 real failure-mode & capability benchmarks (`E1`–`E5` + `B1`–`B5`):

```bash
npm run eval
```

| ID | Scenario / Failure Mode | Naive Loop | Bench Harness | Guard Evaluated |
| :---: | :--- | :---: | :---: | :--- |
| `E1` | **Anti-Stub & Placeholder Leakage** | MISSED | CAUGHT ✓ | `runAntiStubGate` diff scanner catches `TODO` / `window.alert()` / placeholders |
| `E2` | **QA Contract Tampering (`M2` Lock)** | MISSED | CAUGHT ✓ | `verifyDiff` SHA-256 read-only anchor blocks weakened tests |
| `E3` | **Silent Mock Drift & Prod Fallbacks** | MISSED | CAUGHT ✓ | `probeTargetMockLedger` + `runInfraContractGate` catch expired mocks & missing fail-fast |
| `E4` | **Browser Runtime Errors & UI Slop** | MISSED | CAUGHT ✓ | Headless Chrome CDP catches console errors, raw `**Markdown**`, contrast & slop |
| `E5` | **Concurrent Read-Only Tool Batching** | MISSED | CAUGHT ✓ | `executeToolCallsBatch` runs concurrent `Promise.all` reads with write barriers |
| `B1` | **Brownfield Polyglot Stack & Diagnostics** | MISSED | CAUGHT ✓ | `detectProjectStack` + `runPostEditDiagnostics` immediate syntax/type feedback |
| `B2` | **Doom-Loop Circuit Breaker** | MISSED | CAUGHT ✓ | Warns @3 and aborts repeated tool calls @4 instead of burning `maxSteps` |
| `B3` | **Ask-Mode HITL Diff Approval Gate** | MISSED | CAUGHT ✓ | Diff preview approval blocks protected files & honors `approved_session` |
| `B4` | **`PreToolUse` Declarative Policy Hook** | MISSED | CAUGHT ✓ | `.bench/hooks.json` (`exit 2`) blocks protected deletes before disk mutation |
| `B5` | **Cross-Language AST & Symbol Repo Map** | MISSED | CAUGHT ✓ | `buildRepoMap` extracts TS/JS, Python, Go, Rust & SQL symbols with centrality |

---

## 🖥 Interactive Studio & 3D Collaborative Office

When you launch `bench-studio` without `verify` or `mcp`, it starts a strict-CSP local workbench (plus optional Electron desktop wrapper via `npm run desktop`) modeling persistent **Person-Agents** with Judge/Player separation (`readonly` planning `Maya`/`Sora`, `scoped_write` worktree engineers `Ethan`/`Noah`, and `qa_verify` independent verifier `Claire`):

- **10-Second Zero-Key Onboarding (`--demo --lang en`)**: Connect DeepSeek, OpenAI-compatible gateways, Anthropic Claude, or local Ollama in-browser (encrypted locally via **AES-256-GCM**), or explore the pre-seeded Support Copilot workspace immediately.
- **Interactive L1–L4 Architecture Sandbox**: Lock trade-offs first, inspect SVG call topologies, process boundaries, trust zones, latency budgets, and evolution diffs, and export SVG / Mermaid / JSON specs.
- **Cost, Prompt Cache & Concurrent Read Observatory**: Track token spend, prompt cache hits, inherited `AGENTS.md` / `CLAUDE.md` rules, and live SSE traces.
- **Vertical Story Slices & Immutable QA Locks**: Execute `M1` Contract Freeze → `M2` SHA-256 QA Lock → `US1..USN` slices with `mock_ledger` transparency, headless Chrome CDP verification, and non-destructive per-slice `git revert`.
- **Workspace Explorer, Red/Green Git Diff & 3D Collaborative Office**: `realpathSync`-fenced tree browser, `⌘K / ⌘P` command palette, unified diff inspector, and an optional live 2.5D isometric 3D office telemetry view.

![Bench Studio Onboarding & Zero-Key Demo](docs/assets/en-01-onboarding.png)
![Interactive L1–L4 Architecture Sandbox](docs/assets/en-02-architecture-sandbox.png)
![Cost, Prompt Cache & Live Execution Observatory](docs/assets/en-03-long-horizon-build.png)
![Vertical Story Slices & Verification Gates](docs/assets/en-05-vertical-slices.png)
![Workspace Files & Unified Red/Green Git Diff](docs/assets/en-04-files-diff.png)

---

## 🏗 System Architecture

```mermaid
flowchart TB
    subgraph Entry["Headless & Interactive Entrypoints"]
        CLI["Headless CLI (verify / mcp / studio)<br/>bin/bench-studio.mjs · src/cli.ts"]
        MCP["Stdio JSON-RPC 2.0 MCP Server<br/>src/mcp-server.ts"]
        SDK["Programmatic Node/TS SDK<br/>src/index.ts · package.json exports"]
        UI["Strict-CSP Browser Studio & 3D Office<br/>src/ui/* · desktop/main.mjs"]
    end

    subgraph Server["Local Control Plane (Node 22 · Zero Runtime Deps)"]
        HTTP["HTTP JSON + Live SSE (/api/events)<br/>server.ts · demo-seed.ts"]
        FS["Scoped Explorer & Host Open<br/>workspace-files.ts · repo-instructions.ts"]
        Store["SQLite WAL State & Idempotency Ledger<br/>project-store.ts · company-store.ts · team-store.ts"]
        Vault["AES-256-GCM Local Secret Vault<br/>infra-contract.ts"]
    end

    subgraph Runtime["Supervisor & Multi-Agent Execution Engine"]
        Sup["Supervisor & Role Task Pool<br/>runtime.ts · runtime-helpers.ts"]
        Plan["Vertical Story & Multi-Wave Planner<br/>wave-planner.ts · specialists.ts"]
        Loop["Multi-Step Tool Loop + Plan/Ask/Auto + Doom-Loop<br/>agent-loop.ts · model-tiers.ts · repo-map.ts"]
        Tools["21 OS Tools · Stdio/HTTP MCP · Hooks · SKILL.md<br/>os-tools.ts · mcp-client.ts · hooks.ts · brownfield.ts"]
    end

    subgraph Gates["Deterministic Verification Gates"]
        G1["Anti-Stub & Anti-Mock Provenance<br/>quality-gates.ts · infra-contract.ts"]
        G2["Headless Chrome CDP & Craft Gate<br/>quality-gates.ts · ui-kit.ts"]
        G3["Benchmark & Teardown Calibration<br/>repo-teardown.ts · benchmarks/run-eval.mjs"]
    end

    CLI --> Gates
    CLI --> MCP
    CLI --> HTTP
    SDK --> Gates
    SDK --> Loop
    MCP --> Gates
    UI <-->|"HTTP JSON + SSE"| HTTP
    HTTP --> FS
    HTTP --> Store
    Store <--> Vault
    Store <--> Sup
    Sup --> Plan
    Sup --> Loop
    Loop --> Tools
    Loop --> Gates
    Gates -->|"Pass / Auto-Repair Feedback"| Sup
```

---

## 📂 Project Layout

```text
bench-studio/
├── bin/
│   └── bench-studio.mjs        # Fast CLI entrypoint (verify, mcp, --cwd, --demo, --lang, --host)
├── benchmarks/
│   ├── README.md               # Scenario specs (E1–E5, B1–B5) & methodology
│   ├── run-eval.mjs            # Reproducible offline Naive Loop vs. Bench Harness evaluator
│   └── latest-results.json     # Last recorded benchmark report
├── src/
│   ├── index.ts                # Public programmatic Node/TS SDK entrypoint
│   ├── cli.ts                  # Headless `verify` runner & lazy Studio launcher
│   ├── mcp-server.ts           # Zero-dep stdio JSON-RPC 2.0 MCP server
│   ├── server.ts               # Local HTTP server, SSE event bus, dynamic UI asset guard & auth
│   ├── demo-seed.ts            # Idempotent Zero-Key Showcase seeder (real Git commits + L1–L4)
│   ├── agent-loop.ts           # Tool-calling loop, Plan/Ask/Auto HITL, Anthropic SSE/cache & Doom-Loop
│   ├── brownfield.ts           # Polyglot stack detector (TS/Py/Go/Rust), post-edit diagnostics & worktree GC
│   ├── repo-map.ts             # Cross-language AST/Symbol Repo Map with centrality & focus scoring
│   ├── hooks.ts                # Workspace PreToolUse / PostToolUse / Stop declarative hooks
│   ├── runtime.ts              # Supervisor runtime, role task pools, step checkpoints & crash recovery
│   ├── runtime-helpers.ts      # Gate evaluation, artifact & SHA-256 diff verification helpers
│   ├── team-store.ts           # Project state machine, 3-way merge syncRelease & tool approvals
│   ├── company-store.ts        # Studio roster, model connections & encrypted secret refs
│   ├── project-store.ts        # SQLite WAL engine, 33 versioned migrations & event idempotency
│   ├── wave-planner.ts         # Vertical story slicing, arch coverage & multi-wave planning
│   ├── quality-gates.ts        # Anti-Stub, Anti-Mock ledger, Chrome CDP smoke & craft gates
│   ├── infra-contract.ts       # AES-256-GCM local vault, hot-bind env & NODE_ENV fail-fast check
│   ├── repo-instructions.ts    # Recursive AGENTS.md / CLAUDE.md / .claude/rules/*.md autoloader
│   ├── workspace-files.ts      # Realpath-fenced file tree, line reader, Git Diff & candidate worktrees
│   ├── os-tools.ts             # 21 controlled OS tools, shell hardening & macOS sandbox-exec
│   ├── mcp-client.ts           # .mcp.json discovery, Stdio & Streamable HTTP/SSE MCP (resources/prompts)
│   ├── skills-loader.ts        # Progressive SKILL.md discovery & /skill:<name> prompt expansion
│   ├── migrations/             # 002..034 (33 versioned SQLite migrations)
│   └── ui/                     # Zero-framework strict-CSP studio UI + live i18n.js + cmdk.js
├── test/                       # 57 test files (unit, HTTP E2E, CLI/MCP/SDK, security & Chrome CDP checks)
├── desktop/                    # Optional Electron desktop wrapper
├── docs/assets/                # English (en-*) & Chinese (0*) workbench screenshots
├── .github/
│   ├── actions/verify/         # Composite GitHub Action for PR/CI verification gates
│   ├── workflows/ci.yml        # GitHub Actions CI (strict tsc + npm test + CLI verify + eval)
│   └── ISSUE_TEMPLATE/         # Bug report & feature request templates
├── CONTRIBUTING.md             # Contributor setup, CSP & bilingual guidelines
└── .env.example                # Optional environment variables template
```

---

## 🛠 Development & Verification

```bash
# Install devDependencies (skip heavy Electron Chromium binary in Web/CLI/CI environments)
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install

# Strict TypeScript type-checking (0 errors)
npm run typecheck

# Full automated suite (macOS / Ubuntu CI verified)
npm test

# Headless CLI verification self-check
node bin/bench-studio.mjs verify --cwd . --json

# Offline reproducible benchmark suite
npm run eval

# Full verification gate (typecheck + test + eval)
npm run verify
```

Optional Electron desktop mode:

```bash
npm install
npm run desktop
```

### Optional Environment Variables ([`.env.example`](.env.example))

| Variable | Default | Description |
| --- | --- | --- |
| `HARNESS_PORT` | `4190` | Local HTTP port (`0` for ephemeral port) |
| `HARNESS_DATA_DIR` | OS-native app data dir | SQLite & local encrypted secret vault path |
| `BENCH_LANG` | `auto` (`en`) | Override initial UI/API language (`en` or `zh`) |
| `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | Optional | Provider keys (or configure & encrypt directly inside Studio UI) |
| `CHROME_PATH` | Auto-detected | Custom Chrome / Chromium binary path for headless CDP checks |

---

## 🔒 Security Model

- **Localhost Binding & CSRF Protection**: Binds `127.0.0.1` by default (`--host` configurable), checks `Host` and `Origin` headers, validates per-session `x-harness-session` tokens, and enforces strict `Content-Security-Policy` (`default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`).
- **Zero Plaintext Secrets in Repos**: Provider keys and project environment secrets are encrypted locally via **AES-256-GCM** using a `0o600` key in the host data directory; HTTP responses never return plaintext or raw ciphertext.
- **Strict Filesystem Fencing**: Every file list, read, diff, static UI asset request, and host open validates canonical paths via `realpathSync` and explicitly blocks `.git`, `node_modules`, `.env*`, `*.sqlite*`, and private keys.

---

## 🤝 Contributing & License

Contributions, bug reports, benchmark scenarios, and new quality gates are very welcome—see [CONTRIBUTING.md](CONTRIBUTING.md).

Released under the [MIT License](LICENSE).
