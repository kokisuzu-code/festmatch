-- REVIEW ONLY. Apply after schema-review.sql, mail-schema-review.sql, operations-schema-review.sql
-- on an isolated staging database first. No production customer data for tests.
begin;
create table public.crm_line_vendor_accounts (
 vendor_id uuid primary key references public.crm_vendors(id),
 saas_vendor_id uuid unique not null references public.vendors(id),
 verified_by uuid not null references auth.users(id), verified_at timestamptz not null default now()
);
create table public.crm_line_contacts (
 id uuid primary key default gen_random_uuid(), channel text not null, user_id text not null,
 display_name text, blocked boolean not null default false, state_at timestamptz not null default '-infinity',
 unique(channel,user_id)
);
create table public.crm_line_bindings (
 id uuid primary key default gen_random_uuid(), contact_id uuid not null references public.crm_line_contacts(id),
 vendor_id uuid not null references public.crm_vendors(id), profile_id uuid not null references public.profiles(id),
 linked_at timestamptz not null default now(), ended_at timestamptz,
 check(ended_at is null or ended_at>=linked_at)
);
create unique index crm_line_active_contact on public.crm_line_bindings(contact_id) where ended_at is null;
create unique index crm_line_active_vendor on public.crm_line_bindings(vendor_id) where ended_at is null;
create table public.crm_line_nonces (
 hash text primary key, contact_id uuid not null references public.crm_line_contacts(id),
 vendor_id uuid not null references public.crm_vendors(id), profile_id uuid not null references public.profiles(id),
 expires_at timestamptz not null, used_at timestamptz
);
create table public.crm_line_link_requests (
 id uuid primary key default gen_random_uuid(), contact_id uuid not null references public.crm_line_contacts(id),
 event_id text unique not null, ticket_hash text unique, ticket text, token text, retry_key uuid not null default gen_random_uuid(),
 status text not null default 'pending', attempts int not null default 0, first_at timestamptz, lease_until timestamptz, expires_at timestamptz
);
create table public.crm_line_templates (
 key text primary key, name text not null, body text not null check(length(body) between 1 and 4500),
 version int not null default 1, updated_by uuid references auth.users(id), updated_at timestamptz not null default now()
);
create table public.crm_line_dispatches (
 id uuid primary key, opportunity_id uuid not null references public.crm_opportunities(id),
 vendor_id uuid not null references public.crm_vendors(id), proposal_id uuid not null references public.crm_proposals(id),
 binding_id uuid not null references public.crm_line_bindings(id), actor_id uuid not null references auth.users(id),
 template_key text not null, body text not null check(length(body) between 1 and 4500),
 terms jsonb not null, deadline timestamptz not null, token_hash text unique not null, payload jsonb not null,
 status text not null default 'draft' check(status in ('draft','queued','sending','accepted','failed','cancelled')),
 version int not null default 1, approved_at timestamptz, accepted_at timestamptz, retry_key uuid unique not null,
 attempts int not null default 0, first_at timestamptz, next_at timestamptz not null default now(), lease_until timestamptz,
 last_error text, request_id text, message_ids text[], response text, response_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.crm_line_events (
 id text primary key, channel text not null, payload jsonb not null,
 status text not null default 'pending', attempts int not null default 0, next_at timestamptz not null default now(),
 processed_at timestamptz, error text, received_at timestamptz not null default now()
);
create table public.crm_line_messages (
 id uuid primary key default gen_random_uuid(), channel text not null, event_id text unique not null,
 message_id text, contact_id uuid not null references public.crm_line_contacts(id),
 vendor_id uuid references public.crm_vendors(id), binding_id uuid references public.crm_line_bindings(id),
 opportunity_id uuid references public.crm_opportunities(id),
 body text, kind text not null, name text, at timestamptz not null, unsent boolean not null default false,
 file_state text not null default 'none', storage_path text, mime text, size bigint,
 attempts int not null default 0, lease_until timestamptz, next_at timestamptz not null default now(),
 unique(channel,message_id)
);
create table public.crm_line_tombstones(channel text not null,message_id text not null, primary key(channel,message_id));
create table public.crm_line_answers (
 event_id text primary key, dispatch_id uuid references public.crm_line_dispatches(id), answer text,
 at timestamptz not null, applied boolean not null, reason text not null
);
create table public.crm_line_audit (
 id bigint generated always as identity primary key, actor_id uuid references auth.users(id),
 action text not null, record_id text, created_at timestamptz not null default now()
);
alter table public.crm_activities drop constraint crm_activities_kind_check;
alter table public.crm_activities add constraint crm_activities_kind_check check(kind in ('phone','email','meeting','note','stage','line'));
alter table public.crm_activities alter column actor_id drop not null;
alter table public.crm_activities add column line_vendor_id uuid references public.crm_vendors(id), add column line_message_id uuid unique references public.crm_line_messages(id), add column line_dispatch_id uuid unique references public.crm_line_dispatches(id);

do $$declare t text;begin
 foreach t in array array['crm_line_vendor_accounts','crm_line_contacts','crm_line_bindings','crm_line_nonces','crm_line_link_requests','crm_line_templates','crm_line_dispatches','crm_line_events','crm_line_messages','crm_line_tombstones','crm_line_answers','crm_line_audit'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 -- Sensitive nonce, webhook body and outbound postback tokens stay server-only.
 if t not in ('crm_line_nonces','crm_line_link_requests','crm_line_events','crm_line_dispatches') then
 execute format('grant select on public.%I to authenticated',t);
 execute format('create policy admin_read on public.%I for select to authenticated using(public.is_platform_admin())',t);
 end if;
 end loop;
end$$;
grant usage,select on sequence public.crm_line_audit_id_seq to service_role;
create function public.crm_line_terms(p uuid) returns jsonb language sql stable set search_path=public as $$
 select jsonb_build_object('deal',o.id,'title',o.title,'stage',o.stage,'date',o.event_date,'venue',o.venue,'proposal',p.id,'amount',p.amount_yen,'amount_note',p.amount_note,'tax',p.tax_basis,'status',p.status,'due',p.response_due)
 from crm_proposals p join crm_opportunities o on o.id=p.opportunity_id where p.id=$1
$$;
-- Authenticated commands run under the caller's JWT; writes happen only through these RPCs.
create function public.crm_line_admin(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare d crm_line_dispatches; b crm_line_bindings; c crm_line_contacts; v uuid; m crm_line_messages; begin
 if not public.is_platform_admin() then raise exception 'Admin required'; end if;
 if p->>'action'='retry_event' then
  update crm_line_events set status='pending',next_at=now(),error=null where id=p->>'event' and status='failed';
 elsif p->>'action'='map' then
  if exists(select 1 from crm_line_bindings where vendor_id=(p->>'vendor')::uuid and ended_at is null) then raise exception 'Unlink first';end if;
  if not exists(select 1 from vendors v join profiles u on u.id=v.profile_id where v.id=(p->>'saas')::uuid and u.role='vendor') then raise exception 'Verified vendor account required';end if;
  insert into crm_line_vendor_accounts(vendor_id,saas_vendor_id,verified_by) values((p->>'vendor')::uuid,(p->>'saas')::uuid,auth.uid()) on conflict(vendor_id) do update set saas_vendor_id=excluded.saas_vendor_id,verified_by=auth.uid(),verified_at=now();
 elsif p->>'action'='unlink' then
  perform 1 from crm_line_contacts where id in(select contact_id from crm_line_bindings where vendor_id=(p->>'vendor')::uuid and ended_at is null) for update;
  update crm_line_bindings set ended_at=clock_timestamp() where vendor_id=(p->>'vendor')::uuid and ended_at is null;
  update crm_line_dispatches set status='cancelled',last_error='連携が解除されました' where vendor_id=(p->>'vendor')::uuid and status in ('queued','draft','failed');
 elsif p->>'action'='template' then
  insert into crm_line_templates(key,name,body,updated_by) values(p->>'key',p->>'name',p->>'body',auth.uid()) on conflict(key) do update set name=excluded.name,body=excluded.body,version=crm_line_templates.version+1,updated_at=now(),updated_by=auth.uid();
 elsif p->>'action'='assign' then
  select * into m from crm_line_messages where id=(p->>'id')::uuid for update;
  if m.vendor_id is null or m.unsent or not exists(select 1 from crm_proposals where vendor_id=m.vendor_id and opportunity_id=(p->>'deal')::uuid) then raise exception 'Invalid association';end if;
  update crm_line_messages set opportunity_id=(p->>'deal')::uuid where id=m.id;
  insert into crm_activities(opportunity_id,actor_id,kind,body,line_vendor_id,line_message_id) values((p->>'deal')::uuid,auth.uid(),'line','LINE受信：内容はLINE履歴で確認',m.vendor_id,m.id) on conflict(line_message_id) do update set opportunity_id=excluded.opportunity_id;
 elsif p->>'action' in ('approve','cancel','retry') then
  select * into d from crm_line_dispatches where id=(p->>'id')::uuid for update;
  if d.id is null or d.version is distinct from (p->>'version')::int then raise exception 'Stale draft';end if;
  if p->>'action'='cancel' then
   if d.status not in ('draft','queued','failed') then raise exception 'Cannot cancel';end if;
   update crm_line_dispatches set status='cancelled',version=version+1 where id=d.id;
  else
   if (p->>'action'='approve' and d.status<>'draft') or (p->>'action'='retry' and (d.status<>'failed' or d.first_at<now()-interval '23 hours' or d.attempts>=5)) then raise exception 'Cannot send';end if;
   select * into b from crm_line_bindings where id=d.binding_id;
   select * into c from crm_line_contacts where id=b.contact_id;
   if b.ended_at is not null or c.blocked or crm_line_terms(d.proposal_id) is distinct from d.terms or d.deadline<=now() then raise exception 'Binding or terms changed';end if;
   update crm_line_dispatches set status='queued',approved_at=now(),actor_id=auth.uid(),next_at=now(),version=version+1 where id=d.id;
  end if;
 else raise exception 'Unknown action';end if;
 insert into crm_line_audit(actor_id,action,record_id) values(auth.uid(),p->>'action',coalesce(p->>'id',p->>'vendor',p->>'key',p->>'event'));
 return jsonb_build_object('ok',true);
end$$;
-- Service endpoints authenticate the vendor before passing its verified profile ID.
create function public.crm_line_complete_link(p_hash text,p_contact uuid,p_at timestamptz) returns boolean language plpgsql security definer set search_path=public as $$
declare n crm_line_nonces;begin
 select * into n from crm_line_nonces where hash=p_hash for update;
 if n.hash is null or n.used_at is not null or n.expires_at<now() or n.contact_id<>p_contact then return false;end if;
 perform 1 from crm_line_contacts where id=p_contact for update;
 if not exists(select 1 from crm_line_vendor_accounts a join vendors v on v.id=a.saas_vendor_id where a.vendor_id=n.vendor_id and v.profile_id=n.profile_id) then return false;end if;
 -- Old proof cannot replace a newer binding; relinking requires explicit unlink first.
 if exists(select 1 from crm_line_bindings where (contact_id=p_contact or vendor_id=n.vendor_id) and (ended_at is null or ended_at>=p_at)) then return false;end if;
 insert into crm_line_bindings(contact_id,vendor_id,profile_id,linked_at) values(p_contact,n.vendor_id,n.profile_id,p_at);
 update crm_line_nonces set used_at=now() where hash=p_hash;
 insert into crm_line_audit(actor_id,action,record_id) values(n.profile_id,'link',n.vendor_id::text);
 return true;
end$$;
create function public.crm_line_ingest(p_channel text,p_events jsonb) returns void language plpgsql security definer set search_path=public as $$
declare e jsonb; mid text; begin
 for e in select value from jsonb_array_elements(p_events) loop
  if e->>'message_id' is not null then perform pg_advisory_xact_lock(hashtextextended(p_channel||':'||(e->>'message_id'),0));end if;
  -- Tombstones are committed at ingestion, even if downstream workers are delayed.
  if e->>'type'='unsend' and e->>'message_id' is not null then
   mid=e->>'message_id';insert into crm_line_tombstones values(p_channel,mid) on conflict do nothing;
   update crm_line_messages set unsent=true,body=null,name=null,file_state='delete' where channel=p_channel and message_id=mid;
   update crm_line_events set payload=payload-'text'-'name' where channel=p_channel and payload->>'message_id'=mid;
  end if;
  if exists(select 1 from crm_line_tombstones where channel=p_channel and message_id=e->>'message_id') then e=e-'text'-'name';end if;
  insert into crm_line_events(id,channel,payload) values(e->>'id',p_channel,e) on conflict do nothing;
 end loop;
end$$;
create function public.crm_line_process(p_id text) returns void language plpgsql security definer set search_path=public as $$
declare ev crm_line_events;e jsonb;c crm_line_contacts;b crm_line_bindings;d crm_line_dispatches;m uuid;deal uuid;at_time timestamptz;why text:='invalid';begin
 select * into ev from crm_line_events where id=p_id;
 if ev.id is null or ev.status<>'pending' then return;end if;e=ev.payload;
 if e->>'message_id' is not null then perform pg_advisory_xact_lock(hashtextextended(ev.channel||':'||(e->>'message_id'),0));end if;
 select * into ev from crm_line_events where id=p_id for update;
 if ev.status<>'pending' then return;end if;e=ev.payload;
 if exists(select 1 from crm_line_tombstones where channel=ev.channel and message_id=e->>'message_id') then e=e-'text'-'name';end if;at_time=(e->>'at')::timestamptz;
 insert into crm_line_contacts(channel,user_id) values(ev.channel,e->>'user_id') on conflict do nothing;
 select * into c from crm_line_contacts where channel=ev.channel and user_id=e->>'user_id' for update;
 select * into b from crm_line_bindings where contact_id=c.id and linked_at<=at_time and (ended_at is null or ended_at>at_time) order by linked_at desc limit 1;
 if e->>'type' in ('follow','unfollow') and at_time>c.state_at then
  update crm_line_contacts set blocked=(e->>'type'='unfollow'),state_at=at_time where id=c.id;
  if e->>'type'='unfollow' then update crm_line_dispatches set status='cancelled',last_error='ブロックを検知しました' where binding_id in(select id from crm_line_bindings where contact_id=c.id) and status in ('draft','queued','failed');end if;
 elsif e->>'type'='accountLink' and e->>'link_result'='ok' then
  perform crm_line_complete_link(e->>'nonce_hash',c.id,at_time);
 elsif e->>'type'='message' then
  select x.opportunity_id into deal from crm_line_dispatches x where x.binding_id=b.id and x.status='accepted' and e->>'quoted_id'=any(x.message_ids);
  insert into crm_line_messages(channel,event_id,message_id,contact_id,vendor_id,binding_id,opportunity_id,body,kind,name,at,unsent,file_state)
  values(ev.channel,ev.id,e->>'message_id',c.id,b.vendor_id,b.id,deal,e->>'text',coalesce(e->>'message_type','unknown'),e->>'name',at_time,
   exists(select 1 from crm_line_tombstones where channel=ev.channel and message_id=e->>'message_id'),
   case when exists(select 1 from crm_line_tombstones where channel=ev.channel and message_id=e->>'message_id') then 'delete' when e->>'message_type' in ('image','file') then 'pending' else 'none' end)
  on conflict do nothing returning id into m;
  if m is not null and deal is not null then insert into crm_activities(opportunity_id,kind,body,line_vendor_id,line_message_id) values(deal,'line','LINE受信：内容はLINE履歴で確認',b.vendor_id,m);end if;
  if e->>'text'='連携' and not c.blocked then insert into crm_line_link_requests(contact_id,event_id) values(c.id,ev.id) on conflict do nothing;end if;
 elsif e->>'type'='postback' then
  select * into d from crm_line_dispatches where token_hash=e->>'token_hash' for update;
  if d.id is not null and e->>'answer' is not null then
   if d.binding_id is distinct from b.id or b.ended_at is not null or c.blocked then why='binding';
   elsif d.template_key<>'invite' then why='not_invitation';
   elsif d.status not in ('sending','accepted') then why='not_sent';
   elsif d.deadline<now() or at_time>d.deadline then why='expired';
   elsif crm_line_terms(d.proposal_id) is distinct from d.terms or d.terms->>'stage' not in ('hearing','negotiation','recruiting') or d.terms->>'status' in ('accepted','declined','withdrawn') then why='terms_or_closed';
   elsif exists(select 1 from crm_line_dispatches x where x.proposal_id=d.proposal_id and x.template_key='invite' and x.status in ('sending','accepted') and x.created_at>d.created_at) then why='superseded';
   elsif d.response_at is not null and d.response_at>=at_time then why='older';
   else why='applied';
    update crm_line_dispatches set response=e->>'answer',response_at=at_time where id=d.id;
    update crm_proposals set vendor_response=case e->>'answer' when 'interested' then 'available' when 'declined' then 'unavailable' else 'on_hold' end where id=d.proposal_id;
    insert into crm_activities(opportunity_id,actor_id,kind,line_vendor_id,body) values(d.opportunity_id,d.actor_id,'line',d.vendor_id,'LINE回答：'||case e->>'answer' when 'interested' then '参加希望（出店未確定）' when 'declined' then '辞退' else '条件相談' end);
   end if;
  end if;
  insert into crm_line_answers(event_id,dispatch_id,answer,at,applied,reason) values(ev.id,d.id,e->>'answer',at_time,why='applied',why) on conflict do nothing;
 end if;
 update crm_line_events set status='done',processed_at=now(),payload=payload-'text'-'name'-'nonce_hash'-'token_hash' where id=ev.id;
end$$;
-- Claims are lease based and revalidate the immutable snapshot before every network attempt.
create function public.crm_line_claim() returns setof public.crm_line_dispatches language plpgsql security definer set search_path=public as $$
declare d crm_line_dispatches;b crm_line_bindings;c crm_line_contacts;begin
 for d in select * from crm_line_dispatches where (status='queued' and next_at<=now()) or (status='sending' and lease_until<now()) order by created_at for update skip locked limit 3 loop
  select * into b from crm_line_bindings where id=d.binding_id;
  select * into c from crm_line_contacts where id=b.contact_id;
  if d.approved_at is null or b.ended_at is not null or c.blocked or d.deadline<=now() or d.terms is distinct from crm_line_terms(d.proposal_id)
   or not exists(select 1 from profiles where id=d.actor_id and role='admin') then
   update crm_line_dispatches set status='cancelled',last_error='宛先・権限・募集条件が変更されました' where id=d.id;continue;
  end if;
  if d.attempts>=5 or d.first_at<now()-interval '23 hours' then update crm_line_dispatches set status='failed',last_error='再試行上限です。LINE管理画面で結果を確認してください' where id=d.id;continue;end if;
  update crm_line_dispatches set status='sending',attempts=attempts+1,first_at=coalesce(first_at,now()),lease_until=now()+interval '2 minutes' where id=d.id returning * into d;
  return next d;
 end loop;
end$$;
create function public.crm_line_finish(p_id uuid,p_attempt int,p_status text,p_request text,p_message_ids text[],p_error text) returns void language plpgsql security definer set search_path=public as $$
declare d crm_line_dispatches;begin
 select * into d from crm_line_dispatches where id=p_id for update;
 if d.status<>'sending' or d.attempts<>p_attempt then return;end if;
 if p_status not in ('accepted','queued','failed') then raise exception 'Invalid state';end if;
 update crm_line_dispatches set status=p_status,accepted_at=case when p_status='accepted' then coalesce(accepted_at,now()) else accepted_at end,request_id=p_request,message_ids=p_message_ids,last_error=p_error,lease_until=null,next_at=now()+make_interval(secs=>power(2,d.attempts)::int*30) where id=d.id;
 if p_status='accepted' then insert into crm_activities(opportunity_id,actor_id,kind,body,line_vendor_id,line_dispatch_id) values(d.opportunity_id,d.actor_id,'line','LINE API受付済み（到達・既読は未確認）',d.vendor_id,d.id) on conflict(line_dispatch_id) do nothing;end if;
end$$;
-- No direct public execution of service functions or default PUBLIC grants.
do $$declare r record;begin
 for r in select oid::regprocedure sig,proname from pg_proc where pronamespace='public'::regnamespace and proname like 'crm_line_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',r.sig);
 execute format('grant execute on function %s to service_role',r.sig);
 if r.proname='crm_line_admin' then execute format('grant execute on function %s to authenticated',r.sig);end if;
 end loop;
end$$;
create function public.crm_line_claim_file() returns setof public.crm_line_messages language plpgsql security definer set search_path=public as $$
 begin return query update crm_line_messages set file_state='fetching',attempts=attempts+1,lease_until=now()+interval '2 minutes',storage_path=coalesce(storage_path,'line/'||id::text)
 where id in(select id from crm_line_messages where not unsent and attempts<5 and next_at<=now() and (file_state='pending' or (file_state='fetching' and lease_until<now())) for update skip locked limit 2) returning *;end$$;
create function public.crm_line_claim_link() returns setof public.crm_line_link_requests language plpgsql security definer set search_path=public as $$
 begin return query update crm_line_link_requests set status='processing',attempts=attempts+1,first_at=coalesce(first_at,now()),lease_until=now()+interval '2 minutes'
 where id in(select r.id from crm_line_link_requests r join crm_line_contacts c on c.id=r.contact_id where not c.blocked and r.attempts<3 and (r.status='pending' or (r.status='processing' and r.lease_until<now())) for update of r skip locked limit 2) returning *;end$$;
revoke all on function public.crm_line_claim_file(),public.crm_line_claim_link() from public,anon,authenticated;
grant execute on function public.crm_line_claim_file(),public.crm_line_claim_link() to service_role;
create function public.crm_line_unlink_own() returns void language plpgsql security definer set search_path=public as $$
 begin
 if auth.uid() is null then raise exception 'Login required';end if;
 perform 1 from crm_line_contacts where id in(select contact_id from crm_line_bindings where profile_id=auth.uid() and ended_at is null) for update;
 update crm_line_bindings set ended_at=clock_timestamp() where profile_id=auth.uid() and ended_at is null;
 update crm_line_dispatches set status='cancelled',last_error='ベンダーが連携を解除しました' where binding_id in(select id from crm_line_bindings where profile_id=auth.uid()) and status in ('draft','queued','failed');
 insert into crm_line_audit(actor_id,action) values(auth.uid(),'unlink_own');end$$;
revoke all on function public.crm_line_unlink_own() from public,anon;
grant execute on function public.crm_line_unlink_own() to authenticated;
create index crm_line_events_pending on crm_line_events(next_at,received_at) where status='pending';
create index crm_line_dispatch_pending on crm_line_dispatches(status,next_at,lease_until);
create index crm_line_messages_vendor on crm_line_messages(vendor_id,at desc);
create index crm_line_messages_deal on crm_line_messages(opportunity_id,at desc);
create index crm_line_bindings_history on crm_line_bindings(contact_id,linked_at,ended_at);
create index crm_line_nonce_expiry on crm_line_nonces(expires_at);
create function public.crm_line_store_draft(p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare existing crm_line_dispatches;begin
 select * into existing from crm_line_dispatches where id=(p->>'id')::uuid for update;
 if existing.id is not null then
  if existing.proposal_id=(p->>'proposal_id')::uuid and existing.actor_id=(p->>'actor_id')::uuid and existing.body=p->>'body' and existing.terms=p->'terms' then return;end if;
  raise exception 'Conflicting request ID';
 end if;
 insert into crm_line_dispatches(id,opportunity_id,vendor_id,proposal_id,binding_id,actor_id,template_key,body,terms,deadline,token_hash,payload,retry_key)
 values((p->>'id')::uuid,(p->>'opportunity_id')::uuid,(p->>'vendor_id')::uuid,(p->>'proposal_id')::uuid,(p->>'binding_id')::uuid,(p->>'actor_id')::uuid,p->>'template_key',p->>'body',p->'terms',(p->>'deadline')::timestamptz,p->>'token_hash',p->'payload',(p->>'retry_key')::uuid);
 insert into crm_line_audit(actor_id,action,record_id) values((p->>'actor_id')::uuid,'draft',p->>'id');end$$;
revoke all on function public.crm_line_store_draft(jsonb) from public,anon,authenticated;
grant execute on function public.crm_line_store_draft(jsonb) to service_role;
commit;
