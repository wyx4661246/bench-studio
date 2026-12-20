import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { existsSync, readFileSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TeamStore } from './team-store.ts'
import { probeExecutor, Supervisor } from './runtime.ts'
import { probeModelConnection, fetchModelCatalog, benchmarkModelCapability } from './agent-loop.ts'
import type { ModelProtocol } from './agent-loop.ts'
import { selectBenchmarkCandidates } from './model-tiers.ts'
import type { ModelBenchmark } from './model-tiers.ts'
import { detectHostOSInfo } from './os-tools.ts'
import { probeMCPServer } from './mcp-client.ts'
import type { MCPToolInfo } from './mcp-client.ts'
import { absolutePath, choice, id, integer, list, object, text } from './contracts.ts'
import { warnNonFatal } from './safe-utils.ts'
import { inspectWorkspaceGitDiff, listWorkspaceFiles, openWorkspacePathOnHost, readWorkspaceFile, revertWorkspaceSliceCommit } from './workspace-files.ts'
import { loadRepoAgentInstructions } from './repo-instructions.ts'

const ui = new URL('./ui/',import.meta.url)
const uiDir = realpathSync(fileURLToPath(ui))
const APP_VERSION = (() => {
  try { return String((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.54.0') } catch { return '0.54.0' }
})()

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

const SAFE_UI_ASSET_RE = /^[a-z0-9-]+\.(?:js|css|html|svg|png)$/
const OPEN_BLOCKED_DIRS = new Set(['.git', 'node_modules'])
const OPEN_BLOCKED_BASENAME_RX = /^(?:\.env(?:\..+)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_rsa.*|id_ed25519.*|.*\.sqlite(?:-wal|-shm)?|service-lock\.sqlite.*|\.infra-vault\.key)$/i

export type UiLang = 'en' | 'zh'

function parseAcceptLanguage(raw: string | undefined): UiLang | null {
  if (!raw) return null
  for (const part of raw.split(',')) {
    const tag = part.split(';')[0]?.trim().toLowerCase()
    if (!tag) continue
    if (tag === 'zh' || tag.startsWith('zh-')) return 'zh'
    if (tag === 'en' || tag.startsWith('en-')) return 'en'
  }
  return null
}

function resolveRequestLang(request: IncomingMessage, url?: URL): UiLang {
  const qLang = url?.searchParams.get('lang')
  if (qLang === 'en' || qLang === 'zh') return qLang
  const envLang = process.env.BENCH_LANG?.trim()
  if (envLang === 'en' || envLang === 'zh') return envLang
  const acceptLang = parseAcceptLanguage(typeof request.headers['accept-language'] === 'string' ? request.headers['accept-language'] : undefined)
  if (acceptLang) return acceptLang
  return 'en'
}

function msg(lang: UiLang, en: string, zh: string): string {
  return lang === 'zh' ? zh : en
}

function resolveSafeUiAsset(pathname: string): { file: string; realPath: string; mime: string } | null {
  const relName = pathname === '/' ? 'index.html' : (pathname.startsWith('/') ? pathname.slice(1) : '')
  if (!SAFE_UI_ASSET_RE.test(relName)) return null
  const ext = extname(relName).toLowerCase()
  const mime = STATIC_MIME[ext]
  if (!mime) return null
  const candidate = resolve(uiDir, relName)
  if (!candidate.startsWith(uiDir + sep) || !existsSync(candidate)) return null
  const realPath = realpathSync(candidate)
  if (!realPath.startsWith(uiDir + sep) || !statSync(realPath).isFile()) return null
  return { file: relName, realPath, mime }
}

function isBlockedOpenTarget(relPosix: string): boolean {
  if (!relPosix) return false
  for (const part of relPosix.split('/').filter(Boolean)) {
    if (OPEN_BLOCKED_DIRS.has(part)) return true
    if (OPEN_BLOCKED_BASENAME_RX.test(part)) return true
  }
  return false
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  response.end(JSON.stringify(value))
}

function resolveScopedRun(store: TeamStore, projectId: string, runId: string) {
  try {
    return store.run(projectId, id(runId))
  } catch {
    return null
  }
}

async function readBody(request: IncomingMessage, lang: UiLang) {
  const rawCt = String(request.headers['content-type'] ?? '')
  const mediaType = rawCt.split(';')[0].trim().toLowerCase()
  if (mediaType !== 'application/json') {
    throw new Error(msg(lang, 'Unsupported Content-Type (expected application/json)', '请求格式不支持'))
  }
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 600000) throw new Error(msg(lang, 'Request payload too large', '请求内容过大'))
    chunks.push(chunk)
  }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

function openStudio(root: string) {
  mkdirSync(root,{recursive:true,mode:0o700})
  const ownership = new DatabaseSync(join(root,'service-lock.sqlite'))
  try { ownership.exec('BEGIN EXCLUSIVE') }
  catch (error) {
    ownership.close()
    throw new Error('Studio already running for this data directory (已有运行中的工作台)',{cause:error})
  }
  let store: TeamStore | undefined
  try {
    store = new TeamStore(join(root,'workspace.sqlite'))
    const supervisor = new Supervisor(store,root)
    const db = store
    return {store,supervisor,async close() { await supervisor.close(); db.close(); ownership.close() }}
  } catch (error) {
    store?.close()
    ownership.close()
    throw error
  }
}

export async function startApp(root: string, port = 0, options: { demo?: boolean; cwd?: string; host?: string } = {}) {
  let canonicalCwd = ''
  if (options.cwd && options.cwd.trim()) {
    const resolvedCwd = resolve(options.cwd)
    if (!existsSync(resolvedCwd) || !statSync(resolvedCwd).isDirectory()) {
      throw new Error(`Target workspace directory does not exist: ${resolvedCwd}`)
    }
    canonicalCwd = realpathSync(resolvedCwd)
  }
  const bindHost = (options.host ?? '127.0.0.1').trim() || '127.0.0.1'
  const wildcardBind = bindHost === '0.0.0.0' || bindHost === '::'
  const primary = openStudio(root)
  if (options.demo || process.env.BENCH_DEMO === '1') {
    primary.store.seedInteractiveDemoProject(root)
  } else if (canonicalCwd) {
    const existing = primary.store.listProjects().some(p => p.rootDirectory === canonicalCwd)
    if (!existing) {
      const slug = basename(canonicalCwd).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'workspace'
      const hash = createHash('sha256').update(canonicalCwd).digest('hex').slice(0, 10)
      primary.store.saveProject({
        projectId: `cwd-${slug}-${hash}`,
        commandId: `cli-cwd-${hash}`,
        name: basename(canonicalCwd) || 'Workspace',
        rootDirectory: canonicalCwd,
        expectedRevision: 0,
        sourceDirectories: [],
      })
    }
  }
  const studios = new Map([['default',primary]])
  const closeStudios = () => Promise.all([...studios.values()].map(studio=>studio.close()))
  function loadStudios() {
    for (const link of primary.store.studioLinks()) {
      const key = String(link.id)
      if (studios.has(key)) continue
      const studio = openStudio(join(root,'studios',key))
      studios.set(key,studio)
      studio.store.companyCommand('companyName','studio-initial-name',{name:link.initial_name,expected:1})
    }
  }
  try { loadStudios() } catch (error) { await closeStudios(); throw error }
  function collectAllowedOpenRoots(): string[] {
    const roots = new Set<string>()
    const addRoot = (candidate?: string | null) => {
      if (!candidate || !existsSync(candidate)) return
      try {
        const real = realpathSync(candidate)
        if (statSync(real).isDirectory()) roots.add(real)
      } catch { /* ignore */ }
    }
    addRoot(canonicalCwd)
    addRoot(join(root, 'demo-repo'))
    addRoot(join(root, 'worktrees'))
    for (const st of studios.values()) {
      for (const proj of st.store.listProjects()) {
        addRoot(proj.rootDirectory)
        for (const srcDir of proj.sourceDirectories ?? []) addRoot(srcDir)
        for (const repo of st.store.listRepositories(proj.projectId)) addRoot(repo.directory)
        for (const wt of st.store.listCandidateWorktrees(proj.projectId)) addRoot(wt.workspace)
      }
    }
    return [...roots]
  }
  const token = randomBytes(32).toString('hex')
  const sseClients = new Set<() => void>()
  let address = ''
  let boundPort = 0
  const server = createServer(async (request,response) => {
    response.setHeader('X-Content-Type-Options','nosniff')
    response.setHeader('Referrer-Policy','no-referrer')
    response.setHeader('Cache-Control','no-store')
    response.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    const reqHost = typeof request.headers.host === 'string' ? request.headers.host : ''
    const hostOk = wildcardBind
      ? Boolean(reqHost && !/\s/.test(reqHost) && reqHost.endsWith(`:${boundPort}`))
      : reqHost === address
    const earlyLang = resolveRequestLang(request)
    if (!hostOk) return json(response,403,{error:msg(earlyLang, 'Host header mismatch', '地址不匹配')})
    const effectiveHost = wildcardBind ? reqHost : address
    const url = new URL(request.url ?? '/','http://' + effectiveHost)
    const lang = resolveRequestLang(request, url)
    try {
      const asset = request.method === 'GET' ? resolveSafeUiAsset(url.pathname) : null
      if (asset) {
        if (asset.file === 'index.html') {
          let body = readFileSync(asset.realPath,'utf8')
          body = body
            .replace('__HARNESS_SESSION_TOKEN__',token)
            .replace('__HARNESS_DEFAULT_LANG__', lang)
            .replace('<html lang="zh-CN"', `<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}"`)
          response.writeHead(200,{'Content-Type':asset.mime})
          response.end(body)
          return
        }
        response.writeHead(200,{'Content-Type':asset.mime})
        response.end(readFileSync(asset.realPath))
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/health') {
        return json(response, 200, {
          ok: true,
          service: 'bench-studio',
          version: APP_VERSION,
          node: process.version,
          ...(canonicalCwd ? { cwd: canonicalCwd } : {}),
        })
      }
      if (request.method === 'GET' && url.pathname === '/api/prototype-view') {
        const auth = request.headers['x-harness-session'] ?? url.searchParams.get('token')
        if (auth !== token) return json(response,403,{error:msg(lang, 'Invalid studio session; please refresh', '工作台会话无效，请刷新页面')})
        const studioId = String(url.searchParams.get('studio') ?? request.headers['x-harness-studio'] ?? 'default')
        const studio = studios.get(studioId)
        if (!studio) return json(response,404,{error:msg(lang, 'Studio not found', '工作室不存在')})
        const protoId = id(url.searchParams.get('id'))
        const proto = studio.store.getUIPrototype(protoId)
        if (!proto) return json(response,404,{error:msg(lang, 'UI prototype not found', '找不到该交互原型')})
        response.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'")
        response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
        response.end(proto.html)
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/events') {
        const auth = request.headers['x-harness-session'] ?? url.searchParams.get('token')
        if (auth !== token) return json(response,403,{error:msg(lang, 'Invalid studio session; please refresh', '工作台会话无效，请刷新页面')})
        const studioId = String(url.searchParams.get('studio') ?? request.headers['x-harness-studio'] ?? 'default')
        const studio = studios.get(studioId)
        if (!studio) return json(response,404,{error:msg(lang, 'Studio not found', '工作室不存在')})
        response.writeHead(200,{
          'Content-Type':'text/event-stream; charset=utf-8',
          'Cache-Control':'no-cache, no-transform',
          'Connection':'keep-alive',
        })
        response.write(`event: ready\ndata: ${JSON.stringify({ studio: studioId })}\n\n`)
        const unsubscribe = studio.supervisor.subscribe(ev => {
          try { response.write(`data: ${JSON.stringify(ev)}\n\n`) } catch { cleanup() }
        })
        const heartbeat = setInterval(() => {
          try { response.write(': keepalive\n\n') } catch { cleanup() }
        }, 25000)
        heartbeat.unref()
        const cleanup = () => {
          clearInterval(heartbeat)
          unsubscribe()
          sseClients.delete(cleanup)
          if (!response.writableEnded) response.end()
        }
        sseClients.add(cleanup)
        request.on('close', cleanup)
        return
      }
      if (request.headers['x-harness-session'] !== token) return json(response,403,{error:msg(lang, 'Invalid studio session; please refresh', '工作台会话无效，请刷新页面')})
      if (request.method === 'POST' && request.headers.origin !== 'http://' + effectiveHost) {
        return json(response,403,{error:msg(lang, 'Cross-origin POST rejected', '请求来自其他页面')})
      }
      const studioId = String(request.headers['x-harness-studio'] ?? 'default')
      const studio = studios.get(studioId)
      if (!studio) return json(response,404,{error:msg(lang, 'Studio not found', '工作室不存在')})
      const store = studio.store
      if (request.method === 'GET' && url.pathname === '/api/studios') {
        return json(response,200,[...studios].map(([id,s])=>({id,...s.store.studioSummary()})))
      }
      if (request.method === 'GET' && url.pathname === '/api/search') {
        return json(response,200,store.searchRecords(url.searchParams.get('q') ?? ''))
      }
      if (request.method === 'GET' && url.pathname === '/api/room') {
        return json(response,200,store.roomMessages(url.searchParams.get('employee') || null))
      }
      if (request.method === 'GET' && url.pathname === '/api/projects') return json(response,200,store.listProjects())
      if (request.method === 'GET' && url.pathname === '/api/company') {
        return json(response,200,{ ...store.companyOverview(), presence: studio.supervisor.getPresence() })
      }
      if (request.method === 'GET' && url.pathname === '/api/os') return json(response,200,detectHostOSInfo(url.searchParams.get('refresh')==='1'))
      const projectId = url.searchParams.get('project') ?? ''
      if (request.method === 'GET' && url.pathname === '/api/board') return json(response,200,store.board(id(projectId)))
      if (request.method === 'GET' && url.pathname === '/api/sources') {
        return json(response,200,store.findSources(id(projectId),url.searchParams.get('q') ?? ''))
      }
      if (request.method === 'GET' && url.pathname === '/api/source') {
        return json(response,200,store.source(id(projectId),id(url.searchParams.get('id'))))
      }
      if (request.method === 'GET' && url.pathname === '/api/run') {
        return json(response,200,store.runDetail(id(projectId),id(url.searchParams.get('id'))))
      }
      if (request.method === 'GET' && url.pathname === '/api/checkpoints') {
        return json(response,200,{ checkpoints: store.listRunCheckpoints(id(projectId), id(url.searchParams.get('run'))) })
      }
      if (request.method === 'GET' && url.pathname === '/api/preview') {
        return json(response,200,studio.supervisor.previewStatus(id(projectId)))
      }
      if (request.method === 'GET' && url.pathname === '/api/files') {
        const pid = id(projectId)
        const proj = store.getProject(pid)
        if (!proj) return json(response, 404, { error: msg(lang, 'Project not found', '项目不存在') })
        const repos = store.listRepositories(pid)
        const repoParam = url.searchParams.get('repo') ?? ''
        const runParam = (url.searchParams.get('run') ?? '').trim()
        const pickedRepo = repoParam ? repos.find(r => r.repoId === repoParam) : repos[0]
        const candidateWorktrees = store.listCandidateWorktrees(pid)
        let targetDir = pickedRepo?.directory || proj.rootDirectory || ''
        let activeWorktreeRunId = ''
        if (runParam) {
          const matchedWt = candidateWorktrees.find(c => c.runId === runParam)
          if (matchedWt) {
            targetDir = matchedWt.workspace
            activeWorktreeRunId = matchedWt.runId
          } else {
            const runRow = resolveScopedRun(store, pid, runParam)
            if (runRow?.workspace && existsSync(String(runRow.workspace))) {
              targetDir = String(runRow.workspace)
              activeWorktreeRunId = id(runParam)
            }
          }
        }
        const q = url.searchParams.get('q') ?? ''
        const entries = targetDir ? listWorkspaceFiles(targetDir, { query: q }) : []
        const repoInstructions = targetDir ? loadRepoAgentInstructions(targetDir) : { files: [], totalBytes: 0, combinedPrompt: '' }
        const artifacts = store.listStageArtifacts(pid).map(a => ({
          stage_id: a.stage_id,
          issue_id: a.issue_id,
          title: a.title,
          path: a.path,
          kind: a.kind,
          check_status: a.check_status,
          updated_at: a.updated_at,
        }))
        return json(response, 200, {
          projectId: pid,
          rootDirectory: targetDir,
          projectRoot: proj.rootDirectory,
          activeRepoId: pickedRepo?.repoId ?? '',
          activeWorktreeRunId,
          candidateWorktrees,
          repos: repos.map(r => ({ repoId: r.repoId, directory: r.directory, baselineCommit: r.baselineCommit })),
          entries,
          artifacts,
          repoInstructions: repoInstructions.files,
        })
      }
      if (request.method === 'GET' && url.pathname === '/api/git-diff') {
        const pid = id(projectId)
        const proj = store.getProject(pid)
        if (!proj) return json(response, 404, { error: msg(lang, 'Project not found', '项目不存在') })
        const repos = store.listRepositories(pid)
        const repoParam = url.searchParams.get('repo') ?? ''
        const runParam = (url.searchParams.get('run') ?? '').trim()
        const pathParam = url.searchParams.get('path') ?? ''
        const pickedRepo = repoParam ? repos.find(r => r.repoId === repoParam) : repos[0]
        let targetDir = pickedRepo?.directory || proj.rootDirectory || ''
        let baseRef = (url.searchParams.get('base') ?? '').trim()
        let headRef = (url.searchParams.get('head') ?? '').trim()
        if (runParam) {
          const runRow = resolveScopedRun(store, pid, runParam)
          if (!runRow) return json(response, 404, { error: msg(lang, 'Run record not found', '找不到该运行记录') })
          let snapBase = ''
          try {
            const snap = JSON.parse(String(runRow.snapshot || '{}')) as { baselineCommit?: string; resumeCommit?: string }
            snapBase = String(snap.resumeCommit || snap.baselineCommit || '')
          } catch { /* ignore */ }
          if (runRow.workspace && existsSync(String(runRow.workspace))) {
            targetDir = String(runRow.workspace)
          }
          if (runRow.commit_sha) {
            headRef = String(runRow.commit_sha)
            baseRef = snapBase || baseRef
          }
        }
        return json(response, 200, inspectWorkspaceGitDiff(targetDir, { baseRef, headRef, path: pathParam }))
      }
      if (request.method === 'GET' && url.pathname === '/api/file-content') {
        const pid = id(projectId)
        const proj = store.getProject(pid)
        if (!proj) return json(response, 404, { error: msg(lang, 'Project not found', '项目不存在') })
        const repos = store.listRepositories(pid)
        const repoParam = url.searchParams.get('repo') ?? ''
        const runParam = (url.searchParams.get('run') ?? '').trim()
        const pickedRepo = repoParam ? repos.find(r => r.repoId === repoParam) : repos[0]
        let wtDir: string | undefined
        if (runParam) {
          const cand = store.listCandidateWorktrees(pid).find(c => c.runId === runParam)
          if (cand) wtDir = cand.workspace
          else {
            const runRow = resolveScopedRun(store, pid, runParam)
            if (runRow?.workspace && existsSync(String(runRow.workspace))) wtDir = String(runRow.workspace)
          }
        }
        const allowedRoots = [...new Set([wtDir, pickedRepo?.directory, proj.rootDirectory].filter((x): x is string => Boolean(x)))]
        const relPath = url.searchParams.get('path') ?? ''
        return json(response, 200, readWorkspaceFile(allowedRoots, relPath))
      }
      if (request.method === 'POST' && url.pathname === '/api/action') {
        const requestBody = await readBody(request, lang)
        const action = id(requestBody.action)
        const commandId = id(requestBody.commandId)
        const args = object(requestBody.args)
        if (action === 'studioCreate') {
          const result = primary.store.registerStudio(commandId,args)
          loadStudios()
          return json(response,200,result)
        }
        if (action === 'loadDemoProject') {
          const seeded = store.seedInteractiveDemoProject(root)
          return json(response, 200, seeded)
        }
        if (action === 'companyIssue') return json(response,200,store.issueProject(commandId,args))
        if (action.startsWith('company')) {
          if (action === 'companyModelConnection') {
            const protocol = choice(args.protocol, ['openai','anthropic','ollama'] as const) as ModelProtocol
            const credentialEnv = args.credentialEnv ? text(args.credentialEnv,'凭据变量名',80) : ''
            const existingId = args.id ? id(args.id) : undefined
            const rawApiKey = typeof args.apiKey === 'string' ? args.apiKey.trim() : ''
            const effectiveApiKey = args.clearStoredSecret === true
              ? ''
              : (rawApiKey || (existingId ? store.resolveModelConnectionSecret(existingId) : ''))
            const probe = await probeModelConnection({
              ...(existingId ? { id: existingId } : {}),
              protocol,
              baseUrl: text(args.baseUrl,'服务地址',500),
              credentialEnv,
              ...(effectiveApiKey ? { apiKey: effectiveApiKey } : {}),
              defaultModel: text(args.defaultModel,'默认模型',200),
              thinking: args.thinking !== false,
            }, args.liveTest === true)
            let catalog: { id: string; chat: boolean }[] | undefined
            if (args.liveTest === true || args.fetchCatalog === true) {
              try {
                catalog = await fetchModelCatalog({
                  ...(existingId ? { id: existingId } : {}),
                  protocol,
                  baseUrl: probe.baseUrl,
                  credentialEnv,
                  ...(effectiveApiKey ? { apiKey: effectiveApiKey } : {}),
                })
              } catch (err) { warnNonFatal('server:fetch-model-catalog', err) }
            }
            return json(response,200,store.companyCommand(action,commandId,{...args,baseUrl:probe.baseUrl,probe,...(catalog ? { catalog } : {})}))
          }
          if (action === 'companyFetchModels') {
            const connId = id(args.id)
            const conn = store.getModelConnection(connId)
            if (!conn) throw new Error(msg(lang, 'Model connection not found', '找不到该模型连接'))
            const catalog = await fetchModelCatalog({
              id: connId,
              protocol: conn.protocol,
              baseUrl: conn.baseUrl,
              credentialEnv: conn.credentialEnv,
            })
            return json(response,200,store.saveModelCatalog(connId, catalog))
          }
          if (action === 'companyAutoBindRoles') {
            const connId = id(args.id)
            return json(response, 200, store.autoBindRolesByTier(connId))
          }
          if (action === 'companyBenchmarkModels') {
            const connId = id(args.id)
            const conn = store.getModelConnection(connId)
            if (!conn) throw new Error(msg(lang, 'Model connection not found', '找不到该模型连接'))
            const targets = args.model
              ? [text(args.model, '模型 ID', 200)]
              : selectBenchmarkCandidates(conn.catalog, conn.defaultModel)
            const results: Record<string, ModelBenchmark> = {}
            for (const modelId of targets) {
              results[modelId] = await benchmarkModelCapability({
                id: connId,
                protocol: conn.protocol,
                baseUrl: conn.baseUrl,
                credentialEnv: conn.credentialEnv,
              }, modelId)
            }
            const updated = store.saveModelBenchmarks(connId, results)
            return json(response, 200, { ...updated, tested: results })
          }
          if (action === 'companyMCPServer') {
            const saved = store.companyCommand(action, commandId, args) as { id: string }
            const cfg = store.getMCPServer(saved.id)
            if (cfg && cfg.enabled && args.probeTools !== false) {
              try {
                const tools = await probeMCPServer(cfg)
                store.saveMCPTools(cfg.id, tools, '')
                return json(response, 200, { ...saved, tools })
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err)
                store.saveMCPTools(cfg.id, cfg.toolsCache ?? [], msg)
                return json(response, 200, { ...saved, probeError: msg })
              }
            }
            return json(response, 200, saved)
          }
          if (action === 'companyProbeMCP') {
            const serverId = id(args.id)
            const cfg = store.getMCPServer(serverId)
            if (!cfg) throw new Error(msg(lang, 'MCP server not found', '找不到该 MCP 服务'))
            try {
              const tools: MCPToolInfo[] = await probeMCPServer(cfg)
              return json(response, 200, store.saveMCPTools(serverId, tools, ''))
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err)
              store.saveMCPTools(serverId, cfg.toolsCache ?? [], msg)
              throw new Error(msg)
            }
          }
          if (action === 'companyOpenPath') {
            const raw = absolutePath(args.path)
            if (!existsSync(raw)) throw new Error(msg(lang, 'Path does not exist', '目录或文件不存在'))
            const real = realpathSync(raw)
            const allowedRoots = collectAllowedOpenRoots()
            const matchedRoot = allowedRoots.find(r => real === r || real.startsWith(r + sep))
            if (!matchedRoot) {
              throw new Error(msg(lang, 'Path is outside allowed workspace roots', '安全拦截：不允许打开工作区范围之外的路径'))
            }
            const relPosix = relative(matchedRoot, real).split('\\').join('/')
            if (isBlockedOpenTarget(relPosix)) {
              throw new Error(msg(lang, 'Blocked protected path', '安全拦截：不允许打开敏感或受保护路径'))
            }
            if (process.env.BENCH_DISABLE_HOST_OPEN === '1') {
              return json(response, 200, { opened: real, dryRun: true })
            }
            const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
            spawnSync(cmd, [real], { timeout: 3000 })
            return json(response, 200, { opened: real })
          }
          if (action === 'companyConnection') {
            const credential = text(args.credentialEnv,'凭据环境变量',80)
            if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(credential)) throw new Error(msg(lang, 'Credential must be an *_API_KEY env variable name', '凭据引用应为 API Key 环境变量名'))
            const probe = probeExecutor(absolutePath(args.executable),credential)
            return json(response,200,store.companyCommand(action,commandId,{...args,executable:probe.executable,version:probe.version,probe}))
          }
          return json(response,200,store.companyCommand(action,commandId,args))
        }
        const projectId = id(requestBody.projectId)
        if (action === 'startPreview') {
          const cmd = typeof args.command === 'string' ? args.command : undefined
          return json(response,200,await studio.supervisor.startPreview(projectId,cmd))
        }
        if (action === 'stopPreview') {
          return json(response,200,await studio.supervisor.stopPreview(projectId))
        }
        if (action === 'openProjectFile') {
          const proj = store.getProject(projectId)
          if (!proj) return json(response, 404, { error: msg(lang, 'Project not found', '项目不存在') })
          const repos = store.listRepositories(projectId)
          const repoParam = typeof args.repoId === 'string' ? args.repoId.trim() : ''
          const pickedRepo = repoParam ? repos.find(r => r.repoId === repoParam) : repos[0]
          const allowedRoots = [...new Set([pickedRepo?.directory, proj.rootDirectory].filter((x): x is string => Boolean(x)))]
          const relPath = typeof args.path === 'string' ? args.path : ''
          const mode = args.mode ? choice(args.mode, ['reveal', 'open', 'editor'] as const) : 'reveal'
          return json(response, 200, openWorkspacePathOnHost(allowedRoots, relPath, mode))
        }
        if (action === 'revertRunCommit') {
          const proj = store.getProject(projectId)
          if (!proj) return json(response, 404, { error: msg(lang, 'Project not found', '项目不存在') })
          const repos = store.listRepositories(projectId)
          const repoParam = typeof args.repoId === 'string' ? args.repoId.trim() : ''
          const pickedRepo = repoParam ? repos.find(r => r.repoId === repoParam) : repos[0]
          const targetDir = pickedRepo?.directory || proj.rootDirectory || ''
          if (!targetDir) throw new Error(msg(lang, 'No local Git repository bound to this project', '该项目尚未绑定本地 Git 仓库'))
          const commitSha = text(args.commitSha, '待回滚提交 SHA', 64)
          return json(response, 200, revertWorkspaceSliceCommit(targetDir, commitSha))
        }
        if (action === 'probeInfraBindings') {
          if (Array.isArray(args.items) && args.items.length > 0) {
            store.dispatch(projectId, 'saveInfraBindings', `${commandId}:save`, args)
          }
          const envKey = typeof args.envKey === 'string' && args.envKey.trim() ? args.envKey.trim() : undefined
          return json(response, 200, await studio.supervisor.probeAndReverifyInfra(projectId, { envKey, hotRestartPreview: false, runChecks: false }))
        }
        if (action === 'hotBindAndReverifyInfra') {
          if (Array.isArray(args.items) && args.items.length > 0) {
            store.dispatch(projectId, 'saveInfraBindings', `${commandId}:save`, args)
          }
          return json(response, 200, await studio.supervisor.probeAndReverifyInfra(projectId, { hotRestartPreview: true, runChecks: true }))
        }
        if (action === 'analyzeReferenceRepo') {
          const out = store.dispatch(projectId, 'analyzeReferenceRepo', commandId, args) as {
            blueprint: { repoName: string; repoPath: string; vaultDrafts: { role: string; kind: string; title: string; summary: string; domainTags: string[]; coreMechanics: string; acceptanceCriteria: string }[] }
            roadmap: unknown
          }
          let vaultIngestedCount = 0
          const vaultErrors: string[] = []
          if (args.ingestToVault !== false && out.blueprint?.vaultDrafts?.length) {
            const vaultBase = (process.env.BENCH_VAULT_URL || 'http://127.0.0.1:50210').replace(/\/$/, '')
            for (const draft of out.blueprint.vaultDrafts) {
              try {
                const vr = await fetch(`${vaultBase}/api/patterns`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    ...draft,
                    whenToUse: `对标 ${out.blueprint.repoName} 复杂度定标拆解沉淀的跨项目通用模式`,
                    benchmarks: [out.blueprint.repoName],
                    sourceUrl: `file://${out.blueprint.repoPath}`,
                    status: 'published',
                    qualityScore: 96,
                  }),
                  signal: AbortSignal.timeout(2500),
                })
                if (vr.ok) {
                  vaultIngestedCount++
                } else {
                  const errTxt = (await vr.text().catch(() => '')).slice(0, 120)
                  const msg = `Vault POST /api/patterns 失败 (HTTP ${vr.status}${errTxt ? `: ${errTxt}` : ''})`
                  vaultErrors.push(msg)
                  console.warn('[bench-vault-ingest]', msg)
                }
              } catch (err) {
                const msg = `Vault 连接失败 (${vaultBase}): ${err instanceof Error ? err.message : String(err)}`
                vaultErrors.push(msg)
                console.warn('[bench-vault-ingest]', msg)
              }
            }
          }
          return json(response, 200, { ...out, vaultIngestedCount, vaultErrors })
        }
        if (action === 'project') return json(response,200,store.saveProject({
          projectId,commandId,name:text(args.name,'项目名称',140),rootDirectory:absolutePath(args.rootDirectory),
          expectedRevision:integer(args.expectedRevision ?? 0,0,1000000),sourceDirectories:list(args.sourceDirectories ?? []).map(absolutePath),
        }))
        if (action === 'repo') return json(response,200,store.bindRepository({
          projectId,commandId,repoId:id(args.repoId),directory:absolutePath(args.directory),
          expectedRevision:integer(args.expectedRevision ?? 0,0,1000000),baselineBranch:text(args.baselineBranch,'基线分支',200),
        }))
        if (action === 'executor') {
          const credential = text(args.credentialEnv,'凭据环境变量',80)
          if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(credential)) throw new Error(msg(lang, 'Credential must be an *_API_KEY env variable name', '凭据引用应为 API Key 环境变量名'))
          const probe = probeExecutor(absolutePath(args.executable),credential)
          return json(response,200,store.dispatch(projectId,action,commandId,{ ...args,executable:probe.executable,version:probe.version,probe }))
        }
        if (action === 'decideToolApproval') {
          const out = store.dispatch(projectId, action, commandId, args) as { id: string; decision: 'approved' | 'approved_session' | 'rejected'; reason?: string }
          studio.supervisor.notifyToolApprovalDecision(out.id, {
            decision: out.decision,
            ...(out.reason ? { reason: out.reason } : {}),
          })
          return json(response, 200, out)
        }
        return json(response,200,store.dispatch(projectId,action,commandId,args))
      }
      return json(response,404,{error:msg(lang, 'Route not found', '入口不存在')})
    } catch (error) {
      if (!response.headersSent) json(response,400,{error:error instanceof Error ? error.message : String(error)})
    }
  })
  try {
    server.keepAliveTimeout = 60000
    await new Promise<void>((good,bad) => {
      server.once('error',bad)
      server.listen(port, bindHost, () => {
        const endpoint = server.address()
        if (!endpoint || typeof endpoint === 'string') return bad(new Error('Missing local listen address'))
        boundPort = endpoint.port
        const publicHost = wildcardBind ? '127.0.0.1' : bindHost
        address = `${publicHost}:${endpoint.port}`
        server.off('error',bad)
        good()
      })
    })
  } catch (error) {
    await closeStudios()
    throw error
  }
  let closePromise: Promise<void> | undefined
  return {
    url:'http://' + address,
    ...(canonicalCwd ? { cwd: canonicalCwd } : {}),
    store:primary.store,
    close() {
      closePromise ??= (async () => {
        for (const cleanup of [...sseClients]) cleanup()
        server.closeAllConnections?.()
        await new Promise<void>((done,fail) => server.close(error => error ? fail(error) : done()))
        await closeStudios()
      })()
      return closePromise
    },
  }
}

export function defaultDataDir(): string {
  if (process.env.HARNESS_DATA_DIR?.trim()) return process.env.HARNESS_DATA_DIR.trim()
  const home = process.env.HOME ?? process.env.USERPROFILE ?? process.cwd()
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'Agent Team Harness')
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'Bench Studio')
  return join(process.env.XDG_DATA_HOME ?? join(home, '.local', 'share'), 'bench-studio')
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const dir = defaultDataDir()
  const requestedPort = process.env.HARNESS_PORT !== undefined ? Number(process.env.HARNESS_PORT) : 4190
  let app
  try {
    app = await startApp(dir, requestedPort)
  } catch (error) {
    if (requestedPort !== 0 && (error as NodeJS.ErrnoException)?.code === 'EADDRINUSE' && process.env.HARNESS_PORT === undefined) {
      app = await startApp(dir, 0)
    } else {
      throw error
    }
  }
  console.log(`\nBench Studio is running at ${app.url}`)
  console.log(`Data directory: ${dir}`)
  console.log('Open the URL in your browser to configure a model provider (DeepSeek / OpenAI / Anthropic / Ollama) or export DEEPSEEK_API_KEY.\n')
  for (const signal of ['SIGINT','SIGTERM'] as const) {
    process.once(signal,() => void app.close().catch(error => { console.error(error); process.exitCode = 1 }))
  }
}
