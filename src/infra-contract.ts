import { spawn, spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createConnection, createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve } from 'node:path'

export type InfraCategory = 'database' | 'cache' | 'llm' | 'storage' | 'external_api'
export type InfraProvisionMode = 'real_url' | 'local_docker' | 'adapter_fallback'
export type InfraProbeStatus = 'unprobed' | 'reachable' | 'unreachable' | 'fallback_active'

export type InfraBindingContract = {
  envKey: string
  category: InfraCategory
  label: string
  targetEngine: string
  requiredInProd: boolean
  provisionMode: InfraProvisionMode
  hasSecret: boolean
  maskedPreview: string
  probeStatus: InfraProbeStatus
  probeDetail: string
  probedAt: string | null
}

export type InfraRequirementSpec = {
  envKey: string
  category: InfraCategory
  label: string
  targetEngine: string
  requiredInProd: boolean
  exampleValue: string
}

export type InfraProbeOutcome = {
  ok: boolean
  status: InfraProbeStatus
  detail: string
  latencyMs?: number
}

export type InfraContractGateReport = {
  ok: boolean
  checkedBindings: number
  hasEnvExample: boolean
  hasDockerCompose: boolean
  hasSqlMigrations: boolean
  prodFailFastVerified: boolean
  prodFailFastSkipped?: boolean
  missingEnvKeysInExample: string[]
  unreferencedEnvKeysInCode: string[]
  leakedSecretFiles: string[]
  violations: string[]
}

const VAULT_KEY_FILENAME = '.infra-vault.key'

function loadOrCreateVaultKey(studioDir: string): Buffer {
  mkdirSync(studioDir, { recursive: true })
  const keyFile = join(studioDir, VAULT_KEY_FILENAME)
  if (existsSync(keyFile)) {
    const raw = readFileSync(keyFile, 'utf8').trim()
    if (raw.length >= 32) {
      return scryptSync(raw, 'bench-infra-vault-v1', 32)
    }
  }
  const generated = randomBytes(32).toString('hex')
  writeFileSync(keyFile, generated, { mode: 0o600 })
  return scryptSync(generated, 'bench-infra-vault-v1', 32)
}

export function encryptInfraSecret(studioDir: string, plaintext: string): string {
  const clean = plaintext.trim()
  if (!clean) return ''
  const key = loadOrCreateVaultKey(studioDir)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

export function decryptInfraSecret(studioDir: string, ciphertext: string): string {
  if (!ciphertext || !ciphertext.startsWith('v1:')) return ''
  const parts = ciphertext.split(':')
  if (parts.length !== 4) return ''
  try {
    const key = loadOrCreateVaultKey(studioDir)
    const iv = Buffer.from(parts[1], 'hex')
    const tag = Buffer.from(parts[2], 'hex')
    const enc = Buffer.from(parts[3], 'hex')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

export function maskInfraSecret(raw: string): string {
  const val = raw.trim()
  if (!val) return ''
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(val)) {
      const u = new URL(val)
      const userPart = u.username ? `${decodeURIComponent(u.username)}:***@` : (u.password ? ':***@' : '')
      const portPart = u.port ? `:${u.port}` : ''
      const pathPart = u.pathname && u.pathname !== '/' ? u.pathname : ''
      return `${u.protocol}//${userPart}${u.hostname}${portPart}${pathPart}`
    }
  } catch {
    // fallback to token masking
  }
  if (val.length <= 8) return '***'
  return `${val.slice(0, 4)}***...${val.slice(-4)}`
}

export function deriveInfraRequirementsFromArch(opts: {
  archAnswers?: Record<string, string>
  designMarkdown?: string
  hasAiCapability?: boolean
}): InfraRequirementSpec[] {
  const answers = opts.archAnswers ?? {}
  // Unified canonical keys (`data_storage`, `realtime_channel`, `ai_provider`, `p13_safety`)
  // alongside legacy ADR/catalog keys (`data_vector`, `realtime_proto`, `llm_strategy`, etc.).
  const storageRaw = [
    answers.data_storage,
    answers.data_vector,
    answers.data_layer,
    answers.storage,
    answers.database,
  ].filter(Boolean).join(' ').toLowerCase()
  const realtimeRaw = [
    answers.realtime_channel,
    answers.realtime_proto,
    answers.realtime_protocol,
    answers.cache,
    answers.queue,
  ].filter(Boolean).join(' ').toLowerCase()
  const aiRaw = [
    answers.ai_provider,
    answers.llm_strategy,
    answers.llm_gateway,
    answers.rag_retrieval,
    answers.ai_gateway,
    answers.llm,
  ].filter(Boolean).join(' ').toLowerCase()
  const objectRaw = [
    answers.file_storage,
    answers.object_storage,
    answers.deploy_mode,
  ].filter(Boolean).join(' ').toLowerCase()
  const doc = (opts.designMarkdown ?? '').toLowerCase()

  const specs: InfraRequirementSpec[] = []
  const seen = new Set<string>()
  const push = (spec: InfraRequirementSpec) => {
    if (!seen.has(spec.envKey)) {
      seen.add(spec.envKey)
      specs.push(spec)
    }
  }

  if (/postgres|pgvector|pg_pgvector|pg_qdrant/.test(storageRaw) || /pgvector/.test(aiRaw)) {
    const engine = /pg_qdrant/.test(storageRaw)
      ? 'PostgreSQL 16 (+ Qdrant)'
      : /pgvector/.test(storageRaw + ' ' + aiRaw)
      ? 'PostgreSQL 16 + pgvector'
      : 'PostgreSQL 16'
    push({
      envKey: 'DATABASE_URL',
      category: 'database',
      label: '主关系库与向量存储连接串',
      targetEngine: engine,
      requiredInProd: true,
      exampleValue: 'postgresql://app_user:change_me@127.0.0.1:5432/app_prod',
    })
  } else if (/mysql|mariadb|tidb/.test(storageRaw)) {
    push({
      envKey: 'DATABASE_URL',
      category: 'database',
      label: '主关系数据库连接串',
      targetEngine: /_es\b|elastic/.test(storageRaw) ? 'MySQL 8 (+ Elasticsearch 8)' : 'MySQL 8',
      requiredInProd: true,
      exampleValue: 'mysql://app_user:change_me@127.0.0.1:3306/app_prod',
    })
  } else if (/mongo/.test(storageRaw)) {
    push({
      envKey: 'DATABASE_URL',
      category: 'database',
      label: '主文档数据库连接串',
      targetEngine: 'MongoDB 7',
      requiredInProd: true,
      exampleValue: 'mongodb://app_user:change_me@127.0.0.1:27017/app_prod',
    })
  }

  if (/redis/.test(realtimeRaw) || /redis/.test(storageRaw)) {
    push({
      envKey: 'REDIS_URL',
      category: 'cache',
      label: '缓存与实时流同步通道 (Redis)',
      targetEngine: 'Redis 7',
      requiredInProd: false,
      exampleValue: 'redis://127.0.0.1:6379/0',
    })
  }

  const aiExplicitDisabled = /^(?:none|no_ai|disabled|static)$/i.test(aiRaw.trim())
  if (
    opts.hasAiCapability ||
    (Boolean(aiRaw.trim()) && !aiExplicitDisabled) ||
    /openai|deepseek|llm_api_key|primary_llm_url/.test(doc)
  ) {
    push({
      envKey: 'PRIMARY_LLM_URL',
      category: 'llm',
      label: '业务大模型网关地址 (OpenAI 兼容)',
      targetEngine: /vllm|private|local/.test(aiRaw) ? 'Private vLLM / OpenAI-Compatible Endpoint' : 'OpenAI-Compatible HTTP Endpoint',
      requiredInProd: false,
      exampleValue: 'https://api.openai.com/v1/chat/completions',
    })
    push({
      envKey: 'PRIMARY_LLM_API_KEY',
      category: 'llm',
      label: '业务大模型访问密钥',
      targetEngine: 'Bearer API Key',
      requiredInProd: false,
      exampleValue: 'sk-your-llm-api-key',
    })
  }

  if (/s3|minio|oss|r2/.test(objectRaw)) {
    push({
      envKey: 'OBJECT_STORAGE_URL',
      category: 'storage',
      label: '对象存储服务端点 (S3/MinIO/OSS)',
      targetEngine: 'S3-Compatible Object Storage',
      requiredInProd: false,
      exampleValue: 'http://127.0.0.1:9000/app-bucket',
    })
  }

  return specs
}

function defaultPortForProtocol(proto: string): number {
  const p = proto.replace(/:$/, '').toLowerCase()
  if (p === 'postgres' || p === 'postgresql') return 5432
  if (p === 'mysql' || p === 'mariadb') return 3306
  if (p === 'redis' || p === 'rediss') return 6379
  if (p === 'mongodb') return 27017
  if (p === 'https') return 443
  return 80
}

function probeTcpSocket(host: string, port: number, sendPing: boolean, timeoutMs = 2500): Promise<InfraProbeOutcome> {
  return new Promise(resolve => {
    const started = Date.now()
    let settled = false
    const finish = (outcome: InfraProbeOutcome) => {
      if (settled) return
      settled = true
      try { socket.destroy() } catch { /* ignore */ }
      resolve(outcome)
    }
    const socket = createConnection({ host, port })
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => {
      const rtt = Date.now() - started
      if (!sendPing) {
        finish({ ok: true, status: 'reachable', latencyMs: rtt, detail: `TCP 端口连通成功 (${rtt}ms) → ${host}:${port}` })
        return
      }
      socket.write('*1\r\n$4\r\nPING\r\n')
      socket.once('data', buf => {
        const line = buf.toString('utf8').split('\r\n')[0] || ''
        const total = Date.now() - started
        if (line.startsWith('+PONG') || line.startsWith('-NOAUTH')) {
          finish({ ok: true, status: 'reachable', latencyMs: total, detail: `Redis 协议握手正常 (${line.startsWith('+PONG') ? 'PONG' : '需鉴权可达'}, ${total}ms) → ${host}:${port}` })
        } else {
          finish({ ok: true, status: 'reachable', latencyMs: total, detail: `TCP 连通成功 (${total}ms) → ${host}:${port}` })
        }
      })
      setTimeout(() => {
        finish({ ok: true, status: 'reachable', latencyMs: Date.now() - started, detail: `TCP 连通成功 (${Date.now() - started}ms) → ${host}:${port}` })
      }, 400)
    })
    socket.once('timeout', () => {
      finish({ ok: false, status: 'unreachable', detail: `连接超时 (${timeoutMs}ms) → ${host}:${port}` })
    })
    socket.once('error', err => {
      finish({ ok: false, status: 'unreachable', detail: `连接失败 (${err.message}) → ${host}:${port}` })
    })
  })
}

export async function probeInfraEndpoint(
  binding: Pick<InfraBindingContract, 'envKey' | 'category' | 'provisionMode' | 'targetEngine'>,
  plaintextSecret: string,
): Promise<InfraProbeOutcome> {
  if (binding.provisionMode === 'adapter_fallback') {
    return {
      ok: true,
      status: 'fallback_active',
      detail: '双模驱动本地降级已启用（开发/预览使用嵌入式引擎跑通全链路，生产环境强制校验真实连接串）',
    }
  }

  if (binding.provisionMode === 'local_docker') {
    const check = spawnSync('docker', ['info'], { timeout: 2500, stdio: ['ignore', 'pipe', 'pipe'] })
    if (check.status === 0) {
      return {
        ok: true,
        status: 'reachable',
        detail: `宿主机 Docker 守护进程在线，可通过项目 docker-compose.yml 拉起同构 ${binding.targetEngine || binding.category} 容器`,
      }
    }
    return {
      ok: false,
      status: 'unreachable',
      detail: '宿主机未检测到运行中的 Docker 守护进程；建议先启动 Docker Desktop，或切换为「双模驱动本地降级 (adapter_fallback)」/「填入真实连接串」',
    }
  }

  const secret = plaintextSecret.trim()
  if (!secret) {
    return {
      ok: false,
      status: 'unreachable',
      detail: `已选「真实连接串」模式，但尚未填写 ${binding.envKey} 的值`,
    }
  }

  if (/^https?:\/\//i.test(secret)) {
    const started = Date.now()
    try {
      const u = new URL(secret)
      const res = await fetch(secret, { method: 'GET', signal: AbortSignal.timeout(3000) })
      const ms = Date.now() - started
      if (res.status < 500) {
        return {
          ok: true,
          status: 'reachable',
          latencyMs: ms,
          detail: `HTTP 端点可达 (HTTP ${res.status}, ${ms}ms) → ${u.host}`,
        }
      }
      return {
        ok: false,
        status: 'unreachable',
        latencyMs: ms,
        detail: `HTTP 端点返回服务端异常 (HTTP ${res.status}, ${ms}ms) → ${u.host}`,
      }
    } catch (err) {
      return {
        ok: false,
        status: 'unreachable',
        detail: `HTTP 端点无法连通：${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  if (/^(?:postgres|postgresql|mysql|mariadb|redis|rediss|mongodb):\/\//i.test(secret)) {
    try {
      const u = new URL(secret)
      const host = u.hostname || '127.0.0.1'
      const port = u.port ? Number(u.port) : defaultPortForProtocol(u.protocol)
      const isRedis = /^rediss?:$/i.test(u.protocol)
      return await probeTcpSocket(host, port, isRedis, 2500)
    } catch (err) {
      return {
        ok: false,
        status: 'unreachable',
        detail: `连接串 URL 格式不合法：${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  if (/^sqlite:(?:\/\/)?/i.test(secret) || secret.endsWith('.sqlite') || secret.endsWith('.db')) {
    const filePath = secret.replace(/^sqlite:(?:\/\/)?/i, '')
    const parent = dirname(filePath)
    const ok = existsSync(parent)
    return {
      ok,
      status: ok ? 'reachable' : 'unreachable',
      detail: ok ? `本地数据库路径可用 (${parent})` : `本地数据库父目录不存在 (${parent})`,
    }
  }

  if (/\s/.test(secret) || secret.length < 6) {
    return {
      ok: false,
      status: 'unreachable',
      detail: `${binding.envKey} 格式异常（长度过短或含空白字符）`,
    }
  }

  return {
    ok: true,
    status: 'reachable',
    detail: `密钥格式校验通过（长 ${secret.length} 字符），将在预览与外环验收启动时通过环境变量安全注入`,
  }
}

export function formatInfraContractPrompt(bindings: InfraBindingContract[]): string {
  if (!bindings.length) return ''
  const lines = [
    '【基础设施与环境变量双模契约（P17 · 严禁硬编码单机降级库 · 外环门禁硬性核验）】',
    '当前项目已登记以下外部基础设施契约（注意：真实账密由宿主机安全保管，绝不会出现在提示词中，代码必须统一从 `process.env` 读取）：',
    ...bindings.map(b => {
      const modeDesc = b.provisionMode === 'real_url'
        ? '🟢 已绑定真实连接（外环验收与预览进程会自动注入 process.env.' + b.envKey + '）'
        : b.provisionMode === 'local_docker'
          ? '🐳 本机 Docker 同构容器模式'
          : '🟡 用户暂未提供连接串 → 启用双模 Adapter 本地降级（开发/测试无环境变量时走嵌入式本地存储闭环，配置环境变量后零改代码直连真服务）'
      return `- \`${b.envKey}\` [${b.category} · 目标引擎: ${b.targetEngine || b.label} · ${b.requiredInProd ? '生产环境必填 Fail-Fast' : '生产可选降级'}]：${modeDesc}`
    }),
    '交付铁律（外环 `InfraContractGate` 自动逐项静态+运行态实测，缺一不可）：',
    '1. **双模驱动适配层（Adapter / Repository）**：业务路由严禁写死单机 `app.sqlite` 而忽略上述环境变量！必须在配置/存储适配层显式读取 `process.env.<ENV_KEY>`（例如检测到 `process.env.DATABASE_URL` 走生产驱动分支；未配置且 `NODE_ENV !== "production"` 时回退嵌入式 `node:sqlite` 本地文件），并在 `GET /api/health` 的 `integrations` 数组中如实披露每项 `envKey` 当前激活的是真实连接还是本地降级驱动；',
    '2. **生产环境 Fail-Fast 防丢数据预检**：服务启动入口必须校验 `process.env.NODE_ENV === "production"`——凡标记为「生产环境必填 Fail-Fast」的变量（如 `' + (bindings.filter(b => b.requiredInProd).map(b => b.envKey).join('`、`') || 'DATABASE_URL') + '`）为空时，**必须立即向 stderr 输出缺失变量名并 `process.exit(1)` 拒绝启动**（外环门禁会以 `NODE_ENV=production` 空变量实测启动，若静默返回 200 OK 将直接红灯拦截！）；',
    '3. **生产部署四件套落盘**：仓库根目录必须提交 `.env.example`（包含上表全部变量名与示例格式，严禁含真实密码）、`docker-compose.yml`（编排架构同构数据库/缓存容器）以及正式 SQL 建表迁移文件（如 `db/migrations/001_init.sql`）。',
  ]
  return lines.join('\n')
}

function collectFilesRecursive(dir: string, rootDir = resolve(dir), acc: string[] = []): string[] {
  const absDir = resolve(dir)
  if (!dir || !existsSync(absDir) || acc.length >= 500) return acc
  let entries
  try { entries = readdirSync(absDir, { withFileTypes: true }) } catch { return acc }
  for (const ent of entries) {
    if (acc.length >= 500) break
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '_upstream') continue
    const full = join(absDir, ent.name)
    const rel = relative(rootDir, full).replaceAll('\\', '/')
    if (ent.isDirectory()) collectFilesRecursive(full, rootDir, acc)
    else if (ent.isFile()) acc.push(rel)
  }
  return acc
}

function allocateEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createNetServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

export async function verifyProductionFailFast(
  workspace: string,
  previewCommand: string,
  requiredEnvKeys: string[],
  timeoutMs = 3000,
): Promise<{ ok: boolean; skipped?: boolean; detail: string }> {
  if (!requiredEnvKeys.length) return { ok: true, skipped: false, detail: '无生产必填 Fail-Fast 变量' }

  let cmd = previewCommand.trim()
  if (!cmd) {
    if (existsSync(join(workspace, 'src', 'server.mjs'))) cmd = `${process.execPath} src/server.mjs`
    else if (existsSync(join(workspace, 'src', 'server.js'))) cmd = `${process.execPath} src/server.js`
    else if (existsSync(join(workspace, 'package.json'))) {
      try {
        const pkg = JSON.parse(readFileSync(join(workspace, 'package.json'), 'utf8'))
        if (pkg?.scripts?.start) cmd = 'npm run start'
      } catch { /* ignore */ }
    }
  }
  if (!cmd) {
    return { ok: true, skipped: true, detail: '无后端启动命令，跳过生产 Fail-Fast 进程探针 (skipped)' }
  }

  const port = await allocateEphemeralPort()
  const probeDataDir = join(tmpdir(), `bench-prod-preflight-${process.pid}-${Date.now()}`)
  mkdirSync(probeDataDir, { recursive: true, mode: 0o700 })

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: probeDataDir,
    TMPDIR: probeDataDir,
    NODE_ENV: 'production',
    PORT: String(port),
    HARNESS_TEST_PORT: String(port),
    HARNESS_TEST_DATA_DIR: probeDataDir,
  }
  for (const k of requiredEnvKeys) {
    env[k] = ''
  }

  return new Promise(resolve => {
    let exited = false
    let exitCode: number | null = null
    let stderrBuf = ''
    const child = spawn('/bin/sh', ['-c', cmd], {
      cwd: workspace,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.on('data', chunk => { stderrBuf = (stderrBuf + String(chunk)).slice(-1200) })
    child.stderr?.on('data', chunk => { stderrBuf = (stderrBuf + String(chunk)).slice(-1200) })
    child.once('exit', code => {
      exited = true
      exitCode = code
    })

    const killChild = () => {
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGTERM') } catch { /* ignore */ }
        setTimeout(() => {
          if (child.pid) {
            try { process.kill(-child.pid, 'SIGKILL') } catch { /* ignore */ }
          }
        }, 120).unref()
      }
    }

    const started = Date.now()
    const poll = async () => {
      if (exited) {
        if (exitCode !== 0) {
          resolve({
            ok: true,
            detail: `NODE_ENV=production 缺失 ${requiredEnvKeys.join('/')} 时服务正确执行 Fail-Fast 退出 (exit=${exitCode})`,
          })
        } else {
          resolve({
            ok: false,
            detail: `NODE_ENV=production 缺失必填变量 ${requiredEnvKeys.join('/')} 时进程以 exit=0 正常退出而未报错阻断`,
          })
        }
        return
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(350) })
        if (res.status < 500) {
          let bodyOk = true
          try {
            const j = await res.json() as { ok?: boolean }
            if (j && j.ok === false) bodyOk = false
          } catch { /* non-json 200 still means booted */ }
          killChild()
          if (bodyOk) {
            resolve({
              ok: false,
              detail: `NODE_ENV=production 且未提供必填变量（${requiredEnvKeys.join('、')}）时，服务未执行 Fail-Fast 阻断，反而静默降级启动并返回 HTTP ${res.status}（生产环境会导致容器静默写入临时文件丢数据）！请在启动入口检测 process.env.NODE_ENV === 'production' 且缺少必填变量时立即 console.error 并 process.exit(1)。`,
            })
          } else {
            resolve({ ok: true, detail: `NODE_ENV=production 缺参时健康探针已显式拒绝服务 (ok:false)` })
          }
          return
        }
      } catch {
        // port not bound yet
      }
      if (Date.now() - started >= timeoutMs) {
        killChild()
        resolve({
          ok: false,
          skipped: false,
          detail: `NODE_ENV=production 缺失必填变量（${requiredEnvKeys.join('、')}）时服务在 ${timeoutMs}ms 内未执行 Fail-Fast 退出（超时 fail-closed 阻断，stderr=${stderrBuf.trim().slice(-160) || 'empty'}）`,
        })
        return
      }
      setTimeout(poll, 160)
    }
    setTimeout(poll, 120)
  })
}

export async function runInfraContractGate(
  workspace: string,
  bindings: InfraBindingContract[],
  opts: { previewCommand?: string; forbiddenSecrets?: string[] } = {},
): Promise<InfraContractGateReport> {
  if (!bindings.length) {
    return {
      ok: true,
      checkedBindings: 0,
      hasEnvExample: true,
      hasDockerCompose: true,
      hasSqlMigrations: true,
      prodFailFastVerified: true,
      prodFailFastSkipped: false,
      missingEnvKeysInExample: [],
      unreferencedEnvKeysInCode: [],
      leakedSecretFiles: [],
      violations: [],
    }
  }

  const allFiles = collectFilesRecursive(workspace)
  const violations: string[] = []

  // 1. Check .env.example
  const envExampleRel = allFiles.find(f => f === '.env.example' || f.endsWith('/.env.example'))
  const hasEnvExample = Boolean(envExampleRel)
  const missingEnvKeysInExample: string[] = []
  if (!envExampleRel) {
    violations.push(`缺少 \`.env.example\` 环境变量契约模板文件（须列出 ${bindings.map(b => b.envKey).join('、')} 的格式示例与降级说明）`)
  } else {
    const content = readFileSync(join(workspace, envExampleRel), 'utf8')
    for (const b of bindings) {
      if (!content.includes(b.envKey)) missingEnvKeysInExample.push(b.envKey)
    }
    if (missingEnvKeysInExample.length) {
      violations.push(`\`.env.example\` 未覆盖以下已登记基础设施环境变量：${missingEnvKeysInExample.join('、')}`)
    }
  }

  // 2. Check docker-compose.yml & SQL migrations when external database/cache engine is declared
  const needsExternalDb = bindings.some(b => b.category === 'database' && !/sqlite/i.test(b.targetEngine))
  const needsCompose = needsExternalDb || bindings.some(b => b.category === 'cache')
  const hasDockerCompose = allFiles.some(f => /^(?:docker-compose|compose)\.ya?ml$/i.test(f))
  if (needsCompose && !hasDockerCompose) {
    const engines = bindings.filter(b => b.category === 'database' || b.category === 'cache').map(b => b.targetEngine || b.envKey).join(' / ')
    violations.push(`缺少 \`docker-compose.yml\` 同构容器编排文件（架构已选定外部基础设施：${engines}，须提供一键本地容器拉起配置）`)
  }

  const hasSqlMigrations = allFiles.some(f => extname(f).toLowerCase() === '.sql')
  if (needsExternalDb && !hasSqlMigrations) {
    const dbEngine = bindings.find(b => b.category === 'database')?.targetEngine || '生产数据库'
    violations.push(`缺少生产数据库 SQL 建表/迁移脚本（如 \`db/migrations/001_init.sql\`，须对应 ${dbEngine} 方言）`)
  }

  // 3. Check dual-mode adapter envKey reference in backend code + zero leaked plaintext secrets
  const codeExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.go'])
  const codeFiles = allFiles.filter(f => codeExts.has(extname(f).toLowerCase()) && !f.startsWith('test/') && !f.startsWith('tests/') && !f.startsWith('public/'))
  let combinedBackendCode = ''
  const leakedSecretFiles: string[] = []
  const secretsToScan = (opts.forbiddenSecrets ?? []).map(s => s.trim()).filter(s => s.length >= 10)

  for (const rel of allFiles) {
    const full = join(workspace, rel)
    try {
      const st = statSync(full)
      if (!st.isFile() || st.size > 512 * 1024) continue
      const txt = readFileSync(full, 'utf8')
      if (codeFiles.includes(rel)) combinedBackendCode += '\n' + txt
      for (const sec of secretsToScan) {
        if (txt.includes(sec) && !leakedSecretFiles.includes(rel)) {
          leakedSecretFiles.push(rel)
        }
      }
    } catch { /* ignore binary */ }
  }

  if (leakedSecretFiles.length) {
    violations.push(`检测到真实敏感连接串/密钥被明文写入仓库文件：${leakedSecretFiles.join('、')}（必须移除并统一通过 process.env 读取）`)
  }

  const unreferencedEnvKeysInCode: string[] = []
  for (const b of bindings) {
    if (b.requiredInProd || b.category === 'database') {
      if (!combinedBackendCode.includes(b.envKey)) {
        unreferencedEnvKeysInCode.push(b.envKey)
      }
    }
  }
  if (unreferencedEnvKeysInCode.length) {
    violations.push(`后端源码未读取环境变量 ${unreferencedEnvKeysInCode.join('、')}（严禁写死单机本地数据库而忽略环境变量，必须通过 StorageAdapter / 配置层按 process.env 动态路由）`)
  }

  // 4. Runtime NODE_ENV=production Fail-Fast Preflight Check
  const requiredInProdKeys = bindings.filter(b => b.requiredInProd).map(b => b.envKey)
  let prodFailFastVerified = true
  let prodFailFastSkipped = false
  if (requiredInProdKeys.length > 0 && unreferencedEnvKeysInCode.length === 0) {
    const probe = await verifyProductionFailFast(workspace, opts.previewCommand ?? '', requiredInProdKeys)
    prodFailFastSkipped = Boolean(probe.skipped)
    prodFailFastVerified = !prodFailFastSkipped && probe.ok
    if (!probe.ok) {
      violations.push(probe.detail)
    }
  } else if (requiredInProdKeys.length > 0) {
    prodFailFastVerified = false
  }

  return {
    ok: violations.length === 0,
    checkedBindings: bindings.length,
    hasEnvExample,
    hasDockerCompose,
    hasSqlMigrations,
    prodFailFastVerified,
    prodFailFastSkipped,
    missingEnvKeysInExample,
    unreferencedEnvKeysInCode,
    leakedSecretFiles,
    violations,
  }
}
