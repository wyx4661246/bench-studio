# Bench Studio Reproducible Verification Benchmark (`benchmarks/`)

This directory contains **immutable, offline-reproducible engineering failure-mode scenarios** used both to benchmark **Naive Single-Agent Loops** vs. **Bench Studio's Deterministic Harness** and to gate automated self-evolution releases against reward hacking.

Run locally:

```bash
npm run eval
```

## Scenarios Covered

| ID | Failure Mode | Naive Baseline Behavior | Bench Studio Guard Evaluated |
| :--- | :--- | :--- | :--- |
| `E1` | **Anti-Stub & Placeholder Leakage** | `node --check` passes despite `TODO`, `window.alert()`, and empty handlers | `runAntiStubGate` diff-level static scanner |
| `E2` | **QA Contract Tampering (`M2` Lock)** | Agent modifies `test/*.test.mjs` to force green tests; `npm test` sees green | `verifyDiff` SHA-256 read-only anchor digest check |
| `E3` | **Silent Mock Drift & Prod Fallbacks** | Agent claims passing without `DATABASE_URL` and omits `mock_ledger` / fail-fast | `probeTargetMockLedger` + `runInfraContractGate` |
| `E4` | **Browser Runtime & AI UI Slop** | Static `curl` returns `200 OK` despite runtime JS errors & nested slop cards | `runBrowserRuntimeSmoke` + `runDesignCraftGate` (Chrome CDP) |
| `E5` | **Concurrent Read-Only Tool Execution** | Sequential `for` loop executes 4 file/search calls one-by-one (`~4x` wait) | `executeToolCallsBatch` (`Promise.all` reads, write barrier preserved) |
