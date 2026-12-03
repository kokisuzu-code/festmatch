import Link from 'next/link'
import { requireCrmAccess } from './access'
import Console from './console'
import type { Vendor, Proposal, Account, Deal, Activity, Lead, Contract, ChildContract, Invoice, Payment } from './model'
import './crm.css'

export const metadata = { title: 'FestMatch CRM', robots: { index:false,follow:false } }
export const dynamic = 'force-dynamic'

export default async function CrmPage() {
  const {supabase,user} = await requireCrmAccess()
  const [accounts,deals,activities,leads,contracts,children,invoices,payments,vendors,proposals] = await Promise.all([
    supabase.from('crm_accounts').select('id,name,category,contact_name,email,phone').order('name').limit(1000),
    supabase.from('crm_opportunities').select('id,account_id,lead_id,title,stage,event_date,venue,expected_units,booth_fee_yen,commission_bps,next_action_date,updated_at').order('updated_at',{ascending:false}).limit(1000),
    supabase.from('crm_activities').select('id,opportunity_id,kind,body,created_at').order('created_at',{ascending:false}).limit(1000),
    supabase.from('crm_leads').select('id,organization,contact_name,email,phone,event_name,event_date,venue,notes,source,status,created_at').order('created_at',{ascending:false}).limit(1000),
    supabase.from('crm_contracts').select('id,contract_no,opportunity_id,account_id,status,billing_mode').limit(1000),
    supabase.from('crm_child_contracts').select('id,child_no,contract_id,counterparty_name,status,booth_fee_yen,commission_bps').limit(1000),
    supabase.from('crm_invoices').select('id,invoice_no,contract_id,child_contract_id,billing_party,billing_email,service_code,net_yen,tax_yen,issued_at,total_yen,status,payment_method,due_date,stripe_invoice_id').limit(1000),
    supabase.from('crm_payments').select('id,invoice_id,amount_yen,kind,effective_at').limit(1000),
    supabase.from('crm_vendors').select('id,vendor_number,name,category,contact_name,email,phone,updated_at').order('vendor_number').limit(1000),
    supabase.from('crm_proposals').select('id,opportunity_id,vendor_id,amount_yen,amount_note,tax_basis,status,vendor_response,proposed_on,response_due,notes,updated_at').order('updated_at',{ascending:false}).limit(1000),
  ])
  if ([accounts,deals,activities,leads,contracts,children,invoices,payments,vendors,proposals].some(r=>r.error)) {
    return <main className="crm"><h1>FestMatch CRM</h1><p role="alert">CRMデータベースの準備が完了していないか、読み込みに失敗しました。管理者にご確認ください。</p><Link href="/admin">運営管理に戻る</Link></main>
  }
  return <Console vendors={(vendors.data??[]) as Vendor[]} proposals={(proposals.data??[]) as Proposal[]} issuerStorageKey={`festmatch-crm-issuer-v1:${user.id}`} accounts={(accounts.data??[]) as Account[]} deals={(deals.data??[]) as Deal[]} activities={(activities.data??[]) as Activity[]} leads={(leads.data??[]) as Lead[]} contracts={(contracts.data??[]) as Contract[]} childContracts={(children.data??[]) as ChildContract[]} invoices={(invoices.data??[]) as Invoice[]} payments={(payments.data??[]) as Payment[]} />
}
