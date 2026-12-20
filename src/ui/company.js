export const companyPages = {company:'工作室总览',roles:'岗位预设',employees:'员工名册',portfolio:'项目中心'}

export const MODEL_PROVIDER_PRESETS = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    name: 'DeepSeek 主连接',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    credentialEnv: 'DEEPSEEK_API_KEY',
    defaultModel: 'deepseek-chat',
    thinking: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI / 兼容网关',
    name: 'OpenAI 主连接',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    credentialEnv: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o',
    thinking: false,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    name: 'Claude 主连接',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    credentialEnv: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-sonnet-4-5',
    thinking: true,
  },
  ollama: {
    id: 'ollama',
    label: '本机 Ollama（免 Key）',
    name: '本机 Ollama',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    credentialEnv: '',
    defaultModel: 'qwen2.5-coder:14b',
    thinking: false,
  },
}

const PROTOCOLS = [
  ['openai','OpenAI 兼容（DeepSeek / OpenAI / 网关）'],
  ['anthropic','Anthropic（Claude）'],
  ['ollama','Ollama（本机免 Key）'],
]
const TOOL_PROFILES = [
  ['readonly','只读分析（产品 / PM / 运营）'],
  ['scoped_write','受控读写与自测（研发）'],
  ['qa_verify','只读源码与验证（测试）'],
]

export function companyInterface({e,button,block,empty,tag,small,item,p,field,openForm,openDetail}) {
  const go = (label,page) => `<button class="secondary" data-page="${page}">${e(label)}</button>`
  const roleOf = (office,employee) => office.roles.find(r=>r.id===employee.role_id)
  const skillName = (office,key) => office.skills.find(s=>s.id===key)?.title ?? key
  const adapterName = kind => kind === 'dsh' ? 'DeepSeek Harness' : 'OpenCode'
  const profileName = p => ({readonly:'只读分析',scoped_write:'受控读写自测',qa_verify:'验证取证'}[p] ?? p)

  const tierBadge = (tier, label) => tier ? `<span class="tag tier-${e(tier.toLowerCase())}">${e(label || tier)}</span>` : ''

  function executorEvidence(role) {
    if (role.model_connection_id) {
      return (role.bound_tier ? `<div class="chips">${tierBadge(role.bound_tier, role.bound_tier_label)}</div>` : '') +
        small(`内置多步 Agent · ${role.model_connection_name ?? role.model_connection_id} / ${role.bound_model ?? role.model}`) +
        small(`${role.bound_thinking ? '已开启推理思考' : '标准响应'} · ${profileName(role.tool_profile)}`)
    }
    if (!role.probe) return ''
    const check=JSON.parse(role.probe)
    const credential=check.credentialAvailable===undefined?'未检测':check.credentialAvailable?'已读取引用':'缺少环境变量'
    const isolation=check.isolatedRunAvailable===undefined?'未检测':check.isolatedRunAvailable?'可用':'不可用'
    return small('外部 CLI · 凭据 '+credential+' / 受限执行 '+isolation)
  }

  const choices = (name,label,options,selected=[]) => `<fieldset><legend>${e(label)}</legend><div class="choice-list">${options.map(([key,title])=>
    `<label><input type="checkbox" name="${e(name)}" value="${e(key)}"${selected.includes(key)?' checked':''}><span>${e(title)}</span></label>`).join('')}</div></fieldset>`

  const checkbox = (name,label,checked=true) =>
    `<label class="check-row"><input type="checkbox" name="${e(name)}" value="on"${checked?' checked':''}><span>${e(label)}</span></label>`

  function modelConnectionsBlock(office) {
    const conns = office.connections ?? []
    const rows = conns.map(c => {
      const probeText = c.probe?.reachable === true ? `已连通 · ${c.probe.returnedModel ?? c.defaultModel}`
        : c.probe?.reachable === false ? `探测失败 · ${c.probe.error ?? ''}`
        : c.hasStoredSecret ? `本地加密凭据就绪 (${c.secretPreview || '已保存'})`
        : c.credentialReady ? (c.protocol === 'ollama' ? '本机模式就绪' : '环境变量凭据就绪')
        : `待配置 Key（可直接编辑加密填写或设置 ${c.credentialEnv || 'API Key'}）`
      const catalogList = Array.isArray(c.catalog) ? c.catalog : []
      const chatModels = catalogList.filter(m => m.chat !== false)
      const l3Count = chatModels.filter(m => m.tier === 'L3').length
      const l2Count = chatModels.filter(m => m.tier === 'L2').length
      const l1Count = chatModels.filter(m => m.tier === 'L1').length
      const catalogText = catalogList.length ? ` · 已同步 ${catalogList.length} 个模型（L3:${l3Count} / L2:${l2Count} / L1:${l1Count}）` : ''
      const highlight = [
        ...chatModels.filter(m => m.tier === 'L3').slice(0, 3),
        ...chatModels.filter(m => m.tier === 'L2').slice(0, 2),
        ...chatModels.filter(m => m.tier === 'L1').slice(0, 3),
      ]
      const previewChips = highlight.map(m => {
        const b = m.benchmark
        const benchText = b
          ? (b.ok ? ` · ${(b.ttftMs / 1000).toFixed(1)}s${b.supportsTools ? ' · 工具✓' : ' · 无工具'}${b.supportsReasoning ? ' · 思考✓' : ''}` : ' · 校准失败')
          : ''
        return `<span class="tag tier-${e((m.tier || 'l2').toLowerCase())}">${e(m.tier || 'L2')} · ${e(m.id)}${e(benchText)}</span>`
      }).join('')
      return item(c.name, `${tag(c.protocol)} ${small(`${c.defaultModel} · ${c.thinking ? '思考开' : '标准'}${catalogText}`)}${p(`${c.baseUrl} · ${probeText}`)}${previewChips ? `<div class="chips">${previewChips}</div>` : ''}`,
        `<button type="button" class="sm-primary" data-quick-action="companyAutoBindRoles" data-id="${e(c.id)}">智能分配岗位</button>` +
        `<button type="button" class="secondary" data-quick-action="companyBenchmarkModels" data-id="${e(c.id)}">实测校准</button>` +
        `<button type="button" class="secondary" data-quick-action="companyFetchModels" data-id="${e(c.id)}">拉取目录</button>` +
        button('编辑 / 探测','companyModelConnection',c.id))
    }).join('')
    return block('模型连接（3 级推荐路由 · 内置多步 Agent）', rows || empty('添加一个 API 连接（DeepSeek / Claude / OpenAI / Ollama），即可按 L3/L2/L1 推荐等级一键智能分配全部岗位。'),
      button('＋ 添加模型连接','companyModelConnection'))
  }

  function osAndMcpBlock(office) {
    const os = office.osInfo
    const runtimeTags = os ? Object.entries(os.runtimes ?? {}).filter(([,v]) => v).map(([k,v]) => tag(`${k} ${String(v).replace(/^v/,'').slice(0,18)}`)).join('') : ''
    const osCard = os ? item(
      `本机系统 · ${os.platform} (${os.arch})`,
      `${tag(os.sandboxAvailable ? 'macOS 沙箱可用' : '受限工作区隔离')} ${small(`${os.cpus} 核 · 可用内存 ${os.freeMemGB}/${os.totalMemGB} GB`)}${p(`内置工具能力（${(os.builtinTools ?? []).length} 项）：文件读写/Patch、AST Repo Map、Glob 搜索、受控 Shell、Git Diff、公开网页抓取、实时 Todo`)}${runtimeTags ? `<div class="chips">${runtimeTags}</div>` : ''}`,
      ''
    ) : ''
    const mcps = office.mcpServers ?? []
    const mcpRows = mcps.map(s => {
      const tools = Array.isArray(s.toolsCache) ? s.toolsCache : []
      const statusTag = s.enabled ? (s.lastError ? '连接异常' : `已启用 · ${tools.length} 个工具`) : '已停用'
      const toolChips = tools.slice(0, 6).map(t => tag(t.name)).join('')
      return item(
        s.name,
        `${tag(statusTag)} ${small(`${s.command} ${(s.args ?? []).join(' ')}`)}${s.lastError ? p(s.lastError) : ''}${toolChips ? `<div class="chips">${toolChips}</div>` : ''}`,
        `<button type="button" class="secondary" data-quick-action="companyProbeMCP" data-id="${e(s.id)}">探测工具</button>` +
        button('编辑','companyMCPServer',s.id) +
        `<button type="button" class="secondary" data-quick-action="companyDeleteMCPServer" data-id="${e(s.id)}">删除</button>`
      )
    }).join('')
    const skills = office.availableSkills ?? []
    const skillChips = skills.map(s => `<span class="tag tier-${s.source === 'builtin' ? 'l3' : s.source === 'project' ? 'l2' : 'l1'}" title="${e(s.description)}">${e(s.name)} · ${e(s.source === 'builtin' ? '内置' : s.source === 'project' ? '项目' : '本机')}</span>`).join('')
    const skillsCard = skills.length ? item(
      `开放 SKILL.md 技能库（渐进式按需加载 · ${skills.length} 项）`,
      `${p('Agent 启动仅读取名称与简介，执行时按需调用 load_skill 加载完整 SOP（含内置质量门禁技能与本机 ~/.agents/skills）。')}<div class="chips">${skillChips}</div>`,
      ''
    ) : ''
    return block('操作系统环境、SKILL.md 与外部工具 (OS / Skills / MCP)', osCard + skillsCard + (mcpRows || empty(`尚未在设置挂载外部 MCP 服务（亦可通过项目 .mcp.json 自动发现 stdio / HTTP MCP）。内置 ${(os.builtinTools ?? []).length || 21} 项 OS/Skill 工具（含 AST Repo Map / Patch / 受控 Shell / Git Diff / 网页抓取 / load_skill）已默认就绪。`)),
      button('＋ 挂载 MCP 服务','companyMCPServer'))
  }

  function projects(office) {
    return office.projects.map(project=>{
      const staff=office.assignments.filter(a=>a.project_id===project.projectId).map(a=>office.employees.find(x=>x.id===a.employee_id)?.name)
      return item(project.name,small(staff.length ? '工作室派驻 · '+staff.join('、') : '可从工作室名册增派员工'),
        `<button data-project="${e(project.projectId)}">进入项目</button>`)
    }).join('') || empty('组建团队后，下发第一个项目。')
  }

  function ownerProfileBlock(office) {
    const prefs = office.ownerPreferences ?? []
    const catMeta = {
      aesthetic: ['视觉审美', 'p0'],
      engineering: ['工程规范', 'must'],
      product: ['产品设计', 'opt'],
      communication: ['沟通协作', 'defer'],
    }
    const rows = prefs.map(pr => {
      const [cLabel, cCls] = catMeta[pr.category] ?? [pr.category, 'defer']
      return item(
        `${pr.pinned ? '[置顶] ' : ''}${pr.title}`,
        `<span class="md-pill ${cCls}">${e(cLabel)}</span>${small('　来源：' + (pr.source || '老板设定') + ' · 全员自动注入')}${p(pr.body)}`,
        `<button type="button" class="secondary" data-quick-action="companyDeleteOwnerPreference" data-id="${e(pr.id)}">移除</button>`
      )
    }).join('')
    return block(
      `老板全局偏好（Owner Profile · ${prefs.length} 条 · 全员同步遵守）`,
      rows || empty('尚未设定老板全局偏好。这里记录的审美红线、技术偏好或沟通习惯会自动注入全员；也可以从员工记忆一键升为全员偏好。'),
      button('＋ 添加全局偏好', 'companyOwnerPreference')
    )
  }

  const AUTONOMY_META = {
    intern: ['L1 实习生·仅建议', 'opt'],
    partner: ['L2 正式搭档', 'must'],
    principal: ['L3 核心骨干', 'p0'],
  }

  function formatMcpScope(emp, mcpServers) {
    let ids = ['*']
    try { const parsed = JSON.parse(String(emp?.allowed_mcp_ids || '["*"]')); if (Array.isArray(parsed)) ids = parsed } catch {}
    if (ids.includes('*')) return '全部已启用 MCP'
    if (!ids.length) return '禁止外部 MCP'
    const names = ids.map(id => (mcpServers ?? []).find(s => s.id === id || s.name === id)?.name ?? id)
    return `仅限 ${names.join('、')}`
  }

  function view(page,office) {
    const {roles,employees,assignments}=office
    if (page==='roles') return modelConnectionsBlock(office) + block('工作室岗位',`<div class="role-grid">${roles.map(role=>`<article class="role-card">
      <header><h3>${e(role.title)}</h3>${tag('v'+role.version)}</header>${p(role.instructions)}
      <div class="chips">${JSON.parse(role.skills).map(k=>tag(skillName(office,k))).join('')}</div>
      ${role.model_connection_id ? '' : small(adapterName(role.adapter)+' · '+role.model)}
      ${role.model_connection_id ? '' : small(role.executor_version ? '已登记 '+role.executor_version : '未绑定模型连接')}
      ${executorEvidence(role)}
      <div class="row">${button('绑定模型','companyRoleModel',role.id)}${button('编辑职责','companyRole',role.id)}<button type="button" class="ghost" data-form="companyConnection" data-id="${e(role.id)}">外部 CLI</button></div>
      </article>`).join('')}</div>`,button('新增岗位','companyRole'))
    if (page==='employees') return ownerProfileBlock(office) + block('工作室员工（Person Agent 团队）',employees.map(emp=>{
      const assigned=assignments.filter(a=>a.employee_id===emp.id)
      const projectNames=assigned.map(a=>office.projects.find(p=>p.projectId===a.project_id)?.name)
      const st = (office.employeeStats ?? {})[emp.id] ?? {}
      const knowCount = (office.employeeKnowledge ?? []).filter(k => k.employee_id === emp.id && k.enabled).length
      const [lvlLabel, lvlCls] = AUTONOMY_META[emp.autonomy_level || 'partner'] ?? AUTONOMY_META.partner
      const webLabel = emp.web_access === 0 ? '离线模式' : '联网已开'
      const statsLine = `项目 ${st.projectsCount ?? assigned.length} · 评审 ${st.reviewsCount ?? 0}（拦高危 ${st.highFindingsCount ?? 0}）· 记忆 ${st.memoriesCount ?? 0} · 知识库 ${knowCount}`
      return item(
        emp.name,
        tag(roleOf(office,emp).title) +
          ` <span class="md-pill ${lvlCls}">${e(lvlLabel)}</span> ` +
          tag(webLabel) +
          small(`　并发 ${assigned[0]?.used ?? 0} / ${emp.concurrency} · ${statsLine}`) +
          (emp.specialty ? `<div class="chips">${String(emp.specialty).split(/[、,，/]+/).filter(Boolean).slice(0,5).map(s=>tag(s.trim())).join('')}</div>` : '') +
          (emp.persona ? p(emp.persona) : '') +
          small(projectNames.length ? '派驻：' + projectNames.join(' · ') : '可派驻项目'),
        `<button type="button" class="secondary" data-person="${e(emp.id)}" data-member-tab="profile">查看履历</button>` +
        button('编辑人设','companyEmployee',emp.id)
      )
    }).join('') || empty('给第一位 Agent 起个名字，选一个工作室岗位。'),button('聘用员工','companyEmployee'))
    if (page==='portfolio') return block('工作室项目',projects(office),button('下发项目','companyIssue'))
    const step=employees.length ? '和团队一起开始一个项目' : '组建你的软件团队'
    return `<section class="company-intro"><div><h2>${e(step)}</h2>
      <p>${employees.length?'写下项目目标，选择负责的员工。支持自动初始化 Git 仓库并启动双停点流水线。':'先配置一个模型连接（无需外部 CLI），再聘用你的具名 Agent 团队。'}</p>
      <div class="row">${employees.length?button('下发项目','companyIssue'):button('聘用员工','companyEmployee')}${button('配置模型连接','companyModelConnection')}${go('查看岗位预设','roles')}</div>
      </div></section><div class="company-counts">${[['roles','岗位预设',roles.length],['employees','在册员工',employees.length],['portfolio','工作室项目',office.projects.length]].map(([target,label,count])=>`<button data-page="${target}"><span>${label}</span><strong>${count}</strong></button>`).join('')}</div>
      <div class="office-grid">${block('岗位与分工',roles.map(r=>item(r.title,small(r.model_connection_name ? `内置 Agent · ${r.bound_model ?? r.model}` : JSON.parse(r.skills).map(k=>skillName(office,k)).join(' · ')),small(employees.filter(x=>x.role_id===r.id).length+' 位员工'))).join(''),go('管理岗位','roles'))}
      <div>${block('工作室项目',projects(office),go('项目中心','portfolio'))}${block('员工名册',employees.slice(0,6).map(x=>item(x.name,small(roleOf(office,x).title))).join('') || empty('还没有在册员工。'),go('管理员工','employees'))}</div></div>`
  }

  function form(action,key,office,selected) {
    const {company,roles,employees,skills,assignments,connections=[]}=office
    switch(action) {
      case 'companyName': return openForm('工作室设置',action,[field('name','工作室名称',{value:company.name})],{expected:company.revision})
      case 'companyModelConnection': {
        const presetKey = typeof key === 'string' && key.startsWith('preset:') ? key.slice('preset:'.length) : ''
        const preset = presetKey && Object.hasOwn(MODEL_PROVIDER_PRESETS, presetKey) ? MODEL_PROVIDER_PRESETS[presetKey] : null
        const c = preset ? null : connections.find(x => x.id === key)
        const defaults = c ?? preset ?? MODEL_PROVIDER_PRESETS.deepseek
        const catalogOptions = (Array.isArray(c?.catalog) ? c.catalog : []).filter(m => m.chat !== false)
        const datalist = catalogOptions.length
          ? `<datalist id="conn-model-list">${catalogOptions.map(m => `<option value="${e(m.id)}">${e(`[${m.tierLabel || m.tier || 'L2'}] ${m.id}`)}</option>`).join('')}</datalist>`
          : ''
        const presetStrip = !c
          ? `<div class="dsh-preset-bar" role="group" aria-label="快捷选择模型厂商">${Object.values(MODEL_PROVIDER_PRESETS).map(pr =>
              `<button type="button" class="dsh-preset-chip${(preset?.id ?? 'deepseek') === pr.id ? ' is-active' : ''}" data-model-preset="${e(pr.id)}">${e(pr.label)}</button>`
            ).join('')}</div>`
          : ''
        return openForm(c ? '编辑模型连接' : '添加模型连接', action, [
          ...(presetStrip ? [presetStrip] : []),
          field('name','连接名称',{value:defaults.name ?? 'DeepSeek 主连接',placeholder:'例如 DeepSeek / Claude 网关'}),
          field('protocol','接口协议',{choices:PROTOCOLS,value:defaults.protocol ?? 'openai'}),
          field('baseUrl','Base URL',{value:defaults.baseUrl ?? 'https://api.deepseek.com/v1',placeholder:'https://api.deepseek.com/v1'}),
          field('apiKey','API Key（推荐直接填写，AES-256-GCM 仅本机加密保存；Ollama 可留空）',{
            type:'password',
            required:false,
            value:'',
            placeholder:c?.hasStoredSecret ? `已本机加密保存（${c.secretPreview || '***'}），留空保持不变` : 'sk-...（留空则自动读取下方环境变量）',
            help:'密钥仅保存在本机应用数据目录，绝不写入项目代码仓库或提交记录。',
          }),
          field('credentialEnv','或使用环境变量名（可选，优先于本地保存密钥）',{required:false,value:defaults.credentialEnv ?? '',placeholder:'DEEPSEEK_API_KEY'}),
          field('defaultModel','默认模型 ID',{value:defaults.defaultModel ?? 'deepseek-chat',placeholder:'deepseek-v4-pro / deepseek-reasoner / claude-sonnet-4-5',list:catalogOptions.length?'conn-model-list':''}),
          ...(datalist ? [datalist] : []),
          ...(c?.hasStoredSecret ? [checkbox('clearStoredSecret','清除当前连接已本地加密保存的 API Key', false)] : []),
          checkbox('thinking','为规划、审查与编码开启推理思考（推荐）', c ? c.thinking : (defaults.thinking !== false)),
          checkbox('smartBindRoles','保存后按推荐等级智能分配 5 个岗位（L3→研发/产品/测试，L1→PM/运营）', !c),
          checkbox('fetchCatalog','保存时自动拉取并分级模型目录 (/v1/models)', true),
          checkbox('liveTest','保存时发送一次真实往返探测', false),
        ], { id: c?.id ?? '' }, '支持浏览器零配置直填 Key（本地加密保存）或读取环境变量；保存后可按 L3/L2/L1 推荐等级自动绑定全部岗位。')
      }
      case 'companyRoleModel': {
        const r = roles.find(x => x.id === key)
        if (!connections.length) return openDetail('绑定模型', p('请先添加一个模型连接，再绑定到岗位。') + button('＋ 添加模型连接','companyModelConnection'))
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
          ? `岗位建议：L3 旗舰推理（深度编码与多步工具调用）${suggested ? ` · 当前推荐 ${suggested.id}` : ''}`
          : `岗位建议：L1 极速交互（低延迟流式群聊与简报）${suggested ? ` · 当前推荐 ${suggested.id}` : ''}`
        const datalist = allModels.length
          ? `<datalist id="role-model-list">${allModels.map(m => `<option value="${e(m.id)}">${e(`[${m.tierLabel || m.tier || 'L2'}] ${m.id}`)}</option>`).join('')}</datalist>`
          : ''
        return openForm('为岗位绑定模型 · ' + r.title, action, [
          field('connectionId','模型连接',{choices:connections.map(c => [c.id, `${c.name} (${c.protocol})`]), value:r.model_connection_id ?? connections[0].id}),
          field('model','模型 ID（可下拉按推荐等级选择，留空沿用连接默认）',{required:false, value:r.bound_model ?? r.model, placeholder:'例如 deepseek-v4-pro', list:allModels.length?'role-model-list':''}),
          ...(datalist ? [datalist] : []),
          field('toolProfile','工具权限级别',{choices:TOOL_PROFILES, value:r.tool_profile ?? (r.id === 'engineering' ? 'scoped_write' : r.id === 'qa' ? 'qa_verify' : 'readonly')}),
          checkbox('thinking','开启推理思考', r.bound_thinking !== 0),
        ], { roleId: r.id }, hint)
      }
      case 'companyRole': {
        const r=roles.find(x=>x.id===key)
        return openForm(r?'编辑岗位预设':'新增岗位',action,[
          field('title','岗位名称',{value:r?.title}),field('instructions','岗位职责',{type:'area',value:r?.instructions}),
          field('model','默认模型标识',{value:r?.model ?? 'deepseek-chat',placeholder:'deepseek-reasoner / claude-sonnet-4-5'}),
          choices('skills','预设 Skill',skills.map(s=>[s.id,s.title]),r?JSON.parse(r.skills):[]),
        ],{id:r?.id ?? crypto.randomUUID(),adapter:r?.adapter ?? 'opencode',expected:r?.version ?? 0},r?'新版本用于后续派驻。已在项目中的成员保留派驻时的版本。':'')
      }
      case 'companyConnection': {
        const r=roles.find(x=>x.id===key)
        return openForm('连接外部 CLI（可选）',action,[
          field('executable','本机可执行文件的绝对路径',{value:r.executable}),
          field('credentialEnv','API Key 环境变量名',{value:r.credential_env,placeholder:r.adapter==='dsh'?'DEEPSEEK_API_KEY':'ANTHROPIC_API_KEY'}),
        ],{roleId:r.id,adapter:r.adapter},r.title+' · '+adapterName(r.adapter)+'（仅在希望复用本机订阅 CLI 时需要配置）。')
      }
      case 'companyMCPServer': {
        const s = (office.mcpServers ?? []).find(x => x.id === key)
        const presets = !s
          ? `<fieldset><legend>一键套用常用调研 / 浏览器 MCP 模板</legend><div class="row">
              <button type="button" class="secondary" data-mcp-preset="tavily">Tavily 联网搜索</button>
              <button type="button" class="secondary" data-mcp-preset="brave">Brave 联网搜索</button>
              <button type="button" class="secondary" data-mcp-preset="context7">Context7 框架文档</button>
              <button type="button" class="secondary" data-mcp-preset="playwright">Playwright 浏览器操作</button>
            </div></fieldset>`
          : ''
        return openForm(s ? '编辑 MCP 服务' : '挂载外部 MCP 服务', action, [
          ...(presets ? [presets] : []),
          field('name','服务名称',{value:s?.name ?? '',placeholder:'例如 Tavily Search / Context7 / Playwright MCP'}),
          field('command','可执行文件绝对路径',{value:s?.command ?? '',placeholder:'/opt/homebrew/bin/npx 或 /usr/local/bin/npx'}),
          field('args','启动参数（一行一个）',{type:'lines',required:false,value:(s?.args ?? []).join('\n'),placeholder:'-y\ntavily-mcp@latest'}),
          field('envKeys','需透传的凭据环境变量名（一行一个）',{type:'lines',required:false,value:(s?.envKeys ?? []).join('\n'),placeholder:'TAVILY_API_KEY'}),
          checkbox('enabled','启用该 MCP 服务（规划调研与研发执行时自动挂载）', s ? s.enabled : true),
          checkbox('probeTools','保存时立即握手并探测工具列表', true),
        ], { id: s?.id ?? '' }, '支持任何标准 stdio MCP Server（JSON-RPC 2.0）。已启用服务会自动挂载给产品调研（plan/kickoff）与研发执行；仅透传白名单环境变量名，不落盘密钥。')
      }
      case 'companyEmployee': {
        const emp=employees.find(x=>x.id===key)
        const mcps = office.mcpServers ?? []
        let curMcpIds = ['*']
        try { const parsed = JSON.parse(String(emp?.allowed_mcp_ids || '["*"]')); if (Array.isArray(parsed)) curMcpIds = parsed } catch {}
        const mcpField = mcps.length
          ? choices('allowedMcpIds', '允许该员工调用的外部 MCP 服务（勾选 * 表示不限制）', [['*', '全部已启用 MCP（默认）'], ...mcps.map(s => [s.id, s.name])], curMcpIds)
          : field('allowedMcpIds', '允许调用的 MCP 服务范围（填 * 代表全部，留空代表禁用）', { required: false, value: curMcpIds.join(', '), placeholder: '*' })
        return openForm(emp?'编辑员工档案、人设与权限':'聘用员工',action,[
          field('name','员工姓名',{value:emp?.name,placeholder:'例如 Sora / Maya'}),
          field('roleId','工作室岗位',{choices:roles.map(r=>[r.id,r.title+' · '+(r.bound_model ?? r.model)]),value:emp?.role_id}),
          field('autonomyLevel','信任与自主等级（Trust / Autonomy Level）',{choices:[
            ['intern','L1 实习生（仅建议：写操作与委派执行前必须老板确认）'],
            ['partner','L2 正式搭档（平衡自主：可直接执行原型/修订委派，发布停点仍人工把关）'],
            ['principal','L3 核心骨干（高度自主：可自动闭环团队评审对齐并直接推进）'],
          ],value:emp?.autonomy_level ?? 'partner'}),
          field('concurrency','跨项目并发上限',{type:'number',value:emp?.concurrency ?? 1}),
          checkbox('webAccess','允许该员工使用联网检索工具（web_search / web_fetch）', emp ? emp.web_access !== 0 : true),
          mcpField,
          field('specialty','个人专长与标签（用顿号分隔）',{required:false,value:emp?.specialty ?? '',placeholder:'例如 票务高密度视觉、暗色舞台交互、WCAG 对比度把关'}),
          field('persona','沟通风格与工作流派（跨项目持续生效）',{type:'area',required:false,value:emp?.persona ?? '',placeholder:'例如 审美克制严谨、反对廉价紫粉渐变；审方案直指体验断链并附带具体色值与窄屏断点建议。'}),
        ],{id:emp?.id ?? crypto.randomUUID(),expected:emp?.revision ?? 0})
      }
      case 'companyEmployeeKnowledge': {
        const emp=employees.find(x=>x.id===key)
        return openForm(`为 ${emp?.name ?? '员工'} 添加专属私有知识库`, action, [
          field('kind', '知识类型', { choices: [
            ['playbook', '岗位方法手册（Playbook / SOP）'],
            ['reference', '专属规范文档（Design Tokens / 架构规范）'],
            ['checklist', '自检核对清单（Checklist）'],
            ['glossary', '业务术语与上下文词表（Glossary）'],
          ], value: 'playbook' }),
          field('title', '知识标题', { placeholder: '例如 票务高并发锁座架构 SOP / 暗色舞台组件对比度手册' }),
          field('content', '知识正文（仅注入给该员工，其他岗位不可见）', { type: 'area', placeholder: '写明该员工专属的 SOP 步骤、规范参数、验收红线或案例模板…' }),
          checkbox('enabled', '启用并自动注入该员工的所有对话、规划、评审与执行上下文', true),
        ], { employeeId: key }, `专属知识库与「个人记忆」互补：记忆记零散偏好与教训，知识库装结构化长篇 SOP，且严格隔离在 ${emp?.name ?? '该员工'} 私有视野内。`)
      }
      case 'companyEmployeeMemory': {
        const emp=employees.find(x=>x.id===key)
        return openForm(`给 ${emp?.name ?? '员工'} 添加跨项目个人记忆`,action,[
          field('kind','记忆类别',{choices:[
            ['preference','老板偏好（审美/技术栈/沟通习惯）'],
            ['lesson','踩坑教训（过往项目防复发规则）'],
            ['skill','拿手手艺（专属方法论与套路）'],
            ['style','风格规范（语言口吻与输出偏好）'],
          ],value:'preference'}),
          field('title','记忆标题',{placeholder:'例如 坚决避免紫粉霓虹渐变，暗色正文对比度 ≥4.5:1'}),
          field('body','具体规则与执行细则（跨项目自动带入对话、规划、评审与编码）',{type:'area',placeholder:'写明具体做法、触发条件或反例，例如：所有金额与倒计时必须使用 tabular-nums 等宽数字…'}),
          checkbox('pinned','置顶为该员工核心工作准则', true),
        ],{employeeId:key},'保存后将跨项目永久跟随该员工生效；你也可以直接在私聊/群聊里说「记住……」让她自动沉淀。')
      }
      case 'companyOwnerPreference': {
        return openForm('添加老板全局偏好（全员同步生效）', action, [
          field('category', '偏好领域', { choices: [
            ['aesthetic', '视觉审美（配色/对比度/组件规范）'],
            ['engineering', '工程规范（技术栈/架构/接口契约）'],
            ['product', '产品设计（PRD 结构/交互原则）'],
            ['communication', '沟通协作（汇报风格/停点习惯）'],
          ], value: 'aesthetic' }),
          field('title', '偏好标题', { placeholder: '例如 坚决拒绝廉价紫粉霓虹渐变，保持克制高信息密度' }),
          field('body', '具体规则（将自动注入给全员对话、规划、评审、原型与代码编写）', { type: 'area', placeholder: '写明全员必须统一遵守的标准…' }),
          checkbox('pinned', '标为核心红线', true),
        ], {}, '添加后无需逐个叮嘱，Maya / Sora / Ethan / Claire / Noah 会立即全员同步遵守。')
      }
      case 'companyProactiveJob': {
        const emp=employees.find(x=>x.id===key)
        const defaultKind = emp?.role_id === 'pm' ? 'studio_briefing' : emp?.role_id === 'product' ? 'competitor_watch' : 'blocker_nudge'
        return openForm(`为 ${emp?.name ?? '员工'} 配置主动巡检任务`,action,[
          field('kind','巡检类型',{choices:[
            ['studio_briefing','工作室主动简报（汇总全盘卡点与待拍板项 → 发到工作室总群）'],
            ['competitor_watch','联网竞品巡检（调用 web_search 追踪竞品动态 → 发到私聊）'],
            ['blocker_nudge','卡点与高危评审提醒（检查阻塞项并提建议 → 发到私聊）'],
            ['custom_watch','自定义主动巡检（支持联网检索 → 发到私聊）'],
          ],value:defaultKind}),
          field('title','巡检任务标题',{placeholder:defaultKind==='studio_briefing'?'每日工作室简报与卡点巡检':'大麦/猫眼/Ticketmaster 竞品动态巡检'}),
          field('prompt','每次巡检要重点关注什么',{type:'area',placeholder:defaultKind==='studio_briefing'?'盘点当前待停点确认的方案、双评审高危项以及建议负责人今天最先拍板的一件事。':'联网检索大麦网、猫眼演出与 Ticketmaster 近期票务体验或候补/实名功能更新，输出 3 条可借鉴建议与出处链接。'}),
          field('intervalMinutes','巡检周期',{choices:[
            ['60','每 1 小时'],
            ['360','每 6 小时'],
            ['1440','每天 1 次（推荐）'],
            ['10080','每周 1 次'],
          ],value:'1440'}),
          checkbox('runImmediately','保存后立即执行一次巡检', true),
        ],{employeeId:key},'开启后该员工会按周期自主工作并主动发起汇报消息，无需你每次手动催问。')
      }
      case 'companyAssign':
      case 'companyIssue': {
        const isNew=action==='companyIssue'
        const available=employees.filter(emp=>isNew || !assignments.some(a=>a.project_id===selected && a.employee_id===emp.id))
        if (!available.length) return openDetail(isNew?'下发项目':'增派员工',
          p(employees.length?'在册员工均已派驻本项目。':'请先聘用一位员工，再为项目选择执行团队。')+button('聘用员工','companyEmployee'))
        const roster=choices('employees','派驻员工',available.map(emp=>[emp.id,emp.name+' · '+roleOf(office,emp).title]), available.map(emp=>emp.id))
        return openForm(isNew?'下发项目':'从工作室增派员工',action,[
          ...(isNew?[
            field('name','项目名称',{placeholder:'例如 贸易进销存 ERP'}),
            field('goal','项目目标',{type:'area',placeholder:'描述你想交付的完整产品能力与验收标准…'}),
            field('rootDirectory','本机项目目录',{placeholder:'/Users/.../my-project（不存在可自动创建）'}),
            checkbox('autoInitRepo','自动初始化本地 Git 主仓库并授予团队读写权限（免手工绑仓配命令）', true),
            checkbox('autoPipeline','创建后自动启动流水线', true),
            checkbox('preClarify','先执行 Gate 0 多维需求澄清访谈再写 PRD（推荐：商业/规模/部署/对接/范围先对齐再落文档）', true),
            field('gateMode','关键节点审批停点模式',{choices:[
              ['standard','严谨模式 · 3 停点（推荐：需求 → 架构设计 → 最终交付）'],
              ['milestone','里程碑全审（需求 → 架构 → 每个里程碑 Check+评审 → 交付）'],
              ['fast','极速模式 · 2 停点（需求 → 最终交付）'],
            ], value:'standard'}),
            field('previewCommand','本地预览启动命令（可选，留空自动识别）',{required:false,placeholder:'例如 npm run dev 或 python3 -B server.py'}),
          ]:[]),roster,
        ],{projectId:isNew?crypto.randomUUID():selected},'确认后直接进入项目群。')
      }
    }
  }
  return {view,form,modelConnectionsBlock,osAndMcpBlock,ownerProfileBlock}
}
