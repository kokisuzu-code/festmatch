export const stages = [
  ['new', '新規'], ['hearing', 'ヒアリング'], ['negotiation', '条件調整'],
  ['recruiting', '出店者募集'], ['confirmed', '出店確定'],
  ['completed', '開催完了'], ['lost', '失注'],
] as const
export type Stage = typeof stages[number][0]
export type Account = { id: string; name: string; category: string; contact_name: string; email: string; phone: string }
export type Deal = { id: string; account_id: string; lead_id: string | null; title: string; stage: Stage; event_date: string | null; venue: string; expected_units: number; booth_fee_yen: number; commission_bps: number; next_action_date: string | null; updated_at: string }
export type Activity = { id: string; opportunity_id: string; kind: string; body: string; created_at: string }
export type Lead = { id: string; organization: string; contact_name: string; email: string; phone: string; event_name: string; event_date: string | null; venue: string; notes: string; source: string; status: string; created_at: string }
export type Contract = { id: string; contract_no: string; opportunity_id: string; account_id: string; status: string; billing_mode: string }
export type ChildContract = { id: string; child_no: string; contract_id: string; counterparty_name: string; status: string; booth_fee_yen: number; commission_bps: number }
export type Invoice = { id: string; invoice_no: string; contract_id: string | null; child_contract_id: string | null; billing_party: string; billing_email: string; service_code: string; net_yen: number; tax_yen: number; issued_at: string | null; total_yen: number; status: string; payment_method: string; due_date: string; stripe_invoice_id: string | null }
export type Payment = { id: string; invoice_id: string; amount_yen: number; kind: 'payment' | 'refund'; effective_at: string }
export const estimate = (d: Deal) => Math.round(d.expected_units * d.booth_fee_yen * d.commission_bps / 10000)
export const yen = (amount: number) => new Intl.NumberFormat('ja-JP',{style:'currency',currency:'JPY'}).format(amount)

export type Vendor = Account & { vendor_number:number; updated_at:string }
export const proposalStatuses = [['candidate','候補'],['proposed','提案済み'],['accepted','採用'],['declined','見送り'],['on_hold','保留'],['withdrawn','取下げ']] as const
export const vendorResponses = [['unconfirmed','未確認'],['available','出店可能'],['unavailable','出店不可'],['on_hold','確認中']] as const
export type Proposal = { id:string; opportunity_id:string; vendor_id:string; amount_yen:number|null; amount_note:string; tax_basis:'undecided'|'inclusive'|'exclusive'; status:typeof proposalStatuses[number][0]; vendor_response:typeof vendorResponses[number][0]; proposed_on:string|null; response_due:string|null; notes:string; updated_at:string }
