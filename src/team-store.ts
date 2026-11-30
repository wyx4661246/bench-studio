import { randomUUID } from 'node:crypto'
import { basename, relative, resolve } from 'node:path'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { CompanyStore, builtinSkillText } from './company-store.ts'
import { readGitBytes } from './project-store.ts'
import { absolutePath, choice, id, ids, integer, list, object, parse, relativePath, sha, text } from './contracts.ts'
import type { Check, Command, Input, Rule, Spec } from './contracts.ts'
import { planningSkills } from './presets.ts'
import { analysisPacket, analysisProtocol, correctionPacket, maxAnalysisAttempts, reviewAnalysis } from './analysis-loop.ts'
import type { AnalysisKind } from './presets.ts'

type Executor = { kind: 'opencode' | 'dsh'; executable: string; credential_env: string; version: string; probe: string }
type Snapshot = {
  projectId: string; taskId: string; issueId: string; memberId: string; revision: number; generation: number;
  repoId: string; directory: string; baselineCommit: string; resumeCommit: string | null; manualCommit: string | null;
  executor: Executor; model: string; roleVersion: number; instructions: string; skills: string[];
  sources: { id:string; label: string; digest: string; body: string }[];
  trial: { id:string; version:number; sample:string } | null; objective: string; rule: Rule; commands: Command[];
}
export type WorkRun = {
  id: string; project_id: string; task_id: string; member_id: string; status: string; snapshot: string;
  workspace: string | null; commit_sha: string | null; artifact_digest: string | null; child_pid: number | null;
  resume_commit: string | null; detail: string;
}
export type { Snapshot }
export type AnalysisSnapshot = { protocol?:string; reviewTarget?:{id:string;digest:string}; issueRevision?:number; executor: Executor; model: string; roleVersion: number; prompt: string; issueId: string | null; sources: {id:string;digest:string}[] }
export type AnalysisRun = { id: string; project_id: string; member_id: string; kind: AnalysisKind; state: string; snapshot: string; output: string }


const active = "('queued','preparing','running','stopping','unknown')"

export class TeamStore extends CompanyStore {
  issueProject(commandId: string, a: Input) {
    return this.command('companyIssue',[commandId],a,() => {
      const projectId = id(a.projectId)
      if (this.getProject(projectId)) throw new Error('项目已经存在')
      const name = text(a.name,'项目名称',140)
      this.writeProject({projectId,name,expectedRevision:0,rootDirectory:absolutePath(a.rootDirectory),
        sourceDirectories:list(a.sourceDirectories ?? []).map(absolutePath)})
      this.staffProject(projectId,a.employees)
      const order = this.#post(projectId,{kind:'feature',title:name,body:text(a.goal,'项目目标',4000)})
      return {projectId,...order}
    })
  }

  #project(projectId: string) {
    const project = this.getProject(projectId)
    if (!project) throw new Error('项目不存在')
    return project
  }

  #issue(projectId: string, issueId: string) {
    const issue = this.db.prepare('SELECT * FROM issues WHERE id=? AND project_id=?').get(issueId, projectId)
    if (!issue) throw new Error('工单不属于当前项目')
    return issue
  }

  #task(projectId: string, taskId: string) {
    const task = this.db.prepare('SELECT t.* FROM tasks t JOIN issues i ON i.id=t.issue_id WHERE t.id=? AND i.project_id=?')
      .get(taskId, projectId)
    if (!task) throw new Error('任务不属于当前项目')
    return task
  }

  dispatch(projectId: string, action: string, commandId: string, args: Input) {
    this.#project(projectId)
    return this.command(action, [projectId, commandId], args, () => {
      switch (action) {
        case 'post': return this.#post(projectId, args)
        case 'executor': return this.#saveExecutor(projectId, args)
        case 'role': return this.#saveRole(projectId, args)
        case 'member': return this.#saveMember(projectId, args)
        case 'command': return this.#saveCommand(projectId, args)
        case 'spec': return this.#proposeSpec(projectId, args)
        case 'decideSpec': return this.#decideSpec(projectId, args)
        case 'task': return this.#addTask(projectId, args)
        case 'run': return this.#scheduleRun(projectId, args)
        case 'stop': return this.#stop(projectId, id(args.runId))
        case 'reviewRun': return this.#reviewRun(projectId, args)
        case 'interrupt': return this.#interrupt(projectId, args)
        case 'decideInterrupt': return this.#decideInterrupt(projectId, args)
        case 'integration': return this.#requestIntegration(projectId,args)
        case 'release': return this.#requestRelease(projectId, args)
        case 'decideRelease': return this.#decideRelease(projectId, args)
        case 'reconcile': return this.reconcileRun(projectId,id(args.id))
        case 'source': return this.#source(projectId, args)
        case 'confirmSource': return this.#confirmSource(projectId, args)
        case 'memory': return this.#memory(projectId, args)
        case 'trial': return this.#trial(projectId, args)
        case 'publish': return this.#publish(projectId, args)
        case 'meeting': return this.#meeting(projectId, args)
        case 'decideMeeting': return this.#decideMeeting(projectId, args)
        case 'scenario': return this.#scenario(projectId, args)
        case 'ask': return this.#ask(projectId,args)
        case 'answerAnalysis': return this.#answerAnalysis(projectId,args)
        case 'adoptAnalysis': return this.#adoptAnalysis(projectId,args)
        case 'operationsPlan': return this.#operationsPlan(projectId,args)
        case 'feedback': return this.#feedback(projectId,args)
        case 'analysisExit': return this.#analysisExit(projectId,id(args.id))
        case 'seen': return this.#seen(projectId, args)
        default: throw new Error('未知项目操作')
      }
    })
  }

  #post(projectId: string, a: Input) {
    const body = text(a.body, '原始消息', 20000)
    const type = choice(a.kind ?? 'note', ['note','feature','bug','complaint'] as const)
    const memberId = a.memberId ? id(a.memberId) : null
    if (memberId && !this.db.prepare('SELECT 1 FROM members WHERE project_id=? AND id=?').get(projectId, memberId)) {
      throw new Error('找不到该成员')
    }
    const messageId = randomUUID()
    this.db.prepare('INSERT INTO messages(id,project_id,body,member_id) VALUES (?,?,?,?)').run(messageId, projectId, body, memberId)
    if (type === 'note') return { messageId }
    const issueId = randomUUID()
    this.db.prepare('INSERT INTO issues(id,project_id,title,kind,priority,origin_message_id) VALUES (?,?,?,?,?,?)')
      .run(issueId, projectId, text(a.title, '标题', 140), type, integer(a.priority ?? 2, 0, 3), messageId)
    this.db.prepare('INSERT INTO specs VALUES (?,1,?)').run(issueId, sha(body))
    return { messageId, issueId }
  }

  #saveExecutor(projectId: string, a: Input) {
    const key = id(a.id)
    if (this.db.prepare('SELECT 1 FROM company_bindings WHERE project_id=? AND local_executor=?').get(projectId,key)) {
      throw new Error('请在工作室岗位中配置执行器')
    }
    const kind = choice(a.kind, ['opencode','dsh'] as const)
    const executable = absolutePath(a.executable)
    const credentials = text(a.credentialEnv, '凭据环境变量名', 80)
    if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(credentials)) throw new Error('凭据引用应为 API Key 环境变量名')
    this.db.prepare(`INSERT INTO executors VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(project_id,id) DO UPDATE SET kind=excluded.kind,executable=excluded.executable,
      credential_env=excluded.credential_env,version=excluded.version,probe=excluded.probe`)
      .run(projectId, key, kind, executable, credentials, text(a.version, '执行器版本', 200), JSON.stringify(object(a.probe)))
    return { id: key }
  }

  #saveRole(projectId: string, a: Input) {
    const key = id(a.id)
    if (this.db.prepare('SELECT 1 FROM company_bindings WHERE project_id=? AND local_role=?').get(projectId,key)) {
      throw new Error('请在工作室修改岗位预设')
    }
    const version = Number(this.db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM role_versions WHERE project_id=? AND id=?')
      .get(projectId,key)?.v) + 1
    if (integer(a.expected ?? 0, 0, 1000000) !== version - 1) throw new Error('角色版本已变化')
    if (this.db.prepare('SELECT 1 FROM company_bindings WHERE project_id=? AND local_executor=?').get(projectId,id(a.executorId))) {
      throw new Error('项目专用岗位需要选择项目执行器')
    }
    const skills = ids(a.skills ?? [])
    for (const skill of skills) {
      if (!this.db.prepare("SELECT 1 FROM memory_versions WHERE project_id=? AND id=? AND kind='skill' AND status='published'").get(projectId, skill)) {
        throw new Error(`Skill 尚未发布：${skill}`)
      }
    }
    this.db.prepare('INSERT INTO role_versions VALUES (?,?,?,?,?,?,?,?)').run(projectId,key,version,
      text(a.title, '岗位', 100),text(a.instructions, '岗位职责', 20000),id(a.executorId),text(a.model,'模型',250),JSON.stringify(skills))
    return { id: key, version }
  }

  #saveMember(projectId: string, a: Input) {
    const key = id(a.id)
    const roleId = id(a.roleId)
    const roleVersion = integer(a.roleVersion, 1, 1000000)
    const grants = object(a.grants ?? {})
    if (this.db.prepare("SELECT 1 FROM analysis_runs WHERE project_id=? AND member_id=? AND state IN ('queued','running','unknown')").get(projectId,key)
      || this.db.prepare(`SELECT 1 FROM work_runs WHERE project_id=? AND member_id=? AND status IN ${active}`).get(projectId,key)) {
      throw new Error('成员仍有活动运行，先停止并核查退出')
    }
    const assigned = this.db.prepare('SELECT m.* FROM members m JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id WHERE m.project_id=? AND m.id=?').get(projectId,key)
    if (!assigned && this.db.prepare('SELECT 1 FROM company_bindings WHERE project_id=? AND local_role=?').get(projectId,roleId)) {
      throw new Error('请从工作室名册派驻员工')
    }
    if (assigned && (assigned.role_id !== roleId || assigned.role_version !== roleVersion || assigned.name !== a.name || assigned.concurrency !== a.concurrency)) {
      throw new Error('工作室派驻的员工只能在项目内调整工程授权')
    }
    this.db.prepare(`INSERT INTO members VALUES (?,?,?,?,?,?) ON CONFLICT(project_id,id) DO UPDATE SET
      name=excluded.name,role_id=excluded.role_id,role_version=excluded.role_version,concurrency=excluded.concurrency`)
      .run(projectId,key,text(a.name,'成员姓名',100),roleId,roleVersion,integer(a.concurrency ?? 1,1,8))
    this.db.prepare('DELETE FROM member_repos WHERE project_id=? AND member_id=?').run(projectId,key)
    for (const [repo, grant] of Object.entries(grants)) {
      this.db.prepare('INSERT INTO member_repos VALUES (?,?,?,?)').run(projectId,key,id(repo),choice(grant,['read','write'] as const))
    }
    return { id: key }
  }

  #saveCommand(projectId: string, a: Input) {
    const repoId = id(a.repoId)
    const key = id(a.id)
    const version = Number(this.db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM repo_commands WHERE project_id=? AND repo_id=? AND id=?')
      .get(projectId,repoId,key)?.v) + 1
    const executable = realpathSync(absolutePath(a.executable))
    if (!statSync(executable).isFile()) throw new Error('命令应指向可执行文件')
    const args = list(a.args ?? []).map(arg => {
      if (typeof arg !== 'string' || arg.includes('\0') || arg.length > 2000) throw new Error('命令参数无效')
      return arg
    })
    this.db.prepare('INSERT INTO repo_commands VALUES (?,?,?,?,?,?,?,?)').run(projectId,repoId,key,version,executable,
      JSON.stringify(args),relativePath(a.directory ?? '.',true),integer(a.timeout ?? 60000,1000,600000))
    return { id: key, version }
  }

  #resolveCheck(projectId: string, repoId: string, item: unknown): Command {
    const value = object(item)
    const key = id(value.id)
    const version = integer(value.version,1,1000000)
    const cmd = this.db.prepare('SELECT * FROM repo_commands WHERE project_id=? AND repo_id=? AND id=? AND version=?')
      .get(projectId,repoId,key,version)
    if (!cmd) throw new Error(`验收命令未登记：${repoId}/${key}@${version}`)
    return { repoId,id:key,version,executable:String(cmd.executable),args:parse(cmd.args),directory:String(cmd.directory),timeout:Number(cmd.timeout) }
  }

  #requireScenario(projectId: string, scenarioId: string) {
    const scenario = this.db.prepare(`SELECT s.id,s.commitment_id,s.commitment_version,
      (SELECT max(v.version) FROM commitments v WHERE v.project_id=s.project_id AND v.id=s.commitment_id) AS active_version
      FROM test_scenarios s WHERE s.project_id=? AND s.id=?`).get(projectId,scenarioId)
    if (!scenario?.commitment_id || scenario.active_version !== scenario.commitment_version) {
      throw new Error('验收场景未关联当前已批准的承诺')
    }
    return scenario
  }

  #proposeSpec(projectId: string, a: Input) {
    const issueId = id(a.issueId)
    const issue = this.#issue(projectId,issueId)
    const repositories = this.listRepositories(projectId)
    const rules = list(a.rules,20).map(value => {
      const item = object(value)
      const repoId = id(item.repoId)
      const repo = repositories.find(entry => entry.repoId === repoId)
      if (!repo) throw new Error(`未绑定工程：${repoId}`)
      const paths = list(item.paths,100).map(path => relativePath(path))
      if (!paths.length) throw new Error('至少指定一个允许写入的文件或目录')
      const anchors = list(item.anchors ?? []).map(file => {
        const path = relativePath(file)
        const body = readGitBytes(repo.directory,'show',`${repo.baselineCommit}:${path}`)
        return { file:path, sha256:sha(body) }
      })
      const checks: Check[] = list(item.checks).map(check => {
        const { id,version } = this.#resolveCheck(projectId,repoId,check)
        return { repoId,id,version }
      })
      if (!checks.length) throw new Error('至少绑定一条已登记的验收命令')
      return { repoId, baseline:repo.baselineCommit, paths:Array.from(new Set(paths)).sort(), anchors, checks }
    })
    if (!rules.length || new Set(rules.map(rule => rule.repoId)).size !== rules.length) throw new Error('请选择互不重复的工程')
    const scenarios = ids(a.scenarios ?? [])
    for (const scenarioId of scenarios) this.#requireScenario(projectId,scenarioId)
    const content: Spec = { description:text(a.description,'方案',20000), rules, scenarios }
    const serialized = JSON.stringify(content)
    const ordinal = Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),0) AS n FROM proposals WHERE issue_id=?').get(issueId)?.n) + 1
    const proposalId = randomUUID()
    const digest = sha(serialized)
    this.db.prepare("UPDATE proposals SET status='superseded' WHERE issue_id=? AND status='pending'").run(issueId)
    this.db.prepare("INSERT INTO proposals VALUES (?,?,?,?,?,?,?,'pending',NULL)")
      .run(proposalId,projectId,issueId,ordinal,Number(issue.current_revision),digest,serialized)
    return { id:proposalId,digest,ordinal }
  }

  #decideSpec(projectId: string, a: Input) {
    const key = id(a.id)
    const proposal = this.db.prepare('SELECT * FROM proposals WHERE project_id=? AND id=?').get(projectId,key)
    if (!proposal || proposal.status !== 'pending' || proposal.digest !== a.digest) throw new Error('方案审批已变更，请刷新')
    if (a.approve !== true) {
      this.db.prepare("UPDATE proposals SET status='rejected',reason=? WHERE id=?").run(text(a.reason,'退回原因'),key)
      return { id:key,status:'rejected' }
    }
    const issueId = String(proposal.issue_id)
    const expectedRevision = Number(proposal.expected_revision)
    this.#issue(projectId,issueId)
    const content = parse<Spec>(proposal.content)
    for (const scenario of content.scenarios) this.#requireScenario(projectId,scenario)
    const repos = this.listRepositories(projectId)
    for (const rule of content.rules) {
      if (repos.find(repo=>repo.repoId===rule.repoId)?.baselineCommit !== rule.baseline) throw new Error('工程基线已变化')
    }
    const tasks = this.db.prepare('SELECT id FROM tasks WHERE issue_id=?').all(issueId).map(row => String(row.id))
    const result = this.applySpec({ issueId,expectedRevision,revision:expectedRevision + 1,digest:String(proposal.digest),impactedTaskIds:tasks })
    this.db.prepare("UPDATE proposals SET status='approved' WHERE id=?").run(key)
    this.db.prepare(`UPDATE work_runs SET status=CASE status WHEN 'queued' THEN 'superseded' WHEN 'unknown' THEN 'unknown' ELSE 'stopping' END,
      detail='方案升版' WHERE task_id IN (SELECT id FROM tasks WHERE issue_id=?) AND status IN ${active}`).run(issueId)
    this.db.prepare(`UPDATE work_runs SET status='superseded' WHERE task_id IN (SELECT id FROM tasks WHERE issue_id=?)
      AND status IN ('ready','accepted','paused')`).run(issueId)
    return { ...result,id:key,status:'approved' }
  }

  #approvedSpec(issueId: string, revision: number): Spec {
    const row = this.db.prepare(`SELECT p.content FROM proposals p JOIN specs s ON s.issue_id=p.issue_id
      AND s.digest=p.digest AND s.revision=p.expected_revision+1
      WHERE p.issue_id=? AND s.revision=? AND p.status='approved'`).get(issueId,revision)
    if (!row) throw new Error('工单还没有可执行的已批准方案')
    return parse(row.content)
  }

  #addTask(projectId: string, a: Input) {
    const issueId = id(a.issueId)
    const issue = this.#issue(projectId,issueId)
    const repoId = id(a.repoId)
    const revision = Number(issue.current_revision)
    if (!this.#approvedSpec(issueId,revision).rules.some(rule => rule.repoId === repoId)) throw new Error('工程不在方案批准范围')
    const memberId = a.memberId ? id(a.memberId) : null
    if (memberId && !this.db.prepare("SELECT 1 FROM member_repos WHERE project_id=? AND member_id=? AND repo_id=? AND access='write'")
      .get(projectId,memberId,repoId)) throw new Error('成员没有该工程的写入授权')
    const taskId = randomUUID()
    this.db.prepare('INSERT INTO tasks(id,issue_id,repo_id,revision,title,member_id) VALUES (?,?,?,?,?,?)')
      .run(taskId,issueId,repoId,revision,text(a.title,'任务标题',140),memberId)
    for (const dependency of ids(a.dependencies ?? [])) {
      this.#task(projectId,dependency)
      this.db.prepare('INSERT INTO task_dependencies VALUES (?,?)').run(taskId,dependency)
    }
    return { id:taskId }
  }

  #scheduleRun(projectId: string, a: Input) {
    const taskId = id(a.taskId)
    const task = this.#task(projectId,taskId)
    const issueId = String(task.issue_id)
    const repoId = String(task.repo_id)
    const revision = Number(task.revision)
    const generation = Number(task.generation)
    const spec = this.#approvedSpec(issueId,revision)
    for (const scenarioId of spec.scenarios) this.#requireScenario(projectId,scenarioId)
    const rule = spec.rules.find(item => item.repoId === repoId)
    if (!rule) throw new Error('此工程已退出当前方案')
    const repo = this.listRepositories(projectId).find(item => item.repoId === repoId)
    if (!repo || repo.baselineCommit !== rule.baseline) throw new Error('工程基线已变化，需批准新版方案')
    const requested = a.memberId ? id(a.memberId) : task.member_id
    const member = this.db.prepare(`SELECT m.id,r.instructions,r.version AS role_version,r.model,r.skills,e.kind,
      e.executable,e.credential_env,e.version,e.probe,cb.role_id AS company_role
      FROM members m JOIN member_repos g ON g.project_id=m.project_id AND g.member_id=m.id
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      WHERE m.project_id=? AND g.repo_id=? AND g.access='write' AND (? IS NULL OR m.id=?)
        AND e.version<>'' AND c.used<c.capacity ORDER BY c.used,m.id LIMIT 1`).get(projectId,repoId,requested,requested)
    if (!member) throw new Error('当前没有获准且有空闲名额的成员，请检查执行器连接、工程授权和并发占用')
    const missing = this.db.prepare(`SELECT d.dependency_id FROM task_dependencies d JOIN tasks t ON t.id=d.dependency_id
      WHERE d.task_id=? AND NOT EXISTS(SELECT 1 FROM work_runs w WHERE w.task_id=t.id AND w.status='accepted'
       AND json_extract(w.snapshot,'$.revision')=t.revision AND json_extract(w.snapshot,'$.generation')=t.generation)`).get(taskId)
    if (missing) throw new Error(`依赖尚未验收：${missing.dependency_id}`)
    const sourceIds = ids(a.sources ?? [])
    const sources = sourceIds.map(sourceId => this.#modelSource(projectId,sourceId))
    const skills = parse<string[]>(member.skills).flatMap(skillId => {
      if (member.company_role) return [builtinSkillText(skillId)]
      const row = this.db.prepare("SELECT body FROM memory_versions WHERE project_id=? AND id=? AND status='published' ORDER BY version DESC LIMIT 1")
        .get(projectId,skillId)
      return row ? [String(row.body)] : []
    })
    const previous = a.resume ? this.run(projectId,id(a.resume)) : null
    const previousSnapshot = previous ? parse<Snapshot>(previous.snapshot) : null
    if (previous && (previous.status !== 'paused' || previous.task_id !== taskId || !previous.resume_commit ||
      previousSnapshot?.revision !== revision || previousSnapshot.generation !== generation ||
      previousSnapshot.baselineCommit !== repo.baselineCommit)) throw new Error('检查点已过期或不可用')
    const memberId = String(member.id)
    const manualCommit = a.commit ? text(a.commit,'提交 SHA',64) : previousSnapshot?.manualCommit ?? null
    if (manualCommit && (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(manualCommit) || (a.commit && previous))) {
      throw new Error('待验收提交需使用完整 Git SHA，且与恢复检查点分开提交')
    }
    let trial: Snapshot['trial'] = null
    if (a.trial) {
      const draft = object(a.trial)
      const skillId = id(draft.id)
      const version = integer(draft.version,1,1000000)
      const candidate = this.db.prepare("SELECT * FROM memory_versions WHERE project_id=? AND id=? AND version=? AND kind='skill' AND status='candidate'")
        .get(projectId,skillId,version)
      if (!candidate || candidate.author_id===memberId || manualCommit) throw new Error('Skill 复跑需要另一位成员执行候选步骤')
      trial = {id:skillId,version,sample:text(draft.sample,'独立样本或样本引用',1000)}
      skills.push(String(candidate.body))
    }
    const snapshot: Snapshot = {
      projectId,taskId,issueId,memberId,revision,generation,repoId,directory:repo.directory,baselineCommit:repo.baselineCommit,
      resumeCommit:previous?.resume_commit ?? null,manualCommit,
      executor:{ kind:member.kind as Executor['kind'],executable:String(member.executable),
        credential_env:String(member.credential_env),version:String(member.version),probe:String(member.probe) },
      model:String(member.model),roleVersion:Number(member.role_version),instructions:String(member.instructions),skills,sources,trial,
      objective:`${task.title ?? ''}\n${spec.description}`,rule,commands:rule.checks.map(check => this.#resolveCheck(projectId,repoId,check)),
    }
    if (JSON.stringify(snapshot).length > 100000) throw new Error('本次资料太多，请缩小运行范围')
    const runId = randomUUID()
    this.db.prepare("INSERT INTO work_runs(id,project_id,task_id,member_id,status,snapshot) VALUES (?,?,?,?,'queued',?)")
      .run(runId,projectId,taskId,memberId,JSON.stringify(snapshot))
    this.db.prepare("UPDATE work_runs SET status='superseded' WHERE task_id=? AND id!=? AND status IN ('ready','accepted')")
      .run(taskId,runId)
    this.record(runId,'queued',manualCommit ? '等待验证已指定提交' : '等待执行器')
    return { id:runId,memberId }
  }

  run(projectId: string, runId: string): WorkRun {
    const run = this.db.prepare('SELECT * FROM work_runs WHERE project_id=? AND id=?').get(projectId,runId)
    if (!run) throw new Error('运行不属于当前项目')
    return run as unknown as WorkRun
  }

  #stop(projectId: string, runId: string) {
    this.run(projectId,runId)
    const result = this.db.prepare(`UPDATE work_runs SET status=CASE status WHEN 'queued' THEN 'paused' ELSE 'stopping' END,
      detail='负责人请求暂停' WHERE id=? AND status IN ('queued','preparing','running')`).run(runId)
    if (!result.changes) throw new Error('只有等待和执行中的任务可以暂停')
    return { id:runId }
  }

  #reviewRun(projectId: string, a: Input) {
    const run = this.run(projectId,id(a.id))
    if (run.status !== 'ready') throw new Error('产物不可验收')
    this.assertCurrent(run)
    const next = a.approve === true ? 'accepted' : 'rejected'
    const detail = a.approve === true ? '已验收' : text(a.reason,'退回原因')
    this.db.prepare('UPDATE work_runs SET status=?,detail=? WHERE id=?').run(next,detail,run.id)
    return { id:run.id,status:next }
  }

  assertCurrent(run: WorkRun) {
    const task = this.#task(run.project_id,run.task_id)
    const snapshot = parse<Snapshot>(run.snapshot)
    if (snapshot.revision !== task.revision || snapshot.generation !== task.generation) throw new Error('运行使用旧方案')
    return snapshot
  }

  #interrupt(projectId: string, a: Input) {
    const run = this.run(projectId,id(a.runId))
    const issue = this.#issue(projectId,id(a.issueId))
    if (issue.kind !== 'complaint' || issue.id === parse<Snapshot>(run.snapshot).issueId) throw new Error('请选择不同的客诉工单')
    if (!['running','preparing','queued'].includes(run.status)) throw new Error('选中的运行无法抢占')
    const key = randomUUID()
    this.db.prepare("INSERT INTO interruptions VALUES (?,?,?,?,?,'pending')")
      .run(key,projectId,run.id,String(issue.id),text(a.reason,'排期影响'))
    return { id:key }
  }

  #decideInterrupt(projectId: string, a: Input) {
    const key = id(a.id)
    const row = this.db.prepare("SELECT * FROM interruptions WHERE project_id=? AND id=? AND status='pending'").get(projectId,key)
    if (!row) throw new Error('插单已处理')
    if (a.approve === true) {
      this.#stop(projectId,String(row.run_id))
      this.db.prepare('UPDATE issues SET priority=0 WHERE project_id=? AND id=?').run(projectId,String(row.issue_id))
    }
    this.db.prepare("UPDATE interruptions SET status=? WHERE id=?").run(a.approve === true ? 'approved' : 'rejected',key)
    return { id:key }
  }

  #releaseRuns(projectId: string, runIds: string[]) {
    return runIds.map(runId => {
      const run = this.run(projectId,runId)
      if (run.status !== 'accepted' || !run.commit_sha || !run.artifact_digest) throw new Error('发布包只采用当前已验收产物')
      const snapshot = this.assertCurrent(run)
      const approved = this.#approvedSpec(snapshot.issueId,snapshot.revision)
      for (const scenario of approved.scenarios) this.#requireScenario(projectId,scenario)
      const checks = this.db.prepare('SELECT id, command_id, command_version FROM test_receipts WHERE run_id=? AND commit_sha=? AND passed=1')
        .all(run.id,run.commit_sha)
      for (const check of snapshot.commands) {
        if (!checks.some(row => row.command_id === check.id && row.command_version === check.version)) throw new Error('缺少当前产物的必验回执')
      }
      return { runId,taskId:run.task_id,repoId:snapshot.repoId,baseline:snapshot.baselineCommit,revision:snapshot.revision,
        generation:snapshot.generation,commit:run.commit_sha,digest:run.artifact_digest,checks:checks.map(check => String(check.id)).sort() }
    })
  }

  #requestIntegration(projectId: string, a: Input) {
    const runs = ids(a.runs)
    const artifacts = this.#releaseRuns(projectId,runs)
    if (artifacts.length<2 || new Set(artifacts.map(artifact=>artifact.repoId)).size !== artifacts.length) {
      throw new Error('联调至少选择两个不同工程的已验收产物')
    }
    const repoId = id(a.repoId)
    if (!artifacts.some(artifact=>artifact.repoId===repoId)) throw new Error('联调命令必须属于一个候选工程')
    const command = this.#resolveCheck(projectId,repoId,a)
    const manifest = JSON.stringify(artifacts)
    const config = JSON.stringify(command)
    const prev = this.db.prepare("SELECT id,state FROM integration_checks WHERE project_id=? AND manifest=? AND command=?")
      .get(projectId,manifest,config)
    if (prev) {
      if (prev.state==='failed') this.db.prepare("UPDATE integration_checks SET state='queued',output='' WHERE id=?").run(String(prev.id))
      return {id:prev.id}
    }
    const key = randomUUID()
    this.db.prepare("INSERT INTO integration_checks(id,project_id,manifest,command,state) VALUES (?,?,?,?,'queued')")
      .run(key,projectId,manifest,config)
    return {id:key}
  }

  pendingIntegrations() {
    return this.db.prepare("SELECT * FROM integration_checks WHERE state='queued' ORDER BY rowid").all()
  }

  claimIntegration(key: string) {
    return this.db.prepare("UPDATE integration_checks SET state='running' WHERE id=? AND state='queued'").run(key).changes===1
  }

  finishIntegration(key: string, passed: boolean, output: string) {
    this.db.prepare("UPDATE integration_checks SET state=?,output=? WHERE id=? AND state='running'")
      .run(passed?'passed':'failed',output.slice(-65000),key)
  }

  #requestRelease(projectId: string, a: Input) {
    const runIds = ids(a.runs)
    if (!runIds.length) throw new Error('至少选择一个已验收产物')
    const artifacts = this.#releaseRuns(projectId,runIds)
    if (new Set(artifacts.map(artifact => artifact.repoId)).size !== artifacts.length) throw new Error('每个工程只选择一个最终产物')
    const issueIds = [...new Set(artifacts.map(artifact => String(this.#task(projectId,artifact.taskId).issue_id)))]
    for (const issueId of issueIds) {
      const issue = this.#issue(projectId,issueId)
      const spec = this.#approvedSpec(issueId,Number(issue.current_revision))
      if (spec.rules.some(rule => !artifacts.some(artifact => artifact.repoId === rule.repoId &&
          this.#task(projectId,artifact.taskId).issue_id === issueId))) throw new Error('发布清单缺少当前方案中的工程')
    }
    const destination = realpathSync(absolutePath(a.destination))
    if (!statSync(destination).isDirectory()) throw new Error('请选择既有导出目录')
    const integration = artifacts.length > 1 ?
      this.db.prepare("SELECT id FROM integration_checks WHERE project_id=? AND manifest=? AND state='passed' ORDER BY rowid DESC LIMIT 1")
        .get(projectId,JSON.stringify(artifacts)) : null
    if (artifacts.length>1 && !integration) throw new Error('当前多工程组合需要登记命令的联调通过回执')
    const manifest = { projectId, destination, integration:integration?.id ?? null, notes:text(a.notes,'发布说明'), rollback:text(a.rollback,'回滚说明'), artifacts }
    const digest = sha(JSON.stringify(manifest))
    const key = randomUUID()
    this.db.prepare("INSERT INTO release_bundles VALUES (?,?,?,?,?,'pending',NULL)").run(key,projectId,digest,JSON.stringify(manifest),destination)
    return { id:key,digest }
  }

  #decideRelease(projectId: string, a: Input) {
    const key = id(a.id)
    const row = this.db.prepare("SELECT * FROM release_bundles WHERE project_id=? AND id=? AND state='pending'").get(projectId,key)
    if (!row || row.digest !== a.digest) throw new Error('发布申请已变更')
    if (a.approve === true) this.validateRelease(projectId,row.manifest)
    const state = a.approve === true ? 'approved' : 'rejected'
    this.db.prepare('UPDATE release_bundles SET state=? WHERE id=?').run(state,key)
    return { id:key,state }
  }

  validateRelease(projectId: string, manifest: unknown) {
    const data = parse<{ integration?: string; artifacts: ReturnType<TeamStore['releaseArtifacts']> }>(manifest)
    const artifactKey = JSON.stringify(data.artifacts)
    if (JSON.stringify(this.#releaseRuns(projectId,data.artifacts.map(run => run.runId))) !== artifactKey) {
      throw new Error('产物或证据已发生变化')
    }
    if (data.artifacts.length>1 && !this.db.prepare("SELECT 1 FROM integration_checks WHERE id=? AND project_id=? AND manifest=? AND state='passed'")
        .get(data.integration ?? null,projectId,artifactKey)) throw new Error('联调回执已失效')

  }

  releaseArtifacts(projectId: string, runIds: string[]) {
    return this.#releaseRuns(projectId,runIds)
  }

  approvedBundles() {
    return this.db.prepare("SELECT * FROM release_bundles WHERE state='approved' ORDER BY rowid").all()
  }

  finishExport(bundleId: string, receipt: string, success: boolean) {
    this.db.prepare("UPDATE release_bundles SET state=?,receipt=? WHERE id=? AND state='approved'")
      .run(success ? 'exported' : 'stale',receipt,bundleId)
  }

  #source(projectId: string, a: Input) {
    let origin = text(a.origin,'来源',1000)
    let label = text(a.label,'资料标题',200)
    let body: string
    if (a.path) {
      const target = realpathSync(absolutePath(a.path))
      const roots = this.#project(projectId).sourceDirectories ?? []
      if (!roots.some(root => {
        const suffix = relative(root,target)
        return suffix !== '' && suffix !== '..' && !suffix.startsWith('../') && resolve(root,suffix) === target
      })) throw new Error('请选择项目资料目录内的文件')
      const stats = statSync(target)
      if (!stats.isFile() || stats.size > 1024 * 1024) throw new Error('资料应为 1 MB 以下文本文件')
      body = new TextDecoder('utf-8',{ fatal:true }).decode(readFileSync(target))
      if (body.includes('\0') || !body.trim()) throw new Error('无法导入空文件或二进制文档')
      origin = target
      label = basename(target)
    } else {
      body = text(a.body,'资料正文',200000)
    }
    const digest = sha(body)
    const row = this.db.prepare('SELECT id FROM sources WHERE project_id=? AND origin=? AND digest=?').get(projectId,origin,digest)
    if (row) return { id:String(row.id),digest }
    const key = randomUUID()
    this.db.prepare("INSERT INTO sources(id,project_id,label,origin,digest,body,status) VALUES (?,?,?,?,?,?,'pending')")
      .run(key,projectId,label,origin,digest,body)
    return { id:key,digest }
  }

  #confirmSource(projectId: string, a: Input) {
    const key = id(a.id)
    const scope = choice(a.scope,['local','model'] as const)
    const row = this.db.prepare("UPDATE sources SET status=? WHERE project_id=? AND id=? AND digest=? RETURNING id")
      .get(scope,projectId,key,text(a.digest,'资料摘要',64))
    if (!row) throw new Error('来源摘要已变化')
    return { id:key,scope }
  }

  findSources(projectId: string, query: string) {
    this.#project(projectId)
    const term = query.trim()
    return this.db.prepare(`SELECT id,label,origin,digest,status,substr(body,1,400) AS excerpt FROM sources WHERE project_id=?
      AND (instr(lower(label),lower(?))>0 OR instr(lower(body),lower(?))>0) ORDER BY rowid DESC LIMIT 100`).all(projectId,term,term)
  }

  source(projectId: string, key: string) {
    const row = this.db.prepare('SELECT * FROM sources WHERE project_id=? AND id=?').get(projectId,key)
    if (!row) throw new Error('资料不属于项目')
    return row
  }

  #memory(projectId: string, a: Input) {
    const key = a.id ? id(a.id) : randomUUID()
    const kind = choice(a.kind,['rule','skill'] as const)
    const sourceId = a.sourceId ? id(a.sourceId) : null
    if (sourceId && this.source(projectId,sourceId).status === 'pending') throw new Error('先确认来源用途')
    const previous = this.db.prepare('SELECT version,kind FROM memory_versions WHERE project_id=? AND id=? ORDER BY version DESC LIMIT 1').get(projectId,key)
    if (previous && previous.kind !== kind) throw new Error('规则与 Skill 类型不可互换')
    const version = Number(previous?.version ?? 0) + 1
    const authorId = a.authorId ? id(a.authorId) : null
    if (kind === 'skill' && (!authorId || !this.db.prepare('SELECT 1 FROM members WHERE project_id=? AND id=?').get(projectId,authorId))) {
      throw new Error('请选择提出 Skill 的成员')
    }
    this.db.prepare("INSERT INTO memory_versions VALUES (?,?,?,?,?,?,?,?,'candidate')")
      .run(projectId,key,version,kind,text(a.title,'标题',140),text(a.body,'内容',24000),sourceId,authorId)
    return { id:key,version }
  }

  #trial(projectId: string, a: Input) {
    const key = id(a.id)
    const version = integer(a.version,1,1000000)
    const skill = this.db.prepare("SELECT * FROM memory_versions WHERE project_id=? AND id=? AND version=? AND kind='skill' AND status='candidate'")
      .get(projectId,key,version)
    const run = this.run(projectId,id(a.runId))
    const frozen = parse<Snapshot>(run.snapshot).trial
    if (!skill || skill.author_id === run.member_id || !['accepted','failed','rejected'].includes(run.status) ||
      frozen?.id!==key || frozen.version!==version || frozen.sample!==a.sample) {
      throw new Error('复跑需由另一名成员完成并保留运行结果')
    }
    const trial = randomUUID()
    this.db.prepare('INSERT INTO skill_trials VALUES (?,?,?,?,?,?)')
      .run(trial,projectId,key,version,run.id,frozen.sample)
    return { id:trial }
  }

  #publish(projectId: string, a: Input) {
    const key = id(a.id)
    const version = integer(a.version,1,1000000)
    const row = this.db.prepare('SELECT * FROM memory_versions WHERE project_id=? AND id=? AND version=?').get(projectId,key,version)
    if (!row) throw new Error('找不到版本')
    if (a.retire === true) {
      this.db.prepare("UPDATE memory_versions SET status='retired' WHERE project_id=? AND id=? AND version=?")
        .run(projectId,key,version)
      return { id:key,status:'retired' }
    }
    if (row.status !== 'candidate') throw new Error('只有候选可发布')
    if (row.kind === 'skill' && !this.db.prepare(`SELECT 1 FROM skill_trials t JOIN work_runs r ON r.id=t.run_id
      WHERE t.project_id=? AND t.skill_id=? AND t.version=? AND r.status='accepted'`).get(projectId,key,version)) {
      throw new Error('需要已验收的独立复跑')
    }
    this.db.prepare("UPDATE memory_versions SET status='retired' WHERE project_id=? AND id=? AND status='published'").run(projectId,key)
    this.db.prepare("UPDATE memory_versions SET status='published' WHERE project_id=? AND id=? AND version=?").run(projectId,key,version)
    return { id:key,status:'published' }
  }

  #meeting(projectId: string, a: Input) {
    const kind = choice(a.kind,['kickoff','retro'] as const)
    const triggerId = id(a.triggerId)
    const existing = this.db.prepare('SELECT id FROM meetings WHERE project_id=? AND kind=? AND trigger_id=?').get(projectId,kind,triggerId)
    if (existing) return { id:String(existing.id) }
    const key = randomUUID()
    this.db.prepare("INSERT INTO meetings VALUES (?,?,?,?,?,?,'open')").run(key,projectId,kind,triggerId,
      text(a.title,'会议标题',140),text(a.notes,'材料和待决问题',10000))
    return { id:key }
  }

  #decideMeeting(projectId: string, a: Input) {
    const key = id(a.id)
    const meeting = this.db.prepare("SELECT * FROM meetings WHERE project_id=? AND id=? AND state='open'").get(projectId,key)
    if (!meeting) throw new Error('会议已处理')
    const decisions = list(a.decisions,30).map(object)
    if (!decisions.length || new Set(decisions.map(entry=>id(entry.id))).size !== decisions.length) {
      throw new Error('会议至少需要一项决议，且决议标识不可重复')
    }
    for (const entry of decisions) {
      const decisionId = id(entry.id)
      const body = text(entry.body,'决议',4000)
      if (meeting.kind === 'kickoff') {
        const version = Number(this.db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM commitments WHERE project_id=? AND id=?')
          .get(projectId,decisionId)?.v) + 1
        this.db.prepare('INSERT INTO commitments VALUES (?,?,?,?,?)').run(projectId,decisionId,version,key,body)
        continue
      }
      const owner = id(entry.owner)
      const message = this.#post(projectId,{kind:'feature',title:`复盘行动 · ${decisionId}`,body,memberId:owner})
      this.db.prepare('UPDATE issues SET priority=2 WHERE id=?').run(message.issueId ?? null)
    }
    this.db.prepare("UPDATE meetings SET state='decided' WHERE id=?").run(key)
    return { id:key,decisions:decisions.length }
  }

  #scenario(projectId: string, a: Input) {
    const commitmentId = a.commitmentId ? id(a.commitmentId) : null
    const version = commitmentId ? Number(this.db.prepare('SELECT MAX(version) AS v FROM commitments WHERE project_id=? AND id=?')
      .get(projectId,commitmentId)?.v ?? 0) : null
    if (commitmentId && !version) throw new Error('请选择已批准的首发承诺')
    const key = randomUUID()
    this.db.prepare('INSERT INTO test_scenarios VALUES (?,?,?,?,?)').run(key,projectId,commitmentId,version,text(a.body,'测试场景',6000))
    return { id:key,clarification:!commitmentId }
  }

  #answerAnalysis(projectId:string,a:Input) {
    const key=id(a.id)
    const run=this.db.prepare(`SELECT r.* FROM analysis_runs r JOIN analysis_attempts t ON t.run_id=r.id
      WHERE r.id=? AND r.project_id=? AND t.outcome IN ('clarify','exhausted') AND r.state IN ('done','failed')`).get(key,projectId)
    if (!run) throw new Error('此轮没有待处理的问题')
    if (this.db.prepare('SELECT 1 FROM analysis_followups WHERE parent_id=?').get(key)) throw new Error('该问题已由下一次运行接手')
    const previous=parse<AnalysisSnapshot>(run.snapshot)
    const answer=text(a.answer,'负责人答复',4000)
    const next=this.#ask(projectId,{kind:run.kind,memberId:run.member_id,issueId:previous.issueId,sources:previous.sources.map(s=>s.id)},
      run.kind==='independent'?undefined:{question:String(run.detail),answer})
    this.db.prepare('INSERT INTO analysis_followups VALUES (?,?,?)').run(key,next.id,answer)
    this.#post(projectId,{body:'已答复成员问题：'+answer,memberId:run.member_id})
    return next
  }

  #ask(projectId: string, a: Input, clarification?:{question:string;answer:string}) {
    const kind = choice(a.kind,Object.keys(planningSkills) as AnalysisKind[])
    const memberId = id(a.memberId)
    const member = this.db.prepare(`SELECT r.instructions,r.version AS role_version,r.model,r.skills,e.*,cb.role_id AS company_role,c.used,c.capacity FROM members m
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      WHERE m.project_id=? AND m.id=?`).get(projectId,memberId)
    if (!member || Number(member.used) >= Number(member.capacity)) throw new Error('成员未配置或已用完并发名额')
    if (!member.version) throw new Error('请先在工作室岗位中连接执行器')
    if (member.company_role && !parse<string[]>(member.skills).includes(kind)) throw new Error('此岗位版本未配置该 Skill')
    const commitments = this.db.prepare(`SELECT c.id,c.version,c.body FROM commitments c WHERE c.project_id=?
      AND c.version=(SELECT max(v.version) FROM commitments v WHERE v.project_id=c.project_id AND v.id=c.id)
      ORDER BY c.id LIMIT 40`).all(projectId)
    const context: Input = { commitments }
    if (clarification) context.ownerClarification=clarification
    let issueId: string | null = null
    if (kind === 'kickoff') {
      context.goal = text(a.goal,'项目原始目标',6000)
    } else if (kind === 'rubric' || kind === 'quote') {
      context.objective = text(a.goal,'核查目标',4000)
    } else if (kind === 'acceptance') {
      const run = this.run(projectId,id(a.runId))
      const snapshot = parse<Snapshot>(run.snapshot)
      context.candidate = {status:run.status,commit:run.commit_sha,checks:snapshot.rule.checks}
      context.receipts = this.db.prepare('SELECT command_id,command_version,commit_sha,passed,exit_code FROM test_receipts WHERE run_id=?').all(run.id)
    } else if (kind === 'engineering') {
      const repo = this.listRepositories(projectId).find(repo=>repo.repoId===id(a.repoId))
      if (!repo || !this.db.prepare('SELECT 1 FROM member_repos WHERE project_id=? AND member_id=? AND repo_id=?').get(projectId,memberId,repo.repoId)) {
        throw new Error('成员没有该工程的访问权限')
      }
      context.repository = {repoId:repo.repoId,baseline:repo.baselineCommit,branch:repo.baselineBranch}
      if (a.issueId) {
        issueId=id(a.issueId)
        this.#issue(projectId,issueId)
        const candidate = this.db.prepare('SELECT content FROM proposals WHERE project_id=? AND issue_id=? ORDER BY ordinal DESC LIMIT 1')
          .get(projectId,issueId)
        if (candidate) {
          const proposal = parse<Spec>(candidate.content)
          context.proposedContract = proposal.rules.find(rule=>rule.repoId===repo.repoId)
        }
      }
    } else if (kind === 'independent') {
      if (!commitments.length) throw new Error('独立测试须先确认首发承诺')
    } else if (kind === 'retro') {
      context.feedback = this.db.prepare(`SELECT f.version,m.body FROM feedback f JOIN issues i ON i.id=f.issue_id
        JOIN messages m ON m.id=i.origin_message_id WHERE f.project_id=? ORDER BY m.rowid DESC LIMIT 12`).all(projectId)
      context.meetings = this.db.prepare("SELECT title,notes,state FROM meetings WHERE project_id=? AND kind='retro' ORDER BY rowid DESC LIMIT 4").all(projectId)
    } else {
      issueId = id(a.issueId)
      const issue = this.#issue(projectId,issueId)
      context.issue = { revision:issue.current_revision,title:issue.title,body:issue.origin_message_id ?
        this.db.prepare('SELECT body FROM messages WHERE id=? AND project_id=?').get(issue.origin_message_id,projectId)?.body : null }
      if (kind === 'plan') {
        context.repos = this.listRepositories(projectId).map(repo=>({ id:repo.repoId,baseline:repo.baselineCommit }))
        context.scenarioIds = this.db.prepare(`SELECT s.id FROM test_scenarios s WHERE s.project_id=? AND s.commitment_version=
          (SELECT max(c.version) FROM commitments c WHERE c.project_id=s.project_id AND c.id=s.commitment_id) ORDER BY s.rowid DESC LIMIT 80`).all(projectId).map(s=>s.id)
        context.commands = this.db.prepare('SELECT repo_id,id,version,args FROM repo_commands WHERE project_id=? ORDER BY version DESC LIMIT 80').all(projectId)
      } else {
        const spec = this.db.prepare('SELECT id,ordinal,digest,status,content FROM proposals WHERE project_id=? AND issue_id=? ORDER BY ordinal DESC LIMIT 1').get(projectId,issueId)
        if (kind==='review' && a.proposalId && (spec?.id!==a.proposalId || spec?.digest!==a.digest || spec?.status!=='pending'))
          throw new Error('这张评审卡已失效，请打开当前待审方案')
        if (!spec) throw new Error('请先提交待审方案')
        context.proposal = spec
        context.scenarios = this.db.prepare('SELECT * FROM test_scenarios WHERE project_id=? ORDER BY rowid DESC LIMIT 40').all(projectId)
      }
    }
    const sources = kind === 'independent' ? [] : ids(a.sources ?? []).map(sourceId => this.#modelSource(projectId,sourceId))
    if (['rubric','quote'].includes(kind) && !sources.length) throw new Error('请先选择已授权给模型的资料')
    if (sources.length) context.sources = sources
    const key = randomUUID()
    const snapshot: AnalysisSnapshot = {
      executor:{ kind:member.kind as Executor['kind'],executable:String(member.executable),
        credential_env:String(member.credential_env),version:String(member.version),probe:String(member.probe) },
      model:String(member.model),roleVersion:Number(member.role_version),issueId,sources:sources.map(({id,digest})=>({id,digest})),
      reviewTarget:kind==='review'?{id:String(object(context.proposal).id),digest:String(object(context.proposal).digest)}:undefined,
      protocol:analysisProtocol,issueRevision:kind==='plan'?Number(object(context.issue).revision):undefined,
      prompt:analysisPacket(kind,String(member.instructions),context),
    }
    if (snapshot.prompt.length > 80000) throw new Error('分析资料过长，请缩小范围')
    this.db.prepare("INSERT INTO analysis_runs(id,project_id,member_id,kind,state,snapshot) VALUES (?,?,?,?,'queued',?)")
      .run(key,projectId,memberId,kind,JSON.stringify(snapshot))
    return { id:key }
  }

  #adoptAnalysis(projectId: string, a: Input) {
    const key = id(a.id)
    const run = this.db.prepare("SELECT * FROM analysis_runs WHERE project_id=? AND id=? AND state='done'").get(projectId,key)
    if (!run) throw new Error('分析尚未完成')
    const data = object(a.content)
    const snapshot = parse<AnalysisSnapshot>(run.snapshot)
    if (snapshot.protocol===analysisProtocol) {
      const attempt=this.db.prepare('SELECT outcome FROM analysis_attempts WHERE run_id=? ORDER BY attempt DESC LIMIT 1').get(key)
      if (attempt?.outcome!=='accepted') throw new Error('此分析尚未通过交付检查')
      this.assertSourceScopes(projectId,snapshot.sources)
      if (snapshot.issueRevision!==undefined && snapshot.issueId && this.#issue(projectId,snapshot.issueId).current_revision!==snapshot.issueRevision)
        throw new Error('工单方案已升版，请重新编制')
      const review=reviewAnalysis(run.kind as AnalysisKind,snapshot.prompt,JSON.stringify(data))
      if (review.action!=='accept') throw new Error(review.detail)
    }
    if (run.kind === 'plan' && snapshot.issueId) return this.#proposeSpec(projectId,{ ...data,issueId:snapshot.issueId })
    if (run.kind === 'independent') {
      return { scenarios:list(data.scenarios,30).map(value=> {
        const scenario = object(value)
        const commitment = scenario.commitmentId ? id(scenario.commitmentId) : null
        const packet = parse<{context:{commitments:{id:string;version:number}[]}}>(snapshot.prompt)
        const frozen = packet.context.commitments.find(row=>row.id===commitment)
        const current = this.db.prepare('SELECT max(version) AS v FROM commitments WHERE project_id=? AND id=?').get(projectId,commitment)
        if (commitment && (!frozen || frozen.version !== current?.v)) throw new Error('承诺已变化，请重新运行独立设计')
        return this.#scenario(projectId,scenario)
      }) }
    }
    throw new Error('此分析结果可作为原始证据查阅')
  }

  assertSourceScopes(projectId: string, sources: {id:string;digest:string}[]) {
    for (const source of sources) {
      const current = this.#modelSource(projectId,source.id)
      if (current.digest !== source.digest) throw new Error('模型资料授权已变化')
    }
  }

  #modelSource(projectId: string, sourceId: string) {
    const row = this.db.prepare("SELECT * FROM sources WHERE project_id=? AND id=? AND status='model'").get(projectId,sourceId)
    if (!row) throw new Error('资料尚未授权发送给模型')
    return { id:sourceId,label:String(row.label),digest:String(row.digest),body:String(row.body) }
  }

  #operationsPlan(projectId: string, a: Input) {
    const key = id(a.id)
    if (key.length > 68) throw new Error('计划标识最多 68 个字符')
    const interval = integer(a.intervalHours,1,2160)
    const deadline = Date.now() + interval*3600000
    this.db.prepare(`INSERT INTO operations_plans VALUES (?,?,?,?,?,?) ON CONFLICT(project_id,id) DO UPDATE SET
      title=excluded.title,interval_hours=excluded.interval_hours,next_due=excluded.next_due,enabled=excluded.enabled`)
      .run(projectId,key,text(a.title,'计划名称',140),interval,deadline,Number(a.enabled !== false))
    return { id:key }
  }

  #feedback(projectId: string, a: Input) {
    const source = text(a.source,'反馈来源',200)
    const external = text(a.externalId,'外部编号',200)
    const version = text(a.version,'影响版本',200)
    const existing = this.db.prepare('SELECT issue_id FROM feedback WHERE project_id=? AND source=? AND external_id=?')
      .get(projectId,source,external)
    if (existing) return { issueId:existing.issue_id }
    const receipt = this.#post(projectId,{kind:'complaint',title:a.title,body:`来源 ${source} · ${external} · 版本 ${version}\n${text(a.body,'脱敏反馈')}`})
    this.db.prepare('INSERT INTO feedback VALUES (?,?,?,?,?)').run(projectId,source,external,receipt.issueId ?? null,version)
    return receipt
  }

  tickPlans(now: number) {
    const active = this.db.prepare('SELECT * FROM operations_plans WHERE enabled=1 AND next_due<=? ORDER BY next_due').all(now)
    for (const row of active) {
      this.transaction(() => {
        const window = Number(row.interval_hours)*3600000
        const due = Number(row.next_due)
        this.#meeting(String(row.project_id),{ kind:'retro',triggerId:`plan-${row.id}-${due}`,title:row.title,
          notes:`项目计划到期。核查 ${new Date(due-window).toISOString()} 至 ${new Date(now).toISOString()} 的反馈版本、验收回执和上次行动。` })
        const next = due+(Math.floor((now-due)/window)+1)*window
        this.db.prepare('UPDATE operations_plans SET next_due=? WHERE project_id=? AND id=?').run(next,String(row.project_id),String(row.id))
      })
    }
  }

  queuedAnalyses() {
    return this.db.prepare("SELECT * FROM analysis_runs WHERE state='queued' ORDER BY rowid").all() as unknown as AnalysisRun[]
  }

  claimAnalysis(key: string) {
    return this.transaction(()=>{
      const run=this.db.prepare("SELECT snapshot FROM analysis_runs WHERE id=? AND state='queued'").get(key)
      if (!run) return null
      const snapshot=parse<AnalysisSnapshot>(run.snapshot)
      const last=this.db.prepare('SELECT attempt,outcome,detail FROM analysis_attempts WHERE run_id=? ORDER BY attempt DESC LIMIT 1').get(key)
      const attempt=Number(last?.attempt??0)+1
      if (last && (last.outcome!=='correct' || attempt>maxAnalysisAttempts)) throw new Error('分析轮次状态不一致')
      const prompt=last?correctionPacket(snapshot.prompt,String(last.detail)):snapshot.prompt
      this.db.prepare("INSERT INTO analysis_attempts(run_id,attempt,prompt_digest,outcome) VALUES (?,?,?,'running')").run(key,attempt,sha(prompt))
      this.db.prepare("UPDATE analysis_runs SET state='running',child_pid=NULL,detail=? WHERE id=?").run('正在执行第 '+attempt+' 轮',key)
      return {attempt,prompt}
    })
  }

  settleAnalysis(key:string, attempt:number, result:{state:'done'|'failed'|'unknown'; output:string; detail:string}) {
    return this.transaction(()=>{
      const run=this.db.prepare(`SELECT r.* FROM analysis_runs r JOIN analysis_attempts a ON a.run_id=r.id
        WHERE r.id=? AND r.state='running' AND a.attempt=? AND a.outcome='running'`).get(key,attempt)
      if (!run) return false
      const snap=parse<AnalysisSnapshot>(run.snapshot)
      let state:string=result.state, outcome=state==='done'?'accepted':state, detail=result.detail
      const output=result.output.slice(0,65000)
      if (state==='done') {
        this.assertSourceScopes(String(run.project_id),snap.sources)
        if (snap.reviewTarget && !this.db.prepare("SELECT 1 FROM proposals WHERE project_id=? AND id=? AND digest=? AND status='pending'")
          .get(String(run.project_id),snap.reviewTarget.id,snap.reviewTarget.digest)) throw new Error('原评审目标已变化，本轮意见不能用于下一版方案')
        if (snap.protocol===analysisProtocol) {
          const review=reviewAnalysis(run.kind as AnalysisKind,snap.prompt,output)
          detail=review.detail
          if (review.action==='correct') {
            const retry=attempt<maxAnalysisAttempts
            state=retry?'queued':'failed'
            outcome=retry?'correct':'exhausted'
            if (!retry) detail='两轮交付检查均未通过。'+detail
          } else if (review.action==='clarify') {
            outcome='clarify'
          }
        }
      }
      this.db.prepare('UPDATE analysis_attempts SET outcome=?,detail=? WHERE run_id=? AND attempt=?').run(outcome,detail,key,attempt)
      this.db.prepare("UPDATE analysis_runs SET state=?,detail=?,output=?,child_pid=CASE WHEN ?='unknown' THEN child_pid ELSE NULL END WHERE id=?").run(state,detail,output,state,key)
      return true
    })
  }

  analysisPid(key: string, pid: number | undefined) {
    this.db.prepare('UPDATE analysis_runs SET child_pid=? WHERE id=?').run(pid ?? null,key)
  }

  #analysisExit(projectId: string, key: string) {
    const row = this.db.prepare("SELECT child_pid FROM analysis_runs WHERE project_id=? AND id=? AND state='unknown'").get(projectId,key)
    if (!row) throw new Error('分析无需人工核查')
    if (typeof row.child_pid === 'number') {
      try {
        process.kill(-row.child_pid,0)
        throw new Error('原分析进程仍存在')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
    this.db.prepare("UPDATE analysis_runs SET state='failed',detail='已核查退出，可重新执行' WHERE id=?").run(key)
    return {id:key}
  }

  #seen(projectId: string, a: Input) {
    const cursor = integer(a.cursor,0,Number.MAX_SAFE_INTEGER)
    this.db.prepare('INSERT INTO read_cursors VALUES (?,?) ON CONFLICT(project_id) DO UPDATE SET cursor=max(cursor,excluded.cursor)')
      .run(projectId,cursor)
    return { cursor }
  }

  board(projectId: string) {
    const project = this.#project(projectId)
    const rows = (sql: string) => this.db.prepare(sql).all(projectId)
    const cursor = Number(this.db.prepare('SELECT cursor FROM read_cursors WHERE project_id=?').get(projectId)?.cursor ?? 0)
    const notices = this.db.prepare(`SELECT rr.seq,rr.kind,rr.body,rr.run_id FROM run_records rr JOIN work_runs r ON r.id=rr.run_id
      WHERE r.project_id=? AND rr.seq>? AND rr.kind NOT IN ('output','error') ORDER BY rr.seq DESC LIMIT 30`).all(projectId,cursor)
    return {
      project, repos:this.listRepositories(projectId), messages:rows('SELECT * FROM messages WHERE project_id=? ORDER BY rowid DESC LIMIT 100').reverse(),
      issues:rows('SELECT * FROM issues WHERE project_id=? ORDER BY priority,rowid DESC'),
      tasks:rows(`SELECT t.*,m.name AS member_name FROM tasks t JOIN issues i ON i.id=t.issue_id
        LEFT JOIN members m ON m.project_id=i.project_id AND m.id=t.member_id WHERE i.project_id=? AND t.title IS NOT NULL ORDER BY t.rowid`),
      proposals:rows('SELECT * FROM proposals WHERE project_id=? ORDER BY rowid DESC'),
      runs:rows('SELECT id,task_id,member_id,status,workspace,commit_sha,detail,created_at,resume_commit FROM work_runs WHERE project_id=? ORDER BY rowid DESC'),
      executors:rows('SELECT * FROM executors WHERE project_id=? ORDER BY id'),
      roles:rows('SELECT * FROM role_versions WHERE project_id=? ORDER BY id,version DESC'),
      members:rows(`SELECT m.*,a.employee_id,c.capacity,c.used FROM members m
        JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id WHERE m.project_id=? ORDER BY m.rowid`),
      companyBindings:rows('SELECT * FROM company_bindings WHERE project_id=?'),
      grants:rows('SELECT * FROM member_repos WHERE project_id=? ORDER BY member_id,repo_id'),
      commands:rows('SELECT * FROM repo_commands WHERE project_id=? ORDER BY repo_id,id,version DESC'),
      interrupts:rows('SELECT * FROM interruptions WHERE project_id=? ORDER BY rowid DESC'),
      integrations:rows('SELECT * FROM integration_checks WHERE project_id=? ORDER BY rowid DESC'),
      releases:rows('SELECT * FROM release_bundles WHERE project_id=? ORDER BY rowid DESC'),
      memory:rows('SELECT * FROM memory_versions WHERE project_id=? ORDER BY id,version DESC'),
      trials:rows('SELECT * FROM skill_trials WHERE project_id=? ORDER BY rowid DESC'),
      meetings:rows('SELECT * FROM meetings WHERE project_id=? ORDER BY rowid DESC'),
      commitments:rows('SELECT * FROM commitments WHERE project_id=? ORDER BY id,version DESC'),
      scenarios:rows('SELECT * FROM test_scenarios WHERE project_id=? ORDER BY rowid DESC'),
      analyses:rows('SELECT id,member_id,kind,state,output,detail,created_at FROM analysis_runs WHERE project_id=? ORDER BY rowid DESC LIMIT 50'),
      analysisFollowups:rows(`SELECT f.parent_id,f.child_id FROM analysis_followups f JOIN analysis_runs r ON r.id=f.parent_id
        WHERE r.project_id=? ORDER BY f.rowid DESC LIMIT 100`),
      analysisQuestions:rows(`SELECT r.id,r.kind,r.member_id,r.detail FROM analysis_runs r JOIN analysis_attempts a ON a.run_id=r.id
        LEFT JOIN analysis_followups f ON f.parent_id=r.id WHERE r.project_id=? AND a.outcome IN ('clarify','exhausted')
        AND f.parent_id IS NULL ORDER BY r.rowid DESC`),
      analysisAttempts:rows(`SELECT a.run_id,a.attempt,a.prompt_digest,a.outcome,a.detail FROM analysis_attempts a
        WHERE a.run_id IN (SELECT id FROM analysis_runs WHERE project_id=? ORDER BY rowid DESC LIMIT 50) ORDER BY a.run_id,a.attempt`),
      operations:rows('SELECT * FROM operations_plans WHERE project_id=? ORDER BY id'),
      feedback:rows('SELECT * FROM feedback WHERE project_id=? ORDER BY rowid DESC LIMIT 100'),
      notices,cursor,
    }
  }

  runDetail(projectId: string, runId: string) {
    const run = this.run(projectId,runId)
    const snapshot = parse<Snapshot>(run.snapshot)
    const records = this.db.prepare('SELECT * FROM run_records WHERE run_id=? ORDER BY seq DESC LIMIT 150').all(runId).reverse()
    const checks = this.db.prepare('SELECT * FROM test_receipts WHERE run_id=? ORDER BY rowid').all(runId)
    return { ...run,snapshot:{ ...snapshot,sources:snapshot.sources.map(({label,digest}) => ({label,digest})) },records,checks }
  }

  queued() {
    return this.db.prepare(`SELECT w.* FROM work_runs w JOIN tasks t ON t.id=w.task_id JOIN issues i ON i.id=t.issue_id
      WHERE w.status='queued' ORDER BY i.priority,w.rowid`).all() as unknown as WorkRun[]
  }

  claimPreparation(runId: string) {
    return this.db.prepare("UPDATE work_runs SET status='preparing' WHERE id=? AND status='queued'").run(runId).changes === 1
  }

  runtimeStatus(runId: string) {
    return this.db.prepare('SELECT status FROM work_runs WHERE id=?').get(runId)?.status
  }

  setWorkspace(runId: string, workspace: string) {
    this.db.prepare('UPDATE work_runs SET workspace=? WHERE id=?').run(workspace,runId)
  }

  setRunning(runId: string, childPid: number) {
    const changed = this.db.prepare("UPDATE work_runs SET status=CASE WHEN status='preparing' THEN 'running' ELSE status END,child_pid=? WHERE id=?")
      .run(childPid,runId)
    return changed.changes === 1
  }

  record(runId: string, kind: string, body: string) {
    this.db.prepare('INSERT INTO run_records(run_id,kind,body) VALUES (?,?,?)').run(runId,kind,body.slice(0,32000))
  }

  finishRun(run: WorkRun, result: { status: string; detail: string; commit?: string; digest?: string; checkpoint?: string }) {
    return this.transaction(() => {
      this.db.prepare('UPDATE work_runs SET status=?,detail=?,commit_sha=?,artifact_digest=?,resume_commit=?,child_pid=NULL WHERE id=?')
        .run(result.status,result.detail,result.commit ?? null,result.digest ?? null,result.checkpoint ?? null,run.id)
      this.record(run.id,result.status,result.detail)
    })
  }

  testReceipt(runId: string, check: Check, commit: string, code: number | null, output: string) {
    this.db.prepare('INSERT INTO test_receipts VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),runId,check.id,check.version,commit,Number(code===0),code,output)
  }

  flagUnknown(runId: string, detail: string) {
    this.transaction(() => {
      this.db.prepare("UPDATE work_runs SET status='unknown',detail=? WHERE id=?").run(detail,runId)
      this.record(runId,'unknown',detail)
    })
  }

  recoverRuns() {
    this.transaction(() => {
      this.db.prepare("UPDATE integration_checks SET state='failed',output='服务重启，未取得联调完成证据。重新联调将使用新的工作区。' WHERE state='running'").run()
      this.db.prepare("UPDATE analysis_attempts SET outcome='unknown',detail='服务重启，原进程待核查' WHERE outcome='running'").run()
      this.db.prepare("UPDATE analysis_runs SET state='unknown',detail='服务重启，原分析进程待核查' WHERE state='running'").run()
      const rows = this.db.prepare("SELECT id FROM work_runs WHERE status IN ('preparing','running','stopping')").all()
      for (const row of rows) {
        const detail = '服务重启，原进程及工作区待人工核实'
        this.db.prepare("UPDATE work_runs SET status='unknown',detail=? WHERE id=?").run(detail,String(row.id))
        this.record(String(row.id),'unknown',detail)
      }
    })
  }

  reconcileRun(projectId: string, runId: string) {
    const run = this.run(projectId,runId)
    if (run.status !== 'unknown') throw new Error('运行无需人工核查')
    if (run.child_pid) {
      try {
        process.kill(-run.child_pid,0)
        throw new Error('进程组仍然存在，保留名额')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
    const detail = '已核查进程组退出，可重新执行'
    this.db.prepare("UPDATE work_runs SET status='failed',detail=?,child_pid=NULL WHERE id=?").run(detail,run.id)
    this.record(run.id,'failed',detail)
    return { id:runId }
  }
}
