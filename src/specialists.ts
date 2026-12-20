// Dynamic Domain Specialist Composer & Scale-Aware ADR Engine (v0.22)
// Maps any internet product goal onto 10 Orthogonal Architecture Primitives (P1-P10)
// and synthesizes 2-4 high-precision On-Demand Project Specialists (zero permanent bloat).

export type ScaleTier = 'mvp' | 'growth' | 'enterprise'
export type DeployMode = 'saas' | 'self_hosted' | 'hybrid'

export type SpecialistDef = {
  id: string
  code: 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8' | 'P9' | 'P10' | 'P11' | 'P12' | 'PROD-DOMAIN' | 'PROD-BIZ' | 'PROD-SCOPE' | 'PROD-POLICY' | 'CUSTOM'
  name: string
  icon: string
  focus: string
  redTeamChecklist: string[]
  vaultQuery: string
}

export type ArchitectureChoiceOption = {
  value: string
  label: string
  stackTag: string
  recommended?: boolean
  pros: string
  tradeoff: string
  implImpact: string
  costHint: string
  latencyHint: string
}

export type CanonicalArchDecisionKey =
  | 'backend_lang'
  | 'deploy_mode'
  | 'data_storage'
  | 'realtime_channel'
  | 'ai_provider'
  | 'p13_safety'

export type LegacyArchDecisionKey = 'data_vector' | 'realtime_proto' | 'llm_strategy'

export type DomainProfileFlags = {
  ecosystem?: 'typescript' | 'node' | 'python' | 'go' | 'rust' | 'cli' | 'polyglot' | 'unknown'
  hasFrontend?: boolean
  hasStatefulTx?: boolean
  hasAi?: boolean
  hasSearchIndex?: boolean
}

export type ArchitectureDecisionDef = {
  key: 'backend_lang' | 'deploy_mode' | 'data_vector' | 'realtime_proto' | 'llm_strategy' | 'p13_safety'
  canonicalKey: CanonicalArchDecisionKey
  aliases?: string[]
  title: string
  category: string
  whyItMatters: string
  options: ArchitectureChoiceOption[]
}

export const ARCH_DECISION_KEY_ALIASES: Record<string, CanonicalArchDecisionKey> = {
  backend_lang: 'backend_lang',
  deploy_mode: 'deploy_mode',
  data_storage: 'data_storage',
  data_vector: 'data_storage',
  data_layer: 'data_storage',
  storage: 'data_storage',
  database: 'data_storage',
  realtime_channel: 'realtime_channel',
  realtime_proto: 'realtime_channel',
  realtime_protocol: 'realtime_channel',
  cache: 'realtime_channel',
  queue: 'realtime_channel',
  ai_provider: 'ai_provider',
  llm_strategy: 'ai_provider',
  llm_gateway: 'ai_provider',
  rag_retrieval: 'ai_provider',
  ai_gateway: 'ai_provider',
  llm: 'ai_provider',
  p13_safety: 'p13_safety',
}

export function canonicalizeArchChoices(raw?: Record<string, string> | null): Record<string, string> {
  const input = raw && typeof raw === 'object' ? raw : {}
  const out: Record<string, string> = { ...input }
  for (const [k, v] of Object.entries(input)) {
    if (!v) continue
    const canonical = ARCH_DECISION_KEY_ALIASES[k]
    if (canonical && !out[canonical]) {
      out[canonical] = v
    }
  }
  return out
}

export const ARCH_DECISION_CATALOG: ArchitectureDecisionDef[] = [
  {
    key: 'backend_lang',
    canonicalKey: 'backend_lang',
    aliases: ['backend_lang'],
    title: '1. 后端主语言与工程框架',
    category: '实现语言',
    whyItMatters: '决定研发招聘/团队复用、代码目录结构、并发模型与 AI/SDK 生态接入速度。',
    options: [
      {
        value: 'ts_nestjs',
        label: 'TypeScript 5 + Node.js 20 + NestJS 10（全栈同语言）',
        stackTag: 'TS + NestJS',
        recommended: true,
        pros: '前后端统一 TypeScript，共享 DTO/Schema 类型，I/O 密集型 SSE/WS 与 LLM 流式网关开发最快',
        tradeoff: 'CPU 密集型离线重计算（如本地 OCR/模型推理）需独立 Worker 或云 API 承载',
        implImpact: '单仓 Monorepo（apps/api + apps/*-web），DI 容器天然按 BC-01~BC-06 拆模块',
        costHint: '研发效率最高（MVP 2–3 周）',
        latencyHint: '网关开销 ~8ms，SSE 极佳',
      },
      {
        value: 'go_gin',
        label: 'Go 1.23 + Gin / Fiber（高并发强性能）',
        stackTag: 'Go + Gin',
        pros: 'Goroutine 扛高并发 WS 长连接极省内存，单二进制部署极简，P99 尾延迟极其稳定',
        tradeoff: '前端仍需 TS，无法共享类型定义；部分最新 AI/Agent SDK 生态略慢于 TS/Python',
        implImpact: '按 internal/bc01..bc06 拆包，内置 channel 队列与高并发 WS Hub',
        costHint: '服务器内存省 50%，研发略慢 20%',
        latencyHint: '网关开销 ~2ms，P99 最稳',
      },
      {
        value: 'py_fastapi',
        label: 'Python 3.12 + FastAPI（AI/RAG 原生生态）',
        stackTag: 'Python + FastAPI',
        pros: '无缝复用 LlamaIndex/LangGraph/评测框架与本地重排模型，算法与工程协作零摩擦',
        tradeoff: '高并发 WS 长连接与多进程 GIL 管理复杂度较高，需 Uvicorn/Gunicorn 调优',
        implImpact: '采用 Pydantic v2 契约 + SQLAlchemy async + Celery/ARQ 离线切片评测',
        costHint: 'AI 迭代最快，并发机器略多',
        latencyHint: '网关开销 ~12ms，检索组装快',
      },
    ],
  },
  {
    key: 'deploy_mode',
    canonicalKey: 'deploy_mode',
    aliases: ['deploy_mode'],
    title: '2. 部署形态与运维基础设施',
    category: '部署方式',
    whyItMatters: '直接决定容器编排、数据隔离边界、故障恢复速度与初期服务器月成本。',
    options: [
      {
        value: 'docker_compose',
        label: '单机 Docker Compose（4 容器轻量上线）',
        stackTag: 'Docker Compose',
        recommended: true,
        pros: '1 台 4C8G 云主机即跑全套（app + pg + redis + minio），零 K8s 运维税，10 分钟交付',
        tradeoff: '单节点存在宿主机故障风险，QPS > 200 时需平滑迁移至多副本集群',
        implImpact: '提供 docker-compose.yml + Nginx TLS 反代（SSE 关闭 buffering）+ 定时 pg_dump',
        costHint: '约 ¥1,200 / 月',
        latencyHint: '内网零跨机跳数，延迟最低',
      },
      {
        value: 'k8s_saas',
        label: '云托管 Kubernetes + 托管 RDS/Redis（高可用 SaaS）',
        stackTag: 'K8s + RDS',
        pros: '在线快路径与离线 Worker 物理拆 Pod、HPA 自动扩缩容、99.9% SLA 零停机滚动发布',
        tradeoff: '初期云账单高 5–7 倍，需配 Helm/CI/CD 与监控告警栈',
        implImpact: '拆 api-online / worker-offline 两个 Deployment，WS 引入 Redis Adapter 跨副本广播',
        costHint: '约 ¥8,500 / 月',
        latencyHint: '多可用区 +5~15ms，高可用',
      },
      {
        value: 'self_hosted',
        label: '客户私有化内网部署（离线镜像 + Helm/Compose 包）',
        stackTag: '私有化离线包',
        pros: '满足金融/政企「数据不出域」硬合规，支持内网 vLLM 本地大模型与独立物理库',
        tradeoff: '交付实施周期长，升级依赖版本包与远程诊断工具，边际成本高',
        implImpact: '强制配置外置化、移除公网 CDN/SaaS 强依赖、提供离线镜像打包与健康巡检 CLI',
        costHint: '客户自备算力（含 GPU）',
        latencyHint: '内网直连，取决于本地 GPU',
      },
    ],
  },
  {
    key: 'data_vector',
    canonicalKey: 'data_storage',
    aliases: ['data_storage', 'data_layer', 'storage', 'database'],
    title: '3. 关系数据与向量检索存储方案',
    category: '数据存储',
    whyItMatters: '影响混合检索延迟、多租户硬隔离（防串数据）以及知识库事务原子切版。',
    options: [
      {
        value: 'pg_pgvector',
        label: 'PostgreSQL 16 + pgvector 0.7（业务表 + 向量 + FTS 一库搞定）',
        stackTag: 'PG16 + pgvector',
        recommended: true,
        pros: '关系数据、BM25 全文、HNSW 向量与 tenant_id 行级隔离（RLS）同库强事务，运维只管 1 个库',
        tradeoff: '单表向量超 50 万或 QPS > 150 时 HNSW 内存占用攀升，需拆分独立向量库',
        implImpact: '单库 15 张核心表，embedding_chunks 同建 HNSW + GIN 索引，知识切版 1 个事务搞定',
        costHint: '运维复杂度最低',
        latencyHint: '混合检索 ~80ms P95',
      },
      {
        value: 'pg_qdrant',
        label: 'PostgreSQL 业务库 + 独立 Qdrant 向量引擎',
        stackTag: 'PG + Qdrant',
        pros: '百万级向量过滤性能极强，原生 payload tenant_id 索引过滤不掉召回，易横向分片',
        tradeoff: '多维护一套向量集群，知识库发布/回滚需处理 PG 与 Qdrant 跨库双写最终一致性',
        implImpact: '知识发布走 Outbox 事件异步双写 Qdrant，并增加版本校验对账任务',
        costHint: '多 1 套中间件成本',
        latencyHint: '向量检索 ~25ms P95',
      },
      {
        value: 'mysql_es',
        label: 'MySQL 8 + Elasticsearch 8（贴合传统大厂存量栈）',
        stackTag: 'MySQL + ES8',
        pros: '与存量 ERP/电商 MySQL 团队无缝衔接，ES 原生中文 IK 分词 + 向量混合检索成熟',
        tradeoff: 'ES JVM 内存门槛高（起步 8G+），跨库同步与 Schema 变更较重',
        implImpact: 'MySQL 存交易/会话/审计，Binlog/Worker 同步文档至 ES dense_vector + BM25',
        costHint: '内存占用最高',
        latencyHint: '混合检索 ~50ms P95',
      },
    ],
  },
  {
    key: 'realtime_proto',
    canonicalKey: 'realtime_channel',
    aliases: ['realtime_channel', 'realtime_protocol', 'cache', 'queue'],
    title: '4. 实时流式问答与双工通信协议',
    category: '实时通信',
    whyItMatters: '影响流式打字机手感、弱网断线续传、坐席排队实时推送与网关连接扩展性。',
    options: [
      {
        value: 'sse_plus_ws',
        label: '客户侧 SSE（断线续传）+ 坐席工作台 WebSocket 双工',
        stackTag: 'SSE + WS',
        recommended: true,
        pros: '客户侧纯 HTTP/SSE 穿透企业防火墙极稳且天然支持 Last-Event-ID 续传；坐席侧 WS 低延迟双工',
        tradeoff: '需同时维护 SSE 与 WS 两套连接封装与心跳机制',
        implImpact: '客户窗 POST :stream + GET /events；坐席端 WS /ws/workbench；Redis 存 stream_offsets',
        costHint: '连接开销均衡',
        latencyHint: '首帧 ~12ms，断线续传无丢字',
      },
      {
        value: 'ws_unified',
        label: '全端统一 WebSocket 网关（客户 + 坐席一套协议）',
        stackTag: '全端 WebSocket',
        pros: '一套消息帧协议搞定流式 chunk、语音流、排队位次与人工接管，协议最统一',
        tradeoff: '弱网/移动端切后台易断连，需自研 seq 递增补齐与 ACK 去重，且 LB 需长连接粘性',
        implImpact: '单 Gateway 管理 client/agent 房间路由，强依赖 client_msg_id 幂等去重',
        costHint: '需关注长连接内存占用',
        latencyHint: '全双工 <15ms',
      },
    ],
  },
  {
    key: 'llm_strategy',
    canonicalKey: 'ai_provider',
    aliases: ['ai_provider', 'llm_gateway', 'rag_retrieval', 'ai_gateway', 'llm'],
    title: '5. 大模型路由与容灾降级策略',
    category: 'AI 与模型',
    whyItMatters: '决定 TTFT 首字延迟能否守住 <800ms、单会话成本红线（≤¥0.15）与厂商断服容灾。',
    options: [
      {
        value: 'cloud_multi_fallback',
        label: '公有云多供应商主备路由 + Redis 语义缓存（3 级熔断）',
        stackTag: '云主备 + 语义缓存',
        recommended: true,
        pros: '零 GPU 采购门槛，快模型扛首字（≤500ms），主挂自动粘性切备模型，缓存拦截 30%+ 重复问',
        tradeoff: '依赖公网出口稳定性，入模前必须强制过 PII 脱敏器防隐私外泄',
        implImpact: '内嵌 LLMGatewayService（主→备→纯FAQ 3 级降级 + 30s 探活回切 + 成本熔断）',
        costHint: '按量付费，单会话 ¥0.03~¥0.12',
        latencyHint: '缓存 180ms / 冷路径 740ms',
      },
      {
        value: 'hybrid_pii_local',
        label: '混合路由（敏感/高危走私有小模型，通用问答走云端）',
        stackTag: '混合云+本地路由',
        pros: '兼顾敏感数据不出域与云端旗舰模型推理上限，合规与效果平衡最佳',
        tradeoff: '需部署 1 台推理 GPU 节点（如 vLLM Qwen/DeepSeek）并维护路由分类器',
        implImpact: '网关层增加 SensitivityRouter，按租户合规标签分流本地 vLLM 或云端 Adapter',
        costHint: '固定 GPU 成本 + 少量云 API',
        latencyHint: '本地 300ms / 云端 650ms',
      },
      {
        value: 'private_vllm',
        label: '全私有化本地模型集群（vLLM / DeepSeek / Qwen）',
        stackTag: '全私有化 vLLM',
        pros: '100% 数据物理不出内网，无外部 API 限流与按 Token 波动风险',
        tradeoff: '前期 GPU 硬件投入高，并发峰值受显存吞吐限制，升级模型需运维发版',
        implImpact: 'LLMGateway 对接内网 OpenAI-Compatible vLLM 端点，Embedding 同步本地化',
        costHint: '高固定 GPU 投入，边际近 ¥0',
        latencyHint: '内网 ~350ms（视并发排队）',
      },
    ],
  },
  {
    key: 'p13_safety',
    canonicalKey: 'p13_safety',
    aliases: ['p13_safety'],
    title: '6. 对话内事务弹窗与资金安全级别（P13）',
    category: '交易与安全',
    whyItMatters: '决定确认支付、确认退款、实名核身、代客退款等写操作的安全边界与研发工作量。',
    options: [
      {
        value: 'full_p13_l2',
        label: '完整 P13 协议（L0/L1/L2 分级 + HMAC 验签 + 15min 倒计时 + 幂等锁）',
        stackTag: '完整 P13 L2 强安全',
        recommended: true,
        pros: '零 LLM 静默扣款风险，历史卡片永久防重入，一套通用弹窗引擎覆盖支付/退款/改址/核身',
        tradeoff: '后端需实现 action_intents 6 态机、Redis Nonce 防重放与双审表，增加约 3 人日',
        implImpact: '新增 p13-actions 独立高安全模块 + 前端 Schema 驱动 P13ActionModal + 强制写 audit_logs',
        costHint: '+3 人日研发，零资金事故',
        latencyHint: '验签 + 幂等校验 ~25ms',
      },
      {
        value: 'redirect_cashier',
        label: '轻量卡片跳转现有收银台 / 订单页（不内嵌 L2 扣款）',
        stackTag: '卡片跳转收银台',
        pros: '复用现有成熟收银台与风控，客服侧零资金合规负担，MVP 上线最快',
        tradeoff: '用户需跳出聊天窗完成支付/退款再切回，沉浸式体验略打折扣',
        implImpact: '仅生成带时效的签名跳转链接卡片（L1），回调通过 Webhook 同步结果回会话流',
        costHint: '开发最快（1 人日）',
        latencyHint: '生成链接 <15ms',
      },
    ],
  },
]

export type ArchitectureChoicesMap = Partial<Record<ArchitectureDecisionDef['key'] | CanonicalArchDecisionKey, string>>

export function defaultArchitectureChoices(): Record<ArchitectureDecisionDef['key'], string> {
  const out = {} as Record<ArchitectureDecisionDef['key'], string>
  for (const d of ARCH_DECISION_CATALOG) {
    out[d.key] = (d.options.find(o => o.recommended) ?? d.options[0]).value
  }
  return out
}

function resolveChoiceValue(def: ArchitectureDecisionDef, choices?: Record<string, string | undefined> | null): string | undefined {
  if (!choices) return undefined
  if (choices[def.canonicalKey]) return choices[def.canonicalKey]
  if (choices[def.key]) return choices[def.key]
  for (const alias of def.aliases ?? []) {
    if (choices[alias]) return choices[alias]
  }
  return undefined
}

export function formatArchitectureChoicesPrompt(choices?: ArchitectureChoicesMap | Record<string, string> | null): string {
  const defaults = defaultArchitectureChoices()
  const lines: string[] = ['【负责人已拍板锁定的 6 项核心架构选型（必须 100% 严格遵循，严禁私自更换语言/部署/存储/协议！）】']
  for (const def of ARCH_DECISION_CATALOG) {
    const val = resolveChoiceValue(def, choices as Record<string, string | undefined> | null) ?? defaults[def.key]
    const picked = def.options.find(o => o.value === val) ?? def.options[0]
    lines.push(`- **${def.title} (${def.canonicalKey})**：已选【${picked.label}】`)
    lines.push(`  · 实现约束：${picked.implImpact}（延迟：${picked.latencyHint} · 成本/代价：${picked.costHint}；注意规避：${picked.tradeoff}）`)
  }
  return lines.join('\n')
}

export type ProjectArchitectureProfile = {
  projectId: string
  scaleTier: ScaleTier
  qpsHint: string
  deployMode: DeployMode
  specialists: SpecialistDef[]
  archChoices?: Record<string, string>
  adrSummary: string
  updatedAt: string | null
  autoComposed?: boolean
}

type PrimitiveSpec = {
  code: Exclude<SpecialistDef['code'], 'CUSTOM'>
  name: string
  icon: string
  triggerRegex: RegExp
  summary: string
  redTeamChecklist: string[]
  vaultQuery: string
}

export const ORTHOGONAL_PRIMITIVES: PrimitiveSpec[] = [
  {
    code: 'P1',
    name: '主数据、组织与多租户专家',
    icon: '🧱',
    triggerRegex: /sku|spu|商品|仓库|门店|poi|租户|tenant|erp|进销存|组织|通讯录|saas|后台|主数据|crm/gi,
    summary: '把关实体边界、历史快照隔离、组织树查询与多租户硬隔离',
    redTeamChecklist: [
      '修改主数据（价格/规格/组织）时，历史订单与报表快照是否会被污染？',
      '所有 SQL 查询与向量检索是否在 DAO/网关层硬注入 tenant_id，防跨租户越权？',
    ],
    vaultQuery: 'P1 主数据 多租户',
  },
  {
    code: 'P2',
    name: '交易、库存与履约状态机专家',
    icon: '📦',
    triggerRegex: /下单|订单|库存|选座|抢票|秒杀|拆单|履约|退货|售后|ota|酒店|机票|票务|预约|核销|商城|电商/gi,
    summary: '把关正逆向订单状态机、热点库存防超卖、多仓拆单与 409 局部冲突',
    redTeamChecklist: [
      '热点商品/座位高并发写是否用原子条件更新/分桶预占防超卖？超时锁如何幂等回收？',
      '正向履约与逆向退款/部分退货/拆单并发发生时，状态机有无孤岛或非法跳转？',
    ],
    vaultQuery: 'P2 交易闭环 库存预占 状态机',
  },
  {
    code: 'P3',
    name: '支付、复式账务与资金清分专家',
    icon: '💳',
    triggerRegex: /支付|确认支付|退款|确认退款|代客退款|账务|清分|分账|结算|对账|国补|补贴|虚拟币|打赏|充值|订阅|计费|金融|信贷|红包|扣款/gi,
    summary: '把关分整数金额精度、异步回调幂等、晚到支付补偿、复式流水与补贴回滚',
    redTeamChecklist: [
      '支付/退款确认弹窗重复提交或异步回调晚到乱序，如何靠幂等键与状态机锁保证零重复扣款/退款？',
      '部分退款、自动解决按次计费回冲或补贴资格回滚时，账务流水会不会算差 1 分或产生孤岛态？',
    ],
    vaultQuery: 'P3 支付清分 复式账本 退款回滚 P13 确认支付',
  },
  {
    code: 'P4',
    name: '营销、权益、定价与增长实验专家',
    icon: '🎯',
    triggerRegex: /优惠券|满减|拼团|补贴|国补|价保|会员|积分|动态调价|溢价|裂变|营销|大促|ab测试|转化|增长/gi,
    summary: '把关优惠叠加互斥优先级、最低底价熔断、价保冲突与动态定价锁价',
    redTeamChecklist: [
      '多重优惠/券/补贴/价保叠加时，有没有穿底价被撸羊毛或退货不回收赠品漏洞？',
      '前端展示价与后端结算价不一致（动态调价或加购增值服务使补贴失效）如何透明解释？',
    ],
    vaultQuery: 'P4 营销权益 优惠互斥 价保',
  },
  {
    code: 'P5',
    name: '时空 LBS、轨迹与双边调度专家',
    icon: '🗺️',
    triggerRegex: /滴滴|打车|网约车|外卖|配送|骑手|lbs|定位|附近的人|地图|轨迹|派单|调度|围栏|前置仓|eta|同城/gi,
    summary: '把关 GeoHash/H3 空间索引、轨迹降噪绑路、双边批撮合派单与拒单改派',
    redTeamChecklist: [
      '高峰高频 GPS 轨迹上报是否与交易主库隔离？隧道/弱网定位漂移如何防计费与 ETA 失真？',
      '双边派单/抢单撞车与司机拒单如何保证绝不漏单、绝不重派？',
    ],
    vaultQuery: 'P5 LBS 派单调度 地理围栏',
  },
  {
    code: 'P6',
    name: '实时通信（IM / RTC）与长连接专家',
    icon: '💬',
    triggerRegex: /im|客服|会话|聊天|私聊|群聊|消息|直播间|弹幕|连麦|音视频|rtc|websocket|sse|长连接|流式|推送|排队|转人工|语音|asr|坐席|iot|mqtt/gi,
    summary: '把关无状态长连接/SSE 网关、弱网重连 seq 补齐去重、语音流与客户↔坐席实时双工同步',
    redTeamChecklist: [
      '弱网断连重连期间，流式输出中断、消息丢失乱序或客户端重复提交（无 client_msg_id）怎么兜底？',
      '客户转人工排队、坐席接入双工推送与多端状态同步，如何避免脑裂、重复接单与连接风暴？',
    ],
    vaultQuery: 'P6 IM RTC WebSocket SSE 长连接',
  },
  {
    code: 'P7',
    name: '内容流、搜索推荐与富媒体分发专家',
    icon: '🎬',
    triggerRegex: /短视频|视频|直播|信息流|feed|推荐|种草|笔记|小红书|抖音|快手|b站|社区|内容|ugc|搜索排序|音频|音乐/gi,
    summary: '把关多路召回重排、分片直传转码、CDN 首帧 <400ms 与 UGC 审核前置',
    redTeamChecklist: [
      'UGC 内容是否严格先过机审/抽帧审核再入公域推荐与搜索池？',
      '大文件直传与多码率 CDN 带宽成本、以及冷启动防马太效应如何设计？',
    ],
    vaultQuery: 'P7 Feed流 搜索推荐 短视频',
  },
  {
    code: 'P8',
    name: '协同办公（CRDT）与审批工作流专家',
    icon: '📑',
    triggerRegex: /飞书|钉钉|协同|文档|多维表格|审批|双重审批|工作流|bpm|oa|低代码|表单引擎|会签|流转|工单|质检/gi,
    summary: '把关多人并发冲突合并（CRDT/乐观锁）、工单 SLA 升级流转、版本化 DAG 审批与在途单保护',
    redTeamChecklist: [
      '工单升级/代客退款双重审批或修改审批模板时，审批人离线或换岗会不会导致在途单卡死？',
      '多人并发编辑知识库或抢占同一会话时，如何用乐观锁/租约杜绝静默覆盖（Last-Write-Wins）？',
    ],
    vaultQuery: 'P8 协同编辑 审批流 工单 SLA',
  },
  {
    code: 'P9',
    name: 'AI / RAG 与评测治理专家',
    icon: '🤖',
    triggerRegex: /ai|大模型|llm|rag|客服|知识库|agent|智能体|copilot|对话|问答|prompt|模型路由|幻觉|向量/gi,
    summary: '把关同步快路径 <800ms TTFT、RAG 检索八招、粘性 Fallback 与 L6 发布门禁',
    redTeamChecklist: [
      '把同步主路径每一跳耗时（网关+缓存/改写+混合检索+精排+首字）加起来，真的 <800ms TTFT 吗？',
      '模型幻觉编造承诺、跨租户向量检索泄露、或写操作工具调用超时如何硬拦截与兜底？',
    ],
    vaultQuery: 'P9 AI架构 RAG 多模型路由 评测门禁',
  },
  {
    code: 'P10',
    name: '风控安全、合规与 SRE 容灾专家',
    icon: '🛡️',
    triggerRegex: /风控|黑号|黄牛|作弊|安全|权限|rbac|合规|脱敏|pii|审核|监控|可观测|容灾|降级|熔断|审计|隐私|医疗|行中安全/gi,
    summary: '把关黑号/黄牛三层风控、RBAC 防水平越权、PII 脱敏、trace-id 回放与 FinOps 成本',
    redTeamChecklist: [
      '批量小号/同地址/代理 IP/脚本刷单或 Prompt 注入攻击时，三层风控与误杀申诉如何闭环？',
      '普通用户/坐席篡改 ID 是否存在水平越权（IDOR）？线上异常能否靠 trace-id 与熔断开关 5 分钟止血？',
    ],
    vaultQuery: 'P10 风控 安全合规 RBAC SRE',
  },
  {
    code: 'P11',
    name: '前端交互与多端状态架构专家',
    icon: '🖥️',
    triggerRegex: /弹窗|action_modal|三端|工作台|语音|asr|富媒体|草稿|快捷键|前端|微交互|确认支付|确认退款|抽屉|csp/gi,
    summary: '把关 Schema 驱动通用确认弹窗引擎（P13）、三端状态同步、SSE 流式中断与弱网草稿暂存',
    redTeamChecklist: [
      '对话流中历史 L2 确认支付/退款卡片若超时或已完成，前端状态机如何防止二次点击误提交？',
      '流式打字机中断、语音采集拒权/超时、弱网断连草稿暂存与多端 CSP 安全如何统一收口？',
    ],
    vaultQuery: 'P13 对话式事务动作 确认弹窗 前端状态架构',
  },
  {
    code: 'P12',
    name: '数据建模、存储引擎与演化架构专家',
    icon: '🗄️',
    triggerRegex: /数据|数据库|sql|ddl|pgvector|向量|索引|多租户|审计|schema|存储|知识库|迁移|冷热|备份|主数据/gi,
    summary: '把关 DDD 限界上下文 1:1 物理 ER/DDL 映射、混合检索索引、多租户硬隔离与零停机迁移',
    redTeamChecklist: [
      '所有核心表是否强制带 tenant_id 复合唯一键与索引？向量索引过滤是否会产生跨租户泄露或召回骤降？',
      '核心实体（会话/消息/ActionIntent/工单/审计日志）的 DDL 约束、状态枚举与冷热归档如何设计？',
    ],
    vaultQuery: 'P12 数据建模 DDL pgvector 多租户存储',
  },
]

export type ArchitectureQualityReport = {
  totalScore: number
  grade: 'A' | 'B' | 'C'
  dimensions: { key: string; label: string; score: number; max: number; note: string }[]
  deductions: string[]
}

export function computeArchitectureQualityScore(opts: {
  adrContent: string
  hasPanorama: boolean
  panoramaHtml?: string
  projectName?: string
  v1Capabilities?: { code: string; title: string; risk_level: string; dimension: string }[]
  boundedContextIds?: string[]
  profile?: DomainProfileFlags
}): ArchitectureQualityReport {
  const txt = String(opts.adrContent ?? '')
  const pano = String(opts.panoramaHtml ?? '')
  const profile = opts.profile ?? {}
  const hasFrontend = profile.hasFrontend !== false
  const hasStatefulTx = profile.hasStatefulTx !== false
  const hasAi = profile.hasAi !== false
  const deductions: string[] = []
  const dims: ArchitectureQualityReport['dimensions'] = []

  // 1. 技术栈统一性与无串台污染 (15)
  let s1 = 0
  const hasStackTable = /技术栈|技术选型|语言|数据库|PostgreSQL|Postgres|SQLite|MySQL|Redis|TypeScript|Node\.js|Go|Rust|Cargo|Python|FastAPI|Gin|CLI|gRPC/i.test(txt)
  if (hasStackTable) s1 += 10
  else deductions.push('缺少明确的技术栈定标表（运行语言/存储/网关或命令行运行时）')
  const polluted = /bench-vault\/|Bench Vault\s*·\s*多租户/i.test(txt + '\n' + pano) && !/bench-vault/i.test(opts.projectName ?? '')
  if (!polluted) s1 += 5
  else deductions.push('架构文档或全景图存在「Bench Vault」名称串台污染，请清除并替换为真实项目名')
  dims.push({ key: 'stack', label: '技术栈定标与洁净度', score: s1, max: 15, note: polluted ? '存在名称串台' : (hasStackTable ? '栈定标清晰' : '待补技术栈表') })

  // 2. 红队质询闭环与规模感知 ADR (20)
  let s2 = 0
  const adrCount = (txt.match(/ADR-0*\d+/g) ?? []).length
  if (adrCount >= 5) s2 += 12
  else if (adrCount >= 2) s2 += 7
  else deductions.push('ADR 决策记录不足（建议 ≥5 条，明确放弃的重方案与升档阈值）')
  if (/升档|触发阈值|scale|threshold|tradeoff/i.test(txt) && /采纳|延后|adopt|reject|defer/i.test(txt)) s2 += 8
  else deductions.push('缺少红队逐条回应表或量化升档触发阈值')
  dims.push({ key: 'adr', label: '红队闭环与规模 ADR', score: s2, max: 20, note: `${adrCount} 条 ADR 引用` })

  // 3. DDD 1:1 映射与数据/结构模型契约 (20)
  let s3 = 0
  const hasDdl = /CREATE TABLE/i.test(txt)
  const hasTypedModel = !hasStatefulTx && /\b(?:type|struct|interface|Schema|CREATE TABLE|migration|JSON Schema|Protobuf|CLI flags)\b/i.test(txt)
  if (hasDdl || hasTypedModel) s3 += 10
  else deductions.push(hasStatefulTx ? '缺少核心表 SQL DDL（CREATE TABLE / 主外键 / 复合唯一索引 / tenant_id）' : '缺少核心数据/类型 Schema 契约（SQL DDL / Struct / Interface / JSON Schema）')
  const bcs = opts.boundedContextIds ?? []
  const bcHits = bcs.filter(id => txt.includes(id)).length
  if (!bcs.length || bcHits >= Math.ceil(bcs.length * 0.8)) s3 += 10
  else {
    s3 += Math.round((bcHits / bcs.length) * 10)
    deductions.push(`DDD 限界上下文映射不完整（仅覆盖 ${bcHits}/${bcs.length} 个 BC）`)
  }
  dims.push({ key: 'ddl', label: hasStatefulTx ? 'DDD 映射与 SQL DDL' : 'DDD 映射与数据 Schema', score: s3, max: 20, note: hasDdl ? `含 DDL · BC ${bcHits}/${bcs.length || '-'}` : hasTypedModel ? `含类型契约 · BC ${bcHits}/${bcs.length || '-'}` : '缺少模型契约' })

  // 4. 接口契约与 Mermaid 核心链路图 (15)
  let s4 = 0
  const apiHits = (txt.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/api\/|WebSocket|SSE|gRPC|CLI\s+command|\$[a-z0-9_-]+\s+--/gi) ?? []).length
  if (apiHits >= 4) s4 += 8
  else if (apiHits >= 1) s4 += 4
  else deductions.push(hasFrontend ? '缺少具体 REST API 路径与 SSE/WebSocket 双工事件契约' : '缺少具体 API / RPC / CLI 命令接口契约')
  const diagRe = hasFrontend ? /```mermaid[\s\S]*?sequenceDiagram/gi : /```mermaid[\s\S]*?(?:sequenceDiagram|flowchart|stateDiagram|graph\s)/gi
  const seqCount = (txt.match(diagRe) ?? []).length
  if (seqCount >= 2) s4 += 7
  else if (seqCount === 1) s4 += 4
  else deductions.push('缺少核心链路 Mermaid 图（建议 ≥2 张，覆盖主路径与异常分支）')
  dims.push({ key: 'api_seq', label: '接口契约与链路时序图', score: s4, max: 15, note: `${apiHits} 处接口 · ${seqCount} 张架构图` })

  // 5. 事务/韧性安全、性能预算与范围纪律 (15)
  let s5 = 0
  const hasLatency = /\b\d+\s*(?:ms|s)\b|p95|p99|throughput/i.test(txt) && /TTFT|延迟|性能|吞吐|budget|latency|timeout/i.test(txt)
  if (hasLatency) s5 += 5
  else deductions.push('缺少量化延迟或吞吐性能预算（ms/P95/timeout）')
  const hasSafety = hasStatefulTx
    ? /ActionIntent|idempotency_key|completed_locked/i.test(txt)
    : /idempoten|retry|backoff|graceful|timeout|exit\s*code|rate[_-]?limit|circuit|fail[_-]?fast/i.test(txt)
  if (hasSafety) s5 += 5
  else deductions.push(hasStatefulTx ? '缺少 P13 ActionIntent 挂起状态机与幂等防重契约' : '缺少失败重试、超时熔断、优雅退出或幂等保护策略')
  const cutV1Illegally = hasAi
    ? /语音\s*ASR.*全部\s*Non-Goal|ADR-0*\d+.*语音.*延后.*Non-Goal/i.test(txt)
    : /ADR-0*\d+.*V1核心.*全部\s*Non-Goal/i.test(txt)
  if (!cutV1Illegally) s5 += 5
  else deductions.push('架构文档擅自将 Stage 1 已锁定的 V1 能力砍为 Non-Goal V2，需给出 MVP 轻量实现方案')
  dims.push({ key: 'safety', label: hasStatefulTx ? '延迟账本与 P13 事务安全' : '性能预算与韧性边界', score: s5, max: 15, note: hasLatency && hasSafety ? '预算与安全完备' : '待补预算/安全边界' })

  // 6. 可视化交互架构全景图质量 (15；非前端/CLI 项目可使用文本内富 Mermaid 拓扑代替浏览器全景 HTML)
  let s6 = 0
  if (opts.hasPanorama) {
    s6 += 8
    const richPano = pano.length >= 22000 && /\/api\/|CREATE TABLE|ADR-0|BC-0/i.test(pano)
    if (richPano) s6 += 7
    else {
      s6 += 3
      deductions.push('5 层架构全景图钻取抽屉信息偏简略，建议补充真实 API 路径、表名与 ADR 映射')
    }
  } else if (!hasFrontend && /```mermaid[\s\S]*?(?:flowchart|graph|sequenceDiagram)/i.test(txt) && txt.length >= 400) {
    s6 += 15
  } else {
    deductions.push(hasFrontend ? '尚未生成 5 层可点击钻取商用架构全景图' : '缺少可审计系统拓扑图（Mermaid flowchart/sequenceDiagram）')
  }
  dims.push({ key: 'pano', label: hasFrontend ? '5 层商用交互全景图' : '系统组件拓扑图', score: s6, max: 15, note: opts.hasPanorama ? `${Math.round(pano.length / 1024)} KB` : (!hasFrontend && s6 === 15 ? '内联拓扑图' : '未生成') })

  const totalScore = dims.reduce((a, d) => a + d.score, 0)
  const grade: 'A' | 'B' | 'C' = totalScore >= 85 ? 'A' : totalScore >= 70 ? 'B' : 'C'
  return { totalScore, grade, dimensions: dims, deductions }
}

export const SCALE_TIER_META: Record<ScaleTier, { label: string; qpsDefault: string; rules: string }> = {
  mvp: {
    label: 'MVP 轻量验证（0–1 首版）',
    qpsDefault: '≤ 50 QPS · 单机/轻量部署',
    rules: '严禁在 P0 过度设计 K8s / Kafka / Milvus / ES 集群！优先单仓单体 + SQLite/单 Postgres + 内存队列，但在 DAO/Adapter 接口层预留清晰抽象，明确写清触发升档到成长商用版的量化阈值（如 QPS>200 或日活>1万）。',
  },
  growth: {
    label: '成长商用 SaaS（商业交付）',
    qpsDefault: '50–1,000 QPS · 主从/缓存/异步解耦',
    rules: '核心交易与对话主路径采用 Postgres/MySQL + Redis（缓存/预占/语义缓存）+ 轻量异步队列分离；强制租户硬隔离、降级熔断、离线评测门禁与可观测 trace-id，平衡研发效率与商业 SLA（99.9%）。',
  },
  enterprise: {
    label: '高并发企业级（多活/私有化）',
    qpsDefault: '1,000–50,000+ QPS · 多可用区/分片',
    rules: '强制快慢路径物理隔离、多可用区容灾、分桶/分片存储、独立网关与 Kafka 事件总线、混合向量/ES 独立集群、10s 探活熔断、1%→100% 灰度门禁、三维成本 FinOps 下钻与私有化交付包。',
  },
}

export function composeSpecialistsForGoal(goal: string, scaleTier: ScaleTier = 'growth', maxSpecialists = 5): SpecialistDef[] {
  const text = String(goal || '')
  const limit = Math.max(2, Math.min(6, maxSpecialists))
  const scored = ORTHOGONAL_PRIMITIVES.map(p => {
    const matches = [...text.matchAll(p.triggerRegex)]
    const uniq = new Set(matches.map(m => m[0].toLowerCase()))
    let score = uniq.size * 10 + matches.length * 2
    if (p.code === 'P10') score += scaleTier === 'enterprise' ? 12 : scaleTier === 'growth' ? 8 : 5
    if (p.code === 'P12' && /数据|多租户|知识库|审计|系统|平台/.test(text)) score += 6
    if (p.code === 'P11' && /弹窗|工作台|三端|语音|交互|前端/.test(text)) score += 6
    return { p, score, matchedTerms: [...uniq] }
  }).sort((a, b) => b.score - a.score)

  const picked = scored.filter(x => x.score > 0).slice(0, limit)
  for (const fallback of ['P12', 'P10', 'P1'] as const) {
    if (picked.length >= 3) break
    if (!picked.some(x => x.p.code === fallback)) {
      const found = scored.find(x => x.p.code === fallback)
      if (found) picked.push(found)
    }
  }

  return picked.map(({ p, matchedTerms }) => ({
    id: `spec-${p.code.toLowerCase()}`,
    code: p.code,
    name: p.name,
    icon: p.icon,
    focus: matchedTerms.length ? `命中特征（${matchedTerms.slice(0, 4).join('、')}）· ${p.summary}` : p.summary,
    redTeamChecklist: p.redTeamChecklist,
    vaultQuery: p.vaultQuery,
  }))
}

export function formatScaleProfilePrompt(profile: ProjectArchitectureProfile): string {
  const meta = SCALE_TIER_META[profile.scaleTier] ?? SCALE_TIER_META.growth
  const deployLabels: Record<DeployMode, string> = {
    saas: 'SaaS 多租户云服务',
    self_hosted: '私有化独立部署',
    hybrid: 'SaaS 多租户 / 私有化双形态',
  }
  const specLines = (profile.specialists ?? []).map(s =>
    `  - ${s.icon} ${s.name} [${s.code}]：${s.focus}`
  ).join('\n')
  return [
    '【项目规模画像与动态领域专家团（Scale Profile & Dynamic Specialists · 必须严格遵守）】',
    `- 目标规模档位：${meta.label}（${profile.qpsHint || meta.qpsDefault}）`,
    `- 部署形态：${deployLabels[profile.deployMode] ?? deployLabels.saas}`,
    `- 规模取舍红线（ADR 准则）：${meta.rules}`,
    specLines ? `- 本项目特邀领域专家视角：\n${specLines}` : '',
  ].filter(Boolean).join('\n')
}

// Gate 1 Product Advisory Board (strictly separated from Gate 2 Architecture P1-P10 Red-Team)
const INDUSTRY_PRODUCT_PROFILES: { label: string; regex: RegExp; vaultQuery: string; hiddenLoops: string }[] = [
  {
    label: '企业级 AI 客服与工单 SaaS',
    regex: /客服|坐席|工单|rag|知识库|转人工|copilot|intercom|zendesk|智齿/i,
    vaultQuery: 'Intercom Fin 智能客服 转人工 坐席工作台',
    hiddenLoops: '冷启动无知识库怎么跑？用户发截图/订单号/情绪失控怎么处理？AI 拦截率升高是否伤及 CSAT？跨部门工单扯皮谁背 SLA？',
  },
  {
    label: '电商交易、补贴与履约零售',
    regex: /电商|商城|下单|国补|补贴|券|拼团|抢票|票务|大麦|零售|sku|外卖/i,
    vaultQuery: '京东 国补 电商交易 售后退款 价保',
    hiddenLoops: '凑单退一件怎么回算补贴/券？拆单部分退货与价保冲突怎么给用户解释？大促缺货/假货客诉如何兜底？',
  },
  {
    label: '出行、本地生活与双边撮合',
    regex: /打车|网约车|滴滴|骑手|配送|同城|酒店|机票|ota|到店|预约/i,
    vaultQuery: '双边派单 司乘规则 取消判责 履约赔付',
    hiddenLoops: '高峰加价/长时间无应答怎么安抚？司乘/商骑双方爽约怎么公平判责与申诉？',
  },
  {
    label: '社交、社区与内容消费',
    regex: /社交|陌陌|直播|短视频|社区|笔记|小红书|种草|ugc|交友|群聊/i,
    vaultQuery: '社区冷启动 破冰留存 UGC 审核 创作者激励',
    hiddenLoops: '新用户首日冷启动破冰链路在哪？骚扰/低质搬运如何治理且不误杀正常创作者？',
  },
]

export function composeProductSpecialistsForGoal(goal: string): SpecialistDef[] {
  const text = String(goal || '')
  const matched = INDUSTRY_PRODUCT_PROFILES.find(ind => ind.regex.test(text))
  const industryLabel = matched?.label ?? '商业 SaaS / 互联网产品'
  const vaultQuery = matched?.vaultQuery ?? '竞品深度拆解 商业闭环 MVP'
  const hiddenLoops = matched?.hiddenLoops ?? '新客冷启动首日体验、异常客诉逆向闭环与高频角色的日常认知负荷'

  return [
    {
      id: 'prod-domain',
      code: 'PROD-DOMAIN',
      name: `行业领域业务专家（${industryLabel}）`,
      icon: '🎯',
      focus: `对标行业头部实战拆解，专查隐藏业务闭环与行业潜规则：${hiddenLoops}`,
      redTeamChecklist: [
        `结合 ${industryLabel} 行业真实案例，PRD 是否漏掉了冷启动、逆向售后/申诉或跨角色扯皮等隐藏闭环？`,
        '对比行业标杆，我们的核心差异化价值到底在哪里，而不是把竞品功能机械抄一遍？',
      ],
      vaultQuery,
    },
    {
      id: 'prod-biz',
      code: 'PROD-BIZ',
      name: '商业化与指标专家',
      icon: '💰',
      focus: '把关付费包装/定价模型、单位经济 ROI（含 LLM/人力成本）与北极星指标防刷（Goodhart 陷阱）',
      redTeamChecklist: [
        '商业模式（按坐席/按解决量/私有化版本切分）与当前功能范围是否自洽？LLM 成本与客户 ROI 算得过账吗？',
        '核心指标是否存在 Goodhart 陷阱（如为了拉高 AI 拦截率/采纳率导致敷衍回复、激怒客户拉低 CSAT）？',
      ],
      vaultQuery: 'SaaS 定价 商业指标 护栏指标',
    },
    {
      id: 'prod-scope',
      code: 'PROD-SCOPE',
      name: '场景体验与范围克制专家（JTBD）',
      icon: '✂️',
      focus: '把关一线真实操作心智、高峰认知过载，挥舞 MVP 砍刀明确「V1 必做 / V1 砍掉 / V2 延期」',
      redTeamChecklist: [
        'V1 需求是否贪大求全（多渠道/重后台一次全铺）？请直接给出可执行的「V1 砍刀清单」，保住首版核心闭环！',
        '一线高频用户（坐席/消费者/管理员）在冷启动、高峰同时处理多任务、弱网/移动端下的最大体验卡点是什么？',
      ],
      vaultQuery: 'Linear 产品克制 MVP 范围收敛 JTBD',
    },
    {
      id: 'prod-policy',
      code: 'PROD-POLICY',
      name: '业务规则与政策边界专家',
      icon: '⚖️',
      focus: '把关产品侧规则、SLA 升级责任人、赔付/退款口径、隐私知情同意与误判申诉体验（不涉底层代码）',
      redTeamChecklist: [
        '跨角色/跨部门流转（如转人工、跨部门工单升级）时，超时责任归属、赔付/兜底口径和用户安抚话术是否写清？',
        '高敏感数据展示、客户隐私授权与风控误杀后的自助申诉产品流程是否闭环？',
      ],
      vaultQuery: '业务规则 政策边界 SLA 申诉体验',
    },
  ]
}

export type ArchFlowNode = {
  id: string
  lane: string
  title: string
  subtitle?: string
  kind?: string
  linkedQuestion?: string
  processGroup?: string
  trustZone?: 'public' | 'dmz' | 'vpc' | 'external'
  latencyMs?: number
  codeDir?: string
  apis?: string[]
  tables?: string[]
  capabilities?: string[]
  fallbackNote?: string
}

export type ArchFlowEdge = {
  from: string
  to: string
  kind?: string
  label?: string
  latencyMs?: number
}

export type ArchFlowProcessGroup = {
  id: string
  label: string
  runtime?: string
  note?: string
}

export type ArchFlowSpec = {
  slaTargetMs?: number
  processGroups?: ArchFlowProcessGroup[]
  lanes?: { id: string; name: string; sub?: string }[]
  nodes?: ArchFlowNode[]
  edges?: ArchFlowEdge[]
  legend?: { kind: string; label: string }[]
}

export type ArchFlowCoverageReport = {
  totalV1: number
  coveredCount: number
  coveragePct: number
  covered: { code: string; title: string; nodeIds: string[] }[]
  uncovered: { code: string; title: string; portal: string; risk_level: string }[]
  orphanNodes: { id: string; title: string; lane: string; reason: string }[]
  latency: {
    slaTargetMs: number
    syncTotalMs: number
    overBudget: boolean
    syncNodeCount: number
  }
}

export function computeArchFlowCoverage(
  masterFlow: ArchFlowSpec | null | undefined,
  capabilities: { code: string; title: string; description?: string; portal?: string; risk_level?: string; tier?: string }[],
): ArchFlowCoverageReport {
  const nodes = Array.isArray(masterFlow?.nodes) ? masterFlow.nodes : []
  const edges = Array.isArray(masterFlow?.edges) ? masterFlow.edges : []
  const v1 = (capabilities ?? []).filter(c => !c.tier || c.tier === 'v1_must')

  const capToNodes = new Map<string, Set<string>>()
  const nodeHitCaps = new Map<string, Set<string>>()
  const v1CodeSet = new Set(v1.map(c => c.code.toUpperCase()))

  // 1. Explicit capability code mapping (Architecture Graph Spec v2)
  let explicitCount = 0
  for (const n of nodes) {
    const caps = Array.isArray(n.capabilities) ? n.capabilities : []
    for (const rawCode of caps) {
      const code = String(rawCode || '').toUpperCase().trim()
      if (!code || !v1CodeSet.has(code)) continue
      explicitCount++
      if (!capToNodes.has(code)) capToNodes.set(code, new Set())
      capToNodes.get(code)!.add(n.id)
      if (!nodeHitCaps.has(n.id)) nodeHitCaps.set(n.id, new Set())
      nodeHitCaps.get(n.id)!.add(code)
    }
  }

  // 2. Graceful keyword fallback for older v0.31 sessions without explicit node.capabilities
  if (explicitCount === 0 && v1.length > 0 && nodes.length > 0) {
    const tokenize = (s: string) =>
      (String(s || '').toLowerCase().match(/[\u4e00-\u9fa5]{2,4}|[a-z0-9]{3,}/g) ?? [])
        .filter(w => !['系统', '模块', '功能', '管理', '支持', '服务', '数据', '能力', '用户'].includes(w))
    const nodeTokens = nodes.map(n => ({
      id: n.id,
      hay: `${n.title} ${n.subtitle || ''} ${n.codeDir || ''} ${(n.apis || []).join(' ')}`.toLowerCase(),
    }))
    for (const c of v1) {
      const toks = tokenize(`${c.title} ${c.description || ''}`)
      for (const nt of nodeTokens) {
        if (toks.some(t => nt.hay.includes(t))) {
          const code = c.code.toUpperCase()
          if (!capToNodes.has(code)) capToNodes.set(code, new Set())
          capToNodes.get(code)!.add(nt.id)
          if (!nodeHitCaps.has(nt.id)) nodeHitCaps.set(nt.id, new Set())
          nodeHitCaps.get(nt.id)!.add(code)
        }
      }
    }
  }

  const covered: ArchFlowCoverageReport['covered'] = []
  const uncovered: ArchFlowCoverageReport['uncovered'] = []
  for (const c of v1) {
    const hits = [...(capToNodes.get(c.code.toUpperCase()) ?? [])]
    if (hits.length > 0) {
      covered.push({ code: c.code, title: c.title, nodeIds: hits })
    } else {
      uncovered.push({
        code: c.code,
        title: c.title,
        portal: String(c.portal || ''),
        risk_level: String(c.risk_level || 'L0'),
      })
    }
  }

  // Orphan node check: L3 business/domain nodes with 0 mapped capabilities (when V1 capabilities exist)
  const orphanNodes: ArchFlowCoverageReport['orphanNodes'] = []
  if (v1.length > 0) {
    for (const n of nodes) {
      if (String(n.lane || '').toUpperCase() !== 'L3') continue
      const hits = nodeHitCaps.get(n.id)
      if (!hits || hits.size === 0) {
        orphanNodes.push({
          id: n.id,
          title: n.title,
          lane: n.lane,
          reason: '未绑定任何 Step 1 V1 必做能力，建议核查是否为过度设计或补全能力映射',
        })
      }
    }
  }

  // Latency budget calculation along sync path
  const syncNodeIds = new Set<string>()
  for (const ed of edges) {
    if (!ed.kind || ed.kind === 'sync') {
      syncNodeIds.add(ed.from)
      syncNodeIds.add(ed.to)
    }
  }
  let syncTotalMs = 0
  let syncNodeCount = 0
  for (const n of nodes) {
    if (syncNodeIds.has(n.id) && typeof n.latencyMs === 'number' && n.latencyMs > 0) {
      syncTotalMs += n.latencyMs
      syncNodeCount++
    }
  }
  const slaTargetMs = typeof masterFlow?.slaTargetMs === 'number' && masterFlow.slaTargetMs > 0 ? masterFlow.slaTargetMs : 800

  return {
    totalV1: v1.length,
    coveredCount: covered.length,
    coveragePct: v1.length > 0 ? Math.round((covered.length / v1.length) * 100) : 100,
    covered,
    uncovered,
    orphanNodes,
    latency: {
      slaTargetMs,
      syncTotalMs,
      overBudget: syncTotalMs > slaTargetMs,
      syncNodeCount,
    },
  }
}

export type ArchFlowDiffReport = {
  hasDiff: boolean
  addedNodes: { id: string; title: string; lane: string }[]
  removedNodes: { id: string; title: string; lane: string }[]
  changedNodes: { id: string; title: string; lane: string; changes: string[] }[]
  addedEdgesCount: number
  removedEdgesCount: number
}

export function computeArchFlowDiff(
  prevFlow: ArchFlowSpec | null | undefined,
  currFlow: ArchFlowSpec | null | undefined,
): ArchFlowDiffReport {
  const prevNodes = Array.isArray(prevFlow?.nodes) ? prevFlow.nodes : []
  const currNodes = Array.isArray(currFlow?.nodes) ? currFlow.nodes : []
  if (!prevNodes.length || !currNodes.length) {
    return { hasDiff: false, addedNodes: [], removedNodes: [], changedNodes: [], addedEdgesCount: 0, removedEdgesCount: 0 }
  }
  const norm = (s: string) => String(s || '').replace(/\s+/g, '').toLowerCase()
  const prevByKey = new Map<string, ArchFlowNode>()
  for (const n of prevNodes) prevByKey.set(`${n.lane}:${norm(n.title)}`, n)
  const currByKey = new Map<string, ArchFlowNode>()
  for (const n of currNodes) currByKey.set(`${n.lane}:${norm(n.title)}`, n)

  const addedNodes: ArchFlowDiffReport['addedNodes'] = []
  const removedNodes: ArchFlowDiffReport['removedNodes'] = []
  const changedNodes: ArchFlowDiffReport['changedNodes'] = []

  for (const [k, cn] of currByKey) {
    const pn = prevByKey.get(k)
    if (!pn) {
      addedNodes.push({ id: cn.id, title: cn.title, lane: cn.lane })
      continue
    }
    const changes: string[] = []
    if ((pn.subtitle || '') !== (cn.subtitle || '')) changes.push(`职责更新`)
    if ((pn.linkedQuestion || '') !== (cn.linkedQuestion || '')) changes.push(`关联选型变更`)
    if ((pn.processGroup || '') !== (cn.processGroup || '')) changes.push(`进程归属: ${pn.processGroup || '-'}→${cn.processGroup || '-'}`)
    if ((pn.trustZone || '') !== (cn.trustZone || '')) changes.push(`信任域变更`)
    if (typeof pn.latencyMs === 'number' && typeof cn.latencyMs === 'number' && pn.latencyMs !== cn.latencyMs) {
      changes.push(`延迟预算: ${pn.latencyMs}ms→${cn.latencyMs}ms`)
    }
    if (changes.length) changedNodes.push({ id: cn.id, title: cn.title, lane: cn.lane, changes })
  }
  for (const [k, pn] of prevByKey) {
    if (!currByKey.has(k)) removedNodes.push({ id: pn.id, title: pn.title, lane: pn.lane })
  }

  const edgeKey = (e: ArchFlowEdge) => `${e.from}->${e.to}:${e.kind || 'sync'}`
  const prevEdges = new Set((prevFlow?.edges ?? []).map(edgeKey))
  const currEdges = new Set((currFlow?.edges ?? []).map(edgeKey))
  let addedEdgesCount = 0
  let removedEdgesCount = 0
  for (const k of currEdges) if (!prevEdges.has(k)) addedEdgesCount++
  for (const k of prevEdges) if (!currEdges.has(k)) removedEdgesCount++

  const hasDiff = addedNodes.length > 0 || removedNodes.length > 0 || changedNodes.length > 0 || addedEdgesCount > 0 || removedEdgesCount > 0
  return { hasDiff, addedNodes, removedNodes, changedNodes, addedEdgesCount, removedEdgesCount }
}

export type ArchSlicePlanResult = {
  mode: 'arch_topology'
  totalSlices: number
  qaSummary: string
  milestones: import('./contracts.ts').MilestoneSpec[]
}

export function planSlicesFromArchitectureFlow(
  masterFlow: ArchFlowSpec | null | undefined,
  capabilities: { code: string; title: string; description?: string; portal?: string; risk_level?: string; tier?: string }[],
  features: { id: string; title: string; acceptance: string; module?: string; context?: string }[],
  opts: { repoId?: string; isZeroDep?: boolean } = {},
): ArchSlicePlanResult | null {
  const nodes = Array.isArray(masterFlow?.nodes) ? masterFlow!.nodes : []
  const edges = Array.isArray(masterFlow?.edges) ? masterFlow!.edges : []
  if (nodes.length < 3) return null

  const repoId = opts.repoId || 'app'
  const isZeroDep = opts.isZeroDep !== false
  const v1Caps = (capabilities ?? []).filter(c => !c.tier || c.tier === 'v1_must')
  const capByCode = new Map(v1Caps.map(c => [String(c.code || '').toUpperCase(), c]))

  const l4Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L4' && n.kind !== 'async')
  const l4AsyncNodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L4' && n.kind === 'async')
  const l2Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L2')
  const l3Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L3')
  const l1Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L1')

  // Topological rank inside L3: primary/upstream sync nodes before tx/risk/async/handoff downstream nodes
  const l3Ids = new Set(l3Nodes.map(n => n.id))
  const inDeg = new Map<string, number>()
  for (const n of l3Nodes) inDeg.set(n.id, 0)
  for (const ed of edges) {
    if (l3Ids.has(ed.from) && l3Ids.has(ed.to) && ed.from !== ed.to) {
      inDeg.set(ed.to, (inDeg.get(ed.to) ?? 0) + 1)
    }
  }
  const rankL3 = (n: ArchFlowNode) => {
    let score = (inDeg.get(n.id) ?? 0) * 10
    if (n.kind === 'tx' || n.kind === 'risk') score += 25
    if (n.kind === 'async') score += 35
    if (/转人工|交接|退款|支付|结算|评测|治理|回流|异步|对账/i.test(`${n.title} ${n.subtitle || ''}`)) score += 20
    return score
  }
  const sortedL3 = [...l3Nodes].sort((a, b) => rankL3(a) - rankL3(b))

  type RawBucket = {
    slug: string
    title: string
    nodes: ArchFlowNode[]
    isFinal?: boolean
  }
  const buckets: RawBucket[] = []

  // Bucket 1: L4 Storage Base + L2 Gateway & Security Guards
  const foundNodes = [...l4Nodes, ...l2Nodes]
  if (foundNodes.length > 0) {
    buckets.push({
      slug: 'foundation',
      title: '存储底座、网关鉴权与风控守卫层',
      nodes: foundNodes,
    })
  }

  // Bucket 2..K-1: Topologically ordered L3 Business Domain Slices
  if (sortedL3.length <= 2) {
    if (sortedL3.length > 0 || l4AsyncNodes.length > 0) {
      buckets.push({
        slug: 'domain-core',
        title: '核心业务域与状态机服务层',
        nodes: [...sortedL3, ...l4AsyncNodes],
      })
    }
  } else {
    const mid = Math.ceil(sortedL3.length / 2)
    const coreL3 = sortedL3.slice(0, mid)
    const txOrGovL3 = [...sortedL3.slice(mid), ...l4AsyncNodes]
    buckets.push({
      slug: 'domain-core',
      title: `核心主路径业务域（${coreL3.map(n => n.title).join(' / ').slice(0, 26)}）`,
      nodes: coreL3,
    })
    buckets.push({
      slug: 'domain-collab',
      title: `事务协同与治理业务域（${txOrGovL3.map(n => n.title).join(' / ').slice(0, 26)}）`,
      nodes: txOrGovL3,
    })
  }

  // Final Bucket K: L1 Touchpoints & Full-Stack E2E Integration
  buckets.push({
    slug: 'portal-e2e',
    title: `多端界面组装与全链路联调（${(l1Nodes.length ? l1Nodes : nodes.slice(0, 2)).map(n => n.title).join(' / ').slice(0, 28)}）`,
    nodes: l1Nodes.length ? l1Nodes : nodes.slice(0, 2),
    isFinal: true,
  })

  // Map F-01..F-N features across buckets by keyword/domain affinity (guaranteeing 100% feature assignment)
  const tokenize = (s: string) =>
    (String(s || '').toLowerCase().match(/[\u4e00-\u9fa5]{2,4}|[a-z0-9]{3,}/g) ?? [])
      .filter(w => !['系统', '模块', '功能', '支持', '用户', '服务', '数据', '必须', '返回'].includes(w))

  const bucketHays = buckets.map(b => {
    const capTitles = b.nodes.flatMap(n => (n.capabilities ?? []).map(c => capByCode.get(c.toUpperCase())?.title || ''))
    return `${b.title} ${b.nodes.map(n => `${n.title} ${n.subtitle || ''} ${(n.apis || []).join(' ')} ${(n.tables || []).join(' ')}`).join(' ')} ${capTitles.join(' ')}`.toLowerCase()
  })

  const bucketFeatures: string[][] = buckets.map(() => [])
  for (const f of (features ?? [])) {
    const fToks = tokenize(`${f.title} ${f.module || ''} ${f.context || ''} ${f.acceptance}`)
    let bestIdx = buckets.length - 1
    let bestScore = 0
    buckets.forEach((_, bi) => {
      let sc = 0
      for (const t of fToks) if (bucketHays[bi].includes(t)) sc++
      if (sc > bestScore) {
        bestScore = sc
        bestIdx = bi
      }
    })
    bucketFeatures[bestIdx].push(f.id)
  }

  // Build build-slice metadata + cumulative test files
  const allSliceTestFiles = buckets.map((b, i) => `test/slice-0${i + 1}-${b.slug}.test.mjs`)

  const buildMilestones: import('./contracts.ts').MilestoneSpec[] = buckets.map((b, idx) => {
    const order = idx + 1
    const testFile = allSliceTestFiles[idx]
    const cumulativeTestFiles = allSliceTestFiles.slice(0, order)
    const archNodeIds = b.nodes.map(n => n.id)
    const archNodeTitles = b.nodes.map(n => n.title)
    const codeDirs = [...new Set(b.nodes.map(n => n.codeDir).filter((x): x is string => Boolean(x)))]
    const apis = [...new Set(b.nodes.flatMap(n => n.apis ?? []))]
    const tables = [...new Set(b.nodes.flatMap(n => n.tables ?? []))]
    const capabilityCodes = [...new Set(b.nodes.flatMap(n => (n.capabilities ?? []).map(c => c.toUpperCase())))]
    const hasHighRiskL2 = b.nodes.some(n => n.kind === 'tx' || n.kind === 'risk') ||
      capabilityCodes.some(code => capByCode.get(code)?.risk_level === 'L2')

    const qaPolicy: import('./contracts.ts').MilestoneQaPolicy = b.isFinal
      ? 'full_cdp_and_cold_qa'
      : hasHighRiskL2
      ? 'high_risk_regression'
      : 'prefix_regression'

    const qaPolicyLabel = b.isFinal
      ? `🌐 终局总审介入：跑全量 ${allSliceTestFiles.length} 套分片测试 + Chrome CDP 真浏览器冒烟 + 冷启动独立 QA`
      : hasHighRiskL2
      ? `🛡️ 高危幂等确定性门禁：前缀累进跑 slice-01..0${order} + 锚点防篡改 + Anti-Stub（零额外 QA Token）`
      : `⚡ 前缀累进回归门禁：仅跑 slice-01..0${order} + Anti-Stub（不误跑后续未开发切片，零额外 QA Token）`

    const nodeSpecLines = b.nodes.map(n =>
      `- [${n.id} · ${n.lane}] ${n.title}：${n.subtitle || ''}｜目录：${n.codeDir || 'src/'}｜接口：${(n.apis || []).join(', ') || '按 M1 契约'}｜表：${(n.tables || []).join(', ') || '-'}｜降级：${n.fallbackNote || '-'}`
    ).join('\n')

    const goal = [
      `本切片严格承接 Step 3 架构图节点：${archNodeTitles.join('、')}。`,
      nodeSpecLines,
      capabilityCodes.length ? `需落地的 V1 必做能力编号：${capabilityCodes.join('、')}。` : '',
      `【执行来源透明与禁伪造调用铁律】若涉及 AI 问答、模型网关、支付、短信或 OCR 等能力：在未注入真实外部商业 API Key 的沙箱内，必须实现真实本地确定性引擎（如基于 SQLite 的真实分块索引、关键词/TF-IDF 检索评分与状态机事务），并在接口 JSON 字段（如 executionSource）与界面标签上诚实披露实际执行来源（如「本地知识库混合检索引擎」或「沙箱受控降级通道」），严禁把本地规则或静态桩伪装成正在实时调用外部大模型或真实第三方网关误导用户！`,
      `【本切片测试与回归门禁要求】必须通过只读契约测试：${cumulativeTestFiles.join('、')}（严禁修改 test/ 目录；尚未进入的后续切片测试本轮不执行）。`,
      b.isFinal && isZeroDep
        ? '【终局多端组装要求】确保 src/server.mjs 完整托管 public/index.html 多视图真实交互界面（克制工业蓝 #2563EB，严禁 alert/confirm/prompt/TODO），交卷后外环将自动执行全量分片测试、无头 Chrome CDP 真浏览器点击冒烟与冷启动独立 QA 终审。'
        : '【增量编码要求】在继承前序切片 Git Commit 基础上增量实现本层模块并挂载到 src/server.mjs，保持前序已通过接口 100% 向后兼容。',
    ].filter(Boolean).join('\n')

    return {
      id: `S${order}`,
      title: `架构切片 ${order}/${buckets.length} · ${b.title}`,
      stageKind: 'build',
      repoId,
      goal,
      featureIds: bucketFeatures[idx],
      sliceOrder: order,
      testFile,
      cumulativeTestFiles,
      archNodeIds,
      archNodeTitles,
      capabilityCodes,
      codeDirs,
      apis,
      tables,
      hasHighRiskL2,
      qaPolicy,
      qaPolicyLabel,
    }
  })

  const sliceContractSummary = buildMilestones.map(m =>
    `- ${m.testFile}（对应 ${m.id}：${(m.archNodeTitles ?? []).join(' / ')}｜接口：${(m.apis ?? []).slice(0, 4).join(', ') || '见设计文档'}）`
  ).join('\n')

  const m1: import('./contracts.ts').MilestoneSpec = {
    id: 'M1',
    title: '架构图拓扑映射与分片 HTTP 契约冻结',
    stageKind: 'design',
    repoId,
    artifactPath: 'docs/02-design.md',
    qaPolicy: 'peer_review',
    qaPolicyLabel: '👥 结构完整性核验 + 跨角色同行评审（冻结分片接口契约）',
    goal: [
      '基于已定盘 PRD 与 Step 3 架构沙盘拓扑，编写 docs/02-design.md（涵盖「架构与模块边界」「数据模型与状态流转」「接口契约与并发/权限策略」「外部依赖与仿真挂牌清单」）。',
      isZeroDep ? '技术栈约定：Node.js 22 原生 node:http + node:sqlite，入口 src/server.mjs 监听 process.env.PORT 与 process.env.HARNESS_TEST_DATA_DIR，GET /api/health 返回 200 {"ok":true,"integrations":[...]}（若系统含大模型/支付/短信/OCR 等跨网第三方依赖，必须在 integrations 数组显式挂牌每项依赖的 id、label、mode:"real_api"|"local_engine"|"sandbox_stub"、isMock、envKey 与说明，绝不静默伪装），根路径 / 托管 public/index.html。' : '',
      `请按以下 ${buildMilestones.length} 个自底向上开发切片清晰标注各切片对应的路由路径、请求/响应 JSON 字段与状态码，供 M2 独立 QA 编写分片只读测试：\n${sliceContractSummary}`,
    ].filter(Boolean).join('\n\n'),
    featureIds: [],
  }

  const m2: import('./contracts.ts').MilestoneSpec = {
    id: 'M2',
    title: `独立 QA 分片契约测试预埋（${allSliceTestFiles.length} 套只读测试卷）`,
    stageKind: 'qa_contract',
    repoId,
    cumulativeTestFiles: allSliceTestFiles,
    qaPolicy: 'sliced_contract_lock',
    qaPolicyLabel: `🔒 独立 QA 首次介入：一次性按切片预埋 ${allSliceTestFiles.length} 个测试文件并 SHA-256 锁定只读`,
    goal: [
      `阅读 M1 落盘的 docs/02-design.md，严格按架构切片在 test/ 目录下分别创建以下 ${allSliceTestFiles.length} 个零依赖 node:test 测试文件（严禁把所有测试塞进单一文件，以便下游 S1..S${buildMilestones.length} 按前缀累进验收）：`,
      sliceContractSummary,
      '每个测试文件必须自包含：通过 child_process.spawn 拉起 node src/server.mjs（传入随机空闲 PORT 与独立临时 HARNESS_TEST_DATA_DIR），轮询 /api/health 后严格仅断言 docs/02-design.md 中为该切片明确冻结的路由路径、状态码与顶层 JSON 字段（切勿自行臆造设计文档未约定的嵌套字段名），结束时必须在 t.after / after 钩子中调用 proc.kill("SIGTERM") 干净关闭子进程防止测试挂起。',
      '【QA 反假象打假测试要求（P15）】在对应切片测试中纳入打假校验：① 底座切片（S1）写入数据后验证真实持久化（禁内存假库）；② 业务切片（S2..）用随机唯一词条动态写入再查询/验证计数 +1 差分（抓硬编码死数字与 if-else 伪 AI）；③ 若设计文档声明了跨网外部依赖，校验 /api/health 的 integrations 或响应字段已诚实披露本地引擎/沙箱桩模式，严禁假装真实外部调用。严禁创建 src/ 或 public/ 文件！用 node --check 校验全部测试文件语法无误后 submit_deliverable。',
    ].join('\n\n'),
    featureIds: [],
  }

  return {
    mode: 'arch_topology',
    totalSlices: buildMilestones.length,
    qaSummary: `两端独立 QA 介入（M2 分片预埋 ${allSliceTestFiles.length} 套只读测试 + S${buildMilestones.length} 终局 Chrome CDP & 冷启动盲评）+ 中间切片零 Token 前缀累进回归（S1..S${buildMilestones.length - 1}）`,
    milestones: [m1, m2, ...buildMilestones],
  }
}

export type PrototypePortalSpec = {
  portalId: string
  portalTitle: string
  archNodes: ArchFlowNode[]
  uiAnchors: string[]
}

export type PrototypeManifest = {
  hasPrototype: boolean
  hasInteractionSpec: boolean
  prototypeTitle: string
  prototypeBytes: number
  cssTokens: string[]
  portals: PrototypePortalSpec[]
}

export type StoryComplexityItem = {
  storyCode: string
  portalId: string
  portalTitle: string
  complexityScore: number
  domainNodeCount: number
  featureCount: number
  subSliceCount: 1 | 2 | 3
  subSliceCodes: string[]
}

export type VerticalStoryPlanResult = {
  mode: 'vertical_story'
  totalSlices: number
  waveNumber: number
  deepMode: boolean
  estimatedStepsBudget: number
  estimatedTokensBudget: { low: number; high: number }
  storyComplexityReport: StoryComplexityItem[]
  qaSummary: string
  designManifest: PrototypeManifest
  tasksMarkdown: string
  milestones: import('./contracts.ts').MilestoneSpec[]
}

function inferPortalSlug(title: string, idx: number, used: Set<string>): string {
  const t = String(title || '').toLowerCase()
  let base = 'portal-' + (idx + 1)
  if (/对话|聊天|会话|客服窗|客户|前台|挂件|chat|widget/.test(t)) base = 'chat'
  else if (/工作台|坐席|协同|工单台|处理台|workbench|agent/.test(t)) base = 'workbench'
  else if (/后台|管理|运营|知识|评测|治理|看板|admin|ops/.test(t)) base = 'admin'
  else if (/商城|买家|商品|首页|store|shop/.test(t)) base = 'storefront'
  else if (/结算|订单|支付|购物车|checkout|order/.test(t)) base = 'checkout'
  let slug = base
  let n = 2
  while (used.has(slug)) {
    slug = `${base}-${n++}`
  }
  used.add(slug)
  return slug
}

export function extractPrototypeManifest(
  prototypeHtml: string | null | undefined,
  interactionSpec: string | null | undefined,
  l1Nodes: ArchFlowNode[],
  fallbackTitle = '',
): PrototypeManifest {
  const html = String(prototypeHtml || '')
  const inter = String(interactionSpec || '')
  const cssTokens: string[] = []
  const rootMatch = html.match(/:root\s*\{([\s\S]{0,2400}?)\}/i)
  if (rootMatch) {
    for (const m of rootMatch[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;\n]{1,48});/g)) {
      cssTokens.push(`${m[1]}: ${m[2].trim()}`)
      if (cssTokens.length >= 12) break
    }
  }

  // Extract clean interactive labels from prototype HTML (excluding JS template expressions ${...})
  const protoControls: string[] = []
  if (html) {
    const seen = new Set<string>()
    for (const m of html.matchAll(/<(?:button|h2|h3|th|label)[^>]*>([\s\S]{1,120}?)<\/(?:button|h2|h3|th|label)>/gi)) {
      const txt = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
      if (!txt || txt.length < 2 || txt.length > 28) continue
      if (txt.includes('${') || txt.includes('{{') || /^[0-9.\-+%/]+$/.test(txt)) continue
      if (!seen.has(txt)) {
        seen.add(txt)
        protoControls.push(txt)
      }
      if (protoControls.length >= 40) break
    }
  }

  // Parse ## / ### interaction headings from 01-interaction-spec.md
  const interSections: { heading: string; subheadings: string[] }[] = []
  if (inter) {
    let cur: { heading: string; subheadings: string[] } | null = null
    for (const rawLine of inter.split('\n')) {
      const line = rawLine.trim()
      const h2 = line.match(/^##\s+(?:\d+[\.\、]\s*)?(.+)$/)
      if (h2) {
        cur = { heading: h2[1].trim(), subheadings: [] }
        interSections.push(cur)
        continue
      }
      const h3 = line.match(/^###\s+(?:\d+(?:\.\d+)*[\.\、]?\s*)?(.+)$/)
      if (h3 && cur) {
        cur.subheadings.push(h3[1].trim())
      }
    }
  }

  // Group L1 nodes into up to 3 cohesive user portals
  let rawPortals: { title: string; nodes: ArchFlowNode[] }[] = []
  if (l1Nodes.length === 0) {
    rawPortals = [{ title: fallbackTitle || '核心业务工作台', nodes: [] }]
  } else if (l1Nodes.length <= 3) {
    rawPortals = l1Nodes.map(n => ({ title: n.title, nodes: [n] }))
  } else {
    rawPortals = [
      { title: l1Nodes[0].title, nodes: [l1Nodes[0]] },
      { title: l1Nodes[1].title, nodes: [l1Nodes[1]] },
      { title: l1Nodes.slice(2).map(n => n.title).join('与'), nodes: l1Nodes.slice(2) },
    ]
  }

  const usedSlugs = new Set<string>()
  const portals: PrototypePortalSpec[] = rawPortals.map((rp, idx) => {
    const portalId = inferPortalSlug(rp.title, idx, usedSlugs)
    const anchors: string[] = []
    const pushAnchor = (s: string) => {
      const clean = s.replace(/\s+/g, ' ').trim()
      if (clean && !anchors.includes(clean) && anchors.length < 7) anchors.push(clean)
    }

    // Match interaction spec sections to this portal
    const portalKeyRx = portalId === 'chat'
      ? /前台|端用户|客户|对话|聊天|会话|\/chat/i
      : portalId === 'workbench'
      ? /工作台|坐席|协同|工单|\/workbench/i
      : portalId === 'admin'
      ? /后台|运营|知识|管理|评测|治理|看板|\/admin/i
      : new RegExp(rp.title.slice(0, 2), 'i')

    for (const sec of interSections) {
      if (portalKeyRx.test(sec.heading)) {
        for (const sub of sec.subheadings) pushAnchor(sub)
      }
    }

    // Add node subtitle items
    for (const n of rp.nodes) {
      if (n.subtitle) {
        for (const part of n.subtitle.split(/[\/、，,；;]/)) {
          if (part.trim().length >= 3) pushAnchor(part.trim())
        }
      }
    }

    // Match relevant prototype button/heading controls
    const ctrlRx = portalId === 'chat'
      ? /对话|发送|转人工|引用|点赞|有帮助|反馈|坏例|语音|转写|退款|专票|高危|拒答/i
      : portalId === 'workbench'
      ? /坐席|接入|队列|交接|采纳|改写|弃用|Copilot|升工单|标记解决|快捷/i
      : portalId === 'admin'
      ? /知识|补录|评测|导入|统计|索引|计费|挂牌|红线/i
      : null
    if (ctrlRx) {
      for (const c of protoControls) {
        if (ctrlRx.test(c)) pushAnchor(`原型交互控件「${c}」`)
      }
    } else {
      for (const c of protoControls.slice(idx * 4, idx * 4 + 4)) {
        pushAnchor(`原型交互控件「${c}」`)
      }
    }

    if (!anchors.length) {
      pushAnchor(`${rp.title}核心列表与详情操作面板`)
      pushAnchor(`${rp.title}表单提交与实时状态反馈`)
    }

    return {
      portalId,
      portalTitle: rp.title,
      archNodes: rp.nodes,
      uiAnchors: anchors,
    }
  })

  return {
    hasPrototype: html.length > 200,
    hasInteractionSpec: inter.length > 100,
    prototypeTitle: fallbackTitle || (html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() ?? ''),
    prototypeBytes: Buffer.byteLength(html, 'utf8'),
    cssTokens,
    portals,
  }
}

type SupportedSliceEcosystem = 'node' | 'typescript' | 'python' | 'go' | 'rust' | 'cli'

function resolveStackSliceSpec(
  ecosystem: SupportedSliceEcosystem,
  hasFrontend: boolean,
  usNum: number,
  wPrefix: string,
) {
  if (!hasFrontend) {
    if (ecosystem === 'go') {
      return {
        foundationFiles: ['go.mod', 'cmd/server/main.go', 'internal/config/config.go', 'internal/store/store.go'],
        fullFiles: [`internal/handlers/s${usNum}.go`, `internal/domain/s${usNum}.go`, 'cmd/server/main.go'],
        domainFiles: [`internal/domain/${wPrefix}s${usNum}.go`, 'internal/store/store.go'],
        guardFiles: [`internal/guards/${wPrefix}s${usNum}.go`, `internal/handlers/${wPrefix}s${usNum}.go`, 'cmd/server/main.go'],
        edgeFiles: [`internal/routes/${wPrefix}s${usNum}_io.go`, 'cmd/server/main.go'],
        verifyHint: 'gofmt -e && go test ./...',
        testPath: (prefix: string, idx: number, slug: string) =>
          `test/${prefix}_${String(idx + 1).padStart(2, '0')}_${slug.replace(/-/g, '_')}_test.go`,
      }
    }
    if (ecosystem === 'python') {
      return {
        foundationFiles: ['pyproject.toml', 'app/main.py', 'app/config.py', 'app/store.py'],
        fullFiles: [`app/routers/s${usNum}.py`, `app/services/s${usNum}.py`, 'app/main.py'],
        domainFiles: [`app/services/${wPrefix}s${usNum}.py`, 'app/store.py'],
        guardFiles: [`app/guards/${wPrefix}s${usNum}.py`, `app/routers/${wPrefix}s${usNum}.py`, 'app/main.py'],
        edgeFiles: [`app/schemas/${wPrefix}s${usNum}.py`, 'app/main.py'],
        verifyHint: 'python3 -m py_compile app/main.py && pytest',
        testPath: (prefix: string, idx: number, slug: string) =>
          `test/test_${prefix.replace(/-/g, '_')}_${String(idx + 1).padStart(2, '0')}_${slug.replace(/-/g, '_')}.py`,
      }
    }
    if (ecosystem === 'rust') {
      return {
        foundationFiles: ['Cargo.toml', 'src/main.rs', 'src/config.rs', 'src/lib.rs'],
        fullFiles: [`src/handlers/s${usNum}.rs`, `src/domain/s${usNum}.rs`, 'src/lib.rs'],
        domainFiles: [`src/domain/${wPrefix}s${usNum}.rs`, 'src/lib.rs'],
        guardFiles: [`src/guards/${wPrefix}s${usNum}.rs`, `src/handlers/${wPrefix}s${usNum}.rs`, 'src/main.rs'],
        edgeFiles: [`src/routes/${wPrefix}s${usNum}.rs`, 'src/main.rs'],
        verifyHint: 'cargo check && cargo test',
        testPath: (prefix: string, idx: number, slug: string) =>
          `tests/${prefix.replace(/-/g, '_')}_${String(idx + 1).padStart(2, '0')}_${slug.replace(/-/g, '_')}.rs`,
      }
    }
    if (ecosystem === 'cli') {
      return {
        foundationFiles: ['package.json', 'src/cli.mjs', 'src/config.mjs', 'src/core/index.mjs'],
        fullFiles: [`src/commands/s${usNum}.mjs`, `src/core/s${usNum}.mjs`, 'src/cli.mjs'],
        domainFiles: [`src/core/${wPrefix}s${usNum}.mjs`, 'src/config.mjs'],
        guardFiles: [`src/guards/${wPrefix}s${usNum}.mjs`, `src/commands/${wPrefix}s${usNum}.mjs`, 'src/cli.mjs'],
        edgeFiles: [`src/commands/${wPrefix}s${usNum}-io.mjs`, 'src/cli.mjs'],
        verifyHint: 'node --check src/cli.mjs',
        testPath: (prefix: string, idx: number, slug: string) =>
          `test/${prefix}-${String(idx + 1).padStart(2, '0')}-${slug}.test.mjs`,
      }
    }
    const ext = ecosystem === 'typescript' ? 'ts' : 'mjs'
    return {
      foundationFiles: ['package.json', `src/config.${ext}`, `src/store.${ext}`, `src/server.${ext}`],
      fullFiles: [`src/routes/s${usNum}.${ext}`, `src/services/s${usNum}.${ext}`, `src/server.${ext}`],
      domainFiles: [`src/domains/${wPrefix}s${usNum}-engine.${ext}`, `src/store.${ext}`],
      guardFiles: [`src/guards/${wPrefix}s${usNum}-guards.${ext}`, `src/routes/${wPrefix}s${usNum}.${ext}`, `src/server.${ext}`],
      edgeFiles: [`src/routes/${wPrefix}s${usNum}-io.${ext}`, `src/server.${ext}`],
      verifyHint: ext === 'ts' ? 'npx tsc --noEmit' : 'node --check src/server.mjs',
      testPath: (prefix: string, idx: number, slug: string) =>
        `test/${prefix}-${String(idx + 1).padStart(2, '0')}-${slug}.test.${ext === 'ts' ? 'ts' : 'mjs'}`,
    }
  }

  return {
    foundationFiles: [
      'package.json',
      'src/db.mjs',
      'src/seed.mjs',
      'src/security/index.mjs',
      'src/gateway/index.mjs',
      'src/routes-foundation.mjs',
      'src/server.mjs',
      'public/index.html',
      'public/style.css',
      'public/app.js',
    ],
    fullFiles: [
      `src/routes-us${usNum}.mjs`,
      `public/portal-us${usNum}.js`,
      'src/server.mjs',
      'public/index.html',
      'public/style.css',
    ],
    domainFiles: [
      `src/domains/${wPrefix}us${usNum}-engine.mjs`,
      'src/db.mjs',
      'src/seed.mjs',
    ],
    guardFiles: [
      `src/guards/${wPrefix}us${usNum}-guards.mjs`,
      `src/routes-${wPrefix}us${usNum}.mjs`,
      'src/server.mjs',
    ],
    edgeFiles: [
      `public/cards/${wPrefix}cards-us${usNum}.js`,
      `public/portal-us${usNum}.js`,
      'public/index.html',
      'public/style.css',
    ],
    verifyHint: 'node --check src/server.mjs',
    testPath: (prefix: string, idx: number, slug: string) =>
      `test/${prefix}-${String(idx + 1).padStart(2, '0')}-${slug}.test.mjs`,
  }
}

export function planVerticalStorySlices(
  masterFlow: ArchFlowSpec | null | undefined,
  capabilities: { code: string; title: string; description?: string; portal?: string; risk_level?: string; tier?: string }[],
  features: { id: string; title: string; acceptance: string; module?: string; context?: string }[],
  opts: {
    repoId?: string
    isZeroDep?: boolean
    ecosystem?: SupportedSliceEcosystem
    hasFrontend?: boolean
    hasStatefulTx?: boolean
    hasAi?: boolean
    prototypeHtml?: string | null
    prototypeTitle?: string | null
    interactionSpec?: string | null
    prdMarkdown?: string | null
    deepSubSlicing?: boolean
    minSubSlicesPerHeavyPortal?: 1 | 2 | 3
    waveNumber?: number
    waveTitle?: string
    lockedPriorTestFiles?: string[]
    referenceBlueprintSummary?: string | null
  } = {},
): VerticalStoryPlanResult | null {
  const nodes = Array.isArray(masterFlow?.nodes) ? masterFlow!.nodes : []
  const edges = Array.isArray(masterFlow?.edges) ? masterFlow!.edges : []
  if (nodes.length < 3) return null

  const repoId = opts.repoId || 'app'
  const ecosystem: SupportedSliceEcosystem = opts.ecosystem ?? (opts.isZeroDep === false ? 'typescript' : 'node')
  const isZeroDep = opts.isZeroDep !== false
  const waveNumber = Math.max(1, Number(opts.waveNumber || 1))
  const isIncrementalWave = waveNumber > 1
  const lockedPriorTests = Array.isArray(opts.lockedPriorTestFiles) ? opts.lockedPriorTestFiles.filter(Boolean) : []
  const activeCaps = (capabilities ?? []).filter(c =>
    isIncrementalWave ? true : (!c.tier || c.tier === 'v1_must')
  )
  const capByCode = new Map(activeCaps.map(c => [String(c.code || '').toUpperCase(), c]))

  const l4Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L4' && n.kind !== 'async')
  const l4AsyncNodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L4' && n.kind === 'async')
  const l2Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L2')
  const l3Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L3')
  const l1Nodes = nodes.filter(n => String(n.lane || '').toUpperCase() === 'L1')

  const hasFrontend = opts.hasFrontend !== undefined
    ? opts.hasFrontend
    : !['go', 'python', 'rust', 'cli'].includes(ecosystem) || Boolean(opts.prototypeHtml) || l1Nodes.length > 0
  const hasStatefulTx = opts.hasStatefulTx !== undefined
    ? opts.hasStatefulTx
    : nodes.some(n => n.kind === 'tx' || n.kind === 'risk') ||
      features.some(f => /支付|退款|订单|库存|事务|action_token|version|409/i.test(`${f.title} ${f.acceptance}`))
  const hasAi = opts.hasAi !== undefined
    ? opts.hasAi
    : capabilities.some(c => /ai|rag|llm|agent|模型|问答|智能|检索/i.test(`${c.title} ${c.description || ''}`)) ||
      nodes.some(n => /ai|rag|llm|agent|模型|检索/i.test(`${n.title} ${n.subtitle || ''}`))
  const domainCorpus = `${capabilities.map(c => c.title).join(' ')} ${nodes.map(n => n.title).join(' ')} ${features.map(f => f.title).join(' ')}`
  const hasSearchIndex = /fts5|bm25|倒排|全文检索|pgvector|qdrant|elasticsearch|知识库/i.test(domainCorpus)

  // Topological sort inside L3
  const l3Ids = new Set(l3Nodes.map(n => n.id))
  const inDeg = new Map<string, number>()
  for (const n of l3Nodes) inDeg.set(n.id, 0)
  for (const ed of edges) {
    if (l3Ids.has(ed.from) && l3Ids.has(ed.to) && ed.from !== ed.to) {
      inDeg.set(ed.to, (inDeg.get(ed.to) ?? 0) + 1)
    }
  }
  const rankL3 = (n: ArchFlowNode) => {
    let score = (inDeg.get(n.id) ?? 0) * 10
    if (n.kind === 'tx' || n.kind === 'risk') score += 25
    if (n.kind === 'async') score += 35
    if (/转人工|交接|坐席|退款|支付|结算|评测|治理|回流|异步|对账/i.test(`${n.title} ${n.subtitle || ''}`)) score += 20
    return score
  }
  const sortedL3 = [...l3Nodes].sort((a, b) => rankL3(a) - rankL3(b))

  const manifest = extractPrototypeManifest(
    opts.prototypeHtml,
    opts.interactionSpec,
    l1Nodes,
    opts.prototypeTitle || '',
  )

  // If single L1 portal but multiple L3 domain services, split into 2 vertical user stories (Core Journey + Tx/Ops Journey)
  let storyPortals: PrototypePortalSpec[] = [...manifest.portals]
  if (storyPortals.length === 1 && sortedL3.length >= 2) {
    const p0 = storyPortals[0]
    storyPortals = [
      {
        portalId: p0.portalId,
        portalTitle: `${p0.portalTitle} · 核心主流程`,
        archNodes: p0.archNodes,
        uiAnchors: p0.uiAnchors.slice(0, Math.ceil(p0.uiAnchors.length / 2)),
      },
      {
        portalId: `${p0.portalId}-ops`,
        portalTitle: `${p0.portalTitle} · 事务协同与治理面板`,
        archNodes: [],
        uiAnchors: p0.uiAnchors.slice(Math.ceil(p0.uiAnchors.length / 2)).length
          ? p0.uiAnchors.slice(Math.ceil(p0.uiAnchors.length / 2))
          : ['高危事务确认与状态追踪面板', '统计看板与治理操作抽屉'],
      },
    ]
  }

  // Partition sortedL3 + l4AsyncNodes across vertical stories by graph connectivity & domain affinity
  const domainPool = [...sortedL3, ...l4AsyncNodes]
  const storyDomainNodes: ArchFlowNode[][] = storyPortals.map(() => [])
  const tokenize = (s: string) =>
    (String(s || '').toLowerCase().match(/[\u4e00-\u9fa5]{2,4}|[a-z0-9]{3,}/g) ?? [])
      .filter(w => !['系统', '模块', '功能', '支持', '用户', '服务', '数据', '必须', '返回'].includes(w))

  const portalHays = storyPortals.map((sp, idx) => {
    const capTitles = sp.archNodes.flatMap(n => (n.capabilities ?? []).map(c => capByCode.get(c.toUpperCase())?.title || ''))
    const roleHint = sp.portalId === 'chat'
      ? '问答 会话 检索 rag 消息 流式 引用 拒答'
      : sp.portalId === 'workbench'
      ? '转人工 交接 队列 坐席 copilot 草稿 工单 认领'
      : sp.portalId === 'admin'
      ? '知识 导入 索引 评测 计费 坏例 统计 治理 异步 回流'
      : idx === 0 ? '核心 查询 主路径' : '事务 协同 治理 后台'
    return `${sp.portalTitle} ${sp.uiAnchors.join(' ')} ${capTitles.join(' ')} ${roleHint}`.toLowerCase()
  })

  for (let di = 0; di < domainPool.length; di++) {
    const dn = domainPool[di]
    // Check direct edge from a story's L1 node or affinity score
    let bestIdx = Math.min(storyPortals.length - 1, Math.floor((di * storyPortals.length) / Math.max(1, domainPool.length)))
    let bestScore = -1
    const dnToks = tokenize(`${dn.title} ${dn.subtitle || ''} ${(dn.apis || []).join(' ')} ${(dn.tables || []).join(' ')}`)
    for (let si = 0; si < storyPortals.length; si++) {
      let sc = 0
      const l1Ids = new Set(storyPortals[si].archNodes.map(n => n.id))
      for (const ed of edges) {
        if ((l1Ids.has(ed.from) && ed.to === dn.id) || (l1Ids.has(ed.to) && ed.from === dn.id)) sc += 5
      }
      for (const t of dnToks) {
        if (portalHays[si].includes(t)) sc += 2
      }
      if (sc > bestScore) {
        bestScore = sc
        bestIdx = si
      }
    }
    storyDomainNodes[bestIdx].push(dn)
  }

  const allPortalIds = hasFrontend ? storyPortals.map(sp => sp.portalId) : []

  // Pre-match features across Foundation (index 0) and Story Portals (1..M) BEFORE deciding sub-slice decomposition!
  const foundNodes = [...l4Nodes, ...l2Nodes]
  const foundationHay = `数据底座 开箱种子 鉴权 登录 rbac 租户 持久化 限流 health ${foundNodes.map(n => `${n.title} ${n.subtitle || ''} ${(n.apis || []).join(' ')} ${(n.tables || []).join(' ')}`).join(' ')}`.toLowerCase()
  const storyHays = storyPortals.map((sp, si) => {
    const dNodes = storyDomainNodes[si]
    const capTitles = [...sp.archNodes, ...dNodes].flatMap(n => (n.capabilities ?? []).map(c => capByCode.get(c.toUpperCase())?.title || ''))
    return `${portalHays[si]} ${dNodes.map(n => `${n.title} ${n.subtitle || ''} ${(n.apis || []).join(' ')} ${(n.tables || []).join(' ')}`).join(' ')} ${capTitles.join(' ')}`.toLowerCase()
  })

  const foundationFeatureIds: string[] = []
  const storyFeatureGroups: { id: string; title: string; acceptance: string; module?: string; context?: string }[][] = storyPortals.map(() => [])
  for (const f of (features ?? [])) {
    const fToks = tokenize(`${f.title} ${f.module || ''} ${f.context || ''} ${f.acceptance}`)
    let bestPortalIdx = Math.max(0, storyPortals.length - 1)
    let bestScore = 0
    let foundationScore = 0
    if (!isIncrementalWave) {
      for (const t of fToks) if (foundationHay.includes(t)) foundationScore++
    }
    storyHays.forEach((hay, si) => {
      let sc = 0
      for (const t of fToks) if (hay.includes(t)) sc++
      if (sc > bestScore) {
        bestScore = sc
        bestPortalIdx = si
      }
    })
    if (!isIncrementalWave && foundationScore > bestScore && foundationScore >= 2) {
      foundationFeatureIds.push(f.id)
    } else if (storyPortals.length > 0) {
      storyFeatureGroups[bestPortalIdx].push(f)
    } else {
      foundationFeatureIds.push(f.id)
    }
  }

  type VerticalBucket = {
    slug: string
    storyCode: string
    usNum: number
    subSliceRole: NonNullable<import('./contracts.ts').MilestoneSpec['subSliceRole']>
    title: string
    portalId?: string
    portalTitle?: string
    nodes: ArchFlowNode[]
    ownedFiles: string[]
    uiAnchors: string[]
    seedRequirements: string[]
    requiredPortalIds: string[]
    featureIds: string[]
    isFoundation?: boolean
    isFinal?: boolean
  }

  const buckets: VerticalBucket[] = []
  const storyComplexityReport: StoryComplexityItem[] = []
  let anySubSliced = false

  // Wave 1 starts with Slice 1: Foundation (+ seed data & portal shell only when applicable)
  // Wave 2+ skips recreating Foundation from scratch (inherits Wave N-1 released baseline + locked regression tests!)
  const foundLayout = resolveStackSliceSpec(ecosystem, hasFrontend, 1, '')
  if (!isIncrementalWave) {
    const foundationUiAnchors = hasFrontend
      ? [
          `多端桌面顶栏 Tab 导航切换器（必须显式渲染 ${storyPortals.map(p => `[data-portal="${p.portalId}"]「${p.portalTitle}」`).join('、')} 按钮及对应 [data-portal-panel] 容器）`,
          '当前租户与多角色视角快速切换栏（启动自动选中默认开箱种子租户，支持 renderRoleSwitcher 多角色体验与真实后端 RBAC 鉴权）',
          ...(hasAi ? ['P15 顶部执行来源透明状态徽章（诚实披露真实网关、缓存命中或已挂牌沙箱降级通道）'] : []),
          '严禁在主画布渲染“鉴权演示 / 演示 401 与 200 拓扑字段 / 接口自测调试台”等研发脚手架表单',
        ]
      : [
          `[${ecosystem.toUpperCase()} Headless] 纯后端/CLI 运行时入口与健康探针（GET /api/health 或 CLI --help/--version），无前端门户依赖`,
        ]
    const foundationSeedReqs = hasFrontend
      ? [
          '空库首次启动（且 process.env.HARNESS_DISABLE_SEED !== "1"）自动执行 src/seed.mjs 幂等灌入多品类饱满开箱业务种子',
          hasStatefulTx
            ? '预置 1 个默认活跃示范租户 + 多角色演示账号，核心状态表包含 version INTEGER NOT NULL DEFAULT 1 乐观锁列'
            : '预置示范租户与多角色基础账号，支持开箱即用主流程',
          ...(hasSearchIndex
            ? ['预置 ≥8 条多分类真实业务知识文档/主数据记录并同步建立 SQLite FTS5 原生倒排检索索引（打开首屏即可直接 BM25 检索命中）']
            : []),
          '预置多状态示范业务记录，首屏打开即饱满可交互',
        ]
      : [
          `配置校验、健康检查与核心数据结构初始化（环境变量缺失时快速显式报错，支持确定性独立测试）`,
          ...(hasSearchIndex ? ['支持确定性检索索引初始化与可重复测试夹具'] : []),
        ]

    buckets.push({
      slug: 'foundation-shell',
      storyCode: 'FOUNDATION',
      usNum: 0,
      subSliceRole: 'foundation',
      title: hasFrontend
        ? '数据底座、开箱业务种子与多端应用导航壳层'
        : `${ecosystem.toUpperCase()} 工程底座、配置校验与核心数据通道`,
      nodes: foundNodes.length ? foundNodes : nodes.slice(-1),
      ownedFiles: foundLayout.foundationFiles,
      uiAnchors: foundationUiAnchors,
      seedRequirements: foundationSeedReqs,
      requiredPortalIds: allPortalIds,
      featureIds: foundationFeatureIds,
      isFoundation: true,
      isFinal: false,
    })
  }

  // Adaptive Complexity-Budgeted Story & Sub-Slice Decomposition ([US1..USm] -> optional [USx.1..USx.3])
  storyPortals.forEach((sp, idx) => {
    const usNum = idx + 1
    const baseStoryCode = isIncrementalWave ? `W${waveNumber}-US${usNum}` : `US${usNum}`
    const dNodes = storyDomainNodes[idx]
    const combinedNodes = [...sp.archNodes, ...dNodes]
    const sFeats = storyFeatureGroups[idx]
    const storyCapCodes = [...new Set(combinedNodes.flatMap(n => (n.capabilities ?? []).map(c => c.toUpperCase())))]
    const highRiskCount =
      combinedNodes.filter(n => n.kind === 'tx' || n.kind === 'risk' || n.kind === 'async').length +
      storyCapCodes.filter(c => capByCode.get(c)?.risk_level === 'L2').length
    const storyCorpus = `${sp.portalTitle} ${dNodes.map(n => `${n.title} ${n.subtitle || ''}`).join(' ')} ${sFeats.map(f => `${f.title} ${f.acceptance}`).join(' ')}`
    const deepSignalHits = (storyCorpus.match(/状态机|多轮|熔断|防幻觉|乐观锁|幂等|fts5|倒排|混合检索|富卡片|配额|限流|防刷|红线评测|并发|action_token|version/gi) ?? []).length

    const complexityScore = dNodes.length * 22 + sFeats.length * 14 + highRiskCount * 10 + Math.min(24, deepSignalHits * 6)
    const minHeavy = opts.minSubSlicesPerHeavyPortal ?? 1

    // Preserve 1-slice lean behavior for standard/legacy projects unless deepSubSlicing, heavy blueprint, or enterprise domain density (>=3 domain nodes or >=5 features) triggers modular splitting
    let subSliceCount: 1 | 2 | 3 = 1
    const hasDeepBlueprint = minHeavy >= 2 || Boolean(opts.referenceBlueprintSummary)
    if (opts.deepSubSlicing !== false) {
      if (
        opts.minSubSlicesPerHeavyPortal === 3 && (dNodes.length >= 2 || sFeats.length >= 2 || opts.deepSubSlicing === true)
      ) {
        subSliceCount = 3
      } else if (dNodes.length >= 3 || sFeats.length >= 5 || (opts.deepSubSlicing === true && complexityScore >= 72)) {
        subSliceCount = 3
      } else if (
        opts.deepSubSlicing === true ||
        hasDeepBlueprint ||
        (isIncrementalWave && sFeats.length >= 2)
      ) {
        subSliceCount = 2
      }
    }

    // In incremental Wave 2+, skip portals that carry zero assigned features if other portals carry the wave's features
    if (isIncrementalWave && sFeats.length === 0 && (features?.length ?? 0) > 0 && storyFeatureGroups.some(g => g.length > 0)) {
      return
    }

    const cumulativePortals = hasFrontend ? storyPortals.slice(0, usNum).map(p => p.portalId) : []
    const reqPortals = hasFrontend ? (allPortalIds.length ? allPortalIds : cumulativePortals) : []
    const wPrefix = isIncrementalWave ? `w${waveNumber}-` : ''
    const stackSpec = resolveStackSliceSpec(ecosystem, hasFrontend, usNum, wPrefix)

    if (subSliceCount === 1) {
      storyComplexityReport.push({
        storyCode: baseStoryCode,
        portalId: sp.portalId,
        portalTitle: sp.portalTitle,
        complexityScore,
        domainNodeCount: dNodes.length,
        featureCount: sFeats.length,
        subSliceCount: 1,
        subSliceCodes: [baseStoryCode],
      })
      buckets.push({
        slug: `${wPrefix}us${usNum}-${sp.portalId}`,
        storyCode: baseStoryCode,
        usNum,
        subSliceRole: 'full_vertical',
        title: hasFrontend
          ? `[${baseStoryCode}] ${sp.portalTitle}全栈垂直闭环（后端 API + 原型级界面还原）`
          : `[${baseStoryCode}] ${sp.portalTitle}核心能力垂直交付（${ecosystem.toUpperCase()}）`,
        portalId: hasFrontend ? sp.portalId : undefined,
        portalTitle: hasFrontend ? sp.portalTitle : sp.portalTitle,
        nodes: combinedNodes,
        ownedFiles: stackSpec.fullFiles,
        uiAnchors: hasFrontend ? sp.uiAnchors : [],
        seedRequirements: hasFrontend
          ? [`[${baseStoryCode}] 门户首屏自动拉取并渲染 src/seed.mjs 预置的真实业务种子数据，支持即开即用完整交互闭环`]
          : [`[${baseStoryCode}] 完整实现 ${sp.portalTitle} 的真实逻辑、输入校验与可测边界返回码`],
        requiredPortalIds: reqPortals,
        featureIds: sFeats.map(f => f.id),
      })
      return
    }

    anySubSliced = true
    if (subSliceCount === 2) {
      const code1 = `${baseStoryCode}.1`
      const code2 = `${baseStoryCode}.2`
      const halfFeat = Math.ceil(sFeats.length / 2)
      storyComplexityReport.push({
        storyCode: baseStoryCode,
        portalId: sp.portalId,
        portalTitle: sp.portalTitle,
        complexityScore,
        domainNodeCount: dNodes.length,
        featureCount: sFeats.length,
        subSliceCount: 2,
        subSliceCodes: [code1, code2],
      })
      buckets.push({
        slug: `${wPrefix}us${usNum}-1-${sp.portalId}-domain-guards`,
        storyCode: code1,
        usNum,
        subSliceRole: 'domain_and_guards',
        title: hasStatefulTx || hasAi
          ? `[${code1}] ${sp.portalTitle} · 领域内核、前置防幻觉/熔断状态机卫兵与乐观锁 API`
          : `[${code1}] ${sp.portalTitle} · 领域逻辑内核与边界校验卫兵`,
        portalId: hasFrontend ? sp.portalId : undefined,
        portalTitle: sp.portalTitle,
        nodes: dNodes.length ? dNodes : combinedNodes,
        ownedFiles: [
          ...stackSpec.domainFiles.slice(0, 1),
          ...stackSpec.guardFiles,
        ],
        uiAnchors: [],
        seedRequirements: [
          hasStatefulTx || hasAi
            ? `[${code1}] 领域引擎支持前置 DB 实体存在性核验（虚构 ID 零幻觉拒答）、unresolved_streak >= 2 自动升级熔断、version 乐观锁 (409 Conflict) 及结构化 cards 富卡片响应载荷`
            : `[${code1}] 领域内核与前置参数/权限校验卫兵，覆盖非法输入拒绝与并发边界保护`,
        ],
        requiredPortalIds: reqPortals,
        featureIds: sFeats.slice(0, halfFeat).map(f => f.id),
      })
      buckets.push({
        slug: `${wPrefix}us${usNum}-2-${sp.portalId}-${hasFrontend ? 'portal-cards' : 'io-contract'}`,
        storyCode: code2,
        usNum,
        subSliceRole: hasFrontend ? 'portal_and_rich_cards' : 'guards_and_routes',
        title: hasFrontend
          ? `[${code2}] ${sp.portalTitle} · 宿主业务场景、生成式富业务卡片 (renderRichCard) 与微交互闭环`
          : `[${code2}] ${sp.portalTitle} · 接口契约/输出序列化与集成闭环`,
        portalId: hasFrontend ? sp.portalId : undefined,
        portalTitle: sp.portalTitle,
        nodes: sp.archNodes.length ? sp.archNodes : combinedNodes.slice(0, 1),
        ownedFiles: stackSpec.edgeFiles,
        uiAnchors: hasFrontend
          ? [
              ...sp.uiAnchors,
              '接入 /ui-kit/ui-kit.js 的 renderRichCard(card) 与 renderSafeMarkdown()，将实体核验、actionToken 二次确认、步骤排障与 Trace 耗时条渲染为结构化精工富业务卡片',
            ]
          : [],
        seedRequirements: [
          hasFrontend
            ? `[${code2}] 在 [data-portal-panel="${sp.portalId}"] 首屏即刻呈现开箱业务种子与富业务卡片交互，零裸露 **Markdown** 星号`
            : `[${code2}] 输出确定性结构化响应/exit code 与异常信封，集成验证完整闭环`,
        ],
        requiredPortalIds: reqPortals,
        featureIds: sFeats.slice(halfFeat).map(f => f.id),
      })
      return
    }

    // 3-Way Enterprise Deep Sub-Slicing (Domain Core -> Guards & Routes -> Portal Cards / Integration Surface)
    const code1 = `${baseStoryCode}.1`
    const code2 = `${baseStoryCode}.2`
    const code3 = `${baseStoryCode}.3`
    const third = Math.max(1, Math.ceil(sFeats.length / 3))
    const midNodes = Math.max(1, Math.ceil(dNodes.length / 2))
    storyComplexityReport.push({
      storyCode: baseStoryCode,
      portalId: sp.portalId,
      portalTitle: sp.portalTitle,
      complexityScore,
      domainNodeCount: dNodes.length,
      featureCount: sFeats.length,
      subSliceCount: 3,
      subSliceCodes: [code1, code2, code3],
    })
    buckets.push({
      slug: `${wPrefix}us${usNum}-1-${sp.portalId}-core-index`,
      storyCode: code1,
      usNum,
      subSliceRole: 'domain_core',
      title: hasSearchIndex || hasFrontend
        ? `[${code1}] ${sp.portalTitle} · 领域数据内核、原生 FTS5/倒排检索与规模种子引擎`
        : `[${code1}] ${sp.portalTitle} · 领域核心算法与存储引擎`,
      portalId: hasFrontend ? sp.portalId : undefined,
      portalTitle: sp.portalTitle,
      nodes: dNodes.slice(0, midNodes),
      ownedFiles: stackSpec.domainFiles,
      uiAnchors: [],
      seedRequirements: [
        hasSearchIndex || hasFrontend
          ? `[${code1}] 建立高内聚领域内核（${stackSpec.domainFiles[0]}），封装原生 SQLite FTS5 BM25 检索/聚合查询与程序化多分类种子数据`
          : `[${code1}] 在 ${stackSpec.domainFiles[0]} 建立高内聚核心领域模块，保持函数边界清晰可单测`,
      ],
      requiredPortalIds: reqPortals,
      featureIds: sFeats.slice(0, third).map(f => f.id),
    })
    buckets.push({
      slug: `${wPrefix}us${usNum}-2-${sp.portalId}-guards-routes`,
      storyCode: code2,
      usNum,
      subSliceRole: 'guards_and_routes',
      title: hasStatefulTx || hasAi
        ? `[${code2}] ${sp.portalTitle} · 前置防幻觉卫兵、连续未决熔断状态机、乐观锁与 HTTP 路由`
        : `[${code2}] ${sp.portalTitle} · 安全边界卫兵、幂等控制与路由分发`,
      portalId: hasFrontend ? sp.portalId : undefined,
      portalTitle: sp.portalTitle,
      nodes: dNodes.slice(midNodes).length ? dNodes.slice(midNodes) : dNodes,
      ownedFiles: stackSpec.guardFiles,
      uiAnchors: [],
      seedRequirements: [
        hasStatefulTx || hasAi
          ? `[${code2}] 前置 <2ms 实体查库防幻觉拦截、unresolved_streak >= 2 熔断升级、action_token 两步幂等确认与 version 乐观锁 (409 Conflict)，并在响应输出结构化 cards 富卡片数组`
          : `[${code2}] 严格执行边界参数校验、越权拦截 (403) 与幂等/重试防护`,
      ],
      requiredPortalIds: reqPortals,
      featureIds: sFeats.slice(third, third * 2).map(f => f.id),
    })
    buckets.push({
      slug: `${wPrefix}us${usNum}-3-${sp.portalId}-${hasFrontend ? 'portal-cards' : 'surface-integration'}`,
      storyCode: code3,
      usNum,
      subSliceRole: hasFrontend ? 'portal_and_rich_cards' : 'full_vertical',
      title: hasFrontend
        ? `[${code3}] ${sp.portalTitle} · 宿主业务场景、生成式富业务卡片与端到端微交互`
        : `[${code3}] ${sp.portalTitle} · 外部契约集成与全链路健壮性收口`,
      portalId: hasFrontend ? sp.portalId : undefined,
      portalTitle: sp.portalTitle,
      nodes: sp.archNodes.length ? sp.archNodes : combinedNodes.slice(0, 1),
      ownedFiles: stackSpec.edgeFiles,
      uiAnchors: hasFrontend
        ? [
            ...sp.uiAnchors,
            '调用 /ui-kit/ui-kit.js 预置的 renderRichCard(card) 渲染实体核验卡、带 actionToken 的二次确认卡、步骤诊断卡与链路耗时条，调用 renderSafeMarkdown() 消除裸露星号',
          ]
        : [],
      seedRequirements: [
        hasFrontend
          ? `[${code3}] 在 [data-portal-panel="${sp.portalId}"] 完整还原宿主业务场景与富卡片实时联动`
          : `[${code3}] 完成端到端接口/命令行调用闭环与超时/故障注入恢复验证`,
      ],
      requiredPortalIds: reqPortals,
      featureIds: sFeats.slice(third * 2).map(f => f.id),
    })
  })

  if (buckets.length > 0) {
    buckets.forEach((b, i) => { b.isFinal = i === buckets.length - 1 })
  }

  const deepMode = anySubSliced || isIncrementalWave || Boolean(opts.referenceBlueprintSummary)
  const testPrefix = isIncrementalWave ? `wave${waveNumber}-slice` : 'slice'
  const waveNewTestFiles = buckets.map((b, i) => resolveStackSliceSpec(ecosystem, hasFrontend, 1, '').testPath(testPrefix, i, b.slug))
  const allSliceTestFiles = waveNewTestFiles

  const buildMilestones: import('./contracts.ts').MilestoneSpec[] = buckets.map((b, idx) => {
    const order = idx + 1
    const testFile = allSliceTestFiles[idx]
    const cumulativeTestFiles = [...lockedPriorTests, ...allSliceTestFiles.slice(0, order)]
    const archNodeIds = b.nodes.map(n => n.id)
    const archNodeTitles = b.nodes.map(n => n.title)
    const codeDirs = [...new Set([...b.ownedFiles, ...b.nodes.map(n => n.codeDir).filter((x): x is string => Boolean(x))])]
    const apis = [...new Set(b.nodes.flatMap(n => n.apis ?? []))]
    const tables = [...new Set(b.nodes.flatMap(n => n.tables ?? []))]
    const capabilityCodes = [...new Set(b.nodes.flatMap(n => (n.capabilities ?? []).map(c => c.toUpperCase())))]
    const hasHighRiskL2 = b.nodes.some(n => n.kind === 'tx' || n.kind === 'risk') ||
      capabilityCodes.some(code => capByCode.get(code)?.risk_level === 'L2')

    const qaPolicy: import('./contracts.ts').MilestoneQaPolicy = b.isFinal
      ? (hasFrontend ? 'full_cdp_and_cold_qa' : 'high_risk_regression')
      : hasHighRiskL2
      ? 'high_risk_regression'
      : 'prefix_regression'

    const qaPolicyLabel = b.isFinal
      ? (hasFrontend
          ? `🌐 双阶段终局总审：全量 ${allSliceTestFiles.length} 套 API+UI 双轨测试 + Chrome CDP 多端点击冒烟 + 独立 QA 原型还原度终审`
          : `🔍 无界面终局总审：全量 ${allSliceTestFiles.length} 套后端/CLI 回归契约测试 + 独立 QA 边界校验终审`)
      : `⚡ 垂直故事回归：累进跑 ${cumulativeTestFiles.slice(0, 2).join('..')}${order > 2 ? `+${order - 2}` : ''}（验证接口契约、权限与状态机边界）`

    const nodeSpecLines = b.nodes.map(n =>
      `- [${n.id} · ${n.lane}] ${n.title}：${n.subtitle || ''}｜接口：${(n.apis || []).join(', ') || '按 M1 契约'}｜表：${(n.tables || []).join(', ') || '-'}`
    ).join('\n')

    const designRefBlock = !hasFrontend
      ? `【无前端/API/CLI 架构事实源】只读目录 \`_upstream/design-specs/\` 已挂载 \`01-prd.md\` 与 \`03-tasks.md\`，严格按 ${ecosystem.toUpperCase()} 栈惯用法实现，严禁生造多余 HTML 门户或控制台调试表单。`
      : manifest.hasPrototype
      ? `【上游原型与交互规格事实源（必读）】只读目录 \`_upstream/design-specs/\` 已挂载 \`01-prd.md\`、\`01-interaction-spec.md\`、\`01-prototype.html\`（高保真原型完整源码）与 \`03-tasks.md\`。前端实现必须直接继承原型的视觉层次、CSS Token（${manifest.cssTokens.slice(0, 5).join('; ') || '#2563EB 工业蓝'}）与微交互细节，严禁另起炉灶写成简陋表单或接口调试页！`
      : `【上游设计事实源】请对齐 \`_upstream/design-specs/\` 中的 PRD、交互规格与 \`03-tasks.md\` 实施计划，采用克制工业蓝 #2563EB 高密度工作台风格，严禁把界面写成接口自测调试台！`

    const roleInstructions = !hasFrontend
      ? [
          `【${b.storyCode} · ${ecosystem.toUpperCase()} 后端/CLI 模块交付硬要求】`,
          `1) 聚焦本切片文件 ${b.ownedFiles.join('、')}，遵循 ${ecosystem.toUpperCase()} 习惯分层与错误显式返回，保持与前序切片 100% 兼容；`,
          `2) 核心边界：${b.seedRequirements.join('；')}；`,
          `3) 运行 ${foundLayout.verifyHint} 及累积契约测试验证全部绿灯。`,
        ].join('\n')
      : b.isFoundation
      ? [
          `【S1 底座 + ${hasSearchIndex ? '原生倒排索引种子 + ' : ''}多端应用壳层硬要求】`,
          `1) 存储与安全：实现 src/db.mjs（SQLite WAL 核心表${hasSearchIndex ? ' + FTS5 全文倒排索引虚拟表' : ''}${hasStatefulTx ? ' + version INTEGER DEFAULT 1 乐观锁列' : ''}）、src/security/index.mjs（scrypt + HMAC + audit）、src/gateway/index.mjs（req.body 解析、X-Trace-Id、滑动限流、Bearer 鉴权提取）与 GET /api/health；`,
          `2) 通用静态托管铁律：src/server.mjs 必须通用托管 public/ 目录下所有安全静态文件（含 /ui-kit/*、/cards/*、/portal-us*.js 等一切 public/ 子路径，校验路径不逃逸 public/ 即可，严禁写死仅 3 个文件的白名单！）；`,
          `3) 开箱业务种子铁律（src/seed.mjs）：${b.seedRequirements.join('；')}；并提供 GET /api/v1/tenants 等基础查询接口供前端首屏自动选中默认种子租户；`,
          `4) 多端导航应用壳层（public/index.html + public/style.css + public/app.js）：渲染品牌顶栏、租户/角色切换器${hasAi ? '、P15 透明徽章' : ''}，以及全部业务门户的桌面可见顶栏切换按钮（${storyPortals.map(p => `<button role="tab" data-portal="${p.portalId}">${p.portalTitle}</button>`).join(' ')}）和对应面板容器（${storyPortals.map(p => `<section data-portal-panel="${p.portalId}">`).join(' ')}），严禁渲染“鉴权演示 / 演示 401 与 200”等研发调试框！`,
        ].join('\n')
      : b.subSliceRole === 'domain_core'
      ? [
          `【${b.storyCode} 模块化子切片（1/3 · 领域数据内核${hasSearchIndex ? '与原生倒排/规模种子引擎' : ''}）硬要求】`,
          `1) 严禁把领域算法堆进路由文件！必须在 ${b.ownedFiles[0]} 中封装高内聚领域内核（导出清晰的查询、聚合${hasSearchIndex ? '、FTS5 BM25 检索' : ''}与事务原子函数），并在 src/db.mjs / src/seed.mjs 补齐对应表索引与多品类饱满业务种子；`,
          `2) 保持前序切片与存量代码 100% 向后兼容，确保本切片只读测试 ${testFile} 全部绿灯通过！`,
        ].join('\n')
      : (b.subSliceRole === 'domain_and_guards' || b.subSliceRole === 'guards_and_routes')
      ? [
          `【${b.storyCode} 模块化子切片（前置防幻觉卫兵 + 状态机${hasStatefulTx ? ' + 乐观锁' : ''} HTTP 路由）硬要求】`,
          `1) 前置确定性卫兵（src/guards/）：在调用外部依赖或执行变更前做实体存在性核验（虚构不存在的编号/ID 确定性返回 404/未核验提示，0% 幻觉）；${hasAi ? '维护会话 unresolved_streak 连续未决计数（>=2 自动熔断升级并生成交接包）；' : ''}`,
          `2) 并发与两步幂等保护：写操作支持 ${hasStatefulTx ? 'action_token 两阶段幂等确认，状态流转统一校验数据库 version 乐观锁（409 Conflict）' : '参数合法性与幂等/并发边界保护'}；`,
          `3) 结构化生成式富卡片输出（src/routes-* 并在 src/server.mjs 挂载）：关键业务响应同步输出结构化 cards 数组（type: 'entity' | 'confirm' | 'steps' | 'trace' | 'internal_note'），供下一前端子切片直接用 renderRichCard() 渲染！`,
        ].join('\n')
      : b.subSliceRole === 'portal_and_rich_cards'
      ? [
          `【${b.storyCode} 模块化子切片（宿主业务场景 + 生成式富业务卡片 + 微交互闭环）硬要求】`,
          `1) 独立前端组件与门户模块（写入 ${b.ownedFiles.filter(f => f.startsWith('public/')).join('、')} 并在 public/index.html 挂载 <script type="module" src="/portal-us${b.usNum}.js"></script>，切勿破坏其他门户脚本！）：在 [data-portal-panel="${b.portalId}"] 内完整还原「${b.portalTitle}」宿主业务场景与以下必选微交互：`,
          ...b.uiAnchors.map((ua, ui) => `   - (${ui + 1}) ${ua}`),
          `2) 精工富卡片与反 AI 味纪律：直接 import { dsIcon, renderSafeMarkdown, renderRichCard, setButtonLoading, showDsToast } from '/ui-kit/ui-kit.js'，将后端返回的 cards 渲染为实体核验卡、带 actionToken 幂等锁的二次确认卡、步骤诊断卡与 Trace 耗时瀑布条；样式统一收敛在单一 public/style.css，严禁新建 _append.css！`,
        ].join('\n')
      : [
          `【${b.storyCode} 后端 + 前端同步垂直闭环硬要求（缺一不可！）】`,
          `1) 后端模块（src/routes-us${b.usNum}.mjs 并在 src/server.mjs 挂载路由）：完整实现本故事对应的 HTTP 路由、真实 SQLite 持久化与跨租户 RBAC 校验（当 req.auth 存在且 tenant_id 不匹配时返回 403 并写 security 审计；保持前序切片所有接口 100% 向后兼容，确保 src/seed.mjs 预置数据也可直接被本切片检索/查询/操作）；`,
          `2) 前端门户高保真还原（独立写入 public/portal-us${b.usNum}.js 并在 public/index.html 通过 <script type="module" src="/portal-us${b.usNum}.js"></script> 加载，切勿破坏前序已完成的 portal-us*.js！）：在 [data-portal-panel="${b.portalId}"] 容器内完整还原「${b.portalTitle}」真实业务界面与以下必选微交互控件：`,
          ...b.uiAnchors.map((ua, ui) => `   - (${ui + 1}) ${ua}`),
          `3) 交互真实性：所有按钮、弹窗/抽屉（禁 window.alert/confirm/prompt）、列表与状态流转均真实调用后端 API 并即时刷新 DOM，首屏自动展示开箱种子数据，达到直接可交付给真实客户使用的成熟产品完成度！`,
        ].join('\n')

    const goal = [
      `【本切片垂直交付定位：${b.storyCode} · ${b.title}】`,
      `本轮聚焦读写文件清单（ownedFiles，控制在单文件 ≤320 行高内聚防截断）：${b.ownedFiles.join('、')}。`,
      opts.referenceBlueprintSummary || '',
      designRefBlock,
      nodeSpecLines ? `承接架构节点：\n${nodeSpecLines}` : '',
      roleInstructions,
      `【双轨回归门禁要求】必须通过只读契约测试：${cumulativeTestFiles.join('、')}（严禁修改 test/ 目录）。利用注入的存量文件导出签名摘要快速定位接口，切勿花 20 步重复通读全仓！校验语法（${foundLayout.verifyHint}）零报错后交卷。`,
    ].filter(Boolean).join('\n\n')

    const sId = isIncrementalWave ? `W${waveNumber}-S${order}` : `S${order}`
    return {
      id: sId,
      title: `${isIncrementalWave ? `Wave ${waveNumber} ` : ''}垂直切片 ${order}/${buckets.length} · ${b.title}`,
      stageKind: 'build',
      repoId,
      goal,
      featureIds: b.featureIds,
      sliceOrder: order,
      testFile,
      cumulativeTestFiles,
      archNodeIds,
      archNodeTitles,
      capabilityCodes,
      codeDirs,
      apis,
      tables,
      hasHighRiskL2,
      qaPolicy,
      qaPolicyLabel,
      storyCode: b.storyCode,
      portalId: b.portalId,
      portalTitle: b.portalTitle,
      ownedFiles: b.ownedFiles,
      uiAnchors: b.uiAnchors,
      seedRequirements: b.seedRequirements,
      requiredPortalIds: b.requiredPortalIds,
      subSliceRole: b.subSliceRole,
      waveNumber,
      ...(lockedPriorTests.length ? { lockedPriorTestFiles: lockedPriorTests } : {}),
    }
  })

  const sliceContractSummary = buildMilestones.map(m =>
    `- ${m.testFile} → 对应 ${m.id}（${m.storyCode}：${m.portalTitle || '底座与多端应用壳层'}｜目标文件：${(m.ownedFiles ?? []).slice(0, 4).join(', ')}｜架构节点：${(m.archNodeTitles ?? []).join(' / ') || '全局底座'}）`
  ).join('\n')

  const designPath = isIncrementalWave ? `docs/02-design-wave${waveNumber}.md` : 'docs/02-design.md'
  const m1Id = isIncrementalWave ? `W${waveNumber}-M1` : 'M1'
  const m2Id = isIncrementalWave ? `W${waveNumber}-M2` : 'M2'

  const m1: import('./contracts.ts').MilestoneSpec = {
    id: m1Id,
    title: hasFrontend
      ? `${isIncrementalWave ? `Wave ${waveNumber} 增量` : '全栈'}四维深度实现契约冻结（模块拓扑 + 状态机乐观锁 + 富业务卡片 + FTS5/规模种子）`
      : `${isIncrementalWave ? `Wave ${waveNumber} 增量` : `${ecosystem.toUpperCase()} 工程`}契约冻结（模块拓扑 + 数据/边界状态机 + 接口契约）`,
    stageKind: 'design',
    repoId,
    artifactPath: designPath,
    qaPolicy: 'peer_review',
    qaPolicyLabel: '👥 深度契约结构核验 + 跨角色同行评审（冻结模块边界、接口与边界故障处理）',
    waveNumber,
    deepContract: deepMode,
    goal: hasFrontend
      ? [
          `先查阅只读目录 \`_upstream/design-specs/\` 中的已定盘设计资产（\`01-prd.md\`、\`01-interaction-spec.md\`、\`01-prototype.html\`、\`03-tasks.md\`）${isIncrementalWave ? '及当前仓库已交付的前序波次存量代码与 docs/02-design.md' : ''}，编写 \`${designPath}\`（控制在 220–450 行高密度表格契约内）。`,
          opts.referenceBlueprintSummary || '',
          isIncrementalWave
            ? `【Wave ${waveNumber} 存量增量演进铁律】必须单列「存量代码复用与改动范围」章节（明确复用的既有表/路由/前端门户，严禁破坏前序已锁定的 ${lockedPriorTests.length} 套回归测试：${lockedPriorTests.join('、')}）。`
            : '',
          '必须完整包含核心章节与【四维深水区工程契约表】：（1）「模块化领域与卫兵目录拓扑」（含 src/domains/* 领域内核、src/guards/* 前置卫兵、src/routes-* 路由、public/cards/* 与 public/portal-* 模块职责表，以及 src/server.mjs 监听 PORT + HARNESS_TEST_DATA_DIR 与 GET /api/health P15 integrations 挂牌清单）；（2）「数据模型、多轮状态机熔断与乐观版本锁矩阵」（核心 SQLite 表含 version INTEGER DEFAULT 1、前置 <2ms DB 实体存在性核验防幻觉、unresolved_streak >= 2 自动升级熔断规则、action_token 两步幂等确认及 409 Conflict 并发冲突约定）；（3）「接口契约与生成式富业务卡片载荷契约」（按各切片精确冻结 HTTP 路径、请求/响应顶层 JSON 字段名、状态码及 cards: [{ type: "entity"|"confirm"|"steps"|"trace"|"internal_note", title, fields, actionToken, steps, spans }] 富卡片结构，前端直接对接 renderRichCard）；（4）「原生倒排索引（SQLite FTS5）与规模化开箱种子契约」（src/seed.mjs 默认示范租户、多角色账号、≥8 条多品类已建 FTS5 索引的真实业务记录与多状态待处理单据，及 `[data-portal="<portalId>"]` 多端 UI 还原约定）。',
          `全栈切片映射关系如下：\n${sliceContractSummary}`,
        ].filter(Boolean).join('\n\n')
      : [
          `先查阅 \`_upstream/design-specs/\` 中的 \`01-prd.md\` 与 \`03-tasks.md\`${isIncrementalWave ? '及当前仓库前序代码' : ''}，编写 \`${designPath}\`（适配 ${ecosystem.toUpperCase()} 无前端运行栈）。`,
          opts.referenceBlueprintSummary || '',
          isIncrementalWave
            ? `【Wave ${waveNumber} 增量演进】单列「存量代码复用与改动范围」并保护已锁定回归测试：${lockedPriorTests.join('、')}。`
            : '',
          '必须明确冻结：（1）模块目录职责表（无前端多余文件）；（2）核心数据结构/数据库 Schema、并发冲突与边界错误码策略；（3）API / RPC / CLI 命令输入输出契约与失败退出规范；（4）配置校验与可重复测试夹具。',
          `切片映射关系如下：\n${sliceContractSummary}`,
        ].filter(Boolean).join('\n\n'),
    featureIds: [],
  }

  const m2: import('./contracts.ts').MilestoneSpec = {
    id: m2Id,
    title: hasFrontend
      ? `${isIncrementalWave ? `Wave ${waveNumber} ` : ''}独立 QA 双轨与对抗性深度契约测试预埋（${allSliceTestFiles.length} 套 API + 状态机并发 + UI 只读测试卷）`
      : `${isIncrementalWave ? `Wave ${waveNumber} ` : ''}独立 QA 对抗性契约测试预埋（${allSliceTestFiles.length} 套 ${ecosystem.toUpperCase()} 只读测试卷）`,
    stageKind: 'qa_contract',
    repoId,
    cumulativeTestFiles: allSliceTestFiles,
    qaPolicy: 'sliced_contract_lock',
    qaPolicyLabel: hasFrontend
      ? `🔒 独立 QA 对抗性锁卷：预埋 ${allSliceTestFiles.length} 套「真接口 + 虚构实体防幻觉 + 未决熔断/409乐观锁 + 富卡片门户」只读测试`
      : `🔒 独立 QA 对抗性锁卷：预埋 ${allSliceTestFiles.length} 套 ${ecosystem.toUpperCase()}「边界拒答 + 并发/幂等 + 契约断言」只读测试`,
    waveNumber,
    adversarialQaDepth: deepMode,
    ...(lockedPriorTests.length ? { lockedPriorTestFiles: lockedPriorTests } : {}),
    goal: hasFrontend
      ? [
          `阅读 ${m1Id} 落盘的 ${designPath} 与 _upstream/design-specs/03-tasks.md，严格按切片在 test/ 目录下分别创建以下 ${allSliceTestFiles.length} 个零依赖 node:test 测试文件（切勿合并为单文件${lockedPriorTests.length ? `，且严禁修改前序波次已锁定的测试文件：${lockedPriorTests.join('、')}` : ''}）：`,
          sliceContractSummary,
          '【双轨 + 四大对抗性深水区契约测试铁律（根治“玩具级 Happy-Path 浅层代码”）】：',
          `1) 后端真链路、持久化与规模种子就绪：每个测试通过 child_process.spawn 拉起 node src/server.mjs（随机空闲 PORT + 临时 HARNESS_TEST_DATA_DIR，t.after 中 SIGTERM 清理），严格按 ${designPath} 冻结的路由与顶层字段断言持久化、开箱种子就绪（GET /api/v1/tenants 等默认非空）、动态随机词检索差分与 /api/health integrations 诚实挂牌；`,
          `2) 对抗性行为深度断言（外环 checkQaContractDepth 必检，至少覆盖）：`,
          `   - [防幻觉与边界拒答] 传入数据库中不存在的虚构单号/实体 ID 或越权租户请求，断言确定性返回 404/未核验提示或 403（绝不编造虚假实体状态）；`,
          `   - [多轮状态流转与未决熔断] 断言多步状态迁移或连续未决（unresolved_streak >= 2）自动触发升级/交接状态；`,
          `   - [并发乐观锁与两步幂等] 断言过期 version 更新返回 409 Conflict，或重复提交相同 idempotency / action_token 保持幂等不重复执行；`,
          `3) 前端门户还原、富业务卡片与反调试页断言：`,
          `   - 在底座/首片测试中断言 GET / 返回 200 HTML，包含全部规划的门户标签（${allPortalIds.map(id => `data-portal="${id}"`).join('、')}）及面板容器（${allPortalIds.map(id => `data-portal-panel="${id}"`).join('、')}），且不含“演示 401 / 接口调试台”字样；`,
          '   - 在前端门户子切片测试中请求对应 `/portal-us*.js`，断言返回 200 JS（长度 ≥ 400 字符）且真实引用该故事核心 `/api/v1/...` 接口与 `data-portal-panel` / `renderRichCard` 组件能力。',
          '严禁在本阶段创建或修改 src/、public/ 文件！注意 .mjs 为 ES Module，严禁裸调 CommonJS require()（请使用 Node 22 原生全局 fetch() 或顶层 import http from "node:http"）。使用 node --check 校验全部测试文件语法零报错后立即调用 submit_deliverable。',
        ].join('\n\n')
      : [
          `阅读 ${m1Id} 落盘的 ${designPath} 与 _upstream/design-specs/03-tasks.md，严格按切片创建以下 ${allSliceTestFiles.length} 个 ${ecosystem.toUpperCase()} 独立只读契约测试文件：`,
          sliceContractSummary,
          `【${ecosystem.toUpperCase()} 对抗性契约测试铁律】：覆盖不存在 ID/非法输入边界拒答（404/403/400/非0退出）、多步状态或错误恢复、并发/幂等边界、以及接口响应 Schema / CLI stdout 契约，禁止修改被测源码目录。`,
        ].join('\n\n'),
    featureIds: [],
  }

  const complexityTableLines = storyComplexityReport.length
    ? [
        `## 复杂度预算与自适应子切片评估矩阵`,
        `| 用户故事 | 目标门户 | 领域引擎数 | 验收条款数 | 复杂度评分 | 拆分子切片 (${buckets.length} 片) |`,
        `| --- | --- | --- | --- | --- | --- |`,
        ...storyComplexityReport.map(r =>
          `| \`${r.storyCode}\` | \`${r.portalId}\` (${r.portalTitle}) | ${r.domainNodeCount} | ${r.featureCount} | ${r.complexityScore} | ${r.subSliceCodes.map(c => `\`${c}\``).join(' → ')} |`
        ),
        ``,
      ]
    : []

  // Render GitHub Spec-Kit / Superpowers style docs/03-tasks.md WBS plan
  const tasksMarkdown = [
    `# 全栈垂直用户故事与自适应子切片实施计划书（docs/03-tasks.md · Wave ${waveNumber}${opts.waveTitle ? ` · ${opts.waveTitle}` : ''}）`,
    ``,
    `> 拆单策略：**${isIncrementalWave ? `Wave ${waveNumber} 存量锁卷增量演进（锁定 ${lockedPriorTests.length} 套前序测试）` : 'Foundation（底座 + FTS5 规模种子 + 多端壳层）'} → 自适应复杂度预算子切片交付（领域内核 + 状态机并发卫兵 + 生成式富卡片前端 + 对抗性双轨测试）**`,
    `> 设计事实源：\`_upstream/design-specs/\`（PRD: ${opts.prdMarkdown ? '已挂载' : '摘要'} · 微交互规格: ${manifest.hasInteractionSpec ? '已挂载' : '内置规范'} · Sora 高保真原型: ${manifest.hasPrototype ? `已挂载 (${Math.round(manifest.prototypeBytes / 1024)} KB)` : '标准精工原语规范'}）`,
    manifest.cssTokens.length ? `> 原型继承 CSS Tokens：\`${manifest.cssTokens.slice(0, 8).join('; ')}\`` : '',
    opts.referenceBlueprintSummary ? `> 标杆定标基线：${opts.referenceBlueprintSummary.split('\n')[0]}` : '',
    ``,
    ...complexityTableLines,
    `## 阶段总览与深水区防退化纪律`,
    `1. **复杂度预算子切片（破除单文件浅层天花板）**：简单故事保持单切片端到端闭环；重度业务域自动拆分为 \`src/domains/*\`（领域内核与原生 FTS5 索引）、\`src/guards/*\`（前置防幻觉/连续未决熔断/乐观锁）与 \`public/portal-*\`（宿主场景与 \`renderRichCard\` 生成式富卡片），单文件严控 \`<=320\` 行。`,
    `2. **开箱即用规模种子铁律**：空库首次启动自动写入默认示范租户、多角色账号、已建好 FTS5 索引的多分类业务文档与多状态示范单据，用户打开浏览器第一秒即可完整交互。`,
    `3. **反调试页与零裸露 Markdown 铁律**：正式界面严禁出现“鉴权演示 / 演示 401 与 200 / 健康探针 JSON 调试台”，所有富文本统一走 \`renderSafeMarkdown()\`，结构化业务操作统一走 \`renderRichCard()\`。`,
    ``,
    `## 前置四维深度契约与对抗性双轨锁卷阶段`,
    `- **${m1.id} · ${m1.title}** → 产出 \`${designPath}\`（冻结模块化目录、防幻觉熔断状态机与乐观锁、富业务卡片 Schema 与 FTS5 规模种子契约）`,
    `- **${m2.id} · ${m2.title}** → 独立 QA 一次性产出并 SHA-256 只读锁定：${allSliceTestFiles.map(f => `\`${f}\``).join('、')}${lockedPriorTests.length ? `（同时永久回归前序波次只读测试：${lockedPriorTests.map(f => `\`${f}\``).join('、')}）` : ''}`,
    ``,
    `## 垂直与模块化增量开发切片明细（Bite-Sized File-Level Tasks）`,
    ...buildMilestones.map(m => [
      `### ${m.id} · ${m.title}`,
      `- **故事代号**：\`${m.storyCode}\`（角色定位：\`${m.subSliceRole || 'full_vertical'}\`）${m.portalId ? ` ｜ **目标门户**：\`[data-portal="${m.portalId}"]\`（${m.portalTitle}）` : ''}`,
      `- **负责文件（ownedFiles）**：${(m.ownedFiles ?? []).map(f => `\`${f}\``).join('、')}`,
      `- **承接架构节点**：${(m.archNodeTitles ?? []).join('、') || '全局底座'}`,
      `- **关联需求条款**：${(m.featureIds ?? []).join('、') || '全局基础设施'}`,
      ...(m.uiAnchors?.length ? [`- **前端原型与富卡片必选还原项（uiAnchors）**：`, ...m.uiAnchors.map(a => `  - [ ] ${a}`)] : []),
      `- **工程深度与种子要求**：`,
      ...(m.seedRequirements ?? []).map(s => `  - [ ] ${s}`),
      `- **累进验收测试卷**：执行 ${(m.cumulativeTestFiles ?? []).map(f => `\`${f}\``).join(' + ')}`,
      ``,
    ].join('\n')),
  ].filter(Boolean).join('\n')

  const estimatedStepsBudget =
    (deepMode ? 16 : 12) +
    (allSliceTestFiles.length > 4 || deepMode ? Math.min(28, Math.max(18, allSliceTestFiles.length * 3 + 4)) : 16) +
    buildMilestones.length * 30
  const estimatedTokensBudget = {
    low: Math.round((estimatedStepsBudget * 5500) / 10000) * 10000,
    high: Math.round((estimatedStepsBudget * 11500) / 10000) * 10000,
  }

  return {
    mode: 'vertical_story',
    totalSlices: buildMilestones.length,
    waveNumber,
    deepMode,
    estimatedStepsBudget,
    estimatedTokensBudget,
    storyComplexityReport,
    qaSummary: `双轨对抗性 QA 锁卷（${m2.id} 预埋 ${allSliceTestFiles.length} 套只读测试${lockedPriorTests.length ? ` + 继承锁定 ${lockedPriorTests.length} 套前序波次测试` : ''}）+ 复杂度自适应子切片交付 + 终局 Chrome CDP 审美/多端冒烟双签终审`,
    designManifest: manifest,
    tasksMarkdown,
    milestones: [m1, m2, ...buildMilestones],
  }
}
