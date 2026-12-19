import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'

export type WorkspaceFileEntry = {
  path: string
  name: string
  dir: string
  size: number
  ext: string
  kind: 'doc' | 'code' | 'test' | 'config' | 'asset'
  mtimeMs: number
}

export type WorkspaceFileContent = {
  path: string
  absPath: string
  name: string
  ext: string
  size: number
  lines: number
  truncated: boolean
  isBinary: boolean
  language: string
  content: string
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  'coverage',
  '.turbo',
])

const BLOCKED_BASENAME_RX = /^(?:\.env(?:\..+)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_rsa.*|id_ed25519.*|.*\.sqlite(?:-wal|-shm)?|service-lock\.sqlite.*)$/i

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.dmg', '.pkg',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.mov', '.wav', '.webm', '.avi',
  '.sqlite', '.db', '.wasm', '.exe', '.dll', '.dylib', '.so',
])

const MAX_LIST_FILES = 600
const MAX_READ_BYTES = 256 * 1024

function isBlockedRelativePath(relPosix: string): boolean {
  const parts = relPosix.split('/').filter(Boolean)
  for (const part of parts) {
    if (SKIP_DIRS.has(part)) return true
    if (BLOCKED_BASENAME_RX.test(part)) return true
  }
  return false
}

export function resolveContainedProjectPath(
  allowedRoots: string[],
  rawRelPath: string,
  opts: { allowRootDir?: boolean } = {},
): { rootDir: string; absPath: string; relPath: string } {
  const cleanRoots = allowedRoots
    .filter(r => typeof r === 'string' && r.trim() && existsSync(r))
    .map(r => realpathSync(r))
  if (!cleanRoots.length) throw new Error('项目尚未绑定有效的本地目录')

  const rel = String(rawRelPath ?? '').trim().replaceAll('\\', '/').replace(/^\/+/, '')
  if (!rel) {
    if (opts.allowRootDir) {
      return { rootDir: cleanRoots[0], absPath: cleanRoots[0], relPath: '' }
    }
    throw new Error('缺少文件路径')
  }
  if (rel.includes('\0') || rel.split('/').includes('..')) {
    throw new Error('安全拦截：不允许使用上级目录跳转路径')
  }
  if (isBlockedRelativePath(rel)) {
    throw new Error(`安全拦截：不允许访问敏感或受保护路径（${rel}）`)
  }

  for (const rootDir of cleanRoots) {
    const candidate = resolve(rootDir, rel)
    if (!existsSync(candidate)) continue
    const real = realpathSync(candidate)
    const backRel = relative(rootDir, real).split('\\').join('/')
    if (backRel === '..' || backRel.startsWith('../') || backRel.startsWith('/')) {
      throw new Error('安全拦截：符号链接指向项目目录之外')
    }
    if (backRel && isBlockedRelativePath(backRel)) {
      throw new Error(`安全拦截：解析后的路径命中受保护文件（${backRel}）`)
    }
    return { rootDir, absPath: real, relPath: backRel }
  }
  throw new Error(`找不到项目文件：${rel}`)
}

function classifyFileKind(relPath: string, ext: string): WorkspaceFileEntry['kind'] {
  if (/^(?:test|tests|__tests__)\/|\.(?:test|spec)\.[a-z]+$/i.test(relPath)) return 'test'
  if (['.md', '.mdx', '.txt', '.rst', '.adoc'].includes(ext) || relPath.startsWith('docs/')) return 'doc'
  if (['.json', '.yml', '.yaml', '.toml', '.ini', '.conf', '.lock'].includes(ext) || /^(?:package\.json|tsconfig\.json|Dockerfile|Makefile)$/i.test(basename(relPath))) return 'config'
  if (['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '.py', '.go', '.rs', '.java', '.sql', '.html', '.css', '.scss', '.sh', '.vue', '.svelte'].includes(ext)) return 'code'
  return 'asset'
}

function detectLanguage(ext: string, name: string): string {
  const map: Record<string, string> = {
    '.ts': 'typescript',
    '.tsx': 'tsx',
    '.js': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.jsx': 'jsx',
    '.json': 'json',
    '.md': 'markdown',
    '.html': 'html',
    '.css': 'css',
    '.sql': 'sql',
    '.py': 'python',
    '.go': 'go',
    '.rs': 'rust',
    '.sh': 'bash',
    '.yml': 'yaml',
    '.yaml': 'yaml',
    '.xml': 'xml',
    '.svg': 'svg',
    '.csv': 'csv',
    '.txt': 'text',
  }
  if (map[ext]) return map[ext]
  if (/^dockerfile$/i.test(name)) return 'dockerfile'
  return 'text'
}

export function listWorkspaceFiles(
  rootDir: string,
  opts: { query?: string; limit?: number } = {},
): WorkspaceFileEntry[] {
  if (!rootDir || !existsSync(rootDir)) return []
  const realRoot = realpathSync(rootDir)
  const limit = Math.min(MAX_LIST_FILES, Math.max(20, opts.limit ?? MAX_LIST_FILES))
  const q = String(opts.query ?? '').trim().toLowerCase()
  const out: WorkspaceFileEntry[] = []

  const walk = (absDir: string, depth: number) => {
    if (out.length >= limit || depth > 8) return
    let entries
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const ent of entries) {
      if (out.length >= limit) break
      if (SKIP_DIRS.has(ent.name) || BLOCKED_BASENAME_RX.test(ent.name)) continue
      if (ent.name.startsWith('.') && !['.gitignore', '.editorconfig', '.npmrc'].includes(ent.name)) continue
      const full = join(absDir, ent.name)
      const rel = relative(realRoot, full).split('\\').join('/')
      if (ent.isDirectory()) {
        walk(full, depth + 1)
      } else if (ent.isFile()) {
        if (q && !rel.toLowerCase().includes(q)) continue
        try {
          const st = statSync(full)
          const ext = extname(ent.name).toLowerCase()
          const dirPart = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
          out.push({
            path: rel,
            name: ent.name,
            dir: dirPart,
            size: st.size,
            ext,
            kind: classifyFileKind(rel, ext),
            mtimeMs: Math.round(st.mtimeMs),
          })
        } catch {
          // skip unreadable file
        }
      }
    }
  }

  walk(realRoot, 0)
  return out
}

export function readWorkspaceFile(allowedRoots: string[], rawRelPath: string): WorkspaceFileContent {
  const { absPath, relPath } = resolveContainedProjectPath(allowedRoots, rawRelPath)
  const st = statSync(absPath)
  if (!st.isFile()) throw new Error(`目标路径不是普通文件：${relPath}`)
  const name = basename(absPath)
  const ext = extname(name).toLowerCase()
  const language = detectLanguage(ext, name)

  if (BINARY_EXTS.has(ext)) {
    return {
      path: relPath,
      absPath,
      name,
      ext,
      size: st.size,
      lines: 0,
      truncated: false,
      isBinary: true,
      language,
      content: '',
    }
  }

  const rawBuf = readFileSync(absPath)
  const sampleLen = Math.min(rawBuf.length, 4096)
  let nulCount = 0
  for (let i = 0; i < sampleLen; i++) {
    if (rawBuf[i] === 0) nulCount++
  }
  if (nulCount > 0) {
    return {
      path: relPath,
      absPath,
      name,
      ext,
      size: st.size,
      lines: 0,
      truncated: false,
      isBinary: true,
      language,
      content: '',
    }
  }

  const truncated = rawBuf.length > MAX_READ_BYTES
  const textContent = (truncated ? rawBuf.subarray(0, MAX_READ_BYTES) : rawBuf).toString('utf8')
  const lines = textContent ? textContent.split('\n').length : 0
  return {
    path: relPath,
    absPath,
    name,
    ext,
    size: st.size,
    lines,
    truncated,
    isBinary: false,
    language,
    content: textContent,
  }
}

export type WorkspaceDiffFile = {
  path: string
  status: 'M' | 'A' | 'D' | 'R' | '?'
  additions: number
  deletions: number
  isBinary: boolean
  diff: string
  truncated: boolean
}

export type WorkspaceGitDiffReport = {
  isGitRepo: boolean
  rootDirectory: string
  branch: string
  headSha: string
  mode: 'working_tree' | 'commit_range'
  baseRef: string
  headRef: string
  files: WorkspaceDiffFile[]
  totalAdditions: number
  totalDeletions: number
  truncatedFiles: number
}

const MAX_DIFF_BYTES_PER_FILE = 120 * 1024
const MAX_DIFF_FILES = 120
const SAFE_GIT_REF_RX = /^(?:HEAD(?:~\d+)?|[0-9a-f]{7,40})$/i

function runGitText(cwd: string, args: string[], timeout = 10000): { ok: boolean; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_COMMON_DIR
  try {
    const stdout = execFileSync('git', ['-C', cwd, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      env,
      encoding: 'utf8',
    })
    return { ok: true, stdout, stderr: '' }
  } catch (err) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string }
    return {
      ok: false,
      stdout: typeof e.stdout === 'string' ? e.stdout : (e.stdout ? e.stdout.toString('utf8') : ''),
      stderr: typeof e.stderr === 'string' ? e.stderr : (e.stderr ? e.stderr.toString('utf8') : (e.message ?? '')),
    }
  }
}

function isSensitiveRelPath(relPath: string): boolean {
  const parts = relPath.replaceAll('\\', '/').split('/').filter(Boolean)
  if (!parts.length) return true
  if (parts.some(p => SKIP_DIRS.has(p) || p === '..')) return true
  return BLOCKED_BASENAME_RX.test(parts[parts.length - 1])
}

function buildUntrackedUnifiedDiff(absRoot: string, relPath: string): { diff: string; additions: number; isBinary: boolean; truncated: boolean } {
  try {
    const abs = resolve(absRoot, relPath)
    const st = statSync(abs)
    if (!st.isFile()) return { diff: '', additions: 0, isBinary: false, truncated: false }
    const ext = extname(relPath).toLowerCase()
    if (BINARY_EXTS.has(ext)) return { diff: `Binary file ${relPath} added (${st.size} bytes)`, additions: 0, isBinary: true, truncated: false }
    const buf = readFileSync(abs)
    for (let i = 0; i < Math.min(buf.length, 4096); i++) {
      if (buf[i] === 0) return { diff: `Binary file ${relPath} added (${st.size} bytes)`, additions: 0, isBinary: true, truncated: false }
    }
    const truncated = buf.length > MAX_DIFF_BYTES_PER_FILE
    const text = (truncated ? buf.subarray(0, MAX_DIFF_BYTES_PER_FILE) : buf).toString('utf8')
    const lines = text.split('\n')
    const header = `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n`
    const body = lines.map(l => `+${l}`).join('\n')
    return { diff: header + body, additions: lines.length, isBinary: false, truncated }
  } catch {
    return { diff: '', additions: 0, isBinary: false, truncated: false }
  }
}

export function inspectWorkspaceGitDiff(
  rootDir: string,
  options: { baseRef?: string; headRef?: string; path?: string } = {},
): WorkspaceGitDiffReport {
  const empty: WorkspaceGitDiffReport = {
    isGitRepo: false,
    rootDirectory: rootDir || '',
    branch: '',
    headSha: '',
    mode: 'working_tree',
    baseRef: '',
    headRef: '',
    files: [],
    totalAdditions: 0,
    totalDeletions: 0,
    truncatedFiles: 0,
  }
  if (!rootDir || !existsSync(rootDir)) return empty
  let canonicalRoot: string
  try {
    canonicalRoot = realpathSync(resolve(rootDir))
    if (!statSync(canonicalRoot).isDirectory()) return empty
  } catch {
    return empty
  }

  const topCheck = runGitText(canonicalRoot, ['rev-parse', '--is-inside-work-tree'])
  if (!topCheck.ok || topCheck.stdout.trim() !== 'true') return { ...empty, rootDirectory: canonicalRoot }

  const branchRes = runGitText(canonicalRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const headRes = runGitText(canonicalRoot, ['rev-parse', '--short=12', 'HEAD'])
  const hasHead = headRes.ok && Boolean(headRes.stdout.trim())
  const branch = branchRes.ok ? branchRes.stdout.trim() : ''
  const headSha = hasHead ? headRes.stdout.trim() : ''

  const rawBase = (options.baseRef ?? '').trim()
  const rawHead = (options.headRef ?? '').trim()
  const filterPath = (options.path ?? '').trim().replace(/^\/+/, '')

  const files: WorkspaceDiffFile[] = []
  let totalAdditions = 0
  let totalDeletions = 0
  let truncatedFiles = 0

  if (rawHead) {
    if (!SAFE_GIT_REF_RX.test(rawHead)) throw new Error('无效的 Git 提交标识（headRef）')
    if (rawBase && !SAFE_GIT_REF_RX.test(rawBase)) throw new Error('无效的 Git 基线标识（baseRef）')
    const resolvedBase = rawBase || (runGitText(canonicalRoot, ['rev-parse', '--verify', `${rawHead}~1`]).ok ? `${rawHead}~1` : '')
    const nameStatusArgs = resolvedBase
      ? ['diff', '--name-status', '--no-renames', resolvedBase, rawHead]
      : ['diff-tree', '--no-commit-id', '--name-status', '-r', '--root', rawHead]
    const numstatArgs = resolvedBase
      ? ['diff', '--numstat', '--no-renames', resolvedBase, rawHead]
      : ['diff-tree', '--no-commit-id', '--numstat', '-r', '--root', rawHead]
    const nsRes = runGitText(canonicalRoot, nameStatusArgs)
    const numRes = runGitText(canonicalRoot, numstatArgs)
    const statsMap = new Map<string, { additions: number; deletions: number; isBinary: boolean }>()
    for (const line of numRes.stdout.split('\n')) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/)
      if (!m) continue
      const isBinary = m[1] === '-' || m[2] === '-'
      statsMap.set(m[3].trim(), {
        additions: isBinary ? 0 : Number(m[1]),
        deletions: isBinary ? 0 : Number(m[2]),
        isBinary,
      })
    }
    const entries: { status: 'M' | 'A' | 'D' | 'R'; path: string }[] = []
    for (const line of nsRes.stdout.split('\n')) {
      const m = line.match(/^([MADR])[0-9]*\t(.+)$/)
      if (!m) continue
      const p = m[2].trim()
      if (isSensitiveRelPath(p)) continue
      if (filterPath && p !== filterPath) continue
      entries.push({ status: m[1] as 'M' | 'A' | 'D' | 'R', path: p })
    }
    if (entries.length > MAX_DIFF_FILES) truncatedFiles = entries.length - MAX_DIFF_FILES
    for (const ent of entries.slice(0, MAX_DIFF_FILES)) {
      const st = statsMap.get(ent.path) ?? { additions: 0, deletions: 0, isBinary: false }
      totalAdditions += st.additions
      totalDeletions += st.deletions
      const diffArgs = resolvedBase
        ? ['diff', '--no-color', '-U3', resolvedBase, rawHead, '--', ent.path]
        : ['show', '--no-color', '--format=', '-U3', rawHead, '--', ent.path]
      const dRes = runGitText(canonicalRoot, diffArgs)
      const rawDiff = dRes.stdout || ''
      const truncated = Buffer.byteLength(rawDiff, 'utf8') > MAX_DIFF_BYTES_PER_FILE
      const diff = truncated ? rawDiff.slice(0, MAX_DIFF_BYTES_PER_FILE) + '\n... (Diff 过长已截断)' : rawDiff
      files.push({
        path: ent.path,
        status: ent.status,
        additions: st.additions,
        deletions: st.deletions,
        isBinary: st.isBinary,
        diff,
        truncated,
      })
    }
    return {
      isGitRepo: true,
      rootDirectory: canonicalRoot,
      branch,
      headSha,
      mode: 'commit_range',
      baseRef: resolvedBase,
      headRef: rawHead,
      files,
      totalAdditions,
      totalDeletions,
      truncatedFiles,
    }
  }

  // Working tree diff against HEAD (plus untracked files)
  const porcelain = runGitText(canonicalRoot, ['status', '--porcelain=v1', '-uall'])
  const numstatArgs = hasHead ? ['diff', '--numstat', 'HEAD'] : ['diff', '--numstat']
  const numRes = runGitText(canonicalRoot, numstatArgs)
  const statsMap = new Map<string, { additions: number; deletions: number; isBinary: boolean }>()
  for (const line of numRes.stdout.split('\n')) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/)
    if (!m) continue
    const isBinary = m[1] === '-' || m[2] === '-'
    statsMap.set(m[3].trim(), {
      additions: isBinary ? 0 : Number(m[1]),
      deletions: isBinary ? 0 : Number(m[2]),
      isBinary,
    })
  }

  const candidates: { status: 'M' | 'A' | 'D' | 'R' | '?'; path: string }[] = []
  for (const line of porcelain.stdout.split('\n')) {
    if (line.length < 4) continue
    const xy = line.slice(0, 2)
    let p = line.slice(3).trim()
    if (p.includes(' -> ')) p = p.split(' -> ').pop()!.trim()
    if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1)
    if (isSensitiveRelPath(p)) continue
    if (filterPath && p !== filterPath) continue
    const status: 'M' | 'A' | 'D' | 'R' | '?' =
      xy === '??' ? '?' : xy.includes('A') ? 'A' : xy.includes('D') ? 'D' : xy.includes('R') ? 'R' : 'M'
    candidates.push({ status, path: p })
  }

  if (candidates.length > MAX_DIFF_FILES) truncatedFiles = candidates.length - MAX_DIFF_FILES
  for (const cand of candidates.slice(0, MAX_DIFF_FILES)) {
    if (cand.status === '?') {
      const u = buildUntrackedUnifiedDiff(canonicalRoot, cand.path)
      totalAdditions += u.additions
      files.push({
        path: cand.path,
        status: '?',
        additions: u.additions,
        deletions: 0,
        isBinary: u.isBinary,
        diff: u.diff,
        truncated: u.truncated,
      })
      continue
    }
    const st = statsMap.get(cand.path) ?? { additions: 0, deletions: 0, isBinary: false }
    totalAdditions += st.additions
    totalDeletions += st.deletions
    const diffArgs = hasHead
      ? ['diff', '--no-color', '-U3', 'HEAD', '--', cand.path]
      : ['diff', '--no-color', '-U3', '--', cand.path]
    const dRes = runGitText(canonicalRoot, diffArgs)
    const rawDiff = dRes.stdout || ''
    const truncated = Buffer.byteLength(rawDiff, 'utf8') > MAX_DIFF_BYTES_PER_FILE
    const diff = truncated ? rawDiff.slice(0, MAX_DIFF_BYTES_PER_FILE) + '\n... (Diff 过长已截断)' : rawDiff
    files.push({
      path: cand.path,
      status: cand.status,
      additions: st.additions,
      deletions: st.deletions,
      isBinary: st.isBinary,
      diff,
      truncated,
    })
  }

  return {
    isGitRepo: true,
    rootDirectory: canonicalRoot,
    branch,
    headSha,
    mode: 'working_tree',
    baseRef: hasHead ? 'HEAD' : '',
    headRef: 'WORKTREE',
    files,
    totalAdditions,
    totalDeletions,
    truncatedFiles,
  }
}

export function revertWorkspaceSliceCommit(
  repoDir: string,
  commitSha: string,
): { ok: true; revertedCommit: string; newHeadSha: string; message: string } {
  const cleanSha = String(commitSha || '').trim()
  if (!/^[0-9a-f]{7,40}$/i.test(cleanSha)) throw new Error('无效的提交哈希（需要 7–40 位十六进制 SHA）')
  if (!repoDir || !existsSync(repoDir)) throw new Error('项目仓库目录不存在')
  const canonicalRoot = realpathSync(resolve(repoDir))
  const statusRes = runGitText(canonicalRoot, ['status', '--porcelain'])
  if (!statusRes.ok) throw new Error('目标目录不是有效的 Git 仓库')
  if (statusRes.stdout.trim()) {
    throw new Error('仓库当前存在未提交变更，为避免覆盖本地改动，请先提交或暂存后再执行安全回滚')
  }
  const verifyRes = runGitText(canonicalRoot, ['rev-parse', '--verify', `${cleanSha}^{commit}`])
  if (!verifyRes.ok) throw new Error(`仓库中找不到提交 ${cleanSha}（可能尚未同步回主仓库）`)
  const fullSha = verifyRes.stdout.trim()
  const revRes = runGitText(canonicalRoot, ['-c', 'commit.gpgsign=false', 'revert', '--no-edit', fullSha], 15000)
  if (!revRes.ok) {
    runGitText(canonicalRoot, ['revert', '--abort'])
    throw new Error(`安全回滚存在合并冲突，已自动中止并保持仓库原状：${revRes.stderr.trim().slice(0, 220)}`)
  }
  const newHead = runGitText(canonicalRoot, ['rev-parse', '--short=12', 'HEAD']).stdout.trim()
  return {
    ok: true,
    revertedCommit: fullSha.slice(0, 12),
    newHeadSha: newHead,
    message: `已通过非破坏性 git revert 安全回滚提交 ${fullSha.slice(0, 12)}，新提交为 ${newHead}`,
  }
}

export function openWorkspacePathOnHost(
  allowedRoots: string[],
  rawRelPath: string,
  mode: 'reveal' | 'open' | 'editor' = 'reveal',
): { ok: true; mode: string; path: string; absPath: string; command: string; dryRun: boolean } {
  const { absPath, relPath } = resolveContainedProjectPath(allowedRoots, rawRelPath, { allowRootDir: true })
  const dryRun = process.env.BENCH_DISABLE_HOST_OPEN === '1'
  let bin = 'open'
  let args: string[] = []

  if (process.platform === 'darwin') {
    if (mode === 'reveal') {
      bin = 'open'
      args = relPath ? ['-R', absPath] : [absPath]
    } else if (mode === 'editor') {
      const editorBins = ['/usr/local/bin/cursor', '/opt/homebrew/bin/cursor', '/usr/local/bin/code', '/opt/homebrew/bin/code']
      const found = editorBins.find(p => existsSync(p))
      if (found) {
        bin = found
        args = [absPath]
      } else {
        bin = 'open'
        args = ['-t', absPath]
      }
    } else {
      bin = 'open'
      args = [absPath]
    }
  } else if (process.platform === 'linux') {
    bin = 'xdg-open'
    args = [absPath]
  } else {
    throw new Error(`当前操作系统暂不支持一键打开本机文件：${process.platform}`)
  }

  if (!dryRun) {
    const child = spawn(bin, args, { detached: true, stdio: 'ignore' })
    child.unref()
  }
  return {
    ok: true,
    mode,
    path: relPath || '.',
    absPath,
    command: `${bin} ${args.join(' ')}`,
    dryRun,
  }
}
