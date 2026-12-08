import { requireCrmAccess } from '../../access'
import { lineDb } from '@/lib/crm-line/server'
export async function GET(request:Request){
 await requireCrmAccess();const id=new URL(request.url).searchParams.get('id');const db=lineDb()
 const {data:m}=await db.from('crm_line_messages').select('storage_path,unsent,file_state,name').eq('id',id??'').single()
 if(!m||m.unsent||m.file_state!=='ready'||!m.storage_path)return new Response(null,{status:404})
 const {data:file,error}=await db.storage.from('crm-line-private').download(m.storage_path);if(error||!file)return new Response(null,{status:404})
 const {data:current}=await db.from('crm_line_messages').select('unsent').eq('id',id??'').single();if(!current||current.unsent)return new Response(null,{status:410})
 return new Response(file,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(m.name??'LINE-attachment')}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
}
