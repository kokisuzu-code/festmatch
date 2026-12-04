-- REVIEW ONLY: apply after schema-review.sql in an isolated staging database.
-- No cron jobs or public storage policies are enabled by this script.
begin;
create table public.crm_mailboxes (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
 email text not null, active boolean not null default true, last_sync_at timestamptz, sync_error text,
 created_at timestamptz not null default now(), unique(owner_id,email)
);
create table public.crm_mail_secrets (
 connection_id uuid primary key references public.crm_mailboxes(id) on delete cascade,
 refresh_cipher text not null, history_id text, sync_cursor text, sync_lease_until timestamptz,
 sync_start_history text
);
create table public.crm_mail_oauth_states (
 state_hash text primary key, owner_id uuid not null references auth.users(id), verifier_cipher text not null,
 expires_at timestamptz not null
);
create table public.crm_mail_settings (
 owner_id uuid primary key references auth.users(id), sender_name text not null default '', signature_html text not null default '',
 followup_enabled boolean not null default false, followup_days integer not null default 5 check(followup_days between 1 and 90),
 reply_task_enabled boolean not null default true, rules jsonb not null default '{}'::jsonb check(jsonb_typeof(rules)='object')
);
create table public.crm_mail_attachments (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
 name text not null check(length(name) between 1 and 160), mime text not null,
 size integer not null check(size between 1 and 5242880), storage_path text unique not null,
 created_at timestamptz not null default now()
);
create table public.crm_mail_templates (
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) between 1 and 160),
 folder text not null default '', subject text not null default '', body_html text not null default '',
 attachment_ids uuid[] not null default '{}', favorite boolean not null default false,
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now(), version integer not null default 1
);
create table public.crm_mail_messages (
 id uuid primary key, owner_id uuid not null references auth.users(id), connection_id uuid references public.crm_mailboxes(id),
 account_id uuid references public.crm_accounts(id), vendor_id uuid references public.crm_vendors(id),
 opportunity_id uuid references public.crm_opportunities(id), proposal_id uuid references public.crm_proposals(id),
 to_addresses text[] not null default '{}', cc_addresses text[] not null default '{}', bcc_addresses text[] not null default '{}',
 from_address text not null default '', subject text not null default '', body_html text not null default '', body_text text not null default '',
 attachment_ids uuid[] not null default '{}', reply_to_addresses text[] not null default '{}',
 status text not null default 'draft' check(status in ('draft','scheduled','processing','sent','failed','cancelled','received','uncertain')),
 scheduled_at timestamptz, sent_at timestamptz, received_at timestamptz, approved_at timestamptz,
 gmail_id text, gmail_thread_id text, internet_message_id text not null,
 reply_to_id uuid references public.crm_mail_messages(id), in_reply_to text,
 archived boolean not null default false, needs_reply boolean not null default false,
 attempts integer not null default 0, last_error text, lease_until timestamptz,
 version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(connection_id,gmail_id), unique(owner_id,internet_message_id),
 check(cardinality(to_addresses)+cardinality(cc_addresses)+cardinality(bcc_addresses)<=20),
 check(cardinality(attachment_ids)<=10), check(length(body_html)<=200000), check(length(subject)<=500)
);
create table public.crm_tasks (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id), title text not null check(length(trim(title)) between 1 and 200),
 account_id uuid references public.crm_accounts(id), vendor_id uuid references public.crm_vendors(id), opportunity_id uuid references public.crm_opportunities(id), proposal_id uuid references public.crm_proposals(id),
 due_at timestamptz, priority text not null default 'normal' check(priority in ('low','normal','high')),
 status text not null default 'open' check(status in ('open','done','cancelled')), notes text not null default '',
 source_mail_id uuid references public.crm_mail_messages(id), dedupe_key text unique,
 version integer not null default 1, updated_at timestamptz not null default now()
);
create table public.crm_mail_runs (
 id uuid primary key default gen_random_uuid(), started_at timestamptz not null default now(), finished_at timestamptz,
 status text not null default 'running' check(status in ('running','succeeded','failed')), result jsonb not null default '{}'::jsonb
);
create table public.crm_mail_audit (
 id bigint generated always as identity primary key, actor_id uuid references auth.users(id),
 entity_type text not null, entity_id uuid, action text not null, detail text not null default '', created_at timestamptz not null default now()
);
create index crm_mail_queue on public.crm_mail_messages(scheduled_at) where status='scheduled';
create index crm_mail_lease on public.crm_mail_messages(lease_until) where status='processing';
create index crm_mail_owner_time on public.crm_mail_messages(owner_id,updated_at desc);
create index crm_mail_thread on public.crm_mail_messages(connection_id,gmail_thread_id);
create index crm_mail_account on public.crm_mail_messages(account_id);
create index crm_mail_vendor on public.crm_mail_messages(vendor_id);
create index crm_mail_opportunity on public.crm_mail_messages(opportunity_id);
create index crm_mail_proposal on public.crm_mail_messages(proposal_id);
create index crm_tasks_due on public.crm_tasks(owner_id,status,due_at);
create index crm_tasks_mail on public.crm_tasks(source_mail_id);
create index crm_mail_audit_entity on public.crm_mail_audit(entity_type,entity_id,created_at desc);
-- Browser clients have no write privilege. Mutations go through checked RPCs below.
do $$ declare t text; begin
 foreach t in array array['crm_mailboxes','crm_mail_secrets','crm_mail_oauth_states','crm_mail_settings','crm_mail_attachments','crm_mail_templates','crm_mail_messages','crm_tasks','crm_mail_audit','crm_mail_runs'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  if t not in ('crm_mail_secrets','crm_mail_oauth_states') then
   execute format('grant select on public.%I to authenticated',t);
   if t in ('crm_mail_templates','crm_mail_audit','crm_mail_runs') then
    execute format('create policy crm_mail_read on public.%I for select to authenticated using ((select public.is_platform_admin()))',t);
   else
    execute format('create policy crm_mail_read on public.%I for select to authenticated using ((select public.is_platform_admin()) and owner_id=(select auth.uid()))',t);
   end if;
  end if;
 end loop;
end $$;
grant usage,select on sequence public.crm_mail_audit_id_seq to service_role;
create function public.crm_mail_check_links(a uuid,v uuid,o uuid,p uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if o is not null and (a is null or not exists(select 1 from public.crm_opportunities where id=o and account_id=a)) then raise exception 'Invalid opportunity/account'; end if;
 if p is not null and (o is null or v is null or not exists(select 1 from public.crm_proposals where id=p and opportunity_id=o and vendor_id=v)) then raise exception 'Invalid proposal'; end if;
end $$;
create function public.crm_mail_audit_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and tg_table_name in ('crm_mail_messages','crm_mail_templates','crm_tasks') then
  new.version:=old.version+1; new.updated_at:=clock_timestamp();
 end if;
 insert into public.crm_mail_audit(actor_id,entity_type,entity_id,action,detail)
 values(auth.uid(),tg_table_name,case when tg_table_name='crm_mail_settings' then coalesce(to_jsonb(new)->>'owner_id',to_jsonb(old)->>'owner_id')::uuid else coalesce(to_jsonb(new)->>'id',to_jsonb(old)->>'id')::uuid end,tg_op,
 case when tg_table_name='crm_mail_messages' then coalesce(to_jsonb(new)->>'status','') else '' end);
 if tg_op='DELETE' then return old; end if; return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['crm_mailboxes','crm_mail_settings','crm_mail_templates','crm_mail_messages','crm_tasks','crm_mail_attachments'] loop
  execute format('create trigger crm_mail_audit before insert or update or delete on public.%I for each row execute function public.crm_mail_audit_change()',t);
 end loop;
end $$;
create function public.crm_mail_save_draft(p jsonb) returns public.crm_mail_messages language plpgsql security definer set search_path='' as $$
declare m public.crm_mail_messages; r public.crm_mail_messages; reply public.crm_mail_messages; attachment uuid; begin
 if not coalesce(public.is_platform_admin(),false) then raise exception 'Forbidden'; end if;
 r:=jsonb_populate_record(null::public.crm_mail_messages,p);
 perform public.crm_mail_check_links(r.account_id,r.vendor_id,r.opportunity_id,r.proposal_id);
 if r.connection_id is not null and not exists(select 1 from public.crm_mailboxes where id=r.connection_id and owner_id=auth.uid() and active) then raise exception 'Mailbox unavailable'; end if;
 foreach attachment in array coalesce(r.attachment_ids,'{}') loop
  if not exists(select 1 from public.crm_mail_attachments where id=attachment and owner_id=auth.uid()) then raise exception 'Attachment unavailable'; end if;
 end loop;
 if (select coalesce(sum(size),0) from public.crm_mail_attachments where id=any(r.attachment_ids))>10485760 then raise exception 'Attachments exceed 10MB'; end if;
 if r.reply_to_id is not null then
  select * into reply from public.crm_mail_messages where id=r.reply_to_id and owner_id=auth.uid();
  if not found or reply.connection_id is distinct from r.connection_id then raise exception 'Invalid reply'; end if;
 end if;
 select * into m from public.crm_mail_messages where id=r.id for update;
 if found then
  if m.owner_id<>auth.uid() or m.version<>r.version or m.status<>'draft' then raise exception 'Conflict'; end if;
  update public.crm_mail_messages set connection_id=r.connection_id,account_id=r.account_id,vendor_id=r.vendor_id,opportunity_id=r.opportunity_id,proposal_id=r.proposal_id,
   to_addresses=r.to_addresses,cc_addresses=r.cc_addresses,bcc_addresses=r.bcc_addresses,subject=r.subject,body_html=r.body_html,body_text=r.body_text,attachment_ids=r.attachment_ids,
   reply_to_id=r.reply_to_id,in_reply_to=reply.internet_message_id,gmail_thread_id=reply.gmail_thread_id
  where id=r.id returning * into m;
 else
  if r.version<>0 then raise exception 'Conflict'; end if;
  insert into public.crm_mail_messages(id,owner_id,connection_id,account_id,vendor_id,opportunity_id,proposal_id,to_addresses,cc_addresses,bcc_addresses,subject,body_html,body_text,attachment_ids,internet_message_id,reply_to_id,in_reply_to,gmail_thread_id)
  values(r.id,auth.uid(),r.connection_id,r.account_id,r.vendor_id,r.opportunity_id,r.proposal_id,r.to_addresses,r.cc_addresses,r.bcc_addresses,r.subject,r.body_html,r.body_text,r.attachment_ids,'<'||r.id||'@crm.festmatch.invalid>',r.reply_to_id,reply.internet_message_id,reply.gmail_thread_id) returning * into m;
 end if; return m;
end $$;
create function public.crm_mail_command(p_id uuid,p_version integer,p_action text,p_when timestamptz default null) returns public.crm_mail_messages language plpgsql security definer set search_path='' as $$
declare m public.crm_mail_messages; sender text; begin
 if not coalesce(public.is_platform_admin(),false) then raise exception 'Forbidden'; end if;
 select * into m from public.crm_mail_messages where id=p_id and owner_id=auth.uid() for update;
 if not found or m.version<>p_version then raise exception 'Conflict'; end if;
 if p_action in ('approve','reschedule') then
  if (p_action='approve' and m.status not in ('draft','failed','cancelled')) or (p_action='reschedule' and m.status<>'scheduled') then raise exception 'Invalid status'; end if;
  select email into sender from public.crm_mailboxes where id=m.connection_id and owner_id=auth.uid() and active;
  if sender is null then raise exception 'Mailbox unavailable'; end if;
  if p_when is null or p_when<now()-interval '1 minute' or p_when>now()+interval '366 days' then raise exception 'Invalid schedule'; end if;
  if cardinality(m.to_addresses)=0 or trim(m.subject)='' or trim(m.body_text)='' or m.subject||m.body_html ~ '(\{\{|\}\})' then raise exception 'Incomplete message'; end if;
  update public.crm_mail_messages set status='scheduled',scheduled_at=greatest(p_when,now()),approved_at=now(),from_address=sender,last_error=null,attempts=0 where id=p_id returning * into m;
 elsif p_action='cancel' then
  if m.status<>'scheduled' then raise exception 'Cannot cancel'; end if;
  update public.crm_mail_messages set status='cancelled',approved_at=null where id=p_id returning * into m;
 elsif p_action='edit' then
  if m.status not in ('cancelled','failed') then raise exception 'Cannot edit'; end if;
  update public.crm_mail_messages set status='draft',approved_at=null,scheduled_at=null where id=p_id returning * into m;
 elsif p_action='archive' then update public.crm_mail_messages set archived=not archived where id=p_id returning * into m;
 elsif p_action='handled' then update public.crm_mail_messages set needs_reply=false where id=p_id returning * into m;
 else raise exception 'Unknown action'; end if;
 return m;
end $$;
create function public.crm_mail_claim(p_limit integer default 5) returns setof public.crm_mail_messages language plpgsql security definer set search_path='' as $$
begin
 -- A crashed/expired worker must never cause a second send.
 with expired as (
 update public.crm_mail_messages set status='uncertain',last_error='送信処理が中断されました。Gmail履歴を確認中です。',lease_until=null where status='processing' and lease_until<now() returning *
 ) insert into public.crm_tasks(owner_id,title,account_id,vendor_id,opportunity_id,proposal_id,priority,source_mail_id,dedupe_key)
 select owner_id,'送信中断の確認: '||left(subject,160),account_id,vendor_id,opportunity_id,proposal_id,'high',id,'mail-failure:'||id from expired on conflict(dedupe_key) do nothing;
 return query with due as (
  select m.id from public.crm_mail_messages m join public.crm_mailboxes b on b.id=m.connection_id and b.active
  where m.status='scheduled' and m.approved_at is not null and m.scheduled_at<=now()
  order by m.scheduled_at for update of m skip locked limit least(greatest(p_limit,1),10)
 ) update public.crm_mail_messages m set status='processing',lease_until=now()+interval '5 minutes',attempts=attempts+1 from due where m.id=due.id returning m.*;
end $$;
create function public.crm_mail_finish(p_id uuid,p_status text,p_gmail_id text default null,p_thread text default null,p_error text default null) returns void language plpgsql security definer set search_path='' as $$
declare m public.crm_mail_messages; begin
 select * into m from public.crm_mail_messages where id=p_id for update;
 if not found or m.status not in ('processing','uncertain') then return; end if;
 if p_status not in ('sent','failed','uncertain','scheduled') or (m.status='uncertain' and p_status<>'sent') then raise exception 'Invalid result'; end if;
 if p_status='sent' and p_gmail_id is null then raise exception 'Missing Gmail receipt'; end if;
 update public.crm_mail_messages set status=p_status,gmail_id=coalesce(p_gmail_id,gmail_id),gmail_thread_id=coalesce(p_thread,gmail_thread_id),sent_at=case when p_status='sent' then now() else sent_at end,
  scheduled_at=case when p_status='scheduled' then now()+make_interval(mins=>least(60,attempts*attempts)) else scheduled_at end,lease_until=null,last_error=p_error where id=p_id;
 if p_status='sent' and m.reply_to_id is not null then update public.crm_mail_messages set needs_reply=false where id=m.reply_to_id; end if;
 if p_status in ('failed','uncertain') then
  insert into public.crm_tasks(owner_id,title,account_id,vendor_id,opportunity_id,proposal_id,priority,source_mail_id,dedupe_key)
  values(m.owner_id,'メールの送信結果を確認: '||left(m.subject,150),m.account_id,m.vendor_id,m.opportunity_id,m.proposal_id,'high',m.id,'mail-failure:'||m.id) on conflict(dedupe_key) do nothing;
 end if;
end $$;
create function public.crm_mail_link(p_id uuid,p_version integer,p_link jsonb) returns void language plpgsql security definer set search_path='' as $$
declare m public.crm_mail_messages; r public.crm_mail_messages; begin
 if not coalesce(public.is_platform_admin(),false) then raise exception 'Forbidden'; end if;
 r:=jsonb_populate_record(null::public.crm_mail_messages,p_link);
 perform public.crm_mail_check_links(r.account_id,r.vendor_id,r.opportunity_id,r.proposal_id);
 select * into m from public.crm_mail_messages where id=p_id and owner_id=auth.uid() and version=p_version for update;
 if not found then raise exception 'Conflict'; end if;
 update public.crm_mail_messages set account_id=r.account_id,vendor_id=r.vendor_id,opportunity_id=r.opportunity_id,proposal_id=r.proposal_id where id=p_id;
end $$;
create function public.crm_mail_template_save(p jsonb,p_delete boolean default false) returns public.crm_mail_templates language plpgsql security definer set search_path='' as $$
declare r public.crm_mail_templates; t public.crm_mail_templates; attachment uuid; begin
 if not coalesce(public.is_platform_admin(),false) then raise exception 'Forbidden'; end if;
 r:=jsonb_populate_record(null::public.crm_mail_templates,p);
 select * into t from public.crm_mail_templates where id=r.id for update;
 if found and t.version<>r.version then raise exception 'Conflict'; end if;
 if p_delete then
  if t.id is null then raise exception 'Missing template'; end if;
  delete from public.crm_mail_templates where id=r.id;return t;
 end if;
 foreach attachment in array coalesce(r.attachment_ids,'{}') loop
  if not exists(select 1 from public.crm_mail_attachments where id=attachment and owner_id=auth.uid()) then raise exception 'Attachment unavailable'; end if;
 end loop;
 if t.id is null then
  if r.version<>0 then raise exception 'Conflict'; end if;
  insert into public.crm_mail_templates(id,name,folder,subject,body_html,attachment_ids,favorite,updated_by) values(r.id,r.name,r.folder,r.subject,r.body_html,r.attachment_ids,r.favorite,auth.uid()) returning * into t;
 else update public.crm_mail_templates set name=r.name,folder=r.folder,subject=r.subject,body_html=r.body_html,attachment_ids=r.attachment_ids,favorite=r.favorite,updated_by=auth.uid() where id=r.id returning * into t;
 end if;return t;
end $$;
create function public.crm_task_save(p jsonb) returns public.crm_tasks language plpgsql security definer set search_path='' as $$
declare r public.crm_tasks; t public.crm_tasks; begin
 if not coalesce(public.is_platform_admin(),false) then raise exception 'Forbidden'; end if;
 r:=jsonb_populate_record(null::public.crm_tasks,p);perform public.crm_mail_check_links(r.account_id,r.vendor_id,r.opportunity_id,r.proposal_id);
 if r.source_mail_id is not null and not exists(select 1 from public.crm_mail_messages where id=r.source_mail_id and owner_id=auth.uid()) then raise exception 'Invalid mail'; end if;
 select * into t from public.crm_tasks where id=r.id for update;
 if found then
  if t.owner_id<>auth.uid() or t.version<>r.version then raise exception 'Conflict'; end if;
  update public.crm_tasks set title=r.title,due_at=r.due_at,priority=r.priority,status=r.status,notes=r.notes,account_id=r.account_id,vendor_id=r.vendor_id,opportunity_id=r.opportunity_id,proposal_id=r.proposal_id where id=r.id returning * into t;
 else
  if r.version<>0 then raise exception 'Conflict'; end if;
  insert into public.crm_tasks(id,owner_id,title,due_at,priority,status,notes,account_id,vendor_id,opportunity_id,proposal_id,source_mail_id,dedupe_key)
  values(r.id,auth.uid(),r.title,r.due_at,r.priority,r.status,r.notes,r.account_id,r.vendor_id,r.opportunity_id,r.proposal_id,r.source_mail_id,case when r.source_mail_id is not null then 'manual-mail:'||r.source_mail_id end)
  on conflict(dedupe_key) do update set dedupe_key=excluded.dedupe_key returning * into t;
 end if;return t;
end $$;
create function public.crm_mail_generate_tasks() returns void language plpgsql security definer set search_path='' as $$
begin
 insert into public.crm_tasks(owner_id,title,account_id,vendor_id,opportunity_id,proposal_id,source_mail_id,dedupe_key,due_at)
 select m.owner_id,'返信対応: '||left(m.subject,180),m.account_id,m.vendor_id,m.opportunity_id,m.proposal_id,m.id,'reply:'||m.id,now()
 from public.crm_mail_messages m left join public.crm_mail_settings s on s.owner_id=m.owner_id
 where m.status='received' and m.needs_reply and coalesce(s.reply_task_enabled,true)
 on conflict(dedupe_key) do nothing;
 insert into public.crm_tasks(owner_id,title,account_id,vendor_id,opportunity_id,proposal_id,source_mail_id,dedupe_key,due_at)
 select m.owner_id,'再アプローチ確認: '||left(m.subject,170),m.account_id,m.vendor_id,m.opportunity_id,m.proposal_id,m.id,'followup:'||m.id,now()
 from public.crm_mail_messages m join public.crm_mail_settings s on s.owner_id=m.owner_id
 where s.followup_enabled and m.status='sent' and m.sent_at<now()-make_interval(days=>s.followup_days)
 and not exists(select 1 from public.crm_mail_messages r where r.connection_id=m.connection_id and r.gmail_thread_id=m.gmail_thread_id and r.status='received' and r.received_at>m.sent_at)
 on conflict(dedupe_key) do nothing;
end $$;
create function public.crm_mail_generate_business_tasks() returns void language plpgsql security definer set search_path='' as $$
declare settings public.crm_mail_settings; rule text; delay_days integer; begin
 for settings in select * from public.crm_mail_settings loop
  foreach rule in array array['vendor_wait','proposal_ready','invoice_create','payment_overdue','event_thanks','next_event'] loop
   if not coalesce((settings.rules->rule->>'enabled')::boolean,false) then continue; end if;
   delay_days:=greatest(0,least(365,coalesce((settings.rules->rule->>'days')::integer,0)));
   if rule='vendor_wait' then
    insert into public.crm_tasks(owner_id,title,account_id,vendor_id,opportunity_id,proposal_id,due_at,dedupe_key)
    select settings.owner_id,'ベンダー回答確認: '||left(v.name,160),o.account_id,p.vendor_id,o.id,p.id,now(),'vendor-wait:'||settings.owner_id||':'||p.id
    from public.crm_proposals p join public.crm_opportunities o on o.id=p.opportunity_id join public.crm_vendors v on v.id=p.vendor_id
    where p.vendor_response in ('unconfirmed','on_hold') and p.status not in ('withdrawn','declined') and o.stage not in ('lost','completed')
     and coalesce(p.response_due,p.proposed_on+delay_days)<=(now() at time zone 'Asia/Tokyo')::date on conflict(dedupe_key) do nothing;
   elsif rule='proposal_ready' then
    insert into public.crm_tasks(owner_id,title,account_id,opportunity_id,due_at,dedupe_key)
    select settings.owner_id,'提案作成・回答整理: '||left(o.title,160),o.account_id,o.id,now(),'proposal-ready:'||settings.owner_id||':'||o.id
    from public.crm_opportunities o where o.stage not in ('lost','completed','confirmed')
     and exists(select 1 from public.crm_proposals p where p.opportunity_id=o.id and p.status not in ('withdrawn','declined'))
     and not exists(select 1 from public.crm_proposals p where p.opportunity_id=o.id and p.status not in ('withdrawn','declined') and p.vendor_response in ('unconfirmed','on_hold')) on conflict(dedupe_key) do nothing;
   elsif rule='invoice_create' then
    insert into public.crm_tasks(owner_id,title,account_id,opportunity_id,notes,due_at,dedupe_key)
    select settings.owner_id,'請求書発行確認: '||left(c.contract_no,160),c.account_id,c.opportunity_id,'契約内容・請求先・算定対象を確認して発行してください。',now(),'invoice-create:'||settings.owner_id||':'||c.id
    from public.crm_contracts c where c.status='signed' and not exists(select 1 from public.crm_invoices i left join public.crm_child_contracts ch on ch.id=i.child_contract_id where coalesce(i.contract_id,ch.contract_id)=c.id and i.status in ('issued','sent')) on conflict(dedupe_key) do nothing;
   elsif rule='payment_overdue' then
    insert into public.crm_tasks(owner_id,title,account_id,opportunity_id,notes,due_at,priority,dedupe_key)
    select settings.owner_id,'入金確認: '||left(i.invoice_no,160),c.account_id,c.opportunity_id,'請求番号: '||i.invoice_no,now(),'high','payment-overdue:'||settings.owner_id||':'||i.id
    from public.crm_invoices i left join public.crm_child_contracts child on child.id=i.child_contract_id left join public.crm_contracts c on c.id=coalesce(i.contract_id,child.contract_id)
    where i.status in ('issued','sent') and i.due_date+delay_days<(now() at time zone 'Asia/Tokyo')::date
     and i.total_yen>coalesce((select sum(case when p.kind='refund' then -p.amount_yen else p.amount_yen end) from public.crm_payments p where p.invoice_id=i.id),0) on conflict(dedupe_key) do nothing;
   elsif rule='event_thanks' then
    insert into public.crm_tasks(owner_id,title,account_id,opportunity_id,due_at,dedupe_key)
    select settings.owner_id,'お礼メール作成: '||left(o.title,160),o.account_id,o.id,now(),'event-thanks:'||settings.owner_id||':'||o.id
    from public.crm_opportunities o where o.stage in ('confirmed','completed') and o.event_date+delay_days<(now() at time zone 'Asia/Tokyo')::date on conflict(dedupe_key) do nothing;
   elsif rule='next_event' then
    insert into public.crm_tasks(owner_id,title,account_id,opportunity_id,notes,due_at,dedupe_key)
    select settings.owner_id,'次回開催の確認: '||left(o.title,160),o.account_id,o.id,'前回開催日の翌年同日を目安に作成。実際の開催予定を確認してください。',now(),'next-event:'||settings.owner_id||':'||o.id
    from public.crm_opportunities o where o.stage in ('confirmed','completed') and o.event_date is not null
     and o.event_date+interval '1 year'-make_interval(days=>delay_days)<=(now() at time zone 'Asia/Tokyo')::date
     and o.event_date+interval '1 year'>=(now() at time zone 'Asia/Tokyo')::date on conflict(dedupe_key) do nothing;
   end if;
  end loop;
 end loop;
end $$;
create function public.crm_mail_sync_claim(p_connection uuid) returns setof public.crm_mail_secrets language sql security definer set search_path='' as $$
 update public.crm_mail_secrets set sync_lease_until=now()+interval '5 minutes'
 where connection_id=p_connection and (sync_lease_until is null or sync_lease_until<now()) returning *;
$$;
create function public.crm_mail_settings_save(p jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(public.is_platform_admin(),false) then raise exception 'Forbidden'; end if;
 insert into public.crm_mail_settings(owner_id,sender_name,signature_html,followup_enabled,followup_days,reply_task_enabled,rules)
 values(auth.uid(),p->>'sender_name',p->>'signature_html',(p->>'followup_enabled')::boolean,(p->>'followup_days')::integer,(p->>'reply_task_enabled')::boolean,coalesce(p->'rules','{}'::jsonb))
 on conflict(owner_id) do update set sender_name=excluded.sender_name,signature_html=excluded.signature_html,followup_enabled=excluded.followup_enabled,followup_days=excluded.followup_days,reply_task_enabled=excluded.reply_task_enabled,rules=excluded.rules;
end $$;
-- Public EXECUTE defaults are explicitly removed, including helpers and service RPCs.
do $$ declare f record; begin
 for f in select oid::regprocedure as signature,proname from pg_proc where pronamespace='public'::regnamespace and (proname like 'crm_mail_%' or proname='crm_task_save') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
  if f.proname in ('crm_mail_save_draft','crm_mail_command','crm_mail_link','crm_mail_template_save','crm_task_save','crm_mail_settings_save') then execute format('grant execute on function %s to authenticated',f.signature);end if;
 end loop;
end $$;
commit;
