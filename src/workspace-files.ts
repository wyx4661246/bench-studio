import { spawn } from 'node:child_process'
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
