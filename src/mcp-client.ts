import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { delimiter, dirname, resolve } from 'node:path'

export type MCPServerConfig = {
  id: string
  name: string
  command: string
  args: string[]
  envKeys: string[]
  enabled: boolean
  toolsCache?: MCPToolInfo[]
  lastError?: string
  updatedAt?: string
}

export type MCPToolInfo = {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export type ActiveMCPTool = MCPToolInfo & {
  serverId: string
  serverName: string
  exposedName: string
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

export function validateMCPCommand(command: string): string {
  const full = resolve(command.trim())
  accessSync(full, constants.X_OK)
  if (!statSync(full).isFile()) throw new Error('MCP Server 可执行文件无效')
  return full
}

export class StdioMCPClient {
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
      clientInfo: { name: 'agent-team-harness', version: '0.4.0' },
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

export async function probeMCPServer(config: MCPServerConfig, cwd?: string): Promise<MCPToolInfo[]> {
  const client = new StdioMCPClient(config, cwd)
  try {
    await client.initialize()
    return await client.listTools()
  } finally {
    await client.close()
  }
}

export class MCPPool {
  #clients = new Map<string, StdioMCPClient>()
  #tools = new Map<string, ActiveMCPTool>()

  async connectAll(configs: MCPServerConfig[], cwd?: string): Promise<{ tools: ActiveMCPTool[]; errors: { id: string; error: string }[] }> {
    const errors: { id: string; error: string }[] = []
    for (const cfg of configs) {
      if (!cfg.enabled) continue
      try {
        const client = new StdioMCPClient(cfg, cwd)
        await client.initialize()
        const serverTools = await client.listTools()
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
      } catch (err) {
        errors.push({ id: cfg.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { tools: [...this.#tools.values()], errors }
  }

  listExposedTools(): ActiveMCPTool[] {
    return [...this.#tools.values()]
  }

  async call(exposedName: string, args: Record<string, unknown>): Promise<string> {
    const meta = this.#tools.get(exposedName)
    if (!meta) throw new Error(`未知 MCP 工具：${exposedName}`)
    const client = this.#clients.get(meta.serverId)
    if (!client) throw new Error(`MCP 服务未连接：${meta.serverId}`)
    return client.callTool(meta.name, args)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.#clients.values()].map(c => c.close()))
    this.#clients.clear()
    this.#tools.clear()
  }
}
