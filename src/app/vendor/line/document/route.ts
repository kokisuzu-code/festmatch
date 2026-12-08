import { mayReadLineRecord } from '@/lib/crm-line/access'
import { getCurrentProfile } from '@/lib/auth'
import { lineDb } from '@/lib/crm-line/server'
export async function GET(request:Request){
 const session=await getCurrentProfile();if(!session.user||session.profile?.role!=='vendor')return new Response(null,{status:403})
 const db=lineDb(),id=new URL(request.url).searchParams.get('id')
 const {data:share}=await db.from('crm_line_document_shares').select('*').eq('id',id??'').is('revoked_at',null).gt('expires_at',new Date().toISOString()).single()
 if(!share)return new Response(null,{status:404})
 const {data:binding}=await db.from('crm_line_bindings').select('profile_id,vendor_id,ended_at').eq('id',share.binding_id).single()
 if(!mayReadLineRecord(binding,session.user.id,share.expires_at,share.vendor_id))return new Response(null,{status:404})
 const {data:document}=await db.from('crm_documents').select('attachment_id,opportunity_id').eq('id',share.document_id).single()
 if(!document?.attachment_id||document.opportunity_id!==share.opportunity_id)return new Response(null,{status:404})
 const {data:attachment}=await db.from('crm_mail_attachments').select('storage_path,name').eq('id',document.attachment_id).single()
 if(!attachment)return new Response(null,{status:404})
 const {data:file,error}=await db.storage.from('crm-mail-private').download(attachment.storage_path)
 if(error||!file)return new Response(null,{status:404})
 return new Response(file,{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
}
