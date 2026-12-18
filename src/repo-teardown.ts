import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, relative, resolve } from 'node:path'

export type ReferenceModuleDigest = {
  path: string
  category: 'backend' | 'frontend' | 'test' | 'schema'
  lines: number
  exportsOrSymbols: string[]
  routesCount: number
}

export type ArchitecturalDepthSignals = {
  modularDomainEngines: boolean
  statefulGuardsAndLoopBreaker: boolean
  optimisticConcurrencyAndIdempotency: boolean
  nativeSearchAndScaleCorpus: boolean
  costAndQuotaShield: boolean
  multiRoleSandboxAndAuth: boolean
  generativeRichUiCards: boolean
  evalsAndLoadHarness: boolean
}

export type SuggestedWaveBlueprint = {
  waveNumber: 1 | 2 | 3
  title: string
  theme: string
  focusPatterns: string[]
  targetDeliverables: string[]
}

export type VaultPatternDraft = {
  role: 'product' | 'design' | 'engineering' | 'qa'
  kind: 'arch_primitive' | 'ui_pattern' | 'prd_paradigm' | 'qa_playbook'
  title: string
  summary: string
  domainTags: string[]
  coreMechanics: string
  acceptanceCriteria: string
}

export type ReferenceRepoBlueprint = {
  repoName: string
  repoPath: string
  analyzedAt: string
  totals: {
    files: number
    totalLines: number
    backendFiles: number
    backendLines: number
    frontendFiles: number
    frontendLines: number
    testFiles: number
    testLines: number
    routeCount: number
    tableOrModelCount: number
  }
  complexityTier: 'mvp' | 'production_modular' | 'enterprise_deep'
  complexityScore: number
  depthSignals: ArchitecturalDepthSignals
  matchedPatternCodes: string[]
  topModules: ReferenceModuleDigest[]
  recommendedPlanningBudget: {
    recommendedSubSlicesPerHeavyPortal: 1 | 2 | 3
    targetModuleMaxLines: number
    enforceFourDimensionalDesignContract: boolean
    enforceAdversarialQaDepth: boolean
    recommendedWaveCount: 1 | 2 | 3
  }
  suggestedWaves: SuggestedWaveBlueprint[]
  vaultDrafts: VaultPatternDraft[]
  promptSummary: string
}

const IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'dist',
  'build',
  '.next',
  'coverage',
  'vendor',
  'target',
])

const BACKEND_EXTS = new Set(['.py', '.ts', '.mjs', '.cjs', '.js', '.go', '.java', '.rs'])
const FRONTEND_EXTS = new Set(['.html', '.css', '.tsx', '.jsx', '.vue', '.svelte'])
const SCHEMA_EXTS = new Set(['.sql', '.prisma'])

function classifyFile(relPath: string): 'backend' | 'frontend' | 'test' | 'schema' | null {
  const norm = relPath.replace(/\\/g, '/')
  const lower = norm.toLowerCase()
  const ext = extname(lower)
  const base = basename(lower)

  if (
    lower.startsWith('test/') ||
    lower.startsWith('tests/') ||
    lower.includes('/__tests__/') ||
    /\.(?:test|spec)\.[a-z0-9]+$/i.test(base) ||
    /^test_.*\.(?:py|js|ts|mjs)$/i.test(base) ||
    /(?:eval|load_test|benchmark).*\.(?:py|js|ts|mjs)$/i.test(base)
  ) {
    if (BACKEND_EXTS.has(ext) || FRONTEND_EXTS.has(ext)) return 'test'
  }
  if (SCHEMA_EXTS.has(ext)) return 'schema'
  if (
    FRONTEND_EXTS.has(ext) ||
    ((ext === '.js' || ext === '.mjs' || ext === '.ts') && /^(?:public|web|frontend|client|ui|static)\//i.test(lower))
  ) {
    return 'frontend'
  }
  if (BACKEND_EXTS.has(ext)) return 'backend'
  return null
}

function walkSourceFiles(rootDir: string, curDir = rootDir, acc: string[] = [], maxFiles = 320): string[] {
  if (acc.length >= maxFiles || !existsSync(curDir)) return acc
  let entries
  try {
    entries = readdirSync(curDir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const ent of entries) {
    if (acc.length >= maxFiles) break
    if (ent.name.startsWith('.') && ent.name !== '.env.example') continue
    if (IGNORE_DIRS.has(ent.name)) continue
    const full = join(curDir, ent.name)
    if (ent.isDirectory()) {
      walkSourceFiles(rootDir, full, acc, maxFiles)
    } else if (ent.isFile()) {
      const rel = relative(rootDir, full).replace(/\\/g, '/')
      if (classifyFile(rel)) acc.push(rel)
    }
  }
  return acc
}

function extractSymbols(text: string, ext: string): string[] {
  const found: string[] = []
  const push = (s: string) => {
    const clean = s.trim()
    if (clean && !found.includes(clean) && found.length < 10) found.push(clean)
  }
  if (ext === '.py') {
    for (const m of text.matchAll(/^(?:async\s+def|def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      if (!m[1].startsWith('_')) push(m[1])
    }
  } else {
    for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|class|const)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      push(m[1])
    }
    if (found.length < 4) {
      for (const m of text.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
        push(m[1])
      }
    }
  }
  return found
}

function countRoutes(text: string): number {
  const pyRoutes = (text.match(/@(?:app|router|bp)\.(?:get|post|put|patch|delete|websocket)\s*\(/gi) ?? []).length
  const jsRoutes = (text.match(/\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\(\s*['"`]\//gi) ?? []).length
  const rawHttpRoutes = (text.match(/(?:pathname|url)\s*(?:===|\.startsWith\()\s*['"`]\/api\//gi) ?? []).length
  return pyRoutes + jsRoutes + rawHttpRoutes
}

function countTablesOrModels(text: string): number {
  const createTables = (text.match(/CREATE\s+(?:VIRTUAL\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+/gi) ?? []).length
  const ormModels = (text.match(/class\s+[A-Za-z0-9_]+\s*\((?:Base|SQLModel|models\.Model)\)/g) ?? []).length
  return createTables + ormModels
}

function stripSourceComments(code: string, ext: string): string {
  if (ext === '.py') {
    return code
      .replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '')
      .replace(/^\s*#.*$/gm, '')
  }
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

function assertSafeSourceRepoPath(rawRepoPath: string): string {
  const resolved = resolve(String(rawRepoPath || '').trim())
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new Error(`参考标杆工程目录不存在或不可读：${resolved}`)
  }
  const real = realpathSync(resolved)
  const home = realpathSync(homedir())
  const blockedPrefixes = [
    '/etc',
    '/private/etc',
    '/System',
    '/Library',
    '/usr',
    '/bin',
    '/sbin',
    join(home, '.ssh'),
    join(home, '.aws'),
    join(home, '.gnupg'),
    join(home, '.kube'),
    join(home, '.config'),
    join(home, 'Library'),
  ]
  if (real === '/' || real === home || blockedPrefixes.some(p => real === p || real.startsWith(p + '/'))) {
    throw new Error(`安全拦截：禁止扫描系统目录、用户主根目录或凭据目录（${real}），请指向具体代码仓库目录`)
  }
  const repoMarkers = [
    '.git', 'package.json', 'pyproject.toml', 'requirements.txt',
    'go.mod', 'Cargo.toml', 'pom.xml', 'src', 'backend', 'app', 'web',
  ]
  if (!repoMarkers.some(m => existsSync(join(real, m)))) {
    throw new Error(`安全拦截：目标目录缺少代码仓库标识（如 .git / package.json / pyproject.toml / src / backend），已拒绝扫描：${real}`)
  }
  return real
}

/**
 * Universal Reference Repository Blueprint Teardown (v0.44):
 * Statically analyzes a verified local source repository (rejecting sensitive/non-code directories)
 * after stripping comments, computing calibrated complexity scores & 3-wave recommendations.
 */
export function analyzeReferenceRepoBlueprint(
  rawRepoPath: string,
  opts: { repoLabel?: string } = {},
): ReferenceRepoBlueprint {
  const repoPath = assertSafeSourceRepoPath(rawRepoPath)

  const repoName = (opts.repoLabel || basename(repoPath)).trim() || 'reference-repo'
  const files = walkSourceFiles(repoPath)

  let totalLines = 0
  let backendFiles = 0
  let backendLines = 0
  let frontendFiles = 0
  let frontendLines = 0
  let testFiles = 0
  let testLines = 0
  let routeCount = 0
  let tableOrModelCount = 0

  const digests: ReferenceModuleDigest[] = []
  const corpusSamples: string[] = []

  for (const rel of files) {
    const cat = classifyFile(rel)
    if (!cat) continue
    const full = join(repoPath, rel)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (st.size > 1024 * 1024) continue
    let content = ''
    try {
      content = readFileSync(full, 'utf8')
    } catch {
      continue
    }
    const ext = extname(rel).toLowerCase()
    const codeOnly = stripSourceComments(content, ext)
    const lines = content ? content.split(/\r?\n/).length : 0
    totalLines += lines
    const rCount = cat === 'backend' ? countRoutes(codeOnly) : 0
    const tCount = (cat === 'backend' || cat === 'schema') ? countTablesOrModels(codeOnly) : 0
    routeCount += rCount
    tableOrModelCount += tCount

    if (cat === 'backend') {
      backendFiles++
      backendLines += lines
    } else if (cat === 'frontend') {
      frontendFiles++
      frontendLines += lines
    } else if (cat === 'test') {
      testFiles++
      testLines += lines
    }

    digests.push({
      path: rel,
      category: cat,
      lines,
      exportsOrSymbols: extractSymbols(codeOnly, ext),
      routesCount: rCount,
    })

    if (corpusSamples.length < 120) {
      corpusSamples.push(codeOnly.slice(0, 12000))
    }
  }

  const joined = corpusSamples.join('\n')

  const depthSignals: ArchitecturalDepthSignals = {
    modularDomainEngines: backendFiles >= 6 && backendLines >= 1800,
    statefulGuardsAndLoopBreaker:
      /(?:unresolved_streak|loop[_-]?breaker|guardrail|pre[_-]?check|slot[_-]?clarif|ambiguity|entity[_-]?check|hallucination)/i.test(joined),
    optimisticConcurrencyAndIdempotency:
      /(?:optimistic|expected[_-]?version|version\s*\+\s*1|409\s*conflict|idempotency[_-]?key|action[_-]?token)/i.test(joined),
    nativeSearchAndScaleCorpus:
      /(?:\bfts5\b|\bbm25\b|\bpgvector\b|USING\s+GIN|tsvector|rrf|hybrid[_-]?search|seed_corpus)/i.test(joined),
    costAndQuotaShield:
      /(?:rate[_-]?limit|daily[_-]?budget|daily[_-]?quota|token[_-]?budget|response[_-]?cache|semantic[_-]?cache|cost[_-]?shield|\b429\b)/i.test(joined),
    multiRoleSandboxAndAuth:
      /(?:rbac|role[_-]?switch|sandbox[_-]?login|demo[_-]?role|\bjwt\b|\bhmac\b|x-role|tenant_id)/i.test(joined),
    generativeRichUiCards:
      /(?:rich[_-]?card|order[_-]?card|confirm[_-]?card|action[_-]?card|trace[_-]?strip|waterfall|internal[_-]?note|whisper)/i.test(joined),
    evalsAndLoadHarness:
      /(?:golden[_-]?set|eval[_-]?run|red[_-]?line|locust|load[_-]?test|benchmark|p95)/i.test(joined),
  }

  const activeSignalCount = Object.values(depthSignals).filter(Boolean).length
  const locPoints = totalLines >= 35000 ? 20 : totalLines >= 20000 ? 16 : totalLines >= 10000 ? 12 : totalLines >= 4000 ? 7 : totalLines >= 1500 ? 3 : 0
  const structurePoints =
    Math.min(12, Math.floor(backendFiles / 2)) +
    Math.min(6, Math.floor(routeCount / 8)) +
    Math.min(6, Math.floor(tableOrModelCount / 3))
  const complexityScore = Math.min(100, activeSignalCount * 7 + locPoints + structurePoints)

  const complexityTier: ReferenceRepoBlueprint['complexityTier'] =
    complexityScore >= 65 || totalLines >= 12000
      ? 'enterprise_deep'
      : complexityScore >= 35 || totalLines >= 3500
      ? 'production_modular'
      : 'mvp'

  const matchedPatternCodes = ['P15', 'P16', 'P18']
  if (depthSignals.statefulGuardsAndLoopBreaker || depthSignals.optimisticConcurrencyAndIdempotency) {
    matchedPatternCodes.push('P19')
  }
  if (depthSignals.costAndQuotaShield || depthSignals.multiRoleSandboxAndAuth) {
    matchedPatternCodes.push('P20')
  }
  if (depthSignals.modularDomainEngines || depthSignals.generativeRichUiCards || depthSignals.nativeSearchAndScaleCorpus) {
    matchedPatternCodes.push('P21')
  }

  const topModules = [...digests]
    .filter(d => d.category === 'backend' || d.category === 'frontend')
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 12)

  const recommendedSubSlicesPerHeavyPortal: 1 | 2 | 3 =
    complexityTier === 'enterprise_deep' ? 3 : complexityTier === 'production_modular' ? 2 : 1

  const suggestedWaves: SuggestedWaveBlueprint[] = [
    {
      waveNumber: 1,
      title: 'Wave 1 · 核心业务主干、原生倒排检索底座与宿主业务场景',
      theme: 'core_foundation_and_host_ui',
      focusPatterns: ['P16', 'P18', 'P21'],
      targetDeliverables: [
        '模块化领域目录（src/domains/*、src/routes-*、public/portal-*）与 SQLite FTS5 / 双模存储底座',
        '程序化多分类真实业务种子（src/seed.mjs）与零裸露 Markdown 的宿主业务场景 + 多端壳层',
      ],
    },
    {
      waveNumber: 2,
      title: 'Wave 2 · 前置防幻觉卫兵、多轮熔断状态机、乐观锁与生成式富业务卡片',
      theme: 'stateful_guards_and_rich_cards',
      focusPatterns: ['P13', 'P19', 'P21'],
      targetDeliverables: [
        '<2ms 前置数据库实体核验卫兵（0% 实体幻觉）、槽位澄清与 unresolved_streak >= 2 自动熔断升级',
        '数据库 version 乐观并发锁（409 Conflict / 在途异步任务防覆写）与 renderRichCard() 五类富业务卡片联动',
      ],
    },
    {
      waveNumber: 3,
      title: 'Wave 3 · 四层公网成本防刷盾、多角色沙箱门禁与离线红线/压测驾驶舱',
      theme: 'cost_shield_and_eval_governance',
      focusPatterns: ['P15', 'P17', 'P20'],
      targetDeliverables: [
        '持久化响应缓存 + 滑动限流 + 每日配额硬顶 + 本地零成本诚实降级（4-Layer Cost Shield）',
        '多角色一键沙箱体验切换栏 + NODE_ENV=production 密钥 Fail-Fast + 红线评测与延迟瀑布监控台',
      ],
    },
  ]

  const vaultDrafts: VaultPatternDraft[] = []
  if (depthSignals.statefulGuardsAndLoopBreaker || depthSignals.optimisticConcurrencyAndIdempotency) {
    vaultDrafts.push({
      role: 'engineering',
      kind: 'arch_primitive',
      title: `[标杆沉淀 · ${repoName}] 前置确定性卫兵、连续未决熔断与乐观锁并发防覆写架构`,
      summary: `提炼自 ${repoName}（${backendFiles} 个后端模块 / ${totalLines} LOC）：通过前置 DB 实体核验、多轮未决计数熔断与 version 乐观锁消除实体幻觉与并发脏写。`,
      domainTags: ['标杆拆解', repoName, '状态机卫兵', '乐观锁', '防幻觉'],
      coreMechanics: '1) 实体编号前置查库核验；2) unresolved_streak >= 2 触发带交接摘要的确定性升级；3) UPDATE ... WHERE id=? AND version=? 阻断过时异步写回。',
      acceptanceCriteria: '虚构单号 100% 确定性拒答不编造；连续 2 轮未决自动升级；并发旧版本更新返回 409 Conflict。',
    })
  }
  if (depthSignals.generativeRichUiCards || frontendLines >= 1500) {
    vaultDrafts.push({
      role: 'design',
      kind: 'ui_pattern',
      title: `[标杆沉淀 · ${repoName}] 宿主场景协同壳层与生成式富业务卡片交互模式`,
      summary: `提炼自 ${repoName}（前端 ${frontendLines} LOC）：将纯文本回复升级为已核验实体卡、actionToken 二次确认卡、步骤诊断卡与链路耗时瀑布条。`,
      domainTags: ['标杆拆解', repoName, '生成式富卡片', '紧凑工作台'],
      coreMechanics: '统一通过结构化 cards 载荷与 renderRichCard() 渲染实体核验、两步确认、流程步骤、Trace 耗时与内部便签。',
      acceptanceCriteria: '关键实体查询与高危写操作均渲染为可交互富业务卡片，并通过 Chrome CDP 审美与对比度门禁。',
    })
  }

  const signalLabels: [keyof ArchitecturalDepthSignals, string][] = [
    ['modularDomainEngines', '多模块领域解耦引擎'],
    ['statefulGuardsAndLoopBreaker', '前置防幻觉卫兵与连续未决熔断'],
    ['optimisticConcurrencyAndIdempotency', '乐观版本锁与幂等确认令牌'],
    ['nativeSearchAndScaleCorpus', '原生 FTS5/向量混合检索与规模语料'],
    ['costAndQuotaShield', '四层公网成本与配额防刷盾'],
    ['multiRoleSandboxAndAuth', '多角色一键沙箱与 RBAC 鉴权门'],
    ['generativeRichUiCards', '生成式富业务卡片与链路瀑布条'],
    ['evalsAndLoadHarness', '离线红线评测集与高并发压测舱'],
  ]
  const activeLabels = signalLabels.filter(([k]) => depthSignals[k]).map(([, label]) => label)

  const promptSummary = [
    `【标杆工程复杂度定标基线 · 对齐 ${repoName} (${complexityTier} · 评分 ${complexityScore}/100)】`,
    `- 标杆规模参考：共 ${files.length} 个源码文件 / ${totalLines.toLocaleString()} LOC（后端 ${backendFiles} 模块 ${backendLines.toLocaleString()} LOC · 前端 ${frontendFiles} 文件 ${frontendLines.toLocaleString()} LOC · 路由 ~${routeCount} 个 · 数据表/模型 ~${tableOrModelCount} 个）。`,
    `- 已识别并要求对齐的深水区能力信号（${activeLabels.length}/8）：${activeLabels.join('、') || '模块化分层与双轨测试'}（激活知识库模式：${matchedPatternCodes.join(' / ')}）。`,
    `- 拆单与实现硬约束：重度业务门户按每个故事 ${recommendedSubSlicesPerHeavyPortal} 个正交子切片拆解（独立 \`src/domains/*\` 领域内核 + \`src/guards/*\` 状态机/并发卫兵 + \`public/portal-*\` 富业务卡片视图），单文件严控 <=320 行，禁止把所有业务逻辑挤在单个浅层路由文件！`,
  ].join('\n')

  return {
    repoName,
    repoPath,
    analyzedAt: new Date().toISOString(),
    totals: {
      files: files.length,
      totalLines,
      backendFiles,
      backendLines,
      frontendFiles,
      frontendLines,
      testFiles,
      testLines,
      routeCount,
      tableOrModelCount,
    },
    complexityTier,
    complexityScore,
    depthSignals,
    matchedPatternCodes,
    topModules,
    recommendedPlanningBudget: {
      recommendedSubSlicesPerHeavyPortal,
      targetModuleMaxLines: 320,
      enforceFourDimensionalDesignContract: complexityTier !== 'mvp',
      enforceAdversarialQaDepth: complexityTier !== 'mvp',
      recommendedWaveCount: complexityTier === 'enterprise_deep' ? 3 : complexityTier === 'production_modular' ? 2 : 1,
    },
    suggestedWaves,
    vaultDrafts,
    promptSummary,
  }
}
