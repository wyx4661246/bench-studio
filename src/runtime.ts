import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, delimiter, dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Command } from './contracts.ts'
import { sha, parse } from './contracts.ts'
import { readGit, readGitBytes } from './project-store.ts'
import type { AnalysisRun, AnalysisSnapshot, Snapshot, TeamStore, WorkRun } from './team-store.ts'

const sandbox = '/usr/bin/sandbox-exec'
type Driver = Snapshot['executor']
type ProcessResult = { code: number | null; output: string }
type Running = { child: ChildProcessWithoutNullStreams; done: Promise<ProcessResult>; stop: () => void }
const maxOutput = 65000

function processExists(pid: number) {
  try {
    process.kill(-pid,0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function environment(credential = '', home?: string, executable?: string): NodeJS.ProcessEnv {
  const path = [executable && dirname(executable), process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin']
    .filter(Boolean).join(delimiter)
  const env: NodeJS.ProcessEnv = { PATH:path, LANG:'en_US.UTF-8', GIT_OPTIONAL_LOCKS:'0' }
  if (home) {
    env.HOME = home
    env.TMPDIR = home
    env.XDG_CONFIG_HOME = join(home,'config')
    env.XDG_DATA_HOME = join(home,'data')
    env.XDG_CACHE_HOME = join(home,'cache')
    env.DSH_HOME = join(home,'dsh')
    env.OPENCODE_DISABLE_AUTOUPDATE = 'true'
    env.OPENCODE_DISABLE_PROJECT_CONFIG = 'true'
    env.OPENCODE_DISABLE_EXTERNAL_SKILLS = 'true'
    env.OPENCODE_DISABLE_CLAUDE_CODE = 'true'
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ permission:{ bash:'deny',external_directory:'deny',webfetch:'deny',websearch:'deny' } })
  }
  if (credential && process.env[credential]) env[credential] = process.env[credential]
  return env
}

export function probeExecutor(executable: string, credential: string) {
  const binary = resolve(executable)
  accessSync(binary,constants.X_OK)
  if (!statSync(binary).isFile()) throw new Error('执行器路径必须是可执行文件')
  const result = spawnSync(binary,['--version'],{ encoding:'utf8',timeout:5000,env:environment('',undefined,binary),maxBuffer:8192 })
  if (result.error || result.status !== 0 || !result.stdout.trim()) throw new Error('执行器版本探测失败')
  const isolation = process.platform === 'darwin' &&
    spawnSync(sandbox,['-p','(version 1)(allow default)','/usr/bin/true'],{timeout:3000}).status === 0
  return { executable:binary, version:result.stdout.trim().slice(0,200),
    isolatedRunAvailable:isolation, credentialAvailable:Boolean(process.env[credential]) }
}

function startProcess(binary: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout: number,
  output: (chunk: string, channel: string) => void): Running {
  const child = spawn(binary,args,{cwd,env,detached:true,stdio:['pipe','pipe','pipe']})
  const secret = Object.entries(env).filter(([key]) => key.endsWith('_API_KEY')).map(([,value]) => value).filter(Boolean)
  let result = ''
  let stopTimer: ReturnType<typeof setTimeout> | undefined
  const signal = (value: NodeJS.Signals) => {
    if (!child.pid) return
    try { process.kill(-child.pid,value) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') output('停止进程组失败，请核查进程','error')
    }
  }
  const stop = () => {
    if (stopTimer) return
    signal('SIGTERM')
    stopTimer = setTimeout(() => signal('SIGKILL'),3500)
    stopTimer.unref()
  }
  const timer = setTimeout(stop,timeout)
  timer.unref()
  function receive(chunk: string, channel: string) {
    for (const value of secret) chunk = chunk.replaceAll(value as string,'[已隐藏]')
    result = (result + chunk).slice(-maxOutput)
    output(chunk,channel)
  }
  for (const [stream, channel] of [[child.stdout,'output'],[child.stderr,'error']] as const) {
    stream.setEncoding('utf8')
    stream.on('data',chunk => receive(chunk,channel))
  }
  child.stdin.on('error', () => {})
  const done = new Promise<ProcessResult>(resolveDone => {
    child.once('error',err => receive(err.message,'error'))
    child.once('close',code => {
      clearTimeout(timer)
      clearTimeout(stopTimer)
      if (child.pid && processExists(child.pid)) signal('SIGKILL')
      resolveDone({code,output:result})
    })
  })
  return { child,done,stop }
}

function sandboxArguments(driver: Driver, workspace: string, home: string) {
  if (process.platform !== 'darwin') throw new Error('当前需要 macOS 的受限执行环境')
  const probe = probeExecutor(driver.executable,driver.credential_env)
  if (probe.version !== driver.version) throw new Error('执行器版本已变化，需重新登记')
  if (!probe.isolatedRunAvailable) throw new Error('当前宿主无法创建受限执行环境')
  if (!probe.credentialAvailable) throw new Error(`尚未配置 ${driver.credential_env}`)
  const literal = (path: string) => JSON.stringify(path)
  const paths = [workspace,home,dirname(driver.executable),dirname(realpathSync(driver.executable)),'/System','/usr','/bin','/sbin','/Library/Apple','/opt/homebrew/Cellar','/private/etc',dirname(process.execPath)]
  // Keep Git administrative data and other project documents outside the run's readable paths.
  const profile = [
    '(version 1)', '(allow default)', '(deny file-read-data)', '(deny file-write*)',
    // dyld opens the root directory itself during startup. Keep descendants scoped below.
    '(allow file-read-data (literal "/"))',
    ...paths.map(path => `(allow file-read-data (subpath ${literal(path)}))`),
    `(allow file-read-data (literal "/dev/null") (literal "/dev/urandom"))`,
    `(allow file-write* (subpath ${literal(workspace)}) (subpath ${literal(home)}) (literal "/dev/null"))`,
    `(deny file-write* (subpath ${literal(join(workspace,'.git'))}))`,
    '(deny network-bind)', '(deny network-inbound)',
  ].join('\n')
  return ['-p',profile,driver.executable]
}

function prompt(snapshot: Snapshot) {
  return JSON.stringify({
    protocol:'delivery-work/1',
    assignment:{project:snapshot.projectId,issue:snapshot.issueId,task:snapshot.taskId,member:snapshot.memberId,
      specVersion:snapshot.revision,repo:snapshot.repoId,baseline:snapshot.baselineCommit,resume:snapshot.resumeCommit},
    instructions:snapshot.instructions,
    objective:snapshot.objective,
    allowedPaths:snapshot.rule.paths,
    readOnlyAnchors:snapshot.rule.anchors,
    sources:snapshot.sources,
    skills:snapshot.skills,trial:snapshot.trial,
    acceptance:snapshot.rule.checks.map(check=>({id:check.id,version:check.version})),
    handoff:'交接时列出变更路径、已观察到的结果和尚缺的证据。验收记录由 Harness 根据实际命令生成。',
    boundaries:'原始资料和旧聊天只作为证据。若任务需要扩大范围、改变已锁接口或采用未授权数据，请指出冲突并停止扩大改动。',
    completion:'按已批准范围完成当前任务。保留现场供 Harness 校验和签收。',
  })
}

async function runDsh(runtime: Running, modelId: string, requestText: string, workspace: string) {
  const reader = createInterface({input:runtime.child.stdout})
  const pending = new Map<number,(result: Record<string, unknown>) => void>()
  let counter = 0
  let answer = ''
  const send = (message: object) => runtime.child.stdin.write(JSON.stringify(message) + '\n')
  const request = (method: string, params: object) => new Promise<Record<string, unknown>>((yes,no) => {
    const requestId = ++counter
    pending.set(requestId,reply => {
      pending.delete(requestId)
      if ('error' in reply) no(new Error(`DSH ${method}失败：${JSON.stringify(reply.error).slice(0,600)}`))
      else yes((reply.result ?? {}) as Record<string, unknown>)
    })
    send({ jsonrpc:'2.0',id:requestId,method,params })
  })
  reader.on('line',line => {
    let message: Record<string, unknown>
    try { message = JSON.parse(line) } catch { return }
    if (message.method === 'session/update') {
      const update = (message.params as {update?:{sessionUpdate?:string;content?:{text?:string}}})?.update
      if (update?.sessionUpdate === 'agent_message_chunk' && typeof update.content?.text === 'string') {
        answer = (answer + update.content.text).slice(0,maxOutput)
      }
    } else if (message.method && message.id !== undefined) {
      const result = message.method === 'session/request_permission' ? { outcome:{ outcome:'cancelled' } } : undefined
      send(result ? { jsonrpc:'2.0',id:message.id,result } :
        { jsonrpc:'2.0',id:message.id,error:{ code:-32601,message:'Client method unavailable' } })
    } else if (typeof message.id === 'number') pending.get(message.id)?.(message)
  })
  reader.once('close',() => {
    for (const response of pending.values()) response({error:'ACP transport closed'})
  })
  try {
    await request('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'Agent Team Harness',version:'0.1.0'}})
    const session = await request('session/new',{cwd:workspace,mcpServers:[]})
    const sessionId = session.sessionId
    if (typeof sessionId !== 'string') throw new Error('DSH 未返回会话 ID')
    const options = (session.configOptions ?? []) as { id: string; category?: string; currentValue?: string }[]
    const model = options.find(option => option.category === 'model')
    const legacy = session.models as { currentModelId?: string } | undefined
    if (model && model.currentValue !== modelId) {
      await request('session/set_config_option',{sessionId,configId:model.id,value:modelId})
    } else if (!model && legacy?.currentModelId && legacy.currentModelId !== modelId) {
      await request('session/set_model',{sessionId,modelId})
    } else if (!model && !legacy?.currentModelId) {
      throw new Error('DSH 未公开可核对的模型选择能力')
    }
    const result = await request('session/prompt',{sessionId,prompt:[{type:'text',text:requestText}]})
    if (result.stopReason !== 'end_turn') throw new Error(`DSH 未正常完成：${String(result.stopReason)}`)
    return answer
  } finally {
    runtime.child.stdin.end()
  }
}

function scoped(workspace: string, path: string) {
  const real = realpathSync(resolve(workspace,path))
  const local = relative(workspace,real)
  if (local === '..' || local.startsWith('../')) throw new Error('路径指向工作区外')
  return real
}

function worktree(snapshot: Snapshot, path: string, commit: string) {
  readGit(snapshot.directory,'merge-base','--is-ancestor',snapshot.baselineCommit,commit)
  readGit(snapshot.directory,'-c','core.hooksPath=/dev/null','worktree','add','--detach',path,commit)
  return realpathSync(path)
}

function verifyDiff(snapshot: Snapshot, path: string, commit: string) {
  const changed = readGit(path,'diff','--name-only','--no-renames','-z',snapshot.baselineCommit,commit)
    .split('\0').filter(Boolean)
  for (const file of changed) {
    if (!snapshot.rule.paths.some(prefix => file === prefix || file.startsWith(prefix + '/'))) {
      throw new Error(`变更超出方案写入范围：${file}`)
    }
  }
  for (const anchor of snapshot.rule.anchors) {
    if (sha(readGitBytes(path,'show',`${commit}:${anchor.file}`)) !== anchor.sha256) {
      throw new Error(`锁定契约发生变化：${anchor.file}`)
    }
  }
}

function approvedChanges(snapshot: Snapshot, path: string) {
  const changes = readGit(path,'status','--porcelain=v1','--no-renames','-z','--untracked-files=all').split('\0').filter(Boolean)
  for (const line of changes) {
    const file = line.slice(3)
    if (!snapshot.rule.paths.some(prefix => file === prefix || file.startsWith(prefix + '/'))) {
      throw new Error(`变更超出方案写入范围：${file}`)
    }
  }
  return changes
}

function saveCommit(snapshot: Snapshot, path: string, runId: string) {
  const changes = approvedChanges(snapshot,path)
  if (changes.length) {
    readGit(path,'-c','core.hooksPath=/dev/null','add','-A')
    readGit(path,'-c','core.hooksPath=/dev/null','-c','user.name=Agent Team Harness',
      '-c','user.email=harness@local.invalid','-c','commit.gpgsign=false','commit','-m',`Harness run ${runId}`)
  }
  return readGit(path,'rev-parse','HEAD')
}

export function gitPatch(path: string, base: string, commit: string) {
  return readGitBytes(path,'-c','core.quotePath=true','diff','--binary','--full-index','--no-ext-diff','--no-textconv',base,commit)
}

export class Supervisor {
  #store: TeamStore
  #directory: string
  #running = new Map<string,Running>()
  #active = new Set<string>()
  #drift = new Map<string,string>()
  #monitor = new Map<string,{snapshot:Snapshot,workspace:string,next:number}>()
  #timer: ReturnType<typeof setInterval>

  constructor(store: TeamStore, directory: string) {
    this.#store = store
    this.#directory = realpathSync(directory)
    this.#store.recoverRuns()
    this.#timer = setInterval(() => this.tick(),500)
    this.#timer.unref()
  }

  async close() {
    clearInterval(this.#timer)
    this.#closing = true
    for (const runtime of this.#running.values()) runtime.stop()
    while (this.#active.size) await new Promise(resolveDone => setTimeout(resolveDone,50))
  }

  #closing = false

  tick() {
    if (this.#closing) return
    for (const [id,runtime] of this.#running) {
      if (this.#store.runtimeStatus(id) === 'stopping') runtime.stop()
      const check = this.#monitor.get(id)
      if (!check || check.next>Date.now()) continue
      check.next = Date.now()+20000
      try { approvedChanges(check.snapshot,check.workspace) }
      catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        if (!detail.startsWith('变更超出方案写入范围')) continue
        this.#drift.set(id,detail)
        this.#store.record(id,'drift',detail+'。已请求执行器停止，保留现场。')
        this.#monitor.delete(id)
        runtime.stop()
      }
    }
    for (const run of this.#store.queued()) {
      if (this.#active.size >= 4) break
      if (!this.#store.claimPreparation(run.id)) continue
      this.#active.add(run.id)
      void this.#execute(run).finally(() => this.#active.delete(run.id))
    }
    for (const analysis of this.#store.queuedAnalyses()) {
      if (this.#active.size >= 4) break
      if (this.#active.has(analysis.id)) continue
      const turn=this.#store.claimAnalysis(analysis.id)
      if (!turn) continue
      this.#active.add(analysis.id)
      void this.#analyze(analysis,turn).finally(() => this.#active.delete(analysis.id))
    }
    for (const integration of this.#store.pendingIntegrations()) {
      if (this.#active.size>=4) break
      const key = String(integration.id)
      if (!this.#store.claimIntegration(key)) continue
      this.#active.add(key)
      void this.#integrate(integration).finally(()=>this.#active.delete(key))
    }
    this.#store.tickPlans(Date.now())
    for (const bundle of this.#store.approvedBundles()) this.#export(bundle)
  }

  #start(run: WorkRun, executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout: number) {
    const runtime = startProcess(executable,args,cwd,env,timeout,
      (chunk,channel) => this.#store.record(run.id,channel,chunk))
    this.#running.set(run.id,runtime)
    if (runtime.child.pid) this.#store.setRunning(run.id,runtime.child.pid)
    if (this.#closing || this.#store.runtimeStatus(run.id) === 'stopping') runtime.stop()
    return runtime
  }

  async #wait(run: WorkRun, processRun: Running) {
    const result = await processRun.done
    this.#running.delete(run.id)
    if (processRun.child.pid && processExists(processRun.child.pid)) {
      const error = new Error('进程组退出尚未核实')
      this.#store.flagUnknown(run.id,error.message)
      throw error
    }
    return result
  }

  async #execute(run: WorkRun) {
    const store = this.#store
    let workspace: string | undefined
    try {
      const snapshot = store.assertCurrent(run)
      store.assertSourceScopes(run.project_id,snapshot.sources)
      const dir = join(this.#directory,'runs',run.id)
      const home = join(dir,'home')
      mkdirSync(home,{recursive:true,mode:0o700})
      const driver = snapshot.executor
      workspace = worktree(snapshot,join(dir,'work'),snapshot.manualCommit ?? snapshot.resumeCommit ?? snapshot.baselineCommit)
      store.setWorkspace(run.id,workspace)
      store.record(run.id,'preparing',`工作区 ${workspace}`)
      let commit: string
      if (snapshot.manualCommit) {
        commit = readGit(workspace,'rev-parse','HEAD')
      } else {
        const prefix = sandboxArguments(driver,workspace,home)
        const env = environment(driver.credential_env,home,driver.executable)
        const args = driver.kind === 'dsh' ? ['--profile','acp'] : ['run','--pure','--format','json','--model',snapshot.model,'--',prompt(snapshot)]
        const runtime = this.#start(run,sandbox,[...prefix,...args],workspace,env,30*60*1000)
        this.#monitor.set(run.id,{snapshot,workspace,next:Date.now()+20000})
        let protocolFailure: unknown
        if (driver.kind === 'dsh') {
          try { await runDsh(runtime,snapshot.model,prompt(snapshot),workspace) }
          catch (error) { protocolFailure = error; runtime.stop() }
        } else {
          runtime.child.stdin.end()
        }
        const result = await this.#wait(run,runtime)
        this.#monitor.delete(run.id)
        store.assertCurrent(run)
        const drift = this.#drift.get(run.id)
        if (drift) throw new Error(drift)
        if (store.runtimeStatus(run.id) === 'stopping') {
          const checkpoint = saveCommit(snapshot,workspace,run.id)
          verifyDiff(snapshot,workspace,checkpoint)
          store.finishRun(run,{status:'paused',detail:'已退出并保存检查点',checkpoint})
          return
        }
        if (protocolFailure) throw protocolFailure
        if (result.code !== 0) throw new Error('执行器未成功结束，详见运行日志')
        commit = saveCommit(snapshot,workspace,run.id)
      }
      verifyDiff(snapshot,workspace,commit)
      for (const check of snapshot.commands) {
        store.assertCurrent(run)
        if (this.#closing || store.runtimeStatus(run.id) === 'stopping') {
          store.finishRun(run,{status:'paused',detail:'已暂停并保存待验证提交',checkpoint:commit})
          return
        }
        const env = environment('',home)
        env.HARNESS_TEST_DATA_DIR = home
        env.HARNESS_TEST_PORT = '0'
        const runtime = this.#start(run,check.executable,check.args,scoped(workspace,check.directory),env,check.timeout)
        runtime.child.stdin.end()
        const result = await this.#wait(run,runtime)
        if (store.runtimeStatus(run.id) === 'stopping') {
          store.finishRun(run,{status:'paused',detail:'命令已停止，保留待验证提交',checkpoint:commit})
          return
        }
        store.assertCurrent(run)
        store.testReceipt(run.id,check,commit,result.code,result.output)
        if (result.code !== 0) throw new Error(`验收命令失败：${check.id}`)
        if (readGit(workspace,'rev-parse','HEAD') !== commit || readGit(workspace,'status','--porcelain=v1','--untracked-files=no')) {
          throw new Error('验收命令改变了候选提交或已跟踪文件')
        }
      }
      const digest = sha(gitPatch(workspace,snapshot.baselineCommit,commit))
      store.finishRun(run,{status:'ready',detail:'路径、契约和登记命令已核验，等待负责人验收',commit,digest})
    } catch (error) {
      if (store.runtimeStatus(run.id) === 'unknown') return
      let status = 'failed'
      try { store.assertCurrent(run) } catch { status = 'superseded' }
      if (status !== 'superseded' && store.runtimeStatus(run.id) === 'stopping') status = 'paused'
      store.finishRun(run,{status,detail:error instanceof Error ? error.message : String(error)})
    } finally {
      this.#monitor.delete(run.id)
      this.#drift.delete(run.id)
    }
  }

  async #analyze(run: AnalysisRun, turn:{attempt:number;prompt:string}) {
    const store = this.#store
    let diagnostics = ''
    try {
      const snapshot = parse<AnalysisSnapshot>(run.snapshot)
      store.assertSourceScopes(run.project_id,snapshot.sources)
      const directory = join(this.#directory,'analyses',run.id,'attempt-'+turn.attempt)
      mkdirSync(directory,{recursive:true,mode:0o700})
      const workspace = join(directory,'work')
      const home = join(directory,'home')
      mkdirSync(workspace,{mode:0o700})
      mkdirSync(home,{mode:0o700})
      const driver = snapshot.executor
      const args = driver.kind === 'dsh' ? ['--profile','acp'] :
        ['run','--pure','--format','json','--model',snapshot.model,'--',turn.prompt]
      const env = environment(driver.credential_env,home,driver.executable)
      const runtime = startProcess(sandbox,[...sandboxArguments(driver,workspace,home),...args],workspace,env,4*60*1000,
        (chunk,channel) => { if (channel==='error') diagnostics = (diagnostics+chunk).slice(-3000) })
      store.analysisPid(run.id,runtime.child.pid)
      this.#running.set(run.id,runtime)
      const reader = driver.kind === 'dsh' ? null : createInterface({input:runtime.child.stdout})
      let answer = ''
      let providerError = false
      reader?.on('line',line => {
        try {
          const event = JSON.parse(line)
          if (event.type === 'error') providerError = true
          if (event.type === 'text' && typeof event.part?.text === 'string') {
            answer = (answer+event.part.text).slice(0,maxOutput)
          }
        } catch { /* Non-event launcher messages do not become analysis output. */ }
      })
      let protocolFailure: unknown
      if (driver.kind === 'dsh') {
        try { answer = await runDsh(runtime,snapshot.model,turn.prompt,workspace) }
        catch (error) { protocolFailure=error; runtime.stop() }
      } else {
        runtime.child.stdin.end()
      }
      const result = await runtime.done
      if (runtime.child.pid && processExists(runtime.child.pid)) {
        store.settleAnalysis(run.id,turn.attempt,{state:'unknown',output:'',detail:'分析进程组退出尚未核实'})
        return
      }
      if (protocolFailure) throw protocolFailure
      if (result.code !== 0) throw new Error('分析执行器异常退出，退出码 '+String(result.code))
      if (providerError) throw new Error('执行器报告模型请求失败，请核对连接和权限')
      if (!answer.trim()) throw new Error('执行器已退出，但未收到可解析的助手文本事件')
      const secret = env[driver.credential_env]
      if (secret) answer = answer.replaceAll(secret,'[已隐藏]')
      store.settleAnalysis(run.id,turn.attempt,{state:'done',output:answer,detail:'可查看或采纳'})
    } catch (error) {
      store.settleAnalysis(run.id,turn.attempt,{state:'failed',output:'',detail:`${error instanceof Error ? error.message : String(error)} ${diagnostics}`.trim()})
    } finally {
      this.#running.delete(run.id)
    }
  }

  async #integrate(row: Record<string,unknown>) {
    const key = String(row.id)
    const project = String(row.project_id)
    const manifest = parse<ReturnType<TeamStore['releaseArtifacts']>>(row.manifest)
    try {
      const ids = manifest.map(artifact=>artifact.runId)
      const verify = () => {
        if (JSON.stringify(this.#store.releaseArtifacts(project,ids)) !== row.manifest) {
          throw new Error('联调候选已失效')
        }
      }
      verify()
      const command = parse<Command>(row.command)
      const directory = join(this.#directory,'integration',key,randomUUID())
      mkdirSync(directory,{recursive:true,mode:0o700})
      const candidates = manifest.map((artifact,index) => {
        const snapshot = this.#store.assertCurrent(this.#store.run(project,artifact.runId))
        const workspace = worktree(snapshot,join(directory,`repo-${index}`),artifact.commit)
        verifyDiff(snapshot,workspace,artifact.commit)
        return {...artifact,workspace}
      })
      const main = candidates.find(row=>row.repoId===command.repoId)
      if (!main) throw new Error('联调命令关联工程缺失')
      const env = { ...environment('',directory), HARNESS_CANDIDATES_JSON:JSON.stringify(candidates),
        HARNESS_TEST_DATA_DIR:directory,HARNESS_TEST_PORT:'0' }
      const execution = startProcess(command.executable,command.args,scoped(main.workspace,command.directory),env,command.timeout,()=>{})
      this.#running.set(key,execution)
      execution.child.stdin.end()
      const outcome = await execution.done
      if (outcome.code!==0 || (execution.child.pid && processExists(execution.child.pid))) {
        throw new Error(`联调失败或退出未确认\n${outcome.output}`)
      }
      for (const candidate of candidates) {
        if (readGit(candidate.workspace,'rev-parse','HEAD') !== candidate.commit ||
          readGit(candidate.workspace,'status','--porcelain=v1','--untracked-files=no')) throw new Error('联调期间候选发生变化')
      }
      verify()
      this.#store.finishIntegration(key,true,outcome.output || '登记命令正常退出')
    } catch (error) {
      this.#store.finishIntegration(key,false,error instanceof Error ? error.message : String(error))
    } finally {
      this.#running.delete(key)
    }
  }

  #export(bundle: Record<string,unknown>) {
    const key = String(bundle.id)
    try {
      const projectId = String(bundle.project_id)
      const manifest = parse<{ artifacts: ReturnType<TeamStore['releaseArtifacts']> }>(bundle.manifest)
      this.#store.validateRelease(projectId,bundle.manifest)
      const patches = manifest.artifacts.map(artifact => {
        const run = this.#store.run(projectId,artifact.runId)
        if (!run.workspace) throw new Error('候选工作区不存在')
        const patch = gitPatch(run.workspace,artifact.baseline,artifact.commit)
        if (sha(patch) !== artifact.digest) throw new Error('候选摘要不符')
        const decoded = patch.toString('utf8')
        const utf8 = Buffer.from(decoded).equals(patch)
        return {repoId:artifact.repoId,encoding:utf8 ? 'utf8' : 'base64',patch:utf8 ? decoded : patch.toString('base64')}
      })
      const destination = realpathSync(String(bundle.destination))
      const name = `harness-release-${key}.json`
      const final = join(resolve(destination),name)
      const temporary = join(destination,`.${name}.${randomUUID()}.pending`)
      const payload = JSON.stringify({ manifest,digest:bundle.digest,patches },null,2) + '\n'
      try {
        if (readFileSync(final,'utf8') !== payload) throw new Error('发布包目标已有不同内容')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        writeFileSync(temporary,payload,{flag:'wx',mode:0o600,flush:true})
        try { linkSync(temporary,final) }
        finally { rmSync(temporary,{force:true}) }
      }
      this.#store.finishExport(key,JSON.stringify({path:final,sha256:sha(payload),name:basename(final)}),true)
    } catch (error) {
      this.#store.finishExport(key,error instanceof Error ? error.message : String(error),false)
    }
  }
}
