'use client'

import { useState, type FormEvent } from 'react'
import type { Invoice, Contract, ChildContract, Deal } from './model'
import { yen } from './model'
import { downloadInvoicePdf, emptyIssuer, issuerSchema, sampleIssuer, invoiceFromRecord, type InvoiceIssuer } from './invoice-document'

type Props = { invoices:Invoice[]; contracts:Contract[]; childContracts:ChildContract[]; deals:Deal[]; collected:(id:string)=>number; sampleMode?:boolean; issuerStorageKey?:string }
const fields = [
  ['name','発行者名',80],['address','発行者住所',160],['email','お問い合わせメール',120],
  ['registration','登録番号（該当する場合）',14],['bank','銀行名',50],['branch','支店名',50],
  ['account','口座番号（7桁）',7],['accountName','口座名義（カナ）',80],
] as const

export default function InvoiceWorkspace({ invoices,contracts,childContracts,deals,collected,sampleMode=false,issuerStorageKey }:Props) {
  const [settings,setSettings]=useState(false)
  const [issuer,setIssuer]=useState<InvoiceIssuer>(sampleMode?sampleIssuer:emptyIssuer)
  const [pendingInvoice,setPendingInvoice]=useState<Invoice|null>(null)
  const [busy,setBusy]=useState<string|null>(null)
  const [notice,setNotice]=useState('')
  function loadIssuer() {
    if(sampleMode)return issuer
    if(!issuerStorageKey)return null
    try {const value=issuerSchema.safeParse(JSON.parse(localStorage.getItem(issuerStorageKey)||'null'));return value.success?value.data:null} catch {return null}
  }
  function openSettings() {setIssuer(loadIssuer()??emptyIssuer);setPendingInvoice(null);setSettings(true);setNotice('')}
  async function exportPdf(invoice:Invoice, config?:InvoiceIssuer) {
    if(busy)return
    const selected=config??loadIssuer()
    if(!selected) {setPendingInvoice(invoice);setSettings(true);setNotice('初回だけ、発行者と振込先を設定してください。');return}
    setBusy(invoice.id);setNotice('')
    try {
      const parentId=invoice.contract_id??childContracts.find(c=>c.id===invoice.child_contract_id)?.contract_id
      const parent=contracts.find(c=>c.id===parentId)
      const event=deals.find(d=>d.id===parent?.opportunity_id)
      const service=({brokerage:'仲介手数料',booth_fee:'出店料'} as Record<string,string>)[invoice.service_code]??invoice.service_code
      const data=invoiceFromRecord(invoice,selected,event?`${service} / ${event.title}`:service,sampleMode)
      await downloadInvoicePdf(data)
      setNotice('PDFのダウンロードを開始しました。ブラウザーのダウンロード一覧をご確認ください。')
    } catch(error) {setNotice(error instanceof Error?error.message:'PDFを作成できませんでした。')}
    finally {setBusy(null)}
  }
  async function saveSettings(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed=issuerSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)))
    if(!parsed.success){setNotice(parsed.error.issues[0]?.message??'入力内容をご確認ください。');return}
    if(!sampleMode) {
      if(!issuerStorageKey){setNotice('設定の保存先を確認できませんでした。再読み込みしてください。');return}
      try{localStorage.setItem(issuerStorageKey,JSON.stringify(parsed.data))}catch{setNotice('このブラウザーでは設定を保存できません。保存領域の設定をご確認ください。');return}
    }
    setIssuer(parsed.data);setSettings(false);setNotice(sampleMode?'見本の発行者情報を更新しました。':'発行者・振込先をこのブラウザーに保存しました。')
    const requested=pendingInvoice;setPendingInvoice(null)
    if(requested)await exportPdf(requested,parsed.data)
  }
  return <>
    <div className="crm-title"><p>{sampleMode?'サンプル請求書をボタン一つでPDF保存できます。':'登録済みの請求情報からPDFを作成できます。'}</p><button onClick={openSettings} disabled={!!busy}>発行者・振込先</button></div>
    <p>PDF作成で請求状態は変わりません。メール送信・決済は行いません。</p>
    {notice&&<p className="crm-notice" role="status">{notice}</p>}
    {settings&&<section className="crm-panel" aria-label="請求書の発行者設定"><div className="crm-title"><h2>発行者・振込先</h2><button disabled={!!busy} onClick={()=>{setSettings(false);setPendingInvoice(null)}}>閉じる</button></div>
      <p>{sampleMode?'確認用の架空の情報です。サンプルPDFには「発行見本」と表示します。':'設定はこの端末のブラウザーに保存します。共有端末では使用後に設定を削除してください。'}</p>
      <form key={JSON.stringify(issuer)} className="crm-form" onSubmit={saveSettings}>
        {fields.map(([key,label,max])=><label key={key}>{label}<input name={key} defaultValue={issuer[key]} required={key!=='registration'} maxLength={max} type={key==='email'?'email':'text'} pattern={key==='registration'?'T[0-9]{13}':key==='account'?'[0-9]{7}':undefined} inputMode={key==='account'?'numeric':undefined}/></label>)}
        <label>口座種別<select name="accountType" defaultValue={issuer.accountType}><option>普通</option><option>当座</option></select></label>
        <button className="crm-primary" disabled={!!busy}>{pendingInvoice?'保存してPDFを作成':'設定を保存'}</button>
      </form>
      {!sampleMode&&<button onClick={()=>{try{if(issuerStorageKey)localStorage.removeItem(issuerStorageKey);setIssuer(emptyIssuer);setNotice('このブラウザーの発行者・振込先設定を削除しました。')}catch{setNotice('設定を削除できませんでした。')}}}>このブラウザーの設定を削除</button>}
    </section>}
    <div className="crm-table-wrap"><table><thead><tr><th>請求番号</th><th>関連契約</th><th>請求先</th><th>請求額</th><th>期日</th><th>請求状態</th><th>入金純額</th><th>請求書</th></tr></thead><tbody>{invoices.map(i=><tr key={i.id}><td>{i.invoice_no}</td><td>{contracts.find(c=>c.id===i.contract_id)?.contract_no??childContracts.find(c=>c.id===i.child_contract_id)?.child_no??'不明'}</td><td>{i.billing_party}</td><td>{yen(Number(i.total_yen))}</td><td>{i.due_date}</td><td>{({draft:'下書き',issued:'発行済み',sent:'送付済み',void:'取消'} as Record<string,string>)[i.status]??i.status}</td><td>{yen(collected(i.id))}</td><td><button className="crm-primary" disabled={!!busy||!['draft','issued','sent'].includes(i.status)||i.payment_method!=='bank'} onClick={()=>exportPdf(i)}>{busy===i.id?'PDF作成中…':sampleMode?'サンプルPDFを保存':i.status==='draft'?'下書きPDFを保存':'請求書PDFを保存'}</button></td></tr>)}</tbody></table></div>
    {!invoices.length&&<p className="crm-empty">請求書はまだありません。登録済みの請求情報がここに表示されます。</p>}
  </>
}
