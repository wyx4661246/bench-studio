import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DesignPreset } from './design-presets.ts'

const UI_KIT_CSS_URL = new URL('./ui/ui-kit.css', import.meta.url)
const UI_KIT_JS_URL = new URL('./ui/ui-kit.js', import.meta.url)

export type UiPrimitiveRecipe = {
  id: string
  title: string
  classes: string[]
  htmlSnippet: string
  rules: string[]
}

export const UI_PRIMITIVE_CATALOG: UiPrimitiveRecipe[] = [
  {
    id: 'button',
    title: '五级语义按钮 (.ds-btn · Geist/Linear 微高光与微阴影边)',
    classes: ['.ds-btn', '.ds-btn-primary', '.ds-btn-brand', '.ds-btn-secondary', '.ds-btn-ghost', '.ds-btn-danger', '.ds-btn-danger-solid', '.ds-btn-sm', '.ds-btn-lg', '.ds-btn-icon'],
    htmlSnippet: `<button type="button" class="ds-btn ds-btn-secondary">测试连通性</button>
<button type="submit" class="ds-btn ds-btn-primary">保存并生效</button>`,
    rules: [
      '一屏一主：同一工具条、表单底部或弹窗页脚最多只能有 1 个 .ds-btn-primary / .ds-btn-brand 实心主按钮，其余必须降级为 .ds-btn-secondary 或 .ds-btn-ghost。',
      '单行禁折行：按钮文案使用 2~6 字明确动宾短语，桌面端严禁折成两行或横向溢出；前置图标统一调用 dsIcon(name, 15)，严禁塞裸 Emoji。',
      '异步防连点：发起网络请求时调用 setButtonLoading(btn, true) 自动锁定并展示内联旋转环。',
    ],
  },
  {
    id: 'navigation-shell',
    title: '统一导航骨架 (.ds-topbar / .ds-seg / .ds-shell-sidebar)',
    classes: ['.ds-topbar', '.ds-seg', '.ds-seg-btn', '.ds-shell-sidebar', '.ds-sidebar-rail'],
    htmlSnippet: `<header class="ds-topbar">
  <div class="brand">...</div>
  <nav class="ds-seg" role="tablist">
    <button class="ds-seg-btn is-active" role="tab" aria-selected="true">主工作台</button>
    <button class="ds-seg-btn" role="tab" aria-selected="false">策略中心</button>
  </nav>
</header>`,
    rules: [
      '全站导航范式唯一：顶栏分段切换（Mode B）或贴边通高侧栏（Mode A .ds-shell-sidebar）二选一；若多端预览顶栏下含管理子模块，侧栏必须贴边通高，严禁做成四周悬空的圆角黑岛。',
    ],
  },
  {
    id: 'form-controls',
    title: '标准表单与开关 (.ds-field / .ds-label / .ds-input / .ds-select / .ds-switch)',
    classes: ['.ds-field', '.ds-label', '.ds-input', '.ds-select', '.ds-textarea', '.ds-switch', '.ds-help', '.ds-error'],
    htmlSnippet: `<label class="ds-field">
  <span class="ds-label">拒答置信度阈值</span>
  <input class="ds-input ds-num" type="number" step="0.05" value="0.60" placeholder="0.50 ~ 0.90">
  <span class="ds-help">低于该分值自动触发诚实拒答并引导转人工</span>
</label>`,
    rules: [
      '严禁用 placeholder 冒充字段标签；Label 必须在输入框上方（.ds-label），占位符对比度 >= 4.5:1。',
    ],
  },
  {
    id: 'data-display',
    title: '无框分割指标带、语义徽章与高密度数据表 (.ds-kpi-strip / .ds-badge / .ds-table)',
    classes: ['.ds-kpi-strip', '.ds-kpi-cell', '.ds-kpi-label', '.ds-kpi-value', '.ds-badge', '.ds-badge-dot', '.ds-badge-success', '.ds-badge-warn', '.ds-badge-danger', '.ds-table-wrap', '.ds-table'],
    htmlSnippet: `<section class="ds-kpi-strip">
  <div class="ds-kpi-cell"><span class="ds-kpi-label">首字延迟 P95</span><strong class="ds-kpi-value">412 ms</strong></div>
  <div class="ds-kpi-cell"><span class="ds-kpi-label">自动拦截率</span><strong class="ds-kpi-value">78.4%</strong></div>
</section>`,
    rules: [
      '去俄罗斯套娃：统计指标优先用 .ds-kpi-strip（单层容器 + 1px 竖向细分割线），列表优先用 .ds-list / .ds-table-wrap，严禁 >2 层卡片套卡片，严禁 border-left: 3px 彩条卡。',
      '所有金额、耗时、分数、版本号、日期列必须加 .ds-num / .is-num 启用 tabular-nums 等宽对齐。',
    ],
  },
  {
    id: 'overlay-prose-icons',
    title: '原生确认弹窗、空态骨架屏、富文本气泡与矢量图标 (dialog.ds-dialog / renderSafeMarkdown / dsIcon)',
    classes: ['dialog.ds-dialog', '.ds-dialog-head', '.ds-dialog-body', '.ds-dialog-foot', '.ds-empty', '.ds-skeleton', '.ds-prose', '.ds-toast'],
    htmlSnippet: `<dialog class="ds-dialog" id="confirmDialog">
  <div class="ds-dialog-head"><strong>确认上线知识版本</strong></div>
  <div class="ds-dialog-body">该操作将立即替换线上检索索引，是否继续？</div>
  <div class="ds-dialog-foot">
    <button type="button" class="ds-btn ds-btn-ghost" data-close>取消</button>
    <button type="button" class="ds-btn ds-btn-primary" data-confirm>确认发布</button>
  </div>
</dialog>`,
    rules: [
      'AI 回复气泡与说明长文必须通过 renderSafeMarkdown(text) 渲染为 .ds-prose，严禁向用户裸露未解析的 **加粗** 或 `代码` 星号符号！',
      '空状态必须使用 .ds-empty 提供原因说明与明确下一步 CTA 按钮；异步加载使用 .ds-skeleton 骨架条。',
    ],
  },
  {
    id: 'generative-rich-cards',
    title: '生成式富业务卡片与链路耗时条 (renderRichCard · 实体核验卡 / P13 幂等确认卡 / 步骤诊断卡 / Trace 条 / 内部便签)',
    classes: ['.ds-rich-card', '.ds-card-entity', '.ds-card-confirm', '.ds-card-steps', '.ds-trace-strip', '.ds-note-internal', '.ds-kv-grid'],
    htmlSnippet: `// 直接调用 ui-kit.js 预置的 renderRichCard(payload) 渲染结构化业务卡片：
container.insertAdjacentHTML('beforeend', renderRichCard({
  type: 'confirm', title: '确认执行退款冲正', status: '待二次确认', statusTone: 'warn',
  actionToken: 'act_9f82c1', impact: '将原路退回 ¥299.00 并释放关联权益库存',
  fields: [{ label: '关联单号', value: 'ORD-20260819', mono: true }, { label: '退款金额', value: '¥299.00', mono: true }],
}));`,
    rules: [
      '告别纯文字堆砌：凡涉及数据库已核验实体详情（订单/工单/资产）、高危写操作二次确认（带 actionToken 幂等锁）、多步排障/审批进度、内部协作耳语或推理耗时披露，优先由后端返回结构化 card 载荷并调用 renderRichCard(card) 渲染！',
      '统一采用 1px 均质边框与微明度分层，严禁使用 border-left: 3px 左彩条或超过 2 层卡片套卡片。',
    ],
  },
  {
    id: 'compact-iconrail-and-roles',
    title: '紧凑四栏工作台与多角色一键体验栏 (.ds-shell-iconrail / renderRoleSwitcher)',
    classes: ['.ds-shell-iconrail', '.ds-iconrail', '.ds-iconrail-btn', '.ds-list-pane', '.ds-stage-pane', '.ds-inspector-pane', '.ds-role-switcher', '.ds-role-pill'],
    htmlSnippet: `<div class="ds-shell-iconrail">
  <nav class="ds-iconrail">...</nav>
  <aside class="ds-list-pane">...</aside>
  <main class="ds-stage-pane">...</main>
  <aside class="ds-inspector-pane">...</aside>
</div>`,
    rules: [
      '高密度协同工作台（坐席台/工单台/审批台/风控台）推荐使用 56px 紧凑矢量图标侧轨 (.ds-shell-iconrail)，把最大水平空间留给主工作区与右侧上下文抽屉；多角色系统可在顶栏挂载 renderRoleSwitcher(roles, activeId) 支持免输密码一键切换沙箱体验角色。',
    ],
  },
]

export function readCanonicalUiKitCss(): string {
  return readFileSync(UI_KIT_CSS_URL, 'utf8')
}

export function readCanonicalUiKitJs(): string {
  return readFileSync(UI_KIT_JS_URL, 'utf8')
}

export function buildStitchDesignMarkdown(preset: DesignPreset, projectName: string): string {
  const primary = preset.tokens['--brand-primary'] ?? '#1D4ED8'
  const bgCanvas = preset.tokens['--bg-canvas'] ?? '#F6F8FA'
  const bgSurface = preset.tokens['--bg-surface'] ?? '#FFFFFF'
  const borderSubtle = preset.tokens['--border-subtle'] ?? '#DCE2EC'
  const inkPrimary = preset.tokens['--text-primary'] ?? '#111827'
  const inkSecondary = preset.tokens['--text-secondary'] ?? '#3F4B5E'

  return `---
name: "${projectName.replace(/"/g, '')}"
description: "${preset.name} (${preset.id}) · Geist / Linear Precision UI System"
colors:
  primary: "${primary}"
  canvas-bg: "${bgCanvas}"
  surface-bg: "${bgSurface}"
  border-subtle: "${borderSubtle}"
  ink-primary: "${inkPrimary}"
  ink-secondary: "${inkSecondary}"
typography:
  body:
    fontFamily: "Inter, -apple-system, PingFang SC, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.55
  title:
    fontFamily: "Inter, -apple-system, PingFang SC, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.35
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.md}"
    height: "34px"
    padding: "0 13px"
  button-secondary:
    backgroundColor: "{colors.surface-bg}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.md}"
    height: "34px"
    padding: "0 13px"
---

# Design System: ${projectName}

## 1. Overview

**Creative North Star: "Earned Familiarity & Tonal Precision (${preset.name})"**

本工程采用 Bench Unified Design Kernel（\`${preset.id}\` 皮肤），对标 Linear、Vercel Geist 与 Stripe 的高信噪比产品工艺。界面完全退居任务之后，依靠克制的表面明度分层、\`1px\` 微阴影描边（Shadow-as-Border）与严整的 \`tabular-nums\` 数据对齐建立专业信任感。

## 2. Colors

${preset.summary}

### Primary
- **Brand Accent** (${primary}): 仅用于主行动按钮（\`.ds-btn-primary\` / \`.ds-btn-brand\`）、激活指示与焦点双环，单屏面积占比严格 <= 10%。

### Neutral
- **Canvas** (${bgCanvas}): 底层工作画布。
- **Surface** (${bgSurface}): 核心面板、表格与会话承载面。
- **Subtle Hairline** (${borderSubtle}): \`1px\` 结构分割线。
- **Primary Ink** (${inkPrimary}) & **Secondary Ink** (${inkSecondary}): 全正文与占位符严格满足 WCAG AA 对比度 >= 4.5:1。

**The One Primary CTA Rule.** 同一工具栏、卡片底部或弹窗页脚最多只允许出现 1 个实心主按钮。

## 3. Typography

**Body & UI Font:** Inter, -apple-system, PingFang SC, system-ui, sans-serif
**Mono Font:** JetBrains Mono, SF Mono, ui-monospace, monospace

### Hierarchy
- **Page Heading** (650, 20px, 1.3): 视图主标题。
- **Section Title** (600, 16px, 1.35): 模块或抽屉标题。
- **Body** (400, 14px, 1.55): 正文与会话消息（行宽上限 72ch）。
- **Dense Control & Table** (500, 13px, 1.4): 按钮、输入框与高密度数据表。
- **Caption & Badge** (550, 12px, 1.2): 辅助说明、表头与语义状态胶囊。

**The Tabular Data Rule.** 所有金额、延迟耗时、置信度、计数器与时间戳强制应用 \`font-variant-numeric: tabular-nums\`（\`.ds-num\`）。

## 4. Elevation

**The Flat-By-Default Rule.** 界面默认扁平，依靠 \`--ds-bg-canvas\` 与 \`--ds-bg-surface\` 的微明度差以及 \`0 0 0 1px var(--ds-border-subtle)\` 区分层级；仅原生 \`<dialog class="ds-dialog">\`、抽屉与 Toast 浮层使用扩散阴影。

## 5. Components

工程已在 \`public/ui-kit/ui-kit.css\` 与 \`public/ui-kit/ui-kit.js\` 预置零依赖标准原语，所有切片必须直接复用：
- **Buttons**: \`.ds-btn\` + \`.ds-btn-primary\` / \`.ds-btn-secondary\` / \`.ds-btn-ghost\` / \`.ds-btn-danger\`，内置顶部 \`1px\` 微高光、\`:active\` 微下压与 \`[data-loading="true"]\` 旋转锁。
- **Navigation**: \`.ds-topbar\` + \`.ds-seg\` 分段切换器，或贴边通高 \`.ds-shell-sidebar\`。
- **Forms**: \`.ds-field\` > \`.ds-label\` + \`.ds-input\` / \`.ds-select\` / \`.ds-textarea\` + \`.ds-help\`。
- **Data & Lists**: \`.ds-kpi-strip\` 无框分割指标带、\`.ds-table-wrap > .ds-table\`、\`.ds-list > .ds-list-row\`、\`.ds-badge\` 状态圆点胶囊。
- **Icons, Markdown & Rich Business Cards**: 使用 \`dsIcon(name, 15)\` 渲染统一 \`1.75px\` 线性矢量图标；使用 \`renderSafeMarkdown(text)\` 渲染 AI 回复与富文本（消灭裸露 \`**\` 星号）；使用 \`renderRichCard(card)\` 渲染数据库核验实体卡（\`entity\`）、带 \`actionToken\` 幂等锁的高危确认卡（\`confirm\`）、步骤诊断卡（\`steps\`）、链路耗时瀑布条（\`trace\`）与内部协作便签（\`internal_note\`）；高密度协同台可使用 \`.ds-shell-iconrail\`（56px 图标轨四栏壳层）与 \`renderRoleSwitcher()\` 多角色沙箱切换栏。

## 6. Do's and Don'ts

### Do:
- **Do** 在 \`index.html\` 顶层 \`<html data-ds-skin="${preset.id}">\` 激活本工程皮肤并引入 \`/ui-kit/ui-kit.css\` 与 \`/ui-kit/ui-kit.js\`。
- **Do** 为所有异步视图实现完整的 5 态（\`.ds-skeleton\` 加载态、\`.ds-empty\` 空态引导、错误重试、成功反馈、禁用防连点）。

### Don't:
- **Don't** 新建 \`_append.css\` 等散装补丁样式表重造按钮、输入框或表格，保持跨切片单一视觉事实源。
- **Don't** 嵌套超过 2 层带边框卡片（Russian-doll nested cards），也禁止使用 \`border-left: 3px+\` 左彩条装饰卡片。
- **Don't** 使用紫粉霓虹渐变（\`#7C3AED -> #EC4899\`）、\`border-radius >= 24px\` 过度圆角卡片、\`window.alert/confirm\`，或用杂乱 Emoji 冒充功能图标。
- **Don't** 在聊天气泡或说明区域直接输出未解析的 \`**Markdown**\` 原始标记。
`
}

export type DomainUiArchetype = {
  id: 'multi-portal-workspace' | 'ops-console-sidebar' | 'commerce-transaction' | 'immersive-stage' | 'editorial-knowledge'
  label: string
  navPattern: string
  blueprintSummary: string
}

export function inferDomainNavigationArchetype(hintText: string, presetId?: DesignPreset['id']): DomainUiArchetype {
  const lower = hintText.toLowerCase()
  if (presetId === 'dark-stage' || /选座|票务|演出|舞台|赛事|影院/.test(lower)) {
    return {
      id: 'immersive-stage',
      label: '沉浸主画布 + 右侧固定交易抽屉',
      navPattern: '顶部精简 54px 状态栏 + 桌面左主画布 / 右 350px 锁定结算栏（720px 下折为底部两行结算条）',
      blueprintSummary: '突出核心视觉交互画布（座位三态/实时倒计时锁单/P13 二次确认弹窗），严禁冗余侧边栏遮挡主舞台。',
    }
  }
  if (presetId === 'commerce-grid' || /电商|商城|零售|购物车|点餐|预约/.test(lower)) {
    return {
      id: 'commerce-transaction',
      label: '顶栏检索分类 + 响应式商品网格 + 结算滑出抽屉',
      navPattern: '单一粘性顶栏（搜索 + 分类胶囊 + 购物车角标），桌面 3~4 列 / 窄屏 2 列卡片流 + 右侧结算抽屉',
      blueprintSummary: '高信任白底商品流、等宽醒目主价、零弹窗阻塞加购与库存幂等校验。',
    }
  }
  if (/多端|三端|坐席|客服|协同|双端|门户/.test(lower)) {
    return {
      id: 'multi-portal-workspace',
      label: '顶栏分段门户切换器 + 各端贴边工作区壳层',
      navPattern: '顶部 54px .ds-topbar 内嵌 .ds-seg 门户切换器；含子菜单的后台门户采用贴边通高 .ds-shell-sidebar（严禁悬浮圆角黑岛侧栏）',
      blueprintSummary: '会话端保持内部独立滚动与富文本溯源气泡；工作台三栏在 <=780px 自动优雅折叠；管理端采用无框 KPI 指标带 + 高密度数据表。',
    }
  }
  if (presetId === 'ops-console' || /erp|后台|管理|风控|审计|进销存|看板|监控|saas/.test(lower)) {
    return {
      id: 'ops-console-sidebar',
      label: '贴边左侧垂直导航 + 无框 KPI 带 + 高密度筛选数据表',
      navPattern: 'Product UI 模式 A：左侧 224px 通高导航栏（.ds-shell-sidebar）+ 右侧粘性工具头与主数据画布（全站统一单一导航，不叠加顶栏菜单）',
      blueprintSummary: '顶部 4 格 .ds-kpi-strip 分割线指标带 + 固定筛选条 + .ds-table 等宽对齐表格 + 右侧详情抽屉与 P13 确认弹窗。',
    }
  }
  return {
    id: 'editorial-knowledge',
    label: '克制顶栏 / 侧栏目录 + 专注内容工作区',
    navPattern: '单一清晰导航 + 居中高可读性主画布（正文 <=72ch）+ 轻盈行内工具条',
    blueprintSummary: '强化排版层级、留白节奏与即时状态反馈，杜绝重边框卡片堆砌。',
  }
}

export function formatUiKitPromptGuide(preset: DesignPreset, projectName = 'this project', kitMaterialized = false, lang: 'en' | 'zh' = 'en'): string {
  const arch = inferDomainNavigationArchetype(`${projectName} ${preset.category}`, preset.id)
  if (lang === 'zh') {
    const recipeLines = UI_PRIMITIVE_CATALOG.map(r =>
      `- **${r.title}**：核心类 \`${r.classes.slice(0, 6).join(' / ')}\` —— ${r.rules.join(' ')}`
    ).join('\n')
    return [
      `【Bench v0.42 统一精工 UI 组件原语契约 · ${preset.name} (data-ds-skin="${preset.id}")】`,
      `- 推荐信息架构骨架：**${arch.label}**（${arch.navPattern}；${arch.blueprintSummary}）`,
      kitMaterialized
        ? `- **已预置零依赖组件基座（必须直接复用，禁止重造轮子）**：工作区已自动生成 \`public/ui-kit/ui-kit.css\`、\`public/ui-kit/ui-kit.js\` 与 \`docs/DESIGN.md\`：\n  1) 在 \`public/index.html\` 的 \`<html lang="zh-CN" data-ds-skin="${preset.id}">\` 中引入 \`<link rel="stylesheet" href="/ui-kit/ui-kit.css">\`，并在前端脚本 \`import { dsIcon, renderSafeMarkdown, renderRichCard, renderRoleSwitcher, setButtonLoading, showDsToast } from '/ui-kit/ui-kit.js'\`（同时确保后端静态服务安全放行 \`/ui-kit/ui-kit.css\` 与 \`/ui-kit/ui-kit.js\`）；\n  2) 凡涉及订单/工单/资产核验、高危操作二次确认（actionToken）、多步排障/流程进度与链路耗时披露，优先调用 \`renderRichCard(card)\` 渲染生成式富业务卡片；业务自定义布局统一收敛在单一 \`public/style.css\` 中，**严禁每个切片各自新建 \`_append.css\` 散装补丁文件**！`
        : `- **原语与样式纪律**：严格使用 \`:root\` 三层语义变量与 \`.ds-*\` 语义组件类（按钮 \`.ds-btn-primary/.ds-btn-secondary/.ds-btn-ghost\`、分段器 \`.ds-seg\`、表单 \`.ds-field/.ds-input\`、指标带 \`.ds-kpi-strip\`、表格 \`.ds-table\`、弹窗 \`dialog.ds-dialog\`、富文本 \`.ds-prose\`）。`,
      '- **五大核心组件模版与外环 CDP 审美门禁红线（违规将由 Design Craft Gate 自动打回）**：',
      recipeLines,
    ].join('\n')
  }
  const recipeLines = UI_PRIMITIVE_CATALOG.map(r =>
    `- **${r.title}**: Core classes \`${r.classes.slice(0, 6).join(' / ')}\` — ${r.rules.join(' ')}`
  ).join('\n')

  return [
    `[Bench UI Component Primitives Contract · ${preset.name} (data-ds-skin="${preset.id}")]`,
    `- Recommended IA archetype: **${arch.label}** (${arch.navPattern}; ${arch.blueprintSummary})`,
    kitMaterialized
      ? `- **Zero-dependency UI Kit materialized (reuse directly; do not reinvent primitives)**: Generated \`public/ui-kit/ui-kit.css\`, \`public/ui-kit/ui-kit.js\`, and \`docs/DESIGN.md\`:\n  1) In \`public/index.html\`, set \`<html lang="en" data-ds-skin="${preset.id}">\`, link \`<link rel="stylesheet" href="/ui-kit/ui-kit.css">\`, and import \`{ dsIcon, renderSafeMarkdown, renderRichCard, renderRoleSwitcher, setButtonLoading, showDsToast } from '/ui-kit/ui-kit.js'\` (ensure static serving allows \`/ui-kit/ui-kit.css\` and \`/ui-kit/ui-kit.js\`);\n  2) For entity verification, dangerous action confirmation (actionToken), multi-step traces, or internal handoff notes, render \`renderRichCard(card)\`. Consolidate app-specific layout rules in a single \`public/style.css\` and never scatter per-slice \`_append.css\` patches.`
      : `- **Primitive & CSS discipline**: Use semantic \`:root\` CSS variables and \`.ds-*\` classes (\`.ds-btn-primary/.ds-btn-secondary/.ds-btn-ghost\`, \`.ds-seg\`, \`.ds-field/.ds-input\`, \`.ds-kpi-strip\`, \`.ds-table\`, \`dialog.ds-dialog\`, \`.ds-prose\`).`,
    '- **Core UI primitives & Design Craft Gate requirements**:',
    recipeLines,
  ].join('\n')
}

function isPathAllowed(targetRel: string, allowedPaths?: string[]): boolean {
  if (!allowedPaths || allowedPaths.length === 0) return true
  const normTarget = targetRel.replace(/^\/+/, '')
  return allowedPaths.some(raw => {
    const p = raw.trim().replace(/^\/+/, '').replace(/\/+$/, '')
    if (!p || p === '.' || p === '*') return true
    return normTarget === p || normTarget.startsWith(p + '/')
  })
}

export function materializeProjectUiKit(
  workspaceDir: string,
  options: {
    preset: DesignPreset
    projectName: string
    allowedPaths?: string[]
    overwrite?: boolean
  },
): { materializedFiles: string[] } {
  const materializedFiles: string[] = []
  if (!workspaceDir || !existsSync(workspaceDir)) return { materializedFiles }

  const canWritePublic = isPathAllowed('public/ui-kit/ui-kit.css', options.allowedPaths)
  const canWriteDocsDesign = isPathAllowed('docs/DESIGN.md', options.allowedPaths)
  const canWriteRootDesign = isPathAllowed('DESIGN.md', options.allowedPaths)

  if (canWritePublic) {
    const kitDir = join(workspaceDir, 'public', 'ui-kit')
    mkdirSync(kitDir, { recursive: true })
    const cssDest = join(kitDir, 'ui-kit.css')
    const jsDest = join(kitDir, 'ui-kit.js')
    if (options.overwrite || !existsSync(cssDest)) {
      let css = readCanonicalUiKitCss()
      // Promote selected skin selector to :root fallback as well so pages look on-brand even before data-ds-skin is set
      if (options.preset.id !== 'crisp-saas') {
        css = css.replace(`[data-ds-skin="${options.preset.id}"] {`, `:root[data-ds-default="${options.preset.id}"],\n[data-ds-skin="${options.preset.id}"] {`)
      }
      writeFileSync(cssDest, css, 'utf8')
      materializedFiles.push('public/ui-kit/ui-kit.css')
    }
    if (options.overwrite || !existsSync(jsDest)) {
      writeFileSync(jsDest, readCanonicalUiKitJs(), 'utf8')
      materializedFiles.push('public/ui-kit/ui-kit.js')
    }
  }

  const designRel = canWriteRootDesign && (!options.allowedPaths || options.allowedPaths.includes('DESIGN.md'))
    ? 'DESIGN.md'
    : (canWriteDocsDesign ? 'docs/DESIGN.md' : '')
  if (designRel) {
    const fullDesign = join(workspaceDir, designRel)
    mkdirSync(join(workspaceDir, designRel.includes('/') ? 'docs' : '.'), { recursive: true })
    if (options.overwrite || !existsSync(fullDesign)) {
      writeFileSync(fullDesign, buildStitchDesignMarkdown(options.preset, options.projectName), 'utf8')
      materializedFiles.push(designRel)
    }
  }

  return { materializedFiles }
}
