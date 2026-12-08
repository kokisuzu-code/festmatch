import 'server-only'
import { lineDb,lineConfig,lineFetch,check } from './server'
import { secret,digest,retryDecision } from './core'
import { deliverLineAttempt } from './transport'
export async function runLineWorker() {
 const config=lineConfig();if(!config||process.env.CRM_LINE_JOBS_ENABLED!=='true')return {disabled:true}
 const db=lineDb(), stats={events:0,sends:0,files:0,links:0,errors:0}
 const {data:events,error}=await db.from('crm_line_events').select('id,attempts').eq('status','pending').lte('next_at',new Date().toISOString()).order('received_at').limit(30);check(error)
 for(const e of events??[]){const {error:err}=await db.rpc('crm_line_process',{p_id:e.id});if(err){stats.errors++;await db.from('crm_line_events').update({attempts:e.attempts+1,status:e.attempts>=4?'failed':'pending',error:'イベント処理失敗',next_at:new Date(Date.now()+60000*2**e.attempts).toISOString()}).eq('id',e.id).eq('status','pending')}else stats.events++}
 const {data:unknownNames}=await db.from('crm_line_contacts').select('id,user_id').eq('channel',config.channel).is('display_name',null).eq('blocked',false).limit(2)
 for(const c of unknownNames??[]){try{const r=await lineFetch(`profile/${encodeURIComponent(c.user_id)}`);if(r.ok){const p=await r.json();await db.from('crm_line_contacts').update({display_name:String(p.displayName??'').slice(0,200)}).eq('id',c.id)}}catch{/* display name is optional, never identity proof */}}
 const {data:deleted}=await db.from('crm_line_messages').select('id,storage_path').eq('unsent',true).not('storage_path','is',null).limit(50)
 for(const m of deleted??[]) await db.storage.from('crm-line-private').remove([m.storage_path])
 const {data:files,error:fileClaim}=await db.rpc('crm_line_claim_file');check(fileClaim)
 for(const m of files??[]){try{
   if(m.channel!==config.channel)throw Error('Channel changed')
   const response=await lineFetch(`message/${encodeURIComponent(m.message_id)}/content`,{},true)
   if(!response.ok)throw Error('Content unavailable')
   const maximum=10*1024*1024, reader=response.body?.getReader();if(!reader)throw Error('Empty file')
   const chunks:Uint8Array[]=[];let size=0
   for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>maximum){await reader.cancel();throw Error('File too large')}chunks.push(chunk.value)}
   const mime=response.headers.get('content-type')?.split(';')[0]??'application/octet-stream'
   const {data:latest}=await db.from('crm_line_messages').select('unsent').eq('id',m.id).single();if(!latest||latest.unsent)continue
   const {error:uploadError}=await db.storage.from('crm-line-private').upload(m.storage_path,Buffer.concat(chunks),{contentType:mime,upsert:true});check(uploadError)
   const {data:saved,error:saveError}=await db.from('crm_line_messages').update({file_state:'ready',mime,size,lease_until:null}).eq('id',m.id).eq('unsent',false).select('id');check(saveError)
   if(!saved?.length)await db.storage.from('crm-line-private').remove([m.storage_path]);else stats.files++
  }catch{stats.errors++;await db.from('crm_line_messages').update({file_state:m.attempts>=5?'failed':'pending',next_at:new Date(Date.now()+60000*2**m.attempts).toISOString()}).eq('id',m.id).eq('unsent',false)}
 }
 const {count:backlog,error:backlogError}=await db.from('crm_line_events').select('id',{count:'exact',head:true}).eq('status','pending');check(backlogError)
 if(process.env.CRM_LINE_SEND_ENABLED!=='true'||backlog)return stats
 const {data:links,error:linkError}=await db.rpc('crm_line_claim_link');check(linkError)
 for(const r of links??[]){try{
  const {data:c}=await db.from('crm_line_contacts').select('*').eq('id',r.contact_id).single();if(!c||c.blocked||c.channel!==config.channel)throw Error('Unavailable')
  let token=r.token,ticket=r.ticket
  if(!token){const response=await lineFetch(`user/${encodeURIComponent(c.user_id)}/linkToken`,{method:'POST'});if(!response.ok)throw Error('Token unavailable');token=(await response.json()).linkToken;ticket=secret();const {error:save}=await db.from('crm_line_link_requests').update({token,ticket,ticket_hash:digest(ticket),expires_at:new Date(Date.now()+9*60000).toISOString()}).eq('id',r.id);check(save)}
  else if(Date.parse(r.expires_at)<=Date.now())throw Error('Expired')
  const url=`${config.origin}/vendor/line?ticket=${encodeURIComponent(ticket)}`
  const response=await lineFetch('message/push',{method:'POST',headers:{'X-Line-Retry-Key':r.retry_key},body:JSON.stringify({to:c.user_id,messages:[{type:'text',text:`FestMatchの既存ベンダーアカウントでログインし、LINEとの連携を確認してください。リンクは約9分間有効です。連携はいつでも解除できます。\n${url}`}]})})
  const status=retryDecision(response.status,response.headers.get('x-line-accepted-request-id'),r.attempts,r.first_at)
  await db.from('crm_line_link_requests').update({status:status==='accepted'?'sent':status==='queued'?'pending':'failed'}).eq('id',r.id);stats.links++
 }catch{stats.errors++;await db.from('crm_line_link_requests').update({status:r.attempts>=3?'failed':'pending'}).eq('id',r.id)}}
 const {data:sends,error:claimError}=await db.rpc('crm_line_claim');check(claimError)
 for(const d of sends??[]){
  const {data:actor,error:actorError}=await db.auth.admin.getUserById(d.actor_id)
  if(actorError||actor.user?.app_metadata?.festmatch_internal_access!==true){await db.rpc('crm_line_finish',{p_id:d.id,p_attempt:d.attempts,p_status:'failed',p_request:null,p_message_ids:[],p_error:'承認者の内部管理権限を確認できません'});continue}
  const {data:binding}=await db.from('crm_line_bindings').select('ended_at,contact_id').eq('id',d.binding_id).single()
  const {data:contact}=await db.from('crm_line_contacts').select('blocked,channel').eq('id',binding?.contact_id??'').single()
  if(!binding||binding.ended_at||!contact||contact.blocked||contact.channel!==config.channel){await db.rpc('crm_line_finish',{p_id:d.id,p_attempt:d.attempts,p_status:'failed',p_request:null,p_message_ids:[],p_error:'LINE連携が変更されました'});continue}
  // Re-read business state after remote auth lookup, immediately before the send.
  const {data:latestTerms,error:termsError}=await db.rpc('crm_line_terms',{p:d.proposal_id})
  if(termsError||JSON.stringify(latestTerms)!==JSON.stringify(d.terms)||Date.parse(d.deadline)<=Date.now()){await db.rpc('crm_line_finish',{p_id:d.id,p_attempt:d.attempts,p_status:'failed',p_request:null,p_message_ids:[],p_error:'送信直前に募集条件の変更を検知しました'});continue}
  const outcome=await deliverLineAttempt(d,lineFetch)
  const {error:finish}=await db.rpc('crm_line_finish',{p_id:d.id,p_attempt:d.attempts,p_status:outcome.status,p_request:outcome.requestId,p_message_ids:outcome.messageIds,p_error:outcome.error});check(finish);stats.sends++
 }
 await db.from('crm_line_link_requests').update({token:null,ticket:null,status:'expired'}).lt('expires_at',new Date().toISOString())
 return stats
}
