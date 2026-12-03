import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const schema = await readFile(new URL('../docs/crm/schema-review.sql', import.meta.url), 'utf8')
const admin = '00000000-0000-4000-8000-000000000001'
const organizer = '00000000-0000-4000-8000-000000000003'
const nonAdmin = '00000000-0000-4000-8000-000000000004'
const vendor = '00000000-0000-4000-8000-000000000002'
test('CRM candidate: role isolation, idempotent conversion, stage audit and finance write restriction', async () => {
  const db = new PGlite()
  try {
    // Minimal isolated auth fixtures. Production is_platform_admin must also be tested separately.
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create table public.profiles(id uuid primary key);
      insert into auth.users values ('${admin}'), ('${vendor}'), ('${organizer}'), ('${nonAdmin}');
      insert into public.profiles values ('${admin}'), ('${vendor}'), ('${organizer}'), ('${nonAdmin}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
      $$;
      create function public.is_platform_admin() returns boolean language sql stable as $$
        select auth.uid() = '${admin}'::uuid
      $$;
      grant usage on schema auth, public to authenticated, anon;
      grant execute on function auth.uid(), public.is_platform_admin() to authenticated, anon;
    `)
    await db.exec(schema)
    await db.exec("set role authenticated")
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin])
    const lead = (await db.query("insert into public.crm_leads(organization,contact_name,email,event_name,source) values ('Demo club','Demo contact','demo@example.invalid','Demo event','phone') returning id")).rows[0].id
    const opp = (await db.query("select public.crm_convert_lead($1,null) as id",[lead])).rows[0].id
    const duplicate = (await db.query("select public.crm_convert_lead($1,null) as id",[lead])).rows[0].id
    assert.equal(duplicate,opp)
    assert.equal(Number((await db.query('select count(*) as n from public.crm_accounts')).rows[0].n),1)
    assert.equal(Number((await db.query('select count(*) as n from public.crm_opportunities')).rows[0].n),1)
    assert.equal((await db.query('select status from public.crm_leads where id=$1',[lead])).rows[0].status,'converted')
    await db.query("update public.crm_opportunities set stage='hearing' where id=$1",[opp])
    assert.equal((await db.query("select body from public.crm_activities where opportunity_id=$1 and kind='stage'",[opp])).rows[0].body,'new -> hearing')
    // Editing and next-action updates share a monotonic version and atomic audit.
    const version = (await db.query('select updated_at::text as version from public.crm_opportunities where id=$1',[opp])).rows[0].version
    assert.equal((await db.query("update public.crm_opportunities set title='Edited event', expected_units=5, booth_fee_yen=33000, commission_bps=1234, next_action_date='2027-01-15' where id=$1 and updated_at=$2 returning id",[opp,version])).rows.length,1)
    assert.equal((await db.query("update public.crm_opportunities set title='Stale edit' where id=$1 and updated_at=$2 returning id",[opp,version])).rows.length,0)
    assert.equal((await db.query("update public.crm_opportunities set next_action_date=null where id=$1 and updated_at=$2 returning id",[opp,version])).rows.length,0)
    assert.match((await db.query("select body from public.crm_activities where opportunity_id=$1 and body like '商談情報%'",[opp])).rows[0].body,/商談名.*希望台数.*出店料.*手数料率.*次回対応日/)
    await assert.rejects(db.query("update public.crm_opportunities set expected_units=0 where id=$1",[opp]),/check constraint/i)
    await assert.rejects(db.query("update public.crm_opportunities set account_id=account_id where id=$1",[opp]),/permission denied/i)

    // An existing-account conversion must not duplicate or overwrite its contact.
    const account = (await db.query('select id from public.crm_accounts')).rows[0].id
    const secondLead = (await db.query("insert into public.crm_leads(organization,contact_name,email,notes) values ('Other club','Other contact','other@example.invalid','相談内容') returning id")).rows[0].id
    const secondOpp = (await db.query('select public.crm_convert_lead($1,$2) as id',[secondLead,account])).rows[0].id
    assert.equal((await db.query('select account_id from public.crm_opportunities where id=$1',[secondOpp])).rows[0].account_id,account)
    assert.equal((await db.query('select contact_name from public.crm_accounts where id=$1',[account])).rows[0].contact_name,'Demo contact')
    assert.equal(Number((await db.query('select count(*) as n from public.crm_accounts')).rows[0].n),1)

    // Numeric vendor IDs are generated once; one vendor can serve multiple organizers.
    const v1=(await db.query("insert into public.crm_vendors(name,category) values ('Test kitchen','Food') returning id,vendor_number,updated_at::text as version")).rows[0]
    const v2=(await db.query("insert into public.crm_vendors(name) values ('Other kitchen') returning id,vendor_number")).rows[0]
    assert.equal(v1.vendor_number,10001);assert.equal(v2.vendor_number,10002)
    await assert.rejects(db.query("insert into public.crm_vendors(name,vendor_number) overriding system value values ('Spoofed',20000)"),/permission denied/i)
    await assert.rejects(db.query('update public.crm_vendors set vendor_number=20000 where id=$1',[v1.id]),/permission denied|can only be updated to DEFAULT/i)
    await assert.rejects(db.query('update public.crm_vendors set vendor_number=DEFAULT where id=$1',[v1.id]),/permission denied/i)
    assert.equal((await db.query("update public.crm_vendors set name='Updated kitchen' where id=$1 and updated_at=$2 returning id",[v1.id,v1.version])).rows.length,1)
    assert.equal((await db.query("update public.crm_vendors set name='Stale kitchen' where id=$1 and updated_at=$2 returning id",[v1.id,v1.version])).rows.length,0)
    assert.equal((await db.query('select vendor_number from public.crm_vendors where id=$1',[v1.id])).rows[0].vendor_number,10001)
    const proposal=(await db.query("insert into public.crm_proposals(opportunity_id,vendor_id,amount_yen,amount_note) values ($1,$2,33000,'Booth / day') returning id,updated_at::text as version",[opp,v1.id])).rows[0]
    await assert.rejects(db.query('insert into public.crm_proposals(opportunity_id,vendor_id) values ($1,$2)',[opp,v1.id]),/unique constraint/i)
    const thirdAccount=(await db.query("insert into public.crm_accounts(name) values ('Another organizer') returning id")).rows[0].id
    const thirdOpp=(await db.query("insert into public.crm_opportunities(account_id,title) values ($1,'Another event') returning id",[thirdAccount])).rows[0].id
    await db.query('insert into public.crm_proposals(opportunity_id,vendor_id) values ($1,$2)',[thirdOpp,v1.id])
    assert.equal((await db.query('select * from public.crm_proposals where vendor_id=$1',[v1.id])).rows.length,2)
    assert.equal((await db.query("update public.crm_proposals set status='accepted',vendor_response='unconfirmed',amount_yen=null where id=$1 and updated_at=$2 returning id",[proposal.id,proposal.version])).rows.length,1)
    assert.equal((await db.query("update public.crm_proposals set status='declined' where id=$1 and updated_at=$2 returning id",[proposal.id,proposal.version])).rows.length,0)
    const saved=(await db.query('select * from public.crm_proposals where id=$1',[proposal.id])).rows[0]
    assert.equal(saved.status,'accepted');assert.equal(saved.vendor_response,'unconfirmed');assert.equal(saved.amount_yen,null)
    for(const table of ['crm_contracts','crm_child_contracts','crm_invoices','crm_payments'])assert.equal((await db.query(`select * from public.${table}`)).rows.length,0)
    await assert.rejects(db.query('update public.crm_proposals set vendor_id=$1 where id=$2',[v2.id,proposal.id]),/permission denied/i)
    await assert.rejects(db.query('update public.crm_proposals set amount_yen=-1 where id=$1',[proposal.id]),/check constraint/i)
    assert.match((await db.query("select body from public.crm_activities where opportunity_id=$1 and body like '%提案更新%'",[opp])).rows[0].body,/10001.*accepted.*unconfirmed.*未定/)
    // An audit failure cannot leave behind a partial proposal update.
    await db.exec('reset role; revoke insert on public.crm_activities from authenticated; set role authenticated')
    await assert.rejects(db.query("update public.crm_proposals set status='declined' where id=$1",[proposal.id]),/permission denied/i)
    assert.equal((await db.query('select status from public.crm_proposals where id=$1',[proposal.id])).rows[0].status,'accepted')
    await db.exec('reset role; grant insert on public.crm_activities to authenticated; set role authenticated')

    // Failure after account creation must roll back account, opportunity and lead status.
    const retryLead = (await db.query("insert into public.crm_leads(organization,contact_name,email) values ('Retry club','','') returning id")).rows[0].id
    await db.exec('reset role; revoke insert on public.crm_activities from authenticated; set role authenticated')
    await assert.rejects(db.query('select public.crm_convert_lead($1,null)',[retryLead]),/permission denied/i)
    assert.equal((await db.query('select status from public.crm_leads where id=$1',[retryLead])).rows[0].status,'new')
    assert.equal(Number((await db.query('select count(*) as n from public.crm_accounts')).rows[0].n),2)
    await assert.rejects(db.query("update public.crm_opportunities set stage='confirmed' where id=$1",[opp]),/permission denied/i)
    assert.equal((await db.query('select stage from public.crm_opportunities where id=$1',[opp])).rows[0].stage,'hearing')
    await db.exec('reset role; grant insert on public.crm_activities to authenticated; set role authenticated')
    await db.query('select public.crm_convert_lead($1,null)',[retryLead])
    for (const table of ['crm_contracts','crm_child_contracts','crm_invoices','crm_payments','crm_stripe_events']) {
      await assert.rejects(db.exec(`insert into public.${table} default values`),/permission denied/i)
      await assert.rejects(db.exec(`delete from public.${table}`),/permission denied/i)
    }
    await assert.rejects(db.query("insert into public.crm_activities(opportunity_id,actor_id,kind,body) values($1,$2,'note','Spoofed actor')",[opp,vendor]),/row-level security/i)
    await db.exec('reset role')
    const contract = (await db.query("insert into public.crm_contracts(contract_no,opportunity_id,account_id,billing_mode) values ('TEST-C1',$1,$2,'parent') returning id",[opp,account])).rows[0].id
    await db.query("insert into public.crm_child_contracts(child_no,contract_id,counterparty_name,booth_fee_yen,commission_bps) values ('TEST-CH1',$1,'Test vendor',33000,2000)",[contract])
    const invoice = (await db.query("insert into public.crm_invoices(invoice_no,contract_id,billing_party,billing_email,service_code,obligation_key,net_yen,tax_yen,payment_method,due_date) values ('TEST-I1',$1,'Test club','test@example.invalid','test','test-obligation',1000,100,'bank','2027-01-31') returning id",[contract])).rows[0].id
    await db.query("insert into public.crm_payments(invoice_id,provider,external_reference,amount_yen,kind,effective_at) values ($1,'bank','test-payment',1100,'payment',now())",[invoice])
    await db.exec('set role authenticated')
    assert.equal((await db.query('select * from public.crm_invoices')).rows.length,1)
    for (const user of [vendor, organizer, nonAdmin, '']) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user])
      for (const table of ['crm_accounts','crm_leads','crm_opportunities','crm_activities','crm_vendors','crm_proposals','crm_contracts','crm_child_contracts','crm_invoices','crm_payments']) {
        assert.equal((await db.query(`select * from public.${table}`)).rows.length,0,`${user}: ${table}`)
      }
      assert.equal((await db.query("update public.crm_opportunities set title='Forbidden' where id=$1 returning id",[opp])).rows.length,0)
      await assert.rejects(db.query("insert into public.crm_vendors(name) values ('Forbidden')"),/row-level security/i)
      await assert.rejects(db.query('insert into public.crm_proposals(opportunity_id,vendor_id) values ($1,$2)',[opp,v2.id]),/row-level security/i)
      assert.equal((await db.query("update public.crm_proposals set status='declined' where id=$1 returning id",[proposal.id])).rows.length,0)
      await assert.rejects(db.query('select public.crm_convert_lead($1,null)',[lead]),/CRM access denied/i)
    }
    await assert.rejects(db.exec("insert into public.crm_invoices(invoice_no) values ('forbidden')"),/permission denied/i)
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[vendor])
    assert.equal((await db.query('select * from public.crm_leads')).rows.length,0)
    assert.equal((await db.query('select * from public.crm_opportunities')).rows.length,0)
    await assert.rejects(db.query("select public.crm_convert_lead($1,null)",[lead]),/CRM access denied/i)
    await assert.rejects(db.exec("insert into public.crm_leads(organization,contact_name,email) values ('forbidden','','')"),/row-level security/i)
    await db.exec("reset role; set role anon")
    await assert.rejects(db.exec('select * from public.crm_accounts'),/permission denied/i)
    await assert.rejects(db.query('select public.crm_convert_lead($1,null)',[lead]),/permission denied/i)
  } finally {
    await db.close()
  }
})
