-- REVIEW ONLY. Apply after schema-review.sql and mail-schema-review.sql to an isolated DB first.
begin;
alter table public.crm_invoices add column line_items jsonb not null default '[]', add column fee_basis text not null default '';
alter table public.crm_mail_messages add column received_files_scanned boolean not null default false;
alter table public.crm_mailboxes add column granted_scopes text[] not null default '{}';
alter table public.crm_mail_oauth_states add column calendar_requested boolean not null default false;
create table public.crm_received_files (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id), message_id uuid not null references public.crm_mail_messages(id),
 part_id text not null, gmail_attachment_id text, name text not null, mime text not null, size integer not null check(size>=0), unique(message_id,part_id)
);
create table public.crm_vendor_details (
 vendor_id uuid primary key references public.crm_vendors(id), areas text[] not null default '{}', genres text[] not null default '{}', vehicle text not null default '',
 menu text not null default '', conditions text not null default '', accepting boolean not null default true, blocked_dates date[] not null default '{}',
 photo_ids uuid[] not null default '{}', experience text not null default '', updated_at timestamptz not null default now()
);
create table public.crm_calendar_settings (
 owner_id uuid primary key references auth.users(id), connection_id uuid references public.crm_mailboxes(id), slug uuid not null unique default gen_random_uuid(),
 enabled boolean not null default false, calendar_id text not null default 'primary', busy_calendar_ids text[] not null default '{primary}',
 title text not null default 'FestMatch オンライン商談', windows jsonb not null default '[{"day":1,"start":"19:30","end":"20:30"},{"day":3,"start":"19:30","end":"20:30"},{"day":5,"start":"19:30","end":"20:30"},{"day":6,"start":"10:00","end":"17:00"},{"day":0,"start":"10:00","end":"17:00"}]',
 durations integer[] not null default '{15,30,60}', buffer_minutes integer not null default 15 check(buffer_minutes between 0 and 120),
 lead_hours integer not null default 24 check(lead_hours between 1 and 720), horizon_days integer not null default 60 check(horizon_days between 1 and 180),
 reminder_hours integer not null default 24 check(reminder_hours between 1 and 168), version integer not null default 1
);
create table public.crm_bookings (
 id uuid primary key, owner_id uuid not null references public.crm_calendar_settings(owner_id), account_id uuid references public.crm_accounts(id), opportunity_id uuid references public.crm_opportunities(id), lead_id uuid references public.crm_leads(id),
 organization text not null, contact_name text not null, email text not null, notes text not null default '',
 starts_at timestamptz not null, ends_at timestamptz not null, blocked_from timestamptz not null, blocked_until timestamptz not null,
 old_blocked_from timestamptz, old_blocked_until timestamptz,
 manage_hash text unique not null, manage_cipher text not null, manage_expires timestamptz not null,
 status text not null default 'pending' check(status in ('pending','confirmed','cancelled','failed')),
 revision integer not null default 1, sync_state text not null default 'pending' check(sync_state in ('pending','processing','done','failed')),
 lease_until timestamptz, attempts integer not null default 0, next_attempt_at timestamptz not null default now(), last_error text,
 calendar_id text not null, connection_id uuid not null references public.crm_mailboxes(id), created_at timestamptz not null default now(),
 check(ends_at>starts_at), check(blocked_from<=starts_at and blocked_until>=ends_at)
);
create index crm_booking_time on public.crm_bookings(owner_id,blocked_from,blocked_until) where status in ('pending','confirmed');
create index crm_booking_job on public.crm_bookings(next_attempt_at) where sync_state in ('pending','processing');
create table public.crm_booking_notices (
 id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.crm_bookings(id), revision integer not null, kind text not null,
 due_at timestamptz not null, superseded boolean not null default false, message_id uuid references public.crm_mail_messages(id), unique(booking_id,revision,kind)
);
create table public.crm_outreach_batches (
 id uuid primary key, owner_id uuid not null references auth.users(id), opportunity_id uuid not null references public.crm_opportunities(id), created_at timestamptz not null default now()
);
create table public.crm_vendor_invitations (
 id uuid primary key, owner_id uuid not null references auth.users(id), batch_id uuid not null references public.crm_outreach_batches(id), proposal_id uuid not null references public.crm_proposals(id),
 token_hash text unique not null, expires_at timestamptz not null, revoked boolean not null default false, mail_id uuid not null references public.crm_mail_messages(id),
 response text check(response in ('available','conditional','unavailable')), conditions text not null default '', comment text not null default '', answered_at timestamptz,
 unique(batch_id,proposal_id)
);
create index crm_invitation_proposal on public.crm_vendor_invitations(proposal_id);
create table public.crm_document_settings (
 owner_id uuid primary key references auth.users(id), issuer jsonb not null, updated_at timestamptz not null default now()
);
create table public.crm_documents (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id), kind text not null check(kind in ('proposal','invoice','contract')),
 opportunity_id uuid not null references public.crm_opportunities(id), invoice_id uuid references public.crm_invoices(id), contract_id uuid references public.crm_contracts(id),
 snapshot jsonb not null, fingerprint text not null, attachment_id uuid references public.crm_mail_attachments(id), created_at timestamptz not null default now(),
 share_hash text unique, share_expires timestamptz, unique(owner_id,kind,fingerprint)
);
create index crm_document_opportunity on public.crm_documents(opportunity_id,created_at desc);
create table public.crm_revenue_entries (
 id uuid primary key, opportunity_id uuid references public.crm_opportunities(id), invoice_id uuid references public.crm_invoices(id),
 amount_yen integer not null, recognized_on date not null, memo text not null, actor_id uuid not null references auth.users(id), created_at timestamptz not null default now()
);
create table public.crm_ai_runs (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id), opportunity_id uuid references public.crm_opportunities(id), mail_id uuid references public.crm_mail_messages(id),
 mode text not null, input_text text not null, vendor_ids uuid[] not null default '{}', output jsonb,
 status text not null default 'prepared' check(status in ('prepared','processing','ready','failed')), created_at timestamptz not null default now()
);
create table public.crm_public_limits (bucket text primary key, starts_at timestamptz not null, hits integer not null);
-- Explicit privileges and ownership: public links only use server-side scoped handlers.
do $$ declare t text; begin
 foreach t in array array['crm_received_files','crm_vendor_details','crm_calendar_settings','crm_bookings','crm_booking_notices','crm_outreach_batches','crm_vendor_invitations','crm_document_settings','crm_documents','crm_revenue_entries','crm_ai_runs','crm_public_limits'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 if t not in ('crm_public_limits','crm_booking_notices') then
 execute format('grant select on public.%I to authenticated',t);
 if t in ('crm_received_files','crm_calendar_settings','crm_bookings','crm_outreach_batches','crm_vendor_invitations','crm_document_settings','crm_documents','crm_ai_runs') then
 execute format('create policy ops_read on public.%I for select to authenticated using ((select public.is_platform_admin()) and owner_id=(select auth.uid()))',t);
 else
 execute format('create policy ops_read on public.%I for select to authenticated using ((select public.is_platform_admin()))',t);
 end if;end if;end loop;
end $$;
-- Needed by admin-only server routes; authenticated users retain the old column grants.
grant all on public.crm_accounts,public.crm_leads,public.crm_opportunities,public.crm_activities,public.crm_proposals,public.crm_vendors,public.crm_contracts,public.crm_child_contracts,public.crm_invoices,public.crm_payments to service_role;
grant usage,select on sequence public.crm_vendors_vendor_number_seq to service_role;
create function public.crm_public_limit(p_bucket text,p_max integer,p_seconds integer) returns boolean language plpgsql security definer set search_path='' as $$
declare n integer;begin
 insert into public.crm_public_limits(bucket,starts_at,hits) values(p_bucket,now(),1)
 on conflict(bucket) do update set starts_at=case when crm_public_limits.starts_at<now()-make_interval(secs=>p_seconds) then now() else crm_public_limits.starts_at end,
 hits=case when crm_public_limits.starts_at<now()-make_interval(secs=>p_seconds) then 1 else crm_public_limits.hits+1 end returning hits into n;
 return n<=p_max;end $$;
-- Service-only: availability is also checked against Google immediately before this transaction.
create function public.crm_booking_reserve(p jsonb) returns public.crm_bookings language plpgsql security definer set search_path='' as $$
declare s public.crm_calendar_settings; b public.crm_bookings; lead uuid; start_time timestamptz:=(p->>'starts_at')::timestamptz; finish timestamptz; mins integer:=(p->>'minutes')::integer; begin
 select * into s from public.crm_calendar_settings where slug=(p->>'slug')::uuid and enabled for update;
 if not found or not mins=any(s.durations) or start_time<now()+make_interval(hours=>s.lead_hours) or start_time>now()+make_interval(days=>s.horizon_days) then raise exception 'Unavailable';end if;
 finish:=start_time+make_interval(mins=>mins);
 if not exists(select 1 from jsonb_array_elements(s.windows) w where (w->>'day')::integer=extract(dow from start_time at time zone 'Asia/Tokyo') and (start_time at time zone 'Asia/Tokyo')::time>=(w->>'start')::time and (finish at time zone 'Asia/Tokyo')::time<=(w->>'end')::time and (start_time at time zone 'Asia/Tokyo')::date=(finish at time zone 'Asia/Tokyo')::date) then raise exception 'Outside working hours';end if;
 if exists(select 1 from public.crm_bookings where owner_id=s.owner_id and id=(p->>'id')::uuid and manage_hash=p->>'manage_hash') then select * into b from public.crm_bookings where id=(p->>'id')::uuid;return b;end if;
 if exists(select 1 from public.crm_bookings where owner_id=s.owner_id and (status in ('pending','confirmed') or (status='cancelled' and sync_state<>'done')) and
 (tstzrange(blocked_from,blocked_until,'[)') && tstzrange(start_time-make_interval(mins=>s.buffer_minutes),finish+make_interval(mins=>s.buffer_minutes),'[)') or
 tstzrange(old_blocked_from,old_blocked_until,'[)') && tstzrange(start_time-make_interval(mins=>s.buffer_minutes),finish+make_interval(mins=>s.buffer_minutes),'[)') and old_blocked_from is not null)) then raise exception 'Slot already taken';end if;
 insert into public.crm_leads(organization,contact_name,email,notes,source) values(p->>'organization',p->>'contact_name',p->>'email','オンライン予約受付','manual') returning id into lead;
 insert into public.crm_bookings(id,owner_id,lead_id,organization,contact_name,email,notes,starts_at,ends_at,blocked_from,blocked_until,manage_hash,manage_cipher,manage_expires,calendar_id,connection_id)
 values((p->>'id')::uuid,s.owner_id,lead,p->>'organization',p->>'contact_name',p->>'email',p->>'notes',start_time,finish,start_time-make_interval(mins=>s.buffer_minutes),finish+make_interval(mins=>s.buffer_minutes),p->>'manage_hash',p->>'manage_cipher',finish+interval '30 days',s.calendar_id,s.connection_id) returning * into b;
 insert into public.crm_mail_audit(entity_type,entity_id,action) values('booking',b.id,'reserve');return b;end $$;
create function public.crm_booking_change(p_hash text,p_revision integer,p_start timestamptz default null) returns public.crm_bookings language plpgsql security definer set search_path='' as $$
declare b public.crm_bookings;s public.crm_calendar_settings;finish timestamptz; begin
 select cs.* into s from public.crm_calendar_settings cs join public.crm_bookings cb on cb.owner_id=cs.owner_id where cb.manage_hash=p_hash for update of cs;
 select * into b from public.crm_bookings where manage_hash=p_hash and manage_expires>now() and revision=p_revision for update;
 if not found or b.status not in ('confirmed','pending') or b.sync_state='processing' or b.starts_at<=now() then raise exception 'Expired or changed';end if;
 if p_start is not null then
 if not s.enabled or p_start<now()+make_interval(hours=>s.lead_hours) or p_start>now()+make_interval(days=>s.horizon_days) then raise exception 'Unavailable';end if;
 finish:=p_start+(b.ends_at-b.starts_at);
 if not exists(select 1 from jsonb_array_elements(s.windows) w where (w->>'day')::integer=extract(dow from p_start at time zone 'Asia/Tokyo') and (p_start at time zone 'Asia/Tokyo')::time>=(w->>'start')::time and (finish at time zone 'Asia/Tokyo')::time<=(w->>'end')::time and (p_start at time zone 'Asia/Tokyo')::date=(finish at time zone 'Asia/Tokyo')::date) then raise exception 'Outside working hours';end if;
 if exists(select 1 from public.crm_bookings where owner_id=b.owner_id and id<>b.id and (status in ('pending','confirmed') or (status='cancelled' and sync_state<>'done')) and
 (tstzrange(blocked_from,blocked_until,'[)') && tstzrange(p_start-make_interval(mins=>s.buffer_minutes),finish+make_interval(mins=>s.buffer_minutes),'[)') or
 old_blocked_from is not null and tstzrange(old_blocked_from,old_blocked_until,'[)') && tstzrange(p_start-make_interval(mins=>s.buffer_minutes),finish+make_interval(mins=>s.buffer_minutes),'[)'))) then raise exception 'Slot already taken';end if;
 end if;
 update public.crm_bookings set status=case when p_start is null then 'cancelled' else 'pending' end, revision=revision+1,sync_state='pending',attempts=0,next_attempt_at=now(),
 old_blocked_from=case when p_start is not null then coalesce(old_blocked_from,blocked_from) else old_blocked_from end,old_blocked_until=case when p_start is not null then coalesce(old_blocked_until,blocked_until) else old_blocked_until end,
 starts_at=coalesce(p_start,starts_at),ends_at=coalesce(finish,ends_at),blocked_from=coalesce(p_start-make_interval(mins=>s.buffer_minutes),blocked_from),blocked_until=coalesce(finish+make_interval(mins=>s.buffer_minutes),blocked_until) where id=b.id returning * into b;
 -- Previously approved reminders must never describe a cancelled/rescheduled meeting.
 update public.crm_booking_notices set superseded=true where booking_id=b.id and revision<b.revision;
 update public.crm_mail_messages set status='cancelled' where id in (select message_id from public.crm_booking_notices where booking_id=b.id) and status in ('draft','scheduled');
 insert into public.crm_mail_audit(entity_type,entity_id,action) values('booking',b.id,case when p_start is null then 'cancel' else 'reschedule' end);return b;end $$;
create function public.crm_booking_claim() returns setof public.crm_bookings language plpgsql security definer set search_path='' as $$ begin
 return query update public.crm_bookings set sync_state='processing',lease_until=now()+interval '5 minutes',attempts=attempts+1 where id in (
 select id from public.crm_bookings where (sync_state='pending' or sync_state='processing' and lease_until<now()) and next_attempt_at<=now() order by next_attempt_at for update skip locked limit 3) returning *;end $$;
create function public.crm_booking_finish(p_id uuid,p_revision integer,p_error text default null) returns void language plpgsql security definer set search_path='' as $$
declare b public.crm_bookings;h integer;begin
 select * into b from public.crm_bookings where id=p_id and revision=p_revision and sync_state='processing' for update;if not found then return;end if;
 if p_error is not null then
 update public.crm_bookings set sync_state=case when attempts>=5 then 'failed' else 'pending' end,next_attempt_at=now()+interval '5 minutes',last_error=left(p_error,300),lease_until=null where id=b.id;
 insert into public.crm_tasks(owner_id,title,notes,dedupe_key) values(b.owner_id,'商談予約の同期を確認',left(p_error,300),'booking-error:'||b.id) on conflict(dedupe_key) do nothing;return;end if;
 update public.crm_bookings set sync_state='done',status=case when status='cancelled' then status else 'confirmed' end,last_error=null,lease_until=null,old_blocked_from=null,old_blocked_until=null where id=b.id;
 insert into public.crm_booking_notices(booking_id,revision,kind,due_at) values(b.id,b.revision,case when b.status='cancelled' then 'cancel' when b.revision>1 then 'change' else 'confirm' end,now()) on conflict do nothing;
 if b.status<>'cancelled' then
 select reminder_hours into h from public.crm_calendar_settings where owner_id=b.owner_id;
 insert into public.crm_booking_notices(booking_id,revision,kind,due_at) values(b.id,b.revision,'reminder',greatest(now(),b.starts_at-make_interval(hours=>h))) on conflict do nothing;end if;
 end $$;
-- One transaction for all individual drafts/invitations, with request-id idempotency.
create function public.crm_outreach_create(p_batch uuid,p_deal uuid,p_rows jsonb) returns setof uuid language plpgsql security definer set search_path='' as $$
declare r jsonb;prop public.crm_proposals;d public.crm_opportunities;m public.crm_mail_messages;begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'Forbidden';end if;
 perform pg_advisory_xact_lock(hashtext(p_batch::text));
 if exists(select 1 from public.crm_outreach_batches where id=p_batch and owner_id=auth.uid()) then return query select mail_id from public.crm_vendor_invitations where batch_id=p_batch;return;end if;
 if jsonb_array_length(p_rows) not between 1 and 20 then raise exception 'Invalid batch size';end if;
 select * into d from public.crm_opportunities where id=p_deal;if not found then raise exception 'Missing opportunity';end if;
 insert into public.crm_outreach_batches(id,owner_id,opportunity_id) values(p_batch,auth.uid(),p_deal);
 for r in select value from jsonb_array_elements(p_rows) loop
 insert into public.crm_proposals(opportunity_id,vendor_id,response_due) values(p_deal,(r->>'vendor_id')::uuid,(r->>'due')::date) on conflict(opportunity_id,vendor_id) do nothing;
 select * into prop from public.crm_proposals where opportunity_id=p_deal and vendor_id=(r->>'vendor_id')::uuid for update;
 select * into m from public.crm_mail_save_draft((r->'draft')||jsonb_build_object('account_id',d.account_id,'opportunity_id',p_deal,'vendor_id',prop.vendor_id,'proposal_id',prop.id));
 update public.crm_vendor_invitations set revoked=true where proposal_id=prop.id and answered_at is null;
 insert into public.crm_vendor_invitations(id,owner_id,batch_id,proposal_id,token_hash,expires_at,mail_id) values((r->>'id')::uuid,auth.uid(),p_batch,prop.id,r->>'hash',(r->>'expires')::timestamptz,m.id);
 update public.crm_proposals set response_due=(r->>'due')::date where id=prop.id;
 return next m.id;end loop;end $$;
create function public.crm_vendor_answer(p_hash text,p_response text,p_conditions text,p_comment text) returns void language plpgsql security definer set search_path='' as $$
declare i public.crm_vendor_invitations;begin
 select * into i from public.crm_vendor_invitations where token_hash=p_hash and expires_at>now() and not revoked for update;
 if not found or p_response not in ('available','conditional','unavailable') or length(p_conditions)>2000 or length(p_comment)>4000 then raise exception 'Invalid answer';end if;
 if i.answered_at is not null then raise exception 'Already answered';end if;
 update public.crm_vendor_invitations set response=p_response,conditions=p_conditions,comment=p_comment,answered_at=now() where id=i.id;
 update public.crm_proposals set vendor_response=case p_response when 'conditional' then 'on_hold' else p_response end,
 notes=left(notes||E'\n[回答フォーム] '||(case p_response when 'available' then '出店可能' when 'conditional' then '条件次第で可能' else '出店不可' end)||E'\n希望条件: '||p_conditions||E'\nコメント: '||p_comment,4000) where id=i.proposal_id;
 insert into public.crm_mail_audit(entity_type,entity_id,action,detail) values('vendor_invitation',i.id,'answer',p_response);end $$;
-- All new RPCs are server-only except the explicitly admin-checked atomic batch.
do $$ declare r record; begin
 for r in select oid::regprocedure sig from pg_proc where pronamespace='public'::regnamespace and proname in ('crm_public_limit','crm_booking_reserve','crm_booking_change','crm_booking_claim','crm_booking_finish','crm_outreach_create','crm_vendor_answer') loop
 execute format('revoke all on function %s from public,anon,authenticated',r.sig);execute format('grant execute on function %s to service_role',r.sig);end loop;end $$;
grant execute on function public.crm_outreach_create(uuid,uuid,jsonb) to authenticated;
create view public.crm_activity_stream with (security_invoker=true) as
select a.id::text,'phone'::text kind,'通話'::text title,a.body,a.created_at at,a.opportunity_id,o.account_id,null::uuid vendor_id,null::uuid proposal_id from public.crm_activities a join public.crm_opportunities o on o.id=a.opportunity_id where a.kind='phone'
union all select a.id::text,a.kind,case a.kind when 'meeting' then '商談・面談' when 'email' then 'メール記録' else 'メモ' end,a.body,a.created_at,a.opportunity_id,o.account_id,null::uuid,null::uuid from public.crm_activities a join public.crm_opportunities o on o.id=a.opportunity_id where a.kind<>'phone'
union all select m.id::text,case when m.status='received' then 'email_received' when m.status='sent' then 'email_sent' else 'email_draft' end,m.subject,left(m.body_text,4000),coalesce(m.received_at,m.sent_at,m.updated_at),m.opportunity_id,m.account_id,m.vendor_id,m.proposal_id from public.crm_mail_messages m
union all select t.id::text,'task',t.title,(case t.status when 'open' then '未完了' when 'done' then '完了' when 'cancelled' then 'キャンセル' else t.status end)||' / '||t.notes,t.updated_at,t.opportunity_id,t.account_id,t.vendor_id,t.proposal_id from public.crm_tasks t
union all select p.id::text,'proposal',v.name||'（ID '||v.vendor_number||'）',(case p.status when 'candidate' then '候補' when 'proposed' then '提案済み' when 'accepted' then '採用' when 'declined' then '見送り' when 'withdrawn' then '取り下げ' else p.status end)||' / '||(case p.vendor_response when 'unconfirmed' then '未確認' when 'available' then '出店可能' when 'unavailable' then '出店不可' when 'on_hold' then '条件確認中' else p.vendor_response end)||' / '||coalesce(p.amount_yen::text,'金額未定')||E'\n'||p.notes,p.updated_at,p.opportunity_id,o.account_id,p.vendor_id,p.id from public.crm_proposals p join public.crm_opportunities o on o.id=p.opportunity_id join public.crm_vendors v on v.id=p.vendor_id
union all select c.id::text,'contract',c.contract_no,(case c.status when 'draft' then '下書き' when 'pending' then '確認待ち' when 'signed' then '締結済み' when 'fulfilled' then '履行済み' when 'cancelled' then 'キャンセル' else c.status end),coalesce(c.signed_at,c.created_at),c.opportunity_id,c.account_id,null::uuid,null::uuid from public.crm_contracts c
union all select i.id::text,'invoice',i.invoice_no,i.billing_party||' / '||(case i.status when 'draft' then '下書き' when 'issued' then '発行済み' when 'sent' then '送付済み' when 'void' then '無効' else i.status end)||' / '||i.total_yen||'円',coalesce(i.issued_at,i.created_at),c.opportunity_id,c.account_id,null::uuid,null::uuid from public.crm_invoices i left join public.crm_child_contracts cc on cc.id=i.child_contract_id join public.crm_contracts c on c.id=coalesce(i.contract_id,cc.contract_id)
union all select p.id::text,'payment',i.invoice_no,(case p.kind when 'payment' then '入金' when 'refund' then '返金' else p.kind end)||' / '||p.amount_yen||'円',p.effective_at,c.opportunity_id,c.account_id,null::uuid,null::uuid from public.crm_payments p join public.crm_invoices i on i.id=p.invoice_id left join public.crm_child_contracts cc on cc.id=i.child_contract_id join public.crm_contracts c on c.id=coalesce(i.contract_id,cc.contract_id)
union all select b.id::text,'booking',b.organization||' / 商談予約',(case b.status when 'pending' then '確認中' when 'confirmed' then '予約確定' when 'cancelled' then 'キャンセル' when 'failed' then '確認が必要' else b.status end)||' / '||b.notes,b.starts_at,b.opportunity_id,b.account_id,null::uuid,null::uuid from public.crm_bookings b
union all select d.id::text,'document',d.snapshot->>'title',(case d.kind when 'proposal' then '提案書' when 'invoice' then '請求書' when 'contract' then '契約内容確認書' else d.kind end),d.created_at,d.opportunity_id,o.account_id,null::uuid,null::uuid from public.crm_documents d join public.crm_opportunities o on o.id=d.opportunity_id
union all select r.id::text,'revenue','売上計上',r.amount_yen||'円 / '||r.memo,(r.recognized_on::timestamp at time zone 'Asia/Tokyo'),r.opportunity_id,o.account_id,null::uuid,null::uuid from public.crm_revenue_entries r left join public.crm_opportunities o on o.id=r.opportunity_id;
revoke all on public.crm_activity_stream from public,anon;grant select on public.crm_activity_stream to authenticated,service_role;
-- Shared definition for the counters and their drill-down records.
create view public.crm_work_items with(security_invoker=true) as
select 'unanswered'::text metric,id::text,title,body,at,opportunity_id,account_id,vendor_id from public.crm_activity_stream where kind='email_received' and id::uuid in (select id from public.crm_mail_messages where needs_reply and not archived)
union all select 'today_tasks',id::text,title,notes,due_at,opportunity_id,account_id,vendor_id from public.crm_tasks where status='open' and (due_at at time zone 'Asia/Tokyo')::date=(now() at time zone 'Asia/Tokyo')::date
union all select 'overdue_tasks',id::text,title,notes,due_at,opportunity_id,account_id,vendor_id from public.crm_tasks where status='open' and due_at<date_trunc('day',now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo'
union all select 'scheduled',id::text,subject,'予約送信待ち',scheduled_at,opportunity_id,account_id,vendor_id from public.crm_mail_messages where status='scheduled'
union all select 'failed',id::text,subject,coalesce(last_error,''),updated_at,opportunity_id,account_id,vendor_id from public.crm_mail_messages where status in ('failed','uncertain')
union all select 'today_meetings',id::text,organization||' / '||contact_name,case status when 'confirmed' then '予約確定' else '確認中' end,starts_at,opportunity_id,account_id,null::uuid from public.crm_bookings where status in ('pending','confirmed') and (starts_at at time zone 'Asia/Tokyo')::date=(now() at time zone 'Asia/Tokyo')::date
union all select 'week_meetings',id::text,organization||' / '||contact_name,case status when 'confirmed' then '予約確定' else '確認中' end,starts_at,opportunity_id,account_id,null::uuid from public.crm_bookings where status in ('pending','confirmed') and starts_at>=date_trunc('week',now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo' and starts_at<(date_trunc('week',now() at time zone 'Asia/Tokyo')+interval '1 week') at time zone 'Asia/Tokyo'
union all select 'vendor_wait',p.id::text,v.name||' / '||o.title,case p.vendor_response when 'on_hold' then '条件確認中' else '未確認' end,(p.response_due::timestamp at time zone 'Asia/Tokyo'),p.opportunity_id,o.account_id,p.vendor_id from public.crm_proposals p join public.crm_opportunities o on o.id=p.opportunity_id join public.crm_vendors v on v.id=p.vendor_id where p.vendor_response in ('unconfirmed','on_hold') and p.status not in ('declined','withdrawn') and o.stage not in ('completed','lost')
union all select 'proposal_wait',o.id::text,o.title,'提案準備',(o.event_date::timestamp at time zone 'Asia/Tokyo'),o.id,o.account_id,null::uuid from public.crm_opportunities o where o.stage not in ('completed','lost','confirmed') and exists(select 1 from public.crm_proposals p where p.opportunity_id=o.id and p.vendor_response='available' and p.status='candidate')
union all select 'contract_wait',o.id::text,o.title,'契約確認',(o.event_date::timestamp at time zone 'Asia/Tokyo'),o.id,o.account_id,null::uuid from public.crm_opportunities o where o.stage not in ('completed','lost') and (exists(select 1 from public.crm_contracts c where c.opportunity_id=o.id and c.status in ('draft','pending')) or o.stage='confirmed' and not exists(select 1 from public.crm_contracts c where c.opportunity_id=o.id and c.status in ('signed','fulfilled')))
union all select 'unpaid',i.id::text,i.invoice_no,i.billing_party||' / 未入金 '||(i.total_yen-coalesce((select sum(case when kind='refund' then -amount_yen else amount_yen end) from public.crm_payments p where p.invoice_id=i.id),0))||'円',(i.due_date::timestamp at time zone 'Asia/Tokyo'),c.opportunity_id,c.account_id,null::uuid from public.crm_invoices i left join public.crm_child_contracts cc on cc.id=i.child_contract_id join public.crm_contracts c on c.id=coalesce(i.contract_id,cc.contract_id) where i.status in ('issued','sent') and i.total_yen>coalesce((select sum(case when kind='refund' then -amount_yen else amount_yen end) from public.crm_payments p where p.invoice_id=i.id),0)
union all select 'monthly_revenue',r.id::text,r.amount_yen||'円',r.memo,(r.recognized_on::timestamp at time zone 'Asia/Tokyo'),r.opportunity_id,o.account_id,null::uuid from public.crm_revenue_entries r left join public.crm_opportunities o on o.id=r.opportunity_id where r.recognized_on>=date_trunc('month',now() at time zone 'Asia/Tokyo')::date and r.recognized_on<(date_trunc('month',now() at time zone 'Asia/Tokyo')+interval '1 month')::date;
revoke all on public.crm_work_items from public,anon;grant select on public.crm_work_items to authenticated,service_role;
create function public.crm_sales_metrics() returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;begin if not public.is_platform_admin() or auth.uid() is null then raise exception 'Forbidden';end if;
 select jsonb_build_object('counts',coalesce((select jsonb_object_agg(metric,n) from (select metric,count(*) n from public.crm_work_items group by metric)x),'{}'::jsonb),
 'monthly_revenue',coalesce((select sum(amount_yen) from public.crm_revenue_entries where recognized_on>=date_trunc('month',now() at time zone 'Asia/Tokyo')::date and recognized_on<(date_trunc('month',now() at time zone 'Asia/Tokyo')+interval '1 month')::date),0),
 'pipeline',coalesce((select jsonb_agg(x) from (select stage,count(*) count,sum(round(expected_units::numeric*booth_fee_yen*commission_bps/10000)) estimated_yen from public.crm_opportunities group by stage)x),'[]'::jsonb)) into result;return result;end $$;
revoke all on function public.crm_sales_metrics() from public,anon;grant execute on function public.crm_sales_metrics() to authenticated;

create function public.crm_booking_notice_draft(p_id uuid,p_subject text,p_body text,p_text text) returns uuid language plpgsql security definer set search_path='' as $$
declare n public.crm_booking_notices;b public.crm_bookings;begin
 select * into n from public.crm_booking_notices where id=p_id and not superseded for update;if not found then raise exception 'Missing notice';end if;if n.message_id is not null then return n.message_id;end if;
 select * into b from public.crm_bookings where id=n.booking_id and revision=n.revision;if not found then raise exception 'Old notice';end if;
 insert into public.crm_mail_messages(id,owner_id,connection_id,account_id,opportunity_id,to_addresses,subject,body_html,body_text,internet_message_id,scheduled_at)
 values(n.id,b.owner_id,b.connection_id,b.account_id,b.opportunity_id,array[b.email],p_subject,p_body,p_text,'<'||n.id||'@crm.festmatch.invalid>',n.due_at);
 update public.crm_booking_notices set message_id=n.id where id=n.id;return n.id;end $$;
revoke all on function public.crm_booking_notice_draft(uuid,text,text,text) from public,anon,authenticated;grant execute on function public.crm_booking_notice_draft(uuid,text,text,text) to service_role;

create function public.crm_document_finish(p_id uuid,p_size integer) returns uuid language plpgsql security definer set search_path='' as $$
declare d public.crm_documents;i public.crm_invoices;begin
 if not public.is_platform_admin() or auth.uid() is null then raise exception 'Forbidden';end if;
 select * into d from public.crm_documents where id=p_id and owner_id=auth.uid() for update;if not found or p_size not between 1 and 5242880 then raise exception 'Invalid document';end if;if d.attachment_id is not null then return d.attachment_id;end if;
 if d.invoice_id is not null and (d.snapshot#>>'{invoice,draft}')::boolean=false then
 select * into i from public.crm_invoices where id=d.invoice_id for update;
 if not found or i.status='void' or i.net_yen<>(d.snapshot#>>'{invoice,net}')::integer or i.tax_yen<>(d.snapshot#>>'{invoice,tax}')::integer or i.billing_party<>d.snapshot#>>'{invoice,recipient}' or i.due_date<>(d.snapshot#>>'{invoice,due}')::date then raise exception 'Invoice changed';end if;
 if i.status='draft' then update public.crm_invoices set status='issued',issued_at=(d.snapshot#>>'{invoice,issued}')::date::timestamp at time zone 'Asia/Tokyo' where id=i.id;end if;
 end if;
 insert into public.crm_mail_attachments(id,owner_id,name,mime,size,storage_path) values(d.id,d.owner_id,d.snapshot->>'filename','application/pdf',p_size,d.owner_id||'/documents/'||d.id);
 update public.crm_documents set attachment_id=d.id where id=d.id;
 insert into public.crm_mail_audit(actor_id,entity_type,entity_id,action) values(auth.uid(),'document',d.id,'pdf_saved');return d.id;end $$;
revoke all on function public.crm_document_finish(uuid,integer) from public,anon;grant execute on function public.crm_document_finish(uuid,integer) to authenticated;

commit;
