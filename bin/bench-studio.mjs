#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { startApp, defaultDataDir } from '../src/server.ts'

const args = process.argv.slice(2)

function readFlagValue(flag) {
  const idx = args.indexOf(flag)
  if (idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('-')) return args[idx + 1]
  const pref = args.find(a => a.startsWith(`${flag}=`))
  return pref ? pref.slice(flag.length + 1) : undefined
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Bench Studio CLI

Usage:
  bench-studio [options]

Options:
  --demo              Seed & open a ready-to-explore showcase project (zero API key required)
  --lang <en|zh>      Preferred initial UI language (default: auto/zh; use en for English)
  --port <number>     HTTP port (default: 4190, auto-falls back if busy)
  --data-dir <path>   Override SQLite & encrypted vault directory
  --no-open           Do not open the browser automatically
  -v, --version       Print version and exit
  -h, --help          Show this help message
`)
  process.exit(0)
}

if (args.includes('--version') || args.includes('-v')) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  console.log(pkg.version)
  process.exit(0)
}

const major = Number(process.versions.node.split('.')[0])
if (!Number.isFinite(major) || major < 22) {
  console.error(`Bench Studio requires Node.js >= 22.18.0 (detected ${process.version}).`)
  process.exit(1)
}

const demo = args.includes('--demo') || process.env.BENCH_DEMO === '1'
const langArg = readFlagValue('--lang')
if (langArg === 'en' || langArg === 'zh') {
  process.env.BENCH_LANG = langArg
}
const portFlag = readFlagValue('--port')
const dataDirFlag = readFlagValue('--data-dir')
if (dataDirFlag) process.env.HARNESS_DATA_DIR = dataDirFlag

const dataDir = defaultDataDir()
const requestedPort = portFlag !== undefined
  ? Number(portFlag)
  : (process.env.HARNESS_PORT !== undefined ? Number(process.env.HARNESS_PORT) : 4190)

let app
try {
  app = await startApp(dataDir, requestedPort, { demo })
} catch (error) {
  if (requestedPort !== 0 && error?.code === 'EADDRINUSE' && portFlag === undefined && process.env.HARNESS_PORT === undefined) {
    app = await startApp(dataDir, 0, { demo })
  } else {
    throw error
  }
}

const hashTarget = demo ? '#project/demo-support-copilot/flow' : ''
const queryLang = (langArg === 'en' || langArg === 'zh') ? `?lang=${langArg}` : ''
const launchUrl = `${app.url}/${queryLang}${hashTarget}`

console.log(`\nBench Studio is running at ${launchUrl}`)
console.log(`Data directory: ${dataDir}`)
if (demo) {
  console.log('Demo mode enabled: pre-seeded "Support Copilot (Demo)" with 4-view Architecture Sandbox, Vertical Slicing, Anti-Mock Ledger & Git Diff (no API key required).')
} else {
  console.log('Tip: pass --demo to explore a pre-seeded multi-agent project without an API key, or configure a provider directly in the UI.')
}
console.log('')

const shouldOpen = !args.includes('--no-open') && process.env.BENCH_NO_BROWSER !== '1' && !process.env.CI
if (shouldOpen) {
  const opener = process.platform === 'darwin'
    ? ['open', [launchUrl]]
    : process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', launchUrl]]
    : ['xdg-open', [launchUrl]]
  try {
    const child = spawn(opener[0], opener[1], { detached: true, stdio: 'ignore' })
    child.unref()
  } catch { /* ignore headless browser open failure */ }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void app.close().catch(error => { console.error(error); process.exitCode = 1 }))
}
