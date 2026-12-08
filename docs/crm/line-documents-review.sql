-- REVIEW ONLY; apply after operations-schema-review.sql and line-schema-review.sql.
begin;
create table public.crm_line_document_shares (
 id uuid primary key default gen_random_uuid(), document_id uuid not null references public.crm_documents(id),
 binding_id uuid not null references public.crm_line_bindings(id), vendor_id uuid not null references public.crm_vendors(id),
 opportunity_id uuid not null references public.crm_opportunities(id), created_by uuid not null references auth.users(id),
 expires_at timestamptz not null, revoked_at timestamptz, created_at timestamptz not null default now()
);
alter table public.crm_line_document_shares enable row level security;
revoke all on public.crm_line_document_shares from public,anon,authenticated;
grant all on public.crm_line_document_shares to service_role;
grant select on public.crm_line_document_shares to authenticated;
create policy crm_line_document_admin on public.crm_line_document_shares for select to authenticated using(public.is_platform_admin());
create or replace view public.crm_activity_stream with (security_invoker=true) as
select a.id::text,'phone'::text kind,'通話'::text title,a.body,a.created_at at,a.opportunity_id,o.account_id,null::uuid vendor_id,null::uuid proposal_id from public.crm_activities a join public.crm_opportunities o on o.id=a.opportunity_id where a.kind='phone'
union all select a.id::text,a.kind,case a.kind when 'meeting' then '商談・面談' when 'email' then 'メール記録' when 'line' then 'LINE連絡' else 'メモ' end,a.body,a.created_at,a.opportunity_id,o.account_id,a.line_vendor_id,null::uuid from public.crm_activities a join public.crm_opportunities o on o.id=a.opportunity_id where a.kind<>'phone'
union all select m.id::text,case when m.status='received' then 'email_received' when m.status='sent' then 'email_sent' else 'email_draft' end,m.subject,left(m.body_text,4000),coalesce(m.received_at,m.sent_at,m.updated_at),m.opportunity_id,m.account_id,m.vendor_id,m.proposal_id from public.crm_mail_messages m
union all select t.id::text,'task',t.title,(case t.status when 'open' then '未完了' when 'done' then '完了' when 'cancelled' then 'キャンセル' else t.status end)||' / '||t.notes,t.updated_at,t.opportunity_id,t.account_id,t.vendor_id,t.proposal_id from public.crm_tasks t
union all select p.id::text,'proposal',v.name||'（ID '||v.vendor_number||'）',(case p.status when 'candidate' then '候補' when 'proposed' then '提案済み' when 'accepted' then '採用' when 'declined' then '見送り' when 'withdrawn' then '取り下げ' else p.status end)||' / '||(case p.vendor_response when 'unconfirmed' then '未確認' when 'available' then '出店可能' when 'unavailable' then '出店不可' when 'on_hold' then '条件確認中' else p.vendor_response end)||' / '||coalesce(p.amount_yen::text,'金額未定')||E'\n'||p.notes,p.updated_at,p.opportunity_id,o.account_id,p.vendor_id,p.id from public.crm_proposals p join public.crm_opportunities o on o.id=p.opportunity_id join public.crm_vendors v on v.id=p.vendor_id
union all select c.id::text,'contract',c.contract_no,(case c.status when 'draft' then '下書き' when 'pending' then '確認待ち' when 'signed' then '締結済み' when 'fulfilled' then '履行済み' when 'cancelled' then 'キャンセル' else c.status end),coalesce(c.signed_at,c.created_at),c.opportunity_id,c.account_id,null::uuid,null::uuid from public.crm_contracts c
union all select i.id::text,'invoice',i.invoice_no,i.billing_party||' / '||(case i.status when 'draft' then '下書き' when 'issued' then '発行済み' when 'sent' then '送付済み' when 'void' then '無効' else i.status end)||' / '||i.total_yen||'円',coalesce(i.issued_at,i.created_at),c.opportunity_id,c.account_id,null::uuid,null::uuid from public.crm_invoices i left join public.crm_child_contracts cc on cc.id=i.child_contract_id join public.crm_contracts c on c.id=coalesce(i.contract_id,cc.contract_id)
union all select p.id::text,'payment',i.invoice_no,(case p.kind when 'payment' then '入金' when 'refund' then '返金' else p.kind end)||' / '||p.amount_yen||'円',p.effective_at,c.opportunity_id,c.account_id,null::uuid,null::uuid from public.crm_payments p join public.crm_invoices i on i.id=p.invoice_id left join public.crm_child_contracts cc on cc.id=i.child_contract_id join public.crm_contracts c on c.id=coalesce(i.contract_id,cc.contract_id)
union all select b.id::text,'booking',b.organization||' / 商談予約',(case b.status when 'pending' then '確認中' when 'confirmed' then '予約確定' when 'cancelled' then 'キャンセル' when 'failed' then '確認が必要' else b.status end)||' / '||b.notes,b.starts_at,b.opportunity_id,b.account_id,null::uuid,null::uuid from public.crm_bookings b
union all select d.id::text,'document',d.snapshot->>'title',(case d.kind when 'proposal' then '提案書' when 'invoice' then '請求書' when 'contract' then '契約内容確認書' else d.kind end),d.created_at,d.opportunity_id,o.account_id,null::uuid,null::uuid from public.crm_documents d join public.crm_opportunities o on o.id=d.opportunity_id
union all select r.id::text,'revenue','売上計上',r.amount_yen||'円 / '||r.memo,(r.recognized_on::timestamp at time zone 'Asia/Tokyo'),r.opportunity_id,o.account_id,null::uuid,null::uuid from public.crm_revenue_entries r left join public.crm_opportunities o on o.id=r.opportunity_id;
commit;
