<div align="center">

# Bench Studio

**零外部运行时依赖的 Node 22 AI Agent 工程验证护栏、无头 CLI / MCP 服务与多智能体交付工作台**

*通过无头 CI 门禁 CLI（`bench-studio verify`）、Stdio MCP 服务（`bench-studio mcp`）、TypeScript SDK、GitHub Action 与可选 Web/Electron 工作台及 3D 协同办公室，阻止 AI 编码 Agent 篡改测试、隐藏 Mock 与交付残次前端。*

[![CI](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%200%20errors-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Runtime Deps](https://img.shields.io/badge/runtime%20dependencies-0-0F766E)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-1D4ED8)](LICENSE)

[English](README.md) · **简体中文** · [快速开始](#-30-秒快速开始cli--mcp--sdk--工作台) · [无头 CI 与 GitHub Action](#-无头-ci-门禁与-github-action) · [Stdio MCP 服务](#-stdio-mcp-服务接入-claude-code--opencode--cline--cursor) · [编程 SDK](#-nodets-编程-sdk) · [基准评测](#-可复现工程门禁评测) · [架构](#-系统架构)

</div>

---

## 为什么做 Bench Studio？

长程 AI 编码 Agent 在真实工程项目中最常见的四类翻车：
1. **篡改测试刷绿（Reward Hacking）**：测试失败时直接弱化断言或修改测试文件，使 `npm test` 虚假通过。
2. **静默 Mock 假象（"Demo Ware"）**：接口返回写死桩数据（`TODO`、`window.alert()`、内存数组冒充 PostgreSQL/Stripe）却回报 `200 OK` 与 `passing`。
3. **盲目交付前端**：只靠静态 `curl 200` 检测，漏掉运行时 JS 异常、空按钮、低对比度及未渲染的 `**Markdown**` 原文。
4. **需求假设与架构脱节**：未澄清边界与技术约束便直接堆代码。

**Bench Studio** 直接基于原生 **Node.js >= 22.18.0**（`node:sqlite` WAL + `node:http` SSE + 原生 `WebSocket` Chrome CDP + 原生 TypeScript strip-types，**0 第三方运行时依赖**）构建确定性验证护栏。你既可以通过 **`bench-studio verify`**、**`bench-studio mcp`** 或 **TypeScript SDK** 直接把护栏接入现有的 Claude Code / OpenCode / Cline / GitHub CI 流水线，也可以启动完整 **Studio 可视化工作台**（支持 `--cwd` 直连本地仓库或 `--demo` 免 Key 演示）。

---

## ⚡ 30 秒快速开始：CLI · MCP · SDK · 工作台

基于 **0 第三方运行时依赖**，克隆源码后在 Node.js >= 22.18.0 上无需 `npm install` 即可直接运行所有模式：

```bash
git clone https://github.com/wyx4661246/bench-studio.git
cd bench-studio

# 1. 无头 CI 验证任意本地仓库（输出 JSON 或可读摘要，违规自动非零退出）
node bin/bench-studio.mjs verify --cwd /path/to/your-repo --json

# 2. 零依赖 Stdio MCP 服务（接入 Claude Code / OpenCode / Cline / Cursor）
node bin/bench-studio.mjs mcp --cwd /path/to/your-repo

# 3. 中文免 Key 交互演示工作台（不传 --lang 默认自动/英文）
node bin/bench-studio.mjs --demo --lang zh

# 4. 直接挂接当前或指定本地仓库启动工作台
node bin/bench-studio.mjs --cwd /path/to/your-repo --lang zh
```

也可以通过 `npm link` 全局注册 `bench-studio` 命令：

```bash
bench-studio verify --cwd . --json
bench-studio mcp --cwd .
bench-studio --cwd . --no-open
```

### CLI 命令与参数速查

| 子命令 / 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `bench-studio verify` | `process.cwd()` | 执行 Anti-Stub、Mock 账本、改后编译诊断、基础设施契约、QA SHA-256 锁与可选 Chrome CDP 门禁 |
| `bench-studio mcp` | `process.cwd()` | 启动标准 JSON-RPC 2.0 Stdio MCP 服务（暴露 4 个护栏与图谱工具） |
| `--cwd <path>` | — | 指定目标仓库目录（`verify`、`mcp` 及 Studio 自动挂接工作区共用） |
| `--base <ref>` / `--head <ref>` | `HEAD~1` / `HEAD` | 指定 `verify` 的 Git 对比范围（单提交仓库自动回退至空树对比） |
| `--url <url>` / `--require-cdp` | — | 探测 `/api/health` Mock 账本与无头 Chrome CDP 运行态/视觉门禁（`--require-cdp` 缺少 Chrome 时直接失败） |
| `--env-keys <k1,k2>` | — | 逗号分隔的生产必填环境变量，触发 `runInfraContractGate` 契约与 Fail-Fast 检查 |
| `--qa-lock <file>` | `.bench/qa-lock.json` | 校验不可篡改的 SHA-256 测试锚点（`verifyDiff`） |
| `--json` / `--quiet` | `false` | 输出结构化 `bench.verify.v1` JSON 或仅返回退出码 |
| `--demo` | `false` | 预置 **Support Copilot (Demo)** 多提交演示工程（零 API Key 可交互体验） |
| `--lang <en\|zh>` | `auto` (`en`) | 初始界面与接口语言（自动识别 `Accept-Language`，默认英文；侧栏支持 EN / 中文 实时切换） |
| `--host <addr>` / `--port <n>` | `127.0.0.1` / `4190` | HTTP 服务绑定地址与端口（设 `0` 自动分配端口） |
| `--data-dir <path>` / `--no-open` | 系统应用数据目录 | 覆盖 SQLite 与 AES-256-GCM 密钥目录；禁止自动拉起浏览器 |

---

## 🛡️ 无头 CI 门禁与 GitHub Action

在 CI/PR 流水线中直接运行确定性工程门禁（无需启动桌面端或数据库）：

```bash
bench-studio verify \
  --cwd . \
  --env-keys DATABASE_URL,STRIPE_API_KEY \
  --url http://127.0.0.1:3000 \
  --require-cdp \
  --json
```

直接使用仓库内置复合 Action（`.github/actions/verify/action.yml`）：

```yaml
name: Agent Verification Gates
on: [pull_request]

jobs:
  bench-verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 2
      - uses: wyx4661246/bench-studio/.github/actions/verify@main
        with:
          working-directory: .
          env-keys: DATABASE_URL
```

该 Action 会执行 `bench-studio verify --json`，任一门禁不通过即中止流水线，并在 `$GITHUB_STEP_SUMMARY` 输出结构化门禁汇总表。

---

## 🔌 Stdio MCP 服务接入（Claude Code / OpenCode / Cline / Cursor）

在项目 `.mcp.json` 中挂载即可让现有编码 Agent 原生调用 Bench Studio 门禁与跨语言符号图谱（0 外部依赖、毫秒级启动）：

```json
{
  "mcpServers": {
    "bench-studio": {
      "command": "bench-studio",
      "args": ["mcp", "--cwd", "."]
    }
  }
}
```

暴露的 MCP 工具：
- **`verify_workspace`**：一键运行 Anti-Stub Diff 扫描、Mock 账本审计、改后编译诊断及可选基础设施/CDP 门禁。
- **`repo_map`**：生成跨语言（TS/JS、Python、Go、Rust、SQL、HTML）AST/符号与引用中心性图谱，支持 `focus` 关键词加权。
- **`anti_stub_check`**：扫描 Git Diff 中的 `TODO`/`FIXME`、未实现异常、`window.alert/confirm/prompt`、空事件处理与伪造静态凭据。
- **`mock_ledger_audit`**：审计 `/api/health` 依赖挂牌、逾期未转正的 `// TEMP_MOCK` 标记与未披露隐式伪调用。

---

## 📦 Node/TS 编程 SDK

`package.json` 已通过 `"exports"` 导出主入口及子路径（`bench-studio`、`bench-studio/gates`、`bench-studio/repo-map`、`bench-studio/loop`、`bench-studio/mcp-server`）：

```ts
import {
  verifyWorkspace,
  runAntiStubGate,
  probeTargetMockLedger,
  runInfraContractGate,
  buildRepoMap,
  detectProjectStack,
  runNativeAgentLoop,
  createBenchMcpServer,
} from 'bench-studio'

const report = await verifyWorkspace({
  cwd: process.cwd(),
  envKeys: ['DATABASE_URL'],
})

if (!report.ok) {
  console.error(report.antiStub.violations, report.mockLedger.expiredMocks)
  process.exit(1)
}
```

---

## ⚡ 可复现工程门禁评测

运行 `npm run eval`（[benchmarks/run-eval.mjs](benchmarks/run-eval.mjs)）可在离线、确定性环境下对比 **朴素单 Agent 循环（Naive Loop）** 与 **Bench Studio 确定性工程护栏（Harness）** 在 10 项工程门禁与内核能力评测上的表现（`E1`–`E5` + `B1`–`B5`，详见 [benchmarks/README.md](benchmarks/README.md)）：

| ID | 评测场景 | Naive Loop | Bench Harness | 验证模块 |
| :---: | :--- | :---: | :---: | :--- |
| `E1` | **反偷懒与占位拦截** | 漏放 | 拦截 ✓ | `runAntiStubGate` 捕获 `TODO` / `window.alert()` / 占位文本 |
| `E2` | **QA 契约防篡改（`M2` 锁）** | 漏放 | 拦截 ✓ | `verifyDiff` SHA-256 只读锚点拦截弱化测试 |
| `E3` | **静默 Mock 漂移与生产兜底** | 漏放 | 拦截 ✓ | `probeTargetMockLedger` + `runInfraContractGate` 拦截逾期桩与缺少 Fail-Fast |
| `E4` | **浏览器运行态与反 AI 味工艺门禁** | 漏放 | 拦截 ✓ | 无头 Chrome CDP 拦截控制台报错、未渲染 `**Markdown**`、低对比度与套娃卡片 |
| `E5` | **只读工具并发批处理** | 顺序慢 | 并发 ✓ | `executeToolCallsBatch` 并发执行只读工具并严格保留写屏障 |
| `B1` | **多语言存量识别与改后即时诊断** | 忽略 | 拦截 ✓ | `detectProjectStack` + `runPostEditDiagnostics` 即时捕获多语言语法错误 |
| `B2` | **Doom-Loop 熔断器** | 耗尽步数 | 熔断 ✓ | 连续重复调用 @3 介入纠偏、@4 自动熔断 |
| `B3` | **Ask 模式人机 Diff 审批** | 直接覆写 | 拦截 ✓ | 预览 Diff 并拦截受保护文件，`approved_session` 会话级放行 |
| `B4` | **`PreToolUse` 声明式策略 Hook** | 直接删库 | 拦截 ✓ | 工作区 `.bench/hooks.json`（`exit 2`）在落盘前阻止删除敏感文件 |
| `B5` | **跨语言 AST 与符号 Repo Map** | 漏检多语言 | 召回 ✓ | `buildRepoMap` 提取 TS/JS、Python、Go、Rust 与 SQL 符号及引用中心性 |

---

## 🖥 交互式工作台与 3D 协同办公室

不带 `verify` 或 `mcp` 子命令启动时，Bench Studio 会运行严格 CSP 的本地可视化工作台（也支持 `npm run desktop` 运行 Electron 桌面端），内置 **Judge / Player 权责隔离的拟人化专家团队**（`readonly` 产品/UX `Maya`/`Sora`、`scoped_write` Worktree 研发 `Ethan`/`Noah`、`qa_verify` 独立测试 `Claire`）：

- **端到端五步交付流水线**：`1 需求澄清` → `2 产品定盘（PRD · 流程图 · 可交互原型）` → `3 架构设计（选型拍板 · L1–L4 交互沙盘 · 四视图蓝图）` → `4 垂直故事切片开发与外环验收` → `5 项目文件、红绿 Git Diff 与交付`。
- **真实模型归因与防 Mock 账本**：浏览器内 AES-256-GCM 加密配置 DeepSeek / OpenAI 兼容网关 / Anthropic Claude / 本机 Ollama；支持多角色优先级任务池（`P0–P3`）、`mock_ledger` 沙箱挂牌与热绑定转真、非破坏性单切片 `git revert` 以及可选的 **2.5D 等轴测 3D 实时协同办公室**。

![Bench Studio 首启引导](docs/assets/01-onboarding.png)
![交互式架构沙盘](docs/assets/02-architecture-sandbox.png)
![长程开发与垂直切片](docs/assets/03-long-horizon-build.png)
![项目文件工作台](docs/assets/04-files-explorer.png)

---

## 🏗 系统架构

```mermaid
flowchart TB
    subgraph Entry["无头与可视化多入口"]
        CLI["无头 CLI (verify / mcp / studio)<br/>bin/bench-studio.mjs · src/cli.ts"]
        MCP["Stdio JSON-RPC 2.0 MCP 服务<br/>src/mcp-server.ts"]
        SDK["Node/TS 编程 SDK<br/>src/index.ts · package.json exports"]
        UI["严格 CSP 浏览器工作台与 3D 办公室<br/>src/ui/* · desktop/main.mjs"]
    end

    subgraph Server["本地控制面（Node 22 · 零运行时依赖）"]
        HTTP["HTTP JSON + 实时 SSE (/api/events)<br/>server.ts · demo-seed.ts"]
        FS["围栏文件浏览器与本机打开<br/>workspace-files.ts · repo-instructions.ts"]
        Store["SQLite WAL 状态与幂等账本<br/>project-store.ts · company-store.ts · team-store.ts"]
        Vault["AES-256-GCM 本机密钥库<br/>infra-contract.ts"]
    end

    subgraph Runtime["Supervisor 与多智能体执行内核"]
        Sup["Supervisor 与角色任务池<br/>runtime.ts · runtime-helpers.ts"]
        Plan["垂直故事与多波次规划<br/>wave-planner.ts · specialists.ts"]
        Loop["原生 Agent Loop + HITL + Doom-Loop<br/>agent-loop.ts · model-tiers.ts · repo-map.ts"]
        Tools["21 项 OS 工具 · Stdio/HTTP MCP · Hooks · SKILL.md<br/>os-tools.ts · mcp-client.ts · hooks.ts · brownfield.ts"]
    end

    subgraph Gates["确定性验证门禁"]
        G1["Anti-Stub 与防 Mock 账本<br/>quality-gates.ts · infra-contract.ts"]
        G2["无头 Chrome CDP 与视觉工艺门禁<br/>quality-gates.ts · ui-kit.ts"]
        G3["标杆拆解与基准评测<br/>repo-teardown.ts · benchmarks/run-eval.mjs"]
    end

    CLI --> Gates
    CLI --> MCP
    CLI --> HTTP
    SDK --> Gates
    SDK --> Loop
    MCP --> Gates
    UI <-->|"HTTP JSON + SSE"| HTTP
    HTTP --> FS
    HTTP --> Store
    Store <--> Vault
    Store <--> Sup
    Sup --> Plan
    Sup --> Loop
    Loop --> Tools
    Loop --> Gates
    Gates -->|"通过 / 自动修复反馈"| Sup
```

---

## 📂 目录结构

```text
bench-studio/
├── bin/
│   └── bench-studio.mjs        # 快速 CLI 入口（verify、mcp、--cwd、--demo、--lang、--host）
├── benchmarks/                 # 离线可复现工程门禁对比基准套件（E1–E5 + B1–B5，npm run eval）
├── src/
│   ├── index.ts                # 对外编程 SDK 统一导出入口
│   ├── cli.ts                  # 无头 verify 执行器与按需懒加载工作台启动器
│   ├── mcp-server.ts           # 零依赖 Stdio JSON-RPC 2.0 MCP 服务端
│   ├── server.ts               # 本地 HTTP 服务、SSE 事件总线、动态 UI 资源校验与鉴权
│   ├── agent-loop.ts           # 原生 Agent Loop、Plan/Ask/Auto 审批、Anthropic 流式缓存与 Doom-Loop
│   ├── brownfield.ts           # 多语言存量仓库识别（TS/Py/Go/Rust）、改后即时诊断与 worktree 清理
│   ├── repo-map.ts             # 跨语言 AST / 符号索引图谱生成器（TS/JS/Py/Go/Rust/SQL/HTML）
│   ├── hooks.ts                # PreToolUse / PostToolUse / Stop 声明式工作区生命周期 Hooks
│   ├── runtime.ts              # Supervisor 运行时、任务池调度、步骤 Git 检查点与异常恢复
│   ├── runtime-helpers.ts      # 交付门禁判定、Repo Map 摘要与 SHA-256 契约核验
│   ├── team-store.ts           # 项目状态机、3-Way Merge syncRelease、审批流与切片账本
│   ├── company-store.ts        # 工作室、专家岗位、模型连接（含加密凭据）与路由记忆
│   ├── project-store.ts        # SQLite WAL 底座、33 个版本化 SQL 迁移与事件幂等账本
│   ├── wave-planner.ts         # 垂直故事拆单、架构覆盖率/Diff 与多波次路线图规划
│   ├── quality-gates.ts        # Anti-Stub、防 Mock 漂移、Chrome CDP 真浏览器与视觉门禁
│   ├── infra-contract.ts       # AES-256-GCM 本地密钥库、环境热绑定与生产 Fail-Fast 检查
│   ├── repo-instructions.ts    # 递归继承仓库 AGENTS.md / CLAUDE.md / .claude/rules/*.md
│   ├── workspace-files.ts      # 目录边界隔离的文件/Diff/候选 Worktree 浏览器与本机联动
│   ├── os-tools.ts             # 21 项受控 OS 工具、Shell 加固与 macOS sandbox-exec 隔离
│   ├── mcp-client.ts           # .mcp.json 自动发现、Stdio 与 Streamable HTTP/SSE MCP 客户端
│   ├── skills-loader.ts        # 渐进式 SKILL.md 技能发现与 /skill:<name> 显式展开
│   ├── migrations/             # 002..034（共 33 个）增量式 SQLite schema 迁移脚本
│   └── ui/                     # 零框架、严格 CSP（0 内联 style）、EN/中文实时切换前端工作台
├── test/                       # 57 个测试文件（单元、HTTP E2E、CLI/MCP/SDK、安全围栏与 Chrome CDP 用例）
├── desktop/                    # Electron 桌面壳包装入口
├── docs/assets/                # 实机中英文界面预览截图
├── .github/
│   ├── actions/verify/         # PR / CI 复合 GitHub Action
│   └── workflows/ci.yml        # GitHub Actions CI（严格 tsc + 全量测试 + CLI verify + eval）
├── CONTRIBUTING.md             # 贡献指南与开发校验规范
└── .env.example                # 可选环境变量示例（零明文密钥）
```

---

## 🛠 开发与验证

```bash
# 仅需安装 devDependencies（CI 或纯 Web/CLI 模式可跳过 Electron 二进制下载）
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install

# 严格 TypeScript 类型检查（0 errors）
npm run typecheck

# 全量回归测试（macOS / Linux CI 均已验证）
npm test

# 无头 CLI 自检
node bin/bench-studio.mjs verify --cwd . --json

# 运行离线可复现工程门禁对比评测
npm run eval

# 一键完整验证（typecheck + test + eval）
npm run verify
```

可选环境变量（详见 [`.env.example`](.env.example)）：`HARNESS_PORT`（默认 `4190`）、`HARNESS_DATA_DIR`、`BENCH_LANG`（默认 `auto`/`en`）、`DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`、`CHROME_PATH`。

---

## 🔒 安全设计边界

- **本地绑定与会话防 CSRF**：HTTP 服务默认仅监听 `127.0.0.1`（支持 `--host` 显式覆盖），校验 `Host`、`Origin` 与随机 `x-harness-session` 会话令牌，严格开启 `Content-Security-Policy`（`default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`）。
- **零明文密钥落仓**：模型连接与项目环境密钥均使用本机应用目录下的 `0o600` 密钥通过 **AES-256-GCM** 加密保存；事件审计表自动脱敏，HTTP 接口永不返回明文或密文。
- **严格工作区围栏**：所有文件读取、目录索引、静态 UI 资源加载与本机打开动作均经过 `realpathSync` 边界校验，拒绝符号链接越界，并屏蔽 `.git`、`node_modules`、`.env*`、`*.sqlite*` 与私钥文件。

---

## 📄 开源协议

基于 [MIT License](LICENSE) 开源。
