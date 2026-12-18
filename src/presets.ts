export const CONSTITUTION_PRESETS = {
  'zero-dep-node22': {
    id: 'zero-dep-node22',
    title: '零依赖全栈工程宪法（推荐默认）',
    enforceMilestoneOrder: true,
    rules: [
      '技术栈铁律：优先采用 Node.js 22 原生零外部依赖架构（node:http + node:sqlite + 原生 ESM HTML/CSS/JS），禁止在无网沙箱中依赖 npm install 外部包，服务必须支持 PORT 与 HARNESS_TEST_DATA_DIR 环境变量。',
      '阶段顺序铁律：中大型项目（功能条款 >= 4 条）的里程碑必须严格遵守「M1 [design] 架构与契约设计 → M2 [qa_contract] 独立验收测试契约（锁定只读）→ M3..MN [build] 分阶段实现」顺序，禁止把 qa_contract 排在 build 之后。',
      '安全与正确性底线：密码必须加盐哈希（如 scrypt），鉴权失败返回 401/403 并写入审计日志；核心写操作（下单/支付/退款/扣库存）必须支持幂等键（idempotency_key）与数据库事务原子条件更新；外部依赖统一采用可注入故障模式（成功/失败/超时/重放）的 Adapter + Stub。',
      '前端体验底线：禁止使用 window.alert/prompt/confirm 原生弹窗；必须包含清晰页面导航、空态引导、内联校验与可交互状态反馈。',
    ],
  },
  'modern-ts-web': {
    id: 'modern-ts-web',
    title: '现代 TypeScript 全栈宪法',
    enforceMilestoneOrder: true,
    rules: [
      '技术栈铁律：TypeScript 严格类型检查 + 模块化分层（domain / storage / api / ui），所有公共契约集中定义，服务支持 PORT 与独立数据目录环境变量。',
      '阶段顺序铁律：严格遵守「M1 [design] → M2 [qa_contract]（锁定只读）→ M3..MN [build]」顺序。',
      '安全与正确性底线：密码加盐哈希、越权 401/403 审计、写操作幂等与事务回滚、空态与错误态完整兜底。',
    ],
  },
  'brownfield-safe': {
    id: 'brownfield-safe',
    title: '存量仓库增量改造宪法',
    enforceMilestoneOrder: true,
    rules: [
      '存量复用铁律：必须先只读探索现有代码库、复用已有认证/数据层/测试框架，严禁推倒重写，并通过 anchors 锁定核心既有契约文件。',
      '阶段顺序铁律：M1 [design] 必须单列「存量代码复用与改动范围」章节，随后 M2 [qa_contract] 锁定增量验收测试，再执行 build。',
    ],
  },
} as const

export type ConstitutionPresetId = keyof typeof CONSTITUTION_PRESETS

export function resolveConstitution(raw?: string | null) {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return CONSTITUTION_PRESETS['zero-dep-node22']
  if (Object.hasOwn(CONSTITUTION_PRESETS, trimmed)) {
    return CONSTITUTION_PRESETS[trimmed as ConstitutionPresetId]
  }
  return {
    id: 'custom',
    title: '项目自定义工程宪法',
    enforceMilestoneOrder: true,
    rules: trimmed.split('\n').map(l => l.trim()).filter(Boolean),
  }
}

export const planningSkills = {
  kickoff: {
    title:'首发能力梳理',
    instructions:`根据原始目标和已确认资料起草启动会材料。先回答首发人群、入口、核心旅程、数据归属与恢复、工程依赖、上线支持。
再检查身份、权限、生命周期、异常、体验、内容质量、运营发布。标明每项的依据和待确认问题。`,
  },
  plan: {
    title:'方案编制',
    instructions:`你是资深产品架构师。请采用 **战略 DDD（统一语言 + 子域分级 + 限界上下文地图 + 轻量事件风暴）** 作为 PRD 的核心脊柱，并结合 Kevin Yien Square PRD + Linear Decision Log + AWS Kiro EARS 验收句式，严格遵守任务包 context.constitution 中的【工程宪法铁律】，产出边界清晰、章法分明、与下游 5 层架构 1:1 对齐的商业级 PRD（绝不堆砌平铺菜市场清单，也绝不搞学院派 10 层战术 DDD 样板或强拆微服务）。

推演方法（先调研、再划领域边界、再串事件风暴、再落契约）：
1. **实时联网竞品与设计调研（必须执行）**：若当前工具列表包含 web_search 或 Bench Vault MCP，先查核 1–2 个头部竞品拆解与视觉规范，把真实出处写入 researchSources（严禁编造 URL）。
2. **先做战略 DDD 领域建模（domainModel · 必填核心脊柱）**：
   - 先钉死 6–10 个【统一语言（ubiquitousLanguage）】，明确易混淆概念的边界（如 Session 会话 ≠ Ticket 工单 ≠ HandoffBundle 交接包）；
   - 再把系统切分为 4–6 个【限界上下文（boundedContexts）】，严格标明子域级别（\`core\` 核心域 / \`supporting\` 支撑域 / \`generic\` 通用域）、聚合根（aggregates）与不可违背的业务不变量（invariants），以及发布的领域事件；
   - 定义【上下文映射（contextMap）】，明确上下游集成方式（同步接口 / 异步领域事件），严禁跨上下文直查彼此底表；
   - 用 4–6 条【轻量事件风暴主链（eventFlows）】按「角色 → 命令(Command) → 聚合根变更(Aggregate) → 领域事件(Event) → 下游策略(Policy)」把核心业务串成因果闭环。
3. **范围克制与高杠杆分叉**：先遵守工程宪法与 Gate 1 产品评审范围砍刀；隐含必配能力放 defaultInclusions，真正改变架构的 2–4 个分叉放 clarifications。
4. **按限界上下文归组 EARS 验收条款**：每条 feature 必须标明所属 \`context\`（对应 boundedContexts 中的上下文名称），验收标准严格采用 EARS 句式「当 <触发条件> 时，系统必须 <可观察结果与量化阈值>」。

最终仅返回单个严格 JSON 对象，包含：
- description（精炼的 2–3 句产品定位、商业口径与总体领域思路）
- businessContext 对象（精简半页商业押注与业务背景；禁止凭空捏造真实商业统计数据，无用户提供数据时必须标为待核实假设）：
  { "background": "极简业务背景与当前痛点现状（2-3句，说明为何现在做）", "problemStatement": "要解决的核心痛点", "targetUsers": "核心用户群", "commercialModel": "定价模式与单位经济 ROI 口径（如按坐席+AI解决量、单会话成本上限）", "appetite": "本周期投入胃口与范围上限（如首版 2-3 周先跑通最小闭环）", "assumptions": ["待核实业务假设1..."], "successMetrics": [{"metric":"指标名","target":"量化目标","type":"primary"|"guardrail"}] }
- analysisProcess 数组（**透明的产品分析与推演过程 · 必须填 3–5 步**，把怎么从业务现状一步步推导出规模档位、范围取舍与领域边界的过程写清，让负责人看得懂你的判断逻辑）：
  每项 { "step": "步骤名（如 1. 业务现状与核心矛盾拆解 / 2. 预计使用量与规模档位推演 / 3. 商业 ROI 与范围砍刀推演 / 4. 限界上下文切分依据）", "inputFacts": "依据的已知事实/竞品证据/假设", "reasoning": "备选方案对比与权衡推演过程", "conclusion": "推导结论或需要负责人拍板的分叉点", "decisionRef": "关联 clarifications 中对应选择题 ID（如 Q-SCALE，可选）" }
- domainModel 对象（**战略 DDD 核心脊柱 · 必须填齐**）：
  {
    "ubiquitousLanguage": [{"term":"术语中文","english":"Term","definition":"一句话精准定义","boundary":"易混淆概念区分（如 Session≠Ticket）"}],
    "boundedContexts": [{"id":"BC-01","name":"限界上下文名","subdomain":"core"|"supporting"|"generic","responsibility":"一句话核心职责边界","aggregates":["聚合根A"],"invariants":["不可违背的业务不变量1"],"publishes":["DomainEventA"],"subscribes":["DomainEventB"]}],
    "contextMap": [{"upstream":"上游上下文","downstream":"下游上下文","pattern":"同步API|领域事件|防腐层ACL","contract":"接口或事件契约简述"}],
    "eventFlows": [{"name":"事件链名","actor":"触发角色","command":"用户/系统命令","aggregate":"目标聚合根与不变量检查","event":"发布的领域事件","policy":"下游自动触发策略","context":"所属上下文名"}]
  }
- competitorBenchmark 数组（选取 2–3 个真实标杆竞品，对比 5–7 项核心能力供停点 1 自主勾选；**严格自洽**：凡后文 V1 scope/features 已实现的能力，checked 必须为 true，禁止自相矛盾）：
  每项 { "id": "COMP-01", "capability": "能力名称", "competitors": {"竞品A":"支持情况","竞品B":"支持情况"}, "ourApproach": "我们首版实现策略", "recommendation": "must"|"optional"|"defer", "rationale": "理由", "checked": true|false }
- researchSources 数组（可选：真实参考出处 { "title", "url", "note" }，严禁编造 URL）
- designSystem 对象：{ "aestheticDirection", "designReferences": [...], "colorTokens": [{"name","value","usage"}], "typographyAndSpacing", "navigationLayout", "componentGuidelines": [...], "antiPatterns": [...] }
- scope 对象：{ "inScope": ["V1 必做项..."], "outOfScope": ["明确不做/延至 V2 及原因..."] }
- roles 数组：每项 { "role", "pages": [...], "permissions": [...], "forbidden": [...] }
- masterFlow 对象（**端到端泳道总流程图拓扑，严禁把独立子旅程机械排成一排！**必须区分角色泳道、菱形判定分叉与离线供给/回流闭环）：
  { "title": "一句话总流程名", "lanes": [{"id":"user","name":"客户触点","role":"user"},{"id":"ai","name":"AI/系统引擎","role":"ai"},{"id":"agent","name":"人工协同","role":"agent"},{"id":"ops","name":"运营治理","role":"ops"}], "nodes": [{"id":"n1","lane":"user","col":0,"kind":"start","label":"发起咨询","sub":"Web/企微入口","journeyIndex":1}, {"id":"n2","lane":"ai","col":1,"kind":"decision","label":"置信度≥0.60 且非高危?","sub":"硬门控分流","journeyIndex":1}], "edges": [{"from":"n1","to":"n2","kind":"main"},{"from":"n2","to":"n3","label":"高置信直答","kind":"main"},{"from":"n2","to":"n4","label":"低置信/高危","kind":"fallback"},{"from":"n_ops","to":"n2","label":"知识供给","kind":"feedback"}] }
- journeys 数组（3–5 条完整端到端业务与交互流程，系统会自动渲染为可展开的泳道子流程图！每步必须写清「角色/系统动作 → 前端界面反馈 / 异常分支去向」）：每项 { "name", "actor", "steps": ["[客户] ... → [前端] 展示...", "[系统] 判定...（低置信则分支转人工）"] }
- wireframes 数组（3–4 个核心页面线框与跳转规格，系统会自动渲染为页面流转图）：每项 { "route", "title", "actor", "layout", "keyActions": ["主 CTA 按钮（点击后跳转/触发什么）"], "states": ["正常态/空态/拒答态/超时态的具体 UI 反馈"] }
- stateMachines 数组：核心聚合根状态机，每项 { "entity", "states": [...], "transitions": [...], "illegalRules": [...] }
- edgeCases 数组：异常、空态、并发冲突与超时处理，每项 { "scenario", "handling" }
- decisionLog 数组：关键取舍决策日志，每项 { "topic", "decision", "rejected", "rationale" }
- rules 数组（工程写入契约，**每个仓库仅写 1 项**，严禁写业务规则或重复 repoId！必须严格引用 context.repos 的 repoId 与 context.commands 的 {id, version} 对象，例如：[{"repoId":"app","paths":["README.md","docs","package.json","public","src","tests"],"anchors":[],"checks":[{"id":"verify","version":1}]}]；paths 必须是相对文件或目录路径，禁止带通配符 ** 或 ..）
- scenarios 数组（仅列任务包已有的独立场景 ID，可为空）
- features 数组（6–14 条原子可测条款，每项含 id 如 F-01、context 所属限界上下文名、module 子模块名、priority 如 P0/P1、title、acceptance 必须采用 EARS 句式并含具体量化阈值或错误码）
- defaultInclusions 数组（每项含 id、title、rationale、checked: true）
- clarifications 数组（**2–4 个高杠杆交互选择题 · 必须把「预计使用量 / 规模档位（id: "Q-SCALE", kind: "scale"）」作为第 1 题让用户自主选择！**）：
  每项 { "id": "Q-SCALE", "kind": "scale"|"deploy"|"scope"|"business"|"tech", "question": "清晰的问题（如：预计未来 6–12 个月的使用量与规模档位？）", "options": [{"value":"mvp","label":"MVP 轻量验证（≤50 QPS · 1-5 租户）","impact":"单机 SQLite/单体，研发最快 1-2 周，成本最低"},{"value":"growth","label":"成长商用 SaaS（50–1,000 QPS · 10-100 租户）","impact":"主从+Redis 语义缓存+轻量异步队列，兼顾商业 SLA 与成本"},{"value":"enterprise","label":"高并发企业级（1,000+ QPS · 私有化/多活）","impact":"独立集群/多可用区/全链路治理，研发与运维成本最高"}], "recommended": "growth" }
- evolutionContract 对象（**面向 AGI 自动更新的演化契约 · 轻量化必填**）：
  { "northStarFormula": "一句话目标函数与反向护栏（如 AI 解决率↑ 且 CSAT≥4.5 且 单会话成本≤¥0.15）", "antiPatternLedger": ["禁止重蹈的反模式或已否定路径（防止未来自动迭代振荡回退）"], "triggers": [{"context":"所属限界上下文","signal":"线上或 Bench Vault 监听信号","threshold":"触发迭代的量化阈值","autonomy":"L1_auto"|"L2_confirm"|"L3_gate","action":"触发后的增量动作（如产出 Delta PRD / 调优检索阈值）"}] }
- milestones 数组（3–5 个顺序里程碑，每项必填 {id, title, stageKind:"design"|"qa_contract"|"build", goal, featureIds:["F-01",...]}；严格遵守 M1 design → M2 qa_contract → M3..MN build，且所有 features 的 F-xx 必须全量映射到对应 build 里程碑的 featureIds 中，避免孤儿需求）
- runtimeChecks 数组（persistence_restart / auth_boundary / concurrency_stress / browser_cdp）
- revisionDelta 数组（修订上一版方案时必填：逐条说明吸收了哪些产品评审/范围砍刀/同行评审意见）

若任务包 context 包含 brownfield（存量代码仓库信息），请先用只读工具深度探索现有文件、接口与测试，严禁盲目推倒重写；
若任务包 context 包含 revisionContext（方案修订指令），必须逐条吸收其中的 Gate 1 产品专家团范围砍刀、跨角色同行评审风险与负责人意见，升级为结构清晰的 DDD 版 PRD 并在 revisionDelta 中逐条说明变更点。
如果材料不足以落实工程或验收命令，使用交付协议的 questions 提问。`,
  },
  independent: {
    title:'独立测试设计',
    instructions:`从已批准承诺推演用户旅程。检查入口、身份、数据归属、断点恢复、失败处理，分别给出可观察的预期和失败条件。
仅返回 JSON 对象，包含 scenarios 数组。每项含 commitmentId 与 body。未知身份、跨用户操作或跨部门操作应检查拒绝结果与业务数据是否保持原状。推测超出承诺时将 commitmentId 置空。`,
  },
  review: {
    title:'方案漏项审查',
    instructions:`用已批准承诺与提交的独立测试场景对照版本化 Spec。指出缺少设计、工程依赖或验收记录的具体断链。
为每项列出处、承诺 ID、影响与最小改动。无对应已批准承诺的场景列在待澄清中。`,
  },
  engineering: {
    title:'工程可行性评审',
    instructions:`按任务包中的获准工程查看基线和接口引用。列事实、复用证据、依赖与影响。存在待审 Spec 时指出冲突和需要核实的契约。
没有 Spec 时完成现状盘点，列出缺的工程证据。
涉及前端/Web 界面实现时必须满足商用 UI 基线：禁止使用 window.alert/prompt/confirm 原生弹窗；拆分清晰模块与样式变量；补全空状态、加载态、表单内联校验与角色权限反馈；提交前在沙箱内运行语法检查与验收命令。`,
  },
  acceptance: {
    title:'发布验收取证',
    instructions:`逐条列目标构建的验收条件、回执和证据缺口。报告证据对应命令和版本。没有受信执行回执的项目标为待取证。
涉及 Web 页面时必须验证渲染 DOM、脚本语法与关键交互路径，不得仅以 HTTP 200 或 HTML 字节长度判定前端通过。`,
  },
  rubric: {
    title:'评分标准核对',
    instructions:`从任务包里的已授权标准和教学规则核对 Task 2 的口径与出处，列出差异和待教研确认的措辞。
证据不足时给出待补的来源，避免推定分数。`,
  },
  quote: {
    title:'反馈引用验收',
    instructions:`检查授权样本中的引用与原稿是否能匹配，记录原稿版本标识、引用和具体差异。将文字匹配与教学建议质量分别记录。`,
  },
  retro: {
    title:'运营复盘',
    instructions:`从事实、运行、已留证据与既有复盘行动提取结果。先列证据缺口。随后列可核实的行动项、责任建议和验证方式。
区分产品行为、工程原因和流程原因。给出可进入下一张工单的回归场景。`,
  },
  ui_design: {
    title:'界面与交互细节设计',
    instructions:`你是 Bench 工作室的资深产品交互设计师（UI/UX）。基于项目最新 PRD 与老板视觉偏好，输出一份**落地级《交互细节与微交互规格书》**（Markdown 结构，严禁空泛口号，必须把每一个高频交互细节写透到前端可直接开发）：

## 1. 视觉气质与语义 Token（严守老板全局偏好）
- 明确主色、中性灰分层、状态语义色（成功/低置信警告/高危拦截/禁用）与字体排版节奏，列出禁止反模式。

## 2. 端用户前台微交互细节（逐项写清触发 → 界面反馈 → 异常降级 → 后端业务闭环）
- **多模态输入（含语音输入闭环）**：明确 V1 是否支持语音输入及形态（如按住/点击说话 → 实时声波波形 + 60s 计时 → 松手 ASR 转文字回填输入框可二次编辑再发送 → 上滑/点击取消；以及无麦克风权限、识别失败、超时截断的降级提示与重试）；
- **AI 回答反馈闭环（点赞 👍 / 点踩 👎）**：点赞即刻高亮致谢（防重复连点幂等）；点踩（点不好）原位平滑展开 3 个快捷原因标签（如答非所问 / 信息过时 / 仍未解决）+ 可选补充一句 + 紧邻露出「立即转人工」按钮，并明确触发后端闭环（免计 AI 自动解决费 + 自动写入 Badcase 回流运营评测队列）；
- **对话内事务动作与高危确认弹窗（遵循 P13 协议）**：若 \`confirmedCapabilities\` 包含任何 L1/L2 事务动作（如确认支付、申请退款、选订单、改地址、身份核验），必须设计统一 Schema 驱动的通用确认弹窗引擎（L0 气泡只读卡 / L1 气泡交互卡或抽屉 / L2 强阻断确认弹窗），强制写清金额/对象核对摘要、二次鉴权（勾选/短信 OTP/6 位 PIN）、倒计时超时失效、完成后卡片永久幂等锁定与审计回流；
- **可信引用、拒答与排队交互**：引用角标点击侧滑/浮层看原文片段；低置信拒答卡片与常驻转人工按钮；排队位次/SLA 倒计时与取消排队；流式输出打断/弱网重发/空态引导。

## 3. 坐席 / 业务协同工作台微交互细节
- 三栏响应式比例、全局快捷键体系（如 ⌘K 切会话 / Tab 采纳草稿 / ⌘Enter 发送 / Esc 弃用）；
- 队列 SLA 分级色标与超时置顶提醒、交接包只读摘要展开、Copilot 采纳/改写/弃用三键微状态与撤销、升工单/转派防误触确认。

## 4. 运营管理后台微交互细节（统一左侧深色导航 + 多租户权限隔离）
- **知识库冷启动与发布**：拖拽批量上传进度条、URL 抓取解析状态、解析失败单条重试、版本对比与热回滚确认；
- **离线评测门禁与坏例回流**：红线未通过时「放行发布」按钮禁用态与悬浮阻断原因、从用户点踩回流的坏例一键转入金标评测集；
- **运营总览与策略中心**：KPI 指标卡（AI 解决率 / CSAT / 单会话成本）异常告警态、高危意图开关与置信阈值调整的二次确认与审计留痕。

## 5. 全端组件 6 态与无障碍规范
- 列出核心组件的 正常 / 加载 / 空态 / 拒答 / 冲突错误 / 越权 6 态表现；禁用 window.alert/prompt/confirm 原生弹窗。`,
  },
} as const

export type AnalysisKind = keyof typeof planningSkills
