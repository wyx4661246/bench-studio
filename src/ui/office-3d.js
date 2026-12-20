// ============================================================================
// Bench Studio 2.5D Isometric Architectural 3D Office Renderer (Style A)
// Zero external dependencies · Strict CSP (zero inline style) · Theme adaptive
// Driven 100% by real-time Project / Employee / Presence / Handoff / Ask telemetry
// ============================================================================

import { getUiLang } from './i18n.js'

const ROLE_COLORS = {
  product: { main: '#D97706', light: '#FDE68A', dark: '#92400E', badge: '#B45309' },
  design: { main: '#7C3AED', light: '#DDD6FE', dark: '#5B21B6', badge: '#6D28D9' },
  pm: { main: '#4F46E5', light: '#C7D2FE', dark: '#3730A3', badge: '#4338CA' },
  engineering: { main: '#2563EB', light: '#BFDBFE', dark: '#1E40AF', badge: '#1D4ED8' },
  qa: { main: '#0D9488', light: '#99F6E4', dark: '#115E59', badge: '#0F766E' },
  ops: { main: '#DB2777', light: '#FBCFE8', dark: '#9D174D', badge: '#BE185D' },
}

const SLOTS = {
  product: [
    { x: 2.6, y: 2.3, face: 1, zone: 'plan' },
    { x: 4.3, y: 2.3, face: 1, zone: 'plan' },
  ],
  design: [
    { x: 2.8, y: 3.7, face: 1, zone: 'plan' },
    { x: 4.5, y: 3.7, face: 1, zone: 'plan' },
  ],
  pm: [
    { x: 4.6, y: 6.7, face: -1, zone: 'lounge' },
    { x: 3.1, y: 6.8, face: 1, zone: 'lounge' },
  ],
  engineering: [
    { x: 9.2, y: 2.3, face: -1, zone: 'build' },
    { x: 11.2, y: 2.3, face: -1, zone: 'build' },
    { x: 9.2, y: 3.7, face: -1, zone: 'build' },
  ],
  qa: [
    { x: 10.3, y: 7.3, face: -1, zone: 'qa' },
    { x: 11.8, y: 7.3, face: -1, zone: 'qa' },
  ],
  ops: [
    { x: 5.5, y: 7.6, face: -1, zone: 'lounge' },
  ],
}

const ROOM_CX = 7.0
const ROOM_CY = 5.0

function isDarkTheme() {
  const mode = document.documentElement.dataset.dsTheme
  if (mode === 'dark') return true
  if (mode === 'light') return false
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches)
}

function getPalette() {
  if (isDarkTheme()) {
    return {
      bgTop: '#0B0F17',
      bgBottom: '#111827',
      slabTop: '#161D2B',
      slabLeft: '#0F1520',
      slabRight: '#0B1018',
      grid: 'rgba(148, 163, 184, 0.09)',
      stroke: 'rgba(148, 163, 184, 0.22)',
      wallTop: '#243044',
      wallLeft: '#1A2334',
      wallRight: '#131B29',
      deskTop: '#2B3648',
      deskLeft: '#1E2736',
      deskRight: '#171E2B',
      chair: '#334155',
      glassPlan: 'rgba(217, 119, 6, 0.10)',
      glassBuild: 'rgba(37, 99, 235, 0.12)',
      glassQa: 'rgba(20, 184, 166, 0.13)',
      glassEdgeQa: 'rgba(45, 212, 191, 0.55)',
      zonePlanFill: 'rgba(217, 119, 6, 0.09)',
      zoneBuildFill: 'rgba(37, 99, 235, 0.10)',
      zoneQaFill: 'rgba(13, 148, 136, 0.12)',
      zoneLoungeFill: 'rgba(99, 102, 241, 0.08)',
      text: '#F1F5F9',
      textMuted: '#94A3B8',
      pillBg: 'rgba(15, 23, 42, 0.90)',
      pillBorder: 'rgba(148, 163, 184, 0.30)',
      shadow: 'rgba(0, 0, 0, 0.40)',
      monitorScreen: '#0EA5E9',
      whiteboard: '#1E293B',
      accentBlue: '#3B82F6',
      accentWarn: '#F59E0B',
      accentTeal: '#14B8A6',
    }
  }
  return {
    bgTop: '#F8FAFC',
    bgBottom: '#EEF2F7',
    slabTop: '#FFFFFF',
    slabLeft: '#E2E8F0',
    slabRight: '#CBD5E1',
    grid: 'rgba(15, 23, 42, 0.055)',
    stroke: 'rgba(15, 23, 42, 0.14)',
    wallTop: '#F1F5F9',
    wallLeft: '#E2E8F0',
    wallRight: '#CBD5E1',
    deskTop: '#F3ECE1',
    deskLeft: '#DFD2C0',
    deskRight: '#CBBBA6',
    chair: '#475569',
    glassPlan: 'rgba(217, 119, 6, 0.07)',
    glassBuild: 'rgba(15, 98, 254, 0.07)',
    glassQa: 'rgba(13, 148, 136, 0.09)',
    glassEdgeQa: 'rgba(13, 148, 136, 0.45)',
    zonePlanFill: 'rgba(245, 158, 11, 0.08)',
    zoneBuildFill: 'rgba(15, 98, 254, 0.07)',
    zoneQaFill: 'rgba(13, 148, 136, 0.09)',
    zoneLoungeFill: 'rgba(99, 102, 241, 0.06)',
    text: '#0F172A',
    textMuted: '#475569',
    pillBg: 'rgba(255, 255, 255, 0.96)',
    pillBorder: 'rgba(15, 23, 42, 0.14)',
    shadow: 'rgba(15, 23, 42, 0.11)',
    monitorScreen: '#0F62FE',
    whiteboard: '#FFFFFF',
    accentBlue: '#0F62FE',
    accentWarn: '#D97706',
    accentTeal: '#0F766E',
  }
}

function rotatePoint(gx, gy, angleRad) {
  const dx = gx - ROOM_CX
  const dy = gy - ROOM_CY
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  return [dx * c - dy * s, dx * s + dy * c]
}

function createProjector(width, height, cam) {
  const baseScale = Math.min(width / 710, height / 460)
  const tileW = 28 * baseScale * cam.zoom
  const tileH = 14 * baseScale * cam.zoom
  const unitH = 27 * baseScale * cam.zoom
  const originX = width * 0.5 + cam.panX
  const originY = height * 0.52 + cam.panY
  return {
    tileW,
    tileH,
    unitH,
    project(gx, gy, gz = 0) {
      const [rx, ry] = rotatePoint(gx, gy, cam.angle)
      return [
        originX + (rx - ry) * tileW,
        originY + (rx + ry) * tileH - gz * unitH,
      ]
    },
    depth(gx, gy, bias = 0) {
      const [rx, ry] = rotatePoint(gx, gy, cam.angle)
      return rx + ry + bias
    },
  }
}

function drawPoly(ctx, pts, fill, stroke, lineWidth = 1) {
  if (!pts.length) return
  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
  ctx.closePath()
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
}

function drawRoundRect(ctx, x, y, w, h, r, fill, stroke) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = 1
    ctx.stroke()
  }
}

function buildBoxVertices(p, x0, y0, x1, y1, z0, z1) {
  return {
    t0: p.project(x0, y0, z1),
    t1: p.project(x1, y0, z1),
    t2: p.project(x1, y1, z1),
    t3: p.project(x0, y1, z1),
    b0: p.project(x0, y0, z0),
    b1: p.project(x1, y0, z0),
    b2: p.project(x1, y1, z0),
    b3: p.project(x0, y1, z0),
  }
}

function drawBox(ctx, p, x0, y0, x1, y1, z0, z1, colors, camAngle, strokeColor) {
  const v = buildBoxVertices(p, x0, y0, x1, y1, z0, z1)
  // Determine visible vertical faces cleanly according to current yaw
  const [n0x, n0y] = rotatePoint(ROOM_CX + 1, ROOM_CY, camAngle)
  const [cx, cy] = rotatePoint(ROOM_CX, ROOM_CY, camAngle)
  const xDirIso = (n0x - cx) + (n0y - cy)
  const [m0x, m0y] = rotatePoint(ROOM_CX, ROOM_CY + 1, camAngle)
  const yDirIso = (m0x - cx) + (m0y - cy)

  const faceXFront = xDirIso >= 0
    ? [v.t1, v.t2, v.b2, v.b1]
    : [v.t0, v.t3, v.b3, v.b0]
  const faceYFront = yDirIso >= 0
    ? [v.t3, v.t2, v.b2, v.b3]
    : [v.t0, v.t1, v.b1, v.b0]

  drawPoly(ctx, faceXFront, colors.right || colors.left, strokeColor, 1)
  drawPoly(ctx, faceYFront, colors.left, strokeColor, 1)
  drawPoly(ctx, [v.t0, v.t1, v.t2, v.t3], colors.top, strokeColor, 1)
}

function drawDeskUnit(ctx, p, x, y, zBase, pal, accent, camAngle, isBusy, hasMonitor = true) {
  // Legs
  drawBox(ctx, p, x - 0.56, y - 0.34, x - 0.48, y - 0.26, zBase, zBase + 0.46,
    { top: pal.chair, left: pal.chair, right: pal.chair }, camAngle, pal.stroke)
  drawBox(ctx, p, x + 0.48, y + 0.26, x + 0.56, y + 0.34, zBase, zBase + 0.46,
    { top: pal.chair, left: pal.chair, right: pal.chair }, camAngle, pal.stroke)
  // Tabletop
  drawBox(ctx, p, x - 0.62, y - 0.40, x + 0.62, y + 0.40, zBase + 0.46, zBase + 0.56,
    { top: pal.deskTop, left: pal.deskLeft, right: pal.deskRight }, camAngle, pal.stroke)

  if (hasMonitor) {
    // Minimal architectural screen monitor
    const scrColor = isBusy ? accent.main : pal.monitorScreen
    drawBox(ctx, p, x - 0.36, y - 0.16, x + 0.36, y - 0.08, zBase + 0.62, zBase + 1.05,
      { top: pal.wallTop, left: scrColor, right: pal.wallRight }, camAngle, pal.stroke)
    // Subtle stand
    drawBox(ctx, p, x - 0.06, y - 0.18, x + 0.06, y - 0.06, zBase + 0.56, zBase + 0.64,
      { top: pal.chair, left: pal.chair, right: pal.chair }, camAngle, pal.stroke)
  }
}

function drawPlantPot(ctx, p, x, y, pal, camAngle) {
  drawBox(ctx, p, x - 0.22, y - 0.22, x + 0.22, y + 0.22, 0, 0.38,
    { top: '#D6D3D1', left: '#A8A29E', right: '#78716C' }, camAngle, pal.stroke)
  const [fx, fy] = p.project(x, y, 0.72)
  const r = Math.max(8, p.tileW * 0.46)
  ctx.fillStyle = '#0F766E'
  ctx.beginPath()
  ctx.arc(fx, fy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#14B8A6'
  ctx.beginPath()
  ctx.arc(fx - r * 0.28, fy - r * 0.28, r * 0.62, 0, Math.PI * 2)
  ctx.fill()
}

function drawCornerZoneCallout(ctx, p, anchorGx, anchorGy, cornerX, cornerY, canvasW, title, tagText, accentHex, pal) {
  const [ax, ay] = p.project(anchorGx, anchorGy, 0.04)
  ctx.save()
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const w1 = ctx.measureText(title).width
  ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
  const w2 = tagText ? ctx.measureText(tagText).width + 8 : 0
  const totalW = w1 + w2 + 16
  const sx = Math.max(totalW / 2 + 10, Math.min(canvasW - totalW / 2 - 10, cornerX))
  const sy = cornerY

  ctx.strokeStyle = accentHex
  ctx.globalAlpha = 0.55
  ctx.lineWidth = 1.25
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(ax, ay)
  ctx.lineTo(sx, sy)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  ctx.fillStyle = accentHex
  ctx.beginPath()
  ctx.arc(ax, ay, 2.8, 0, Math.PI * 2)
  ctx.fill()

  drawRoundRect(ctx, sx - totalW / 2, sy - 9.5, totalW, 19, 5, pal.pillBg, accentHex)
  ctx.fillStyle = pal.text
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(title, sx - totalW / 2 + 6, sy)
  if (tagText) {
    ctx.fillStyle = accentHex
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(tagText, sx - totalW / 2 + 11 + w1, sy)
  }
  ctx.restore()
}

function drawAgentBody(ctx, p, state, pal, timeSec, isSelected, isHovered, labelsOut) {
  const roleCol = ROLE_COLORS[state.companyRoleId] ?? ROLE_COLORS.product
  const bob = state.isActive ? Math.sin(timeSec * 5 + state.seed) * 0.05 : Math.sin(timeSec * 1.8 + state.seed) * 0.015
  const [sx, syFoot] = p.project(state.curX, state.curY, 0.08)
  const scale = p.unitH / 27

  // Selection or hover halo ring on isometric floor
  if (isSelected || isHovered || state.isActive) {
    const [hx, hy] = p.project(state.curX, state.curY, 0.02)
    ctx.save()
    ctx.beginPath()
    ctx.ellipse(hx, hy, 22 * scale, 11 * scale, 0, 0, Math.PI * 2)
    if (isSelected) {
      ctx.fillStyle = 'rgba(15, 98, 254, 0.16)'
      ctx.fill()
      ctx.strokeStyle = pal.accentBlue
      ctx.lineWidth = 2
      ctx.stroke()
    } else if (state.isActive) {
      const pulse = 0.35 + 0.35 * Math.sin(timeSec * 4 + state.seed)
      ctx.strokeStyle = roleCol.main
      ctx.globalAlpha = pulse
      ctx.lineWidth = 1.75
      ctx.stroke()
    } else if (isHovered) {
      ctx.strokeStyle = pal.textMuted
      ctx.lineWidth = 1.25
      ctx.stroke()
    }
    ctx.restore()
  }

  // Soft floor contact shadow
  ctx.save()
  ctx.fillStyle = pal.shadow
  ctx.beginPath()
  ctx.ellipse(sx, syFoot + 2 * scale, 12 * scale, 6 * scale, 0, 0, Math.PI * 2)
  ctx.fill()

  const sy = syFoot - bob * p.unitH
  // Minimalist architectural chair back hint
  drawRoundRect(ctx, sx - 9 * scale, sy - 22 * scale, 18 * scale, 10 * scale, 4 * scale, pal.chair, pal.stroke)

  // Torso jacket (role-colored capsule)
  drawRoundRect(ctx, sx - 10 * scale, sy - 30 * scale, 20 * scale, 22 * scale, 8 * scale, roleCol.badge, pal.stroke)

  // Subtle lapel collar accent
  ctx.fillStyle = roleCol.light
  ctx.beginPath()
  ctx.moveTo(sx - 4 * scale, sy - 30 * scale)
  ctx.lineTo(sx + 4 * scale, sy - 30 * scale)
  ctx.lineTo(sx, sy - 22 * scale)
  ctx.closePath()
  ctx.fill()

  // Head
  const headY = sy - 41 * scale
  ctx.fillStyle = '#FDE2C8'
  ctx.strokeStyle = pal.stroke
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.arc(sx, headY, 8.5 * scale, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  // Minimal hair/headset accent for role recognizability
  ctx.fillStyle = roleCol.dark
  ctx.beginPath()
  ctx.arc(sx, headY - 2 * scale, 8.6 * scale, Math.PI, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const baseLabelY = headY - 18 * scale
  ctx.save()
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const nw = ctx.measureText(state.name).width
  ctx.restore()
  const rw = state.tierShort ? 22 : 0
  const pillW = nw + rw + 20
  labelsOut.push({
    state,
    roleCol,
    sx,
    y: baseLabelY,
    w: pillW,
    h: 20,
    nw,
    isSelected,
  })

  return {
    kind: 'agent',
    memberId: state.memberId,
    employeeId: state.employeeId,
    name: state.name,
    x: sx,
    y: sy - 24 * scale,
    r: Math.max(22, 26 * scale),
  }
}

function drawAgentLabelsPass(ctx, labels, pal, lang = 'en') {
  // De-overlap screen-space upright nameplates cleanly
  labels.sort((a, b) => a.y - b.y)
  for (let i = 0; i < labels.length; i++) {
    for (let j = 0; j < i; j++) {
      const prev = labels[j]
      const cur = labels[i]
      if (Math.abs(cur.sx - prev.sx) < (cur.w + prev.w) * 0.48 && Math.abs(cur.y - prev.y) < 23) {
        cur.y = prev.y - 23
      }
    }
  }
  for (const item of labels) {
    const { state, roleCol, sx, y: labelY, w: pillW, h: pillH, nw, isSelected } = item
    const px = sx - pillW / 2
    const py = labelY - pillH / 2
    ctx.save()
    drawRoundRect(ctx, px, py, pillW, pillH, 99, pal.pillBg, isSelected ? pal.accentBlue : pal.pillBorder)

    ctx.fillStyle = state.hasPendingAsk ? pal.accentWarn : state.isActive ? '#10B981' : roleCol.main
    ctx.beginPath()
    ctx.arc(px + 9, labelY, 3, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = pal.text
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(state.name, px + 15, labelY + 0.5)

    if (state.tierShort) {
      ctx.fillStyle = roleCol.main
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.fillText(state.tierShort, px + 18 + nw, labelY + 0.5)
    }

    const bubbleText = state.hasPendingAsk
      ? (lang === 'en' ? '⚠ Ask Approval' : '⚠ Ask 审批')
      : (state.activeBubble || (isSelected && state.highCatches > 0 ? (lang === 'en' ? `🛡 ${state.highCatches} Caught` : `🛡 拦截 ${state.highCatches}`) : ''))
    if (bubbleText) {
      const clipped = bubbleText.length > 20 ? bubbleText.slice(0, 19) + '…' : bubbleText
      ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      const bw = Math.min(168, ctx.measureText(clipped).width + 14)
      const by = py - 21
      const bx = sx - bw / 2
      drawRoundRect(ctx, bx, by, bw, 18, 6, state.hasPendingAsk ? '#FEF3C7' : pal.pillBg, state.hasPendingAsk ? pal.accentWarn : roleCol.main)
      ctx.fillStyle = state.hasPendingAsk ? '#92400E' : pal.text
      ctx.textAlign = 'center'
      ctx.fillText(clipped, sx, by + 9.5)
    }
    ctx.restore()
  }
}

/**
 * @param {{
 *   roster?: Array<Record<string, any>>,
 *   board?: Record<string, any>,
 *   liveTraceEvents?: Array<Record<string, any>>,
 * }} input
 */
export function extractOfficeSceneSnapshot({
  roster = [],
  board = {},
  liveTraceEvents = [],
  lang = getUiLang(),
}) {
  const toolApprovals = board?.toolApprovals ?? []
  const pendingApprovals = toolApprovals.filter(a => a.status === 'pending')
  const stageReviews = board?.stageReviews ?? []
  const messages = board?.messages ?? []
  const poolItems = board?.taskPool?.items ?? []
  const slotCounters = {}

  const latestTrace = liveTraceEvents.length ? String(liveTraceEvents[liveTraceEvents.length - 1]?.body || '') : ''
  const agents = roster.map(r => {
    const roleKey = SLOTS[r.companyRoleId] ? r.companyRoleId : 'product'
    const idx = slotCounters[roleKey] ?? 0
    slotCounters[roleKey] = idx + 1
    const slotList = SLOTS[roleKey]
    const slot = slotList[idx % slotList.length]
    const activePool = poolItems.find(it => (it.assigneeMemberId === r.member.id || it.assigneeName === r.member.name) && it.state === 'running')
    const hasPendingAsk = pendingApprovals.length > 0 && r.companyRoleId === 'engineering'
    const highCatches = Number(r.stats?.highFindingsCount ?? 0)
    let activeBubble = r.activeLabel || ''
    if (activePool?.title) activeBubble = activePool.title
    else if (r.isActive && r.companyRoleId === 'engineering' && latestTrace) activeBubble = latestTrace
    else if (!activeBubble && r.isActive) activeBubble = r.roleTitle

    return {
      memberId: r.member.id,
      employeeId: r.emp?.id ?? '',
      name: r.member.name,
      companyRoleId: r.companyRoleId,
      roleTitle: r.roleTitle,
      toolProfile: r.toolProfile,
      tierShort: r.tierShort,
      homeX: slot.x + (idx >= slotList.length ? 0.6 : 0),
      homeY: slot.y + (idx >= slotList.length ? 0.6 : 0),
      curX: slot.x + (idx >= slotList.length ? 0.6 : 0),
      curY: slot.y + (idx >= slotList.length ? 0.6 : 0),
      zone: slot.zone,
      isActive: r.isActive,
      activeBubble,
      hasPendingAsk,
      highCatches,
      seed: Array.from(String(r.member.name)).reduce((s, ch) => s + ch.charCodeAt(0), 0),
    }
  })

  // Derive cross-role relay arcs from recent handoff messages & reviews
  const handoffs = []
  for (let i = messages.length - 1; i >= 0 && handoffs.length < 3; i--) {
    const m = messages[i]
    const body = String(m.body ?? '')
    const reply = String(m.reply_body ?? '')
    const fromAgent = agents.find(a => a.memberId === m.member_id || a.name === m.reply_name)
    if (!fromAgent) continue
    const mention = (body + ' ' + reply).match(/@(Maya|Sora|Claire|Ethan|Noah|[A-Za-z0-9_\u4e00-\u9fff]{2,16})/)
    if (mention) {
      const toAgent = agents.find(a => a.name.toLowerCase() === mention[1].toLowerCase() && a.memberId !== fromAgent.memberId)
      if (toAgent) handoffs.push({ fromId: fromAgent.memberId, toId: toAgent.memberId, label: lang === 'en' ? 'Relay' : '接力协同' })
    }
  }
  if (!handoffs.length && stageReviews.length) {
    const qa = agents.find(a => a.companyRoleId === 'qa')
    const eng = agents.find(a => a.companyRoleId === 'engineering')
    if (qa && eng) handoffs.push({ fromId: qa.memberId, toId: eng.memberId, label: 'Judge / Player' })
  }

  return {
    agents,
    handoffs,
    pendingAskCount: pendingApprovals.length,
    projectName: board?.project?.name || 'Support Studio',
    featureSummary: board?.featureSummary ?? { total: 0, passing: 0 },
  }
}

const persistedCam = { yawIdx: 0, angle: 0, zoom: 1.0, panX: 0, panY: 0 }

export function mountOffice3DCanvas({
  canvas,
  sceneData,
  selectedMemberId = '',
  lang = getUiLang(),
  onSelectMember,
  onControlsReady,
}) {
  if (!canvas || typeof canvas.getContext !== 'function') return () => {}
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}

  let currentScene = sceneData
  let curSelectedId = selectedMemberId
  let hoveredMemberId = ''
  let hitTargets = []
  let rafId = 0
  let disposed = false
  let dragging = null
  const agentPos = new Map()

  for (const ag of currentScene.agents) {
    agentPos.set(ag.memberId, { x: ag.homeX, y: ag.homeY })
  }

  const labels = lang === 'en'
    ? {
        plan: 'PLAN & UX STUDIO',
        planSub: 'readonly',
        build: 'ENGINEERING LAB',
        buildSub: 'scoped_write',
        qa: 'QA & RED-TEAM VAULT',
        qaSub: 'qa_verify',
        lounge: 'RELAY & HANDOFF DESK',
        ask: 'ASK APPROVAL NEEDED',
      }
    : {
        plan: '产品与 UX 策划区',
        planSub: 'readonly',
        build: 'Worktree 工程区',
        buildSub: 'scoped_write',
        qa: '独立 QA 隔离仓',
        qaSub: 'qa_verify',
        lounge: '中央协同对接台',
        ask: '等待 Ask 授权',
      }

  function resizeCanvas() {
    const parent = canvas.parentElement
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    const w = Math.max(320, Math.round(rect.width))
    const h = Math.max(340, Math.round(rect.height))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
  }

  function drawScene(nowMs) {
    if (disposed || !canvas.isConnected) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const width = canvas.width / dpr
    const height = canvas.height / dpr
    if (width < 40 || height < 40) return

    const pal = getPalette()
    const timeSec = reducedMotion ? 0 : nowMs / 1000
    const targetAngle = persistedCam.yawIdx * (Math.PI / 2)
    if (reducedMotion) {
      persistedCam.angle = targetAngle
    } else {
      persistedCam.angle += (targetAngle - persistedCam.angle) * 0.16
      if (Math.abs(targetAngle - persistedCam.angle) < 0.002) persistedCam.angle = targetAngle
    }

    ctx.save()
    ctx.scale(dpr, dpr)

    // Soft studio radial / linear backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height)
    bgGrad.addColorStop(0, pal.bgTop)
    bgGrad.addColorStop(1, pal.bgBottom)
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, width, height)

    const p = createProjector(width, height, persistedCam)

    // 1. Main architectural studio floor slab (14 x 10)
    drawBox(ctx, p, 0, 0, 14, 10, -0.35, 0,
      { top: pal.slabTop, left: pal.slabLeft, right: pal.slabRight }, persistedCam.angle, pal.stroke)

    // Architectural grid hairlines
    ctx.strokeStyle = pal.grid
    ctx.lineWidth = 1
    for (let x = 1; x < 14; x++) {
      const a = p.project(x, 0, 0.005)
      const b = p.project(x, 10, 0.005)
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke()
    }
    for (let y = 1; y < 10; y++) {
      const a = p.project(0, y, 0.005)
      const b = p.project(14, y, 0.005)
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke()
    }

    // 2. Functional architectural zone floor mats
    const drawZoneMat = (x0, y0, x1, y1, fill, border) => {
      const pts = [p.project(x0, y0, 0.015), p.project(x1, y0, 0.015), p.project(x1, y1, 0.015), p.project(x0, y1, 0.015)]
      drawPoly(ctx, pts, fill, border, 1.2)
    }
    drawZoneMat(0.5, 0.6, 6.2, 4.7, pal.zonePlanFill, ROLE_COLORS.product.main)
    drawZoneMat(7.2, 0.6, 13.4, 4.8, pal.zoneBuildFill, ROLE_COLORS.engineering.main)
    drawZoneMat(7.8, 5.5, 13.4, 9.4, pal.zoneQaFill, pal.glassEdgeQa)
    drawZoneMat(0.8, 5.5, 6.6, 9.2, pal.zoneLoungeFill, ROLE_COLORS.pm.main)

    // 3. Depth-sorted 3D architectural props & agents
    const drawables = []
    const agentLabels = []

    // Studio outer structural low corner walls
    drawables.push({
      d: p.depth(7, 0.12),
      fn: () => drawBox(ctx, p, 0, 0, 14, 0.25, 0, 1.9,
        { top: pal.wallTop, left: pal.wallLeft, right: pal.wallRight }, persistedCam.angle, pal.stroke),
    })
    drawables.push({
      d: p.depth(0.12, 5),
      fn: () => drawBox(ctx, p, 0, 0.25, 0.25, 10, 0, 1.9,
        { top: pal.wallTop, left: pal.wallLeft, right: pal.wallRight }, persistedCam.angle, pal.stroke),
    })

    // Whiteboard & Prototype Screen Stand in Planning Studio
    drawables.push({
      d: p.depth(3.2, 0.65),
      fn: () => {
        drawBox(ctx, p, 1.5, 0.45, 5.0, 0.65, 0.55, 1.75,
          { top: pal.wallTop, left: pal.whiteboard, right: pal.wallRight }, persistedCam.angle, ROLE_COLORS.product.main)
      },
    })

    // Engineering Worktree Server Pillar
    drawables.push({
      d: p.depth(12.8, 1.2),
      fn: () => {
        drawBox(ctx, p, 12.4, 0.85, 13.1, 1.45, 0, 1.65,
          { top: pal.wallTop, left: ROLE_COLORS.engineering.dark, right: pal.wallRight }, persistedCam.angle, ROLE_COLORS.engineering.main)
      },
    })

    // Zone desks
    drawables.push({
      d: p.depth(3.2, 2.6),
      fn: () => drawDeskUnit(ctx, p, 2.3, 1.8, 0, pal, ROLE_COLORS.product, persistedCam.angle,
        currentScene.agents.some(a => a.zone === 'plan' && a.isActive)),
    })
    drawables.push({
      d: p.depth(4.1, 3.2),
      fn: () => drawDeskUnit(ctx, p, 4.1, 3.2, 0, pal, ROLE_COLORS.design, persistedCam.angle,
        currentScene.agents.some(a => a.companyRoleId === 'design' && a.isActive)),
    })
    drawables.push({
      d: p.depth(9.0, 1.7),
      fn: () => drawDeskUnit(ctx, p, 9.0, 1.6, 0, pal, ROLE_COLORS.engineering, persistedCam.angle,
        currentScene.agents.some(a => a.zone === 'build' && a.isActive)),
    })
    drawables.push({
      d: p.depth(11.4, 1.7),
      fn: () => drawDeskUnit(ctx, p, 11.4, 1.6, 0, pal, ROLE_COLORS.engineering, persistedCam.angle,
        currentScene.pendingAskCount > 0),
    })

    // Independent QA Glass Vault Partition & Lock Shield Desk
    drawables.push({
      d: p.depth(7.8, 7.45),
      fn: () => drawBox(ctx, p, 7.75, 5.5, 7.9, 9.4, 0, 1.45,
        { top: pal.glassQa, left: pal.glassQa, right: pal.glassQa }, persistedCam.angle, pal.glassEdgeQa),
    })
    drawables.push({
      d: p.depth(10.6, 5.55),
      fn: () => drawBox(ctx, p, 7.9, 5.45, 13.4, 5.6, 0, 1.45,
        { top: pal.glassQa, left: pal.glassQa, right: pal.glassQa }, persistedCam.angle, pal.glassEdgeQa),
    })
    drawables.push({
      d: p.depth(10.8, 7.0),
      fn: () => drawDeskUnit(ctx, p, 10.8, 6.9, 0, pal, ROLE_COLORS.qa, persistedCam.angle,
        currentScene.agents.some(a => a.zone === 'qa' && a.isActive)),
    })

    // Central Briefing & Relay Table
    drawables.push({
      d: p.depth(3.7, 7.2),
      fn: () => {
        drawBox(ctx, p, 2.7, 6.6, 4.7, 7.8, 0, 0.56,
          { top: pal.deskTop, left: pal.deskLeft, right: pal.deskRight }, persistedCam.angle, pal.stroke)
        // Central holographic stage ring
        const [hx, hy] = p.project(3.7, 7.2, 0.62)
        const scale = p.unitH / 27
        ctx.save()
        ctx.strokeStyle = pal.accentBlue
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.ellipse(hx, hy, 18 * scale, 9 * scale, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      },
    })

    // Architectural greenery accents
    drawables.push({ d: p.depth(0.9, 8.8), fn: () => drawPlantPot(ctx, p, 0.9, 8.8, pal, persistedCam.angle) })
    drawables.push({ d: p.depth(6.6, 1.1), fn: () => drawPlantPot(ctx, p, 6.6, 1.1, pal, persistedCam.angle) })

    // Animate agent positions slightly toward relay desk during active handoff or breathing
    const nextHitTargets = []
    for (const ag of currentScene.agents) {
      let targetX = ag.homeX
      let targetY = ag.homeY
      if (ag.isActive && ag.zone === 'lounge') {
        targetX = 3.7
        targetY = 6.2
      }
      const cur = agentPos.get(ag.memberId) ?? { x: targetX, y: targetY }
      cur.x += (targetX - cur.x) * 0.12
      cur.y += (targetY - cur.y) * 0.12
      agentPos.set(ag.memberId, cur)
      const renderState = { ...ag, curX: cur.x, curY: cur.y }

      drawables.push({
        d: p.depth(cur.x, cur.y, 0.08),
        fn: () => {
          const hit = drawAgentBody(
            ctx,
            p,
            renderState,
            pal,
            timeSec,
            curSelectedId === ag.memberId,
            hoveredMemberId === ag.memberId,
            agentLabels,
          )
          nextHitTargets.push(hit)
        },
      })
    }

    drawables.sort((a, b) => a.d - b.d)
    for (const item of drawables) item.fn()
    hitTargets = nextHitTargets

    // 4. Animated Cross-Role Relay Handoff Arcs
    for (const hf of currentScene.handoffs) {
      const pFrom = agentPos.get(hf.fromId)
      const pTo = agentPos.get(hf.toId)
      if (!pFrom || !pTo) continue
      const [x1, y1] = p.project(pFrom.x, pFrom.y, 1.35)
      const [x2, y2] = p.project(pTo.x, pTo.y, 1.35)
      const mx = (x1 + x2) * 0.5
      const my = Math.min(y1, y2) - 42
      ctx.save()
      ctx.strokeStyle = pal.accentBlue
      ctx.lineWidth = 1.8
      ctx.setLineDash([5, 5])
      ctx.lineDashOffset = -timeSec * 22
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.quadraticCurveTo(mx, my, x2, y2)
      ctx.stroke()
      ctx.setLineDash([])
      // Moving photon particle
      const t = (timeSec * 0.45) % 1
      const qx = (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * mx + t * t * x2
      const qy = (1 - t) * (1 - t) * y1 + 2 * (1 - t) * t * my + t * t * y2
      ctx.fillStyle = pal.accentBlue
      ctx.beginPath()
      ctx.arc(qx, qy, 3.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }

    // 5. Screen-quadrant bijective minimum-distance perimeter callouts (guaranteed 1-to-1 corner assignment, 0 overlap!)
    const zoneQuadrants = [
      { gx: 2.2, gy: 1.5, label: labels.plan, sub: labels.planSub, color: ROLE_COLORS.product.main },
      { gx: 11.4, gy: 1.6, label: labels.build, sub: labels.buildSub, color: ROLE_COLORS.engineering.main },
      { gx: 11.2, gy: 8.6, label: labels.qa, sub: labels.qaSub, color: ROLE_COLORS.qa.main },
      { gx: 2.4, gy: 8.2, label: labels.lounge, sub: '', color: ROLE_COLORS.pm.main },
    ]
    const cornerSlots = [
      { x: Math.max(96, width * 0.21), y: 20 },
      { x: Math.min(width - 96, width * 0.79), y: 20 },
      { x: Math.min(width - 96, width * 0.79), y: height - 18 },
      { x: Math.max(96, width * 0.21), y: height - 18 },
    ]
    const zoneScreenPts = zoneQuadrants.map(zq => p.project(zq.gx, zq.gy, 0.04))
    let bestPerm = [0, 1, 2, 3]
    let bestCost = Infinity
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) {
        if (b === a) continue
        for (let c = 0; c < 4; c++) {
          if (c === a || c === b) continue
          const d = 6 - a - b - c
          const perm = [a, b, c, d]
          let cost = 0
          for (let i = 0; i < 4; i++) {
            const dx = zoneScreenPts[i][0] - cornerSlots[perm[i]].x
            const dy = zoneScreenPts[i][1] - cornerSlots[perm[i]].y
            cost += dx * dx + dy * dy
          }
          if (cost < bestCost) { bestCost = cost; bestPerm = perm }
        }
      }
    }
    for (let i = 0; i < 4; i++) {
      const zq = zoneQuadrants[i]
      const cs = cornerSlots[bestPerm[i]]
      drawCornerZoneCallout(ctx, p, zq.gx, zq.gy, cs.x, cs.y, width, zq.label, zq.sub, zq.color, pal)
    }

    drawAgentLabelsPass(ctx, agentLabels, pal, lang)

    if (currentScene.pendingAskCount > 0) {
      const [ax, ay] = p.project(10.2, 2.2, 2.25 + Math.sin(timeSec * 4) * 0.08)
      ctx.save()
      ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      const tagTxt = `⚠ ${labels.ask} (${currentScene.pendingAskCount})`
      const tw = ctx.measureText(tagTxt).width + 16
      drawRoundRect(ctx, ax - tw / 2, ay - 12, tw, 24, 99, '#FEF3C7', pal.accentWarn)
      ctx.fillStyle = '#92400E'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(tagTxt, ax, ay)
      ctx.restore()
    }

    ctx.restore()
  }

  const reduceMotionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null
  let reducedMotion = Boolean(reduceMotionQuery?.matches)

  function scheduleFrame() {
    if (disposed || !canvas.isConnected) return
    if (reducedMotion) {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      rafId = window.requestAnimationFrame(now => {
        rafId = 0
        drawScene(now)
      })
      return
    }
    if (!rafId) rafId = window.requestAnimationFrame(tick)
  }

  function tick(now) {
    rafId = 0
    if (disposed || !canvas.isConnected) return
    drawScene(now)
    if (!reducedMotion) rafId = window.requestAnimationFrame(tick)
  }

  const onMotionChange = ev => {
    reducedMotion = Boolean(ev.matches)
    scheduleFrame()
  }
  reduceMotionQuery?.addEventListener?.('change', onMotionChange)

  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => { resizeCanvas(); scheduleFrame() })
    : null
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement)
  resizeCanvas()
  scheduleFrame()

  function canvasCoords(ev) {
    const rect = canvas.getBoundingClientRect()
    return [ev.clientX - rect.left, ev.clientY - rect.top]
  }

  function findHit(cx, cy) {
    let best = null
    let bestDist = Infinity
    for (const h of hitTargets) {
      const d = Math.hypot(cx - h.x, cy - h.y)
      if (d <= h.r && d < bestDist) {
        best = h
        bestDist = d
      }
    }
    return best
  }

  const onPointerDown = ev => {
    dragging = { x: ev.clientX, y: ev.clientY, startPanX: persistedCam.panX, startPanY: persistedCam.panY, moved: 0 }
    canvas.setPointerCapture?.(ev.pointerId)
  }
  const onPointerMove = ev => {
    const [cx, cy] = canvasCoords(ev)
    if (dragging) {
      const dx = ev.clientX - dragging.x
      const dy = ev.clientY - dragging.y
      dragging.moved = Math.hypot(dx, dy)
      if (dragging.moved > 4) {
        persistedCam.panX = Math.max(-240, Math.min(240, dragging.startPanX + dx))
        persistedCam.panY = Math.max(-160, Math.min(160, dragging.startPanY + dy))
        if (reducedMotion) scheduleFrame()
      }
      return
    }
    const hit = findHit(cx, cy)
    hoveredMemberId = hit ? hit.memberId : ''
    canvas.classList.toggle('is-hover-agent', Boolean(hit))
    if (reducedMotion) scheduleFrame()
  }
  const onPointerUp = ev => {
    if (!dragging) return
    const moved = dragging.moved
    dragging = null
    if (moved <= 5) {
      const [cx, cy] = canvasCoords(ev)
      const hit = findHit(cx, cy)
      curSelectedId = hit ? (curSelectedId === hit.memberId ? '' : hit.memberId) : ''
      onSelectMember?.(curSelectedId)
      if (reducedMotion) scheduleFrame()
    }
  }
  const onWheel = ev => {
    ev.preventDefault()
    const delta = ev.deltaY > 0 ? -0.08 : 0.08
    persistedCam.zoom = Math.max(0.7, Math.min(1.65, Number((persistedCam.zoom + delta).toFixed(2))))
    if (reducedMotion) scheduleFrame()
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  onControlsReady?.({
    rotate() {
      persistedCam.yawIdx = (persistedCam.yawIdx + 1) % 4
      if (reducedMotion) scheduleFrame()
    },
    zoomIn() {
      persistedCam.zoom = Math.min(1.65, Number((persistedCam.zoom + 0.14).toFixed(2)))
      if (reducedMotion) scheduleFrame()
    },
    zoomOut() {
      persistedCam.zoom = Math.max(0.7, Number((persistedCam.zoom - 0.14).toFixed(2)))
      if (reducedMotion) scheduleFrame()
    },
    reset() {
      persistedCam.yawIdx = 0
      persistedCam.zoom = 1.0
      persistedCam.panX = 0
      persistedCam.panY = 0
      if (reducedMotion) scheduleFrame()
    },
    update({ sceneData: nextScene, selectedMemberId: nextId }) {
      currentScene = nextScene
      curSelectedId = nextId
      if (reducedMotion) scheduleFrame()
    },
  })

  return () => {
    disposed = true
    if (rafId) window.cancelAnimationFrame(rafId)
    ro?.disconnect()
    reduceMotionQuery?.removeEventListener?.('change', onMotionChange)
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('wheel', onWheel)
  }
}
