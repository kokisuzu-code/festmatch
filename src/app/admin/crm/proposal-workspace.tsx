'use client'

import { useState, useTransition, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createProposal, updateProposal } from './actions'
import { proposalStatuses, vendorResponses, yen, type Account, type Deal, type Proposal, type Vendor } from './model'

type Props={proposals:Proposal[];vendors:Vendor[];deals:Deal[];accounts:Account[];opportunityId?:string;openDeal:(id:string)=>void}
const taxLabels={undecided:'税区分未定',inclusive:'税込',exclusive:'税抜'}
export default function ProposalWorkspace({proposals,vendors,deals,accounts,opportunityId,openDeal}:Props) {
  const router=useRouter()
  const [query,setQuery]=useState(''),[status,setStatus]=useState('all'),[editing,setEditing]=useState<Proposal|'new'|null>(null)
  const [selectedDeal,setSelectedDeal]=useState(opportunityId??''),[notice,setNotice]=useState(''),[pending,startTransition]=useTransition()
  const vendor=(id:string)=>vendors.find(v=>v.id===id)
  const deal=(id:string)=>deals.find(d=>d.id===id)
  const organizer=(id:string)=>accounts.find(a=>a.id===deal(id)?.account_id)?.name??'主催者未取得'
  const rows=proposals.filter(p=>(!opportunityId||p.opportunity_id===opportunityId)&&(status==='all'||status===p.status)&&[vendor(p.vendor_id)?.vendor_number,vendor(p.vendor_id)?.name,deal(p.opportunity_id)?.title,organizer(p.opportunity_id),p.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const record=editing&&editing!=='new'?editing:null
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(pending)return
    const form=new FormData(event.currentTarget),original=record
    startTransition(async()=>{try{const result=original?await updateProposal(original.id,original.updated_at,form):await createProposal(form);setNotice(result.message);if(result.ok){setEditing(null);router.refresh()}}catch{setNotice('通信に失敗しました。再読み込みしてください。')}})
  }
  return <section className="crm-proposals" aria-label="主催者への提案一覧">
    <div className="crm-title"><p>主催者の商談に、候補ベンダー・金額・回答状況をまとめます。</p><button className="crm-primary" disabled={pending||!vendors.length||!deals.length} onClick={()=>{setEditing('new');setSelectedDeal(opportunityId??'');setNotice('')}}>＋ 提案を追加</button></div>
    <p>「採用」は主催者の回答です。ベンダーの出店可否は別に管理します。契約締結・請求は実行しません。</p>
    {(!vendors.length||!deals.length)&&<p>先に主催者の商談とベンダーを登録してください。</p>}
    {notice&&<p className="crm-notice" role="status">{notice}</p>}
    {editing&&<section className="crm-panel" aria-label="提案の登録・編集"><div className="crm-title"><h3>{record?'提案を編集':'提案を追加'}</h3><button disabled={pending} onClick={()=>setEditing(null)}>閉じる</button></div>
      <form className="crm-form" key={record?record.id+record.updated_at:'new'} onSubmit={save}>
        {record?<p>{organizer(record.opportunity_id)} / {deal(record.opportunity_id)?.title}<br/>ベンダーID {vendor(record.vendor_id)?.vendor_number} / {vendor(record.vendor_id)?.name}</p>:<>
          {opportunityId?<><input type="hidden" name="opportunity_id" value={opportunityId}/><p>{organizer(opportunityId)} / {deal(opportunityId)?.title}</p></>:<label>主催者・商談<select name="opportunity_id" required value={selectedDeal} onChange={e=>setSelectedDeal(e.target.value)}><option value="">選択してください</option>{deals.map(d=><option key={d.id} value={d.id}>{organizer(d.id)} / {d.title}</option>)}</select></label>}
          <label>候補ベンダー<select key={selectedDeal} name="vendor_id" required defaultValue=""><option value="">数字ID・名前から選択</option>{vendors.filter(v=>!proposals.some(p=>p.opportunity_id===selectedDeal&&p.vendor_id===v.id)).map(v=><option key={v.id} value={v.id}>{v.vendor_number} / {v.name} / {v.category}</option>)}</select></label>
        </>}
        <label>提案金額（円・未定は空欄）<input type="number" name="amount_yen" min="0" max="10000000" step="1" defaultValue={record?.amount_yen??''}/></label>
        <label>税区分<select name="tax_basis" defaultValue={record?.tax_basis??'undecided'}>{Object.entries(taxLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>金額の内容・単位<input name="amount_note" placeholder="例：出店料／1日1台あたり" maxLength={160} defaultValue={record?.amount_note??''}/></label>
        <label>主催者への提案状況<select name="status" defaultValue={record?.status??'candidate'}>{proposalStatuses.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>ベンダーの回答<select name="vendor_response" defaultValue={record?.vendor_response??'unconfirmed'}>{vendorResponses.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>提案日<input type="date" name="proposed_on" defaultValue={record?.proposed_on??''}/></label><label>回答期限<input type="date" name="response_due" defaultValue={record?.response_due??''}/></label>
        <label>提案内容・回答メモ<textarea name="notes" maxLength={4000} defaultValue={record?.notes??''}/></label><button className="crm-primary" disabled={pending}>{pending?'保存中…':'保存'}</button>
      </form></section>}
    <div className="crm-toolbar"><input aria-label="提案検索" placeholder="主催者・商談・ベンダーIDで検索" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="提案状況で絞り込み" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">すべての提案状況</option>{proposalStatuses.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><span>{rows.length}件</span></div>
    {opportunityId?<div className="crm-proposal-cards">{rows.map(p=><article className="crm-panel" key={p.id}><div className="crm-title"><h3>{vendor(p.vendor_id)?.name??'ベンダー未取得'}</h3><button disabled={pending} onClick={()=>{setEditing(p);setNotice('')}}>編集</button></div><p>ベンダーID {vendor(p.vendor_id)?.vendor_number} / {vendor(p.vendor_id)?.category}</p><dl><dt>提案金額</dt><dd>{p.amount_yen===null?'未定':yen(p.amount_yen)}（{taxLabels[p.tax_basis]}）<small>{p.amount_note}</small></dd><dt>主催者</dt><dd>{proposalStatuses.find(s=>s[0]===p.status)?.[1]}</dd><dt>ベンダー</dt><dd>{vendorResponses.find(s=>s[0]===p.vendor_response)?.[1]}</dd><dt>回答期限</dt><dd>{p.response_due??'未定'}</dd></dl><Link href={`/admin/crm/mail?view=compose&proposal=${p.id}&deal=${p.opportunity_id}&vendor=${p.vendor_id}`}>ベンダーへメール</Link><p className="crm-notes">{p.notes||'メモなし'}</p></article>)}</div>:<div className="crm-table-wrap"><table><thead><tr>{!opportunityId&&<th>主催者・商談</th>}<th>候補ベンダー</th><th>提案金額</th><th>主催者への提案状況</th><th>ベンダーの回答</th><th>日程</th><th>提案内容</th><th>操作</th></tr></thead><tbody>{rows.map(p=><tr key={p.id}>{!opportunityId&&<td>{organizer(p.opportunity_id)}<small><button className="crm-link" onClick={()=>openDeal(p.opportunity_id)}>{deal(p.opportunity_id)?.title??'商談未取得'}</button></small></td>}<td>{vendor(p.vendor_id)?.name??'ベンダー未取得'}<small>ベンダーID {vendor(p.vendor_id)?.vendor_number??'—'}</small><small>{vendor(p.vendor_id)?.category}</small></td><td>{p.amount_yen===null?'未定':yen(p.amount_yen)}<small>{taxLabels[p.tax_basis]}</small><small>{p.amount_note}</small></td><td>{proposalStatuses.find(s=>s[0]===p.status)?.[1]}</td><td>{vendorResponses.find(s=>s[0]===p.vendor_response)?.[1]}</td><td>提案：{p.proposed_on??'未定'}<small>期限：{p.response_due??'未定'}</small></td><td><p className="crm-notes">{p.notes||'なし'}</p></td><td><button disabled={pending} onClick={()=>{setEditing(p);setNotice('')}}>詳細・編集</button><small><Link href={`/admin/crm/mail?view=compose&proposal=${p.id}&deal=${p.opportunity_id}&vendor=${p.vendor_id}`}>ベンダーへメール</Link></small></td></tr>)}</tbody></table></div>}
    {!rows.length&&<p className="crm-empty">該当する提案はありません。</p>}
  </section>
}
