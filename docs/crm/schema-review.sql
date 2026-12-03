-- REVIEW ONLY. Do not apply to production. Generate a migration after staging tests.
begin;

create table public.crm_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 160),
  category text not null default '',
  contact_name text not null default '',
  email text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now()
);
create table public.crm_leads (
  id uuid primary key default gen_random_uuid(),
  organization text not null check (char_length(trim(organization)) between 1 and 160),
  contact_name text not null,
  email text not null,
  phone text not null default '',
  event_name text not null default '',
  event_date date,
  venue text not null default '',
  notes text not null default '',
  source text not null default 'manual' check (source in ('web','phone','email','referral','manual')),
  status text not null default 'new' check (status in ('new','contacted','converted','closed')),
  created_at timestamptz not null default now()
);
create table public.crm_opportunities (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.crm_accounts(id),
  lead_id uuid unique references public.crm_leads(id),
  title text not null check (char_length(trim(title)) between 1 and 160),
  stage text not null default 'new' check (stage in ('new','hearing','negotiation','recruiting','confirmed','completed','lost')),
  event_date date,
  venue text not null default '',
  expected_units integer not null default 1 check (expected_units between 1 and 500),
  booth_fee_yen integer not null default 0 check (booth_fee_yen between 0 and 10000000),
  commission_bps integer not null default 2000 check (commission_bps between 0 and 10000),
  next_action_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.crm_activities (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.crm_opportunities(id),
  actor_id uuid not null references auth.users(id),
  kind text not null check (kind in ('phone','email','meeting','note','stage')),
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
-- Organizer accounts own opportunities; vendors are reusable across organizers/events.
create table public.crm_vendors (
  id uuid primary key default gen_random_uuid(),
  vendor_number integer generated always as identity (start with 10001) unique not null,
  name text not null check (char_length(trim(name)) between 1 and 160),
  category text not null default '' check (char_length(category)<=100),
  contact_name text not null default '' check (char_length(contact_name)<=100),
  email text not null default '' check (char_length(email)<=254),
  phone text not null default '' check (char_length(phone)<=40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.crm_proposals (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.crm_opportunities(id),
  vendor_id uuid not null references public.crm_vendors(id),
  amount_yen integer check (amount_yen between 0 and 10000000),
  amount_note text not null default '' check (char_length(amount_note)<=160),
  tax_basis text not null default 'undecided' check (tax_basis in ('undecided','inclusive','exclusive')),
  status text not null default 'candidate' check (status in ('candidate','proposed','accepted','declined','on_hold','withdrawn')),
  vendor_response text not null default 'unconfirmed' check (vendor_response in ('unconfirmed','available','unavailable','on_hold')),
  proposed_on date,
  response_due date,
  notes text not null default '' check (char_length(notes)<=4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(opportunity_id,vendor_id)
);
create index crm_proposals_vendor_idx on public.crm_proposals(vendor_id);
create table public.crm_contracts (
  id uuid primary key default gen_random_uuid(),
  contract_no text unique not null,
  opportunity_id uuid not null references public.crm_opportunities(id),
  account_id uuid not null references public.crm_accounts(id),
  status text not null default 'draft' check (status in ('draft','pending','signed','fulfilled','cancelled')),
  billing_mode text not null check (billing_mode in ('parent','child','mixed')),
  signed_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.crm_child_contracts (
  id uuid primary key default gen_random_uuid(),
  child_no text unique not null,
  contract_id uuid not null references public.crm_contracts(id),
  vendor_profile_id uuid references public.profiles(id),
  counterparty_name text not null,
  status text not null default 'draft' check (status in ('draft','pending','signed','fulfilled','cancelled')),
  booth_fee_yen integer not null check (booth_fee_yen >= 0),
  commission_bps integer not null check (commission_bps between 0 and 10000),
  created_at timestamptz not null default now()
);
create table public.crm_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text unique not null,
  contract_id uuid references public.crm_contracts(id),
  child_contract_id uuid references public.crm_child_contracts(id),
  check (num_nonnulls(contract_id, child_contract_id) = 1),
  billing_party text not null,
  billing_email text not null,
  service_code text not null,
  obligation_key text unique not null,
  net_yen integer not null check (net_yen >= 0),
  tax_yen integer not null check (tax_yen >= 0),
  total_yen bigint generated always as (net_yen::bigint + tax_yen::bigint) stored,
  status text not null default 'draft' check (status in ('draft','issued','sent','void')),
  payment_method text not null check (payment_method in ('stripe','bank')),
  due_date date not null,
  stripe_invoice_id text unique,
  hosted_invoice_url text,
  invoice_pdf_url text,
  issued_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.crm_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.crm_invoices(id),
  provider text not null check (provider in ('stripe','bank')),
  external_reference text not null,
  amount_yen integer not null check (amount_yen > 0),
  kind text not null check (kind in ('payment','refund')),
  effective_at timestamptz not null,
  unique(provider,external_reference)
);
create table public.crm_stripe_events (
  event_id text primary key,
  processed_at timestamptz not null default now()
);
create index crm_opportunities_stage_idx on public.crm_opportunities(stage, next_action_date);
create index crm_opportunities_account_idx on public.crm_opportunities(account_id);
create index crm_activities_opportunity_idx on public.crm_activities(opportunity_id,created_at desc);
create index crm_contracts_opportunity_idx on public.crm_contracts(opportunity_id);
create index crm_child_contracts_parent_idx on public.crm_child_contracts(contract_id);
create index crm_invoices_parent_idx on public.crm_invoices(contract_id);
create index crm_invoices_child_idx on public.crm_invoices(child_contract_id);
create index crm_payments_invoice_idx on public.crm_payments(invoice_id);

-- Only existing platform administrators can access CRM records. No anonymous access.
-- Finance is SELECT-only until transactional billing and payment handlers are reviewed.
do $$
declare t text;
begin
  foreach t in array array['crm_accounts','crm_leads','crm_opportunities','crm_activities','crm_vendors','crm_proposals','crm_contracts','crm_child_contracts','crm_invoices','crm_payments','crm_stripe_events'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    if t <> 'crm_stripe_events' then
      execute format('grant select on public.%I to authenticated',t);
      execute format('create policy crm_read on public.%I for select to authenticated using ((select auth.uid()) is not null and (select public.is_platform_admin()))',t);
    end if;
  end loop;
  foreach t in array array['crm_accounts','crm_leads','crm_opportunities'] loop
    execute format('grant insert on public.%I to authenticated',t);
    execute format('create policy crm_insert on public.%I for insert to authenticated with check ((select auth.uid()) is not null and (select public.is_platform_admin()))',t);
  end loop;
end $$;
-- IDs/links are immutable from the application. Clients cannot override numeric IDs,
-- including INSERT OVERRIDING SYSTEM VALUE, because insert is column-scoped.
revoke all on sequence public.crm_vendors_vendor_number_seq from public, anon, authenticated;
grant insert (name,category,contact_name,email,phone), update (name,category,contact_name,email,phone) on public.crm_vendors to authenticated;
grant insert (opportunity_id,vendor_id,amount_yen,amount_note,tax_basis,status,vendor_response,proposed_on,response_due,notes),
  update (amount_yen,amount_note,tax_basis,status,vendor_response,proposed_on,response_due,notes) on public.crm_proposals to authenticated;
do $$
declare t text;
begin
  foreach t in array array['crm_vendors','crm_proposals'] loop
    execute format('create policy crm_insert on public.%I for insert to authenticated with check ((select auth.uid()) is not null and (select public.is_platform_admin()))',t);
    execute format('create policy crm_update on public.%I for update to authenticated using ((select auth.uid()) is not null and (select public.is_platform_admin())) with check ((select auth.uid()) is not null and (select public.is_platform_admin()))',t);
  end loop;
end $$;
create function public.crm_touch_vendor() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.updated_at := greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
  return new;
end $$;
create trigger crm_vendor_version before update on public.crm_vendors for each row execute function public.crm_touch_vendor();
create function public.crm_record_proposal() returns trigger language plpgsql security invoker set search_path='' as $$
declare vendor_no integer;
begin
  if tg_op='UPDATE' then
    new.updated_at := greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
  end if;
  select vendor_number into vendor_no from public.crm_vendors where id=new.vendor_id;
  insert into public.crm_activities(opportunity_id,actor_id,kind,body)
  values(new.opportunity_id,auth.uid(),'note',
    'ベンダーID ' || vendor_no || ' の提案' || case when tg_op='INSERT' then '登録' else '更新' end ||
    ' / 主催者: ' || new.status || ' / ベンダー: ' || new.vendor_response ||
    ' / 金額: ' || coalesce(new.amount_yen::text,'未定') || ' / 税区分: ' || new.tax_basis);
  return new;
end $$;
create trigger crm_proposal_audit before insert or update on public.crm_proposals for each row execute function public.crm_record_proposal();

grant update (stage,title,event_date,venue,expected_units,booth_fee_yen,commission_bps,next_action_date) on public.crm_opportunities to authenticated;
create policy crm_deal_update on public.crm_opportunities for update to authenticated
using ((select auth.uid()) is not null and (select public.is_platform_admin()))
with check ((select auth.uid()) is not null and (select public.is_platform_admin()));
grant insert on public.crm_activities to authenticated;
create policy crm_activity_insert on public.crm_activities for insert to authenticated
with check ((select public.is_platform_admin()) and actor_id=(select auth.uid()));

-- The stage change and audit record are committed together (invoker; RLS remains active).
create function public.crm_record_stage() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  if new.stage is distinct from old.stage then
    insert into public.crm_activities(opportunity_id, actor_id, kind, body)
    values (old.id, auth.uid(), 'stage', old.stage || ' -> ' || new.stage);
  end if;
  if row(new.title,new.event_date,new.venue,new.expected_units,new.booth_fee_yen,new.commission_bps,new.next_action_date)
    is distinct from row(old.title,old.event_date,old.venue,old.expected_units,old.booth_fee_yen,old.commission_bps,old.next_action_date) then
    insert into public.crm_activities(opportunity_id, actor_id, kind, body)
    values (old.id, auth.uid(), 'note', '商談情報を更新：' || concat_ws('、',
      case when new.title is distinct from old.title then '商談名' end,
      case when new.event_date is distinct from old.event_date then '開催日' end,
      case when new.venue is distinct from old.venue then '会場' end,
      case when new.expected_units is distinct from old.expected_units then '希望台数' end,
      case when new.booth_fee_yen is distinct from old.booth_fee_yen then '出店料' end,
      case when new.commission_bps is distinct from old.commission_bps then '手数料率' end,
      case when new.next_action_date is distinct from old.next_action_date then '次回対応日' end));
  end if;
  return new;
end $$;
create trigger crm_stage_audit before update on public.crm_opportunities
for each row execute function public.crm_record_stage();

-- Lead conversion is one transaction. Staff explicitly selects an existing account
-- or creates a new one; never merge customer records by a fuzzy name match.
grant update (status) on public.crm_leads to authenticated;
create policy crm_lead_update on public.crm_leads for update to authenticated
using ((select auth.uid()) is not null and (select public.is_platform_admin()))
with check ((select auth.uid()) is not null and (select public.is_platform_admin()));
create function public.crm_convert_lead(p_lead_id uuid, p_account_id uuid default null)
returns uuid language plpgsql security invoker set search_path='' as $$
declare l public.crm_leads%rowtype;
declare a uuid;
declare o uuid;
begin
  if auth.uid() is null or public.is_platform_admin() is not true then
    raise exception 'CRM access denied' using errcode='42501';
  end if;
  select * into l from public.crm_leads where id=p_lead_id for update;
  if not found then raise exception 'Lead not found'; end if;
  select id into o from public.crm_opportunities where lead_id=l.id;
  if found then return o; end if;
  if l.status not in ('new','contacted') then raise exception 'Lead cannot be converted'; end if;
  if p_account_id is null then
    insert into public.crm_accounts(name,contact_name,email,phone)
    values(l.organization,l.contact_name,l.email,l.phone) returning id into a;
  else
    select id into a from public.crm_accounts where id=p_account_id;
    if not found then raise exception 'Account not found'; end if;
  end if;
  insert into public.crm_opportunities(account_id,lead_id,title,event_date,venue)
    values(a,l.id,coalesce(nullif(trim(l.event_name),''),left(l.organization || ' 出店相談',160)),l.event_date,l.venue)
    returning id into o;
  insert into public.crm_activities(opportunity_id,actor_id,kind,body)
    values(o,auth.uid(),'note',left('問い合わせから商談化：' || l.source || chr(10) || l.notes,4000));
  update public.crm_leads set status='converted' where id=l.id;
  return o;
end $$;
revoke all on function public.crm_convert_lead(uuid,uuid) from public, anon, authenticated;
grant execute on function public.crm_convert_lead(uuid,uuid) to authenticated;

commit;
