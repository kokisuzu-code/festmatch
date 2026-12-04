import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  cleanHtml,
  renderContent,
  validateSend,
  buildMime,
  draftSchema,
} from "../src/lib/crm-mail/content.ts";
import { jstInputToIso, isoToJstInput } from "../src/lib/crm-mail/model.ts";
import { sendFailure, uniqueThreadLink, replyRecipients } from "../src/lib/crm-mail/delivery.ts";
import { encryptToken, decryptToken } from "../src/lib/crm-mail/crypto.ts";
const admin = "00000000-0000-4000-8000-000000000001",
  outsider = "00000000-0000-4000-8000-000000000002";
const id = "10000000-0000-4000-8000-000000000001",
  box = "20000000-0000-4000-8000-000000000001";
const empty = {
  account_id: null,
  vendor_id: null,
  opportunity_id: null,
  proposal_id: null,
};
const draft = {
  ...empty,
  id,
  version: 0,
  connection_id: box,
  to_addresses: ["recipient@example.invalid"],
  cc_addresses: [],
  bcc_addresses: [],
  subject: "ご提案",
  body_html: "<p>こんにちは</p>",
  body_text: "こんにちは",
  attachment_ids: [],
  reply_to_id: null,
};

test("replies respect Reply-To and outgoing recipients without exposing BCC or duplicating self", () => {
  const m = { from_address: "sender@example.invalid", reply_to_addresses: ["reply@example.invalid"], to_addresses: ["own@example.invalid", "cc@example.invalid"], cc_addresses: ["CC@example.invalid", "other@example.invalid"], bcc_addresses: ["secret@example.invalid"] };
  assert.deepEqual(replyRecipients(m, "own@example.invalid", true), { to_addresses: ["reply@example.invalid", "cc@example.invalid"], cc_addresses: ["other@example.invalid"] });
  assert.deepEqual(replyRecipients({ ...m, from_address: "own@example.invalid" }, "own@example.invalid", false), { to_addresses: ["cc@example.invalid"], cc_addresses: [] });
});

test("HTML and merges cannot insert scripts, tracking images or unescaped CRM values", () => {
  const result = renderContent(
    "{{取引先名}}への提案",
    '<img src="https://tracker.invalid/x"><script>alert(1)</script><p>{{取引先名}}</p><a href="javascript:alert(1)">悪いリンク</a>{{開催日}}',
    { 取引先名: "<svg onload=alert(1)>" },
  );
  assert.deepEqual(result.missing, ["開催日"]);
  assert.ok(result.body_html.includes("&lt;svg"));
  assert.ok(!result.body_html.includes("<img"));
  assert.ok(!result.body_html.includes("<script"));
  assert.ok(!result.body_html.includes("javascript:"));
  assert.equal(
    cleanHtml('<strong>太字</strong><iframe src="x"></iframe>'),
    "<strong>太字</strong>",
  );
});
test("send validation rejects incomplete placeholders, header injection, invalid and excess recipients", () => {
  validateSend(draft);
  for (const patch of [
    { to_addresses: [] },
    { subject: "hello\r\nBcc: hidden@example.com" },
    { body_html: "{{回答期限}}" },
    { body_html: "【条件を記入してください】" },
    { to_addresses: ["name@example.com\nBcc:x@example.com"] },
    { to_addresses: Array(21).fill("a@example.com") },
  ])
    assert.throws(() => validateSend({ ...draft, ...patch }));
  assert.equal(
    draftSchema.safeParse({ ...draft, to_addresses: ["partially typed@"] })
      .success,
    true,
    "partial address can be saved safely as a draft",
  );
});
test("MIME encodes Japanese subject/body, independent BCC and attachment with safe headers", () => {
  const raw = Buffer.from(
    buildMime(
      {
        ...draft,
        from_address: "sender@example.invalid",
        internet_message_id: "<test@crm.festmatch.invalid>",
        in_reply_to: null,
        bcc_addresses: ["hidden@example.invalid"],
      },
      [
        {
          name: "請求書.pdf",
          mime: "application/pdf",
          data: Buffer.from("%PDF-1.4"),
        },
      ],
    ),
    "base64url",
  ).toString();
  assert.match(raw, /Bcc: hidden@example.invalid/);
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.match(raw, /filename\*=UTF-8''/);
  assert.match(raw, /Message-ID: <test@crm.festmatch.invalid>/);
  assert.throws(() =>
    buildMime(
      {
        ...draft,
        from_address: "sender@example.invalid\r\nX: bad",
        internet_message_id: "x",
        in_reply_to: null,
      },
      [],
    ),
  );
});
test("JST schedules are independent of server timezone and invalid dates are rejected", () => {
  assert.equal(jstInputToIso("2026-12-04T10:00"), "2026-12-04T01:00:00.000Z");
  assert.equal(isoToJstInput("2026-12-04T01:00:00Z"), "2026-12-04T10:00");
  assert.throws(() => jstInputToIso("2026-02-30T10:00"));
});
test("uncertain transport never retries, and ambiguous threads never infer a deal", () => {
  assert.equal(sendFailure(null, 1), "uncertain");
  assert.equal(sendFailure(503, 1), "uncertain");
  assert.equal(sendFailure(429, 1), "scheduled");
  assert.equal(sendFailure(429, 3), "failed");
  assert.equal(sendFailure(400, 1), "failed");
  assert.equal(
    uniqueThreadLink([
      { ...empty, opportunity_id: "a" },
      { ...empty, opportunity_id: "b" },
    ]),
    null,
  );
  assert.deepEqual(uniqueThreadLink([empty, empty]), empty);
});
test("refresh tokens use authenticated encryption; corruption is rejected", () => {
  process.env.CRM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const cipher = encryptToken("never-print-me");
  assert.ok(!cipher.includes("never-print-me"));
  assert.equal(decryptToken(cipher), "never-print-me");
  const [iv, tag, data] = cipher.split(".");
  assert.throws(() =>
    decryptToken([iv, Buffer.alloc(16).toString("base64url"), data].join(".")),
  );
  delete process.env.CRM_TOKEN_ENCRYPTION_KEY;
});
test("isolated DB persists drafts/templates/tasks and enforces approval, leases, conflicts and RLS", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      `create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table public.profiles(id uuid primary key);insert into auth.users values('${admin}'),('${outsider}');insert into public.profiles values('${admin}'),('${outsider}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function public.is_platform_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;grant usage on schema auth,public to anon,authenticated,service_role;grant execute on function auth.uid(),public.is_platform_admin() to anon,authenticated,service_role;`,
    );
    await db.exec(
      await readFile(
        new URL("../docs/crm/schema-review.sql", import.meta.url),
        "utf8",
      ),
    );
    await db.exec(
      await readFile(
        new URL("../docs/crm/mail-schema-review.sql", import.meta.url),
        "utf8",
      ),
    );
    await db.query(
      "insert into public.crm_mailboxes(id,owner_id,email) values($1,$2,$3)",
      [box, admin, "sender@example.invalid"],
    );
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      admin,
    ]);
    const rpc = async (name, args) => {
      const params = args.map((_, i) => "$" + (i + 1)).join(",");
      return (await db.query(`select * from public.${name}(${params})`, args))
        .rows;
    };
    let m = (await rpc("crm_mail_save_draft", [JSON.stringify(draft)]))[0];
    assert.equal(m.version, 1);
    assert.equal(m.status, "draft");
    await assert.rejects(
      rpc("crm_mail_save_draft", [
        JSON.stringify({ ...draft, subject: "stale" }),
      ]),
      /Conflict/,
    );
    m = (
      await rpc("crm_mail_save_draft", [
        JSON.stringify({ ...draft, version: 1, subject: "更新した件名" }),
      ])
    )[0];
    assert.equal(m.version, 2);
    const tid = "30000000-0000-4000-8000-000000000001";
    const t = {
      id: tid,
      version: 0,
      name: "新規営業",
      folder: "主催者",
      subject: "{{取引先名}}",
      body_html: "<p>本文</p>",
      attachment_ids: [],
      favorite: true,
    };
    assert.equal(
      (await rpc("crm_mail_template_save", [JSON.stringify(t), false]))[0]
        .version,
      1,
    );
    assert.equal(
      (
        await rpc("crm_mail_template_save", [
          JSON.stringify({ ...t, version: 1, name: "編集済み" }),
          false,
        ])
      )[0].name,
      "編集済み",
    );
    const future = new Date(Date.now() + 3600000).toISOString();
    m = (await rpc("crm_mail_command", [id, m.version, "approve", future]))[0];
    assert.equal(m.status, "scheduled");
    await assert.rejects(
      rpc("crm_mail_save_draft", [
        JSON.stringify({ ...draft, version: m.version }),
      ]),
      /Conflict/,
    );
    m = (
      await rpc("crm_mail_command", [
        id,
        m.version,
        "reschedule",
        new Date(Date.now() + 7200000).toISOString(),
      ])
    )[0];
    m = (await rpc("crm_mail_command", [id, m.version, "cancel", null]))[0];
    assert.equal(m.status, "cancelled");
    await assert.rejects(rpc("crm_mail_claim", [5]), /permission denied/);
    await db.exec("set role service_role");
    assert.equal((await rpc("crm_mail_claim", [5])).length, 0);
    await db.exec("set role authenticated");
    m = (await rpc("crm_mail_command", [id, m.version, "edit", null]))[0];
    m = (
      await rpc("crm_mail_command", [
        id,
        m.version,
        "approve",
        new Date().toISOString(),
      ])
    )[0];
    await db.exec("set role service_role");
    const claimed = await rpc("crm_mail_claim", [5]);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].status, "processing");
    assert.equal(
      (await rpc("crm_mail_claim", [5])).length,
      0,
      "second worker cannot claim same message",
    );
    await db.exec("set role authenticated");
    await assert.rejects(
      rpc("crm_mail_command", [id, claimed[0].version, "cancel", null]),
      /Cannot cancel/,
    );
    await db.exec("set role service_role");
    await rpc("crm_mail_finish", [id, "uncertain", null, null, "timeout"]);
    assert.equal(
      (await rpc("crm_mail_claim", [5])).length,
      0,
      "ambiguous result is not retried",
    );
    await rpc("crm_mail_finish", [id, "sent", "gmail-1", "thread-1", null]);
    await rpc("crm_mail_finish", [id, "sent", "gmail-1", "thread-1", null]);
    assert.equal(
      (
        await db.query(
          "select status from public.crm_mail_messages where id=$1",
          [id],
        )
      ).rows[0].status,
      "sent",
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) n from public.crm_tasks where source_mail_id=$1",
            [id],
          )
        ).rows[0].n,
      ),
      1,
    );
    // A reply can be stored and turned into a task repeatedly without duplicates.
    const received = "10000000-0000-4000-8000-000000000002";
    await db.query(
      "insert into public.crm_mail_messages(id,owner_id,connection_id,subject,body_html,body_text,status,needs_reply,gmail_id,gmail_thread_id,internet_message_id,received_at) values($1,$2,$3,'返信','<p>返事</p>','返事','received',true,'gmail-2','thread-1','<reply@example.invalid>',now())",
      [received, admin, box],
    );
    await rpc("crm_mail_generate_tasks", []);
    await rpc("crm_mail_generate_tasks", []);
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) n from public.crm_tasks where source_mail_id=$1",
            [received],
          )
        ).rows[0].n,
      ),
      1,
    );
    // Business task rules are opt-in, configurable, and idempotent across cron invocations.
    await db.exec("reset role");
    const accountId=(await db.query("insert into public.crm_accounts(name) values('Rule test account') returning id")).rows[0].id;
    const eventId=(await db.query("insert into public.crm_opportunities(account_id,title,stage,event_date) values($1,'Recurring event','confirmed',current_date-335) returning id",[accountId])).rows[0].id;
    await db.query("insert into public.crm_contracts(contract_no,opportunity_id,account_id,status,billing_mode) values('SIGNED-TEST',$1,$2,'signed','parent')",[eventId,accountId]);
    const candidateId=(await db.query("insert into public.crm_opportunities(account_id,title) values($1,'Waiting event') returning id",[accountId])).rows[0].id;
    const vendorId=(await db.query("insert into public.crm_vendors(name) values('Rule vendor') returning id")).rows[0].id;
    await db.query("insert into public.crm_proposals(opportunity_id,vendor_id,response_due) values($1,$2,current_date-2)",[candidateId,vendorId]);
    await db.exec("set role authenticated");
    await rpc('crm_mail_settings_save',[JSON.stringify({sender_name:'Test',signature_html:'',followup_enabled:false,followup_days:5,reply_task_enabled:true,rules:Object.fromEntries(['vendor_wait','proposal_ready','invoice_create','payment_overdue','event_thanks','next_event'].map(k=>[k,{enabled:true,days:k==='next_event'?60:0}]))})]);
    await db.exec('set role service_role');
    await rpc('crm_mail_generate_business_tasks',[]);await rpc('crm_mail_generate_business_tasks',[]);
    const generated=(await db.query("select dedupe_key from public.crm_tasks where dedupe_key not like 'reply:%' and dedupe_key not like 'mail-failure:%'")).rows;
    for(const prefix of ['vendor-wait:','invoice-create:','event-thanks:','next-event:'])assert.equal(generated.filter(t=>t.dedupe_key.startsWith(prefix)).length,1,prefix);
    // Expired processing leases are isolated and create a single warning task.
    const crashed='10000000-0000-4000-8000-000000000003';
    await db.query("insert into public.crm_mail_messages(id,owner_id,status,internet_message_id,lease_until) values($1,$2,'processing','<crash@example.invalid>',now()-interval '1 minute')",[crashed,admin]);
    await rpc('crm_mail_claim',[1]);await rpc('crm_mail_claim',[1]);
    assert.equal((await db.query('select status from public.crm_mail_messages where id=$1',[crashed])).rows[0].status,'uncertain');
    assert.equal(Number((await db.query('select count(*) n from public.crm_tasks where source_mail_id=$1',[crashed])).rows[0].n),1);
    // Read and mutation boundaries also reject a logged-in non-admin, not just anonymous traffic.
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      outsider,
    ]);
    assert.equal(
      (await db.query("select id from public.crm_mail_messages")).rows.length,
      0,
    );
    assert.equal(
      (await db.query("select id from public.crm_mail_templates")).rows.length,
      0,
    );
    await assert.rejects(
      rpc("crm_mail_save_draft", [JSON.stringify({ ...draft, id: received })]),
      /Forbidden/,
    );
    await assert.rejects(
      rpc("crm_mail_template_save", [JSON.stringify(t), false]),
      /Forbidden/,
    );
    await assert.rejects(
      db.query("select * from public.crm_mail_secrets"),
      /permission denied/,
    );
    await db.exec("set role anon");
    await assert.rejects(
      db.query("select * from public.crm_mail_messages"),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});
