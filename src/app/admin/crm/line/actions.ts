'use server'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { requireCrmAccess } from '../access'
import { lineConfig,lineDb,check,lineSendingEnabled } from '@/lib/crm-line/server'
import { digest,secret,renderLine } from '@/lib/crm-line/core'
import { lineTemplates } from '@/lib/crm-line/templates'
const uuid=z.string().uuid()
export async function loadLine(context:{deal?:string;vendor?:string}) {
 await requireCrmAccess();if(context.deal)uuid.parse(context.deal);if(context.vendor)uuid.parse(context.vendor)
 const db=lineDb(), config=lineConfig()
 const requests=[db.from('crm_line_bindings').select('id,contact_id,vendor_id,linked_at,ended_at'),db.from('crm_line_contacts').select('id,channel,display_name,blocked'),db.from('crm_line_templates').select('*'),db.from('crm_line_vendor_accounts').select('vendor_id,saas_vendor_id'),db.from('vendors').select('id,name,profile_id').limit(1000)]
 let messages=db.from('crm_line_messages').select('id,vendor_id,opportunity_id,body,kind,name,at,unsent,file_state').order('at',{ascending:false}).limit(100)
 let sends=db.from('crm_line_dispatches').select('id,vendor_id,opportunity_id,proposal_id,body,template_key,status,version,deadline,response,last_error,created_at,accepted_at,terms').order('created_at',{ascending:false}).limit(100)
 if(context.deal){messages=messages.eq('opportunity_id',context.deal);sends=sends.eq('opportunity_id',context.deal)}
 if(context.vendor){messages=messages.or(`vendor_id.eq.${context.vendor},vendor_id.is.null`);sends=sends.eq('vendor_id',context.vendor)}
 const [bindings,contacts,templates,maps,saas,received,dispatches]=await Promise.all([...requests,messages,sends])
 if([bindings,contacts,templates,maps,saas,received,dispatches].some(x=>x.error))return {eventErrors:[],lastRun:null,documents:[],ready:false,connected:false,send:false,message:'LINE用データベースの接続待ちです。既存の商談・メールは利用できます。',bindings:[],contacts:[],templates:lineTemplates.map(t=>({...t})),maps:[],saas:[],received:[],dispatches:[]}
 const {data:documents}=await db.from('crm_documents').select('id,opportunity_id,kind,created_at').not('attachment_id','is',null).limit(300)
 const [{data:eventErrors},{data:runs}]=await Promise.all([db.from('crm_line_events').select('id,error,received_at').eq('status','failed').limit(20),db.from('crm_line_audit').select('action,created_at').in('action',['worker','worker_failed']).order('created_at',{ascending:false}).limit(1)])
 return {eventErrors:eventErrors??[],lastRun:runs?.[0]??null,documents:documents??[],ready:true,connected:!!config,send:lineSendingEnabled(),message:config?(lineSendingEnabled()?'LINE API受付済みは到達・既読を保証しません。':'LINE接続設定あり・送信処理は停止中です。ジョブ実行設定を確認してください。'):'LINE未接続です。設定完了まで送信できません。',bindings:bindings.data??[],contacts:(contacts.data??[]).filter(c=>!config||c.channel===config.channel),templates:lineTemplates.map(t=>(templates.data??[]).find(x=>x.key===t.key)??t),maps:maps.data??[],saas:saas.data??[],received:received.data??[],dispatches:dispatches.data??[]}
}
export async function lineCommand(input:unknown) {
 const {supabase}=await requireCrmAccess()
 const p=z.object({action:z.enum(['map','unlink','template','assign','approve','retry','cancel','retry_event']),id:uuid.optional(),event:z.string().min(1).max(100).optional(),vendor:uuid.optional(),saas:uuid.optional(),deal:uuid.optional(),version:z.number().int().optional(),key:z.enum(['invite','conditions','procedure','confirmed','reminder']).optional(),name:z.string().min(1).max(100).optional(),body:z.string().min(1).max(4500).optional()}).parse(input)
 if(['approve','retry'].includes(p.action)&&!lineSendingEnabled())throw Error('LINE送信は未接続または停止中です。')
 const {error}=await supabase.rpc('crm_line_admin',{p});check(error);return {ok:true}
}
export async function previewLine(input:unknown) {
 const {user}=await requireCrmAccess()
 const p=z.object({draftId:uuid.optional(),proposal:uuid,template:z.enum(['invite','conditions','procedure','confirmed','reminder']),body:z.string().min(1).max(4500),extra:z.record(z.string().max(2000)).default({})}).parse(input)
 const db=lineDb();const {data:proposal,error}=await db.from('crm_proposals').select('*').eq('id',p.proposal).single();check(error)
 const [{data:deal},{data:vendor},{data:terms,error:termsError}]=await Promise.all([db.from('crm_opportunities').select('*').eq('id',proposal.opportunity_id).single(),db.from('crm_vendors').select('*').eq('id',proposal.vendor_id).single(),db.rpc('crm_line_terms',{p:proposal.id})]);check(termsError)
 if(!deal||!vendor)throw Error('商談・ベンダーを確認できません。')
 if(['confirmed','reminder'].includes(p.template)&&(deal.stage!=='confirmed'||proposal.status!=='accepted'))throw Error('商談の出店確定と提案の採用を先に確認してください。')
 if(p.template==='invite'&&(!['hearing','negotiation','recruiting'].includes(deal.stage)||['accepted','declined','withdrawn'].includes(proposal.status)))throw Error('現在の募集状態では打診できません。')
 const draftId=p.draftId??randomUUID(),config=lineConfig()
 const rendered=renderLine(p.body,{...p.extra,'案件詳細URL':config?`${config.origin}/vendor/line/invitation?id=${draftId}`:null,'ベンダー名':vendor.name,'ベンダーID':vendor.vendor_number,'商談名':deal.title,'開催日':deal.event_date,'開催場所':deal.venue,'金額':proposal.amount_yen===null?null:`${proposal.amount_yen.toLocaleString('ja-JP')}円`,'税区分':({inclusive:'税込',exclusive:'税別',undecided:''})[proposal.tax_basis as 'inclusive'|'exclusive'|'undecided'],'金額内容':proposal.amount_note,'回答期限':proposal.response_due?`${proposal.response_due} 23:59（日本時間）`:null})
 const required=p.template==='invite'?Object.entries({'開催日':deal.event_date,'開催場所':deal.venue,'金額':proposal.amount_yen,'税区分':proposal.tax_basis==='undecided'?null:proposal.tax_basis,'金額内容':proposal.amount_note,'回答期限':proposal.response_due}).filter(([,v])=>v===null||v==='').map(([key])=>key):[]
 return {draftId,body:rendered.body,missing:[...new Set([...rendered.missing,...required])],terms,proposal:proposal.id,vendor:vendor.id,deal:deal.id,actor:user.id,deadline:p.template==='invite'?(proposal.response_due?`${proposal.response_due}T23:59:59+09:00`:null):(deal.event_date?`${deal.event_date}T23:59:59+09:00`:new Date(Date.now()+7*86400000).toISOString()),name:`${vendor.vendor_number} / ${vendor.name}`}
}
export async function saveLineDraft(input:unknown) {
 const {user}=await requireCrmAccess()
 const p=z.object({id:uuid,proposal:uuid,template:z.enum(['invite','conditions','procedure','confirmed','reminder']),body:z.string().min(1).max(4500),expectedTerms:z.record(z.unknown())}).parse(input)
 const config=lineConfig();if(!config)throw Error('LINE未接続です。接続後に下書きを保存できます。')
 const resolved=await previewLine({draftId:p.id,proposal:p.proposal,template:p.template,body:p.body})
 if(resolved.missing.length||/\{\{|\}\}/.test(resolved.body))throw Error('未入力の差し込み項目があります。')
 if(JSON.stringify(resolved.terms)!==JSON.stringify(p.expectedTerms))throw Error('募集条件が変更されました。再度プレビューしてください。')
 if(!resolved.deadline||Date.parse(resolved.deadline)<=Date.now())throw Error('提案に将来の回答期限を設定してください。')
 const db=lineDb();const {data:b}=await db.from('crm_line_bindings').select('id,contact_id').eq('vendor_id',resolved.vendor).is('ended_at',null).single();if(!b)throw Error('ベンダーがLINE未連携です。')
 const {data:c}=await db.from('crm_line_contacts').select('user_id,channel,blocked').eq('id',b.contact_id).single();if(!c||c.blocked||c.channel!==config.channel)throw Error('現在のLINE宛先には送信できません。')
 const token=secret();const messages:Record<string,unknown>[]=[{type:'text',text:resolved.body}]
 if(p.template==='invite')messages.push({type:'template',altText:'出店のご意向をお知らせください（参加希望は未確定）',template:{type:'buttons',text:'ご意向を選択してください。参加希望だけでは出店確定となりません。',actions:[['interested','参加希望'],['declined','辞退'],['consult','条件相談']].map(([answer,label])=>({type:'postback',label,data:new URLSearchParams({fm:token,answer}).toString()}))}})
 const {error}=await db.rpc('crm_line_store_draft',{p:{id:p.id,opportunity_id:resolved.deal,vendor_id:resolved.vendor,proposal_id:resolved.proposal,binding_id:b.id,actor_id:user.id,template_key:p.template,body:resolved.body,terms:resolved.terms,deadline:resolved.deadline,token_hash:digest(token),payload:{to:c.user_id,messages},retry_key:randomUUID()}})

 check(error);return {ok:true}
}
export async function shareLineDocument(input:unknown){
 const {user,supabase}=await requireCrmAccess()
 const p=z.object({proposal:uuid,document:uuid,confirmed:z.literal(true)}).parse(input)
 const config=lineConfig();if(!config)throw Error('LINE未接続です。')
 const {data:proposal}=await supabase.from('crm_proposals').select('vendor_id,opportunity_id').eq('id',p.proposal).single()
 if(!proposal)throw Error('提案を確認できません。')
 const {data:document}=await supabase.from('crm_documents').select('id,attachment_id').eq('id',p.document).eq('opportunity_id',proposal.opportunity_id).single()
 if(!document?.attachment_id)throw Error('同じ商談で作成・保存済みのPDFを選択してください。')
 const db=lineDb(),{data:binding}=await db.from('crm_line_bindings').select('id').eq('vendor_id',proposal.vendor_id).is('ended_at',null).single()
 if(!binding)throw Error('ベンダーがLINE未連携です。')
 const {data,error}=await db.from('crm_line_document_shares').insert({document_id:document.id,binding_id:binding.id,vendor_id:proposal.vendor_id,opportunity_id:proposal.opportunity_id,created_by:user.id,expires_at:new Date(Date.now()+7*86400000).toISOString()}).select('id').single();check(error)
 await db.from('crm_line_audit').insert({actor_id:user.id,action:'document_share',record_id:data!.id})
 return {url:`${config.origin}/vendor/line/document?id=${data!.id}`}
}
