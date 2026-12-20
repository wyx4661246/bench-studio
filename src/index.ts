export {
  runAntiStubGate,
  probeTargetMockLedger,
  runBrowserRuntimeSmoke,
  runDesignCraftGate,
  runConditionalRuntimeChecks,
  detectRepoBrownfield,
  checkDesignArtifact,
  checkQaContractDepth,
  runLocalBrowserScenario,
  buildDesignCraftEvalScript,
} from './quality-gates.ts'
export type {
  AntiStubViolation,
  AntiStubReport,
  DesignCraftAuditReport,
  BrowserRuntimeSmokeReport,
  TargetIntegrationEntry,
  TargetMockLedgerReport,
  BrownfieldInfo,
  DesignCheckResult,
  QaContractDepthResult,
  BrowserActionStep,
  BrowserScenarioResult,
  ConditionalCheckResult,
} from './quality-gates.ts'

export {
  runInfraContractGate,
  deriveInfraRequirementsFromArch,
  probeInfraEndpoint,
  encryptInfraSecret,
  decryptInfraSecret,
  maskInfraSecret,
} from './infra-contract.ts'
export type {
  InfraCategory,
  InfraProvisionMode,
  InfraProbeStatus,
  InfraBindingContract,
  InfraRequirementSpec,
  InfraProbeOutcome,
  InfraContractGateReport,
} from './infra-contract.ts'

export {
  buildRepoMap,
  buildRepoMapDigest,
  extractFileSymbols,
} from './repo-map.ts'
export type {
  RepoSymbolKind,
  RepoSymbol,
  RepoMapFileEntry,
  RepoMapResult,
} from './repo-map.ts'

export {
  detectProjectStack,
  runPostEditDiagnostics,
  cleanupWorkspaceWorktree,
} from './brownfield.ts'
export type {
  DetectedVerifyCommand,
  ProjectStackProfile,
  PostEditDiagnosticsResult,
} from './brownfield.ts'

export {
  verifyDiff,
  approvedChanges,
  matchesPathPrefix,
  buildWorkspaceExportDigest,
} from './runtime-helpers.ts'

export {
  runNativeAgentLoop,
  executeToolCallsBatch,
  estimateRunCostUsd,
  compactMessagesIfNeeded,
  inferModelContextLimitChars,
  probeModelConnection,
  fetchModelCatalog,
  benchmarkModelCapability,
  classifyConnectionProvenance,
  validateConnectionUrl,
  registerConnectionSecretResolver,
  PARALLEL_READONLY_TOOLS,
  BUILTIN_TOOL_NAMES,
} from './agent-loop.ts'
export type {
  ModelProtocol,
  ToolProfile,
  ExecutionPermissionMode,
  NativeConnection,
  UpstreamRepo,
  StreamDelta,
  TodoItem,
  LLMCallKind,
  LLMAttestation,
  ToolApprovalDecision,
  AgentLoopOptions,
} from './agent-loop.ts'

export { startApp, defaultDataDir } from './server.ts'
export type { UiLang } from './server.ts'

export {
  verifyWorkspace,
  parseCliArgs,
  runCli,
  normalizeGateMessageToEn,
  resolveGitDiffRefs,
} from './cli.ts'
export type {
  VerifyWorkspaceOptions,
  VerifyWorkspaceReport,
  ParsedCliCommand,
} from './cli.ts'

export {
  createBenchMcpServer,
  startBenchMcpStdioServer,
  MCP_TOOL_DEFINITIONS,
} from './mcp-server.ts'
export type {
  McpToolDefinition,
  McpToolCallResult,
  JsonRpcRequest,
  JsonRpcResponse,
} from './mcp-server.ts'
