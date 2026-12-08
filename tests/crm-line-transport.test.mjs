import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
// Bundle TS dependencies for Node's test runner without importing Next/server-only.
const built=await build({entryPoints:['src/lib/crm-line/transport.ts'],bundle:true,platform:'node',format:'esm',write:false})
const {deliverLineAttempt}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'))
test('A10 actual transport retries identical recipient/body/key after timeout and accepts 409 receipt',async()=>{
 const d={payload:{to:'test-only',messages:[{type:'text',text:'test'}]},retry_key:'10000000-0000-4000-8000-000000000001',attempts:1,first_at:new Date().toISOString()},calls=[]
 const first=await deliverLineAttempt(d,async(path,init)=>{calls.push({path,...init});throw Error('timeout after acceptance')})
 assert.equal(first.status,'queued')
 const second=await deliverLineAttempt({...d,attempts:2},async(path,init)=>{calls.push({path,...init});return new Response(JSON.stringify({sentMessages:[{id:'original-message'}]}),{status:409,headers:{'x-line-accepted-request-id':'original-request'}})})
 assert.deepEqual(calls[0],calls[1]);assert.equal(second.status,'accepted');assert.equal(second.requestId,'original-request');assert.deepEqual(second.messageIds,['original-message'])
})
