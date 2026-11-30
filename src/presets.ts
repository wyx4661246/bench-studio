export const planningSkills = {
  kickoff: {
    title:'首发能力梳理',
    instructions:`根据原始目标和已确认资料起草启动会材料。先回答首发人群、入口、核心旅程、数据归属与恢复、工程依赖、上线支持。
再检查身份、权限、生命周期、异常、体验、内容质量、运营发布。标明每项的依据和待确认问题。`,
  },
  plan: {
    title:'方案编制',
    instructions:`先定位需求来源和已批准首发承诺，明确用户、入口、数据归属和范围。列出工程依赖、状态恢复与失败行为。
从用户、入口、身份与权限、数据归属、异常恢复这五个方向逐项核对原始需求。写明已覆盖的行为、依据和待确认的取舍。例如“主管审批”应能追到登录身份、部门关系和服务端授权。
用给出的仓库和已登记命令编制方案。每个工程要列可写路径、锁定文件、验收命令及版本。
最终仅返回 JSON 对象，包含 description 字符串、rules 数组与 scenarios 数组。
rule 包含 repoId、paths、anchors（文件路径数组）和 checks（id 与 version 数组）。
scenarios 仅列任务包已有的独立场景 ID，可为空。如果材料不足以落实工程或验收命令，使用交付协议的 questions 提问。`,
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
没有 Spec 时完成现状盘点，列出缺的工程证据。`,
  },
  acceptance: {
    title:'发布验收取证',
    instructions:`逐条列目标构建的验收条件、回执和证据缺口。报告证据对应命令和版本。没有受信执行回执的项目标为待取证。`,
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
} as const

export type AnalysisKind = keyof typeof planningSkills
