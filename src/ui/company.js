export const companyPages = {company:'工作室总览',roles:'岗位预设',employees:'员工名册',portfolio:'项目中心'}

export function companyInterface({e,button,block,empty,tag,small,item,p,field,openForm,openDetail}) {
  const go = (label,page) => `<button class="secondary" data-page="${page}">${e(label)}</button>`
  const roleOf = (office,employee) => office.roles.find(r=>r.id===employee.role_id)
  const skillName = (office,key) => office.skills.find(s=>s.id===key)?.title ?? key
  const adapterName = kind => kind === 'dsh' ? 'DeepSeek Harness' : 'OpenCode'
  function executorEvidence(role) {
    if (!role.probe) return ''
    const check=JSON.parse(role.probe)
    const credential=check.credentialAvailable===undefined?'未检测':check.credentialAvailable?'已读取引用':'缺少环境变量'
    const isolation=check.isolatedRunAvailable===undefined?'未检测':check.isolatedRunAvailable?'可用':'不可用'
    return small('本地检测 · 凭据 '+credential+' / 受限执行 '+isolation)+small('模型调用结果见项目执行记录')
  }
  const choices = (name,label,options,selected=[]) => `<fieldset><legend>${e(label)}</legend><div class="choice-list">${options.map(([key,title])=>
    `<label><input type="checkbox" name="${e(name)}" value="${e(key)}"${selected.includes(key)?' checked':''}><span>${e(title)}</span></label>`).join('')}</div></fieldset>`

  function projects(office) {
    return office.projects.map(project=>{
      const staff=office.assignments.filter(a=>a.project_id===project.projectId).map(a=>office.employees.find(x=>x.id===a.employee_id)?.name)
      return item(project.name,small(staff.length ? '工作室派驻 · '+staff.join('、') : '可从工作室名册增派员工'),
        `<button data-project="${e(project.projectId)}">进入项目</button>`)
    }).join('') || empty('组建团队后，下发第一个项目。')
  }

  function view(page,office) {
    const {roles,employees,assignments}=office
    if (page==='roles') return block('工作室岗位',`<div class="role-grid">${roles.map(role=>`<article class="role-card">
      <header><h3>${e(role.title)}</h3>${tag('v'+role.version)}</header>${p(role.instructions)}
      <div class="chips">${JSON.parse(role.skills).map(k=>tag(skillName(office,k))).join('')}</div>
      ${small(adapterName(role.adapter)+' · '+role.model)}${small(role.executor_version ? '已登记 '+role.executor_version : '待连接执行器')}${executorEvidence(role)}
      <div class="row">${button('编辑预设','companyRole',role.id)}${button('连接执行器','companyConnection',role.id)}</div>
      </article>`).join('')}</div>`,button('新增岗位','companyRole'))
    if (page==='employees') return block('工作室员工',employees.map(emp=>{
      const assigned=assignments.filter(a=>a.employee_id===emp.id)
      const projectNames=assigned.map(a=>office.projects.find(p=>p.projectId===a.project_id)?.name)
      return item(emp.name,tag(roleOf(office,emp).title)+small(`　已用并发 ${assigned[0]?.used ?? 0} / ${emp.concurrency}`)+p(projectNames.join(' · ') || '可派驻项目'),button('编辑档案','companyEmployee',emp.id))
    }).join('') || empty('给第一位 Agent 起个名字，选一个工作室岗位。'),button('聘用员工','companyEmployee'))
    if (page==='portfolio') return block('工作室项目',projects(office),button('下发项目','companyIssue'))
    const step=employees.length ? '和团队一起开始一个项目' : '组建你的软件团队'
    return `<section class="company-intro"><div><h2>${e(step)}</h2>
      <p>${employees.length?'写下项目目标，选择负责的员工。目标会进入项目主聊天和需求看板。':'工作室已备好五类软件团队岗位。先查看职责、模型和 Skill，再聘用第一位具名 Agent。'}</p>
      <div class="row">${employees.length?button('下发项目','companyIssue'):button('聘用员工','companyEmployee')}${go('查看岗位预设','roles')}</div>
      </div></section><div class="company-counts">${[['roles','岗位预设',roles.length],['employees','在册员工',employees.length],['portfolio','工作室项目',office.projects.length]].map(([target,label,count])=>`<button data-page="${target}"><span>${label}</span><strong>${count}</strong></button>`).join('')}</div>
      <div class="office-grid">${block('岗位与分工',roles.map(r=>item(r.title,small(JSON.parse(r.skills).map(k=>skillName(office,k)).join(' · ') || r.instructions),small(employees.filter(x=>x.role_id===r.id).length+' 位员工'))).join(''),go('管理岗位','roles'))}
      <div>${block('工作室项目',projects(office),go('项目中心','portfolio'))}${block('员工名册',employees.slice(0,6).map(x=>item(x.name,small(roleOf(office,x).title))).join('') || empty('还没有在册员工。'),go('管理员工','employees'))}</div></div>`
  }

  function form(action,key,office,selected) {
    const {company,roles,employees,skills,assignments}=office
    switch(action) {
      case 'companyName': return openForm('工作室设置',action,[field('name','工作室名称',{value:company.name})],{expected:company.revision})
      case 'companyRole': {
        const r=roles.find(x=>x.id===key)
        return openForm(r?'编辑岗位预设':'新增岗位',action,[
          field('title','岗位名称',{value:r?.title}),field('instructions','岗位职责',{type:'area',value:r?.instructions}),
          field('adapter','执行器类型',{choices:[['opencode','OpenCode'],['dsh','DeepSeek Harness']],value:r?.adapter}),
          field('model','模型标识',{value:r?.model,placeholder:'provider/model'}),
          choices('skills','预设 Skill',skills.map(s=>[s.id,s.title]),r?JSON.parse(r.skills):[]),
        ],{id:r?.id ?? crypto.randomUUID(),expected:r?.version ?? 0},r?'新版本用于后续派驻。已在项目中的成员保留派驻时的版本。':'')
      }
      case 'companyConnection': {
        const r=roles.find(x=>x.id===key)
        return openForm('连接执行器',action,[
          field('executable','本机可执行文件的绝对路径',{value:r.executable}),
          field('credentialEnv','API Key 环境变量名',{value:r.credential_env,placeholder:r.adapter==='dsh'?'DEEPSEEK_API_KEY':'ANTHROPIC_API_KEY'}),
        ],{roleId:r.id,adapter:r.adapter},r.title+' · '+adapterName(r.adapter)+'。保存后，使用该岗位与执行器的项目可共用这项连接。')
      }
      case 'companyEmployee': {
        const emp=employees.find(x=>x.id===key)
        return openForm(emp?'编辑员工档案':'聘用员工',action,[
          field('name','员工姓名',{value:emp?.name,placeholder:'例如 小顾'}),
          field('roleId','工作室岗位',{choices:roles.map(r=>[r.id,r.title+' · '+r.model]),value:emp?.role_id}),
          field('concurrency','跨项目并发上限',{type:'number',value:emp?.concurrency ?? 1}),
        ],{id:emp?.id ?? crypto.randomUUID(),expected:emp?.revision ?? 0})
      }
      case 'companyAssign':
      case 'companyIssue': {
        const isNew=action==='companyIssue'
        const available=employees.filter(emp=>isNew || !assignments.some(a=>a.project_id===selected && a.employee_id===emp.id))
        if (!available.length) return openDetail(isNew?'下发项目':'增派员工',
          p(employees.length?'在册员工均已派驻本项目。':'请先聘用一位员工，再为项目选择执行团队。')+button('聘用员工','companyEmployee'))
        const roster=choices('employees','派驻员工',available.map(emp=>[emp.id,emp.name+' · '+roleOf(office,emp).title]))
        return openForm(isNew?'下发项目':'从工作室增派员工',action,[
          ...(isNew?[field('name','项目名称'),field('goal','项目目标',{type:'area',placeholder:'希望团队交付什么？'}),
            field('rootDirectory','本机项目根目录',{placeholder:'/绝对路径'})]:[]),roster,
        ],{projectId:isNew?crypto.randomUUID():selected},'确认后，所选员工加入项目。负责人可在「团队与工程」授予工程权限。')
      }
    }
  }
  return {view,form}
}
