# Contributing to Bench Studio

Thank you for helping make **Bench Studio** a stronger, safer, and more reproducible engineering harness for multi-agent software delivery!

---

## Ground Rules & Design Philosophy

Bench Studio is intentionally built with **zero third-party runtime dependencies** on native **Node.js 22+**:

- **Zero Runtime Dependencies**: Core runtime features (`server.ts`, `agent-loop.ts`, `runtime.ts`, `quality-gates.ts`, `project-store.ts`, `team-store.ts`, `src/ui/*`) must not add external npm `dependencies`. Built-in Node APIs (`node:sqlite`, `node:http`, `node:crypto`, `WebSocket`, native TypeScript strip-types) keep startup instant and supply-chain risk minimal.
- **Strict Content Security Policy (Zero Inline Styles or Scripts)**: All files under `src/ui/` must work under `script-src 'self'; style-src 'self'`. Never add inline `style="..."`, `onclick="..."`, or `<script>` tags inside UI templates—tests assert zero inline styles.
- **Bilingual Parity (`en` & `zh-CN`)**: Any new user-facing UI chrome added in `src/ui/` should include matching English mappings in `src/ui/i18n.js` so `?lang=en` stays free of untranslated CJK text.
- **Real Paths Over Silent Mocks**: Every feature or fix must include real assertions. Temporary mocks are explicit (`mock_ledger`) and never disguised as live integration tests.

---

## Local Development Setup

**Requirements:**
- Node.js `22.18+` (tested on `22.22.2`, see [`.nvmrc`](.nvmrc))
- Git
- Optional: Chrome / Chromium for headless CDP runtime & visual craft gate tests

```bash
git clone https://github.com/wyx4661246/bench-studio.git
cd bench-studio

# Install devDependencies cleanly (TypeScript + Electron types; skip heavy Chromium/Electron binary in CI)
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
```

Run Bench Studio locally:

```bash
# Instant Zero-Key interactive demo (English or Chinese)
node bin/bench-studio.mjs --demo --lang en
node bin/bench-studio.mjs --demo --lang zh

# Blank workspace server (no browser auto-open)
npm start
```

---

## Verification Checklist Before Opening a PR

All pull requests should pass the full local verification pipeline cleanly:

```bash
# 1. Strict TypeScript check (0 errors)
npm run typecheck

# 2. Full automated test suite (unit, HTTP E2E, security fences, Chrome CDP)
npm test

# 3. Reproducible engineering failure-mode benchmark suite
npm run eval

# Or run all three in sequence:
npm run verify
```

### Pull Request Checklist

- [ ] `npm run verify` passes locally with zero failures
- [ ] No hardcoded secrets, API keys, `.sqlite` databases, `.env` files, or local machine paths (`/Users/...`, `C:\Users\...`)
- [ ] UI changes use CSS classes in `src/ui/style.css` / `src/ui/ui-kit.css` (zero inline `style="..."`)
- [ ] New UI labels have English entries verified in `src/ui/i18n.js`
- [ ] New benchmark scenarios or guardrails are deterministic and offline-reproducible in `benchmarks/` or `test/`

---

## Reporting Issues or Requesting Features

- Found a bug or harness escape? Open a [Bug Report](.github/ISSUE_TEMPLATE/bug_report.md).
- Have an idea for a new quality gate, model adapter, or workflow improvement? Open a [Feature Request](.github/ISSUE_TEMPLATE/feature_request.md).
