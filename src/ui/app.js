import {replyBubble,proactiveBubble,renderChatMarkdown,sidebar,header,tabButton,card,contact,bubble,composer,projectThread} from './messenger.js'
import {companyInterface,companyPages} from './company.js'
import {dsIcon} from './ui-kit.js'
const token = document.querySelector('meta[name=harness-session]').content

;(() => {
  const THEME_MODES = ['auto', 'dark', 'light']
  const THEME_LABELS = { auto: '跟随系统', dark: '深色模式', light: '浅色模式' }
  const applyTheme = mode => {
    const valid = THEME_MODES.includes(mode) ? mode : 'auto'
    if (valid === 'auto') delete document.documentElement.dataset.dsTheme
    else document.documentElement.dataset.dsTheme = valid
    const lbl = document.getElementById('theme-toggle-label')
    if (lbl) lbl.textContent = THEME_LABELS[valid]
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
  })
})()
const byId = id => document.getElementById(id)
const dialog = byId('dialog')
const pages = {
  flow:'项目流程',floor:'项目办公室',ops:'运营',deliverables:'项目交付物', chat: '主聊天', board: '需求与看板', approvals: '审批待办', team: '团队与工程',
  sources: '资料库', runs: '运行和交付', meetings: '项目会议', memory: '项目记忆',
}
const states = {
  queued:'排队', preparing:'准备中', running:'运行中', stopping:'停止中', unknown:'待核查',
  paused:'已暂停', failed:'失败', ready:'待验收', accepted:'已验收', rejected:'已退回', superseded:'已失效',
  pending:'待确认', approved:'已批准', exported:'已导出', stale:'需重新申请',
  local:'仅供本地', model:'已允许模型使用', published:'已发布', candidate:'候选', retired:'已停用',
  open:'待决议', decided:'已决议', done:'已完成',
}
const kinds = {feature:'需求',bug:'缺陷',complaint:'客诉'}
const analysisKinds = {kickoff:'首发能力梳理',engineering:'工程可行性评审',acceptance:'发布验收取证',rubric:'评分标准核对',quote:'反馈引用验收',plan:'方案编制',independent:'独立测试设计',review:'方案漏项审查',ui_design:'界面与交互设计',retro:'运营复盘'}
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

function e(value) {
  return String(value ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}
const pretty = value => JSON.stringify(value,null,2)
const avatarMark = name => {
  const s = String(name || '').trim()
  if (/^[A-Za-z0-9]/.test(s)) return s[0].toUpperCase()
  return Array.from(s).at(-1) || 'C'
}
const status = value => states[value] ?? value
const tag = value => `<span class="tag">${e(status(value))}</span>`
const empty = value => `<p class="empty">${e(value)}</p>`
const block = (title,body,actions='') => `<section class="section"><div class="heading"><h2>${e(title)}</h2><div class="row">${actions}</div></div>${body}</section>`
const button = (label,form,id='',extra='') => `<button class="secondary" data-form="${e(form)}" data-id="${e(id)}" data-extra="${e(extra)}">${e(label)}</button>`
const item = (title,body,actions='') => `<article class="item"><div class="heading"><h3>${e(title)}</h3><div class="row">${actions}</div></div>${body}</article>`
const p = value => `<p class="message">${e(value)}</p>`
const small = value => `<small>${e(value)}</small>`
const pre = value => `<pre>${e(value)}</pre>`
const details = (label,value) => `<details><summary>${e(label)}</summary>${pre(value)}</details>`
const memberName = id => board.members.find(row => row.id === id)?.name ?? id ?? ''
const issue = id => board.issues.find(row => row.id === id)
const task = id => board.tasks.find(row => row.id === id)
const run = id => board.runs.find(row => row.id === id)
const formatCommit = value => String(value ?? '').slice(0,12)

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-harness-session':token,'x-harness-studio':sid,...(body ? {'Content-Type':'application/json'} : {}) },
    body:body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? response.statusText)
  return data
}

const scoped = (path,extra={}) => '/api/' + path + '?' + new URLSearchParams({project:selected,...extra})
function announce(message) { byId('announcement').textContent = message }
function pendingCount() {
  return board ? board.analysisQuestions.length + board.proposals.filter(x => x.status === 'pending').length +
    board.interrupts.filter(x => x.status === 'pending').length + board.releases.filter(x => x.state === 'pending').length : 0
}

const officeUI = companyInterface({e,button,block,empty,tag,small,item,p,field,openForm,openDetail})

const workspacePages={...companyPages,queue:'待我确认',settings:'全局配置',search:'搜索记录',dm:'成员会话',profile:'岗位档案'}
let sid='default', person='', studios=[],room=[], searchTerm=''
const positions=new Map()
const roomKey=()=>[sid,selected||'office',selected?'group':person||'lobby'].join('/')
const routeKey=s=>'studio-last:'+s
const draftKey=()=> 'draft:'+roomKey()
const setPane=pane=>{
  byId('studio-messenger').dataset.mobile=pane
  document.querySelectorAll('[data-pane]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.pane===pane)))
}
function readRoute() {
  const parts=location.hash.slice(1).split('/')
  sid=parts[0]==='studio' ? parts.splice(0,2)[1] : 'default'
  const [section,key,tab]=parts
  selected='';person=''
  if(section==='project'&&key&&Object.hasOwn(pages,tab)){selected=key;page=tab}
  else if(section==='member'&&key){person=key;page=tab==='profile'?'profile':'dm'}
  else page=Object.hasOwn(workspacePages,section) && !['dm','profile'].includes(section)?section:'company'
}
function rememberScroll() {
  const log=byId('message-list')
  if(log)positions.set(log.dataset.room,log.scrollHeight-log.scrollTop-log.clientHeight<12 ? null : log.scrollTop)
}
function changeRoute(local,targetStudio=sid) {
  rememberScroll()
  const next=(targetStudio==='default'?'':'studio/'+targetStudio+'/')+local
  if(location.hash!=='#'+next) history.pushState(null,'','#'+next)
  sessionStorage.setItem(routeKey(targetStudio),local)
  query='';sources=[];searchTerm=''
  readRoute();setPane('chat');announce('')
  const shell = document.querySelector('.sm-shell')
  shell.inert = true
  const route = location.hash
  return refresh().catch(error => {
    if(location.hash===route)byId('view').replaceChildren()
    throw error
  }).finally(()=>{if(location.hash===route)shell.inert=false})
}
function navigate(target,projectId='') {
  return changeRoute(projectId?'project/'+projectId+'/'+target:target)
}
async function refresh() {
  const version=++generation
  const [next,all]=await Promise.all([api('/api/company'),api('/api/studios')])
  if(version!==generation)return
  if((selected && !next.projects.some(p=>p.projectId===selected)) || (person && !next.employees.some(m=>m.id===person))){
    history.replaceState(null,'','#'+(sid==='default'?'':'studio/'+sid+'/')+'company')
    readRoute()
  }
  const [nextBoard,nextSources,nextRoom,nextPreview]=await Promise.all([selected?api(scoped('board')):null,
    page==='sources'&&selected?api(scoped('sources',{q:query})):[],
    ['dm','company'].includes(page)?api('/api/room?'+new URLSearchParams({employee:person})):[],
    selected?api(scoped('preview')).catch(()=>null):null,
  ])
  if(version!==generation)return
  office=next;projects=next.projects;studios=all;board=nextBoard;sources=nextSources;room=nextRoom;previewState=nextPreview
  render()
}
const renderer={chat:()=>projectThread({board,status,analysisKinds,pending:pendingCount(),preview:previewState}),board:boardView,approvals,team,sources:sourcesView,runs:runsView,meetings,memory}
const tabs=(entries,active)=>entries.map(([key,label])=>tabButton(key,label,active)).join('')
const subnav=(entries)=>'<div class="subnav">'+tabs(entries,page)+'</div>'
const deliveryTabs=[['board','任务看板'],['runs','运行记录']]
function projectPage() {
  const inDelivery=deliveryTabs.some(([key])=>key===page)
  const activeRunCount = (board.runs ?? []).filter(r => ['queued','preparing','running'].includes(r.status)).length
  const mainTabs=[
    ['flow','设计工作台'],
    ['runs', activeRunCount ? `长程开发 (${activeRunCount})` : '长程开发与验收'],
    ['chat','协作对话'],
  ]
  const activeTop = ['flow','meetings','floor','ops','approvals'].includes(page) ? 'flow' : ['runs','board'].includes(page) ? 'runs' : ['sources','memory','deliverables'].includes(page) ? 'team' : page
  const pvTopLink = previewState?.running
    ? `<a class="button-link dsh-top-pv" href="${e(previewState.url)}" target="_blank" rel="noopener">${dsIcon('external', 13)}<span>运行预览</span></a>`
    : ''
  header({
    name: board.project.name,
    sub: `${office?.company?.name || '工作区'} · ${board.members.length} 位成员`,
    tools: `${pvTopLink}<button type="button" class="ghost" data-form="infraBindingsModal">${dsIcon('plug', 13)}<span>环境</span></button><button type="button" class="ghost" data-page="team">${dsIcon('settings', 13)}<span>项目设置</span></button>`,
    tabs: tabs(mainTabs, activeTop),
  })
  if(page==='floor'){
    const seats=board.members.map(m=>{
      const role=board.roles.find(r=>r.id===m.role_id && r.version===m.role_version)
      const current=board.runs.find(r=>r.member_id===m.id && ['running','preparing','queued'].includes(r.status))
      const analysis=board.analyses.find(a=>a.member_id===m.id && ['running','queued'].includes(a.state))
      return contact(m.name,(role?.title??'成员')+' · '+(current?task(current.task_id)?.title:analysis?analysisKinds[analysis.kind]:'空闲'),
        m.employee_id?`data-person="${e(m.employee_id)}"`:`data-form="member" data-id="${e(m.id)}"`,avatarMark(m.name),board.companyBindings.find(b=>b.local_role===m.role_id)?.role_id)
    }).join('')
    return block('项目成员',`<div class="sm-floor">${seats||empty('尚未派驻成员。')}</div>`)
  }
  if(page==='flow'){
    const gateLabels = { standard: '严谨模式 · 3 停点（需求 → 架构设计 → 最终交付）', milestone: '里程碑全审（每阶段 Check + 评审 + 拍板）', fast: '极速模式 · 2 停点（需求 → 最终交付）' }
    const pipe = (board.pipelines ?? [])[0]
    const curMode = pipe?.gate_mode || 'standard'
    const pendingGateRun = pipe?.pending_gate_run_id ? board.runs.find(r => r.id === pipe.pending_gate_run_id && r.status === 'ready') : null
    const gateCallout = pendingGateRun
      ? `<div class="gate-bar gate-bar-flow"><span>${pipe.stage === 'awaiting_design_gate' ? '待停点 1.5 确认：架构设计与契约' : '待里程碑停点确认'}（<b>${e(task(pendingGateRun.task_id)?.title ?? pendingGateRun.id)}</b>）</span><div class="row"><button type="button" class="sm-primary" data-form="stageGateConfirm" data-id="${e(pendingGateRun.id)}">审阅并拍板</button></div></div>`
      : ''

    // ── 5-Stage Plan Mode Workbench (Stage 0 Context/Research → Stage 1 Clarify → Stage 2 Living Plan → Stage 3 Arch → Stage 4 Execute) ──
    if (activePlanProject !== selected) {
      activePlanProject = selected
      activePlanStage = null
    }
    const projSources = board.sources ?? []
    const modelSources = projSources.filter(s => s.status === 'model')
    const researchList = board.researchSessions ?? []
    const researchRunning = researchList.some(r => r.state === 'queued' || r.state === 'running')
    const researchDone = researchList.find(r => r.state === 'done')
    const researchArt = (board.artifacts ?? []).find(a => a.stage_id === '00-research')
    const hasContext = modelSources.length > 0 || Boolean(researchDone || researchArt)

    const clList = board.clarificationSessions ?? []
    const clRunning = clList.some(c => c.state === 'queued' || c.state === 'running')
    const clAwaiting = clList.find(c => c.state === 'awaiting_user')
    const clConfirmed = clList.find(c => c.state === 'confirmed')

    const prdArt = (board.artifacts ?? []).find(a => a.stage_id === '01-prd')
    const uiSpecArt = (board.artifacts ?? []).find(a => a.stage_id === '01-interaction-spec')
    const protoArt = (board.artifacts ?? []).find(a => a.stage_id === '01-prototype')
    const archMapArt = (board.artifacts ?? []).find(a => a.stage_id === '02-architecture')
    const uiRunning = (board.analyses ?? []).some(a => a.kind === 'ui_design' && (a.state === 'queued' || a.state === 'running'))
    const prdUpdatedAt = prdArt?.updated_at || ''
    const hasPrd = Boolean(prdArt) || board.proposals.length > 0
    const latestProp = board.proposals[0] ?? null
    const pendingProp = board.proposals.find(p => p.status === 'pending') ?? null
    const approvedProp = board.proposals.find(p => p.status === 'approved') ?? null
    const hasApprovedProp = Boolean(approvedProp)
    const hasPendingProp = Boolean(pendingProp)
    let latestSpec = null
    if (latestProp?.content) {
      try { latestSpec = typeof latestProp.content === 'string' ? JSON.parse(latestProp.content) : latestProp.content } catch { latestSpec = null }
    }

    const prodSessions = (board.redTeamSessions ?? []).filter(r => r.target_kind === 'prd')
    const archSessions = (board.redTeamSessions ?? []).filter(r => r.target_kind !== 'prd')
    const prodRunning = prodSessions.some(r => r.state === 'queued' || r.state === 'running')
    const archRunning = archSessions.some(r => r.state === 'queued' || r.state === 'running')
    const prodDone = prodSessions.find(r => r.state === 'done')
    const prodFresh = Boolean(prodDone && (!prdUpdatedAt || (prodDone.updated_at || '') >= prdUpdatedAt))
    const adrArt = (board.artifacts ?? []).find(a => a.stage_id === '02-adr' || a.stage_id === '02-design')
    const archDone = archSessions.find(r => r.state === 'done')
    const hasAdr = Boolean(adrArt || archDone)
    const adrUpdatedAt = adrArt?.updated_at || archDone?.updated_at || ''
    const archOutdated = Boolean(hasAdr && prdUpdatedAt && adrUpdatedAt && adrUpdatedAt < prdUpdatedAt)
    const archStale = hasAdr && (!hasApprovedProp || archOutdated)
    const hasTasks = board.tasks.length > 0
    const fs = board.featureSummary ?? { total: 0, passing: 0 }
    const hasRelease = board.releases.some(r => r.state === 'exported')

    const activePlanRun = (board.analyses ?? []).find(a => a.kind === 'plan' && (a.state === 'queued' || a.state === 'running'))
    const planRunning = Boolean(activePlanRun)
    const latestDonePlan = !hasPrd ? (board.analyses ?? []).find(a => a.kind === 'plan' && a.state === 'done') : null

    // Compute 5-Stage states with strict upstream gate locks
    const s0State = researchRunning ? 'active' : (hasContext ? 'done' : 'active')
    const s1State = (clRunning || clAwaiting) ? 'active' : (clConfirmed ? 'done' : (hasPrd ? 'done' : 'pending'))
    const s2State = hasApprovedProp ? 'done' : (hasPrd || hasPendingProp || planRunning ? 'active' : 'pending')
    const s3State = archRunning ? 'active' : (hasAdr && !archStale ? 'done' : (archStale ? 'stale' : (!hasApprovedProp ? 'locked' : 'pending')))
    const s4State = (fs.total > 0 && fs.passing === fs.total && hasTasks) ? 'done' : (hasTasks || board.runs.length ? 'active' : (!hasApprovedProp ? 'locked' : 'pending'))
    const stepBadge = st => st === 'done' ? '已完成' : st === 'active' ? '进行中' : st === 'stale' ? '待重跑' : st === 'locked' ? '待解锁' : '待启动'

    // Smart default focus step (3-Step Focused Design Studio: 1 澄清 → 2 产品定盘 → 3 架构设计)
    if (activePlanStage === null) {
      if (clAwaiting || clRunning || researchRunning) activePlanStage = 1
      else if (planRunning || uiRunning || hasPendingProp || hasPrd) activePlanStage = 2
      else activePlanStage = 1
    }
    if (activePlanStage === 0) { activePlanStage = 1; activeStep1Sub = 'sources' }
    if (activePlanStage > 3) activePlanStage = 3

    const s1Done = Boolean(clConfirmed || hasPrd)
    const s1StepState = (clRunning || clAwaiting || researchRunning) ? 'active' : (s1Done ? 'done' : 'active')
    const s2StepState = (planRunning || uiRunning) ? 'active' : (hasPrd && protoArt ? 'done' : (hasPrd ? 'active' : 'pending'))
    const s3StepState = archRunning ? 'active' : (hasAdr && archMapArt && !archStale ? 'done' : (hasAdr ? 'active' : (!hasPrd ? 'locked' : 'pending')))

    const s1Sub = clRunning ? '正在生成澄清单…' : clAwaiting ? `${(clAwaiting.questions ?? []).length} 项待拍板` : `${(clConfirmed?.confirmed_facts ?? []).length} 项事实 · ${(board.capabilities ?? []).filter(c=>c.tier==='v1_must').length} 项 V1 能力`
    const s2Sub = planRunning ? 'Maya 编制 PRD 中…' : uiRunning ? 'Sora 构建原型中…' : hasPrd ? `PRD ${board.prdQuality?.totalScore ?? '--'}分 · 流程图 & 原型${protoArt ? '已就绪' : '待补'}` : '待生成 PRD / 流程图 / 原型'
    const s3Sub = archRunning ? 'Ethan 生成架构中…' : (hasAdr && archMapArt) ? `架构体检 ${board.architectureQuality?.totalScore ?? '--'}/100 · 四视图蓝图已就绪` : hasAdr ? 'SDD 文档已落盘' : '待生成架构文档与蓝图'

    const stepperHtml = `<div class="core-stepper is-3col" role="tablist" aria-label="产品与架构设计 3 步工作台">
      ${[
        [1, '需求与功能澄清', s1Sub, s1StepState],
        [2, '产品定盘（PRD · 流程图 · 原型）', s2Sub, s2StepState],
        [3, '架构设计（文档 · 四视图蓝图）', s3Sub, s3StepState],
      ].map(([idx, title, sub, st]) => `<button type="button" class="core-step is-${st}${activePlanStage === idx ? ' is-selected' : ''}" data-plan-stage="${idx}" role="tab" aria-selected="${activePlanStage === idx ? 'true' : 'false'}">
        <span class="core-step-num">${idx}</span>
        <div><b>${title}</b><small>${sub}</small></div>
        <span class="core-step-pill">${stepBadge(st)}</span>
      </button>`).join('')}
    </div>`

    // Stage 0: Product Context & AI Market/Competitor Research
    const hasCat = kw => modelSources.some(s => (s.origin || '').includes(`/${kw}/`) || (s.label + ' ' + (s.excerpt || '')).toLowerCase().includes(kw))
    const contextSlots = [
      { key: 'business', ready: hasCat('business') || hasCat('定价') || hasCat('目标') || Boolean(researchDone), title: '业务背景与定价', hint: '目标客群、收费方式、成功指标' },
      { key: 'competitor', ready: hasCat('competitor') || hasCat('research') || Boolean(researchDone), title: '行业与竞品拆解', hint: '标杆对标、差异化切入点（支持 AI 一键调研）' },
      { key: 'legacy', ready: hasCat('legacy') || hasCat('接口') || hasCat('erp') || hasCat('crm'), title: '存量系统与接口', hint: 'CRM/ERP/SSO/工单等需对接的存量边界' },
      { key: 'compliance', ready: hasCat('compliance') || hasCat('合规') || hasCat('红线') || hasCat('预算'), title: '合规与成本红线', hint: '数据不出域、隐私脱敏、单次调用预算上限' },
    ]
    const stage0Html = `<section class="plan-stage-card">
      <div class="plan-stage-head">
        <div>
          <h2>背景资料与 AI 行业调研</h2>
          <p>补齐业务输入与竞品基准，已收录资料会自动喂给 Gate 0 澄清与 Maya PRD 编制。</p>
        </div>
        <div class="row">
          ${researchArt ? button('阅读完整调研报告', 'viewArtifact', '00-research', researchArt.issue_id) : ''}
          <button type="button" class="secondary" data-plan-stage="1" data-step1-sub="clarify">返回核心拍板</button>
        </div>
      </div>

      <div class="plan-slots">
        ${contextSlots.map(sl => `<div class="plan-slot${sl.ready ? ' is-ready' : ''}">
          <b>${sl.ready ? '✓' : '○'} ${sl.title}</b>
          <small>${sl.ready ? '已有资料覆盖' : sl.hint}</small>
        </div>`).join('')}
      </div>

      <form class="brief-form" data-submit="runProductResearch">
        <strong>AI 行业与竞品自动调研（产出 docs/00-research.md 并收录为项目资料）</strong>
        <div class="research-bar">
          <input type="text" name="focus" placeholder="可选：指定调研侧重点，如「重点拆解竞品定价、冷启动与高危异常处理」…">
          <button type="submit" class="sm-primary"${researchRunning ? ' disabled' : ''}>${researchRunning ? '正在检索并撰写简报…' : (researchDone ? '重新发起行业调研' : '一键发起行业调研')}</button>
        </div>
        <p class="form-error" aria-live="polite"></p>
      </form>

      ${researchDone ? `<div class="plan-mini-box">
        <h4><span>最新调研核心洞察（已收录进资料库）</span><small>${e(researchDone.updated_at || '')}</small></h4>
        <p class="message">${e(researchDone.summary || '')}</p>
        ${(researchDone.competitors ?? []).length ? `<div class="plan-comp-grid">
          ${researchDone.competitors.map(c => `<div class="plan-comp-card">
            <strong>${e(c.name)}</strong>
            ${c.pricingModel ? `<small><b>定价/定位：</b>${e(c.pricingModel)}${c.positioning ? ' · ' + e(c.positioning) : ''}</small>` : ''}
            ${c.strengths ? `<small><b>优势：</b>${e(c.strengths)}</small>` : ''}
            ${c.opportunity ? `<small><b>我方机会：</b>${e(c.opportunity)}</small>` : ''}
          </div>`).join('')}
        </div>` : ''}
        ${(researchDone.gaps ?? []).length ? `<small><b>建议您补充的私有资料：</b>${e(researchDone.gaps.join('；'))}</small>` : ''}
      </div>` : ''}

      <form class="brief-form" data-submit="addBriefSource">
        <strong>手动补充业务资料 / 客户样本 / 存量接口说明（提交后立即授权给 AI 团队）</strong>
        <div class="brief-form-row">
          <select name="category">
            <option value="business">业务背景与商业定价</option>
            <option value="competitor">竞品参考与截图笔记</option>
            <option value="legacy">存量系统与接口文档</option>
            <option value="compliance">合规与成本红线</option>
            <option value="sample">真实业务/客诉样本</option>
          </select>
          <input type="text" name="label" required placeholder="资料标题（例如：现有企微/订单系统接口说明）">
        </div>
        <textarea name="body" required placeholder="直接粘贴业务背景、定价口径、真实工单样本、存量 API 字段或老板红线要求…"></textarea>
        <div class="row">
          <button type="submit" class="sm-primary">＋ 收录并授权给 AI 团队</button>
          <small>已收录 ${projSources.length} 份资料（其中 ${modelSources.length} 份已授权 AI 读取）</small>
        </div>
        <p class="form-error" aria-live="polite"></p>
      </form>

      ${projSources.length ? `<div class="list">${projSources.map(s => item(
        `${s.label}`,
        `${tag(s.status)} ${small(`${s.origin} · ${Number(s.body_len ?? 0)} 字符`)}${s.excerpt ? p(s.excerpt + (Number(s.body_len ?? 0) > 320 ? '…' : '')) : ''}`,
        `<button type="button" class="secondary" data-quick-action="viewSource" data-id="${e(s.id)}">查看全文</button>` +
        `<button type="button" class="secondary" data-quick-action="deleteSource" data-id="${e(s.id)}">移除</button>`
      )).join('')}</div>` : empty('当前项目还没有任何背景资料。建议先点上方「一键发起 AI 行业与竞品调研」，或粘贴一段您的真实业务背景。')}
    </section>`

    // Stage 1: Gate 0 Multi-Dimensional Clarification Interview
    const renderGate0Question = q => {
      const picked = q.recommended || q.options?.[0]?.value || ''
      const isDesignQ = ['ux_paradigm', 'ux_density', 'ux_trust'].includes(q.kind)
      const isScaleQ = q.kind === 'scale' || q.kind === 'deploy'
      const badgeCls = isDesignQ ? ' is-design' : (isScaleQ ? ' is-scale' : '')
      const badgeLabel = isDesignQ
        ? '产品设计取舍'
        : (q.kind === 'scale' ? '联动规模定标' : q.kind === 'deploy' ? '联动部署形态' : q.dimension || '关键分叉')
      return `<fieldset class="prd-q-box${isDesignQ ? ' is-design-q' : ''}">
        <legend>${e(q.dimension || q.id)} · ${e(q.question)} <span class="prd-q-badge${badgeCls}">${e(badgeLabel)}</span></legend>
        ${q.rationale ? `<small class="gate0-why">为何要澄清：${e(q.rationale)}</small>` : ''}
        <div class="prd-opt-list">
          ${(q.options ?? []).map(opt => {
            const isChecked = opt.value === picked
            const isRec = opt.value === q.recommended
            return `<label class="prd-opt${isChecked ? ' is-selected' : ''}">
              <input type="radio" name="cl:${e(q.id)}" value="${e(opt.value)}"${isChecked ? ' checked' : ''}>
              <span><b>${e(opt.label)}${isRec ? ' <em class="prd-rec">推荐</em>' : ''}</b>${opt.impact ? `<small>${e(opt.impact)}</small>` : ''}</span>
            </label>`
          }).join('')}
        </div>
        <input type="text" class="gate0-custom-input" name="clcustom:${e(q.id)}" placeholder="如有特殊口径，可在此自定义覆盖（选填）">
      </fieldset>`
    }
    const clQs = clAwaiting?.questions ?? []
    const clDesignQs = clQs.filter(q => ['ux_paradigm', 'ux_density', 'ux_trust'].includes(q.kind))
    const clBizArchQs = clQs.filter(q => !['ux_paradigm', 'ux_density', 'ux_trust'].includes(q.kind))
    const gate0FormHtml = clAwaiting
      ? `<section class="gate0-panel">
          <form data-submit="submitClarification" data-clarify-id="${e(clAwaiting.id)}">
            <div class="gate0-head">
              <div><strong>Gate 0 · 前置多维需求澄清单（${clQs.length} 项高杠杆取舍）</strong><p>${e(clAwaiting.analysis_summary || '')}</p></div>
              <div class="row">
                <button type="button" class="secondary" data-quick-action="submitClarifyRecommended" data-id="${e(clAwaiting.id)}">按推荐直出 PRD</button>
                <button type="submit" class="sm-primary">确认澄清并生成 PRD</button>
              </div>
            </div>
            ${clDesignQs.length ? `<div class="gate0-group-head is-design">产品设计与体验取舍（${clDesignQs.length} 项）</div>
            <div class="prd-choices-grid">${clDesignQs.map(renderGate0Question).join('')}</div>` : ''}
            ${clBizArchQs.length ? `<div class="gate0-group-head">商业、范围与架构定标（${clBizArchQs.length} 项）</div>
            <div class="prd-choices-grid">${clBizArchQs.map(renderGate0Question).join('')}</div>` : ''}
            <div class="gate0-footer">
              <input type="text" class="gate0-notes-input" name="customNotes" placeholder="补充其他产品体验偏好、业务背景、合规红线或存量系统接口（选填）…">
              <button type="submit" class="sm-primary">确认澄清并生成 PRD</button>
            </div>
            <p class="form-error" aria-live="polite"></p>
          </form>
        </section>`
      : ''

    const caps = board.capabilities ?? []
    const capRuns = board.capabilityDiscoveryRuns ?? []
    const capRunning = capRuns.some(r => r.state === 'queued' || r.state === 'running')
    const capV1Count = caps.filter(c => c.tier === 'v1_must').length
    const capL2Count = caps.filter(c => c.risk_level === 'L2' || c.dimension === 'action_modal').length
    const portalMeta = [
      { key: 'frontend', label: '端用户前台 (/chat)' },
      { key: 'workbench', label: '业务协同工作台 (/workbench)' },
      { key: 'admin', label: '运营治理后台 (/admin)' },
      { key: 'platform', label: '平台底座与安全' },
    ]
    const dimLabel = { core: '主链路', input: '多模态输入', action_modal: '事务/弹窗', feedback_lifecycle: '反馈/生命周期', edge_governance: '异常/治理' }
    const capMatrixHtml = `<div class="cap-board">
      <div class="cap-board-head">
        <div>
          <h4>五维领域功能全景勾选板（P12 防漏骨架 · P13 事务弹窗协议）</h4>
          <p>写 PRD 前先把前台、工作台、运营后台与支付/退款等功能弹窗一次摊开，勾选为「V1 必做」的能力将成为 Maya PRD 与 Sora 原型的强制硬契约。</p>
        </div>
        <div class="row">
          ${tag(`总计 ${caps.length} 项`)}
          ${tag(`V1 必做 ${capV1Count}`)}
          ${tag(`事务/高危 ${capL2Count}`)}
          <button type="button" class="sm-primary" data-quick-action="discoverCapabilities" data-id="${e(selected)}"${capRunning ? ' disabled' : ''}>${capRunning ? '正在 5 维发现中…' : (caps.length ? '↻ 补充 5 维发现' : '一键 5 维发现全量功能')}</button>
        </div>
      </div>

      <form class="cap-deep-bar" data-submit="discoverCapabilities">
        <input type="text" name="focus" placeholder="专项对抗深挖：输入容易遗漏的模块（如「确认支付/退款/核身等交易弹窗」「质检与离线留言」）…">
        <button type="submit" class="secondary"${capRunning ? ' disabled' : ''}>${capRunning ? '深挖中…' : '专项深挖遗漏项'}</button>
      </form>
      <div class="cap-quick-chips">
        <span class="cap-chip-label">专项深挖：</span>
        <button type="button" class="cap-chip-btn" data-quick-action="deepDiveCap" data-extra="对话内确认支付、申请退款、改地址、开发票与身份核验等功能弹窗（遵循 P13 L1/L2 协议）"${capRunning ? ' disabled' : ''}>交易与确认支付弹窗</button>
        <button type="button" class="cap-chip-btn" data-quick-action="deepDiveCap" data-extra="语音输入异常态、图片附件、CSAT满意度评价、超时结束与非工作时间留言工单"${capRunning ? ' disabled' : ''}>多模态与生命周期闭环</button>
        <button type="button" class="cap-chip-btn" data-quick-action="deepDiveCap" data-extra="坐席质检抽检、知识库灰度回滚、评测红线门禁、多租户计费与合规审计日志"${capRunning ? ' disabled' : ''}>坐席质检与运营治理</button>
      </div>

      ${caps.length ? `<div class="cap-portal-groups">
        ${portalMeta.map(pm => {
          const rows = caps.filter(c => c.portal === pm.key)
          if (!rows.length) return ''
          return `<div class="cap-portal-group">
            <div class="cap-portal-title"><span>${pm.label}</span><small>${rows.filter(r => r.tier === 'v1_must').length} / ${rows.length} 项纳入 V1</small></div>
            <div class="cap-list">
              ${rows.map(c => `<div class="cap-row is-tier-${e(c.tier)}">
                <div class="cap-row-main">
                  <div class="cap-row-top">
                    <span class="cap-code">${e(c.code)}</span>
                    <span class="cap-dim is-dim-${e(c.dimension)}">${e(dimLabel[c.dimension] || c.dimension)}</span>
                    ${c.risk_level !== 'L0' ? `<span class="cap-risk is-risk-${e(c.risk_level)}">${e(c.risk_level)} ${c.ui_mode === 'modal' ? '确认弹窗' : c.ui_mode === 'drawer' ? '抽屉' : '交互卡'}</span>` : ''}
                    <strong>${e(c.title)}</strong>
                  </div>
                  ${c.description ? `<p class="cap-desc">${e(c.description)}</p>` : ''}
                </div>
                <div class="cap-tier-group" role="group" aria-label="选择分层">
                  <button type="button" class="cap-tier-btn${c.tier === 'v1_must' ? ' is-v1' : ''}" data-cap-id="${e(c.id)}" data-cap-tier="v1_must">V1 必做</button>
                  <button type="button" class="cap-tier-btn${c.tier === 'v2' ? ' is-v2' : ''}" data-cap-id="${e(c.id)}" data-cap-tier="v2">V2</button>
                  <button type="button" class="cap-tier-btn${c.tier === 'cut' ? ' is-cut' : ''}" data-cap-id="${e(c.id)}" data-cap-tier="cut">不做</button>
                </div>
              </div>`).join('')}
            </div>
          </div>`
        }).join('')}
      </div>` : empty('尚未生成 5 维领域功能全景清单。点击右上角「🧭 一键 5 维发现全量功能」，AI 会结合 Bench Vault P12/P13 一次性拆出 30+ 项前台、工作台、运营后台与事务弹窗能力。')}

      <details class="cap-add-fold">
        <summary>＋ 手动补充自定义能力或功能弹窗</summary>
        <form class="cap-add-form" data-submit="addCustomCapability">
          <input type="text" name="title" placeholder="能力名称（如：订单改收货地址确认弹窗）" required>
          <select name="portal">
            <option value="frontend">端用户前台 (/chat)</option>
            <option value="workbench">坐席工作台 (/workbench)</option>
            <option value="admin">运营治理后台 (/admin)</option>
            <option value="platform">平台底座</option>
          </select>
          <select name="dimension">
            <option value="action_modal">事务动作与功能弹窗</option>
            <option value="core">核心主链路</option>
            <option value="input">多模态输入</option>
            <option value="feedback_lifecycle">反馈与生命周期</option>
            <option value="edge_governance">异常兜底与运营治理</option>
          </select>
          <select name="riskLevel">
            <option value="L2">L2 高危强确认弹窗</option>
            <option value="L1">L1 轻量交互卡/抽屉</option>
            <option value="L0">L0 只读信息展示</option>
          </select>
          <input type="text" name="description" placeholder="一句话描述触发时机、校验方式与业务闭环（选填）">
          <button type="submit" class="sm-primary">加入 V1 必做清单</button>
        </form>
      </details>
    </div>`

    const step1ClarifyPane = `${gate0FormHtml}
      ${clConfirmed ? `<div class="plan-mini-box">
        <h4><span>已锁定的核心拍板（${(clConfirmed.confirmed_facts ?? []).length} 项）</span><small>${e(clConfirmed.updated_at || '')}</small></h4>
        <div class="facts-grid">
          ${(clConfirmed.confirmed_facts ?? []).map(f => `<div class="fact-row">✓ ${e(f)}</div>`).join('')}
        </div>
      </div>` : (!clAwaiting ? empty('点击右上角「发起多维澄清」，Maya 会生成产品设计与规模选择题。') : '')}`

    const stage1Html = `<section class="plan-stage-card">
      <div class="plan-stage-head">
        <div>
          <h2>Step 1 · 需求与功能澄清</h2>
          <p>完成核心拍板、五维功能查漏与背景资料补充后，进入 Step 2 生成 PRD、流程图与原型。</p>
        </div>
        <div class="row">
          <button type="button" class="secondary" data-quick-action="startClarification" data-id="${e(selected)}"${clRunning ? ' disabled' : ''}>${clRunning ? '生成澄清单中…' : (clConfirmed ? '↻ 重跑澄清' : '发起多维澄清')}</button>
          <button type="button" class="sm-primary" data-plan-stage="2">进入产品定盘 →</button>
        </div>
      </div>
      <div class="studio-subtabs" role="tablist">
        <button type="button" class="studio-subtab${activeStep1Sub === 'clarify' ? ' is-active' : ''}" data-step1-sub="clarify">① 核心拍板 (${(clConfirmed?.confirmed_facts ?? []).length})</button>
        <button type="button" class="studio-subtab${activeStep1Sub === 'caps' ? ' is-active' : ''}" data-step1-sub="caps">② 5 维功能查漏板 (${capV1Count}/${caps.length})</button>
        <button type="button" class="studio-subtab${activeStep1Sub === 'sources' ? ' is-active' : ''}" data-step1-sub="sources">③ 背景资料与调研 (${modelSources.length})</button>
      </div>
      ${activeStep1Sub === 'clarify' ? step1ClarifyPane : activeStep1Sub === 'caps' ? capMatrixHtml : stage0Html}
    </section>`

    // Stage 2: Living Product Plan (Plan Mode Crown Jewel — entire plan visible inline + Exit Checklist + Lock CTA)
    const prodSpecs = board.productSpecialists ?? []
    const prdQ = board.prdQuality
    const prdTr = board.prdTraceability
    const capCov = board.capabilityCoverage
    const pendingClarifs = (latestSpec?.clarifications ?? []).filter(q => !q.answer)
    const inScopeList = latestSpec?.scope?.inScope ?? []
    const outScopeList = latestSpec?.scope?.outOfScope ?? []
    const bcList = latestSpec?.domainModel?.boundedContexts ?? []
    const msList = latestSpec?.milestones ?? []
    const northStar = latestSpec?.evolutionContract?.northStarFormula || latestSpec?.businessContext?.successMetrics?.[0]?.metric || ''
    const checkItems = [
      { ok: hasContext, label: hasContext ? `✓ Stage 0 资料/调研就绪（${modelSources.length} 份）` : '○ 建议先在 Stage 0 补齐资料或 AI 调研' },
      { ok: Boolean(clConfirmed), label: clConfirmed ? `✓ Gate 0 已澄清 ${(clConfirmed.confirmed_facts ?? []).length} 项事实` : '○ 尚未执行 Gate 0 澄清' },
      ...(capCov && capCov.totalV1 > 0 ? [{ ok: capCov.missing.length === 0, label: capCov.missing.length === 0 ? `✓ V1 必做能力 100% 覆盖（${capCov.coveredCount}/${capCov.totalV1}）` : `⚠ V1 能力覆盖率 ${capCov.coveragePct}%（尚缺 ${capCov.missing.length} 项）` }] : []),
      { ok: Boolean(prdQ && prdQ.totalScore >= 85), label: prdQ ? `${prdQ.totalScore >= 85 ? '✓' : '⚠'} PRD 6 维体检 ${prdQ.totalScore}/100 (${prdQ.grade})` : (planRunning ? '⏳ 正在生成 PRD 与 6 维体检…' : '○ 尚无 PRD 体检分') },
      { ok: hasPrd && pendingClarifs.length === 0, label: !hasPrd ? (planRunning ? '⏳ PRD 生成中，稍后核对分叉' : '○ 待生成 PRD') : (pendingClarifs.length === 0 ? '✓ PRD 关键分叉已全部拍板' : `⚠ PRD 尚有 ${pendingClarifs.length} 项关键分叉待拍板`) },
      { ok: Boolean(uiSpecArt && protoArt), label: uiRunning ? '⏳ Sora 正在细化交互细节与三端原型…' : (uiSpecArt && protoArt ? '✓ Sora 交互细节规格与三端原型已就绪' : (uiSpecArt ? '✓ 交互细节规格就绪（待补原型）' : '○ 待 Sora 补齐交互细节与三端原型')) },
      { ok: hasPrd && prodFresh, label: !hasPrd ? '○ 待 PRD 生成后由产品团评审' : (prodFresh ? '✓ 产品专家团已审当前版 PRD' : (prodDone ? '⚠ 产品专家团仅审过旧版 PRD' : '○ 产品专家团尚未评审')) },
    ]
    const capCoverageBanner = capCov && capCov.totalV1 > 0 ? `<div class="cap-cov-card ${capCov.missing.length === 0 ? 'is-full' : 'is-warn'}">
      <div class="cap-cov-head">
        <div>
          <strong>${capCov.missing.length === 0 ? '✅' : '⚠️'} V1 能力覆盖率门禁（Coverage Gate）：${capCov.coveredCount} / ${capCov.totalV1} 项已落地（${capCov.coveragePct}%）</strong>
          <p>${capCov.missing.length === 0 ? 'Stage 1 勾选的所有 V1 必做能力均已在当前 PRD / 交互规格中体现，无静默遗漏。' : `检测到 ${capCov.missing.length} 项已勾选的 V1 必做能力尚未在 PRD/交互规格中命中，建议修订 PRD 或调整 V1 清单：`}</p>
        </div>
        <button type="button" class="secondary" data-plan-stage="1">返回 Stage 1 调整勾选板</button>
      </div>
      ${capCov.missing.length ? `<div class="cap-missing-pills">
        ${capCov.missing.map(m => `<span class="cap-missing-pill"><b>${e(m.code)}</b> ${m.risk_level !== 'L0' ? `[${e(m.risk_level)}]` : ''} ${e(m.title)}</span>`).join('')}
      </div>` : ''}
    </div>` : ''
    const planRunningBanner = planRunning ? `<div class="plan-running-banner">
      <div>
        <strong>⏳ Maya 正在按您锁定的 ${(clConfirmed?.confirmed_facts ?? []).length || 8} 项确认事实编制 6 章节活体 PRD…</strong>
        <p>${e(activePlanRun?.detail || '正在综合调研简报与澄清约束编写完整 PRD（含战略 DDD、状态机、线框、EARS 与 AGI 演化契约），通常需 2–4 分钟，完成后会自动刷新落盘。')}</p>
      </div>
      <div class="row">
        <button type="button" class="secondary" data-page="chat">查看群聊实时动态 →</button>
      </div>
    </div>` : (uiRunning ? `<div class="plan-running-banner">
      <div>
        <strong>🎨 Sora 正在编写《交互细节与微交互规格书》并构建三端一体可点击 HTML 原型…</strong>
        <p>覆盖语音输入、点赞/点踩回流坏例闭环、坐席快捷键与运营管理后台，约 40–60 秒自动落盘。</p>
      </div>
      <div class="row">
        <button type="button" class="secondary" data-page="chat">查看群聊动态 →</button>
      </div>
    </div>` : '')
    const inlineFlowHtml = latestSpec ? `<div class="studio-inline-flow" id="studio-inline-flow">
      <div class="studio-inline-flow-head">
        <h3>交互式业务总流程与多端页面原型图（点击节点可展开详情）</h3>
        ${prdArt ? `<button type="button" class="secondary" data-form="viewArtifact" data-id="01-prd" data-extra="${e(prdArt.issue_id)}">在完整 PRD 中阅读 →</button>` : ''}
      </div>
      ${renderPrdDiagramBoard(latestSpec, board.prdTraceability)}
    </div>` : ''

    const stage2Html = `<section class="plan-stage-card">
      <div class="plan-stage-head">
        <div>
          <h2>Step 2 · 产品定盘（PRD · 流程图 · 可试玩原型）</h2>
          <p>聚焦三大核心产品交付物：结构化 PRD、可交互业务与页面流程图、高保真可试玩原型。</p>
        </div>
        <div class="row">
          ${pendingProp ? `<button type="button" class="sm-primary" data-quick-action="approvePlanOnly" data-id="${e(pendingProp.id)}" data-extra="${e(pendingProp.digest)}">锁定定盘并进入架构设计</button>` : `<button type="button" class="sm-primary" data-plan-stage="3">进入架构设计 →</button>`}
        </div>
      </div>

      ${planRunningBanner}
      ${capCov && capCov.missing.length > 0 ? `<div class="studio-cov-line">
        <span>Step 1 勾选的 <b>${capCov.totalV1}</b> 项 V1 能力当前 PRD 覆盖 <b>${capCov.coveragePct}%</b>（尚有 ${capCov.missing.length} 项待补：${e(capCov.missing.slice(0, 4).map(m => m.title).join('、'))}${capCov.missing.length > 4 ? '…' : ''}）</span>
        <button type="button" class="secondary" data-plan-stage="1" data-step1-sub="caps">去查漏板调整</button>
      </div>` : ''}

      <div class="hero-cards-3">
        <article class="hero-card">
          <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('fileText', 16)}</span>${prdQ ? `<span class="hero-meta-chip ${prdQ.totalScore >= 85 ? 'is-ok' : ''}">体检 ${prdQ.totalScore}/100 (${e(prdQ.grade)})</span>` : '<span class="hero-meta-chip">待生成</span>'}</div>
          <h3>结构化 PRD 文档</h3>
          <p>${hasPrd ? `提案 v${latestProp?.ordinal ?? 1} · 覆盖 ${bcList.length} 个限界上下文、${(latestSpec?.features ?? []).length} 条 EARS 验收需求与竞品取舍。` : '完成 Step 1 澄清后由 Maya 自动产出 6 章节活体 PRD。'}</p>
          <div class="hero-card-meta">
            ${inScopeList.length ? `<span class="hero-meta-chip">做 ${inScopeList.length} · 砍 ${outScopeList.length}</span>` : ''}
            ${prdTr ? `<span class="hero-meta-chip is-blue">可追溯 ${prdTr.coveragePercent ?? 0}%</span>` : ''}
          </div>
          <div class="hero-card-actions">
            ${prdArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="01-prd" data-extra="${e(prdArt.issue_id)}">${dsIcon('fileText', 14)}<span>阅读完整 PRD</span></button>` : (latestDonePlan ? button('采纳为 PRD', 'adopt', latestDonePlan.id) : '')}
            ${pendingProp ? `<button type="button" class="secondary" data-form="reviseProposalForm" data-id="${e(pendingProp.id)}">${dsIcon('refresh', 14)}<span>修订新版</span></button>` : ''}
          </div>
        </article>

        <article class="hero-card">
          <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('gitBranch', 16)}</span><span class="hero-meta-chip is-blue">内联可交互</span></div>
          <h3>业务总流程与页面原型图</h3>
          <p>多泳道核心业务流（含异常拦截与反馈回流）+ 核心页面信息架构骨架，下方直接展开查阅。</p>
          <div class="hero-card-meta">
            <span class="hero-meta-chip">点击节点展开 F1–F4</span>
            <span class="hero-meta-chip">点击页面查 P1–P5</span>
          </div>
          <div class="hero-card-actions">
            ${latestSpec ? `<button type="button" class="secondary" data-scroll-target="studio-inline-flow">${dsIcon('chevronDown', 14)}<span>定位到下方流程图</span></button>` : '<span class="hero-meta-chip">待 PRD 生成</span>'}
          </div>
        </article>

        <article class="hero-card">
          <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('layers', 16)}</span>${protoArt ? '<span class="hero-meta-chip is-ok">可点击试玩</span>' : '<span class="hero-meta-chip">待构建</span>'}</div>
          <h3>高保真可试玩交互原型</h3>
          <p>${protoArt ? '基于 Geist / Linear 精工原语与行业皮肤构建的真实状态驱动交互原型，附带完整微交互规格书。' : '由 Sora 基于 PRD 与同源 UI 原语库生成可试玩原型与开发级微交互规格。'}</p>
          <div class="hero-card-meta">
            ${uiSpecArt ? '<span class="hero-meta-chip is-blue">含微交互规格书</span>' : ''}
            ${protoArt ? '<span class="hero-meta-chip">桌面 / 手机双端</span>' : ''}
          </div>
          <div class="hero-card-actions">
            ${protoArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="01-prototype" data-extra="${e(protoArt.issue_id)}">${dsIcon('play', 14)}<span>试玩原型</span></button>` : ''}
            ${uiSpecArt ? `<button type="button" class="secondary" data-form="viewArtifact" data-id="01-interaction-spec" data-extra="${e(uiSpecArt.issue_id)}">${dsIcon('sparkles', 14)}<span>交互规格</span></button>` : ''}
            ${hasPrd ? `<button type="button" class="ghost" data-quick-action="runInteractionDesign" data-id="${e(selected)}"${uiRunning ? ' disabled' : ''}>${dsIcon('refresh', 14)}<span>${uiRunning ? '生成中…' : '重做'}</span></button>` : ''}
          </div>
        </article>
      </div>

      ${inlineFlowHtml}
    </section>`

    // Step 3: Generic Dynamic Architecture Design (① 架构选型澄清 & 影响 → ② 通用数据驱动总流程图 & 影响矩阵 → ③ 架构文档与四视图蓝图)
    const archProf = board.architectureProfile ?? { scaleTier: 'growth', qpsHint: '50–1,000 QPS', deployMode: 'saas', specialists: [], archChoices: {} }
    const scaleNames = { mvp: 'MVP 轻量验证', growth: '成长商用 SaaS', enterprise: '高并发企业级' }
    const archQ = board.architectureQuality
    const archCatalog = board.archDecisionCatalog ?? []
    const savedArchChoices = archProf.archChoices && typeof archProf.archChoices === 'object' ? archProf.archChoices : {}
    const archClList = board.archClarifications ?? []
    const archClRunning = archClList.some(c => c.state === 'queued' || c.state === 'running')
    const activeArchCl = archClList.find(c => (c.state === 'awaiting_user' || c.state === 'confirmed') && Array.isArray(c.questions) && c.questions.length > 0)
    const failedArchCl = !activeArchCl && !archClRunning ? archClList.find(c => c.state === 'failed') : null

    const activeQuestions = activeArchCl
      ? activeArchCl.questions
      : archCatalog.map(d => ({
          ...d,
          scope: ['backend_lang', 'deploy_mode', 'data_vector', 'data_storage'].includes(d.key) ? 'foundation' : 'domain',
        }))
    const activeAnswers = activeArchCl
      ? { ...savedArchChoices, ...(activeArchCl.answers && typeof activeArchCl.answers === 'object' ? activeArchCl.answers : {}) }
      : savedArchChoices
    const archChoicesLocked = Boolean((activeArchCl && activeArchCl.state === 'confirmed') || (!activeArchCl && Object.keys(savedArchChoices).length >= 4))
    if (activeStep3Sub === null) activeStep3Sub = archChoicesLocked ? 'flow' : 'clarify'

    const pickOptForQ = (q) => {
      if (!q || !Array.isArray(q.options) || !q.options.length) return null
      const v = activeAnswers[q.key]
      return q.options.find(o => o.value === v) || q.options.find(o => o.recommended) || q.options[0]
    }
    const pickedByKey = (key) => pickOptForQ(activeQuestions.find(q => q.key === key))
    const pLang = pickedByKey('backend_lang')
    const pDeploy = pickedByKey('deploy_mode')
    const pData = pickedByKey('data_storage') || pickedByKey('data_vector')

    const buildFallbackMasterFlow = () => ({
      lanes: [
        { id: 'L1', name: 'L1 触点层', sub: '多端界面入口' },
        { id: 'L2', name: 'L2 网关风控', sub: '鉴权/限流/守卫' },
        { id: 'L3', name: 'L3 核心业务', sub: pLang?.stackTag || '后端核心服务' },
        { id: 'L4', name: 'L4 存储部署', sub: pDeploy?.stackTag || '运行底座' },
      ],
      nodes: [
        { id: 'N1', lane: 'L1', title: '👤 主用户端', subtitle: '核心交互与状态反馈', kind: 'primary' },
        { id: 'N2', lane: 'L1', title: '🎧 协同工作台', subtitle: '人工处理与异常兜底', kind: 'primary' },
        { id: 'N3', lane: 'L1', title: '🛠️ 管理配置台', subtitle: '策略治理与数据看板', kind: 'primary' },
        { id: 'N4', lane: 'L2', title: '🔐 API 网关层', subtitle: '协议接入 / 限流 / 路由', kind: 'primary' },
        { id: 'N5', lane: 'L2', title: '🛡️ 安全风控守卫', subtitle: '敏感校验 / 频控 / 拦截', kind: 'risk' },
        { id: 'N6', lane: 'L2', title: '🧭 权限与事务墙', subtitle: 'RBAC / 幂等防重校验', kind: 'tx' },
        { id: 'N7', lane: 'L3', title: '⚙️ 核心领域服务', subtitle: '主业务流程与状态机', kind: 'primary', linkedQuestion: 'backend_lang' },
        { id: 'N8', lane: 'L3', title: '🧩 关键能力引擎', subtitle: '领域编排与外部集成', kind: 'primary' },
        { id: 'N9', lane: 'L3', title: '🧪 异步任务与治理', subtitle: '离线计算 / 审计回流', kind: 'async' },
        { id: 'N10', lane: 'L4', title: '🗄️ 核心数据存储', subtitle: '主库模型与索引', kind: 'infra', linkedQuestion: pData ? (activeQuestions.find(q => q.key === 'data_storage') ? 'data_storage' : 'data_vector') : undefined },
        { id: 'N11', lane: 'L4', title: '⚡ 缓存与轻队列', subtitle: '热点缓存 / 幂等键 / 异步队列', kind: 'infra' },
        { id: 'N12', lane: 'L4', title: '🚀 部署与可观测', subtitle: '容器编排 / Trace / 告警', kind: 'infra', linkedQuestion: 'deploy_mode' },
      ],
      edges: [
        { from: 'N1', to: 'N4', kind: 'sync', label: '主请求' },
        { from: 'N4', to: 'N5', kind: 'sync' },
        { from: 'N4', to: 'N7', kind: 'sync' },
        { from: 'N7', to: 'N8', kind: 'sync' },
        { from: 'N7', to: 'N10', kind: 'tx', label: '写事务' },
        { from: 'N8', to: 'N11', kind: 'sync' },
        { from: 'N1', to: 'N6', kind: 'tx', label: '高危确认' },
        { from: 'N6', to: 'N7', kind: 'tx' },
        { from: 'N5', to: 'N2', kind: 'fallback', label: '拦截兜底' },
        { from: 'N3', to: 'N6', kind: 'async' },
        { from: 'N6', to: 'N9', kind: 'async' },
        { from: 'N9', to: 'N8', kind: 'async', label: '策略回流' },
      ],
      legend: [
        { kind: 'sync', label: '同步主路径调用流' },
        { kind: 'tx', label: '强一致写事务与防重校验' },
        { kind: 'fallback', label: '高危拦截 / 降级兜底路径' },
        { kind: 'async', label: '异步任务 / 配置治理回流' },
      ],
    })

    const hasDynamicFlow = Boolean(activeArchCl?.master_flow && Array.isArray(activeArchCl.master_flow.nodes) && activeArchCl.master_flow.nodes.length >= 4)
    const activeFlowSpec = hasDynamicFlow ? activeArchCl.master_flow : buildFallbackMasterFlow()
    const archCov = board.archFlowCoverage ?? null
    const archDiff = board.archFlowDiff ?? null
    const allCapsMap = new Map((board.capabilities ?? []).map(c => [String(c.code || '').toUpperCase(), c]))

    // Reset stale node selection if switching projects or flows
    const activeNodeIds = new Set((activeFlowSpec.nodes ?? []).map(n => n.id))
    if (archSelectedNodeId && !activeNodeIds.has(archSelectedNodeId)) archSelectedNodeId = null
    if (archFaultNodeId && !activeNodeIds.has(archFaultNodeId)) archFaultNodeId = null

    lastArchExportCtx = {
      projectId: selected,
      projectName: board.project?.name || selected,
      flowSpec: activeFlowSpec,
      questions: activeQuestions,
      answers: activeAnswers,
      coverage: archCov,
    }

    const renderGenericArchFlowSvg = (flowSpec, questions, answers) => {
      const bandMeta = [
        { id: 'L1', y: 10, h: 92, fill: '#F8FAFC', stroke: '#E2E8F0', defName: 'L1 触点层', defSub: '客户端入口' },
        { id: 'L2', y: 132, h: 92, fill: '#EFF6FF', stroke: '#BFDBFE', defName: 'L2 网关风控', defSub: '鉴权/路由/守卫' },
        { id: 'L3', y: 254, h: 92, fill: '#F8FAFC', stroke: '#E2E8F0', defName: 'L3 核心业务', defSub: '领域服务层' },
        { id: 'L4', y: 376, h: 96, fill: '#F1F5F9', stroke: '#CBD5E1', defName: 'L4 存储部署', defSub: '数据与运行底座' },
      ]
      const rawLanes = Array.isArray(flowSpec?.lanes) ? flowSpec.lanes : []
      const rawNodes = Array.isArray(flowSpec?.nodes) ? flowSpec.nodes : []
      const rawEdges = Array.isArray(flowSpec?.edges) ? flowSpec.edges : []
      const rawLegend = Array.isArray(flowSpec?.legend) ? flowSpec.legend : []
      const rawProcessGroups = Array.isArray(flowSpec?.processGroups) ? flowSpec.processGroups : []
      const pgMap = new Map(rawProcessGroups.map(g => [g.id, g]))

      const pickedMap = new Map()
      const patchByNode = new Map()
      for (const q of (questions ?? [])) {
        const opts = Array.isArray(q.options) ? q.options : []
        const picked = opts.find(o => o.value === answers?.[q.key]) || opts.find(o => o.recommended) || opts[0]
        if (picked) {
          pickedMap.set(q.key, picked)
          if (picked.nodePatch?.nodeId && picked.nodePatch?.subtitle) {
            patchByNode.set(picked.nodePatch.nodeId, picked.nodePatch.subtitle)
          }
        }
      }

      // Compute fault blast radius if archFaultNodeId is active
      const impactedNodes = new Set()
      const fallbackEdgesActive = new Set()
      const faultNodeObj = archFaultNodeId ? rawNodes.find(n => n.id === archFaultNodeId) : null
      if (archFaultNodeId) {
        const queue = [archFaultNodeId]
        const seen = new Set([archFaultNodeId])
        while (queue.length) {
          const cur = queue.shift()
          for (const ed of rawEdges) {
            if (ed.from === cur && (ed.kind === 'sync' || ed.kind === 'tx' || !ed.kind) && !seen.has(ed.to)) {
              seen.add(ed.to)
              impactedNodes.add(ed.to)
              queue.push(ed.to)
            }
          }
        }
        rawEdges.forEach((ed, idx) => {
          if (ed.kind === 'fallback' && (ed.from === archFaultNodeId || ed.to === archFaultNodeId || impactedNodes.has(ed.from))) {
            fallbackEdgesActive.add(idx)
          }
        })
      }

      // Compute path-filter active nodes & edges
      const pathActiveNodes = new Set()
      if (archPathFilter) {
        for (const ed of rawEdges) {
          if ((ed.kind || 'sync') === archPathFilter) {
            pathActiveNodes.add(ed.from)
            pathActiveNodes.add(ed.to)
          }
        }
      }

      // Compute selected node direct neighbors
      const selNeighborNodes = new Set()
      if (archSelectedNodeId) {
        selNeighborNodes.add(archSelectedNodeId)
        for (const ed of rawEdges) {
          if (ed.from === archSelectedNodeId) selNeighborNodes.add(ed.to)
          if (ed.to === archSelectedNodeId) selNeighborNodes.add(ed.from)
        }
      }

      // Diff sets
      const addedSet = new Set((archDiff?.addedNodes ?? []).map(n => n.id))
      const changedSet = new Set((archDiff?.changedNodes ?? []).map(n => n.id))

      const areaX = 132
      const areaW = 892
      const gap = 18
      const nodeH = 66
      const pos = new Map()
      const nodeObjById = new Map()
      const laneBandsHtml = []
      const nodesHtml = []
      const pgBoxes = new Map()

      const tzMeta = {
        public: { label: '🌐 公网', stroke: '#2563EB', fill: '#EFF6FF' },
        dmz: { label: '🔐 DMZ', stroke: '#D97706', fill: '#FFFBEB' },
        vpc: { label: '🏢 VPC', stroke: '#0F766E', fill: '#ECFDF5' },
        external: { label: '☁️ 外部', stroke: '#DC2626', fill: '#FEF2F2' },
      }

      bandMeta.forEach((bm, li) => {
        const lObj = rawLanes.find(l => String(l.id || '').toUpperCase() === bm.id) || rawLanes[li]
        let lSub = String(lObj?.sub || bm.defSub)
        if (bm.id === 'L3' && pickedMap.get('backend_lang')?.stackTag) lSub = pickedMap.get('backend_lang').stackTag
        if (bm.id === 'L4' && pickedMap.get('deploy_mode')?.stackTag) lSub = pickedMap.get('deploy_mode').stackTag
        laneBandsHtml.push(
          `<rect x="8" y="${bm.y}" width="1024" height="${bm.h}" rx="10" fill="${bm.fill}" stroke="${bm.stroke}"/>`,
          `<text x="18" y="${bm.y + 30}" class="af-lane">${e(String(lObj?.name || bm.defName).slice(0, 11))}</text>`,
          `<text x="18" y="${bm.y + 49}" class="af-lanesub">${e(String(lSub).slice(0, 14))}</text>`,
        )
        const laneNodes = rawNodes.filter(n => String(n.lane || '').toUpperCase() === bm.id).slice(0, 4)
        const cnt = laneNodes.length || 1
        const w = Math.floor((areaW - gap * (cnt - 1)) / cnt)
        const ny = bm.y + Math.floor((bm.h - nodeH) / 2)
        const maxTitleChars = cnt >= 4 ? 12 : cnt === 3 ? 17 : 26
        const maxLineChars = cnt >= 4 ? 17 : cnt === 3 ? 24 : 34

        laneNodes.forEach((n, ni) => {
          const nx = areaX + ni * (w + gap)
          const pgId = n.processGroup || (bm.id === 'L1' ? 'client-web' : bm.id === 'L4' ? 'data-infra' : 'core-api')
          const tzId = n.trustZone || (bm.id === 'L1' ? 'public' : bm.id === 'L2' ? 'dmz' : 'vpc')
          pos.set(n.id, { x: nx, y: ny, w, h: nodeH, cx: Math.round(nx + w / 2), cy: Math.round(ny + nodeH / 2), laneIdx: li, colIdx: ni, pgId, tzId })
          nodeObjById.set(n.id, { ...n, processGroup: pgId, trustZone: tzId })

          if (!pgBoxes.has(pgId)) pgBoxes.set(pgId, { id: pgId, minX: nx, minY: ny, maxX: nx + w, maxY: ny + nodeH, count: 0 })
          const pgb = pgBoxes.get(pgId)
          pgb.minX = Math.min(pgb.minX, nx)
          pgb.minY = Math.min(pgb.minY, ny)
          pgb.maxX = Math.max(pgb.maxX, nx + w)
          pgb.maxY = Math.max(pgb.maxY, ny + nodeH)
          pgb.count++

          const linkedOpt = n.linkedQuestion ? pickedMap.get(n.linkedQuestion) : null
          const isDarkAnchor = bm.id === 'L4' && ni === laneNodes.length - 1 && archViewMode === 'topology' && !archFaultNodeId
          const kind = String(n.kind || 'primary')
          let boxFill = '#FFFFFF', boxStroke = '#CBD5E1', boxSw = '1.3', boxDash = ''
          if (isDarkAnchor) { boxFill = '#0F172A'; boxStroke = '#0F172A'; boxSw = '1.4' }
          else if (archViewMode === 'trust') {
            const tzm = tzMeta[tzId] || tzMeta.vpc
            boxFill = tzm.fill; boxStroke = tzm.stroke; boxSw = '1.6'
          } else if (kind === 'risk') { boxFill = '#FEF2F2'; boxStroke = '#FCA5A5'; boxSw = '1.5' }
          else if (kind === 'tx') { boxFill = '#FFFBEB'; boxStroke = '#FCD34D'; boxSw = '1.5' }
          else if (kind === 'async') { boxFill = '#ECFDF5'; boxStroke = '#6EE7B7'; boxSw = '1.5' }
          else if (kind === 'infra') { boxFill = '#FFFFFF'; boxStroke = '#334155'; boxSw = '1.4' }
          else if (linkedOpt || ni === 0) { boxFill = '#FFFFFF'; boxStroke = '#2563EB'; boxSw = '1.6' }

          // Fault injection & Diff overrides
          const isFaultSrc = archFaultNodeId === n.id
          const isImpacted = impactedNodes.has(n.id)
          if (isFaultSrc) { boxFill = '#FEE2E2'; boxStroke = '#DC2626'; boxSw = '2.4' }
          else if (isImpacted) { boxFill = '#FFF1F2'; boxStroke = '#EF4444'; boxSw = '1.9'; boxDash = ' stroke-dasharray="4 3"' }
          else if (archShowDiff && addedSet.has(n.id)) { boxStroke = '#059669'; boxSw = '2.2' }
          else if (archShowDiff && changedSet.has(n.id)) { boxStroke = '#D97706'; boxSw = '2.2' }

          const isSelected = archSelectedNodeId === n.id
          let dimCls = ''
          if (archFaultNodeId && !isFaultSrc && !isImpacted && !rawEdges.some((ed, idx) => fallbackEdgesActive.has(idx) && (ed.from === n.id || ed.to === n.id))) {
            dimCls = ' is-dim'
          } else if (archPathFilter && !pathActiveNodes.has(n.id)) {
            dimCls = ' is-dim'
          } else if (archSelectedNodeId && !archFaultNodeId && !archPathFilter && !selNeighborNodes.has(n.id)) {
            dimCls = ' is-dim'
          }

          const rawTitle = String(n.title || n.id)
          const rawSub = patchByNode.get(n.id) || String(n.subtitle || '')
          const stackTag = linkedOpt ? String(linkedOpt.stackTag || '') : ''
          const clip = (s, lim) => s.length > lim ? s.slice(0, lim - 1) + '…' : s
          const titleCls = isDarkAnchor ? 'af-title-inv' : 'af-title'
          const subCls = isDarkAnchor ? 'af-sub-inv' : 'af-sub'
          const tagCls = isDarkAnchor ? 'af-tag-inv' : 'af-tag'

          // Top-right micro badge (Fault > Diff > Trust > Latency)
          let badgeHtml = ''
          if (isFaultSrc) {
            badgeHtml = `<rect x="${nx + w - 58}" y="${ny + 6}" width="52" height="16" rx="4" fill="#DC2626"/><text x="${nx + w - 32}" y="${ny + 17}" text-anchor="middle" class="af-badge-inv">💥 故障源</text>`
          } else if (isImpacted) {
            badgeHtml = `<rect x="${nx + w - 58}" y="${ny + 6}" width="52" height="16" rx="4" fill="#FEE2E2" stroke="#EF4444" stroke-width="0.7"/><text x="${nx + w - 32}" y="${ny + 17}" text-anchor="middle" class="af-badge-red">⚠️ 受波及</text>`
          } else if (archShowDiff && addedSet.has(n.id)) {
            badgeHtml = `<rect x="${nx + w - 42}" y="${ny + 6}" width="36" height="16" rx="4" fill="#059669"/><text x="${nx + w - 24}" y="${ny + 17}" text-anchor="middle" class="af-badge-inv">+新增</text>`
          } else if (archShowDiff && changedSet.has(n.id)) {
            badgeHtml = `<rect x="${nx + w - 42}" y="${ny + 6}" width="36" height="16" rx="4" fill="#D97706"/><text x="${nx + w - 24}" y="${ny + 17}" text-anchor="middle" class="af-badge-inv">~变更</text>`
          } else if (archViewMode === 'trust') {
            const tzm = tzMeta[tzId] || tzMeta.vpc
            badgeHtml = `<rect x="${nx + w - 54}" y="${ny + 6}" width="48" height="16" rx="4" fill="#FFFFFF" stroke="${tzm.stroke}" stroke-width="0.8"/><text x="${nx + w - 30}" y="${ny + 17}" text-anchor="middle" class="af-badge-dk">${e(tzm.label)}</text>`
          } else if (archShowLatency && typeof n.latencyMs === 'number' && n.latencyMs > 0) {
            const hot = n.latencyMs >= 300
            const lText = `${n.latencyMs}ms`
            const bw = Math.max(36, lText.length * 6.5 + 10)
            badgeHtml = `<rect x="${nx + w - bw - 6}" y="${ny + 6}" width="${bw}" height="15" rx="4" fill="${hot ? '#FEE2E2' : (isDarkAnchor ? '#1E293B' : '#EFF6FF')}" stroke="${hot ? '#EF4444' : '#93C5FD'}" stroke-width="0.7"/><text x="${nx + w - bw / 2 - 6}" y="${ny + 16.5}" text-anchor="middle" class="${hot ? 'af-badge-red' : (isDarkAnchor ? 'af-badge-inv' : 'af-badge-blue')}">${e(lText)}</text>`
          }

          const innerText = stackTag
            ? `<text x="${nx + 12}" y="${ny + 21}" class="${titleCls}">${e(clip(rawTitle, maxTitleChars))}</text>` +
              `<text x="${nx + 12}" y="${ny + 39}" class="${tagCls}">⚡ ${e(clip(stackTag, maxLineChars - 2))}</text>` +
              `<text x="${nx + 12}" y="${ny + 55}" class="${subCls}">${e(clip(rawSub, maxLineChars))}</text>`
            : `<text x="${nx + 12}" y="${ny + 26}" class="${titleCls}">${e(clip(rawTitle, maxTitleChars))}</text>` +
              `<text x="${nx + 12}" y="${ny + 48}" class="${subCls}">${e(clip(rawSub, maxLineChars))}</text>`

          const selHalo = isSelected ? `<rect x="${nx - 3}" y="${ny - 3}" width="${w + 6}" height="${nodeH + 6}" rx="10" fill="none" stroke="#2563EB" stroke-width="2.2"/>` : ''
          nodesHtml.push(
            `<g class="af-node is-clickable${dimCls}${isSelected ? ' is-selected' : ''}" data-arch-node="${e(n.id)}" role="button" tabindex="0"><title>点击查看「${e(rawTitle)}」研发实现与上下游详情</title>`,
            selHalo,
            `<rect x="${nx}" y="${ny}" width="${w}" height="${nodeH}" rx="8" fill="${boxFill}" stroke="${boxStroke}" stroke-width="${boxSw}"${boxDash}/>`,
            innerText,
            badgeHtml,
            `</g>`,
          )
        })
      })

      // Process Boundary Dashed Boxes (rendered when archViewMode === 'process')
      const processOverlayHtml = []
      if (archViewMode === 'process') {
        const pgColors = ['#2563EB', '#0F766E', '#7C3AED', '#D97706', '#475569']
        let ci = 0
        for (const [pgId, box] of pgBoxes) {
          const col = pgColors[ci % pgColors.length]
          ci++
          const meta = pgMap.get(pgId)
          const lbl = `📦 ${meta?.label || pgId} (${box.count}模块${box.count > 1 ? '同进程' : ''})`
          const lw = Math.min(260, Math.max(120, lbl.length * 8.5 + 16))
          processOverlayHtml.push(
            `<rect x="${box.minX - 6}" y="${box.minY - 7}" width="${box.maxX - box.minX + 12}" height="${box.maxY - box.minY + 14}" rx="11" fill="${col}" fill-opacity="0.05" stroke="${col}" stroke-width="1.6" stroke-dasharray="6 4"/>`,
            `<rect x="${box.maxX - lw + 4}" y="${box.minY - 15}" width="${lw}" height="17" rx="4" fill="${col}"/>`,
            `<text x="${box.maxX - lw / 2 + 4}" y="${box.minY - 3.5}" text-anchor="middle" class="af-badge-inv">${e(lbl.slice(0, 26))}</text>`,
          )
        }
      }

      const edgeStyle = {
        sync: { color: '#2563EB', marker: 'af-blue', dash: '' },
        tx: { color: '#D97706', marker: 'af-amber', dash: '' },
        fallback: { color: '#DC2626', marker: 'af-red', dash: ' stroke-dasharray="5 3"' },
        async: { color: '#0F766E', marker: 'af-green', dash: ' stroke-dasharray="5 3"' },
      }
      const outUse = new Map()
      const inUse = new Map()
      const gutterPills = new Map()
      const edgesHtml = []
      const labelsHtml = []

      const tryPlacePill = (gutterKey, lx, ly, lbl, color, dim) => {
        const clean = String(lbl || '').trim().slice(0, 8)
        if (!clean) return
        const pw = Math.max(42, clean.length * 10 + 12)
        const used = gutterPills.get(gutterKey) || []
        const x1 = lx - pw / 2
        const x2 = lx + pw / 2
        if (used.some(u => !(x2 + 6 < u.x1 || x1 - 6 > u.x2))) return
        used.push({ x1, x2 })
        gutterPills.set(gutterKey, used)
        labelsHtml.push(
          `<g class="${dim ? 'is-dim' : ''}">`,
          `<rect x="${Math.round(x1)}" y="${Math.round(ly - 8)}" width="${pw}" height="16" rx="4" fill="#FFFFFF" stroke="${color}" stroke-width="0.8"/>`,
          `<text x="${Math.round(lx)}" y="${Math.round(ly + 3)}" text-anchor="middle" class="af-edge-lbl">${e(clean)}</text>`,
          `</g>`,
        )
      }

      rawEdges.forEach((ed, eIdx) => {
        const a = pos.get(ed.from)
        const b = pos.get(ed.to)
        if (!a || !b) return
        const kind = ed.kind || 'sync'
        const st = edgeStyle[kind] || edgeStyle.sync
        const oi = outUse.get(ed.from) || 0
        const ii = inUse.get(ed.to) || 0
        outUse.set(ed.from, oi + 1)
        inUse.set(ed.to, ii + 1)
        const oShift = ((oi % 3) - 1) * 18
        const iShift = ((ii % 3) - 1) * 18

        let edgeDim = false
        let edgeStrokeW = '1.8'
        let edgeColor = st.color
        let edgeMarker = st.marker
        if (archFaultNodeId) {
          const isBlastEdge = (ed.from === archFaultNodeId || impactedNodes.has(ed.from)) && (kind === 'sync' || kind === 'tx') && impactedNodes.has(ed.to)
          const isFbEdge = fallbackEdgesActive.has(eIdx)
          if (isBlastEdge) { edgeColor = '#DC2626'; edgeMarker = 'af-red'; edgeStrokeW = '2.4' }
          else if (isFbEdge) { edgeColor = '#059669'; edgeMarker = 'af-green'; edgeStrokeW = '2.6' }
          else edgeDim = true
        } else if (archPathFilter) {
          if (kind !== archPathFilter) edgeDim = true
          else edgeStrokeW = '2.4'
        } else if (archSelectedNodeId) {
          if (ed.from !== archSelectedNodeId && ed.to !== archSelectedNodeId) edgeDim = true
          else edgeStrokeW = '2.3'
        }

        let d = ''
        if (a.laneIdx === b.laneIdx) {
          const adjacent = Math.abs(a.colIdx - b.colIdx) === 1
          if (adjacent) {
            const goRight = a.cx <= b.cx
            const x1 = goRight ? a.x + a.w : a.x
            const x2 = goRight ? b.x - 2 : b.x + b.w + 2
            const yy = a.cy + ((oi % 2) === 0 ? -5 : 7)
            d = `M${x1},${yy} L${x2},${yy}`
          } else {
            const x1 = Math.max(a.x + 18, Math.min(a.x + a.w - 18, a.cx + oShift))
            const x2 = Math.max(b.x + 18, Math.min(b.x + b.w - 18, b.cx + iShift))
            const gY = a.laneIdx < 3
              ? bandMeta[a.laneIdx].y + bandMeta[a.laneIdx].h + 15
              : bandMeta[a.laneIdx].y - 15
            const y1 = a.laneIdx < 3 ? a.y + a.h : a.y
            const y2 = a.laneIdx < 3 ? b.y + b.h + 2 : b.y - 2
            d = `M${x1},${y1} L${x1},${gY} L${x2},${gY} L${x2},${y2}`
            if (ed.label) tryPlacePill(`g${a.laneIdx}`, Math.round((x1 + x2) / 2), gY, ed.label, edgeColor, edgeDim)
          }
        } else if (a.laneIdx < b.laneIdx) {
          const x1 = Math.max(a.x + 18, Math.min(a.x + a.w - 18, a.cx + oShift))
          const y1 = a.y + a.h
          const x2 = Math.max(b.x + 18, Math.min(b.x + b.w - 18, b.cx + iShift))
          const y2 = b.y - 2
          const gutterY = bandMeta[a.laneIdx].y + bandMeta[a.laneIdx].h + 15
          d = Math.abs(x1 - x2) < 8
            ? `M${x1},${y1} L${x2},${y2}`
            : `M${x1},${y1} L${x1},${gutterY} L${x2},${gutterY} L${x2},${y2}`
          if (ed.label && b.laneIdx - a.laneIdx === 1) {
            tryPlacePill(`d${a.laneIdx}`, Math.round((x1 + x2) / 2), gutterY, ed.label, edgeColor, edgeDim)
          }
        } else {
          const x1 = Math.max(a.x + 18, Math.min(a.x + a.w - 18, a.cx + oShift))
          const y1 = a.y
          const x2 = Math.max(b.x + 18, Math.min(b.x + b.w - 18, b.cx + iShift))
          const y2 = b.y + b.h + 2
          const gutterY = bandMeta[a.laneIdx].y - 15
          d = Math.abs(x1 - x2) < 8
            ? `M${x1},${y1} L${x2},${y2}`
            : `M${x1},${y1} L${x1},${gutterY} L${x2},${gutterY} L${x2},${y2}`
          if (ed.label && a.laneIdx - b.laneIdx === 1) {
            tryPlacePill(`d${b.laneIdx}`, Math.round((x1 + x2) / 2), gutterY, ed.label, edgeColor, edgeDim)
          }
        }
        edgesHtml.push(`<path class="${edgeDim ? 'is-dim' : ''}" d="${d}" stroke="${edgeColor}" stroke-width="${edgeStrokeW}" fill="none"${st.dash} marker-end="url(#${edgeMarker})"><title>${e(ed.label || `${ed.from} → ${ed.to}`)}${ed.latencyMs ? ` (${ed.latencyMs}ms)` : ''}</title></path>`)
      })

      const legendItems = rawLegend.length ? rawLegend : [
        { kind: 'sync', label: '同步主路径调用流' },
        { kind: 'tx', label: '强一致事务与防重校验' },
        { kind: 'fallback', label: '高危拦截 / 降级兜底路径' },
        { kind: 'async', label: '异步任务 / 离线治理回流' },
      ]
      const dotCls = { sync: 'is-blue', tx: 'is-amber', fallback: 'is-red', async: 'is-green' }

      // Fault simulation diagnostic banner
      const faultBannerHtml = faultNodeObj ? (() => {
        const hasFb = fallbackEdgesActive.size > 0 || Boolean(faultNodeObj.fallbackNote)
        const impactedTitles = [...impactedNodes].map(id => nodeObjById.get(id)?.title || id)
        return `<div class="arch-fault-banner${hasFb ? '' : ' is-spof'}">
          <div>
            <strong>💥 故障推演：「${e(faultNodeObj.title)}」宕机 / 超时</strong>
            <p>波及下游 <b>${impactedTitles.length}</b> 个节点${impactedTitles.length ? `（${e(impactedTitles.join(' → '))}）` : '（终端节点，无下游扩散）'} · ${hasFb ? `✅ 降级兜底：${e(faultNodeObj.fallbackNote || '已配置降级边（图上绿色加粗）')}` : '⚠️ 单点风险（SPOF）：未检测到降级边或熔断策略，建议补充兜底路径！'}</p>
          </div>
          <button type="button" class="secondary" data-arch-fault="">退出推演</button>
        </div>`
      })() : ''

      // Selected Node Engineering Drawer
      const selNode = archSelectedNodeId ? nodeObjById.get(archSelectedNodeId) : null
      const drawerHtml = selNode ? (() => {
        const linkedOpt = selNode.linkedQuestion ? pickedMap.get(selNode.linkedQuestion) : null
        const pgMeta = pgMap.get(selNode.processGroup)
        const tzm = tzMeta[selNode.trustZone] || tzMeta.vpc
        const upstreams = rawEdges.filter(ed => ed.to === selNode.id).map(ed => `${nodeObjById.get(ed.from)?.title || ed.from}${ed.label ? `(${ed.label})` : ''}`)
        const downstreams = rawEdges.filter(ed => ed.from === selNode.id).map(ed => `${nodeObjById.get(ed.to)?.title || ed.to}${ed.label ? `(${ed.label})` : ''}`)
        const mappedCaps = (archCov?.covered ?? [])
          .filter(c => (c.nodeIds ?? []).includes(selNode.id))
          .map(c => ({ code: c.code, title: c.title }))
        const explicitCaps = (selNode.capabilities ?? []).map(code => {
          const hit = allCapsMap.get(String(code).toUpperCase())
          return { code, title: hit?.title || code }
        })
        const capChips = (explicitCaps.length ? explicitCaps : mappedCaps).slice(0, 8)
        const isFaultOn = archFaultNodeId === selNode.id
        return `<div class="arch-node-drawer">
          <div class="arch-drawer-head">
            <div>
              <strong>🧩 ${e(selNode.title)}</strong>
              <span class="hero-meta-chip">${e(selNode.lane)}</span>
              ${linkedOpt ? `<span class="hero-meta-chip is-blue">⚡ ${e(linkedOpt.stackTag)}</span>` : ''}
              <span class="hero-meta-chip">📦 ${e(pgMeta?.label || selNode.processGroup)}</span>
              <span class="hero-meta-chip">${e(tzm.label)}</span>
              ${selNode.latencyMs ? `<span class="hero-meta-chip">⏱ ${selNode.latencyMs}ms</span>` : ''}
            </div>
            <div class="row">
              <button type="button" class="${isFaultOn ? 'sm-primary' : 'secondary'}" data-arch-fault="${e(isFaultOn ? '' : selNode.id)}">${isFaultOn ? '✓ 正在模拟故障' : '💥 模拟此节点故障'}</button>
              <button type="button" class="secondary" data-arch-select="">✕ 关闭</button>
            </div>
          </div>
          <div class="arch-drawer-grid">
            <div class="arch-drawer-cell">
              <small>📁 建议代码目录 & 进程说明</small>
              <code>${e(selNode.codeDir || `apps/${selNode.processGroup}/${selNode.id.toLowerCase()}`)}</code>
              <span>${e(pgMeta?.note || selNode.subtitle || '核心职责模块')}</span>
            </div>
            <div class="arch-drawer-cell">
              <small>🔌 核心接口 / 通信协议</small>
              <div class="arch-chip-row">${(selNode.apis?.length ? selNode.apis : ['内部模块调用 / 待细分']).map(a => `<code class="arch-code-chip">${e(a)}</code>`).join('')}</div>
            </div>
            <div class="arch-drawer-cell">
              <small>🗄️ 数据表读写归属</small>
              <div class="arch-chip-row">${(selNode.tables?.length ? selNode.tables : ['无直接落库 / 经领域层访问']).map(t => `<code class="arch-code-chip">${e(t)}</code>`).join('')}</div>
            </div>
            <div class="arch-drawer-cell">
              <small>🔗 上下游调用 & 故障降级策略</small>
              <span><b>上游：</b>${e(upstreams.join('、') || '入口节点')} → <b>下游：</b>${e(downstreams.join('、') || '终端存储/输出')}</span>
              <span><b>🛡️ 降级：</b>${e(selNode.fallbackNote || '建议点击上方「重新动态出题」自动补全节点降级策略')}</span>
            </div>
          </div>
          ${capChips.length ? `<div class="arch-drawer-caps">
            <small>🎯 承接的 Step 1 V1 必做能力（${capChips.length} 项）：</small>
            <div class="arch-chip-row">${capChips.map(c => `<span class="hero-meta-chip is-ok">${e(c.code)} ${e(c.title)}</span>`).join('')}</div>
          </div>` : ''}
        </div>`
      })() : `<p class="arch-click-hint">💡 提示：点击图中任意节点可下钻查看「代码目录 / API / 数据表 / V1 能力映射」并模拟节点故障；点击下方图例可单独聚焦一条业务链路。</p>`

      // SLA Latency Summary Pill
      const lat = archCov?.latency
      const slaBadge = lat && lat.syncNodeCount > 0
        ? `<span class="hero-meta-chip ${lat.overBudget ? 'is-warn' : 'is-ok'}">⏱ 同步预算 ${lat.syncTotalMs}ms / SLA ≤${lat.slaTargetMs}ms ${lat.overBudget ? '⚠️ 超标' : '✓'}</span>`
        : ''

      return `<div class="arch-svg-wrap">
        <div class="arch-sandbox-bar">
          <div class="arch-view-pills" role="group" aria-label="架构视角切换">
            <button type="button" class="arch-pill${archViewMode === 'topology' ? ' is-on' : ''}" data-arch-view="topology">调用拓扑</button>
            <button type="button" class="arch-pill${archViewMode === 'process' ? ' is-on' : ''}" data-arch-view="process">进程边界</button>
            <button type="button" class="arch-pill${archViewMode === 'trust' ? ' is-on' : ''}" data-arch-view="trust">信任边界</button>
          </div>
          <div class="arch-overlay-tools">
            <button type="button" class="arch-pill${archShowLatency ? ' is-on' : ''}" data-arch-toggle="latency">延迟标注</button>
            ${archDiff?.hasDiff ? `<button type="button" class="arch-pill${archShowDiff ? ' is-on' : ''}" data-arch-toggle="diff">演进 Diff (+${archDiff.addedNodes.length}/~${archDiff.changedNodes.length})</button>` : ''}
            ${(archPathFilter || archSelectedNodeId || archFaultNodeId) ? '<button type="button" class="arch-pill" data-arch-reset="1">↺ 清除高亮</button>' : ''}
            ${slaBadge}
          </div>
          <div class="arch-export-tools">
            <button type="button" class="arch-pill" data-arch-export="svg">SVG</button>
            <button type="button" class="arch-pill" data-arch-export="mermaid">Mermaid</button>
            <button type="button" class="arch-pill" data-arch-export="json">JSON 契约</button>
          </div>
        </div>
        ${faultBannerHtml}
        <svg id="arch-master-svg" class="arch-flow-svg" viewBox="0 0 1040 482" role="img" aria-label="系统技术架构总流程图">
          <defs>
            <marker id="af-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#2563EB"/></marker>
            <marker id="af-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#D97706"/></marker>
            <marker id="af-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#DC2626"/></marker>
            <marker id="af-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" fill="#0F766E"/></marker>
          </defs>
          ${laneBandsHtml.join('\n')}
          ${processOverlayHtml.join('\n')}
          ${edgesHtml.join('\n')}
          ${nodesHtml.join('\n')}
          ${labelsHtml.join('\n')}
        </svg>
        <div class="arch-svg-legend">
          ${legendItems.map(lg => `<button type="button" class="arch-legend-btn${archPathFilter === lg.kind ? ' is-on' : ''}" data-arch-path="${e(lg.kind)}"><i class="af-dot ${dotCls[lg.kind] || 'is-blue'}"></i> ${e(lg.label)}</button>`).join('')}
        </div>
        ${drawerHtml}
      </div>`
    }

    const renderArchQCard = (def) => {
      const picked = pickOptForQ(def)
      const curVal = picked?.value
      return `<div class="arch-dec-card">
        <div class="arch-dec-head">
          <div class="arch-dec-title-row">
            <strong>${e(def.title)}</strong>
            <span class="hero-meta-chip${def.scope === 'domain' ? ' is-blue' : ''}">${def.scope === 'domain' ? '🎯 本项目领域分叉' : '🧱 通用底座'} · ${e(def.category || '')}</span>
          </div>
          <small>${e(def.whyItMatters || '')}</small>
        </div>
        <div class="arch-opt-grid">
          ${(def.options ?? []).map(opt => `<label class="arch-opt${curVal === opt.value ? ' is-picked' : ''}">
            <input type="radio" name="arch_${e(def.key)}" value="${e(opt.value)}"${curVal === opt.value ? ' checked' : ''}>
            <div class="arch-opt-body">
              <div class="arch-opt-top">
                <b>${e(opt.label)}</b>
                ${opt.recommended ? '<span class="hero-meta-chip is-blue">推荐</span>' : ''}
              </div>
              <div class="arch-opt-lines">
                ${opt.pros ? `<span><b>✅ 收益：</b>${e(opt.pros)}</span>` : ''}
                ${opt.tradeoff ? `<span><b>⚠️ 代价：</b>${e(opt.tradeoff)}</span>` : ''}
                ${opt.implImpact ? `<span><b>🔧 实现影响：</b>${e(opt.implImpact)}</span>` : ''}
              </div>
              <div class="arch-opt-pills">
                ${opt.latencyHint ? `<span class="hero-meta-chip">⏱ ${e(opt.latencyHint)}</span>` : ''}
                ${opt.costHint ? `<span class="hero-meta-chip">💰 ${e(opt.costHint)}</span>` : ''}
              </div>
            </div>
          </label>`).join('')}
        </div>
      </div>`
    }

    const foundationQs = activeQuestions.filter(q => q.scope === 'foundation')
    const domainQs = activeQuestions.filter(q => q.scope !== 'foundation')

    const step3ClarifyPane = `<div class="arch-clarify-wrap">
      <form class="arch-gen-bar" data-submit="startArchClarification">
        <input type="text" name="focus" placeholder="可选补充架构侧重点（如：团队主用 Go / 需私有化交付 / 高并发防超卖 / 低延迟要求）" value="${e(activeArchCl?.focus || '')}">
        <button type="submit" class="sm-primary"${archClRunning ? ' disabled' : ''}>${archClRunning ? '🧭 动态生成中…' : (activeArchCl ? '↻ 按最新 PRD 重新动态出题与绘图' : '🧭 动态生成本项目架构澄清与总流程图')}</button>
      </form>

      ${archClRunning ? `<div class="plan-running-banner">
        <div>
          <strong>🧭 Ethan 正在结合本项目 PRD 与 V1 能力清单，动态推导「通用底座 + 本项目领域分叉」选型题并构建 4 层架构总流程图…</strong>
          <p>预计 20–40 秒自动呈现在下方，绝不套用无关项目模板。</p>
        </div>
        <button type="button" class="secondary" data-page="chat">查看进度 →</button>
      </div>` : ''}

      ${failedArchCl ? `<div class="studio-cov-line"><span>⚠️ 上次动态生成架构澄清未成功：${e(failedArchCl.custom_notes || '请重试')}</span></div>` : ''}

      <form class="arch-choice-form" data-submit="${activeArchCl ? 'submitArchClarification' : 'saveArchitectureChoices'}"${activeArchCl ? ` data-arch-clarify-id="${e(activeArchCl.id)}"` : ''}>
        <div class="arch-choice-banner">
          <div>
            <strong>${activeArchCl ? `🧭 本项目动态架构选型澄清单（${foundationQs.length} 项通用底座 + ${domainQs.length} 项领域分叉）` : '🧭 架构选型基础预设（建议点击上方按钮，让 Ethan 按本项目 PRD 动态出题与绘图）'}</strong>
            <p>每项均列出「收益 / 代价 / 代码实现影响 / 延迟 / 成本」5 维对照，锁定后自动联动右侧总流程图与 8 章架构定稿。</p>
          </div>
          ${archChoicesLocked ? `<span class="hero-meta-chip is-ok">✓ 已锁定 ${activeQuestions.length} 项选型</span>` : '<span class="hero-meta-chip">待拍板确认</span>'}
        </div>

        ${foundationQs.length ? `<div class="arch-group-label">🧱 第一部分：通用技术底座选型（适用于所有项目 · 语言 / 部署 / 存储）</div>
        <div class="arch-decision-list">${foundationQs.map(renderArchQCard).join('')}</div>` : ''}

        ${domainQs.length ? `<div class="arch-group-label">🎯 第二部分：本项目领域关键架构分叉（基于当前 PRD 与 V1 能力动态推导）</div>
        <div class="arch-decision-list">${domainQs.map(renderArchQCard).join('')}</div>` : ''}

        ${activeArchCl ? `<label class="arch-notes-box">
          <span>补充架构约束或团队背景（可选，将直接写入架构定稿硬约束）</span>
          <input type="text" name="customNotes" value="${e(activeArchCl.custom_notes || '')}" placeholder="例如：团队已有现成 RDS / 预算不超过 5000 元/月 / 必须支持国密或信创">
        </label>` : ''}

        <div class="arch-choice-foot">
          <button type="submit" class="secondary" data-arch-regen="0">✅ 锁定选型并更新流程图与影响矩阵</button>
          <button type="submit" class="sm-primary" data-arch-regen="1"${archRunning ? ' disabled' : ''}>${archRunning ? '⚔️ 正在重生成架构…' : '🚀 锁定选型并重生成 8 章文档与蓝图'}</button>
        </div>
        <p class="form-error" aria-live="polite"></p>
      </form>
    </div>`

    const covGateHtml = archCov ? `<details class="arch-cov-box"${archCov.uncovered.length > 0 || archCov.orphanNodes.length > 0 ? '' : ''}>
      <summary>
        <span>
          📊 <b>全链路覆盖校验</b>：Step 1 必做能力落位架构图 <b>${archCov.coveredCount}/${archCov.totalV1} (${archCov.coveragePct}%)</b>
          ${archCov.uncovered.length > 0 ? `<span class="hero-meta-chip is-warn">⚠️ ${archCov.uncovered.length} 项待落位</span>` : '<span class="hero-meta-chip is-ok">✓ 全量落位</span>'}
          ${archCov.orphanNodes.length > 0 ? `<span class="hero-meta-chip">🧩 ${archCov.orphanNodes.length} 个孤儿节点待核查</span>` : ''}
          ${archDiff?.hasDiff ? `<span class="hero-meta-chip is-blue">🔀 相对上版 +${archDiff.addedNodes.length} 新增 / ~${archDiff.changedNodes.length} 变更 / -${archDiff.removedNodes.length} 移除</span>` : ''}
        </span>
        <small>点击展开明细</small>
      </summary>
      <div class="arch-cov-body">
        ${archCov.uncovered.length > 0 ? `<div class="arch-cov-sec">
          <b>⚠️ 尚未显式落位到架构节点的 V1 必做能力（${archCov.uncovered.length} 项）：</b>
          <div class="arch-chip-row">${archCov.uncovered.slice(0, 12).map(u => `<span class="hero-meta-chip is-warn">${e(u.code)} ${e(u.title)}</span>`).join('')}${archCov.uncovered.length > 12 ? `<span class="hero-meta-chip">…另有 ${archCov.uncovered.length - 12} 项</span>` : ''}</div>
        </div>` : '<p class="arch-cov-ok">✅ 所有 Step 1 勾选的 V1 必做能力均已在架构节点中找到对应承接模块。</p>'}
        ${archCov.orphanNodes.length > 0 ? `<div class="arch-cov-sec">
          <b>🧩 疑似孤儿业务节点（未映射任何 V1 能力，请防过度设计）：</b>
          <div class="arch-chip-row">${archCov.orphanNodes.map(o => `<span class="hero-meta-chip">${e(o.id)} ${e(o.title)} (${e(o.lane)})</span>`).join('')}</div>
        </div>` : ''}
        ${archDiff?.hasDiff ? `<div class="arch-cov-sec">
          <b>🔀 架构图版本演进 Diff（对比上一轮生成）：</b>
          <div class="arch-chip-row">
            ${archDiff.addedNodes.map(n => `<span class="hero-meta-chip is-ok">+ 新增 ${e(n.title)}</span>`).join('')}
            ${archDiff.changedNodes.map(n => `<span class="hero-meta-chip is-blue">~ 变更 ${e(n.title)}（${e(n.changes.join('/'))}）</span>`).join('')}
            ${archDiff.removedNodes.map(n => `<span class="hero-meta-chip is-warn">- 移除 ${e(n.title)}</span>`).join('')}
          </div>
        </div>` : ''}
      </div>
    </details>` : ''

    const step3FlowPane = `<div class="arch-flow-pane">
      <div class="studio-inline-flow">
        <div class="studio-inline-flow-head">
          <h3>🔀 ${hasDynamicFlow ? '本项目交互式架构沙盘（点击节点下钻 · 视角切换 · 故障推演 · 导出）' : '通用系统架构骨架图（点击「动态出题」生成本项目专属架构沙盘）'}</h3>
          <div class="row">
            ${hasDynamicFlow
              ? '<span class="hero-meta-chip is-ok">🟢 真实模型动态拓扑</span>'
              : '<span class="hero-meta-chip is-warn">⚠️ 本地默认骨架预览（非模型生成）</span>'}
            <button type="button" class="secondary" data-step3-sub="clarify">✎ 修改 ${activeQuestions.length} 项选型</button>
            ${archMapArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(archMapArt.stage_id)}" data-extra="${e(archMapArt.issue_id)}">📐 打开四视图详细蓝图</button>` : ''}
          </div>
        </div>
        ${!hasDynamicFlow ? '<div class="lh-attest-row is-mock">⚠️ <b>来源提示：</b>当前沙盘尚未发起大模型架构澄清，展示的是<b>本地静态默认骨架模板</b>（0 Token）。请前往「① 架构选型澄清」点击生成按钮发起真实大模型架构推导。</div>' : ''}
        ${renderGenericArchFlowSvg(activeFlowSpec, activeQuestions, activeAnswers)}
        ${covGateHtml}
      </div>
      <div class="plan-mini-box">
        <h4><span>⚖️ 已锁定选型 → 实现与工程影响总矩阵（${activeQuestions.length} 项）</span><small>通用底座与领域分叉的取舍与升档边界一目了然</small></h4>
        <div class="arch-impact-wrap">
          <table class="trace-table">
            <thead><tr><th>归属 / 维度</th><th>已拍板方案</th><th>对代码与实现的直接影响</th><th>延迟 / 成本</th><th>代价与规避边界</th></tr></thead>
            <tbody>
              ${activeQuestions.map(def => {
                const picked = pickOptForQ(def)
                if (!picked) return ''
                return `<tr>
                  <td><b>${e(def.title)}</b><br><small>${def.scope === 'domain' ? '🎯 领域分叉' : '🧱 通用底座'}</small></td>
                  <td><span class="hero-meta-chip is-blue">${e(picked.stackTag || picked.label)}</span></td>
                  <td>${e(picked.implImpact || '-')}</td>
                  <td>${e(picked.latencyHint || '-')}<br><small>${e(picked.costHint || '-')}</small></td>
                  <td>${e(picked.tradeoff || '-')}</td>
                </tr>`
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>`

    const step3DeliverablesPane = `<div class="hero-cards-2">
        <article class="hero-card">
          <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('bookOpen', 16)}</span>${archQ ? `<span class="hero-meta-chip ${archQ.totalScore >= 85 ? 'is-ok' : ''}">体检 ${archQ.totalScore}/100 (${e(archQ.grade)})</span>` : '<span class="hero-meta-chip">待生成</span>'}</div>
          <h3>技术架构设计定稿（SDD + SQL DDL + ADR）</h3>
          <p>${adrArt ? `已对齐「${e(pLang?.stackTag || '已选语言栈')} / ${e(pData?.stackTag || '已选存储')} / ${e(pDeploy?.stackTag || '已选部署')}」：8 章节完整文档，含 SQL DDL、接口契约、Mermaid 时序图、延迟账本与成本算账。` : '先在「① 架构选型澄清」动态出题并拍板，再点右上角生成 8 章架构定稿。'}</p>
          <div class="hero-card-meta">
            ${(archQ?.dimensions ?? []).slice(0, 4).map(d => `<span class="hero-meta-chip">${e(d.label)} ${d.score}/${d.max}</span>`).join('')}
          </div>
          <div class="hero-card-actions">
            ${adrArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(adrArt.stage_id)}" data-extra="${e(adrArt.issue_id)}">${dsIcon('bookOpen', 14)}<span>阅读 8 章架构文档</span></button>` : ''}
          </div>
        </article>

        <article class="hero-card">
          <div class="hero-card-top"><span class="hero-card-icon">${dsIcon('layers', 16)}</span>${archMapArt ? '<span class="hero-meta-chip is-ok">四视图可交互</span>' : '<span class="hero-meta-chip">待绘制</span>'}</div>
          <h3>研发级四视图架构实现蓝图</h3>
          <p>${archMapArt ? '① 分层技术栈拓扑与代码抽屉 · ② 可逐步推演工程核心流程 · ③ 工程目录树与可执行 DDL · ④ 部署拓扑与升档模拟。' : '自动生成四视图工程架构蓝图，点击任意模块直接看代码目录、API、SQL 与降级逻辑。'}</p>
          <div class="hero-card-meta">
            <span class="hero-meta-chip is-blue">${e(pLang?.stackTag || '待定语言栈')}</span>
            <span class="hero-meta-chip">${e(pDeploy?.stackTag || '待定部署')}</span>
          </div>
          <div class="hero-card-actions">
            ${archMapArt ? `<button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(archMapArt.stage_id)}" data-extra="${e(archMapArt.issue_id)}">${dsIcon('layers', 14)}<span>打开四视图架构蓝图</span></button>` : ''}
          </div>
        </article>
      </div>

      <details class="studio-fold">
        <summary><span>🧱 参与评审的架构专家团（${(archProf.specialists ?? []).length} 位：${e((archProf.specialists ?? []).map(s => s.code).join(' / ') || '待编组')}）与规模设置</span><small>点击展开</small></summary>
        <div class="studio-fold-body">
          <div class="row">
            <button type="button" class="secondary" data-quick-action="recomposeArchitectureTeam" data-id="${e(selected)}">🔄 按 Step 1 功能重编专家团</button>
            ${button('手动勾选专家与规模档位', 'setArchitectureProfile')}
          </div>
          <div class="spec-grid">
            ${(archProf.specialists ?? []).map(sp => `<div class="spec-card"><strong>${e(sp.icon || '🧱')} ${e(sp.name)} ${tag(sp.code || 'CUSTOM')}</strong><small>${e(sp.focus || '')}</small></div>`).join('') || small('暂未编组架构专家。')}
          </div>
        </div>
      </details>`

    const stage3Html = `<section class="plan-stage-card">
      <div class="plan-stage-head">
        <div>
          <h2>Step 3 · 架构设计（选型澄清 · 交互沙盘 · 文档与蓝图）</h2>
          <p>当前定标：<b>${scaleNames[archProf.scaleTier] || archProf.scaleTier}</b> · <b>${e(pLang?.stackTag || '待选语言')}</b> · <b>${e(pDeploy?.stackTag || '待选部署')}</b> · <b>${e(pData?.stackTag || '待选存储')}</b></p>
        </div>
        <div class="row">
          ${button('规模与专家', 'setArchitectureProfile')}
          <button type="button" class="secondary" data-quick-action="runRedTeamReview" data-id="${e(selected)}"${archRunning ? ' disabled' : ''}>${archRunning ? '生成架构中…' : (hasAdr ? '↻ 重生成架构' : '生成架构定稿')}</button>
          <button type="button" class="sm-primary" data-quick-action="launchBuildPipeline" data-id="${e(selected)}">启动长程开发 →</button>
        </div>
      </div>

      ${archRunning ? `<div class="plan-running-banner">
        <div>
          <strong>Ethan 与 ${(archProf.specialists ?? []).length} 位架构专家正在按您锁定的 ${activeQuestions.length} 项选型生成 8 章架构定稿与四视图蓝图…</strong>
          <p>预计 60–90 秒自动落盘。</p>
        </div>
        <button type="button" class="secondary" data-page="chat">查看进度 →</button>
      </div>` : ''}

      <div class="studio-subtabs" role="tablist">
        <button type="button" class="studio-subtab${activeStep3Sub === 'clarify' ? ' is-active' : ''}" data-step3-sub="clarify">① 架构选型澄清 & 影响 (${activeArchCl ? (archChoicesLocked ? '已锁定' : '待拍板') : '待动态出题'})</button>
        <button type="button" class="studio-subtab${activeStep3Sub === 'flow' ? ' is-active' : ''}" data-step3-sub="flow">② 架构总流程图 & 影响矩阵</button>
        <button type="button" class="studio-subtab${activeStep3Sub === 'deliverables' ? ' is-active' : ''}" data-step3-sub="deliverables">③ 架构文档与四视图蓝图 (${archQ ? archQ.totalScore + '分' : '待生成'})</button>
      </div>

      ${activeStep3Sub === 'clarify' ? step3ClarifyPane : activeStep3Sub === 'flow' ? step3FlowPane : step3DeliverablesPane}
    </section>`

    const activeStageHtml = activePlanStage === 1 ? stage1Html : activePlanStage === 3 ? stage3Html : stage2Html
    return stepperHtml + activeStageHtml
  }
  if(page==='ops')return meetings()
  const filesNav=[['sources','已收录资料'],['deliverables','交付物'],['memory','规则与 Skill']]
  if(page==='deliverables'){
    const artifactCards = (board.artifacts ?? []).map(a => card(
      a.kind === 'prd' ? 'PRD' : a.kind === 'design' ? '设计' : a.kind === 'qa_contract' ? '契约' : a.kind === 'qa_report' ? 'QA' : '阶段',
      a.title,
      `${a.check_status === 'passed' ? '✓ 通过' : a.check_status === 'failed' ? '✗ 未过' : '待核验'} · ${a.check_detail || a.path || a.stage_id}`,
      `data-form="viewArtifact" data-id="${e(a.stage_id)}" data-extra="${e(a.issue_id)}"`
    )).join('')
    return subnav(filesNav) +
      block('各阶段落盘交付文档与报告', artifactCards || empty('暂无已落盘的阶段产物文档。'))
  }
  if(page==='runs') return runsView()
  return (inDelivery?subnav(deliveryTabs):['sources','memory'].includes(page)?subnav(filesNav):'')+renderer[page]()
}
function studioPage(){
  const emp=office.employees.find(x=>x.id===person)
  const role=office.roles.find(r=>r.id===emp?.role_id)
  const empMems = emp ? (office.employeeMemories ?? []).filter(m => m.employee_id === emp.id) : []
  const empJobs = emp ? (office.proactiveJobs ?? []).filter(j => j.employee_id === emp.id) : []
  const empStats = emp ? ((office.employeeStats ?? {})[emp.id] ?? {}) : {}
  const empLive = emp ? ((office.presence ?? {})[emp.id]?.activity || '') : ''
  const briefingJob = (office.proactiveJobs ?? []).find(j => j.kind === 'studio_briefing')
  const global=['queue','search'].includes(page)
  const admin=['roles','employees','settings'].includes(page)
  const name=emp?.name || (global?workspacePages[page]:admin?'团队与配置':'总台对话')
  const topTabs=emp?[['dm','消息'],['profile',`成长履历${empMems.length ? ' · ' + empMems.length : ''}`]]:admin?[['roles','岗位与模型'],['employees','专家名册'],['settings','插件与环境']]:global?[]:[['company','消息'],['portfolio','项目']]
  const nav=emp?topTabs.map(([k,t])=>`<button data-person="${e(person)}" data-member-tab="${k}" aria-pressed="${k===page}">${t}</button>`).join(''):tabs(topTabs,page)
  const empSub = emp ? [role.title, role.bound_model ?? role.model, empLive || (empMems.length ? `已掌握 ${empMems.length} 条个人记忆` : '可教她记住你的偏好')].join(' · ') : office.company.name
  const headerTools = admin
    ? button('工作室名称','companyName')
    : emp
      ? button('＋ 主动巡检','companyProactiveJob',emp.id) + button('＋ 教一条记忆','companyEmployeeMemory',emp.id)
      : (page === 'company' && briefingJob ? `<button type="button" class="ghost" data-quick-action="companyRunProactiveJob" data-id="${e(briefingJob.id)}">${dsIcon('zap', 13)}<span>巡检简报</span></button>` : '')
  header({
    name,
    sub: empSub,
    icon: emp ? avatarMark(emp.name) : global ? '设' : '总',
    tint: emp?.role_id,
    tools: headerTools,
    tabs: page === 'company' && !emp ? '' : nav,
    minimal: page === 'company' && !emp,
  })
  if(page==='profile'){
    const assigned=office.assignments.filter(a=>a.employee_id===emp.id)
    const kindMeta = {
      preference: ['老板偏好', 'p0'],
      lesson: ['踩坑教训', 'must'],
      skill: ['拿手手艺', 'opt'],
      style: ['审美与风格', 'defer'],
    }
    const specChips = emp.specialty
      ? `<div class="chips">${String(emp.specialty).split(/[、,，/]+/).filter(Boolean).map(s => tag(s.trim())).join('')}</div>`
      : ''
    const personaQuote = emp.persona
      ? `<blockquote class="dossier-persona">${e(emp.persona)}</blockquote>`
      : small('尚未设定个人流派与沟通风格，点右上角「编辑人设与档案」即可定制她跨项目的审美品位与表达口吻。')
    const kpiStrip = `<div class="dossier-stats">
      <div class="dossier-stat"><small>参与项目</small><strong>${empStats.projectsCount ?? assigned.length}</strong></div>
      <div class="dossier-stat"><small>分析 / 交付</small><strong>${(empStats.analysesCount ?? 0) + (empStats.runsAccepted ?? 0)}</strong></div>
      <div class="dossier-stat"><small>评审 / 拦高危</small><strong>${empStats.reviewsCount ?? 0} 次 · ${empStats.highFindingsCount ?? 0} 高危</strong></div>
      <div class="dossier-stat"><small>跨项目记忆</small><strong>${empMems.length} 条</strong></div>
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
      ? '全部已启用 MCP'
      : (!curMcpIds.length ? '禁用外部 MCP' : curMcpIds.map(mid => (office.mcpServers ?? []).find(s => s.id === mid || s.name === mid)?.name ?? mid).join('、'))
    const levelDefs = [
      ['intern', '🛡️ L1 实习生', '仅建议：写操作与私聊委派需先人工确认'],
      ['partner', '🤝 L2 正式搭档', '平衡自主：可直接执行原型/方案修订委派'],
      ['principal', '⚡ L3 核心骨干', '高度自主：评审对齐可自动衔接下版修订'],
    ]
    const autonomyPanel = `<div class="autonomy-box">
      <div class="autonomy-levels">${levelDefs.map(([lvl, lbl, desc]) =>
        `<button type="button" class="autonomy-btn${curLevel === lvl ? ' is-current' : ''}" data-quick-action="companyEmployeeAutonomy" data-id="${e(emp.id)}" data-extra="${lvl}"><strong>${lbl}</strong><small>${desc}</small></button>`
      ).join('')}</div>
      <div class="autonomy-tools">
        <span>🌐 联网检索权限：<b>${curWeb ? '已开启' : '已关闭（离线）'}</b></span>
        <button type="button" class="secondary" data-quick-action="companyEmployeeWebAccess" data-id="${e(emp.id)}" data-extra="${curWeb ? '0' : '1'}">${curWeb ? '关闭联网' : '开启联网'}</button>
        <span>🔌 MCP 工具范围：<b>${e(mcpScopeText)}</b></span>
        ${button('调整 MCP 范围', 'companyEmployee', emp.id)}
      </div>
    </div>`
    const knowLabels = { playbook: ['岗位手册', 'p0'], reference: ['专属规范', 'must'], checklist: ['自检清单', 'opt'], glossary: ['业务词表', 'defer'] }
    const knowRows = empKnowledge.map(k => {
      const [kl, kc] = knowLabels[k.kind] ?? [k.kind, 'defer']
      return item(
        k.title,
        `<span class="md-pill ${kc}">${e(kl)}</span>${small(`　仅 ${emp.name} 私有加载 · ${k.enabled ? '已启用' : '已停用'}`)}${p(k.content.length > 260 ? k.content.slice(0, 260) + '…' : k.content)}`,
        `<button type="button" class="secondary" data-quick-action="companyDeleteEmployeeKnowledge" data-id="${e(k.id)}">删除</button>`
      )
    }).join('')
    const suggestedRows = suggestedMems.map(m => {
      const srcProj = m.source_project_id ? projects.find(pr => pr.projectId === m.source_project_id)?.name ?? m.source_project_id : ''
      return `<article class="item mem-suggested"><div class="heading"><h3>💡 ${e(m.title)}</h3><div class="row"><button type="button" class="sm-primary" data-quick-action="companyConfirmEmployeeMemory" data-id="${e(m.id)}">✓ 确认记住</button><button type="button" class="secondary" data-quick-action="companyDeleteEmployeeMemory" data-id="${e(m.id)}">忽略</button></div></div><span class="md-pill opt">待确认自省</span>${srcProj ? small('　来自项目：' + srcProj) : ''}${p(m.body)}</article>`
    }).join('')
    const memRows = activeMems.map(m => {
      const [kLabel, kCls] = kindMeta[m.kind] ?? [m.kind, 'defer']
      const srcProj = m.source_project_id ? projects.find(pr => pr.projectId === m.source_project_id)?.name ?? m.source_project_id : ''
      return item(
        `${m.pinned ? '📌 ' : ''}${m.title}`,
        `<span class="md-pill ${kCls}">${e(kLabel)}</span>${srcProj ? small('　来自项目：' + srcProj) : small('　跨项目生效')}${p(m.body)}`,
        `<button type="button" class="secondary" data-quick-action="companyPromoteMemoryToOwner" data-id="${e(m.id)}">↗ 升为全员偏好</button>` +
        `<button type="button" class="secondary" data-quick-action="companyDeleteEmployeeMemory" data-id="${e(m.id)}">遗忘</button>`
      )
    }).join('')
    const ownerSyncNote = ownerPrefsCount
      ? small(`　· 👑 已自动继承 ${ownerPrefsCount} 条老板全局偏好`)
      : ''
    const jobKindLabels = { studio_briefing: '总群简报', competitor_watch: '联网竞品巡检', blocker_nudge: '卡点提醒', custom_watch: '自定义巡检' }
    const jobStatusLabels = { idle: '待触发', running: '巡检中…', done: '已巡检', failed: '上次失败' }
    const jobRows = empJobs.map(j => {
      const freq = j.interval_minutes >= 10080 ? '每周' : j.interval_minutes >= 1440 ? `每 ${Math.round(j.interval_minutes / 1440)} 天` : j.interval_minutes >= 60 ? `每 ${Math.round(j.interval_minutes / 60)} 小时` : `每 ${j.interval_minutes} 分钟`
      return item(
        j.title,
        tag(jobKindLabels[j.kind] ?? j.kind) + ' ' + tag(jobStatusLabels[j.last_status] ?? j.last_status) + small(`　${freq}${j.last_run_at ? ' · 上次 ' + j.last_run_at : ''}`) + (j.last_summary ? p(j.last_summary) : p(j.prompt)),
        `<button type="button" class="sm-primary" data-quick-action="companyRunProactiveJob" data-id="${e(j.id)}">▶ 立即巡检</button>` +
        `<button type="button" class="secondary" data-quick-action="companyDeleteProactiveJob" data-id="${e(j.id)}">删除</button>`
      )
    }).join('')
    const empProtos = (office.prototypes ?? []).filter(pr => pr.employee_id === emp.id)
    const protoRows = empProtos.map(pr => {
      const isArch = pr.theme_id === 'arch-panorama'
      return item(
        pr.title,
        tag(isArch ? '商业级全景架构图' : pr.theme_id) + small(`　${Math.round((pr.html_len ?? 0) / 1024 * 10) / 10} KB · ${pr.created_at}`) + (pr.summary ? p(pr.summary) : ''),
        `<button type="button" class="sm-primary" data-open-prototype="${e(pr.id)}" data-extra="${e(pr.title)}">${isArch ? '🏛️ 打开钻取' : '🎨 打开试玩'}</button>`
      )
    }).join('')
    const protoBlock = empProtos.length
      ? block(`已交付可交互原型与架构全景图（${empProtos.length} 份）`, protoRows)
      : ''
    return block(
      `${emp.name} · 个人职业履历`,
      tag(role.title) + small(`　${role.bound_model ?? role.model} · 并发 ${emp.concurrency}`) + ownerSyncNote + specChips + personaQuote + kpiStrip + p(role.instructions),
      button('编辑人设与档案','companyEmployee',emp.id)
    ) +
    block(
      '信任与自主等级 · 专属工具权限（Trust / Autonomy & Tool Scope）',
      autonomyPanel
    ) +
    protoBlock +
    (suggestedMems.length ? block(`💡 待确认的隐式自省教训（${suggestedMems.length} 条 · 确认后永久写入长期记忆）`, suggestedRows) : '') +
    block(
      `📚 专属私有知识库与 SOP 手册（${empKnowledge.length} 篇 · 仅 ${emp.name} 私有加载）`,
      knowRows || empty(`尚未为 ${emp.name} 挂载专属知识手册。你可以在这里沉淀她独有的岗位 SOP、设计 Token 规范或自检清单，严格与其他岗位隔离。`),
      button('＋ 添加专属知识', 'companyEmployeeKnowledge', emp.id)
    ) +
    block(
      `跨项目个人记忆手账（${activeMems.length} 条 · 自动带入所有新项目）`,
      memRows || empty(`还没有沉淀个人记忆。你可以点击右上角添加，或在私聊/群聊里直接对${emp.name}说「记住：……」，她会自动写入这里并在未来所有项目中持续遵守。`),
      button('＋ 教她一条记忆','companyEmployeeMemory',emp.id)
    ) +
    block(
      `主动巡检与定时任务（${empJobs.length} 项 · 自主工作主动汇报）`,
      jobRows || empty(`尚未配置主动巡检。点击右上角「＋ 新增主动巡检」后，${emp.name} 会按周期自主查卡点或联网追踪竞品并主动发消息给你。`),
      button('＋ 新增主动巡检','companyProactiveJob',emp.id)
    ) +
    block('参与过的项目',assigned.map(a=>{const pr=projects.find(x=>x.projectId===a.project_id);return pr?card('群',pr.name,`派驻岗位 v${a.role_version}`,`data-project="${e(pr.projectId)}"`):''}).join('')||empty('尚未派驻项目。'))
  }
  if(page==='company'||page==='dm'){
    const links=page==='company'?projects.map(x=>card('群',x.name,'进入项目群',`data-project="${e(x.projectId)}"`)).join(''):''
    const dmPromptsByRole = {
      design: [
        '给 damai-v14-ui 选座页直接生成一个可点击试玩的深色舞台 HTML 交互原型（含选座、确认弹层、15 分钟倒计时和 375px 适配）',
        '记住：我偏好深色舞台配高对比度正文（≥4.5:1），坚决拒绝廉价紫粉 AI 渐变，所有价格与倒计时用等宽数字',
        '审视最近项目的大麦选座页配色，给出 2 套更克制的深色舞台色板对比（附十六进制色值）',
      ],
      product: [
        '直接把 damai-v14-ui 吸收 Claire 和 Sora 的评审意见升级出 PRD v2（检票归 admin，座位网格首版做简化版）',
        '记住：所有高并发写操作 PRD 必须写明 idempotency_key 和 409 冲突返回码',
        '联网调研猫眼演出和摩天轮最新的候补票/转赠机制，给大麦 V2 提 3 条差异化建议',
      ],
      qa: [
        '总结你最近在评审里拦下的高危缺陷规律，给我列一份跨项目防雷清单并记住它',
        '记住：每次评审必须重点检查状态机孤岛状态、外部 Stub 超时重放与越权审计日志',
      ],
      engineering: [
        '给 ai-support-desk 生成一张商业级可点击钻取的总体架构全景图（含安全合规与可观测贯穿、快慢路径 <800ms 高亮、RAG 检索八招、多模型 Fallback 降级链与 P0/P1/P2 路线图）',
        '记住：后端接口统一返回 { error, code } 结构，写操作先走单事务条件更新防并发超卖',
        '盘点一下最近项目的技术风险，M1 设计文档里最容易踩什么坑？',
      ],
    }
    const quickChips = page === 'dm' && emp
      ? `<div class="dm-banner">
          <div class="dm-banner-top"><strong>${e(emp.name)} · ${e(role.title)}</strong><small>${e(emp.specialty || '已接入联网调研、项目 PRD 读取与跨项目个人记忆')}</small></div>
          <div class="dm-prompts">${(dmPromptsByRole[emp.role_id] ?? dmPromptsByRole.product).map(pr => `<button type="button" class="secondary" data-dm-prompt="${e(pr)}">${e(pr)}</button>`).join('')}</div>
        </div>`
      : ''
    const roomHtml = room.map(m => {
      if (String(m.body ?? '').startsWith('__PROACTIVE__:')) {
        const senderEmp = office.employees.find(x => x.name === m.reply_name)
        return proactiveBubble(m, senderEmp?.role_id ?? emp?.role_id ?? '')
      }
      return bubble('我','负责人',m.created_at,m.body,'',true)+replyBubble(m)
    }).join('')

    if (page === 'company' && !emp) {
      const heroContexts = `<div class="dsh-hero-contexts">
        <button type="button" class="dsh-ctx-chip" data-form="studioCreate">${dsIcon('folder', 14)}<span>${e(office.company?.name || '默认工作区')}</span>${dsIcon('chevronDown', 12)}</button>
        <button type="button" class="dsh-ctx-chip" data-page="employees">${dsIcon('bot', 14)}<span>${(office.employees ?? []).length || 5} 位专家协同</span>${dsIcon('chevronDown', 12)}</button>
        ${projects.slice(0, 3).map(pr => `<button type="button" class="dsh-ctx-chip is-proj" data-project="${e(pr.projectId)}">${dsIcon('layers', 13)}<span>${e(pr.name)}</span></button>`).join('')}
      </div>`
      const starterPrompts = [
        '构建一套高可靠企业级订单与售后协同工作台，先做多维需求澄清与竞品拆解',
        '@Maya 盘点当前工作室项目的 PRD 与架构边界，给出下一波次演进优先级建议',
        '记住：所有新项目统一采用克制无套娃卡片设计，写操作强制配备幂等键与乐观版本锁',
      ]
      if (!room.length) {
        return `<div class="dsh-hero-stage is-empty">
          <div class="dsh-hero-center">
            <div class="dsh-hero-brand">
              <span class="sm-brand is-hero" aria-hidden="true"><i></i><i></i><i></i></span>
              <h2 class="dsh-hero-title">探索未至之境</h2>
              <span class="dsh-preview-badge">Planning 2.0</span>
            </div>
            ${heroContexts}
            ${composer(name, null, office)}
            <div class="dsh-starter-pills">
              ${starterPrompts.map(sp => `<button type="button" class="dsh-starter-btn" data-dm-prompt="${e(sp)}">${e(sp)}</button>`).join('')}
            </div>
          </div>
          <div id="message-list" class="sm-thread" hidden></div>
        </div>`
      }
      return `<div class="dsh-lobby-compact">${heroContexts}</div><div id="message-list" class="sm-thread">${roomHtml}</div>` + composer(name, null, office)
    }

    return quickChips + `<div id="message-list" class="sm-thread">${links?bubble('工作室简报','',null,`当前有 ${projects.length} 个项目。`,links):''}${roomHtml}${!links&&!room.length?empty(emp?'点上方任意一条快捷指令，或直接发消息让'+emp.name+'帮你查资料、审方案、记偏好。':'在总群记录目标，或直接 @某位员工 指派工作。'):''}</div>`+composer(name, null, office)
  }
  if(page==='settings')return officeUI.osAndMcpBlock(office) + block('本机工作室',studios.map(s=>card('设置',s.name,'岗位、模型连接、执行器与 Skill',`data-config-studio="${e(s.id)}"`)).join(''))
  if(page==='queue'){
    const cards=studios.flatMap(s=>s.projects.filter(pr=>pr.pending).map(pr=>card('待审',pr.name,s.name+' · '+pr.pending+' 项待确认',`data-target-studio="${e(s.id)}" data-target-project="${e(pr.id)}"`)))
    return block('待我确认',cards.join('')||empty('各工作室均无待办。'))
  }
  if(page==='search')return `<form class="row" data-submit="studioSearch"><input name="query" aria-label="搜索记录" placeholder="输入项目、工单、资料或消息关键词" value="${e(searchTerm)}" required><button>搜索</button></form><div id="search-hits"></div>`
  return officeUI.view(page,office)
}
function render(){
  rememberScroll()
  sidebar({office,studios,sid,page,selected,person})
  const view=byId('view')
  const isChat=['chat','company','dm'].includes(page)
  view.className=isChat?'conversation':'sm-panel'
  view.innerHTML=selected?projectPage():studioPage()
  const log=byId('message-list')
  if(log){
    log.dataset.room=roomKey()
    log.scrollTop=positions.get(roomKey()) ?? log.scrollHeight
    const form=view.querySelector('.sm-compose')
    let draft={}
    try{draft=JSON.parse(sessionStorage.getItem(draftKey())||'{}')}catch{}
    for(const [k,v] of Object.entries(draft))if(form.elements[k])form.elements[k].value=v
    if(form.elements.kind)form.elements.kind.dispatchEvent(new Event('change',{bubbles:true}))
  }
}
function brief(){
  const active=board.runs.filter(x=>['running','queued','preparing','unknown'].includes(x.status))
  const usageText = board.usage?.totalTokens ? ` · 累计 ${board.usage.totalSteps} 步 / ${board.usage.totalTokens.toLocaleString()} tokens` : ''
  return block('待你处理',p(`${pendingCount()} 项待确认${usageText}`))+block('正在处理',active.map(r=>item(task(r.task_id)?.title??'运行',tag(r.status))).join('')||empty('没有活动运行。'))+analysisView()+block('离开期间',board.notices.map(n=>item(status(n.kind),p(n.body),button('详情','runDetails',n.run_id))).join('')||empty('暂无新进展。'),board.notices.length?button('标记已读','seen',String(board.notices[0].seq)):'')
}
async function studioSearch(text){
  const turn=generation
  const hits=await api('/api/search?'+new URLSearchParams({q:text}))
  if(turn!==generation||page!=='search')return
  byId('search-hits').innerHTML=hits.map(h=>card(h.kind,h.title,h.projectName||office.company.name,`data-hit="${e(h.route)}" data-hit-form="${e(h.form||'')}" data-id="${e(h.id||'')}"`)).join('')||empty('没有符合条件的项目记录。')
}
document.addEventListener('input',ev=>{
  if(ev.target.closest('.sm-compose'))sessionStorage.setItem(draftKey(),JSON.stringify(Object.fromEntries(new FormData(ev.target.form))))
})
document.addEventListener('keydown',ev=>{
  if(ev.target.id==='compose'&&ev.key==='Enter'&&!ev.shiftKey&&!ev.isComposing&&ev.keyCode!==229) {
    ev.preventDefault();ev.target.form.requestSubmit()
  }
})

function boardView() {
  const lanes = { planning:[], active:[], reviewed:[] }
  for (const x of board.issues) {
    const tasks = board.tasks.filter(task => task.issue_id === x.id)
    const states = tasks.map(task => board.runs.find(run => run.task_id === task.id)?.status)
    const group = states.length && states.every(state => state === 'accepted') ? 'reviewed' : tasks.length ? 'active' : 'planning'
    const proposal = board.proposals.find(p => p.issue_id === x.id)
    lanes[group].push(`<article class="card"><h3>${e(x.title ?? x.id)}</h3><p>${tag(kinds[x.kind] ?? '历史工单')} ${small(`优先级 ${x.priority}`)}</p>
      ${proposal ? tag(proposal.status) : ''}<div class="row">${button('查看工单','issueDetails',x.id)}${button('编制方案','spec',x.id)}${button('请成员出方案','ask',x.id,'plan')}${proposal?.status === 'approved' ? button('拆分任务','task',x.id) : ''}</div>
      ${tasks.map(y=>item(y.title,p(`${y.repo_id} · ${y.member_name ?? '自动匹配'} · ${status(board.runs.find(run => run.task_id === y.id)?.status ?? '待派工')}`),button('派工 / 验收提交','run',y.id))).join('')}</article>`)
  }
  return `<div class="lanes">${Object.entries({planning:'待梳理',active:'执行与验收',reviewed:'已验收'}).map(([key,label])=>
    `<section class="lane"><h2>${label}</h2>${lanes[key].join('') || empty('暂无工单')}</section>`).join('')}</div>`
}

function approvals() {
  const specs = board.proposals.map(x => {
    const parsed = JSON.parse(x.content)
    const hasChoices = Boolean(parsed.defaultInclusions?.length || parsed.clarifications?.length || parsed.milestones?.length)
    const approveBtn = hasChoices
      ? `<button class="sm-primary" data-form="gate1Confirm" data-id="${e(x.id)}">确认范围并开工</button>`
      : `<button class="sm-primary" data-quick-action="approveAndDispatch" data-id="${e(x.id)}" data-extra="${e(x.digest)}">批准并自动开工</button>`
    return item(issue(x.issue_id)?.title ?? '方案',`${tag(x.status)} ${small(`提案 v${x.ordinal}`)}${p(parsed.description)}${details('结构化契约与摘要',x.digest+'\n'+pretty(parsed))}${x.reason ? p(x.reason) : ''}`,
      x.status==='pending' ? approveBtn+button('请成员审查','ask',x.id,'review')+button('仅批准','approveSpec',x.id)+button('退回','rejectSpec',x.id) : '')
  }).join('')
  const interrupts = board.interrupts.map(x=>item(issue(x.issue_id)?.title ?? '客诉插单',tag(x.status)+p(x.reason)+small(`被暂停任务 · ${task(run(x.run_id)?.task_id)?.title ?? x.run_id}`),
    x.status==='pending' ? button('批准插单','approveInterrupt',x.id)+button('拒绝','rejectInterrupt',x.id) : '')).join('')
  const releases = board.releases.map(x => item('本地发布包',tag(x.state)+details('发布清单',pretty(JSON.parse(x.manifest)))+(x.receipt ? pre(x.receipt) : ''),
    x.state==='pending' ? button('批准导出','approveRelease',x.id)+button('拒绝','rejectRelease',x.id) : '')).join('')
  const questions=board.analysisQuestions.map(q=>item(memberName(q.member_id)+' · '+analysisKinds[q.kind],p(q.detail),button('答复并重开分析','answerAnalysis',q.id))).join('')
  return (questions?block('成员等你确认',questions):'')+block('方案',specs || empty('暂无方案审批。')) + block('客诉插单',interrupts || empty('暂无插单申请。')) + block('组合联调',board.integrations.map(x=>item('联调回执',tag(x.state)+details('候选组合与命令',x.manifest+'\n'+x.command)+(x.output?pre(x.output):''))).join('') || empty('多工程发布组合需取得联调回执。'))
    + block('发布包',releases || empty('暂无发布申请。'))
}

function team() {
  return block('项目设置',p(board.project.rootDirectory ?? '待配置根目录') +
    small((board.project.sourceDirectories ?? []).join(' · ') || '尚未添加资料目录'),
    (board.project.rootDirectory ? `<button class="secondary" data-quick-action="openPath" data-id="${e(board.project.rootDirectory)}">打开本地目录 ↗</button>` : '') + button('编辑项目','project',selected))
    + block('工程',board.repos.map(x => item(x.repoId,p(x.directory)+small(`${x.baselineBranch} · ${formatCommit(x.baselineCommit)}`),
      `<button class="secondary" data-quick-action="openPath" data-id="${e(x.directory)}">打开文件夹 ↗</button>`+button('编辑','repo',x.repoId)+button('盘点工程','ask',x.repoId,'engineering'))).join('') || empty('绑定项目需要的本地 Git 仓库。'),button('绑定工程','repo'))
    + block('登记命令',board.commands.map(x=>item(`${x.repo_id} / ${x.id} · v${x.version}`,p(x.executable+' '+JSON.parse(x.args).join(' ')),button('新版本','command',x.id,x.repo_id))).join('') || empty('登记准备或验收所需命令。'),button('登记命令','command'))
    + block('项目团队',board.members.map(x=>{
      const role=board.roles.find(r=>r.id===x.role_id && r.version===x.role_version)
      const companyRole = board.companyBindings.find(b=>b.local_role===x.role_id)?.role_id
      const nativeBind = (board.roleBindings ?? []).find(b=>b.roleId===companyRole)
      const connected=Boolean(nativeBind || board.executors.find(ex=>ex.id===role?.executor_id)?.version)
      return item(x.name,tag(role?.title ?? x.role_id)+small(`　v${x.role_version} · ${nativeBind?.model ?? role?.model ?? ''} · 并发 ${x.used}/${x.capacity}`)+
        p(board.grants.filter(g=>g.member_id===x.id).map(g=>g.repo_id+' '+g.access).join('、') || '待授予工程权限')+
        small(nativeBind ? '内置多步 Agent 就绪' : connected ? '外部 CLI 已登记' : '请在全局配置添加模型连接'),button('工程授权','member',x.id))
    }).join('') || empty('从工作室名册选择员工加入项目。'),button('从工作室增派员工','companyAssign'))
    + `<details class="section"><summary>项目专用配置</summary>
      ${block('项目执行器',board.executors.filter(x=>!board.companyBindings.some(b=>b.local_executor===x.id)).map(x=>item(x.id,p(x.kind+' · '+x.version),button('配置与探测','executor',x.id))).join('') || empty('此项目尚未登记专用执行器。'),button('添加执行器','executor'))}
      ${block('项目岗位',board.roles.filter(x=>!board.companyBindings.some(b=>b.local_role===x.id)).map(x=>item(x.title+' · v'+x.version,p(x.instructions),button('新版本','role',x.id))).join('') || empty('此项目尚未设置专用岗位。'),button('新建角色预设','role')+button('添加项目成员','member'))}</details>`

}

function sourcesView() {
  const search = `<form class="row" data-submit="search"><input name="query" aria-label="检索资料" value="${e(query)}" placeholder="检索标题或原文"><button>查找</button></form>`
  return block('资料准备与检索',search+ (sources.map(x=>item(x.label,tag(x.status)+small(' '+x.origin)+p(x.excerpt),button('查看 / 确认','sourceDetails',x.id))).join('') || empty('没有符合条件的资料。')),
    button('导入文件','sourceFile')+button('粘贴资料或旧聊天','sourcePaste')+button('评分标准核对','ask','','rubric')+button('反馈引用验收','ask','','quote'))
}

function runsView() {
  const pipe = (board.pipelines ?? [])[0] ?? null
  const runs = board.runs ?? []
  const tasksList = (board.tasks ?? []).filter(t => t.title)
  const features = board.features ?? []
  const archPlan = board.archSlicePlan ?? null
  const verticalPlan = board.verticalStoryPlan ?? null
  const activePlan = (buildSliceMode === 'arch_topology' ? archPlan : verticalPlan) ?? verticalPlan ?? archPlan ?? null
  const connProv = board.connectionProvenance ?? null
  const effectiveMode = buildSliceMode === 'compact'
    ? 'compact'
    : (buildSliceMode === 'arch_topology' && archPlan)
    ? 'arch_topology'
    : verticalPlan
    ? 'vertical_story'
    : archPlan
    ? 'arch_topology'
    : 'compact'
  const activeRuns = runs.filter(r => ['queued', 'preparing', 'running'].includes(r.status))
  const acceptedRuns = runs.filter(r => r.status === 'accepted')
  const totalRunSteps = runs.reduce((acc, r) => acc + Number(r.steps_count || 0), 0)
  const totalRunTokens = runs.reduce((acc, r) => acc + Number(r.tokens_used || 0), 0)
  const passingFeats = features.filter(f => f.status === 'passing').length
  const mockedFeats = features.filter(f => f.status === 'mocked_pass').length
  const latestAcceptedQr = (() => {
    const ar = acceptedRuns[0]
    if (!ar?.quality_report) return null
    try { return JSON.parse(ar.quality_report) } catch { return null }
  })()
  const activeMockDebtCount = Number(latestAcceptedQr?.targetMockLedger?.mockOrDegradedCount || 0) + mockedFeats

  // Lookup milestone metadata from latest proposal spec or archSlicePlan
  const latestPropObj = (() => {
    const p = (board.proposals ?? [])[0]
    if (!p?.content) return null
    try { return JSON.parse(p.content) } catch { return null }
  })()
  const specMsMap = new Map(((latestPropObj?.milestones ?? activePlan?.milestones) || []).map(m => [m.id, m]))

  const stageMap = {
    awaiting_spec: '待启动长程开发',
    planning: '方案编制中',
    building: '多里程碑自主编码与门禁核验中',
    awaiting_design_gate: '待架构契约停点确认',
    awaiting_milestone_gate: '待阶段里程碑确认',
    awaiting_release: '全部里程碑与外环门禁已通关（可预览与同步）',
    released: '当前波次已验收发布（可预览、同步或启动下一波次）',
  }
  const stageText = stageMap[pipe?.stage] || pipe?.stage || '就绪'
  const plannedStageCount = activePlan?.milestones?.length || 3
  const plannedStepBudget = activePlan?.estimatedStepsBudget || (plannedStageCount * 40)

  const pvMockChip = previewState?.running && previewState?.mockLedger
    ? (previewState.mockLedger.mockOrDegradedCount > 0
        ? `<span class="hero-meta-chip is-warn" title="${e(previewState.mockLedger.summary)}">预览含 ${previewState.mockLedger.mockOrDegradedCount} 项挂牌沙箱桩</span>`
        : `<span class="hero-meta-chip is-ok">预览 0 外部 Mock 桩</span>`)
    : ''
  const readyRuns = runs.filter(r => r.status === 'ready')
  const primaryActionHtml = activeRuns.length > 0
    ? `<span class="hero-meta-chip is-blue">${activeRuns.length} 个阶段执行中…</span>`
    : previewState?.running
    ? `${pvMockChip}<a class="button-link sm-primary" href="${e(previewState.url)}" target="_blank" rel="noopener">${dsIcon('external', 13)}<span>打开运行预览</span></a><button type="button" class="secondary" data-quick-action="stopPreview">停止预览</button>`
    : (acceptedRuns.length > 0 || readyRuns.length > 0)
    ? `<button type="button" class="sm-primary" data-quick-action="startPreview">${dsIcon('play', 13)}<span>启动本地预览</span></button>`
    : `<button type="button" class="sm-primary" data-quick-action="launchBuildPipeline" data-id="${e(effectiveMode)}">${dsIcon('play', 13)}<span>启动开发 (${plannedStageCount} 阶段 · ≤${plannedStepBudget} 步)</span></button>`

  const syncRepoHtml = acceptedRuns.length > 0
    ? (activeMockDebtCount > 0
        ? `<button type="button" class="secondary" data-form="syncReleaseMockConfirm">带桩同步</button>`
        : `<button type="button" class="secondary" data-quick-action="syncRelease">同步回仓库</button>`)
    : ''

  const overflowMenuHtml = `<details class="dsh-more-menu">
    <summary class="secondary">更多 ▾</summary>
    <div class="dsh-menu-popover">
      ${(activeRuns.length === 0 && runs.length > 0)
        ? `<button type="button" class="dsh-menu-item" data-quick-action="launchBuildPipeline" data-id="${e(effectiveMode)}" data-extra="restart">${dsIcon('refresh', 13)}<span>重跑流水线 (${plannedStageCount} 阶段 · ≤${plannedStepBudget} 步)</span></button>`
        : ''}
      <button type="button" class="dsh-menu-item" data-form="enqueueRoleTaskForm">${dsIcon('layers', 13)}<span>批量派入任务池</span></button>
      ${runs.length > 0 ? `<button type="button" class="dsh-menu-item" data-form="promoteRetroSkill">${dsIcon('sparkles', 13)}<span>沉淀为可复用 SKILL</span></button>` : ''}
      <button type="button" class="dsh-menu-item" data-form="referenceBlueprintModal">${dsIcon('gitBranch', 13)}<span>标杆仓定标拆解</span></button>
      <button type="button" class="dsh-menu-item" data-quick-action="planProjectWaves">${dsIcon('refresh', 13)}<span>刷新波次规划</span></button>
    </div>
  </details>`

  const kindMeta = {
    design: { badge: '架构契约', desc: '产出 docs/02-design.md 并过结构核验与跨角色同行评审' },
    qa_contract: { badge: 'QA 锁卷', desc: '独立 QA 按切片落盘测试文件，SHA-256 锁定为只读锚点防篡改' },
    build: { badge: '切片编码', desc: '继承上游提交增量开发 → 前缀累进回归 → Anti-Stub → 终局 CDP 与独立 QA' },
  }

  const hasTasksDoc = (board.stageArtifacts ?? []).some(a => a.stage_id === '03-tasks')
  const dm = verticalPlan?.designManifest ?? null
  const subSliceChips = (verticalPlan?.storyComplexityReport ?? [])
    .filter(r => r.subSliceCount > 1)
    .map(r => `<span class="hero-meta-chip is-blue">${e(r.storyCode)} → ${e(r.subSliceCodes.join(' + '))}</span>`)
    .join('')
  const wbsPreviewHtml = activePlan ? `<details class="arch-cov-box lh-wbs-box"${tasksList.length === 0 ? ' open' : ''}>
    <summary>
      <span>
        ${effectiveMode === 'vertical_story'
          ? `<b>垂直用户故事拆单计划 (docs/03-tasks.md)</b> · 2 契约阶段 + ${activePlan.totalSlices} 编码切片 · 上限 ≤${plannedStepBudget} 步`
          : `<b>架构拓扑拆单与测试矩阵</b> · 2 契约阶段 + ${activePlan.totalSlices} 编码切片`}
        ${subSliceChips}
        ${dm?.hasPrototype ? `<span class="hero-meta-chip is-ok">已挂载原型 (${Math.round((dm.prototypeBytes || 0) / 1024)} KB)</span>` : ''}
      </span>
      <small>展开拆单明细</small>
    </summary>
    <div class="arch-cov-body">
      <div class="lh-qa-callout">
        ${effectiveMode === 'vertical_story'
          ? `<strong>垂直全栈拆单与防退化机制：</strong>
             <span>① 设计事实源自动挂载至 <code>_upstream/design-specs/</code>；② 底座与业务种子先行（<code>src/seed.mjs</code>）；③ 每个 <code>[US]</code> 切片声明 <code>ownedFiles</code>，同步交付后端路由与前端视图；④ M2 锁定 API + UI 双轨测试卷，终审执行 Chrome CDP 实测与冷启动独立 QA。</span>
             ${hasTasksDoc ? ` ${button('查看完整 03-tasks.md', 'viewArtifact', '03-tasks')}` : ''}`
          : `<strong>分层测试介入原则：</strong>
             <span>M2 一次性预埋 ${activePlan.totalSlices} 套只读测试卷；中间切片确定性前缀回归零额外 LLM 消耗；终局全量测试 + Chrome CDP + 冷启动独立 QA。</span>`}
      </div>
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>阶段</th><th>${effectiveMode === 'vertical_story' ? '切片与目标文件 (ownedFiles)' : '架构切片职责'}</th><th>${effectiveMode === 'vertical_story' ? '前端门户与微交互 (uiAnchors)' : '架构节点与目录'}</th><th>关联节点 / 条款</th><th>双轨测试卷与门禁</th></tr></thead>
          <tbody>
            ${activePlan.milestones.map(m => `<tr>
              <td><b><code>${e(m.id)}</code></b>${m.storyCode ? `<br><span class="hero-meta-chip is-blue">${e(m.storyCode)}</span>` : ''}</td>
              <td>
                <b>${e(m.title)}</b>
                ${m.hasHighRiskL2 ? '<br><span class="hero-meta-chip is-warn">L2 高危事务</span>' : ''}
                ${(m.ownedFiles?.length) ? `<br><small><code>${e(m.ownedFiles.slice(0, 5).join(', '))}${m.ownedFiles.length > 5 ? ` +${m.ownedFiles.length - 5}` : ''}</code></small>` : ''}
              </td>
              <td>
                ${m.portalId ? `<span class="hero-meta-chip is-ok">[data-portal="${e(m.portalId)}"] ${e(m.portalTitle || '')}</span><br>` : ''}
                ${(m.uiAnchors?.length)
                  ? `<small>${m.uiAnchors.slice(0, 4).map(ua => `• ${e(ua)}`).join('<br>')}</small>`
                  : (m.archNodeTitles?.length ? m.archNodeTitles.map(nt => `<span class="hero-meta-chip">${e(nt)}</span>`).join(' ') : '<small>全局全栈契约</small>')}
              </td>
              <td>
                ${(m.archNodeTitles?.length) ? m.archNodeTitles.map(nt => `<span class="hero-meta-chip">${e(nt)}</span>`).join(' ') : ''}
                ${(m.featureIds?.length) ? `<br><small class="lh-feat-ref">条款: ${e(m.featureIds.join(', '))}</small>` : (!m.archNodeTitles?.length ? '<small>-</small>' : '')}
              </td>
              <td>
                <span class="lh-qa-badge">${e(m.qaPolicyLabel || '')}</span>
                ${m.cumulativeTestFiles?.length ? `<br><small><code>${e(m.stageKind === 'qa_contract' ? `生成 ${m.cumulativeTestFiles.length} 套 API+UI 测试` : `累进: ${m.cumulativeTestFiles.map(f => f.replace('test/', '')).join(' + ')}`)}</code></small>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </details>` : ''

  const milestoneCards = tasksList.length ? tasksList.map((t, idx) => {
    const taskRuns = runs.filter(r => r.task_id === t.id)
    const latestRun = taskRuns[0] ?? null
    const msMeta = t.milestone_id ? specMsMap.get(t.milestone_id) : null
    const km = kindMeta[t.stage_kind] || kindMeta.build
    const st = latestRun?.status || 'pending'
    const isLive = ['queued', 'preparing', 'running'].includes(st)
    const isPass = st === 'accepted'
    const isFail = ['failed', 'rejected'].includes(st)
    const isFinalBuild = idx === tasksList.length - 1 && t.stage_kind === 'build'
    const actions = []
    if (latestRun) {
      actions.push(button('轨迹与证据', 'runDetails', latestRun.id))
      if (isLive) actions.push(button('暂停存盘', 'stop', latestRun.id), button('客诉插单', 'interrupt', latestRun.id))
      if (st === 'unknown') actions.push(button('核查退出', 'reconcile', latestRun.id))
      if (st === 'ready') {
        if (pipe?.pending_gate_run_id === latestRun.id) {
          actions.push(`<button type="button" class="sm-primary" data-quick-action="quickApproveStageGate" data-id="${e(latestRun.id)}">批准放行</button>`)
          actions.push(button('审阅 / 打回', 'stageGateReview', latestRun.id))
        } else {
          actions.push(button('通过', 'acceptRun', latestRun.id), button('退回重修', 'rejectAndRepair', latestRun.id))
        }
      }
      if (isFail) actions.push(button('↻ 自动重修', 'rejectAndRepair', latestRun.id))
      if (['paused', 'failed'].includes(st) && (latestRun.resume_commit || latestRun.commit_sha)) {
        actions.push(`<button type="button" class="sm-primary" data-quick-action="resumeFromCheckpoint" data-id="${e(latestRun.id)}">从检查点恢复</button>`)
      }
    }
    const latestQr = (() => {
      if (!latestRun?.quality_report) return null
      try { return JSON.parse(latestRun.quality_report) } catch { return null }
    })()
    const att = latestQr?.llmAttestation ?? null
    const attestHtml = att
      ? (att.callFailed
          ? `<div class="lh-attest-row is-err"><b>远端调用阻断（零 Mock 兜底）：</b><code>${e(att.endpointHost)}</code> · <code>${e(att.requestedModel || att.returnedModel)}</code>${att.quotaExhausted ? ` · API 余额不足${att.remainingBalance ? `（剩余 ${e(att.remainingBalance)}）` : ''}` : ' · 调用异常'}</div>`
          : att.callKind === 'loopback_or_mock'
          ? `<div class="lh-attest-row is-mock"><b>本地回环 / Mock 告警：</b><code>${e(att.endpointHost)}</code> · <code>${e(att.returnedModel)}</code> · ${att.httpCalls || 0} 次请求（非真实远端模型）</div>`
          : att.callKind === 'local_ollama'
          ? `<div class="lh-attest-row is-ollama"><b>本机 Ollama：</b><code>${e(att.returnedModel)}</code> · ${att.httpCalls || 0} 次请求 · ${(att.totalTokens || 0).toLocaleString()} tok · ${((att.elapsedMs || 0) / 1000).toFixed(1)}s</div>`
          : `<div class="lh-attest-row is-real"><b>实调回执：</b><code>${e(att.returnedModel)}</code> @ <code>${e(att.endpointHost)}</code> · <span class="ds-num">${att.httpCalls || 0}</span> 次请求 · <span class="ds-num">${(att.totalTokens || 0).toLocaleString()}</span> tok · <span class="ds-num">${((att.elapsedMs || 0) / 1000).toFixed(1)}s</span>${att.sampleRequestId ? ` · Req <code>${e(String(att.sampleRequestId).slice(0, 18))}</code>` : ''}</div>`)
      : (isLive
          ? `<div class="lh-attest-row ${connProv?.isMockOrLoopback ? 'is-mock' : 'is-real'}">${connProv?.isMockOrLoopback ? `正在调用本地回环端点 ${e(connProv?.endpointHost || '')}…` : `正在调用远端模型 ${e(connProv?.primaryModel || '')} @ ${e(connProv?.endpointHost || '')}…`}</div>`
          : '')
    return `<article class="lh-stage-card${isLive ? ' is-live' : isPass ? ' is-pass' : isFail ? ' is-fail' : ''}">
      <div class="lh-stage-top">
        <div class="lh-stage-title">
          <span class="lh-step-num">${idx + 1}</span>
          <div>
            <strong>${e(t.title)}</strong>
            <div class="lh-stage-chips">
              <span class="hero-meta-chip${t.stage_kind === 'qa_contract' ? ' is-blue' : ''}">${e(km.badge)}</span>
              ${latestRun ? `<span class="hero-meta-chip ${isPass ? 'is-ok' : isFail ? 'is-warn' : isLive ? 'is-blue' : ''}">${e(status(st))}${latestRun.attempt > 1 ? ` · 第 ${latestRun.attempt} 轮` : ''}</span>` : '<span class="hero-meta-chip">待执行</span>'}
              ${latestRun ? `<span class="hero-meta-chip">${e(memberName(latestRun.member_id))}</span>` : ''}
              ${latestRun?.steps_count ? `<span class="hero-meta-chip ds-num">${latestRun.steps_count} 步 · ${(latestRun.tokens_used || 0).toLocaleString()} tok</span>` : ''}
              ${latestRun?.commit_sha ? `<span class="hero-meta-chip ds-num">${e(formatCommit(latestRun.commit_sha))}</span>` : (latestRun?.resume_commit ? `<span class="hero-meta-chip is-blue ds-num">检查点 ${e(formatCommit(latestRun.resume_commit))}</span>` : '')}
            </div>
          </div>
        </div>
        <div class="row">${actions.join('')}</div>
      </div>
      ${attestHtml}
      ${(!isPass && (msMeta?.ownedFiles?.length || msMeta?.cumulativeTestFiles?.length)) ? `<div class="lh-node-map">${msMeta?.ownedFiles?.length ? `<span class="hero-meta-chip">目标: ${e(msMeta.ownedFiles.slice(0, 3).join(', '))}</span>` : ''}${msMeta?.cumulativeTestFiles?.length ? `<span class="hero-meta-chip is-blue">锁定测试: ${e(msMeta.cumulativeTestFiles.map(f => f.replace('test/', '')).join(' + '))}</span>` : ''}</div>` : ''}
      <p class="lh-stage-desc">${e(latestRun?.detail || msMeta?.qaPolicyLabel || km.desc)}</p>
      ${t.stage_kind === 'build' && isPass ? `<div class="lh-gate-strip">
        <span class="hero-meta-chip is-ok">✓ 锚点完好</span>
        <span class="hero-meta-chip is-ok">✓ ${msMeta?.sliceOrder && !isFinalBuild ? `前缀回归 (01..0${msMeta.sliceOrder})` : '全量契约测试'}</span>
        <span class="hero-meta-chip is-ok">✓ Anti-Stub</span>
        ${latestQr?.targetMockLedger ? `<span class="hero-meta-chip ${latestQr.targetMockLedger.mockOrDegradedCount > 0 ? 'is-warn' : 'is-ok'}">${latestQr.targetMockLedger.mockOrDegradedCount > 0 ? `挂牌 ${latestQr.targetMockLedger.mockOrDegradedCount} 项沙箱桩` : '✓ 0 外部仿真桩'}</span>` : ''}
        ${isFinalBuild ? '<span class="hero-meta-chip is-ok">✓ Chrome CDP 零报错</span><span class="hero-meta-chip is-ok">✓ 独立 QA 终审通过</span>' : ''}
      </div>` : ''}
    </article>`
  }).join('') : `<div class="lh-empty-box">
    <strong>尚未启动长程多里程碑开发任务</strong>
    <p>系统已根据 Step 3 架构图规划好 ${plannedStageCount} 个开发切片与测试策略（总步数上限 ≤${plannedStepBudget} 步），点击右上角启动即可在隔离 Git Worktree 中推进。</p>
  </div>`

  const curGateMode = pipe?.gate_mode || 'fast'
  const infraSuggested = board.suggestedInfraSpecs ?? []
  const infraSum = board.infraSummary ?? { total: 0, realCount: 0, dockerCount: 0, fallbackCount: 0, reachableCount: 0, unreachableCount: 0, uninitializedSuggestedCount: 0 }

  // Consolidated DSH Single-Row Strategy, Gate & Infra Strip
  const compactControlsBarHtml = `<div class="dsh-strategy-bar">
    ${(verticalPlan || archPlan) ? `<div class="dsh-strat-group" role="group" aria-label="拆单策略">
      <span class="dsh-strat-lbl">切单</span>
      <div class="ds-seg">
        ${verticalPlan ? `<button type="button" class="ds-seg-btn${effectiveMode === 'vertical_story' ? ' is-active' : ''}" data-slice-mode="vertical_story">垂直故事 (${verticalPlan.milestones.length})</button>` : ''}
        ${archPlan ? `<button type="button" class="ds-seg-btn${effectiveMode === 'arch_topology' ? ' is-active' : ''}" data-slice-mode="arch_topology">架构拓扑 (${archPlan.milestones.length})</button>` : ''}
        <button type="button" class="ds-seg-btn${effectiveMode === 'compact' ? ' is-active' : ''}" data-slice-mode="compact">紧凑 (3)</button>
      </div>
      <span class="dsh-budget-hint ds-num">上限 ≤${plannedStepBudget} 步</span>
    </div>` : ''}

    <div class="dsh-strat-group" role="group" aria-label="阶段停点策略">
      <span class="dsh-strat-lbl">停点</span>
      <div class="ds-seg">
        <button type="button" class="ds-seg-btn${curGateMode === 'step_by_step' ? ' is-active' : ''}" data-gate-mode="step_by_step" title="每做完一个阶段立即暂停供预览检查">逐阶段停</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'milestone' ? ' is-active' : ''}" data-gate-mode="milestone" title="架构与中间里程碑完成后暂停确认">里程碑</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'standard' ? ' is-active' : ''}" data-gate-mode="standard" title="仅在 M1 架构契约完成后暂停">仅架构</button>
        <button type="button" class="ds-seg-btn${curGateMode === 'fast' ? ' is-active' : ''}" data-gate-mode="fast" title="全自动连跑至终局验收">全自动</button>
      </div>
    </div>

    <div class="dsh-strat-right">
      ${connProv ? `<button type="button" class="dsh-ghost-pill ${connProv.isMockOrLoopback ? 'is-warn' : 'is-ok'}" data-toggle-real-only="1" title="点击切换强制真实大模型网关保护">
        <span class="ds-badge-dot"></span>
        <span>${e(connProv.primaryModel || connProv.endpointHost)}</span>
        <small>${enforceRealLLM ? '禁Mock' : '允许回环'}</small>
      </button>` : ''}
      ${(infraSum.total === 0 && infraSuggested.length > 0)
        ? `<button type="button" class="dsh-ghost-pill" data-quick-action="syncInfraManifest">${dsIcon('plus', 12)}<span>生成环境契约</span></button>`
        : ''}
      ${infraSum.total > 0
        ? `<button type="button" class="dsh-ghost-pill" data-quick-action="hotBindAndReverifyInfra" title="注入真连接串热重启预览并复测转正">${dsIcon('refresh', 12)}<span>热重启复测</span></button>`
        : ''}
      <button type="button" class="dsh-ghost-pill" data-form="infraBindingsModal">
        ${dsIcon('database', 12)}
        <span>环境 (${infraSum.realCount ? `${infraSum.realCount}真` : ''}${infraSum.realCount && infraSum.fallbackCount ? '/' : ''}${infraSum.fallbackCount ? `${infraSum.fallbackCount}降级` : (!infraSum.realCount ? (infraSum.total || infraSuggested.length) : '')})</span>
      </button>
    </div>
  </div>`

  const refBp = board.referenceBlueprint ?? null
  const waveMap = board.waveRoadmap ?? { currentWave: 1, nextLaunchableWave: null, waves: [] }
  const waveList = Array.isArray(waveMap.waves) ? waveMap.waves : []
  const nextWaveNum = waveMap.nextLaunchableWave
  const waveCellsHtml = waveList.map(w => {
    const stTone = w.status === 'released' ? 'ds-badge-success' : w.status === 'building' ? 'ds-badge-brand' : ''
    const stText = w.status === 'released' ? '已发布' : w.status === 'building' ? '演进构建中' : '待演进'
    const featCount = Array.isArray(w.features) ? w.features.length : 0
    const lockCount = Array.isArray(w.lockedTestFiles) ? w.lockedTestFiles.length : 0
    return `<div class="wave-cell${w.waveNumber === waveMap.currentWave ? ' is-active' : ''}">
      <div class="wave-cell-top">
        <strong class="wave-cell-title">Wave ${w.waveNumber}</strong>
        <span class="ds-badge ${stTone}"><span class="ds-badge-dot"></span>${stText}</span>
      </div>
      <div class="wave-cell-meta">${e(String(w.title || '').replace(/^Wave\s*\d+\s*·\s*/, ''))}</div>
      <div class="wave-cell-meta ds-num">条款 ${featCount} 项${lockCount > 0 ? ` · 锁定前序测试 ${lockCount} 套` : ''}${w.releasedCommit ? ` · <code>${e(String(w.releasedCommit).slice(0, 8))}</code>` : ''}</div>
    </div>`
  }).join('')

  const waveAndBlueprintBarHtml = `<div class="wave-blueprint-box">
    <div class="wave-head">
      <div class="wave-head-main">
        ${dsIcon('layers', 15)}
        <b>多波次渐进演进与标杆定标</b>
        ${refBp
          ? `<span class="hero-meta-chip is-ok">已对标 ${e(refBp.repoName)} (${e(refBp.complexityTier)} · ${(refBp.totals?.totalLines || 0).toLocaleString()} LOC · ${refBp.recommendedPlanningBudget?.recommendedSubSlicesPerHeavyPortal || 2} 子切片)</span>`
          : `<span class="hero-meta-chip">可绑定本地标杆代码仓以校准拆单深度并沉淀 Vault 模式</span>`}
      </div>
      <div class="row">
        <button type="button" class="secondary" data-form="referenceBlueprintModal">${dsIcon('gitBranch', 13)}<span>${refBp ? `标杆定标 (${e(refBp.repoName)})` : '标杆定标'}</span></button>
        ${(nextWaveNum && activeRuns.length === 0)
          ? `<button type="button" class="secondary is-accent" data-quick-action="launchNextWave" data-id="${nextWaveNum}">${dsIcon('zap', 13)}<span>启动 Wave ${nextWaveNum} 演进</span></button>`
          : ''}
      </div>
    </div>
    ${waveCellsHtml ? `<div class="wave-strip">${waveCellsHtml}</div>` : ''}
  </div>`

  const pausedGateRun = (pipe?.pending_gate_run_id ? runs.find(r => r.id === pipe.pending_gate_run_id) : null)
    || readyRuns[0]
    || null
  const pausedGateTask = pausedGateRun ? tasksList.find(t => t.id === pausedGateRun.task_id) : null
  const isGateStop = Boolean(pausedGateRun && pausedGateRun.status === 'ready')
  const stageStopBannerHtml = isGateStop ? `<div class="lh-qa-callout">
    <strong>阶段停点已就绪：<code>${e(pausedGateTask?.milestone_id || 'STAGE')}</code> ${e(pausedGateTask?.title || '')}</strong>
    <span>当前阶段已完成编码与门禁核验（${pausedGateRun.commit_sha ? `提交 <code>${e(formatCommit(pausedGateRun.commit_sha))}</code> · ` : ''}${e(pausedGateRun.detail || '门禁已通过')}），流水线已按停点策略暂停推进。</span>
    <div class="row">
      ${previewState?.running
        ? `<a class="button-link" href="${e(previewState.url)}" target="_blank" rel="noopener">打开本地预览 (${e(previewState.url)}) ↗</a><button type="button" class="secondary" data-quick-action="startPreview">重启预览</button>`
        : `<button type="button" class="secondary" data-quick-action="startPreview">启动本地预览</button>`}
      ${pipe?.pending_gate_run_id === pausedGateRun.id
        ? `<button type="button" class="sm-primary" data-quick-action="quickApproveStageGate" data-id="${e(pausedGateRun.id)}">批准放行下一阶段</button>${button('审阅 / 打回重修', 'stageGateReview', pausedGateRun.id)}`
        : `${button('确认验收通过', 'acceptRun', pausedGateRun.id)}${button('提意见退回重修', 'rejectAndRepair', pausedGateRun.id)}`}
    </div>
  </div>` : ''

  const allFeatsPassing = features.length > 0 && passingFeats === features.length && mockedFeats === 0
  const featLedgerHtml = features.length ? `<details class="arch-cov-box dsh-ledger-fold"${allFeatsPassing ? '' : ' open'}>
    <summary>
      <span>
        <b>原子功能验收账本</b> · 真链路通过 <b class="ds-num">${passingFeats}/${features.length}</b>${mockedFeats ? ` · 带桩待转正 <b class="ds-num">${mockedFeats}</b>` : ''}
        <span class="hero-meta-chip ${allFeatsPassing ? 'is-ok' : 'is-warn'}">${allFeatsPassing ? '✓ 全部真链路通过' : '含待核验/带桩项'}</span>
      </span>
      <small>${allFeatsPassing ? '点击展开完整明细' : '点击收起'}</small>
    </summary>
    <div class="arch-cov-body">
      <div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>编号</th><th>功能模块</th><th>可观察验收标准</th><th>状态与独立 QA 证据</th></tr></thead>
          <tbody>
            ${features.map(f => `<tr>
              <td><code>${e(f.id)}</code></td>
              <td><b>${e(f.title)}</b></td>
              <td>${e(f.acceptance)}</td>
              <td>
                <span class="hero-meta-chip ${f.status === 'passing' ? 'is-ok' : f.status === 'mocked_pass' ? 'is-warn' : ''}">${f.status === 'passing' ? '✓ 真链路通过' : f.status === 'mocked_pass' ? '带桩通过 (待转正)' : '○ 待核验'}</span>
                ${f.evidence ? `<br><small>${e(f.evidence)}</small>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </details>` : ''

  const tp = board.taskPool ?? null
  const taskPoolActiveOpen = Boolean(tp && (tp.queuedCount > 0 || (activeRuns.length > 0 && tp.runningCount > 0)))
  const taskPoolBoxHtml = tp ? `<details class="arch-cov-box lh-wbs-box"${taskPoolActiveOpen ? ' open' : ''}>
    <summary>
      <span>
        <b>角色优先级任务池</b> · 执行中 <b class="ds-num">${tp.runningCount}</b> · 排队中 <b class="ds-num">${tp.queuedCount}</b>
      </span>
      <small>展开任务池 (${(tp.items ?? []).length})</small>
    </summary>
    <div class="arch-cov-body">
      <div class="row">
        <button type="button" class="secondary" data-form="enqueueRoleTaskForm">＋ 批量派入任务</button>
      </div>
      ${(tp.items ?? []).length ? `<div class="arch-impact-wrap">
        <table class="trace-table">
          <thead><tr><th>优先级</th><th>执行角色</th><th>通道</th><th>任务与路由依据</th><th>状态</th><th>操作 / 摘要</th></tr></thead>
          <tbody>
            ${(tp.items ?? []).slice(0, 14).map(it => {
              const pLbl = it.priority === 0 ? 'P0 抢占' : it.priority === 1 ? 'P1 协同' : it.priority === 2 ? 'P2 工程' : 'P3 巡检'
              const stLbl = it.state === 'running' ? '执行中' : it.state === 'queued' ? '排队中' : it.state === 'superseded' ? '插话合并' : it.state === 'cancelled' ? '已取消' : it.state === 'failed' ? '阻断' : '✓ 已完成'
              return `<tr>
                <td><span class="hero-meta-chip ${it.priority === 0 ? 'is-warn' : it.priority === 1 ? 'is-blue' : ''}">${e(pLbl)}</span></td>
                <td><b>@${e(it.assigneeName)}</b></td>
                <td><small>${it.lane === 'heavy_work' ? 'Worktree 重通道' : '只读快通道'}</small></td>
                <td><b>${e(it.title)}</b>${it.routeReason ? `<br><small class="tp-reason">${e(it.routeReason)}</small>` : ''}</td>
                <td><span class="hero-meta-chip ${it.state === 'done' ? 'is-ok' : it.state === 'running' ? 'is-blue' : (it.state === 'failed' || it.state === 'superseded') ? 'is-warn' : ''}">${e(stLbl)}</span></td>
                <td>${it.state === 'queued' ? `<div class="row"><button type="button" class="secondary" data-quick-action="prioritizePoolTask" data-id="${e(it.id)}">插队 P0</button><button type="button" class="secondary" data-quick-action="cancelPoolTask" data-id="${e(it.id)}">取消</button></div>` : `<small>${e((it.resultSummary || '-').slice(0, 48))}</small>`}</td>
              </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>` : '<p class="empty">当前任务池空闲，在群聊发话、批量派单或启动流水线后会自动按角色与优先级入池调度。</p>'}
    </div>
  </details>` : ''

  return `<section class="plan-stage-card dsh-build-stage">
    <div class="plan-stage-head">
      <div>
        <h2>长程开发与外环验收</h2>
        <p>${e(stageText)} · 累计 <span class="ds-num">${totalRunSteps}</span> 步 / <span class="ds-num">${totalRunTokens.toLocaleString()}</span> tok · 条款 <b class="ds-num">${passingFeats}/${features.length}</b></p>
      </div>
      <div class="row">
        ${syncRepoHtml}
        ${primaryActionHtml}
        ${overflowMenuHtml}
      </div>
    </div>

    <div id="live-trace" class="live-trace"${activeRuns.length ? '' : ' hidden'}>${activeRuns.length ? '正在实时监听内置 Agent Loop 执行步骤、工具调用与外环质量门禁事件…' : ''}</div>

    ${compactControlsBarHtml}
    ${waveAndBlueprintBarHtml}
    ${stageStopBannerHtml}
    ${taskPoolBoxHtml}
    ${wbsPreviewHtml}
    <div class="lh-stage-list">${milestoneCards}</div>
    ${featLedgerHtml}
  </section>`
}

const analysisOutcomes={running:'执行中',accepted:'待审阅',clarify:'待你澄清',correct:'已退回自行修正',exhausted:'修正仍未通过',unknown:'等待进程核查',failed:'执行失败'}
const attemptsOf=id=>(board.analysisAttempts??[]).filter(a=>a.run_id===id)
function analysisView() {
  if (!board.analyses.length) return ''
  return block('成员分析',board.analyses.map(x=>{
    const turns=attemptsOf(x.id), last=turns.at(-1)
    const usage = x.tokens_used > 0 ? ` · ${x.steps_count || 0} 步 · ${x.tokens_used.toLocaleString()} tok` : ''
    return item(analysisKinds[x.kind],tag(x.state)+small(' '+memberName(x.member_id)+(last?' · 第 '+last.attempt+' 轮 · '+analysisOutcomes[last.outcome]:'')+usage)+p(x.detail),
      button('查看过程与结果','analysis',x.id)+(x.state==='unknown'?button('核查退出','analysisExit',x.id):''))
  }).join(''))
}

function meetings() {
  const rows = board.meetings.map(x=>item(x.title,tag(x.state)+small(` ${x.kind === 'kickoff' ? '启动会' : '复盘会'}`)+p(x.notes),
    x.state==='open' ? button('确认决议','decideMeeting',x.id) : '')).join('')
  return block('会议',rows || empty('发起启动会确认范围，或用复盘会登记改进。'),button('发起启动会','meeting','','kickoff')+button('准备启动材料','ask','','kickoff')+button('发起复盘会','meeting','','retro'))
    + block('已确认承诺',board.commitments.map(x=>item(x.id+' · v'+x.version,p(x.body))).join('') || empty('暂无已确认承诺。'))
    + block('独立验收场景',board.scenarios.map(x=>item(x.commitment_id ? x.commitment_id+' · v'+x.commitment_version : '待澄清',p(x.body)+small(x.id))).join('') || empty('确认承诺后登记场景。'),button('提交验收场景','scenario')+button('请成员独立设计','ask','','independent'))
    + block('试用反馈',board.feedback.map(x=>item(issue(x.issue_id)?.title ?? '反馈',small(`${x.source} · ${x.external_id} · ${x.version}`),
      button('查看工单','issueDetails',x.issue_id))).join('') || empty('没有登记的试用反馈。'),button('登记反馈','feedback'))
    + block('周期复盘',board.operations.map(x=>item(x.title,small(`每 ${x.interval_hours} 小时 · ${x.enabled ? new Date(x.next_due).toLocaleString() : '已暂停'}`),
      button('编辑计划','operations',x.id))).join('') || empty('尚未设置周期复盘。'),button('增加计划','operations')+button('请成员复盘','ask','','retro')+button('沉淀为 SKILL.md','promoteRetroSkill'))
    + analysisView()
}

function memory() {
  return block('规则与 Skill',board.memory.map(x=>item(`${x.title} · v${x.version}`,tag(x.status)+small(` ${x.kind === 'skill' ? 'Skill' : '业务规则'} · ${x.id}`)+p(x.body)+
    board.trials.filter(t=>t.skill_id===x.id && t.version===x.version).map(t=>small(`复跑 · ${t.sample} · ${status(run(t.run_id)?.status)}`)).join(' '),
    x.status==='candidate' ? [x.kind==='skill' ? button('记录独立复跑','trial',x.id,String(x.version)) : '',button('确认发布','publish',x.id,String(x.version))].join('') :
    x.status==='published' ? button('修订','editMemory',x.id,String(x.version))+button('停用','retire',x.id,String(x.version)) : '')).join('') || empty('先提出一条规则或 Skill，再按证据确认。'),
    button('新增规则','memory','','rule')+button('提议 Skill','memory','','skill'))
}

function field(name,label,options={}) {
  const { value='', type='text', required=true, choices, help='', placeholder='', list='' } = options
  const attributes = `name="${e(name)}"${required ? ' required' : ''}${list ? ` list="${e(list)}"` : ''}`
  const control = choices ? `<select ${attributes}>${choices.map(([key,title])=>`<option value="${e(key)}"${String(key)===String(value)?' selected':''}>${e(title)}</option>`).join('')}</select>` :
    ['area','json','lines'].includes(type) ? `<textarea ${attributes} data-shape="${type}" placeholder="${e(placeholder)}">${e(type==='json' && typeof value==='object' ? pretty(value) : value)}</textarea>` :
    `<input ${attributes} type="${type}" value="${e(value)}" placeholder="${e(placeholder)}">`
  return `<label>${e(label)}${control}${help ? small(help) : ''}</label>`
}

const optional = options => ({required:false,...options})
const repChoices = () => board.repos.map(x => [x.repoId,x.repoId])
const members = () => [['','自动匹配'],...board.members.map(x=>[x.id,x.name])]
const select = (choices,value='') => ({choices,value})
const area = (value='',help='') => ({type:'area',value,help})
const data = (value,help='') => ({type:'json',value,help})
const lines = (value='') => ({type:'lines',value})
const number = value => ({type:'number',value})
const row = (list,id) => list.find(x=>x.id===id)
const role = (id) => board.roles.find(x=>x.id===id)

function mdInline(raw) {
  let s = e(raw)
  s = s.replace(/`([^`]+)`/g, (_, inner) => {
    const trimmed = inner.trim()
    if (/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(trimmed)) {
      return `<code class="md-hex"><svg class="color-swatch" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="0.5" y="0.5" width="11" height="11" rx="3" fill="${trimmed}" stroke="#cbd5e1" stroke-width="1"/></svg>${trimmed}</code>`
    }
    return `<code>${inner}</code>`
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/\[P0\]/g, '<span class="md-pill p0">P0</span>')
  s = s.replace(/\[P1\]/g, '<span class="md-pill p1">P1</span>')
  s = s.replace(/\[待核实\]/g, '<span class="md-pill defer">待核实</span>')
  return s
}

function hexSafe(val, fallback) {
  const s = String(val ?? '').trim()
  return /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(s) ? s : fallback
}

function svgClip(raw, maxUnits = 18) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim()
  let used = 0
  let out = ''
  for (const ch of s) {
    const w = ch.charCodeAt(0) > 127 ? 1.85 : 1
    if (used + w > maxUnits) return out + '…'
    out += ch
    used += w
  }
  return out
}

function extractPalette(spec) {
  const tokens = Array.isArray(spec?.designSystem?.colorTokens) ? spec.designSystem.colorTokens : []
  const pick = (re, fb) => {
    const hit = tokens.find(t => re.test(`${t.name ?? ''} ${t.usage ?? ''}`))
    return hexSafe(hit?.value, fb)
  }
  return {
    primary: pick(/brand-primary|primary|主色|强调|主按钮/i, '#3658a6'),
    dark: pick(/brand-dark|dark|深色|顶栏|舞台/i, '#1f2433'),
    surface: pick(/^--surface$|卡片|内容面/i, '#ffffff'),
    muted: pick(/surface-muted|灰底|背景/i, '#f4f6fa'),
    text: pick(/text-primary|正文|主标题/i, '#182230'),
    sub: pick(/text-secondary|次要|辅助/i, '#64748b'),
    info: pick(/seat-available|info|可售|蓝/i, '#3b82f6'),
    warn: pick(/seat-locked|warn|锁定|倒计时|黄/i, '#f59e0b'),
    success: pick(/success|成功|通过/i, '#10b981'),
    danger: pick(/danger|error|错误|失败|红/i, '#ef4444'),
    tokens,
  }
}

function inferScreenKind(screen) {
  const txt = `${screen.title ?? ''} ${screen.route ?? ''} ${screen.actor ?? ''}`.toLowerCase()
  if (/workbench|坐席|三栏|copilot|inbox|工作台/.test(txt)) return 'workbench'
  if (/knowledge|\/kb|知识库|冷启动|文档管理/.test(txt)) return 'knowledge'
  if (/eval|评测|门禁|质检|坏例/.test(txt)) return 'eval'
  if (/\/admin\/ops|\/ops|运营看板|运营总览|运营后台|计费|策略|仪表盘|dashboard/.test(txt)) return 'ops_admin'
  if (/\/chat|widget|会话窗|咨询窗|客户端/.test(txt)) return 'chat'
  if (/admin|后台|管理|console|audit|审计/.test(txt)) return 'admin'
  if (/order|pay|checkout|订单|支付|结算|票夹/.test(txt)) return 'order'
  if (/event|detail|seat|选座|详情|演出详情|场次/.test(txt)) return 'detail'
  if (/login|register|auth|登录|注册/.test(txt)) return 'auth'
  if (/^\/$|list|home|首页|列表|广场|市场/.test(txt)) return 'list'
  return 'generic'
}

function renderAdminSidebarMini(out, x, y, h, activeIdx, pal) {
  const navW = 54
  out.push(`<rect x="${x}" y="${y}" width="${navW}" height="${h}" fill="#0f172a"/>`)
  out.push(`<rect x="${x + 8}" y="${y + 7}" width="38" height="9" rx="3" fill="${pal.primary}"/>`)
  out.push(`<text x="${x + 27}" y="${y + 14}" text-anchor="middle" font-size="6.5" font-weight="700" fill="#ffffff">运营后台</text>`)
  const navs = ['知识库', '评测门禁', '运营看板', '规则权限']
  navs.forEach((lbl, i) => {
    const ny = y + 23 + i * 21
    const isAct = i === activeIdx
    out.push(`<rect x="${x + 5}" y="${ny}" width="${navW - 10}" height="15" rx="3.5" fill="${isAct ? pal.primary : '#ffffff'}" fill-opacity="${isAct ? '0.92' : '0.10'}"/>`)
    out.push(`<text x="${x + navW / 2}" y="${ny + 10}" text-anchor="middle" font-size="7" font-weight="${isAct ? '700' : '500'}" fill="${isAct ? '#ffffff' : '#cbd5e1'}">${lbl}</text>`)
  })
  return { rx: x + navW + 7, rw: -navW - 13 }
}

function renderMiniWireframe(kind, x, y, w, h, pal) {
  const out = []
  if (kind === 'chat') {
    // Customer Chat Widget: header with AI online + persistent amber 转人工 CTA + citation bubble + input bar
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="22" fill="#0f172a"/>`)
    out.push(`<circle cx="${x + 12}" cy="${y + 11}" r="3.5" fill="#22c55e"/>`)
    out.push(`<text x="${x + 20}" y="${y + 14}" font-size="8.5" font-weight="700" fill="#ffffff">智能客服 · AI 助手</text>`)
    out.push(`<rect x="${x + w - 58}" y="${y + 4}" width="52" height="14" rx="7" fill="#f59e0b"/>`)
    out.push(`<text x="${x + w - 32}" y="${y + 13.5}" text-anchor="middle" font-size="7.2" font-weight="700" fill="#ffffff">一键转人工</text>`)
    // User query bubble (right)
    out.push(`<rect x="${x + w - 120}" y="${y + 29}" width="112" height="19" rx="8" fill="${pal.primary}"/>`)
    out.push(`<text x="${x + w - 64}" y="${y + 41}" text-anchor="middle" font-size="7.5" fill="#ffffff">退款进度怎么查询？</text>`)
    // AI cited answer card (left)
    out.push(`<rect x="${x + 8}" y="${y + 54}" width="${w - 42}" height="46" rx="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>`)
    out.push(`<rect x="${x + 14}" y="${y + 60}" width="30" height="10" rx="5" fill="#dbeafe"/>`)
    out.push(`<text x="${x + 29}" y="${y + 67.5}" text-anchor="middle" font-size="6.5" font-weight="700" fill="#1d4ed8">AI 回答</text>`)
    out.push(`<rect x="${x + 48}" y="${y + 62}" width="${w - 104}" height="5" rx="2" fill="#94a3b8"/>`)
    out.push(`<rect x="${x + 14}" y="${y + 74}" width="${w - 64}" height="5" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x + 14}" y="${y + 84}" width="44" height="11" rx="4" fill="#f0fdfa" stroke="#99f6e4" stroke-width="0.8"/>`)
    out.push(`<text x="${x + 36}" y="${y + 92}" text-anchor="middle" font-size="6.5" fill="#0f766e">📄 引用 1</text>`)
    out.push(`<rect x="${x + 62}" y="${y + 84}" width="44" height="11" rx="4" fill="#f0fdfa" stroke="#99f6e4" stroke-width="0.8"/>`)
    out.push(`<text x="${x + 84}" y="${y + 92}" text-anchor="middle" font-size="6.5" fill="#0f766e">📄 引用 2</text>`)
    out.push(`<text x="${x + w - 50}" y="${y + 92}" text-anchor="end" font-size="7.5" fill="#64748b">👍 👎</text>`)
    // Bottom composer
    out.push(`<rect x="${x + 8}" y="${y + h - 22}" width="${w - 58}" height="16" rx="4" fill="#ffffff" stroke="#cbd5e1" stroke-width="0.9"/>`)
    out.push(`<text x="${x + 14}" y="${y + h - 11.5}" font-size="7" fill="#94a3b8">输入问题…</text>`)
    out.push(`<rect x="${x + w - 45}" y="${y + h - 22}" width="37" height="16" rx="4" fill="${pal.primary}"/>`)
    out.push(`<text x="${x + w - 26.5}" y="${y + h - 11.5}" text-anchor="middle" font-size="7.5" font-weight="600" fill="#ffffff">发送</text>`)
  } else if (kind === 'workbench') {
    // High-density 3-column Agent Copilot Workbench
    const c1 = Math.floor(w * 0.27)
    const c2 = Math.floor(w * 0.42)
    const c3 = w - c1 - c2
    // Top thin bar
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="18" fill="#0f172a"/>`)
    out.push(`<text x="${x + 8}" y="${y + 12}" font-size="7.8" font-weight="700" fill="#ffffff">坐席工作台 · 待接管 3</text>`)
    out.push(`<rect x="${x + w - 48}" y="${y + 3}" width="42" height="12" rx="6" fill="#16a34a"/>`)
    out.push(`<text x="${x + w - 27}" y="${y + 11.5}" text-anchor="middle" font-size="6.8" fill="#ffffff">● 在线</text>`)
    // Col 1: SLA Queue
    out.push(`<rect x="${x}" y="${y + 18}" width="${c1}" height="${h - 18}" fill="#f8fafc" stroke="#e2e8f0" stroke-width="0.8"/>`)
    const qCols = ['#dc2626', '#f59e0b', '#2563eb']
    const qTags = ['高危', 'SLA', '普通']
    for (let i = 0; i < 3; i++) {
      const qy = y + 24 + i * 32
      out.push(`<rect x="${x + 4}" y="${qy}" width="${c1 - 8}" height="26" rx="4" fill="${i === 0 ? '#eff6ff' : '#ffffff'}" stroke="${i === 0 ? pal.primary : '#e2e8f0'}" stroke-width="0.9"/>`)
      out.push(`<rect x="${x + 8}" y="${qy + 4}" width="22" height="9" rx="4" fill="${qCols[i]}" fill-opacity="0.18"/>`)
      out.push(`<text x="${x + 19}" y="${qy + 11}" text-anchor="middle" font-size="6.3" font-weight="700" fill="${qCols[i]}">${qTags[i]}</text>`)
      out.push(`<rect x="${x + 8}" y="${qy + 17}" width="${c1 - 20}" height="4" rx="1.5" fill="#cbd5e1"/>`)
    }
    // Col 2: Handoff Bundle + Live Conversation
    const x2 = x + c1
    out.push(`<rect x="${x2}" y="${y + 18}" width="${c2}" height="${h - 18}" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.8"/>`)
    out.push(`<rect x="${x2 + 5}" y="${y + 23}" width="${c2 - 10}" height="24" rx="4" fill="#fffbeb" stroke="#fcd34d" stroke-width="0.8"/>`)
    out.push(`<text x="${x2 + 10}" y="${y + 33}" font-size="7" font-weight="700" fill="#92400e">📦 交接包：低置信转人工</text>`)
    out.push(`<rect x="${x2 + 10}" y="${y + 38}" width="${c2 - 24}" height="4" rx="1.5" fill="#fde68a"/>`)
    out.push(`<rect x="${x2 + 6}" y="${y + 54}" width="${c2 - 30}" height="16" rx="5" fill="#f1f5f9"/>`)
    out.push(`<rect x="${x2 + 24}" y="${y + 76}" width="${c2 - 30}" height="16" rx="5" fill="${pal.primary}" fill-opacity="0.16"/>`)
    out.push(`<rect x="${x2 + 5}" y="${y + h - 20}" width="${c2 - 10}" height="14" rx="3.5" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.8"/>`)
    // Col 3: Copilot 3-button Draft
    const x3 = x2 + c2
    out.push(`<rect x="${x3}" y="${y + 18}" width="${c3}" height="${h - 18}" fill="#f8fbff" stroke="#e2e8f0" stroke-width="0.8"/>`)
    out.push(`<text x="${x3 + 6}" y="${y + 31}" font-size="7.2" font-weight="700" fill="#1d4ed8">✨ Copilot 草稿</text>`)
    out.push(`<rect x="${x3 + 5}" y="${y + 36}" width="${c3 - 10}" height="44" rx="4" fill="#ffffff" stroke="#bfdbfe" stroke-width="0.9"/>`)
    out.push(`<rect x="${x3 + 9}" y="${y + 43}" width="${c3 - 20}" height="4.5" rx="1.5" fill="#94a3b8"/>`)
    out.push(`<rect x="${x3 + 9}" y="${y + 52}" width="${c3 - 26}" height="4.5" rx="1.5" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x3 + 9}" y="${y + 62}" width="${c3 - 30}" height="4.5" rx="1.5" fill="#cbd5e1"/>`)
    const bw = Math.floor((c3 - 14) / 3)
    const bCfg = [[pal.primary, '#fff', '采纳'], ['#e2e8f0', '#334155', '改写'], ['#fee2e2', '#991b1b', '弃用']]
    bCfg.forEach(([bg, fg, lbl], i) => {
      const bx = x3 + 5 + i * (bw + 2)
      out.push(`<rect x="${bx}" y="${y + 86}" width="${bw}" height="15" rx="3.5" fill="${bg}"/>`)
      out.push(`<text x="${bx + bw / 2}" y="${y + 96}" text-anchor="middle" font-size="6.8" font-weight="700" fill="${fg}">${lbl}</text>`)
    })
    out.push(`<rect x="${x3 + 5}" y="${y + 106}" width="${c3 - 10}" height="15" rx="3.5" fill="#0f766e"/>`)
    out.push(`<text x="${x3 + c3 / 2}" y="${y + 116}" text-anchor="middle" font-size="7" font-weight="600" fill="#ffffff">标记解决 / 升工单</text>`)
  } else if (kind === 'knowledge') {
    // Ops Admin Console: Knowledge Cold-Start & Version Publishing
    const side = renderAdminSidebarMini(out, x, y, h, 0, pal)
    const rx = side.rx
    const rw = w + side.rw
    // Upload + URL crawl dropzone
    out.push(`<rect x="${rx}" y="${y + 7}" width="${rw}" height="28" rx="5" fill="#eff6ff" stroke="#93c5fd" stroke-width="1" stroke-dasharray="3 2"/>`)
    out.push(`<text x="${rx + 8}" y="${y + 19}" font-size="7.5" font-weight="700" fill="#1d4ed8">＋ 批量导入文档 / URL 抓取</text>`)
    out.push(`<text x="${rx + 8}" y="${y + 30}" font-size="6.5" fill="#475569">自动切分 · 租户隔离 · 进评测发布</text>`)
    // Knowledge table
    out.push(`<rect x="${rx}" y="${y + 41}" width="${rw}" height="${h - 48}" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    const rows = [['退款政策 v2.1', '生效中', '#16a34a'], ['售后 FAQ.pdf', '索引中', '#d97706'], ['旧版手册.docx', '已过期', '#dc2626']]
    rows.forEach(([name, st, col], i) => {
      const ry = y + 53 + i * 24
      out.push(`<text x="${rx + 7}" y="${ry + 4}" font-size="7.2" font-weight="600" fill="#1e293b">${name}</text>`)
      out.push(`<rect x="${rx + rw - 42}" y="${ry - 5}" width="36" height="13" rx="6.5" fill="${col}" fill-opacity="0.15"/>`)
      out.push(`<text x="${rx + rw - 24}" y="${ry + 4}" text-anchor="middle" font-size="6.5" font-weight="700" fill="${col}">${st}</text>`)
      if (i < 2) out.push(`<line x1="${rx + 5}" y1="${ry + 12}" x2="${rx + rw - 5}" y2="${ry + 12}" stroke="#f1f5f9" stroke-width="1"/>`)
    })
  } else if (kind === 'eval') {
    // Ops Admin Console: Offline Eval Gate & Badcase Labeling
    const side = renderAdminSidebarMini(out, x, y, h, 1, pal)
    const rx = side.rx
    const rw = w + side.rw
    // 3 KPI tiles
    const kpis = [['金标通过率', '96.4%', '#16a34a'], ['红线拦截', '0 越权', '#2563eb'], ['待标坏例', '12 条', '#d97706']]
    const kw = Math.floor((rw - 8) / 3)
    kpis.forEach(([lbl, val, col], i) => {
      const kx = rx + i * (kw + 4)
      out.push(`<rect x="${kx}" y="${y + 7}" width="${kw}" height="32" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
      out.push(`<text x="${kx + 6}" y="${y + 18}" font-size="6.3" fill="#64748b">${lbl}</text>`)
      out.push(`<text x="${kx + 6}" y="${y + 32}" font-size="9" font-weight="700" fill="${col}">${val}</text>`)
    })
    // Release Gate bar
    out.push(`<rect x="${rx}" y="${y + 45}" width="${rw}" height="22" rx="4.5" fill="#ecfdf5" stroke="#86efac" stroke-width="0.9"/>`)
    out.push(`<text x="${rx + 8}" y="${y + 59}" font-size="7.2" font-weight="700" fill="#166534">🛡️ 发布门禁通过</text>`)
    out.push(`<rect x="${rx + rw - 50}" y="${y + 49}" width="44" height="14" rx="4" fill="#16a34a"/>`)
    out.push(`<text x="${rx + rw - 28}" y="${y + 58.5}" text-anchor="middle" font-size="6.8" font-weight="700" fill="#ffffff">放行发布</text>`)
    // Badcase list
    out.push(`<rect x="${rx}" y="${y + 73}" width="${rw}" height="${h - 80}" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    out.push(`<text x="${rx + 7}" y="${y + 85}" font-size="7" font-weight="600" fill="#334155">坏例回流标注队列</text>`)
    out.push(`<rect x="${rx + 7}" y="${y + 92}" width="${rw - 48}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rx + 7}" y="${y + 104}" width="${rw - 62}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rx + rw - 36}" y="${y + 90}" width="30" height="11" rx="4" fill="#fef3c7"/>`)
    out.push(`<text x="${rx + rw - 21}" y="${y + 98}" text-anchor="middle" font-size="6.3" font-weight="700" fill="#b45309">待标注</text>`)
  } else if (kind === 'ops_admin') {
    // Ops Admin Console: Metrics, Billing, High-Risk Rules & Tenant RBAC
    const side = renderAdminSidebarMini(out, x, y, h, 2, pal)
    const rx = side.rx
    const rw = w + side.rw
    const kpis = [['AI 解决率', '58.2%', pal.primary], ['CSAT', '4.68', '#16a34a'], ['单会话成本', '¥0.12', '#0d9488']]
    const kw = Math.floor((rw - 8) / 3)
    kpis.forEach(([lbl, val, col], i) => {
      const kx = rx + i * (kw + 4)
      out.push(`<rect x="${kx}" y="${y + 7}" width="${kw}" height="32" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
      out.push(`<text x="${kx + 6}" y="${y + 18}" font-size="6.3" fill="#64748b">${lbl}</text>`)
      out.push(`<text x="${kx + 6}" y="${y + 32}" font-size="9" font-weight="700" fill="${col}">${val}</text>`)
    })
    // Mini trend chart (left) + High-risk rule switches (right)
    const leftW = Math.floor(rw * 0.48)
    out.push(`<rect x="${rx}" y="${y + 45}" width="${leftW}" height="${h - 52}" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    out.push(`<text x="${rx + 6}" y="${y + 57}" font-size="6.8" font-weight="600" fill="#334155">7 日自动解决趋势</text>`)
    const bars = [22, 28, 26, 34, 38, 42]
    bars.forEach((bh, i) => {
      out.push(`<rect x="${rx + 8 + i * 13}" y="${y + h - 14 - bh}" width="8" height="${bh}" rx="2" fill="${i === 5 ? pal.primary : '#93c5fd'}"/>`)
    })
    const ruleX = rx + leftW + 5
    const ruleW = rw - leftW - 5
    out.push(`<rect x="${ruleX}" y="${y + 45}" width="${ruleW}" height="${h - 52}" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    out.push(`<text x="${ruleX + 6}" y="${y + 57}" font-size="6.8" font-weight="600" fill="#334155">策略与租户管控</text>`)
    const rules = ['高危无条件转人工', '置信度门控 0.60', '租户隔离 & 计费']
    rules.forEach((rl, i) => {
      const ry = y + 71 + i * 17
      out.push(`<text x="${ruleX + 6}" y="${ry}" font-size="6.3" fill="#475569">${rl}</text>`)
      out.push(`<rect x="${ruleX + ruleW - 22}" y="${ry - 7}" width="16" height="9" rx="4.5" fill="#16a34a"/>`)
      out.push(`<circle cx="${ruleX + ruleW - 10.5}" cy="${ry - 2.5}" r="3" fill="#ffffff"/>`)
    })
  } else if (kind === 'list') {
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="20" fill="${pal.dark}"/>`)
    out.push(`<rect x="${x + 8}" y="${y + 5}" width="32" height="10" rx="3" fill="${pal.primary}"/>`)
    out.push(`<rect x="${x + 48}" y="${y + 5}" width="${w - 86}" height="10" rx="5" fill="#ffffff" fill-opacity="0.18"/>`)
    out.push(`<rect x="${x + w - 32}" y="${y + 5}" width="24" height="10" rx="3" fill="#ffffff" fill-opacity="0.28"/>`)
    // Filter pills
    for (let i = 0; i < 4; i++) {
      out.push(`<rect x="${x + 8 + i * 42}" y="${y + 26}" width="36" height="9" rx="4.5" fill="${i === 0 ? pal.primary : '#e2e8f0'}" fill-opacity="${i === 0 ? '0.18' : '1'}"/>`)
    }
    // 2x2 poster cards
    const cw = Math.floor((w - 24) / 2)
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        const cx = x + 8 + c * (cw + 8)
        const cy = y + 41 + r * 43
        out.push(`<rect x="${cx}" y="${cy}" width="${cw}" height="38" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
        out.push(`<rect x="${cx + 4}" y="${cy + 4}" width="24" height="30" rx="3" fill="${(r + c) % 2 === 0 ? pal.dark : '#334155'}"/>`)
        out.push(`<rect x="${cx + 32}" y="${cy + 6}" width="${cw - 38}" height="6" rx="2" fill="#cbd5e1"/>`)
        out.push(`<rect x="${cx + 32}" y="${cy + 16}" width="${cw - 50}" height="5" rx="2" fill="#e2e8f0"/>`)
        out.push(`<rect x="${cx + 32}" y="${cy + 25}" width="28" height="8" rx="3" fill="${pal.primary}"/>`)
      }
    }
  } else if (kind === 'detail') {
    // Dark stage + 3-state seat map + right sticky checkout drawer
    const leftW = Math.floor(w * 0.6)
    const rightX = x + leftW + 4
    const rightW = w - leftW - 10
    out.push(`<rect x="${x}" y="${y}" width="${leftW + 2}" height="${h}" fill="${pal.dark}"/>`)
    out.push(`<path d="M ${x + 16} ${y + 18} Q ${x + leftW / 2} ${y + 8} ${x + leftW - 14} ${y + 18}" fill="none" stroke="${pal.primary}" stroke-width="2.5"/>`)
    out.push(`<text x="${x + leftW / 2}" y="${y + 27}" text-anchor="middle" font-size="7.5" fill="#94a3b8">STAGE 舞台</text>`)
    // 5x5 seat dots
    const states = [pal.info, pal.info, pal.warn, pal.info, '#64748b', pal.info, pal.warn, pal.warn, pal.info, '#64748b', pal.info, pal.info, pal.info, '#64748b', '#64748b', pal.info, pal.info, pal.info, pal.info, pal.info]
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 5; c++) {
        const sx = x + 16 + c * 17
        const sy = y + 36 + r * 16
        const fill = states[r * 5 + c] || pal.info
        out.push(`<rect x="${sx}" y="${sy}" width="11" height="11" rx="3" fill="${fill}"/>`)
      }
    }
    // Legend
    out.push(`<circle cx="${x + 18}" cy="${y + 109}" r="3" fill="${pal.info}"/><text x="${x + 24}" y="${y + 112}" font-size="7" fill="#cbd5e1">可售</text>`)
    out.push(`<circle cx="${x + 48}" cy="${y + 109}" r="3" fill="${pal.warn}"/><text x="${x + 54}" y="${y + 112}" font-size="7" fill="#cbd5e1">锁座</text>`)
    out.push(`<circle cx="${x + 78}" cy="${y + 109}" r="3" fill="#64748b"/><text x="${x + 84}" y="${y + 112}" font-size="7" fill="#cbd5e1">已售</text>`)
    // Right sticky panel
    out.push(`<rect x="${rightX}" y="${y + 6}" width="${rightW}" height="${h - 12}" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 14}" width="${rightW - 12}" height="7" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 27}" width="${rightW - 12}" height="14" rx="3" fill="#fef3c7" stroke="${pal.warn}" stroke-width="0.8"/>`)
    out.push(`<text x="${rightX + rightW / 2}" y="${y + 37}" text-anchor="middle" font-size="7.5" font-weight="600" fill="#b45309">14:59 锁座</text>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 49}" width="${rightW - 18}" height="6" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 60}" width="${rightW - 24}" height="6" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + h - 30}" width="${rightW - 12}" height="18" rx="4" fill="${pal.primary}"/>`)
    out.push(`<text x="${rightX + rightW / 2}" y="${y + h - 18}" text-anchor="middle" font-size="8" font-weight="600" fill="#ffffff">提交订单</text>`)
  } else if (kind === 'order') {
    // Countdown banner + order card + pay button
    out.push(`<rect x="${x + 8}" y="${y + 8}" width="${w - 16}" height="18" rx="4" fill="#fef3c7" stroke="${pal.warn}" stroke-width="0.8"/>`)
    out.push(`<text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" font-size="8" font-weight="600" fill="#b45309">⏱ 支付倒计时 · 幂等单号校验</text>`)
    out.push(`<rect x="${x + 8}" y="${y + 32}" width="${w - 16}" height="46" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${x + 15}" y="${y + 40}" width="72" height="7" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x + 15}" y="${y + 52}" width="${w - 40}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${x + 15}" y="${y + 62}" width="54" height="8" rx="3" fill="${pal.success}" fill-opacity="0.16"/>`)
    out.push(`<text x="${x + 42}" y="${y + 69}" text-anchor="middle" font-size="7" font-weight="600" fill="${pal.success}">实名电子票</text>`)
    out.push(`<rect x="${x + 8}" y="${y + 86}" width="${Math.floor((w - 22) / 2)}" height="22" rx="4" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="0.8"/>`)
    out.push(`<text x="${x + 8 + Math.floor((w - 22) / 4)}" y="${y + 100}" text-anchor="middle" font-size="8" fill="#475569">取消释放</text>`)
    out.push(`<rect x="${x + 14 + Math.floor((w - 22) / 2)}" y="${y + 86}" width="${Math.floor((w - 22) / 2)}" height="22" rx="4" fill="${pal.primary}"/>`)
    out.push(`<text x="${x + 14 + Math.floor((w - 22) * 3 / 4)}" y="${y + 100}" text-anchor="middle" font-size="8" font-weight="600" fill="#ffffff">立即支付</text>`)
  } else if (kind === 'admin') {
    // Dark left sidebar + KPI tiles + status table
    out.push(`<rect x="${x}" y="${y}" width="44" height="${h}" fill="${pal.dark}"/>`)
    for (let i = 0; i < 4; i++) {
      out.push(`<rect x="${x + 6}" y="${y + 10 + i * 16}" width="32" height="9" rx="3" fill="${i === 0 ? pal.primary : '#ffffff'}" fill-opacity="${i === 0 ? '0.9' : '0.16'}"/>`)
    }
    const rx = x + 50
    const rw = w - 56
    for (let i = 0; i < 3; i++) {
      const tw = Math.floor((rw - 8) / 3)
      out.push(`<rect x="${rx + i * (tw + 4)}" y="${y + 8}" width="${tw}" height="24" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.8"/>`)
      out.push(`<rect x="${rx + i * (tw + 4) + 5}" y="${y + 14}" width="${tw - 14}" height="4" rx="1.5" fill="#cbd5e1"/>`)
      out.push(`<rect x="${rx + i * (tw + 4) + 5}" y="${y + 22}" width="${tw - 18}" height="5" rx="1.5" fill="${i === 0 ? pal.primary : pal.info}"/>`)
    }
    out.push(`<rect x="${rx}" y="${y + 38}" width="${rw}" height="${h - 46}" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.8"/>`)
    const rowCols = [pal.success, pal.warn, pal.danger]
    for (let i = 0; i < 3; i++) {
      const ry = y + 48 + i * 20
      out.push(`<rect x="${rx + 6}" y="${ry}" width="${rw - 48}" height="6" rx="2" fill="#e2e8f0"/>`)
      out.push(`<rect x="${rx + rw - 36}" y="${ry - 2}" width="30" height="10" rx="4" fill="${rowCols[i]}" fill-opacity="0.18"/>`)
      out.push(`<circle cx="${rx + rw - 29}" cy="${ry + 3}" r="2.2" fill="${rowCols[i]}"/>`)
    }
  } else {
    // Generic clean screen
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="18" fill="${pal.dark}"/>`)
    out.push(`<rect x="${x + 8}" y="${y + 5}" width="44" height="8" rx="3" fill="${pal.primary}"/>`)
    out.push(`<rect x="${x + 10}" y="${y + 26}" width="${w - 20}" height="32" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${x + 18}" y="${y + 34}" width="${w - 56}" height="7" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x + 18}" y="${y + 46}" width="${w - 76}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${x + 10}" y="${y + 66}" width="${w - 20}" height="24" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${x + 10}" y="${y + 96}" width="64" height="16" rx="4" fill="${pal.primary}"/>`)
  }
  return out.join('')
}

function collectPortalScreens(spec) {
  const raw = Array.isArray(spec?.wireframes) && spec.wireframes.length
    ? spec.wireframes.map(w => ({
        title: String(w.title || '页面'),
        route: String(w.route || '/'),
        actor: String(w.actor || ''),
        keyActions: Array.isArray(w.keyActions) ? w.keyActions : [],
        states: Array.isArray(w.states) ? w.states : [],
        layout: String(w.layout || ''),
      }))
    : []
  const screens = raw.length ? raw.slice(0, 7) : [
    { title: '入口首页', route: '/', actor: '用户', keyActions: ['核心浏览与发起操作'], states: ['正常态', '空态'], layout: '' },
    { title: '核心处理工作台', route: '/workbench', actor: '执行人员', keyActions: ['处理核心任务'], states: ['待处理', '处理中'], layout: '' },
  ]
  const isAdminScreen = sc => {
    const k = inferScreenKind(sc)
    return ['knowledge', 'eval', 'ops_admin', 'admin'].includes(k)
  }
  const frontScreens = screens.filter(sc => !isAdminScreen(sc))
  const adminScreens = screens.filter(isAdminScreen)

  // Always ensure Ops Admin Console includes an Ops Dashboard & Strategy screen when metrics/roles/features call for it
  const hasOpsDash = adminScreens.some(sc => inferScreenKind(sc) === 'ops_admin' || /ops|看板|策略|计费|总览|dashboard/i.test(`${sc.route} ${sc.title}`))
  const metrics = spec?.businessContext?.successMetrics ?? []
  const needsOpsConsole = Boolean(adminScreens.length || metrics.length || (spec?.roles ?? []).some(r => /运营|管理|质检|admin/i.test(r.role)))
  if (needsOpsConsole && !hasOpsDash) {
    adminScreens.push({
      title: '运营总览与策略后台',
      route: '/admin/ops',
      actor: '运营管理员',
      keyActions: ['查看 AI 解决率/CSAT/单会话成本看板', '配置高危意图硬门控与置信阈值', '查看自动解决计费埋点与租户配额'],
      states: ['实时指标态', '成本/CSAT 护栏告警态', '规则灰度发布态'],
      layout: '',
      synthesized: true,
    })
  }
  return { frontScreens, adminScreens, all: [...frontScreens, ...adminScreens] }
}

function renderPageFlowSvg(spec) {
  const pal = extractPalette(spec)
  const { frontScreens, adminScreens } = collectPortalScreens(spec)
  const W = 1120
  const padX = 22
  const cardW = 302
  const cardH = 198
  const gapX = 72
  const zoneHeadH = 32
  const zonePad = 14
  const topZoneH = frontScreens.length ? zoneHeadH + cardH + zonePad * 2 : 0
  const midGap = frontScreens.length && adminScreens.length ? 36 : 0
  const botZoneH = adminScreens.length ? zoneHeadH + cardH + zonePad * 2 : 0
  const paletteH = pal.tokens.length ? 46 : 0
  const totalH = 14 + topZoneH + midGap + botZoneH + paletteH + 16

  const parts = []
  parts.push(`<defs>
    <marker id="pf-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="${pal.primary}"/></marker>
    <marker id="pf-arrow-ops" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#475569"/></marker>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${W}" height="${totalH}" rx="10" fill="#f8fafc"/>`)

  let pIdx = 0
  const cardPositions = new Map()
  const drawCard = (sc, x, y, cw, portalRole) => {
    pIdx++
    const kind = inferScreenKind(sc)
    const roleLabel = sc.actor || (portalRole === 'admin' ? '运营 / 管理员' : kind === 'workbench' ? '坐席' : '端用户')
    cardPositions.set(kind + ':' + pIdx, { x, y, cw, ch: cardH, sc, kind, idx: pIdx })

    parts.push(`<g class="mf-node is-clickable" data-open-screen="${pIdx}" role="button" tabindex="0">`)
    // Browser card shell
    parts.push(`<rect x="${x}" y="${y}" width="${cw}" height="${cardH}" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3"/>`)
    parts.push(`<path d="M ${x + 10} ${y} H ${x + cw - 10} Q ${x + cw} ${y} ${x + cw} ${y + 10} V ${y + 24} H ${x} V ${y + 10} Q ${x} ${y} ${x + 10} ${y} Z" fill="#eef2f7"/>`)
    parts.push(`<circle cx="${x + 12}" cy="${y + 12}" r="3" fill="#f87171"/>`)
    parts.push(`<circle cx="${x + 22}" cy="${y + 12}" r="3" fill="#fbbf24"/>`)
    parts.push(`<circle cx="${x + 32}" cy="${y + 12}" r="3" fill="#34d399"/>`)
    parts.push(`<rect x="${x + 44}" y="${y + 5}" width="${cw - 56}" height="14" rx="4" fill="#ffffff" stroke="#dce3ee" stroke-width="0.8"/>`)
    parts.push(`<text x="${x + 51}" y="${y + 15}" font-size="9.5" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="#334155">${e(svgClip(sc.route, 32))}</text>`)
    // Mini Hi-Fi Wireframe Body
    const bodyH = 132
    parts.push(`<rect x="${x + 1}" y="${y + 24}" width="${cw - 2}" height="${bodyH}" fill="#f8fafc"/>`)
    parts.push(renderMiniWireframe(kind, x + 2, y + 24, cw - 4, bodyH, pal))
    // Footer
    const fy = y + 24 + bodyH
    parts.push(`<line x1="${x}" y1="${fy}" x2="${x + cw}" y2="${fy}" stroke="#e2e8f0" stroke-width="1"/>`)
    parts.push(`<rect x="${x + 10}" y="${fy + 10}" width="24" height="20" rx="5" fill="${portalRole === 'admin' ? '#334155' : pal.primary}"/>`)
    parts.push(`<text x="${x + 22}" y="${fy + 23.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">P${pIdx}</text>`)
    parts.push(`<text x="${x + 42}" y="${fy + 24}" font-size="12" font-weight="700" fill="#0f172a">${e(svgClip(sc.title, 22))}</text>`)
    parts.push(`<text x="${x + cw - 10}" y="${fy + 23.5}" text-anchor="end" font-size="9.5" fill="#64748b">${e(svgClip(roleLabel, 14))}</text>`)
    parts.push('</g>')
  }

  let curY = 14
  // Zone 1: Front-end Customer Portal & Agent Workbench
  let frontRects = []
  if (frontScreens.length) {
    parts.push(`<rect x="12" y="${curY}" width="${W - 24}" height="${topZoneH}" rx="10" fill="#f8fbff" stroke="#bfdbfe" stroke-width="1.2"/>`)
    parts.push(`<rect x="12" y="${curY}" width="5" height="${topZoneH}" rx="2.5" fill="${pal.primary}"/>`)
    parts.push(`<text x="28" y="${curY + 21}" font-size="12" font-weight="700" fill="#1e40af">🌐 在线服务前台与坐席工作台（客户触点 · 人工协同承接）</text>`)
    parts.push(`<text x="${W - 24}" y="${curY + 21}" text-anchor="end" font-size="10.5" fill="#475569">点击任意页面原型卡片查看完整交互与状态规格</text>`)
    const count = frontScreens.length
    const cw = count <= 2 ? 360 : Math.floor((W - padX * 2 - (count - 1) * 40) / count)
    const gap = count <= 2 ? 120 : 40
    const rowW = count * cw + (count - 1) * gap
    const startX = Math.floor((W - rowW) / 2)
    const cardY = curY + zoneHeadH + zonePad
    frontScreens.forEach((sc, idx) => {
      const cx = startX + idx * (cw + gap)
      drawCard(sc, cx, cardY, cw, 'front')
      frontRects.push({ x: cx, y: cardY, w: cw, h: cardH, sc })
      if (idx + 1 < count) {
        const ax1 = cx + cw + 4
        const ax2 = cx + cw + gap - 6
        const ay = cardY + cardH / 2
        const lbl = /转人工/.test((sc.keyActions ?? []).join(' ')) ? '一键转人工' : '实时协同'
        parts.push(`<line x1="${ax1}" y1="${ay}" x2="${ax2}" y2="${ay}" stroke="${pal.primary}" stroke-width="2" marker-end="url(#pf-arrow)"/>`)
        const tw = Math.min(gap - 12, Math.max(66, lbl.length * 12 + 16))
        parts.push(`<rect x="${(ax1 + ax2) / 2 - tw / 2}" y="${ay - 19}" width="${tw}" height="17" rx="8.5" fill="#ffffff" stroke="${pal.primary}" stroke-width="0.9"/>`)
        parts.push(`<text x="${(ax1 + ax2) / 2}" y="${ay - 7.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${pal.primary}">${e(lbl)}</text>`)
      }
    })
    curY += topZoneH + midGap
  }

  // Zone 2: Unified Ops & Admin Console (运营管理后台)
  let adminRects = []
  if (adminScreens.length) {
    parts.push(`<rect x="12" y="${curY}" width="${W - 24}" height="${botZoneH}" rx="10" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2"/>`)
    parts.push(`<rect x="12" y="${curY}" width="5" height="${botZoneH}" rx="2.5" fill="#334155"/>`)
    parts.push(`<text x="28" y="${curY + 21}" font-size="12" font-weight="700" fill="#1e293b">🛠️ 运营管理后台（Admin &amp; Ops Console · 知识库 / 评测门禁 / 指标与策略统一导航框架）</text>`)
    parts.push(`<text x="${W - 24}" y="${curY + 21}" text-anchor="end" font-size="10.5" fill="#64748b">租户 RBAC 硬隔离 · 审计全留痕</text>`)
    const count = Math.min(adminScreens.length, 3)
    const showAdmin = adminScreens.slice(0, 3)
    const cw = Math.min(cardW, Math.floor((W - padX * 2 - (count - 1) * gapX) / count))
    const rowW = count * cw + (count - 1) * gapX
    const startX = Math.floor((W - rowW) / 2)
    const cardY = curY + zoneHeadH + zonePad
    const adminEdgeLabels = ['送审门禁', '指标回流']
    showAdmin.forEach((sc, idx) => {
      const cx = startX + idx * (cw + gapX)
      drawCard(sc, cx, cardY, cw, 'admin')
      adminRects.push({ x: cx, y: cardY, w: cw, h: cardH, sc })
      if (idx + 1 < count) {
        const ax1 = cx + cw + 4
        const ax2 = cx + cw + gapX - 6
        const ay = cardY + cardH / 2
        const lbl = adminEdgeLabels[idx] || '后台协同'
        parts.push(`<line x1="${ax1}" y1="${ay}" x2="${ax2}" y2="${ay}" stroke="#475569" stroke-width="1.8" marker-end="url(#pf-arrow-ops)"/>`)
        const tw = Math.min(gapX - 10, Math.max(54, lbl.length * 11 + 12))
        parts.push(`<rect x="${(ax1 + ax2) / 2 - tw / 2}" y="${ay - 19}" width="${tw}" height="17" rx="8.5" fill="#ffffff" stroke="#64748b" stroke-width="0.9"/>`)
        parts.push(`<text x="${(ax1 + ax2) / 2}" y="${ay - 7.5}" text-anchor="middle" font-size="9" font-weight="600" fill="#334155">${e(lbl)}</text>`)
      }
    })
    curY += botZoneH
  }

  // Cross-portal dashed connectors between Online Frontends & Ops Admin Console
  if (frontRects.length && adminRects.length) {
    const f0 = frontRects[0]
    const a0 = adminRects[0]
    const upX = Math.floor(Math.min(f0.x + f0.w / 2, a0.x + a0.w / 2))
    const yTop = f0.y + f0.h + 14
    const yBot = a0.y - 36
    parts.push(`<line x1="${upX}" y1="${yBot}" x2="${upX}" y2="${yTop + 2}" stroke="#475569" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#pf-arrow-ops)"/>`)
    parts.push(`<rect x="${upX - 64}" y="${(yTop + yBot) / 2 - 9}" width="128" height="18" rx="9" fill="#ffffff" stroke="#64748b" stroke-width="0.9"/>`)
    parts.push(`<text x="${upX}" y="${(yTop + yBot) / 2 + 3.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#334155">↑ 知识与门禁发布生效</text>`)

    if (frontRects.length >= 2 && adminRects.length >= 2) {
      const f1 = frontRects[frontRects.length - 1]
      const a1 = adminRects[adminRects.length - 1]
      const dnX = Math.floor((f1.x + f1.w / 2 + a1.x + a1.w / 2) / 2)
      parts.push(`<line x1="${dnX}" y1="${yTop}" x2="${dnX}" y2="${yBot - 2}" stroke="#475569" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#pf-arrow-ops)"/>`)
      parts.push(`<rect x="${dnX - 64}" y="${(yTop + yBot) / 2 - 9}" width="128" height="18" rx="9" fill="#ffffff" stroke="#64748b" stroke-width="0.9"/>`)
      parts.push(`<text x="${dnX}" y="${(yTop + yBot) / 2 + 3.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#334155">↓ 坏例 / 会话指标回流</text>`)
    }
  }

  // Bottom Brand Color Palette Ribbon
  if (pal.tokens.length) {
    const py = curY + 10
    const show = pal.tokens.slice(0, 7)
    parts.push(`<rect x="12" y="${py}" width="${W - 24}" height="34" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    parts.push(`<text x="26" y="${py + 21}" font-size="10.5" font-weight="700" fill="#475569">设计色板 Token</text>`)
    const chipW = Math.floor((W - 140) / Math.max(show.length, 1))
    show.forEach((tok, i) => {
      const cx = 122 + i * chipW
      const cval = hexSafe(tok.value, '#94a3b8')
      parts.push(`<rect x="${cx}" y="${py + 9}" width="15" height="15" rx="4" fill="${cval}" stroke="#cbd5e1" stroke-width="0.8"/>`)
      parts.push(`<text x="${cx + 21}" y="${py + 20.5}" font-size="9.5" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="#334155">${e(svgClip(cval, 10))}</text>`)
    })
  }

  return `<svg class="prd-svg" viewBox="0 0 ${W} ${totalH}" role="img" aria-label="多端页面原型与运营后台架构图">${parts.join('')}</svg>`
}

function renderPageFlowBoardHtml(spec) {
  const { all } = collectPortalScreens(spec)
  const svg = renderPageFlowSvg(spec)
  const accs = all.map((sc, idx) => {
    const acts = (sc.keyActions ?? []).map(a => `<span class="sf-cta">${e(a)}</span>`).join('')
    const sts = (sc.states ?? []).map(s => `<span class="sf-state">${e(s)}</span>`).join('')
    const isAdmin = ['knowledge', 'eval', 'ops_admin', 'admin'].includes(inferScreenKind(sc))
    return `<details class="flow-acc" data-screen-acc="${idx + 1}">
      <summary><strong>P${idx + 1} · ${e(sc.title)} <code class="sf-route">${e(sc.route)}</code></strong><span class="flow-acc-meta">${isAdmin ? '🛠️ 运营后台 · ' : ''}${e(sc.actor || '用户')} · ${(sc.keyActions ?? []).length} 项主操作 · ${(sc.states ?? []).length} 种页面态</span></summary>
      <div class="flow-acc-body">
        ${acts ? `<div class="sf-row"><small>核心操作与主 CTA：</small><div class="sf-chips">${acts}</div></div>` : ''}
        ${sts ? `<div class="sf-row"><small>页面状态覆盖：</small><div class="sf-chips">${sts}</div></div>` : ''}
      </div>
    </details>`
  }).join('')
  return `<div class="all-flows-board">${svg}<div class="flow-acc-list">${accs}</div></div>`
}

function renderBusinessFlowSvg(spec) {
  const pal = extractPalette(spec)
  const journeys = Array.isArray(spec?.journeys) ? spec.journeys : []
  const core = journeys.find(j => /购票|下单|支付|交易|核心|预约|审批|出库/.test(String(j.name ?? '')))
    || journeys.slice().sort((a, b) => (b.steps?.length ?? 0) - (a.steps?.length ?? 0))[0]
    || { name: '核心业务主链路', actor: '用户', steps: ['访问入口并筛选目标', '发起核心写操作与锁校验', '确认提交与外部适配调用', '生成结果凭证与终态落库'] }
  const steps = (core.steps ?? []).slice(0, 5)
  const edges = Array.isArray(spec?.edgeCases) ? spec.edgeCases.slice(0, 3) : []
  const sms = Array.isArray(spec?.stateMachines) ? spec.stateMachines.slice(0, 3) : []

  // Build flow nodes: Start -> step 0..1 -> Decision 1 (with Edge 0) -> step 2..3 -> Decision 2 (with Edge 1) -> step 4 -> End
  const nodes = [{ kind: 'start', label: `开始 · ${core.actor || '业务触发'}` }]
  const mid1 = Math.max(1, Math.min(2, steps.length - 1))
  const mid2 = Math.max(mid1 + 1, Math.min(4, steps.length))
  steps.forEach((st, idx) => {
    nodes.push({ kind: 'step', label: `S${idx + 1}. ${st}` })
    if (idx + 1 === mid1 && edges[0]) {
      nodes.push({ kind: 'decision', label: '校验/并发锁是否通过?', failTitle: edges[0].scenario, failDetail: edges[0].handling })
    } else if (idx + 1 === mid2 && edges[1]) {
      nodes.push({ kind: 'decision', label: '提交/支付幂等是否成功?', failTitle: edges[1].scenario, failDetail: edges[1].handling })
    }
  })
  if (!nodes.some(n => n.kind === 'decision') && edges[0]) {
    nodes.push({ kind: 'decision', label: '前置与边界校验?', failTitle: edges[0].scenario, failDetail: edges[0].handling })
  }
  nodes.push({ kind: 'end', label: `完成 · ${core.name || '闭环落库'}` })

  const totalW = 860
  const spineX = 250
  const boxW = 340
  const failX = 530
  const failW = 304
  let curY = 22
  const positions = []

  nodes.forEach(n => {
    const h = n.kind === 'decision' ? 54 : (n.kind === 'start' || n.kind === 'end') ? 34 : 40
    positions.push({ ...n, y: curY, h })
    curY += h + 24
  })

  const smTop = curY + 6
  const smH = sms.length ? (28 + sms.length * 32 + 12) : 0
  const totalH = smTop + smH + 14

  const parts = []
  parts.push(`<defs>
    <marker id="bf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/></marker>
    <marker id="bf-err" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${pal.danger}"/></marker>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${totalW}" height="${totalH}" rx="10" fill="#f8fafc"/>`)

  // Legend top right
  parts.push(`<rect x="530" y="18" width="304" height="28" rx="6" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
  parts.push(`<rect x="542" y="27" width="10" height="10" rx="5" fill="${pal.success}"/><text x="556" y="36" font-size="9.5" fill="#334155">起止</text>`)
  parts.push(`<rect x="590" y="27" width="12" height="10" rx="2" fill="#dbeafe" stroke="#3b82f6" stroke-width="1"/><text x="606" y="36" font-size="9.5" fill="#334155">主流程</text>`)
  parts.push(`<polygon points="656,26 664,32 656,38 648,32" fill="#fef3c7" stroke="${pal.warn}" stroke-width="1"/><text x="669" y="36" font-size="9.5" fill="#334155">判断分叉</text>`)
  parts.push(`<rect x="722" y="27" width="12" height="10" rx="2" fill="#fee2e2" stroke="${pal.danger}" stroke-dasharray="2 1.5" stroke-width="1"/><text x="738" y="36" font-size="9.5" fill="#334155">异常/回滚</text>`)

  positions.forEach((node, idx) => {
    const cy = node.y + node.h / 2
    if (node.kind === 'start') {
      parts.push(`<rect x="${spineX - 115}" y="${node.y}" width="230" height="${node.h}" rx="17" fill="${pal.success}"/>`)
      parts.push(`<text x="${spineX}" y="${cy + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#ffffff">${e(svgClip(node.label, 24))}</text>`)
    } else if (node.kind === 'end') {
      parts.push(`<rect x="${spineX - 130}" y="${node.y}" width="260" height="${node.h}" rx="17" fill="${pal.dark}"/>`)
      parts.push(`<text x="${spineX}" y="${cy + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#ffffff">${e(svgClip(node.label, 26))}</text>`)
    } else if (node.kind === 'step') {
      parts.push(`<rect x="${spineX - boxW / 2}" y="${node.y}" width="${boxW}" height="${node.h}" rx="8" fill="#ffffff" stroke="#3b82f6" stroke-width="1.3"/>`)
      parts.push(`<rect x="${spineX - boxW / 2}" y="${node.y}" width="5" height="${node.h}" rx="2" fill="#3b82f6"/>`)
      parts.push(`<text x="${spineX + 2}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="500" fill="#1e293b">${e(svgClip(node.label, 38))}</text>`)
    } else if (node.kind === 'decision') {
      const dw = 128
      const dh = node.h / 2
      parts.push(`<polygon points="${spineX},${node.y} ${spineX + dw},${cy} ${spineX},${node.y + node.h} ${spineX - dw},${cy}" fill="#fffbeb" stroke="${pal.warn}" stroke-width="1.5"/>`)
      parts.push(`<text x="${spineX}" y="${cy + 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#92400e">${e(svgClip(node.label, 22))}</text>`)
      // Right exception branch
      parts.push(`<line x1="${spineX + dw}" y1="${cy}" x2="${failX - 6}" y2="${cy}" stroke="${pal.danger}" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#bf-err)"/>`)
      parts.push(`<rect x="${spineX + dw + 34}" y="${cy - 15}" width="64" height="14" rx="4" fill="#fee2e2"/>`)
      parts.push(`<text x="${spineX + dw + 66}" y="${cy - 5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#b91c1c">否 / 异常</text>`)
      parts.push(`<rect x="${failX}" y="${node.y + 1}" width="${failW}" height="${node.h - 2}" rx="8" fill="#fef2f2" stroke="${pal.danger}" stroke-width="1.2" stroke-dasharray="5 3"/>`)
      parts.push(`<text x="${failX + 12}" y="${node.y + 20}" font-size="10.5" font-weight="700" fill="#991b1b">⚠ ${e(svgClip(node.failTitle || '异常拦截', 28))}</text>`)
      parts.push(`<text x="${failX + 12}" y="${node.y + 38}" font-size="9.5" fill="#7f1d1d">${e(svgClip(node.failDetail || '保持幂等并安全回滚', 36))}</text>`)
    }
    // Down arrow to next spine node
    if (idx + 1 < positions.length) {
      const next = positions[idx + 1]
      parts.push(`<line x1="${spineX}" y1="${node.y + node.h}" x2="${spineX}" y2="${next.y - 4}" stroke="#475569" stroke-width="1.6" marker-end="url(#bf-arrow)"/>`)
      if (node.kind === 'decision') {
        parts.push(`<rect x="${spineX + 8}" y="${node.y + node.h + 4}" width="38" height="14" rx="4" fill="#dcfce7"/>`)
        parts.push(`<text x="${spineX + 27}" y="${node.y + node.h + 14}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#166534">是 ✓</text>`)
      }
    }
  })

  // Bottom State Machine Ribbon
  if (sms.length) {
    parts.push(`<rect x="20" y="${smTop}" width="${totalW - 40}" height="${smH}" rx="8" fill="#ffffff" stroke="#dce3ee" stroke-width="1"/>`)
    parts.push(`<text x="34" y="${smTop + 20}" font-size="11" font-weight="700" fill="#182230">核心实体状态机流转（合法迁移 &amp; 非法拦截）</text>`)
    sms.forEach((sm, i) => {
      const ry = smTop + 32 + i * 32
      parts.push(`<text x="34" y="${ry + 14}" font-size="10" font-weight="600" fill="#334155">${e(svgClip(sm.entity, 14))}</text>`)
      let sx = 165
      const stList = (sm.states ?? []).slice(0, 5)
      stList.forEach((st, j) => {
        const sw = Math.max(66, Math.min(118, String(st).length * 7.2 + 16))
        const fill = /PAID|SOLD|ON_SALE|DONE|PASS/i.test(st) ? '#dcfce7' : /LOCK|PEND/i.test(st) ? '#fef3c7' : /CANCEL|REFUND|FAIL|OFF/i.test(st) ? '#fee2e2' : '#eff6ff'
        const stroke = /PAID|SOLD|ON_SALE|DONE|PASS/i.test(st) ? '#16a34a' : /LOCK|PEND/i.test(st) ? '#d97706' : /CANCEL|REFUND|FAIL|OFF/i.test(st) ? '#dc2626' : '#3b82f6'
        parts.push(`<rect x="${sx}" y="${ry}" width="${sw}" height="20" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`)
        parts.push(`<text x="${sx + sw / 2}" y="${ry + 13.5}" text-anchor="middle" font-size="9" font-weight="600" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="#1e293b">${e(svgClip(st, 15))}</text>`)
        sx += sw
        if (j + 1 < stList.length) {
          parts.push(`<text x="${sx + 8}" y="${ry + 14}" text-anchor="middle" font-size="10" fill="#64748b">→</text>`)
          sx += 16
        }
      })
      if (sm.illegalRules?.length) {
        parts.push(`<text x="${totalW - 34}" y="${ry + 14}" text-anchor="end" font-size="9" fill="#b91c1c">⛔ 拦截 ${sm.illegalRules.length} 项非法迁移</text>`)
      }
    })
  }

  return `<svg class="prd-svg" viewBox="0 0 ${totalW} ${totalH}" role="img" aria-label="业务与异常流程图">${parts.join('')}</svg>`
}

function renderDddContextMapHtml(dm) {
  if (!dm || typeof dm !== 'object') return ''
  const bcs = Array.isArray(dm.boundedContexts) ? dm.boundedContexts : []
  const flows = Array.isArray(dm.eventFlows) ? dm.eventFlows : []
  const rels = Array.isArray(dm.contextMap) ? dm.contextMap : []
  const subLabel = s => s === 'core' ? '🔥 核心域 Core' : s === 'supporting' ? '🧩 支撑域 Supporting' : '⚙️ 通用域 Generic'
  const bcCards = bcs.map(bc => {
    const subCls = bc.subdomain === 'core' ? 'is-core' : bc.subdomain === 'supporting' ? 'is-supporting' : 'is-generic'
    const aggs = (bc.aggregates ?? []).map(a => `<span class="ddd-chip">${e(a)}</span>`).join('')
    const invs = (bc.invariants ?? []).slice(0, 3).map(inv => `<li>${e(inv)}</li>`).join('')
    const pubs = (bc.publishes ?? []).length ? `<div class="ddd-events">发布事件：${bc.publishes.map(ev => `<code>${e(ev)}</code>`).join(' ')}</div>` : ''
    return `<article class="ddd-bc ${subCls}">
      <div class="ddd-bc-head"><strong>${e(bc.id || '')} ${e(bc.name)}</strong><span class="ddd-sub">${subLabel(bc.subdomain)}</span></div>
      <p class="ddd-bc-resp">${e(bc.responsibility || '')}</p>
      ${aggs ? `<div class="ddd-chips"><span class="ddd-label">聚合根</span>${aggs}</div>` : ''}
      ${invs ? `<ul class="ddd-invs">${invs}</ul>` : ''}
      ${pubs}
    </article>`
  }).join('')
  const relList = rels.length
    ? `<div class="ddd-subhead">上下文集成边界（严禁跨上下文直查底表）</div><div class="ddd-rels">${rels.map(r => `<div class="ddd-rel"><b>${e(r.upstream)}</b> <span class="ddd-arrow">→ ${e(r.pattern || '领域事件')} →</span> <b>${e(r.downstream)}</b><small>${e(r.contract || '')}</small></div>`).join('')}</div>`
    : ''
  const flowList = flows.length
    ? `<div class="ddd-subhead">轻量事件风暴主链（Command → Aggregate → Event → Policy）</div><div class="ddd-flows">${flows.map(f => `<div class="ddd-flow">
        <div class="ddd-flow-title">${e(f.name)}</div>
        <div class="ddd-flow-chain">
          <span class="ddd-node is-actor">${e(f.actor)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-cmd">${e(f.command)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-agg">${e(f.aggregate)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-evt">${e(f.event)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-pol">${e(f.policy)}</span>
        </div>
      </div>`).join('')}</div>`
    : ''
  return `<div class="ddd-board"><div class="ddd-grid">${bcCards}</div>${relList}${flowList}</div>`
}

function renderPrdQualityBanner(quality) {
  if (!quality) return ''
  const gradeCls = quality.grade === 'A' ? 'is-a' : quality.grade === 'B' ? 'is-b' : 'is-c'
  const dimsHtml = (quality.dimensions ?? []).map(d =>
    `<span class="prd-qdim is-${e(d.status)}" title="${e((d.gaps ?? []).join('；') || '已达标')}">${e(d.label)} <b>${d.score}/${d.max}</b></span>`
  ).join('')
  const gapsHtml = (quality.topGaps ?? []).length
    ? `<div class="prd-q-gaps">${quality.topGaps.map(g => `<span>⚠️ ${e(g)}</span>`).join('')}</div>`
    : '<div class="prd-q-gaps is-clean"><span>✅ 6 维确定性 PRD 体检全达标，可直接进入 Gate 1 拍板与研发契约锁定</span></div>'
  return `<section class="prd-quality-bar">
    <div class="prd-quality-top">
      <div class="prd-score-pill ${gradeCls}"><strong>${quality.totalScore}</strong><small>/100 · Grade ${e(quality.grade)}</small></div>
      <div class="prd-qdim-list">${dimsHtml}</div>
    </div>
    ${gapsHtml}
  </section>`
}

function renderPrdTraceabilityHtml(trace) {
  if (!trace || !Array.isArray(trace.rows)) return empty('当前 PRD 尚未建立战略 DDD 限界上下文，暂无法生成端到端可追溯矩阵。')
  const rowsHtml = trace.rows.map(r => {
    const subTag = r.subdomain === 'core' ? '<span class="ddd-sub is-core-sub">🔥 核心域</span>' : r.subdomain === 'supporting' ? '<span class="ddd-sub">🧩 支撑域</span>' : '<span class="ddd-sub">⚙️ 通用域</span>'
    return `<tr>
      <td><b>${e(r.contextId)} ${e(r.contextName)}</b><div>${subTag}</div></td>
      <td>${(r.aggregates ?? []).map(a => `<span class="ddd-chip">${e(a)}</span>`).join(' ') || '-'}</td>
      <td>${(r.eventFlows ?? []).map(fl => `<div>${e(fl)}</div>`).join('') || '<span class="trace-mut">-</span>'}</td>
      <td>${(r.featureIds ?? []).map(fid => `<code>${e(fid)}</code>`).join(' ') || '<span class="trace-warn">无条款</span>'}</td>
      <td>${(r.milestones ?? []).map(m => `<div>${e(m)}</div>`).join('') || '<span class="trace-mut">-</span>'}</td>
      <td>${(r.triggers ?? []).map(t => `<div>${e(t)}</div>`).join('') || '<span class="trace-mut">-</span>'}</td>
    </tr>`
  }).join('')
  const orphanHtml = (trace.orphanFeatures ?? []).length
    ? `<div class="trace-orphans"><b>⚠️ 发现 ${trace.orphanFeatures.length} 条孤岛需求未闭环：</b>${trace.orphanFeatures.map(o => `<span><code>${e(o.id)}</code> ${e(o.title)}（${e(o.reason)}）</span>`).join(' ')}</div>`
    : `<div class="trace-ok">✅ 端到端需求可追溯覆盖率 <b>${trace.coveragePercent}%</b>（0 条孤岛条款，可直接用于研发拆分与未来 AGI 最小爆炸半径自动演化）</div>`
  return `<div class="trace-wrap">${orphanHtml}<table class="trace-table"><thead><tr><th>限界上下文</th><th>聚合根</th><th>事件风暴主链</th><th>EARS 条款</th><th>映射里程碑</th><th>AGI 演化触发器</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
}

function renderPrdInteractiveChoices(prop, spec) {
  if (!prop || !spec || typeof spec !== 'object') return ''
  const qs = Array.isArray(spec.clarifications) ? spec.clarifications.filter(q => q && Array.isArray(q.options) && q.options.length) : []
  const steps = Array.isArray(spec.analysisProcess) ? spec.analysisProcess : []
  const assumptions = Array.isArray(spec.businessContext?.assumptions) ? spec.businessContext.assumptions : []
  if (!qs.length && !steps.length && !assumptions.length) return ''
  const stepsHtml = steps.length
    ? `<div class="prd-steps-strip">${steps.map(st => `<div class="prd-step-card"><strong>${e(st.step)}</strong><small><b>依据：</b>${e(st.inputFacts)}</small><small><b>推演：</b>${e(st.reasoning)}</small><div class="prd-step-concl">→ ${e(st.conclusion)}${st.decisionRef ? ` <code>${e(st.decisionRef)}</code>` : ''}</div></div>`).join('')}</div>`
    : ''
  const assumpHtml = assumptions.length
    ? `<div class="prd-assump-box">
        <div class="prd-assump-head"><strong>🔍 待核实业务假设逐条澄清与修正（勾选确认或直接改写口径）</strong></div>
        <div class="prd-assump-list">
          ${assumptions.map((raw, idx) => {
            const isVerified = /^\[已确认\]|^\[已修正\]/.test(String(raw).trim())
            const cleanText = String(raw).replace(/^\[(待核实|已确认|已修正)\]\s*/, '').trim()
            return `<div class="prd-assump-row">
              <label class="prd-assump-check"><input type="checkbox" name="assumpOk:${idx}"${isVerified ? ' checked' : ''}><span>属实</span></label>
              <input type="text" class="prd-assump-input" name="assumpText:${idx}" value="${e(cleanText)}">
            </div>`
          }).join('')}
        </div>
      </div>`
    : ''
  const qsHtml = (qs.length || assumptions.length)
    ? `<form class="prd-choices-form" data-submit="savePrdChoices" data-proposal-id="${e(prop.id)}">
        <div class="prd-choices-head">
          <div><strong>⚡ 关键推演拍板（可直接选择，保存后自动同步 PRD 与 Gate 2 规模定标）</strong></div>
          <div class="row">
            <button type="submit" class="secondary" data-revise-mode="save">💾 保存选择与假设</button>
            <button type="submit" class="sm-primary" data-revise-mode="revise">↻ 按最新澄清定向更新 PRD</button>
          </div>
        </div>
        ${qs.length ? `<div class="prd-choices-grid">
          ${qs.map(q => {
            const picked = q.answer || q.recommended || q.options[0]?.value || ''
            const kindBadge = q.kind === 'scale' || /scale|使用量|规模|qps/i.test(`${q.id} ${q.question}`) ? '<span class="prd-q-badge is-scale">联动架构规模</span>'
              : q.kind === 'deploy' || /部署|私有化/i.test(q.question) ? '<span class="prd-q-badge is-scale">联动部署形态</span>'
                : q.answer ? '<span class="prd-q-badge is-picked">已拍板</span>' : '<span class="prd-q-badge">待选择</span>'
            return `<fieldset class="prd-q-box">
              <legend>${e(q.id)} · ${e(q.question)} ${kindBadge}</legend>
              <div class="prd-opt-list">
                ${q.options.map(opt => {
                  const isChecked = opt.value === picked
                  const isRec = opt.value === q.recommended
                  return `<label class="prd-opt${isChecked ? ' is-selected' : ''}">
                    <input type="radio" name="ans:${e(q.id)}" value="${e(opt.value)}"${isChecked ? ' checked' : ''}>
                    <span><b>${e(opt.label)}${isRec ? ' <em class="prd-rec">推荐</em>' : ''}</b>${opt.impact ? `<small>${e(opt.impact)}</small>` : ''}</span>
                  </label>`
                }).join('')}
              </div>
            </fieldset>`
          }).join('')}
        </div>` : ''}
        ${assumpHtml}
        <p class="form-error" aria-live="polite"></p>
      </form>`
    : ''
  return `<section class="prd-analysis-panel">
    <div class="prd-analysis-title"><strong>🧭 分析推演过程与可交互澄清拍板</strong><small>透明呈现推导逻辑；点选预计使用量/部署形态或修正业务假设后可即时同步或定向更新 PRD</small></div>
    ${stepsHtml}
    ${qsHtml}
  </section>`
}

function classifyFlowLane(stepText, defaultActor) {
  const s = String(stepText || '')
  if (/系统|混合检索|索引|埋点|门禁|生成|识别|触发|校验|切分|队列|降级/.test(s)) return { cls: 'is-sys', label: '🤖 系统/AI' }
  if (/坐席|客服|Copilot|领取|接管|工单/.test(s)) return { cls: 'is-agent', label: '🎧 坐席' }
  if (/运营|质检|管理员|上传|发布|标注|过期/.test(s)) return { cls: 'is-ops', label: '🛠️ 运营/质检' }
  if (/客户|用户|输入|点击|查看|提问|评价|离开/.test(s)) return { cls: 'is-user', label: '👤 客户' }
  const a = String(defaultActor || '')
  if (/坐席/.test(a)) return { cls: 'is-agent', label: `🎧 ${a}` }
  if (/运营|质检|管理/.test(a)) return { cls: 'is-ops', label: `🛠️ ${a}` }
  return { cls: 'is-user', label: `👤 ${a || '用户'}` }
}

function renderInlineJourneyFlowHtml(data, opts = {}) {
  if (!data || !Array.isArray(data.steps) || !data.steps.length) return ''
  const stepsHtml = data.steps.map((st, idx) => {
    const lane = classifyFlowLane(st, data.actor)
    const isDecision = /低置信|高危|拒答|转人工|门禁|失败|超时|三键|是否/.test(String(st))
    return `<div class="flow-node ${lane.cls}${isDecision ? ' is-branch' : ''}">
      <div class="flow-node-top"><span class="flow-idx">${idx + 1}</span><span class="flow-lane">${e(lane.label)}</span>${isDecision ? '<span class="flow-dec-tag">判定/分叉</span>' : ''}</div>
      <div class="flow-node-body">${e(st)}</div>
    </div>${idx + 1 < data.steps.length ? '<div class="flow-arrow" aria-hidden="true">→</div>' : ''}`
  }).join('')
  const branches = Array.isArray(data.branches) ? data.branches : []
  const branchHtml = branches.length
    ? `<div class="flow-branches">${branches.map(b => `<div class="flow-branch-pill"><b>⚡ 异常/分叉：${e(b.when)}</b><span>↳ ${e(b.then)}</span></div>`).join('')}</div>`
    : ''
  if (opts.collapsible) {
    const openAttr = opts.open ? ' open' : ''
    const accAttr = opts.journeyAccId ? ` data-journey-acc="${opts.journeyAccId}"` : ''
    return `<details class="flow-acc"${accAttr}${openAttr}>
      <summary><strong>🔀 ${e(data.name || '核心业务流程')}</strong><span class="flow-acc-meta">主角色：${e(data.actor || '用户')} · ${data.steps.length} 步${branches.length ? ` · ${branches.length} 项异常分叉` : ''}</span></summary>
      <div class="flow-acc-body"><div class="flow-track">${stepsHtml}</div>${branchHtml}</div>
    </details>`
  }
  return `<div class="prd-inline-flow">
    <div class="prd-inline-flow-head"><strong>🔀 ${e(data.name || '核心业务流程')}</strong><span>主角色：${e(data.actor || '用户')} · ${data.steps.length} 步</span></div>
    <div class="flow-track">${stepsHtml}</div>
    ${branchHtml}
  </div>`
}

function renderInlineScreenFlowHtml(data) {
  const screens = Array.isArray(data?.screens) ? data.screens : []
  if (!screens.length) return ''
  const cards = screens.map((sc, idx) => {
    const acts = (sc.keyActions ?? []).slice(0, 4).map(a => `<span class="sf-cta">${e(a)}</span>`).join('')
    const sts = (sc.states ?? []).slice(0, 4).map(s => `<span class="sf-state">${e(s)}</span>`).join('')
    let jumpLabel = '流转协同'
    if (idx === 0 && screens.length > 1) jumpLabel = (sc.keyActions ?? []).find(a => /转人工|提交|进入/.test(a)) || '事件驱动跳转'
    else if (/知识|knowledge/i.test(sc.route + sc.title)) jumpLabel = '发布送审 / 生效'
    else if (/评测|eval/i.test(sc.route + sc.title)) jumpLabel = '放行生效'
    return `<div class="sf-card">
      <div class="sf-head"><span class="sf-route">${e(sc.route)}</span><span class="sf-actor">${e(sc.actor)}</span></div>
      <strong class="sf-title">${e(sc.title)}</strong>
      ${acts ? `<div class="sf-row"><small>主操作：</small><div class="sf-chips">${acts}</div></div>` : ''}
      ${sts ? `<div class="sf-row"><small>页面态：</small><div class="sf-chips">${sts}</div></div>` : ''}
    </div>${idx + 1 < screens.length ? `<div class="sf-link"><span>${e(jumpLabel)}</span><b>→</b></div>` : ''}`
  }).join('')
  return `<div class="prd-inline-flow">
    <div class="prd-inline-flow-head"><strong>🖼 页面跳转与交互流转全景（Screen Flow）</strong><span>${screens.length} 个核心页面 · 覆盖入口、主 CTA 与多态切换</span></div>
    <div class="sf-track">${cards}</div>
  </div>`
}

function renderInlineStateMachineHtml(sm) {
  if (!sm || !Array.isArray(sm.states) || !sm.states.length) return ''
  const stateCls = st => /resolved|closed|active|done|pass|published/i.test(st) ? 'is-ok' : /queue|index|upload|pending|claim|progress|assign/i.test(st) ? 'is-mid' : /fail|abort|expire|reject|cancel|error|reopen/i.test(st) ? 'is-bad' : 'is-start'
  const chain = sm.states.map((st, idx) => `<span class="sm-pill ${stateCls(st)}">${e(st)}</span>${idx + 1 < sm.states.length ? '<span class="sm-arr">→</span>' : ''}`).join('')
  const guards = (sm.illegalRules ?? []).length
    ? `<div class="sm-guards">${sm.illegalRules.map(r => `<span class="sm-guard">⛔ ${e(r)}</span>`).join('')}</div>`
    : ''
  return `<div class="prd-inline-flow is-state">
    <div class="prd-inline-flow-head"><strong>🔄 状态机：${e(sm.entity || 'Entity')}</strong><span>${sm.states.length} 个状态 · ${(sm.transitions ?? []).length} 条合法迁移</span></div>
    <div class="sm-chain">${chain}</div>
    ${guards}
  </div>`
}

function synthesizeMasterFlow(spec) {
  if (spec?.masterFlow?.lanes?.length >= 2 && spec?.masterFlow?.nodes?.length >= 3 && spec?.masterFlow?.edges?.length >= 2) {
    return spec.masterFlow
  }
  const journeys = Array.isArray(spec?.journeys) ? spec.journeys : []
  const edges = Array.isArray(spec?.edgeCases) ? spec.edgeCases : []
  const findJIdx = (rx, exclude = []) => {
    const i = journeys.findIndex((j, idx) => !exclude.includes(idx + 1) && rx.test(`${j.name || ''} ${j.actor || ''}`))
    if (i >= 0) return i + 1
    const i2 = journeys.findIndex((j, idx) => !exclude.includes(idx + 1) && rx.test(`${j.name || ''} ${j.actor || ''} ${(j.steps ?? []).join(' ')}`))
    return i2 >= 0 ? i2 + 1 : 0
  }
  const jMain = findJIdx(/问答|主链|闭环|下单|购票|咨询/) || (journeys.length ? 1 : 0)
  const jEsc = findJIdx(/转人工|拒答|高危|兜底|异常|升级/, [jMain]) || (journeys.length >= 2 ? 2 : jMain)
  const jOps = findJIdx(/运营|知识|冷启动|导入|发布|后台|配置|评测/, [jMain, jEsc]) || (journeys.length >= 3 ? 3 : 0)
  const jAgent = findJIdx(/坐席|接管|Copilot|人工处理|客服处理|审批|审核/, [jMain, jEsc, jOps]) || (journeys.length >= 4 ? 4 : 0)

  const hasSupportPattern = Boolean(
    journeys.some(j => /客服|问答|转人工|坐席|RAG|知识库|Copilot/i.test(`${j.name} ${(j.steps ?? []).join(' ')}`))
    || /客服|RAG|转人工/i.test(String(spec?.description ?? '')),
  )

  if (hasSupportPattern) {
    const hasMeter = /计费|埋点|自动解决/i.test(JSON.stringify(spec?.features ?? '') + JSON.stringify(journeys))
    const lowConfEdge = edges.find(ec => /低置信|高危|拒答|空态/.test(ec.scenario))
    return {
      title: '产品端到端泳道总流程（在线问答主链 · 异常转人工分支 · 知识供给与评测回流）',
      lanes: [
        { id: 'user', name: '客户触点', role: 'user' },
        { id: 'ai', name: 'AI 路由引擎', role: 'ai' },
        { id: 'agent', name: '坐席协同', role: 'agent' },
        { id: 'ops', name: '运营治理', role: 'ops' },
      ],
      nodes: [
        { id: 'u1', lane: 'user', col: 0, kind: 'start', label: '客户发起咨询', sub: 'Web / 企微入口', journeyIndex: jMain || 1 },
        { id: 'a1', lane: 'ai', col: 1, kind: 'action', label: '租户隔离混合检索', sub: '向量 + BM25 + 缓存', journeyIndex: jMain || 1 },
        { id: 'a2', lane: 'ai', col: 2, kind: 'decision', label: '高置信且非高危?', sub: lowConfEdge ? '置信 ≥ 0.60' : '硬门控判定', journeyIndex: jEsc || 2 },
        { id: 'u2', lane: 'user', col: 3, kind: 'action', label: '带引用 AI 直答', sub: '显式标识 + 原文出处', journeyIndex: jMain || 1 },
        { id: 'a3', lane: 'ai', col: 4, kind: 'end', label: hasMeter ? '闭环与解决埋点' : '自动解决闭环', sub: '无人工干预幂等记录', journeyIndex: jMain || 1 },
        { id: 'g1', lane: 'agent', col: 2, kind: 'handoff', label: '生成交接包入队', sub: '5 级不可拦截 + SLA', journeyIndex: jEsc || 2 },
        { id: 'g2', lane: 'agent', col: 3, kind: 'action', label: '坐席接管 Copilot', sub: '采纳 / 改写 / 弃用草稿', journeyIndex: jAgent || jEsc || 2 },
        { id: 'g3', lane: 'agent', col: 4, kind: 'end', label: '人工解决 / 升工单', sub: '工单留痕与 SLA 闭环', journeyIndex: jAgent || jEsc || 2 },
        { id: 'o1', lane: 'ops', col: 1, kind: 'action', label: '知识冷启动发布', sub: '文档/URL 导入 + 索引', journeyIndex: jOps || 3 },
        { id: 'o2', lane: 'ops', col: 4, kind: 'action', label: '评测门禁与回流', sub: '红线拦截 + 金标集迭代', journeyIndex: jOps || 3 },
      ],
      edges: [
        { from: 'u1', to: 'a1', label: '提问', kind: 'main' },
        { from: 'a1', to: 'a2', kind: 'main' },
        { from: 'a2', to: 'u2', label: '高置信 ≥0.60', kind: 'main' },
        { from: 'u2', to: 'a3', label: '确认解决', kind: 'main' },
        { from: 'a2', to: 'g1', label: '低置信 / 高危', kind: 'fallback' },
        { from: 'g1', to: 'g2', label: '领取', kind: 'branch' },
        { from: 'g2', to: 'g3', kind: 'branch' },
        { from: 'o1', to: 'a1', label: '知识供给', kind: 'feedback' },
        { from: 'g3', to: 'o2', label: '坏例回流', kind: 'feedback' },
        { from: 'o2', to: 'o1', label: '评测放行更新', kind: 'feedback' },
      ],
    }
  }

  // Generic multi-lane synthesizer for any other product domain
  const mainJ = journeys[0] ?? { name: '核心业务主链路', actor: '用户', steps: ['发起请求', '核心处理', '完成闭环'] }
  const secJ = journeys[1]
  const opsJ = journeys.find((j, idx) => idx > 0 && /运营|管理|后台|审核|配置/.test(`${j.name} ${j.actor}`))
  const lanes = [
    { id: 'user', name: mainJ.actor || '用户触点', role: 'user' },
    { id: 'sys', name: '核心系统引擎', role: 'ai' },
    ...(opsJ ? [{ id: 'ops', name: opsJ.actor || '运营管理', role: 'ops' }] : []),
  ]
  const s0 = String(mainJ.steps[0] ?? '发起核心操作').slice(0, 14)
  const sMid = String(mainJ.steps[Math.floor(mainJ.steps.length / 2)] ?? '业务规则校验').slice(0, 14)
  const sEnd = String(mainJ.steps[mainJ.steps.length - 1] ?? '完成交付闭环').slice(0, 14)
  const nodes = [
    { id: 'n1', lane: 'user', col: 0, kind: 'start', label: s0, sub: mainJ.name.slice(0, 18), journeyIndex: 1 },
    { id: 'n2', lane: 'sys', col: 1, kind: 'action', label: sMid, sub: '核心聚合校验', journeyIndex: 1 },
    { id: 'n3', lane: 'sys', col: 2, kind: 'decision', label: '校验与门控通过?', sub: edges[0]?.scenario?.slice(0, 14) || '异常边界判定', journeyIndex: secJ ? 2 : 1 },
    { id: 'n4', lane: 'user', col: 3, kind: 'end', label: sEnd, sub: '主路径闭环', journeyIndex: 1 },
  ]
  const outEdges = [
    { from: 'n1', to: 'n2', kind: 'main' },
    { from: 'n2', to: 'n3', kind: 'main' },
    { from: 'n3', to: 'n4', label: '通过', kind: 'main' },
  ]
  if (opsJ) {
    const opsIdx = journeys.indexOf(opsJ) + 1
    nodes.push({ id: 'o1', lane: 'ops', col: 1, kind: 'action', label: opsJ.name.slice(0, 14), sub: String(opsJ.steps[0] ?? '').slice(0, 16), journeyIndex: opsIdx })
    nodes.push({ id: 'o2', lane: 'ops', col: 2, kind: 'handoff', label: edges[0]?.scenario?.slice(0, 14) || '异常人工兜底', sub: edges[0]?.handling?.slice(0, 18) || '降级与审计留痕', journeyIndex: secJ ? 2 : opsIdx })
    outEdges.push({ from: 'o1', to: 'n2', label: '数据/规则供给', kind: 'feedback' })
    outEdges.push({ from: 'n3', to: 'o2', label: '异常分支', kind: 'fallback' })
  }
  return { title: '产品端到端泳道总流程', lanes, nodes, edges: outEdges }
}

function renderMasterFlowSvg(spec) {
  const mf = synthesizeMasterFlow(spec)
  const lanes = mf.lanes ?? []
  const nodes = mf.nodes ?? []
  const edges = mf.edges ?? []
  if (!lanes.length || !nodes.length) return ''

  const W = 1120
  const leftW = 114
  const padTop = 14
  const padRight = 18
  const laneH = 92
  const laneGap = 8
  const legendH = 34
  const totalH = padTop + lanes.length * laneH + (lanes.length - 1) * laneGap + legendH + 10
  const maxCol = Math.max(4, ...nodes.map(n => Number(n.col ?? 0)))
  const numCols = maxCol + 1
  const usableW = W - leftW - padRight - 16
  const colStep = usableW / numCols

  const laneStyle = role => {
    if (role === 'user') return { bg: '#f8fbff', bar: '#2563eb', text: '#1d4ed8', badge: '#dbeafe' }
    if (role === 'ai' || role === 'system') return { bg: '#f3fbf9', bar: '#0d9488', text: '#0f766e', badge: '#ccfbf1' }
    if (role === 'agent') return { bg: '#fffdf5', bar: '#d97706', text: '#b45309', badge: '#fef3c7' }
    return { bg: '#f8fafc', bar: '#475569', text: '#334155', badge: '#e2e8f0' }
  }

  const laneIndex = new Map(lanes.map((l, idx) => [l.id, idx]))
  const pos = new Map()
  for (const n of nodes) {
    const li = laneIndex.get(n.lane) ?? 0
    const cx = leftW + 10 + (Number(n.col ?? 0) + 0.5) * colStep
    const cy = padTop + li * (laneH + laneGap) + laneH / 2
    const isDec = n.kind === 'decision'
    const isEnd = n.kind === 'start' || n.kind === 'end'
    const nw = isDec ? 156 : isEnd ? 150 : 162
    const nh = isDec ? 62 : isEnd ? 52 : 58
    pos.set(n.id, { cx, cy, nw, nh, li, col: Number(n.col ?? 0), node: n })
  }

  const parts = []
  // Arrowhead markers
  parts.push(`<defs>
    <marker id="mf-arr-main" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#2563eb"/></marker>
    <marker id="mf-arr-branch" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#d97706"/></marker>
    <marker id="mf-arr-fallback" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#dc2626"/></marker>
    <marker id="mf-arr-feedback" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#64748b"/></marker>
  </defs>`)

  // Swimlane background strips + left role labels
  lanes.forEach((l, idx) => {
    const y = padTop + idx * (laneH + laneGap)
    const st = laneStyle(l.role)
    parts.push(`<rect x="8" y="${y}" width="${W - 16}" height="${laneH}" rx="9" fill="${st.bg}" stroke="#e2e8f0" stroke-width="1"/>`)
    parts.push(`<rect x="8" y="${y}" width="5" height="${laneH}" rx="2.5" fill="${st.bar}"/>`)
    parts.push(`<line x1="${leftW}" y1="${y}" x2="${leftW}" y2="${y + laneH}" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="3 3"/>`)
    parts.push(`<text x="${leftW / 2 + 4}" y="${y + laneH / 2 - 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${st.text}">${e(svgClip(l.name, 14))}</text>`)
    const roleTag = l.role === 'user' ? '前台触点' : l.role === 'ai' ? '智能引擎' : l.role === 'agent' ? '人工承接' : l.role === 'ops' ? '治理闭环' : '系统域'
    parts.push(`<text x="${leftW / 2 + 4}" y="${y + laneH / 2 + 13}" text-anchor="middle" font-size="10" fill="#64748b">${roleTag}</text>`)
  })

  // Edges (drawn beneath nodes for crisp overlap-free junctions)
  for (const ed of edges) {
    const a = pos.get(ed.from)
    const b = pos.get(ed.to)
    if (!a || !b) continue
    const kind = ed.kind || 'main'
    const stroke = kind === 'fallback' ? '#dc2626' : kind === 'branch' ? '#d97706' : kind === 'feedback' ? '#64748b' : '#2563eb'
    const dash = kind === 'feedback' ? ' stroke-dasharray="5 4"' : ''
    const marker = `url(#mf-arr-${kind})`

    let d = ''
    let lx = (a.cx + b.cx) / 2
    let ly = (a.cy + b.cy) / 2
    if (a.li === b.li && b.col > a.col) {
      // Same lane, left -> right
      const x1 = a.cx + a.nw / 2
      const x2 = b.cx - b.nw / 2 - 2
      d = `M ${x1} ${a.cy} L ${x2} ${b.cy}`
      lx = (x1 + x2) / 2
      ly = a.cy - 11
    } else if (a.li === b.li && b.col < a.col) {
      // Same lane, right -> left (feedback loop along lower channel)
      const x1 = a.cx - a.nw / 2
      const x2 = b.cx + b.nw / 2 + 2
      d = `M ${x1} ${a.cy} L ${x2} ${b.cy}`
      lx = (x1 + x2) / 2
      ly = a.cy - 11
    } else if (a.col === b.col) {
      // Same column, vertical cross-lane
      const down = b.li > a.li
      const y1 = down ? a.cy + a.nh / 2 : a.cy - a.nh / 2
      const y2 = down ? b.cy - b.nh / 2 - 2 : b.cy + b.nh / 2 + 2
      d = `M ${a.cx} ${y1} L ${b.cx} ${y2}`
      lx = a.cx + 46
      ly = (y1 + y2) / 2
    } else {
      // Diagonal cross-lane: clean horizontal-vertical-horizontal elbow
      const goingRight = b.col > a.col
      const x1 = goingRight ? a.cx + a.nw / 2 : a.cx - a.nw / 2
      const x2 = goingRight ? b.cx - b.nw / 2 - 2 : b.cx + b.nw / 2 + 2
      const midX = (x1 + x2) / 2
      d = `M ${x1} ${a.cy} C ${midX} ${a.cy}, ${midX} ${b.cy}, ${x2} ${b.cy}`
      lx = midX
      ly = (a.cy + b.cy) / 2 - 4
    }
    parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${kind === 'feedback' ? 1.5 : 1.8}"${dash} marker-end="${marker}"/>`)
    if (ed.label) {
      const tw = Math.min(132, Math.max(46, ed.label.length * 10 + 18))
      parts.push(`<rect x="${lx - tw / 2}" y="${ly - 9}" width="${tw}" height="18" rx="9" fill="#ffffff" stroke="${stroke}" stroke-width="0.9"/>`)
      parts.push(`<text x="${lx}" y="${ly + 3.5}" text-anchor="middle" font-size="10" font-weight="600" fill="${stroke}">${e(svgClip(ed.label, 18))}</text>`)
    }
  }

  // Nodes (drawn on top, clickable to expand matching sub-journey accordion!)
  for (const [, p] of pos) {
    const n = p.node
    const l = lanes[p.li]
    const st = laneStyle(l?.role)
    const jAttr = n.journeyIndex ? ` class="mf-node is-clickable" data-open-journey="${n.journeyIndex}" role="button" tabindex="0"` : ' class="mf-node"'
    parts.push(`<g${jAttr}>`)
    if (n.kind === 'decision') {
      const rx = p.nw / 2
      const ry = p.nh / 2
      const pts = `${p.cx},${p.cy - ry} ${p.cx + rx},${p.cy} ${p.cx},${p.cy + ry} ${p.cx - rx},${p.cy}`
      parts.push(`<polygon points="${pts}" fill="#fffbeb" stroke="#d97706" stroke-width="1.8"/>`)
      parts.push(`<text x="${p.cx}" y="${p.cy - 2}" text-anchor="middle" font-size="11" font-weight="700" fill="#92400e">${e(svgClip(n.label, 18))}</text>`)
      if (n.sub) parts.push(`<text x="${p.cx}" y="${p.cy + 13}" text-anchor="middle" font-size="9.5" fill="#b45309">${e(svgClip(n.sub, 20))}</text>`)
    } else if (n.kind === 'start' || n.kind === 'end') {
      const fill = n.kind === 'end' ? '#ecfdf5' : '#eff6ff'
      const stroke = n.kind === 'end' ? '#16a34a' : '#2563eb'
      const ink = n.kind === 'end' ? '#166534' : '#1e40af'
      parts.push(`<rect x="${p.cx - p.nw / 2}" y="${p.cy - p.nh / 2}" width="${p.nw}" height="${p.nh}" rx="26" fill="${fill}" stroke="${stroke}" stroke-width="1.7"/>`)
      parts.push(`<text x="${p.cx}" y="${p.cy - (n.sub ? 3 : -4)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${ink}">${e(svgClip(n.label, 20))}</text>`)
      if (n.sub) parts.push(`<text x="${p.cx}" y="${p.cy + 13}" text-anchor="middle" font-size="9.5" fill="#475569">${e(svgClip(n.sub, 24))}</text>`)
    } else {
      const x = p.cx - p.nw / 2
      const y = p.cy - p.nh / 2
      const isHandoff = n.kind === 'handoff'
      const border = isHandoff ? '#d97706' : '#cbd5e1'
      const topBar = isHandoff ? '#d97706' : st.bar
      parts.push(`<rect x="${x}" y="${y}" width="${p.nw}" height="${p.nh}" rx="9" fill="#ffffff" stroke="${border}" stroke-width="1.4"/>`)
      parts.push(`<rect x="${x}" y="${y}" width="${p.nw}" height="4" rx="2" fill="${topBar}"/>`)
      parts.push(`<text x="${p.cx}" y="${p.cy - (n.sub ? 2 : -4)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f172a">${e(svgClip(n.label, 20))}</text>`)
      if (n.sub) parts.push(`<text x="${p.cx}" y="${p.cy + 14}" text-anchor="middle" font-size="9.5" fill="#64748b">${e(svgClip(n.sub, 24))}</text>`)
    }
    if (n.journeyIndex) {
      const bx = p.cx + p.nw / 2 - 22
      const by = p.cy - p.nh / 2 - 6
      parts.push(`<rect x="${bx}" y="${by}" width="26" height="14" rx="7" fill="#1e293b"/>`)
      parts.push(`<text x="${bx + 13}" y="${by + 10}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#ffffff">F${n.journeyIndex}</text>`)
    }
    parts.push('</g>')
  }

  // Bottom Legend Bar
  const ly = totalH - legendH + 8
  parts.push(`<line x1="18" y1="${ly + 10}" x2="44" y2="${ly + 10}" stroke="#2563eb" stroke-width="2" marker-end="url(#mf-arr-main)"/>`)
  parts.push(`<text x="52" y="${ly + 14}" font-size="10.5" fill="#475569">主路径闭环</text>`)
  parts.push(`<line x1="132" y1="${ly + 10}" x2="158" y2="${ly + 10}" stroke="#dc2626" stroke-width="2" marker-end="url(#mf-arr-fallback)"/>`)
  parts.push(`<text x="166" y="${ly + 14}" font-size="10.5" fill="#475569">低置信/高危分叉</text>`)
  parts.push(`<line x1="274" y1="${ly + 10}" x2="300" y2="${ly + 10}" stroke="#64748b" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#mf-arr-feedback)"/>`)
  parts.push(`<text x="308" y="${ly + 14}" font-size="10.5" fill="#475569">知识供给 / 坏例回流</text>`)
  parts.push(`<polygon points="434,${ly + 3} 446,${ly + 10} 434,${ly + 17} 422,${ly + 10}" fill="#fffbeb" stroke="#d97706" stroke-width="1.3"/>`)
  parts.push(`<text x="454" y="${ly + 14}" font-size="10.5" fill="#475569">核心判定门控</text>`)
  parts.push(`<text x="${W - 16}" y="${ly + 14}" text-anchor="end" font-size="10.5" font-weight="600" fill="#1d4ed8">💡 点击任意节点（F1–F4）可直接展开下方对应子流程</text>`)

  return `<div class="master-flow-box">
    <div class="prd-inline-flow-head"><strong>🌐 ${e(mf.title || '产品端到端泳道总流程')}</strong><span>${lanes.length} 条角色泳道 · ${nodes.length} 个核心节点 · 点击节点展开子流程</span></div>
    <svg class="master-flow-svg" viewBox="0 0 ${W} ${totalH}" role="img" aria-label="产品端到端泳道总流程图">${parts.join('')}</svg>
  </div>`
}

function renderAllFlowsBoardHtml(spec) {
  const journeys = Array.isArray(spec?.journeys) ? spec.journeys : []
  const edges = Array.isArray(spec?.edgeCases) ? spec.edgeCases : []
  const sms = Array.isArray(spec?.stateMachines) ? spec.stateMachines : []
  if (!journeys.length) return renderBusinessFlowSvg(spec)

  const masterHtml = renderMasterFlowSvg(spec)

  // Collapsible sub-journey accordions (compact by default — click node in Master Flow SVG or row below to expand!)
  const jHtml = journeys.map((j, idx) => {
    const matched = edges.filter(ec => {
      const kws = [j.name, j.actor, ...(j.steps ?? [])].join(' ')
      const sc = String(ec.scenario ?? '').slice(0, 6)
      return sc.length >= 2 && (kws.includes(sc) || /转人工|拒答|超时|失败|空态|越权|冷启动/.test(ec.scenario))
    }).slice(0, 2)
    return renderInlineJourneyFlowHtml({
      index: idx + 1,
      name: `F${idx + 1} · ${j.name}`,
      actor: j.actor,
      steps: j.steps ?? [],
      branches: matched.map(ec => ({ when: ec.scenario, then: ec.handling })),
    }, { collapsible: true, open: false, journeyAccId: idx + 1 })
  }).join('')

  const smHtml = sms.length
    ? `<details class="flow-acc">
        <summary><strong>🔄 领域状态机总览（${sms.map(s => e(s.entity)).join(' / ')}）</strong><span class="flow-acc-meta">${sms.length} 个状态机 · 点击展开合法迁移与防越权规则</span></summary>
        <div class="flow-acc-body">${sms.map(renderInlineStateMachineHtml).join('')}</div>
      </details>`
    : ''

  return `<div class="all-flows-board">${masterHtml}<div class="flow-acc-list">${jHtml}${smHtml}</div></div>`
}

function renderPrdDiagramBoard(spec, trace = null) {
  if (!spec || typeof spec !== 'object') return ''
  const { all: allScreens } = collectPortalScreens(spec)
  const screenCount = allScreens.length
  const journeyCount = Array.isArray(spec.journeys) ? spec.journeys.length : 0
  const edgeCount = Array.isArray(spec.edgeCases) ? spec.edgeCases.length : 0
  const smCount = Array.isArray(spec.stateMachines) ? spec.stateMachines.length : 0
  const dm = spec.domainModel
  const hasDdd = Boolean(dm && ((dm.boundedContexts?.length ?? 0) > 0 || (dm.eventFlows?.length ?? 0) > 0))
  const dddHtml = hasDdd ? renderDddContextMapHtml(dm) : ''
  const hasTrace = Boolean(trace && Array.isArray(trace.rows) && trace.rows.length > 0)
  const traceHtml = hasTrace ? renderPrdTraceabilityHtml(trace) : ''
  const screenFlowHtml = renderPageFlowBoardHtml(spec)
  const allFlowsHtml = renderAllFlowsBoardHtml(spec)
  const bcCount = dm?.boundedContexts?.length ?? 0
  return `<section class="prd-diagrams" data-diagram-board>
    <div class="prd-diagrams-head">
      <div><strong>可视化产品流程与领域模型</strong> <small>${journeyCount} 条端到端流程 · ${screenCount || 3} 个页面 · ${smCount} 个状态机${hasDdd ? ` · ${bcCount} 个限界上下文` : ''} · ${edgeCount} 项异常分支</small></div>
      <div class="diagram-tabs" role="tablist">
        <button type="button" class="is-active" data-diagram-tab="bizflow" aria-selected="true">🔀 业务与交互流程图（${journeyCount}）</button>
        <button type="button" data-diagram-tab="pageflow" aria-selected="false">🖼 页面跳转与原型图（${screenCount}）</button>
        ${hasDdd ? '<button type="button" data-diagram-tab="dddmap" aria-selected="false">🗺️ DDD 领域上下文地图</button>' : ''}
        ${hasTrace ? '<button type="button" data-diagram-tab="trace" aria-selected="false">🔗 全链路可追溯矩阵</button>' : ''}
      </div>
    </div>
    <div class="diagram-stage" data-diagram-pane="bizflow">${allFlowsHtml}</div>
    <div class="diagram-stage" data-diagram-pane="pageflow" hidden>${screenFlowHtml}</div>
    ${hasDdd ? `<div class="diagram-stage" data-diagram-pane="dddmap" hidden>${dddHtml}</div>` : ''}
    ${hasTrace ? `<div class="diagram-stage" data-diagram-pane="trace" hidden>${traceHtml}</div>` : ''}
  </section>`
}

function renderMarkdown(md, opts = {}) {
  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n')
  const html = []
  const toc = []
  let i = 0
  let secIdx = 0
  const isTableSep = line => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim())
  const splitRow = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) { i++; continue }
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase()
      const buf = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) { buf.push(lines[i]); i++ }
      if (i < lines.length) i++
      const rawBlock = buf.join('\n')
      if (lang === 'prd-flow') {
        try {
          const parsedFlow = JSON.parse(rawBlock)
          html.push(renderInlineJourneyFlowHtml(parsedFlow, { collapsible: true, open: Number(parsedFlow.index ?? 1) === 1 }))
          continue
        } catch { /* fallback */ }
      }
      if (lang === 'prd-screenflow') {
        try { html.push(renderInlineScreenFlowHtml(JSON.parse(rawBlock))); continue } catch { /* fallback */ }
      }
      if (lang === 'prd-state') {
        try { html.push(renderInlineStateMachineHtml(JSON.parse(rawBlock))); continue } catch { /* fallback */ }
      }
      html.push(`<pre class="md-code"><code>${e(rawBlock)}</code></pre>`)
      continue
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (h) {
      const level = h[1].length
      const title = h[2].trim()
      if (level === 2) {
        const anchor = `md-sec-${++secIdx}`
        toc.push({ anchor, title })
        html.push(`<h2 id="${anchor}">${mdInline(title)}</h2>`)
      } else {
        html.push(`<h${level}>${mdInline(title)}</h${level}>`)
      }
      i++
      continue
    }
    if (trimmed.startsWith('>')) {
      const bq = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        bq.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      html.push(`<blockquote>${bq.map(mdInline).join('<br>')}</blockquote>`)
      continue
    }
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().includes('|') && !lines[i].trim().startsWith('#')) {
        rows.push(splitRow(lines[i]))
        i++
      }
      html.push(`<div class="md-table-wrap"><table><thead><tr>${headers.map(c => `<th>${mdInline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${headers.map((_, idx) => `<td>${mdInline(r[idx] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        const body = lines[i].trim().replace(/^[-*]\s+/, '')
        const cb = body.match(/^\[(x| )\]\s+(.+)$/i)
        items.push(cb ? `<li>${cb[1].toLowerCase() === 'x' ? '☑ ' : '☐ '}${mdInline(cb[2])}</li>` : `<li>${mdInline(body)}</li>`)
        i++
      }
      html.push(`<ul>${items.join('')}</ul>`)
      continue
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${mdInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`)
        i++
      }
      html.push(`<ol>${items.join('')}</ol>`)
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|```|>|[-*]\s+|\d+\.\s+)/.test(lines[i].trim())) {
      if (lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break
      para.push(lines[i].trim())
      i++
    }
    html.push(`<p>${para.map(mdInline).join('<br>')}</p>`)
  }
  const tocHtml = opts.withToc && toc.length >= 2
    ? `<nav class="md-toc" aria-label="目录">${toc.map(t => `<button type="button" data-toc-target="${e(t.anchor)}">${e(t.title)}</button>`).join('')}</nav>`
    : ''
  return `${tocHtml}<article class="md-doc">${html.join('')}</article>`
}

function openForm(title,action,fields,fixed={},description='',wide=false) {
  dialog.classList.toggle('is-wide', Boolean(wide))
  byId('dialog-view').innerHTML = `<div class="heading"><h2>${e(title)}</h2><button class="secondary" data-action="close">关闭</button></div>${description ? p(description) : ''}
  <form class="form" data-submit="${e(action)}">${fields.join('')}<p role="status" class="muted form-error"></p>
  <div class="row"><button type="submit">确认</button></div></form>`
  dialog.querySelector('form').payload = fixed
  if (!dialog.open) dialog.showModal()
}

function openDetail(title,content,wide=false) {
  dialog.classList.toggle('is-wide', Boolean(wide))
  dialog.classList.remove('is-proto')
  byId('dialog-view').innerHTML = `<div class="heading"><h2>${e(title)}</h2><button class="secondary" data-action="close">关闭</button></div>${content}`
  if (!dialog.open) dialog.showModal()
}

function openPrototypeModal(protoId, fallbackTitle = '可交互产品原型') {
  const meta = (office?.prototypes ?? []).find(p => p.id === protoId)
  const title = meta?.title || fallbackTitle
  const isArch = meta?.theme_id === 'arch-panorama'
  const src = '/api/prototype-view?' + new URLSearchParams({ id: protoId, token, studio: sid })
  const presetInfo = (office?.designPresets ?? []).find(d => d.id === meta?.theme_id)
  const badgeLabel = isArch ? '商业级全景架构图 · 可点击钻取' : (presetInfo ? presetInfo.name : (meta?.theme_id || 'dark-stage'))
  const content = `<div class="proto-toolbar">
      <div class="row">${tag(badgeLabel)}${meta?.project_id ? small('关联项目：' + meta.project_id) : ''}</div>
      <div class="row">
        <button type="button" class="is-active" data-proto-viewport="desktop">🖥 桌面 1280px</button>
        <button type="button" class="secondary" data-proto-viewport="mobile">📱 手机 390px</button>
        <button type="button" class="secondary" data-proto-reload="${e(src)}">↺ 重置试玩</button>
        <a class="button-link" href="${e(src)}" target="_blank" rel="noopener">${isArch ? '新标签全屏演示 ↗' : '新标签全屏试玩 ↗'}</a>
      </div>
    </div>
    <div class="proto-stage" data-proto-stage>
      <iframe class="proto-frame" sandbox="allow-scripts" src="${e(src)}" title="${e(title)}"></iframe>
    </div>`
  const out = openDetail(`${isArch ? '🏛️ 架构全景图预览' : '🎨 交互原型预览'} · ${title}`, content, true)
  dialog.classList.add('is-proto')
  return out
}

async function actionForm(form,key,extra) {
  if (form==='studioCreate') return openForm('新建工作室','studioCreate',[field('name','工作室名称')],{},'新工作室自带六类岗位预设（含 UI 设计师），成员、项目和会话独立保存。')
  if (form==='brief') return openDetail('项目简报',brief())
  if (form.startsWith('company')) return officeUI.form(form,key,office,selected)
  switch (form) {
    case 'ask': {
      const available=board.members.filter(m=>{
        const role=board.roles.find(r=>r.id===m.role_id && r.version===m.role_version)
        return role && (!m.employee_id || JSON.parse(role.skills).includes(extra))
      })
      if (!available.length) return openDetail(analysisKinds[extra],p('项目需要一位具备这项 Skill 的成员。')+button('从工作室增派员工','companyAssign'))
      const modelSources = extra === 'independent' ? [] : (await api(scoped('sources',{q:''}))).filter(s => s.status === 'model')
      const sourcePicker = modelSources.length
        ? `<fieldset><legend>附带已授权资料（可选）</legend><div class="choice-list">${modelSources.map(s=>`<label class="check-row"><input type="checkbox" name="sourcePick" value="${e(s.id)}"><span>${e(s.label)}</span></label>`).join('')}</div></fieldset>`
        : ''
      return openForm(analysisKinds[extra],'ask',[
      field('memberId','执行成员',select(available.map(x=>[x.id,x.name]))),
      ...(['kickoff','rubric','quote'].includes(extra) ? [field('goal','原始目标或核查要求',area())] : []),
      ...(sourcePicker ? [sourcePicker] : []),
    ],{kind:extra,...(extra==='review'?{proposalId:key,digest:row(board.proposals,key).digest,issueId:row(board.proposals,key).issue_id}:key?{[extra==='engineering' ? 'repoId' : extra==='acceptance' ? 'runId' : 'issueId']:key}:{})},extra === 'independent' ? '任务包只包含已批准的首发承诺，严禁接触未批方案草稿。' : '选中的成员将用已配置的模型生成可审查的建议。')
    }
    case 'analysis': {
      const x=row(board.analyses,key)
      const turns=attemptsOf(key), latest=turns.at(-1)
      const trace=turns.map(a=>details('第 '+a.attempt+' 轮 · '+analysisOutcomes[a.outcome],a.detail+'\n提示词摘要 '+a.prompt_digest)).join('')
      return openDetail(analysisKinds[x.kind],tag(x.state)+trace+board.analysisFollowups.filter(f=>f.child_id===key||f.parent_id===key).map(f=>p((f.child_id===key?'来源分析 · '+f.parent_id:'答复后的分析 · '+f.child_id))).join('')+p(x.detail)+pre(x.output)+(board.analysisQuestions.some(q=>q.id===x.id)?button('答复并重开分析','answerAnalysis',x.id):'')+
        (x.state==='done' && (!latest || latest.outcome==='accepted') && ['plan','independent'].includes(x.kind) ? button('检查并采纳','adoptAnalysis',key) : ''))
    }
    case 'adoptAnalysis': {
      const x=row(board.analyses,key)
      const content=x.output.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')
      return openForm('检查并采纳建议','adoptAnalysis',[field('content','结构化建议',data(content))],{id:key},'方案会进入审批。未关联承诺的场景记为待澄清。')
    }
    case 'answerAnalysis': {
      const q=row(board.analysisQuestions,key)
      return openForm('答复 '+memberName(q.member_id),'answerAnalysis',[field('answer','处理意见',area())],{id:key},
        q.detail+(q.kind==='independent'?'。复跑只读取已批准承诺，新增业务范围请先在项目会议中确认。':'。系统用当前工单与已授权资料重新派给原成员。'))
    }
    case 'analysisExit': return openForm('核查分析进程','analysisExit',[],{id:key})
    case 'feedback': return openForm('登记试用反馈','feedback',[
      field('title','标题'),field('source','来源'),field('externalId','来源编号'),field('version','影响版本'),field('body','脱敏反馈',area()),
    ])
    case 'operations': {
      const x=row(board.operations,key)
      return openForm('设置周期复盘','operationsPlan',[
        field('id','计划标识',{value:key}),field('title','名称',{value:x?.title}),
        field('intervalHours','间隔小时数',number(x?.interval_hours ?? 168)),
        field('enabled','状态',select([['on','启用'],['off','暂停']],x && !x.enabled ? 'off' : 'on')),
      ],{},'工作台运行时检查计划，重开后将错过的区间汇总成一张复盘卡。')
    }
    case 'project': {
      const x = projects.find(x=>x.projectId===key)
      const projectId = x?.projectId ?? crypto.randomUUID()
      return openForm(x ? '编辑项目' : '新建项目','project',[
        field('name','项目名称',{value:x?.name}),field('rootDirectory','本机根目录',{value:x?.rootDirectory,placeholder:'/绝对路径'}),
        field('sourceDirectories','资料目录，一行一个',optional(lines(x?.sourceDirectories?.join('\n')))),
      ],{projectId,expectedRevision:x?.revision ?? 0})
    }
    case 'repo': {
      const x=board.repos.find(row=>row.repoId===key)
      return openForm('绑定 Git 工程','repo',[
        field('repoId','工程标识',{value:x?.repoId}),field('directory','仓库根目录',{value:x?.directory}),
        field('baselineBranch','本地基线分支',{value:x?.baselineBranch,placeholder:'main'}),
      ],{expectedRevision:x?.revision ?? 0})
    }
    case 'command': {
      const x=board.commands.find(row=>row.id===key&&row.repo_id===extra)
      return openForm('登记仓库命令','command',[
        field('repoId','工程',select(repChoices(),extra)),field('id','命令标识',{value:key}),
        field('executable','可执行文件绝对路径',{value:x?.executable}),field('args','参数',data(x ? JSON.parse(x.args) : [])),
        field('directory','相对工作目录',{value:x?.directory ?? '.'}),field('timeout','超时，毫秒',number(x?.timeout ?? 60000)),
      ])
    }
    case 'executor': {
      const x=row(board.executors,key)
      return openForm('配置与探测执行器','executor',[
        field('id','执行器标识',{value:key}),field('kind','适配器',select([['opencode','OpenCode'],['dsh','DeepSeek Harness']],x?.kind)),
        field('executable','可执行文件绝对路径',{value:x?.executable}),
        field('credentialEnv','API Key 环境变量名',{value:x?.credential_env,placeholder:'DEEPSEEK_API_KEY'}),
      ],{},'保存时探测二进制版本和端侧隔离能力。密钥从运行服务的环境注入。')
    }
    case 'role': {
      const x=role(key)
      return openForm('保存角色预设','role',[
        field('id','角色标识',{value:key}),field('title','岗位名称',{value:x?.title}),field('instructions','岗位职责',area(x?.instructions)),
        field('executorId','执行器',select(board.executors.filter(x=>!board.companyBindings.some(b=>b.local_executor===x.id)).map(x=>[x.id,x.id]),x?.executor_id)),
        field('model','模型标识',{value:x?.model,placeholder:'provider/model'}),
        field('skills','已发布 Skill 标识，一行一个',optional(lines(x ? JSON.parse(x.skills).join('\n') : ''))),
      ],{expected:x?.version ?? 0})
    }
    case 'member': {
      const x=row(board.members,key)
      const grants=Object.fromEntries(board.grants.filter(g=>g.member_id===key).map(g=>[g.repo_id,g.access]))
      const repoGrantControls = board.repos.length
        ? `<fieldset><legend>仓库读写授权</legend>${board.repos.map(r => `<div class="grant-row"><span>${e(r.repoId)}</span><select name="grant:${e(r.repoId)}"><option value=""${!grants[r.repoId]?' selected':''}>无权限</option><option value="read"${grants[r.repoId]==='read'?' selected':''}>只读 (read)</option><option value="write"${grants[r.repoId]==='write'?' selected':''}>读写 (write)</option></select></div>`).join('')}</fieldset>`
        : p('当前项目尚未绑定工程仓库。')
      if (x?.employee_id) return openForm('工程授权','member',[repoGrantControls],
        {id:x.id,name:x.name,concurrency:x.concurrency,roleBinding:x.role_id+'@'+x.role_version},x.name)
      const labels=board.roles.filter(r=>!board.companyBindings.some(b=>b.local_role===r.id)).map(r=>[`${r.id}@${r.version}`,`${r.title} · v${r.version}`])
      return openForm('保存具名成员','member',[
        field('id','成员标识',{value:key}),field('name','显示名',{value:x?.name}),
        field('roleBinding','角色版本',select(labels,x ? `${x.role_id}@${x.role_version}` : '')),
        field('concurrency','并发上限',number(x?.concurrency ?? 1)),repoGrantControls,
      ])
    }
    case 'issueDetails': {
      const x=issue(key)
      const original=board.messages.find(m=>m.id===x.origin_message_id)
      return openDetail(x.title ?? x.id,p(original?.body ?? '历史工单')+board.proposals.filter(y=>y.issue_id===key).map(y=>item(`提案 v${y.ordinal}`,tag(y.status)+details('契约',pretty(JSON.parse(y.content))))).join(''))
    }
    case 'spec': {
      const existing = board.proposals.find(row=>row.issue_id===key)
      const initial = existing ? JSON.parse(existing.content) : {
        description:'',scenarios:[],rules:board.repos.slice(0,1).map(repo=>({
          repoId:repo.repoId,paths:[],anchors:[],checks:board.commands.filter(c=>c.repo_id===repo.repoId).slice(0,1).map(c=>({id:c.id,version:c.version})),
        })),
      }
      const rules = initial.rules.map(rule=>({...rule,anchors:rule.anchors.map(anchor=>anchor.file ?? anchor)}))
      return openForm('提交方案审批','spec',[
        field('description','方案、范围及验收预期',area(initial.description)),
        field('rules','工程契约',data(rules,'每个工程填允许路径、锁定文件和命令版本。路径填具体文件或目录。')),
        field('scenarios','已登记验收场景 ID，一行一个',optional(lines(initial.scenarios.join('\n')))),
      ],{issueId:key},issue(key)?.title ?? '')
    }
    case 'task': return openForm('拆分交付任务','task',[
      field('title','任务名称'),field('repoId','工程',select(repChoices())),field('memberId','指定成员',optional(select(members()))),
      field('dependencies','依赖任务 ID，一行一个',optional(lines())),
    ],{issueId:key},board.tasks.length ? board.tasks.map(x=>x.title+' · '+x.id).join('\n') : '')
    case 'run': {
      const modelSources = (await api(scoped('sources',{q:''}))).filter(s => s.status === 'model')
      const sourcePicker = modelSources.length
        ? `<fieldset><legend>附带已授权资料（可选）</legend><div class="choice-list">${modelSources.map(s=>`<label class="check-row"><input type="checkbox" name="sourcePick" value="${e(s.id)}"><span>${e(s.label)}</span></label>`).join('')}</div></fieldset>`
        : ''
      return openForm(extra ? '从检查点恢复' : '派工或验收已有提交','run',[
      field('memberId','指定成员',optional(select(members()))),
      ...(extra ? [] : [field('commit','已有提交的完整 SHA（留空则由 Agent 自动实现）',optional({help:'填写后直接对该提交执行门禁验收；留空由成员 Agent 执行。'}))]),
      ...(sourcePicker ? [sourcePicker] : []),
      ...(!extra && board.memory.some(x=>x.kind==='skill' && x.status==='candidate') ?
        [field('trial','候选 Skill 复跑',optional(data('', '如 {"id":"候选标识","version":1,"sample":"脱敏新样本引用"}')))]:[]),
    ],{taskId:key,...(extra ? {resume:extra} : {})},task(key)?.title ?? '')
    }
    case 'rejectAndRepair': return openForm('退回并基于上轮代码自动重修','rejectAndRepair',[
      field('reason','具体问题与修复要求',area('','系统会自动基于本轮提交派生新 Run，把你的意见喂给原成员定点修复，无需手工贴源码。')),
    ],{id:key},task(run(key)?.task_id)?.title ?? '')
    case 'viewArtifact': {
      const a = (board.artifacts ?? []).find(x => x.stage_id === key && (!extra || x.issue_id === extra))
      if (!a) return openDetail('阶段产物', empty('未找到该阶段产物。'))
      const protoMatch = String(a.content ?? '').match(/<!--\s*prototype-id:\s*([a-zA-Z0-9-]+)\s*-->/)
      if ((a.stage_id === '01-prototype' || a.stage_id === '02-architecture') && protoMatch) {
        return openPrototypeModal(protoMatch[1], a.title)
      }
      const revs = (board.stageReviews ?? []).filter(r => r.stage_id === a.stage_id && r.issue_id === a.issue_id)
      const revSummaryPill = revs.length
        ? `<button type="button" class="rev-jump-pill" data-toc-target="prd-reviews-footer">🔍 同行评审（${revs.length} 条 · ${revs.map(r => `${e(r.reviewer_name)}:${r.verdict === 'approved' ? '通过' : '有建议'}`).join(' / ')}）↓</button>`
        : ''
      const revFooterHtml = revs.length
        ? `<details class="md-review-fold" id="prd-reviews-footer"><summary>🔍 跨角色同行评审记录（${revs.length} 条 · 用于核对修订依据，点击展开）</summary><div class="todo-list">${revs.map(r =>
            `<div class="todo-row"><span>${r.reviewer_role === 'design' ? '🎨' : '🔍'}</span><span><b>${e(r.reviewer_name)} (${e(r.reviewer_role)})</b>：${e(r.summary)}</span>${tag(r.verdict === 'approved' ? '建议通过' : r.verdict === 'changes_requested' ? '需关注' : '已批注')}</div>` +
            (r.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? '高' : f.severity === 'low' ? '低' : '中'}] <b>${e(f.title)}</b>：${e(f.detail)}</span></div>`).join('')
          ).join('')}</div></details>`
        : ''
      let qualityHtml = ''
      let diagramHtml = ''
      let interactiveChoicesHtml = ''
      if (a.stage_id === '01-prd') {
        qualityHtml = renderPrdQualityBanner(board.prdQuality)
        const sortedProps = [...(board.proposals ?? [])].sort((x, y) => Number(y.ordinal ?? 0) - Number(x.ordinal ?? 0))
        const matchingProp = sortedProps.find(pr => pr.issue_id === a.issue_id) || sortedProps[0]
        if (matchingProp?.content) {
          try {
            const parsedSpec = JSON.parse(matchingProp.content)
            diagramHtml = renderPrdDiagramBoard(parsedSpec, board.prdTraceability)
            interactiveChoicesHtml = renderPrdInteractiveChoices(matchingProp, parsedSpec)
          } catch { /* ignore malformed */ }
        }
      }
      const rawToggle = `<details class="md-raw-toggle"><summary>查看 Markdown 原文</summary>${pre(a.content)}</details>`
      return openDetail(
        a.title,
        `<div class="prd-meta-strip">${tag(a.check_status === 'passed' ? '门禁通过' : a.check_status === 'failed' ? '未通过' : '待核验')}${small(` ${a.path || a.stage_id} · ${a.updated_at}`)}${revSummaryPill}</div>` +
          (a.check_detail ? p(a.check_detail) : '') +
          qualityHtml +
          diagramHtml +
          interactiveChoicesHtml +
          renderMarkdown(a.content, { withToc: true }) +
          revFooterHtml +
          rawToggle,
        true,
      )
    }
    case 'setArchitectureProfile': {
      const prof = board.architectureProfile ?? { scaleTier: 'growth', deployMode: 'saas', qpsHint: '', specialists: [] }
      const catalog = board.primitiveCatalog ?? []
      const selectedCodes = (prof.specialists ?? []).map(s => s.code).filter(c => c && c !== 'CUSTOM')
      return openForm('配置规模画像与动态领域专家团', 'setArchitectureProfile', [
        field('scaleTier', '目标规模档位（防止过度设计或欠设计）', {
          choices: [
            ['mvp', 'MVP 轻量验证（≤50 QPS · 严禁 P0 过度设计 K8s/Kafka，预留演进接口）'],
            ['growth', '成长商用 SaaS（50–1,000 QPS · 缓存/队列解耦、租户隔离、99.9% SLA）'],
            ['enterprise', '高并发企业级（1,000–50,000+ QPS · 多活分片、Kafka 旁路、L6 灰度门禁）'],
          ],
          value: prof.scaleTier,
        }),
        field('deployMode', '部署形态', {
          choices: [
            ['saas', 'SaaS 多租户云服务'],
            ['self_hosted', '私有化独立部署'],
            ['hybrid', 'SaaS 多租户 / 私有化双形态'],
          ],
          value: prof.deployMode,
        }),
        field('qpsHint', '预期并发/规模说明（可选）', { required: false, value: prof.qpsHint ?? '', placeholder: '例如：峰值 500 QPS · 50 个企业租户 · <800ms TTFT' }),
        choices('primitiveCodes', '从 10 大正交架构原语勾选本项目特邀专家（建议 2–4 位）', catalog.map(c => [c.code, `${c.icon} [${c.code}] ${c.name} — ${c.summary}`]), selectedCodes),
        field('customSpecialist', '额外追加自定义行业专家（可选，格式：专家名：关注点）', { required: false, placeholder: '例如：医疗合规专家：电子处方留痕与医保目录校验' }),
      ], {}, '特邀专家不占常驻名额，在发起「5 维红队会审」与绘制全景架构图时自动联动 Bench Vault 对应原语发力。')
    }
    case 'setGateMode': {
      const curMode = board.pipelines?.[0]?.gate_mode || 'standard'
      return openForm('切换关键节点审批停点模式', 'setGateMode', [
        field('gateMode', '停点模式', {
          choices: [
            ['step_by_step', '逐阶段必停 · 做到一个阶段就停止（每个阶段完成后暂停待预览与拍板）'],
            ['standard', '严谨模式 · 3 停点（推荐：需求 → 架构设计 → 最终交付）'],
            ['milestone', '里程碑全审（需求 → 架构 → 每个中间里程碑 Check+评审 → 交付）'],
            ['fast', '极速模式 · 全自动连跑（需求 → 最终交付）'],
          ],
          value: curMode,
        }),
      ], {}, '严谨模式会在编码前自动停在 Stage 2 架构设计（docs/02-design.md）等你评审拍板；里程碑全审会在每个阶段完成后暂停确认。')
    }
    case 'stageGateConfirm': {
      const r = run(key)
      if (!r) return openDetail('阶段停点确认', empty('未找到待确认的阶段运行。'))
      const t = task(r.task_id)
      const isDesign = t?.stage_kind === 'design'
      const stageId = t?.milestone_id || (isDesign ? '02-design' : r.id)
      const art = (board.artifacts ?? []).find(a => a.stage_id === stageId)
      const revs = (board.stageReviews ?? []).filter(rv => rv.target_id === r.id || rv.stage_id === stageId)
      let qr = {}
      try { qr = r.quality_report ? JSON.parse(r.quality_report) : {} } catch { /* ignore */ }
      const fields = []
      if (qr.stageCheck) {
        fields.push(`<fieldset><legend>自动 Check 门禁结果</legend><div class="todo-list"><div class="todo-row"><span>${qr.stageCheck.ok ? '✓' : '✗'}</span><span>${e(qr.stageCheck.summary || qr.stageCheck.detail || r.detail)}</span>${tag(qr.stageCheck.ok ? '通过' : '失败')}</div></div></fieldset>`)
      }
      if (revs.length) {
        fields.push(`<fieldset><legend>跨角色同行评审意见（先审再报）</legend><div class="todo-list">${revs.map(rv =>
          `<div class="todo-row"><span>🔍</span><span><b>${e(rv.reviewer_name)} (${e(rv.reviewer_role)})</b>：${e(rv.summary)}</span>${tag(rv.verdict === 'approved' ? '建议通过' : rv.verdict === 'changes_requested' ? '发现风险' : '已批注')}</div>` +
          (rv.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? '高' : f.severity === 'low' ? '低' : '中'}] <b>${e(f.title)}</b>：${e(f.detail)}</span></div>`).join('')
        ).join('')}</div></fieldset>`)
      }
      if (art?.content) {
        fields.push(`<fieldset><legend>阶段落盘产物：${e(art.path || art.title)}</legend>${renderMarkdown(art.content.slice(0, 16000), { withToc: true })}</fieldset>`)
      }
      fields.push(field('decision', '负责人拍板决定', {
        choices: [
          ['approve', '✓ 确认本阶段通过，继续推进下一里程碑'],
          ['reject', '↩ 打回本阶段，按下方修改意见自动返工修订'],
        ],
        value: 'approve',
      }))
      fields.push(field('feedback', '批注或打回修改意见（打回时必填）', { type: 'area', required: false, placeholder: '例如：订单表需补充幂等键 idempotency_key，库存扣减需注明乐观锁重试上限…' }))
      return openForm(isDesign ? '停点 1.5 · 架构设计评审与拍板' : `阶段停点确认 · ${t?.title ?? stageId}`, 'approveStageGate', fields, { runId: r.id }, r.detail, true)
    }
    case 'gate1Confirm': {
      const prop = row(board.proposals, key)
      if (!prop) return openDetail('确认范围', empty('找不到待审方案。'))
      const spec = JSON.parse(prop.content)
      const fields = []
      const propReviews = (board.stageReviews ?? []).filter(r => r.target_kind === 'proposal' && r.target_id === prop.id)
      if (propReviews.length) {
        fields.push(`<fieldset><legend>跨角色前置同行评审（开工前自动挑刺）</legend><div class="todo-list">${propReviews.map(rv =>
          `<div class="todo-row"><span>🔍</span><span><b>${e(rv.reviewer_name)} (${e(rv.reviewer_role)})</b>：${e(rv.summary)}</span>${tag(rv.verdict === 'approved' ? '建议通过' : rv.verdict === 'changes_requested' ? '建议关注' : '已批注')}</div>` +
          (rv.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? '高' : f.severity === 'low' ? '低' : '中'}] <b>${e(f.title)}</b>：${e(f.detail)}</span></div>`).join('')
        ).join('')}</div></fieldset>`)
      }
      if (spec.competitorBenchmark?.length) {
        const compNames = Array.from(new Set(spec.competitorBenchmark.flatMap(c => Object.keys(c.competitors ?? {})))).slice(0, 4)
        const cardsHtml = spec.competitorBenchmark.map(c => {
          const picked = c.checked ?? (c.recommendation === 'must')
          const pillCls = c.recommendation === 'must' ? 'must' : c.recommendation === 'defer' ? 'defer' : 'opt'
          const pillText = c.recommendation === 'must' ? '标配必选' : c.recommendation === 'defer' ? '首版暂缓' : '可选加装'
          const chips = compNames.map(n => `<span class="comp-chip"><b>${e(n)}</b>：${e(c.competitors?.[n] ?? '-')}</span>`).join('')
          return `<label class="comp-card">
            <input type="checkbox" name="compPick" value="${e(c.id)}"${picked ? ' checked' : ''}>
            <div class="comp-card-body">
              <div class="comp-card-head"><b>${e(c.capability)}</b><span class="md-pill ${pillCls}">${pillText}</span><small>${e(c.id)}</small></div>
              <div class="comp-chips">${chips}</div>
              <div class="comp-approach"><b>我方 V1 策略：</b>${e(c.ourApproach)}${c.rationale ? ` <small>（${e(c.rationale)}）</small>` : ''}</div>
            </div>
          </label>`
        }).join('')
        fields.push(`<fieldset><legend>竞品功能对标（自主勾选 V1 纳入项；勾选的可选/暂缓项将自动晋升为验收条款）</legend>
          <div class="comp-cards">${cardsHtml}</div>
        </fieldset>`)
      }
      if (spec.defaultInclusions?.length) {
        fields.push(`<fieldset><legend>按同类成熟产品默认补齐的基线（取消勾选即排除）</legend><div class="choice-list">${spec.defaultInclusions.map(inc =>
          `<label class="check-row"><input type="checkbox" name="inclusionPick" value="${e(inc.id)}"${inc.checked !== false ? ' checked' : ''}><span><b>${e(inc.title)}</b>${inc.rationale ? ` — ${e(inc.rationale)}` : ''}</span></label>`
        ).join('')}</div></fieldset>`)
      }
      if (spec.clarifications?.length) {
        for (const q of spec.clarifications) {
          const opts = (q.options ?? []).map(o => [o.value, `${o.value === q.recommended ? '(推荐) ' : ''}${o.label}${o.impact ? ` · ${o.impact}` : ''}`])
          fields.push(field(`clarify:${q.id}`, q.question, { choices: opts, value: q.recommended ?? opts[0]?.[0] ?? '' }))
        }
      }
      const curGateMode = board.pipelines?.[0]?.gate_mode || 'standard'
      const willAutoDesign = !(spec.milestones ?? []).some(m => m.stageKind === 'design') && ((spec.milestones?.length ?? 0) >= 2 || (spec.features?.length ?? 0) >= 4)
      fields.push(field('gateMode', '关键节点审批停点模式', {
        choices: [
          ['standard', `严谨模式 · 3 停点（推荐：需求 → 架构设计评审停点 → 最终交付${willAutoDesign ? '，将自动前置 M0 设计阶段' : ''}）`],
          ['milestone', '里程碑全审（需求 → 架构设计 → 每个里程碑 Check+评审后停点 → 交付）'],
          ['fast', '极速模式 · 2 停点（需求拍板后全自动跑完到交付验收）'],
        ],
        value: curGateMode,
      }))
      if (spec.milestones?.length) {
        fields.push(`<fieldset><legend>自动拆分的执行里程碑（共 ${spec.milestones.length} 阶段，自动串行交接）</legend><div class="todo-list">${spec.milestones.map(m =>
          `<div class="todo-row"><span>▸</span><span><b>${e(m.id)} · ${e(m.title)}</b>：${e(m.goal.slice(0, 90))}</span>${tag(m.stageKind || 'build')}</div>`
        ).join('')}</div></fieldset>`)
      }
      fields.push(`<div class="row gate-foot-row"><span>想先看完整格式化 PRD 或继续打磨方案？</span><div class="row"><button type="button" class="secondary" data-form="viewArtifact" data-id="01-prd" data-extra="${e(prop.issue_id)}">📄 阅读完整 PRD</button><button type="button" class="secondary" data-form="reviseProposalForm" data-id="${e(prop.id)}">↻ 修订提案 v${Number(prop.ordinal ?? 1) + 1}（Keep Planning）</button></div></div>`)
      return openForm('停点 1 · 竞品对标选型、范围与里程碑拍板', 'approveAndDispatch', fields, { id: prop.id, digest: prop.digest }, spec.description.slice(0, 320), true)
    }
    case 'reviseProposalForm': {
      const prop = row(board.proposals, key)
      if (!prop) return openDetail('修订方案', empty('找不到待审方案。'))
      const propReviews = (board.stageReviews ?? []).filter(r => r.target_kind === 'proposal' && r.target_id === prop.id)
      const nextOrd = Number(prop.ordinal ?? 1) + 1
      const fields = []
      if (propReviews.length) {
        fields.push(`<fieldset><legend>将自动吸收的跨角色同行评审意见（共 ${propReviews.reduce((n, r) => n + (r.findings?.length ?? 0), 0)} 项）</legend><div class="todo-list">${propReviews.map(rv =>
          `<div class="todo-row"><span>🔍</span><span><b>${e(rv.reviewer_name)} (${e(rv.reviewer_role)})</b>：${e(rv.summary)}</span>${tag(rv.verdict === 'approved' ? '建议通过' : '发现风险')}</div>` +
          (rv.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? '高' : f.severity === 'low' ? '低' : '中'}] <b>${e(f.title)}</b>：${e(f.detail)}</span></div>`).join('')
        ).join('')}</div></fieldset>`)
        fields.push(`<label class="check-row"><input type="checkbox" name="includePeerReviews" checked><span>自动带入上述全部跨角色同行评审风险项，让产品经理逐条修补（推荐）</span></label>`)
      }
      fields.push(field('feedback', `补充你的修改意见（${propReviews.length ? '可选，留空即直接吸收上述评审风险' : '必填'}）`, {
        type: 'area',
        required: !propReviews.length,
        placeholder: '例如：请补充 50 并发抢购 10 库存的量化验收标准，把 M1 改为设计阶段，并明确订单状态机非法迁移拦截规则…',
      }))
      return openForm(`继续打磨方案（Keep Planning · 提案 v${prop.ordinal} → v${nextOrd}）`, 'reviseProposal', fields, { id: prop.id }, '提交后不会开工写代码，产品经理将在严格只读模式下重新编制提案 v' + nextOrd + '，并再次自动触发跨角色评审。')
    }
    case 'promoteRetroSkill': {
      return openForm('复盘沉淀为项目 SKILL.md 规范', 'promoteRetroSkill', [
        field('slug', '技能标识（英文短横线）', { placeholder: '例如 erp-decimal-and-confirm' }),
        field('title', '规范标题', { placeholder: '例如 金额精度与删除二次确认规范' }),
        field('description', '一句话适用场景（供 Agent 自动匹配加载）', { placeholder: '编写财务或管理后台页面与接口时强制加载' }),
        field('body', '具体避坑规则与检查清单', { type: 'area', placeholder: '1. 金额统一保留 2 位小数...\n2. 删除操作必须使用页内确认弹窗...' }),
      ], {}, '保存后将写入项目目录 .skills/<slug>/SKILL.md，后续所有运行会自动发现并按需加载。')
    }
    case 'featureList': {
      const rows = (board.features ?? []).map(f => item(`${f.id} · ${f.title}`,
        `${tag(f.status === 'passing' ? '通过' : f.status === 'partial' ? '部分完成' : '待通过')}${p(f.acceptance)}${f.evidence ? small('证据：' + f.evidence) : ''}`,
        `<button class="secondary" data-quick-action="deleteFeature" data-id="${e(f.id)}" data-extra="${e(f.issue_id)}">删除</button>`)).join('')
      return openDetail('原子功能验收清单 (F-01..F-N)', (rows || empty('暂无功能条款。')) + `<div class="row">${button('＋ 添加验收条款','saveFeature')}</div>`)
    }
    case 'saveFeature': {
      const nextNum = String((board.features?.length ?? 0) + 1).padStart(2, '0')
      return openForm('添加原子验收条款', 'saveFeature', [
        field('id', '条款编号', { value: `F-${nextNum}`, placeholder: '例如 F-01' }),
        field('title', '功能标题', { placeholder: '例如 出库防超卖校验' }),
        field('acceptance', '可观察验收标准', { type: 'area', placeholder: '描述具体操作、预期响应和边界条件…' }),
      ], {}, '条款默认状态为 failing；开发完成后会交由独立 QA 逐条核验并给出证据。')
    }
    case 'runDetails': {
      const result=await api(scoped('run',{id:key}))
      const qr = result.qualityReport ?? {}
      const gateRows = []
      if (qr.llmAttestation) {
        const at = qr.llmAttestation
        const isMock = at.callKind === 'loopback_or_mock'
        gateRows.push(`<div class="todo-row"><span>${isMock ? '⚠️' : '🟢'}</span><span>模型调用溯源回执：${e(at.endpointHost)} · 模型 ${e(at.returnedModel)} · ${at.httpCalls || 0} 次 HTTP 请求 · ${(at.totalTokens || 0).toLocaleString()} Tokens · ${((at.elapsedMs || 0) / 1000).toFixed(1)}s${at.sampleRequestId ? ` · ReqID ${e(String(at.sampleRequestId).slice(0, 24))}` : ''}</span>${tag(isMock ? '本地 Mock 桩' : '真实调用已核验')}</div>`)
      }
      if (qr.antiStub) {
        gateRows.push(`<div class="todo-row"><span>${qr.antiStub.ok ? '✓' : '✗'}</span><span>反偷懒与反伪造静态门禁（扫描 ${qr.antiStub.checkedFiles ?? 0} 文件）</span>${tag(qr.antiStub.ok ? '通过' : `${(qr.antiStub.violations ?? []).length} 处拦截`)}</div>`)
      }
      if (qr.infraContractGate) {
        const ig = qr.infraContractGate
        gateRows.push(`<div class="todo-row"><span>${ig.ok ? '🔌' : '✗'}</span><span>基础设施双模契约与生产 Fail-Fast 门禁（${ig.checkedBindings ?? 0} 项变量 · .env.example:${ig.hasEnvExample ? '✓' : '✗'} · Compose:${ig.hasDockerCompose ? '✓' : '✗'} · SQL迁移:${ig.hasSqlMigrations ? '✓' : '✗'} · 生产缺参阻断:${ig.prodFailFastVerified ? '✓' : '✗'}）</span>${tag(ig.ok ? '双模契约通过' : '拦截')}</div>`)
      }
      if (qr.targetMockLedger) {
        const ml = qr.targetMockLedger
        const intList = (ml.declaredIntegrations ?? []).map(it => `${it.label}[${it.mode}]`).join('、')
        gateRows.push(`<div class="todo-row"><span>${ml.ok ? (ml.mockOrDegradedCount > 0 ? '🧪' : '✓') : '✗'}</span><span>目标产品外部依赖与仿真挂牌核验：${e(ml.summary)}${intList ? `（${e(intList)}）` : ''}</span>${tag(ml.ok ? (ml.mockOrDegradedCount > 0 ? '已显式挂牌' : '纯真闭环') : '隐式伪调用拦截')}</div>`)
      }
      if (qr.browserSmoke) {
        const bs = qr.browserSmoke
        const isStaticFb = bs.mode === 'static-fallback'
        gateRows.push(`<div class="todo-row"><span>${bs.ok ? (isStaticFb ? '⚠️' : '✓') : '✗'}</span><span>${isStaticFb ? '静态降级冒烟（非真浏览器 JS）' : '真浏览器 Chrome CDP 运行态冒烟'}（${e(bs.mode)} · 文本 ${bs.textLength} 字 · 交互控件 ${bs.interactiveCount} · 切页 ${bs.clickedTabs} · JS报错 ${(bs.pageErrors ?? []).length + (bs.consoleErrors ?? []).length}）</span>${tag(bs.ok ? (isStaticFb ? '静态降级' : '真浏览器通过') : '失败')}</div>`)
      }
      if (qr.qaSkippedWarning) {
        gateRows.push(`<div class="todo-row"><span>⚠️</span><span>独立 QA 降级告警：${e(qr.qaSkippedWarning)}</span>${tag('已跳过')}</div>`)
      }
      if (qr.conditionalChecks?.results?.length) {
        for (const cc of qr.conditionalChecks.results) {
          gateRows.push(`<div class="todo-row"><span>${cc.ok ? '✓' : '✗'}</span><span>专项 Check [${e(cc.kind)}]：${e(cc.detail)}</span>${tag(cc.ok ? '通过' : '失败')}</div>`)
        }
      }
      if (qr.stageCheck) {
        gateRows.push(`<div class="todo-row"><span>${qr.stageCheck.ok ? '✓' : '✗'}</span><span>阶段产物核验：${e(qr.stageCheck.detail)}</span>${tag(qr.stageCheck.ok ? '通过' : '失败')}</div>`)
      }
      if (qr.qaEvaluation) {
        const qa = qr.qaEvaluation
        gateRows.push(`<div class="todo-row"><span>${qa.verdict === 'PASS' ? '✓' : '✗'}</span><span>独立 QA 逐条核验（${e(qa.evaluator)} · ${qa.passingCount}/${qa.totalCount} 条款通过）</span>${tag(qa.verdict)}</div>`)
      }
      const gateBlock = gateRows.length ? `<div class="todo-list"><strong>外环质量门禁报告</strong>${gateRows.join('')}</div>` : ''
      const todoBlock = Array.isArray(result.todos) && result.todos.length
        ? `<div class="todo-list">${result.todos.map(t => `<div class="todo-row"><span>${t.status === 'done' ? '✓' : t.status === 'in_progress' ? '▶' : t.status === 'failed' ? '✗' : '○'}</span><span>${e(t.content)}</span>${tag(t.status)}</div>`).join('')}</div>`
        : ''
      const diffBlock = result.diff ? details(`代码改动 Diff${result.diffStat ? ' · ' + result.diffStat.split('\n').at(-1)?.trim() : ''}`, result.diffStat + '\n\n' + result.diff) : ''
      const openWsBtn = result.workspace ? `<button type="button" class="secondary" data-quick-action="openPath" data-id="${e(result.workspace)}">打开工作区目录 ↗</button>` : ''
      const retroBtn = ['failed', 'rejected', 'ready', 'accepted'].includes(result.status) ? button('沉淀为 SKILL.md', 'promoteRetroSkill') : ''
      return openDetail('运行证据',tag(result.status)+small(` ${result.steps_count || 0} 步 · ${(result.tokens_used || 0).toLocaleString()} tok`)+p(result.detail)+small(result.workspace)+`<div class="row">${openWsBtn}${retroBtn}</div>`+
        gateBlock+todoBlock+diffBlock+
        details('生效配置',pretty(result.snapshot))+result.checks.map(x=>details(`${x.command_id} v${x.command_version} · ${x.passed ? '通过' : '失败'}`,x.output)).join('')+
        pre(result.records.map(x=>`[${x.kind}] ${x.body}`).join('\n')))
    }
    case 'approveSpec':
    case 'rejectSpec': {
      const x=row(board.proposals,key)
      return openForm(form==='approveSpec'?'批准该版本方案':'退回该版本方案','decideSpec',
        form==='rejectSpec'?[field('reason','退回原因',area())]:[],{id:key,digest:x.digest,approve:form==='approveSpec'},`提案 v${x.ordinal}\n${x.digest}`)
    }
    case 'approveInterrupt':
    case 'rejectInterrupt': return openForm(form==='approveInterrupt'?'批准插单':'拒绝插单','decideInterrupt',[],{id:key,approve:form==='approveInterrupt'},row(board.interrupts,key)?.reason)
    case 'interrupt': return openForm('提交客诉插单','interrupt',[field('issueId','客诉工单',select(board.issues.filter(x=>x.kind==='complaint').map(x=>[x.id,x.title]))),
      field('reason','人手、排期及恢复影响',area())],{runId:key})
    case 'stop': return openForm('暂停运行','stop',[],{runId:key},'保存进度前需要等进程实际退出。')
    case 'reconcile': return openForm('核查退出','reconcile',[],{id:key},'检查记录的进程组，已退出才可重新派工。')
    case 'acceptRun':
    case 'rejectRun': return openForm(form==='acceptRun'?'确认验收':'退回产物','reviewRun',form==='rejectRun'?[field('reason','退回原因',area())]:[],
      {id:key,approve:form==='acceptRun'},task(run(key)?.task_id)?.title)
    case 'syncReleaseMockConfirm': {
      const mFeats = (board.features ?? []).filter(f => f.status === 'mocked_pass').map(f => `${f.id} ${f.title}`)
      const tip = [
        '检测到当前产物包含尚未替换为真实外部凭据的沙箱 Mock / 本地降级依赖（系统已自动拦截静默同步）：',
        mFeats.length ? `- 带桩通过条款（${mFeats.length} 项）：${mFeats.join('、')}` : '',
        '建议：点击工作台「🔌 数据库 / 环境装配」填入真实 DATABASE_URL 或 API Key 并执行「热重启预览 + 复测转正」即可自动消除带桩债务；若仅同步作本地演示，可在下方提交执行「知情豁免同步」。',
      ].filter(Boolean).join('\n')
      return openForm('⚠️ 确认带沙箱 Mock 债务同步到本地仓库', 'syncRelease', [], { acknowledgeMockDebt: true }, tip)
    }
    case 'infraBindingsModal': {
      const saved = board.infraBindings ?? []
      const suggested = board.suggestedInfraSpecs ?? []
      const savedMap = new Map(saved.map(x => [x.envKey, x]))
      const mergedRows = [...saved]
      for (const s of suggested) {
        if (!savedMap.has(s.envKey)) {
          mergedRows.push({
            envKey: s.envKey,
            category: s.category,
            label: s.label,
            targetEngine: s.targetEngine,
            requiredInProd: s.requiredInProd,
            provisionMode: 'adapter_fallback',
            hasSecret: false,
            maskedPreview: '',
            probeStatus: 'fallback_active',
            probeDetail: `建议示例：${s.exampleValue}`,
            probedAt: null,
          })
        }
      }
      if (mergedRows.length === 0) {
        mergedRows.push({
          envKey: 'DATABASE_URL',
          category: 'database',
          label: '主数据库连接串',
          targetEngine: 'PostgreSQL 16 + pgvector',
          requiredInProd: true,
          provisionMode: 'adapter_fallback',
          hasSecret: false,
          maskedPreview: '',
          probeStatus: 'fallback_active',
          probeDetail: '暂未填写连接串时自动走双模 Adapter 本地降级，生产环境强制 Fail-Fast',
          probedAt: null,
        })
      }
      const probeBadge = row => {
        if (row.probeStatus === 'reachable') return `<span class="infra-probe-pill is-ok">🟢 ${e(row.probeDetail || '连通正常')}</span>`
        if (row.probeStatus === 'unreachable') return `<span class="infra-probe-pill is-err">🔴 ${e(row.probeDetail || '连接不可达')}</span>`
        if (row.probeStatus === 'fallback_active') return `<span class="infra-probe-pill is-warn">🟡 双模本地降级生效中</span>`
        return `<span class="infra-probe-pill">⚪ 待探活测试</span>`
      }
      const cardsHtml = mergedRows.map((row, idx) => `<div class="infra-item-card" data-infra-row="${idx}">
        <div class="infra-item-head">
          <div class="infra-item-title">
            <code>${e(row.envKey)}</code>
            <b>${e(row.label)}</b>
            ${row.targetEngine ? `<span class="hero-meta-chip is-blue">${e(row.targetEngine)}</span>` : ''}
          </div>
          <div class="row">
            ${probeBadge(row)}
            ${savedMap.has(row.envKey) ? `<button type="button" class="secondary" data-quick-action="deleteInfraBinding" data-id="${e(row.envKey)}">移除</button>` : ''}
          </div>
        </div>
        <input type="hidden" data-infra-field="envKey" value="${e(row.envKey)}">
        <input type="hidden" data-infra-field="category" value="${e(row.category)}">
        <input type="hidden" data-infra-field="label" value="${e(row.label)}">
        <input type="hidden" data-infra-field="targetEngine" value="${e(row.targetEngine)}">
        <div class="infra-item-grid">
          <label>
            <span>装配模式（未提供账密请保持双模降级）</span>
            <select data-infra-field="provisionMode">
              <option value="adapter_fallback"${row.provisionMode === 'adapter_fallback' ? ' selected' : ''}>🟡 暂不提供 → 双模 Adapter 本地降级（强制产出生产 DDL &amp; Fail-Fast）</option>
              <option value="real_url"${row.provisionMode === 'real_url' ? ' selected' : ''}>🟢 填入真实连接串 / API Key（AES-256 加密存储 · 运行时注入）</option>
              <option value="local_docker"${row.provisionMode === 'local_docker' ? ' selected' : ''}>🐳 本机 Docker 同构容器（校验宿主机 Docker 与 docker-compose.yml）</option>
            </select>
          </label>
          <label>
            <span>连接串或密钥（${row.hasSecret ? `已加密保存：${e(row.maskedPreview)}，留空保持不变` : '仅在“真实连接串”模式下填写，绝不进入 Agent 提示词或 Git'}）</span>
            <input type="password" data-infra-field="secretValue" autocomplete="off" placeholder="${e(row.category === 'database' ? '例如 postgresql://user:pass@127.0.0.1:5432/app_db' : row.category === 'cache' ? '例如 redis://127.0.0.1:6379/0' : '输入连接 URL 或 sk-... 密钥')}">
          </label>
        </div>
        <div class="infra-item-meta">
          <label class="check-row"><input type="checkbox" data-infra-field="requiredInProd"${row.requiredInProd ? ' checked' : ''}><span>生产环境必填（<code>NODE_ENV=production</code> 缺失此变量时强制 Fail-Fast 拒绝启动，防止生产静默落本地临时文件丢数据）</span></label>
          ${row.hasSecret ? `<label class="check-row"><input type="checkbox" data-infra-field="clearSecret"><span>清除已保存的加密凭据</span></label>` : ''}
        </div>
        ${row.probeDetail ? `<small class="infra-detail-note">最近状态：${e(row.probeDetail)}</small>` : ''}
      </div>`).join('')

      const modalHtml = `<div class="infra-modal-wrap" id="infra-modal-root">
        <div class="lh-qa-callout">
          <strong>🛡️ 基础设施双模契约与零泄密注入机制（P17）</strong>
          <span>1. <b>缺数据库密码不卡开发、不写死单机库</b>：选「双模 Adapter 本地降级」时，本地用嵌入式引擎跑通全流程，同时外环门禁强制校验代码具备 <code>process.env</code> 驱动路由、<code>.env.example</code>、<code>docker-compose.yml</code>、生产 <code>migrations/*.sql</code> 及 <code>NODE_ENV=production</code> 缺参阻断。<br>2. <b>绝对凭据安全 &amp; 随时热插拔转正</b>：真实连接串在宿主机以 AES-256-GCM 加密落盘，仅在外环测试与预览子进程启动时注入环境变量（绝不拼入大模型 Prompt 或写入代码仓）；补填后点击下方「保存 + 热重启预览并复测转正」即可即时切换真库并消除带桩染色。</span>
        </div>
        <div class="infra-card-list">${cardsHtml}</div>
        <details class="cap-add-fold">
          <summary>＋ 新增自定义基础设施环境变量（如 S3_ENDPOINT_URL / SMTP_URL / PAYMENT_WEBHOOK_SECRET）</summary>
          <div class="cap-add-form" id="infra-custom-add">
            <input type="text" data-custom-infra="envKey" placeholder="变量名（如 REDIS_URL）">
            <select data-custom-infra="category">
              <option value="database">主数据库 (database)</option>
              <option value="cache">缓存/队列 (cache)</option>
              <option value="llm">大模型网关 (llm)</option>
              <option value="storage">对象存储 (storage)</option>
              <option value="external_api">第三方商业 API</option>
            </select>
            <input type="text" data-custom-infra="label" placeholder="用途说明（如 Redis 队列）">
            <input type="text" data-custom-infra="targetEngine" placeholder="目标引擎（如 Redis 7）">
            <select data-custom-infra="provisionMode">
              <option value="adapter_fallback">🟡 双模 Adapter 本地降级</option>
              <option value="real_url">🟢 真实连接串 / 密钥</option>
              <option value="local_docker">🐳 本机 Docker 容器</option>
            </select>
            <input type="password" data-custom-infra="secretValue" autocomplete="off" placeholder="连接串或密钥（可选）">
          </div>
        </details>
        <p class="form-error" id="infra-modal-feedback"></p>
        <div class="infra-modal-foot">
          <button type="button" class="ghost" data-infra-submit="save">${dsIcon('save', 14)}<span>保存环境契约</span></button>
          <button type="button" class="secondary" data-infra-submit="probe">${dsIcon('search', 14)}<span>保存并测试探针</span></button>
          <button type="button" class="sm-primary" data-infra-submit="hotbind">${dsIcon('refresh', 14)}<span>保存并热重启复测转正</span></button>
        </div>
      </div>`
      return openDetail('基础设施与环境变量装配（P17 双模契约）', modalHtml, true)
    }
    case 'referenceBlueprintModal': {
      const bp = board.referenceBlueprint ?? null
      const signalMeta = [
        ['modularDomainEngines', '多模块领域解耦引擎 (src/domains/*)'],
        ['statefulGuardsAndLoopBreaker', '前置防幻觉卫兵与连续未决熔断 (P19)'],
        ['optimisticConcurrencyAndIdempotency', '乐观版本锁 (409) 与幂等确认令牌'],
        ['nativeSearchAndScaleCorpus', '原生 FTS5 / 混合检索与规模语料种子'],
        ['costAndQuotaShield', '四层公网成本与配额防刷盾 (P20)'],
        ['multiRoleSandboxAndAuth', '多角色一键沙箱切换与 RBAC 鉴权门'],
        ['generativeRichUiCards', '生成式富业务卡片与链路耗时条 (P21)'],
        ['evalsAndLoadHarness', '离线红线评测集与高并发压测舱'],
      ]
      const bpDetailHtml = bp ? `<div class="plan-mini-box">
        <h4>
          <span>当前已激活标杆基线：<code>${e(bp.repoName)}</code>（评分 <b>${bp.complexityScore}/100</b> · 档位 <code>${e(bp.complexityTier)}</code>）</span>
          <small>共 ${bp.totals?.files || 0} 文件 / ${(bp.totals?.totalLines || 0).toLocaleString()} LOC（后端 ${(bp.totals?.backendLines || 0).toLocaleString()} · 前端 ${(bp.totals?.frontendLines || 0).toLocaleString()} · 路由 ~${bp.totals?.routeCount || 0}）</small>
        </h4>
        <div class="bp-signal-grid">
          ${signalMeta.map(([k, label]) => {
            const hit = Boolean(bp.depthSignals?.[k])
            return `<div class="bp-signal-item"><span>${e(label)}</span><span class="ds-badge ${hit ? 'ds-badge-success' : ''}"><span class="ds-badge-dot"></span>${hit ? '已检出并对齐' : '标准基线'}</span></div>`
          }).join('')}
        </div>
        <p><small>激活知识库模式：<b>${e((bp.matchedPatternCodes ?? []).join(' / '))}</b> · 重度门户拆单预算：<b>${bp.recommendedPlanningBudget?.recommendedSubSlicesPerHeavyPortal || 2} 个模块化子切片</b> · 单文件上限 <b>320 行</b></small></p>
      </div>` : ''

      const modalHtml = `<div class="infra-modal-wrap" id="blueprint-modal-root">
        <div class="lh-qa-callout">
          <strong>标杆工程复杂度定标拆解与资产沉淀（Repo-to-Vault Teardown）</strong>
          <span>输入本地代码仓目录，系统将静态扫描其模块粒度、状态机卫兵、乐观锁、检索索引与富 UI 卡片密度，校准本项目的自适应子切片预算与演进路线图，并将通用模式卡沉淀至 Bench Vault。</span>
        </div>
        <div class="bp-form-grid">
          <label class="ds-field">
            <span class="ds-label">标杆代码仓本地绝对路径</span>
            <input class="ds-input" type="text" id="bp-repo-path" value="${e(bp?.repoPath || '')}" placeholder="/path/to/FDE-Stack">
          </label>
          <label class="ds-field">
            <span class="ds-label">标杆简称（可选）</span>
            <input class="ds-input" type="text" id="bp-repo-label" value="${e(bp?.repoName || '')}" placeholder="如 FDE-Stack v8">
          </label>
        </div>
        <label class="infra-check"><input type="checkbox" id="bp-ingest-vault" checked> <span>同步将提炼出的通用架构/交互模式卡发布沉淀至 Bench Vault 知识库（跨项目永久复用）</span></label>
        ${bpDetailHtml}
        <p class="form-error" id="blueprint-modal-feedback"></p>
        <div class="infra-modal-foot">
          ${bp ? `<button type="button" class="ghost" data-quick-action="clearReferenceRepo">解除当前标杆绑定</button>` : ''}
          <button type="button" class="sm-primary" data-blueprint-submit="analyze">${dsIcon('sparkles', 14)}<span>拆解定标并沉淀至知识库</span></button>
        </div>
      </div>`
      return openDetail('标杆工程复杂度定标与资产沉淀（Planning 2.0）', modalHtml, true)
    }
    case 'enqueueRoleTaskForm': {
      const memOpts = (board.members ?? []).map(m => [m.id, `@${m.name}`])
      const prioOpts = [
        ['1', 'P1 高优协同（默认）'],
        ['0', 'P0 紧急插队置顶（优先领单）'],
        ['2', 'P2 常规排期任务'],
      ]
      return openForm('向指定角色批量派入任务池', 'enqueueRoleTask', [
        field('memberId', '目标成员', select(memOpts)),
        field('priority', '任务池优先级', select(prioOpts)),
        field('prompt', '任务清单（支持每行写 1 条独立任务，同一角色忙时自动进池按序消费）', {
          type: 'area',
          placeholder: '例如：\n1. 核查退款幂等表的唯一索引设计\n2. 梳理 LLM 网关超时降级到规则库的错误码\n3. 输出坐席转人工 SLA 告警阈值建议',
        }),
      ], {}, '提示：即使该成员当前正在执行编码或回复，新派任务也不会报错丢失，而是自动进入他的个人优先级任务池按 P0→P3 排队执行。')
    }
    case 'integration': {
      const candidates = board.runs.filter(x=>x.status==='accepted')
      const commands = board.commands.map(x=>[`${x.repo_id}/${x.id}/${x.version}`,`${x.repo_id} · ${x.id} v${x.version}`])
      return openForm('验证跨工程构建组合','integration',[
        field('runs','运行 ID，一行一个',lines(candidates.map(r=>r.id).join('\n'))),
        field('integrationBinding','登记的联调命令',select(commands)),
      ],{},'命令可以使用 HARNESS_CANDIDATES_JSON 读取候选工程路径，测试目录由本次联调独享。')
    }
    case 'release': {
      const value = board.runs.filter(x=>x.status==='accepted')
      return openForm('申请本地发布包','release',[field('runs','候选运行 ID，一行一个',lines(value.length===1 ? value[0].id : '')),
        field('destination','既有导出目录的绝对路径'),field('notes','发布说明',area()),field('rollback','回滚说明',area())],
        {},value.map(x=>`${task(x.task_id)?.title} · ${x.id}`).join('\n') || '暂无已验收的运行。')
    }
    case 'approveRelease':
    case 'rejectRelease': {
      const x=row(board.releases,key)
      return openForm(form==='approveRelease'?'批准本地导出':'拒绝本地导出','decideRelease',[],
        {id:key,digest:x.digest,approve:form==='approveRelease'},`${x.destination}\n${x.digest}`)
    }
    case 'sourceFile': return openForm('导入本地文本','source',[field('path','资料目录内的绝对路径')],{label:'本地资料',origin:'本地文件'})
    case 'sourcePaste': return openForm('粘贴资料或旧聊天','source',[field('label','标题'),field('origin','出处'),field('body','原文',area())])
    case 'sourceDetails': {
      const x=await api(scoped('source',{id:key}))
      return openDetail(x.label,tag(x.status)+small(' '+x.origin)+pre(x.body)+button('仅供本地','confirmSource',key,'local')+
        button('允许模型使用','confirmSource',key,'model'))
    }
    case 'confirmSource': {
      const x=await api(scoped('source',{id:key}))
      return openForm('确认资料用途','confirmSource',[],{id:key,digest:x.digest,scope:extra},
        extra==='model'?'允许在明确选择该资料的 Run 中发送给模型。': '将该资料保留供本地查阅。')
    }
    case 'meeting': return openForm(extra==='kickoff'?'发起启动会':'发起复盘会','meeting',[
      field('title','会议标题'),field('notes','材料与待决事项',area()),field('triggerId','触发标识',{value:crypto.randomUUID()}),
    ],{kind:extra})
    case 'decideMeeting': {
      const x=row(board.meetings,key)
      return openForm('记录确认的决议','decideMeeting',[
        field('decisionId', x.kind==='kickoff'?'承诺编号':'行动编号', {value:x.kind==='kickoff'?'P-01':'A-01'}),
        field('decisionBody', x.kind==='kickoff'?'首发承诺内容':'改进行动内容', area()),
        ...(x.kind==='kickoff' ? [] : [field('decisionOwner','行动负责人',select(board.members.map(m=>[m.id,m.name]),board.members[0]?.id ?? ''))]),
      ],{id:key},x.notes)
    }
    case 'scenario': return openForm('提交验收场景','scenario',[
      field('commitmentId','关联承诺',optional(select([['','待澄清'],...new Map(board.commitments.map(x=>[x.id,x.id+' · '+x.body]))]))),
      field('body','操作、预期和失败条件',area()),
    ])
    case 'memory':
    case 'editMemory': {
      const x=form==='editMemory'?board.memory.find(x=>x.id===key && x.version===Number(extra)):null
      const kind=x?.kind ?? extra
      return openForm('提交项目经验候选','memory',[
        field('title','名称',{value:x?.title}),field('body','内容和适用范围',area(x?.body)),
        field('sourceId','来源 ID',optional({value:x?.source_id})),
        ...(kind==='skill'?[field('authorId','提出者',select(board.members.map(x=>[x.id,x.name]),x?.author_id))]:[]),
      ],{kind,...(x ? {id:x.id} : {})})
    }
    case 'trial': return openForm('登记独立复跑','trial',[
      field('runId','不同负责人完成的运行',select(board.runs.filter(x=>['accepted','failed','rejected'].includes(x.status)).map(x=>[x.id,task(x.task_id)?.title+' · '+memberName(x.member_id)]))),
      field('sample','使用的样本及与原样本区别',area()),
    ],{id:key,version:Number(extra)})
    case 'publish':
    case 'retire': return openForm(form==='publish'?'发布版本':'停用版本','publish',[],{id:key,version:Number(extra),retire:form==='retire'})
    case 'seen': return perform('seen',{cursor:Number(key)})
  }
}

async function perform(action,args,commandId=crypto.randomUUID()) {
  const projectId=args.projectId ?? selected
  const submittedRoom=roomKey()
  const submissionGeneration=generation
  const result=await api('/api/action',{action,projectId,commandId,args})
  if(action==='post'||action==='companyMessage')sessionStorage.removeItem('draft:'+submittedRoom)
  if(submittedRoom!==roomKey() && submissionGeneration!==generation)return result
  if(action==='studioCreate')await changeRoute('company',result.id)
  else if (action==='companyIssue') await navigate('flow',result.projectId)
  else await refresh()
  return result
}

document.addEventListener('click',async event => {
  const clickedMore = event.target.closest?.('details.dsh-more-menu')
  document.querySelectorAll('details.dsh-more-menu[open]').forEach(el => {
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
  const button = event.target.closest('button')
  if (!button) return
  try {
    if (button.dataset.action === 'close') return dialog.close()
    if (button.dataset.toggleSidebar) {
      const root = byId('studio-messenger')
      if (root) {
        const collapsed = root.classList.toggle('is-sidebar-collapsed')
        try { localStorage.setItem('bench_sidebar_collapsed', collapsed ? '1' : '0') } catch {}
      }
      return
    }
    const data=button.dataset
    if(data.pane)return setPane(data.pane)
    if(data.studio)return await changeRoute(sessionStorage.getItem(routeKey(data.studio))||'company',data.studio)
    if(data.configStudio)return await changeRoute('roles',data.configStudio)
    if(data.targetStudio)return await changeRoute('project/'+data.targetProject+'/approvals',data.targetStudio)
    if(data.person)return await changeRoute('member/'+data.person+'/'+(data.memberTab||'dm'))
    if(data.hit){
      await changeRoute(data.hit)
      if(data.hitForm)await actionForm(data.hitForm,data.id,'')
      return
    }
    if (data.step1Sub) {
      activeStep1Sub = data.step1Sub
      if (data.planStage !== undefined) activePlanStage = Number(data.planStage)
      render()
      return
    }
    if (data.step3Sub) {
      activeStep3Sub = data.step3Sub
      if (data.planStage !== undefined) activePlanStage = Number(data.planStage)
      render()
      return
    }
    if (data.sliceMode) {
      buildSliceMode = data.sliceMode
      render()
      return
    }
    if (data.toggleRealOnly) {
      enforceRealLLM = !enforceRealLLM
      announce(enforceRealLLM ? '🛡️ 已开启「强制真实调用」保护：自动拦截任何本地回环 / Mock 测试端点' : '已关闭「强制真实调用」限制')
      render()
      return
    }
    if (data.archView) {
      archViewMode = data.archView
      render()
      return
    }
    if (data.archPath) {
      archPathFilter = archPathFilter === data.archPath ? null : data.archPath
      archFaultNodeId = null
      render()
      return
    }
    if (data.archToggle) {
      if (data.archToggle === 'latency') archShowLatency = !archShowLatency
      else if (data.archToggle === 'diff') archShowDiff = !archShowDiff
      render()
      return
    }
    if (data.archFault !== undefined) {
      archFaultNodeId = data.archFault || null
      if (archFaultNodeId) archPathFilter = null
      render()
      return
    }
    if (data.archSelect !== undefined) {
      archSelectedNodeId = data.archSelect || null
      render()
      return
    }
    if (data.archReset) {
      archPathFilter = null
      archSelectedNodeId = null
      archFaultNodeId = null
      archShowDiff = false
      render()
      return
    }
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
        announce(`⬇️ 已导出高清矢量架构图：${slug}-architecture-flow.svg`)
        return
      }
      if (fmt === 'mermaid') {
        const fs = ctx.flowSpec || {}
        const qMap = new Map((ctx.questions || []).map(q => [q.key, q]))
        const lines = ['flowchart TB']
        for (const lane of (fs.lanes || [])) {
          lines.push(`  subgraph ${lane.id}["${String(lane.name || lane.id).replace(/"/g, "'")}"]`)
          for (const n of (fs.nodes || []).filter(x => x.lane === lane.id)) {
            const q = n.linkedQuestion ? qMap.get(n.linkedQuestion) : null
            const picked = q ? ((q.options || []).find(o => o.value === ctx.answers?.[q.key]) || (q.options || []).find(o => o.recommended) || q.options?.[0]) : null
            const lbl = `${n.title}${picked?.stackTag ? `<br/>⚡ ${picked.stackTag}` : ''}${n.latencyMs ? `<br/>⏱ ${n.latencyMs}ms` : ''}`.replace(/"/g, "'")
            lines.push(`    ${n.id}["${lbl}"]`)
          }
          lines.push('  end')
        }
        for (const ed of (fs.edges || [])) {
          const arrow = (ed.kind === 'fallback' || ed.kind === 'async') ? '-.->' : '-->'
          const lbl = ed.label ? `|"${String(ed.label).replace(/"/g, "'")}"|` : ''
          lines.push(`  ${ed.from} ${arrow}${lbl} ${ed.to}`)
        }
        const mmd = lines.join('\n')
        try {
          await navigator.clipboard.writeText(mmd)
          announce('📋 已复制 Mermaid 架构流程图代码到剪贴板！')
        } catch {
          triggerDownload(`${slug}-architecture-flow.mmd`, mmd, 'text/plain;charset=utf-8')
          announce(`⬇️ 已下载 Mermaid 源码：${slug}-architecture-flow.mmd`)
        }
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
        announce(`⬇️ 已导出机器可读架构契约：${slug}-architecture-spec.json`)
        return
      }
    }
    if (button.dataset.gateMode) {
      const gm = button.dataset.gateMode
      await perform('setGateMode', { gateMode: gm })
      const lbls = {
        step_by_step: '⏸ 逐阶段必停（做到一个阶段就停止）',
        milestone: '🛡️ 里程碑停点',
        standard: '📐 仅架构停点',
        fast: '⚡ 全自动连跑',
      }
      announce(`已切换阶段停点策略为：${lbls[gm] || gm}`)
      return
    }
    if (data.scrollTarget) {
      const el = byId(data.scrollTarget)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    if (data.planStage !== undefined) {
      activePlanStage = Number(data.planStage)
      render()
      return
    }
    if (button.dataset.page) {
      const target=button.dataset.page
      return await navigate(target,Object.hasOwn(workspacePages,target)?'':selected)
    }
    if (button.dataset.quickAction) {
      const qa = button.dataset.quickAction
      if (qa === 'startPreview') {
        announce('正在启动本地验收预览…')
        const res = await perform('startPreview', {})
        announce(res.url ? `本地验收预览已就绪：${res.url}` : '预览已启动')
        return
      }
      if (qa === 'stopPreview') {
        await perform('stopPreview', {})
        announce('已停止本地验收预览')
        return
      }
      if (qa === 'syncRelease') {
        const res = await perform('syncRelease', {})
        announce('已同步到本地仓库：' + (res.synced ?? []).map(s => `${s.repoId}@${s.branch}`).join('、'))
        return
      }
      if (qa === 'prioritizePoolTask') {
        await perform('prioritizePoolTask', { id: data.id, priority: 0 })
        announce('🔥 已将该任务提升至 P0 置顶插队，空闲槽位释放后第一时间优先执行！')
        return
      }
      if (qa === 'cancelPoolTask') {
        await perform('cancelPoolTask', { id: data.id })
        announce('✕ 已从角色任务池取消该排队任务')
        return
      }
      if (qa === 'approveAndDispatch') {
        const res = await perform('approveAndDispatch', { id: data.id, digest: data.extra })
        announce(`已批准方案并自动派发 ${(res.scheduledRuns ?? []).length} 个执行任务`)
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
        announce(res.sliceMode === 'vertical_story'
          ? `🚀 已挂载设计资产并生成 03-tasks.md，按全栈垂直用户故事（停点策略：${activeGateMode}）启动流水线！`
          : res.sliceMode === 'arch_topology'
          ? `🚀 已核验真实模型网关，按 Step 3 架构图拓扑拆解并启动长程开发流水线！`
          : `🚀 已核验真实模型网关，启动紧凑长程开发流水线（M1→M2→M3）！`)
        return
      }
      if (qa === 'resumeFromCheckpoint') {
        const res = await perform('resumeFromCheckpoint', { id: data.id })
        announce(`▶️ 已从 Git 检查点 ${(res.checkpoint || '').slice(0, 10)} 无损恢复续跑（第 ${res.attempt} 轮），前序已落盘代码 100% 保留！`)
        return
      }
      if (qa === 'syncInfraManifest') {
        const res = await perform('syncInfraManifest', {})
        announce(`🔌 已从架构决策生成 ${(res.bindings ?? []).length} 项双模基础设施环境契约（默认本地降级 + 生产 Fail-Fast）`)
        return
      }
      if (qa === 'deleteInfraBinding') {
        await perform('deleteInfraBinding', { envKey: data.id })
        await actionForm('infraBindingsModal', '', '')
        announce(`已移除环境变量契约 ${data.id}`)
        return
      }
      if (qa === 'probeInfraBindings') {
        announce('🔍 正在对已登记基础设施执行 TCP / HTTP / Docker 连通性探活…')
        const res = await perform('probeInfraBindings', {})
        const reach = (res.bindings ?? []).filter(b => b.probeStatus === 'reachable').length
        const fb = (res.bindings ?? []).filter(b => b.probeStatus === 'fallback_active').length
        const bad = (res.bindings ?? []).filter(b => b.probeStatus === 'unreachable').length
        announce(`🔍 探活完成：🟢 连通 ${reach} 项 · 🟡 双模降级 ${fb} 项${bad ? ` · 🔴 不可达 ${bad} 项` : ''}`)
        return
      }
      if (qa === 'hotBindAndReverifyInfra') {
        announce('⚡ 正在注入环境变量热重启预览，并复跑契约测试核验转正…')
        const res = await perform('hotBindAndReverifyInfra', {})
        const prom = (res.promotedFeatures ?? []).length
        announce(`⚡ 环境热绑定完成：${res.preview?.running ? `预览已就绪 (${res.preview.url})` : '候选已校验'} · 契约复测 ${res.checksOk ? '✓ 通过' : '⚠️ 未通过'}${prom ? ` · 🎉 已自动将 ${prom} 项带桩条款转正为 passing！` : ''}`)
        return
      }
      if (qa === 'planProjectWaves') {
        const res = await perform('planProjectWaves', {})
        announce(`🌊 已生成 ${(res.waves ?? []).length} 波次渐进演进路线图（当前 Wave ${res.currentWave}${res.nextLaunchableWave ? `，可随时启动 Wave ${res.nextLaunchableWave}` : ''}）`)
        return
      }
      if (qa === 'launchNextWave') {
        const targetW = data.id ? Number(data.id) : undefined
        const activeGateMode = board?.pipelines?.[0]?.gate_mode || 'fast'
        const res = await perform('launchNextWave', { ...(targetW ? { waveNumber: targetW } : {}), gateMode: activeGateMode })
        await navigate('runs', selected)
        announce(`🌊 已启动 ${res.waveTitle}！物理锁定前序 ${(res.lockedPriorTestFiles ?? []).length} 套回归测试，新增 ${(res.addedFeatures ?? []).length} 条深水区条款，派发 ${(res.createdTasks ?? []).length} 个阶段。`)
        return
      }
      if (qa === 'clearReferenceRepo') {
        await perform('clearReferenceRepo', {})
        byId('dialog')?.close()
        announce('已解除当前项目的标杆代码仓定标绑定')
        return
      }
      if (qa === 'quickApproveStageGate') {
        const res = await perform('approveStageGate', { runId: data.id, approve: true, note: '已预览确认本阶段效果通过' })
        const nextCount = (res.scheduled ?? []).length
        announce(nextCount > 0
          ? `✅ 本阶段已拍板通过，已解锁并启动下一阶段（${nextCount} 个任务）！`
          : `🎉 本阶段已拍板通过，全部里程碑已完成（可随时预览或同步到本地 Git 仓库）！`)
        return
      }
      if (qa === 'alignReviews') {
        const res = await perform('alignReviews', { id: data.id, autoRevise: false })
        announce(`已邀请 ${res.toMemberName || '产品经理'} 在项目群里 @评审同事 当面对齐方案…`)
        return
      }
      if (qa === 'approvePlanOnly') {
        await perform('decideSpec', { id: data.id, digest: data.extra, approve: true })
        activePlanStage = 3
        announce('✅ 产品定盘已批准锁定！已解锁 Stage 3 架构定标。')
        return
      }
      if (qa === 'deleteSource') {
        await perform('deleteSource', { id: data.id })
        announce('已从项目资料库移除该资料')
        return
      }
      if (qa === 'viewSource') {
        const doc = await api(`/api/source?project=${encodeURIComponent(selected)}&id=${encodeURIComponent(data.id)}`)
        openDetail(`📎 ${doc.label || '项目资料'}`, `${small(`${doc.origin || ''} · ${status(doc.status)}`)}${renderMarkdownDoc(String(doc.body || ''), { withToc: true })}`, true)
        return
      }
      if (qa === 'startClarification') {
        await perform('startClarification', {})
        activePlanStage = 1
        announce('🧭 已唤醒 Maya 结合项目资料生成 Gate 0 多维需求澄清单，约 10–15 秒就绪…')
        return
      }
      if (qa === 'submitClarifyRecommended') {
        const res = await perform('submitClarification', { id: data.id, useRecommended: true, startPlan: true })
        activePlanStage = 2
        announce(`⚡ 已全部按推荐默认拍板 ${(res.confirmedFacts ?? []).length} 项事实，Maya 正在 Stage 2 生成 6 章节活体 PRD…`)
        return
      }
      if (qa === 'runInteractionDesign') {
        const res = await perform('runInteractionDesign', {})
        announce(`🎨 已唤醒 ${res.designerName || 'Sora'} 细化三端交互细节（含语音输入、点赞/点踩闭环、事务弹窗、运营后台）并生成可试玩原型…`)
        return
      }
      if (qa === 'discoverCapabilities') {
        await perform('discoverCapabilities', {})
        activePlanStage = 1
        announce('🧭 已启动五维领域功能全景发现（P12/P13），约 15–25 秒自动摊开全量功能清单…')
        return
      }
      if (qa === 'deepDiveCap') {
        const focus = data.extra || ''
        await perform('discoverCapabilities', { focus })
        activePlanStage = 1
        announce(`🔍 正在针对「${focus.slice(0, 26)}…」专项对抗深挖遗漏功能，约 15 秒完成…`)
        return
      }
      if (qa === 'runProductReview') {
        const res = await perform('runProductReview', {})
        announce(`🎯 已召入 ${(res.specialists ?? []).join('、')} 发起 Gate 1 产品评审，完成后 Maya 将输出 V1 范围拍板！`)
        return
      }
      if (qa === 'recomposeArchitectureTeam') {
        const res = await perform('recomposeArchitectureTeam', {})
        activePlanStage = 3
        const names = (res.specialists ?? []).map(s => `${s.code} ${s.name}`).join('、')
        announce(`🔄 已按 Stage 1 全部 V1 能力重新编组 ${(res.specialists ?? []).length} 位架构专家：${names}`)
        return
      }
      if (qa === 'runRedTeamReview') {
        const res = await perform('runRedTeamReview', { targetKind: 'architecture' })
        activePlanStage = 3
        announce(`⚔️ 已召入 ${(res.specialists ?? []).join('、')} 发起架构红队压测，随后 Ethan 将自动输出 8 章架构定稿与 5 层全景图！`)
        return
      }
      if (qa === 'startPipeline') {
        await perform('startPipeline', {})
        announce('已启动自动规划流程')
        return
      }
      if (qa === 'companyFetchModels') {
        announce('正在从模型网关拉取并分级模型目录…')
        const res = await perform('companyFetchModels', { id: data.id })
        announce(`已同步 ${(res.catalog ?? []).length} 个可用模型并完成 L3/L2/L1 分级`)
        return
      }
      if (qa === 'companyAutoBindRoles') {
        const res = await perform('companyAutoBindRoles', { id: data.id })
        const summary = (res.bindings ?? []).map(b => `${b.roleId}→${b.model}(${b.tier})`).join('，')
        announce(`已按推荐等级智能分配岗位：${summary}`)
        return
      }
      if (qa === 'companyBenchmarkModels') {
        announce('正在向网关发起微型工具与思考探针校准（约 5–15 秒）…')
        const res = await perform('companyBenchmarkModels', { id: data.id })
        const entries = Object.entries(res.tested ?? {})
        const summary = entries.map(([id, b]) => `${id}: ${b.ok ? `${(b.ttftMs/1000).toFixed(1)}s ${b.supportsTools ? '工具✓' : '无工具'} ${b.supportsReasoning ? '思考✓' : '无思考'}` : '失败'}`).join('；')
        announce(`实测校准完成：${summary}`)
        return
      }
      if (qa === 'companyProbeMCP') {
        announce('正在握手探测 MCP 工具…')
        const res = await perform('companyProbeMCP', { id: data.id })
        announce(`已发现 ${(res.tools ?? []).length} 个 MCP 工具`)
        return
      }
      if (qa === 'companyDeleteMCPServer') {
        await perform('companyDeleteMCPServer', { id: data.id })
        announce('已移除 MCP 服务')
        return
      }
      if (qa === 'companyDeleteEmployeeMemory') {
        await perform('companyDeleteEmployeeMemory', { id: data.id })
        announce('已移除该条个人记忆')
        return
      }
      if (qa === 'companyConfirmEmployeeMemory') {
        await perform('companyConfirmEmployeeMemory', { id: data.id })
        announce('已确认采纳为该员工跨项目长期记忆')
        return
      }
      if (qa === 'companyPromoteMemoryToOwner') {
        const res = await perform('companyPromoteMemoryToOwner', { id: data.id })
        announce(`已升格为老板全局偏好「${res.title || ''}」，全员自动同步生效`)
        return
      }
      if (qa === 'companyDeleteOwnerPreference') {
        await perform('companyDeleteOwnerPreference', { id: data.id })
        announce('已移除该条老板全局偏好')
        return
      }
      if (qa === 'companyEmployeeAutonomy') {
        const res = await perform('companyEmployeeAutonomy', { employeeId: data.id, autonomyLevel: data.extra })
        const lbls = { intern: 'L1 实习生（仅建议）', partner: 'L2 正式搭档（平衡自主）', principal: 'L3 核心骨干（高度自主）' }
        announce(`已切换信任等级为「${lbls[res.autonomyLevel] || res.autonomyLevel}」`)
        return
      }
      if (qa === 'companyEmployeeWebAccess') {
        const allow = data.extra === '1'
        await perform('companyEmployeeAutonomy', { employeeId: data.id, webAccess: allow })
        announce(allow ? '已为该员工开启联网检索权限' : '已为该员工关闭联网权限（进入离线模式）')
        return
      }
      if (qa === 'companyDeleteEmployeeKnowledge') {
        await perform('companyDeleteEmployeeKnowledge', { id: data.id })
        announce('已删除该篇专属知识库文档')
        return
      }
      if (qa === 'companyRunProactiveJob') {
        await perform('companyRunProactiveJob', { id: data.id })
        announce('已触发主动巡检，员工正在后台检查并准备汇报…')
        return
      }
      if (qa === 'companyDeleteProactiveJob') {
        await perform('companyDeleteProactiveJob', { id: data.id })
        announce('已删除该主动巡检任务')
        return
      }
      if (qa === 'openPath') {
        await perform('companyOpenPath', { path: data.id })
        announce(`已打开本地路径：${data.id}`)
        return
      }
      if (qa === 'deleteFeature') {
        await perform('deleteFeature', { id: data.id, issueId: data.extra || undefined })
        if (dialog.open) dialog.close()
        announce(`已删除条款 ${data.id}`)
        return
      }
    }
    if (button.dataset.infraSubmit) {
      const mode = button.dataset.infraSubmit
      const root = byId('infra-modal-root')
      const fbBox = byId('infra-modal-feedback')
      if (!root) return
      button.disabled = true
      if (fbBox) fbBox.textContent = mode === 'hotbind' ? '⚡ 正在加密保存、探活并热重启预览 + 复跑契约测试…' : mode === 'probe' ? '🔍 正在加密保存并执行 TCP/HTTP 连通性探针…' : '💾 正在保存环境契约…'
      try {
        const items = []
        root.querySelectorAll('[data-infra-row]').forEach(card => {
          const getVal = name => card.querySelector(`[data-infra-field="${name}"]`)?.value ?? ''
          const getChk = name => Boolean(card.querySelector(`[data-infra-field="${name}"]`)?.checked)
          const envKey = getVal('envKey').trim().toUpperCase()
          if (!envKey) return
          const secretValue = getVal('secretValue').trim()
          items.push({
            envKey,
            category: getVal('category') || 'database',
            label: getVal('label') || envKey,
            targetEngine: getVal('targetEngine') || '',
            provisionMode: getVal('provisionMode') || 'adapter_fallback',
            requiredInProd: getChk('requiredInProd'),
            clearSecret: getChk('clearSecret'),
            ...(secretValue ? { secretValue } : {}),
          })
        })
        const customBox = byId('infra-custom-add')
        if (customBox) {
          const cVal = name => customBox.querySelector(`[data-custom-infra="${name}"]`)?.value?.trim() ?? ''
          const cKey = cVal('envKey').toUpperCase()
          if (cKey) {
            const cSec = cVal('secretValue')
            items.push({
              envKey: cKey,
              category: cVal('category') || 'external_api',
              label: cVal('label') || cKey,
              targetEngine: cVal('targetEngine') || '',
              provisionMode: cVal('provisionMode') || 'adapter_fallback',
              requiredInProd: cVal('category') === 'database',
              ...(cSec ? { secretValue: cSec } : {}),
            })
          }
        }
        if (mode === 'save') {
          const res = await perform('saveInfraBindings', { items })
          await actionForm('infraBindingsModal', '', '')
          announce(`💾 已加密保存 ${(res.bindings ?? []).length} 项基础设施与环境变量契约`)
        } else if (mode === 'probe') {
          const res = await perform('probeInfraBindings', { items })
          await actionForm('infraBindingsModal', '', '')
          const reach = (res.bindings ?? []).filter(b => b.probeStatus === 'reachable').length
          const fb = (res.bindings ?? []).filter(b => b.probeStatus === 'fallback_active').length
          const bad = (res.bindings ?? []).filter(b => b.probeStatus === 'unreachable').length
          announce(`🔍 连通性探活完成：🟢 连通 ${reach} 项 · 🟡 双模降级 ${fb} 项${bad ? ` · 🔴 不可达 ${bad} 项` : ''}`)
        } else if (mode === 'hotbind') {
          const res = await perform('hotBindAndReverifyInfra', { items })
          await actionForm('infraBindingsModal', '', '')
          const prom = (res.promotedFeatures ?? []).length
          announce(`⚡ 热绑定复测完成：${res.preview?.running ? `预览已就绪 (${res.preview.url})` : '候选已复验'} · 契约测试 ${res.checksOk ? '✓ 通过' : '⚠️ 未通过'}${prom ? ` · 🎉 已将 ${prom} 项带桩条款转正为 passing！` : ''}`)
        }
      } catch (err) {
        if (fbBox) fbBox.textContent = err.message || String(err)
        else announce(err.message || String(err))
      } finally {
        button.disabled = false
      }
      return
    }
    if (button.dataset.blueprintSubmit) {
      const pathInput = byId('bp-repo-path')
      const labelInput = byId('bp-repo-label')
      const vaultChk = byId('bp-ingest-vault')
      const fbBox = byId('blueprint-modal-feedback')
      const repoPath = pathInput?.value?.trim() ?? ''
      if (!repoPath) {
        if (fbBox) fbBox.textContent = '请先填写本地标杆工程目录绝对路径'
        return
      }
      button.disabled = true
      if (fbBox) fbBox.textContent = '正在扫描标杆工程模块拓扑与深水区卫兵信号…'
      try {
        const res = await perform('analyzeReferenceRepo', {
          repoPath,
          ...(labelInput?.value?.trim() ? { repoLabel: labelInput.value.trim() } : {}),
          ingestToVault: Boolean(vaultChk?.checked),
        })
        await actionForm('referenceBlueprintModal', '', '')
        const bp = res.blueprint
        const errs = Array.isArray(res.vaultErrors) ? res.vaultErrors : []
        const vaultMsg = errs.length
          ? `；Bench Vault 沉淀告警：${errs[0]}`
          : res.vaultIngestedCount
          ? `，已向 Bench Vault 沉淀 ${res.vaultIngestedCount} 张通用模式卡`
          : ''
        const nextFb = byId('blueprint-modal-feedback')
        if (errs.length && nextFb) nextFb.textContent = `已完成拆解，但 Bench Vault 沉淀失败：${errs.join('；')}`
        announce(`已完成 ${bp.repoName} 定标拆解（${bp.complexityTier} · ${bp.totals.totalLines.toLocaleString()} LOC）${vaultMsg}`)
      } catch (err) {
        if (fbBox) fbBox.textContent = err.message || String(err)
        else announce(err.message || String(err))
      } finally {
        button.disabled = false
      }
      return
    }
    if (button.dataset.openPrototype) {
      return openPrototypeModal(button.dataset.openPrototype, button.dataset.extra || '交互原型')
    }
    if (button.dataset.capId && button.dataset.capTier) {
      await perform('updateCapabilityTier', { capabilityId: button.dataset.capId, tier: button.dataset.capTier })
      const lbl = button.dataset.capTier === 'v1_must' ? 'V1 必做' : button.dataset.capTier === 'v2' ? 'V2 延后' : '不做'
      announce(`已更新能力分层 → ${lbl}`)
      return
    }
    if (button.dataset.protoReload) {
      const frame = dialog.querySelector('.proto-frame')
      if (frame) {
        const base = button.dataset.protoReload
        frame.src = base + (base.includes('?') ? '&' : '?') + '_r=' + Date.now()
      }
      return
    }
    if (button.dataset.protoViewport) {
      const mode = button.dataset.protoViewport
      const stage = dialog.querySelector('[data-proto-stage]')
      if (stage) stage.classList.toggle('is-mobile', mode === 'mobile')
      dialog.querySelectorAll('[data-proto-viewport]').forEach(btn => {
        const on = btn.dataset.protoViewport === mode
        btn.classList.toggle('is-active', on)
        btn.classList.toggle('secondary', !on)
      })
      return
    }
    if (button.dataset.chatAction) {
      const ca = button.dataset.chatAction
      let payload = {}
      try { payload = button.dataset.chatPayload ? JSON.parse(button.dataset.chatPayload) : {} } catch { /* ignore */ }
      if (ca === 'open_prototype' && payload.id) return openPrototypeModal(payload.id, payload.title || '交互原型')
      if (ca === 'open_project' && payload.projectId) return await navigate('chat', payload.projectId)
      if (ca === 'open_approvals') return await navigate('approvals', selected)
      if (ca === 'open_prd') return await actionForm('viewArtifact', '01-prd', '')
      if (ca === 'revise_proposal') {
        const pendingProp = (board?.proposals ?? []).find(pr => pr.status === 'pending')
        if (pendingProp) return await actionForm('reviseProposalForm', pendingProp.id, '')
        return await navigate('approvals', selected)
      }
      if (ca === 'start_pipeline') { await perform('startPipeline', {}); announce('已启动自动规划流水线'); return }
      if (ca === 'start_preview') {
        announce('正在启动本地验收预览…')
        const res = await perform('startPreview', {})
        announce(res.url ? `预览已启动：${res.url}` : '预览已启动')
        return
      }
      if (ca === 'sync_release') {
        const res = await perform('syncRelease', {})
        announce('已同步到本地仓库：' + (res.synced ?? []).map(s => `${s.repoId}@${s.branch}`).join('、'))
        return
      }
    }
    if (button.dataset.dmPrompt) {
      const box = byId('compose')
      if (box) {
        box.value = button.dataset.dmPrompt
        box.focus()
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }
      return
    }
    if (button.dataset.tocTarget) {
      const target = byId(button.dataset.tocTarget)
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    if (button.dataset.diagramTab) {
      const boardEl = button.closest('[data-diagram-board]')
      if (boardEl) {
        const wanted = button.dataset.diagramTab
        boardEl.querySelectorAll('[data-diagram-tab]').forEach(btn => {
          const on = btn.dataset.diagramTab === wanted
          btn.classList.toggle('is-active', on)
          btn.setAttribute('aria-selected', on ? 'true' : 'false')
        })
        boardEl.querySelectorAll('[data-diagram-pane]').forEach(pane => {
          pane.hidden = pane.dataset.diagramPane !== wanted
        })
      }
      return
    }
    if (button.dataset.mcpPreset) {
      const form = button.closest('form')
      const npxTool = (office?.osInfo?.tools ?? []).find(t => t.name === 'npx' && t.available)
      const npxPath = npxTool?.path || '/opt/homebrew/bin/npx'
      const presets = {
        tavily: { name: 'Tavily 联网搜索 MCP', command: npxPath, args: '-y\ntavily-mcp@latest', envKeys: 'TAVILY_API_KEY' },
        brave: { name: 'Brave 联网搜索 MCP', command: npxPath, args: '-y\n@modelcontextprotocol/server-brave-search', envKeys: 'BRAVE_API_KEY' },
        context7: { name: 'Context7 文档检索 MCP', command: npxPath, args: '-y\n@upstash/context7-mcp@latest', envKeys: '' },
        playwright: { name: 'Playwright 浏览器操作 MCP', command: npxPath, args: '-y\n@playwright/mcp@latest', envKeys: '' },
      }
      const p = presets[button.dataset.mcpPreset]
      if (form && p) {
        if (form.elements.name) form.elements.name.value = p.name
        if (form.elements.command) form.elements.command.value = p.command
        if (form.elements.args) form.elements.args.value = p.args
        if (form.elements.envKeys) form.elements.envKeys.value = p.envKeys
      }
      return
    }
    if (button.dataset.project) return await navigate('flow',button.dataset.project)
    if (button.dataset.action === 'refresh') return await refresh()
    if (button.dataset.form) return await actionForm(button.dataset.form,button.dataset.id,button.dataset.extra)
  } catch (error) { announce(error.message) }
})

window.addEventListener('hashchange',()=>{
  if (dialog.open) dialog.close()
  query=''
  readRoute()
  refresh().catch(error=>announce(error.message))
})

document.addEventListener('change',event=>{
  const input=event.target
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
  if (input.closest('.composer') && input.name==='kind') {
    const title=input.form.elements.title
    title.hidden=input.value==='note'
    title.required=input.value!=='note'
  }
})

document.addEventListener('submit',async event=>{
  const form=event.target
  if (!form.dataset.submit) return
  event.preventDefault()
  const button=form.querySelector('[type=submit],button:not([type])')
  if (button) button.disabled=true
  const errorBox=form.querySelector('.form-error')
  if (errorBox) errorBox.textContent=''
  try {
    const action=form.dataset.submit
    if (action === 'runProductResearch') {
      const fd = new FormData(form)
      const focus = String(fd.get('focus') ?? '').trim()
      await perform('runProductResearch', { focus })
      activePlanStage = 0
      announce('🔎 已唤醒 Maya 执行 Stage 0 行业与竞品调研（同步生成 5 维能力清单），完成后自动收录进资料库…')
      await refresh()
      return
    }
    if (action === 'discoverCapabilities') {
      const fd = new FormData(form)
      const focus = String(fd.get('focus') ?? '').trim()
      await perform('discoverCapabilities', { focus })
      activePlanStage = 1
      form.reset()
      announce(focus ? `🔍 已启动专项对抗深挖「${focus.slice(0, 28)}」…` : '🧭 已启动五维领域功能全景发现…')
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
      activePlanStage = 1
      form.reset()
      announce('✓ 已将自定义能力加入 V1 必做硬清单')
      await refresh()
      return
    }
    if (action === 'startArchClarification') {
      const fd = new FormData(form)
      const focus = String(fd.get('focus') ?? '').trim()
      await perform('startArchClarification', { focus })
      activePlanStage = 3
      activeStep3Sub = 'clarify'
      announce('🧭 Ethan 正在按本项目 PRD 动态生成「通用底座 + 领域分叉」选型题与 4 层架构总流程图…')
      await refresh()
      return
    }
    if (action === 'submitArchClarification') {
      const fd = new FormData(form)
      const answers = {}
      for (const [k, v] of fd.entries()) {
        if (k.startsWith('arch_')) answers[k.slice(5)] = String(v)
      }
      const customNotes = String(fd.get('customNotes') ?? '').trim()
      const regen = event.submitter?.dataset?.archRegen === '1'
      await perform('submitArchClarification', {
        id: form.dataset.archClarifyId,
        answers,
        customNotes,
        regenerate: regen,
      })
      activePlanStage = 3
      activeStep3Sub = regen ? 'deliverables' : 'flow'
      announce(regen
        ? '🚀 已锁定本项目架构选型，Ethan 正在重生成 8 章架构文档与四视图蓝图…'
        : '✅ 已锁定本项目架构选型，通用总流程图与影响矩阵已实时联动更新！')
      await refresh()
      return
    }
    if (action === 'saveArchitectureChoices') {
      const fd = new FormData(form)
      const choices = {}
      for (const [k, v] of fd.entries()) {
        if (k.startsWith('arch_')) choices[k.slice(5)] = String(v)
      }
      const regen = event.submitter?.dataset?.archRegen === '1'
      await perform('saveArchitectureChoices', { choices, regenerate: regen })
      activePlanStage = 3
      activeStep3Sub = regen ? 'deliverables' : 'flow'
      announce(regen
        ? '🚀 已锁定架构选型，Ethan 正在按您的选型重生成 8 章文档与四视图蓝图…'
        : '✅ 已锁定架构选型，架构总流程图与影响矩阵已同步更新！')
      await refresh()
      return
    }
    if (action === 'addBriefSource') {
      const fd = new FormData(form)
      const category = String(fd.get('category') ?? 'business')
      const label = String(fd.get('label') ?? '').trim()
      const body = String(fd.get('body') ?? '').trim()
      await perform('addBriefSource', { category, label, body })
      form.reset()
      announce(`✅ 已收录「${label}」并授权给 AI 团队，后续澄清与 PRD 将自动消化这份资料`)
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
      const customNotes = String(fd.get('customNotes') ?? '').trim()
      const res = await perform('submitClarification', { id: form.dataset.clarifyId, answers, customNotes, startPlan: true })
      activePlanStage = 2
      announce(`✅ Gate 0 澄清已锁定 ${(res.confirmedFacts ?? []).length} 项硬事实${res.syncedScale ? `（规模：${String(res.syncedScale).toUpperCase()}）` : ''}，已切到 Stage 2，Maya 正在编制 6 章节活体 PRD…`)
      await refresh()
      return
    }
    if (action === 'savePrdChoices') {
      const fd = new FormData(form)
      const answers = {}
      const assumpTextMap = new Map()
      const assumpOkSet = new Set()
      for (const [k, v] of fd.entries()) {
        if (k.startsWith('ans:')) answers[k.slice(4)] = String(v)
        else if (k.startsWith('assumpText:')) assumpTextMap.set(Number(k.slice(11)), String(v).trim())
        else if (k.startsWith('assumpOk:')) assumpOkSet.add(Number(k.slice(9)))
      }
      const assumptions = [...assumpTextMap.entries()].sort((a, b) => a[0] - b[0]).map(([idx, txt]) => {
        if (!txt) return ''
        return assumpOkSet.has(idx) ? `[已确认] ${txt}` : txt
      }).filter(Boolean)
      const reviseNow = event.submitter?.dataset?.reviseMode === 'revise'
      const res = await perform('savePrdChoices', {
        proposalId: form.dataset.proposalId,
        answers,
        ...(assumptions.length ? { assumptions } : {}),
        reviseNow,
      })
      const scaleNote = res.syncedScale ? `（已联动更新 Gate 2 规模定标为 ${String(res.syncedScale).toUpperCase()}）` : ''
      announce(reviseNow
        ? `↻ 已保存澄清并唤醒 Maya 按最新口径定向修订新版 PRD${scaleNote}`
        : `✅ 已保存 ${res.answeredCount ?? 0} 项 PRD 拍板与假设状态并刷新文档${scaleNote}`)
      await refresh()
      if (reviseNow) dialog.close()
      else await actionForm('viewArtifact', '01-prd', '')
      return
    }
    const args={...form.payload}
    const values=new FormData(form)
    if (action==='companyRole') args.skills=values.getAll('skills')
    if (action==='companyModelConnection') {
      args.thinking = values.get('thinking') === 'on'
      args.applyAllRoles = values.get('applyAllRoles') === 'on'
      args.smartBindRoles = values.get('smartBindRoles') === 'on'
      args.fetchCatalog = values.get('fetchCatalog') === 'on'
      args.liveTest = values.get('liveTest') === 'on'
    }
    if (action==='companyMCPServer') {
      args.enabled = values.get('enabled') === 'on'
      args.probeTools = values.get('probeTools') === 'on'
    }
    if (action==='companyEmployeeMemory' || action==='companyOwnerPreference') {
      args.pinned = values.get('pinned') === 'on'
    }
    if (action==='companyEmployee') {
      args.webAccess = values.get('webAccess') === 'on'
      if (form.querySelector('input[type="checkbox"][name="allowedMcpIds"]')) {
        args.allowedMcpIds = values.getAll('allowedMcpIds').filter(Boolean)
      }
    }
    if (action==='companyEmployeeKnowledge') {
      args.enabled = values.get('enabled') === 'on'
    }
    if (action==='companyProactiveJob') {
      args.runImmediately = values.get('runImmediately') === 'on'
      if (args.intervalMinutes) args.intervalMinutes = Number(args.intervalMinutes)
    }
    if (action==='companyRoleModel') args.thinking = values.get('thinking') === 'on'
    if (action==='companyIssue') {
      args.autoInitRepo = values.get('autoInitRepo') === 'on'
      args.autoPipeline = values.get('autoPipeline') === 'on'
      args.preClarify = values.get('preClarify') === 'on'
    }
    if (action==='reviseProposal') {
      args.includePeerReviews = form.querySelector('input[name="includePeerReviews"]') ? values.get('includePeerReviews') === 'on' : false
    }
    if (action==='setArchitectureProfile') {
      args.primitiveCodes = values.getAll('primitiveCodes').filter(Boolean)
    }
    if (action==='companyIssue' || action==='companyAssign') {
      args.employees=values.getAll('employees').map(id=>{
        const employee=office.employees.find(x=>x.id===id)
        return {id,revision:employee.revision,roleVersion:office.roles.find(r=>r.id===employee.role_id).version}
      })
      if (!args.employees.length) throw new Error('请至少选择一位员工')
    }
    const pickedSources = values.getAll('sourcePick').filter(Boolean)
    if (pickedSources.length) args.sources = pickedSources
    if (form.querySelector('input[name="inclusionPick"]')) {
      args.selectedInclusions = values.getAll('inclusionPick').filter(Boolean)
    }
    if (form.querySelector('input[name="compPick"]')) {
      args.selectedCompetitorCaps = values.getAll('compPick').filter(Boolean)
    }
    const clarifyAnswers = {}
    let hasClarify = false
    const grantMap = {}
    let hasGrantField = false
    for (const [key,value] of values) {
      if (['employees','sourcePick','inclusionPick','compPick','thinking','applyAllRoles','smartBindRoles','fetchCatalog','liveTest','autoInitRepo','autoPipeline','preClarify','enabled','probeTools','includePeerReviews','pinned','runImmediately','webAccess','primitiveCodes'].includes(key) || (action==='companyRole' && key==='skills') || (action==='companyEmployee' && key==='allowedMcpIds' && form.querySelector('input[type="checkbox"][name="allowedMcpIds"]'))) continue
      if (key.startsWith('clarify:')) {
        hasClarify = true
        clarifyAnswers[key.slice(8)] = String(value)
        continue
      }
      if (key.startsWith('grant:')) {
        hasGrantField = true
        if (value) grantMap[key.slice(6)] = value
        continue
      }
      const input=form.elements.namedItem(key)
      if (input?.dataset?.shape==='json') { if (value.trim()) args[key]=JSON.parse(value) }
      else if (input?.dataset?.shape==='lines') args[key]=value.split('\n').map(v=>v.trim()).filter(Boolean)
      else if (input?.type==='number') args[key]=Number(value)
      else if (value !== '') args[key]=value
    }
    if (hasGrantField) args.grants = grantMap
    if (hasClarify) args.clarificationAnswers = clarifyAnswers
    if (action === 'approveStageGate') {
      args.approve = args.decision !== 'reject'
      if (args.approve) {
        if (args.feedback) args.note = args.feedback
        delete args.feedback
      }
      delete args.decision
    }
    if (action==='decideMeeting' && args.decisionId) {
      args.decisions = [{ id: args.decisionId, body: args.decisionBody, ...(args.decisionOwner ? { owner: args.decisionOwner } : {}) }]
      delete args.decisionId; delete args.decisionBody; delete args.decisionOwner
    }
    if(action==='companyMessage'&&person)args.employeeId=person
    if(action==='studioSearch'){searchTerm=args.query;return await studioSearch(searchTerm)}
    if (action==='search') {
      query=args.query ?? ''
      return await refresh()
    }
    if (action==='integration') {
      const [repoId,id,version]=String(args.integrationBinding ?? '').split('/')
      Object.assign(args,{repoId,id,version:Number(version)})
      delete args.integrationBinding
    }
    if (action==='operationsPlan') args.enabled=args.enabled==='on'
    if (action==='member') {
      const [roleId,version]=String(args.roleBinding ?? '').split('@')
      args.roleId=roleId
      args.roleVersion=Number(version)
      delete args.roleBinding
    }
    const commandId=form.savedCommand?.payload===JSON.stringify(args) ? form.savedCommand.id : crypto.randomUUID()
    form.savedCommand={payload:JSON.stringify(args),id:commandId}
    await perform(action,args,commandId)
    if (dialog.open) dialog.close()
    announce('')
  } catch (error) {
    if (errorBox) errorBox.textContent=error.message
    else announce(error.message)
  } finally {
    if (button) button.disabled=false
  }
})

readRoute()
refresh().catch(error=>announce(error.message))

let eventStream = null
let eventStreamStudio = ''
const replyStreamText = new Map()
const replyStreamStep = new Map()
let sseRefreshTimer = null

function scheduleSSERefresh() {
  if (sseRefreshTimer) return
  sseRefreshTimer = setTimeout(() => {
    sseRefreshTimer = null
    if (!dialog.open && !document.querySelector('#view details[open]') && !byId('compose')?.value) {
      refresh().catch(() => {})
    }
  }, 350)
}

function connectEventStream() {
  if (typeof EventSource === 'undefined') return
  if (eventStream && eventStreamStudio === sid) return
  if (eventStream) { eventStream.close(); eventStream = null }
  eventStreamStudio = sid
  const es = new EventSource('/api/events?' + new URLSearchParams({ token, studio: sid }))
  eventStream = es
  es.onmessage = event => {
    let payload
    try { payload = JSON.parse(event.data) } catch { return }
    if (payload.type === 'reply_delta' && payload.messageId && payload.chunk) {
      const prevStep = replyStreamStep.get(payload.messageId)
      const curStep = payload.step ?? prevStep ?? 1
      const base = (prevStep !== undefined && curStep !== prevStep) ? '' : (replyStreamText.get(payload.messageId) ?? '')
      replyStreamStep.set(payload.messageId, curStep)
      const next = base + payload.chunk
      replyStreamText.set(payload.messageId, next)
      const box = document.querySelector(`#message-list [data-reply="${CSS.escape(payload.messageId)}"]`)
      const bubbleEl = box?.querySelector('.sm-bubble')
      if (bubbleEl) {
        const log = byId('message-list')
        const atEnd = log && (log.scrollHeight - log.clientHeight - log.scrollTop < 32)
        bubbleEl.innerHTML = renderChatMarkdown(next)
        if (atEnd) log.scrollTop = log.scrollHeight
      }
      return
    }
    if (payload.type === 'reply_done' && payload.messageId) {
      replyStreamText.delete(payload.messageId)
      replyStreamStep.delete(payload.messageId)
      refreshPendingReplies().catch(() => {})
      return
    }
    if (payload.type === 'run_event' && payload.projectId === selected) {
      const trace = byId('live-trace')
      if (trace) {
        trace.hidden = false
        trace.textContent = `[实时执行 · ${payload.kind}] ${String(payload.body ?? (payload.tokens ? `${payload.steps} 步 · ${payload.tokens} tokens` : '')).slice(0, 140)}`
      }
      return
    }
    if (payload.type === 'run_todo' && payload.projectId === selected) {
      const trace = byId('live-trace')
      if (trace && Array.isArray(payload.todos)) {
        const done = payload.todos.filter(t => t.status === 'done').length
        const cur = payload.todos.find(t => t.status === 'in_progress')?.content ?? payload.todos.at(-1)?.content ?? ''
        trace.hidden = false
        trace.textContent = `[任务清单 ${done}/${payload.todos.length}] ${cur}`
      }
      return
    }
    if (payload.type === 'presence' && payload.employeeId && office) {
      office.presence = office.presence || {}
      if (payload.activity) office.presence[payload.employeeId] = { activity: payload.activity, projectId: payload.projectId ?? null, updatedAt: Date.now() }
      else delete office.presence[payload.employeeId]
      const rowEl = document.querySelector(`[data-emp-row="${CSS.escape(payload.employeeId)}"]`)
      if (rowEl) {
        rowEl.classList.toggle('is-live', Boolean(payload.activity))
        const subEl = rowEl.querySelector('small')
        const bEl = rowEl.querySelector('b')
        if (bEl) {
          const existingDot = bEl.querySelector('.presence-dot')
          if (payload.activity && !existingDot) bEl.insertAdjacentHTML('afterbegin', '<span class="presence-dot" aria-hidden="true"></span>')
          else if (!payload.activity && existingDot) existingDot.remove()
        }
        if (subEl && payload.activity) subEl.textContent = payload.activity
        else if (!payload.activity) scheduleSSERefresh()
      }
      return
    }
    if (payload.type === 'run_status' || payload.type === 'analysis_status' || payload.type === 'features_updated' || payload.type === 'stage_review' || payload.type === 'employee_memory' || payload.type === 'proactive_done' || payload.type === 'handoff_done' || payload.type === 'prototype_created' || payload.type === 'redteam_done' || payload.type === 'research_done' || payload.type === 'clarification_done' || payload.type === 'clarification_ready' || payload.type === 'capability_discovery_done' || payload.type === 'arch_clarification_ready' || payload.type === 'wave_updated' || payload.type === 'blueprint_updated' || payload.type === 'task_pool_updated') {
      const trace = byId('live-trace')
      if (trace && ['ready','accepted','failed','paused'].includes(payload.status)) trace.hidden = true
      scheduleSSERefresh()
    }
  }
}

connectEventStream()

let pollingReplies=false
let lastFallbackRefreshAt=Date.now()
async function refreshPendingReplies() {
  const pending=Array.from(document.querySelectorAll('#message-list [data-state="queued"],#message-list [data-state="running"]'))
  if(!pending.length||pollingReplies)return
  pollingReplies=true
  const key=roomKey()
  try {
    const rows=selected?(await api(scoped('board'))).messages:await api('/api/room?'+new URLSearchParams({employee:person}))
    const log=byId('message-list')
    if(roomKey()!==key||!log)return
    const atEnd=log.scrollHeight-log.clientHeight-log.scrollTop<20
    for(const el of pending){
      const reply=rows.find(row=>row.id===el.dataset.reply)
      if(reply && el.isConnected && reply.reply_state!==el.dataset.state)el.outerHTML=replyBubble(reply)
    }
    if(atEnd)log.scrollTop=log.scrollHeight
  }finally{pollingReplies=false}
}
// SSE-first live updates: only poll pending replies when active, and fall back to slow 30s sync only if visible & SSE disconnected or a run is active.
setInterval(() => {
  connectEventStream()
  if (document.visibilityState === 'hidden') return
  if (document.querySelector('#message-list [data-state="queued"],#message-list [data-state="running"]')) {
    refreshPendingReplies().catch(error => announce(error.message))
    return
  }
  const sseHealthy = Boolean(eventStream && eventStream.readyState === 1)
  const hasActiveWork = Boolean(
    (board?.runs ?? []).some(r => ['queued', 'preparing', 'running'].includes(r.status)) ||
    (board?.analyses ?? []).some(a => ['queued', 'running'].includes(a.state))
  )
  const intervalMs = sseHealthy ? (hasActiveWork ? 15000 : 60000) : 12000
  if (Date.now() - lastFallbackRefreshAt < intervalMs) return
  if (['runs','approvals','chat','dm','company','floor'].includes(page) && !dialog.open && !document.querySelector('#view details[open]') && !byId('compose')?.value && !byId('view').contains(document.activeElement)) {
    lastFallbackRefreshAt = Date.now()
    refresh().catch(error => announce(error.message))
  }
}, 4000)
