import { dsIcon } from './ui-kit.js'
import { esc as e, renderDocumentMarkdown } from './markdown.js'
import { t, uiLocale } from './i18n.js'

function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function compactRootLabel(rawPath) {
  const clean = String(rawPath || '').trim()
  if (!clean) return t('未绑定目录', 'Directory Unset')
  const parts = clean.split(/[\\/]+/).filter(Boolean)
  if (parts.length <= 2) return clean
  return `…/${parts.slice(-2).join('/')}`
}

function fileIconName(kind, ext) {
  if (ext === '.md' || kind === 'doc') return 'fileText'
  if (kind === 'test') return 'checkCircle'
  if (kind === 'config') return 'sliders'
  if (kind === 'asset') return 'image'
  return 'code'
}

function renderCodeLines(text) {
  const lines = String(text ?? '').split('\n')
  const capped = lines.slice(0, 2000)
  const rows = capped.map((line, idx) =>
    `<div class="dsh-code-row"><span class="dsh-code-ln ds-num">${idx + 1}</span><span class="dsh-code-txt">${e(line) || ' '}</span></div>`,
  ).join('')
  const tailNote = lines.length > 2000
    ? `<div class="dsh-code-trunc">${t(`文件共 ${lines.length} 行，内联预览已展示前 2,000 行，可点击右上角「编辑器」查看完整文件。`, `${lines.length} total lines — showing first 2,000 inline. Click Editor to open the full file.`)}</div>`
    : ''
  return `<div class="dsh-code-viewer"><code>${rows}</code>${tailNote}</div>`
}

function renderUnifiedDiffLines(diffText) {
  const rawLines = String(diffText ?? '').split('\n')
  if (!rawLines.length || (rawLines.length === 1 && !rawLines[0])) {
    return `<div class="dsh-files-empty"><p>${t('该文件暂无文本行差异。', 'No text line differences for this file.')}</p></div>`
  }
  let oldLn = 0
  let newLn = 0
  const rows = []
  const capped = rawLines.slice(0, 2000)
  for (const line of capped) {
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('new file mode') || line.startsWith('deleted file mode')) {
      rows.push(`<div class="dsh-diff-row is-meta"><span class="dsh-diff-ln"></span><span class="dsh-diff-ln"></span><span class="dsh-diff-mark"> </span><span class="dsh-diff-txt">${e(line)}</span></div>`)
      continue
    }
    const hunk = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/)
    if (hunk) {
      oldLn = Number(hunk[1])
      newLn = Number(hunk[2])
      rows.push(`<div class="dsh-diff-row is-hunk"><span class="dsh-diff-ln">…</span><span class="dsh-diff-ln">…</span><span class="dsh-diff-mark"></span><span class="dsh-diff-txt">${e(line)}</span></div>`)
      continue
    }
    if (line.startsWith('+')) {
      const ln = newLn > 0 ? String(newLn++) : ''
      rows.push(`<div class="dsh-diff-row is-add"><span class="dsh-diff-ln ds-num"></span><span class="dsh-diff-ln ds-num">${ln}</span><span class="dsh-diff-mark">+</span><span class="dsh-diff-txt">${e(line.slice(1)) || ' '}</span></div>`)
    } else if (line.startsWith('-')) {
      const ln = oldLn > 0 ? String(oldLn++) : ''
      rows.push(`<div class="dsh-diff-row is-del"><span class="dsh-diff-ln ds-num">${ln}</span><span class="dsh-diff-ln ds-num"></span><span class="dsh-diff-mark">-</span><span class="dsh-diff-txt">${e(line.slice(1)) || ' '}</span></div>`)
    } else if (line.startsWith('\\')) {
      rows.push(`<div class="dsh-diff-row is-meta"><span class="dsh-diff-ln"></span><span class="dsh-diff-ln"></span><span class="dsh-diff-mark"> </span><span class="dsh-diff-txt">${e(line)}</span></div>`)
    } else {
      const o = oldLn > 0 ? String(oldLn++) : ''
      const n = newLn > 0 ? String(newLn++) : ''
      const content = line.startsWith(' ') ? line.slice(1) : line
      rows.push(`<div class="dsh-diff-row"><span class="dsh-diff-ln ds-num">${o}</span><span class="dsh-diff-ln ds-num">${n}</span><span class="dsh-diff-mark"> </span><span class="dsh-diff-txt">${e(content) || ' '}</span></div>`)
    }
  }
  const tailNote = rawLines.length > 2000
    ? `<div class="dsh-code-trunc">${t(`Diff 共 ${rawLines.length} 行，内联预览已展示前 2,000 行。`, `Diff has ${rawLines.length} lines — showing first 2,000 inline.`)}</div>`
    : ''
  return `<div class="dsh-diff-viewer"><code>${rows.join('')}</code>${tailNote}</div>`
}

function computeFileFilterSlices({ board, filesState }) {
  const listing = filesState.listing
  const allEntries = listing?.entries ?? []
  const artifacts = (listing?.artifacts ?? board.artifacts ?? [])
  const filter = filesState.filter || 'all'
  const query = filesState.query || ''
  const qLower = query.trim().toLowerCase()
  const diffReport = filesState.diffReport || null

  const filteredArtifacts = artifacts.filter(a => {
    if (filter === 'code') return false
    if (!qLower) return true
    return `${a.stage_id} ${a.title} ${a.path || ''}`.toLowerCase().includes(qLower)
  })
  const filteredEntries = allEntries.filter(ent => {
    if (filter === 'doc' && ent.kind !== 'doc') return false
    if (filter === 'code' && !['code', 'test', 'config'].includes(ent.kind)) return false
    if (!qLower) return true
    return ent.path.toLowerCase().includes(qLower)
  })
  const diffFiles = (diffReport?.files ?? []).filter(df => !qLower || df.path.toLowerCase().includes(qLower))
  const selectedDiffFile = filter === 'diff'
    ? (diffFiles.find(f => f.path === (filesState.activeDiffPath || '')) ?? diffFiles[0] ?? null)
    : null
  return { listing, allEntries, filter, query, diffReport, filteredArtifacts, filteredEntries, diffFiles, selectedDiffFile }
}

export function renderWorkspaceFilesTree({ board, filesState }) {
  const { listing, filter, diffReport, filteredArtifacts, filteredEntries, diffFiles, selectedDiffFile } = computeFileFilterSlices({ board, filesState })
  const loadingList = Boolean(filesState.loadingList)
  const loadingDiff = Boolean(filesState.loadingDiff)

  if (filter === 'diff') {
    if (loadingDiff) return `<p class="empty">${t('正在扫描 Git 变更…', 'Scanning Git changes…')}</p>`
    if (!diffFiles.length) {
      return `<p class="empty">${diffReport?.isGitRepo ? t('当前工作区无未提交变更，可点击右侧按钮查看最近提交 Diff。', 'Working tree clean. Click Latest Commit Diff to inspect the last commit.') : t('未检测到 Git 仓库。', 'No Git repository detected.')}</p>`
    }
    return `<div class="dsh-diff-summary-bar ds-num">
        <span>${t(`${diffFiles.length} 个文件`, `${diffFiles.length} files`)}</span>
        <span class="dsh-diff-stat-add">+${diffReport?.totalAdditions ?? 0}</span>
        <span class="dsh-diff-stat-del">-${diffReport?.totalDeletions ?? 0}</span>
        ${diffReport?.mode === 'commit_range' ? `<span class="hero-meta-chip is-blue">${e((diffReport.headRef || '').slice(0, 8))}</span>` : ''}
      </div>
      <div class="dsh-file-items">
        ${diffFiles.map(df => {
          const isSel = selectedDiffFile?.path === df.path
          const stCls = df.status === 'D' ? 'del' : df.status === 'M' ? 'mod' : 'add'
          return `<button type="button" class="dsh-file-row${isSel ? ' is-active' : ''}" data-select-diff="${e(df.path)}" title="${e(df.path)}">
            <span class="dsh-diff-badge is-${stCls}">${e(df.status === '?' ? 'N' : df.status)}</span>
            <span class="dsh-file-name">${e(df.path)}</span>
            <span class="dsh-diff-mini ds-num"><b class="dsh-diff-stat-add">+${df.additions}</b><b class="dsh-diff-stat-del">-${df.deletions}</b></span>
          </button>`
        }).join('')}
      </div>`
  }

  const rootLabel = t('根目录', 'Root')
  const dirGroups = new Map()
  for (const ent of filteredEntries) {
    const top = ent.path.includes('/') ? ent.path.split('/')[0] : rootLabel
    if (!dirGroups.has(top)) dirGroups.set(top, [])
    dirGroups.get(top).push(ent)
  }
  const orderedDirs = [...dirGroups.keys()].sort((a, b) => {
    const rank = d => ({ docs: 0, src: 1, public: 2, test: 3, [rootLabel]: 4 }[d] ?? 5)
    return rank(a) - rank(b) || a.localeCompare(b)
  })
  const activePath = filesState.activeFile?.path || ''
  const activeArtStage = filesState.activeArtifact?.stage_id || ''
  const artOpen = filter === 'doc' || Boolean(activeArtStage) || orderedDirs.length === 0

  const artifactRowsHtml = filteredArtifacts.length
    ? `<details class="dsh-file-group"${artOpen ? ' open' : ''}>
        <summary class="dsh-file-folder">${dsIcon('layers', 13)}<span>${t('阶段交付物', 'Stage Artifacts')}</span><small class="ds-num">${filteredArtifacts.length}</small></summary>
        <div class="dsh-file-items">
          ${filteredArtifacts.map(a => {
            const isSelected = Boolean(activeArtStage && activeArtStage === a.stage_id)
            const badgeText = a.stage_id === '01-prd' ? 'PRD' : a.stage_id === '01-prototype' ? t('原型', 'Proto') : a.stage_id === '02-architecture' ? t('蓝图', 'Blueprint') : a.kind === 'design' ? t('设计', 'Design') : t('产物', 'Artifact')
            return `<button type="button" class="dsh-file-row${isSelected ? ' is-active' : ''}" data-select-artifact="${e(a.stage_id)}" data-artifact-issue="${e(a.issue_id || '')}">
              ${dsIcon(a.stage_id === '01-prototype' || a.stage_id === '02-architecture' ? 'layers' : 'fileText', 13)}
              <span class="dsh-file-name">${e(a.title || a.stage_id)}</span>
              <span class="dsh-file-ext">${e(badgeText)}</span>
            </button>`
          }).join('')}
        </div>
      </details>`
    : ''

  const treeGroupsHtml = orderedDirs.map(dirName => {
    const items = dirGroups.get(dirName) || []
    const shouldOpen = orderedDirs.length <= 5 || ['src', 'public', 'docs', rootLabel].includes(dirName) || items.some(it => it.path === activePath)
    return `<details class="dsh-file-group"${shouldOpen ? ' open' : ''}>
      <summary class="dsh-file-folder">${dsIcon('folder', 13)}<span>${e(dirName)}</span><small class="ds-num">${items.length}</small></summary>
      <div class="dsh-file-items">
        ${items.map(ent => {
          const isSelected = activePath === ent.path
          const subLabel = ent.dir && ent.dir !== dirName ? `${ent.dir.slice(dirName.length + 1)}/` : ''
          return `<button type="button" class="dsh-file-row${isSelected ? ' is-active' : ''}" data-select-file="${e(ent.path)}" title="${e(ent.path)}">
            ${dsIcon(fileIconName(ent.kind, ent.ext), 13)}
            <span class="dsh-file-name">${subLabel ? `<small class="dsh-file-sub">${e(subLabel)}</small>` : ''}${e(ent.name)}</span>
            <span class="dsh-file-size ds-num">${e(formatBytes(ent.size))}</span>
          </button>`
        }).join('')}
      </div>
    </details>`
  }).join('')

  return `${loadingList && !listing ? `<p class="empty">${t('正在扫描项目目录…', 'Scanning workspace directory…')}</p>` : ''}${treeGroupsHtml || (!filteredArtifacts.length && !loadingList ? `<p class="empty">${t('当前筛选条件下暂无文件。', 'No files match this filter.')}</p>` : '')}${artifactRowsHtml}`
}

export function renderWorkspaceFilesView({
  board,
  filesState,
  onRenderMarkdown,
}) {
  const { listing, allEntries, filter, query, diffReport, selectedDiffFile } = computeFileFilterSlices({ board, filesState })
  const loadingFile = filesState.loadingFile
  const activeFile = filesState.activeFile
  const activeArtifact = filesState.activeArtifact
  const mdMode = filesState.mdMode || 'preview'
  const error = filesState.error || ''
  const loadingDiff = Boolean(filesState.loadingDiff)
  const diffRunId = filesState.diffRunId || ''
  const diffBaseRef = filesState.diffBaseRef || ''
  const diffHeadRef = filesState.diffHeadRef || ''
  const repoInstructions = listing?.repoInstructions ?? board.repoInstructions ?? []

  const repoSelectorHtml = (listing?.repos?.length ?? 0) > 1
    ? `<select class="dsh-repo-select" data-files-repo-select aria-label="${t('切换代码仓库', 'Switch Repository')}">
        ${listing.repos.map(r => `<option value="${e(r.repoId)}"${r.repoId === listing.activeRepoId ? ' selected' : ''}>${e(r.repoId)}</option>`).join('')}
      </select>`
    : ''

  const candidateWorktrees = listing?.candidateWorktrees ?? []
  const activeWorktreeRunId = listing?.activeWorktreeRunId || filesState.worktreeRunId || ''
  const worktreeSelectorHtml = candidateWorktrees.length
    ? `<select class="dsh-repo-select" data-files-worktree-select aria-label="${t('切换工作区视图', 'Switch Worktree View')}">
        <option value=""${!activeWorktreeRunId ? ' selected' : ''}>${t('主仓库', 'Main Repo')}</option>
        ${candidateWorktrees.map(wt => `<option value="${e(wt.runId)}"${wt.runId === activeWorktreeRunId ? ' selected' : ''}>${e(wt.label)}</option>`).join('')}
      </select>`
    : ''

  let readerHeadHtml = ''
  let readerBodyHtml = ''

  if (filter === 'diff') {
    if (loadingDiff) {
      readerBodyHtml = `<div class="dsh-files-empty"><span>${t('正在计算 Git 变更 Diff…', 'Computing Git diff…')}</span></div>`
    } else if (error) {
      readerBodyHtml = `<div class="dsh-files-empty"><p>${e(error)}</p></div>`
    } else if (!diffReport?.isGitRepo) {
      readerBodyHtml = `<div class="dsh-files-empty">
        ${dsIcon('gitBranch', 26)}
        <h3>${t('当前目录尚未初始化 Git 仓库', 'No Git Repository Initialized')}</h3>
        <p>${t('绑定 Git 代码仓库后，可在此逐行审阅工作区改动或任意切片提交的红绿 Diff。', 'Link a Git repository to inspect working tree diffs and per-slice commit changes line by line.')}</p>
      </div>`
    } else if (!selectedDiffFile) {
      readerBodyHtml = `<div class="dsh-files-empty">
        ${dsIcon('checkCircle', 26)}
        <h3>${diffReport.mode === 'commit_range' ? t('该提交范围内无文本变更', 'No Text Changes in Commit Range') : t('当前工作区干净（0 项未提交变更）', 'Working Tree Clean (0 uncommitted changes)')}</h3>
        <p>${diffReport.branch ? `${t('分支', 'Branch')} <code>${e(diffReport.branch)}</code> · HEAD <code>${e(diffReport.headSha || '-')}</code>` : t('所有改动已提交。', 'All changes committed.')}</p>
        <div class="row">
          ${diffReport.headSha ? `<button type="button" class="sm-primary" data-diff-latest-commit="1">${dsIcon('gitBranch', 13)}<span>${t('审阅最近一次提交 Diff (HEAD~1..HEAD)', 'Inspect Latest Commit Diff (HEAD~1..HEAD)')}</span></button>` : ''}
          ${diffReport.mode === 'commit_range' ? `<button type="button" class="secondary" data-diff-reset-worktree="1">${t('切回当前工作区 Diff', 'Back to Working Tree Diff')}</button>` : ''}
        </div>
      </div>`
    } else {
      const crumbs = selectedDiffFile.path.split('/').map((seg, i, arr) =>
        i === arr.length - 1 ? `<strong>${e(seg)}</strong>` : `<span>${e(seg)}</span><span class="dsh-crumb-sep">/</span>`,
      ).join('')
      const rangeLabel = diffReport.mode === 'commit_range'
        ? `${diffReport.baseRef ? `${diffReport.baseRef.slice(0, 8)}..` : ''}${diffReport.headRef.slice(0, 12)}`
        : `${t('工作区', 'Worktree')} (${diffReport.branch || 'HEAD'})`
      readerHeadHtml = `<header class="dsh-reader-head">
        <div class="dsh-reader-meta">
          <div class="dsh-file-crumbs">${dsIcon('gitBranch', 14)}${crumbs}</div>
          <div class="dsh-reader-stats ds-num">
            <span class="dsh-diff-badge is-${selectedDiffFile.status === 'D' ? 'del' : selectedDiffFile.status === 'M' ? 'mod' : 'add'}">${e(selectedDiffFile.status === '?' ? 'NEW' : selectedDiffFile.status)}</span>
            <span class="dsh-diff-stat-add">+${selectedDiffFile.additions}</span>
            <span class="dsh-diff-stat-del">-${selectedDiffFile.deletions}</span>
            <span>·</span>
            <span>${e(rangeLabel)}</span>
            ${diffRunId ? `<span class="hero-meta-chip is-blue">${t('切片提交审阅', 'Slice Commit Diff')}</span>` : ''}
          </div>
        </div>
        <div class="dsh-reader-actions">
          ${(diffReport.mode === 'commit_range' || diffRunId || diffBaseRef || diffHeadRef)
            ? `<button type="button" class="ghost" data-diff-reset-worktree="1">${t('工作区 Diff', 'Worktree Diff')}</button>`
            : (diffReport.headSha ? `<button type="button" class="ghost" data-diff-latest-commit="1">${t('最近提交 Diff', 'Latest Commit Diff')}</button>` : '')}
          ${selectedDiffFile.status !== 'D'
            ? `<button type="button" class="secondary" data-select-file="${e(selectedDiffFile.path)}">${dsIcon('code', 13)}<span>${t('查看源码', 'View Source')}</span></button>`
            : ''}
          <button type="button" class="secondary" data-host-open="${e(selectedDiffFile.path)}" data-open-mode="editor">${dsIcon('external', 13)}<span>${t('编辑器', 'Editor')}</span></button>
        </div>
      </header>`
      readerBodyHtml = selectedDiffFile.isBinary
        ? `<div class="dsh-files-empty"><h3>${t(`二进制文件变更（${e(selectedDiffFile.path)}）`, `Binary File Changed (${e(selectedDiffFile.path)})`)}</h3><p>${e(selectedDiffFile.diff || t('不支持文本 Diff 预览', 'Binary text diff preview unsupported'))}</p></div>`
        : renderUnifiedDiffLines(selectedDiffFile.diff)
    }
  } else if (loadingFile) {
    readerBodyHtml = `<div class="dsh-files-empty"><span>${t('正在读取文件内容…', 'Loading file content…')}</span></div>`
  } else if (error) {
    readerBodyHtml = `<div class="dsh-files-empty"><p>${e(error)}</p></div>`
  } else if (activeFile) {
    const crumbs = activeFile.path.split('/').map((seg, i, arr) =>
      i === arr.length - 1 ? `<strong>${e(seg)}</strong>` : `<span>${e(seg)}</span><span class="dsh-crumb-sep">/</span>`,
    ).join('')
    const isMd = activeFile.ext === '.md' || activeFile.ext === '.mdx'
    readerHeadHtml = `<header class="dsh-reader-head">
      <div class="dsh-reader-meta">
        <div class="dsh-file-crumbs">${dsIcon(fileIconName(activeFile.ext === '.md' ? 'doc' : 'code', activeFile.ext), 14)}${crumbs}</div>
        <div class="dsh-reader-stats ds-num">
          <span>${activeFile.lines.toLocaleString(uiLocale())} ${t('行', 'lines')}</span>
          <span>·</span>
          <span>${e(formatBytes(activeFile.size))}</span>
          <span>·</span>
          <span>${e(activeFile.language)}</span>
          ${activeFile.truncated ? `<span class="hero-meta-chip is-warn">${t('已截断至 256 KB', 'Truncated at 256 KB')}</span>` : ''}
        </div>
      </div>
      <div class="dsh-reader-actions">
        ${isMd ? `<div class="ds-seg" role="group" aria-label="${t('视图模式', 'View mode')}">
          <button type="button" class="ds-seg-btn${mdMode === 'preview' ? ' is-active' : ''}" data-file-md-mode="preview">${t('预览', 'Preview')}</button>
          <button type="button" class="ds-seg-btn${mdMode === 'source' ? ' is-active' : ''}" data-file-md-mode="source">${t('源码', 'Code')}</button>
        </div>` : ''}
        <button type="button" class="ghost" data-copy-path="${e(activeFile.absPath || activeFile.path)}" title="${t('复制绝对路径', 'Copy Absolute Path')}">${dsIcon('copy', 13)}<span>${t('复制路径', 'Copy Path')}</span></button>
        <button type="button" class="secondary" data-host-open="${e(activeFile.path)}" data-open-mode="reveal" title="${t('在 Finder 中定位此文件', 'Reveal in Finder')}">${dsIcon('folderOpen', 13)}<span>Finder</span></button>
        <button type="button" class="secondary" data-host-open="${e(activeFile.path)}" data-open-mode="editor" title="${t('在本地编辑器中打开', 'Open in Local Editor')}">${dsIcon('external', 13)}<span>${t('编辑器', 'Editor')}</span></button>
        <button type="button" class="sm-primary" data-host-open="${e(activeFile.path)}" data-open-mode="open" title="${t('使用系统默认程序打开', 'Open with Default App')}">${dsIcon('play', 13)}<span>${t('本机打开', 'Open')}</span></button>
      </div>
    </header>`

    if (activeFile.isBinary) {
      readerBodyHtml = `<div class="dsh-files-empty">
        <h3>${t(`二进制文件（${e(activeFile.name)}）`, `Binary File (${e(activeFile.name)})`)}</h3>
        <p>${t(`大小 ${e(formatBytes(activeFile.size))}，暂不支持文本内联展示。`, `Size ${e(formatBytes(activeFile.size))}. Inline text preview is unsupported.`)}</p>
        <div class="row">
          <button type="button" class="secondary" data-host-open="${e(activeFile.path)}" data-open-mode="reveal">${t('在 Finder 中定位', 'Reveal in Finder')}</button>
          <button type="button" class="sm-primary" data-host-open="${e(activeFile.path)}" data-open-mode="open">${t('使用系统程序打开', 'Open with Default App')}</button>
        </div>
      </div>`
    } else if (isMd && mdMode === 'preview') {
      const rendered = typeof onRenderMarkdown === 'function'
        ? onRenderMarkdown(activeFile.content, { withToc: false })
        : renderDocumentMarkdown(activeFile.content, { withToc: false })
      readerBodyHtml = `<div class="dsh-md-reader">${rendered}</div>`
    } else {
      readerBodyHtml = renderCodeLines(activeFile.content)
    }
  } else if (activeArtifact) {
    const isInteractiveHtml = activeArtifact.stage_id === '01-prototype' || activeArtifact.stage_id === '02-architecture'
    const fullArt = (board.artifacts ?? []).find(a => a.stage_id === activeArtifact.stage_id && (!activeArtifact.issue_id || a.issue_id === activeArtifact.issue_id))
      || (board.artifacts ?? []).find(a => a.stage_id === activeArtifact.stage_id)
    const artContent = fullArt?.content || ''
    readerHeadHtml = `<header class="dsh-reader-head">
      <div class="dsh-reader-meta">
        <div class="dsh-file-crumbs">${dsIcon('layers', 14)}<strong>${e(fullArt?.title || activeArtifact.title || activeArtifact.stage_id)}</strong></div>
        <div class="dsh-reader-stats">
          <span>${t('阶段产物', 'Stage Artifact')} · <code>${e(activeArtifact.stage_id)}</code></span>
          ${fullArt?.path ? `<span>·</span><code>${e(fullArt.path)}</code>` : ''}
          ${fullArt?.check_status === 'passed' ? `<span class="hero-meta-chip is-ok">${t('✓ 门禁已通过', '✓ Gate Passed')}</span>` : ''}
        </div>
      </div>
      <div class="dsh-reader-actions">
        ${!isInteractiveHtml ? `<div class="ds-seg" role="group" aria-label="${t('视图模式', 'View mode')}">
          <button type="button" class="ds-seg-btn${mdMode === 'preview' ? ' is-active' : ''}" data-file-md-mode="preview">${t('预览', 'Preview')}</button>
          <button type="button" class="ds-seg-btn${mdMode === 'source' ? ' is-active' : ''}" data-file-md-mode="source">${t('源码', 'Code')}</button>
        </div>` : ''}
        ${fullArt?.path && allEntries.some(ent => ent.path === fullArt.path)
          ? `<button type="button" class="secondary" data-host-open="${e(fullArt.path)}" data-open-mode="reveal">${dsIcon('folderOpen', 13)}<span>Finder</span></button>`
          : ''}
        <button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(activeArtifact.stage_id)}" data-extra="${e(fullArt?.issue_id || '')}">${dsIcon('external', 13)}<span>${isInteractiveHtml ? t('交互试玩 / 蓝图', 'Interactive / Blueprint') : t('全屏阅读', 'Full View')}</span></button>
      </div>
    </header>`

    if (isInteractiveHtml) {
      readerBodyHtml = `<div class="dsh-files-empty">
        <h3>${e(fullArt?.title || activeArtifact.stage_id)}</h3>
        <p>${t('该交付物为可交互 HTML 原型 / 四视图架构蓝图，点击上方按钮即可在独立沙箱中沉浸式交互预览。', 'This deliverable is an interactive HTML prototype / 4-view blueprint. Click above to open it in a dedicated sandbox.')}</p>
        <div class="row">
          <button type="button" class="sm-primary" data-form="viewArtifact" data-id="${e(activeArtifact.stage_id)}" data-extra="${e(fullArt?.issue_id || '')}">${dsIcon('play', 13)}<span>${t('打开交互沙箱', 'Open Sandbox')}</span></button>
        </div>
      </div>`
    } else if (mdMode === 'preview') {
      const rendered = typeof onRenderMarkdown === 'function'
        ? onRenderMarkdown(artContent, { withToc: true })
        : renderDocumentMarkdown(artContent, { withToc: true })
      readerBodyHtml = `<div class="dsh-md-reader">${rendered}</div>`
    } else {
      readerBodyHtml = renderCodeLines(artContent)
    }
  } else {
    readerBodyHtml = `<div class="dsh-files-empty">
      ${dsIcon('folderOpen', 28)}
      <h3>${t('浏览与打开项目文件', 'Browse & Open Workspace Files')}</h3>
      <p>${t('从左侧选择任意源码、测试、配置或阶段交付物进行内联阅读，也可一键在 Finder 或本地编辑器中打开。', 'Pick any source, test, config, or stage deliverable on the left to inspect inline or open in your editor.')}</p>
      <div class="row">
        <button type="button" class="secondary" data-host-open="" data-open-mode="reveal">${dsIcon('folderOpen', 13)}<span>${t('在 Finder 中打开项目目录', 'Reveal Project Folder')}</span></button>
        <button type="button" class="sm-primary" data-trigger-file-upload="source">${dsIcon('upload', 13)}<span>${t('导入本机文件到资料库', 'Upload File to Sources')}</span></button>
      </div>
    </div>`
  }

  const treeHtml = renderWorkspaceFilesTree({ board, filesState })

  return `<section class="dsh-files-shell" aria-label="${t('项目文件与交付物浏览器', 'Workspace File & Artifact Explorer')}">
    <aside class="dsh-files-sidebar">
      <div class="dsh-files-head">
        <div class="dsh-files-head-title">
          ${dsIcon('folderOpen', 14)}
          <strong>${t('工作区文件', 'Workspace Files')}</strong>
          <span class="dsh-files-count ds-num">${allEntries.length}</span>
        </div>
        <div class="dsh-files-head-tools">
          ${repoSelectorHtml}
          ${worktreeSelectorHtml}
          <button type="button" class="dsh-icon-btn ghost" data-files-refresh="1" title="${t('刷新文件树', 'Refresh File Tree')}" aria-label="${t('刷新文件树', 'Refresh File Tree')}">${dsIcon('refresh', 13)}</button>
          <button type="button" class="dsh-icon-btn ghost" data-host-open="" data-open-mode="reveal" title="${t('在 Finder 中打开项目目录', 'Reveal Project Folder')}" aria-label="${t('在 Finder 中打开项目目录', 'Reveal Project Folder')}">${dsIcon('external', 13)}</button>
        </div>
      </div>

      <div class="dsh-files-search-wrap">
        <input type="search" class="dsh-files-search" data-files-search="1" value="${e(query)}" placeholder="${filter === 'diff' ? t('过滤变更文件路径…', 'Filter changed files…') : t('过滤文件名或路径…', 'Filter files or paths…')}" aria-label="${t('过滤文件名或路径', 'Filter files or paths')}">
        <div class="ds-seg dsh-files-filter" role="group" aria-label="${t('文件类型筛选', 'Filter file kind')}">
          <button type="button" class="ds-seg-btn${filter === 'all' ? ' is-active' : ''}" data-files-filter="all">${t('全部', 'All')}</button>
          <button type="button" class="ds-seg-btn${filter === 'doc' ? ' is-active' : ''}" data-files-filter="doc">${t('文档', 'Docs')}</button>
          <button type="button" class="ds-seg-btn${filter === 'code' ? ' is-active' : ''}" data-files-filter="code">${t('源码', 'Code')}</button>
          <button type="button" class="ds-seg-btn${filter === 'diff' ? ' is-active' : ''}" data-files-filter="diff">${t('变更', 'Diff')}${diffReport?.files?.length ? ` (${diffReport.files.length})` : ''}</button>
        </div>
      </div>

      <div class="dsh-files-tree" id="dsh-files-tree">${treeHtml}</div>

      <footer class="dsh-files-foot">
        ${repoInstructions.length ? `<div class="dsh-repo-inst-strip">${repoInstructions.map(rf => `<button type="button" class="dsh-repo-inst-chip" data-select-file="${e(rf.path)}" title="${t('仓库工程规范已自动注入 Agent 上下文', 'Repo instructions auto-loaded into agent context')}">${dsIcon('shield', 11)}<span>${e(rf.path)}</span></button>`).join('')}</div>` : ''}
        <span class="dsh-files-root" title="${e(listing?.rootDirectory || board.project.rootDirectory || '')}">${e(compactRootLabel(listing?.rootDirectory || board.project.rootDirectory || ''))}</span>
        <button type="button" class="secondary dsh-upload-btn" data-trigger-file-upload="source">${dsIcon('upload', 13)}<span>${t('上传本机文件', 'Upload Local File')}</span></button>
      </footer>
    </aside>

    <div class="dsh-files-reader">
      ${readerHeadHtml}
      <div class="dsh-reader-body">${readerBodyHtml}</div>
    </div>
  </section>`
}
