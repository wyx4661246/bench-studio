// ============================================================================
// Studio Modal Forms, Detail Dialogs & Prototype Sandbox Viewer
// Strict CSP safe · Bilingual EN/ZH via t() & uiLocale()
// ============================================================================

import { t } from './i18n.js'
import { dsIcon } from './ui-kit.js'
import {
  renderPrdQualityBanner,
  renderPrdDiagramBoard,
  renderPrdInteractiveChoices,
} from './diagrams.js'

export function createModalControllers({
  dialog,
  byId,
  token,
  getSid,
  getSelected,
  getBoard,
  getOffice,
  getProjects,
  getFilesState,
  api,
  scoped,
  perform,
  refresh,
  companyForm,
  applyDomI18n,
  renderMarkdown,
  helpers,
  maps,
}) {
  const { e, pretty, tag, empty, button, item, p, small, pre, details, status, memberName, issue, task, run, attemptsOf } = helpers
  const { analysisKinds, analysisOutcomes } = maps

  function field(name, label, options = {}) {
    const { value = '', type = 'text', required = true, choices: optChoices, help = '', placeholder = '', list = '' } = options
    const autoAttr = type === 'password' ? ' autocomplete="off"' : ''
    const attributes = `name="${e(name)}"${required ? ' required' : ''}${list ? ` list="${e(list)}"` : ''}${autoAttr}`
    const control = optChoices
      ? `<select ${attributes}>${optChoices.map(([key, title]) => `<option value="${e(key)}"${String(key) === String(value) ? ' selected' : ''}>${e(title)}</option>`).join('')}</select>`
      : ['area', 'json', 'lines'].includes(type)
        ? `<textarea ${attributes} data-shape="${type}" placeholder="${e(placeholder)}">${e(type === 'json' && typeof value === 'object' ? pretty(value) : value)}</textarea>`
        : `<input ${attributes} type="${type}" value="${e(value)}" placeholder="${e(placeholder)}">`
    return `<label>${e(label)}${control}${help ? small(help) : ''}</label>`
  }

  function choices(name, label, options, picked = []) {
    return `<fieldset><legend>${e(label)}</legend><div class="choice-list">${options.map(([key, title]) =>
      `<label class="check-row"><input type="checkbox" name="${e(name)}" value="${e(key)}"${picked.includes(key) ? ' checked' : ''}><span>${e(title)}</span></label>`,
    ).join('')}</div></fieldset>`
  }

  const optional = options => ({ required: false, ...options })
  const repChoices = () => (getBoard()?.repos ?? []).map(x => [x.repoId, x.repoId])
  const members = () => [['', t('自动匹配', 'Auto Match')], ...(getBoard()?.members ?? []).map(x => [x.id, x.name])]
  const select = (optChoices, value = '') => ({ choices: optChoices, value })
  const area = (value = '', help = '') => ({ type: 'area', value, help })
  const data = (value, help = '') => ({ type: 'json', value, help })
  const lines = (value = '') => ({ type: 'lines', value })
  const number = value => ({ type: 'number', value })
  const row = (list, id) => (list ?? []).find(x => x.id === id)
  const role = id => (getBoard()?.roles ?? []).find(x => x.id === id)

  function openForm(title, action, fields, fixed = {}, description = '', wide = false) {
    dialog.classList.toggle('is-wide', Boolean(wide))
    dialog.classList.remove('is-proto')
    byId('dialog-view').innerHTML = `<div class="heading"><h2>${e(title)}</h2><button type="button" class="secondary" data-action="close">${t('关闭', 'Close')}</button></div>${description ? p(description) : ''}
    <form class="form" data-submit="${e(action)}">${fields.join('')}<p role="status" class="muted form-error"></p>
    <div class="row"><button type="submit">${t('确认', 'Confirm')}</button></div></form>`
    dialog.querySelector('form').payload = fixed
    applyDomI18n(byId('dialog-view'))
    if (!dialog.open) dialog.showModal()
  }

  function openDetail(title, content, wide = false) {
    dialog.classList.toggle('is-wide', Boolean(wide))
    dialog.classList.remove('is-proto')
    byId('dialog-view').innerHTML = `<div class="heading"><h2>${e(title)}</h2><button type="button" class="secondary" data-action="close">${t('关闭', 'Close')}</button></div>${content}`
    applyDomI18n(byId('dialog-view'))
    if (!dialog.open) dialog.showModal()
  }

  function openPrototypeModal(protoId, fallbackTitle) {
    const office = getOffice()
    const titleFallback = fallbackTitle || t('可交互产品原型', 'Interactive Prototype')
    const meta = (office?.prototypes ?? []).find(pr => pr.id === protoId)
    const title = meta?.title || titleFallback
    const isArch = meta?.theme_id === 'arch-panorama'
    const src = '/api/prototype-view?' + new URLSearchParams({ id: protoId, token, studio: getSid() })
    const presetInfo = (office?.designPresets ?? []).find(d => d.id === meta?.theme_id)
    const badgeLabel = isArch
      ? t('商业级全景架构图 · 可点击钻取', 'Interactive Architecture Panorama')
      : (presetInfo ? presetInfo.name : (meta?.theme_id || 'dark-stage'))
    const content = `<div class="proto-toolbar">
        <div class="row">${tag(badgeLabel)}${meta?.project_id ? small(t('关联项目：', 'Project: ') + meta.project_id) : ''}</div>
        <div class="row">
          <button type="button" class="is-active" data-proto-viewport="desktop">${t('桌面 1280px', 'Desktop 1280px')}</button>
          <button type="button" class="secondary" data-proto-viewport="mobile">${t('手机 390px', 'Mobile 390px')}</button>
          <button type="button" class="secondary" data-proto-reload="${e(src)}">${t('↺ 重置试玩', '↺ Reset')}</button>
          <a class="button-link" href="${e(src)}" target="_blank" rel="noopener">${isArch ? t('新标签全屏演示 ↗', 'Open Fullscreen ↗') : t('新标签全屏试玩 ↗', 'Open in New Tab ↗')}</a>
        </div>
      </div>
      <div class="proto-stage" data-proto-stage>
        <iframe class="proto-frame" sandbox="allow-scripts" src="${e(src)}" title="${e(title)}"></iframe>
      </div>`
    const out = openDetail(`${isArch ? t('🏛️ 架构全景图预览', 'Architecture Panorama') : t('🎨 交互原型预览', 'Interactive Prototype')} · ${title}`, content, true)
    dialog.classList.add('is-proto')
    return out
  }

  async function actionForm(form, key, extra, renderBrief) {
    const board = getBoard()
    const office = getOffice()
    const projects = getProjects()
    const selected = getSelected()
    const filesState = getFilesState()

    if (form === 'studioCreate') {
      return openForm(
        t('新建工作室', 'New Studio Workspace'),
        'studioCreate',
        [field('name', t('工作室名称', 'Workspace Name'))],
        {},
        t('新工作室自带六类岗位预设（含 UI 设计师），成员、项目和会话独立保存。', 'Creates an isolated workspace with default product, design, engineering & QA role presets.'),
      )
    }
    if (form === 'brief') return openDetail(t('项目简报', 'Project Brief'), renderBrief())
    if (form.startsWith('company')) return companyForm(form, key, office, selected)

    switch (form) {
      case 'ask': {
        const available = board.members.filter(m => {
          const r = board.roles.find(ro => ro.id === m.role_id && ro.version === m.role_version)
          return r && (!m.employee_id || JSON.parse(r.skills).includes(extra))
        })
        if (!available.length) {
          return openDetail(
            analysisKinds[extra] || extra,
            p(t('项目需要一位具备这项 Skill 的成员。', 'Assign a studio agent with this capability skill first.')) +
            button(t('从工作室增派员工', 'Assign Studio Agent'), 'companyAssign'),
          )
        }
        const modelSources = extra === 'independent' ? [] : (await api(scoped('sources', { q: '' }))).filter(s => s.status === 'model')
        const sourcePicker = modelSources.length
          ? `<fieldset><legend>${t('附带已授权资料（可选）', 'Attach Authorized Sources (Optional)')}</legend><div class="choice-list">${modelSources.map(s => `<label class="check-row"><input type="checkbox" name="sourcePick" value="${e(s.id)}"><span>${e(s.label)}</span></label>`).join('')}</div></fieldset>`
          : ''
        return openForm(
          analysisKinds[extra] || extra,
          'ask',
          [
            field('memberId', t('执行成员', 'Assigned Member'), select(available.map(x => [x.id, x.name]))),
            ...(['kickoff', 'rubric', 'quote'].includes(extra) ? [field('goal', t('原始目标或核查要求', 'Goal or Review Criteria'), area())] : []),
            ...(sourcePicker ? [sourcePicker] : []),
          ],
          {
            kind: extra,
            ...(extra === 'review'
              ? { proposalId: key, digest: row(board.proposals, key).digest, issueId: row(board.proposals, key).issue_id }
              : key ? { [extra === 'engineering' ? 'repoId' : extra === 'acceptance' ? 'runId' : 'issueId']: key } : {}),
          },
          extra === 'independent'
            ? t('任务包只包含已批准的首发承诺，严禁接触未批方案草稿。', 'Strict QA isolation: context includes approved commitments only, excluding draft proposals.')
            : t('选中的成员将用已配置的模型生成可审查的建议。', 'The assigned member will generate reviewable findings using their bound model.'),
        )
      }
      case 'analysis': {
        const x = row(board.analyses, key)
        const turns = attemptsOf(key)
        const latest = turns.at(-1)
        const trace = turns.map(a => details(t(`第 ${a.attempt} 轮 · `, `Attempt ${a.attempt} · `) + (analysisOutcomes[a.outcome] || a.outcome), a.detail + '\n' + t('提示词摘要 ', 'Prompt digest ') + a.prompt_digest)).join('')
        return openDetail(
          analysisKinds[x.kind] || x.kind,
          tag(x.state) +
          trace +
          board.analysisFollowups.filter(f => f.child_id === key || f.parent_id === key).map(f => p(f.child_id === key ? t('来源分析 · ', 'Parent analysis · ') + f.parent_id : t('答复后的分析 · ', 'Follow-up · ') + f.child_id)).join('') +
          p(x.detail) +
          pre(x.output) +
          (board.analysisQuestions.some(q => q.id === x.id) ? button(t('答复并重开分析', 'Answer & Resume'), 'answerAnalysis', x.id) : '') +
          (x.state === 'done' && (!latest || latest.outcome === 'accepted') && ['plan', 'independent'].includes(x.kind) ? button(t('检查并采纳', 'Inspect & Adopt'), 'adoptAnalysis', key) : ''),
        )
      }
      case 'adoptAnalysis': {
        const x = row(board.analyses, key)
        const content = x.output.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
        return openForm(t('检查并采纳建议', 'Inspect & Adopt Proposal'), 'adoptAnalysis', [field('content', t('结构化建议', 'Structured Output'), data(content))], { id: key }, t('方案会进入审批。未关联承诺的场景记为待澄清。', 'Creates an auditable proposal for approval. Unmapped scenarios stay queued for clarification.'))
      }
      case 'answerAnalysis': {
        const q = row(board.analysisQuestions, key)
        return openForm(
          t('答复 ', 'Reply to ') + memberName(q.member_id),
          'answerAnalysis',
          [field('answer', t('处理意见', 'Response'), area())],
          { id: key },
          q.detail + (q.kind === 'independent'
            ? t('。复跑只读取已批准承诺，新增业务范围请先在项目会议中确认。', '. Reruns read only approved commitments; confirm scope changes via meetings first.')
            : t('。系统用当前工单与已授权资料重新派给原成员。', '. Re-dispatches the issue and authorized sources to the original member.')),
        )
      }
      case 'analysisExit': return openForm(t('核查分析进程', 'Inspect Analysis Process'), 'analysisExit', [], { id: key })
      case 'feedback': return openForm(t('登记试用反馈', 'Log Trial Feedback'), 'feedback', [
        field('title', t('标题', 'Title')),
        field('source', t('来源', 'Source')),
        field('externalId', t('来源编号', 'External ID')),
        field('version', t('影响版本', 'Affected Version')),
        field('body', t('脱敏反馈', 'Redacted Feedback'), area()),
      ])
      case 'operations': {
        const x = row(board.operations, key)
        return openForm(t('设置周期复盘', 'Recurring Retrospective Cadence'), 'operationsPlan', [
          field('id', t('计划标识', 'Schedule ID'), { value: key }),
          field('title', t('名称', 'Title'), { value: x?.title }),
          field('intervalHours', t('间隔小时数', 'Interval (Hours)'), number(x?.interval_hours ?? 168)),
          field('enabled', t('状态', 'Status'), select([['on', t('启用', 'Enabled')], ['off', t('暂停', 'Paused')]], x && !x.enabled ? 'off' : 'on')),
        ], {}, t('工作台运行时检查计划，重开后将错过的区间汇总成一张复盘卡。', 'Checked on Studio activity; missed intervals are summarized on next launch.'))
      }
      case 'project': {
        const x = projects.find(pr => pr.projectId === key)
        const projectId = x?.projectId ?? crypto.randomUUID()
        return openForm(x ? t('编辑项目', 'Edit Project') : t('新建项目', 'New Project'), 'project', [
          field('name', t('项目名称', 'Project Name'), { value: x?.name }),
          field('rootDirectory', t('本机根目录', 'Local Root Directory'), { value: x?.rootDirectory, placeholder: t('/绝对路径', '/absolute/path/to/project') }),
          field('sourceDirectories', t('资料目录，一行一个', 'Context Directories (one per line)'), optional(lines(x?.sourceDirectories?.join('\n')))),
        ], { projectId, expectedRevision: x?.revision ?? 0 })
      }
      case 'repo': {
        const x = board.repos.find(r => r.repoId === key)
        return openForm(t('绑定 Git 工程', 'Attach Git Repository'), 'repo', [
          field('repoId', t('工程标识', 'Repo ID'), { value: x?.repoId }),
          field('directory', t('仓库根目录', 'Repository Directory'), { value: x?.directory }),
          field('baselineBranch', t('本地基线分支', 'Baseline Branch'), { value: x?.baselineBranch, placeholder: 'main' }),
        ], { expectedRevision: x?.revision ?? 0 })
      }
      case 'command': {
        const x = board.commands.find(r => r.id === key && r.repo_id === extra)
        return openForm(t('登记仓库命令', 'Register Verification Command'), 'command', [
          field('repoId', t('工程', 'Repository'), select(repChoices(), extra)),
          field('id', t('命令标识', 'Command ID'), { value: key }),
          field('executable', t('可执行文件绝对路径', 'Executable Path'), { value: x?.executable }),
          field('args', t('参数', 'Arguments (JSON Array)'), data(x ? JSON.parse(x.args) : [])),
          field('directory', t('相对工作目录', 'Working Subdirectory'), { value: x?.directory ?? '.' }),
          field('timeout', t('超时，毫秒', 'Timeout (ms)'), number(x?.timeout ?? 60000)),
        ])
      }
      case 'executor': {
        const x = row(board.executors, key)
        return openForm(t('配置与探测执行器', 'Configure & Probe Executor'), 'executor', [
          field('id', t('执行器标识', 'Executor ID'), { value: key }),
          field('kind', t('适配器', 'Adapter'), select([['opencode', 'OpenCode'], ['dsh', 'Bench Native Harness']], x?.kind)),
          field('executable', t('可执行文件绝对路径', 'Executable Path'), { value: x?.executable }),
          field('credentialEnv', t('API Key 环境变量名', 'API Key Env Var'), { value: x?.credential_env, placeholder: 'OPENAI_API_KEY' }),
        ], {}, t('保存时探测二进制版本和端侧隔离能力。密钥从运行服务的环境注入。', 'Probes executable version and isolation capabilities on save. Credentials stay host-env scoped.'))
      }
      case 'role': {
        const x = role(key)
        return openForm(t('保存角色预设', 'Save Role Preset'), 'role', [
          field('id', t('角色标识', 'Role ID'), { value: key }),
          field('title', t('岗位名称', 'Role Title'), { value: x?.title }),
          field('instructions', t('岗位职责', 'Instructions'), area(x?.instructions)),
          field('executorId', t('执行器', 'Executor'), select(board.executors.filter(ex => !board.companyBindings.some(b => b.local_executor === ex.id)).map(ex => [ex.id, ex.id]), x?.executor_id)),
          field('model', t('模型标识', 'Model ID'), { value: x?.model, placeholder: 'provider/model' }),
          field('skills', t('已发布 Skill 标识，一行一个', 'Published Skills (one per line)'), optional(lines(x ? JSON.parse(x.skills).join('\n') : ''))),
        ], { expected: x?.version ?? 0 })
      }
      case 'member': {
        const x = row(board.members, key)
        const grants = Object.fromEntries(board.grants.filter(g => g.member_id === key).map(g => [g.repo_id, g.access]))
        const repoGrantControls = board.repos.length
          ? `<fieldset><legend>${t('仓库读写授权', 'Repository Read/Write Grants')}</legend>${board.repos.map(r => `<div class="grant-row"><span>${e(r.repoId)}</span><select name="grant:${e(r.repoId)}"><option value=""${!grants[r.repoId] ? ' selected' : ''}>${t('无权限', 'None')}</option><option value="read"${grants[r.repoId] === 'read' ? ' selected' : ''}>${t('只读 (read)', 'Read-Only')}</option><option value="write"${grants[r.repoId] === 'write' ? ' selected' : ''}>${t('读写 (write)', 'Read / Write')}</option></select></div>`).join('')}</fieldset>`
          : p(t('当前项目尚未绑定工程仓库。', 'No repositories attached to this project yet.'))
        if (x?.employee_id) {
          return openForm(t('工程授权', 'Repository Permissions'), 'member', [repoGrantControls],
            { id: x.id, name: x.name, concurrency: x.concurrency, roleBinding: `${x.role_id}@${x.role_version}` }, x.name)
        }
        const labels = board.roles.filter(r => !board.companyBindings.some(b => b.local_role === r.id)).map(r => [`${r.id}@${r.version}`, `${r.title} · v${r.version}`])
        return openForm(t('保存具名成员', 'Save Project Member'), 'member', [
          field('id', t('成员标识', 'Member ID'), { value: key }),
          field('name', t('显示名', 'Display Name'), { value: x?.name }),
          field('roleBinding', t('角色版本', 'Role Binding'), select(labels, x ? `${x.role_id}@${x.role_version}` : '')),
          field('concurrency', t('并发上限', 'Max Concurrency'), number(x?.concurrency ?? 1)),
          repoGrantControls,
        ])
      }
      case 'issueDetails': {
        const x = issue(key)
        const original = board.messages.find(m => m.id === x.origin_message_id)
        return openDetail(x.title ?? x.id, p(original?.body ?? t('历史工单', 'Issue thread')) + board.proposals.filter(y => y.issue_id === key).map(y => item(t(`提案 v${y.ordinal}`, `Proposal v${y.ordinal}`), tag(y.status) + details(t('契约', 'Contract'), pretty(JSON.parse(y.content))))).join(''))
      }
      case 'spec': {
        const existing = board.proposals.find(r => r.issue_id === key)
        const initial = existing ? JSON.parse(existing.content) : {
          description: '',
          scenarios: [],
          rules: board.repos.slice(0, 1).map(rp => ({
            repoId: rp.repoId,
            paths: [],
            anchors: [],
            checks: board.commands.filter(c => c.repo_id === rp.repoId).slice(0, 1).map(c => ({ id: c.id, version: c.version })),
          })),
        }
        const rules = initial.rules.map(rl => ({ ...rl, anchors: rl.anchors.map(anchor => anchor.file ?? anchor) }))
        return openForm(t('提交方案审批', 'Submit Proposal for Approval'), 'spec', [
          field('description', t('方案、范围及验收预期', 'Proposal, Scope & Acceptance Criteria'), area(initial.description)),
          field('rules', t('工程契约', 'Engineering Rules'), data(rules, t('每个工程填允许路径、锁定文件和命令版本。路径填具体文件或目录。', 'Specify allowed write paths, anchor files, and verification command versions per repository.'))),
          field('scenarios', t('已登记验收场景 ID，一行一个', 'Verification Scenario IDs (one per line)'), optional(lines(initial.scenarios.join('\n')))),
        ], { issueId: key }, issue(key)?.title ?? '')
      }
      case 'task': return openForm(t('拆分交付任务', 'Split Delivery Task'), 'task', [
        field('title', t('任务名称', 'Task Title')),
        field('repoId', t('工程', 'Repository'), select(repChoices())),
        field('memberId', t('指定成员', 'Assignee'), optional(select(members()))),
        field('dependencies', t('依赖任务 ID，一行一个', 'Dependencies (Task IDs, one per line)'), optional(lines())),
      ], { issueId: key }, board.tasks.length ? board.tasks.map(x => `${x.title} · ${x.id}`).join('\n') : '')
      case 'run': {
        const modelSources = (await api(scoped('sources', { q: '' }))).filter(s => s.status === 'model')
        const sourcePicker = modelSources.length
          ? `<fieldset><legend>${t('附带已授权资料（可选）', 'Attach Authorized Sources (Optional)')}</legend><div class="choice-list">${modelSources.map(s => `<label class="check-row"><input type="checkbox" name="sourcePick" value="${e(s.id)}"><span>${e(s.label)}</span></label>`).join('')}</div></fieldset>`
          : ''
        return openForm(extra ? t('从检查点恢复', 'Resume from Checkpoint') : t('派工或验收已有提交', 'Dispatch Run or Verify Commit'), 'run', [
          field('memberId', t('指定成员', 'Assignee'), optional(select(members()))),
          ...(extra ? [] : [field('commit', t('已有提交的完整 SHA（留空则由 Agent 自动实现）', 'Existing Commit SHA (leave blank for agent execution)'), optional({ help: t('填写后直接对该提交执行门禁验收；留空由成员 Agent 执行。', 'Verifies the specified commit against quality gates, or executes via agent when empty.') }))]),
          ...(sourcePicker ? [sourcePicker] : []),
          ...(!extra && board.memory.some(x => x.kind === 'skill' && x.status === 'candidate')
            ? [field('trial', t('候选 Skill 复跑', 'Candidate Skill Trial JSON'), optional(data('', t('如 {"id":"候选标识","version":1,"sample":"脱敏新样本引用"}', 'e.g. {"id":"skill-id","version":1,"sample":"redacted-case"}'))))]
            : []),
        ], { taskId: key, ...(extra ? { resume: extra } : {}) }, task(key)?.title ?? '')
      }
      case 'rejectAndRepair': return openForm(t('退回并基于上轮代码自动重修', 'Reject & Repair from Previous Commit'), 'rejectAndRepair', [
        field('reason', t('具体问题与修复要求', 'Issues & Fix Instructions'), area('', t('系统会自动基于本轮提交派生新 Run，把你的意见喂给原成员定点修复，无需手工贴源码。', 'Creates a targeted repair run atop the previous commit using these instructions.'))),
      ], { id: key }, task(run(key)?.task_id)?.title ?? '')
      case 'viewArtifact': {
        const a = (board.artifacts ?? []).find(x => x.stage_id === key && (!extra || x.issue_id === extra))
        if (!a) return openDetail(t('阶段产物', 'Stage Artifact'), empty(t('未找到该阶段产物。', 'Artifact not found.')))
        const protoMatch = String(a.content ?? '').match(/<!--\s*prototype-id:\s*([a-zA-Z0-9-]+)\s*-->/)
        if ((a.stage_id === '01-prototype' || a.stage_id === '02-architecture') && protoMatch) {
          return openPrototypeModal(protoMatch[1], a.title)
        }
        const revs = (board.stageReviews ?? []).filter(r => r.stage_id === a.stage_id && r.issue_id === a.issue_id)
        const revSummaryPill = revs.length
          ? `<button type="button" class="rev-jump-pill" data-toc-target="prd-reviews-footer">${t(`🔍 同行评审（${revs.length} 条 · ${revs.map(r => `${e(r.reviewer_name)}:${r.verdict === 'approved' ? '通过' : '有建议'}`).join(' / ')}）↓`, `🔍 Peer Reviews (${revs.length} · ${revs.map(r => `${e(r.reviewer_name)}: ${r.verdict}`).join(' / ')}) ↓`)}</button>`
          : ''
        const revFooterHtml = revs.length
          ? `<details class="md-review-fold" id="prd-reviews-footer"><summary>${t(`🔍 跨角色同行评审记录（${revs.length} 条 · 用于核对修订依据，点击展开）`, `🔍 Cross-Role Peer Review Log (${revs.length} · Expand)`)}</summary><div class="todo-list">${revs.map(r =>
              `<div class="todo-row"><span>${r.reviewer_role === 'design' ? '🎨' : '🔍'}</span><span><b>${e(r.reviewer_name)} (${e(r.reviewer_role)})</b>: ${e(r.summary)}</span>${tag(r.verdict === 'approved' ? t('建议通过', 'Approved') : r.verdict === 'changes_requested' ? t('需关注', 'Changes Requested') : t('已批注', 'Annotated'))}</div>` +
              (r.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? t('高', 'HIGH') : f.severity === 'low' ? t('低', 'LOW') : t('中', 'MED')}] <b>${e(f.title)}</b>: ${e(f.detail)}</span></div>`).join(''),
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
        const rawToggle = `<details class="md-raw-toggle"><summary>${t('查看 Markdown 原文', 'View Raw Markdown')}</summary>${pre(a.content)}</details>`
        return openDetail(
          a.title,
          `<div class="prd-meta-strip">${tag(a.check_status === 'passed' ? t('门禁通过', 'Gate Passed') : a.check_status === 'failed' ? t('未通过', 'Failed') : t('待核验', 'Pending'))}${small(` ${a.path || a.stage_id} · ${a.updated_at}`)}${revSummaryPill}</div>` +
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
        return openForm(t('配置规模画像与动态领域专家团', 'Configure Scale Profile & Specialists'), 'setArchitectureProfile', [
          field('scaleTier', t('目标规模档位（防止过度设计或欠设计）', 'Target Scale Tier (Avoid Over/Under-Engineering)'), {
            choices: [
              ['mvp', t('MVP 轻量验证（≤50 QPS · 严禁 P0 过度设计 K8s/Kafka，预留演进接口）', 'MVP (≤50 QPS · Keep monolith simple, reserve clean interfaces)')],
              ['growth', t('成长商用 SaaS（50–1,000 QPS · 缓存/队列解耦、租户隔离、99.9% SLA）', 'Growth SaaS (50–1,000 QPS · Cache/queue decoupling, tenant isolation)')],
              ['enterprise', t('高并发企业级（1,000–50,000+ QPS · 多活分片、Kafka 旁路、L6 灰度门禁）', 'Enterprise (1k–50k+ QPS · Multi-region sharding, event bus, canary gates)')],
            ],
            value: prof.scaleTier,
          }),
          field('deployMode', t('部署形态', 'Deployment Mode'), {
            choices: [
              ['saas', t('SaaS 多租户云服务', 'Multi-Tenant Cloud SaaS')],
              ['self_hosted', t('私有化独立部署', 'Self-Hosted On-Premise')],
              ['hybrid', t('SaaS 多租户 / 私有化双形态', 'Hybrid SaaS & Self-Hosted')],
            ],
            value: prof.deployMode,
          }),
          field('qpsHint', t('预期并发/规模说明（可选）', 'Expected Concurrency / Scale (Optional)'), { required: false, value: prof.qpsHint ?? '', placeholder: t('例如：峰值 500 QPS · 50 个企业租户 · <800ms TTFT', 'e.g. 500 QPS peak · 50 enterprise tenants · <800ms TTFT') }),
          choices('primitiveCodes', t('从 10 大正交架构原语勾选本项目特邀专家（建议 2–4 位）', 'Select Domain Specialists from Orthogonal Primitives (2–4 recommended)'), catalog.map(c => [c.code, `${c.icon} [${c.code}] ${c.name} — ${c.summary}`]), selectedCodes),
          field('customSpecialist', t('额外追加自定义行业专家（可选，格式：专家名：关注点）', 'Custom Industry Specialist (Optional, Name: Focus)'), { required: false, placeholder: t('例如：医疗合规专家：电子处方留痕与医保目录校验', 'e.g. Compliance Reviewer: SOC2 audit log immutability') }),
        ], {}, t('特邀专家不占常驻名额，在发起「5 维红队会审」与绘制全景架构图时自动联动 Bench Vault 对应原语发力。', 'Specialists do not occupy permanent seats and join automatically during architecture red-team reviews.'))
      }
      case 'setGateMode': {
        const curMode = board.pipelines?.[0]?.gate_mode || 'standard'
        return openForm(t('切换关键节点审批停点模式', 'Pipeline Milestone Gate Policy'), 'setGateMode', [
          field('gateMode', t('停点模式', 'Gate Mode'), {
            choices: [
              ['step_by_step', t('逐阶段必停 · 做到一个阶段就停止（每个阶段完成后暂停待预览与拍板）', 'Step-by-Step · Pause after every single slice for inspection')],
              ['standard', t('严谨模式 · 3 停点（推荐：需求 → 架构设计 → 最终交付）', 'Standard · 3 Gates (Clarify -> Design -> Final Delivery)')],
              ['milestone', t('里程碑全审（需求 → 架构 → 每个中间里程碑 Check+评审 → 交付）', 'Milestone · Audit every intermediate milestone + design gate')],
              ['fast', t('极速模式 · 全自动连跑（需求 → 最终交付）', 'Fast · Autonomous end-to-end execution')],
            ],
            value: curMode,
          }),
        ], {}, t('严谨模式会在编码前自动停在 Stage 2 架构设计（docs/02-design.md）等你评审拍板；里程碑全审会在每个阶段完成后暂停确认。', 'Standard pauses at Design before implementation begins; Milestone pauses after each slice for checks and peer review.'))
      }
      case 'rejectToolApproval': {
        return openForm(t('拒绝工具执行 (Ask Mode)', 'Deny Tool Call (Ask Mode)'), 'decideToolApproval', [
          field('reason', t('拒绝原因或修正建议（将回传给 Agent 继续调整思路）', 'Reason or Guidance (sent back to the agent)'), optional(area('', t('例如：请勿修改 production 配置，只更新测试夹具。', 'e.g. Do not modify production config; update test fixtures only.')))),
        ], { id: key, decision: 'rejected' })
      }
      case 'stageGateConfirm': {
        const r = run(key)
        if (!r) return openDetail(t('阶段停点确认', 'Stage Gate Review'), empty(t('未找到待确认的阶段运行。', 'Pending stage run not found.')))
        const tsk = task(r.task_id)
        const isDesign = tsk?.stage_kind === 'design'
        const stageId = tsk?.milestone_id || (isDesign ? '02-design' : r.id)
        const art = (board.artifacts ?? []).find(a => a.stage_id === stageId)
        const revs = (board.stageReviews ?? []).filter(rv => rv.target_id === r.id || rv.stage_id === stageId)
        let qr = {}
        try { qr = r.quality_report ? JSON.parse(r.quality_report) : {} } catch { /* ignore */ }
        const fields = []
        if (qr.stageCheck) {
          fields.push(`<fieldset><legend>${t('自动 Check 门禁结果', 'Automated Gate Check')}</legend><div class="todo-list"><div class="todo-row"><span>${qr.stageCheck.ok ? '✓' : '✗'}</span><span>${e(qr.stageCheck.summary || qr.stageCheck.detail || r.detail)}</span>${tag(qr.stageCheck.ok ? t('通过', 'Passed') : t('失败', 'Failed'))}</div></div></fieldset>`)
        }
        if (revs.length) {
          fields.push(`<fieldset><legend>${t('跨角色同行评审意见（先审再报）', 'Cross-Role Peer Reviews')}</legend><div class="todo-list">${revs.map(rv =>
            `<div class="todo-row"><span>🔍</span><span><b>${e(rv.reviewer_name)} (${e(rv.reviewer_role)})</b>: ${e(rv.summary)}</span>${tag(rv.verdict === 'approved' ? t('建议通过', 'Approved') : rv.verdict === 'changes_requested' ? t('发现风险', 'Risks Found') : t('已批注', 'Annotated'))}</div>` +
            (rv.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? t('高', 'HIGH') : f.severity === 'low' ? t('低', 'LOW') : t('中', 'MED')}] <b>${e(f.title)}</b>: ${e(f.detail)}</span></div>`).join(''),
          ).join('')}</div></fieldset>`)
        }
        if (art?.content) {
          fields.push(`<fieldset><legend>${t('阶段落盘产物：', 'Stage Artifact: ')}${e(art.path || art.title)}</legend>${renderMarkdown(art.content.slice(0, 16000), { withToc: true })}</fieldset>`)
        }
        fields.push(field('decision', t('负责人拍板决定', 'Decision'), {
          choices: [
            ['approve', t('✓ 确认本阶段通过，继续推进下一里程碑', '✓ Approve stage & advance to next milestone')],
            ['reject', t('↩ 打回本阶段，按下方修改意见自动返工修订', '↩ Request changes and re-run this stage')],
          ],
          value: 'approve',
        }))
        fields.push(field('feedback', t('批注或打回修改意见（打回时必填）', 'Review Notes or Revision Instructions (required when rejecting)'), { type: 'area', required: false, placeholder: t('例如：订单表需补充幂等键 idempotency_key，库存扣减需注明乐观锁重试上限…', 'e.g. Add unique idempotency_key index on orders table and retry budget on inventory decrement…') }))
        return openForm(isDesign ? t('停点 1.5 · 架构设计评审与拍板', 'Design Gate · Architecture Review & Sign-Off') : `${t('阶段停点确认 · ', 'Stage Gate · ')}${tsk?.title ?? stageId}`, 'approveStageGate', fields, { runId: r.id }, r.detail, true)
      }
      case 'gate1Confirm': {
        const prop = row(board.proposals, key)
        if (!prop) return openDetail(t('确认范围', 'Confirm Scope'), empty(t('找不到待审方案。', 'Proposal not found.')))
        const spec = JSON.parse(prop.content)
        const fields = []
        const propReviews = (board.stageReviews ?? []).filter(r => r.target_kind === 'proposal' && r.target_id === prop.id)
        if (propReviews.length) {
          fields.push(`<fieldset><legend>${t('跨角色前置同行评审（开工前自动挑刺）', 'Pre-Build Peer Review Findings')}</legend><div class="todo-list">${propReviews.map(rv =>
            `<div class="todo-row"><span>🔍</span><span><b>${e(rv.reviewer_name)} (${e(rv.reviewer_role)})</b>: ${e(rv.summary)}</span>${tag(rv.verdict === 'approved' ? t('建议通过', 'Approved') : rv.verdict === 'changes_requested' ? t('建议关注', 'Attention') : t('已批注', 'Annotated'))}</div>` +
            (rv.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? t('高', 'HIGH') : f.severity === 'low' ? t('低', 'LOW') : t('中', 'MED')}] <b>${e(f.title)}</b>: ${e(f.detail)}</span></div>`).join(''),
          ).join('')}</div></fieldset>`)
        }
        if (spec.competitorBenchmark?.length) {
          const compNames = Array.from(new Set(spec.competitorBenchmark.flatMap(c => Object.keys(c.competitors ?? {})))).slice(0, 4)
          const cardsHtml = spec.competitorBenchmark.map(c => {
            const picked = c.checked ?? (c.recommendation === 'must')
            const pillCls = c.recommendation === 'must' ? 'must' : c.recommendation === 'defer' ? 'defer' : 'opt'
            const pillText = c.recommendation === 'must' ? t('标配必选', 'Core V1') : c.recommendation === 'defer' ? t('首版暂缓', 'Defer') : t('可选加装', 'Optional')
            const chips = compNames.map(n => `<span class="comp-chip"><b>${e(n)}</b>: ${e(c.competitors?.[n] ?? '-')}</span>`).join('')
            return `<label class="comp-card">
              <input type="checkbox" name="compPick" value="${e(c.id)}"${picked ? ' checked' : ''}>
              <div class="comp-card-body">
                <div class="comp-card-head"><b>${e(c.capability)}</b><span class="md-pill ${pillCls}">${pillText}</span><small>${e(c.id)}</small></div>
                <div class="comp-chips">${chips}</div>
                <div class="comp-approach"><b>${t('我方 V1 策略：', 'Our V1 Approach: ')}</b>${e(c.ourApproach)}${c.rationale ? ` <small>(${e(c.rationale)})</small>` : ''}</div>
              </div>
            </label>`
          }).join('')
          fields.push(`<fieldset><legend>${t('竞品功能对标（自主勾选 V1 纳入项；勾选的可选/暂缓项将自动晋升为验收条款）', 'Competitor Benchmark Scope (checked items become V1 acceptance clauses)')}</legend>
            <div class="comp-cards">${cardsHtml}</div>
          </fieldset>`)
        }
        if (spec.defaultInclusions?.length) {
          fields.push(`<fieldset><legend>${t('按同类成熟产品默认补齐的基线（取消勾选即排除）', 'Default Product Baselines (uncheck to exclude)')}</legend><div class="choice-list">${spec.defaultInclusions.map(inc =>
            `<label class="check-row"><input type="checkbox" name="inclusionPick" value="${e(inc.id)}"${inc.checked !== false ? ' checked' : ''}><span><b>${e(inc.title)}</b>${inc.rationale ? ` — ${e(inc.rationale)}` : ''}</span></label>`,
          ).join('')}</div></fieldset>`)
        }
        if (spec.clarifications?.length) {
          for (const q of spec.clarifications) {
            const opts = (q.options ?? []).map(o => [o.value, `${o.value === q.recommended ? t('(推荐) ', '(Rec) ') : ''}${o.label}${o.impact ? ` · ${o.impact}` : ''}`])
            fields.push(field(`clarify:${q.id}`, q.question, { choices: opts, value: q.recommended ?? opts[0]?.[0] ?? '' }))
          }
        }
        const curGateMode = board.pipelines?.[0]?.gate_mode || 'standard'
        const willAutoDesign = !(spec.milestones ?? []).some(m => m.stageKind === 'design') && ((spec.milestones?.length ?? 0) >= 2 || (spec.features?.length ?? 0) >= 4)
        fields.push(field('gateMode', t('关键节点审批停点模式', 'Gate Mode'), {
          choices: [
            ['standard', t(`严谨模式 · 3 停点（推荐：需求 → 架构设计评审停点 → 最终交付${willAutoDesign ? '，将自动前置 M0 设计阶段' : ''}）`, `Standard · 3 Gates (Recommended: Scope -> Design -> Delivery${willAutoDesign ? ', auto-adds M0 design stage' : ''})`)],
            ['milestone', t('里程碑全审（需求 → 架构设计 → 每个里程碑 Check+评审后停点 → 交付）', 'Milestone · Pause & audit at every slice')],
            ['fast', t('极速模式 · 2 停点（需求拍板后全自动跑完到交付验收）', 'Fast · 2 Gates (Auto-run build after approval)')],
          ],
          value: curGateMode,
        }))
        if (spec.milestones?.length) {
          fields.push(`<fieldset><legend>${t(`自动拆分的执行里程碑（共 ${spec.milestones.length} 阶段，自动串行交接）`, `Planned Execution Milestones (${spec.milestones.length} sequential stages)`)}</legend><div class="todo-list">${spec.milestones.map(m =>
            `<div class="todo-row"><span>▸</span><span><b>${e(m.id)} · ${e(m.title)}</b>: ${e(m.goal.slice(0, 90))}</span>${tag(m.stageKind || 'build')}</div>`,
          ).join('')}</div></fieldset>`)
        }
        fields.push(`<div class="row gate-foot-row"><span>${t('想先看完整格式化 PRD 或继续打磨方案？', 'Need to read the formatted PRD or iterate before starting?')}</span><div class="row"><button type="button" class="secondary" data-form="viewArtifact" data-id="01-prd" data-extra="${e(prop.issue_id)}">${t('📄 阅读完整 PRD', 'Read Full PRD')}</button><button type="button" class="secondary" data-form="reviseProposalForm" data-id="${e(prop.id)}">${t(`↻ 修订提案 v${Number(prop.ordinal ?? 1) + 1}`, `↻ Revise v${Number(prop.ordinal ?? 1) + 1}`)}</button></div></div>`)
        return openForm(t('停点 1 · 竞品对标选型、范围与里程碑拍板', 'Gate 1 · Benchmark Scope & Milestone Sign-Off'), 'approveAndDispatch', fields, { id: prop.id, digest: prop.digest }, spec.description.slice(0, 320), true)
      }
      case 'reviseProposalForm': {
        const prop = row(board.proposals, key)
        if (!prop) return openDetail(t('修订方案', 'Revise Proposal'), empty(t('找不到待审方案。', 'Proposal not found.')))
        const propReviews = (board.stageReviews ?? []).filter(r => r.target_kind === 'proposal' && r.target_id === prop.id)
        const nextOrd = Number(prop.ordinal ?? 1) + 1
        const fields = []
        if (propReviews.length) {
          fields.push(`<fieldset><legend>${t(`将自动吸收的跨角色同行评审意见（共 ${propReviews.reduce((n, r) => n + (r.findings?.length ?? 0), 0)} 项）`, `Peer Review Findings to Absorb (${propReviews.reduce((n, r) => n + (r.findings?.length ?? 0), 0)})`)}</legend><div class="todo-list">${propReviews.map(rv =>
            `<div class="todo-row"><span>🔍</span><span><b>${e(rv.reviewer_name)} (${e(rv.reviewer_role)})</b>: ${e(rv.summary)}</span>${tag(rv.verdict === 'approved' ? t('建议通过', 'Approved') : t('发现风险', 'Risks Found'))}</div>` +
            (rv.findings ?? []).map(f => `<div class="todo-row"><span>·</span><span>[${f.severity === 'high' ? t('高', 'HIGH') : f.severity === 'low' ? t('低', 'LOW') : t('中', 'MED')}] <b>${e(f.title)}</b>: ${e(f.detail)}</span></div>`).join(''),
          ).join('')}</div></fieldset>`)
          fields.push(`<label class="check-row"><input type="checkbox" name="includePeerReviews" checked><span>${t('自动带入上述全部跨角色同行评审风险项，让产品经理逐条修补（推荐）', 'Automatically include all peer-review findings in this revision (recommended)')}</span></label>`)
        }
        fields.push(field('feedback', t(`补充你的修改意见（${propReviews.length ? '可选，留空即直接吸收上述评审风险' : '必填'}）`, `Revision Notes (${propReviews.length ? 'optional if absorbing peer reviews above' : 'required'})`), {
          type: 'area',
          required: !propReviews.length,
          placeholder: t('例如：请补充 50 并发抢购 10 库存的量化验收标准，把 M1 改为设计阶段，并明确订单状态机非法迁移拦截规则…', 'e.g. Add quantitative concurrency test criteria and specify invalid state transitions…'),
        }))
        return openForm(
          t(`继续打磨方案（Keep Planning · 提案 v${prop.ordinal} → v${nextOrd}）`, `Revise Proposal (v${prop.ordinal} -> v${nextOrd})`),
          'reviseProposal',
          fields,
          { id: prop.id },
          t(`提交后不会开工写代码，产品经理将在严格只读模式下重新编制提案 v${nextOrd}，并再次自动触发跨角色评审。`, `Produces Proposal v${nextOrd} in read-only planning mode and re-runs peer reviews before coding begins.`),
        )
      }
      case 'promoteRetroSkill': {
        return openForm(t('复盘沉淀为项目 SKILL.md 规范', 'Promote Retrospective Rule to SKILL.md'), 'promoteRetroSkill', [
          field('slug', t('技能标识（英文短横线）', 'Skill Slug (kebab-case)'), { placeholder: 'e.g. decimal-and-confirm-guards' }),
          field('title', t('规范标题', 'Skill Title'), { placeholder: t('例如 金额精度与删除二次确认规范', 'e.g. Currency precision and destructive confirmation') }),
          field('description', t('一句话适用场景（供 Agent 自动匹配加载）', 'When Should Agents Load This Skill?'), { placeholder: t('编写财务或管理后台页面与接口时强制加载', 'Auto-load when editing billing APIs or admin tables') }),
          field('body', t('具体避坑规则与检查清单', 'Rules & Checklist'), { type: 'area', placeholder: '1. Keep prices as integer minor units...\n2. Require explicit modal confirmation for destructive writes...' }),
        ], {}, t('保存后将写入项目目录 .skills/<slug>/SKILL.md，后续所有运行会自动发现并按需加载。', 'Saved under .skills/<slug>/SKILL.md and automatically discovered in future runs.'))
      }
      case 'featureList': {
        const rows = (board.features ?? []).map(f => item(`${f.id} · ${f.title}`,
          `${tag(f.status === 'passing' ? t('通过', 'Passing') : f.status === 'partial' ? t('部分完成', 'Partial') : t('待通过', 'Failing'))}${p(f.acceptance)}${f.evidence ? small(t('证据：', 'Evidence: ') + f.evidence) : ''}`,
          `<button type="button" class="secondary" data-quick-action="deleteFeature" data-id="${e(f.id)}" data-extra="${e(f.issue_id)}">${t('删除', 'Delete')}</button>`)).join('')
        return openDetail(t('原子功能验收清单 (F-01..F-N)', 'Atomic Acceptance Checklist (F-01..F-N)'), (rows || empty(t('暂无功能条款。', 'No feature clauses yet.'))) + `<div class="row">${button(t('＋ 添加验收条款', '+ Add Clause'), 'saveFeature')}</div>`)
      }
      case 'saveFeature': {
        const nextNum = String((board.features?.length ?? 0) + 1).padStart(2, '0')
        return openForm(t('添加原子验收条款', 'Add Acceptance Clause'), 'saveFeature', [
          field('id', t('条款编号', 'Clause ID'), { value: `F-${nextNum}`, placeholder: 'e.g. F-01' }),
          field('title', t('功能标题', 'Title'), { placeholder: t('例如 出库防超卖校验', 'e.g. Atomic inventory decrement guard') }),
          field('acceptance', t('可观察验收标准', 'Observable Acceptance Criteria'), { type: 'area', placeholder: t('描述具体操作、预期响应和边界条件…', 'Describe concrete user action, HTTP response, and edge boundary…') }),
        ], {}, t('条款默认状态为 failing；开发完成后会交由独立 QA 逐条核验并给出证据。', 'Starts as failing until verified by independent QA with runtime evidence.'))
      }
      case 'runDetails': {
        const result = await api(scoped('run', { id: key }))
        const qr = result.qualityReport ?? {}
        const gateRows = []
        if (qr.llmAttestation) {
          const at = qr.llmAttestation
          const isMock = at.callKind === 'loopback_or_mock'
          gateRows.push(`<div class="todo-row"><span>${isMock ? '⚠️' : '🟢'}</span><span>${t('模型调用溯源回执：', 'LLM Attestation: ')}${e(at.endpointHost)} · ${e(at.returnedModel)} · ${at.httpCalls || 0} HTTP · ${(at.totalTokens || 0).toLocaleString()} tok · ${((at.elapsedMs || 0) / 1000).toFixed(1)}s${at.sampleRequestId ? ` · ReqID ${e(String(at.sampleRequestId).slice(0, 24))}` : ''}</span>${tag(isMock ? t('本地 Mock 桩', 'Local Mock') : t('真实调用已核验', 'Verified Live'))}</div>`)
        }
        if (qr.antiStub) {
          gateRows.push(`<div class="todo-row"><span>${qr.antiStub.ok ? '✓' : '✗'}</span><span>${t(`反偷懒与反伪造静态门禁（扫描 ${qr.antiStub.checkedFiles ?? 0} 文件）`, `Anti-Stub Static Gate (${qr.antiStub.checkedFiles ?? 0} files scanned)`)}</span>${tag(qr.antiStub.ok ? t('通过', 'Passed') : `${(qr.antiStub.violations ?? []).length} ${t('处拦截', 'violations')}`)}</div>`)
        }
        if (qr.infraContractGate) {
          const ig = qr.infraContractGate
          gateRows.push(`<div class="todo-row"><span>${ig.ok ? '🔌' : '✗'}</span><span>${t('基础设施双模契约与生产 Fail-Fast 门禁', 'Infra Dual-Mode & Fail-Fast Gate')} (${ig.checkedBindings ?? 0} vars · .env.example:${ig.hasEnvExample ? '✓' : '✗'} · Compose:${ig.hasDockerCompose ? '✓' : '✗'} · SQL:${ig.hasSqlMigrations ? '✓' : '✗'} · FailFast:${ig.prodFailFastVerified ? '✓' : '✗'})</span>${tag(ig.ok ? t('双模契约通过', 'Passed') : t('拦截', 'Blocked'))}</div>`)
        }
        if (qr.targetMockLedger) {
          const ml = qr.targetMockLedger
          const intList = (ml.declaredIntegrations ?? []).map(it => `${it.label}[${it.mode}]`).join(', ')
          gateRows.push(`<div class="todo-row"><span>${ml.ok ? (ml.mockOrDegradedCount > 0 ? '🧪' : '✓') : '✗'}</span><span>${t('目标产品外部依赖与仿真挂牌核验：', 'External Mock Ledger: ')}${e(ml.summary)}${intList ? ` (${e(intList)})` : ''}</span>${tag(ml.ok ? (ml.mockOrDegradedCount > 0 ? t('已显式挂牌', 'Declared Mock') : t('纯真闭环', 'Live Closed Loop')) : t('隐式伪调用拦截', 'Undeclared Stub Blocked'))}</div>`)
        }
        if (qr.browserSmoke) {
          const bs = qr.browserSmoke
          const isStaticFb = bs.mode === 'static-fallback'
          gateRows.push(`<div class="todo-row"><span>${bs.ok ? (isStaticFb ? '⚠️' : '✓') : '✗'}</span><span>${isStaticFb ? t('静态降级冒烟', 'Static Fallback Smoke') : t('真浏览器 Chrome CDP 运行态冒烟', 'Chromium CDP Runtime Smoke')} (${e(bs.mode)} · ${bs.textLength} chars · ${bs.interactiveCount} controls · ${(bs.pageErrors ?? []).length + (bs.consoleErrors ?? []).length} JS errs)</span>${tag(bs.ok ? (isStaticFb ? t('静态降级', 'Fallback') : t('真浏览器通过', 'CDP Passed')) : t('失败', 'Failed'))}</div>`)
        }
        if (qr.qaSkippedWarning) {
          gateRows.push(`<div class="todo-row"><span>⚠️</span><span>${t('独立 QA 降级告警：', 'QA Warning: ')}${e(qr.qaSkippedWarning)}</span>${tag(t('已跳过', 'Skipped'))}</div>`)
        }
        if (qr.conditionalChecks?.results?.length) {
          for (const cc of qr.conditionalChecks.results) {
            gateRows.push(`<div class="todo-row"><span>${cc.ok ? '✓' : '✗'}</span><span>Check [${e(cc.kind)}]: ${e(cc.detail)}</span>${tag(cc.ok ? t('通过', 'Passed') : t('失败', 'Failed'))}</div>`)
          }
        }
        if (qr.stageCheck) {
          gateRows.push(`<div class="todo-row"><span>${qr.stageCheck.ok ? '✓' : '✗'}</span><span>${t('阶段产物核验：', 'Stage Check: ')}${e(qr.stageCheck.detail)}</span>${tag(qr.stageCheck.ok ? t('通过', 'Passed') : t('失败', 'Failed'))}</div>`)
        }
        if (qr.qaEvaluation) {
          const qa = qr.qaEvaluation
          gateRows.push(`<div class="todo-row"><span>${qa.verdict === 'PASS' ? '✓' : '✗'}</span><span>${t('独立 QA 逐条核验', 'Independent QA')} (${e(qa.evaluator)} · ${qa.passingCount}/${qa.totalCount})</span>${tag(qa.verdict)}</div>`)
        }
        const gateBlock = gateRows.length ? `<div class="todo-list"><strong>${t('外环质量门禁报告', 'Quality Gate Report')}</strong>${gateRows.join('')}</div>` : ''
        const todoBlock = Array.isArray(result.todos) && result.todos.length
          ? `<div class="todo-list">${result.todos.map(td => `<div class="todo-row"><span>${td.status === 'done' ? '✓' : td.status === 'in_progress' ? '▶' : td.status === 'failed' ? '✗' : '○'}</span><span>${e(td.content)}</span>${tag(td.status)}</div>`).join('')}</div>`
          : ''
        const checkpointsBlock = Array.isArray(result.checkpoints) && result.checkpoints.length
          ? `<div class="todo-list"><strong>${t('步骤检查点与 Git 时光回溯', 'Step Checkpoints & Git Rewind')} (${result.checkpoints.length})</strong>${result.checkpoints.map(ck =>
              `<div class="todo-row"><span>🔖</span><span><b>Step ${ck.step} · <code>${e(ck.tool_name)}</code></b> ${e(ck.touched_path || ck.summary || '')} <small class="ds-num">${e(String(ck.tree_commit || '').slice(0, 10))}</small></span><button type="button" class="secondary" data-quick-action="rewindCheckpoint" data-id="${e(ck.id)}" data-extra="${e(result.id)}">${t('回退到此步', 'Rewind Here')}</button></div>`,
            ).join('')}</div>`
          : ''
        const diffBlock = result.diff ? details(`${t('代码改动 Diff', 'Code Diff')}${result.diffStat ? ' · ' + result.diffStat.split('\n').at(-1)?.trim() : ''}`, result.diffStat + '\n\n' + result.diff) : ''
        const openWsBtn = result.workspace ? `<button type="button" class="secondary" data-quick-action="openPath" data-id="${e(result.workspace)}">${t('打开工作区目录 ↗', 'Open Workspace ↗')}</button>` : ''
        const retroBtn = ['failed', 'rejected', 'ready', 'accepted'].includes(result.status) ? button(t('沉淀为 SKILL.md', 'Promote to SKILL.md'), 'promoteRetroSkill') : ''
        return openDetail(
          t('运行证据', 'Run Evidence'),
          tag(result.status) + small(` ${result.steps_count || 0} ${t('步', 'steps')} · ${(result.tokens_used || 0).toLocaleString()} tok`) + p(result.detail) + small(result.workspace) +
          `<div class="row">${openWsBtn}${retroBtn}</div>` +
          gateBlock + todoBlock + checkpointsBlock + diffBlock +
          details(t('生效配置', 'Snapshot Config'), pretty(result.snapshot)) +
          result.checks.map(x => details(`${x.command_id} v${x.command_version} · ${x.passed ? t('通过', 'Passed') : t('失败', 'Failed')}`, x.output)).join('') +
          pre(result.records.map(x => `[${x.kind}] ${x.body}`).join('\n')),
        )
      }
      case 'approveSpec':
      case 'rejectSpec': {
        const x = row(board.proposals, key)
        return openForm(
          form === 'approveSpec' ? t('批准该版本方案', 'Approve Proposal') : t('退回该版本方案', 'Reject Proposal'),
          'decideSpec',
          form === 'rejectSpec' ? [field('reason', t('退回原因', 'Rejection Reason'), area())] : [],
          { id: key, digest: x.digest, approve: form === 'approveSpec' },
          `${t('提案', 'Proposal')} v${x.ordinal}\n${x.digest}`,
        )
      }
      case 'approveInterrupt':
      case 'rejectInterrupt': return openForm(form === 'approveInterrupt' ? t('批准插单', 'Approve Interrupt') : t('拒绝插单', 'Reject Interrupt'), 'decideInterrupt', [], { id: key, approve: form === 'approveInterrupt' }, row(board.interrupts, key)?.reason)
      case 'interrupt': return openForm(t('提交客诉插单', 'Escalate Interrupt'), 'interrupt', [field('issueId', t('客诉工单', 'Complaint Issue'), select(board.issues.filter(x => x.kind === 'complaint').map(x => [x.id, x.title]))), field('reason', t('人手、排期及恢复影响', 'Impact & Recovery Plan'), area())], { runId: key })
      case 'stop': return openForm(t('暂停运行', 'Pause Run'), 'stop', [], { runId: key }, t('保存进度前需要等进程实际退出。', 'Waits for active process exit before saving state.'))
      case 'reconcile': return openForm(t('核查退出', 'Reconcile Process Exit'), 'reconcile', [], { id: key }, t('检查记录的进程组，已退出才可重新派工。', 'Verifies the recorded process group exited before allowing re-dispatch.'))
      case 'acceptRun':
      case 'rejectRun': return openForm(form === 'acceptRun' ? t('确认验收', 'Accept Delivery') : t('退回产物', 'Reject Delivery'), 'reviewRun', form === 'rejectRun' ? [field('reason', t('退回原因', 'Rejection Reason'), area())] : [], { id: key, approve: form === 'acceptRun' }, task(run(key)?.task_id)?.title)
      case 'revertCommitConfirm': {
        const sha = String(key || '').trim()
        const label = extra ? ` (${extra})` : ''
        return openForm(
          t('安全回滚切片提交 (git revert)', 'Safe Slice Revert (git revert)'),
          'revertRunCommit',
          [],
          { commitSha: sha, repoId: filesState.repoId || '' },
          t(
            `将对当前仓库执行非破坏性 \`git revert --no-edit ${sha.slice(0, 12)}\`${label}：会生成一条可审计的新回滚提交，不重写 Git 历史；若存在合并冲突会自动中止并保持原状。`,
            `Runs \`git revert --no-edit ${sha.slice(0, 12)}\`${label} cleanly, creating a new auditable revert commit without rewriting Git history. Aborts cleanly on conflicts.`,
          ),
        )
      }
      case 'syncReleaseMockConfirm': {
        const mFeats = (board.features ?? []).filter(f => f.status === 'mocked_pass').map(f => `${f.id} ${f.title}`)
        const tip = [
          t('检测到当前产物包含尚未替换为真实外部凭据的沙箱 Mock / 本地降级依赖（系统已自动拦截静默同步）：', 'Detected sandbox mock or local adapter fallbacks not yet backed by real credentials (silent sync blocked):'),
          mFeats.length ? `- ${t('带桩通过条款', 'Mocked Clauses')} (${mFeats.length}): ${mFeats.join(', ')}` : '',
          t('建议：点击工作台「🔌 数据库 / 环境装配」填入真实 DATABASE_URL 或 API Key 并执行「热重启预览 + 复测转正」即可自动消除带桩债务；若仅同步作本地演示，可在下方提交执行「知情豁免同步」。', 'Tip: Open Infra Config to provide real DATABASE_URL / API keys and re-verify to promote clauses, or submit below to sync with explicit mock waiver.'),
        ].filter(Boolean).join('\n')
        return openForm(t('⚠️ 确认带沙箱 Mock 债务同步到本地仓库', 'Confirm Sync with Mock Debt Waiver'), 'syncRelease', [], { acknowledgeMockDebt: true }, tip)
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
              probeDetail: t(`建议示例：${s.exampleValue}`, `Example: ${s.exampleValue}`),
              probedAt: null,
            })
          }
        }
        if (mergedRows.length === 0) {
          mergedRows.push({
            envKey: 'DATABASE_URL',
            category: 'database',
            label: t('主数据库连接串', 'Primary Database URL'),
            targetEngine: 'PostgreSQL 16 + pgvector',
            requiredInProd: true,
            provisionMode: 'adapter_fallback',
            hasSecret: false,
            maskedPreview: '',
            probeStatus: 'fallback_active',
            probeDetail: t('暂未填写连接串时自动走双模 Adapter 本地降级，生产环境强制 Fail-Fast', 'Runs on local dual-mode fallback when unset; production enforces fail-fast'),
            probedAt: null,
          })
        }
        const probeBadge = rowData => {
          if (rowData.probeStatus === 'reachable') return `<span class="infra-probe-pill is-ok">🟢 ${e(rowData.probeDetail || t('连通正常', 'Reachable'))}</span>`
          if (rowData.probeStatus === 'unreachable') return `<span class="infra-probe-pill is-err">🔴 ${e(rowData.probeDetail || t('连接不可达', 'Unreachable'))}</span>`
          if (rowData.probeStatus === 'fallback_active') return `<span class="infra-probe-pill is-warn">${t('🟡 双模本地降级生效中', '🟡 Adapter Fallback Active')}</span>`
          return `<span class="infra-probe-pill">${t('⚪ 待探活测试', '⚪ Not Probed')}</span>`
        }
        const cardsHtml = mergedRows.map((rowData, idx) => `<div class="infra-item-card" data-infra-row="${idx}">
          <div class="infra-item-head">
            <div class="infra-item-title">
              <code>${e(rowData.envKey)}</code>
              <b>${e(rowData.label)}</b>
              ${rowData.targetEngine ? `<span class="hero-meta-chip is-blue">${e(rowData.targetEngine)}</span>` : ''}
            </div>
            <div class="row">
              ${probeBadge(rowData)}
              ${savedMap.has(rowData.envKey) ? `<button type="button" class="secondary" data-quick-action="deleteInfraBinding" data-id="${e(rowData.envKey)}">${t('移除', 'Remove')}</button>` : ''}
            </div>
          </div>
          <input type="hidden" data-infra-field="envKey" value="${e(rowData.envKey)}">
          <input type="hidden" data-infra-field="category" value="${e(rowData.category)}">
          <input type="hidden" data-infra-field="label" value="${e(rowData.label)}">
          <input type="hidden" data-infra-field="targetEngine" value="${e(rowData.targetEngine)}">
          <div class="infra-item-grid">
            <label>
              <span>${t('装配模式（未提供账密请保持双模降级）', 'Provision Mode (use fallback if no creds yet)')}</span>
              <select data-infra-field="provisionMode">
                <option value="adapter_fallback"${rowData.provisionMode === 'adapter_fallback' ? ' selected' : ''}>${t('🟡 暂不提供 → 双模 Adapter 本地降级（强制产出生产 DDL & Fail-Fast）', '🟡 Dual-Mode Local Adapter (Generates Prod DDL + Fail-Fast)')}</option>
                <option value="real_url"${rowData.provisionMode === 'real_url' ? ' selected' : ''}>${t('🟢 填入真实连接串 / API Key（AES-256 加密存储 · 运行时注入）', '🟢 Real Connection String / API Key (AES-256 Encrypted)')}</option>
                <option value="local_docker"${rowData.provisionMode === 'local_docker' ? ' selected' : ''}>${t('🐳 本机 Docker 同构容器（校验宿主机 Docker 与 docker-compose.yml）', '🐳 Local Docker Container (Verify host Docker & compose)')}</option>
              </select>
            </label>
            <label>
              <span>${t('连接串或密钥', 'Connection URL or Secret')} (${rowData.hasSecret ? t(`已加密保存：${e(rowData.maskedPreview)}，留空保持不变`, `Encrypted: ${e(rowData.maskedPreview)}, leave blank to keep`) : t('仅在真实连接串模式下填写，绝不进入 Agent 提示词或 Git', 'Injected at runtime only; never enters LLM prompts or Git')})</span>
              <input type="password" data-infra-field="secretValue" autocomplete="off" placeholder="${e(rowData.category === 'database' ? 'postgresql://user:pass@127.0.0.1:5432/app_db' : rowData.category === 'cache' ? 'redis://127.0.0.1:6379/0' : 'https://... or sk-...')}">
            </label>
          </div>
          <div class="infra-item-meta">
            <label class="check-row"><input type="checkbox" data-infra-field="requiredInProd"${rowData.requiredInProd ? ' checked' : ''}><span>${t('生产环境必填（NODE_ENV=production 缺失此变量时强制 Fail-Fast 拒绝启动）', 'Required in Production (NODE_ENV=production fails fast if missing)')}</span></label>
            ${rowData.hasSecret ? `<label class="check-row"><input type="checkbox" data-infra-field="clearSecret"><span>${t('清除已保存的加密凭据', 'Clear stored secret')}</span></label>` : ''}
          </div>
          ${rowData.probeDetail ? `<small class="infra-detail-note">${t('最近状态：', 'Last Status: ')}${e(rowData.probeDetail)}</small>` : ''}
        </div>`).join('')

        const modalHtml = `<div class="infra-modal-wrap" id="infra-modal-root">
          <div class="lh-qa-callout">
            <strong>${t('🛡️ 基础设施双模契约与零泄密注入机制（P17）', 'Dual-Mode Infrastructure Contract & Zero-Leak Injection (P17)')}</strong>
            <span>${t('1. 缺密码不卡开发：选「双模 Adapter 本地降级」时，本地跑通全流程，外环门禁强制校验生产环境变量路由、.env.example、docker-compose.yml、migrations/*.sql 与 NODE_ENV=production 缺参阻断。<br>2. 绝对凭据安全 & 热重启转正：真实凭据以 AES-256-GCM 加密落盘，仅在子进程启动时注入，补填后点「保存并热重启复测转正」即可消除带桩状态。', '1. Unblocked local iteration: Dual-mode adapters run locally while enforcing .env.example, docker-compose.yml, SQL migrations, and production fail-fast checks.<br>2. Zero credential leak: Secrets are AES-256-GCM encrypted at rest and injected strictly into test/preview processes.')}</span>
          </div>
          <div class="infra-card-list">${cardsHtml}</div>
          <details class="cap-add-fold">
            <summary>${t('＋ 新增自定义基础设施环境变量（如 S3_ENDPOINT_URL / SMTP_URL）', '+ Add Custom Environment Variable')}</summary>
            <div class="cap-add-form" id="infra-custom-add">
              <input type="text" data-custom-infra="envKey" placeholder="${t('变量名（如 REDIS_URL）', 'Variable Name (e.g. REDIS_URL)')}">
              <select data-custom-infra="category">
                <option value="database">${t('主数据库 (database)', 'Database')}</option>
                <option value="cache">${t('缓存/队列 (cache)', 'Cache / Queue')}</option>
                <option value="llm">${t('大模型网关 (llm)', 'LLM Gateway')}</option>
                <option value="storage">${t('对象存储 (storage)', 'Object Storage')}</option>
                <option value="external_api">${t('第三方商业 API', 'External API')}</option>
              </select>
              <input type="text" data-custom-infra="label" placeholder="${t('用途说明（如 Redis 队列）', 'Label (e.g. Redis Queue)')}">
              <input type="text" data-custom-infra="targetEngine" placeholder="${t('目标引擎（如 Redis 7）', 'Target Engine (e.g. Redis 7)')}">
              <select data-custom-infra="provisionMode">
                <option value="adapter_fallback">${t('🟡 双模 Adapter 本地降级', '🟡 Dual-Mode Adapter')}</option>
                <option value="real_url">${t('🟢 真实连接串 / 密钥', '🟢 Real URL / Secret')}</option>
                <option value="local_docker">${t('🐳 本机 Docker 容器', '🐳 Local Docker')}</option>
              </select>
              <input type="password" data-custom-infra="secretValue" autocomplete="off" placeholder="${t('连接串或密钥（可选）', 'URL or Secret (optional)')}">
            </div>
          </details>
          <p class="form-error" id="infra-modal-feedback"></p>
          <div class="infra-modal-foot">
            <button type="button" class="ghost" data-infra-submit="save">${dsIcon('save', 14)}<span>${t('保存环境契约', 'Save Contract')}</span></button>
            <button type="button" class="secondary" data-infra-submit="probe">${dsIcon('search', 14)}<span>${t('保存并测试探针', 'Save & Probe')}</span></button>
            <button type="button" class="sm-primary" data-infra-submit="hotbind">${dsIcon('refresh', 14)}<span>${t('保存并热重启复测转正', 'Save, Hot-Reload & Verify')}</span></button>
          </div>
        </div>`
        return openDetail(t('基础设施与环境变量装配（P17 双模契约）', 'Infrastructure & Env Var Assembly (P17)'), modalHtml, true)
      }
      case 'referenceBlueprintModal': {
        const bp = board.referenceBlueprint ?? null
        const signalMeta = [
          ['modularDomainEngines', t('多模块领域解耦引擎 (src/domains/*)', 'Modular Domain Engines (src/domains/*)')],
          ['statefulGuardsAndLoopBreaker', t('前置防幻觉卫兵与连续未决熔断 (P19)', 'Stateful Guards & Loop Breaker (P19)')],
          ['optimisticConcurrencyAndIdempotency', t('乐观版本锁 (409) 与幂等确认令牌', 'Optimistic Locks (409) & Idempotency')],
          ['nativeSearchAndScaleCorpus', t('原生 FTS5 / 混合检索与规模语料种子', 'Native FTS5 / Hybrid Search & Seed Corpus')],
          ['costAndQuotaShield', t('四层公网成本与配额防刷盾 (P20)', 'Cost & Quota Protection Shield (P20)')],
          ['multiRoleSandboxAndAuth', t('多角色一键沙箱切换与 RBAC 鉴权门', 'Multi-Role Sandbox & RBAC Guards')],
          ['generativeRichUiCards', t('生成式富业务卡片与链路耗时条 (P21)', 'Generative Rich UI Cards & Spans (P21)')],
          ['evalsAndLoadHarness', t('离线红线评测集与高并发压测舱', 'Offline Evals & Load Harness')],
        ]
        const bpDetailHtml = bp ? `<div class="plan-mini-box">
          <h4>
            <span>${t('当前已激活标杆基线：', 'Active Reference Repo: ')}<code>${e(bp.repoName)}</code> (${bp.complexityScore}/100 · <code>${e(bp.complexityTier)}</code>)</span>
            <small>${bp.totals?.files || 0} ${t('文件', 'files')} / ${(bp.totals?.totalLines || 0).toLocaleString()} LOC (${t('后端', 'BE')} ${(bp.totals?.backendLines || 0).toLocaleString()} · ${t('前端', 'FE')} ${(bp.totals?.frontendLines || 0).toLocaleString()} · ~${bp.totals?.routeCount || 0} ${t('路由', 'routes')})</small>
          </h4>
          <div class="bp-signal-grid">
            ${signalMeta.map(([k, label]) => {
              const hit = Boolean(bp.depthSignals?.[k])
              return `<div class="bp-signal-item"><span>${e(label)}</span><span class="ds-badge ${hit ? 'ds-badge-success' : ''}"><span class="ds-badge-dot"></span>${hit ? t('已检出并对齐', 'Detected') : t('标准基线', 'Baseline')}</span></div>`
            }).join('')}
          </div>
          <p><small>${t('激活模式：', 'Patterns: ')}<b>${e((bp.matchedPatternCodes ?? []).join(' / '))}</b> · ${t('重度门户拆单预算：', 'Sub-slices / heavy portal: ')}<b>${bp.recommendedPlanningBudget?.recommendedSubSlicesPerHeavyPortal || 2}</b> · ${t('单文件上限 320 行', '320 LOC target/file')}</small></p>
        </div>` : ''

        const modalHtml = `<div class="infra-modal-wrap" id="blueprint-modal-root">
          <div class="lh-qa-callout">
            <strong>${t('标杆工程复杂度定标拆解与资产沉淀（Repo-to-Vault Teardown）', 'Reference Repository Complexity Teardown (Repo-to-Vault)')}</strong>
            <span>${t('输入本地代码仓目录，系统将静态扫描其模块粒度、状态机卫兵、乐观锁、检索索引与富 UI 卡片密度，校准本项目的自适应子切片预算与演进路线图，并将通用模式卡沉淀至 Bench Vault。', 'Scan a local reference repository for modularity, state guards, concurrency, search, and UI density to calibrate slice budgets and ingest patterns into Bench Vault.')}</span>
          </div>
          <div class="bp-form-grid">
            <label class="ds-field">
              <span class="ds-label">${t('标杆代码仓本地绝对路径', 'Local Repository Absolute Path')}</span>
              <input class="ds-input" type="text" id="bp-repo-path" value="${e(bp?.repoPath || '')}" placeholder="/path/to/reference-repo">
            </label>
            <label class="ds-field">
              <span class="ds-label">${t('标杆简称（可选）', 'Short Label (Optional)')}</span>
              <input class="ds-input" type="text" id="bp-repo-label" value="${e(bp?.repoName || '')}" placeholder="e.g. Reference Stack v8">
            </label>
          </div>
          <label class="infra-check"><input type="checkbox" id="bp-ingest-vault" checked> <span>${t('同步将提炼出的通用架构/交互模式卡发布沉淀至 Bench Vault 知识库（跨项目永久复用）', 'Ingest extracted architecture & UX pattern cards into Bench Vault')}</span></label>
          ${bpDetailHtml}
          <p class="form-error" id="blueprint-modal-feedback"></p>
          <div class="infra-modal-foot">
            ${bp ? `<button type="button" class="ghost" data-quick-action="clearReferenceRepo">${t('解除当前标杆绑定', 'Unlink Reference')}</button>` : ''}
            <button type="button" class="sm-primary" data-blueprint-submit="analyze">${dsIcon('sparkles', 14)}<span>${t('拆解定标并沉淀至知识库', 'Analyze & Save to Vault')}</span></button>
          </div>
        </div>`
        return openDetail(t('标杆工程复杂度定标与资产沉淀（Planning 2.0）', 'Reference Repo Calibration (Planning 2.0)'), modalHtml, true)
      }
      case 'enqueueRoleTaskForm': {
        const memOpts = (board.members ?? []).map(m => [m.id, `@${m.name}`])
        const prioOpts = [
          ['1', t('P1 高优协同（默认）', 'P1 High Priority (Default)')],
          ['0', t('P0 紧急插队置顶（优先领单）', 'P0 Urgent Preempt')],
          ['2', t('P2 常规排期任务', 'P2 Standard Queue')],
        ]
        return openForm(t('向指定角色批量派入任务池', 'Enqueue Tasks to Role Pool'), 'enqueueRoleTask', [
          field('memberId', t('目标成员', 'Target Agent'), select(memOpts, key || '')),
          field('priority', t('任务池优先级', 'Queue Priority'), select(prioOpts)),
          field('prompt', t('任务清单（支持每行写 1 条独立任务，同一角色忙时自动进池按序消费）', 'Task List (one task per line; queued automatically if agent is busy)'), {
            type: 'area',
            placeholder: t('例如：\n1. 核查退款幂等表的唯一索引设计\n2. 梳理 LLM 网关超时降级到规则库的错误码', 'e.g.\n1. Verify unique idempotency index on refunds table\n2. Document LLM fallback error codes'),
          }),
        ], {}, t('提示：即使该成员当前正在执行编码或回复，新派任务也不会报错丢失，而是自动进入他的个人优先级任务池按 P0→P3 排队执行。', 'Queued tasks wait cleanly in priority order (P0 -> P3) without colliding with active turns.'))
      }
      case 'integration': {
        const candidates = board.runs.filter(x => x.status === 'accepted')
        const commands = board.commands.map(x => [`${x.repo_id}/${x.id}/${x.version}`, `${x.repo_id} · ${x.id} v${x.version}`])
        return openForm(t('验证跨工程构建组合', 'Verify Cross-Repo Integration'), 'integration', [
          field('runs', t('运行 ID，一行一个', 'Accepted Run IDs (one per line)'), lines(candidates.map(r => r.id).join('\n'))),
          field('integrationBinding', t('登记的联调命令', 'Registered Integration Command'), select(commands)),
        ], {}, t('命令可以使用 HARNESS_CANDIDATES_JSON 读取候选工程路径，测试目录由本次联调独享。', 'Receives HARNESS_CANDIDATES_JSON with candidate repo paths in an isolated work directory.'))
      }
      case 'release': {
        const value = board.runs.filter(x => x.status === 'accepted')
        return openForm(t('申请本地发布包', 'Request Local Release Export'), 'release', [
          field('runs', t('候选运行 ID，一行一个', 'Candidate Run IDs (one per line)'), lines(value.length === 1 ? value[0].id : '')),
          field('destination', t('既有导出目录的绝对路径', 'Export Destination Directory (Absolute Path)')),
          field('notes', t('发布说明', 'Release Notes'), area()),
          field('rollback', t('回滚说明', 'Rollback Plan'), area()),
        ], {}, value.map(x => `${task(x.task_id)?.title} · ${x.id}`).join('\n') || t('暂无已验收的运行。', 'No accepted runs yet.'))
      }
      case 'approveRelease':
      case 'rejectRelease': {
        const x = row(board.releases, key)
        return openForm(form === 'approveRelease' ? t('批准本地导出', 'Approve Release Export') : t('拒绝本地导出', 'Reject Release Export'), 'decideRelease', [],
          { id: key, digest: x.digest, approve: form === 'approveRelease' }, `${x.destination}\n${x.digest}`)
      }
      case 'sourceFile': return openForm(t('导入本地文本', 'Import Local File'), 'source', [field('path', t('资料目录内的绝对路径', 'Absolute Path Inside Source Directory'))], { label: t('本地资料', 'Local Source'), origin: t('本地文件', 'Local File') })
      case 'sourcePaste': return openForm(t('粘贴资料或旧聊天', 'Paste Brief or Transcript'), 'source', [field('label', t('标题', 'Title')), field('origin', t('出处', 'Origin')), field('body', t('原文', 'Content'), area())])
      case 'sourceDetails': {
        const x = await api(scoped('source', { id: key }))
        return openDetail(x.label, tag(x.status) + small(' ' + x.origin) + pre(x.body) + button(t('仅供本地', 'Local Only'), 'confirmSource', key, 'local') + button(t('允许模型使用', 'Authorize for Model'), 'confirmSource', key, 'model'))
      }
      case 'confirmSource': {
        const x = await api(scoped('source', { id: key }))
        return openForm(t('确认资料用途', 'Confirm Source Visibility'), 'confirmSource', [], { id: key, digest: x.digest, scope: extra },
          extra === 'model' ? t('允许在明确选择该资料的 Run 中发送给模型。', 'Authorizes agents to read this source during planning & builds.') : t('将该资料保留供本地查阅。', 'Keeps this source local-only and excluded from LLM prompts.'))
      }
      case 'meeting': return openForm(extra === 'kickoff' ? t('发起启动会', 'Schedule Kickoff Meeting') : t('发起复盘会', 'Schedule Retrospective'), 'meeting', [
        field('title', t('会议标题', 'Meeting Title')),
        field('notes', t('材料与待决事项', 'Agenda & Notes'), area()),
        field('triggerId', t('触发标识', 'Trigger ID'), { value: crypto.randomUUID() }),
      ], { kind: extra })
      case 'decideMeeting': {
        const x = row(board.meetings, key)
        return openForm(t('记录确认的决议', 'Record Meeting Decision'), 'decideMeeting', [
          field('decisionId', x.kind === 'kickoff' ? t('承诺编号', 'Commitment ID') : t('行动编号', 'Action ID'), { value: x.kind === 'kickoff' ? 'P-01' : 'A-01' }),
          field('decisionBody', x.kind === 'kickoff' ? t('首发承诺内容', 'Launch Commitment') : t('改进行动内容', 'Action Item'), area()),
          ...(x.kind === 'kickoff' ? [] : [field('decisionOwner', t('行动负责人', 'Owner'), select(board.members.map(m => [m.id, m.name]), board.members[0]?.id ?? ''))]),
        ], { id: key }, x.notes)
      }
      case 'scenario': return openForm(t('提交验收场景', 'Add Verification Scenario'), 'scenario', [
        field('commitmentId', t('关联承诺', 'Linked Commitment'), optional(select([['', t('待澄清', 'Unassigned')], ...new Map(board.commitments.map(x => [x.id, `${x.id} · ${x.body}`]))]))),
        field('body', t('操作、预期和失败条件', 'Steps, Expected Output & Failure Condition'), area()),
      ])
      case 'memory':
      case 'editMemory': {
        const x = form === 'editMemory' ? board.memory.find(m => m.id === key && m.version === Number(extra)) : null
        const kind = x?.kind ?? extra
        return openForm(t('提交项目经验候选', 'Propose Project Rule or Skill'), 'memory', [
          field('title', t('名称', 'Title'), { value: x?.title }),
          field('body', t('内容和适用范围', 'Rule Body & Scope'), area(x?.body)),
          field('sourceId', t('来源 ID', 'Source ID'), optional({ value: x?.source_id })),
          ...(kind === 'skill' ? [field('authorId', t('提出者', 'Author'), select(board.members.map(m => [m.id, m.name]), x?.author_id))] : []),
        ], { kind, ...(x ? { id: x.id } : {}) })
      }
      case 'trial': return openForm(t('登记独立复跑', 'Record Skill Trial'), 'trial', [
        field('runId', t('不同负责人完成的运行', 'Verification Run'), select(board.runs.filter(x => ['accepted', 'failed', 'rejected'].includes(x.status)).map(x => [x.id, `${task(x.task_id)?.title} · ${memberName(x.member_id)}`]))),
        field('sample', t('使用的样本及与原样本区别', 'Trial Case & Difference from Baseline'), area()),
      ], { id: key, version: Number(extra) })
      case 'publish':
      case 'retire': return openForm(form === 'publish' ? t('发布版本', 'Publish Version') : t('停用版本', 'Retire Version'), 'publish', [], { id: key, version: Number(extra), retire: form === 'retire' })
      case 'seen': return perform('seen', { cursor: Number(key) })
    }
  }

  return {
    field,
    choices,
    openForm,
    openDetail,
    openPrototypeModal,
    actionForm,
  }
}
