import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {startApp} from '../src/server.ts'

test('studio creation survives restart and scopes private conversations and searches', async t=>{
  const root=mkdtempSync(join(tmpdir(),'studio-rooms-'))
  let app=await startApp(root)
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true})})
  async function session(){
    const html=await fetch(app.url).then(r=>r.text())
    return html.match(/content="([a-f0-9]{64})"/)![1]
  }
  let token=await session()
  async function request(path:string,studio:string,body?:object){
    const response=await fetch(app.url+path,{method:body?'POST':'GET',headers:{
      'x-harness-studio':studio,'x-harness-session':token,origin:app.url,'content-type':'application/json'
    },body:body?JSON.stringify(body):undefined})
    assert.equal(response.status,200)
    return await response.json()
  }
  const create={action:'studioCreate',commandId:'one',args:{name:'白模工作室'}}
  const {id}=await request('/api/action','default',create)
  assert.equal((await request('/api/action','default',create)).id,id)
  await request('/api/action',id,{action:'companyEmployee',commandId:'hire',args:{id:'gu',name:'小顾',roleId:'product',expected:0,concurrency:1}})
  const post={action:'companyMessage',commandId:'dm-1',args:{employeeId:'gu',body:'确认白模尺寸'}}
  await request('/api/action',id,post)
  await request('/api/action',id,post)
  assert.equal((await request('/api/room',id)).length,0)
  assert.equal((await request('/api/search?q='+encodeURIComponent('白模尺寸'),'default')).length,0)
  await app.close()
  app=await startApp(root)
  token=await session()
  assert.deepEqual((await request('/api/studios','default')).map((s:{name:string})=>s.name),['我的工作室','白模工作室'])
  assert.equal((await request('/api/room?employee=gu',id)).length,1)
  assert.equal((await request('/api/search?q='+encodeURIComponent('白模尺寸'),id))[0].route,'member/gu/dm')
})
