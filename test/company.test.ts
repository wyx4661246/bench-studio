import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TeamStore } from '../src/team-store.ts'

test('a v4 project keeps its local identities and can receive studio staff', t => {
  const root=mkdtempSync(join(tmpdir(),'studio-upgrade-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const path=join(root,'db')
  const old=new DatabaseSync(path)
  for (const name of ['schema.sql','migrations/002-project-configuration.sql','migrations/003-team-workspace.sql','migrations/004-analysis-and-operations.sql']) {
    old.exec(readFileSync(new URL('../src/'+name,import.meta.url),'utf8'))
  }
  old.prepare("INSERT INTO projects VALUES ('past','售后项目',?,'[]',1)").run(root)
  old.exec(`INSERT INTO executors VALUES ('past','exec','dsh','/bin/echo','MODEL_API_KEY','1','{}');
    INSERT INTO role_versions VALUES ('past','product',1,'原岗位','原职责','exec','model','[]');
    INSERT INTO members VALUES ('past','gu','原员工','product',1,1);
    INSERT INTO messages(id,project_id,body) VALUES ('original','past','历史消息');`)
  old.close()
  const store=new TeamStore(path)
  t.after(()=>store.close())
  assert.equal(store.companyOverview().projects[0].name,'售后项目')
  assert.equal(store.board('past').messages[0].body,'历史消息')
  store.companyCommand('companyEmployee','hire',{id:'gu',roleId:'product',name:'小顾',expected:0,concurrency:1})
  store.companyCommand('companyAssign','assign',{projectId:'past',employees:[{id:'gu',revision:1,roleVersion:1}]})
  assert.deepEqual(store.board('past').members.map(m=>m.name),['原员工','小顾'])
  assert.deepEqual(store.board('past').grants,[])
})

test('issuing a project atomically pins staff, preserves the original goal and shares staff capacity', t=>{
  const root=mkdtempSync(join(tmpdir(),'studio-dispatch-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const path=join(root,'db')
  const store=new TeamStore(path)
  t.after(()=>store.close())
  const office=()=>store.companyOverview()
  assert.equal(office().roles.length,6)
  const role=office().roles.find(r=>r.id==='product')!
  const hire={id:'gu',name:'小顾',roleId:'product',concurrency:1,expected:0}
  store.companyCommand('companyEmployee','hire',hire)
  const args={projectId:'sales',rootDirectory:root,name:'售后台',goal:'运营能从订单回查退款状态。',employees:[{id:'gu',revision:1,roleVersion:1}]}
  const issued=store.issueProject('dispatch',args)
  assert.deepEqual(store.issueProject('dispatch',args),issued)
  assert.equal(store.board('sales').issues.length,1)
  assert.equal(store.board('sales').messages[0].body,args.goal)
  const firstMember=String(store.board('sales').members[0].id)
  assert.throws(()=>store.dispatch('sales','ask','missing',{kind:'kickoff',memberId:firstMember,goal:'核实'}),/连接执行器/)
  store.companyCommand('companyRole','edit',{id:'product',expected:1,title:'产品经理',adapter:'opencode',
    model:'my-new-model',skills:['kickoff'],instructions:'用原始资料核对用户目标。'})
  assert.throws(()=>store.issueProject('stale',{...args,projectId:'second'}),/岗位版本已变化/)
  assert.equal(office().projects.length,1)
  assert.equal(store.board('sales').roles[0].model,role.model)
  const second={...args,projectId:'second',employees:[{id:'gu',revision:1,roleVersion:2}]}
  store.issueProject('dispatch2',second)
  assert.equal(store.board('second').roles[0].model,'my-new-model')
  const secondMember=String(store.board('second').members[0].id)
  store.companyCommand('companyConnection','connect',{roleId:'product',adapter:'opencode',executable:'/bin/echo',
    credentialEnv:'MODEL_API_KEY',version:'1',probe:{}})
  assert.throws(()=>store.dispatch('second','ask','skill',{kind:'acceptance',memberId:secondMember}),/未配置该 Skill/)
  store.dispatch('sales','ask','plan',{kind:'kickoff',memberId:firstMember,goal:'确定售后入口'})
  assert.equal(store.board('second').members[0].used,1)
  assert.throws(()=>store.dispatch('second','ask','full',{kind:'kickoff',memberId:secondMember,goal:'确定另一个入口'}),/并发名额/)
  assert.throws(()=>store.issueProject('bad',{...second,projectId:'bad',employees:[...second.employees,{id:'missing',revision:1,roleVersion:1}]}),/员工档案/)
  assert.equal(store.getProject('bad'),undefined)
  store.companyCommand('companyName','rename',{name:'同栈工作室',expected:1})
  const reopened=new TeamStore(path)
  try {
    assert.equal(reopened.companyOverview().company?.name,'同栈工作室')
    assert.equal(reopened.companyOverview().assignments.length,2)
  } finally { reopened.close() }
})
