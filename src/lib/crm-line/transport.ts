import { retryDecision } from './core'
type Fetcher=(path:string,init:RequestInit)=>Promise<Response>
export async function deliverLineAttempt(d:{payload:unknown;retry_key:string;attempts:number;first_at:string},request:Fetcher){
 let status:number|null=null,requestId:string|null=null,acceptedId:string|null=null,messageIds:string[]=[],error:string|null=null
 try{
  const response=await request('message/push',{method:'POST',headers:{'X-Line-Retry-Key':d.retry_key},body:JSON.stringify(d.payload)})
  status=response.status;acceptedId=response.headers.get('x-line-accepted-request-id');requestId=acceptedId??response.headers.get('x-line-request-id')
  const body=await response.json();messageIds=(body.sentMessages??[]).map((x:{id:string})=>x.id)
  if(!response.ok&&!(status===409&&acceptedId))error=status===429?'送信上限・制限を確認してください。自動再試行は停止しました':status===401||status===403?'LINE認証設定を確認してください':status>=500?'LINE一時障害：同じ送信キーで再試行します':'LINEが送信を受け付けませんでした'
 }catch{error='送信結果不明：同じ送信キーで再照会します'}
 return {status:retryDecision(status,acceptedId,d.attempts,d.first_at),requestId,messageIds,error}
}
