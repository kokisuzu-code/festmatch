import { mayReadLineRecord } from '@/lib/crm-line/access'
import { getCurrentProfile } from '@/lib/auth'
import { lineDb } from '@/lib/crm-line/server'
import { notFound } from 'next/navigation'
export const dynamic='force-dynamic'
export const metadata={title:'出店のご案内 | FestMatch',robots:{index:false,follow:false}}
export default async function Page({searchParams}:{searchParams:Promise<{id?:string}>}){
 const session=await getCurrentProfile();if(!session.user||session.profile?.role!=='vendor')notFound()
 const {id}=await searchParams,db=lineDb()
 const {data:d}=await db.from('crm_line_dispatches').select('binding_id,body,status,deadline,terms,response,proposal_id').eq('id',id??'').single()
 if(!d||d.status!=='accepted')notFound()
 const {data:b}=await db.from('crm_line_bindings').select('profile_id,ended_at').eq('id',d.binding_id).single()
 if(!mayReadLineRecord(b,session.user.id,d.deadline))notFound()
 const {data:current}=await db.rpc('crm_line_terms',{p:d.proposal_id})
 const changed=JSON.stringify(current)!==JSON.stringify(d.terms)
 return <main style={{maxWidth:720,padding:24,margin:'32px auto'}}><h1>{d.terms.title} 出店のご案内</h1>{changed?<p>募集条件が変更されました。最新のLINEでのご案内をご確認ください。</p>:<><p>参加希望の回答だけでは出店は確定しません。LINEの回答ボタンでご意向をお知らせください。</p><pre style={{whiteSpace:'pre-wrap',font:'inherit',lineHeight:1.8}}>{d.body}</pre><p>回答状況：{({interested:'参加希望（出店未確定）',declined:'今回は見送り',consult:'条件を相談'} as Record<string,string>)[d.response]??'未回答'}</p></>}</main>
}
