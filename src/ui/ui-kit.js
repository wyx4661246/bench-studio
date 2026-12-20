// ============================================================================
// Bench Unified Design Kernel · ui-kit.js (v0.42)
// Zero-dependency linear SVG icon dictionary (1.75px stroke), XSS-safe
// lightweight Markdown renderer (eliminates raw **stars** in bubbles/prose),
// async button loading lock, and non-blocking toast feedback.
// ============================================================================

export const DS_ICON_PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
  plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8Z"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M16 7l3 3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14.5 14.5 0 0 0 0 18 14.5 14.5 0 0 0 0-18"/>',
  sparkles: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16Z"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17.5 14.5A5.5 5.5 0 0 1 21.5 20"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 4h6M9 14h.01M15 14h.01"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  shieldCheck: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><path d="m2 12 10 5 10-5M2 17l10 5 10-5"/>',
  gitBranch: '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="8" r="3"/><circle cx="6" cy="18" r="3"/><path d="M6 9v6M18 11a6 6 0 0 1-6 6H9"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.3 2.3 4.7-4.8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  thumbUp: '<path d="M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
  thumbDown: '<path d="M17 14V2M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/>',
  headset: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2" y="13" width="4" height="6" rx="1.5"/><rect x="18" y="13" width="4" height="6" rx="1.5"/><path d="M20 19a3 3 0 0 1-3 3h-4"/>',
  bookOpen: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2V4ZM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7V4Z"/>',
  chart: '<path d="M3 3v18h18M7 16v-4M12 16V8M17 16v-6"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  package: '<path d="m16.5 9.4-9-5.19M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><polyline points="3.29 7 12 12 20.71 7"/><line x1="12" y1="22" x2="12" y2="12"/>',
  creditCard: '<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  listChecks: '<path d="m3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8"/>',
  userCheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  panelLeft: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><line x1="9" y1="3" x2="9" y2="21"/>',
  plusCircle: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  folderPlus: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><line x1="12" y1="10" x2="12" y2="16"/><line x1="9" y1="13" x2="15" y2="13"/>',
  arrowUp: '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
  messageSquare: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-17.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
};

export function dsIcon(name, size = 15) {
  const body = DS_ICON_PATHS[name] || DS_ICON_PATHS.info;
  const s = Number(size) || 15;
  return `<svg class="ds-icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function dsIconElement(name, size = 15) {
  const tpl = document.createElement('template');
  tpl.innerHTML = dsIcon(name, size);
  return tpl.content.firstElementChild;
}

export function escapeDsHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineMarkdown(escapedLine) {
  return escapedLine
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
}

export function renderSafeMarkdown(raw) {
  const src = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  if (!src) return '';
  const blocks = [];
  const lines = src.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeDsHtml(lines[i]));
        i++;
      }
      i++;
      blocks.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdown(escapeDsHtml(lines[i].replace(/^\s*[-*]\s+/, '')))}</li>`);
        i++;
      }
      blocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdown(escapeDsHtml(lines[i].replace(/^\s*\d+\.\s+/, '')))}</li>`);
        i++;
      }
      blocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith('```') && !/^\s*(?:[-*]|\d+\.)\s+/.test(lines[i])) {
      para.push(formatInlineMarkdown(escapeDsHtml(lines[i].trim())));
      i++;
    }
    blocks.push(`<p>${para.join('<br>')}</p>`);
  }
  return `<div class="ds-prose">${blocks.join('')}</div>`;
}

export function setButtonLoading(btn, loading) {
  if (!btn) return;
  if (loading) {
    btn.setAttribute('data-loading', 'true');
    btn.disabled = true;
  } else {
    btn.removeAttribute('data-loading');
    btn.disabled = false;
  }
}

export function showDsToast(message, tone = 'neutral', durationMs = 2600) {
  let stack = document.querySelector('.ds-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'ds-toast-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }
  const item = document.createElement('div');
  item.className = 'ds-toast';
  const iconName = tone === 'success' ? 'checkCircle' : tone === 'danger' ? 'alert' : 'info';
  item.innerHTML = `${dsIcon(iconName, 15)}<span>${escapeDsHtml(message)}</span>`;
  stack.appendChild(item);
  setTimeout(() => item.remove(), durationMs);
}

export function renderRoleSwitcher(roles = [], activeId = '') {
  if (!Array.isArray(roles) || roles.length === 0) return '';
  const buttons = roles.map(r => {
    const id = escapeDsHtml(r.id ?? '');
    const label = escapeDsHtml(r.label ?? r.id ?? '');
    const active = String(r.id ?? '') === String(activeId ?? '');
    return `<button type="button" class="ds-role-pill${active ? ' is-active' : ''}" data-role-switch="${id}" aria-pressed="${active ? 'true' : 'false'}">${label}</button>`;
  }).join('');
  const isEn = typeof document !== 'undefined' && /^en\b/i.test(String(document.documentElement?.lang || ''));
  return `<div class="ds-role-switcher" role="group" aria-label="${isEn ? 'Switch role perspective' : '角色视角切换'}"><span class="ds-role-switcher-label">${dsIcon('userCheck', 13)}<span>${isEn ? 'View' : '视角'}</span></span>${buttons}</div>`;
}

function badgeToneClass(tone) {
  if (tone === 'success') return ' ds-badge-success';
  if (tone === 'warn') return ' ds-badge-warn';
  if (tone === 'danger') return ' ds-badge-danger';
  if (tone === 'brand') return ' ds-badge-brand';
  return '';
}

export function renderRichCard(card) {
  if (!card || typeof card !== 'object') return '';
  const isEn = typeof document !== 'undefined' && /^en\b/i.test(String(document.documentElement?.lang || ''));
  const type = String(card.type || 'entity');
  const title = escapeDsHtml(card.title || (isEn ? 'Detail Card' : '业务卡片'));
  const subtitle = card.subtitle ? `<span class="ds-rich-card-sub">${escapeDsHtml(card.subtitle)}</span>` : '';
  const statusBadge = card.status
    ? `<span class="ds-badge${badgeToneClass(card.statusTone)}"><span class="ds-badge-dot"></span>${escapeDsHtml(card.status)}</span>`
    : '';

  if (type === 'internal_note') {
    const author = escapeDsHtml(card.author || (isEn ? 'Internal Workspace Note' : '内部协作便签'));
    const body = renderSafeMarkdown(card.body || card.summary || '');
    return `<aside class="ds-note-internal" data-rich-card="internal_note"><div class="ds-note-internal-head"><span>${dsIcon('lock', 13)} ${author}</span>${subtitle}</div>${body}</aside>`;
  }

  if (type === 'trace') {
    const spans = Array.isArray(card.spans) ? card.spans : [];
    const totalMs = Number(card.totalMs ?? spans.reduce((acc, s) => acc + (Number(s.durationMs) || 0), 0));
    const source = escapeDsHtml(card.executionSource || card.mode || 'verified_pipeline');
    const maxMs = Math.max(1, totalMs, ...spans.map(s => Number(s.durationMs) || 0));
    const rows = spans.map(s => {
      const dur = Math.max(0, Number(s.durationMs) || 0);
      const pct = Math.min(100, Math.max(6, Math.round((dur / maxMs) * 100)));
      const bucket = pct >= 92 ? 100 : pct >= 78 ? 85 : pct >= 62 ? 70 : pct >= 48 ? 55 : pct >= 32 ? 40 : pct >= 18 ? 25 : 10;
      return `<div class="ds-trace-span"><span>${escapeDsHtml(s.name || s.step || 'stage')}</span><div class="ds-trace-bar-track"><div class="ds-trace-bar-fill" data-pct="${pct}" data-pct-bucket="${bucket}"></div></div><span class="ds-num">${dur}ms</span></div>`;
    }).join('');
    return `<details class="ds-trace-strip" data-rich-card="trace"><summary class="ds-trace-summary"><span>${dsIcon('activity', 13)} ${title} · <code>${source}</code></span><span class="ds-num">${totalMs} ms</span></summary>${rows ? `<div class="ds-trace-waterfall">${rows}</div>` : ''}</details>`;
  }

  if (type === 'confirm') {
    const token = escapeDsHtml(card.actionToken || card.action_token || '');
    const actionId = escapeDsHtml(card.actionId || card.action || 'confirm');
    const impact = card.impact || card.summary
      ? `<div class="ds-card-confirm-impact">${escapeDsHtml(card.impact || card.summary)}</div>`
      : '';
    const fieldsHtml = Array.isArray(card.fields) && card.fields.length
      ? `<div class="ds-kv-grid">${card.fields.map(f => `<div class="ds-kv-item"><span class="ds-kv-label">${escapeDsHtml(f.label)}</span><span class="ds-kv-val${f.mono ? ' ds-num' : ''}">${escapeDsHtml(f.value)}</span></div>`).join('')}</div>`
      : '';
    const confirmCls = card.danger ? 'ds-btn ds-btn-danger-solid ds-btn-sm' : 'ds-btn ds-btn-primary ds-btn-sm';
    const confirmLabel = escapeDsHtml(card.confirmLabel || (isEn ? 'Confirm' : '确认执行'));
    const cancelLabel = escapeDsHtml(card.cancelLabel || (isEn ? 'Cancel' : '取消'));
    return `<section class="ds-rich-card ds-card-confirm" data-rich-card="confirm" data-action-token="${token}" data-action-id="${actionId}"><div class="ds-rich-card-head"><div class="ds-rich-card-title-wrap">${dsIcon('shieldCheck', 16)}<div><h4 class="ds-rich-card-title">${title}</h4>${subtitle}</div></div>${statusBadge}</div>${impact}${fieldsHtml}<div class="ds-rich-card-actions"><button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-card-cancel="${actionId}">${cancelLabel}</button><button type="button" class="${confirmCls}" data-card-confirm="${actionId}" data-action-token="${token}">${confirmLabel}</button></div></section>`;
  }

  if (type === 'steps') {
    const steps = Array.isArray(card.steps) ? card.steps : [];
    const items = steps.map((st, idx) => {
      const state = ['done', 'active', 'pending', 'blocked'].includes(st.state) ? st.state : 'pending';
      const detail = st.detail ? `<div class="ds-step-detail">${escapeDsHtml(st.detail)}</div>` : '';
      const badge = st.badge ? `<span class="ds-badge">${escapeDsHtml(st.badge)}</span>` : '';
      return `<li class="ds-step-row" data-step-state="${state}"><span class="ds-step-idx">${state === 'done' ? '✓' : idx + 1}</span><div><div>${escapeDsHtml(st.title || '')}</div>${detail}</div>${badge}</li>`;
    }).join('');
    return `<section class="ds-rich-card ds-card-steps" data-rich-card="steps"><div class="ds-rich-card-head"><div class="ds-rich-card-title-wrap">${dsIcon('listChecks', 16)}<div><h4 class="ds-rich-card-title">${title}</h4>${subtitle}</div></div>${statusBadge}</div><ol class="ds-steps-list">${items}</ol></section>`;
  }

  // Default: 'entity' (Verified DB Entity / Order / Ticket / Asset Card)
  const fields = Array.isArray(card.fields) ? card.fields : [];
  const kvHtml = fields.length
    ? `<div class="ds-kv-grid">${fields.map(f => `<div class="ds-kv-item"><span class="ds-kv-label">${escapeDsHtml(f.label)}</span><span class="ds-kv-val${f.mono ? ' ds-num' : ''}">${escapeDsHtml(f.value)}</span></div>`).join('')}</div>`
    : '';
  const iconName = card.icon && DS_ICON_PATHS[card.icon] ? card.icon : 'package';
  const actions = Array.isArray(card.actions) && card.actions.length
    ? `<div class="ds-rich-card-actions">${card.actions.slice(0, 2).map((act, idx) => {
        const cls = idx === card.actions.slice(0, 2).length - 1 && act.primary
          ? 'ds-btn ds-btn-primary ds-btn-sm'
          : 'ds-btn ds-btn-secondary ds-btn-sm';
        return `<button type="button" class="${cls}" data-card-action="${escapeDsHtml(act.id || '')}">${escapeDsHtml(act.label || (isEn ? 'Action' : '操作'))}</button>`;
      }).join('')}</div>`
    : '';
  return `<section class="ds-rich-card ds-card-entity" data-rich-card="entity"><div class="ds-rich-card-head"><div class="ds-rich-card-title-wrap">${dsIcon(iconName, 16)}<div><h4 class="ds-rich-card-title">${title}</h4>${subtitle}</div></div>${statusBadge}</div>${kvHtml}${actions}</section>`;
}

if (typeof window !== 'undefined') {
  window.BenchUIKit = {
    dsIcon,
    dsIconElement,
    escapeDsHtml,
    renderSafeMarkdown,
    renderRichCard,
    renderRoleSwitcher,
    setButtonLoading,
    showDsToast,
  };
}
