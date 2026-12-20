import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { delimiter, dirname, join, resolve, sep } from 'node:path'

export type MCPTransportKind = 'stdio' | 'http' | 'sse'

export type MCPServerConfig = {
  id: string
  name: string
  command: string
  args: string[]
  envKeys: string[]
  enabled: boolean
  transport?: MCPTransportKind
  url?: string
  headers?: Record<string, string>
  source?: string
  toolsCache?: MCPToolInfo[]
  lastError?: string
  updatedAt?: string
}

export type MCPToolInfo = {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export type MCPResourceInfo = {
  uri: string
  name: string
  description?: string
  mimeType?: string
}

export type MCPPromptInfo = {
  name: string
  description?: string
  arguments?: { name: string; description?: string; required?: boolean }[]
}

export type ActiveMCPTool = MCPToolInfo & {
  serverId: string
  serverName: string
  exposedName: string
}

export interface MCPClientInterface {
  initialize(): Promise<void>
  listTools(): Promise<MCPToolInfo[]>
  callTool(name: string, args: Record<string, unknown>): Promise<string>
  listResources(): Promise<MCPResourceInfo[]>
  readResource(uri: string): Promise<string>
  listPrompts(): Promise<MCPPromptInfo[]>
  getPrompt(name: string, args?: Record<string, string>): Promise<string>
  close(): Promise<void>
}

function buildSafeEnv(command: string, envKeys: string[]): NodeJS.ProcessEnv {
  const path = [dirname(command), process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin']
    .filter(Boolean).join(delimiter)
  const env: NodeJS.ProcessEnv = {
    PATH: path,
    HOME: process.env.HOME ?? '/tmp',
    LANG: 'en_US.UTF-8',
  }
  for (const key of envKeys) {
    if (/^[A-Z][A-Z0-9_]*$/.test(key) && process.env[key]) {
      env[key] = process.env[key]
    }
  }
  return env
}

/**
 * Resolves an MCP executable either from an explicit file path OR from PATH (`npx`, `uvx`, `node`, `python3`).
 */
export function validateMCPCommand(command: string): string {
  const raw = command.trim()
  if (!raw) throw new Error('MCP Server 命令不能为空')
  if (raw.includes('/') || raw.includes('\\') || raw.startsWith('.')) {
    const full = resolve(raw)
    accessSync(full, constants.X_OK)
    if (!statSync(full).isFile()) throw new Error('MCP Server 可执行文件无效')
    return full
  }
  const pathDirs = (process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin').split(delimiter).filter(Boolean)
  for (const dir of pathDirs) {
    const candidate = join(dir, raw)
    try {
      accessSync(candidate, constants.X_OK)
      if (statSync(candidate).isFile()) return candidate
    } catch { /* check next PATH dir */ }
  }
  throw new Error(`未在系统 PATH 中找到可执行的 MCP 命令：${raw}`)
}

/**
 * Auto-discovers `.mcp.json` and `.cursor/mcp.json` workspace MCP definitions safely inside workspace boundaries.
 */
export function loadWorkspaceMCPConfigs(workspace?: string | null): MCPServerConfig[] {
  if (!workspace || !existsSync(workspace)) return []
  let canonicalRoot: string
  try { canonicalRoot = realpathSync(resolve(workspace)) } catch { return [] }

  const out: MCPServerConfig[] = []
  const seenIds = new Set<string>()
  for (const rel of ['.mcp.json', '.cursor/mcp.json']) {
    const candidate = join(canonicalRoot, rel)
    if (!existsSync(candidate)) continue
    let realFile: string
    try {
      realFile = realpathSync(candidate)
      if (realFile !== canonicalRoot && !realFile.startsWith(canonicalRoot + sep)) continue
      const parsed = JSON.parse(readFileSync(realFile, 'utf8')) as { mcpServers?: Record<string, Record<string, unknown>> }
      const servers = parsed?.mcpServers
      if (!servers || typeof servers !== 'object') continue
      for (const [key, cfg] of Object.entries(servers)) {
        if (!cfg || typeof cfg !== 'object' || cfg.disabled === true) continue
        const cleanId = `ws_${key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`
        if (seenIds.has(cleanId)) continue
        const rawUrl = typeof cfg.url === 'string' ? cfg.url.trim() : ''
        const rawCmd = typeof cfg.command === 'string' ? cfg.command.trim() : ''
        if (!rawUrl && !rawCmd) continue
        seenIds.add(cleanId)
        const envObj = (cfg.env && typeof cfg.env === 'object') ? cfg.env as Record<string, unknown> : {}
        const envKeys = Object.keys(envObj).filter(k => /^[A-Z][A-Z0-9_]*$/.test(k))
        const rawHeaders = (cfg.headers && typeof cfg.headers === 'object') ? cfg.headers as Record<string, string> : undefined
        const transport: MCPTransportKind = rawUrl
          ? (cfg.type === 'sse' || cfg.transport === 'sse' ? 'sse' : 'http')
          : 'stdio'
        out.push({
          id: cleanId,
          name: key,
          command: rawCmd,
          args: Array.isArray(cfg.args) ? cfg.args.map(a => String(a)) : [],
          envKeys,
          enabled: true,
          transport,
          ...(rawUrl ? { url: rawUrl } : {}),
          ...(rawHeaders ? { headers: rawHeaders } : {}),
          source: rel,
        })
      }
    } catch { /* ignore malformed workspace .mcp.json */ }
  }
  return out
}

export class StdioMCPClient implements MCPClientInterface {
  #child: ChildProcessWithoutNullStreams
  #nextId = 1
  #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  #stderr = ''
  #closed = false

  constructor(config: MCPServerConfig, cwd?: string) {
    const exe = validateMCPCommand(config.command)
    this.#child = spawn(exe, config.args, {
      cwd: cwd ?? process.cwd(),
      env: buildSafeEnv(exe, config.envKeys),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const rl = createInterface({ input: this.#child.stdout })
    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed) return
      let msg: Record<string, unknown>
      try { msg = JSON.parse(trimmed) } catch { return }
      if (typeof msg.id === 'number' && this.#pending.has(msg.id)) {
        const entry = this.#pending.get(msg.id)!
        this.#pending.delete(msg.id)
        if ('error' in msg && msg.error) {
          const errObj = msg.error as { message?: string }
          entry.reject(new Error(`MCP 错误：${errObj.message ?? JSON.stringify(msg.error)}`))
        } else {
          entry.resolve(msg.result ?? {})
        }
      }
    })
    this.#child.stderr.setEncoding('utf8')
    this.#child.stderr.on('data', chunk => {
      this.#stderr = (this.#stderr + chunk).slice(-2000)
    })
    this.#child.once('close', code => {
      this.#closed = true
      for (const entry of this.#pending.values()) {
        entry.reject(new Error(`MCP 进程已退出 (code=${String(code)}) ${this.#stderr.trim()}`))
      }
      this.#pending.clear()
    })
  }

  request(method: string, params: Record<string, unknown> = {}, timeoutMs = 15000): Promise<Record<string, unknown>> {
    if (this.#closed) return Promise.reject(new Error('MCP 连接已关闭'))
    const id = this.#nextId++
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        if (this.#pending.delete(id)) rejectReq(new Error(`MCP 请求超时：${method}`))
      }, timeoutMs)
      timer.unref()
      this.#pending.set(id, {
        resolve: v => { clearTimeout(timer); resolveReq(v as Record<string, unknown>) },
        reject: err => { clearTimeout(timer); rejectReq(err) },
      })
      this.#child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  notify(method: string, params: Record<string, unknown> = {}) {
    if (!this.#closed) {
      this.#child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    }
  }

  async initialize(): Promise<void> {
    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'bench-studio', version: '0.52.0' },
    })
    this.notify('notifications/initialized', {})
  }

  async listTools(): Promise<MCPToolInfo[]> {
    const res = await this.request('tools/list', {})
    const tools = Array.isArray(res.tools) ? res.tools : []
    return tools.map((t: Record<string, unknown>) => ({
      name: String(t.name ?? ''),
      description: typeof t.description === 'string' ? t.description : '',
      inputSchema: (t.inputSchema && typeof t.inputSchema === 'object') ? t.inputSchema as Record<string, unknown> : { type: 'object', properties: {} },
    })).filter(t => Boolean(t.name))
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const res = await this.request('tools/call', { name, arguments: args }, 30000)
    const content = Array.isArray(res.content) ? res.content : []
    const text = content
      .map((c: Record<string, unknown>) => c.type === 'text' ? String(c.text ?? '') : JSON.stringify(c))
      .join('\n')
    if (res.isError) throw new Error(text || 'MCP 工具返回错误')
    return text || JSON.stringify(res)
  }

  async listResources(): Promise<MCPResourceInfo[]> {
    try {
      const res = await this.request('resources/list', {}, 8000)
      const list = Array.isArray(res.resources) ? res.resources : []
      return list.map((r: Record<string, unknown>) => ({
        uri: String(r.uri ?? ''),
        name: String(r.name ?? r.uri ?? ''),
        description: typeof r.description === 'string' ? r.description : undefined,
        mimeType: typeof r.mimeType === 'string' ? r.mimeType : undefined,
      })).filter(r => Boolean(r.uri))
    } catch { return [] }
  }

  async readResource(uri: string): Promise<string> {
    const res = await this.request('resources/read', { uri }, 15000)
    const contents = Array.isArray(res.contents) ? res.contents : []
    if (!contents.length) return JSON.stringify(res)
    return contents.map((c: Record<string, unknown>) => typeof c.text === 'string' ? c.text : JSON.stringify(c)).join('\n')
  }

  async listPrompts(): Promise<MCPPromptInfo[]> {
    try {
      const res = await this.request('prompts/list', {}, 8000)
      const list = Array.isArray(res.prompts) ? res.prompts : []
      return list.map((p: Record<string, unknown>) => ({
        name: String(p.name ?? ''),
        description: typeof p.description === 'string' ? p.description : undefined,
        arguments: Array.isArray(p.arguments) ? p.arguments as MCPPromptInfo['arguments'] : undefined,
      })).filter(p => Boolean(p.name))
    } catch { return [] }
  }

  async getPrompt(name: string, args: Record<string, string> = {}): Promise<string> {
    const res = await this.request('prompts/get', { name, arguments: args }, 15000)
    const msgs = Array.isArray(res.messages) ? res.messages : []
    if (!msgs.length) return JSON.stringify(res)
    return msgs.map((m: Record<string, unknown>) => {
      const c = (m.content ?? {}) as Record<string, unknown>
      return `[${String(m.role ?? 'user')}] ${typeof c.text === 'string' ? c.text : JSON.stringify(c)}`
    }).join('\n')
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    try { this.#child.stdin.end() } catch { /* ignore */ }
    await new Promise<void>(done => {
      const t = setTimeout(() => {
        try { this.#child.kill('SIGKILL') } catch { /* ignore */ }
        done()
      }, 600)
      t.unref()
      this.#child.once('close', () => { clearTimeout(t); done() })
      try { this.#child.kill('SIGTERM') } catch { clearTimeout(t); done() }
    })
  }
}

/**
 * Streamable HTTP / SSE JSON-RPC MCP client for remote or local HTTP MCP endpoints.
 */
export class HttpMCPClient implements MCPClientInterface {
  #url: string
  #headers: Record<string, string>
  #sessionId: string | null = null
  #nextId = 1

  constructor(config: MCPServerConfig) {
    const raw = (config.url || config.command || '').trim()
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('HTTP MCP URL 仅支持 http/https')
    this.#url = u.toString()
    this.#headers = { ...(config.headers ?? {}) }
  }

  async request(method: string, params: Record<string, unknown> = {}, timeoutMs = 15000): Promise<Record<string, unknown>> {
    const id = this.#nextId++
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...this.#headers,
      ...(this.#sessionId ? { 'Mcp-Session-Id': this.#sessionId } : {}),
    }
    const res = await fetch(this.#url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) this.#sessionId = sid
    const text = await res.text()
    if (!res.ok) throw new Error(`HTTP MCP (${res.status}): ${text.slice(0, 300)}`)
    const ct = res.headers.get('content-type') ?? ''
    let payloadObj: Record<string, unknown> | null = null
    if (ct.includes('text/event-stream')) {
      for (const line of text.split('\n')) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        const rawJson = t.slice(5).trim()
        if (!rawJson || rawJson === '[DONE]') continue
        try {
          const parsed = JSON.parse(rawJson) as Record<string, unknown>
          if (parsed.id === id || 'result' in parsed || 'error' in parsed) payloadObj = parsed
        } catch { /* ignore SSE ping */ }
      }
    } else if (text.trim()) {
      payloadObj = JSON.parse(text) as Record<string, unknown>
    }
    if (!payloadObj) return {}
    if ('error' in payloadObj && payloadObj.error) {
      const errObj = payloadObj.error as { message?: string }
      throw new Error(`MCP 错误：${errObj.message ?? JSON.stringify(payloadObj.error)}`)
    }
    return (payloadObj.result as Record<string, unknown>) ?? {}
  }

  async initialize(): Promise<void> {
    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'bench-studio', version: '0.52.0' },
    })
  }

  async listTools(): Promise<MCPToolInfo[]> {
    const res = await this.request('tools/list', {})
    const tools = Array.isArray(res.tools) ? res.tools : []
    return tools.map((t: Record<string, unknown>) => ({
      name: String(t.name ?? ''),
      description: typeof t.description === 'string' ? t.description : '',
      inputSchema: (t.inputSchema && typeof t.inputSchema === 'object') ? t.inputSchema as Record<string, unknown> : { type: 'object', properties: {} },
    })).filter(t => Boolean(t.name))
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const res = await this.request('tools/call', { name, arguments: args }, 30000)
    const content = Array.isArray(res.content) ? res.content : []
    const text = content
      .map((c: Record<string, unknown>) => c.type === 'text' ? String(c.text ?? '') : JSON.stringify(c))
      .join('\n')
    if (res.isError) throw new Error(text || 'MCP 工具返回错误')
    return text || JSON.stringify(res)
  }

  async listResources(): Promise<MCPResourceInfo[]> {
    try {
      const res = await this.request('resources/list', {}, 8000)
      const list = Array.isArray(res.resources) ? res.resources : []
      return list.map((r: Record<string, unknown>) => ({
        uri: String(r.uri ?? ''),
        name: String(r.name ?? r.uri ?? ''),
        description: typeof r.description === 'string' ? r.description : undefined,
        mimeType: typeof r.mimeType === 'string' ? r.mimeType : undefined,
      })).filter(r => Boolean(r.uri))
    } catch { return [] }
  }

  async readResource(uri: string): Promise<string> {
    const res = await this.request('resources/read', { uri }, 15000)
    const contents = Array.isArray(res.contents) ? res.contents : []
    if (!contents.length) return JSON.stringify(res)
    return contents.map((c: Record<string, unknown>) => typeof c.text === 'string' ? c.text : JSON.stringify(c)).join('\n')
  }

  async listPrompts(): Promise<MCPPromptInfo[]> {
    try {
      const res = await this.request('prompts/list', {}, 8000)
      const list = Array.isArray(res.prompts) ? res.prompts : []
      return list.map((p: Record<string, unknown>) => ({
        name: String(p.name ?? ''),
        description: typeof p.description === 'string' ? p.description : undefined,
        arguments: Array.isArray(p.arguments) ? p.arguments as MCPPromptInfo['arguments'] : undefined,
      })).filter(p => Boolean(p.name))
    } catch { return [] }
  }

  async getPrompt(name: string, args: Record<string, string> = {}): Promise<string> {
    const res = await this.request('prompts/get', { name, arguments: args }, 15000)
    const msgs = Array.isArray(res.messages) ? res.messages : []
    if (!msgs.length) return JSON.stringify(res)
    return msgs.map((m: Record<string, unknown>) => {
      const c = (m.content ?? {}) as Record<string, unknown>
      return `[${String(m.role ?? 'user')}] ${typeof c.text === 'string' ? c.text : JSON.stringify(c)}`
    }).join('\n')
  }

  async close(): Promise<void> {}
}

function createMCPClient(config: MCPServerConfig, cwd?: string): MCPClientInterface {
  const isHttp = config.transport === 'http' || config.transport === 'sse' || /^https?:\/\//i.test((config.url || config.command || '').trim())
  return isHttp ? new HttpMCPClient(config) : new StdioMCPClient(config, cwd)
}

export async function probeMCPServer(config: MCPServerConfig, cwd?: string): Promise<MCPToolInfo[]> {
  const client = createMCPClient(config, cwd)
  try {
    await client.initialize()
    return await client.listTools()
  } finally {
    await client.close()
  }
}

export class MCPPool {
  #clients = new Map<string, MCPClientInterface>()
  #tools = new Map<string, ActiveMCPTool>()
  #resources = new Map<string, { serverId: string; info: MCPResourceInfo }>()
  #prompts = new Map<string, { serverId: string; info: MCPPromptInfo }>()

  async connectAll(configs: MCPServerConfig[], cwd?: string): Promise<{ tools: ActiveMCPTool[]; resources: number; prompts: number; errors: { id: string; error: string }[] }> {
    const errors: { id: string; error: string }[] = []
    for (const cfg of configs) {
      if (!cfg.enabled) continue
      try {
        const client = createMCPClient(cfg, cwd)
        await client.initialize()
        const [serverTools, serverResources, serverPrompts] = await Promise.all([
          client.listTools(),
          client.listResources(),
          client.listPrompts(),
        ])
        this.#clients.set(cfg.id, client)
        const safePrefix = cfg.id.replace(/[^a-zA-Z0-9_]/g, '_')
        for (const t of serverTools) {
          const safeTool = t.name.replace(/[^a-zA-Z0-9_]/g, '_')
          const exposedName = `mcp__${safePrefix}__${safeTool}`
          this.#tools.set(exposedName, {
            ...t,
            serverId: cfg.id,
            serverName: cfg.name,
            exposedName,
          })
        }
        for (const r of serverResources) {
          this.#resources.set(`${cfg.id}:${r.uri}`, { serverId: cfg.id, info: r })
        }
        for (const p of serverPrompts) {
          this.#prompts.set(`${cfg.id}:${p.name}`, { serverId: cfg.id, info: p })
        }
      } catch (err) {
        errors.push({ id: cfg.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return {
      tools: [...this.#tools.values()],
      resources: this.#resources.size,
      prompts: this.#prompts.size,
      errors,
    }
  }

  listExposedTools(): ActiveMCPTool[] {
    return [...this.#tools.values()]
  }

  listResources(): { serverId: string; info: MCPResourceInfo }[] {
    return [...this.#resources.values()]
  }

  listPrompts(): { serverId: string; info: MCPPromptInfo }[] {
    return [...this.#prompts.values()]
  }

  async call(exposedName: string, args: Record<string, unknown>): Promise<string> {
    const meta = this.#tools.get(exposedName)
    if (!meta) throw new Error(`未知 MCP 工具：${exposedName}`)
    const client = this.#clients.get(meta.serverId)
    if (!client) throw new Error(`MCP 服务未连接：${meta.serverId}`)
    return client.callTool(meta.name, args)
  }

  async readResource(serverId: string, uri: string): Promise<string> {
    const client = this.#clients.get(serverId)
    if (!client) throw new Error(`MCP 服务未连接：${serverId}`)
    return client.readResource(uri)
  }

  async getPrompt(serverId: string, name: string, args: Record<string, string> = {}): Promise<string> {
    const client = this.#clients.get(serverId)
    if (!client) throw new Error(`MCP 服务未连接：${serverId}`)
    return client.getPrompt(name, args)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.#clients.values()].map(c => c.close()))
    this.#clients.clear()
    this.#tools.clear()
    this.#resources.clear()
    this.#prompts.clear()
  }
}
