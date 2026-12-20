/**
 * Unified Markdown Engine for Bench Studio (v0.45):
 * Shared by chat threads (messenger.js) and structured PRD/ADR/Artifact views (app.js),
 * replacing previously duplicated Markdown parsers.
 */

import { t } from './i18n.js'

export const esc = value =>
  String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function renderInlineMarkdown(raw, { mode = 'doc' } = {}) {
  let s = esc(raw)
  const swatchSize = mode === 'chat' ? 11 : 12
  s = s.replace(/`([^`]+)`/g, (_, inner) => {
    const trimmed = inner.trim()
    if (/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(trimmed)) {
      return `<code class="md-hex"><svg class="color-swatch" width="${swatchSize}" height="${swatchSize}" viewBox="0 0 12 12" aria-hidden="true"><rect x="0.5" y="0.5" width="11" height="11" rx="3" fill="${trimmed}" stroke="#cbd5e1" stroke-width="1"/></svg>${trimmed}</code>`
    }
    return `<code>${inner}</code>`
  })
  if (mode === 'chat') {
    s = s.replace(/(^|[\s（(：:,，;；])(#[0-9a-fA-F]{6})(?=$|[\s）)，,。；;：:])/g, (_, pre, hex) =>
      `${pre}<code class="md-hex"><svg class="color-swatch" width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><rect x="0.5" y="0.5" width="11" height="11" rx="3" fill="${hex}" stroke="#cbd5e1" stroke-width="1"/></svg>${hex}</code>`
    )
  }
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  if (mode === 'chat') {
    s = s.replace(/([@＠][^\s@＠<>《》"'`，。！？：:；;、（）()[\]]{1,12})/g, '<span class="chat-mention">$1</span>')
  } else {
    s = s.replace(/\[P0\]/g, '<span class="md-pill p0">P0</span>')
    s = s.replace(/\[P1\]/g, '<span class="md-pill p1">P1</span>')
    s = s.replace(/\[待核实\]/g, `<span class="md-pill defer">${t('待核实', 'Verify')}</span>`)
  }
  return s
}

const isTableSep = line => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim())
const splitRow = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))

export function renderChatMarkdown(raw) {
  const inline = s => renderInlineMarkdown(s, { mode: 'chat' })
  const lines = String(raw ?? '').replace(/\r\n/g, '\n').split('\n')
  const html = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) { i++; continue }
    if (trimmed.startsWith('```')) {
      const buf = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) { buf.push(lines[i]); i++ }
      if (i < lines.length) i++
      html.push(`<pre class="chat-code"><code>${esc(buf.join('\n'))}</code></pre>`)
      continue
    }
    if (/^(?:👑\s*已写入老板全局偏好|👑\s*Saved to Owner Preferences)/.test(trimmed)) {
      html.push(`<div class="chat-owner-badge">${inline(trimmed)}</div>`)
      i++
      continue
    }
    if (/^(?:🧠\s*已写入个人跨项目记忆|🧠\s*Saved to Agent Memory)/.test(trimmed)) {
      html.push(`<div class="chat-mem-badge">${inline(trimmed)}</div>`)
      i++
      continue
    }
    if (/^(?:↪\s*已转交|↪\s*Delegated to)/.test(trimmed)) {
      html.push(`<div class="chat-handoff-badge">${inline(trimmed)}</div>`)
      i++
      continue
    }
    if (/^(?:🛡️\s*\*\*信任等级拦截|🛡️\s*\*\*Trust Gate Blocked)/.test(trimmed)) {
      html.push(`<div class="chat-guard-badge">${inline(trimmed)}</div>`)
      i++
      continue
    }
    if (/^-{3,}$/.test(trimmed)) {
      html.push('<hr class="chat-hr">')
      i++
      continue
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (h) {
      const lvl = Math.min(4, Math.max(3, h[1].length + 1))
      html.push(`<h${lvl} class="chat-h">${inline(h[2].trim())}</h${lvl}>`)
      i++
      continue
    }
    if (trimmed.startsWith('>')) {
      const bq = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        bq.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      html.push(`<blockquote class="chat-bq">${bq.map(inline).join('<br>')}</blockquote>`)
      continue
    }
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().includes('|') && !lines[i].trim().startsWith('#')) {
        rows.push(splitRow(lines[i]))
        i++
      }
      html.push(`<div class="chat-table-wrap"><table class="chat-table"><thead><tr>${headers.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${headers.map((_, idx) => `<td>${inline(r[idx] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${inline(lines[i].trim().replace(/^[-*]\s+/, ''))}</li>`)
        i++
      }
      html.push(`<ul class="chat-list">${items.join('')}</ul>`)
      continue
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${inline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`)
        i++
      }
      html.push(`<ol class="chat-list">${items.join('')}</ol>`)
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s+|```|>|[-*]\s+|\d+\.\s+|-{3,}$|👑\s*已写入老板全局偏好|🧠\s*已写入个人跨项目记忆|↪\s*已转交)/.test(lines[i].trim())) {
      if (lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break
      para.push(lines[i].trim())
      i++
    }
    html.push(`<p>${para.map(inline).join('<br>')}</p>`)
  }
  return html.join('')
}

export function renderDocumentMarkdown(md, opts = {}) {
  const inline = s => renderInlineMarkdown(s, { mode: 'doc' })
  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n')
  const html = []
  const toc = []
  let i = 0
  let secIdx = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) { i++; continue }
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase()
      const buf = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) { buf.push(lines[i]); i++ }
      if (i < lines.length) i++
      const rawBlock = buf.join('\n')
      if (typeof opts.onFencedBlock === 'function') {
        const custom = opts.onFencedBlock(lang, rawBlock)
        if (custom) { html.push(custom); continue }
      }
      html.push(`<pre class="md-code"><code>${esc(rawBlock)}</code></pre>`)
      continue
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (h) {
      const level = h[1].length
      const title = h[2].trim()
      if (level === 2) {
        const anchor = `md-sec-${++secIdx}`
        toc.push({ anchor, title })
        html.push(`<h2 id="${anchor}">${inline(title)}</h2>`)
      } else {
        html.push(`<h${level}>${inline(title)}</h${level}>`)
      }
      i++
      continue
    }
    if (trimmed.startsWith('>')) {
      const bq = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        bq.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      html.push(`<blockquote>${bq.map(inline).join('<br>')}</blockquote>`)
      continue
    }
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().includes('|') && !lines[i].trim().startsWith('#')) {
        rows.push(splitRow(lines[i]))
        i++
      }
      html.push(`<div class="md-table-wrap"><table><thead><tr>${headers.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${headers.map((_, idx) => `<td>${inline(r[idx] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        const body = lines[i].trim().replace(/^[-*]\s+/, '')
        const cb = body.match(/^\[(x| )\]\s+(.+)$/i)
        items.push(cb ? `<li>${cb[1].toLowerCase() === 'x' ? '☑ ' : '☐ '}${inline(cb[2])}</li>` : `<li>${inline(body)}</li>`)
        i++
      }
      html.push(`<ul>${items.join('')}</ul>`)
      continue
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${inline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`)
        i++
      }
      html.push(`<ol>${items.join('')}</ol>`)
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|```|>|[-*]\s+|\d+\.\s+)/.test(lines[i].trim())) {
      if (lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break
      para.push(lines[i].trim())
      i++
    }
    html.push(`<p>${para.map(inline).join('<br>')}</p>`)
  }
  const tocHtml = opts.withToc && toc.length >= 2
    ? `<nav class="md-toc" aria-label="${t('目录', 'Table of Contents')}">${toc.map(item => `<button type="button" data-toc-target="${esc(item.anchor)}">${esc(item.title)}</button>`).join('')}</nav>`
    : ''
  return `${tocHtml}<article class="md-doc">${html.join('')}</article>`
}
