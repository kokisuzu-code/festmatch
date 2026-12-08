'use server'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth'
import { lineConfig,lineDb,check } from '@/lib/crm-line/server'
import { secret,digest } from '@/lib/crm-line/core'
export async function connectLine(form:FormData){
 const session=await getCurrentProfile();if(!session.user||session.profile?.role!=='vendor')throw Error('ベンダーでログインしてください。')
 const ticket=String(form.get('ticket')??'');if(!/^[A-Za-z0-9_-]{43}$/.test(ticket)||!lineConfig())throw Error('連携リンクが無効です。LINEで「連携」と送信して再発行してください。')
 const db=lineDb(),{data:r}=await db.from('crm_line_link_requests').select('*').eq('ticket_hash',digest(ticket)).single()
 if(!r||!r.token||Date.parse(r.expires_at)<=Date.now())throw Error('連携リンクの期限が切れました。')
 const {data:vendor}=await db.from('vendors').select('id').eq('profile_id',session.user.id).single();if(!vendor)throw Error('既存ベンダー登録をご確認ください。')
 const {data:map}=await db.from('crm_line_vendor_accounts').select('vendor_id').eq('saas_vendor_id',vendor.id).single();if(!map)throw Error('CRMの既存ベンダーとの対応を管理者が確認する必要があります。新規ベンダーは作成しません。')
 const nonce=secret();const {error}=await db.from('crm_line_nonces').insert({hash:digest(nonce),contact_id:r.contact_id,vendor_id:map.vendor_id,profile_id:session.user.id,expires_at:r.expires_at});check(error)
 redirect(`https://access.line.me/dialog/bot/accountLink?${new URLSearchParams({linkToken:r.token,nonce})}`)
}
export async function unlinkOwnLine(){
 const session=await getCurrentProfile();if(!session.user||session.profile?.role!=='vendor')throw Error('ログインしてください。')
 const {error}=await session.supabase.rpc('crm_line_unlink_own');check(error)
}
