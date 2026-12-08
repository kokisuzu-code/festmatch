import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID,createHmac } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { validSignature,retryDecision,normalizeEvent,renderLine,digest } from '../src/lib/crm-line/core.ts'
const admin='00000000-0000-4000-8000-000000000001',vendorUser='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003',lineUser='U'+'a'.repeat(32), channel='provider:channel'
async function setup(){
 const db=new PGlite()
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table profiles(id uuid primary key,role text);create table vendors(id uuid primary key default gen_random_uuid(),profile_id uuid references profiles(id),name text);insert into auth.users values('${admin}'),('${vendorUser}'),('${other}');insert into profiles values('${admin}','admin'),('${vendorUser}','vendor'),('${other}','organizer');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function is_platform_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;grant usage on schema auth,public to anon,authenticated,service_role;`)
 for(const file of ['schema-review.sql','line-schema-review.sql'])await db.exec(await readFile(new URL('../docs/crm/'+file,import.meta.url),'utf8'))
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin])
 const account=(await db.query("insert into crm_accounts(name) values('TEST ONLY') returning id")).rows[0].id
 const v=(await db.query("insert into crm_vendors(name) values('TEST vendor') returning id")).rows[0].id
 const saas=(await db.query("insert into vendors(profile_id,name) values($1,'Existing vendor') returning id",[vendorUser])).rows[0].id
 const d=(await db.query("insert into crm_opportunities(account_id,title,stage) values($1,'TEST event','recruiting') returning id",[account])).rows[0].id
 const p=(await db.query("insert into crm_proposals(opportunity_id,vendor_id,amount_yen,tax_basis,amount_note,response_due) values($1,$2,33000,'inclusive','1日1台',current_date+10) returning id",[d,v])).rows[0].id
 const c=(await db.query('insert into crm_line_contacts(channel,user_id) values($1,$2) returning id',[channel,lineUser])).rows[0].id
 const b=(await db.query("insert into crm_line_bindings(contact_id,vendor_id,profile_id,linked_at) values($1,$2,$3,now()-interval '1 day') returning id",[c,v,vendorUser])).rows[0].id
 const map=()=>db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'map',vendor:v,saas})])
 return {db,account,v,saas,d,p,c,b,map}
}
async function dispatch(f,extra={}){const id=randomUUID(),token=randomUUID();await f.db.query("insert into crm_line_dispatches(id,opportunity_id,vendor_id,proposal_id,binding_id,actor_id,template_key,body,terms,deadline,token_hash,payload,retry_key,status,approved_at) values($1,$2,$3,$4,$5,$6,'invite','Test',crm_line_terms($4),now()+interval '1 day',$7,'{}',$8,$9,now())",[id,f.d,f.v,f.p,f.b,admin,digest(token),randomUUID(),extra.status??'accepted']);return{id,token}}
async function event(f,e){const raw={id:randomUUID(),user_id:lineUser,type:'message',at:new Date().toISOString(),...e};await f.db.query('select crm_line_ingest($1,$2::jsonb)',[channel,JSON.stringify([raw])]);await f.db.query('select crm_line_process($1)',[raw.id]);return raw}
test('A09 raw signature is exact, rejects malformed/changed bytes; group messages are excluded',()=>{const raw=Buffer.from('{"events":[]}'),sig=createHmac('sha256','test-key').update(raw).digest('base64');assert(validSignature(raw,sig,'test-key'));assert(!validSignature(Buffer.from('{ "events":[]}'),sig,'test-key'));assert(!validSignature(raw,'invalid','test-key'));assert(!validSignature(raw,sig,undefined));assert.equal(normalizeEvent({source:{type:'group',userId:lineUser}}),null)})
test('A10 retry outcomes preserve uncertainty, 409 requires receipt, 429 stops, 24h is never crossed',()=>{const now=Date.now(),first=new Date(now).toISOString();assert.equal(retryDecision(null,null,1,first,now),'queued');assert.equal(retryDecision(409,'accepted',1,first,now),'accepted');assert.equal(retryDecision(409,null,1,first,now),'failed');assert.equal(retryDecision(429,null,1,first,now),'failed');assert.equal(retryDecision(500,null,5,first,now),'failed');assert.equal(retryDecision(null,null,1,first,now+24*3600000),'failed')})
test('Unresolved placeholders block a complete preview',()=>{assert.deepEqual(renderLine('{{金額}} / {{開催場所}}',{'金額':0}),{body:'0 / {{開催場所}}',missing:['開催場所']})})
test('A05/A06/A07 text stays unclassified; postback targets exact deal and does not confirm',async()=>{const f=await setup();try{
 const first=await dispatch(f);const secondDeal=(await f.db.query("insert into crm_opportunities(account_id,title,stage) values($1,'Second event','recruiting') returning id",[f.account])).rows[0].id
 await f.db.query('insert into crm_proposals(opportunity_id,vendor_id) values($1,$2)',[secondDeal,f.v])
 await event(f,{message_id:'msg-free',message_type:'text',text:'参加します'})
 assert.equal((await f.db.query("select opportunity_id from crm_line_messages where message_id='msg-free'")).rows[0].opportunity_id,null)
 const answer=await event(f,{type:'postback',token_hash:digest(first.token),answer:'interested'})
 await f.db.query('select crm_line_process($1)',[answer.id])
 assert.equal((await f.db.query('select count(*)::int n from crm_line_answers')).rows[0].n,1)
 assert.equal((await f.db.query('select stage from crm_opportunities where id=$1',[f.d])).rows[0].stage,'recruiting')
 assert.equal((await f.db.query('select vendor_response from crm_proposals where id=$1',[f.p])).rows[0].vendor_response,'available')
 assert.equal((await f.db.query('select vendor_response from crm_proposals where opportunity_id=$1',[secondDeal])).rows[0].vendor_response,'unconfirmed')
 await event(f,{type:'postback',token_hash:digest(first.token),answer:'declined',at:new Date(Date.now()-60000).toISOString()})
 assert.equal((await f.db.query('select response from crm_line_dispatches where id=$1',[first.id])).rows[0].response,'interested')
 }finally{await f.db.close()}})
test('A08 old terms, wrong identity, expiry, closed deal cannot change answers',async()=>{const f=await setup();try{
 const d=await dispatch(f);await event(f,{type:'postback',user_id:'U'+'b'.repeat(32),token_hash:digest(d.token),answer:'interested'})
 assert.equal((await f.db.query('select applied from crm_line_answers')).rows[0].applied,false)
 await f.db.query('update crm_proposals set amount_yen=44000 where id=$1',[f.p]);await event(f,{type:'postback',token_hash:digest(d.token),answer:'interested'})
 assert.equal((await f.db.query('select response from crm_line_dispatches where id=$1',[d.id])).rows[0].response,null)
 const expired=await dispatch(f);await f.db.query("update crm_line_dispatches set deadline=now()-interval '1 second' where id=$1",[expired.id]);await event(f,{type:'postback',token_hash:digest(expired.token),answer:'interested'})
 await f.db.query("update crm_opportunities set stage='confirmed' where id=$1",[f.d]);const closed=await dispatch(f);await event(f,{type:'postback',token_hash:digest(closed.token),answer:'interested'})
 assert.equal((await f.db.query('select count(*)::int n from crm_line_answers where applied')).rows[0].n,0)
 }finally{await f.db.close()}})
test('A09/A11 unsend before/after receipt scrubs data and tombstones prevent resurrection',async()=>{const f=await setup();try{
 const raw=await event(f,{message_id:'unsend-after',message_type:'file',name:'private.pdf',text:'private'})
 await event(f,{type:'unsend',message_id:'unsend-after'})
 await f.db.query('select crm_line_ingest($1,$2::jsonb)',[channel,JSON.stringify([raw])])
 let m=(await f.db.query("select * from crm_line_messages where message_id='unsend-after'")).rows[0];assert.equal(m.body,null);assert.equal(m.name,null);assert(m.unsent)
 await event(f,{type:'unsend',message_id:'unsend-before'})
 await event(f,{message_id:'unsend-before',message_type:'image',text:'never restore'})
 m=(await f.db.query("select * from crm_line_messages where message_id='unsend-before'")).rows[0];assert(m.unsent);assert.equal(m.body,null)
 assert.equal((await f.db.query('select * from crm_line_claim_file()')).rows.length,0)
 assert(!(JSON.stringify((await f.db.query('select payload from crm_line_events')).rows)).includes('private'))
 }finally{await f.db.close()}})
test('A10/A12 claims are exclusive, receipt is idempotent, unlink cancels retry, delayed follow never unblocks',async()=>{const f=await setup();try{
 const d=await dispatch(f,{status:'queued'});let claimed=await f.db.query('select * from crm_line_claim()');assert.equal(claimed.rows.length,1);assert.equal((await f.db.query('select * from crm_line_claim()')).rows.length,0)
 await f.db.query("select crm_line_finish($1,1,'accepted','request',array['line-id'],null)",[d.id]);await f.db.query("select crm_line_finish($1,1,'accepted','request',array['line-id'],null)",[d.id])
 assert.equal((await f.db.query('select count(*)::int n from crm_activities where line_dispatch_id=$1',[d.id])).rows[0].n,1)
 const queued=await dispatch(f,{status:'queued'});await event(f,{type:'unfollow'});await event(f,{type:'follow',at:new Date(Date.now()-60000).toISOString()})
 assert((await f.db.query('select blocked from crm_line_contacts where id=$1',[f.c])).rows[0].blocked);assert.equal((await f.db.query('select status from crm_line_dispatches where id=$1',[queued.id])).rows[0].status,'cancelled')
 await f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'unlink',vendor:f.v})]);assert.equal((await f.db.query('select * from crm_line_claim()')).rows.length,0)
 }finally{await f.db.close()}})
test('A01/A02 verified account map and nonce only, no duplicates, stale/replayed proof denied',async()=>{const f=await setup();try{
 await f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'unlink',vendor:f.v})]);await f.map()
 const n=digest('nonce-valid');await f.db.query("insert into crm_line_nonces(hash,contact_id,vendor_id,profile_id,expires_at) values($1,$2,$3,$4,now()+interval '5 minutes')",[n,f.c,f.v,vendorUser])
 assert.equal((await f.db.query('select crm_line_complete_link($1,$2,clock_timestamp()) ok',[n,f.c])).rows[0].ok,true)
 assert.equal((await f.db.query('select crm_line_complete_link($1,$2,clock_timestamp()) ok',[n,f.c])).rows[0].ok,false)
 assert.equal((await f.db.query('select crm_line_complete_link($1,$2,clock_timestamp()) ok',[digest('tampered'),f.c])).rows[0].ok,false)
 assert.equal((await f.db.query('select count(*)::int n from crm_vendors')).rows[0].n,1)
 await f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'unlink',vendor:f.v})]);await f.db.query("insert into crm_line_nonces(hash,contact_id,vendor_id,profile_id,expires_at) values('expired',$1,$2,$3,now()-interval '1 minute')",[f.c,f.v,vendorUser]);assert.equal((await f.db.query("select crm_line_complete_link('expired',$1,clock_timestamp()) ok",[f.c])).rows[0].ok,false)
 }finally{await f.db.close()}})
test('A11 ordinary vendor/organizer cannot read CRM LINE data or call service RPCs',async()=>{const f=await setup();try{
 await event(f,{message_id:'internal-only',message_type:'text',text:'internal'})
 await f.db.exec('set role authenticated');await f.db.query("select set_config('request.jwt.claim.sub',$1,false)",[vendorUser])
 assert.equal((await f.db.query('select * from crm_line_messages')).rows.length,0)
 await assert.rejects(f.db.query("select crm_line_admin('{\"action\":\"unlink\"}')"),/Admin required/)
 await assert.rejects(f.db.query('select crm_line_claim()'),/permission denied/)
 await assert.rejects(f.db.query('select * from crm_line_events'),/permission denied/)
 await f.db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);assert.equal((await f.db.query('select * from crm_line_bindings')).rows.length,0)
 }finally{await f.db.close()}})
test('Full CRM schema keeps unified activity stream compatible with LINE vendor links',async()=>{
 const f=await setup();try{
 for(const file of ['mail-schema-review.sql','operations-schema-review.sql','line-documents-review.sql'])await f.db.exec(await readFile(new URL('../docs/crm/'+file,import.meta.url),'utf8'))
 const d=await dispatch(f,{status:'queued'});await f.db.query('select crm_line_claim()');await f.db.query("select crm_line_finish($1,1,'accepted','receipt',array['quoted-id'],null)",[d.id])
 await event(f,{message_id:'reply',message_type:'text',text:'相談です',quoted_id:'quoted-id'})
 const items=(await f.db.query("select * from crm_activity_stream where kind='line'")).rows
 assert.equal(items.length,2);assert(items.every(x=>x.vendor_id===f.v&&x.opportunity_id===f.d&&x.title==='LINE連絡'))
 }finally{await f.db.close()}
})
test('Manual classification validates the vendor/deal relationship and moves only the activity pointer',async()=>{const f=await setup();try{
 await event(f,{message_id:'manual',message_type:'text',text:'未分類'});const m=(await f.db.query("select id from crm_line_messages where message_id='manual'")).rows[0].id
 await f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'assign',id:m,deal:f.d})]);assert.equal((await f.db.query('select opportunity_id from crm_line_messages where id=$1',[m])).rows[0].opportunity_id,f.d)
 await assert.rejects(f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'assign',id:m,deal:randomUUID()})]),/Invalid association/)
 await event(f,{type:'unsend',message_id:'manual'});await assert.rejects(f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'assign',id:m,deal:f.d})]),/Invalid association/)
 }finally{await f.db.close()}})
test('Binding history survives unlink/relink; expired bindings never transfer old messages to another vendor',async()=>{const f=await setup();try{
 await event(f,{message_id:'before',message_type:'text',text:'old identity'})
 await f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'unlink',vendor:f.v})]);const newVendor=(await f.db.query("insert into crm_vendors(name) values('Second identity') returning id")).rows[0].id
 await f.db.query('insert into crm_line_bindings(contact_id,vendor_id,profile_id) values($1,$2,$3)',[f.c,newVendor,vendorUser])
 assert.equal((await f.db.query("select vendor_id from crm_line_messages where message_id='before'")).rows[0].vendor_id,f.v)
 await event(f,{message_id:'delayed',message_type:'text',text:'late previous message',at:new Date(Date.now()-3600000).toISOString()});assert.equal((await f.db.query("select vendor_id from crm_line_messages where message_id='delayed'")).rows[0].vendor_id,f.v)
 }finally{await f.db.close()}})
test('Draft + audit are atomic and repeated request ID creates one record',async()=>{const f=await setup();try{
 const id=randomUUID(),p={id,opportunity_id:f.d,vendor_id:f.v,proposal_id:f.p,binding_id:f.b,actor_id:admin,template_key:'invite',body:'test exact snapshot',terms:(await f.db.query('select crm_line_terms($1) t',[f.p])).rows[0].t,deadline:new Date(Date.now()+86400000).toISOString(),token_hash:digest('new-draft'),payload:{to:lineUser,messages:[{type:'text',text:'test exact snapshot'}]},retry_key:randomUUID()}
 await f.db.query('select crm_line_store_draft($1::jsonb)',[JSON.stringify(p)]);await f.db.query('select crm_line_store_draft($1::jsonb)',[JSON.stringify(p)])
 assert.equal((await f.db.query('select count(*)::int n from crm_line_dispatches where id=$1',[id])).rows[0].n,1)
 assert.equal((await f.db.query("select count(*)::int n from crm_line_audit where action='draft'")).rows[0].n,1)
 await assert.rejects(f.db.query('select crm_line_store_draft($1::jsonb)',[JSON.stringify({...p,body:'changed'})]),/Conflicting request ID/)
 await assert.rejects(f.db.query('select crm_line_admin($1::jsonb)',[JSON.stringify({action:'approve',id})]),/Stale draft/)
 }finally{await f.db.close()}})
