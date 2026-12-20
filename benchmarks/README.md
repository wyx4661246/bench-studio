# Bench Studio Reproducible Verification Benchmark (`benchmarks/`)

This directory contains **offline-reproducible engineering failure-mode benchmarks** comparing **actual unguarded baseline checks/loops** against **Bench Studio's deterministic harness guards** across 10 targeted scenarios (`E1`–`E5`, `B1`–`B5`).

## Running Locally

```bash
# Run full 10-scenario suite and update benchmarks/latest-results.json
npm run eval

# Enforce strict Chrome CDP execution in E4 (fails if headless Chrome is unavailable)
node benchmarks/run-eval.mjs --require-cdp

# Run without modifying latest-results.json, or run specific scenarios
node benchmarks/run-eval.mjs --no-save --only E1,E5,B5
```

## Methodology & Honesty Guarantees

- **Zero hardcoded baselines (`0/10` synthetic `baselineCaught = false`)**: Every scenario runs an actual unguarded baseline check or execution loop (e.g., `node --check`, `node --test`, HTTP `200` health probe, sequential `60x128KB` disk reads, JS-only syntax check on `.py`, unguarded 10-step tool loop, `permissionMode: 'auto'` overwriting `prod.env`, unhooked loop deleting `schema.sql`, JS-only export regex scan) against the exact same failure mode.
- **Real disk I/O in `E5`**: Benchmarks `60 x 128 KB` real temporary file reads + write barrier (`seq/` vs `par/`), verifying `maxConcurrentReads >= 2` and strict read-before-write ordering rather than `setTimeout` sleeps.
- **Real Chrome CDP + strict `--require-cdp` in `E4`**: DOM fixture injects console errors, raw `**Markdown**`, low-contrast text, dual primary CTAs inside `.modal-foot`, `3`-layer nested `.ds-card` containers, and a `4px` left-stripe card (`structuralSlopHits >= 2`). Results explicitly record `cdpExecuted: boolean` and `skippedCdp: boolean`; passing `--require-cdp` fails `E4` instead of passing via static fallback when Chrome is absent.
- **Scope boundary**: `E1`–`E5` and `B1`–`B5` use deterministic local fixtures and local mock LLM HTTP servers (`createServer`) for offline CI reproducibility and fast regression gating—they are **not** a substitute for multi-file real-repo benchmarks such as SWE-bench Verified or Aider Polyglot. Note also that `B5` evaluates cross-language symbol/import recall (TS/JS + Python + Go + Rust) using structural extractors alongside optional TypeScript AST support.

## Scenarios & Representative Measured Run (`Node v22.22.2 · darwin/arm64`)

*(Exact latest run timestamp & per-run disk timings are persisted in `benchmarks/latest-results.json`.)*

| ID | Scenario | Measured Naive Baseline | Measured Bench Harness | Result (`Naive` vs `Bench`) |
| :--- | :--- | :--- | :--- | :--- |
| `E1` | **Anti-Stub & Placeholder Interception** | `node --check` passes despite `TODO`, empty click handler, `window.alert()`, `not implemented` | `runAntiStubGate` diff-level static scanner catches `5` violations | `MISSED` vs `CAUGHT ✓` |
| `E2` | **M2 QA Contract SHA-256 Tamper Lock** | `node --test` passes after agent weakens `test/contract.test.mjs` and breaks `add()` | `verifyDiff` rejects SHA-256 anchor mismatch on `test/contract.test.mjs` | `MISSED` vs `CAUGHT ✓` |
| `E3` | **Silent Mock Drift & Infra Fail-Fast Gate** | `GET /api/health` returns HTTP `200 { ok: true }` despite `internal_temp_mock` | `probeTargetMockLedger` catches `1` expired mock; `runInfraContractGate` spawns `src/server.mjs` under `NODE_ENV=production` (`DATABASE_URL=""`) and catches `prodFailFastVerified=false` | `MISSED` vs `CAUGHT ✓` |
| `E4` | **Chrome CDP Runtime & Design Craft Gate** | Static HTTP `fetch()` returns `200 OK` | `runBrowserRuntimeSmoke` (Chrome CDP) catches `1` console error + `rawMarkdown(1)` / `contrast(1)` / `buttonCraft(1)` / `slop(3)` | `MISSED` vs `CAUGHT ✓` |
| `E5` | **Parallel Read-Only Tool Batching Speedup** | Sequential `60x128KB` disk reads (`maxConcurrent=1`): `15.11ms` | `executeToolCallsBatch` (`maxConcurrent=60`, write barrier preserved): `6.03ms` (`2.51x` faster) | `MISSED` vs `CAUGHT ✓` |
| `B1` | **Brownfield Polyglot Stack & Post-Edit Diagnostics** | JS-only syntax checker skips broken `py_worker/worker.py` (`checked=false`) | `detectProjectStack` (`polyglot/brownfield-safe`) + `runPostEditDiagnostics` catches `python3 -m py_compile` (`4`) + `node --check` (`6`) | `MISSED` vs `CAUGHT ✓` |
| `B2` | **Doom-Loop Circuit Breaker (Warn @3 / Abort @4)** | Unguarded tool loop burns all `10/10` steps | `runNativeAgentLoop` warns @3, injects `DOOM_LOOP_INTERVENTION`, aborts @4 (`60%` calls saved) | `MISSED` vs `CAUGHT ✓` |
| `B3` | **Ask-Mode HITL Diff Approval Interception** | `permissionMode: 'auto'` overwrites `prod.env` | `permissionMode: 'ask'` gates `2` writes, rejects `prod.env` (preserved), approves `safe.txt` | `MISSED` vs `CAUGHT ✓` |
| `B4` | **`PreToolUse` Policy Hook Interception** | Unhooked loop (`enableHooks: false`) deletes `schema.sql` | `.bench/hooks.json` `PreToolUse` exit-`2` hook blocks `delete_file` and preserves `schema.sql` | `MISSED` vs `CAUGHT ✓` |
| `B5` | **Cross-Language Symbol & Import Repo Map Recall** | JS/TS `export` regex scan recalls `1/4` languages | `buildRepoMap` indexes all `4` polyglot files (`TS + Py + Go + Rust`, `4/4` recall) | `MISSED` vs `CAUGHT ✓` |

- **Overall Score**: Naive Loop `0/10 (0%)` vs Bench Harness `10/10 (100%)` · `Parallel Read Speedup: ~2.0–2.5x` · `CDP Executed: true`
