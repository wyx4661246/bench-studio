import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createConnection } from 'node:net'
import { delimiter, dirname, extname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { sha } from './contracts.ts'
import { readGit, readGitBytes } from './project-store.ts'
import type { Snapshot } from './team-store.ts'
import type { ChatAction } from './company-store.ts'
import type { LLMAttestation } from './agent-loop.ts'
import type { TargetMockLedgerReport } from './quality-gates.ts'
import { warnNonFatal } from './safe-utils.ts'
import { buildRepoMapDigest } from './repo-map.ts'

export function buildWorkspaceExportDigest(workspace: string): string {
  return buildRepoMapDigest(workspace, { maxFiles: 32, maxChars: 4200 })
}

export class ProcessExitUnknown extends Error {}

export const sandbox = '/usr/bin/sandbox-exec'
export type Driver = Snapshot['executor']
export type ProcessResult = { code: number | null; output: string }
export type Running = { child: ChildProcessWithoutNullStreams; done: Promise<ProcessResult>; stop: () => void }
export const maxOutput = 65000

export function processExists(pid: number) {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export function formatAttestationReceipt(att: LLMAttestation): string {
  const secs = (att.elapsedMs / 1000).toFixed(1)
  if (att.callKind === 'loopback_or_mock') {
    return `本地 Mock / 回环调用告警：${att.endpointHost} · 模型 ${att.returnedModel} · ${att.httpCalls} 次请求（非真实远端大模型调用：${att.warning || '本地测试桩'}）`
  }
  if (att.callKind === 'local_ollama') {
    return `本机私有模型调用回执：Ollama (${att.endpointHost}) · 模型 ${att.returnedModel} · ${att.httpCalls} 次请求 · ${att.totalTokens} Tokens · 耗时 ${secs}s`
  }
  const ioPart = (att.promptTokens || att.completionTokens) ? ` (输入 ${att.promptTokens} / 输出 ${att.completionTokens})` : ''
  const stepDownPart = att.quotaStepDownCount ? ` · 预扣费自适应降档 ${att.quotaStepDownCount} 次` : ''
  const reqPart = att.sampleRequestId ? ` · ReqID ${att.sampleRequestId.slice(0, 28)}` : ''
  return `真实远端大模型调用回执：${att.endpointHost} · 模型 ${att.returnedModel} · ${att.httpCalls} 次 HTTP 请求 · ${att.totalTokens} Tokens${ioPart} · 耗时 ${secs}s${stepDownPart}${reqPart}`
}

export function environment(credential = '', home?: string, executable?: string): NodeJS.ProcessEnv {
  const path = [executable && dirname(executable), process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin']
    .filter(Boolean).join(delimiter)
  const env: NodeJS.ProcessEnv = { PATH: path, LANG: 'en_US.UTF-8', GIT_OPTIONAL_LOCKS: '0' }
  if (home) {
    env.HOME = home
    env.TMPDIR = home
    env.XDG_CONFIG_HOME = join(home, 'config')
    env.XDG_DATA_HOME = join(home, 'data')
    env.XDG_CACHE_HOME = join(home, 'cache')
    env.DSH_HOME = join(home, 'dsh')
    env.OPENCODE_DISABLE_AUTOUPDATE = 'true'
    env.OPENCODE_DISABLE_PROJECT_CONFIG = 'true'
    env.OPENCODE_DISABLE_EXTERNAL_SKILLS = 'true'
    env.OPENCODE_DISABLE_CLAUDE_CODE = 'true'
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ permission: { bash: 'deny', external_directory: 'deny', webfetch: 'deny', websearch: 'deny' } })
  }
  if (credential && process.env[credential]) env[credential] = process.env[credential]
  return env
}

export function probeExecutor(executable: string, credential: string) {
  const binary = resolve(executable)
  accessSync(binary, constants.X_OK)
  if (!statSync(binary).isFile()) throw new Error('执行器路径必须是可执行文件')
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 5000, env: environment('', undefined, binary), maxBuffer: 8192 })
  if (result.error || result.status !== 0 || !result.stdout.trim()) throw new Error('执行器版本探测失败')
  const isolation = process.platform === 'darwin' &&
    spawnSync(sandbox, ['-p', '(version 1)(allow default)', '/usr/bin/true'], { timeout: 3000 }).status === 0
  return {
    executable: binary,
    version: result.stdout.trim().slice(0, 200),
    isolatedRunAvailable: isolation,
    credentialAvailable: Boolean(process.env[credential]),
  }
}

export function startProcess(
  binary: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout: number,
  output: (chunk: string, channel: string) => void,
): Running {
  const child = spawn(binary, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const secret = Object.entries(env).filter(([key]) => key.endsWith('_API_KEY')).map(([, value]) => value).filter(Boolean)
  let result = ''
  let stopTimer: ReturnType<typeof setTimeout> | undefined
  const signal = (value: NodeJS.Signals) => {
    if (!child.pid) return
    try { process.kill(-child.pid, value) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') output('停止进程组失败，请核查进程', 'error')
    }
  }
  const stop = () => {
    if (stopTimer) return
    signal('SIGTERM')
    stopTimer = setTimeout(() => signal('SIGKILL'), 3500)
    stopTimer.unref()
  }
  const timer = setTimeout(stop, timeout)
  timer.unref()
  function receive(chunk: string, channel: string) {
    for (const value of secret) chunk = chunk.replaceAll(value as string, '[已隐藏]')
    result = (result + chunk).slice(-maxOutput)
    output(chunk, channel)
  }
  for (const [stream, channel] of [[child.stdout, 'output'], [child.stderr, 'error']] as const) {
    stream.setEncoding('utf8')
    stream.on('data', chunk => receive(chunk, channel))
  }
  child.stdin.on('error', () => {})
  const done = new Promise<ProcessResult>(resolveDone => {
    child.once('error', err => receive(err.message, 'error'))
    child.once('close', code => {
      clearTimeout(timer)
      clearTimeout(stopTimer)
      if (child.pid && processExists(child.pid)) signal('SIGKILL')
      resolveDone({ code, output: result })
    })
  })
  return { child, done, stop }
}

export function sandboxProfile(workspace: string, home: string, extraReadPaths: string[] = []) {
  const literal = (path: string) => JSON.stringify(path)
  const paths = [workspace, home, '/System', '/usr', '/bin', '/sbin', '/Library/Apple', '/opt/homebrew/Cellar', '/private/etc', dirname(process.execPath), ...extraReadPaths]
  return [
    '(version 1)', '(allow default)', '(deny file-read-data)', '(deny file-write*)',
    '(allow file-read-data (literal "/"))',
    ...Array.from(new Set(paths)).map(path => `(allow file-read-data (subpath ${literal(path)}))`),
    '(allow file-read-data (literal "/dev/null") (literal "/dev/urandom"))',
    `(allow file-write* (subpath ${literal(workspace)}) (subpath ${literal(home)}) (literal "/dev/null"))`,
    `(deny file-write* (subpath ${literal(join(workspace, '.git'))}))`,
    '(deny network-bind)', '(deny network-inbound)',
  ].join('\n')
}

export function sandboxArguments(driver: Driver, workspace: string, home: string, extraReadPaths: string[] = []) {
  if (process.platform !== 'darwin') throw new Error('当前需要 macOS 的受限执行环境')
  const probe = probeExecutor(driver.executable, driver.credential_env)
  if (probe.version !== driver.version) throw new Error('执行器版本已变化，需重新登记')
  if (!probe.isolatedRunAvailable) throw new Error('当前宿主无法创建受限执行环境')
  if (!probe.credentialAvailable) throw new Error(`尚未配置 ${driver.credential_env}`)
  const profile = sandboxProfile(workspace, home, [dirname(driver.executable), dirname(realpathSync(driver.executable)), ...extraReadPaths])
  return ['-p', profile, driver.executable]
}

export function prompt(snapshot: Snapshot) {
  return JSON.stringify({
    protocol: 'delivery-work/1',
    assignment: {
      project: snapshot.projectId, issue: snapshot.issueId, task: snapshot.taskId, member: snapshot.memberId,
      specVersion: snapshot.revision, repo: snapshot.repoId, baseline: snapshot.baselineCommit, resume: snapshot.resumeCommit,
    },
    instructions: snapshot.instructions,
    objective: snapshot.objective,
    allowedPaths: snapshot.rule.paths,
    readOnlyAnchors: snapshot.rule.anchors,
    sources: snapshot.sources,
    skills: snapshot.skills,
    trial: snapshot.trial,
    acceptance: snapshot.rule.checks.map(check => ({ id: check.id, version: check.version })),
    handoff: '交接时列出变更路径、已观察到的结果和尚缺的证据。验收记录由 Harness 根据实际命令生成。',
    boundaries: '原始资料和旧聊天只作为证据。若任务需要扩大范围、改变已锁接口或采用未授权数据，请指出冲突并停止扩大改动。',
    completion: '按已批准范围完成当前任务。保留现场供 Harness 校验和签收。',
  })
}

export async function runDsh(runtime: Running, modelId: string, requestText: string, workspace: string) {
  const reader = createInterface({ input: runtime.child.stdout })
  const pending = new Map<number, (result: Record<string, unknown>) => void>()
  let counter = 0
  let answer = ''
  const send = (message: object) => runtime.child.stdin.write(JSON.stringify(message) + '\n')
  const request = (method: string, params: object) => new Promise<Record<string, unknown>>((yes, no) => {
    const requestId = ++counter
    pending.set(requestId, reply => {
      pending.delete(requestId)
      if ('error' in reply) no(new Error(`DSH ${method}失败：${JSON.stringify(reply.error).slice(0, 600)}`))
      else yes((reply.result ?? {}) as Record<string, unknown>)
    })
    send({ jsonrpc: '2.0', id: requestId, method, params })
  })
  reader.on('line', line => {
    let message: Record<string, unknown>
    try { message = JSON.parse(line) } catch { return }
    if (message.method === 'session/update') {
      const update = (message.params as { update?: { sessionUpdate?: string; content?: { text?: string } } })?.update
      if (update?.sessionUpdate === 'agent_message_chunk' && typeof update.content?.text === 'string') {
        answer = (answer + update.content.text).slice(0, maxOutput)
      }
    } else if (message.method && message.id !== undefined) {
      const result = message.method === 'session/request_permission' ? { outcome: { outcome: 'cancelled' } } : undefined
      send(result ? { jsonrpc: '2.0', id: message.id, result } :
        { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Client method unavailable' } })
    } else if (typeof message.id === 'number') pending.get(message.id)?.(message)
  })
  reader.once('close', () => {
    for (const response of pending.values()) response({ error: 'ACP transport closed' })
  })
  try {
    await request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Agent Team Harness', version: '0.1.0' } })
    const session = await request('session/new', { cwd: workspace, mcpServers: [] })
    const sessionId = session.sessionId
    if (typeof sessionId !== 'string') throw new Error('DSH 未返回会话 ID')
    const options = (session.configOptions ?? []) as { id: string; category?: string; currentValue?: string }[]
    const model = options.find(option => option.category === 'model')
    const legacy = session.models as { currentModelId?: string } | undefined
    if (model && model.currentValue !== modelId) {
      await request('session/set_config_option', { sessionId, configId: model.id, value: modelId })
    } else if (!model && legacy?.currentModelId && legacy.currentModelId !== modelId) {
      await request('session/set_model', { sessionId, modelId })
    } else if (!model && !legacy?.currentModelId) {
      throw new Error('DSH 未公开可核对的模型选择能力')
    }
    const result = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text: requestText }] })
    if (result.stopReason !== 'end_turn') throw new Error(`DSH 未正常完成：${String(result.stopReason)}`)
    return answer
  } finally {
    runtime.child.stdin.end()
  }
}

export function scoped(workspace: string, path: string) {
  const real = realpathSync(resolve(workspace, path))
  const local = relative(workspace, real)
  if (local === '..' || local.startsWith('../')) throw new Error('路径指向工作区外')
  return real
}

export function worktree(snapshot: Snapshot, path: string, commit: string) {
  readGit(snapshot.directory, 'merge-base', '--is-ancestor', snapshot.baselineCommit, commit)
  readGit(snapshot.directory, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', path, commit)
  return realpathSync(path)
}

export function matchesPathPrefix(file: string, rawPrefix: string) {
  const clean = rawPrefix.replace(/(\/\*\*\/\*[^/]*|\/\*[^/]*|\/\*\*|\/\*|\/+)$/, '')
  if (!clean || clean === '.' || clean === '*' || clean === '**') return true
  return file === clean || file.startsWith(clean + '/')
}

function assertBuildContractBoundary(snapshot: Snapshot, file: string) {
  if (snapshot.stageKind !== 'build') return
  if (/^(?:tests?\/|docs\/02-design(?:-wave\d+)?\.md$)/i.test(file)) {
    throw new Error(`Build stage cannot modify locked contract or design path / 编码阶段禁止新增或篡改契约与设计文件：${file}`)
  }
}

export function verifyDiff(snapshot: Snapshot, path: string, commit: string) {
  const diffBase = snapshot.resumeCommit ?? snapshot.baselineCommit
  const changed = readGit(path, 'diff', '--name-only', '--no-renames', '-z', diffBase, commit)
    .split('\0').filter(Boolean)
  for (const file of changed) {
    assertBuildContractBoundary(snapshot, file)
    if (!snapshot.rule.paths.some(prefix => matchesPathPrefix(file, prefix))) {
      throw new Error(`变更超出方案写入范围：${file}`)
    }
  }
  for (const anchor of snapshot.rule.anchors) {
    if (sha(readGitBytes(path, 'show', `${commit}:${anchor.file}`)) !== anchor.sha256) {
      throw new Error(`Locked QA contract modified (${anchor.file}) / 锁定契约发生变化：${anchor.file}`)
    }
  }
}

export function approvedChanges(snapshot: Snapshot, path: string) {
  const changes = readGit(path, 'status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all').split('\0').filter(Boolean)
  for (const line of changes) {
    const file = line.slice(3)
    assertBuildContractBoundary(snapshot, file)
    if (!snapshot.rule.paths.some(prefix => matchesPathPrefix(file, prefix))) {
      throw new Error(`变更超出方案写入范围：${file}`)
    }
  }
  return changes
}

export function saveCommit(snapshot: Snapshot, path: string, runId: string) {
  const changes = approvedChanges(snapshot, path)
  if (changes.length) {
    readGit(path, '-c', 'core.hooksPath=/dev/null', 'add', '-A')
    readGit(path, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Agent Team Harness',
      '-c', 'user.email=harness@local.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', `Harness run ${runId}`)
  }
  return readGit(path, 'rev-parse', 'HEAD')
}

export function gitPatch(path: string, base: string, commit: string) {
  return readGitBytes(path, '-c', 'core.quotePath=true', 'diff', '--binary', '--full-index', '--no-ext-diff', '--no-textconv', base, commit)
}

export type PreviewEntry = {
  projectId: string
  url: string
  command: string
  pid: number | null
  logs: string
  startedAt: string
  mockLedger?: TargetMockLedgerReport | null
  stop: () => Promise<void>
}

export const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
}

export async function allocatePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.once('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
  })
}

export async function waitForPort(port: number, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>(done => {
      const sock = createConnection({ host: '127.0.0.1', port })
      sock.once('connect', () => { sock.destroy(); done(true) })
      sock.once('error', () => { sock.destroy(); done(false) })
    })
    if (ok) return true
    await new Promise(r => setTimeout(r, 120))
  }
  return false
}

export async function killProcessGroup(pid: number | null | undefined, graceMs = 200): Promise<void> {
  if (!pid) return
  try { process.kill(-pid, 'SIGTERM') } catch { return }
  await new Promise(r => setTimeout(r, graceMs))
  try { process.kill(-pid, 'SIGKILL') } catch { /* exited */ }
}

export async function startStaticAssetServer(
  rootDir: string,
  port?: number,
): Promise<{ url: string; root: string; stop: () => Promise<void> }> {
  const targetPort = port && port > 0 ? port : await allocatePort()
  const realStatic = realpathSync(rootDir)
  let srv: Server
  const url = await new Promise<string>((resolveUrl, rejectUrl) => {
    srv = createServer((req, res) => {
      const reqPath = (new URL(req.url ?? '/', 'http://127.0.0.1')).pathname
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '')
      const full = resolve(realStatic, rel)
      const check = relative(realStatic, full)
      if (check === '..' || check.startsWith('../') || !existsSync(full) || !statSync(full).isFile()) {
        res.writeHead(404); res.end('Not found'); return
      }
      res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(full)] ?? 'application/octet-stream' })
      res.end(readFileSync(full))
    })
    srv.once('error', rejectUrl)
    srv.listen(targetPort, '127.0.0.1', () => resolveUrl(`http://127.0.0.1:${targetPort}`))
  })
  return {
    url,
    root: realStatic,
    stop: async () => new Promise<void>(done => { srv.closeAllConnections?.(); srv.close(() => done()) }),
  }
}

export function extractStructuredJson<T extends Record<string, unknown>>(
  raw: string,
  hintKeys: string[] = [],
  validator?: (candidate: T) => boolean,
): T | null {
  const cleaned = raw.replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '').trim()
  const candidates: string[] = []
  const fenced = cleaned.match(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/i)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  for (const key of hintKeys) {
    const idx = cleaned.indexOf(`"${key}"`)
    if (idx > 0) {
      const sb = cleaned.lastIndexOf('{', idx)
      const eb = cleaned.lastIndexOf('}')
      if (sb >= 0 && eb > sb) candidates.push(cleaned.slice(sb, eb + 1))
    }
  }
  const fb = cleaned.indexOf('{')
  const lb = cleaned.lastIndexOf('}')
  if (fb >= 0 && lb > fb) candidates.push(cleaned.slice(fb, lb + 1))
  for (const cand of candidates) {
    try {
      const obj = parseRelaxedJson(cand) as T | null
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        if (!validator || validator(obj)) return obj
      }
    } catch { /* try next candidate */ }
  }
  return null
}

export function parseChatActions(raw: string): { text: string; actions: ChatAction[] } {
  const allowed = new Set(['start_pipeline', 'open_approvals', 'open_prd', 'revise_proposal', 'start_preview', 'sync_release', 'open_prototype', 'open_project'])
  let actions: ChatAction[] = []
  const cleaned = raw.replace(/```actions\s*([\s\S]*?)```/gi, (_, jsonText) => {
    try {
      const parsed = JSON.parse(String(jsonText).trim())
      if (Array.isArray(parsed)) {
        actions = parsed
          .filter(x => x && typeof x.type === 'string' && allowed.has(x.type) && typeof x.label === 'string')
          .slice(0, 4)
          .map(x => ({ type: String(x.type), label: String(x.label).slice(0, 40) }))
      }
    } catch (err) { warnNonFatal('runtime-helpers:parse-chat-actions', err) }
    return ''
  }).trim()
  return { text: cleaned || raw.trim(), actions }
}

export type ParsedMemory = {
  kind: 'preference' | 'lesson' | 'skill' | 'style'
  title: string
  body: string
  pinned?: boolean
  scope?: 'owner' | 'employee'
  category?: 'aesthetic' | 'engineering' | 'product' | 'communication'
}

export function parseChatMemories(raw: string): { text: string; memories: ParsedMemory[] } {
  const allowedKinds = new Set(['preference', 'lesson', 'skill', 'style'])
  const allowedCats = new Set(['aesthetic', 'engineering', 'product', 'communication'])
  const memories: ParsedMemory[] = []
  const cleaned = raw.replace(/```memories\s*([\s\S]*?)```/gi, (_, jsonText) => {
    try {
      const parsed = JSON.parse(String(jsonText).trim())
      const arr = Array.isArray(parsed) ? parsed : [parsed]
      for (const x of arr) {
        if (!x || typeof x !== 'object') continue
        const kind = allowedKinds.has(String(x.kind)) ? String(x.kind) as ParsedMemory['kind'] : 'preference'
        const scope = String(x.scope ?? '').toLowerCase() === 'owner' ? 'owner' : 'employee'
        const category = allowedCats.has(String(x.category)) ? String(x.category) as ParsedMemory['category'] : undefined
        const title = String(x.title ?? '').trim().slice(0, 120)
        const body = String(x.body ?? '').trim().slice(0, 1200)
        if (title && body) memories.push({ kind, title, body, pinned: x.pinned !== false, scope, category })
      }
    } catch (err) { warnNonFatal('runtime-helpers:parse-chat-memories', err) }
    return ''
  }).trim()
  return { text: cleaned || raw.trim(), memories: memories.slice(0, 3) }
}

export type ParsedHandoff = { to: string; message: string }

export function parseChatHandoff(raw: string): { text: string; handoff: ParsedHandoff | null } {
  let handoff: ParsedHandoff | null = null
  const cleaned = raw.replace(/```handoff\s*([\s\S]*?)```/gi, (_, jsonText) => {
    try {
      const parsed = JSON.parse(String(jsonText).trim())
      if (parsed && typeof parsed.to === 'string' && typeof parsed.message === 'string') {
        const to = parsed.to.replace(/^[@＠]+/, '').trim().slice(0, 60)
        const message = parsed.message.trim().slice(0, 1500)
        if (to && message) handoff = { to, message }
      }
    } catch (err) { warnNonFatal('runtime-helpers:parse-chat-handoff', err) }
    return ''
  }).trim()
  return { text: cleaned || raw.trim(), handoff }
}

export type ParsedDelegation = {
  action: 'build_prototype' | 'build_architecture' | 'revise_proposal' | 'align_reviews'
  projectId?: string
  themeId?: string
  title?: string
  brief?: string
  feedback?: string
}

export function parseRelaxedJson(raw: string): unknown {
  const s = raw.replace(/^json\s*\r?\n/i, '').trim()
  try { return JSON.parse(s) } catch { /* retry relaxed */ }
  let inStr = false
  let esc = false
  let fixed = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inStr) {
      if (esc) { fixed += ch; esc = false; continue }
      if (ch === '\\') { fixed += ch; esc = true; continue }
      if (ch === '"') { inStr = false; fixed += ch; continue }
      if (ch === '\n') { fixed += '\\n'; continue }
      if (ch === '\r') { continue }
      fixed += ch
    } else {
      if (ch === '"') inStr = true
      fixed += ch
    }
  }
  const noTrailing = fixed.replace(/,\s*([}\]])/g, '$1')
  return JSON.parse(noTrailing)
}

export function parseChatDelegation(raw: string): { text: string; delegation: ParsedDelegation | null } {
  const allowed = new Set(['build_prototype', 'build_architecture', 'revise_proposal', 'align_reviews'])
  let delegation: ParsedDelegation | null = null
  const tryExtract = (body: string): ParsedDelegation | null => {
    let parsed: Record<string, unknown> | null = null
    try {
      const val = parseRelaxedJson(body)
      const obj = Array.isArray(val) ? val[0] : val
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) parsed = obj as Record<string, unknown>
    } catch {
      const pick = (k: string) => {
        const m = body.match(new RegExp(`"${k}"\\s*:\\s*"([\\s\\S]*?)"(?=\\s*,\\s*"|\\s*})`))
        return m ? m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"') : undefined
      }
      const act = pick('action') ?? pick('type')
      if (act) parsed = { action: act, projectId: pick('projectId'), themeId: pick('themeId'), title: pick('title'), brief: pick('brief'), feedback: pick('feedback') }
    }
    const actName = typeof parsed?.action === 'string' ? parsed.action : (typeof parsed?.type === 'string' ? parsed.type : '')
    if (parsed && allowed.has(actName)) {
      return {
        action: actName as ParsedDelegation['action'],
        projectId: typeof parsed.projectId === 'string' && parsed.projectId.trim() ? parsed.projectId.trim().slice(0, 120) : undefined,
        themeId: typeof parsed.themeId === 'string' ? parsed.themeId.trim().slice(0, 40) : undefined,
        title: typeof parsed.title === 'string' ? parsed.title.trim().slice(0, 140) : undefined,
        brief: typeof parsed.brief === 'string' ? parsed.brief.trim().slice(0, 2000) : undefined,
        feedback: typeof parsed.feedback === 'string' ? parsed.feedback.trim().slice(0, 2000) : undefined,
      }
    }
    return null
  }
  let cleaned = raw.replace(/```delegate\s*([\s\S]*?)```/gi, (_, jsonText) => {
    const body = String(jsonText).trim()
    const got = tryExtract(body)
    if (got) delegation = got
    else console.warn('[bench] delegate block did not match schema:', body.slice(0, 240))
    return ''
  }).trim()
  if (!delegation) {
    cleaned = cleaned.replace(/```json\s*([\s\S]*?)```/gi, (full, jsonText) => {
      const got = tryExtract(String(jsonText).trim())
      if (got) { delegation = got; return '' }
      return full
    }).trim()
  }
  return { text: cleaned || raw.trim(), delegation }
}

export function extractHtmlDocument(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:html)?\s*\r?\n([\s\S]*?)\r?\n```/i)
  const cand = (fenced ? fenced[1] : trimmed).trim()
  const docIdx = cand.search(/<!doctype\s+html|<html[\s>]/i)
  const endIdx = cand.search(/<\/html>/i)
  if (docIdx >= 0 && endIdx > docIdx) return cand.slice(docIdx, endIdx + 7)
  if (docIdx >= 0) return cand.slice(docIdx)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Interactive Prototype</title></head><body>${cand}</body></html>`
}

export function validatePrototypeHtml(html: string): { ok: boolean; reason?: string } {
  const trimmed = html.trim()
  if (!/<\/html>\s*$/i.test(trimmed)) return { ok: false, reason: 'HTML 被截断，缺少闭合 </html> 标签' }
  if (/<(?:script[^>]+src|link[^>]+href)\s*=\s*["']https?:\/\//i.test(trimmed)) {
    return { ok: false, reason: '禁止引用外部 CDN 脚本或样式链接，必须单文件自包含' }
  }
  const openScripts = (trimmed.match(/<script\b[^>]*>/gi) ?? []).length
  const closeScripts = (trimmed.match(/<\/script>/gi) ?? []).length
  if (openScripts !== closeScripts) return { ok: false, reason: `script 标签未闭合（open=${openScripts}, close=${closeScripts}）` }
  for (const m of trimmed.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const code = m[1].trim()
    if (!code) continue
    try {
      new Function(code)
    } catch (err) {
      return { ok: false, reason: `内联 JS 语法错误：${err instanceof Error ? err.message : String(err)}` }
    }
  }
  return { ok: true }
}
