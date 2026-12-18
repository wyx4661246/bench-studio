#!/usr/bin/env node
/**
 * Lightweight zero-dependency Web UI smoke gate for Agent Team Harness.
 * Usage: node src/browser-check.ts <url> [--expect "text1"] [--forbid "text2"]
 * Checks HTTP 200, non-empty rendered DOM via headless Chrome (when installed),
 * rejects raw JS syntax errors in inline scripts, and checks expected DOM markers.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import vm from 'node:vm'

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]

function findChrome() {
  return CHROME_CANDIDATES.find(p => existsSync(p)) ?? null
}

function checkInlineScripts(html: string) {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  for (let i = 0; i < scripts.length; i++) {
    const code = scripts[i][1]
    if (!code.trim()) continue
    try {
      new vm.Script(code, { filename: `inline-script-${i + 1}.js` })
    } catch (error) {
      throw new Error(`前端内联脚本 #${i + 1} 存在语法错误：${error instanceof Error ? error.message : String(error)}`)
    }
    if (/\bwindow\.(prompt|alert|confirm)\s*\(/.test(code)) {
      throw new Error(`前端内联脚本 #${i + 1} 违规使用了原生弹窗 window.prompt/alert/confirm，请改用内联表单或弹窗组件`)
    }
  }
}

export async function runBrowserSmokeCheck(url: string, options: { expect?: string[]; forbid?: string[] } = {}) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`页面请求失败：HTTP ${res.status}`)
  const html = await res.text()
  if (html.trim().length < 80) throw new Error('页面 HTML 内容过短或为空')
  checkInlineScripts(html)

  let dom = html
  let mode = 'static-ast'
  const chrome = findChrome()
  if (chrome) {
    try {
      dom = execFileSync(chrome, [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-first-run',
        '--disable-extensions',
        '--virtual-time-budget=1000',
        '--dump-dom',
        url,
      ], { encoding: 'utf8', timeout: 8000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
      mode = 'headless-chrome'
    } catch {
      // Fall back to static HTML + JS AST check if Chrome fails in restricted sandbox
    }
  }

  for (const needle of options.expect ?? []) {
    if (!dom.includes(needle)) throw new Error(`页面渲染结果缺少预期元素或文案：${needle}`)
  }
  for (const bad of options.forbid ?? []) {
    if (dom.includes(bad)) throw new Error(`页面渲染结果包含禁止出现的错误文案：${bad}`)
  }
  return { ok: true, mode, bytes: Buffer.byteLength(dom), url }
}

if (process.argv[1] && process.argv[1].endsWith('browser-check.ts')) {
  const args = process.argv.slice(2)
  const url = args[0]
  if (!url) {
    console.error('Usage: node src/browser-check.ts <url> [--expect text] [--forbid text]')
    process.exit(2)
  }
  const expect: string[] = []
  const forbid: string[] = []
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--expect' && args[i + 1]) expect.push(args[++i])
    else if (args[i] === '--forbid' && args[i + 1]) forbid.push(args[++i])
  }
  runBrowserSmokeCheck(url, { expect, forbid })
    .then(result => { console.log(JSON.stringify(result)) })
    .catch(err => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1) })
}
