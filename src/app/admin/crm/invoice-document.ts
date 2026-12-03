import { z } from 'zod'
import type { Invoice } from './model'

export const issuerSchema = z.object({
  name: z.string().trim().min(1, '発行者名を入力してください。').max(80),
  address: z.string().trim().min(1, '発行者住所を入力してください。').max(160),
  email: z.string().trim().email('お問い合わせメールを入力してください。').max(120),
  registration: z.union([z.literal(''), z.string().regex(/^T\d{13}$/, '登録番号はTと13桁の数字です。')]),
  bank: z.string().trim().min(1, '銀行名を入力してください。').max(50),
  branch: z.string().trim().min(1, '支店名を入力してください。').max(50),
  accountType: z.enum(['普通', '当座']),
  account: z.string().regex(/^\d{7}$/, '口座番号は7桁で入力してください。'),
  accountName: z.string().trim().min(1, '口座名義を入力してください。').max(80),
})
export type InvoiceIssuer = z.infer<typeof issuerSchema>
const amount = z.number().int().min(0).max(2147483647)
export const invoiceDocumentSchema = z.object({
  number: z.string().trim().min(1).max(60),
  recipient: z.string().trim().min(1).max(160),
  subject: z.string().trim().min(1).max(200),
  issued: z.string().date(), due: z.string().date(),
  net: amount, tax: amount, total: z.number().int().min(0).max(4294967294),
  issuer: issuerSchema,
  sample: z.boolean(), draft: z.boolean(),
}).refine(d => d.net + d.tax === d.total, '請求額と税額の合計が一致しません。')
export type InvoiceDocument = z.infer<typeof invoiceDocumentSchema>
export const emptyIssuer:InvoiceIssuer = { name:'',address:'',email:'',registration:'',bank:'',branch:'',accountType:'普通',account:'',accountName:'' }
export const sampleIssuer:InvoiceIssuer = { name:'FestMatch（発行見本）',address:'サンプル住所・実際の所在地ではありません',email:'sample@example.invalid',registration:'',bank:'サンプル銀行',branch:'見本支店',accountType:'普通',account:'0000000',accountName:'サンプル（実際の口座ではありません）' }

/** Export an existing invoice snapshot; never compute billable amounts from opportunity estimates. */
export function invoiceFromRecord(invoice:Invoice, issuer:InvoiceIssuer, subject:string, sample=false, now=new Date()):InvoiceDocument {
  if(invoice.payment_method!=='bank')throw new Error('このPDF出力は銀行振込用です。')
  if(!['draft','issued','sent'].includes(invoice.status))throw new Error('この状態の請求書は出力できません。')
  if(invoice.status!=='draft'&&!invoice.issued_at)throw new Error('発行日が未登録です。請求情報をご確認ください。')
  const sourceDate=invoice.issued_at?new Date(invoice.issued_at):now
  if(!Number.isFinite(sourceDate.getTime()))throw new Error('発行日をご確認ください。')
  const issued=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(sourceDate)
  const parsed=invoiceDocumentSchema.safeParse({number:invoice.invoice_no,recipient:invoice.billing_party,subject,issued,due:invoice.due_date,net:invoice.net_yen,tax:invoice.tax_yen,total:invoice.total_yen,issuer,sample,draft:invoice.status==='draft'})
  if(!parsed.success)throw new Error('請求情報または発行者設定に不備があります。請求先・期日・明細・金額をご確認ください。')
  return parsed.data
}

export function invoiceFilename(number:string, sample:boolean, draft:boolean) {
  return `${sample?'SAMPLE_':draft?'DRAFT_':''}請求書_${number.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')}.pdf`
}

// Render the same A4 hierarchy as the September invoice template. Text is rasterized
// at 2x so Japanese names work without sending customer text to a font/PDF service.
export function drawInvoice(ctx:CanvasRenderingContext2D, input:InvoiceDocument) {
  const d = invoiceDocumentSchema.parse(input)
  const width=794, height=1123, left=48, right=746
  ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,width,height)
  const money=(n:number)=>'¥'+n.toLocaleString('ja-JP')
  const date=(s:string)=>s.replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$1年$2月$3日')
  function text(value:string,x:number,y:number,size=13,maxWidth=698,bold=false,color='#26332e') {
    ctx.font=`${bold?600:400} ${size}px "Noto Sans CJK JP", "Noto Sans JP", Meiryo, sans-serif`
    ctx.fillStyle=color; ctx.textBaseline='top'
    let line='', row=0
    for (const char of value) {
      if (char==='\n' || (line && ctx.measureText(line+char).width>maxWidth)) {
        ctx.fillText(line,x,y+row*size*1.55); row++; line=char==='\n'?'':char
      } else line+=char
    }
    ctx.fillText(line,x,y+row*size*1.55)
    return y+(row+1)*size*1.55
  }
  function rule(y:number) {ctx.strokeStyle='#d5dfd8';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke()}
  function rightText(value:string,y:number,size=14,bold=false) {
    ctx.font=`${bold?600:400} ${size}px "Noto Sans CJK JP", "Noto Sans JP", Meiryo, sans-serif`
    text(value,right-ctx.measureText(value).width,y,size,698,bold)
  }
  ctx.fillStyle='#205749';ctx.fillRect(left,35,right-left,4)
  text('FestMatch',left,55,15,300,true,'#205749'); text('請求書',left,82,30,300,true)
  const metaEnd=text('請求書番号 '+d.number+'\n'+(d.draft?'作成日 ':'発行日 ')+date(d.issued),452,57,12,294)
  let y=Math.max(135,metaEnd+15)
  if(d.sample||d.draft) {
    ctx.fillStyle='#f2f5f3';ctx.fillRect(left,y,right-left,32)
    text(d.sample?'SAMPLE / 発行見本 — 実際の請求ではありません':'下書き — 正式発行前の確認用です',left+12,y+7,12,670,true)
    y+=52
  }
  text('ご請求先',left,y,11,345,false,'#66736c')
  let recipientY=text(d.recipient+' 御中',left,y+23,18,345,true)
  recipientY=text('件名：'+d.subject,left,recipientY+14,13,345)
  text('発行者',452,y,11,294,false,'#66736c')
  let issuerY=text(d.issuer.name,452,y+23,14,294,true)
  issuerY=text(d.issuer.address,452,issuerY+5,12,294)
  issuerY=text(d.issuer.email,452,issuerY+5,12,294)
  if(d.issuer.registration) issuerY=text('登録番号：'+d.issuer.registration,452,issuerY+5,12,294)
  y=Math.max(recipientY,issuerY)+25
  ctx.fillStyle='#eff5f1';ctx.fillRect(left,y,right-left,86)
  text('ご請求金額（税込）',left+16,y+12,12)
  text(money(d.total),left+16,y+34,30,385,true)
  text('お支払期限',500,y+15,12,220,false,'#66736c')
  text(date(d.due),500,y+42,16,220,true)
  y+=110
  ctx.fillStyle='#205749';ctx.fillRect(left,y,right-left,30)
  text('品目・対象',left+12,y+7,12,500,true,'#ffffff')
  text('金額（税抜）',right-108,y+7,12,100,true,'#ffffff')
  y+=42
  const rowEnd=text(d.subject,left+12,y,13,485)
  rightText(money(d.net),y)
  y=Math.max(rowEnd,y+22)+15;rule(y);y+=20
  for(const [label,value] of [['小計（税抜）',d.net],['消費税',d.tax]] as const) {
    text(label,452,y,13,160);rightText(money(value),y);y+=27
  }
  rule(y);y+=14;text('合計（税込）',452,y,15,160,true);rightText(money(d.total),y,18,true)
  y+=52;rule(y);y+=18
  text('お振込先',left,y,15,698,true);y+=30
  y=text('金融機関　'+d.issuer.bank+'　'+d.issuer.branch,left,y,13)
  y=text('口座情報　'+d.issuer.accountType+'　'+d.issuer.account,left,y+5,13)
  y=text('口座名義　'+d.issuer.accountName,left,y+5,13)
  y=text('お振込名義が請求先名と異なる場合は、事前にご連絡ください。',left,y+22,11,698,false,'#66736c')
  if(y>1050) throw new Error('請求先名・件名・住所が長いためA4に収まりません。内容を短くして再作成してください。')
  rule(1060);text(d.sample?'発行見本 / 送付・お振込みには使用しないでください。':'FestMatch',left,1074,10,650,false,'#66736c');text('1 / 1',right-28,1074,10,40)
}

// A standards-compliant one-page PDF with one JPEG XObject; offsets count bytes.
export function jpegInvoicePdf(jpeg:Uint8Array,pixelWidth=1588,pixelHeight=2246):Uint8Array {
  if(jpeg.length<4||jpeg[0]!==255||jpeg[1]!==216||jpeg[jpeg.length-2]!==255||jpeg[jpeg.length-1]!==217) throw new Error('PDF用画像を作成できませんでした。')
  const enc=new TextEncoder(), chunks:Uint8Array[]=[], offsets=[0];let size=0
  const add=(data:string|Uint8Array)=>{const bytes=typeof data==='string'?enc.encode(data):data;chunks.push(bytes);size+=bytes.length}
  const obj=(number:number,body:string)=>{offsets[number]=size;add(`${number} 0 obj\n${body}\nendobj\n`)}
  add('%PDF-1.4\n')
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>')
  obj(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>')
  offsets[4]=size;add(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);add(jpeg);add('\nendstream\nendobj\n')
  const draw='q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n'
  obj(5,`<< /Length ${enc.encode(draw).length} >>\nstream\n${draw}endstream`)
  const xref=size;add('xref\n0 6\n0000000000 65535 f \n')
  for(let i=1;i<=5;i++)add(`${String(offsets[i]).padStart(10,'0')} 00000 n \n`)
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const output=new Uint8Array(size);let offset=0;for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.length}
  return output
}

export async function downloadInvoicePdf(input:InvoiceDocument) {
  const data=invoiceDocumentSchema.parse(input)
  await document.fonts.ready
  const canvas=document.createElement('canvas');canvas.width=1588;canvas.height=2246
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('このブラウザーではPDFを作成できません。')
  ctx.scale(2,2);drawInvoice(ctx,data)
  const jpeg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('PDF画像を作成できませんでした。')),'image/jpeg',0.95))
  const bytes=jpegInvoicePdf(new Uint8Array(await jpeg.arrayBuffer()))
  const url=URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'application/pdf'}))
  const link=document.createElement('a');link.href=url;link.download=invoiceFilename(data.number,data.sample,data.draft)
  document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)
}
