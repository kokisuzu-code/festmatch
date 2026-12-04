import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  availableSlots,
  stableEventId,
  invoiceAmounts,
} from "../src/lib/crm-operations/availability.ts";
import {
  receivedFileMetadata,
  findMimePart,
} from "../src/lib/crm-operations/attachments.ts";
const admin = "00000000-0000-4000-8000-000000000001",
  outsider = "00000000-0000-4000-8000-000000000002",
  box = "10000000-0000-4000-8000-000000000001";
export async function fixture() {
  const db = new PGlite();
  await db.exec(
    `create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table public.profiles(id uuid primary key);insert into auth.users values('${admin}'),('${outsider}');insert into public.profiles values('${admin}'),('${outsider}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function public.is_platform_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;grant usage on schema auth,public to anon,authenticated,service_role;grant execute on function auth.uid(),public.is_platform_admin() to anon,authenticated,service_role;`,
  );
  for (const f of [
    "schema-review.sql",
    "mail-schema-review.sql",
    "operations-schema-review.sql",
  ])
    await db.exec(
      await readFile(new URL("../docs/crm/" + f, import.meta.url), "utf8"),
    );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    admin,
  ]);
  await db.exec(
    `insert into public.crm_mailboxes(id,owner_id,email) values('${box}','${admin}','festmatch@example.invalid');`,
  );
  return db;
}
test("JST slots exclude work hours, busy intervals, buffers and invalid dates", () => {
  const s = {
    windows: [{ day: 1, start: "19:30", end: "20:30" }],
    durations: [15, 30, 60],
    buffer_minutes: 15,
    lead_hours: 24,
    horizon_days: 60,
  };
  const now = new Date("2026-12-04T00:00:00Z");
  const slots = availableSlots(s, "2026-12-07", 30, [], now);
  assert.deepEqual(slots, [
    "2026-12-07T10:30:00.000Z",
    "2026-12-07T10:45:00.000Z",
    "2026-12-07T11:00:00.000Z",
  ]);
  assert.equal(
    availableSlots(
      s,
      "2026-12-07",
      30,
      [{ start: "2026-12-07T10:50:00Z", end: "2026-12-07T11:00:00Z" }],
      now,
    ).length,
    0,
  );
  assert.deepEqual(availableSlots(s, "2026-02-30", 30, [], now), []);
  assert.equal(stableEventId(admin), stableEventId(admin));
});
test("billing uses confirmed line items and integer tax, not an assumed commission", () => {
  assert.deepEqual(
    invoiceAmounts([{ quantity: 3, unit_yen: 33000, tax_bps: 1000 }]),
    { net: 99000, tax: 9900, total: 108900 },
  );
  assert.throws(() =>
    invoiceAmounts([{ quantity: 0, unit_yen: 10, tax_bps: 1000 }]),
  );
});
test("nested received attachments keep safe filenames and require matching MIME parts", () => {
  const p = {
    parts: [
      {
        partId: "1",
        filename: "../bad\n.pdf",
        mimeType: "application/pdf",
        body: { size: 20, attachmentId: "google-id" },
      },
      {
        parts: [
          { partId: "2.1", filename: "画像.jpg", body: { data: "test" } },
        ],
      },
    ],
  };
  const a = receivedFileMetadata(p);
  assert.equal(a.length, 2);
  assert.ok(!a[0].name.includes("/"));
  assert.equal(findMimePart(p, "2.1").filename, "画像.jpg");
  assert.equal(findMimePart(p, "missing"), undefined);
});
test("operations SQL loads with isolated ownership and exact dashboard counts", async () => {
  const db = await fixture();
  try {
    await db.exec("set role authenticated");
    let r = await db.query("select public.crm_sales_metrics() data");
    assert.equal(r.rows[0].data.monthly_revenue, 0);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      outsider,
    ]);
    assert.equal(
      (await db.query("select * from public.crm_calendar_settings")).rows
        .length,
      0,
    );
    await assert.rejects(
      db.query("select public.crm_sales_metrics()"),
      /Forbidden/,
    );
    await assert.rejects(
      db.query("select public.crm_booking_claim()"),
      /permission denied/,
    );
    await db.exec("set role anon");
    await assert.rejects(
      db.query("select * from public.crm_activity_stream"),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});

test("booking transaction blocks competing reservations, keeps old slots on change, and deduplicates notifications", async () => {
  const db = await fixture();
  try {
    const windows = Array.from({ length: 7 }, (_, day) => ({
      day,
      start: "09:00",
      end: "22:00",
    }));
    const s = (
      await db.query(
        `insert into public.crm_calendar_settings(owner_id,connection_id,enabled,windows,lead_hours) values($1,$2,true,$3,1) returning *`,
        [admin, box, JSON.stringify(windows)],
      )
    ).rows[0];
    const future = new Date(Date.now() + 3 * 86400000);
    future.setUTCHours(1, 0, 0, 0);
    const start = future.toISOString(),
      next = new Date(future.getTime() + 3 * 3600000).toISOString();
    const bId = "30000000-0000-4000-8000-000000000001";
    const payload = {
      id: bId,
      slug: s.slug,
      minutes: 30,
      starts_at: start,
      organization: "サンプル主催者",
      contact_name: "担当者",
      email: "organizer@example.invalid",
      notes: "test",
      manage_hash: "secret-hash",
      manage_cipher: "encrypted",
    };
    await db.exec("set role service_role");
    const book = async (p) =>
      (
        await db.query("select * from public.crm_booking_reserve($1)", [
          JSON.stringify(p),
        ])
      ).rows[0];
    const b = await book(payload);
    assert.equal(b.status, "pending");
    assert.equal((await book(payload)).id, bId);
    await assert.rejects(
      book({
        ...payload,
        id: "30000000-0000-4000-8000-000000000002",
        manage_hash: "other",
      }),
      /Slot already taken/,
    );
    const claimed = (await db.query("select * from public.crm_booking_claim()"))
      .rows;
    assert.equal(claimed.length, 1);
    assert.equal(
      (await db.query("select * from public.crm_booking_claim()")).rows.length,
      0,
    );
    await db.query("select public.crm_booking_finish($1,1,null)", [bId]);
    await db.query("select public.crm_booking_finish($1,1,null)", [bId]);
    assert.equal(
      (await db.query("select * from public.crm_booking_notices")).rows.length,
      2,
    );
    const n = (
      await db.query(
        "select * from public.crm_booking_notices where kind='confirm'",
      )
    ).rows[0];
    await db.query("select public.crm_booking_notice_draft($1,$2,$3,$4)", [
      n.id,
      "予約完了",
      "<p>予約内容</p>",
      "予約内容",
    ]);
    await db.query("select public.crm_booking_notice_draft($1,$2,$3,$4)", [
      n.id,
      "予約完了",
      "<p>予約内容</p>",
      "予約内容",
    ]);
    assert.equal(
      (await db.query("select * from public.crm_mail_messages")).rows.length,
      1,
    );
    assert.equal(
      (await db.query("select status from public.crm_mail_messages")).rows[0]
        .status,
      "draft",
      "transactional mail still needs approval",
    );
    let changed = (
      await db.query("select * from public.crm_booking_change($1,1,$2)", [
        "secret-hash",
        next,
      ])
    ).rows[0];
    assert.equal(changed.revision, 2);
    assert.equal(
      (
        await db.query(
          "select count(*) n from public.crm_booking_notices where not superseded",
        )
      ).rows[0].n,
      0,
      "old unsaved notices cannot starve the current notification queue",
    );
    assert.ok(changed.old_blocked_from);
    assert.equal(
      (await db.query("select status from public.crm_mail_messages")).rows[0]
        .status,
      "cancelled",
    );
    await assert.rejects(
      book({
        ...payload,
        id: "30000000-0000-4000-8000-000000000003",
        manage_hash: "third",
      }),
      /Slot already taken/,
    );
    await db.query("select * from public.crm_booking_claim()");
    await db.query("select public.crm_booking_finish($1,2,null)", [bId]);
    changed = (
      await db.query("select * from public.crm_booking_change($1,2,null)", [
        "secret-hash",
      ])
    ).rows[0];
    assert.equal(changed.status, "cancelled");
    await db.query("select * from public.crm_booking_claim()");
    await db.query("select public.crm_booking_finish($1,3,null)", [bId]);
    assert.equal(
      (
        await book({
          ...payload,
          id: "30000000-0000-4000-8000-000000000004",
          starts_at: next,
          manage_hash: "fourth",
        })
      ).status,
      "pending",
    );
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      outsider,
    ]);
    assert.equal(
      (await db.query("select * from public.crm_bookings")).rows.length,
      0,
    );
    await assert.rejects(
      db.query("select public.crm_booking_change($1,1,null)", ["secret-hash"]),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});

test("individual outreach is atomic/idempotent and response tokens can update only one proposal", async () => {
  const db = await fixture();
  try {
    const account = (
      await db.query(
        "insert into public.crm_accounts(name) values('主催者') returning id",
      )
    ).rows[0].id;
    const deal = (
      await db.query(
        "insert into public.crm_opportunities(account_id,title) values($1,'イベント') returning id",
        [account],
      )
    ).rows[0].id;
    const vendors = (
      await db.query(
        "insert into public.crm_vendors(name,email) values('A','a@example.invalid'),('B','b@example.invalid') returning id,email",
      )
    ).rows;
    await db.exec("set role authenticated");
    const batch = "40000000-0000-4000-8000-000000000001";
    const expires = new Date(Date.now() + 86400000).toISOString(),
      due = expires.slice(0, 10);
    const rows = vendors.map((v, n) => ({
      id: `50000000-0000-4000-8000-00000000000${n + 1}`,
      vendor_id: v.id,
      due,
      hash: "vendor-secret-" + n,
      expires,
      draft: {
        id: `60000000-0000-4000-8000-00000000000${n + 1}`,
        version: 0,
        connection_id: box,
        account_id: account,
        opportunity_id: deal,
        vendor_id: v.id,
        proposal_id: null,
        to_addresses: [v.email],
        cc_addresses: [],
        bcc_addresses: [],
        subject: "出店確認",
        body_html: "<p>個別打診</p>",
        body_text: "個別打診",
        attachment_ids: [],
        reply_to_id: null,
      },
    }));
    const rpc = () =>
      db.query("select * from public.crm_outreach_create($1,$2,$3)", [
        batch,
        deal,
        JSON.stringify(rows),
      ]);
    assert.equal((await rpc()).rows.length, 2);
    assert.equal((await rpc()).rows.length, 2);
    const messages = (await db.query("select * from public.crm_mail_messages"))
      .rows;
    assert.equal(messages.length, 2);
    for (const m of messages) {
      assert.equal(m.to_addresses.length, 1);
      assert.equal(m.cc_addresses.length, 0);
      assert.equal(m.status, "draft");
    }
    await db.exec("set role service_role");
    await db.query("select public.crm_vendor_answer($1,$2,$3,$4)", [
      "vendor-secret-0",
      "conditional",
      "電源が必要",
      "よろしくお願いします",
    ]);
    const ps = (
      await db.query("select * from public.crm_proposals order by vendor_id")
    ).rows;
    assert.equal(ps.filter((p) => p.vendor_response === "on_hold").length, 1);
    assert.equal(
      ps.filter((p) => p.vendor_response === "unconfirmed").length,
      1,
    );
    await assert.rejects(
      db.query("select public.crm_vendor_answer($1,$2,$3,$4)", [
        "vendor-secret-0",
        "available",
        "",
        "",
      ]),
      /Already answered/,
    );
    await db.query(
      "update public.crm_vendor_invitations set expires_at=now()-interval '1 second' where token_hash='vendor-secret-1'",
    );
    await assert.rejects(
      db.query("select public.crm_vendor_answer($1,$2,$3,$4)", [
        "vendor-secret-1",
        "available",
        "",
        "",
      ]),
      /Invalid answer/,
    );
    await db.exec("set role anon");
    await assert.rejects(
      db.query("select * from public.crm_vendor_invitations"),
      /permission denied/,
    );
    await assert.rejects(
      db.query("select public.crm_vendor_answer($1,$2,$3,$4)", [
        "vendor-secret-1",
        "available",
        "",
        "",
      ]),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});

test("document finalization checks immutable billing snapshot and cannot be performed by outsiders", async () => {
  const db = await fixture();
  try {
    const a = (
      await db.query(
        "insert into public.crm_accounts(name) values('主催者') returning id",
      )
    ).rows[0].id;
    const d = (
      await db.query(
        "insert into public.crm_opportunities(account_id,title) values($1,'イベント') returning id",
        [a],
      )
    ).rows[0].id;
    const c = (
      await db.query(
        "insert into public.crm_contracts(contract_no,account_id,opportunity_id,billing_mode) values('C-1',$1,$2,'parent') returning id",
        [a, d],
      )
    ).rows[0].id;
    const i = (
      await db.query(
        "insert into public.crm_invoices(invoice_no,contract_id,billing_party,billing_email,service_code,obligation_key,net_yen,tax_yen,due_date,payment_method) values('I-1',$1,'主催者','a@example.invalid','仲介料','test',1000,100,'2027-01-31','bank') returning id",
        [c],
      )
    ).rows[0].id;
    const snap = {
      title: "請求書",
      filename: "請求書.pdf",
      invoice: {
        draft: false,
        net: 1000,
        tax: 100,
        recipient: "主催者",
        due: "2027-01-31",
        issued: "2026-12-04",
      },
    };
    const doc = (
      await db.query(
        "insert into public.crm_documents(owner_id,kind,opportunity_id,invoice_id,snapshot,fingerprint) values($1,'invoice',$2,$3,$4,'fingerprint') returning id",
        [admin, d, i, JSON.stringify(snap)],
      )
    ).rows[0].id;
    await db.exec("set role authenticated");
    await db.query("select public.crm_document_finish($1,1000)", [doc]);
    await db.query("select public.crm_document_finish($1,1000)", [doc]);
    assert.equal(
      (await db.query("select * from public.crm_mail_attachments")).rows.length,
      1,
    );
    assert.equal(
      (await db.query("select status from public.crm_invoices")).rows[0].status,
      "issued",
    );
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
      outsider,
    ]);
    await assert.rejects(
      db.query("select public.crm_document_finish($1,1000)", [doc]),
      /Forbidden/,
    );
  } finally {
    await db.close();
  }
});

test("AI rejects incomplete, malformed and invented vendor results; JSON bodies are bounded without Content-Length", async () => {
  const { build } = await import("esbuild");
  const b = await build({
    entryPoints: ["src/lib/crm-operations/boundaries.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
  });
  const { readBoundedJson, validateAiResponse } = await import(
    "data:text/javascript;base64," +
      Buffer.from(b.outputFiles[0].text).toString("base64")
  );
  const valid = {
    status: "completed",
    output: [
      {
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              title: "確認案",
              body: "出店条件を確認します。",
              summary: "要確認",
              actions: ["条件確認"],
              vendor_ids: [admin],
            }),
          },
        ],
      },
    ],
  };
  assert.equal(validateAiResponse(valid, [admin]).vendor_ids[0], admin);
  assert.throws(() => validateAiResponse(valid, []), /候補/);
  assert.throws(
    () => validateAiResponse({ ...valid, status: "incomplete" }, [admin]),
    /完了/,
  );
  assert.throws(() =>
    validateAiResponse(
      {
        status: "completed",
        output: [{ content: [{ type: "refusal", text: "no" }] }],
      },
      [],
    ),
  );
  assert.deepEqual(
    await readBoundedJson(
      new Request("https://example.invalid", {
        method: "POST",
        body: '{"ok":true}',
      }),
      30,
    ),
    { ok: true },
  );
  await assert.rejects(
    readBoundedJson(
      new Request("https://example.invalid", {
        method: "POST",
        body: "x".repeat(100),
      }),
      30,
    ),
    /長すぎ/,
  );
});

test("new cron bypasses interactive login and independently rejects unauthenticated requests", async () => {
  const { build } = await import("esbuild");
  const bundle = async (entry) => {
    const b = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      platform: "node",
      format: "esm",
      packages: "external",
      plugins: [
        {
          name: "isolate-services",
          setup(b) {
            b.onResolve(
              { filter: /^(next\/server|@supabase\/ssr|@\/lib\/)/ },
              (a) => ({ path: a.path, namespace: "fixture" }),
            );
            b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({
              contents:
                a.path === "next/server"
                  ? "export const NextResponse={next(){return new Response('next')},json:Response.json,redirect(){throw Error('Unexpected login redirect')}};"
                  : a.path.includes("/crypto")
                    ? "export function validSecret(a,b){return a===b}"
                    : "export function createServerClient(){throw Error('Unexpected cookie authentication')} export function createAdminClient(){throw Error('Unexpected DB access')} export function getSupabaseUrl(){throw Error('Unexpected DB access')} export function getSupabasePublishableKey(){throw Error('Unexpected DB access')} export async function runMailWorker(){throw Error('Unexpected provider call')} export async function syncMailbox(){throw Error('Unexpected provider call')} export async function runCalendarWorker(){throw Error('Unexpected provider call')}",
              loader: "js",
            }));
          },
        },
      ],
    });
    return import(
      "data:text/javascript;base64," +
        Buffer.from(b.outputFiles[0].text).toString("base64")
    );
  };
  const { proxy } = await bundle("src/proxy.ts");
  assert.equal(
    await (await proxy({ nextUrl: { pathname: "/api/cron/crm-mail" } })).text(),
    "next",
  );
  const { GET } = await bundle("src/app/api/cron/crm-mail/route.ts");
  const response = await GET(
    new Request("https://example.invalid/api/cron/crm-mail"),
  );
  assert.equal(response.status, 401);
});
