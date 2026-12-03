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
  foreach t in array array['crm_accounts','crm_leads','crm_opportunities','crm_activities','crm_contracts','crm_child_contracts','crm_invoices','crm_payments','crm_stripe_events'] loop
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
grant update (stage,next_action_date) on public.crm_opportunities to authenticated;
create policy crm_deal_update on public.crm_opportunities for update to authenticated
using ((select auth.uid()) is not null and (select public.is_platform_admin()))
with check ((select auth.uid()) is not null and (select public.is_platform_admin()));
grant insert on public.crm_activities to authenticated;
create policy crm_activity_insert on public.crm_activities for insert to authenticated
with check ((select public.is_platform_admin()) and actor_id=(select auth.uid()));

-- The stage change and audit record are committed together (invoker; RLS remains active).
create function public.crm_record_stage() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.updated_at := now();
  if new.stage is distinct from old.stage then
    insert into public.crm_activities(opportunity_id, actor_id, kind, body)
    values (old.id, auth.uid(), 'stage', old.stage || ' -> ' || new.stage);
  end if;
  return new;
end $$;
create trigger crm_stage_audit before update on public.crm_opportunities
for each row execute function public.crm_record_stage();
commit;
