import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { normalizeGateMessageToEn, resolveGitDiffRefs, verifyWorkspace } from './cli.ts'

export type McpToolDefinition = {
  name: string
  description: string
  inputSchema: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
    additionalProperties?: boolean
  }
}

export type McpToolCallResult = {
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

export type JsonRpcRequest = {
  jsonrpc?: string
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export type JsonRpcResponse = {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

const SERVER_VERSION = (() => {
  try {
    return String((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.54.0')
  } catch {
    return '0.54.0'
  }
})()

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: 'verify_workspace',
    description: 'Run Bench Studio deterministic verification gates (Anti-Stub diff scanner, Mock Ledger audit, post-edit diagnostics, optional Infra Contract & Chrome CDP smoke) on a workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Target repository directory (defaults to server working directory).' },
        base: { type: 'string', description: 'Optional git base commit/ref for diff checks.' },
        head: { type: 'string', description: 'Optional git head commit/ref for diff checks.' },
        url: { type: 'string', description: 'Optional running HTTP app URL for /api/health mock ledger & Chrome CDP smoke checks.' },
        require_cdp: { type: 'boolean', description: 'Fail if headless Chrome CDP cannot be launched when checking url.' },
        env_keys: { type: 'array', items: { type: 'string' }, description: 'Optional required production env variable names (e.g. ["DATABASE_URL"]).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'repo_map',
    description: 'Build a cross-language symbol and import-centrality Repo Map (TypeScript/JS, Python, Go, Rust, SQL, HTML) with optional focus keywords.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Target repository directory (defaults to server working directory).' },
        subpath: { type: 'string', description: 'Optional relative subdirectory inside cwd.' },
        focus: { type: 'string', description: 'Optional space-separated focus keywords to boost relevant files/symbols.' },
        max_files: { type: 'integer', description: 'Maximum files to include (1-80, default 35).' },
        max_chars: { type: 'integer', description: 'Character budget for formatted map (800-20000, default 6000).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'anti_stub_check',
    description: 'Scan git diff changes for residual TODO/FIXME markers, unimplemented stubs, native browser dialogs, empty handlers, and hardcoded mock auth tokens.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Target git repository directory (defaults to server working directory).' },
        base: { type: 'string', description: 'Optional git base commit/ref (auto-resolves HEAD~1 or empty tree if omitted).' },
        head: { type: 'string', description: 'Optional git head commit/ref (defaults to HEAD).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'mock_ledger_audit',
    description: 'Audit /api/health integrations, expired TEMP_MOCK markers, and silent mock impersonations across production source files.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Target repository directory (defaults to server working directory).' },
        url: { type: 'string', description: 'Optional live app base URL to probe GET /api/health.' },
        current_stage_id: { type: 'string', description: 'Optional current pipeline/slice stage ID (e.g. S2) for sunset checks.' },
        is_final_milestone: { type: 'boolean', description: 'Whether this is the final release check (defaults to true).' },
      },
      additionalProperties: false,
    },
  },
] as const

function resolveDirectory(rawCwd: unknown, fallbackCwd: string): string {
  const candidate = typeof rawCwd === 'string' && rawCwd.trim() ? rawCwd.trim() : fallbackCwd
  const abs = resolve(candidate)
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new Error(`Directory does not exist: ${abs}`)
  }
  return realpathSync(abs)
}

function asTextResult(payload: unknown, isError = false): McpToolCallResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  }
}

export function createBenchMcpServer(options: { defaultCwd?: string } = {}) {
  const defaultCwd = resolve(options.defaultCwd ?? process.cwd())

  async function callTool(name: string, rawArgs: Record<string, unknown> = {}): Promise<McpToolCallResult> {
    const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) ? rawArgs : {}

    if (name === 'verify_workspace') {
      const cwd = resolveDirectory(args.cwd, defaultCwd)
      const envKeys = Array.isArray(args.env_keys)
        ? args.env_keys.map(x => String(x)).filter(Boolean)
        : undefined
      const report = await verifyWorkspace({
        cwd,
        base: typeof args.base === 'string' ? args.base : undefined,
        head: typeof args.head === 'string' ? args.head : undefined,
        url: typeof args.url === 'string' ? args.url : undefined,
        requireCdp: args.require_cdp === true,
        envKeys,
      })
      return asTextResult(report, false)
    }

    if (name === 'repo_map') {
      const cwd = resolveDirectory(args.cwd, defaultCwd)
      const { buildRepoMap } = await import('./repo-map.ts')
      const map = buildRepoMap(cwd, {
        ...(typeof args.subpath === 'string' && args.subpath.trim() ? { subpath: args.subpath.trim() } : {}),
        ...(typeof args.focus === 'string' && args.focus.trim() ? { focus: args.focus.trim() } : {}),
        ...(typeof args.max_files === 'number' ? { maxFiles: args.max_files } : {}),
        ...(typeof args.max_chars === 'number' ? { maxChars: args.max_chars } : {}),
      })
      return asTextResult(map, false)
    }

    if (name === 'anti_stub_check') {
      const cwd = resolveDirectory(args.cwd, defaultCwd)
      const baseOpt = typeof args.base === 'string' && args.base.trim() ? args.base.trim() : undefined
      const headOpt = typeof args.head === 'string' && args.head.trim() ? args.head.trim() : undefined
      const refs = resolveGitDiffRefs(cwd, baseOpt, headOpt)
      if (!refs.isGitRepo || !refs.baseRef || !refs.headRef) {
        return asTextResult({
          ok: true,
          gitRepo: refs.isGitRepo,
          baseRef: refs.baseRef,
          headRef: refs.headRef,
          checkedFiles: 0,
          violations: [],
          note: 'No git commit diff available to scan.',
        })
      }
      const { runAntiStubGate } = await import('./quality-gates.ts')
      const raw = runAntiStubGate(cwd, refs.baseRef, refs.headRef)
      return asTextResult({
        ok: raw.ok,
        gitRepo: true,
        baseRef: refs.baseRef,
        headRef: refs.headRef,
        checkedFiles: raw.checkedFiles,
        violations: raw.violations.map(v => ({ ...v, rule: normalizeGateMessageToEn(v.rule) })),
      })
    }

    if (name === 'mock_ledger_audit') {
      const cwd = resolveDirectory(args.cwd, defaultCwd)
      const url = typeof args.url === 'string' ? args.url.trim() : ''
      const { probeTargetMockLedger } = await import('./quality-gates.ts')
      const raw = await probeTargetMockLedger(url, cwd, {
        ...(typeof args.current_stage_id === 'string' && args.current_stage_id.trim() ? { currentStageId: args.current_stage_id.trim() } : {}),
        isFinalMilestone: args.is_final_milestone !== false,
      })
      return asTextResult({
        ...raw,
        expiredMocks: raw.expiredMocks.map(normalizeGateMessageToEn),
        summary: normalizeGateMessageToEn(raw.summary),
      })
    }

    throw new Error(`Unknown tool: ${name}`)
  }

  async function handleMessage(msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = msg.id !== undefined ? msg.id : null
    const isNotification = msg.id === undefined

    if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
      return null
    }

    if (msg.method === 'initialize') {
      const params = (msg.params ?? {}) as { protocolVersion?: string }
      const protocolVersion = typeof params.protocolVersion === 'string' && params.protocolVersion.trim()
        ? params.protocolVersion
        : '2024-11-05'
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'bench-studio',
            version: SERVER_VERSION,
          },
        },
      }
    }

    if (msg.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} }
    }

    if (msg.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOL_DEFINITIONS },
      }
    }

    if (msg.method === 'tools/call') {
      const params = (msg.params ?? {}) as { name?: unknown; arguments?: unknown }
      const toolName = typeof params.name === 'string' ? params.name.trim() : ''
      if (!toolName) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Missing tool name in tools/call' } }
      }
      if (!MCP_TOOL_DEFINITIONS.some(t => t.name === toolName)) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } }
      }
      try {
        const toolArgs = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments))
          ? (params.arguments as Record<string, unknown>)
          : {}
        const result = await callTool(toolName, toolArgs)
        return { jsonrpc: '2.0', id, result }
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: asTextResult({ error: err instanceof Error ? err.message : String(err) }, true),
        }
      }
    }

    if (isNotification) return null
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    }
  }

  return { handleMessage, callTool }
}

/** Starts a zero-dependency newline-delimited JSON-RPC 2.0 MCP server on stdio. */
export async function startBenchMcpStdioServer(
  options: { defaultCwd?: string; input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream } = {},
): Promise<void> {
  const server = createBenchMcpServer({ defaultCwd: options.defaultCwd })
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const rl = createInterface({ input, crlfDelay: Infinity })

  await new Promise<void>(resolveDone => {
    let closed = false
    let activeCount = 0

    const finishIfDrained = () => {
      if (closed && activeCount === 0) resolveDone()
    }

    const writeResponse = (res: JsonRpcResponse | null) => {
      if (!res) return
      output.write(JSON.stringify(res) + '\n')
    }

    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed) return
      let parsed: JsonRpcRequest
      try {
        parsed = JSON.parse(trimmed) as JsonRpcRequest
      } catch {
        writeResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        return
      }
      if (!parsed || typeof parsed !== 'object' || typeof parsed.method !== 'string') {
        writeResponse({ jsonrpc: '2.0', id: parsed?.id ?? null, error: { code: -32600, message: 'Invalid Request' } })
        return
      }
      activeCount++
      void server.handleMessage(parsed)
        .then(writeResponse)
        .catch(err => {
          writeResponse({
            jsonrpc: '2.0',
            id: parsed.id ?? null,
            error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
          })
        })
        .finally(() => {
          activeCount--
          finishIfDrained()
        })
    })

    rl.once('close', () => {
      closed = true
      finishIfDrained()
    })
  })
}
