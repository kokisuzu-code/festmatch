import { validSecret } from '@/lib/crm-mail/crypto'
import { runLineWorker } from '@/lib/crm-line/worker'
import { lineDb } from '@/lib/crm-line/server'
export const runtime='nodejs'
export const maxDuration=300
export async function GET(request:Request){
 if(!process.env.CRM_LINE_CRON_SECRET||!validSecret(request.headers.get('authorization')??'',`Bearer ${process.env.CRM_LINE_CRON_SECRET}`))return new Response(null,{status:401})
 try{const result=await runLineWorker();const {error}=await lineDb().from('crm_line_audit').insert({action:'worker',record_id:JSON.stringify(result)});if(error)throw Error('Audit failed');return Response.json(result,{headers:{'Cache-Control':'no-store'}})}catch{await lineDb().from('crm_line_audit').insert({action:'worker_failed',record_id:'キュー・DB接続・Storageを確認してください'});return Response.json({error:'LINE処理に失敗しました。実行待ちと失敗履歴を確認してください。'},{status:503})}
}
