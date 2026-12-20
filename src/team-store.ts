import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { CompanyStore, builtinSkillText, defaultToolProfileForRole, extractReplyMeta } from './company-store.ts'
import { readGit, readGitBytes } from './project-store.ts'
import { absolutePath, choice, id, ids, integer, list, object, parse, relativePath, sha, text } from './contracts.ts'
import type {
  AnalysisStepSpec, BoundedContextSpec, BusinessContextSpec, BusinessMetric, Check, ClarificationQuestion, Command,
  CompetitorCapability, ContextMapRelation, DecisionLogEntry, DefaultInclusion, DesignSystemSpec, DomainEventFlow,
  DomainModelSpec, EdgeCaseSpec, EvolutionContractSpec, EvolutionTriggerSpec, FeatureSpec, Input, MasterFlowSpec, MilestoneSpec,
  ResearchSource, RoleMatrixRow, Rule, RuntimeCheckKind, ScopeSpec, Spec, StateMachineSpec, UbiquitousTerm,
  UserJourney, WireframeSpec,
} from './contracts.ts'
import { planningSkills, resolveConstitution } from './presets.ts'
import { analysisPacket, analysisProtocol, canonicalizePlanRules, correctionPacket, extractJsonObject, maxAnalysisAttempts, reviewAnalysis } from './analysis-loop.ts'
import type { AnalysisKind } from './presets.ts'
import { classifyConnectionProvenance, estimateRunCostUsd } from './agent-loop.ts'
import { ensureDemoProjectSeeded } from './demo-seed.ts'
import type { ExecutionPermissionMode, LLMAttestation, LLMCallKind, NativeConnection, ToolProfile, UpstreamRepo } from './agent-loop.ts'
import { loadWorkspaceHooks } from './hooks.ts'
import { loadWorkspaceMCPConfigs } from './mcp-client.ts'
import { loadRepoAgentInstructions } from './repo-instructions.ts'
import { cleanupWorkspaceWorktree, detectProjectStack } from './brownfield.ts'
import { pickEscalationModel } from './model-tiers.ts'
import { detectRepoBrownfield } from './quality-gates.ts'
import { ARCH_DECISION_CATALOG, ORTHOGONAL_PRIMITIVES, SCALE_TIER_META, composeProductSpecialistsForGoal, composeSpecialistsForGoal, computeArchFlowCoverage, computeArchFlowDiff, computeArchitectureQualityScore, defaultArchitectureChoices, formatScaleProfilePrompt, planSlicesFromArchitectureFlow, planVerticalStorySlices } from './specialists.ts'
import type { DeployMode, ProjectArchitectureProfile, ScaleTier, SpecialistDef } from './specialists.ts'
import { buildPrdTraceabilityMatrix, computePrdQualityScore } from './prd-quality.ts'
import { decryptInfraSecret, deriveInfraRequirementsFromArch, encryptInfraSecret, formatInfraContractPrompt, maskInfraSecret, probeInfraEndpoint } from './infra-contract.ts'
import type { InfraBindingContract, InfraCategory, InfraProbeStatus, InfraProvisionMode, InfraRequirementSpec } from './infra-contract.ts'
import { analyzeReferenceRepoBlueprint } from './repo-teardown.ts'
import type { ReferenceRepoBlueprint } from './repo-teardown.ts'
import { safeJsonParse, warnNonFatal } from './safe-utils.ts'
import {
  computePrdCapabilityCoverage,
  normalizeCapText,
  renderStructuredPrdMarkdown,
} from './prd-markdown.ts'
import type {
  CapabilityCoverageReport,
  CapabilityDimension,
  CapabilityItem,
  CapabilityPortal,
  CapabilityRisk,
  CapabilityTier,
  CapabilityUiMode,
  RawCapabilityInput,
} from './prd-markdown.ts'
import { deriveProjectWaveDefinitions } from './wave-planner.ts'
import type { WaveDefinition } from './wave-planner.ts'

export {
  computePrdCapabilityCoverage,
  renderStructuredPrdMarkdown,
}
export type {
  CapabilityCoverageReport,
  CapabilityDimension,
  CapabilityItem,
  CapabilityPortal,
  CapabilityRisk,
  CapabilityTier,
  CapabilityUiMode,
  RawCapabilityInput,
}

type Executor = { kind: 'opencode' | 'dsh'; executable: string; credential_env: string; version: string; probe: string }
type Snapshot = {
  projectId: string; taskId: string; issueId: string; memberId: string; revision: number; generation: number;
  repoId: string; directory: string; baselineCommit: string; resumeCommit: string | null; manualCommit: string | null;
  executor: Executor; nativeConnection?: NativeConnection | null; model: string; roleVersion: number; instructions: string; skills: string[];
  sources: { id:string; label: string; digest: string; body: string }[];
  trial: { id:string; version:number; sample:string } | null; objective: string; rule: Rule; commands: Command[];
  revisionFeedback?: string | null;
  stageKind?: 'design' | 'qa_contract' | 'build';
  milestoneId?: string | null;
  milestoneGoal?: string | null;
  milestoneFeatureIds?: string[];
  artifactPath?: string | null;
  runtimeChecks?: RuntimeCheckKind[];
  isFinalMilestone?: boolean;
  isBrownfield?: boolean;
  sliceOrder?: number | null;
  sliceTestFile?: string | null;
  cumulativeTestFiles?: string[];
  qaPolicy?: string | null;
  qaPolicyLabel?: string | null;
  archNodeTitles?: string[];
  storyCode?: string | null;
  portalId?: string | null;
  portalTitle?: string | null;
  ownedFiles?: string[];
  uiAnchors?: string[];
  seedRequirements?: string[];
  requiredPortalIds?: string[];
  subSliceRole?: MilestoneSpec['subSliceRole'] | null;
  taskTitle?: string;
  waveNumber?: number | null;
  deepContract?: boolean;
  adversarialQaDepth?: boolean;
  lockedPriorTestFiles?: string[];
  infraBindings?: InfraBindingContract[];
}
export type WorkRun = {
  id: string; project_id: string; task_id: string; member_id: string; status: string; snapshot: string;
  workspace: string | null; commit_sha: string | null; artifact_digest: string | null; child_pid: number | null;
  resume_commit: string | null; detail: string; attempt?: number; parent_run_id?: string | null; auto_accept?: number;
  todos?: string | null; quality_report?: string | null; runtime_mode?: 'in_process' | 'external' | string;
}
export type { Snapshot }
export type AnalysisSnapshot = {
  protocol?:string; reviewTarget?:{id:string;digest:string}; issueRevision?:number;
  executor: Executor; nativeConnection?: NativeConnection | null; model: string; roleVersion: number;
  prompt: string; issueId: string | null; sources: {id:string;digest:string}[]
}
export type AnalysisRun = { id: string; project_id: string; member_id: string; kind: AnalysisKind; state: string; snapshot: string; output: string }


const active = "('queued','preparing','running','stopping','unknown')"

function safeStrArr(v: unknown, maxItems = 20, maxLen = 400): string[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, maxItems).map(x => {
    if (typeof x === 'string') return x.trim().slice(0, maxLen)
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      const o = x as Record<string, unknown>
      const prefix = o.id ? `[${String(o.id)}] ` : ''
      const main = String(o.change ?? o.detail ?? o.summary ?? o.title ?? o.description ?? '').trim()
      const src = o.source ? `（${String(o.source).trim()}）` : ''
      return `${prefix}${main}${src}`.trim().slice(0, maxLen)
    }
    return String(x ?? '').trim().slice(0, maxLen)
  }).filter(Boolean)
}

export class TeamStore extends CompanyStore {
  #boardPlanCache = new Map<string, {
    key: string
    archFlowCoverage: ReturnType<typeof computeArchFlowCoverage> | null
    archFlowDiff: ReturnType<typeof computeArchFlowDiff> | null
    archSlicePlan: ReturnType<typeof planSlicesFromArchitectureFlow> | null
    verticalStoryPlan: ReturnType<typeof planVerticalStorySlices> | null
  }>()
  #diskMetaCache = new Map<string, {
    sig: string
    checkedAt: number
    instructions: ReturnType<typeof loadRepoAgentInstructions>['files']
    hooksCount: number
    workspaceMcpServers: { id: string; name: string; transport: string; source: string }[]
  }>()

  override close() {
    super.close()
    if (this.inMemory) {
      try { rmSync(join(tmpdir(), 'bench-ephemeral-studios', this.instanceId), { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  override issueProject(issueId: string): string | undefined
  override issueProject(commandId: string, a: Input): { projectId: string; messageId: string; issueId?: string }
  override issueProject(commandIdOrIssueId: string, a?: Input): unknown {
    if (a === undefined) return super.issueProject(commandIdOrIssueId)
    return this.command('companyIssue',[commandIdOrIssueId],a,() => {
      const projectId = id(a.projectId)
      if (this.getProject(projectId)) throw new Error('项目已经存在')
      const name = text(a.name,'项目名称',140)
      const rootDir = absolutePath(a.rootDirectory)
      if (a.autoInitRepo === true && !existsSync(rootDir)) mkdirSync(rootDir, { recursive: true })
      this.writeProject({projectId,name,expectedRevision:0,rootDirectory:rootDir,
        sourceDirectories:list(a.sourceDirectories ?? []).map(absolutePath)})
      this.staffProject(projectId,a.employees)
      const goal = text(a.goal,'项目目标',4000)
      const order = this.#post(projectId,{kind:'feature',title:name,body:goal})
      if (a.autoInitRepo === true) {
        this.#autoBootstrapRepo(projectId, rootDir)
      }
      if (a.autoPipeline === true && order.issueId) {
        const stack = detectProjectStack(rootDir)
        const previewCmd = typeof a.previewCommand === 'string' && a.previewCommand.trim()
          ? a.previewCommand.trim().slice(0, 400)
          : stack.previewCommand
        const gateMode = a.gateMode ? choice(a.gateMode, ['fast', 'standard', 'milestone'] as const) : 'standard'
        const constitution = typeof a.constitution === 'string' && a.constitution.trim()
          ? a.constitution.trim().slice(0, 4000)
          : stack.constitutionId
        const preClarify = a.preClarify === true || a.preClarify === 'on'
        this.db.prepare(`INSERT OR REPLACE INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,preview_command,gate_mode,constitution,updated_at)
          VALUES (?,?,'auto','planning',2,?,?,?,CURRENT_TIMESTAMP)`).run(projectId, order.issueId, previewCmd, gateMode, constitution)
        if (preClarify) {
          this.#startClarification(projectId, { issueId: order.issueId })
        } else {
          this.#tryAutoStartPlan(projectId, order.issueId)
        }
      }
      return {projectId,...order}
    })
  }

  #autoBootstrapRepo(projectId: string, rootDir: string) {
    const canonical = realpathSync(rootDir)
    if (!existsSync(join(canonical, '.git'))) {
      readGit(canonical, 'init', '-b', 'main')
      if (!existsSync(join(canonical, '.gitignore'))) {
        writeFileSync(join(canonical, '.gitignore'), 'node_modules/\n__pycache__/\n*.sqlite*\n.DS_Store\n', 'utf8')
      }
      readGit(canonical, '-c', 'core.hooksPath=/dev/null', 'add', '-A')
      readGit(canonical, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Agent Team Harness',
        '-c', 'user.email=harness@local.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial project scaffold')
    }
    const branch = readGit(canonical, 'rev-parse', '--abbrev-ref', 'HEAD') || 'main'
    const gitCommon = realpathSync(readGit(canonical, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
    const baseline = readGit(canonical, 'rev-parse', 'HEAD')
    this.db.prepare(`INSERT OR IGNORE INTO repos(project_id,id,directory,git_common_directory,baseline_branch,baseline_commit,revision)
      VALUES (?,'app',?,?,?,?,1)`).run(projectId, canonical, gitCommon, branch, baseline)
    // Auto-register a sensible default verify command (respecting detected brownfield stack test runners)
    const stack = detectProjectStack(canonical)
    const hasPkg = existsSync(join(canonical, 'package.json'))
    const checkExe = stack.verifyCommand ? stack.verifyCommand.executable : process.execPath
    const checkArgs = stack.verifyCommand
      ? stack.verifyCommand.args
      : (hasPkg ? ['-e', 'JSON.parse(require("fs").readFileSync("package.json","utf8"))'] : ['-e', 'process.exit(0)'])
    this.db.prepare(`INSERT OR IGNORE INTO repo_commands VALUES (?,'app','verify',1,?,?,'.',60000)`)
      .run(projectId, checkExe, JSON.stringify(checkArgs))
    // Auto-grant repo access to all assigned project members based on role
    const members = this.db.prepare(`SELECT m.id, cb.role_id FROM members m
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
      WHERE m.project_id=?`).all(projectId)
    for (const m of members) {
      const access = ['engineering', 'qa'].includes(String(m.role_id)) ? 'write' : 'read'
      this.db.prepare('INSERT OR IGNORE INTO member_repos VALUES (?,?,\'app\',?)').run(projectId, String(m.id), access)
    }
  }

  #tryAutoStartPlan(projectId: string, issueId: string) {
    const planner = this.db.prepare(`SELECT m.id FROM members m
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      LEFT JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      WHERE m.project_id=? AND (rb.connection_id IS NOT NULL OR e.version<>'')
      ORDER BY CASE cb.role_id WHEN 'product' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END, m.rowid LIMIT 1`).get(projectId)
    if (!planner) return null
    try {
      return this.#ask(projectId, { kind: 'plan', memberId: String(planner.id), issueId })
    } catch {
      return null
    }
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
        case 'post': {
          const posted=this.#post(projectId,args)
          this.queueReply(posted.messageId,String(args.body),projectId,args.memberId?id(args.memberId):null)
          return posted
        }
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
        case 'startPipeline': return this.#startPipeline(projectId, args)
        case 'approveAndDispatch': return this.#approveAndDispatch(projectId, args)
        case 'launchBuildPipeline': return this.#launchBuildPipeline(projectId, args)
        case 'reviseProposal': return this.#reviseProposal(projectId, args)
        case 'savePrdChoices': return this.#savePrdChoices(projectId, args)
        case 'startClarification': return this.#startClarification(projectId, args)
        case 'submitClarification': return this.#submitClarification(projectId, args)
        case 'addBriefSource': return this.#addBriefSource(projectId, args)
        case 'deleteSource': return this.#deleteSource(projectId, args)
        case 'runProductResearch': return this.#runProductResearch(projectId, args)
        case 'discoverCapabilities': return this.#discoverCapabilities(projectId, args)
        case 'updateCapabilityTier': return this.#updateCapabilityTier(projectId, args)
        case 'addCustomCapability': return this.#addCustomCapability(projectId, args)
        case 'alignReviews': return this.#alignReviews(projectId, args)
        case 'setArchitectureProfile': return this.#setArchitectureProfile(projectId, args)
        case 'recomposeArchitectureTeam': return this.#recomposeArchitectureTeam(projectId, args)
        case 'saveArchitectureChoices': return this.#saveArchitectureChoices(projectId, args)
        case 'startArchClarification': return this.#startArchClarification(projectId, args)
        case 'submitArchClarification': return this.#submitArchClarification(projectId, args)
        case 'runProductReview': return this.#runProductReview(projectId, args)
        case 'runRedTeamReview': return this.#runRedTeamReview(projectId, args)
        case 'runInteractionDesign': return this.#runInteractionDesign(projectId, args)
        case 'approveStageGate': return this.#approveStageGate(projectId, args)
        case 'setGateMode': return this.#setGateMode(projectId, args)
        case 'setPermissionMode': return this.#setPermissionMode(projectId, args)
        case 'decideToolApproval': return this.#decideToolApproval(projectId, args)
        case 'rewindCheckpoint': return this.#rewindCheckpoint(projectId, args)
        case 'resumeFromCheckpoint': return this.#resumeFromCheckpoint(projectId, args)
        case 'setConstitution': return this.#setConstitution(projectId, args)
        case 'rejectAndRepair': return this.#rejectAndRepair(projectId, args)
        case 'syncRelease': return this.#syncRelease(projectId, args)
        case 'setPreviewCommand': return this.#setPreviewCommand(projectId, args)
        case 'saveFeature': return this.#saveFeature(projectId, args)
        case 'deleteFeature': return this.#deleteFeature(projectId, args)
        case 'promoteRetroSkill': return this.#promoteRetroSkill(projectId, args)
        case 'enqueueRoleTask': return this.#enqueueRoleTask(projectId, args)
        case 'prioritizePoolTask': return this.prioritizePoolTask(id(args.id), args.priority !== undefined ? integer(args.priority, 0, 3) : 0)
        case 'cancelPoolTask': return this.cancelPoolTask(id(args.id))
        case 'syncInfraManifest': return { bindings: this.syncInfraManifestFromArchitecture(projectId) }
        case 'saveInfraBindings': return this.#saveInfraBindings(projectId, args)
        case 'deleteInfraBinding': return this.#deleteInfraBinding(projectId, args)
        case 'analyzeReferenceRepo': return this.analyzeAndSaveReferenceBlueprint(projectId, args)
        case 'clearReferenceRepo': return this.clearReferenceBlueprint(projectId)
        case 'planProjectWaves': return this.planProjectWaves(projectId, args)
        case 'launchNextWave': return this.launchNextWave(projectId, args)
        case 'approveRepoTrust': return this.approveRepoTrust(projectId, args)
        case 'revokeRepoTrust': return this.revokeRepoTrust(projectId, args)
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
      const anchors: { file: string; sha256: string }[] = []
      for (const file of list(item.anchors ?? [])) {
        const path = relativePath(typeof file === 'string' ? file : object(file).file)
        try {
          const body = readGitBytes(repo.directory,'show',`${repo.baselineCommit}:${path}`)
          anchors.push({ file:path, sha256:sha(body) })
        } catch {
          // Skip non-existent baseline file anchors instead of failing entire PRD
        }
      }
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
    const rawFeatures = Array.isArray(a.features) ? a.features.slice(0, 40) : []
    const features: FeatureSpec[] = rawFeatures.map((f, idx) => {
      const obj = object(f)
      const prioRaw = typeof obj.priority === 'string' ? obj.priority.trim().toUpperCase() : ''
      const priority = (prioRaw === 'P0' || prioRaw === 'P1' || prioRaw === 'P2') ? prioRaw : undefined
      const mod = typeof obj.module === 'string' && obj.module.trim() ? obj.module.trim().slice(0, 80) : undefined
      const ctx = typeof obj.context === 'string' && obj.context.trim() ? obj.context.trim().slice(0, 80) : undefined
      return {
        id: obj.id ? id(obj.id) : `F-${String(idx + 1).padStart(2, '0')}`,
        title: text(obj.title, '功能标题', 140),
        acceptance: text(obj.acceptance, '验收标准', 1000),
        ...(mod ? { module: mod } : {}),
        ...(ctx ? { context: ctx } : {}),
        ...(priority ? { priority } : {}),
      }
    })
    const defaultInclusions: DefaultInclusion[] = Array.isArray(a.defaultInclusions)
      ? a.defaultInclusions.slice(0, 20).map((item, idx) => {
          const obj = object(item)
          return {
            id: obj.id ? id(obj.id) : `INC-${idx + 1}`,
            title: text(obj.title, '默认补齐项标题', 140),
            rationale: typeof obj.rationale === 'string' ? obj.rationale.trim().slice(0, 400) : '',
            checked: obj.checked !== false,
          }
        })
      : []
    const clarifications: ClarificationQuestion[] = Array.isArray(a.clarifications)
      ? a.clarifications.slice(0, 6).map((item, idx) => {
          const obj = object(item)
          const rawOpts = Array.isArray(obj.options) ? obj.options.slice(0, 6) : []
          const options = rawOpts.map((o, oi) => {
            if (typeof o === 'string') return { value: `opt-${oi + 1}`, label: o.slice(0, 140) }
            const oo = object(o)
            return {
              value: oo.value ? text(oo.value, '选项值', 80) : `opt-${oi + 1}`,
              label: text(oo.label, '选项说明', 200),
              ...(typeof oo.impact === 'string' && oo.impact.trim() ? { impact: oo.impact.trim().slice(0, 200) } : {}),
            }
          })
          const kindRaw = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : ''
          const kind = (['scale', 'deploy', 'scope', 'business', 'tech'].includes(kindRaw) ? kindRaw : undefined) as ClarificationQuestion['kind']
          return {
            id: obj.id ? id(obj.id) : `Q-${idx + 1}`,
            ...(kind ? { kind } : {}),
            question: text(obj.question, '澄清问题', 300),
            options,
            ...(typeof obj.recommended === 'string' ? { recommended: obj.recommended } : options[0] ? { recommended: options[0].value } : {}),
            ...(typeof obj.answer === 'string' && obj.answer.trim() ? { answer: obj.answer.trim().slice(0, 120) } : {}),
          }
        }).filter(q => q.options.length > 0)
      : []
    const milestones: MilestoneSpec[] = Array.isArray(a.milestones)
      ? a.milestones.slice(0, 8).map((item, idx) => {
          const obj = object(item)
          const rawKind = typeof obj.stageKind === 'string' && obj.stageKind.trim()
            ? obj.stageKind.trim()
            : (typeof obj.name === 'string' && ['design', 'qa_contract', 'build'].includes(obj.name.trim()) ? obj.name.trim() : '')
          const sk = rawKind ? choice(rawKind, ['design', 'qa_contract', 'build'] as const) : 'build'
          const rawTitle = typeof obj.title === 'string' && obj.title.trim()
            ? obj.title.trim()
            : (typeof obj.name === 'string' && obj.name.trim()
                ? (['design', 'qa_contract', 'build'].includes(obj.name.trim()) && typeof obj.goal === 'string' && obj.goal.trim()
                    ? `${obj.id ? String(obj.id).trim() + ' ' : ''}${obj.goal.trim().split(/[：:。；\n]/)[0].slice(0, 60)}`
                    : obj.name.trim())
                : `M${idx + 1}`)
          return {
            id: obj.id ? id(obj.id) : `M${idx + 1}`,
            title: text(rawTitle, '里程碑标题', 140),
            stageKind: sk,
            ...(obj.repoId ? { repoId: id(obj.repoId) } : {}),
            goal: text(obj.goal, '里程碑目标', 4000),
            ...(Array.isArray(obj.featureIds) ? { featureIds: obj.featureIds.map(String).slice(0, 30) } : {}),
            ...(typeof obj.artifactPath === 'string' && obj.artifactPath.trim() ? { artifactPath: relativePath(obj.artifactPath) } : {}),
            ...(typeof obj.testFile === 'string' && obj.testFile.trim() ? { testFile: relativePath(obj.testFile) } : {}),
            ...(Array.isArray(obj.cumulativeTestFiles) ? { cumulativeTestFiles: obj.cumulativeTestFiles.map(x => relativePath(String(x))).slice(0, 20) } : {}),
          }
        })
      : []
    const allowedRuntimeChecks = new Set(['persistence_restart', 'auth_boundary', 'concurrency_stress', 'browser_cdp'])
    const runtimeChecks: RuntimeCheckKind[] = Array.isArray(a.runtimeChecks)
      ? a.runtimeChecks.map(String).filter(c => allowedRuntimeChecks.has(c)) as RuntimeCheckKind[]
      : []

    // Optional v0.10/v0.11 structured PRD sections (Kevin Yien + Linear + Airbnb + Wireframes + Competitor Benchmark)
    let businessContext: BusinessContextSpec | undefined
    if (a.businessContext && typeof a.businessContext === 'object' && !Array.isArray(a.businessContext)) {
      const bc = a.businessContext as Input
      const background = typeof bc.background === 'string' && bc.background.trim() ? bc.background.trim().slice(0, 600) : undefined
      const problemStatement = typeof bc.problemStatement === 'string' ? bc.problemStatement.trim().slice(0, 600) : ''
      const targetUsers = typeof bc.targetUsers === 'string' && bc.targetUsers.trim() ? bc.targetUsers.trim().slice(0, 300) : undefined
      const commercialModel = typeof bc.commercialModel === 'string' && bc.commercialModel.trim() ? bc.commercialModel.trim().slice(0, 400) : undefined
      const appetite = typeof bc.appetite === 'string' && bc.appetite.trim() ? bc.appetite.trim().slice(0, 300) : undefined
      const assumptions = safeStrArr(bc.assumptions, 12, 300)
      const successMetrics: BusinessMetric[] = Array.isArray(bc.successMetrics)
        ? bc.successMetrics.slice(0, 12).map(m => {
            const mo = object(m)
            const t = mo.type === 'guardrail' ? 'guardrail' : 'primary'
            return {
              metric: text(mo.metric, '指标名称', 140),
              target: text(mo.target, '目标值', 200),
              type: t,
            }
          })
        : []
      if (background || problemStatement || commercialModel || appetite || assumptions.length || successMetrics.length) {
        businessContext = {
          ...(background ? { background } : {}),
          problemStatement,
          ...(targetUsers ? { targetUsers } : {}),
          ...(commercialModel ? { commercialModel } : {}),
          ...(appetite ? { appetite } : {}),
          assumptions,
          successMetrics,
        }
      }
    }
    const analysisProcess: AnalysisStepSpec[] = Array.isArray(a.analysisProcess)
      ? a.analysisProcess.slice(0, 10).map(x => {
          const o = object(x)
          return {
            step: text(o.step, '推演步骤', 120),
            inputFacts: text(o.inputFacts, '依据事实', 300),
            reasoning: text(o.reasoning, '权衡推演', 500),
            conclusion: text(o.conclusion, '推导结论', 300),
            ...(typeof o.decisionRef === 'string' && o.decisionRef.trim() ? { decisionRef: o.decisionRef.trim().slice(0, 60) } : {}),
          }
        })
      : []
    let evolutionContract: EvolutionContractSpec | undefined
    if (a.evolutionContract && typeof a.evolutionContract === 'object' && !Array.isArray(a.evolutionContract)) {
      const ec = a.evolutionContract as Input
      const northStarFormula = typeof ec.northStarFormula === 'string' ? ec.northStarFormula.trim().slice(0, 300) : ''
      const antiPatternLedger = safeStrArr(ec.antiPatternLedger, 12, 260)
      const triggers: EvolutionTriggerSpec[] = Array.isArray(ec.triggers)
        ? ec.triggers.slice(0, 10).map(t => {
            const o = object(t)
            const rawA = String(o.autonomy ?? 'L2_confirm')
            const autonomy = (rawA === 'L1_auto' || rawA === 'L3_gate' ? rawA : 'L2_confirm') as EvolutionTriggerSpec['autonomy']
            return {
              context: text(o.context, '所属上下文', 100),
              signal: text(o.signal, '监听信号', 180),
              threshold: text(o.threshold, '触发阈值', 180),
              autonomy,
              action: text(o.action, '增量动作', 240),
            }
          })
        : []
      if (northStarFormula || triggers.length || antiPatternLedger.length) {
        evolutionContract = { northStarFormula, antiPatternLedger, triggers }
      }
    }
    const competitorBenchmark: CompetitorCapability[] = Array.isArray(a.competitorBenchmark)
      ? a.competitorBenchmark.slice(0, 14).map((item, idx) => {
          const obj = object(item)
          const rawComps = obj.competitors && typeof obj.competitors === 'object' && !Array.isArray(obj.competitors)
            ? obj.competitors as Record<string, unknown>
            : {}
          const competitors: Record<string, string> = {}
          for (const [k, v] of Object.entries(rawComps).slice(0, 5)) {
            const key = String(k).trim().slice(0, 60)
            if (key) competitors[key] = String(v ?? '-').trim().slice(0, 160)
          }
          const recRaw = String(obj.recommendation ?? 'optional').toLowerCase()
          const recommendation = (recRaw === 'must' || recRaw === 'defer' ? recRaw : 'optional') as 'must' | 'optional' | 'defer'
          const checked = typeof obj.checked === 'boolean' ? obj.checked : recommendation === 'must'
          return {
            id: obj.id ? id(obj.id) : `COMP-${String(idx + 1).padStart(2, '0')}`,
            capability: text(obj.capability, '竞品能力项', 140),
            competitors,
            ourApproach: text(obj.ourApproach, '我方实现策略', 300),
            recommendation,
            rationale: typeof obj.rationale === 'string' ? obj.rationale.trim().slice(0, 300) : '',
            checked,
          }
        })
      : []
    const researchSources: ResearchSource[] = Array.isArray(a.researchSources)
      ? a.researchSources.slice(0, 12).map(item => {
          const obj = object(item)
          const url = typeof obj.url === 'string' ? obj.url.trim().slice(0, 500) : ''
          const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 180) : url
          const note = typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim().slice(0, 300) : undefined
          return { title, url, ...(note ? { note } : {}) }
        }).filter(r => /^https?:\/\//i.test(r.url))
      : []
    let designSystem: DesignSystemSpec | undefined
    if (a.designSystem && typeof a.designSystem === 'object' && !Array.isArray(a.designSystem)) {
      const ds = a.designSystem as Input
      const aestheticDirection = typeof ds.aestheticDirection === 'string' ? ds.aestheticDirection.trim().slice(0, 500) : ''
      const designReferences = safeStrArr(ds.designReferences, 10, 300)
      const colorTokens = Array.isArray(ds.colorTokens)
        ? ds.colorTokens.slice(0, 16).map(item => {
            const obj = object(item)
            return {
              name: typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '--token',
              value: typeof obj.value === 'string' ? obj.value.trim().slice(0, 80) : '',
              usage: typeof obj.usage === 'string' ? obj.usage.trim().slice(0, 200) : '',
            }
          }).filter(t => t.name && t.value)
        : []
      const typographyAndSpacing = typeof ds.typographyAndSpacing === 'string' ? ds.typographyAndSpacing.trim().slice(0, 400) : ''
      const navigationLayout = typeof ds.navigationLayout === 'string' ? ds.navigationLayout.trim().slice(0, 400) : ''
      const componentGuidelines = safeStrArr(ds.componentGuidelines, 12, 300)
      const antiPatterns = safeStrArr(ds.antiPatterns, 10, 240)
      if (aestheticDirection || colorTokens.length || componentGuidelines.length) {
        designSystem = {
          aestheticDirection,
          designReferences,
          colorTokens,
          typographyAndSpacing,
          navigationLayout,
          componentGuidelines,
          antiPatterns,
        }
      }
    }
    const wireframes: WireframeSpec[] = Array.isArray(a.wireframes)
      ? a.wireframes.slice(0, 8).map(item => {
          const obj = object(item)
          return {
            route: typeof obj.route === 'string' && obj.route.trim() ? obj.route.trim().slice(0, 120) : '/',
            title: text(obj.title, '页面名称', 120),
            actor: typeof obj.actor === 'string' && obj.actor.trim() ? obj.actor.trim().slice(0, 80) : '用户',
            layout: text(obj.layout, '线框草图', 2400),
            keyActions: safeStrArr(obj.keyActions, 10, 200),
            states: safeStrArr(obj.states, 10, 200),
          }
        })
      : []

    let scope: ScopeSpec | undefined
    if (a.scope && typeof a.scope === 'object' && !Array.isArray(a.scope)) {
      const s = a.scope as Input
      const inScope = safeStrArr(s.inScope, 20, 300)
      const outOfScope = safeStrArr(s.outOfScope, 20, 300)
      if (inScope.length || outOfScope.length) scope = { inScope, outOfScope }
    }
    const roles: RoleMatrixRow[] = Array.isArray(a.roles)
      ? a.roles.slice(0, 12).map(r => {
          const obj = object(r)
          return {
            role: text(obj.role, '角色名', 80),
            pages: safeStrArr(obj.pages, 15, 120),
            permissions: safeStrArr(obj.permissions, 15, 200),
            forbidden: safeStrArr(obj.forbidden, 15, 200),
          }
        })
      : []
    const journeys: UserJourney[] = Array.isArray(a.journeys)
      ? a.journeys.slice(0, 10).map(j => {
          const obj = object(j)
          return {
            name: text(obj.name, '主链路名', 140),
            actor: typeof obj.actor === 'string' && obj.actor.trim() ? obj.actor.trim().slice(0, 80) : '用户',
            steps: safeStrArr(obj.steps, 15, 300),
          }
        }).filter(j => j.steps.length > 0)
      : []
    const stateMachines: StateMachineSpec[] = Array.isArray(a.stateMachines)
      ? a.stateMachines.slice(0, 10).map(sm => {
          const obj = object(sm)
          return {
            entity: text(obj.entity, '领域对象', 80),
            states: safeStrArr(obj.states, 12, 80),
            transitions: safeStrArr(obj.transitions, 20, 240),
            illegalRules: safeStrArr(obj.illegalRules, 15, 240),
          }
        })
      : []
    const edgeCases: EdgeCaseSpec[] = Array.isArray(a.edgeCases)
      ? a.edgeCases.slice(0, 20).map(ec => {
          const obj = object(ec)
          return {
            scenario: text(obj.scenario, '异常场景', 200),
            handling: text(obj.handling, '处理策略', 400),
          }
        })
      : []
    const decisionLog: DecisionLogEntry[] = Array.isArray(a.decisionLog)
      ? a.decisionLog.slice(0, 15).map(d => {
          const obj = object(d)
          return {
            topic: text(obj.topic, '决策点', 140),
            decision: text(obj.decision, '采纳方案', 240),
            rejected: typeof obj.rejected === 'string' ? obj.rejected.trim().slice(0, 240) : '',
            rationale: typeof obj.rationale === 'string' ? obj.rationale.trim().slice(0, 300) : '',
          }
        })
      : []
    const revisionDelta = safeStrArr(a.revisionDelta, 15, 400)

    let domainModel: DomainModelSpec | undefined
    if (a.domainModel && typeof a.domainModel === 'object' && !Array.isArray(a.domainModel)) {
      const dm = a.domainModel as Input
      const ubiquitousLanguage: UbiquitousTerm[] = Array.isArray(dm.ubiquitousLanguage)
        ? dm.ubiquitousLanguage.slice(0, 16).map(x => {
            const o = object(x)
            return {
              term: text(o.term, '术语', 80),
              ...(typeof o.english === 'string' && o.english.trim() ? { english: o.english.trim().slice(0, 80) } : {}),
              definition: text(o.definition, '术语定义', 260),
              ...(typeof o.boundary === 'string' && o.boundary.trim() ? { boundary: o.boundary.trim().slice(0, 200) } : {}),
            }
          })
        : []
      const boundedContexts: BoundedContextSpec[] = Array.isArray(dm.boundedContexts)
        ? dm.boundedContexts.slice(0, 10).map((x, idx) => {
            const o = object(x)
            const subRaw = String(o.subdomain ?? 'core').toLowerCase()
            const subdomain = (subRaw === 'supporting' || subRaw === 'generic' ? subRaw : 'core') as 'core' | 'supporting' | 'generic'
            return {
              id: o.id ? id(o.id) : `BC-${String(idx + 1).padStart(2, '0')}`,
              name: text(o.name, '限界上下文名称', 100),
              subdomain,
              responsibility: text(o.responsibility, '上下文职责', 260),
              aggregates: safeStrArr(o.aggregates, 8, 80),
              invariants: safeStrArr(o.invariants, 8, 220),
              ...(Array.isArray(o.publishes) ? { publishes: safeStrArr(o.publishes, 8, 80) } : {}),
              ...(Array.isArray(o.subscribes) ? { subscribes: safeStrArr(o.subscribes, 8, 80) } : {}),
            }
          })
        : []
      const contextMap: ContextMapRelation[] = Array.isArray(dm.contextMap)
        ? dm.contextMap.slice(0, 14).map(x => {
            const o = object(x)
            return {
              upstream: text(o.upstream, '上游上下文', 100),
              downstream: text(o.downstream, '下游上下文', 100),
              pattern: typeof o.pattern === 'string' && o.pattern.trim() ? o.pattern.trim().slice(0, 60) : '领域事件',
              contract: text(o.contract, '集成契约', 240),
            }
          })
        : []
      const eventFlows: DomainEventFlow[] = Array.isArray(dm.eventFlows)
        ? dm.eventFlows.slice(0, 12).map(x => {
            const o = object(x)
            return {
              name: text(o.name, '事件链名称', 120),
              actor: typeof o.actor === 'string' && o.actor.trim() ? o.actor.trim().slice(0, 60) : '用户',
              command: text(o.command, '触发命令', 160),
              aggregate: text(o.aggregate, '聚合根与不变量', 200),
              event: text(o.event, '领域事件', 120),
              policy: text(o.policy, '下游策略', 240),
              ...(typeof o.context === 'string' && o.context.trim() ? { context: o.context.trim().slice(0, 80) } : {}),
            }
          })
        : []
      if (ubiquitousLanguage.length || boundedContexts.length || eventFlows.length) {
        domainModel = { ubiquitousLanguage, boundedContexts, contextMap, eventFlows }
      }
    }

    let masterFlow: MasterFlowSpec | undefined
    if (a.masterFlow && typeof a.masterFlow === 'object' && !Array.isArray(a.masterFlow)) {
      const mf = a.masterFlow as Input
      const rawLanes = Array.isArray(mf.lanes) ? mf.lanes.slice(0, 5) : []
      const rawNodes = Array.isArray(mf.nodes) ? mf.nodes.slice(0, 14) : []
      const rawEdges = Array.isArray(mf.edges) ? mf.edges.slice(0, 24) : []
      const lanes = rawLanes.map((l, idx) => {
        const o = object(l)
        const r = String(o.role ?? 'system')
        const role = (['user', 'ai', 'agent', 'ops', 'system'].includes(r) ? r : 'system') as MasterFlowSpec['lanes'][number]['role']
        return { id: String(o.id || `lane-${idx}`).slice(0, 40), name: String(o.name || `泳道 ${idx + 1}`).slice(0, 40), role }
      })
      const laneIds = new Set(lanes.map(l => l.id))
      const nodes = rawNodes.map((n, idx) => {
        const o = object(n)
        const k = String(o.kind ?? 'action')
        const kind = (['start', 'action', 'decision', 'handoff', 'end'].includes(k) ? k : 'action') as MasterFlowSpec['nodes'][number]['kind']
        const lane = laneIds.has(String(o.lane ?? '')) ? String(o.lane) : (lanes[0]?.id ?? 'lane-0')
        return {
          id: String(o.id || `n${idx + 1}`).slice(0, 40),
          lane,
          col: Number.isFinite(Number(o.col)) ? Math.max(0, Math.min(7, Math.floor(Number(o.col)))) : idx,
          kind,
          label: String(o.label || '').trim().slice(0, 48),
          ...(typeof o.sub === 'string' && o.sub.trim() ? { sub: o.sub.trim().slice(0, 60) } : {}),
          ...(Number.isFinite(Number(o.journeyIndex)) ? { journeyIndex: Math.max(1, Math.floor(Number(o.journeyIndex))) } : {}),
        }
      }).filter(n => n.label)
      const nodeIds = new Set(nodes.map(n => n.id))
      const edges = rawEdges.map(ed => {
        const o = object(ed)
        const k = String(ed && typeof ed === 'object' ? (ed as Input).kind ?? 'main' : 'main')
        const kind = (['main', 'branch', 'fallback', 'feedback'].includes(k) ? k : 'main') as MasterFlowSpec['edges'][number]['kind']
        return {
          from: String(o.from ?? ''),
          to: String(o.to ?? ''),
          ...(typeof o.label === 'string' && o.label.trim() ? { label: o.label.trim().slice(0, 32) } : {}),
          kind,
        }
      }).filter(ed => nodeIds.has(ed.from) && nodeIds.has(ed.to))
      if (lanes.length >= 2 && nodes.length >= 3 && edges.length >= 2) {
        masterFlow = {
          ...(typeof mf.title === 'string' && mf.title.trim() ? { title: mf.title.trim().slice(0, 80) } : {}),
          lanes,
          nodes,
          edges,
        }
      }
    }

    const content: Spec = {
      description: text(a.description, '方案', 20000),
      rules,
      scenarios,
      ...(domainModel ? { domainModel } : {}),
      ...(masterFlow ? { masterFlow } : {}),
      ...(analysisProcess.length ? { analysisProcess } : {}),
      ...(evolutionContract ? { evolutionContract } : {}),
      ...(features.length ? { features } : {}),
      ...(defaultInclusions.length ? { defaultInclusions } : {}),
      ...(clarifications.length ? { clarifications } : {}),
      ...(milestones.length ? { milestones } : {}),
      ...(runtimeChecks.length ? { runtimeChecks } : {}),
      ...(businessContext ? { businessContext } : {}),
      ...(competitorBenchmark.length ? { competitorBenchmark } : {}),
      ...(researchSources.length ? { researchSources } : {}),
      ...(designSystem ? { designSystem } : {}),
      ...(wireframes.length ? { wireframes } : {}),
      ...(scope ? { scope } : {}),
      ...(roles.length ? { roles } : {}),
      ...(journeys.length ? { journeys } : {}),
      ...(stateMachines.length ? { stateMachines } : {}),
      ...(edgeCases.length ? { edgeCases } : {}),
      ...(decisionLog.length ? { decisionLog } : {}),
      ...(revisionDelta.length ? { revisionDelta } : {}),
    }
    const serialized = JSON.stringify(content)
    const prevPropRow = this.db.prepare('SELECT content FROM proposals WHERE issue_id=? ORDER BY ordinal DESC LIMIT 1').get(issueId)
    const prevSpec = prevPropRow?.content ? (() => { try { return parse<Spec>(String(prevPropRow.content)) } catch { return null } })() : null
    const ordinal = Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),0) AS n FROM proposals WHERE issue_id=?').get(issueId)?.n) + 1
    const proposalId = randomUUID()
    const digest = sha(serialized)
    this.db.prepare("UPDATE proposals SET status='superseded' WHERE issue_id=? AND status='pending'").run(issueId)
    this.db.prepare("INSERT INTO proposals VALUES (?,?,?,?,?,?,?,'pending',NULL)")
      .run(proposalId,projectId,issueId,ordinal,Number(issue.current_revision),digest,serialized)
    if (features.length) {
      for (const feat of features) {
        this.db.prepare(`INSERT INTO project_features(project_id,issue_id,id,title,acceptance,status,evidence,updated_at)
          VALUES (?,?,?,?,?,'failing','',CURRENT_TIMESTAMP)
          ON CONFLICT(project_id,issue_id,id) DO UPDATE SET title=excluded.title, acceptance=excluded.acceptance, updated_at=CURRENT_TIMESTAMP`)
          .run(projectId, issueId, feat.id, feat.title, feat.acceptance)
      }
    }
    const pipeRow = this.db.prepare('SELECT constitution FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const constitutionObj = pipeRow ? resolveConstitution(String(pipeRow.constitution ?? '')) : null
    const prdLines = renderStructuredPrdMarkdown(content, ordinal, {
      prevSpec,
      constitutionTitle: constitutionObj?.title,
    })
    const sectionCount = [businessContext, competitorBenchmark.length, designSystem, wireframes.length, scope, roles.length, journeys.length, stateMachines.length, edgeCases.length, decisionLog.length].filter(Boolean).length
    this.saveStageArtifact(projectId, issueId, {
      stageId: '01-prd',
      title: 'Stage 1 · 需求基线与范围定义 (PRD)',
      path: 'docs/01-prd.md',
      kind: 'prd',
      content: prdLines,
      checkStatus: features.length ? 'passed' : 'pending',
      checkDetail: features.length
        ? `提案 v${ordinal}：已拆解 ${features.length} 条原子验收条款${sectionCount ? ` · 含 ${sectionCount} 项结构化 PRD 维度` : ''}，等待停点 1 确认`
        : `提案 v${ordinal}：已提交提案，等待停点 1 确认`,
    })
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
    const milestoneId = a.milestoneId ? id(a.milestoneId) : null
    const milestoneGoal = typeof a.milestoneGoal === 'string' && a.milestoneGoal.trim() ? a.milestoneGoal.trim().slice(0, 4000) : null
    const stageKind = a.stageKind ? choice(a.stageKind, ['design', 'qa_contract', 'build'] as const) : 'build'
    this.db.prepare('INSERT INTO tasks(id,issue_id,repo_id,revision,title,member_id,milestone_id,milestone_goal,stage_kind) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(taskId,issueId,repoId,revision,text(a.title,'任务标题',140),memberId,milestoneId,milestoneGoal,stageKind)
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
    const stageKind = (task.stage_kind ? String(task.stage_kind) : 'build') as 'design' | 'qa_contract' | 'build'
    const requested = a.memberId ? id(a.memberId) : task.member_id
    const rolePrioritySql = stageKind === 'qa_contract'
      ? "CASE cb.role_id WHEN 'qa' THEN 0 WHEN 'engineering' THEN 1 ELSE 2 END"
      : "CASE cb.role_id WHEN 'engineering' THEN 0 WHEN 'qa' THEN 1 ELSE 2 END"
    const member = this.db.prepare(`SELECT m.id,m.name AS member_name,r.instructions,r.version AS role_version,r.model,r.skills,e.kind,
      e.executable,e.credential_env,e.version,e.probe,cb.role_id AS company_role,rb.connection_id AS native_conn_id
      FROM members m JOIN member_repos g ON g.project_id=m.project_id AND g.member_id=m.id
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      LEFT JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      WHERE m.project_id=? AND g.repo_id=? AND g.access='write' AND (? IS NULL OR m.id=?)
        AND (rb.connection_id IS NOT NULL OR e.version<>'') ORDER BY (c.used<c.capacity) DESC,${rolePrioritySql},c.used,m.id LIMIT 1`).get(projectId,repoId,requested,requested)
    if (!member) throw new Error('当前没有获准且有空闲名额的成员，请检查模型连接或执行器、工程授权和并发占用')
    let nativeConnection = member.company_role ? this.resolveNativeConnection(String(member.company_role)) : null
    if (nativeConnection) {
      // Disable 32K CoT thinking overhead on deterministic M1/M2/M3 tool-writing loops unless explicitly escalated on auto-repair
      nativeConnection = {
        ...nativeConnection,
        thinking: false,
        ...(stageKind === 'qa_contract' ? { toolProfile: 'scoped_write' as const } : {}),
      }
    }
    if (nativeConnection && typeof a.escalateModel === 'string' && a.escalateModel.trim()) {
      nativeConnection = { ...nativeConnection, model: a.escalateModel.trim(), thinking: true }
    }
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
    if (previous && (!['paused', 'failed'].includes(String(previous.status)) || previous.task_id !== taskId || !previous.resume_commit ||
      previousSnapshot?.revision !== revision || previousSnapshot.generation !== generation ||
      previousSnapshot.baselineCommit !== repo.baselineCommit)) throw new Error('检查点已过期或不可用')
    const memberId = String(member.id)
    const manualCommit = a.commit ? text(a.commit,'提交 SHA',64) : (previousSnapshot?.manualCommit ?? null)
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
    const revisionFeedback = typeof a.revisionFeedback === 'string' && a.revisionFeedback.trim()
      ? a.revisionFeedback.trim().slice(0, 12000)
      : (previousSnapshot?.revisionFeedback ?? null)
    const attempt = a.attempt ? integer(a.attempt, 1, 50) : (previous ? Math.min(50, Number(previous.attempt ?? 1) + 1) : 1)
    const parentRunId = a.parentRunId ? id(a.parentRunId) : (previous ? String(previous.id) : null)
    const autoAccept = a.autoAccept !== undefined
      ? (a.autoAccept === true ? 1 : 0)
      : (previous ? Number(previous.auto_accept ?? 1) : 0)
    // Inherit latest accepted commit from any upstream dependency on the SAME repo (enables single-repo sequential M1->M2->M3!)
    const sameRepoDep = this.db.prepare(`
      SELECT w.commit_sha, w.workspace, t.stage_kind FROM task_dependencies d
      JOIN tasks t ON t.id=d.dependency_id
      JOIN work_runs w ON w.task_id=t.id AND w.status='accepted'
        AND json_extract(w.snapshot,'$.revision')=t.revision
        AND json_extract(w.snapshot,'$.generation')=t.generation
      WHERE d.task_id=? AND t.repo_id=? AND w.commit_sha IS NOT NULL
      ORDER BY w.rowid DESC LIMIT 1`).get(taskId, repoId)
    const resumeCommit = previous?.resume_commit ?? (typeof a.resumeCommit === 'string' ? a.resumeCommit : (sameRepoDep?.commit_sha ? String(sameRepoDep.commit_sha) : null))

    // Judge/Player separation: enforce strict stage write boundaries & immutable QA/design anchors
    const milestoneSpec = task.milestone_id ? spec.milestones?.find(m => m.id === String(task.milestone_id)) : undefined
    const filterTestOnlyPaths = (paths: string[]) => paths.filter(p => {
      const clean = p.replace(/(\/\*\*\/\*[^/]*|\/\*[^/]*|\/\*\*|\/\*|\/+)$/, '')
      return clean === 'test' || clean === 'tests' || clean.startsWith('test/') || clean.startsWith('tests/')
    })
    const filterBuildPaths = (paths: string[]) => paths.filter(p => {
      const clean = p.replace(/(\/\*\*\/\*[^/]*|\/\*[^/]*|\/\*\*|\/\*|\/+)$/, '')
      if (clean === 'test' || clean === 'tests' || clean.startsWith('test/') || clean.startsWith('tests/')) return false
      if (clean === 'docs' || clean.startsWith('docs/02-design')) return false
      return true
    })
    const infraBindings = this.listInfraBindings(projectId)
    const extraInfraPaths = (stageKind === 'build' && infraBindings.length > 0)
      ? ['.env.example', 'docker-compose.yml', 'compose.yaml', 'Dockerfile', 'migrations']
      : []
    let scopedPaths: string[]
    if (stageKind === 'qa_contract') {
      const onlyTests = filterTestOnlyPaths(rule.paths)
      scopedPaths = onlyTests.length ? [...new Set(onlyTests)] : ['test', 'tests']
    } else if (stageKind === 'build') {
      const baseFiltered = filterBuildPaths(rule.paths)
      scopedPaths = [...new Set([...baseFiltered, ...extraInfraPaths])]
    } else {
      scopedPaths = [...new Set([...rule.paths, ...extraInfraPaths])]
    }
    const effectiveRule: Rule = {
      ...rule,
      paths: scopedPaths,
      anchors: [...rule.anchors],
    }
    if (stageKind === 'build') {
      // Lock upstream design artifact (docs/02-design.md / wave design doc) as read-only if present at baseline/resume commit
      const designBase = resumeCommit ?? repo.baselineCommit
      const designDocFiles = ['docs/02-design.md']
      const mWave = milestoneSpec?.waveNumber
      if (mWave && mWave > 1) designDocFiles.push(`docs/02-design-wave${mWave}.md`)
      for (const df of designDocFiles) {
        if (effectiveRule.anchors.some(an => an.file === df)) continue
        try {
          const digest = sha(readGitBytes(repo.directory, 'show', `${designBase}:${df}`))
          effectiveRule.anchors.push({ file: df, sha256: digest })
        } catch { /* design doc not present at baseline */ }
      }

      const qaTaskExists = Number(
        this.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE issue_id=? AND repo_id=? AND stage_kind='qa_contract' AND title IS NOT NULL").get(issueId, repoId)?.n ?? 0,
      ) > 0
      const qaRuns = this.db.prepare(`
        SELECT w.workspace, w.commit_sha, w.snapshot FROM tasks t
        JOIN work_runs w ON w.task_id=t.id AND w.status='accepted'
          AND json_extract(w.snapshot,'$.revision')=t.revision
          AND json_extract(w.snapshot,'$.generation')=t.generation
        WHERE t.issue_id=? AND t.repo_id=? AND t.stage_kind='qa_contract' AND w.commit_sha IS NOT NULL
        ORDER BY w.rowid DESC`).all(issueId, repoId)
      let lockedQaAnchorsCount = 0
      for (const qr of qaRuns) {
        const ws = String(qr.workspace ?? '')
        const qCommit = String(qr.commit_sha)
        const qSnap = parse<Snapshot>(qr.snapshot)
        const qBase = qSnap.resumeCommit ?? qSnap.baselineCommit
        const gitDir = this.#resolveGitCommitDir(ws, repo.directory, qCommit)
        if (!gitDir) {
          throw new Error(`无法定位 QA 契约提交对象 (${qCommit.slice(0, 12)})，已拒绝跳过测试锁定 / Cannot resolve QA commit ${qCommit}`)
        }
        const qaFiles = readGit(gitDir, 'diff', '--name-only', '--no-renames', '-z', qBase, qCommit).split('\0').filter(Boolean)
        for (const file of qaFiles) {
          if (effectiveRule.anchors.some(an => an.file === file)) {
            lockedQaAnchorsCount++
            continue
          }
          const digest = sha(readGitBytes(gitDir, 'show', `${qCommit}:${file}`))
          effectiveRule.anchors.push({ file, sha256: digest })
          lockedQaAnchorsCount++
        }
      }
      if (qaTaskExists && lockedQaAnchorsCount === 0) {
        throw new Error('QA 契约阶段未生成任何可锁定测试锚点，已阻断进入研发阶段 / QA contract stage yielded 0 locked anchors')
      }
    }

    if (stageKind !== 'design' && milestoneSpec?.lockedPriorTestFiles?.length) {
      for (const priorFile of milestoneSpec.lockedPriorTestFiles) {
        if (effectiveRule.anchors.some(an => an.file === priorFile)) continue
        try {
          const digest = sha(readGitBytes(repo.directory, 'show', `${repo.baselineCommit}:${priorFile}`))
          effectiveRule.anchors.push({ file: priorFile, sha256: digest })
        } catch (err) { warnNonFatal(`team-store:lock-prior-wave-anchor:${priorFile}`, err) }
      }
    }
    const issueBuildTasks = this.db.prepare("SELECT id FROM tasks WHERE issue_id=? AND title IS NOT NULL AND stage_kind='build' ORDER BY rowid").all(issueId)
    const isFinalMilestone = stageKind === 'build' && (!issueBuildTasks.length || String(issueBuildTasks.at(-1)?.id) === taskId)
    const bf = detectRepoBrownfield(repo.directory)
    const pipeConstRow = this.db.prepare('SELECT constitution FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const designConstitution = pipeConstRow ? resolveConstitution(String(pipeConstRow.constitution ?? '')) : null
    const constitutionDesignNote = stageKind === 'design' && designConstitution
      ? `\n\n【适用工程宪法：${designConstitution.title}】\n${designConstitution.rules.map((r, i) => `${i + 1}. ${r}`).join('\n')}`
      : ''
    const brownfieldDesignNote = stageKind === 'design' && bf.isBrownfield
      ? `\n\n【存量代码仓库约束（已有 ${bf.fileCount} 个核心文件）】\n请先使用只读工具查看现有代码再编写设计文档，务必在 docs/02-design.md 中单列「存量代码复用与改动范围」章节（列出现有可复用文件/模块、拟修改文件清单与向后兼容保护），禁止盲目推倒重写。\n现有文件抽样：\n${bf.sampleFiles.slice(0, 30).map(f => `- ${f}`).join('\n')}`
      : ''
    const designSystemNote = (stageKind === 'design' || stageKind === 'build') && spec.designSystem
      ? `\n\n【已批准产品视觉与交互设计规范（必须严格落地，禁止自由发挥 AI 廉价渐变）】\n- 风格定位：${spec.designSystem.aestheticDirection}\n- 导航与布局：${spec.designSystem.navigationLayout}\n- 色彩 Token：${spec.designSystem.colorTokens.map(t => `${t.name}=${t.value}(${t.usage})`).join('；')}\n- 组件规范：${spec.designSystem.componentGuidelines.slice(0, 6).join('；')}\n- 禁止反模式：${spec.designSystem.antiPatterns.slice(0, 6).join('；')}`
      : ''
    const conciseSpecDesc = String(spec.description ?? '').slice(0, 3200)
    const stageObjective = task.milestone_goal
      ? `${task.title ?? ''}\n【本阶段里程碑目标（${String(task.milestone_id ?? stageKind)}）】\n${String(task.milestone_goal)}${constitutionDesignNote}${designSystemNote}${brownfieldDesignNote}\n\n【项目总体方案背景（节选）】\n${conciseSpecDesc}`
      : `${task.title ?? ''}${constitutionDesignNote}${designSystemNote}${brownfieldDesignNote}\n${conciseSpecDesc}`
    const empIdForRun = this.employeeIdForMember(projectId, memberId)
    const empPersonaForRun = this.renderEmployeePersonaPrompt(empIdForRun)
    const effectiveInstructions = empPersonaForRun
      ? `${String(member.instructions)}\n\n${empPersonaForRun}`
      : String(member.instructions)
    const snapshot: Snapshot = {
      projectId,taskId,issueId,memberId,revision,generation,repoId,directory:repo.directory,baselineCommit:repo.baselineCommit,
      resumeCommit,manualCommit,
      executor:{ kind:member.kind as Executor['kind'],executable:String(member.executable),
        credential_env:String(member.credential_env),version:String(member.version),probe:String(member.probe) },
      nativeConnection,
      model:nativeConnection?.model ?? String(member.model),roleVersion:Number(member.role_version),instructions:effectiveInstructions,skills,sources,trial,
      objective:stageObjective,rule:effectiveRule,commands:rule.checks.map(check => this.#resolveCheck(projectId,repoId,check)),
      revisionFeedback,
      stageKind,
      milestoneId: task.milestone_id ? String(task.milestone_id) : null,
      milestoneGoal: task.milestone_goal ? String(task.milestone_goal) : null,
      milestoneFeatureIds: milestoneSpec?.featureIds ?? [],
      artifactPath: milestoneSpec?.artifactPath ?? (stageKind === 'design' ? 'docs/02-design.md' : null),
      runtimeChecks: spec.runtimeChecks ?? [],
      isFinalMilestone,
      isBrownfield: bf.isBrownfield,
      sliceOrder: milestoneSpec?.sliceOrder ?? null,
      sliceTestFile: milestoneSpec?.testFile ?? null,
      cumulativeTestFiles: milestoneSpec?.cumulativeTestFiles ?? [],
      qaPolicy: milestoneSpec?.qaPolicy ?? null,
      qaPolicyLabel: milestoneSpec?.qaPolicyLabel ?? null,
      archNodeTitles: milestoneSpec?.archNodeTitles ?? [],
      storyCode: milestoneSpec?.storyCode ?? null,
      portalId: milestoneSpec?.portalId ?? null,
      portalTitle: milestoneSpec?.portalTitle ?? null,
      ownedFiles: milestoneSpec?.ownedFiles ?? [],
      uiAnchors: milestoneSpec?.uiAnchors ?? [],
      seedRequirements: milestoneSpec?.seedRequirements ?? [],
      requiredPortalIds: milestoneSpec?.requiredPortalIds ?? [],
      subSliceRole: milestoneSpec?.subSliceRole ?? null,
      waveNumber: milestoneSpec?.waveNumber ?? null,
      deepContract: Boolean(milestoneSpec?.deepContract),
      adversarialQaDepth: Boolean(milestoneSpec?.adversarialQaDepth),
      lockedPriorTestFiles: milestoneSpec?.lockedPriorTestFiles ?? [],
      infraBindings,
    }
    if (JSON.stringify(snapshot).length > 100000) throw new Error('本次资料太多，请缩小运行范围')
    const runId = randomUUID()
    this.db.prepare("INSERT INTO work_runs(id,project_id,task_id,member_id,status,snapshot,attempt,parent_run_id,auto_accept) VALUES (?,?,?,?,'queued',?,?,?,?)")
      .run(runId,projectId,taskId,memberId,JSON.stringify(snapshot),attempt,parentRunId,autoAccept)
    this.db.prepare("UPDATE work_runs SET status='superseded' WHERE task_id=? AND id!=? AND status IN ('ready','accepted')")
      .run(taskId,runId)
    const issueRowForPrio = this.#issue(projectId, issueId)
    const poolPrio = a.priority !== undefined ? integer(a.priority, 0, 3) : Math.min(3, Math.max(0, Number(issueRowForPrio.priority ?? 2)))
    this.insertPoolTask({
      projectId,
      room: `project/${projectId}`,
      employeeId: empIdForRun,
      memberId,
      roleId: String(member.company_role || (stageKind === 'qa_contract' ? 'qa' : 'engineering')),
      assigneeName: String(member.member_name || memberId),
      priority: poolPrio,
      lane: 'heavy_work',
      kind: 'work_run',
      title: `${String(task.title ?? repoId)}${attempt > 1 ? ` (第${attempt}轮自愈)` : ''}`,
      repoId,
      refId: runId,
      state: 'queued',
      routeReason: revisionFeedback ? `↻ 外环自愈重修入池 (第${attempt}轮)` : `角色工程任务池派单 (${repoId})`,
    })
    this.record(runId,'queued',manualCommit ? '等待验证已指定提交' : revisionFeedback ? `第 ${attempt} 轮自动重修，等待执行` : nativeConnection ? `已进入 ${String(member.member_name || '成员')} 任务池排队（${nativeConnection.model}）` : '等待执行器')
    return { id:runId,memberId }
  }

  run(projectId: string, runId: string): WorkRun {
    const run = this.db.prepare('SELECT * FROM work_runs WHERE project_id=? AND id=?').get(projectId,runId)
    if (!run) throw new Error('运行不属于当前项目')
    return run as unknown as WorkRun
  }

  #resolveGitCommitDir(primaryWorkspace: string, repoDir: string, commitSha: string): string | null {
    const candidates: string[] = []
    if (primaryWorkspace && existsSync(primaryWorkspace)) candidates.push(primaryWorkspace)
    if (repoDir && existsSync(repoDir)) {
      candidates.push(repoDir)
      try {
        const commonDir = readGit(repoDir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
        if (commonDir && existsSync(dirname(commonDir))) candidates.push(dirname(commonDir))
      } catch { /* ignore */ }
    }
    for (const dir of [...new Set(candidates)]) {
      try {
        readGit(dir, 'cat-file', '-e', `${commitSha}^{commit}`)
        return dir
      } catch { /* try next */ }
    }
    return null
  }

  #stop(projectId: string, runId: string) {
    this.run(projectId,runId)
    const result = this.db.prepare(`UPDATE work_runs SET status=CASE status WHEN 'queued' THEN 'paused' ELSE 'stopping' END,
      detail='负责人请求暂停' WHERE id=? AND status IN ('queued','preparing','running')`).run(runId)
    if (!result.changes) throw new Error('只有等待和执行中的任务可以暂停')
    const afterRow = this.db.prepare('SELECT status FROM work_runs WHERE id=?').get(runId)
    if (afterRow?.status === 'paused') {
      this.updatePoolTaskByRef(runId, 'cancelled', '负责人请求暂停')
    }
    this.db.prepare("UPDATE tool_approvals SET status='rejected', decision_reason='运行已暂停或停止', decided_at=CURRENT_TIMESTAMP WHERE run_id=? AND status='pending'")
      .run(runId)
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
    const row = this.db.prepare('SELECT project_id, manifest FROM integration_checks WHERE id=?').get(key)
    if (row && passed) {
      const projectId = String(row.project_id)
      this.db.prepare("UPDATE project_pipelines SET stage='awaiting_release', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND stage='integrating'")
        .run(projectId)
    }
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

  #addBriefSource(projectId: string, a: Input) {
    this.#project(projectId)
    const allowedCats = ['business', 'competitor', 'legacy', 'compliance', 'sample', 'research', 'upload'] as const
    const cat = a.category && typeof a.category === 'string' && (allowedCats as readonly string[]).includes(a.category)
      ? a.category
      : 'business'
    const label = text(a.label, '资料标题', 200)
    const body = text(a.body, '资料正文', 200000)
    const origin = `brief://${cat}/${label.slice(0, 60)}`
    const digest = sha(body)
    const existing = this.db.prepare('SELECT id FROM sources WHERE project_id=? AND origin=? AND digest=?').get(projectId, origin, digest)
    if (existing) {
      this.db.prepare("UPDATE sources SET status='model' WHERE project_id=? AND id=?").run(projectId, existing.id)
      return { id: String(existing.id), digest, status: 'model', category: cat }
    }
    const key = randomUUID()
    this.db.prepare("INSERT INTO sources(id,project_id,label,origin,digest,body,status) VALUES (?,?,?,?,?,?,'model')")
      .run(key, projectId, label, origin, digest, body)
    return { id: key, digest, status: 'model', category: cat }
  }

  #deleteSource(projectId: string, a: Input) {
    this.#project(projectId)
    const key = id(a.id)
    const removed = this.db.prepare('DELETE FROM sources WHERE project_id=? AND id=?').run(projectId, key)
    return { id: key, deleted: removed.changes > 0 }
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
    const member = this.db.prepare(`SELECT r.instructions,r.version AS role_version,r.model,r.skills,e.*,cb.role_id AS company_role,c.used,c.capacity,rb.connection_id AS native_conn_id FROM members m
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      LEFT JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      WHERE m.project_id=? AND m.id=?`).get(projectId,memberId)
    if (!member || Number(member.used) >= Number(member.capacity)) throw new Error('成员未配置或已用完并发名额')
    const baseNative = member.company_role ? this.resolveNativeConnection(String(member.company_role)) : null
    const nativeConnection = baseNative ? { ...baseNative, toolProfile: 'readonly' as const } : null
    if (!nativeConnection && !member.version) throw new Error('请先在全局配置模型连接，或在工作室岗位中连接执行器')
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
        const repoList = this.listRepositories(projectId)
        context.repos = repoList.map(repo=>({ id:repo.repoId,baseline:repo.baselineCommit }))
        const pipeConst = this.db.prepare('SELECT constitution FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
        if (pipeConst) {
          context.constitution = resolveConstitution(String(pipeConst.constitution ?? ''))
        }
        const brownfields = repoList
          .map(r => ({ repoId: r.repoId, ...detectRepoBrownfield(r.directory) }))
          .filter(b => b.isBrownfield)
        if (brownfields.length) {
          context.brownfield = {
            repos: brownfields.map(b => ({ repoId: b.repoId, fileCount: b.fileCount, sampleFiles: b.sampleFiles })),
            instruction: '检测到存量代码仓库：请先使用只读工具（find_files / grep_search / read_file）深度盘点现有代码结构、可复用模块与既有测试框架；在最终方案 description 中单列「现有可复用模块」与「拟修改/新增文件清单」，严禁盲目推倒重写，并合理利用 anchors 锁定不可破坏的核心基线文件。',
          }
        }
        if (a.revisionContext && typeof a.revisionContext === 'object') {
          context.revisionContext = a.revisionContext
        }
        const confirmedCl = this.db.prepare("SELECT confirmed_facts_json, custom_notes FROM prd_clarifications WHERE project_id=? AND state='confirmed' ORDER BY updated_at DESC LIMIT 1").get(projectId)
        if (confirmedCl) {
          try {
            const facts = JSON.parse(String(confirmedCl.confirmed_facts_json || '[]')) as string[]
            const notes = String(confirmedCl.custom_notes || '').trim()
            if (facts.length || notes) {
              context.confirmedClarifications = {
                instruction: '以下为负责人已在 Gate 0 亲口拍板确认的硬事实（Confirmed Facts），必须严格作为 PRD 业务背景、规模档位、DDD 边界与 V1 范围的依据，严禁推翻或再列为未核实猜想！',
                facts,
                ...(notes ? { ownerNotes: notes } : {}),
              }
            }
          } catch (err) { warnNonFatal('team-store:parse-confirmed-clarify', err) }
        }
        const v1Caps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
        if (v1Caps.length) {
          context.confirmedCapabilities = {
            instruction: '【硬契约 · V1 必做领域能力清单】以下每一项均经负责人在 Stage 1 功能全景勾选板确认纳入 V1 必做，PRD 必须 100% 覆盖（映射到对应 EARS 条款与流程节点），严禁静默遗漏；凡标注 L1/L2 或 action_modal 的事务动作，必须在 PRD 中明确其确认弹窗协议（鉴权方式、幂等锁、超时失效与审计回流）！',
            totalV1: v1Caps.length,
            items: v1Caps.map(c => ({
              code: c.code,
              portal: c.portal,
              dimension: c.dimension,
              title: c.title,
              description: c.description,
              riskLevel: c.risk_level,
              uiMode: c.ui_mode,
            })),
          }
        }
        context.scenarioIds = this.db.prepare(`SELECT s.id FROM test_scenarios s WHERE s.project_id=? AND s.commitment_version=
          (SELECT max(c.version) FROM commitments c WHERE c.project_id=s.project_id AND c.id=s.commitment_id) ORDER BY s.rowid DESC LIMIT 80`).all(projectId).map(s=>s.id)
        context.commands = this.db.prepare('SELECT repo_id,id,version,args FROM repo_commands WHERE project_id=? ORDER BY version DESC LIMIT 80').all(projectId)
      } else {
        const spec = this.db.prepare('SELECT id,ordinal,digest,status,content FROM proposals WHERE project_id=? AND issue_id=? ORDER BY ordinal DESC LIMIT 1').get(projectId,issueId)
        if (kind==='review' && a.proposalId && (spec?.id!==a.proposalId || spec?.digest!==a.digest || spec?.status!=='pending'))
          throw new Error('这张评审卡已失效，请打开当前待审方案')
        if (!spec && kind !== 'ui_design') throw new Error('请先提交待审方案')
        if (spec) context.proposal = spec
        if (kind === 'ui_design') {
          const v1Caps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
          if (v1Caps.length) {
            context.confirmedCapabilities = {
              instruction: '【V1 必做功能与事务弹窗硬清单】请在交互规格与三端原型中逐项覆盖以下能力，凡 L1/L2 事务动作必须遵循 P13 通用确认弹窗协议（风险分级、二次校验、幂等锁、超时失效、审计回流）。',
              items: v1Caps.map(c => ({ code: c.code, portal: c.portal, dimension: c.dimension, title: c.title, riskLevel: c.risk_level, uiMode: c.ui_mode })),
            }
          }
        }
        context.scenarios = this.db.prepare('SELECT * FROM test_scenarios WHERE project_id=? ORDER BY rowid DESC LIMIT 40').all(projectId)
      }
    }
    const explicitSourceIds = kind === 'independent' ? [] : ids(a.sources ?? [])
    let sources = explicitSourceIds.map(sourceId => this.#modelSource(projectId, sourceId))
    if (kind === 'plan' && !sources.length) {
      // Automatically attach up to 4 most recent model-authorized project sources (e.g. business briefs & 00-research.md)
      const autoRows = this.db.prepare("SELECT id, label, digest, body FROM sources WHERE project_id=? AND status='model' ORDER BY rowid DESC LIMIT 4").all(projectId)
      sources = autoRows.map(r => ({
        id: String(r.id),
        label: String(r.label),
        digest: String(r.digest),
        body: String(r.body).slice(0, 3500),
      }))
    }
    if (['rubric','quote'].includes(kind) && !sources.length) throw new Error('请先选择已授权给模型的资料')
    if (sources.length) context.sources = sources
    const key = randomUUID()
    const empIdForAsk = this.employeeIdForMember(projectId, memberId)
    const empPersonaForAsk = this.renderEmployeePersonaPrompt(empIdForAsk)
    const askInstructions = empPersonaForAsk
      ? `${String(member.instructions)}\n\n${empPersonaForAsk}`
      : String(member.instructions)
    const snapshot: AnalysisSnapshot = {
      executor:{ kind:member.kind as Executor['kind'],executable:String(member.executable),
        credential_env:String(member.credential_env),version:String(member.version),probe:String(member.probe) },
      nativeConnection,
      model:nativeConnection?.model ?? String(member.model),roleVersion:Number(member.role_version),issueId,sources:sources.map(({id,digest})=>({id,digest})),
      reviewTarget:kind==='review'?{id:String(object(context.proposal).id),digest:String(object(context.proposal).digest)}:undefined,
      protocol:analysisProtocol,issueRevision:kind==='plan'?Number(object(context.issue).revision):undefined,
      prompt:analysisPacket(kind,askInstructions,context),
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
    if (run.kind === 'plan' && snapshot.issueId) {
      const snapCtx = (() => { try { return parse<{ context?: Input }>(snapshot.prompt).context ?? {} } catch { return {} } })()
      const normalized = canonicalizePlanRules(data, snapCtx)
      const created = this.#proposeSpec(projectId,{ ...normalized,issueId:snapshot.issueId })
      this.db.prepare("UPDATE project_pipelines SET stage='awaiting_spec', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=? AND stage='planning'")
        .run(projectId, snapshot.issueId)
      return created
    }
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
    const peek = this.db.prepare("SELECT project_id, member_id FROM analysis_runs WHERE id=? AND state='queued'").get(key)
    if (!peek) return null
    return this.transaction(()=>{
      const run=this.db.prepare("SELECT snapshot, project_id, member_id FROM analysis_runs WHERE id=? AND state='queued'").get(key)
      if (!run) return null
      const capRow = this.db.prepare(`SELECT a.employee_id, COALESCE(e.concurrency, m.concurrency, 1) AS capacity
        FROM members m
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        LEFT JOIN company_employees e ON e.id=a.employee_id
        WHERE m.project_id=? AND m.id=?`).get(run.project_id, run.member_id)
      if (capRow) {
        const usage = this.getActiveConcurrencyUsage(
          String(run.project_id),
          String(run.member_id),
          capRow.employee_id ? String(capRow.employee_id) : null,
        )
        if (usage.activeTotal >= Number(capRow.capacity ?? 1)) return null
      }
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
      if (state === 'done' && run.kind === 'ui_design' && snap.issueId && output.trim()) {
        this.saveStageArtifact(String(run.project_id), snap.issueId, {
          stageId: '01-interaction-spec',
          kind: 'design',
          title: 'Stage 2 · Sora 交互细节与微交互规格书',
          path: 'docs/01-interaction-spec.md',
          content: output.trim(),
          checkStatus: 'passed',
          checkDetail: `已由 UI/UX 设计师细化三端交互细节（含语音输入、点赞/点踩闭环、坐席快捷键与运营后台，${output.trim().length} 字符）`,
        })
      }
      if (state === 'done' && outcome === 'accepted' && run.kind === 'plan' && snap.issueId) {
        const pipe = this.db.prepare("SELECT mode, stage FROM project_pipelines WHERE project_id=? AND issue_id=? AND mode='auto' AND stage='planning'")
          .get(String(run.project_id), snap.issueId)
        if (pipe) {
          try {
            const parsed = extractJsonObject(output)
            const snapCtx = (() => { try { return parse<{ context?: Input }>(snap.prompt).context ?? {} } catch { return {} } })()
            const normalized = canonicalizePlanRules(parsed, snapCtx)
            this.#proposeSpec(String(run.project_id), { ...normalized, issueId: snap.issueId })
            this.db.prepare("UPDATE project_pipelines SET stage='awaiting_spec', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=?")
              .run(String(run.project_id), snap.issueId)
          } catch (proposeErr) {
            // Keep analysis available for manual review, but surface exact schema mismatch in detail
            const msg = proposeErr instanceof Error ? proposeErr.message : String(proposeErr)
            this.db.prepare("UPDATE analysis_runs SET detail=? WHERE id=?").run(`分析已完成，但自动建案校验未通过：${msg.slice(0, 260)}`, key)
          }
        }
      }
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

  #getDiskMeta(targetDir: string) {
    if (!targetDir || !existsSync(targetDir)) {
      return { instructions: [], hooksCount: 0, workspaceMcpServers: [] as { id: string; name: string; transport: string; source: string }[] }
    }
    const probeFiles = [
      '',
      '.bench/hooks.json',
      '.claude/settings.json',
      '.claude/settings.local.json',
      '.mcp.json',
      '.cursor/mcp.json',
      'AGENTS.md',
      'CLAUDE.md',
      '.bench/instructions.md',
    ]
    const sigParts: string[] = []
    for (const rel of probeFiles) {
      const full = rel ? join(targetDir, rel) : targetDir
      try {
        const st = statSync(full)
        sigParts.push(`${rel}:${st.mtimeMs}:${st.size}`)
      } catch {
        sigParts.push(`${rel}:-`)
      }
    }
    const sig = sigParts.join('|')
    const now = Date.now()
    const cached = this.#diskMetaCache.get(targetDir)
    if (cached && cached.sig === sig && (now - cached.checkedAt) < 1000) {
      return { instructions: cached.instructions, hooksCount: cached.hooksCount, workspaceMcpServers: cached.workspaceMcpServers }
    }
    const instructions = loadRepoAgentInstructions(targetDir).files
    const hooksCount = loadWorkspaceHooks(targetDir).length
    const workspaceMcpServers = loadWorkspaceMCPConfigs(targetDir).map(c => ({
      id: c.id,
      name: c.name,
      transport: c.transport || 'stdio',
      source: c.source || '.mcp.json',
    }))
    this.#diskMetaCache.set(targetDir, { sig, checkedAt: now, instructions, hooksCount, workspaceMcpServers })
    return { instructions, hooksCount, workspaceMcpServers }
  }

  board(projectId: string) {
    const project = this.#project(projectId)
    const repos = this.listRepositories(projectId)

    // Query 3: Studio config, members, capacity, model connections, infra bindings, task pool, architecture profile
    const cfgRaw = this.db.prepare(`SELECT json_object(
      'cursor', COALESCE((SELECT cursor FROM read_cursors WHERE project_id=?), 0),
      'modelConnections', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'name',name,'protocol',protocol,'base_url',base_url,'credential_env',credential_env,
        'default_model',default_model,'thinking',thinking,'probe',probe,'updated_at',updated_at,
        'catalog',catalog,'secret_ciphertext',secret_ciphertext,'secret_preview',secret_preview
      )) FROM (SELECT * FROM model_connections ORDER BY updated_at DESC, id)), '[]')),
      'roleBindings', json(COALESCE((SELECT json_group_array(json_object(
        'role_id',role_id,'connection_id',connection_id,'model',model,'thinking',thinking,'tool_profile',tool_profile
      )) FROM (SELECT * FROM role_model_bindings ORDER BY role_id)), '[]')),
      'executors', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'id',id,'kind',kind,'executable',executable,'credential_env',credential_env,'version',version,'probe',probe
      )) FROM (SELECT * FROM executors WHERE project_id=? ORDER BY id)), '[]')),
      'roles', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'id',id,'version',version,'title',title,'instructions',instructions,'executor_id',executor_id,'model',model,'skills',skills
      )) FROM (SELECT * FROM role_versions WHERE project_id=? ORDER BY id, version DESC)), '[]')),
      'members', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'id',id,'name',name,'role_id',role_id,'role_version',role_version,'concurrency',concurrency,
        'employee_id',employee_id,'capacity',capacity,'used',used
      )) FROM (SELECT m.project_id,m.id,m.name,m.role_id,m.role_version,m.concurrency,a.employee_id,c.capacity,c.used
        FROM members m JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id WHERE m.project_id=? ORDER BY m.rowid)), '[]')),
      'companyBindings', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'role_id',role_id,'adapter',adapter,'local_role',local_role,'local_executor',local_executor
      )) FROM (SELECT * FROM company_bindings WHERE project_id=?)), '[]')),
      'grants', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'member_id',member_id,'repo_id',repo_id,'access',access
      )) FROM (SELECT * FROM member_repos WHERE project_id=? ORDER BY member_id, repo_id)), '[]')),
      'commands', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'repo_id',repo_id,'id',id,'version',version,'executable',executable,'args',args,'directory',directory,'timeout',timeout
      )) FROM (SELECT * FROM repo_commands WHERE project_id=? ORDER BY repo_id, id, version DESC)), '[]')),
      'infraBindings', json(COALESCE((SELECT json_group_array(json_object(
        'env_key',env_key,'category',category,'label',label,'target_engine',target_engine,'required_in_prod',required_in_prod,
        'provision_mode',provision_mode,'secret_ciphertext',secret_ciphertext,'masked_preview',masked_preview,
        'probe_status',probe_status,'probe_detail',probe_detail,'probed_at',probed_at
      )) FROM (SELECT * FROM project_infra_bindings WHERE project_id=? ORDER BY
        CASE category WHEN 'database' THEN 0 WHEN 'cache' THEN 1 WHEN 'llm' THEN 2 WHEN 'storage' THEN 3 ELSE 4 END, env_key ASC)), '[]')),
      'taskPool', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'room',room,'employee_id',employee_id,'member_id',member_id,'role_id',role_id,
        'assignee_name',assignee_name,'priority',priority,'lane',lane,'kind',kind,'title',title,'repo_id',repo_id,'ref_id',ref_id,
        'state',state,'route_reason',route_reason,'result_summary',result_summary,'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT id,project_id,room,employee_id,member_id,role_id,assignee_name,priority,lane,kind,title,repo_id,ref_id,state,route_reason,result_summary,created_at,updated_at
        FROM role_task_pool WHERE project_id=? ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, priority ASC, rowid DESC LIMIT 40)), '[]')),
      'taskPoolActive', json(COALESCE((SELECT json_group_array(json_object(
        'employee_id',employee_id,'member_id',member_id,'state',state
      )) FROM (SELECT employee_id,member_id,state FROM role_task_pool WHERE project_id=? AND state IN ('running','queued'))), '[]')),
      'archProfileRow', json((SELECT json_object(
        'scale_tier',scale_tier,'qps_hint',qps_hint,'deploy_mode',deploy_mode,'specialists',specialists,
        'arch_choices_json',arch_choices_json,'adr_summary',adr_summary,'updated_at',updated_at
      ) FROM project_architecture_profiles WHERE project_id=? LIMIT 1)),
      'refBlueprint', (SELECT blueprint_json FROM project_reference_blueprints WHERE project_id=? LIMIT 1),
      'confirmedFacts', (SELECT confirmed_facts_json FROM prd_clarifications WHERE project_id=? AND state='confirmed' ORDER BY updated_at DESC LIMIT 1),
      'repoTrust', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'repo_id',repo_id,'directory',directory,'trust_hash',trust_hash,
        'hooks_hash',hooks_hash,'mcp_hash',mcp_hash,'approved_by',approved_by,'status',status,'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM repo_trust WHERE project_id=? ORDER BY updated_at DESC)), '[]'))
    ) AS pkt`).get(
      projectId, projectId, projectId, projectId, projectId, projectId, projectId,
      projectId, projectId, projectId, projectId, projectId, projectId, projectId,
    ) as { pkt: string }

    // Query 4: Issues, tasks, proposals, features, artifacts, stage reviews, pipelines, capabilities, sources
    const coreRaw = this.db.prepare(`SELECT json_object(
      'issues', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'current_revision',current_revision,'project_id',project_id,'title',title,'kind',kind,'priority',priority,'origin_message_id',origin_message_id
      )) FROM (SELECT * FROM issues WHERE project_id=? ORDER BY priority, rowid DESC)), '[]')),
      'tasks', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'issue_id',issue_id,'repo_id',repo_id,'revision',revision,'generation',generation,'current_run_id',current_run_id,
        'title',title,'member_id',member_id,'milestone_id',milestone_id,'milestone_goal',milestone_goal,'stage_kind',stage_kind,'member_name',member_name
      )) FROM (SELECT t.*, m.name AS member_name FROM tasks t JOIN issues i ON i.id=t.issue_id
        LEFT JOIN members m ON m.project_id=i.project_id AND m.id=t.member_id WHERE i.project_id=? AND t.title IS NOT NULL ORDER BY t.rowid)), '[]')),
      'proposals', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'issue_id',issue_id,'ordinal',ordinal,'expected_revision',expected_revision,'digest',digest,'content',content,'status',status,'reason',reason
      )) FROM (SELECT * FROM proposals WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'features', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'issue_id',issue_id,'id',id,'title',title,'acceptance',acceptance,'status',status,'evidence',evidence,'updated_at',updated_at
      )) FROM (SELECT * FROM project_features WHERE project_id=? ORDER BY id)), '[]')),
      'artifacts', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'issue_id',issue_id,'stage_id',stage_id,'title',title,'path',path,'kind',kind,'content',content,'check_status',check_status,'check_detail',check_detail,'updated_at',updated_at
      )) FROM (SELECT * FROM project_artifacts WHERE project_id=? ORDER BY stage_id)), '[]')),
      'stageReviews', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'issue_id',issue_id,'stage_id',stage_id,'target_kind',target_kind,'target_id',target_id,
        'reviewer_role',reviewer_role,'reviewer_name',reviewer_name,'verdict',verdict,'summary',summary,'findings',findings,'created_at',created_at
      )) FROM (SELECT * FROM stage_reviews WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'pipelines', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'issue_id',issue_id,'mode',mode,'stage',stage,'max_auto_repairs',max_auto_repairs,'preview_command',preview_command,
        'gate_mode',gate_mode,'pending_gate_run_id',pending_gate_run_id,'pending_gate_stage',pending_gate_stage,'updated_at',updated_at,
        'constitution',constitution,'pause_every_stage',pause_every_stage,'permission_mode',permission_mode
      )) FROM (SELECT * FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC)), '[]')),
      'capabilities', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'code',code,'portal',portal,'dimension',dimension,'title',title,'description',description,
        'risk_level',risk_level,'ui_mode',ui_mode,'tier',tier,'source',source,'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM project_capabilities WHERE project_id=? ORDER BY
        CASE portal WHEN 'frontend' THEN 0 WHEN 'workbench' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END,
        CASE dimension WHEN 'core' THEN 0 WHEN 'input' THEN 1 WHEN 'action_modal' THEN 2 WHEN 'feedback_lifecycle' THEN 3 ELSE 4 END,
        code ASC)), '[]')),
      'sources', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'label',label,'origin',origin,'digest',digest,'status',status,'excerpt',excerpt,'body_len',body_len
      )) FROM (SELECT id,label,origin,digest,status,substr(body,1,320) AS excerpt,length(body) AS body_len FROM sources WHERE project_id=? ORDER BY rowid DESC LIMIT 50)), '[]'))
    ) AS pkt`).get(projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId) as { pkt: string }

    // Query 5: Work runs, analyses, followups, questions, attempts, notices, tool approvals, checkpoints
    const runsRaw = this.db.prepare(`SELECT json_object(
      'workRuns', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'task_id',task_id,'member_id',member_id,'status',status,'workspace',workspace,'commit_sha',commit_sha,
        'detail',detail,'created_at',created_at,'resume_commit',resume_commit,'attempt',attempt,'parent_run_id',parent_run_id,
        'auto_accept',auto_accept,'tokens_used',tokens_used,'steps_count',steps_count,'todos',todos,'quality_report',quality_report,
        'snapshot',snapshot,'runtime_mode',runtime_mode
      )) FROM (SELECT id,task_id,member_id,status,workspace,commit_sha,detail,created_at,resume_commit,attempt,parent_run_id,auto_accept,tokens_used,steps_count,todos,quality_report,snapshot,runtime_mode
        FROM work_runs WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'analyses', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'member_id',member_id,'kind',kind,'state',state,'output',output,'detail',detail,'created_at',created_at,'tokens_used',tokens_used,'steps_count',steps_count
      )) FROM (SELECT id,member_id,kind,state,output,detail,created_at,tokens_used,steps_count FROM analysis_runs WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'analysisFollowups', json(COALESCE((SELECT json_group_array(json_object(
        'parent_id',parent_id,'child_id',child_id
      )) FROM (SELECT f.parent_id,f.child_id FROM analysis_followups f JOIN analysis_runs r ON r.id=f.parent_id WHERE r.project_id=? ORDER BY f.rowid DESC LIMIT 100)), '[]')),
      'analysisQuestions', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'kind',kind,'member_id',member_id,'detail',detail
      )) FROM (SELECT r.id,r.kind,r.member_id,r.detail FROM analysis_runs r JOIN analysis_attempts a ON a.run_id=r.id
        LEFT JOIN analysis_followups f ON f.parent_id=r.id WHERE r.project_id=? AND a.outcome IN ('clarify','exhausted')
        AND f.parent_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM analysis_runs newer
          WHERE newer.project_id=r.project_id AND newer.kind=r.kind AND newer.rowid>r.rowid AND newer.state='done'
        )
        ORDER BY r.rowid DESC)), '[]')),
      'analysisAttempts', json(COALESCE((SELECT json_group_array(json_object(
        'run_id',run_id,'attempt',attempt,'prompt_digest',prompt_digest,'outcome',outcome,'detail',detail
      )) FROM (SELECT a.run_id,a.attempt,a.prompt_digest,a.outcome,a.detail FROM analysis_attempts a
        WHERE a.run_id IN (SELECT id FROM analysis_runs WHERE project_id=? ORDER BY rowid DESC LIMIT 50) ORDER BY a.run_id,a.attempt)), '[]')),
      'notices', json(COALESCE((SELECT json_group_array(json_object(
        'seq',seq,'kind',kind,'body',body,'run_id',run_id
      )) FROM (SELECT rr.seq,rr.kind,rr.body,rr.run_id FROM run_records rr JOIN work_runs r ON r.id=rr.run_id
        WHERE r.project_id=? AND rr.seq>COALESCE((SELECT cursor FROM read_cursors WHERE project_id=?), 0) AND rr.kind NOT IN ('output','error')
        ORDER BY rr.seq DESC LIMIT 30)), '[]')),
      'toolApprovals', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'run_id',run_id,'step',step,'tool_name',tool_name,'args_json',args_json,
        'risk_level',risk_level,'preview_diff',preview_diff,'status',status,'decision_reason',decision_reason,'created_at',created_at,'decided_at',decided_at
      )) FROM (SELECT id,project_id,run_id,step,tool_name,args_json,risk_level,preview_diff,status,decision_reason,created_at,decided_at
        FROM tool_approvals WHERE project_id=? ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, rowid DESC LIMIT 40)), '[]')),
      'recentCheckpoints', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'run_id',run_id,'step',step,'tool_name',tool_name,'touched_path',touched_path,'summary',summary,'tree_commit',tree_commit,'created_at',created_at
      )) FROM (SELECT id,run_id,step,tool_name,touched_path,summary,tree_commit,created_at
        FROM run_checkpoints WHERE project_id=? ORDER BY rowid DESC LIMIT 30)), '[]'))
    ) AS pkt`).get(projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId) as { pkt: string }

    // Query 6: Messages, workflow sessions, prototypes, waves, legacy operational tables
    const sessRaw = this.db.prepare(`SELECT json_object(
      'messages', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'body',body,'member_id',member_id,'created_at',created_at,
        'reply_name',reply_name,'reply_model',reply_model,'reply_state',reply_state,'reply_body',reply_body,
        'reply_actions',reply_actions,'replied_at',replied_at,'reply_employee_id',reply_employee_id,
        'reply_member_id',reply_member_id,'reply_snapshot',reply_snapshot
      )) FROM (SELECT m.*,q.name reply_name,q.model reply_model,q.state reply_state,q.answer reply_body,q.actions reply_actions,q.updated_at replied_at,
        q.employee_id AS reply_employee_id,q.member_id AS reply_member_id,q.snapshot AS reply_snapshot
        FROM messages m LEFT JOIN chat_replies q ON q.message_id=m.id WHERE m.project_id=? ORDER BY m.rowid DESC LIMIT 100)), '[]')),
      'redTeamSessions', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'target_kind',target_kind,'scale_tier',scale_tier,'specialists_json',specialists_json,
        'focus',focus,'state',state,'findings_json',findings_json,'attack_summary',attack_summary,'adr_response',adr_response,
        'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM red_team_sessions WHERE project_id=? ORDER BY created_at DESC LIMIT 10)), '[]')),
      'clarificationSessions', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'issue_id',issue_id,'state',state,'analysis_summary',analysis_summary,
        'questions_json',questions_json,'answers_json',answers_json,'custom_notes',custom_notes,'confirmed_facts_json',confirmed_facts_json,
        'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM prd_clarifications WHERE project_id=? ORDER BY created_at DESC LIMIT 8)), '[]')),
      'researchSessions', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'issue_id',issue_id,'focus',focus,'state',state,'summary',summary,'report_markdown',report_markdown,
        'competitors_json',competitors_json,'gaps_json',gaps_json,'source_id',source_id,'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM product_research_sessions WHERE project_id=? ORDER BY created_at DESC LIMIT 6)), '[]')),
      'capabilityDiscoveryRuns', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'issue_id',issue_id,'focus',focus,'state',state,'added_count',added_count,'summary',summary,
        'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM capability_discovery_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 8)), '[]')),
      'archClarifications', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'issue_id',issue_id,'focus',focus,'state',state,'questions_json',questions_json,
        'master_flow_json',master_flow_json,'answers_json',answers_json,'confirmed_facts_json',confirmed_facts_json,
        'custom_notes',custom_notes,'created_at',created_at,'updated_at',updated_at
      )) FROM (SELECT * FROM arch_clarifications WHERE project_id=? ORDER BY created_at DESC, rowid DESC LIMIT 6)), '[]')),
      'designProto', json((SELECT json_object('title',title,'html',html) FROM ui_prototypes WHERE project_id=? AND theme_id != 'arch-panorama' ORDER BY rowid DESC LIMIT 1)),
      'panoPrototypes', json(COALESCE((SELECT json_group_array(json_object('id',id,'html',html))
        FROM (SELECT id,html FROM ui_prototypes WHERE project_id=? AND theme_id='arch-panorama' ORDER BY rowid DESC LIMIT 10)), '[]')),
      'projectWaves', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'issue_id',issue_id,'wave_number',wave_number,'title',title,'theme',theme,'status',status,
        'capability_codes_json',capability_codes_json,'feature_specs_json',feature_specs_json,'baseline_commit',baseline_commit,
        'released_commit',released_commit,'locked_test_files_json',locked_test_files_json,'updated_at',updated_at
      )) FROM (SELECT * FROM project_waves WHERE project_id=? ORDER BY wave_number ASC)), '[]')),
      'interrupts', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'run_id',run_id,'issue_id',issue_id,'reason',reason,'status',status
      )) FROM (SELECT * FROM interruptions WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'integrations', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'manifest',manifest,'command',command,'state',state,'output',output
      )) FROM (SELECT * FROM integration_checks WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'releases', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'digest',digest,'manifest',manifest,'destination',destination,'state',state,'receipt',receipt
      )) FROM (SELECT * FROM release_bundles WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'memory', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'id',id,'version',version,'kind',kind,'title',title,'body',body,'source_id',source_id,'author_id',author_id,'status',status
      )) FROM (SELECT * FROM memory_versions WHERE project_id=? ORDER BY id, version DESC)), '[]')),
      'trials', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'skill_id',skill_id,'version',version,'run_id',run_id,'sample',sample
      )) FROM (SELECT * FROM skill_trials WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'meetings', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'kind',kind,'trigger_id',trigger_id,'title',title,'notes',notes,'state',state
      )) FROM (SELECT * FROM meetings WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'commitments', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'id',id,'version',version,'meeting_id',meeting_id,'body',body
      )) FROM (SELECT * FROM commitments WHERE project_id=? ORDER BY id, version DESC)), '[]')),
      'scenarios', json(COALESCE((SELECT json_group_array(json_object(
        'id',id,'project_id',project_id,'commitment_id',commitment_id,'commitment_version',commitment_version,'body',body
      )) FROM (SELECT * FROM test_scenarios WHERE project_id=? ORDER BY rowid DESC)), '[]')),
      'operations', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'id',id,'title',title,'interval_hours',interval_hours,'next_due',next_due,'enabled',enabled
      )) FROM (SELECT * FROM operations_plans WHERE project_id=? ORDER BY id)), '[]')),
      'feedback', json(COALESCE((SELECT json_group_array(json_object(
        'project_id',project_id,'source',source,'external_id',external_id,'issue_id',issue_id,'version',version
      )) FROM (SELECT * FROM feedback WHERE project_id=? ORDER BY rowid DESC LIMIT 100)), '[]'))
    ) AS pkt`).get(
      projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId,
      projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId, projectId,
    ) as { pkt: string }

    const cfg = JSON.parse(cfgRaw.pkt) as {
      cursor: number
      modelConnections: Record<string, unknown>[]
      roleBindings: Record<string, unknown>[]
      executors: Record<string, unknown>[]
      roles: Record<string, unknown>[]
      members: Record<string, unknown>[]
      companyBindings: Record<string, unknown>[]
      grants: Record<string, unknown>[]
      commands: Record<string, unknown>[]
      infraBindings: Record<string, unknown>[]
      taskPool: Record<string, unknown>[]
      taskPoolActive: Record<string, unknown>[]
      archProfileRow: Record<string, unknown> | null
      refBlueprint: string | null
      confirmedFacts: string | null
      repoTrust: Record<string, unknown>[]
    }
    const core = JSON.parse(coreRaw.pkt) as {
      issues: Record<string, unknown>[]
      tasks: Record<string, unknown>[]
      proposals: Record<string, unknown>[]
      features: Record<string, unknown>[]
      artifacts: Record<string, unknown>[]
      stageReviews: Record<string, unknown>[]
      pipelines: Record<string, unknown>[]
      capabilities: Record<string, unknown>[]
      sources: Record<string, unknown>[]
    }
    const runsPkt = JSON.parse(runsRaw.pkt) as {
      workRuns: Record<string, unknown>[]
      analyses: Record<string, unknown>[]
      analysisFollowups: Record<string, unknown>[]
      analysisQuestions: Record<string, unknown>[]
      analysisAttempts: Record<string, unknown>[]
      notices: Record<string, unknown>[]
      toolApprovals: Record<string, unknown>[]
      recentCheckpoints: Record<string, unknown>[]
    }
    const sess = JSON.parse(sessRaw.pkt) as {
      messages: Record<string, unknown>[]
      redTeamSessions: Record<string, unknown>[]
      clarificationSessions: Record<string, unknown>[]
      researchSessions: Record<string, unknown>[]
      capabilityDiscoveryRuns: Record<string, unknown>[]
      archClarifications: Record<string, unknown>[]
      designProto: { title?: string; html?: string } | null
      panoPrototypes: { id: string; html: string }[]
      projectWaves: Record<string, unknown>[]
      interrupts: Record<string, unknown>[]
      integrations: Record<string, unknown>[]
      releases: Record<string, unknown>[]
      memory: Record<string, unknown>[]
      trials: Record<string, unknown>[]
      meetings: Record<string, unknown>[]
      commitments: Record<string, unknown>[]
      scenarios: Record<string, unknown>[]
      operations: Record<string, unknown>[]
      feedback: Record<string, unknown>[]
    }

    const cursor = Number(cfg.cursor ?? 0)
    const modelConnections = cfg.modelConnections.map(row => this.mapModelConnectionRow(row))
    const roleBindings = cfg.roleBindings.map(row => ({
      roleId: String(row.role_id),
      connectionId: String(row.connection_id),
      model: String(row.model),
      thinking: Boolean(row.thinking),
      toolProfile: String(row.tool_profile) as ToolProfile,
    }))
    const capabilities: CapabilityItem[] = core.capabilities.map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      code: String(r.code),
      portal: String(r.portal) as CapabilityPortal,
      dimension: String(r.dimension) as CapabilityDimension,
      title: String(r.title),
      description: String(r.description ?? ''),
      risk_level: String(r.risk_level ?? 'L0') as CapabilityRisk,
      ui_mode: String(r.ui_mode ?? 'inline') as CapabilityUiMode,
      tier: String(r.tier ?? 'v1_must') as CapabilityTier,
      source: String(r.source ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
    const v1Caps = capabilities.filter(c => c.tier === 'v1_must')

    const orderedMessages = sess.messages.reverse().map(({ reply_snapshot, ...rest }): Record<string, unknown> => ({
      ...rest,
      reply_meta: extractReplyMeta(reply_snapshot),
    }))
    const latestIssue = core.issues[0] ?? null
    const latestIssueId = latestIssue?.id ? String(latestIssue.id) : null
    const firstMsgBody = orderedMessages[0]?.body ? String(orderedMessages[0].body) : undefined

    const architectureProfile: ProjectArchitectureProfile = cfg.archProfileRow
      ? (() => {
          const row = cfg.archProfileRow
          let specialists: SpecialistDef[] = []
          try {
            const parsed = JSON.parse(String(row.specialists || '[]'))
            if (Array.isArray(parsed)) specialists = parsed as SpecialistDef[]
          } catch { /* ignore */ }
          let archChoices: Record<string, string> = {}
          try {
            const parsedChoices = JSON.parse(String(row.arch_choices_json || '{}'))
            if (parsedChoices && typeof parsedChoices === 'object' && !Array.isArray(parsedChoices)) archChoices = parsedChoices as Record<string, string>
          } catch { /* ignore */ }
          return {
            projectId,
            scaleTier: (row.scale_tier === 'mvp' || row.scale_tier === 'enterprise' ? row.scale_tier : 'growth') as ScaleTier,
            qpsHint: String(row.qps_hint ?? ''),
            deployMode: (row.deploy_mode === 'self_hosted' || row.deploy_mode === 'hybrid' ? row.deploy_mode : 'saas') as DeployMode,
            specialists,
            archChoices,
            adrSummary: String(row.adr_summary ?? ''),
            updatedAt: row.updated_at ? String(row.updated_at) : null,
            autoComposed: false,
          }
        })()
      : (() => {
          const capText = v1Caps.map(c => `${c.portal} ${c.dimension} ${c.risk_level} ${c.title} ${c.description}`).join(' ')
          const hintText = [project.name, latestIssue?.title, firstMsgBody, capText].filter(Boolean).join(' ')
          const scaleTier: ScaleTier = /百万|企业|私有化|高并发|多活|商业级/.test(hintText) ? 'enterprise'
            : /mvp|demo|轻量|验证|最小/.test(hintText) ? 'mvp' : 'growth'
          return {
            projectId,
            scaleTier,
            qpsHint: SCALE_TIER_META[scaleTier].qpsDefault,
            deployMode: (/私有化/.test(hintText) ? 'hybrid' : 'saas') as DeployMode,
            specialists: composeSpecialistsForGoal(hintText, scaleTier, v1Caps.length >= 10 ? 6 : 5),
            archChoices: {},
            adrSummary: '',
            updatedAt: null,
            autoComposed: true,
          }
        })()

    const productSpecialists = composeProductSpecialistsForGoal(
      [project.name, latestIssue?.title, firstMsgBody].filter(Boolean).join('\n'),
    )

    const redTeamSessions = sess.redTeamSessions.map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      target_kind: String(r.target_kind),
      scale_tier: String(r.scale_tier),
      specialists: (() => { try { return JSON.parse(String(r.specialists_json || '[]')) } catch { return [] } })() as SpecialistDef[],
      focus: String(r.focus ?? ''),
      state: String(r.state),
      findings: (() => { try { return JSON.parse(String(r.findings_json || '[]')) } catch { return [] } })(),
      attack_summary: String(r.attack_summary ?? ''),
      adr_response: String(r.adr_response ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
    const clarificationSessions = sess.clarificationSessions.map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      state: String(r.state) as 'queued' | 'running' | 'awaiting_user' | 'confirmed' | 'failed',
      analysis_summary: String(r.analysis_summary ?? ''),
      questions: (() => { try { return JSON.parse(String(r.questions_json || '[]')) } catch { return [] } })(),
      answers: (() => { try { return JSON.parse(String(r.answers_json || '{}')) } catch { return {} } })(),
      custom_notes: String(r.custom_notes ?? ''),
      confirmed_facts: ((): string[] => { try { return JSON.parse(String(r.confirmed_facts_json || '[]')) } catch { return [] } })(),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
    const researchSessions = sess.researchSessions.map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      focus: String(r.focus ?? ''),
      state: String(r.state) as 'queued' | 'running' | 'done' | 'failed',
      summary: String(r.summary ?? ''),
      report_markdown: String(r.report_markdown ?? ''),
      competitors: (() => { try { return JSON.parse(String(r.competitors_json || '[]')) } catch { return [] } })(),
      gaps: (() => { try { return JSON.parse(String(r.gaps_json || '[]')) } catch { return [] } })(),
      source_id: String(r.source_id ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
    const capabilityDiscoveryRuns = sess.capabilityDiscoveryRuns.map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      focus: String(r.focus ?? ''),
      state: String(r.state) as 'queued' | 'running' | 'done' | 'failed',
      added_count: Number(r.added_count ?? 0),
      summary: String(r.summary ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
    const archClarifications = sess.archClarifications.map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      focus: String(r.focus ?? ''),
      state: String(r.state) as 'queued' | 'running' | 'awaiting_user' | 'confirmed' | 'failed',
      questions: (() => { try { return JSON.parse(String(r.questions_json || '[]')) } catch { return [] } })(),
      master_flow: (() => { try { return JSON.parse(String(r.master_flow_json || '{}')) } catch { return {} } })(),
      answers: (() => { try { return JSON.parse(String(r.answers_json || '{}')) } catch { return {} } })(),
      confirmed_facts: ((): string[] => { try { return JSON.parse(String(r.confirmed_facts_json || '[]')) } catch { return [] } })(),
      custom_notes: String(r.custom_notes ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))

    const artifacts = core.artifacts.map(a => ({
      ...a,
      stage_id: String(a.stage_id ?? ''),
      content: String(a.content ?? ''),
      check_status: String(a.check_status ?? ''),
    }))
    const latestArtByStage = (stageId: string, issueScoped?: string | null) => {
      const candidates = artifacts.filter(a => a.stage_id === stageId && (!issueScoped || String((a as Record<string, unknown>).issue_id ?? '') === issueScoped))
      if (!candidates.length && issueScoped) {
        return artifacts.filter(a => a.stage_id === stageId).sort((x, y) => String((y as Record<string, unknown>).updated_at ?? '').localeCompare(String((x as Record<string, unknown>).updated_at ?? '')))[0]
      }
      return candidates.sort((x, y) => String((y as Record<string, unknown>).updated_at ?? '').localeCompare(String((x as Record<string, unknown>).updated_at ?? '')))[0]
    }
    const latestProposal = core.proposals.reduce<Record<string, unknown> | null>((best, p) => {
      if (!best || Number(p.ordinal ?? 0) > Number(best.ordinal ?? 0)) return p
      return best
    }, null)

    const capabilityCoverage = (() => {
      if (!capabilities.length) return null
      const prdContent = artifacts
        .filter(a => a.stage_id === '01-prd' || a.stage_id === '01-interaction-spec')
        .map(a => a.content)
      const combined = [...prdContent, String(latestProposal?.content ?? '')].join('\n')
      return computePrdCapabilityCoverage(capabilities, combined.trim() ? combined : '')
    })()

    const prdMeta = (() => {
      if (!latestProposal?.content) return { prdQuality: null, prdTraceability: null }
      try {
        const specObj = parse<Spec>(String(latestProposal.content))
        let confirmedCount = 0
        if (cfg.confirmedFacts) {
          try { confirmedCount = (JSON.parse(cfg.confirmedFacts) as unknown[]).length } catch { /* ignore */ }
        }
        const adrArt = latestArtByStage('02-adr')
        const archArt = latestArtByStage('02-architecture')
        const architectureQuality = (!adrArt?.content && !archArt?.content)
          ? undefined
          : (() => {
              let panoHtml = ''
              const pm = String(archArt?.content ?? '').match(/prototype-id:\s*([a-z0-9-]+)/i)
              if (pm?.[1]) panoHtml = String(sess.panoPrototypes.find(p => p.id === pm[1])?.html ?? '')
              const bcs = (specObj.domainModel?.boundedContexts ?? []).map(b => String(b.id ?? '')).filter(Boolean)
              return computeArchitectureQualityScore({
                adrContent: String(adrArt?.content ?? ''),
                hasPanorama: Boolean(archArt?.content && panoHtml),
                panoramaHtml: panoHtml,
                projectName: String(project.name ?? ''),
                v1Capabilities: v1Caps,
                boundedContextIds: bcs,
              })
            })()
        return {
          prdQuality: computePrdQualityScore(specObj, { confirmedFactsCount: confirmedCount }),
          prdTraceability: buildPrdTraceabilityMatrix(specObj),
          ...(architectureQuality !== undefined ? { architectureQuality } : {}),
        }
      } catch {
        return { prdQuality: null, prdTraceability: null }
      }
    })()

    const pipelines = core.pipelines.map(p => ({
      ...p,
      gate_mode: Number(p.pause_every_stage ?? 0) === 1 ? 'step_by_step' : p.gate_mode,
    }))
    const latestPipe = core.pipelines[0] ?? null
    const pipeForLatestIssue = latestIssueId
      ? (core.pipelines.find(p => String(p.issue_id) === latestIssueId) ?? null)
      : null
    const isZeroDepConst = String(pipeForLatestIssue?.constitution || 'zero-dep-node22') === 'zero-dep-node22'
    const firstRepo = repos[0]
    const issueFeats = latestIssueId
      ? core.features.filter(f => String(f.issue_id) === latestIssueId).map(r => ({
          projectId: String(r.project_id),
          issueId: String(r.issue_id),
          id: String(r.id),
          title: String(r.title),
          acceptance: String(r.acceptance),
          status: String(r.status) as 'failing' | 'passing' | 'mocked_pass' | 'partial' | 'missing',
          evidence: String(r.evidence || ''),
          updatedAt: String(r.updated_at),
        }))
      : []

    const designInputs = {
      prdMarkdown: latestArtByStage('01-prd', latestIssueId)?.content.trim() || null,
      interactionSpec: latestArtByStage('01-interaction-spec', latestIssueId)?.content.trim() || null,
      adrMarkdown: latestArtByStage('02-adr', latestIssueId)?.content.trim() || null,
      tasksMarkdown: latestArtByStage('03-tasks', latestIssueId)?.content.trim() || null,
      prototypeHtml: String(sess.designProto?.html ?? '').trim() || null,
      prototypeTitle: sess.designProto?.title ? String(sess.designProto.title) : null,
    }

    const refBlueprint: ReferenceRepoBlueprint | null = cfg.refBlueprint
      ? (() => { try { return JSON.parse(cfg.refBlueprint) as ReferenceRepoBlueprint } catch { return null } })()
      : null

    const readyFlows = archClarifications.filter(c =>
      (c.state === 'awaiting_user' || c.state === 'confirmed') &&
      c.master_flow && Array.isArray((c.master_flow as Record<string, unknown>).nodes) &&
      ((c.master_flow as Record<string, unknown>).nodes as unknown[]).length >= 3,
    )
    const latestFlow = readyFlows[0]?.master_flow ?? null
    const prevFlow = readyFlows[1]?.master_flow ?? null
    const planCacheKey = JSON.stringify([
      readyFlows[0]?.id ?? '',
      readyFlows[0]?.updated_at ?? '',
      readyFlows[1]?.id ?? '',
      v1Caps.map(c => `${c.code}:${c.tier}`).join(','),
      issueFeats.map(f => `${f.id}:${f.title.length}`).join(','),
      firstRepo?.repoId ?? 'app',
      isZeroDepConst,
      refBlueprint?.repoName ?? '',
      refBlueprint?.analyzedAt ?? '',
      designInputs.prototypeHtml?.length ?? 0,
      designInputs.interactionSpec?.length ?? 0,
      designInputs.prdMarkdown?.length ?? 0,
    ])
    let cachedPlan = this.#boardPlanCache.get(projectId)
    if (!cachedPlan || cachedPlan.key !== planCacheKey) {
      cachedPlan = {
        key: planCacheKey,
        archFlowCoverage: latestFlow ? computeArchFlowCoverage(latestFlow, v1Caps) : null,
        archFlowDiff: (latestFlow && prevFlow) ? computeArchFlowDiff(prevFlow, latestFlow) : null,
        archSlicePlan: latestFlow ? planSlicesFromArchitectureFlow(latestFlow, v1Caps, issueFeats, {
          repoId: firstRepo?.repoId || 'app',
          isZeroDep: isZeroDepConst,
        }) : null,
        verticalStoryPlan: latestFlow ? planVerticalStorySlices(latestFlow, v1Caps, issueFeats, {
          repoId: firstRepo?.repoId || 'app',
          isZeroDep: isZeroDepConst,
          prototypeHtml: designInputs.prototypeHtml,
          prototypeTitle: designInputs.prototypeTitle,
          interactionSpec: designInputs.interactionSpec,
          prdMarkdown: designInputs.prdMarkdown,
          minSubSlicesPerHeavyPortal: refBlueprint?.recommendedPlanningBudget.recommendedSubSlicesPerHeavyPortal,
          referenceBlueprintSummary: refBlueprint?.promptSummary ?? null,
        }) : null,
      }
      this.#boardPlanCache.set(projectId, cachedPlan)
    }

    const waveRoadmap = (() => {
      if (!latestIssueId) return { issueId: null, currentWave: 1, nextLaunchableWave: null, waves: [] }
      const pipeStage = pipeForLatestIssue?.stage ? String(pipeForLatestIssue.stage) : ''
      const issueWaves = sess.projectWaves.filter(w => String(w.issue_id) === latestIssueId)
      if (!issueWaves.length) {
        const latestIssueProp = core.proposals.find(p => String(p.issue_id) === latestIssueId) ?? latestProposal
        let latestSpec: Spec | null = null
        if (latestIssueProp?.content) {
          try { latestSpec = parse<Spec>(String(latestIssueProp.content)) } catch { latestSpec = null }
        }
        const defs = deriveProjectWaveDefinitions({
          projName: String(project.name || projectId),
          capabilities,
          existingFeatures: issueFeats,
          latestSpec,
          refBp: refBlueprint,
        })
        const w1Status: 'planned' | 'building' | 'released' =
          pipeStage === 'released'
            ? 'released'
            : (pipeStage && ['building', 'awaiting_design_gate', 'awaiting_milestone_gate', 'awaiting_release'].includes(pipeStage) ? 'building' : 'planned')
        const waves = defs.map(d => ({
          waveNumber: d.waveNumber,
          title: d.title,
          theme: d.theme,
          status: d.waveNumber === 1 ? w1Status : ('planned' as const),
          capabilityCodes: d.capabilityCodes,
          features: d.features,
          baselineCommit: d.waveNumber === 1 ? (firstRepo?.baselineCommit ?? '') : '',
          releasedCommit: d.waveNumber === 1 && w1Status === 'released' ? (firstRepo?.baselineCommit ?? '') : '',
          lockedTestFiles: d.waveNumber > 1 && w1Status === 'released' && firstRepo
            ? this.#collectRepoTestFilesAtCommit(firstRepo.directory, firstRepo.baselineCommit)
            : [],
        }))
        return { issueId: latestIssueId, currentWave: 1, nextLaunchableWave: w1Status === 'released' ? 2 : null, waves }
      }
      const higherActive = issueWaves.some(r => Number(r.wave_number) > 1 && String(r.status) !== 'planned')
      const waves = issueWaves.map(r => {
        const waveNum = Number(r.wave_number)
        const rawStatus = String(r.status) as 'planned' | 'building' | 'released'
        const effectiveStatus: 'planned' | 'building' | 'released' =
          (waveNum === 1 && pipeStage === 'released' && rawStatus !== 'released' && !higherActive)
            ? 'released'
            : rawStatus
        const relCommit = String(r.released_commit ?? '') || (effectiveStatus === 'released' && waveNum === 1 ? (firstRepo?.baselineCommit ?? '') : '')
        return {
          waveNumber: waveNum,
          title: String(r.title),
          theme: String(r.theme ?? ''),
          status: effectiveStatus,
          capabilityCodes: (() => { try { return JSON.parse(String(r.capability_codes_json || '[]')) as string[] } catch { return [] } })(),
          features: (() => { try { return JSON.parse(String(r.feature_specs_json || '[]')) as FeatureSpec[] } catch { return [] } })(),
          baselineCommit: String(r.baseline_commit ?? ''),
          releasedCommit: relCommit,
          lockedTestFiles: (() => { try { return JSON.parse(String(r.locked_test_files_json || '[]')) as string[] } catch { return [] } })(),
        }
      })
      const building = waves.find(w => w.status === 'building')
      const latestReleased = [...waves].reverse().find(w => w.status === 'released')
      const currentWave = building?.waveNumber ?? latestReleased?.waveNumber ?? 1
      const nextCandidate = !building && latestReleased
        ? waves.find(w => w.waveNumber === latestReleased.waveNumber + 1 && w.status === 'planned')
        : null
      return { issueId: latestIssueId, currentWave, nextLaunchableWave: nextCandidate?.waveNumber ?? null, waves }
    })()

    const usage = (() => {
      const memberNames = new Map(cfg.members.map(m => [String(m.id), String(m.name)]))
      let runTokens = 0
      let runSteps = 0
      let promptTokens = 0
      let completionTokens = 0
      let cachedInputTokens = 0
      let estimatedCostUsd = 0
      let parallelToolBatches = 0
      let parallelToolCalls = 0
      const byMemberMap = new Map<string, { memberId: string; name: string; tokens: number; steps: number; costUsd: number; runs: number }>()
      for (const rr of runsPkt.workRuns) {
        const toks = Number(rr.tokens_used ?? 0)
        const stps = Number(rr.steps_count ?? 0)
        runTokens += toks
        runSteps += stps
        let model = ''
        let callKind: LLMCallKind | undefined
        let attPrompt = 0
        let attCompletion = 0
        let attCached = 0
        let attCost: number | null = null
        try {
          const snap = JSON.parse(String(rr.snapshot || '{}')) as { model?: string; nativeConnection?: { model?: string } }
          model = String(snap.nativeConnection?.model || snap.model || '')
        } catch { /* ignore */ }
        try {
          const qr = JSON.parse(String(rr.quality_report || '{}')) as {
            llmAttestation?: Record<string, unknown>
            attestation?: Record<string, unknown>
          }
          const att = (qr?.llmAttestation ?? qr?.attestation) as {
            promptTokens?: number
            completionTokens?: number
            cachedInputTokens?: number
            estimatedCostUsd?: number
            parallelToolBatches?: number
            parallelToolCalls?: number
            returnedModel?: string
            callKind?: LLMCallKind
          } | undefined
          if (att) {
            if (att.returnedModel) model = att.returnedModel
            callKind = att.callKind
            attPrompt = Number(att.promptTokens ?? 0)
            attCompletion = Number(att.completionTokens ?? 0)
            attCached = Number(att.cachedInputTokens ?? 0)
            if (typeof att.estimatedCostUsd === 'number') attCost = att.estimatedCostUsd
            parallelToolBatches += Number(att.parallelToolBatches ?? 0)
            parallelToolCalls += Number(att.parallelToolCalls ?? 0)
          }
        } catch { /* ignore */ }
        const effPrompt = attPrompt || Math.round(toks * 0.78)
        const effCompletion = attCompletion || Math.max(0, toks - effPrompt)
        promptTokens += effPrompt
        completionTokens += effCompletion
        cachedInputTokens += attCached
        const cost = attCost !== null ? attCost : estimateRunCostUsd(model, {
          promptTokens: effPrompt,
          completionTokens: effCompletion,
          cachedInputTokens: attCached,
          totalTokens: toks,
          callKind,
        })
        estimatedCostUsd += cost
        const mid = String(rr.member_id || 'unknown')
        const cur = byMemberMap.get(mid) ?? { memberId: mid, name: memberNames.get(mid) || mid, tokens: 0, steps: 0, costUsd: 0, runs: 0 }
        cur.tokens += toks
        cur.steps += stps
        cur.costUsd = Math.round((cur.costUsd + cost) * 10000) / 10000
        cur.runs += 1
        byMemberMap.set(mid, cur)
      }
      let analysisTokens = 0
      let analysisSteps = 0
      for (const ar of runsPkt.analyses) {
        analysisTokens += Number(ar.tokens_used ?? 0)
        analysisSteps += Number(ar.steps_count ?? 0)
      }
      if (analysisTokens > 0) {
        estimatedCostUsd += estimateRunCostUsd('deepseek-chat', { totalTokens: analysisTokens })
      }
      const cacheHitRate = promptTokens > 0
        ? Math.round((Math.min(promptTokens, cachedInputTokens) / promptTokens) * 1000) / 10
        : 0
      return {
        totalTokens: runTokens + analysisTokens,
        runTokens,
        analysisTokens,
        totalSteps: runSteps + analysisSteps,
        promptTokens,
        completionTokens,
        cachedInputTokens,
        cacheHitRate,
        estimatedCostUsd: Math.round(estimatedCostUsd * 10000) / 10000,
        parallelToolBatches,
        parallelToolCalls,
        byMember: [...byMemberMap.values()].sort((x, y) => y.tokens - x.tokens),
      }
    })()

    const runs = runsPkt.workRuns.slice(0, 32).map(({ snapshot: _snap, ...r }, idx) =>
      idx < 8 ? r : { ...r, quality_report: null, todos: '[]' },
    )

    const targetDir = firstRepo?.directory || project.rootDirectory || ''
    const diskMeta = this.#getDiskMeta(targetDir)

    const connectionProvenance = (() => {
      const primaryBind = roleBindings.find(b => b.roleId === 'engineering') ?? roleBindings[0]
      const primaryConn = modelConnections.find(c => c.id === primaryBind?.connectionId) ?? modelConnections[0]
      if (!primaryConn) {
        return {
          configured: false,
          callKind: 'loopback_or_mock' as const,
          isMockOrLoopback: true,
          endpointHost: '(未配置)',
          connectionName: '未配置模型连接',
          primaryModel: '',
          warning: '当前工作室尚未配置任何模型连接',
        }
      }
      const prov = classifyConnectionProvenance({
        protocol: primaryConn.protocol,
        baseUrl: primaryConn.baseUrl,
        model: primaryBind?.model || primaryConn.defaultModel,
      })
      return {
        configured: true,
        ...prov,
        connectionId: primaryConn.id,
        connectionName: primaryConn.name,
        protocol: primaryConn.protocol,
        primaryModel: primaryBind?.model || primaryConn.defaultModel,
      }
    })()

    const taskPool = (() => {
      const items = cfg.taskPool.map(r => ({
        id: String(r.id),
        projectId: r.project_id ? String(r.project_id) : null,
        room: String(r.room || ''),
        employeeId: r.employee_id ? String(r.employee_id) : null,
        memberId: r.member_id ? String(r.member_id) : null,
        roleId: String(r.role_id || ''),
        assigneeName: String(r.assignee_name || ''),
        priority: Number(r.priority ?? 1),
        lane: String(r.lane) as 'fast_chat' | 'heavy_work' | 'analysis',
        kind: String(r.kind || ''),
        title: String(r.title || ''),
        repoId: r.repo_id ? String(r.repo_id) : null,
        refId: r.ref_id ? String(r.ref_id) : null,
        state: String(r.state),
        routeReason: String(r.route_reason || ''),
        resultSummary: String(r.result_summary || ''),
        createdAt: String(r.created_at || ''),
        updatedAt: String(r.updated_at || ''),
      }))
      const byEmployee: Record<string, { running: number; queued: number }> = {}
      const byMember: Record<string, { running: number; queued: number }> = {}
      let runningCount = 0
      let queuedCount = 0
      for (const r of cfg.taskPoolActive) {
        const isRun = r.state === 'running'
        if (isRun) runningCount++
        else queuedCount++
        if (r.employee_id) {
          const ek = String(r.employee_id)
          byEmployee[ek] ??= { running: 0, queued: 0 }
          if (isRun) byEmployee[ek].running++
          else byEmployee[ek].queued++
        }
        if (r.member_id) {
          const mk = String(r.member_id)
          byMember[mk] ??= { running: 0, queued: 0 }
          if (isRun) byMember[mk].running++
          else byMember[mk].queued++
        }
      }
      return { runningCount, queuedCount, byEmployee, byMember, items }
    })()

    const infraBindings: InfraBindingContract[] = cfg.infraBindings.map(r => ({
      envKey: String(r.env_key),
      category: String(r.category) as InfraCategory,
      label: String(r.label),
      targetEngine: String(r.target_engine ?? ''),
      requiredInProd: Number(r.required_in_prod ?? 1) === 1,
      provisionMode: String(r.provision_mode ?? 'adapter_fallback') as InfraProvisionMode,
      hasSecret: Boolean(String(r.secret_ciphertext ?? '').trim()),
      maskedPreview: String(r.masked_preview ?? ''),
      probeStatus: String(r.probe_status ?? 'fallback_active') as InfraProbeStatus,
      probeDetail: String(r.probe_detail ?? ''),
      probedAt: r.probed_at ? String(r.probed_at) : null,
    }))

    const suggestedInfraSpecs: InfraRequirementSpec[] = (() => {
      const confirmedAc = archClarifications.find(c => c.state === 'confirmed')
      let archAnswers: Record<string, string> = confirmedAc?.answers && typeof confirmedAc.answers === 'object'
        ? confirmedAc.answers as Record<string, string>
        : {}
      if (!confirmedAc && cfg.archProfileRow?.arch_choices_json) {
        try {
          const parsed = JSON.parse(String(cfg.archProfileRow.arch_choices_json))
          if (parsed && typeof parsed === 'object' && ('data_storage' in parsed || 'rag_retrieval' in parsed || 'realtime_channel' in parsed)) {
            archAnswers = parsed as Record<string, string>
          }
        } catch { /* ignore */ }
      }
      const designArt = latestArtByStage('02-design')
      const hasAiSpec = Boolean(confirmedAc) && String(cfg.archProfileRow?.specialists ?? '').includes('spec-p9')
      return deriveInfraRequirementsFromArch({
        archAnswers,
        designMarkdown: confirmedAc ? String(designArt?.content ?? '') : '',
        hasAiCapability: hasAiSpec,
      })
    })()

    const infraSummary = (() => {
      const existingKeys = new Set(infraBindings.map(b => b.envKey))
      return {
        total: infraBindings.length,
        realCount: infraBindings.filter(b => b.provisionMode === 'real_url').length,
        dockerCount: infraBindings.filter(b => b.provisionMode === 'local_docker').length,
        fallbackCount: infraBindings.filter(b => b.provisionMode === 'adapter_fallback').length,
        reachableCount: infraBindings.filter(b => b.probeStatus === 'reachable').length,
        unreachableCount: infraBindings.filter(b => b.probeStatus === 'unreachable').length,
        uninitializedSuggestedCount: suggestedInfraSpecs.filter(s => !existingKeys.has(s.envKey)).length,
      }
    })()

    const rawPerm = String(latestPipe?.permission_mode ?? 'auto')
    const permissionMode: ExecutionPermissionMode = (rawPerm === 'plan' || rawPerm === 'ask' || rawPerm === 'auto') ? rawPerm : 'auto'

    return {
      project,
      repos,
      messages: orderedMessages,
      issues: core.issues,
      tasks: core.tasks,
      proposals: core.proposals.slice(0, 8),
      runs,
      features: core.features,
      artifacts,
      stageReviews: core.stageReviews.map(r => ({
        ...r,
        reviewer_role: String(r.reviewer_role ?? ''),
        findings: (() => { try { return JSON.parse(String(r.findings || '[]')) } catch { return [] } })(),
      })),
      featureSummary: {
        total: core.features.length,
        passing: core.features.filter(f => f.status === 'passing').length,
        mockedPass: core.features.filter(f => f.status === 'mocked_pass').length,
        partial: core.features.filter(f => f.status === 'partial').length,
        failing: core.features.filter(f => f.status === 'failing' || f.status === 'missing').length,
      },
      pipelines,
      architectureProfile,
      productSpecialists,
      redTeamSessions,
      clarificationSessions,
      researchSessions,
      capabilities,
      capabilityDiscoveryRuns,
      capabilityCoverage,
      sources: core.sources,
      ...prdMeta,
      primitiveCatalog: ORTHOGONAL_PRIMITIVES.map(p => ({ code: p.code, name: p.name, icon: p.icon, summary: p.summary })),
      archDecisionCatalog: ARCH_DECISION_CATALOG,
      archClarifications,
      archFlowCoverage: cachedPlan.archFlowCoverage,
      archFlowDiff: cachedPlan.archFlowDiff,
      archSlicePlan: cachedPlan.archSlicePlan,
      verticalStoryPlan: cachedPlan.verticalStoryPlan,
      referenceBlueprint: refBlueprint,
      waveRoadmap,
      usage,
      repoInstructions: diskMeta.instructions,
      modelConnections,
      roleBindings,
      connectionProvenance,
      executors: cfg.executors,
      roles: cfg.roles,
      members: cfg.members,
      companyBindings: cfg.companyBindings,
      taskPool,
      infraBindings,
      suggestedInfraSpecs,
      infraSummary,
      grants: cfg.grants,
      commands: cfg.commands,
      interrupts: sess.interrupts,
      integrations: sess.integrations,
      releases: sess.releases,
      memory: sess.memory,
      trials: sess.trials,
      meetings: sess.meetings,
      commitments: sess.commitments,
      scenarios: sess.scenarios,
      analyses: runsPkt.analyses.slice(0, 50),
      analysisFollowups: runsPkt.analysisFollowups,
      analysisQuestions: runsPkt.analysisQuestions,
      analysisAttempts: runsPkt.analysisAttempts,
      operations: sess.operations,
      feedback: sess.feedback,
      permissionMode,
      toolApprovals: runsPkt.toolApprovals,
      recentCheckpoints: runsPkt.recentCheckpoints,
      hooksCount: diskMeta.hooksCount,
      workspaceMcpServers: diskMeta.workspaceMcpServers,
      repoTrust: cfg.repoTrust.map(r => ({
        id: String(r.id),
        projectId: String(r.project_id),
        repoId: String(r.repo_id),
        directory: String(r.directory),
        trustHash: String(r.trust_hash),
        status: String(r.status),
        approvedBy: String(r.approved_by),
        updatedAt: String(r.updated_at),
      })),
      notices: runsPkt.notices,
      cursor,
    }
  }

  runDetail(projectId: string, runId: string) {
    const run = this.run(projectId,runId)
    const snapshot = parse<Snapshot>(run.snapshot)
    const records = this.db.prepare('SELECT * FROM run_records WHERE run_id=? ORDER BY seq DESC LIMIT 150').all(runId).reverse()
    const checks = this.db.prepare('SELECT * FROM test_receipts WHERE run_id=? ORDER BY rowid').all(runId)
    let diff = ''
    let diffStat = ''
    if (run.workspace && run.commit_sha && existsSync(run.workspace)) {
      try {
        diffStat = readGit(run.workspace, 'diff', '--stat', snapshot.baselineCommit, run.commit_sha)
        const rawDiff = readGit(run.workspace, 'diff', '--no-ext-diff', snapshot.baselineCommit, run.commit_sha)
        diff = rawDiff.length > 32000 ? rawDiff.slice(0, 32000) + `\n…(diff 已截断，原长 ${rawDiff.length} 字符)` : rawDiff
      } catch (err) { warnNonFatal('team-store:run-detail-git-diff', err) }
    }
    const todos = safeJsonParse<unknown[]>(run.todos, [], 'team-store:run-detail-todos')
    const qualityReport = safeJsonParse<Record<string, unknown>>(run.quality_report, {}, 'team-store:run-detail-qr')
    const checkpoints = this.listRunCheckpoints(projectId, runId)
    return { ...run, todos, qualityReport, diffStat, diff, snapshot:{ ...snapshot,sources:(snapshot.sources ?? []).map(({label,digest}) => ({label,digest})) },records,checks,checkpoints }
  }

  queued() {
    return this.db.prepare(`SELECT w.* FROM work_runs w JOIN tasks t ON t.id=w.task_id JOIN issues i ON i.id=t.issue_id
      WHERE w.status='queued'
      ORDER BY COALESCE((SELECT MIN(tp.priority) FROM role_task_pool tp WHERE tp.ref_id=w.id), i.priority) ASC, i.priority ASC, w.rowid ASC`).all() as unknown as WorkRun[]
  }

  claimPreparation(runId: string) {
    if (!this.db.prepare("SELECT 1 FROM work_runs WHERE id=? AND status='queued' LIMIT 1").get(runId)) return false
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT w.id, w.project_id, w.member_id, t.repo_id, a.employee_id,
          COALESCE(e.concurrency, m.concurrency, 1) AS capacity
        FROM work_runs w
        JOIN tasks t ON t.id=w.task_id
        JOIN members m ON m.project_id=w.project_id AND m.id=w.member_id
        LEFT JOIN company_assignments a ON a.project_id=w.project_id AND a.member_id=w.member_id
        LEFT JOIN company_employees e ON e.id=a.employee_id
        WHERE w.id=? AND w.status='queued'`).get(runId)
      if (!row) return false

      // 1) Same-repo write serialization: never run two worktree modifications on the same (project_id, repo_id) simultaneously
      const repoBusy = this.db.prepare(`SELECT 1 FROM work_runs w2 JOIN tasks t2 ON t2.id=w2.task_id
        WHERE w2.project_id=? AND t2.repo_id=? AND w2.id<>? AND w2.status IN ('preparing','running','stopping') LIMIT 1`)
        .get(row.project_id, row.repo_id, runId)
      if (repoBusy) return false

      // 2) Unified execution concurrency cap across work_runs + analysis_runs + chat_replies
      const usage = this.getActiveConcurrencyUsage(
        String(row.project_id),
        String(row.member_id),
        row.employee_id ? String(row.employee_id) : null,
      )
      if (usage.activeTotal >= Number(row.capacity ?? 1)) return false

      const ok = this.db.prepare("UPDATE work_runs SET status='preparing' WHERE id=? AND status='queued'").run(runId).changes === 1
      if (ok) this.updatePoolTaskByRef(runId, 'running')
      return ok
    })
  }

  runtimeStatus(runId: string) {
    return this.db.prepare('SELECT status FROM work_runs WHERE id=?').get(runId)?.status
  }

  setWorkspace(runId: string, workspace: string) {
    this.db.prepare('UPDATE work_runs SET workspace=? WHERE id=?').run(workspace,runId)
  }

  setRunning(
    runId: string,
    childPid: number | null,
    runtimeMode: 'in_process' | 'external' = childPid === null ? 'in_process' : 'external',
  ) {
    const changed = this.db.prepare("UPDATE work_runs SET status=CASE WHEN status='preparing' THEN 'running' ELSE status END,child_pid=?,runtime_mode=? WHERE id=?")
      .run(childPid, runtimeMode, runId)
    return changed.changes === 1
  }

  record(runId: string, kind: string, body: string) {
    this.db.prepare('INSERT INTO run_records(run_id,kind,body) VALUES (?,?,?)').run(runId,kind,body.slice(0,32000))
  }

  recordRunUsage(runId: string, tokens: number, steps: number) {
    this.db.prepare('UPDATE work_runs SET tokens_used=?, steps_count=? WHERE id=?')
      .run(Math.max(0, Math.round(tokens)), Math.max(0, Math.round(steps)), runId)
  }

  recordRunTodos(runId: string, todos: unknown[]) {
    this.db.prepare('UPDATE work_runs SET todos=? WHERE id=?')
      .run(JSON.stringify(todos.slice(0, 20)), runId)
  }

  recordQualityReport(runId: string, report: Record<string, unknown>) {
    this.db.prepare('UPDATE work_runs SET quality_report=? WHERE id=?')
      .run(JSON.stringify(report), runId)
  }

  #saveFeature(projectId: string, a: Input) {
    const issueId = a.issueId ? id(a.issueId) : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有工单')
    this.#issue(projectId, issueId)
    const featureId = id(a.id)
    const title = text(a.title, '功能标题', 140)
    const acceptance = text(a.acceptance, '验收标准', 1000)
    const status = a.status ? choice(a.status, ['failing', 'passing', 'partial', 'missing'] as const) : 'failing'
    const evidence = typeof a.evidence === 'string' ? a.evidence.slice(0, 1000) : ''
    this.db.prepare(`INSERT INTO project_features(project_id,issue_id,id,title,acceptance,status,evidence,updated_at)
      VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id,id) DO UPDATE SET title=excluded.title, acceptance=excluded.acceptance,
      status=excluded.status, evidence=excluded.evidence, updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, featureId, title, acceptance, status, evidence)
    return { issueId, id: featureId, status }
  }

  #deleteFeature(projectId: string, a: Input) {
    const issueId = a.issueId ? id(a.issueId) : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    const featureId = id(a.id)
    this.db.prepare('DELETE FROM project_features WHERE project_id=? AND issue_id=? AND id=?').run(projectId, issueId, featureId)
    return { deleted: featureId }
  }

  listFeatures(projectId: string, issueId?: string) {
    const rows = issueId
      ? this.db.prepare('SELECT * FROM project_features WHERE project_id=? AND issue_id=? ORDER BY id').all(projectId, issueId)
      : this.db.prepare('SELECT * FROM project_features WHERE project_id=? ORDER BY id').all(projectId)
    return rows.map(r => ({
      projectId: String(r.project_id),
      issueId: String(r.issue_id),
      id: String(r.id),
      title: String(r.title),
      acceptance: String(r.acceptance),
      status: String(r.status) as 'failing' | 'passing' | 'mocked_pass' | 'partial' | 'missing',
      evidence: String(r.evidence || ''),
      updatedAt: String(r.updated_at),
    }))
  }

  updateFeatureStatuses(projectId: string, issueId: string, updates: { id: string; status: 'failing' | 'passing' | 'mocked_pass' | 'partial' | 'missing'; evidence: string }[]) {
    this.transaction(() => {
      for (const u of updates) {
        this.db.prepare('UPDATE project_features SET status=?, evidence=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=? AND id=?')
          .run(u.status, u.evidence.slice(0, 1000), projectId, issueId, u.id)
      }
    })
  }

  findEvaluatorConnection(projectId: string): { memberName: string; connection: NativeConnection } | null {
    const row = this.db.prepare(`SELECT m.name, cb.role_id FROM members m
      JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
      JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      WHERE m.project_id=? AND cb.role_id IN ('qa','product')
      ORDER BY CASE cb.role_id WHEN 'qa' THEN 0 ELSE 1 END LIMIT 1`).get(projectId)
    if (!row) return null
    const conn = this.resolveNativeConnection(String(row.role_id))
    if (!conn) return null
    return { memberName: String(row.name), connection: { ...conn, toolProfile: 'qa_verify' } }
  }

  findPeerReviewerConnection(projectId: string, preferredRoles: string[] = ['qa', 'engineering', 'product']): { memberId: string; employeeId: string | null; memberName: string; roleId: string; connection: NativeConnection } | null {
    const rows = this.db.prepare(`SELECT m.id, a.employee_id, m.name, cb.role_id FROM members m
      JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
      JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
      WHERE m.project_id=?`).all(projectId)
    for (const wanted of preferredRoles) {
      const hit = rows.find(r => String(r.role_id) === wanted)
      if (!hit) continue
      const conn = this.resolveNativeConnection(wanted)
      if (!conn) continue
      return { memberId: String(hit.id), employeeId: hit.employee_id ? String(hit.employee_id) : null, memberName: String(hit.name), roleId: wanted, connection: { ...conn, toolProfile: 'readonly' } }
    }
    return null
  }

  postProjectNote(projectId: string, body: string, memberId?: string | null) {
    const clean = body.trim().slice(0, 12000)
    if (!clean) return null
    const messageId = randomUUID()
    const validMember = memberId && this.db.prepare('SELECT 1 FROM members WHERE project_id=? AND id=?').get(projectId, memberId) ? memberId : null
    this.db.prepare('INSERT INTO messages(id,project_id,body,member_id) VALUES (?,?,?,?)').run(messageId, projectId, clean, validMember)
    return { messageId }
  }

  saveStageReview(projectId: string, issueId: string, review: {
    stageId: string
    targetKind: 'proposal' | 'design' | 'qa_contract' | 'build'
    targetId: string
    reviewerRole: string
    reviewerName: string
    verdict: 'approved' | 'changes_requested' | 'commented'
    summary: string
    findings: { severity: 'high' | 'medium' | 'low'; title: string; detail: string }[]
  }) {
    const reviewId = randomUUID()
    this.db.prepare(`INSERT INTO stage_reviews(id,project_id,issue_id,stage_id,target_kind,target_id,reviewer_role,reviewer_name,verdict,summary,findings,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`)
      .run(
        reviewId, projectId, issueId, review.stageId, review.targetKind, review.targetId,
        review.reviewerRole, review.reviewerName, review.verdict,
        review.summary.slice(0, 2000), JSON.stringify((review.findings ?? []).slice(0, 12)),
      )
    // Implicit reflection learning: when a proposal peer review catches a high-severity finding, draft a suggested lesson for the Product author
    if (review.targetKind === 'proposal' && Array.isArray(review.findings)) {
      const topHigh = review.findings.find(f => f?.severity === 'high')
      if (topHigh) {
        try {
          const prodRow = this.db.prepare(`SELECT a.employee_id FROM members m
            JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
            JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
            WHERE m.project_id=? AND cb.role_id='product' LIMIT 1`).get(projectId)
          if (prodRow?.employee_id) {
            this.saveEmployeeMemory(String(prodRow.employee_id), {
              kind: 'lesson',
              title: `【评审自省】${review.reviewerName} 拦下的高危盲区：${String(topHigh.title).slice(0, 72)}`,
              body: `${String(topHigh.detail).slice(0, 800)}（来源：${review.reviewerName} 在 ${review.stageId} 阶段的高危评审发现）`,
              sourceProjectId: projectId,
              pinned: false,
              status: 'suggested',
            })
          }
        } catch (err) { warnNonFatal('team-store:sync-run-feature-ledger', err) }
      }
    }
    return { id: reviewId }
  }

  pendingProposalReviews(): { projectId: string; issueId: string; proposalId: string; content: string; ordinal: number }[] {
    const rows = this.db.prepare(`
      SELECT p.project_id, p.issue_id, p.id AS proposal_id, p.content, p.ordinal
      FROM proposals p
      JOIN project_pipelines pp ON pp.project_id=p.project_id AND pp.issue_id=p.issue_id
      WHERE p.status='pending' AND pp.mode='auto'
        AND NOT EXISTS (
          SELECT 1 FROM stage_reviews sr
          WHERE sr.project_id=p.project_id AND sr.target_kind='proposal' AND sr.target_id=p.id
        )
      ORDER BY p.rowid ASC LIMIT 3`).all()
    return rows.map(r => ({
      projectId: String(r.project_id),
      issueId: String(r.issue_id),
      proposalId: String(r.proposal_id),
      content: String(r.content),
      ordinal: Number(r.ordinal ?? 1),
    }))
  }

  getPipelineGateMode(projectId: string, issueId: string): 'fast' | 'standard' | 'milestone' | 'step_by_step' {
    const row = this.db.prepare('SELECT gate_mode, pause_every_stage FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    if (Number(row?.pause_every_stage ?? 0) === 1) return 'step_by_step'
    const raw = String(row?.gate_mode ?? 'standard')
    return raw === 'fast' || raw === 'milestone' ? raw : 'standard'
  }

  shouldPauseAtStageGate(projectId: string, issueId: string, stageKind: 'design' | 'qa_contract' | 'build', taskId: string): boolean {
    const mode = this.getPipelineGateMode(projectId, issueId)
    if (mode === 'fast') return false
    if (mode === 'step_by_step') return true
    if (stageKind === 'design') return true
    if (mode === 'milestone') {
      // Pause after non-final milestones; final milestone naturally pauses at Gate 2 (awaiting_release)
      const remaining = this.db.prepare(`
        SELECT t.id FROM tasks t WHERE t.issue_id=? AND t.title IS NOT NULL AND t.id<>?
          AND NOT EXISTS (
            SELECT 1 FROM work_runs w WHERE w.task_id=t.id AND w.status='accepted'
              AND json_extract(w.snapshot,'$.revision')=t.revision
              AND json_extract(w.snapshot,'$.generation')=t.generation
          )`).all(issueId, taskId)
      return remaining.length > 0
    }
    return false
  }

  pauseAtStageGate(run: WorkRun, stageKind: 'design' | 'qa_contract' | 'build', detail: string) {
    return this.transaction(() => {
      const snap = parse<Snapshot>(run.snapshot)
      const stageName = stageKind === 'design' ? 'awaiting_design_gate' : 'awaiting_milestone_gate'
      this.db.prepare(`UPDATE project_pipelines SET stage=?, pending_gate_run_id=?, pending_gate_stage=?, updated_at=CURRENT_TIMESTAMP
        WHERE project_id=? AND issue_id=?`)
        .run(stageName, run.id, stageKind, run.project_id, snap.issueId)
      this.db.prepare('UPDATE work_runs SET detail=? WHERE id=?').run(detail.slice(0, 1000), run.id)
      const label = stageKind === 'design'
        ? `停点 1.5 · 架构设计（${snap.milestoneId || 'docs/02-design.md'}）`
        : `里程碑阶段（${snap.milestoneId || snap.taskId} · ${snap.taskTitle}）`
      this.postProjectNote(run.project_id, `【待负责人拍板】${label}已完成自动 Check 与团队评审，请审阅产物并决定「确认通过继续」或「打回修改」。\n${detail.slice(0, 500)}`)
      return { stage: stageName, pendingGateRunId: run.id, pendingGateStage: stageKind }
    })
  }

  listStageArtifacts(projectId: string) {
    return this.db.prepare('SELECT stage_id, issue_id, title, path, kind, check_status, check_detail, updated_at FROM project_artifacts WHERE project_id=? ORDER BY stage_id').all(projectId).map(r => ({
      stage_id: String(r.stage_id ?? ''),
      issue_id: String(r.issue_id ?? ''),
      title: String(r.title ?? ''),
      path: String(r.path ?? ''),
      kind: String(r.kind ?? ''),
      check_status: String(r.check_status ?? ''),
      check_detail: String(r.check_detail ?? ''),
      updated_at: String(r.updated_at ?? ''),
    }))
  }

  saveStageArtifact(projectId: string, issueId: string, artifact: {
    stageId: string
    title: string
    path?: string
    kind?: string
    content: string
    checkStatus: 'pending' | 'passed' | 'failed'
    checkDetail?: string
  }) {
    this.db.prepare(`INSERT INTO project_artifacts(project_id,issue_id,stage_id,title,path,kind,content,check_status,check_detail,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id,stage_id) DO UPDATE SET title=excluded.title, path=excluded.path, kind=excluded.kind,
      content=excluded.content, check_status=excluded.check_status, check_detail=excluded.check_detail, updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, artifact.stageId, artifact.title, artifact.path ?? '', artifact.kind ?? 'doc',
        artifact.content.slice(0, 64000), artifact.checkStatus, (artifact.checkDetail ?? '').slice(0, 1000))
  }

  #promoteRetroSkill(projectId: string, a: Input) {
    const project = this.#project(projectId)
    if (!project.rootDirectory || !existsSync(project.rootDirectory)) throw new Error('项目尚未配置有效的本地根目录')
    const slug = id(a.slug || a.name)
    const title = text(a.title, '规范名称', 120)
    const description = text(a.description, '一句话适用场景', 300)
    const body = text(a.body, '规范正文', 16000)
    const skillDir = join(realpathSync(project.rootDirectory), '.skills', slug)
    mkdirSync(skillDir, { recursive: true })
    const filePath = join(skillDir, 'SKILL.md')
    const content = `---\nname: ${slug}\ndescription: ${description.replaceAll('\n', ' ')}\n---\n\n# ${title}\n\n${body}\n`
    writeFileSync(filePath, content, 'utf8')
    return { slug, path: filePath }
  }

  recordAnalysisUsage(analysisId: string, tokens: number, steps: number) {
    this.db.prepare('UPDATE analysis_runs SET tokens_used=tokens_used+?, steps_count=steps_count+? WHERE id=?')
      .run(Math.max(0, Math.round(tokens)), Math.max(0, Math.round(steps)), analysisId)
  }

  finishRun(run: WorkRun, result: { status: string; detail: string; commit?: string; digest?: string; checkpoint?: string }) {
    return this.transaction(() => {
      this.db.prepare('UPDATE work_runs SET status=?,detail=?,commit_sha=?,artifact_digest=?,resume_commit=?,child_pid=NULL WHERE id=?')
        .run(result.status,result.detail,result.commit ?? null,result.digest ?? null,result.checkpoint ?? null,run.id)
      this.record(run.id,result.status,result.detail)
      const poolSt = (result.status === 'ready' || result.status === 'accepted')
        ? 'done'
        : result.status === 'superseded'
        ? 'superseded'
        : result.status === 'paused'
        ? 'cancelled'
        : 'failed'
      this.updatePoolTaskByRef(run.id, poolSt, result.detail)
      this.db.prepare("UPDATE tool_approvals SET status='rejected', decision_reason='运行已结束，挂起审批自动关闭', decided_at=CURRENT_TIMESTAMP WHERE run_id=? AND status='pending'")
        .run(run.id)
    })
  }

  testReceipt(runId: string, check: Check, commit: string, code: number | null, output: string) {
    this.db.prepare('INSERT INTO test_receipts VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),runId,check.id,check.version,commit,Number(code===0),code,output)
  }

  flagUnknown(runId: string, detail: string) {
    this.transaction(() => {
      this.db.prepare("UPDATE work_runs SET status='unknown',detail=? WHERE id=?").run(detail,runId)
      this.record(runId,'unknown',detail)
      this.updatePoolTaskByRef(runId, 'failed', detail)
      this.db.prepare("UPDATE tool_approvals SET status='rejected', decision_reason='运行状态未知，挂起审批已关闭', decided_at=CURRENT_TIMESTAMP WHERE run_id=? AND status='pending'")
        .run(runId)
    })
  }

  recoverRuns() {
    this.transaction(() => {
      this.db.prepare("UPDATE integration_checks SET state='failed',output='服务重启，未取得联调完成证据。重新联调将使用新的工作区。' WHERE state='running'").run()
      this.db.prepare("UPDATE analysis_attempts SET outcome='unknown',detail='服务重启，原进程待核查' WHERE outcome='running'").run()
      this.db.prepare("UPDATE analysis_runs SET state='unknown',detail='服务重启，原分析进程待核查' WHERE state='running'").run()
      const rows = this.db.prepare("SELECT id, runtime_mode FROM work_runs WHERE status IN ('preparing','running','stopping')").all()
      for (const row of rows) {
        const runId = String(row.id)
        const mode = String(row.runtime_mode ?? 'external')
        if (mode === 'in_process') {
          const detail = '服务重启导致进程内运行中断，可重新执行或回退检查点'
          this.db.prepare("UPDATE work_runs SET status='failed', detail=?, child_pid=NULL WHERE id=?").run(detail, runId)
          this.record(runId, 'failed', detail)
          this.updatePoolTaskByRef(runId, 'failed', detail)
        } else {
          const detail = '服务重启，原进程及工作区待人工核实'
          this.db.prepare("UPDATE work_runs SET status='unknown', detail=? WHERE id=?").run(detail, runId)
          this.record(runId, 'unknown', detail)
          this.updatePoolTaskByRef(runId, 'failed', detail)
        }
      }
      this.db.prepare("UPDATE tool_approvals SET status='rejected', decision_reason='服务重启，原挂起审批已关闭', decided_at=CURRENT_TIMESTAMP WHERE status='pending'").run()
    })
  }

  reconcileRun(projectId: string, runId: string) {
    const run = this.run(projectId,runId)
    if (run.status !== 'unknown') throw new Error('运行无需人工核查')
    if (run.runtime_mode !== 'in_process' && run.child_pid) {
      try {
        process.kill(-run.child_pid,0)
        throw new Error('进程组仍然存在，保留名额')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
    const detail = '已核查进程组退出，可重新执行'
    this.transaction(() => {
      this.db.prepare("UPDATE work_runs SET status='failed',detail=?,child_pid=NULL WHERE id=?").run(detail,run.id)
      this.record(run.id,'failed',detail)
      this.updatePoolTaskByRef(run.id, 'failed', detail)
      this.db.prepare("UPDATE tool_approvals SET status='rejected', decision_reason='运行已对账结束', decided_at=CURRENT_TIMESTAMP WHERE run_id=? AND status='pending'")
        .run(run.id)
    })
    return { id:runId }
  }

  #startPipeline(projectId: string, a: Input) {
    const issueId = a.issueId ? id(a.issueId) : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有工单，请先在主聊天发送目标')
    this.#issue(projectId, issueId)
    const previewCmd = typeof a.previewCommand === 'string' ? a.previewCommand.trim().slice(0, 400) : ''
    this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,preview_command,updated_at)
      VALUES (?,?,'auto','planning',2,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id) DO UPDATE SET mode='auto',stage='planning',
      preview_command=CASE WHEN excluded.preview_command<>'' THEN excluded.preview_command ELSE project_pipelines.preview_command END,
      updated_at=CURRENT_TIMESTAMP`).run(projectId, issueId, previewCmd)
    const analysis = this.#tryAutoStartPlan(projectId, issueId)
    return { issueId, stage: 'planning', analysisId: analysis?.id ?? null }
  }

  #setPreviewCommand(projectId: string, a: Input) {
    const issueId = a.issueId ? id(a.issueId) : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有工单')
    const previewCmd = typeof a.previewCommand === 'string' ? a.previewCommand.trim().slice(0, 400) : ''
    this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,preview_command,updated_at)
      VALUES (?,?,'auto','planning',2,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id) DO UPDATE SET preview_command=excluded.preview_command, updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, previewCmd)
    return { issueId, previewCommand: previewCmd }
  }

  #approveAndDispatch(projectId: string, a: Input) {
    const proposalId = id(a.id)
    const proposal = this.db.prepare('SELECT * FROM proposals WHERE project_id=? AND id=?').get(projectId, proposalId)
    if (!proposal) throw new Error('找不到待审方案')
    const issueId = String(proposal.issue_id)

    // Apply owner's Gate 1 clarification answers, defaultInclusion toggles, competitor capability picks, & gateMode
    const selectedInclusions = Array.isArray(a.selectedInclusions) ? new Set(a.selectedInclusions.map(String)) : null
    const selectedCompetitorCaps = Array.isArray(a.selectedCompetitorCaps) ? new Set(a.selectedCompetitorCaps.map(String)) : null
    const clarificationAnswers = (a.clarificationAnswers && typeof a.clarificationAnswers === 'object' && !Array.isArray(a.clarificationAnswers))
      ? a.clarificationAnswers as Record<string, string> : null
    const existingPipe = this.db.prepare('SELECT gate_mode, pause_every_stage FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const gateMode = a.gateMode
      ? choice(a.gateMode, ['fast', 'standard', 'milestone', 'step_by_step'] as const)
      : (Number(existingPipe?.pause_every_stage ?? 0) === 1
          ? 'step_by_step'
          : (existingPipe?.gate_mode ? String(existingPipe.gate_mode) as 'fast' | 'standard' | 'milestone' : 'standard'))

    let effectiveProposalId = proposalId
    let effectiveDigest = String(a.digest ?? proposal.digest)

    const origSpec = parse<Spec>(proposal.content)
    let specMutated = false
    const notes: string[] = []
    if (selectedInclusions && origSpec.defaultInclusions?.length) {
      const kept = origSpec.defaultInclusions.filter(i => selectedInclusions.has(i.id))
      const dropped = origSpec.defaultInclusions.filter(i => !selectedInclusions.has(i.id))
      origSpec.defaultInclusions = origSpec.defaultInclusions.map(i => ({ ...i, checked: selectedInclusions.has(i.id) }))
      if (kept.length) notes.push(`已确认保留默认基线：${kept.map(i => i.title).join('、')}`)
      if (dropped.length) {
        notes.push(`负责人明确排除：${dropped.map(i => i.title).join('、')}`)
        for (const d of dropped) {
          this.db.prepare('DELETE FROM project_features WHERE project_id=? AND issue_id=? AND id=?').run(projectId, issueId, d.id)
        }
      }
      specMutated = true
    }
    if (selectedCompetitorCaps && origSpec.competitorBenchmark?.length) {
      const adopted: CompetitorCapability[] = []
      const deferred: CompetitorCapability[] = []
      const extraAdopted: CompetitorCapability[] = []
      origSpec.competitorBenchmark = origSpec.competitorBenchmark.map(c => {
        const picked = selectedCompetitorCaps.has(c.id)
        if (picked) {
          adopted.push(c)
          if (c.recommendation !== 'must') extraAdopted.push(c)
        } else {
          deferred.push(c)
        }
        return { ...c, checked: picked }
      })
      if (adopted.length) notes.push(`竞品对标已勾选纳入 V1：${adopted.map(c => `${c.id} ${c.capability}`).join('、')}`)
      if (deferred.length) notes.push(`竞品对标暂缓项：${deferred.map(c => c.capability).join('、')}`)
      // Auto-promote newly adopted optional/defer competitor capabilities into project_features so build & QA MUST deliver them!
      if (extraAdopted.length) {
        origSpec.features = [...(origSpec.features ?? [])]
        for (const c of extraAdopted) {
          const featId = `F-${c.id}`
          if (!origSpec.features.some(f => f.id === featId)) {
            const acceptance = `当用户使用【${c.capability}】时，系统必须按方案「${c.ourApproach}」提供完整可用交互与可验证状态反馈。`
            origSpec.features.push({ id: featId, module: '竞品自选增配能力', priority: 'P1', title: c.capability, acceptance })
            this.db.prepare(`INSERT INTO project_features(project_id,issue_id,id,title,acceptance,status,evidence,updated_at)
              VALUES (?,?,?,?,?,'failing','',CURRENT_TIMESTAMP)
              ON CONFLICT(project_id,issue_id,id) DO UPDATE SET title=excluded.title, acceptance=excluded.acceptance, updated_at=CURRENT_TIMESTAMP`)
              .run(projectId, issueId, featId, c.capability, acceptance)
          }
        }
      }
      specMutated = true
    }
    if (clarificationAnswers && origSpec.clarifications?.length) {
      origSpec.clarifications = origSpec.clarifications.map(q => {
        const ans = clarificationAnswers[q.id] ?? q.recommended ?? q.options[0]?.value
        const opt = q.options.find(o => o.value === ans)
        if (opt) notes.push(`路线确认 · ${q.question} → ${opt.label}`)
        return { ...q, answer: ans }
      })
      specMutated = true
    }

    // Standard / Milestone mode: guarantee a dedicated Stage 2 architecture design milestone before build on non-trivial projects
    const hasDesignMilestone = Boolean(origSpec.milestones?.some(m => m.stageKind === 'design'))
    const isComplexProject = (origSpec.milestones?.length ?? 0) >= 2 || (origSpec.features?.length ?? 0) >= 4
    if (gateMode !== 'fast' && !hasDesignMilestone && isComplexProject && origSpec.rules.length) {
      const defaultRepoId = origSpec.rules[0].repoId
      const designMilestone = {
        id: 'M0',
        title: '架构设计与接口契约',
        stageKind: 'design' as const,
        repoId: defaultRepoId,
        artifactPath: 'docs/02-design.md',
        goal: '基于已批准 PRD、默认基线与并发/技术栈拍板决议，编写 docs/02-design.md（涵盖模块边界、核心数据表与状态机、主要 API 契约、权限与并发防超卖/异常处理策略），供团队评审与负责人拍板后再进入编码实现。',
      }
      origSpec.milestones = [designMilestone, ...(origSpec.milestones ?? [])]
      const paths = origSpec.rules[0].paths
      if (!paths.some(p => p === 'docs' || p === 'docs/**' || p === '.' || p === '*' || p === '**')) {
        origSpec.rules[0].paths = [...paths, 'docs']
      }
      notes.push(`停点模式 · 已启用「${gateMode === 'milestone' ? '里程碑全审' : '严谨模式（3 停点）'}」，已自动前置 M0 架构设计评审停点（docs/02-design.md）`)
      specMutated = true
    }

    if (specMutated) {
      if (notes.length) {
        origSpec.description = `${origSpec.description}\n\n【停点 1 负责人拍板决议】\n${notes.map(n => `- ${n}`).join('\n')}`
      }
      const updatedJson = JSON.stringify(origSpec)
      effectiveDigest = sha(updatedJson)
      this.db.prepare('UPDATE proposals SET content=?, digest=? WHERE id=?').run(updatedJson, effectiveDigest, proposalId)
      const pipeC = this.db.prepare('SELECT constitution FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
      const cTitle = pipeC ? resolveConstitution(String(pipeC.constitution ?? '')).title : undefined
      this.saveStageArtifact(projectId, issueId, {
        stageId: '01-prd',
        title: 'Stage 1 · 需求基线与范围定义 (PRD)',
        path: 'docs/01-prd.md',
        kind: 'prd',
        content: renderStructuredPrdMarkdown(origSpec, Number(proposal.ordinal ?? 1), { statusLabel: '已批准', constitutionTitle: cTitle }),
        checkStatus: 'passed',
        checkDetail: '停点 1 负责人已拍板确认范围与澄清选项',
      })
    }

    const decided = this.#decideSpec(projectId, { id: effectiveProposalId, digest: effectiveDigest, approve: true })
    const issue = this.#issue(projectId, issueId)
    const spec = this.#approvedSpec(issueId, Number(issue.current_revision))
    const dbGateMode = gateMode === 'step_by_step' ? 'milestone' : gateMode
    const pauseEveryStage = gateMode === 'step_by_step' ? 1 : 0
    this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,gate_mode,pause_every_stage,pending_gate_run_id,pending_gate_stage,updated_at)
      VALUES (?,?,'auto','building',2,?,?,NULL,NULL,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id) DO UPDATE SET mode='auto',stage='building',gate_mode=excluded.gate_mode,pause_every_stage=excluded.pause_every_stage,pending_gate_run_id=NULL,pending_gate_stage=NULL,updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, dbGateMode, pauseEveryStage)

    const createdTasks: string[] = []
    let previousTaskId: string | null = null

    if (spec.milestones?.length) {
      // Multi-Milestone sequential task chain (supports single-repo M1->M2->M3->M4 and multi-repo!)
      const defaultRepoId = spec.rules[0].repoId
      for (const m of spec.milestones) {
        const targetRepo = m.repoId && spec.rules.some(r => r.repoId === m.repoId) ? m.repoId : defaultRepoId
        const existing = this.db.prepare('SELECT id FROM tasks WHERE issue_id=? AND milestone_id=? ORDER BY rowid DESC LIMIT 1')
          .get(issueId, m.id)
        let taskId: string
        if (existing) {
          taskId = String(existing.id)
        } else {
          const created = this.#addTask(projectId, {
            issueId,
            repoId: targetRepo,
            title: `${m.id} · ${m.title}`,
            milestoneId: m.id,
            milestoneGoal: m.goal,
            stageKind: m.stageKind ?? 'build',
            dependencies: previousTaskId ? [previousTaskId] : [],
          })
          taskId = created.id
          createdTasks.push(taskId)
        }
        previousTaskId = taskId
      }
    } else {
      for (const rule of spec.rules) {
        const existing = this.db.prepare('SELECT id FROM tasks WHERE issue_id=? AND repo_id=? AND title IS NOT NULL ORDER BY rowid DESC LIMIT 1')
          .get(issueId, rule.repoId)
        let taskId: string
        if (existing) {
          taskId = String(existing.id)
        } else {
          const created = this.#addTask(projectId, {
            issueId,
            repoId: rule.repoId,
            title: `${String(issue.title ?? '实现')} · ${rule.repoId}`,
            dependencies: previousTaskId ? [previousTaskId] : [],
          })
          taskId = created.id
          createdTasks.push(taskId)
        }
        previousTaskId = taskId
      }
    }

    const scheduledRuns: string[] = []
    const issueTasks = this.db.prepare('SELECT id FROM tasks WHERE issue_id=? AND title IS NOT NULL ORDER BY rowid').all(issueId)
    for (const row of issueTasks) {
      const taskId = String(row.id)
      const activeOrDone = this.db.prepare(`SELECT 1 FROM work_runs WHERE task_id=? AND status IN ('queued','preparing','running','ready','accepted')`).get(taskId)
      if (activeOrDone) continue
      try {
        const scheduled = this.#scheduleRun(projectId, { taskId, autoAccept: true })
        scheduledRuns.push(scheduled.id)
      } catch {
        // Downstream milestones wait automatically until their upstream milestone finishes & commits.
      }
    }
    return { ...decided, createdTasks, scheduledRuns, stage: 'building', gateMode }
  }

  #launchBuildPipeline(projectId: string, a: Input) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    const proposal = this.db.prepare("SELECT * FROM proposals WHERE project_id=? AND issue_id=? AND status IN ('pending','approved') ORDER BY ordinal DESC LIMIT 1").get(projectId, issueId)
    if (!proposal) throw new Error('请先在 Step 2 生成产品定盘方案后再启动长程开发')

    const activeRun = this.db.prepare(`SELECT w.id FROM work_runs w JOIN tasks t ON t.id=w.task_id
      WHERE t.issue_id=? AND w.status IN ('queued','preparing','running','stopping') LIMIT 1`).get(issueId)
    if (activeRun) throw new Error('当前已有正在执行的长程开发任务，请在「🚀 长程开发与验收」页查看实时进度')

    // Optional strict anti-mock guard: block launching when bound to a loopback/mock test server
    if (a.disallowMock === true) {
      const conns = this.listModelConnections()
      const binds = this.listRoleModelBindings()
      for (const roleId of ['engineering', 'qa'] as const) {
        const bind = binds.find(b => b.roleId === roleId)
        const conn = conns.find(c => c.id === bind?.connectionId) ?? conns[0]
        if (!conn) throw new Error(`角色 ${roleId} 尚未配置真实大模型连接，已按「禁止 Mock」策略拦截`)
        const prov = classifyConnectionProvenance({
          protocol: conn.protocol,
          baseUrl: conn.baseUrl,
          model: bind?.model || conn.defaultModel,
        })
        if (prov.isMockOrLoopback) {
          throw new Error(`检测到角色 ${roleId} 绑定了本地回环 / Mock 测试端点（${prov.endpointHost} · ${bind?.model || conn.defaultModel}），已按「禁止 Mock 强制真实调用」策略拦截！请绑定真实远端模型网关后再启动。`)
        }
      }
    }

    const pipeRow = this.db.prepare('SELECT constitution, preview_command, gate_mode, pause_every_stage FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const defaultGate = Number(pipeRow?.pause_every_stage ?? 0) === 1 ? 'step_by_step' : (pipeRow?.gate_mode ?? 'fast')
    const gateMode = choice(a.gateMode ?? defaultGate, ['fast', 'standard', 'milestone', 'step_by_step'] as const)
    const proposalId = String(proposal.id)
    const origSpec = parse<Spec>(String(proposal.content))
    const repos = this.listRepositories(projectId)
    const boundRepo = repos.find(r => r.repoId === (origSpec.rules?.[0]?.repoId)) ?? repos[0]
    const detectedStack = detectProjectStack(boundRepo?.directory)
    const rawConstitution = String(pipeRow?.constitution || '').trim()
    const constitutionId = rawConstitution || detectedStack.constitutionId
    const isZeroDep = constitutionId === 'zero-dep-node22'

    if (!origSpec.rules?.length && repos.length) {
      origSpec.rules = [{
        repoId: repos[0].repoId,
        baseline: repos[0].baselineCommit,
        paths: detectedStack.recommendedWritablePaths,
        anchors: [],
        checks: [],
      }]
    }
    if (!origSpec.rules?.length) throw new Error('项目尚未绑定本地 Git 工程仓库')

    // Ensure primary rule baseline & writable paths cover M1 (docs), M2 (test), M3 (src/public), and detected brownfield dirs
    const primaryRule = origSpec.rules[0]
    const resolvedRepo = repos.find(r => r.repoId === primaryRule.repoId) ?? boundRepo
    if (resolvedRepo) {
      primaryRule.repoId = resolvedRepo.repoId
      primaryRule.baseline = resolvedRepo.baselineCommit
    }
    const repoStack = resolvedRepo ? detectProjectStack(resolvedRepo.directory) : detectedStack
    const pathSet = new Set([...(primaryRule.paths ?? []), ...repoStack.recommendedWritablePaths])
    primaryRule.paths = [...pathSet]

    // Upgrade placeholder verify command: keep real brownfield stack runners (npm test/pytest/go/cargo),
    // and upgrade blank scaffolds to cumulative slice runner when appropriate.
    const latestVerify = this.db.prepare("SELECT version, executable, args FROM repo_commands WHERE project_id=? AND repo_id=? AND id='verify' ORDER BY version DESC LIMIT 1")
      .get(projectId, primaryRule.repoId)
    const verifyArgsStr = String(latestVerify?.args || '')
    const isPlaceholderVerify = !latestVerify ||
      verifyArgsStr.includes('process.exit(0)') ||
      verifyArgsStr.includes('readFileSync("package.json"')
    if (repoStack.isBrownfield && repoStack.verifyCommand && !isZeroDep) {
      if (isPlaceholderVerify) {
        const savedCmd = this.#saveCommand(projectId, {
          repoId: primaryRule.repoId,
          id: 'verify',
          executable: repoStack.verifyCommand.executable,
          args: repoStack.verifyCommand.args,
          directory: '.',
          timeout: 120000,
        })
        primaryRule.checks = [{ repoId: primaryRule.repoId, id: 'verify', version: savedCmd.version }]
      } else if (!primaryRule.checks?.length && latestVerify?.version) {
        primaryRule.checks = [{ repoId: primaryRule.repoId, id: 'verify', version: Number(latestVerify.version) }]
      }
    } else {
      const needsSliceVerifyUpgrade = isPlaceholderVerify ||
        !verifyArgsStr.includes('HARNESS_CUMULATIVE_TESTS') ||
        !verifyArgsStr.includes('--test-concurrency=1')
      if (needsSliceVerifyUpgrade) {
        const runnerScript = [
          "const fs = require('node:fs');",
          "const cp = require('node:child_process');",
          "if (fs.existsSync('test')) {",
          "  const want = (process.env.HARNESS_CUMULATIVE_TESTS || '').split(',').map(s => s.trim()).filter(Boolean);",
          "  let files = want.filter(f => fs.existsSync(f));",
          "  if (!files.length) {",
          "    const all = fs.readdirSync('test').filter(f => /\\.(mjs|js|ts)$/.test(f)).sort().map(f => 'test/' + f);",
          "    const ord = Number(process.env.HARNESS_SLICE_ORDER || 0);",
          "    const sliced = ord > 0 ? all.filter(f => { const m = f.match(/slice-0*(\\d+)/i); return m && Number(m[1]) <= ord; }) : [];",
          "    files = sliced.length ? sliced : all;",
          "  }",
          "  if (files.length) cp.execFileSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit' });",
          "}",
        ].join(' ')
        const savedCmd = this.#saveCommand(projectId, {
          repoId: primaryRule.repoId,
          id: 'verify',
          executable: process.execPath,
          args: ['-e', runnerScript],
          directory: '.',
          timeout: 60000,
        })
        primaryRule.checks = [{ repoId: primaryRule.repoId, id: 'verify', version: savedCmd.version }]
      }
    }

    // Choose slicing mode: default 'vertical_story' (DSH / Spec-Kit benchmark) when Step 3 masterFlow exists, 'arch_topology' when explicitly requested, or 'compact' fallback
    const featsList = this.listFeatures(projectId, issueId)
    const allFeatureIds = featsList.map(f => f.id)
    const effectiveFeatureIds = allFeatureIds.length ? allFeatureIds : (origSpec.features ?? []).map(f => f.id)
    const readyArchFlow = this.listArchClarifications(projectId).find(c =>
      (c.state === 'confirmed' || c.state === 'awaiting_user') &&
      c.master_flow && Array.isArray((c.master_flow as Record<string, unknown>).nodes) &&
      ((c.master_flow as Record<string, unknown>).nodes as unknown[]).length >= 3
    )?.master_flow ?? null
    const v1Caps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
    const designInputs = this.getProjectDesignInputs(projectId, issueId)
    const effectiveFeatsForPlan = featsList.length ? featsList : (origSpec.features ?? [])

    const requestedMode = typeof a.sliceMode === 'string' ? a.sliceMode : ''
    const wantVertical = requestedMode === 'vertical_story' || (!requestedMode && a.compactBuild !== true && Boolean(readyArchFlow))
    const wantArchTopo = requestedMode === 'arch_topology'

    const refBlueprint = this.getReferenceBlueprint(projectId)
    const explicitDeep = a.deepSubSlicing === true ? true : (a.deepSubSlicing === false ? false : undefined)
    const verticalPlan = (wantVertical && readyArchFlow)
      ? planVerticalStorySlices(readyArchFlow, v1Caps, effectiveFeatsForPlan, {
          repoId: primaryRule.repoId,
          isZeroDep,
          prototypeHtml: designInputs.prototypeHtml,
          prototypeTitle: designInputs.prototypeTitle,
          interactionSpec: designInputs.interactionSpec,
          prdMarkdown: designInputs.prdMarkdown,
          deepSubSlicing: explicitDeep,
          minSubSlicesPerHeavyPortal: refBlueprint?.recommendedPlanningBudget.recommendedSubSlicesPerHeavyPortal,
          referenceBlueprintSummary: refBlueprint?.promptSummary ?? null,
        })
      : null

    const topoPlan = (!verticalPlan && wantArchTopo && readyArchFlow)
      ? planSlicesFromArchitectureFlow(readyArchFlow, v1Caps, effectiveFeatsForPlan, {
          repoId: primaryRule.repoId,
          isZeroDep,
        })
      : null

    let appliedSliceMode: 'vertical_story' | 'arch_topology' | 'compact' | 'custom' = 'custom'
    if (verticalPlan) {
      origSpec.milestones = verticalPlan.milestones
      appliedSliceMode = 'vertical_story'
      this.saveStageArtifact(projectId, issueId, {
        stageId: '03-tasks',
        title: `Stage 3.5 · 全栈垂直用户故事实施计划书 (docs/03-tasks.md)`,
        path: 'docs/03-tasks.md',
        kind: 'design',
        content: verticalPlan.tasksMarkdown,
        checkStatus: 'passed',
        checkDetail: `已按 Spec-Kit / DSH 范式拆解为 1 个底座壳层 + ${Math.max(0, verticalPlan.totalSlices - 1)} 个垂直故事切片`,
      })
      this.materializeDesignSpecsRepo(projectId, issueId)
    } else if (topoPlan) {
      origSpec.milestones = topoPlan.milestones
      appliedSliceMode = 'arch_topology'
    } else if (a.compactBuild !== false || a.sliceMode === 'compact') {
      appliedSliceMode = 'compact'
      origSpec.milestones = [
        {
          id: 'M1',
          title: '架构与精确 HTTP 接口契约设计',
          stageKind: 'design',
          repoId: primaryRule.repoId,
          artifactPath: 'docs/02-design.md',
          qaPolicy: 'peer_review',
          qaPolicyLabel: '👥 架构契约结构 Check + 跨角色同行评审',
          goal: isZeroDep
            ? '基于已定盘 PRD 与架构决议，编写 docs/02-design.md，精确冻结零依赖 Node.js 22 全栈实现契约（涵盖：架构与模块边界、node:sqlite 核心表结构与状态流转、精确 HTTP JSON 路由/请求响应字段/状态码、GET /api/health 返回 200 {ok:true}、写接口幂等与鉴权策略、以及 src/server.mjs 监听 process.env.PORT + process.env.HARNESS_TEST_DATA_DIR 并托管 public/index.html 的启动约定）。'
            : '基于已定盘 PRD 与架构决议，编写 docs/02-design.md（涵盖架构与模块边界、数据模型与状态流转、精确接口契约与并发/权限策略）。',
          featureIds: [],
        },
        {
          id: 'M2',
          title: '独立 QA 自动化验收测试契约（锁定只读）',
          stageKind: 'qa_contract',
          repoId: primaryRule.repoId,
          qaPolicy: 'sliced_contract_lock',
          qaPolicyLabel: '🔒 独立 QA 预埋自动化契约测试并 SHA-256 锁定只读',
          goal: '先阅读 M1 落盘的 docs/02-design.md 与原子验收条款，仅在 test/qa-contract.test.mjs 中编写零外部依赖的 node:test 自动化契约测试（自动 spawn 拉起 node src/server.mjs 并分配随机空闲 PORT 与临时 HARNESS_TEST_DATA_DIR，轮询 /api/health 后逐条核验核心 HTTP 接口、持久化、幂等防重、异常/鉴权状态码及静态首页可达性，结束时干净终止子进程）。严禁创建 src/ 或 public/ 文件；本阶段测试文件将在 M3 被物理锁定为 readOnlyAnchors 只读锚点。',
          featureIds: [],
        },
        {
          id: 'M3',
          title: '全栈业务实现、锁定测试通关与真浏览器交付',
          stageKind: 'build',
          repoId: primaryRule.repoId,
          qaPolicy: 'full_cdp_and_cold_qa',
          qaPolicyLabel: '🌐 锁定测试 + Anti-Stub + Chrome CDP + 冷启动独立 QA',
          goal: isZeroDep
            ? '严格阅读并对齐 docs/02-design.md 与锁定的只读测试 test/qa-contract.test.mjs（严禁修改测试文件），基于 Node.js 22 原生 node:http + node:sqlite 实现 src/server.mjs 与完整多视图可交互前端 public/index.html（克制工业蓝 #2563EB 风格，严禁 window.alert/confirm/prompt、TODO 或外网失效资源）。完成后运行 run_check 确保锁定契约测试 100% 通过并交由外环 Anti-Stub、Chrome CDP 真浏览器冒烟与冷启动独立 QA 验收。'
            : '严格对齐 docs/02-design.md 与锁定只读 QA 测试实现完整后端与前端交互，跑通全部登记验收命令与外环门禁。',
          featureIds: effectiveFeatureIds,
        },
      ]
    }

    // Persist updated spec & approve if needed
    const updatedJson = JSON.stringify(origSpec)
    const newDigest = sha(updatedJson)
    this.db.prepare('UPDATE proposals SET content=?, digest=? WHERE id=?').run(updatedJson, newDigest, proposalId)

    if (String(proposal.status) === 'pending') {
      this.#decideSpec(projectId, { id: proposalId, digest: newDigest, approve: true })
    } else {
      const curIssue = this.#issue(projectId, issueId)
      const curRev = Number(curIssue.current_revision)
      this.db.prepare('UPDATE specs SET digest=? WHERE issue_id=? AND revision=?').run(newDigest, issueId, curRev)
      // Fence any old finished/failed runs by bumping task generation, and retire obsolete milestone titles when switching slice modes
      const activeMsIds = new Set((origSpec.milestones ?? []).map(m => m.id))
      if (a.restart === true) {
        this.db.prepare("UPDATE work_runs SET status='superseded' WHERE task_id IN (SELECT id FROM tasks WHERE issue_id=?)").run(issueId)
        this.db.prepare('UPDATE tasks SET generation = generation + 1, revision = ?, current_run_id = NULL WHERE issue_id = ?').run(curRev, issueId)
        for (const oldT of this.db.prepare('SELECT id, milestone_id FROM tasks WHERE issue_id=? AND title IS NOT NULL').all(issueId)) {
          if (oldT.milestone_id && !activeMsIds.has(String(oldT.milestone_id))) {
            this.db.prepare('UPDATE tasks SET title = NULL WHERE id = ?').run(oldT.id)
          }
        }
      }
    }

    const dbGateMode = gateMode === 'step_by_step' ? 'milestone' : gateMode
    const pauseEveryStage = gateMode === 'step_by_step' ? 1 : 0
    this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,preview_command,gate_mode,pause_every_stage,pending_gate_run_id,pending_gate_stage,constitution,updated_at)
      VALUES (?,?,'auto','building',2,?,?,?,NULL,NULL,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id) DO UPDATE SET mode='auto',stage='building',preview_command=excluded.preview_command,gate_mode=excluded.gate_mode,pause_every_stage=excluded.pause_every_stage,pending_gate_run_id=NULL,pending_gate_stage=NULL,updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, String(pipeRow?.preview_command || '').trim() || repoStack.previewCommand || (isZeroDep ? 'if [ -f src/server.mjs ]; then node src/server.mjs; elif [ -f src/server.ts ]; then node src/server.ts; else node src/server.js; fi' : ''), dbGateMode, pauseEveryStage, constitutionId)

    const issueAfter = this.#issue(projectId, issueId)
    const approvedSpec = this.#approvedSpec(issueId, Number(issueAfter.current_revision))
    const createdTasks: string[] = []
    let previousTaskId: string | null = null
    for (const m of (approvedSpec.milestones ?? [])) {
      const targetRepo = m.repoId && approvedSpec.rules.some(r => r.repoId === m.repoId) ? m.repoId : primaryRule.repoId
      const existing = this.db.prepare('SELECT id FROM tasks WHERE issue_id=? AND milestone_id=? ORDER BY rowid DESC LIMIT 1')
        .get(issueId, m.id)
      let taskId: string
      if (existing) {
        taskId = String(existing.id)
        this.db.prepare('UPDATE tasks SET title=?, milestone_goal=?, stage_kind=? WHERE id=?')
          .run(`${m.id} · ${m.title}`, m.goal, m.stageKind ?? 'build', taskId)
        this.db.prepare('DELETE FROM task_dependencies WHERE task_id=?').run(taskId)
        if (previousTaskId) this.db.prepare('INSERT INTO task_dependencies VALUES (?,?)').run(taskId, previousTaskId)
      } else {
        const created = this.#addTask(projectId, {
          issueId,
          repoId: targetRepo,
          title: `${m.id} · ${m.title}`,
          milestoneId: m.id,
          milestoneGoal: m.goal,
          stageKind: m.stageKind ?? 'build',
          dependencies: previousTaskId ? [previousTaskId] : [],
        })
        taskId = created.id
        createdTasks.push(taskId)
      }
      previousTaskId = taskId
    }

    const scheduledRuns: string[] = []
    const issueTasks = this.db.prepare('SELECT id FROM tasks WHERE issue_id=? AND title IS NOT NULL ORDER BY rowid').all(issueId)
    for (const row of issueTasks) {
      const taskId = String(row.id)
      const activeOrDone = this.db.prepare(`SELECT 1 FROM work_runs WHERE task_id=? AND status IN ('queued','preparing','running','ready','accepted')`).get(taskId)
      if (activeOrDone) continue
      try {
        const scheduled = this.#scheduleRun(projectId, { taskId, autoAccept: true })
        scheduledRuns.push(scheduled.id)
      } catch {
        // Downstream milestones wait automatically until their upstream dependency finishes & commits.
      }
    }

    // Synchronize Wave 1 status -> building when starting Wave 1 pipeline
    this.ensureWaveRowsInitialized(projectId, issueId)
    const buildingHigherWave = this.db.prepare("SELECT wave_number FROM project_waves WHERE project_id=? AND issue_id=? AND wave_number>1 AND status IN ('building','released') LIMIT 1").get(projectId, issueId)
    if (!buildingHigherWave) {
      this.db.prepare("UPDATE project_waves SET status='building', baseline_commit=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=? AND wave_number=1")
        .run(primaryRule.baseline, projectId, issueId)
    }

    this.postProjectNote(
      projectId,
      appliedSliceMode === 'vertical_story'
        ? `🚀 **已按全栈垂直用户故事 + 自适应子切片（Planning Engine 2.0）启动长程开发流水线**：共 **${issueTasks.length} 个阶段**（\`M1 四维深度契约\` → \`M2 独立 QA 对抗性锁卷 (${verticalPlan?.totalSlices ?? 4} 套)\` → \`S1..S${verticalPlan?.totalSlices ?? 4} 垂直与模块化子切片交付\`）。`
        : appliedSliceMode === 'arch_topology'
        ? `🚀 **已按 Step 3 架构图拓扑自动拆解并启动长程开发流水线**：共 **${issueTasks.length} 个阶段**（\`M1 分片接口契约\` → \`M2 独立 QA 预埋 ${topoPlan?.totalSlices ?? 3} 套只读测试卷\` → \`S1..S${topoPlan?.totalSlices ?? 3} 自底向上架构切片 + 前缀累进回归 + 终局 Chrome CDP & 冷启动独立 QA\`）。`
        : `🚀 **已启动紧凑长程多里程碑开发流水线**：\`M1 架构接口契约\` → \`M2 独立只读 QA 契约\` → \`M3 全栈编码 + Anti-Stub + Chrome CDP + 冷启动独立 QA\`（共 ${issueTasks.length} 个阶段）。`,
    )
    return { issueId, sliceMode: appliedSliceMode, createdTasks, scheduledRuns, stage: 'building', gateMode }
  }

  #reviseProposal(projectId: string, a: Input) {
    const proposalId = id(a.id)
    const proposal = this.db.prepare('SELECT * FROM proposals WHERE project_id=? AND id=?').get(projectId, proposalId)
    if (!proposal) throw new Error('找不到待审方案')
    if (proposal.status !== 'pending') throw new Error('只有待确认状态的方案可以发起修订')
    const issueId = String(proposal.issue_id)
    const includePeerReviews = a.includePeerReviews !== false
    const ownerFeedback = typeof a.feedback === 'string' ? a.feedback.trim().slice(0, 4000) : ''

    const peerRows = includePeerReviews
      ? this.db.prepare("SELECT reviewer_name, reviewer_role, verdict, summary, findings FROM stage_reviews WHERE project_id=? AND target_kind='proposal' AND target_id=? ORDER BY rowid DESC")
        .all(projectId, proposalId)
      : []
    const peerReviews = peerRows.map(r => ({
      reviewerName: String(r.reviewer_name),
      reviewerRole: String(r.reviewer_role),
      verdict: String(r.verdict),
      summary: String(r.summary),
      findings: (() => { try { return JSON.parse(String(r.findings || '[]')) } catch { return [] } })(),
    }))
    if (!ownerFeedback && !peerReviews.length) {
      throw new Error('请填写修改意见，或先等待跨角色同行评审完成后再发起方案修订')
    }

    const planner = this.db.prepare(`SELECT m.id, m.name FROM members m
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN executors e ON e.project_id=r.project_id AND e.id=r.executor_id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
      LEFT JOIN role_model_bindings rb ON rb.role_id=cb.role_id
      WHERE m.project_id=? AND (rb.connection_id IS NOT NULL OR e.version<>'')
      ORDER BY CASE cb.role_id WHEN 'product' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END, m.rowid LIMIT 1`).get(projectId)
    if (!planner) throw new Error('项目没有可用的产品/规划成员来修订方案')

    const prevOrdinal = Number(proposal.ordinal ?? 1)
    const nextOrdinal = prevOrdinal + 1
    this.db.prepare("UPDATE proposals SET status='rejected', reason=? WHERE id=?")
      .run(`负责人要求基于评审意见继续打磨修订（进入提案 v${nextOrdinal}）`, proposalId)
    this.db.prepare(`UPDATE project_pipelines SET stage='planning', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=?`)
      .run(projectId, issueId)

    const findingsCount = peerReviews.reduce((acc, r) => acc + (Array.isArray(r.findings) ? r.findings.length : 0), 0)
    const prodReviewArt = this.db.prepare("SELECT content FROM project_artifacts WHERE project_id=? AND stage_id='01-product-review' ORDER BY updated_at DESC LIMIT 1").get(projectId)
    const adrArt = this.db.prepare("SELECT content FROM project_artifacts WHERE project_id=? AND stage_id='02-adr' ORDER BY updated_at DESC LIMIT 1").get(projectId)
    const revisionContext = {
      previousOrdinal: prevOrdinal,
      targetOrdinal: nextOrdinal,
      instruction: `你正在基于上一版待审方案（提案 v${prevOrdinal}）修订产出升级版方案（提案 v${nextOrdinal}）。请采用战略 DDD 脊柱（必填 domainModel：统一语言 + 子域分级 + 限界上下文地图 + 轻量事件风暴主链，且每条 feature 标注所属 context），逐条吸收 Gate 1 产品专家团范围砍刀、Gate 2 ADR 结论、跨角色同行评审风险与负责人补充意见，输出完整的新版 JSON 方案并在 revisionDelta 中逐条说明变更点。`,
      ownerFeedback: ownerFeedback || '（无额外文字补充，请重点吸收下方全部产品专家范围砍刀、架构 ADR 与同行评审意见）',
      peerReviews,
      ...(prodReviewArt?.content ? { productAdvisoryDecision: String(prodReviewArt.content).slice(0, 4500) } : {}),
      ...(adrArt?.content ? { architectureAdrExcerpt: String(adrArt.content).slice(0, 3000) } : {}),
      previousProposalExcerpt: String(proposal.content).slice(0, 9000),
    }

    const summaryBits: string[] = []
    if (peerReviews.length) summaryBits.push(`吸收 ${peerReviews.map(r => r.reviewerName).join('、')} 的 ${findingsCount} 条评审建议`)
    if (ownerFeedback) summaryBits.push(`负责人意见：${ownerFeedback.slice(0, 300)}`)
    this.postProjectNote(projectId, `🔄 **继续打磨方案（Keep Planning）**：已将提案 v${prevOrdinal} 退回给 **${String(planner.name)}** 修订 **提案 v${nextOrdinal}**（${summaryBits.join('；')}）。`)

    const asked = this.#ask(projectId, {
      kind: 'plan',
      memberId: String(planner.id),
      issueId,
      revisionContext,
    })
    return { revisedFrom: proposalId, analysisId: asked.id, nextOrdinal, includedReviewCount: peerReviews.length, findingsCount }
  }

  #savePrdChoices(projectId: string, a: Input) {
    this.#project(projectId)
    const propRow = a.proposalId
      ? this.db.prepare('SELECT id, issue_id, ordinal, content, status FROM proposals WHERE project_id=? AND id=?').get(projectId, id(a.proposalId))
      : this.db.prepare('SELECT id, issue_id, ordinal, content, status FROM proposals WHERE project_id=? ORDER BY ordinal DESC LIMIT 1').get(projectId)
    if (!propRow) throw new Error('找不到可更新的 PRD 提案')
    const proposalId = String(propRow.id)
    const issueId = String(propRow.issue_id)
    const ordinal = Number(propRow.ordinal ?? 1)
    const spec = parse<Spec>(String(propRow.content))
    const answers = a.answers && typeof a.answers === 'object' && !Array.isArray(a.answers)
      ? a.answers as Record<string, unknown>
      : {}

    let syncedScale: ScaleTier | undefined
    let syncedQpsHint: string | undefined
    let syncedDeploy: DeployMode | undefined
    const updatedClarifications = (spec.clarifications ?? []).map(q => {
      const rawPick = answers[q.id]
      if (typeof rawPick !== 'string' || !rawPick.trim()) return q
      const pick = rawPick.trim().slice(0, 120)
      const opt = (q.options ?? []).find(o => o.value === pick)
      const lowVal = pick.toLowerCase()
      const lowQ = `${q.id} ${q.kind ?? ''} ${q.question}`.toLowerCase()
      if (q.kind === 'scale' || /scale|qps|使用量|规模|并发|量级/.test(lowQ)) {
        if (lowVal === 'mvp' || /mvp|轻量|首版|≤50/.test(`${lowVal} ${opt?.label ?? ''}`.toLowerCase())) {
          syncedScale = 'mvp'
          syncedQpsHint = opt?.label || SCALE_TIER_META.mvp.qpsDefault
        } else if (lowVal === 'enterprise' || /enterprise|高并发|企业级|1,?000\+/.test(`${lowVal} ${opt?.label ?? ''}`.toLowerCase())) {
          syncedScale = 'enterprise'
          syncedQpsHint = opt?.label || SCALE_TIER_META.enterprise.qpsDefault
        } else if (lowVal === 'growth' || /growth|成长|商用|500/.test(`${lowVal} ${opt?.label ?? ''}`.toLowerCase())) {
          syncedScale = 'growth'
          syncedQpsHint = opt?.label || SCALE_TIER_META.growth.qpsDefault
        }
      }
      if (q.kind === 'deploy' || /deploy|部署|私有化/.test(lowQ)) {
        if (lowVal === 'self_hosted' || /私有化独立/.test(`${lowVal} ${opt?.label ?? ''}`)) syncedDeploy = 'self_hosted'
        else if (lowVal === 'hybrid' || /双形态|混合/.test(`${lowVal} ${opt?.label ?? ''}`)) syncedDeploy = 'hybrid'
        else if (lowVal === 'saas' || /saas/.test(`${lowVal} ${opt?.label ?? ''}`.toLowerCase())) syncedDeploy = 'saas'
      }
      return { ...q, answer: pick }
    })

    const nextAssumptions = Array.isArray(a.assumptions)
      ? a.assumptions.map(x => String(x ?? '').trim().slice(0, 320)).filter(Boolean).slice(0, 14)
      : undefined
    const nextBusinessContext = spec.businessContext && nextAssumptions
      ? { ...spec.businessContext, assumptions: nextAssumptions }
      : spec.businessContext
    const nextSpec: Spec = {
      ...spec,
      ...(nextBusinessContext ? { businessContext: nextBusinessContext } : {}),
      clarifications: updatedClarifications,
    }
    const serialized = JSON.stringify(nextSpec)
    const digest = sha(serialized)
    this.db.prepare('UPDATE proposals SET content=?, digest=? WHERE id=?').run(serialized, digest, proposalId)

    const prevPropRow = this.db.prepare('SELECT content FROM proposals WHERE issue_id=? AND ordinal<? ORDER BY ordinal DESC LIMIT 1').get(issueId, ordinal)
    const prevSpec = prevPropRow?.content ? (() => { try { return parse<Spec>(String(prevPropRow.content)) } catch { return null } })() : null
    const pipeRow = this.db.prepare('SELECT constitution FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const constObj = resolveConstitution(pipeRow?.constitution ? String(pipeRow.constitution) : null)
    const prdMd = renderStructuredPrdMarkdown(nextSpec, ordinal, {
      prevSpec,
      statusLabel: String(propRow.status) === 'approved' ? '已批准' : '待负责人确认',
      constitutionTitle: constObj.title,
    })
    this.saveStageArtifact(projectId, issueId, {
      stageId: '01-prd',
      title: 'Stage 1 · 需求基线与范围定义 (PRD)',
      path: 'docs/01-prd.md',
      kind: 'prd',
      content: prdMd,
      checkStatus: 'passed',
      checkDetail: `提案 v${ordinal} 已同步负责人拍板选择${syncedScale ? `（规模定标：${syncedScale.toUpperCase()}）` : ''}`,
    })

    if (syncedScale || syncedDeploy) {
      const curProf = this.getProjectArchitectureProfile(projectId)
      this.#setArchitectureProfile(projectId, {
        scaleTier: syncedScale ?? curProf.scaleTier,
        qpsHint: syncedQpsHint ?? curProf.qpsHint,
        deployMode: syncedDeploy ?? curProf.deployMode,
        specialists: curProf.specialists,
      })
    }

    let revised: unknown = null
    if (a.reviseNow === true) {
      const choiceLines = updatedClarifications.filter(q => q.answer).map(q => {
        const opt = (q.options ?? []).find(o => o.value === q.answer)
        return `- ${q.question} → **${opt?.label || q.answer}**`
      })
      const assumpLines = (nextAssumptions ?? []).filter(x => /^\[已确认\]|^\[已修正\]/.test(x)).map(x => `- ${x}`)
      const extraNote = typeof a.customNotes === 'string' && a.customNotes.trim() ? `\n补充说明：${a.customNotes.trim().slice(0, 600)}` : ''
      const fb = [
        '负责人已完成 PRD 内关键分叉拍板与业务假设核对，请定向修订受影响的限界上下文、EARS 条款与规模口径：',
        ...choiceLines,
        ...assumpLines,
        extraNote,
      ].filter(Boolean).join('\n')
      revised = this.#reviseProposal(projectId, { id: proposalId, includePeerReviews: true, feedback: fb })
    }

    return {
      proposalId,
      digest,
      syncedScale: syncedScale ?? null,
      syncedDeploy: syncedDeploy ?? null,
      answeredCount: updatedClarifications.filter(q => Boolean(q.answer)).length,
      revised,
    }
  }

  #runProductResearch(projectId: string, a: Input) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    this.#issue(projectId, issueId)
    const active = this.db.prepare("SELECT id FROM product_research_sessions WHERE project_id=? AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('当前项目正在执行行业与竞品调研，请稍候片刻')
    const focus = typeof a.focus === 'string' ? a.focus.trim().slice(0, 500) : ''
    const key = randomUUID()
    this.db.prepare("INSERT INTO product_research_sessions(id,project_id,issue_id,focus,state) VALUES (?,?,?,?,'queued')")
      .run(key, projectId, issueId, focus)
    return { id: key, projectId, issueId, state: 'queued' }
  }

  listProductResearchSessions(projectId: string) {
    return this.db.prepare('SELECT * FROM product_research_sessions WHERE project_id=? ORDER BY created_at DESC LIMIT 6').all(projectId).map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      focus: String(r.focus ?? ''),
      state: String(r.state) as 'queued' | 'running' | 'done' | 'failed',
      summary: String(r.summary ?? ''),
      report_markdown: String(r.report_markdown ?? ''),
      competitors: (() => { try { return JSON.parse(String(r.competitors_json || '[]')) } catch { return [] } })(),
      gaps: (() => { try { return JSON.parse(String(r.gaps_json || '[]')) } catch { return [] } })(),
      source_id: String(r.source_id ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
  }

  recoverProductResearchSessions() {
    this.db.exec("UPDATE product_research_sessions SET state='failed', summary='服务重启中断了行业竞品调研，请重新发起。', updated_at=CURRENT_TIMESTAMP WHERE state='running'")
  }

  claimProductResearchSession() {
    if (!this.db.prepare("SELECT 1 FROM product_research_sessions WHERE state='queued' LIMIT 1").get()) return null
    return this.transaction(() => {
      const row = this.db.prepare("SELECT * FROM product_research_sessions WHERE state='queued' ORDER BY rowid ASC LIMIT 1").get()
      if (!row) return null
      const projectId = String(row.project_id)
      const prodMember = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id
        FROM members m
        JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        WHERE m.project_id=? AND cb.role_id IN ('product','pm','engineering')
        ORDER BY CASE cb.role_id WHEN 'product' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END LIMIT 1`).get(projectId)
      const conn = this.resolveNativeConnection('product') ?? this.resolveNativeConnection('pm') ?? this.resolveNativeConnection('engineering')
      if (!conn) {
        this.db.prepare("UPDATE product_research_sessions SET state='failed', summary='目标岗位未绑定模型连接', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
        return null
      }
      this.db.prepare("UPDATE product_research_sessions SET state='running', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
      const issue = this.db.prepare('SELECT id, title FROM issues WHERE id=?').get(row.issue_id)
      const firstMsg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
      const existingSources = this.db.prepare("SELECT label, origin, substr(body,1,2000) AS body FROM sources WHERE project_id=? AND status='model' ORDER BY rowid DESC LIMIT 4").all(projectId)
      const empId = prodMember?.employee_id ? String(prodMember.employee_id) : null
      return {
        id: String(row.id),
        projectId,
        issueId: String(row.issue_id),
        issueGoal: [issue?.title, firstMsg?.body].filter(Boolean).join('\n'),
        focus: String(row.focus ?? ''),
        existingSourcesBlock: existingSources.length
          ? existingSources.map((s, i) => `### 已有资料 ${i + 1}：${String(s.label)}\n${String(s.body)}`).join('\n\n')
          : '',
        prodMemberId: prodMember?.id ? String(prodMember.id) : null,
        prodMemberName: prodMember?.name ? String(prodMember.name) : 'Maya',
        prodEmployeeId: empId,
        prodPersonaBlock: this.renderEmployeePersonaPrompt(empId),
        connection: { ...conn, thinking: false, toolProfile: 'readonly' as const },
      }
    })
  }

  finishProductResearchSession(sessionId: string, res: {
    ok: boolean
    summary: string
    reportMarkdown: string
    competitors: { name: string; positioning: string; pricingModel: string; strengths: string; weaknesses: string; opportunity: string }[]
    gaps: string[]
    capabilities?: RawCapabilityInput[]
  }) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM product_research_sessions WHERE id=?').get(sessionId)
      if (!row) return null
      const projectId = String(row.project_id)
      const issueId = String(row.issue_id)
      let sourceId = ''
      if (res.ok && res.reportMarkdown.trim()) {
        // Save as 00-research artifact AND auto-authorize into project sources so Gate 0 & PRD absorb it
        const body = res.reportMarkdown.trim().slice(0, 120000)
        this.saveStageArtifact(projectId, issueId, {
          stageId: '00-research',
          kind: 'prd',
          title: 'Stage 0 · 行业与竞品调研简报',
          path: 'docs/00-research.md',
          content: body,
          checkStatus: 'passed',
          checkDetail: `${(res.competitors ?? []).length} 个竞品对标 · ${(res.gaps ?? []).length} 项待补业务上下文`,
        })
        const origin = 'brief://research/00-research.md'
        const label = '行业与竞品调研简报（AI 自动生成）'
        const digest = sha(body)
        const existingSrc = this.db.prepare('SELECT id FROM sources WHERE project_id=? AND origin=?').get(projectId, origin)
        if (existingSrc) {
          sourceId = String(existingSrc.id)
          this.db.prepare("UPDATE sources SET label=?, digest=?, body=?, status='model' WHERE project_id=? AND id=?")
            .run(label, digest, body, projectId, sourceId)
        } else {
          sourceId = randomUUID()
          this.db.prepare("INSERT INTO sources(id,project_id,label,origin,digest,body,status) VALUES (?,?,?,?,?,?,'model')")
            .run(sourceId, projectId, label, origin, digest, body)
        }
      }
      let addedCaps = 0
      if (res.ok && Array.isArray(res.capabilities) && res.capabilities.length) {
        addedCaps = this.upsertCapabilities(projectId, res.capabilities).addedCount
      }
      this.db.prepare(`UPDATE product_research_sessions
        SET state=?, summary=?, report_markdown=?, competitors_json=?, gaps_json=?, source_id=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=?`)
        .run(
          res.ok ? 'done' : 'failed',
          res.summary.slice(0, 2000),
          res.reportMarkdown.slice(0, 120000),
          JSON.stringify(res.competitors ?? []),
          JSON.stringify(res.gaps ?? []),
          sourceId,
          sessionId,
        )
      return { projectId, issueId, sourceId, addedCaps }
    })
  }

  listCapabilities(projectId: string): CapabilityItem[] {
    return this.db.prepare(`SELECT * FROM project_capabilities WHERE project_id=?
      ORDER BY CASE portal WHEN 'frontend' THEN 0 WHEN 'workbench' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END,
               CASE dimension WHEN 'core' THEN 0 WHEN 'input' THEN 1 WHEN 'action_modal' THEN 2 WHEN 'feedback_lifecycle' THEN 3 ELSE 4 END,
               code ASC`).all(projectId).map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      code: String(r.code),
      portal: String(r.portal) as CapabilityPortal,
      dimension: String(r.dimension) as CapabilityDimension,
      title: String(r.title),
      description: String(r.description ?? ''),
      risk_level: String(r.risk_level ?? 'L0') as CapabilityRisk,
      ui_mode: String(r.ui_mode ?? 'inline') as CapabilityUiMode,
      tier: String(r.tier ?? 'v1_must') as CapabilityTier,
      source: String(r.source ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
  }

  upsertCapabilities(projectId: string, items: RawCapabilityInput[]) {
    const validPortals = new Set(['frontend', 'workbench', 'admin', 'platform'])
    const validDims = new Set(['core', 'input', 'action_modal', 'feedback_lifecycle', 'edge_governance'])
    const validRisks = new Set(['L0', 'L1', 'L2'])
    const validModes = new Set(['inline', 'drawer', 'modal', 'page'])
    const validTiers = new Set(['v1_must', 'v1_nice', 'v2', 'cut'])
    const existing = this.listCapabilities(projectId)
    const seen = new Set(existing.map(c => normalizeCapText(c.title)))
    let maxOrd = existing.reduce((mx, c) => {
      const m = c.code.match(/CAP-(\d+)/i)
      return m ? Math.max(mx, Number(m[1])) : mx
    }, 0)
    let addedCount = 0
    const inserted: CapabilityItem[] = []
    for (const raw of items) {
      const title = String(raw?.title ?? '').trim().slice(0, 120)
      if (!title) continue
      const norm = normalizeCapText(title)
      if (!norm || seen.has(norm)) continue
      seen.add(norm)
      maxOrd += 1
      const idVal = randomUUID()
      const code = `CAP-${String(maxOrd).padStart(2, '0')}`
      const portal = (validPortals.has(String(raw.portal)) ? String(raw.portal) : 'frontend') as CapabilityPortal
      const dimension = (validDims.has(String(raw.dimension)) ? String(raw.dimension) : 'core') as CapabilityDimension
      const riskLevel = (validRisks.has(String(raw.riskLevel)) ? String(raw.riskLevel) : (dimension === 'action_modal' ? 'L2' : 'L0')) as CapabilityRisk
      const uiMode = (validModes.has(String(raw.uiMode)) ? String(raw.uiMode) : (dimension === 'action_modal' ? 'modal' : portal === 'admin' ? 'page' : 'inline')) as CapabilityUiMode
      const tier = (validTiers.has(String(raw.tier)) ? String(raw.tier) : 'v1_must') as CapabilityTier
      const description = String(raw.description ?? '').trim().slice(0, 400)
      const source = String(raw.source ?? '5D 能力发现').trim().slice(0, 120)
      this.db.prepare(`INSERT INTO project_capabilities(id,project_id,code,portal,dimension,title,description,risk_level,ui_mode,tier,source)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(idVal, projectId, code, portal, dimension, title, description, riskLevel, uiMode, tier, source)
      addedCount += 1
      inserted.push({ id: idVal, project_id: projectId, code, portal, dimension, title, description, risk_level: riskLevel, ui_mode: uiMode, tier, source, created_at: '', updated_at: '' })
    }
    return { addedCount, totalCount: existing.length + addedCount, inserted }
  }

  #discoverCapabilities(projectId: string, a: Input) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    this.#issue(projectId, issueId)
    const active = this.db.prepare("SELECT id FROM capability_discovery_runs WHERE project_id=? AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('正在执行五维功能全景发现/深挖，请稍候片刻')
    const focus = typeof a.focus === 'string' ? a.focus.trim().slice(0, 400) : ''
    const key = randomUUID()
    this.db.prepare("INSERT INTO capability_discovery_runs(id,project_id,issue_id,focus,state) VALUES (?,?,?,?,'queued')")
      .run(key, projectId, issueId, focus)
    return { id: key, projectId, issueId, focus, state: 'queued' }
  }

  #updateCapabilityTier(projectId: string, a: Input) {
    this.#project(projectId)
    const validTiers = new Set(['v1_must', 'v1_nice', 'v2', 'cut'])
    const updates: { id: string; tier: CapabilityTier }[] = []
    if (Array.isArray(a.updates)) {
      for (const u of a.updates) {
        if (u && typeof u === 'object') {
          const cid = String((u as Record<string, unknown>).id ?? '').trim()
          const tier = String((u as Record<string, unknown>).tier ?? '').trim()
          if (cid && validTiers.has(tier)) updates.push({ id: cid, tier: tier as CapabilityTier })
        }
      }
    } else if (a.capabilityId && a.tier && validTiers.has(String(a.tier))) {
      updates.push({ id: String(a.capabilityId), tier: String(a.tier) as CapabilityTier })
    }
    if (!updates.length) throw new Error('请指定有效的能力与分层状态')
    const stmt = this.db.prepare('UPDATE project_capabilities SET tier=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND id=?')
    for (const u of updates) stmt.run(u.tier, projectId, u.id)
    return { updatedCount: updates.length }
  }

  #addCustomCapability(projectId: string, a: Input) {
    this.#project(projectId)
    const title = String(a.title ?? '').trim().slice(0, 120)
    if (!title) throw new Error('请输入能力标题')
    const res = this.upsertCapabilities(projectId, [{
      title,
      description: String(a.description ?? '').trim().slice(0, 400),
      portal: String(a.portal ?? 'frontend'),
      dimension: String(a.dimension ?? 'action_modal'),
      riskLevel: String(a.riskLevel ?? 'L1'),
      uiMode: String(a.uiMode ?? 'modal'),
      tier: String(a.tier ?? 'v1_must'),
      source: '负责人自定义补充',
    }])
    if (res.addedCount === 0) throw new Error('清单中已存在同名能力')
    return { capability: res.inserted[0], totalCount: res.totalCount }
  }

  listCapabilityDiscoveryRuns(projectId: string) {
    return this.db.prepare('SELECT * FROM capability_discovery_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 8').all(projectId).map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      focus: String(r.focus ?? ''),
      state: String(r.state) as 'queued' | 'running' | 'done' | 'failed',
      added_count: Number(r.added_count ?? 0),
      summary: String(r.summary ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
  }

  recoverCapabilityDiscoveryRuns() {
    this.db.exec("UPDATE capability_discovery_runs SET state='failed', summary='服务重启中断了能力发现任务，请重新触发。', updated_at=CURRENT_TIMESTAMP WHERE state='running'")
  }

  claimCapabilityDiscoveryRun() {
    if (!this.db.prepare("SELECT 1 FROM capability_discovery_runs WHERE state='queued' LIMIT 1").get()) return null
    return this.transaction(() => {
      const row = this.db.prepare("SELECT * FROM capability_discovery_runs WHERE state='queued' ORDER BY rowid ASC LIMIT 1").get()
      if (!row) return null
      const projectId = String(row.project_id)
      const prodMember = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id
        FROM members m
        JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        WHERE m.project_id=? AND cb.role_id IN ('product','design','pm','engineering')
        ORDER BY CASE cb.role_id WHEN 'product' THEN 0 WHEN 'design' THEN 1 WHEN 'pm' THEN 2 ELSE 3 END LIMIT 1`).get(projectId)
      const conn = this.resolveNativeConnection('product') ?? this.resolveNativeConnection('design') ?? this.resolveNativeConnection('pm')
      if (!conn) {
        this.db.prepare("UPDATE capability_discovery_runs SET state='failed', summary='目标岗位未绑定模型连接', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
        return null
      }
      this.db.prepare("UPDATE capability_discovery_runs SET state='running', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
      const issue = this.db.prepare('SELECT id, title FROM issues WHERE id=?').get(row.issue_id)
      const firstMsg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
      const sources = this.db.prepare("SELECT label, substr(body,1,1600) AS body FROM sources WHERE project_id=? AND status='model' ORDER BY rowid DESC LIMIT 3").all(projectId)
      const existingCaps = this.listCapabilities(projectId)
      const empId = prodMember?.employee_id ? String(prodMember.employee_id) : null
      return {
        id: String(row.id),
        projectId,
        issueId: String(row.issue_id),
        issueGoal: [issue?.title, firstMsg?.body].filter(Boolean).join('\n'),
        focus: String(row.focus ?? ''),
        sourcesBlock: sources.map(s => `### ${String(s.label)}\n${String(s.body)}`).join('\n\n'),
        existingTitles: existingCaps.map(c => `${c.code} [${c.portal}/${c.dimension}] ${c.title}`),
        prodMemberId: prodMember?.id ? String(prodMember.id) : null,
        prodMemberName: prodMember?.name ? String(prodMember.name) : 'Maya',
        prodEmployeeId: empId,
        connection: { ...conn, thinking: false, toolProfile: 'readonly' as const },
      }
    })
  }

  finishCapabilityDiscoveryRun(runId: string, res: { ok: boolean; summary: string; capabilities?: RawCapabilityInput[] }) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM capability_discovery_runs WHERE id=?').get(runId)
      if (!row) return null
      const projectId = String(row.project_id)
      let addedCount = 0
      if (res.ok && Array.isArray(res.capabilities) && res.capabilities.length) {
        addedCount = this.upsertCapabilities(projectId, res.capabilities).addedCount
      }
      this.db.prepare("UPDATE capability_discovery_runs SET state=?, added_count=?, summary=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(res.ok ? 'done' : 'failed', addedCount, res.summary.slice(0, 1200), runId)
      return { projectId, addedCount }
    })
  }

  #startClarification(projectId: string, a: Input) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    this.#issue(projectId, issueId)
    const active = this.db.prepare("SELECT id FROM prd_clarifications WHERE project_id=? AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('当前项目正在生成 Gate 0 需求澄清单，请稍候片刻')
    const key = randomUUID()
    this.db.prepare(`INSERT INTO prd_clarifications(id,project_id,issue_id,state) VALUES (?,?,?,'queued')`)
      .run(key, projectId, issueId)
    return { id: key, projectId, issueId, state: 'queued' }
  }

  listClarificationSessions(projectId: string) {
    return this.db.prepare('SELECT * FROM prd_clarifications WHERE project_id=? ORDER BY created_at DESC LIMIT 8').all(projectId).map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      state: String(r.state) as 'queued' | 'running' | 'awaiting_user' | 'confirmed' | 'failed',
      analysis_summary: String(r.analysis_summary ?? ''),
      questions: (() => { try { return JSON.parse(String(r.questions_json || '[]')) } catch { return [] } })(),
      answers: (() => { try { return JSON.parse(String(r.answers_json || '{}')) } catch { return {} } })(),
      custom_notes: String(r.custom_notes ?? ''),
      confirmed_facts: ((): string[] => { try { return JSON.parse(String(r.confirmed_facts_json || '[]')) } catch { return [] } })(),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
  }

  recoverClarificationSessions() {
    this.db.exec("UPDATE prd_clarifications SET state='failed', analysis_summary='服务重启中断了需求澄清生成，请重新发起。', updated_at=CURRENT_TIMESTAMP WHERE state='running'")
  }

  claimClarificationSession() {
    if (!this.db.prepare("SELECT 1 FROM prd_clarifications WHERE state='queued' LIMIT 1").get()) return null
    return this.transaction(() => {
      const row = this.db.prepare("SELECT * FROM prd_clarifications WHERE state='queued' ORDER BY rowid ASC LIMIT 1").get()
      if (!row) return null
      const projectId = String(row.project_id)
      const prodMember = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id
        FROM members m
        JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        WHERE m.project_id=? AND cb.role_id IN ('product','pm','engineering')
        ORDER BY CASE cb.role_id WHEN 'product' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END LIMIT 1`).get(projectId)
      const conn = this.resolveNativeConnection('product') ?? this.resolveNativeConnection('pm') ?? this.resolveNativeConnection('engineering')
      if (!conn) {
        this.db.prepare("UPDATE prd_clarifications SET state='failed', analysis_summary='目标岗位未绑定模型连接', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
        return null
      }
      this.db.prepare("UPDATE prd_clarifications SET state='running', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
      const issue = this.db.prepare('SELECT id, title FROM issues WHERE id=?').get(row.issue_id)
      const firstMsg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
      const empId = prodMember?.employee_id ? String(prodMember.employee_id) : null
      const modelSources = this.db.prepare("SELECT label, origin, substr(body,1,2400) AS body FROM sources WHERE project_id=? AND status='model' ORDER BY rowid DESC LIMIT 5").all(projectId)
      const sourcesBlock = modelSources.length
        ? modelSources.map((s, i) => `### 资料 ${i + 1}：${String(s.label)} (${String(s.origin)})\n${String(s.body)}`).join('\n\n')
        : ''
      return {
        id: String(row.id),
        projectId,
        issueId: String(row.issue_id),
        issueGoal: [issue?.title, firstMsg?.body].filter(Boolean).join('\n'),
        sourcesBlock,
        prodMemberId: prodMember?.id ? String(prodMember.id) : null,
        prodMemberName: prodMember?.name ? String(prodMember.name) : 'Maya',
        prodEmployeeId: empId,
        prodPersonaBlock: this.renderEmployeePersonaPrompt(empId),
        connection: { ...conn, thinking: false, toolProfile: 'readonly' as const },
      }
    })
  }

  finishClarificationGeneration(sessionId: string, res: {
    ok: boolean
    analysisSummary: string
    questions: {
      id: string
      dimension: string
      kind: 'ux_paradigm' | 'ux_density' | 'ux_trust' | 'scale' | 'deploy' | 'scope' | 'business' | 'integration' | 'policy'
      question: string
      rationale: string
      options: { value: string; label: string; impact?: string }[]
      recommended?: string
    }[]
  }) {
    this.db.prepare(`UPDATE prd_clarifications SET state=?, analysis_summary=?, questions_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(res.ok ? 'awaiting_user' : 'failed', res.analysisSummary.slice(0, 2000), JSON.stringify(res.questions ?? []), sessionId)
  }

  #submitClarification(projectId: string, a: Input) {
    this.#project(projectId)
    const row = a.id
      ? this.db.prepare('SELECT * FROM prd_clarifications WHERE project_id=? AND id=?').get(projectId, id(a.id))
      : this.db.prepare("SELECT * FROM prd_clarifications WHERE project_id=? AND state='awaiting_user' ORDER BY created_at DESC LIMIT 1").get(projectId)
    if (!row) throw new Error('找不到待确认的 Gate 0 需求澄清单')
    const questions = (() => { try { return JSON.parse(String(row.questions_json || '[]')) } catch { return [] } })() as {
      id: string; dimension?: string; kind?: string; question: string; options: { value: string; label: string; impact?: string }[]; recommended?: string
    }[]
    const useRec = a.useRecommended === true || a.useRecommended === 'on'
    const rawAnswers = a.answers && typeof a.answers === 'object' && !Array.isArray(a.answers)
      ? a.answers as Record<string, unknown>
      : {}
    const customNotes = typeof a.customNotes === 'string' ? a.customNotes.trim().slice(0, 1500) : ''

    const finalAnswers: Record<string, string> = {}
    const confirmedFacts: string[] = []
    let syncedScale: ScaleTier | undefined
    let syncedQpsHint: string | undefined
    let syncedDeploy: DeployMode | undefined

    for (const q of questions) {
      const customVal = typeof rawAnswers[`custom:${q.id}`] === 'string' ? String(rawAnswers[`custom:${q.id}`]).trim() : ''
      const pick = customVal
        || (!useRec && typeof rawAnswers[q.id] === 'string' && String(rawAnswers[q.id]).trim() ? String(rawAnswers[q.id]).trim() : '')
        || q.recommended
        || q.options?.[0]?.value
        || ''
      if (!pick) continue
      finalAnswers[q.id] = pick
      const opt = (q.options ?? []).find(o => o.value === pick)
      const label = opt ? opt.label : pick
      const dim = q.dimension ? `[${q.dimension}] ` : ''
      confirmedFacts.push(`${dim}${q.question} → ${label}`)

      const lowQ = `${q.id} ${q.kind ?? ''} ${q.question}`.toLowerCase()
      const lowAll = `${pick} ${label}`.toLowerCase()
      if (q.kind === 'scale' || /scale|使用量|规模|qps|并发/.test(lowQ)) {
        if (pick === 'mvp' || /mvp|轻量|≤50/.test(lowAll)) { syncedScale = 'mvp'; syncedQpsHint = label }
        else if (pick === 'enterprise' || /enterprise|高并发|企业级|1,?000\+/.test(lowAll)) { syncedScale = 'enterprise'; syncedQpsHint = label }
        else if (pick === 'growth' || /growth|成长|商用/.test(lowAll)) { syncedScale = 'growth'; syncedQpsHint = label }
      }
      if (q.kind === 'deploy' || /deploy|部署|私有化/.test(lowQ)) {
        if (pick === 'self_hosted' || /纯私有化|私有化独立/.test(lowAll)) syncedDeploy = 'self_hosted'
        else if (pick === 'hybrid' || /双形态|混合/.test(lowAll)) syncedDeploy = 'hybrid'
        else if (pick === 'saas' || /saas/.test(lowAll)) syncedDeploy = 'saas'
      }
    }
    if (customNotes) confirmedFacts.push(`[负责人补充] ${customNotes}`)

    this.db.prepare(`UPDATE prd_clarifications SET state='confirmed', answers_json=?, custom_notes=?, confirmed_facts_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(JSON.stringify(finalAnswers), customNotes, JSON.stringify(confirmedFacts), String(row.id))

    if (syncedScale || syncedDeploy) {
      const curProf = this.getProjectArchitectureProfile(projectId)
      this.#setArchitectureProfile(projectId, {
        scaleTier: syncedScale ?? curProf.scaleTier,
        qpsHint: syncedQpsHint ?? curProf.qpsHint,
        deployMode: syncedDeploy ?? curProf.deployMode,
        specialists: curProf.specialists,
      })
    }

    const issueId = String(row.issue_id)
    const summaryMd = confirmedFacts.map(f => `- ✅ ${f}`).join('\n')
    this.postProjectNote(projectId, `__AGENT__:clarify_done:Gate 0 需求澄清已拍板（${confirmedFacts.length} 项确认事实）\n${summaryMd}`, null)

    let nextRun: unknown = null
    if (a.startPlan !== false) {
      const existingProp = this.db.prepare('SELECT id FROM proposals WHERE project_id=? AND issue_id=? ORDER BY ordinal DESC LIMIT 1').get(projectId, issueId)
      const existingProj = this.#project(projectId)
      const clarStack = detectProjectStack(existingProj.rootDirectory)
      this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,gate_mode,constitution,updated_at)
        VALUES (?,?, 'auto', 'planning', 'standard', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(project_id,issue_id) DO UPDATE SET mode='auto', stage='planning', updated_at=CURRENT_TIMESTAMP`).run(projectId, issueId, clarStack.constitutionId)
      if (existingProp) {
        nextRun = this.#reviseProposal(projectId, {
          id: String(existingProp.id),
          includePeerReviews: true,
          feedback: `负责人已完成 Gate 0 多维需求澄清，请严格按以下确认事实重构/校准 6 层活体 PRD：\n${confirmedFacts.join('\n')}`,
        })
      } else {
        nextRun = this.#tryAutoStartPlan(projectId, issueId)
      }
    }

    return {
      id: String(row.id),
      state: 'confirmed',
      confirmedFacts,
      syncedScale: syncedScale ?? null,
      syncedDeploy: syncedDeploy ?? null,
      nextRun,
    }
  }

  #alignReviews(projectId: string, a: Input) {
    const proposalId = a.id
      ? id(a.id)
      : String(this.db.prepare("SELECT id FROM proposals WHERE project_id=? AND status='pending' ORDER BY ordinal DESC LIMIT 1").get(projectId)?.id ?? '')
    if (!proposalId) throw new Error('当前没有待确认的方案')
    const autoRevise = a.autoRevise === true || a.autoRevise === 'on'
    const res = this.enqueueReviewAlignment(projectId, proposalId, { autoRevise, force: true })
    if (!res) throw new Error('暂无可对齐的评审意见或缺少产品负责人')
    return res
  }

  enqueueReviewAlignment(projectId: string, proposalId: string, opts: { autoRevise?: boolean; force?: boolean } = {}) {
    const proposal = this.db.prepare("SELECT id, issue_id, ordinal, status FROM proposals WHERE project_id=? AND id=? AND status='pending'").get(projectId, proposalId)
    if (!proposal) return null
    const reviews = this.db.prepare("SELECT reviewer_name, reviewer_role, verdict, summary, findings FROM stage_reviews WHERE project_id=? AND target_kind='proposal' AND target_id=? ORDER BY rowid ASC")
      .all(projectId, proposalId)
    if (!reviews.length) return null
    if (!opts.force) {
      const exists = this.db.prepare("SELECT 1 FROM team_handoffs WHERE project_id=? AND proposal_id=? AND kind='review_align'").get(projectId, proposalId)
      if (exists) return null
    }
    const planner = this.findPeerReviewerConnection(projectId, ['product', 'pm'])
    if (!planner) return null
    const handoffId = randomUUID()
    const reviewerNames = [...new Set(reviews.map(r => String(r.reviewer_name)))]
    const prompt = `请针对提案 v${Number(proposal.ordinal ?? 1)}，在项目群里直接回应 ${reviewerNames.map(n => '@' + n).join('、')} 的评审意见，明确哪些高优项直接采纳进下一版、哪些做范围取舍，并把需要负责人拍板的商业问题收敛成 1–2 条简明选择题。`
    this.db.prepare(`INSERT INTO team_handoffs(id,project_id,kind,from_member_id,to_member_id,proposal_id,depth,auto_revise,prompt,status)
      VALUES (?,?,?,?,?,?,1,?,?,'queued')`)
      .run(handoffId, projectId, 'review_align', null, planner.memberId, proposalId, opts.autoRevise ? 1 : 0, prompt)
    return { handoffId, proposalId, toMemberId: planner.memberId, toMemberName: planner.memberName, autoRevise: Boolean(opts.autoRevise) }
  }

  enqueueChatHandoff(projectId: string, opts: {
    fromMemberId?: string | null
    toNameOrId: string
    parentMessageId?: string | null
    message: string
    depth?: number
  }) {
    const depth = integer(opts.depth ?? 1, 1, 2)
    const members = this.db.prepare('SELECT id, name FROM members WHERE project_id=?').all(projectId)
    const targetKey = opts.toNameOrId.replace(/^[@＠]+/, '').trim().toLowerCase()
    const target = members.find(m => String(m.id) === opts.toNameOrId || String(m.name).trim().toLowerCase() === targetKey)
    if (!target) return null
    const toMemberId = String(target.id)
    if (opts.fromMemberId && toMemberId === opts.fromMemberId) return null
    const handoffId = randomUUID()
    this.db.prepare(`INSERT INTO team_handoffs(id,project_id,kind,from_member_id,to_member_id,parent_message_id,depth,auto_revise,prompt,status)
      VALUES (?,?,?,?,?,?,?,0,?,'queued')`)
      .run(handoffId, projectId, 'chat_handoff', opts.fromMemberId ?? null, toMemberId, opts.parentMessageId ?? null, depth, text(opts.message, '接力内容', 3000))
    return { handoffId, toMemberId, toMemberName: String(target.name), depth }
  }

  recoverTeamHandoffs() {
    this.db.exec("UPDATE team_handoffs SET status='failed', detail='服务重启中断' WHERE status='running'")
  }

  #enqueueRoleTask(projectId: string, a: Input) {
    const priority = a.priority !== undefined ? integer(a.priority, 0, 3) : 1
    const rawItems: string[] = Array.isArray(a.tasks)
      ? a.tasks.map(x => String(x || '').trim()).filter(Boolean)
      : String(a.prompt ?? a.title ?? '')
          .split(/\r?\n/)
          .map(s => s.replace(/^\s*[-*\d.)]+\s*/, '').trim())
          .filter(Boolean)
    if (!rawItems.length) throw new Error('请填写至少 1 条要派入角色任务池的任务指令')

    const memberRows = this.db.prepare(`SELECT m.id, m.name, a.employee_id, COALESCE(cb.role_id, 'pm') AS role_id
      FROM members m
      LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
      LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
      WHERE m.project_id=? ORDER BY m.rowid`).all(projectId)
    if (!memberRows.length) throw new Error('当前项目还没有派驻成员')

    let target = a.memberId
      ? memberRows.find(m => String(m.id) === String(a.memberId) || String(m.employee_id) === String(a.memberId) || String(m.name).toLowerCase() === String(a.memberId).toLowerCase())
      : a.roleId
      ? memberRows.find(m => String(m.role_id) === String(a.roleId))
      : memberRows[0]
    if (!target) target = memberRows[0]

    const toMemberId = String(target.id)
    const toName = String(target.name)
    const empId = target.employee_id ? String(target.employee_id) : null
    const roleId = String(target.role_id || 'pm')
    const poolIds: string[] = []
    const handoffIds: string[] = []

    for (const item of rawItems.slice(0, 10)) {
      const hoId = randomUUID()
      this.db.prepare(`INSERT INTO team_handoffs(id,project_id,kind,from_member_id,to_member_id,parent_message_id,depth,auto_revise,prompt,status)
        VALUES (?,?, 'chat_handoff', NULL, ?, NULL, 1, 0, ?, 'queued')`)
        .run(hoId, projectId, toMemberId, text(item, '任务指令', 3000))
      const pid = this.insertPoolTask({
        projectId,
        room: `project/${projectId}`,
        employeeId: empId,
        memberId: toMemberId,
        roleId,
        assigneeName: toName,
        priority,
        lane: 'fast_chat',
        kind: 'pool_directive',
        title: item.slice(0, 140),
        refId: hoId,
        state: 'queued',
        routeReason: `🗂️ 任务池定向派单 (P${priority})`,
      })
      poolIds.push(pid)
      handoffIds.push(hoId)
    }
    return { assigneeName: toName, memberId: toMemberId, roleId, queuedCount: poolIds.length, poolIds, handoffIds }
  }

  claimTeamHandoff() {
    if (!this.db.prepare("SELECT 1 FROM team_handoffs WHERE status='queued' LIMIT 1").get()) return null
    return this.transaction(() => {
      const row = this.db.prepare(`SELECT h.* FROM team_handoffs h
        WHERE h.status='queued'
          AND NOT EXISTS(SELECT 1 FROM team_handoffs h2 WHERE h2.project_id=h.project_id AND h2.to_member_id=h.to_member_id AND h2.status='running')
        ORDER BY COALESCE((SELECT MIN(tp.priority) FROM role_task_pool tp WHERE tp.ref_id=h.id), 1) ASC, h.rowid ASC LIMIT 1`).get()
      if (!row) return null
      const projectId = String(row.project_id)
      const toMemberId = String(row.to_member_id)
      const mem = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id, r.title AS role_title, r.instructions
        FROM members m
        JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        LEFT JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=r.id
        WHERE m.project_id=? AND m.id=?`).get(projectId, toMemberId)
      if (!mem) {
        this.db.prepare("UPDATE team_handoffs SET status='failed', detail='目标成员不存在' WHERE id=?").run(row.id)
        this.updatePoolTaskByRef(String(row.id), 'failed', '目标成员不存在')
        return null
      }
      const roleId = mem.role_id ? String(mem.role_id) : 'product'
      const conn = this.resolveNativeConnection(roleId)
      if (!conn) {
        this.db.prepare("UPDATE team_handoffs SET status='failed', detail='目标岗位未绑定模型连接' WHERE id=?").run(row.id)
        this.updatePoolTaskByRef(String(row.id), 'failed', '目标岗位未绑定模型连接')
        return null
      }
      this.db.prepare("UPDATE team_handoffs SET status='running' WHERE id=?").run(row.id)
      this.updatePoolTaskByRef(String(row.id), 'running')
      const employeeId = mem.employee_id ? String(mem.employee_id) : null
      const fromMem = row.from_member_id
        ? this.db.prepare('SELECT name FROM members WHERE project_id=? AND id=?').get(projectId, String(row.from_member_id))
        : null
      let proposalExcerpt = ''
      let proposalOrdinal = 1
      let reviews: { reviewerName: string; reviewerRole: string; verdict: string; summary: string; findings: { severity?: string; title?: string; detail?: string }[] }[] = []
      if (row.proposal_id) {
        const prop = this.db.prepare('SELECT ordinal, content FROM proposals WHERE project_id=? AND id=?').get(projectId, String(row.proposal_id))
        if (prop) {
          proposalOrdinal = Number(prop.ordinal ?? 1)
          proposalExcerpt = String(prop.content).slice(0, 14000)
        }
        reviews = this.db.prepare("SELECT reviewer_name, reviewer_role, verdict, summary, findings FROM stage_reviews WHERE project_id=? AND target_kind='proposal' AND target_id=? ORDER BY rowid ASC")
          .all(projectId, String(row.proposal_id))
          .map(r => ({
            reviewerName: String(r.reviewer_name),
            reviewerRole: String(r.reviewer_role),
            verdict: String(r.verdict),
            summary: String(r.summary),
            findings: (() => { try { return JSON.parse(String(r.findings || '[]')) } catch { return [] } })(),
          }))
      }
      const projectState = this.projectChatContext(projectId)
      return {
        id: String(row.id),
        projectId,
        kind: String(row.kind) as 'review_align' | 'chat_handoff',
        fromMemberId: row.from_member_id ? String(row.from_member_id) : null,
        fromMemberName: fromMem?.name ? String(fromMem.name) : null,
        toMemberId,
        toMemberName: String(mem.name),
        employeeId,
        roleId,
        roleTitle: String(mem.role_title),
        instructions: String(mem.instructions),
        personaBlock: this.renderEmployeePersonaPrompt(employeeId),
        proposalId: row.proposal_id ? String(row.proposal_id) : null,
        proposalOrdinal,
        proposalExcerpt,
        reviews,
        projectState,
        depth: Number(row.depth ?? 1),
        autoRevise: Number(row.auto_revise ?? 0) === 1,
        prompt: String(row.prompt),
        connection: { ...conn, toolProfile: 'readonly' as const },
      }
    })
  }

  finishTeamHandoff(handoffId: string, opts: { ok: boolean; resultMessageId?: string | null; detail?: string }) {
    this.db.prepare('UPDATE team_handoffs SET status=?, result_message_id=?, detail=? WHERE id=?')
      .run(opts.ok ? 'done' : 'failed', opts.resultMessageId ?? null, (opts.detail ?? '').slice(0, 600), handoffId)
    this.updatePoolTaskByRef(handoffId, opts.ok ? 'done' : 'failed', opts.detail ?? '')
  }

  triggerAutoRevisionFromAlignment(projectId: string, proposalId: string, alignmentSummary: string) {
    return this.transaction(() => {
      const prop = this.db.prepare("SELECT status FROM proposals WHERE project_id=? AND id=?").get(projectId, proposalId)
      if (!prop || prop.status !== 'pending') return null
      return this.#reviseProposal(projectId, {
        id: proposalId,
        includePeerReviews: true,
        feedback: `【团队群聊内部对齐结论】\n${alignmentSummary.slice(0, 3600)}`,
      })
    })
  }

  #setConstitution(projectId: string, a: Input) {
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有工单')
    this.#issue(projectId, issueId)
    const constitution = text(a.constitution, '工程宪法', 4000)
    this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,constitution,updated_at)
      VALUES (?,?,'auto','planning',2,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id) DO UPDATE SET constitution=excluded.constitution, updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, constitution)
    return { issueId, constitution: resolveConstitution(constitution) }
  }

  #setGateMode(projectId: string, a: Input) {
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有工单')
    this.#issue(projectId, issueId)
    const gateMode = choice(a.gateMode, ['fast', 'standard', 'milestone', 'step_by_step'] as const)
    const dbGateMode = gateMode === 'step_by_step' ? 'milestone' : gateMode
    const pauseEveryStage = gateMode === 'step_by_step' ? 1 : 0
    this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,max_auto_repairs,gate_mode,pause_every_stage,updated_at)
      VALUES (?,?,'auto','planning',2,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id,issue_id) DO UPDATE SET gate_mode=excluded.gate_mode, pause_every_stage=excluded.pause_every_stage, updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, issueId, dbGateMode, pauseEveryStage)
    return { issueId, gateMode }
  }

  #resumeFromCheckpoint(projectId: string, a: Input) {
    const runId = id(a.id)
    const target = this.run(projectId, runId)
    const snap = parse<Snapshot>(target.snapshot)
    const extraNote = typeof a.instruction === 'string' && a.instruction.trim() ? a.instruction.trim().slice(0, 4000) : ''
    // Find best valid checkpoint SHA on this run or ancestor chain on the same task
    let checkpointSha = target.commit_sha ?? target.resume_commit ?? snap.resumeCommit ?? null
    if (!checkpointSha) {
      const priorWithCheckpoint = this.db.prepare(`
        SELECT commit_sha, resume_commit FROM work_runs
        WHERE project_id=? AND task_id=? AND (commit_sha IS NOT NULL OR resume_commit IS NOT NULL)
        ORDER BY rowid DESC LIMIT 1`).get(projectId, target.task_id)
      checkpointSha = (priorWithCheckpoint?.commit_sha ?? priorWithCheckpoint?.resume_commit ?? snap.baselineCommit) as string
    }
    // Supersede any non-accepted active/ready run on this task if needed so unique active constraint is clean
    const latestOnTask = this.db.prepare('SELECT id, status FROM work_runs WHERE project_id=? AND task_id=? ORDER BY rowid DESC LIMIT 1').get(projectId, target.task_id)
    if (latestOnTask && String(latestOnTask.status) === 'ready') {
      this.#reviewRun(projectId, { id: String(latestOnTask.id), approve: false, reason: '从异常中断检查点恢复 Agent 继续完成收尾与门禁核验' })
    } else if (!['paused', 'failed', 'rejected'].includes(String(target.status))) {
      throw new Error('只有已暂停、异常中断或待重修的运行可从检查点恢复')
    }
    const baseFeedback = snap.revisionFeedback
      ? `【从检查点 ${String(checkpointSha).slice(0, 12)} 无损恢复续跑（前序已落盘文件均已保留在工作区，请先 git_status / list_files 确认现状后仅补齐剩余未完步骤，切勿推倒重写）】\n${snap.revisionFeedback}`
      : `【从异常停止检查点 ${String(checkpointSha).slice(0, 12)} 无损恢复续跑】前序已落盘文件均已完整保留在当前工作区，请先检查现有进度，仅补齐剩余未完成部分并通过自检后立即 submit_deliverable。`
    const combinedFeedback = extraNote ? `${baseFeedback}\n\n【恢复补充指示】\n${extraNote}` : baseFeedback
    const nextAttempt = Math.min(50, Number(target.attempt ?? 1) + 1)
    const scheduled = this.#scheduleRun(projectId, {
      taskId: target.task_id,
      memberId: target.member_id,
      resumeCommit: String(checkpointSha),
      revisionFeedback: combinedFeedback,
      attempt: nextAttempt,
      parentRunId: target.id,
      autoAccept: true,
    })
    this.postProjectNote(projectId, `▶️ 已从 Git 检查点 \`${String(checkpointSha).slice(0, 12)}\` 恢复阶段 **${snap.milestoneId || target.task_id} · ${snap.taskTitle}**（第 ${nextAttempt} 轮续跑）。`)
    return { resumedFromRunId: runId, checkpoint: String(checkpointSha), runId: scheduled.id, attempt: nextAttempt }
  }

  #approveStageGate(projectId: string, a: Input) {
    const pipe = a.issueId
      ? this.db.prepare('SELECT * FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, id(a.issueId))
      : this.db.prepare('SELECT * FROM project_pipelines WHERE project_id=? AND pending_gate_run_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1').get(projectId)
    const runId = a.runId ? id(a.runId) : (pipe?.pending_gate_run_id ? String(pipe.pending_gate_run_id) : '')
    if (!runId) throw new Error('当前没有待确认的阶段停点')
    const run = this.run(projectId, runId)
    if (run.status !== 'ready') throw new Error('该阶段运行尚未就绪或已处理')
    const snap = parse<Snapshot>(run.snapshot)
    const stageKind = (snap.stageKind ?? (pipe?.pending_gate_stage ? String(pipe.pending_gate_stage) : 'build')) as 'design' | 'qa_contract' | 'build'
    const approve = a.approve !== false

    if (approve) {
      const note = typeof a.note === 'string' ? a.note.trim().slice(0, 1000) : ''
      const detail = note ? `门禁与评审通过（负责人已拍板：${note}）` : '门禁与评审通过（负责人已拍板）'
      this.db.prepare("UPDATE work_runs SET status='accepted', detail=? WHERE id=?").run(detail, run.id)
      this.db.prepare(`UPDATE project_pipelines SET stage='building', pending_gate_run_id=NULL, pending_gate_stage=NULL, updated_at=CURRENT_TIMESTAMP
        WHERE project_id=? AND issue_id=?`).run(projectId, snap.issueId)
      const stageId = snap.milestoneId || (stageKind === 'design' ? '02-design' : run.id)
      const existingArt = this.db.prepare('SELECT check_detail FROM project_artifacts WHERE project_id=? AND issue_id=? AND stage_id=?')
        .get(projectId, snap.issueId, stageId)
      if (existingArt) {
        const nextDetail = `${String(existingArt.check_detail || '门禁通过')} · 负责人已拍板通过${note ? `（${note}）` : ''}`.slice(0, 1000)
        this.db.prepare('UPDATE project_artifacts SET check_detail=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=? AND stage_id=?')
          .run(nextDetail, projectId, snap.issueId, stageId)
      }
      this.postProjectNote(projectId, `✅ 负责人已拍板通过 **${snap.milestoneId || stageKind} · ${snap.taskTitle}**${note ? `（附注：${note}）` : ''}，流水线继续推进下一阶段。`)
      const next = this.#dispatchNextPipelineTasks(projectId, snap.issueId)
      return { runId: run.id, decision: 'approved', ...next }
    }

    const feedback = text(a.feedback ?? a.reason, '打回修改意见', 4000)
    this.db.prepare("UPDATE work_runs SET status='rejected', detail=? WHERE id=?").run(`负责人打回修改：${feedback}`.slice(0, 1000), run.id)
    this.db.prepare(`UPDATE project_pipelines SET stage='building', pending_gate_run_id=NULL, pending_gate_stage=NULL, updated_at=CURRENT_TIMESTAMP
      WHERE project_id=? AND issue_id=?`).run(projectId, snap.issueId)
    this.postProjectNote(projectId, `↩️ 负责人打回 **${snap.milestoneId || stageKind} · ${snap.taskTitle}** 并要求修订：\n${feedback}`)
    try {
      const empId = this.employeeIdForMember(projectId, run.member_id)
      if (empId) {
        this.saveEmployeeMemory(empId, {
          kind: 'lesson',
          title: `【停点打回自省】${String(snap.milestoneId || stageKind)} 阶段修订教训`,
          body: `负责人打回修改意见：${feedback.slice(0, 900)}`,
          sourceProjectId: projectId,
          pinned: false,
          status: 'suggested',
        })
      }
    } catch (err) { warnNonFatal('team-store:auto-repair-pool-sync', err) }
    const nextAttempt = Number(run.attempt ?? 1) + 1
    const scheduled = this.#scheduleRun(projectId, {
      taskId: run.task_id,
      memberId: run.member_id,
      resumeCommit: run.commit_sha ?? run.resume_commit ?? snap.baselineCommit,
      revisionFeedback: `【阶段停点负责人打回意见】请务必严格响应以下修改要求并重新提交：\n${feedback}`,
      attempt: nextAttempt,
      parentRunId: run.id,
      autoAccept: true,
    })
    return { runId: run.id, decision: 'rejected', repairRunId: scheduled.id, attempt: nextAttempt, stage: 'building' }
  }

  #rejectAndRepair(projectId: string, a: Input) {
    const runId = id(a.id)
    const reason = text(a.reason, '退回原因', 4000)
    const original = this.run(projectId, runId)
    if (original.status === 'ready') {
      this.#reviewRun(projectId, { id: runId, approve: false, reason })
    } else if (original.status !== 'failed' && original.status !== 'rejected') {
      throw new Error('只有待验收、已退回或失败的运行可以发起自动重修')
    }
    const snap = parse<Snapshot>(original.snapshot)
    try {
      const empId = this.employeeIdForMember(projectId, original.member_id)
      if (empId) {
        this.saveEmployeeMemory(empId, {
          kind: 'lesson',
          title: `【验收退回自省】${String(snap.milestoneId || snap.repoId || '任务')} 返工教训`,
          body: `负责人退回原因：${reason.slice(0, 900)}`,
          sourceProjectId: projectId,
          pinned: false,
          status: 'suggested',
        })
      }
    } catch (err) { warnNonFatal('team-store:manual-repair-pool-sync', err) }
    const nextAttempt = Number(original.attempt ?? 1) + 1
    const scheduled = this.#scheduleRun(projectId, {
      taskId: original.task_id,
      memberId: original.member_id,
      resumeCommit: original.commit_sha ?? original.resume_commit ?? snap.resumeCommit ?? snap.baselineCommit,
      revisionFeedback: `负责人退回意见：${reason}`,
      attempt: nextAttempt,
      parentRunId: original.id,
      autoAccept: Boolean(original.auto_accept),
    })
    return { rejectedRunId: runId, repairRunId: scheduled.id, attempt: nextAttempt }
  }

  #syncRelease(projectId: string, a: Input) {
    const requestedIds = a.runs ? ids(a.runs) : this.db.prepare(`
      SELECT w.id FROM work_runs w JOIN tasks t ON t.id=w.task_id
      WHERE w.project_id=? AND w.status='accepted'
        AND json_extract(w.snapshot,'$.revision')=t.revision
        AND json_extract(w.snapshot,'$.generation')=t.generation
      ORDER BY w.rowid DESC`).all(projectId).map(r => String(r.id))
    // Keep only latest accepted run per repo
    const seenRepo = new Set<string>()
    const latestRunIds: string[] = []
    for (const rid of requestedIds) {
      const r = this.run(projectId, rid)
      const repoId = parse<Snapshot>(r.snapshot).repoId
      if (seenRepo.has(repoId)) continue
      seenRepo.add(repoId)
      latestRunIds.push(rid)
    }
    if (!latestRunIds.length) throw new Error('暂无已验收的可同步产物')

    // Release Mock-Debt Guard: block silent sync when active sandbox mocks or mocked_pass features remain unacknowledged
    const activeMockItems: string[] = []
    for (const rid of latestRunIds) {
      const r = this.run(projectId, rid)
      if (r.quality_report) {
        try {
          const qr = JSON.parse(String(r.quality_report)) as { targetMockLedger?: { declaredIntegrations?: { label?: string; id?: string; isMock?: boolean; envKey?: string; mode?: string }[] } }
          for (const it of (qr.targetMockLedger?.declaredIntegrations ?? [])) {
            if (it.isMock) {
              activeMockItems.push(`${it.label || it.id}[${it.mode || 'sandbox_stub'}${it.envKey ? `, 需配 ${it.envKey}` : ''}]`)
            }
          }
        } catch { /* ignore */ }
      }
    }
    const mockedFeats = this.db.prepare("SELECT id, title FROM project_features WHERE project_id=? AND status='mocked_pass'").all(projectId)
      .map(f => `${String(f.id)} ${String(f.title)}`)
    if ((activeMockItems.length > 0 || mockedFeats.length > 0) && a.acknowledgeMockDebt !== true) {
      const parts = [
        activeMockItems.length ? `未转正沙箱桩 ${activeMockItems.length} 项：${activeMockItems.join('、')}` : '',
        mockedFeats.length ? `带桩通过条款 ${mockedFeats.length} 项：${mockedFeats.join('、')}` : '',
      ].filter(Boolean).join('；')
      throw new Error(`【防带桩静默上线拦截】当前产物仍存在待转正 Mock 债务（${parts}）。请配置真实外部凭据重跑转正，或在工作台选择「知情带桩同步」显式豁免。`)
    }

    const artifacts = this.#releaseRuns(projectId, latestRunIds)
    const repos = this.listRepositories(projectId)
    const synced: { repoId: string; directory: string; branch: string; commit: string; mode: string }[] = []

    for (const artifact of artifacts) {
      const repo = repos.find(r => r.repoId === artifact.repoId)
      const run = this.run(projectId, artifact.runId)
      if (!repo || !run.workspace || !existsSync(run.workspace)) throw new Error(`找不到 ${artifact.repoId} 的候选工作区`)
      // Ensure commit object is reachable in the main repo (shared git common dir already has it, fetch as safety net)
      try { readGit(repo.directory, 'cat-file', '-e', `${artifact.commit}^{commit}`) }
      catch { readGit(repo.directory, 'fetch', run.workspace, artifact.commit) }

      const dirty = readGit(repo.directory, 'status', '--porcelain=v1').trim()
      const currentBranch = readGit(repo.directory, 'rev-parse', '--abbrev-ref', 'HEAD').trim()
      const currentHead = readGit(repo.directory, 'rev-parse', 'HEAD').trim()
      let targetBranch = repo.baselineBranch
      let mode = 'fast-forward'
      let mergedCommit = ''

      if (!dirty && currentBranch === repo.baselineBranch && currentHead === artifact.baseline) {
        readGit(repo.directory, '-c', 'core.hooksPath=/dev/null', 'merge', '--ff-only', artifact.commit)
        mergedCommit = readGit(repo.directory, 'rev-parse', 'HEAD').trim()
      } else if (!dirty && currentBranch === repo.baselineBranch) {
        // Attempt clean 3-way merge when target branch moved ahead since baseline; never clobber or fake baseline_commit
        try {
          readGit(
            repo.directory,
            '-c', 'core.hooksPath=/dev/null',
            '-c', 'user.name=Agent Team Harness',
            '-c', 'user.email=harness@local.invalid',
            '-c', 'commit.gpgsign=false',
            'merge', '--no-edit', artifact.commit,
          )
          mode = 'three-way-merge'
          mergedCommit = readGit(repo.directory, 'rev-parse', 'HEAD').trim()
        } catch (mergeErr) {
          let conflictFiles: string[] = []
          try {
            conflictFiles = readGit(repo.directory, 'diff', '--name-only', '--diff-filter=U').split('\n').map(s => s.trim()).filter(Boolean)
          } catch { /* ignore */ }
          try { readGit(repo.directory, 'merge', '--abort') } catch { /* ignore */ }
          const releaseBranch = `harness-release-${artifact.commit.slice(0, 8)}`
          readGit(repo.directory, 'branch', '-f', releaseBranch, artifact.commit)
          const msg = mergeErr instanceof Error ? mergeErr.message : String(mergeErr)
          throw new Error(
            `三路自动合并存在冲突（${conflictFiles.join(', ') || msg.slice(0, 140)}）。已安全中止合并保持主分支干净，并保留候选交付分支 ${releaseBranch}，请解决冲突后重试。`,
          )
        }
      } else {
        targetBranch = `harness-release-${artifact.commit.slice(0, 8)}`
        readGit(repo.directory, 'branch', '-f', targetBranch, artifact.commit)
        mode = dirty ? 'branch-created-dirty-worktree' : 'branch-created'
        if (!dirty) {
          readGit(repo.directory, '-c', 'core.hooksPath=/dev/null', 'checkout', targetBranch)
          mode = 'branch-checked-out'
        }
      }
      if (mergedCommit) {
        this.db.prepare('UPDATE repos SET baseline_commit=?, revision=revision+1 WHERE project_id=? AND id=?')
          .run(mergedCommit, projectId, repo.repoId)
      }
      synced.push({ repoId: repo.repoId, directory: repo.directory, branch: targetBranch, commit: artifact.commit, mode })

      // Prune temporary detached worktree for this synced repo + any older superseded worktrees once commit is safe in main repo
      if (mergedCommit || mode === 'branch-checked-out') {
        const staleRuns = this.db.prepare(`
          SELECT w.id, w.workspace FROM work_runs w
          JOIN tasks t ON t.id=w.task_id
          WHERE w.project_id=? AND t.repo_id=? AND w.workspace IS NOT NULL
            AND (w.id=? OR w.status='superseded')
        `).all(projectId, repo.repoId, artifact.runId)
        for (const sr of staleRuns) {
          cleanupWorkspaceWorktree(repo.directory, String(sr.workspace))
        }
      }
    }

    this.db.prepare("UPDATE project_pipelines SET stage='released', updated_at=CURRENT_TIMESTAMP WHERE project_id=?")
      .run(projectId)
    const relCommit = synced[0]?.commit || ''
    if (relCommit) {
      const buildingWave = this.db.prepare("SELECT issue_id, wave_number FROM project_waves WHERE project_id=? AND status='building' ORDER BY wave_number DESC LIMIT 1").get(projectId)
      if (buildingWave) {
        this.db.prepare("UPDATE project_waves SET status='released', released_commit=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=? AND wave_number=?")
          .run(relCommit, projectId, String(buildingWave.issue_id), Number(buildingWave.wave_number))
      } else {
        const latestIssue = this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)
        if (latestIssue?.id) {
          this.ensureWaveRowsInitialized(projectId, String(latestIssue.id))
          this.db.prepare("UPDATE project_waves SET status='released', released_commit=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=? AND wave_number=1")
            .run(relCommit, projectId, String(latestIssue.id))
        }
      }
    }
    return { synced }
  }

  getProjectDesignInputs(projectId: string, issueId?: string): {
    prdMarkdown: string | null
    interactionSpec: string | null
    adrMarkdown: string | null
    tasksMarkdown: string | null
    prototypeHtml: string | null
    prototypeTitle: string | null
  } {
    const effIssueId = issueId || String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    const getArt = (stageId: string): string | null => {
      const row = effIssueId
        ? this.db.prepare('SELECT content FROM project_artifacts WHERE project_id=? AND issue_id=? AND stage_id=? ORDER BY updated_at DESC LIMIT 1').get(projectId, effIssueId, stageId)
        : this.db.prepare('SELECT content FROM project_artifacts WHERE project_id=? AND stage_id=? ORDER BY updated_at DESC LIMIT 1').get(projectId, stageId)
      const c = String(row?.content ?? '').trim()
      return c ? c : null
    }
    const protoRow = this.db.prepare("SELECT title, html FROM ui_prototypes WHERE project_id=? AND theme_id != 'arch-panorama' ORDER BY rowid DESC LIMIT 1").get(projectId)
    const protoHtml = String(protoRow?.html ?? '').trim()
    return {
      prdMarkdown: getArt('01-prd'),
      interactionSpec: getArt('01-interaction-spec'),
      adrMarkdown: getArt('02-adr'),
      tasksMarkdown: getArt('03-tasks'),
      prototypeHtml: protoHtml || null,
      prototypeTitle: protoRow?.title ? String(protoRow.title) : null,
    }
  }

  materializeDesignSpecsRepo(projectId: string, issueId?: string): UpstreamRepo | null {
    const inputs = this.getProjectDesignInputs(projectId, issueId)
    if (!inputs.prdMarkdown && !inputs.interactionSpec && !inputs.prototypeHtml && !inputs.adrMarkdown && !inputs.tasksMarkdown) {
      return null
    }
    const dbFile = String((this.db.prepare('PRAGMA database_list').get() as { file?: string } | undefined)?.file ?? '')
    const baseDir = dbFile ? dirname(dbFile) : join(tmpdir(), 'bench-ephemeral-studios', this.instanceId)
    const specDir = join(baseDir, 'design-specs', projectId)
    mkdirSync(specDir, { recursive: true })
    if (inputs.prdMarkdown) writeFileSync(join(specDir, '01-prd.md'), inputs.prdMarkdown, 'utf8')
    if (inputs.interactionSpec) writeFileSync(join(specDir, '01-interaction-spec.md'), inputs.interactionSpec, 'utf8')
    if (inputs.prototypeHtml) writeFileSync(join(specDir, '01-prototype.html'), inputs.prototypeHtml, 'utf8')
    if (inputs.adrMarkdown) writeFileSync(join(specDir, '02-adr.md'), inputs.adrMarkdown, 'utf8')
    if (inputs.tasksMarkdown) writeFileSync(join(specDir, '03-tasks.md'), inputs.tasksMarkdown, 'utf8')
    return {
      repoId: 'design-specs',
      taskTitle: inputs.prototypeTitle ? `已定盘设计包（含 ${inputs.prototypeTitle}）` : '已定盘 PRD + 微交互规格 + 垂直故事任务书',
      commit: 'design-frozen',
      directory: realpathSync(specDir),
    }
  }

  upstreamWorkspaces(projectId: string, taskId: string): UpstreamRepo[] {
    const deps = this.db.prepare(`
      SELECT t.id AS dep_task_id, t.repo_id, t.title,
        (SELECT w.id FROM work_runs w WHERE w.task_id=t.id AND w.status IN ('ready','accepted')
          AND json_extract(w.snapshot,'$.revision')=t.revision
          AND json_extract(w.snapshot,'$.generation')=t.generation
          ORDER BY w.rowid DESC LIMIT 1) AS run_id
      FROM task_dependencies d JOIN tasks t ON t.id=d.dependency_id
      WHERE d.task_id=?`).all(taskId)
    const results: UpstreamRepo[] = []
    for (const dep of deps) {
      if (!dep.run_id) continue
      const run = this.db.prepare('SELECT workspace, commit_sha FROM work_runs WHERE project_id=? AND id=?')
        .get(projectId, String(dep.run_id))
      if (!run?.workspace || !existsSync(String(run.workspace))) continue
      results.push({
        repoId: String(dep.repo_id),
        taskTitle: String(dep.title ?? dep.repo_id),
        commit: String(run.commit_sha ?? ''),
        directory: realpathSync(String(run.workspace)),
      })
    }
    const designBundle = this.materializeDesignSpecsRepo(projectId)
    if (designBundle && !results.some(r => r.repoId === 'design-specs')) {
      results.push(designBundle)
    }
    return results
  }

  scheduleAutoRepair(failedRun: WorkRun, reason: string, failedCommit?: string | null) {
    return this.transaction(() => {
      const snap = parse<Snapshot>(failedRun.snapshot)
      const pipe = this.db.prepare('SELECT max_auto_repairs FROM project_pipelines WHERE project_id=? AND issue_id=?')
        .get(failedRun.project_id, snap.issueId)
      const maxRepairs = Number(pipe?.max_auto_repairs ?? 2)
      const currentAttempt = Number(failedRun.attempt ?? 1)
      let consecutiveFailures = 0
      let cursorParentId = failedRun.parent_run_id ? String(failedRun.parent_run_id) : ''
      while (cursorParentId && consecutiveFailures < 10) {
        const parentRow = this.db.prepare('SELECT status, parent_run_id FROM work_runs WHERE id=?').get(cursorParentId)
        if (!parentRow || String(parentRow.status) !== 'failed') break
        consecutiveFailures++
        cursorParentId = parentRow.parent_run_id ? String(parentRow.parent_run_id) : ''
      }
      if (consecutiveFailures + 1 > maxRepairs) return null
      try { this.assertCurrent(failedRun) } catch { return null }
      const existingActive = this.db.prepare(`SELECT 1 FROM work_runs WHERE task_id=? AND status IN ('queued','preparing','running','stopping','unknown')`)
        .get(failedRun.task_id)
      if (existingActive) return null
      try {
        let escalateModel: string | undefined
        let escalateNote = ''
        if (snap.nativeConnection) {
          const conn = this.getModelConnection(snap.nativeConnection.id)
          const target = conn ? pickEscalationModel(conn.catalog, snap.nativeConnection.model) : null
          if (target) {
            escalateModel = target.id
            escalateNote = `（系统已自动升档至 ${target.tierLabel} 模型 ${target.id} 并开启推理思考）`
          }
        }
        const preservedOwnerNote = snap.revisionFeedback && (snap.revisionFeedback.includes('阶段停点负责人打回意见') || snap.revisionFeedback.includes('负责人退回意见'))
          ? `\n\n【同时必须继续保持/满足的前序负责人打回要求】\n${snap.revisionFeedback.slice(0, 3500)}`
          : ''
        return this.#scheduleRun(failedRun.project_id, {
          taskId: failedRun.task_id,
          memberId: failedRun.member_id,
          resumeCommit: failedCommit || failedRun.commit_sha || failedRun.resume_commit || snap.resumeCommit || snap.baselineCommit,
          revisionFeedback: `第 ${currentAttempt} 轮外环门禁未通过${escalateNote}。请先基于以下真实报错证据完成根因诊断（不要盲目重写整文件或删减测试断言），再做最小精准修复、重跑验证并交卷：\n${reason.slice(0, 6000)}${preservedOwnerNote}`,
          attempt: currentAttempt + 1,
          parentRunId: failedRun.id,
          autoAccept: Boolean(failedRun.auto_accept),
          ...(escalateModel ? { escalateModel } : {}),
        })
      } catch {
        return null
      }
    })
  }

  advancePipelineAfterRun(run: WorkRun) {
    return this.transaction(() => {
      const fresh = this.run(run.project_id, run.id)
      if (fresh.status !== 'ready' || !fresh.auto_accept) return null
      const snap = parse<Snapshot>(fresh.snapshot)
      this.db.prepare("UPDATE work_runs SET status='accepted', detail='门禁已通过（自动验收）' WHERE id=?").run(fresh.id)
      return this.#dispatchNextPipelineTasks(fresh.project_id, snap.issueId)
    })
  }

  #dispatchNextPipelineTasks(projectId: string, issueId: string) {
    const issueTasks = this.db.prepare('SELECT id, repo_id FROM tasks WHERE issue_id=? AND title IS NOT NULL ORDER BY rowid').all(issueId)
    const scheduled: string[] = []
    let allAccepted = true
    const acceptedRunIds: string[] = []

    for (const row of issueTasks) {
      const tid = String(row.id)
      const latest = this.db.prepare(`SELECT id, status FROM work_runs WHERE task_id=?
        AND json_extract(snapshot,'$.revision')=(SELECT revision FROM tasks WHERE id=?)
        AND json_extract(snapshot,'$.generation')=(SELECT generation FROM tasks WHERE id=?)
        ORDER BY rowid DESC LIMIT 1`).get(tid, tid, tid)
      if (latest?.status === 'accepted') {
        acceptedRunIds.push(String(latest.id))
        continue
      }
      allAccepted = false
      if (latest && ['queued', 'preparing', 'running', 'stopping', 'unknown'].includes(String(latest.status))) continue
      try {
        const next = this.#scheduleRun(projectId, { taskId: tid, autoAccept: true })
        scheduled.push(next.id)
      } catch {
        // Still waiting for upstream dependencies or capacity
      }
    }

    if (allAccepted && acceptedRunIds.length) {
      const distinctRepos = new Set(issueTasks.map(r => String(r.repo_id)))
      if (distinctRepos.size > 1) {
        // Pick latest accepted run per repo for cross-repo integration
        const latestPerRepo: string[] = []
        const seen = new Set<string>()
        for (const row of [...issueTasks].reverse()) {
          const rep = String(row.repo_id)
          if (seen.has(rep)) continue
          const tid = String(row.id)
          const latest = this.db.prepare(`SELECT id FROM work_runs WHERE task_id=? AND status='accepted' ORDER BY rowid DESC LIMIT 1`).get(tid)
          if (latest) { seen.add(rep); latestPerRepo.push(String(latest.id)) }
        }
        const integCmd = this.db.prepare(`SELECT repo_id, id, max(version) AS version FROM repo_commands
          WHERE project_id=? AND id IN ('integration','journeys','e2e','verify') GROUP BY repo_id, id ORDER BY rowid DESC LIMIT 1`).get(projectId)
        if (integCmd && latestPerRepo.length > 1) {
          try {
            this.#requestIntegration(projectId, {
              runs: latestPerRepo,
              repoId: String(integCmd.repo_id),
              id: String(integCmd.id),
              version: Number(integCmd.version),
            })
            this.db.prepare("UPDATE project_pipelines SET stage='integrating', pending_gate_run_id=NULL, pending_gate_stage=NULL, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=?")
              .run(projectId, issueId)
            return { stage: 'integrating', scheduled }
          } catch (err) { warnNonFatal('team-store:auto-integration-fallback', err) }
        }
      }
      this.db.prepare("UPDATE project_pipelines SET stage='awaiting_release', pending_gate_run_id=NULL, pending_gate_stage=NULL, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=?")
        .run(projectId, issueId)
      return { stage: 'awaiting_release', scheduled }
    }
    return { stage: 'building', scheduled }
  }

  listCandidateWorktrees(projectId: string) {
    const rows = this.db.prepare(`
      SELECT w.id AS runId, w.status, w.workspace, w.commit_sha, w.snapshot, t.title, t.milestone_id
      FROM work_runs w
      JOIN tasks t ON t.id = w.task_id
      WHERE w.project_id = ? AND w.workspace IS NOT NULL AND w.status IN ('running', 'ready', 'accepted', 'paused')
      ORDER BY w.rowid DESC
      LIMIT 12
    `).all(projectId)
    const out: { runId: string; repoId: string; status: string; workspace: string; commit: string; label: string }[] = []
    for (const r of rows) {
      const ws = String(r.workspace || '')
      if (!ws || !existsSync(ws)) continue
      const snap = parse<Snapshot>(r.snapshot)
      const ms = String(r.milestone_id || snap.milestoneId || '').trim()
      const shaShort = r.commit_sha ? String(r.commit_sha).slice(0, 8) : String(r.status)
      out.push({
        runId: String(r.runId),
        repoId: snap.repoId,
        status: String(r.status),
        workspace: realpathSync(ws),
        commit: String(r.commit_sha ?? ''),
        label: `${ms || String(r.title || 'Slice')} (${shaShort})`,
      })
    }
    return out
  }

  latestPreviewCandidates(projectId: string) {
    const project = this.#project(projectId)
    const pipe = this.db.prepare('SELECT preview_command, stage FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC LIMIT 1').get(projectId)
    const runs = this.db.prepare(`
      SELECT id, task_id, status, workspace, commit_sha, snapshot, quality_report FROM work_runs
      WHERE project_id=? AND workspace IS NOT NULL
        AND (status IN ('accepted','ready') OR (commit_sha IS NOT NULL AND quality_report LIKE '%"browserSmoke":{"ok":true%'))
      ORDER BY rowid DESC`).all(projectId)
    const byRepo = new Map<string, { repoId: string; runId: string; workspace: string; commit: string }>()
    for (const r of runs) {
      const snap = parse<Snapshot>(r.snapshot)
      if (byRepo.has(snap.repoId) || !existsSync(String(r.workspace))) continue
      byRepo.set(snap.repoId, {
        repoId: snap.repoId,
        runId: String(r.id),
        workspace: realpathSync(String(r.workspace)),
        commit: String(r.commit_sha ?? ''),
      })
    }
    if (byRepo.size === 0) {
      for (const repo of this.listRepositories(projectId)) {
        if (existsSync(repo.directory)) {
          byRepo.set(repo.repoId, {
            repoId: repo.repoId,
            runId: 'released',
            workspace: realpathSync(repo.directory),
            commit: repo.baselineCommit,
          })
        }
      }
    }
    return {
      project,
      previewCommand: String(pipe?.preview_command ?? ''),
      stage: String(pipe?.stage ?? ''),
      candidates: [...byRepo.values()],
    }
  }

  getProjectArchitectureProfile(projectId: string): ProjectArchitectureProfile {
    const row = this.db.prepare('SELECT * FROM project_architecture_profiles WHERE project_id=?').get(projectId)
    if (row) {
      let specialists: SpecialistDef[] = []
      try {
        const parsed = JSON.parse(String(row.specialists || '[]'))
        if (Array.isArray(parsed)) specialists = parsed as SpecialistDef[]
      } catch { /* ignore */ }
      let archChoices: Record<string, string> = {}
      try {
        const parsedChoices = JSON.parse(String(row.arch_choices_json || '{}'))
        if (parsedChoices && typeof parsedChoices === 'object' && !Array.isArray(parsedChoices)) archChoices = parsedChoices as Record<string, string>
      } catch { /* ignore */ }
      return {
        projectId,
        scaleTier: (row.scale_tier === 'mvp' || row.scale_tier === 'enterprise' ? row.scale_tier : 'growth') as ScaleTier,
        qpsHint: String(row.qps_hint ?? ''),
        deployMode: (row.deploy_mode === 'self_hosted' || row.deploy_mode === 'hybrid' ? row.deploy_mode : 'saas') as DeployMode,
        specialists,
        archChoices,
        adrSummary: String(row.adr_summary ?? ''),
        updatedAt: row.updated_at ? String(row.updated_at) : null,
        autoComposed: false,
      }
    }
    // Auto-compose from project name + latest issue title + first message + Stage 1 V1 capabilities
    const proj = this.db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)
    const issue = this.db.prepare('SELECT id, title FROM issues WHERE project_id=? ORDER BY rowid DESC LIMIT 1').get(projectId)
    const msg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
    const v1Caps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
    const capText = v1Caps.map(c => `${c.portal} ${c.dimension} ${c.risk_level} ${c.title} ${c.description}`).join(' ')
    const hintText = [proj?.name, issue?.title, msg?.body, capText].filter(Boolean).join(' ')
    const scaleTier: ScaleTier = /百万|企业|私有化|高并发|多活|商业级/.test(hintText) ? 'enterprise'
      : /mvp|demo|轻量|验证|最小/.test(hintText) ? 'mvp' : 'growth'
    const specialists = composeSpecialistsForGoal(hintText, scaleTier, v1Caps.length >= 10 ? 6 : 5)
    return {
      projectId,
      scaleTier,
      qpsHint: SCALE_TIER_META[scaleTier].qpsDefault,
      deployMode: /私有化/.test(hintText) ? 'hybrid' : 'saas',
      specialists,
      archChoices: {},
      adrSummary: '',
      updatedAt: null,
      autoComposed: true,
    }
  }

  #saveArchitectureChoices(projectId: string, a: Input) {
    this.#project(projectId)
    const current = this.getProjectArchitectureProfile(projectId)
    const rawChoices = (a.choices && typeof a.choices === 'object' && !Array.isArray(a.choices))
      ? a.choices as Record<string, unknown>
      : {}
    const nextChoices: Record<string, string> = { ...defaultArchitectureChoices(), ...(current.archChoices ?? {}) }
    for (const def of ARCH_DECISION_CATALOG) {
      const picked = typeof rawChoices[def.key] === 'string' ? String(rawChoices[def.key]) : ''
      if (picked && def.options.some(o => o.value === picked)) nextChoices[def.key] = picked
    }
    const deployMode: DeployMode = nextChoices.deploy_mode === 'self_hosted' ? 'self_hosted' : current.deployMode
    const scaleTier: ScaleTier = nextChoices.deploy_mode === 'k8s_saas' && current.scaleTier === 'mvp' ? 'growth'
      : nextChoices.deploy_mode === 'docker_compose' ? (a.scaleTier === 'growth' || a.scaleTier === 'enterprise' ? a.scaleTier : current.scaleTier)
      : current.scaleTier
    const profile = this.#setArchitectureProfile(projectId, {
      scaleTier,
      deployMode,
      qpsHint: SCALE_TIER_META[scaleTier].qpsDefault,
      specialists: current.specialists,
      archChoices: nextChoices,
    })
    let redTeam: unknown = null
    if (a.regenerate) {
      try { redTeam = this.#runRedTeamReview(projectId, { targetKind: 'architecture' }) } catch (err) { warnNonFatal('team-store:arch-choices-redteam', err) }
    }
    return { profile, archChoices: nextChoices, regenerated: Boolean(redTeam), redTeam }
  }

  #startArchClarification(projectId: string, a: Input) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    const active = this.db.prepare("SELECT id FROM arch_clarifications WHERE project_id=? AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('Ethan 正在根据本项目 PRD 动态生成架构选型澄清单与总流程图，请稍候片刻')
    const focus = typeof a.focus === 'string' ? a.focus.trim().slice(0, 400) : ''
    const key = randomUUID()
    this.db.prepare("INSERT INTO arch_clarifications(id,project_id,issue_id,focus,state) VALUES (?,?,?,?,'queued')")
      .run(key, projectId, issueId, focus)
    return { id: key, projectId, issueId, focus, state: 'queued' }
  }

  listArchClarifications(projectId: string) {
    return this.db.prepare('SELECT * FROM arch_clarifications WHERE project_id=? ORDER BY created_at DESC, rowid DESC LIMIT 6').all(projectId).map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      issue_id: String(r.issue_id),
      focus: String(r.focus ?? ''),
      state: String(r.state) as 'queued' | 'running' | 'awaiting_user' | 'confirmed' | 'failed',
      questions: (() => { try { return JSON.parse(String(r.questions_json || '[]')) } catch { return [] } })(),
      master_flow: (() => { try { return JSON.parse(String(r.master_flow_json || '{}')) } catch { return {} } })(),
      answers: (() => { try { return JSON.parse(String(r.answers_json || '{}')) } catch { return {} } })(),
      confirmed_facts: ((): string[] => { try { return JSON.parse(String(r.confirmed_facts_json || '[]')) } catch { return [] } })(),
      custom_notes: String(r.custom_notes ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
  }

  recoverArchClarifications() {
    this.db.exec("UPDATE arch_clarifications SET state='failed', custom_notes='服务重启中断了架构选型澄清，请重新发起。', updated_at=CURRENT_TIMESTAMP WHERE state='running'")
  }

  claimArchClarification() {
    if (!this.db.prepare("SELECT 1 FROM arch_clarifications WHERE state='queued' LIMIT 1").get()) return null
    return this.transaction(() => {
      const row = this.db.prepare("SELECT * FROM arch_clarifications WHERE state='queued' ORDER BY rowid ASC LIMIT 1").get()
      if (!row) return null
      const projectId = String(row.project_id)
      const engMember = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id
        FROM members m
        JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        WHERE m.project_id=? AND cb.role_id IN ('engineering','product','pm')
        ORDER BY CASE cb.role_id WHEN 'engineering' THEN 0 WHEN 'product' THEN 1 ELSE 2 END LIMIT 1`).get(projectId)
      const conn = this.resolveNativeConnection('engineering') ?? this.resolveNativeConnection('product')
      if (!conn) {
        this.db.prepare("UPDATE arch_clarifications SET state='failed', custom_notes='目标岗位未绑定模型连接', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
        return null
      }
      this.db.prepare("UPDATE arch_clarifications SET state='running', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
      const proj = this.db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)
      const issue = this.db.prepare('SELECT id, title FROM issues WHERE id=?').get(row.issue_id)
      const firstMsg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
      const prdArt = this.db.prepare("SELECT content FROM project_artifacts WHERE project_id=? AND stage_id='01-prd' ORDER BY updated_at DESC LIMIT 1").get(projectId)
      const v1Caps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
      const profile = this.getProjectArchitectureProfile(projectId)
      const empId = engMember?.employee_id ? String(engMember.employee_id) : null
      return {
        id: String(row.id),
        projectId,
        projectName: String(proj?.name ?? projectId),
        issueId: String(row.issue_id),
        focus: String(row.focus ?? ''),
        issueGoal: [issue?.title, firstMsg?.body].filter(Boolean).join('\n'),
        prdExcerpt: String(prdArt?.content ?? '').slice(0, 4500),
        v1Capabilities: v1Caps.map(c => `[${c.code}|${c.portal}|${c.dimension}|${c.risk_level}] ${c.title}：${c.description}`),
        profile,
        scalePrompt: formatScaleProfilePrompt(profile),
        engMemberId: engMember?.id ? String(engMember.id) : null,
        engMemberName: engMember?.name ? String(engMember.name) : 'Ethan',
        engEmployeeId: empId,
        engPersonaBlock: this.renderEmployeePersonaPrompt(empId),
        connection: { ...conn, thinking: false, toolProfile: 'readonly' as const },
      }
    })
  }

  finishArchClarificationGeneration(sessionId: string, res: {
    ok: boolean
    questions: unknown[]
    masterFlow: Record<string, unknown>
    errorNote?: string
  }) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM arch_clarifications WHERE id=?').get(sessionId)
      if (!row) return null
      this.db.prepare(`UPDATE arch_clarifications
        SET state=?, questions_json=?, master_flow_json=?, custom_notes=CASE WHEN ?<>'' THEN ? ELSE custom_notes END, updated_at=CURRENT_TIMESTAMP
        WHERE id=?`)
        .run(
          res.ok ? 'awaiting_user' : 'failed',
          JSON.stringify(res.questions ?? []),
          JSON.stringify(res.masterFlow ?? {}),
          res.errorNote ?? '',
          res.errorNote ?? '',
          sessionId,
        )
      return { projectId: String(row.project_id), issueId: String(row.issue_id) }
    })
  }

  #submitArchClarification(projectId: string, a: Input) {
    this.#project(projectId)
    const cid = a.id
      ? id(a.id)
      : String(this.db.prepare("SELECT id FROM arch_clarifications WHERE project_id=? AND state IN ('awaiting_user','confirmed') ORDER BY created_at DESC LIMIT 1").get(projectId)?.id ?? '')
    if (!cid) throw new Error('暂无待拍板的架构选型澄清单')
    const row = this.db.prepare('SELECT * FROM arch_clarifications WHERE project_id=? AND id=?').get(projectId, cid)
    if (!row) throw new Error('找不到对应的架构选型澄清单')
    type DynOpt = { value: string; label: string; stackTag?: string; recommended?: boolean; pros?: string; tradeoff?: string; implImpact?: string; latencyHint?: string; costHint?: string }
    type DynQ = { key: string; title: string; category?: string; scope?: string; options?: DynOpt[] }
    const questions = (() => { try { return JSON.parse(String(row.questions_json || '[]')) as DynQ[] } catch { return [] } })()
    const rawAnswers = (a.answers && typeof a.answers === 'object' && !Array.isArray(a.answers))
      ? a.answers as Record<string, unknown>
      : {}
    const answers: Record<string, string> = {}
    const confirmedFacts: string[] = []
    for (const q of questions) {
      const opts = Array.isArray(q.options) ? q.options : []
      const wanted = typeof rawAnswers[q.key] === 'string' ? String(rawAnswers[q.key]) : ''
      const picked = opts.find(o => o.value === wanted) ?? opts.find(o => o.recommended) ?? opts[0]
      if (!picked) continue
      answers[q.key] = picked.value
      confirmedFacts.push(
        `${q.title} → 【${picked.label}】｜实现影响：${picked.implImpact || '-'}｜性能/成本：${picked.latencyHint || '-'} / ${picked.costHint || '-'}｜需规避代价：${picked.tradeoff || '-'}`
      )
    }
    const customNotes = typeof a.customNotes === 'string' ? a.customNotes.trim().slice(0, 1200) : String(row.custom_notes ?? '')
    this.db.prepare("UPDATE arch_clarifications SET state='confirmed', answers_json=?, confirmed_facts_json=?, custom_notes=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .run(JSON.stringify(answers), JSON.stringify(confirmedFacts), customNotes, cid)

    // Sync into project_architecture_profiles.arch_choices_json
    const current = this.getProjectArchitectureProfile(projectId)
    const deployGuess: DeployMode = /self_hosted|private|私有/i.test(answers.deploy_mode || '') ? 'self_hosted'
      : /hybrid|混合/i.test(answers.deploy_mode || '') ? 'hybrid'
      : current.deployMode
    this.#setArchitectureProfile(projectId, {
      scaleTier: current.scaleTier,
      deployMode: deployGuess,
      qpsHint: current.qpsHint,
      specialists: current.specialists,
      archChoices: answers,
    })
    this.syncInfraManifestFromArchitecture(projectId)

    let redTeam: unknown = null
    if (a.regenerate) {
      try { redTeam = this.#runRedTeamReview(projectId, { targetKind: 'architecture' }) } catch (err) { warnNonFatal('team-store:arch-clarify-redteam', err) }
    }
    return { id: cid, answers, confirmedFacts, regenerated: Boolean(redTeam), redTeam }
  }

  #recomposeArchitectureTeam(projectId: string, a: Input) {
    this.#project(projectId)
    const current = this.getProjectArchitectureProfile(projectId)
    const proj = this.db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)
    const issue = this.db.prepare('SELECT id, title FROM issues WHERE project_id=? ORDER BY rowid DESC LIMIT 1').get(projectId)
    const msg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
    const v1Caps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
    const capText = v1Caps.map(c => `${c.portal} ${c.dimension} ${c.risk_level} ${c.title} ${c.description}`).join(' ')
    const hintText = [proj?.name, issue?.title, msg?.body, capText].filter(Boolean).join(' ')
    const scaleTier = (a.scaleTier === 'mvp' || a.scaleTier === 'growth' || a.scaleTier === 'enterprise' ? a.scaleTier : current.scaleTier) as ScaleTier
    const maxCount = Number(a.maxSpecialists || 6)
    const specialists = composeSpecialistsForGoal(hintText, scaleTier, maxCount)
    return this.#setArchitectureProfile(projectId, {
      scaleTier,
      deployMode: current.deployMode,
      qpsHint: current.qpsHint,
      specialists,
    })
  }

  #setArchitectureProfile(projectId: string, a: Input) {
    this.#project(projectId)
    const scaleTier = choice(a.scaleTier ?? 'growth', ['mvp', 'growth', 'enterprise'] as const)
    const deployMode = choice(a.deployMode ?? 'saas', ['saas', 'self_hosted', 'hybrid'] as const)
    const qpsHint = typeof a.qpsHint === 'string' && a.qpsHint.trim()
      ? a.qpsHint.trim().slice(0, 120)
      : SCALE_TIER_META[scaleTier].qpsDefault
    let specialists: SpecialistDef[] = []
    if (Array.isArray(a.primitiveCodes) && a.primitiveCodes.length) {
      const wanted = new Set(a.primitiveCodes.map(x => String(x).toUpperCase()))
      specialists = ORTHOGONAL_PRIMITIVES.filter(p => wanted.has(p.code)).map(p => ({
        id: `spec-${p.code.toLowerCase()}`,
        code: p.code,
        name: p.name,
        icon: p.icon,
        focus: p.summary,
        redTeamChecklist: p.redTeamChecklist,
        vaultQuery: p.vaultQuery,
      }))
    } else if (Array.isArray(a.specialists) && a.specialists.length) {
      specialists = (a.specialists as Record<string, unknown>[]).slice(0, 6).map((s, idx) => ({
        id: String(s.id || `spec-custom-${idx + 1}`),
        code: (typeof s.code === 'string' && /^(P[1-9]|P1[0-2]|CUSTOM)$/.test(s.code) ? s.code : 'CUSTOM') as SpecialistDef['code'],
        name: String(s.name || '领域专家').slice(0, 60),
        icon: String(s.icon || '🎯').slice(0, 8),
        focus: String(s.focus || '').slice(0, 240),
        redTeamChecklist: Array.isArray(s.redTeamChecklist) ? s.redTeamChecklist.map(String).slice(0, 4) : [],
        vaultQuery: String(s.vaultQuery || s.name || '').slice(0, 120),
      }))
    } else {
      const current = this.getProjectArchitectureProfile(projectId)
      specialists = current.specialists
    }
    if (typeof a.customSpecialist === 'string' && a.customSpecialist.trim()) {
      const rawCustom = a.customSpecialist.trim().slice(0, 120)
      const [cName, cFocus] = rawCustom.split(/[:：\-—]/).map(s => s.trim())
      if (cName) {
        specialists.push({
          id: `spec-custom-${randomUUID().slice(0, 6)}`,
          code: 'CUSTOM',
          name: cName.slice(0, 50),
          icon: '🔬',
          focus: cFocus || `聚焦「${cName}」领域的业务规则、状态机与架构隐患审查`,
          redTeamChecklist: [`从「${cName}」行业一线实战视角挑出最容易踩坑的隐藏边界与合规红线`],
          vaultQuery: cName,
        })
      }
    }
    const existing = this.db.prepare('SELECT adr_summary, arch_choices_json FROM project_architecture_profiles WHERE project_id=?').get(projectId)
    const adrSummary = typeof a.adrSummary === 'string' ? a.adrSummary.slice(0, 6000) : String(existing?.adr_summary ?? '')
    const archChoicesJson = a.archChoices && typeof a.archChoices === 'object' && !Array.isArray(a.archChoices)
      ? JSON.stringify(a.archChoices)
      : String(existing?.arch_choices_json ?? '{}')
    this.db.prepare(`INSERT INTO project_architecture_profiles(project_id,scale_tier,qps_hint,deploy_mode,specialists,adr_summary,arch_choices_json,updated_at)
      VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id) DO UPDATE SET scale_tier=excluded.scale_tier,qps_hint=excluded.qps_hint,
      deploy_mode=excluded.deploy_mode,specialists=excluded.specialists,adr_summary=excluded.adr_summary,
      arch_choices_json=excluded.arch_choices_json,updated_at=CURRENT_TIMESTAMP`)
      .run(projectId, scaleTier, qpsHint, deployMode, JSON.stringify(specialists.slice(0, 6)), adrSummary, archChoicesJson)
    return this.getProjectArchitectureProfile(projectId)
  }

  getProjectProductSpecialists(projectId: string): SpecialistDef[] {
    const issue = this.db.prepare('SELECT title FROM issues WHERE project_id=? ORDER BY rowid DESC LIMIT 1').get(projectId)
    const msg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
    const proj = this.db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)
    const goalText = [proj?.name, issue?.title, msg?.body].filter(Boolean).join('\n')
    return composeProductSpecialistsForGoal(goalText)
  }

  #runInteractionDesign(projectId: string, a: Input) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    const active = this.db.prepare("SELECT id FROM analysis_runs WHERE project_id=? AND kind='ui_design' AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('Sora 正在编写交互细节规格与三端原型，请稍候片刻')
    const designer = this.db.prepare(`SELECT m.id, m.name
      FROM members m
      JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
      WHERE m.project_id=? AND cb.role_id IN ('design','product')
      ORDER BY CASE cb.role_id WHEN 'design' THEN 0 ELSE 1 END LIMIT 1`).get(projectId)
    if (!designer) throw new Error('项目尚未派驻 UI 设计师或产品经理')
    const res = this.#ask(projectId, { kind: 'ui_design', memberId: String(designer.id), issueId })
    return { ...res, designerName: String(designer.name), issueId }
  }

  #runProductReview(projectId: string, a: Input) {
    this.#project(projectId)
    const focus = typeof a.focus === 'string' ? a.focus.trim().slice(0, 600) : ''
    const specialists = this.getProjectProductSpecialists(projectId)
    const profile = this.getProjectArchitectureProfile(projectId)
    const active = this.db.prepare("SELECT id FROM red_team_sessions WHERE project_id=? AND target_kind='prd' AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('当前项目已有正在进行的产品专家评审，请稍候片刻')
    const sessionId = randomUUID()
    this.db.prepare(`INSERT INTO red_team_sessions(id,project_id,target_kind,scale_tier,specialists_json,focus,state)
      VALUES (?,?,'prd',?,?,?,'queued')`)
      .run(sessionId, projectId, profile.scaleTier, JSON.stringify(specialists), focus)
    return {
      sessionId,
      projectId,
      targetKind: 'prd',
      specialists: specialists.map(s => `${s.icon} ${s.name}`),
    }
  }

  #runRedTeamReview(projectId: string, a: Input) {
    this.#project(projectId)
    const targetKind = choice(a.targetKind ?? 'architecture', ['architecture', 'full'] as const)
    const focus = typeof a.focus === 'string' ? a.focus.trim().slice(0, 600) : ''
    const profile = this.getProjectArchitectureProfile(projectId)
    // Persist auto-composed profile on first red-team run so scale & specialists are frozen and visible
    if (profile.autoComposed) {
      this.#setArchitectureProfile(projectId, {
        scaleTier: profile.scaleTier,
        qpsHint: profile.qpsHint,
        deployMode: profile.deployMode,
        specialists: profile.specialists,
      })
    }
    const active = this.db.prepare("SELECT id FROM red_team_sessions WHERE project_id=? AND target_kind!='prd' AND state IN ('queued','running') LIMIT 1").get(projectId)
    if (active) throw new Error('当前项目已有正在进行的架构红队会审，请稍候片刻')
    const sessionId = randomUUID()
    this.db.prepare(`INSERT INTO red_team_sessions(id,project_id,target_kind,scale_tier,specialists_json,focus,state)
      VALUES (?,?,?,?,?,?,'queued')`)
      .run(sessionId, projectId, targetKind, profile.scaleTier, JSON.stringify(profile.specialists), focus)
    return {
      sessionId,
      projectId,
      targetKind,
      scaleTier: profile.scaleTier,
      specialists: profile.specialists.map(s => `${s.icon} ${s.name}`),
    }
  }

  listRedTeamSessions(projectId: string) {
    return this.db.prepare('SELECT * FROM red_team_sessions WHERE project_id=? ORDER BY created_at DESC LIMIT 10').all(projectId).map(r => ({
      id: String(r.id),
      project_id: String(r.project_id),
      target_kind: String(r.target_kind),
      scale_tier: String(r.scale_tier),
      specialists: (() => { try { return JSON.parse(String(r.specialists_json || '[]')) } catch { return [] } })() as SpecialistDef[],
      focus: String(r.focus ?? ''),
      state: String(r.state),
      findings: (() => { try { return JSON.parse(String(r.findings_json || '[]')) } catch { return [] } })(),
      attack_summary: String(r.attack_summary ?? ''),
      adr_response: String(r.adr_response ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }))
  }

  recoverRedTeamSessions() {
    this.db.exec("UPDATE red_team_sessions SET state='failed', attack_summary='服务重启中断了红队会审，请重新触发。', updated_at=CURRENT_TIMESTAMP WHERE state='running'")
  }

  claimRedTeamSession() {
    if (!this.db.prepare("SELECT 1 FROM red_team_sessions WHERE state='queued' LIMIT 1").get()) return null
    return this.transaction(() => {
      const row = this.db.prepare("SELECT * FROM red_team_sessions WHERE state='queued' ORDER BY rowid ASC LIMIT 1").get()
      if (!row) return null
      const projectId = String(row.project_id)
      // Resolve an engineering/architect member for Gate 2 ADR and a product lead for Gate 1 Product Review
      const engMember = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id
        FROM members m
        JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        WHERE m.project_id=? AND cb.role_id IN ('engineering','qa','product')
        ORDER BY CASE cb.role_id WHEN 'engineering' THEN 0 WHEN 'qa' THEN 1 ELSE 2 END LIMIT 1`).get(projectId)
      const prodMember = this.db.prepare(`SELECT m.id, m.name, a.employee_id, cb.role_id
        FROM members m
        JOIN company_bindings cb ON cb.project_id=m.project_id AND cb.local_role=m.role_id
        LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
        WHERE m.project_id=? AND cb.role_id IN ('product','pm','engineering')
        ORDER BY CASE cb.role_id WHEN 'product' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END LIMIT 1`).get(projectId)
      const qaConn = this.resolveNativeConnection('qa') ?? this.resolveNativeConnection('engineering') ?? this.resolveNativeConnection('product')
      const engConn = this.resolveNativeConnection('engineering') ?? qaConn
      const prodConn = this.resolveNativeConnection('product') ?? qaConn
      if (!qaConn || !engConn || !prodConn) {
        this.db.prepare("UPDATE red_team_sessions SET state='failed', attack_summary='目标岗位未绑定模型连接', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
        return null
      }
      this.db.prepare("UPDATE red_team_sessions SET state='running', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id)
      const profile = this.getProjectArchitectureProfile(projectId)
      const arts = this.db.prepare('SELECT stage_id, title, content FROM project_artifacts WHERE project_id=? ORDER BY stage_id').all(projectId)
      const prd = arts.find(a => String(a.stage_id) === '01-prd')
      const design = arts.find(a => String(a.stage_id) === '02-design')
      const archProto = this.db.prepare("SELECT title, html FROM ui_prototypes WHERE project_id=? AND theme_id='arch-panorama' ORDER BY created_at DESC LIMIT 1").get(projectId)
      const issue = this.db.prepare('SELECT id, title FROM issues WHERE project_id=? ORDER BY rowid DESC LIMIT 1').get(projectId)
      const firstMsg = this.db.prepare('SELECT body FROM messages WHERE project_id=? ORDER BY rowid ASC LIMIT 1').get(projectId)
      const empId = engMember?.employee_id ? String(engMember.employee_id) : null
      const prodEmpId = prodMember?.employee_id ? String(prodMember.employee_id) : null
      return {
        id: String(row.id),
        projectId,
        issueId: issue?.id ? String(issue.id) : null,
        issueGoal: [issue?.title, firstMsg?.body].filter(Boolean).join('\n'),
        targetKind: String(row.target_kind) as 'product' | 'prd' | 'architecture' | 'full',
        focus: String(row.focus ?? ''),
        profile,
        scalePrompt: formatScaleProfilePrompt(profile),
        specialists: (() => { try { return JSON.parse(String(row.specialists_json || '[]')) } catch { return profile.specialists } })() as SpecialistDef[],
        prdContent: prd?.content ? String(prd.content).slice(0, 8500) : '',
        designContent: design?.content ? String(design.content).slice(0, 5000) : '',
        archHtmlSnippet: archProto?.html ? String(archProto.html).replace(/<style[\s\S]*?<\/style>/gi, '').slice(0, 4500) : '',
        engMemberId: engMember?.id ? String(engMember.id) : null,
        engMemberName: engMember?.name ? String(engMember.name) : 'Ethan',
        engEmployeeId: empId,
        engPersonaBlock: this.renderEmployeePersonaPrompt(empId),
        prodMemberId: prodMember?.id ? String(prodMember.id) : null,
        prodMemberName: prodMember?.name ? String(prodMember.name) : 'Maya',
        prodEmployeeId: prodEmpId,
        prodPersonaBlock: this.renderEmployeePersonaPrompt(prodEmpId),
        redTeamConnection: { ...qaConn, thinking: false, toolProfile: 'readonly' as const },
        engConnection: { ...engConn, thinking: false, toolProfile: 'readonly' as const },
        prodConnection: { ...prodConn, thinking: false, toolProfile: 'readonly' as const },
      }
    })
  }

  finishRedTeamSession(sessionId: string, res: {
    ok: boolean
    findings?: { specialist: string; dimension: string; severity: 'high' | 'medium' | 'low'; title: string; detail: string }[]
    attackSummary: string
    adrResponse: string
    projectId: string
    targetKind?: string
  }) {
    return this.transaction(() => {
      this.db.prepare(`UPDATE red_team_sessions SET state=?, findings_json=?, attack_summary=?, adr_response=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
        .run(res.ok ? 'done' : 'failed', JSON.stringify(res.findings ?? []), res.attackSummary.slice(0, 12000), res.adrResponse.slice(0, 12000), sessionId)
      if (res.ok && res.adrResponse.trim() && res.targetKind !== 'prd') {
        this.db.prepare('UPDATE project_architecture_profiles SET adr_summary=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=?')
          .run(res.adrResponse.slice(0, 6000), res.projectId)
      }
    })
  }

  // ===== v0.41 Project Infrastructure & Dual-Mode Environment Contract =====

  listInfraBindings(projectId: string): InfraBindingContract[] {
    const rows = this.db.prepare(`
      SELECT * FROM project_infra_bindings WHERE project_id=? ORDER BY
        CASE category WHEN 'database' THEN 0 WHEN 'cache' THEN 1 WHEN 'llm' THEN 2 WHEN 'storage' THEN 3 ELSE 4 END,
        env_key ASC
    `).all(projectId)
    return rows.map(r => ({
      envKey: String(r.env_key),
      category: String(r.category) as InfraCategory,
      label: String(r.label),
      targetEngine: String(r.target_engine ?? ''),
      requiredInProd: Number(r.required_in_prod ?? 1) === 1,
      provisionMode: String(r.provision_mode ?? 'adapter_fallback') as InfraProvisionMode,
      hasSecret: Boolean(String(r.secret_ciphertext ?? '').trim()),
      maskedPreview: String(r.masked_preview ?? ''),
      probeStatus: String(r.probe_status ?? 'fallback_active') as InfraProbeStatus,
      probeDetail: String(r.probe_detail ?? ''),
      probedAt: r.probed_at ? String(r.probed_at) : null,
    }))
  }

  deriveSuggestedInfraSpecs(projectId: string): InfraRequirementSpec[] {
    const ac = this.db.prepare("SELECT state, answers_json FROM arch_clarifications WHERE project_id=? AND state='confirmed' ORDER BY updated_at DESC LIMIT 1").get(projectId)
    let archAnswers: Record<string, string> = {}
    if (ac?.answers_json) {
      try { archAnswers = JSON.parse(String(ac.answers_json)) as Record<string, string> } catch { /* ignore */ }
    } else {
      const profRow = this.db.prepare('SELECT arch_choices_json FROM project_architecture_profiles WHERE project_id=?').get(projectId)
      if (profRow?.arch_choices_json) {
        try {
          const parsed = JSON.parse(String(profRow.arch_choices_json))
          if (parsed && typeof parsed === 'object' && ('data_storage' in parsed || 'rag_retrieval' in parsed || 'realtime_channel' in parsed)) {
            archAnswers = parsed as Record<string, string>
          }
        } catch { /* ignore */ }
      }
    }
    const designArt = this.db.prepare("SELECT content FROM project_artifacts WHERE project_id=? AND stage_id='02-design' ORDER BY updated_at DESC LIMIT 1").get(projectId)
    const prof = this.db.prepare('SELECT specialists FROM project_architecture_profiles WHERE project_id=?').get(projectId)
    const hasAiSpec = Boolean(ac) && String(prof?.specialists ?? '').includes('spec-p9')
    return deriveInfraRequirementsFromArch({
      archAnswers,
      designMarkdown: ac ? String(designArt?.content ?? '') : '',
      hasAiCapability: hasAiSpec,
    })
  }

  syncInfraManifestFromArchitecture(projectId: string): InfraBindingContract[] {
    this.#project(projectId)
    const specs = this.deriveSuggestedInfraSpecs(projectId)
    for (const s of specs) {
      this.db.prepare(`
        INSERT OR IGNORE INTO project_infra_bindings(
          project_id, env_key, category, label, target_engine, required_in_prod,
          provision_mode, secret_ciphertext, masked_preview, probe_status, probe_detail, updated_at
        ) VALUES (?,?,?,?,?,?,'adapter_fallback','','','fallback_active','双模驱动本地降级已启用（开发/预览走嵌入式引擎，生产强制校验真连接）',CURRENT_TIMESTAMP)
      `).run(projectId, s.envKey, s.category, s.label, s.targetEngine, s.requiredInProd ? 1 : 0)
    }
    return this.listInfraBindings(projectId)
  }

  getInfraSummary(projectId: string) {
    const bindings = this.listInfraBindings(projectId)
    const suggested = this.deriveSuggestedInfraSpecs(projectId)
    const existingKeys = new Set(bindings.map(b => b.envKey))
    const uninitializedSuggestedCount = suggested.filter(s => !existingKeys.has(s.envKey)).length
    return {
      total: bindings.length,
      realCount: bindings.filter(b => b.provisionMode === 'real_url').length,
      dockerCount: bindings.filter(b => b.provisionMode === 'local_docker').length,
      fallbackCount: bindings.filter(b => b.provisionMode === 'adapter_fallback').length,
      reachableCount: bindings.filter(b => b.probeStatus === 'reachable').length,
      unreachableCount: bindings.filter(b => b.probeStatus === 'unreachable').length,
      uninitializedSuggestedCount,
    }
  }

  #saveInfraBindings(projectId: string, a: Input) {
    this.#project(projectId)
    const rawItems = Array.isArray(a.items) ? a.items : [a]
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const envKey = String(item.envKey ?? '').trim().toUpperCase()
      if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(envKey)) {
        throw new Error(`环境变量名不合法：${envKey || '(空)'}（须为大写字母/数字/下划线，如 DATABASE_URL）`)
      }
      const existing = this.db.prepare('SELECT * FROM project_infra_bindings WHERE project_id=? AND env_key=?').get(projectId, envKey)
      const category = choice(
        item.category ?? existing?.category ?? (/DB|DATABASE|POSTGRES|MYSQL|MONGO/.test(envKey) ? 'database' : /REDIS|CACHE/.test(envKey) ? 'cache' : /LLM|OPENAI|ANTHROPIC|DEEPSEEK|MODEL/.test(envKey) ? 'llm' : /S3|OSS|MINIO|STORAGE/.test(envKey) ? 'storage' : 'external_api'),
        ['database', 'cache', 'llm', 'storage', 'external_api'] as const,
      )
      const label = typeof item.label === 'string' && item.label.trim()
        ? item.label.trim().slice(0, 120)
        : String(existing?.label ?? envKey)
      const targetEngine = typeof item.targetEngine === 'string'
        ? item.targetEngine.trim().slice(0, 120)
        : String(existing?.target_engine ?? '')
      const requiredInProd = item.requiredInProd !== undefined
        ? (item.requiredInProd === true || item.requiredInProd === 'true' || item.requiredInProd === 1 ? 1 : 0)
        : Number(existing?.required_in_prod ?? (category === 'database' ? 1 : 0))
      const provisionMode = choice(
        item.provisionMode ?? existing?.provision_mode ?? 'adapter_fallback',
        ['real_url', 'local_docker', 'adapter_fallback'] as const,
      )

      let ciphertext = String(existing?.secret_ciphertext ?? '')
      let masked = String(existing?.masked_preview ?? '')
      if (item.clearSecret === true) {
        ciphertext = ''
        masked = ''
      } else if (typeof item.secretValue === 'string' && item.secretValue.trim() !== '') {
        const plain = item.secretValue.trim()
        ciphertext = encryptInfraSecret(this.storageDir, plain)
        masked = maskInfraSecret(plain)
      }

      const defaultStatus: InfraProbeStatus = provisionMode === 'adapter_fallback'
        ? 'fallback_active'
        : (provisionMode === 'real_url' && !ciphertext ? 'unreachable' : 'unprobed')
      const defaultDetail = provisionMode === 'adapter_fallback'
        ? '双模驱动本地降级已启用（开发/预览走嵌入式引擎，生产强制校验真连接）'
        : (provisionMode === 'real_url' && !ciphertext ? `尚未填写 ${envKey} 连接串或密钥` : '配置已保存，待执行连通性探活')

      this.db.prepare(`
        INSERT INTO project_infra_bindings(
          project_id, env_key, category, label, target_engine, required_in_prod,
          provision_mode, secret_ciphertext, masked_preview, probe_status, probe_detail, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(project_id, env_key) DO UPDATE SET
          category=excluded.category,
          label=excluded.label,
          target_engine=excluded.target_engine,
          required_in_prod=excluded.required_in_prod,
          provision_mode=excluded.provision_mode,
          secret_ciphertext=excluded.secret_ciphertext,
          masked_preview=excluded.masked_preview,
          probe_status=excluded.probe_status,
          probe_detail=excluded.probe_detail,
          updated_at=CURRENT_TIMESTAMP
      `).run(projectId, envKey, category, label, targetEngine, requiredInProd, provisionMode, ciphertext, masked, defaultStatus, defaultDetail)
    }
    return { bindings: this.listInfraBindings(projectId), summary: this.getInfraSummary(projectId) }
  }

  #deleteInfraBinding(projectId: string, a: Input) {
    this.#project(projectId)
    const envKey = String(a.envKey ?? '').trim().toUpperCase()
    if (!envKey) throw new Error('缺少环境变量名 envKey')
    this.db.prepare('DELETE FROM project_infra_bindings WHERE project_id=? AND env_key=?').run(projectId, envKey)
    return { deleted: envKey, bindings: this.listInfraBindings(projectId) }
  }

  resolveProjectRuntimeEnv(projectId: string): {
    env: Record<string, string>
    activeRealSecrets: string[]
    modes: Record<string, InfraProvisionMode>
  } {
    const rows = this.db.prepare('SELECT env_key, provision_mode, secret_ciphertext FROM project_infra_bindings WHERE project_id=?').all(projectId)
    const env: Record<string, string> = {}
    const activeRealSecrets: string[] = []
    const modes: Record<string, InfraProvisionMode> = {}
    for (const r of rows) {
      const key = String(r.env_key)
      const mode = String(r.provision_mode ?? 'adapter_fallback') as InfraProvisionMode
      modes[key] = mode
      const cipher = String(r.secret_ciphertext ?? '')
      if (cipher) {
        const plain = decryptInfraSecret(this.storageDir, cipher)
        if (plain) {
          activeRealSecrets.push(plain)
          if (mode === 'real_url') {
            env[key] = plain
          }
        }
      }
    }
    if (Object.keys(modes).length > 0) {
      env.HARNESS_INFRA_MODES_JSON = JSON.stringify(modes)
    }
    return { env, activeRealSecrets, modes }
  }

  async probeProjectInfraBindings(projectId: string, onlyEnvKey?: string): Promise<InfraBindingContract[]> {
    this.#project(projectId)
    const rows = onlyEnvKey
      ? this.db.prepare('SELECT * FROM project_infra_bindings WHERE project_id=? AND env_key=?').all(projectId, onlyEnvKey.trim().toUpperCase())
      : this.db.prepare('SELECT * FROM project_infra_bindings WHERE project_id=?').all(projectId)
    for (const r of rows) {
      const envKey = String(r.env_key)
      const cipher = String(r.secret_ciphertext ?? '')
      const plain = cipher ? decryptInfraSecret(this.storageDir, cipher) : ''
      const outcome = await probeInfraEndpoint({
        envKey,
        category: String(r.category) as InfraCategory,
        provisionMode: String(r.provision_mode) as InfraProvisionMode,
        targetEngine: String(r.target_engine ?? ''),
      }, plain)
      this.db.prepare(`
        UPDATE project_infra_bindings
        SET probe_status=?, probe_detail=?, probed_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
        WHERE project_id=? AND env_key=?
      `).run(outcome.status, outcome.detail.slice(0, 400), projectId, envKey)
    }
    return this.listInfraBindings(projectId)
  }

  promoteMockedFeaturesAfterRealInfraBind(
    projectId: string,
    opts: { verifiedRealEnvKeys: string[]; allMocksCleared: boolean },
  ): { promoted: string[] } {
    const cleanKeys = [...new Set(opts.verifiedRealEnvKeys.map(k => String(k ?? '').trim().toUpperCase()).filter(Boolean))]
    if (!cleanKeys.length) return { promoted: [] }
    return this.transaction(() => {
      const mocked = this.db.prepare("SELECT id, title, evidence FROM project_features WHERE project_id=? AND status='mocked_pass'").all(projectId)
      const promoted: string[] = []
      const featureMatchesEnvKey = (haystack: string, upperKey: string) => {
        const keyStem = upperKey.replace(/(?:_URL|_URI|_API_KEY|_KEY|_TOKEN|_SECRET|_DSN)$/g, '')
        return (
          haystack.toUpperCase().includes(upperKey) ||
          (keyStem.length >= 3 && haystack.toUpperCase().includes(keyStem)) ||
          (/LLM|OPENAI|ANTHROPIC|DEEPSEEK/.test(upperKey) && /模型|LLM|降级|快慢路径|AI/i.test(haystack)) ||
          (/DATABASE|POSTGRES|MYSQL|PGVECTOR/.test(upperKey) && /数据库|存储|向量|SQLite|pgvector/i.test(haystack)) ||
          (/REDIS|CACHE/.test(upperKey) && /缓存|Redis|会话|限流/i.test(haystack)) ||
          (/STRIPE|PAY|ALIPAY|WECHAT/.test(upperKey) && /支付|结算|账单|退款/i.test(haystack)) ||
          (/SMTP|MAIL|EMAIL/.test(upperKey) && /邮件|通知|SMTP/i.test(haystack)) ||
          (/S3|OSS|MINIO|STORAGE/.test(upperKey) && /对象存储|文件上传|S3|OSS|MinIO/i.test(haystack))
        )
      }
      for (const f of mocked) {
        const fid = String(f.id)
        const ev = String(f.evidence ?? '')
        const haystack = `${String(f.title ?? '')} ${ev}`
        const matchesKey = cleanKeys.some(k => featureMatchesEnvKey(haystack, k))
        if (matchesKey) {
          const nextEv = `【环境热绑定复测已转正 (${cleanKeys.join(', ')})】${ev}`.slice(0, 1200)
          this.db.prepare("UPDATE project_features SET status='passing', evidence=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND id=?")
            .run(nextEv, projectId, fid)
          promoted.push(fid)
        }
      }
      if (promoted.length) {
        const latestAccepted = this.db.prepare("SELECT id, quality_report FROM work_runs WHERE project_id=? AND status IN ('ready','accepted') ORDER BY rowid DESC LIMIT 1").get(projectId)
        if (latestAccepted && latestAccepted.quality_report) {
          try {
            const qr = JSON.parse(String(latestAccepted.quality_report)) as Record<string, unknown>
            if (qr.targetMockLedger && typeof qr.targetMockLedger === 'object') {
              const ml = qr.targetMockLedger as { declaredIntegrations?: { envKey?: string; env_key?: string; name?: string; isMock?: boolean; mode?: string }[] }
              if (Array.isArray(ml.declaredIntegrations)) {
                for (const it of ml.declaredIntegrations) {
                  const itemHint = `${it.envKey ?? it.env_key ?? ''} ${it.name ?? ''}`
                  if (cleanKeys.some(k => itemHint.toUpperCase().includes(k) || featureMatchesEnvKey(itemHint, k))) {
                    it.isMock = false
                    it.mode = 'real_api'
                  }
                }
              }
              this.db.prepare('UPDATE work_runs SET quality_report=? WHERE id=?').run(JSON.stringify(qr), latestAccepted.id)
            }
          } catch (err) { warnNonFatal('team-store:update-mock-ledger-qr', err) }
        }
        this.postProjectNote(projectId, `🔌 已完成真实基础设施热绑定与契约复测（\`${cleanKeys.join('`、`')}\`），**${promoted.length}** 项带桩条款（${promoted.join('、')}）已正式转正为 **passing（生产就绪）**！`)
      }
      return { promoted }
    })
  }

  // ==========================================================================
  // v0.43 Reference Repository Blueprint Teardown & Multi-Wave Evolution Engine
  // ==========================================================================

  getReferenceBlueprint(projectId: string): ReferenceRepoBlueprint | null {
    const row = this.db.prepare('SELECT blueprint_json FROM project_reference_blueprints WHERE project_id=?').get(projectId)
    if (!row?.blueprint_json) return null
    try {
      return JSON.parse(String(row.blueprint_json)) as ReferenceRepoBlueprint
    } catch {
      return null
    }
  }

  analyzeAndSaveReferenceBlueprint(projectId: string, a: Input) {
    this.#project(projectId)
    const rawPath = text(a.repoPath, '参考标杆工程本地路径', 800)
    const repoLabel = typeof a.repoLabel === 'string' && a.repoLabel.trim() ? a.repoLabel.trim().slice(0, 120) : undefined
    const blueprint = analyzeReferenceRepoBlueprint(rawPath, { repoLabel })
    this.db.prepare(`
      INSERT INTO project_reference_blueprints(project_id, repo_name, repo_path, complexity_tier, complexity_score, blueprint_json, updated_at)
      VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(project_id) DO UPDATE SET
        repo_name=excluded.repo_name,
        repo_path=excluded.repo_path,
        complexity_tier=excluded.complexity_tier,
        complexity_score=excluded.complexity_score,
        blueprint_json=excluded.blueprint_json,
        updated_at=CURRENT_TIMESTAMP
    `).run(projectId, blueprint.repoName, blueprint.repoPath, blueprint.complexityTier, blueprint.complexityScore, JSON.stringify(blueprint))

    if (a.saveAsBrief === true) {
      const label = `标杆工程定标拆解：${blueprint.repoName} (${blueprint.complexityTier} · ${blueprint.totals.totalLines} LOC)`
      const body = [
        blueprint.promptSummary,
        '',
        '### 核心模块拆解 Top 清单',
        ...blueprint.topModules.map(m => `- \`${m.path}\` (${m.category}, ${m.lines} LOC${m.routesCount ? `, ${m.routesCount} routes` : ''})：${m.exportsOrSymbols.join(', ') || '-'}`),
      ].join('\n')
      const origin = `brief://reference/${blueprint.repoName.slice(0, 60)}`
      const digest = sha(body)
      const existing = this.db.prepare('SELECT id FROM sources WHERE project_id=? AND origin=? AND digest=?').get(projectId, origin, digest)
      if (!existing) {
        this.db.prepare("INSERT INTO sources(id,project_id,label,origin,digest,body,status) VALUES (?,?,?,?,?,?,'local')")
          .run(randomUUID(), projectId, label, origin, digest, body)
      }
    }

    const issueRow = this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)
    if (issueRow?.id) {
      this.planProjectWaves(projectId, { issueId: String(issueRow.id), preserveStatus: true })
    }

    this.postProjectNote(
      projectId,
      `📦 **已完成标杆工程复杂度定标拆解（\`${blueprint.repoName}\`）**：共识别 **${blueprint.totals.files} 个文件 / ${blueprint.totals.totalLines.toLocaleString()} LOC**，复杂度档位 **\`${blueprint.complexityTier}\` (${blueprint.complexityScore}/100)**，激活深水区模式 **${blueprint.matchedPatternCodes.join(' / ')}**，重度门户建议按 **${blueprint.recommendedPlanningBudget.recommendedSubSlicesPerHeavyPortal} 子切片**正交拆单！`,
    )
    return { blueprint, roadmap: this.getWaveRoadmap(projectId) }
  }

  clearReferenceBlueprint(projectId: string) {
    this.#project(projectId)
    this.db.prepare('DELETE FROM project_reference_blueprints WHERE project_id=?').run(projectId)
    return { cleared: true }
  }

  #collectRepoTestFilesAtCommit(repoDir: string, commitSha: string): string[] {
    if (!repoDir || !commitSha || !existsSync(repoDir)) return []
    try {
      const out = readGit(repoDir, 'ls-tree', '-r', '--name-only', commitSha, 'test', 'tests')
      return out
        .split('\n')
        .map(s => s.trim())
        .filter(f => /\.(?:mjs|js|ts)$/i.test(f))
        .sort()
    } catch {
      return []
    }
  }

  #buildDefaultWaveDefinitions(projectId: string, issueId: string): WaveDefinition[] {
    const proj = this.db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)
    const projName = String(proj?.name || projectId)
    const latestProp = this.db.prepare('SELECT content FROM proposals WHERE project_id=? AND issue_id=? ORDER BY ordinal DESC LIMIT 1').get(projectId, issueId)
    let latestSpec: Spec | null = null
    if (latestProp?.content) {
      try { latestSpec = parse<Spec>(String(latestProp.content)) } catch { latestSpec = null }
    }
    return deriveProjectWaveDefinitions({
      projName,
      capabilities: this.listCapabilities(projectId),
      existingFeatures: this.listFeatures(projectId, issueId),
      latestSpec,
      refBp: this.getReferenceBlueprint(projectId),
    })
  }

  ensureWaveRowsInitialized(projectId: string, issueId: string) {
    const existing = this.db.prepare('SELECT wave_number FROM project_waves WHERE project_id=? AND issue_id=?').all(projectId, issueId)
    if (existing.length > 0) return
    this.planProjectWaves(projectId, { issueId, preserveStatus: true, silent: true })
  }

  planProjectWaves(projectId: string, a: Input = {}) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    const pipe = this.db.prepare('SELECT stage FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const repo = this.listRepositories(projectId)[0]
    const curBaseline = repo?.baselineCommit ?? ''
    const defs = this.#buildDefaultWaveDefinitions(projectId, issueId)

    for (const d of defs) {
      const prev = this.db.prepare('SELECT * FROM project_waves WHERE project_id=? AND issue_id=? AND wave_number=?').get(projectId, issueId, d.waveNumber)
      let status: 'planned' | 'building' | 'released' = 'planned'
      let baseCommit = prev?.baseline_commit ? String(prev.baseline_commit) : ''
      let relCommit = prev?.released_commit ? String(prev.released_commit) : ''
      if (a.preserveStatus !== false && prev?.status) {
        status = String(prev.status) as 'planned' | 'building' | 'released'
      } else if (d.waveNumber === 1) {
        if (pipe?.stage === 'released') {
          status = 'released'
          relCommit = relCommit || curBaseline
          baseCommit = baseCommit || curBaseline
        } else if (pipe?.stage && ['building', 'awaiting_design_gate', 'awaiting_milestone_gate', 'awaiting_release'].includes(String(pipe.stage))) {
          status = 'building'
          baseCommit = baseCommit || curBaseline
        }
      }
      if (d.waveNumber === 1 && pipe?.stage === 'released' && status !== 'released' && !this.db.prepare("SELECT 1 FROM project_waves WHERE project_id=? AND issue_id=? AND wave_number>1 AND status IN ('building','released')").get(projectId, issueId)) {
        status = 'released'
        relCommit = relCommit || curBaseline
      }
      const lockedTests = prev?.locked_test_files_json ? String(prev.locked_test_files_json) : '[]'
      this.db.prepare(`
        INSERT INTO project_waves(
          project_id, issue_id, wave_number, title, theme, status,
          capability_codes_json, feature_specs_json, baseline_commit, released_commit, locked_test_files_json, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(project_id, issue_id, wave_number) DO UPDATE SET
          title=excluded.title,
          theme=excluded.theme,
          status=excluded.status,
          capability_codes_json=excluded.capability_codes_json,
          feature_specs_json=CASE WHEN project_waves.status IN ('building','released') AND project_waves.wave_number>1 THEN project_waves.feature_specs_json ELSE excluded.feature_specs_json END,
          baseline_commit=excluded.baseline_commit,
          released_commit=excluded.released_commit,
          updated_at=CURRENT_TIMESTAMP
      `).run(
        projectId,
        issueId,
        d.waveNumber,
        d.title,
        d.theme,
        status,
        JSON.stringify(d.capabilityCodes),
        JSON.stringify(d.features),
        baseCommit,
        relCommit,
        lockedTests,
      )
    }
    if (!a.silent) {
      this.postProjectNote(projectId, `🌊 **已规划三波次渐进演进路线图（Wave 1 → Wave 2 → Wave 3）**：每个后续波次自动继承上一波次已发布基线，并将前序全部契约测试永久锁定为只读回归锚点。`)
    }
    return this.getWaveRoadmap(projectId)
  }

  getWaveRoadmap(projectId: string) {
    const issueRow = this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)
    if (!issueRow?.id) {
      return { issueId: null, currentWave: 1, nextLaunchableWave: null, waves: [] }
    }
    const issueId = String(issueRow.id)
    const pipe = this.db.prepare('SELECT stage FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const repo = this.listRepositories(projectId)[0]
    let rows = this.db.prepare('SELECT * FROM project_waves WHERE project_id=? AND issue_id=? ORDER BY wave_number ASC').all(projectId, issueId)

    // Auto- preview / reconcile Wave 1 released status if pipeline already reached 'released' before v0.43
    if (rows.length === 0) {
      const defs = this.#buildDefaultWaveDefinitions(projectId, issueId)
      const w1Status: 'planned' | 'building' | 'released' =
        pipe?.stage === 'released'
          ? 'released'
          : (pipe?.stage && ['building', 'awaiting_design_gate', 'awaiting_milestone_gate', 'awaiting_release'].includes(String(pipe.stage)) ? 'building' : 'planned')
      const waves = defs.map(d => ({
        waveNumber: d.waveNumber,
        title: d.title,
        theme: d.theme,
        status: d.waveNumber === 1 ? w1Status : ('planned' as const),
        capabilityCodes: d.capabilityCodes,
        features: d.features,
        baselineCommit: d.waveNumber === 1 ? (repo?.baselineCommit ?? '') : '',
        releasedCommit: d.waveNumber === 1 && w1Status === 'released' ? (repo?.baselineCommit ?? '') : '',
        lockedTestFiles: d.waveNumber > 1 && w1Status === 'released' && repo
          ? this.#collectRepoTestFilesAtCommit(repo.directory, repo.baselineCommit)
          : [],
      }))
      const nextLaunchableWave = w1Status === 'released' ? 2 : null
      return { issueId, currentWave: 1, nextLaunchableWave, waves }
    }

    // Pure read-only reconciliation (NEVER mutate SQLite during GET /api/board!)
    const higherActive = rows.some(r => Number(r.wave_number) > 1 && String(r.status) !== 'planned')
    const waves = rows.map(r => {
      const waveNum = Number(r.wave_number)
      const rawStatus = String(r.status) as 'planned' | 'building' | 'released'
      const effectiveStatus: 'planned' | 'building' | 'released' =
        (waveNum === 1 && pipe?.stage === 'released' && rawStatus !== 'released' && !higherActive)
          ? 'released'
          : rawStatus
      const relCommit = String(r.released_commit ?? '') || (effectiveStatus === 'released' && waveNum === 1 ? (repo?.baselineCommit ?? '') : '')
      return {
        waveNumber: waveNum,
        title: String(r.title),
        theme: String(r.theme ?? ''),
        status: effectiveStatus,
        capabilityCodes: (() => { try { return JSON.parse(String(r.capability_codes_json || '[]')) as string[] } catch { return [] } })(),
        features: (() => { try { return JSON.parse(String(r.feature_specs_json || '[]')) as FeatureSpec[] } catch { return [] } })(),
        baselineCommit: String(r.baseline_commit ?? ''),
        releasedCommit: relCommit,
        lockedTestFiles: (() => { try { return JSON.parse(String(r.locked_test_files_json || '[]')) as string[] } catch { return [] } })(),
      }
    })

    const building = waves.find(w => w.status === 'building')
    const latestReleased = [...waves].reverse().find(w => w.status === 'released')
    const currentWave = building?.waveNumber ?? latestReleased?.waveNumber ?? 1
    const nextCandidate = !building && latestReleased
      ? waves.find(w => w.waveNumber === latestReleased.waveNumber + 1 && w.status === 'planned')
      : null

    return {
      issueId,
      currentWave,
      nextLaunchableWave: nextCandidate?.waveNumber ?? null,
      waves,
    }
  }

  launchNextWave(projectId: string, a: Input = {}) {
    this.#project(projectId)
    const issueId = a.issueId
      ? id(a.issueId)
      : String(this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)?.id ?? '')
    if (!issueId) throw new Error('项目还没有需求工单')
    this.ensureWaveRowsInitialized(projectId, issueId)
    const roadmap = this.getWaveRoadmap(projectId)

    const activeRun = this.db.prepare(`SELECT w.id FROM work_runs w JOIN tasks t ON t.id=w.task_id
      WHERE t.issue_id=? AND w.status IN ('queued','preparing','running','stopping') LIMIT 1`).get(issueId)
    if (activeRun) throw new Error('当前波次仍有执行中的运行任务，请等待完成并发布同步后再启动下一波次')

    const requestedWave = a.waveNumber !== undefined ? integer(a.waveNumber, 2, 10) : roadmap.nextLaunchableWave
    if (!requestedWave) {
      throw new Error('请先完成当前波次的交付并同步发布（syncRelease），或所有规划波次已全部发布完成')
    }
    const prevWave = roadmap.waves.find(w => w.waveNumber === requestedWave - 1)
    const targetWave = roadmap.waves.find(w => w.waveNumber === requestedWave)
    if (!targetWave) throw new Error(`找不到 Wave ${requestedWave} 演进计划`)
    if (prevWave && prevWave.status !== 'released') {
      throw new Error(`启动 Wave ${requestedWave} 前，上一波次（Wave ${prevWave.waveNumber}）必须处于已发布（released）状态`)
    }

    const repos = this.listRepositories(projectId)
    const primaryRepo = repos[0]
    if (!primaryRepo) throw new Error('项目尚未绑定本地 Git 工程仓库')
    const baselineCommit = primaryRepo.baselineCommit
    const lockedPriorTestFiles = this.#collectRepoTestFilesAtCommit(primaryRepo.directory, baselineCommit)

    const proposal = this.db.prepare("SELECT * FROM proposals WHERE project_id=? AND issue_id=? AND status IN ('pending','approved') ORDER BY ordinal DESC LIMIT 1").get(projectId, issueId)
    if (!proposal) throw new Error('找不到项目基线方案，无法发起下一波次演进')

    const customFeatures: FeatureSpec[] = Array.isArray(a.features) && a.features.length > 0
      ? a.features.slice(0, 12).map((raw, idx) => {
          const o = object(raw)
          return {
            id: o.id ? id(o.id) : `W${requestedWave}-F0${idx + 1}`,
            title: text(o.title, '波次条款标题', 160),
            acceptance: text(o.acceptance, '波次条款验收标准', 600),
          }
        })
      : targetWave.features

    // Register incremental Wave N features into project_features (keeping Wave 1..N-1 passing features untouched!)
    for (const feat of customFeatures) {
      this.db.prepare(`
        INSERT INTO project_features(project_id,issue_id,id,title,acceptance,status,evidence,updated_at)
        VALUES (?,?,?,?,?,'failing','',CURRENT_TIMESTAMP)
        ON CONFLICT(project_id,issue_id,id) DO UPDATE SET
          title=excluded.title, acceptance=excluded.acceptance, status='failing', updated_at=CURRENT_TIMESTAMP
      `).run(projectId, issueId, feat.id, feat.title, feat.acceptance)
    }

    // Promote Wave N capabilities to v1_must active scope
    for (const code of targetWave.capabilityCodes) {
      this.db.prepare("UPDATE project_capabilities SET tier='v1_must', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND code=?")
        .run(projectId, code)
    }

    const primaryStack = detectProjectStack(primaryRepo.directory)
    const pipeRow = this.db.prepare('SELECT constitution, preview_command, gate_mode, pause_every_stage FROM project_pipelines WHERE project_id=? AND issue_id=?').get(projectId, issueId)
    const constitutionId = String(pipeRow?.constitution || '').trim() || primaryStack.constitutionId
    const isZeroDep = constitutionId === 'zero-dep-node22'
    const defaultGate = Number(pipeRow?.pause_every_stage ?? 0) === 1 ? 'step_by_step' : (pipeRow?.gate_mode ?? 'fast')
    const gateMode = choice(a.gateMode ?? defaultGate, ['fast', 'standard', 'milestone', 'step_by_step'] as const)

    const readyArchFlow = this.listArchClarifications(projectId).find(c =>
      (c.state === 'confirmed' || c.state === 'awaiting_user') &&
      c.master_flow && Array.isArray((c.master_flow as Record<string, unknown>).nodes) &&
      ((c.master_flow as Record<string, unknown>).nodes as unknown[]).length >= 3
    )?.master_flow ?? null

    const activeCaps = this.listCapabilities(projectId).filter(c => c.tier === 'v1_must')
    const designInputs = this.getProjectDesignInputs(projectId, issueId)
    const refBlueprint = this.getReferenceBlueprint(projectId)

    const origSpec = parse<Spec>(String(proposal.content))
    const primaryRule = origSpec.rules?.[0] ?? {
      repoId: primaryRepo.repoId,
      baseline: baselineCommit,
      paths: primaryStack.recommendedWritablePaths,
      anchors: [],
      checks: [],
    }
    primaryRule.repoId = primaryRepo.repoId
    primaryRule.baseline = baselineCommit
    primaryRule.paths = [...new Set([...(primaryRule.paths ?? []), ...primaryStack.recommendedWritablePaths])]

    // Physically SHA-256 lock all Wave 1..N-1 test files into primaryRule.anchors!
    const existingAnchors = new Map((primaryRule.anchors ?? []).map(an => [an.file, an]))
    for (const tf of lockedPriorTestFiles) {
      try {
        const digest = sha(readGitBytes(primaryRepo.directory, 'show', `${baselineCommit}:${tf}`))
        existingAnchors.set(tf, { file: tf, sha256: digest })
      } catch (err) { warnNonFatal(`team-store:wave-lock-anchor:${tf}`, err) }
    }
    primaryRule.anchors = [...existingAnchors.values()]
    origSpec.rules = [primaryRule, ...(origSpec.rules ?? []).slice(1)]

    const existingSpecFeats = origSpec.features ?? []
    const mergedSpecFeats = [...existingSpecFeats]
    for (const cf of customFeatures) {
      if (!mergedSpecFeats.some(x => x.id === cf.id)) mergedSpecFeats.push(cf)
    }
    origSpec.features = mergedSpecFeats

    const wavePlan = readyArchFlow
      ? planVerticalStorySlices(readyArchFlow, activeCaps, customFeatures, {
          repoId: primaryRepo.repoId,
          isZeroDep,
          prototypeHtml: designInputs.prototypeHtml,
          prototypeTitle: designInputs.prototypeTitle,
          interactionSpec: designInputs.interactionSpec,
          prdMarkdown: designInputs.prdMarkdown,
          deepSubSlicing: a.deepSubSlicing !== false,
          minSubSlicesPerHeavyPortal: refBlueprint?.recommendedPlanningBudget.recommendedSubSlicesPerHeavyPortal ?? 2,
          waveNumber: requestedWave,
          waveTitle: targetWave.title,
          lockedPriorTestFiles,
          referenceBlueprintSummary: refBlueprint?.promptSummary ?? null,
        })
      : null

    if (wavePlan) {
      origSpec.milestones = wavePlan.milestones
      this.saveStageArtifact(projectId, issueId, {
        stageId: '03-tasks',
        title: `Stage 3.5 · Wave ${requestedWave} 存量锁卷增量演进计划书 (docs/03-tasks.md)`,
        path: 'docs/03-tasks.md',
        kind: 'design',
        content: wavePlan.tasksMarkdown,
        checkStatus: 'passed',
        checkDetail: `Wave ${requestedWave}：继承锁定 ${lockedPriorTestFiles.length} 套前序回归测试，拆解为 ${wavePlan.totalSlices} 个深水区模块化子切片`,
      })
      this.materializeDesignSpecsRepo(projectId, issueId)
    } else {
      const waveTestFile = `test/wave${requestedWave}-contract.test.mjs`
      const cumulativeTests = [...lockedPriorTestFiles, waveTestFile]
      origSpec.milestones = [
        {
          id: `W${requestedWave}-M1`,
          title: `${targetWave.title} · 存量增量四维深度契约设计`,
          stageKind: 'design',
          repoId: primaryRepo.repoId,
          artifactPath: `docs/02-design-wave${requestedWave}.md`,
          qaPolicy: 'peer_review',
          waveNumber: requestedWave,
          deepContract: true,
          goal: `基于当前已发布的存量代码基线（${baselineCommit.slice(0, 12)}），编写 docs/02-design-wave${requestedWave}.md，单列「存量代码复用与改动范围」并完整冻结本波次（${targetWave.title}）的四维深水区工程契约表（模块目录边界、防幻觉熔断状态机与 version 乐观锁、富业务卡片 Schema、FTS5/规模种子），严禁破坏已锁定的前序测试：${lockedPriorTestFiles.join('、') || '无'}。`,
          featureIds: [],
        },
        {
          id: `W${requestedWave}-M2`,
          title: `Wave ${requestedWave} 独立 QA 对抗性增量契约测试（只读锁卷）`,
          stageKind: 'qa_contract',
          repoId: primaryRepo.repoId,
          cumulativeTestFiles: [waveTestFile],
          qaPolicy: 'sliced_contract_lock',
          waveNumber: requestedWave,
          adversarialQaDepth: true,
          lockedPriorTestFiles,
          goal: `阅读 docs/02-design-wave${requestedWave}.md，在不修改任何前序锁定测试（${lockedPriorTestFiles.join('、') || '无'}）及业务代码的前提下，编写 ${waveTestFile} 零依赖 node:test 对抗性测试（覆盖虚构单号防幻觉、多轮状态熔断、409 乐观锁/幂等令牌与富业务卡片断言）。`,
          featureIds: [],
        },
        {
          id: `W${requestedWave}-S1`,
          title: `${targetWave.title} · 模块化增量实现与全波次回归合龙`,
          stageKind: 'build',
          repoId: primaryRepo.repoId,
          testFile: waveTestFile,
          cumulativeTestFiles: cumulativeTests,
          qaPolicy: 'full_cdp_and_cold_qa',
          waveNumber: requestedWave,
          lockedPriorTestFiles,
          goal: `严格对齐 docs/02-design-wave${requestedWave}.md 与增量只读测试 ${waveTestFile} 实现本波次全部功能，同时确保前序波次全部锁定回归测试（${cumulativeTests.join('、')}）100% 绿灯通过。`,
          featureIds: customFeatures.map(f => f.id),
        },
      ]
    }

    // Create a clean new approved proposal & bump issue spec revision against the Wave N-1 released baseline!
    const issueRow = this.#issue(projectId, issueId)
    const curRev = Number(issueRow.current_revision)
    const nextOrdinal = Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),0) AS n FROM proposals WHERE issue_id=?').get(issueId)?.n ?? 0) + 1
    const wavePropId = randomUUID()
    const serialized = JSON.stringify(origSpec)
    const newDigest = sha(serialized)
    this.db.prepare("UPDATE proposals SET status='superseded' WHERE issue_id=? AND status='pending'").run(issueId)
    this.db.prepare("INSERT INTO proposals VALUES (?,?,?,?,?,?,?,'pending',NULL)")
      .run(wavePropId, projectId, issueId, nextOrdinal, curRev, newDigest, serialized)
    this.#decideSpec(projectId, { id: wavePropId, digest: newDigest, approve: true })

    // Retire previous wave milestone task titles so pipeline exclusively runs Wave N milestones cleanly
    const activeMsIds = new Set((origSpec.milestones ?? []).map(m => m.id))
    for (const oldT of this.db.prepare('SELECT id, milestone_id FROM tasks WHERE issue_id=? AND title IS NOT NULL').all(issueId)) {
      if (!oldT.milestone_id || !activeMsIds.has(String(oldT.milestone_id))) {
        this.db.prepare('UPDATE tasks SET title = NULL WHERE id = ?').run(oldT.id)
      }
    }

    const dbGateMode = gateMode === 'step_by_step' ? 'milestone' : gateMode
    const pauseEveryStage = gateMode === 'step_by_step' ? 1 : 0
    const defaultPreview = 'if [ -f src/server.mjs ]; then node src/server.mjs; elif [ -f src/server.ts ]; then node src/server.ts; else node src/server.js; fi'
    const nextPreview = String(pipeRow?.preview_command || '').trim() || primaryStack.previewCommand || (isZeroDep ? defaultPreview : '')
    this.db.prepare(`
      UPDATE project_pipelines
      SET mode='auto', stage='building', preview_command=?, gate_mode=?, pause_every_stage=?, pending_gate_run_id=NULL, pending_gate_stage=NULL, updated_at=CURRENT_TIMESTAMP
      WHERE project_id=? AND issue_id=?
    `).run(nextPreview, dbGateMode, pauseEveryStage, projectId, issueId)

    this.db.prepare(`
      UPDATE project_waves
      SET status='building', baseline_commit=?, feature_specs_json=?, locked_test_files_json=?, updated_at=CURRENT_TIMESTAMP
      WHERE project_id=? AND issue_id=? AND wave_number=?
    `).run(baselineCommit, JSON.stringify(customFeatures), JSON.stringify(lockedPriorTestFiles), projectId, issueId, requestedWave)

    const createdTasks: string[] = []
    let previousTaskId: string | null = null
    for (const m of (origSpec.milestones ?? [])) {
      const created = this.#addTask(projectId, {
        issueId,
        repoId: primaryRepo.repoId,
        title: `${m.id} · ${m.title}`,
        milestoneId: m.id,
        milestoneGoal: m.goal,
        stageKind: m.stageKind ?? 'build',
        dependencies: previousTaskId ? [previousTaskId] : [],
      })
      createdTasks.push(created.id)
      previousTaskId = created.id
    }

    const scheduledRuns: string[] = []
    for (const taskId of createdTasks) {
      try {
        const scheduled = this.#scheduleRun(projectId, { taskId, autoAccept: true })
        scheduledRuns.push(scheduled.id)
      } catch {
        // Downstream tasks with dependencies or unbound executors stay queued as tasks until ready
      }
    }

    this.postProjectNote(
      projectId,
      `🌊 **已启动 ${targetWave.title} 存量增量演进流水线**：基于已发布基线 \`${baselineCommit.slice(0, 10)}\`，物理 SHA-256 锁定前序 **${lockedPriorTestFiles.length} 套回归测试**（${lockedPriorTestFiles.join('、') || '无'}），新增 **${customFeatures.length} 条深水区验收条款**，共派发 **${createdTasks.length} 个增量阶段**！`,
    )

    return {
      issueId,
      waveNumber: requestedWave,
      waveTitle: targetWave.title,
      baselineCommit,
      lockedPriorTestFiles,
      addedFeatures: customFeatures.map(f => f.id),
      createdTasks,
      scheduledRuns,
      gateMode,
    }
  }

  getPermissionMode(projectId: string): ExecutionPermissionMode {
    const row = this.db.prepare('SELECT permission_mode FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC LIMIT 1').get(projectId)
    const raw = String(row?.permission_mode ?? 'auto')
    return (raw === 'plan' || raw === 'ask' || raw === 'auto') ? raw : 'auto'
  }

  #setPermissionMode(projectId: string, a: Input) {
    const mode = choice(a.permissionMode ?? a.mode ?? 'auto', ['plan', 'ask', 'auto'] as const) as ExecutionPermissionMode
    const existing = this.db.prepare('SELECT issue_id FROM project_pipelines WHERE project_id=? ORDER BY updated_at DESC LIMIT 1').get(projectId)
    if (existing?.issue_id) {
      this.db.prepare('UPDATE project_pipelines SET permission_mode=?, updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND issue_id=?')
        .run(mode, projectId, String(existing.issue_id))
    } else {
      const latestIssue = this.db.prepare('SELECT id FROM issues WHERE project_id=? ORDER BY priority, rowid DESC LIMIT 1').get(projectId)
      if (latestIssue?.id) {
        const existingProj = this.#project(projectId)
        const stack = detectProjectStack(existingProj.rootDirectory)
        this.db.prepare(`INSERT INTO project_pipelines(project_id,issue_id,mode,stage,gate_mode,constitution,permission_mode,updated_at)
          VALUES (?,?,'auto','planning','standard',?,?,CURRENT_TIMESTAMP)`)
          .run(projectId, String(latestIssue.id), stack.constitutionId, mode)
      }
    }
    const labels: Record<ExecutionPermissionMode, string> = {
      plan: 'Plan 只读规划模式（严禁写文件与执行命令）',
      ask: 'Ask 人机确认模式（写入文件与执行 Shell 前暂停弹窗确认）',
      auto: 'Auto 授权目录自动执行（遵守白名单与安全围栏）',
    }
    this.postProjectNote(projectId, `__AGENT__:permission:运行权限模式已切换为 **${labels[mode]}**`, null)
    return { projectId, permissionMode: mode }
  }

  createToolApproval(input: {
    projectId: string
    runId: string
    step: number
    toolName: string
    args: Record<string, unknown>
    riskLevel: 'low' | 'medium' | 'high'
    previewDiff: string
  }) {
    const approvalId = randomUUID()
    this.db.prepare(`
      INSERT INTO tool_approvals(id,project_id,run_id,step,tool_name,args_json,risk_level,preview_diff,status)
      VALUES (?,?,?,?,?,?,?,?,'pending')
    `).run(
      approvalId,
      input.projectId,
      input.runId,
      input.step,
      input.toolName,
      JSON.stringify(input.args ?? {}),
      input.riskLevel,
      input.previewDiff.slice(0, 8000),
    )
    return approvalId
  }

  listToolApprovals(projectId: string) {
    return this.db.prepare(`
      SELECT id, project_id, run_id, step, tool_name, args_json, risk_level, preview_diff, status, decision_reason, created_at, decided_at
      FROM tool_approvals
      WHERE project_id = ?
      ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, rowid DESC
      LIMIT 40
    `).all(projectId)
  }

  #decideToolApproval(projectId: string, a: Input) {
    const approvalId = id(a.id)
    const decision = choice(a.decision ?? 'approved', ['approved', 'approved_session', 'rejected'] as const)
    const reason = typeof a.reason === 'string' ? a.reason.trim().slice(0, 1000) : ''
    const row = this.db.prepare('SELECT id, run_id, status FROM tool_approvals WHERE project_id=? AND id=?').get(projectId, approvalId)
    if (!row) throw new Error('找不到该工具审批请求')
    if (String(row.status) !== 'pending') {
      return { id: approvalId, status: String(row.status), runId: String(row.run_id), decision: String(row.status), reason }
    }
    this.db.prepare(`
      UPDATE tool_approvals
      SET status = ?, decision_reason = ?, decided_at = CURRENT_TIMESTAMP
      WHERE id = ? AND project_id = ?
    `).run(decision, reason, approvalId, projectId)
    this.record(String(row.run_id), 'approval', `负责人已裁决工具审批 ${approvalId.slice(0, 8)}：${decision}${reason ? ` (${reason})` : ''}`)
    return { id: approvalId, runId: String(row.run_id), decision, reason }
  }

  recordRunCheckpoint(input: {
    projectId: string
    runId: string
    step: number
    toolName: string
    touchedPath?: string
    summary?: string
    treeCommit: string
    todos?: unknown[]
    progress?: unknown[]
  }) {
    const ckId = randomUUID()
    let todosJson = '[]'
    if (Array.isArray(input.todos)) {
      todosJson = JSON.stringify(input.todos)
    } else {
      const row = this.db.prepare('SELECT todos FROM work_runs WHERE id=?').get(input.runId)
      if (row?.todos) todosJson = String(row.todos)
    }
    const progressJson = Array.isArray(input.progress) ? JSON.stringify(input.progress) : '[]'
    this.db.prepare(`
      INSERT INTO run_checkpoints(id,project_id,run_id,step,tool_name,touched_path,summary,tree_commit,todos_json,progress_json)
      VALUES (?,?,?,?,?,?,?,?,?,?)
    `).run(
      ckId,
      input.projectId,
      input.runId,
      input.step,
      input.toolName,
      String(input.touchedPath ?? ''),
      String(input.summary ?? `${input.toolName} @ step ${input.step}`).slice(0, 300),
      input.treeCommit,
      todosJson,
      progressJson,
    )
    return ckId
  }

  listRunCheckpoints(projectId: string, runId: string) {
    return this.db.prepare(`
      SELECT id, project_id, run_id, step, tool_name, touched_path, summary, tree_commit, todos_json, progress_json, created_at
      FROM run_checkpoints
      WHERE project_id = ? AND run_id = ?
      ORDER BY step DESC, rowid DESC
      LIMIT 60
    `).all(projectId, runId)
  }

  #rewindCheckpoint(projectId: string, a: Input) {
    const runId = id(a.runId)
    const checkpointId = id(a.checkpointId)
    const run = this.run(projectId, runId)
    if (!['paused', 'stopped', 'failed'].includes(String(run.status))) {
      throw new Error(`只有已暂停、已停止或失败的运行可以回退检查点（当前状态：${run.status}） / Can only rewind checkpoints for paused, stopped, or failed runs`)
    }
    if (!run.workspace || !existsSync(run.workspace)) {
      throw new Error('运行工作区不存在，无法恢复该检查点（拒绝回退主仓库） / Run workspace does not exist; refusing main repository fallback')
    }
    const targetDir = run.workspace
    const ck = this.db.prepare('SELECT id, step, tool_name, touched_path, tree_commit, todos_json, progress_json FROM run_checkpoints WHERE project_id=? AND run_id=? AND id=?')
      .get(projectId, runId, checkpointId)
    if (!ck) throw new Error('找不到指定的执行检查点')
    const treeCommit = String(ck.tree_commit)
    readGit(targetDir, 'cat-file', '-e', `${treeCommit}^{commit}`)
    readGit(targetDir, 'read-tree', '-u', '--reset', treeCommit)

    // Remove untracked post-checkpoint artifacts left outside treeCommit (without touching HEAD or node_modules/.git)
    const realTarget = realpathSync(targetDir)
    const untracked = readGit(targetDir, 'ls-files', '--others', '--exclude-standard', '-z')
      .split('\0')
      .filter(Boolean)
    const removedUntracked: string[] = []
    for (const rel of untracked) {
      if (rel === 'node_modules' || rel.startsWith('node_modules/') || rel === '.git' || rel.startsWith('.git/')) continue
      const full = resolve(realTarget, rel)
      const check = relative(realTarget, full)
      if (!check || check === '..' || check.startsWith('../')) continue
      try {
        rmSync(full, { recursive: true, force: true })
        removedUntracked.push(rel)
        let cur = dirname(full)
        while (cur.startsWith(realTarget + '/') && cur !== realTarget) {
          try { rmdirSync(cur) } catch { break }
          cur = dirname(cur)
        }
      } catch { /* best-effort cleanup */ }
    }

    const savedTodos = (() => {
      try {
        const parsed = JSON.parse(String(ck.todos_json ?? '[]'))
        return Array.isArray(parsed) ? JSON.stringify(parsed) : null
      } catch {
        return null
      }
    })()
    if (savedTodos !== null) {
      this.db.prepare('UPDATE work_runs SET resume_commit=?, todos=? WHERE id=?').run(treeCommit, savedTodos, runId)
    } else {
      this.db.prepare('UPDATE work_runs SET resume_commit=? WHERE id=?').run(treeCommit, runId)
    }
    this.record(
      runId,
      'checkpoint',
      `已回退恢复工作区到 Step ${Number(ck.step)} 检查点 (${treeCommit.slice(0, 12)} · ${String(ck.tool_name)})${removedUntracked.length ? `，已清理 ${removedUntracked.length} 个检查点后新增未追踪文件` : ''}`,
    )
    return {
      ok: true,
      runId,
      checkpointId,
      step: Number(ck.step),
      toolName: String(ck.tool_name),
      treeCommit,
      resumeCommit: treeCommit,
      removedUntracked,
      restoredTodosCount: savedTodos ? (JSON.parse(savedTodos) as unknown[]).length : 0,
    }
  }

  computeWorkspaceTrustHashes(directory: string): { trustHash: string; hooksHash: string; mcpHash: string; hasConfigs: boolean } {
    if (!directory || !existsSync(directory)) {
      return { trustHash: sha('empty'), hooksHash: '', mcpHash: '', hasConfigs: false }
    }
    const readSig = (relPaths: string[]) => {
      const parts: string[] = []
      for (const rel of relPaths) {
        const full = join(directory, rel)
        if (!existsSync(full)) continue
        try {
          if (statSync(full).isFile()) {
            parts.push(`${rel}:${sha(readFileSync(full))}`)
          }
        } catch { /* ignore */ }
      }
      return parts.length ? sha(parts.join('\n')) : ''
    }
    const hooksHash = readSig(['.bench/hooks.json', '.claude/settings.json', '.claude/settings.local.json'])
    const mcpHash = readSig(['.mcp.json', '.cursor/mcp.json'])
    const hasConfigs = Boolean(hooksHash || mcpHash)
    const trustHash = sha(JSON.stringify({ hooksHash, mcpHash }))
    return { trustHash, hooksHash, mcpHash, hasConfigs }
  }

  approveRepoTrust(projectId: string, a: Input) {
    this.#project(projectId)
    const repoList = this.listRepositories(projectId)
    const rawDir = typeof a.directory === 'string' && a.directory.trim()
      ? a.directory.trim()
      : (repoList.find(r => !a.repoId || r.repoId === String(a.repoId))?.directory ?? this.#project(projectId).rootDirectory)
    const dir = realpathSync(absolutePath(rawDir))
    const repoId = typeof a.repoId === 'string' && a.repoId.trim() ? a.repoId.trim() : (repoList.find(r => r.directory === dir)?.repoId ?? '')
    const hashes = this.computeWorkspaceTrustHashes(dir)
    const effectiveHash = typeof a.trustHash === 'string' && a.trustHash.trim() ? a.trustHash.trim().slice(0, 128) : hashes.trustHash
    const approvedBy = typeof a.approvedBy === 'string' && a.approvedBy.trim() ? a.approvedBy.trim().slice(0, 80) : 'owner'
    const rowId = randomUUID()
    this.db.prepare(`
      INSERT INTO repo_trust(id, project_id, repo_id, directory, trust_hash, hooks_hash, mcp_hash, approved_by, status, updated_at)
      VALUES (?,?,?,?,?,?,?,?,'approved',CURRENT_TIMESTAMP)
      ON CONFLICT(project_id, directory, trust_hash) DO UPDATE SET
        repo_id=excluded.repo_id,
        hooks_hash=excluded.hooks_hash,
        mcp_hash=excluded.mcp_hash,
        approved_by=excluded.approved_by,
        status='approved',
        updated_at=CURRENT_TIMESTAMP
    `).run(rowId, projectId, repoId, dir, effectiveHash, hashes.hooksHash, hashes.mcpHash, approvedBy)
    return { approved: true, projectId, repoId, directory: dir, trustHash: effectiveHash, hooksHash: hashes.hooksHash, mcpHash: hashes.mcpHash }
  }

  revokeRepoTrust(projectId: string, a: Input) {
    this.#project(projectId)
    const rawDir = typeof a.directory === 'string' && a.directory.trim() ? realpathSync(absolutePath(a.directory.trim())) : ''
    if (rawDir) {
      this.db.prepare("UPDATE repo_trust SET status='revoked', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND directory=?").run(projectId, rawDir)
    } else if (typeof a.id === 'string' && a.id.trim()) {
      this.db.prepare("UPDATE repo_trust SET status='revoked', updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND id=?").run(projectId, id(a.id))
    } else {
      this.db.prepare("UPDATE repo_trust SET status='revoked', updated_at=CURRENT_TIMESTAMP WHERE project_id=?").run(projectId)
    }
    return { revoked: true, projectId }
  }

  listRepoTrust(projectId?: string) {
    const rows = projectId
      ? this.db.prepare('SELECT * FROM repo_trust WHERE project_id=? ORDER BY updated_at DESC').all(projectId)
      : this.db.prepare('SELECT * FROM repo_trust ORDER BY updated_at DESC').all()
    return rows.map(r => ({
      id: String(r.id),
      projectId: String(r.project_id),
      repoId: String(r.repo_id),
      directory: String(r.directory),
      trustHash: String(r.trust_hash),
      hooksHash: String(r.hooks_hash),
      mcpHash: String(r.mcp_hash),
      approvedBy: String(r.approved_by),
      status: String(r.status),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }))
  }

  getApprovedRepoTrustHash(projectId: string | null | undefined, ...directories: (string | null | undefined)[]): string | null {
    const dirs = [...new Set(directories.filter((d): d is string => Boolean(d && existsSync(d))).map(d => {
      try { return realpathSync(d) } catch { return d }
    }))]
    if (!dirs.length) return null
    for (const dir of dirs) {
      const current = this.computeWorkspaceTrustHashes(dir)
      const row = projectId
        ? this.db.prepare("SELECT trust_hash, hooks_hash, mcp_hash FROM repo_trust WHERE status='approved' AND directory=? AND (project_id=? OR project_id='') ORDER BY updated_at DESC LIMIT 1").get(dir, projectId)
        : this.db.prepare("SELECT trust_hash, hooks_hash, mcp_hash FROM repo_trust WHERE status='approved' AND directory=? ORDER BY updated_at DESC LIMIT 1").get(dir)
      if (!row) continue
      const rowHooks = String(row.hooks_hash ?? '')
      const rowMcp = String(row.mcp_hash ?? '')
      if (rowHooks === current.hooksHash && rowMcp === current.mcpHash) {
        return String(row.trust_hash)
      }
      if (String(row.trust_hash) === current.trustHash) {
        return String(row.trust_hash)
      }
    }
    return null
  }

  seedInteractiveDemoProject(demoRootParent?: string) {
    return ensureDemoProjectSeeded(this, this.db, demoRootParent || this.storageDir)
  }
}
