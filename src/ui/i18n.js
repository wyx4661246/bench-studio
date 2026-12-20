// ==========================================================================
// Bench Studio Lightweight Bilingual Translator (EN / 中文)
// Zero external dependencies · Strict CSP safe · Lossless round-trip WeakMap
// ==========================================================================

const EXACT_EN = {
  // Static shell & sidebar
  '切换栏位': 'Pane Switcher',
  '工作区与会话导航': 'Workspace & Session Navigation',
  '返回总台': 'Back to Studio Lobby',
  '收起侧边栏': 'Collapse Sidebar',
  '展开侧边栏': 'Expand Sidebar',
  '快捷入口': 'Quick Access',
  '切换明暗外观': 'Switch Appearance',
  '工作区': 'Workspaces',
  '主舞台': 'Stage',
  '新项目 / 新会话': 'New Project / Session',
  '跟随系统': 'Auto',
  '深色模式': 'Dark',
  '浅色模式': 'Light',
  '全局配置': 'Settings',
  '待配模型': 'Setup Model',
  '配置模型': 'Configure Model',
  '总台对话': 'Studio Lobby',
  '团队与配置': 'Team & Settings',
  '待办审批': 'Approvals',
  '我的工作室': 'My Workspace',
  '默认工作区': 'Default Studio',
  '工作区列表': 'Workspaces',
  '雇佣首位专家': 'Hire First Agent',
  '聘用首位专家': 'Hire First Agent',
  '文件': 'Files',
  '产品': 'PM',
  '项目': 'Mgr',
  '研发': 'Eng',
  '测试': 'QA',
  '运营': 'Ops',
  '关闭': 'Close',
  '确认': 'Confirm',

  // Lobby & Onboarding
  '探索未至之境': 'Build Beyond Limits',
  '快速开始 · 30 秒激活 Bench Studio': 'Quick Start · Activate Bench Studio in 30s',
  '收起引导': 'Dismiss',
  '接入大模型网关': 'Connect LLM Provider',
  '任选厂商填 Key（本地 AES-256-GCM 加密，免重启）或一键连本机 Ollama': 'Enter an API key in-browser (AES-256-GCM encrypted locally, zero restart) or connect local Ollama',
  '发起首个工程项目': 'Launch First Project or Demo',
  '自动走通「需求澄清 → PRD 定盘 → 架构设计 → 长程切片开发 → 文件交付」': 'Walks through Clarify -> PRD -> Architecture Sandbox -> Long-Horizon Build -> Diff & Delivery',
  '新建工程项目': 'New Engineering Project',
  '体验免 Key 演示项目': 'Explore Zero-Key Demo',
  '岗位与模型路由': 'Roles & Routing',
  '安全说明：API Key 仅使用 AES-256-GCM 加密保存在本机应用目录，永不写入代码仓库；长程开发默认开启防 Mock 漂移与真浏览器冒烟门禁。': 'Security: API keys are encrypted locally with AES-256-GCM in your app data folder and never written to project repos. Anti-Mock drift and Chrome CDP gates are enabled by default.',
  'OpenAI / 兼容网关': 'OpenAI / Compatible',
  '本机 Ollama（免 Key）': 'Local Ollama (No Key)',
  '待配置模型': 'Select Model',
  '工作区内立项 ▾': 'Scoped Project ▾',
  '巡检简报': 'Briefing',

  // Starter prompts in lobby
  '构建一套高可靠企业级订单与售后协同工作台，先做多维需求澄清与竞品拆解': 'Build a reliable enterprise order & support workbench starting with Gate 0 clarification and competitor breakdown',
  '@Maya 盘点当前工作室项目的 PRD 与架构边界，给出下一波次演进优先级建议': '@Maya Audit current project PRD & architecture boundaries and prioritize the next evolution wave',
  '记住：所有新项目统一采用克制无套娃卡片设计，写操作强制配备幂等键与乐观版本锁': 'Remember: use flat Geist/Linear UI without nested cards, and enforce idempotency keys + optimistic locking on all writes',

  // Topbar & Lifecycle Rail
  '设计': 'Design',
  '开发': 'Build',
  '团队': 'Team',
  '审批': 'Approvals',
  '对话': 'Chat',
  '设计工作台': 'Design',
  '长程开发': 'Build',
  '协作对话': 'Chat',
  '打开目录': 'Folder',
  '环境': 'Infra',
  '设置': 'Settings',
  '运行预览': 'Live Preview',
  '1 需求澄清': '1 Clarify',
  '2 产品定盘': '2 PRD & Prototype',
  '3 架构设计': '3 Architecture',
  '4 长程开发': '4 Slice Build',
  '5 文件与交付': '5 Files & Diff',
  '去需求澄清 →': 'Go to Clarify →',
  '去产品定盘 →': 'Go to PRD →',
  '去架构设计 →': 'Go to Architecture →',
  '去长程开发 →': 'Go to Build →',
  '查看项目文件': 'Browse Files',
  'Finder 打开目录': 'Reveal in Finder',

  // 3-Step Design Studio
  '需求与功能澄清': 'Requirements & Scope Clarification',
  '产品定盘（PRD · 流程图 · 原型）': 'PRD · User Flows · Prototype',
  '架构设计（文档 · 四视图蓝图）': 'Architecture SDD · 4-View Blueprint',
  '已完成': 'Done',
  '进行中': 'Active',
  '待启动': 'Pending',
  '待解锁': 'Locked',
  '待重跑': 'Stale',
  'Step 3 · 架构设计（选型澄清 · 交互沙盘 · 文档与蓝图）': 'Step 3 · Architecture Design (Decisions · Interactive Sandbox · SDD Blueprint)',
  '规模与专家': 'Scale & Specialists',
  '重生成架构': 'Regenerate Arch',
  '↻ 重生成架构': '↻ Regenerate Arch',
  '启动长程开发 →': 'Start Build →',
  '① 架构选型澄清 & 影响': '① Architecture Decisions & Impact',
  '① 架构选型澄清 & 影响 (已锁定)': '① Architecture Decisions & Impact (Locked)',
  '① 架构选型澄清 & 影响 (待动态出题)': '① Architecture Decisions & Impact',
  '② 架构总流程图 & 影响矩阵': '② Interactive Architecture Sandbox',
  '本项目交互式架构沙盘（点击节点下钻 · 视角切换 · 故障推演 · 导出）': 'Interactive Architecture Sandbox (Click Node · Topology · Fault Sim · Export)',
  '本项目交互式架构沙盘（点击节点下钻・视角切换・故障推演・导出）': 'Interactive Architecture Sandbox (Click Node · Topology · Fault Sim · Export)',
  '通用系统架构骨架图（点击「动态生成」构建本项目专属架构沙盘）': 'Reference Architecture Skeleton (Click Regenerate to tailor via LLM)',
  '当前定标：': 'Profile:',
  'MVP 轻量验证': 'MVP',
  '成长商用 SaaS': 'Growth SaaS',
  '高并发企业级': 'Enterprise',
  '待选存储': 'SQLite / PG',
  '客户端入口': 'Client Entry',
  '鉴权/路由/守卫': 'Auth / Guard',
  '📊 全链路覆盖校验：Step 1 必做能力落位架构图': '📊 E2E Coverage: V1 Capabilities Mapped',
  '全链路覆盖校验': 'E2E Coverage',
  '：Step 1 必做能力落位架构图': ': V1 Capabilities Mapped',
  '✓ 真实模型动态拓扑': '✓ Live Model Topology',
  '点击展开明细': 'Expand Breakdown',
  '归属 / 维度': 'Layer / Dimension',
  '已拍板方案': 'Locked Choice',
  '对代码与实现的直接影响': 'Direct Implementation Impact',
  '延迟 / 成本': 'Latency / Cost',
  '代价与规避边界': 'Trade-off & Guardrail',
  '🧱 通用底座': '🧱 Foundation',
  '🎯 领域分叉': '🎯 Domain Choice',
  '通用底座与领域分叉的取舍与升档边界': 'Trade-offs & escalation boundaries across runtime layers',
  '✓ 全量落位': '✓ 100% Covered',
  '修改 7 项选型': 'Edit 7 Decisions',
  '打开四视图蓝图': 'Open 4-View Blueprint',
  '调用拓扑': 'Call Topology',
  '进程边界': 'Process Boundaries',
  '信任边界': 'Trust Zones',
  '延迟标注': 'Latency Labels',
  '↺ 清除高亮': '↺ Clear Filter',
  'JSON 契约': 'JSON Spec',
  '同步主路径调用流': 'Sync Primary Flow',
  '强一致事务与防重校验': 'ACID Tx & Idempotency',
  '高危拦截 / 降级兜底路径': 'High-Risk / Fallback Path',
  '异步任务 / 离线治理回流': 'Async / Offline Pipeline',
  '退出推演': 'Exit Fault Sim',
  '模拟此节点故障': 'Simulate Node Fault',
  '✓ 正在模拟故障': '✓ Simulating Fault',
  '📁 建议代码目录 & 进程说明': '📁 Code Dir & Process Group',
  '🔌 核心接口 / 通信协议': '🔌 APIs & Protocols',
  '🗄️ 数据表读写归属': '🗄️ Data Tables (RW)',
  '🔗 上下游调用 & 故障降级策略': '🔗 Upstream / Downstream & Fallback',
  '💡 提示：点击图中任意节点可下钻查看「代码目录 / API / 数据表 / V1 能力映射」并模拟节点故障；点击下方图例可单独聚焦一条业务链路。': 'Tip: Click any node to inspect code paths, APIs, tables, and simulate failures; click legend pills below to isolate a path.',

  // Long-Horizon Build Workbench
  '长程开发与外环验收': 'Long-Horizon Build & Verification Gates',
  '同步回仓库': 'Sync to Repo',
  '带桩同步': 'Sync (With Sandbox)',
  '启动本地预览': 'Start Preview',
  '打开运行预览': 'Open Preview',
  '停止预览': 'Stop Preview',
  '更多 ▾': 'More ▾',
  '批量派入任务池': 'Enqueue Role Tasks',
  '沉淀为可复用 SKILL': 'Promote to SKILL.md',
  '标杆仓定标拆解': 'Benchmark Repo Teardown',
  '刷新波次规划': 'Refresh Waves',
  '切单': 'Slicing',
  '紧凑 (3)': 'Compact (3)',
  '停点': 'Gates',
  '逐阶段停': 'Step-by-Step',
  '里程碑': 'Milestones',
  '仅架构': 'Design Only',
  '全自动': 'Auto Run',
  '禁Mock': 'No-Mock',
  '允许回环': 'Loopback OK',
  '生成环境契约': 'Init Env Contract',
  '热重启复测': 'Hot-Bind & Reverify',
  '成本、缓存与实时执行观测': 'Cost, Prompt Cache & Live Execution Observatory',
  '累计总 Token': 'Total Tokens',
  'Prompt Cache 命中': 'Prompt Cache Hit',
  '参考费用估算': 'Estimated Cost',
  '按公开单价估算 · Ollama 为 $0': 'Public list rates · $0 for local Ollama',
  '只读工具并行加速': 'Parallel Read-Only Batches',
  '多文件 read/search 自动并发': 'Concurrent read_file / grep_search / find_files',
  '角色成员': 'Agent Role',
  '执行轮次': 'Runs',
  '累计步数': 'Steps',
  'Token 消耗': 'Tokens',
  '参考费用': 'Est. Cost',
  '实时执行与工具轨迹流 (SSE)': 'Live Execution & Tool Trace Stream (SSE)',
  '运行切片或发起分析时，这里会通过 SSE 实时滚动展示工具调用、并行读取加速、压缩与门禁事件。': 'Live SSE tool calls, parallel read-only batches, context compactions, and gate verdicts stream here during active runs.',
  '审阅当前仓库 Diff': 'Review Repo Git Diff',
  '多波次渐进演进与标杆定标': 'Multi-Wave Evolution & Reference Calibration',
  '可绑定本地标杆代码仓以校准拆单深度并沉淀 Vault 模式': 'Optionally bind a local reference repository to calibrate slice granularity',
  '标杆定标': 'Calibrate Ref Repo',
  '待演进': 'Planned',
  '演进构建中': 'Building',
  '✓ 已发布': 'Released',
  '已发布': 'Released',
  '条': 'clauses',
  '当前任务池空闲，在群聊发话、批量派单或启动流水线后会自动按角色与优先级入池调度。': 'Task pool idle. Send a message, batch-assign, or start a pipeline to enqueue role tasks.',
  '角色优先级任务池': 'Role Priority Task Pool',
  '＋ 批量派入任务': '+ Batch Enqueue Tasks',
  '展开拆单明细': 'Expand Slice Plan',
  '原子功能验收账本': 'Atomic Feature Acceptance Ledger',
  '编号': 'ID',
  '功能模块': 'Feature',
  '可观察验收标准': 'Observable Acceptance Criteria',
  '状态与独立 QA 证据': 'Status & Independent QA Evidence',
  '架构契约': 'Arch Contract',
  'QA 锁卷': 'QA Lock (SHA-256)',
  '切片编码': 'Story Slice',
  '次请求': 'HTTP calls',
  '✓ 前缀回归 (01..01)': '✓ Prefix Regression (01..01)',
  '当前波次已验收发布（可预览、同步或启动下一波次） · 累计': 'Current wave released (preview, sync, or launch Wave 2) ·',
  '步 /': 'steps /',
  'tok · 预估': 'tok · Est.',
  '· 条款': '· Clauses',
  '✓ 全量契约测试': '✓ Full Contract Suite',
  '✓ 0 外部仿真桩': '✓ 0 External Mocks',
  '· 执行中': '· Running',
  '· 排队中': '· Queued',
  '· 真链路通过': '· Real-Path Pass',
  '· 带桩待转正': '· Sandbox Pending',
  '条款': 'Clauses',
  '项': 'items',
  '✓ 全部真链路通过': '✓ All Real-Path Passing',
  '含待核验/带桩项': 'Has Pending / Sandbox',
  '点击展开完整明细': 'Click to expand ledger',
  '点击收起': 'Collapse',
  '✓ 真链路通过': '✓ Real-Path Pass',
  '带桩通过 (待转正)': 'Sandbox Pass (Pending Live Key)',
  '○ 待核验': '○ Pending',
  '回滚': 'Revert',
  '轨迹与证据': 'Trace & Evidence',
  '↻ 自动重修': '↻ Auto-Repair',
  '从检查点恢复': 'Resume Checkpoint',
  '✓ 锚点完好': '✓ Anchors Intact',
  '全量契约测试': 'Full Contract Suite',
  '✓ Chrome CDP 零报错': '✓ Chrome CDP Clean',
  '✓ 独立 QA 终审通过': '✓ Cold-Start QA Pass',

  // Files Explorer & Unified Diff Viewer
  '工作区文件': 'Workspace Files',
  '主仓库': 'Main Repo',
  '切换工作区视图': 'Switch Worktree View',
  '切换代码仓库': 'Switch Repository',
  '全部': 'All',
  '文档': 'Docs',
  '源码': 'Code',
  '预览': 'Preview',
  '阶段交付物': 'Stage Artifacts',
  '复制路径': 'Copy Path',
  '编辑器': 'Editor',
  '本机打开': 'Open',
  '上传本机文件': 'Upload Local File',
  '上传本机文件（附带并入库）': 'Upload Local File (Attach & Save)',
  '浏览项目文件与交付物': 'Browse Project Files & Artifacts',
  '粘贴文本资料 / 竞品文档': 'Paste Text / Spec Doc',
  '附带本机文件提问': 'Attach Local File',
  '审阅最近一次提交 Diff (HEAD~1..HEAD)': 'Inspect Latest Commit Diff (HEAD~1..HEAD)',
  '切回当前工作区 Diff': 'Back to Working Tree Diff',
  '工作区 Diff': 'Worktree Diff',
  '最近提交 Diff': 'Latest Commit Diff',
  '查看源码': 'View Source',
  '切片提交审阅': 'Slice Commit Diff',
  '当前工作区无未提交变更，可点击右侧按钮查看最近提交 Diff。': 'Working tree clean. Click Latest Commit Diff to inspect the last commit.',
  '当前工作区干净（0 项未提交变更）': 'Working Tree Clean (0 uncommitted changes)',
  '所有改动已提交。': 'All changes committed.',
  '分支': 'Branch',
  '工作区内协同': 'Workspace Note',
  '新需求': 'Feature',
  '缺陷修复': 'Bug Fix',
  '紧急插单': 'Urgent',
  '智能意图路由': 'Auto Intent Route',
  '派任务池': 'Enqueue Task',

  // Cmd+K Palette
  '项目文件': 'Project Files',
  '当前项目视图': 'Project Views',
  '快捷动作': 'Quick Actions',
  '全局快捷动作': 'Global Actions',
  '全局导航': 'Navigation',
  '切换项目': 'Switch Project',
  '没有匹配的文件或命令。': 'No matching files or commands.',
  '选择': 'Select',
  '执行': 'Run',
  '搜文件': 'Files',
  '全局命令': 'Commands',
  '体验免 Key 演示项目 (Support Copilot)': 'Load Zero-Key Interactive Demo (Support Copilot)',
  '内置架构沙盘 · 垂直切片 · 防 Mock 账本 · Git Diff': 'Architecture Sandbox · Story Slices · Anti-Mock Ledger · Git Diff',
  '切换界面语言 (EN / 中文)': 'Switch UI Language (EN / 中文)',
  '实时切换 English / 简体中文工作台': 'Toggle English / Simplified Chinese UI instantly',
  '切分': 'Slicing',

  // Roles & company config basics
  '岗位与模型': 'Roles & Models',
  '专家名册': 'Agents Roster',
  '插件与环境': 'Plugins & Host',
  '工作室名称': 'Studio Name',
  '团队与工程': 'Team & Engineering',
  '资料库': 'Sources',
  '运行和交付': 'Runs & Delivery',
  '项目记忆': 'Project Memory',
  '工作室总览': 'Studio Overview',
  '岗位预设': 'Role Presets',
  '员工名册': 'Roster',
  '项目中心': 'Projects',

  // v0.52 Permission modes, approvals, checkpoints, subnav
  '审批待办': 'Approvals',
  '权限': 'Permission',
  'Plan 只读': 'Plan Read-Only',
  'Ask 逐次': 'Ask Each',
  'Auto 自动': 'Auto Allow',
  '待人工放行': 'Needs Approval',
  '批准本次': 'Approve Once',
  '本轮免批': 'Allow Session',
  '拒绝': 'Reject',
  '查看详情': 'Details',
  '最近步骤检查点 (Git Tree Snapshot)': 'Recent Step Checkpoints (Git Snapshots)',
  '支持 1 键无损回退工作区到任意写入前/后状态': '1-click lossless workspace rewind to any recorded step',
  '回退至此步': 'Rewind Here',
  '回退到此步': 'Rewind Here',
  '协同拆单': 'Delegated Subtask',
  '工具执行审批 (Ask Mode)': 'Tool Execution Approvals (Ask Mode)',
  '暂无工具审批记录（切换长程开发权限为「Ask 逐次」后，高风险写入与 Shell 命令将在此暂停确认）。': 'No tool approval requests yet (switch Permission to Ask Each to gate writes & shell commands).',
  'Gate 0 需求澄清待确认': 'Pending Gate 0 Clarifications',
  '阶段停点待确认': 'Pending Stage Gate',
  '运行记录': 'Runs',
  '任务看板': 'Task Board',
  '权限策略': 'Permission Policy',
  '拒绝原因或修正建议（将回传给 Agent 继续调整思路）': 'Rejection reason or guidance (sent back to the agent)',
  '方案': 'Proposals',
  '已批准': 'Approved',
  '结构化契约与摘要': 'Structured Contract & Digest',
  '暂无方案审批。': 'No proposal approvals yet.',
  '客诉插单': 'Complaint Interrupts',
  '暂无插单申请。': 'No interrupt requests.',
  '批准插单': 'Approve Interrupt',
  '组合联调': 'Integration Checks',
  '联调回执': 'Integration Receipt',
  '候选组合与命令': 'Candidate Manifest & Command',
  '多工程发布组合需取得联调回执。': 'Multi-repo releases require an integration verification receipt.',
  '发布包': 'Release Packages',
  '本地发布包': 'Local Release Bundle',
  '发布清单': 'Release Manifest',
  '暂无发布申请。': 'No release requests yet.',
  '批准导出': 'Approve Export',
  '确认范围并开工': 'Confirm Scope & Launch',
  '批准并自动开工': 'Approve & Auto-Launch',
  '请成员审查': 'Request Peer Review',
  '仅批准': 'Approve Only',
  '退回': 'Reject',
  '根目录': 'Root',
  '视图切换': 'View Switcher',
  '刷新文件树': 'Refresh File Tree',

  // v0.54 Multi-Agent Team Hub, Relay Strip, Lobby Squad & Reply Provenance
  '多角色接力': 'Agent Relay',
  '进入协作对话': 'Open Chat',
  '团队与工程设置': 'Team & Settings',
  'Judge / Player 权责隔离与协同拓扑': 'Judge / Player Isolation & Role Topology',
  '全局岗位与模型路由': 'Studio Roles & Routing',
  '＋ 派入任务池': '+ Enqueue Task',
  '规划与交互原型组': 'Planning & UX Prototype Group',
  '仅读取工作区并产出 PRD、流程图与交互原型，严格禁止直接改动源码。': 'Read-only workspace inspection for PRDs, flows & prototypes; source edits strictly blocked.',
  '受控工程实施组': 'Scoped Engineering Delivery Group',
  '运行在隔离 Git Worktree 中，受 Plan/Ask/Auto 权限门禁与 Step 检查点约束。': 'Runs in isolated Git worktrees gated by Plan/Ask/Auto permissions & step checkpoints.',
  '独立评测与红队组': 'Independent QA & Red-Team Group',
  'Judge/Player 分离：读取锁卷测试用例与真实浏览器跑测，禁止研发自写自测放行。': 'Judge/Player split: verifies sealed test contracts & real Chromium smoke; blocks self-grading.',
  '当前未指派成员': 'No member assigned yet',
  '项目成员能力矩阵与上下文配额': 'Member Capability Matrix & Context Quotas',
  '工作室专家名册': 'Studio Roster',
  '从工作室增派员工': 'Assign Studio Agent',
  '跨角色评审与制衡拦截记录': 'Cross-Role Stage Reviews & Gate Catches',
  '当 QA / 产品 / 架构专家执行跨角色评审或拦截回归风险时，此处将记录每条裁决与证据。': 'Verdicts and evidence appear here when QA, PM, or Architects run cross-role reviews or catch regressions.',
  '项目根目录、Git 仓库与底层执行器配置': 'Project Root, Git Repos & Executor Settings',
  '项目设置': 'Project Workspace',
  '待配置根目录': 'Root directory unset',
  '尚未添加资料目录': 'No reference directories linked',
  '打开本地目录 ↗': 'Open Folder ↗',
  '编辑项目': 'Edit Project',
  '工程': 'Repositories',
  '打开文件夹 ↗': 'Reveal ↗',
  '编辑': 'Edit',
  '盘点工程': 'Inspect Repo',
  '绑定工程': 'Link Repo',
  '登记命令': 'Commands',
  '新版本': 'New Version',
  '项目执行器': 'Project Executors',
  '此项目尚未登记专用执行器。': 'No project-specific executors configured.',
  '添加执行器': 'Add Executor',
  '项目岗位': 'Project Roles',
  '此项目尚未设置专用岗位。': 'No project-specific roles configured.',
  '新建角色预设': 'New Role Preset',
  '添加项目成员': 'Add Project Member',
  '只读沙箱': 'Read-Only',
  '独立锁卷': 'Sealed QA',
  'Worktree 受控写': 'Scoped Write',
  'L1 实习生': 'L1 Intern',
  'L2 正式搭档': 'L2 Partner',
  'L3 核心骨干': 'L3 Principal',
  'L3 旗舰推理': 'L3 Reasoning',
  'L2 均衡主力': 'L2 Balanced',
  'L1 极速交互': 'L1 Fast',
  '专用/非对话': 'Specialized',
  'L3 高阶推理': 'L3 Reasoning',
  'L1 高速协同': 'L1 Fast',
  '正在执行工程切片': 'Executing Slice',
  '正在执行阶段分析': 'Running Stage Analysis',
  '正在处理任务池指令': 'Processing Task Pool',
  '空闲待命': 'Standby',
  '成长履历': 'Dossier',
  '@TA 协同': '@Mention',
  '工程授权': 'Repo Access',
  '记忆': 'Memories',
  '私有 SOP': 'Private SOPs',
  'SOP': 'SOPs',
  '偏好': 'Prefs',
  '参与项目': 'Projects',
  '交付/分析': 'Outputs',
  '评审': 'Reviews',
  '高危拦截': 'High Catches',
  '待办池': 'Queue',
  '工程授权：': 'Repo Access:',
  '待授予工作区写入权限': 'Pending workspace write grant',
  '只读访问（不直接修改 Git 源码）': 'Read-only access (cannot mutate Git source)',
  '🌐 联网开启': '🌐 Web Enabled',
  '🌐 离线': '🌐 Offline',
  '全部已启用 MCP': 'All Enabled MCPs',
  '已禁用外部 MCP': 'External MCP Disabled',
  '未绑模型': 'Model Unset',
  '待绑定模型': 'Bind Model',
  '专职团队协同成员': 'Dedicated Agent Member',
  '专属智能体成员': 'Autonomous Team Agent',
  '并行子任务拆单': 'Parallel Subtask Dispatch',
  '岗位与权限': 'Role & Profile',
  '已放行': 'Approved',
  '要求修订': 'Changes Requested',
  '拦截退回': 'Blocked',
  '产品经理': 'Product Mgr',
  '产品经理 (Product)': 'Product Mgr',
  '项目经理': 'Delivery Mgr',
  'UI 设计师': 'UI/UX Designer',
  '评审专家': 'Reviewer',
  '跨角色评审': 'Cross-Role Review',
  '向指定角色批量派入任务池': 'Enqueue Role Tasks',
  '岗位与角色': 'Role',
  '模型': 'Model',
  '配置与探测': 'Configure',
  '绑定项目需要的本地 Git 仓库。': 'Link local Git repositories required by this project.',
  '登记准备或验收所需命令。': 'Register commands used for checks and verification.',
  '从工作室名册选择员工加入项目。': 'Assign agents from your Studio roster into this project.',

  // v0.55 Interactive 3D Office & Live Chat Drawer
  '3D 办公室': '3D Office',
  '能力矩阵与拓扑': 'Capability Matrix',
  '3 区域物理隔离': '3 Isolated Zones',
  '智能体': 'Agents',
  '3D 等轴测实时工位': 'Isometric Live Floor',
  '旋转视角': 'Orbit 90°',
  '重置视角': 'Reset View',
  '全景群聊': 'All Agents',
  '工作中': 'Active',
  '实时办公大厅 · 接力协同': 'Live Studio Floor · Relay',
  '全员在线就绪': 'All Online',
  '已通过条款': 'Passing Specs',
  '待审审批': 'Pending Approvals',
  '@Maya 审一下当前 V1 范围与遗漏': '@Maya Review V1 scope & gaps',
  '@Ethan 汇报当前切片与风险边界': '@Ethan Report current slice & risks',
  '@Claire 对最新交付跑独立 QA 核验': '@Claire Run QA verification check',
  '实时协作对话': 'Live Office Chat',
  '打开完整对话': 'Full Chat',
  '办公室频道就绪': 'Office Channel Ready',
  '点击左侧 3D 工位或直接输入消息，与专家面对面讨论或下发任务。': 'Click any 3D workstation or send a message below to talk directly with agents.',
  '消息类型': 'Message Type',
  '提及成员': 'Mention Agent',
  '工单标题': 'Issue Title',
  '发送 (Enter)': 'Send (Enter)',
  '上传本机文件 / 打开项目文件 / 粘贴资料': 'Upload file / Browse workspace / Paste source',
  '上传本机文件 / 新建项目': 'Upload file / New project',
  '验收进度 / 上下文计量': 'Acceptance Progress / Context Usage',
  '查看或切换岗位模型路由': 'Inspect or switch role model routing',
  '需求记录': 'Issue',
  '记录': 'Record',
  '我': 'Me',
  '负责人': 'Owner',
  '成员': 'Member',
  '专家': 'Agent',
  '执行交接': 'Execution Handoff',
  '正在排队…': 'Queued…',
  '正在思考与回复…': 'Thinking & replying…',
  '私聊直达': 'Direct DM',
  '暂无可用成员': 'No available agent',
  '群聊默认统筹响应': 'Default project coordinator',
  '请在全局配置添加模型连接（或在团队设置连接执行器），再重新发送。': 'Add a provider connection in Settings (or configure an executor in Team) and resend.',
  '请先聘用成员并配置模型连接。项目群还需派驻成员。': 'Hire an agent and configure a provider connection first.',
  '仅提建议，动作需人工确认': 'Suggests plans only; actions require human approval',
  '可执行原型与常规修订协同': 'Can build prototypes & collaborate on revisions',
  '高度自主推进多步交付与复核': 'High autonomy for multi-step delivery & review',
  '主动巡检简报': 'Proactive Studio Briefing',
  '主动竞品巡检': 'Competitor Watch',
  '卡点提醒': 'Blocker Nudge',
  '工作室简报': 'Studio Briefing',
  '主动巡检': 'Proactive Watch',
  '开始构建或探讨需求': 'Start Building or Discuss Requirements',
  '直接描述目标、追问设计细节，或 @某位专家 协同推进。': 'Describe your goal, ask design details, or @mention an agent to collaborate.',
  '点击切换清朗亮色 / 深色 / 跟随系统': 'Switch Light / Dark / Auto theme',
  '快捷搜文件与命令 (⌘K / ⌘P)': 'Quick Search Files & Commands (⌘K / ⌘P)',
}

const REGEX_EN = [
  [/^文件 \((\d+)\)$/, 'Files ($1)'],
  [/^变更 \((\d+)\)$/, 'Diff ($1)'],
  [/^变更$/, 'Diff'],
  [/^已完成 (\d+) \/ (\d+)$/, 'Completed $1 / $2'],
  [/^已就绪 (\d+) 个模型连接，可直接协同对话与编码$/, '$1 provider connection(s) ready for multi-agent coding & chat'],
  [/^当前工作室已有 (\d+) 个项目$/, '$1 project(s) active in this studio'],
  [/^(\d+) 成员$/, '$1 Agents'],
  [/^团队成员 \((\d+)\)$/, 'Agents ($1)'],
  [/^(\d+) 位专家协同$/, '$1 Experts Active'],
  [/^预估费用 \$([0-9.]+)$/, 'Est. Cost $$$1'],
  [/^Cache 命中 ([0-9.]+)%$/, 'Cache Hit $1%'],
  [/^⚡ 并行只读 (\d+) 批 \((\d+) 次\)$/, '⚡ Parallel Reads: $1 batches ($2 calls)'],
  [/^✓ 已继承 (.+)$/, '✓ Inherited $1'],
  [/^展开明细与实时流(?:\s*\((\d+)\))?$/, (_, n) => (n ? `Expand Details & Live Stream (${n})` : 'Expand Details & Live Stream')],
  [/^输入 ([\d,]+) · 输出 ([\d,]+)$/, 'In $1 · Out $2'],
  [/^命中 ([\d,]+) tok$/, '$1 cached tokens'],
  [/^(\d+) 批 \/ (\d+) 次$/, '$1 batches / $2 calls'],
  [/^(\d+) 个文件$/, '$1 files'],
  [/^上限 ≤(\d+) 步 · 约 (\d+)–(\d+) 万 tok$/, (_, s, l, h) => `Cap ≤${s} steps · ~${Number(l) * 10}k–${Number(h) * 10}k tok`],
  [/^· (\d+) 契约阶段 \+ (\d+) 编码切片 · 上限 ≤(\d+) 步（约 (\d+)–(\d+) 万 tok）$/, (_, c, sl, st, l, h) => `· ${c} contracts + ${sl} slices · Cap ≤${st} steps (~${Number(l) * 10}k–${Number(h) * 10}k tok)`],
  [/^上限 ≤(\d+) 步$/, 'Cap ≤$1 steps'],
  [/^垂直故事 \((\d+)\)$/, 'Vertical Story ($1)'],
  [/^架构拓扑 \((\d+)\)$/, 'Arch Topology ($1)'],
  [/^启动开发 \((\d+) 阶段 · ≤(\d+) 步\)$/, 'Launch Build ($1 stages · ≤$2 steps)'],
  [/^重跑流水线 \((\d+) 阶段 · .*\)$/, 'Rerun Pipeline ($1 stages)'],
  [/^展开任务池 \((\d+)\)$/, 'Expand Task Pool ($1)'],
  [/^真链路通过$/, 'Real-Path Pass'],
  [/^带桩待转正$/, 'Sandbox'],
  [/^([\d,]+) 行$/, '$1 lines'],
  [/^✓ 门禁已通过$/, '✓ Gate Passed'],
  [/^已发布$/, 'Released'],
  [/^待演进$/, 'Planned'],
  [/^已通过$/, 'Accepted'],
  [/^已验收$/, 'Accepted'],
  [/^待执行$/, 'Pending'],
  [/^已锁定$/, 'Locked'],
  [/^当前定标：(.+)$/, 'Profile: $1'],
  [/^修改 (\d+) 项选型$/, 'Edit $1 Decisions'],
  [/^已锁定选型 → 实现与工程影响总矩阵（(\d+) 项）$/, 'Locked Decisions → Engineering Impact Matrix ($1 items)'],
  [/^📊 全链路覆盖校验：Step 1 必做能力落位架构图 (.+)$/, '📊 End-to-End Coverage: V1 Capabilities Mapped ($1)'],
  [/^\(未配置\)$/, '(Unset)'],
  [/^(.+) · (\d+) 次请求 · ([\d,]+) tok · (.+)$/, '$1 · $2 calls · $3 tok · $4'],
  [/^(\d+) 步 · ([\d,]+) tok$/, '$1 steps · $2 tok'],
  [/^条款 (\d+) 项 · (.+)$/, 'Clauses $1 · $2'],
  [/^条款 (\d+) 项 ·$/, 'Clauses $1 ·'],
  [/^条款 (\d+) 项$/, 'Clauses $1'],
  [/^· 锁定前序测试 (\d+) 套 ·$/, '· $1 Locked Test Suites ·'],
  [/^· 锁定前序测试 (\d+) 套$/, '· $1 Locked Test Suites'],
  [/^· (\d+) 次请求 ·$/, '· $1 calls ·'],
  [/^(\d+) 次请求 ·$/, '$1 calls ·'],
  [/^次请求 ·$/, 'calls ·'],
  [/^次请求（非真实远端模型）$/, 'HTTP calls (non-remote mock)'],
  [/^本地回环 \/ Mock 告警：$/, 'Local / Mock Warning: '],
  [/^本机 Ollama：$/, 'Local Ollama: '],
  [/^· (\d+\.\d+s)$/, '· $1'],
  [/^实调回执：$/, 'Attestation: '],
  [/^环境 \((\d+)降级\)$/, 'Env ($1 Sandbox)'],
  [/^环境 \((.+)\)$/, 'Env ($1)'],
  [/^(\d+)降级$/, '$1 Sandbox'],
  [/^(\d+)真$/, '$1 Real'],
  [/^项 · (.+)$/, 'items · $1'],
  [/^我的工作室 · (\d+) (?:位成员|Agents|Members)$/, 'My Workspace · $1 Members'],
  [/^(.+?) · (产品经理|项目经理|研发|测试|UI 设计师|评审专家|运维|运营)$/, (_, n, r) => `${n} · ${translatePhraseToEn(r)}`],
  [/^(.+) · (\d+) 位成员$/, '$1 · $2 Agents'],
  [/^⚠️ (\d+) 项待落位$/, '⚠️ $1 Pending'],
  [/^🧩 (\d+) 个孤儿节点待核查$/, '🧩 $1 Orphan Node(s)'],
  [/^返回总台$/, 'Back to Lobby'],
  [/^收起侧边栏$/, 'Collapse Sidebar'],
  [/^工作区与会话导航$/, 'Workspaces & Session Navigation'],
  [/^快捷入口$/, 'Quick Shortcuts'],
  [/^发给\s*(.+?)…（支持按专业自动路由、一句话跨角色拆单、点击 ＋ 附带本机文件，或 @同事 接力）$/, 'Message $1… (auto-route by specialty, multi-role split, + attach files, or @mention)'],
  [/^发给(.+)$/, 'Message $1'],
  [/^显式 @(.+?) 点名直达$/, 'Direct @$1 mention'],
  [/^显式多成员 @点名（主答 @(.+?) \+ (\d+) 人入池接力）$/, 'Multi-agent @mention (Lead @$1 + $2 pooled)'],
  [/^多成员同时 @点名自动入池（@(.+?)）$/, 'Multi-agent @mention pooled (@$1)'],
  [/^复合多问拆单 → (.+?)子问题$/, 'Multi-question split -> $1'],
  [/^复合多问拆单（主答 (.+?) \+ (\d+) 角色子单入池）$/, 'Multi-question split (Lead $1 + $2 pooled)'],
  [/^领域意图直达（(.+?)）$/, (_, role) => `Domain intent route (${translatePhraseToEn(role)})`],
  [/^上下文追问粘性（承接 @(.+?) 上一条发言）$/, 'Follow-up thread stickiness (@$1)'],
  [/^当前阶段主责兜底（(.+?)）$/, (_, role) => `Active stage owner fallback (${translatePhraseToEn(role)})`],
  [/^🔥 P0 插话抢占合并 · (.+)$/, (_, rest) => `🔥 P0 Urgent Preemption · ${translatePhraseToEn(rest)}`],
  [/^回复失败 · (.+)$/, (_, msg) => `Reply failed · ${translatePhraseToEn(msg)}`],
  [/^(.+?) · (readonly|scoped_write|qa_verify) · (.+)$/, (_, role, prof, model) => `${translatePhraseToEn(role)} · ${prof} · ${model}`],
  [/^团队视图切换$/, 'Team View Switcher'],
  [/^Bench Studio 3D 协同办公室$/, 'Bench Studio 3D Collaborative Office'],
  [/^工位详情与实时协同聊天$/, 'Workstation Inspector & Live Chat'],
  [/^缩小$/, 'Zoom Out'],
  [/^放大$/, 'Zoom In'],
  [/^旋转 90°$/, 'Rotate 90°'],
  [/^⚠ Ask 审批 \((\d+)\)$/, '⚠ Ask Gate ($1)'],
  [/^(\d+) 位执行中$/, '$1 Active'],
  [/^Ask 审批待放行：$/, 'Pending Ask Approval:'],
  [/^多智能体接力协同$/, 'Multi-Agent Relay'],
  [/^在 Finder 中打开项目目录$/, 'Reveal Project Directory in Finder'],
  [/^展开侧边栏$/, 'Expand Sidebar'],
  [/^切换明暗外观$/, 'Toggle Appearance'],
  [/^搜索记录$/, 'Search'],
  [/^插件与运行环境$/, 'Plugins & Host'],
  [/^新建工作区$/, 'New Workspace'],
  [/^首次启动快速配置引导$/, 'Quick Start Onboarding'],
  [/^上传文件或新建项目$/, 'Upload File or New Project'],
  [/^添加文件或资料$/, 'Attach File or Source'],
  [/^发送消息$/, 'Send Message'],
  [/^端到端交付流程进度$/, 'End-to-End Delivery Progress'],
  [/^工作区文件$/, 'Workspace Files'],
  [/^环境 \(([^)]+)\)$/, 'Env ($1)'],
  [/^已对标 (.+)$/, 'Calibrated: $1'],
  [/^标杆定标 \((.+)\)$/, 'Calibrated ($1)'],
  [/^启动 Wave (\d+) 演进$/, 'Launch Wave $1'],
  [/^垂直用户故事拆单计划 \((.+)\)$/, 'Vertical User Story Plan ($1)'],
  [/^(\d+) 契约阶段 \+ (\d+) 编码切片$/, '$1 contract stages + $2 coding slices'],
  [/^已挂载原型 \((\d+) KB\)$/, 'Prototype Mounted ($1 KB)'],
  [/^演进 Diff \(\+(\d+)\/~(\d+)\)$/, 'Evolution Diff (+$1/~$2)'],
  [/^⏱ 同步预算 (\d+)ms \/ SLA ≤(\d+)ms (.+)$/, '⏱ Sync Budget $1ms / SLA ≤$2ms $3'],
  [/^(\d+) 项事实 · (\d+) 项 V1 能力$/, '$1 confirmed facts · $2 V1 capabilities'],
  [/^PRD (\d+)分 · 流程图 & 原型(.*)$/, 'PRD $1/20 · Flows & Prototype'],
  [/^架构体检 (\d+)\/100 · 四视图蓝图(.*)$/, 'Arch Health $1/100 · 4-View Blueprint'],
  [/^③ 架构文档与四视图蓝图 \((\d+)分\)$/, '③ SDD Doc & 4-View Blueprint ($1/100)'],
  [/^③ 架构文档与四视图蓝图 \((.+)\)$/, '③ SDD Doc & 4-View Blueprint ($1)'],
  [/^挂牌 (\d+) 项沙箱桩$/, '$1 Sandbox Stub(s) Declared'],
  [/^前缀回归 \((.+)\)$/, 'Prefix Regression ($1)'],
  [/^工作区 \((.+)\)$/, 'Worktree ($1)'],
  [/^审批待办 \((\d+)\)$/, 'Approvals ($1)'],
  [/^开发 \((\d+)\)$/, 'Build ($1)'],
  [/^团队 \((\d+)\)$/, 'Team ($1)'],
  [/^审批 \((\d+)\)$/, 'Approvals ($1)'],
  [/^团队拓扑 \((\d+)\)$/, 'Team Hub ($1)'],
  [/^高危拦截 (\d+)$/, 'High Catches: $1'],
  [/^跨角色评审 (\d+)$/, 'Cross-Role Reviews: $1'],
  [/^任务池 (\d+) 跑 \/ (\d+) 排$/, 'Pool: $1 running / $2 queued'],
  [/^任务池排队 (\d+)$/, '$1 queued in pool'],
  [/^并发 (\d+\/\d+)$/, 'Concurrency $1'],
  [/^@(.+) 协同$/, '@$1'],
  [/^(\d+) 个仓库 · (\d+) 条命令$/, '$1 repos · $2 commands'],
  [/^(.+) · v(\d+)$/, '$1 · v$2'],
  [/^(\d+) 项 MCP$/, '$1 MCP(s)'],
  [/^Ethan 已从 Maya 接力 · 完成 Anti-Mock Billing Adapter$/, 'Ethan took handoff from Maya · Completed Anti-Mock Billing Adapter'],
  [/^已落地 `src\/anti-mock\.mjs`，当 `STRIPE_API_KEY` 未配置时显式在 `\/api\/health` 披露 `sandbox_stub`，并在 `NODE_ENV=production` 下快速失败阻断。请 `@Claire` 启动独立 QA 契约核验。$/, 'Implemented `src/anti-mock.mjs`: exposes explicit `sandbox_stub` on `/api/health` when `STRIPE_API_KEY` is unset and fails fast under `NODE_ENV=production`. `@Claire` can now run independent QA verification.'],
  [/^查看全部 (\d+) 项待审工具调用 ›$/, 'View all $1 pending tool approvals ›'],
  [/^步骤检查点与 Git 时光回溯 \((\d+)\)$/, 'Step Checkpoints & Git Rewind ($1)'],
  [/^Ask 权限审批：(.+) \(Step (\d+)\) 等待放行$/, 'Ask Approval: $1 (Step $2) awaiting decision'],
  [/^Step (\d+) · (.+)$/, 'Step $1 · $2'],
  [/^审批备注：(.+)$/, 'Note: $1'],
  [/^Gate 0 多维需求澄清 \((\d+) 项待拍板\)$/, 'Gate 0 Clarifications ($1 pending)'],
  [/^阶段停点待拍板 · (.+)$/, 'Stage Gate Review · $1'],
  [/^提案 v(\d+)$/, 'Proposal v$1'],
  [/^根目录(\s*\d*)$/, 'Root$1'],
  [/^内置工具能力（(\d+) 项）：.+$/, 'Built-in Tools ($1): Edit/Patch, AST Repo Map, Glob/Grep, Shell, Git Diff, Web Fetch, Todo'],
  [/^尚未在设置挂载外部 MCP 服务.+内置 (\d+) 项 OS\/Skill 工具.+$/, 'No studio MCP server configured (also auto-discovers project .mcp.json stdio/HTTP servers). $1 built-in OS/Skill tools (AST Repo Map, Patch, Shell, Git Diff, Web Fetch, load_skill) are ready.'],
]

const PLACEHOLDER_EN = {
  '过滤文件名或路径…': 'Filter files or paths…',
  '过滤变更文件路径…': 'Filter changed files…',
  '工单标题': 'Issue Title',
  '描述你想构建的系统目标，点击 ＋ 附带本机需求文档，或直接 @专家 探讨方案…': 'Describe what you want to build, click + to attach local specs, or @mention an agent…',
  '输入文件名快速跳转（如 server.mjs、01-prd.md）…': 'Jump to file by name (e.g. server.mjs, 01-prd.md)…',
  '搜索文件、切换视图、查看 Git Diff 或执行快捷命令…': 'Search files, switch views, inspect Git Diff, or run commands…',
  '输入项目、工单、资料或消息关键词': 'Search projects, issues, sources, or messages…',
}

const SKIP_CLOSEST_SELECTOR = 'code, pre, .dsh-code-viewer, .dsh-diff-txt, .dsh-file-crumbs, .dsh-file-name, .dsh-files-root, script, style'
const TEXT_ORIG = new WeakMap()
const TEXT_WRITTEN = new WeakMap()
const ATTR_ORIG = new WeakMap()
const ATTR_WRITTEN = new WeakMap()

export function getUiLang() {
  try {
    const sp = new URLSearchParams(location.search).get('lang')
    if (sp === 'en' || sp === 'zh') {
      localStorage.setItem('bench_lang', sp)
      return sp
    }
    const saved = localStorage.getItem('bench_lang')
    if (saved === 'en' || saved === 'zh') return saved
  } catch { /* ignore */ }
  const meta = typeof document !== 'undefined'
    ? document.querySelector('meta[name=harness-lang]')?.getAttribute('content')
    : null
  if (meta === 'en') return 'en'
  const navLang = typeof navigator !== 'undefined' ? String(navigator.language || '') : ''
  if (navLang) return /^zh\b/i.test(navLang) ? 'zh' : 'en'
  return meta === 'zh' ? 'zh' : 'en'
}

export function isEn() {
  return getUiLang() === 'en'
}

export function t(zh, en) {
  return getUiLang() === 'en' ? en : zh
}

export function uiLocale() {
  return getUiLang() === 'en' ? 'en-US' : 'zh-CN'
}

export function tr(zh) {
  return getUiLang() === 'en' ? translatePhraseToEn(zh) : zh
}

export function setUiLang(lang) {
  const next = lang === 'en' ? 'en' : 'zh'
  try {
    localStorage.setItem('bench_lang', next)
    const u = new URL(location.href)
    if (u.searchParams.has('lang')) {
      u.searchParams.set('lang', next)
      history.replaceState(null, '', u.pathname + u.search + u.hash)
    }
  } catch {}
  document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN'
  return next
}

export function translatePhraseToEn(raw) {
  const s = String(raw ?? '')
  const trimmed = s.trim()
  if (!trimmed) return s
  if (Object.hasOwn(EXACT_EN, trimmed)) {
    return s.replace(trimmed, EXACT_EN[trimmed])
  }
  for (const [rx, rep] of REGEX_EN) {
    if (rx.test(trimmed)) {
      const out = typeof rep === 'function' ? trimmed.replace(rx, rep) : trimmed.replace(rx, rep)
      return s.replace(trimmed, out)
    }
  }
  return s
}

export function applyDomI18n(root = document.body, lang = getUiLang()) {
  if (!root) return
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
  const langLbl = document.getElementById('lang-toggle-label')
  if (langLbl) langLbl.textContent = lang === 'en' ? 'EN' : '中文'

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const parent = node.parentElement
    if (!parent || parent.closest(SKIP_CLOSEST_SELECTOR)) continue
    const curVal = node.nodeValue || ''
    if (!curVal.trim()) continue

    if (!TEXT_ORIG.has(node) || curVal !== TEXT_WRITTEN.get(node)) {
      TEXT_ORIG.set(node, curVal)
    }
    const baseZh = TEXT_ORIG.get(node) ?? curVal

    if (lang === 'zh') {
      if (curVal !== baseZh) {
        node.nodeValue = baseZh
        TEXT_WRITTEN.delete(node)
      }
    } else {
      const nextEn = translatePhraseToEn(baseZh)
      if (nextEn !== baseZh) {
        node.nodeValue = nextEn
        TEXT_WRITTEN.set(node, nextEn)
      }
    }
  }

  const els = root.querySelectorAll('[placeholder], [title], [aria-label]')
  for (const el of els) {
    if (el.closest('.dsh-code-viewer, .dsh-diff-viewer')) continue
    let origMap = ATTR_ORIG.get(el)
    if (!origMap) {
      origMap = {}
      ATTR_ORIG.set(el, origMap)
    }
    let writMap = ATTR_WRITTEN.get(el)
    if (!writMap) {
      writMap = {}
      ATTR_WRITTEN.set(el, writMap)
    }
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      if (!el.hasAttribute(attr)) continue
      const cur = el.getAttribute(attr) || ''
      if (origMap[attr] === undefined || cur !== writMap[attr]) {
        origMap[attr] = cur
      }
      const base = origMap[attr]
      if (lang === 'zh') {
        if (cur !== base) {
          el.setAttribute(attr, base)
          delete writMap[attr]
        }
      } else {
        const mapped = (attr === 'placeholder' && PLACEHOLDER_EN[base]) ? PLACEHOLDER_EN[base] : translatePhraseToEn(base)
        if (mapped !== base) {
          el.setAttribute(attr, mapped)
          writMap[attr] = mapped
        }
      }
    }
  }
}
