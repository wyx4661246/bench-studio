import { t } from './i18n.js'

export const companyPages = {company:'工作室总览',roles:'岗位预设',employees:'员工名册',portfolio:'项目中心'}
export const getCompanyPageTitle = id => ({
  company: t('工作室总览', 'Studio Overview'),
  roles: t('岗位预设', 'Role Presets'),
  employees: t('员工名册', 'Roster'),
  portfolio: t('项目中心', 'Projects'),
}[id] ?? id)

export const MODEL_PROVIDER_PRESETS = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    labelEn: 'DeepSeek',
    name: 'DeepSeek 主连接',
    nameEn: 'DeepSeek Primary',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    credentialEnv: 'DEEPSEEK_API_KEY',
    defaultModel: 'deepseek-chat',
    thinking: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI / 兼容网关',
    labelEn: 'OpenAI / Compatible',
    name: 'OpenAI 主连接',
    nameEn: 'OpenAI Primary',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    credentialEnv: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o',
    thinking: false,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    labelEn: 'Anthropic Claude',
    name: 'Claude 主连接',
    nameEn: 'Claude Primary',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    credentialEnv: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-sonnet-4-5',
    thinking: true,
  },
  ollama: {
    id: 'ollama',
    label: '本机 Ollama（免 Key）',
    labelEn: 'Local Ollama (No Key)',
    name: '本机 Ollama',
    nameEn: 'Local Ollama',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    credentialEnv: '',
    defaultModel: 'qwen2.5-coder:14b',
    thinking: false,
  },
}

const getProtocols = () => [
  ['openai', t('OpenAI 兼容（DeepSeek / OpenAI / 网关）', 'OpenAI Compatible (DeepSeek / OpenAI / Gateway)')],
  ['anthropic', 'Anthropic (Claude)'],
  ['ollama', t('Ollama（本机免 Key）', 'Ollama (Local, No Key)')],
]
const getToolProfiles = () => [
  ['readonly', t('只读分析（产品 / PM / 运营）', 'Read-Only Analysis (Product / PM / Ops)')],
  ['scoped_write', t('受控读写与自测（研发）', 'Scoped Write & Self-Test (Engineering)')],
  ['qa_verify', t('只读源码与验证（测试）', 'Read-Only Verification (QA)')],
]

export function companyInterface({e,button,block,empty,tag,small,item,p,field,openForm,openDetail}) {
  const go = (label,page) => `<button class="secondary" data-page="${page}">${e(label)}</button>`
  const roleOf = (office,employee) => office.roles.find(r=>r.id===employee.role_id)
  const skillName = (office,key) => office.skills.find(s=>s.id===key)?.title ?? key
  const adapterName = kind => kind === 'dsh' ? 'DeepSeek Harness' : 'OpenCode'
  const profileName = pr => ({readonly:t('只读分析', 'Read-Only'),scoped_write:t('受控读写自测', 'Scoped Write'),qa_verify:t('验证取证', 'Verify')}[pr] ?? pr)

  const tierBadge = (tier, label) => tier ? `<span class="tag tier-${e(tier.toLowerCase())}">${e(label || tier)}</span>` : ''

  function executorEvidence(role) {
    if (role.model_connection_id) {
      return (role.bound_tier ? `<div class="chips">${tierBadge(role.bound_tier, role.bound_tier_label)}</div>` : '') +
        small(`${t('内置多步 Agent', 'Built-in Multi-Step Agent')} · ${role.model_connection_name ?? role.model_connection_id} / ${role.bound_model ?? role.model}`) +
        small(`${role.bound_thinking ? t('已开启推理思考', 'Thinking On') : t('标准响应', 'Standard')} · ${profileName(role.tool_profile)}`)
    }
    if (!role.probe) return ''
    const check=JSON.parse(role.probe)
    const credential=check.credentialAvailable===undefined?t('未检测','Unchecked'):check.credentialAvailable?t('已读取引用','Configured'):t('缺少环境变量','Missing Env Var')
    const isolation=check.isolatedRunAvailable===undefined?t('未检测','Unchecked'):check.isolatedRunAvailable?t('可用','Ready'):t('不可用','Unavailable')
    return small(t(`外部 CLI · 凭据 ${credential} / 受限执行 ${isolation}`, `External CLI · Creds ${credential} / Sandbox ${isolation}`))
  }

  const choices = (name,label,options,selected=[]) => `<fieldset><legend>${e(label)}</legend><div class="choice-list">${options.map(([key,title])=>
    `<label><input type="checkbox" name="${e(name)}" value="${e(key)}"${selected.includes(key)?' checked':''}><span>${e(title)}</span></label>`).join('')}</div></fieldset>`

  const checkbox = (name,label,checked=true) =>
    `<label class="check-row"><input type="checkbox" name="${e(name)}" value="on"${checked?' checked':''}><span>${e(label)}</span></label>`

  function modelConnectionsBlock(office) {
    const conns = office.connections ?? []
    const rows = conns.map(c => {
      const probeText = c.probe?.reachable === true ? t(`已连通 · ${c.probe.returnedModel ?? c.defaultModel}`, `Connected · ${c.probe.returnedModel ?? c.defaultModel}`)
        : c.probe?.reachable === false ? t(`探测失败 · ${c.probe.error ?? ''}`, `Probe failed · ${c.probe.error ?? ''}`)
        : c.hasStoredSecret ? t(`本地加密凭据就绪 (${c.secretPreview || '已保存'})`, `Encrypted key ready (${c.secretPreview || 'saved'})`)
        : c.credentialReady ? (c.protocol === 'ollama' ? t('本机模式就绪', 'Local runtime ready') : t('环境变量凭据就绪', 'Env var credential ready'))
        : t(`待配置 Key（可直接编辑加密填写或设置 ${c.credentialEnv || 'API Key'}）`, `API key unset (enter directly or set ${c.credentialEnv || 'API Key'})`)
      const catalogList = Array.isArray(c.catalog) ? c.catalog : []
      const chatModels = catalogList.filter(m => m.chat !== false)
      const l3Count = chatModels.filter(m => m.tier === 'L3').length
      const l2Count = chatModels.filter(m => m.tier === 'L2').length
      const l1Count = chatModels.filter(m => m.tier === 'L1').length
      const catalogText = catalogList.length ? t(` · 已同步 ${catalogList.length} 个模型（L3:${l3Count} / L2:${l2Count} / L1:${l1Count}）`, ` · ${catalogList.length} models synced (L3:${l3Count} / L2:${l2Count} / L1:${l1Count})`) : ''
      const highlight = [
        ...chatModels.filter(m => m.tier === 'L3').slice(0, 3),
        ...chatModels.filter(m => m.tier === 'L2').slice(0, 2),
        ...chatModels.filter(m => m.tier === 'L1').slice(0, 3),
      ]
      const previewChips = highlight.map(m => {
        const b = m.benchmark
        const benchText = b
          ? (b.ok ? ` · ${(b.ttftMs / 1000).toFixed(1)}s${b.supportsTools ? t(' · 工具✓', ' · Tools✓') : t(' · 无工具', ' · No tools')}${b.supportsReasoning ? t(' · 思考✓', ' · Think✓') : ''}` : t(' · 校准失败', ' · Calibrate failed'))
          : ''
        return `<span class="tag tier-${e((m.tier || 'l2').toLowerCase())}">${e(m.tier || 'L2')} · ${e(m.id)}${e(benchText)}</span>`
      }).join('')
      return item(c.name, `${tag(c.protocol)} ${small(`${c.defaultModel} · ${c.thinking ? t('思考开', 'Thinking') : t('标准', 'Standard')}${catalogText}`)}${p(`${c.baseUrl} · ${probeText}`)}${previewChips ? `<div class="chips">${previewChips}</div>` : ''}`,
        `<button type="button" class="sm-primary" data-quick-action="companyAutoBindRoles" data-id="${e(c.id)}">${t('智能分配岗位', 'Auto-Bind Roles')}</button>` +
        `<button type="button" class="secondary" data-quick-action="companyBenchmarkModels" data-id="${e(c.id)}">${t('实测校准', 'Benchmark')}</button>` +
        `<button type="button" class="secondary" data-quick-action="companyFetchModels" data-id="${e(c.id)}">${t('拉取目录', 'Fetch Catalog')}</button>` +
        button(t('编辑 / 探测', 'Edit / Probe'),'companyModelConnection',c.id))
    }).join('')
    return block(t('模型连接（3 级推荐路由 · 内置多步 Agent）', 'Model Connections (3-Tier Routing · Built-in Multi-Step Agent)'), rows || empty(t('添加一个 API 连接（DeepSeek / Claude / OpenAI / Ollama），即可按 L3/L2/L1 推荐等级一键智能分配全部岗位。', 'Add an API connection (DeepSeek / Claude / OpenAI / Ollama) to auto-route roles across L3/L2/L1 tiers.')),
      button(t('＋ 添加模型连接', '+ Add Model Connection'),'companyModelConnection'))
  }

  function osAndMcpBlock(office) {
    const os = office.osInfo
    const runtimeTags = os ? Object.entries(os.runtimes ?? {}).filter(([,v]) => v).map(([k,v]) => tag(`${k} ${String(v).replace(/^v/,'').slice(0,18)}`)).join('') : ''
    const osCard = os ? item(
      `${t('本机系统', 'Host OS')} · ${os.platform} (${os.arch})`,
      `${tag(os.sandboxAvailable ? t('macOS 沙箱可用', 'macOS Sandbox Ready') : t('受限工作区隔离', 'Workspace Isolation'))} ${small(t(`${os.cpus} 核 · 可用内存 ${os.freeMemGB}/${os.totalMemGB} GB`, `${os.cpus} cores · Free RAM ${os.freeMemGB}/${os.totalMemGB} GB`))}${p(t(`内置工具能力（${(os.builtinTools ?? []).length} 项）：文件读写/Patch、AST Repo Map、Glob 搜索、受控 Shell、Git Diff、公开网页抓取、实时 Todo`, `Built-in tools (${(os.builtinTools ?? []).length}): File Patch, AST Repo Map, Glob/Grep, Scoped Shell, Git Diff, Web Fetch, Live Todo`))}${runtimeTags ? `<div class="chips">${runtimeTags}</div>` : ''}`,
      ''
    ) : ''
    const mcps = office.mcpServers ?? []
    const mcpRows = mcps.map(s => {
      const tools = Array.isArray(s.toolsCache) ? s.toolsCache : []
      const statusTag = s.enabled ? (s.lastError ? t('连接异常', 'Error') : t(`已启用 · ${tools.length} 个工具`, `Enabled · ${tools.length} tools`)) : t('已停用', 'Disabled')
      const toolChips = tools.slice(0, 6).map(x => tag(x.name)).join('')
      return item(
        s.name,
        `${tag(statusTag)} ${small(`${s.command} ${(s.args ?? []).join(' ')}`)}${s.lastError ? p(s.lastError) : ''}${toolChips ? `<div class="chips">${toolChips}</div>` : ''}`,
        `<button type="button" class="secondary" data-quick-action="companyProbeMCP" data-id="${e(s.id)}">${t('探测工具', 'Probe Tools')}</button>` +
        button(t('编辑', 'Edit'),'companyMCPServer',s.id) +
        `<button type="button" class="secondary" data-quick-action="companyDeleteMCPServer" data-id="${e(s.id)}">${t('删除', 'Delete')}</button>`
      )
    }).join('')
    const skills = office.availableSkills ?? []
    const skillChips = skills.map(s => `<span class="tag tier-${s.source === 'builtin' ? 'l3' : s.source === 'project' ? 'l2' : 'l1'}" title="${e(s.description)}">${e(s.name)} · ${e(s.source === 'builtin' ? t('内置', 'Builtin') : s.source === 'project' ? t('项目', 'Project') : t('本机', 'Local'))}</span>`).join('')
    const skillsCard = skills.length ? item(
      t(`开放 SKILL.md 技能库（渐进式按需加载 · ${skills.length} 项）`, `SKILL.md Catalog (On-Demand Progressive Loading · ${skills.length})`),
      `${p(t('Agent 启动仅读取名称与简介，执行时按需调用 load_skill 加载完整 SOP（含内置质量门禁技能与本机 ~/.agents/skills）。', 'Agents load skill summaries at boot and invoke load_skill on demand for full SOPs (built-in gates + ~/.agents/skills).'))}<div class="chips">${skillChips}</div>`,
      ''
    ) : ''
    return block(t('操作系统环境、SKILL.md 与外部工具 (OS / Skills / MCP)', 'OS Environment, SKILL.md & External MCP Tools'), osCard + skillsCard + (mcpRows || empty(t(`尚未在设置挂载外部 MCP 服务（亦可通过项目 .mcp.json 自动发现 stdio / HTTP MCP）。内置 ${(os.builtinTools ?? []).length || 21} 项 OS/Skill 工具（含 AST Repo Map / Patch / 受控 Shell / Git Diff / 网页抓取 / load_skill）已默认就绪。`, `No external MCP configured (also auto-discovers project .mcp.json stdio/HTTP servers). ${(os.builtinTools ?? []).length || 21} built-in OS/Skill tools (AST Repo Map, Patch, Shell, Git Diff, Web Fetch, load_skill) are ready.`))),
      button(t('＋ 挂载 MCP 服务', '+ Add MCP Server'),'companyMCPServer'))
  }

  function projects(office) {
    return office.projects.map(project=>{
      const staff=office.assignments.filter(a=>a.project_id===project.projectId).map(a=>office.employees.find(x=>x.id===a.employee_id)?.name)
      return item(project.name,small(staff.length ? t('工作室派驻 · ', 'Assigned · ') + staff.join(t('、', ', ')) : t('可从工作室名册增派员工', 'Available for agent assignment')),
        `<button data-project="${e(project.projectId)}">${t('进入项目', 'Open Project')}</button>`)
    }).join('') || empty(t('发起第一个工程项目后即可追踪状态与交付。', 'Launch your first engineering project to start tracking delivery.'))
  }

  function ownerProfileBlock(office) {
    const prefs = office.ownerPreferences ?? []
    const catMeta = {
      aesthetic: [t('视觉审美', 'Aesthetic'), 'p0'],
      engineering: [t('工程规范', 'Engineering'), 'must'],
      product: [t('产品设计', 'Product'), 'opt'],
      communication: [t('沟通协作', 'Comms'), 'defer'],
    }
    const rows = prefs.map(pr => {
      const [cLabel, cCls] = catMeta[pr.category] ?? [pr.category, 'defer']
      return item(
        `${pr.pinned ? t('[置顶] ', '[Pinned] ') : ''}${pr.title}`,
        `<span class="md-pill ${cCls}">${e(cLabel)}</span>${small(t(`　来源：${pr.source || '老板设定'} · 全员自动注入`, ` · Source: ${pr.source || 'Owner'} · Shared across agents`))}${p(pr.body)}`,
        `<button type="button" class="secondary" data-quick-action="companyDeleteOwnerPreference" data-id="${e(pr.id)}">${t('移除', 'Remove')}</button>`
      )
    }).join('')
    return block(
      t(`老板全局偏好（Owner Profile · ${prefs.length} 条 · 全员同步遵守）`, `Owner Global Preferences (${prefs.length} · Shared Studio Policy)`),
      rows || empty(t('尚未设定老板全局偏好。这里记录的审美红线、技术偏好或沟通习惯会自动注入全员；也可以从员工记忆一键升为全员偏好。', 'No global owner preferences yet. Aesthetic guardrails, stack conventions, or style notes added here apply to every agent.')),
      button(t('＋ 添加全局偏好', '+ Add Global Preference'), 'companyOwnerPreference')
    )
  }

  const getAutonomyMeta = level => ({
    intern: [t('L1 实习生·仅建议', 'L1 Intern · Suggest'), 'opt'],
    partner: [t('L2 正式搭档', 'L2 Partner'), 'must'],
    principal: [t('L3 核心骨干', 'L3 Principal'), 'p0'],
  }[level || 'partner'] ?? [t('L2 正式搭档', 'L2 Partner'), 'must'])

  function view(page,office) {
    const {roles,employees,assignments}=office
    if (page==='roles') return modelConnectionsBlock(office) + block(t('工作室岗位', 'Studio Roles'),`<div class="role-grid">${roles.map(role=>`<article class="role-card">
      <header><h3>${e(role.title)}</h3>${tag('v'+role.version)}</header>${p(role.instructions)}
      <div class="chips">${JSON.parse(role.skills).map(k=>tag(skillName(office,k))).join('')}</div>
      ${role.model_connection_id ? '' : small(adapterName(role.adapter)+' · '+role.model)}
      ${role.model_connection_id ? '' : small(role.executor_version ? t('已登记 ','Registered ')+role.executor_version : t('未绑定模型连接','Model connection unset'))}
      ${executorEvidence(role)}
      <div class="row">${button(t('绑定模型','Bind Model'),'companyRoleModel',role.id)}${button(t('编辑职责','Edit Role'),'companyRole',role.id)}<button type="button" class="ghost" data-form="companyConnection" data-id="${e(role.id)}">${t('外部 CLI','External CLI')}</button></div>
      </article>`).join('')}</div>`,button(t('新增岗位','New Role'),'companyRole'))
    if (page==='employees') return ownerProfileBlock(office) + block(t('工作室员工（Person Agent 团队）', 'Studio Roster (Person Agents)'),employees.map(emp=>{
      const assigned=assignments.filter(a=>a.employee_id===emp.id)
      const projectNames=assigned.map(a=>office.projects.find(p=>p.projectId===a.project_id)?.name)
      const st = (office.employeeStats ?? {})[emp.id] ?? {}
      const knowCount = (office.employeeKnowledge ?? []).filter(k => k.employee_id === emp.id && k.enabled).length
      const [lvlLabel, lvlCls] = getAutonomyMeta(emp.autonomy_level)
      const webLabel = emp.web_access === 0 ? t('离线模式', 'Offline') : t('联网已开', 'Web On')
      const statsLine = t(
        `项目 ${st.projectsCount ?? assigned.length} · 评审 ${st.reviewsCount ?? 0}（拦高危 ${st.highFindingsCount ?? 0}）· 记忆 ${st.memoriesCount ?? 0} · 知识库 ${knowCount}`,
        `Projects ${st.projectsCount ?? assigned.length} · Reviews ${st.reviewsCount ?? 0} (${st.highFindingsCount ?? 0} catches) · Mem ${st.memoriesCount ?? 0} · SOPs ${knowCount}`,
      )
      return item(
        emp.name,
        tag(roleOf(office,emp).title) +
          ` <span class="md-pill ${lvlCls}">${e(lvlLabel)}</span> ` +
          tag(webLabel) +
          small(` ${t('并发','Conc')} ${assigned[0]?.used ?? 0}/${emp.concurrency} · ${statsLine}`) +
          (emp.specialty ? `<div class="chips">${String(emp.specialty).split(/[、,，/]+/).filter(Boolean).slice(0,5).map(s=>tag(s.trim())).join('')}</div>` : '') +
          (emp.persona ? p(emp.persona) : '') +
          small(projectNames.length ? t('派驻：','Assigned: ') + projectNames.join(' · ') : t('可派驻项目','Ready for assignment')),
        `<button type="button" class="secondary" data-person="${e(emp.id)}" data-member-tab="profile">${t('查看履历','View Dossier')}</button>` +
        button(t('编辑人设','Edit Agent'),'companyEmployee',emp.id)
      )
    }).join('') || empty(t('给第一位 Agent 起个名字，选一个工作室岗位。','Name your first agent and assign a studio role.')),button(t('聘用员工','Hire Agent'),'companyEmployee'))
    if (page==='portfolio') return block(t('工作室项目', 'Studio Projects'),projects(office),button(t('下发项目','New Engineering Project'),'companyIssue'))
    const step=employees.length ? t('和团队一起开始一个项目', 'Start a Project with Your Team') : t('新建项目或组建软件团队', 'Launch a Project or Build Your Team')
    return `<section class="company-intro"><div><h2>${e(step)}</h2>
      <p>${employees.length
        ? t('写下项目目标，选择负责的员工。支持自动初始化 Git 仓库并启动双停点流水线。', 'Describe your goal and pick agents. Supports auto Git init and gated delivery pipelines.')
        : t('可以直接发起工程项目（将自动配齐默认 Studio 角色团队），或先连接大模型并自定义 Agent 名册。', 'Launch a project immediately (auto-assigning default Studio roles), or connect an LLM provider first.')}</p>
      <div class="row">${button(t('新建工程项目','New Engineering Project'),'companyIssue')}${button(t('配置模型连接','Connect LLM Provider'),'companyModelConnection')}${employees.length ? '' : button(t('聘用员工','Hire Agent'),'companyEmployee')}${go(t('查看岗位预设','Role Presets'),'roles')}</div>
      </div></section><div class="company-counts">${[['roles',t('岗位预设','Roles'),roles.length],['employees',t('在册员工','Agents'),employees.length],['portfolio',t('工作室项目','Projects'),office.projects.length]].map(([target,label,count])=>`<button data-page="${target}"><span>${e(label)}</span><strong>${count}</strong></button>`).join('')}</div>
      <div class="office-grid">${block(t('岗位与分工','Roles & Routing'),roles.map(r=>item(r.title,small(r.model_connection_name ? `${t('内置 Agent','Built-in Agent')} · ${r.bound_model ?? r.model}` : JSON.parse(r.skills).map(k=>skillName(office,k)).join(' · ')),small(t(`${employees.filter(x=>x.role_id===r.id).length} 位员工`, `${employees.filter(x=>x.role_id===r.id).length} agents`)))).join(''),go(t('管理岗位','Manage Roles'),'roles'))}
      <div>${block(t('工作室项目','Studio Projects'),projects(office),go(t('项目中心','All Projects'),'portfolio'))}${block(t('员工名册','Roster'),employees.slice(0,6).map(x=>item(x.name,small(roleOf(office,x).title))).join('') || empty(t('还没有在册员工（立项时可自动分配默认角色）。','No custom agents yet (default Studio roles auto-assign on project launch).')),go(t('管理员工','Manage Roster'),'employees'))}</div></div>`
  }

  function form(action,key,office,selected) {
    const {company,roles,employees,skills,assignments,connections=[]}=office
    switch(action) {
      case 'companyName': return openForm(t('工作室设置','Studio Settings'),action,[field('name',t('工作室名称','Studio Name'),{value:company.name})],{expected:company.revision})
      case 'companyModelConnection': {
        const presetKey = typeof key === 'string' && key.startsWith('preset:') ? key.slice('preset:'.length) : ''
        const preset = presetKey && Object.hasOwn(MODEL_PROVIDER_PRESETS, presetKey) ? MODEL_PROVIDER_PRESETS[presetKey] : null
        const c = preset ? null : connections.find(x => x.id === key)
        const defaults = c ?? preset ?? MODEL_PROVIDER_PRESETS.deepseek
        const defaultConnName = defaults.nameEn ? t(defaults.name, defaults.nameEn) : (defaults.name ?? t('DeepSeek 主连接', 'DeepSeek Primary'))
        const catalogOptions = (Array.isArray(c?.catalog) ? c.catalog : []).filter(m => m.chat !== false)
        const datalist = catalogOptions.length
          ? `<datalist id="conn-model-list">${catalogOptions.map(m => `<option value="${e(m.id)}">${e(`[${m.tierLabel || m.tier || 'L2'}] ${m.id}`)}</option>`).join('')}</datalist>`
          : ''
        const presetStrip = !c
          ? `<div class="dsh-preset-bar" role="group" aria-label="${t('快捷选择模型厂商','Select Model Provider Preset')}">${Object.values(MODEL_PROVIDER_PRESETS).map(pr =>
              `<button type="button" class="dsh-preset-chip${(preset?.id ?? 'deepseek') === pr.id ? ' is-active' : ''}" data-model-preset="${e(pr.id)}">${e(t(pr.label, pr.labelEn || pr.label))}</button>`
            ).join('')}</div>`
          : ''
        return openForm(c ? t('编辑模型连接','Edit Model Connection') : t('添加模型连接','Add Model Connection'), action, [
          ...(presetStrip ? [presetStrip] : []),
          field('name',t('连接名称','Connection Name'),{value:defaultConnName,placeholder:t('例如 DeepSeek / Claude 网关','e.g. DeepSeek / Claude Gateway')}),
          field('protocol',t('接口协议','Protocol'),{choices:getProtocols(),value:defaults.protocol ?? 'openai'}),
          field('baseUrl','Base URL',{value:defaults.baseUrl ?? 'https://api.deepseek.com/v1',placeholder:'https://api.deepseek.com/v1'}),
          field('apiKey',t('API Key（推荐直接填写，AES-256-GCM 仅本机加密保存；Ollama 可留空）','API Key (AES-256-GCM encrypted locally; leave blank for Ollama)'),{
            type:'password',
            required:false,
            value:'',
            placeholder:c?.hasStoredSecret ? t(`已本机加密保存（${c.secretPreview || '***'}），留空保持不变`, `Encrypted locally (${c.secretPreview || '***'}); leave blank to keep`) : t('sk-...（留空则自动读取下方环境变量）','sk-... (or leave blank to read env var below)'),
            help:t('密钥仅保存在本机应用数据目录，绝不写入项目代码仓库或提交记录。','Stored encrypted in your local app data folder only — never committed to repos.'),
          }),
          field('credentialEnv',t('或使用环境变量名（可选，优先于本地保存密钥）','Or Env Var Name (optional; overrides stored key)'),{required:false,value:defaults.credentialEnv ?? '',placeholder:'DEEPSEEK_API_KEY'}),
          field('defaultModel',t('默认模型 ID','Default Model ID'),{value:defaults.defaultModel ?? 'deepseek-chat',placeholder:'deepseek-reasoner / claude-sonnet-4-5 / gpt-4o',list:catalogOptions.length?'conn-model-list':''}),
          ...(datalist ? [datalist] : []),
          ...(c?.hasStoredSecret ? [checkbox('clearStoredSecret',t('清除当前连接已本地加密保存的 API Key','Clear stored encrypted API key for this connection'), false)] : []),
          checkbox('thinking',t('为规划、审查与编码开启推理思考（推荐）','Enable reasoning/thinking for planning, review & coding (recommended)'), c ? c.thinking : (defaults.thinking !== false)),
          checkbox('smartBindRoles',t('保存后按推荐等级智能分配 5 个岗位（L3→研发/产品/测试，L1→PM/运营）','Auto-bind 5 Studio roles by tier after saving (L3->Eng/PM/QA, L1->Mgr/Ops)'), !c),
          checkbox('fetchCatalog',t('保存时自动拉取并分级模型目录 (/v1/models)','Fetch & tier model catalog on save (/v1/models)'), true),
          checkbox('liveTest',t('保存时发送一次真实往返探测','Run live round-trip probe on save'), false),
        ], { id: c?.id ?? '' }, t('支持浏览器零配置直填 Key（本地加密保存）或读取环境变量；保存后可按 L3/L2/L1 推荐等级自动绑定全部岗位。','Enter an API key directly (AES-256-GCM local encryption) or reference an env var. Auto-binds Studio roles across L3/L2/L1 tiers.'))
      }
      case 'companyRoleModel': {
        const r = roles.find(x => x.id === key)
        if (!connections.length) return openDetail(t('绑定模型','Bind Model'), p(t('请先添加一个模型连接，再绑定到岗位。','Add a model connection first before binding a role.')) + button(t('＋ 添加模型连接','+ Add Model Connection'),'companyModelConnection'))
        const boundConn = connections.find(c => c.id === r.model_connection_id) ?? connections[0]
        const catalogMap = new Map()
        for (const c of [boundConn, ...connections]) {
          for (const m of (Array.isArray(c?.catalog) ? c.catalog : [])) {
            if (m.chat !== false && !catalogMap.has(m.id)) catalogMap.set(m.id, m)
          }
        }
        const allModels = [...catalogMap.values()]
        const preferL3 = ['engineering', 'product', 'qa', 'design'].includes(r.id)
        const suggested = allModels.find(m => m.tier === (preferL3 ? 'L3' : 'L1')) ?? allModels[0]
        const hint = preferL3
          ? t(`岗位建议：L3 旗舰推理（深度编码与多步工具调用）${suggested ? ` · 当前推荐 ${suggested.id}` : ''}`, `Recommended: L3 Reasoning (deep coding & multi-step tools)${suggested ? ` · Suggested: ${suggested.id}` : ''}`)
          : t(`岗位建议：L1 极速交互（低延迟流式群聊与简报）${suggested ? ` · 当前推荐 ${suggested.id}` : ''}`, `Recommended: L1 Fast (low-latency chat & briefings)${suggested ? ` · Suggested: ${suggested.id}` : ''}`)
        const datalist = allModels.length
          ? `<datalist id="role-model-list">${allModels.map(m => `<option value="${e(m.id)}">${e(`[${m.tierLabel || m.tier || 'L2'}] ${m.id}`)}</option>`).join('')}</datalist>`
          : ''
        return openForm(t(`为岗位绑定模型 · ${r.title}`, `Bind Model · ${r.title}`), action, [
          field('connectionId',t('模型连接','Model Connection'),{choices:connections.map(c => [c.id, `${c.name} (${c.protocol})`]), value:r.model_connection_id ?? connections[0].id}),
          field('model',t('模型 ID（可下拉按推荐等级选择，留空沿用连接默认）','Model ID (leave blank to use connection default)'),{required:false, value:r.bound_model ?? r.model, placeholder:'deepseek-reasoner / claude-sonnet-4-5', list:allModels.length?'role-model-list':''}),
          ...(datalist ? [datalist] : []),
          field('toolProfile',t('工具权限级别','Tool Permission Profile'),{choices:getToolProfiles(), value:r.tool_profile ?? (r.id === 'engineering' ? 'scoped_write' : r.id === 'qa' ? 'qa_verify' : 'readonly')}),
          checkbox('thinking',t('开启推理思考','Enable Thinking / Reasoning'), r.bound_thinking !== 0),
        ], { roleId: r.id }, hint)
      }
      case 'companyRole': {
        const r=roles.find(x=>x.id===key)
        return openForm(r?t('编辑岗位预设','Edit Role Preset'):t('新增岗位','New Role Preset'),action,[
          field('title',t('岗位名称','Role Title'),{value:r?.title}),field('instructions',t('岗位职责','Instructions'),{type:'area',value:r?.instructions}),
          field('model',t('默认模型标识','Default Model ID'),{value:r?.model ?? 'deepseek-chat',placeholder:'deepseek-reasoner / claude-sonnet-4-5'}),
          choices('skills',t('预设 Skill','Default Skills'),skills.map(s=>[s.id,s.title]),r?JSON.parse(r.skills):[]),
        ],{id:r?.id ?? crypto.randomUUID(),adapter:r?.adapter ?? 'opencode',expected:r?.version ?? 0},r?t('新版本用于后续派驻。已在项目中的成员保留派驻时的版本。','New version applies to future assignments; active project members retain their assigned revision.'):'')
      }
      case 'companyConnection': {
        const r=roles.find(x=>x.id===key)
        return openForm(t('连接外部 CLI（可选）','Connect External CLI (Optional)'),action,[
          field('executable',t('本机可执行文件的绝对路径','Executable Absolute Path'),{value:r.executable}),
          field('credentialEnv',t('API Key 环境变量名','API Key Env Var'),{value:r.credential_env,placeholder:r.adapter==='dsh'?'DEEPSEEK_API_KEY':'ANTHROPIC_API_KEY'}),
        ],{roleId:r.id,adapter:r.adapter},`${r.title} · ${adapterName(r.adapter)}${t('（仅在希望复用本机订阅 CLI 时需要配置）。',' (only needed when reusing a local CLI runner).')}`)
      }
      case 'companyMCPServer': {
        const s = (office.mcpServers ?? []).find(x => x.id === key)
        const presets = !s
          ? `<fieldset><legend>${t('一键套用常用调研 / 浏览器 MCP 模板','Quick MCP Templates')}</legend><div class="row">
              <button type="button" class="secondary" data-mcp-preset="tavily">${t('Tavily 联网搜索','Tavily Search')}</button>
              <button type="button" class="secondary" data-mcp-preset="brave">${t('Brave 联网搜索','Brave Search')}</button>
              <button type="button" class="secondary" data-mcp-preset="context7">${t('Context7 框架文档','Context7 Docs')}</button>
              <button type="button" class="secondary" data-mcp-preset="playwright">${t('Playwright 浏览器操作','Playwright Browser')}</button>
            </div></fieldset>`
          : ''
        return openForm(s ? t('编辑 MCP 服务','Edit MCP Server') : t('挂载外部 MCP 服务','Add MCP Server'), action, [
          ...(presets ? [presets] : []),
          field('name',t('服务名称','Server Name'),{value:s?.name ?? '',placeholder:'Tavily Search / Context7 / Playwright MCP'}),
          field('command',t('可执行文件绝对路径','Executable Command Path'),{value:s?.command ?? '',placeholder:'/opt/homebrew/bin/npx'}),
          field('args',t('启动参数（一行一个）','Arguments (one per line)'),{type:'lines',required:false,value:(s?.args ?? []).join('\n'),placeholder:'-y\ntavily-mcp@latest'}),
          field('envKeys',t('需透传的凭据环境变量名（一行一个）','Env Var Names to Pass Through (one per line)'),{type:'lines',required:false,value:(s?.envKeys ?? []).join('\n'),placeholder:'TAVILY_API_KEY'}),
          checkbox('enabled',t('启用该 MCP 服务（规划调研与研发执行时自动挂载）','Enable this MCP server for planning & coding'), s ? s.enabled : true),
          checkbox('probeTools',t('保存时立即握手并探测工具列表','Handshake and probe tools on save'), true),
        ], { id: s?.id ?? '' }, t('支持任何标准 stdio MCP Server（JSON-RPC 2.0）。已启用服务会自动挂载给产品调研（plan/kickoff）与研发执行；仅透传白名单环境变量名，不落盘密钥。','Supports standard stdio MCP servers (JSON-RPC 2.0). Only whitelisted env var names are passed; raw secrets are never written to project files.'))
      }
      case 'companyEmployee': {
        const emp=employees.find(x=>x.id===key)
        const mcps = office.mcpServers ?? []
        let curMcpIds = ['*']
        try { const parsed = JSON.parse(String(emp?.allowed_mcp_ids || '["*"]')); if (Array.isArray(parsed)) curMcpIds = parsed } catch {}
        const mcpField = mcps.length
          ? choices('allowedMcpIds', t('允许该员工调用的外部 MCP 服务（勾选 * 表示不限制）','Allowed MCP Servers (* allows all enabled)'), [['*', t('全部已启用 MCP（默认）','All Enabled MCPs (Default)')], ...mcps.map(s => [s.id, s.name])], curMcpIds)
          : field('allowedMcpIds', t('允许调用的 MCP 服务范围（填 * 代表全部，留空代表禁用）','Allowed MCP Scope (* for all, blank to disable)'), { required: false, value: curMcpIds.join(', '), placeholder: '*' })
        return openForm(emp?t('编辑员工档案、人设与权限','Edit Agent Profile & Permissions'):t('聘用员工','Hire Studio Agent'),action,[
          field('name',t('员工姓名','Agent Name'),{value:emp?.name,placeholder:'Sora / Maya / Ethan / Claire'}),
          field('roleId',t('工作室岗位','Studio Role'),{choices:roles.map(r=>[r.id,r.title+' · '+(r.bound_model ?? r.model)]),value:emp?.role_id}),
          field('autonomyLevel',t('信任与自主等级（Trust / Autonomy Level）','Trust / Autonomy Level'),{choices:[
            ['intern',t('L1 实习生（仅建议：写操作与委派执行前必须老板确认）','L1 Intern (Suggest-only: requires approval before writes or delegation)')],
            ['partner',t('L2 正式搭档（平衡自主：可直接执行原型/修订委派，发布停点仍人工把关）','L2 Partner (Balanced: executes prototypes/revisions; stage gates remain human-approved)')],
            ['principal',t('L3 核心骨干（高度自主：可自动闭环团队评审对齐并直接推进）','L3 Principal (High autonomy: drives multi-step reviews & delivery)')],
          ],value:emp?.autonomy_level ?? 'partner'}),
          field('concurrency',t('跨项目并发上限','Concurrency Limit'),{type:'number',value:emp?.concurrency ?? 1}),
          checkbox('webAccess',t('允许该员工使用联网检索工具（web_search / web_fetch）','Allow web_search / web_fetch tools'), emp ? emp.web_access !== 0 : true),
          mcpField,
          field('specialty',t('个人专长与标签（用顿号分隔）','Specialties & Tags'),{required:false,value:emp?.specialty ?? '',placeholder:t('例如 票务高密度视觉、暗色舞台交互、WCAG 对比度把关','e.g. High-density data UI, WCAG contrast, API verification')}),
          field('persona',t('沟通风格与工作流派（跨项目持续生效）','Persona & Communication Style'),{type:'area',required:false,value:emp?.persona ?? '',placeholder:t('例如 审美克制严谨、反对廉价紫粉渐变；审方案直指体验断链并附带具体色值与窄屏断点建议。','e.g. Concise, adversarial reviewer; flags broken UX flows with concrete token & responsive fixes.')}),
        ],{id:emp?.id ?? crypto.randomUUID(),expected:emp?.revision ?? 0})
      }
      case 'companyEmployeeKnowledge': {
        const emp=employees.find(x=>x.id===key)
        return openForm(t(`为 ${emp?.name ?? '员工'} 添加专属私有知识库`, `Add Private Knowledge for ${emp?.name ?? 'Agent'}`), action, [
          field('kind', t('知识类型','Kind'), { choices: [
            ['playbook', t('岗位方法手册（Playbook / SOP）','Playbook / SOP')],
            ['reference', t('专属规范文档（Design Tokens / 架构规范）','Reference (Tokens / Architecture Spec)')],
            ['checklist', t('自检核对清单（Checklist）','Verification Checklist')],
            ['glossary', t('业务术语与上下文词表（Glossary）','Domain Glossary')],
          ], value: 'playbook' }),
          field('title', t('知识标题','Title'), { placeholder: t('例如 票务高并发锁座架构 SOP / 暗色舞台组件对比度手册','e.g. Concurrency Locking SOP / Contrast Checklist') }),
          field('content', t('知识正文（仅注入给该员工，其他岗位不可见）','Content (private to this agent only)'), { type: 'area', placeholder: t('写明该员工专属的 SOP 步骤、规范参数、验收红线或案例模板…','Document SOP steps, constraints, or QA thresholds for this agent…') }),
          checkbox('enabled', t('启用并自动注入该员工的所有对话、规划、评审与执行上下文','Enable and inject into this agent context automatically'), true),
        ], { employeeId: key }, t(`专属知识库与「个人记忆」互补：记忆记零散偏好与教训，知识库装结构化长篇 SOP，且严格隔离在 ${emp?.name ?? '该员工'} 私有视野内。`, `Private knowledge complements personal memories with structured SOPs scoped strictly to ${emp?.name ?? 'this agent'}.`))
      }
      case 'companyEmployeeMemory': {
        const emp=employees.find(x=>x.id===key)
        return openForm(t(`给 ${emp?.name ?? '员工'} 添加跨项目个人记忆`, `Add Cross-Project Memory for ${emp?.name ?? 'Agent'}`),action,[
          field('kind',t('记忆类别','Memory Category'),{choices:[
            ['preference',t('老板偏好（审美/技术栈/沟通习惯）','Owner Preference (Aesthetic / Stack / Style)')],
            ['lesson',t('踩坑教训（过往项目防复发规则）','Lesson Learned (Regression Prevention)')],
            ['skill',t('拿手手艺（专属方法论与套路）','Craft Method (Playbook / Pattern)')],
            ['style',t('风格规范（语言口吻与输出偏好）','Output & Tone Style')],
          ],value:'preference'}),
          field('title',t('记忆标题','Title'),{placeholder:t('例如 坚决避免紫粉霓虹渐变，暗色正文对比度 ≥4.5:1','e.g. Enforce WCAG >=4.5:1 contrast; zero purple neon gradients')}),
          field('body',t('具体规则与执行细则（跨项目自动带入对话、规划、评审与编码）','Rule Details (applied across projects)'),{type:'area',placeholder:t('写明具体做法、触发条件或反例，例如：所有金额与倒计时必须使用 tabular-nums 等宽数字…','Specify concrete behavior and examples…')}),
          checkbox('pinned',t('置顶为该员工核心工作准则','Pin as core agent rule'), true),
        ],{employeeId:key},t('保存后将跨项目永久跟随该员工生效；你也可以直接在私聊/群聊里说「记住……」让她自动沉淀。','Persists across all projects for this agent.'))
      }
      case 'companyOwnerPreference': {
        return openForm(t('添加老板全局偏好（全员同步生效）','Add Global Owner Preference (Studio-Wide)'), action, [
          field('category', t('偏好领域','Category'), { choices: [
            ['aesthetic', t('视觉审美（配色/对比度/组件规范）','Visual Aesthetic (Palette / Contrast / Components)')],
            ['engineering', t('工程规范（技术栈/架构/接口契约）','Engineering Standards (Stack / Contracts)')],
            ['product', t('产品设计（PRD 结构/交互原则）','Product Design (PRD / UX Flows)')],
            ['communication', t('沟通协作（汇报风格/停点习惯）','Communication & Gate Preferences')],
          ], value: 'aesthetic' }),
          field('title', t('偏好标题','Title'), { placeholder: t('例如 坚决拒绝廉价紫粉霓虹渐变，保持克制高信息密度','e.g. Keep flat Geist/Linear hierarchy; never nest cards') }),
          field('body', t('具体规则（将自动注入给全员对话、规划、评审、原型与代码编写）','Rule (injected across all agents)'), { type: 'area', placeholder: t('写明全员必须统一遵守的标准…','Specify studio-wide policy rules…') }),
          checkbox('pinned', t('标为核心红线','Pin as hard guardrail'), true),
        ], {}, t('添加后无需逐个叮嘱，Maya / Sora / Ethan / Claire / Noah 会立即全员同步遵守。','Applies immediately across all studio agents.'))
      }
      case 'companyProactiveJob': {
        const emp=employees.find(x=>x.id===key)
        const defaultKind = emp?.role_id === 'pm' ? 'studio_briefing' : emp?.role_id === 'product' ? 'competitor_watch' : 'blocker_nudge'
        return openForm(t(`为 ${emp?.name ?? '员工'} 配置主动巡检任务`, `Schedule Proactive Watch for ${emp?.name ?? 'Agent'}`),action,[
          field('kind',t('巡检类型','Watch Kind'),{choices:[
            ['studio_briefing',t('工作室主动简报（汇总全盘卡点与待拍板项 → 发到工作室总群）','Studio Briefing (summarize blockers & pending gates -> Lobby)')],
            ['competitor_watch',t('联网竞品巡检（调用 web_search 追踪竞品动态 → 发到私聊）','Competitor Watch (web_search updates -> DM)')],
            ['blocker_nudge',t('卡点与高危评审提醒（检查阻塞项并提建议 → 发到私聊）','Blocker & High-Severity Nudge (-> DM)')],
            ['custom_watch',t('自定义主动巡检（支持联网检索 → 发到私聊）','Custom Scheduled Watch (with web search -> DM)')],
          ],value:defaultKind}),
          field('title',t('巡检任务标题','Schedule Title'),{placeholder:defaultKind==='studio_briefing'?t('每日工作室简报与卡点巡检','Daily Studio Briefing & Blockers'):t('行业竞品动态巡检','Competitor Release Watch')}),
          field('prompt',t('每次巡检要重点关注什么','Focus Prompt'),{type:'area',placeholder:defaultKind==='studio_briefing'?t('盘点当前待停点确认的方案、双评审高危项以及建议负责人今天最先拍板的一件事。','Summarize pending gates, high-severity review findings, and today’s top decision.'):t('检索竞品近期产品与架构更新，输出 3 条可借鉴建议与出处链接。','Search recent updates and output 3 actionable recommendations with source links.')}),
          field('intervalMinutes',t('巡检周期','Interval'),{choices:[
            ['60',t('每 1 小时','Every 1 hour')],
            ['360',t('每 6 小时','Every 6 hours')],
            ['1440',t('每天 1 次（推荐）','Daily (Recommended)')],
            ['10080',t('每周 1 次','Weekly')],
          ],value:'1440'}),
          checkbox('runImmediately',t('保存后立即执行一次巡检','Run first check immediately after saving'), true),
        ],{employeeId:key},t('开启后该员工会按周期自主工作并主动发起汇报消息，无需你每次手动催问。','Once enabled, this agent runs periodically and posts concise briefings automatically.'))
      }
      case 'companyAssign':
      case 'companyIssue': {
        const isNew=action==='companyIssue'
        const available=employees.filter(emp=>isNew || !assignments.some(a=>a.project_id===selected && a.employee_id===emp.id))
        if (!isNew && !available.length) return openDetail(t('增派员工','Assign Studio Member'),
          p(employees.length?t('在册员工均已派驻本项目。','All studio agents are already assigned to this project.'):t('请先聘用一位员工，再为项目选择执行团队。','Hire an agent first before assigning them to this project.'))+button(t('聘用员工','Hire Agent'),'companyEmployee'))
        const roster=available.length
          ? choices('employees',t('派驻员工','Assign Agents'),available.map(emp=>[emp.id,emp.name+' · '+roleOf(office,emp).title]), available.map(emp=>emp.id))
          : `<p class="message">${e(t('当前尚未聘用自定义员工；创建项目时将自动配备默认 Studio 角色团队（Product / Builder / QA）。','No custom studio agents hired yet — default Studio roles (Product, Builder, QA) will be auto-assigned on project creation.'))}</p>`
        return openForm(isNew?t('新建工程项目','New Engineering Project'):t('从工作室增派员工','Assign Studio Agent'),action,[
          ...(isNew?[
            field('name',t('项目名称','Project Name'),{placeholder:t('例如 贸易进销存 ERP','e.g. Support Copilot / Order Console')}),
            field('goal',t('项目目标','Project Goal'),{type:'area',placeholder:t('描述你想交付的完整产品能力与验收标准…','Describe what you want to build and its acceptance criteria…')}),
            field('rootDirectory',t('本机项目目录','Project Directory'),{placeholder:t('/Users/.../my-project（不存在可自动创建）','/Users/.../my-project (created automatically if missing)')}),
            checkbox('autoInitRepo',t('自动初始化本地 Git 主仓库并授予团队读写权限（免手工绑仓配命令）','Auto-initialize local Git repo and grant workspace permissions'), true),
            checkbox('autoPipeline',t('创建后自动启动流水线','Start delivery pipeline automatically'), true),
            checkbox('preClarify',t('先执行 Gate 0 多维需求澄清访谈再写 PRD（推荐：商业/规模/部署/对接/范围先对齐再落文档）','Run Gate 0 requirement clarification before writing PRD (recommended)'), true),
            field('gateMode',t('关键节点审批停点模式','Approval Gate Mode'),{choices:[
              ['standard',t('严谨模式 · 3 停点（推荐：需求 → 架构设计 → 最终交付）','Standard · 3 Gates (PRD -> Architecture -> Delivery)')],
              ['milestone',t('里程碑全审（需求 → 架构 → 每个里程碑 Check+评审 → 交付）','Full Milestone Gates (PRD -> Arch -> Per-Milestone QA -> Delivery)')],
              ['fast',t('极速模式 · 2 停点（需求 → 最终交付）','Fast · 2 Gates (PRD -> Delivery)')],
            ], value:'standard'}),
            field('previewCommand',t('本地预览启动命令（可选，留空自动识别）','Preview Start Command (optional; auto-detected if blank)'),{required:false,placeholder:t('例如 npm run dev 或 python3 -B server.py','e.g. npm run dev or node src/server.mjs')}),
          ]:[]),roster,
        ],{projectId:isNew?crypto.randomUUID():selected},t('确认后直接进入项目工作区。','Creates the project and opens the project workspace.'))
      }
    }
  }
  return {view,form,modelConnectionsBlock,osAndMcpBlock,ownerProfileBlock}
}
