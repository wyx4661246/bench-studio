import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { runLocalBrowserScenario } from '../src/quality-gates.ts'
import { renderStructuredPrdMarkdown } from '../src/team-store.ts'
import type { Spec } from '../src/contracts.ts'

test('v0.13 runLocalBrowserScenario blocks external hosts and executes real fill/click/assert flows on localhost Chrome CDP', async () => {
  await assert.rejects(
    () => runLocalBrowserScenario('https://example.com/'),
    /仅允许 http:\/\/127\.0\.0\.1 或 http:\/\/localhost/,
  )
  await assert.rejects(
    () => runLocalBrowserScenario('http://example.com/'),
    /禁止内置 browser_interact 访问外部域名/,
  )

  const pageHtml = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>大麦交互自测页</title></head>
<body>
  <h1>演出选座</h1>
  <input id="buyer" placeholder="用户名" />
  <button id="seat-a1" type="button">A1 可选</button>
  <button id="submit-btn" type="button">确认锁座</button>
  <div id="status">未选座</div>
  <script>
    let picked = '';
    document.getElementById('seat-a1').addEventListener('click', () => {
      picked = 'A1';
      document.getElementById('status').textContent = '已选中 A1';
    });
    document.getElementById('submit-btn').addEventListener('click', () => {
      const user = document.getElementById('buyer').value.trim();
      document.getElementById('status').textContent = user && picked ? ('已锁座 ' + picked + ' · ' + user) : '信息不完整';
    });
  </script>
</body>
</html>`
  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(pageHtml)
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  try {
    const res = await runLocalBrowserScenario(`http://127.0.0.1:${port}/`, [
      { action: 'fill', selector: '#buyer', value: 'buyer01' },
      { action: 'click', selector: '#seat-a1' },
      { action: 'assert_text', selector: '#status', text: '已选中 A1' },
      { action: 'click', selector: '#submit-btn' },
      { action: 'assert_text', selector: '#status', text: '已锁座 A1 · buyer01' },
      { action: 'snapshot', selector: '#status' },
    ])
    assert.equal(res.ok, true, `Browser scenario failed: ${JSON.stringify(res)}`)
    assert.equal(res.consoleErrors.length, 0)
    assert.equal(res.pageErrors.length, 0)
    assert.equal(res.steps.length, 6)
    assert.equal(res.steps.every(s => s.ok), true)
    assert.match(res.domSample, /已锁座 A1 · buyer01/)
  } finally {
    srv.close()
  }
})

test('v0.13 renderStructuredPrdMarkdown renders research-backed Design System with color tokens & anti-patterns', () => {
  const spec: Spec = {
    description: '高对比演出票务平台方案。',
    rules: [{ repoId: 'app', baseline: 'abc', paths: ['src', 'docs'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
    scenarios: [],
    designSystem: {
      aestheticDirection: '浅底高对比票务视觉，以品牌品红强调抢票 CTA，数字金额与倒计时严格使用等宽字体',
      designReferences: ['大麦网选座图采用高辨识度三态色块 + 悬浮底部确认条', '猫眼演出详情页固定顶部演出摘要与票档价格标签'],
      colorTokens: [
        { name: '--brand-primary', value: '#FF1268', usage: '主抢票按钮与品牌高亮' },
        { name: '--seat-locked', value: '#F59E0B', usage: '15 分钟锁定倒计时与锁定座位态' },
      ],
      typographyAndSpacing: '14px 正文 + 22px 页面主标题 + tabular-nums 金额与倒计时',
      navigationLayout: '顶部 56px 固定导航（演出/我的订单/运营后台/登录态）+ 主区 1200px 居中容器',
      componentGuidelines: ['座位图带清晰图例条，不可售座位禁用鼠标指针并降饱和度', '底部悬浮确认条实时展示已选座号、总价与倒计时'],
      antiPatterns: ['禁止使用 window.alert/confirm/prompt 原生弹窗', '禁止滥用紫蓝霓虹渐变 AI 模板风'],
    },
  }
  const md = renderStructuredPrdMarkdown(spec, 1)
  assert.match(md, /### 3\.4 产品视觉与交互设计规范（Design System）/)
  assert.match(md, /`--brand-primary` \| `#FF1268`/)
  assert.match(md, /竞品设计借鉴亮点/)
  assert.match(md, /🚫 禁止滥用紫蓝霓虹渐变 AI 模板风/)
})
