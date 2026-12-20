// Curated Built-in Design System Theme Presets & Page Layout Blueprints (v0.18)
// Eliminates generic AI purple/neon slop and gives Sora deterministic high-craft visual foundations.

export type DesignPreset = {
  id: 'dark-stage' | 'crisp-saas' | 'commerce-grid' | 'ops-console' | 'editorial-warm'
  name: string
  category: string
  summary: string
  tokens: Record<string, string>
  typography: string
  layoutRules: string[]
  antiPatterns: string[]
}

export const DESIGN_PRESETS: Record<DesignPreset['id'], DesignPreset> = {
  'dark-stage': {
    id: 'dark-stage',
    name: '暗色沉浸舞台 · 文娱票务',
    category: '演出票务 / 影音娱乐 / 赛事选座',
    summary: '深炭黑画布突出高辨识度舞台与座位三态，高饱和品牌红作唯一核心行动强调，严格保证正文对比度 ≥4.5:1。',
    tokens: {
      '--bg-canvas': '#0B0E14',
      '--bg-surface': '#151A23',
      '--bg-elevated': '#1F2733',
      '--border-subtle': '#2B3545',
      '--text-primary': '#F5F7FA',
      '--text-secondary': '#A7B0BE',
      '--brand-primary': '#FF1268',
      '--brand-hover': '#E50E5B',
      '--seat-available': '#2EE6A8',
      '--seat-locked': '#FFB020',
      '--seat-sold': '#475569',
      '--danger': '#EF4444',
    },
    typography: '系统无衬线 + 所有价格/倒计时/座位号强制 font-variant-numeric: tabular-nums；主标题 20–24px，卡片标题 15px，正文 14px，角标 ≥12px。',
    layoutRules: [
      '详情/选座页：桌面端 1280px 采用「左侧沉浸舞台与座位网格（自适应）+ 右侧固定 340–360px 结算抽屉」；375px 手机端切换为「顶部精简舞台 + 底部两行固定结算条」。',
      '所有写操作（如锁座、支付）配清晰的二次确认弹层与实时倒计时进度条，不用原生 alert/confirm。',
      '必须提供顶部状态切换条（正常态 / 空态 / 409冲突态），便于直接点击验证全部交互态。',
    ],
    antiPatterns: [
      '严禁紫粉霓虹渐变（如 #7C3AED→#EC4899）、弥散发光光晕、无意义玻璃拟态堆砌。',
      '严禁深色背景上使用低对比度灰字（对比度不得低于 4.5:1）。',
    ],
  },
  'crisp-saas': {
    id: 'crisp-saas',
    name: '极简克制亮色 · SaaS / 协作工具',
    category: 'B2B SaaS / 项目管理 / 个人效率工具',
    summary: '对标 Linear / Stripe 的克制亮色体系：纯白卡片 + 极浅灰画布 + 1px 细描边 + 清晰的蓝/绿语义状态。',
    tokens: {
      '--bg-canvas': '#F7F9FC',
      '--bg-surface': '#FFFFFF',
      '--bg-elevated': '#F1F5F9',
      '--border-subtle': '#DCE3EE',
      '--text-primary': '#182230',
      '--text-secondary': '#5B6779',
      '--brand-primary': '#2563EB',
      '--brand-hover': '#1D4ED8',
      '--success': '#0F766E',
      '--warning': '#D97706',
      '--danger': '#DC2626',
    },
    typography: '正文 14px / 1.55 行高，表格 13px，数值与日期统一 tabular-nums，圆角 8–10px，8px 间距栅格。',
    layoutRules: [
      '顶栏或细左栏导航 + 主工作区头部工具条 + 高信息密度卡片/表格，严禁空洞营销大 Hero 占屏。',
      '375px 窄屏自动折叠侧栏为顶部横向标签栏，表格包裹 overflow-x: auto。',
    ],
    antiPatterns: [
      '禁止重阴影浮雕、彩色彩虹卡片背景、无层次的大段纯文字。',
    ],
  },
  'commerce-grid': {
    id: 'commerce-grid',
    name: '高转化电商 · 商品列表与结算',
    category: '电商零售 / 团购 / 预约商城',
    summary: '高信任白底卡片流、清晰的价格层级（红/黑主价 + 划线原价）与一屏直达的筛选和购物车抽屉。',
    tokens: {
      '--bg-canvas': '#F6F7FB',
      '--bg-surface': '#FFFFFF',
      '--bg-elevated': '#F1F3F9',
      '--border-subtle': '#E2E8F0',
      '--text-primary': '#111827',
      '--text-secondary': '#6B7280',
      '--brand-primary': '#E11D48',
      '--brand-hover': '#BE123C',
      '--success': '#10B981',
      '--warning': '#F59E0B',
      '--danger': '#EF4444',
    },
    typography: '价格主数字 18–20px 加粗等宽数字，卡片标题最多 2 行截断，筛选标签 13px。',
    layoutRules: [
      '顶部搜索与分类胶囊栏 + 桌面 4 列/手机 2 列商品卡片网格 + 右侧/底部结算确认抽屉。',
    ],
    antiPatterns: [
      '禁止花哨闪烁促销动效与杂乱角标堆叠。',
    ],
  },
  'ops-console': {
    id: 'ops-console',
    name: '专业运营后台 · ERP 与风控控制台',
    category: 'ERP / 进销存 / 运维与审计后台',
    summary: '深石板左侧导航 + 纯白数据画布 + 4 格 KPI 指标带 + 可筛选高密度数据表与内联校验抽屉。',
    tokens: {
      '--bg-sidebar': '#0F172A',
      '--bg-canvas': '#F8FAFC',
      '--bg-surface': '#FFFFFF',
      '--border-subtle': '#CBD5E1',
      '--text-primary': '#0F172A',
      '--text-secondary': '#475569',
      '--brand-primary': '#2563EB',
      '--success': '#15803D',
      '--warning': '#B45309',
      '--danger': '#B91C1C',
    },
    typography: '表格 13px、金额/库存/ID 一律等宽对齐，状态列采用「色点 + 文字」双重编码。',
    layoutRules: [
      '桌面端左侧 220px 垂直导航 + 右侧 KPI 指标条 + 筛选工具条 + 数据表；危险操作（删除/退款）必须二次确认弹窗。',
    ],
    antiPatterns: [
      '禁止表格无空态、无状态筛选、或用 alert/confirm 做二次确认。',
    ],
  },
  'editorial-warm': {
    id: 'editorial-warm',
    name: '温暖工具 · 内容社区与阅读',
    category: '内容社区 / 知识库 / 生活服务',
    summary: '暖白纸感底色 + 深炭墨正文 + 陶土橙克制强调，阅读舒适且富有品牌质感。',
    tokens: {
      '--bg-canvas': '#FAF8F5',
      '--bg-surface': '#FFFFFF',
      '--bg-elevated': '#F3EFE9',
      '--border-subtle': '#E5DFD5',
      '--text-primary': '#1C1917',
      '--text-secondary': '#57534E',
      '--brand-primary': '#C2410C',
      '--brand-hover': '#9A3412',
      '--success': '#15803D',
      '--warning': '#B45309',
      '--danger': '#B91C1C',
    },
    typography: '正文 15px / 1.7 行高，标题留白呼吸感强，卡片 10px 圆角。',
    layoutRules: [
      '居中可读栏宽（max-width: 1080px）+ 清晰的阅读目录/分类导航 + 轻盈操作条。',
    ],
    antiPatterns: [
      '禁止生硬纯黑纯蓝工业感配色。',
    ],
  },
}

export const PAGE_LAYOUT_BLUEPRINTS = [
  '列表检索页：顶栏搜索 + 多维筛选胶囊 + 响应式卡片网格 + 空态引导按钮',
  '沉浸选座/核心交互页：桌面左图右 350px 固定结算栏；375px 下改为底部两行固定结算栏 + 二次确认弹层',
  '订单与支付页：顶部倒计时进度条 + 订单明细卡片 + 幂等凭证/实名脱敏 + 明确取消/重选返程入口',
  '管理后台页：左侧垂直导航 + 4 格 KPI 指标带 + 筛选表头 + 语义状态徽章 + 页内确认弹窗',
]

export function resolveDesignPreset(themeId?: string | null, hintText = ''): DesignPreset {
  if (themeId && Object.hasOwn(DESIGN_PRESETS, themeId)) {
    return DESIGN_PRESETS[themeId as DesignPreset['id']]
  }
  const lower = hintText.toLowerCase()
  if (/大麦|票务|选座|演出|舞台|音乐|dark|暗色|赛事/.test(lower)) return DESIGN_PRESETS['dark-stage']
  if (/erp|后台|管理|审计|进销存|控制台|admin/.test(lower)) return DESIGN_PRESETS['ops-console']
  if (/电商|商城|淘宝|商品|购物车|零售/.test(lower)) return DESIGN_PRESETS['commerce-grid']
  if (/社区|阅读|博客|内容|笔记/.test(lower)) return DESIGN_PRESETS['editorial-warm']
  return DESIGN_PRESETS['crisp-saas']
}

export function formatDesignPresetPrompt(preset: DesignPreset, lang: 'zh' | 'en' = 'zh'): string {
  const tokenLines = Object.entries(preset.tokens).map(([k, v]) => `  ${k}: ${v};`).join('\n')
  if (lang === 'en') {
    return [
      `[Design System Preset: ${preset.name} (${preset.id}) · Geist / Linear Standard]`,
      `- Category: ${preset.category}`,
      `- Summary: ${preset.summary}`,
      `- CSS variables (must define in :root):`,
      tokenLines,
      `- Typography: ${preset.typography} (strict 12/13/14/16/20/24px scale; 6/8/12/999px radii)`,
      `- Layout skeleton: ${preset.layoutRules.join('; ')}`,
      `- Component craft:`,
      `  1) Max 1 solid primary CTA per toolbar/footer; secondary actions use crisp shadow-as-border; single-line button copy with 15px linear SVG icons;`,
      `  2) No nested cards (>2 levels) and no thick border-left stripes; use borderless KPI strips and clean dividers;`,
      `  3) Enforce WCAG AA contrast (>=4.5:1) and render all Markdown safely without raw **stars**.`,
      `- Anti-patterns: ${preset.antiPatterns.join('; ')}`,
    ].join('\n')
  }
  return [
    `【预制设计体系主题包：${preset.name} (${preset.id}) · Geist / Linear 精工标准】`,
    `- 适用场景：${preset.category}`,
    `- 风格纲领：${preset.summary}`,
    `- CSS 变量基线（必须写入 :root 严格使用）：`,
    tokenLines,
    `- 排版规范：${preset.typography}（严格收敛在 12/13/14/16/20/24px 6 级阶梯与 6/8/12/999px 4 档圆角）`,
    `- 布局骨架：${preset.layoutRules.join('；')}`,
    `- 组件原语工艺（Geist / Linear Precision）：`,
    `  1) 按钮五级权重：每块工具栏/卡片页脚最多 1 个实心主按钮（顶部带 inset 0 1px 0 rgba(255,255,255,.16) 微高光），次按钮采用 0 0 0 1px 微阴影边（Shadow-as-Border），文案单行禁折行，配 15px 线性 SVG 图标（禁止塞杂乱 Emoji）；`,
    `  2) 去套娃分层：统计指标使用单层无框分割带（1px 竖线分隔），列表/表格使用细分割线，严禁 >2 层卡片套卡片，严禁 border-left: 3px+ 左彩条卡，严禁 1px border 叠加 >=16px 大弥散阴影鬼影卡；`,
    `  3) 对比度与富文本：正文与输入框占位符 WCAG AA 对比度 >=4.5:1；AI 气泡与说明文案必须经过安全 Markdown 解析渲染，严禁裸露 **星号**。`,
    `- 反模式禁令：${preset.antiPatterns.join('；')}`,
  ].join('\n')
}

export const ARCHITECTURE_PANORAMA_SPEC = {
  id: 'arch-panorama',
  name: '商业级全景架构图 · 可点击钻取',
  category: 'CTO / 架构评审全景蓝图（三栏贯穿 + 模块钻取 + 核心机制 + 演进路线）',
  summary: '清朗亮色高信息密度架构蓝图：左栏安全合规全链路贯穿 + 中央分层堆栈 + 右栏可观测运维全链路贯穿，所有核心模块均可点击展开契约、SLA 与降级细节。',
  tokens: {
    '--bg-canvas': '#EEF2F7',
    '--bg-surface': '#FFFFFF',
    '--border-subtle': '#D8E1EE',
    '--text-primary': '#141B29',
    '--text-secondary': '#526075',
    '--accent-ch': '#0284C7',
    '--accent-core': '#0F62FE',
    '--accent-rag': '#0F766E',
    '--accent-model': '#D97706',
    '--accent-eval': '#B91C1C',
    '--accent-sec': '#BE123C',
    '--accent-ops': '#334155',
  },
} as const

export function formatArchitecturePanoramaPrompt(lang: 'zh' | 'en' = 'zh'): string {
  const tokenLines = Object.entries(ARCHITECTURE_PANORAMA_SPEC.tokens).map(([k, v]) => `  ${k}: ${v};`).join('\n')
  if (lang === 'en') {
    return [
      `[Engineering-Grade 4-View Architecture Blueprint: ${ARCHITECTURE_PANORAMA_SPEC.name} (${ARCHITECTURE_PANORAMA_SPEC.id})]`,
      `- CSS variables (:root):`,
      tokenLines,
      '- **No empty PPT box diagrams — every node maps directly to code modules, routes, tables, and latency budgets**:',
      '  1. **Pinned Tech Stack Bar + 4 Switchable Views**:',
      '     - View 1 · System Architecture & Tech Stack Layers (5 tiers + interactive slide-out implementation drawer);',
      '     - View 2 · Interactive Sequence Flows (step-through controls + branch toggles + real payload inspection);',
      '     - View 3 · Data Model DDL & Repository Tree (keys/indexes + monorepo directory responsibilities);',
      '     - View 4 · Deployment Topology & Scale Simulator (MVP / Growth / Enterprise ADR transitions).',
      '  2. **Prohibitions**: Never cite unrelated template names, external CDNs, purple-pink neon gradients, or shallow stub drawers.',
    ].join('\n')
  }
  return [
    `【研发实现级 · 四视图工程架构蓝图规范：${ARCHITECTURE_PANORAMA_SPEC.name} (${ARCHITECTURE_PANORAMA_SPEC.id})】`,
    `- CSS 变量基线（写入 :root）：`,
    tokenLines,
    '- **反“虚空 PPT 盒子图”铁律（必须直接对标研发编码实现，绝不只画抽象概念方块）**：',
    '  1. **顶部技术栈锚定栏 + 四视图切换器**：顶部必须亮出本项目统一锁定的真实技术栈徽章（语言/前端框架/后端框架/数据库/向量/缓存队列/实时协议/部署方式），并提供 **4 个真实可切换的工程视图**：',
    '     - **View 1 · 🏗️ 系统架构与技术栈实现图**：严格 5 层（L1 三端前端 → L2 接入与实时网关 → L3 核心领域模块[1:1 对应真实 BC 代码目录] → L4 AI/RAG 与受控工具引擎 → L5 存储与基础设施），**每张模块卡必须明写具体技术框架 + 真实代码目录（如 `apps/api/src/bc02-rag/`）+ 协议/表名 + ms 预算**；点击任意卡片滑出右侧「研发实现抽屉」（代码入口、真实 API/WS 路由、JSON 请求响应示例、关联 SQL 表、异常处理与对应 ADR）；',
    '     - **View 2 · 🔀 核心工程流程推演（Interactive Sequence Flows）**：至少包含 3–4 条真实端到端工程流程（如：同步快路径 <800ms RAG 流式问答含缓存/降级分支、P13 L2 确认支付/退款弹窗挂起签名与幂等锁、高危转人工→交接包→WS 坐席双工接管、知识库切片→离线评测红线门禁），支持 **「▶ 逐步推演」步进 + 分支切换 + 点击任意流程节点查看该步真实代码/SQL/HTTP 载荷**；',
    '     - **View 3 · 🗄️ 数据模型 DDL 与代码仓目录（ER + SQL DDL + Monorepo Tree）**：交互式展示核心数据表卡片与外键关系（点击任意表看完整字段/主键/联合唯一索引/`tenant_id` 隔离 DDL）+ 完整代码仓目录树（点击目录看模块职责与依赖方向）；',
    '     - **View 4 · 🚀 物理部署拓扑与升档演进（Docker Compose + Scale Simulator）**：展示当前档位容器拓扑（端口/内存/健康检查/外部依赖）+ 可点击切换 **`MVP ≤50 QPS` / `Growth 50–500 QPS` / `Enterprise 1000+ QPS`** 直观对比哪些组件按 ADR 阈值平滑替换。',
    '  2. **绝对禁止**：严禁出现无关系统名（如把 Bench Vault 写成本项目名）、严禁外部 CDN、严禁紫粉渐变、严禁只写 10 字敷衍抽屉。',
  ].join('\n')
}

export const ETHAN_AI_ARCHITECTURE_SOP = {
  kind: 'playbook' as const,
  title: '商业级 AI 应用与多 Agent 系统架构 SOP',
  content: [
    '设计或评审任何商业级 AI 客服、RAG 问答、Copilot 或多 Agent 系统时，必须核对以下 6 条架构底座护城河：',
    '1. 快慢路径显式分离（保 <800ms TTFT）：同步对话主路径只走「网关鉴权/幂等 → 语义缓存(≥0.95) / 意图小模型(~10ms) → 混合检索精排 → 流式生成」；异步事件总线（Kafka/队列）仅用于日志埋点、离线质检、工单联动与记忆摘要，严禁把重型 MQ 往返塞进同步首字路径。',
    '2. RAG 检索八招与硬隔离：父小块切分（子块 256–512 tok 检索、父块 1–2k tok 生成并保标题路径）+ 向量(bge-m3)/BM25 混合召回 Top50 + RRF 融合 + Cross-Encoder 精排 Top5 + Query 纠错指代消解 + 租户/权限/过期时间硬过滤 + 强制来源引用 + 低置信(<0.6)诚实拒答转人工。',
    '3. 多模型路由与会话粘性降级链：按复杂度/场景分级路由（7B → 主力 → 强推理）；超时 >5s 或错误率 >5% 自动切备选模型 → 私有/轻量 → 缓存/FAQ 兜底，且同一会话保持粘性避免回复风格突变。',
    '4. 业务办理铁律（零幻觉写操作）：查订单、退款、建工单等 Function Calling 走工具白名单 + 参数校验 + 幂等键，严格以业务 API 真实返回为准，禁止 LLM 自行脑补执行成功。',
    '5. 安全与合规全链路贯穿：入模前 PII 识别脱敏、落库加密、系统指令与外部知识严格隔离防 Prompt Injection、RBAC 与租户级数据/向量 Collection 硬隔离。',
    '6. 统一评测与灰度发布门禁（L6）：任何模型切换、Prompt 修改或知识大改，必须过同一离线金标集 + 安全红线 100% 拦截，再按 1%→10%→50%→100% 灰度放量；全链路 `trace-id` 落库支持决策回放与按租户/意图/模型三维成本下钻。',
  ].join('\n'),
}

