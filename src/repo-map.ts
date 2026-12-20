import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, extname, join, posix, relative, resolve, sep } from 'node:path'

export type RepoSymbolKind =
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'function'
  | 'method'
  | 'const'
  | 'struct'
  | 'trait'
  | 'table'
  | 'portal'

export type RepoSymbol = {
  name: string
  kind: RepoSymbolKind
  line: number
  exported?: boolean
  signature?: string
}

export type RepoMapFileEntry = {
  path: string
  language: string
  lines: number
  score: number
  symbols: RepoSymbol[]
  imports: string[]
}

export type RepoMapResult = {
  root: string
  totalFilesScanned: number
  includedFiles: number
  usedTypeScriptAst: boolean
  files: RepoMapFileEntry[]
  formatted: string
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'target',
  'coverage',
  '_upstream',
  '.bench',
  '.claude',
  '.skills',
])

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts',
  '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.sql', '.html',
])

const MAX_FILE_BYTES = 384 * 1024
const require = createRequire(import.meta.url)

interface TsNode {
  kind: number
  text?: string
  getStart(sf: TsSourceFile): number
  name?: { text?: string; getText(sf: TsSourceFile): string }
  modifiers?: readonly { kind: number }[]
  parameters?: readonly { name: { getText(sf: TsSourceFile): string } }[]
  members?: readonly TsNode[]
  moduleSpecifier?: TsNode
  declarationList?: { declarations: readonly { name: TsNode; initializer?: TsNode; getStart(sf: TsSourceFile): number }[] }
}

interface TsSourceFile {
  statements: readonly TsNode[]
  getLineAndCharacterOfPosition(pos: number): { line: number; character: number }
}

interface TsCompilerApi {
  ScriptKind: { TSX: number; JSX: number; JS: number; TS: number }
  ScriptTarget: { Latest: number }
  SyntaxKind: { ExportKeyword: number }
  createSourceFile(fileName: string, sourceText: string, languageVersion: number, setParentNodes?: boolean, scriptKind?: number): TsSourceFile
  canHaveModifiers(node: TsNode): boolean
  getModifiers(node: TsNode): readonly { kind: number }[] | undefined
  isImportDeclaration(node: TsNode): boolean
  isStringLiteral(node: TsNode): boolean
  isFunctionDeclaration(node: TsNode): boolean
  isClassDeclaration(node: TsNode): boolean
  isMethodDeclaration(node: TsNode): boolean
  isGetAccessorDeclaration(node: TsNode): boolean
  isSetAccessorDeclaration(node: TsNode): boolean
  isInterfaceDeclaration(node: TsNode): boolean
  isTypeAliasDeclaration(node: TsNode): boolean
  isEnumDeclaration(node: TsNode): boolean
  isVariableStatement(node: TsNode): boolean
  isIdentifier(node: TsNode): boolean
  isArrowFunction(node: TsNode): boolean
  isFunctionExpression(node: TsNode): boolean
}

let cachedTs: TsCompilerApi | null | undefined

function loadTypeScript(): TsCompilerApi | null {
  if (cachedTs !== undefined) return cachedTs
  try {
    const mod = require('typescript') as Partial<TsCompilerApi> | undefined
    cachedTs = mod && typeof mod.createSourceFile === 'function' ? mod as TsCompilerApi : null
  } catch {
    cachedTs = null
  }
  return cachedTs
}

function lineOfOffset(content: string, pos: number): number {
  let line = 1
  for (let i = 0; i < pos && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++
  }
  return line
}

function detectLanguage(ext: string): string {
  if (['.ts', '.tsx', '.mts', '.cts'].includes(ext)) return 'typescript'
  if (['.js', '.jsx', '.mjs', '.cjs'].includes(ext)) return 'javascript'
  if (ext === '.py') return 'python'
  if (ext === '.go') return 'go'
  if (ext === '.rs') return 'rust'
  if (ext === '.sql') return 'sql'
  if (ext === '.html') return 'html'
  return 'text'
}

function extractTsJsWithAst(
  ts: TsCompilerApi,
  relPath: string,
  content: string,
): { symbols: RepoSymbol[]; imports: string[] } {
  const ext = extname(relPath).toLowerCase()
  const kind = ext === '.tsx' ? ts.ScriptKind.TSX
    : ext === '.jsx' ? ts.ScriptKind.JSX
    : ext.endsWith('js') ? ts.ScriptKind.JS
    : ts.ScriptKind.TS
  const sf = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, kind)
  const symbols: RepoSymbol[] = []
  const imports: string[] = []

  const hasExportModifier = (node: TsNode): boolean => {
    const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined
    return Boolean(mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))
  }
  const paramSig = (params: readonly { name: { getText(sf: TsSourceFile): string } }[] = []) =>
    `(${params.map(p => p.name.getText(sf)).slice(0, 6).join(', ')}${params.length > 6 ? ', …' : ''})`

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text) {
      imports.push(stmt.moduleSpecifier.text)
      continue
    }
    const maybeExpMod = (stmt as { moduleSpecifier?: TsNode }).moduleSpecifier
    if (maybeExpMod && ts.isStringLiteral(maybeExpMod) && (maybeExpMod as { text?: string }).text) {
      imports.push((maybeExpMod as { text: string }).text)
    }
    const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
    const exported = hasExportModifier(stmt)

    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text) {
      symbols.push({
        name: stmt.name.text,
        kind: 'function',
        line,
        exported,
        signature: `${stmt.name.text}${paramSig(stmt.parameters)}`,
      })
    } else if (ts.isClassDeclaration(stmt) && stmt.name?.text) {
      const clsName = stmt.name.text
      symbols.push({ name: clsName, kind: 'class', line, exported })
      for (const mem of stmt.members ?? []) {
        if ((ts.isMethodDeclaration(mem) || ts.isGetAccessorDeclaration(mem) || ts.isSetAccessorDeclaration(mem)) && mem.name) {
          const mLine = sf.getLineAndCharacterOfPosition(mem.getStart(sf)).line + 1
          const mName = mem.name.getText(sf)
          const sig = ts.isMethodDeclaration(mem) ? `${clsName}.${mName}${paramSig(mem.parameters)}` : `${clsName}.${mName}`
          symbols.push({ name: `${clsName}.${mName}`, kind: 'method', line: mLine, signature: sig })
        }
      }
    } else if (ts.isInterfaceDeclaration(stmt) && stmt.name?.text) {
      symbols.push({ name: stmt.name.text, kind: 'interface', line, exported })
    } else if (ts.isTypeAliasDeclaration(stmt) && stmt.name?.text) {
      symbols.push({ name: stmt.name.text, kind: 'type', line, exported })
    } else if (ts.isEnumDeclaration(stmt) && stmt.name?.text) {
      symbols.push({ name: stmt.name.text, kind: 'enum', line, exported })
    } else if (ts.isVariableStatement(stmt) && stmt.declarationList) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.name.text) continue
        const init = decl.initializer
        const isFn = Boolean(init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)))
        if (!exported && !isFn) continue
        const dLine = sf.getLineAndCharacterOfPosition(decl.getStart(sf)).line + 1
        symbols.push({
          name: decl.name.text,
          kind: isFn ? 'function' : 'const',
          line: dLine,
          exported,
          ...(isFn && init ? { signature: `${decl.name.text}${paramSig(init.parameters)}` } : {}),
        })
      }
    }
  }
  return { symbols, imports }
}

function stripCommentsPreserveLines(src: string): string {
  // Replace block/line comments with spaces while keeping newlines intact for exact line numbers
  let out = ''
  let i = 0
  let inSingle = false
  let inDouble = false
  let inTemplate = false
  while (i < src.length) {
    const ch = src[i]
    const next = src[i + 1]
    if (!inSingle && !inDouble && !inTemplate) {
      if (ch === '/' && next === '*') {
        out += '  '
        i += 2
        while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
          out += src[i] === '\n' ? '\n' : ' '
          i++
        }
        if (i < src.length) { out += '  '; i += 2 }
        continue
      }
      if (ch === '/' && next === '/') {
        while (i < src.length && src[i] !== '\n') { out += ' '; i++ }
        continue
      }
    }
    if (ch === '\\' && (inSingle || inDouble || inTemplate) && i + 1 < src.length) {
      out += ch + src[i + 1]
      i += 2
      continue
    }
    if (ch === "'" && !inDouble && !inTemplate) inSingle = !inSingle
    else if (ch === '"' && !inSingle && !inTemplate) inDouble = !inDouble
    else if (ch === '`' && !inSingle && !inDouble) inTemplate = !inTemplate
    out += ch
    i++
  }
  return out
}

function delimiterDeltasOutsideStrings(line: string): { brace: number; paren: number } {
  let brace = 0
  let paren = 0
  let inS = false
  let inD = false
  let inT = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && (inS || inD || inT)) { i++; continue }
    if (ch === "'" && !inD && !inT) inS = !inS
    else if (ch === '"' && !inS && !inT) inD = !inD
    else if (ch === '`' && !inS && !inD) inT = !inT
    else if (!inS && !inD && !inT) {
      if (ch === '{') brace++
      else if (ch === '}') brace--
      else if (ch === '(') paren++
      else if (ch === ')') paren--
    }
  }
  return { brace, paren }
}

const CONTROL_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'catch', 'return', 'new', 'throw',
  'await', 'constructor', 'typeof', 'delete', 'case', 'default', 'do', 'try', 'finally',
])

function formatSigParams(rawParams: string | undefined): string {
  if (!rawParams) return '()'
  const inner = rawParams.slice(1, -1).trim()
  if (!inner) return '()'
  // Split top-level commas cleanly (respecting nested <> () {} [])
  const names: string[] = []
  let depth = 0
  let cur = ''
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (ch === '(' || ch === '<' || ch === '{' || ch === '[') depth++
    else if (ch === ')' || ch === '>' || ch === '}' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      if (cur.trim()) names.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) names.push(cur.trim())
  const concise = names
    .slice(0, 6)
    .map(p => p.replace(/\s*:[\s\S]*$/, '').replace(/\s*=[\s\S]*$/, '').replace(/^(?:public|private|protected|readonly)\s+/, '').trim() || p)
  return `(${concise.join(', ')}${names.length > 6 ? ', …' : ''})`
}

function extractTsJsStructural(content: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = []
  const imports: string[] = []
  const seenImports = new Set<string>()
  const addImport = (spec: string | undefined) => {
    const clean = (spec || '').trim()
    if (clean && !seenImports.has(clean)) {
      seenImports.add(clean)
      imports.push(clean)
    }
  }

  const stripped = stripCommentsPreserveLines(content)
  const lines = stripped.split('\n')

  // Track require(...) and dynamic import(...) anywhere in stripped source
  for (const m of stripped.matchAll(/(?:^|[^.\w$])(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    addImport(m[1])
  }

  let depth = 0
  let parenDepth = 0
  let activeClass: { name: string; bodyDepth: number } | null = null
  let pendingStmt: { startLine: number; startDepth: number; parts: string[] } | null = null

  const flushStatement = (stmtRaw: string, startLine: number, stmtDepth: number) => {
    const stmt = stmtRaw.replace(/\s+/g, ' ').trim()
    if (!stmt || stmt.startsWith('@')) return

    if (stmtDepth === 0) {
      const fromMatch =
        stmt.match(/^(?:import|export)\b[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/) ||
        stmt.match(/^import\s+['"]([^'"]+)['"]/)
      if (fromMatch) {
        addImport(fromMatch[1])
        return
      }

      const clsMatch = stmt.match(/^(export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_$]+)/)
      if (clsMatch) {
        symbols.push({ name: clsMatch[2], kind: 'class', line: startLine, exported: Boolean(clsMatch[1]) })
        return
      }

      const typeMatch = stmt.match(/^(export\s+)?(?:declare\s+)?(interface|type|enum)\s+([A-Za-z0-9_$]+)/)
      if (typeMatch) {
        symbols.push({ name: typeMatch[3], kind: typeMatch[2] as RepoSymbolKind, line: startLine, exported: Boolean(typeMatch[1]) })
        return
      }

      const fnMatch = stmt.match(/^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\*?\s+([A-Za-z0-9_$]+)(?:\s*<[^>]*>)?\s*(\([^)]*\))?/)
      if (fnMatch) {
        symbols.push({
          name: fnMatch[2],
          kind: 'function',
          line: startLine,
          exported: Boolean(fnMatch[1]),
          signature: `${fnMatch[2]}${formatSigParams(fnMatch[3])}`,
        })
        return
      }

      const arrowMatch = stmt.match(/^(export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)(?:\s*:[^=]+)?\s*=\s*(?:async\s+)?(?:<[^>]*>\s*)?(\([^)]*\)|[A-Za-z0-9_$]+)\s*(?::[^=]+)?=>/)
      if (arrowMatch) {
        const paramsRaw = arrowMatch[3].startsWith('(') ? arrowMatch[3] : `(${arrowMatch[3]})`
        symbols.push({
          name: arrowMatch[2],
          kind: 'function',
          line: startLine,
          exported: Boolean(arrowMatch[1]),
          signature: `${arrowMatch[2]}${formatSigParams(paramsRaw)}`,
        })
        return
      }

      const fnExprMatch = stmt.match(/^(export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)(?:\s*:[^=]+)?\s*=\s*(?:async\s+)?function\*?\s*(?:[A-Za-z0-9_$]+)?\s*(\([^)]*\))/)
      if (fnExprMatch) {
        symbols.push({
          name: fnExprMatch[2],
          kind: 'function',
          line: startLine,
          exported: Boolean(fnExprMatch[1]),
          signature: `${fnExprMatch[2]}${formatSigParams(fnExprMatch[3])}`,
        })
        return
      }

      const constMatch = stmt.match(/^export\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)/)
      if (constMatch) {
        symbols.push({ name: constMatch[1], kind: 'const', line: startLine, exported: true })
        return
      }

      const expList = stmt.match(/^export\s+\{([^}]+)\}(?:\s*from\s+['"]([^'"]+)['"])?/)
      if (expList) {
        if (expList[2]) addImport(expList[2])
        else {
          for (const item of expList[1].split(',')) {
            const cleaned = item.replace(/\btype\s+/g, '').trim()
            const asParts = cleaned.split(/\s+as\s+/)
            const exportedName = (asParts[1] || asParts[0] || '').trim()
            if (/^[A-Za-z0-9_$]+$/.test(exportedName) && exportedName !== 'default') {
              if (!symbols.some(s => s.name === exportedName)) {
                symbols.push({ name: exportedName, kind: 'const', line: startLine, exported: true })
              } else {
                const existing = symbols.find(s => s.name === exportedName)
                if (existing) existing.exported = true
              }
            }
          }
        }
      }
      return
    }

    if (activeClass && stmtDepth === activeClass.bodyDepth) {
      // Class method, getter/setter, or arrow method property (unlimited method count)
      const accMatch = stmt.match(/^(?:public\s+|private\s+|protected\s+|readonly\s+|override\s+|static\s+|abstract\s+)*(get|set)\s+(#?[A-Za-z0-9_$]+)\s*\([^)]*\)/)
      if (accMatch) {
        symbols.push({
          name: `${activeClass.name}.${accMatch[2]}`,
          kind: 'method',
          line: startLine,
          signature: `${activeClass.name}.${accMatch[2]}`,
        })
        return
      }
      const mMatch = stmt.match(/^(?:public\s+|private\s+|protected\s+|readonly\s+|override\s+|static\s+|async\s+|abstract\s+)*\*?\s*(#?[A-Za-z0-9_$]+)(?:\s*<[^>]*>)?\s*(\([^)]*\))\s*(?::[^{=]+)?(?:\{|$)/)
      if (mMatch && !CONTROL_KEYWORDS.has(mMatch[1])) {
        symbols.push({
          name: `${activeClass.name}.${mMatch[1]}`,
          kind: 'method',
          line: startLine,
          signature: `${activeClass.name}.${mMatch[1]}${formatSigParams(mMatch[2])}`,
        })
        return
      }
      const propFnMatch = stmt.match(/^(?:public\s+|private\s+|protected\s+|readonly\s+|override\s+|static\s+)*(#?[A-Za-z0-9_$]+)(?:\s*:[^=]+)?\s*=\s*(?:async\s+)?(?:<[^>]*>\s*)?(\([^)]*\))\s*(?::[^=]+)?=>/)
      if (propFnMatch && !CONTROL_KEYWORDS.has(propFnMatch[1])) {
        symbols.push({
          name: `${activeClass.name}.${propFnMatch[1]}`,
          kind: 'method',
          line: startLine,
          signature: `${activeClass.name}.${propFnMatch[1]}${formatSigParams(propFnMatch[2])}`,
        })
      }
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    const trimmed = ln.trim()
    const lineNum = i + 1
    const delta = delimiterDeltasOutsideStrings(ln)

    if (!pendingStmt && (depth === 0 || (activeClass && depth === activeClass.bodyDepth)) && trimmed && trimmed !== '}' && !trimmed.startsWith('@')) {
      pendingStmt = { startLine: lineNum, startDepth: depth, parts: [trimmed] }
    } else if (pendingStmt) {
      pendingStmt.parts.push(trimmed)
    }

    const nextDepth = Math.max(0, depth + delta.brace)
    const nextParen = Math.max(0, parenDepth + delta.paren)

    if (pendingStmt) {
      const curStmt: { startLine: number; startDepth: number; parts: string[] } = pendingStmt
      const joined: string = curStmt.parts.join(' ')
      const isImportOrReexport: boolean = /^(?:import\b|export\s+(?:type\s+)?(?:\{|\*))/.test(joined)
      const openedBody: boolean = !isImportOrReexport && nextDepth > curStmt.startDepth
      const closedSameBlock: boolean = !isImportOrReexport && nextDepth === curStmt.startDepth && nextParen === 0 && joined.includes('{') && trimmed.endsWith('}')
      const completedSimpleStmt: boolean = nextDepth === curStmt.startDepth && nextParen === 0 && (
        trimmed.endsWith(';') ||
        (isImportOrReexport && /\bfrom\s+['"][^'"]+['"]\s*$/.test(joined)) ||
        (isImportOrReexport && /^import\s+['"][^'"]+['"]\s*$/.test(joined)) ||
        (!isImportOrReexport && !joined.includes('{') && !/(?:=>|[=(,<&|?:+])\s*$/.test(trimmed))
      )

      if (openedBody || closedSameBlock) {
        const clsHeader: RegExpMatchArray | null = curStmt.startDepth === 0
          ? joined.match(/^(export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_$]+)[^{]*\{([\s\S]*)$/)
          : null
        if (clsHeader) {
          symbols.push({ name: clsHeader[2], kind: 'class', line: curStmt.startLine, exported: Boolean(clsHeader[1]) })
          const clsBody: { name: string; bodyDepth: number } = { name: clsHeader[2], bodyDepth: curStmt.startDepth + 1 }
          const tail = (clsHeader[3] || '').trim()
          if (tail && tail !== '}') {
            const innerTail = closedSameBlock ? tail.replace(/\}\s*$/, '').trim() : tail
            if (innerTail) {
              activeClass = clsBody
              flushStatement(innerTail, curStmt.startLine, clsBody.bodyDepth)
            }
          }
          activeClass = openedBody ? clsBody : null
        } else {
          const bracePos = joined.indexOf('{')
          const headerPart = bracePos >= 0 ? joined.slice(0, bracePos + 1) : joined
          flushStatement(headerPart, curStmt.startLine, curStmt.startDepth)
        }
        pendingStmt = null
      } else if (completedSimpleStmt) {
        flushStatement(joined, curStmt.startLine, curStmt.startDepth)
        pendingStmt = null
      } else if (curStmt.parts.length >= 24) {
        flushStatement(joined, curStmt.startLine, curStmt.startDepth)
        pendingStmt = null
      }
    }

    depth = nextDepth
    parenDepth = nextParen
    if (activeClass && depth < activeClass.bodyDepth) activeClass = null
  }
  if (pendingStmt) {
    flushStatement(pendingStmt.parts.join(' '), pendingStmt.startLine, pendingStmt.startDepth)
  }

  return { symbols, imports }
}

function extractPython(content: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = []
  const imports: string[] = []
  const lines = content.split('\n')
  let activeClass: { name: string; indent: number } | null = null
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    const trimmed = ln.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = ln.length - ln.trimStart().length
    if (activeClass && indent <= activeClass.indent && !trimmed.startsWith('@')) activeClass = null

    const fromImp = trimmed.match(/^from\s+([A-Za-z0-9_.]+)\s+import\b/)
    if (fromImp) { imports.push(fromImp[1]); continue }
    const rawImp = trimmed.match(/^import\s+([A-Za-z0-9_.]+)/)
    if (rawImp) { imports.push(rawImp[1]); continue }

    const cls = trimmed.match(/^class\s+([A-Za-z0-9_]+)/)
    if (cls) {
      activeClass = { name: cls[1], indent }
      symbols.push({ name: cls[1], kind: 'class', line: i + 1, exported: !cls[1].startsWith('_') })
      continue
    }
    const def = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*(\([^)]*\))?/)
    if (def) {
      if (activeClass && indent > activeClass.indent) {
        symbols.push({
          name: `${activeClass.name}.${def[1]}`,
          kind: 'method',
          line: i + 1,
          signature: `${activeClass.name}.${def[1]}${def[2] || '()'}`,
        })
      } else {
        symbols.push({
          name: def[1],
          kind: 'function',
          line: i + 1,
          exported: !def[1].startsWith('_'),
          signature: `${def[1]}${def[2] || '()'}`,
        })
      }
    }
  }
  return { symbols, imports }
}

function extractGo(content: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = []
  const imports: string[] = []
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    const imp = ln.match(/^\s*(?:import\s+)?"([^"]+)"/)
    if (imp) { imports.push(imp[1]); continue }
    const ty = ln.match(/^type\s+([A-Za-z0-9_]+)\s+(struct|interface)\b/)
    if (ty) {
      const exported = /^[A-Z]/.test(ty[1])
      symbols.push({ name: ty[1], kind: ty[2] === 'interface' ? 'interface' : 'struct', line: i + 1, exported })
      continue
    }
    const method = ln.match(/^func\s+\((?:[^)*\s]+\s+)?\*?([A-Za-z0-9_]+)\)\s+([A-Za-z0-9_]+)\s*(\([^)]*\))?/)
    if (method) {
      symbols.push({
        name: `${method[1]}.${method[2]}`,
        kind: 'method',
        line: i + 1,
        exported: /^[A-Z]/.test(method[2]),
        signature: `${method[1]}.${method[2]}${method[3] || '()'}`,
      })
      continue
    }
    const fn = ln.match(/^func\s+([A-Za-z0-9_]+)\s*(\([^)]*\))?/)
    if (fn) {
      symbols.push({
        name: fn[1],
        kind: 'function',
        line: i + 1,
        exported: /^[A-Z]/.test(fn[1]),
        signature: `${fn[1]}${fn[2] || '()'}`,
      })
    }
  }
  return { symbols, imports }
}

function extractRust(content: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = []
  const imports: string[] = []
  const lines = content.split('\n')
  let activeImpl: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    const u = ln.match(/^\s*(?:pub\s+)?use\s+([^;]+);/)
    if (u) { imports.push(u[1].trim()); continue }
    const item = ln.match(/^\s*(pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+([A-Za-z0-9_]+)/)
    if (item) {
      symbols.push({ name: item[3], kind: item[2] as RepoSymbolKind, line: i + 1, exported: Boolean(item[1]) })
      continue
    }
    const impBlock = ln.match(/^\s*impl(?:<[^>]+>)?\s+(?:[A-Za-z0-9_:<>]+\s+for\s+)?([A-Za-z0-9_]+)/)
    if (impBlock) {
      activeImpl = impBlock[1]
      continue
    }
    if (/^\}/.test(ln)) activeImpl = null
    const fn = ln.match(/^\s*(pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*(\([^)]*\))?/)
    if (fn) {
      const indented = /^\s+/.test(ln)
      const label = indented && activeImpl ? `${activeImpl}.${fn[2]}` : fn[2]
      symbols.push({
        name: label,
        kind: indented && activeImpl ? 'method' : 'function',
        line: i + 1,
        exported: Boolean(fn[1]),
        signature: `${label}${fn[3] || '()'}`,
      })
    }
  }
  return { symbols, imports }
}

function extractSql(content: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = []
  for (const m of content.matchAll(/CREATE\s+(?:VIRTUAL\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([A-Za-z0-9_."]+)/gi)) {
    symbols.push({ name: m[1].replace(/"/g, ''), kind: 'table', line: lineOfOffset(content, m.index ?? 0), exported: true })
  }
  return { symbols, imports: [] }
}

function extractHtml(content: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = []
  const imports: string[] = []
  const seen = new Set<string>()
  for (const m of content.matchAll(/data-portal=["']([^"']+)["']/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1])
      symbols.push({ name: m[1], kind: 'portal', line: lineOfOffset(content, m.index ?? 0), exported: true })
    }
  }
  for (const m of content.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) {
    imports.push(m[1])
  }
  return { symbols, imports }
}

export function extractFileSymbols(relPath: string, content: string): {
  language: string
  symbols: RepoSymbol[]
  imports: string[]
  usedTsAst: boolean
} {
  const ext = extname(relPath).toLowerCase()
  const language = detectLanguage(ext)
  if (language === 'typescript' || language === 'javascript') {
    const ts = loadTypeScript()
    if (ts) {
      try {
        const res = extractTsJsWithAst(ts, relPath, content)
        return { language, ...res, usedTsAst: true }
      } catch { /* structural fallback below */ }
    }
    const res = extractTsJsStructural(content)
    return { language, ...res, usedTsAst: true }
  }
  if (language === 'python') return { language, ...extractPython(content), usedTsAst: false }
  if (language === 'go') return { language, ...extractGo(content), usedTsAst: false }
  if (language === 'rust') return { language, ...extractRust(content), usedTsAst: false }
  if (language === 'sql') return { language, ...extractSql(content), usedTsAst: false }
  if (language === 'html') return { language, ...extractHtml(content), usedTsAst: false }
  return { language, symbols: [], imports: [], usedTsAst: false }
}

const MAX_REPO_MAP_SCAN_FILES = 5000

const CODE_CANDIDATE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.sql']

function resolveImportCanonicalPath(
  importerPath: string,
  spec: string,
  knownPaths: Set<string>,
  uniqueStemToPath: Map<string, string>,
): string | null {
  const cleanSpec = spec.split(/[?#]/)[0].trim()
  if (!cleanSpec) return null

  const probeCandidate = (basePosix: string): string | null => {
    const norm = posix.normalize(basePosix).replace(/^\.\//, '')
    if (!norm || norm.startsWith('..')) return null
    if (knownPaths.has(norm)) return norm
    // ESM TypeScript imports often use `./foo.js` for `src/foo.ts`
    const jsToTs = norm.replace(/\.(m|c)?js(x?)$/i, '.$1ts$2')
    if (jsToTs !== norm && knownPaths.has(jsToTs)) return jsToTs
    const strippedExt = norm.replace(/\.(?:[mc]?[jt]sx?|py|rs|go|sql)$/i, '')
    for (const ext of CODE_CANDIDATE_EXTS) {
      if (knownPaths.has(strippedExt + ext)) return strippedExt + ext
    }
    for (const idx of ['index.ts', 'index.tsx', 'index.mts', 'index.js', 'index.jsx', 'index.mjs', '__init__.py', 'mod.rs']) {
      const joinedIdx = strippedExt ? `${strippedExt}/${idx}` : idx
      if (knownPaths.has(joinedIdx)) return joinedIdx
    }
    return null
  }

  if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../') || cleanSpec === '.' || cleanSpec === '..') {
    const dir = posix.dirname(importerPath.replaceAll('\\', '/'))
    const target = dir === '.' ? cleanSpec : `${dir}/${cleanSpec}`
    return probeCandidate(target)
  }

  if (cleanSpec.startsWith('/')) {
    return probeCandidate(cleanSpec.slice(1))
  }

  if (cleanSpec.startsWith('@/')) {
    return probeCandidate(`src/${cleanSpec.slice(2)}`) ?? probeCandidate(cleanSpec.slice(2))
  }

  if (cleanSpec.includes('::')) {
    const rustPath = cleanSpec.replace(/^crate::/, 'src/').replace(/::/g, '/')
    const resolved = probeCandidate(rustPath)
    if (resolved) return resolved
  }

  if (/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(cleanSpec)) {
    const pyPath = cleanSpec.replace(/\./g, '/')
    const resolved = probeCandidate(pyPath)
    if (resolved) return resolved
  }

  const stem = basename(cleanSpec).replace(/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rs|go)$/i, '').replace(/::.*$/, '')
  if (stem && stem !== 'index') {
    return uniqueStemToPath.get(stem) ?? null
  }
  return null
}

export function buildRepoMap(
  workspace: string,
  options: { subpath?: string; focus?: string; maxFiles?: number; maxChars?: number } = {},
): RepoMapResult {
  const canonicalRoot = existsSync(workspace) ? realpathSync(resolve(workspace)) : resolve(workspace)
  const targetDir = options.subpath && options.subpath !== '.' ? resolve(canonicalRoot, options.subpath) : canonicalRoot
  const maxFiles = Math.max(1, Math.min(80, Number(options.maxFiles) || 35))
  const maxChars = Math.max(800, Math.min(20000, Number(options.maxChars) || 6000))

  if (!existsSync(targetDir)) {
    return { root: workspace, totalFilesScanned: 0, includedFiles: 0, usedTypeScriptAst: false, files: [], formatted: '' }
  }
  const canonicalTarget = realpathSync(targetDir)
  if (canonicalTarget !== canonicalRoot && !canonicalTarget.startsWith(canonicalRoot + sep)) {
    throw new Error('符号路径超出允许工作区范围')
  }

  const candidates: RepoMapFileEntry[] = []
  let usedTypeScriptAst = false

  const walk = (dir: string) => {
    if (candidates.length >= MAX_REPO_MAP_SCAN_FILES) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      if (candidates.length >= MAX_REPO_MAP_SCAN_FILES) return
      if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) {
        // Skip hidden dirs (.git, .next) cleanly while permitting top-level config checks elsewhere
        continue
      }
      const abs = join(dir, ent.name)
      let real: string
      try {
        real = realpathSync(abs)
      } catch {
        continue
      }
      if (real !== canonicalRoot && !real.startsWith(canonicalRoot + sep)) continue
      if (ent.isDirectory()) {
        walk(real)
        continue
      }
      if (!ent.isFile()) continue
      const ext = extname(ent.name).toLowerCase()
      if (!CODE_EXTENSIONS.has(ext)) continue
      let st
      try { st = statSync(real) } catch { continue }
      if (st.size === 0 || st.size > MAX_FILE_BYTES) continue
      const rel = relative(canonicalRoot, real).replaceAll('\\', '/')
      let content: string
      try { content = readFileSync(real, 'utf8') } catch { continue }
      const extracted = extractFileSymbols(rel, content)
      if (extracted.usedTsAst) usedTypeScriptAst = true
      candidates.push({
        path: rel,
        language: extracted.language,
        lines: content.split('\n').length,
        score: 0,
        symbols: extracted.symbols,
        imports: extracted.imports,
      })
    }
  }
  walk(canonicalTarget)

  // Canonical cross-file reference tally (PageRank-lite centrality)
  const knownPaths = new Set(candidates.map(c => c.path))
  const stemCounts = new Map<string, string[]>()
  for (const c of candidates) {
    const stem = basename(c.path, extname(c.path))
    if (stem && stem !== 'index') {
      const list = stemCounts.get(stem) ?? []
      list.push(c.path)
      stemCounts.set(stem, list)
    }
  }
  const uniqueStemToPath = new Map<string, string>()
  for (const [stem, list] of stemCounts) {
    if (list.length === 1) uniqueStemToPath.set(stem, list[0])
  }

  const inDegreeByPath = new Map<string, number>()
  for (const f of candidates) {
    const seenTargets = new Set<string>()
    for (const imp of f.imports) {
      const resolved = resolveImportCanonicalPath(f.path, imp, knownPaths, uniqueStemToPath)
      if (resolved && resolved !== f.path && !seenTargets.has(resolved)) {
        seenTargets.add(resolved)
        inDegreeByPath.set(resolved, (inDegreeByPath.get(resolved) ?? 0) + 1)
      }
    }
  }

  const focusTokens = (options.focus ?? '')
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(t => t.length >= 2)

  for (const f of candidates) {
    let score = (inDegreeByPath.get(f.path) ?? 0) * 3 + Math.min(12, f.symbols.length)
    if (/^(src|lib|app|server|core|api|cmd|pkg)\//.test(f.path)) score += 3
    if (/^(tests?|__tests__|spec)\//.test(f.path) || /\.test\.|_test\.go$/.test(f.path)) score -= 1
    if (f.symbols.length === 0) score -= 2
    if (focusTokens.length) {
      const haystack = `${f.path} ${f.symbols.map(s => s.name).join(' ')}`.toLowerCase()
      for (const tok of focusTokens) {
        if (haystack.includes(tok)) score += 10
      }
    }
    f.score = score
  }

  candidates.sort((a, b) => (b.score - a.score) || a.path.localeCompare(b.path))
  const selected = candidates.slice(0, maxFiles)

  const lines: string[] = []
  let charCount = 0
  const included: RepoMapFileEntry[] = []

  for (const f of selected) {
    const header = `${f.path} [${f.language} · ${f.lines} lines]:`
    const symLines = f.symbols.slice(0, 18).map(s => {
      const expTag = s.exported ? ' export' : ''
      const label = s.signature || s.name
      return `  L${s.line}: ${s.kind}${expTag} ${label}`
    })
    if (f.symbols.length > 18) symLines.push(`  … (+${f.symbols.length - 18} more symbols)`)
    const block = symLines.length ? `${header}\n${symLines.join('\n')}` : `${header} (no top-level symbols)`
    if (lines.length > 0 && charCount + block.length + 1 > maxChars) break
    lines.push(block)
    charCount += block.length + 1
    included.push(f)
  }

  return {
    root: canonicalRoot,
    totalFilesScanned: candidates.length,
    includedFiles: included.length,
    usedTypeScriptAst,
    files: included,
    formatted: lines.join('\n'),
  }
}

export function buildRepoMapDigest(
  workspace: string,
  options: { focus?: string; maxFiles?: number; maxChars?: number } = {},
): string {
  const map = buildRepoMap(workspace, {
    maxFiles: options.maxFiles ?? 30,
    maxChars: options.maxChars ?? 4200,
    ...(options.focus ? { focus: options.focus } : {}),
  })
  if (!map.formatted) return ''
  return [
    `【跨语言符号与文件索引图谱 Repo Map（扫描 ${map.totalFilesScanned} 文件 · 精选 Top ${map.includedFiles}${map.usedTypeScriptAst ? ' · TS AST' : ' · Structural AST'}：仅按需 read_file 修改目标，切勿盲读全仓！）】`,
    map.formatted,
  ].join('\n')
}
