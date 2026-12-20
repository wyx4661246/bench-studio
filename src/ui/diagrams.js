import { esc as e } from "./markdown.js"
import { t } from "./i18n.js"

const empty = text => `<p class="empty">${e(text)}</p>`

function hexSafe(val, fallback) {
  const s = String(val ?? '').trim()
  return /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(s) ? s : fallback
}

function svgClip(raw, maxUnits = 18) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim()
  let used = 0
  let out = ''
  for (const ch of s) {
    const w = ch.charCodeAt(0) > 127 ? 1.85 : 1
    if (used + w > maxUnits) return out + '…'
    out += ch
    used += w
  }
  return out
}

function extractPalette(spec) {
  const tokens = Array.isArray(spec?.designSystem?.colorTokens) ? spec.designSystem.colorTokens : []
  const pick = (re, fb) => {
    const hit = tokens.find(t => re.test(`${t.name ?? ''} ${t.usage ?? ''}`))
    return hexSafe(hit?.value, fb)
  }
  return {
    primary: pick(/brand-primary|primary|主色|强调|主按钮/i, '#3658a6'),
    dark: pick(/brand-dark|dark|深色|顶栏|舞台/i, '#1f2433'),
    surface: pick(/^--surface$|卡片|内容面/i, '#ffffff'),
    muted: pick(/surface-muted|灰底|背景/i, '#f4f6fa'),
    text: pick(/text-primary|正文|主标题/i, '#182230'),
    sub: pick(/text-secondary|次要|辅助/i, '#64748b'),
    info: pick(/seat-available|info|可售|蓝/i, '#3b82f6'),
    warn: pick(/seat-locked|warn|锁定|倒计时|黄/i, '#f59e0b'),
    success: pick(/success|成功|通过/i, '#10b981'),
    danger: pick(/danger|error|错误|失败|红/i, '#ef4444'),
    tokens,
  }
}

function inferScreenKind(screen) {
  const txt = `${screen.title ?? ''} ${screen.route ?? ''} ${screen.actor ?? ''}`.toLowerCase()
  if (/workbench|坐席|三栏|copilot|inbox|工作台/.test(txt)) return 'workbench'
  if (/knowledge|\/kb|知识库|冷启动|文档管理/.test(txt)) return 'knowledge'
  if (/eval|评测|门禁|质检|坏例/.test(txt)) return 'eval'
  if (/\/admin\/ops|\/ops|运营看板|运营总览|运营后台|计费|策略|仪表盘|dashboard/.test(txt)) return 'ops_admin'
  if (/\/chat|widget|会话窗|咨询窗|客户端/.test(txt)) return 'chat'
  if (/admin|后台|管理|console|audit|审计/.test(txt)) return 'admin'
  if (/order|pay|checkout|订单|支付|结算|票夹/.test(txt)) return 'order'
  if (/event|detail|seat|选座|详情|演出详情|场次/.test(txt)) return 'detail'
  if (/login|register|auth|登录|注册/.test(txt)) return 'auth'
  if (/^\/$|list|home|首页|列表|广场|市场/.test(txt)) return 'list'
  return 'generic'
}

function renderAdminSidebarMini(out, x, y, h, activeIdx, pal) {
  const navW = 54
  out.push(`<rect x="${x}" y="${y}" width="${navW}" height="${h}" fill="#0f172a"/>`)
  out.push(`<rect x="${x + 8}" y="${y + 7}" width="38" height="9" rx="3" fill="${pal.primary}"/>`)
  out.push(`<text x="${x + 27}" y="${y + 14}" text-anchor="middle" font-size="6.5" font-weight="700" fill="#ffffff">${t('运营后台', 'Admin')}</text>`)
  const navs = [t('知识库', 'Knowledge'), t('评测门禁', 'Eval Gate'), t('运营看板', 'Ops Metrics'), t('规则权限', 'Rules & RBAC')]
  navs.forEach((lbl, i) => {
    const ny = y + 23 + i * 21
    const isAct = i === activeIdx
    out.push(`<rect x="${x + 5}" y="${ny}" width="${navW - 10}" height="15" rx="3.5" fill="${isAct ? pal.primary : '#ffffff'}" fill-opacity="${isAct ? '0.92' : '0.10'}"/>`)
    out.push(`<text x="${x + navW / 2}" y="${ny + 10}" text-anchor="middle" font-size="7" font-weight="${isAct ? '700' : '500'}" fill="${isAct ? '#ffffff' : '#cbd5e1'}">${lbl}</text>`)
  })
  return { rx: x + navW + 7, rw: -navW - 13 }
}

function renderMiniWireframe(kind, x, y, w, h, pal) {
  const out = []
  if (kind === 'chat') {
    // Customer Chat Widget: header with AI online + persistent amber 转人工 CTA + citation bubble + input bar
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="22" fill="#0f172a"/>`)
    out.push(`<circle cx="${x + 12}" cy="${y + 11}" r="3.5" fill="#22c55e"/>`)
    out.push(`<text x="${x + 20}" y="${y + 14}" font-size="8.5" font-weight="700" fill="#ffffff">${t('智能客服 · AI 助手', 'Support · AI Assistant')}</text>`)
    out.push(`<rect x="${x + w - 58}" y="${y + 4}" width="52" height="14" rx="7" fill="#f59e0b"/>`)
    out.push(`<text x="${x + w - 32}" y="${y + 13.5}" text-anchor="middle" font-size="7.2" font-weight="700" fill="#ffffff">${t('一键转人工', 'Human')}</text>`)
    // User query bubble (right)
    out.push(`<rect x="${x + w - 120}" y="${y + 29}" width="112" height="19" rx="8" fill="${pal.primary}"/>`)
    out.push(`<text x="${x + w - 64}" y="${y + 41}" text-anchor="middle" font-size="7.5" fill="#ffffff">${t('退款进度怎么查询？', 'Check refund status?')}</text>`)
    // AI cited answer card (left)
    out.push(`<rect x="${x + 8}" y="${y + 54}" width="${w - 42}" height="46" rx="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>`)
    out.push(`<rect x="${x + 14}" y="${y + 60}" width="30" height="10" rx="5" fill="#dbeafe"/>`)
    out.push(`<text x="${x + 29}" y="${y + 67.5}" text-anchor="middle" font-size="6.5" font-weight="700" fill="#1d4ed8">${t('AI 回答', 'AI Reply')}</text>`)
    out.push(`<rect x="${x + 48}" y="${y + 62}" width="${w - 104}" height="5" rx="2" fill="#94a3b8"/>`)
    out.push(`<rect x="${x + 14}" y="${y + 74}" width="${w - 64}" height="5" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x + 14}" y="${y + 84}" width="44" height="11" rx="4" fill="#f0fdfa" stroke="#99f6e4" stroke-width="0.8"/>`)
    out.push(`<text x="${x + 36}" y="${y + 92}" text-anchor="middle" font-size="6.5" fill="#0f766e">${t('📄 引用 1', '📄 Ref 1')}</text>`)
    out.push(`<rect x="${x + 62}" y="${y + 84}" width="44" height="11" rx="4" fill="#f0fdfa" stroke="#99f6e4" stroke-width="0.8"/>`)
    out.push(`<text x="${x + 84}" y="${y + 92}" text-anchor="middle" font-size="6.5" fill="#0f766e">${t('📄 引用 2', '📄 Ref 2')}</text>`)
    out.push(`<text x="${x + w - 50}" y="${y + 92}" text-anchor="end" font-size="7.5" fill="#64748b">👍 👎</text>`)
    // Bottom composer
    out.push(`<rect x="${x + 8}" y="${y + h - 22}" width="${w - 58}" height="16" rx="4" fill="#ffffff" stroke="#cbd5e1" stroke-width="0.9"/>`)
    out.push(`<text x="${x + 14}" y="${y + h - 11.5}" font-size="7" fill="#94a3b8">${t('输入问题…', 'Ask a question…')}</text>`)
    out.push(`<rect x="${x + w - 45}" y="${y + h - 22}" width="37" height="16" rx="4" fill="${pal.primary}"/>`)
    out.push(`<text x="${x + w - 26.5}" y="${y + h - 11.5}" text-anchor="middle" font-size="7.5" font-weight="600" fill="#ffffff">${t('发送', 'Send')}</text>`)
  } else if (kind === 'workbench') {
    // High-density 3-column Agent Copilot Workbench
    const c1 = Math.floor(w * 0.27)
    const c2 = Math.floor(w * 0.42)
    const c3 = w - c1 - c2
    // Top thin bar
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="18" fill="#0f172a"/>`)
    out.push(`<text x="${x + 8}" y="${y + 12}" font-size="7.8" font-weight="700" fill="#ffffff">${t('坐席工作台 · 待接管 3', 'Agent Desk · 3 Open')}</text>`)
    out.push(`<rect x="${x + w - 48}" y="${y + 3}" width="42" height="12" rx="6" fill="#16a34a"/>`)
    out.push(`<text x="${x + w - 27}" y="${y + 11.5}" text-anchor="middle" font-size="6.8" fill="#ffffff">${t('● 在线', '● Online')}</text>`)
    // Col 1: SLA Queue
    out.push(`<rect x="${x}" y="${y + 18}" width="${c1}" height="${h - 18}" fill="#f8fafc" stroke="#e2e8f0" stroke-width="0.8"/>`)
    const qCols = ['#dc2626', '#f59e0b', '#2563eb']
    const qTags = [t('高危', 'High'), 'SLA', t('普通', 'Std')]
    for (let i = 0; i < 3; i++) {
      const qy = y + 24 + i * 32
      out.push(`<rect x="${x + 4}" y="${qy}" width="${c1 - 8}" height="26" rx="4" fill="${i === 0 ? '#eff6ff' : '#ffffff'}" stroke="${i === 0 ? pal.primary : '#e2e8f0'}" stroke-width="0.9"/>`)
      out.push(`<rect x="${x + 8}" y="${qy + 4}" width="22" height="9" rx="4" fill="${qCols[i]}" fill-opacity="0.18"/>`)
      out.push(`<text x="${x + 19}" y="${qy + 11}" text-anchor="middle" font-size="6.3" font-weight="700" fill="${qCols[i]}">${qTags[i]}</text>`)
      out.push(`<rect x="${x + 8}" y="${qy + 17}" width="${c1 - 20}" height="4" rx="1.5" fill="#cbd5e1"/>`)
    }
    // Col 2: Handoff Bundle + Live Conversation
    const x2 = x + c1
    out.push(`<rect x="${x2}" y="${y + 18}" width="${c2}" height="${h - 18}" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.8"/>`)
    out.push(`<rect x="${x2 + 5}" y="${y + 23}" width="${c2 - 10}" height="24" rx="4" fill="#fffbeb" stroke="#fcd34d" stroke-width="0.8"/>`)
    out.push(`<text x="${x2 + 10}" y="${y + 33}" font-size="7" font-weight="700" fill="#92400e">${t('📦 交接包：低置信转人工', '📦 Handoff: Low Confidence')}</text>`)
    out.push(`<rect x="${x2 + 10}" y="${y + 38}" width="${c2 - 24}" height="4" rx="1.5" fill="#fde68a"/>`)
    out.push(`<rect x="${x2 + 6}" y="${y + 54}" width="${c2 - 30}" height="16" rx="5" fill="#f1f5f9"/>`)
    out.push(`<rect x="${x2 + 24}" y="${y + 76}" width="${c2 - 30}" height="16" rx="5" fill="${pal.primary}" fill-opacity="0.16"/>`)
    out.push(`<rect x="${x2 + 5}" y="${y + h - 20}" width="${c2 - 10}" height="14" rx="3.5" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.8"/>`)
    // Col 3: Copilot 3-button Draft
    const x3 = x2 + c2
    out.push(`<rect x="${x3}" y="${y + 18}" width="${c3}" height="${h - 18}" fill="#f8fbff" stroke="#e2e8f0" stroke-width="0.8"/>`)
    out.push(`<text x="${x3 + 6}" y="${y + 31}" font-size="7.2" font-weight="700" fill="#1d4ed8">${t('✨ Copilot 草稿', '✨ Copilot Draft')}</text>`)
    out.push(`<rect x="${x3 + 5}" y="${y + 36}" width="${c3 - 10}" height="44" rx="4" fill="#ffffff" stroke="#bfdbfe" stroke-width="0.9"/>`)
    out.push(`<rect x="${x3 + 9}" y="${y + 43}" width="${c3 - 20}" height="4.5" rx="1.5" fill="#94a3b8"/>`)
    out.push(`<rect x="${x3 + 9}" y="${y + 52}" width="${c3 - 26}" height="4.5" rx="1.5" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x3 + 9}" y="${y + 62}" width="${c3 - 30}" height="4.5" rx="1.5" fill="#cbd5e1"/>`)
    const bw = Math.floor((c3 - 14) / 3)
    const bCfg = [[pal.primary, '#fff', t('采纳', 'Use')], ['#e2e8f0', '#334155', t('改写', 'Edit')], ['#fee2e2', '#991b1b', t('弃用', 'Drop')]]
    bCfg.forEach(([bg, fg, lbl], i) => {
      const bx = x3 + 5 + i * (bw + 2)
      out.push(`<rect x="${bx}" y="${y + 86}" width="${bw}" height="15" rx="3.5" fill="${bg}"/>`)
      out.push(`<text x="${bx + bw / 2}" y="${y + 96}" text-anchor="middle" font-size="6.8" font-weight="700" fill="${fg}">${lbl}</text>`)
    })
    out.push(`<rect x="${x3 + 5}" y="${y + 106}" width="${c3 - 10}" height="15" rx="3.5" fill="#0f766e"/>`)
    out.push(`<text x="${x3 + c3 / 2}" y="${y + 116}" text-anchor="middle" font-size="7" font-weight="600" fill="#ffffff">${t('标记解决 / 升工单', 'Resolve / Escalate')}</text>`)
  } else if (kind === 'knowledge') {
    // Ops Admin Console: Knowledge Cold-Start & Version Publishing
    const side = renderAdminSidebarMini(out, x, y, h, 0, pal)
    const rx = side.rx
    const rw = w + side.rw
    // Upload + URL crawl dropzone
    out.push(`<rect x="${rx}" y="${y + 7}" width="${rw}" height="28" rx="5" fill="#eff6ff" stroke="#93c5fd" stroke-width="1" stroke-dasharray="3 2"/>`)
    out.push(`<text x="${rx + 8}" y="${y + 19}" font-size="7.5" font-weight="700" fill="#1d4ed8">${t('＋ 批量导入文档 / URL 抓取', '+ Import Docs / URL Crawl')}</text>`)
    out.push(`<text x="${rx + 8}" y="${y + 30}" font-size="6.5" fill="#475569">${t('自动切分 · 租户隔离 · 进评测发布', 'Auto-chunk · Tenant isolation · Eval release')}</text>`)
    // Knowledge table
    out.push(`<rect x="${rx}" y="${y + 41}" width="${rw}" height="${h - 48}" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    const rows = [
      [t('退款政策 v2.1', 'Refund Policy v2.1'), t('生效中', 'Live'), '#16a34a'],
      [t('售后 FAQ.pdf', 'Support FAQ.pdf'), t('索引中', 'Indexing'), '#d97706'],
      [t('旧版手册.docx', 'Legacy Guide.docx'), t('已过期', 'Expired'), '#dc2626'],
    ]
    rows.forEach(([name, st, col], i) => {
      const ry = y + 53 + i * 24
      out.push(`<text x="${rx + 7}" y="${ry + 4}" font-size="7.2" font-weight="600" fill="#1e293b">${name}</text>`)
      out.push(`<rect x="${rx + rw - 42}" y="${ry - 5}" width="36" height="13" rx="6.5" fill="${col}" fill-opacity="0.15"/>`)
      out.push(`<text x="${rx + rw - 24}" y="${ry + 4}" text-anchor="middle" font-size="6.5" font-weight="700" fill="${col}">${st}</text>`)
      if (i < 2) out.push(`<line x1="${rx + 5}" y1="${ry + 12}" x2="${rx + rw - 5}" y2="${ry + 12}" stroke="#f1f5f9" stroke-width="1"/>`)
    })
  } else if (kind === 'eval') {
    // Ops Admin Console: Offline Eval Gate & Badcase Labeling
    const side = renderAdminSidebarMini(out, x, y, h, 1, pal)
    const rx = side.rx
    const rw = w + side.rw
    // 3 KPI tiles
    const kpis = [[t('金标通过率', 'Golden Pass'), '96.4%', '#16a34a'], [t('红线拦截', 'Guardrails'), t('0 越权', '0 Leak'), '#2563eb'], [t('待标坏例', 'Badcases'), '12', '#d97706']]
    const kw = Math.floor((rw - 8) / 3)
    kpis.forEach(([lbl, val, col], i) => {
      const kx = rx + i * (kw + 4)
      out.push(`<rect x="${kx}" y="${y + 7}" width="${kw}" height="32" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
      out.push(`<text x="${kx + 6}" y="${y + 18}" font-size="6.3" fill="#64748b">${lbl}</text>`)
      out.push(`<text x="${kx + 6}" y="${y + 32}" font-size="9" font-weight="700" fill="${col}">${val}</text>`)
    })
    // Release Gate bar
    out.push(`<rect x="${rx}" y="${y + 45}" width="${rw}" height="22" rx="4.5" fill="#ecfdf5" stroke="#86efac" stroke-width="0.9"/>`)
    out.push(`<text x="${rx + 8}" y="${y + 59}" font-size="7.2" font-weight="700" fill="#166534">${t('🛡️ 发布门禁通过', '🛡️ Release Gate Passed')}</text>`)
    out.push(`<rect x="${rx + rw - 50}" y="${y + 49}" width="44" height="14" rx="4" fill="#16a34a"/>`)
    out.push(`<text x="${rx + rw - 28}" y="${y + 58.5}" text-anchor="middle" font-size="6.8" font-weight="700" fill="#ffffff">${t('放行发布', 'Ship')}</text>`)
    // Badcase list
    out.push(`<rect x="${rx}" y="${y + 73}" width="${rw}" height="${h - 80}" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    out.push(`<text x="${rx + 7}" y="${y + 85}" font-size="7" font-weight="600" fill="#334155">${t('坏例回流标注队列', 'Badcase Triage Queue')}</text>`)
    out.push(`<rect x="${rx + 7}" y="${y + 92}" width="${rw - 48}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rx + 7}" y="${y + 104}" width="${rw - 62}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rx + rw - 36}" y="${y + 90}" width="30" height="11" rx="4" fill="#fef3c7"/>`)
    out.push(`<text x="${rx + rw - 21}" y="${y + 98}" text-anchor="middle" font-size="6.3" font-weight="700" fill="#b45309">${t('待标注', 'Label')}</text>`)
  } else if (kind === 'ops_admin') {
    // Ops Admin Console: Metrics, Billing, High-Risk Rules & Tenant RBAC
    const side = renderAdminSidebarMini(out, x, y, h, 2, pal)
    const rx = side.rx
    const rw = w + side.rw
    const kpis = [[t('AI 解决率', 'AI Resolve'), '58.2%', pal.primary], ['CSAT', '4.68', '#16a34a'], [t('单会话成本', 'Cost/Sess'), '$0.02', '#0d9488']]
    const kw = Math.floor((rw - 8) / 3)
    kpis.forEach(([lbl, val, col], i) => {
      const kx = rx + i * (kw + 4)
      out.push(`<rect x="${kx}" y="${y + 7}" width="${kw}" height="32" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
      out.push(`<text x="${kx + 6}" y="${y + 18}" font-size="6.3" fill="#64748b">${lbl}</text>`)
      out.push(`<text x="${kx + 6}" y="${y + 32}" font-size="9" font-weight="700" fill="${col}">${val}</text>`)
    })
    // Mini trend chart (left) + High-risk rule switches (right)
    const leftW = Math.floor(rw * 0.48)
    out.push(`<rect x="${rx}" y="${y + 45}" width="${leftW}" height="${h - 52}" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    out.push(`<text x="${rx + 6}" y="${y + 57}" font-size="6.8" font-weight="600" fill="#334155">${t('7 日自动解决趋势', '7d Auto-Resolve')}</text>`)
    const bars = [22, 28, 26, 34, 38, 42]
    bars.forEach((bh, i) => {
      out.push(`<rect x="${rx + 8 + i * 13}" y="${y + h - 14 - bh}" width="8" height="${bh}" rx="2" fill="${i === 5 ? pal.primary : '#93c5fd'}"/>`)
    })
    const ruleX = rx + leftW + 5
    const ruleW = rw - leftW - 5
    out.push(`<rect x="${ruleX}" y="${y + 45}" width="${ruleW}" height="${h - 52}" rx="4.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/>`)
    out.push(`<text x="${ruleX + 6}" y="${y + 57}" font-size="6.8" font-weight="600" fill="#334155">${t('策略与租户管控', 'Policy & Tenants')}</text>`)
    const rules = [t('高危无条件转人工', 'Escalate High-Risk'), t('置信度门控 0.60', 'Confidence >= 0.60'), t('租户隔离 & 计费', 'Tenant & Metering')]
    rules.forEach((rl, i) => {
      const ry = y + 71 + i * 17
      out.push(`<text x="${ruleX + 6}" y="${ry}" font-size="6.3" fill="#475569">${rl}</text>`)
      out.push(`<rect x="${ruleX + ruleW - 22}" y="${ry - 7}" width="16" height="9" rx="4.5" fill="#16a34a"/>`)
      out.push(`<circle cx="${ruleX + ruleW - 10.5}" cy="${ry - 2.5}" r="3" fill="#ffffff"/>`)
    })
  } else if (kind === 'list') {
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="20" fill="${pal.dark}"/>`)
    out.push(`<rect x="${x + 8}" y="${y + 5}" width="32" height="10" rx="3" fill="${pal.primary}"/>`)
    out.push(`<rect x="${x + 48}" y="${y + 5}" width="${w - 86}" height="10" rx="5" fill="#ffffff" fill-opacity="0.18"/>`)
    out.push(`<rect x="${x + w - 32}" y="${y + 5}" width="24" height="10" rx="3" fill="#ffffff" fill-opacity="0.28"/>`)
    // Filter pills
    for (let i = 0; i < 4; i++) {
      out.push(`<rect x="${x + 8 + i * 42}" y="${y + 26}" width="36" height="9" rx="4.5" fill="${i === 0 ? pal.primary : '#e2e8f0'}" fill-opacity="${i === 0 ? '0.18' : '1'}"/>`)
    }
    // 2x2 poster cards
    const cw = Math.floor((w - 24) / 2)
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        const cx = x + 8 + c * (cw + 8)
        const cy = y + 41 + r * 43
        out.push(`<rect x="${cx}" y="${cy}" width="${cw}" height="38" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
        out.push(`<rect x="${cx + 4}" y="${cy + 4}" width="24" height="30" rx="3" fill="${(r + c) % 2 === 0 ? pal.dark : '#334155'}"/>`)
        out.push(`<rect x="${cx + 32}" y="${cy + 6}" width="${cw - 38}" height="6" rx="2" fill="#cbd5e1"/>`)
        out.push(`<rect x="${cx + 32}" y="${cy + 16}" width="${cw - 50}" height="5" rx="2" fill="#e2e8f0"/>`)
        out.push(`<rect x="${cx + 32}" y="${cy + 25}" width="28" height="8" rx="3" fill="${pal.primary}"/>`)
      }
    }
  } else if (kind === 'detail') {
    // Dark stage + 3-state seat map + right sticky checkout drawer
    const leftW = Math.floor(w * 0.6)
    const rightX = x + leftW + 4
    const rightW = w - leftW - 10
    out.push(`<rect x="${x}" y="${y}" width="${leftW + 2}" height="${h}" fill="${pal.dark}"/>`)
    out.push(`<path d="M ${x + 16} ${y + 18} Q ${x + leftW / 2} ${y + 8} ${x + leftW - 14} ${y + 18}" fill="none" stroke="${pal.primary}" stroke-width="2.5"/>`)
    out.push(`<text x="${x + leftW / 2}" y="${y + 27}" text-anchor="middle" font-size="7.5" fill="#94a3b8">${t('STAGE 舞台', 'STAGE')}</text>`)
    // 5x5 seat dots
    const states = [pal.info, pal.info, pal.warn, pal.info, '#64748b', pal.info, pal.warn, pal.warn, pal.info, '#64748b', pal.info, pal.info, pal.info, '#64748b', '#64748b', pal.info, pal.info, pal.info, pal.info, pal.info]
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 5; c++) {
        const sx = x + 16 + c * 17
        const sy = y + 36 + r * 16
        const fill = states[r * 5 + c] || pal.info
        out.push(`<rect x="${sx}" y="${sy}" width="11" height="11" rx="3" fill="${fill}"/>`)
      }
    }
    // Legend
    out.push(`<circle cx="${x + 18}" cy="${y + 109}" r="3" fill="${pal.info}"/><text x="${x + 24}" y="${y + 112}" font-size="7" fill="#cbd5e1">${t('可售', 'Open')}</text>`)
    out.push(`<circle cx="${x + 48}" cy="${y + 109}" r="3" fill="${pal.warn}"/><text x="${x + 54}" y="${y + 112}" font-size="7" fill="#cbd5e1">${t('锁座', 'Held')}</text>`)
    out.push(`<circle cx="${x + 78}" cy="${y + 109}" r="3" fill="#64748b"/><text x="${x + 84}" y="${y + 112}" font-size="7" fill="#cbd5e1">${t('已售', 'Sold')}</text>`)
    // Right sticky panel
    out.push(`<rect x="${rightX}" y="${y + 6}" width="${rightW}" height="${h - 12}" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 14}" width="${rightW - 12}" height="7" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 27}" width="${rightW - 12}" height="14" rx="3" fill="#fef3c7" stroke="${pal.warn}" stroke-width="0.8"/>`)
    out.push(`<text x="${rightX + rightW / 2}" y="${y + 37}" text-anchor="middle" font-size="7.5" font-weight="600" fill="#b45309">${t('14:59 锁座', '14:59 Hold')}</text>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 49}" width="${rightW - 18}" height="6" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + 60}" width="${rightW - 24}" height="6" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${rightX + 6}" y="${y + h - 30}" width="${rightW - 12}" height="18" rx="4" fill="${pal.primary}"/>`)
    out.push(`<text x="${rightX + rightW / 2}" y="${y + h - 18}" text-anchor="middle" font-size="8" font-weight="600" fill="#ffffff">${t('提交订单', 'Checkout')}</text>`)
  } else if (kind === 'order') {
    // Countdown banner + order card + pay button
    out.push(`<rect x="${x + 8}" y="${y + 8}" width="${w - 16}" height="18" rx="4" fill="#fef3c7" stroke="${pal.warn}" stroke-width="0.8"/>`)
    out.push(`<text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" font-size="8" font-weight="600" fill="#b45309">${t('⏱ 支付倒计时 · 幂等单号校验', '⏱ Payment Hold · Idempotent Order')}</text>`)
    out.push(`<rect x="${x + 8}" y="${y + 32}" width="${w - 16}" height="46" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${x + 15}" y="${y + 40}" width="72" height="7" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x + 15}" y="${y + 52}" width="${w - 40}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${x + 15}" y="${y + 62}" width="54" height="8" rx="3" fill="${pal.success}" fill-opacity="0.16"/>`)
    out.push(`<text x="${x + 42}" y="${y + 69}" text-anchor="middle" font-size="7" font-weight="600" fill="${pal.success}">${t('实名电子票', 'E-Ticket')}</text>`)
    out.push(`<rect x="${x + 8}" y="${y + 86}" width="${Math.floor((w - 22) / 2)}" height="22" rx="4" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="0.8"/>`)
    out.push(`<text x="${x + 8 + Math.floor((w - 22) / 4)}" y="${y + 100}" text-anchor="middle" font-size="8" fill="#475569">${t('取消释放', 'Release')}</text>`)
    out.push(`<rect x="${x + 14 + Math.floor((w - 22) / 2)}" y="${y + 86}" width="${Math.floor((w - 22) / 2)}" height="22" rx="4" fill="${pal.primary}"/>`)
    out.push(`<text x="${x + 14 + Math.floor((w - 22) * 3 / 4)}" y="${y + 100}" text-anchor="middle" font-size="8" font-weight="600" fill="#ffffff">${t('立即支付', 'Pay Now')}</text>`)
  } else if (kind === 'admin') {
    // Dark left sidebar + KPI tiles + status table
    out.push(`<rect x="${x}" y="${y}" width="44" height="${h}" fill="${pal.dark}"/>`)
    for (let i = 0; i < 4; i++) {
      out.push(`<rect x="${x + 6}" y="${y + 10 + i * 16}" width="32" height="9" rx="3" fill="${i === 0 ? pal.primary : '#ffffff'}" fill-opacity="${i === 0 ? '0.9' : '0.16'}"/>`)
    }
    const rx = x + 50
    const rw = w - 56
    for (let i = 0; i < 3; i++) {
      const tw = Math.floor((rw - 8) / 3)
      out.push(`<rect x="${rx + i * (tw + 4)}" y="${y + 8}" width="${tw}" height="24" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.8"/>`)
      out.push(`<rect x="${rx + i * (tw + 4) + 5}" y="${y + 14}" width="${tw - 14}" height="4" rx="1.5" fill="#cbd5e1"/>`)
      out.push(`<rect x="${rx + i * (tw + 4) + 5}" y="${y + 22}" width="${tw - 18}" height="5" rx="1.5" fill="${i === 0 ? pal.primary : pal.info}"/>`)
    }
    out.push(`<rect x="${rx}" y="${y + 38}" width="${rw}" height="${h - 46}" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.8"/>`)
    const rowCols = [pal.success, pal.warn, pal.danger]
    for (let i = 0; i < 3; i++) {
      const ry = y + 48 + i * 20
      out.push(`<rect x="${rx + 6}" y="${ry}" width="${rw - 48}" height="6" rx="2" fill="#e2e8f0"/>`)
      out.push(`<rect x="${rx + rw - 36}" y="${ry - 2}" width="30" height="10" rx="4" fill="${rowCols[i]}" fill-opacity="0.18"/>`)
      out.push(`<circle cx="${rx + rw - 29}" cy="${ry + 3}" r="2.2" fill="${rowCols[i]}"/>`)
    }
  } else {
    // Generic clean screen
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="18" fill="${pal.dark}"/>`)
    out.push(`<rect x="${x + 8}" y="${y + 5}" width="44" height="8" rx="3" fill="${pal.primary}"/>`)
    out.push(`<rect x="${x + 10}" y="${y + 26}" width="${w - 20}" height="32" rx="5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${x + 18}" y="${y + 34}" width="${w - 56}" height="7" rx="2" fill="#cbd5e1"/>`)
    out.push(`<rect x="${x + 18}" y="${y + 46}" width="${w - 76}" height="5" rx="2" fill="#e2e8f0"/>`)
    out.push(`<rect x="${x + 10}" y="${y + 66}" width="${w - 20}" height="24" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    out.push(`<rect x="${x + 10}" y="${y + 96}" width="64" height="16" rx="4" fill="${pal.primary}"/>`)
  }
  return out.join('')
}

function collectPortalScreens(spec) {
  const raw = Array.isArray(spec?.wireframes) && spec.wireframes.length
    ? spec.wireframes.map(w => ({
        title: String(w.title || t('页面', 'Screen')),
        route: String(w.route || '/'),
        actor: String(w.actor || ''),
        keyActions: Array.isArray(w.keyActions) ? w.keyActions : [],
        states: Array.isArray(w.states) ? w.states : [],
        layout: String(w.layout || ''),
      }))
    : []
  const screens = raw.length ? raw.slice(0, 7) : [
    { title: t('入口首页', 'Home Portal'), route: '/', actor: t('用户', 'User'), keyActions: [t('核心浏览与发起操作', 'Browse & initiate workflow')], states: [t('正常态', 'Ready'), t('空态', 'Empty')], layout: '' },
    { title: t('核心处理工作台', 'Core Workbench'), route: '/workbench', actor: t('执行人员', 'Operator'), keyActions: [t('处理核心任务', 'Handle primary task')], states: [t('待处理', 'Pending'), t('处理中', 'Active')], layout: '' },
  ]
  const isAdminScreen = sc => {
    const k = inferScreenKind(sc)
    return ['knowledge', 'eval', 'ops_admin', 'admin'].includes(k)
  }
  const frontScreens = screens.filter(sc => !isAdminScreen(sc))
  const adminScreens = screens.filter(isAdminScreen)

  // Always ensure Ops Admin Console includes an Ops Dashboard & Strategy screen when metrics/roles/features call for it
  const hasOpsDash = adminScreens.some(sc => inferScreenKind(sc) === 'ops_admin' || /ops|看板|策略|计费|总览|dashboard/i.test(`${sc.route} ${sc.title}`))
  const metrics = spec?.businessContext?.successMetrics ?? []
  const needsOpsConsole = Boolean(adminScreens.length || metrics.length || (spec?.roles ?? []).some(r => /运营|管理|质检|admin|ops/i.test(r.role)))
  if (needsOpsConsole && !hasOpsDash) {
    adminScreens.push({
      title: t('运营总览与策略后台', 'Ops Dashboard & Policy Console'),
      route: '/admin/ops',
      actor: t('运营管理员', 'Ops Admin'),
      keyActions: [t('查看 AI 解决率/CSAT/单会话成本看板', 'Inspect resolve rate / CSAT / cost dashboard'), t('配置高危意图硬门控与置信阈值', 'Configure high-risk escalation & confidence gates'), t('查看自动解决计费埋点与租户配额', 'Inspect auto-resolve metering & tenant quotas')],
      states: [t('实时指标态', 'Live Metrics'), t('成本/CSAT 护栏告警态', 'Guardrail Alert'), t('规则灰度发布态', 'Canary Rollout')],
      layout: '',
      synthesized: true,
    })
  }
  return { frontScreens, adminScreens, all: [...frontScreens, ...adminScreens] }
}

function renderPageFlowSvg(spec) {
  const pal = extractPalette(spec)
  const { frontScreens, adminScreens } = collectPortalScreens(spec)
  const W = 1120
  const padX = 22
  const cardW = 302
  const cardH = 198
  const gapX = 72
  const zoneHeadH = 32
  const zonePad = 14
  const topZoneH = frontScreens.length ? zoneHeadH + cardH + zonePad * 2 : 0
  const midGap = frontScreens.length && adminScreens.length ? 36 : 0
  const botZoneH = adminScreens.length ? zoneHeadH + cardH + zonePad * 2 : 0
  const paletteH = pal.tokens.length ? 46 : 0
  const totalH = 14 + topZoneH + midGap + botZoneH + paletteH + 16

  const parts = []
  parts.push(`<defs>
    <marker id="pf-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="${pal.primary}"/></marker>
    <marker id="pf-arrow-ops" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#475569"/></marker>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${W}" height="${totalH}" rx="10" fill="#f8fafc"/>`)

  let pIdx = 0
  const cardPositions = new Map()
  const drawCard = (sc, x, y, cw, portalRole) => {
    pIdx++
    const kind = inferScreenKind(sc)
    const roleLabel = sc.actor || (portalRole === 'admin' ? t('运营 / 管理员', 'Ops / Admin') : kind === 'workbench' ? t('坐席', 'Agent') : t('端用户', 'End User'))
    cardPositions.set(kind + ':' + pIdx, { x, y, cw, ch: cardH, sc, kind, idx: pIdx })

    parts.push(`<g class="mf-node is-clickable" data-open-screen="${pIdx}" role="button" tabindex="0" aria-label="${e(`P${pIdx} ${sc.title}`)}">`)
    // Browser card shell
    parts.push(`<rect x="${x}" y="${y}" width="${cw}" height="${cardH}" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3"/>`)
    parts.push(`<path d="M ${x + 10} ${y} H ${x + cw - 10} Q ${x + cw} ${y} ${x + cw} ${y + 10} V ${y + 24} H ${x} V ${y + 10} Q ${x} ${y} ${x + 10} ${y} Z" fill="#eef2f7"/>`)
    parts.push(`<circle cx="${x + 12}" cy="${y + 12}" r="3" fill="#f87171"/>`)
    parts.push(`<circle cx="${x + 22}" cy="${y + 12}" r="3" fill="#fbbf24"/>`)
    parts.push(`<circle cx="${x + 32}" cy="${y + 12}" r="3" fill="#34d399"/>`)
    parts.push(`<rect x="${x + 44}" y="${y + 5}" width="${cw - 56}" height="14" rx="4" fill="#ffffff" stroke="#dce3ee" stroke-width="0.8"/>`)
    parts.push(`<text x="${x + 51}" y="${y + 15}" font-size="9.5" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="#334155">${e(svgClip(sc.route, 32))}</text>`)
    // Mini Hi-Fi Wireframe Body
    const bodyH = 132
    parts.push(`<rect x="${x + 1}" y="${y + 24}" width="${cw - 2}" height="${bodyH}" fill="#f8fafc"/>`)
    parts.push(renderMiniWireframe(kind, x + 2, y + 24, cw - 4, bodyH, pal))
    // Footer
    const fy = y + 24 + bodyH
    parts.push(`<line x1="${x}" y1="${fy}" x2="${x + cw}" y2="${fy}" stroke="#e2e8f0" stroke-width="1"/>`)
    parts.push(`<rect x="${x + 10}" y="${fy + 10}" width="24" height="20" rx="5" fill="${portalRole === 'admin' ? '#334155' : pal.primary}"/>`)
    parts.push(`<text x="${x + 22}" y="${fy + 23.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">P${pIdx}</text>`)
    parts.push(`<text x="${x + 42}" y="${fy + 24}" font-size="12" font-weight="700" fill="#0f172a">${e(svgClip(sc.title, 22))}</text>`)
    parts.push(`<text x="${x + cw - 10}" y="${fy + 23.5}" text-anchor="end" font-size="9.5" fill="#64748b">${e(svgClip(roleLabel, 14))}</text>`)
    parts.push('</g>')
  }

  let curY = 14
  // Zone 1: Front-end Customer Portal & Agent Workbench
  let frontRects = []
  if (frontScreens.length) {
    parts.push(`<rect x="12" y="${curY}" width="${W - 24}" height="${topZoneH}" rx="10" fill="#f8fbff" stroke="#bfdbfe" stroke-width="1.2"/>`)
    parts.push(`<rect x="12" y="${curY}" width="5" height="${topZoneH}" rx="2.5" fill="${pal.primary}"/>`)
    parts.push(`<text x="28" y="${curY + 21}" font-size="12" font-weight="700" fill="#1e40af">${t('🌐 在线服务前台与坐席工作台（客户触点 · 人工协同承接）', '🌐 Front-End Customer Portals & Agent Workbench')}</text>`)
    parts.push(`<text x="${W - 24}" y="${curY + 21}" text-anchor="end" font-size="10.5" fill="#475569">${t('点击任意页面原型卡片查看完整交互与状态规格', 'Click any screen card to inspect actions & states')}</text>`)
    const count = frontScreens.length
    const cw = count <= 2 ? 360 : Math.floor((W - padX * 2 - (count - 1) * 40) / count)
    const gap = count <= 2 ? 120 : 40
    const rowW = count * cw + (count - 1) * gap
    const startX = Math.floor((W - rowW) / 2)
    const cardY = curY + zoneHeadH + zonePad
    frontScreens.forEach((sc, idx) => {
      const cx = startX + idx * (cw + gap)
      drawCard(sc, cx, cardY, cw, 'front')
      frontRects.push({ x: cx, y: cardY, w: cw, h: cardH, sc })
      if (idx + 1 < count) {
        const ax1 = cx + cw + 4
        const ax2 = cx + cw + gap - 6
        const ay = cardY + cardH / 2
        const lbl = /转人工|escalate|human/i.test((sc.keyActions ?? []).join(' ')) ? t('一键转人工', 'Escalate') : t('实时协同', 'Sync')
        parts.push(`<line x1="${ax1}" y1="${ay}" x2="${ax2}" y2="${ay}" stroke="${pal.primary}" stroke-width="2" marker-end="url(#pf-arrow)"/>`)
        const tw = Math.min(gap - 12, Math.max(66, lbl.length * 12 + 16))
        parts.push(`<rect x="${(ax1 + ax2) / 2 - tw / 2}" y="${ay - 19}" width="${tw}" height="17" rx="8.5" fill="#ffffff" stroke="${pal.primary}" stroke-width="0.9"/>`)
        parts.push(`<text x="${(ax1 + ax2) / 2}" y="${ay - 7.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${pal.primary}">${e(lbl)}</text>`)
      }
    })
    curY += topZoneH + midGap
  }

  // Zone 2: Unified Ops & Admin Console (运营管理后台)
  let adminRects = []
  if (adminScreens.length) {
    parts.push(`<rect x="12" y="${curY}" width="${W - 24}" height="${botZoneH}" rx="10" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2"/>`)
    parts.push(`<rect x="12" y="${curY}" width="5" height="${botZoneH}" rx="2.5" fill="#334155"/>`)
    parts.push(`<text x="28" y="${curY + 21}" font-size="12" font-weight="700" fill="#1e293b">${t('🛠️ 运营管理后台（Admin & Ops Console · 知识库 / 评测门禁 / 指标与策略统一导航框架）', '🛠️ Admin & Ops Console (Knowledge / Eval Gates / Policy & Telemetry)')}</text>`)
    parts.push(`<text x="${W - 24}" y="${curY + 21}" text-anchor="end" font-size="10.5" fill="#64748b">${t('租户 RBAC 硬隔离 · 审计全留痕', 'Tenant RBAC · Full Audit Trail')}</text>`)
    const count = Math.min(adminScreens.length, 3)
    const showAdmin = adminScreens.slice(0, 3)
    const cw = Math.min(cardW, Math.floor((W - padX * 2 - (count - 1) * gapX) / count))
    const rowW = count * cw + (count - 1) * gapX
    const startX = Math.floor((W - rowW) / 2)
    const cardY = curY + zoneHeadH + zonePad
    const adminEdgeLabels = [t('送审门禁', 'Eval Gate'), t('指标回流', 'Feedback')]
    showAdmin.forEach((sc, idx) => {
      const cx = startX + idx * (cw + gapX)
      drawCard(sc, cx, cardY, cw, 'admin')
      adminRects.push({ x: cx, y: cardY, w: cw, h: cardH, sc })
      if (idx + 1 < count) {
        const ax1 = cx + cw + 4
        const ax2 = cx + cw + gapX - 6
        const ay = cardY + cardH / 2
        const lbl = adminEdgeLabels[idx] || t('后台协同', 'Ops Sync')
        parts.push(`<line x1="${ax1}" y1="${ay}" x2="${ax2}" y2="${ay}" stroke="#475569" stroke-width="1.8" marker-end="url(#pf-arrow-ops)"/>`)
        const tw = Math.min(gapX - 10, Math.max(54, lbl.length * 11 + 12))
        parts.push(`<rect x="${(ax1 + ax2) / 2 - tw / 2}" y="${ay - 19}" width="${tw}" height="17" rx="8.5" fill="#ffffff" stroke="#64748b" stroke-width="0.9"/>`)
        parts.push(`<text x="${(ax1 + ax2) / 2}" y="${ay - 7.5}" text-anchor="middle" font-size="9" font-weight="600" fill="#334155">${e(lbl)}</text>`)
      }
    })
    curY += botZoneH
  }

  // Cross-portal dashed connectors between Online Frontends & Ops Admin Console
  if (frontRects.length && adminRects.length) {
    const f0 = frontRects[0]
    const a0 = adminRects[0]
    const upX = Math.floor(Math.min(f0.x + f0.w / 2, a0.x + a0.w / 2))
    const yTop = f0.y + f0.h + 14
    const yBot = a0.y - 36
    parts.push(`<line x1="${upX}" y1="${yBot}" x2="${upX}" y2="${yTop + 2}" stroke="#475569" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#pf-arrow-ops)"/>`)
    parts.push(`<rect x="${upX - 64}" y="${(yTop + yBot) / 2 - 9}" width="128" height="18" rx="9" fill="#ffffff" stroke="#64748b" stroke-width="0.9"/>`)
    parts.push(`<text x="${upX}" y="${(yTop + yBot) / 2 + 3.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#334155">${t('↑ 知识与门禁发布生效', '↑ Knowledge & Gate Publish')}</text>`)

    if (frontRects.length >= 2 && adminRects.length >= 2) {
      const f1 = frontRects[frontRects.length - 1]
      const a1 = adminRects[adminRects.length - 1]
      const dnX = Math.floor((f1.x + f1.w / 2 + a1.x + a1.w / 2) / 2)
      parts.push(`<line x1="${dnX}" y1="${yTop}" x2="${dnX}" y2="${yBot - 2}" stroke="#475569" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#pf-arrow-ops)"/>`)
      parts.push(`<rect x="${dnX - 64}" y="${(yTop + yBot) / 2 - 9}" width="128" height="18" rx="9" fill="#ffffff" stroke="#64748b" stroke-width="0.9"/>`)
      parts.push(`<text x="${dnX}" y="${(yTop + yBot) / 2 + 3.5}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#334155">${t('↓ 坏例 / 会话指标回流', '↓ Badcases & Metrics Loop')}</text>`)
    }
  }

  // Bottom Brand Color Palette Ribbon
  if (pal.tokens.length) {
    const py = curY + 10
    const show = pal.tokens.slice(0, 7)
    parts.push(`<rect x="12" y="${py}" width="${W - 24}" height="34" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
    parts.push(`<text x="26" y="${py + 21}" font-size="10.5" font-weight="700" fill="#475569">${t('设计色板 Token', 'Color Tokens')}</text>`)
    const chipW = Math.floor((W - 140) / Math.max(show.length, 1))
    show.forEach((tok, i) => {
      const cx = 122 + i * chipW
      const cval = hexSafe(tok.value, '#94a3b8')
      parts.push(`<rect x="${cx}" y="${py + 9}" width="15" height="15" rx="4" fill="${cval}" stroke="#cbd5e1" stroke-width="0.8"/>`)
      parts.push(`<text x="${cx + 21}" y="${py + 20.5}" font-size="9.5" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="#334155">${e(svgClip(cval, 10))}</text>`)
    })
  }

  return `<svg class="prd-svg" viewBox="0 0 ${W} ${totalH}" role="img" aria-label="${t('多端页面原型与运营后台架构图', 'Multi-Portal Screen Flow & Ops Console Diagram')}">${parts.join('')}</svg>`
}

function renderPageFlowBoardHtml(spec) {
  const { all } = collectPortalScreens(spec)
  const svg = renderPageFlowSvg(spec)
  const accs = all.map((sc, idx) => {
    const acts = (sc.keyActions ?? []).map(a => `<span class="sf-cta">${e(a)}</span>`).join('')
    const sts = (sc.states ?? []).map(s => `<span class="sf-state">${e(s)}</span>`).join('')
    const isAdmin = ['knowledge', 'eval', 'ops_admin', 'admin'].includes(inferScreenKind(sc))
    return `<details class="flow-acc" data-screen-acc="${idx + 1}">
      <summary><strong>P${idx + 1} · ${e(sc.title)} <code class="sf-route">${e(sc.route)}</code></strong><span class="flow-acc-meta">${isAdmin ? t('🛠️ 运营后台 · ', '🛠️ Ops Console · ') : ''}${e(sc.actor || t('用户', 'User'))} · ${t(`${(sc.keyActions ?? []).length} 项主操作 · ${(sc.states ?? []).length} 种页面态`, `${(sc.keyActions ?? []).length} actions · ${(sc.states ?? []).length} states`)}</span></summary>
      <div class="flow-acc-body">
        ${acts ? `<div class="sf-row"><small>${t('核心操作与主 CTA：', 'Primary Actions:')}</small><div class="sf-chips">${acts}</div></div>` : ''}
        ${sts ? `<div class="sf-row"><small>${t('页面状态覆盖：', 'UI States:')}</small><div class="sf-chips">${sts}</div></div>` : ''}
      </div>
    </details>`
  }).join('')
  return `<div class="all-flows-board">${svg}<div class="flow-acc-list">${accs}</div></div>`
}

function renderBusinessFlowSvg(spec) {
  const pal = extractPalette(spec)
  const journeys = Array.isArray(spec?.journeys) ? spec.journeys : []
  const core = journeys.find(j => /购票|下单|支付|交易|核心|预约|审批|出库|order|checkout|core/i.test(String(j.name ?? '')))
    || journeys.slice().sort((a, b) => (b.steps?.length ?? 0) - (a.steps?.length ?? 0))[0]
    || { name: t('核心业务主链路', 'Core Business Flow'), actor: t('用户', 'User'), steps: [t('访问入口并筛选目标', 'Enter & filter target'), t('发起核心写操作与锁校验', 'Submit write & acquire lock'), t('确认提交与外部适配调用', 'Confirm & invoke adapter'), t('生成结果凭证与终态落库', 'Persist receipt & final state')] }
  const steps = (core.steps ?? []).slice(0, 5)
  const edges = Array.isArray(spec?.edgeCases) ? spec.edgeCases.slice(0, 3) : []
  const sms = Array.isArray(spec?.stateMachines) ? spec.stateMachines.slice(0, 3) : []

  // Build flow nodes: Start -> step 0..1 -> Decision 1 (with Edge 0) -> step 2..3 -> Decision 2 (with Edge 1) -> step 4 -> End
  const nodes = [{ kind: 'start', label: `${t('开始', 'Start')} · ${core.actor || t('业务触发', 'Trigger')}` }]
  const mid1 = Math.max(1, Math.min(2, steps.length - 1))
  const mid2 = Math.max(mid1 + 1, Math.min(4, steps.length))
  steps.forEach((st, idx) => {
    nodes.push({ kind: 'step', label: `S${idx + 1}. ${st}` })
    if (idx + 1 === mid1 && edges[0]) {
      nodes.push({ kind: 'decision', label: t('校验/并发锁是否通过?', 'Lock / Precondition Pass?'), failTitle: edges[0].scenario, failDetail: edges[0].handling })
    } else if (idx + 1 === mid2 && edges[1]) {
      nodes.push({ kind: 'decision', label: t('提交/支付幂等是否成功?', 'Idempotent Commit OK?'), failTitle: edges[1].scenario, failDetail: edges[1].handling })
    }
  })
  if (!nodes.some(n => n.kind === 'decision') && edges[0]) {
    nodes.push({ kind: 'decision', label: t('前置与边界校验?', 'Boundary Check?'), failTitle: edges[0].scenario, failDetail: edges[0].handling })
  }
  nodes.push({ kind: 'end', label: `${t('完成', 'Done')} · ${core.name || t('闭环落库', 'Committed')}` })

  const totalW = 860
  const spineX = 250
  const boxW = 340
  const failX = 530
  const failW = 304
  let curY = 22
  const positions = []

  nodes.forEach(n => {
    const h = n.kind === 'decision' ? 54 : (n.kind === 'start' || n.kind === 'end') ? 34 : 40
    positions.push({ ...n, y: curY, h })
    curY += h + 24
  })

  const smTop = curY + 6
  const smH = sms.length ? (28 + sms.length * 32 + 12) : 0
  const totalH = smTop + smH + 14

  const parts = []
  parts.push(`<defs>
    <marker id="bf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/></marker>
    <marker id="bf-err" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${pal.danger}"/></marker>
  </defs>`)
  parts.push(`<rect x="0" y="0" width="${totalW}" height="${totalH}" rx="10" fill="#f8fafc"/>`)

  // Legend top right
  parts.push(`<rect x="530" y="18" width="304" height="28" rx="6" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`)
  parts.push(`<rect x="542" y="27" width="10" height="10" rx="5" fill="${pal.success}"/><text x="556" y="36" font-size="9.5" fill="#334155">${t('起止', 'Start/End')}</text>`)
  parts.push(`<rect x="590" y="27" width="12" height="10" rx="2" fill="#dbeafe" stroke="#3b82f6" stroke-width="1"/><text x="606" y="36" font-size="9.5" fill="#334155">${t('主流程', 'Happy Path')}</text>`)
  parts.push(`<polygon points="656,26 664,32 656,38 648,32" fill="#fef3c7" stroke="${pal.warn}" stroke-width="1"/><text x="669" y="36" font-size="9.5" fill="#334155">${t('判断分叉', 'Decision')}</text>`)
  parts.push(`<rect x="722" y="27" width="12" height="10" rx="2" fill="#fee2e2" stroke="${pal.danger}" stroke-dasharray="2 1.5" stroke-width="1"/><text x="738" y="36" font-size="9.5" fill="#334155">${t('异常/回滚', 'Rollback')}</text>`)

  positions.forEach((node, idx) => {
    const cy = node.y + node.h / 2
    if (node.kind === 'start') {
      parts.push(`<rect x="${spineX - 115}" y="${node.y}" width="230" height="${node.h}" rx="17" fill="${pal.success}"/>`)
      parts.push(`<text x="${spineX}" y="${cy + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#ffffff">${e(svgClip(node.label, 24))}</text>`)
    } else if (node.kind === 'end') {
      parts.push(`<rect x="${spineX - 130}" y="${node.y}" width="260" height="${node.h}" rx="17" fill="${pal.dark}"/>`)
      parts.push(`<text x="${spineX}" y="${cy + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#ffffff">${e(svgClip(node.label, 26))}</text>`)
    } else if (node.kind === 'step') {
      parts.push(`<rect x="${spineX - boxW / 2}" y="${node.y}" width="${boxW}" height="${node.h}" rx="8" fill="#ffffff" stroke="#3b82f6" stroke-width="1.3"/>`)
      parts.push(`<rect x="${spineX - boxW / 2}" y="${node.y}" width="5" height="${node.h}" rx="2" fill="#3b82f6"/>`)
      parts.push(`<text x="${spineX + 2}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="500" fill="#1e293b">${e(svgClip(node.label, 38))}</text>`)
    } else if (node.kind === 'decision') {
      const dw = 128
      parts.push(`<polygon points="${spineX},${node.y} ${spineX + dw},${cy} ${spineX},${node.y + node.h} ${spineX - dw},${cy}" fill="#fffbeb" stroke="${pal.warn}" stroke-width="1.5"/>`)
      parts.push(`<text x="${spineX}" y="${cy + 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#92400e">${e(svgClip(node.label, 22))}</text>`)
      // Right exception branch
      parts.push(`<line x1="${spineX + dw}" y1="${cy}" x2="${failX - 6}" y2="${cy}" stroke="${pal.danger}" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#bf-err)"/>`)
      parts.push(`<rect x="${spineX + dw + 34}" y="${cy - 15}" width="64" height="14" rx="4" fill="#fee2e2"/>`)
      parts.push(`<text x="${spineX + dw + 66}" y="${cy - 5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#b91c1c">${t('否 / 异常', 'No / Error')}</text>`)
      parts.push(`<rect x="${failX}" y="${node.y + 1}" width="${failW}" height="${node.h - 2}" rx="8" fill="#fef2f2" stroke="${pal.danger}" stroke-width="1.2" stroke-dasharray="5 3"/>`)
      parts.push(`<text x="${failX + 12}" y="${node.y + 20}" font-size="10.5" font-weight="700" fill="#991b1b">⚠ ${e(svgClip(node.failTitle || t('异常拦截', 'Exception Caught'), 28))}</text>`)
      parts.push(`<text x="${failX + 12}" y="${node.y + 38}" font-size="9.5" fill="#7f1d1d">${e(svgClip(node.failDetail || t('保持幂等并安全回滚', 'Safe idempotent rollback'), 36))}</text>`)
    }
    // Down arrow to next spine node
    if (idx + 1 < positions.length) {
      const next = positions[idx + 1]
      parts.push(`<line x1="${spineX}" y1="${node.y + node.h}" x2="${spineX}" y2="${next.y - 4}" stroke="#475569" stroke-width="1.6" marker-end="url(#bf-arrow)"/>`)
      if (node.kind === 'decision') {
        parts.push(`<rect x="${spineX + 8}" y="${node.y + node.h + 4}" width="38" height="14" rx="4" fill="#dcfce7"/>`)
        parts.push(`<text x="${spineX + 27}" y="${node.y + node.h + 14}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#166534">${t('是 ✓', 'Yes ✓')}</text>`)
      }
    }
  })

  // Bottom State Machine Ribbon
  if (sms.length) {
    parts.push(`<rect x="20" y="${smTop}" width="${totalW - 40}" height="${smH}" rx="8" fill="#ffffff" stroke="#dce3ee" stroke-width="1"/>`)
    parts.push(`<text x="34" y="${smTop + 20}" font-size="11" font-weight="700" fill="#182230">${t('核心实体状态机流转（合法迁移 & 非法拦截）', 'Core Entity State Machines (Valid Transitions & Guards)')}</text>`)
    sms.forEach((sm, i) => {
      const ry = smTop + 32 + i * 32
      parts.push(`<text x="34" y="${ry + 14}" font-size="10" font-weight="600" fill="#334155">${e(svgClip(sm.entity, 14))}</text>`)
      let sx = 165
      const stList = (sm.states ?? []).slice(0, 5)
      stList.forEach((st, j) => {
        const sw = Math.max(66, Math.min(118, String(st).length * 7.2 + 16))
        const fill = /PAID|SOLD|ON_SALE|DONE|PASS/i.test(st) ? '#dcfce7' : /LOCK|PEND/i.test(st) ? '#fef3c7' : /CANCEL|REFUND|FAIL|OFF/i.test(st) ? '#fee2e2' : '#eff6ff'
        const stroke = /PAID|SOLD|ON_SALE|DONE|PASS/i.test(st) ? '#16a34a' : /LOCK|PEND/i.test(st) ? '#d97706' : /CANCEL|REFUND|FAIL|OFF/i.test(st) ? '#dc2626' : '#3b82f6'
        parts.push(`<rect x="${sx}" y="${ry}" width="${sw}" height="20" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`)
        parts.push(`<text x="${sx + sw / 2}" y="${ry + 13.5}" text-anchor="middle" font-size="9" font-weight="600" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="#1e293b">${e(svgClip(st, 15))}</text>`)
        sx += sw
        if (j + 1 < stList.length) {
          parts.push(`<text x="${sx + 8}" y="${ry + 14}" text-anchor="middle" font-size="10" fill="#64748b">→</text>`)
          sx += 16
        }
      })
      if (sm.illegalRules?.length) {
        parts.push(`<text x="${totalW - 34}" y="${ry + 14}" text-anchor="end" font-size="9" fill="#b91c1c">${t(`⛔ 拦截 ${sm.illegalRules.length} 项非法迁移`, `⛔ ${sm.illegalRules.length} invalid transitions blocked`)}</text>`)
      }
    })
  }

  return `<svg class="prd-svg" viewBox="0 0 ${totalW} ${totalH}" role="img" aria-label="${t('业务与异常流程图', 'Business & Exception Flow Diagram')}">${parts.join('')}</svg>`
}

function renderDddContextMapHtml(dm) {
  if (!dm || typeof dm !== 'object') return ''
  const bcs = Array.isArray(dm.boundedContexts) ? dm.boundedContexts : []
  const flows = Array.isArray(dm.eventFlows) ? dm.eventFlows : []
  const rels = Array.isArray(dm.contextMap) ? dm.contextMap : []
  const subLabel = s => s === 'core' ? t('🔥 核心域 Core', '🔥 Core Domain') : s === 'supporting' ? t('🧩 支撑域 Supporting', '🧩 Supporting') : t('⚙️ 通用域 Generic', '⚙️ Generic')
  const bcCards = bcs.map(bc => {
    const subCls = bc.subdomain === 'core' ? 'is-core' : bc.subdomain === 'supporting' ? 'is-supporting' : 'is-generic'
    const aggs = (bc.aggregates ?? []).map(a => `<span class="ddd-chip">${e(a)}</span>`).join('')
    const invs = (bc.invariants ?? []).slice(0, 3).map(inv => `<li>${e(inv)}</li>`).join('')
    const pubs = (bc.publishes ?? []).length ? `<div class="ddd-events">${t('发布事件：', 'Events: ')}${bc.publishes.map(ev => `<code>${e(ev)}</code>`).join(' ')}</div>` : ''
    return `<article class="ddd-bc ${subCls}">
      <div class="ddd-bc-head"><strong>${e(bc.id || '')} ${e(bc.name)}</strong><span class="ddd-sub">${subLabel(bc.subdomain)}</span></div>
      <p class="ddd-bc-resp">${e(bc.responsibility || '')}</p>
      ${aggs ? `<div class="ddd-chips"><span class="ddd-label">${t('聚合根', 'Aggregates')}</span>${aggs}</div>` : ''}
      ${invs ? `<ul class="ddd-invs">${invs}</ul>` : ''}
      ${pubs}
    </article>`
  }).join('')
  const relList = rels.length
    ? `<div class="ddd-subhead">${t('上下文集成边界（严禁跨上下文直查底表）', 'Context Integration Boundaries (No Direct Cross-DB Reads)')}</div><div class="ddd-rels">${rels.map(r => `<div class="ddd-rel"><b>${e(r.upstream)}</b> <span class="ddd-arrow">→ ${e(r.pattern || t('领域事件', 'Domain Event'))} →</span> <b>${e(r.downstream)}</b><small>${e(r.contract || '')}</small></div>`).join('')}</div>`
    : ''
  const flowList = flows.length
    ? `<div class="ddd-subhead">${t('轻量事件风暴主链（Command → Aggregate → Event → Policy）', 'Event Storming Spine (Command -> Aggregate -> Event -> Policy)')}</div><div class="ddd-flows">${flows.map(f => `<div class="ddd-flow">
        <div class="ddd-flow-title">${e(f.name)}</div>
        <div class="ddd-flow-chain">
          <span class="ddd-node is-actor">${e(f.actor)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-cmd">${e(f.command)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-agg">${e(f.aggregate)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-evt">${e(f.event)}</span><span class="ddd-arrow">→</span>
          <span class="ddd-node is-pol">${e(f.policy)}</span>
        </div>
      </div>`).join('')}</div>`
    : ''
  return `<div class="ddd-board"><div class="ddd-grid">${bcCards}</div>${relList}${flowList}</div>`
}

function renderPrdQualityBanner(quality) {
  if (!quality) return ''
  const gradeCls = quality.grade === 'A' ? 'is-a' : quality.grade === 'B' ? 'is-b' : 'is-c'
  const dimsHtml = (quality.dimensions ?? []).map(d =>
    `<span class="prd-qdim is-${e(d.status)}" title="${e((d.gaps ?? []).join('; ') || t('已达标', 'Passed'))}">${e(d.label)} <b>${d.score}/${d.max}</b></span>`
  ).join('')
  const gapsHtml = (quality.topGaps ?? []).length
    ? `<div class="prd-q-gaps">${quality.topGaps.map(g => `<span>⚠️ ${e(g)}</span>`).join('')}</div>`
    : `<div class="prd-q-gaps is-clean"><span>${t('✅ 6 维确定性 PRD 体检全达标，可直接进入 Gate 1 拍板与研发契约锁定', '✅ All 6 PRD rubric dimensions passed — ready for Gate 1 confirmation')}</span></div>`
  return `<section class="prd-quality-bar">
    <div class="prd-quality-top">
      <div class="prd-score-pill ${gradeCls}"><strong>${quality.totalScore}</strong><small>/100 · Grade ${e(quality.grade)}</small></div>
      <div class="prd-qdim-list">${dimsHtml}</div>
    </div>
    ${gapsHtml}
  </section>`
}

function renderPrdTraceabilityHtml(trace) {
  if (!trace || !Array.isArray(trace.rows)) return empty(t('当前 PRD 尚未建立战略 DDD 限界上下文，暂无法生成端到端可追溯矩阵。', 'No strategic DDD bounded contexts defined yet for traceability matrix.'))
  const rowsHtml = trace.rows.map(r => {
    const subTag = r.subdomain === 'core' ? `<span class="ddd-sub is-core-sub">${t('🔥 核心域', '🔥 Core')}</span>` : r.subdomain === 'supporting' ? `<span class="ddd-sub">${t('🧩 支撑域', '🧩 Supporting')}</span>` : `<span class="ddd-sub">${t('⚙️ 通用域', '⚙️ Generic')}</span>`
    return `<tr>
      <td><b>${e(r.contextId)} ${e(r.contextName)}</b><div>${subTag}</div></td>
      <td>${(r.aggregates ?? []).map(a => `<span class="ddd-chip">${e(a)}</span>`).join(' ') || '-'}</td>
      <td>${(r.eventFlows ?? []).map(fl => `<div>${e(fl)}</div>`).join('') || '<span class="trace-mut">-</span>'}</td>
      <td>${(r.featureIds ?? []).map(fid => `<code>${e(fid)}</code>`).join(' ') || `<span class="trace-warn">${t('无条款', 'None')}</span>`}</td>
      <td>${(r.milestones ?? []).map(m => `<div>${e(m)}</div>`).join('') || '<span class="trace-mut">-</span>'}</td>
      <td>${(r.triggers ?? []).map(tr => `<div>${e(tr)}</div>`).join('') || '<span class="trace-mut">-</span>'}</td>
    </tr>`
  }).join('')
  const orphanHtml = (trace.orphanFeatures ?? []).length
    ? `<div class="trace-orphans"><b>${t(`⚠️ 发现 ${trace.orphanFeatures.length} 条孤岛需求未闭环：`, `⚠️ ${trace.orphanFeatures.length} unlinked orphan requirement(s):`)}</b>${trace.orphanFeatures.map(o => `<span><code>${e(o.id)}</code> ${e(o.title)} (${e(o.reason)})</span>`).join(' ')}</div>`
    : `<div class="trace-ok">${t(`✅ 端到端需求可追溯覆盖率 <b>${trace.coveragePercent}%</b>（0 条孤岛条款，可直接用于研发拆分与未来 AGI 最小爆炸半径自动演化）`, `✅ End-to-end requirement traceability coverage: <b>${trace.coveragePercent}%</b> (0 orphan clauses)`)}</div>`
  return `<div class="trace-wrap">${orphanHtml}<table class="trace-table"><thead><tr><th>${t('限界上下文', 'Bounded Context')}</th><th>${t('聚合根', 'Aggregates')}</th><th>${t('事件风暴主链', 'Event Storming')}</th><th>${t('EARS 条款', 'EARS Clauses')}</th><th>${t('映射里程碑', 'Milestones')}</th><th>${t('AGI 演化触发器', 'Evolution Triggers')}</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
}

function renderPrdInteractiveChoices(prop, spec) {
  if (!prop || !spec || typeof spec !== 'object') return ''
  const qs = Array.isArray(spec.clarifications) ? spec.clarifications.filter(q => q && Array.isArray(q.options) && q.options.length) : []
  const steps = Array.isArray(spec.analysisProcess) ? spec.analysisProcess : []
  const assumptions = Array.isArray(spec.businessContext?.assumptions) ? spec.businessContext.assumptions : []
  if (!qs.length && !steps.length && !assumptions.length) return ''
  const stepsHtml = steps.length
    ? `<div class="prd-steps-strip">${steps.map(st => `<div class="prd-step-card"><strong>${e(st.step)}</strong><small><b>${t('依据：', 'Facts: ')}</b>${e(st.inputFacts)}</small><small><b>${t('推演：', 'Reasoning: ')}</b>${e(st.reasoning)}</small><div class="prd-step-concl">→ ${e(st.conclusion)}${st.decisionRef ? ` <code>${e(st.decisionRef)}</code>` : ''}</div></div>`).join('')}</div>`
    : ''
  const assumpHtml = assumptions.length
    ? `<div class="prd-assump-box">
        <div class="prd-assump-head"><strong>${t('🔍 待核实业务假设逐条澄清与修正（勾选确认或直接改写口径）', '🔍 Unverified Assumptions — Confirm or Edit Inline')}</strong></div>
        <div class="prd-assump-list">
          ${assumptions.map((raw, idx) => {
            const isVerified = /^\[(?:已确认|已修正|Confirmed|Verified)\]/i.test(String(raw).trim())
            const cleanText = String(raw).replace(/^\[(?:待核实|已确认|已修正|Verify|Confirmed|Verified)\]\s*/i, '').trim()
            return `<div class="prd-assump-row">
              <label class="prd-assump-check"><input type="checkbox" name="assumpOk:${idx}"${isVerified ? ' checked' : ''}><span>${t('属实', 'Confirmed')}</span></label>
              <input type="text" class="prd-assump-input" name="assumpText:${idx}" value="${e(cleanText)}">
            </div>`
          }).join('')}
        </div>
      </div>`
    : ''
  const qsHtml = (qs.length || assumptions.length)
    ? `<form class="prd-choices-form" data-submit="savePrdChoices" data-proposal-id="${e(prop.id)}">
        <div class="prd-choices-head">
          <div><strong>${t('⚡ 关键推演拍板（可直接选择，保存后自动同步 PRD 与 Gate 2 规模定标）', '⚡ Key Trade-offs & Decisions (syncs PRD & Gate 2 Architecture profile)')}</strong></div>
          <div class="row">
            <button type="submit" class="secondary" data-revise-mode="save">${t('💾 保存选择与假设', '💾 Save Decisions')}</button>
            <button type="submit" class="sm-primary" data-revise-mode="revise">${t('↻ 按最新澄清定向更新 PRD', '↻ Update PRD with Decisions')}</button>
          </div>
        </div>
        ${qs.length ? `<div class="prd-choices-grid">
          ${qs.map(q => {
            const picked = q.answer || q.recommended || q.options[0]?.value || ''
            const kindBadge = q.kind === 'scale' || /scale|使用量|规模|qps/i.test(`${q.id} ${q.question}`) ? `<span class="prd-q-badge is-scale">${t('联动架构规模', 'Drives Arch Scale')}</span>`
              : q.kind === 'deploy' || /部署|私有化|deploy/i.test(q.question) ? `<span class="prd-q-badge is-scale">${t('联动部署形态', 'Drives Deploy Mode')}</span>`
                : q.answer ? `<span class="prd-q-badge is-picked">${t('已拍板', 'Decided')}</span>` : `<span class="prd-q-badge">${t('待选择', 'Pending')}</span>`
            return `<fieldset class="prd-q-box">
              <legend>${e(q.id)} · ${e(q.question)} ${kindBadge}</legend>
              <div class="prd-opt-list">
                ${q.options.map(opt => {
                  const isChecked = opt.value === picked
                  const isRec = opt.value === q.recommended
                  return `<label class="prd-opt${isChecked ? ' is-selected' : ''}">
                    <input type="radio" name="ans:${e(q.id)}" value="${e(opt.value)}"${isChecked ? ' checked' : ''}>
                    <span><b>${e(opt.label)}${isRec ? ` <em class="prd-rec">${t('推荐', 'Recommended')}</em>` : ''}</b>${opt.impact ? `<small>${e(opt.impact)}</small>` : ''}</span>
                  </label>`
                }).join('')}
              </div>
            </fieldset>`
          }).join('')}
        </div>` : ''}
        ${assumpHtml}
        <p class="form-error" aria-live="polite"></p>
      </form>`
    : ''
  return `<section class="prd-analysis-panel">
    <div class="prd-analysis-title"><strong>${t('🧭 分析推演过程与可交互澄清拍板', '🧭 Analysis Reasoning & Interactive Decisions')}</strong><small>${t('透明呈现推导逻辑；点选预计使用量/部署形态或修正业务假设后可即时同步或定向更新 PRD', 'Inspect derivation logic and adjust scale, deployment, or assumptions inline')}</small></div>
    ${stepsHtml}
    ${qsHtml}
  </section>`
}

function classifyFlowLane(stepText, defaultActor) {
  const s = String(stepText || '')
  if (/系统|混合检索|索引|埋点|门禁|生成|识别|触发|校验|切分|队列|降级|rag|index|gate/i.test(s)) return { cls: 'is-sys', label: t('🤖 系统/AI', '🤖 System / AI') }
  if (/坐席|客服|Copilot|领取|接管|工单|agent desk/i.test(s)) return { cls: 'is-agent', label: t('🎧 坐席', '🎧 Support Agent') }
  if (/运营|质检|管理员|上传|发布|标注|过期|admin|ops/i.test(s)) return { cls: 'is-ops', label: t('🛠️ 运营/质检', '🛠️ Ops / QA') }
  if (/客户|用户|输入|点击|查看|提问|评价|离开|user|customer/i.test(s)) return { cls: 'is-user', label: t('👤 客户', '👤 Customer') }
  const a = String(defaultActor || '')
  if (/坐席|agent/i.test(a)) return { cls: 'is-agent', label: `🎧 ${a}` }
  if (/运营|质检|管理|ops|admin/i.test(a)) return { cls: 'is-ops', label: `🛠️ ${a}` }
  return { cls: 'is-user', label: `👤 ${a || t('用户', 'User')}` }
}

function renderInlineJourneyFlowHtml(data, opts = {}) {
  if (!data || !Array.isArray(data.steps) || !data.steps.length) return ''
  const stepsHtml = data.steps.map((st, idx) => {
    const lane = classifyFlowLane(st, data.actor)
    const isDecision = /低置信|高危|拒答|转人工|门禁|失败|超时|三键|是否|confidence|escalat|gate|fail/i.test(String(st))
    return `<div class="flow-node ${lane.cls}${isDecision ? ' is-branch' : ''}">
      <div class="flow-node-top"><span class="flow-idx">${idx + 1}</span><span class="flow-lane">${e(lane.label)}</span>${isDecision ? `<span class="flow-dec-tag">${t('判定/分叉', 'Decision')}</span>` : ''}</div>
      <div class="flow-node-body">${e(st)}</div>
    </div>${idx + 1 < data.steps.length ? '<div class="flow-arrow" aria-hidden="true">→</div>' : ''}`
  }).join('')
  const branches = Array.isArray(data.branches) ? data.branches : []
  const branchHtml = branches.length
    ? `<div class="flow-branches">${branches.map(b => `<div class="flow-branch-pill"><b>${t('⚡ 异常/分叉：', '⚡ Edge / Fallback: ')}${e(b.when)}</b><span>↳ ${e(b.then)}</span></div>`).join('')}</div>`
    : ''
  if (opts.collapsible) {
    const openAttr = opts.open ? ' open' : ''
    const accAttr = opts.journeyAccId ? ` data-journey-acc="${opts.journeyAccId}"` : ''
    return `<details class="flow-acc"${accAttr}${openAttr}>
      <summary><strong>🔀 ${e(data.name || t('核心业务流程', 'Core Journey'))}</strong><span class="flow-acc-meta">${t('主角色：', 'Actor: ')}${e(data.actor || t('用户', 'User'))} · ${data.steps.length} ${t('步', 'steps')}${branches.length ? ` · ${branches.length} ${t('项异常分叉', 'branches')}` : ''}</span></summary>
      <div class="flow-acc-body"><div class="flow-track">${stepsHtml}</div>${branchHtml}</div>
    </details>`
  }
  return `<div class="prd-inline-flow">
    <div class="prd-inline-flow-head"><strong>🔀 ${e(data.name || t('核心业务流程', 'Core Journey'))}</strong><span>${t('主角色：', 'Actor: ')}${e(data.actor || t('用户', 'User'))} · ${data.steps.length} ${t('步', 'steps')}</span></div>
    <div class="flow-track">${stepsHtml}</div>
    ${branchHtml}
  </div>`
}

function renderInlineScreenFlowHtml(data) {
  const screens = Array.isArray(data?.screens) ? data.screens : []
  if (!screens.length) return ''
  const cards = screens.map((sc, idx) => {
    const acts = (sc.keyActions ?? []).slice(0, 4).map(a => `<span class="sf-cta">${e(a)}</span>`).join('')
    const sts = (sc.states ?? []).slice(0, 4).map(s => `<span class="sf-state">${e(s)}</span>`).join('')
    let jumpLabel = t('流转协同', 'Navigate')
    if (idx === 0 && screens.length > 1) jumpLabel = (sc.keyActions ?? []).find(a => /转人工|提交|进入|escalate|submit/i.test(a)) || t('事件驱动跳转', 'Event Transition')
    else if (/知识|knowledge/i.test(sc.route + sc.title)) jumpLabel = t('发布送审 / 生效', 'Publish / Eval')
    else if (/评测|eval/i.test(sc.route + sc.title)) jumpLabel = t('放行生效', 'Release Gate')
    return `<div class="sf-card">
      <div class="sf-head"><span class="sf-route">${e(sc.route)}</span><span class="sf-actor">${e(sc.actor)}</span></div>
      <strong class="sf-title">${e(sc.title)}</strong>
      ${acts ? `<div class="sf-row"><small>${t('主操作：', 'Actions:')}</small><div class="sf-chips">${acts}</div></div>` : ''}
      ${sts ? `<div class="sf-row"><small>${t('页面态：', 'States:')}</small><div class="sf-chips">${sts}</div></div>` : ''}
    </div>${idx + 1 < screens.length ? `<div class="sf-link"><span>${e(jumpLabel)}</span><b>→</b></div>` : ''}`
  }).join('')
  return `<div class="prd-inline-flow">
    <div class="prd-inline-flow-head"><strong>${t('🖼 页面跳转与交互流转全景（Screen Flow）', '🖼 Screen Flow & Navigation Overview')}</strong><span>${t(`${screens.length} 个核心页面 · 覆盖入口、主 CTA 与多态切换`, `${screens.length} core screens · entry points, CTAs & UI states`)}</span></div>
    <div class="sf-track">${cards}</div>
  </div>`
}

function renderInlineStateMachineHtml(sm) {
  if (!sm || !Array.isArray(sm.states) || !sm.states.length) return ''
  const stateCls = st => /resolved|closed|active|done|pass|published/i.test(st) ? 'is-ok' : /queue|index|upload|pending|claim|progress|assign/i.test(st) ? 'is-mid' : /fail|abort|expire|reject|cancel|error|reopen/i.test(st) ? 'is-bad' : 'is-start'
  const chain = sm.states.map((st, idx) => `<span class="sm-pill ${stateCls(st)}">${e(st)}</span>${idx + 1 < sm.states.length ? '<span class="sm-arr">→</span>' : ''}`).join('')
  const guards = (sm.illegalRules ?? []).length
    ? `<div class="sm-guards">${sm.illegalRules.map(r => `<span class="sm-guard">⛔ ${e(r)}</span>`).join('')}</div>`
    : ''
  return `<div class="prd-inline-flow is-state">
    <div class="prd-inline-flow-head"><strong>🔄 ${t('状态机：', 'State Machine: ')}${e(sm.entity || 'Entity')}</strong><span>${t(`${sm.states.length} 个状态 · ${(sm.transitions ?? []).length} 条合法迁移`, `${sm.states.length} states · ${(sm.transitions ?? []).length} valid transitions`)}</span></div>
    <div class="sm-chain">${chain}</div>
    ${guards}
  </div>`
}

function synthesizeMasterFlow(spec) {
  if (spec?.masterFlow?.lanes?.length >= 2 && spec?.masterFlow?.nodes?.length >= 3 && spec?.masterFlow?.edges?.length >= 2) {
    return spec.masterFlow
  }
  const journeys = Array.isArray(spec?.journeys) ? spec.journeys : []
  const edges = Array.isArray(spec?.edgeCases) ? spec.edgeCases : []
  const findJIdx = (rx, exclude = []) => {
    const i = journeys.findIndex((j, idx) => !exclude.includes(idx + 1) && rx.test(`${j.name || ''} ${j.actor || ''}`))
    if (i >= 0) return i + 1
    const i2 = journeys.findIndex((j, idx) => !exclude.includes(idx + 1) && rx.test(`${j.name || ''} ${j.actor || ''} ${(j.steps ?? []).join(' ')}`))
    return i2 >= 0 ? i2 + 1 : 0
  }
  const jMain = findJIdx(/问答|主链|闭环|下单|购票|咨询|q&a|happy|core/i) || (journeys.length ? 1 : 0)
  const jEsc = findJIdx(/转人工|拒答|高危|兜底|异常|升级|escalat|handoff|fallback/i, [jMain]) || (journeys.length >= 2 ? 2 : jMain)
  const jOps = findJIdx(/运营|知识|冷启动|导入|发布|后台|配置|评测|knowledge|ops|eval/i, [jMain, jEsc]) || (journeys.length >= 3 ? 3 : 0)
  const jAgent = findJIdx(/坐席|接管|Copilot|人工处理|客服处理|审批|审核|workbench|copilot/i, [jMain, jEsc, jOps]) || (journeys.length >= 4 ? 4 : 0)

  const hasSupportPattern = Boolean(
    journeys.some(j => /客服|问答|转人工|坐席|RAG|知识库|Copilot|support|handoff/i.test(`${j.name} ${(j.steps ?? []).join(' ')}`))
    || /客服|RAG|转人工|support copilot/i.test(String(spec?.description ?? '')),
  )

  if (hasSupportPattern) {
    const hasMeter = /计费|埋点|自动解决|meter|resolve/i.test(JSON.stringify(spec?.features ?? '') + JSON.stringify(journeys))
    const lowConfEdge = edges.find(ec => /低置信|高危|拒答|空态|confidence|risk/i.test(ec.scenario))
    return {
      title: t('产品端到端泳道总流程（在线问答主链 · 异常转人工分支 · 知识供给与评测回流）', 'End-to-End Product Swimlane Flow (Happy Path · Handoff · Knowledge & Eval Loop)'),
      lanes: [
        { id: 'user', name: t('客户触点', 'Customer Portal'), role: 'user' },
        { id: 'ai', name: t('AI 路由引擎', 'AI Routing Engine'), role: 'ai' },
        { id: 'agent', name: t('坐席协同', 'Agent Copilot'), role: 'agent' },
        { id: 'ops', name: t('运营治理', 'Ops & Eval'), role: 'ops' },
      ],
      nodes: [
        { id: 'u1', lane: 'user', col: 0, kind: 'start', label: t('客户发起咨询', 'Ask Question'), sub: t('Web / 企微入口', 'Web Widget'), journeyIndex: jMain || 1 },
        { id: 'a1', lane: 'ai', col: 1, kind: 'action', label: t('租户隔离混合检索', 'Tenant Hybrid RAG'), sub: t('向量 + BM25 + 缓存', 'Vector + BM25 + Cache'), journeyIndex: jMain || 1 },
        { id: 'a2', lane: 'ai', col: 2, kind: 'decision', label: t('高置信且非高危?', 'High Conf & Safe?'), sub: lowConfEdge ? t('置信 ≥ 0.60', 'Conf >= 0.60') : t('硬门控判定', 'Policy Gate'), journeyIndex: jEsc || 2 },
        { id: 'u2', lane: 'user', col: 3, kind: 'action', label: t('带引用 AI 直答', 'Cited AI Reply'), sub: t('显式标识 + 原文出处', 'Badges + Source Snippets'), journeyIndex: jMain || 1 },
        { id: 'a3', lane: 'ai', col: 4, kind: 'end', label: hasMeter ? t('闭环与解决埋点', 'Resolved + Metered') : t('自动解决闭环', 'Auto-Resolved'), sub: t('无人工干预幂等记录', 'Idempotent resolution'), journeyIndex: jMain || 1 },
        { id: 'g1', lane: 'agent', col: 2, kind: 'handoff', label: t('生成交接包入队', 'Queue Handoff Bundle'), sub: t('5 级不可拦截 + SLA', 'Priority + SLA queue'), journeyIndex: jEsc || 2 },
        { id: 'g2', lane: 'agent', col: 3, kind: 'action', label: t('坐席接管 Copilot', 'Agent Takeover'), sub: t('采纳 / 改写 / 弃用草稿', 'Use / Edit / Drop Draft'), journeyIndex: jAgent || jEsc || 2 },
        { id: 'g3', lane: 'agent', col: 4, kind: 'end', label: t('人工解决 / 升工单', 'Resolve / Escalate'), sub: t('工单留痕与 SLA 闭环', 'Ticket audit & SLA'), journeyIndex: jAgent || jEsc || 2 },
        { id: 'o1', lane: 'ops', col: 1, kind: 'action', label: t('知识冷启动发布', 'Publish Knowledge'), sub: t('文档/URL 导入 + 索引', 'Docs / URL + Index'), journeyIndex: jOps || 3 },
        { id: 'o2', lane: 'ops', col: 4, kind: 'action', label: t('评测门禁与回流', 'Eval Gate & Loop'), sub: t('红线拦截 + 金标集迭代', 'Guardrails + Golden Set'), journeyIndex: jOps || 3 },
      ],
      edges: [
        { from: 'u1', to: 'a1', label: t('提问', 'Query'), kind: 'main' },
        { from: 'a1', to: 'a2', kind: 'main' },
        { from: 'a2', to: 'u2', label: t('高置信 ≥0.60', 'Conf >=0.60'), kind: 'main' },
        { from: 'u2', to: 'a3', label: t('确认解决', 'Solved'), kind: 'main' },
        { from: 'a2', to: 'g1', label: t('低置信 / 高危', 'Low Conf / Risk'), kind: 'fallback' },
        { from: 'g1', to: 'g2', label: t('领取', 'Claim'), kind: 'branch' },
        { from: 'g2', to: 'g3', kind: 'branch' },
        { from: 'o1', to: 'a1', label: t('知识供给', 'Knowledge'), kind: 'feedback' },
        { from: 'g3', to: 'o2', label: t('坏例回流', 'Badcases'), kind: 'feedback' },
        { from: 'o2', to: 'o1', label: t('评测放行更新', 'Gate Pass'), kind: 'feedback' },
      ],
    }
  }

  // Generic multi-lane synthesizer for any other product domain
  const mainJ = journeys[0] ?? { name: t('核心业务主链路', 'Core Flow'), actor: t('用户', 'User'), steps: [t('发起请求', 'Submit Request'), t('核心处理', 'Core Processing'), t('完成闭环', 'Complete')] }
  const secJ = journeys[1]
  const opsJ = journeys.find((j, idx) => idx > 0 && /运营|管理|后台|审核|配置|ops|admin/i.test(`${j.name} ${j.actor}`))
  const lanes = [
    { id: 'user', name: mainJ.actor || t('用户触点', 'User Portal'), role: 'user' },
    { id: 'sys', name: t('核心系统引擎', 'Core Engine'), role: 'ai' },
    ...(opsJ ? [{ id: 'ops', name: opsJ.actor || t('运营管理', 'Ops Admin'), role: 'ops' }] : []),
  ]
  const s0 = String(mainJ.steps[0] ?? t('发起核心操作', 'Initiate Action')).slice(0, 14)
  const sMid = String(mainJ.steps[Math.floor(mainJ.steps.length / 2)] ?? t('业务规则校验', 'Validate Rules')).slice(0, 14)
  const sEnd = String(mainJ.steps[mainJ.steps.length - 1] ?? t('完成交付闭环', 'Complete Flow')).slice(0, 14)
  const nodes = [
    { id: 'n1', lane: 'user', col: 0, kind: 'start', label: s0, sub: mainJ.name.slice(0, 18), journeyIndex: 1 },
    { id: 'n2', lane: 'sys', col: 1, kind: 'action', label: sMid, sub: t('核心聚合校验', 'Core Aggregate Check'), journeyIndex: 1 },
    { id: 'n3', lane: 'sys', col: 2, kind: 'decision', label: t('校验与门控通过?', 'Checks & Gate Pass?'), sub: edges[0]?.scenario?.slice(0, 14) || t('异常边界判定', 'Edge Case Check'), journeyIndex: secJ ? 2 : 1 },
    { id: 'n4', lane: 'user', col: 3, kind: 'end', label: sEnd, sub: t('主路径闭环', 'Happy Path End'), journeyIndex: 1 },
  ]
  const outEdges = [
    { from: 'n1', to: 'n2', kind: 'main' },
    { from: 'n2', to: 'n3', kind: 'main' },
    { from: 'n3', to: 'n4', label: t('通过', 'Pass'), kind: 'main' },
  ]
  if (opsJ) {
    const opsIdx = journeys.indexOf(opsJ) + 1
    nodes.push({ id: 'o1', lane: 'ops', col: 1, kind: 'action', label: opsJ.name.slice(0, 14), sub: String(opsJ.steps[0] ?? '').slice(0, 16), journeyIndex: opsIdx })
    nodes.push({ id: 'o2', lane: 'ops', col: 2, kind: 'handoff', label: edges[0]?.scenario?.slice(0, 14) || t('异常人工兜底', 'Manual Fallback'), sub: edges[0]?.handling?.slice(0, 18) || t('降级与审计留痕', 'Audit & Recover'), journeyIndex: secJ ? 2 : opsIdx })
    outEdges.push({ from: 'o1', to: 'n2', label: t('数据/规则供给', 'Rules & Data'), kind: 'feedback' })
    outEdges.push({ from: 'n3', to: 'o2', label: t('异常分支', 'Exception'), kind: 'fallback' })
  }
  return { title: t('产品端到端泳道总流程', 'End-to-End Product Swimlane Flow'), lanes, nodes, edges: outEdges }
}

function renderMasterFlowSvg(spec) {
  const mf = synthesizeMasterFlow(spec)
  const lanes = mf.lanes ?? []
  const nodes = mf.nodes ?? []
  const edges = mf.edges ?? []
  if (!lanes.length || !nodes.length) return ''

  const W = 1120
  const leftW = 114
  const padTop = 14
  const padRight = 18
  const laneH = 92
  const laneGap = 8
  const legendH = 34
  const totalH = padTop + lanes.length * laneH + (lanes.length - 1) * laneGap + legendH + 10
  const maxCol = Math.max(4, ...nodes.map(n => Number(n.col ?? 0)))
  const numCols = maxCol + 1
  const usableW = W - leftW - padRight - 16
  const colStep = usableW / numCols

  const laneStyle = role => {
    if (role === 'user') return { bg: '#f8fbff', bar: '#2563eb', text: '#1d4ed8', badge: '#dbeafe' }
    if (role === 'ai' || role === 'system') return { bg: '#f3fbf9', bar: '#0d9488', text: '#0f766e', badge: '#ccfbf1' }
    if (role === 'agent') return { bg: '#fffdf5', bar: '#d97706', text: '#b45309', badge: '#fef3c7' }
    return { bg: '#f8fafc', bar: '#475569', text: '#334155', badge: '#e2e8f0' }
  }

  const laneIndex = new Map(lanes.map((l, idx) => [l.id, idx]))
  const pos = new Map()
  for (const n of nodes) {
    const li = laneIndex.get(n.lane) ?? 0
    const cx = leftW + 10 + (Number(n.col ?? 0) + 0.5) * colStep
    const cy = padTop + li * (laneH + laneGap) + laneH / 2
    const isDec = n.kind === 'decision'
    const isEnd = n.kind === 'start' || n.kind === 'end'
    const nw = isDec ? 156 : isEnd ? 150 : 162
    const nh = isDec ? 62 : isEnd ? 52 : 58
    pos.set(n.id, { cx, cy, nw, nh, li, col: Number(n.col ?? 0), node: n })
  }

  const parts = []
  // Arrowhead markers
  parts.push(`<defs>
    <marker id="mf-arr-main" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#2563eb"/></marker>
    <marker id="mf-arr-branch" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#d97706"/></marker>
    <marker id="mf-arr-fallback" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#dc2626"/></marker>
    <marker id="mf-arr-feedback" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#64748b"/></marker>
  </defs>`)

  // Swimlane background strips + left role labels
  lanes.forEach((l, idx) => {
    const y = padTop + idx * (laneH + laneGap)
    const st = laneStyle(l.role)
    parts.push(`<rect x="8" y="${y}" width="${W - 16}" height="${laneH}" rx="9" fill="${st.bg}" stroke="#e2e8f0" stroke-width="1"/>`)
    parts.push(`<rect x="8" y="${y}" width="5" height="${laneH}" rx="2.5" fill="${st.bar}"/>`)
    parts.push(`<line x1="${leftW}" y1="${y}" x2="${leftW}" y2="${y + laneH}" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="3 3"/>`)
    parts.push(`<text x="${leftW / 2 + 4}" y="${y + laneH / 2 - 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${st.text}">${e(svgClip(l.name, 14))}</text>`)
    const roleTag = l.role === 'user' ? t('前台触点', 'Front-End') : l.role === 'ai' ? t('智能引擎', 'AI Engine') : l.role === 'agent' ? t('人工承接', 'Human Desk') : l.role === 'ops' ? t('治理闭环', 'Ops Loop') : t('系统域', 'System')
    parts.push(`<text x="${leftW / 2 + 4}" y="${y + laneH / 2 + 13}" text-anchor="middle" font-size="10" fill="#64748b">${roleTag}</text>`)
  })

  // Edges (drawn beneath nodes for crisp overlap-free junctions)
  for (const ed of edges) {
    const a = pos.get(ed.from)
    const b = pos.get(ed.to)
    if (!a || !b) continue
    const kind = ed.kind || 'main'
    const stroke = kind === 'fallback' ? '#dc2626' : kind === 'branch' ? '#d97706' : kind === 'feedback' ? '#64748b' : '#2563eb'
    const dash = kind === 'feedback' ? ' stroke-dasharray="5 4"' : ''
    const marker = `url(#mf-arr-${kind})`

    let d = ''
    let lx = (a.cx + b.cx) / 2
    let ly = (a.cy + b.cy) / 2
    if (a.li === b.li && b.col > a.col) {
      // Same lane, left -> right
      const x1 = a.cx + a.nw / 2
      const x2 = b.cx - b.nw / 2 - 2
      d = `M ${x1} ${a.cy} L ${x2} ${b.cy}`
      lx = (x1 + x2) / 2
      ly = a.cy - 11
    } else if (a.li === b.li && b.col < a.col) {
      // Same lane, right -> left (feedback loop along lower channel)
      const x1 = a.cx - a.nw / 2
      const x2 = b.cx + b.nw / 2 + 2
      d = `M ${x1} ${a.cy} L ${x2} ${b.cy}`
      lx = (x1 + x2) / 2
      ly = a.cy - 11
    } else if (a.col === b.col) {
      // Same column, vertical cross-lane
      const down = b.li > a.li
      const y1 = down ? a.cy + a.nh / 2 : a.cy - a.nh / 2
      const y2 = down ? b.cy - b.nh / 2 - 2 : b.cy + b.nh / 2 + 2
      d = `M ${a.cx} ${y1} L ${b.cx} ${y2}`
      lx = a.cx + 46
      ly = (y1 + y2) / 2
    } else {
      // Diagonal cross-lane: clean horizontal-vertical-horizontal elbow
      const goingRight = b.col > a.col
      const x1 = goingRight ? a.cx + a.nw / 2 : a.cx - a.nw / 2
      const x2 = goingRight ? b.cx - b.nw / 2 - 2 : b.cx + b.nw / 2 + 2
      const midX = (x1 + x2) / 2
      d = `M ${x1} ${a.cy} C ${midX} ${a.cy}, ${midX} ${b.cy}, ${x2} ${b.cy}`
      lx = midX
      ly = (a.cy + b.cy) / 2 - 4
    }
    parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${kind === 'feedback' ? 1.5 : 1.8}"${dash} marker-end="${marker}"/>`)
    if (ed.label) {
      const tw = Math.min(132, Math.max(46, ed.label.length * 10 + 18))
      parts.push(`<rect x="${lx - tw / 2}" y="${ly - 9}" width="${tw}" height="18" rx="9" fill="#ffffff" stroke="${stroke}" stroke-width="0.9"/>`)
      parts.push(`<text x="${lx}" y="${ly + 3.5}" text-anchor="middle" font-size="10" font-weight="600" fill="${stroke}">${e(svgClip(ed.label, 18))}</text>`)
    }
  }

  // Nodes (drawn on top, clickable to expand matching sub-journey accordion!)
  for (const [, p] of pos) {
    const n = p.node
    const l = lanes[p.li]
    const st = laneStyle(l?.role)
    const jAttr = n.journeyIndex ? ` class="mf-node is-clickable" data-open-journey="${n.journeyIndex}" role="button" tabindex="0" aria-label="${e(`F${n.journeyIndex} ${n.label}`)}"` : ' class="mf-node"'
    parts.push(`<g${jAttr}>`)
    if (n.kind === 'decision') {
      const rx = p.nw / 2
      const ry = p.nh / 2
      const pts = `${p.cx},${p.cy - ry} ${p.cx + rx},${p.cy} ${p.cx},${p.cy + ry} ${p.cx - rx},${p.cy}`
      parts.push(`<polygon points="${pts}" fill="#fffbeb" stroke="#d97706" stroke-width="1.8"/>`)
      parts.push(`<text x="${p.cx}" y="${p.cy - 2}" text-anchor="middle" font-size="11" font-weight="700" fill="#92400e">${e(svgClip(n.label, 18))}</text>`)
      if (n.sub) parts.push(`<text x="${p.cx}" y="${p.cy + 13}" text-anchor="middle" font-size="9.5" fill="#b45309">${e(svgClip(n.sub, 20))}</text>`)
    } else if (n.kind === 'start' || n.kind === 'end') {
      const fill = n.kind === 'end' ? '#ecfdf5' : '#eff6ff'
      const stroke = n.kind === 'end' ? '#16a34a' : '#2563eb'
      const ink = n.kind === 'end' ? '#166534' : '#1e40af'
      parts.push(`<rect x="${p.cx - p.nw / 2}" y="${p.cy - p.nh / 2}" width="${p.nw}" height="${p.nh}" rx="26" fill="${fill}" stroke="${stroke}" stroke-width="1.7"/>`)
      parts.push(`<text x="${p.cx}" y="${p.cy - (n.sub ? 3 : -4)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${ink}">${e(svgClip(n.label, 20))}</text>`)
      if (n.sub) parts.push(`<text x="${p.cx}" y="${p.cy + 13}" text-anchor="middle" font-size="9.5" fill="#475569">${e(svgClip(n.sub, 24))}</text>`)
    } else {
      const x = p.cx - p.nw / 2
      const y = p.cy - p.nh / 2
      const isHandoff = n.kind === 'handoff'
      const border = isHandoff ? '#d97706' : '#cbd5e1'
      const topBar = isHandoff ? '#d97706' : st.bar
      parts.push(`<rect x="${x}" y="${y}" width="${p.nw}" height="${p.nh}" rx="9" fill="#ffffff" stroke="${border}" stroke-width="1.4"/>`)
      parts.push(`<rect x="${x}" y="${y}" width="${p.nw}" height="4" rx="2" fill="${topBar}"/>`)
      parts.push(`<text x="${p.cx}" y="${p.cy - (n.sub ? 2 : -4)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f172a">${e(svgClip(n.label, 20))}</text>`)
      if (n.sub) parts.push(`<text x="${p.cx}" y="${p.cy + 14}" text-anchor="middle" font-size="9.5" fill="#64748b">${e(svgClip(n.sub, 24))}</text>`)
    }
    if (n.journeyIndex) {
      const bx = p.cx + p.nw / 2 - 22
      const by = p.cy - p.nh / 2 - 6
      parts.push(`<rect x="${bx}" y="${by}" width="26" height="14" rx="7" fill="#1e293b"/>`)
      parts.push(`<text x="${bx + 13}" y="${by + 10}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#ffffff">F${n.journeyIndex}</text>`)
    }
    parts.push('</g>')
  }

  // Bottom Legend Bar
  const ly = totalH - legendH + 8
  parts.push(`<line x1="18" y1="${ly + 10}" x2="44" y2="${ly + 10}" stroke="#2563eb" stroke-width="2" marker-end="url(#mf-arr-main)"/>`)
  parts.push(`<text x="52" y="${ly + 14}" font-size="10.5" fill="#475569">${t('主路径闭环', 'Main Path')}</text>`)
  parts.push(`<line x1="132" y1="${ly + 10}" x2="158" y2="${ly + 10}" stroke="#dc2626" stroke-width="2" marker-end="url(#mf-arr-fallback)"/>`)
  parts.push(`<text x="166" y="${ly + 14}" font-size="10.5" fill="#475569">${t('低置信/高危分叉', 'Fallback / Risk')}</text>`)
  parts.push(`<line x1="274" y1="${ly + 10}" x2="300" y2="${ly + 10}" stroke="#64748b" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#mf-arr-feedback)"/>`)
  parts.push(`<text x="308" y="${ly + 14}" font-size="10.5" fill="#475569">${t('知识供给 / 坏例回流', 'Knowledge / Eval Loop')}</text>`)
  parts.push(`<polygon points="434,${ly + 3} 446,${ly + 10} 434,${ly + 17} 422,${ly + 10}" fill="#fffbeb" stroke="#d97706" stroke-width="1.3"/>`)
  parts.push(`<text x="454" y="${ly + 14}" font-size="10.5" fill="#475569">${t('核心判定门控', 'Policy Gate')}</text>`)
  parts.push(`<text x="${W - 16}" y="${ly + 14}" text-anchor="end" font-size="10.5" font-weight="600" fill="#1d4ed8">${t('💡 点击任意节点（F1–F4）可直接展开下方对应子流程', '💡 Click any node (F1-F4) to expand its sub-flow below')}</text>`)

  return `<div class="master-flow-box">
    <div class="prd-inline-flow-head"><strong>🌐 ${e(mf.title || t('产品端到端泳道总流程', 'End-to-End Product Swimlane Flow'))}</strong><span>${t(`${lanes.length} 条角色泳道 · ${nodes.length} 个核心节点 · 点击节点展开子流程`, `${lanes.length} swimlanes · ${nodes.length} nodes · click node for sub-flow`)}</span></div>
    <svg class="master-flow-svg" viewBox="0 0 ${W} ${totalH}" role="img" aria-label="${t('产品端到端泳道总流程图', 'End-to-End Swimlane Diagram')}">${parts.join('')}</svg>
  </div>`
}

function renderAllFlowsBoardHtml(spec) {
  const journeys = Array.isArray(spec?.journeys) ? spec.journeys : []
  const edges = Array.isArray(spec?.edgeCases) ? spec.edgeCases : []
  const sms = Array.isArray(spec?.stateMachines) ? spec.stateMachines : []
  if (!journeys.length) return renderBusinessFlowSvg(spec)

  const masterHtml = renderMasterFlowSvg(spec)

  // Collapsible sub-journey accordions (compact by default — click node in Master Flow SVG or row below to expand!)
  const jHtml = journeys.map((j, idx) => {
    const matched = edges.filter(ec => {
      const kws = [j.name, j.actor, ...(j.steps ?? [])].join(' ')
      const sc = String(ec.scenario ?? '').slice(0, 6)
      return sc.length >= 2 && (kws.includes(sc) || /转人工|拒答|超时|失败|空态|越权|冷启动|escalat|timeout|fail/i.test(ec.scenario))
    }).slice(0, 2)
    return renderInlineJourneyFlowHtml({
      index: idx + 1,
      name: `F${idx + 1} · ${j.name}`,
      actor: j.actor,
      steps: j.steps ?? [],
      branches: matched.map(ec => ({ when: ec.scenario, then: ec.handling })),
    }, { collapsible: true, open: false, journeyAccId: idx + 1 })
  }).join('')

  const smHtml = sms.length
    ? `<details class="flow-acc">
        <summary><strong>${t(`🔄 领域状态机总览（${sms.map(s => e(s.entity)).join(' / ')}）`, `🔄 Domain State Machines (${sms.map(s => e(s.entity)).join(' / ')})`)}</strong><span class="flow-acc-meta">${t(`${sms.length} 个状态机 · 点击展开合法迁移与防越权规则`, `${sms.length} state machines · click to expand guards`)}</span></summary>
        <div class="flow-acc-body">${sms.map(renderInlineStateMachineHtml).join('')}</div>
      </details>`
    : ''

  return `<div class="all-flows-board">${masterHtml}<div class="flow-acc-list">${jHtml}${smHtml}</div></div>`
}

function renderPrdDiagramBoard(spec, trace = null) {
  if (!spec || typeof spec !== 'object') return ''
  const { all: allScreens } = collectPortalScreens(spec)
  const screenCount = allScreens.length
  const journeyCount = Array.isArray(spec.journeys) ? spec.journeys.length : 0
  const edgeCount = Array.isArray(spec.edgeCases) ? spec.edgeCases.length : 0
  const smCount = Array.isArray(spec.stateMachines) ? spec.stateMachines.length : 0
  const dm = spec.domainModel
  const hasDdd = Boolean(dm && ((dm.boundedContexts?.length ?? 0) > 0 || (dm.eventFlows?.length ?? 0) > 0))
  const dddHtml = hasDdd ? renderDddContextMapHtml(dm) : ''
  const hasTrace = Boolean(trace && Array.isArray(trace.rows) && trace.rows.length > 0)
  const traceHtml = hasTrace ? renderPrdTraceabilityHtml(trace) : ''
  const screenFlowHtml = renderPageFlowBoardHtml(spec)
  const allFlowsHtml = renderAllFlowsBoardHtml(spec)
  const bcCount = dm?.boundedContexts?.length ?? 0
  return `<section class="prd-diagrams" data-diagram-board>
    <div class="prd-diagrams-head">
      <div><strong>${t('可视化产品流程与领域模型', 'Visual Product Flows & Domain Model')}</strong> <small>${t(`${journeyCount} 条端到端流程 · ${screenCount || 3} 个页面 · ${smCount} 个状态机${hasDdd ? ` · ${bcCount} 个限界上下文` : ''} · ${edgeCount} 项异常分支`, `${journeyCount} journeys · ${screenCount || 3} screens · ${smCount} state machines${hasDdd ? ` · ${bcCount} bounded contexts` : ''} · ${edgeCount} edge cases`)}</small></div>
      <div class="diagram-tabs" role="tablist">
        <button type="button" class="is-active" data-diagram-tab="bizflow" aria-selected="true">${t(`业务与交互流程图（${journeyCount}）`, `Business & UX Flows (${journeyCount})`)}</button>
        <button type="button" data-diagram-tab="pageflow" aria-selected="false">${t(`页面跳转与原型图（${screenCount}）`, `Screen Wireframes (${screenCount})`)}</button>
        ${hasDdd ? `<button type="button" data-diagram-tab="dddmap" aria-selected="false">${t('DDD 领域上下文地图', 'DDD Context Map')}</button>` : ''}
        ${hasTrace ? `<button type="button" data-diagram-tab="trace" aria-selected="false">${t('全链路可追溯矩阵', 'Traceability Matrix')}</button>` : ''}
      </div>
    </div>
    <div class="diagram-stage" data-diagram-pane="bizflow">${allFlowsHtml}</div>
    <div class="diagram-stage" data-diagram-pane="pageflow" hidden>${screenFlowHtml}</div>
    ${hasDdd ? `<div class="diagram-stage" data-diagram-pane="dddmap" hidden>${dddHtml}</div>` : ''}
    ${hasTrace ? `<div class="diagram-stage" data-diagram-pane="trace" hidden>${traceHtml}</div>` : ''}
  </section>`
}


export {
  renderPrdQualityBanner,
  renderPrdTraceabilityHtml,
  renderPrdInteractiveChoices,
  renderInlineJourneyFlowHtml,
  renderInlineScreenFlowHtml,
  renderInlineStateMachineHtml,
  renderPrdDiagramBoard,
}
