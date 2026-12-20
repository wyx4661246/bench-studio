import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { estimateRunCostUsd, executeToolCallsBatch, runNativeAgentLoop } from '../src/agent-loop.ts'
import { loadRepoAgentInstructions } from '../src/repo-instructions.ts'
import { inspectWorkspaceGitDiff, revertWorkspaceSliceCommit } from '../src/workspace-files.ts'
import { startApp } from '../src/server.ts'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

function extractToken(html: string): string {
  const m = html.match(/name="harness-session" content="([^"]+)"/)
  assert.ok(m?.[1], 'expected harness-session meta token')
  return m[1]
}

test('v49: parallel read-only tool batching runs reads concurrently, serializes writes, and tracks cache & cost telemetry', async () => {
  // 1. Unit concurrency proof: 3 read-only calls overlap in flight while write call waits until after reads finish
  let activeReads = 0
  let maxConcurrentReads = 0
  let writeSawActiveReads = false
  const order: string[] = []
  const batch = await executeToolCallsBatch(
    [
      { name: 'read_file', id: '1' },
      { name: 'grep_search', id: '2' },
      { name: 'find_files', id: '3' },
      { name: 'write_file', id: '4' },
      { name: 'read_file', id: '5' },
    ],
    async tc => {
      if (tc.name === 'write_file') {
        writeSawActiveReads = activeReads > 0
        order.push(`write:${tc.id}`)
        return `ok:${tc.id}`
      }
      activeReads++
      maxConcurrentReads = Math.max(maxConcurrentReads, activeReads)
      await new Promise(r => setTimeout(r, 40))
      activeReads--
      order.push(`read:${tc.id}`)
      return `ok:${tc.id}`
    },
  )
  assert.equal(batch.parallelBatches, 1)
  assert.equal(batch.parallelCalls, 3)
  assert.ok(maxConcurrentReads >= 2, `expected concurrent read execution, got max=${maxConcurrentReads}`)
  assert.equal(writeSawActiveReads, false, 'write_file must wait for preceding read batch to complete')
  assert.deepEqual(batch.results.map(r => r.result), ['ok:1', 'ok:2', 'ok:3', 'ok:4', 'ok:5'])

  // 2. Cost estimation math
  const costUncached = estimateRunCostUsd('deepseek-v4-flash', { promptTokens: 1_000_000, completionTokens: 100_000, cachedInputTokens: 0, callKind: 'real_remote_llm' })
  const costCached = estimateRunCostUsd('deepseek-v4-flash', { promptTokens: 1_000_000, completionTokens: 100_000, cachedInputTokens: 800_000, callKind: 'real_remote_llm' })
  assert.ok(costUncached > costCached && costCached > 0, `expected cached cost (${costCached}) < uncached (${costUncached})`)
  assert.equal(estimateRunCostUsd('qwen2.5-coder:14b', { totalTokens: 500_000, callKind: 'local_ollama' }), 0)

  // 3. E2E runNativeAgentLoop executes 3 parallel read calls & reports cacheHitRate + parallelToolBatches
  const ws = mkdtempSync(join(tmpdir(), 'bench-v49-loop-'))
  writeFileSync(join(ws, 'a.txt'), 'alpha-content')
  writeFileSync(join(ws, 'b.txt'), 'beta-content')
  let callTurn = 0
  const stub = createServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      callTurn++
      res.setHeader('Content-Type', 'application/json')
      if (callTurn === 1) {
        res.end(JSON.stringify({
          id: 'req-v49-1',
          model: 'deepseek-chat',
          usage: { prompt_tokens: 1000, completion_tokens: 80, total_tokens: 1080, prompt_cache_hit_tokens: 600 },
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                { id: 'c1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'a.txt' }) } },
                { id: 'c2', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'b.txt' }) } },
                { id: 'c3', type: 'function', function: { name: 'list_files', arguments: JSON.stringify({ path: '.' }) } },
              ],
            },
          }],
        }))
        return
      }
      assert.ok(body.includes('alpha-content') && body.includes('beta-content'))
      assert.ok(body.includes('a.txt') && !/(?:未知工具|unknown tool)/i.test(body), 'list_files must execute cleanly without unknown tool error')
      res.end(JSON.stringify({
        id: 'req-v49-2',
        model: 'deepseek-chat',
        usage: { prompt_tokens: 1200, completion_tokens: 40, total_tokens: 1240, prompt_cache_hit_tokens: 900 },
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'All parallel reads done.' } }],
      }))
    })
  })
  await new Promise<void>(r => stub.listen(0, '127.0.0.1', () => r()))
  const addr = stub.address()
  assert.ok(addr && typeof addr === 'object')
  const events: string[] = []
  try {
    const out = await runNativeAgentLoop({
      connection: {
        id: 'conn-v49-loop',
        name: 'Stub',
        protocol: 'openai',
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        credentialEnv: '',
        model: 'deepseek-chat',
        thinking: false,
        toolProfile: 'readonly',
      },
      systemPrompt: 'Test parallel reads.',
      userPrompt: 'Read files.',
      workspace: ws,
      onEvent: (_k, b) => events.push(b),
    })
    assert.equal(out.answer, 'All parallel reads done.')
    assert.equal(out.attestation.parallelToolBatches, 1)
    assert.equal(out.attestation.parallelToolCalls, 3)
    assert.equal(out.attestation.cachedInputTokens, 1500)
    assert.ok((out.attestation.cacheHitRate ?? 0) > 60)
    assert.ok(events.some(e => /(?:并行执行\s*3\s*项只读工具|Parallel.*3.*read)/i.test(e)))
  } finally {
    await new Promise<void>(r => stub.close(() => r()))
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v49: repo AGENTS.md/CLAUDE.md auto-loader, safe Git Diff inspector, non-destructive slice revert, and HTTP APIs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v49-repo-'))
  const outside = mkdtempSync(join(tmpdir(), 'bench-v49-out-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'bench-v49-data-'))
  const repoDir = join(root, 'demo-repo')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  writeFileSync(join(outside, 'secret.md'), 'OUTSIDE_ESCAPE_DATA')
  writeFileSync(join(repoDir, 'AGENTS.md'), '# Repo Rules\nAlways use strict ESM imports.\n')
  symlinkSync(join(outside, 'secret.md'), join(repoDir, 'CLAUDE.md'))
  writeFileSync(join(repoDir, 'src', 'index.mjs'), 'export const version = 1\n')
  git(repoDir, 'init', '-b', 'main')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

  // 1. Repo instructions loader reads AGENTS.md and blocks symlinked outside CLAUDE.md
  const inst = loadRepoAgentInstructions(repoDir)
  assert.equal(inst.files.length, 1)
  assert.equal(inst.files[0].path, 'AGENTS.md')
  assert.ok(inst.combinedPrompt.includes('strict ESM imports'))
  assert.ok(!inst.combinedPrompt.includes('OUTSIDE_ESCAPE_DATA'))

  // 2. Make a real second commit, then inspect commit-range diff & working-tree diff (ignoring .env secret)
  writeFileSync(join(repoDir, 'src', 'index.mjs'), 'export const version = 2\nexport const feature = "diff-ok"\n')
  writeFileSync(join(repoDir, 'src', 'helper.mjs'), 'export const add = (a, b) => a + b\n')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'slice-2')
  const slice2Sha = git(repoDir, 'rev-parse', 'HEAD')

  const rangeDiff = inspectWorkspaceGitDiff(repoDir, { baseRef: 'HEAD~1', headRef: 'HEAD' })
  assert.equal(rangeDiff.isGitRepo, true)
  assert.equal(rangeDiff.mode, 'commit_range')
  assert.equal(rangeDiff.files.length, 2)
  assert.ok(rangeDiff.files.some(f => f.path === 'src/index.mjs' && f.diff.includes('+export const version = 2')))

  // Add untracked code file + sensitive .env file (must be filtered out)
  writeFileSync(join(repoDir, 'src', 'draft.mjs'), 'export const draft = true\n')
  writeFileSync(join(repoDir, '.env'), 'SECRET_KEY=never_show_in_diff\n')
  const wtDiff = inspectWorkspaceGitDiff(repoDir)
  assert.equal(wtDiff.mode, 'working_tree')
  assert.ok(wtDiff.files.some(f => f.path === 'src/draft.mjs' && f.status === '?' && f.diff.includes('+export const draft = true')))
  assert.ok(!wtDiff.files.some(f => f.path === '.env'), 'sensitive .env must never appear in git diff output')

  // Dirty tree must reject safe revert before touching git history
  assert.throws(() => revertWorkspaceSliceCommit(repoDir, slice2Sha), /未提交变更|uncommitted/i)

  // Clean untracked files and execute non-destructive git revert
  rmSync(join(repoDir, 'src', 'draft.mjs'))
  rmSync(join(repoDir, '.env'))
  const rev = revertWorkspaceSliceCommit(repoDir, slice2Sha)
  assert.equal(rev.ok, true)
  assert.ok(rev.newHeadSha.length >= 7)
  assert.equal(readFileSync(join(repoDir, 'src', 'index.mjs'), 'utf8').trim(), 'export const version = 1')

  // 3. HTTP E2E: /cmdk.js, /api/files (repoInstructions), /api/git-diff, /api/board (usage cost/cache + repoInstructions)
  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(`${app.url}/`)).text()
    const token = extractToken(html)
    assert.ok(html.includes('id="cmdk-dialog"'))
    const cmdkRes = await fetch(`${app.url}/cmdk.js`)
    assert.equal(cmdkRes.status, 200)
    const headers = {
      'x-harness-session': token,
      'x-harness-studio': 'default',
      'Content-Type': 'application/json',
      Origin: app.url,
    }
    const createRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'project',
        commandId: 'cmd-v49-proj',
        projectId: 'proj-v49',
        args: { name: 'V49 Diff Demo', rootDirectory: repoDir, expectedRevision: 0, sourceDirectories: [] },
      }),
    })
    assert.equal(createRes.status, 200)

    const boardRes = await fetch(`${app.url}/api/board?project=proj-v49`, { headers })
    assert.equal(boardRes.status, 200)
    const board = await boardRes.json() as {
      usage: { cacheHitRate: number; estimatedCostUsd: number; byMember: unknown[] }
      repoInstructions: { path: string }[]
    }
    assert.equal(typeof board.usage.cacheHitRate, 'number')
    assert.equal(typeof board.usage.estimatedCostUsd, 'number')
    assert.ok(Array.isArray(board.usage.byMember))
    assert.ok(board.repoInstructions.some(f => f.path === 'AGENTS.md'))

    const diffRes = await fetch(`${app.url}/api/git-diff?project=proj-v49&base=HEAD~1&head=HEAD`, { headers })
    assert.equal(diffRes.status, 200)
    const diffJson = await diffRes.json() as { isGitRepo: boolean; mode: string; files: { path: string }[] }
    assert.equal(diffJson.isGitRepo, true)
    assert.equal(diffJson.mode, 'commit_range')
    assert.ok(diffJson.files.some(f => f.path === 'src/index.mjs'))

    // Strict CSP check: zero inline style attributes and zero direct .style. mutations across UI files
    const repoRoot = new URL('..', import.meta.url).pathname
    for (const uiFile of ['src/ui/cmdk.js', 'src/ui/files-view.js', 'src/ui/build-view.js', 'src/ui/app.js', 'src/ui/index.html']) {
      const src = readFileSync(join(repoRoot, uiFile), 'utf8')
      assert.equal(/\sstyle\s*=/.test(src), false, `${uiFile} must have zero inline style attributes`)
      if (uiFile.endsWith('.js')) {
        assert.equal(/\.style\./.test(src), false, `${uiFile} must have zero .style. mutations`)
      }
    }
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
})
