import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { analysisPacket, reviewAnalysis } from '../src/analysis-loop.ts'
import { TeamStore } from '../src/team-store.ts'

test('a plan must use exact engineering and acceptance references from its frozen packet',()=>{
  const context={repos:[{id:'orders'}],commands:[{repo_id:'orders',id:'contract',version:2}],scenarioIds:['scenario-a']}
  const prompt=analysisPacket('plan','产品',context)
  const data={description:'展示当前退款状态',rules:[{repoId:'orders',paths:['src/refunds'],anchors:['api.yml'],checks:[{id:'contract',version:2}]}],scenarios:['scenario-a']}
  const review=()=>reviewAnalysis('plan',prompt,JSON.stringify(data)).action
  assert.equal(review(),'accept')
  data.rules[0].checks[0].version=1
  assert.equal(review(),'correct')
  data.rules[0].checks[0].version=2
  data.scenarios=['unknown']
  assert.equal(review(),'correct')
  data.scenarios=[]
  data.rules[0].paths=['../shared']
  assert.equal(review(),'correct')
  assert.equal(reviewAnalysis('plan',prompt,'{"questions":["可以用哪条验收命令？"]}').action,'clarify')
})

test('analysis retries are bounded and fenced, and human follow-ups retain independent retrieval scope',t=>{
  const dir=mkdtempSync(join(tmpdir(),'studio-analysis-'))
  const path=join(dir,'state.sqlite')
  let store=new TeamStore(path)
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})})
  store.saveProject({commandId:'create',projectId:'erp',name:'采购系统',rootDirectory:dir,sourceDirectories:[],expectedRevision:0})
  let seq=0
  const act=(name:string,args:Record<string,unknown>)=>store.dispatch('erp',name,'test-'+(++seq),args) as {id:string}
  act('executor',{id:'runner',kind:'opencode',executable:'/bin/echo',credentialEnv:'TEST_API_KEY',version:'test',probe:{}})
  act('role',{id:'qa',title:'测试',instructions:'列出可观察的独立场景',executorId:'runner',model:'qa-model'})
  act('member',{id:'bai',name:'陈白',roleId:'qa',roleVersion:1,grants:{}})
  const meeting=act('meeting',{title:'启动会',kind:'kickoff',triggerId:'first',notes:'确定范围'})
  act('decideMeeting',{id:meeting.id,decisions:[{id:'P-01',body:'仅本部门主管可以审批采购单'}]})
  const ask=()=>act('ask',{kind:'independent',memberId:'bai'}).id
  const finish=(key:string,n:number,output:string)=>store.settleAnalysis(key,n,{state:'done',output,detail:''})
  const key=ask(),first=store.claimAnalysis(key)!
  assert.equal(first.attempt,1)
  assert.equal(store.claimAnalysis(key),null)
  finish(key,1,'{"scenarios":[{"commitmentId":"wrong","body":"未知承诺"}]}')
  store.close();store=new TeamStore(path)
  const second=store.claimAnalysis(key)!
  assert.equal(second.attempt,2)
  assert.deepEqual(JSON.parse(first.prompt).context,JSON.parse(second.prompt).context)
  assert.ok(JSON.parse(second.prompt).revisionRequest.reason.includes('承诺'))
  assert.equal(finish(key,1,'迟到消息'),false)
  finish(key,2,'无效输出')
  assert.equal(store.claimAnalysis(key),null)
  assert.equal(store.board('erp').analysisQuestions.length,1)
  assert.throws(()=>act('adoptAnalysis',{id:key,content:{scenarios:[]}}))
  const reply={id:key,answer:'产品草案提到另加短信登录，测试只依据已批准承诺。'}
  const next=store.dispatch('erp','answerAnalysis','human-1',reply) as {id:string}
  assert.deepEqual(store.dispatch('erp','answerAnalysis','human-1',reply),next)
  assert.throws(()=>act('answerAnalysis',reply),/已由下一次/)
  const restart=store.claimAnalysis(next.id)!
  assert.deepEqual(Object.keys(JSON.parse(restart.prompt).context),['commitments'])
  assert.ok(!restart.prompt.includes('短信登录'))
  const content={scenarios:[{commitmentId:'P-01',body:'他部门主管审批被拒，采购单仍待审'},{commitmentId:null,body:'是否需要二次确认，等待澄清'}]}
  finish(next.id,1,JSON.stringify(content))
  act('adoptAnalysis',{id:next.id,content})
  const board=store.board('erp')
  assert.deepEqual(board.analysisAttempts.map(r=>r.outcome).sort(),['accepted','correct','exhausted'])
  assert.equal(board.scenarios.length,2)
  assert.equal(board.analysisQuestions.length,0)
  const clarify=ask()
  store.claimAnalysis(clarify)
  finish(clarify,1,'{"questions":["是否复用企业身份？"]}')
  assert.equal(store.claimAnalysis(clarify),null)
  assert.throws(()=>act('adoptAnalysis',{id:clarify,content}),/尚未通过/)
  const follow=act('answerAnalysis',{id:clarify,answer:'先在启动会确认'})
  store.claimAnalysis(follow.id)
  store.recoverRuns()
  assert.equal(store.claimAnalysis(follow.id),null)
  assert.equal(finish(follow.id,1,JSON.stringify(content)),false)
  assert.equal(store.board('erp').analysisAttempts.find(a=>a.run_id===follow.id)?.outcome,'unknown')
})

test('the supervisor runs two local adapter processes, then exposes a reviewable scenario', {skip:process.platform!=='darwin'}, async t=>{
  const {writeFileSync,realpathSync}=await import('node:fs')
  const {Supervisor}=await import('../src/runtime.ts')
  const {setTimeout:delay}=await import('node:timers/promises')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'delivery-adapter-test-')))
  const executable=join(root,'test-adapter')
  const event=(value:unknown)=>JSON.stringify({type:'text',part:{text:JSON.stringify(value)}})
  writeFileSync(executable,[
    '#!/bin/sh','if [ "$1" = "--version" ]; then echo adapter-test-1; exit 0; fi',
    'for arg in "$@"; do packet="$arg"; done','case "$packet" in',
    '*revisionRequest*) printf "%s\\n" \''+event({scenarios:[{commitmentId:'P-01',body:'跨部门请求被拒，原采购单仍待审'}]})+"' ;;",
    '*) printf "%s\\n" \''+event({unexpected:true})+"' ;;",'esac',
  ].join('\n'),{mode:0o700})
  const store=new TeamStore(join(root,'database'))
  const resultKey='STUDIO_TEST_RUNNER_API_KEY'
  const previous=process.env[resultKey]
  process.env[resultKey]='local-test-only'
  const supervisor=new Supervisor(store,root)
  t.after(async()=>{await supervisor.close();store.close();if(previous===undefined)delete process.env[resultKey];else process.env[resultKey]=previous;rmSync(root,{recursive:true,force:true})})
  store.saveProject({commandId:'create',projectId:'sales',name:'售后',rootDirectory:root,sourceDirectories:[],expectedRevision:0})
  let n=0
  const act=(name:string,args:Record<string,unknown>)=>store.dispatch('sales',name,'fixture-'+(++n),args) as {id:string}
  act('executor',{id:'local',kind:'opencode',executable,credentialEnv:resultKey,version:'adapter-test-1',probe:{}})
  act('role',{id:'qa',title:'测试',instructions:'为已批准承诺设计场景',executorId:'local',model:'protocol-test'})
  act('member',{id:'qa01',name:'陈白',roleId:'qa',roleVersion:1,grants:{}})
  const kickoff=act('meeting',{kind:'kickoff',title:'启动会',triggerId:'begin',notes:'批准测试输入'})
  act('decideMeeting',{id:kickoff.id,decisions:[{id:'P-01',body:'仅同部门可读'}]})
  const run=act('ask',{memberId:'qa01',kind:'independent'}),limit=Date.now()+15000
  supervisor.tick()
  while(Date.now()<limit){
    const current=store.board('sales').analyses[0]
    if(['done','failed','unknown'].includes(String(current.state)))break
    await delay(50)
  }
  const board=store.board('sales')
  assert.equal(board.analyses[0].state,'done',String(board.analyses[0].detail))
  assert.deepEqual(board.analysisAttempts.map(a=>a.outcome),['correct','accepted'])
  act('adoptAnalysis',{id:run.id,content:JSON.parse(String(board.analyses[0].output))})
  assert.equal(store.board('sales').scenarios.length,1)
})

test('review fixes the chosen proposal digest and rejects a late opinion for a replaced card',async t=>{
  const {execFileSync}=await import('node:child_process')
  const dir=mkdtempSync(join(tmpdir(),'review-target-'))
  t.after(()=>rmSync(dir,{force:true,recursive:true}))
  execFileSync('git',['-C',dir,'init','-q','-b','main'])
  execFileSync('git',['-C',dir,'-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-q','--allow-empty','-m','initial'])
  const store=new TeamStore(':memory:')
  t.after(()=>store.close())
  store.saveProject({commandId:'setup',projectId:'p',expectedRevision:0,name:'项目',rootDirectory:dir,sourceDirectories:[]})
  store.bindRepository({commandId:'bind',repoId:'web',projectId:'p',expectedRevision:0,directory:dir,baselineBranch:'main'})
  let seq=0
  const act=(action:string,args:Record<string,unknown>)=>store.dispatch('p',action,'call-'+(++seq),args) as Record<string,string>
  act('command',{repoId:'web',id:'check',executable:'/usr/bin/true',args:[]})
  act('executor',{id:'local',kind:'opencode',executable:'/bin/echo',credentialEnv:'TEST_API_KEY',version:'test',probe:{}})
  act('role',{id:'review',title:'项目经理',instructions:'核对范围',executorId:'local',model:'review-model'})
  act('member',{id:'pm',name:'周宁',roleId:'review',roleVersion:1,grants:{}})
  const {issueId}=act('post',{kind:'feature',title:'采购',body:'核对申请人部门'})
  const content={issueId,description:'明确审批边界',rules:[{repoId:'web',paths:['src'],anchors:[],checks:[{id:'check',version:1}]}],scenarios:[]}
  const first=act('spec',content)
  const request={issueId,kind:'review',proposalId:first.id,digest:first.digest,memberId:'pm'}
  const {id:run}=act('ask',request)
  assert.equal(JSON.parse(store.claimAnalysis(run)!.prompt).context.proposal.digest,first.digest)
  act('spec',{...content,description:'更新的审批边界'})
  assert.throws(()=>store.settleAnalysis(run,1,{state:'done',output:'已审查上一版',detail:''}),/目标已变化/)
  store.settleAnalysis(run,1,{state:'failed',output:'',detail:'原版本已失效'})
  assert.throws(()=>act('ask',request),/评审卡已失效/)
  assert.equal(store.board('p').analyses[0].output,'')
})
