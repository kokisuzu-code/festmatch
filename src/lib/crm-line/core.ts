import { createHash, createHmac, timingSafeEqual, randomBytes } from 'node:crypto'
export const digest = (value:string) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export function validSignature(raw:Uint8Array, signature:string|null, key:string|undefined) {
  if (!key || !signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false
  const actual=Buffer.from(signature,'base64'), expected=createHmac('sha256',key).update(raw).digest()
  return actual.length===expected.length && timingSafeEqual(actual,expected)
}
export function retryDecision(status:number|null, acceptedId:string|null, attempt:number, firstAt:string, now=Date.now()) {
  if (status!==null && ((status>=200&&status<300)||(status===409&&!!acceptedId))) return 'accepted'
  if ((status===null||status>=500)&&attempt<5&&now-Date.parse(firstAt)<23*60*60*1000) return 'queued'
  return 'failed'
}
export function renderLine(text:string, values:Record<string,string|number|null|undefined>) {
  const missing=new Set<string>();const body=text.replace(/\{\{([^{}]+)\}\}/g,(all,key:string)=>{const v=values[key.trim()];if(v===undefined||v===null||String(v).trim()===''){missing.add(key.trim());return all}return String(v)})
  return {body,missing:[...missing]}
}
export function normalizeEvent(raw:Record<string,unknown>) {
  const source=raw.source as {type?:string;userId?:string}|undefined
  if(source?.type!=='user'||!/^U[a-f0-9]{32}$/.test(source.userId??'')||typeof raw.webhookEventId!=='string'||!Number.isSafeInteger(raw.timestamp)) return null
  const message=(raw.message??{}) as Record<string,unknown>, link=(raw.link??{}) as Record<string,unknown>, post=(raw.postback??{}) as Record<string,unknown>, unsend=(raw.unsend??{}) as Record<string,unknown>
  const data=typeof post.data==='string'?new URLSearchParams(post.data):null
  const token=data?.get('fm'), answer=data?.get('answer')
  return {id:raw.webhookEventId,user_id:source.userId,type:raw.type,at:new Date(raw.timestamp as number).toISOString(),message_id:message.id??unsend.messageId??null,message_type:message.type??null,text:typeof message.text==='string'?message.text.slice(0,5000):null,name:typeof message.fileName==='string'?message.fileName.slice(0,200):null,quoted_id:message.quotedMessageId??null,nonce_hash:typeof link.nonce==='string'?digest(link.nonce):null,link_result:link.result??null,answer:['interested','declined','consult'].includes(answer??'')?answer:null,token_hash:token&&/^[A-Za-z0-9_-]{43}$/.test(token)?digest(token):null}
}
export async function readLineBody(request:Request,max=1024*1024){
 if(Number(request.headers.get('content-length')??0)>max)throw Error('Too large')
 const reader=request.body?.getReader();if(!reader)return new Uint8Array()
 const chunks:Uint8Array[]=[];let length=0
 for(;;){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>max){await reader.cancel();throw Error('Too large')}chunks.push(part.value)}
 return new Uint8Array(Buffer.concat(chunks))
}
