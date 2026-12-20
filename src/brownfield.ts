import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'
import { detectRepoBrownfield } from './quality-gates.ts'

export type DetectedVerifyCommand = {
  executable: string
  args: string[]
  label: string
}

export type ProjectStackProfile = {
  isBrownfield: boolean
  fileCount: number
  sampleFiles: string[]
  ecosystem: 'typescript' | 'node' | 'python' | 'go' | 'rust' | 'polyglot' | 'unknown'
  constitutionId: 'zero-dep-node22' | 'brownfield-safe'
  recommendedWritablePaths: string[]
  verifyCommand: DetectedVerifyCommand | null
  previewCommand: string
  startupTimeoutMs: number
  summary: string
}

export type PostEditDiagnosticsResult = {
  checked: boolean
  ok: boolean
  tool: string
  errors: string[]
  summary: string
}

const DEFAULT_GREENFIELD_PATHS = [
  'docs', 'test', 'tests', 'src', 'public', 'web', 'db', 'migrations',
  'package.json', 'README.md', '.env.example', 'docker-compose.yml', 'compose.yaml', 'Dockerfile',
]

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.nuxt', 'target', 'coverage', '.cache',
])

const CODE_FILE_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx',
  '.py', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.sql', '.html', '.css', '.scss',
])

function binaryAvailable(cmd: string, args: string[] = ['--version']): boolean {
  try {
    const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 2000, maxBuffer: 4096 })
    return !res.error && res.status === 0
  } catch {
    return false
  }
}

function readPkgJson(repoDir: string): Record<string, unknown> | null {
  const pkgPath = join(repoDir, 'package.json')
  if (!existsSync(pkgPath)) return null
  try {
    return JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Inspects a target repository directory to infer language ecosystem, writable directories,
 * test/verify runner command, preview command, and appropriate engineering constitution.
 */
export function detectProjectStack(repoDir?: string | null): ProjectStackProfile {
  const cleanDir = repoDir ? resolve(repoDir) : ''
  if (!cleanDir || !existsSync(cleanDir)) {
    return {
      isBrownfield: false,
      fileCount: 0,
      sampleFiles: [],
      ecosystem: 'unknown',
      constitutionId: 'zero-dep-node22',
      recommendedWritablePaths: [...DEFAULT_GREENFIELD_PATHS],
      verifyCommand: null,
      previewCommand: '',
      startupTimeoutMs: 4000,
      summary: 'Empty or nonexistent directory',
    }
  }

  const bf = detectRepoBrownfield(cleanDir)
  const pkg = readPkgJson(cleanDir)
  const hasTsConfig = existsSync(join(cleanDir, 'tsconfig.json'))
  const hasPy = existsSync(join(cleanDir, 'pyproject.toml')) || existsSync(join(cleanDir, 'requirements.txt')) || existsSync(join(cleanDir, 'pytest.ini'))
  const hasGo = existsSync(join(cleanDir, 'go.mod'))
  const hasRust = existsSync(join(cleanDir, 'Cargo.toml'))

  const langs = new Set<string>()
  if (pkg || hasTsConfig || bf.sampleFiles.some(f => /\.(?:ts|tsx|js|mjs|cjs)$/i.test(f))) {
    langs.add(hasTsConfig || bf.sampleFiles.some(f => /\.tsx?$/i.test(f)) ? 'typescript' : 'node')
  }
  if (hasPy || bf.sampleFiles.some(f => /\.py$/i.test(f))) langs.add('python')
  if (hasGo || bf.sampleFiles.some(f => /\.go$/i.test(f))) langs.add('go')
  if (hasRust || bf.sampleFiles.some(f => /\.rs$/i.test(f))) langs.add('rust')

  const ecosystem: ProjectStackProfile['ecosystem'] =
    langs.size > 1 ? 'polyglot'
      : langs.has('typescript') ? 'typescript'
      : langs.has('python') ? 'python'
      : langs.has('go') ? 'go'
      : langs.has('rust') ? 'rust'
      : langs.has('node') ? 'node'
      : 'unknown'

  const hasNonZeroDepMarker = Boolean(
    hasTsConfig || hasPy || hasGo || hasRust ||
    (pkg && (
      Object.keys((pkg.dependencies as Record<string, unknown>) ?? {}).length > 0 ||
      Object.keys((pkg.devDependencies as Record<string, unknown>) ?? {}).length > 0
    )),
  )
  const isBrownfield = bf.isBrownfield || hasNonZeroDepMarker
  const constitutionId: ProjectStackProfile['constitutionId'] = isBrownfield ? 'brownfield-safe' : 'zero-dep-node22'

  // Preserve greenfield defaults, plus include actual top-level repo code directories & manifests for brownfield
  const pathSet = new Set<string>(DEFAULT_GREENFIELD_PATHS)
  if (isBrownfield) {
    try {
      for (const ent of readdirSync(cleanDir, { withFileTypes: true })) {
        if (ent.name.startsWith('.') && ent.name !== '.env.example') continue
        if (SKIP_DIRS.has(ent.name)) continue
        if (ent.isDirectory()) {
          pathSet.add(ent.name)
        } else if (ent.isFile() && (
          /\.(?:json|toml|mod|yaml|yml|md)$/i.test(ent.name) ||
          CODE_FILE_EXTS.has(extname(ent.name).toLowerCase())
        )) {
          pathSet.add(ent.name)
        }
      }
    } catch { /* ignore unreadable dir entries */ }
  }

  // Infer verify command without clobbering existing project conventions
  let verifyCommand: DetectedVerifyCommand | null = null
  const scripts = (pkg?.scripts as Record<string, string> | undefined) ?? {}
  const testScript = typeof scripts.test === 'string' ? scripts.test.trim() : ''
  if (pkg && testScript && !/no test specified/i.test(testScript)) {
    verifyCommand = { executable: 'npm', args: ['test'], label: `npm test (${testScript.slice(0, 60)})` }
  } else if (hasTsConfig && existsSync(join(cleanDir, 'node_modules', 'typescript', 'bin', 'tsc'))) {
    verifyCommand = { executable: process.execPath, args: ['node_modules/typescript/bin/tsc', '--noEmit'], label: 'tsc --noEmit' }
  } else if (hasPy) {
    if (binaryAvailable('pytest', ['--version'])) {
      verifyCommand = { executable: 'pytest', args: ['-q'], label: 'pytest -q' }
    } else if (binaryAvailable('python3', ['--version'])) {
      verifyCommand = { executable: 'python3', args: ['-m', 'unittest'], label: 'python3 -m unittest' }
    }
  } else if (hasGo) {
    verifyCommand = { executable: 'go', args: ['test', './...'], label: 'go test ./...' }
  } else if (hasRust) {
    verifyCommand = { executable: 'cargo', args: ['test'], label: 'cargo test' }
  }

  let previewCommand = ''
  let startupTimeoutMs = 4000
  if (typeof scripts.dev === 'string' && scripts.dev.trim()) {
    previewCommand = 'npm run dev'
    startupTimeoutMs = 12000
  } else if (typeof scripts.start === 'string' && scripts.start.trim()) {
    previewCommand = 'npm start'
    startupTimeoutMs = 10000
  } else if (existsSync(join(cleanDir, 'src', 'server.mjs'))) {
    previewCommand = 'node src/server.mjs'
  } else if (existsSync(join(cleanDir, 'src', 'server.ts'))) {
    previewCommand = 'node src/server.ts'
  } else if (existsSync(join(cleanDir, 'app.py'))) {
    previewCommand = 'python3 app.py'
    startupTimeoutMs = 10000
  }

  const summary = isBrownfield
    ? `${ecosystem} brownfield repo (${bf.fileCount} tracked files${verifyCommand ? `, verify: ${verifyCommand.label}` : ''})`
    : `greenfield scaffold (${ecosystem})`

  return {
    isBrownfield,
    fileCount: bf.fileCount,
    sampleFiles: bf.sampleFiles,
    ecosystem,
    constitutionId,
    recommendedWritablePaths: [...pathSet],
    verifyCommand,
    previewCommand,
    startupTimeoutMs,
    summary,
  }
}

function loadTypeScriptCompiler(workspace: string): {
  transpileModule: (input: string, opts: Record<string, unknown>) => {
    diagnostics?: { messageText: string | { messageText: string }; file?: { getLineAndCharacterOfPosition: (pos: number) => { line: number; character: number } }; start?: number }[]
  }
} | null {
  for (const base of [join(workspace, 'package.json'), import.meta.url]) {
    try {
      const req = createRequire(base)
      const ts = req('typescript')
      if (ts && typeof ts.transpileModule === 'function') return ts
    } catch { /* try next resolver */ }
  }
  return null
}

/**
 * Runs fast, deterministic post-edit syntax/parse diagnostics so coding agents receive
 * immediate feedback on broken edits before wasting subsequent turns.
 */
export function runPostEditDiagnostics(workspace: string, relPath: string): PostEditDiagnosticsResult {
  const absPath = resolve(workspace, relPath)
  if (!existsSync(absPath)) {
    return { checked: false, ok: true, tool: 'none', errors: [], summary: 'file removed' }
  }
  try {
    if (statSync(absPath).size > 512 * 1024) {
      return { checked: false, ok: true, tool: 'none', errors: [], summary: 'skipped >512KB file' }
    }
  } catch {
    return { checked: false, ok: true, tool: 'none', errors: [], summary: 'unreadable file' }
  }

  const ext = extname(relPath).toLowerCase()
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const res = spawnSync(process.execPath, ['--check', absPath], { encoding: 'utf8', timeout: 3500, maxBuffer: 16384 })
    if (res.status === 0) {
      return { checked: true, ok: true, tool: 'node --check', errors: [], summary: 'syntax clean' }
    }
    const msg = (res.stderr || res.stdout || 'SyntaxError').trim().split('\n').slice(0, 6)
    return { checked: true, ok: false, tool: 'node --check', errors: msg, summary: msg.join(' | ').slice(0, 400) }
  }

  if (ext === '.json') {
    try {
      JSON.parse(readFileSync(absPath, 'utf8'))
      return { checked: true, ok: true, tool: 'JSON.parse', errors: [], summary: 'valid JSON' }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { checked: true, ok: false, tool: 'JSON.parse', errors: [msg], summary: msg.slice(0, 300) }
    }
  }

  if (ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts') {
    const ts = loadTypeScriptCompiler(workspace)
    if (!ts) {
      return { checked: false, ok: true, tool: 'none', errors: [], summary: 'typescript parser unavailable' }
    }
    const content = readFileSync(absPath, 'utf8')
    const out = ts.transpileModule(content, {
      fileName: relPath,
      reportDiagnostics: true,
      compilerOptions: {
        noEmit: true,
        target: 99,
        module: 99,
        ...(ext === '.tsx' ? { jsx: 4 } : {}),
      },
    })
    const diags = out.diagnostics ?? []
    if (!diags.length) {
      return { checked: true, ok: true, tool: 'typescript-syntax', errors: [], summary: 'syntax clean' }
    }
    const errors = diags.slice(0, 6).map(d => {
      const txt = typeof d.messageText === 'string' ? d.messageText : d.messageText?.messageText || 'TS syntax error'
      if (d.file && typeof d.start === 'number') {
        const lc = d.file.getLineAndCharacterOfPosition(d.start)
        return `${relPath}:${lc.line + 1}:${lc.character + 1}: ${txt}`
      }
      return `${relPath}: ${txt}`
    })
    return { checked: true, ok: false, tool: 'typescript-syntax', errors, summary: errors.join(' | ').slice(0, 400) }
  }

  if (ext === '.py' && binaryAvailable('python3', ['--version'])) {
    const res = spawnSync('python3', ['-m', 'py_compile', absPath], { encoding: 'utf8', timeout: 3500, maxBuffer: 16384 })
    if (res.status === 0) {
      return { checked: true, ok: true, tool: 'python3 -m py_compile', errors: [], summary: 'syntax clean' }
    }
    const msg = (res.stderr || res.stdout || 'Python SyntaxError').trim().split('\n').slice(0, 6)
    return { checked: true, ok: false, tool: 'python3 -m py_compile', errors: msg, summary: msg.join(' | ').slice(0, 400) }
  }

  if (ext === '.go' && binaryAvailable('gofmt', ['-h'])) {
    const res = spawnSync('gofmt', ['-e', absPath], { encoding: 'utf8', timeout: 3500, maxBuffer: 16384 })
    if (res.status === 0) {
      return { checked: true, ok: true, tool: 'gofmt -e', errors: [], summary: 'syntax clean' }
    }
    const msg = (res.stderr || 'Go syntax error').trim().split('\n').slice(0, 6)
    return { checked: true, ok: false, tool: 'gofmt -e', errors: msg, summary: msg.join(' | ').slice(0, 400) }
  }

  return { checked: false, ok: true, tool: 'none', errors: [], summary: 'no syntax checker for extension' }
}

/**
 * Safely detaches and deletes a temporary run worktree without affecting main repo refs.
 */
export function cleanupWorkspaceWorktree(repoDir?: string | null, worktreeDir?: string | null): boolean {
  if (!worktreeDir) return false
  const target = resolve(worktreeDir)
  let removed = false
  if (repoDir && existsSync(repoDir)) {
    try {
      execFileSync('git', ['-C', repoDir, '-c', 'core.hooksPath=/dev/null', 'worktree', 'remove', '--force', target], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 8000,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      })
      removed = true
    } catch { /* fall back to direct removal + prune */ }
  }
  if (existsSync(target)) {
    try {
      rmSync(target, { recursive: true, force: true })
      removed = true
    } catch { /* ignore */ }
  }
  if (repoDir && existsSync(repoDir)) {
    try {
      execFileSync('git', ['-C', repoDir, 'worktree', 'prune'], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 5000,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      })
    } catch { /* ignore */ }
  }
  return removed
}
