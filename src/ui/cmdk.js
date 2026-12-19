import { dsIcon } from './ui-kit.js'
import { esc as e } from './markdown.js'

function fuzzyScore(text, query) {
  if (!query) return 1
  const hay = String(text || '').toLowerCase()
  const needle = query.toLowerCase()
  if (hay === needle) return 100
  if (hay.startsWith(needle)) return 80
  const idx = hay.indexOf(needle)
  if (idx >= 0) return 60 - Math.min(30, idx)
  // subsequence match
  let hi = 0
  let matched = 0
  for (let ni = 0; ni < needle.length; ni++) {
    const pos = hay.indexOf(needle[ni], hi)
    if (pos < 0) return 0
    matched++
    hi = pos + 1
  }
  return matched === needle.length ? 20 : 0
}

export function buildCommandPaletteItems({
  selected,
  board,
  projects,
  filesListing,
  mode = 'all',
  query = '',
}) {
  const q = String(query || '').trim()
  const items = []

  const push = item => {
    const score = q
      ? Math.max(
          fuzzyScore(item.label, q),
          fuzzyScore(item.sub || '', q),
          fuzzyScore(item.keywords || '', q),
        )
      : item.baseOrder
    if (q && score <= 0) return
    items.push({ ...item, score })
  }

  // 1. Project files (prioritized in Cmd+P file mode)
  const fileEntries = filesListing?.entries ?? []
  if (selected && fileEntries.length) {
    for (const ent of fileEntries) {
      push({
        id: `file:${ent.path}`,
        group: '项目文件',
        icon: ent.kind === 'doc' ? 'fileText' : ent.kind === 'test' ? 'checkCircle' : 'code',
        label: ent.name,
        sub: ent.path,
        keywords: `${ent.path} ${ent.ext}`,
        badge: ent.kind === 'doc' ? '文档' : ent.kind === 'test' ? '测试' : '源码',
        action: { type: 'open_file', path: ent.path },
        baseOrder: mode === 'files' ? 95 : 55,
      })
    }
  }

  if (mode !== 'files' || q) {
    // 2. Stage artifacts
    if (selected && board?.artifacts?.length) {
      for (const a of board.artifacts) {
        push({
          id: `art:${a.stage_id}:${a.issue_id || ''}`,
          group: '阶段交付物',
          icon: 'layers',
          label: a.title || a.stage_id,
          sub: a.path || a.stage_id,
          keywords: `prd 架构 原型 ${a.stage_id} ${a.path || ''}`,
          badge: a.stage_id,
          action: { type: 'open_artifact', stageId: a.stage_id, issueId: a.issue_id || '' },
          baseOrder: 62,
        })
      }
    }

    // 3. Project views & actions
    if (selected) {
      push({ id: 'view:flow:1', group: '当前项目视图', icon: 'layers', label: '需求与功能澄清 (Step 1)', sub: '设计工作台 · Gate 0 拍板', keywords: 'clarify 澄清 需求', action: { type: 'lifecycle', target: '1' }, baseOrder: 88 })
      push({ id: 'view:flow:2', group: '当前项目视图', icon: 'bookOpen', label: '产品定盘 · PRD 与原型 (Step 2)', sub: '设计工作台 · PRD / 流程图 / 试玩原型', keywords: 'prd prototype 原型 定盘', action: { type: 'lifecycle', target: '2' }, baseOrder: 87 })
      push({ id: 'view:flow:3', group: '当前项目视图', icon: 'gitBranch', label: '架构设计与交互沙盘 (Step 3)', sub: '设计工作台 · L1–L4 拓扑 / 四视图蓝图', keywords: 'arch architecture 架构 蓝图', action: { type: 'lifecycle', target: '3' }, baseOrder: 86 })
      push({ id: 'view:runs', group: '当前项目视图', icon: 'play', label: '长程开发与外环验收 (Step 4)', sub: '垂直切片 · 成本与实时流 · 门禁验收', keywords: 'build runs 长程 切片 开发', action: { type: 'lifecycle', target: 'build' }, baseOrder: 85 })
      push({ id: 'view:files', group: '当前项目视图', icon: 'folderOpen', label: '项目文件浏览器 (Step 5)', sub: '浏览源码、文档与阶段交付物', keywords: 'files 文件 源码', action: { type: 'lifecycle', target: 'files' }, baseOrder: 84 })
      push({ id: 'view:diff', group: '当前项目视图', icon: 'gitBranch', label: '审阅 Git 变更 Diff', sub: '红绿行级代码改动审阅', keywords: 'diff git 变更 对比', action: { type: 'open_diff' }, baseOrder: 83 })
      push({ id: 'act:finder', group: '快捷动作', icon: 'external', label: '在 Finder 中打开当前项目目录', sub: '本机文件管理器定位', keywords: 'finder open folder 打开目录', action: { type: 'host_open_root' }, baseOrder: 76 })
      push({ id: 'act:upload', group: '快捷动作', icon: 'upload', label: '上传本机文件到项目资料库', sub: '支持 Markdown / 代码 / JSON / 文本', keywords: 'upload 导入 上传 文件', action: { type: 'upload_source' }, baseOrder: 75 })
    }

    // 4. Global actions
    push({ id: 'act:load-demo', group: '全局快捷动作', icon: 'play', label: '体验免 Key 演示项目 (Support Copilot)', sub: '内置架构沙盘 · 垂直切片 · 防 Mock 账本 · Git Diff', keywords: 'demo example 演示 免key sample', action: { type: 'load_demo' }, baseOrder: 74 })
    push({ id: 'act:new-project', group: '全局快捷动作', icon: 'folderPlus', label: '新建工程项目', sub: '在当前工作室发起新项目流水线', keywords: 'new project 新建 项目', action: { type: 'form', form: 'companyIssue' }, baseOrder: 74 })
    push({ id: 'act:model-conn', group: '全局快捷动作', icon: 'zap', label: '添加 / 配置大模型网关', sub: 'DeepSeek · OpenAI · Anthropic · Ollama', keywords: 'model api key 模型 网关', action: { type: 'form', form: 'companyModelConnection', id: 'preset:deepseek' }, baseOrder: 73 })
    push({ id: 'act:lang', group: '全局快捷动作', icon: 'sliders', label: '切换界面语言 (EN / 中文)', sub: '实时切换 English / 简体中文工作台', keywords: 'lang language english chinese en zh 语言', action: { type: 'toggle_lang' }, baseOrder: 72 })
    push({ id: 'act:theme', group: '全局快捷动作', icon: 'sliders', label: '切换明暗外观主题', sub: '清朗亮色 / 深色 / 跟随系统', keywords: 'theme dark light 主题 浅色 深色', action: { type: 'toggle_theme' }, baseOrder: 71 })
    push({ id: 'nav:company', group: '全局导航', icon: 'sparkles', label: '返回总台对话', sub: '工作室总台与首启引导', keywords: 'home lobby 总台 首页', action: { type: 'page', page: 'company' }, baseOrder: 70 })
    push({ id: 'nav:roles', group: '全局导航', icon: 'bot', label: '团队与模型路由配置', sub: '5 专家岗位、模型分级与连接管理', keywords: 'roles team 团队 岗位', action: { type: 'page', page: 'roles' }, baseOrder: 69 })

    // 5. Switch project
    for (const pr of (projects ?? [])) {
      if (pr.projectId === selected) continue
      push({
        id: `proj:${pr.projectId}`,
        group: '切换项目',
        icon: 'folder',
        label: pr.name,
        sub: pr.projectId,
        keywords: `project 项目 ${pr.name}`,
        action: { type: 'project', projectId: pr.projectId },
        baseOrder: 65,
      })
    }
  }

  items.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
  return items.slice(0, 36)
}

export function renderCommandPaletteHtml({ query, mode, items, selectedIndex }) {
  const grouped = []
  let lastGroup = ''
  items.forEach((it, idx) => {
    if (it.group !== lastGroup) {
      grouped.push(`<div class="cmdk-group-title">${e(it.group)}</div>`)
      lastGroup = it.group
    }
    grouped.push(`<button type="button" class="cmdk-item${idx === selectedIndex ? ' is-selected' : ''}" data-cmdk-idx="${idx}">
      <span class="cmdk-item-icon">${dsIcon(it.icon || 'code', 14)}</span>
      <span class="cmdk-item-main"><b>${e(it.label)}</b>${it.sub ? `<small>${e(it.sub)}</small>` : ''}</span>
      ${it.badge ? `<span class="cmdk-item-badge">${e(it.badge)}</span>` : ''}
    </button>`)
  })
  return `<div class="cmdk-shell">
    <div class="cmdk-search-row">
      ${dsIcon('search', 15)}
      <input type="text" id="cmdk-input" class="cmdk-input" value="${e(query)}" placeholder="${mode === 'files' ? '输入文件名快速跳转（如 server.mjs、01-prd.md）…' : '搜索文件、切换视图、查看 Git Diff 或执行快捷命令…'}" autocomplete="off" spellcheck="false">
      <kbd class="cmdk-kbd">ESC</kbd>
    </div>
    <div class="cmdk-list" id="cmdk-list" role="listbox">
      ${grouped.length ? grouped.join('') : '<p class="empty cmdk-empty">没有匹配的文件或命令。</p>'}
    </div>
    <div class="cmdk-foot">
      <span><kbd class="cmdk-kbd">↑</kbd><kbd class="cmdk-kbd">↓</kbd> 选择</span>
      <span><kbd class="cmdk-kbd">↵</kbd> 执行</span>
      <span><kbd class="cmdk-kbd">⌘P</kbd> 搜文件</span>
      <span><kbd class="cmdk-kbd">⌘K</kbd> 全局命令</span>
    </div>
  </div>`
}
