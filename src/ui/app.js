// ============================================================================
// Bench Studio Application Controller
// Strict CSP safe · Bilingual EN/ZH via t() & uiLocale() · Keyboard Accessible
// ============================================================================

import { replyBubble, proactiveBubble, renderCompactOfficeChat, sidebar, header, tabButton, card, bubble, composer, projectThread } from './messenger.js'
import { companyInterface, getCompanyPageTitle, MODEL_PROVIDER_PRESETS } from './company.js'
import { dsIcon, showDsToast } from './ui-kit.js'
import { renderDocumentMarkdown } from './markdown.js'
import { renderInlineJourneyFlowHtml, renderInlineScreenFlowHtml, renderInlineStateMachineHtml } from './diagrams.js'
import { renderBuildWorkbenchView } from './build-view.js'
import { renderWorkspaceFilesView, renderWorkspaceFilesTree } from './files-view.js'
import { renderProjectRelayStrip, renderTeamCommandView, resolveProjectMembers } from './team-view.js'
import { extractOfficeSceneSnapshot, mountOffice3DCanvas } from './office-3d.js'
import { buildCommandPaletteItems, renderCommandPaletteHtml } from './cmdk.js'
import { renderDesignFlowView } from './design-view.js'
import { createModalControllers } from './modals-view.js'
import { createSseClient } from './sse-client.js'
import { getUiLang, setUiLang, applyDomI18n, isEn, t, uiLocale } from './i18n.js'

const token = document.querySelector('meta[name=harness-session]').content

;(() => {
  const THEME_MODES = ['auto', 'dark', 'light']
  const getThemeLabel = mode => (
    mode === 'dark' ? t('深色模式', 'Dark') : mode === 'light' ? t('浅色模式', 'Light') : t('跟随系统', 'Auto')
  )
  const applyTheme = mode => {
    const valid = THEME_MODES.includes(mode) ? mode : 'auto'
    if (valid === 'auto') delete document.documentElement.dataset.dsTheme
    else document.documentElement.dataset.dsTheme = valid
    const lbl = document.getElementById('theme-toggle-label')
    if (lbl) lbl.textContent = getThemeLabel(valid)
  }
  let savedTheme = 'auto'
  try { savedTheme = localStorage.getItem('bench_ds_theme') || 'auto' } catch {}
  applyTheme(savedTheme)
  try {
    if (localStorage.getItem('bench_sidebar_collapsed') === '1') {
      document.getElementById('studio-messenger')?.classList.add('is-sidebar-collapsed')
    }
  } catch {}
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const cur = document.documentElement.dataset.dsTheme || 'auto'
    const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length]
    try { localStorage.setItem('bench_ds_theme', next) } catch {}
    applyTheme(next)
    applyDomI18n(document.body)
  })
  document.getElementById('lang-toggle')?.addEventListener('click', () => {
    const next = getUiLang() === 'en' ? 'zh' : 'en'
    setUiLang(next)
    applyTheme(document.documentElement.dataset.dsTheme || 'auto')
    render()
    if (cmdkDialog?.open) renderCommandPalette()
  })
})()

const byId = id => document.getElementById(id)
const dialog = byId('dialog')
const cmdkDialog = byId('cmdk-dialog')

const PAGE_KEYS = ['flow', 'floor', 'ops', 'deliverables', 'files', 'chat', 'board', 'approvals', 'team', 'sources', 'runs', 'meetings', 'memory']
const WORKSPACE_ROUTE_KEYS = ['company', 'portfolio', 'roles', 'employees', 'queue', 'settings', 'search', 'dm', 'profile']

const getStateLabel = value => ({
  queued: t('排队', 'Queued'),
  preparing: t('准备中', 'Preparing'),
  running: t('运行中', 'Running'),
  stopping: t('停止中', 'Stopping'),
  unknown: t('待核查', 'Needs Check'),
  paused: t('已暂停', 'Paused'),
  failed: t('失败', 'Failed'),
  ready: t('待验收', 'Ready'),
  accepted: t('已验收', 'Accepted'),
  rejected: t('已退回', 'Rejected'),
  superseded: t('已失效', 'Superseded'),
  pending: t('待确认', 'Pending'),
  approved: t('已批准', 'Approved'),
  approved_session: t('本轮免批', 'Session Approved'),
  exported: t('已导出', 'Exported'),
  stale: t('需重新申请', 'Stale'),
  local: t('仅供本地', 'Local Only'),
  model: t('已允许模型使用', 'Model Authorized'),
  published: t('已发布', 'Published'),
  candidate: t('候选', 'Candidate'),
  retired: t('已停用', 'Retired'),
  open: t('待决议', 'Open'),
  decided: t('已决议', 'Decided'),
  done: t('已完成', 'Done'),
  passing: t('通过', 'Passing'),
  partial: t('部分完成', 'Partial'),
  failing: t('待通过', 'Failing'),
  mocked_pass: t('带桩通过', 'Mock Pass'),
}[value] ?? value)

const getKindLabel = value => ({
  feature: t('需求', 'Feature'),
  bug: t('缺陷', 'Bug'),
  complaint: t('客诉', 'Complaint'),
}[value] ?? value)

const getAnalysisKindsMap = () => ({
  kickoff: t('首发能力梳理', 'Launch Scope Breakdown'),
  engineering: t('工程可行性评审', 'Engineering Feasibility'),
  acceptance: t('发布验收取证', 'Acceptance Evidence'),
  rubric: t('评分标准核对', 'Rubric Audit'),
  quote: t('反馈引用验收', 'Quote Verification'),
  plan: t('方案编制', 'Proposal Drafting'),
  independent: t('独立测试设计', 'Independent QA Design'),
  review: t('方案漏项审查', 'Proposal Gap Review'),
  ui_design: t('界面与交互设计', 'UI & Interaction Design'),
  retro: t('运营复盘', 'Retrospective'),
})

const getAnalysisOutcomesMap = () => ({
  running: t('执行中', 'Running'),
  accepted: t('待审阅', 'Ready for Review'),
  clarify: t('待你澄清', 'Needs Clarification'),
  correct: t('已退回自行修正', 'Self-Correcting'),
  exhausted: t('修正仍未通过', 'Correction Exhausted'),
  unknown: t('等待进程核查', 'Awaiting Process Check'),
  failed: t('执行失败', 'Failed'),
})

const getWorkspacePageTitle = k => {
  if (k === 'queue') return t('待我确认', 'Pending Queue')
  if (k === 'settings') return t('全局配置', 'Global Settings')
  if (k === 'search') return t('搜索记录', 'Search Records')
  if (k === 'dm') return t('成员会话', 'Direct Message')
  if (k === 'profile') return t('岗位档案', 'Agent Dossier')
  return getCompanyPageTitle(k)
}

let projects = []
let selected = ''
let board
let page = 'company'
let office
let query = ''
let sources = []
let previewState = null
let generation = 0
let activePlanStage = null
let activePlanProject = ''
let activeStep1Sub = 'clarify'
let activeStep3Sub = null
let archViewMode = 'topology'
let archPathFilter = null
let archSelectedNodeId = null
let archFaultNodeId = null
let archShowLatency = true
let archShowDiff = false
let lastArchExportCtx = null
let buildSliceMode = 'vertical_story'
let enforceRealLLM = true
let teamDisplayMode = 'matrix'
let teamExpandSettings = false
let officeSelectedMemberId = ''
let officeCleanup = null
let officeControls = null
let pendingChatAttachments = []
let fileUploadTargetMode = 'chat'

const filesState = {
  projectId: '',
  repoId: '',
  worktreeRunId: '',
  listing: null,
  loadingList: false,
  loadingFile: false,
  activeFile: null,
  activeArtifact: null,
  filter: 'all',
  query: '',
  mdMode: 'preview',
  error: '',
  diffReport: null,
  loadingDiff: false,
  activeDiffPath: '',
  diffRunId: '',
  diffBaseRef: '',
  diffHeadRef: '',
}

const cmdkState = {
  open: false,
  mode: 'all',
  query: '',
  selectedIndex: 0,
  items: [],
}

function e(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
const pretty = value => JSON.stringify(value, null, 2)
const avatarMark = name => {
  const s = String(name || '').trim()
  if (/^[A-Za-z0-9]/.test(s)) return s[0].toUpperCase()
  return Array.from(s).at(-1) || 'C'
}
const status = value => getStateLabel(value)
const tag = value => `<span class="tag">${e(status(value))}</span>`
const empty = value => `<p class="empty">${e(value)}</p>`
const block = (title, body, actions = '') => `<section class="section"><div class="heading"><h2>${e(title)}</h2><div class="row">${actions}</div></div>${body}</section>`
const button = (label, form, id = '', extra = '') => `<button type="button" class="secondary" data-form="${e(form)}" data-id="${e(id)}" data-extra="${e(extra)}">${e(label)}</button>`
const item = (title, body, actions = '') => `<article class="item"><div class="heading"><h3>${e(title)}</h3><div class="row">${actions}</div></div>${body}</article>`
const p = value => `<p class="message">${e(value)}</p>`
const small = value => `<small>${e(value)}</small>`
const pre = value => `<pre>${e(value)}</pre>`
const details = (label, value) => `<details><summary>${e(label)}</summary>${pre(value)}</details>`
const memberName = id => board.members.find(row => row.id === id)?.name ?? id ?? ''
const issue = id => board.issues.find(row => row.id === id)
const task = id => board.tasks.find(row => row.id === id)
const run = id => board.runs.find(row => row.id === id)
const formatCommit = value => String(value ?? '').slice(0, 12)
const attemptsOf = id => (board?.analysisAttempts ?? []).filter(a => a.run_id === id)

let sid = 'default', person = '', studios = [], room = [], searchTerm = ''
const positions = new Map()
const roomKey = () => [sid, selected || 'office', selected ? 'group' : person || 'lobby'].join('/')
const routeKey = s => 'studio-last:' + s
const draftKey = () => 'draft:' + roomKey()

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-harness-session': token, 'x-harness-studio': sid, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? response.statusText)
  return data
}

const scoped = (path, extra = {}) => '/api/' + path + '?' + new URLSearchParams({ project: selected, ...extra })

function announce(message, tone = 'neutral') {
  const box = byId('announcement')
  if (box) box.textContent = message
  if (String(message || '').trim()) {
    try { showDsToast(String(message), tone) } catch { /* ignore headless */ }
  }
}

function renderMarkdown(md, opts = {}) {
  return renderDocumentMarkdown(md, {
    ...opts,
    onFencedBlock(lang, rawBlock) {
      if (lang === 'prd-flow') {
        try {
          const parsedFlow = JSON.parse(rawBlock)
          return renderInlineJourneyFlowHtml(parsedFlow, { collapsible: true, open: Number(parsedFlow.index ?? 1) === 1 })
        } catch { return null }
      }
      if (lang === 'prd-screenflow') {
        try { return renderInlineScreenFlowHtml(JSON.parse(rawBlock)) } catch { return null }
      }
      if (lang === 'prd-state') {
        try { return renderInlineStateMachineHtml(JSON.parse(rawBlock)) } catch { return null }
      }
      return null
    },
  })
}

function pendingCount() {
  if (!board) return 0
  const pipe = (board.pipelines ?? [])[0]
  const clarifyCount = (board.clarificationSessions ?? []).filter(c => c.state === 'awaiting_user').length
  const toolAppCount = (board.toolApprovals ?? []).filter(a => a.status === 'pending').length
  return board.analysisQuestions.length + board.proposals.filter(x => x.status === 'pending').length +
    board.interrupts.filter(x => x.status === 'pending').length + board.releases.filter(x => x.state === 'pending').length +
    clarifyCount + toolAppCount + (pipe?.pending_gate_run_id ? 1 : 0)
}

function buildOfficeScene() {
  if (!selected || !board) return null
  const roster = resolveProjectMembers(board, office)
  return extractOfficeSceneSnapshot({
    roster,
    board,
    liveTraceEvents: sseClient.liveTraceByProject.get(selected) ?? [],
  })
}

const sseClient = createSseClient({
  byId,
  dialog,
  cmdkDialog,
  token,
  getSid: () => sid,
  getSelected: () => selected,
  getPerson: () => person,
  getPage: () => page,
  getBoard: () => board,
  getOffice: () => office,
  getOfficeSelectedMemberId: () => officeSelectedMemberId,
  getOfficeControls: () => officeControls,
  getViewEl: () => byId('view'),
  roomKey,
  api,
  scoped,
  refresh,
  announce,
  applyDomI18n,
  buildOfficeScene,
  escapeHtml: e,
})

const modalControllers = createModalControllers({
  dialog,
  byId,
  token,
  getSid: () => sid,
  getSelected: () => selected,
  getBoard: () => board,
  getOffice: () => office,
  getProjects: () => projects,
  getFilesState: () => filesState,
  api,
  scoped,
  perform,
  refresh,
  companyForm: (...args) => officeUI.form(...args),
  applyDomI18n,
  renderMarkdown,
  helpers: { e, pretty, tag, empty, button, item, p, small, pre, details, status, memberName, issue, task, run, attemptsOf },
  maps: {
    get analysisKinds() { return getAnalysisKindsMap() },
    get analysisOutcomes() { return getAnalysisOutcomesMap() },
  },
})

const { field, openForm, openDetail, openPrototypeModal } = modalControllers
const officeUI = companyInterface({ e, button, block, empty, tag, small, item, p, field, openForm, openDetail })
const actionForm = (form, key, extra) => modalControllers.actionForm(form, key, extra, brief)

async function loadProjectGitDiff(opts = {}) {
  if (!selected) return
  if (filesState.projectId !== selected) {
    filesState.projectId = selected
    filesState.diffReport = null
    filesState.activeDiffPath = ''
  }
  const runId = opts.runId !== undefined ? String(opts.runId || '') : (filesState.diffRunId || filesState.worktreeRunId)
  const baseRef = opts.baseRef !== undefined ? String(opts.baseRef || '') : filesState.diffBaseRef
  const headRef = opts.headRef !== undefined ? String(opts.headRef || '') : filesState.diffHeadRef
  filesState.diffRunId = runId
  filesState.diffBaseRef = baseRef
  filesState.diffHeadRef = headRef
  filesState.loadingDiff = true
  filesState.error = ''
  if (page === 'files') render()
  try {
    const params = {}
    if (filesState.repoId) params.repo = filesState.repoId
    if (runId) params.run = runId
    if (baseRef) params.base = baseRef
    if (headRef) params.head = headRef
    const rep = await api(scoped('git-diff', params))
    if (filesState.projectId !== selected) return
    filesState.diffReport = rep
    filesState.loadingDiff = false
    if (!filesState.activeDiffPath || !rep.files.some(f => f.path === filesState.activeDiffPath)) {
      filesState.activeDiffPath = rep.files[0]?.path || ''
    }
    if (page === 'files') render()
  } catch (err) {
    filesState.loadingDiff = false
    filesState.error = err?.message || String(err)
    if (page === 'files') render()
  }
}

function renderCommandPalette() {
  if (!cmdkDialog) return
  cmdkState.items = buildCommandPaletteItems({
    selected,
    board,
    projects,
    filesListing: filesState.projectId === selected ? filesState.listing : null,
    mode: cmdkState.mode,
    query: cmdkState.query,
  })
  if (cmdkState.selectedIndex >= cmdkState.items.length) cmdkState.selectedIndex = Math.max(0, cmdkState.items.length - 1)
  const container = byId('cmdk-view')
  if (!container) return
  const activeInput = byId('cmdk-input')
  if (!activeInput) {
    container.innerHTML = renderCommandPaletteHtml(cmdkState)
    const inp = byId('cmdk-input')
    if (inp) {
      inp.focus()
      inp.setSelectionRange(inp.value.length, inp.value.length)
    }
  } else {
    const listEl = byId('cmdk-list')
    const tmp = document.createElement('div')
    tmp.innerHTML = renderCommandPaletteHtml(cmdkState)
    const freshList = tmp.querySelector('#cmdk-list')
    if (listEl && freshList) listEl.innerHTML = freshList.innerHTML
  }
  if (container) applyDomI18n(container)
}

async function openCommandPalette(mode = 'all') {
  if (!cmdkDialog) return
  cmdkState.open = true
  cmdkState.mode = mode
  cmdkState.query = ''
  cmdkState.selectedIndex = 0
  const container = byId('cmdk-view')
  if (container) container.innerHTML = ''
  renderCommandPalette()
  if (!cmdkDialog.open) cmdkDialog.showModal()
  const inp = byId('cmdk-input')
  if (inp) inp.focus()
  if (selected && (filesState.projectId !== selected || !filesState.listing)) {
    try {
      await ensureProjectFilesLoaded()
      if (cmdkDialog.open) renderCommandPalette()
    } catch { /* ignore */ }
  }
}

function closeCommandPalette() {
  cmdkState.open = false
  if (cmdkDialog?.open) cmdkDialog.close()
}

async function runCommandPaletteItem(picked) {
  if (!picked?.action) return
  closeCommandPalette()
  const a = picked.action
  if (a.type === 'open_file') {
    filesState.filter = 'all'
    if (page !== 'files') await navigate('files', selected)
    await ensureProjectFilesLoaded()
    await openWorkspaceFileInViewer(a.path)
    return
  }
  if (a.type === 'open_artifact') {
    await actionForm('viewArtifact', a.stageId, a.issueId || '')
    return
  }
  if (a.type === 'lifecycle') {
    if (['1', '2', '3'].includes(a.target)) {
      activePlanStage = Number(a.target)
      if (page !== 'flow') await navigate('flow', selected)
      else render()
    } else if (a.target === 'build') {
      await navigate('runs', selected)
    } else if (a.target === 'files') {
      if (page !== 'files') await navigate('files', selected)
      await ensureProjectFilesLoaded()
    }
    return
  }
  if (a.type === 'open_diff') {
    filesState.filter = 'diff'
    if (page !== 'files') await navigate('files', selected)
    await loadProjectGitDiff({ runId: '', baseRef: '', headRef: '' })
    return
  }
  if (a.type === 'host_open_root') {
    const res = await perform('openProjectFile', { path: '', repoId: filesState.repoId || undefined, mode: 'reveal' })
    announce(t(`已在 Finder 中定位：${res.path || res.absPath}`, `Revealed in Finder: ${res.path || res.absPath}`))
    return
  }
  if (a.type === 'upload_source') {
    fileUploadTargetMode = 'source'
    byId('dsh-file-picker')?.click()
    return
  }
  if (a.type === 'form') {
    await actionForm(a.form, a.id || '', '')
    return
  }
  if (a.type === 'load_demo') {
    const seeded = await perform('loadDemoProject', {})
    if (seeded?.projectId) await navigate('flow', seeded.projectId)
    return
  }
  if (a.type === 'toggle_lang') {
    byId('lang-toggle')?.click()
    return
  }
  if (a.type === 'toggle_theme') {
    byId('theme-toggle')?.click()
    return
  }
  if (a.type === 'page') {
    await navigate(a.page, '')
    return
  }
  if (a.type === 'project') {
    await navigate('flow', a.projectId)
  }
}

async function ensureProjectFilesLoaded(force = false) {
  if (!selected) return
  if (!force && filesState.projectId === selected && filesState.listing && !filesState.loadingList) return
  if (filesState.projectId !== selected) {
    filesState.projectId = selected
    filesState.repoId = ''
    filesState.worktreeRunId = ''
    filesState.listing = null
    filesState.activeFile = null
    filesState.activeArtifact = null
    filesState.query = ''
    filesState.filter = 'all'
    filesState.error = ''
    filesState.diffReport = null
    filesState.activeDiffPath = ''
    filesState.diffRunId = ''
    filesState.diffBaseRef = ''
    filesState.diffHeadRef = ''
  }
  filesState.loadingList = true
  if (page === 'files') render()
  try {
    const filesParams = {}
    if (filesState.repoId) filesParams.repo = filesState.repoId
    if (filesState.worktreeRunId) filesParams.run = filesState.worktreeRunId
    const resData = await api(scoped('files', filesParams))
    if (filesState.projectId !== selected) return
    filesState.listing = resData
    filesState.repoId = resData.activeRepoId || ''
    filesState.worktreeRunId = resData.activeWorktreeRunId || ''
    filesState.loadingList = false
    filesState.error = ''
    if (!filesState.activeFile && !filesState.activeArtifact) {
      const preferredFile =
        resData.entries.find(ent => /^readme\.md$/i.test(ent.name)) ||
        resData.entries.find(ent => ent.path === 'docs/01-prd.md') ||
        resData.entries.find(ent => ent.kind === 'code') ||
        resData.entries[0]
      if (preferredFile) {
        await openWorkspaceFileInViewer(preferredFile.path, filesState.repoId)
        return
      }
      if (resData.artifacts?.length) {
        filesState.activeArtifact = resData.artifacts[0]
      }
    }
    if (page === 'files') render()
  } catch (err) {
    filesState.loadingList = false
    filesState.error = err?.message || String(err)
    if (page === 'files') render()
  }
}

async function openWorkspaceFileInViewer(relPath, repoId = filesState.repoId) {
  if (!selected || !relPath) return
  filesState.projectId = selected
  filesState.loadingFile = true
  filesState.activeArtifact = null
  filesState.error = ''
  if (page === 'files') render()
  try {
    const params = {
      path: relPath,
      ...(repoId ? { repo: repoId } : {}),
      ...(filesState.worktreeRunId ? { run: filesState.worktreeRunId } : {}),
    }
    const content = await api(scoped('file-content', params))
    if (filesState.projectId !== selected) return
    filesState.activeFile = content
    filesState.loadingFile = false
    filesState.error = ''
    if (page === 'files') render()
  } catch (err) {
    filesState.loadingFile = false
    filesState.activeFile = null
    filesState.error = err?.message || String(err)
    if (page === 'files') render()
  }
}

function renderAttachTray() {
  const tray = byId('dsh-attach-tray')
  if (!tray) return
  if (!pendingChatAttachments.length) {
    tray.hidden = true
    tray.innerHTML = ''
    return
  }
  tray.hidden = false
  tray.innerHTML = pendingChatAttachments.map((att, idx) =>
    `<span class="dsh-attach-pill">${dsIcon('paperclip', 12)}<b>${e(att.name)}</b><small class="ds-num">${(att.size / 1024).toFixed(1)} KB</small><button type="button" class="dsh-attach-del" data-remove-attach="${idx}" aria-label="${t('移除附件', 'Remove attachment')}">×</button></span>`,
  ).join('') + (selected
    ? `<span class="dsh-attach-hint">${t('发送时自动收录至项目资料库并注入上下文', 'Auto-saved to project sources and attached on send')}</span>`
    : `<span class="dsh-attach-hint">${t('将随本条消息一并发送给专家', 'Attached to this message')}</span>`)
}

function renderFirstRunOnboarding() {
  const ob = office?.onboarding
  if (!ob) return ''
  let dismissed = false
  try { dismissed = localStorage.getItem('bench_onboarding_dismissed') === '1' } catch {}
  if (!ob.needsSetup && (ob.projectCount > 0 || dismissed)) return ''
  const step1Done = ob.hasReadyConnection
  const step2Done = ob.projectCount > 0
  const doneCount = (step1Done ? 1 : 0) + (step2Done ? 1 : 0)
  return `<section class="dsh-onboard-card" aria-label="${t('首次启动快速配置引导', 'Quick Start Onboarding')}">
    <div class="dsh-onboard-head">
      <div class="dsh-onboard-title">
        <strong>${t('快速开始 · 30 秒激活 Bench Studio', 'Quick Start · Activate Bench Studio in 30s')}</strong>
        <span class="dsh-onboard-badge${doneCount === 2 ? ' is-done' : ''}">${t(`已完成 ${doneCount} / 2`, `${doneCount} / 2 Complete`)}</span>
      </div>
      ${step1Done ? `<button type="button" class="ghost dsh-onboard-dismiss" data-dismiss-onboarding="1">${t('收起引导', 'Dismiss')}</button>` : ''}
    </div>
    <div class="dsh-onboard-steps">
      <div class="dsh-onboard-step${step1Done ? ' is-done' : ''}">
        <div class="dsh-onboard-step-top">
          <span class="dsh-onboard-num">${step1Done ? '✓' : '1'}</span>
          <div>
            <b>${t('接入大模型网关', 'Connect LLM Provider')}</b>
            <small>${step1Done
              ? t(`已就绪 ${ob.readyConnectionCount} 个模型连接，可直接协同对话与编码`, `${ob.readyConnectionCount} ready provider connection(s)`)
              : t('任选厂商填 Key（本地 AES-256-GCM 加密，免重启）或一键连本机 Ollama', 'Enter an API key in-browser (AES-256-GCM encrypted locally) or connect local Ollama')}</small>
          </div>
        </div>
        <div class="dsh-onboard-actions">
          ${Object.values(MODEL_PROVIDER_PRESETS).map(pr =>
            `<button type="button" class="dsh-preset-chip" data-form="companyModelConnection" data-id="preset:${e(pr.id)}">${e(isEn() ? (pr.labelEn || pr.label) : pr.label)}</button>`,
          ).join('')}
        </div>
      </div>
      <div class="dsh-onboard-step${step2Done ? ' is-done' : ''}">
        <div class="dsh-onboard-step-top">
          <span class="dsh-onboard-num">${step2Done ? '✓' : '2'}</span>
          <div>
            <b>${t('发起首个工程项目', 'Launch First Project or Demo')}</b>
            <small>${step2Done
              ? t(`当前工作室已有 ${ob.projectCount} 个项目`, `${ob.projectCount} project(s) active in workspace`)
              : t('自动走通「需求澄清 → PRD 定盘 → 架构设计 → 长程切片开发 → 文件交付」', 'Walks through Clarify -> PRD -> Architecture Sandbox -> Long-Horizon Build -> Diff & Delivery')}</small>
          </div>
        </div>
        <div class="dsh-onboard-actions">
          <button type="button" class="sm-primary" data-form="companyIssue">${dsIcon('folderPlus', 13)}<span>${t('新建工程项目', 'New Engineering Project')}</span></button>
          <button type="button" class="secondary" data-quick-action="loadDemoProject">${dsIcon('play', 13)}<span>${t('体验免 Key 演示项目', 'Explore Zero-Key Demo')}</span></button>
          <button type="button" class="secondary" data-page="roles">${t('岗位与模型路由', 'Roles & Routing')}</button>
        </div>
      </div>
    </div>
    <p class="dsh-onboard-foot">${dsIcon('shield', 12)}<span>${t('安全说明：API Key 仅使用 AES-256-GCM 加密保存在本机应用目录，永不写入代码仓库；长程开发默认开启防 Mock 漂移与真浏览器冒烟门禁。', 'Security: API keys are AES-256-GCM encrypted in your local app directory and never written to repos. Anti-Mock & Chromium CDP gates stay enabled.')}</span></p>
  </section>`
}

function renderLifecycleRail() {
  if (!board) return ''
  const clConfirmed = (board.clarificationSessions ?? []).some(c => c.state === 'confirmed')
  const clActive = (board.clarificationSessions ?? []).some(c => ['queued', 'running', 'awaiting_user'].includes(c.state))
  const prdArt = (board.artifacts ?? []).find(a => a.stage_id === '01-prd')
  const protoArt = (board.artifacts ?? []).find(a => a.stage_id === '01-prototype')
  const adrArt = (board.artifacts ?? []).find(a => a.stage_id === '02-adr' || a.stage_id === '02-design')
  const archMapArt = (board.artifacts ?? []).find(a => a.stage_id === '02-architecture')
  const activeRuns = (board.runs ?? []).filter(r => ['queued', 'preparing', 'running'].includes(r.status)).length
  const acceptedRuns = (board.runs ?? []).filter(r => r.status === 'accepted').length
  const fs = board.featureSummary ?? { total: 0, passing: 0 }
  const allPass = fs.total > 0 && fs.passing === fs.total

  const s1 = clConfirmed || Boolean(prdArt) ? 'done' : clActive ? 'active' : 'pending'
  const s2 = Boolean(prdArt && protoArt) ? 'done' : Boolean(prdArt || (board.proposals ?? []).length) ? 'active' : 'pending'
  const s3 = Boolean(adrArt && archMapArt) ? 'done' : Boolean(adrArt) ? 'active' : 'pending'
  const s4 = allPass && acceptedRuns > 0 ? 'done' : (activeRuns > 0 || (board.runs ?? []).length > 0) ? 'active' : 'pending'
  const s5 = allPass && acceptedRuns > 0 ? 'done' : (filesState.listing?.entries?.length || (board.artifacts ?? []).length) ? 'active' : 'pending'

  const curKey = page === 'flow' ? String(activePlanStage || 1) : page === 'runs' ? 'build' : page === 'files' ? 'files' : ''
  const steps = [
    { key: '1', label: t('1 需求澄清', '1 Clarify'), st: s1 },
    { key: '2', label: t('2 产品定盘', '2 PRD & Proto'), st: s2 },
    { key: '3', label: t('3 架构设计', '3 Architecture'), st: s3 },
    { key: 'build', label: t('4 长程开发', '4 Slice Build'), st: s4 },
    { key: 'files', label: t('5 文件与交付', '5 Files & Diff'), st: s5 },
  ]

  let nextBtn = ''
  if (previewState?.running) {
    nextBtn = `<a class="dsh-rail-next" href="${e(previewState.url)}" target="_blank" rel="noopener">${dsIcon('external', 12)}<span>${t('打开预览', 'Open Preview')}</span></a>`
  } else if (s1 !== 'done' && curKey !== '1') {
    nextBtn = `<button type="button" class="dsh-rail-next" data-lifecycle-jump="1">${t('去需求澄清 →', 'Go to Clarify →')}</button>`
  } else if (s1 === 'done' && s2 !== 'done' && curKey !== '2') {
    nextBtn = `<button type="button" class="dsh-rail-next" data-lifecycle-jump="2">${t('去产品定盘 →', 'Go to PRD →')}</button>`
  } else if (s2 === 'done' && s3 !== 'done' && curKey !== '3') {
    nextBtn = `<button type="button" class="dsh-rail-next" data-lifecycle-jump="3">${t('去架构设计 →', 'Go to Architecture →')}</button>`
  } else if (s3 === 'done' && s4 !== 'done' && curKey !== 'build') {
    nextBtn = `<button type="button" class="dsh-rail-next" data-lifecycle-jump="build">${t('去长程开发 →', 'Go to Build →')}</button>`
  } else if (curKey !== 'files') {
    nextBtn = `<button type="button" class="dsh-rail-next" data-lifecycle-jump="files">${dsIcon('folderOpen', 12)}<span>${t('查看项目文件', 'Browse Files')}</span></button>`
  } else {
    nextBtn = `<button type="button" class="dsh-rail-next" data-host-open="" data-open-mode="reveal">${dsIcon('external', 12)}<span>${t('Finder 打开目录', 'Reveal in Finder')}</span></button>`
  }

  return `<nav class="dsh-lifecycle-rail" aria-label="${t('端到端交付流程进度', 'End-to-End Delivery Progress')}">
    <div class="dsh-rail-steps">
      ${steps.map((it, idx) =>
        `${idx > 0 ? '<span class="dsh-rail-arrow" aria-hidden="true">›</span>' : ''}<button type="button" class="dsh-rail-step is-${it.st}${curKey === it.key ? ' is-current' : ''}" data-lifecycle-jump="${it.key}"><span class="dsh-rail-dot" aria-hidden="true">${it.st === 'done' ? '✓' : ''}</span><span>${it.label}</span></button>`,
      ).join('')}
    </div>
    <div class="dsh-rail-right">${nextBtn}</div>
  </nav>`
}

const setPane = pane => {
  byId('studio-messenger').dataset.mobile = pane
  document.querySelectorAll('[data-pane]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pane === pane)))
}

function readRoute() {
  const parts = location.hash.slice(1).split('/')
  sid = parts[0] === 'studio' ? parts.splice(0, 2)[1] : 'default'
  const [section, key, tab] = parts
  selected = ''
  person = ''
  if (section === 'project' && key && PAGE_KEYS.includes(tab)) {
    selected = key
    page = tab
  } else if (section === 'member' && key) {
    person = key
    page = tab === 'profile' ? 'profile' : 'dm'
  } else {
    page = WORKSPACE_ROUTE_KEYS.includes(section) && !['dm', 'profile'].includes(section) ? section : 'company'
  }
}

function rememberScroll() {
  const log = byId('message-list')
  if (log) positions.set(log.dataset.room, log.scrollHeight - log.scrollTop - log.clientHeight < 12 ? null : log.scrollTop)
}

function changeRoute(local, targetStudio = sid) {
  rememberScroll()
  const next = (targetStudio === 'default' ? '' : 'studio/' + targetStudio + '/') + local
  if (location.hash !== '#' + next) history.pushState(null, '', '#' + next)
  sessionStorage.setItem(routeKey(targetStudio), local)
  query = ''
  sources = []
  searchTerm = ''
  readRoute()
  setPane('chat')
  announce('')
  const shell = document.querySelector('.sm-shell')
  shell.inert = true
  const route = location.hash
  return refresh().catch(error => {
    if (location.hash === route) byId('view').replaceChildren()
    throw error
  }).finally(() => {
    if (location.hash === route) shell.inert = false
  })
}

function navigate(target, projectId = '') {
  return changeRoute(projectId ? 'project/' + projectId + '/' + target : target)
}

async function refresh() {
  const version = ++generation
  const [next, all] = await Promise.all([api('/api/company'), api('/api/studios')])
  if (version !== generation) return
  if ((selected && !next.projects.some(pr => pr.projectId === selected)) || (person && !next.employees.some(m => m.id === person))) {
    history.replaceState(null, '', '#' + (sid === 'default' ? '' : 'studio/' + sid + '/') + 'company')
    readRoute()
  }
  const [nextBoard, nextSources, nextRoom, nextPreview] = await Promise.all([
    selected ? api(scoped('board')) : null,
    page === 'sources' && selected ? api(scoped('sources', { q: query })) : [],
    ['dm', 'company'].includes(page) ? api('/api/room?' + new URLSearchParams({ employee: person })) : [],
    selected ? api(scoped('preview')).catch(() => null) : null,
  ])
  if (version !== generation) return
  office = next
  projects = next.projects
  studios = all
  board = nextBoard
  sources = nextSources
  room = nextRoom
  previewState = nextPreview
  render()
}

const renderer = {
  chat: () => projectThread({ board, status, analysisKinds: getAnalysisKindsMap(), pending: pendingCount(), preview: previewState }),
  board: boardView,
  approvals,
  team,
  sources: sourcesView,
  runs: runsView,
  meetings,
  memory,
}
const tabs = (entries, active) => entries.map(([key, label]) => tabButton(key, label, active)).join('')
const subnav = entries => `<div class="subnav" role="tablist">${tabs(entries, page)}</div>`

function projectPage() {
  const deliveryTabs = [['runs', t('运行记录', 'Run Log')], ['board', t('任务看板', 'Task Board')]]
  const inDelivery = deliveryTabs.some(([key]) => key === page)
  const activeRunCount = (board.runs ?? []).filter(r => ['queued', 'preparing', 'running'].includes(r.status)).length
  const fileBadgeCount = filesState.projectId === selected && filesState.listing ? filesState.listing.entries.length : 0
  const pendingTotal = pendingCount()
  const teamCount = (board.members ?? []).length
  const mainTabs = [
    ['flow', t('设计', 'Design')],
    ['runs', activeRunCount ? `${t('开发', 'Build')} (${activeRunCount})` : t('开发', 'Build')],
    ['team', teamCount ? `${t('团队', 'Team')} (${teamCount})` : t('团队', 'Team')],
    ['files', fileBadgeCount ? `${t('文件', 'Files')} (${fileBadgeCount})` : t('文件', 'Files')],
    ['approvals', pendingTotal ? `${t('审批', 'Approvals')} (${pendingTotal})` : t('审批', 'Approvals')],
    ['chat', t('对话', 'Chat')],
  ]
  const activeTop = ['flow', 'meetings', 'ops'].includes(page)
    ? 'flow'
    : ['runs', 'board'].includes(page)
      ? 'runs'
      : ['files', 'deliverables'].includes(page)
        ? 'files'
        : ['sources', 'memory', 'team', 'floor'].includes(page)
          ? 'team'
          : page
  const pvTopLink = previewState?.running
    ? `<a class="button-link dsh-top-pv" href="${e(previewState.url)}" target="_blank" rel="noopener">${dsIcon('external', 13)}<span>${t('运行预览', 'Live Preview')}</span></a>`
    : ''
  header({
    name: board.project.name,
    sub: `${office?.company?.name || t('工作区', 'Workspace')} · ${board.members.length} ${t('位成员', 'Members')}`,
    tools: `${pvTopLink}<button type="button" class="ghost dsh-cmdk-btn" data-open-cmdk="1" title="${t('快捷搜文件与命令 (⌘K / ⌘P)', 'Command & File Palette (⌘K / ⌘P)')}">${dsIcon('search', 13)}<span>⌘K</span></button><button type="button" class="ghost" data-host-open="" data-open-mode="reveal" title="${t('在 Finder 中打开项目目录', 'Reveal Project Folder')}">${dsIcon('folderOpen', 13)}<span>${t('打开目录', 'Folder')}</span></button><button type="button" class="ghost" data-form="infraBindingsModal">${dsIcon('plug', 13)}<span>${t('环境', 'Infra')}</span></button><button type="button" class="ghost" data-page="team" data-expand-settings="1" title="${t('团队与工程设置', 'Team & Engineering Settings')}" aria-label="${t('团队与工程设置', 'Team & Engineering Settings')}">${dsIcon('settings', 13)}</button>`,
    tabs: tabs(mainTabs, activeTop),
  })
  if (page === 'files') {
    return renderLifecycleRail() + renderWorkspaceFilesView({
      board,
      filesState,
      onRenderMarkdown: renderMarkdown,
    })
  }
  if (page === 'floor') {
    return renderLifecycleRail() + renderProjectRelayStrip({ board, office, page: 'team' }) + team('office')
  }
  if (page === 'flow') {
    const out = renderDesignFlowView({
      board,
      selected,
      activePlanProject,
      activePlanStage,
      activeStep1Sub,
      activeStep3Sub,
      archViewMode,
      archPathFilter,
      archSelectedNodeId,
      archFaultNodeId,
      archShowLatency,
      archShowDiff,
      e,
      empty,
      tag,
      small,
      p,
      button,
      item,
      renderLifecycleRail,
    })
    activePlanProject = out.activePlanProject
    activePlanStage = out.activePlanStage
    activeStep1Sub = out.activeStep1Sub
    activeStep3Sub = out.activeStep3Sub
    archSelectedNodeId = out.archSelectedNodeId
    archFaultNodeId = out.archFaultNodeId
    lastArchExportCtx = out.lastArchExportCtx
    return out.html
  }
  if (page === 'ops') return meetings()
  const filesNav = [['sources', t('已收录资料', 'Sources')], ['deliverables', t('交付物', 'Deliverables')], ['memory', t('规则与 Skill', 'Rules & Skills')]]
  if (page === 'deliverables') {
    const artifactCards = (board.artifacts ?? []).map(a => card(
      a.kind === 'prd' ? 'PRD' : a.kind === 'design' ? t('设计', 'Design') : a.kind === 'qa_contract' ? t('契约', 'Contract') : a.kind === 'qa_report' ? 'QA' : t('阶段', 'Stage'),
      a.title,
      `${a.check_status === 'passed' ? t('✓ 通过', '✓ Passed') : a.check_status === 'failed' ? t('✗ 未过', '✗ Failed') : t('待核验', 'Pending')} · ${a.check_detail || a.path || a.stage_id}`,
      `data-form="viewArtifact" data-id="${e(a.stage_id)}" data-extra="${e(a.issue_id)}"`,
    )).join('')
    return renderLifecycleRail() + subnav(filesNav) +
      block(t('各阶段落盘交付文档与报告', 'Saved Stage Deliverables & Reports'), artifactCards || empty(t('暂无已落盘的阶段产物文档。', 'No stage deliverable artifacts saved yet.')))
  }
  if (page === 'runs') return renderLifecycleRail() + renderProjectRelayStrip({ board, office, page }) + subnav(deliveryTabs) + runsView()
  if (page === 'board') return renderLifecycleRail() + subnav(deliveryTabs) + renderer.board()
  if (page === 'approvals') return renderLifecycleRail() + renderer.approvals()
  if (page === 'team') return renderLifecycleRail() + renderProjectRelayStrip({ board, office, page }) + renderer.team()
  if (page === 'chat') return renderLifecycleRail() + renderProjectRelayStrip({ board, office, page }) + renderer.chat()
  return (inDelivery ? renderLifecycleRail() + subnav(deliveryTabs) : ['sources', 'memory'].includes(page) ? renderLifecycleRail() + subnav(filesNav) : '') + renderer[page]()
}

function boardView() {
  const lanes = { planning: [], active: [], reviewed: [] }
  for (const x of board.issues) {
    const tks = board.tasks.filter(tk => tk.issue_id === x.id)
    const runStates = tks.map(tk => board.runs.find(rn => rn.task_id === tk.id)?.status)
    const group = runStates.length && runStates.every(st => st === 'accepted') ? 'reviewed' : tks.length ? 'active' : 'planning'
    const proposal = board.proposals.find(pr => pr.issue_id === x.id)
    lanes[group].push(`<article class="card"><h3>${e(x.title ?? x.id)}</h3><p>${tag(getKindLabel(x.kind) || t('历史工单', 'Issue'))} ${small(t(`优先级 ${x.priority}`, `Priority ${x.priority}`))}</p>
      ${proposal ? tag(proposal.status) : ''}<div class="row">${button(t('查看工单', 'Issue'), 'issueDetails', x.id)}${button(t('编制方案', 'Spec'), 'spec', x.id)}${button(t('请成员出方案', 'Ask Proposal'), 'ask', x.id, 'plan')}${proposal?.status === 'approved' ? button(t('拆分任务', 'Split Tasks'), 'task', x.id) : ''}</div>
      ${tks.map(y => item(y.title, p(`${y.repo_id} · ${y.member_name ?? t('自动匹配', 'Auto Match')} · ${status(board.runs.find(rn => rn.task_id === y.id)?.status ?? t('待派工', 'Unassigned'))}`), button(t('派工 / 验收提交', 'Dispatch / Verify'), 'run', y.id))).join('')}</article>`)
  }
  return `<div class="lanes">${Object.entries({ planning: t('待梳理', 'Planning'), active: t('执行与验收', 'In Progress & Review'), reviewed: t('已验收', 'Accepted') }).map(([key, label]) =>
    `<section class="lane"><h2>${label}</h2>${lanes[key].join('') || empty(t('暂无工单', 'No issues'))}</section>`).join('')}</div>`
}

function approvals() {
  const analysisKinds = getAnalysisKindsMap()
  const toolApprovals = (board.toolApprovals ?? []).map(a => {
    const tName = task(run(a.run_id)?.task_id)?.title ?? a.run_id?.slice(0, 8) ?? t('执行', 'Run')
    const actBtns = a.status === 'pending'
      ? `<button type="button" class="sm-primary" data-quick-action="decideToolApproval" data-id="${e(a.id)}" data-extra="approved">${t('批准本次', 'Approve Once')}</button>` +
        `<button type="button" class="secondary" data-quick-action="decideToolApproval" data-id="${e(a.id)}" data-extra="approved_session">${t('本轮免批', 'Allow Session')}</button>` +
        button(t('拒绝', 'Deny'), 'rejectToolApproval', a.id)
      : ''
    return item(`${a.tool_name} · Step ${a.step}`,
      `${tag(a.status)} <span class="hero-meta-chip${a.risk_level === 'high' ? ' is-warn' : ''}">${e(a.risk_level)}</span> ${small(tName)}` +
      (a.preview_diff ? `<pre class="dsh-approval-preview">${e(a.preview_diff)}</pre>` : '') +
      (a.decision_reason ? p(t('审批备注：', 'Note: ') + a.decision_reason) : ''),
      actBtns)
  }).join('')
  const pendingClarify = (board.clarificationSessions ?? []).filter(c => c.state === 'awaiting_user').map(c =>
    item(t(`Gate 0 多维需求澄清 (${(c.questions ?? []).length} 项待拍板)`, `Gate 0 Clarification (${(c.questions ?? []).length} Pending)`),
      tag('pending') + p(c.focus || t('已梳理出关键产品取舍分叉，点击填写澄清后生成高质量 PRD。', 'Review key product tradeoff choices to generate the PRD.')),
      `<button type="button" class="secondary" data-quick-action="submitClarifyRecommended" data-id="${e(c.id)}">${t('按推荐直出 PRD', 'Accept Defaults')}</button><button type="button" class="sm-primary" data-page="flow">${t('填写澄清单', 'Open Questions')}</button>`)).join('')
  const activePipe = (board.pipelines ?? [])[0]
  const pendingGateRun = activePipe?.pending_gate_run_id ? board.runs.find(r => r.id === activePipe.pending_gate_run_id && r.status === 'ready') : null
  const stageGates = pendingGateRun
    ? item(`${t('阶段停点待拍板 · ', 'Stage Gate Pending · ')}${task(pendingGateRun.task_id)?.title ?? pendingGateRun.id}`,
        tag('pending') + p(pendingGateRun.detail || t('阶段产物与自动化核验已完成，等待负责人拍板放行。', 'Stage outputs and automated gates finished; awaiting your sign-off.')),
        `<button type="button" class="sm-primary" data-form="stageGateConfirm" data-id="${e(pendingGateRun.id)}">${t('审阅拍板', 'Review & Sign Off')}</button>`)
    : ''
  const specs = board.proposals.map(x => {
    const parsed = JSON.parse(x.content)
    const hasChoices = Boolean(parsed.defaultInclusions?.length || parsed.clarifications?.length || parsed.milestones?.length)
    const approveBtn = hasChoices
      ? `<button type="button" class="sm-primary" data-form="gate1Confirm" data-id="${e(x.id)}">${t('确认范围并开工', 'Lock Scope & Start')}</button>`
      : `<button type="button" class="sm-primary" data-quick-action="approveAndDispatch" data-id="${e(x.id)}" data-extra="${e(x.digest)}">${t('批准并自动开工', 'Approve & Dispatch')}</button>`
    return item(issue(x.issue_id)?.title ?? t('方案', 'Proposal'),
      `${tag(x.status)} ${small(`${t('提案', 'Proposal')} v${x.ordinal}`)}${p(parsed.description)}${details(t('结构化契约与摘要', 'Structured Contract & Summary'), x.digest + '\n' + pretty(parsed))}${x.reason ? p(x.reason) : ''}`,
      x.status === 'pending' ? approveBtn + button(t('请成员审查', 'Peer Review'), 'ask', x.id, 'review') + button(t('仅批准', 'Approve'), 'approveSpec', x.id) + button(t('退回', 'Reject'), 'rejectSpec', x.id) : '')
  }).join('')
  const interrupts = board.interrupts.map(x => item(issue(x.issue_id)?.title ?? t('客诉插单', 'Interrupt'), tag(x.status) + p(x.reason) + small(`${t('被暂停任务 · ', 'Paused task · ')}${task(run(x.run_id)?.task_id)?.title ?? x.run_id}`),
    x.status === 'pending' ? button(t('批准插单', 'Approve'), 'approveInterrupt', x.id) + button(t('拒绝', 'Deny'), 'rejectInterrupt', x.id) : '')).join('')
  const releases = board.releases.map(x => item(t('本地发布包', 'Local Release Bundle'), tag(x.state) + details(t('发布清单', 'Release Manifest'), pretty(JSON.parse(x.manifest))) + (x.receipt ? pre(x.receipt) : ''),
    x.state === 'pending' ? button(t('批准导出', 'Approve Export'), 'approveRelease', x.id) + button(t('拒绝', 'Reject'), 'rejectRelease', x.id) : '')).join('')
  const questions = board.analysisQuestions.map(q => item(`${memberName(q.member_id)} · ${analysisKinds[q.kind] || q.kind}`, p(q.detail), button(t('答复并重开分析', 'Answer & Resume'), 'answerAnalysis', q.id))).join('')
  return (questions ? block(t('成员等你确认', 'Agent Questions'), questions) : '') +
    (pendingClarify ? block(t('Gate 0 需求澄清待确认', 'Pending Gate 0 Clarifications'), pendingClarify) : '') +
    (stageGates ? block(t('阶段停点待确认', 'Pending Stage Gates'), stageGates) : '') +
    block(t('工具执行审批 (Ask Mode)', 'Tool Execution Approvals (Ask Mode)'), toolApprovals || empty(t('暂无工具审批记录（切换长程开发权限为「Ask 逐次」后，高风险写入与 Shell 命令将在此暂停确认）。', 'No tool approvals yet. Switch permission mode to Ask to pause and review shell or write calls here.'))) +
    block(t('方案', 'Proposals'), specs || empty(t('暂无方案审批。', 'No pending proposals.'))) +
    block(t('客诉插单', 'Escalations & Interrupts'), interrupts || empty(t('暂无插单申请。', 'No pending escalations.'))) +
    block(t('组合联调', 'Integration Checks'), board.integrations.map(x => item(t('联调回执', 'Integration Run'), tag(x.state) + details(t('候选组合与命令', 'Candidates & Command'), x.manifest + '\n' + x.command) + (x.output ? pre(x.output) : ''))).join('') || empty(t('多工程发布组合需取得联调回执。', 'Multi-repo release combinations require passing integration verification.'))) +
    block(t('发布包', 'Release Bundles'), releases || empty(t('暂无发布申请。', 'No release requests.')))
}

function team(forcedMode) {
  return renderTeamCommandView({
    board,
    office,
    selected,
    teamMode: forcedMode ?? teamDisplayMode,
    expandSettings: teamExpandSettings,
    selectedOfficeMemberId: officeSelectedMemberId,
    liveTraceEvents: sseClient.liveTraceByProject.get(selected) ?? [],
    analysisKinds: getAnalysisKindsMap(),
    status,
    formatCommit,
    block,
    button,
    item,
    small,
    p,
    empty,
    renderOfficeChatHtml: renderCompactOfficeChat,
  })
}

function sourcesView() {
  const search = `<form class="row" data-submit="search"><input name="query" aria-label="${t('检索资料', 'Search Sources')}" value="${e(query)}" placeholder="${t('检索标题或原文', 'Filter by title or content')}"><button>${t('查找', 'Search')}</button></form>`
  return block(t('资料准备与检索', 'Context Sources & Knowledge'), search + (sources.map(x => item(x.label, tag(x.status) + small(' ' + x.origin) + p(x.excerpt), button(t('查看 / 确认', 'Inspect'), 'sourceDetails', x.id))).join('') || empty(t('没有符合条件的资料。', 'No matching sources found.'))),
    button(t('导入文件', 'Import File'), 'sourceFile') + button(t('粘贴资料或旧聊天', 'Paste Text'), 'sourcePaste') + button(t('评分标准核对', 'Rubric Check'), 'ask', '', 'rubric') + button(t('反馈引用验收', 'Quote Check'), 'ask', '', 'quote'))
}

function runsView() {
  return renderBuildWorkbenchView({
    board,
    buildSliceMode,
    previewState,
    enforceRealLLM,
    liveTraceEvents: sseClient.liveTraceByProject.get(selected) ?? [],
    status,
    memberName,
    formatCommit,
    button,
  })
}

function analysisView() {
  if (!board.analyses.length) return ''
  const analysisKinds = getAnalysisKindsMap()
  const analysisOutcomes = getAnalysisOutcomesMap()
  return block(t('成员分析', 'Agent Analyses'), board.analyses.map(x => {
    const turns = attemptsOf(x.id), last = turns.at(-1)
    const usage = x.tokens_used > 0 ? ` · ${x.steps_count || 0} ${t('步', 'steps')} · ${x.tokens_used.toLocaleString()} tok` : ''
    return item(analysisKinds[x.kind] || x.kind, tag(x.state) + small(' ' + memberName(x.member_id) + (last ? ` · ${t('第', 'Try')} ${last.attempt}${t(' 轮', '')} · ${analysisOutcomes[last.outcome] || last.outcome}` : '') + usage) + p(x.detail),
      button(t('查看过程与结果', 'Inspect Trace'), 'analysis', x.id) + (x.state === 'unknown' ? button(t('核查退出', 'Reconcile'), 'analysisExit', x.id) : ''))
  }).join(''))
}

function meetings() {
  const rows = board.meetings.map(x => item(x.title, tag(x.state) + small(` ${x.kind === 'kickoff' ? t('启动会', 'Kickoff') : t('复盘会', 'Retro')}`) + p(x.notes),
    x.state === 'open' ? button(t('确认决议', 'Log Decision'), 'decideMeeting', x.id) : '')).join('')
  return block(t('会议', 'Meetings'), rows || empty(t('发起启动会确认范围，或用复盘会登记改进。', 'Hold a kickoff to lock scope or a retrospective to capture lessons.')), button(t('发起启动会', 'New Kickoff'), 'meeting', '', 'kickoff') + button(t('准备启动材料', 'Prep Kickoff'), 'ask', '', 'kickoff') + button(t('发起复盘会', 'New Retro'), 'meeting', '', 'retro')) +
    block(t('已确认承诺', 'Approved Commitments'), board.commitments.map(x => item(`${x.id} · v${x.version}`, p(x.body))).join('') || empty(t('暂无已确认承诺。', 'No approved commitments yet.'))) +
    block(t('独立验收场景', 'Verification Scenarios'), board.scenarios.map(x => item(x.commitment_id ? `${x.commitment_id} · v${x.commitment_version}` : t('待澄清', 'Unassigned'), p(x.body) + small(x.id))).join('') || empty(t('确认承诺后登记场景。', 'Register scenarios after commitments are approved.')), button(t('提交验收场景', 'Add Scenario'), 'scenario') + button(t('请成员独立设计', 'Independent Design'), 'ask', '', 'independent')) +
    block(t('试用反馈', 'Trial Feedback'), board.feedback.map(x => item(issue(x.issue_id)?.title ?? t('反馈', 'Feedback'), small(`${x.source} · ${x.external_id} · ${x.version}`),
      button(t('查看工单', 'Issue'), 'issueDetails', x.issue_id))).join('') || empty(t('没有登记的试用反馈。', 'No trial feedback logged.')), button(t('登记反馈', 'Log Feedback'), 'feedback')) +
    block(t('周期复盘', 'Recurring Retros'), board.operations.map(x => item(x.title, small(`${t('每', 'Every')} ${x.interval_hours}${t(' 小时', 'h')} · ${x.enabled ? new Date(x.next_due).toLocaleString(uiLocale()) : t('已暂停', 'Paused')}`),
      button(t('编辑计划', 'Edit'), 'operations', x.id))).join('') || empty(t('尚未设置周期复盘。', 'No recurring retrospective schedules yet.')), button(t('增加计划', 'Add Schedule'), 'operations') + button(t('请成员复盘', 'Run Retro'), 'ask', '', 'retro') + button(t('沉淀为 SKILL.md', 'Promote to SKILL.md'), 'promoteRetroSkill')) +
    analysisView()
}

function memory() {
  return block(t('规则与 Skill', 'Rules & Skills'), board.memory.map(x => item(`${x.title} · v${x.version}`, tag(x.status) + small(` ${x.kind === 'skill' ? 'Skill' : t('业务规则', 'Rule')} · ${x.id}`) + p(x.body) +
    board.trials.filter(tr => tr.skill_id === x.id && tr.version === x.version).map(tr => small(`${t('复跑', 'Trial')} · ${tr.sample} · ${status(run(tr.run_id)?.status)}`)).join(' '),
    x.status === 'candidate'
      ? [x.kind === 'skill' ? button(t('记录独立复跑', 'Log Trial'), 'trial', x.id, String(x.version)) : '', button(t('确认发布', 'Publish'), 'publish', x.id, String(x.version))].join('')
      : x.status === 'published'
        ? button(t('修订', 'Revise'), 'editMemory', x.id, String(x.version)) + button(t('停用', 'Retire'), 'retire', x.id, String(x.version))
        : '')).join('') || empty(t('先提出一条规则或 Skill，再按证据确认。', 'Propose a project rule or skill, verify it, and publish it here.')),
    button(t('新增规则', 'New Rule'), 'memory', '', 'rule') + button(t('提议 Skill', 'Propose Skill'), 'memory', '', 'skill'))
}

function studioPage() {
  const emp = office.employees.find(x => x.id === person)
  const r = office.roles.find(ro => ro.id === emp?.role_id)
  const empMems = emp ? (office.employeeMemories ?? []).filter(m => m.employee_id === emp.id) : []
  const empJobs = emp ? (office.proactiveJobs ?? []).filter(j => j.employee_id === emp.id) : []
  const empStats = emp ? ((office.employeeStats ?? {})[emp.id] ?? {}) : {}
  const empLive = emp ? ((office.presence ?? {})[emp.id]?.activity || '') : ''
  const briefingJob = (office.proactiveJobs ?? []).find(j => j.kind === 'studio_briefing')
  const isGlobal = ['queue', 'search'].includes(page)
  const admin = ['roles', 'employees', 'settings'].includes(page)
  const name = emp?.name || (isGlobal ? getWorkspacePageTitle(page) : admin ? t('团队与配置', 'Team & Settings') : t('总台对话', 'Studio Lobby'))
  const topTabs = emp
    ? [['dm', t('消息', 'Messages')], ['profile', `${t('成长履历', 'Dossier')}${empMems.length ? ' · ' + empMems.length : ''}`]]
    : admin
      ? [['roles', t('岗位与模型', 'Roles & Models')], ['employees', t('专家名册', 'Roster')], ['settings', t('插件与环境', 'MCP & Environment')]]
      : isGlobal ? [] : [['company', t('消息', 'Lobby')], ['portfolio', t('项目', 'Projects')]]
  const nav = emp
    ? topTabs.map(([k, lbl]) => `<button type="button" data-person="${e(person)}" data-member-tab="${k}" role="tab" aria-selected="${k === page}" aria-pressed="${k === page}">${lbl}</button>`).join('')
    : tabs(topTabs, page)
  const empSub = emp ? [r.title, r.bound_model ?? r.model, empLive || (empMems.length ? t(`已掌握 ${empMems.length} 条个人记忆`, `${empMems.length} saved memories`) : t('可教她记住你的偏好', 'Teach cross-project preferences'))].join(' · ') : office.company.name
  const cmdkTopBtn = `<button type="button" class="ghost dsh-cmdk-btn" data-open-cmdk="1" title="${t('快捷搜索与命令 (⌘K)', 'Command Palette (⌘K)')}">${dsIcon('search', 13)}<span>⌘K</span></button>`
  const headerTools = cmdkTopBtn + (admin
    ? button(t('工作室名称', 'Rename Workspace'), 'companyName')
    : emp
      ? button(t('＋ 主动巡检', '+ Proactive Watch'), 'companyProactiveJob', emp.id) + button(t('＋ 教一条记忆', '+ Teach Memory'), 'companyEmployeeMemory', emp.id)
      : (page === 'company' && briefingJob ? `<button type="button" class="ghost" data-quick-action="companyRunProactiveJob" data-id="${e(briefingJob.id)}">${dsIcon('zap', 13)}<span>${t('巡检简报', 'Briefing')}</span></button>` : ''))
  header({
    name,
    sub: empSub,
    icon: emp ? avatarMark(emp.name) : isGlobal ? t('设', 'S') : t('总', 'L'),
    tint: emp?.role_id,
    tools: headerTools,
    tabs: page === 'company' && !emp ? '' : nav,
    minimal: page === 'company' && !emp,
  })

  if (page === 'profile') {
    const assigned = office.assignments.filter(a => a.employee_id === emp.id)
    const kindMeta = {
      preference: [t('老板偏好', 'Preference'), 'p0'],
      lesson: [t('踩坑教训', 'Lesson'), 'must'],
      skill: [t('拿手手艺', 'Strength'), 'opt'],
      style: [t('审美与风格', 'Aesthetic'), 'defer'],
    }
    const specChips = emp.specialty ? `<div class="chips">${String(emp.specialty).split(/[、,，/]+/).filter(Boolean).map(s => tag(s.trim())).join('')}</div>` : ''
    const personaQuote = emp.persona
      ? `<blockquote class="dossier-persona">${e(emp.persona)}</blockquote>`
      : small(t('尚未设定个人流派与沟通风格，点右上角「编辑人设与档案」即可定制她跨项目的审美品位与表达口吻。', 'No persona configured yet. Click Edit Profile to customize cross-project tone and design taste.'))
    const kpiStrip = `<div class="dossier-stats">
      <div class="dossier-stat"><small>${t('参与项目', 'Projects')}</small><strong>${empStats.projectsCount ?? assigned.length}</strong></div>
      <div class="dossier-stat"><small>${t('分析 / 交付', 'Deliveries')}</small><strong>${(empStats.analysesCount ?? 0) + (empStats.runsAccepted ?? 0)}</strong></div>
      <div class="dossier-stat"><small>${t('评审 / 拦高危', 'Reviews / Caught')}</small><strong>${empStats.reviewsCount ?? 0} · ${empStats.highFindingsCount ?? 0} ${t('高危', 'High')}</strong></div>
      <div class="dossier-stat"><small>${t('跨项目记忆', 'Memories')}</small><strong>${empMems.length}</strong></div>
    </div>`
    const activeMems = empMems.filter(m => m.status !== 'suggested')
    const suggestedMems = empMems.filter(m => m.status === 'suggested')
    const empKnowledge = (office.employeeKnowledge ?? []).filter(k => k.employee_id === emp.id)
    const ownerPrefsCount = (office.ownerPreferences ?? []).length
    const curLevel = emp.autonomy_level || 'partner'
    const curWeb = emp.web_access !== 0
    let curMcpIds = ['*']
    try { const parsed = JSON.parse(String(emp.allowed_mcp_ids || '["*"]')); if (Array.isArray(parsed)) curMcpIds = parsed } catch {}
    const mcpScopeText = curMcpIds.includes('*')
      ? t('全部已启用 MCP', 'All Enabled MCPs')
      : (!curMcpIds.length ? t('禁用外部 MCP', 'Disabled') : curMcpIds.map(mid => (office.mcpServers ?? []).find(s => s.id === mid || s.name === mid)?.name ?? mid).join(', '))
    const levelDefs = [
      ['intern', t('🛡️ L1 实习生', '🛡️ L1 Intern'), t('仅建议：写操作与私聊委派需先人工确认', 'Advisory only: writes and handoffs wait for approval')],
      ['partner', t('🤝 L2 正式搭档', '🤝 L2 Partner'), t('平衡自主：可直接执行原型/方案修订委派', 'Balanced autonomy: drafts specs & prototypes directly')],
      ['principal', t('⚡ L3 核心骨干', '⚡ L3 Principal'), t('高度自主：评审对齐可自动衔接下版修订', 'High autonomy: aligns reviews and triggers revisions')],
    ]
    const autonomyPanel = `<div class="autonomy-box">
      <div class="autonomy-levels">${levelDefs.map(([lvl, lbl, desc]) =>
        `<button type="button" class="autonomy-btn${curLevel === lvl ? ' is-current' : ''}" data-quick-action="companyEmployeeAutonomy" data-id="${e(emp.id)}" data-extra="${lvl}"><strong>${lbl}</strong><small>${desc}</small></button>`,
      ).join('')}</div>
      <div class="autonomy-tools">
        <span>🌐 ${t('联网检索权限：', 'Web Search: ')}<b>${curWeb ? t('已开启', 'Enabled') : t('已关闭（离线）', 'Offline')}</b></span>
        <button type="button" class="secondary" data-quick-action="companyEmployeeWebAccess" data-id="${e(emp.id)}" data-extra="${curWeb ? '0' : '1'}">${curWeb ? t('关闭联网', 'Disable Web') : t('开启联网', 'Enable Web')}</button>
        <span>🔌 ${t('MCP 工具范围：', 'MCP Scope: ')}<b>${e(mcpScopeText)}</b></span>
        ${button(t('调整 MCP 范围', 'Edit MCP Scope'), 'companyEmployee', emp.id)}
      </div>
    </div>`
    const knowLabels = {
      playbook: [t('岗位手册', 'Playbook'), 'p0'],
      reference: [t('专属规范', 'Reference'), 'must'],
      checklist: [t('自检清单', 'Checklist'), 'opt'],
      glossary: [t('业务词表', 'Glossary'), 'defer'],
    }
    const knowRows = empKnowledge.map(k => {
      const [kl, kc] = knowLabels[k.kind] ?? [k.kind, 'defer']
      return item(k.title, `<span class="md-pill ${kc}">${e(kl)}</span>${small(` · ${t(`仅 ${emp.name} 私有加载`, `Private to ${emp.name}`)} · ${k.enabled ? t('已启用', 'Active') : t('已停用', 'Disabled')}`)}${p(k.content.length > 260 ? k.content.slice(0, 260) + '…' : k.content)}`,
        `<button type="button" class="secondary" data-quick-action="companyDeleteEmployeeKnowledge" data-id="${e(k.id)}">${t('删除', 'Delete')}</button>`)
    }).join('')
    const suggestedRows = suggestedMems.map(m => {
      const srcProj = m.source_project_id ? projects.find(pr => pr.projectId === m.source_project_id)?.name ?? m.source_project_id : ''
      return `<article class="item mem-suggested"><div class="heading"><h3>💡 ${e(m.title)}</h3><div class="row"><button type="button" class="sm-primary" data-quick-action="companyConfirmEmployeeMemory" data-id="${e(m.id)}">${t('✓ 确认记住', '✓ Save Memory')}</button><button type="button" class="secondary" data-quick-action="companyDeleteEmployeeMemory" data-id="${e(m.id)}">${t('忽略', 'Dismiss')}</button></div></div><span class="md-pill opt">${t('待确认自省', 'Pending Reflection')}</span>${srcProj ? small(` · ${t('来自项目：', 'From: ')}${srcProj}`) : ''}${p(m.body)}</article>`
    }).join('')
    const memRows = activeMems.map(m => {
      const [kLabel, kCls] = kindMeta[m.kind] ?? [m.kind, 'defer']
      const srcProj = m.source_project_id ? projects.find(pr => pr.projectId === m.source_project_id)?.name ?? m.source_project_id : ''
      return item(`${m.pinned ? '📌 ' : ''}${m.title}`, `<span class="md-pill ${kCls}">${e(kLabel)}</span>${srcProj ? small(` · ${t('来自项目：', 'Project: ')}${srcProj}`) : small(` · ${t('跨项目生效', 'Cross-Project')}`)}${p(m.body)}`,
        `<button type="button" class="secondary" data-quick-action="companyPromoteMemoryToOwner" data-id="${e(m.id)}">${t('↗ 升为全员偏好', '↗ Promote Global')}</button>` +
        `<button type="button" class="secondary" data-quick-action="companyDeleteEmployeeMemory" data-id="${e(m.id)}">${t('遗忘', 'Forget')}</button>`)
    }).join('')
    const ownerSyncNote = ownerPrefsCount ? small(` · 👑 ${t(`已自动继承 ${ownerPrefsCount} 条老板全局偏好`, `Inherits ${ownerPrefsCount} global owner rules`)}`) : ''
    const jobKindLabels = {
      studio_briefing: t('总群简报', 'Briefing'),
      competitor_watch: t('联网竞品巡检', 'Competitor Watch'),
      blocker_nudge: t('卡点提醒', 'Blocker Check'),
      custom_watch: t('自定义巡检', 'Custom Watch'),
    }
    const jobStatusLabels = { idle: t('待触发', 'Idle'), running: t('巡检中…', 'Running…'), done: t('已巡检', 'Completed'), failed: t('上次失败', 'Failed') }
    const jobRows = empJobs.map(j => {
      const freq = j.interval_minutes >= 10080 ? t('每周', 'Weekly') : j.interval_minutes >= 1440 ? t(`每 ${Math.round(j.interval_minutes / 1440)} 天`, `Every ${Math.round(j.interval_minutes / 1440)}d`) : j.interval_minutes >= 60 ? t(`每 ${Math.round(j.interval_minutes / 60)} 小时`, `Every ${Math.round(j.interval_minutes / 60)}h`) : t(`每 ${j.interval_minutes} 分钟`, `Every ${j.interval_minutes}m`)
      return item(j.title, tag(jobKindLabels[j.kind] ?? j.kind) + ' ' + tag(jobStatusLabels[j.last_status] ?? j.last_status) + small(` · ${freq}${j.last_run_at ? ' · ' + j.last_run_at : ''}`) + (j.last_summary ? p(j.last_summary) : p(j.prompt)),
        `<button type="button" class="sm-primary" data-quick-action="companyRunProactiveJob" data-id="${e(j.id)}">${t('▶ 立即巡检', '▶ Run Now')}</button>` +
        `<button type="button" class="secondary" data-quick-action="companyDeleteProactiveJob" data-id="${e(j.id)}">${t('删除', 'Delete')}</button>`)
    }).join('')
    const empProtos = (office.prototypes ?? []).filter(pr => pr.employee_id === emp.id)
    const protoRows = empProtos.map(pr => {
      const isArch = pr.theme_id === 'arch-panorama'
      return item(pr.title, tag(isArch ? t('商业级全景架构图', 'Architecture Panorama') : pr.theme_id) + small(` · ${Math.round((pr.html_len ?? 0) / 1024 * 10) / 10} KB · ${pr.created_at}`) + (pr.summary ? p(pr.summary) : ''),
        `<button type="button" class="sm-primary" data-open-prototype="${e(pr.id)}" data-extra="${e(pr.title)}">${isArch ? t('🏛️ 打开钻取', 'Inspect') : t('🎨 打开试玩', 'Play Prototype')}</button>`)
    }).join('')
    return block(`${emp.name} · ${t('个人职业履历', 'Career Dossier')}`,
      tag(r.title) + small(` · ${r.bound_model ?? r.model} · ${t('并发', 'Conc.')} ${emp.concurrency}`) + ownerSyncNote + specChips + personaQuote + kpiStrip + p(r.instructions),
      button(t('编辑人设与档案', 'Edit Profile'), 'companyEmployee', emp.id)) +
      block(t('信任与自主等级 · 专属工具权限（Trust / Autonomy & Tool Scope）', 'Trust, Autonomy & Tool Permissions'), autonomyPanel) +
      (empProtos.length ? block(t(`已交付可交互原型与架构全景图（${empProtos.length} 份）`, `Delivered Prototypes & Blueprints (${empProtos.length})`), protoRows) : '') +
      (suggestedMems.length ? block(t(`💡 待确认的隐式自省教训（${suggestedMems.length} 条）`, `Pending Reflections (${suggestedMems.length})`), suggestedRows) : '') +
      block(t(`📚 专属私有知识库与 SOP 手册（${empKnowledge.length} 篇）`, `Private Role SOPs & Playbooks (${empKnowledge.length})`),
        knowRows || empty(t(`尚未为 ${emp.name} 挂载专属知识手册。`, `No private SOP playbooks loaded for ${emp.name} yet.`)), button(t('＋ 添加专属知识', '+ Add SOP'), 'companyEmployeeKnowledge', emp.id)) +
      block(t(`跨项目个人记忆手账（${activeMems.length} 条）`, `Cross-Project Agent Memories (${activeMems.length})`),
        memRows || empty(t(`还没有沉淀个人记忆。`, `No saved memories yet. Say "Remember: ..." in chat to save preferences automatically.`)), button(t('＋ 教她一条记忆', '+ Teach Memory'), 'companyEmployeeMemory', emp.id)) +
      block(t(`主动巡检与定时任务（${empJobs.length} 项）`, `Proactive Watches & Scheduled Jobs (${empJobs.length})`),
        jobRows || empty(t(`尚未配置主动巡检。`, `No proactive schedules configured yet.`)), button(t('＋ 新增主动巡检', '+ Add Watch'), 'companyProactiveJob', emp.id)) +
      block(t('参与过的项目', 'Assigned Projects'), assigned.map(a => { const pr = projects.find(x => x.projectId === a.project_id); return pr ? card(t('群', 'Proj'), pr.name, `${t('派驻岗位 v', 'Assigned v')}${a.role_version}`, `data-project="${e(pr.projectId)}"`) : '' }).join('') || empty(t('尚未派驻项目。', 'No project assignments yet.')))
  }

  if (page === 'company' || page === 'dm') {
    const links = page === 'company' ? projects.map(x => card(t('群', 'Proj'), x.name, t('进入项目群', 'Open Project'), `data-project="${e(x.projectId)}"`)).join('') : ''
    const dmPromptsByRole = {
      design: [
        t('给当前项目生成一个可点击试玩的深色高对比 HTML 交互原型（含关键弹窗与 375px 适配）', 'Build an interactive HTML prototype with confirmation modals and 375px responsive layout'),
        t('记住：我偏好高对比度正文（≥4.5:1），拒绝刺眼霓虹渐变，所有价格与倒计时用等宽数字', 'Remember: enforce >=4.5:1 contrast, flat UI tokens, and tabular monospace figures'),
      ],
      product: [
        t('吸收团队评审意见升级出 PRD v2，梳理清晰首版 V1 与 V2 范围边界', 'Incorporate peer-review feedback into PRD v2 with clear V1 vs V2 boundaries'),
        t('记住：所有高并发写操作 PRD 必须写明 idempotency_key 和 409 冲突返回码', 'Remember: every write mutation in PRDs must define idempotency_key and 409 conflict codes'),
      ],
      qa: [
        t('总结你在最近评审里拦下的高危缺陷规律，列一份跨项目防雷清单并记住它', 'Summarize recurring high-severity bugs caught in recent reviews as a cross-project checklist'),
        t('记住：每次评审必须检查状态机孤岛、外部 Stub 超时重放与越权审计日志', 'Remember: audit state-machine dead ends, stub timeouts, and authorization logs every review'),
      ],
      engineering: [
        t('梳理本项目核心架构分层、关键边界降级策略与 P0/P1/P2 实施切片建议', 'Outline layered system architecture, fallback contracts, and P0/P1/P2 slice order'),
        t('记住：后端接口统一返回 { error, code } 结构，写操作先走单事务条件更新防并发问题', 'Remember: normalize API errors as { error, code } and guard writes with atomic conditional updates'),
      ],
    }
    const quickChips = page === 'dm' && emp
      ? `<div class="dm-banner">
          <div class="dm-banner-top"><strong>${e(emp.name)} · ${e(r.title)}</strong><small>${e(emp.specialty || t('已接入联网调研、项目 PRD 读取与跨项目个人记忆', 'Connected to project context, web research & cross-project memory'))}</small></div>
          <div class="dm-prompts">${(dmPromptsByRole[emp.role_id] ?? dmPromptsByRole.product).map(pr => `<button type="button" class="secondary" data-dm-prompt="${e(pr)}">${e(pr)}</button>`).join('')}</div>
        </div>`
      : ''
    const roomHtml = room.map(m => {
      const bodyStr = String(m.body ?? '')
      if (bodyStr.startsWith('__PROACTIVE__:')) {
        const senderEmp = office.employees.find(x => x.name === m.reply_name)
        return proactiveBubble(m, senderEmp?.role_id ?? emp?.role_id ?? '')
      }
      if (bodyStr.startsWith('__SUBTASK__:')) {
        const rest = bodyStr.slice('__SUBTASK__:'.length)
        const sep = rest.indexOf(':')
        const targetName = sep >= 0 ? rest.slice(0, sep) : (m.reply_name || t('专家', 'Agent'))
        const subQ = sep >= 0 ? rest.slice(sep + 1) : rest
        return `<div class="subtask-dispatch-note"><span class="hero-meta-chip is-blue">${t('协同拆单', 'Delegated')}</span> <b>@${e(targetName)}</b> <span>${e(subQ)}</span></div>` + replyBubble(m)
      }
      return bubble(t('我', 'You'), t('负责人', 'Lead'), m.created_at, m.body, '', true) + replyBubble(m)
    }).join('')

    if (page === 'company' && !emp) {
      const roleOrder = ['product', 'design', 'qa', 'engineering', 'ops']
      const sortedEmps = [...(office.employees ?? [])].sort((a, b) => {
        const ai = roleOrder.indexOf(a.role_id)
        const bi = roleOrder.indexOf(b.role_id)
        return (ai >= 0 ? ai : 99) - (bi >= 0 ? bi : 99) || String(a.name).localeCompare(String(b.name))
      })
      const autonomyLabel = lvl => lvl === 'principal' ? t('L3 核心骨干', 'L3 Principal') : lvl === 'intern' ? t('L1 实习生', 'L1 Intern') : t('L2 正式搭档', 'L2 Partner')
      const squadCardsHtml = sortedEmps.length
        ? `<div class="dsh-lobby-agents">${sortedEmps.map(memberEmp => {
            const empRole = (office.roles ?? []).find(ro => ro.id === memberEmp.role_id)
            const empSt = (office.employeeStats ?? {})[memberEmp.id] ?? {}
            const memCount = (office.employeeMemories ?? []).filter(m => m.employee_id === memberEmp.id && m.status !== 'suggested').length
            const sopCount = (office.employeeKnowledge ?? []).filter(k => k.employee_id === memberEmp.id && Number(k.enabled ?? 1) !== 0).length
            const highCount = Number(empSt.highFindingsCount ?? 0)
            const modelStr = String(empRole?.bound_model ?? empRole?.model ?? '').replace(/^(?:models\/|anthropic\/|openai\/)/, '')
            const tierTag = String(empRole?.bound_tier || '').toLowerCase() === 'reasoning' || /(pro|opus|sonnet|reasoner)/i.test(modelStr) ? 'L3' : 'L1'
            const liveTxt = String((office.presence ?? {})[memberEmp.id]?.activity || '')
            return `<article class="dsh-lobby-agent-card${liveTxt ? ' is-live' : ''}">
              <div class="dsh-lobby-agent-head">
                <div class="dsh-lobby-agent-who">
                  <span class="sm-avatar av-${e(memberEmp.role_id)}">${e(avatarMark(memberEmp.name))}</span>
                  <div>
                    <div class="dsh-lobby-agent-title"><b>${e(memberEmp.name)}</b><span>${e(empRole?.title ?? memberEmp.role_id)}</span></div>
                    <small class="ds-num">${e(modelStr || t('待绑定模型', 'Model Unbound'))} · ${e(tierTag)}</small>
                  </div>
                </div>
                <span class="hero-meta-chip ${memberEmp.autonomy_level === 'principal' ? 'is-ok' : ''}">${e(autonomyLabel(memberEmp.autonomy_level))}</span>
              </div>
              <p class="dsh-lobby-agent-spec">${e(memberEmp.specialty || t('专属智能体成员', 'Dedicated Studio Specialist'))}</p>
              <div class="dsh-lobby-agent-chips ds-num">
                <span class="hero-meta-chip"><span>${t('记忆', 'Memories')}</span> <b>${memCount}</b></span>
                <span class="hero-meta-chip"><span>${t('私有 SOP', 'SOPs')}</span> <b>${sopCount}</b></span>
                ${highCount > 0 ? `<span class="hero-meta-chip is-warn"><span>${t('高危拦截', 'Caught')}</span> <b>${highCount}</b></span>` : ''}
              </div>
              <div class="dsh-lobby-agent-foot">
                <button type="button" class="secondary" data-person="${e(memberEmp.id)}" data-member-tab="profile">${t('成长履历', 'Dossier')}</button>
                <button type="button" class="ghost" data-dm-prompt="@${e(memberEmp.name)} ">${t('@TA 协同', '@Ping')}</button>
              </div>
            </article>`
          }).join('')}</div>`
        : ''
      const compactSquadStrip = sortedEmps.length
        ? `<div class="dsh-lobby-agents-inline">${sortedEmps.map(memberEmp => {
            const empRole = (office.roles ?? []).find(ro => ro.id === memberEmp.role_id)
            const memCount = (office.employeeMemories ?? []).filter(m => m.employee_id === memberEmp.id && m.status !== 'suggested').length
            const sopCount = (office.employeeKnowledge ?? []).filter(k => k.employee_id === memberEmp.id && Number(k.enabled ?? 1) !== 0).length
            return `<button type="button" class="dsh-ctx-chip is-proj" data-person="${e(memberEmp.id)}" data-member-tab="profile" title="${e(memberEmp.specialty || '')}">
              <span class="sm-avatar av-${e(memberEmp.role_id)}">${e(avatarMark(memberEmp.name))}</span>
              <b>${e(memberEmp.name)}</b>
              <span>${e(empRole?.title ?? memberEmp.role_id)}</span>
              <span class="ds-num">${memCount}/${sopCount}</span>
            </button>`
          }).join('')}</div>`
        : ''
      const heroContexts = `<div class="dsh-hero-contexts">
        <button type="button" class="dsh-ctx-chip" data-form="studioCreate">${dsIcon('folder', 14)}<span>${e(office.company?.name || t('默认工作区', 'Default Studio'))}</span>${dsIcon('chevronDown', 12)}</button>
        <button type="button" class="dsh-ctx-chip" data-page="employees">${dsIcon('bot', 14)}<span>${(office.employees ?? []).length || 5} ${t('位专家协同', 'Specialists')}</span>${dsIcon('chevronDown', 12)}</button>
        ${projects.length ? `<button type="button" class="dsh-ctx-chip is-proj" data-open-3d-office="${e(projects[0].projectId)}">${dsIcon('grid', 13)}<span>${t('3D 办公室', '3D Office')}</span></button>` : ''}
        ${projects.slice(0, 3).map(pr => `<button type="button" class="dsh-ctx-chip is-proj" data-project="${e(pr.projectId)}">${dsIcon('layers', 13)}<span>${e(pr.name)}</span></button>`).join('')}
      </div>`
      const starterPrompts = [
        t('构建一套高可靠企业级订单与售后协同工作台，先做多维需求澄清与竞品拆解', 'Design a reliable enterprise order & support workbench starting with Gate 0 scope clarification'),
        t('@Maya 盘点当前工作室项目的 PRD 与架构边界，给出下一波次演进优先级建议', '@Maya Audit current PRD & architecture boundaries and prioritize the next delivery wave'),
        t('记住：所有新项目统一采用克制无套娃卡片设计，写操作强制配备幂等键与乐观版本锁', 'Remember: use flat Linear-style cards without nesting and enforce idempotency keys on writes'),
      ]
      const onboardingHtml = renderFirstRunOnboarding()
      if (!room.length) {
        return `<div class="dsh-hero-stage is-empty">
          <div class="dsh-hero-center">
            <div class="dsh-hero-brand">
              <span class="sm-brand is-hero" aria-hidden="true"><i></i><i></i><i></i></span>
              <h2 class="dsh-hero-title">${t('探索未至之境', 'Build Beyond Limits')}</h2>
              <span class="dsh-preview-badge">Bench Studio</span>
            </div>
            ${onboardingHtml}
            ${heroContexts}
            ${squadCardsHtml}
            ${composer(name, null, office)}
            <div class="dsh-starter-pills">
              ${starterPrompts.map(sp => `<button type="button" class="dsh-starter-btn" data-dm-prompt="${e(sp)}">${e(sp)}</button>`).join('')}
            </div>
          </div>
          <div id="message-list" class="sm-thread" hidden></div>
        </div>`
      }
      return `${onboardingHtml ? `<div class="dsh-lobby-onboard">${onboardingHtml}</div>` : ''}<div class="dsh-lobby-compact">${heroContexts}${compactSquadStrip}</div><div id="message-list" class="sm-thread">${roomHtml}</div>` + composer(name, null, office)
    }

    return quickChips + `<div id="message-list" class="sm-thread">${links ? bubble(t('工作室简报', 'Studio Summary'), '', null, t(`当前有 ${projects.length} 个项目。`, `${projects.length} active project(s).`), links) : ''}${roomHtml}${!links && !room.length ? empty(emp ? t(`点上方任意一条快捷指令，或直接发消息让${emp.name}帮你查资料、审方案、记偏好。`, `Pick a starter prompt above or message ${emp.name} directly.`) : t('在总群记录目标，或直接 @某位员工 指派工作。', 'Post a goal or @mention an agent to assign work.')) : ''}</div>` + composer(name, null, office)
  }

  if (page === 'settings') return officeUI.osAndMcpBlock(office) + block(t('本机工作室', 'Local Workspaces'), studios.map(s => card(t('设置', 'Config'), s.name, t('岗位、模型连接、执行器与 Skill', 'Roles, LLM models, executors & skills'), `data-config-studio="${e(s.id)}"`)).join(''))
  if (page === 'queue') {
    const cards = studios.flatMap(s => s.projects.filter(pr => pr.pending).map(pr => card(t('待审', 'Queue'), pr.name, `${s.name} · ${pr.pending} ${t('项待确认', 'pending')}`, `data-target-studio="${e(s.id)}" data-target-project="${e(pr.id)}"`)))
    return block(t('待我确认', 'Pending Reviews'), cards.join('') || empty(t('各工作室均无待办。', 'All caught up across workspaces.')))
  }
  if (page === 'search') return `<form class="row" data-submit="studioSearch"><input name="query" aria-label="${t('搜索记录', 'Search Records')}" placeholder="${t('输入项目、工单、资料或消息关键词', 'Search projects, issues, sources or messages')}" value="${e(searchTerm)}" required><button>${t('搜索', 'Search')}</button></form><div id="search-hits"></div>`
  return officeUI.view(page, office)
}

function selectOfficeMember(memberId) {
  officeSelectedMemberId = String(memberId || '')
  try {
    const raw = sessionStorage.getItem(draftKey())
    if (raw) {
      const d = JSON.parse(raw)
      if (d && typeof d === 'object') {
        d.memberId = officeSelectedMemberId
        sessionStorage.setItem(draftKey(), JSON.stringify(d))
      }
    }
  } catch { /* ignore */ }
  render()
}

function render() {
  rememberScroll()
  officeCleanup?.()
  officeCleanup = null
  officeControls = null
  sidebar({ office, studios, sid, page, selected, person })
  const view = byId('view')
  const isChat = ['chat', 'company', 'dm'].includes(page)
  const isFiles = Boolean(selected && page === 'files')
  view.className = isChat ? 'conversation' : isFiles ? 'is-files' : 'sm-panel'
  view.innerHTML = selected ? projectPage() : studioPage()
  if (isFiles && (filesState.projectId !== selected || !filesState.listing) && !filesState.loadingList) {
    ensureProjectFilesLoaded()
  }
  renderAttachTray()
  const officeCanvas = byId('bench-office-3d-canvas')
  if (officeCanvas && selected && board) {
    const sceneData = buildOfficeScene()
    if (sceneData) {
      officeCleanup = mountOffice3DCanvas({
        canvas: officeCanvas,
        sceneData,
        selectedMemberId: officeSelectedMemberId,
        lang: getUiLang(),
        onSelectMember(nextId) { selectOfficeMember(nextId) },
        onControlsReady(ctrl) { officeControls = ctrl },
      })
    }
  }
  const log = byId('message-list')
  if (log) {
    log.dataset.room = roomKey()
    log.scrollTop = positions.get(roomKey()) ?? log.scrollHeight
    const form = view.querySelector('.sm-compose')
    let draft = {}
    try { draft = JSON.parse(sessionStorage.getItem(draftKey()) || '{}') } catch {}
    for (const [k, v] of Object.entries(draft)) if (form?.elements?.[k]) form.elements[k].value = v
    if (form?.elements?.kind) form.elements.kind.dispatchEvent(new Event('change', { bubbles: true }))
  }
  applyDomI18n(document.body)
}

function brief() {
  const active = board.runs.filter(x => ['running', 'queued', 'preparing', 'unknown'].includes(x.status))
  const usageText = board.usage?.totalTokens ? ` · ${t('累计', 'Total')} ${board.usage.totalSteps} ${t('步', 'steps')} / ${board.usage.totalTokens.toLocaleString()} tok` : ''
  return block(t('待你处理', 'Action Needed'), p(`${pendingCount()} ${t('项待确认', 'pending')}${usageText}`)) +
    block(t('正在处理', 'Active Runs'), active.map(r => item(task(r.task_id)?.title ?? t('运行', 'Run'), tag(r.status))).join('') || empty(t('没有活动运行。', 'No active runs.'))) +
    analysisView() +
    block(t('离开期间', 'Recent Notices'), board.notices.map(n => item(status(n.kind), p(n.body), button(t('详情', 'Details'), 'runDetails', n.run_id))).join('') || empty(t('暂无新进展。', 'No recent updates.')), board.notices.length ? button(t('标记已读', 'Mark Seen'), 'seen', String(board.notices[0].seq)) : '')
}

async function studioSearch(text) {
  const turn = generation
  const hits = await api('/api/search?' + new URLSearchParams({ q: text }))
  if (turn !== generation || page !== 'search') return
  byId('search-hits').innerHTML = hits.map(h => card(h.kind, h.title, h.projectName || office.company.name, `data-hit="${e(h.route)}" data-hit-form="${e(h.form || '')}" data-id="${e(h.id || '')}"`)).join('') || empty(t('没有符合条件的项目记录。', 'No matching workspace records found.'))
}

async function perform(action, args, commandId = crypto.randomUUID()) {
  const projectId = args.projectId ?? selected
  const submittedRoom = roomKey()
  const submissionGeneration = generation
  const result = await api('/api/action', { action, projectId, commandId, args })
  if (action === 'post' || action === 'companyMessage') sessionStorage.removeItem('draft:' + submittedRoom)
  if (submittedRoom !== roomKey() && submissionGeneration !== generation) return result
  if (action === 'studioCreate') await changeRoute('company', result.id)
  else if (action === 'companyIssue') await navigate('flow', result.projectId)
  else await refresh()
  return result
}

document.addEventListener('input', ev => {
  if (ev.target.closest('.sm-compose')) {
    sessionStorage.setItem(draftKey(), JSON.stringify(Object.fromEntries(new FormData(ev.target.form))))
  }
  if (ev.target.dataset?.filesSearch) {
    filesState.query = ev.target.value || ''
    const treeEl = byId('dsh-files-tree')
    if (treeEl && board) {
      treeEl.innerHTML = renderWorkspaceFilesTree({ board, filesState })
      applyDomI18n(treeEl)
    } else {
      render()
    }
  }
})

document.addEventListener('change', async ev => {
  const input = ev.target
  if (input.dataset?.filesRepoSelect) {
    filesState.repoId = input.value || ''
    filesState.worktreeRunId = ''
    filesState.activeFile = null
    await ensureProjectFilesLoaded(true)
    return
  }
  if (input.dataset?.filesWorktreeSelect) {
    filesState.worktreeRunId = input.value || ''
    filesState.activeFile = null
    filesState.diffRunId = filesState.worktreeRunId
    await ensureProjectFilesLoaded(true)
    if (filesState.filter === 'diff') await loadProjectGitDiff({ runId: filesState.worktreeRunId })
    return
  }
  if (input.id === 'dsh-file-picker') {
    const picked = Array.from(input.files || []).slice(0, 4)
    input.value = ''
    if (!picked.length) return
    const loaded = []
    for (const f of picked) {
      if (f.size > 180 * 1024) {
        announce(t(`文件 ${f.name} 超过 180 KB，暂不支持直接上传文本导入`, `File ${f.name} exceeds 180 KB text import limit`), 'warn')
        continue
      }
      const content = await f.text()
      if (!content.trim()) continue
      loaded.push({ name: f.name, size: f.size, content })
    }
    if (!loaded.length) return
    if (fileUploadTargetMode === 'source' && selected) {
      for (const f of loaded) await perform('addBriefSource', { category: 'upload', label: f.name, body: f.content })
      announce(t(`已上传并授权 ${loaded.length} 个本机文件至项目资料库：${loaded.map(x => x.name).join('、')}`, `Uploaded & authorized ${loaded.length} source file(s): ${loaded.map(x => x.name).join(', ')}`), 'success')
      await refresh()
      return
    }
    pendingChatAttachments = [...pendingChatAttachments, ...loaded].slice(0, 4)
    renderAttachTray()
    const box = byId('compose')
    if (box && !box.value.trim()) {
      box.value = t(`请基于我附带的本机文件（${loaded.map(x => x.name).join('、')}）分析并给出下一步建议。`, `Analyze the attached files (${loaded.map(x => x.name).join(', ')}) and recommend next steps.`)
      box.focus()
    }
    announce(t(`已添加 ${loaded.length} 个本地附件，发送消息时自动附带`, `Attached ${loaded.length} local file(s) to message`))
    return
  }
  if (input.closest('.arch-opt-grid') && input.type === 'radio') {
    input.closest('.arch-opt-grid').querySelectorAll('.arch-opt').forEach(el => el.classList.remove('is-picked'))
    input.closest('.arch-opt')?.classList.add('is-picked')
    return
  }
  if (input.closest('.prd-opt-list') && input.type === 'radio') {
    input.closest('.prd-opt-list').querySelectorAll('.prd-opt').forEach(el => el.classList.remove('is-selected'))
    input.closest('.prd-opt')?.classList.add('is-selected')
    return
  }
  if (input.closest('.composer') && input.name === 'kind') {
    const titleEl = input.form.elements.title
    titleEl.hidden = input.value === 'note'
    titleEl.required = input.value !== 'note'
  }
})

document.addEventListener('click', async event => {
  const clickedMore = event.target.closest?.('details.dsh-more-menu, details.dsh-plus-menu')
  document.querySelectorAll('details.dsh-more-menu[open], details.dsh-plus-menu[open]').forEach(el => {
    if (el !== clickedMore || event.target.closest?.('.dsh-menu-item')) el.open = false
  })
  const mfNode = event.target.closest?.('[data-open-journey]')
  if (mfNode) {
    const idx = mfNode.getAttribute('data-open-journey')
    const boardEl = mfNode.closest('[data-diagram-board]') || document
    const targetAcc = boardEl.querySelector(`details[data-journey-acc="${CSS.escape(idx)}"]`)
    if (targetAcc) {
      boardEl.querySelectorAll('details[data-journey-acc]').forEach(el => {
        el.open = el === targetAcc
        el.classList.toggle('is-highlight', el === targetAcc)
      })
      targetAcc.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
    return
  }
  const scrNode = event.target.closest?.('[data-open-screen]')
  if (scrNode) {
    const idx = scrNode.getAttribute('data-open-screen')
    const boardEl = scrNode.closest('[data-diagram-board]') || document
    const targetAcc = boardEl.querySelector(`details[data-screen-acc="${CSS.escape(idx)}"]`)
    if (targetAcc) {
      boardEl.querySelectorAll('details[data-screen-acc]').forEach(el => {
        el.open = el === targetAcc
        el.classList.toggle('is-highlight', el === targetAcc)
      })
      targetAcc.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
    return
  }
  const archNodeEl = event.target.closest?.('[data-arch-node]')
  if (archNodeEl) {
    const nid = archNodeEl.getAttribute('data-arch-node')
    archSelectedNodeId = archSelectedNodeId === nid ? null : nid
    render()
    return
  }
  const btn = event.target.closest('button')
  if (!btn) return
  try {
    if (btn.dataset.action === 'close') return dialog.close()
    if (btn.dataset.toggleSidebar) {
      const root = byId('studio-messenger')
      if (root) {
        const collapsed = root.classList.toggle('is-sidebar-collapsed')
        try { localStorage.setItem('bench_sidebar_collapsed', collapsed ? '1' : '0') } catch {}
      }
      return
    }
    const data = btn.dataset
    if (data.pane) return setPane(data.pane)
    if (data.studio) return await changeRoute(sessionStorage.getItem(routeKey(data.studio)) || 'company', data.studio)
    if (data.configStudio) return await changeRoute('roles', data.configStudio)
    if (data.targetStudio) return await changeRoute('project/' + data.targetProject + '/approvals', data.targetStudio)
    if (data.person) return await changeRoute('member/' + data.person + '/' + (data.memberTab || 'dm'))
    if (data.hit) {
      await changeRoute(data.hit)
      if (data.hitForm) await actionForm(data.hitForm, data.id, '')
      return
    }
    if (data.step1Sub) {
      activeStep1Sub = data.step1Sub
      if (data.planStage !== undefined) activePlanStage = Number(data.planStage)
      render()
      return
    }
    if (data.lifecycleJump) {
      const target = data.lifecycleJump
      if (['1', '2', '3'].includes(target)) {
        activePlanStage = Number(target)
        if (page !== 'flow') return await navigate('flow', selected)
        render()
        return
      }
      if (target === 'build') return await navigate('runs', selected)
      if (target === 'files') {
        if (page !== 'files') await navigate('files', selected)
        await ensureProjectFilesLoaded()
        return
      }
    }
    if (data.openCmdk) { await openCommandPalette('all'); return }
    if (data.cmdkIdx !== undefined) { const it = cmdkState.items[Number(data.cmdkIdx)]; if (it) await runCommandPaletteItem(it); return }
    if (data.openRunDiff) {
      filesState.filter = 'diff'
      if (page !== 'files') await navigate('files', selected)
      await ensureProjectFilesLoaded()
      await loadProjectGitDiff({ runId: data.openRunDiff, baseRef: '', headRef: '' })
      return
    }
    if (data.openProjectDiff) {
      filesState.filter = 'diff'
      if (page !== 'files') await navigate('files', selected)
      await ensureProjectFilesLoaded()
      await loadProjectGitDiff({ runId: '', baseRef: '', headRef: '' })
      return
    }
    if (data.selectDiff) { filesState.activeDiffPath = data.selectDiff; render(); return }
    if (data.diffLatestCommit) { await loadProjectGitDiff({ runId: '', baseRef: 'HEAD~1', headRef: 'HEAD' }); return }
    if (data.diffResetWorktree) { await loadProjectGitDiff({ runId: '', baseRef: '', headRef: '' }); return }
    if (data.openFile) {
      filesState.filter = 'all'
      if (page !== 'files') await navigate('files', selected)
      await ensureProjectFilesLoaded()
      await openWorkspaceFileInViewer(data.openFile)
      return
    }
    if (data.selectFile) { if (filesState.filter === 'diff') filesState.filter = 'all'; await openWorkspaceFileInViewer(data.selectFile); return }
    if (data.selectArtifact) { filesState.activeFile = null; filesState.error = ''; filesState.activeArtifact = { stage_id: data.selectArtifact, issue_id: data.artifactIssue || '' }; render(); return }
    if (data.fileMdMode) { filesState.mdMode = data.fileMdMode; render(); return }
    if (data.filesFilter) {
      filesState.filter = data.filesFilter
      if (data.filesFilter === 'diff') { await loadProjectGitDiff({ runId: '', baseRef: '', headRef: '' }); return }
      render()
      return
    }
    if (data.filesRefresh) {
      if (filesState.filter === 'diff') {
        await loadProjectGitDiff({})
        announce(t('已刷新 Git 变更 Diff', 'Refreshed Git diff'))
        return
      }
      await ensureProjectFilesLoaded(true)
      announce(t('已刷新项目文件树', 'Refreshed workspace file tree'))
      return
    }
    if (data.copyPath) {
      try { await navigator.clipboard.writeText(data.copyPath); announce(t(`已复制路径：${data.copyPath}`, `Copied path: ${data.copyPath}`)) }
      catch { announce(t(`路径：${data.copyPath}`, `Path: ${data.copyPath}`)) }
      return
    }
    if (data.hostOpen !== undefined) {
      const mode = data.openMode || 'reveal'
      const res = await perform('openProjectFile', { path: data.hostOpen, repoId: filesState.repoId || undefined, mode })
      const modeLabel = mode === 'editor' ? t('编辑器打开', 'Opened in editor') : mode === 'open' ? t('本机程序打开', 'Opened with default app') : t('Finder 中定位', 'Revealed in Finder')
      announce(`${modeLabel}: ${res.path || res.absPath}`)
      return
    }
    if (data.triggerFileUpload) { fileUploadTargetMode = data.triggerFileUpload; byId('dsh-file-picker')?.click(); return }
    if (data.removeAttach !== undefined) { pendingChatAttachments.splice(Number(data.removeAttach), 1); renderAttachTray(); return }
    if (data.step3Sub) { activeStep3Sub = data.step3Sub; if (data.planStage !== undefined) activePlanStage = Number(data.planStage); render(); return }
    if (data.sliceMode) { buildSliceMode = data.sliceMode; render(); return }
    if (data.toggleRealOnly) {
      enforceRealLLM = !enforceRealLLM
      announce(enforceRealLLM ? t('🛡️ 已开启「强制真实调用」保护：自动拦截任何本地回环 / Mock 测试端点', 'Real-LLM Guard ON: blocks loopback/mock provider endpoints') : t('已关闭「强制真实调用」限制', 'Real-LLM Guard disabled'))
      render()
      return
    }
    if (data.archView) { archViewMode = data.archView; render(); return }
    if (data.archPath) { archPathFilter = archPathFilter === data.archPath ? null : data.archPath; archFaultNodeId = null; render(); return }
    if (data.archToggle) {
      if (data.archToggle === 'latency') archShowLatency = !archShowLatency
      else if (data.archToggle === 'diff') archShowDiff = !archShowDiff
      render()
      return
    }
    if (data.archFault !== undefined) { archFaultNodeId = data.archFault || null; if (archFaultNodeId) archPathFilter = null; render(); return }
    if (data.archSelect !== undefined) { archSelectedNodeId = data.archSelect || null; render(); return }
    if (data.archReset) { archPathFilter = null; archSelectedNodeId = null; archFaultNodeId = null; archShowDiff = false; render(); return }
    if (data.archExport && lastArchExportCtx) {
      const fmt = data.archExport
      const ctx = lastArchExportCtx
      const slug = String(ctx.projectId || 'project').replace(/[^a-zA-Z0-9_-]/g, '-')
      const triggerDownload = (filename, content, mime) => {
        const blob = new Blob([content], { type: mime })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      if (fmt === 'svg') {
        const svgEl = byId('arch-master-svg')
        if (!svgEl) return
        const clone = svgEl.cloneNode(true)
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
        const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style')
        styleEl.textContent = '.af-lane{font:700 12px -apple-system,sans-serif;fill:#0f172a}.af-lanesub{font:10.5px -apple-system,sans-serif;fill:#64748b}.af-title{font:700 12px -apple-system,sans-serif;fill:#0f172a}.af-sub{font:10.5px -apple-system,sans-serif;fill:#475569}.af-tag{font:700 10.5px -apple-system,sans-serif;fill:#1d4ed8}.af-tag-inv{font:700 10.5px -apple-system,sans-serif;fill:#93c5fd}.af-title-inv{font:700 12px -apple-system,sans-serif;fill:#fff}.af-sub-inv{font:10.5px -apple-system,sans-serif;fill:#cbd5e1}.af-edge-lbl{font:600 9.5px -apple-system,sans-serif;fill:#334155}.af-badge-inv{font:700 9px -apple-system,sans-serif;fill:#fff}.af-badge-blue{font:700 9px -apple-system,sans-serif;fill:#1d4ed8}.af-badge-red{font:700 9px -apple-system,sans-serif;fill:#dc2626}.af-badge-dk{font:700 9px -apple-system,sans-serif;fill:#0f172a}.is-dim{opacity:.22}'
        clone.insertBefore(styleEl, clone.firstChild)
        triggerDownload(`${slug}-architecture-flow.svg`, new XMLSerializer().serializeToString(clone), 'image/svg+xml;charset=utf-8')
        announce(t(`⬇️ 已导出高清矢量架构图：${slug}-architecture-flow.svg`, `Exported SVG diagram: ${slug}-architecture-flow.svg`), 'success')
        return
      }
      if (fmt === 'mermaid') {
        const fs = ctx.flowSpec || {}
        const qMap = new Map((ctx.questions || []).map(q => [q.key, q]))
        const mLines = ['flowchart TB']
        for (const lane of (fs.lanes || [])) {
          mLines.push(`  subgraph ${lane.id}["${String(lane.name || lane.id).replace(/"/g, "'")}"]`)
          for (const n of (fs.nodes || []).filter(x => x.lane === lane.id)) {
            const q = n.linkedQuestion ? qMap.get(n.linkedQuestion) : null
            const picked = q ? ((q.options || []).find(o => o.value === ctx.answers?.[q.key]) || (q.options || []).find(o => o.recommended) || q.options?.[0]) : null
            const lbl = `${n.title}${picked?.stackTag ? `<br/>⚡ ${picked.stackTag}` : ''}${n.latencyMs ? `<br/>⏱ ${n.latencyMs}ms` : ''}`.replace(/"/g, "'")
            mLines.push(`    ${n.id}["${lbl}"]`)
          }
          mLines.push('  end')
        }
        for (const ed of (fs.edges || [])) {
          const arrow = (ed.kind === 'fallback' || ed.kind === 'async') ? '-.->' : '-->'
          const lbl = ed.label ? `|"${String(ed.label).replace(/"/g, "'")}"|` : ''
          mLines.push(`  ${ed.from} ${arrow}${lbl} ${ed.to}`)
        }
        const mmd = mLines.join('\n')
        try { await navigator.clipboard.writeText(mmd); announce(t('📋 已复制 Mermaid 架构流程图代码到剪贴板！', 'Copied Mermaid flowchart to clipboard!'), 'success') }
        catch { triggerDownload(`${slug}-architecture-flow.mmd`, mmd, 'text/plain;charset=utf-8'); announce(t(`⬇️ 已下载 Mermaid 源码：${slug}-architecture-flow.mmd`, `Downloaded Mermaid file: ${slug}-architecture-flow.mmd`)) }
        return
      }
      if (fmt === 'json') {
        const specDoc = {
          schemaVersion: 'bench.arch.v2',
          exportedAt: new Date().toISOString(),
          projectId: ctx.projectId,
          projectName: ctx.projectName,
          lockedChoices: ctx.answers,
          masterFlow: ctx.flowSpec,
          capabilityCoverage: ctx.coverage,
        }
        triggerDownload(`${slug}-architecture-spec.json`, JSON.stringify(specDoc, null, 2), 'application/json;charset=utf-8')
        announce(t(`⬇️ 已导出机器可读架构契约：${slug}-architecture-spec.json`, `Exported architecture JSON spec: ${slug}-architecture-spec.json`), 'success')
        return
      }
    }
    if (data.permissionMode) {
      const pm = data.permissionMode
      await perform('setPermissionMode', { permissionMode: pm })
      const lbls = {
        plan: t('🔍 Plan 只读模式（拦截文件写入与 Shell）', 'Plan Read-Only Mode (writes & shell blocked)'),
        ask: t('🛡️ Ask 逐次审批模式（写文件/Shell 暂停待确认）', 'Ask Approval Mode (pauses on risky writes/shell)'),
        auto: t('⚡ Auto 自动模式（沙箱工作区内自动放行）', 'Auto Mode (auto-allows inside sandbox worktree)'),
      }
      announce(`${t('已切换运行权限模式为：', 'Permission mode: ')}${lbls[pm] || pm}`)
      return
    }
    if (data.gateMode) {
      const gm = data.gateMode
      await perform('setGateMode', { gateMode: gm })
      const lbls = {
        step_by_step: t('⏸ 逐阶段必停', 'Step-by-Step'),
        milestone: t('🛡️ 里程碑停点', 'Milestone Gates'),
        standard: t('📐 仅架构停点', 'Design Gate Only'),
        fast: t('⚡ 全自动连跑', 'Fast Auto-Run'),
      }
      announce(`${t('已切换阶段停点策略为：', 'Gate policy: ')}${lbls[gm] || gm}`)
      return
    }
    if (data.scrollTarget) { const el = byId(data.scrollTarget); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return }
    if (data.planStage !== undefined) { activePlanStage = Number(data.planStage); render(); return }
    if (data.dismissOnboarding) { try { localStorage.setItem('bench_onboarding_dismissed', '1') } catch {} render(); return }
    if (data.modelPreset) {
      const pr = MODEL_PROVIDER_PRESETS[data.modelPreset]
      const form = btn.closest('form')
      if (pr && form) {
        const setVal = (n, v) => { const el = form.querySelector(`[name="${n}"]`); if (el) el.value = v }
        setVal('name', isEn() ? (pr.nameEn || pr.name) : pr.name)
        setVal('protocol', pr.protocol)
        setVal('baseUrl', pr.baseUrl)
        setVal('credentialEnv', pr.credentialEnv)
        setVal('defaultModel', pr.defaultModel)
        const thinkEl = form.querySelector('input[name="thinking"]')
        if (thinkEl) thinkEl.checked = pr.thinking !== false
        form.querySelectorAll('[data-model-preset]').forEach(b => b.classList.toggle('is-active', b === btn))
      }
      return
    }
    if (data.page) {
      const target = data.page
      teamExpandSettings = data.expandSettings === '1'
      if (teamExpandSettings && target === 'team') teamDisplayMode = 'matrix'
      return await navigate(target, WORKSPACE_ROUTE_KEYS.includes(target) ? '' : selected)
    }
    if (data.teamMode) {
      teamDisplayMode = data.teamMode === 'matrix' ? 'matrix' : 'office'
      if (teamDisplayMode === 'office') teamExpandSettings = false
      if (page === 'floor' && teamDisplayMode === 'matrix') return await navigate('team', selected)
      render()
      return
    }
    if (data.officeSelect !== undefined) { const tid = data.officeSelect; selectOfficeMember(tid && tid === officeSelectedMemberId ? '' : tid); return }
    if (data.officeCam) { officeControls?.[data.officeCam]?.(); return }
    if (data.open3dOffice) { teamDisplayMode = 'office'; teamExpandSettings = false; return await navigate('floor', data.open3dOffice) }
    if (data.projectMention) {
      const targetName = data.projectMention.trim()
      if (selected && page !== 'chat') await navigate('chat', selected)
      const box = byId('compose')
      if (box) {
        const prefix = `@${targetName} `
        box.value = box.value && !box.value.startsWith(prefix) ? `${prefix}${box.value}` : (box.value || prefix)
        box.focus()
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }
      return
    }
    if (data.quickAction) {
      const qa = data.quickAction
      if (qa === 'startPreview') {
        announce(t('正在启动本地验收预览…', 'Starting local preview server…'))
        const res = await perform('startPreview', {})
        announce(res.url ? t(`本地验收预览已就绪：${res.url}`, `Preview running at ${res.url}`) : t('预览已启动', 'Preview started'), 'success')
        return
      }
      if (qa === 'loadDemoProject') {
        announce(t('正在初始化免 Key 交互演示项目…', 'Initializing zero-key demo workspace…'))
        const res = await perform('loadDemoProject', {})
        if (res?.projectId) await navigate('flow', res.projectId)
        announce(t('已载入 Support Copilot 演示项目（含架构沙盘、切片与 Git Diff）', 'Loaded Support Copilot demo project'), 'success')
        return
      }
      if (qa === 'stopPreview') { await perform('stopPreview', {}); announce(t('已停止本地验收预览', 'Preview stopped')); return }
      if (qa === 'syncRelease') {
        const res = await perform('syncRelease', {})
        announce(t('已同步到本地仓库：', 'Synced to local repository: ') + (res.synced ?? []).map(s => `${s.repoId}@${s.branch}`).join(', '), 'success')
        return
      }
      if (qa === 'prioritizePoolTask') { await perform('prioritizePoolTask', { id: data.id, priority: 0 }); announce(t('🔥 已将该任务提升至 P0 置顶插队', 'Task promoted to P0 front of queue'), 'success'); return }
      if (qa === 'cancelPoolTask') { await perform('cancelPoolTask', { id: data.id }); announce(t('✕ 已从角色任务池取消该排队任务', 'Canceled queued task')); return }
      if (qa === 'approveAndDispatch') {
        const res = await perform('approveAndDispatch', { id: data.id, digest: data.extra })
        announce(t(`已批准方案并自动派发 ${(res.scheduledRuns ?? []).length} 个执行任务`, `Approved proposal and dispatched ${(res.scheduledRuns ?? []).length} run(s)`), 'success')
        return
      }
      if (qa === 'launchBuildPipeline') {
        const restart = data.extra === 'restart'
        const sliceMode = (data.id === 'compact' || data.id === 'arch_topology' || data.id === 'vertical_story')
          ? data.id
          : (board?.verticalStoryPlan ? 'vertical_story' : board?.archSlicePlan ? buildSliceMode : 'compact')
        const activeGateMode = board?.pipelines?.[0]?.gate_mode || 'fast'
        const res = await perform('launchBuildPipeline', { gateMode: activeGateMode, restart, sliceMode, disallowMock: enforceRealLLM })
        await navigate('runs', selected)
        announce(t(`🚀 已启动长程开发流水线 (${res.sliceMode} · gate=${activeGateMode})`, `Launched build pipeline (${res.sliceMode} · gate=${activeGateMode})`), 'success')
        return
      }
      if (qa === 'resumeFromCheckpoint') {
        const res = await perform('resumeFromCheckpoint', { id: data.id })
        announce(t(`▶️ 已从 Git 检查点 ${(res.checkpoint || '').slice(0, 10)} 无损恢复续跑`, `Resumed from checkpoint ${(res.checkpoint || '').slice(0, 10)} (attempt ${res.attempt})`), 'success')
        return
      }
      if (qa === 'syncInfraManifest') {
        const res = await perform('syncInfraManifest', {})
        announce(t(`🔌 已生成 ${(res.bindings ?? []).length} 项双模基础设施环境契约`, `Synced ${(res.bindings ?? []).length} dual-mode infra contracts`), 'success')
        return
      }
      if (qa === 'deleteInfraBinding') { await perform('deleteInfraBinding', { envKey: data.id }); await actionForm('infraBindingsModal', '', ''); announce(t(`已移除环境变量契约 ${data.id}`, `Removed ${data.id}`)); return }
      if (qa === 'probeInfraBindings') {
        announce(t('🔍 正在执行基础设施连通性探活…', 'Probing infrastructure bindings…'))
        const res = await perform('probeInfraBindings', {})
        const reach = (res.bindings ?? []).filter(b => b.probeStatus === 'reachable').length
        const fb = (res.bindings ?? []).filter(b => b.probeStatus === 'fallback_active').length
        const bad = (res.bindings ?? []).filter(b => b.probeStatus === 'unreachable').length
        announce(t(`🔍 探活完成：连通 ${reach} · 双模降级 ${fb}${bad ? ` · 不可达 ${bad}` : ''}`, `Probe finished: ${reach} reachable · ${fb} fallback${bad ? ` · ${bad} unreachable` : ''}`))
        return
      }
      if (qa === 'hotBindAndReverifyInfra') {
        announce(t('⚡ 正在注入环境变量热重启预览并复测…', 'Hot-reloading preview and verifying contracts…'))
        const res = await perform('hotBindAndReverifyInfra', {})
        const prom = (res.promotedFeatures ?? []).length
        announce(t(`⚡ 热绑定完成：契约复测 ${res.checksOk ? '通过' : '未通过'}${prom ? ` · ${prom} 项条款已转正` : ''}`, `Hot-bind finished: checks ${res.checksOk ? 'PASSED' : 'FAILED'}${prom ? ` · ${prom} clause(s) promoted` : ''}`))
        return
      }
      if (qa === 'planProjectWaves') {
        const res = await perform('planProjectWaves', {})
        announce(t(`🌊 已生成 ${(res.waves ?? []).length} 波次渐进演进路线图`, `Planned ${(res.waves ?? []).length} evolution waves`), 'success')
        return
      }
      if (qa === 'launchNextWave') {
        const targetW = data.id ? Number(data.id) : undefined
        const activeGateMode = board?.pipelines?.[0]?.gate_mode || 'fast'
        const res = await perform('launchNextWave', { ...(targetW ? { waveNumber: targetW } : {}), gateMode: activeGateMode })
        await navigate('runs', selected)
        announce(t(`🌊 已启动 ${res.waveTitle}！`, `Launched ${res.waveTitle} (${(res.createdTasks ?? []).length} stage(s))`), 'success')
        return
      }
      if (qa === 'clearReferenceRepo') { await perform('clearReferenceRepo', {}); byId('dialog')?.close(); announce(t('已解除标杆代码仓绑定', 'Unlinked reference repository')); return }
      if (qa === 'quickApproveStageGate') {
        const res = await perform('approveStageGate', { runId: data.id, approve: true, note: 'Approved from workbench' })
        const nextCount = (res.scheduled ?? []).length
        announce(nextCount > 0 ? t(`✅ 已拍板通过，已启动下阶段（${nextCount} 任务）`, `Stage approved · ${nextCount} next task(s) scheduled`) : t('🎉 全部里程碑已完成！', 'Stage approved · All milestones complete!'), 'success')
        return
      }
      if (qa === 'alignReviews') { const res = await perform('alignReviews', { id: data.id, autoRevise: false }); announce(t(`已邀请 ${res.toMemberName || '产品经理'} 在群聊对齐方案`, `Asked ${res.toMemberName || 'PM'} to align peer review feedback in chat`)); return }
      if (qa === 'approvePlanOnly') { await perform('decideSpec', { id: data.id, digest: data.extra, approve: true }); activePlanStage = 3; announce(t('✅ 产品定盘已锁定，进入 Step 3 架构设计', 'PRD locked · Advancing to Step 3 Architecture'), 'success'); return }
      if (qa === 'deleteSource') { await perform('deleteSource', { id: data.id }); announce(t('已移除该资料', 'Removed source')); return }
      if (qa === 'viewSource') {
        const doc = await api(`/api/source?project=${encodeURIComponent(selected)}&id=${encodeURIComponent(data.id)}`)
        openDetail(`📎 ${doc.label || t('项目资料', 'Project Source')}`, `${small(`${doc.origin || ''} · ${status(doc.status)}`)}${renderMarkdown(String(doc.body || ''), { withToc: true })}`, true)
        return
      }
      if (qa === 'startClarification') { await perform('startClarification', {}); activePlanStage = 1; announce(t('🧭 已唤醒 Maya 生成 Gate 0 多维需求澄清单…', 'Maya is preparing Gate 0 clarification questions…')); return }
      if (qa === 'submitClarifyRecommended') { const res = await perform('submitClarification', { id: data.id, useRecommended: true, startPlan: true }); activePlanStage = 2; announce(t(`⚡ 已锁定 ${(res.confirmedFacts ?? []).length} 项默认决策，Maya 正在编制 PRD…`, `Locked ${(res.confirmedFacts ?? []).length} default facts; drafting PRD…`), 'success'); return }
      if (qa === 'runInteractionDesign') { const res = await perform('runInteractionDesign', {}); announce(t(`🎨 已唤醒 ${res.designerName || 'Sora'} 构建交互原型与规格…`, `${res.designerName || 'Sora'} is building the clickable prototype & UX spec…`)); return }
      if (qa === 'discoverCapabilities') { await perform('discoverCapabilities', {}); activePlanStage = 1; announce(t('🧭 已启动五维领域功能全景发现…', 'Discovering 5D domain capabilities…')); return }
      if (qa === 'deepDiveCap') { const focus = data.extra || ''; await perform('discoverCapabilities', { focus }); activePlanStage = 1; announce(t(`🔍 正在深挖「${focus.slice(0, 26)}…」`, `Analyzing gaps for "${focus.slice(0, 26)}…"`)); return }
      if (qa === 'runProductReview') { const res = await perform('runProductReview', {}); announce(t(`🎯 已召入 ${(res.specialists ?? []).join('、')} 发起产品评审`, `Started peer review with ${(res.specialists ?? []).join(', ')}`)); return }
      if (qa === 'recomposeArchitectureTeam') { const res = await perform('recomposeArchitectureTeam', {}); activePlanStage = 3; announce(t(`🔄 已重编 ${(res.specialists ?? []).length} 位架构专家`, `Recomposed ${(res.specialists ?? []).length} architecture specialists`), 'success'); return }
      if (qa === 'runRedTeamReview') { const res = await perform('runRedTeamReview', { targetKind: 'architecture' }); activePlanStage = 3; announce(t(`⚔️ 已召入 ${(res.specialists ?? []).join('、')} 发起架构生成与红队评审`, `Dispatched Ethan & ${(res.specialists ?? []).join(', ')} for SDD & blueprint`)); return }
      if (qa === 'startPipeline') { await perform('startPipeline', {}); announce(t('已启动自动规划流程', 'Pipeline started')); return }
      if (qa === 'companyFetchModels') { announce(t('正在拉取模型目录…', 'Fetching model catalog…')); const res = await perform('companyFetchModels', { id: data.id }); announce(t(`已同步 ${(res.catalog ?? []).length} 个模型`, `Synced ${(res.catalog ?? []).length} models`), 'success'); return }
      if (qa === 'companyAutoBindRoles') { const res = await perform('companyAutoBindRoles', { id: data.id }); announce(t(`已智能分配 ${(res.bindings ?? []).length} 个岗位模型`, `Bound ${(res.bindings ?? []).length} role models`), 'success'); return }
      if (qa === 'companyBenchmarkModels') { announce(t('正在校准模型探针…', 'Benchmarking provider endpoints…')); const res = await perform('companyBenchmarkModels', { id: data.id }); announce(t(`校准完成 (${Object.keys(res.tested ?? {}).length})`, `Benchmarked ${Object.keys(res.tested ?? {}).length} model(s)`), 'success'); return }
      if (qa === 'companyProbeMCP') { announce(t('正在探测 MCP 工具…', 'Probing MCP tools…')); const res = await perform('companyProbeMCP', { id: data.id }); announce(t(`已发现 ${(res.tools ?? []).length} 个 MCP 工具`, `Discovered ${(res.tools ?? []).length} MCP tools`), 'success'); return }
      if (qa === 'companyDeleteMCPServer') { await perform('companyDeleteMCPServer', { id: data.id }); announce(t('已移除 MCP 服务', 'Removed MCP server')); return }
      if (qa === 'companyDeleteEmployeeMemory') { await perform('companyDeleteEmployeeMemory', { id: data.id }); announce(t('已移除个人记忆', 'Deleted memory')); return }
      if (qa === 'companyConfirmEmployeeMemory') { await perform('companyConfirmEmployeeMemory', { id: data.id }); announce(t('已保存为长期记忆', 'Saved to permanent memory'), 'success'); return }
      if (qa === 'companyPromoteMemoryToOwner') { const res = await perform('companyPromoteMemoryToOwner', { id: data.id }); announce(t(`已升格为全局偏好「${res.title || ''}」`, `Promoted global preference "${res.title || ''}"`), 'success'); return }
      if (qa === 'companyDeleteOwnerPreference') { await perform('companyDeleteOwnerPreference', { id: data.id }); announce(t('已移除全局偏好', 'Removed global preference')); return }
      if (qa === 'companyEmployeeAutonomy') { const res = await perform('companyEmployeeAutonomy', { employeeId: data.id, autonomyLevel: data.extra }); announce(t(`已切换信任等级：${res.autonomyLevel}`, `Autonomy updated: ${res.autonomyLevel}`)); return }
      if (qa === 'companyEmployeeWebAccess') { const allow = data.extra === '1'; await perform('companyEmployeeAutonomy', { employeeId: data.id, webAccess: allow }); announce(allow ? t('已开启联网权限', 'Web search enabled') : t('已关闭联网权限', 'Web search disabled')); return }
      if (qa === 'companyDeleteEmployeeKnowledge') { await perform('companyDeleteEmployeeKnowledge', { id: data.id }); announce(t('已删除私有知识文档', 'Deleted SOP document')); return }
      if (qa === 'companyRunProactiveJob') { await perform('companyRunProactiveJob', { id: data.id }); announce(t('已触发主动巡检', 'Triggered proactive check')); return }
      if (qa === 'companyDeleteProactiveJob') { await perform('companyDeleteProactiveJob', { id: data.id }); announce(t('已删除主动巡检任务', 'Deleted watch job')); return }
      if (qa === 'openPath') { await perform('companyOpenPath', { path: data.id }); announce(t(`已打开路径：${data.id}`, `Opened path: ${data.id}`)); return }
      if (qa === 'decideToolApproval') {
        const decision = data.extra || 'approved'
        await perform('decideToolApproval', { id: data.id, decision })
        announce(decision === 'approved_session' ? t('✅ 本轮同类工具已授权免批', '✅ Session tool approval granted') : decision === 'rejected' ? t('⛔ 已拒绝工具调用', 'Tool call denied') : t('✅ 已批准本次工具执行', '✅ Tool call approved'), decision === 'rejected' ? 'neutral' : 'success')
        return
      }
      if (qa === 'rewindCheckpoint') {
        const res = await perform('rewindCheckpoint', { runId: data.extra, checkpointId: data.id })
        if (dialog.open) dialog.close()
        announce(t(`⏪ 已无损回退到 Step ${res.step} 检查点 (${res.toolName})`, `Rewound workspace to Step ${res.step} (${res.toolName})`), 'success')
        return
      }
      if (qa === 'deleteFeature') { await perform('deleteFeature', { id: data.id, issueId: data.extra || undefined }); if (dialog.open) dialog.close(); announce(t(`已删除条款 ${data.id}`, `Deleted clause ${data.id}`)); return }
    }
    if (data.infraSubmit) {
      const mode = data.infraSubmit
      const root = byId('infra-modal-root')
      const fbBox = byId('infra-modal-feedback')
      if (!root) return
      btn.disabled = true
      if (fbBox) fbBox.textContent = mode === 'hotbind' ? t('⚡ 正在加密保存、探活并热重启预览…', 'Saving encrypted env & verifying preview…') : mode === 'probe' ? t('🔍 正在测试连通性…', 'Probing connections…') : t('💾 正在保存…', 'Saving contract…')
      try {
        const items = []
        root.querySelectorAll('[data-infra-row]').forEach(rowCard => {
          const getVal = n => rowCard.querySelector(`[data-infra-field="${n}"]`)?.value ?? ''
          const getChk = n => Boolean(rowCard.querySelector(`[data-infra-field="${n}"]`)?.checked)
          const envKey = getVal('envKey').trim().toUpperCase()
          if (!envKey) return
          const secretValue = getVal('secretValue').trim()
          items.push({ envKey, category: getVal('category') || 'database', label: getVal('label') || envKey, targetEngine: getVal('targetEngine') || '', provisionMode: getVal('provisionMode') || 'adapter_fallback', requiredInProd: getChk('requiredInProd'), clearSecret: getChk('clearSecret'), ...(secretValue ? { secretValue } : {}) })
        })
        const customBox = byId('infra-custom-add')
        if (customBox) {
          const cVal = n => customBox.querySelector(`[data-custom-infra="${n}"]`)?.value?.trim() ?? ''
          const cKey = cVal('envKey').toUpperCase()
          if (cKey) {
            const cSec = cVal('secretValue')
            items.push({ envKey: cKey, category: cVal('category') || 'external_api', label: cVal('label') || cKey, targetEngine: cVal('targetEngine') || '', provisionMode: cVal('provisionMode') || 'adapter_fallback', requiredInProd: cVal('category') === 'database', ...(cSec ? { secretValue: cSec } : {}) })
          }
        }
        if (mode === 'save') {
          const res = await perform('saveInfraBindings', { items })
          await actionForm('infraBindingsModal', '', '')
          announce(t(`💾 已加密保存 ${(res.bindings ?? []).length} 项环境契约`, `Saved ${(res.bindings ?? []).length} infra contract(s)`), 'success')
        } else if (mode === 'probe') {
          const res = await perform('probeInfraBindings', { items })
          await actionForm('infraBindingsModal', '', '')
          const reach = (res.bindings ?? []).filter(b => b.probeStatus === 'reachable').length
          announce(t(`🔍 探活完成：连通 ${reach} 项`, `Probed: ${reach} reachable`))
        } else if (mode === 'hotbind') {
          const res = await perform('hotBindAndReverifyInfra', { items })
          await actionForm('infraBindingsModal', '', '')
          announce(t(`⚡ 热绑定复测：${res.checksOk ? '通过' : '未通过'}`, `Hot-bind verify: ${res.checksOk ? 'PASSED' : 'FAILED'}`))
        }
      } catch (err) {
        if (fbBox) fbBox.textContent = err.message || String(err)
        else announce(err.message || String(err), 'danger')
      } finally {
        btn.disabled = false
      }
      return
    }
    if (data.blueprintSubmit) {
      const pathInput = byId('bp-repo-path')
      const labelInput = byId('bp-repo-label')
      const vaultChk = byId('bp-ingest-vault')
      const fbBox = byId('blueprint-modal-feedback')
      const repoPath = pathInput?.value?.trim() ?? ''
      if (!repoPath) { if (fbBox) fbBox.textContent = t('请先填写本地代码仓绝对路径', 'Please enter an absolute path to the reference repository'); return }
      btn.disabled = true
      if (fbBox) fbBox.textContent = t('正在扫描标杆工程拓扑…', 'Scanning repository architecture & quality signals…')
      try {
        const res = await perform('analyzeReferenceRepo', { repoPath, ...(labelInput?.value?.trim() ? { repoLabel: labelInput.value.trim() } : {}), ingestToVault: Boolean(vaultChk?.checked) })
        await actionForm('referenceBlueprintModal', '', '')
        const bp = res.blueprint
        announce(t(`已完成 ${bp.repoName} 定标拆解（${bp.complexityTier}）`, `Analyzed ${bp.repoName} (${bp.complexityTier} · ${bp.totals.totalLines.toLocaleString()} LOC)`), 'success')
      } catch (err) {
        if (fbBox) fbBox.textContent = err.message || String(err)
        else announce(err.message || String(err), 'danger')
      } finally {
        btn.disabled = false
      }
      return
    }
    if (data.openPrototype) return openPrototypeModal(data.openPrototype, data.extra || t('交互原型', 'Prototype'))
    if (data.capId && data.capTier) { await perform('updateCapabilityTier', { capabilityId: data.capId, tier: data.capTier }); announce(t(`已更新能力分层 → ${data.capTier}`, `Updated tier -> ${data.capTier}`)); return }
    if (data.protoReload) { const frame = dialog.querySelector('.proto-frame'); if (frame) frame.src = data.protoReload + (data.protoReload.includes('?') ? '&' : '?') + '_r=' + Date.now(); return }
    if (data.protoViewport) {
      const mode = data.protoViewport
      dialog.querySelector('[data-proto-stage]')?.classList.toggle('is-mobile', mode === 'mobile')
      dialog.querySelectorAll('[data-proto-viewport]').forEach(b => { const on = b.dataset.protoViewport === mode; b.classList.toggle('is-active', on); b.classList.toggle('secondary', !on) })
      return
    }
    if (data.chatAction) {
      const ca = data.chatAction
      let payload = {}
      try { payload = data.chatPayload ? JSON.parse(data.chatPayload) : {} } catch { /* ignore */ }
      if (ca === 'open_prototype' && payload.id) return openPrototypeModal(payload.id, payload.title || t('交互原型', 'Prototype'))
      if (ca === 'open_project' && payload.projectId) return await navigate('chat', payload.projectId)
      if (ca === 'open_approvals') return await navigate('approvals', selected)
      if (ca === 'open_prd') return await actionForm('viewArtifact', '01-prd', '')
      if (ca === 'revise_proposal') {
        const pendingProp = (board?.proposals ?? []).find(pr => pr.status === 'pending')
        if (pendingProp) return await actionForm('reviseProposalForm', pendingProp.id, '')
        return await navigate('approvals', selected)
      }
      if (ca === 'start_pipeline') { await perform('startPipeline', {}); announce(t('已启动自动规划流水线', 'Started pipeline')); return }
      if (ca === 'start_preview') { announce(t('正在启动预览…', 'Starting preview…')); const res = await perform('startPreview', {}); announce(res.url ? `${t('预览已启动：', 'Preview running: ')}${res.url}` : t('预览已启动', 'Preview started'), 'success'); return }
      if (ca === 'sync_release') { const res = await perform('syncRelease', {}); announce(t('已同步到本地仓库', 'Synced to local repo'), 'success'); return }
    }
    if (data.dmPrompt) { const box = byId('compose'); if (box) { box.value = data.dmPrompt; box.focus(); box.dispatchEvent(new Event('input', { bubbles: true })) } return }
    if (data.tocTarget) { byId(data.tocTarget)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return }
    if (data.diagramTab) {
      const boardEl = btn.closest('[data-diagram-board]')
      if (boardEl) {
        const wanted = data.diagramTab
        boardEl.querySelectorAll('[data-diagram-tab]').forEach(b => { const on = b.dataset.diagramTab === wanted; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false') })
        boardEl.querySelectorAll('[data-diagram-pane]').forEach(pn => { pn.hidden = pn.dataset.diagramPane !== wanted })
      }
      return
    }
    if (data.mcpPreset) {
      const form = btn.closest('form')
      const npxTool = (office?.osInfo?.tools ?? []).find(tl => tl.name === 'npx' && tl.available)
      const npxPath = npxTool?.path || 'npx'
      const presets = {
        tavily: { name: t('Tavily 联网搜索 MCP', 'Tavily Web Search MCP'), command: npxPath, args: '-y\ntavily-mcp@latest', envKeys: 'TAVILY_API_KEY' },
        brave: { name: t('Brave 联网搜索 MCP', 'Brave Search MCP'), command: npxPath, args: '-y\n@modelcontextprotocol/server-brave-search', envKeys: 'BRAVE_API_KEY' },
        context7: { name: t('Context7 文档检索 MCP', 'Context7 Docs MCP'), command: npxPath, args: '-y\n@upstash/context7-mcp@latest', envKeys: '' },
        playwright: { name: t('Playwright 浏览器操作 MCP', 'Playwright Browser MCP'), command: npxPath, args: '-y\n@playwright/mcp@latest', envKeys: '' },
      }
      const pr = presets[data.mcpPreset]
      if (form && pr) {
        if (form.elements.name) form.elements.name.value = pr.name
        if (form.elements.command) form.elements.command.value = pr.command
        if (form.elements.args) form.elements.args.value = pr.args
        if (form.elements.envKeys) form.elements.envKeys.value = pr.envKeys
      }
      return
    }
    if (data.project) return await navigate('flow', data.project)
    if (data.action === 'refresh') return await refresh()
    if (data.form) return await actionForm(data.form, data.id, data.extra)
  } catch (error) { announce(error.message, 'danger') }
})

window.addEventListener('hashchange', () => {
  if (dialog.open) dialog.close()
  query = ''
  readRoute()
  refresh().catch(error => announce(error.message, 'danger'))
})

document.addEventListener('submit', async event => {
  const form = event.target
  if (!form.dataset.submit) return
  event.preventDefault()
  const btn = form.querySelector('[type=submit],button:not([type])')
  if (btn) btn.disabled = true
  const errorBox = form.querySelector('.form-error')
  if (errorBox) errorBox.textContent = ''
  try {
    const action = form.dataset.submit
    if (action === 'runProductResearch') {
      const fd = new FormData(form)
      activePlanStage = 1; activeStep1Sub = 'sources'
      await perform('runProductResearch', { focus: String(fd.get('focus') ?? '').trim() })
      announce(t('🔎 已唤醒 Maya 执行行业与竞品调研…', 'Started AI market & competitor research…'), 'success')
      return
    }
    if (action === 'discoverCapabilities') {
      const fd = new FormData(form)
      const focus = String(fd.get('focus') ?? '').trim()
      await perform('discoverCapabilities', { focus })
      activePlanStage = 1; form.reset()
      announce(t('🧭 已启动五维领域功能全景发现…', 'Started 5D domain capability discovery…'), 'success')
      await refresh()
      return
    }
    if (action === 'addCustomCapability') {
      const fd = new FormData(form)
      await perform('addCustomCapability', {
        title: String(fd.get('title') ?? '').trim(),
        portal: String(fd.get('portal') ?? 'frontend'),
        dimension: String(fd.get('dimension') ?? 'action_modal'),
        riskLevel: String(fd.get('riskLevel') ?? 'L2'),
        uiMode: String(fd.get('riskLevel') ?? 'L2') === 'L2' ? 'modal' : 'inline',
        description: String(fd.get('description') ?? '').trim(),
        tier: 'v1_must',
      })
      activePlanStage = 1; form.reset()
      announce(t('✓ 已将自定义能力加入 V1 必做清单', 'Added custom capability to V1 Must scope'), 'success')
      await refresh()
      return
    }
    if (action === 'startArchClarification') {
      const fd = new FormData(form)
      await perform('startArchClarification', { focus: String(fd.get('focus') ?? '').trim() })
      activePlanStage = 3; activeStep3Sub = 'clarify'
      announce(t('🧭 Ethan 正在动态生成架构选型与 4 层流程图…', 'Ethan is generating architecture tradeoffs & topology…'))
      await refresh()
      return
    }
    if (action === 'submitArchClarification') {
      const fd = new FormData(form)
      const answers = {}
      for (const [k, v] of fd.entries()) if (k.startsWith('arch_')) answers[k.slice(5)] = String(v)
      const regen = event.submitter?.dataset?.archRegen === '1'
      await perform('submitArchClarification', { id: form.dataset.archClarifyId, answers, customNotes: String(fd.get('customNotes') ?? '').trim(), regenerate: regen })
      activePlanStage = 3; activeStep3Sub = regen ? 'deliverables' : 'flow'
      announce(regen ? t('🚀 已锁定选型，正在生成 8 章架构文档与蓝图…', 'Locked choices; regenerating SDD & 4-view blueprint…') : t('✅ 已锁定架构选型并实时更新流程图', '✅ Architecture choices locked & diagram updated'), 'success')
      await refresh()
      return
    }
    if (action === 'saveArchitectureChoices') {
      const fd = new FormData(form)
      const archChoices = {}
      for (const [k, v] of fd.entries()) if (k.startsWith('arch_')) archChoices[k.slice(5)] = String(v)
      const regen = event.submitter?.dataset?.archRegen === '1'
      await perform('saveArchitectureChoices', { choices: archChoices, regenerate: regen })
      activePlanStage = 3; activeStep3Sub = regen ? 'deliverables' : 'flow'
      announce(regen ? t('🚀 已锁定选型，正在生成 8 章文档与蓝图…', 'Locked choices; generating SDD & blueprint…') : t('✅ 已锁定架构选型并更新流程图', '✅ Stack choices locked & diagram updated'), 'success')
      await refresh()
      return
    }
    if (action === 'addBriefSource') {
      const fd = new FormData(form)
      const label = String(fd.get('label') ?? '').trim()
      await perform('addBriefSource', { category: String(fd.get('category') ?? 'business'), label, body: String(fd.get('body') ?? '').trim() })
      form.reset()
      announce(t(`✅ 已收录「${label}」并授权给 AI 团队`, `Saved & authorized "${label}" for AI agents`), 'success')
      await refresh()
      return
    }
    if (action === 'submitClarification') {
      const fd = new FormData(form)
      const answers = {}
      for (const [k, v] of fd.entries()) {
        if (k.startsWith('cl:')) answers[k.slice(3)] = String(v)
        else if (k.startsWith('clcustom:') && String(v).trim()) answers[`custom:${k.slice(9)}`] = String(v).trim()
      }
      const res = await perform('submitClarification', { id: form.dataset.clarifyId, answers, customNotes: String(fd.get('customNotes') ?? '').trim(), startPlan: true })
      activePlanStage = 2
      announce(t(`✅ Gate 0 澄清已锁定 ${(res.confirmedFacts ?? []).length} 项事实，Maya 正在编制 PRD…`, `Locked ${(res.confirmedFacts ?? []).length} Gate 0 facts; drafting PRD…`), 'success')
      await refresh()
      return
    }
    if (action === 'savePrdChoices') {
      const fd = new FormData(form)
      const answers = {}, assumpTextMap = new Map(), assumpOkSet = new Set()
      for (const [k, v] of fd.entries()) {
        if (k.startsWith('ans:')) answers[k.slice(4)] = String(v)
        else if (k.startsWith('assumpText:')) assumpTextMap.set(Number(k.slice(11)), String(v).trim())
        else if (k.startsWith('assumpOk:')) assumpOkSet.add(Number(k.slice(9)))
      }
      const assumptions = [...assumpTextMap.entries()].sort((a, b) => a[0] - b[0]).map(([idx, txt]) => (!txt ? '' : assumpOkSet.has(idx) ? `${t('[已确认]', '[Confirmed]')} ${txt}` : txt)).filter(Boolean)
      const reviseNow = event.submitter?.dataset?.reviseMode === 'revise'
      const res = await perform('savePrdChoices', { proposalId: form.dataset.proposalId, answers, ...(assumptions.length ? { assumptions } : {}), reviseNow })
      announce(reviseNow ? t('↻ 已唤醒 Maya 按最新口径修订新版 PRD', 'Revising PRD with updated choices…') : t(`✅ 已保存 ${res.answeredCount ?? 0} 项 PRD 拍板`, `Saved ${res.answeredCount ?? 0} PRD decision(s)`), 'success')
      await refresh()
      if (reviseNow) dialog.close()
      else await actionForm('viewArtifact', '01-prd', '')
      return
    }

    const args = { ...form.payload }
    const values = new FormData(form)
    if (action === 'companyRole') args.skills = values.getAll('skills')
    if (action === 'companyModelConnection') {
      args.thinking = values.get('thinking') === 'on'
      args.applyAllRoles = values.get('applyAllRoles') === 'on'
      args.smartBindRoles = values.get('smartBindRoles') === 'on'
      args.fetchCatalog = values.get('fetchCatalog') === 'on'
      args.liveTest = values.get('liveTest') === 'on'
      args.clearStoredSecret = values.get('clearStoredSecret') === 'on'
      const rawKey = String(values.get('apiKey') ?? '').trim()
      if (rawKey) args.apiKey = rawKey
      else delete args.apiKey
    }
    if (action === 'companyMCPServer') { args.enabled = values.get('enabled') === 'on'; args.probeTools = values.get('probeTools') === 'on' }
    if (action === 'companyEmployeeMemory' || action === 'companyOwnerPreference') args.pinned = values.get('pinned') === 'on'
    if (action === 'companyEmployee') {
      args.webAccess = values.get('webAccess') === 'on'
      if (form.querySelector('input[type="checkbox"][name="allowedMcpIds"]')) args.allowedMcpIds = values.getAll('allowedMcpIds').filter(Boolean)
    }
    if (action === 'companyEmployeeKnowledge') args.enabled = values.get('enabled') === 'on'
    if (action === 'companyProactiveJob') { args.runImmediately = values.get('runImmediately') === 'on'; if (args.intervalMinutes) args.intervalMinutes = Number(args.intervalMinutes) }
    if (action === 'companyRoleModel') args.thinking = values.get('thinking') === 'on'
    if (action === 'companyIssue') { args.autoInitRepo = values.get('autoInitRepo') === 'on'; args.autoPipeline = values.get('autoPipeline') === 'on'; args.preClarify = values.get('preClarify') === 'on' }
    if (action === 'reviseProposal') args.includePeerReviews = form.querySelector('input[name="includePeerReviews"]') ? values.get('includePeerReviews') === 'on' : false
    if (action === 'setArchitectureProfile') args.primitiveCodes = values.getAll('primitiveCodes').filter(Boolean)
    if (action === 'companyIssue' || action === 'companyAssign') {
      args.employees = values.getAll('employees').map(id => {
        const employee = office.employees.find(x => x.id === id)
        if (!employee) return null
        const matchedRole = office.roles.find(r => r.id === employee.role_id)
        return { id, revision: employee.revision, roleVersion: matchedRole?.version ?? 1 }
      }).filter(Boolean)
      if (action === 'companyAssign' && !args.employees.length) throw new Error(t('请至少选择一位员工', 'Select at least one studio member'))
    }
    const pickedSources = values.getAll('sourcePick').filter(Boolean)
    if (pickedSources.length) args.sources = pickedSources
    if (form.querySelector('input[name="inclusionPick"]')) args.selectedInclusions = values.getAll('inclusionPick').filter(Boolean)
    if (form.querySelector('input[name="compPick"]')) args.selectedCompetitorCaps = values.getAll('compPick').filter(Boolean)
    const clarifyAnswers = {}, grantMap = {}
    let hasClarify = false, hasGrantField = false
    for (const [key, value] of values) {
      if (['employees', 'sourcePick', 'inclusionPick', 'compPick', 'thinking', 'applyAllRoles', 'smartBindRoles', 'fetchCatalog', 'liveTest', 'autoInitRepo', 'autoPipeline', 'preClarify', 'enabled', 'probeTools', 'includePeerReviews', 'pinned', 'runImmediately', 'webAccess', 'primitiveCodes'].includes(key) || (action === 'companyRole' && key === 'skills') || (action === 'companyEmployee' && key === 'allowedMcpIds' && form.querySelector('input[type="checkbox"][name="allowedMcpIds"]'))) continue
      if (key.startsWith('clarify:')) { hasClarify = true; clarifyAnswers[key.slice(8)] = String(value); continue }
      if (key.startsWith('grant:')) { hasGrantField = true; if (value) grantMap[key.slice(6)] = value; continue }
      const input = form.elements.namedItem(key)
      if (input?.dataset?.shape === 'json') { if (value.trim()) args[key] = JSON.parse(value) }
      else if (input?.dataset?.shape === 'lines') args[key] = value.split('\n').map(v => v.trim()).filter(Boolean)
      else if (input?.type === 'number') args[key] = Number(value)
      else if (value !== '') args[key] = value
    }
    if (hasGrantField) args.grants = grantMap
    if (hasClarify) args.clarificationAnswers = clarifyAnswers
    if (action === 'approveStageGate') {
      args.approve = args.decision !== 'reject'
      if (args.approve) { if (args.feedback) args.note = args.feedback; delete args.feedback }
      delete args.decision
    }
    if (action === 'decideMeeting' && args.decisionId) {
      args.decisions = [{ id: args.decisionId, body: args.decisionBody, ...(args.decisionOwner ? { owner: args.decisionOwner } : {}) }]
      delete args.decisionId; delete args.decisionBody; delete args.decisionOwner
    }
    if (action === 'companyMessage' && person) args.employeeId = person
    if (action === 'studioSearch') { searchTerm = args.query; return await studioSearch(searchTerm) }
    if (action === 'search') { query = args.query ?? ''; return await refresh() }
    if (action === 'integration') {
      const [repoId, id, version] = String(args.integrationBinding ?? '').split('/')
      Object.assign(args, { repoId, id, version: Number(version) })
      delete args.integrationBinding
    }
    if (action === 'operationsPlan') args.enabled = args.enabled === 'on'
    if (action === 'member') {
      const [roleId, version] = String(args.roleBinding ?? '').split('@')
      args.roleId = roleId; args.roleVersion = Number(version); delete args.roleBinding
    }
    if ((action === 'post' || action === 'companyMessage') && pendingChatAttachments.length > 0) {
      const attachedList = pendingChatAttachments.slice()
      if (action === 'post' && selected) {
        for (const att of attachedList) await perform('addBriefSource', { category: 'upload', label: att.name, body: att.content })
      }
      const maxPerFile = Math.floor(8000 / attachedList.length)
      const attachSection = attachedList.map(att => {
        const snippet = att.content.length > maxPerFile
          ? att.content.slice(0, maxPerFile) + t(`\n…（已截断，完整版已收录至项目资料库：${att.name}）`, `\n...(truncated; full source saved as ${att.name})`)
          : att.content
        return `### ${t('附件：', 'Attachment: ')}${att.name} (${(att.size / 1024).toFixed(1)} KB)\n\`\`\`\n${snippet}\n\`\`\``
      }).join('\n\n')
      args.body = `${String(args.body || '').trim()}\n\n${attachSection}`.trim().slice(0, 19500)
      pendingChatAttachments = []
      renderAttachTray()
    }
    const commandId = form.savedCommand?.payload === JSON.stringify(args) ? form.savedCommand.id : crypto.randomUUID()
    form.savedCommand = { payload: JSON.stringify(args), id: commandId }
    await perform(action, args, commandId)
    if (dialog.open) dialog.close()
    announce('')
  } catch (error) {
    if (errorBox) errorBox.textContent = error.message
    else announce(error.message, 'danger')
  } finally {
    if (btn) btn.disabled = false
  }
})

// Keyboard accessibility & Cmd+K / Cmd+P Palette handlers
document.addEventListener('keydown', ev => {
  if (ev.target.id === 'compose' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
    ev.preventDefault()
    ev.target.form.requestSubmit()
    return
  }

  // Enter / Space activation on interactive non-button elements (SVG diagram nodes)
  if ((ev.key === 'Enter' || ev.key === ' ') && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
    const tagName = ev.target?.tagName?.toUpperCase()
    if (!['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tagName)) {
      const roleBtn = ev.target.closest?.('[role="button"][data-arch-node], [data-open-journey], [data-open-screen]')
      if (roleBtn) {
        ev.preventDefault()
        roleBtn.click()
        return
      }
    }
  }

  // ArrowLeft / ArrowRight / Home / End navigation on tablists
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
    const tablist = ev.target.closest?.('[role="tablist"]')
    if (tablist) {
      const tabItems = Array.from(tablist.querySelectorAll('[role="tab"], button')).filter(el => !el.disabled && el.offsetParent !== null)
      const idx = tabItems.indexOf(ev.target)
      if (idx >= 0 && tabItems.length > 1) {
        ev.preventDefault()
        const nextIdx = ev.key === 'Home' ? 0
          : ev.key === 'End' ? tabItems.length - 1
          : ev.key === 'ArrowRight' ? (idx + 1) % tabItems.length
          : (idx - 1 + tabItems.length) % tabItems.length
        const nextTab = tabItems[nextIdx]
        nextTab.focus()
        nextTab.click()
        return
      }
    }
  }

  const isMod = ev.metaKey || ev.ctrlKey
  const keyLower = String(ev.key || '').toLowerCase()
  if (isMod && (keyLower === 'k' || keyLower === 'p')) {
    ev.preventDefault()
    if (cmdkDialog?.open && ((keyLower === 'k' && cmdkState.mode === 'all') || (keyLower === 'p' && cmdkState.mode === 'files'))) {
      closeCommandPalette()
    } else {
      openCommandPalette(keyLower === 'p' ? 'files' : 'all').catch(err => announce(err.message, 'danger'))
    }
    return
  }
  if (!cmdkDialog?.open) return
  if (ev.key === 'Escape') { ev.preventDefault(); closeCommandPalette(); return }
  if (ev.key === 'ArrowDown') {
    ev.preventDefault()
    if (cmdkState.items.length) {
      cmdkState.selectedIndex = (cmdkState.selectedIndex + 1) % cmdkState.items.length
      renderCommandPalette()
      cmdkDialog.querySelector('.cmdk-item.is-selected')?.scrollIntoView({ block: 'nearest' })
    }
    return
  }
  if (ev.key === 'ArrowUp') {
    ev.preventDefault()
    if (cmdkState.items.length) {
      cmdkState.selectedIndex = (cmdkState.selectedIndex - 1 + cmdkState.items.length) % cmdkState.items.length
      renderCommandPalette()
      cmdkDialog.querySelector('.cmdk-item.is-selected')?.scrollIntoView({ block: 'nearest' })
    }
    return
  }
  if (ev.key === 'Enter') {
    ev.preventDefault()
    const picked = cmdkState.items[cmdkState.selectedIndex]
    if (picked) runCommandPaletteItem(picked).catch(err => announce(err.message, 'danger'))
  }
})

cmdkDialog?.addEventListener('input', ev => {
  if (ev.target?.id === 'cmdk-input') {
    cmdkState.query = ev.target.value
    cmdkState.selectedIndex = 0
    renderCommandPalette()
  }
})

cmdkDialog?.addEventListener('click', ev => {
  if (ev.target === cmdkDialog) { closeCommandPalette(); return }
  const btn = ev.target.closest?.('[data-cmdk-idx]')
  if (btn) {
    const it = cmdkState.items[Number(btn.dataset.cmdkIdx)]
    if (it) runCommandPaletteItem(it).catch(err => announce(err.message, 'danger'))
  }
})

readRoute()
refresh().catch(error => announce(error.message, 'danger'))
sseClient.start()
