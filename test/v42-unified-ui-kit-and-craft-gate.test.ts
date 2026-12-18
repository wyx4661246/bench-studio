import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DESIGN_PRESETS } from '../src/design-presets.ts'
import { runDesignCraftGate } from '../src/quality-gates.ts'
import { startApp } from '../src/server.ts'
import { discoverSkills } from '../src/skills-loader.ts'
import {
  buildStitchDesignMarkdown,
  inferDomainNavigationArchetype,
  materializeProjectUiKit,
  readCanonicalUiKitCss,
  readCanonicalUiKitJs,
} from '../src/ui-kit.ts'

test('v0.42 ui-kit respects write-scope fence, materializes Geist/Linear primitives & Stitch DESIGN.md, and registers builtin skill', t => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v42-uikit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  // Narrow write-scope must never leak unexpected files outside allowedPaths
  const narrow = materializeProjectUiKit(dir, {
    preset: DESIGN_PRESETS['ops-console'],
    projectName: '窄范围测试',
    allowedPaths: ['app.txt'],
  })
  assert.equal(narrow.materializedFiles.length, 0)
  assert.equal(existsSync(join(dir, 'public', 'ui-kit', 'ui-kit.css')), false)

  // Full-stack write-scope materializes ui-kit.css, ui-kit.js and docs/DESIGN.md
  const full = materializeProjectUiKit(dir, {
    preset: DESIGN_PRESETS['ops-console'],
    projectName: '智能运营风控台',
    allowedPaths: ['src', 'public', 'docs'],
  })
  assert.deepEqual(full.materializedFiles.sort(), [
    'docs/DESIGN.md',
    'public/ui-kit/ui-kit.css',
    'public/ui-kit/ui-kit.js',
  ])

  const css = readFileSync(join(dir, 'public', 'ui-kit', 'ui-kit.css'), 'utf8')
  assert.match(css, /\.ds-btn-primary\b/)
  assert.match(css, /\.ds-kpi-strip\b/)
  assert.match(css, /\.ds-shell-sidebar\b/)
  assert.match(css, /\[data-ds-skin="commerce-grid"\]/)

  const designMd = buildStitchDesignMarkdown(DESIGN_PRESETS['crisp-saas'], 'Acme SaaS')
  for (const sec of ['## 1. Overview', '## 2. Colors', '## 3. Typography', '## 4. Elevation', '## 5. Components', "## 6. Do's and Don'ts"]) {
    assert.ok(designMd.includes(sec), `DESIGN.md missing section ${sec}`)
  }

  assert.equal(inferDomainNavigationArchetype('电商零售商品购物车', 'commerce-grid').id, 'commerce-transaction')
  assert.equal(inferDomainNavigationArchetype('三端智能客服与坐席协同', 'crisp-saas').id, 'multi-portal-workspace')

  const skills = discoverSkills(dir, false)
  const uiSkill = skills.find(s => s.name === 'ui-component-primitives')
  assert.ok(uiSkill, 'builtin ui-component-primitives skill must be registered')
  assert.match(uiSkill.content, /\.ds-btn-primary/)
  assert.match(uiSkill.content, /renderSafeMarkdown/)
})

test('v0.42 Chrome CDP Design Craft Gate catches AI UI slop and passes clean Geist/Linear ui-kit & Bench Studio UI', async t => {
  const uiKitCss = readCanonicalUiKitCss()
  const uiKitJs = readCanonicalUiKitJs()

  const slopHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Slop UI</title>
  <style>
    body { margin: 0; font-family: sans-serif; background: #ffffff; color: #111827; }
    .topbar { height: 52px; background: linear-gradient(90deg, #7c3aed, #ec4899); color: #fff; padding: 12px; }
    .layout { display: flex; padding: 20px; gap: 16px; }
    aside.floating-sidebar { width: 200px; background: #0f172a; color: #fff; border-radius: 18px; padding: 16px; }
    .outer-card { border: 1px solid #cbd5e1; padding: 16px; border-radius: 12px; }
    .mid-card { border: 1px solid #cbd5e1; padding: 16px; border-radius: 12px; }
    .inner-card { border: 1px solid #cbd5e1; border-left: 4px solid #2563eb; padding: 14px; border-radius: 10px; }
    .washed-btn { background: #ffffff; color: #cbd5e1; border: 1px solid #e2e8f0; padding: 6px 12px; }
    .modal-foot { display: flex; gap: 8px; margin-top: 12px; }
    .btn-primary { background: #2563eb; color: #fff; padding: 6px 12px; border: 0; }
  </style></head><body>
    <header class="topbar">AI 客服平台</header>
    <div class="layout">
      <aside class="floating-sidebar">悬浮圆角黑岛导航</aside>
      <div class="outer-card">
        <div class="mid-card">
          <div class="inner-card">
            <p class="msg-bubble">您需要提供**纳税人识别号与开票信息**，提交后不可修改。</p>
            <button class="washed-btn" type="button">低对比度灰按钮</button>
            <div class="modal-foot">
              <button class="btn-primary" type="button">主按钮一</button>
              <button class="btn-primary" type="button">主按钮二</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </body></html>`

  const cleanHtml = `<!doctype html><html lang="zh-CN" data-ds-skin="crisp-saas"><head><meta charset="utf-8"><title>Clean Geist UI</title>
  <link rel="stylesheet" href="/ui-kit.css"></head><body>
    <header class="ds-topbar">
      <strong>可信 RAG 智能客服</strong>
      <nav class="ds-seg" role="tablist">
        <button class="ds-seg-btn is-active" type="button">客户会话</button>
        <button class="ds-seg-btn" type="button">管理后台</button>
      </nav>
    </header>
    <div class="ds-shell-sidebar">
      <aside class="ds-sidebar-rail">
        <button class="ds-btn ds-btn-ghost" type="button">知识库管理</button>
      </aside>
      <main style="padding:20px;display:grid;gap:16px">
        <section class="ds-kpi-strip">
          <div class="ds-kpi-cell"><span class="ds-kpi-label">首字延迟 P95</span><strong class="ds-kpi-value">380 ms</strong></div>
          <div class="ds-kpi-cell"><span class="ds-kpi-label">自动解决率</span><strong class="ds-kpi-value">84.2%</strong></div>
        </section>
        <div id="bubbleHost" class="ds-surface"></div>
        <div class="ds-dialog-foot">
          <button class="ds-btn ds-btn-ghost" type="button">取消</button>
          <button class="ds-btn ds-btn-secondary" type="button">测试探针</button>
          <button class="ds-btn ds-btn-primary" type="button">保存生效</button>
        </div>
      </main>
    </div>
    <script type="module">
      import { renderSafeMarkdown } from '/ui-kit.js';
      document.getElementById('bubbleHost').innerHTML = renderSafeMarkdown('您需要提供**纳税人识别号与开票信息**，提交后 \`2 个工作日\` 内推送。');
    </script>
  </body></html>`

  const srv = createServer((req, res) => {
    if (req.url === '/ui-kit.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' })
      return res.end(uiKitCss)
    }
    if (req.url === '/ui-kit.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      return res.end(uiKitJs)
    }
    if (req.url === '/slop') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(slopHtml)
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(cleanHtml)
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  t.after(() => srv.close())
  const port = (srv.address() as { port: number }).port

  const slopAudit = await runDesignCraftGate(`http://127.0.0.1:${port}/slop`)
  assert.equal(slopAudit.ok, false, `Expected slop UI to fail DesignCraftGate: ${JSON.stringify(slopAudit)}`)
  assert.ok(slopAudit.rawMarkdownHits.length >= 1, 'must catch raw **Markdown** stars')
  assert.ok(slopAudit.lowContrastHits.length >= 1, 'must catch low-contrast button text')
  assert.ok(slopAudit.buttonCraftHits.length >= 1, 'must catch duplicate primary CTAs in modal footer')
  assert.ok(slopAudit.structuralSlopHits.length >= 2, 'must catch nested Russian-doll cards, side-stripe, purple-pink gradient, and floating dark island sidebar')

  const cleanAudit = await runDesignCraftGate(`http://127.0.0.1:${port}/clean`)
  assert.equal(cleanAudit.ok, true, `Expected clean Geist/Linear UI to pass DesignCraftGate: ${JSON.stringify(cleanAudit)}`)

  // Verify Bench Studio's own refactored UI passes DesignCraftGate & strict CSP!
  const appDir = mkdtempSync(join(tmpdir(), 'harness-v42-studio-'))
  t.after(() => rmSync(appDir, { recursive: true, force: true }))
  const app = await startApp(appDir)
  t.after(() => app.close())

  const kitRes = await fetch(`${app.url}/ui-kit.css`)
  assert.equal(kitRes.status, 200)
  const studioAudit = await runDesignCraftGate(`${app.url}/`)
  assert.equal(studioAudit.ok, true, `Bench Studio own UI must pass DesignCraftGate: ${JSON.stringify(studioAudit)}`)
})
