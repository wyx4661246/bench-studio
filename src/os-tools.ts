import { warnNonFatal } from './safe-utils.ts'
import { execFileSync, spawnSync } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { isIP } from 'node:net'
import { arch, cpus, freemem, platform, release, totalmem } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'

export type HostOSInfo = {
  platform: string
  release: string
  arch: string
  cpus: number
  totalMemGB: number
  freeMemGB: number
  sandboxAvailable: boolean
  runtimes: Record<string, string | null>
  builtinTools: string[]
}

const DANGEROUS_SHELL_PATTERNS: [RegExp, string][] = [
  [/\bsudo\b/i, '禁止提权命令 (sudo)'],
  [/\bsu\s+-/i, '禁止切换系统用户 (su)'],
  [/\brm\s+-[a-z]*r[a-z]*f?\s+\/(?:\s|$|\*)/i, '禁止删除根目录'],
  [/\brm\s+-[a-z]*f[a-z]*r\s+\/(?:\s|$|\*)/i, '禁止删除根目录'],
  [/\brm\s+-[a-z]*r[a-z]*f?\s+(?:~|\$HOME|\$\{HOME\})(?:\/)?(?:\s|$|\*)/i, '禁止清空主目录'],
  [/\b(?:mkfs|fdisk|diskutil\s+erase|dd\s+if=)/i, '禁止磁盘破坏性操作'],
  [/\b(?:shutdown|reboot|halt|poweroff|launchctl\s+unload)\b/i, '禁止系统关机或服务停用'],
  [/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sh|bash|zsh|python|node)\b/i, '禁止远程脚本直接管道执行'],
  [/\bbase64\s+-[dD]\b[^|\n]*\|\s*(?:sh|bash|zsh|python|node)\b/i, '禁止编码脚本直接管道执行'],
  [/\beval\s+["'`]\$\(/i, '禁止动态 eval 子命令执行'],
  [/\bkill\s+-9\s+(?:-1|1)\b/, '禁止终止全局或 init 进程'],
  [/>\s*\/dev\/(?:sd|disk|nvme)/i, '禁止直接写入块设备'],
  [/\bgit\s+push\b/i, '禁止在沙箱内推送远端仓库，请通过工作台交付流程同步'],
]

export function validateShellCommand(command: string, readOnly: boolean): void {
  const trimmed = command.trim()
  if (!trimmed) throw new Error('命令不能为空')
  if (trimmed.length > 4000) throw new Error('单条 Shell 命令过长')
  if (trimmed.includes('\0')) throw new Error('命令包含非法空字节')
  for (const [pattern, message] of DANGEROUS_SHELL_PATTERNS) {
    if (pattern.test(trimmed)) throw new Error(`安全策略拦截：${message}`)
  }
  if (readOnly) {
    if (/(?:^|[;&|]\s*)(?:rm|mv|cp|mkdir|rmdir|touch|chmod|chown|tee|dd|git\s+(?:add|commit|reset|checkout|clean|merge|rebase|stash))\b/i.test(trimmed)) {
      throw new Error('当前岗位为只读/验证权限，不允许执行写操作命令')
    }
    if (/(?:^|[^0-9])>>?\s*[^\s&]/.test(trimmed) && !/>\s*\/dev\/null/.test(trimmed)) {
      throw new Error('当前岗位为只读/验证权限，不允许文件重定向写入')
    }
  }
}

function probeBinary(cmd: string, args: string[]): string | null {
  try {
    const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 2500, maxBuffer: 8192 })
    if (res.error || res.status !== 0) return null
    const line = (res.stdout || res.stderr || '').trim().split('\n')[0]?.trim() ?? ''
    return line ? line.slice(0, 80) : 'available'
  } catch {
    return null
  }
}

let cachedOSInfo: HostOSInfo | null = null

export function detectHostOSInfo(forceRefresh = false): HostOSInfo {
  if (cachedOSInfo && !forceRefresh) return cachedOSInfo
  const sandboxAvailable = platform() === 'darwin' &&
    spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'], { timeout: 2000 }).status === 0
  const chromePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ]
  const chromeBin = chromePaths.find(p => existsSync(p))
  const runtimes: Record<string, string | null> = {
    node: process.version,
    npm: probeBinary('npm', ['--version']),
    python3: probeBinary('python3', ['--version']),
    git: probeBinary('git', ['--version']),
    chrome: chromeBin ? probeBinary(chromeBin, ['--version']) : null,
    uv: probeBinary('uv', ['--version']),
    go: probeBinary('go', ['version']),
    cargo: probeBinary('cargo', ['--version']),
  }
  cachedOSInfo = {
    platform: platform(),
    release: release(),
    arch: arch(),
    cpus: cpus().length,
    totalMemGB: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
    freeMemGB: Math.round((freemem() / 1024 ** 3) * 10) / 10,
    sandboxAvailable,
    runtimes,
    builtinTools: [
      'list_files', 'find_files', 'repo_map', 'read_file', 'grep_search',
      'write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file',
      'run_shell', 'run_check', 'git_status', 'git_diff',
      'os_info', 'load_skill', 'web_search', 'web_fetch', 'browser_interact',
      'update_todo', 'submit_deliverable',
    ],
  }
  return cachedOSInfo
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.*/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}

export function findFilesGlob(root: string, pattern: string, maxResults = 150): string[] {
  const regex = globToRegExp(pattern.replace(/^\/+/, '') || '**/*')
  const matches: string[] = []
  const walk = (dir: string) => {
    if (matches.length >= maxResults) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      if (matches.length >= maxResults) return
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name === '.DS_Store') continue
      const full = join(dir, ent.name)
      const rel = relative(root, full).replaceAll('\\', '/')
      if (ent.isDirectory()) {
        walk(full)
      } else if (ent.isFile() && regex.test(rel)) {
        matches.push(rel)
      }
    }
  }
  walk(root)
  return matches.sort()
}

export function safeDeleteFile(workspace: string, relPath: string): { deleted: string } {
  const full = resolve(workspace, relPath)
  if (!existsSync(full)) throw new Error(`文件不存在：${relPath}`)
  const real = realpathSync(full)
  const local = relative(realpathSync(workspace), real)
  if (local === '..' || local.startsWith('../') || local === '.git' || local.startsWith('.git/')) {
    throw new Error('拒绝删除工作区外或 .git 内的路径')
  }
  if (!statSync(real).isFile()) throw new Error('仅允许删除普通文件，不支持删除目录')
  rmSync(real)
  return { deleted: relPath }
}

export function safeMoveFile(workspace: string, fromRel: string, toRel: string): { from: string; to: string } {
  const wsReal = realpathSync(workspace)
  const src = resolve(wsReal, fromRel)
  if (!existsSync(src)) throw new Error(`源文件不存在：${fromRel}`)
  const srcReal = realpathSync(src)
  const srcLocal = relative(wsReal, srcReal)
  if (srcLocal === '..' || srcLocal.startsWith('../') || srcLocal === '.git' || srcLocal.startsWith('.git/')) {
    throw new Error('拒绝移动工作区外或 .git 内的文件')
  }
  if (!statSync(srcReal).isFile()) throw new Error('仅允许移动普通文件')
  const dst = resolve(wsReal, toRel)
  const dstLocal = relative(wsReal, dst)
  if (dstLocal === '..' || dstLocal.startsWith('../') || dstLocal === '.git' || dstLocal.startsWith('.git/')) {
    throw new Error('目标路径超出工作区范围')
  }
  mkdirSync(dirname(dst), { recursive: true })
  renameSync(srcReal, dst)
  return { from: fromRel, to: toRel }
}

export function workspaceGitStatus(workspace: string): string {
  return execFileSync('git', ['-C', workspace, 'status', '--short', '--untracked-files=all'], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim() || '(clean working tree)'
}

export function workspaceGitDiff(workspace: string, pathSpec?: string, maxChars = 16000): { stat: string; diff: string } {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
  const extra = pathSpec ? ['--', pathSpec] : []
  const stat = execFileSync('git', ['-C', workspace, 'diff', '--stat', ...extra], { encoding: 'utf8', timeout: 5000, env }).trim()
  const diff = execFileSync('git', ['-C', workspace, 'diff', ...extra], { encoding: 'utf8', timeout: 5000, maxBuffer: 2 * 1024 * 1024, env })
  const truncated = diff.length > maxChars ? `${diff.slice(0, maxChars)}\n…(diff 已截断，原长 ${diff.length} 字符)` : diff
  return { stat: stat || '(no unstaged diff)', diff: truncated || '(empty diff)' }
}

function isPrivateOrLocalIP(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) {
    const parts = ip.split('.').map(Number)
    if (parts[0] === 10) return true
    if (parts[0] === 127) return true
    if (parts[0] === 0) return true
    if (parts[0] === 169 && parts[1] === 254) return true
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
    if (parts[0] === 192 && parts[1] === 168) return true
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true
    return false
  }
  if (v === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true
    if (lower.startsWith('::ffff:')) return isPrivateOrLocalIP(lower.slice(7))
    return false
  }
  return true
}

export async function safeWebFetch(rawUrl: string, maxChars = 16000): Promise<{ url: string; status: number; contentType: string; text: string }> {
  let parsed: URL
  try { parsed = new URL(rawUrl.trim()) } catch { throw new Error('无效的 URL') }
  if (parsed.protocol !== 'https:') throw new Error('web_fetch 仅允许 HTTPS 公开地址')
  if (parsed.username || parsed.password) throw new Error('URL 不能包含内嵌凭据')
  const host = parsed.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('安全策略拦截：禁止访问本机或内网域名')
  }
  if (isIP(host)) {
    if (isPrivateOrLocalIP(host)) throw new Error('安全策略拦截：禁止访问私有或回环 IP')
  } else {
    const records = await lookup(host, { all: true })
    if (!records.length || records.some(r => isPrivateOrLocalIP(r.address))) {
      throw new Error('安全策略拦截：目标域名解析到私有或回环地址')
    }
  }
  const res = await fetch(parsed.href, {
    method: 'GET',
    redirect: 'manual',
    headers: { 'User-Agent': 'AgentTeamHarness/0.4 (+local-studio)' },
    signal: AbortSignal.timeout(10000),
  })
  if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
    const nextUrl = new URL(res.headers.get('location')!, parsed.href).href
    return safeWebFetch(nextUrl, maxChars)
  }
  const contentType = res.headers.get('content-type') ?? ''
  const body = await res.text()
  let text = body
  if (contentType.includes('text/html') || /<html[\s>]/i.test(body.slice(0, 500))) {
    text = body
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim()
  }
  if (text.length > maxChars) text = `${text.slice(0, maxChars)}\n…(已截断，原长 ${text.length} 字符)`
  return { url: parsed.href, status: res.status, contentType, text }
}

export type WebSearchItem = {
  title: string
  url: string
  snippet: string
}

export type WebSearchResult = {
  provider: string
  query: string
  results: WebSearchItem[]
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function parseDuckDuckGoHtml(html: string, limit: number): WebSearchItem[] {
  const items: WebSearchItem[] = []
  const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  const snipRe = /<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi
  const snippets: string[] = []
  let sm: RegExpExecArray | null
  while ((sm = snipRe.exec(html)) !== null) snippets.push(decodeHtmlEntities(sm[1]))
  let lm: RegExpExecArray | null
  let idx = 0
  while ((lm = linkRe.exec(html)) !== null && items.length < limit) {
    let href = lm[1].replace(/&amp;/g, '&')
    const uddg = href.match(/[?&]uddg=([^&]+)/)
    if (uddg) {
      try { href = decodeURIComponent(uddg[1]) } catch { /* keep raw */ }
    }
    if (href.startsWith('//')) href = 'https:' + href
    const title = decodeHtmlEntities(lm[2])
    const snippet = snippets[idx] ?? ''
    idx++
    if (title && /^https?:\/\//i.test(href)) {
      items.push({ title: title.slice(0, 180), url: href.slice(0, 500), snippet: snippet.slice(0, 360) })
    }
  }
  return items
}

function parseBingRss(xml: string, limit: number): WebSearchItem[] {
  const items: WebSearchItem[] = []
  const itemRe = /<item>([\s\S]*?)<\/item>/gi
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(xml)) !== null && items.length < limit) {
    const block = m[1]
    const title = decodeHtmlEntities(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '')
    const url = decodeHtmlEntities(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '')
    const snippet = decodeHtmlEntities(block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '')
    if (title && /^https?:\/\//i.test(url)) {
      items.push({ title: title.slice(0, 180), url: url.slice(0, 500), snippet: snippet.slice(0, 360) })
    }
  }
  return items
}

/**
 * Multi-provider web search tool for real-time competitor/documentation research.
 * Priority: HARNESS_WEB_SEARCH_ENDPOINT (custom/test) -> TAVILY_API_KEY -> BRAVE_API_KEY -> SERPER_API_KEY -> zero-config DuckDuckGo / Bing RSS fallback.
 */
export async function safeWebSearch(rawQuery: string, maxResults = 6): Promise<WebSearchResult> {
  const query = String(rawQuery ?? '').trim().slice(0, 300)
  if (!query) throw new Error('搜索关键词不能为空')
  const limit = Math.max(1, Math.min(10, Math.round(maxResults || 6)))

  const customEndpoint = process.env.HARNESS_WEB_SEARCH_ENDPOINT?.trim()
  if (customEndpoint) {
    const res = await fetch(customEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, maxResults: limit }),
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) throw new Error(`自定义搜索服务返回 HTTP ${res.status}`)
    const data = await res.json() as { provider?: string; results?: WebSearchItem[] }
    const results = (Array.isArray(data.results) ? data.results : []).slice(0, limit).map(r => ({
      title: String(r.title ?? '').slice(0, 180),
      url: String(r.url ?? '').slice(0, 500),
      snippet: String(r.snippet ?? '').slice(0, 360),
    }))
    return { provider: data.provider || 'custom', query, results }
  }

  const tavilyKey = process.env.TAVILY_API_KEY?.trim()
  if (tavilyKey) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: tavilyKey, query, max_results: limit, search_depth: 'basic' }),
      signal: AbortSignal.timeout(12000),
    })
    if (res.ok) {
      const data = await res.json() as { results?: { title?: string; url?: string; content?: string }[] }
      const results = (data.results ?? []).slice(0, limit).map(r => ({
        title: String(r.title ?? '').slice(0, 180),
        url: String(r.url ?? '').slice(0, 500),
        snippet: String(r.content ?? '').slice(0, 360),
      }))
      return { provider: 'tavily', query, results }
    }
  }

  const braveKey = process.env.BRAVE_API_KEY?.trim()
  if (braveKey) {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': braveKey },
      signal: AbortSignal.timeout(12000),
    })
    if (res.ok) {
      const data = await res.json() as { web?: { results?: { title?: string; url?: string; description?: string }[] } }
      const results = (data.web?.results ?? []).slice(0, limit).map(r => ({
        title: String(r.title ?? '').slice(0, 180),
        url: String(r.url ?? '').slice(0, 500),
        snippet: String(r.description ?? '').slice(0, 360),
      }))
      return { provider: 'brave', query, results }
    }
  }

  const serperKey = process.env.SERPER_API_KEY?.trim()
  if (serperKey) {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': serperKey },
      body: JSON.stringify({ q: query, num: limit }),
      signal: AbortSignal.timeout(12000),
    })
    if (res.ok) {
      const data = await res.json() as { organic?: { title?: string; link?: string; snippet?: string }[] }
      const results = (data.organic ?? []).slice(0, limit).map(r => ({
        title: String(r.title ?? '').slice(0, 180),
        url: String(r.link ?? '').slice(0, 500),
        snippet: String(r.snippet ?? '').slice(0, 360),
      }))
      return { provider: 'serper', query, results }
    }
  }

  // Zero-config free fallback 1: DuckDuckGo HTML
  try {
    const ddg = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(10000),
    })
    if (ddg.ok) {
      const parsed = parseDuckDuckGoHtml(await ddg.text(), limit)
      if (parsed.length) return { provider: 'duckduckgo', query, results: parsed }
    }
  } catch (err) { warnNonFatal('os-tools:web-search-ddg', err) }

  // Zero-config free fallback 2: Bing RSS
  try {
    const bing = await fetch(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(10000),
    })
    if (bing.ok) {
      const parsed = parseBingRss(await bing.text(), limit)
      if (parsed.length) return { provider: 'bing-rss', query, results: parsed }
    }
  } catch (err) { warnNonFatal('os-tools:web-search-bing', err) }

  return { provider: 'fallback-empty', query, results: [] }
}
