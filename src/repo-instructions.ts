import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

export const REPO_INSTRUCTION_CANDIDATES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.cursorrules',
  '.github/copilot-instructions.md',
] as const

export type RepoInstructionFile = {
  path: string
  bytes: number
  truncated: boolean
  excerpt: string
}

export type RepoInstructionsBundle = {
  files: RepoInstructionFile[]
  totalBytes: number
  combinedPrompt: string
}

const MAX_PER_FILE_CHARS = 5000
const MAX_TOTAL_CHARS = 14000
const SKIP_SCAN_DIRS = new Set([
  '.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.nuxt', 'target', 'coverage',
])

function discoverInstructionRelativePaths(canonicalRoot: string): string[] {
  const ordered: string[] = [...REPO_INSTRUCTION_CANDIDATES]
  const seen = new Set<string>(ordered)
  const addIfAbsent = (rel: string) => {
    if (!seen.has(rel)) {
      seen.add(rel)
      ordered.push(rel)
    }
  }

  // .claude/rules/*.md (standard rule fragments)
  const rulesDir = join(canonicalRoot, '.claude', 'rules')
  if (existsSync(rulesDir)) {
    try {
      for (const ent of readdirSync(rulesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (ent.isFile() && /\.md$/i.test(ent.name)) {
          addIfAbsent(`.claude/rules/${ent.name}`)
        }
      }
    } catch { /* ignore */ }
  }

  // Monorepo nested AGENTS.md / CLAUDE.md (depth <= 2)
  const scanSubdirs = (dir: string, relPrefix: string, depth: number) => {
    if (depth > 2) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || SKIP_SCAN_DIRS.has(ent.name)) continue
      const nextRel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name
      const nextAbs = join(dir, ent.name)
      for (const target of ['AGENTS.md', 'CLAUDE.md']) {
        if (existsSync(join(nextAbs, target))) addIfAbsent(`${nextRel}/${target}`)
      }
      if (depth < 2) scanSubdirs(nextAbs, nextRel, depth + 1)
    }
  }
  scanSubdirs(canonicalRoot, '', 1)
  return ordered
}

/**
 * Safely discovers and loads standard repository-level AI engineering instruction files
 * (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `.github/copilot-instructions.md`,
 * `.claude/rules/*.md`, and nested package `AGENTS.md`) strictly contained within `repoRoot`
 * (blocking symlink escapes and oversized files).
 */
export function loadRepoAgentInstructions(repoRoot: string | null | undefined): RepoInstructionsBundle {
  const empty: RepoInstructionsBundle = { files: [], totalBytes: 0, combinedPrompt: '' }
  if (!repoRoot || !existsSync(repoRoot)) return empty

  let canonicalRoot: string
  try {
    canonicalRoot = realpathSync(resolve(repoRoot))
    if (!statSync(canonicalRoot).isDirectory()) return empty
  } catch {
    return empty
  }

  const files: RepoInstructionFile[] = []
  const sections: string[] = []
  let usedChars = 0
  let totalBytes = 0

  for (const rel of discoverInstructionRelativePaths(canonicalRoot)) {
    if (usedChars >= MAX_TOTAL_CHARS) break
    const candidate = join(canonicalRoot, rel)
    if (!existsSync(candidate)) continue
    try {
      const realFile = realpathSync(candidate)
      if (realFile !== canonicalRoot && !realFile.startsWith(canonicalRoot + sep)) continue
      const st = statSync(realFile)
      if (!st.isFile() || st.size === 0 || st.size > 256 * 1024) continue
      const raw = readFileSync(realFile, 'utf8').trim()
      if (!raw) continue
      const remaining = Math.max(0, MAX_TOTAL_CHARS - usedChars)
      const cap = Math.min(MAX_PER_FILE_CHARS, remaining)
      const truncated = raw.length > cap
      const body = truncated ? `${raw.slice(0, cap)}\n...(已截断，完整内容请查阅 ${rel})` : raw
      const normRel = relative(canonicalRoot, realFile).split(sep).join('/')
      files.push({
        path: normRel,
        bytes: st.size,
        truncated,
        excerpt: raw.slice(0, 180).replace(/\s+/g, ' '),
      })
      totalBytes += st.size
      usedChars += body.length
      sections.push(`### ${normRel}\n${body}`)
    } catch {
      // ignore unreadable candidate
    }
  }

  if (!files.length) return empty
  const combinedPrompt = [
    `【仓库内置工程规范自动继承（已加载 ${files.map(f => f.path).join('、')}）】`,
    '以下规范来自目标代码仓库的 AI 工程约束文件，请在本轮分析、编码与验收中严格遵守：',
    sections.join('\n\n'),
  ].join('\n\n')

  return { files, totalBytes, combinedPrompt }
}
