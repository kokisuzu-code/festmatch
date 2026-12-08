import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
export function lineConfig() {
 const {LINE_CHANNEL_ID,LINE_PROVIDER_ID,LINE_CHANNEL_SECRET,LINE_CHANNEL_ACCESS_TOKEN,LINE_BOT_USER_ID,CRM_LINE_ORIGIN}=process.env
 if(!LINE_CHANNEL_ID||!LINE_PROVIDER_ID||!LINE_CHANNEL_SECRET||!LINE_CHANNEL_ACCESS_TOKEN||!LINE_BOT_USER_ID||!CRM_LINE_ORIGIN) return null
 const origin=new URL(CRM_LINE_ORIGIN);if(origin.protocol!=='https:')return null
 return {channel:`${LINE_PROVIDER_ID}:${LINE_CHANNEL_ID}`,secret:LINE_CHANNEL_SECRET,token:LINE_CHANNEL_ACCESS_TOKEN,bot:LINE_BOT_USER_ID,origin:origin.origin}
}
export async function lineFetch(path:string, init:RequestInit={}, content=false) {
 const config=lineConfig();if(!config)throw Error('LINE未接続です。')
 return fetch(`https://${content?'api-data':'api'}.line.me/v2/bot/${path}`,{...init,signal:AbortSignal.timeout(15000),headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json',...init.headers}})
}
export function check(error:unknown){if(error)throw Error('保存・読み込みに失敗しました。設定と更新状態をご確認ください。')}
export const lineDb=()=>createAdminClient()

export function lineSendingEnabled(){return !!lineConfig()&&process.env.CRM_LINE_SEND_ENABLED==='true'&&process.env.CRM_LINE_JOBS_ENABLED==='true'&&!!process.env.CRM_LINE_CRON_SECRET}
