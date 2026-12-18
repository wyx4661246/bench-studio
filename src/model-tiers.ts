export type ModelTier = 'L3' | 'L2' | 'L1' | 'non_chat'

export type ModelBenchmark = {
  ok: boolean
  ttftMs: number
  supportsTools: boolean
  supportsReasoning: boolean
  testedAt: string
  error?: string
}

export type ModelCatalogEntry = {
  id: string
  chat: boolean
  tier: ModelTier
  tierLabel: string
  score: number
  reasoning: boolean
  recommendedRoles: string[]
  benchmark?: ModelBenchmark
}

const NON_CHAT_PATTERN = /(asr|tts|ocr|embedding|embed|rerank|whisper|dall-e|moderation|search|fetch|flux|midjourney|sora|veo|imagen|speech|audio|transcribe|realtime)/i

const L3_PATTERN = /(pro\b|-pro|opus|reasoner|\br1\b|\bo1\b|\bo3\b|\bo4\b|gpt-5|codex|thinking|claude-4|glm-5(?:\.\d+)?(?:$|[^a-z])|qwen3-max|qwen-max|gemini-2\.5-pro|gemini-3-pro)/i
const L1_PATTERN = /(flash|mini|haiku|\bair\b|lite|nano|instant|small|fast|turbo|8b|7b|4b|3b)/i
const L2_PATTERN = /(sonnet|coder|deepseek-chat|deepseek-v[34]|gpt-4\.1|gpt-4o|glm-4\.[67]|plus|kimi-k2|qwen3|mistral-large|gemini-2\.5)/i

const TIER_LABELS: Record<ModelTier, string> = {
  L3: 'L3 旗舰推理',
  L2: 'L2 均衡主力',
  L1: 'L1 极速交互',
  non_chat: '专用/非对话',
}

const TIER_RANK: Record<ModelTier, number> = {
  L3: 3,
  L2: 2,
  L1: 1,
  non_chat: 0,
}

function versionBoost(id: string): number {
  const lower = id.toLowerCase()
  let boost = 0
  if (/v4\.1|5\.1|4\.5|3\.7/.test(lower)) boost += 3
  else if (/v4|gpt-5|glm-5|claude-4|o3/.test(lower)) boost += 2
  else if (/v3|4\.7|4\.1/.test(lower)) boost += 1
  // Prefer canonical aliases over dated snapshot suffixes like -1017 or -20250514
  if (/(?:-\d{4}|-\d{8})$/.test(lower)) boost -= 2
  return boost
}

export function classifyModel(rawId: string, benchmark?: ModelBenchmark): ModelCatalogEntry {
  const id = String(rawId).trim()
  if (NON_CHAT_PATTERN.test(id)) {
    return {
      id,
      chat: false,
      tier: 'non_chat',
      tierLabel: TIER_LABELS.non_chat,
      score: 0,
      reasoning: false,
      recommendedRoles: [],
      ...(benchmark ? { benchmark } : {}),
    }
  }

  let tier: ModelTier
  let baseScore: number
  let reasoning = false
  let recommendedRoles: string[]

  // Check L1 before L3 only when explicitly marked fast/flash/turbo/mini (e.g., glm-5-turbo or deepseek-v4.1-flash)
  if (L1_PATTERN.test(id) && !/(reasoner|opus|pro\b|-pro)/i.test(id)) {
    tier = 'L1'
    baseScore = 60
    reasoning = false
    recommendedRoles = ['pm', 'ops']
  } else if (L3_PATTERN.test(id)) {
    tier = 'L3'
    baseScore = 92
    reasoning = true
    recommendedRoles = ['engineering', 'product', 'qa', 'design']
  } else if (L2_PATTERN.test(id)) {
    tier = 'L2'
    baseScore = 78
    reasoning = /deepseek|sonnet|coder/i.test(id)
    recommendedRoles = ['engineering', 'product', 'qa', 'design', 'ops']
  } else {
    tier = 'L2'
    baseScore = 70
    reasoning = false
    recommendedRoles = ['product', 'design', 'ops', 'pm']
  }

  let score = Math.max(10, Math.min(99, baseScore + versionBoost(id)))

  if (benchmark) {
    if (!benchmark.ok) {
      score = Math.max(5, score - 40)
    } else {
      if (benchmark.supportsReasoning) reasoning = true
      if (benchmark.supportsTools) score = Math.min(100, score + 3)
      else {
        score = Math.max(10, score - 18)
        recommendedRoles = recommendedRoles.filter(r => r !== 'engineering')
      }
      if (tier === 'L1' && benchmark.ttftMs > 0 && benchmark.ttftMs < 2500) {
        score = Math.min(100, score + 3)
      }
    }
  }

  return {
    id,
    chat: true,
    tier,
    tierLabel: TIER_LABELS[tier],
    score,
    reasoning,
    recommendedRoles,
    ...(benchmark ? { benchmark } : {}),
  }
}

export function enrichCatalog(
  raw: { id: string; chat?: boolean; benchmark?: ModelBenchmark }[],
  existing: ModelCatalogEntry[] = [],
): ModelCatalogEntry[] {
  const existingBench = new Map<string, ModelBenchmark>()
  for (const item of existing) {
    if (item.benchmark) existingBench.set(item.id, item.benchmark)
  }
  const seen = new Set<string>()
  const out: ModelCatalogEntry[] = []
  for (const item of raw) {
    const id = String(item.id || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const bench = item.benchmark ?? existingBench.get(id)
    const classified = classifyModel(id, bench)
    if (item.chat === false) {
      classified.chat = false
      classified.tier = 'non_chat'
      classified.tierLabel = TIER_LABELS.non_chat
      classified.score = 0
      classified.recommendedRoles = []
    }
    out.push(classified)
  }
  return out.sort((a, b) =>
    (TIER_RANK[b.tier] - TIER_RANK[a.tier]) ||
    (b.score - a.score) ||
    a.id.localeCompare(b.id),
  )
}

export function rolePreferredTier(roleId: string): ModelTier {
  if (['engineering', 'product', 'qa', 'design'].includes(roleId)) return 'L3'
  return 'L1'
}

export type RoleBindingRecommendation = {
  roleId: string
  model: string
  tier: ModelTier
  tierLabel: string
  thinking: boolean
  reason: string
}

export function recommendBindingsForRoles(
  catalog: ModelCatalogEntry[],
  defaultModel: string,
  roleIds: string[],
): RoleBindingRecommendation[] {
  const chatModels = catalog.filter(m => m.chat)
  const toolCapable = chatModels.filter(m => m.benchmark?.supportsTools !== false)
  const pool = toolCapable.length ? toolCapable : chatModels

  const bestL3 = pool.find(m => m.tier === 'L3') ?? pool.find(m => m.tier === 'L2') ?? pool[0]
  const bestL2 = pool.find(m => m.tier === 'L2') ?? bestL3
  const bestL1 = chatModels.find(m => m.tier === 'L1') ?? bestL2 ?? pool[0]

  const fallbackEntry = classifyModel(defaultModel)

  return roleIds.map(roleId => {
    const preferred = rolePreferredTier(roleId)
    if (preferred === 'L3') {
      const chosen = bestL3 ?? fallbackEntry
      return {
        roleId,
        model: chosen.id,
        tier: chosen.tier,
        tierLabel: chosen.tierLabel,
        thinking: chosen.reasoning || chosen.tier === 'L3',
        reason: chosen.tier === 'L3' ? '深度推理与多步工具调用优先' : '当前目录无 L3，自动选用最高分模型',
      }
    }
    const chosen = bestL1 ?? fallbackEntry
    return {
      roleId,
      model: chosen.id,
      tier: chosen.tier,
      tierLabel: chosen.tierLabel,
      thinking: false,
      reason: chosen.tier === 'L1' ? '低延迟流式响应优先' : '当前目录无 L1，沿用主力模型',
    }
  })
}

export function pickEscalationModel(
  catalog: ModelCatalogEntry[],
  currentModel: string,
): ModelCatalogEntry | null {
  const current = catalog.find(m => m.id === currentModel) ?? classifyModel(currentModel)
  const candidates = catalog.filter(m =>
    m.chat &&
    m.id !== currentModel &&
    m.benchmark?.ok !== false &&
    m.benchmark?.supportsTools !== false,
  )
  const bestL3 = candidates.find(m => m.tier === 'L3')
  if (!bestL3) return null
  if (TIER_RANK[current.tier] < TIER_RANK.L3) return bestL3
  // Already on L3: only escalate if another L3 has significantly higher score (+6)
  if (bestL3.score >= current.score + 6) return bestL3
  return null
}

export function selectBenchmarkCandidates(catalog: ModelCatalogEntry[], defaultModel: string): string[] {
  const chat = catalog.filter(m => m.chat)
  const picked: string[] = []
  const push = (id?: string) => {
    if (id && !picked.includes(id)) picked.push(id)
  }
  push(chat.find(m => m.tier === 'L3')?.id)
  push(chat.find(m => m.tier === 'L1')?.id)
  push(defaultModel)
  return picked.slice(0, 3)
}
