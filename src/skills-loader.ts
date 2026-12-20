import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export type SkillSummary = {
  name: string
  description: string
  source: 'builtin' | 'project' | 'global'
  path: string | null
}

export type LoadedSkill = SkillSummary & {
  content: string
}

const BUILTIN_SKILLS: LoadedSkill[] = [
  {
    name: 'verification-before-completion',
    description: '先证据后宣称铁律：每次宣称完成或修复前，必须在最后一次改动后重跑完整测试命令、读取退出码与关键输出。',
    source: 'builtin',
    path: null,
    content: `# Verification Before Completion (先证据、后宣称)

铁律：**没有最新命令执行证据，严禁宣称通过或交卷。**

交卷前必须按顺序完成 5 步：
1. **识别验证命令**：明确哪条命令/测试能真正证明全部核心功能与改动可用（优先运行已登记的 \`run_check\` 命令，再用 \`run_shell\` 补充语法检查与关键边界测试）。
2. **在最后一次文件修改后重新执行**：任何 edit_file / write_file 之后，先前的测试结果立即作废，必须重新完整运行。
3. **完整核对输出**：检查 exit_code === 0、断言通过条数、无未捕获异常、无语法警告。
4. **自查改动范围**：调用 \`git_status\` 与 \`git_diff\` 确认没有遗留调试代码、TODO/FIXME 占位符、空事件处理函数或误改锁定文件。
5. **凭证据交卷**：在 \`submit_deliverable\` 摘要中列出修改文件、实测命令与实际观察到的关键输出，严禁写"应该没问题""理论上已修复"。`,
  },
  {
    name: 'anti-stub-engineering',
    description: '反偷懒交付规范：禁止 TODO/FIXME 占位、禁止空点击事件、禁止假数据绕过后端 API、禁止 window.alert/confirm/prompt。',
    source: 'builtin',
    path: null,
    content: `# Anti-Stub Engineering (反偷懒与完整交付规范)

1. **禁止占位符与半成品**：源码中严禁残留 \`TODO\`、\`FIXME\`、\`Not implemented\`、\`敬请期待\`、\`待实现\` 或 \`throw new Error('not implemented')\`。
2. **禁止死按钮与假交互**：所有按钮、表单、筛选器、弹窗必须绑定真实处理函数并连通真实后端 REST API 与持久化存储，禁止写死假数据假装成功。
3. **禁用浏览器原生阻塞弹窗**：严禁使用 \`window.alert\` / \`window.confirm\` / \`window.prompt\`，统一使用页内内联校验提示、确认弹窗与 Toast 反馈。
4. **完整状态覆盖**：每个列表视图必须具备加载态、空状态、错误提示与搜索/筛选无结果提示。
5. **前后端契约一致**：先核对 API 路径、字段名、状态码（200/201/400/404）与前端 DOM id，确保零 console.error 与零 4xx/5xx 误请求。`,
  },
  {
    name: 'anti-illusion-and-mock-ledger',
    description: '反假象与外部依赖显式挂牌规范：本机能力严禁 Mock（真落库/真聚合/真检索），无凭据外部接口强制三处显式挂牌（/api/health + executionMode + 界面琥珀色仿真水印），配合 QA 三大打假测试。',
    source: 'builtin',
    path: null,
    content: `# Anti-Illusion & Explicit Mock Ledger (反假象工程与外部依赖显式挂牌规范 · P15)

## 一、本机可真做的能力：严禁任何 Mock 或假象（0 容忍）
1. **真持久化**：所有业务状态必须落入真实持久化数据库（如 \`node:sqlite\`），严禁用内存数组 \`let items = []\` 冒充存储。
2. **真动态统计**：看板 KPI（如解决率、工单数、金额、耗时）必须由后端 \`SELECT COUNT / SUM / AVG\` 实时计算，严禁在 HTML/JS 硬编码假数字。
3. **真算法与真鉴权**：鉴权必须使用 \`node:crypto\`（如 \`scryptSync\` / HMAC），严禁 \`"mock-jwt-token"\` 或万能验证码 \`"123456"\`；本地知识检索必须实现真实分块落库与词频/BM25 评分，严禁用 \`if (msg.includes(...))\` + \`setTimeout\` 假延迟冒充 AI 推理。

## 二、允许“先 Mock 解耦”，但强制执行「保质期清零 + 测试染色 + 上线锁」
开发早期允许先用受控 Mock 解耦推进，但**严禁出现“临时 Mock 被遗忘、测试一直测 Mock 全绿毫无感知”**：
1. **两类临时 Mock 的生命周期区分（\`scope\` + \`sunsetStage\`）**：
   - **内部跨切片临时桩（\`scope: "internal_temp"\` / \`// TEMP_MOCK(sunset=S3)\`）**：仅允许在中间切片（如 \`S1/S2\` 等待 \`S3\` 模块时）临时使用；一旦到达 \`sunsetStage\` 或**终局合龙切片**，必须 100% 替换为真实现，否则外环门禁直接判定**逾期未转正拦截**！
   - **跨网第三方商业沙箱桩（\`scope: "external_sandbox"\`）**：未配真实商业凭据（如 \`TARGET_LLM_API_KEY\`、\`PAYMENT_SECRET\`）时通过独立 Adapter 承载，支持环境变量注入后零改代码自动切 \`real_api\`。
2. **三处显式挂牌 + 命中计数（让测试 100% 有感知）**：
   - **健康探针账本**：\`GET /api/health\` 返回 \`{ "ok": true, "integrations": [{ "id": "llm_gateway", "label": "大模型生成通道", "mode": "sandbox_stub" | "local_engine" | "real_api", "scope": "external_sandbox" | "internal_temp" | "real", "sunsetStage": "pre_release", "isMock": true, "hitCount": 3, "envKey": "TARGET_LLM_API_KEY", "note": "..." }] }\`（每次调用 Mock 递增 \`hitCount\`）。
   - **协议染色**：相关接口返回 JSON 携带 \`executionMode\`（建议同步附带响应头 \`X-Bench-Mock-Used\`）。
   - **前端界面水印**：凡 \`isMock === true\`，界面必须展示醒目的琥珀色仿真标签（如 \`🧪 沙箱仿真桩\`），**严禁贴上“✨ 大模型实时生成 / 真实支付成功”误导用户**。

## 三、独立 QA「同卷双模 + 三态染色」打假规范
1. **进程重启存活测试**：POST 写入随机唯一记录 → 关闭服务进程 → 原数据目录重启 → GET 验证记录未丢失（揪出内存假库）。
2. **随机词动态差分测试**：先读看板指标 $N$，动态插入含随机 UUID 词条的新记录/知识文档，验证指标变为 $N+1$ 且检索真实命中（揪出死数字与死话术）。
3. **同卷双模契约测试（防测试无感知）**：无外部 Key 时断言 \`/api/health\` 已挂牌且输出 \`[MOCK-TAINTED]\` 提示，对应功能在独立 QA 账本标为 **\`mocked_pass\`（🧪 带桩通过 · 待转正）** 而非纯绿 \`passing\`；一旦注入真实 \`process.env[envKey]\`，同一测试卷自动断言 \`isMock === false && mode === "real_api"\`。`,
  },
  {
    name: 'tdd-first',
    description: '测试驱动开发与边界覆盖：先明确核心业务用例与负向边界（空输入、超卖/越权、持久化重启），再写实现并逐项验证。',
    source: 'builtin',
    path: null,
    content: `# Test-Driven Delivery (边界测试先行)

1. **先列核心用例矩阵**：动笔前用 \`update_todo\` 列出正向主流程 + 关键负向边界（非法参数 400、资源不存在 404、并发/防负库存、刷新后数据持久化）。
2. **写可执行验证脚本**：编写端到端验证测试（拉起真实 HTTP 服务于随机端口，用 \`fetch\` 真实请求 API 并检查响应体与持久态），避免只测纯函数或只测 HTTP 200。
3. **小步迭代、频繁自测**：每完成一个模块立即跑 \`run_shell\` 验证，发现失败先定位根因再修，禁止盲目重写整文件。`,
  },
  {
    name: 'spec-feature-decomposition',
    description: '长任务需求原子化拆解：将模糊目标拆解为默认 failing 的 F-01..F-N 可验收功能条款，消除细节偏离。',
    source: 'builtin',
    path: null,
    content: `# Spec & Feature Decomposition (原子化需求条款)

编写方案（Spec）时，除 description/rules/scenarios 外，应输出结构化 \`features\` 数组：
- 每条格式：\`{ "id": "F-01", "title": "简短功能标题", "acceptance": "具体用户操作 + 可观察预期结果 + 边界条件" }\`
- 拆解原则：覆盖所有核心业务流、关键字段校验、状态流转、持久化与前端交互视图（通常 4–12 条）。
- 验收标准必须客观可测（如“出库数量大于库存时返回 400 且库存保持不变”），避免“体验良好”等模糊描述。`,
  },
  {
    name: 'vertical-story-task-planning',
    description: '全栈垂直用户故事拆单与原型继承还原规范（P16 · DSH / Spec-Kit / Superpowers 对标）：设计资产入仓、开箱种子数据、模块化多端前端还原与双轨契约',
    source: 'builtin',
    path: 'builtin://vertical-story-task-planning',
    content: `# Full-Stack Vertical Story Planning & Prototype Fidelity (全栈垂直故事拆单与原型还原规范 · P16)

## 一、严禁“重后端接口、轻前端体验”的水平分层陷阱
1. **读设计事实源**：若存在只读挂载 \`_upstream/design-specs/\`（含 \`01-prd.md\`、\`01-interaction-spec.md\`、\`01-prototype.html\`、\`03-tasks.md\`），研发与 QA 必须以其为界面骨架、CSS Token 与微交互事实源，**严禁另起炉灶把界面写成简陋表单或接口自测调试台**！
2. **严禁接口调试脚手架顶包**：\`public/\` 正式界面严禁出现“鉴权演示”“演示 401 与 200 拓扑字段”“接口调试台”等研发自测文案。

## 二、底座先行 + 模块化垂直故事闭环（Foundation → [US1..USk]）
1. **S1 Foundation（底座 + 开箱种子 + 多端应用壳层）**：
   - 建立完整 SQLite WAL 表结构、鉴权网关与 \`/api/health\` P15 依赖挂牌；
   - 实现 **\`src/seed.mjs\` 开箱即用业务种子加载器**：当数据库为空且未设 \`HARNESS_DISABLE_SEED=1\` 时，自动预置真实示范租户、3–5 篇已分块建好检索索引的业务知识文档、示范会话与待接工单，确保用户打开预览第一秒就有真实饱满业务数据可交互；
   - 建立 \`public/index.html\` + \`public/style.css\`（继承原型配色 Token）+ \`public/app.js\` 多端顶栏 Tab 导航壳层（如 \`[data-portal="<id>"]\` 与 \`[data-portal-panel="<id>"]\`）。
2. **S2..Sk 垂直用户故事切片（[US1..USm]）**：
   - 每个切片同时交付 **后端业务路由（\`src/routes-usX.mjs\`）+ 独立前端门户脚本（\`public/portal-usX.js\`）**，在 \`src/server.mjs\` 静态白名单放行 \`/portal-usX.js\`（或通用安全托管 \`public/*.js\`），避免覆盖前序门户 UI 且控制单文件在 300 行以内。

## 三、双阶段原型还原度门禁（Two-Stage Review）
- **M2 双轨测试**：每个垂直切片测试卷既测后端 HTTP JSON 契约与动态差分，也测 \`GET /\` 及前端门户脚本/视图容器与开箱种子数据；
- **独立 QA 前后端双签**：任何面向用户的交互功能条款，必须**后端真落库 + 前端真还原可操作入口**才允许判 \`passing\`；只有后端 API 而前端无对应交互界面的，一律判 \`partial\` 打回！`,
  },
  {
    name: 'dual-mode-infra-adapter',
    description: '外部数据库/缓存/密钥未提供时的双模驱动适配与生产 Fail-Fast 交付规范（P17）：禁止硬编码单机降级库，强制 Repository/Adapter 路由、NODE_ENV=production 缺参阻断与生产四件套交付。',
    source: 'builtin',
    path: 'builtin://dual-mode-infra-adapter',
    content: `# Dual-Mode Infrastructure Adapter & Production Fail-Fast Contract (基础设施双模适配与生产交付规范 · P17)

## 一、核心原则：不因缺凭据卡死开发，也绝不写死降级库阻断上生产
当架构设计选定了外部基础设施（如 \`PostgreSQL + pgvector\`、\`MySQL\`、\`Redis\`、\`S3/OSS\`、\`外部商业 LLM\`），而用户暂未提供连接串或开发沙箱无外网时：
1. **严禁在业务路由直接硬编码单机 \`node:sqlite\` 或内存对象**：所有数据与外部访问必须通过统一的 **Adapter / Repository 工厂层**（如 \`src/infra/storage-adapter.mjs\` 或 \`src/config/env.mjs\`）按环境变量动态路由：
   - 检测到 \`process.env.DATABASE_URL\`（如 \`postgresql://...\`）→ 走真实生产数据库驱动分支；
   - 未配置 \`DATABASE_URL\` 且 \`NODE_ENV !== "production"\` → 自动启用嵌入式本地降级驱动（如 \`node:sqlite\` 本地文件 + 完整业务表结构），确保本地开发、契约测试与验收预览 100% 真实持久化可跑！
2. **三处诚实披露降级态（接轨 P15 账本）**：
   - \`GET /api/health\` 的 \`integrations\` 数组必须如实输出每项基础设施当前的运行态：
     \`{ "id": "primary_db", "label": "主数据库存储", "envKey": "DATABASE_URL", "mode": process.env.DATABASE_URL ? "real_db" : "local_sqlite_fallback", "scope": process.env.DATABASE_URL ? "real" : "external_sandbox", "isMock": !process.env.DATABASE_URL }\`；
   - 一旦宿主热注入 \`process.env.DATABASE_URL\` / \`PRIMARY_LLM_API_KEY\` 重启进程，**无需改一行代码**，\`/api/health\` 与业务链路自动切换至真实模式！

## 二、生产环境 Fail-Fast 硬红线（杜绝生产容器静默写临时文件丢数据）
- 必须在服务启动最前置执行 **\`assertProductionEnvPreflight()\`**：
  - 当 \`process.env.NODE_ENV === "production"\` 且缺失任何生产必填环境变量（如 \`!process.env.DATABASE_URL\`）时，**必须立即向 \`stderr\` 输出精确缺失变量名并调用 \`process.exit(1)\` 拒绝启动**！
  - 严禁在 \`NODE_ENV=production\` 下静默回退到临时 SQLite 文件或内存存储！

## 三、强制交付「生产部署四件套」（外环门禁硬性检查）
1. **\`.env.example\`**：完整列出所有必填/选填环境变量（如 \`DATABASE_URL\`、\`REDIS_URL\`、\`PRIMARY_LLM_URL\`、\`PRIMARY_LLM_API_KEY\`）、格式样例与降级说明，**严禁包含任何真实密钥**；
2. **生产数据库迁移脚本（\`db/migrations/001_init.sql\`）**：提供与架构选定数据库方言一致的正式 DDL（如 Postgres 的 \`CREATE EXTENSION IF NOT EXISTS vector\`、复合租户索引、外键约束）；
3. **\`docker-compose.yml\`**：提供一键拉起架构同构依赖（如 \`pgvector/pgvector:pg16\`、\`redis:7-alpine\`）的标准编排文件；
4. **凭据零硬编码**：所有连接串与密钥仅从 \`process.env\` 读取，严禁写死在源码或测试文件中。`,
  },
  {
    name: 'ui-component-primitives',
    description: 'Geist / Linear 精工 UI 组件原语模版与反 AI 味工艺规范（P18）：三层皮肤 Token、.ds-btn 五级按钮模版、单导航骨架、无框分割指标带、原生 Dialog、线性 SVG 图标与安全 Markdown 渲染。',
    source: 'builtin',
    path: 'builtin://ui-component-primitives',
    content: `# Geist / Linear Precision UI Component Primitives & Anti-Slop Craft (精工 UI 原语模版 · P18)

## 一、零构建同源组件基座优先（严禁手搓散装样式与 \`_append.css\`）
1. **直接复用预置 \`public/ui-kit/\` 基座**：
   - 当工作区存在 \`public/ui-kit/ui-kit.css\` 与 \`public/ui-kit/ui-kit.js\` 时，必须在 \`public/index.html\` 顶层 \`<html data-ds-skin="<skinId>">\` 引入 \`<link rel="stylesheet" href="/ui-kit/ui-kit.css">\`，并在前端模块 \`import { dsIcon, renderSafeMarkdown, setButtonLoading, showDsToast } from '/ui-kit/ui-kit.js'\`；
   - 后端静态文件路由必须安全放行 \`/ui-kit/ui-kit.css\` 与 \`/ui-kit/ui-kit.js\`；
   - 页面级栅格编排统一写在单一 \`public/style.css\`，**严禁在后续切片新建 \`_chat-append.css\`、\`_kb-append.css\` 等散装样式补丁导致跨端视觉漂移**。

## 二、核心组件样式模版（直接按模版拼装 DOM）
1. **五级语义按钮模版（\`.ds-btn\` · 一屏一主铁律）**：
   \`\`\`html
   <!-- 同一工具条/表单底部/弹窗页脚最多只能有 1 个 .ds-btn-primary 或 .ds-btn-brand！ -->
   <button type="button" class="ds-btn ds-btn-ghost">取消</button>
   <button type="button" class="ds-btn ds-btn-secondary">测试连通性</button>
   <button type="submit" class="ds-btn ds-btn-primary">保存配置</button>
   \`\`\`
   - 按钮文案必须为 **2~6 字明确动宾短语**，桌面端单行禁折行；前置图标统一用 \`dsIcon('check', 15)\` 线性 SVG，**严禁在主按钮/导航标签里堆砌杂乱 Emoji**；异步请求调用 \`setButtonLoading(btn, true)\` 锁定防连点。
2. **单一导航骨架（杜绝“顶栏 + 悬浮圆角黑岛侧栏”双导航冲突）**：
   - 多端切换顶栏使用 \`.ds-topbar\` + \`.ds-seg > .ds-seg-btn\` 分段胶囊切换器；
   - 含二级菜单的管理后台门户必须使用贴边通高 \`.ds-shell-sidebar > .ds-sidebar-rail\`（窄屏 \`<=780px\` 自动折叠为横向标签条），严禁做成四周留白悬空的大圆角深色岛块。
3. **无框分割指标带与高密度表格（消灭“俄罗斯套娃卡片”）**：
   - KPI 概览统一用单层 \`.ds-kpi-strip > .ds-kpi-cell\`（靠 \`1px\` 竖向细线分隔，不套 4 张独立重阴影卡片）；
   - 列表与数据表使用 \`.ds-table-wrap > table.ds-table\` 或 \`.ds-list > .ds-list-row\`；所有金额、耗时、置信度、计数器强制加 \`.ds-num\` / \`.is-num\`（\`tabular-nums\` 等宽对齐）；
   - 状态标签统一使用 \`.ds-badge.ds-badge-success|warn|danger|brand\` + \`<span class="ds-badge-dot"></span>\`。
4. **标准表单与原生弹窗**：
   - 表单必须采用 \`<label class="ds-field"><span class="ds-label">字段名</span><input class="ds-input">\`（Label 在上，严禁 Placeholder 充当 Label，占位符对比度 \`>=4.5:1\`）；
   - 二次确认与事务弹窗统一使用原生 \`<dialog class="ds-dialog">\`（含 \`.ds-dialog-head\` / \`.ds-dialog-body\` / \`.ds-dialog-foot\`），彻底避免被 \`overflow:hidden\` 裁切。
5. **富文本与聊天气泡渲染（零裸露 \`**Markdown**\` 星号）**：
   - 所有 AI 生成回复、知识摘要与说明文案必须通过 \`renderSafeMarkdown(text)\` 输出为 \`.ds-prose\` HTML，**严禁向界面直接输出未解析的 \`**加粗**\` 或反引号原始标记**！
6. **生成式富业务卡片与紧凑四栏工作台（v0.43 \`renderRichCard\` / \`.ds-shell-iconrail\`）**：
   - 凡涉及数据库核验实体（订单/工单/资产）、高危写操作二次确认（\`actionToken\` 幂等锁）、多步排障/审批流程、链路耗时瀑布披露或内部协作便签，后端统一返回结构化 \`cards: [{ type: 'entity'|'confirm'|'steps'|'trace'|'internal_note', ... }]\`，前端直接调用 \`renderRichCard(card)\` 渲染；
   - 高密度多栏协同工作台优先采用 \`56px\` 紧凑图标轨 \`.ds-shell-iconrail\`，多角色演示顶栏调用 \`renderRoleSwitcher(roles, activeId)\`。

## 三、外环 Chrome CDP 审美门禁（Design Craft Gate）必检红线
- 正文、按钮与占位符实际渲染对比度 **WCAG AA \`>= 4.5:1\`**；
- 严禁 **\`> 2\` 层带边框卡片嵌套**、严禁 **\`border-left >= 3px\` 左彩条装饰卡**、严禁 **\`1px border + >=18px blur\` 鬼影卡**、严禁 **紫粉霓虹渐变**、严禁 **非胶囊容器 \`border-radius >= 24px\`**。`,
  },
  {
    name: 'deep-domain-guards-and-state',
    description: '跨领域深水区后端规范：前置实体数据库零幻觉卫兵、多轮未决熔断升级（Loop-Breaker）、乐观锁并发防覆写与原生 FTS5 规模索引。',
    source: 'builtin',
    path: 'builtin://deep-domain-guards-and-state',
    content: `# Deep Domain Guards, Multi-Turn State Machine & Native FTS5 Index (P19 & P21)

## 一、前置确定性卫兵（Pre-LLM Deterministic Guards · <2ms 拦截）
1. **实体存在性数据库核验（0% 实体幻觉铁律）**：
   - 当请求中提取到单号/工单号/SKU/账户标识（如 \`ORD-*\`、\`TKT-*\`、\`#1024\`）时，**必须先查本地数据库**；
   - 数据库查无此记录时，立即确定性返回 \`404 / entity_not_found\` 或结构化未命中引导，**严禁把不存在的编号塞进大模型去虚构金额、物流或状态**！
   - 核验命中时，直接把数据库真实行映射为 \`cards: [{ type: 'entity', title, status, fields }]\` 返回前端渲染。
2. **槽位澄清与连续未决自动熔断器（\`unresolved_streak >= 2\` Loop-Breaker）**：
   - 会话/流程表持久化 \`state\`、\`slots_json\`、\`unresolved_streak INTEGER DEFAULT 0\` 与 \`version INTEGER DEFAULT 1\`；
   - 连续 2 轮低置信度未命中、用户追问“没解决/转人工”或动作受阻时，自动触发 **Loop-Breaker 熔断升级**：将状态推进至 \`escalated\` / \`manual_review\`，自动创建带「已尝试步骤 + 失败原因 + 已核验实体快照」的交接单，严禁第 3 轮原地复读！
3. **高危写操作 \`action_token\` 两阶段幂等锁 + \`version\` 乐观并发锁**：
   - 退款/改价/解绑/发布/删除等写操作：第一步仅签发一次性 \`action_token\`（存入表并带 TTL）返回 \`type: 'confirm'\` 确认卡片；第二步凭 \`action_token\` 原子消费执行，重放同一 token 返回幂等已执行结果；
   - 人工接管或并发状态流转统一执行 \`UPDATE ... SET status=?, version=version+1 WHERE id=? AND version=?\`，行数 = 0 时确定性返回 \`409 Conflict\`；异步 AI 任务写回前二次校验 \`version\`，若版本已变则立即放弃写入，杜绝覆盖人工最新操作。

## 二、原生倒排检索索引与程序化饱满业务种子（SQLite FTS5 + Scale Seed）
- 全文/知识检索优先在 \`src/db.mjs\` 中建立 **SQLite 原生 \`USING fts5(..., tokenize='unicode61')\` 虚拟表**（BM25 相关性排序 + 高亮摘要回退），替代脆弱的 \`LIKE '%x%'\` 硬匹配；
- \`src/seed.mjs\` 采用**领域结构化生成模板**灌入多分类、带边界状态（正常/待确认/已升级/高危需审批）的真实业务记录（如 \`>= 12\` 条多品类知识/商品/规则与多状态示范单据），确保首屏即具备真实生产级数据密度。`,
  },
  {
    name: 'cost-shield-and-multi-role-sandbox',
    description: '公网四层成本防刷盾（持久化响应缓存 + 限流 + 日预算硬顶 + 诚实降级）与多角色一键沙箱体验 + 生产 Fail-Fast 鉴权门禁。',
    source: 'builtin',
    path: 'builtin://cost-shield-and-multi-role-sandbox',
    content: `# 4-Layer Cost Shield & Multi-Role Sandbox Auth Gate (P20)

## 一、外部计量 / 大模型调用四层成本防刷盾
1. **L1 持久化规范化缓存**：在 SQLite 建立 \`response_cache(cache_key PRIMARY KEY, payload_json, hit_count, created_at, expires_at)\`，相同租户 + 规范化查询命中有效缓存时 \`<5ms\` 直接返回并标注 \`executionSource: "cache_hit"\`；
2. **L2 滑动窗口单 IP / 租户速率限制**：超限返回 \`HTTP 429\` 及 \`{ error: "rate_limited", retryAfterSec }\`；
3. **L3 每日调用/Token 预算硬顶**：通过 \`usage_daily_ledger(day, calls, tokens)\` 持久化计量，读取 \`process.env.DAILY_AI_CALL_LIMIT\`（默认合理上限），防进程重启绕过配额；
4. **L4 零成本本地确定性降级**：配额触顶或上游异常时，平滑回退至本地 FTS5 检索 + 规则引擎结构化卡片，并在响应与 \`GET /api/health\` 的 \`integrations\` 中诚实挂牌披露。

## 二、多角色一键免密沙箱切换 + 生产环境 Fail-Fast
- **开发/预览态（\`NODE_ENV !== 'production'\`）**：提供 \`POST /api/v1/auth/sandbox-switch\`（按角色签发真实 HMAC/JWT 会话凭据）配合顶栏 \`renderRoleSwitcher()\` 一键切换端用户 / 经办坐席 / 运营主管；所有受保护业务路由依然**强制校验 Token 角色与 \`tenant_id\`**（越权必返 \`403\`）；
- **生产态（\`NODE_ENV === 'production'\`）**：禁用 \`sandbox-switch\` 免密接口（返回 \`403\`），且启动时若未配置强签名密钥或必填生产库变量则立即打印缺失项并 \`process.exit(1)\` Fail-Fast！`,
  },
]

function parseFrontmatter(raw: string): { name?: string; description?: string; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { body: raw }
  const fm = match[1]
  const body = match[2]
  const nameMatch = fm.match(/^name\s*:\s*["']?([^"'\r\n]+)["']?/m)
  const descMatch = fm.match(/^description\s*:\s*["']?([^"'\r\n]+)["']?/m)
  return {
    name: nameMatch?.[1]?.trim(),
    description: descMatch?.[1]?.trim(),
    body,
  }
}

function scanSkillDir(dir: string, source: 'project' | 'global'): LoadedSkill[] {
  if (!dir || !existsSync(dir)) return []
  const found: LoadedSkill[] = []
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  for (const ent of entries) {
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue
    const skillFile = join(dir, ent.name, 'SKILL.md')
    if (!existsSync(skillFile)) continue
    try {
      const st = statSync(skillFile)
      if (!st.isFile() || st.size > 256 * 1024) continue
      const raw = readFileSync(skillFile, 'utf8')
      const parsed = parseFrontmatter(raw)
      const name = parsed.name || ent.name
      const description = parsed.description || parsed.body.trim().split('\n').find(l => l.trim() && !l.startsWith('#'))?.slice(0, 140) || name
      found.push({
        name,
        description,
        source,
        path: resolve(skillFile),
        content: raw.slice(0, 20000),
      })
    } catch { /* ignore unreadable skill */ }
  }
  return found
}

export function discoverSkills(workspace?: string, includeGlobal = true): LoadedSkill[] {
  const byName = new Map<string, LoadedSkill>()
  // Priority: project > builtin > global (project can override builtin, builtin stays clean over global collisions)
  if (includeGlobal) {
    const globalDirs = [
      join(homedir(), '.agents', 'skills'),
      join(homedir(), '.claude', 'skills'),
    ]
    for (const gd of globalDirs) {
      for (const s of scanSkillDir(gd, 'global')) {
        if (!byName.has(s.name)) byName.set(s.name, s)
      }
    }
  }
  for (const b of BUILTIN_SKILLS) {
    byName.set(b.name, b)
  }
  if (workspace) {
    const projectDirs = [
      join(workspace, '.skills'),
      join(workspace, '.agents', 'skills'),
    ]
    for (const pd of projectDirs) {
      for (const s of scanSkillDir(pd, 'project')) {
        byName.set(s.name, s)
      }
    }
  }
  const order = { project: 0, builtin: 1, global: 2 }
  return [...byName.values()].sort((a, b) => (order[a.source] - order[b.source]) || a.name.localeCompare(b.name))
}

export function listSkillSummaries(workspace?: string, includeGlobal = true): SkillSummary[] {
  return discoverSkills(workspace, includeGlobal).map(({ name, description, source, path }) => ({
    name,
    description,
    source,
    path,
  }))
}

export function loadSkillByName(name: string, workspace?: string, includeGlobal = true): LoadedSkill | null {
  const clean = name.trim().toLowerCase()
  const all = discoverSkills(workspace, includeGlobal)
  return all.find(s => s.name.toLowerCase() === clean) ?? null
}

export function formatSkillCatalogPrompt(workspace?: string, includeGlobal = true): string {
  const list = listSkillSummaries(workspace, includeGlobal).slice(0, 24)
  if (!list.length) return ''
  return [
    '可用标准技能库（按需调用 load_skill({ name }) 或在对话/指令中使用 /skill:<name> 加载完整 SOP）：',
    ...list.map(s => `- ${s.name} [${s.source}]: ${s.description.slice(0, 120)}`),
  ].join('\n')
}

/**
 * Expands explicit `/skill:<name>` (or `/<known-skill-name>`) triggers in user prompts/messages
 * into explicit SKILL.md SOP instructions for immediate agent adherence.
 */
export function expandSkillMentionsInText(text: string, workspace?: string, includeGlobal = true): string {
  if (!text) return ''
  const matches = [...text.matchAll(/(?:^|\s)\/(?:skill:)?([a-zA-Z0-9][a-zA-Z0-9_-]*)(?=\s|$)/g)]
  if (!matches.length) return ''
  const seen = new Set<string>()
  const blocks: string[] = []
  for (const m of matches) {
    const slug = (m[1] ?? '').trim().toLowerCase()
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    const found = loadSkillByName(slug, workspace, includeGlobal)
    if (found) {
      blocks.push(`### /skill:${found.name} (${found.source})\n${found.content.slice(0, 8000)}`)
    }
    if (blocks.length >= 3) break
  }
  return blocks.length
    ? `【用户显式触发技能规范（/skill）】\n${blocks.join('\n\n')}`
    : ''
}
