import { NextResponse } from 'next/server'
import { lineConfig,lineDb } from '@/lib/crm-line/server'
import { validSignature,normalizeEvent,readLineBody } from '@/lib/crm-line/core'
export const runtime='nodejs'
export async function POST(request:Request) {
 const config=lineConfig();if(!config)return NextResponse.json({error:'LINE not configured'},{status:503})
 let bytes:Uint8Array;try{bytes=await readLineBody(request)}catch{return new Response(null,{status:413})}
 if(!validSignature(bytes,request.headers.get('x-line-signature'),config.secret))return new Response(null,{status:401})
 try{
  const payload=JSON.parse(Buffer.from(bytes).toString('utf8'))
  if(payload.destination!==config.bot||!Array.isArray(payload.events))return new Response(null,{status:400})
  const events=payload.events.map(normalizeEvent).filter(Boolean)
  const {error}=await lineDb().rpc('crm_line_ingest',{p_channel:config.channel,p_events:events})
  return new Response(null,{status:error?503:200}) // Only acknowledge AFTER durable commit. Cron owns subsequent processing.
 }catch{return new Response(null,{status:400})}
}
