import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startApp } from '../src/server.ts'
import {
  listWorkspaceFiles,
  openWorkspacePathOnHost,
  readWorkspaceFile,
  resolveContainedProjectPath,
} from '../src/workspace-files.ts'

test('v0.46 workspace-files enforces strict containment, skips secrets/build dirs, detects binaries, and validates host open', t => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v46-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const projDir = join(root, 'my-app')
  const outsideFile = join(root, 'outside-secret.txt')
  writeFileSync(outsideFile, 'TOP_SECRET=1\n')

  mkdirSync(join(projDir, 'src'), { recursive: true })
  mkdirSync(join(projDir, 'docs'), { recursive: true })
  mkdirSync(join(projDir, 'test'), { recursive: true })
  mkdirSync(join(projDir, '.git'), { recursive: true })
  mkdirSync(join(projDir, 'node_modules', 'pkg'), { recursive: true })

  writeFileSync(join(projDir, 'README.md'), '# My App\n\nOverview text\n')
  writeFileSync(join(projDir, 'src', 'server.mjs'), 'export const port = 3000\nconsole.log(port)\n')
  writeFileSync(join(projDir, 'test', 'smoke.test.mjs'), 'import test from "node:test"\n')
  writeFileSync(join(projDir, 'docs', '01-prd.md'), '# PRD\n')
  writeFileSync(join(projDir, '.env'), 'API_KEY=should-never-leak\n')
  writeFileSync(join(projDir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(projDir, 'node_modules', 'pkg', 'index.js'), 'module.exports = {}\n')
  writeFileSync(join(projDir, 'src', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
  symlinkSync(outsideFile, join(projDir, 'src', 'escape-link.txt'))

  const listed = listWorkspaceFiles(projDir)
  const paths = listed.map(e => e.path)
  assert.ok(paths.includes('README.md'))
  assert.ok(paths.includes('src/server.mjs'))
  assert.ok(paths.includes('test/smoke.test.mjs'))
  assert.ok(paths.includes('docs/01-prd.md'))
  assert.equal(paths.some(p => p.includes('.env')), false, 'must skip .env secret files')
  assert.equal(paths.some(p => p.includes('.git')), false, 'must skip .git directory')
  assert.equal(paths.some(p => p.includes('node_modules')), false, 'must skip node_modules')

  const codeContent = readWorkspaceFile([projDir], 'src/server.mjs')
  assert.equal(codeContent.isBinary, false)
  assert.equal(codeContent.language, 'javascript')
  assert.equal(codeContent.lines, 3)
  assert.match(codeContent.content, /export const port = 3000/)

  const binContent = readWorkspaceFile([projDir], 'src/logo.png')
  assert.equal(binContent.isBinary, true)
  assert.equal(binContent.content, '')

  assert.throws(() => resolveContainedProjectPath([projDir], '../outside-secret.txt'), /安全拦截/)
  assert.throws(() => resolveContainedProjectPath([projDir], '.env'), /安全拦截/)
  assert.throws(() => resolveContainedProjectPath([projDir], 'src/escape-link.txt'), /符号链接指向项目目录之外/)

  const prevDisable = process.env.BENCH_DISABLE_HOST_OPEN
  process.env.BENCH_DISABLE_HOST_OPEN = '1'
  t.after(() => {
    if (prevDisable === undefined) delete process.env.BENCH_DISABLE_HOST_OPEN
    else process.env.BENCH_DISABLE_HOST_OPEN = prevDisable
  })
  const revealRes = openWorkspacePathOnHost([projDir], 'src/server.mjs', 'reveal')
  assert.equal(revealRes.ok, true)
  assert.equal(revealRes.dryRun, true)
  assert.equal(revealRes.path, 'src/server.mjs')
  const rootOpenRes = openWorkspacePathOnHost([projDir], '', 'reveal')
  assert.equal(rootOpenRes.path, '.')
})

test('v0.46 HTTP API serves files-view, /api/files, /api/file-content, openProjectFile, and uploaded brief sources with zero inline styles', async t => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v46-http-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const projDir = join(root, 'demo-proj')
  mkdirSync(join(projDir, 'src'), { recursive: true })
  writeFileSync(join(projDir, 'src', 'app.mjs'), 'export function hello() { return "world" }\n')
  writeFileSync(join(projDir, '.env'), 'SECRET=123\n')

  const prevDisable = process.env.BENCH_DISABLE_HOST_OPEN
  process.env.BENCH_DISABLE_HOST_OPEN = '1'
  t.after(() => {
    if (prevDisable === undefined) delete process.env.BENCH_DISABLE_HOST_OPEN
    else process.env.BENCH_DISABLE_HOST_OPEN = prevDisable
  })

  const app = await startApp(join(root, 'data'))
  t.after(() => app.close())

  const html = await fetch(app.url).then(r => r.text())
  const token = /content="([a-f0-9]{64})"/.exec(html)?.[1]
  assert.ok(token)

  for (const assetPath of ['/files-view.js', '/markdown.js', '/diagrams.js', '/build-view.js']) {
    const res = await fetch(app.url + assetPath)
    assert.equal(res.status, 200, `${assetPath} must be served with HTTP 200`)
    const body = await res.text()
    assert.equal(body.includes('style="'), false, `${assetPath} must maintain zero inline style attributes`)
  }

  const callJson = async (urlPath: string, payload?: Record<string, unknown>, expected = 200) => {
    const res = await fetch(app.url + urlPath, {
      method: payload ? 'POST' : 'GET',
      headers: {
        'x-harness-session': token,
        ...(payload ? { 'content-type': 'application/json', origin: app.url } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    })
    const data = await res.json()
    assert.equal(res.status, expected, JSON.stringify(data))
    return data
  }

  await callJson('/api/action', {
    action: 'project',
    commandId: 'c-proj',
    projectId: 'p-files',
    args: { name: '文件工作台测试', rootDirectory: projDir, sourceDirectories: [projDir] },
  })

  const filesResp = await callJson('/api/files?project=p-files')
  assert.ok(filesResp.entries.some((e: { path: string }) => e.path === 'src/app.mjs'))
  assert.equal(filesResp.entries.some((e: { path: string }) => e.path === '.env'), false)

  const contentResp = await callJson('/api/file-content?project=p-files&path=src/app.mjs')
  assert.equal(contentResp.path, 'src/app.mjs')
  assert.match(contentResp.content, /return "world"/)

  await callJson('/api/file-content?project=p-files&path=../outside.txt', undefined, 400)
  await callJson('/api/file-content?project=p-files&path=.env', undefined, 400)

  const opened = await callJson('/api/action', {
    action: 'openProjectFile',
    commandId: 'c-open',
    projectId: 'p-files',
    args: { path: 'src/app.mjs', mode: 'editor' },
  })
  assert.equal(opened.ok, true)
  assert.equal(opened.path, 'src/app.mjs')

  const uploaded = await callJson('/api/action', {
    action: 'addBriefSource',
    commandId: 'c-upload',
    projectId: 'p-files',
    args: { category: 'upload', label: 'requirements.md', body: '# 上传需求文档\n支持订单导出' },
  })
  assert.equal(uploaded.status, 'model')
  assert.equal(uploaded.category, 'upload')

  const indexHtml = readFileSync(new URL('../src/ui/index.html', import.meta.url), 'utf8')
  assert.ok(indexHtml.includes('id="dsh-file-picker"'), 'index.html must include local file upload input')
})
