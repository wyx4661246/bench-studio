#!/usr/bin/env node
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)

const [majorStr, minorStr] = process.versions.node.split('.')
const major = Number(majorStr)
const minor = Number(minorStr)
if (!Number.isFinite(major) || major < 22 || (major === 22 && minor < 18)) {
  console.error(`Bench Studio requires Node.js >= 22.18.0 (detected ${process.version}).`)
  process.exit(1)
}

if (args.includes('--version') || args.includes('-v')) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  console.log(pkg.version)
  process.exit(0)
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Bench Studio CLI

Usage:
  bench-studio [options]                 Launch interactive Studio UI server
  bench-studio verify [options]          Run headless CI verification gates on a repository
  bench-studio mcp [--cwd <path>]        Run stdio JSON-RPC 2.0 MCP server

Studio Server Options:
  --cwd <path>        Target local repository directory (auto-attaches workspace)
  --demo              Seed & open a ready-to-explore showcase project (zero API key required)
  --lang <en|zh>      Preferred UI language (default: auto/en; use zh for Chinese)
  --host <addr>       Bind address (default: 127.0.0.1)
  --port <number>     HTTP port (default: 4190, auto-falls back if busy)
  --data-dir <path>   Override SQLite & encrypted vault directory
  --no-open           Do not open the browser automatically

Headless Verify Options (bench-studio verify):
  --cwd <path>        Repository directory to verify (default: current directory)
  --base <ref>        Git base commit/ref for diff scan (default: HEAD~1 or empty tree)
  --head <ref>        Git head commit/ref for diff scan (default: HEAD)
  --url <url>         Optional running app URL for /api/health mock ledger & Chrome CDP gates
  --require-cdp       Fail if headless Chrome CDP is unavailable when probing --url
  --env-keys <list>   Comma-separated required production env vars (e.g. DATABASE_URL,STRIPE_API_KEY)
  --qa-lock <file>    Path to SHA-256 QA lock JSON (auto-checks .bench/qa-lock.json if present)
  --json              Output structured JSON report
  --quiet             Suppress stdout output (exit code only)

General Options:
  -v, --version       Print version and exit
  -h, --help          Show this help message
`)
  process.exit(0)
}

const { runCli } = await import('../src/cli.ts')
await runCli(args)
