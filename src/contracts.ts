import { createHash } from 'node:crypto'
import { isAbsolute, posix } from 'node:path'

export type Input = Record<string, unknown>
export type Check = { repoId: string; id: string; version: number }
export type Rule = { repoId: string; baseline: string; paths: string[]; anchors: { file: string; sha256: string }[]; checks: Check[] }
export type FeatureSpec = { id: string; title: string; acceptance: string; module?: string; context?: string; priority?: 'P0' | 'P1' | 'P2' }
export type DefaultInclusion = { id: string; title: string; rationale: string; checked?: boolean }
export type ClarificationQuestion = {
  id: string
  kind?: 'scale' | 'deploy' | 'scope' | 'business' | 'tech'
  question: string
  options: { value: string; label: string; impact?: string }[]
  recommended?: string
  answer?: string
}
export type MilestoneQaPolicy =
  | 'peer_review'
  | 'sliced_contract_lock'
  | 'prefix_regression'
  | 'high_risk_regression'
  | 'full_cdp_and_cold_qa'

export type MilestoneSpec = {
  id: string
  title: string
  stageKind?: 'design' | 'qa_contract' | 'build'
  repoId?: string
  goal: string
  featureIds?: string[]
  artifactPath?: string
  sliceOrder?: number
  testFile?: string
  cumulativeTestFiles?: string[]
  archNodeIds?: string[]
  archNodeTitles?: string[]
  capabilityCodes?: string[]
  codeDirs?: string[]
  apis?: string[]
  tables?: string[]
  hasHighRiskL2?: boolean
  qaPolicy?: MilestoneQaPolicy
  qaPolicyLabel?: string
  storyCode?: string
  portalId?: string
  portalTitle?: string
  ownedFiles?: string[]
  uiAnchors?: string[]
  seedRequirements?: string[]
  requiredPortalIds?: string[]
  subSliceRole?: 'foundation' | 'domain_core' | 'guards_and_routes' | 'domain_and_guards' | 'portal_and_rich_cards' | 'full_vertical'
  waveNumber?: number
  deepContract?: boolean
  adversarialQaDepth?: boolean
  lockedPriorTestFiles?: string[]
}
export type ScopeSpec = { inScope: string[]; outOfScope: string[] }
export type BusinessMetric = { metric: string; target: string; type: 'primary' | 'guardrail' }
export type BusinessContextSpec = {
  background?: string
  problemStatement: string
  targetUsers?: string
  commercialModel?: string
  appetite?: string
  assumptions: string[]
  successMetrics: BusinessMetric[]
}
export type AnalysisStepSpec = {
  step: string
  inputFacts: string
  reasoning: string
  conclusion: string
  decisionRef?: string
}
export type EvolutionTriggerSpec = {
  context: string
  signal: string
  threshold: string
  autonomy: 'L1_auto' | 'L2_confirm' | 'L3_gate'
  action: string
}
export type EvolutionContractSpec = {
  northStarFormula: string
  antiPatternLedger: string[]
  triggers: EvolutionTriggerSpec[]
}
export type CompetitorCapability = {
  id: string
  capability: string
  competitors: Record<string, string>
  ourApproach: string
  recommendation: 'must' | 'optional' | 'defer'
  rationale: string
  checked?: boolean
}
export type WireframeSpec = {
  route: string
  title: string
  actor: string
  layout: string
  keyActions: string[]
  states: string[]
}
export type ResearchSource = { title: string; url: string; note?: string }
export type DesignSystemSpec = {
  aestheticDirection: string
  designReferences: string[]
  colorTokens: { name: string; value: string; usage: string }[]
  typographyAndSpacing: string
  navigationLayout: string
  componentGuidelines: string[]
  antiPatterns: string[]
}
export type RoleMatrixRow = { role: string; pages: string[]; permissions: string[]; forbidden: string[] }
export type UserJourney = { name: string; actor: string; steps: string[] }
export type StateMachineSpec = { entity: string; states: string[]; transitions: string[]; illegalRules: string[] }
export type EdgeCaseSpec = { scenario: string; handling: string }
export type DecisionLogEntry = { topic: string; decision: string; rejected: string; rationale: string }
export type RuntimeCheckKind = 'persistence_restart' | 'auth_boundary' | 'concurrency_stress' | 'browser_cdp'
export type UbiquitousTerm = { term: string; english?: string; definition: string; boundary?: string }
export type BoundedContextSpec = {
  id: string
  name: string
  subdomain: 'core' | 'supporting' | 'generic'
  responsibility: string
  aggregates: string[]
  invariants: string[]
  publishes?: string[]
  subscribes?: string[]
}
export type ContextMapRelation = { upstream: string; downstream: string; pattern: string; contract: string }
export type DomainEventFlow = {
  name: string
  actor: string
  command: string
  aggregate: string
  event: string
  policy: string
  context?: string
}
export type DomainModelSpec = {
  ubiquitousLanguage: UbiquitousTerm[]
  boundedContexts: BoundedContextSpec[]
  contextMap: ContextMapRelation[]
  eventFlows: DomainEventFlow[]
}
export type MasterFlowLane = {
  id: string
  name: string
  role: 'user' | 'ai' | 'agent' | 'ops' | 'system'
}
export type MasterFlowNode = {
  id: string
  lane: string
  col: number
  kind: 'start' | 'action' | 'decision' | 'handoff' | 'end'
  label: string
  sub?: string
  journeyIndex?: number
}
export type MasterFlowEdge = {
  from: string
  to: string
  label?: string
  kind?: 'main' | 'branch' | 'fallback' | 'feedback'
}
export type MasterFlowSpec = {
  title?: string
  lanes: MasterFlowLane[]
  nodes: MasterFlowNode[]
  edges: MasterFlowEdge[]
}
export type Spec = {
  description: string
  rules: Rule[]
  scenarios: string[]
  domainModel?: DomainModelSpec
  masterFlow?: MasterFlowSpec
  analysisProcess?: AnalysisStepSpec[]
  evolutionContract?: EvolutionContractSpec
  features?: FeatureSpec[]
  defaultInclusions?: DefaultInclusion[]
  clarifications?: ClarificationQuestion[]
  milestones?: MilestoneSpec[]
  runtimeChecks?: RuntimeCheckKind[]
  businessContext?: BusinessContextSpec
  competitorBenchmark?: CompetitorCapability[]
  researchSources?: ResearchSource[]
  designSystem?: DesignSystemSpec
  wireframes?: WireframeSpec[]
  scope?: ScopeSpec
  roles?: RoleMatrixRow[]
  journeys?: UserJourney[]
  stateMachines?: StateMachineSpec[]
  edgeCases?: EdgeCaseSpec[]
  decisionLog?: DecisionLogEntry[]
  revisionDelta?: string[]
}
export type Command = Check & { executable: string; args: string[]; directory: string; timeout: number }

export function object(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要对象格式的字段')
  return value as Input
}

export function text(value: unknown, name: string, max = 4000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new Error(`${name}不能为空且最多 ${max} 个字符`)
  }
  return value.trim()
}

export function id(value: unknown): string {
  const key = text(value, '标识', 100)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(key)) throw new Error('标识只支持字母、数字、点、横线和下划线')
  return key
}

export function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`数值需在 ${min} 至 ${max} 之间`)
  }
  return value
}

export function list(value: unknown, max = 100): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`需要数组，最多 ${max} 项`)
  return value
}

export function ids(value: unknown) {
  return Array.from(new Set(list(value).map(id))).sort()
}

export function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new Error(`允许值为 ${choices.join('、')}`)
  return value as T
}

export function relativePath(value: unknown, allowRoot = false): string {
  const path = text(value, '相对路径', 600)
  if (allowRoot && path === '.') return path
  if (isAbsolute(path) || path.includes('\\') || posix.normalize(path) !== path ||
      path.split('/').some(part => !part || part === '..' || part === '.' || part.toLowerCase() === '.git')) {
    throw new Error('需要工作区内的规范相对路径')
  }
  return path
}

export function absolutePath(value: unknown): string {
  const path = text(value, '绝对路径', 1000)
  if (!isAbsolute(path)) throw new Error('请输入绝对路径')
  return path
}

export function sha(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex')
}

export function parse<T>(value: unknown): T {
  return JSON.parse(String(value)) as T
}
