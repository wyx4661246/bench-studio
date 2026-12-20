import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { InfraBindingContract } from './infra-contract.ts'
import type { AntiStubViolation } from './quality-gates.ts'

const GIT_EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export type VerifyWorkspaceOptions = {
  cwd?: string
  base?: string
  head?: string
  url?: string
  requireCdp?: boolean
  envKeys?: string[]
  qaLockPath?: string
}

export type VerifyWorkspaceReport = {
  schemaVersion: 'bench.verify.v1'
  ok: boolean
  cwd: string
  stack: {
    ecosystem: string
    isBrownfield: boolean
    constitutionId: string
    fileCount: number
    verifyCommand: string | null
    previewCommand: string
  }
  antiStub: {
    ok: boolean
    gitRepo: boolean
    baseRef: string
    headRef: string
    checkedFiles: number
    violations: AntiStubViolation[]
  }
  mockLedger: {
    ok: boolean
    probedHealth: boolean
    mockOrDegradedCount: number
    internalTempCount: number
    realExternalCount: number
    expiredMocks: string[]
    undeclaredSuspectFiles: string[]
    summary: string
  }
  diagnostics: {
    ok: boolean
    checkedFiles: number
    failures: { file: string; tool: string; errors: string[] }[]
  }
  infraContract: {
    ok: boolean
    checkedBindings: number
    prodFailFastVerified: boolean
    violations: string[]
  }
  qaLock: {
    checked: boolean
    ok: boolean
    lockFile: string | null
    error?: string
  }
  browser: {
    checked: boolean
    ok: boolean
    mode: string
    requireCdp: boolean
    consoleErrors: string[]
    pageErrors: string[]
    failedRequests: string[]
    error?: string
  }
}

export type ParsedCliCommand =
  | { kind: 'verify'; options: VerifyWorkspaceOptions; json: boolean; quiet: boolean }
  | { kind: 'mcp'; cwd: string }
  | {
      kind: 'server'
      demo: boolean
      lang?: 'en' | 'zh'
      portFlag?: string
      dataDirFlag?: string
      cwd?: string
      host?: string
      noOpen: boolean
    }

const GATE_RULE_MAP: [RegExp, string][] = [
  [/残留\s*TODO\/FIXME/i, 'Residual TODO/FIXME marker'],
  [/未实现占位异常\s*\(Not Implemented\)/i, 'Unimplemented placeholder error (Not Implemented)'],
  [/未实现占位异常\s*\(NotImplemented(?:Error)?\)/i, 'Unimplemented placeholder error (NotImplemented)'],
  [/界面\/代码中包含占位(?:文案)?/i, 'Placeholder copy detected in code or UI'],
  [/伪造静态鉴权凭据/i, 'Hardcoded fake/mock auth credential'],
  [/残留未替换的伪调用注释/i, 'Unreplaced mock implementation/response comment'],
  [/预留无挂牌万能静态验证码后门/i, 'Hardcoded backdoor static OTP/PIN code'],
  [/假延迟伪装外部大模型/i, 'Simulated LLM call via setTimeout stub'],
  [/禁用浏览器原生弹窗\s*\(window\.alert/i, 'Forbidden native browser dialog (window.alert/confirm/prompt)'],
  [/禁用浏览器原生弹窗\s*\(alert/i, 'Forbidden native browser dialog (alert/confirm/prompt)'],
  [/空点击\/提交事件处理器/i, 'Empty click/submit event handler'],
  [/禁止将研发接口调试脚手架/i, 'Developer API debug scaffold shipped as end-user UI'],
  [/纯本机真实闭环运行（0 未挂牌外部仿真桩 · 0 隐式伪调用）/i, 'Pure local real-path execution (0 undeclared external stubs, 0 silent impersonations)'],
]

/** Normalizes known Chinese gate diagnostic messages into English for CI/CLI/MCP consumers. */
export function normalizeGateMessageToEn(raw: string): string {
  const s = String(raw ?? '').trim()
  if (!s) return s
  for (const [rx, en] of GATE_RULE_MAP) {
    if (rx.test(s)) return en
  }
  const lockMatch = s.match(/^(?:Locked QA contract modified\s*\(([^)]+)\)\s*\/\s*)?锁定契约发生变化[:：]\s*(.+)$/)
  if (lockMatch) return `Locked QA contract modified: ${lockMatch[2] || lockMatch[1]}`
  const buildBoundMatch = s.match(/^Build stage cannot modify locked contract or design path\s*\/\s*.+?[:：]\s*(.+)$/)
  if (buildBoundMatch) return `Build stage cannot modify locked contract or design path: ${buildBoundMatch[1]}`
  const scopeMatch = s.match(/^变更超出方案写入范围[:：]\s*(.+)$/)
  if (scopeMatch) return `Changes exceed allowed paths: ${scopeMatch[1]}`
  const expItemMatch = s.match(/^(.+?)\s*\(残留\s*\/\/\s*TEMP_MOCK(?:\s+sunset=([A-Za-z0-9_-]+))?\s*临时桩未转正\)$/)
  if (expItemMatch) {
    return `${expItemMatch[1]} (unpromoted TEMP_MOCK marker${expItemMatch[2] ? ` sunset=${expItemMatch[2]}` : ''})`
  }
  const expSunsetMatch = s.match(/^(.+?)\s*\(([^，,)]+)，应于\s*(.+?)\s*前替换为真实现\)$/)
  if (expSunsetMatch) {
    return `${expSunsetMatch[1]} (${expSunsetMatch[2]}; must be replaced before ${expSunsetMatch[3]})`
  }
  const expMockMatch = s.match(/^拦截\s*(\d+)\s*项逾期未转正的内部临时 Mock（(.+)），请/)
  if (expMockMatch) {
    const items = expMockMatch[2].split('；').map(part => normalizeGateMessageToEn(part.trim())).join('; ')
    return `Blocked ${expMockMatch[1]} expired internal temporary mock(s): ${items}`
  }
  const undMockMatch = s.match(/^拦截\s*(\d+)\s*个未挂牌隐式伪调用文件[（(](.+?)[）)]/)
  if (undMockMatch) return `Blocked ${undMockMatch[1]} undeclared silent mock impersonation file(s): ${undMockMatch[2]}`
  const declMatch = s.match(/^已透明挂牌\s*(\d+)\s*项依赖[（(](.+?)[）)]/)
  if (declMatch) return `Declared ${declMatch[1]} external integration(s) explicitly`
  const missEnvEx = s.match(/^缺少\s*`\.env\.example`.*?[（(]须列出\s*(.+?)\s*的/)
  if (missEnvEx) return `Missing .env.example environment contract template (must list: ${missEnvEx[1]})`
  const missKeysEx = s.match(/^`\.env\.example`\s*未覆盖以下已登记基础设施环境变量[:：]\s*(.+)$/)
  if (missKeysEx) return `.env.example is missing required env keys: ${missKeysEx[1]}`
  const missCompose = s.match(/^缺少\s*`docker-compose\.yml`.*?[（(]架构已选定外部基础设施[:：]\s*(.+?)[，,]/)
  if (missCompose) return `Missing docker-compose.yml for external infrastructure (${missCompose[1]})`
  const missSql = s.match(/^缺少生产数据库\s*SQL.*?\(如\s*`([^`]+)`.*?对应\s*(.+?)\s*方言\)/)
  if (missSql) return `Missing production SQL migration script (e.g. ${missSql[1]} for ${missSql[2]})`
  const leakedSec = s.match(/^检测到真实敏感连接串\/密钥被明文写入仓库文件[:：]\s*([^（(]+)/)
  if (leakedSec) return `Plaintext secrets committed in files: ${leakedSec[1].trim()}`
  const unrefEnv = s.match(/^后端源码未读取环境变量\s*([^（(]+)/)
  if (unrefEnv) return `Backend source code does not reference required env var(s): ${unrefEnv[1].trim()}`
  const cdpTimeout = s.match(/^(.+?)\s*超时$/)
  if (cdpTimeout) return `${cdpTimeout[1].trim()} timed out`
  return s
}

function readGitSafe(cwd: string, ...args: string[]): { ok: boolean; stdout: string } {
  try {
    const stdout = execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    })
    return { ok: true, stdout: stdout.replace(/\n$/, '') }
  } catch {
    return { ok: false, stdout: '' }
  }
}

/** Resolves git diff refs for a repository cleanly across multi-commit, single-commit, and explicit ref pairs. */
export function resolveGitDiffRefs(
  cwd: string,
  baseOpt?: string,
  headOpt?: string,
): { isGitRepo: boolean; hasHead: boolean; baseRef: string; headRef: string } {
  const inside = readGitSafe(cwd, 'rev-parse', '--is-inside-work-tree')
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return { isGitRepo: false, hasHead: false, baseRef: '', headRef: '' }
  }
  const hasHead = readGitSafe(cwd, 'rev-parse', '--verify', 'HEAD').ok
  if (baseOpt && headOpt) {
    return { isGitRepo: true, hasHead, baseRef: baseOpt, headRef: headOpt }
  }
  if (!hasHead) {
    return { isGitRepo: true, hasHead: false, baseRef: '', headRef: '' }
  }
  if (baseOpt) {
    return { isGitRepo: true, hasHead: true, baseRef: baseOpt, headRef: headOpt || 'HEAD' }
  }
  const hasParent = readGitSafe(cwd, 'rev-parse', '--verify', 'HEAD~1').ok
  return {
    isGitRepo: true,
    hasHead: true,
    baseRef: hasParent ? 'HEAD~1' : GIT_EMPTY_TREE,
    headRef: headOpt || 'HEAD',
  }
}

function readFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === flag && args[i + 1] && !args[i + 1].startsWith('-')) return args[i + 1]
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1)
  }
  return undefined
}

export function parseCliArgs(args: readonly string[]): ParsedCliCommand {
  const sub = args[0] && !args[0].startsWith('-') ? args[0] : ''
  const rest = sub ? args.slice(1) : args

  if (sub === 'mcp') {
    const cwd = readFlagValue(rest, '--cwd') ?? process.cwd()
    return { kind: 'mcp', cwd }
  }

  if (sub === 'verify') {
    const envRaw = readFlagValue(rest, '--env-keys') ?? ''
    const envKeys = envRaw
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    return {
      kind: 'verify',
      json: rest.includes('--json'),
      quiet: rest.includes('--quiet'),
      options: {
        cwd: readFlagValue(rest, '--cwd') ?? process.cwd(),
        base: readFlagValue(rest, '--base'),
        head: readFlagValue(rest, '--head'),
        url: readFlagValue(rest, '--url'),
        requireCdp: rest.includes('--require-cdp'),
        envKeys,
        qaLockPath: readFlagValue(rest, '--qa-lock'),
      },
    }
  }

  const langArg = readFlagValue(args, '--lang')
  return {
    kind: 'server',
    demo: args.includes('--demo') || process.env.BENCH_DEMO === '1',
    lang: (langArg === 'en' || langArg === 'zh') ? langArg : undefined,
    portFlag: readFlagValue(args, '--port'),
    dataDirFlag: readFlagValue(args, '--data-dir'),
    cwd: readFlagValue(args, '--cwd'),
    host: readFlagValue(args, '--host'),
    noOpen: args.includes('--no-open') || process.env.BENCH_NO_BROWSER === '1' || Boolean(process.env.CI),
  }
}

/** Runs deterministic headless workspace verification across Anti-Stub, Mock Ledger, Diagnostics, Infra, QA Lock & CDP. */
export async function verifyWorkspace(options: VerifyWorkspaceOptions = {}): Promise<VerifyWorkspaceReport> {
  const rawCwd = resolve(options.cwd ?? process.cwd())
  if (!existsSync(rawCwd) || !statSync(rawCwd).isDirectory()) {
    throw new Error(`Workspace directory does not exist: ${rawCwd}`)
  }
  const cwd = realpathSync(rawCwd)

  const [
    { runAntiStubGate, probeTargetMockLedger, runBrowserRuntimeSmoke },
    { detectProjectStack, runPostEditDiagnostics },
    { runInfraContractGate },
    { verifyDiff },
  ] = await Promise.all([
    import('./quality-gates.ts'),
    import('./brownfield.ts'),
    import('./infra-contract.ts'),
    import('./runtime-helpers.ts'),
  ])

  const stackProfile = detectProjectStack(cwd)
  const gitRefs = resolveGitDiffRefs(cwd, options.base, options.head)

  const violationMap = new Map<string, AntiStubViolation>()
  let checkedFiles = 0

  if (gitRefs.isGitRepo && gitRefs.baseRef && gitRefs.headRef) {
    const committed = runAntiStubGate(cwd, gitRefs.baseRef, gitRefs.headRef)
    checkedFiles += committed.checkedFiles
    for (const v of committed.violations) {
      const normalized = { ...v, rule: normalizeGateMessageToEn(v.rule) }
      violationMap.set(`${v.file}:${v.line}:${normalized.rule}`, normalized)
    }
    if (!options.base && !options.head && gitRefs.hasHead) {
      const dirty = runAntiStubGate(cwd, 'HEAD', '--')
      checkedFiles = Math.max(checkedFiles, dirty.checkedFiles)
      for (const v of dirty.violations) {
        const normalized = { ...v, rule: normalizeGateMessageToEn(v.rule) }
        violationMap.set(`${v.file}:${v.line}:${normalized.rule}`, normalized)
      }
    }
  }
  const antiStubViolations = [...violationMap.values()]
  const antiStubOk = antiStubViolations.length === 0

  // Run fast post-edit syntax/parse diagnostics on changed files (up to 30)
  const diagFiles = new Set<string>()
  if (gitRefs.isGitRepo && gitRefs.baseRef && gitRefs.headRef) {
    const diffOut = readGitSafe(cwd, 'diff', '--name-only', '--no-renames', '-z', gitRefs.baseRef, gitRefs.headRef)
    for (const rel of diffOut.stdout.split('\0').filter(Boolean)) {
      if (diagFiles.size >= 30) break
      if (existsSync(join(cwd, rel))) diagFiles.add(rel)
    }
    if (!options.base && !options.head && gitRefs.hasHead) {
      const dirtyOut = readGitSafe(cwd, 'diff', '--name-only', '--no-renames', '-z', 'HEAD', '--')
      for (const rel of dirtyOut.stdout.split('\0').filter(Boolean)) {
        if (diagFiles.size >= 30) break
        if (existsSync(join(cwd, rel))) diagFiles.add(rel)
      }
    }
  }
  let diagCheckedCount = 0
  const diagFailures: { file: string; tool: string; errors: string[] }[] = []
  for (const rel of diagFiles) {
    const res = runPostEditDiagnostics(cwd, rel)
    if (res.checked) {
      diagCheckedCount++
      if (!res.ok) {
        diagFailures.push({ file: rel, tool: res.tool, errors: res.errors })
      }
    }
  }
  const diagnosticsOk = diagFailures.length === 0

  // Probe Mock Ledger (and live /api/health when --url is given)
  const mockRaw = await probeTargetMockLedger(options.url ?? '', cwd, { isFinalMilestone: true })
  const mockLedger = {
    ok: mockRaw.ok,
    probedHealth: mockRaw.probedHealth,
    mockOrDegradedCount: mockRaw.mockOrDegradedCount,
    internalTempCount: mockRaw.internalTempCount,
    realExternalCount: mockRaw.realExternalCount,
    expiredMocks: mockRaw.expiredMocks.map(normalizeGateMessageToEn),
    undeclaredSuspectFiles: mockRaw.undeclaredSuspectFiles,
    summary: normalizeGateMessageToEn(mockRaw.summary),
  }

  // Run Infra Contract gate when envKeys are specified
  const envKeys = (options.envKeys ?? []).map(k => k.trim()).filter(Boolean)
  const bindings: InfraBindingContract[] = envKeys.map(envKey => ({
    envKey,
    category: /DATABASE|POSTGRES|MYSQL|MONGO/i.test(envKey)
      ? 'database'
      : /REDIS|CACHE/i.test(envKey)
      ? 'cache'
      : /LLM|OPENAI|ANTHROPIC|DEEPSEEK/i.test(envKey)
      ? 'llm'
      : /S3|BUCKET|MINIO|OSS/i.test(envKey)
      ? 'storage'
      : 'external_api',
    label: envKey,
    targetEngine: /POSTGRES|PG/i.test(envKey) ? 'PostgreSQL' : envKey,
    requiredInProd: true,
    provisionMode: 'adapter_fallback',
    hasSecret: false,
    maskedPreview: '',
    probeStatus: 'fallback_active',
    probeDetail: 'cli-verify',
    probedAt: null,
  }))
  const infraRaw = await runInfraContractGate(cwd, bindings, { previewCommand: stackProfile.previewCommand })
  const infraContract = {
    ok: infraRaw.ok,
    checkedBindings: infraRaw.checkedBindings,
    prodFailFastVerified: infraRaw.prodFailFastVerified,
    violations: infraRaw.violations.map(normalizeGateMessageToEn),
  }

  // Optional SHA-256 QA Lock check (.bench/qa-lock.json or --qa-lock)
  const explicitLock = options.qaLockPath ? resolve(cwd, options.qaLockPath) : ''
  const autoLock = join(cwd, '.bench', 'qa-lock.json')
  const lockPath = explicitLock || (existsSync(autoLock) ? autoLock : '')
  const qaLock: VerifyWorkspaceReport['qaLock'] = {
    checked: false,
    ok: true,
    lockFile: lockPath || null,
  }
  if (lockPath) {
    qaLock.checked = true
    try {
      const cfg = JSON.parse(readFileSync(lockPath, 'utf8')) as {
        baselineCommit?: string
        paths?: string[]
        anchors?: { file: string; sha256: string }[]
      }
      if (!cfg.baselineCommit || !Array.isArray(cfg.anchors)) {
        throw new Error('Invalid qa-lock JSON: expected baselineCommit and anchors[]')
      }
      verifyDiff({
        baselineCommit: cfg.baselineCommit,
        rule: {
          repoId: 'app',
          baseline: cfg.baselineCommit,
          paths: Array.isArray(cfg.paths) && cfg.paths.length ? cfg.paths : ['.'],
          anchors: cfg.anchors,
          checks: [],
        },
      } as unknown as Parameters<typeof verifyDiff>[0], cwd, gitRefs.headRef || 'HEAD')
    } catch (err) {
      qaLock.ok = false
      qaLock.error = normalizeGateMessageToEn(err instanceof Error ? err.message : String(err))
    }
  }

  // Optional live URL Browser Runtime & Craft Gate
  const requireCdp = Boolean(options.requireCdp)
  const browser: VerifyWorkspaceReport['browser'] = {
    checked: false,
    ok: true,
    mode: 'skipped',
    requireCdp,
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
  }
  if (options.url) {
    browser.checked = true
    const smoke = await runBrowserRuntimeSmoke(options.url, { enforceDesignCraft: true })
    browser.mode = smoke.mode
    browser.consoleErrors = smoke.consoleErrors
    browser.pageErrors = smoke.pageErrors
    browser.failedRequests = smoke.failedRequests
    browser.ok = smoke.ok && (!requireCdp || smoke.mode === 'chrome-cdp')
    if (requireCdp && smoke.mode !== 'chrome-cdp') {
      browser.error = 'Headless Chrome/Chromium binary not found; --require-cdp forbids static fallback'
    } else if (smoke.error) {
      browser.error = normalizeGateMessageToEn(smoke.error)
    }
  } else if (requireCdp) {
    browser.checked = true
    browser.mode = 'missing-url'
    browser.ok = false
    browser.error = '--require-cdp requires --url <target-url>'
  }

  const ok = antiStubOk && mockLedger.ok && diagnosticsOk && infraContract.ok && qaLock.ok && browser.ok

  return {
    schemaVersion: 'bench.verify.v1',
    ok,
    cwd,
    stack: {
      ecosystem: stackProfile.ecosystem,
      isBrownfield: stackProfile.isBrownfield,
      constitutionId: stackProfile.constitutionId,
      fileCount: stackProfile.fileCount,
      verifyCommand: stackProfile.verifyCommand?.label ?? null,
      previewCommand: stackProfile.previewCommand,
    },
    antiStub: {
      ok: antiStubOk,
      gitRepo: gitRefs.isGitRepo,
      baseRef: gitRefs.baseRef,
      headRef: gitRefs.headRef,
      checkedFiles,
      violations: antiStubViolations,
    },
    mockLedger,
    diagnostics: {
      ok: diagnosticsOk,
      checkedFiles: diagCheckedCount,
      failures: diagFailures,
    },
    infraContract,
    qaLock,
    browser,
  }
}

function formatVerifyTextReport(report: VerifyWorkspaceReport): string {
  const lines = [
    `Bench Studio Verify (${report.ok ? 'PASS' : 'FAIL'}) · ${report.cwd}`,
    `  Stack: ${report.stack.ecosystem} (${report.stack.isBrownfield ? 'brownfield' : 'greenfield'}, ${report.stack.fileCount} files)`,
    `  Anti-Stub Gate: ${report.antiStub.ok ? 'PASS' : 'FAIL'} (${report.antiStub.checkedFiles} diff file(s), ${report.antiStub.violations.length} violation(s))`,
    `  Mock Ledger: ${report.mockLedger.ok ? 'PASS' : 'FAIL'} — ${report.mockLedger.summary}`,
    `  Post-Edit Diagnostics: ${report.diagnostics.ok ? 'PASS' : 'FAIL'} (${report.diagnostics.checkedFiles} checked, ${report.diagnostics.failures.length} failure(s))`,
  ]
  if (report.infraContract.checkedBindings > 0) {
    lines.push(`  Infra Contract: ${report.infraContract.ok ? 'PASS' : 'FAIL'} (${report.infraContract.checkedBindings} binding(s), fail-fast=${report.infraContract.prodFailFastVerified})`)
  }
  if (report.qaLock.checked) {
    lines.push(`  QA SHA-256 Lock: ${report.qaLock.ok ? 'PASS' : 'FAIL'}${report.qaLock.error ? ` — ${report.qaLock.error}` : ''}`)
  }
  if (report.browser.checked) {
    lines.push(`  Browser Gate (${report.browser.mode}): ${report.browser.ok ? 'PASS' : 'FAIL'}${report.browser.error ? ` — ${report.browser.error}` : ''}`)
  }
  for (const v of report.antiStub.violations) {
    lines.push(`  [anti-stub] ${v.file}:${v.line} — ${v.rule} (${v.snippet})`)
  }
  for (const f of report.diagnostics.failures) {
    lines.push(`  [diag] ${f.file} (${f.tool}): ${f.errors.join(' | ')}`)
  }
  for (const err of report.infraContract.violations) {
    lines.push(`  [infra] ${err}`)
  }
  return lines.join('\n')
}

export async function runCli(args: readonly string[]): Promise<void> {
  const cmd = parseCliArgs(args)

  if (cmd.kind === 'mcp') {
    const { startBenchMcpStdioServer } = await import('./mcp-server.ts')
    await startBenchMcpStdioServer({ defaultCwd: cmd.cwd })
    return
  }

  if (cmd.kind === 'verify') {
    try {
      const report = await verifyWorkspace(cmd.options)
      if (!cmd.quiet) {
        if (cmd.json) {
          process.stdout.write(JSON.stringify(report, null, 2) + '\n')
        } else {
          process.stdout.write(formatVerifyTextReport(report) + '\n')
        }
      }
      if (!report.ok) process.exitCode = 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (cmd.json) {
        process.stdout.write(JSON.stringify({ schemaVersion: 'bench.verify.v1', ok: false, error: message }, null, 2) + '\n')
      } else if (!cmd.quiet) {
        process.stderr.write(`Bench Studio verify error: ${message}\n`)
      }
      process.exitCode = 1
    }
    return
  }

  // Server / Studio UI mode (lazy-imports server.ts + SQLite stores only when needed)
  if (cmd.lang) process.env.BENCH_LANG = cmd.lang
  if (cmd.dataDirFlag) process.env.HARNESS_DATA_DIR = cmd.dataDirFlag

  const { startApp, defaultDataDir } = await import('./server.ts')
  const dataDir = defaultDataDir()
  const requestedPort = cmd.portFlag !== undefined
    ? Number(cmd.portFlag)
    : (process.env.HARNESS_PORT !== undefined ? Number(process.env.HARNESS_PORT) : 4190)

  let app: Awaited<ReturnType<typeof startApp>>
  try {
    app = await startApp(dataDir, requestedPort, {
      demo: cmd.demo,
      ...(cmd.cwd ? { cwd: cmd.cwd } : {}),
      ...(cmd.host ? { host: cmd.host } : {}),
    })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (requestedPort !== 0 && code === 'EADDRINUSE' && cmd.portFlag === undefined && process.env.HARNESS_PORT === undefined) {
      app = await startApp(dataDir, 0, {
        demo: cmd.demo,
        ...(cmd.cwd ? { cwd: cmd.cwd } : {}),
        ...(cmd.host ? { host: cmd.host } : {}),
      })
    } else {
      throw error
    }
  }

  const hashTarget = cmd.demo ? '#project/demo-support-copilot/flow' : ''
  const queryLang = cmd.lang ? `?lang=${cmd.lang}` : ''
  const launchUrl = `${app.url}/${queryLang}${hashTarget}`

  console.log(`\nBench Studio is running at ${launchUrl}`)
  console.log(`Data directory: ${dataDir}`)
  if (app.cwd) console.log(`Target workspace: ${app.cwd}`)
  if (cmd.demo) {
    console.log('Demo mode enabled: pre-seeded "Support Copilot (Demo)" with 4-view Architecture Sandbox, Vertical Slicing, Anti-Mock Ledger & Git Diff (no API key required).')
  } else {
    console.log('Tip: run `bench-studio verify` for headless CI checks, `bench-studio mcp` for stdio MCP tools, or pass `--demo` for a zero-key showcase.')
  }
  console.log('')

  if (!cmd.noOpen) {
    const opener: [string, string[]] = process.platform === 'darwin'
      ? ['open', [launchUrl]]
      : process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', launchUrl]]
      : ['xdg-open', [launchUrl]]
    try {
      const child = spawn(opener[0], opener[1], { detached: true, stdio: 'ignore' })
      child.unref()
    } catch { /* ignore headless browser open failure */ }
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().catch(error => { console.error(error); process.exitCode = 1 }))
  }
}
