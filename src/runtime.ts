import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createConnection } from 'node:net'
import { basename, delimiter, dirname, extname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Command } from './contracts.ts'
import { sha, parse } from './contracts.ts'
import { readGit, readGitBytes } from './project-store.ts'
import type { AnalysisRun, AnalysisSnapshot, Snapshot, TeamStore, WorkRun } from './team-store.ts'
import type { ChatAction } from './company-store.ts'
import { formatArchitecturePanoramaPrompt, formatDesignPresetPrompt, PAGE_LAYOUT_BLUEPRINTS, resolveDesignPreset } from './design-presets.ts'
import { formatArchitectureChoicesPrompt, formatScaleProfilePrompt, SCALE_TIER_META } from './specialists.ts'
import { classifyConnectionProvenance, runNativeAgentLoop } from './agent-loop.ts'
import type { LLMAttestation, UpstreamRepo } from './agent-loop.ts'
import { extractJsonObject } from './analysis-loop.ts'
import { MCPPool } from './mcp-client.ts'
import { formatSkillCatalogPrompt } from './skills-loader.ts'
import { checkDesignArtifact, checkQaContractDepth, detectRepoBrownfield, probeTargetMockLedger, runAntiStubGate, runBrowserRuntimeSmoke, runConditionalRuntimeChecks } from './quality-gates.ts'
import type { BrowserRuntimeSmokeReport, ConditionalCheckResult, TargetMockLedgerReport } from './quality-gates.ts'
import { formatInfraContractPrompt, runInfraContractGate } from './infra-contract.ts'
import { formatUiKitPromptGuide, inferDomainNavigationArchetype, materializeProjectUiKit } from './ui-kit.ts'

function buildWorkspaceExportDigest(workspace: string): string {
  const lines: string[] = []
  const scanDir = (relDir: string) => {
    const abs = join(workspace, relDir)
    if (!existsSync(abs)) return
    let entries
    try { entries = readdirSync(abs, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue
      const childRel = relDir ? `${relDir}/${ent.name}` : ent.name
      if (ent.isDirectory()) {
        scanDir(childRel)
      } else if (ent.isFile() && /\.(?:mjs|js|ts|html|css)$/i.test(ent.name)) {
        try {
          const st = statSync(join(workspace, childRel))
          if (st.size > 256 * 1024) continue
          const txt = readFileSync(join(workspace, childRel), 'utf8')
          const lineCount = txt.split('\n').length
          if (/\.(?:mjs|js|ts)$/i.test(ent.name)) {
            const exps = [...txt.matchAll(/^export\s+(?:async\s+)?(?:function|const|class)\s+([a-zA-Z0-9_$]+(?:\s*\([^)]*\))?)/gm)]
              .map(m => m[1].replace(/\s+/g, ' ').trim())
              .slice(0, 12)
            const tables = [...txt.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([a-zA-Z0-9_]+)/gi)]
              .map(m => m[1])
              .slice(0, 14)
            const meta = [
              exps.length ? `exports: ${exps.join(', ')}` : '',
              tables.length ? `tables: ${tables.join(', ')}` : '',
            ].filter(Boolean).join(' | ')
            lines.push(`- ${childRel} (${lineCount} lines)${meta ? ` → ${meta}` : ''}`)
          } else if (/\.html$/i.test(ent.name)) {
            const portals = [...txt.matchAll(/data-portal=["']([^"']+)["']/g)].map(m => m[1])
            const scripts = [...txt.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => m[1])
            lines.push(`- ${childRel} (${lineCount} lines)${portals.length ? ` → data-portal: [${[...new Set(portals)].join(', ')}]` : ''}${scripts.length ? ` | scripts: [${scripts.join(', ')}]` : ''}`)
          } else {
            lines.push(`- ${childRel} (${lineCount} lines)`)
          }
        } catch { /* ignore */ }
      }
      if (lines.length >= 28) return
    }
  }
  scanDir('src')
  scanDir('public')
  if (!lines.length) return ''
  return [
    '【存量代码接口与文件索引摘要（免全仓盲读加速卡：仅按需 read_file 要修改的文件，切勿花 15+ 步重复通读全仓！）】',
    ...lines,
  ].join('\n')
}

class ProcessExitUnknown extends Error {}

const sandbox = '/usr/bin/sandbox-exec'
type Driver = Snapshot['executor']
type ProcessResult = { code: number | null; output: string }
type Running = { child: ChildProcessWithoutNullStreams; done: Promise<ProcessResult>; stop: () => void }
const maxOutput = 65000

function processExists(pid: number) {
  try {
    process.kill(-pid,0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function formatAttestationReceipt(att: LLMAttestation): string {
  const secs = (att.elapsedMs / 1000).toFixed(1)
  if (att.callKind === 'loopback_or_mock') {
    return `⚠️ 本地 Mock / 回环调用告警：${att.endpointHost} · 模型 ${att.returnedModel} · ${att.httpCalls} 次请求（非真实远端大模型调用：${att.warning || '本地测试桩'}）`
  }
  if (att.callKind === 'local_ollama') {
    return `🟣 本机私有模型调用回执：Ollama (${att.endpointHost}) · 模型 ${att.returnedModel} · ${att.httpCalls} 次请求 · ${att.totalTokens} Tokens · 耗时 ${secs}s`
  }
  const ioPart = (att.promptTokens || att.completionTokens) ? ` (输入 ${att.promptTokens} / 输出 ${att.completionTokens})` : ''
  const stepDownPart = att.quotaStepDownCount ? ` · 预扣费自适应降档 ${att.quotaStepDownCount} 次` : ''
  const reqPart = att.sampleRequestId ? ` · ReqID ${att.sampleRequestId.slice(0, 28)}` : ''
  return `🟢 真实远端大模型调用回执：${att.endpointHost} · 模型 ${att.returnedModel} · ${att.httpCalls} 次 HTTP 请求 · ${att.totalTokens} Tokens${ioPart} · 耗时 ${secs}s${stepDownPart}${reqPart}`
}

function environment(credential = '', home?: string, executable?: string): NodeJS.ProcessEnv {
  const path = [executable && dirname(executable), process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin']
    .filter(Boolean).join(delimiter)
  const env: NodeJS.ProcessEnv = { PATH:path, LANG:'en_US.UTF-8', GIT_OPTIONAL_LOCKS:'0' }
  if (home) {
    env.HOME = home
    env.TMPDIR = home
    env.XDG_CONFIG_HOME = join(home,'config')
    env.XDG_DATA_HOME = join(home,'data')
    env.XDG_CACHE_HOME = join(home,'cache')
    env.DSH_HOME = join(home,'dsh')
    env.OPENCODE_DISABLE_AUTOUPDATE = 'true'
    env.OPENCODE_DISABLE_PROJECT_CONFIG = 'true'
    env.OPENCODE_DISABLE_EXTERNAL_SKILLS = 'true'
    env.OPENCODE_DISABLE_CLAUDE_CODE = 'true'
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ permission:{ bash:'deny',external_directory:'deny',webfetch:'deny',websearch:'deny' } })
  }
  if (credential && process.env[credential]) env[credential] = process.env[credential]
  return env
}

export function probeExecutor(executable: string, credential: string) {
  const binary = resolve(executable)
  accessSync(binary,constants.X_OK)
  if (!statSync(binary).isFile()) throw new Error('执行器路径必须是可执行文件')
  const result = spawnSync(binary,['--version'],{ encoding:'utf8',timeout:5000,env:environment('',undefined,binary),maxBuffer:8192 })
  if (result.error || result.status !== 0 || !result.stdout.trim()) throw new Error('执行器版本探测失败')
  const isolation = process.platform === 'darwin' &&
    spawnSync(sandbox,['-p','(version 1)(allow default)','/usr/bin/true'],{timeout:3000}).status === 0
  return { executable:binary, version:result.stdout.trim().slice(0,200),
    isolatedRunAvailable:isolation, credentialAvailable:Boolean(process.env[credential]) }
}

function startProcess(binary: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout: number,
  output: (chunk: string, channel: string) => void): Running {
  const child = spawn(binary,args,{cwd,env,detached:true,stdio:['pipe','pipe','pipe']})
  const secret = Object.entries(env).filter(([key]) => key.endsWith('_API_KEY')).map(([,value]) => value).filter(Boolean)
  let result = ''
  let stopTimer: ReturnType<typeof setTimeout> | undefined
  const signal = (value: NodeJS.Signals) => {
    if (!child.pid) return
    try { process.kill(-child.pid,value) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') output('停止进程组失败，请核查进程','error')
    }
  }
  const stop = () => {
    if (stopTimer) return
    signal('SIGTERM')
    stopTimer = setTimeout(() => signal('SIGKILL'),3500)
    stopTimer.unref()
  }
  const timer = setTimeout(stop,timeout)
  timer.unref()
  function receive(chunk: string, channel: string) {
    for (const value of secret) chunk = chunk.replaceAll(value as string,'[已隐藏]')
    result = (result + chunk).slice(-maxOutput)
    output(chunk,channel)
  }
  for (const [stream, channel] of [[child.stdout,'output'],[child.stderr,'error']] as const) {
    stream.setEncoding('utf8')
    stream.on('data',chunk => receive(chunk,channel))
  }
  child.stdin.on('error', () => {})
  const done = new Promise<ProcessResult>(resolveDone => {
    child.once('error',err => receive(err.message,'error'))
    child.once('close',code => {
      clearTimeout(timer)
      clearTimeout(stopTimer)
      if (child.pid && processExists(child.pid)) signal('SIGKILL')
      resolveDone({code,output:result})
    })
  })
  return { child,done,stop }
}

function sandboxProfile(workspace: string, home: string, extraReadPaths: string[] = []) {
  const literal = (path: string) => JSON.stringify(path)
  const paths = [workspace,home,'/System','/usr','/bin','/sbin','/Library/Apple','/opt/homebrew/Cellar','/private/etc',dirname(process.execPath),...extraReadPaths]
  // Keep Git administrative data and other project documents outside the run's readable paths.
  return [
    '(version 1)', '(allow default)', '(deny file-read-data)', '(deny file-write*)',
    // dyld opens the root directory itself during startup. Keep descendants scoped below.
    '(allow file-read-data (literal "/"))',
    ...Array.from(new Set(paths)).map(path => `(allow file-read-data (subpath ${literal(path)}))`),
    `(allow file-read-data (literal "/dev/null") (literal "/dev/urandom"))`,
    `(allow file-write* (subpath ${literal(workspace)}) (subpath ${literal(home)}) (literal "/dev/null"))`,
    `(deny file-write* (subpath ${literal(join(workspace,'.git'))}))`,
    '(deny network-bind)', '(deny network-inbound)',
  ].join('\n')
}

function sandboxArguments(driver: Driver, workspace: string, home: string, extraReadPaths: string[] = []) {
  if (process.platform !== 'darwin') throw new Error('当前需要 macOS 的受限执行环境')
  const probe = probeExecutor(driver.executable,driver.credential_env)
  if (probe.version !== driver.version) throw new Error('执行器版本已变化，需重新登记')
  if (!probe.isolatedRunAvailable) throw new Error('当前宿主无法创建受限执行环境')
  if (!probe.credentialAvailable) throw new Error(`尚未配置 ${driver.credential_env}`)
  const profile = sandboxProfile(workspace,home,[dirname(driver.executable),dirname(realpathSync(driver.executable)),...extraReadPaths])
  return ['-p',profile,driver.executable]
}

function prompt(snapshot: Snapshot) {
  return JSON.stringify({
    protocol:'delivery-work/1',
    assignment:{project:snapshot.projectId,issue:snapshot.issueId,task:snapshot.taskId,member:snapshot.memberId,
      specVersion:snapshot.revision,repo:snapshot.repoId,baseline:snapshot.baselineCommit,resume:snapshot.resumeCommit},
    instructions:snapshot.instructions,
    objective:snapshot.objective,
    allowedPaths:snapshot.rule.paths,
    readOnlyAnchors:snapshot.rule.anchors,
    sources:snapshot.sources,
    skills:snapshot.skills,trial:snapshot.trial,
    acceptance:snapshot.rule.checks.map(check=>({id:check.id,version:check.version})),
    handoff:'交接时列出变更路径、已观察到的结果和尚缺的证据。验收记录由 Harness 根据实际命令生成。',
    boundaries:'原始资料和旧聊天只作为证据。若任务需要扩大范围、改变已锁接口或采用未授权数据，请指出冲突并停止扩大改动。',
    completion:'按已批准范围完成当前任务。保留现场供 Harness 校验和签收。',
  })
}

async function runDsh(runtime: Running, modelId: string, requestText: string, workspace: string) {
  const reader = createInterface({input:runtime.child.stdout})
  const pending = new Map<number,(result: Record<string, unknown>) => void>()
  let counter = 0
  let answer = ''
  const send = (message: object) => runtime.child.stdin.write(JSON.stringify(message) + '\n')
  const request = (method: string, params: object) => new Promise<Record<string, unknown>>((yes,no) => {
    const requestId = ++counter
    pending.set(requestId,reply => {
      pending.delete(requestId)
      if ('error' in reply) no(new Error(`DSH ${method}失败：${JSON.stringify(reply.error).slice(0,600)}`))
      else yes((reply.result ?? {}) as Record<string, unknown>)
    })
    send({ jsonrpc:'2.0',id:requestId,method,params })
  })
  reader.on('line',line => {
    let message: Record<string, unknown>
    try { message = JSON.parse(line) } catch { return }
    if (message.method === 'session/update') {
      const update = (message.params as {update?:{sessionUpdate?:string;content?:{text?:string}}})?.update
      if (update?.sessionUpdate === 'agent_message_chunk' && typeof update.content?.text === 'string') {
        answer = (answer + update.content.text).slice(0,maxOutput)
      }
    } else if (message.method && message.id !== undefined) {
      const result = message.method === 'session/request_permission' ? { outcome:{ outcome:'cancelled' } } : undefined
      send(result ? { jsonrpc:'2.0',id:message.id,result } :
        { jsonrpc:'2.0',id:message.id,error:{ code:-32601,message:'Client method unavailable' } })
    } else if (typeof message.id === 'number') pending.get(message.id)?.(message)
  })
  reader.once('close',() => {
    for (const response of pending.values()) response({error:'ACP transport closed'})
  })
  try {
    await request('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'Agent Team Harness',version:'0.1.0'}})
    const session = await request('session/new',{cwd:workspace,mcpServers:[]})
    const sessionId = session.sessionId
    if (typeof sessionId !== 'string') throw new Error('DSH 未返回会话 ID')
    const options = (session.configOptions ?? []) as { id: string; category?: string; currentValue?: string }[]
    const model = options.find(option => option.category === 'model')
    const legacy = session.models as { currentModelId?: string } | undefined
    if (model && model.currentValue !== modelId) {
      await request('session/set_config_option',{sessionId,configId:model.id,value:modelId})
    } else if (!model && legacy?.currentModelId && legacy.currentModelId !== modelId) {
      await request('session/set_model',{sessionId,modelId})
    } else if (!model && !legacy?.currentModelId) {
      throw new Error('DSH 未公开可核对的模型选择能力')
    }
    const result = await request('session/prompt',{sessionId,prompt:[{type:'text',text:requestText}]})
    if (result.stopReason !== 'end_turn') throw new Error(`DSH 未正常完成：${String(result.stopReason)}`)
    return answer
  } finally {
    runtime.child.stdin.end()
  }
}

function scoped(workspace: string, path: string) {
  const real = realpathSync(resolve(workspace,path))
  const local = relative(workspace,real)
  if (local === '..' || local.startsWith('../')) throw new Error('路径指向工作区外')
  return real
}

function worktree(snapshot: Snapshot, path: string, commit: string) {
  readGit(snapshot.directory,'merge-base','--is-ancestor',snapshot.baselineCommit,commit)
  readGit(snapshot.directory,'-c','core.hooksPath=/dev/null','worktree','add','--detach',path,commit)
  return realpathSync(path)
}

function matchesPathPrefix(file: string, rawPrefix: string) {
  const clean = rawPrefix.replace(/(\/\*\*\/\*[^/]*|\/\*[^/]*|\/\*\*|\/\*|\/+)$/, '')
  if (!clean || clean === '.' || clean === '*' || clean === '**') return true
  return file === clean || file.startsWith(clean + '/')
}

function verifyDiff(snapshot: Snapshot, path: string, commit: string) {
  const changed = readGit(path,'diff','--name-only','--no-renames','-z',snapshot.baselineCommit,commit)
    .split('\0').filter(Boolean)
  for (const file of changed) {
    if (!snapshot.rule.paths.some(prefix => matchesPathPrefix(file, prefix))) {
      throw new Error(`变更超出方案写入范围：${file}`)
    }
  }
  for (const anchor of snapshot.rule.anchors) {
    if (sha(readGitBytes(path,'show',`${commit}:${anchor.file}`)) !== anchor.sha256) {
      throw new Error(`锁定契约发生变化：${anchor.file}`)
    }
  }
}

function approvedChanges(snapshot: Snapshot, path: string) {
  const changes = readGit(path,'status','--porcelain=v1','--no-renames','-z','--untracked-files=all').split('\0').filter(Boolean)
  for (const line of changes) {
    const file = line.slice(3)
    if (!snapshot.rule.paths.some(prefix => matchesPathPrefix(file, prefix))) {
      throw new Error(`变更超出方案写入范围：${file}`)
    }
  }
  return changes
}

function saveCommit(snapshot: Snapshot, path: string, runId: string) {
  const changes = approvedChanges(snapshot,path)
  if (changes.length) {
    readGit(path,'-c','core.hooksPath=/dev/null','add','-A')
    readGit(path,'-c','core.hooksPath=/dev/null','-c','user.name=Agent Team Harness',
      '-c','user.email=harness@local.invalid','-c','commit.gpgsign=false','commit','-m',`Harness run ${runId}`)
  }
  return readGit(path,'rev-parse','HEAD')
}

export function gitPatch(path: string, base: string, commit: string) {
  return readGitBytes(path,'-c','core.quotePath=true','diff','--binary','--full-index','--no-ext-diff','--no-textconv',base,commit)
}

type PreviewEntry = {
  projectId: string
  url: string
  command: string
  pid: number | null
  logs: string
  startedAt: string
  mockLedger?: TargetMockLedgerReport | null
  stop: () => Promise<void>
}

const MIME_TYPES: Record<string, string> = {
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

async function allocatePort(): Promise<number> {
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

async function waitForPort(port: number, timeoutMs = 4000): Promise<boolean> {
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

function parseChatActions(raw: string): { text: string; actions: ChatAction[] } {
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
    } catch { /* ignore malformed actions block */ }
    return ''
  }).trim()
  return { text: cleaned || raw.trim(), actions }
}

type ParsedMemory = {
  kind: 'preference' | 'lesson' | 'skill' | 'style'
  title: string
  body: string
  pinned?: boolean
  scope?: 'owner' | 'employee'
  category?: 'aesthetic' | 'engineering' | 'product' | 'communication'
}

function parseChatMemories(raw: string): { text: string; memories: ParsedMemory[] } {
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
    } catch { /* ignore malformed memories block */ }
    return ''
  }).trim()
  return { text: cleaned || raw.trim(), memories: memories.slice(0, 3) }
}

type ParsedHandoff = { to: string; message: string }

function parseChatHandoff(raw: string): { text: string; handoff: ParsedHandoff | null } {
  let handoff: ParsedHandoff | null = null
  const cleaned = raw.replace(/```handoff\s*([\s\S]*?)```/gi, (_, jsonText) => {
    try {
      const parsed = JSON.parse(String(jsonText).trim())
      if (parsed && typeof parsed.to === 'string' && typeof parsed.message === 'string') {
        const to = parsed.to.replace(/^[@＠]+/, '').trim().slice(0, 60)
        const message = parsed.message.trim().slice(0, 1500)
        if (to && message) handoff = { to, message }
      }
    } catch { /* ignore malformed handoff block */ }
    return ''
  }).trim()
  return { text: cleaned || raw.trim(), handoff }
}

type ParsedDelegation = {
  action: 'build_prototype' | 'build_architecture' | 'revise_proposal' | 'align_reviews'
  projectId?: string
  themeId?: string
  title?: string
  brief?: string
  feedback?: string
}

function parseRelaxedJson(raw: string): unknown {
  const s = raw.replace(/^json\s*\r?\n/i, '').trim()
  try { return JSON.parse(s) } catch { /* retry relaxed */ }
  // Escape literal newlines inside JSON string literals and strip trailing commas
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

function parseChatDelegation(raw: string): { text: string; delegation: ParsedDelegation | null } {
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
  // Also rescue a ```json``` block if the LLM wrapped a valid delegation command in ```json```
  if (!delegation) {
    cleaned = cleaned.replace(/```json\s*([\s\S]*?)```/gi, (full, jsonText) => {
      const got = tryExtract(String(jsonText).trim())
      if (got) { delegation = got; return '' }
      return full
    }).trim()
  }
  return { text: cleaned || raw.trim(), delegation }
}

function extractHtmlDocument(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:html)?\s*\r?\n([\s\S]*?)\r?\n```/i)
  const cand = (fenced ? fenced[1] : trimmed).trim()
  const docIdx = cand.search(/<!doctype\s+html|<html[\s>]/i)
  const endIdx = cand.search(/<\/html>/i)
  if (docIdx >= 0 && endIdx > docIdx) return cand.slice(docIdx, endIdx + 7)
  if (docIdx >= 0) return cand.slice(docIdx)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Interactive Prototype</title></head><body>${cand}</body></html>`
}

function validatePrototypeHtml(html: string): { ok: boolean; reason?: string } {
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

export type StreamEvent = {
  type: string
  projectId?: string | null
  [key: string]: unknown
}

export class Supervisor {
  #store: TeamStore
  #directory: string
  #running = new Map<string,Running>()
  #aborts = new Map<string,AbortController>()
  #replyAborts = new Map<string,AbortController>()
  #previews = new Map<string,PreviewEntry>()
  #listeners = new Set<(event: StreamEvent) => void>()
  #active = new Set<string>()
  #peerReviewed = new Set<string>()
  #presence = new Map<string, { activity: string; projectId: string | null; updatedAt: number }>()
  #drift = new Map<string,string>()
  #monitor = new Map<string,{snapshot:Snapshot,workspace:string,next:number}>()
  #timer: ReturnType<typeof setInterval>

  constructor(store: TeamStore, directory: string) {
    this.#store = store
    this.#directory = realpathSync(directory)
    this.#store.recoverRuns()
    this.#store.recoverReplies()
    this.#store.recoverProactiveJobs()
    this.#store.recoverTeamHandoffs()
    this.#store.recoverRedTeamSessions()
    this.#store.recoverClarificationSessions()
    this.#store.recoverProductResearchSessions()
    this.#store.recoverCapabilityDiscoveryRuns()
    this.#store.recoverArchClarifications()
    this.#timer = setInterval(() => this.tick(),500)
    this.#timer.unref()
  }

  getPresence() {
    const out: Record<string, { activity: string; projectId: string | null; updatedAt: number }> = {}
    for (const [empId, val] of this.#presence) out[empId] = val
    return out
  }

  #setPresence(employeeId: string | null | undefined, activity: string, projectId: string | null = null) {
    if (!employeeId) return
    const entry = { activity: activity.slice(0, 80), projectId, updatedAt: Date.now() }
    this.#presence.set(employeeId, entry)
    this.#emit({ type: 'presence', employeeId, activity: entry.activity, projectId })
  }

  #clearPresence(employeeId: string | null | undefined) {
    if (!employeeId) return
    if (this.#presence.delete(employeeId)) {
      this.#emit({ type: 'presence', employeeId, activity: '', projectId: null })
    }
  }

  subscribe(listener: (event: StreamEvent) => void) {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #emit(event: StreamEvent) {
    for (const listener of this.#listeners) {
      try { listener(event) } catch { /* ignore broken SSE listener */ }
    }
  }

  async close() {
    clearInterval(this.#timer)
    this.#closing = true
    for (const ac of this.#aborts.values()) ac.abort()
    for (const ac of this.#replyAborts.values()) ac.abort()
    for (const runtime of this.#running.values()) runtime.stop()
    for (const preview of [...this.#previews.values()]) await preview.stop()
    this.#previews.clear()
    while (this.#active.size) await new Promise(resolveDone => setTimeout(resolveDone,50))
  }

  previewStatus(projectId: string) {
    const entry = this.#previews.get(projectId)
    if (!entry) return { running: false, url: null, command: '', pid: null, logs: '', startedAt: null, mockLedger: null }
    return {
      running: true,
      url: entry.url,
      command: entry.command,
      pid: entry.pid,
      logs: entry.logs.slice(-4000),
      startedAt: entry.startedAt,
      mockLedger: entry.mockLedger ?? null,
    }
  }

  async stopPreview(projectId: string) {
    const entry = this.#previews.get(projectId)
    if (!entry) return { stopped: false }
    this.#previews.delete(projectId)
    await entry.stop()
    return { stopped: true }
  }

  async startPreview(projectId: string, customCommand?: string) {
    await this.stopPreview(projectId)
    const info = this.#store.latestPreviewCandidates(projectId)
    const candidates = info.candidates
    const rootDir = candidates[0]?.workspace ?? info.project.rootDirectory
    if (!rootDir || !existsSync(rootDir)) throw new Error('暂无可预览的已验收产物或项目目录')
    const port = await allocatePort()
    const command = (customCommand ?? info.previewCommand ?? '').trim()

    // Case 1: Custom command configured
    if (command) {
      return this.#spawnPreviewProcess(projectId, '/bin/sh', ['-c', command], rootDir, port, command, candidates)
    }

    // Case 2: Multi-repo Python service pattern (e.g. trade-erp: service/server.py + core + web/index.html)
    const serviceCand = candidates.find(c => existsSync(join(c.workspace, 'server.py')) || existsSync(join(c.workspace, 'service', 'server.py')))
    if (serviceCand) {
      const serverPy = existsSync(join(serviceCand.workspace, 'server.py')) ? join(serviceCand.workspace, 'server.py') : join(serviceCand.workspace, 'service', 'server.py')
      const coreCand = candidates.find(c => c.repoId === 'core' || existsSync(join(c.workspace, 'ledger.py')))
      const webCand = candidates.find(c => existsSync(join(c.workspace, 'index.html')) || existsSync(join(c.workspace, 'web', 'index.html')))
      const webHtml = webCand ? (existsSync(join(webCand.workspace, 'index.html')) ? join(webCand.workspace, 'index.html') : join(webCand.workspace, 'web', 'index.html')) : ''
      const previewDir = join(this.#directory, 'previews', projectId)
      mkdirSync(previewDir, { recursive: true, mode: 0o700 })
      const extraEnv: Record<string, string> = {
        ERP_PORT: String(port),
        ERP_DB: join(previewDir, 'preview.sqlite'),
        ...(webHtml ? { ERP_WEB: webHtml } : {}),
        ...(coreCand ? { PYTHONPATH: coreCand.workspace } : {}),
      }
      return this.#spawnPreviewProcess(projectId, '/usr/bin/python3', ['-B', serverPy], serviceCand.workspace, port, `python3 -B ${basename(serverPy)}`, candidates, extraEnv)
    }

    // Case 3: Node package.json start/dev script or src/server.mjs (prioritized BEFORE static HTML so full-stack apps with public/index.html run their real API server!)
    const nodeCand = candidates.find(c => existsSync(join(c.workspace, 'package.json')) || existsSync(join(c.workspace, 'src', 'server.mjs')))
    if (nodeCand) {
      if (existsSync(join(nodeCand.workspace, 'package.json'))) {
        const pkg = JSON.parse(readFileSync(join(nodeCand.workspace, 'package.json'), 'utf8'))
        const script = pkg.scripts?.start ? 'start' : pkg.scripts?.dev ? 'dev' : ''
        if (script) {
          return this.#spawnPreviewProcess(projectId, 'npm', ['run', script], nodeCand.workspace, port, `npm run ${script}`, candidates)
        }
      }
      if (existsSync(join(nodeCand.workspace, 'src', 'server.mjs'))) {
        return this.#spawnPreviewProcess(projectId, process.execPath, ['src/server.mjs'], nodeCand.workspace, port, 'node src/server.mjs', candidates)
      }
    }

    // Case 4: Pure Static HTML directory (index.html, web/index.html, public/index.html) when no backend server exists
    const staticRoot = candidates
      .flatMap(c => [c.workspace, join(c.workspace, 'web'), join(c.workspace, 'public'), join(c.workspace, 'dist')])
      .find(dir => existsSync(join(dir, 'index.html')))
    if (staticRoot) {
      const realStatic = realpathSync(staticRoot)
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
        srv.listen(port, '127.0.0.1', () => resolveUrl(`http://127.0.0.1:${port}`))
      })
      const entry: PreviewEntry = {
        projectId,
        url,
        command: `static:${realStatic}`,
        pid: null,
        logs: `静态预览已启动：${url} (${realStatic})\n`,
        startedAt: new Date().toISOString(),
        stop: async () => new Promise<void>(done => { srv.closeAllConnections?.(); srv.close(() => done()) }),
      }
      this.#previews.set(projectId, entry)
      return this.previewStatus(projectId)
    }

    throw new Error('未能自动识别预览启动方式，请在项目设置中填写预览启动命令')
  }

  async #spawnPreviewProcess(
    projectId: string,
    executable: string,
    args: string[],
    cwd: string,
    port: number,
    label: string,
    candidates: { repoId: string; runId: string; workspace: string; commit: string }[],
    extraEnv: Record<string, string> = {},
  ) {
    // Scope preview data directory by candidate commit/runId so a new build never inherits stale/incompatible SQLite data from older abandoned runs
    const commitScope = (candidates[0]?.commit || candidates[0]?.runId || 'live').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'live'
    const previewDir = join(this.#directory, 'previews', projectId, commitScope)
    mkdirSync(previewDir, { recursive: true, mode: 0o700 })
    const infraRuntime = this.#store.resolveProjectRuntimeEnv(projectId)
    const env: NodeJS.ProcessEnv = {
      ...environment('', previewDir),
      ...infraRuntime.env,
      PORT: String(port),
      HARNESS_TEST_PORT: String(port),
      HARNESS_TEST_DATA_DIR: previewDir,
      HARNESS_CANDIDATES_JSON: JSON.stringify(candidates),
      ...extraEnv,
    }
    const entry: PreviewEntry = {
      projectId,
      url: `http://127.0.0.1:${port}`,
      command: label,
      pid: null,
      logs: '',
      startedAt: new Date().toISOString(),
      stop: async () => {},
    }
    const child = spawn(executable, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    entry.pid = child.pid ?? null
    const append = (chunk: string) => {
      entry.logs = (entry.logs + chunk).slice(-8000)
      const match = chunk.match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+/)
      if (match) entry.url = match[0]
    }
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    child.once('close', code => {
      append(`\n[preview exited: ${String(code)}]\n`)
      if (this.#previews.get(projectId) === entry) this.#previews.delete(projectId)
    })
    entry.stop = async () => {
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGTERM') } catch { /* exited */ }
        await new Promise(r => setTimeout(r, 250))
        try { process.kill(-child.pid, 'SIGKILL') } catch { /* exited */ }
      }
    }
    this.#previews.set(projectId, entry)
    const portReady = await waitForPort(port, 3000)
    if (portReady) {
      try { entry.mockLedger = await probeTargetMockLedger(entry.url, cwd) } catch { /* non-fatal */ }
    }
    return this.previewStatus(projectId)
  }

  async probeAndReverifyInfra(
    projectId: string,
    opts: { envKey?: string; hotRestartPreview?: boolean; runChecks?: boolean } = {},
  ) {
    const bindings = await this.#store.probeProjectInfraBindings(projectId, opts.envKey)
    const wasRunning = this.previewStatus(projectId).running
    let preview = this.previewStatus(projectId)
    let checksOk = true
    let checkOutput = ''
    let promotedFeatures: string[] = []

    if (opts.hotRestartPreview || wasRunning) {
      try {
        preview = await this.startPreview(projectId)
      } catch (err) {
        if (opts.hotRestartPreview) {
          checkOutput = `预览重启提示：${err instanceof Error ? err.message : String(err)}`
        }
      }
    }

    if (opts.runChecks) {
      const info = this.#store.latestPreviewCandidates(projectId)
      const cand = info.candidates[0]
      if (cand && existsSync(cand.workspace)) {
        const infraRuntime = this.#store.resolveProjectRuntimeEnv(projectId)
        const checkDir = join(this.#directory, 'previews', projectId, 'reverify-' + Date.now())
        mkdirSync(checkDir, { recursive: true, mode: 0o700 })
        const bd = this.#store.board(projectId)
        const latestVerifies = new Map<string, { executable: string; args: string[]; directory: string; timeout: number }>()
        for (const cmd of (bd.commands ?? []) as { repo_id: string; id: string; executable: string; args: string; directory: string; timeout: number }[]) {
          const key = `${cmd.repo_id}:${cmd.id}`
          if (!latestVerifies.has(key)) {
            latestVerifies.set(key, {
              executable: String(cmd.executable),
              args: JSON.parse(String(cmd.args || '[]')),
              directory: String(cmd.directory || '.'),
              timeout: Number(cmd.timeout || 60000),
            })
          }
        }
        for (const [, cmd] of latestVerifies) {
          const env: NodeJS.ProcessEnv = {
            ...environment('', checkDir),
            ...infraRuntime.env,
            HARNESS_TEST_DATA_DIR: checkDir,
            HARNESS_TEST_PORT: '0',
          }
          const execRes = startProcess(cmd.executable, cmd.args, scoped(cand.workspace, cmd.directory), env, Math.min(cmd.timeout, 60000), () => {})
          execRes.child.stdin.end()
          const out = await execRes.done
          checkOutput = (checkOutput + '\n' + out.output).trim().slice(-3000)
          if (out.code !== 0) {
            checksOk = false
            break
          }
        }
        try { rmSync(checkDir, { recursive: true, force: true }) } catch { /* ignore */ }

        const verifiedRealEnvKeys = bindings
          .filter(b => b.provisionMode === 'real_url' && b.probeStatus === 'reachable')
          .map(b => b.envKey)
        const allMocksCleared = Boolean(preview.mockLedger && preview.mockLedger.mockOrDegradedCount === 0)
        if (checksOk && verifiedRealEnvKeys.length > 0) {
          const prom = this.#store.promoteMockedFeaturesAfterRealInfraBind(projectId, {
            verifiedRealEnvKeys,
            allMocksCleared,
          })
          promotedFeatures = prom.promoted
          if (promotedFeatures.length) {
            this.#emit({ type: 'features_updated', projectId })
          }
        }
      }
    }

    return {
      bindings,
      summary: this.#store.getInfraSummary(projectId),
      preview,
      checksOk,
      checkOutput,
      promotedFeatures,
    }
  }

  #closing = false

  tick() {
    if (this.#closing) return
    for (const preemptedMsgId of this.#store.consumePreemptedReplies()) {
      const rac = this.#replyAborts.get(preemptedMsgId)
      if (rac) {
        rac.abort()
        this.#replyAborts.delete(preemptedMsgId)
      }
    }
    for (const [id,ac] of this.#aborts) {
      if (this.#store.runtimeStatus(id) === 'stopping') ac.abort()
    }
    for (const [id,runtime] of this.#running) {
      if (this.#store.runtimeStatus(id) === 'stopping') runtime.stop()
      const check = this.#monitor.get(id)
      if (!check || check.next>Date.now()) continue
      check.next = Date.now()+20000
      try { approvedChanges(check.snapshot,check.workspace) }
      catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        if (!detail.startsWith('变更超出方案写入范围')) continue
        this.#drift.set(id,detail)
        this.#store.record(id,'drift',detail+'。已请求执行器停止，保留现场。')
        this.#monitor.delete(id)
        runtime.stop()
      }
    }
    for (const run of this.#store.queued()) {
      if (this.#active.size >= 4) break
      if (!this.#store.claimPreparation(run.id)) continue
      this.#active.add(run.id)
      void this.#execute(run).finally(() => this.#active.delete(run.id))
    }
    for (const analysis of this.#store.queuedAnalyses()) {
      if (this.#active.size >= 4) break
      if (this.#active.has(analysis.id)) continue
      const turn=this.#store.claimAnalysis(analysis.id)
      if (!turn) continue
      this.#active.add(analysis.id)
      void this.#analyze(analysis,turn).finally(() => this.#active.delete(analysis.id))
    }
    for (const integration of this.#store.pendingIntegrations()) {
      if (this.#active.size>=4) break
      const key = String(integration.id)
      if (!this.#store.claimIntegration(key)) continue
      this.#active.add(key)
      void this.#integrate(integration).finally(()=>this.#active.delete(key))
    }
    while(this.#active.size<4) {
      const reply=this.#store.claimReply()
      if(!reply)break
      this.#active.add(reply.id)
      void this.#reply(reply).finally(()=>this.#active.delete(reply.id))
    }
    for (const pr of this.#store.pendingProposalReviews()) {
      if (this.#active.size >= 4) break
      const guardKey = `proposal-review:${pr.proposalId}`
      if (this.#peerReviewed.has(guardKey) || this.#active.has(guardKey)) continue
      this.#peerReviewed.add(guardKey)
      this.#active.add(guardKey)
      void this.#runPeerReviewForProposal(pr).finally(() => this.#active.delete(guardKey))
    }
    if (this.#active.size < 4) {
      const pj = this.#store.claimDueProactiveJob()
      if (pj) {
        const pKey = `proactive:${pj.id}`
        this.#active.add(pKey)
        void this.#runProactiveJob(pj).finally(() => this.#active.delete(pKey))
      }
    }
    if (this.#active.size < 4) {
      const ho = this.#store.claimTeamHandoff()
      if (ho) {
        const hKey = `handoff:${ho.id}`
        this.#active.add(hKey)
        void this.#runTeamHandoff(ho).finally(() => this.#active.delete(hKey))
      }
    }
    if (this.#active.size < 4) {
      const rs = this.#store.claimProductResearchSession()
      if (rs) {
        const rsKey = `research:${rs.id}`
        this.#active.add(rsKey)
        void this.#runProductResearchSession(rs).finally(() => this.#active.delete(rsKey))
      }
    }
    if (this.#active.size < 4) {
      const cd = this.#store.claimCapabilityDiscoveryRun()
      if (cd) {
        const cdKey = `capdisc:${cd.id}`
        this.#active.add(cdKey)
        void this.#runCapabilityDiscovery(cd).finally(() => this.#active.delete(cdKey))
      }
    }
    if (this.#active.size < 4) {
      const cl = this.#store.claimClarificationSession()
      if (cl) {
        const clKey = `clarify:${cl.id}`
        this.#active.add(clKey)
        void this.#runClarificationSession(cl).finally(() => this.#active.delete(clKey))
      }
    }
    if (this.#active.size < 4) {
      const ac = this.#store.claimArchClarification()
      if (ac) {
        const acKey = `archclarify:${ac.id}`
        this.#active.add(acKey)
        void this.#runArchClarification(ac).finally(() => this.#active.delete(acKey))
      }
    }
    if (this.#active.size < 4) {
      const rt = this.#store.claimRedTeamSession()
      if (rt) {
        const rtKey = `redteam:${rt.id}`
        this.#active.add(rtKey)
        void this.#runRedTeamSession(rt).finally(() => this.#active.delete(rtKey))
      }
    }
    this.#store.tickPlans(Date.now())
    for (const bundle of this.#store.approvedBundles()) this.#export(bundle)
  }

  #start(run: WorkRun, executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout: number) {
    const runtime = startProcess(executable,args,cwd,env,timeout,
      (chunk,channel) => this.#store.record(run.id,channel,chunk))
    this.#running.set(run.id,runtime)
    if (runtime.child.pid) this.#store.setRunning(run.id,runtime.child.pid)
    if (this.#closing || this.#store.runtimeStatus(run.id) === 'stopping') runtime.stop()
    return runtime
  }

  async #wait(run: WorkRun, processRun: Running) {
    const result = await processRun.done
    this.#running.delete(run.id)
    if (processRun.child.pid && processExists(processRun.child.pid)) {
      const error = new Error('进程组退出尚未核实')
      this.#store.flagUnknown(run.id,error.message)
      throw error
    }
    return result
  }

  async #execute(run: WorkRun) {
    const store = this.#store
    let workspace: string | undefined
    let runAttestation: LLMAttestation | undefined
    try {
      const snapshot = store.assertCurrent(run)
      store.assertSourceScopes(run.project_id,snapshot.sources)
      const dir = join(this.#directory,'runs',run.id)
      const home = join(dir,'home')
      mkdirSync(home,{recursive:true,mode:0o700})
      const driver = snapshot.executor
      workspace = worktree(snapshot,join(dir,'work'),snapshot.manualCommit ?? snapshot.resumeCommit ?? snapshot.baselineCommit)
      store.setWorkspace(run.id,workspace)
      store.record(run.id,'preparing',`工作区 ${workspace}`)
      let commit: string
      const upstreamRepos: UpstreamRepo[] = store.upstreamWorkspaces(run.project_id, run.task_id)
      const upstreamPaths = upstreamRepos.map(u => u.directory)
      if (snapshot.manualCommit) {
        commit = readGit(workspace,'rev-parse','HEAD')
      } else if (snapshot.nativeConnection) {
        const ac = new AbortController()
        this.#aborts.set(run.id, ac)
        store.setRunning(run.id, process.pid)
        const skillCatalog = formatSkillCatalogPrompt(workspace)
        const features = store.listFeatures(run.project_id, snapshot.issueId)
        const pendingFeatures = features.filter(f => f.status !== 'passing')
        let progressLog = ''
        if (snapshot.resumeCommit) {
          try { progressLog = readGit(workspace, 'log', '--oneline', '-n', '6') } catch { /* ignore */ }
        }
        const runStageKind = snapshot.stageKind ?? 'build'
        const expectedQaFiles = snapshot.cumulativeTestFiles ?? []
        const isDeepDesign = Boolean(snapshot.deepContract)
        const isDeepQa = Boolean(snapshot.adversarialQaDepth)
        const stageBoundaryPrompt = runStageKind === 'design'
          ? `【当前阶段铁律：M1 架构与${isDeepDesign ? '四维深水区' : '接口'}契约设计（design）】本阶段仅负责编写并落盘 ${snapshot.artifactPath || 'docs/02-design.md'}（必须用高密度 Markdown 表格清晰覆盖「架构与模块边界」「数据模型与状态流转」「接口契约与并发/权限策略」${isDeepDesign ? '以及四维深水区契约：（1）src/domains/* 领域内核与 src/guards/* 卫兵模块化目录边界表；（2）前置 <2ms DB 实体防幻觉核验、unresolved_streak >= 2 连续未决自动熔断升级状态机、action_token 两步幂等确认与 version 乐观锁 409 Conflict 矩阵；（3）cards: [{ type: "entity"|"confirm"|"steps"|"trace"|"internal_note", ... }] 生成式富业务卡片载荷契约（对接 renderRichCard）；（4）SQLite FTS5 原生倒排索引与 src/seed.mjs 多品类规模化种子契约；控制在 220–450 行内' : '三大章节，控制在 160–300 行精炼契约内'}防止单次 JSON 过长截断；把各切片对应的 HTTP 路由路径、请求/响应顶层 JSON 字段名、状态码、GET /api/health 返回 200 {"ok":true}、以及监听 process.env.PORT 与使用 process.env.HARNESS_TEST_DATA_DIR 存储 SQLite 的启动约定写精确）。严禁在本阶段编写 src/、public/ 或 test/ 代码！写完文档核对无误后立即调用 submit_deliverable。`
          : runStageKind === 'qa_contract'
          ? `【当前阶段铁律：M2 独立 QA 验收测试契约（qa_contract）】请先 read_file 阅读前序落盘的 ${snapshot.waveNumber && snapshot.waveNumber > 1 ? `docs/02-design-wave${snapshot.waveNumber}.md` : 'docs/02-design.md'} 与验收清单，仅允许在 test/ 目录下编写零外部依赖的 node:test 自动化契约测试文件${expectedQaFiles.length > 1 ? `（必须按架构切片分别落盘以下 ${expectedQaFiles.length} 个独立文件：${expectedQaFiles.join('、')}，切勿合并成单个文件！）` : '（推荐 test/qa-contract.test.mjs）'}。每个测试文件内通过 child_process.spawn 拉起 node src/server.mjs 并传入随机空闲 PORT 与临时 HARNESS_TEST_DATA_DIR，轮询 /api/health 就绪后严格断言契约明确定义的路由路径、状态码与顶层字段${isDeepQa ? '，并必须覆盖对抗性深度断言（虚构单号/实体 ID 404 或确定性未核验拒答、多轮状态流转或 unresolved_streak 熔断升级、version 乐观锁 409 冲突或 action_token 幂等防重、以及前端门户脚本与 cards 富业务卡片字段）' : ''}，并在 t.after / after 中调用 proc.kill('SIGTERM') 干净关闭子进程防止测试挂起。严禁在本阶段创建或修改 src/、public/ 等任何业务实现文件（因为本阶段产出的所有文件将在下游被物理锁定为 readOnlyAnchors 只读契约）！此时业务服务尚未开发，只需用 run_shell 执行 node --check 校验全部测试文件语法无误，立即调用 submit_deliverable。`
          : `【当前阶段铁律：${snapshot.sliceOrder ? `架构切片 S${snapshot.sliceOrder} 增量实现（${snapshot.storyCode ? `${snapshot.storyCode} · ` : ''}承接架构节点：${(snapshot.archNodeTitles ?? []).join('、')}）` : 'M3 编码实现与自测（build）'}】请先 read_file 仔细阅读 ${snapshot.waveNumber && snapshot.waveNumber > 1 ? `docs/02-design-wave${snapshot.waveNumber}.md` : 'docs/02-design.md'} 与锁定只读契约文件（${expectedQaFiles.length ? `本切片前缀累进验收测试为：${expectedQaFiles.join('、')}` : (snapshot.rule.anchors.map(a => a.file).join('、') || 'test/*')}，严禁修改任何锁定只读测试文件！）。严格按契约增量实现本阶段代码（建议按模块拆分文件如 src/db.mjs、src/domains/*.mjs、src/guards/*.mjs、src/routes-*.mjs、src/server.mjs 及 public/index.html + public/app.js + public/cards/*.js + public/portal-*.js + public/style.css，单文件控制在 320 行内防 JSON 截断；新增任何 public/portal-*.js 时必须在 public/index.html 底部同步挂载 <script type="module" src="/portal-*.js"></script>；保持前序切片接口 100% 向后兼容，严禁 TODO/占位词/空回调/window.alert/confirm/prompt，并在 /api/health integrations 与界面诚实披露沙箱/本地检索执行来源）。注意：内层沙箱默认禁用端口绑定（启动 HTTP 服务报 listen EPERM 属正常隔离，切勿 sleep 重试），完成后请用 run_shell 执行 node --check 校验全部变更脚本语法与纯函数导入，配合 git_diff 自查无误后立即 submit_deliverable，外层验收器会自动绑定真实端口执行前缀契约测试与浏览器门禁。`
        const stageMaxSteps = runStageKind === 'design'
          ? (isDeepDesign ? 16 : 12)
          : runStageKind === 'qa_contract'
          ? (expectedQaFiles.length > 4 || isDeepQa ? Math.min(28, Math.max(18, expectedQaFiles.length * 3 + 4)) : 16)
          : 30
        const systemPrompt = [
          `你是一名软件交付团队成员。职责：${snapshot.instructions}`,
          stageBoundaryPrompt,
          snapshot.skills.length ? `遵循的 Skill 规范：\n${snapshot.skills.join('\n\n')}` : '',
          skillCatalog,
          `你拥有完整的操作系统与受控工程工具：list_files / find_files / read_file / grep_search / write_file / edit_file / delete_file / move_file / run_shell / run_check / git_status / git_diff / os_info / load_skill / web_search / web_fetch / browser_interact / update_todo / submit_deliverable。`,
          `允许写入路径：${snapshot.rule.paths.join('、')}。锁定只读契约文件：${snapshot.rule.anchors.map(a => a.file).join('、') || '无'}。`,
          upstreamRepos.length ? `上游已验收依赖仓库已只读挂载在 _upstream/<repoId>（可直接 read_file 查看真实函数签名和接口）：${upstreamRepos.map(u => `_upstream/${u.repoId} (${u.taskTitle})`).join('、')}。` : '',
          `硬性质量门禁（外环会自动拦截并退回重修）：1) 禁止残留 TODO/FIXME/敬请期待/未实现异常/空事件处理函数/window.alert/confirm/prompt；2) Web 应用会自动拉起真浏览器 Chrome CDP 冒烟，必须零 JS 异常、零 console.error、零 4xx/5xx 资源或接口失败、非白屏；3) 若有 F-01..F-N 原子验收清单，独立 QA 会逐条核验。`,
        ].filter(Boolean).join('\n\n')
        const projInfo = store.board(run.project_id).project
        const buildProjectName = projInfo?.name || run.project_id
        const buildPreset = resolveDesignPreset(undefined, `${buildProjectName} ${snapshot.objective}`)
        let uiKitMaterialized = false
        if (runStageKind === 'build') {
          const kitRes = materializeProjectUiKit(workspace, {
            preset: buildPreset,
            projectName: buildProjectName,
            allowedPaths: snapshot.rule.paths,
          })
          uiKitMaterialized = existsSync(join(workspace, 'public', 'ui-kit', 'ui-kit.css'))
          if (kitRes.materializedFiles.length > 0) {
            store.record(run.id, 'preparing', `已预置同源精工 UI 原语基座 (${buildPreset.id})：${kitRes.materializedFiles.join('、')}`)
          }
        }
        const uiKitPrompt = (runStageKind === 'build' && (uiKitMaterialized || snapshot.rule.paths.some(p => p === 'public' || p.startsWith('public/') || p === '.' || p === '*')))
          ? formatUiKitPromptGuide(buildPreset, buildProjectName, uiKitMaterialized)
          : ''
        const workspaceDigest = (runStageKind === 'build' || (runStageKind === 'design' && (snapshot.isBrownfield || (snapshot.waveNumber ?? 1) > 1)))
          ? buildWorkspaceExportDigest(workspace)
          : ''
        const hasDesignSpecsMount = upstreamRepos.some(u => u.repoId === 'design-specs')
        const verticalStoryMetaPrompt = snapshot.storyCode
          ? [
              `【本轮垂直切片文件级执行边界（对标 DSH / Spec-Kit / Superpowers）】`,
              `- 故事代号：${snapshot.storyCode}${snapshot.portalId ? ` ｜ 目标前端门户：[data-portal="${snapshot.portalId}"]（${snapshot.portalTitle || snapshot.portalId}）` : ''}`,
              snapshot.ownedFiles?.length ? `- 本轮聚焦目标文件（ownedFiles）：${snapshot.ownedFiles.join('、')}` : '',
              snapshot.uiAnchors?.length ? `- 必选前端原型与微交互还原清单（uiAnchors）：\n${snapshot.uiAnchors.map((a, i) => `  ${i + 1}. ${a}`).join('\n')}` : '',
              snapshot.seedRequirements?.length ? `- 开箱业务种子要求：\n${snapshot.seedRequirements.map(s => `  · ${s}`).join('\n')}` : '',
              hasDesignSpecsMount ? `- 上游设计事实源已只读挂载在 \`_upstream/design-specs/\`（含 01-prd.md / 01-interaction-spec.md / 01-prototype.html / 03-tasks.md），前端请直接继承原型的布局结构、CSS Token 与微交互态！` : '',
            ].filter(Boolean).join('\n')
          : ''
        const infraContractPrompt = formatInfraContractPrompt(snapshot.infraBindings ?? [])
        const userParts = [
          snapshot.revisionFeedback
            ? `【本轮返工修复指令（最高优先级 · 请直接精准 edit_file 修改目标文件，仅用 node --check 做语法自检后立即调用 submit_deliverable 交卷！严禁在内层沙箱尝试启动 HTTP 服务、curl 本地端口或搜寻 Chrome 二进制，外层门禁会自动启动真实服务并用无头 Chrome CDP 执行 1280x800 + 720x900 分屏验收）】\n${snapshot.revisionFeedback}`
            : '',
          `任务目标：${snapshot.objective}`,
          `工程标识：${snapshot.repoId}（基线 ${snapshot.baselineCommit.slice(0, 12)}）`,
          `已登记验收命令：${snapshot.commands.map(c => `${c.id} v${c.version}`).join('、') || '无'}`,
          verticalStoryMetaPrompt,
          uiKitPrompt,
          infraContractPrompt,
          workspaceDigest,
          features.length ? `【原子功能验收清单（共 ${features.length} 条，待通过 ${pendingFeatures.length} 条）】\n${features.map(f => `- [${f.status}] ${f.id} ${f.title}：${f.acceptance}${f.evidence ? `（上次证据：${f.evidence}）` : ''}`).join('\n')}` : '',
          progressLog ? `【前序检查点提交记录】\n${progressLog}` : '',
          snapshot.sources.length ? `已授权参考资料：\n${snapshot.sources.map(s => `### ${s.label}\n${s.body}`).join('\n\n')}` : '',
        ].filter(Boolean).join('\n\n')
        const runEmpId = store.employeeIdForMember(run.project_id, run.member_id)
        const runPolicy = store.getEmployeePolicy(runEmpId)
        const sandboxAvailable = process.platform === 'darwin' && spawnSync(sandbox, ['-p', '(version 1)(allow default)', '/usr/bin/true'], { timeout: 2000 }).status === 0
        // Keep user-configured MCP tools available on build runs; skip redundant research MCP on design/qa_contract contract stages
        const mcpConfigs = (runStageKind === 'design' || runStageKind === 'qa_contract')
          ? []
          : store.resolveMCPServersForEmployee(runEmpId)
        const mcpPool = new MCPPool()
        if (mcpConfigs.length) {
          const mcpInit = await mcpPool.connectAll(mcpConfigs, workspace)
          if (mcpInit.tools.length) {
            store.record(run.id, 'mcp', `已挂载 ${mcpInit.tools.length} 个 MCP 工具`)
          }
          for (const err of mcpInit.errors) {
            store.record(run.id, 'mcp', `MCP 服务 ${err.id} 连接失败：${err.error}`)
          }
        }
        try {
          const loopResult = await runNativeAgentLoop({
            connection: snapshot.nativeConnection,
            systemPrompt,
            userPrompt: userParts,
            workspace,
            home,
            allowedPaths: snapshot.rule.paths,
            readOnlyAnchors: snapshot.rule.anchors.map(a => a.file),
            commands: snapshot.commands,
            upstreamRepos,
            mcpPool,
            allowWebFetch: runPolicy.webAccess,
            maxSteps: stageMaxSteps,
            signal: ac.signal,
            onEvent: (kind, body) => {
              store.record(run.id, kind, body)
              this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind, body: body.slice(0, 1200) })
            },
            onDelta: delta => {
              this.#emit({ type: 'run_delta', projectId: run.project_id, runId: run.id, kind: delta.kind, chunk: delta.chunk, step: delta.step })
            },
            onTodo: todos => {
              store.recordRunTodos(run.id, todos)
              this.#emit({ type: 'run_todo', projectId: run.project_id, runId: run.id, todos })
            },
            sandboxRunner: async (exe, cmdArgs, cwd, timeout) => {
              const env = environment('', home)
              env.HARNESS_TEST_DATA_DIR = home
              env.HARNESS_TEST_PORT = '0'
              if (snapshot.sliceOrder) env.HARNESS_SLICE_ORDER = String(snapshot.sliceOrder)
              if (snapshot.cumulativeTestFiles?.length) env.HARNESS_CUMULATIVE_TESTS = snapshot.cumulativeTestFiles.join(',')
              const actualExe = sandboxAvailable ? sandbox : exe
              const actualArgs = sandboxAvailable ? ['-p', sandboxProfile(workspace!, home, upstreamPaths), exe, ...cmdArgs] : cmdArgs
              const proc = startProcess(actualExe, actualArgs, cwd, env, timeout, () => {})
              proc.child.stdin.end()
              return proc.done
            },
          })
          runAttestation = loopResult.attestation
          const receiptLine = formatAttestationReceipt(loopResult.attestation)
          store.recordRunUsage(run.id, loopResult.tokens, loopResult.steps)
          store.record(run.id, 'attestation', receiptLine)
          store.record(run.id, 'output', `内置 Agent 完成（${loopResult.steps} 步 · ${loopResult.tokens} tokens）：${loopResult.answer}`)
          this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'attestation', body: receiptLine })
          this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'usage', tokens: loopResult.tokens, steps: loopResult.steps })
        } finally {
          this.#aborts.delete(run.id)
          await mcpPool.closeAll()
        }
        store.assertCurrent(run)
        if (store.runtimeStatus(run.id) === 'stopping') {
          const checkpoint = saveCommit(snapshot, workspace, run.id)
          verifyDiff(snapshot, workspace, checkpoint)
          store.finishRun(run, { status: 'paused', detail: '已退出并保存检查点', checkpoint })
          return
        }
        commit = saveCommit(snapshot, workspace, run.id)
      } else {
        const prefix = sandboxArguments(driver,workspace,home,upstreamPaths)
        const env = environment(driver.credential_env,home,driver.executable)
        const args = driver.kind === 'dsh' ? ['--profile','acp'] : ['run','--pure','--format','json','--model',snapshot.model,'--',prompt(snapshot)]
        const runtime = this.#start(run,sandbox,[...prefix,...args],workspace,env,30*60*1000)
        this.#monitor.set(run.id,{snapshot,workspace,next:Date.now()+20000})
        let protocolFailure: unknown
        if (driver.kind === 'dsh') {
          try { await runDsh(runtime,snapshot.model,prompt(snapshot),workspace) }
          catch (error) { protocolFailure = error; runtime.stop() }
        } else {
          runtime.child.stdin.end()
        }
        const result = await this.#wait(run,runtime)
        this.#monitor.delete(run.id)
        store.assertCurrent(run)
        const drift = this.#drift.get(run.id)
        if (drift) throw new Error(drift)
        if (store.runtimeStatus(run.id) === 'stopping') {
          const checkpoint = saveCommit(snapshot,workspace,run.id)
          verifyDiff(snapshot,workspace,checkpoint)
          store.finishRun(run,{status:'paused',detail:'已退出并保存检查点',checkpoint})
          return
        }
        if (protocolFailure) throw protocolFailure
        if (result.code !== 0) throw new Error('执行器未成功结束，详见运行日志')
        commit = saveCommit(snapshot,workspace,run.id)
      }
      verifyDiff(snapshot,workspace,commit)
      const stageKind = snapshot.stageKind ?? 'build'
      const qualityReport: Record<string, unknown> = {
        stageKind,
        milestoneId: snapshot.milestoneId ?? null,
        ...(runAttestation ? { llmAttestation: runAttestation } : {}),
      }
      const failWithRepair = (shortDetail: string, repairPrompt: string) => {
        store.recordQualityReport(run.id, qualityReport)
        store.finishRun(run, { status: 'failed', detail: shortDetail, commit, checkpoint: commit })
        this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'failed', detail: shortDetail })
        if (!snapshot.manualCommit) {
          const repaired = store.scheduleAutoRepair(run, repairPrompt, commit)
          if (repaired) {
            store.record(run.id, 'repair', `已自动派生修复运行 ${repaired.id}`)
            this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'repair', body: `已自动派生修复运行 ${repaired.id}` })
          }
        }
      }

      // Stage Kind: design -> verify structured design artifact, run cross-role peer review, and pause at Gate 1.5 if gateMode requires
      if (stageKind === 'design') {
        const artifactRel = snapshot.artifactPath || 'docs/02-design.md'
        const artifactFull = join(workspace, artifactRel)
        const content = existsSync(artifactFull) ? readFileSync(artifactFull, 'utf8').trim() : ''
        const designCheck = checkDesignArtifact(content, {
          isBrownfield: Boolean(snapshot.isBrownfield),
          requireDeepContract: Boolean(snapshot.deepContract),
        })
        if (!designCheck.ok) {
          qualityReport.stageCheck = { ok: false, ...designCheck }
          const bfHint = snapshot.isBrownfield ? '，且因本项目为存量代码仓库，必须单列「存量代码复用与改动范围」章节（列出现有可复用模块与拟修改文件清单）' : ''
          const deepHint = snapshot.deepContract
            ? '，并补齐四维深水区工程契约表（① src/domains/* 与 src/guards/* 模块化目录边界；② 前置防幻觉核验、unresolved_streak >= 2 熔断升级状态机与 version 乐观锁 409 / action_token 幂等矩阵；③ cards 生成式富业务卡片载荷契约；④ SQLite FTS5 原生倒排索引与 src/seed.mjs 规模业务种子）'
            : ''
          failWithRepair(
            `设计文档 Check 未通过：${designCheck.summary}`,
            `架构设计文档 ${artifactRel} 未通过结构核验（${designCheck.summary}）。请补齐清晰的 Markdown 标题，并覆盖「架构与模块边界」「数据模型与状态流转」「接口契约与并发/权限策略」${bfHint}${deepHint}后重新交卷。`,
          )
          return
        }
        const stageId = snapshot.milestoneId || '02-design'
        const peerReview = await this.#runPeerReviewForStage({
          projectId: run.project_id,
          issueId: snapshot.issueId,
          stageId,
          targetKind: 'design',
          targetId: run.id,
          title: `Stage 2 · 架构设计与契约 (${stageId})`,
          content,
          preferredRoles: ['qa', 'product', 'engineering'],
        })
        const reviewNote = peerReview ? ` · ${peerReview.reviewerName} 评审：${peerReview.verdict === 'approved' ? '建议通过' : peerReview.verdict === 'changes_requested' ? `提出 ${peerReview.findings.length} 项待关注风险` : '已补充意见'}` : ''
        store.saveStageArtifact(run.project_id, snapshot.issueId, {
          stageId,
          title: `Stage 2 · 架构设计与契约 (${stageId})`,
          path: artifactRel,
          kind: 'design',
          content,
          checkStatus: 'passed',
          checkDetail: `${designCheck.summary}${reviewNote}`,
        })
        qualityReport.stageCheck = { ok: true, ...designCheck }
        if (peerReview) qualityReport.peerReview = peerReview
        store.recordQualityReport(run.id, qualityReport)
        const digest = sha(gitPatch(workspace, snapshot.baselineCommit, commit))
        const readyDetail = `设计产物 ${artifactRel} 已通过结构 Check${reviewNote}`
        store.finishRun(run, { status: 'ready', detail: readyDetail, commit, digest })
        if (run.auto_accept) {
          if (store.shouldPauseAtStageGate(run.project_id, snapshot.issueId, 'design', run.task_id)) {
            store.pauseAtStageGate(run, 'design', readyDetail)
            this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'ready', detail: readyDetail })
          } else {
            store.advancePipelineAfterRun(run)
            this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'accepted' })
          }
        } else {
          this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'ready' })
        }
        return
      }

      // Stage Kind: qa_contract -> verify independent QA authored test files (locked read-only for downstream build stages!)
      if (stageKind === 'qa_contract') {
        const baseForQa = snapshot.resumeCommit ?? snapshot.baselineCommit
        const qaFiles = readGit(workspace, 'diff', '--name-only', '--no-renames', '-z', baseForQa, commit).split('\0').filter(Boolean)
        if (!qaFiles.length) {
          failWithRepair('独立 QA 验收用例阶段未产出测试文件', '请先编写独立的验收测试脚本或契约测试文件再交卷（后续研发阶段将锁定这些测试文件为只读）。')
          return
        }
        const leakedNonTest = qaFiles.filter(f => !f.startsWith('test/') && !f.startsWith('tests/') && !/\.(?:test|spec)\.[a-z]+$/i.test(f))
        if (leakedNonTest.length) {
          failWithRepair(
            `QA 契约阶段越界写入了非测试文件：${leakedNonTest.join('、')}`,
            `qa_contract 阶段严禁创建或修改业务文件（${leakedNonTest.join('、')}），否则业务文件会被锁定为只读锚点！请删除这些非测试文件，仅保留 test/ 下的测试契约文件后重新交卷。`,
          )
          return
        }
        if ((snapshot.cumulativeTestFiles?.length ?? 0) > 1) {
          const missingSlices = snapshot.cumulativeTestFiles!.filter(exp => !qaFiles.includes(exp))
          if (missingSlices.length) {
            failWithRepair(
              `分片 QA 契约缺少 ${missingSlices.length} 个切片测试文件`,
              `请按架构拓扑分片要求补齐以下缺失的分片测试文件（用 node --check 校验语法后交卷）：\n${missingSlices.map(f => `- ${f}`).join('\n')}`,
            )
            return
          }
        }
        const esmRequireViolations: string[] = []
        for (const qf of qaFiles) {
          const absQf = join(workspace, qf)
          if (!existsSync(absQf) || !qf.endsWith('.mjs')) continue
          const srcTxt = readFileSync(absQf, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '')
          if (/\brequire\s*\(/.test(srcTxt) && !/\bcreateRequire\b/.test(srcTxt)) {
            esmRequireViolations.push(qf)
          }
        }
        if (esmRequireViolations.length) {
          failWithRepair(
            `ESM 测试文件裸调了 CommonJS require()：${esmRequireViolations.join('、')}`,
            `以下 .mjs 测试文件在 ES Module 作用域内裸调了 require(...)，运行时会抛 ReferenceError: require is not defined（后续锁定为只读后研发无法代改！）：\n${esmRequireViolations.map(f => `- ${f}`).join('\n')}\n请改用 Node 22 原生全局 fetch() 或文件顶层 import http from 'node:http' / createRequire(import.meta.url)，校验无误后重新交卷。`,
          )
          return
        }
        const qaDepthInputs = qaFiles
          .map(qf => {
            const absQf = join(workspace!, qf)
            return existsSync(absQf) ? { path: qf, content: readFileSync(absQf, 'utf8') } : null
          })
          .filter((x): x is { path: string; content: string } => Boolean(x))
        const qaDepth = checkQaContractDepth(qaDepthInputs, {
          requireAdversarialDepth: Boolean(snapshot.adversarialQaDepth),
        })
        qualityReport.qaDepth = qaDepth
        if (!qaDepth.ok) {
          failWithRepair(
            `QA 契约对抗性深度未达标：${qaDepth.summary}`,
            `独立 QA 测试卷必须跳出浅层 Happy-Path，锁定深水区行为边界（${qaDepth.summary}）。请在不修改非测试文件的前提下，在对应切片测试中补充缺失的对抗性断言（如：不存在的虚构单号 404/未核验拒答、多轮状态流转/连续未决熔断升级、version 乐观锁 409 冲突或 action_token 幂等、以及前端门户脚本与 cards 富业务卡片断言），用 node --check 校验语法后重新交卷。`,
          )
          return
        }
        store.saveStageArtifact(run.project_id, snapshot.issueId, {
          stageId: snapshot.milestoneId || '03-qa-contract',
          title: `Stage QA · 独立验收测试契约 (${snapshot.milestoneId || '03-qa-contract'})`,
          path: qaFiles[0],
          kind: 'qa_contract',
          content: `已锁定以下独立验收测试文件供后续研发阶段只读校验：\n${qaFiles.map(f => `- \`${f}\``).join('\n')}`,
          checkStatus: 'passed',
          checkDetail: `已生成并锁定 ${qaFiles.length} 个独立验收文件`,
        })
        qualityReport.stageCheck = { ok: true, detail: `已锁定 ${qaFiles.length} 个独立验收文件` }
        store.recordQualityReport(run.id, qualityReport)
        const digest = sha(gitPatch(workspace, snapshot.baselineCommit, commit))
        const qaDetail = `独立验收契约已生成（${qaFiles.length} 文件，后续锁定只读）`
        store.finishRun(run, { status: 'ready', detail: qaDetail, commit, digest })
        if (run.auto_accept) {
          if (store.shouldPauseAtStageGate(run.project_id, snapshot.issueId, 'qa_contract', run.task_id)) {
            store.pauseAtStageGate(run, 'qa_contract', qaDetail)
            this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'ready', detail: qaDetail })
          } else {
            store.advancePipelineAfterRun(run)
            this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'accepted' })
          }
        } else {
          this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'ready' })
        }
        return
      }

      const projectInfraEnv = store.resolveProjectRuntimeEnv(run.project_id)
      for (const check of snapshot.commands) {
        store.assertCurrent(run)
        if (this.#closing || store.runtimeStatus(run.id) === 'stopping') {
          store.finishRun(run,{status:'paused',detail:'已暂停并保存待验证提交',checkpoint:commit})
          return
        }
        const env = { ...environment('',home), ...projectInfraEnv.env }
        env.HARNESS_TEST_DATA_DIR = home
        env.HARNESS_TEST_PORT = '0'
        if (snapshot.sliceOrder) env.HARNESS_SLICE_ORDER = String(snapshot.sliceOrder)
        if (snapshot.cumulativeTestFiles?.length) env.HARNESS_CUMULATIVE_TESTS = snapshot.cumulativeTestFiles.join(',')
        const runtime = this.#start(run,check.executable,check.args,scoped(workspace,check.directory),env,check.timeout)
        runtime.child.stdin.end()
        const result = await this.#wait(run,runtime)
        if (store.runtimeStatus(run.id) === 'stopping') {
          store.finishRun(run,{status:'paused',detail:'命令已停止，保留待验证提交',checkpoint:commit})
          return
        }
        store.assertCurrent(run)
        store.testReceipt(run.id,check,commit,result.code,result.output)
        if (result.code !== 0) {
          const failDetail = `验收命令失败：${check.id}（退出码 ${String(result.code)}）\n${result.output.slice(-2000)}`
          failWithRepair(`验收命令失败：${check.id}`, failDetail)
          return
        }
        if (readGit(workspace,'rev-parse','HEAD') !== commit || readGit(workspace,'status','--porcelain=v1','--untracked-files=no')) {
          throw new Error('验收命令改变了候选提交或已跟踪文件')
        }
      }

      // Hard Gate 1: Deterministic Anti-Stub Static Scan
      if (!snapshot.manualCommit) {
        const antiStub = runAntiStubGate(workspace, snapshot.baselineCommit, commit)
        qualityReport.antiStub = antiStub
        store.record(run.id, 'gate', antiStub.ok
          ? `反偷懒静态门禁通过（已扫描 ${antiStub.checkedFiles} 个变更文件）`
          : `反偷懒静态门禁拦截：发现 ${antiStub.violations.length} 处问题`)
        this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'gate', body: antiStub.ok ? '反偷懒门禁通过' : `反偷懒门禁拦截 ${antiStub.violations.length} 处` })
        if (!antiStub.ok) {
          const lines = antiStub.violations.slice(0, 12).map(v => `- ${v.file}:${v.line} [${v.rule}] ${v.snippet}`).join('\n')
          failWithRepair(`反偷懒门禁拦截（${antiStub.violations.length} 处未实现/占位/禁用弹窗）`, `反偷懒静态门禁未通过，请清除以下占位代码、TODO 或禁用原生弹窗后重新自测交卷：\n${lines}`)
          return
        }

        // Hard Gate 1.5: Vertical Story Portal Script Mount Check (ensure public/portal-*.js in ownedFiles is mounted in public/index.html or imported by public/app.js)
        const expectedPortalScripts = (snapshot.ownedFiles ?? []).filter(f => /^public\/portal-[^/]+\.js$/i.test(f))
        if (expectedPortalScripts.length > 0 && existsSync(join(workspace, 'public', 'index.html'))) {
          const indexHtml = readFileSync(join(workspace, 'public', 'index.html'), 'utf8')
          const appJs = existsSync(join(workspace, 'public', 'app.js')) ? readFileSync(join(workspace, 'public', 'app.js'), 'utf8') : ''
          const unmountedPortals: string[] = []
          for (const relScript of expectedPortalScripts) {
            const baseName = relScript.replace(/^public\//, '')
            if (!existsSync(join(workspace, relScript))) {
              unmountedPortals.push(`${relScript}（文件尚未创建）`)
            } else if (!indexHtml.includes(baseName) && !appJs.includes(baseName)) {
              unmountedPortals.push(`${relScript}（未在 public/index.html 中挂载 <script src="/${baseName}"></script>）`)
            }
          }
          if (unmountedPortals.length > 0) {
            qualityReport.portalMountGate = { ok: false, unmountedPortals }
            store.record(run.id, 'gate', `前端门户挂载门禁拦截：${unmountedPortals.join('；')}`)
            this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'gate', body: `门户脚本未挂载：${unmountedPortals.join('；')}` })
            failWithRepair(
              `前端门户脚本未挂载到 index.html：${unmountedPortals.join('；')}`,
              `垂直故事门户挂载门禁拦截：本切片要求交付并真实挂载以下前端门户模块，但检测到尚未接入页面入口：\n${unmountedPortals.map(x => `- ${x}`).join('\n')}\n请在 public/index.html 底部 <script src="/app.js"></script> 之后补充对应的 <script src="/portal-....js"></script> 标签（确保浏览器加载 / 时真实执行并渲染对应 [data-portal-panel] 视图），用 node --check 校验语法后立即 submit_deliverable。`,
            )
            return
          }
          qualityReport.portalMountGate = { ok: true, mounted: expectedPortalScripts }
        }

        // Hard Gate 1.6: Dual-Mode Infrastructure Adapter & Production Fail-Fast Gate (P17)
        const activeInfraBindings = snapshot.infraBindings ?? []
        const isFinalBuild = stageKind === 'build' && snapshot.isFinalMilestone !== false
        if (isFinalBuild && activeInfraBindings.length > 0) {
          const pipeCmdInfo = store.latestPreviewCandidates(run.project_id)
          const infraGate = await runInfraContractGate(workspace, activeInfraBindings, {
            previewCommand: pipeCmdInfo.previewCommand,
            forbiddenSecrets: projectInfraEnv.activeRealSecrets,
          })
          qualityReport.infraContractGate = infraGate
          store.record(run.id, 'gate', infraGate.ok
            ? `🔌 基础设施双模契约与生产 Fail-Fast 门禁通过（${infraGate.checkedBindings} 项环境变量 · .env.example / 部署编排 / NODE_ENV=production 缺参阻断已核验）`
            : `🔌 基础设施双模契约门禁拦截：${infraGate.violations.join('；')}`)
          this.#emit({
            type: 'run_event',
            projectId: run.project_id,
            runId: run.id,
            kind: 'gate',
            body: infraGate.ok ? '基础设施双模契约门禁通过' : `基础设施双模契约未通过（${infraGate.violations.length} 项）`,
          })
          if (!infraGate.ok) {
            failWithRepair(
              `基础设施双模契约未通过：${infraGate.violations[0].slice(0, 120)}`,
              `基础设施与环境变量双模契约门禁（P17）拦截——当用户暂未提供外部连接串或配置了外部数据库/缓存/模型契约时，严禁仅写死本地临时库！请补齐以下缺失交付物与防丢数据保护后交卷：\n${infraGate.violations.map(v => `- ${v}`).join('\n')}`,
            )
            return
          }
        }
      }

      // Hard Gate 2: Real Chrome CDP Runtime Browser Smoke + Conditional Runtime Checks (on final slice when topology-sliced, or all non-sliced builds)
      const isIntermediateArchSlice = Boolean(snapshot.sliceOrder) && snapshot.isFinalMilestone === false
      if (!snapshot.manualCommit && !isIntermediateArchSlice) {
        const pipeInfo = store.latestPreviewCandidates(run.project_id)
        const runtimeOutcome = await this.#runEphemeralRuntimeGates(
          workspace,
          pipeInfo.previewCommand,
          home,
          snapshot.runtimeChecks ?? [],
          {
            currentStageId: snapshot.milestoneId ?? undefined,
            isFinalMilestone: snapshot.isFinalMilestone !== false,
            requiredPortalIds: snapshot.isFinalMilestone !== false ? (snapshot.requiredPortalIds ?? []) : [],
            extraEnv: projectInfraEnv.env,
          },
        )
        if (runtimeOutcome?.browserSmoke) {
          const smoke = runtimeOutcome.browserSmoke
          qualityReport.browserSmoke = smoke
          if (smoke.mode === 'static-fallback') {
            const fbMsg = '⚠️ 浏览器冒烟降级提示：本机未找到可用无头 Chrome，本次降级为静态 HTML 扫描（未执行浏览器 JS）'
            store.record(run.id, 'gate', fbMsg)
            this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'gate', body: fbMsg })
          }
          store.record(run.id, 'gate', smoke.ok
            ? `${smoke.mode === 'chrome-cdp' ? '真浏览器 Chrome CDP 运行态冒烟通过' : '静态降级冒烟通过（非真浏览器）'}（${smoke.mode} · 文本 ${smoke.textLength} 字 · 交互控件 ${smoke.interactiveCount} 个 · 已点切 ${smoke.clickedTabs} 个视图 · 0 报错）`
            : `真浏览器运行态冒烟失败：${smoke.error ?? '未知错误'}`)
          this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'gate', body: smoke.ok ? '真浏览器 CDP 冒烟通过' : `浏览器冒烟失败：${smoke.error ?? ''}` })
          if (!smoke.ok) {
            const detailLines = [
              smoke.error ? `错误汇总：${smoke.error}` : '',
              smoke.pageErrors.length ? `JS 未捕获异常：\n${smoke.pageErrors.join('\n')}` : '',
              smoke.consoleErrors.length ? `Console Error：\n${smoke.consoleErrors.join('\n')}` : '',
              smoke.failedRequests.length ? `失败请求：\n${smoke.failedRequests.join('\n')}` : '',
              smoke.stubMatches.length ? `占位文案：${smoke.stubMatches.join('、')}` : '',
            ].filter(Boolean).join('\n')
            failWithRepair(`真浏览器冒烟未通过：${(smoke.error ?? '页面异常').slice(0, 120)}`, `真浏览器运行态冒烟门禁失败，请逐项修复以下运行时错误后重跑测试交卷：\n${detailLines}`)
            return
          }
        }
        if (runtimeOutcome?.mockLedger) {
          const ml = runtimeOutcome.mockLedger
          qualityReport.targetMockLedger = ml
          store.record(run.id, 'gate', `🔍 目标系统外部依赖与仿真挂牌核验：${ml.summary}`)
          this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'gate', body: `外部依赖挂牌：${ml.summary}` })
          if (!ml.ok) {
            const isExpired = (ml.expiredMocks?.length ?? 0) > 0
            failWithRepair(
              isExpired
                ? `内部临时 Mock 逾期未转正：${ml.expiredMocks.join('；')}`
                : `发现未挂牌隐式伪调用：${ml.undeclaredSuspectFiles.join('、')}`,
              isExpired
                ? `反假象门禁（P15 临时桩到期清零）拦截：当前已到达目标/终局合龙阶段，但以下内部临时 Mock 仍未替换为真实实现：\n${ml.expiredMocks.map(x => `- ${x}`).join('\n')}\n请移除 TEMP_MOCK / internal_temp 临时桩，接入真实业务模块代码并重跑契约测试后交卷。`
                : `反假象门禁（P15）拦截：检测到 ${ml.undeclaredSuspectFiles.join('、')} 存在疑似伪装外部商业接口/大模型的隐式模拟代码，但未在 GET /api/health 的 integrations 数组及接口 executionMode 字段中诚实挂牌披露。若是本机能力请改为真实实现；若是跨网无凭据依赖，请在 /api/health integrations 与界面琥珀色水印中显式挂牌后再交卷。`,
            )
            return
          }
        }
        if (runtimeOutcome?.conditional && runtimeOutcome.conditional.results.length) {
          qualityReport.conditionalChecks = runtimeOutcome.conditional
          const failedConds = runtimeOutcome.conditional.results.filter(c => !c.ok)
          store.record(run.id, 'gate', failedConds.length === 0
            ? `专项运行态 Check 通过（${runtimeOutcome.conditional.results.map(c => c.kind).join('、')}）`
            : `专项运行态 Check 未通过：${failedConds.map(c => `${c.kind}: ${c.detail}`).join('；')}`)
          if (failedConds.length) {
            failWithRepair(`专项运行态 Check 失败：${failedConds[0].kind}`, `以下专项运行态门禁未通过，请排查并修复：\n${failedConds.map(c => `- [${c.kind}] ${c.detail}`).join('\n')}`)
            return
          }
        }
      }

      // Hard Gate 3: Cold-Start Independent QA Evaluator (on final milestone for topology-sliced builds, saving LLM QA tokens on intermediate slices!)
      if (!snapshot.manualCommit && snapshot.nativeConnection && !isIntermediateArchSlice && (snapshot.isFinalMilestone !== false || (snapshot.milestoneFeatureIds?.length ?? 0) > 0)) {
        const qaEval = await this.#runIndependentQA(run, snapshot, workspace, commit, qualityReport)
        if (qaEval) {
          qualityReport.qaEvaluation = qaEval
          const qaMd = [
            `# Stage QA · 独立验收报告（${qaEval.evaluator}）`,
            '',
            `- 裁定结果：**${qaEval.verdict}**（${qaEval.passingCount}/${qaEval.totalCount} 通过）`,
            ...(qaEval.defects.length ? ['', '## 发现的缺陷', ...qaEval.defects.map(d => `- ${d}`)] : ['', '所有核验条款均已提供真实实现与运行态证据。']),
          ].join('\n')
          store.saveStageArtifact(run.project_id, snapshot.issueId, {
            stageId: '04-qa-report',
            title: 'Stage QA · 独立端到端验收报告',
            path: 'docs/04-qa-report.md',
            kind: 'qa_report',
            content: qaMd,
            checkStatus: qaEval.verdict === 'PASS' ? 'passed' : 'failed',
            checkDetail: `${qaEval.evaluator} 裁定 ${qaEval.verdict}（${qaEval.passingCount}/${qaEval.totalCount} 通过）`,
          })
          if (qaEval.verdict === 'FAIL') {
            const defects = qaEval.defects.map(d => `- ${d}`).join('\n')
            failWithRepair(`独立 QA 逐条验收未通过（${qaEval.passingCount}/${qaEval.totalCount} 通过）`, `独立 QA（${qaEval.evaluator}）对照功能清单逐条核验未通过，请补齐缺失功能并修复以下缺陷：\n${defects}`)
            return
          }
        }
      }

      if (snapshot.milestoneId) {
        let diffStat = ''
        try { diffStat = readGit(workspace, 'diff', '--stat', snapshot.resumeCommit ?? snapshot.baselineCommit, commit) } catch { /* ignore */ }
        store.saveStageArtifact(run.project_id, snapshot.issueId, {
          stageId: snapshot.milestoneId,
          title: `Milestone · ${snapshot.milestoneId}`,
          path: snapshot.repoId,
          kind: 'milestone',
          content: `# 里程碑 ${snapshot.milestoneId} 交付记录\n\n提交：\`${commit.slice(0, 12)}\`\n\n\`\`\`\n${diffStat || '(no diff)'}\n\`\`\``,
          checkStatus: 'passed',
          checkDetail: `代码与外环门禁全部通过 (${commit.slice(0, 9)})`,
        })
      }

      store.recordQualityReport(run.id, qualityReport)
      const digest = sha(gitPatch(workspace,snapshot.baselineCommit,commit))
      const readyMsg = '路径、契约、登记命令与质量门禁已全部核验'
      store.finishRun(run,{status:'ready',detail:readyMsg,commit,digest})
      if (run.auto_accept) {
        if (store.shouldPauseAtStageGate(run.project_id, snapshot.issueId, 'build', run.task_id)) {
          store.pauseAtStageGate(run, 'build', readyMsg)
          this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'ready', detail: readyMsg })
        } else {
          store.advancePipelineAfterRun(run)
          this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'accepted' })
        }
      } else {
        this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status: 'ready' })
      }
    } catch (error) {
      if (store.runtimeStatus(run.id) === 'unknown') return
      let status = 'failed'
      let currentSnap: Snapshot | null = null
      try { currentSnap = store.assertCurrent(run) } catch { status = 'superseded' }
      if (status !== 'superseded' && store.runtimeStatus(run.id) === 'stopping') status = 'paused'
      const detail = error instanceof Error ? error.message : String(error)
      if (status !== 'superseded' && currentSnap?.nativeConnection) {
        const prov = classifyConnectionProvenance({
          protocol: currentSnap.nativeConnection.protocol,
          baseUrl: currentSnap.nativeConnection.baseUrl,
          model: currentSnap.nativeConnection.model,
        })
        const quotaExhausted = /insufficient_user_quota|预扣费|余额不足|quota|402/i.test(detail)
        const remMatch = detail.match(/用户剩余额度:\s*(¥?[0-9.]+)/)
        const reqQuotaMatch = detail.match(/需要预扣费额度:\s*(¥?[0-9.]+)/)
        const reqIdMatch = detail.match(/request id:\s*([A-Za-z0-9_-]+)/i)
        const failedAtt: LLMAttestation = runAttestation ?? {
          callKind: prov.callKind,
          isMockOrLoopback: prov.isMockOrLoopback,
          endpointHost: prov.endpointHost,
          protocol: currentSnap.nativeConnection.protocol,
          requestedModel: currentSnap.nativeConnection.model,
          returnedModel: currentSnap.nativeConnection.model,
          httpCalls: 1,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          elapsedMs: 0,
          quotaStepDownCount: quotaExhausted ? 1 : 0,
          callFailed: true,
          quotaExhausted,
          noMockFallback: true,
          ...(remMatch?.[1] ? { remainingBalance: remMatch[1] } : {}),
          ...(reqQuotaMatch?.[1] ? { requiredPreDeduct: reqQuotaMatch[1] } : {}),
          ...(reqIdMatch?.[1] ? { sampleRequestId: reqIdMatch[1] } : {}),
          ...(prov.warning ? { warning: prov.warning } : {}),
        }
        store.recordQualityReport(run.id, {
          stageKind: currentSnap.stageKind ?? 'build',
          milestoneId: currentSnap.milestoneId ?? null,
          llmAttestation: failedAtt,
        })
        const failReceipt = quotaExhausted
          ? `🔴 真实远端调用因额度不足诚实阻断（零 Mock 兜底）：网关 ${prov.endpointHost} · 模型 ${currentSnap.nativeConnection.model}${remMatch?.[1] ? ` · 剩余额度 ${remMatch[1]}` : ''}${reqQuotaMatch?.[1] ? ` / 需预扣 ${reqQuotaMatch[1]}` : ''}${reqIdMatch?.[1] ? ` · ReqID ${reqIdMatch[1]}` : ''}`
          : `🔴 真实调用异常阻断（零 Mock 兜底）：网关 ${prov.endpointHost} · 模型 ${currentSnap.nativeConnection.model} · ${detail.slice(0, 160)}`
        store.record(run.id, 'attestation', failReceipt)
        this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'attestation', body: failReceipt })
      }
      let checkpoint: string | undefined
      if (workspace && status !== 'superseded' && currentSnap) {
        try {
          const cand = saveCommit(currentSnap, workspace, run.id)
          const base = currentSnap.resumeCommit ?? currentSnap.baselineCommit
          if (cand && cand !== base) {
            verifyDiff(currentSnap, workspace, cand)
            checkpoint = cand
            store.record(run.id, 'checkpoint', `异常中断前已自动保存有效工作区 Git 检查点 ${cand.slice(0, 12)}（恢复后可直接续跑，不丢前序落盘文件）`)
          } else if (currentSnap.resumeCommit) {
            checkpoint = currentSnap.resumeCommit
            store.record(run.id, 'checkpoint', `异常中断前已保留继承的 Git 检查点 ${checkpoint.slice(0, 12)}（可直接从该检查点无损恢复）`)
          }
        } catch {
          if (currentSnap.resumeCommit) checkpoint = currentSnap.resumeCommit
        }
      }
      store.finishRun(run, { status, detail, ...(checkpoint ? { checkpoint } : {}) })
      this.#emit({ type: 'run_status', projectId: run.project_id, runId: run.id, status, detail })
    } finally {
      this.#monitor.delete(run.id)
      this.#drift.delete(run.id)
    }
  }

  async #runEphemeralRuntimeGates(
    workspace: string,
    previewCommand: string,
    home: string,
    runtimeChecks: string[],
    mockOpts: { currentStageId?: string; isFinalMilestone?: boolean; requiredPortalIds?: string[]; extraEnv?: Record<string, string> } = {},
  ): Promise<{ browserSmoke: BrowserRuntimeSmokeReport | null; conditional: { ok: boolean; results: ConditionalCheckResult[] } | null; mockLedger: TargetMockLedgerReport | null } | null> {
    const staticRoot = [workspace, join(workspace, 'public'), join(workspace, 'web'), join(workspace, 'dist')]
      .find(dir => existsSync(join(dir, 'index.html')))
    const hasCustomCmd = Boolean(previewCommand.trim())
    const needCustomServer = hasCustomCmd && (Boolean(staticRoot) || runtimeChecks.length > 0)
    if (!staticRoot && !needCustomServer) return null

    const dataDir = join(home, 'smoke-preview')
    mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    let stopServer: () => Promise<void> = async () => {}

    const bootServer = async (): Promise<string | null> => {
      await stopServer()
      stopServer = async () => {}
      const port = await allocatePort()
      const url = `http://127.0.0.1:${port}`
      if (needCustomServer) {
        const env: NodeJS.ProcessEnv = {
          ...environment('', dataDir),
          ...(mockOpts.extraEnv ?? {}),
          PORT: String(port),
          HARNESS_TEST_PORT: String(port),
          HARNESS_TEST_DATA_DIR: dataDir,
        }
        const child = spawn('/bin/sh', ['-c', previewCommand.trim()], { cwd: workspace, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
        stopServer = async () => {
          if (child.pid) {
            try { process.kill(-child.pid, 'SIGTERM') } catch { /* exited */ }
            await new Promise(r => setTimeout(r, 200))
            try { process.kill(-child.pid, 'SIGKILL') } catch { /* exited */ }
          }
        }
        const ready = await waitForPort(port, 4500)
        return ready ? url : null
      }
      const realStatic = realpathSync(staticRoot!)
      let srv: Server
      const staticUrl = await new Promise<string>((resolveUrl, rejectUrl) => {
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
        srv.listen(port, '127.0.0.1', () => resolveUrl(`http://127.0.0.1:${port}`))
      })
      stopServer = async () => new Promise<void>(done => { srv.closeAllConnections?.(); srv.close(() => done()) })
      return staticUrl
    }

    try {
      const url = await bootServer()
      if (!url) {
        return {
          browserSmoke: {
            ok: false, mode: 'chrome-cdp', url: '', textLength: 0, interactiveCount: 0, clickedTabs: 0,
            consoleErrors: [], pageErrors: [], failedRequests: [], stubMatches: [],
            error: `预览服务（${previewCommand.trim()}）未能在 4.5 秒内监听端口`,
          },
          conditional: null,
          mockLedger: null,
        }
      }
      const browserSmoke = staticRoot ? await runBrowserRuntimeSmoke(url, { requiredPortalIds: mockOpts.requiredPortalIds }) : null
      const mockLedger = await probeTargetMockLedger(url, workspace, mockOpts)
      const nonBrowserChecks = runtimeChecks.filter(c => c !== 'browser_cdp')
      const conditional = nonBrowserChecks.length
        ? await runConditionalRuntimeChecks(url, nonBrowserChecks, needCustomServer ? bootServer : undefined)
        : null
      return { browserSmoke, conditional, mockLedger }
    } finally {
      await stopServer()
    }
  }

  async #runIndependentQA(
    run: WorkRun,
    snapshot: Snapshot,
    workspace: string,
    commit: string,
    qualityReport: Record<string, unknown>,
  ): Promise<{ evaluator: string; verdict: 'PASS' | 'FAIL'; passingCount: number; totalCount: number; defects: string[]; llmAttestation?: LLMAttestation } | null> {
    const store = this.#store
    const allFeatures = store.listFeatures(run.project_id, snapshot.issueId)
    const scopedIds = (!snapshot.isFinalMilestone && snapshot.milestoneFeatureIds?.length) ? new Set(snapshot.milestoneFeatureIds) : null
    const features = scopedIds ? allFeatures.filter(f => scopedIds.has(f.id)) : allFeatures
    if (!features.length) return null
    const evaluator = store.findEvaluatorConnection(run.project_id)
    if (!evaluator) return null

    store.record(run.id, 'gate', `启动独立 QA（${evaluator.memberName}）冷启动逐条核验 ${features.length} 项功能条款…`)
    this.#emit({ type: 'run_event', projectId: run.project_id, runId: run.id, kind: 'gate', body: `独立 QA ${evaluator.memberName} 正在逐条核验 ${features.length} 项功能` })

    let diffStat = ''
    try { diffStat = readGit(workspace, 'diff', '--stat', snapshot.baselineCommit, commit) } catch { /* ignore */ }
    const designBundle = store.materializeDesignSpecsRepo(run.project_id, snapshot.issueId)
    const qaUpstreams = designBundle ? [designBundle] : []
    const workspaceDigest = buildWorkspaceExportDigest(workspace)
    const qaSystem = [
      `你是独立验收测试评审官（${evaluator.memberName}），运行在全新隔离上下文中，绝不盲信研发自述。`,
      snapshot.isFinalMilestone !== false
        ? `【全项目多端合龙总验收口径】本次为全项目终局合龙总验收，工作区包含从 S1 到终局切片累计交付的全部代码（如 src/routes-foundation.mjs、src/routes-us1.mjs、src/routes-us2.mjs、src/routes-us3.mjs 及 public/app.js、public/portal-us1.js、public/portal-us2.js、public/portal-us3.js 等）。核验 F-01..F-N 时必须在整个工作区全量前后端文件中查找对应端实现（客户会话查 portal-us1/routes-us1，坐席工作台与 Copilot 查 portal-us2/routes-us2，知识库与评测后台查 portal-us3/routes-us3），严禁仅查单个切片文件而误判其他端条款 missing！`
        : '',
      `你必须执行【Two-Stage 双阶段严格审查（对标 Obra Superpowers & Spec-Kit）】，用只读工具（list_files / read_file / grep_search / git_diff）同时抽查后端 src/* 与前端 public/* 真实代码（若挂载了 _upstream/design-specs/，必须对照 01-interaction-spec.md / 01-prototype.html / 03-tasks.md 核查界面还原度！）：`,
      `【第一关：Stage 1 · 前端原型与真实交互还原度审查（根治“有后端 API 却无界面/拿接口调试页顶包”）】`,
      `- 凡属于面向用户/坐席/管理员的交互与页面功能条款：必须【后端真落库 + public/* 前端真实渲染出对应业务视图与可操作控件】双轨齐全才可判通过！`,
      `- 若某项用户功能只实现了后端 HTTP 路由，但 public/* 前端没有对应的交互面板/控件（或者前端只是简陋“登录演示 401/200 / 健康探针调试页”、缺少开箱业务种子导致打开是空白壳），必须一律判为 partial 并在 defects 明确点名缺失的前端视图或交互控件，绝不允许判 passing！`,
      `【第二关：Stage 2 · P15 反假象与测试染色三态裁定规则】`,
      `- passing（真链路通过）：后端真实持久化/动态计算 + 前端真实界面交互全链路闭环；`,
      `- mocked_pass（带桩有条件通过）：仅当某条款涉及跨网外部商业服务（如支付/短信/外部大模型），在当前无商业凭据沙箱中通过已诚实挂牌的 external_sandbox Adapter 跑通且界面已就绪（染色标记待接入真凭据复测，绝不混同于纯真 passing！）；`,
      `- failing/missing（假象拦截）：凡发现 ① 用内存数组冒充数据库、② 硬编码死数字冒充统计看板、③ 残留逾期未转正的内部临时桩（internal_temp / TEMP_MOCK）、④ 用 if-else/setTimeout 伪装大模型或第三方网关却未挂牌披露，一律判 failing 并在 defects 点名揭露！`,
      `最终必须仅输出合法 JSON（不要附加 Markdown 解释）：{"verdict":"PASS"|"FAIL","features":[{"id":"F-01","status":"passing"|"mocked_pass"|"partial"|"missing","evidence":"简短客观证据（须同时注明后端与前端核验情况；若为 mocked_pass 注明所依赖的沙箱桩名称）"}],"defects":["若 FAIL 列出具体缺漏或偏离点"]}`,
    ].join('\n\n')
    const isFullProjectQA = snapshot.isFinalMilestone !== false
    const qaPrompt = JSON.stringify({
      evaluationScope: isFullProjectQA ? 'FULL_PROJECT_ALL_PORTALS' : 'MILESTONE_SLICE',
      objective: isFullProjectQA
        ? `全项目多端终局合龙总验收（核验整个工作区累计交付的全部后端路由 src/* 与全部前端门户 public/* [${(snapshot.requiredPortalIds ?? []).join(', ')}]。重要准则：① 各业务端的专属功能只需在其所属门户闭环即可——客户问答/转人工在 chat 端(portal-us1/routes-us1)，三栏坐席工作台/结构化交接包/Copilot 三键草稿在 workbench 端(portal-us2/routes-us2)，知识库/离线评测门禁/策略中心在 admin 端(portal-us3/routes-us3)，严禁因为 A 端功能未重复出现在 B 端后台而误判 partial；② 凡涉及跨网外部大模型/第三方商业网关、在无商业凭据沙箱中已通过 /api/health integrations 的 external_sandbox 诚实挂牌且具备本地降级引擎可用闭环的条款，按规则应判为 mocked_pass 而非 partial）`
        : snapshot.objective,
      currentFinalSliceNote: isFullProjectQA ? snapshot.objective : undefined,
      requiredPortalIds: snapshot.requiredPortalIds ?? [],
      hasDesignSpecsMount: qaUpstreams.length > 0,
      workspaceDigest,
      features: features.map(f => ({ id: f.id, title: f.title, acceptance: f.acceptance })),
      diffStat,
      qualityReport,
    })

    try {
      const qaRes = await runNativeAgentLoop({
        connection: { ...evaluator.connection, toolProfile: 'readonly' },
        systemPrompt: qaSystem,
        userPrompt: qaPrompt,
        workspace,
        upstreamRepos: qaUpstreams,
        allowWebFetch: false,
        maxSteps: 14,
      })
      const qaReceipt = formatAttestationReceipt(qaRes.attestation)
      store.record(run.id, 'attestation', `[独立 QA · ${evaluator.memberName}] ${qaReceipt}`)
      const cleaned = qaRes.answer.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, '$1')
      let parsed: {
        verdict?: string
        features?: { id?: string; status?: string; evidence?: string }[]
        defects?: string[]
      }
      try {
        parsed = JSON.parse(cleaned)
      } catch {
        const extracted = extractJsonObject(qaRes.answer)
        if (!extracted) throw new Error('独立 QA 未返回可解析的 JSON 裁定结构')
        parsed = extracted as typeof parsed
      }
      const allowedStatus = new Set(['passing', 'mocked_pass', 'partial', 'missing', 'failing'])
      const updates: { id: string; status: 'failing' | 'passing' | 'mocked_pass' | 'partial' | 'missing'; evidence: string }[] = []
      for (const f of (parsed.features ?? [])) {
        if (!f.id || !features.some(orig => orig.id === f.id)) continue
        const st = (f.status && allowedStatus.has(f.status) ? f.status : 'partial') as 'failing' | 'passing' | 'mocked_pass' | 'partial' | 'missing'
        updates.push({ id: f.id, status: st, evidence: String(f.evidence ?? '') })
      }
      if (updates.length) {
        store.updateFeatureStatuses(run.project_id, snapshot.issueId, updates)
        this.#emit({ type: 'features_updated', projectId: run.project_id, issueId: snapshot.issueId })
      }
      const latestFeatures = store.listFeatures(run.project_id, snapshot.issueId)
      const passingCount = latestFeatures.filter(f => f.status === 'passing' || f.status === 'mocked_pass').length
      const mockedPassCount = latestFeatures.filter(f => f.status === 'mocked_pass').length
      const incomplete = latestFeatures.filter(f => f.status !== 'passing' && f.status !== 'mocked_pass')
      const defects = Array.isArray(parsed.defects) ? parsed.defects.map(String).filter(Boolean) : []
      for (const f of incomplete) {
        const line = `${f.id} ${f.title} [${f.status}]：${f.evidence || f.acceptance}`
        if (!defects.some(d => d.includes(f.id))) defects.push(line)
      }
      const verdict: 'PASS' | 'FAIL' = (parsed.verdict === 'PASS' && incomplete.length === 0) ? 'PASS' : 'FAIL'
      store.record(run.id, 'gate', `独立 QA 裁定：${verdict}（${passingCount}/${latestFeatures.length} 通过${mockedPassCount ? `，其中 ${mockedPassCount} 项为 🧪 带桩通过待转正` : ''}）`)
      return { evaluator: evaluator.memberName, verdict, passingCount, totalCount: latestFeatures.length, defects, llmAttestation: qaRes.attestation }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      qualityReport.qaSkippedWarning = `独立 QA 未能完成结构化裁定：${msg.slice(0, 160)}`
      store.record(run.id, 'gate', `⚠️ 独立 QA 核验降级跳过（解析或调用异常：${msg.slice(0, 160)}）`)
      return null
    }
  }

  #parsePeerReviewOutput(raw: string): {
    verdict: 'approved' | 'changes_requested' | 'commented'
    summary: string
    findings: { severity: 'high' | 'medium' | 'low'; title: string; detail: string }[]
  } {
    const trimmed = (raw || '').replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '').trim()
    const normalizeVerdict = (vRaw: string): 'approved' | 'changes_requested' | 'commented' =>
      vRaw === 'approved' || vRaw === 'pass' ? 'approved'
        : vRaw === 'changes_requested' || vRaw === 'fail' ? 'changes_requested'
          : 'commented'
    const match = trimmed.match(/\{[\s\S]*\}/)
    if (match) {
      const cleaned = match[0].replace(/,\s*([}\]])/g, '$1')
      try {
        const parsed = JSON.parse(cleaned) as {
          verdict?: string
          summary?: string
          findings?: { severity?: string; title?: string; detail?: string }[]
        }
        const verdict = normalizeVerdict(String(parsed.verdict ?? '').toLowerCase())
        const findings = Array.isArray(parsed.findings)
          ? parsed.findings
            .filter(f => f && (f.title || f.detail))
            .slice(0, 8)
            .map(f => ({
              severity: (f.severity === 'high' || f.severity === 'low' ? f.severity : 'medium') as 'high' | 'medium' | 'low',
              title: String(f.title ?? '评审建议').slice(0, 140),
              detail: String(f.detail ?? '').slice(0, 600),
            }))
          : []
        const summary = String(parsed.summary ?? '').trim().slice(0, 600) || (findings.length ? `提出 ${findings.length} 项评审建议` : '评审完成')
        return { verdict, summary, findings }
      } catch { /* fall through to truncated-JSON rescue */ }
    }
    // Truncated / slightly malformed JSON rescue: extract verdict, summary, and any complete finding objects
    if (trimmed.includes('"verdict"') || trimmed.includes('"summary"') || trimmed.includes('"findings"')) {
      const vMatch = trimmed.match(/"verdict"\s*:\s*"([^"]+)"/)
      const sMatch = trimmed.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/)
      const rescuedFindings: { severity: 'high' | 'medium' | 'low'; title: string; detail: string }[] = []
      const objRe = /\{\s*"severity"\s*:\s*"(high|medium|low)"\s*,\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"detail"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g
      let m: RegExpExecArray | null
      while ((m = objRe.exec(trimmed)) && rescuedFindings.length < 8) {
        try {
          rescuedFindings.push({
            severity: m[1] as 'high' | 'medium' | 'low',
            title: JSON.parse(`"${m[2]}"`).slice(0, 140),
            detail: JSON.parse(`"${m[3]}"`).slice(0, 600),
          })
        } catch { /* ignore malformed escape */ }
      }
      const unescapeStr = (s: string) => { try { return String(JSON.parse(`"${s}"`)) } catch { return s } }
      const verdict = normalizeVerdict(String(vMatch?.[1] ?? '').toLowerCase())
      const summary = sMatch?.[1] ? unescapeStr(sMatch[1]).slice(0, 600) : (rescuedFindings.length ? `提出 ${rescuedFindings.length} 项评审建议` : '评审已完成')
      return { verdict, summary, findings: rescuedFindings }
    }
    return {
      verdict: 'commented',
      summary: trimmed.slice(0, 400) || '评审已完成',
      findings: [],
    }
  }

  async #runPeerReviewForProposal(pr: { projectId: string; issueId: string; proposalId: string; content: string; ordinal: number }) {
    const store = this.#store
    const reviewer = store.findPeerReviewerConnection(pr.projectId, ['qa', 'engineering'])
    const uiReviewer = store.findPeerReviewerConnection(pr.projectId, ['design'])
    if (!reviewer && !uiReviewer) return
    let hasBlockingFindings = false

    if (reviewer) {
      this.#setPresence(reviewer.employeeId, `正在审计方案 v${pr.ordinal}…`, pr.projectId)
      try {
        const qaPersona = store.renderEmployeePersonaPrompt(reviewer.employeeId)
        const prompt = [
          `你现在担任 Bench 的【跨角色方案同行评审官（${reviewer.memberName} · ${reviewer.roleId}）】。`,
          ...(qaPersona ? ['', qaPersona, ''] : []),
          `请对标 Kiro Analyze Requirements，按固定 5 维度对产品经理提交的待确认方案（提案 v${pr.ordinal}）做【跨维度一致性审计】，在负责人停点 1 拍板前找出断链与盲区：`,
          `1. 【主链路与页面闭环】scope、roles、journeys 是否覆盖完整端到端路径，是否存在角色能操作但无入口、或有页面无权限归属的断链；`,
          `2. 【状态机与权限一致性】stateMachines 中的合法/非法迁移是否与 roles 权限矩阵、退款/取消规则一一对应，无悬空状态；`,
          `3. 【EARS 验收条款可量化性】features 是否按模块清晰分层、采用「当……时，系统必须……」句式，且并发/超时/错误码均有可测试的量化判定标准；`,
          `4. 【异常、空态与外部 Stub 故障覆盖】edgeCases 与 defaultInclusions 是否覆盖登录哈希、越权审计日志、空态、写操作幂等键、外部 Stub 故障注入（成功/失败/超时/重放）；`,
          `5. 【工程宪法合规性】是否遵守零外部依赖/运行约束、以及「M1 [design] → M2 [qa_contract 锁只读测试] → M3..MN [build]」的严格阶段顺序。`,
          '',
          '待审提案 JSON：',
          pr.content.slice(0, 36000),
          '',
          '请仅返回严格 JSON（不要附加解释文字）：',
          '{"verdict":"approved"|"changes_requested","summary":"一句话给负责人的审计总结（指出是否达到开工标准）","findings":[{"severity":"high"|"medium"|"low","title":"风险或断链标题","detail":"具体断链点与可执行修改建议"}]}',
        ].join('\n')
        const res = await runNativeAgentLoop({
          connection: { ...reviewer.connection, thinking: false, toolProfile: 'readonly' },
          systemPrompt: '你是严谨的跨角色评审官，擅长在开工前发现 PRD 需求与架构盲区。直接输出严格 JSON，不要调用任何工具，也不要输出多余解释。',
          userPrompt: prompt,
          disableTools: true,
          maxSteps: 1,
        })
        const parsed = this.#parsePeerReviewOutput(res.answer)
        store.saveStageReview(pr.projectId, pr.issueId, {
          stageId: '01-prd',
          targetKind: 'proposal',
          targetId: pr.proposalId,
          reviewerRole: reviewer.roleId,
          reviewerName: reviewer.memberName,
          verdict: parsed.verdict,
          summary: parsed.summary,
          findings: parsed.findings,
        })
        const lines = [
          `🔍 **${reviewer.memberName}（${reviewer.roleId === 'qa' ? '测试' : '研发'}）已完成停点 1 前置方案评审**（结论：${parsed.verdict === 'approved' ? '建议通过' : parsed.verdict === 'changes_requested' ? '建议关注以下风险' : '已补充建议'}）`,
          parsed.summary,
          ...parsed.findings.slice(0, 5).map(f => `- [${f.severity === 'high' ? '高' : f.severity === 'low' ? '低' : '中'}] **${f.title}**：${f.detail}`),
        ]
        store.postProjectNote(pr.projectId, lines.join('\n'), reviewer.memberId)
        if (parsed.verdict === 'changes_requested' || parsed.findings.some(f => f.severity === 'high')) hasBlockingFindings = true
        this.#emit({ type: 'stage_review', projectId: pr.projectId, stageId: '01-prd', targetId: pr.proposalId })
      } catch {
        // Non-fatal: peer review never blocks owner from inspecting or approving Gate 1
      } finally {
        this.#clearPresence(reviewer.employeeId)
      }
    }

    if (uiReviewer) {
      this.#setPresence(uiReviewer.employeeId, `正在评审方案 v${pr.ordinal} 视觉与页面流…`, pr.projectId)
      try {
        const uiPersona = store.renderEmployeePersonaPrompt(uiReviewer.employeeId)
        const uiPrompt = [
          `你现在担任 Bench 的【UI 设计师 · 交互与视觉前置评审官（${uiReviewer.memberName}）】。`,
          ...(uiPersona ? ['', uiPersona, ''] : []),
          `请审阅产品经理提交的待确认方案（提案 v${pr.ordinal}），聚焦 4 个视觉与交互维度给出专业评审：`,
          `1. 【页面流程与导航闭环】wireframes 与 journeys 中的页面流转是否完整（首页/列表 → 详情/核心操作 → 确认/结果 → 个人中心/管理后台），是否存在孤岛页面或缺少明确返回/主 CTA 按钮；`,
          `2. 【视觉设计体系（Design System）】designSystem 的品牌主色、中性色层级、文字对比度、字体排版、圆角与阴影是否贴合真实行业头部标杆，是否明确规避了廉价 AI 霓虹渐变或无层次卡片堆砌；`,
          `3. 【异常与边界态界面承载】高并发冲突提示、倒计时过期锁单释放、空态、加载骨架屏、二次确认弹窗与无权限态是否在页面交互中有明确反馈；`,
          `4. 【响应式与多端信息密度】核心交易/操作区在桌面端（1280px）与窄屏端是否信息层次清晰、不拥挤、不遮挡主按钮。`,
          '',
          '待审提案 JSON：',
          pr.content.slice(0, 36000),
          '',
          '请仅返回严格 JSON（不要附加解释文字）：',
          '{"verdict":"approved"|"changes_requested","summary":"一句话给负责人的 UI/交互评审总结","findings":[{"severity":"high"|"medium"|"low","title":"视觉或交互改进点","detail":"具体页面、视觉 Token 或交互流程优化建议"}]}',
        ].join('\n')
        const res = await runNativeAgentLoop({
          connection: { ...uiReviewer.connection, thinking: false, toolProfile: 'readonly' },
          systemPrompt: '你是资深产品 UI/UX 设计师，专注页面流转、信息层级、行业视觉体系与异常态交互体验。直接输出严格 JSON，不要调用任何工具，也不要输出多余解释。',
          userPrompt: uiPrompt,
          disableTools: true,
          maxSteps: 1,
        })
        const parsed = this.#parsePeerReviewOutput(res.answer)
        store.saveStageReview(pr.projectId, pr.issueId, {
          stageId: '01-prd',
          targetKind: 'proposal',
          targetId: pr.proposalId,
          reviewerRole: 'design',
          reviewerName: uiReviewer.memberName,
          verdict: parsed.verdict,
          summary: parsed.summary,
          findings: parsed.findings,
        })
        const lines = [
          `🎨 **${uiReviewer.memberName}（UI 设计师）已完成停点 1 交互与视觉评审**（结论：${parsed.verdict === 'approved' ? '建议通过' : parsed.verdict === 'changes_requested' ? '建议优化体验' : '已补充设计建议'}）`,
          parsed.summary,
          ...parsed.findings.slice(0, 5).map(f => `- [${f.severity === 'high' ? '高' : f.severity === 'low' ? '低' : '中'}] **${f.title}**：${f.detail}`),
        ]
        store.postProjectNote(pr.projectId, lines.join('\n'), uiReviewer.memberId)
        if (parsed.verdict === 'changes_requested' || parsed.findings.some(f => f.severity === 'high')) hasBlockingFindings = true
        this.#emit({ type: 'stage_review', projectId: pr.projectId, stageId: '01-prd', targetId: pr.proposalId })
      } catch {
        // Non-fatal
      } finally {
        this.#clearPresence(uiReviewer.employeeId)
      }
    }

    // Bounded automatic team alignment: on Proposal v1 with blocking findings, let Product (@Maya) align with reviewers in group chat once!
    if (pr.ordinal === 1 && hasBlockingFindings) {
      try {
        store.enqueueReviewAlignment(pr.projectId, pr.proposalId, { autoRevise: false })
      } catch { /* non-fatal */ }
    }
  }

  async #runPeerReviewForStage(opts: {
    projectId: string
    issueId: string
    stageId: string
    targetKind: 'design' | 'qa_contract' | 'build'
    targetId: string
    title: string
    content: string
    preferredRoles: string[]
  }) {
    const store = this.#store
    const reviewer = store.findPeerReviewerConnection(opts.projectId, opts.preferredRoles)
    if (!reviewer) return null
    try {
      const features = store.listFeatures(opts.projectId, opts.issueId)
      const featureText = features.length
        ? features.map(f => `- ${f.id} ${f.title}：${f.acceptance}`).join('\n')
        : '（无功能清单）'
      const prompt = [
        `你现在担任 Bench 的【阶段同行评审官（${reviewer.memberName} · ${reviewer.roleId}）】。`,
        `请独立审阅【${opts.title}】阶段产物，对照已批准的功能验收清单挑出架构漏洞、接口歧义、状态机缺口、并发竞态或不可测风险。`,
        '',
        '已批准功能清单：',
        featureText.slice(0, 5000),
        '',
        '待审阶段产物：',
        opts.content.slice(0, 12000),
        '',
        '请仅返回严格 JSON（不要附加解释文字）：',
        '{"verdict":"approved"|"changes_requested","summary":"一句话给负责人的评审总结","findings":[{"severity":"high"|"medium"|"low","title":"风险或缺陷标题","detail":"具体影响与修改建议"}]}',
      ].join('\n')
      const res = await runNativeAgentLoop({
        connection: { ...reviewer.connection, thinking: false, toolProfile: 'readonly' },
        systemPrompt: '你是严谨的跨角色架构与质量评审官，专注在编码前提前发现设计盲区。直接输出严格 JSON，不要调用任何工具，也不要输出多余解释。',
        userPrompt: prompt,
        disableTools: true,
        maxSteps: 1,
      })
      const parsed = this.#parsePeerReviewOutput(res.answer)
      store.saveStageReview(opts.projectId, opts.issueId, {
        stageId: opts.stageId,
        targetKind: opts.targetKind,
        targetId: opts.targetId,
        reviewerRole: reviewer.roleId,
        reviewerName: reviewer.memberName,
        verdict: parsed.verdict,
        summary: parsed.summary,
        findings: parsed.findings,
      })
      this.#emit({ type: 'stage_review', projectId: opts.projectId, stageId: opts.stageId, targetId: opts.targetId })
      return { reviewerName: reviewer.memberName, reviewerRole: reviewer.roleId, ...parsed }
    } catch {
      return null
    }
  }

  async #generate(id:string,driver:Driver,model:string,prompt:string,directory:string,onPid?:(pid?:number)=>void) {
    let diagnostics=''
    try {
      mkdirSync(directory,{recursive:true,mode:0o700})
      const workspace = join(directory,'work')
      const home = join(directory,'home')
      mkdirSync(workspace,{mode:0o700})
      mkdirSync(home,{mode:0o700})
      const args = driver.kind === 'dsh' ? ['--profile','acp'] :
        ['run','--pure','--format','json','--model',model,'--',prompt]
      const env = environment(driver.credential_env,home,driver.executable)
      const runtime = startProcess(sandbox,[...sandboxArguments(driver,workspace,home),...args],workspace,env,4*60*1000,
        (chunk,channel) => { if (channel==='error') diagnostics = (diagnostics+chunk).slice(-3000) })
      onPid?.(runtime.child.pid)
      this.#running.set(id,runtime)
      const reader = driver.kind === 'dsh' ? null : createInterface({input:runtime.child.stdout})
      let answer = ''
      let providerError = false
      reader?.on('line',line => {
        try {
          const event = JSON.parse(line)
          if (event.type === 'error') providerError = true
          if (event.type === 'text' && typeof event.part?.text === 'string') {
            answer = (answer+event.part.text).slice(0,maxOutput)
          }
        } catch { /* Non-event launcher messages do not become analysis output. */ }
      })
      let protocolFailure: unknown
      if (driver.kind === 'dsh') {
        try { answer = await runDsh(runtime,model,prompt,workspace) }
        catch (error) { protocolFailure=error; runtime.stop() }
      } else {
        runtime.child.stdin.end()
      }
      const result = await runtime.done
      if (runtime.child.pid && processExists(runtime.child.pid)) {
        throw new ProcessExitUnknown('分析进程组退出尚未核实')
      }
      if (protocolFailure) throw protocolFailure
      if (result.code !== 0) throw new Error('执行器退出码 '+String(result.code)+' '+diagnostics.trim())
      if (providerError) throw new Error('执行器报告模型请求失败，请核对连接和权限')
      if (!answer.trim()) throw new Error('执行器已退出，但未收到可解析的助手文本事件')
      const secret = env[driver.credential_env]
      if (secret) answer = answer.replaceAll(secret,'[已隐藏]')
      return answer
    } finally { this.#running.delete(id) }
  }

  async #analyze(run:AnalysisRun,turn:{attempt:number;prompt:string}) {
    const store=this.#store
    const empId = store.employeeIdForMember(run.project_id, run.member_id)
    const kindDesc: Record<string, string> = { plan: '正在联网调研并编制方案…', ui_design: '正在设计界面与流程规范…', review: '正在审查方案漏项…', independent: '正在设计独立测试场景…' }
    this.#setPresence(empId, kindDesc[run.kind] ?? `正在执行 ${run.kind} 分析…`, run.project_id)
    try {
      const snapshot=parse<AnalysisSnapshot>(run.snapshot)
      store.assertSourceScopes(run.project_id,snapshot.sources)
      let answer: string
      if (snapshot.nativeConnection) {
        // Blind independent QA must NEVER receive repo filesystem access
        const repos = run.kind === 'independent' ? [] : store.listRepositories(run.project_id)
        const primaryRepo = repos[0]?.directory && existsSync(repos[0].directory) ? repos[0].directory : undefined
        const bf = primaryRepo ? detectRepoBrownfield(primaryRepo) : null
        const empPolicy = store.getEmployeePolicy(empId)
        const allowNet = run.kind !== 'independent' && empPolicy.webAccess
        const mcpConfigs = run.kind !== 'independent' ? store.resolveMCPServersForEmployee(empId) : []
        const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
        if (mcpPool) {
          await mcpPool.connectAll(mcpConfigs, primaryRepo ?? this.#directory)
        }
        try {
          const mcpHint = mcpPool && mcpPool.listExposedTools().length
            ? `已挂载外部 MCP 工具（${mcpPool.listExposedTools().map(t => t.exposedName).slice(0, 12).join('、')}），可直接用于竞品调研与文档检索。`
            : ''
          const netHint = allowNet
            ? '需要做竞品调研或查核最新资料时，可先调用 web_search 进行联网关键词检索，再按需用 web_fetch 读取高价值网页并在 researchSources 中记录真实出处 URL。'
            : ''
          const isUiDesign = run.kind === 'ui_design'
          const hasDesignMcp = isUiDesign && Boolean(mcpPool && mcpPool.listExposedTools().length > 0)
          const res = await runNativeAgentLoop({
            connection: { ...snapshot.nativeConnection, ...(isUiDesign ? { thinking: false } : {}), toolProfile: 'readonly' },
            systemPrompt: isUiDesign
              ? ['你是 Bench 的首席 UI/UX 交互设计师，遵循 Geist / Linear 产品工艺标准（克制明度分层、Shadow-as-Border、一屏一主按钮、线性 SVG 图标、零套娃卡片）。', hasDesignMcp ? `可按需调用已挂载的设计知识库/标杆检索工具（${mcpHint}）核对行业界面范式，随后` : '本轮不提供工具调用，严禁输出「先检索…」等过程独白，请', '直接依据任务包里的 PRD 与规范，输出完整、详尽、可直接指导前端开发的中文 Markdown《交互细节与微交互规格书》（至少 2,500 字，覆盖各核心视图的唯一导航骨架、组件 5 态完备性、L1/L2 确认弹窗、快捷键及跨端状态流转规范）。'].join('')
              : ['你是 Bench 的岗位分析成员。严格按照输入任务包中的 protocol、instructions 和 delivery 要求产出结果。', netHint, mcpHint].filter(Boolean).join('\n'),
            userPrompt: turn.prompt,
            workspace: isUiDesign ? undefined : primaryRepo,
            mcpPool: (isUiDesign && !hasDesignMcp) ? undefined : mcpPool,
            allowWebFetch: isUiDesign ? false : allowNet,
            disableTools: isUiDesign && !hasDesignMcp,
            maxSteps: isUiDesign ? (hasDesignMcp ? 4 : 1) : (bf?.isBrownfield ? 16 : (primaryRepo ? 10 : 4)),
            onDelta: delta => {
              this.#emit({ type: 'analysis_delta', projectId: run.project_id, analysisId: run.id, kind: delta.kind, chunk: delta.chunk, step: delta.step })
            },
          })
          store.recordAnalysisUsage(run.id, res.tokens, res.steps)
          answer = res.answer
        } finally {
          await mcpPool?.closeAll()
        }
      } else {
        const directory=join(this.#directory,'analyses',run.id,'attempt-'+turn.attempt)
        answer=await this.#generate(run.id,snapshot.executor,snapshot.model,turn.prompt,directory,pid=>store.analysisPid(run.id,pid))
      }
      store.settleAnalysis(run.id,turn.attempt,{state:'done',output:answer,detail:'可查看或采纳'})
      if (run.kind === 'ui_design' && snapshot.nativeConnection && answer.trim()) {
        // Beat 2: automatically build the clickable 3-portal interactive HTML prototype (Frontend + Workbench + Ops Admin Console)
        try {
          const bd = store.board(run.project_id)
          const projName = bd.project?.name || '产品原型'
          const prdArt = bd.artifacts.find(a => a.stage_id === '01-prd')
          const domainContext = `${projName} ${String(prdArt?.content ?? '').slice(0, 800)}`
          const preset = resolveDesignPreset(undefined, domainContext)
          const archetype = inferDomainNavigationArchetype(domainContext, preset.id)
          const personaBlock = store.renderEmployeePersonaPrompt(empId)
          this.#setPresence(empId, `交互细节规格已落盘，正在按 ${preset.name} 精工原语构建可试玩 HTML 原型…`, run.project_id)
          const v1Caps = store.listCapabilities(run.project_id).filter(c => c.tier === 'v1_must')
          const capsBlock = v1Caps.length
            ? `\n【负责人已勾选的 V1 必做能力与事务弹窗清单（必须全部体现，L1/L2 弹窗遵循 P13 确认弹窗协议）】\n` +
              v1Caps.map(c => `- [${c.code}|${c.portal}|${c.dimension}|${c.risk_level}/${c.ui_mode}] ${c.title}：${c.description}`).join('\n')
            : ''
          const protoPrompt = [
            `你是 Bench 工作室的首席 UI/UX 设计师 Sora，请基于以下 PRD 与刚完成的《交互细节规格书》，直接输出一份【单文件自包含、Geist / Linear 精工级响应式交互原型 HTML】（零外部 CDN、零图片外链、零 alert/confirm）。`,
            personaBlock ? `\n${personaBlock}\n` : '',
            formatDesignPresetPrompt(preset),
            formatUiKitPromptGuide(preset, projName, false),
            prdArt?.content ? `\n【关联 PRD 关键节选】\n${String(prdArt.content).slice(0, 3500)}` : '',
            capsBlock,
            `\n【刚落盘的交互细节规格书】\n${answer.slice(0, 5200)}`,
            '\n【反敷衍与精工审美硬约束 · Anti-Toast-Stub & Anti-Slop 铁律】',
            '⚠️ 严禁写“点一下只弹 Toast 却不改界面数据”的假按钮！所有交互必须围绕同一个共享内存 `STATE` 对象实时驱动 DOM 重渲染，并实现跨视图真实数据联动：',
            `1. 全屏铺满视口（\`body{margin:0;height:100dvh;overflow:hidden}\`），采用推荐骨架「${archetype.label}」（${archetype.navPattern}）；所有颜色使用 \`:root\` 语义变量，按钮统一采用 Geist/Linear 五级权重（唯一实心主按钮带 \`inset 0 1px 0\` 微高光，次按钮用 \`0 0 0 1px\` 微阴影边），图标统一用内联 15px 线性 SVG（严禁满屏杂乱 Emoji、严禁 >2 层卡片套卡片、严禁左彩条 \`border-left:3px\`、严禁悬浮圆角黑岛侧栏）；`,
            '2. 顶部 54px 导航条含核心门户/视图分段切换器（带实时角标计数）+ 非破坏式状态预览胶囊（`正常态 / 异常或边界态 / 空态`，切空态再切回绝不能破坏或丢失已有业务状态！）；',
            '3. **PRD 与交互规格书中的全部核心业务流、微交互与 P13 二次确认弹窗（采用原生 `<dialog>`）必须 100% 真实可操作且跨视图数据实时联动**；所有富文本与 AI 消息回复必须渲染加粗/代码/列表（严禁裸露 `**星号**`），所有数字指标与金额强制 `tabular-nums` 等宽对齐；',
            '4. 兼容桌面 1280px 与手机 390px（720px 分屏下无横向溢出、主会话/作业区不被侧栏挤压），保持结构清晰（约 700~1150 行），确保 `</script></body></html>` 完整闭合且内联 JS 100% 零语法错误；',
            '5. 直接输出完整 HTML 代码，不要多余解说。',
          ].filter(Boolean).join('\n')
          let pRes = await runNativeAgentLoop({
            connection: { ...snapshot.nativeConnection, thinking: false, toolProfile: 'readonly' },
            systemPrompt: '你是顶级 UI/UX 设计师与资深前端架构师，擅长用单文件零外链 HTML/CSS/JS 做出真实状态驱动、三端跨端联动的生产级交互原型。严禁写只弹 Toast 的假交互，直接输出完整闭合的 <!doctype html> 文档。',
            userPrompt: protoPrompt,
            disableTools: true,
            maxSteps: 1,
          })
          let html = extractHtmlDocument(pRes.answer)
          let check = validatePrototypeHtml(html)
          if (!check.ok) {
            this.#setPresence(empId, `检测到原型语法/闭合问题（${check.reason}），正在紧凑重绘…`, run.project_id)
            pRes = await runNativeAgentLoop({
              connection: { ...snapshot.nativeConnection, thinking: false, toolProfile: 'readonly' },
              systemPrompt: '你是资深前端原型师。请重新输出一版紧凑（≤340行、≤16KB）、CSS 单行压缩、所有三端切换与语音/点赞点踩交互均可点击且 </script></body></html> 完整闭合的 <!doctype html> 文档。',
              userPrompt: `${protoPrompt}\n\n【修复要求】上一版失败原因：${check.reason}。请精简 CSS 与模拟数据，确保完整闭合 </html> 且内联 JS 100% 无语法错误！`,
              disableTools: true,
              maxSteps: 1,
            })
            html = extractHtmlDocument(pRes.answer)
            check = validatePrototypeHtml(html)
          }
          if (html && check.ok) {
            const title = `${projName} · 三端一体交互原型（客户 / 坐席 / 运营后台）`
            const saved = store.saveUIPrototype({
              projectId: run.project_id,
              employeeId: empId,
              themeId: preset.id,
              title,
              summary: '覆盖客户会话窗（含语音输入与点赞/点踩闭环）、坐席三栏 Copilot 工作台、运营管理后台（知识库/评测门禁/指标策略）',
              html,
            })
            if (snapshot.issueId) {
              store.saveStageArtifact(run.project_id, snapshot.issueId, {
                stageId: '01-prototype',
                title: `UI 交互原型 · ${title}`,
                path: 'docs/01-prototype.html',
                kind: 'prototype',
                content: `<!-- prototype-id: ${saved.id} -->\n主题预设：${preset.name} (${preset.id})\n\n覆盖三端：客户会话窗（语音输入 / 👍👎 原因标签与转人工闭环）· 坐席三栏工作台 · 运营管理后台（知识库 / 评测门禁 / 运营指标与策略）。\n`,
                checkStatus: 'passed',
                checkDetail: `已由 Sora 生成三端一体可点击原型（${Math.round(html.length / 1024 * 10) / 10} KB · ${preset.id}）`,
              })
            }
            store.postProjectNote(
              run.project_id,
              `__AGENT__:handoff:Sora 已完成交互细节规格书与三端一体可点击原型\n已落盘 **《交互细节与微交互规格书》**（\`docs/01-interaction-spec.md\`，覆盖语音输入、点赞/点踩回流坏例闭环、坐席快捷键与运营后台）及 **三端可试玩 HTML 原型**（\`docs/01-prototype.html\`，${Math.round(html.length / 1024 * 10) / 10} KB）。可在 **Stage 2 产品定盘** 直接查阅或点开试玩！`,
              run.member_id,
            )
            this.#emit({ type: 'prototype_created', projectId: run.project_id, employeeId: empId, prototypeId: saved.id })
          }
        } catch { /* keep 01-interaction-spec even if beat 2 fails */ }
      }
      this.#emit({ type: 'analysis_status', projectId: run.project_id, analysisId: run.id, state: 'done' })
    } catch(error) {
      const state = error instanceof ProcessExitUnknown?'unknown':'failed'
      store.settleAnalysis(run.id,turn.attempt,{state,
        output:'',detail:error instanceof Error?error.message:String(error)})
      this.#emit({ type: 'analysis_status', projectId: run.project_id, analysisId: run.id, state })
    } finally {
      this.#clearPresence(empId)
    }
  }

  async #runProactiveJob(job: NonNullable<ReturnType<TeamStore['claimDueProactiveJob']>>) {
    const empPolicy = this.#store.getEmployeePolicy(job.employeeId)
    const allowWeb = (job.kind === 'competitor_watch' || job.kind === 'custom_watch') && empPolicy.webAccess
    this.#setPresence(job.employeeId, `正在主动巡检：${job.title}`, job.projectId)
    try {
      const promptLines = [
        `你是 Bench 工作室的专属 Person Agent 数字员工 ${job.employeeName}（${job.roleTitle}）。`,
        job.personaBlock ? `\n${job.personaBlock}\n` : '',
        `你正在自主执行一项定时巡检任务：【${job.title}】（类型：${job.kind}）。`,
        `任务要求：${job.prompt}`,
        '',
        '当前工作室真实运行快照（请严格基于以下真实数据汇报，禁止编造不存在的项目或数字）：',
        JSON.stringify(job.snapshot, null, 2).slice(0, 12000),
        '',
        allowWeb
          ? '请先调用 web_search 查核 1–2 个高价值真实竞品动态或行业情报，再输出一份简洁、有洞察、附真实来源链接的 Markdown 主动巡检简报（300–700 字，可用表格或要点列表）。'
          : '请直接输出一份简洁、可执行、带优先级的 Markdown 主动简报（250–600 字，用表格或要点指出哪些项目卡在停点、有哪些高危评审建议待处理、以及你建议负责人下一步优先拍板哪一项）。',
      ].filter(Boolean).join('\n')
      const res = await runNativeAgentLoop({
        connection: { ...job.connection, thinking: false, toolProfile: 'readonly' },
        systemPrompt: `你是 ${job.employeeName}（${job.roleTitle}），正在主动向负责人发送巡检简报。请直奔结论、有观点、格式清爽（支持 Markdown 表格与色值），不要寒暄客套。`,
        userPrompt: promptLines,
        allowWebFetch: allowWeb,
        disableTools: !allowWeb,
        maxSteps: allowWeb ? 4 : 1,
        onDelta: delta => {
          if (delta.kind === 'tool_call') {
            this.#setPresence(job.employeeId, `巡检中 · ${String(delta.chunk ?? '').slice(0, 48)}`, job.projectId)
          }
        },
      })
      const parsed = parseChatActions(res.answer)
      const summary = parsed.text.replace(/[#*`>|]/g, '').trim().slice(0, 180) || '主动巡检已完成'
      const postToLobby = job.kind === 'studio_briefing'
      this.#store.finishProactiveJob(job.id, {
        ok: true,
        summary,
        messageBody: parsed.text,
        actions: parsed.actions,
        postToLobby,
        employeeId: job.employeeId,
        employeeName: job.employeeName,
        model: job.connection.model,
        title: job.title,
        kind: job.kind,
        intervalMinutes: job.intervalMinutes,
      })
      this.#emit({ type: 'proactive_done', projectId: job.projectId, employeeId: job.employeeId, jobId: job.id, ok: true })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishProactiveJob(job.id, {
        ok: false,
        summary: `巡检失败：${detail.slice(0, 200)}`,
        employeeId: job.employeeId,
        employeeName: job.employeeName,
        model: job.connection.model,
        title: job.title,
        kind: job.kind,
        intervalMinutes: job.intervalMinutes,
      })
      this.#emit({ type: 'proactive_done', projectId: job.projectId, employeeId: job.employeeId, jobId: job.id, ok: false })
    } finally {
      this.#clearPresence(job.employeeId)
    }
  }

  async #runTeamHandoff(ho: NonNullable<ReturnType<TeamStore['claimTeamHandoff']>>) {
    const label = ho.kind === 'review_align'
      ? `正在回应评审并对齐方案 v${ho.proposalOrdinal}…`
      : `正在接力回应${ho.fromMemberName ? ' @' + ho.fromMemberName : '同事'}…`
    this.#setPresence(ho.employeeId, label, ho.projectId)
    try {
      if (ho.kind === 'review_align') {
        const revText = ho.reviews.map(r => {
          const items = r.findings.slice(0, 6).map(f => `  - [${f.severity ?? 'medium'}] ${f.title}：${f.detail}`).join('\n')
          return `【${r.reviewerName}（${r.reviewerRole}）· 结论：${r.verdict}】\n总结：${r.summary}\n${items}`
        }).join('\n\n')
        const reviewerNames = [...new Set(ho.reviews.map(r => r.reviewerName))]
        const prompt = [
          `你是 Bench 工作室的 ${ho.toMemberName}（${ho.roleTitle}），正在项目群聊里与评审同事直接对齐方案 v${ho.proposalOrdinal}。`,
          ho.personaBlock ? `\n${ho.personaBlock}\n` : '',
          `请直接用 @${reviewerNames.join(' 和 @')} 点名回应他们的评审意见，输出一份紧凑、有担当、像真人产品负责人一样的群聊对齐发言（280–550 字，支持 Markdown 表格或要点）：`,
          `1. 【逐项定调】：明确哪些高优项你直接采纳进 v${ho.proposalOrdinal + 1}（说清怎么改，如单事务建单/确认弹层/角色归属）；`,
          `2. 【范围取舍】：若有适合延后或简化的低优/重交互项，坦诚说明 V1 边界取舍理由；`,
          `3. 【请老板拍板】：把真正需要负责人决定的业务分歧收敛成 1–2 个清晰选择题，减少老板心智负担。`,
          '',
          '跨角色评审全文：',
          revText.slice(0, 12000),
          '',
          '当前待审方案节选：',
          ho.proposalExcerpt.slice(0, 6000),
        ].filter(Boolean).join('\n')
        const res = await runNativeAgentLoop({
          connection: { ...ho.connection, thinking: false, toolProfile: 'readonly' },
          systemPrompt: `你是 ${ho.toMemberName}（${ho.roleTitle}），正在项目群里与同事面对面对齐评审结论。直奔主题、语气自然专业，用 @同事名 直接对话，不要官腔。`,
          userPrompt: prompt,
          disableTools: true,
          maxSteps: 1,
        })
        const answer = res.answer.trim()
        const posted = this.#store.postProjectNote(ho.projectId, `__AGENT__:align:团队评审对齐 (v${ho.proposalOrdinal})\n${answer}`, ho.toMemberId)
        this.#store.finishTeamHandoff(ho.id, { ok: true, resultMessageId: posted?.messageId ?? null, detail: '已完成团队评审对齐' })
        this.#emit({ type: 'handoff_done', projectId: ho.projectId, handoffId: ho.id, kind: ho.kind })

        // Beat 2: Ask the lead blocking reviewer (most high findings) for a concise 2-line sign-off in-thread (bounded depth = 2)
        if (ho.depth < 2 && ho.reviews.length) {
          const leadReviewer = ho.reviews
            .slice()
            .sort((a, b) => b.findings.filter(f => f.severity === 'high').length - a.findings.filter(f => f.severity === 'high').length)[0]
          if (leadReviewer && leadReviewer.reviewerName !== ho.toMemberName) {
            this.#store.enqueueChatHandoff(ho.projectId, {
              fromMemberId: ho.toMemberId,
              toNameOrId: leadReviewer.reviewerName,
              parentMessageId: posted?.messageId ?? null,
              depth: 2,
              message: `产品负责人 @${ho.toMemberName} 刚刚在群里回应了你的评审意见并给出对齐方案：\n\n${answer.slice(0, 2200)}\n\n请你作为评审同事用 2–4 句话简洁回应 @${ho.toMemberName}：确认是否认可该修改方案、指出下一版 v${ho.proposalOrdinal + 1} 你最重点复核的 1–2 个点。不要长篇大论。`,
            })
          }
        }
        if (ho.autoRevise && ho.proposalId) {
          try {
            this.#store.triggerAutoRevisionFromAlignment(ho.projectId, ho.proposalId, answer)
          } catch { /* non-fatal if proposal already decided */ }
        }
        return
      }

      // General bounded colleague handoff in project group chat
      const prompt = [
        `你是 Bench 工作室的 ${ho.toMemberName}（${ho.roleTitle}）。${ho.instructions}`,
        ho.personaBlock ? `\n${ho.personaBlock}\n` : '',
        `同事${ho.fromMemberName ? ` @${ho.fromMemberName}` : ''} 在项目群里把以下事项转交给你接力回应：`,
        ho.prompt,
        '',
        '当前项目实时上下文：',
        JSON.stringify(ho.projectState, null, 2).slice(0, 5000),
        '',
        '请直接用中文简明专业地回复（120–360 字），开头可自然 @同事 或向负责人同步你的明确结论。不要再发起新的 handoff。',
      ].filter(Boolean).join('\n')
      const res = await runNativeAgentLoop({
        connection: { ...ho.connection, thinking: false, toolProfile: 'readonly' },
        systemPrompt: `你是 ${ho.toMemberName}（${ho.roleTitle}），正在项目群里接力回应同事。简洁、有观点、可执行，不要客套。`,
        userPrompt: prompt,
        allowWebFetch: ho.depth === 1,
        disableTools: ho.depth >= 2,
        maxSteps: ho.depth === 1 ? 3 : 1,
      })
      const badgeTitle = ho.fromMemberName ? `接力回应 @${ho.fromMemberName}` : '同事接力回应'
      const posted = this.#store.postProjectNote(ho.projectId, `__AGENT__:handoff:${badgeTitle}\n${res.answer.trim()}`, ho.toMemberId)
      this.#store.finishTeamHandoff(ho.id, { ok: true, resultMessageId: posted?.messageId ?? null, detail: '已完成接力回应' })
      this.#emit({ type: 'handoff_done', projectId: ho.projectId, handoffId: ho.id, kind: ho.kind })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishTeamHandoff(ho.id, { ok: false, detail })
      this.#emit({ type: 'handoff_done', projectId: ho.projectId, handoffId: ho.id, kind: ho.kind, ok: false })
    } finally {
      this.#clearPresence(ho.employeeId)
    }
  }

  async #runProductResearchSession(rs: NonNullable<ReturnType<TeamStore['claimProductResearchSession']>>) {
    this.#setPresence(rs.prodEmployeeId, `正在执行 Stage 0 行业与竞品调研…`, rs.projectId)
    const mcpConfigs = this.#store.listMCPServers().filter(s => s.enabled)
    const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
    if (mcpPool) {
      try { await mcpPool.connectAll(mcpConfigs, this.#directory) } catch { /* non-fatal */ }
    }
    try {
      const prompt = [
        `你是 Bench 工作室的首席产品架构师 ${rs.prodMemberName}。`,
        rs.prodPersonaBlock ? `\n${rs.prodPersonaBlock}\n` : '',
        '在正式写 PRD 之前，请先为本项目完成【Stage 0 行业与竞品调研简报】，帮助负责人把业务背景、竞品格局、行业潜规则与待补充的私有资料梳理清楚。',
        '',
        '【项目原始目标】',
        rs.issueGoal,
        rs.focus ? `\n【负责人指定的调研侧重点】\n${rs.focus}` : '',
        rs.existingSourcesBlock ? `\n【项目已有背景资料】\n${rs.existingSourcesBlock}` : '',
        '',
        '【调研执行要求】',
        '1. 如挂载了 Bench Vault MCP 或可用 web_search，可先检索 1–2 次同类标杆产品/行业基准模式，获取真实商业定价、指标基准与常见踩坑。',
        '2. 产出严格 JSON 对象（用 ```json 包裹），包含：',
        '   - `summary`：2–3 句调研核心洞察（商业格局、差异化切入点、最大踩坑点）；',
        '   - `competitors`：3–4 个真实行业标杆竞品数组，每项含 `{name, positioning, pricingModel, strengths, weaknesses, opportunity}`；',
        '   - `gaps`：3–5 条「还需负责人补充的私有业务资料/事实」清单（例如：目标客群客单价、存量 CRM/ERP 接口清单、真实客诉/业务样本、合规与预算上限）；',
        '   - `reportMarkdown`：结构清晰的中文 Markdown 调研简报（含「1. 行业现状与商业模式」「2. 标杆竞品拆解对比」「3. 行业隐性潜规则与高发踩坑」「4. 本项目切入策略建议」「5. 建议负责人补充的资料清单」）。',
        '',
        '输出格式示例：',
        JSON.stringify({
          summary: '2-3 句核心洞察',
          competitors: [
            {
              name: '标杆产品 A',
              positioning: '目标客群与核心定位',
              pricingModel: '定价模式与客单价参考',
              strengths: '核心壁垒与做得好的点',
              weaknesses: '明显短板或本土化痛点',
              opportunity: '我方 V1 可切入的差异化机会',
            },
          ],
          gaps: ['待补资料 1：目标客户规模与预算上限', '待补资料 2：需对接的存量系统接口文档'],
          capabilities: [
            {
              portal: 'frontend | workbench | admin',
              dimension: 'core | input | action_modal | feedback_lifecycle | edge_governance',
              title: '具体能力名称（如：对话内确认支付弹窗 / 语音输入转写 / AI回答点赞点踩回流 / 知识库版本回滚）',
              description: '一句话说明业务价值、触发时机与边界约束',
              riskLevel: 'L0 | L1 | L2',
              uiMode: 'inline | drawer | modal | page',
              tier: 'v1_must | v1_nice | v2',
              source: '竞品对标或行业标配',
            },
          ],
          reportMarkdown: '# 行业与竞品调研简报\n\n## 1. 行业现状与商业模式\n...',
        }, null, 2),
        '注意：capabilities 字段必须按「3 端（frontend/workbench/admin）× 5 维（core/input/action_modal/feedback_lifecycle/edge_governance）」穷举 24~36 项真实功能原子，严禁只写 Happy Path，必须包含输入多模态、事务功能弹窗（如确认支付/退款/选对象/核身）、反馈生命周期（点赞点踩/CSAT/超时结束）与运营治理后台！',
      ].filter(Boolean).join('\n')

      const res = await runNativeAgentLoop({
        connection: rs.connection,
        systemPrompt: `你是资深产品策略师与架构师 ${rs.prodMemberName}，擅长快速产出有商业数据与真实案例支撑的行业竞品调研简报。最多调用 2 次检索工具，最后一步只输出一个合法 JSON 对象（用 \`\`\`json 包裹），不要多余废话。`,
        userPrompt: prompt,
        mcpPool,
        allowWebFetch: false,
        maxSteps: mcpPool && mcpPool.listExposedTools().length ? 5 : 2,
      })

      const cleaned = res.answer.replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '').trim()
      const fenced = cleaned.match(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/i)
      const jsonCandidates: string[] = []
      if (fenced?.[1]) jsonCandidates.push(fenced[1].trim())
      const cIdx = cleaned.indexOf('"competitors"')
      if (cIdx > 0) {
        const sb = cleaned.lastIndexOf('{', cIdx)
        const eb = cleaned.lastIndexOf('}')
        if (sb >= 0 && eb > sb) jsonCandidates.push(cleaned.slice(sb, eb + 1))
      }
      const fb = cleaned.indexOf('{')
      const lb = cleaned.lastIndexOf('}')
      if (fb >= 0 && lb > fb) jsonCandidates.push(cleaned.slice(fb, lb + 1))

      type RawComp = Record<string, unknown>
      let parsed: { summary?: string; competitors?: RawComp[]; gaps?: unknown[]; reportMarkdown?: string } | null = null
      for (const cand of jsonCandidates) {
        try {
          const obj = JSON.parse(cand.replace(/,\s*([}\]])/g, '$1')) as { summary?: string; competitors?: RawComp[]; gaps?: unknown[]; reportMarkdown?: string }
          if (obj && (obj.summary || obj.reportMarkdown || Array.isArray(obj.competitors))) {
            parsed = obj
            break
          }
        } catch { /* try next */ }
      }
      if (!parsed) throw new Error('未能从模型输出中提取合法的调研 JSON')

      const competitors = Array.isArray(parsed.competitors)
        ? parsed.competitors.slice(0, 6).map(c => ({
            name: String(c?.name ?? '行业标杆').trim().slice(0, 80),
            positioning: String(c?.positioning ?? '').trim().slice(0, 200),
            pricingModel: String(c?.pricingModel ?? '').trim().slice(0, 160),
            strengths: String(c?.strengths ?? '').trim().slice(0, 260),
            weaknesses: String(c?.weaknesses ?? '').trim().slice(0, 260),
            opportunity: String(c?.opportunity ?? '').trim().slice(0, 260),
          })).filter(c => c.name)
        : []
      const gaps = Array.isArray(parsed.gaps)
        ? parsed.gaps.map(g => String(g ?? '').trim().slice(0, 240)).filter(Boolean).slice(0, 8)
        : []
      const summary = String(parsed.summary || '已完成行业与竞品调研，报告已自动收录进项目资料库。').trim().slice(0, 800)
      let reportMarkdown = String(parsed.reportMarkdown || '').trim()
      if (!reportMarkdown || reportMarkdown.length < 120) {
        const compTable = competitors.length
          ? ['| 竞品 | 定位 | 定价参考 | 优势 | 短板 | 我方切入机会 |', '|---|---|---|---|---|---|',
              ...competitors.map(c => `| ${c.name} | ${c.positioning} | ${c.pricingModel} | ${c.strengths} | ${c.weaknesses} | ${c.opportunity} |`)].join('\n')
          : '_暂无结构化竞品表_'
        reportMarkdown = [
          '# Stage 0 · 行业与竞品调研简报',
          '',
          `> ${summary}`,
          '',
          '## 1. 标杆竞品拆解对比',
          compTable,
          '',
          '## 2. 建议负责人补充的私有业务资料',
          ...(gaps.length ? gaps.map((g, i) => `${i + 1}. ${g}`) : ['- 建议补充目标客群定价、存量系统接口与真实业务样本。']),
        ].join('\n')
      }

      const parsedCaps = Array.isArray((parsed as { capabilities?: unknown[] }).capabilities)
        ? ((parsed as { capabilities?: Record<string, unknown>[] }).capabilities ?? []).map(c => ({
            portal: String(c?.portal ?? 'frontend'),
            dimension: String(c?.dimension ?? 'core'),
            title: String(c?.title ?? '').trim(),
            description: String(c?.description ?? '').trim(),
            riskLevel: String(c?.riskLevel ?? c?.risk_level ?? 'L0'),
            uiMode: String(c?.uiMode ?? c?.ui_mode ?? 'inline'),
            tier: String(c?.tier ?? 'v1_must'),
            source: String(c?.source ?? 'Stage 0 行业调研'),
          })).filter(c => c.title)
        : []

      this.#store.finishProductResearchSession(rs.id, {
        ok: true,
        summary,
        reportMarkdown,
        competitors,
        gaps,
        capabilities: parsedCaps,
      })
      const msgLines = [
        `__AGENT__:research:Stage 0 行业与竞品调研已完成（对标 ${competitors.length} 个标杆 · 已自动收录进项目资料库）`,
        summary,
        '',
        ...competitors.map(c => `- **${c.name}**（${c.pricingModel || c.positioning}）→ 机会：${c.opportunity || c.weaknesses}`),
        ...(gaps.length ? ['', '**建议您补充的私有资料：**', ...gaps.slice(0, 4).map(g => `- ${g}`)] : []),
        '',
        '后续 **Gate 0 澄清** 与 **Maya PRD 编制** 会自动消化这份调研报告。',
      ]
      this.#store.postProjectNote(rs.projectId, msgLines.join('\n'), rs.prodMemberId)
      this.#emit({ type: 'research_done', projectId: rs.projectId, sessionId: rs.id, ok: true })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishProductResearchSession(rs.id, {
        ok: false,
        summary: `行业与竞品调研生成失败：${detail.slice(0, 400)}`,
        reportMarkdown: '',
        competitors: [],
        gaps: [],
      })
      this.#emit({ type: 'research_done', projectId: rs.projectId, sessionId: rs.id, ok: false })
    } finally {
      if (mcpPool) await mcpPool.closeAll().catch(() => {})
      this.#clearPresence(rs.prodEmployeeId)
    }
  }

  async #runCapabilityDiscovery(cd: NonNullable<ReturnType<TeamStore['claimCapabilityDiscoveryRun']>>) {
    const isDeepDive = Boolean(cd.focus)
    this.#setPresence(cd.prodEmployeeId, isDeepDive ? `正在对抗式深挖「${cd.focus.slice(0, 24)}」遗漏功能…` : `正在按 3 端 × 5 维穷举领域功能全景清单…`, cd.projectId)
    const mcpConfigs = this.#store.listMCPServers().filter(s => s.enabled)
    const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
    if (mcpPool) {
      try { await mcpPool.connectAll(mcpConfigs, this.#directory) } catch { /* non-fatal */ }
    }
    try {
      const prompt = [
        `你正在执行【Bench Vault P12 · 五维全景功能发现与查漏协议】与【P13 · 对话式事务动作与高危确认弹窗协议】。`,
        `【项目需求目标】\n${cd.issueGoal}`,
        cd.sourcesBlock ? `\n【已有项目与竞品调研资料】\n${cd.sourcesBlock}` : '',
        cd.existingTitles.length ? `\n【当前清单已有能力（严禁重复，只补充缺失的细项！）】\n${cd.existingTitles.join('\n')}` : '',
        isDeepDive
          ? `\n【本轮对抗式专项深挖聚焦】\n请针对「${cd.focus}」专门穷举 8~14 个一线真实产品中极易被遗漏的具体功能、功能弹窗、边界异常与治理项！`
          : `\n【本轮全景发现任务】\n请按「3 端（frontend 端用户前台 / workbench 业务协同工作台 / admin 运营治理后台）× 5 大防漏维度」一次性穷举 **28~36 个**具体、可落地的原子功能（严禁只写 Happy Path！）：\n- core（核心主链路）：问答/检索/业务核心流程/多会话管理\n- input（多模态输入与富交互触点）：语音输入 ASR（含波形与异常态）、图片/订单截图上传、富媒体卡片、快捷指令/模板\n- action_modal（会话内事务动作与功能弹窗 · 遵循 P13）：选订单卡（L1）、确认支付弹窗（L2，含金额核对/倒计时/二次鉴权/幂等锁）、确认退款弹窗（L2）、修改地址/开发票弹窗（L1/L2）、实名/短信核身弹窗（L2）等\n- feedback_lifecycle（反馈与生命周期闭环）：逐条 👍/👎 原因归因与坏例回流、会话结束 CSAT 满意度评价、超时自动结束、非工作时间留言转工单\n- edge_governance（异常兜底与运营治理）：低置信拒答与待补录沉淀、高危红线拦截、排队超时/取消、断网重试、知识库上传重试与版本 Diff 回滚、离线评测红线门禁、多租户隔离、坐席质检抽检、策略热配与操作审计日志`,
        '\n【严格输出格式】仅输出一个合法 JSON 对象（用 ```json 包裹）：',
        JSON.stringify({
          summary: '1-2 句说明本次盘点/深挖重点补齐了哪些易遗漏场景',
          capabilities: [
            {
              portal: 'frontend | workbench | admin',
              dimension: 'core | input | action_modal | feedback_lifecycle | edge_governance',
              title: '简明具体的功能名称（6~22字）',
              description: '具体交互形态、触发时机与边界约束（20~80字）',
              riskLevel: 'L0 | L1 | L2',
              uiMode: 'inline | drawer | modal | page',
              tier: 'v1_must | v1_nice | v2',
              source: '竞品对标/P12/P13',
            },
          ],
        }, null, 2),
      ].filter(Boolean).join('\n')

      const res = await runNativeAgentLoop({
        connection: cd.connection,
        systemPrompt: `你是资深产品架构师与交互策略专家 ${cd.prodMemberName}。${mcpPool && mcpPool.listExposedTools().length ? '如有需要可最多调用 1 次 Bench Vault 检索工具参考 P12/P13 模式卡，然后' : ''}直接输出一个合法的 \`\`\`json 代码块，包含 summary 与 capabilities 数组，不要多余闲聊。`,
        userPrompt: prompt,
        mcpPool,
        allowWebFetch: false,
        maxSteps: mcpPool && mcpPool.listExposedTools().length ? 3 : 1,
      })

      const cleaned = res.answer.replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '').trim()
      const fenced = cleaned.match(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/i)
      const candidates: string[] = []
      if (fenced?.[1]) candidates.push(fenced[1].trim())
      const cIdx = cleaned.indexOf('"capabilities"')
      if (cIdx > 0) {
        const sb = cleaned.lastIndexOf('{', cIdx)
        const eb = cleaned.lastIndexOf('}')
        if (sb >= 0 && eb > sb) candidates.push(cleaned.slice(sb, eb + 1))
      }
      const fb = cleaned.indexOf('{')
      const lb = cleaned.lastIndexOf('}')
      if (fb >= 0 && lb > fb) candidates.push(cleaned.slice(fb, lb + 1))

      let parsed: { summary?: string; capabilities?: Record<string, unknown>[] } | null = null
      for (const cand of candidates) {
        try {
          const obj = JSON.parse(cand.replace(/,\s*([}\]])/g, '$1')) as { summary?: string; capabilities?: Record<string, unknown>[] }
          if (obj && Array.isArray(obj.capabilities)) { parsed = obj; break }
        } catch { /* next */ }
      }
      if (!parsed || !parsed.capabilities?.length) throw new Error('未能从模型输出中提取有效的能力清单 JSON')

      const caps = parsed.capabilities.map(c => ({
        portal: String(c?.portal ?? 'frontend'),
        dimension: String(c?.dimension ?? 'core'),
        title: String(c?.title ?? '').trim(),
        description: String(c?.description ?? '').trim(),
        riskLevel: String(c?.riskLevel ?? c?.risk_level ?? 'L0'),
        uiMode: String(c?.uiMode ?? c?.ui_mode ?? 'inline'),
        tier: String(c?.tier ?? 'v1_must'),
        source: String(c?.source ?? (isDeepDive ? `专项深挖：${cd.focus.slice(0, 20)}` : 'P12 五维发现')),
      })).filter(c => c.title)

      const summary = String(parsed.summary || `已完成五维功能全景发现，共识别 ${caps.length} 项领域能力。`).trim()
      const done = this.#store.finishCapabilityDiscoveryRun(cd.id, { ok: true, summary, capabilities: caps })
      const added = done?.addedCount ?? caps.length
      this.#store.postProjectNote(
        cd.projectId,
        `__AGENT__:research:${isDeepDive ? `专项深挖「${cd.focus}」新增 ${added} 项细化能力` : `五维功能全景发现已完成（新增 ${added} 项能力，覆盖前台/工作台/运营后台与事务弹窗）`}\n${summary}\n\n请前往 **Stage 1 需求澄清 → 🧩 功能全景勾选板** 审核并勾选 \`V1 必做\`，随后 Maya PRD 与 Sora 三端原型将按硬契约 100% 覆盖。`,
        cd.prodMemberId,
      )
      this.#emit({ type: 'capability_discovery_done', projectId: cd.projectId, runId: cd.id, addedCount: added, ok: true })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishCapabilityDiscoveryRun(cd.id, { ok: false, summary: `功能全景发现失败：${detail.slice(0, 300)}` })
      this.#emit({ type: 'capability_discovery_done', projectId: cd.projectId, runId: cd.id, ok: false })
    } finally {
      if (mcpPool) await mcpPool.closeAll().catch(() => {})
      this.#clearPresence(cd.prodEmployeeId)
    }
  }

  async #runClarificationSession(cl: NonNullable<ReturnType<TeamStore['claimClarificationSession']>>) {
    this.#setPresence(cl.prodEmployeeId, `正在做 Gate 0 需求拆解并准备多维澄清单…`, cl.projectId)
    const mcpConfigs = this.#store.listMCPServers().filter(s => s.enabled)
    const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
    if (mcpPool) {
      try { await mcpPool.connectAll(mcpConfigs, this.#directory) } catch { /* non-fatal */ }
    }
    try {
      const prompt = [
        `你是 Bench 工作室的首席产品架构师 ${cl.prodMemberName}。`,
        cl.prodPersonaBlock ? `\n${cl.prodPersonaBlock}\n` : '',
        '在动笔写完整 PRD 之前，请先对负责人的原始需求执行【Gate 0 多维需求澄清访谈】，绝不靠猜直接写 2 万字文档！',
        '',
        '【项目原始目标】',
        cl.issueGoal,
        cl.sourcesBlock ? `\n【已收录的项目背景资料与调研简报（请先消化，避免重复提问已明确事实）】\n${cl.sourcesBlock}\n` : '',
        '',
        '【澄清要求】',
        '如有挂载 Bench Vault MCP，可先检索 1 个同类行业拆解卡片，找出该行业最容易漏掉的产品体验分叉与隐藏业务潜规则。',
        '请围绕以下 **两大板块（共 7–8 道高杠杆选择题）** 产出直击本质的取舍题（每道题必须有清晰的「为什么问这题（rationale）」、2–3 个明确写出**体验/效率/成本/架构取舍**的选项、以及你的推荐默认项）：',
        '',
        '### 板块一：产品设计与体验取舍（3 道必答，排在最前面！直接决定产品怎么用、长什么样）',
        '1. `ux_paradigm`（人机协同与核心交互范式：例如 AI 全自动拦截优先 vs 坐席 Copilot 辅助优先 vs 分场景分层；或自主编排 vs 向导式流程——直指核心工作流取舍）',
        '2. `ux_density`（工作台形态与信息密度取舍：例如 高密度专业多栏效率台（高频专职用户） vs 轻量极简收件箱（零培训上手） vs 嵌入企微/IM/移动端优先——直接决定页面布局、导航与信息架构）',
        '3. `ux_trust`（用户信任感与控制权取舍：例如 强透明可控（显式 AI 标识 + 原文溯源引用 + 常驻一键转人工/可逆撤销） vs 极简无感体验（减少界面干扰、异常时再介入）——直接决定关键组件与心智模型）',
        '',
        '### 板块二：商业、范围与架构定标（4–5 道，决定卖给谁、V1 做多大、怎么部署）',
        '4. `business`（业务背景与商业模式：谁用、谁买单、怎么收费/衡量 ROI）',
        '5. `scope`（V1 范围边界与本周期胃口 Appetite：聚焦哪条最小闭环、哪些延至 V2）',
        '6. `scale`（预计使用量与规模档位：MVP ≤50 QPS / Growth 50–1,000 QPS / Enterprise 1,000+ QPS，选项 value 必须用 `mvp` / `growth` / `enterprise` 以联动架构定标）',
        '7. `deploy`（部署形态与合规红线：选项 value 必须用 `saas` / `hybrid` / `self_hosted` 以联动部署定标）',
        '8. `integration` 或 `policy`（存量系统/生态对接深度，或冷启动/高危客诉兜底政策）',
        '',
        '仅输出严格 JSON 对象（不要多余文字）：',
        JSON.stringify({
          analysisSummary: '2–3 句初步产品与业务判断：指出当前需求在「产品交互范式」和「商业/范围边界」上最关键的 2–3 个高风险取舍，解释为何先对齐再写 PRD',
          questions: [
            {
              id: 'Q-UX-PARADIGM',
              dimension: '交互范式取舍',
              kind: 'ux_paradigm',
              question: '核心人机协同范式如何取舍？',
              rationale: '决定产品是做自动拦截机器人还是坐席副驾驶，直接重写主流程与页面骨架（≤60字）',
              options: [
                { value: 'opt_a', label: '选项 A 简明描述', impact: '体验收益、上手成本与周期/架构的具体权衡' },
              ],
              recommended: 'opt_a',
            },
          ],
        }, null, 2),
      ].filter(Boolean).join('\n')

      const res = await runNativeAgentLoop({
        connection: cl.connection,
        systemPrompt: `你是资深产品架构师与交互设计负责人 ${cl.prodMemberName}，擅长在写 PRD 前用 7–8 个兼顾「产品设计与体验取舍」和「商业/范围/架构定标」的选择题与负责人快速对齐核心分叉。先最多调用 1 次 Bench Vault 检索，最后一步只输出一个合法 JSON 对象（用 \`\`\`json 包裹），不要多余解说。`,
        userPrompt: prompt,
        mcpPool,
        allowWebFetch: false,
        maxSteps: mcpPool && mcpPool.listExposedTools().length ? 4 : 1,
      })

      type ClQuestion = {
        id: string
        dimension: string
        kind: 'ux_paradigm' | 'ux_density' | 'ux_trust' | 'scale' | 'deploy' | 'scope' | 'business' | 'integration' | 'policy'
        question: string
        rationale: string
        options: { value: string; label: string; impact?: string }[]
        recommended?: string
      }
      const allowedKinds = new Set(['ux_paradigm', 'ux_density', 'ux_trust', 'scale', 'deploy', 'scope', 'business', 'integration', 'policy'])
      let analysisSummary = '已梳理出影响 PRD 方向与架构定标的核心分叉，请确认后进入 6 层活体 PRD 生成。'
      let questions: ClQuestion[] = []
      const cleaned = res.answer.replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '').trim()
      const fenced = cleaned.match(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/i)
      const jsonCandidates: string[] = []
      if (fenced?.[1]) jsonCandidates.push(fenced[1].trim())
      const qIdx = cleaned.indexOf('"questions"')
      if (qIdx > 0) {
        const startBrace = cleaned.lastIndexOf('{', qIdx)
        const endBrace = cleaned.lastIndexOf('}')
        if (startBrace >= 0 && endBrace > startBrace) jsonCandidates.push(cleaned.slice(startBrace, endBrace + 1))
      }
      const fb = cleaned.indexOf('{')
      const lb = cleaned.lastIndexOf('}')
      if (fb >= 0 && lb > fb) jsonCandidates.push(cleaned.slice(fb, lb + 1))
      let parsed: { analysisSummary?: string; questions?: Record<string, unknown>[] } | null = null
      for (const cand of jsonCandidates) {
        try {
          parsed = JSON.parse(cand.replace(/,\s*([}\]])/g, '$1')) as { analysisSummary?: string; questions?: Record<string, unknown>[] }
          if (parsed && Array.isArray(parsed.questions)) break
        } catch { /* try next candidate */ }
      }
      if (!parsed) throw new Error('未能从模型输出中提取合法的澄清 JSON')
      if (parsed.analysisSummary) analysisSummary = String(parsed.analysisSummary).slice(0, 600)
      if (Array.isArray(parsed.questions)) {
        questions = parsed.questions.slice(0, 8).map((q, idx) => {
          const kindRaw = String(q.kind ?? 'scope').toLowerCase()
          const kind = (allowedKinds.has(kindRaw) ? kindRaw : 'scope') as ClQuestion['kind']
          const opts = Array.isArray(q.options)
            ? q.options.slice(0, 4).map((o, oi) => {
                const oo = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>
                return {
                  value: String(oo.value ?? `opt_${oi + 1}`).slice(0, 60),
                  label: String(oo.label ?? `选项 ${oi + 1}`).slice(0, 140),
                  ...(oo.impact ? { impact: String(oo.impact).slice(0, 180) } : {}),
                }
              })
            : []
          return {
            id: String(q.id ?? `Q-${idx + 1}`).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40) || `Q-${idx + 1}`,
            dimension: String(q.dimension ?? '核心分叉').slice(0, 40),
            kind,
            question: String(q.question ?? '请确认该项偏好').slice(0, 220),
            rationale: String(q.rationale ?? '').slice(0, 220),
            options: opts,
            recommended: typeof q.recommended === 'string' && opts.some(o => o.value === q.recommended) ? q.recommended : opts[0]?.value,
          }
        }).filter(q => q.options.length > 0)
      }
      if (!questions.length) throw new Error('未能解析出有效的需求澄清问题')

      this.#store.finishClarificationGeneration(cl.id, { ok: true, analysisSummary, questions })
      const previewLines = [
        analysisSummary,
        '',
        ...questions.map((q, i) => `${i + 1}. **[${q.dimension}] ${q.question}**（推荐：\`${q.options.find(o => o.value === q.recommended)?.label ?? q.recommended}\`）`),
        '',
        '> 请切至 **「核心流程」** 或点击上方 **「🧭 填写需求澄清单」** 勾选确认，确认后即刻生成零猜想 6 层活体 PRD。',
      ]
      this.#store.postProjectNote(cl.projectId, `__AGENT__:clarify:Gate 0 前置多维需求澄清（${questions.length} 项高杠杆分叉待拍板）\n${previewLines.join('\n')}`, cl.prodMemberId)
      this.#emit({ type: 'clarification_ready', projectId: cl.projectId, sessionId: cl.id, count: questions.length })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishClarificationGeneration(cl.id, {
        ok: false,
        analysisSummary: `需求澄清生成失败：${detail.slice(0, 300)}`,
        questions: [],
      })
      this.#emit({ type: 'clarification_ready', projectId: cl.projectId, sessionId: cl.id, ok: false })
    } finally {
      await mcpPool?.closeAll()
      this.#clearPresence(cl.prodEmployeeId)
    }
  }

  async #runArchClarification(ac: NonNullable<ReturnType<TeamStore['claimArchClarification']>>) {
    this.#setPresence(ac.engEmployeeId, `${ac.engMemberName} 正在按本项目 PRD 动态生成架构选型澄清单与总流程图…`, ac.projectId)
    const mcpConfigs = this.#store.listMCPServers().filter(s => s.enabled)
    const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
    if (mcpPool) {
      try { await mcpPool.connectAll(mcpConfigs, this.#directory) } catch { /* non-fatal */ }
    }
    try {
      const capText = ac.v1Capabilities.length
        ? ac.v1Capabilities.slice(0, 32).join('\n')
        : '（暂无显式能力清单，请直接从目标与 PRD 提炼核心领域能力）'
      const prompt = [
        ac.engPersonaBlock,
        `你是主架构师 ${ac.engMemberName}。现在要为项目「${ac.projectName}」在写详细架构文档前，发起一轮【通用底座 + 本项目领域架构分叉】的架构选型澄清，并同步产出可直接渲染为矢量 SVG 的 4 层系统技术架构总流程图数据结构（遵循 P14 架构选型澄清与影响协议）。`,
        '',
        ac.scalePrompt,
        ac.focus ? `【负责人本轮架构澄清重点】\n${ac.focus}` : '',
        ac.issueGoal ? `【项目目标】\n${ac.issueGoal.slice(0, 1200)}` : '',
        ac.prdExcerpt ? `【当前定盘 PRD 节选】\n${ac.prdExcerpt}` : '',
        `【V1 必做能力清单（共 ${ac.v1Capabilities.length} 项）】\n${capText}`,
        '',
        '【硬性设计规则（必须 100% 通用适配当前项目，严禁套用无关业务模板）】',
        '1. **选型问题必须分成 2 组（共 6–7 题）**：',
        '   - **通用底座层（scope: "foundation"，固定 3 题）**：`backend_lang`（后端与服务主语言栈）、`deploy_mode`（部署形态与运行底座）、`data_storage`（核心数据存储与状态引擎）。选项必须贴合本项目规模与团队复杂度。',
        '   - **本项目领域分叉（scope: "domain"，动态推导 3–4 题）**：必须从当前 PRD 与 V1 能力清单中揪出最影响研发实现的 3–4 个高杠杆领域技术分叉（例如：AI 对话类看实时通道/检索模型路由/高危事务弹窗；电商秒杀类看库存防超卖/支付对账/削峰队列；ERP 审批类看工作流引擎/多租户隔离/异步报表；IoT 看设备接入协议/时序存储等）。绝不照搬无关领域！',
        '2. **每个选项必须给出 5 维量化影响**：`pros`（核心收益）、`tradeoff`（真实代价与坑点）、`implImpact`（对工程代码目录/接口/运维的具体改动）、`latencyHint`（性能/延迟量级）、`costHint`（月度/研发成本量级），以及简短的 `stackTag`（≤14字，会直接显示在架构流程图节点上）。每题 2–3 个差异化选项，且严格有 1 个 `recommended: true`。',
        '3. **同步输出 4 层交互式架构沙盘契约 JSON（`masterFlow`，Architecture Graph Spec v2）**：',
        '   - `slaTargetMs`：本项目同步主路径的 SLA 延迟上限（毫秒，如 800 或 300）。',
        '   - `processGroups`（3–5 个）：按真实部署进程分组（如 `browser-ui` / `core-api` / `async-worker` / `data-store`），明确标出哪些业务域同属一个进程以防止过度拆微服务：`{ id, label, runtime, note }`。',
        '   - `lanes` 固定 4 层：`L1`（触点/客户端接入层）、`L2`（网关/鉴权/风控/协议层）、`L3`（核心业务域与引擎层）、`L4`（存储/缓存/队列/部署底座层）。',
        '   - `nodes` 共 12–14 个（每层 3–4 个，确保画面清晰不拥挤），每个节点含 `{ id: "N1".."N14", lane: "L1"|"L2"|"L3"|"L4", title: "≤14字", subtitle: "≤22字", kind: "primary"|"risk"|"tx"|"async"|"infra", linkedQuestion?: "对应题目的key", processGroup: "对应processGroups.id", trustZone: "public"|"dmz"|"vpc"|"external", latencyMs?: 同步路径耗时ms数字, codeDir: "建议代码目录路径", apis: ["1-2条关键API或协议"], tables: ["1-2张读写表及(R/RW)"], capabilities: ["精确引用上方V1能力清单的CAP-xx编号，尽量把所有V1必做能力都落到对应节点"], fallbackNote: "该节点故障或超时时的降级兜底方案" }`。至少 6 个核心节点需绑定 `linkedQuestion`！',
        '   - `edges` 共 11–16 条真实运行时调用/数据流边：`{ from, to, kind: "sync"|"tx"|"fallback"|"async", label?: "≤8字", latencyMs?: 耗时ms }`，必须涵盖同步主路径（sync）、强一致/事务或高危拦截路径（tx / fallback）以及异步事件/离线回流路径（async）。',
        '   - `legend` 3–4 条，解释每种颜色流线在本项目中的真实业务含义。',
        '4. **严禁工具污染**：绝不要把 Bench / Bench Vault 等外部辅助工具画进目标系统的架构图或选项中。如有挂载知识库工具，最多检索 1 次 P14 参考即可，最后直接输出一个合法 JSON 代码块，不要任何多余闲聊。',
        '',
        '请严格输出如下 JSON 结构：',
        JSON.stringify({
          questions: [
            {
              key: 'backend_lang',
              scope: 'foundation',
              category: '语言与运行时',
              title: '后端与核心服务主语言栈',
              whyItMatters: '直接决定前后端契约复用、并发模型与招聘/维护成本。',
              options: [
                {
                  value: 'ts_nestjs',
                  label: 'TypeScript + NestJS（全栈同构）',
                  stackTag: 'TS + NestJS',
                  recommended: true,
                  pros: '与前端共享 DTO/Schema，交付速度最快',
                  tradeoff: 'CPU 密集计算需拆分独立 Worker',
                  implImpact: 'Monorepo 共享 types，单服务起步',
                  latencyHint: '接口 P95 <40ms',
                  costHint: '研发人力最低',
                },
              ],
            },
          ],
          masterFlow: {
            slaTargetMs: 800,
            processGroups: [
              { id: 'client-web', label: '前端应用（SPA）', runtime: 'Browser', note: '多端界面打包交付' },
              { id: 'core-api', label: '核心单进程服务', runtime: 'Node/Go/Java', note: 'L2+L3 共享进程内调用，反过度微服务' },
              { id: 'data-infra', label: '数据与存储底座', runtime: 'DB / Cache', note: '持久化与队列' },
            ],
            lanes: [
              { id: 'L1', name: 'L1 触点层', sub: '多端界面入口' },
              { id: 'L2', name: 'L2 网关风控', sub: '鉴权/限流/守卫' },
              { id: 'L3', name: 'L3 核心业务', sub: '领域服务与引擎' },
              { id: 'L4', name: 'L4 存储部署', sub: '数据/缓存/底座' },
            ],
            nodes: [
              { id: 'N1', lane: 'L1', title: '核心用户端', subtitle: '主交互入口与状态展示', kind: 'primary', processGroup: 'client-web', trustZone: 'public', latencyMs: 20, codeDir: 'apps/web/src/pages', apis: ['HTTPS / SSE'], tables: [], capabilities: ['CAP-01'], fallbackNote: '弱网自动重连与草稿本地缓存' },
              { id: 'N2', lane: 'L2', title: 'API 网关与鉴权', subtitle: '路由/限流/租户校验', kind: 'primary', processGroup: 'core-api', trustZone: 'dmz', latencyMs: 12, codeDir: 'apps/api/src/gateway', apis: ['POST /api/v1/*'], tables: ['tenants (R)'], capabilities: ['CAP-02'], fallbackNote: '触发限流返回 429 并降级读缓存' },
              { id: 'N3', lane: 'L3', title: '核心领域服务', subtitle: '业务状态机与编排', kind: 'primary', linkedQuestion: 'backend_lang', processGroup: 'core-api', trustZone: 'vpc', latencyMs: 45, codeDir: 'apps/api/src/modules/core', apis: ['POST /api/v1/orders'], tables: ['orders (RW)'], capabilities: ['CAP-03'], fallbackNote: '外部依赖超时熔断转人工/兜底队列' },
              { id: 'N4', lane: 'L4', title: '主数据存储', subtitle: '事务表与索引', kind: 'infra', linkedQuestion: 'data_storage', processGroup: 'data-infra', trustZone: 'vpc', latencyMs: 18, codeDir: 'db/migrations', apis: ['SQL / Pool'], tables: ['orders (RW)', 'audit_logs (A)'], capabilities: ['CAP-03'], fallbackNote: '连接池满触发只读降级与快速失败' },
            ],
            edges: [
              { from: 'N1', to: 'N2', kind: 'sync', label: '主请求', latencyMs: 15 },
              { from: 'N2', to: 'N3', kind: 'sync', label: '路由转发', latencyMs: 5 },
              { from: 'N3', to: 'N4', kind: 'tx', label: '强一致落库', latencyMs: 18 },
            ],
            legend: [
              { kind: 'sync', label: '同步主路径请求流' },
              { kind: 'tx', label: '强一致写事务与防重锁' },
              { kind: 'fallback', label: '高危拦截 / 降级兜底路径' },
              { kind: 'async', label: '异步队列 / 离线任务与数据回流' },
            ],
          },
        }, null, 2),
      ].filter(Boolean).join('\n')

      const res = await runNativeAgentLoop({
        connection: ac.connection,
        systemPrompt: '你是首席系统架构师。严格针对当前项目的真实业务域输出「通用底座 + 领域分叉」架构选型澄清与 4 层架构总流程图 JSON。绝不套用无关项目模板，绝不把 Bench/Bench Vault 混入产物。只输出一个合法 JSON 对象。',
        userPrompt: prompt,
        mcpPool,
        allowWebFetch: false,
        maxSteps: mcpPool && mcpPool.listExposedTools().length ? 3 : 1,
      })

      const cleaned = res.answer
        .replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim()
      const fb = cleaned.indexOf('{')
      const lb = cleaned.lastIndexOf('}')
      const rawJson = fb >= 0 && lb > fb ? cleaned.slice(fb, lb + 1) : cleaned
      const parsed = parseRelaxedJson(rawJson) as {
        questions?: Record<string, unknown>[]
        masterFlow?: Record<string, unknown>
      }

      const rawQs = Array.isArray(parsed?.questions) ? parsed.questions : []
      const usedKeys = new Set<string>()
      const questions = rawQs.slice(0, 8).map((q, idx) => {
        const baseKey = String(q.key ?? `arch_q_${idx + 1}`).toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || `arch_q_${idx + 1}`
        const key = usedKeys.has(baseKey) ? `${baseKey}_${idx + 1}` : baseKey
        usedKeys.add(key)
        const scope = (q.scope === 'foundation' || ['backend_lang', 'deploy_mode', 'data_storage'].includes(key)) ? 'foundation' : 'domain'
        const rawOpts = Array.isArray(q.options) ? q.options as Record<string, unknown>[] : []
        const options = rawOpts.slice(0, 4).map((o, oi) => {
          const val = String(o.value ?? `opt_${oi + 1}`).toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 36) || `opt_${oi + 1}`
          const np = (o.nodePatch && typeof o.nodePatch === 'object' && !Array.isArray(o.nodePatch))
            ? {
                nodeId: String((o.nodePatch as Record<string, unknown>).nodeId ?? '').slice(0, 20),
                subtitle: String((o.nodePatch as Record<string, unknown>).subtitle ?? '').slice(0, 48),
              }
            : undefined
          return {
            value: val,
            label: String(o.label ?? val).slice(0, 60),
            stackTag: String(o.stackTag ?? o.label ?? val).slice(0, 24),
            recommended: Boolean(o.recommended),
            pros: String(o.pros ?? '').slice(0, 140),
            tradeoff: String(o.tradeoff ?? '').slice(0, 140),
            implImpact: String(o.implImpact ?? '').slice(0, 160),
            latencyHint: String(o.latencyHint ?? '').slice(0, 48),
            costHint: String(o.costHint ?? '').slice(0, 48),
            ...(np && np.nodeId && np.subtitle ? { nodePatch: np } : {}),
          }
        }).filter(o => o.label)
        if (options.length && !options.some(o => o.recommended)) options[0].recommended = true
        return {
          key,
          scope,
          category: String(q.category ?? (scope === 'foundation' ? '通用底座' : '领域分叉')).slice(0, 24),
          title: String(q.title ?? key).slice(0, 60),
          whyItMatters: String(q.whyItMatters ?? '').slice(0, 180),
          options,
        }
      }).filter(q => q.options.length > 0)

      if (questions.length < 3) throw new Error('未能解析出足够的架构选型问题（至少需要 3 项）')

      // Normalize 4-lane masterFlow graph
      const rawFlow = (parsed?.masterFlow && typeof parsed.masterFlow === 'object') ? parsed.masterFlow : {}
      const laneIds = ['L1', 'L2', 'L3', 'L4'] as const
      const defaultLanes = [
        { id: 'L1', name: 'L1 触点层', sub: '客户端与交互入口' },
        { id: 'L2', name: 'L2 网关风控', sub: '鉴权/限流/协议' },
        { id: 'L3', name: 'L3 核心业务', sub: '领域服务与引擎' },
        { id: 'L4', name: 'L4 存储部署', sub: '数据/缓存/底座' },
      ]
      const rawLanes = Array.isArray(rawFlow.lanes) ? rawFlow.lanes as Record<string, unknown>[] : []
      const lanes = laneIds.map((lid, idx) => {
        const hit = rawLanes.find(l => String(l.id ?? '').toUpperCase() === lid) ?? rawLanes[idx]
        return {
          id: lid,
          name: String(hit?.name ?? defaultLanes[idx].name).slice(0, 18),
          sub: String(hit?.sub ?? defaultLanes[idx].sub).slice(0, 24),
        }
      })

      const allowedKinds = new Set(['primary', 'risk', 'tx', 'async', 'infra'])
      const allowedZones = new Set(['public', 'dmz', 'vpc', 'external'])
      const rawProcessGroups = Array.isArray(rawFlow.processGroups) ? rawFlow.processGroups as Record<string, unknown>[] : []
      const processGroups = rawProcessGroups.slice(0, 6).map((pg, idx) => ({
        id: String(pg.id ?? `pg-${idx + 1}`).toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 24) || `pg-${idx + 1}`,
        label: String(pg.label ?? pg.id ?? `进程组 ${idx + 1}`).slice(0, 28),
        runtime: String(pg.runtime ?? '').slice(0, 24),
        note: String(pg.note ?? '').slice(0, 64),
      }))
      const slaTargetMs = Number(rawFlow.slaTargetMs) > 0 && Number(rawFlow.slaTargetMs) <= 30000
        ? Math.round(Number(rawFlow.slaTargetMs))
        : 800
      const rawNodes = Array.isArray(rawFlow.nodes) ? rawFlow.nodes as Record<string, unknown>[] : []
      const nodeIdSet = new Set<string>()
      const laneCounts: Record<string, number> = { L1: 0, L2: 0, L3: 0, L4: 0 }
      const nodes = rawNodes.slice(0, 18).map((n, idx) => {
        const nid = String(n.id ?? `N${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || `N${idx + 1}`
        const laneRaw = String(n.lane ?? '').toUpperCase()
        const lane = laneIds.includes(laneRaw as typeof laneIds[number]) ? laneRaw : laneIds[idx % 4]
        const kindRaw = String(n.kind ?? 'primary').toLowerCase()
        const kind = allowedKinds.has(kindRaw) ? kindRaw : (lane === 'L4' ? 'infra' : 'primary')
        const linked = typeof n.linkedQuestion === 'string' && usedKeys.has(n.linkedQuestion) ? n.linkedQuestion : undefined
        const tzRaw = String(n.trustZone ?? '').toLowerCase()
        const trustZone = allowedZones.has(tzRaw)
          ? tzRaw
          : (lane === 'L1' ? 'public' : lane === 'L2' ? 'dmz' : 'vpc')
        const processGroup = typeof n.processGroup === 'string' && n.processGroup.trim()
          ? n.processGroup.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 24)
          : (lane === 'L1' ? 'client-web' : lane === 'L4' ? 'data-infra' : 'core-api')
        const latencyMs = Number(n.latencyMs) > 0 && Number(n.latencyMs) <= 15000 ? Math.round(Number(n.latencyMs)) : undefined
        const codeDir = typeof n.codeDir === 'string' && n.codeDir.trim() ? n.codeDir.trim().slice(0, 72) : undefined
        const apis = Array.isArray(n.apis) ? n.apis.map(x => String(x || '').trim().slice(0, 64)).filter(Boolean).slice(0, 4) : []
        const tables = Array.isArray(n.tables) ? n.tables.map(x => String(x || '').trim().slice(0, 48)).filter(Boolean).slice(0, 4) : []
        const capabilities = Array.isArray(n.capabilities) ? n.capabilities.map(x => String(x || '').trim().toUpperCase().slice(0, 16)).filter(Boolean).slice(0, 10) : []
        const fallbackNote = typeof n.fallbackNote === 'string' && n.fallbackNote.trim() ? n.fallbackNote.trim().slice(0, 120) : undefined
        return {
          id: nid,
          lane,
          title: String(n.title ?? nid).slice(0, 26),
          subtitle: String(n.subtitle ?? '').slice(0, 36),
          kind,
          processGroup,
          trustZone,
          ...(latencyMs !== undefined ? { latencyMs } : {}),
          ...(codeDir ? { codeDir } : {}),
          ...(apis.length ? { apis } : {}),
          ...(tables.length ? { tables } : {}),
          ...(capabilities.length ? { capabilities } : {}),
          ...(fallbackNote ? { fallbackNote } : {}),
          ...(linked ? { linkedQuestion: linked } : {}),
        }
      }).filter(n => {
        if (nodeIdSet.has(n.id) || laneCounts[n.lane] >= 4) return false
        nodeIdSet.add(n.id)
        laneCounts[n.lane]++
        return true
      })

      const allowedEdgeKinds = new Set(['sync', 'tx', 'fallback', 'async'])
      const rawEdges = Array.isArray(rawFlow.edges) ? rawFlow.edges as Record<string, unknown>[] : []
      const edges = rawEdges.slice(0, 20).map(ed => {
        const from = String(ed.from ?? '').replace(/[^a-zA-Z0-9_-]/g, '')
        const to = String(ed.to ?? '').replace(/[^a-zA-Z0-9_-]/g, '')
        const kindRaw = String(ed.kind ?? 'sync').toLowerCase()
        const kind = allowedEdgeKinds.has(kindRaw) ? kindRaw : 'sync'
        const label = typeof ed.label === 'string' ? ed.label.trim().slice(0, 16) : ''
        const latencyMs = Number(ed.latencyMs) > 0 && Number(ed.latencyMs) <= 15000 ? Math.round(Number(ed.latencyMs)) : undefined
        return { from, to, kind, ...(label ? { label } : {}), ...(latencyMs !== undefined ? { latencyMs } : {}) }
      }).filter(ed => ed.from && ed.to && ed.from !== ed.to && nodeIdSet.has(ed.from) && nodeIdSet.has(ed.to))

      const rawLegend = Array.isArray(rawFlow.legend) ? rawFlow.legend as Record<string, unknown>[] : []
      const legend = rawLegend.slice(0, 4).map(lg => {
        const kindRaw = String(lg.kind ?? 'sync').toLowerCase()
        return {
          kind: allowedEdgeKinds.has(kindRaw) ? kindRaw : 'sync',
          label: String(lg.label ?? '').slice(0, 36),
        }
      }).filter(lg => lg.label)

      const masterFlow = {
        slaTargetMs,
        processGroups,
        lanes,
        nodes,
        edges,
        legend: legend.length ? legend : [
          { kind: 'sync', label: '同步主路径调用流' },
          { kind: 'tx', label: '强一致事务写路径' },
          { kind: 'fallback', label: '高危拦截 / 降级兜底' },
          { kind: 'async', label: '异步事件 / 离线任务回流' },
        ],
      }

      this.#store.finishArchClarificationGeneration(ac.id, { ok: true, questions, masterFlow })
      const foundCount = questions.filter(q => q.scope === 'foundation').length
      const domCount = questions.length - foundCount
      const previewLines = [
        `已为「${ac.projectName}」动态生成 **${questions.length} 项架构拍板题**（${foundCount} 项通用底座 + ${domCount} 项本项目领域分叉）与 **${nodes.length} 节点 / ${edges.length} 条流线** 的 4 层架构总流程图：`,
        '',
        ...questions.map((q, i) => `${i + 1}. **[${q.scope === 'foundation' ? '通用底座' : '领域分叉'} · ${q.title}]**（推荐：\`${q.options.find(o => o.recommended)?.label ?? q.options[0]?.label}\`）`),
        '',
        '> 请切至 **「Step 3 · 架构设计 → ① 架构选型澄清 & 影响」** 查看 5 维影响并锁定拍板，锁定后右侧 **「② 架构总流程图 & 影响矩阵」** 将实时联动。',
      ]
      this.#store.postProjectNote(ac.projectId, `__AGENT__:arch_clarify:${ac.engMemberName} 已产出本项目架构选型澄清单与总流程图\n${previewLines.join('\n')}`, ac.engMemberId)
      this.#emit({ type: 'arch_clarification_ready', projectId: ac.projectId, sessionId: ac.id, ok: true, count: questions.length })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishArchClarificationGeneration(ac.id, {
        ok: false,
        questions: [],
        masterFlow: {},
        errorNote: `架构选型澄清生成失败：${detail.slice(0, 300)}`,
      })
      this.#emit({ type: 'arch_clarification_ready', projectId: ac.projectId, sessionId: ac.id, ok: false })
    } finally {
      await mcpPool?.closeAll()
      this.#clearPresence(ac.engEmployeeId)
    }
  }

  async #runRedTeamSession(rt: NonNullable<ReturnType<TeamStore['claimRedTeamSession']>>) {
    const isProductBoard = rt.targetKind === 'prd'
    const scaleLabel = SCALE_TIER_META[rt.profile.scaleTier]?.label ?? rt.profile.scaleTier
    const specListText = rt.specialists.map(s => `${s.icon} ${s.name}`).join(' · ')
    const activeEmpId = isProductBoard ? rt.prodEmployeeId : rt.engEmployeeId
    this.#setPresence(activeEmpId, isProductBoard ? `产品专家团正在审视商业闭环与 MVP 范围…` : `特邀架构专家团正在执行 5 维架构红队压测…`, rt.projectId)
    const mcpConfigs = this.#store.listMCPServers().filter(s => s.enabled)
    const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
    if (mcpPool) {
      try { await mcpPool.connectAll(mcpConfigs, this.#directory) } catch { /* non-fatal */ }
    }
    try {
      const specDetail = rt.specialists.map(s =>
        `- ${s.icon} **${s.name}**（${s.code}）：${s.focus}\n  必拷问：${s.redTeamChecklist.join(' / ')}`
      ).join('\n')

      const attackPrompt = isProductBoard
        ? [
            `你们是 Bench 在 Gate 1（产品定盘阶段）召入的【产品专家评审团（Product Advisory Board）】，由以下 ${rt.specialists.length} 位商业与产品专家组成：`,
            specDetail,
            '',
            rt.focus ? `\n【负责人本轮产品评审特别关注】\n${rt.focus}` : '',
            rt.issueGoal ? `\n【项目原始目标】\n${rt.issueGoal}` : '',
            rt.prdContent ? `\n【当前 PRD 节选】\n${rt.prdContent}` : '',
            '',
            '【产品专家评审铁律（严禁跑偏去聊 SQL/Kafka/Redis 等底层技术实现！只审产品、商业、体验与范围）】',
            '如有挂载 Bench Vault MCP，可先检索 1–2 个行业竞品拆解卡片作为实证。请强制从 4 个产品维度发起锋利质询：',
            '1. 业务闭环（结合行业实战，揪出冷启动、逆向售后/转人工/客诉申诉、跨角色扯皮等隐藏断链）',
            '2. 商业指标（定价/打包是否自洽、LLM/运营 ROI 能否算平、是否存在 Goodhart 指标被刷或伤及核心体验的陷阱）',
            '3. 范围克制（挥舞 MVP 砍刀：明确指出 V1 哪些需求铺太开必须砍掉或延后至 V2，以及一线高频用户的最大体验卡点）',
            '4. 规则政策（跨部门 SLA 归属、赔付/退款口径、隐私授权与误判申诉等产品侧规则盲区）',
            '',
            '请输出严格 JSON 对象（不要多余前缀）：',
            JSON.stringify({
              summary: '一句总评产品与范围的最大致命风险或必砍项（≤120字）',
              findings: [
                {
                  specialist: '对应专家名（如 商业化与指标专家 / 场景体验与范围克制专家）',
                  dimension: '业务闭环|商业指标|范围克制|规则政策',
                  severity: 'high|medium|low',
                  title: '简明锋利的产品/范围问题标题（≤36字）',
                  detail: '具体业务场景推演、商业影响与可执行调整/砍需求建议（≤160字）',
                },
              ],
            }, null, 2),
          ].filter(Boolean).join('\n')
        : [
            `你们是 Bench 在 Gate 2（架构定标阶段）召入的【动态架构专家红队评审团】，由以下 ${rt.specialists.length} 位一线系统架构专家组成：`,
            specDetail,
            '',
            rt.scalePrompt,
            rt.focus ? `\n【负责人本轮红队特别关注】\n${rt.focus}` : '',
            rt.issueGoal ? `\n【项目原始目标】\n${rt.issueGoal}` : '',
            rt.prdContent ? `\n【当前 PRD 节选】\n${rt.prdContent}` : '',
            rt.designContent ? `\n【当前架构设计文档节选】\n${rt.designContent}` : '',
            rt.archHtmlSnippet ? `\n【当前全景架构图内容节选】\n${rt.archHtmlSnippet}` : '',
            '',
            '【架构红队压测要求（严禁客套夸奖，只挑真实致命工程与规模硬伤）】',
            '如有挂载 Bench Vault MCP，可先检索 1–2 个对应原语/竞品拆解作为实证。请强制从 5 个架构维度发起反方压测：',
            '1. 延迟预算账本（把同步主路径每跳耗时加起来，是否违背 TTFT/P99 承诺？）',
            '2. 故障、状态机与部分失败回滚（超时、回调晚到、非全额退款、孤岛态怎么自愈？）',
            '3. 并发、热点与数据一致性（超卖、热点行锁、跨租户隔离、快照污染）',
            '4. 领域风控、越权与安全合规（黑号/黄牛/注入/IDOR/PII 脱敏）',
            '5. 规模匹配与反过度设计（严格对照本项目 Scale Tier，揪出过度设计或明显欠设计！）',
            '',
            '请输出严格 JSON 对象（不要多余前缀）：',
            JSON.stringify({
              summary: '一句总评红队发现的核心致命矛盾（≤120字）',
              findings: [
                {
                  specialist: '对应专家名（如 AI / RAG 与评测治理专家）',
                  dimension: '延迟预算|故障回滚|并发一致|风控安全|规模取舍',
                  severity: 'high|medium|low',
                  title: '简明锋利的缺陷标题（≤36字）',
                  detail: '具体推演过程、量化风险与可落地整改要求（≤160字）',
                },
              ],
            }, null, 2),
          ].filter(Boolean).join('\n')

      const beat1 = await runNativeAgentLoop({
        connection: isProductBoard ? rt.prodConnection : rt.redTeamConnection,
        systemPrompt: isProductBoard
          ? '你是严苛的一线互联网产品 VP 评审团。只审商业闭环、用户心智、MVP 范围克制与产品规则，绝不空谈底层技术栈，只输出合法 JSON。'
          : '你是严苛的一线大厂 CTO 架构红队会审团。不客套、不夸奖，专门挑出 PRD 和架构里的延迟算账漏洞、状态机死角、风控资金盲区与过度设计，只输出合法 JSON。',
        userPrompt: attackPrompt,
        mcpPool,
        allowWebFetch: false,
        maxSteps: mcpPool && mcpPool.listExposedTools().length ? 4 : 1,
      })

      type RtFinding = { specialist: string; dimension: string; severity: 'high' | 'medium' | 'low'; title: string; detail: string }
      let findings: RtFinding[] = []
      let summary = isProductBoard ? '已完成 Gate 1 产品专家团 4 维评审。' : '已完成 Gate 2 5 维架构专家红队压测。'
      try {
        const cleaned = beat1.answer.replace(/<\/?[|｜]{2}DSML[|｜]{2}[^>]*>/g, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()
        const fb = cleaned.indexOf('{')
        const lb = cleaned.lastIndexOf('}')
        const parsed = JSON.parse((fb >= 0 && lb > fb ? cleaned.slice(fb, lb + 1) : cleaned).replace(/,\s*([}\]])/g, '$1')) as { summary?: string; findings?: Record<string, unknown>[] }
        if (parsed.summary) summary = String(parsed.summary).slice(0, 400)
        if (Array.isArray(parsed.findings)) {
          findings = parsed.findings.slice(0, 8).map(f => ({
            specialist: String(f.specialist ?? (isProductBoard ? '产品专家' : '架构专家')).slice(0, 60),
            dimension: String(f.dimension ?? (isProductBoard ? '产品审查' : '架构审查')).slice(0, 30),
            severity: (f.severity === 'high' || f.severity === 'low' ? f.severity : 'medium') as 'high' | 'medium' | 'low',
            title: String(f.title ?? '未命名问题').slice(0, 100),
            detail: String(f.detail ?? '').slice(0, 600),
          }))
        }
      } catch {
        summary = beat1.answer.trim().slice(0, 500)
      }

      const highCnt = findings.filter(f => f.severity === 'high').length
      const attackMd = [
        `**${isProductBoard ? '产品专家团总评' : '架构红队总评'}**：${summary}`,
        '',
        findings.length
          ? `| 专家视角 | ${isProductBoard ? '产品维度' : '压测维度'} | 级别 | 质询要点与建议 |\n|---|---|---|---|` + '\n' +
            findings.map(f => `| ${f.specialist} | ${f.dimension} | ${f.severity === 'high' ? '🔴 High' : f.severity === 'medium' ? '🟡 Med' : '🟢 Low'} | **${f.title}**：${f.detail} |`).join('\n')
          : beat1.answer.trim().slice(0, 2000),
      ].join('\n')

      if (isProductBoard) {
        this.#store.postProjectNote(rt.projectId, `__AGENT__:prodreview:Gate 1 产品专家团评审（4 维产品与范围审查）\n${attackMd}`, null)
        if (rt.issueId && findings.length) {
          try {
            this.#store.saveStageReview(rt.projectId, rt.issueId, {
              stageId: '01-prd',
              targetKind: 'proposal',
              targetId: rt.id,
              reviewerRole: 'product_board',
              reviewerName: '产品专家团(业务/商业/范围/规则)',
              verdict: highCnt > 0 ? 'changes_requested' : 'approved',
              summary,
              findings: findings.map(f => ({ severity: f.severity, title: `[${f.dimension}] ${f.title}`, detail: `${f.specialist}：${f.detail}` })),
            })
          } catch { /* non-fatal */ }
        }

        // Beat 2: Maya Product Scope & Business Decision Response
        this.#setPresence(rt.prodEmployeeId, `正在回应产品专家团质询并输出 V1 范围砍刀拍板…`, rt.projectId)
        const prodDecisionPrompt = [
          `你是 Bench 工作室的首席产品经理 ${rt.prodMemberName}。`,
          rt.prodPersonaBlock ? `\n${rt.prodPersonaBlock}\n` : '',
          '',
          `刚才 Gate 1 产品专家评审团（${specListText}）对 PRD 发起了以下 4 维产品质询：`,
          attackMd,
          '',
          '请直接用中文输出一份犀利、可执行的【产品范围与商业拍板回应】（400–850 字）：',
          '1. 逐条表态对每条 High 质询的决策（`✅ 采纳进 V1` / `✂️ 砍出 V1 延至 V2` / `🚫 驳回及理由`）；',
          '2. 必须给出一张 Markdown **V1 范围砍刀表**（列：`模块/能力 | 决策（V1 必做 / V1 砍掉 / V2 延期） | 业务与商业理由`），坚决防范围膨胀；',
          '3. 钉死 2–3 个防刷的【北极星指标 + 反向护栏指标】口径（如 AI 拦截率必须绑定 CSAT 下限与人工二次求助率）。',
        ].filter(Boolean).join('\n')

        const beat2 = await runNativeAgentLoop({
          connection: rt.prodConnection,
          systemPrompt: `你是首席产品经理 ${rt.prodMemberName}，正在项目群里回应产品专家团质询并拍板 V1 范围与商业口径。克制、敢砍需求、拒绝空话。`,
          userPrompt: prodDecisionPrompt,
          disableTools: true,
          maxSteps: 1,
        })

        const decisionText = beat2.answer.trim()
        this.#store.postProjectNote(rt.projectId, `__AGENT__:prddecision:${rt.prodMemberName} 产品范围与商业拍板（Gate 1）\n${decisionText}`, rt.prodMemberId)

        if (rt.issueId) {
          try {
            this.#store.saveStageArtifact(rt.projectId, rt.issueId, {
              stageId: '01-product-review',
              title: `Stage 1.5 · 产品专家团评审与 ${rt.prodMemberName} 范围拍板`,
              path: 'docs/01-product-review.md',
              kind: 'prd',
              content: `# Gate 1 · 产品专家团评审与范围拍板\n\n- 评审专家团：${specListText}\n\n## 一、4 维产品专家质询\n\n${attackMd}\n\n## 二、${rt.prodMemberName} 范围砍刀与商业拍板\n\n${decisionText}\n`,
              checkStatus: 'passed',
              checkDetail: `已完成 4 维产品专家评审（${highCnt} 高危）与 ${rt.prodMemberName} V1 范围拍板`,
            })
          } catch { /* non-fatal */ }
        }

        this.#store.finishRedTeamSession(rt.id, {
          ok: true,
          findings,
          attackSummary: attackMd,
          adrResponse: decisionText,
          projectId: rt.projectId,
          targetKind: 'prd',
        })
        this.#emit({ type: 'redteam_done', projectId: rt.projectId, sessionId: rt.id, ok: true, highCount: highCnt, targetKind: 'prd' })
        return
      }

      // Gate 2 Architecture Red-Team -> Ethan Scale-Aware ADR
      this.#store.postProjectNote(rt.projectId, `__AGENT__:redteam:Gate 2 架构专家红队会审（${scaleLabel} · ${specListText}）\n${attackMd}`, null)

      if (rt.issueId && findings.length) {
        try {
          this.#store.saveStageReview(rt.projectId, rt.issueId, {
            stageId: '02-architecture',
            targetKind: 'design',
            targetId: rt.id,
            reviewerRole: 'red_team',
            reviewerName: `架构红队(${rt.specialists.map(s => s.code).join('/')})`,
            verdict: highCnt > 0 ? 'changes_requested' : 'approved',
            summary,
            findings: findings.map(f => ({ severity: f.severity, title: `[${f.dimension}] ${f.title}`, detail: `${f.specialist}：${f.detail}` })),
          })
        } catch { /* non-fatal */ }
      }

      // Beat 2: Ethan Landing-Grade Technical Architecture Finalization (8-Chapter SDD + Scale-Aware ADR)
      const bdForArch = this.#store.board(rt.projectId)
      const projName = bdForArch.project?.name || rt.projectId
      let dddMappingBlock = ''
      const latestPropForArch = bdForArch.proposals.find(p => p.status === 'approved' || p.status === 'pending') ?? bdForArch.proposals[0]
      if (latestPropForArch?.content) {
        try {
          const specObj = JSON.parse(String(latestPropForArch.content)) as { domainModel?: { boundedContexts?: { id?: string; name?: string; subdomain?: string; responsibility?: string; aggregates?: string[] }[]; contextMap?: { upstream?: string; downstream?: string; pattern?: string; contract?: string }[] } }
          const bcs = specObj.domainModel?.boundedContexts ?? []
          if (bcs.length) {
            dddMappingBlock = [
              '【PRD 战略 DDD 限界上下文（必须 1:1 严格沿用以下真实 BC 编号与名称，严禁另起炉灶重新编号！）】',
              ...bcs.map(bc => `- [${bc.subdomain ?? 'core'}] ${bc.id ?? ''} ${bc.name ?? ''}：${bc.responsibility ?? ''}（聚合根：${(bc.aggregates ?? []).join('、') || '-'}）`),
              ...(specObj.domainModel?.contextMap ?? []).map(cm => `  · 上下游契约：${cm.upstream} →(${cm.pattern})→ ${cm.downstream}：${cm.contract}`),
            ].join('\n')
          }
        } catch { /* ignore */ }
      }
      this.#setPresence(rt.engEmployeeId, `正在回应 ${rt.specialists.length} 位架构专家质询并起草 8 章节技术架构定稿（SDD+ADR）…`, rt.projectId)
      const v1CapsForArch = this.#store.listCapabilities(rt.projectId).filter(c => c.tier === 'v1_must')
      const archCapsBlock = v1CapsForArch.length
        ? `\n【Stage 1 已锁定的 V1 必做能力与 L1/L2 事务弹窗硬清单（严禁擅自将任何 V1 必做项砍为 Non-Goal V2！必须给出当前规模档位的低成本可落地架构方案）】\n` +
          v1CapsForArch.map(c => `- [${c.code}|${c.portal}|${c.risk_level}/${c.ui_mode}] ${c.title}：${c.description}`).join('\n')
        : ''
      const confirmedArchCl = this.#store.listArchClarifications(rt.projectId).find(c => c.state === 'confirmed')
      const archChoicesPrompt = confirmedArchCl && confirmedArchCl.confirmed_facts.length
        ? [
            '【负责人已拍板锁定的本项目动态架构选型与影响契约（必须 100% 严格遵循，严禁私自更换语言/框架/部署/存储/协议！）】',
            ...confirmedArchCl.confirmed_facts.map((f, i) => `${i + 1}. ${f}`),
            ...(confirmedArchCl.custom_notes ? [`- 负责人补充架构红线：${confirmedArchCl.custom_notes}`] : []),
          ].join('\n')
        : formatArchitectureChoicesPrompt(rt.profile.archChoices)
      const adrPrompt = [
        `你是工作室的首席系统架构师 ${rt.engMemberName}。`,
        `【绝对命名红线】本项目真实名称为「${projName}」，代码仓根目录名为 \`${rt.projectId}/\`。严禁把「Bench」或「Bench Vault」误写为本项目名称、系统标题或代码目录名！`,
        rt.engPersonaBlock ? `\n${rt.engPersonaBlock}\n` : '',
        rt.scalePrompt,
        archChoicesPrompt,
        dddMappingBlock ? `\n${dddMappingBlock}` : '',
        archCapsBlock,
        '',
        `刚才本项目的 ${rt.specialists.length} 位动态架构专家团（${specListText}）对方案发起了以下 5 维对抗质询：`,
        attackMd,
        '',
        `请直接用中文输出一份可直接指导研发写代码的【正式技术架构设计定稿（8 章节 SDD + Scale-Aware ADR）】（4,000–6,500 字，工程级密度，严禁空泛口号、严禁前后技术栈自相矛盾、严禁擅自砍掉已锁定的 V1 能力）：`,
        '## 1. 架构定位与统一技术栈定标',
        '- 给出 1 张完整的 **技术栈定标表**（前端三端框架 / 实时通信协议 SSE+WS / 后端运行时与语言 / 关系与向量存储 / 缓存与轻量队列 / 语音 ASR & 图片视觉接入 / LLM 网关与可观测），全篇后续 DDL、目录与接口必须 100% 统一使用此栈，严禁一处写 Go 一处写 TypeScript。',
        '## 2. 架构专家红队质询逐条整改闭环',
        '- 表格逐条回应每条 High/Medium 质询（表态：采纳改法 / 有条件延后并写明升档阈值 + 具体代码/表结构落点）；若对语音 ASR、图片识别等 V1 能力担心工期，必须给出「MVP 低成本轻量接入方案」（如浏览器 Web Speech/云 API 直连），禁止擅自标为 Non-Goal。',
        '## 3. 规模感知 ADR 决策记录（ADR-001 ~ ADR-008）',
        '- Markdown 表：`ADR 编号 | 核心架构决策 | 当前规模落地方案 | 放弃的重方案与理由 | 升档触发量化阈值`。',
        '## 4. 战略 DDD（BC-01~BC-06 1:1 映射）与核心 SQL DDL 数据模型',
        `- 给出以 \`${rt.projectId}/\` 为根目录的模块化单体目录树，严格 1:1 映射 PRD 的真实 BC 编号；`,
        '- 给出核心业务表的 **真实可执行 PostgreSQL DDL（`CREATE TABLE` 代码块）**，至少包含：`sessions`、`messages`、`action_intents`（含 `UNIQUE(tenant_id, idempotency_key)` 与 `expires_at`）、`knowledge_docs`、`embedding_chunks`（`vector` 列 + `tenant_id` 索引）、`tickets`、`eval_runs`、`audit_logs`（append-only）。',
        '## 5. 核心接口契约（REST API + SSE/WS 双工协议 + P13 事务弹窗签名契约）',
        '- 明确关键接口方法与路径（如 `POST /api/v1/sessions/:id/messages:stream`、`POST /api/v1/actions/:intentId/confirm`、`WS /ws/workbench`、`POST /api/v1/admin/knowledge/publish` 等）及请求/响应核心 JSON 字段；',
        '- 写透 **P13 对话式事务动作（L0/L1/L2）** 的 `ActionIntent` 6 态机（`pending → verifying → completed_locked | failed_retry | cancelled | expired`）、HMAC 签名校验、防重放 nonce、幂等锁与 CAP-27 坐席代客退款双重审批。',
        '## 6. 核心业务链路时序图（至少 3 张标准 Mermaid `sequenceDiagram`）',
        '- 必须输出 3 个合法的 ```` ```mermaid ```` `sequenceDiagram` 代码块：① 同步快路径 RAG 流式问答与语义缓存/降级时序；② P13 L2 确认支付/退款弹窗挂起→二次鉴权→幂等锁定→审计回流时序；③ 客户高危拦截/转人工→生成交接包→WS 推送坐席接入双工回复时序。',
        '## 7. 同步快路径延迟账本（P50/P95 ≤780ms）、三级降级链与容量成本算账',
        '- 逐跳 ms 预算加总表 + 3 级降级熔断表（含探活回切与降级免计费规则）+ 单会话 Token/检索成本 ≤¥0.15 的公式算账。',
        '## 8. 安全合规、可观测与部署运维拓扑',
        '- DAO 层 `tenant_id` 强制注入防水平越权（IDOR）、PII 入模脱敏、Prompt 注入隔离、统一 `X-Trace-ID` 全链路回放、离线评测红线门禁与单容器/Compose MVP 部署拓扑。',
      ].filter(Boolean).join('\n')

      const beat2 = await runNativeAgentLoop({
        connection: rt.engConnection,
        systemPrompt: `你是首席系统架构师 ${rt.engMemberName}，正在为「${projName}」输出正式的 8 章节《技术架构设计定稿（SDD + ADR）》。必须包含真实技术栈表、真实 SQL DDL、具体 /api/v1 路径、3 张合法 Mermaid sequenceDiagram、量化延迟账本与 P13 事务安全契约；严禁把 Bench Vault 写进项目名或目录名，严禁擅自砍掉已锁定的 V1 能力。`,
        userPrompt: adrPrompt,
        disableTools: true,
        maxSteps: 1,
      })

      const adrText = beat2.answer.trim()
      this.#store.postProjectNote(rt.projectId, `__AGENT__:adr:${rt.engMemberName} 已完成 8 章节技术架构定稿与 ADR（${scaleLabel}）\n${adrText.slice(0, 1800)}\n\n完整 8 章节 SDD + DDL + 时序图请点 Stage 3 **「🏛️ 阅读架构定稿 (SDD+ADR)」**。`, rt.engMemberId)

      if (rt.issueId) {
        try {
          this.#store.saveStageArtifact(rt.projectId, rt.issueId, {
            stageId: '02-adr',
            title: `Stage 3 · 技术架构设计定稿与规模感知 ADR (${rt.profile.scaleTier.toUpperCase()})`,
            path: 'docs/02-adr.md',
            kind: 'design',
            content: `# ${projName} · 技术架构设计定稿（SDD + 规模感知 ADR）\n\n- 规模档位：${scaleLabel}（${rt.profile.qpsHint}）\n- 特邀架构专家团（${rt.specialists.length} 位）：${specListText}\n\n## 一、架构专家红队 5 维对抗质询\n\n${attackMd}\n\n## 二、${rt.engMemberName} 正式技术架构定稿（8 章节 SDD + ADR）\n\n${adrText}\n`,
            checkStatus: 'passed',
            checkDetail: `已完成 ${rt.specialists.length} 位架构专家红队会审（${highCnt} 高危）与 8 章节正式架构定稿（SDD+DDL+时序图+ADR）`,
          })
        } catch { /* non-fatal */ }
      }

      // Beat 3: Automatically generate High-Density Interactive 5-Layer Commercial Architecture Panorama (02-architecture.html)
      try {
        this.#setPresence(rt.engEmployeeId, `8 章节架构定稿已落盘，正在绘制高密度 5 层可点击钻取商用架构全景图…`, rt.projectId)
        const panoTitle = `${projName} · 研发级四视图架构实现蓝图 (${rt.profile.scaleTier.toUpperCase()})`
        const panoPrompt = [
          `你是首席系统架构师，请直接输出一份【单文件自包含、直接对标研发编码实现的四视图工程架构蓝图 HTML】（零外部 CDN、零图片外链、零 alert/confirm）。`,
          `【绝对命名红线】页面主标题必须为「${projName} · 研发级架构实现蓝图」，严禁出现「Bench」或「Bench Vault」字样！`,
          rt.engPersonaBlock ? `\n${rt.engPersonaBlock}\n` : '',
          rt.scalePrompt,
          archChoicesPrompt,
          formatArchitecturePanoramaPrompt(),
          dddMappingBlock ? `\n${dddMappingBlock}` : '',
          archCapsBlock,
          `\n【刚落盘的 8 章节架构定稿（必须 100% 对齐其语言、框架、目录、API、DDL 与部署方式！）】\n${adrText.slice(0, 7500)}`,
          '\n【硬性交付要求】',
          '1. 顶部清晰标明本项目统一技术栈（语言/前后端框架/数据库/向量/缓存/实时协议/部署），并提供 4 个真实可切换视图：`🏗️ 系统架构与技术栈`、`🔀 核心工程流程推演`、`🗄️ 数据模型 DDL 与代码仓`、`🚀 部署拓扑与升档演进`；',
          '2. View 1 每张模块卡直接标出**实现技术栈 + 代码目录 + 核心 API/表名**，点击滑出右侧研发抽屉（入口文件、请求/响应 JSON、SQL 表、ms 预算、降级策略、ADR 编号）；',
          '3. View 2 提供至少 3 条可点击步进的工程链路图，点任意步骤节点展示该步真实伪代码/SQL/HTTP 载荷；',
          '4. View 3 展示核心表 ER 与可执行 PostgreSQL DDL + 代码仓目录树；View 4 展示容器拓扑与 MVP→Growth→Enterprise 演进对比；',
          '5. 确保 `</script></body></html>` 完整闭合且内联 JS 100% 零语法错误！直接输出完整 HTML。',
        ].filter(Boolean).join('\n')
        let pRes = await runNativeAgentLoop({
          connection: { ...rt.engConnection, thinking: false, toolProfile: 'readonly' },
          systemPrompt: `你是首席系统架构师与信息图可视化专家，正在为「${projName}」绘制 5 层可点击钻取商用架构全景图。严禁出现 Bench Vault 字样，钻取抽屉必须带真实 API 路径、表名、ms 预算与 ADR 编号。直接返回完整闭合的 <!doctype html> 代码。`,
          userPrompt: panoPrompt,
          disableTools: true,
          maxSteps: 1,
        })
        let pHtml = extractHtmlDocument(pRes.answer)
        let pCheck = validatePrototypeHtml(pHtml)
        if (!pCheck.ok) {
          pRes = await runNativeAgentLoop({
            connection: { ...rt.engConnection, thinking: false, toolProfile: 'readonly' },
            systemPrompt: `请输出紧凑（≤450行）、完整闭合 </html>、零语法错且钻取抽屉带真实 API/表名/ADR 的「${projName}」5 层架构全景图 HTML。`,
            userPrompt: `${panoPrompt}\n\n【修复要求】上一版失败原因：${pCheck.reason}。请精简 CSS 确保完整闭合且 JS 零语法错！`,
            disableTools: true,
            maxSteps: 1,
          })
          pHtml = extractHtmlDocument(pRes.answer)
          pCheck = validatePrototypeHtml(pHtml)
        }
        if (pHtml && pCheck.ok) {
          const savedPano = this.#store.saveUIPrototype({
            projectId: rt.projectId,
            employeeId: rt.engEmployeeId,
            themeId: 'arch-panorama',
            title: panoTitle,
            summary: `规模档位 ${scaleLabel} · 5 层商用架构 + 同步快路径 <800ms + P13 事务弹窗 + IM 双工 + 离线评测治理`,
            html: pHtml,
          })
          if (rt.issueId) {
            this.#store.saveStageArtifact(rt.projectId, rt.issueId, {
              stageId: '02-architecture',
              title: `商业级架构全景图 · ${panoTitle}`,
              path: 'docs/02-architecture.html',
              kind: 'design',
              content: `<!-- prototype-id: ${savedPano.id} -->\n类型：商业级可交互 5 层架构全景图 (arch-panorama)\n\n可在 Bench 预览器中切换 5 条架构路径高亮（全景 / 同步快路径 / P13 事务弹窗 / IM 双工转人工 / 离线治理），点击任意模块钻取真实 API 路径、核心数据表、ms 延迟预算、降级策略与对应 ADR。\n`,
              checkStatus: 'passed',
              checkDetail: `已由 ${rt.engMemberName} 自动生成高密度 5 层商用架构全景图（${Math.round(pHtml.length / 1024 * 10) / 10} KB）`,
            })
          }
          this.#emit({ type: 'prototype_created', projectId: rt.projectId, employeeId: rt.engEmployeeId, prototypeId: savedPano.id })
        }
      } catch { /* keep 02-adr even if beat 3 fails */ }

      this.#store.finishRedTeamSession(rt.id, {
        ok: true,
        findings,
        attackSummary: attackMd,
        adrResponse: adrText,
        projectId: rt.projectId,
        targetKind: rt.targetKind,
      })
      this.#emit({ type: 'redteam_done', projectId: rt.projectId, sessionId: rt.id, ok: true, highCount: highCnt, targetKind: rt.targetKind })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.#store.finishRedTeamSession(rt.id, {
        ok: false,
        attackSummary: `${isProductBoard ? '产品评审' : '架构红队会审'}失败：${detail.slice(0, 300)}`,
        adrResponse: '',
        projectId: rt.projectId,
        targetKind: rt.targetKind,
      })
      this.#emit({ type: 'redteam_done', projectId: rt.projectId, sessionId: rt.id, ok: false, targetKind: rt.targetKind })
    } finally {
      await mcpPool?.closeAll()
      this.#clearPresence(activeEmpId)
    }
  }

  async #executeChatDelegation(
    job: NonNullable<ReturnType<TeamStore['claimReply']>>,
    delegation: ParsedDelegation,
  ): Promise<{ note: string; action?: ChatAction } | null> {
    const targetProjectId = delegation.projectId || job.projectId || null
    const policy = this.#store.getEmployeePolicy(job.employeeId)
    const empName = String(job.driver?.name ?? '该员工')
    const actionLabels: Record<ParsedDelegation['action'], string> = {
      build_prototype: `生成交互原型「${delegation.title || '产品原型'}」`,
      build_architecture: `生成商业级交互架构全景图「${delegation.title || '系统总体架构'}」`,
      revise_proposal: `修订项目 ${targetProjectId || ''} 的待审提案`,
      align_reviews: `发起项目 ${targetProjectId || ''} 的团队评审对齐`,
    }
    if (policy.autonomyLevel === 'intern') {
      return {
        note: `🛡️ **信任等级拦截（当前：L1 实习生 · 仅建议）**：${empName} 已拟好执行方案（${actionLabels[delegation.action]}），但当前权限不允许自动落盘或改动项目状态。请确认后手动触发，或在「成长履历」将其升级为「L2 正式搭档 / L3 核心骨干」。`,
        action: targetProjectId
          ? { type: 'open_project', label: '进入项目手动确认 ↗', payload: { projectId: targetProjectId } }
          : undefined,
      }
    }
    const autonomyTag = policy.autonomyLevel === 'principal' ? '⚡ 核心骨干自主执行 · ' : ''
    if (delegation.action === 'build_prototype' && job.nativeConnection) {
      const title = delegation.title || '高保真可交互产品原型'
      const brief = delegation.brief || job.question
      const preset = resolveDesignPreset(delegation.themeId, `${title} ${brief}`)
      this.#setPresence(job.employeeId, `正在生成可交互 HTML 原型：${title}…`, targetProjectId)
      const personaBlock = this.#store.renderEmployeePersonaPrompt(job.employeeId)
      let prdExcerpt = ''
      if (targetProjectId) {
        try {
          const arts = this.#store.board(targetProjectId).artifacts
          const prd = arts.find(a => a.stage_id === '01-prd')
          if (prd?.content) prdExcerpt = String(prd.content).slice(0, 6000)
        } catch { /* project may not exist */ }
      }
      const protoPrompt = [
        `你是 Bench 工作室的资深 UI/UX 设计师，请直接输出一份【单文件自包含、可在浏览器直接点开试玩的高保真交互原型 HTML】（零外部 CDN、零图片外链、零 alert/confirm）。`,
        personaBlock ? `\n${personaBlock}\n` : '',
        formatDesignPresetPrompt(preset),
        `\n【页面布局骨架参考】\n${PAGE_LAYOUT_BLUEPRINTS.map(x => '- ' + x).join('\n')}`,
        prdExcerpt ? `\n【关联项目 PRD 节选】\n${prdExcerpt}` : '',
        `\n【本次原型需求】\n标题：${title}\n具体要求：${brief}`,
        '\n【硬性交付要求】',
        '1. 输出完整可独立运行的 `<!doctype html>` 文档，内联 `<style>` 和 `<script>`，所有颜色严格使用 `:root` CSS 变量；',
        '2. 顶部自带**多端切换条 + 状态体验条**：必须覆盖 **① 前台用户端**、**② 业务/坐席协同工作台**、**③ 运营管理后台（含知识/内容管理、评测门禁或核心数据指标与策略配置）**，并支持一键切换 `正常态` / `空态` / `低置信或异常态`；',
        '3. 关键交互必须真可点击（如前台发送消息/触发转人工、工作台采纳/改写草稿或变更状态、运营后台导入/审核放行/切换策略开关并给出即时页内反馈）；',
        '4. 必须同时兼容桌面 1280px 与手机 375px（`@media (max-width: 520px)` 下响应式折叠且无横向溢出）；',
        '5. **严格控制体量在 420 行 / 18 KB 以内**（CSS 紧凑单行规则、精简重复数据），确保 `</script></body></html>` 完整闭合且 JS 零语法错误，严禁因过长被截断！',
        '6. 直接输出 HTML 代码，不要输出冗长解说。',
      ].filter(Boolean).join('\n')
      let res = await runNativeAgentLoop({
        connection: { ...job.nativeConnection, thinking: false, toolProfile: 'readonly' },
        systemPrompt: '你是顶级产品 UI 设计师与前端原型师，擅长用紧凑精炼的纯 HTML/CSS/JS（<16KB）打造克制高审、真可点击试玩的双端交互原型。直接返回完整闭合的 <!doctype html> 代码。',
        userPrompt: protoPrompt,
        disableTools: true,
        maxSteps: 1,
      })
      let html = extractHtmlDocument(res.answer)
      let check = validatePrototypeHtml(html)
      if (!check.ok) {
        this.#setPresence(job.employeeId, `检测到原型代码问题（${check.reason}），正在紧凑重绘修复…`, targetProjectId)
        res = await runNativeAgentLoop({
          connection: { ...job.nativeConnection, thinking: false, toolProfile: 'readonly' },
          systemPrompt: '你是资深前端原型师。上一版输出超长导致截断或 JS 语法错，请重新输出一版极其紧凑（≤ 300 行、≤ 14 KB）、CSS 单行压缩、所有按钮与状态切换 100% 可点击且 </script></body></html> 完整闭合的 <!doctype html> 文档。',
          userPrompt: `${protoPrompt}\n\n【重要修复要求】上一版失败原因：${check.reason}。请大幅精简 CSS 空格与模拟数据条数（每列表 3 条即可），确保完整闭合 </html> 且内联 <script> 语法 100% 合法、首屏立即渲染完整数据与交互事件！`,
          disableTools: true,
          maxSteps: 1,
        })
        html = extractHtmlDocument(res.answer)
        check = validatePrototypeHtml(html)
      }
      const saved = this.#store.saveUIPrototype({
        projectId: targetProjectId,
        employeeId: job.employeeId,
        themeId: preset.id,
        title,
        summary: `主题：${preset.name} · ${brief.slice(0, 140)}`,
        html,
      })
      if (targetProjectId) {
        try {
          const bd = this.#store.board(targetProjectId)
          const issueId = bd.issues[0]?.id
          if (issueId) {
            this.#store.saveStageArtifact(targetProjectId, String(issueId), {
              stageId: '01-prototype',
              title: `UI 交互原型 · ${title}`,
              path: 'docs/01-prototype.html',
              kind: 'prototype',
              content: `<!-- prototype-id: ${saved.id} -->\n主题预设：${preset.name} (${preset.id})\n\n可在 Bench 原型预览器中直接试玩桌面 1280px 与手机 375px 双端交互。\n`,
              checkStatus: 'passed',
              checkDetail: `已由 UI 设计师生成可交互原型（${Math.round(html.length / 1024 * 10) / 10} KB · ${preset.id}）`,
            })
          }
        } catch { /* non-fatal */ }
      }
      this.#emit({ type: 'prototype_created', projectId: targetProjectId, employeeId: job.employeeId, prototypeId: saved.id })
      return {
        note: `🎨 ${autonomyTag}已为你生成可点击试玩的交互原型「**${saved.title}**」（预制主题：\`${preset.name}\` · 支持桌面 1280px / 手机 375px 切换）`,
        action: { type: 'open_prototype', label: '🎨 打开交互原型试玩（1280 / 375）', payload: { id: saved.id, title: saved.title } },
      }
    }

    if (delegation.action === 'build_architecture' && job.nativeConnection) {
      const title = delegation.title || '商业级系统总体架构全景图'
      const brief = delegation.brief || job.question
      this.#setPresence(job.employeeId, `正在绘制可交互架构全景图：${title}…`, targetProjectId)
      const personaBlock = this.#store.renderEmployeePersonaPrompt(job.employeeId)
      let prdExcerpt = ''
      let scalePrompt = ''
      if (targetProjectId) {
        try {
          scalePrompt = formatScaleProfilePrompt(this.#store.getProjectArchitectureProfile(targetProjectId))
          const bd = this.#store.board(targetProjectId)
          const arts = bd.artifacts
          const prd = arts.find(a => a.stage_id === '01-prd')
          const prodRev = arts.find(a => a.stage_id === '01-product-review')
          const adr = arts.find(a => a.stage_id === '02-adr')
          const des = arts.find(a => a.stage_id === '02-design')
          let dddMappingBlock = ''
          const latestProp = bd.proposals.find(p => p.status === 'pending' || p.status === 'approved') ?? bd.proposals[0]
          if (latestProp?.content) {
            try {
              const specObj = JSON.parse(String(latestProp.content)) as { domainModel?: { boundedContexts?: { id?: string; name?: string; subdomain?: string; responsibility?: string; aggregates?: string[] }[]; contextMap?: { upstream?: string; downstream?: string; pattern?: string; contract?: string }[] } }
              const bcs = specObj.domainModel?.boundedContexts ?? []
              if (bcs.length) {
                dddMappingBlock = [
                  '【PRD 战略 DDD 限界上下文（必须 1:1 映射进架构图 L3 核心业务领域层，严禁自行另起炉灶或拆乱分层！）】',
                  ...bcs.map(bc => `- [${bc.subdomain ?? 'core'}] ${bc.id ?? ''} ${bc.name ?? ''}：${bc.responsibility ?? ''}（聚合根：${(bc.aggregates ?? []).join('、') || '-'}）`),
                  ...(specObj.domainModel?.contextMap ?? []).map(cm => `  · 集成契约：${cm.upstream} →(${cm.pattern})→ ${cm.downstream}：${cm.contract}`),
                ].join('\n')
              }
            } catch { /* ignore */ }
          }
          prdExcerpt = [
            dddMappingBlock,
            prd?.content ? `### PRD 节选\n${String(prd.content).slice(0, 3200)}` : '',
            prodRev?.content ? `### Gate 1 产品范围拍板\n${String(prodRev.content).slice(0, 2200)}` : '',
            adr?.content ? `### Gate 2 规模感知 ADR\n${String(adr.content).slice(0, 2200)}` : '',
            des?.content ? `### 架构设计节选\n${String(des.content).slice(0, 1800)}` : '',
          ].filter(Boolean).join('\n\n')
        } catch { /* project may not exist */ }
      }
      const archPrompt = [
        '你是 Bench 工作室的首席系统架构师，请直接输出一份【单文件自包含、可在浏览器点击任意模块钻取细节的商业级系统架构全景图 HTML】（零外部 CDN、零图片外链、零 alert/confirm）。',
        personaBlock ? `\n${personaBlock}\n` : '',
        scalePrompt ? `\n${scalePrompt}\n` : '',
        formatArchitecturePanoramaPrompt(),
        prdExcerpt ? `\n【关联项目 PRD / 设计节选】\n${prdExcerpt}` : '',
        `\n【本次架构全景图需求】\n标题：${title}\n具体要求：${brief}`,
        '\n【硬性交付要求】',
        '1. 输出完整可独立运行的 `<!doctype html>` 文档，内联 `<style>` 和 `<script>`，严格按「左安全合规贯穿轨 | 中央严格自上而下 5 层（L1 触点工作台 → L2 接入网关 → L3 业务领域服务 → L4 AI/RAG引擎[左在线快路径|右离线治理] → L5 多租户数据底座，层间带 ↓ 调用流向与耗时条）| 右可观测运维贯穿轨」绘制，严禁跨层重复节点或混入非本项目行业的无关模块（如 IoT/直播间）；',
        '2. **必须具备真实交互性**：顶部路径高亮切换按钮（`全景架构` / `同步快路径` / `离线与异步治理`）可真实高亮对应模块并淡化非相关模块；点击任意等宽模块卡片可在右侧滑出「架构钻取抽屉」，展示该模块的所属分层、职责、接口/事件契约、延迟/SLA 预算、降级策略与对应原语；',
        '3. **严格控制体量在 380 行 / 17 KB 以内**（CSS 紧凑单行、钻取详情用紧凑 JSON 字典驱动），确保 `</script></body></html>` 完整闭合且 JS 零语法错误，严禁被截断！',
        '4. 直接输出 HTML 代码，不要输出冗长解说。',
      ].filter(Boolean).join('\n')
      let res = await runNativeAgentLoop({
        connection: { ...job.nativeConnection, thinking: false, toolProfile: 'readonly' },
        systemPrompt: '你是首席系统架构师与信息图可视化专家，擅长用紧凑纯 HTML/CSS/JS（<16KB）输出商业级可点击钻取的全景架构图。直接返回完整闭合的 <!doctype html> 代码。',
        userPrompt: archPrompt,
        disableTools: true,
        maxSteps: 1,
      })
      let html = extractHtmlDocument(res.answer)
      let check = validatePrototypeHtml(html)
      if (!check.ok) {
        this.#setPresence(job.employeeId, `检测到架构图代码问题（${check.reason}），正在紧凑重绘修复…`, targetProjectId)
        res = await runNativeAgentLoop({
          connection: { ...job.nativeConnection, thinking: false, toolProfile: 'readonly' },
          systemPrompt: '你是首席架构师与前端工程师。上一版输出超长导致截断或 JS 语法错，请重新输出一版极其紧凑（≤ 300 行、≤ 14 KB）、CSS 单行压缩、所有模块可点击钻取且 </script></body></html> 完整闭合的 <!doctype html> 架构全景图。',
          userPrompt: `${archPrompt}\n\n【重要修复要求】上一版失败原因：${check.reason}。请大幅精简 CSS 空格，用紧凑数据对象渲染模块与钻取抽屉，确保完整闭合 </html> 且内联 <script> 语法 100% 合法！`,
          disableTools: true,
          maxSteps: 1,
        })
        html = extractHtmlDocument(res.answer)
        check = validatePrototypeHtml(html)
      }
      const saved = this.#store.saveUIPrototype({
        projectId: targetProjectId,
        employeeId: job.employeeId,
        themeId: 'arch-panorama',
        title,
        summary: `商业级架构全景图 · ${brief.slice(0, 140)}`,
        html,
      })
      if (targetProjectId) {
        try {
          const bd = this.#store.board(targetProjectId)
          const issueId = bd.issues[0]?.id
          if (issueId) {
            this.#store.saveStageArtifact(targetProjectId, String(issueId), {
              stageId: '02-architecture',
              title: `商业级架构全景图 · ${title}`,
              path: 'docs/02-architecture.html',
              kind: 'design',
              content: `<!-- prototype-id: ${saved.id} -->\n类型：商业级可交互架构全景图 (arch-panorama)\n\n可在 Bench 预览器中点击任意架构层与模块，钻取接口契约、快慢路径延迟预算与降级策略。\n`,
              checkStatus: check.ok ? 'passed' : 'failed',
              checkDetail: `已由架构师/研发生成可交互架构全景图（${Math.round(html.length / 1024 * 10) / 10} KB · arch-panorama）`,
            })
          }
        } catch { /* non-fatal */ }
      }
      this.#emit({ type: 'prototype_created', projectId: targetProjectId, employeeId: job.employeeId, prototypeId: saved.id })
      return {
        note: `🏛️ ${autonomyTag}已为你生成可点击钻取的商业级架构全景图「**${saved.title}**」（三栏贯穿布局 · 支持快/慢路径高亮与模块详情钻取）`,
        action: { type: 'open_prototype', label: '🏛️ 打开可交互架构全景图（点击钻取）', payload: { id: saved.id, title: saved.title } },
      }
    }

    if (delegation.action === 'revise_proposal' && targetProjectId) {
      const bd = this.#store.board(targetProjectId)
      const pendingProp = bd.proposals.find(p => p.status === 'pending')
      if (!pendingProp) return { note: `⚠️ 项目 \`${targetProjectId}\` 当前没有待确认的方案可修订。` }
      const rev = this.#store.dispatch(targetProjectId, 'reviseProposal', `dm-revise-${randomUUID()}`, {
        id: pendingProp.id,
        includePeerReviews: true,
        feedback: delegation.feedback || job.question,
      }) as { nextOrdinal: number; findingsCount: number }
      return {
        note: `🚀 ${autonomyTag}已直接为项目「**${bd.project.name}**」发起 **提案 v${rev.nextOrdinal}** 修订（自动吸收 ${rev.findingsCount} 条同行评审与你的补充意见）`,
        action: { type: 'open_project', label: '进入项目群跟进 ↗', payload: { projectId: targetProjectId } },
      }
    }

    if (delegation.action === 'align_reviews' && targetProjectId) {
      const bd = this.#store.board(targetProjectId)
      const pendingProp = bd.proposals.find(p => p.status === 'pending')
      if (!pendingProp) return { note: `⚠️ 项目 \`${targetProjectId}\` 当前没有待审方案。` }
      const autoRevise = policy.autonomyLevel === 'principal'
      const aligned = this.#store.enqueueReviewAlignment(targetProjectId, String(pendingProp.id), { autoRevise, force: true })
      if (!aligned) return { note: `⚠️ 项目 \`${targetProjectId}\` 暂无评审意见可对齐。` }
      return {
        note: `🤝 ${autonomyTag}已触发 **${aligned.toMemberName}** 在项目「**${bd.project.name}**」群聊里发起团队评审对齐${autoRevise ? '（核心骨干权限：对齐后可自动衔接下一版修订）' : ''}`,
        action: { type: 'open_project', label: '进入项目群查看对齐 ↗', payload: { projectId: targetProjectId } },
      }
    }
    return null
  }

  async #reply(job:NonNullable<ReturnType<TeamStore['claimReply']>>) {
    const replyAc = new AbortController()
    this.#replyAborts.set(job.id, replyAc)
    this.#setPresence(job.employeeId, job.projectId ? '正在群聊中回复并查阅资料…' : '正在私聊中回复并查阅资料…', job.projectId)
    try {
      let rawAnswer: string
      if (job.nativeConnection) {
        const repos = job.projectId ? this.#store.listRepositories(job.projectId) : []
        const primaryRepo = repos[0]?.directory && existsSync(repos[0].directory) ? repos[0].directory : undefined
        const empPolicy = this.#store.getEmployeePolicy(job.employeeId)
        const mcpConfigs = this.#store.resolveMCPServersForEmployee(job.employeeId)
        const mcpPool = mcpConfigs.length ? new MCPPool() : undefined
        if (mcpPool) {
          await mcpPool.connectAll(mcpConfigs, primaryRepo ?? this.#directory)
        }
        try {
          const res = await runNativeAgentLoop({
            connection: { ...job.nativeConnection, thinking: false, toolProfile: 'readonly' },
            systemPrompt: `你是 Bench 的专属 Person Agent 数字员工，有自己的专业风格、专属知识库与跨项目记忆。${empPolicy.webAccess ? '需要核实外部资料或读仓库代码时可直接调用只读工具（web_search / web_fetch / find_files / read_file）' : '当前处于离线权限模式，仅可查阅本地仓库与内部资料（不可联网）'}，然后给出简洁、有观点、可执行的中文回复。`,
            userPrompt: job.prompt,
            workspace: primaryRepo,
            mcpPool,
            allowWebFetch: empPolicy.webAccess,
            maxSteps: 6,
            signal: replyAc.signal,
            onDelta: delta => {
              if (!replyAc.signal.aborted && delta.kind === 'text') {
                this.#emit({ type: 'reply_delta', projectId: job.projectId, messageId: job.id, chunk: delta.chunk })
              }
            },
          })
          rawAnswer = res.answer
        } finally {
          await mcpPool?.closeAll()
        }
      } else {
        rawAnswer=await this.#generate(job.id,job.driver,job.model,job.prompt,join(this.#directory,'chats',job.id))
      }
      if (replyAc.signal.aborted) return
      const memParsed = parseChatMemories(rawAnswer)
      const handoffParsed = parseChatHandoff(memParsed.text)
      const delegateParsed = parseChatDelegation(handoffParsed.text)
      const parsed = parseChatActions(delegateParsed.text)
      let finalText = parsed.text
      const actions = [...parsed.actions]
      if (delegateParsed.delegation) {
        try {
          const delegated = await this.#executeChatDelegation(job, delegateParsed.delegation)
          if (delegated) {
            finalText = `${finalText}\n\n${delegated.note}`
            if (delegated.action) actions.unshift(delegated.action)
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          finalText = `${finalText}\n\n⚠️ 委派执行失败：${msg.slice(0, 200)}`
        }
      }
      const savedTitles: string[] = []
      const savedOwnerTitles: string[] = []
      if (memParsed.memories.length) {
        for (const mem of memParsed.memories) {
          try {
            if (mem.scope === 'owner') {
              const cat = mem.category ?? (job.roleId === 'design' || mem.kind === 'style' ? 'aesthetic'
                : job.roleId === 'engineering' || job.roleId === 'qa' ? 'engineering'
                  : job.roleId === 'product' ? 'product' : 'communication')
              this.#store.saveOwnerPreference({
                category: cat,
                title: mem.title,
                body: mem.body,
                source: `对话沉淀（${job.driver?.name || '员工'}）`,
                pinned: true,
              })
              savedOwnerTitles.push(mem.title)
            } else if (job.employeeId) {
              this.#store.saveEmployeeMemory(job.employeeId, { ...mem, sourceProjectId: job.projectId })
              savedTitles.push(mem.title)
            }
          } catch { /* ignore individual memory failure */ }
        }
        if (savedOwnerTitles.length) {
          finalText = `${finalText}\n\n👑 已写入老板全局偏好（全员同步生效）：${savedOwnerTitles.map(t => `「${t}」`).join('、')}`
          this.#emit({ type: 'employee_memory', projectId: job.projectId, employeeId: job.employeeId, titles: savedOwnerTitles, scope: 'owner' })
        }
        if (savedTitles.length) {
          finalText = `${finalText}\n\n🧠 已写入个人跨项目记忆：${savedTitles.map(t => `「${t}」`).join('、')}`
          this.#emit({ type: 'employee_memory', projectId: job.projectId, employeeId: job.employeeId, titles: savedTitles })
        }
      }
      if (job.projectId && handoffParsed.handoff) {
        const queued = this.#store.enqueueChatHandoff(job.projectId, {
          fromMemberId: job.memberId,
          toNameOrId: handoffParsed.handoff.to,
          parentMessageId: job.id,
          message: handoffParsed.handoff.message,
          depth: 1,
        })
        if (queued) {
          finalText = `${finalText}\n\n↪ 已转交 @${queued.toMemberName} 接力处理`
        }
      }
      if (job.projectId && /预览|启动验收|打开验收|跑起来/.test(job.question) && job.projectState?.hasPreviewableBuild && !actions.some(a => a.type === 'start_preview')) {
        actions.unshift({ type: 'start_preview', label: '▶ 启动本地验收预览' })
      }
      if (job.projectId && job.projectState?.hasPrd && /prd|方案|原型|流程图|配色|色板/i.test(job.question) && !actions.some(a => a.type === 'open_prd')) {
        actions.push({ type: 'open_prd', label: '📄 打开 PRD 与流程图' })
      }
      if (job.projectId && job.projectState?.pendingProposals?.length && /修订|v2|吸收|改一下|重做|评审/i.test(job.question) && !actions.some(a => a.type === 'revise_proposal')) {
        actions.unshift({ type: 'revise_proposal', label: '↻ 吸收评审修订下一版' })
      }
      if (job.projectId && job.projectState?.pendingProposals?.length && !actions.some(a => a.type === 'open_approvals')) {
        actions.push({ type: 'open_approvals', label: '去确认待审方案' })
      }
      this.#store.settleReply(job.id,'done',finalText,actions)
      this.#emit({ type: 'reply_done', projectId: job.projectId, messageId: job.id, state: 'done', text: finalText, actions })
    } catch(error) {
      if (replyAc.signal.aborted) return
      const detail = error instanceof Error?error.message:String(error)
      this.#store.settleReply(job.id,'failed',detail)
      this.#emit({ type: 'reply_done', projectId: job.projectId, messageId: job.id, state: 'failed', text: detail, actions: [] })
    } finally {
      this.#replyAborts.delete(job.id)
      this.#clearPresence(job.employeeId)
    }
  }

  async #integrate(row: Record<string,unknown>) {
    const key = String(row.id)
    const project = String(row.project_id)
    const manifest = parse<ReturnType<TeamStore['releaseArtifacts']>>(row.manifest)
    try {
      const ids = manifest.map(artifact=>artifact.runId)
      const verify = () => {
        if (JSON.stringify(this.#store.releaseArtifacts(project,ids)) !== row.manifest) {
          throw new Error('联调候选已失效')
        }
      }
      verify()
      const command = parse<Command>(row.command)
      const directory = join(this.#directory,'integration',key,randomUUID())
      mkdirSync(directory,{recursive:true,mode:0o700})
      const candidates = manifest.map((artifact,index) => {
        const snapshot = this.#store.assertCurrent(this.#store.run(project,artifact.runId))
        const workspace = worktree(snapshot,join(directory,`repo-${index}`),artifact.commit)
        verifyDiff(snapshot,workspace,artifact.commit)
        return {...artifact,workspace}
      })
      const main = candidates.find(row=>row.repoId===command.repoId)
      if (!main) throw new Error('联调命令关联工程缺失')
      const env = { ...environment('',directory), HARNESS_CANDIDATES_JSON:JSON.stringify(candidates),
        HARNESS_TEST_DATA_DIR:directory,HARNESS_TEST_PORT:'0' }
      const execution = startProcess(command.executable,command.args,scoped(main.workspace,command.directory),env,command.timeout,()=>{})
      this.#running.set(key,execution)
      execution.child.stdin.end()
      const outcome = await execution.done
      if (outcome.code!==0 || (execution.child.pid && processExists(execution.child.pid))) {
        throw new Error(`联调失败或退出未确认\n${outcome.output}`)
      }
      for (const candidate of candidates) {
        if (readGit(candidate.workspace,'rev-parse','HEAD') !== candidate.commit ||
          readGit(candidate.workspace,'status','--porcelain=v1','--untracked-files=no')) throw new Error('联调期间候选发生变化')
      }
      verify()
      this.#store.finishIntegration(key,true,outcome.output || '登记命令正常退出')
    } catch (error) {
      this.#store.finishIntegration(key,false,error instanceof Error ? error.message : String(error))
    } finally {
      this.#running.delete(key)
    }
  }

  #export(bundle: Record<string,unknown>) {
    const key = String(bundle.id)
    try {
      const projectId = String(bundle.project_id)
      const manifest = parse<{ artifacts: ReturnType<TeamStore['releaseArtifacts']> }>(bundle.manifest)
      this.#store.validateRelease(projectId,bundle.manifest)
      const patches = manifest.artifacts.map(artifact => {
        const run = this.#store.run(projectId,artifact.runId)
        if (!run.workspace) throw new Error('候选工作区不存在')
        const patch = gitPatch(run.workspace,artifact.baseline,artifact.commit)
        if (sha(patch) !== artifact.digest) throw new Error('候选摘要不符')
        const decoded = patch.toString('utf8')
        const utf8 = Buffer.from(decoded).equals(patch)
        return {repoId:artifact.repoId,encoding:utf8 ? 'utf8' : 'base64',patch:utf8 ? decoded : patch.toString('base64')}
      })
      const destination = realpathSync(String(bundle.destination))
      const name = `harness-release-${key}.json`
      const final = join(resolve(destination),name)
      const temporary = join(destination,`.${name}.${randomUUID()}.pending`)
      const payload = JSON.stringify({ manifest,digest:bundle.digest,patches },null,2) + '\n'
      try {
        if (readFileSync(final,'utf8') !== payload) throw new Error('发布包目标已有不同内容')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        writeFileSync(temporary,payload,{flag:'wx',mode:0o600,flush:true})
        try { linkSync(temporary,final) }
        finally { rmSync(temporary,{force:true}) }
      }
      this.#store.finishExport(key,JSON.stringify({path:final,sha256:sha(payload),name:basename(final)}),true)
    } catch (error) {
      this.#store.finishExport(key,error instanceof Error ? error.message : String(error),false)
    }
  }
}
