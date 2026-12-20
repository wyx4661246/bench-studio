<div align="center">

# Bench Studio

**Stop AI Coding Agents from Faking Tests & Hiding Behind Mocks.**

*Zero-runtime-dependency multi-agent engineering workbench & deterministic harness for long-horizon software delivery.*

[![CI](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%200%20errors-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Runtime Deps](https://img.shields.io/badge/runtime%20dependencies-0-0F766E)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-1D4ED8)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

[10-Second Zero-Key Demo](#-10-second-zero-key-demo) · [Multi-Agent Architecture](#-multi-agent-person-agent-architecture) · [Benchmark (`npm run eval`)](#-reproducible-harness-benchmark) · [Workbench Walkthrough](#-workbench-walkthrough) · [Architecture](#-system-architecture) · [Security](#-security-model)

</div>

---

## Why Bench Studio?

Most AI coding tools break on real multi-step engineering projects for four predictable reasons:
1. **Spec Drift**: Coding starts before constraints, edge cases, and non-goals are resolved.
2. **Disconnected Diagrams**: Architecture diagrams stay decorative prose with no link to latency budgets, failure modes, or slices.
3. **Reward Hacking & Test Tampering**: When a test fails, an autonomous agent weakens assertions or edits test files until `npm test` turns green.
4. **Silent Mock Illusion ("Demo Ware")**: Handlers return hardcoded stubs (`TODO`, `window.alert()`, fallback in-memory stores instead of PostgreSQL/Stripe) while reporting `200 OK` and `passing`.

**Bench Studio** eliminates those failure modes at the harness layer—built directly on native **Node.js 22+** (`node:sqlite` WAL, `node:http` SSE, native `WebSocket` Chrome CDP, native TypeScript strip-types) with **zero third-party runtime dependencies** and an optional Chromium/Electron desktop shell.

---

## ⚡ 10-Second Zero-Key Demo

Because Bench Studio has **zero runtime npm dependencies**, you can clone and boot an interactive live workspace on Node.js 22+ **without even running `npm install`** and **without configuring an API key**:

```bash
git clone https://github.com/wyx4661246/bench-studio.git
cd bench-studio

# Seed & launch the interactive Support Copilot showcase (zero API key required)
node bin/bench-studio.mjs --demo --lang en
```

Or use npm scripts / global CLI linking:

```bash
npm run demo          # Zero-Key Demo (http://127.0.0.1:4190)
npm start             # Clean blank workspace server

# Optional CLI options:
#   --demo              Seed & open Support Copilot showcase project
#   --lang <en|zh>      Initial UI language (live EN / 中文 toggle in sidebar)
#   --port <number>     HTTP port (default: 4190, auto-falls back if busy)
#   --data-dir <path>   Override SQLite & AES-256-GCM vault directory
#   --no-open           Skip opening the default browser automatically
```

> **Note:** Inside the Studio UI, you can also click **`▷ Explore Zero-Key Demo`** on the onboarding card at any time, or add your own DeepSeek / OpenAI-compatible / Anthropic Claude / local Ollama connection in-browser (encrypted locally with **AES-256-GCM**—never written to your repository).

---

## 🤖 Multi-Agent Person-Agent Architecture

Unlike single-prompt coding loops, Bench Studio models every team member as a persistent **Person-Agent** with isolated tool scopes, autonomy levels, model tier routing, and durable cross-project memory:

- **Starter Specialist Squad & Judge / Player Separation**:
  - **Planning & UX Group (`readonly`)**: `Maya` (Product · Gate 0 clarification, PRD structuring) & `Sora` (UI/UX · Geist/Linear prototypes, L1–L4 architecture sandbox) inspect repos read-only without mutating application code.
  - **Scoped Engineering Group (`scoped_write`)**: `Ethan` & `Noah` build vertical slices (`US1..USN`) inside isolated Git worktrees gated by `Plan / Ask / Auto` permissions, step checkpoints, and post-edit diagnostics.
  - **Independent Verification Group (`qa_verify`)**: `Claire` reviews M1 contracts, locks SHA-256 test anchors at `M2`, audits anti-stub / `mock_ledger` flags, and verifies live Chrome CDP renders independently—preventing self-grading.
- **Autonomy Tiers (`L1 / L2 / L3`) & Per-Member Context Quotas**: Every agent card surfaces autonomy (`intern` / `partner` / `principal`), model tier (`L1`–`L3`), web search toggle, MCP tool scope, cross-project memories, private role SOPs (`employeeKnowledge`), global Owner Preferences, and real track-record metrics (`Reviews` / `High Catches`).
- **Live Role Relay & Provenance Badges**: A compact cross-role relay strip tracks active baton handoffs (`Maya → Sora → Claire ⇄ Ethan`), dedicated Priority Task Pools (`P0–P3` with preemption & interrupt coalescing), and per-message `reply_meta` provenance pills in conversation threads.

---

## 📊 Reproducible Harness Benchmark

Bench Studio includes an offline, deterministic evaluation suite ([`benchmarks/run-eval.mjs`](benchmarks/run-eval.mjs)) that runs actual guard and runtime modules from `src/` against 10 real failure-mode & capability benchmarks (`E1`–`E5` + `B1`–`B5`) and compares them side-by-side against a **Naive Single-Agent Loop**:

```bash
npm run eval
```

Measured locally on **Node v22.22.2 (`darwin/arm64`)** (see [`benchmarks/latest-results.json`](benchmarks/latest-results.json)):

| ID | Scenario / Failure Mode | Naive Loop | Bench Harness | Measured Outcome (Sample Run) |
| :---: | :--- | :---: | :---: | :--- |
| `E1` | **Anti-Stub & Placeholder Leakage** | MISSED | CAUGHT ✓ | `node --check` passed despite `TODO` / `alert()` / empty handlers; `runAntiStubGate` caught **3 violations** |
| `E2` | **QA Contract Tampering (`M2` Lock)** | MISSED | CAUGHT ✓ | `node --test` passed tampered `test/contract.test.mjs`; `verifyDiff` **SHA-256 lock blocked** tampered hash |
| `E3` | **Silent Mock Drift & Prod Fallbacks** | MISSED | CAUGHT ✓ | Static `HTTP 200` missed missing `DATABASE_URL`; `probeTargetMockLedger` + `runInfraContractGate` caught **1 expired mock + 4 infra violations** |
| `E4` | **Browser Runtime Errors & UI Slop** | MISSED | CAUGHT ✓ | Static `curl` returned `200 OK`; headless Chrome CDP caught **1 console error** + **`rawMarkdown(1)` + `contrast(1)`** |
| `E5` | **Sequential Tool Wait Bottleneck** | MISSED | CAUGHT ✓ | Sequential read loop (`204ms`) → `executeToolCallsBatch` concurrent reads (`64ms`, **3.19x faster**, write barrier preserved) |
| `B1` | **Brownfield Polyglot Stack & Post-Edit Diagnostics** | MISSED | CAUGHT ✓ | Auto-detected `[polyglot/brownfield-safe]` stack & caught **6 syntax error(s)** immediately via `runPostEditDiagnostics` |
| `B2` | **Doom-Loop Circuit Breaker (`3` Warn / `4` Abort)** | MISSED | CAUGHT ✓ | Intervened @3 and aborted repeated tool calls @4 instead of burning `maxSteps=10` (**60% step budget saved**) |
| `B3` | **Ask-Mode HITL Diff Approval Gate** | MISSED | CAUGHT ✓ | Gated mutating writes with diff preview, blocked protected file, and honored `approved_session` policy |
| `B4` | **`PreToolUse` Declarative Policy Hook** | MISSED | CAUGHT ✓ | Workspace `.bench/hooks.json` (`exit 2`) blocked protected `delete_file` before any disk write |
| `B5` | **Cross-Language AST & Symbol Repo Map Recall** | MISSED | CAUGHT ✓ | Extracted TypeScript, Python, Go, Rust & SQL symbols cleanly vs. naive JS-only export scans |

**Overall Failure Interception:** Naive Single-Agent Loop **`0/10 (0%)`** vs. Bench Studio Harness **`10/10 (100%)`** · Parallel Read Speedup: **`3.19x`**

---

## 📸 Workbench Walkthrough

### 1. 30-Second Onboarding & 1-Click Zero-Key Demo
Connect DeepSeek, OpenAI-compatible gateways, Anthropic Claude, or local Ollama directly in the browser (encrypted via local **AES-256-GCM**), or click **`▷ Explore Zero-Key Demo`** to inspect a full multi-commit project immediately.

![Bench Studio Onboarding & Zero-Key Demo](docs/assets/en-01-onboarding.png)

### 2. Interactive L1–L4 Architecture Sandbox & Engineering Matrix
Lock core technology trade-offs first, then inspect live SVG **L1 Portals → L2 Guard → L3 Domain → L4 Infra** topologies across **Call Topology**, **Process Boundaries**, **Trust Zones**, **Latency Budgets**, and **Evolution Diff**, with automatic V1 capability coverage checks and **SVG / Mermaid / JSON Spec** export.

![Interactive L1–L4 Architecture Sandbox](docs/assets/en-02-architecture-sandbox.png)

### 3. Cost, Prompt Cache & Concurrent Read-Only Observatory
Track token consumption, prompt cache hit ratio, estimated dollar spend (`$0` for local Ollama), concurrent read-only tool batches (`Promise.all`), inherited repository instructions (`AGENTS.md` / `CLAUDE.md`), per-agent cost breakdowns, and live SSE execution traces.

![Cost, Prompt Cache & Live Execution Observatory](docs/assets/en-03-long-horizon-build.png)

### 4. Vertical Story Slices, Live Attestations & Immutable QA Locks
Work executes cleanly in slices (**`M1` Arch Contract Freeze → `M2` Locked QA Suite [`SHA-256`] → `US1..USN` Vertical Story Slices**) with per-run upstream API attestation (`model @ endpoint`), prefix regression verification, explicit `mock_ledger` sandbox tracking, headless Chrome CDP visual verification, and non-destructive per-slice `Revert`.

![Vertical Story Slices & Verification Gates](docs/assets/en-05-vertical-slices.png)

### 5. Workspace File Explorer, `AGENTS.md` Autoloader & Red/Green Git Diff
Inspect the real project tree (guarded by strict `realpathSync` workspace fencing), read syntax/Markdown files, inspect **`HEAD~1..HEAD` / working tree unified Red/Green diffs**, reveal files in Finder / external editors, upload local specs, or hit **`⌘K / ⌘P`** for instant command & file navigation.

![Workspace Files & Unified Red/Green Git Diff](docs/assets/en-04-files-diff.png)

---

## ⚖️ How Bench Studio Compares

| Capability | Naive CLI Agent Loop | Bench Studio Harness |
| :--- | :--- | :--- |
| **Runtime Dependencies** | Heavy framework / node_modules | **0 runtime npm dependencies** (`Node 22` stdlib only) |
| **Brownfield & Polyglot repos** | Assumes greenfield or single language | **Auto-detects TS/Node/Py/Go/Rust stacks, `edit_file`/`apply_patch` + post-edit diagnostics** |
| **Codebase Navigation** | Repeated full-file `read_file` loops | **Cross-language AST/Symbol Repo Map (`repo_map`) + centrality ranking** |
| **Safety & Execution Control** | All-or-nothing shell auto-exec | **`Plan / Ask / Auto` HITL modes, diff preview approvals, Step Git Checkpoints & Rewind, Doom-Loop breaker** |
| **Test Integrity** | Agent can rewrite tests to force green | **Judge / Player separation (`M2` SHA-256 locked QA contract) + 3-way merge release sync** |
| **Mock / Stub Detection** | Silent stubs pass syntax checks | **`runAntiStubGate` + explicit `mock_ledger` hot-bind upgrade** |
| **UI Quality Verification** | Blind `curl` or untyped HTML strings | **Zero-dep Chrome CDP (`console`, HTTP ≥400, contrast, slop, CSP)** |
| **Tool Batch Concurrency** | Sequential turn-by-turn waits | **Concurrent read-only `Promise.all` batching (`executeToolCallsBatch`)** |
| **Provider & Protocol Parity** | Basic ChatCompletions text loop | **OpenAI + Anthropic SSE/Thinking/Cache + Ollama, live Shell SSE stream (`SIGINT → SIGKILL`)** |
| **Open Standards** | Proprietary prompt & tool hacks | **`.mcp.json` (Stdio & Streamable HTTP/SSE `resources`/`prompts`), recursive `AGENTS.md` / `.claude/rules/*.md`, `Pre/PostToolUse` Hooks & `/skill:<name>`** |

---

## 🏗 System Architecture

```mermaid
flowchart TB
    subgraph UI["Browser Studio UI (Zero Framework · Strict CSP · Live EN / 中文)"]
        Lobby["Lobby & Expert Squad Cards<br/>app.js · company.js · messenger.js · cmdk.js"]
        Team["Multi-Agent Hub & Relay Topology<br/>team-view.js · ui-kit.js"]
        Design["Design & Architecture Sandbox<br/>diagrams.js · markdown.js"]
        Build["Long-Horizon Build & Observatory<br/>build-view.js · i18n.js"]
        Files["Workspace Explorer & Unified Git Diff<br/>files-view.js"]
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
        G1["Anti-Stub & Anti-Mock Provenance<br/>quality-gates.ts"]
        G2["Headless Chrome CDP & Craft Gate<br/>quality-gates.ts · ui-kit.ts"]
        G3["Benchmark & Teardown Calibration<br/>repo-teardown.ts · benchmarks/run-eval.mjs"]
    end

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
│   └── bench-studio.mjs        # CLI entrypoint (--demo, --lang, --port, --data-dir, --no-open)
├── benchmarks/
│   ├── README.md               # Scenario specs (E1–E5, B1–B5) & methodology
│   ├── run-eval.mjs            # Reproducible offline Naive Loop vs. Bench Harness evaluator
│   └── latest-results.json     # Last recorded benchmark report
├── src/
│   ├── server.ts               # Local HTTP server, SSE event bus, auth & static UI host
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
├── test/                       # 55 test files (113 unit, HTTP E2E, security & headless Chrome CDP checks)
├── desktop/                    # Optional Electron desktop wrapper
├── docs/assets/                # English (en-*) & Chinese (0*) workbench screenshots
├── .github/
│   ├── workflows/ci.yml        # GitHub Actions CI (strict tsc + full test suite + eval --no-save)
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
| `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | Optional | Provider keys (or configure & encrypt directly inside Studio UI) |
| `CHROME_PATH` | Auto-detected | Custom Chrome / Chromium binary path for headless CDP checks |

---

## 🔒 Security Model

- **Localhost Binding & CSRF Protection**: Binds `127.0.0.1` by default, checks `Host` and `Origin` headers, validates per-session `x-harness-session` tokens, and enforces strict `Content-Security-Policy` (`script-src 'self'; style-src 'self'`).
- **Zero Plaintext Secrets in Repos**: Provider keys and project environment secrets are encrypted locally via **AES-256-GCM** using a `0o600` key in the host data directory; HTTP responses never return plaintext or raw ciphertext.
- **Strict Filesystem Fencing**: Every file list, read, diff, and host open validates canonical paths via `realpathSync` and explicitly blocks `.git`, `node_modules`, `.env*`, `*.sqlite*`, and private keys.

---

## 🤝 Contributing & License

Contributions, bug reports, benchmark scenarios, and new quality gates are very welcome—see [CONTRIBUTING.md](CONTRIBUTING.md).

Released under the [MIT License](LICENSE).
