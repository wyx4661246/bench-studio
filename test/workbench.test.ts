import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { test } from 'node:test'
import { startApp } from '../src/server.ts'

function git(directory: string, ...args: string[]) {
  return execFileSync('git',['-C',directory,'-c','core.hooksPath=/dev/null','-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trimEnd()
}

test('workspace HTTP entry runs a real candidate through approval, checks and export', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'harness-workbench-')))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const repo = join(root,'repository')
  mkdirSync(repo)
  git(repo,'init','--initial-branch=main','--template=')
  writeFileSync(join(repo,'app.txt'),'before\n')
  writeFileSync(join(repo,'contract.txt'),'locked\n')
  git(repo,'add','.')
  git(repo,'commit','-m','baseline')
  const app = await startApp(join(root,'data'))
  t.after(() => app.close())
  await assert.rejects(startApp(join(root,'data')),/已有运行/)
  const page = await fetch(app.url).then(response=>response.text())
  const token = /content="([a-f0-9]{64})"/.exec(page)?.[1]
  assert.ok(token)
  assert.equal((await fetch(app.url+'/api/projects')).status,403)

  let count = 0
  async function call(path: string, data?: Record<string, unknown>, expected=200) {
    const res = await fetch(app.url+path,{
      method:data?'POST':'GET',headers:{'x-harness-session':token as string,
        ...(data ? {'content-type':'application/json',origin:app.url} : {})},
      body:data ? JSON.stringify(data) : undefined,
    })
    const result = await res.json()
    assert.equal(res.status,expected,JSON.stringify(result))
    return result
  }
  const act = (action: string,args: Record<string,unknown>,expected=200) =>
    call('/api/action',{action,args,projectId:'study',commandId:'test-'+String(++count)},expected)
  const board = () => call('/api/board?project=study')
  async function awaitState(read: () => Promise<string>, status: string) {
    const deadline = Date.now()+10000
    let current = ''
    while (Date.now()<deadline) {
      current = await read()
      if (current === status) return
      if (current === 'failed' || current === 'stale') break
      await setTimeout(100)
    }
    assert.equal(current,status,JSON.stringify(await board()))
  }

  await act('project',{name:'雅思写作',rootDirectory:root,sourceDirectories:[root]})
  await act('repo',{repoId:'web',directory:repo,baselineBranch:'main'})
  await act('command',{repoId:'web',id:'checks',executable:'/usr/bin/grep',args:['-qx','checked','app.txt']})
  // The manual-commit lane intentionally requires no API access or provider execution.
  await act('executor',{id:'local-reviewer',kind:'opencode',executable:process.execPath,credentialEnv:'OPENCODE_API_KEY'})
  await act('role',{id:'developer',title:'研发',instructions:'在方案范围内提交',executorId:'local-reviewer',model:'test/local'})
  await act('member',{id:'lin',name:'林晓',roleId:'developer',roleVersion:1,grants:{web:'write'}})
  const source = await act('source',{label:'原始要求',origin:'受邀试用',body:'验收时检查页面结果'})
  await act('confirmSource',{id:source.id,digest:source.digest,scope:'local'})
  assert.equal((await call('/api/sources?project=study&q=页面')).length,1)

  const message = await act('post',{kind:'feature',title:'更新页面内容',body:'验收后才允许导出',memberId:'lin'})
  const kickoff = await act('meeting',{title:'试用范围',kind:'kickoff',triggerId:'launch-1',notes:'验收内容'})
  assert.equal((await act('meeting',{title:'试用范围',kind:'kickoff',triggerId:'launch-1',notes:'验收内容'})).id,kickoff.id)
  await act('decideMeeting',{id:kickoff.id,decisions:[{id:'P-01',body:'用户可看到新版内容'}]})
  const scenario = await act('scenario',{commitmentId:'P-01',body:'打开页面可见新版内容'})
  const proposal = { issueId:message.issueId,description:'仅修改页面文件',scenarios:[scenario.id],
    rules:[{repoId:'web',paths:['app.txt'],anchors:['contract.txt'],checks:[{id:'checks',version:1}]}] }
  const superseded = await act('spec',proposal)
  const proposed = await act('spec',proposal)
  await act('decideSpec',{id:superseded.id,digest:superseded.digest,approve:true},400)
  await act('decideSpec',{id:proposed.id,digest:proposed.digest,approve:true})
  const task = await act('task',{issueId:message.issueId,repoId:'web',title:'完成页面修订'})

  git(repo,'switch','-c','candidate')
  writeFileSync(join(repo,'app.txt'),'checked\n')
  writeFileSync(join(repo,'contract.txt'),'out of scope\n')
  git(repo,'commit','-am','test rejection')
  const bad = await act('run',{taskId:task.id,commit:git(repo,'rev-parse','HEAD')})
  const runDetail = (id: string) => call('/api/run?project=study&id='+id)
  await awaitState(async ()=>(await runDetail(bad.id)).status,'failed')
  assert.match((await runDetail(bad.id)).detail,/超出方案写入范围/)

  git(repo,'checkout','main','--','contract.txt')
  git(repo,'commit','-m','restore contract')
  const expectedCommit = git(repo,'rev-parse','HEAD')
  await act('run',{taskId:task.id,commit:expectedCommit,sources:[source.id]},400)
  const run = await act('run',{taskId:task.id,commit:expectedCommit})
  await awaitState(async ()=>(await runDetail(run.id)).status,'ready')
  const receipt = await runDetail(run.id)
  assert.equal(receipt.commit_sha,expectedCommit)
  assert.equal(receipt.checks[0].passed,1)
  assert.equal(receipt.checks[0].commit_sha,expectedCommit)
  await act('reviewRun',{id:run.id,approve:true})
  const release = await act('release',{runs:[run.id],destination:root,notes:'更新内容',rollback:'回到基线'})
  await act('decideRelease',{id:release.id,digest:release.digest,approve:true})
  await awaitState(async ()=>(await board()).releases[0].state,'exported')
  const bundle = JSON.parse(readFileSync(join(root,`harness-release-${release.id}.json`),'utf8'))
  assert.equal(bundle.manifest.artifacts[0].commit,expectedCommit)
  assert.match(bundle.patches[0].patch,/\+checked/)
  const nextKickoff = await act('meeting',{kind:'kickoff',triggerId:'launch-2',title:'范围修订',notes:'重新确认范围'})
  await act('decideMeeting',{id:nextKickoff.id,decisions:[{id:'P-01',body:'新版承诺'}]})
  await act('release',{runs:[run.id],destination:root,notes:'旧证据',rollback:'恢复'},400)
  assert.equal((await board()).commitments[0].version,2)
  await app.close()
})

test('multi-repository release requires a tested combination and the queue honors a complaint pause', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'harness-combination-')))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const app = await startApp(join(root,'data'))
  t.after(() => app.close())
  const store = app.store
  let command = 0
  const key = () => 'cmd-'+String(++command)
  const act = (action: string,args: Record<string,unknown>) => store.dispatch('study',action,key(),args) as {id:string;issueId:string;digest:string}
  store.saveProject({commandId:key(),projectId:'study',expectedRevision:0,name:'Study',rootDirectory:root,sourceDirectories:[]})
  let gitRoot = ''
  const commits: Record<string,string> = {}
  for (const repoId of ['web','api']) {
    gitRoot = join(root,repoId)
    mkdirSync(gitRoot)
    git(gitRoot,'init','--initial-branch=main','--template=')
    writeFileSync(join(gitRoot,'app.txt'),'before\n')
    git(gitRoot,'add','.')
    git(gitRoot,'commit','-m','baseline')
    store.bindRepository({commandId:key(),projectId:'study',expectedRevision:0,repoId,directory:gitRoot,baselineBranch:'main'})
    git(gitRoot,'switch','-c','candidate')
    writeFileSync(join(gitRoot,'app.txt'),'candidate\n')
    git(gitRoot,'commit','-am','implementation')
    commits[repoId]=git(gitRoot,'rev-parse','HEAD')
    act('command',{repoId,id:'check',executable:'/usr/bin/grep',args:['-qx','candidate','app.txt']})
  }
  const testIntegration = "const f=require('node:fs'); const runs=JSON.parse(process.env.HARNESS_CANDIDATES_JSON); if(runs.length!==2 || !runs.every(r=>f.readFileSync(r.workspace+'/app.txt','utf8')==='candidate\\n')) process.exit(1)"
  act('command',{repoId:'web',id:'integration',executable:process.execPath,args:['-e',testIntegration]})
  act('command',{repoId:'web',id:'slow',executable:'/bin/sleep',args:['3']})
  act('executor',{id:'local',kind:'opencode',executable:process.execPath,credentialEnv:'OPENCODE_API_KEY',version:'local',probe:{}})
  act('role',{id:'engineer',title:'研发',instructions:'按批准版本交付',executorId:'local',model:'local/test'})
  act('member',{id:'yuan',name:'阿远',roleId:'engineer',roleVersion:1,grants:{web:'write',api:'write'},concurrency:2})

  function openWork(title: string,rules: unknown[]) {
    const issueId = act('post',{kind:'feature',title,body:title}).issueId
    const spec = act('spec',{issueId,description:title,rules})
    act('decideSpec',{id:spec.id,digest:spec.digest,approve:true})
    return issueId
  }
  const rule = (repoId: string,name='check') => ({repoId,paths:['app.txt'],checks:[{id:name,version:1}]})
  async function until(read:()=>unknown,status:string) {
    const deadline = Date.now()+10000
    while (Date.now()<deadline) {
      const value = read()
      if (value===status) return
      if (value==='failed' || value==='unknown') break
      await setTimeout(80)
    }
    assert.equal(read(),status,JSON.stringify(store.board('study').runs))
  }
  const issueId = openWork('两个工程一起发布',[rule('web'),rule('api')])
  const runIds = []
  for (const repoId of ['web','api']) {
    const task = act('task',{issueId,repoId,title:repoId})
    runIds.push(act('run',{taskId:task.id,commit:commits[repoId]}).id)
  }
  for (const id of runIds) {
    await until(()=>store.runtimeStatus(id),'ready')
    act('reviewRun',{id,approve:true})
  }
  const request = {runs:runIds,destination:root,notes:'一致发布',rollback:'恢复基线'}
  assert.throws(()=>act('release',request),/需要登记命令/)
  const integration = act('integration',{runs:runIds,repoId:'web',id:'integration',version:1})
  await until(()=>store.board('study').integrations.find(row=>row.id===integration.id)?.state,'passed')
  assert.ok(act('release',request).digest)

  const longTask = act('task',{issueId:openWork('长任务',[rule('web','slow')]),repoId:'web',title:'原任务'})
  const longRun = act('run',{taskId:longTask.id,commit:commits.web})
  await until(()=>store.runtimeStatus(longRun.id),'running')
  const complaint = act('feedback',{title:'优先处理客诉',source:'试用反馈',externalId:'X-17',version:'pilot',body:'需要先处理此问题'})
  assert.equal(act('feedback',{title:'优先处理客诉',source:'试用反馈',externalId:'X-17',version:'pilot',body:'重复上报'}).issueId,complaint.issueId)
  const interruption = act('interrupt',{runId:longRun.id,issueId:complaint.issueId,reason:'占用研发名额，停止后再切换'})
  act('decideInterrupt',{id:interruption.id,approve:true})
  await until(()=>store.runtimeStatus(longRun.id),'paused')
  assert.equal(store.run('study',longRun.id).resume_commit,commits.web)
  const resumed = act('run',{taskId:longTask.id,resume:longRun.id})
  await until(()=>store.runtimeStatus(resumed.id),'ready')
  assert.equal(store.run('study',resumed.id).commit_sha,commits.web)
  act('operationsPlan',{id:'weekly',title:'每周复盘',intervalHours:1})
  const due = Number(store.board('study').operations[0].next_due)
  const backfill = due+10_000_000
  store.tickPlans(backfill)
  store.tickPlans(backfill)
  assert.equal(store.board('study').meetings.filter(row=>row.kind==='retro').length,1)
  assert.ok(Number(store.board('study').operations[0].next_due)>backfill)
  await app.close()
})
