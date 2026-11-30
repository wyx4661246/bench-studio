import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve } from 'node:path'
import { TeamStore } from './team-store.ts'
import { probeExecutor, Supervisor } from './runtime.ts'
import { absolutePath, id, integer, list, object, text } from './contracts.ts'

const ui = new URL('./ui/',import.meta.url)
const assets = {
  '/': ['index.html','text/html; charset=utf-8'],
  '/style.css':['style.css','text/css; charset=utf-8'],
  '/company.js':['company.js','text/javascript; charset=utf-8'],
  '/app.js':['app.js','text/javascript; charset=utf-8'],
} as const

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  response.end(JSON.stringify(value))
}

async function readBody(request: IncomingMessage) {
  if (request.headers['content-type'] !== 'application/json') throw new Error('请求格式不支持')
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 300000) throw new Error('请求内容过大')
    chunks.push(chunk)
  }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

export async function startApp(root: string, port = 0) {
  mkdirSync(root,{recursive:true,mode:0o700})
  const ownership = new DatabaseSync(join(root,'service-lock.sqlite'))
  try {
    ownership.exec('BEGIN EXCLUSIVE')
  } catch (error) {
    ownership.close()
    throw new Error('该数据目录已有运行中的工作台',{cause:error})
  }
  const cleanup = () => ownership.close()
  let store: TeamStore
  let supervisor: Supervisor
  try {
    store = new TeamStore(join(root,'workspace.sqlite'))
    supervisor = new Supervisor(store,root)
  } catch (error) {
    cleanup()
    throw error
  }
  const token = randomBytes(32).toString('hex')
  let address = ''
  const server = createServer(async (request,response) => {
    response.setHeader('X-Content-Type-Options','nosniff')
    response.setHeader('Referrer-Policy','no-referrer')
    response.setHeader('Cache-Control','no-store')
    response.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    if (request.headers.host !== address) return json(response,403,{error:'地址不匹配'})
    const url = new URL(request.url ?? '/','http://' + address)
    try {
      const asset = assets[url.pathname as keyof typeof assets]
      if (request.method === 'GET' && Array.isArray(asset)) {
        const [file,type] = asset
        let body = readFileSync(new URL(file,ui),'utf8')
        if (file === 'index.html') body = body.replace('__HARNESS_SESSION_TOKEN__',token)
        response.writeHead(200,{'Content-Type':type})
        response.end(body)
        return
      }
      if (request.headers['x-harness-session'] !== token) return json(response,403,{error:'工作台会话无效，请刷新页面'})
      if (request.method === 'POST' && request.headers.origin !== 'http://' + address) {
        return json(response,403,{error:'请求来自其他页面'})
      }
      if (request.method === 'GET' && url.pathname === '/api/projects') return json(response,200,store.listProjects())
      if (request.method === 'GET' && url.pathname === '/api/company') return json(response,200,store.companyOverview())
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
      if (request.method === 'POST' && url.pathname === '/api/action') {
        const requestBody = await readBody(request)
        const action = id(requestBody.action)
        const commandId = id(requestBody.commandId)
        const args = object(requestBody.args)
        if (action === 'companyIssue') return json(response,200,store.issueProject(commandId,args))
        if (action.startsWith('company')) {
          if (action === 'companyConnection') {
            const credential = text(args.credentialEnv,'凭据环境变量',80)
            if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(credential)) throw new Error('凭据引用应为 API Key 环境变量名')
            const probe = probeExecutor(absolutePath(args.executable),credential)
            return json(response,200,store.companyCommand(action,commandId,{...args,executable:probe.executable,version:probe.version,probe}))
          }
          return json(response,200,store.companyCommand(action,commandId,args))
        }
        const projectId = id(requestBody.projectId)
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
          if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(credential)) throw new Error('凭据引用应为 API Key 环境变量名')
          const probe = probeExecutor(absolutePath(args.executable),credential)
          return json(response,200,store.dispatch(projectId,action,commandId,{ ...args,executable:probe.executable,version:probe.version,probe }))
        }
        return json(response,200,store.dispatch(projectId,action,commandId,args))
      }
      return json(response,404,{error:'入口不存在'})
    } catch (error) {
      if (!response.headersSent) json(response,400,{error:error instanceof Error ? error.message : String(error)})
    }
  })
  try {
    await new Promise<void>((good,bad) => {
      server.once('error',bad)
      server.listen(port,'127.0.0.1',() => {
        const endpoint = server.address()
        if (!endpoint || typeof endpoint === 'string') return bad(new Error('缺少本地监听地址'))
        address = `127.0.0.1:${endpoint.port}`
        server.off('error',bad)
        good()
      })
    })
  } catch (error) {
    await supervisor.close()
    store.close()
    cleanup()
    throw error
  }
  let closePromise: Promise<void> | undefined
  return {
    url:'http://' + address,
    store,
    close() {
      closePromise ??= (async () => {
        await new Promise<void>((done,fail) => server.close(error => error ? fail(error) : done()))
        await supervisor.close()
        store.close()
        cleanup()
      })()
      return closePromise
    },
  }
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const dir = process.env.HARNESS_DATA_DIR ?? join(process.env.HOME ?? process.cwd(),'Library','Application Support','Agent Team Harness')
  const app = await startApp(dir,Number(process.env.HARNESS_PORT ?? 0))
  console.log(app.url)
  for (const signal of ['SIGINT','SIGTERM'] as const) {
    process.once(signal,() => void app.close().catch(error => { console.error(error); process.exitCode = 1 }))
  }
}
