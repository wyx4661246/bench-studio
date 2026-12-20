import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, relative, resolve } from 'node:path'
import { readGit } from './project-store.ts'
import { runBrowserSmokeCheck } from './browser-check.ts'

export type AntiStubViolation = {
  file: string
  line: number
  rule: string
  snippet: string
}

export type AntiStubReport = {
  ok: boolean
  checkedFiles: number
  violations: AntiStubViolation[]
}

export type DesignCraftAuditReport = {
  ok: boolean
  rawMarkdownHits: string[]
  lowContrastHits: string[]
  buttonCraftHits: string[]
  structuralSlopHits: string[]
  violations: string[]
}

export type BrowserRuntimeSmokeReport = {
  ok: boolean
  mode: 'chrome-cdp' | 'static-fallback'
  url: string
  textLength: number
  interactiveCount: number
  clickedTabs: number
  consoleErrors: string[]
  pageErrors: string[]
  failedRequests: string[]
  stubMatches: string[]
  missingPortals?: string[]
  designCraft?: DesignCraftAuditReport
  error?: string
}

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.html', '.py', '.css', '.vue', '.svelte'])
const FRONTEND_EXTS = new Set(['.html', '.js', '.mjs', '.jsx', '.tsx', '.vue', '.svelte'])

const COMMON_STUB_RULES: [RegExp, string][] = [
  [/\/\/\s*(?:TODO|FIXME)\b/i, '残留 TODO/FIXME 注释'],
  [/^\s*#\s*(?:TODO|FIXME)\b/i, '残留 TODO/FIXME 注释'],
  [/throw\s+new\s+Error\s*\(\s*['"`](?:not\s+implemented|todo|stub)/i, '未实现占位异常 (Not Implemented)'],
  [new RegExp('\\bNotImplemented' + 'Error\\b'), '未实现占位异常 (未实现类错误)'],
  [new RegExp('(?:' + ['敬请' + '期待', '功能' + '开发中', '待' + '实现', 'lorem\\s+ipsum'].join('|') + ')', 'i'), '界面/代码中包含占位文案'],
  [/['"`](?:mock[-_]?jwt[-_]?token|fake[-_]?auth[-_]?token|dummy[-_]?secret)['"`]/i, '伪造静态鉴权凭据 (mock/fake auth token)'],
  [/\/\/\s*(?:mock|fake)\s+(?:implementation|response|api\s+call)\b/i, '残留未替换的伪调用注释 (mock implementation/response)'],
  [/(?:code|otp|pin|verifyCode)\s*===\s*['"`](?:123456|000000|888888)['"`]/i, '预留无挂牌万能静态验证码后门 (123456/000000)'],
]

const COMMON_MULTILINE_STUB_RULES: [RegExp, string][] = [
  [/(?:\/\*)(?![./\\])(?:(?!\*\/)[\s\S]){0,240}?\b(?:TODO|FIXME)\b(?:(?!\*\/)[\s\S]){0,240}?\*\//i, '残留块注释 TODO/FIXME'],
  [/setTimeout\s*\([\s\S]{0,400}?(?:模拟大模型|假装调用|fake[_\s-]?llm|mock[_\s-]?openai|fake[_\s-]?response|stub[_\s-]?ai)/i, '用 setTimeout 假延迟伪装外部大模型实时调用'],
]

const FRONTEND_STUB_RULES: [RegExp, string][] = [
  [/(?:演示\s*401\s*与\s*200|拓扑字段演示|接口自测台|API\s*调试台|登录接口（演示)/i, '禁止将研发接口调试脚手架（如“演示 401 与 200 / 接口调试台”）充当用户正式前端界面'],
]

const FRONTEND_MULTILINE_STUB_RULES: [RegExp, string][] = [
  [/addEventListener\s*\(\s*['"`](?:click|submit|change|input)['"`]\s*,\s*(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>\s*\{\s*\}\s*\)/, '空点击/提交事件处理器'],
  [/\.on(?:click|submit)\s*=\s*(?:async\s+)?(?:function\s*\([^)]*\)|(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>)\s*\{\s*\}/, '空点击/提交事件处理器'],
  [/on(?:Click|Submit)\s*=\s*\{\s*(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>\s*\{\s*\}\s*\}/, '空点击/提交事件处理器'],
  [/(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+(?:handle|on|submit)[A-Z][a-zA-Z0-9_$]*\s*\([^)]*\)\s*\{\s*\}/, '空交互处理占位函数'],
]

function detectNativePopupStubs(rel: string, ext: string, content: string): AntiStubViolation[] {
  const out: AntiStubViolation[] = []
  let scriptChunks: { code: string; startLine: number }[] = []
  if (ext === '.html') {
    for (const m of content.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      const startLine = content.slice(0, m.index ?? 0).split('\n').length
      scriptChunks.push({ code: m[1] || '', startLine })
    }
  } else {
    scriptChunks = [{ code: content, startLine: 1 }]
  }

  for (const chunk of scriptChunks) {
    const lines = chunk.code.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) continue
      const noComments = line.replace(/(^|[^:\\])\/\/.*$/, '$1')
      if (/\b(?:window|self|globalThis)\.(?:alert|confirm|prompt)\s*\(/.test(noComments)) {
        out.push({
          file: rel,
          line: chunk.startLine + i,
          rule: '禁用浏览器原生弹窗 (window.alert/confirm/prompt)',
          snippet: line.trim().slice(0, 120),
        })
        continue
      }
      // Bare alert/confirm/prompt invocation (exclude method/function definitions and string prose)
      const withoutStrings = noComments.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""')
      if (/(?:^|[;={!,(?:\s])(?:alert|confirm|prompt)\s*\(/.test(withoutStrings)) {
        const isDecl = /^\s*(?:export\s+)?(?:public\s+|private\s+|protected\s+|static\s+|async\s+|function\s+)+(?:alert|confirm|prompt)\s*\(|^\s*(?:alert|confirm|prompt)\s*\([^)]*\)\s*(?::[^{;]+)?\{/.test(withoutStrings)
        const isMemberCall = /\.(?:alert|confirm|prompt)\s*\(/.test(withoutStrings)
        if (!isDecl && !isMemberCall) {
          out.push({
            file: rel,
            line: chunk.startLine + i,
            rule: '禁用浏览器原生弹窗 (alert/confirm/prompt)',
            snippet: line.trim().slice(0, 120),
          })
        }
      }
    }
  }
  return out
}

export function buildDesignCraftEvalScript(portalIds: string[] = []): string {
  const portalsJson = JSON.stringify(portalIds)
  return `(async () => {
    const portalIds = ${portalsJson};
    const rawMarkdownHits = [];
    const lowContrastHits = [];
    const buttonCraftHits = [];
    const structuralSlopHits = [];
    const seen = new Set();
    const pushUnique = (arr, msg) => {
      if (arr.length < 5 && !seen.has(msg)) {
        seen.add(msg);
        arr.push(msg);
      }
    };

    const desc = el => {
      const tag = el.tagName.toLowerCase();
      const id = el.id ? '#' + el.id : '';
      const cls = typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
        : '';
      return tag + id + cls;
    };

    const isVisible = el => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.2) return false;
      const r = el.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    };

    const parseRgba = str => {
      const m = String(str || '').match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,/\\s]+([\\d.]+))?\\s*\\)/i);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };

    const resolveBg = el => {
      let cur = el;
      while (cur && cur instanceof HTMLElement) {
        const c = parseRgba(window.getComputedStyle(cur).backgroundColor);
        if (c && c[3] >= 0.85) return c;
        cur = cur.parentElement;
      }
      const rootBg = parseRgba(window.getComputedStyle(document.documentElement).backgroundColor);
      if (rootBg && rootBg[3] >= 0.85) return rootBg;
      return [255, 255, 255, 1];
    };

    const lum = rgb => {
      const chan = v => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
    };

    const contrast = (fg, bg) => {
      const l1 = lum(fg);
      const l2 = lum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const scanCurrentView = () => {
      // 1. Raw unrendered **Markdown** in visible prose / chat bubbles
      const proseNodes = Array.from(document.querySelectorAll('p, li, td, .bubble, .msg-bubble, [class*="bubble"], .ds-prose'))
        .filter(isVisible)
        .slice(0, 120);
      for (const node of proseNodes) {
        if (node.closest('pre, code, textarea, script, style')) continue;
        const txt = (node.innerText || '').trim();
        const m = txt.match(/\\*\\*[^*\\n]{2,60}\\*\\*/);
        if (m) pushUnique(rawMarkdownHits, desc(node) + ' 裸露未渲染 Markdown 星号: ' + m[0].slice(0, 28));
      }

      // 2. WCAG AA contrast floor on visible text, labels, controls & inputs
      const textCandidates = Array.from(document.querySelectorAll('button, a[href], th, td, label, span, input, textarea, h1, h2, h3, p'))
        .filter(el => isVisible(el) && !(el instanceof HTMLButtonElement && el.disabled))
        .slice(0, 260);
      for (const el of textCandidates) {
        const st = window.getComputedStyle(el);
        if (parseFloat(st.opacity || '1') < 0.75) continue;
        if (st.webkitBackgroundClip === 'text' || st.backgroundClip === 'text') {
          pushUnique(structuralSlopHits, desc(el) + ' 禁用渐变裁剪文字 (background-clip:text)');
          continue;
        }
        const directText = (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
          ? String(el.value || '').trim()
          : Array.from(el.childNodes)
              .filter(n => n.nodeType === Node.TEXT_NODE)
              .map(n => (n.textContent || '').trim())
              .join('');
        if (directText.length < 2) continue;
        const fg = parseRgba(st.color);
        if (!fg || fg[3] < 0.75) continue;
        const bg = resolveBg(el);
        const ratio = contrast(fg, bg);
        const fs = parseFloat(st.fontSize || '14');
        const fw = parseFloat(st.fontWeight || '400');
        const isLargeText = fs >= 18 || (fs >= 14 && fw >= 700);
        const minRatio = isLargeText ? 3.0 : 4.5;
        if (ratio < minRatio) {
          pushUnique(lowContrastHits, desc(el) + ' 文字对比度过低(' + ratio.toFixed(2) + ':1 < ' + minRatio + ':1, "' + directText.slice(0, 16) + '")');
        }
      }

      // 3. Button Craft: unstyled User-Agent native controls, clipped horizontal action buttons & duplicate primary CTAs
      const hasStylesheet = document.querySelectorAll('link[rel="stylesheet"]').length > 0 ||
        Array.from(document.querySelectorAll('style')).some(s => (s.textContent || '').trim().length >= 160);
      const actionBtns = Array.from(document.querySelectorAll('button'))
        .filter(b => isVisible(b) && !b.disabled);
      let uaNativeBtns = 0;
      let uaSample = '';
      for (const btn of actionBtns) {
        const st = window.getComputedStyle(btn);
        const isUaOutset = st.borderTopStyle === 'outset' || (parseFloat(st.borderTopLeftRadius || '0') === 0 && st.backgroundColor === 'rgb(239, 239, 239)');
        if (hasStylesheet && isUaOutset) {
          uaNativeBtns++;
          if (!uaSample) uaSample = desc(btn);
        }
        const cls = String(btn.className || '');
        if (/(?:card|opt|step|contact|row|tab|acc|fold)/i.test(cls)) continue;
        if (btn.querySelector('small, br, p, div')) continue;
        const rect = btn.getBoundingClientRect();
        if (rect.width > 24 && rect.width < 300 && btn.scrollWidth > btn.clientWidth + 10 && st.textOverflow !== 'ellipsis') {
          pushUnique(buttonCraftHits, desc(btn) + ' 按钮文案横向溢出裁切(' + btn.scrollWidth + 'px > ' + btn.clientWidth + 'px)');
        }
      }
      if (hasStylesheet && uaNativeBtns >= 3) {
        pushUnique(buttonCraftHits, '检测到 ' + uaNativeBtns + ' 个未挂载样式的浏览器默认原生灰框按钮(如 ' + uaSample + ')，疑似漏引 CSS 样式表或未绑定 .ds-btn 组件类');
      }

      const footers = Array.from(document.querySelectorAll('.ds-dialog-foot, .modal-foot, .dialog-footer, .infra-modal-foot, [class*="modal-foot"], [class*="dialog-foot"]'))
        .filter(isVisible);
      for (const foot of footers) {
        const primaries = Array.from(foot.querySelectorAll('.ds-btn-primary, .ds-btn-brand, .btn-primary, .sm-primary, button.primary, button[type="submit"]'))
          .filter(isVisible);
        if (primaries.length > 1) {
          pushUnique(buttonCraftHits, desc(foot) + ' 同一弹窗/表单页脚存在 ' + primaries.length + ' 个实心主按钮（违反一屏一主原则）');
        }
      }

      // 4. Structural Anti-Slop: >2 nested bordered cards, >=3px side-stripe cards, purple-pink AI gradient, floating dark island sidebar
      const isBorderedCard = el => {
        const cls = String(el.className || '');
        if (!/(?:^|\\s|-|_)(?:card|ds-card|ds-surface|panel-box)(?:$|\\s|-|_)/i.test(cls)) return false;
        const st = window.getComputedStyle(el);
        const bt = parseFloat(st.borderTopWidth || '0');
        const bb = parseFloat(st.borderBottomWidth || '0');
        const bl = parseFloat(st.borderLeftWidth || '0');
        const pad = Math.max(parseFloat(st.paddingTop || '0'), parseFloat(st.paddingLeft || '0'));
        const bc = parseRgba(st.borderTopColor);
        return (bt >= 1 || bb >= 1 || bl >= 1) && pad >= 6 && (!bc || bc[3] > 0.15);
      };

      const allCards = Array.from(document.querySelectorAll('[class*="card"], .ds-card, .ds-surface, .panel-box')).filter(isVisible).slice(0, 120);
      for (const card of allCards) {
        const st = window.getComputedStyle(card);
        const bl = parseFloat(st.borderLeftWidth || '0');
        const bt = parseFloat(st.borderTopWidth || '0');
        if (bl >= 3 && bt <= 1.5 && card.tagName !== 'BLOCKQUOTE') {
          pushUnique(structuralSlopHits, desc(card) + ' 禁用左彩条装饰卡片 (border-left:' + Math.round(bl) + 'px)');
        }
        if (isBorderedCard(card)) {
          let depth = 1;
          let p = card.parentElement;
          while (p) {
            if (isBorderedCard(p)) depth++;
            p = p.parentElement;
          }
          if (depth > 2) {
            pushUnique(structuralSlopHits, desc(card) + ' 卡片边框嵌套达 ' + depth + ' 层（俄罗斯套娃，上限 2 层）');
          }
        }
      }

      const containers = Array.from(document.querySelectorAll('header, aside, nav, section, div, button')).filter(isVisible).slice(0, 140);
      const hasTopbar = !!document.querySelector('.topbar, .ds-topbar');
      for (const box of containers) {
        const st = window.getComputedStyle(box);
        const bgImg = String(st.backgroundImage || '');
        if (bgImg.includes('gradient') && /(?:124,\\s*58,\\s*237|139,\\s*92,\\s*246|168,\\s*85,\\s*247|#7c3aed|#8b5cf6)/i.test(bgImg) && /(?:236,\\s*72,\\s*153|244,\\s*63,\\s*94|#ec4899|#f43f5e)/i.test(bgImg)) {
          pushUnique(structuralSlopHits, desc(box) + ' 命中禁用紫粉霓虹 AI 渐变');
        }
        if (hasTopbar && (box.tagName === 'ASIDE' || /sidebar/i.test(String(box.className || '')))) {
          const br = parseFloat(st.borderTopLeftRadius || '0');
          const bg = parseRgba(st.backgroundColor);
          if (br >= 14 && bg && lum(bg) < 0.08) {
            pushUnique(structuralSlopHits, desc(box) + ' 管理侧边栏呈悬浮大圆角黑岛(radius:' + Math.round(br) + 'px)，应改为贴边通高侧栏 (.ds-shell-sidebar)');
          }
        }
      }
    };

    if (portalIds.length > 0) {
      for (const pid of portalIds) {
        const btn = document.querySelector('[data-portal="' + pid + '"]');
        if (btn && !btn.disabled) {
          btn.click();
          await new Promise(r => setTimeout(r, 100));
        }
        scanCurrentView();
      }
    } else {
      scanCurrentView();
    }

    const violations = [...rawMarkdownHits, ...lowContrastHits, ...buttonCraftHits, ...structuralSlopHits];
    return {
      ok: violations.length === 0,
      rawMarkdownHits,
      lowContrastHits,
      buttonCraftHits,
      structuralSlopHits,
      violations,
    };
  })()`
}

function isTestOrDocFile(relPath: string): boolean {
  const lower = relPath.toLowerCase()
  return lower.startsWith('test/') ||
    lower.startsWith('tests/') ||
    lower.startsWith('benchmarks/') ||
    lower.includes('/test/') ||
    lower.includes('/tests/') ||
    /\.(?:test|spec)\.[a-z]+$/i.test(lower) ||
    lower.endsWith('.md') ||
    lower.endsWith('.json')
}

export function runAntiStubGate(workspace: string, baselineCommit: string, commit: string): AntiStubReport {
  let changed: string[] = []
  try {
    changed = readGit(workspace, 'diff', '--name-only', '--no-renames', '-z', baselineCommit, commit)
      .split('\0').filter(Boolean)
  } catch {
    return { ok: true, checkedFiles: 0, violations: [] }
  }

  const violations: AntiStubViolation[] = []
  const seenKeys = new Set<string>()
  const pushViolation = (v: AntiStubViolation) => {
    const key = `${v.file}:${v.line}:${v.rule}`
    if (!seenKeys.has(key) && violations.length < 25) {
      seenKeys.add(key)
      violations.push(v)
    }
  }
  let checkedFiles = 0

  for (const rel of changed) {
    if (isTestOrDocFile(rel)) continue
    const ext = extname(rel).toLowerCase()
    if (!CODE_EXTS.has(ext)) continue
    const full = join(workspace, rel)
    if (!existsSync(full) || !statSync(full).isFile() || statSync(full).size > 512 * 1024) continue
    checkedFiles++
    const content = readFileSync(full, 'utf8')
    const lines = content.split('\n')
    const isFrontend = FRONTEND_EXTS.has(ext) && (rel.includes('public/') || rel.includes('web/') || rel.includes('ui/') || rel.includes('client/') || ext === '.html')

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      for (const [pattern, rule] of COMMON_STUB_RULES) {
        if (pattern.test(line)) {
          pushViolation({ file: rel, line: i + 1, rule, snippet: line.trim().slice(0, 120) })
        }
      }
      if (isFrontend) {
        for (const [pattern, rule] of FRONTEND_STUB_RULES) {
          if (pattern.test(line)) {
            if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) continue
            pushViolation({ file: rel, line: i + 1, rule, snippet: line.trim().slice(0, 120) })
          }
        }
      }
      if (violations.length >= 25) break
    }

    // Multi-line scanning across full file text (catches multi-line setTimeout stubs, block TODO comments, and empty handlers)
    for (const [pattern, rule] of COMMON_MULTILINE_STUB_RULES) {
      const rx = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
      for (const m of content.matchAll(rx)) {
        const lineNum = content.slice(0, m.index ?? 0).split('\n').length
        pushViolation({ file: rel, line: lineNum, rule, snippet: m[0].replace(/\s+/g, ' ').trim().slice(0, 120) })
        if (violations.length >= 25) break
      }
    }

    if (isFrontend) {
      for (const [pattern, rule] of FRONTEND_MULTILINE_STUB_RULES) {
        const rx = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
        for (const m of content.matchAll(rx)) {
          const lineNum = content.slice(0, m.index ?? 0).split('\n').length
          pushViolation({ file: rel, line: lineNum, rule, snippet: m[0].replace(/\s+/g, ' ').trim().slice(0, 120) })
          if (violations.length >= 25) break
        }
      }
      for (const pv of detectNativePopupStubs(rel, ext, content)) {
        pushViolation(pv)
      }
    }
    if (violations.length >= 25) break
  }

  return { ok: violations.length === 0, checkedFiles, violations }
}

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]

function findChrome(): string | null {
  const fromEnv = process.env.CHROME_PATH?.trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv
  for (const p of CHROME_CANDIDATES) {
    if (existsSync(p)) return p
  }
  return null
}

function chromeLaunchArgs(cdpPort: number, profileDir: string): string[] {
  return [
    '--headless=new',
    '--disable-gpu',
    ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : []),
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-sync',
    '--mute-audio',
    '--no-pings',
    '--window-size=1280,840',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ]
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.once('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
  })
}

async function waitForCDPTarget(port: number, timeoutMs = 25000, getEarlyExit?: () => string | null): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const early = getEarlyExit?.()
    if (early) throw new Error(`无头浏览器提前退出：${early}`)
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })
      if (res.ok) {
        const list = await res.json() as { type?: string; webSocketDebuggerUrl?: string }[]
        const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl) ?? list.find(t => t.webSocketDebuggerUrl)
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
      }
    } catch { /* wait */ }
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error('无头浏览器 CDP 调试端口启动超时')
}

async function openChromeCdpSession(
  chrome: string,
  profilePrefix: string,
  targetTimeoutMs = process.env.CI ? 30000 : 25000,
) {
  const cdpPort = await allocateFreePort()
  const profileDir = mkdtempSync(join(tmpdir(), profilePrefix))
  const child = spawn(chrome, chromeLaunchArgs(cdpPort, profileDir), { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderrTail = ''
  child.stderr?.on('data', chunk => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-400)
  })
  let earlyExit: string | null = null
  child.once('exit', (code, signal) => {
    earlyExit = `code=${code ?? 'null'} signal=${signal ?? 'null'}${stderrTail ? ` (${stderrTail.trim()})` : ''}`
  })

  let ws: WebSocket | null = null
  const close = () => {
    try { ws?.close() } catch { /* ignore */ }
    try { child.kill('SIGTERM') } catch { /* ignore */ }
    setTimeout(() => { try { child.kill('SIGKILL') } catch { /* ignore */ } }, 400).unref()
    try { rmSync(profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }

  try {
    const wsUrl = await waitForCDPTarget(cdpPort, targetTimeoutMs, () => earlyExit)
    ws = new WebSocket(wsUrl)
    await new Promise<void>((resolveOpen, rejectOpen) => {
      const t = setTimeout(() => rejectOpen(new Error('CDP WebSocket 连接超时')), 12000)
      ws!.addEventListener('open', () => { clearTimeout(t); resolveOpen() }, { once: true })
      ws!.addEventListener('error', () => { clearTimeout(t); rejectOpen(new Error('CDP WebSocket 连接失败')) }, { once: true })
    })
    return { ws, close }
  } catch (err) {
    close()
    throw err
  }
}

export async function runBrowserRuntimeSmoke(
  url: string,
  options: { expect?: string[]; timeoutMs?: number; requiredPortalIds?: string[]; enforceDesignCraft?: boolean; requireCdp?: boolean } = {},
): Promise<BrowserRuntimeSmokeReport> {
  const reqPortals = (options.requiredPortalIds ?? []).filter(Boolean)
  const chrome = findChrome()
  if (!chrome || typeof WebSocket === 'undefined') {
    if (options.requireCdp) {
      return {
        ok: false,
        mode: 'static-fallback',
        url,
        textLength: 0,
        interactiveCount: 0,
        clickedTabs: 0,
        consoleErrors: [],
        pageErrors: [],
        failedRequests: [],
        stubMatches: [],
        error: 'Chrome CDP required (requireCdp=true) but Chrome/Chromium or global WebSocket is unavailable',
      }
    }
    try {
      const fallback = await runBrowserSmokeCheck(url, { expect: options.expect })
      let missingPortals: string[] = []
      let stubMatches: string[] = []
      if (reqPortals.length) {
        const htmlText = await (await fetch(url)).text()
        missingPortals = reqPortals.filter(pid => !htmlText.includes(`data-portal="${pid}"`) && !htmlText.includes(`data-portal='${pid}'`))
        const debugStubs = ['敬请' + '期待', '功能' + '开发中', '演示 401 ' + '与 200', '拓扑字段' + '演示', '接口' + '调试台', '接口' + '自测台']
        stubMatches = debugStubs.filter(p => htmlText.includes(p))
      }
      const fbIssues: string[] = []
      if (missingPortals.length) fbIssues.push(`多端界面缺少规划的门户导航标签：${missingPortals.join('、')}`)
      if (stubMatches.length) fbIssues.push(`页面包含未完成占位或接口调试脚手架文案：${stubMatches.join('、')}`)
      return {
        ok: fallback.ok && fbIssues.length === 0,
        mode: 'static-fallback',
        url,
        textLength: fallback.bytes,
        interactiveCount: 0,
        clickedTabs: 0,
        consoleErrors: [],
        pageErrors: [],
        failedRequests: [],
        stubMatches,
        ...(missingPortals.length ? { missingPortals } : {}),
        ...(fbIssues.length ? { error: fbIssues.join('；') } : {}),
      }
    } catch (error) {
      return {
        ok: false,
        mode: 'static-fallback',
        url,
        textLength: 0,
        interactiveCount: 0,
        clickedTabs: 0,
        consoleErrors: [],
        pageErrors: [],
        failedRequests: [],
        stubMatches: [],
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const failedRequests: string[] = []
  let session: Awaited<ReturnType<typeof openChromeCdpSession>> | null = null

  try {
    session = await openChromeCdpSession(chrome, 'harness-cdp-')
    const ws = session.ws

    let nextId = 1
    const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>()
    let loadFired = false

    ws.addEventListener('message', event => {
      let msg: Record<string, unknown>
      try { msg = JSON.parse(String(event.data)) } catch { return }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id)!
        pending.delete(msg.id)
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)))
        else p.resolve((msg.result ?? {}) as Record<string, unknown>)
        return
      }
      const method = String(msg.method ?? '')
      const params = (msg.params ?? {}) as Record<string, unknown>
      if (method === 'Page.loadEventFired') {
        loadFired = true
      } else if (method === 'Runtime.exceptionThrown') {
        const det = (params.exceptionDetails ?? {}) as { text?: string; exception?: { description?: string } }
        pageErrors.push(String(det.exception?.description || det.text || 'Uncaught JS exception').slice(0, 300))
      } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
        const args = Array.isArray(params.args) ? params.args as { value?: unknown; description?: string }[] : []
        const text = args.map(a => a.description ?? String(a.value ?? '')).join(' ').trim()
        if (text) consoleErrors.push(text.slice(0, 300))
      } else if (method === 'Network.responseReceived') {
        const resp = (params.response ?? {}) as { status?: number; url?: string }
        const status = Number(resp.status ?? 0)
        const reqUrl = String(resp.url ?? '')
        if (status >= 400 && !reqUrl.endsWith('/favicon.ico')) {
          failedRequests.push(`HTTP ${status} ${reqUrl}`)
        }
      }
    })

    const send = (method: string, params: Record<string, unknown> = {}, timeoutMs = 20000) =>
      new Promise<Record<string, unknown>>((resolveCmd, rejectCmd) => {
        const id = nextId++
        const timer = setTimeout(() => {
          if (pending.delete(id)) rejectCmd(new Error(`CDP ${method} 超时`))
        }, timeoutMs)
        pending.set(id, {
          resolve: v => { clearTimeout(timer); resolveCmd(v) },
          reject: e => { clearTimeout(timer); rejectCmd(e) },
        })
        ws!.send(JSON.stringify({ id, method, params }))
      })

    await send('Page.enable')
    await send('Runtime.enable')
    await send('Network.enable')
    await send('Page.navigate', { url })

    // Wait for page load + async API fetches to settle
    const loadDeadline = Date.now() + Math.min(options.timeoutMs ?? 8000, 10000)
    while (!loadFired && Date.now() < loadDeadline) {
      await new Promise(r => setTimeout(r, 120))
    }
    await new Promise(r => setTimeout(r, 900))

    // Evaluate DOM health & click safe navigation tabs to verify live interactivity + multi-portal coverage
    const reqPortalsJson = JSON.stringify(reqPortals)
    const expectNeedlesJson = JSON.stringify(options.expect ?? [])
    const evalRes = await send('Runtime.evaluate', {
      returnByValue: true,
      awaitPromise: true,
      expression: `(async () => {
        const requiredPortals = ${reqPortalsJson};
        const expectNeedles = ${expectNeedlesJson};
        const text = (document.body?.innerText || '').trim();
        const missingExpected = expectNeedles.filter(needle => !text.includes(needle));
        const interactive = document.querySelectorAll('button, a[href], input, select, textarea, [role="tab"]').length;
        const stubPatterns = ['敬请' + '期待', '功能' + '开发中', 'Lorem ' + 'ipsum', 'TO' + 'DO:', '演示 401 ' + '与 200', '拓扑字段' + '演示', '接口' + '调试台', '接口' + '自测台'];
        const stubMatches = stubPatterns.filter(p => text.includes(p));
        const tabs = Array.from(document.querySelectorAll('[data-portal], [role="tab"], nav button, .tabs button, .tab-btn, [data-view], [data-tab]'))
          .filter(el => el.offsetParent !== null && !el.disabled)
          .slice(0, 6);
        let clickedTabs = 0;
        for (const tab of tabs) {
          tab.click();
          clickedTabs++;
          await new Promise(r => setTimeout(r, 160));
        }
        const missingPortals = [];
        for (const pid of requiredPortals) {
          const btn = document.querySelector('[data-portal="' + pid + '"]');
          const panel = document.querySelector('[data-portal-panel="' + pid + '"]');
          if (!btn || !panel) {
            missingPortals.push(pid);
            continue;
          }
          if (!btn.disabled) btn.click();
          await new Promise(r => setTimeout(r, 140));
          const pDisp = window.getComputedStyle(panel).display;
          const pText = (panel.innerText || '').trim();
          const pCtrl = panel.querySelectorAll('button, input, select, textarea, table, article, .card').length;
          if (pDisp === 'none' || (pText.length < 10 && pCtrl === 0)) {
            missingPortals.push(pid + (pDisp === 'none' ? '(面板隐藏未激活)' : '(空面板)'));
            continue;
          }
          const leakingPortals = requiredPortals.filter(otherId => {
            if (otherId === pid) return false;
            const otherPanel = document.querySelector('[data-portal-panel="' + otherId + '"]');
            return otherPanel && window.getComputedStyle(otherPanel).display !== 'none';
          });
          if (leakingPortals.length > 0) {
            missingPortals.push(pid + '(多端视图未隔离，同时漏出:' + leakingPortals.join('/') + ')');
          }
          const threadEls = Array.from(panel.querySelectorAll('[role="log"], .chat-thread, .wb-thread, .wb-col.mid, [id*="Thread"]'));
          for (const tel of threadEls) {
            const st = window.getComputedStyle(tel);
            if (st.display === 'none' || st.visibility === 'hidden') continue;
            const rect = tel.getBoundingClientRect();
            if (rect.width < 260 || rect.height < 140) {
              missingPortals.push(pid + '(桌面会话/主栏被挤压遮挡:' + Math.round(rect.width) + 'x' + Math.round(rect.height) + 'px)');
              break;
            }
          }
        }
        return { textLength: text.length, interactiveCount: interactive, clickedTabs, stubMatches, missingPortals, missingExpected, sample: text.slice(0, 400) };
      })()`,
    }, 20000)

    // Design System & Anti-Slop Craft Gate (v0.42: contrast, button craft, nested cards, raw **Markdown**, floating island nav)
    let designCraft: DesignCraftAuditReport | undefined
    if (options.enforceDesignCraft !== false) {
      try {
        const craftRes = await send('Runtime.evaluate', {
          returnByValue: true,
          awaitPromise: true,
          expression: buildDesignCraftEvalScript(reqPortals),
        }, 15000)
        const cVal = (craftRes.result as { value?: DesignCraftAuditReport } | undefined)?.value
        if (cVal && Array.isArray(cVal.violations)) {
          designCraft = cVal
        }
      } catch { /* non-fatal if page navigated */ }
    }

    // Split-pane / tablet viewport (720x900) anti-occlusion & responsive geometry gate
    let layoutIssues: string[] = []
    if (reqPortals.length > 0) {
      try {
        await send('Emulation.setDeviceMetricsOverride', {
          width: 720,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        })
        await new Promise(r => setTimeout(r, 180))
        const narrowRes = await send('Runtime.evaluate', {
          returnByValue: true,
          awaitPromise: true,
          expression: `(async () => {
            const requiredPortals = ${reqPortalsJson};
            const issues = [];
            const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
            if (docOverflow > 14) {
              issues.push('720px窄屏/分屏顶栏或全局发生横向溢出(scrollWidth超出' + Math.round(docOverflow) + 'px)');
            }
            for (const pid of requiredPortals) {
              const btn = document.querySelector('[data-portal="' + pid + '"]');
              const panel = document.querySelector('[data-portal-panel="' + pid + '"]');
              if (!btn || !panel) continue;
              if (!btn.disabled) btn.click();
              await new Promise(r => setTimeout(r, 120));
              const threadEls = Array.from(panel.querySelectorAll('[role="log"], .chat-thread, .wb-thread, .wb-col.mid, [id*="Thread"]'));
              for (const tel of threadEls) {
                const st = window.getComputedStyle(tel);
                if (st.display === 'none' || st.visibility === 'hidden') continue;
                const rect = tel.getBoundingClientRect();
                if (rect.width < 260 || rect.height < 140) {
                  issues.push(pid + '在720px分屏下会话/主作业区被挤压或遮挡(' + (tel.id || tel.className) + ':' + Math.round(rect.width) + 'x' + Math.round(rect.height) + 'px，要求宽>=260px且高>=140px)');
                  break;
                }
                const isLog = tel.getAttribute('role') === 'log' || tel.classList.contains('chat-thread') || tel.classList.contains('wb-thread');
                if (isLog && !['auto', 'scroll'].includes(st.overflowY)) {
                  issues.push(pid + '在720px分屏下会话消息流缺少内部独立滚动(overflow-y:' + st.overflowY + ')');
                  break;
                }
              }
            }
            return { issues };
          })()`,
        }, 8000)
        const nVal = ((narrowRes.result as { value?: { issues?: string[] } } | undefined)?.value ?? {})
        if (Array.isArray(nVal.issues)) layoutIssues = nVal.issues
        await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      } catch { /* non-fatal if emulation unavailable */ }
    }

    const val = ((evalRes.result as { value?: Record<string, unknown> } | undefined)?.value ?? {}) as {
      textLength?: number
      interactiveCount?: number
      clickedTabs?: number
      stubMatches?: string[]
      missingPortals?: string[]
      missingExpected?: string[]
      sample?: string
    }
    const textLength = Number(val.textLength ?? 0)
    const interactiveCount = Number(val.interactiveCount ?? 0)
    const clickedTabs = Number(val.clickedTabs ?? 0)
    const stubMatches = Array.isArray(val.stubMatches) ? val.stubMatches : []
    const missingPortals = Array.isArray(val.missingPortals) ? val.missingPortals : []
    const missingExpected = Array.isArray(val.missingExpected)
      ? val.missingExpected
      : (options.expect ?? []).filter(needle => !String(val.sample ?? '').includes(needle))
    const issues: string[] = []
    if (textLength < 15) issues.push(`页面疑似白屏或未渲染（可见文本仅 ${textLength} 字符）`)
    if (pageErrors.length) issues.push(`运行时 JS 异常 ${pageErrors.length} 条：${pageErrors[0]}`)
    if (consoleErrors.length) issues.push(`控制台报错 ${consoleErrors.length} 条：${consoleErrors[0]}`)
    if (failedRequests.length) issues.push(`页面资源或接口失败 ${failedRequests.length} 条：${failedRequests[0]}`)
    if (stubMatches.length) issues.push(`页面包含未完成占位或调试脚手架文案：${stubMatches.join('、')}`)
    if (missingPortals.length) issues.push(`多端原型门户未完整还原或为空面板：${missingPortals.join('、')}`)
    if (layoutIssues.length) issues.push(`响应式分屏/对话防遮挡几何校验未通过：${layoutIssues.join('；')}`)
    if (designCraft && !designCraft.ok) issues.push(`UI 设计系统与反 AI 味工艺门禁拦截（Design Craft Gate）：${designCraft.violations.join('；')}`)
    if (missingExpected.length) issues.push(`页面缺少预期内容：${missingExpected.join('、')}`)

    return {
      ok: issues.length === 0,
      mode: 'chrome-cdp',
      url,
      textLength,
      interactiveCount,
      clickedTabs,
      consoleErrors,
      pageErrors,
      failedRequests,
      stubMatches,
      ...(missingPortals.length ? { missingPortals } : {}),
      ...(designCraft ? { designCraft } : {}),
      ...(issues.length ? { error: issues.join('；') } : {}),
    }
  } catch (error) {
    return {
      ok: false,
      mode: 'chrome-cdp',
      url,
      textLength: 0,
      interactiveCount: 0,
      clickedTabs: 0,
      consoleErrors,
      pageErrors,
      failedRequests,
      stubMatches: [],
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    session?.close()
  }
}

export async function runDesignCraftGate(
  url: string,
  options: { requiredPortalIds?: string[]; timeoutMs?: number; requireCdp?: boolean } = {},
): Promise<DesignCraftAuditReport> {
  const smoke = await runBrowserRuntimeSmoke(url, {
    requiredPortalIds: options.requiredPortalIds,
    timeoutMs: options.timeoutMs,
    enforceDesignCraft: true,
    requireCdp: options.requireCdp,
  })
  return smoke.designCraft ?? {
    ok: smoke.ok,
    rawMarkdownHits: [],
    lowContrastHits: [],
    buttonCraftHits: [],
    structuralSlopHits: [],
    violations: smoke.ok ? [] : [smoke.error || '浏览器渲染校验未通过'],
  }
}

export type ConditionalCheckResult = {
  kind: string
  ok: boolean
  detail: string
}

export async function runConditionalRuntimeChecks(
  url: string,
  checks: string[],
  restartServer?: () => Promise<string | null>,
): Promise<{ ok: boolean; results: ConditionalCheckResult[] }> {
  const results: ConditionalCheckResult[] = []

  if (checks.includes('concurrency_stress')) {
    try {
      const probes = Array.from({ length: 12 }, (_, i) =>
        fetch(i % 2 === 0 ? `${url}/` : `${url}/api/health`, { signal: AbortSignal.timeout(4000) })
          .then(r => r.status)
          .catch(() => 0),
      )
      const statuses = await Promise.all(probes)
      const serverErrors = statuses.filter(s => s === 0 || s >= 500)
      results.push({
        kind: 'concurrency_stress',
        ok: serverErrors.length === 0,
        detail: serverErrors.length === 0
          ? '12 并发请求全部正常响应，零 5xx / 断连'
          : `12 并发请求中出现 ${serverErrors.length} 次失败/5xx (${serverErrors.join(',')})`,
      })
    } catch (err) {
      results.push({ kind: 'concurrency_stress', ok: false, detail: err instanceof Error ? err.message : String(err) })
    }
  }

  if (checks.includes('auth_boundary')) {
    try {
      const me = await fetch(`${url}/api/auth/me`, { signal: AbortSignal.timeout(3000) })
      if (me.status === 401 || me.status === 403) {
        results.push({ kind: 'auth_boundary', ok: true, detail: `未登录访问 /api/auth/me 正确返回 HTTP ${me.status}` })
      } else if (me.status === 200) {
        results.push({ kind: 'auth_boundary', ok: false, detail: '安全边界失败：未携带凭据访问 /api/auth/me 返回了 HTTP 200' })
      } else {
        // Endpoint not named /api/auth/me; probe /api/me
        const alt = await fetch(`${url}/api/me`, { signal: AbortSignal.timeout(3000) })
        const ok = alt.status !== 200
        results.push({
          kind: 'auth_boundary',
          ok,
          detail: ok ? `认证边界探测未发现未授权 200 泄露（HTTP ${alt.status}）` : '安全边界失败：未登录访问 /api/me 返回 200',
        })
      }
    } catch (err) {
      results.push({ kind: 'auth_boundary', ok: false, detail: err instanceof Error ? err.message : String(err) })
    }
  }

  if (checks.includes('persistence_restart') && restartServer) {
    try {
      const before = await fetch(`${url}/`, { signal: AbortSignal.timeout(4000) })
      if (!before.ok) throw new Error(`重启前服务返回 HTTP ${before.status}`)
      const nextUrl = await restartServer()
      if (!nextUrl) throw new Error('服务重启后未能重新监听端口')
      const after = await fetch(`${nextUrl}/`, { signal: AbortSignal.timeout(4000) })
      const ok = after.ok
      results.push({
        kind: 'persistence_restart',
        ok,
        detail: ok ? '相同数据目录重启服务成功，页面与存储状态正常恢复' : `重启后返回 HTTP ${after.status}`,
      })
    } catch (err) {
      results.push({ kind: 'persistence_restart', ok: false, detail: err instanceof Error ? err.message : String(err) })
    }
  }

  return { ok: results.every(r => r.ok), results }
}

export type BrownfieldInfo = {
  isBrownfield: boolean
  fileCount: number
  sampleFiles: string[]
}

const SCAFFOLD_IGNORE = new Set(['.gitignore', 'readme.md', 'license', 'license.md', '.ds_store', 'docs/01-prd.md', 'docs/02-design.md'])

/**
 * Detects whether a repository already has an existing codebase (brownfield) vs an empty greenfield scaffold.
 * Uses `git ls-files` so ignored build outputs / node_modules are never counted.
 */
export function detectRepoBrownfield(repoDir?: string | null): BrownfieldInfo {
  if (!repoDir || !existsSync(repoDir)) return { isBrownfield: false, fileCount: 0, sampleFiles: [] }
  try {
    const raw = readGit(repoDir, 'ls-files', '-z')
    const all = raw.split('\0').filter(Boolean)
    const codeFiles = all.filter(f => {
      const lower = f.toLowerCase()
      if (SCAFFOLD_IGNORE.has(lower)) return false
      if (lower.startsWith('.skills/') || lower.startsWith('.git/')) return false
      return true
    })
    return {
      isBrownfield: codeFiles.length >= 3,
      fileCount: codeFiles.length,
      sampleFiles: codeFiles.slice(0, 45),
    }
  } catch {
    return { isBrownfield: false, fileCount: 0, sampleFiles: [] }
  }
}

export type DesignCheckResult = {
  ok: boolean
  charCount: number
  matchedSections: string[]
  missingSections: string[]
  deepDimensions?: {
    matched: string[]
    missing: string[]
  }
  summary: string
}

export type QaContractDepthResult = {
  ok: boolean
  fileCount: number
  matchedDimensions: string[]
  missingDimensions: string[]
  summary: string
}

/**
 * Deterministic structural gate for Stage 2 Architecture & Contract Design (`docs/02-design.md`).
 * Ensures the document is substantive and covers core architectural dimensions.
 * For brownfield repositories (`isBrownfield: true`), additionally enforces explicit existing-code reuse & modification mapping.
 * When `requireDeepContract: true` (v0.43 Deep Planning 2.0), additionally enforces the 4-Dimensional Deep Engineering Contract:
 *   (1) Modular Domain/Guard Directory Topology, (2) Multi-Turn State Machine, Loop-Breaker & Optimistic Version Lock,
 *   (3) Generative UI Rich Business Card Payload Schema, (4) Native Search Index (FTS5/GIN) & Programmatic Scale Seed.
 */
export function checkDesignArtifact(
  content: string,
  options: {
    isBrownfield?: boolean
    requireDeepContract?: boolean
    ecosystem?: string
    hasFrontend?: boolean
    hasStatefulTx?: boolean
    hasAi?: boolean
    hasSearchIndex?: boolean
  } = {},
): DesignCheckResult {
  const trimmed = (content || '').trim()
  const charCount = trimmed.length
  const hasFrontend = options.hasFrontend !== false
  const hasStatefulTx = options.hasStatefulTx !== false
  const hasAi = options.hasAi !== false
  const hasSearchIndex = options.hasSearchIndex === true || hasAi

  const checks: { name: string; pattern: RegExp; requiredForBrownfield?: boolean }[] = [
    { name: '架构与模块边界', pattern: /架构|模块|目录|分层|组件|边界|architecture|module|component|layout|boundary|internal\/|cmd\/|app\//i },
    {
      name: hasStatefulTx ? '数据模型与状态流转' : '数据结构与边界状态',
      pattern: hasStatefulTx
        ? /数据|表结构|表|实体|字段|状态机|状态流转|存储|schema|table|entity|state|model|sqlite|sql/i
        : /数据|表|结构体|接口体|配置|状态|schema|struct|type|interface|model|table|config|sql|yaml/i,
    },
    { name: '接口契约与并发/权限策略', pattern: /接口|API|路由|命令行|命令|契约|并发|锁|事务|权限|鉴权|异常|错误|contract|endpoint|route|cli|command|concurrency|lock|auth|error/i },
  ]
  if (options.isBrownfield) {
    checks.push({
      name: '存量代码复用与改动范围',
      pattern: /复用|现有|既有|存量代码|改造范围|影响范围|拟修改|不破坏|向后兼容|reuse|existing|legacy|modify|impact/i,
      requiredForBrownfield: true,
    })
  }
  const matchedSections: string[] = []
  const missingSections: string[] = []
  let hasReuseSection = !options.isBrownfield
  for (const c of checks) {
    if (c.pattern.test(trimmed)) {
      matchedSections.push(c.name)
      if (c.requiredForBrownfield) hasReuseSection = true
    } else {
      missingSections.push(c.name)
    }
  }

  const cleanMd = trimmed.replace(/<!--[\s\S]*?-->/g, '')
  const deepChecks: { name: string; pattern: RegExp }[] = [
    {
      name: '模块化领域与卫兵目录拓扑',
      pattern: hasFrontend
        ? /(?:`?src\/domains\/[a-z0-9_.-]+`?|`?src\/guards\/[a-z0-9_.-]+`?|`?public\/cards\/[a-z0-9_.-]+`?)/i
        : /(?:`?(?:src|internal|app|cmd|pkg|services|handlers|routers)\/[a-z0-9_./-]+`?)/i,
    },
    {
      name: hasStatefulTx ? '状态机熔断与乐观版本锁矩阵' : '边界错误码与并发/重试韧性矩阵',
      pattern: hasStatefulTx
        ? /(?:unresolved_streak|loop[_-]?breaker|连续未决|前置.*核验|防幻觉)[\s\S]{0,1800}?(?:\b409\b|expectedVersion|version\s*(?:INTEGER|=|\+)|action[_-]?token|idempotency[_-]?key)|(?:\b409\b|expectedVersion|version\s*(?:INTEGER|=|\+)|action[_-]?token|idempotency[_-]?key)[\s\S]{0,1800}?(?:unresolved_streak|loop[_-]?breaker|连续未决|前置.*核验|防幻觉|状态流转)/i
        : /(?:\b400\b|\b401\b|\b403\b|\b404\b|\b409\b|\b422\b|\b429\b|exit\s*code|非\s*0|backoff|retry|timeout|graceful|idempoten|validation|并发|校验)/i,
    },
    {
      name: hasFrontend ? '生成式富业务卡片载荷契约' : '接口输入输出与错误信封契约',
      pattern: hasFrontend
        ? /(?:cards\s*[:：]\s*\[|renderRichCard\s*\(|`?(?:entity|confirm|steps|trace|internal_note)`?[\s\S]{0,200}?(?:actionToken|action_token|fields|spans))/i
        : /(?:(?:GET|POST|PUT|PATCH|DELETE)\s+\/[a-z0-9_/:.-]+|--[a-z0-9-]+|JSON\s*Schema|Protobuf|status\s*\d{3}|response|stdout|stderr)/i,
    },
    {
      name: hasSearchIndex ? '原生倒排索引与规模化业务种子' : '存储Schema与配置初始化契约',
      pattern: hasSearchIndex
        ? /(?:USING\s+fts5|\bfts5\b[\s\S]{0,160}?\bbm25\b|USING\s+GIN|tsvector)[\s\S]{0,1500}?src\/seed\.mjs|src\/seed\.mjs[\s\S]{0,1500}?(?:USING\s+fts5|\bfts5\b|USING\s+GIN|bm25|倒排索引)/i
        : /(?:CREATE TABLE|\.sql|migration|schema|struct\b|interface\b|config|fixture|seed)/i,
    },
  ]
  const deepMatched: string[] = []
  const deepMissing: string[] = []
  for (const dc of deepChecks) {
    if (dc.pattern.test(cleanMd)) deepMatched.push(dc.name)
    else deepMissing.push(dc.name)
  }

  const hasHeading = /^#{1,3}\s+\S/m.test(cleanMd)
  const minMatched = options.isBrownfield ? 3 : 2
  const minChars = options.requireDeepContract ? 320 : 120
  const deepOk = !options.requireDeepContract || deepMatched.length >= 3
  const ok = charCount >= minChars && hasHeading && matchedSections.length >= minMatched && hasReuseSection && deepOk

  const summary = ok
    ? `结构 Check 通过（${charCount} 字符，覆盖：${matchedSections.join('、')}${options.requireDeepContract ? `；四维深度契约命中 ${deepMatched.length}/4：${deepMatched.join('、')}` : ''}${missingSections.length ? `；可补充：${missingSections.join('、')}` : ''}）`
    : charCount < minChars
      ? `设计文档过短（${charCount} 字符 < ${minChars}），缺少实质架构与深度契约内容`
      : !hasHeading
        ? '设计文档缺少清晰的 Markdown 章节标题'
        : !hasReuseSection
          ? `存量仓库设计文档缺少「存量代码复用与改动范围」章节（需列出现有可复用模块与拟修改文件清单）`
          : !deepOk
            ? `四维深度工程契约覆盖不足（仅命中 ${deepMatched.length}/4：${deepMatched.join('、') || '无'}；请补齐：${deepMissing.join('、')}）`
            : `设计文档覆盖维度不足（仅覆盖：${matchedSections.join('、') || '无'}；缺少：${missingSections.join('、')}）`
  return {
    ok,
    charCount,
    matchedSections,
    missingSections,
    deepDimensions: { matched: deepMatched, missing: deepMissing },
    summary,
  }
}

function stripCodeCommentsForGate(src: string, filePath = ''): string {
  const noC = String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
  if (/\.py$/i.test(filePath)) {
    return noC.replace(/(^|\s)#.*$/gm, '$1')
  }
  return noC
}

function extractAssertionStatements(codeOnly: string): string[] {
  const statements: string[] = []
  const rx = /\b(?:assert(?:\.[a-zA-Z_$][\w$]*)?|assert_eq!|assert_ne!|assert!|require\.[a-zA-Z_$][\w$]*|expect|t\.(?:Error|Errorf|Fatal|Fatalf)|pytest\.raises|self\.assert[A-Za-z0-9_]*)\s*\(/g
  let m: RegExpExecArray | null
  while ((m = rx.exec(codeOnly)) !== null) {
    const start = m.index
    let depth = 0
    let inStr: string | null = null
    let end = Math.min(codeOnly.length, start + 420)
    for (let i = start; i < end; i++) {
      const ch = codeOnly[i]
      if (inStr) {
        if (ch === '\\') { i++; continue }
        if (ch === inStr) inStr = null
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue }
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) {
          // Capture chained matcher like expect(x).toBe(409)
          const tail = codeOnly.slice(i + 1, Math.min(codeOnly.length, i + 90)).match(/^\s*\.[a-zA-Z_$][\w$]*\s*\([^)]*\)/)
          end = tail ? i + 1 + tail[0].length : i + 1
          break
        }
      }
    }
    statements.push(codeOnly.slice(start, end))
  }
  // Python bare statement `assert expr`
  for (const pm of codeOnly.matchAll(/^[ \t]*assert\s+(?!\s*\()([^\n]+)/gm)) {
    statements.push(pm[0])
  }
  return statements
}

/**
 * Deterministic adversarial depth check for M2 independent QA contract tests (v0.44 hardened, v0.56 multi-stack).
 * Strips all comments first and inspects real executable assertion calls across JS/TS/Go/Python/Rust
 * so comment-only stubs or bare keywords can NEVER pass.
 */
export function checkQaContractDepth(
  files: { path: string; content: string }[],
  options: {
    requireAdversarialDepth?: boolean
    ecosystem?: string
    hasFrontend?: boolean
    hasStatefulTx?: boolean
    hasAi?: boolean
  } = {},
): QaContractDepthResult {
  const codeOnly = files.map(f => stripCodeCommentsForGate(f.content, f.path)).join('\n')
  const assertionList = extractAssertionStatements(codeOnly)
  const assertionsJoined = assertionList.join('\n')
  const hasFrontend = options.hasFrontend !== false
  const hasStatefulTx = options.hasStatefulTx !== false
  const hasAi = options.hasAi !== false
  const hasMultiLangTests = files.some(f => /\.(?:go|py|rs)$/i.test(f.path))
  const hasTestBlock =
    /\b(?:test|it)\s*\(/.test(codeOnly) ||
    /func\s+Test[A-Z_]\w*\s*\(/.test(codeOnly) ||
    /def\s+test_[a-zA-Z0-9_]+\s*\(/.test(codeOnly) ||
    /#\[test\]/.test(codeOnly)
  const hasExecutableTests = assertionList.length > 0 && (hasTestBlock || !hasMultiLangTests)
  const requestCallCount = (codeOnly.match(/\b(?:fetch|http\.request|https\.request|httptest\.NewRequest|client\.(?:get|post|put|delete)|execFileSync|spawnSync)\s*\(/g) ?? []).length

  const dimensions: { name: string; matched: boolean }[] = [
    {
      name: '虚构实体防幻觉与边界拒答断言',
      matched: hasExecutableTests &&
        /(?:\b404\b|\b403\b|\b400\b|\b422\b|not[_-]?found|unauthorized|forbidden|invalid|拒答|未找到|查无|不存在|entity_not_found|err\s*!=\s*nil|status\s*!=\s*0)/i.test(assertionsJoined),
    },
    {
      name: hasAi || hasStatefulTx ? '多轮状态流转与未决熔断升级断言' : '多步状态迁移与异常恢复断言',
      matched: hasExecutableTests &&
        (requestCallCount >= 2 || assertionList.length >= 2) &&
        (hasAi || hasStatefulTx
          ? /(?:unresolved_streak|streak|escalat|handoff|loop[_-]?breaker|awaiting_slot|转人工|熔断|['"`](?:escalated|handoff|resolved|confirmed|cancelled|closed|in_progress)['"`])/i.test(assertionsJoined)
          : /(?:retry|backoff|timeout|recover|graceful|closed|settled|processed|done|failed|completed|status|state)/i.test(assertionsJoined)),
    },
    {
      name: hasStatefulTx ? '并发乐观锁(409/version)与幂等令牌断言' : '并发竞争/限流与幂等保护断言',
      matched: hasExecutableTests && (
        /(?:\b409\b|\b429\b|expectedVersion|version|idempoten|action[_-]?token|actionToken|conflict|duplicate|rate[_-]?limit|concurrent|WaitGroup)/i.test(assertionsJoined) ||
        (/\b(?:Promise\.all|sync\.WaitGroup|asyncio\.gather)\b/.test(codeOnly) && assertionList.length >= 2)
      ),
    },
    {
      name: hasFrontend ? '前端门户脚本与生成式富业务卡片断言' : '接口响应Schema/CLI输出契约断言',
      matched: hasExecutableTests && (
        hasFrontend
          ? /(?:data-portal|portal-us|renderRichCard|data-rich-card|\.cards\b|['"`]cards['"`]|ui-kit)/i.test(assertionsJoined)
          : /(?:content-type|application\/json|schema|items|code|error|stdout|exit|headers|payload|['"`][a-z_]+['"`])/i.test(assertionsJoined)
      ),
    },
  ]

  const matchedDimensions = dimensions.filter(d => d.matched).map(d => d.name)
  const missingDimensions = dimensions.filter(d => !d.matched).map(d => d.name)
  const minRequired = options.requireAdversarialDepth ? 3 : 0
  const ok = files.length > 0 && matchedDimensions.length >= minRequired
  const summary = ok
    ? `QA 对抗性深度核验通过（${files.length} 套测试卷，${assertionList.length} 条可执行断言，命中 ${matchedDimensions.length}/4 维：${matchedDimensions.join('、')}）`
    : !hasExecutableTests
      ? `QA 测试卷缺少可执行的 test()/assert.* 断言代码（已剥离注释后仅检出 ${assertionList.length} 条断言），禁止以注释占位蒙混过关`
      : `QA 契约测试对抗性深度不足（去注释后仅命中 ${matchedDimensions.length}/4 维：${matchedDimensions.join('、') || '无'}；必须补充可执行断言：${missingDimensions.join('、')}）`
  return {
    ok,
    fileCount: files.length,
    matchedDimensions,
    missingDimensions,
    summary,
  }
}

export type BrowserActionStep = {
  action: 'goto' | 'click' | 'fill' | 'select' | 'wait' | 'assert_text' | 'assert_selector' | 'snapshot'
  url?: string
  selector?: string
  value?: string
  text?: string
  ms?: number
}

export type BrowserScenarioResult = {
  ok: boolean
  finalUrl: string
  title: string
  steps: { index: number; action: string; ok: boolean; detail: string }[]
  consoleErrors: string[]
  pageErrors: string[]
  failedRequests: string[]
  domSample: string
  missingPortals?: string[]
  error?: string
}

function assertLocalhostUrl(raw: string): string {
  const parsed = new URL(String(raw ?? '').trim())
  if (parsed.protocol !== 'http:') throw new Error('安全策略拦截：内置 browser_interact 仅允许 http://127.0.0.1 或 http://localhost 本地预览地址')
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error(`安全策略拦截：禁止内置 browser_interact 访问外部域名 ${parsed.hostname}（外网调研请用 web_search / web_fetch）`)
  }
  return parsed.href
}

/**
 * Zero-dependency built-in headless Chrome CDP interactive scenario runner (strictly localhost-only).
 * Lets engineering & independent QA agents drive real UI flows (login -> fill -> click -> assert DOM/console/network).
 */
export async function runLocalBrowserScenario(
  startUrl: string,
  steps: BrowserActionStep[] = [],
  timeoutMs = 20000,
): Promise<BrowserScenarioResult> {
  const entryUrl = assertLocalhostUrl(startUrl)
  const boundedSteps = (Array.isArray(steps) ? steps : []).slice(0, 20)
  for (const s of boundedSteps) {
    if (s.action === 'goto' && s.url) assertLocalhostUrl(s.url)
  }

  const chrome = findChrome()
  if (!chrome || typeof WebSocket === 'undefined') {
    return {
      ok: false,
      finalUrl: entryUrl,
      title: '',
      steps: [],
      consoleErrors: [],
      pageErrors: [],
      failedRequests: [],
      domSample: '',
      error: '本机未检测到 Chrome/Chromium 或 Node WebSocket 不可用',
    }
  }

  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const failedRequests: string[] = []
  const stepResults: { index: number; action: string; ok: boolean; detail: string }[] = []
  let session: Awaited<ReturnType<typeof openChromeCdpSession>> | null = null

  try {
    session = await openChromeCdpSession(chrome, 'harness-cdp-act-')
    const ws = session.ws

    let nextId = 1
    const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>()
    let loadCounter = 0

    ws.addEventListener('message', event => {
      let msg: Record<string, unknown>
      try { msg = JSON.parse(String(event.data)) } catch { return }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id)!
        pending.delete(msg.id)
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)))
        else p.resolve((msg.result ?? {}) as Record<string, unknown>)
        return
      }
      const method = String(msg.method ?? '')
      const params = (msg.params ?? {}) as Record<string, unknown>
      if (method === 'Page.loadEventFired') {
        loadCounter++
      } else if (method === 'Runtime.exceptionThrown') {
        const det = (params.exceptionDetails ?? {}) as { text?: string; exception?: { description?: string } }
        pageErrors.push(String(det.exception?.description || det.text || 'Uncaught JS exception').slice(0, 300))
      } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
        const args = Array.isArray(params.args) ? params.args as { value?: unknown; description?: string }[] : []
        const text = args.map(a => a.description ?? String(a.value ?? '')).join(' ').trim()
        if (text) consoleErrors.push(text.slice(0, 300))
      } else if (method === 'Network.responseReceived') {
        const resp = (params.response ?? {}) as { status?: number; url?: string }
        const status = Number(resp.status ?? 0)
        const reqUrl = String(resp.url ?? '')
        if (status >= 400 && !reqUrl.endsWith('/favicon.ico')) {
          failedRequests.push(`HTTP ${status} ${reqUrl}`)
        }
      }
    })

    const send = (method: string, params: Record<string, unknown> = {}, cmdTimeout = 6000) =>
      new Promise<Record<string, unknown>>((resolveCmd, rejectCmd) => {
        const id = nextId++
        const timer = setTimeout(() => {
          if (pending.delete(id)) rejectCmd(new Error(`CDP ${method} 超时`))
        }, cmdTimeout)
        pending.set(id, {
          resolve: v => { clearTimeout(timer); resolveCmd(v) },
          reject: e => { clearTimeout(timer); rejectCmd(e) },
        })
        ws!.send(JSON.stringify({ id, method, params }))
      })

    const evalJs = async <T = unknown>(expression: string): Promise<T> => {
      const r = await send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression }, 8000)
      if (r.exceptionDetails) {
        const det = r.exceptionDetails as { text?: string; exception?: { description?: string } }
        throw new Error(String(det.exception?.description || det.text || 'JS eval failed'))
      }
      return (r.result as { value?: T } | undefined)?.value as T
    }

    const navigateAndWait = async (targetUrl: string) => {
      const before = loadCounter
      await send('Page.navigate', { url: targetUrl })
      const dl = Date.now() + Math.min(timeoutMs, 8000)
      while (loadCounter === before && Date.now() < dl) {
        await new Promise(r => setTimeout(r, 100))
      }
      await new Promise(r => setTimeout(r, 350))
    }

    await send('Page.enable')
    await send('Runtime.enable')
    await send('Network.enable')
    await navigateAndWait(entryUrl)

    const deadline = Date.now() + Math.max(5000, Math.min(timeoutMs, 45000))
    for (let i = 0; i < boundedSteps.length; i++) {
      if (Date.now() > deadline) {
        stepResults.push({ index: i + 1, action: boundedSteps[i].action, ok: false, detail: '交互脚本总超时' })
        break
      }
      const step = boundedSteps[i]
      try {
        if (step.action === 'goto') {
          const u = assertLocalhostUrl(String(step.url ?? entryUrl))
          await navigateAndWait(u)
          stepResults.push({ index: i + 1, action: 'goto', ok: true, detail: `已打开 ${u}` })
        } else if (step.action === 'wait') {
          if (step.selector) {
            const selJson = JSON.stringify(step.selector)
            const waitMs = Math.min(Math.max(step.ms ?? 3000, 200), 8000)
            const found = await evalJs<boolean>(`(async () => {
              const dl = Date.now() + ${waitMs};
              while (Date.now() < dl) {
                if (document.querySelector(${selJson})) return true;
                await new Promise(r => setTimeout(r, 100));
              }
              return false;
            })()`)
            stepResults.push({ index: i + 1, action: 'wait', ok: Boolean(found), detail: found ? `元素已出现：${step.selector}` : `等待元素超时：${step.selector}` })
          } else {
            const ms = Math.min(Math.max(step.ms ?? 400, 50), 5000)
            await new Promise(r => setTimeout(r, ms))
            stepResults.push({ index: i + 1, action: 'wait', ok: true, detail: `等待 ${ms}ms` })
          }
        } else if (step.action === 'click') {
          const sel = String(step.selector ?? '')
          const res = await evalJs<{ ok: boolean; detail: string }>(`(() => {
            const el = document.querySelector(${JSON.stringify(sel)});
            if (!el) return { ok: false, detail: '未找到元素: ' + ${JSON.stringify(sel)} };
            if (el.disabled) return { ok: false, detail: '元素被禁用: ' + ${JSON.stringify(sel)} };
            el.scrollIntoView({ block: 'center' });
            el.click();
            return { ok: true, detail: '已点击 ' + ${JSON.stringify(sel)} + ' (' + (el.innerText || el.value || '').trim().slice(0, 40) + ')' };
          })()`)
          await new Promise(r => setTimeout(r, 250))
          stepResults.push({ index: i + 1, action: 'click', ok: Boolean(res?.ok), detail: res?.detail ?? '点击失败' })
        } else if (step.action === 'fill') {
          const sel = String(step.selector ?? '')
          const val = String(step.value ?? '')
          const res = await evalJs<{ ok: boolean; detail: string }>(`(() => {
            const el = document.querySelector(${JSON.stringify(sel)});
            if (!el) return { ok: false, detail: '未找到输入框: ' + ${JSON.stringify(sel)} };
            el.focus();
            el.value = ${JSON.stringify(val)};
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return { ok: true, detail: '已输入 ' + ${JSON.stringify(sel)} };
          })()`)
          stepResults.push({ index: i + 1, action: 'fill', ok: Boolean(res?.ok), detail: res?.detail ?? '输入失败' })
        } else if (step.action === 'select') {
          const sel = String(step.selector ?? '')
          const val = String(step.value ?? '')
          const res = await evalJs<{ ok: boolean; detail: string }>(`(() => {
            const el = document.querySelector(${JSON.stringify(sel)});
            if (!el) return { ok: false, detail: '未找到下拉框: ' + ${JSON.stringify(sel)} };
            el.value = ${JSON.stringify(val)};
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return { ok: true, detail: '已选择 ' + ${JSON.stringify(val)} };
          })()`)
          stepResults.push({ index: i + 1, action: 'select', ok: Boolean(res?.ok), detail: res?.detail ?? '选择失败' })
        } else if (step.action === 'assert_text') {
          const expected = String(step.text ?? '')
          const sel = step.selector ? String(step.selector) : ''
          const res = await evalJs<{ ok: boolean; detail: string }>(`(() => {
            const root = ${sel ? `document.querySelector(${JSON.stringify(sel)})` : 'document.body'};
            if (!root) return { ok: false, detail: '未找到断言容器: ' + ${JSON.stringify(sel)} };
            const txt = (root.innerText || '').trim();
            const ok = txt.includes(${JSON.stringify(expected)});
            return { ok, detail: ok ? '文本命中: ' + ${JSON.stringify(expected)} : '未包含预期文本: ' + ${JSON.stringify(expected)} + '（实际片段: ' + txt.slice(0, 120) + '）' };
          })()`)
          stepResults.push({ index: i + 1, action: 'assert_text', ok: Boolean(res?.ok), detail: res?.detail ?? '断言失败' })
        } else if (step.action === 'assert_selector') {
          const sel = String(step.selector ?? '')
          const count = await evalJs<number>(`document.querySelectorAll(${JSON.stringify(sel)}).length`)
          stepResults.push({ index: i + 1, action: 'assert_selector', ok: count > 0, detail: count > 0 ? `命中 ${count} 个元素：${sel}` : `未找到匹配元素：${sel}` })
        } else if (step.action === 'snapshot') {
          const sel = step.selector ? String(step.selector) : ''
          const snap = await evalJs<string>(`((${sel ? `document.querySelector(${JSON.stringify(sel)})` : 'document.body'})?.innerText || '').trim().slice(0, 800)`)
          stepResults.push({ index: i + 1, action: 'snapshot', ok: true, detail: snap || '(空文本)' })
        }
      } catch (err) {
        stepResults.push({ index: i + 1, action: step.action, ok: false, detail: err instanceof Error ? err.message : String(err) })
      }
    }

    const meta = await evalJs<{ url: string; title: string; sample: string }>(`({
      url: location.href,
      title: document.title || '',
      sample: (document.body?.innerText || '').trim().slice(0, 1000)
    })`)
    const allStepsOk = stepResults.every(s => s.ok)
    const ok = allStepsOk && pageErrors.length === 0 && consoleErrors.length === 0
    return {
      ok,
      finalUrl: meta?.url || entryUrl,
      title: meta?.title || '',
      steps: stepResults,
      consoleErrors,
      pageErrors,
      failedRequests,
      domSample: meta?.sample || '',
    }
  } catch (err) {
    return {
      ok: false,
      finalUrl: entryUrl,
      title: '',
      steps: stepResults,
      consoleErrors,
      pageErrors,
      failedRequests,
      domSample: '',
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    session?.close()
  }
}

export type TargetIntegrationEntry = {
  id: string
  label: string
  mode: string
  isMock: boolean
  scope: 'internal_temp' | 'external_sandbox' | 'real'
  sunsetStage?: string
  hitCount?: number
  envKey?: string
  note?: string
}

export type TargetMockLedgerReport = {
  ok: boolean
  probedHealth: boolean
  declaredIntegrations: TargetIntegrationEntry[]
  mockOrDegradedCount: number
  internalTempCount: number
  realExternalCount: number
  totalMockHits: number
  expiredMocks: string[]
  undeclaredSuspectFiles: string[]
  summary: string
}

const SILENT_IMPERSONATION_RE = /(?:模拟(?:微信|支付宝)?支付成功|模拟短信已发送|模拟大模型实时生成|fake_openai_response|silent_mock_llm|mock_payment_success)/i
const HONEST_DISCLOSURE_RE = /(?:executionMode|executionSource|sandbox_stub|local_engine|isMock|沙箱仿真|本地检索)/i
const TEMP_MOCK_MARKER_RE = /\/\/\s*TEMP_MOCK(?:\s*\(\s*sunset\s*=\s*([A-Za-z0-9_-]+)\s*\))?/i

function isStageReachedOrPassed(currentStageId: string | undefined, sunsetStage: string | undefined, isFinalMilestone: boolean): boolean {
  if (isFinalMilestone) return true
  if (!currentStageId || !sunsetStage) return false
  if (currentStageId.toUpperCase() === sunsetStage.toUpperCase()) return true
  const cm = currentStageId.match(/^S0*(\d+)$/i)
  const sm = sunsetStage.match(/^S0*(\d+)$/i)
  if (cm && sm) return Number(cm[1]) >= Number(sm[1])
  return false
}

const MAX_MOCK_LEDGER_SOURCE_FILES = 500

function extractOnlyComments(src: string): string {
  const comments: string[] = []
  let i = 0
  let inS = false
  let inD = false
  let inT = false
  while (i < src.length) {
    const ch = src[i]
    const next = src[i + 1] ?? ''
    if (!inS && !inD && !inT) {
      if (ch === '/' && next === '/') {
        const end = src.indexOf('\n', i)
        const sliceEnd = end < 0 ? src.length : end
        comments.push(src.slice(i, sliceEnd))
        i = sliceEnd
        continue
      }
      if (ch === '/' && next === '*') {
        const end = src.indexOf('*/', i + 2)
        const sliceEnd = end < 0 ? src.length : end + 2
        comments.push(src.slice(i, sliceEnd))
        i = sliceEnd
        continue
      }
      if (ch === '\'') inS = true
      else if (ch === '"') inD = true
      else if (ch === '`') inT = true
      i++
      continue
    }
    if (ch === '\\') {
      i += 2
      continue
    }
    if (inS && ch === '\'') inS = false
    else if (inD && ch === '"') inD = false
    else if (inT && ch === '`') inT = false
    i++
  }
  return comments.join('\n')
}

function collectProductionSourceFiles(dir: string, rootDir = resolve(dir), acc: string[] = []): string[] {
  const absDir = resolve(dir)
  if (!dir || !existsSync(absDir) || acc.length >= MAX_MOCK_LEDGER_SOURCE_FILES) return acc
  let entries
  try { entries = readdirSync(absDir, { withFileTypes: true }) } catch { return acc }
  for (const ent of entries) {
    if (acc.length >= MAX_MOCK_LEDGER_SOURCE_FILES) break
    if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'test' || ent.name === 'tests' || ent.name === 'docs') continue
    const full = join(absDir, ent.name)
    const rel = relative(rootDir, full).replaceAll('\\', '/')
    if (ent.isDirectory()) {
      collectProductionSourceFiles(full, rootDir, acc)
    } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase()) && !isTestOrDocFile(rel)) {
      acc.push(rel)
    }
  }
  return acc
}

export async function probeTargetMockLedger(
  baseUrl: string,
  workspace?: string,
  opts: { currentStageId?: string; isFinalMilestone?: boolean } = {},
): Promise<TargetMockLedgerReport> {
  const isFinal = opts.isFinalMilestone !== false
  let probedHealth = false
  const declaredIntegrations: TargetIntegrationEntry[] = []

  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/health`, { signal: AbortSignal.timeout(2500) })
      if (res.ok) {
        const ct = res.headers.get('content-type') ?? ''
        if (ct.includes('json')) {
          probedHealth = true
          const body = await res.json() as { integrations?: Record<string, unknown>[] }
          if (Array.isArray(body?.integrations)) {
            for (const raw of body.integrations.slice(0, 20)) {
              if (!raw || typeof raw !== 'object') continue
              const mode = String(raw.mode ?? (raw.isMock ? 'sandbox_stub' : 'real_api'))
              const isMock = typeof raw.isMock === 'boolean'
                ? raw.isMock
                : (mode !== 'real_api' && mode !== 'real_external_api')
              const rawScope = String(raw.scope ?? '')
              const scope: TargetIntegrationEntry['scope'] = !isMock
                ? 'real'
                : (rawScope === 'internal_temp' || mode === 'internal_temp_mock' ? 'internal_temp' : 'external_sandbox')
              const sunsetStage = typeof raw.sunsetStage === 'string' && raw.sunsetStage.trim()
                ? raw.sunsetStage.trim()
                : (scope === 'internal_temp' ? 'final_slice' : undefined)
              const hitCount = typeof raw.hitCount === 'number' && raw.hitCount >= 0 ? raw.hitCount : undefined
              declaredIntegrations.push({
                id: String(raw.id ?? raw.name ?? `int_${declaredIntegrations.length + 1}`),
                label: String(raw.label ?? raw.name ?? raw.id ?? '外部集成'),
                mode,
                isMock,
                scope,
                ...(sunsetStage ? { sunsetStage } : {}),
                ...(hitCount !== undefined ? { hitCount } : {}),
                ...(typeof raw.envKey === 'string' && raw.envKey ? { envKey: raw.envKey } : {}),
                ...(typeof raw.note === 'string' && raw.note ? { note: raw.note.slice(0, 160) } : {}),
              })
            }
          }
        }
      }
    } catch { /* target may be pure static preview without /api/health */ }
  }

  const expiredMocks: string[] = []
  for (const it of declaredIntegrations) {
    if (it.isMock && it.scope === 'internal_temp' && isStageReachedOrPassed(opts.currentStageId, it.sunsetStage, isFinal)) {
      expiredMocks.push(`${it.label} (${it.id}，应于 ${it.sunsetStage || '终局合龙'} 前替换为真实现)`)
    }
  }

  const undeclaredSuspectFiles: string[] = []
  if (workspace && existsSync(workspace)) {
    const absRoot = resolve(workspace)
    const files = collectProductionSourceFiles(absRoot, absRoot)
    for (const rel of files) {
      const full = join(absRoot, rel)
      try {
        if (statSync(full).size > 300 * 1024) continue
        const text = readFileSync(full, 'utf8')
        if (SILENT_IMPERSONATION_RE.test(text) && !HONEST_DISCLOSURE_RE.test(text)) {
          undeclaredSuspectFiles.push(rel)
        }
        const commentOnlyText = extractOnlyComments(text)
        const tm = commentOnlyText.match(TEMP_MOCK_MARKER_RE)
        if (tm && isStageReachedOrPassed(opts.currentStageId, tm[1], isFinal)) {
          expiredMocks.push(`${rel} (残留 // TEMP_MOCK${tm[1] ? ` sunset=${tm[1]}` : ''} 临时桩未转正)`)
        }
      } catch { /* ignore */ }
    }
  }

  const mockOrDegradedCount = declaredIntegrations.filter(x => x.isMock).length
  const internalTempCount = declaredIntegrations.filter(x => x.isMock && x.scope === 'internal_temp').length
  const realExternalCount = declaredIntegrations.filter(x => !x.isMock).length
  const totalMockHits = declaredIntegrations.reduce((acc, x) => acc + (x.isMock ? (x.hitCount ?? 0) : 0), 0)
  const ok = undeclaredSuspectFiles.length === 0 && expiredMocks.length === 0

  const summary = expiredMocks.length > 0
    ? `拦截 ${expiredMocks.length} 项逾期未转正的内部临时 Mock（${expiredMocks.join('；')}），请立即替换为真实业务实现`
    : undeclaredSuspectFiles.length > 0
    ? `拦截 ${undeclaredSuspectFiles.length} 个未挂牌隐式伪调用文件（${undeclaredSuspectFiles.join('、')}），请在 /api/health integrations 与接口 executionMode 中诚实披露或改为真实本地实现`
    : declaredIntegrations.length > 0
    ? `已透明挂牌 ${declaredIntegrations.length} 项依赖（${mockOrDegradedCount} 项带桩染色${internalTempCount ? `[含 ${internalTempCount} 项阶段临时桩]` : ''}${totalMockHits ? ` · 测试命中桩 ${totalMockHits} 次` : ''} · ${realExternalCount} 项真接口 · 0 隐式伪调用）`
    : '纯本机真实闭环运行（0 未挂牌外部仿真桩 · 0 隐式伪调用）'

  return {
    ok,
    probedHealth,
    declaredIntegrations,
    mockOrDegradedCount,
    internalTempCount,
    realExternalCount,
    totalMockHits,
    expiredMocks,
    undeclaredSuspectFiles,
    summary,
  }
}
