import { randomUUID } from 'node:crypto'
import { DESIGN_PRESETS } from './design-presets.ts'
import { safeJsonParse, warnNonFatal } from './safe-utils.ts'
import { ProjectStore } from './project-store.ts'
import { choice, id, ids, integer, object, text } from './contracts.ts'
import type { Input } from './contracts.ts'
import { planningSkills } from './presets.ts'
import type { AnalysisKind } from './presets.ts'
import { registerConnectionSecretResolver, validateConnectionUrl } from './agent-loop.ts'
import type { ModelProtocol, NativeConnection, ToolProfile } from './agent-loop.ts'
import { decryptInfraSecret, encryptInfraSecret, maskInfraSecret } from './infra-contract.ts'
import { detectHostOSInfo } from './os-tools.ts'
import { validateMCPCommand } from './mcp-client.ts'
import type { MCPServerConfig, MCPToolInfo, MCPTransportKind } from './mcp-client.ts'
import { classifyModel, enrichCatalog, recommendBindingsForRoles } from './model-tiers.ts'
import type { ModelBenchmark, ModelCatalogEntry } from './model-tiers.ts'
import { listSkillSummaries } from './skills-loader.ts'

export type ChatAction = { type: string; label: string; payload?: Record<string, unknown> }

export function extractReplyMeta(snapshotRaw: unknown) {
  const s = safeJsonParse<Record<string, unknown>>(snapshotRaw, {}, 'company-store:reply-meta')
  const ctx = (s.contextCounts && typeof s.contextCounts === 'object') ? s.contextCounts as Record<string, unknown> : null
  const roleTitle = typeof s.title === 'string' ? s.title : ''
  const routeReason = typeof s.routeReason === 'string' ? s.routeReason : ''
  const toolProfile = typeof s.tool_profile === 'string' ? s.tool_profile : (typeof s.toolProfile === 'string' ? s.toolProfile : '')
  const autonomyLevel = typeof s.autonomy_level === 'string' ? s.autonomy_level : (typeof s.autonomyLevel === 'string' ? s.autonomyLevel : '')
  const webAccess = s.web_access !== undefined ? Number(s.web_access) !== 0 : (typeof s.webAccess === 'boolean' ? s.webAccess : undefined)
  if (!roleTitle && !routeReason && !toolProfile && !autonomyLevel && !ctx) return null
  return {
    ...(roleTitle ? { roleTitle } : {}),
    ...(routeReason ? { routeReason } : {}),
    ...(toolProfile ? { toolProfile } : {}),
    ...(autonomyLevel ? { autonomyLevel } : {}),
    ...(webAccess !== undefined ? { webAccess } : {}),
    ...(ctx ? {
      contextCounts: {
        memories: Number(ctx.memories ?? 0),
        knowledge: Number(ctx.knowledge ?? 0),
        ownerPrefs: Number(ctx.ownerPrefs ?? 0),
      },
    } : {}),
  }
}

export type RoleCandidate = {
  id: string
  employeeId: string | null
  name: string
  roleId: string
  ready?: boolean
}

export type PlannedChatSubTask = {
  target: RoleCandidate
  subQuestion: string
  routeReason: string
}

export type PlannedChatRoute = {
  primary: RoleCandidate | null
  routeReason: string
  clauseCount: number
  subTasks: PlannedChatSubTask[]
}

const ROLE_LABELS: Record<string, string> = {
  product: '产品需求',
  design: 'UI/交互设计',
  engineering: '研发与架构',
  qa: '测试与质量',
  ops: '运营与增长',
  pm: '项目统筹',
}

const ROLE_INTENT_LEXICON: [string, RegExp][] = [
  ['design', /原型|配色|颜色|色号|色值|布局|弹窗样式|交互|视觉|CSS|字体|圆角|窄屏|宽一点|窄一点|按钮位置|界面|UI|UX|线框/i],
  ['engineering', /架构|接口|API|数据库|SQL|SQLite|MySQL|Postgres|表结构|字段|代码|报错|403|404|500|部署|切片|延迟|并发|幂等|后端|目录|Git|仓库|重构|编译/i],
  ['qa', /测试|用例|验收|漏测|Mock|沙箱桩|回归|冒烟|缺陷|Bug|边界|压测|覆盖率|打假|断言|E2E/i],
  ['product', /PRD|需求|竞品|范围|砍掉|V1|V2|用户旅程|商业|定位|价值|功能清单|澄清|故事|漏项/i],
  ['ops', /运营|留存|客诉|坏例|Badcase|转化率|埋点|巡检|周报|灰度|回流|增长/i],
  ['pm', /排期|进度|卡在哪|协调|风险汇总|里程碑状态|谁在忙|任务池|阻塞/i],
]

export function isSteerOrCorrectionMessage(question: string): boolean {
  const clean = String(question || '').trim()
  return /^(?:[@＠][A-Za-z0-9_\u4e00-\u9fa5-]+\s*[,，:：]?\s*)?(?:不对|停一下|暂停|等一下|等等|先别|别用|改一下|改成|换个|换成|纠正一下|纠正：|取消刚才|算了|重来|撤回刚才|stop\b|wait\b|hold\s+on\b|pause\b|cancel\b|never\s*mind\b|scratch\s+that\b|instead\b|actually\s*[,，:：]?|correction\s*[:：]|no\s*[,，]\s*(?:use|do|don't|make|switch|change)\b|change\s+(?:that|it|to)\b|switch\s+to\b|abort\b)/i.test(clean)
}

export function planGroupMessageRouting(
  question: string,
  candidates: RoleCandidate[],
  ctx: {
    recipientId?: string | null
    lastSpeakerId?: string | null
    activeStageOwnerRole?: string | null
  } = {},
): PlannedChatRoute {
  const q = String(question || '').trim()
  if (!candidates.length) {
    return { primary: null, routeReason: '暂无可用成员', clauseCount: 1, subTasks: [] }
  }

  // 0. Private DM or explicit target memberId
  if (ctx.recipientId) {
    const direct = candidates.find(c => c.id === ctx.recipientId || c.employeeId === ctx.recipientId) ?? candidates[0]
    return { primary: direct, routeReason: '私聊直达', clauseCount: 1, subTasks: [] }
  }

  const readyPool = candidates.filter(c => c.ready !== false)
  const pool = readyPool.length ? readyPool : candidates

  // 1. Explicit @Name mentions with boundary matching (so @Li never matches @Lina; longest match wins at same offset)
  const rawMentions: { cand: RoleCandidate; pos: number; len: number }[] = []
  for (const c of pool) {
    const name = c.name.trim()
    if (!name) continue
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(?:^|[^A-Za-z0-9_])([@＠]${esc})(?=$|[^A-Za-z0-9_-])`)
    const m = re.exec(q)
    if (m) {
      const atOffset = m.index + (m[0].length - m[1].length)
      rawMentions.push({ cand: c, pos: atOffset, len: name.length })
    }
  }
  rawMentions.sort((a, b) => a.pos - b.pos || b.len - a.len)
  const mentions: { cand: RoleCandidate; pos: number }[] = []
  let lastAcceptedEnd = -1
  for (const m of rawMentions) {
    if (m.pos < lastAcceptedEnd) continue
    mentions.push({ cand: m.cand, pos: m.pos })
    lastAcceptedEnd = m.pos + 1 + m.len
  }
  if (mentions.length > 0) {
    const primary = mentions[0].cand
    const seen = new Set([primary.id])
    const subTasks: PlannedChatSubTask[] = []
    for (const m of mentions.slice(1)) {
      if (seen.has(m.cand.id) || subTasks.length >= 2) continue
      seen.add(m.cand.id)
      subTasks.push({
        target: m.cand,
        subQuestion: q,
        routeReason: `多成员同时 @点名自动入池（@${m.cand.name}）`,
      })
    }
    return {
      primary,
      routeReason: subTasks.length ? `显式多成员 @点名（主答 @${primary.name} + ${subTasks.length} 人入池接力）` : `显式 @${primary.name} 点名直达`,
      clauseCount: 1,
      subTasks,
    }
  }

  // 2. Clause-level multi-question splitting & domain intent scoring
  const rawClauses = q
    .split(/(?:[？?；;\n]+|(?=\s*(?:另外|还有|同时|顺便问|再问|以及|其次)))/)
    .map(s => s.trim())
    .filter(s => s.length >= 2)
  const clauses = rawClauses.length ? rawClauses : [q]

  const findByRole = (roleId: string) => pool.find(c => c.roleId === roleId) ?? null
  const clauseMatches: { clause: string; cand: RoleCandidate; roleId: string }[] = []

  for (const cl of clauses) {
    let bestRole = ''
    let bestHits = 0
    for (const [roleId, rx] of ROLE_INTENT_LEXICON) {
      if (!findByRole(roleId)) continue
      const globalRx = new RegExp(rx.source, 'gi')
      const hits = (cl.match(globalRx) ?? []).length
      if (hits > bestHits) {
        bestHits = hits
        bestRole = roleId
      }
    }
    if (bestRole && bestHits > 0) {
      const cand = findByRole(bestRole)
      if (cand) clauseMatches.push({ clause: cl, cand, roleId: bestRole })
    }
  }

  if (clauseMatches.length > 0) {
    const orderedCands: RoleCandidate[] = []
    const clausesByCand = new Map<string, { cand: RoleCandidate; roleId: string; list: string[] }>()
    for (const cm of clauseMatches) {
      if (!clausesByCand.has(cm.cand.id)) {
        orderedCands.push(cm.cand)
        clausesByCand.set(cm.cand.id, { cand: cm.cand, roleId: cm.roleId, list: [] })
      }
      clausesByCand.get(cm.cand.id)!.list.push(cm.clause)
    }

    const primary = orderedCands[0]
    const pInfo = clausesByCand.get(primary.id)!
    if (orderedCands.length >= 2) {
      const subTasks: PlannedChatSubTask[] = orderedCands.slice(1, 3).map(c => {
        const info = clausesByCand.get(c.id)!
        return {
          target: c,
          subQuestion: info.list.join('；'),
          routeReason: `复合多问拆单 → ${ROLE_LABELS[info.roleId] || info.roleId}子问题`,
        }
      })
      return {
        primary,
        routeReason: `复合多问拆单（主答 ${ROLE_LABELS[pInfo.roleId] || pInfo.roleId} + ${subTasks.length} 角色子单入池）`,
        clauseCount: clauses.length,
        subTasks,
      }
    }
    return {
      primary,
      routeReason: `领域意图直达（${ROLE_LABELS[pInfo.roleId] || pInfo.roleId}）`,
      clauseCount: clauses.length,
      subTasks: [],
    }
  }

  // 3. Thread Affinity: follow-up to the colleague who just spoke in this room
  if (ctx.lastSpeakerId) {
    const lastCand = pool.find(c => c.id === ctx.lastSpeakerId || c.employeeId === ctx.lastSpeakerId)
    if (lastCand) {
      return {
        primary: lastCand,
        routeReason: `上下文追问粘性（承接 @${lastCand.name} 上一条发言）`,
        clauseCount: clauses.length,
        subTasks: [],
      }
    }
  }

  // 4. Stage-aware owner fallback -> PM -> Product -> First ready
  if (ctx.activeStageOwnerRole) {
    const stageOwner = findByRole(ctx.activeStageOwnerRole)
    if (stageOwner) {
      return {
        primary: stageOwner,
        routeReason: `当前阶段主责兜底（${ROLE_LABELS[ctx.activeStageOwnerRole] || ctx.activeStageOwnerRole}）`,
        clauseCount: clauses.length,
        subTasks: [],
      }
    }
  }
  const fallback = findByRole('pm') ?? findByRole('product') ?? pool[0]
  return {
    primary: fallback,
    routeReason: '群聊默认统筹响应',
    clauseCount: clauses.length,
    subTasks: [],
  }
}

export function defaultToolProfileForRole(roleId: string): ToolProfile {
  if (roleId === 'engineering') return 'scoped_write'
  if (roleId === 'qa') return 'qa_verify'
  return 'readonly'
}

export class CompanyStore extends ProjectStore {
  #preemptedReplies = new Set<string>()
  #unregisterSecretResolver: (() => void) | null = null

  constructor(path: string) {
    super(path)
    this.#unregisterSecretResolver = registerConnectionSecretResolver(connId => this.resolveModelConnectionSecret(connId))
  }

  override close() {
    this.#unregisterSecretResolver?.()
    this.#unregisterSecretResolver = null
    super.close()
  }

  resolveModelConnectionSecret(connectionId: string): string {
    if (!connectionId) return ''
    try {
      const row = this.db.prepare('SELECT secret_ciphertext FROM model_connections WHERE id=?').get(connectionId)
      const cipher = String(row?.secret_ciphertext ?? '')
      if (!cipher) return ''
      return decryptInfraSecret(this.storageDir, cipher)
    } catch {
      return ''
    }
  }

  consumePreemptedReplies(): string[] {
    if (!this.#preemptedReplies.size) return []
    const out = [...this.#preemptedReplies]
    this.#preemptedReplies.clear()
    return out
  }

  insertPoolTask(entry: {
    id?: string
    projectId?: string | null
    room?: string
    employeeId?: string | null
    memberId?: string | null
    roleId: string
    assigneeName: string
    priority?: number
    lane: 'fast_chat' | 'heavy_work' | 'analysis'
    kind: string
    title: string
    payload?: Record<string, unknown>
    repoId?: string | null
    sourceMessageId?: string | null
    refId?: string | null
    state?: 'queued' | 'running' | 'done' | 'superseded' | 'cancelled' | 'failed'
    routeReason?: string
  }) {
    const poolId = entry.id ?? randomUUID()
    this.db.prepare(`INSERT INTO role_task_pool(
      id,project_id,room,employee_id,member_id,role_id,assignee_name,priority,lane,kind,title,payload_json,repo_id,source_message_id,ref_id,state,route_reason
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      poolId,
      entry.projectId ?? null,
      entry.room ?? '',
      entry.employeeId ?? null,
      entry.memberId ?? null,
      entry.roleId || 'pm',
      entry.assigneeName || '工作室',
      entry.priority ?? 1,
      entry.lane,
      entry.kind,
      entry.title.slice(0, 240),
      JSON.stringify(entry.payload ?? {}),
      entry.repoId ?? null,
      entry.sourceMessageId ?? null,
      entry.refId ?? null,
      entry.state ?? 'queued',
      (entry.routeReason ?? '').slice(0, 200),
    )
    return poolId
  }

  updatePoolTaskByRef(
    refId: string,
    state: 'queued' | 'running' | 'done' | 'superseded' | 'cancelled' | 'failed',
    resultSummary?: string,
  ) {
    if (!refId) return
    if (resultSummary !== undefined) {
      this.db.prepare('UPDATE role_task_pool SET state=?, result_summary=?, updated_at=CURRENT_TIMESTAMP WHERE ref_id=? AND state NOT IN (\'superseded\',\'cancelled\')')
        .run(state, resultSummary.slice(0, 300), refId)
    } else {
      this.db.prepare('UPDATE role_task_pool SET state=?, updated_at=CURRENT_TIMESTAMP WHERE ref_id=? AND state NOT IN (\'superseded\',\'cancelled\')')
        .run(state, refId)
    }
  }

  recoverRoleTaskPool() {
    this.db.exec(`UPDATE role_task_pool
      SET state = CASE
        WHEN ref_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM work_runs wr WHERE wr.id = role_task_pool.ref_id AND wr.status IN ('accepted','ready')
        ) THEN 'done'
        ELSE 'failed'
      END,
      result_summary = CASE
        WHEN COALESCE(result_summary, '') != '' THEN result_summary
        WHEN ref_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM work_runs wr WHERE wr.id = role_task_pool.ref_id AND wr.status IN ('accepted','ready')
        ) THEN '关联执行已完成（重启自动对账）'
        ELSE '服务重启时已终止或对账结束'
      END,
      updated_at = CURRENT_TIMESTAMP
      WHERE state = 'running'`)
  }

  listRoleTaskPool(projectId?: string | null, limit = 36) {
    const rows = projectId
      ? this.db.prepare('SELECT * FROM role_task_pool WHERE project_id=? ORDER BY CASE state WHEN \'running\' THEN 0 WHEN \'queued\' THEN 1 ELSE 2 END, priority ASC, rowid DESC LIMIT ?').all(projectId, limit)
      : this.db.prepare('SELECT * FROM role_task_pool ORDER BY CASE state WHEN \'running\' THEN 0 WHEN \'queued\' THEN 1 ELSE 2 END, priority ASC, rowid DESC LIMIT ?').all(limit)
    return rows.map(r => ({
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      room: String(r.room || ''),
      employeeId: r.employee_id ? String(r.employee_id) : null,
      memberId: r.member_id ? String(r.member_id) : null,
      roleId: String(r.role_id || ''),
      assigneeName: String(r.assignee_name || ''),
      priority: Number(r.priority ?? 1),
      lane: String(r.lane) as 'fast_chat' | 'heavy_work' | 'analysis',
      kind: String(r.kind || ''),
      title: String(r.title || ''),
      repoId: r.repo_id ? String(r.repo_id) : null,
      refId: r.ref_id ? String(r.ref_id) : null,
      state: String(r.state),
      routeReason: String(r.route_reason || ''),
      resultSummary: String(r.result_summary || ''),
      createdAt: String(r.created_at || ''),
      updatedAt: String(r.updated_at || ''),
    }))
  }

  roleTaskPoolSummary(projectId?: string | null) {
    const items = this.listRoleTaskPool(projectId, 40)
    const activeRows = projectId
      ? this.db.prepare("SELECT employee_id, member_id, assignee_name, state FROM role_task_pool WHERE project_id=? AND state IN ('running','queued')").all(projectId)
      : this.db.prepare("SELECT employee_id, member_id, assignee_name, state FROM role_task_pool WHERE state IN ('running','queued')").all()
    const byEmployee: Record<string, { running: number; queued: number }> = {}
    const byMember: Record<string, { running: number; queued: number }> = {}
    let runningCount = 0
    let queuedCount = 0
    for (const r of activeRows) {
      const isRun = r.state === 'running'
      if (isRun) runningCount++
      else queuedCount++
      if (r.employee_id) {
        const ek = String(r.employee_id)
        byEmployee[ek] ??= { running: 0, queued: 0 }
        if (isRun) byEmployee[ek].running++
        else byEmployee[ek].queued++
      }
      if (r.member_id) {
        const mk = String(r.member_id)
        byMember[mk] ??= { running: 0, queued: 0 }
        if (isRun) byMember[mk].running++
        else byMember[mk].queued++
      }
    }
    return { runningCount, queuedCount, byEmployee, byMember, items }
  }

  prioritizePoolTask(poolId: string, priority = 0) {
    const row = this.db.prepare('SELECT id, ref_id, kind, state FROM role_task_pool WHERE id=?').get(poolId)
    if (!row) throw new Error('找不到该任务池条目')
    if (row.state !== 'queued') throw new Error('只有排队中的任务可以插队置顶')
    const p = integer(priority, 0, 3)
    this.db.prepare('UPDATE role_task_pool SET priority=?, route_reason=CASE WHEN instr(route_reason,\'手动插队\')>0 THEN route_reason ELSE \'🔥 手动置顶插队 · \'||route_reason END, updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(p, poolId)
    return { id: poolId, priority: p }
  }

  cancelPoolTask(poolId: string) {
    const row = this.db.prepare('SELECT * FROM role_task_pool WHERE id=?').get(poolId)
    if (!row) throw new Error('找不到该任务池条目')
    if (row.state !== 'queued') throw new Error('只有排队中的任务可以直接取消（运行中任务请点暂停）')
    this.db.prepare("UPDATE role_task_pool SET state='cancelled', result_summary='已由负责人从任务池取消', updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .run(poolId)
    const refId = row.ref_id ? String(row.ref_id) : ''
    if (refId) {
      this.db.prepare("UPDATE chat_replies SET state='done', answer='⏹ [已从角色任务池取消]', updated_at=CURRENT_TIMESTAMP WHERE message_id=? AND state='queued'").run(refId)
      this.db.prepare("UPDATE team_handoffs SET status='done', detail='已从角色任务池取消' WHERE id=? AND status='queued'").run(refId)
      this.db.prepare("UPDATE work_runs SET status='superseded', detail='已从角色任务池取消排队' WHERE id=? AND status='queued'").run(refId)
      this.db.prepare("UPDATE analysis_runs SET state='failed', detail='已从角色任务池取消排队' WHERE id=? AND state='queued'").run(refId)
    }
    return { id: poolId, cancelled: true }
  }
  protected mapModelConnectionRow(row: Record<string, unknown>) {
    const credentialEnv = String(row.credential_env ?? '')
    const hasStoredSecret = Boolean(String(row.secret_ciphertext ?? '').trim())
    const protocol = String(row.protocol ?? 'openai') as ModelProtocol
    const credentialReady = protocol === 'ollama'
      || hasStoredSecret
      || Boolean(credentialEnv && process.env[credentialEnv])
    return {
      id: String(row.id),
      name: String(row.name),
      protocol,
      baseUrl: String(row.base_url),
      credentialEnv,
      hasStoredSecret,
      secretPreview: String(row.secret_preview ?? ''),
      credentialReady,
      defaultModel: String(row.default_model),
      thinking: Boolean(row.thinking),
      probe: JSON.parse(String(row.probe || '{}')),
      catalog: enrichCatalog(JSON.parse(String(row.catalog || '[]'))),
      updatedAt: String(row.updated_at),
    }
  }

  listModelConnections() {
    return (this.db.prepare('SELECT * FROM model_connections ORDER BY updated_at DESC, id').all() as Record<string, unknown>[])
      .map(row => this.mapModelConnectionRow(row))
  }

  getModelConnection(connectionId: string) {
    const row = this.db.prepare('SELECT * FROM model_connections WHERE id=?').get(connectionId) as Record<string, unknown> | undefined
    return row ? this.mapModelConnectionRow(row) : null
  }

  saveModelCatalog(connectionId: string, catalog: { id: string; chat?: boolean; benchmark?: ModelBenchmark }[]) {
    const existing = this.getModelConnection(connectionId)
    if (!existing) throw new Error('找不到该模型连接')
    const enriched = enrichCatalog(catalog.slice(0, 200), existing.catalog)
    this.db.prepare('UPDATE model_connections SET catalog=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(JSON.stringify(enriched), connectionId)
    return { id: connectionId, catalog: enriched }
  }

  saveModelBenchmarks(connectionId: string, benchmarks: Record<string, ModelBenchmark>) {
    const existing = this.getModelConnection(connectionId)
    if (!existing) throw new Error('找不到该模型连接')
    const baseList: { id: string; chat?: boolean; benchmark?: ModelBenchmark }[] = existing.catalog.map(m => ({
      id: m.id,
      chat: m.chat,
      benchmark: benchmarks[m.id] ?? m.benchmark,
    }))
    for (const [modelId, bench] of Object.entries(benchmarks)) {
      if (!baseList.some(m => m.id === modelId)) {
        baseList.push({ id: modelId, benchmark: bench })
      }
    }
    const enriched = enrichCatalog(baseList)
    this.db.prepare('UPDATE model_connections SET catalog=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(JSON.stringify(enriched), connectionId)
    return { id: connectionId, catalog: enriched }
  }

  autoBindRolesByTier(connectionId: string) {
    const conn = this.getModelConnection(connectionId)
    if (!conn) throw new Error('找不到该模型连接')
    const roles = this.db.prepare('SELECT DISTINCT id FROM company_roles').all().map(r => String(r.id))
    const recs = recommendBindingsForRoles(conn.catalog, conn.defaultModel, roles)
    this.transaction(() => {
      for (const rec of recs) {
        this.db.prepare(`INSERT INTO role_model_bindings(role_id,connection_id,model,thinking,tool_profile)
          VALUES (?,?,?,?,?) ON CONFLICT(role_id) DO UPDATE SET connection_id=excluded.connection_id,
          model=excluded.model,thinking=excluded.thinking,tool_profile=excluded.tool_profile`)
          .run(rec.roleId, conn.id, rec.model, rec.thinking ? 1 : 0, defaultToolProfileForRole(rec.roleId))
      }
    })
    return { connectionId: conn.id, bindings: recs }
  }

  #rowToMCPServer(row: Record<string, unknown>): MCPServerConfig {
    const rawTransport = String(row.transport || 'stdio')
    const transport: MCPTransportKind = (rawTransport === 'http' || rawTransport === 'sse') ? rawTransport : 'stdio'
    const headers = safeJsonParse<Record<string, string>>(row.headers_json, {}, 'company-store:mcp-headers')
    return {
      id: String(row.id),
      name: String(row.name),
      command: String(row.command || ''),
      args: safeJsonParse<string[]>(row.args, [], 'company-store:mcp-args'),
      envKeys: safeJsonParse<string[]>(row.env_keys, [], 'company-store:mcp-env-keys'),
      enabled: Boolean(row.enabled),
      transport,
      url: String(row.url || ''),
      headers,
      toolsCache: safeJsonParse<MCPToolInfo[]>(row.tools_cache, [], 'company-store:mcp-tools-cache'),
      lastError: String(row.last_error || ''),
      updatedAt: String(row.updated_at),
    }
  }

  listMCPServers(): MCPServerConfig[] {
    return (this.db.prepare('SELECT * FROM mcp_servers ORDER BY updated_at DESC, id').all() as Record<string, unknown>[])
      .map(row => this.#rowToMCPServer(row))
  }

  getMCPServer(serverId: string): MCPServerConfig | null {
    const row = this.db.prepare('SELECT * FROM mcp_servers WHERE id=?').get(serverId) as Record<string, unknown> | undefined
    return row ? this.#rowToMCPServer(row) : null
  }

  saveMCPTools(serverId: string, tools: MCPToolInfo[], lastError = '') {
    const res = this.db.prepare('UPDATE mcp_servers SET tools_cache=?, last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(JSON.stringify(tools), lastError, serverId)
    if (!res.changes) throw new Error('找不到该 MCP 服务')
    return { id: serverId, tools, lastError }
  }

  listRoleModelBindings() {
    return this.db.prepare('SELECT * FROM role_model_bindings ORDER BY role_id').all().map(row => ({
      roleId: String(row.role_id),
      connectionId: String(row.connection_id),
      model: String(row.model),
      thinking: Boolean(row.thinking),
      toolProfile: String(row.tool_profile) as ToolProfile,
    }))
  }

  resolveNativeConnection(roleId: string | null | undefined, overrideModel?: string | null): NativeConnection | null {
    if (!roleId) return null
    const row = this.db.prepare(`
      SELECT b.model AS bound_model, b.thinking AS bound_thinking, b.tool_profile,
        c.id, c.name, c.protocol, c.base_url, c.credential_env, c.default_model, c.thinking AS conn_thinking
      FROM role_model_bindings b
      JOIN model_connections c ON c.id = b.connection_id
      WHERE b.role_id = ?
    `).get(roleId)
    if (!row) return null
    return {
      id: String(row.id),
      name: String(row.name),
      protocol: String(row.protocol) as ModelProtocol,
      baseUrl: String(row.base_url),
      credentialEnv: String(row.credential_env),
      model: String(overrideModel || row.bound_model || row.default_model),
      thinking: Boolean(row.bound_thinking ?? row.conn_thinking),
      toolProfile: String(row.tool_profile || defaultToolProfileForRole(roleId)) as ToolProfile,
    }
  }

  saveUIPrototype(opts: {
    projectId?: string | null
    employeeId?: string | null
    themeId?: string
    title: string
    summary?: string
    html: string
  }) {
    const key = randomUUID()
    const projectId = opts.projectId ? String(opts.projectId).slice(0, 120) : null
    const employeeId = opts.employeeId && this.db.prepare('SELECT 1 FROM company_employees WHERE id=?').get(opts.employeeId)
      ? String(opts.employeeId) : null
    const themeId = opts.themeId && (opts.themeId === 'arch-panorama' || Object.hasOwn(DESIGN_PRESETS, opts.themeId)) ? opts.themeId : 'dark-stage'
    const title = text(opts.title, '原型标题', 140)
    const summary = String(opts.summary ?? '').trim().slice(0, 600)
    const html = text(opts.html, '原型 HTML', 250000)
    this.db.prepare('INSERT INTO ui_prototypes(id,project_id,employee_id,theme_id,title,summary,html) VALUES (?,?,?,?,?,?,?)')
      .run(key, projectId, employeeId, themeId, title, summary, html)
    return { id: key, projectId, employeeId, themeId, title, summary }
  }

  getUIPrototype(protoId: string) {
    const r = this.db.prepare('SELECT * FROM ui_prototypes WHERE id=?').get(protoId)
    if (!r) return null
    return {
      id: String(r.id),
      project_id: r.project_id ? String(r.project_id) : null,
      employee_id: r.employee_id ? String(r.employee_id) : null,
      theme_id: String(r.theme_id),
      title: String(r.title),
      summary: String(r.summary ?? ''),
      html: String(r.html),
      created_at: String(r.created_at),
    }
  }

  listUIPrototypes(filter?: { projectId?: string; employeeId?: string }) {
    let sql = 'SELECT id, project_id, employee_id, theme_id, title, summary, length(html) AS html_len, created_at FROM ui_prototypes'
    const params: string[] = []
    if (filter?.projectId) { sql += ' WHERE project_id=?'; params.push(filter.projectId) }
    else if (filter?.employeeId) { sql += ' WHERE employee_id=?'; params.push(filter.employeeId) }
    sql += ' ORDER BY created_at DESC LIMIT 60'
    return this.db.prepare(sql).all(...params).map(r => ({
      id: String(r.id),
      project_id: r.project_id ? String(r.project_id) : null,
      employee_id: r.employee_id ? String(r.employee_id) : null,
      theme_id: String(r.theme_id),
      title: String(r.title),
      summary: String(r.summary ?? ''),
      html_len: Number(r.html_len ?? 0),
      created_at: String(r.created_at),
    }))
  }

  listProactiveJobs(employeeId?: string) {
    const sql = employeeId
      ? 'SELECT * FROM proactive_jobs WHERE employee_id=? ORDER BY enabled DESC, created_at DESC LIMIT 60'
      : 'SELECT * FROM proactive_jobs ORDER BY enabled DESC, created_at DESC LIMIT 120'
    const rows = employeeId ? this.db.prepare(sql).all(employeeId) : this.db.prepare(sql).all()
    return rows.map(r => ({
      id: String(r.id),
      employee_id: String(r.employee_id),
      kind: String(r.kind) as 'studio_briefing' | 'blocker_nudge' | 'competitor_watch' | 'custom_watch',
      title: String(r.title),
      prompt: String(r.prompt),
      project_id: r.project_id ? String(r.project_id) : null,
      interval_minutes: Number(r.interval_minutes ?? 1440),
      enabled: Number(r.enabled ?? 1) === 1,
      next_due: Number(r.next_due ?? 0),
      last_run_at: r.last_run_at ? String(r.last_run_at) : null,
      last_status: String(r.last_status ?? 'idle') as 'idle' | 'running' | 'done' | 'failed',
      last_summary: String(r.last_summary ?? ''),
      created_at: String(r.created_at),
    }))
  }

  saveProactiveJob(args: {
    id?: string
    employeeId: string
    kind: 'studio_briefing' | 'blocker_nudge' | 'competitor_watch' | 'custom_watch'
    title: string
    prompt: string
    projectId?: string | null
    intervalMinutes?: number
    enabled?: boolean
    runImmediately?: boolean
  }) {
    if (!this.db.prepare('SELECT 1 FROM company_employees WHERE id=?').get(args.employeeId)) {
      throw new Error('找不到该工作室员工')
    }
    const kind = choice(args.kind, ['studio_briefing', 'blocker_nudge', 'competitor_watch', 'custom_watch'] as const)
    const title = text(args.title, '巡检任务标题', 120)
    const prompt = text(args.prompt, '巡检说明', 2000)
    const intervalMinutes = integer(args.intervalMinutes ?? 1440, 5, 43200)
    const enabled = args.enabled === false ? 0 : 1
    const projectId = args.projectId ? String(args.projectId).slice(0, 120) : null
    const existing = args.id ? this.db.prepare('SELECT id, next_due FROM proactive_jobs WHERE id=?').get(args.id) : null
    const key = existing ? String(existing.id) : (args.id ? id(args.id) : randomUUID())
    const nextDue = args.runImmediately ? 0 : (existing ? Number(existing.next_due) : Date.now() + intervalMinutes * 60_000)
    if (existing) {
      this.db.prepare(`UPDATE proactive_jobs SET employee_id=?, kind=?, title=?, prompt=?, project_id=?, interval_minutes=?, enabled=?, next_due=? WHERE id=?`)
        .run(args.employeeId, kind, title, prompt, projectId, intervalMinutes, enabled, nextDue, key)
    } else {
      this.db.prepare(`INSERT INTO proactive_jobs(id,employee_id,kind,title,prompt,project_id,interval_minutes,enabled,next_due) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(key, args.employeeId, kind, title, prompt, projectId, intervalMinutes, enabled, nextDue)
    }
    return { id: key, employeeId: args.employeeId, kind, title, intervalMinutes, enabled: enabled === 1, nextDue }
  }

  triggerProactiveJobNow(jobId: string) {
    const res = this.db.prepare("UPDATE proactive_jobs SET next_due=0, enabled=1 WHERE id=? AND last_status!='running'").run(jobId)
    if (!res.changes) {
      const exists = this.db.prepare('SELECT last_status FROM proactive_jobs WHERE id=?').get(jobId)
      if (!exists) throw new Error('找不到该主动巡检任务')
      throw new Error('该巡检任务正在执行中，请稍候')
    }
    return { id: jobId, queued: true }
  }

  recoverProactiveJobs() {
    this.db.exec("UPDATE proactive_jobs SET last_status='idle' WHERE last_status='running'")
  }

  buildStudioBriefingSnapshot() {
    const projects = this.listProjects()
    const items = projects.map(p => {
      const pipe = this.db.prepare('SELECT stage, gate_mode, updated_at FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC LIMIT 1').get(p.projectId)
      const pendingProps = this.db.prepare("SELECT id, issue_id, ordinal FROM proposals WHERE project_id=? AND status='pending' ORDER BY rowid DESC LIMIT 3").all(p.projectId)
      const reviews = this.db.prepare('SELECT reviewer_name, reviewer_role, verdict, summary, findings FROM stage_reviews WHERE project_id=? ORDER BY created_at DESC LIMIT 6').all(p.projectId)
      let highFindings = 0
      const reviewBriefs = reviews.map(r => {
        const fList = safeJsonParse<{ severity?: string; title?: string }[]>(r.findings, [], 'company-store:review-findings')
        const highs = fList.filter(f => f?.severity === 'high')
        highFindings += highs.length
        return {
          reviewer: `${String(r.reviewer_name)} (${String(r.reviewer_role)})`,
          verdict: String(r.verdict),
          highCount: highs.length,
          topHighs: highs.slice(0, 3).map(h => String(h.title ?? '')),
          summary: String(r.summary).slice(0, 180),
        }
      })
      const activeRuns = Number(this.db.prepare("SELECT count(*) AS n FROM work_runs WHERE project_id=? AND status IN ('queued','preparing','running')").get(p.projectId)?.n ?? 0)
      const readyRuns = Number(this.db.prepare("SELECT count(*) AS n FROM work_runs WHERE project_id=? AND status IN ('ready','accepted')").get(p.projectId)?.n ?? 0)
      return {
        projectId: p.projectId,
        name: p.name,
        stage: pipe?.stage ? String(pipe.stage) : 'idle',
        gateMode: pipe?.gate_mode ? String(pipe.gate_mode) : 'standard',
        updatedAt: pipe?.updated_at ? String(pipe.updated_at) : null,
        pendingProposalsCount: pendingProps.length,
        latestPendingOrdinal: pendingProps[0] ? Number(pendingProps[0].ordinal) : null,
        highFindings,
        reviews: reviewBriefs.slice(0, 4),
        activeRuns,
        readyRuns,
      }
    })
    return {
      studioName: String(this.db.prepare('SELECT name FROM company').get()?.name ?? 'Bench Studio'),
      checkedAt: new Date().toISOString(),
      totalProjects: items.length,
      needsAttention: items.filter(x => x.pendingProposalsCount > 0 || x.highFindings > 0 || x.stage === 'awaiting_design_gate'),
      projects: items,
    }
  }

  claimDueProactiveJob() {
    const peekNow = Date.now()
    const peek = this.db.prepare(`
      SELECT j.id, e.role_id
      FROM proactive_jobs j
      JOIN company_employees e ON e.id = j.employee_id
      WHERE j.enabled = 1 AND j.last_status != 'running' AND j.next_due <= ?
      ORDER BY j.next_due ASC, j.rowid ASC LIMIT 1
    `).get(peekNow)
    if (!peek || !this.resolveNativeConnection(String(peek.role_id))) return null
    return this.transaction(() => {
      const now = Date.now()
      const row = this.db.prepare(`
        SELECT j.*, e.name AS emp_name, e.role_id, r.title AS role_title, r.instructions AS role_instructions
        FROM proactive_jobs j
        JOIN company_employees e ON e.id = j.employee_id
        JOIN company_roles r ON r.id = e.role_id AND r.version = (SELECT max(version) FROM company_roles WHERE id = e.role_id)
        WHERE j.enabled = 1 AND j.last_status != 'running' AND j.next_due <= ?
        ORDER BY j.next_due ASC, j.rowid ASC LIMIT 1
      `).get(now)
      if (!row) return null
      const roleId = String(row.role_id)
      const conn = this.resolveNativeConnection(roleId)
      if (!conn) return null
      this.db.prepare("UPDATE proactive_jobs SET last_status='running' WHERE id=?").run(row.id)
      const employeeId = String(row.employee_id)
      const personaBlock = this.renderEmployeePersonaPrompt(employeeId)
      const snapshot = this.buildStudioBriefingSnapshot()
      return {
        id: String(row.id),
        employeeId,
        employeeName: String(row.emp_name),
        roleId,
        roleTitle: String(row.role_title),
        roleInstructions: String(row.role_instructions),
        personaBlock,
        kind: String(row.kind) as 'studio_briefing' | 'blocker_nudge' | 'competitor_watch' | 'custom_watch',
        title: String(row.title),
        prompt: String(row.prompt),
        projectId: row.project_id ? String(row.project_id) : null,
        intervalMinutes: Number(row.interval_minutes ?? 1440),
        connection: { ...conn, toolProfile: 'readonly' as const },
        snapshot,
      }
    })
  }

  finishProactiveJob(jobId: string, res: {
    ok: boolean
    summary: string
    messageBody?: string
    actions?: ChatAction[]
    postToLobby?: boolean
    employeeId: string
    employeeName: string
    model: string
    title: string
    kind: string
    intervalMinutes: number
  }) {
    return this.transaction(() => {
      const nextDue = Date.now() + Math.max(5, res.intervalMinutes) * 60_000
      this.db.prepare(`UPDATE proactive_jobs SET last_status=?, last_run_at=CURRENT_TIMESTAMP, last_summary=?, next_due=? WHERE id=?`)
        .run(res.ok ? 'done' : 'failed', res.summary.slice(0, 600), nextDue, jobId)
      if (res.ok && res.messageBody?.trim()) {
        const msgId = randomUUID()
        const targetEmployee = res.postToLobby ? null : res.employeeId
        const room = targetEmployee ? 'dm/' + targetEmployee : 'lobby'
        const marker = `__PROACTIVE__:${res.kind}:${res.title}`
        this.db.prepare('INSERT INTO office_messages(id,employee_id,body) VALUES (?,?,?)').run(msgId, targetEmployee, marker)
        this.db.prepare(`INSERT INTO chat_replies(message_id,project_id,room,employee_id,member_id,name,model,state,snapshot,question,answer,actions)
          VALUES (?,NULL,?,?,NULL,?,?,'done','{}',?,?,?)`)
          .run(msgId, room, res.employeeId, res.employeeName, res.model, marker, res.messageBody.trim().slice(0, 16000), JSON.stringify(res.actions ?? []))
        return { messageId: msgId, room }
      }
      return null
    })
  }

  listOwnerPreferences() {
    return this.db.prepare('SELECT * FROM owner_preferences ORDER BY pinned DESC, created_at DESC LIMIT 60').all().map(r => ({
      id: String(r.id),
      category: String(r.category) as 'aesthetic' | 'engineering' | 'product' | 'communication',
      title: String(r.title),
      body: String(r.body),
      source: String(r.source ?? 'manual'),
      pinned: Number(r.pinned ?? 1) === 1,
      created_at: String(r.created_at),
    }))
  }

  saveOwnerPreference(pref: {
    id?: string
    category: 'aesthetic' | 'engineering' | 'product' | 'communication'
    title: string
    body: string
    source?: string
    pinned?: boolean
  }) {
    const category = choice(pref.category, ['aesthetic', 'engineering', 'product', 'communication'] as const)
    const title = text(pref.title, '全局偏好标题', 120)
    const body = text(pref.body, '全局偏好细则', 2000)
    const source = String(pref.source ?? 'manual').slice(0, 120)
    const pinned = pref.pinned === false ? 0 : 1
    const existing = pref.id
      ? this.db.prepare('SELECT id FROM owner_preferences WHERE id=?').get(pref.id)
      : this.db.prepare('SELECT id FROM owner_preferences WHERE title=?').get(title)
    const key = existing ? String(existing.id) : (pref.id ? id(pref.id) : randomUUID())
    if (existing) {
      this.db.prepare('UPDATE owner_preferences SET category=?, title=?, body=?, source=?, pinned=? WHERE id=?')
        .run(category, title, body, source, pinned, key)
    } else {
      this.db.prepare('INSERT INTO owner_preferences(id,category,title,body,source,pinned) VALUES (?,?,?,?,?,?)')
        .run(key, category, title, body, source, pinned)
    }
    return { id: key, category, title, body, source, pinned: pinned === 1 }
  }

  renderOwnerProfilePrompt(): string {
    const prefs = this.listOwnerPreferences().slice(0, 16)
    if (!prefs.length) return ''
    const catLabels: Record<string, string> = { aesthetic: '视觉审美', engineering: '工程规范', product: '产品设计', communication: '沟通协作' }
    const lines = ['【老板全局偏好（Owner Profile · 全员共享，所有岗位必须统一遵守）】']
    for (const p of prefs) {
      lines.push(`  * [${catLabels[p.category] ?? p.category}${p.pinned ? '·核心' : ''}] ${p.title}：${p.body}`)
    }
    return lines.join('\n')
  }

  listEmployeeMemories(employeeId?: string) {
    const sql = employeeId
      ? 'SELECT * FROM employee_memories WHERE employee_id=? ORDER BY (status=\'suggested\') DESC, pinned DESC, created_at DESC LIMIT 80'
      : 'SELECT * FROM employee_memories ORDER BY (status=\'suggested\') DESC, pinned DESC, created_at DESC LIMIT 300'
    const rows = employeeId ? this.db.prepare(sql).all(employeeId) : this.db.prepare(sql).all()
    return rows.map(r => ({
      id: String(r.id),
      employee_id: String(r.employee_id),
      kind: String(r.kind) as 'preference' | 'lesson' | 'skill' | 'style',
      title: String(r.title),
      body: String(r.body),
      source_project_id: r.source_project_id ? String(r.source_project_id) : null,
      pinned: Number(r.pinned ?? 0) === 1,
      status: String(r.status ?? 'active') as 'active' | 'suggested',
      created_at: String(r.created_at),
    }))
  }

  saveEmployeeMemory(employeeId: string, mem: {
    id?: string
    kind: 'preference' | 'lesson' | 'skill' | 'style'
    title: string
    body: string
    sourceProjectId?: string | null
    pinned?: boolean
    status?: 'active' | 'suggested'
  }) {
    if (!this.db.prepare('SELECT 1 FROM company_employees WHERE id=?').get(employeeId)) {
      throw new Error('找不到该工作室员工')
    }
    const kind = choice(mem.kind, ['preference', 'lesson', 'skill', 'style'] as const)
    const title = text(mem.title, '记忆标题', 120)
    const body = text(mem.body, '记忆内容', 2000)
    const pinned = mem.pinned ? 1 : 0
    const status = mem.status === 'suggested' ? 'suggested' : 'active'
    const sourceProjectId = mem.sourceProjectId ? String(mem.sourceProjectId).slice(0, 120) : null
    const existing = mem.id
      ? this.db.prepare('SELECT id, status FROM employee_memories WHERE id=? AND employee_id=?').get(mem.id, employeeId)
      : this.db.prepare('SELECT id, status FROM employee_memories WHERE employee_id=? AND title=?').get(employeeId, title)
    const key = existing ? String(existing.id) : (mem.id ? id(mem.id) : randomUUID())
    if (existing) {
      // Never downgrade an already-active memory back to suggested
      const nextStatus = String(existing.status ?? 'active') === 'active' ? 'active' : status
      this.db.prepare('UPDATE employee_memories SET kind=?, title=?, body=?, source_project_id=COALESCE(?, source_project_id), pinned=?, status=? WHERE id=?')
        .run(kind, title, body, sourceProjectId, pinned, nextStatus, key)
    } else {
      this.db.prepare('INSERT INTO employee_memories(id,employee_id,kind,title,body,source_project_id,pinned,status) VALUES (?,?,?,?,?,?,?,?)')
        .run(key, employeeId, kind, title, body, sourceProjectId, pinned, status)
    }
    return { id: key, employeeId, kind, title, body, pinned: pinned === 1, status }
  }

  confirmEmployeeMemory(memoryId: string) {
    const res = this.db.prepare("UPDATE employee_memories SET status='active', pinned=1 WHERE id=?").run(memoryId)
    if (!res.changes) throw new Error('找不到该条待确认记忆')
    return { id: memoryId, status: 'active' }
  }

  promoteEmployeeMemoryToOwner(memoryId: string, category?: 'aesthetic' | 'engineering' | 'product' | 'communication') {
    const row = this.db.prepare(`SELECT m.*, e.name AS emp_name, e.role_id FROM employee_memories m
      JOIN company_employees e ON e.id = m.employee_id WHERE m.id=?`).get(memoryId)
    if (!row) throw new Error('找不到该条员工记忆')
    const inferredCat: 'aesthetic' | 'engineering' | 'product' | 'communication' =
      category ?? (String(row.role_id) === 'design' || String(row.kind) === 'style' ? 'aesthetic'
        : String(row.role_id) === 'engineering' || String(row.role_id) === 'qa' ? 'engineering'
          : String(row.role_id) === 'product' ? 'product' : 'communication')
    const saved = this.saveOwnerPreference({
      category: inferredCat,
      title: String(row.title),
      body: String(row.body),
      source: `升格自 ${String(row.emp_name)}`,
      pinned: true,
    })
    this.db.prepare("UPDATE employee_memories SET status='active', pinned=1 WHERE id=?").run(memoryId)
    return saved
  }

  employeeIdForMember(projectId: string, memberId: string): string | null {
    const row = this.db.prepare('SELECT employee_id FROM company_assignments WHERE project_id=? AND member_id=?').get(projectId, memberId)
    return row?.employee_id ? String(row.employee_id) : null
  }

  getEmployeePolicy(employeeId: string | null | undefined): {
    autonomyLevel: 'intern' | 'partner' | 'principal'
    webAccess: boolean
    allowedMcpIds: string[]
  } {
    if (!employeeId) return { autonomyLevel: 'partner', webAccess: true, allowedMcpIds: ['*'] }
    const row = this.db.prepare('SELECT autonomy_level, allowed_mcp_ids, web_access FROM company_employees WHERE id=?').get(employeeId)
    if (!row) return { autonomyLevel: 'partner', webAccess: true, allowedMcpIds: ['*'] }
    const rawLevel = String(row.autonomy_level ?? 'partner')
    const autonomyLevel = (rawLevel === 'intern' || rawLevel === 'principal' ? rawLevel : 'partner') as 'intern' | 'partner' | 'principal'
    const webAccess = Number(row.web_access ?? 1) === 1
    const parsedMcp = safeJsonParse<unknown>(row.allowed_mcp_ids, ['*'], 'company-store:allowed-mcp-ids')
    const allowedMcpIds: string[] = Array.isArray(parsedMcp) ? parsedMcp.map(x => String(x)).filter(Boolean) : ['*']
    return { autonomyLevel, webAccess, allowedMcpIds }
  }

  resolveMCPServersForEmployee(employeeId: string | null | undefined): MCPServerConfig[] {
    const enabled = this.listMCPServers().filter(s => s.enabled)
    if (!enabled.length) return []
    const policy = this.getEmployeePolicy(employeeId)
    if (policy.allowedMcpIds.includes('*')) return enabled
    if (!policy.allowedMcpIds.length) return []
    const allowedSet = new Set(policy.allowedMcpIds)
    return enabled.filter(s => allowedSet.has(s.id) || allowedSet.has(s.name))
  }

  listEmployeeKnowledge(employeeId?: string) {
    const sql = employeeId
      ? 'SELECT * FROM employee_knowledge WHERE employee_id=? ORDER BY enabled DESC, created_at DESC LIMIT 60'
      : 'SELECT * FROM employee_knowledge ORDER BY enabled DESC, created_at DESC LIMIT 200'
    const rows = employeeId ? this.db.prepare(sql).all(employeeId) : this.db.prepare(sql).all()
    return rows.map(r => ({
      id: String(r.id),
      employee_id: String(r.employee_id),
      kind: String(r.kind) as 'playbook' | 'reference' | 'checklist' | 'glossary',
      title: String(r.title),
      content: String(r.content),
      enabled: Number(r.enabled ?? 1) === 1,
      created_at: String(r.created_at),
    }))
  }

  saveEmployeeKnowledge(employeeId: string, doc: {
    id?: string
    kind: 'playbook' | 'reference' | 'checklist' | 'glossary'
    title: string
    content: string
    enabled?: boolean
  }) {
    if (!this.db.prepare('SELECT 1 FROM company_employees WHERE id=?').get(employeeId)) {
      throw new Error('找不到该工作室员工')
    }
    const kind = choice(doc.kind, ['playbook', 'reference', 'checklist', 'glossary'] as const)
    const title = text(doc.title, '专属知识标题', 120)
    const content = text(doc.content, '专属知识正文', 12000)
    const enabled = doc.enabled === false ? 0 : 1
    const existing = doc.id
      ? this.db.prepare('SELECT id FROM employee_knowledge WHERE id=? AND employee_id=?').get(doc.id, employeeId)
      : this.db.prepare('SELECT id FROM employee_knowledge WHERE employee_id=? AND title=?').get(employeeId, title)
    const key = existing ? String(existing.id) : (doc.id ? id(doc.id) : randomUUID())
    if (existing) {
      this.db.prepare('UPDATE employee_knowledge SET kind=?, title=?, content=?, enabled=? WHERE id=?')
        .run(kind, title, content, enabled, key)
    } else {
      this.db.prepare('INSERT INTO employee_knowledge(id,employee_id,kind,title,content,enabled) VALUES (?,?,?,?,?,?)')
        .run(key, employeeId, kind, title, content, enabled)
    }
    return { id: key, employeeId, kind, title, content, enabled: enabled === 1 }
  }

  renderEmployeePersonaPrompt(employeeId: string | null | undefined): string {
    const ownerBlock = this.renderOwnerProfilePrompt()
    if (!employeeId) return ownerBlock
    const emp = this.db.prepare('SELECT name, role_id, persona, specialty, autonomy_level, web_access FROM company_employees WHERE id=?').get(employeeId)
    if (!emp) return ownerBlock
    const memories = this.listEmployeeMemories(employeeId).filter(m => m.status === 'active').slice(0, 12)
    const knowledge = this.listEmployeeKnowledge(employeeId).filter(k => k.enabled).slice(0, 6)
    const ownerPrefsCount = this.listOwnerPreferences().length
    const persona = String(emp.persona ?? '').trim()
    const specialty = String(emp.specialty ?? '').trim()
    const level = String(emp.autonomy_level ?? 'partner')
    const webAccess = Number(emp.web_access ?? 1) === 1
    const sections: string[] = []
    if (ownerBlock) sections.push(ownerBlock)
    const autonomyDesc: Record<string, string> = {
      intern: 'L1 实习生（仅建议）：凡涉及改方案、发原型或改仓库等写操作，先给出清晰建议与行动草案，等待负责人明确拍板后再执行，不得擅自越权动作。',
      partner: 'L2 正式搭档（平衡自主）：负责人明确交代的原型生成、方案修订与团队对齐可直接动手落地；高风险项目发布停点仍交由负责人确认。',
      principal: 'L3 核心骨干（高度自主）：拥有高信任自主权，可直接推进方案吸收修订、团队评审闭环对齐与原型交付，并在汇报中给出果断的默认推荐决策。',
    }
    const kindLabels: Record<string, string> = { preference: '老板偏好', lesson: '踩坑教训', skill: '拿手手艺', style: '风格规范' }
    const knowLabels: Record<string, string> = { playbook: '岗位手册', reference: '参考规范', checklist: '自检清单', glossary: '术语表' }
    const lines = [`【${String(emp.name)} 的个人档案、权限边界与跨项目经验记忆（跨项目持续生效，必须遵守）】`]
    lines.push(`- 信任与自主等级：${autonomyDesc[level] ?? autonomyDesc.partner}`)
    lines.push(`- 联网工具权限：${webAccess ? '已开启（可按需调用 web_search / web_fetch 核实外部资料）' : '已关闭（严格离线模式，仅基于本地仓库与已收录资料作答，严禁编造外部网页链接）'}`)
    if (specialty) lines.push(`- 个人专长与标签：${specialty}`)
    if (persona) lines.push(`- 沟通风格与工作流派：${persona}`)
    if (memories.length) {
      lines.push('- 已沉淀的跨项目个人记忆：')
      for (const m of memories) {
        lines.push(`  * [${kindLabels[m.kind] ?? m.kind}${m.pinned ? '·置顶' : ''}] ${m.title}：${m.body}`)
      }
    }
    if (knowledge.length) {
      lines.push(`- ${String(emp.name)} 专属私有知识库 / SOP 手册（仅本岗位持有）：`)
      for (const k of knowledge) {
        lines.push(`  * [${knowLabels[k.kind] ?? k.kind}] ${k.title}：\n    ${k.content.slice(0, 1200)}`)
      }
    }
    sections.push(lines.join('\n'))
    void ownerPrefsCount
    return sections.join('\n\n')
  }

  getEmployeeContextStats(employeeId: string | null | undefined) {
    const ownerPrefs = this.listOwnerPreferences().length
    if (!employeeId) return { memories: 0, knowledge: 0, ownerPrefs }
    const memories = this.listEmployeeMemories(employeeId).filter(m => m.status === 'active').length
    const knowledge = this.listEmployeeKnowledge(employeeId).filter(k => k.enabled).length
    return { memories, knowledge, ownerPrefs }
  }

  computeEmployeeStats(): Record<string, {
    projectsCount: number
    analysesCount: number
    reviewsCount: number
    highFindingsCount: number
    runsAccepted: number
    runsTotal: number
    memoriesCount: number
  }> {
    const emps = this.db.prepare('SELECT id, name, role_id FROM company_employees').all()
    const stats: Record<string, {
      projectsCount: number
      analysesCount: number
      reviewsCount: number
      highFindingsCount: number
      runsAccepted: number
      runsTotal: number
      memoriesCount: number
    }> = {}
    for (const emp of emps) {
      const empId = String(emp.id)
      const empName = String(emp.name)
      const assigns = this.db.prepare('SELECT project_id, member_id FROM company_assignments WHERE employee_id=?').all(empId)
      const projectsCount = new Set(assigns.map(a => String(a.project_id))).size
      let analysesCount = 0
      let runsAccepted = 0
      let runsTotal = 0
      for (const a of assigns) {
        const pid = String(a.project_id)
        const mid = String(a.member_id)
        analysesCount += Number(this.db.prepare("SELECT count(*) AS n FROM analysis_runs WHERE project_id=? AND member_id=? AND state='done'").get(pid, mid)?.n ?? 0)
        runsTotal += Number(this.db.prepare('SELECT count(*) AS n FROM work_runs WHERE project_id=? AND member_id=?').get(pid, mid)?.n ?? 0)
        runsAccepted += Number(this.db.prepare("SELECT count(*) AS n FROM work_runs WHERE project_id=? AND member_id=? AND status IN ('ready','accepted')").get(pid, mid)?.n ?? 0)
      }
      const reviews = this.db.prepare('SELECT findings FROM stage_reviews WHERE reviewer_name=?').all(empName)
      let highFindingsCount = 0
      for (const rv of reviews) {
        try {
          const list = JSON.parse(String(rv.findings || '[]'))
          if (Array.isArray(list)) highFindingsCount += list.filter(f => f?.severity === 'high').length
        } catch (err) { warnNonFatal('company-store:parse-proactive-actions', err) }
      }
      const memoriesCount = Number(this.db.prepare('SELECT count(*) AS n FROM employee_memories WHERE employee_id=?').get(empId)?.n ?? 0)
      stats[empId] = {
        projectsCount,
        analysesCount,
        reviewsCount: reviews.length,
        highFindingsCount,
        runsAccepted,
        runsTotal,
        memoriesCount,
      }
    }
    return stats
  }

  protected dmStudioContext(question: string) {
    const projects = this.listProjects()
    const summaries = projects.slice(0, 12).map(p => {
      const pipe = this.db.prepare('SELECT stage, gate_mode FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC LIMIT 1').get(p.projectId)
      const prop = this.db.prepare('SELECT id, ordinal, status FROM proposals WHERE project_id=? ORDER BY rowid DESC LIMIT 1').get(p.projectId)
      const revCount = Number(this.db.prepare('SELECT count(*) AS n FROM stage_reviews WHERE project_id=?').get(p.projectId)?.n ?? 0)
      return {
        projectId: p.projectId,
        name: p.name,
        stage: pipe?.stage ? String(pipe.stage) : 'idle',
        latestProposal: prop ? { id: String(prop.id), ordinal: Number(prop.ordinal), status: String(prop.status) } : null,
        reviewsCount: revCount,
      }
    })
    const qLower = question.toLowerCase()
    const matched = projects.find(p => qLower.includes(p.projectId.toLowerCase()) || qLower.includes(p.name.toLowerCase()))
      ?? (/(大麦|选座|票务|最近|当前|刚才|方案|prd|评审|配色|色板|原型)/i.test(question) ? projects.at(-1) : null)
    let focusedProject: Record<string, unknown> | null = null
    if (matched) {
      const prdRow = this.db.prepare("SELECT title, content FROM project_artifacts WHERE project_id=? AND stage_id='01-prd' ORDER BY updated_at DESC LIMIT 1").get(matched.projectId)
      const revs = this.db.prepare('SELECT reviewer_name, reviewer_role, verdict, summary, findings FROM stage_reviews WHERE project_id=? ORDER BY created_at DESC LIMIT 4').all(matched.projectId)
      focusedProject = {
        projectId: matched.projectId,
        name: matched.name,
        prdExcerpt: prdRow ? String(prdRow.content).slice(0, 7000) : null,
        recentReviews: revs.map(r => ({
          reviewer: `${String(r.reviewer_name)} (${String(r.reviewer_role)})`,
          verdict: String(r.verdict),
          summary: String(r.summary),
          findingsCount: (() => { try { return JSON.parse(String(r.findings || '[]')).length } catch { return 0 } })(),
        })),
      }
    }
    return { studioProjects: summaries, focusedProject }
  }

  protected projectChatContext(projectId: string) {
    const project = this.getProject(projectId)
    const issues = this.db.prepare('SELECT id, title, kind, priority, current_revision FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 8').all(projectId)
    const pendingProposals = this.db.prepare("SELECT id, issue_id, ordinal FROM proposals WHERE project_id=? AND status='pending' ORDER BY rowid DESC LIMIT 5").all(projectId)
    const tasks = this.db.prepare(`SELECT t.id, t.repo_id, t.title, (SELECT status FROM work_runs w WHERE w.task_id=t.id ORDER BY w.rowid DESC LIMIT 1) AS status
      FROM tasks t JOIN issues i ON i.id=t.issue_id WHERE i.project_id=? AND t.title IS NOT NULL ORDER BY t.rowid LIMIT 20`).all(projectId)
    const integrations = this.db.prepare('SELECT id, state FROM integration_checks WHERE project_id=? ORDER BY rowid DESC LIMIT 3').all(projectId)
    const pipelines = this.db.prepare('SELECT issue_id, mode, stage, preview_command FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC LIMIT 3').all(projectId)
    const acceptedRuns = this.db.prepare("SELECT count(*) AS n FROM work_runs WHERE project_id=? AND status IN ('ready','accepted')").get(projectId)
    const prdRow = this.db.prepare("SELECT content FROM project_artifacts WHERE project_id=? AND stage_id='01-prd' ORDER BY updated_at DESC LIMIT 1").get(projectId)
    const stageReviews = this.db.prepare('SELECT reviewer_name, reviewer_role, verdict, summary, findings FROM stage_reviews WHERE project_id=? ORDER BY created_at DESC LIMIT 4').all(projectId)
    return {
      projectName: project?.name ?? projectId,
      rootDirectory: project?.rootDirectory ?? null,
      issues,
      pendingProposals,
      tasks,
      integrations,
      pipelines,
      hasPreviewableBuild: Number(acceptedRuns?.n ?? 0) > 0,
      hasPrd: Boolean(prdRow),
      prdExcerpt: prdRow ? String(prdRow.content).slice(0, 6000) : null,
      stageReviews: stageReviews.map(r => ({
        reviewer: `${String(r.reviewer_name)} (${String(r.reviewer_role)})`,
        verdict: String(r.verdict),
        summary: String(r.summary),
        findings: (() => { try { return JSON.parse(String(r.findings || '[]')).slice(0, 5) } catch { return [] } })(),
      })),
    }
  }

  protected queueReply(messageId: string, question: string, projectId: string|null, recipient: string|null) {
    const room = projectId ? 'project/'+projectId : recipient ? 'dm/'+recipient : 'lobby'

    // Gather all candidates in this room for 4-layer smart routing & multi-question fan-out
    const rawAgents = projectId ? this.db.prepare(`SELECT m.id member_id,a.employee_id,m.name,r.title,r.model,
      r.instructions,e.kind,e.version,e.executable,e.credential_env,cb.role_id,
      rb.connection_id AS native_conn_id
      FROM members m JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      LEFT JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      WHERE m.project_id=?
      ORDER BY (rb.connection_id IS NOT NULL OR e.version<>'') DESC, CASE cb.role_id WHEN 'pm' THEN 0 WHEN 'product' THEN 1 ELSE 2 END, m.rowid`)
      .all(projectId) : this.db.prepare(`SELECT e.id employee_id,e.name,r.id role_id,r.title,r.model,r.instructions,
      c.adapter kind,c.version,c.executable,c.credential_env,
      rb.connection_id AS native_conn_id
      FROM company_employees e JOIN company_roles r
      ON e.role_id=r.id AND r.version=(SELECT max(version) FROM company_roles WHERE id=r.id)
      LEFT JOIN company_connections c ON c.role_id=r.id AND c.adapter=r.adapter
      LEFT JOIN role_model_bindings rb ON rb.role_id=r.id
      ORDER BY (rb.connection_id IS NOT NULL OR c.executable IS NOT NULL) DESC,
      CASE r.id WHEN 'pm' THEN 0 WHEN 'product' THEN 1 ELSE 2 END, e.rowid`).all()

    const candidates: RoleCandidate[] = rawAgents.map(a => ({
      id: projectId ? String(a.member_id) : String(a.employee_id),
      employeeId: a.employee_id ? String(a.employee_id) : null,
      name: String(a.name ?? ''),
      roleId: String(a.role_id ?? 'pm'),
      ready: Boolean(a.native_conn_id || (a.version && a.executable)),
    }))

    // Determine last speaker in this room for Thread Affinity
    let lastSpeakerId: string | null = null
    if (!recipient) {
      if (projectId) {
        const lastMsg = this.db.prepare('SELECT m.member_id, q.member_id AS q_member_id FROM messages m LEFT JOIN chat_replies q ON q.message_id=m.id WHERE m.project_id=? AND m.id<>? ORDER BY m.rowid DESC LIMIT 1')
          .get(projectId, messageId)
        lastSpeakerId = lastMsg?.member_id ? String(lastMsg.member_id) : (lastMsg?.q_member_id ? String(lastMsg.q_member_id) : null)
      } else {
        const lastLobby = this.db.prepare("SELECT employee_id FROM chat_replies WHERE room='lobby' AND message_id<>? ORDER BY rowid DESC LIMIT 1").get(messageId)
        lastSpeakerId = lastLobby?.employee_id ? String(lastLobby.employee_id) : null
      }
    }

    // Determine active stage owner role in project
    let activeStageOwnerRole: string | null = null
    if (projectId) {
      const hasFailedOrActiveBuild = this.db.prepare("SELECT 1 FROM work_runs WHERE project_id=? AND status IN ('running','preparing','failed') LIMIT 1").get(projectId)
      const hasArchCl = this.db.prepare('SELECT 1 FROM arch_clarifications WHERE project_id=? LIMIT 1').get(projectId)
      const hasPendingProp = this.db.prepare("SELECT 1 FROM proposals WHERE project_id=? AND status='pending' LIMIT 1").get(projectId)
      if (hasFailedOrActiveBuild || hasArchCl) activeStageOwnerRole = 'engineering'
      else if (hasPendingProp) activeStageOwnerRole = 'product'
    }

    const route = planGroupMessageRouting(question, candidates, {
      recipientId: recipient,
      lastSpeakerId,
      activeStageOwnerRole,
    })

    const agent = route.primary
      ? rawAgents.find(a => (projectId ? String(a.member_id) : String(a.employee_id)) === route.primary!.id)
      : rawAgents[0]

    const nativeConnection = agent ? this.resolveNativeConnection(agent.role_id ? String(agent.role_id) : null) : null
    const cliReady = Boolean(agent?.version && agent?.executable)
    const ready = Boolean(nativeConnection || cliReady)
    const answer = ready ? '' : agent ? '请在全局配置添加模型连接（或在团队设置连接执行器），再重新发送。' : '请先聘用成员并配置模型连接。项目群还需派驻成员。'

    // Mid-Flight Interruption (Abort & Steer): if user sends a correction/steer while the SAME responder is queued/running in this room, preempt & merge!
    let effectiveQuestion = question
    let isSteerPreempt = false
    if (ready && agent && isSteerOrCorrectionMessage(question)) {
      const activePrev = this.db.prepare(`SELECT message_id, state, question FROM chat_replies
        WHERE room=? AND state IN ('queued','running')
          AND ((? IS NOT NULL AND employee_id=?) OR (? IS NULL AND member_id=?))
        ORDER BY rowid DESC LIMIT 1`).get(
        room,
        agent.employee_id ?? null,
        agent.employee_id ?? null,
        agent.employee_id ?? null,
        agent.member_id ?? null,
      )
      if (activePrev?.message_id) {
        const prevId = String(activePrev.message_id)
        isSteerPreempt = true
        this.db.prepare("UPDATE chat_replies SET state='done', answer='⏹ [已收到您的插话纠偏，旧回复已中止并合并至下方最新回复]', updated_at=CURRENT_TIMESTAMP WHERE message_id=?")
          .run(prevId)
        this.updatePoolTaskByRef(prevId, 'superseded', '已被新插话纠偏指令抢占合并')
        if (activePrev.state === 'running') this.#preemptedReplies.add(prevId)
        effectiveQuestion = `【前一条刚被插话打断的原问题】\n${String(activePrev.question).slice(0, 2000)}\n\n【负责人最新插话纠正/补充（请以此最新要求为准合并作答！）】\n${question}`
      }
    }

    const subTaskHint = route.subTasks.length
      ? `\n\n[任务池协同提示：系统已将跨专业子问题自动派入 ${route.subTasks.map(s => '@' + s.target.name).join('、')} 的任务池接力回答，请专注深答你本专业部分，勿越界代答他人模块。]`
      : (route.clauseCount >= 2 ? `\n\n[多问防漏提示：本条消息包含 ${route.clauseCount} 个子问题，请按 Q1 / Q2 编号逐条清晰回应，严禁漏答。]` : '')

    const primaryEmpPolicy = this.getEmployeePolicy(agent?.employee_id ? String(agent.employee_id) : null)
    const primaryRoleId = agent?.role_id ? String(agent.role_id) : ''
    const primaryToolProfile = nativeConnection?.toolProfile || (primaryRoleId ? defaultToolProfileForRole(primaryRoleId) : 'readonly')
    const snapshot = agent ? {
      ...agent,
      nativeConnection,
      tool_profile: primaryToolProfile,
      autonomy_level: primaryEmpPolicy.autonomyLevel,
      web_access: primaryEmpPolicy.webAccess ? 1 : 0,
      routeReason: isSteerPreempt ? `🔥 P0 插话抢占合并 · ${route.routeReason}` : route.routeReason,
      subTaskHint,
    } : {}
    const displayModel = nativeConnection?.model || String(agent?.model ?? '')
    this.db.prepare(`INSERT INTO chat_replies(message_id,project_id,room,employee_id,member_id,name,model,state,snapshot,question,answer,actions)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'[]')`).run(
      messageId,
      projectId,
      room,
      agent?.employee_id ?? null,
      agent?.member_id ?? null,
      agent?.name ?? '工作室',
      displayModel,
      ready ? 'queued' : 'failed',
      JSON.stringify(snapshot),
      effectiveQuestion,
      answer,
    )

    if (agent) {
      this.insertPoolTask({
        projectId,
        room,
        employeeId: agent.employee_id ? String(agent.employee_id) : null,
        memberId: agent.member_id ? String(agent.member_id) : null,
        roleId: String(agent.role_id || 'pm'),
        assigneeName: String(agent.name || '工作室'),
        priority: isSteerPreempt ? 0 : 1,
        lane: 'fast_chat',
        kind: isSteerPreempt ? 'chat_steer' : 'chat_primary',
        title: question.replace(/\s+/g, ' ').trim().slice(0, 120),
        sourceMessageId: messageId,
        refId: messageId,
        state: ready ? 'queued' : 'failed',
        routeReason: isSteerPreempt ? `🔥 P0 插话抢占合并 · ${route.routeReason}` : route.routeReason,
      })
    }

    // Fan-out multi-domain or multi-@ sub-questions into secondary roles' task pool!
    if (ready && route.subTasks.length > 0) {
      for (const sub of route.subTasks) {
        if (projectId) {
          const handoffId = randomUUID()
          const hoPrompt = `负责人在群里提出了复合问题（原话：「${question.slice(0, 800)}」）。\n其中 @${agent?.name || '同事'} 正在主答前半部分；系统任务池已将属于你专业范畴的子问题派发给你：\n【请专注解答的子问题】${sub.subQuestion.slice(0, 800)}`
          this.db.prepare(`INSERT INTO team_handoffs(id,project_id,kind,from_member_id,to_member_id,parent_message_id,depth,auto_revise,prompt,status)
            VALUES (?,?,?,?,?,?,1,0,?,'queued')`)
            .run(handoffId, projectId, 'chat_handoff', agent?.member_id ?? null, sub.target.id, messageId, hoPrompt)
          this.insertPoolTask({
            projectId,
            room,
            employeeId: sub.target.employeeId,
            memberId: sub.target.id,
            roleId: sub.target.roleId,
            assigneeName: sub.target.name,
            priority: 1,
            lane: 'fast_chat',
            kind: 'chat_subquestion',
            title: `[拆单子问] ${sub.subQuestion.replace(/\s+/g, ' ').trim().slice(0, 100)}`,
            sourceMessageId: messageId,
            refId: handoffId,
            state: 'queued',
            routeReason: sub.routeReason,
          })
        } else {
          // Lobby fan-out: create a dedicated lobby sub-reply for the secondary studio employee
          const subAgent = rawAgents.find(a => String(a.employee_id) === sub.target.id)
          const subConn = subAgent ? this.resolveNativeConnection(String(subAgent.role_id)) : null
          const subReady = Boolean(subConn || (subAgent?.version && subAgent?.executable))
          if (subAgent && subReady) {
            const subMsgId = randomUUID()
            const marker = `__SUBTASK__:${sub.target.name}:${sub.subQuestion.slice(0, 80)}`
            this.db.prepare('INSERT INTO office_messages(id,employee_id,body) VALUES (?,NULL,?)').run(subMsgId, marker)
            const subQ = `负责人在总群提出了复合问题：「${question.slice(0, 800)}」。请作为 ${sub.target.name} 专注解答属于你专业职责的子问题：${sub.subQuestion}`
            this.db.prepare(`INSERT INTO chat_replies(message_id,project_id,room,employee_id,member_id,name,model,state,snapshot,question,answer,actions)
              VALUES (?,NULL,'lobby',?,NULL,?,?, 'queued', ?, ?,'','[]')`)
              .run(subMsgId, subAgent.employee_id, subAgent.name, subConn?.model || String(subAgent.model ?? ''), JSON.stringify({ ...subAgent, nativeConnection: subConn, routeReason: sub.routeReason }), subQ)
            this.insertPoolTask({
              projectId: null,
              room: 'lobby',
              employeeId: String(subAgent.employee_id),
              memberId: null,
              roleId: String(subAgent.role_id || 'pm'),
              assigneeName: String(subAgent.name),
              priority: 1,
              lane: 'fast_chat',
              kind: 'chat_subquestion',
              title: `[拆单子问] ${sub.subQuestion.replace(/\s+/g, ' ').trim().slice(0, 100)}`,
              sourceMessageId: messageId,
              refId: subMsgId,
              state: 'queued',
              routeReason: sub.routeReason,
            })
          }
        }
      }
    }
  }

  /**
   * Unified active execution usage ledger across work_runs, analysis_runs, and chat_replies.
   */
  getActiveConcurrencyUsage(projectId: string, memberId?: string | null, employeeId?: string | null) {
    if (employeeId) {
      const workRuns = Number(this.db.prepare(`SELECT count(*) AS n FROM work_runs w2
        JOIN company_assignments a2 ON a2.project_id=w2.project_id AND a2.member_id=w2.member_id
        WHERE a2.employee_id=? AND w2.status IN ('preparing','running','stopping','unknown')`).get(employeeId)?.n ?? 0)
      const analysisRuns = Number(this.db.prepare(`SELECT count(*) AS n FROM analysis_runs ar
        JOIN company_assignments a2 ON a2.project_id=ar.project_id AND a2.member_id=ar.member_id
        WHERE a2.employee_id=? AND ar.state IN ('running','unknown')`).get(employeeId)?.n ?? 0)
      const chatReplies = Number(this.db.prepare(`SELECT count(*) AS n FROM chat_replies cr
        WHERE cr.employee_id=? AND cr.state='running'`).get(employeeId)?.n ?? 0)
      return { workRuns, analysisRuns, chatReplies, activeTotal: workRuns + analysisRuns + chatReplies }
    }
    const workRuns = memberId ? Number(this.db.prepare(`SELECT count(*) AS n FROM work_runs w2
      WHERE w2.project_id=? AND w2.member_id=? AND w2.status IN ('preparing','running','stopping','unknown')`).get(projectId, memberId)?.n ?? 0) : 0
    const analysisRuns = memberId ? Number(this.db.prepare(`SELECT count(*) AS n FROM analysis_runs ar
      WHERE ar.project_id=? AND ar.member_id=? AND ar.state IN ('running','unknown')`).get(projectId, memberId)?.n ?? 0) : 0
    const chatReplies = memberId ? Number(this.db.prepare(`SELECT count(*) AS n FROM chat_replies cr
      WHERE cr.project_id=? AND cr.member_id=? AND cr.state='running'`).get(projectId, memberId)?.n ?? 0) : 0
    return { workRuns, analysisRuns, chatReplies, activeTotal: workRuns + analysisRuns + chatReplies }
  }

  claimReply() {
    if (!this.db.prepare("SELECT 1 FROM chat_replies WHERE state='queued' LIMIT 1").get()) return undefined
    return this.transaction(()=>{
      const row = this.db.prepare(`SELECT q.* FROM chat_replies q WHERE q.state='queued'
        AND NOT EXISTS(
          SELECT 1 FROM chat_replies p
          WHERE p.room=q.room AND p.rowid<q.rowid AND p.state IN ('queued','running')
            AND (
              (q.employee_id IS NOT NULL AND p.employee_id=q.employee_id)
              OR (q.employee_id IS NULL AND q.member_id IS NOT NULL AND p.member_id=q.member_id)
              OR (q.employee_id IS NULL AND q.member_id IS NULL)
            )
        )
        AND (q.employee_id IS NULL OR (SELECT count(*) FROM chat_replies p WHERE p.state='running' AND p.employee_id=q.employee_id)
          < COALESCE((SELECT concurrency FROM company_employees WHERE id=q.employee_id), 1))
        ORDER BY COALESCE((SELECT MIN(tp.priority) FROM role_task_pool tp WHERE tp.ref_id=q.message_id), 1) ASC, q.rowid ASC LIMIT 1`).get()
      if (!row) return
      this.updatePoolTaskByRef(String(row.message_id), 'running')
      const history=this.db.prepare(`SELECT question,answer FROM chat_replies WHERE room=? AND state='done'
        AND rowid<(SELECT rowid FROM chat_replies WHERE message_id=?) ORDER BY rowid DESC LIMIT 6`)
        .all(row.room,row.message_id).reverse().map(h=>({question:String(h.question).slice(-1200),answer:String(h.answer).slice(-1200)}))
      const agent=JSON.parse(String(row.snapshot))
      const employeeId = row.employee_id ? String(row.employee_id) : null
      const personaBlock = this.renderEmployeePersonaPrompt(employeeId)
      const contextCounts = this.getEmployeeContextStats(employeeId)
      const empPolicy = this.getEmployeePolicy(employeeId)
      const agentRoleKey = agent.role_id ? String(agent.role_id) : ''
      const toolProfile = agent.nativeConnection?.toolProfile ||
        (typeof agent.tool_profile === 'string' && agent.tool_profile) ||
        (agentRoleKey ? defaultToolProfileForRole(agentRoleKey) : 'readonly')
      const enrichedSnap = {
        ...agent,
        contextCounts,
        autonomy_level: empPolicy.autonomyLevel,
        web_access: empPolicy.webAccess ? 1 : 0,
        tool_profile: toolProfile,
      }
      this.db.prepare("UPDATE chat_replies SET state='running', snapshot=? WHERE message_id=?").run(JSON.stringify(enrichedSnap), row.message_id)
      const projectState = row.project_id ? this.projectChatContext(String(row.project_id)) : null
      const dmContext = !row.project_id ? this.dmStudioContext(String(row.question)) : null
      const extraRouteHint = typeof agent.subTaskHint === 'string' ? agent.subTaskHint : ''
      const prompt=JSON.stringify({protocol:'delivery-analysis/1',role:agent.title,instructions:
        '你是'+agent.name+'（'+agent.title+'），是负责人专属的 Person Agent 数字员工，而不是冰冷的问答机器人。'+agent.instructions+
        (personaBlock ? '\n\n' + personaBlock : '') +
        extraRouteHint +
        '\n\n工作原则：'+
        '1. 结合 context 中的真实项目状态（projectState 或 dmContext.focusedProject）直接用中文给出有观点、可执行、带具体细节的专业答复，避免空话与官腔；需要查最新竞品或行业资料时可直接调用 web_search / web_fetch 实查后引用出处。'+
        '2. 涉及配色建议时请直接给出标准 6 位十六进制色值（如 `#FF1268`），界面会自动渲染可视化色块。'+
        '3. 当负责人在对话中明确纠正你的工作方式、提出长期审美/技术偏好或要求你「记住……/以后都……」时，在回复末尾额外附一段 ```memories JSON数组```（每项含 kind: "preference"|"lesson"|"skill"|"style"、title、body、pinned: true；若负责人说「全员记住/所有人都遵守/老板全局偏好」则额外加 scope: "owner" 与 category: "aesthetic"|"engineering"|"product"|"communication"），系统会自动沉淀进跨项目记忆！'+
        '4. 在项目群聊中，如果负责人明确要求你把某项后续结论或问题转交给另一位同事继续接力（例如「转给 @Maya」「让 @Sora 补充配色」），可在回复末尾附一段 ```handoff JSON对象```（含 to: "同事姓名" 和 message: "发给同事的简明接力说明"），系统会自动让该同事在群里接力回复！'+
        '5. 如果负责人明确要求你【直接动手执行】以下真实操作，可在回复末尾附一段 ```delegate JSON对象```，系统会立刻为你后台执行并把真实产物卡片附在回复里：\n'+
        '   - 生成可点击试玩的真实 HTML 交互原型：{"action":"build_prototype","projectId":"项目ID或空","themeId":"dark-stage|crisp-saas|commerce-grid|ops-console|editorial-warm","title":"原型标题","brief":"具体要包含的页面、交互状态、弹层与 375px 适配要求"}\n'+
        '   - 生成商业级可点击钻取的分层架构全景图 HTML：{"action":"build_architecture","projectId":"项目ID或空","title":"架构全景图标题","brief":"要覆盖的业务分层、快慢路径延迟预算、安全/可观测贯穿、核心机制与演进路线"}\n'+
        '   - 直接把某项目待审方案吸收评审修订出下一版 v2：{"action":"revise_proposal","projectId":"项目ID","feedback":"负责人要求与修改要点"}\n'+
        '   - 触发某项目团队评审对齐：{"action":"align_reviews","projectId":"项目ID"}\n'+
        '6. 若需要提供一键动作按钮，可在回复末尾附一段 ```actions JSON数组```，允许动作类型：start_pipeline、open_approvals、open_prd、revise_proposal、start_preview、sync_release，每项含 type 和 label。',
        context:{history,projectState,dmContext,message:row.question}})
      return {
        id:String(row.message_id),
        projectId:row.project_id ? String(row.project_id) : null,
        employeeId,
        memberId:row.member_id ? String(row.member_id) : null,
        roleId:agent.role_id ? String(agent.role_id) : null,
        question:String(row.question),
        model:String(row.model),
        driver:agent,
        nativeConnection:(agent.nativeConnection ?? null) as NativeConnection | null,
        projectState,
        prompt,
      }
    })
  }

  settleReply(key: string,state:'done'|'failed',answer:string,actions:ChatAction[]=[]) {
    const ch = this.db.prepare("UPDATE chat_replies SET state=?,answer=?,actions=?,updated_at=CURRENT_TIMESTAMP WHERE message_id=? AND state='running'")
      .run(state,answer,JSON.stringify(actions),key)
    if (ch.changes > 0) {
      this.updatePoolTaskByRef(key, state, answer.replace(/\s+/g, ' ').trim().slice(0, 160))
    }
  }

  recoverReplies() {
    this.db.exec("UPDATE chat_replies SET state='failed',answer='服务在回复过程中退出，请重新发送。',updated_at=CURRENT_TIMESTAMP WHERE state='running'")
    this.db.exec("UPDATE role_task_pool SET state='failed', result_summary='服务重启中断', updated_at=CURRENT_TIMESTAMP WHERE lane='fast_chat' AND state='running'")
  }


  studioLinks() {
    return this.db.prepare('SELECT id,initial_name FROM studio_links ORDER BY rowid').all()
  }

  registerStudio(commandId: string, args: Input) {
    return this.command('studioCreate',[commandId],args,() => {
      const key = randomUUID(), name = text(args.name,'工作室名称',100)
      this.db.prepare('INSERT INTO studio_links VALUES (?,?)').run(key,name)
      return {id:key}
    }) as {id:string}
  }

  studioSummary() {
    const company = this.db.prepare('SELECT name FROM company').get()!
    const pending = this.db.prepare(`SELECT project_id AS projectId,count(*) AS count FROM (
      SELECT project_id FROM proposals WHERE status='pending'
      UNION ALL SELECT project_id FROM interruptions WHERE status='pending'
      UNION ALL SELECT project_id FROM release_bundles WHERE state='pending'
      UNION ALL SELECT a.project_id FROM analysis_runs a JOIN analysis_attempts t ON a.id=t.run_id
        LEFT JOIN analysis_followups f ON a.id=f.parent_id
        WHERE t.outcome IN ('clarify','exhausted') AND f.parent_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM analysis_runs newer
            WHERE newer.project_id=a.project_id AND newer.kind=a.kind AND newer.rowid>a.rowid AND newer.state='done'
          )
    ) GROUP BY project_id`).all()
    return {name:company.name,projects:this.listProjects().map(p=>({id:p.projectId,name:p.name,
      pending:Number(pending.find(row=>row.projectId===p.projectId)?.count ?? 0)}))}
  }

  searchRecords(keyword: string) {
    const query = text(keyword,'关键词',200).toLowerCase()
    return this.db.prepare(`SELECT * FROM (
      SELECT '项目' kind,name title,name projectName,'project/'||id||'/chat' route,'' form,id FROM projects
      UNION ALL SELECT '工单',i.title,p.name,'project/'||p.id||'/board','issueDetails',i.id FROM issues i JOIN projects p ON p.id=i.project_id
      UNION ALL SELECT '资料',s.label||' · '||substr(s.body,1,180),p.name,'project/'||p.id||'/sources','sourceDetails',s.id FROM sources s JOIN projects p ON p.id=s.project_id
      UNION ALL SELECT '消息',m.body,p.name,'project/'||p.id||'/chat','',m.id FROM messages m JOIN projects p ON p.id=m.project_id
      UNION ALL SELECT '会话',m.body,coalesce(e.name,'工作室总群'),coalesce('member/'||e.id||'/dm','company'),'',m.id
          FROM office_messages m LEFT JOIN company_employees e ON e.id=m.employee_id
    ) WHERE instr(lower(title),?)>0 LIMIT 80`).all(query)
  }

  roomMessages(employeeId: string | null): Record<string, unknown>[] {
    if (employeeId && !this.db.prepare('SELECT 1 FROM company_employees WHERE id=?').get(employeeId))
      throw new Error('该成员不属于当前工作室')
    return (this.db.prepare(`SELECT m.*,q.name reply_name,q.model reply_model,q.state reply_state,q.answer reply_body,
      q.actions reply_actions,q.updated_at replied_at,q.employee_id AS reply_employee_id,q.member_id AS reply_member_id,q.snapshot AS reply_snapshot
      FROM office_messages m LEFT JOIN chat_replies q ON q.message_id=m.id
      WHERE m.employee_id IS ? ORDER BY m.rowid DESC LIMIT 100`).all(employeeId).reverse() as Record<string, unknown>[])
      .map(({ reply_snapshot, ...rest }): Record<string, unknown> => ({ ...rest, reply_meta: extractReplyMeta(reply_snapshot) }))
  }

  companyOverview() {
    const connections = this.listModelConnections()
    const rawRoles = this.db.prepare(`SELECT r.*,c.executable,c.credential_env,c.version AS executor_version,c.probe,
      rb.connection_id AS model_connection_id, rb.model AS bound_model, rb.thinking AS bound_thinking, rb.tool_profile,
      mc.name AS model_connection_name, mc.protocol AS model_protocol
      FROM company_roles r LEFT JOIN company_connections c ON c.role_id=r.id AND c.adapter=r.adapter
      LEFT JOIN role_model_bindings rb ON rb.role_id=r.id
      LEFT JOIN model_connections mc ON mc.id=rb.connection_id
      WHERE r.version=(SELECT max(version) FROM company_roles WHERE id=r.id) ORDER BY r.rowid`).all() as Record<string, unknown>[]
    const roles = rawRoles.map(r => {
      const modelId = String(r.bound_model ?? r.model ?? '')
      const conn = connections.find(c => c.id === r.model_connection_id)
      const catEntry = conn?.catalog.find(m => m.id === modelId) ?? (modelId ? classifyModel(modelId) : null)
      return {
        ...r,
        id: String(r.id),
        title: String(r.title ?? ''),
        version: Number(r.version ?? 1),
        adapter: String(r.adapter ?? 'opencode'),
        model: String(r.model ?? ''),
        skills: String(r.skills ?? '[]'),
        bound_tier: catEntry?.tier ?? null,
        bound_tier_label: catEntry?.tierLabel ?? null,
      }
    })
    const employees = this.db.prepare('SELECT * FROM company_employees ORDER BY rowid').all()
    const assignments = this.db.prepare(`SELECT a.project_id,a.employee_id,m.role_version,r.title,c.used
      FROM company_assignments a JOIN members m ON m.project_id=a.project_id AND m.id=a.member_id
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id`).all()
    const projects = this.listProjects()
    const readyConnectionCount = connections.filter(c => c.credentialReady).length
    return {
      company:this.db.prepare('SELECT name,revision FROM company').get(),
      roles,employees,assignments,projects,
      onboarding: {
        connectionCount: connections.length,
        readyConnectionCount,
        hasReadyConnection: readyConnectionCount > 0,
        projectCount: projects.length,
        needsSetup: readyConnectionCount === 0,
      },
      ownerPreferences:this.listOwnerPreferences(),
      employeeMemories:this.listEmployeeMemories(),
      employeeKnowledge:this.listEmployeeKnowledge(),
      employeeStats:this.computeEmployeeStats(),
      proactiveJobs:this.listProactiveJobs(),
      prototypes:this.listUIPrototypes(),
      designPresets:Object.values(DESIGN_PRESETS).map(p => ({ id: p.id, name: p.name, category: p.category, summary: p.summary })),
      connections,
      roleBindings:this.listRoleModelBindings(),
      mcpServers:this.listMCPServers(),
      osInfo:detectHostOSInfo(),
      availableSkills:listSkillSummaries(),
      skills:Object.entries(planningSkills).map(([id,s]) => ({id,title:s.title})),
      taskPool:this.roleTaskPoolSummary(),
    }
  }

  companyCommand(action: string, commandId: string, args: Input) {
    const rawApiKey = typeof args.apiKey === 'string' ? args.apiKey.trim() : ''
    const sanitizedArgs: Input = rawApiKey ? { ...args, apiKey: '[REDACTED]' } : args
    return this.command(action,[commandId],sanitizedArgs,() => {
      switch (action) {
        case 'companyMessage': {
          const employeeId = args.employeeId ? id(args.employeeId) : null
          const key = randomUUID()
          this.db.prepare('INSERT INTO office_messages(id,employee_id,body) VALUES (?,?,?)')
            .run(key,employeeId,text(args.body,'消息',20000))
          this.queueReply(key,String(args.body),null,employeeId)
          return {id:key}
        }
        case 'companyName': {
          const changed = this.db.prepare('UPDATE company SET name=?,revision=revision+1 WHERE id=1 AND revision=?')
            .run(text(args.name,'工作室名称',100),integer(args.expected,1,1000000))
          if (!changed.changes) throw new Error('工作室资料已更新，请刷新')
          return {saved:true}
        }
        case 'companyModelConnection': {
          const key = args.id ? id(args.id) : randomUUID()
          const protocol = choice(args.protocol, ['openai','anthropic','ollama'] as const)
          const baseUrl = validateConnectionUrl(protocol, text(args.baseUrl,'服务地址',500))
          const credentialEnv = args.credentialEnv ? text(args.credentialEnv,'环境变量名',80) : ''
          if (credentialEnv && !/^[A-Z][A-Z0-9_]*$/.test(credentialEnv)) throw new Error('凭据环境变量名应由大写字母、数字和下划线组成')
          const defaultModel = text(args.defaultModel,'默认模型',200)
          const thinking = args.thinking === false ? 0 : 1
          const probe = JSON.stringify(args.probe ? object(args.probe) : {})
          const hasCatalog = Array.isArray(args.catalog)
          const existingConn = this.getModelConnection(key)
          const enrichedCatalog: ModelCatalogEntry[] = hasCatalog
            ? enrichCatalog((args.catalog as { id: string; chat?: boolean; benchmark?: ModelBenchmark }[]).slice(0, 200), existingConn?.catalog ?? [])
            : (existingConn?.catalog ?? [])
          const catalogJson = JSON.stringify(enrichedCatalog)
          const existingSecretRow = this.db.prepare('SELECT secret_ciphertext, secret_preview FROM model_connections WHERE id=?').get(key)
          let secretCiphertext = String(existingSecretRow?.secret_ciphertext ?? '')
          let secretPreview = String(existingSecretRow?.secret_preview ?? '')
          if (args.clearStoredSecret === true) {
            secretCiphertext = ''
            secretPreview = ''
          } else if (rawApiKey) {
            if (rawApiKey.length > 500) throw new Error('API Key 长度过长')
            secretCiphertext = encryptInfraSecret(this.storageDir, rawApiKey)
            secretPreview = maskInfraSecret(rawApiKey)
          }
          this.db.prepare(`INSERT INTO model_connections(id,name,protocol,base_url,credential_env,default_model,thinking,probe,catalog,secret_ciphertext,secret_preview,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name,protocol=excluded.protocol,base_url=excluded.base_url,
            credential_env=excluded.credential_env,default_model=excluded.default_model,thinking=excluded.thinking,
            probe=excluded.probe,catalog=CASE WHEN ? THEN excluded.catalog ELSE model_connections.catalog END,
            secret_ciphertext=excluded.secret_ciphertext,secret_preview=excluded.secret_preview,updated_at=CURRENT_TIMESTAMP`)
            .run(key,text(args.name,'连接名称',100),protocol,baseUrl,credentialEnv,defaultModel,thinking,probe,catalogJson,secretCiphertext,secretPreview,hasCatalog ? 1 : 0)
          if (args.smartBindRoles === true) {
            const roles = this.db.prepare('SELECT DISTINCT id FROM company_roles').all().map(r => String(r.id))
            const recs = recommendBindingsForRoles(enrichedCatalog, defaultModel, roles)
            for (const rec of recs) {
              this.db.prepare(`INSERT INTO role_model_bindings(role_id,connection_id,model,thinking,tool_profile)
                VALUES (?,?,?,?,?) ON CONFLICT(role_id) DO UPDATE SET connection_id=excluded.connection_id,
                model=excluded.model,thinking=excluded.thinking,tool_profile=excluded.tool_profile`)
                .run(rec.roleId, key, rec.model, rec.thinking ? 1 : 0, defaultToolProfileForRole(rec.roleId))
            }
          } else if (args.applyAllRoles === true) {
            const roles = this.db.prepare('SELECT DISTINCT id FROM company_roles').all()
            for (const r of roles) {
              const roleId = String(r.id)
              this.db.prepare(`INSERT INTO role_model_bindings(role_id,connection_id,model,thinking,tool_profile)
                VALUES (?,?,?,?,?) ON CONFLICT(role_id) DO UPDATE SET connection_id=excluded.connection_id,
                model=excluded.model,thinking=excluded.thinking,tool_profile=excluded.tool_profile`)
                .run(roleId,key,defaultModel,thinking,defaultToolProfileForRole(roleId))
            }
          }
          return {id:key,saved:true}
        }
        case 'companyRoleModel': {
          const roleId = id(args.roleId)
          if (!this.db.prepare('SELECT 1 FROM company_roles WHERE id=?').get(roleId)) throw new Error('找不到工作室岗位')
          const connectionId = id(args.connectionId)
          const conn = this.db.prepare('SELECT default_model FROM model_connections WHERE id=?').get(connectionId)
          if (!conn) throw new Error('找不到该模型连接')
          const model = args.model ? text(args.model,'模型 ID',200) : String(conn.default_model)
          const thinking = args.thinking === false ? 0 : 1
          const toolProfile = choice(args.toolProfile ?? defaultToolProfileForRole(roleId), ['readonly','scoped_write','qa_verify'] as const)
          this.db.prepare(`INSERT INTO role_model_bindings(role_id,connection_id,model,thinking,tool_profile)
            VALUES (?,?,?,?,?) ON CONFLICT(role_id) DO UPDATE SET connection_id=excluded.connection_id,
            model=excluded.model,thinking=excluded.thinking,tool_profile=excluded.tool_profile`)
            .run(roleId,connectionId,model,thinking,toolProfile)
          return {roleId,connectionId,model,toolProfile}
        }
        case 'companyRole': {
          const key = id(args.id)
          const expected = integer(args.expected,0,1000000)
          const current = this.db.prepare('SELECT max(version) AS version FROM company_roles WHERE id=?').get(key)
          if (Number(current?.version ?? 0) !== expected) throw new Error('岗位预设已更新，请刷新')
          const skills = ids(args.skills ?? [])
          skills.forEach(skill => choice(skill,Object.keys(planningSkills)))
          const adapter = choice(args.adapter ?? 'opencode',['opencode','dsh'])
          const model = text(args.model,'模型',250)
          this.db.prepare('INSERT INTO company_roles VALUES (?,?,?,?,?,?,?)').run(key,expected+1,text(args.title,'岗位名称',100),
            text(args.instructions,'职责',20000),adapter,model,JSON.stringify(skills))
          if (args.connectionId) {
            const connectionId = id(args.connectionId)
            if (this.db.prepare('SELECT 1 FROM model_connections WHERE id=?').get(connectionId)) {
              const toolProfile = choice(args.toolProfile ?? defaultToolProfileForRole(key), ['readonly','scoped_write','qa_verify'] as const)
              this.db.prepare(`INSERT INTO role_model_bindings(role_id,connection_id,model,thinking,tool_profile)
                VALUES (?,?,?,?,?) ON CONFLICT(role_id) DO UPDATE SET connection_id=excluded.connection_id,
                model=excluded.model,thinking=excluded.thinking,tool_profile=excluded.tool_profile`)
                .run(key,connectionId,model,args.thinking === false ? 0 : 1,toolProfile)
            }
          }
          return {id:key,version:expected+1}
        }
        case 'companyEmployee': {
          const key = id(args.id)
          const role = id(args.roleId)
          const expected = integer(args.expected,0,1000000)
          if (!this.db.prepare('SELECT 1 FROM company_roles WHERE id=?').get(role)) throw new Error('请选择工作室岗位')
          const employee = this.db.prepare('SELECT name, revision, persona, specialty, autonomy_level, allowed_mcp_ids, web_access FROM company_employees WHERE id=?').get(key)
          if (Number(employee?.revision ?? 0) !== expected) throw new Error('员工档案已更新，请刷新')
          const nextName = text(args.name,'员工姓名',100)
          const prevName = employee?.name ? String(employee.name) : ''
          const persona = typeof args.persona === 'string' ? args.persona.trim().slice(0, 1200) : String(employee?.persona ?? '')
          const specialty = typeof args.specialty === 'string' ? args.specialty.trim().slice(0, 300) : String(employee?.specialty ?? '')
          const autonomyLevel = args.autonomyLevel !== undefined
            ? choice(args.autonomyLevel, ['intern', 'partner', 'principal'] as const)
            : String(employee?.autonomy_level ?? 'partner')
          const webAccess = args.webAccess !== undefined
            ? (args.webAccess === false || args.webAccess === 'off' || args.webAccess === 0 ? 0 : 1)
            : Number(employee?.web_access ?? 1)
          let allowedMcpIdsJson = String(employee?.allowed_mcp_ids ?? '["*"]')
          if (args.allowedMcpIds !== undefined) {
            const arr = Array.isArray(args.allowedMcpIds)
              ? args.allowedMcpIds.map(x => String(x).trim()).filter(Boolean)
              : typeof args.allowedMcpIds === 'string' && args.allowedMcpIds.trim()
                ? args.allowedMcpIds.split(/[\n,]+/).map(x => x.trim()).filter(Boolean)
                : []
            allowedMcpIdsJson = JSON.stringify(arr)
          }
          this.db.prepare(`INSERT INTO company_employees(id,name,role_id,concurrency,revision,persona,specialty,autonomy_level,allowed_mcp_ids,web_access) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            name=excluded.name,role_id=excluded.role_id,concurrency=excluded.concurrency,revision=excluded.revision,
            persona=excluded.persona,specialty=excluded.specialty,autonomy_level=excluded.autonomy_level,
            allowed_mcp_ids=excluded.allowed_mcp_ids,web_access=excluded.web_access`)
            .run(key,nextName,role,integer(args.concurrency,1,8),expected+1,persona,specialty,autonomyLevel,allowedMcpIdsJson,webAccess)
          if (prevName && prevName !== nextName) {
            this.db.prepare(`UPDATE members SET name=? WHERE (project_id, id) IN (SELECT project_id, member_id FROM company_assignments WHERE employee_id=?)`).run(nextName, key)
            this.db.prepare('UPDATE stage_reviews SET reviewer_name=? WHERE reviewer_name=?').run(nextName, prevName)
            this.db.prepare('UPDATE chat_replies SET name=? WHERE employee_id=?').run(nextName, key)
          }
          return {id:key}
        }
        case 'companyEmployeeAutonomy': {
          const employeeId = id(args.employeeId ?? args.id)
          const emp = this.db.prepare('SELECT autonomy_level, allowed_mcp_ids, web_access FROM company_employees WHERE id=?').get(employeeId)
          if (!emp) throw new Error('找不到该工作室员工')
          const autonomyLevel = args.autonomyLevel !== undefined
            ? choice(args.autonomyLevel, ['intern', 'partner', 'principal'] as const)
            : String(emp.autonomy_level ?? 'partner')
          const webAccess = args.webAccess !== undefined
            ? (args.webAccess === false || args.webAccess === 'off' || args.webAccess === 0 || args.webAccess === '0' ? 0 : 1)
            : Number(emp.web_access ?? 1)
          let allowedMcpIdsJson = String(emp.allowed_mcp_ids ?? '["*"]')
          if (args.allowedMcpIds !== undefined) {
            const arr = Array.isArray(args.allowedMcpIds)
              ? args.allowedMcpIds.map(x => String(x).trim()).filter(Boolean)
              : typeof args.allowedMcpIds === 'string' && args.allowedMcpIds.trim()
                ? args.allowedMcpIds.split(/[\n,]+/).map(x => x.trim()).filter(Boolean)
                : []
            allowedMcpIdsJson = JSON.stringify(arr)
          }
          this.db.prepare('UPDATE company_employees SET autonomy_level=?, web_access=?, allowed_mcp_ids=? WHERE id=?')
            .run(autonomyLevel, webAccess, allowedMcpIdsJson, employeeId)
          return { id: employeeId, autonomyLevel, webAccess: webAccess === 1, allowedMcpIds: JSON.parse(allowedMcpIdsJson) }
        }
        case 'companyEmployeeKnowledge': {
          const employeeId = id(args.employeeId)
          return this.saveEmployeeKnowledge(employeeId, {
            id: args.id ? id(args.id) : undefined,
            kind: choice(args.kind ?? 'playbook', ['playbook', 'reference', 'checklist', 'glossary'] as const),
            title: text(args.title, '专属知识标题', 120),
            content: text(args.content, '专属知识正文', 12000),
            enabled: args.enabled !== false && args.enabled !== 'off',
          })
        }
        case 'companyDeleteEmployeeKnowledge': {
          const key = id(args.id)
          this.db.prepare('DELETE FROM employee_knowledge WHERE id=?').run(key)
          return { id: key, deleted: true }
        }
        case 'companyEmployeeMemory': {
          const employeeId = id(args.employeeId)
          return this.saveEmployeeMemory(employeeId, {
            id: args.id ? id(args.id) : undefined,
            kind: choice(args.kind ?? 'preference', ['preference','lesson','skill','style'] as const),
            title: text(args.title, '记忆标题', 120),
            body: text(args.body, '记忆内容', 2000),
            sourceProjectId: args.sourceProjectId ? String(args.sourceProjectId) : null,
            pinned: args.pinned === true || args.pinned === 'on' || args.pinned === 1,
          })
        }
        case 'companyDeleteEmployeeMemory': {
          const key = id(args.id)
          this.db.prepare('DELETE FROM employee_memories WHERE id=?').run(key)
          return { id: key, deleted: true }
        }
        case 'companyConfirmEmployeeMemory': {
          return this.confirmEmployeeMemory(id(args.id))
        }
        case 'companyPromoteMemoryToOwner': {
          return this.promoteEmployeeMemoryToOwner(id(args.id))
        }
        case 'companyOwnerPreference': {
          return this.saveOwnerPreference({
            id: args.id ? id(args.id) : undefined,
            category: choice(args.category ?? 'product', ['aesthetic','engineering','product','communication'] as const),
            title: text(args.title, '全局偏好标题', 120),
            body: text(args.body, '全局偏好细则', 2000),
            source: typeof args.source === 'string' && args.source.trim() ? args.source.trim() : '老板设定',
            pinned: args.pinned !== false && args.pinned !== 'off',
          })
        }
        case 'companyDeleteOwnerPreference': {
          const key = id(args.id)
          this.db.prepare('DELETE FROM owner_preferences WHERE id=?').run(key)
          return { id: key, deleted: true }
        }
        case 'companyProactiveJob': {
          return this.saveProactiveJob({
            id: args.id ? id(args.id) : undefined,
            employeeId: id(args.employeeId),
            kind: choice(args.kind ?? 'studio_briefing', ['studio_briefing','blocker_nudge','competitor_watch','custom_watch'] as const),
            title: text(args.title, '巡检任务标题', 120),
            prompt: text(args.prompt, '巡检说明', 2000),
            projectId: args.projectId ? String(args.projectId) : null,
            intervalMinutes: args.intervalMinutes ? integer(args.intervalMinutes, 5, 43200) : 1440,
            enabled: args.enabled !== false && args.enabled !== 'off',
            runImmediately: args.runImmediately === true || args.runImmediately === 'on',
          })
        }
        case 'companyRunProactiveJob': {
          return this.triggerProactiveJobNow(id(args.id))
        }
        case 'companyDeleteProactiveJob': {
          const key = id(args.id)
          this.db.prepare('DELETE FROM proactive_jobs WHERE id=?').run(key)
          return { id: key, deleted: true }
        }
        case 'companyPrioritizePoolTask': {
          return this.prioritizePoolTask(id(args.id), args.priority !== undefined ? integer(args.priority, 0, 3) : 0)
        }
        case 'companyCancelPoolTask': {
          return this.cancelPoolTask(id(args.id))
        }
        case 'companyConnection': {
          const roleId = id(args.roleId)
          const adapter = choice(args.adapter,['opencode','dsh'])
          if (!this.db.prepare('SELECT 1 FROM company_roles WHERE id=? AND adapter=?').get(roleId,adapter)) throw new Error('岗位执行器不匹配')
          const settings = [text(args.executable,'执行器路径'),text(args.credentialEnv,'凭据变量名',80),
            text(args.version,'执行器版本',200),JSON.stringify(object(args.probe))]
          this.db.prepare(`INSERT INTO company_connections VALUES (?,?,?,?,?,?) ON CONFLICT(role_id,adapter)
            DO UPDATE SET executable=excluded.executable,credential_env=excluded.credential_env,version=excluded.version,probe=excluded.probe`)
            .run(roleId,adapter,...settings)
          this.db.prepare(`UPDATE executors SET executable=?,credential_env=?,version=?,probe=?
            WHERE (project_id,id) IN (SELECT project_id,local_executor FROM company_bindings WHERE role_id=? AND adapter=?)`)
            .run(...settings,roleId,adapter)
          return {saved:true}
        }
        case 'companyAssign': {
          const projectId = id(args.projectId)
          if (!this.getProject(projectId)) throw new Error('项目不存在')
          this.staffProject(projectId,args.employees)
          return {projectId}
        }
        case 'companyMCPServer': {
          const key = args.id ? id(args.id) : randomUUID()
          const transport = choice(
            args.transport ?? (typeof args.url === 'string' && args.url.trim() ? 'http' : 'stdio'),
            ['stdio', 'http', 'sse'] as const,
          )
          let command = ''
          let serverUrl = ''
          let headersJson = '{}'
          if (transport === 'stdio') {
            command = validateMCPCommand(text(args.command, '可执行文件绝对路径', 500))
          } else {
            const rawUrl = text(args.url, 'MCP 服务 URL', 1000)
            let parsedUrl: URL
            try {
              parsedUrl = new URL(rawUrl)
            } catch {
              throw new Error(`HTTP/SSE MCP URL 无效：${rawUrl}`)
            }
            if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
              throw new Error('HTTP/SSE MCP URL 仅支持 http/https 协议')
            }
            serverUrl = parsedUrl.toString()
            if (args.headers !== undefined && args.headers !== null) {
              const hdrObj = object(args.headers)
              const cleanHeaders: Record<string, string> = {}
              for (const [hk, hv] of Object.entries(hdrObj)) {
                const k = text(hk, '请求头名称', 120)
                const v = typeof hv === 'string' ? hv.slice(0, 2000) : String(hv ?? '').slice(0, 2000)
                cleanHeaders[k] = v
              }
              headersJson = JSON.stringify(cleanHeaders)
            }
            command = typeof args.command === 'string' ? args.command.trim().slice(0, 500) : ''
          }
          const cmdArgs = Array.isArray(args.args)
            ? args.args.map(a => text(a, '命令参数', 500))
            : []
          const envKeys = Array.isArray(args.envKeys)
            ? args.envKeys.map(k => {
                const v = text(k, '环境变量名', 80)
                if (!/^[A-Z][A-Z0-9_]*$/.test(v)) throw new Error(`环境变量名无效：${v}`)
                return v
              })
            : []
          const enabled = args.enabled === false ? 0 : 1
          const hasTools = Array.isArray(args.toolsCache)
          const toolsJson = hasTools ? JSON.stringify(args.toolsCache) : '[]'
          const lastError = typeof args.lastError === 'string' ? args.lastError.slice(0, 1000) : ''
          this.db.prepare(`INSERT INTO mcp_servers(id,name,command,args,env_keys,enabled,tools_cache,last_error,transport,url,headers_json,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name,command=excluded.command,args=excluded.args,
            env_keys=excluded.env_keys,enabled=excluded.enabled,
            tools_cache=CASE WHEN ? THEN excluded.tools_cache ELSE mcp_servers.tools_cache END,
            last_error=excluded.last_error,transport=excluded.transport,url=excluded.url,headers_json=excluded.headers_json,updated_at=CURRENT_TIMESTAMP`)
            .run(key, text(args.name, 'MCP 服务名称', 100), command, JSON.stringify(cmdArgs), JSON.stringify(envKeys), enabled, toolsJson, lastError, transport, serverUrl, headersJson, hasTools ? 1 : 0)
          return { id: key, saved: true, transport, url: serverUrl }
        }
        case 'companyDeleteMCPServer': {
          const key = id(args.id)
          this.db.prepare('DELETE FROM mcp_servers WHERE id=?').run(key)
          return { id: key, deleted: true }
        }
        default: throw new Error('未知的工作室操作')
      }
    })
  }

  protected staffProject(projectId: string, selections: unknown) {
    // Confirm the exact employee and role revisions shown in the dispatch form.
    // When fresh onboarding omits employees or supplies an empty array, auto-assign studio defaults cleanly.
    let effectiveSelections: unknown[]
    if (selections === undefined || selections === null || (Array.isArray(selections) && selections.length === 0)) {
      let studioEmployees = this.db.prepare('SELECT id, role_id, revision FROM company_employees ORDER BY rowid').all() as { id: string; role_id: string; revision: number }[]
      if (!studioEmployees.length) {
        const defaultStaff: { id: string; name: string; roleId: string }[] = [
          { id: 'emp-maya', name: 'Maya', roleId: 'product' },
          { id: 'emp-lin', name: 'Lin', roleId: 'pm' },
          { id: 'emp-sora', name: 'Sora', roleId: 'design' },
          { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering' },
          { id: 'emp-claire', name: 'Claire', roleId: 'qa' },
        ]
        for (const d of defaultStaff) {
          const roleExists = this.db.prepare('SELECT 1 FROM company_roles WHERE id=? LIMIT 1').get(d.roleId)
          if (!roleExists) continue
          this.db.prepare('INSERT OR IGNORE INTO company_employees(id,name,role_id,concurrency,revision) VALUES (?,?,?,2,1)')
            .run(d.id, d.name, d.roleId)
        }
        studioEmployees = this.db.prepare('SELECT id, role_id, revision FROM company_employees ORDER BY rowid').all() as { id: string; role_id: string; revision: number }[]
      }
      effectiveSelections = studioEmployees.slice(0, 100).map(emp => {
        const role = this.db.prepare('SELECT version FROM company_roles WHERE id=? ORDER BY version DESC LIMIT 1').get(emp.role_id)
        return {
          id: String(emp.id),
          revision: Number(emp.revision),
          roleVersion: Number(role?.version ?? 1),
        }
      })
      if (!effectiveSelections.length) throw new Error('请选择 1 至 100 位工作室员工')
    } else {
      if (!Array.isArray(selections) || selections.length > 100) throw new Error('请选择 1 至 100 位工作室员工')
      effectiveSelections = selections
    }
    for (const selection of effectiveSelections) {
      const spec = object(selection)
      const employeeId = id(spec.id)
      const employee = this.db.prepare('SELECT * FROM company_employees WHERE id=?').get(employeeId)
      if (!employee || employee.revision !== spec.revision) throw new Error('员工档案已变化，请刷新后重新选择')
      const role = this.db.prepare('SELECT * FROM company_roles WHERE id=? ORDER BY version DESC LIMIT 1').get(employee.role_id)
      if (!role || role.version !== spec.roleVersion) throw new Error('岗位版本已变化，请刷新后重新选择')
      if (this.db.prepare('SELECT 1 FROM company_assignments WHERE project_id=? AND employee_id=?').get(projectId,employeeId)) {
        throw new Error('员工已加入该项目')
      }
      let binding = this.db.prepare('SELECT * FROM company_bindings WHERE project_id=? AND role_id=? AND adapter=?')
        .get(projectId,role.id,role.adapter)
      if (!binding) {
        const connection = this.db.prepare('SELECT * FROM company_connections WHERE role_id=? AND adapter=?').get(role.id,role.adapter)
        const executor = randomUUID()
        // An empty version represents an unconnected slot. The scheduler only selects registered binaries or native bindings.
        this.db.prepare('INSERT INTO executors VALUES (?,?,?,?,?,?,?)').run(projectId,executor,role.adapter,
          connection?.executable ?? '',connection?.credential_env ?? '',connection?.version ?? '',connection?.probe ?? '{}')
        binding = this.db.prepare('INSERT INTO company_bindings VALUES (?,?,?,?,?) RETURNING *')
          .get(projectId,role.id,role.adapter,randomUUID(),executor)!
      }
      this.db.prepare(`INSERT INTO role_versions VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(project_id,id,version) DO NOTHING`)
        .run(projectId,binding.local_role,role.version,role.title,role.instructions,binding.local_executor,role.model,role.skills)
      const memberId = randomUUID()
      this.db.prepare('INSERT INTO members VALUES (?,?,?,?,?,?)')
        .run(projectId,memberId,employee.name,binding.local_role,role.version,employee.concurrency)
      this.db.prepare('INSERT INTO company_assignments VALUES (?,?,?)').run(projectId,employeeId,memberId)
    }
  }
}

export function builtinSkillText(key: string) {
  const skill = planningSkills[choice(key,Object.keys(planningSkills) as AnalysisKind[])]
  return skill.title + '\n' + skill.instructions
}
