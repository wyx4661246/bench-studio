<div align="center">

# Bench Studio

**零外部运行时依赖的本地多 Agent 端到端软件交付工作台与长程工程护栏（Agent Harness）**

*Zero-runtime-dependency local multi-agent engineering workbench: structured PRD clarification, interactive 4-view architecture sandbox, vertical story slicing, anti-mock drift ledger, and real browser quality gates.*

[![CI](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/wyx4661246/bench-studio/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%200%20errors-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Runtime Deps](https://img.shields.io/badge/runtime%20dependencies-0-0F766E)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-1D4ED8)](LICENSE)

[English](README.md) · **简体中文** · [快速开始](#-30-秒快速开始) · [多智能体体系](#-多智能体协同与角色拟人化体系) · [基准评测](#-可复现工程门禁评测) · [界面预览](#-实机界面预览) · [核心能力](#-核心工程能力) · [系统架构](#-系统架构) · [开发与验证](#-开发与验证)

</div>

---

## 为什么做 Bench Studio？

长程 AI 编码 Agent 在真实工程项目中最常见的四类翻车：**需求假设偏离、架构悬空不可落地、上下文膨胀导致后半段失控、以及「看似全绿实则 Mock 糊弄」的假象交付**。

**Bench Studio** 直接基于原生 **Node.js 22**（`node:sqlite` WAL + `node:http` SSE + 原生 `WebSocket` Chrome CDP + 原生 TypeScript 运行，**0 第三方运行时依赖**）构建了一套完整的工程 Harness：

1. **端到端五步交付流水线**：`1 需求澄清` → `2 产品定盘（PRD · 流程图 · 可交互原型）` → `3 架构设计（选型拍板 · L1–L4 交互沙盘 · 四视图蓝图）` → `4 长程切片开发与外环验收` → `5 项目文件与交付`。
2. **垂直故事切片 + 契约锁卷（Judge / Player 分离）**：将中大型项目拆解为 `M1 架构契约冻结` → `M2 独立 QA 双轨测试卷（后续锁定 SHA-256 只读锚点）` → `US1..USN 垂直全栈编码切片`，支持多波次演进（Wave 1 / 2 / 3）与断点续跑。
3. **反偷懒 & 防 Mock 漂移审计**：明确区分 `passing`（真链路通过）、`mocked_pass`（显式挂牌外部沙箱）与 `failing`，拦截静默 Mock 假绿、占位文案与注释空壳；支持热绑定数据库/密钥后一键复测转真。
4. **真浏览器运行态与视觉工艺门禁**：零依赖直连无头 Chrome CDP 实测点击切换、零 JS 异常、零 `console.error`、零 4xx/5xx、严格 CSP（零内联 `style`）与对比度检查。

---

## 📸 实机界面预览

### 1. 零配置首启引导（30 秒激活）
打开浏览器即可选择 DeepSeek / OpenAI 兼容网关 / Anthropic Claude / 本机 Ollama，支持浏览器内直接填写 API Key（**本地 AES-256-GCM 加密**保存于应用数据目录，永不写入代码仓库）。

![Bench Studio 首启引导](docs/assets/01-onboarding.png)

### 2. 交互式架构沙盘与选型拍板
支持架构选型澄清（规模、技术栈、部署、存储）、L1–L4 动态拓扑沙盘（调用拓扑 / 进程边界 / 信任边界 / 延迟预算与 SLA 检查 / 演进 Diff），一键导出 **SVG / Mermaid / JSON 架构契约**。

![交互式架构沙盘](docs/assets/02-architecture-sandbox.png)

### 3. 长程切片开发、多波次演进与外环验收
支持垂直故事 / 架构拓扑 / 紧凑三种拆单模式、逐阶段停点策略、标杆仓复杂度定标（Repo-to-Vault Teardown）、Wave 1/2/3 演进与角色优先级任务池。

![长程开发与垂直切片](docs/assets/03-long-horizon-build.png)

### 4. 工作区「文件」浏览器与本机联动
内置目录边界防越界校验的项目文件工作台：左侧真实目录树 + 阶段交付物检索，右侧带行号源码阅读器 / Markdown 渲染切换，支持一键 **复制路径 / Finder 定位 / 编辑器打开 / 本机打开** 与本地文档上传入库。

![项目文件工作台](docs/assets/04-files-explorer.png)

---

## 🤖 多智能体协同与角色拟人化体系

不同于单一对话循环，Bench Studio 将团队成员建模为可持久化成长的 **拟人化专家智能体（Person-Agent）**，具备权责隔离、个人私有知识库与透明路由追踪：

- **Judge / Player 权责隔离拓扑**：
  - **规划与交互原型组（`readonly`）**：`Maya`（产品经理 · Gate 0 澄清与 PRD 结构化）、`Sora`（UI/UX 设计师 · 交互原型与 L1–L4 架构沙盘）仅只读检索工程与竞品，严格禁止直接篡改业务源码。
  - **受控工程实施组（`scoped_write`）**：`Ethan`（系统架构与研发）、`Noah`（项目经理）在独立 Git Worktree 内执行垂直切片交付，受 `Plan / Ask / Auto` 权限审批与 Step Git 检查点制约。
  - **独立评测与红队组（`qa_verify`）**：`Claire`（独立 QA 测试）负责冻结 M1 契约、`M2` 锁定只读 SHA-256 测试锚点、审计反偷懒 / `mock_ledger` 沙箱账本与真 Chrome CDP 验收，杜绝研发自写自测放行。
- **能力矩阵、私有 SOP 与跨项目成长履历**：总台 Hero 名片与项目「团队」命令中心统一呈现每位成员的模型梯队（`L1/L2/L3`）、自主等级（`L1 实习生` / `L2 正式搭档` / `L3 核心骨干`）、联网/MCP 授权范围、跨项目记忆数、岗位私有 SOP 数量、历史评审与高危拦截战绩。
- **实时多角色接力条与消息来源徽章**：设计工作台、长程开发与协作对话顶部实时联动展示多智能体接力状态条、P0–P3 优先级任务池负载，以及每条专家回复上的 `reply_meta` 权限/记忆/路由依据胶囊。

---

## ⚡ 可复现工程门禁评测

运行 `npm run eval`（[benchmarks/run-eval.mjs](benchmarks/run-eval.mjs)）可在完全离线、确定性的环境下横向对比 **朴素单 Agent 循环（Naive Loop）** 与 **Bench Studio 确定性工程护栏（Harness）** 在真实源码模块上的 10 项工程门禁与内核能力评测（`E1`–`E5` + `B1`–`B5`，详见 [benchmarks/README.md](benchmarks/README.md) 与 [`benchmarks/latest-results.json`](benchmarks/latest-results.json)）：

> 本地实测（Node v22.22.2 · `darwin/arm64`）：全部 **Bench Harness `10/10 (100%)`** vs. **Naive Loop `0/10 (0%)`**（含 Brownfield 多语言诊断、Doom-Loop 熔断、Ask 人机审批、PreToolUse Hook 拦截、跨语言 AST Repo Map 召回）；并发只读工具批处理加速 **`3.19x`**（`204ms → 64ms`）。

---

## ⚡ 30 秒快速开始

### 环境要求
- **Node.js `22.18+`**（推荐 `22.22.2`，见 [`.nvmrc`](.nvmrc)；内置 `node:sqlite` 与原生 TypeScript strip-types）
- **Git**（用于隔离 worktree 与交付同步）
- *可选*：本机已安装 Chrome / Chromium（启用无头 Chrome CDP 真浏览器冒烟与视觉工艺门禁）

### 免 API Key 一键交互演示（无需 `npm install`）

Bench Studio 基于 **0 第三方运行时依赖**构建，克隆源码后可直接启动内置真实 Git 提交、L1–L4 架构沙盘、切片执行与 Cost/Cache/Diff 的演示项目：

```bash
git clone https://github.com/wyx4661246/bench-studio.git
cd bench-studio

# 中文免 Key 交互演示（默认自动打开浏览器；加 --lang en 可切英文工作台）
node bin/bench-studio.mjs --demo --lang zh

# 常规空白工作台启动（支持 CLI 参数 --port / --data-dir / --no-open）
npm start
```

> 默认监听 **`http://127.0.0.1:4190`**（若端口被占用自动回退到可用端口），打开终端输出的 URL 即可在浏览器中完成模型网关配置，无需重启服务。

### 可选环境变量（见 [`.env.example`](.env.example)）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HARNESS_PORT` | `4190` | 本地工作台 HTTP 监听端口（设为 `0` 随机分配） |
| `HARNESS_DATA_DIR` | 按系统自动选择 | SQLite 与本地加密密钥存储目录（macOS / Linux XDG / Windows AppData） |
| `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | 可留空 | 模型厂商密钥（**也可直接在浏览器 UI 加密填写**；若同时设置，环境变量优先） |
| `BENCH_VAULT_URL` | `http://127.0.0.1:50210` | 可选的跨项目知识库服务地址 |
| `CHROME_PATH` | 自动探测 | 自定义无头 Chrome / Chromium 路径 |

### 桌面端运行（可选）

```bash
npm install
npm run desktop
```

---

## 🧩 核心工程能力

| 模块 | 能力要点 |
| --- | --- |
| **原生多步 Agent Loop** | 0 外部 CLI 依赖，完整支持 OpenAI 兼容网关、**Anthropic SSE 流式 / Extended Thinking / Prompt Caching** 与本机 Ollama；**`Plan / Ask / Auto` 权限审批与工作区 Hooks（`PreToolUse`/`PostToolUse`/`Stop`）**、步骤级 Git 检查点与 1 键时光回溯、**只读工具并发批处理（`Promise.all`）**、**Doom-Loop 熔断** 与语义上下文压缩 |
| **多语言 Brownfield & AST Repo Map** | 自动探测 TS/Node/Python/Go/Rust 多语言技术栈并生成安全验证命令；支持缩进模糊匹配 `edit_file` + 原子多 hunk `apply_patch` + **改后即时编译诊断**；内置零外部依赖 **跨语言 AST/符号 Repo Map (`repo_map`)** 按引用中心性与关键词加权引导定位 |
| **结构化需求与设计工作台** | Gate 0 需求澄清 → 竞品拆解与 AI 联网调研 → 结构化 PRD（业务上下文 + EARS 条款 + 追溯矩阵 + 可交互原型）→ 架构选型澄清与 L1–L4 交互沙盘 |
| **长程切片、3-Way 合并与任务池** | 垂直用户故事切片（`docs/03-tasks.md`）、`M1 契约冻结 → M2 QA 锁卷 → US 切片编码`、角色个人优先级任务池（支持 P0 插队、群聊插话抢占、断点检查点恢复），交付支持 **Git 3-Way Merge `syncRelease`** 与冲突自动安全中止 |
| **防 Mock 漂移与热绑定** | `mock_ledger` 显式区分 `real` / `external_sandbox` / `internal_temp`，严禁将临时桩伪装为全真验收；支持 `.env` / 数据库密钥本地 AES-256-GCM 加密热绑定并自动重测转真 |
| **开放生态标准与工作台** | 严格 `realpathSync` 边界（屏蔽 `.git` / `node_modules` / `.env*` / `*.sqlite*` / 私钥），内置**红绿行级 Git Diff + 非破坏性单切片 `git revert`**、候选 Worktree 查看器、`Cmd+K / Cmd+P` 快搜、实时 SSE Shell 流；原生支持 **`.mcp.json` / `.cursor/mcp.json` 自动发现**、**Streamable HTTP/SSE MCP（含 `resources` / `prompts`）**、递归 **`AGENTS.md` / `CLAUDE.md` / `.claude/rules/*.md`**、**21 项 OS 工具** 与 **`/skill:<name>`** 显式展开 |

---

## 🏗 系统架构

```mermaid
flowchart TB
    subgraph UI["Browser Studio UI (Zero Framework · Strict CSP)"]
        Lobby["总台与专家名片矩阵<br/>app.js · company.js · messenger.js"]
        Team["多智能体拓扑与能力矩阵<br/>team-view.js · ui-kit.js"]
        Design["设计工作台与架构沙盘<br/>diagrams.js · markdown.js"]
        Build["长程开发与切片看板<br/>build-view.js"]
        Files["项目文件工作台<br/>files-view.js"]
    end

    subgraph Server["Local Control Plane (Node 22 · Zero Runtime Deps)"]
        HTTP["HTTP JSON + Live SSE (/api/events)<br/>server.ts"]
        FS["Safe Workspace File Indexer & Host Open<br/>workspace-files.ts"]
        Store["SQLite WAL State & Event Ledger<br/>project-store.ts · company-store.ts · team-store.ts"]
        Vault["AES-256-GCM Local Secret Vault<br/>infra-contract.ts"]
    end

    subgraph Runtime["Supervisor & Multi-Agent Execution Engine"]
        Sup["Supervisor & Role Task Pool<br/>runtime.ts · runtime-helpers.ts"]
        Plan["Vertical Story & Multi-Wave Planner<br/>wave-planner.ts · specialists.ts"]
        Loop["Native Multi-Step Agent Loop + HITL + Doom-Loop<br/>agent-loop.ts · model-tiers.ts · repo-map.ts"]
        Tools["21 OS Tools · Stdio/HTTP MCP · Hooks · SKILL.md<br/>os-tools.ts · mcp-client.ts · hooks.ts · brownfield.ts"]
    end

    subgraph Gates["Deterministic Verification Gates"]
        G1["Anti-Stub & Anti-Mock Ledger<br/>quality-gates.ts"]
        G2["Headless Chrome CDP Smoke & Craft Gate<br/>quality-gates.ts · ui-kit-template.ts"]
        G3["Repo Teardown & Benchmark Calibration<br/>repo-teardown.ts"]
    end

    UI <-->|"HTTP JSON + SSE"| HTTP
    HTTP --> FS
    HTTP --> Store
    Store <--> Vault
    Store <--> Sup
    Sup --> Plan
    Sup --> Loop
    Loop --> Tools
    Loop --> Gates
    Gates -->|"Pass / Auto-Repair Feedback"| Sup
```

---

## 📂 目录结构

```text
bench-studio/
├── src/
│   ├── server.ts               # 本地 HTTP 服务、SSE 事件总线、鉴权与跨平台 CLI 入口
│   ├── agent-loop.ts           # 原生 Agent Loop、Plan/Ask/Auto 审批、Anthropic 流式缓存与 Doom-Loop 熔断
│   ├── brownfield.ts           # 多语言存量仓库识别（TS/Py/Go/Rust）、改后即时编译诊断与 worktree 清理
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
│   ├── repo-teardown.ts        # 标杆代码仓静态拆解与 Bench Vault 模式沉淀
│   ├── os-tools.ts             # 21 项受控 OS 工具、Shell 加固与 macOS sandbox-exec 隔离
│   ├── mcp-client.ts           # .mcp.json 自动发现、Stdio 与 Streamable HTTP/SSE MCP (resources/prompts)
│   ├── skills-loader.ts        # 渐进式 SKILL.md 技能发现与 /skill:<name> 显式展开
│   ├── migrations/             # 002..034（共 33 个）增量式 SQLite schema 迁移脚本
│   └── ui/                     # 零框架、严格 CSP（0 内联 style）、EN/中文实时切换前端工作台
├── bin/
│   └── bench-studio.mjs        # 跨平台 CLI 入口（--demo / --lang / --port / --data-dir / --no-open）
├── benchmarks/                 # 离线可复现工程门禁对比基准套件（E1–E5 + B1–B5，npm run eval）
├── test/                       # 55 个测试文件（113 项单元、HTTP E2E 与无头 Chrome CDP 用例）
├── desktop/                    # Electron 桌面壳包装入口
├── docs/assets/                # 实机中英文界面预览截图
├── .github/workflows/ci.yml    # GitHub Actions CI（严格 tsc + 全量测试 + benchmarks 校验）
├── CONTRIBUTING.md             # 贡献指南与开发校验规范
└── .env.example                # 可选环境变量示例（零明文密钥）
```

---

## 🛠 开发与验证

运行全部静态类型检查、自动化测试套件与可复现门禁评测（包含 `tsc --noEmit` 严格模式 + 113 项单元/HTTP E2E/Chrome CDP 用例 + 10 项 Harness 基准评测）：

```bash
# 仅需安装 devDependencies（CI 或纯 Web 模式可跳过 Electron 二进制下载）
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install

# 严格 TypeScript 类型检查（0 errors）
npm run typecheck

# 全量回归测试（macOS / Linux CI 均已验证）
npm test

# 运行离线可复现工程门禁对比评测
npm run eval

# 一键完整验证（typecheck + test + eval）
npm run verify
```

---

## 🔒 安全设计边界

- **本地绑定与会话防 CSRF**：HTTP 服务默认仅监听 `127.0.0.1`，校验 `Host`、`Origin` 与随机 `x-harness-session` 会话令牌，严格开启 `Content-Security-Policy`（零内联脚本/样式）。
- **零明文密钥落仓**：模型连接与项目环境密钥均使用本机应用目录下的 `0o600` 密钥通过 **AES-256-GCM** 加密保存；事件审计表自动脱敏，HTTP 接口永不返回明文或密文。
- **严格工作区围栏**：所有文件读取、目录索引与本机打开动作均经过 `realpathSync` 边界校验，拒绝符号链接越界，并屏蔽 `.git`、`node_modules`、`.env*`、`*.sqlite*` 与私钥文件。

---

## 📄 开源协议

基于 [MIT License](LICENSE) 开源。
