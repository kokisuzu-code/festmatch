import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const schema = await readFile(new URL('../docs/crm/schema-review.sql', import.meta.url), 'utf8')
const admin = '00000000-0000-4000-8000-000000000001'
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
      insert into auth.users values ('${admin}'), ('${vendor}');
      insert into public.profiles values ('${admin}'), ('${vendor}');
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
