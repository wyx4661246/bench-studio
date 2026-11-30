import {companyInterface,companyPages} from './company.js'
const token = document.querySelector('meta[name=harness-session]').content
const byId = id => document.getElementById(id)
const dialog = byId('dialog')
const pages = {
  chat: '主聊天', board: '需求与看板', approvals: '审批待办', team: '团队与工程',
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
const analysisKinds = {kickoff:'首发能力梳理',engineering:'工程可行性评审',acceptance:'发布验收取证',rubric:'评分标准核对',quote:'反馈引用验收',plan:'方案编制',independent:'独立测试设计',review:'方案漏项审查',retro:'运营复盘'}
let projects = []
let selected = ''
let board
let page = 'company'
let office
let query = ''
let sources = []
let generation = 0

function e(value) {
  return String(value ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}
const pretty = value => JSON.stringify(value,null,2)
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
    headers: { 'x-harness-session':token,...(body ? {'Content-Type':'application/json'} : {}) },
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

function readRoute() {
  const [section,projectId,tab]=location.hash.slice(1).split('/')
  if (section==='project' && projectId && Object.hasOwn(pages,tab)) {
    selected=projectId
    page=tab
  } else {
    selected=''
    page=Object.hasOwn(companyPages,section) ? section : 'company'
  }
}

function navigate(target,projectId='') {
  const hash=projectId ? 'project/'+projectId+'/'+target : target
  if (location.hash !== '#'+hash) history.pushState(null,'','#'+hash)
  if (projectId !== selected) { query=''; sources=[] }
  readRoute()
  announce('')
  return refresh()
}

async function refresh() {
  const version = ++generation
  const next = await api('/api/company')
  if (version !== generation) return
  office = next
  projects = next.projects
  if (selected && !projects.some(p=>p.projectId===selected)) {
    selected=''
    page='portfolio'
    history.replaceState(null,'','#portfolio')
  }
  const nextBoard = selected ? await api(scoped('board')) : undefined
  const nextSources = page === 'sources' && selected ? await api(scoped('sources',{q:query})) : []
  if (version !== generation) return
  board = nextBoard
  sources = nextSources
  render()
}

function nav() {
  const entries=selected ? pages : companyPages
  const links=Object.entries(entries).map(([id,title]) => {
    const count = id === 'approvals' && pendingCount()
    return `<button data-page="${id}" aria-current="${id === page ? 'page' : 'false'}">${title}${count ? `<span class="count">${count}</span>` : ''}</button>`
  }).join('')
  return selected ? '<button class="back-office" data-page="company">← 返回工作室</button>'+links : links
}
const renderer = { chat, board:boardView, approvals, team, sources:sourcesView, runs:runsView, meetings, memory }

function render() {
  byId('navigation').innerHTML = nav()
  byId('workspace-name').textContent = office.company.name
  byId('project-name').textContent = board ? office.company.name+' / '+board.project.name : office.company.name
  byId('page-title').textContent = (selected ? pages : companyPages)[page]
  byId('view').innerHTML = selected ? renderer[page]() : officeUI.view(page,office)
  if (page === 'chat' && byId('message-list')) byId('message-list').scrollTop = byId('message-list').scrollHeight
}

function chat() {
  const messages = board.messages.map(x => item(x.member_id ? `负责人 → @${memberName(x.member_id)}` : '负责人',
    small(new Date(x.created_at.replace(' ','T')+'Z').toLocaleString())+p(x.body))).join('')
  const composer = `<form class="composer" data-submit="post"><label for="compose">消息</label>
  <textarea id="compose" name="body" required placeholder="记录决定，或描述新需求、缺陷和客诉。"></textarea>
  <div class="row"><select name="kind" aria-label="消息类型"><option value="note">项目记录</option><option value="feature">新需求</option><option value="bug">缺陷</option><option value="complaint">客诉</option></select>
  <select name="memberId" aria-label="提及成员"><option value="">不指定成员</option>${board.members.map(x=>`<option value="${e(x.id)}">@${e(x.name)}</option>`).join('')}</select>
  <input name="title" aria-label="工单标题" placeholder="工单标题" hidden><button type="submit">发送</button></div></form>`
  const notices = board.notices.map(x => item(status(x.kind),p(x.body),button('详情','runDetails',x.run_id))).join('')
  const activeRuns = board.runs.filter(row => ['queued','preparing','running','stopping','unknown'].includes(row.status))
  const brief = block('返回简报',pendingCount() ? `<p>有 ${pendingCount()} 项待你处理。</p><button data-page="approvals">查看待办</button>` : '<p class="muted">当前没有待处理事项。</p>')
    + block('正在处理',activeRuns.map(x=>item(task(x.task_id)?.title ?? '运行',tag(x.status),button('详情','runDetails',x.id))).join('') || empty('没有活动运行。'))
    + analysisView()
    + block('离开期间',notices || empty('没有新进展。'),notices ? button('标记已读','seen',String(board.notices[0].seq)) : '')
  return `<div class="grid">${block('项目对话',`<div class="messages" id="message-list">${messages || empty('在下方写入第一条项目消息。')}</div>${composer}`)}<aside>${brief}</aside></div>`
}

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
  const specs = board.proposals.map(x => item(issue(x.issue_id)?.title ?? '方案',`${tag(x.status)} ${small(`提案 v${x.ordinal}`)}${p(JSON.parse(x.content).description)}${details('结构化契约与摘要',x.digest+'\n'+pretty(JSON.parse(x.content)))}${x.reason ? p(x.reason) : ''}`,
    x.status==='pending' ? button('请成员审查','ask',x.id,'review')+button('批准','approveSpec',x.id)+button('退回','rejectSpec',x.id) : '')).join('')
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
    small((board.project.sourceDirectories ?? []).join(' · ') || '尚未添加资料目录'),button('编辑项目','project',selected))
    + block('工程',board.repos.map(x => item(x.repoId,p(x.directory)+small(`${x.baselineBranch} · ${formatCommit(x.baselineCommit)}`),
      button('编辑','repo',x.repoId)+button('盘点工程','ask',x.repoId,'engineering'))).join('') || empty('绑定项目需要的本地 Git 仓库。'),button('绑定工程','repo'))
    + block('登记命令',board.commands.map(x=>item(`${x.repo_id} / ${x.id} · v${x.version}`,p(x.executable+' '+JSON.parse(x.args).join(' ')),button('新版本','command',x.id,x.repo_id))).join('') || empty('登记准备或验收所需命令。'),button('登记命令','command'))
    + block('项目团队',board.members.map(x=>{
      const role=board.roles.find(r=>r.id===x.role_id && r.version===x.role_version)
      const connected=board.executors.find(ex=>ex.id===role?.executor_id)?.version
      return item(x.name,tag(role?.title ?? x.role_id)+small(`　v${x.role_version} · ${role?.model ?? ''} · 并发 ${x.used}/${x.capacity}`)+
        p(board.grants.filter(g=>g.member_id===x.id).map(g=>g.repo_id+' '+g.access).join('、') || '待授予工程权限')+
        small(connected ? '执行器已登记' : '请在工作室岗位预设中连接执行器'),button('工程授权','member',x.id))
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
  return block('运行与交付',board.runs.map(x=>{
    const actions = [button('证据','runDetails',x.id),button('梳理证据','ask',x.id,'acceptance')]
    if (['queued','preparing','running'].includes(x.status)) actions.push(button('暂停','stop',x.id),button('申请插单','interrupt',x.id))
    if (x.status==='unknown') actions.push(button('核查退出','reconcile',x.id))
    if (x.status==='ready') actions.push(button('通过','acceptRun',x.id),button('退回','rejectRun',x.id))
    if (x.status==='paused' && x.resume_commit) actions.push(button('从检查点恢复','run',x.task_id,x.id))
    return item(task(x.task_id)?.title ?? x.id,tag(x.status)+small(` ${memberName(x.member_id)} ${formatCommit(x.commit_sha)}`)+p(x.detail),actions.join(''))
  }).join('') || empty('还没有运行。从需求看板批准方案、拆分任务，然后派工。'),button('运行组合联调','integration')+button('申请发布包','release'))
}

const analysisOutcomes={running:'执行中',accepted:'待审阅',clarify:'待你澄清',correct:'已退回自行修正',exhausted:'修正仍未通过',unknown:'等待进程核查',failed:'执行失败'}
const attemptsOf=id=>(board.analysisAttempts??[]).filter(a=>a.run_id===id)
function analysisView() {
  if (!board.analyses.length) return ''
  return block('成员分析',board.analyses.map(x=>{
    const turns=attemptsOf(x.id), last=turns.at(-1)
    return item(analysisKinds[x.kind],tag(x.state)+small(' '+memberName(x.member_id)+(last?' · 第 '+last.attempt+' 轮 · '+analysisOutcomes[last.outcome]:''))+p(x.detail),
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
      button('编辑计划','operations',x.id))).join('') || empty('尚未设置周期复盘。'),button('增加计划','operations')+button('请成员复盘','ask','','retro'))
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
  const { value='', type='text', required=true, choices, help='', placeholder='' } = options
  const attributes = `name="${e(name)}"${required ? ' required' : ''}`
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

function openForm(title,action,fields,fixed={},description='') {
  byId('dialog-view').innerHTML = `<div class="heading"><h2>${e(title)}</h2><button class="secondary" data-action="close">关闭</button></div>${description ? p(description) : ''}
  <form class="form" data-submit="${e(action)}">${fields.join('')}<p role="status" class="muted form-error"></p>
  <div class="row"><button type="submit">确认</button></div></form>`
  dialog.querySelector('form').payload = fixed
  if (!dialog.open) dialog.showModal()
}

function openDetail(title,content) {
  byId('dialog-view').innerHTML = `<div class="heading"><h2>${e(title)}</h2><button class="secondary" data-action="close">关闭</button></div>${content}`
  if (!dialog.open) dialog.showModal()
}

async function actionForm(form,key,extra) {
  if (form.startsWith('company')) return officeUI.form(form,key,office,selected)
  switch (form) {
    case 'ask': {
      const available=board.members.filter(m=>{
        const role=board.roles.find(r=>r.id===m.role_id && r.version===m.role_version)
        return role && (!m.employee_id || JSON.parse(role.skills).includes(extra))
      })
      if (!available.length) return openDetail(analysisKinds[extra],p('项目需要一位具备这项 Skill 的成员。')+button('从工作室增派员工','companyAssign'))
      return openForm(analysisKinds[extra],'ask',[
      field('memberId','执行成员',select(available.map(x=>[x.id,x.name]))),
      ...(['kickoff','rubric','quote'].includes(extra) ? [field('goal','原始目标或核查要求',area())] : []),
      ...(extra === 'independent' ? [] : [field('sources','已授权给模型的资料 ID，一行一个',optional(lines()))]),
    ],{kind:extra,...(extra==='review'?{proposalId:key,digest:row(board.proposals,key).digest,issueId:row(board.proposals,key).issue_id}:key?{[extra==='engineering' ? 'repoId' : extra==='acceptance' ? 'runId' : 'issueId']:key}:{})},extra === 'independent' ? '任务包只包含已批准的首发承诺。' : '选中的成员将用已配置的模型生成可审查的建议。')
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
      if (x?.employee_id) return openForm('工程授权','member',[
        field('grants','仓库授权',data(grants,'键为工程标识，值为 read 或 write。')),
      ],{id:x.id,name:x.name,concurrency:x.concurrency,roleBinding:x.role_id+'@'+x.role_version},x.name)
      const labels=board.roles.filter(r=>!board.companyBindings.some(b=>b.local_role===r.id)).map(r=>[`${r.id}@${r.version}`,`${r.title} · v${r.version}`])
      return openForm('保存具名成员','member',[
        field('id','成员标识',{value:key}),field('name','显示名',{value:x?.name}),
        field('roleBinding','角色版本',select(labels,x ? `${x.role_id}@${x.role_version}` : '')),
        field('concurrency','并发上限',number(x?.concurrency ?? 1)),field('grants','仓库授权',data(grants,'键为工程标识，值为 read 或 write。')),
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
    case 'run': return openForm(extra ? '从检查点恢复' : '派工或验收已有提交','run',[
      field('memberId','指定成员',optional(select(members()))),
      ...(extra ? [] : [field('commit','已有提交的完整 SHA',optional({help:'填写后对该提交执行门禁验收。留空时启动角色选定的执行器。'}))]),
      field('sources','已授权给模型的资料 ID，一行一个',optional(lines())),
      ...(!extra && board.memory.some(x=>x.kind==='skill' && x.status==='candidate') ?
        [field('trial','候选 Skill 复跑',optional(data('', '如 {"id":"候选标识","version":1,"sample":"脱敏新样本引用"}')))]:[]),
    ],{taskId:key,...(extra ? {resume:extra} : {})},task(key)?.title ?? '')
    case 'runDetails': {
      const result=await api(scoped('run',{id:key}))
      return openDetail('运行证据',tag(result.status)+p(result.detail)+small(result.workspace)+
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
      const value=x.kind==='kickoff'?[{id:'P-01',body:''}]:[{id:'follow-up',body:'',owner:board.members[0]?.id ?? ''}]
      return openForm('记录确认的决议','decideMeeting',[field('decisions','决议',data(value,x.kind==='kickoff'?'填写承诺标识与正文。':'为行动指定项目成员标识。'))],{id:key},x.notes)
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
  const result=await api('/api/action',{action,projectId,commandId,args})
  if (action==='companyIssue') await navigate('chat',result.projectId)
  else await refresh()
  return result
}

document.addEventListener('click',async event => {
  const button = event.target.closest('button')
  if (!button) return
  try {
    if (button.dataset.action === 'close') return dialog.close()
    if (button.dataset.page) {
      const target=button.dataset.page
      return await navigate(target,Object.hasOwn(companyPages,target)?'':selected)
    }
    if (button.dataset.project) return await navigate('chat',button.dataset.project)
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
    const args={...form.payload}
    const values=new FormData(form)
    if (action==='companyRole') args.skills=values.getAll('skills')
    if (action==='companyIssue' || action==='companyAssign') {
      args.employees=values.getAll('employees').map(id=>{
        const employee=office.employees.find(x=>x.id===id)
        return {id,revision:employee.revision,roleVersion:office.roles.find(r=>r.id===employee.role_id).version}
      })
      if (!args.employees.length) throw new Error('请至少选择一位员工')
    }
    for (const [key,value] of values) {
      if (key==='employees' || (action==='companyRole' && key==='skills')) continue
      const input=form.elements.namedItem(key)
      if (input.dataset.shape==='json') { if (value.trim()) args[key]=JSON.parse(value) }
      else if (input.dataset.shape==='lines') args[key]=value.split('\n').map(v=>v.trim()).filter(Boolean)
      else if (input.type==='number') args[key]=Number(value)
      else if (value !== '') args[key]=value
    }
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

setInterval(() => {
  if (selected && !dialog.open && (page==='runs' || page==='approvals' || page==='chat' && !byId('compose')?.value && !byId('view').contains(document.activeElement))) {
    refresh().catch(error=>announce(error.message))
  }
},4000)
