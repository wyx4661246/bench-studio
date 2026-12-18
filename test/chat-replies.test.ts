import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {TeamStore} from '../src/team-store.ts'

test('a sent message schedules one reply, preserves room order and isolates private history',t=>{
  const root=mkdtempSync(join(tmpdir(),'chat-replies-'))
  const store=new TeamStore(join(root,'db'))
  t.after(()=>{store.close();rmSync(root,{recursive:true,force:true})})
  const action=(name:string,key:string,args:Record<string,unknown>)=>store.companyCommand(name,key,args)
  action('companyEmployee','hire',{id:'pm',roleId:'pm',name:'周宁',concurrency:1,expected:0})
  action('companyMessage','unconnected',{body:'连接前'})
  assert.equal(store.roomMessages(null)[0].reply_state,'failed')
  action('companyConnection','configure',{roleId:'pm',adapter:'opencode',credentialEnv:'CHAT_API_KEY',executable:'/bin/echo',version:'test',probe:{}})
  const send=(key:string,body:string,employeeId?:string)=>action('companyMessage',key,{body,...(employeeId?{employeeId}:{})})
  send('hello','你好');send('hello','你好');send('next','继续');send('private','私聊','pm')
  const first=store.claimReply()!
  assert.equal(JSON.parse(first.prompt).context.message,'你好')
  assert.equal(store.claimReply(),undefined)
  store.settleReply(first.id,'done','你好，我是周宁')
  const second=store.claimReply()!
  assert.equal(JSON.parse(second.prompt).context.history[0].answer,'你好，我是周宁')
  store.settleReply(second.id,'done','收到')
  const dm=store.claimReply()!
  assert.deepEqual(JSON.parse(dm.prompt).context.history,[])
  store.recoverReplies()
  assert.equal(store.roomMessages('pm')[0].reply_state,'failed')
  assert.equal(store.roomMessages(null).length,3)
})
