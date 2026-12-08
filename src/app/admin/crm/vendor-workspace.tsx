'use client'

import LineWorkspace from './line/workspace'
import './line/line.css'
import { useState, useTransition, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createVendor, updateVendor } from './actions'
import type { Account, Deal, Proposal, Vendor } from './model'

type Props = {vendors:Vendor[];proposals:Proposal[];deals:Deal[];accounts:Account[];openDeal:(id:string)=>void}
export default function VendorWorkspace({vendors,proposals,deals,accounts,openDeal}:Props) {
  const router=useRouter()
  const [lineVendor,setLineVendor]=useState<Vendor|null>(null)
  const [query,setQuery]=useState(''),[editing,setEditing]=useState<Vendor|'new'|null>(null)
  const [notice,setNotice]=useState(''),[pending,startTransition]=useTransition()
  const rows=vendors.filter(v=>[v.vendor_number,v.name,v.category,v.contact_name].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(pending)return
    const data=new FormData(event.currentTarget),record=editing
    startTransition(async()=>{try{const result=record&&record!=='new'?await updateVendor(record.id,record.updated_at,data):await createVendor(data);setNotice(result.message);if(result.ok){setEditing(null);router.refresh()}}catch{setNotice('通信に失敗しました。再読み込みしてください。')}})
  }
  return <>
    {lineVendor&&<section className="crm-panel"><button onClick={()=>setLineVendor(null)}>ベンダー一覧に戻る</button><LineWorkspace vendor={lineVendor} vendors={vendors} proposals={proposals} deals={deals}/></section>}
    <div className="crm-title"><p>出店する取引先を管理します。同じベンダーは、複数の主催者・商談で共通のIDを使います。</p><button className="crm-primary" disabled={pending} onClick={()=>{setEditing('new');setNotice('')}}>＋ ベンダーを登録</button></div>
    {notice&&<p className="crm-notice" role="status">{notice}</p>}
    {editing&&<section className="crm-panel" aria-label="ベンダー登録・編集"><div className="crm-title"><h2>{editing==='new'?'ベンダー登録':`ベンダーID ${editing.vendor_number}`}</h2><button disabled={pending} onClick={()=>setEditing(null)}>閉じる</button></div><p>数字IDは保存時に自動採番され、変更されません。</p><form key={editing==='new'?'new':editing.id+editing.updated_at} className="crm-form" onSubmit={save}>
      {([['name','ベンダー名',160],['category','ジャンル',100],['contact_name','担当者',100],['email','メール',254],['phone','電話',40]] as const).map(([key,label,max])=><label key={key}>{label}<input name={key} required={key==='name'} maxLength={max} type={key==='email'?'email':'text'} defaultValue={editing==='new'?'':editing[key]}/></label>)}
      <button className="crm-primary" disabled={pending}>{pending?'保存中…':'保存'}</button></form></section>}
    <div className="crm-toolbar"><input aria-label="ベンダー検索" placeholder="数字ID・ベンダー名・ジャンルで検索" value={query} onChange={e=>setQuery(e.target.value)}/><span>{rows.length}件</span></div>
    <div className="crm-table-wrap"><table><thead><tr><th>ベンダーID</th><th>ベンダー名・ジャンル</th><th>連絡先</th><th>関連する主催者・商談</th><th>操作</th></tr></thead><tbody>{rows.map(v=><tr key={v.id}><td>{v.vendor_number}</td><td><button className="crm-link" onClick={()=>setLineVendor(v)}>{v.name}</button><small>{v.category||'ジャンル未登録'}</small></td><td>{v.contact_name}<small>{v.email}</small><small>{v.phone}</small></td><td>{proposals.filter(p=>p.vendor_id===v.id).map(p=>{const d=deals.find(d=>d.id===p.opportunity_id);return <div key={p.id}><button className="crm-link" onClick={()=>openDeal(p.opportunity_id)}>{d?.title??'商談未取得'}</button><small>{accounts.find(a=>a.id===d?.account_id)?.name??'主催者未取得'}</small></div>})}</td><td><button onClick={()=>setLineVendor(v)}>LINE・詳細</button> <button disabled={pending} onClick={()=>{setEditing(v);setNotice('')}}>編集</button> <Link href={`/admin/crm/mail?view=compose&vendor=${v.id}`}>メール作成</Link></td></tr>)}</tbody></table></div>
    {!rows.length&&<p className="crm-empty">該当するベンダーはありません。</p>}
  </>
}
