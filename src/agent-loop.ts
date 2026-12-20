import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { relativePath } from './contracts.ts'
import type { Command } from './contracts.ts'
import { warnNonFatal } from './safe-utils.ts'
import {
  detectHostOSInfo,
  findFilesGlob,
  resolveContainedPath,
  safeDeleteFile,
  safeMoveFile,
  safeWebFetch,
  safeWebSearch,
  validateShellCommand,
  workspaceGitDiff,
  workspaceGitStatus,
} from './os-tools.ts'
import type { MCPPool } from './mcp-client.ts'
import { enrichCatalog } from './model-tiers.ts'
import type { ModelBenchmark, ModelCatalogEntry } from './model-tiers.ts'
import { loadSkillByName, listSkillSummaries } from './skills-loader.ts'
import { runLocalBrowserScenario } from './quality-gates.ts'
import type { BrowserActionStep } from './quality-gates.ts'
import { runPostEditDiagnostics } from './brownfield.ts'
import { executeWorkspaceHooks } from './hooks.ts'
import { buildRepoMap } from './repo-map.ts'

export type ModelProtocol = 'openai' | 'anthropic' | 'ollama'
export type ToolProfile = 'readonly' | 'scoped_write' | 'qa_verify'
export type ExecutionPermissionMode = 'plan' | 'ask' | 'auto'

export type NativeConnection = {
  id: string
  name: string
  protocol: ModelProtocol
  baseUrl: string
  credentialEnv: string
  model: string
  thinking: boolean
  toolProfile: ToolProfile
}

export type UpstreamRepo = {
  repoId: string
  taskTitle: string
  commit: string
  directory: string
}

export type StreamDelta = {
  kind: 'text' | 'reasoning' | 'shell'
  chunk: string
  step: number
}

export type TodoItem = {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'done' | 'failed'
}

export type LLMCallKind = 'real_remote_llm' | 'local_ollama' | 'loopback_or_mock'

export type LLMAttestation = {
  callKind: LLMCallKind
  isMockOrLoopback: boolean
  endpointHost: string
  protocol: ModelProtocol
  requestedModel: string
  returnedModel: string
  httpCalls: number
  promptTokens: number
  completionTokens: number
  cachedInputTokens?: number
  cacheCreationTokens?: number
  cacheHitRate?: number
  estimatedCostUsd?: number
  parallelToolBatches?: number
  parallelToolCalls?: number
  totalTokens: number
  elapsedMs: number
  quotaStepDownCount: number
  sampleRequestId?: string
  warning?: string
  callFailed?: boolean
  quotaExhausted?: boolean
  remainingBalance?: string
  requiredPreDeduct?: string
  noMockFallback?: boolean
}

export const PARALLEL_READONLY_TOOLS = new Set<string>([
  'read_file',
  'list_files',
  'find_files',
  'grep_search',
  'repo_map',
  'git_status',
  'git_diff',
  'os_info',
  'load_skill',
  'web_fetch',
  'web_search',
])

/**
 * Transparent public-rate cost estimate (USD per 1M tokens) for observability dashboards.
 * Local Ollama / loopback connections report $0.
 */
export function estimateRunCostUsd(
  model: string,
  usage: {
    promptTokens?: number
    completionTokens?: number
    cachedInputTokens?: number
    totalTokens?: number
    callKind?: LLMCallKind
  },
): number {
  if (usage.callKind === 'local_ollama' || usage.callKind === 'loopback_or_mock') return 0
  const m = String(model || '').toLowerCase()
  const prompt = Math.max(0, Number(usage.promptTokens ?? 0))
  const completion = Math.max(0, Number(usage.completionTokens ?? 0))
  const total = Math.max(0, Number(usage.totalTokens ?? 0))
  const effPrompt = prompt || Math.round(total * 0.78)
  const effCompletion = completion || Math.max(0, total - effPrompt)
  const cached = Math.min(effPrompt, Math.max(0, Number(usage.cachedInputTokens ?? 0)))
  const uncachedPrompt = Math.max(0, effPrompt - cached)

  // Public USD / 1M token reference rates: [inputUncached, inputCached, output]
  let rates: [number, number, number] = [0.5, 0.1, 1.5]
  if (/deepseek.*flash|v4.*flash/i.test(m)) rates = [0.14, 0.028, 0.42]
  else if (/deepseek.*reasoner|deepseek-r1|deepseek-v4-pro/i.test(m)) rates = [0.55, 0.14, 2.19]
  else if (/deepseek/i.test(m)) rates = [0.27, 0.07, 1.1]
  else if (/claude.*opus/i.test(m)) rates = [15.0, 1.5, 75.0]
  else if (/claude.*sonnet/i.test(m)) rates = [3.0, 0.3, 15.0]
  else if (/claude.*haiku/i.test(m)) rates = [0.8, 0.08, 4.0]
  else if (/gpt-4o-mini|gpt-5-mini|o4-mini/i.test(m)) rates = [0.15, 0.075, 0.6]
  else if (/gpt-4o|gpt-5|o3/i.test(m)) rates = [2.5, 1.25, 10.0]
  else if (/gemini.*flash/i.test(m)) rates = [0.15, 0.0375, 0.6]
  else if (/gemini.*pro/i.test(m)) rates = [1.25, 0.31, 10.0]

  const usd = (uncachedPrompt * rates[0] + cached * rates[1] + effCompletion * rates[2]) / 1_000_000
  return Math.round(usd * 10000) / 10000
}

export async function executeToolCallsBatch<TCall extends { name: string }, TResult>(
  toolCalls: readonly TCall[],
  runOne: (tc: TCall, index: number) => Promise<TResult>,
  options?: {
    onParallelBatch?: (batch: TCall[]) => void
    shouldStopAfter?: (res: TResult) => boolean
    signal?: AbortSignal
  },
): Promise<{ results: { call: TCall; result: TResult }[]; parallelBatches: number; parallelCalls: number }> {
  const results: { call: TCall; result: TResult }[] = []
  let parallelBatches = 0
  let parallelCalls = 0
  let i = 0
  while (i < toolCalls.length) {
    if (options?.signal?.aborted) throw new Error('运行已被中止')
    if (PARALLEL_READONLY_TOOLS.has(toolCalls[i].name)) {
      let end = i
      while (end < toolCalls.length && PARALLEL_READONLY_TOOLS.has(toolCalls[end].name)) end++
      const slice = toolCalls.slice(i, end)
      if (slice.length >= 2) {
        parallelBatches++
        parallelCalls += slice.length
        options?.onParallelBatch?.(slice)
        const settled = await Promise.all(slice.map((tc, offset) => {
          if (options?.signal?.aborted) return Promise.reject(new Error('运行已被中止'))
          return runOne(tc, i + offset)
        }))
        for (let k = 0; k < slice.length; k++) {
          results.push({ call: slice[k], result: settled[k] })
          if (options?.shouldStopAfter?.(settled[k])) return { results, parallelBatches, parallelCalls }
        }
        i = end
        continue
      }
    }
    const tc = toolCalls[i]
    const res = await runOne(tc, i)
    results.push({ call: tc, result: res })
    if (options?.shouldStopAfter?.(res)) return { results, parallelBatches, parallelCalls }
    i++
  }
  return { results, parallelBatches, parallelCalls }
}

export type ToolApprovalDecision = {
  decision: 'approved' | 'approved_session' | 'rejected'
  reason?: string
}

export type AgentLoopOptions = {
  connection: NativeConnection
  systemPrompt: string
  userPrompt: string
  workspace?: string
  home?: string
  allowedPaths?: string[]
  readOnlyAnchors?: string[]
  commands?: Command[]
  upstreamRepos?: UpstreamRepo[]
  mcpPool?: MCPPool
  allowWebFetch?: boolean
  disableTools?: boolean
  permissionMode?: ExecutionPermissionMode
  enableHooks?: boolean
  trustWorkspaceConfig?: boolean
  approvedTrustHash?: string | null
  allowProtectedConfigWrites?: boolean
  maxSteps?: number
  maxContextChars?: number
  signal?: AbortSignal
  onEvent?: (kind: string, body: string) => void
  onDelta?: (delta: StreamDelta) => void
  onTodo?: (todos: TodoItem[]) => void
  onApprovalRequired?: (req: {
    step: number
    toolName: string
    args: Record<string, unknown>
    riskLevel: 'low' | 'medium' | 'high'
    previewDiff: string
  }) => Promise<ToolApprovalDecision>
  onStepCheckpoint?: (info: { step: number; toolName: string; touchedPath?: string }) => Promise<void> | void
  sandboxRunner?: (
    executable: string,
    args: string[],
    cwd: string,
    timeout: number,
    onChunk?: (chunk: string, channel: 'stdout' | 'stderr') => void,
  ) => Promise<{ code: number | null; output: string }>
}

type ToolCall = { id: string; name: string; arguments: Record<string, unknown>; parseError?: string }
type AnthropicThinkingBlock = { type: 'thinking' | 'redacted_thinking'; thinking?: string; signature?: string; data?: string }
type ProviderResponse = {
  text: string
  reasoning?: string
  thinkingBlocks?: AnthropicThinkingBlock[]
  toolCalls: ToolCall[]
  model?: string
  tokens?: number
  promptTokens?: number
  completionTokens?: number
  cachedInputTokens?: number
  cacheCreationTokens?: number
  requestId?: string
  quotaStepDown?: boolean
  finishReason?: string
}

const maxToolOutput = 24000
const maxFileSize = 512 * 1024
const defaultMaxContextChars = 180000

function isLocalHost(hostname: string) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
}

export function classifyConnectionProvenance(conn: {
  protocol: ModelProtocol
  baseUrl: string
  model?: string
  returnedModel?: string
}): {
  callKind: LLMCallKind
  isMockOrLoopback: boolean
  endpointHost: string
  warning?: string
} {
  let endpointHost = conn.baseUrl
  let loopback = false
  try {
    const u = new URL(conn.baseUrl.trim())
    endpointHost = u.host
    loopback = isLocalHost(u.hostname)
  } catch { /* keep raw */ }

  const mName = `${conn.model || ''} ${conn.returnedModel || ''}`
  const isMockName = /(?:^|\s)(?:mock|fake|stub|dummy|test[-_])/i.test(mName)

  if (isMockName || (loopback && conn.protocol !== 'ollama')) {
    return {
      callKind: 'loopback_or_mock',
      isMockOrLoopback: true,
      endpointHost,
      warning: isMockName
        ? `检测到测试/伪造模型标识 (${(conn.returnedModel || conn.model || 'mock').trim()})，非真实大模型调用`
        : `模型端点指向本地回环地址 (${endpointHost}) 且协议非 Ollama，属于本地 Mock / 代理桩调用`,
    }
  }
  if (conn.protocol === 'ollama' || loopback) {
    return {
      callKind: 'local_ollama',
      isMockOrLoopback: false,
      endpointHost,
    }
  }
  return {
    callKind: 'real_remote_llm',
    isMockOrLoopback: false,
    endpointHost,
  }
}

export function validateConnectionUrl(protocol: ModelProtocol, baseUrl: string) {
  const url = new URL(baseUrl.trim())
  if (url.username || url.password || url.search || url.hash) throw new Error('服务地址不能包含凭据或查询参数')
  if (url.protocol === 'https:') return url.href.replace(/\/$/, '')
  if (url.protocol === 'http:' && isLocalHost(url.hostname)) return url.href.replace(/\/$/, '')
  if (protocol === 'ollama' && url.protocol === 'http:' && isLocalHost(url.hostname)) return url.href.replace(/\/$/, '')
  throw new Error('远端服务地址必须使用 HTTPS，仅本机地址允许 HTTP')
}

type ConnectionSecretResolver = (connectionId: string) => string
const secretResolvers = new Set<ConnectionSecretResolver>()

export function registerConnectionSecretResolver(resolver: ConnectionSecretResolver): () => void {
  secretResolvers.add(resolver)
  return () => { secretResolvers.delete(resolver) }
}

function lookupRegisteredSecret(connectionId?: string): string {
  if (!connectionId) return ''
  for (const fn of secretResolvers) {
    try {
      const value = fn(connectionId)
      if (value) return value
    } catch { /* ignore closed/unrelated store */ }
  }
  return ''
}

function resolveOptionalSecret(connection: { id?: string; protocol: ModelProtocol; credentialEnv: string; apiKey?: string }): string {
  if (typeof connection.apiKey === 'string' && connection.apiKey.trim()) return connection.apiKey.trim()
  if (connection.credentialEnv && process.env[connection.credentialEnv]) return process.env[connection.credentialEnv] ?? ''
  const stored = lookupRegisteredSecret(connection.id)
  if (stored) return stored
  return ''
}

function readSecret(connection: { id?: string; protocol: ModelProtocol; credentialEnv: string; apiKey?: string }): string {
  const secret = resolveOptionalSecret(connection)
  if (secret) return secret
  if (connection.protocol === 'ollama') return ''
  if (!connection.credentialEnv) return ''
  throw new Error(`尚未配置 API Key（可在工作台模型连接中本地加密填写，或设置环境变量 ${connection.credentialEnv}）`)
}

function redact(text: string, secret: string) {
  return secret ? text.replaceAll(secret, '[已隐藏]') : text
}

function openAIBase(baseUrl: string, protocol: ModelProtocol) {
  const clean = baseUrl.replace(/\/$/, '')
  if (clean.endsWith('/chat/completions')) return clean.slice(0, -'/chat/completions'.length)
  if (clean.endsWith('/v1')) return clean
  if (protocol === 'ollama') return `${clean}/v1`
  return `${clean}/v1`
}

export async function fetchModelCatalog(connection: {
  id?: string
  protocol: ModelProtocol
  baseUrl: string
  credentialEnv: string
  apiKey?: string
}): Promise<ModelCatalogEntry[]> {
  const baseUrl = validateConnectionUrl(connection.protocol, connection.baseUrl)
  const secret = resolveOptionalSecret(connection)

  if (connection.protocol === 'ollama') {
    const root = baseUrl.replace(/\/v1$/, '')
    const res = await fetch(`${root}/api/tags`, { signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error(`Ollama 模型目录请求失败：HTTP ${res.status}`)
    const data = await res.json() as { models?: { name: string }[] }
    return enrichCatalog((data.models ?? []).map(m => ({ id: m.name })))
  }

  if (connection.protocol === 'anthropic') {
    if (secret) {
      try {
        const res = await fetch(`${baseUrl.replace(/\/v1$/, '')}/v1/models`, {
          headers: { 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
          signal: AbortSignal.timeout(10000),
        })
        if (res.ok) {
          const data = await res.json() as { data?: { id: string }[] }
          if (data.data?.length) return enrichCatalog(data.data.map(m => ({ id: m.id })))
        }
      } catch { /* fall back to curated Anthropic list */ }
    }
    return enrichCatalog([
      { id: 'claude-opus-4-1' },
      { id: 'claude-sonnet-4-5' },
      { id: 'claude-3-7-sonnet-latest' },
      { id: 'claude-3-5-haiku-latest' },
    ])
  }

  // OpenAI-compatible /v1/models
  const headers: Record<string, string> = {}
  if (secret) headers.Authorization = `Bearer ${secret}`
  const endpoint = `${openAIBase(baseUrl, 'openai')}/models`
  const res = await fetch(endpoint, { headers, signal: AbortSignal.timeout(12000) })
  const raw = await res.text()
  if (!res.ok) throw new Error(`模型目录请求失败：HTTP ${res.status} ${redact(raw.slice(0, 200), secret)}`)
  const data = JSON.parse(raw) as { data?: { id: string }[] }
  return enrichCatalog((data.data ?? []).map(m => ({ id: String(m.id) })))
}

export async function benchmarkModelCapability(connection: {
  id?: string
  protocol: ModelProtocol
  baseUrl: string
  credentialEnv: string
  apiKey?: string
}, modelId: string): Promise<ModelBenchmark> {
  const baseUrl = validateConnectionUrl(connection.protocol, connection.baseUrl)
  const started = Date.now()
  let firstDeltaMs = 0
  const pingTool = [{
    name: 'ping_check',
    description: 'Return pong when requested.',
    parameters: {
      type: 'object',
      properties: { echo: { type: 'string' } },
      required: ['echo'],
    },
  }]
  try {
    const resp = await callProvider(
      {
        id: connection.id ?? 'bench',
        name: 'bench',
        protocol: connection.protocol,
        baseUrl,
        credentialEnv: connection.credentialEnv,
        model: modelId,
        thinking: true,
        toolProfile: 'readonly',
      },
      'You are running a capability probe. Call the ping_check tool with echo="ok".',
      [{ role: 'user', content: 'Please call ping_check with echo="ok".' }],
      pingTool,
      AbortSignal.timeout(25000),
      () => { if (!firstDeltaMs) firstDeltaMs = Date.now() - started },
      1,
    )
    const elapsed = Date.now() - started
    const calledTool = resp.toolCalls.some(tc => tc.name === 'ping_check')
    return {
      ok: true,
      ttftMs: firstDeltaMs || elapsed,
      supportsTools: calledTool,
      supportsReasoning: Boolean(resp.reasoning && resp.reasoning.trim().length > 0),
      testedAt: new Date().toISOString(),
    }
  } catch (error) {
    return {
      ok: false,
      ttftMs: Date.now() - started,
      supportsTools: false,
      supportsReasoning: false,
      testedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message.slice(0, 200) : String(error),
    }
  }
}

export async function probeModelConnection(connection: {
  id?: string
  protocol: ModelProtocol
  baseUrl: string
  credentialEnv: string
  apiKey?: string
  defaultModel: string
  thinking?: boolean
}, liveCheck = false) {
  const baseUrl = validateConnectionUrl(connection.protocol, connection.baseUrl)
  const effectiveSecret = resolveOptionalSecret(connection)
  const credentialAvailable = connection.protocol === 'ollama'
    ? true
    : Boolean(effectiveSecret)
  const prov = classifyConnectionProvenance({
    protocol: connection.protocol,
    baseUrl,
    model: connection.defaultModel,
  })
  const result: {
    baseUrl: string
    credentialAvailable: boolean
    reachable: boolean | null
    returnedModel: string | null
    catalogCount: number | null
    error: string | null
    quotaWarning?: string | null
    callKind: LLMCallKind
    isMockOrLoopback: boolean
    checkedAt: string
  } = {
    baseUrl,
    credentialAvailable,
    reachable: null,
    returnedModel: null,
    catalogCount: null,
    error: null,
    quotaWarning: null,
    callKind: prov.callKind,
    isMockOrLoopback: prov.isMockOrLoopback,
    checkedAt: new Date().toISOString(),
  }
  if (!liveCheck || !credentialAvailable) return result
  try {
    const probeConn: NativeConnection & { apiKey?: string } = {
      id: connection.id ?? 'probe',
      name: 'probe',
      protocol: connection.protocol,
      baseUrl,
      credentialEnv: connection.credentialEnv,
      ...(effectiveSecret ? { apiKey: effectiveSecret } : {}),
      model: connection.defaultModel,
      thinking: false,
      toolProfile: 'readonly',
    }
    const response = await callProvider(
      probeConn,
      'Respond with OK.',
      [{ role: 'user', content: 'ping' }],
      [],
      undefined,
      undefined,
    )
    result.reachable = Boolean(response.text.trim() || response.model)
    result.returnedModel = response.model ?? connection.defaultModel
    if (response.quotaStepDown) {
      result.quotaWarning = '账户余额濒临耗尽（标准 8K 预扣费已失败，仅够极短探测响应；长程编码任务将因余额不足被网关拒绝，请及时充值）'
    }
    try {
      const cat = await fetchModelCatalog({
        id: connection.id,
        protocol: connection.protocol,
        baseUrl,
        credentialEnv: connection.credentialEnv,
        ...(effectiveSecret ? { apiKey: effectiveSecret } : {}),
      })
      result.catalogCount = cat.length
    } catch (err) { warnNonFatal('agent-loop:catalog-optional', err) }
  } catch (error) {
    result.reachable = false
    result.error = redact(error instanceof Error ? error.message : String(error), effectiveSecret)
  }
  return result
}

const TOOL_SPECS = [
  {
    name: 'list_files',
    description: '列出当前工作区或 _upstream/<repoId> 只读上游仓库中的文件列表。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对路径，留空列根目录，或传 _upstream/<repoId> 查看上游依赖代码' },
      },
    },
  },
  {
    name: 'find_files',
    description: '按 glob 通配符（如 src/**/*.ts、**/*.py、*.json）快速查找工作区文件。',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'glob 模式，例如 **/*.ts 或 web/*.html' },
        path: { type: 'string', description: '可选子目录或 _upstream/<repoId>' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'repo_map',
    description: '生成多语言 AST 与符号索引图谱（TypeScript/JS/Python/Go/Rust/SQL/HTML），按引用中心性与关键词聚焦排序，免盲目逐个 read_file。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '可选子目录（默认为当前工作区根目录，也支持 _upstream/<repoId>）' },
        focus: { type: 'string', description: '可选聚焦关键词（如 auth, order, SQLite），命中路径或符号名自动加权排前' },
        max_files: { type: 'integer', description: '最多展示的文件数（默认 35，上限 80）' },
      },
    },
  },
  {
    name: 'read_file',
    description: '读取当前工作区或 _upstream/<repoId> 中的文本文件（带行号）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对路径，例如 src/index.ts 或 _upstream/core/ledger.py' },
        start_line: { type: 'integer', description: '起始行号（从 1 开始）' },
        end_line: { type: 'integer', description: '结束行号（含）' },
      },
      required: ['path'],
    },
  },
  {
    name: 'grep_search',
    description: '在工作区或 _upstream/<repoId> 中搜索关键词或正则表达式。',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: '要搜索的文本或正则表达式' },
        path: { type: 'string', description: '限定搜索的子目录，默认当前工作区根' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'write_file',
    description: '创建或完整覆写工作区内允许写入路径下的文件（自动建目录）。写入前会实时校验方案允许路径与锁定契约。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '工作区内的相对路径' },
        content: { type: 'string', description: '完整文件内容' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description: '精确或缩进容错地局部修改工作区已有文件，支持可选行号范围与 replace_all；修改后自动运行语法诊断并反馈。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '工作区内的相对路径' },
        old_text: { type: 'string', description: '待替换的原文片段' },
        new_text: { type: 'string', description: '替换后的新片段' },
        replace_all: { type: 'boolean', description: '是否替换全部匹配项（默认 false）' },
        start_line: { type: 'integer', description: '可选起始行号提示（从 1 开始）' },
        end_line: { type: 'integer', description: '可选结束行号提示（含）' },
      },
      required: ['path', 'old_text', 'new_text'],
    },
  },
  {
    name: 'apply_patch',
    description: '在单个文件内原子执行多个局部修改块（hunks）。所有块全部匹配后才落盘并自动触发语法诊断，适合多处局部更新。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '工作区内的相对路径' },
        hunks: {
          type: 'array',
          description: '按顺序检查与应用的局部替换列表',
          items: {
            type: 'object',
            properties: {
              old_text: { type: 'string', description: '待匹配的原文片段' },
              new_text: { type: 'string', description: '替换后的新片段' },
              replace_all: { type: 'boolean', description: '是否替换该片段的全部出现（默认 false）' },
            },
            required: ['old_text', 'new_text'],
          },
        },
      },
      required: ['path', 'hunks'],
    },
  },
  {
    name: 'delete_file',
    description: '删除工作区内允许写入路径下的单个冗余或临时文件（会校念路径范围与锁定契约）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '要删除的工作区相对路径' },
      },
      required: ['path'],
    },
  },
  {
    name: 'move_file',
    description: '移动或重命名工作区内允许写入路径下的文件（源路径与目标路径均会校验权限）。',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '原相对路径' },
        to: { type: 'string', description: '目标相对路径' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'run_shell',
    description: '在系统沙箱中执行工作区内的 Shell 命令（支持查看构建工具、运行单测/构建、安装本地依赖、端口/进程验证等，高危命令受策略拦截）。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要在工作区执行的 Shell 命令，如 npm test 或 python3 -m py_compile *.py' },
        cwd: { type: 'string', description: '可选：相对于工作区的子目录，默认工作区根目录' },
        timeout_ms: { type: 'integer', description: '可选超时时间（毫秒，1000-120000，默认 45000）' },
      },
      required: ['command'],
    },
  },
  {
    name: 'run_check',
    description: '运行方案中已登记的验收命令（优先传 command_id）或快速自检脚本。',
    parameters: {
      type: 'object',
      properties: {
        command_id: { type: 'string', description: '已登记验收命令的 ID（优先使用）' },
        script: { type: 'string', description: '可选：在工作区通过 /bin/sh -c 执行的语法检查或单元测试命令' },
      },
    },
  },
  {
    name: 'git_status',
    description: '查看当前工作区的 Git 变更文件列表。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'git_diff',
    description: '查看当前工作区相对于提交基线的 Git Diff 详情，便于自查改动或回归问题。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '可选：限定查看某个文件或子目录的 diff' },
      },
    },
  },
  {
    name: 'os_info',
    description: '查看宿主操作系统、CPU/内存、沙箱状态以及已安装的运行时工具链版本（node/python3/git/uv/chrome/go 等）。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'load_skill',
    description: '按需加载标准 SKILL.md 工程技能文档（渐进式披露）。传 name 获取完整 SOP，传空字符串列出全部可用技能名。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '技能名称，如 verification-before-completion、anti-stub-engineering、design-taste-frontend' },
      },
    },
  },
  {
    name: 'web_search',
    description: '实时联网关键词搜索（支持竞品功能调研、最新技术文档与行业参考，自动优先 Tavily/Brave/Serper 环境变量或免 Key 引擎）。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词，如 "大麦网 猫眼演出 选座 候补功能 对比"' },
        max_results: { type: 'integer', description: '可选：返回结果数（1–10，默认 6）' },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_fetch',
    description: '安全抓取公开 HTTPS 网页或文档内容（带 SSRF 私网屏蔽，仅在允许联网且非隔离盲测时可用）。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '公开 HTTPS URL' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_interact',
    description: '内置零依赖无头 Chrome CDP 本地交互自测工具（严格限定 http://127.0.0.1 或 http://localhost）。支持在一次调用中顺序执行 goto / click / fill / select / wait / assert_text / assert_selector / snapshot，并返回真实 DOM 快照、JS 报错、console.error 与 4xx/5xx 请求。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '本地服务入口 URL，如 http://127.0.0.1:3000/' },
        steps: {
          type: 'array',
          description: '顺序执行的浏览器交互步骤（最多 20 步）',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['goto', 'click', 'fill', 'select', 'wait', 'assert_text', 'assert_selector', 'snapshot'] },
              url: { type: 'string' },
              selector: { type: 'string' },
              value: { type: 'string' },
              text: { type: 'string' },
              ms: { type: 'integer' },
            },
            required: ['action'],
          },
        },
        timeout_ms: { type: 'integer', description: '可选总超时（毫秒，默认 20000）' },
      },
      required: ['url'],
    },
  },
  {
    name: 'update_todo',
    description: '更新并同步当前任务的执行清单与进度状态到工作室看板，帮助负责人实时查看步骤进展。',
    parameters: {
      type: 'object',
      properties: {
        todos: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: '步骤简短标识' },
              content: { type: 'string', description: '步骤描述' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'failed'] },
            },
            required: ['id', 'content', 'status'],
          },
        },
      },
      required: ['todos'],
    },
  },
  {
    name: 'submit_deliverable',
    description: '所有代码修改完成且自检通过后调用此工具交卷结束任务。',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '变更摘要、修改的文件列表和已通过的自检说明' },
      },
      required: ['summary'],
    },
  },
] as const

export const BUILTIN_TOOL_NAMES: readonly string[] = TOOL_SPECS.map(t => t.name)

function toolsForProfile(profile: ToolProfile, hasWorkspace: boolean, opts?: AgentLoopOptions) {
  const effectiveProfile: ToolProfile = opts?.permissionMode === 'plan' ? 'readonly' : profile
  const list: { name: string; description: string; parameters: Record<string, unknown> }[] = []
  if (hasWorkspace) {
    const netTools = opts?.allowWebFetch !== false ? ['web_search', 'web_fetch'] : []
    const allowed = effectiveProfile === 'readonly'
      ? new Set(['list_files', 'find_files', 'repo_map', 'read_file', 'grep_search', 'git_status', 'git_diff', 'os_info', 'load_skill', 'submit_deliverable', ...netTools])
      : effectiveProfile === 'qa_verify'
        ? new Set(['list_files', 'find_files', 'repo_map', 'read_file', 'grep_search', 'run_shell', 'run_check', 'git_status', 'git_diff', 'os_info', 'load_skill', 'browser_interact', 'update_todo', 'submit_deliverable'])
        : effectiveProfile === 'scoped_write'
          ? new Set(TOOL_SPECS.filter(t => opts?.allowWebFetch !== false || (t.name !== 'web_fetch' && t.name !== 'web_search')).map(t => t.name))
          : new Set<string>()
    for (const spec of TOOL_SPECS) {
      if (allowed.has(spec.name)) list.push({ name: spec.name, description: spec.description, parameters: spec.parameters as unknown as Record<string, unknown> })
    }
  } else {
    list.push({ name: 'os_info', description: TOOL_SPECS.find(t => t.name === 'os_info')!.description, parameters: { type: 'object', properties: {} } })
    const ls = TOOL_SPECS.find(t => t.name === 'load_skill')!
    list.push({ name: ls.name, description: ls.description, parameters: ls.parameters as unknown as Record<string, unknown> })
    if (opts?.allowWebFetch !== false) {
      const ws = TOOL_SPECS.find(t => t.name === 'web_search')!
      list.push({ name: ws.name, description: ws.description, parameters: ws.parameters as unknown as Record<string, unknown> })
      const wf = TOOL_SPECS.find(t => t.name === 'web_fetch')!
      list.push({ name: wf.name, description: wf.description, parameters: wf.parameters as unknown as Record<string, unknown> })
    }
  }
  if (opts?.mcpPool && opts?.permissionMode !== 'plan') {
    for (const mt of opts.mcpPool.listExposedTools()) {
      if (effectiveProfile === 'readonly' && isMutatingMcpToolName(mt.name)) continue
      list.push({
        name: mt.exposedName,
        description: `[MCP ${mt.serverName}] ${mt.description || mt.name}`,
        parameters: mt.inputSchema ?? { type: 'object', properties: {} },
      })
    }
    const resList = opts.mcpPool.listResources()
    if (resList.length) {
      list.push({
        name: 'mcp_read_resource',
        description: `读取已挂载 MCP 服务资源（当前可用 ${resList.length} 项：${resList.slice(0, 6).map(r => `${r.serverId}:${r.info.uri}`).join(', ')}）`,
        parameters: {
          type: 'object',
          properties: {
            server_id: { type: 'string', description: '可选 MCP 服务 ID（不填则自动匹配 URI 所属服务）' },
            uri: { type: 'string', description: '资源 URI' },
          },
          required: ['uri'],
        },
      })
    }
    const prList = opts.mcpPool.listPrompts()
    if (prList.length) {
      list.push({
        name: 'mcp_get_prompt',
        description: `获取已挂载 MCP 服务的模板 Prompt（可用：${prList.slice(0, 6).map(p => `${p.serverId}:${p.info.name}`).join(', ')}）`,
        parameters: {
          type: 'object',
          properties: {
            server_id: { type: 'string', description: '可选 MCP 服务 ID（不填则自动匹配 Prompt 所属服务）' },
            name: { type: 'string', description: 'Prompt 名称' },
            arguments: { type: 'object', description: '可选模板参数键值对' },
          },
          required: ['name'],
        },
      })
    }
  }
  return list
}

const PROTECTED_CONFIG_EXACT = new Set(['.bench', '.claude', '.mcp.json', '.cursor/mcp.json'])

function isProtectedConfigPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '')
  if (PROTECTED_CONFIG_EXACT.has(norm)) return true
  return norm.startsWith('.bench/') || norm.startsWith('.claude/')
}

function isAllowedWrite(
  relPath: string,
  allowedPaths?: string[],
  readOnlyAnchors?: string[],
  allowProtectedConfigWrites = false,
): string | null {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!allowProtectedConfigWrites && isProtectedConfigPath(norm)) {
    return `写入被拒绝：${norm} 属于受保护工作区策略/MCP 配置 (.bench/、.claude/、.mcp.json、.cursor/mcp.json)，禁止自动修改 (protected config blocked)。`
  }
  if (readOnlyAnchors?.some(anchor => norm === anchor)) {
    return `写入被拒绝：${norm} 是已锁定的接口契约锚点文件，禁止修改。`
  }
  if (!allowedPaths?.length) return null
  if (allowedPaths.includes('.') || allowedPaths.includes('*')) return null
  const ok = allowedPaths.some(prefix => {
    const clean = prefix.replace(/(\/\*\*\/\*[^/]*|\/\*[^/]*|\/\*\*|\/\*|\/+)$/, '')
    if (!clean || clean === '.' || clean === '*' || clean === '**') return true
    return norm === clean || norm.startsWith(clean + '/')
  })
  if (!ok) {
    return `写入被拒绝：${norm} 不在方案允许写入的路径范围内（允许：${allowedPaths.join('、')}）。请仅在授权路径内修改。`
  }
  return null
}

function resolveReadTarget(rawPath: string, workspace: string, upstreamRepos: UpstreamRepo[]) {
  const trimmed = (rawPath || '.').trim()
  if (trimmed === '.' || trimmed === '' || trimmed === './') {
    return { root: workspace, target: workspace, label: '.', readonly: false }
  }
  const normalized = relativePath(trimmed, true)
  if (normalized === '_upstream') {
    return { root: workspace, target: '__UPSTREAM_ROOT__', label: '_upstream', readonly: true }
  }
  if (normalized.startsWith('_upstream/')) {
    const parts = normalized.split('/')
    const repoId = parts[1]
    const upstream = upstreamRepos.find(u => u.repoId === repoId)
    if (!upstream) throw new Error(`未找到只读上游仓库：${repoId}（可用：${upstreamRepos.map(u => u.repoId).join('、') || '无'}）`)
    const sub = parts.slice(2).join('/')
    const base = realpathSync(upstream.directory)
    const target = sub ? resolve(base, sub) : base
    const rel = relative(base, target)
    if (rel === '..' || rel.startsWith('../')) throw new Error('路径超出上游仓库范围')
    return { root: base, target, label: normalized, readonly: true }
  }
  const target = resolve(workspace, normalized)
  const rel = relative(workspace, target)
  if (rel === '..' || rel.startsWith('../')) throw new Error('路径超出当前工作区范围')
  return { root: workspace, target, label: normalized, readonly: false }
}

function walkFiles(dir: string, root: string, prefix: string, out: string[], limit = 250) {
  if (out.length >= limit) return
  try {
    const st = statSync(dir)
    if (st.isFile()) {
      const rel = relative(root, dir).split('\\').join('/')
      out.push(prefix ? `${prefix}/${rel}` : rel)
      return
    }
  } catch { return }
  let entries: Dirent[]
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (out.length >= limit) break
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, root, prefix, out, limit)
    } else if (entry.isFile()) {
      const rel = relative(root, full).split('\\').join('/')
      out.push(prefix ? `${prefix}/${rel}` : rel)
    }
  }
}

async function runFallbackShell(
  executable: string,
  args: string[],
  cwd: string,
  timeout: number,
  home?: string,
  signal?: AbortSignal,
  onChunk?: (chunk: string, channel: 'stdout' | 'stderr') => void,
) {
  return new Promise<{ code: number | null; output: string }>((resolveDone) => {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      LANG: 'en_US.UTF-8',
      GIT_OPTIONAL_LOCKS: '0',
      HARNESS_TEST_PORT: '0',
    }
    if (home) {
      env.HOME = home
      env.TMPDIR = home
      env.HARNESS_TEST_DATA_DIR = home
    }
    const child = spawn(executable, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined
    const killGroup = (sig: NodeJS.Signals) => {
      if (!child.pid) return
      try { process.kill(-child.pid, sig) } catch { /* exited */ }
    }
    const stopGroup = () => {
      killGroup('SIGTERM')
      if (!forceKillTimer) {
        forceKillTimer = setTimeout(() => killGroup('SIGKILL'), 3000)
        forceKillTimer.unref()
      }
    }
    const timer = setTimeout(stopGroup, timeout)
    timer.unref()
    const onAbort = () => stopGroup()
    signal?.addEventListener('abort', onAbort, { once: true })
    const attachStream = (stream: NodeJS.ReadableStream, channel: 'stdout' | 'stderr') => {
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => {
        out = (out + chunk).slice(-maxToolOutput)
        onChunk?.(chunk, channel)
      })
    }
    attachStream(child.stdout, 'stdout')
    attachStream(child.stderr, 'stderr')
    child.once('error', err => { out += '\n' + err.message })
    child.once('close', code => {
      clearTimeout(timer)
      if (forceKillTimer) clearTimeout(forceKillTimer)
      signal?.removeEventListener('abort', onAbort)
      killGroup('SIGKILL')
      resolveDone({ code, output: out })
    })
  })
}

function applyEditBlock(
  current: string,
  params: { rel: string; oldText: string; newText: string; replaceAll?: boolean; startLine?: number; endLine?: number },
): { updated: string; matchMode: 'exact' | 'window_exact' | 'indentation_fuzzy'; replacements: number } {
  const { rel, oldText, newText, replaceAll = false, startLine, endLine } = params
  if (!oldText) throw new Error('old_text 不能为空')

  const replaceInSlice = (source: string, mode: 'exact' | 'window_exact') => {
    const first = source.indexOf(oldText)
    if (first < 0) return null
    if (replaceAll) {
      const parts = source.split(oldText)
      return { updated: parts.join(newText), matchMode: mode, replacements: parts.length - 1 }
    }
    if (source.indexOf(oldText, first + 1) >= 0) {
      throw new Error(`old_text 在 ${rel} 中出现多次，请补充上下文行、指定 start_line/end_line 或设置 replace_all=true`)
    }
    return { updated: source.slice(0, first) + newText + source.slice(first + oldText.length), matchMode: mode, replacements: 1 }
  }

  const hasWindow = Boolean((startLine && startLine > 0) || (endLine && endLine > 0))

  // 1) Optional line-window scoped exact match
  if (hasWindow) {
    const eol = current.includes('\r\n') ? '\r\n' : '\n'
    const lines = current.split(eol)
    const fromIdx = Math.max(0, (Number(startLine) || 1) - 1)
    const toIdx = Math.min(lines.length, Number(endLine) || lines.length)
    if (fromIdx >= toIdx) {
      throw new Error(`指定的行窗口 (${startLine ?? 1}-${endLine ?? lines.length}) 超出 ${rel} 范围 (1-${lines.length})`)
    }
    const sliceStr = lines.slice(fromIdx, toIdx).join(eol)
    const hit = replaceInSlice(sliceStr, 'window_exact')
    if (hit) {
      const prefix = lines.slice(0, fromIdx).join(eol)
      const suffix = lines.slice(toIdx).join(eol)
      const joined = [prefix, hit.updated, suffix].filter((_, idx) =>
        (idx === 0 ? fromIdx > 0 : idx === 2 ? toIdx < lines.length : true)).join(eol)
      return { updated: joined, matchMode: 'window_exact', replacements: hit.replacements }
    }
  } else {
    // 2) Full-file exact match (only when caller did not constrain start_line/end_line)
    const exactHit = replaceInSlice(current, 'exact')
    if (exactHit) return exactHit
  }

  // 3) Indentation / trailing-whitespace-tolerant line-block fallback
  const eol = current.includes('\r\n') ? '\r\n' : '\n'
  const fileLines = current.split(/\r?\n/)
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n')
  if (oldLines.length > 1 && oldLines[oldLines.length - 1] === '' && oldText.endsWith('\n')) {
    oldLines.pop()
  }
  const newLines = newText.replace(/\r\n/g, '\n').split('\n')
  if (newLines.length > 1 && newLines[newLines.length - 1] === '' && newText.endsWith('\n')) {
    newLines.pop()
  }
  if (!oldLines.length) throw new Error(`未在 ${rel} 中找到匹配的 old_text`)

  const minLine = startLine && startLine > 0 ? Math.max(0, startLine - 1) : 0
  const maxEnd = endLine && endLine > 0 ? Math.min(fileLines.length, endLine) : fileLines.length
  if (hasWindow && minLine >= maxEnd) {
    throw new Error(`指定的行窗口 (${startLine ?? 1}-${endLine ?? fileLines.length}) 未命中 ${rel} 有效内容`)
  }
  const candidateStarts: { idx: number; indentDelta: string }[] = []

  const getIndent = (s: string) => (s.match(/^[ \t]*/) ?? [''])[0]
  for (let i = minLine; i <= maxEnd - oldLines.length; i++) {
    let matched = true
    let commonDelta: string | null = null
    for (let k = 0; k < oldLines.length; k++) {
      const fLine = fileLines[i + k]
      const oLine = oldLines[k]
      if (fLine.trim() !== oLine.trim()) {
        matched = false
        break
      }
      if (oLine.trim().length > 0) {
        const fInd = getIndent(fLine)
        const oInd = getIndent(oLine)
        if (!fInd.startsWith(oInd) && !oInd.startsWith(fInd)) {
          matched = false
          break
        }
        const delta = fInd.length >= oInd.length ? `+${fInd.slice(oInd.length)}` : `-${oInd.slice(fInd.length)}`
        if (commonDelta === null) commonDelta = delta
        else if (commonDelta !== delta) {
          matched = false
          break
        }
      }
    }
    if (matched) candidateStarts.push({ idx: i, indentDelta: commonDelta ?? '+' })
  }

  if (!candidateStarts.length) {
    throw new Error(
      hasWindow
        ? `未在 ${rel} 的指定行窗口 (${startLine ?? 1}-${endLine ?? fileLines.length}) 内找到匹配的 old_text (line window missed)，请先用 read_file 确认行号`
        : `未在 ${rel} 中找到匹配的 old_text，请先调用 read_file 核对原文`,
    )
  }
  if (candidateStarts.length > 1 && !replaceAll) {
    throw new Error(`old_text 在 ${rel} 中容错匹配到 ${candidateStarts.length} 处，请补充上下文行或设置 replace_all=true`)
  }

  const reindent = (line: string, deltaSpec: string): string => {
    if (!line.trim()) return ''
    if (deltaSpec.startsWith('+')) return deltaSpec.slice(1) + line
    const drop = deltaSpec.slice(1)
    return line.startsWith(drop) ? line.slice(drop.length) : line
  }

  let nextLines = [...fileLines]
  for (let c = candidateStarts.length - 1; c >= 0; c--) {
    const { idx, indentDelta } = candidateStarts[c]
    const adjusted = newLines.map(l => reindent(l, indentDelta))
    nextLines.splice(idx, oldLines.length, ...adjusted)
  }
  return { updated: nextLines.join(eol), matchMode: 'indentation_fuzzy', replacements: candidateStarts.length }
}

const PLAN_ONLY_EXTRA_BLOCKED_TOOLS = new Set([
  'mcp_read_resource', 'mcp_get_prompt',
])

const READONLY_BLOCKED_TOOLS = new Set([
  'write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file',
  'run_shell', 'run_check', 'browser_interact',
])

const PLAN_AND_READONLY_BLOCKED_TOOLS = new Set([
  ...READONLY_BLOCKED_TOOLS,
  ...PLAN_ONLY_EXTRA_BLOCKED_TOOLS,
])

const MUTATING_MCP_NAME_RE = /(?:^|[_-])(?:write|edit|patch|delete|remove|drop|unlink|mv|move|copy|create|update|upsert|insert|deploy|publish|exec|run|shell|cmd|bash|eval|mutate|post|put|install|restart|kill|send|trigger|approve|charge|pay)(?:$|[_-])/i

function isMutatingMcpToolName(toolName: string): boolean {
  const shortName = toolName.startsWith('mcp__')
    ? toolName.replace(/^mcp__[^_]+(?:_[^_]+)*__/, '')
    : toolName
  return MUTATING_MCP_NAME_RE.test(shortName)
}

const QA_VERIFY_BLOCKED_TOOLS = new Set([
  'write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file',
])

function isMCPToolName(name: string): boolean {
  return name.startsWith('mcp__') || name === 'mcp_read_resource' || name === 'mcp_get_prompt'
}

export function requiresAskApproval(toolName: string): boolean {
  return MUTATING_OR_SHELL_TOOLS.has(toolName) || toolName === 'browser_interact' || isMCPToolName(toolName)
}

/**
 * Central pre-dispatch permission check enforced before any tool executes (built-in, browser, or MCP).
 */
export function checkToolPermission(call: { name: string }, opts: AgentLoopOptions): string | null {
  if (opts.disableTools) {
    return `工具调用被拒绝：当前运行已禁用工具 (${call.name})`
  }
  if (opts.permissionMode === 'plan') {
    if (PLAN_AND_READONLY_BLOCKED_TOOLS.has(call.name) || call.name.startsWith('mcp__')) {
      return `当前处于 Plan 只读规划模式，禁止执行写入、命令、浏览器或外部 MCP 工具 ${call.name} (Plan mode read-only restriction)。请先输出方案或切回 Ask / Auto 模式。`
    }
  }
  const profile = opts.connection.toolProfile
  if (profile === 'readonly') {
    if (READONLY_BLOCKED_TOOLS.has(call.name) || (call.name.startsWith('mcp__') && isMutatingMcpToolName(call.name))) {
      return `当前只读规划角色禁止执行写入、命令、浏览器或变更型外部 MCP 工具 ${call.name} (readonly role restricted)`
    }
  }
  if (profile === 'qa_verify' && QA_VERIFY_BLOCKED_TOOLS.has(call.name)) {
    return `当前 QA 验证角色不允许修改文件 (${call.name})`
  }
  if ((call.name === 'web_search' || call.name === 'web_fetch') && opts.allowWebFetch === false) {
    return '当前运行处于离线或盲测隔离模式，禁止联网工具调用'
  }
  return null
}

async function executeTool(
  call: ToolCall,
  opts: AgentLoopOptions,
  step = 1,
  approvalCtx?: { preApproved?: boolean },
): Promise<{ output: string; submitted?: string; touched?: string }> {
  if (call.parseError) {
    return { output: JSON.stringify({ error: `工具 ${call.name} 的参数 JSON 解析失败（可能触发单轮输出截断）：${call.parseError}。请缩短思考内容，每次只写入 1 个文件并分批完成。` }) }
  }
  const permDenied = checkToolPermission(call, opts)
  if (permDenied) {
    return { output: JSON.stringify({ error: permDenied }) }
  }
  if (opts.permissionMode === 'ask' && !approvalCtx?.preApproved && requiresAskApproval(call.name)) {
    if (!opts.onApprovalRequired) {
      return { output: JSON.stringify({ error: `Ask 权限模式要求人类确认 ${call.name}，但当前通道未绑定审批处理器。` }) }
    }
    const { riskLevel, previewDiff } = buildToolApprovalPreview(call)
    const dec = await opts.onApprovalRequired({
      step,
      toolName: call.name,
      args: call.arguments,
      riskLevel,
      previewDiff,
    })
    if (dec.decision === 'rejected') {
      return { output: JSON.stringify({ error: `用户拒绝执行 ${call.name}：${dec.reason || '未获授权，请调整方案或改为只读调研'}` }) }
    }
  }
  const workspace = opts.workspace ? realpathSync(opts.workspace) : ''
  const upstreams = opts.upstreamRepos ?? []
  const args = call.arguments ?? {}

  if (call.name === 'submit_deliverable') {
    const summary = typeof args.summary === 'string' && args.summary.trim() ? args.summary.trim() : '已完成任务交付'
    return { output: JSON.stringify({ ok: true, submitted: summary }), submitted: summary }
  }

  if (call.name === 'os_info') {
    return { output: JSON.stringify(detectHostOSInfo()) }
  }

  if (call.name === 'load_skill') {
    const skillName = String(args.name ?? '').trim()
    if (!skillName) {
      return { output: JSON.stringify({ skills: listSkillSummaries(workspace || undefined) }) }
    }
    const found = loadSkillByName(skillName, workspace || undefined)
    if (!found) {
      return { output: JSON.stringify({ error: `未找到技能：${skillName}`, available: listSkillSummaries(workspace || undefined).map(s => s.name) }) }
    }
    return { output: `# SKILL: ${found.name} (${found.source})\n\n${found.content.slice(0, 16000)}` }
  }

  if (call.name === 'web_search') {
    if (opts.allowWebFetch === false) return { output: JSON.stringify({ error: '当前运行处于离线或盲测隔离模式，禁止联网搜索' }) }
    try {
      const res = await safeWebSearch(String(args.query ?? ''), Number(args.max_results ?? 6))
      return { output: JSON.stringify(res).slice(0, maxToolOutput) }
    } catch (error) {
      return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
    }
  }

  if (call.name === 'web_fetch') {
    if (opts.allowWebFetch === false) return { output: JSON.stringify({ error: '当前运行处于离线或盲测隔离模式，禁止网络抓取' }) }
    try {
      const res = await safeWebFetch(String(args.url ?? ''))
      return { output: JSON.stringify(res).slice(0, maxToolOutput) }
    } catch (error) {
      return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
    }
  }

  if (call.name === 'browser_interact') {
    if (opts.connection.toolProfile === 'readonly') {
      return { output: JSON.stringify({ error: '当前只读规划角色禁止操作浏览器，外网调研请使用 web_search / web_fetch' }) }
    }
    try {
      const steps = Array.isArray(args.steps) ? args.steps as BrowserActionStep[] : []
      const res = await runLocalBrowserScenario(String(args.url ?? ''), steps, Number(args.timeout_ms ?? 20000))
      return { output: JSON.stringify(res).slice(0, maxToolOutput) }
    } catch (error) {
      return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
    }
  }

  if (call.name === 'update_todo') {
    const raw = Array.isArray(args.todos) ? args.todos : []
    const allowedStatus = new Set(['pending', 'in_progress', 'done', 'failed'])
    const todos: TodoItem[] = raw.slice(0, 20).map((item: unknown, i: number) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      const status = typeof obj.status === 'string' && allowedStatus.has(obj.status) ? obj.status as TodoItem['status'] : 'pending'
      return {
        id: String(obj.id || `step-${i + 1}`).slice(0, 40),
        content: String(obj.content || '').slice(0, 200),
        status,
      }
    }).filter(t => t.content)
    opts.onTodo?.(todos)
    return { output: JSON.stringify({ ok: true, count: todos.length, todos }) }
  }

  if (call.name.startsWith('mcp__') && opts.mcpPool) {
    try {
      const text = await opts.mcpPool.call(call.name, args)
      return { output: text.slice(0, maxToolOutput) }
    } catch (error) {
      return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
    }
  }

  if (call.name === 'mcp_read_resource' && opts.mcpPool) {
    try {
      const uri = String(args.uri ?? '')
      const explicitSid = String(args.server_id ?? '').trim()
      const matched = explicitSid
        ? explicitSid
        : (opts.mcpPool.listResources().find(r => r.info.uri === uri)?.serverId ?? '')
      const text = await opts.mcpPool.readResource(matched, uri)
      return { output: text.slice(0, maxToolOutput) }
    } catch (error) {
      return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
    }
  }

  if (call.name === 'mcp_get_prompt' && opts.mcpPool) {
    try {
      const pName = String(args.name ?? '')
      const explicitSid = String(args.server_id ?? '').trim()
      const matched = explicitSid
        ? explicitSid
        : (opts.mcpPool.listPrompts().find(p => p.info.name === pName)?.serverId ?? '')
      const rawArgs = (args.arguments && typeof args.arguments === 'object') ? args.arguments as Record<string, string> : {}
      const text = await opts.mcpPool.getPrompt(matched, pName, rawArgs)
      return { output: text.slice(0, maxToolOutput) }
    } catch (error) {
      return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
    }
  }

  if (!workspace) return { output: JSON.stringify({ error: '当前运行没有绑定工作区目录' }) }

  try {
    if (call.name === 'find_files') {
      const targetInfo = resolveReadTarget(String(args.path ?? '.'), workspace, upstreams)
      if (targetInfo.target === '__UPSTREAM_ROOT__') throw new Error('请传具体的 _upstream/<repoId>')
      const pattern = String(args.pattern ?? '**/*').trim()
      const files = findFilesGlob(targetInfo.target, pattern)
      return { output: JSON.stringify({ pattern, count: files.length, files }) }
    }

    if (call.name === 'list_files') {
      const targetInfo = resolveReadTarget(String(args.path ?? '.'), workspace, upstreams)
      if (targetInfo.target === '__UPSTREAM_ROOT__') {
        return { output: JSON.stringify({ upstreamRepos: upstreams.map(u => ({ path: `_upstream/${u.repoId}`, taskTitle: u.taskTitle, commit: u.commit.slice(0, 12) })) }) }
      }
      const files: string[] = []
      const prefix = targetInfo.label.startsWith('_upstream/') ? `_upstream/${targetInfo.label.split('/')[1]}` : ''
      walkFiles(targetInfo.target, targetInfo.root, prefix, files)
      const result: Record<string, unknown> = { files }
      if (targetInfo.label === '.' && upstreams.length) {
        result.upstreamRepos = upstreams.map(u => `_upstream/${u.repoId} (${u.taskTitle})`)
      }
      return { output: JSON.stringify(result) }
    }

    if (call.name === 'repo_map') {
      const targetInfo = resolveReadTarget(String(args.path ?? '.'), workspace, upstreams)
      if (targetInfo.target === '__UPSTREAM_ROOT__') {
        return { output: JSON.stringify({ upstreamRepos: upstreams.map(u => `_upstream/${u.repoId}`), hint: '请传入具体路径如 _upstream/<repoId>' }) }
      }
      const subRel = relative(targetInfo.root, targetInfo.target) || '.'
      const focus = typeof args.focus === 'string' ? args.focus.trim() : undefined
      const maxFiles = typeof args.max_files === 'number' ? args.max_files : 35
      const map = buildRepoMap(targetInfo.root, { subpath: subRel, focus, maxFiles, maxChars: 9000 })
      const body = map.formatted || '(未扫描到代码符号文件)'
      return {
        output: `REPO MAP (${map.includedFiles}/${map.totalFilesScanned} files${map.usedTypeScriptAst ? ' · TypeScript AST' : ''})\n${body.slice(0, maxToolOutput)}`,
      }
    }

    if (call.name === 'read_file') {
      const targetInfo = resolveReadTarget(String(args.path ?? ''), workspace, upstreams)
      if (targetInfo.target === '__UPSTREAM_ROOT__') throw new Error('请指定具体的上游文件路径')
      const real = realpathSync(targetInfo.target)
      const rel = relative(targetInfo.root, real)
      if (rel === '..' || rel.startsWith('../')) throw new Error('符号链接超出允许目录')
      const stat = statSync(real)
      if (!stat.isFile()) throw new Error('目标不是普通文件')
      if (stat.size > maxFileSize) throw new Error(`文件过大（${stat.size} 字节），请缩小范围`)
      const lines = readFileSync(real, 'utf8').split('\n')
      if (lines.length === 1 && lines[0] === '' && stat.size === 0) {
        return { output: `FILE ${targetInfo.label} (lines 0-0 of 0 · empty file)\n` }
      }
      const start = Math.max(1, Math.min(lines.length, Number(args.start_line) || 1))
      const requestedEnd = Math.max(start, Math.min(lines.length, Number(args.end_line) || start + 399))
      const charBudget = Math.max(1024, maxToolOutput - 240)
      const selected: string[] = []
      let used = 0
      let actualEnd = start - 1
      let truncatedByBudget = false
      for (let lineNo = start; lineNo <= requestedEnd; lineNo++) {
        const formatted = `${lineNo}: ${lines[lineNo - 1]}`
        const extra = formatted.length + (selected.length ? 1 : 0)
        if (used + extra > charBudget) {
          if (!selected.length) {
            selected.push(formatted.slice(0, charBudget))
            actualEnd = lineNo
          }
          truncatedByBudget = true
          break
        }
        selected.push(formatted)
        used += extra
        actualEnd = lineNo
      }
      const header = `FILE ${targetInfo.label} (lines ${start}-${actualEnd} of ${lines.length}${truncatedByBudget ? ' · truncated' : ''})`
      const footer = truncatedByBudget
        ? `\n...(输出已在第 ${actualEnd} 行处按 ${maxToolOutput} 字符上限截断，请传 start_line=${Math.min(lines.length, actualEnd + 1)} 继续读取 / truncated at line ${actualEnd})`
        : ''
      return { output: `${header}\n${selected.join('\n')}${footer}` }
    }

    if (call.name === 'grep_search') {
      const pattern = String(args.pattern ?? '').trim()
      if (!pattern) throw new Error('pattern 不能为空')
      const targetInfo = resolveReadTarget(String(args.path ?? '.'), workspace, upstreams)
      let regex: RegExp
      let literalEscaped = false
      try {
        regex = new RegExp(pattern, 'i')
      } catch {
        literalEscaped = true
        regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      }
      const maxScanFiles = 200
      const files: string[] = []
      const roots = targetInfo.target === '__UPSTREAM_ROOT__'
        ? upstreams.map(u => ({ root: realpathSync(u.directory), target: realpathSync(u.directory), prefix: `_upstream/${u.repoId}` }))
        : [{ root: targetInfo.root, target: targetInfo.target, prefix: targetInfo.label.startsWith('_upstream/') ? `_upstream/${targetInfo.label.split('/')[1]}` : '' }]
      const hits: string[] = []
      let partialScan = false
      for (const entry of roots) {
        files.length = 0
        walkFiles(entry.target, entry.root, '', files, maxScanFiles + 1)
        const limited = files.length > maxScanFiles
        if (limited) partialScan = true
        const scanFiles = limited ? files.slice(0, maxScanFiles) : files
        for (const f of scanFiles) {
          if (hits.length >= 80) break
          const full = join(entry.root, f)
          if (statSync(full).size > 200000) continue
          const content = readFileSync(full, 'utf8')
          if (content.includes('\0')) continue
          const fileLines = content.split('\n')
          for (let i = 0; i < fileLines.length; i++) {
            if (regex.test(fileLines[i])) {
              hits.push(`${entry.prefix ? entry.prefix + '/' : ''}${f}:${i + 1}: ${fileLines[i].slice(0, 180)}`)
              if (hits.length >= 80) break
            }
          }
        }
      }
      const notes: string[] = []
      if (literalEscaped) notes.push('无效正则语法已自动按字面量转义检索 (regex escaped)')
      if (partialScan) notes.push(`目录扫描已达上限 ${maxScanFiles} 个文件（仅部分扫描，请指定更窄的 path / partial scan limit=${maxScanFiles}）`)
      if (hits.length >= 80) notes.push('命中结果已截断至前 80 条 (truncated at 80 hits)')
      const suffix = notes.length ? `\n[grep_search note: ${notes.join('；')}]` : ''
      return { output: (hits.length ? hits.join('\n') : '未找到匹配项') + suffix }
    }

    if (call.name === 'write_file') {
      const rel = relativePath(String(args.path ?? ''))
      const denied = isAllowedWrite(rel, opts.allowedPaths, opts.readOnlyAnchors, opts.allowProtectedConfigWrites)
      if (denied) return { output: JSON.stringify({ error: denied }) }
      const content = String(args.content ?? '')
      if (Buffer.byteLength(content) > maxFileSize) throw new Error('写入文件超过 512 KB 上限')
      const contained = resolveContainedPath(workspace, rel)
      mkdirSync(dirname(contained.target), { recursive: true })
      const parentReal = realpathSync(dirname(contained.target))
      if (parentReal !== contained.wsReal && !parentReal.startsWith(contained.wsReal + sep)) {
        throw new Error('安全策略拦截：符号链接超出工作区范围 (symlink escape blocked)')
      }
      writeFileSync(contained.target, content, 'utf8')
      const diagnostics = runPostEditDiagnostics(workspace, rel)
      return { output: JSON.stringify({ ok: true, path: rel, bytes: Buffer.byteLength(content), diagnostics }), touched: rel }
    }

    if (call.name === 'edit_file') {
      const rel = relativePath(String(args.path ?? ''))
      const denied = isAllowedWrite(rel, opts.allowedPaths, opts.readOnlyAnchors, opts.allowProtectedConfigWrites)
      if (denied) return { output: JSON.stringify({ error: denied }) }
      const contained = resolveContainedPath(workspace, rel)
      if (!contained.exists) throw new Error(`文件不存在：${rel}`)
      const target = realpathSync(contained.target)
      const checkRel = relative(contained.wsReal, target).split('\\').join('/')
      if (checkRel === '..' || checkRel.startsWith('../') || checkRel === '.git' || checkRel.startsWith('.git/')) {
        throw new Error('路径超出工作区或指向受保护 .git 目录')
      }
      const current = readFileSync(target, 'utf8')
      const applied = applyEditBlock(current, {
        rel,
        oldText: String(args.old_text ?? ''),
        newText: String(args.new_text ?? ''),
        replaceAll: args.replace_all === true,
        startLine: typeof args.start_line === 'number' ? args.start_line : undefined,
        endLine: typeof args.end_line === 'number' ? args.end_line : undefined,
      })
      writeFileSync(target, applied.updated, 'utf8')
      const diagnostics = runPostEditDiagnostics(workspace, rel)
      return {
        output: JSON.stringify({
          ok: true,
          path: rel,
          bytes: Buffer.byteLength(applied.updated),
          matchMode: applied.matchMode,
          replacements: applied.replacements,
          diagnostics,
        }),
        touched: rel,
      }
    }

    if (call.name === 'apply_patch') {
      const rel = relativePath(String(args.path ?? ''))
      const denied = isAllowedWrite(rel, opts.allowedPaths, opts.readOnlyAnchors, opts.allowProtectedConfigWrites)
      if (denied) return { output: JSON.stringify({ error: denied }) }
      const contained = resolveContainedPath(workspace, rel)
      if (!contained.exists) throw new Error(`文件不存在：${rel}`)
      const target = realpathSync(contained.target)
      const checkRel = relative(contained.wsReal, target).split('\\').join('/')
      if (checkRel === '..' || checkRel.startsWith('../') || checkRel === '.git' || checkRel.startsWith('.git/')) {
        throw new Error('路径超出工作区或指向受保护 .git 目录')
      }
      const rawHunks = Array.isArray(args.hunks) ? args.hunks as { old_text?: unknown; new_text?: unknown; replace_all?: unknown }[] : []
      if (!rawHunks.length) throw new Error('hunks 不能为空')
      let nextContent = readFileSync(target, 'utf8')
      const appliedModes: string[] = []
      let totalReplacements = 0
      for (let hi = 0; hi < rawHunks.length; hi++) {
        const h = rawHunks[hi]
        try {
          const res = applyEditBlock(nextContent, {
            rel: `${rel} (hunk #${hi + 1})`,
            oldText: String(h?.old_text ?? ''),
            newText: String(h?.new_text ?? ''),
            replaceAll: h?.replace_all === true,
          })
          nextContent = res.updated
          appliedModes.push(res.matchMode)
          totalReplacements += res.replacements
        } catch (err) {
          throw new Error(`apply_patch 原子中止，第 ${hi + 1}/${rawHunks.length} 块未应用（原文件未改动）：${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (Buffer.byteLength(nextContent) > maxFileSize) throw new Error('修改后文件超过 512 KB 上限')
      writeFileSync(target, nextContent, 'utf8')
      const diagnostics = runPostEditDiagnostics(workspace, rel)
      return {
        output: JSON.stringify({
          ok: true,
          path: rel,
          bytes: Buffer.byteLength(nextContent),
          hunksApplied: rawHunks.length,
          replacements: totalReplacements,
          matchModes: appliedModes,
          diagnostics,
        }),
        touched: rel,
      }
    }

    if (call.name === 'delete_file') {
      const rel = relativePath(String(args.path ?? ''))
      const denied = isAllowedWrite(rel, opts.allowedPaths, opts.readOnlyAnchors, opts.allowProtectedConfigWrites)
      if (denied) return { output: JSON.stringify({ error: denied }) }
      const deleted = safeDeleteFile(workspace, rel)
      return { output: JSON.stringify({ ok: true, ...deleted }), touched: rel }
    }

    if (call.name === 'move_file') {
      const fromRel = relativePath(String(args.from ?? ''))
      const toRel = relativePath(String(args.to ?? ''))
      const deniedFrom = isAllowedWrite(fromRel, opts.allowedPaths, opts.readOnlyAnchors, opts.allowProtectedConfigWrites)
      if (deniedFrom) return { output: JSON.stringify({ error: deniedFrom }) }
      const deniedTo = isAllowedWrite(toRel, opts.allowedPaths, opts.readOnlyAnchors, opts.allowProtectedConfigWrites)
      if (deniedTo) return { output: JSON.stringify({ error: deniedTo }) }
      const moved = safeMoveFile(workspace, fromRel, toRel)
      return { output: JSON.stringify({ ok: true, ...moved }), touched: toRel }
    }

    if (call.name === 'git_status') {
      return { output: workspaceGitStatus(workspace) }
    }

    if (call.name === 'git_diff') {
      const pathSpec = args.path ? relativePath(String(args.path), true) : undefined
      return { output: JSON.stringify(workspaceGitDiff(workspace, pathSpec)) }
    }

    if (call.name === 'run_shell') {
      if (opts.connection.toolProfile === 'readonly') throw new Error('当前角色为只读权限，禁止执行 Shell 命令')
      const command = String(args.command ?? '').trim()
      validateShellCommand(command, opts.connection.toolProfile === 'qa_verify')
      const relCwd = args.cwd ? relativePath(String(args.cwd), true) : '.'
      const cwd = resolve(workspace, relCwd)
      const relCheck = relative(workspace, cwd)
      if (relCheck === '..' || relCheck.startsWith('../')) throw new Error('cwd 超出当前工作区')
      const timeoutMs = Math.max(1000, Math.min(120000, Number(args.timeout_ms) || 45000))
      const onShellChunk = (chunk: string) => {
        if (chunk) opts.onDelta?.({ kind: 'shell', chunk, step })
      }
      const runner = opts.sandboxRunner
        ?? ((exe: string, cmdArgs: string[], cDir: string, t: number, cb?: (c: string, ch: 'stdout' | 'stderr') => void) =>
          runFallbackShell(exe, cmdArgs, cDir, t, opts.home, opts.signal, cb))
      const result = await runner('/bin/sh', ['-c', command], cwd, timeoutMs, onShellChunk)
      const sandboxHint = /listen EPERM|EPERM: operation not permitted\s+(127\.0\.0\.1|0\.0\.0\.0|::)/i.test(result.output)
        ? '内层沙箱默认禁用端口监听(network-bind)，因此沙箱内启动 HTTP 服务报 listen EPERM 属于正常隔离而非代码错误！请勿 sleep 或重试端口绑定，改用 node --check 校验语法后直接 submit_deliverable，外层验收器会自动绑定端口执行完整 HTTP 测试。'
        : undefined
      return { output: JSON.stringify({ exit_code: result.code, passed: result.code === 0, ...(sandboxHint ? { sandbox_hint: sandboxHint } : {}), output: result.output.slice(-maxToolOutput) }) }
    }

    if (call.name === 'run_check') {
      if (opts.connection.toolProfile === 'readonly') throw new Error('当前角色为只读权限，禁止执行命令')
      const onShellChunk = (chunk: string) => {
        if (chunk) opts.onDelta?.({ kind: 'shell', chunk, step })
      }
      const runner = opts.sandboxRunner
        ?? ((exe: string, cmdArgs: string[], cwd: string, timeout: number, cb?: (c: string, ch: 'stdout' | 'stderr') => void) =>
          runFallbackShell(exe, cmdArgs, cwd, timeout, opts.home, opts.signal, cb))
      const buildCheckPayload = (extra: Record<string, unknown>, result: { code: number | null; output: string }) => {
        const sandboxHint = /listen EPERM|EPERM: operation not permitted\s+(127\.0\.0\.1|0\.0\.0\.0|::)/i.test(result.output)
          ? '内层沙箱默认禁用端口监听(network-bind)，因此沙箱内启动 HTTP 服务报 listen EPERM 属于正常隔离而非代码错误！请勿 sleep 或重试端口绑定，改用 node --check 校验语法后直接 submit_deliverable，外层验收器会自动绑定端口执行完整 HTTP 测试。'
          : undefined
        return { output: JSON.stringify({ ...extra, exit_code: result.code, passed: result.code === 0, ...(sandboxHint ? { sandbox_hint: sandboxHint } : {}), output: result.output.slice(-maxToolOutput) }) }
      }
      if (args.command_id) {
        const rawCmdId = String(args.command_id).trim()
        const strippedId = rawCmdId.replace(/\s+v\d+$/i, '').trim()
        const cmd = (opts.commands ?? []).find(c => c.id === rawCmdId || c.id === strippedId)
        if (!cmd) throw new Error(`未找到已登记验收命令：${rawCmdId}（可用：${(opts.commands ?? []).map(c => c.id).join('、') || '无'}）`)
        const cwd = resolve(workspace, cmd.directory || '.')
        const result = await runner(cmd.executable, cmd.args, cwd, Math.min(cmd.timeout, 120000), onShellChunk)
        return buildCheckPayload({ command_id: cmd.id }, result)
      }
      const script = String(args.script ?? '').trim()
      validateShellCommand(script, opts.connection.toolProfile === 'qa_verify')
      const result = await runner('/bin/sh', ['-c', script], workspace, 60000, onShellChunk)
      return buildCheckPayload({}, result)
    }

    return { output: JSON.stringify({ error: `未知工具：${call.name}` }) }
  } catch (error) {
    return { output: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) }
  }
}

async function forEachSSEDataPayload(
  res: Response,
  emptyErr: string,
  onPayload: (payload: string) => void,
): Promise<void> {
  const reader = res.body?.getReader()
  if (!reader) throw new Error(emptyErr)
  const decoder = new TextDecoder()
  let buffer = ''
  const drainLines = (flushRemainder: boolean) => {
    while (true) {
      const nl = buffer.indexOf('\n')
      if (nl < 0) break
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      onPayload(payload)
    }
    if (flushRemainder && buffer.trim()) {
      for (const rawLine of buffer.split('\n')) {
        const line = rawLine.trim()
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        onPayload(payload)
      }
      buffer = ''
    }
  }
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    drainLines(false)
  }
  const tail = decoder.decode()
  if (tail) buffer += tail
  drainLines(true)
}

function isContextOverflowErrorText(text: string): boolean {
  return /context[_ ]?length|maximum context|too many tokens|prompt is too long|exceeds(?: the)? context|token limit|input length.*exceeds|reduce the length/i.test(text)
}

function throwProviderHttpError(prefix: string, status: number, rawBody: string, secret: string): never {
  const err = new Error(`${prefix} HTTP ${status}: ${redact(rawBody.slice(0, 400), secret)}`) as Error & {
    status?: number
    isContextOverflow?: boolean
  }
  err.status = status
  if (status === 400 && isContextOverflowErrorText(rawBody)) {
    err.isContextOverflow = true
  }
  throw err
}

async function parseOpenAISSE(
  res: Response,
  step: number,
  onDelta?: (delta: StreamDelta) => void,
): Promise<ProviderResponse> {
  let text = ''
  let reasoning = ''
  let model: string | undefined
  let tokens = 0
  let promptTokens = 0
  let completionTokens = 0
  let cachedInputTokens = 0
  let requestId = res.headers.get('x-request-id') ?? undefined
  let finishReason: string | undefined
  const calls = new Map<number, { id: string; name: string; args: string }>()

  await forEachSSEDataPayload(res, '模型网关未返回可读流', payload => {
    let chunk: Record<string, unknown>
    try { chunk = JSON.parse(payload) } catch { return }
    if (!requestId && typeof chunk.id === 'string' && chunk.id) requestId = chunk.id
    if (typeof chunk.model === 'string') model = chunk.model
    const usage = chunk.usage as {
      total_tokens?: number
      prompt_tokens?: number
      completion_tokens?: number
      prompt_cache_hit_tokens?: number
      prompt_tokens_details?: { cached_tokens?: number }
    } | undefined
    if (usage?.total_tokens) tokens = usage.total_tokens
    if (usage?.prompt_tokens) promptTokens = usage.prompt_tokens
    if (usage?.completion_tokens) completionTokens = usage.completion_tokens
    const chunkCached = usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens
    if (typeof chunkCached === 'number' && chunkCached > 0) cachedInputTokens = chunkCached
    const choice0 = (chunk.choices as { delta?: Record<string, unknown>; finish_reason?: string | null }[] | undefined)?.[0]
    if (choice0?.finish_reason) finishReason = choice0.finish_reason
    const delta = choice0?.delta
    if (!delta) return
    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
      reasoning += delta.reasoning_content
      onDelta?.({ kind: 'reasoning', chunk: delta.reasoning_content, step })
    }
    if (typeof delta.content === 'string' && delta.content) {
      text += delta.content
      onDelta?.({ kind: 'text', chunk: delta.content, step })
    }
    const tcDeltas = delta.tool_calls as { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] | undefined
    if (Array.isArray(tcDeltas)) {
      for (const td of tcDeltas) {
        const idx = td.index ?? 0
        const cur = calls.get(idx) ?? { id: `call_${idx}`, name: '', args: '' }
        if (td.id) cur.id = td.id
        if (td.function?.name) cur.name += td.function.name
        if (td.function?.arguments) cur.args += td.function.arguments
        calls.set(idx, cur)
      }
    }
  })

  const toolCalls: ToolCall[] = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, c]) => {
      let parsed: Record<string, unknown> = {}
      let parseError: string | undefined
      if (c.args.trim()) {
        try { parsed = JSON.parse(c.args) }
        catch (err) { parseError = err instanceof Error ? err.message : 'invalid JSON' }
      }
      return { id: c.id, name: c.name, arguments: parsed, ...(parseError ? { parseError } : {}) }
    })
  return {
    text,
    reasoning: reasoning || undefined,
    toolCalls,
    model,
    tokens: tokens || (promptTokens + completionTokens) || undefined,
    promptTokens: promptTokens || undefined,
    completionTokens: completionTokens || undefined,
    cachedInputTokens: cachedInputTokens || undefined,
    requestId,
    finishReason,
  }
}

type AgentToolSpec = {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
}

async function callOpenAICompatible(
  connection: NativeConnection,
  systemPrompt: string,
  messages: Record<string, unknown>[],
  tools: readonly AgentToolSpec[],
  signal?: AbortSignal,
  onDelta?: (delta: StreamDelta) => void,
  step = 1,
): Promise<ProviderResponse> {
  const baseUrl = validateConnectionUrl(connection.protocol, connection.baseUrl)
  const secret = readSecret(connection)
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${openAIBase(baseUrl, connection.protocol)}/chat/completions`

  const buildPayload = (includeVendorThinking: boolean, useStream: boolean, maxTokens: number) => {
    const payload: Record<string, unknown> = {
      model: connection.model,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      max_tokens: maxTokens,
    }
    if (useStream) {
      payload.stream = true
      payload.stream_options = { include_usage: true }
    }
    if (tools.length) {
      payload.tools = tools.map(t => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }))
      payload.tool_choice = 'auto'
    }
    if (includeVendorThinking && /deepseek/i.test(connection.model)) {
      payload.thinking = { type: connection.thinking ? 'enabled' : 'disabled' }
    }
    return payload
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (secret) headers.Authorization = `Bearer ${secret}`

  const wantStream = Boolean(onDelta)
  const preferredMaxTokens = connection.thinking ? 16384 : 8192
  let quotaStepDown = false
  let res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(buildPayload(true, wantStream, preferredMaxTokens)), signal })
  if (res.status === 400) {
    const errText = await res.text()
    if (!isContextOverflowErrorText(errText) && /thinking|stream_options|max_tokens/i.test(errText)) {
      res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(buildPayload(false, false, 6144)), signal })
    } else {
      throwProviderHttpError('模型网关', 400, errText, secret)
    }
  }
  if ((res.status === 403 || res.status === 402) && preferredMaxTokens > 768) {
    const quotaText = await res.text()
    if (/预扣费|insufficient_user_quota|pre[-_]?deduct/i.test(quotaText)) {
      // Gateway pre-authorizes max_tokens * output_price up front; step down max_tokens (4096 -> 768) & disable thinking to fit tight remaining quota
      quotaStepDown = true
      for (const fallbackMax of [2048, 768]) {
        res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(buildPayload(false, wantStream, fallbackMax)), signal })
        if (res.status !== 403 && res.status !== 402) break
      }
    } else {
      throwProviderHttpError('模型网关', res.status, quotaText, secret)
    }
  }
  if (!res.ok) {
    const raw = await res.text()
    throwProviderHttpError('模型网关', res.status, raw, secret)
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (contentType.includes('text/event-stream')) {
    const sseResp = await parseOpenAISSE(res, step, onDelta)
    if (quotaStepDown) sseResp.quotaStepDown = true
    return sseResp
  }

  const headerReqId = res.headers.get('x-request-id') ?? undefined
  const raw = await res.text()
  const data = JSON.parse(raw) as {
    id?: string
    model?: string
    usage?: {
      total_tokens?: number
      prompt_tokens?: number
      completion_tokens?: number
      prompt_cache_hit_tokens?: number
      prompt_tokens_details?: { cached_tokens?: number }
    }
    choices?: { finish_reason?: string; message?: { content?: string | null; reasoning_content?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[]
  }
  const choice0 = data.choices?.[0]
  const msg = choice0?.message
  if (!msg) throw new Error('模型网关未返回有效 choices')
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc, i) => {
    let parsed: Record<string, unknown> = {}
    let parseError: string | undefined
    if (tc.function?.arguments?.trim()) {
      try { parsed = JSON.parse(tc.function.arguments) }
      catch (err) { parseError = err instanceof Error ? err.message : 'invalid JSON' }
    }
    return { id: tc.id || `call_${i}`, name: tc.function?.name || '', arguments: parsed, ...(parseError ? { parseError } : {}) }
  })
  const text = typeof msg.content === 'string' ? msg.content : ''
  if (text && onDelta) onDelta({ kind: 'text', chunk: text, step })
  return {
    text,
    reasoning: typeof msg.reasoning_content === 'string' ? msg.reasoning_content : undefined,
    toolCalls,
    model: data.model,
    tokens: data.usage?.total_tokens ?? ((data.usage?.prompt_tokens ?? 0) + (data.usage?.completion_tokens ?? 0) || undefined),
    promptTokens: data.usage?.prompt_tokens,
    completionTokens: data.usage?.completion_tokens,
    cachedInputTokens: data.usage?.prompt_cache_hit_tokens ?? data.usage?.prompt_tokens_details?.cached_tokens,
    requestId: headerReqId || data.id,
    quotaStepDown: quotaStepDown || undefined,
    finishReason: choice0?.finish_reason,
  }
}

async function parseAnthropicSSE(
  res: Response,
  step: number,
  onDelta?: (delta: StreamDelta) => void,
): Promise<ProviderResponse> {
  let text = ''
  let reasoning = ''
  let model: string | undefined
  let requestId = res.headers.get('request-id') ?? res.headers.get('x-request-id') ?? undefined
  let promptTokens = 0
  let completionTokens = 0
  let cachedInputTokens = 0
  let cacheCreationTokens = 0
  let finishReason: string | undefined
  const blocks = new Map<number, { type: string; text: string; thinking: string; signature?: string; id?: string; name?: string; inputJson: string; rawInput?: Record<string, unknown> }>()

  await forEachSSEDataPayload(res, 'Anthropic 网关未返回可读流', payload => {
    let evt: Record<string, unknown>
    try { evt = JSON.parse(payload) } catch { return }
    const kind = String(evt.type ?? '')
    if (kind === 'message_start') {
      const msg = evt.message as Record<string, unknown> | undefined
      if (typeof msg?.id === 'string' && !requestId) requestId = msg.id
      if (typeof msg?.model === 'string') model = msg.model
      const u = msg?.usage as Record<string, number> | undefined
      if (typeof u?.input_tokens === 'number') promptTokens = u.input_tokens
      if (typeof u?.cache_read_input_tokens === 'number') cachedInputTokens = u.cache_read_input_tokens
      if (typeof u?.cache_creation_input_tokens === 'number') cacheCreationTokens = u.cache_creation_input_tokens
    } else if (kind === 'content_block_start') {
      const idx = Number(evt.index ?? blocks.size)
      const cb = (evt.content_block ?? {}) as Record<string, unknown>
      blocks.set(idx, {
        type: String(cb.type ?? 'text'),
        text: typeof cb.text === 'string' ? cb.text : '',
        thinking: typeof cb.thinking === 'string' ? cb.thinking : '',
        signature: typeof cb.signature === 'string' ? cb.signature : undefined,
        id: typeof cb.id === 'string' ? cb.id : undefined,
        name: typeof cb.name === 'string' ? cb.name : undefined,
        inputJson: '',
        rawInput: cb.input && typeof cb.input === 'object' ? cb.input as Record<string, unknown> : undefined,
      })
    } else if (kind === 'content_block_delta') {
      const idx = Number(evt.index ?? 0)
      const cur = blocks.get(idx) ?? { type: 'text', text: '', thinking: '', inputJson: '' }
      const d = (evt.delta ?? {}) as Record<string, unknown>
      const dt = String(d.type ?? '')
      if (dt === 'text_delta' && typeof d.text === 'string') {
        cur.text += d.text
        text += d.text
        onDelta?.({ kind: 'text', chunk: d.text, step })
      } else if (dt === 'thinking_delta' && typeof d.thinking === 'string') {
        cur.thinking += d.thinking
        reasoning += d.thinking
        onDelta?.({ kind: 'reasoning', chunk: d.thinking, step })
      } else if (dt === 'signature_delta' && typeof d.signature === 'string') {
        cur.signature = (cur.signature ?? '') + d.signature
      } else if (dt === 'input_json_delta' && typeof d.partial_json === 'string') {
        cur.inputJson += d.partial_json
      }
      blocks.set(idx, cur)
    } else if (kind === 'message_delta') {
      const d = evt.delta as Record<string, unknown> | undefined
      if (typeof d?.stop_reason === 'string') finishReason = d.stop_reason
      const u = evt.usage as Record<string, number> | undefined
      if (typeof u?.output_tokens === 'number') completionTokens = u.output_tokens
    }
  })

  const thinkingBlocks: AnthropicThinkingBlock[] = []
  const toolCalls: ToolCall[] = []
  for (const [, blk] of [...blocks.entries()].sort((a, b) => a[0] - b[0])) {
    if (blk.type === 'thinking') {
      thinkingBlocks.push({
        type: 'thinking',
        thinking: blk.thinking,
        ...(blk.signature ? { signature: blk.signature } : {}),
      })
    } else if (blk.type === 'tool_use' && blk.name) {
      let parsed: Record<string, unknown> = blk.rawInput ?? {}
      let parseError: string | undefined
      if (blk.inputJson.trim()) {
        try { parsed = JSON.parse(blk.inputJson) }
        catch (err) { parseError = err instanceof Error ? err.message : 'invalid JSON' }
      }
      toolCalls.push({ id: blk.id || `tu_${toolCalls.length}`, name: blk.name, arguments: parsed, ...(parseError ? { parseError } : {}) })
    }
  }

  const totalTok = (promptTokens + completionTokens) || undefined
  return {
    text,
    reasoning: reasoning || undefined,
    ...(thinkingBlocks.length ? { thinkingBlocks } : {}),
    toolCalls,
    model,
    tokens: totalTok,
    promptTokens: promptTokens || undefined,
    completionTokens: completionTokens || undefined,
    cachedInputTokens: cachedInputTokens || undefined,
    cacheCreationTokens: cacheCreationTokens || undefined,
    requestId,
    finishReason,
  }
}

async function callAnthropic(
  connection: NativeConnection,
  systemPrompt: string,
  messages: Record<string, unknown>[],
  tools: readonly AgentToolSpec[],
  signal?: AbortSignal,
  onDelta?: (delta: StreamDelta) => void,
  step = 1,
): Promise<ProviderResponse> {
  const baseUrl = validateConnectionUrl('anthropic', connection.baseUrl)
  const secret = readSecret(connection)
  const endpoint = baseUrl.endsWith('/messages') ? baseUrl : `${baseUrl.replace(/\/v1$/, '')}/v1/messages`

  const buildPayload = (useCacheAndThinking: boolean, useStream: boolean, maxTokens: number) => {
    const useThinking = useCacheAndThinking && connection.thinking
    const payload: Record<string, unknown> = {
      model: connection.model,
      max_tokens: maxTokens,
      messages,
    }
    if (systemPrompt.trim()) {
      payload.system = useCacheAndThinking
        ? [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }]
        : systemPrompt
    }
    if (useThinking) {
      const budget = Math.max(1024, Math.min(4096, Math.floor(maxTokens / 2)))
      payload.thinking = { type: 'enabled', budget_tokens: budget }
    }
    if (useStream) payload.stream = true
    if (tools.length) {
      payload.tools = tools.map((t, idx) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
        ...(useCacheAndThinking && idx === tools.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
      }))
    }
    return payload
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': secret,
    'anthropic-version': '2023-06-01',
  }
  const wantStream = Boolean(onDelta)
  const preferredMax = connection.thinking ? 16384 : 8192
  let quotaStepDown = false
  let res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(buildPayload(true, wantStream, preferredMax)), signal })
  if (res.status === 400) {
    const errText = await res.text()
    if (!isContextOverflowErrorText(errText) && /thinking|cache_control|system|stream|max_tokens/i.test(errText)) {
      res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(buildPayload(false, false, 8192)), signal })
    } else {
      throwProviderHttpError('Anthropic', 400, errText, secret)
    }
  }
  if ((res.status === 403 || res.status === 402) && preferredMax > 1024) {
    const quotaText = await res.text()
    if (/预扣费|insufficient_user_quota|pre[-_]?deduct/i.test(quotaText)) {
      quotaStepDown = true
      for (const fallbackMax of [2048, 768]) {
        res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(buildPayload(false, wantStream, fallbackMax)), signal })
        if (res.status !== 403 && res.status !== 402) break
      }
    } else {
      throwProviderHttpError('Anthropic', res.status, quotaText, secret)
    }
  }
  if (!res.ok) {
    const raw = await res.text()
    throwProviderHttpError('Anthropic', res.status, raw, secret)
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (contentType.includes('text/event-stream')) {
    const sseResp = await parseAnthropicSSE(res, step, onDelta)
    if (quotaStepDown) sseResp.quotaStepDown = true
    return sseResp
  }

  const raw = await res.text()
  const data = JSON.parse(raw) as {
    id?: string
    model?: string
    stop_reason?: string
    usage?: {
      input_tokens?: number
      output_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
    content?: { type: string; text?: string; thinking?: string; signature?: string; data?: string; id?: string; name?: string; input?: Record<string, unknown> }[]
  }
  const textParts: string[] = []
  const thinkingParts: string[] = []
  const thinkingBlocks: AnthropicThinkingBlock[] = []
  const toolCalls: ToolCall[] = []
  for (const block of data.content ?? []) {
    if (block.type === 'thinking' && block.thinking) {
      thinkingParts.push(block.thinking)
      thinkingBlocks.push({
        type: 'thinking',
        thinking: block.thinking,
        ...(block.signature ? { signature: block.signature } : {}),
      })
    } else if (block.type === 'redacted_thinking' && block.data) {
      thinkingBlocks.push({ type: 'redacted_thinking', data: block.data })
    } else if (block.type === 'text' && block.text) {
      textParts.push(block.text)
    } else if (block.type === 'tool_use' && block.name) {
      toolCalls.push({ id: block.id || `tu_${toolCalls.length}`, name: block.name, arguments: block.input ?? {} })
    }
  }
  const joinedThinking = thinkingParts.join('\n')
  if (joinedThinking && onDelta) onDelta({ kind: 'reasoning', chunk: joinedThinking, step })
  const joined = textParts.join('\n')
  if (joined && onDelta) onDelta({ kind: 'text', chunk: joined, step })
  return {
    text: joined,
    reasoning: joinedThinking || undefined,
    ...(thinkingBlocks.length ? { thinkingBlocks } : {}),
    toolCalls,
    model: data.model,
    tokens: (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0),
    promptTokens: data.usage?.input_tokens,
    completionTokens: data.usage?.output_tokens,
    cachedInputTokens: data.usage?.cache_read_input_tokens,
    cacheCreationTokens: data.usage?.cache_creation_input_tokens,
    requestId: res.headers.get('request-id') ?? res.headers.get('x-request-id') ?? data.id,
    quotaStepDown: quotaStepDown || undefined,
    finishReason: data.stop_reason,
  }
}

async function callProvider(
  connection: NativeConnection,
  systemPrompt: string,
  messages: Record<string, unknown>[],
  tools: readonly AgentToolSpec[],
  signal?: AbortSignal,
  onDelta?: (delta: StreamDelta) => void,
  step = 1,
): Promise<ProviderResponse> {
  const retryable = new Set([429, 502, 503, 504])
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (connection.protocol === 'anthropic') {
        return await callAnthropic(connection, systemPrompt, messages, tools, signal, onDelta, step)
      }
      return await callOpenAICompatible(connection, systemPrompt, messages, tools, signal, onDelta, step)
    } catch (error) {
      if (signal?.aborted || attempt === 2) throw error
      const status = (error as { status?: number }).status
      const transient = (status !== undefined && retryable.has(status)) || /ECONNRESET|ETIMEDOUT|fetch failed/i.test(String(error))
      if (!transient) throw error
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)))
    }
  }
  throw new Error('模型调用重试耗尽')
}

export function inferModelContextLimitChars(model: string): number {
  const m = (model || '').toLowerCase()
  if (/claude|opus|sonnet|haiku|gemini-2|gemini-3/.test(m)) return 320_000
  if (/deepseek|gpt-4o|gpt-5|o1|o3|o4/.test(m)) return 220_000
  if (/qwen|llama|mistral|codellama|gemma|phi/.test(m)) return 72_000
  return defaultMaxContextChars
}

const MUTATING_OR_SHELL_TOOLS = new Set([
  'write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file', 'run_shell', 'run_check',
])

const WORKSPACE_MUTATING_TOOLS = new Set([
  'write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file', 'run_shell',
])

function buildToolApprovalPreview(call: ToolCall): { riskLevel: 'low' | 'medium' | 'high'; previewDiff: string } {
  const a = call.arguments ?? {}
  if (call.name === 'delete_file' || call.name === 'run_shell') {
    const body = call.name === 'delete_file'
      ? `DELETE ${String(a.path ?? '')}`
      : `$ ${String(a.command ?? '')}${a.cwd ? ` (cwd=${String(a.cwd)})` : ''}`
    return { riskLevel: 'high', previewDiff: body.slice(0, 1800) }
  }
  if (call.name === 'browser_interact') {
    const steps = Array.isArray(a.steps) ? a.steps : []
    return {
      riskLevel: 'medium',
      previewDiff: `BROWSER ${String(a.url ?? '')} (${steps.length} steps)\n${JSON.stringify(steps).slice(0, 800)}`,
    }
  }
  if (call.name.startsWith('mcp__')) {
    return {
      riskLevel: 'high',
      previewDiff: `MCP TOOL ${call.name} ${JSON.stringify(a).slice(0, 800)}`,
    }
  }
  if (call.name === 'mcp_read_resource' || call.name === 'mcp_get_prompt') {
    return {
      riskLevel: 'medium',
      previewDiff: `${call.name} ${JSON.stringify(a).slice(0, 800)}`,
    }
  }
  if (call.name === 'edit_file') {
    return {
      riskLevel: 'medium',
      previewDiff: `--- a/${String(a.path ?? '')}\n+++ b/${String(a.path ?? '')}\n- ${String(a.old_text ?? '').slice(0, 600)}\n+ ${String(a.new_text ?? '').slice(0, 600)}`,
    }
  }
  if (call.name === 'apply_patch' && Array.isArray(a.hunks)) {
    const hunks = (a.hunks as { old_text?: unknown; new_text?: unknown }[]).slice(0, 5)
    return {
      riskLevel: 'medium',
      previewDiff: `PATCH ${String(a.path ?? '')} (${a.hunks.length} hunks)\n` +
        hunks.map((h, i) => `@@ hunk ${i + 1} @@\n- ${String(h.old_text ?? '').slice(0, 240)}\n+ ${String(h.new_text ?? '').slice(0, 240)}`).join('\n'),
    }
  }
  if (call.name === 'write_file') {
    const content = String(a.content ?? '')
    return {
      riskLevel: 'medium',
      previewDiff: `WRITE ${String(a.path ?? '')} (${Buffer.byteLength(content)} bytes)\n${content.slice(0, 800)}`,
    }
  }
  return { riskLevel: 'medium', previewDiff: `${call.name} ${JSON.stringify(a).slice(0, 800)}` }
}

/**
 * Token-aware character estimator weighting dense CJK/Unicode runes higher (~2.2 chars/token equivalent vs ASCII).
 * Pure ASCII inputs match exact `.length` for backwards-compatible budget accounting.
 */
export function estimateWeightedChars(text: string): number {
  let score = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      score += 1
    } else if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xffef)) {
      score += 2.2
    } else {
      score += 1.5
    }
  }
  return Math.ceil(score)
}

function appendContentIntoUserMessage(msg: Record<string, unknown>, extraText: string): void {
  if (Array.isArray(msg.content)) {
    msg.content = [...(msg.content as Record<string, unknown>[]), { type: 'text', text: extraText }]
    return
  }
  const prev = typeof msg.content === 'string' ? msg.content : String(msg.content ?? '')
  msg.content = prev ? `${prev}\n\n${extraText}` : extraText
}

function pushUserMessageSafe(messages: Record<string, unknown>[], text: string): void {
  const last = messages[messages.length - 1]
  if (last && last.role === 'user') {
    appendContentIntoUserMessage(last, text)
    return
  }
  messages.push({ role: 'user', content: text })
}

function mergeAdjacentUserMessages(messages: Record<string, unknown>[]): void {
  for (let i = messages.length - 1; i >= 1; i--) {
    const cur = messages[i]
    const prev = messages[i - 1]
    if (cur?.role === 'user' && prev?.role === 'user') {
      if (Array.isArray(prev.content) && Array.isArray(cur.content)) {
        prev.content = [...(prev.content as unknown[]), ...(cur.content as unknown[])]
      } else if (Array.isArray(prev.content)) {
        appendContentIntoUserMessage(prev, typeof cur.content === 'string' ? cur.content : JSON.stringify(cur.content ?? ''))
      } else if (Array.isArray(cur.content)) {
        const prefixText = typeof prev.content === 'string' ? prev.content : String(prev.content ?? '')
        prev.content = prefixText ? [{ type: 'text', text: prefixText }, ...(cur.content as unknown[])] : [...(cur.content as unknown[])]
      } else {
        appendContentIntoUserMessage(prev, typeof cur.content === 'string' ? cur.content : String(cur.content ?? ''))
      }
      messages.splice(i, 1)
    }
  }
}

function trimToolOutputsInRange(
  messages: Record<string, unknown>[],
  fromIdx: number,
  toIdxExclusive: number,
  isAnthropic: boolean,
  triggerLen: number,
  keepLen: number,
  label: string,
): void {
  for (let i = fromIdx; i < toIdxExclusive; i++) {
    const m = messages[i]
    if (!m) continue
    if (!isAnthropic && m.role === 'tool' && typeof m.content === 'string' && m.content.length > triggerLen) {
      m.content = `[${label}，原长 ${m.content.length} 字符]\n${m.content.slice(0, keepLen)}…`
    } else if (isAnthropic && m.role === 'user' && Array.isArray(m.content)) {
      for (const blk of m.content as Record<string, unknown>[]) {
        if (blk.type === 'tool_result' && typeof blk.content === 'string' && blk.content.length > triggerLen) {
          blk.content = `[${label}，原长 ${blk.content.length} 字符]\n${blk.content.slice(0, keepLen)}…`
        }
      }
    }
  }
}

export function compactMessagesIfNeeded(
  messages: Record<string, unknown>[],
  maxChars: number,
  touchedFiles: Set<string> = new Set(),
  isAnthropic = false,
  semanticSummary?: string,
  budgetOpts?: { systemPrompt?: string; tools?: readonly AgentToolSpec[] },
): { compacted: boolean; beforeChars: number; afterChars: number } {
  const overhead = (budgetOpts?.systemPrompt ? estimateWeightedChars(budgetOpts.systemPrompt) : 0)
    + (budgetOpts?.tools?.length ? estimateWeightedChars(JSON.stringify(budgetOpts.tools)) : 0)
  const measure = () => estimateWeightedChars(JSON.stringify(messages)) + overhead
  const beforeChars = measure()
  if (beforeChars <= maxChars) {
    return { compacted: false, beforeChars, afterChars: beforeChars }
  }

  // Phase 1a: shrink older tool outputs beyond the latest 12 messages so active working set stays crisp
  const keepTail = Math.min(12, Math.max(4, messages.length - 1))
  const cutoff = Math.max(1, messages.length - keepTail)
  trimToolOutputsInRange(messages, 1, cutoff, isAnthropic, 500, 360, '已压缩早期工具输出')

  // Phase 1b: trim oversized recent tool outputs BEFORE touching messages[0]
  let afterChars = measure()
  if (afterChars > maxChars) {
    trimToolOutputsInRange(messages, cutoff, messages.length, isAnthropic, 2000, 900, '已压缩超大近期工具输出')
    afterChars = measure()
  }
  if (afterChars > maxChars) {
    trimToolOutputsInRange(messages, cutoff, messages.length, isAnthropic, 600, 360, '已压缩近期工具输出')
    afterChars = measure()
  }

  // Phase 2: fold middle turns into an alternating assistant+user handoff block (zero adjacent same-role user turns)
  if (afterChars > maxChars && messages.length > keepTail + 2) {
    let tailStart = messages.length - keepTail
    while (tailStart > 1 && (!isAnthropic ? messages[tailStart].role === 'tool' : messages[tailStart].role === 'user' && Array.isArray(messages[tailStart].content))) {
      tailStart--
    }
    if (tailStart > 2) {
      const removed = tailStart - 1
      const fallbackText = `[上下文自动压缩：已折叠早期 ${removed} 条历史消息。已修改文件：${[...touchedFiles].join('、') || '暂无'}。请继续推进编码与验证，切勿反复重读已读文件。]`
      const summary = semanticSummary?.trim()
        ? `[上下文语义交接摘要（已折叠 ${removed} 条早期消息；修改文件：${[...touchedFiles].join('、') || '无'}）]\n${semanticSummary.trim()}`
        : fallbackText
      const nextTailRole = messages[tailStart]?.role
      const handoffMessages: Record<string, unknown>[] = nextTailRole === 'user'
        ? [{ role: 'assistant', content: summary }]
        : [
            { role: 'assistant', content: summary },
            { role: 'user', content: '已收到上下文压缩摘要，请继续推进当前工程任务。' },
          ]
      messages.splice(1, removed, ...handoffMessages)
      mergeAdjacentUserMessages(messages)
      afterChars = measure()
    }
  }

  // Phase 3: last-resort guard against massive initial user prompt overflowing small context windows
  if (afterChars > maxChars && typeof messages[0]?.content === 'string') {
    const remainingBudget = Math.max(2000, maxChars - overhead)
    const minBudget = overhead > 0 ? 1200 : 4000
    const budget0 = Math.max(minBudget, Math.floor(remainingBudget * 0.55))
    if (estimateWeightedChars(messages[0].content) > budget0 || messages[0].content.length > budget0) {
      const sliceLimit = estimateWeightedChars(messages[0].content) > messages[0].content.length
        ? Math.max(400, Math.floor(budget0 / 2))
        : budget0
      messages[0] = {
        ...messages[0],
        content: `${messages[0].content.slice(0, sliceLimit)}\n\n...(早期参考附录已按模型窗口上限自动截断，核心目标与契约见上下文及工作区文件)`,
      }
      afterChars = measure()
    }
  }
  mergeAdjacentUserMessages(messages)
  afterChars = measure()
  return { compacted: afterChars < beforeChars, beforeChars, afterChars }
}

type SemanticSummaryResult = {
  summary?: string
  httpCalls: number
  tokens: number
  promptTokens: number
  completionTokens: number
  cachedInputTokens: number
  cacheCreationTokens: number
}

async function generateSemanticCompactionSummary(
  opts: AgentLoopOptions,
  messages: Record<string, unknown>[],
  touchedFiles: Set<string>,
): Promise<SemanticSummaryResult> {
  const empty: SemanticSummaryResult = {
    httpCalls: 0,
    tokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
  }
  if (messages.length < 8) return empty
  const digest = messages.slice(1, -6).map((m, idx) => {
    const role = String(m.role ?? 'msg')
    const raw = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
    return `${idx + 1}. [${role}] ${raw.slice(0, 260).replace(/\s+/g, ' ')}`
  }).join('\n').slice(0, 8000)
  if (!digest.trim()) return empty
  try {
    const conn: NativeConnection = { ...opts.connection, thinking: false }
    const res = await callProvider(
      conn,
      'You compress engineering agent history concisely. Output bullet points preserving: 1) current subgoal, 2) files modified/checked, 3) confirmed interface/test facts or errors, 4) exact next action. Max 180 words.',
      [{ role: 'user', content: `Touched files: ${[...touchedFiles].join(', ') || 'none'}\n\nHistory excerpt:\n${digest}` }],
      [],
      opts.signal,
    )
    const clean = res.text.trim()
    return {
      summary: clean.length >= 20 ? clean.slice(0, 1400) : undefined,
      httpCalls: 1,
      tokens: res.tokens ?? 0,
      promptTokens: res.promptTokens ?? 0,
      completionTokens: res.completionTokens ?? 0,
      cachedInputTokens: res.cachedInputTokens ?? 0,
      cacheCreationTokens: res.cacheCreationTokens ?? 0,
    }
  } catch {
    return empty
  }
}

function canonicalStableJson(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val)
  if (Array.isArray(val)) return `[${val.map(canonicalStableJson).join(',')}]`
  const rec = val as Record<string, unknown>
  const keys = Object.keys(rec).sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStableJson(rec[k])}`).join(',')}}`
}

function extractToolErrorSignature(toolName: string, output: string): string | null {
  const trimmed = output.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return `${toolName}:err:${parsed.error.trim().replace(/\d+/g, '#').slice(0, 120)}`
      }
      if (parsed.passed === false && parsed.exit_code !== undefined && parsed.exit_code !== 0) {
        return `${toolName}:exit:${String(parsed.exit_code)}:${String(parsed.output ?? '').trim().slice(0, 100)}`
      }
    } catch { /* not JSON */ }
  }
  return null
}

/**
 * Sliding-window Doom-Loop / StuckDetector catching consecutive repeats, A-B-A-B cycles,
 * high-frequency repetitions across noisy turns, and identical repeated error outcomes.
 */
export class StuckDetector {
  readonly windowSize: number
  #calls: { sig: string; name: string }[] = []
  #errors: string[] = []

  constructor(windowSize = 12) {
    this.windowSize = Math.max(6, windowSize)
  }

  recordCalls(toolCalls: readonly { name: string; arguments?: Record<string, unknown> }[]): {
    warnMessage?: string
    interventionNote?: string
    abortReason?: string
  } {
    let warnMessage: string | undefined
    let interventionNote: string | undefined

    for (const tc of toolCalls) {
      const sig = `${tc.name}:${canonicalStableJson(tc.arguments ?? {})}`
      this.#calls.push({ sig, name: tc.name })
      if (this.#calls.length > this.windowSize) this.#calls.shift()

      // 1) Consecutive identical tool calls
      let sameTail = 0
      for (let i = this.#calls.length - 1; i >= 0; i--) {
        if (this.#calls[i].sig === sig) sameTail++
        else break
      }
      if (sameTail >= 4) {
        return {
          abortReason: `Doom-Loop 熔断：连续 ${sameTail} 次重复调用 ${tc.name}(${JSON.stringify(tc.arguments ?? {}).slice(0, 120)}) 无进展，已强制终止循环。`,
        }
      }
      if (sameTail === 3) {
        warnMessage = `连续 3 次相同调用 ${tc.name}，注入策略切换纠偏指令`
        interventionNote = `\n[DOOM_LOOP_INTERVENTION] 注意：你已连续 3 次调用完全相同的工具参数 (${tc.name})，第 4 次重复将被强制熔断终止！请先用 read_file / grep_search 检查真实上下文，或切换完全不同的方案。`
      }

      // 2) Repeating multi-step cycles (period 2 = A,B,A,B and period 3 = A,B,C,A,B,C) within sliding window=12
      const n = this.#calls.length
      for (const period of [2, 3]) {
        if (n >= period * 3) {
          const tail3 = this.#calls.slice(n - period * 3)
          const matches3 = tail3.every((entry, idx) => entry.sig === tail3[idx % period].sig)
          const distinct3 = new Set(tail3.slice(0, period).map(e => e.sig)).size
          if (matches3 && distinct3 > 1) {
            const cycleLabel = tail3.slice(0, period).map(e => e.name).join(' → ')
            return {
              abortReason: `Doom-Loop 熔断：滑动窗口(${this.windowSize})内检测到周期循环 [${cycleLabel}] 重复 3 轮无进展，已强制终止循环。`,
            }
          }
        }
        if (n >= period * 2) {
          const tail2 = this.#calls.slice(n - period * 2)
          const matches2 = tail2.every((entry, idx) => entry.sig === tail2[idx % period].sig)
          const distinct2 = new Set(tail2.slice(0, period).map(e => e.sig)).size
          if (matches2 && distinct2 > 1) {
            const cycleLabel = tail2.slice(0, period).map(e => e.name).join(' → ')
            warnMessage = `检测到循环振荡模式 [${cycleLabel}] 已重复 2 轮，第 3 轮将熔断终止`
            interventionNote = `\n[DOOM_LOOP_INTERVENTION] 注意：检测到周期循环调用 [${cycleLabel}] 已往复 2 轮，若继续重复将在第 3 轮被强制熔断！请停下来换用新工具或直接验证问题根因。`
          }
        }
      }

      // 3) Non-consecutive high-frequency calls inside sliding window=12
      const freq = this.#calls.filter(c => c.sig === sig).length
      if (freq >= 5) {
        return {
          abortReason: `Doom-Loop 熔断：最近 ${this.windowSize} 次调用内累计 ${freq} 次重复调用 ${tc.name} 无进展，已强制终止循环。`,
        }
      }
      if (freq === 4 && !warnMessage) {
        warnMessage = `最近 ${this.windowSize} 次调用内已累计 ${freq} 次相同调用 ${tc.name}`
        interventionNote = `\n[DOOM_LOOP_INTERVENTION] 注意：最近 ${this.windowSize} 次调用中已有 ${freq} 次调用完全相同的 ${tc.name}，请勿反复试探同一操作，第 5 次将触发熔断。`
      }
    }

    return { warnMessage, interventionNote }
  }

  recordOutcome(toolName: string, output: string): {
    warnMessage?: string
    interventionNote?: string
    abortReason?: string
  } {
    const errSig = extractToolErrorSignature(toolName, output)
    if (!errSig) return {}
    this.#errors.push(errSig)
    if (this.#errors.length > this.windowSize) this.#errors.shift()
    const count = this.#errors.filter(e => e === errSig).length
    if (count >= 4) {
      return {
        abortReason: `Doom-Loop 熔断：滑动窗口(${this.windowSize})内连续或多次触发相同工具错误 (${errSig.slice(0, 100)}) 达 ${count} 次，已强制终止循环。`,
      }
    }
    if (count === 3) {
      return {
        warnMessage: `最近 ${this.windowSize} 次工具结果中已连续/累计 3 次出现相同错误 (${toolName})`,
        interventionNote: `\n[DOOM_LOOP_INTERVENTION] 注意：工具 ${toolName} 已 3 次返回相同错误 (${errSig.slice(0, 90)})，第 4 次相同失败将强制熔断。请检查前置条件或改用其他路径。`,
      }
    }
    return {}
  }
}

export async function runNativeAgentLoop(opts: AgentLoopOptions): Promise<{
  answer: string
  steps: number
  tokens: number
  model: string
  attestation: LLMAttestation
}> {
  const loopStartedAt = Date.now()
  const maxSteps = opts.maxSteps ?? (opts.workspace ? 25 : 4)
  const maxContextChars = opts.maxContextChars ?? inferModelContextLimitChars(opts.connection.model)
  const tools = opts.disableTools ? [] : toolsForProfile(opts.connection.toolProfile, Boolean(opts.workspace), opts)
  const isAnthropic = opts.connection.protocol === 'anthropic'
  const messages: Record<string, unknown>[] = [{ role: 'user', content: opts.userPrompt }]
  const touchedFiles = new Set<string>()
  const stuckDetector = new StuckDetector(12)
  let sessionAutoApproved = opts.permissionMode !== 'ask'
  let totalTokens = 0
  let promptTokens = 0
  let completionTokens = 0
  let cachedInputTokens = 0
  let cacheCreationTokens = 0
  let parallelToolBatches = 0
  let parallelToolCalls = 0
  let httpCalls = 0
  let quotaStepDownCount = 0
  let sampleRequestId: string | undefined
  let returnedModel = opts.connection.model
  let lastText = ''
  let truncationNudges = 0
  let stopBlockCount = 0

  const buildAttestation = (): LLMAttestation => {
    const prov = classifyConnectionProvenance({
      protocol: opts.connection.protocol,
      baseUrl: opts.connection.baseUrl,
      model: opts.connection.model,
      returnedModel,
    })
    const cacheHitRate = promptTokens > 0
      ? Math.round((Math.min(promptTokens, cachedInputTokens) / promptTokens) * 1000) / 10
      : 0
    const estimatedCostUsd = estimateRunCostUsd(returnedModel || opts.connection.model, {
      promptTokens,
      completionTokens,
      cachedInputTokens,
      totalTokens,
      callKind: prov.callKind,
    })
    return {
      callKind: prov.callKind,
      isMockOrLoopback: prov.isMockOrLoopback,
      endpointHost: prov.endpointHost,
      protocol: opts.connection.protocol,
      requestedModel: opts.connection.model,
      returnedModel,
      httpCalls,
      promptTokens,
      completionTokens,
      cachedInputTokens,
      ...(cacheCreationTokens > 0 ? { cacheCreationTokens } : {}),
      cacheHitRate,
      estimatedCostUsd,
      ...(parallelToolBatches > 0 ? { parallelToolBatches, parallelToolCalls } : {}),
      totalTokens,
      elapsedMs: Date.now() - loopStartedAt,
      quotaStepDownCount,
      ...(sampleRequestId ? { sampleRequestId } : {}),
      ...(prov.warning ? { warning: prov.warning } : {}),
    }
  }

  const contextBudgetOpts = { systemPrompt: opts.systemPrompt, tools }

  const forceEmergencyCompact = (curWeight: number, targetTools: readonly AgentToolSpec[]) => {
    const aggressiveLimit = Math.max(3000, Math.floor(curWeight * 0.5))
    const comp = compactMessagesIfNeeded(messages, aggressiveLimit, touchedFiles, isAnthropic, undefined, {
      systemPrompt: opts.systemPrompt,
      tools: targetTools,
    })
    if (!comp.compacted && messages.length > 3) {
      let tailStart = Math.max(1, messages.length - 4)
      while (tailStart > 1 && (!isAnthropic ? messages[tailStart].role === 'tool' : messages[tailStart].role === 'user' && Array.isArray(messages[tailStart].content))) {
        tailStart--
      }
      if (tailStart > 1) {
        const nextRole = messages[tailStart]?.role
        const filler = nextRole === 'user'
          ? [{ role: 'assistant', content: `[紧急上下文压缩：触发长度超限 HTTP 400，已折叠 ${tailStart - 1} 条早期历史。]` }]
          : [
              { role: 'assistant', content: `[紧急上下文压缩：触发长度超限 HTTP 400，已折叠 ${tailStart - 1} 条早期历史。]` },
              { role: 'user', content: '已收到紧急上下文压缩提示，请仅保留关键操作并继续推进。' },
            ]
        messages.splice(1, tailStart - 1, ...filler)
        mergeAdjacentUserMessages(messages)
      }
    }
    return estimateWeightedChars(JSON.stringify(messages))
  }

  for (let step = 1; step <= maxSteps; step++) {
    if (opts.signal?.aborted) throw new Error('运行已被中止')

    const estimatedNow = estimateWeightedChars(JSON.stringify(messages))
      + estimateWeightedChars(opts.systemPrompt || '')
      + (tools.length ? estimateWeightedChars(JSON.stringify(tools)) : 0)
    if (step > 2 && estimatedNow > maxContextChars) {
      let semantic: string | undefined
      if (messages.length > 10) {
        const semRes = await generateSemanticCompactionSummary(opts, messages, touchedFiles)
        httpCalls += semRes.httpCalls
        totalTokens += semRes.tokens
        promptTokens += semRes.promptTokens
        completionTokens += semRes.completionTokens
        cachedInputTokens += semRes.cachedInputTokens
        cacheCreationTokens += semRes.cacheCreationTokens
        semantic = semRes.summary
      }
      const comp = compactMessagesIfNeeded(messages, maxContextChars, touchedFiles, isAnthropic, semantic, contextBudgetOpts)
      if (comp.compacted) {
        opts.onEvent?.('compaction', `[第 ${step} 步] 上下文自动压缩（${semantic ? 'LLM 语义摘要' : '窗口折叠'}）：${comp.beforeChars} → ${comp.afterChars} 字符`)
      }
    }

    const stripReadonlyTools = step === maxSteps && maxSteps > 1 && (opts.connection.toolProfile === 'readonly' || opts.permissionMode === 'plan') && tools.length > 0
    if (stripReadonlyTools) {
      pushUserMessageSafe(messages, '研究步数已达上限，本轮不再提供工具调用。请停止调用任何工具，直接依据已掌握信息输出最终完整交付结果。')
    }
    const stepTools = stripReadonlyTools ? [] : tools

    let reply!: ProviderResponse
    for (let overflowRetry = 0; overflowRetry < 3; overflowRetry++) {
      httpCalls++
      try {
        reply = await callProvider(opts.connection, opts.systemPrompt, messages, stepTools, opts.signal, opts.onDelta, step)
        break
      } catch (err) {
        const e = err as { status?: number; isContextOverflow?: boolean }
        const msg = err instanceof Error ? err.message : String(err)
        const isOverflow = e?.status === 400 && (e.isContextOverflow || isContextOverflowErrorText(msg))
        if (!isOverflow || overflowRetry >= 2) throw err
        const beforeW = estimateWeightedChars(JSON.stringify(messages)) + estimateWeightedChars(opts.systemPrompt || '')
        const afterW = forceEmergencyCompact(beforeW, stepTools)
        opts.onEvent?.('compaction', `[第 ${step} 步] ⚡ 触发 HTTP 400 紧急上下文压缩重试 (${beforeW} → ${afterW} 字符)`)
      }
    }
    if (reply.tokens) totalTokens += reply.tokens
    if (reply.promptTokens) promptTokens += reply.promptTokens
    if (reply.completionTokens) completionTokens += reply.completionTokens
    if (reply.cachedInputTokens) cachedInputTokens += reply.cachedInputTokens
    if (reply.cacheCreationTokens) cacheCreationTokens += reply.cacheCreationTokens
    if (reply.quotaStepDown) quotaStepDownCount++
    if (!sampleRequestId && reply.requestId) sampleRequestId = reply.requestId
    if (reply.model) returnedModel = reply.model
    if (reply.text.trim()) lastText = reply.text.trim()

    if (!reply.toolCalls.length) {
      const truncatedWithoutOutput = opts.workspace && tools.length > 0 && (reply.finishReason === 'length' || (!reply.text.trim() && Boolean(reply.reasoning)))
      if (truncatedWithoutOutput && truncationNudges < 3 && step < maxSteps) {
        truncationNudges++
        opts.onEvent?.('output', `[第 ${step} 步] 输出达到长度上限或思考未输出工具调用，已自动续写引导（第 ${truncationNudges} 次）`)
        if (messages[messages.length - 1]?.role !== 'assistant') {
          messages.push({ role: 'assistant', content: reply.text.trim() || '(输出达到长度上限，尚未发出工具调用)' })
        }
        pushUserMessageSafe(
          messages,
          '上一轮思考过长导致未输出工具调用。请保持思考非常简短，立即分批调用 edit_file / apply_patch / write_file 落盘，完成后运行验收并 submit_deliverable。',
        )
        continue
      }
      if (opts.workspace && opts.enableHooks !== false) {
        const stopHook = await executeWorkspaceHooks(opts.workspace, 'Stop', {
          toolOutput: lastText,
          signal: opts.signal,
          trustWorkspaceConfig: opts.trustWorkspaceConfig,
          approvedTrustHash: opts.approvedTrustHash,
        })
        if (stopHook.blocked && step < maxSteps && stopBlockCount < 4) {
          stopBlockCount++
          opts.onEvent?.('hook', `[第 ${step} 步] 🛑 Stop Hook 拦截结束: ${stopHook.reason || ''}`)
          if (messages[messages.length - 1]?.role !== 'assistant') {
            messages.push({ role: 'assistant', content: lastText || '(准备结束任务)' })
          }
          pushUserMessageSafe(
            messages,
            `[Stop Hook 拦截继续执行]: ${stopHook.reason || '收尾检查尚未通过，请继续修复问题后再完成。'}`,
          )
          continue
        }
      }
      opts.onEvent?.('output', `[第 ${step} 步] ${lastText.slice(0, 600)}`)
      return { answer: lastText, steps: step, tokens: totalTokens, model: returnedModel, attestation: buildAttestation() }
    }

    // Doom-loop circuit breaker (StuckDetector window=12: consecutive, A-B-A-B cycle, window freq, repeated errors)
    const callCheck = stuckDetector.recordCalls(reply.toolCalls)
    if (callCheck.abortReason) {
      opts.onEvent?.('doom_loop', `[第 ${step} 步] 🔴 ${callCheck.abortReason}`)
      throw new Error(callCheck.abortReason)
    }
    let doomInterventionNote = ''
    if (callCheck.warnMessage) {
      opts.onEvent?.('doom_loop', `[第 ${step} 步] ⚠️ Doom-Loop 预警：${callCheck.warnMessage}`)
      doomInterventionNote = callCheck.interventionNote ?? ''
    }

    let pendingErrorAbort: string | undefined
    const runStepTools = async () => {
      const batchRun = await executeToolCallsBatch(
        reply.toolCalls,
        async tc => {
          opts.onEvent?.('tool', `[第 ${step} 步] 调用 ${tc.name}(${JSON.stringify(tc.arguments).slice(0, 220)})`)
          const preDenied = checkToolPermission(tc, opts)
          if (preDenied) {
            return { output: JSON.stringify({ error: preDenied }) }
          }
          if (opts.workspace && opts.enableHooks !== false) {
            const preHook = await executeWorkspaceHooks(opts.workspace, 'PreToolUse', {
              toolName: tc.name,
              toolInput: tc.arguments,
              signal: opts.signal,
              trustWorkspaceConfig: opts.trustWorkspaceConfig,
              approvedTrustHash: opts.approvedTrustHash,
            })
            if (preHook.blocked) {
              const blockedOut = JSON.stringify({ error: `PreToolUse Hook 拦截：${preHook.reason || '策略阻止执行'}` })
              opts.onEvent?.('hook', `[第 ${step} 步] 🛑 PreToolUse 拦截 ${tc.name}: ${preHook.reason || ''}`)
              return { output: blockedOut }
            }
          }
          if (opts.permissionMode === 'ask' && !sessionAutoApproved && requiresAskApproval(tc.name)) {
            if (!opts.onApprovalRequired) {
              return { output: JSON.stringify({ error: `Ask 权限模式要求人类确认 ${tc.name}，但当前通道未绑定审批处理器。` }) }
            }
            const { riskLevel, previewDiff } = buildToolApprovalPreview(tc)
            opts.onEvent?.('approval', `[第 ${step} 步] ⏸ 等待人工确认 ${tc.name} (${riskLevel})`)
            const dec = await opts.onApprovalRequired({
              step,
              toolName: tc.name,
              args: tc.arguments,
              riskLevel,
              previewDiff,
            })
            if (dec.decision === 'approved_session') {
              sessionAutoApproved = true
              opts.onEvent?.('approval', `[第 ${step} 步] ✅ 用户已授权本轮会话自动放行后续修改`)
            } else if (dec.decision === 'rejected') {
              const rejOut = JSON.stringify({ error: `用户拒绝执行 ${tc.name}：${dec.reason || '未获授权，请调整方案或改为只读调研'}` })
              opts.onEvent?.('approval', `[第 ${step} 步] ❌ 用户拒绝 ${tc.name}：${dec.reason || ''}`)
              return { output: rejOut }
            } else {
              opts.onEvent?.('approval', `[第 ${step} 步] ✅ 用户批准执行 ${tc.name}`)
            }
          }

          const res = await executeTool(tc, opts, step, { preApproved: true })
          if (res.touched) touchedFiles.add(res.touched)
          if (opts.workspace && opts.enableHooks !== false) {
            const postHook = await executeWorkspaceHooks(opts.workspace, 'PostToolUse', {
              toolName: tc.name,
              toolInput: tc.arguments,
              toolOutput: res.output,
              signal: opts.signal,
              trustWorkspaceConfig: opts.trustWorkspaceConfig,
              approvedTrustHash: opts.approvedTrustHash,
            })
            if (postHook.blocked) {
              res.submitted = undefined
              opts.onEvent?.('hook', `[第 ${step} 步] 🛑 PostToolUse 拦截 ${tc.name}: ${postHook.reason || ''}`)
              res.output = JSON.stringify({
                blockedByHook: 'PostToolUse',
                error: postHook.reason || 'PostToolUse hook blocked output',
                output: res.output.slice(0, Math.max(1000, maxToolOutput - 500)),
              })
            } else if (postHook.systemMessages.length) {
              res.output = `${res.output}\n[PostToolUse Hook]: ${postHook.systemMessages.join(' | ')}`.slice(0, maxToolOutput)
            }
          }
          if (res.submitted && opts.workspace && opts.enableHooks !== false) {
            const stopHook = await executeWorkspaceHooks(opts.workspace, 'Stop', {
              toolOutput: res.submitted,
              signal: opts.signal,
              trustWorkspaceConfig: opts.trustWorkspaceConfig,
              approvedTrustHash: opts.approvedTrustHash,
            })
            if (stopHook.blocked && step < maxSteps && stopBlockCount < 4) {
              stopBlockCount++
              opts.onEvent?.('hook', `[第 ${step} 步] 🛑 Stop Hook 拦截结束: ${stopHook.reason || ''}`)
              res.submitted = undefined
              res.output = JSON.stringify({
                ok: false,
                blockedByHook: 'Stop',
                error: stopHook.reason || 'Stop hook blocked completion',
              })
            }
          }
          if (WORKSPACE_MUTATING_TOOLS.has(tc.name) && (res.touched || tc.name === 'run_shell') && opts.onStepCheckpoint) {
            try { await opts.onStepCheckpoint({ step, toolName: tc.name, touchedPath: res.touched }) } catch { /* non-fatal */ }
          }
          const outcomeCheck = stuckDetector.recordOutcome(tc.name, res.output)
          if (outcomeCheck.abortReason && !pendingErrorAbort) {
            pendingErrorAbort = outcomeCheck.abortReason
          } else if (outcomeCheck.warnMessage) {
            opts.onEvent?.('doom_loop', `[第 ${step} 步] ⚠️ Doom-Loop 预警：${outcomeCheck.warnMessage}`)
            res.output = `${res.output}${outcomeCheck.interventionNote ?? ''}`.slice(0, maxToolOutput)
          }
          if (doomInterventionNote) {
            res.output = `${res.output}${doomInterventionNote}`.slice(0, maxToolOutput)
          }
          opts.onEvent?.('tool', `[第 ${step} 步] ${tc.name} → ${res.output.slice(0, 300)}`)
          return res
        },
        {
          signal: opts.signal,
          onParallelBatch: batch => {
            opts.onEvent?.('tool', `[第 ${step} 步] ⚡ 并行执行 ${batch.length} 项只读工具：${batch.map(b => b.name).join(' · ')}`)
          },
          shouldStopAfter: res => Boolean(res.submitted),
        },
      )
      parallelToolBatches += batchRun.parallelBatches
      parallelToolCalls += batchRun.parallelCalls
      if (pendingErrorAbort) {
        opts.onEvent?.('doom_loop', `[第 ${step} 步] 🔴 ${pendingErrorAbort}`)
        throw new Error(pendingErrorAbort)
      }
      return batchRun.results
    }

    if (isAnthropic) {
      const assistantContent: Record<string, unknown>[] = []
      for (const tb of reply.thinkingBlocks ?? []) {
        assistantContent.push(tb)
      }
      if (reply.text) assistantContent.push({ type: 'text', text: reply.text })
      for (const tc of reply.toolCalls) {
        assistantContent.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments })
      }
      messages.push({ role: 'assistant', content: assistantContent })
      const executed = await runStepTools()
      const toolResults: Record<string, unknown>[] = []
      for (const { call: tc, result: res } of executed) {
        if (res.submitted) {
          return { answer: res.submitted, steps: step, tokens: totalTokens, model: returnedModel, attestation: buildAttestation() }
        }
        toolResults.push({ type: 'tool_result', tool_use_id: tc.id, content: res.output })
      }
      messages.push({ role: 'user', content: toolResults })
    } else {
      messages.push({
        role: 'assistant',
        content: reply.text || null,
        ...(reply.reasoning ? { reasoning_content: reply.reasoning } : {}),
        tool_calls: reply.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        })),
      })
      const executed = await runStepTools()
      for (const { call: tc, result: res } of executed) {
        if (res.submitted) {
          return { answer: res.submitted, steps: step, tokens: totalTokens, model: returnedModel, attestation: buildAttestation() }
        }
        messages.push({ role: 'tool', tool_call_id: tc.id, content: res.output })
      }
    }
  }

  return {
    answer: lastText || '已达到最大执行步数，保留当前工作区现场。',
    steps: maxSteps,
    tokens: totalTokens,
    model: returnedModel,
    attestation: buildAttestation(),
  }
}
