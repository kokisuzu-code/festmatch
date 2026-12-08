'use client'

import { useState, useTransition, useEffect, useRef, type FormEvent } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { addActivity, createAccount, createDeal, moveDeal, updateDeal, saveNextAction, createLead, convertLead } from './actions'
import DealFields from './deal-fields'
import LineWorkspace from './line/workspace'
import './line/line.css'
import VendorWorkspace from './vendor-workspace'
import ProposalWorkspace from './proposal-workspace'
import InvoiceWorkspace from './invoice-workspace'
import { stages, estimate, yen, type Vendor, type Proposal, type Account, type Deal, type Activity, type Lead, type Contract, type ChildContract, type Invoice, type Payment, type Stage } from './model'

type Props = { sampleMode?:boolean; issuerStorageKey?:string; vendors:Vendor[]; proposals:Proposal[]; accounts:Account[]; deals:Deal[]; activities:Activity[]; leads:Lead[]; contracts:Contract[]; childContracts:ChildContract[]; invoices:Invoice[]; payments:Payment[] }
type Result = {ok:boolean;message:string}
const tabs = ['ホーム','問い合わせ','主催者','ベンダー','商談','提案','契約','請求書','売上管理','ToDo'] as const
type Tab = typeof tabs[number]

export default function Console({sampleMode=false,issuerStorageKey,vendors,proposals,accounts,deals,activities,leads,contracts,childContracts,invoices,payments}:Props) {
  const router = useRouter()
  const params = useSearchParams()
  const backButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement|null>(null)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const [tab,setTab] = useState<Tab>('商談')
  const [mode,setMode] = useState<'board'|'list'>('board')
  const [query,setQuery] = useState('')
  const [accountFilter,setAccountFilter] = useState('all')
  const [dueFilter,setDueFilter] = useState('all')
  const [showClosed,setShowClosed] = useState(['completed','lost'].includes(params.get('stage')??''))
  const [stageFilter,setStageFilter] = useState(params.get('stage')??'all')
  const [recordTab,setRecordTab] = useState<'details'|'activity'|'contracts'|'proposals'|'line'>('details')
  const [selected,setSelected] = useState<string|null>(params.get('deal'))
  const [contractId,setContractId] = useState<string|null>(null)
  const [create,setCreate] = useState<'account'|'deal'|'lead'|null>(null)
  const [editingDeal,setEditingDeal] = useState<Deal|null>(null)
  const [leadQuery,setLeadQuery] = useState('')
  const [leadStatus,setLeadStatus] = useState('all')
  const [selectedLead,setSelectedLead] = useState<string|null>(null)
  const [message,setMessage] = useState<Result|null>(null)
  const [dragging,setDragging] = useState<string|null>(null)
  const [pending,startTransition] = useTransition()
  const current = deals.find(d=>d.id===selected)
  const currentLead = leads.find(l=>l.id===selectedLead)
  const visibleLeads = leads.filter(l=>(leadStatus==='all'||l.status===leadStatus)&&[l.organization,l.contact_name,l.email,l.phone,l.event_name,l.venue,l.notes].join(' ').toLowerCase().includes(leadQuery.trim().toLowerCase()))
  const accountName = (id:string) => accounts.find(a=>a.id===id)?.name??'主催者未取得'
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  const activeStages = stages.filter(([stage])=>showClosed||!['completed','lost'].includes(stage))
  const visible = deals.filter(d=>(stageFilter==='all'||d.stage===stageFilter)&&[d.title,accountName(d.account_id),d.venue].join(' ').toLowerCase().includes(query.trim().toLowerCase()) && (showClosed||!['completed','lost'].includes(d.stage)) && (accountFilter==='all'||d.account_id===accountFilter) && (dueFilter==='all'||(dueFilter==='unset'?!d.next_action_date:!!d.next_action_date&&(dueFilter==='today'?d.next_action_date===today:d.next_action_date<today))))
  const issued = invoices.filter(i=>i.status==='issued'||i.status==='sent')
  const collected = (id:string) => payments.filter(p=>p.invoice_id===id).reduce((sum,p)=>sum+(p.kind==='refund'?-p.amount_yen:p.amount_yen),0)
  const totalBilled = issued.reduce((sum,i)=>sum+Number(i.total_yen),0)
  const totalPaid = issued.reduce((sum,i)=>sum+collected(i.id),0)
  const outstanding = issued.reduce((sum,i)=>sum+Math.max(0,Number(i.total_yen)-collected(i.id)),0)
  const parent = contracts.find(c=>c.id===contractId)

  const truncated = [accounts,deals,activities,leads,contracts,childContracts,invoices,payments,vendors,proposals].some(rows=>rows.length>=1000)
  function run(fn:()=>Promise<Result>, success?:()=>void) {
    if (pending) return
    setMessage(null)
    startTransition(async()=>{
      try {
        const result=await fn()
        setMessage(result)
        if(result.ok){success?.();router.refresh()}
      } catch { setMessage({ok:false,message:'通信に失敗しました。再読み込みしてご確認ください。'}) }
    })
  }
  function submit(e:FormEvent<HTMLFormElement>, fn:(data:FormData)=>Promise<Result>, success?:()=>void) {
    e.preventDefault()
    const form=e.currentTarget
    const data=new FormData(form)
    run(()=>fn(data),()=>{form.reset();success?.()})
  }
  function change(d:Deal,to:Stage) {
    if(d.stage!==to) run(()=>moveDeal(d.id,d.stage,to,d.updated_at))
  }
  useEffect(()=>{if(selected)backButton.current?.focus()},[selected])
  function closeDeal() {setSelected(null);setEditingDeal(null);requestAnimationFrame(()=>{if(opener.current?.isConnected)opener.current.focus();else listHeading.current?.focus()})}
  function openDeal(id:string) {opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setSelected(id);setTab('商談');setCreate(null);setRecordTab('details');setEditingDeal(null)}
  function openTab(t:Tab) {setTab(t);setCreate(null);setSelected(null);setContractId(null);setSelectedLead(null);setEditingDeal(null)}
  return <main className={current&&tab==='商談'?'crm crm-deal-open':'crm'}>
    <header className="crm-header"><Link href="/admin" className="crm-brand">FestMatch <span>Business Console</span></Link><span>運営者専用 / CRM</span><Link href="/admin">運営管理</Link></header>
    <div className="crm-shell">
      <nav className="crm-nav" aria-label="CRMメニュー"><Link href="/admin/crm/operations?view=calendar">カレンダー</Link><Link href="/admin/crm/operations?view=outreach">一括打診</Link><Link href="/admin/crm/operations?view=documents">書類連携</Link>{tabs.map(t=><button key={t} type="button" aria-current={tab===t?'page':undefined} onClick={()=>t==='ホーム'?router.push('/admin/crm/operations?view=home'):t==='ToDo'?router.push('/admin/crm/mail?view=tasks'):openTab(t)}>{t}</button>)}<Link href="/admin/crm/operations?view=home">営業ホーム</Link><Link href="/admin/crm/mail">メール</Link><Link href="/admin/crm/mail?view=templates">メールテンプレート</Link><Link href="/admin/crm/mail?view=tasks">タスク管理</Link></nav>
      <section className="crm-main" aria-busy={pending}>
        <div className="crm-title crm-list-title"><div><p>FestMatch / CRM</p><h1 ref={listHeading} tabIndex={-1}>{tab}</h1></div>{tab==='商談'&&<button className="crm-primary" disabled={pending||!accounts.length} onClick={()=>setCreate('deal')}>＋ 商談を作成</button>}{tab==='主催者'&&<button className="crm-primary" disabled={pending} onClick={()=>setCreate('account')}>＋ 主催者を作成</button>}{tab==='問い合わせ'&&<button className="crm-primary" disabled={pending} onClick={()=>{setSelectedLead(null);setCreate('lead')}}>＋ 問い合わせを登録</button>}</div>
        {message&&<p className={message.ok?'crm-notice':'crm-error'} role={message.ok?'status':'alert'}>{message.message}</p>}
        {truncated&&<p className="crm-error" role="alert">取得上限に達しました。表示と集計は取得範囲内のみです。</p>}
        {create&&<section className="crm-panel"><div className="crm-title"><h2>{create==='account'?'新規主催者':create==='lead'?'問い合わせ登録':'新規商談'}</h2><button onClick={()=>setCreate(null)} disabled={pending}>閉じる</button></div>
          {create==='lead'?<form className="crm-form" onSubmit={e=>submit(e,createLead,()=>setCreate(null))}>
            <label>団体名・企業名<input name="organization" required maxLength={160}/></label><label>担当者<input name="contact_name" maxLength={100}/></label><label>メール<input name="email" type="email" maxLength={254}/></label><label>電話<input name="phone" maxLength={40}/></label><label>イベント名<input name="event_name" maxLength={160}/></label><label>開催日<input name="event_date" type="date"/></label><label>会場<input name="venue" maxLength={300}/></label><label>流入経路<select name="source"><option value="phone">電話</option><option value="email">メール</option><option value="referral">紹介</option><option value="manual">その他</option></select></label><label>相談内容<textarea name="notes" maxLength={4000}/></label><button className="crm-primary" disabled={pending}>保存</button>
          </form>:create==='account'?<form className="crm-form" onSubmit={e=>submit(e,createAccount,()=>setCreate(null))}>
            <label>団体名・企業名<input name="name" required maxLength={160}/></label><label>業種<input name="category" maxLength={100}/></label><label>担当者<input name="contact_name" maxLength={100}/></label><label>メール<input type="email" name="email" maxLength={254}/></label><label>電話<input name="phone" maxLength={40}/></label><button className="crm-primary" disabled={pending}>保存</button>
          </form>:<form className="crm-form" onSubmit={e=>submit(e,createDeal,()=>setCreate(null))}>
            <label>主催者<select name="account_id" required defaultValue=""><option value="" disabled>選択してください</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><DealFields/><button className="crm-primary" disabled={pending}>保存</button>
          </form>}
        </section>}
        {tab==='商談'&&<>
          {!current&&<>
          <label>ステージ<select aria-label="ステージで絞り込み" value={stageFilter} onChange={e=>setStageFilter(e.target.value)}><option value="all">すべて</option>{stages.map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label><div className="crm-metrics"><div><small>進行中の商談</small><strong>{deals.filter(d=>!['confirmed','completed','lost'].includes(d.stage)).length}件</strong></div><div><small>進行中の仲介見込額</small><strong>{yen(deals.filter(d=>!['confirmed','completed','lost'].includes(d.stage)).reduce((s,d)=>s+estimate(d),0))}</strong></div><div><small>出店確定の仲介見込額</small><strong>{yen(deals.filter(d=>d.stage==='confirmed').reduce((s,d)=>s+estimate(d),0))}</strong></div></div>
          {!accounts.length&&<p>商談を作成するには、先に主催者を登録してください。 <button onClick={()=>{openTab('主催者');setCreate('account')}}>主催者を追加</button></p>}
          <div className="crm-toolbar"><input aria-label="商談検索" placeholder="商談名・主催者・会場で検索" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="主催者で絞り込み" value={accountFilter} onChange={e=>setAccountFilter(e.target.value)}><option value="all">すべての主催者</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select><select aria-label="対応期限で絞り込み" value={dueFilter} onChange={e=>setDueFilter(e.target.value)}><option value="all">すべての対応期限</option><option value="today">本日対応</option><option value="overdue">期限超過</option><option value="unset">次回対応未設定</option></select><label className="crm-inline-check"><input type="checkbox" checked={showClosed} onChange={e=>setShowClosed(e.target.checked)}/>完了・失注も表示</label><span>{visible.length}件</span><button aria-pressed={mode==='board'} onClick={()=>setMode('board')}>Kanban</button><button aria-pressed={mode==='list'} onClick={()=>setMode('list')}>リスト</button></div>
          </>}
          <div className="crm-workspace"><div className="crm-workspace-board" hidden={!!current}>{mode==='board'?<div className="crm-board" style={{gridTemplateColumns:'repeat('+activeStages.length+', minmax(188px,1fr))'}}>{activeStages.map(([key,label])=>{
            const column=visible.filter(d=>d.stage===key)
            return <section key={key} className="crm-column" onDragOver={e=>{if(dragging&&!pending)e.preventDefault()}} onDrop={e=>{e.preventDefault();const d=deals.find(x=>x.id===dragging);setDragging(null);if(d&&!pending)change(d,key)}}>
              <header><h2>{label} <span>{column.length}</span></h2><strong>{yen(column.reduce((s,d)=>s+estimate(d),0))}</strong></header>
              {column.map(d=><article className={'crm-card'+(selected===d.id?' crm-card-selected':'')} key={d.id} draggable={!pending} onDragStart={e=>{setDragging(d.id);e.dataTransfer.setData('text/plain',d.id);e.dataTransfer.effectAllowed='move'}} onDragEnd={()=>setDragging(null)}>
                <button className="crm-link" aria-pressed={selected===d.id} onClick={()=>openDeal(d.id)}>{d.title}</button><small>{accountName(d.account_id)}</small><strong>{yen(estimate(d))}</strong><span>開催日：{d.event_date??'未定'}</span><span>出店：{d.expected_units}台</span><span className={d.next_action_date&&d.next_action_date<today?'crm-overdue':''}>次回：{d.next_action_date??'未設定'}</span>
              </article>)}
              {!column.length&&<p className="crm-empty">商談なし</p>}
            </section>
          })}</div>:<div className="crm-table-wrap"><table><thead><tr><th>商談名</th><th>主催者</th><th>ステージ</th><th>開催日</th><th>見込額</th></tr></thead><tbody>{visible.map(d=><tr key={d.id}><td><button className="crm-link" onClick={()=>openDeal(d.id)}>{d.title}</button></td><td>{accountName(d.account_id)}</td><td>{stages.find(s=>s[0]===d.stage)?.[1]}</td><td>{d.event_date??'未定'}</td><td>{yen(estimate(d))}</td></tr>)}</tbody></table></div>}
          </div>{current&&<section className="crm-panel crm-record-panel" aria-label="商談詳細" key={current.id} onKeyDown={e=>{if(e.key==='Escape'&&!editingDeal)closeDeal()}}><div className="crm-title"><div><p>{accountName(current.account_id)}</p><h1>{current.title}</h1></div><button onClick={()=>setRecordTab('line')}>LINEで打診</button><Link href={`/admin/crm/mail?view=compose&deal=${current.id}&account=${current.account_id}`}>メール作成</Link><Link href={`/admin/crm/mail?view=activity&deal=${current.id}&account=${current.account_id}`}>メール履歴</Link><button ref={backButton} onClick={closeDeal}>商談一覧に戻る</button></div>
            <div className="crm-path">{stages.map(([key,label])=><button key={key} disabled={pending||current.stage===key} aria-current={current.stage===key?'step':undefined} onClick={()=>change(current,key)}>{label}</button>)}</div>
            <p>ステージ変更は契約締結・請求・決済を実行しません。</p>
            <div className="crm-record-tabs">{([['details','詳細'],['activity','活動履歴'],['contracts','関連契約'],['proposals','提案ベンダー'],['line','LINE連絡']] as const).map(([key,label])=><button key={key} aria-pressed={recordTab===key} onClick={()=>setRecordTab(key)}>{label}</button>)}</div><div className="crm-detail crm-record-detail"><div hidden={recordTab!=='line'} className="crm-line-host"><LineWorkspace key={current.id} deal={current} vendors={vendors} proposals={proposals} deals={deals}/></div>{recordTab==='details'&&<section><div className="crm-title"><h3>基本情報</h3>{!editingDeal&&<button disabled={pending} onClick={()=>setEditingDeal({...current})}>編集</button>}</div>{editingDeal?<form className="crm-edit-deal" key={editingDeal.id+editingDeal.updated_at} onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);run(()=>updateDeal(editingDeal.id,editingDeal.updated_at,data),()=>setEditingDeal(null))}}><DealFields deal={editingDeal}/><p>仲介見込額は希望台数 × 出店料 × 手数料率で計算します。</p><div className="crm-toolbar"><button className="crm-primary" disabled={pending}>変更を保存</button><button type="button" disabled={pending} onClick={()=>setEditingDeal(null)}>キャンセル</button></div></form>:<><dl><dt>開催日</dt><dd>{current.event_date??'未定'}</dd><dt>会場</dt><dd>{current.venue||'未定'}</dd><dt>希望台数</dt><dd>{current.expected_units}</dd><dt>出店料</dt><dd>{yen(current.booth_fee_yen)}</dd><dt>手数料率</dt><dd>{current.commission_bps / 100}%</dd><dt>仲介見込額</dt><dd>{yen(estimate(current))}</dd></dl>
              <form onSubmit={e=>submit(e,data=>saveNextAction(current.id,current.updated_at,data))}><label>次回対応日<input key={current.next_action_date??''} type="date" name="next_action_date" defaultValue={current.next_action_date??''}/></label><button disabled={pending}>保存</button></form></>
              }</section>}{recordTab==='proposals'&&<ProposalWorkspace key={current.id} proposals={proposals} vendors={vendors} deals={deals} accounts={accounts} opportunityId={current.id} openDeal={openDeal}/>} {recordTab==='contracts'&&<section><h3>関連契約</h3>{!contracts.some(c=>c.opportunity_id===current.id)&&<p>関連契約なし</p>}{contracts.filter(c=>c.opportunity_id===current.id).map(c=><p key={c.id}><button className="crm-link" onClick={()=>{openTab('契約');setContractId(c.id)}}>{c.contract_no}</button> {c.status}</p>)}</section>}{<div className="crm-toolbar"><Link href={`/admin/crm/operations?view=timeline&deal=${current.id}`}>統合活動履歴</Link><Link href={`/admin/crm/operations?view=outreach&deal=${current.id}`}>ベンダーに一括打診</Link><Link href={`/admin/crm/operations?view=documents&deal=${current.id}`}>書類を作成</Link></div>}{recordTab==='activity'&&<section><h3>活動履歴</h3><form onSubmit={e=>submit(e,data=>addActivity(current.id,data))}><label>種別<select name="kind"><option value="phone">電話</option><option value="email">メール</option><option value="meeting">商談</option><option value="note">メモ</option></select></label><label>内容<textarea name="body" required maxLength={4000}/></label><button className="crm-primary" disabled={pending}>記録する</button></form>
              {activities.filter(a=>a.opportunity_id===current.id).map(a=><article className="crm-activity" key={a.id}><small>{a.kind} / {new Date(a.created_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})}</small><p>{a.body}</p></article>)}
            </section>}</div>
          </section>}</div>
        </>}
        {tab==='主催者'&&<><p>営業活動の中心となる取引先です。商談ごとに提案ベンダーを紐づけます。</p><div className="crm-table-wrap"><table><thead><tr><th>主催者名</th><th>担当者</th><th>メール</th><th>関連商談</th><th>提案ベンダー</th></tr></thead><tbody>{accounts.map(a=><tr key={a.id}><td>{a.name}<small>{a.category}</small></td><td>{a.contact_name}</td><td>{a.email}<small><Link href={`/admin/crm/mail?view=compose&account=${a.id}`}>メール作成</Link></small></td><td>{deals.filter(d=>d.account_id===a.id).map(d=><div key={d.id}><button className="crm-link" onClick={()=>openDeal(d.id)}>{d.title}</button></div>)}</td><td>{vendors.filter(v=>proposals.some(p=>p.vendor_id===v.id&&deals.some(d=>d.id===p.opportunity_id&&d.account_id===a.id))).map(v=><div key={v.id}>{v.vendor_number} / {v.name}</div>)}</td></tr>)}</tbody></table></div></>}
        {tab==='ベンダー'&&<VendorWorkspace vendors={vendors} proposals={proposals} deals={deals} accounts={accounts} openDeal={openDeal}/>}
        {tab==='提案'&&<ProposalWorkspace proposals={proposals} vendors={vendors} deals={deals} accounts={accounts} openDeal={openDeal}/>}
        {tab==='問い合わせ'&&<><p>電話・メールなどの問い合わせを登録して、既存主催者または新規主催者の商談に変換できます。公開HPフォームは未接続です。</p><div className="crm-toolbar"><input aria-label="問い合わせ検索" placeholder="団体名・連絡先・相談内容で検索" value={leadQuery} onChange={e=>setLeadQuery(e.target.value)}/><select aria-label="問い合わせの状態" value={leadStatus} onChange={e=>setLeadStatus(e.target.value)}><option value="all">すべての状態</option><option value="new">未対応</option><option value="contacted">対応中</option><option value="converted">商談化済</option><option value="closed">終了</option></select><span>{visibleLeads.length}件</span></div><div className="crm-table-wrap"><table><thead><tr><th>団体名</th><th>イベント</th><th>担当者</th><th>流入経路</th><th>状態</th><th>操作</th></tr></thead><tbody>{visibleLeads.map(l=><tr key={l.id}><td><button className="crm-link" onClick={()=>{setSelectedLead(l.id);setCreate(null)}}>{l.organization}</button></td><td>{l.event_name||'未定'}</td><td>{l.contact_name}<small>{l.email}</small></td><td>{({web:'HP',phone:'電話',email:'メール',referral:'紹介',manual:'その他'} as Record<string,string>)[l.source]??l.source}</td><td>{({new:'未対応',contacted:'対応中',converted:'商談化済',closed:'終了'} as Record<string,string>)[l.status]??l.status}</td><td>{['new','contacted'].includes(l.status)&&<button disabled={pending} onClick={()=>{setSelectedLead(l.id);setCreate(null)}}>商談化</button>}</td></tr>)}</tbody></table></div>{!visibleLeads.length&&<p className="crm-empty">該当する問い合わせはありません。</p>}
          {currentLead&&<section className="crm-panel" key={currentLead.id} aria-label="問い合わせ詳細">
            <div className="crm-title"><h2>{currentLead.organization} / 問い合わせ詳細</h2><button onClick={()=>setSelectedLead(null)}>閉じる</button></div>
            <div className="crm-detail"><dl><dt>担当者</dt><dd>{currentLead.contact_name||'未登録'}</dd><dt>メール</dt><dd>{currentLead.email||'未登録'}</dd><dt>電話</dt><dd>{currentLead.phone||'未登録'}</dd><dt>イベント</dt><dd>{currentLead.event_name||'未定'}</dd><dt>開催日</dt><dd>{currentLead.event_date||'未定'}</dd><dt>会場</dt><dd>{currentLead.venue||'未定'}</dd></dl><section><h3>相談内容</h3><p className="crm-notes">{currentLead.notes||'記録なし'}</p></section></div>
            {['new','contacted'].includes(currentLead.status)&&<form className="crm-form" onSubmit={e=>submit(e,data=>convertLead(currentLead.id,data),()=>{openTab('商談');setQuery('');setAccountFilter('all');setDueFilter('all')})}><label>紐づける主催者<select name="account_id" defaultValue=""><option value="">新規主催者を作成</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><p>同じ問い合わせから複数の商談は作成されません。既存主催者の連絡先は変更しません。</p><button className="crm-primary" disabled={pending}>商談に変換</button></form>}
            {deals.filter(d=>d.lead_id===currentLead.id).map(d=><button key={d.id} className="crm-link" onClick={()=>openDeal(d.id)}>関連商談：{d.title}</button>)}
          </section>}
        </>}
        {tab==='契約'&&<><p>参照のみ。締結・子契約作成は契約業務の検証後に有効化します。</p><div className="crm-table-wrap"><table><thead><tr><th>親契約</th><th>主催者</th><th>契約状態</th><th>子契約数</th></tr></thead><tbody>{contracts.map(c=><tr key={c.id}><td><button className="crm-link" onClick={()=>setContractId(c.id)}>{c.contract_no}</button></td><td>{accountName(c.account_id)}</td><td>{c.status}</td><td>{childContracts.filter(x=>x.contract_id===c.id).length}</td></tr>)}</tbody></table></div>{parent&&<section className="crm-panel"><h2>{parent.contract_no} / 子契約</h2><p>請求方式：{parent.billing_mode}</p><div className="crm-table-wrap"><table><thead><tr><th>子契約番号</th><th>契約相手</th><th>出店料</th><th>契約状態</th><th>関連請求</th></tr></thead><tbody>{childContracts.filter(c=>c.contract_id===parent.id).map(c=><tr key={c.id}><td>{c.child_no}</td><td>{c.counterparty_name}</td><td>{yen(c.booth_fee_yen)}</td><td>{c.status}</td><td>{invoices.filter(i=>i.child_contract_id===c.id).map(i=>i.invoice_no).join('、')||'なし'}</td></tr>)}</tbody></table></div><p>親契約への請求：{invoices.filter(i=>i.contract_id===parent.id).map(i=>i.invoice_no).join('、')||'なし'}</p></section>}</>}
        {tab==='請求書'&&<InvoiceWorkspace invoices={invoices} contracts={contracts} childContracts={childContracts} deals={deals} collected={collected} sampleMode={sampleMode} issuerStorageKey={issuerStorageKey}/>}
        {(tab==='売上管理'||tab==='ホーム')&&<><div className="crm-metrics"><div><small>発行済請求額（全期間）</small><strong>{yen(totalBilled)}</strong></div><div><small>回収純額（発行済分）</small><strong>{yen(totalPaid)}</strong></div><div><small>未回収残高</small><strong>{yen(outstanding)}</strong></div></div><p>売上計上とは区別した請求・入金の集計です。会計売上・Stripe手数料・MRRは未実装。</p>{tab==='ホーム'&&<Link href="/admin/crm/operations?view=home">今夜対応する業務を開く</Link>}{tab==='ホーム'&&<button onClick={()=>openTab('商談')}>商談Kanbanを開く</button>}</>}
        {tab==='ToDo'&&<div className="crm-table-wrap"><table><thead><tr><th>次回対応日</th><th>商談</th><th>主催者</th></tr></thead><tbody>{deals.filter(d=>d.next_action_date&&!['lost','completed'].includes(d.stage)).sort((a,b)=>(a.next_action_date??'').localeCompare(b.next_action_date??'')).map(d=><tr key={d.id}><td className={d.next_action_date&&d.next_action_date<today?'crm-overdue':''}>{d.next_action_date}</td><td><button className="crm-link" onClick={()=>openDeal(d.id)}>{d.title}</button></td><td>{accountName(d.account_id)}</td></tr>)}</tbody></table></div>}
      </section>
    </div>
  </main>
}
