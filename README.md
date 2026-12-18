# Agent Team Harness（同栈工作室）

> 零外部运行时依赖的本地多 Agent 软件交付工作台：内置多步受控 Agent Loop、3 级模型推荐路由、阶段性产物与 Milestone 流水线、开放 `SKILL.md` / Stdio MCP 生态，以及硬性反偷懒 + Chrome CDP 真浏览器冒烟 + 冷启动独立 QA 验收门禁。

## 解决什么痛点

长周期 AI 编码任务最常见的三类翻车：**方向假设偏离、功能简陋缺项、冒烟测试过不了**。同栈工作室通过“**2 次低摩擦人工停点 + 阶段性落盘产物 + 确定性硬门禁**”解决：

1. **停点 1 范围与规模对齐（防偏离 / 防简陋）**：产品 Agent 按同类成熟产品对标推演，给出 **默认补齐的系统基线（可勾选）**、**2–4 道高杠杆路线拍板选择题（如使用规模与并发量级）** 以及 **原子功能条款账本 `F-01..F-N`**（默认全 `failing`）。
2. **多阶段产物与单仓库多 Milestone 顺序编排（防上下文爆掉）**：支持将中大型项目自动拆成 `M1 架构设计 (docs/02-design.md)` → `M2 独立 QA 验收测试契约（后续锁定只读）` → `M3..MK 分模块实现`，每阶段独享隔离 Git worktree 与 25 步预算，自动继承前序阶段提交并把阶段文档实时呈现在「项目流程」与「交付物」页。
3. **三道确定性外环硬门禁 + 冷启动独立 QA（保冒烟 / 防偷懒）**：
   - **Anti-Stub 静态拦截**：自动拦截残留 `TODO/FIXME`、`NotImplementedError`、`敬请期待`、空点击事件及 `window.alert/confirm/prompt`。
   - **零依赖 Chrome CDP 真浏览器运行态冒烟**：基于 Node 22 原生 `WebSocket` 直连无头 Chrome，拉起隔离预览并自动点击切换导航视图，强制校验零 JS 异常、零 `console.error`、零 4xx/5xx 请求与非白屏。
   - **条件专项运行态 Check + 冷启动独立 QA**：按需执行重启持久化、鉴权边界（401/403）、并发压测，并由全新上下文的独立 QA 对照 `F-01..F-N` 逐条裁定，缺漏自动带根因提示打回定向重修（低档模型失败自动升档至 L3 旗舰模型）。

## 核心特性一览

- **零外部 CLI 依赖，开箱即用**：内置原生多步 Tool-Calling Agent Loop，支持 OpenAI 兼容网关（DeepSeek / OpenAI / NewAPI 等）、Anthropic Claude 与本机 Ollama；同时保留旧版外部 CLI（OpenCode / DSH）兼容。
- **3 级模型推荐路由 & 真机探针校准**：自动拉取 `/v1/models` 目录并分级为 **L3 旗舰推理 / L2 均衡主力 / L1 极速交互**，支持一键实测校准（TTFT 延迟 / 工具调用 / 思考输出）与按岗位智能分配。
- **17 项受控 OS 工具 + Stdio MCP + 开放 `SKILL.md`**：内置沙箱 `run_shell`、文件读写/移动/删除、`find_files`、`git_status`/`git_diff`、`os_info`、SSRF 防护 `web_fetch`、`update_todo` 与 `load_skill`；支持挂载任意标准 `stdio` MCP Server，并渐进式按需加载项目 `.skills/`、内置工程技能与本机 `~/.agents/skills/`；复盘可一键沉淀新 `SKILL.md`。
- **实时 SSE 事件总线 & 一键预览同步**：前端通过 `/api/events` 实时流式呈现聊天回复、实时 Todo 进度与工具轨迹；停点 2 支持一键启动本地验收预览与 `fast-forward` 同步代码回真实 Git 仓库。

## 架构概览

```text
Browser UI (src/ui/{app,company,messenger}.js)
   │  HTTP JSON + Live SSE (/api/events)
   ▼
Local Server (src/server.ts) ──► SQLite WAL Store (src/project-store.ts, company-store.ts, team-store.ts)
   │
   ▼
Supervisor Runtime (src/runtime.ts)
   ├── Native Agent Loop (src/agent-loop.ts)  [Streaming SSE · 32K Thinking · Compaction · Retry]
   │     ├── OS & Sandbox Toolkit (src/os-tools.ts)        [17 built-in tools + macOS sandbox-exec]
   │     ├── Progressive SKILL.md Loader (src/skills-loader.ts)
   │     ├── Stdio MCP Client Pool (src/mcp-client.ts)
   │     └── 3-Tier Model Router & Bench (src/model-tiers.ts)
   └── Outer Quality Gates (src/quality-gates.ts, src/browser-check.ts)
         ├── Git Diff Scope & Locked QA Anchor Verification
         ├── Anti-Stub Static Scanner
         ├── Chrome CDP Runtime Smoke & Conditional Checks (Restart / Auth / Concurrency)
         └── Cold-Start Independent QA Evaluator + Auto-Repair L3 Escalation
```

## 快速开始

环境要求：**Node.js >= 22.22.2**（利用内置 `node:sqlite`、原生 TypeScript 类型剥离与内置 `WebSocket`）与 **Git**；启用真浏览器 CDP 冒烟需本机安装 Chrome / Chromium。

```sh
# 1. 导出你的模型网关 API Key（密钥仅存在于进程环境，永不落盘 SQLite 或 Git）
export DEEPSEEK_API_KEY="your-api-key"

# 2. 启动本地工作台（可用 HARNESS_PORT 指定端口，HARNESS_DATA_DIR 指定数据目录）
npm start
```

打开终端打印的 `http://127.0.0.1:<port>`：
1. 进入 **「全局配置」或「团队设置」→「添加模型连接」**，填入 Base URL、环境变量名（如 `DEEPSEEK_API_KEY`），点击 **「拉取目录」→「实测校准」→「智能分配岗位」**。
2. 进入 **「员工名册」** 聘用团队成员（产品 / 项目经理 / 研发 / 测试）。
3. 点击 **「＋ 下发项目」**，勾选自动初始化 Git 仓库与自动流水线，即可体验完整双停点多阶段交付。

### 桌面端打包（可选）

```sh
npm ci
npm run desktop
npm run package
```

## 运行测试

```sh
npm test
```

完整测试套件（26 项端到端与单元测试）覆盖：旧库迁移（v1 → v13）、工作区租约与契约围栏、多步 Agent Loop 与上下文压缩、SSE 流式事件、OS 沙箱与 SSRF 拦截、Stdio MCP 握手调用、3 级模型路由与自动升档 L3、Anti-Stub 门禁、Chrome CDP 真实运行时冒烟、单仓库 `M1→M2→M3` 顺序里程碑与 QA 测试只读锁定、以及复盘沉淀 `SKILL.md`。

## 安全说明

- API Key 与 MCP 凭据仅保存**环境变量名**，运行时从宿主进程环境变量注入并在日志中自动脱敏。
- 本地服务默认仅绑定 `127.0.0.1`，所有接口均校验 `Host`、`Origin` 与每会话随机 `x-harness-session` 令牌。
- 研发运行在独立 Git worktree 与 macOS `sandbox-exec` 受限沙箱中，禁止写 `.git`、禁止提权/破坏性 Shell 命令、禁止访问私网/回环地址（SSRF 防护）。

## License

[MIT](LICENSE)
