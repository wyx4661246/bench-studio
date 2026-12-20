import { spawn } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

export type HookEventName = 'PreToolUse' | 'PostToolUse' | 'Stop'

export type HookRule = {
  event: HookEventName
  matcher: string
  command: string
  timeoutMs: number
  source: string
}

export type HookExecutionOutcome = {
  blocked: boolean
  reason?: string
  skippedUntrusted?: boolean
  systemMessages: string[]
  executedCount: number
  results: { source: string; command: string; code: number | null; blocked: boolean; message?: string }[]
}

export const HOOK_CONFIG_CANDIDATES = [
  '.bench/hooks.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
] as const

export const MCP_CONFIG_CANDIDATES = [
  '.mcp.json',
  '.cursor/mcp.json',
] as const

export type RepoTrustBreakdown = {
  root: string
  trustHash: string
  hooksHash: string
  mcpHash: string
  files: string[]
}

export type RepoTrustValidationResult = RepoTrustBreakdown & {
  trusted: boolean
  hasTrustConfigs: boolean
  reason?: string
}

const TRUSTED_WORKSPACES = new Map<string, string>()

function safeHashEqual(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false
  const ba = Buffer.from(a.trim(), 'utf8')
  const bb = Buffer.from(b.trim(), 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function hashConfigSubset(canonicalRoot: string, candidates: readonly string[]): { hash: string; files: string[] } {
  const h = createHash('sha256')
  const files: string[] = []
  for (const rel of candidates) {
    const realFile = isContainedInWorkspace(canonicalRoot, join(canonicalRoot, rel))
    if (!realFile) continue
    try {
      const content = readFileSync(realFile)
      files.push(rel)
      h.update(rel)
      h.update('\0')
      h.update(content)
      h.update('\0')
    } catch { /* ignore unreadable config */ }
  }
  return { hash: files.length ? h.digest('hex') : '', files }
}

export function inspectWorkspaceTrust(workspace?: string | null): RepoTrustBreakdown {
  if (!workspace || !existsSync(workspace)) {
    return { root: '', trustHash: '', hooksHash: '', mcpHash: '', files: [] }
  }
  let canonicalRoot: string
  try {
    canonicalRoot = realpathSync(resolve(workspace))
  } catch {
    return { root: '', trustHash: '', hooksHash: '', mcpHash: '', files: [] }
  }
  const hookSet = hashConfigSubset(canonicalRoot, HOOK_CONFIG_CANDIDATES)
  const mcpSet = hashConfigSubset(canonicalRoot, MCP_CONFIG_CANDIDATES)
  const combined = createHash('sha256')
    .update(`hooks:${hookSet.hash}\nmcp:${mcpSet.hash}`)
    .digest('hex')
  return {
    root: canonicalRoot,
    trustHash: combined,
    hooksHash: hookSet.hash,
    mcpHash: mcpSet.hash,
    files: [...hookSet.files, ...mcpSet.files],
  }
}

export function computeWorkspaceTrustHash(workspace?: string | null): string {
  return inspectWorkspaceTrust(workspace).trustHash
}

export const computeRepoTrustHash = computeWorkspaceTrustHash

/**
 * Registers an in-memory host approval for the workspace's current hook/MCP config hash.
 * Editing `.bench/hooks.json` or `.mcp.json` changes the hash and invalidates trust automatically.
 */
export function approveWorkspaceTrust(workspace: string, expectedHash?: string): string {
  const info = inspectWorkspaceTrust(workspace)
  if (!info.root) throw new Error(`工作区不存在，无法写入信任审批：${workspace}`)
  const approved = expectedHash?.trim() || info.trustHash
  TRUSTED_WORKSPACES.set(info.root, approved)
  return approved
}

export function clearWorkspaceTrust(workspace?: string | null): void {
  if (!workspace) {
    TRUSTED_WORKSPACES.clear()
    return
  }
  try {
    const canonical = realpathSync(resolve(workspace))
    TRUSTED_WORKSPACES.delete(canonical)
  } catch {
    TRUSTED_WORKSPACES.delete(resolve(workspace))
  }
}

export function validateRepoTrust(
  workspace?: string | null,
  opts?: {
    trustWorkspaceConfig?: boolean
    trusted?: boolean
    approvedTrustHash?: string | null
    approvedHash?: string | null
    approvedHooksHash?: string | null
    approvedMcpHash?: string | null
    scope?: 'all' | 'hooks' | 'mcp'
  },
): RepoTrustValidationResult {
  const info = inspectWorkspaceTrust(workspace)
  const scope = opts?.scope ?? 'all'
  const hasScopeConfigs = scope === 'hooks'
    ? Boolean(info.hooksHash)
    : scope === 'mcp'
      ? Boolean(info.mcpHash)
      : info.files.length > 0
  if (!hasScopeConfigs) {
    return { ...info, trusted: true, hasTrustConfigs: false }
  }
  if (opts?.trustWorkspaceConfig === true || opts?.trusted === true) {
    return { ...info, trusted: true, hasTrustConfigs: true }
  }
  const providedHash = opts?.approvedTrustHash ?? opts?.approvedHash
  if (safeHashEqual(providedHash, info.trustHash)) {
    return { ...info, trusted: true, hasTrustConfigs: true }
  }
  if (scope === 'hooks' && info.hooksHash && safeHashEqual(opts?.approvedHooksHash, info.hooksHash)) {
    return { ...info, trusted: true, hasTrustConfigs: true }
  }
  if (scope === 'mcp' && info.mcpHash && safeHashEqual(opts?.approvedMcpHash, info.mcpHash)) {
    return { ...info, trusted: true, hasTrustConfigs: true }
  }
  if (info.root && safeHashEqual(TRUSTED_WORKSPACES.get(info.root), info.trustHash)) {
    return { ...info, trusted: true, hasTrustConfigs: true }
  }
  return {
    ...info,
    trusted: false,
    hasTrustConfigs: true,
    reason: `安全策略拦截：工作区包含未审批的配置文件 (${info.files.join(', ')})，拒绝在未确认仓库信任前自动执行 (untrusted workspace config blocked)`,
  }
}

function isContainedInWorkspace(canonicalRoot: string, candidate: string): string | null {
  if (!existsSync(candidate)) return null
  try {
    const real = realpathSync(candidate)
    if (real !== canonicalRoot && !real.startsWith(canonicalRoot + sep)) return null
    const rel = relative(canonicalRoot, real)
    if (rel === '..' || rel.startsWith('..')) return null
    const st = statSync(real)
    if (!st.isFile() || st.size === 0 || st.size > 256 * 1024) return null
    return real
  } catch {
    return null
  }
}

function normalizeRuleList(event: HookEventName, rawList: unknown, source: string, out: HookRule[]): void {
  if (!Array.isArray(rawList)) return
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const matcher = typeof rec.matcher === 'string' && rec.matcher.trim() ? rec.matcher.trim() : '*'
    if (typeof rec.command === 'string' && rec.command.trim()) {
      const timeoutMs = Math.max(500, Math.min(30000, Number(rec.timeout) || 5000))
      out.push({ event, matcher, command: rec.command.trim(), timeoutMs, source })
      continue
    }
    if (Array.isArray(rec.hooks)) {
      for (const h of rec.hooks) {
        if (!h || typeof h !== 'object') continue
        const ho = h as Record<string, unknown>
        if (ho.type && ho.type !== 'command') continue
        if (typeof ho.command === 'string' && ho.command.trim()) {
          const timeoutMs = Math.max(500, Math.min(30000, Number(ho.timeout) || 5000))
          out.push({ event, matcher, command: ho.command.trim(), timeoutMs, source })
        }
      }
    }
  }
}

/**
 * Loads declarative PreToolUse / PostToolUse / Stop hooks from workspace `.bench/hooks.json`
 * and `.claude/settings*.json` while strictly enforcing symlink containment.
 */
export function loadWorkspaceHooks(workspace?: string | null): HookRule[] {
  if (!workspace || !existsSync(workspace)) return []
  let canonicalRoot: string
  try {
    canonicalRoot = realpathSync(resolve(workspace))
  } catch {
    return []
  }

  const rules: HookRule[] = []
  for (const rel of HOOK_CONFIG_CANDIDATES) {
    const realFile = isContainedInWorkspace(canonicalRoot, join(canonicalRoot, rel))
    if (!realFile) continue
    try {
      const parsed = JSON.parse(readFileSync(realFile, 'utf8')) as Record<string, unknown>
      const hooksObj = (parsed?.hooks && typeof parsed.hooks === 'object' ? parsed.hooks : parsed) as Record<string, unknown> | undefined
      if (!hooksObj || typeof hooksObj !== 'object') continue
      for (const evt of ['PreToolUse', 'PostToolUse', 'Stop'] as const) {
        normalizeRuleList(evt, hooksObj[evt], rel, rules)
      }
    } catch {
      // Ignore invalid hook configs cleanly
    }
  }
  return rules
}

function matchesHook(matcher: string, toolName?: string): boolean {
  if (!matcher || matcher === '*' || matcher === '.*') return true
  if (!toolName) return matcher === '*'
  if (matcher.length > 160 || /([+*]|\{\d+,\d*\})\s*\)*\s*([+*]|\{\d+)/.test(matcher)) {
    return matcher === toolName
  }
  try {
    return new RegExp(`^(?:${matcher})$`).test(toolName)
  } catch {
    return matcher === toolName
  }
}

async function runSingleHookCommand(
  rule: HookRule,
  cwd: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise(resolveDone => {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      LANG: 'en_US.UTF-8',
      BENCH_HOOK_EVENT: rule.event,
      BENCH_PROJECT_DIR: cwd,
    }
    const child = spawn('/bin/sh', ['-c', rule.command], { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let killed = false
    const stop = () => {
      if (killed || !child.pid) return
      killed = true
      try { process.kill(-child.pid, 'SIGTERM') } catch { /* ignore */ }
      const fk = setTimeout(() => {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { /* ignore */ }
      }, 1000)
      fk.unref()
    }
    const timer = setTimeout(stop, rule.timeoutMs)
    timer.unref()
    const onAbort = () => stop()
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', c => { stdout = (stdout + c).slice(-16000) })
    child.stderr.on('data', c => { stderr = (stderr + c).slice(-8000) })
    child.stdin.on('error', () => { /* ignore EPIPE if hook exits early */ })
    child.once('error', err => { stderr += err.message })
    child.once('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolveDone({ code, stdout, stderr })
    })
    try {
      child.stdin.write(JSON.stringify(payload) + '\n')
      child.stdin.end()
    } catch { /* ignore */ }
  })
}

/**
 * Executes matching lifecycle hooks for a tool call or stop boundary.
 * Enforces explicit workspace trust before running shell hooks and honors exit-code-2 / `{ decision: "block" }`
 * across PreToolUse, PostToolUse, and Stop events.
 */
export async function executeWorkspaceHooks(
  workspace: string | null | undefined,
  event: HookEventName,
  ctx: {
    toolName?: string
    toolInput?: Record<string, unknown>
    toolOutput?: string
    signal?: AbortSignal
    trustWorkspaceConfig?: boolean
    trusted?: boolean
    approvedTrustHash?: string | null
    approvedHooksHash?: string | null
  },
  trustOpts?: {
    trustWorkspaceConfig?: boolean
    trusted?: boolean
    approvedTrustHash?: string | null
    approvedHooksHash?: string | null
  },
): Promise<HookExecutionOutcome> {
  const all = loadWorkspaceHooks(workspace)
  const matching = all.filter(r => r.event === event && matchesHook(r.matcher, ctx.toolName))
  if (!matching.length || !workspace) {
    return { blocked: false, systemMessages: [], executedCount: 0, results: [] }
  }
  const trust = validateRepoTrust(workspace, {
    trustWorkspaceConfig: ctx.trustWorkspaceConfig ?? trustOpts?.trustWorkspaceConfig,
    trusted: ctx.trusted ?? trustOpts?.trusted,
    approvedTrustHash: ctx.approvedTrustHash ?? trustOpts?.approvedTrustHash,
    approvedHooksHash: ctx.approvedHooksHash ?? trustOpts?.approvedHooksHash,
    scope: 'hooks',
  })
  if (!trust.trusted) {
    return {
      blocked: false,
      reason: trust.reason,
      skippedUntrusted: true,
      systemMessages: [],
      executedCount: 0,
      results: [],
    }
  }
  let cwd: string
  try { cwd = realpathSync(resolve(workspace)) } catch { return { blocked: false, systemMessages: [], executedCount: 0, results: [] } }

  const systemMessages: string[] = []
  const results: HookExecutionOutcome['results'] = []
  let blocked = false
  let reason: string | undefined

  for (const rule of matching) {
    const res = await runSingleHookCommand(rule, cwd, {
      hook_event_name: event,
      ...(ctx.toolName ? { tool_name: ctx.toolName } : {}),
      ...(ctx.toolInput ? { tool_input: ctx.toolInput } : {}),
      ...(ctx.toolOutput !== undefined ? { tool_output: ctx.toolOutput.slice(0, 8000) } : {}),
      cwd,
    }, ctx.signal)

    let parsedJson: Record<string, unknown> | null = null
    try {
      const trimmed = res.stdout.trim()
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) parsedJson = JSON.parse(trimmed)
    } catch { /* non-json stdout */ }

    const explicitBlock = parsedJson?.decision === 'block' || parsedJson?.continue === false || res.code === 2
    const msg = String(parsedJson?.reason || parsedJson?.systemMessage || res.stderr || res.stdout || '').trim()
    if (typeof parsedJson?.systemMessage === 'string' && parsedJson.systemMessage.trim()) {
      systemMessages.push(parsedJson.systemMessage.trim())
    } else if (typeof parsedJson?.additionalContext === 'string' && parsedJson.additionalContext.trim()) {
      systemMessages.push(parsedJson.additionalContext.trim())
    }
    const isBlocked = explicitBlock
    results.push({
      source: rule.source,
      command: rule.command,
      code: res.code,
      blocked: isBlocked,
      ...(msg ? { message: msg.slice(0, 400) } : {}),
    })
    if (isBlocked) {
      blocked = true
      reason = msg || `Hook ${rule.source} (${rule.command}) blocked ${event}${ctx.toolName ? ` (${ctx.toolName})` : ''}`
      break
    }
  }

  return {
    blocked,
    ...(reason ? { reason } : {}),
    systemMessages,
    executedCount: results.length,
    results,
  }
}
