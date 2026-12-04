// Local-only integration harness. Uses the production components + SQL RPCs with fake transport.
// Never mounted in Next.js routes or deployed. All recipients use example.invalid.
import http from "node:http";
import { operationsSandbox } from "../crm-operations-sandbox/server.mjs";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import {
  cleanHtml,
  plainText,
  draftSchema,
  templateSchema,
  renderContent,
  validateSend,
} from "../../src/lib/crm-mail/content.ts";
import { initialTemplates } from "../../src/lib/crm-mail/templates.ts";
const admin = "00000000-0000-4000-8000-000000000001",
  box = "20000000-0000-4000-8000-000000000001";
const db = new PGlite();
await db.exec(
  `create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table public.profiles(id uuid primary key);insert into auth.users values('${admin}');insert into public.profiles values('${admin}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function public.is_platform_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;grant usage on schema auth,public to anon,authenticated,service_role;grant execute on function auth.uid(),public.is_platform_admin() to anon,authenticated,service_role;`,
);
await db.exec(await readFile("docs/crm/schema-review.sql", "utf8"));
await db.exec(await readFile("docs/crm/mail-schema-review.sql", "utf8"));
await db.query(
  "insert into public.crm_mailboxes(id,owner_id,email) values($1,$2,$3)",
  [box, admin, "festmatch@example.invalid"],
);
await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
await db.exec("set role authenticated");
const account = (
  await db.query(
    "insert into public.crm_accounts(name,contact_name,email) values('サンプル少年スポーツクラブ','サンプル担当者','organizer@example.invalid') returning *",
  )
).rows[0];
const deal = (
  await db.query(
    "insert into public.crm_opportunities(account_id,title,event_date,venue,expected_units,booth_fee_yen) values($1,'春のスポーツ交流会','2027-03-21','サンプル運動公園',3,33000) returning *",
    [account.id],
  )
).rows[0];
const vendor = (
  await db.query(
    "insert into public.crm_vendors(name,category,contact_name,email) values('サンプルキッチン','丼・ごはん','出店担当者','vendor@example.invalid') returning *",
  )
).rows[0];
const proposal = (
  await db.query(
    "insert into public.crm_proposals(opportunity_id,vendor_id,response_due) values($1,$2,'2026-12-15') returning *",
    [deal.id, vendor.id],
  )
).rows[0];
async function rpc(name, ...args) {
  return (
    await db.query(
      `select * from public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")})`,
      args,
    )
  ).rows[0];
}
await rpc(
  "crm_mail_settings_save",
  JSON.stringify({
    sender_name: "FestMatch担当",
    signature_html: "<p>FestMatch<br>営業担当</p>",
    followup_enabled: true,
    followup_days: 5,
    reply_task_enabled: true,
    rules: {},
  }),
);
for (const [folder, name, subject, text] of initialTemplates)
  await rpc(
    "crm_mail_template_save",
    JSON.stringify({
      id: randomUUID(),
      version: 0,
      folder,
      name,
      subject,
      body_html: "<p>" + text.replace(/\n/g, "<br>") + "</p>",
      attachment_ids: [],
      favorite: false,
    }),
    false,
  );
const operations = await operationsSandbox(
  db,
  admin,
  box,
  account,
  deal,
  vendor,
  rpc,
);
const compiled = await build({
  entryPoints: ["scripts/crm-mail-sandbox/client.tsx"],
  bundle: true,
  write: false,
  jsx: "automatic",
  format: "iife",
  platform: "browser",
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [
    {
      name: "sandbox-only-adapters",
      setup(b) {
        b.onResolve({ filter: /^next\/(navigation|link)$/ }, (args) => ({
          path: args.path,
          namespace: "shim",
        }));
        b.onLoad({ filter: /.*/, namespace: "shim" }, (args) => ({
          contents: args.path.endsWith("navigation")
            ? "export function useRouter(){return {refresh(){window.dispatchEvent(new Event('crm-refresh'))},push(url){location.href=url}}}"
            : "import React from 'react';export default function Link(props){return React.createElement('a',props)}",
          loader: "js",
          resolveDir: process.cwd(),
        }));
        b.onResolve({ filter: /^\.\/actions$/ }, (args) =>
          args.importer.endsWith("/mail/workspace.tsx")
            ? { path: new URL("./actions.ts", import.meta.url).pathname }
            : null,
        );
      },
    },
  ],
});
const js = compiled.outputFiles[0].text;
const css =
  (await readFile("src/app/admin/crm/crm.css", "utf8")) +
  "\n" +
  (await readFile("src/app/admin/crm/mail/mail.css", "utf8"));
const html =
  '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FestMatch 営業活動・隔離DB検証</title><style>body{margin:0}' +
  css +
  '</style><div id="root"></div><script src="/app.js"></script></html>';
const rows = async (t) => (await db.query("select * from public." + t)).rows;
async function state(view) {
  return {
    userId: admin,
    initialView: view ?? "home",
    context: {
      account_id: account.id,
      opportunity_id: deal.id,
      vendor_id: null,
      proposal_id: null,
    },
    mails: (await rows("crm_mail_messages")).map((m) => ({
      ...m,
      body_html: cleanHtml(m.body_html),
    })),
    templates: await rows("crm_mail_templates"),
    tasks: await rows("crm_tasks"),
    mailboxes: await rows("crm_mailboxes"),
    settings: (await rows("crm_mail_settings"))[0],
    attachments: [],
    accounts: [account],
    vendors: [vendor],
    deals: [deal],
    proposals: [proposal],
    setup: { oauth: false, send: true, jobs: true },
  };
}
async function dispatch(name, args) {
  if (name === "saveDraft") {
    const p = draftSchema.parse(args[0]);
    return await rpc(
      "crm_mail_save_draft",
      JSON.stringify({
        ...p,
        body_html: cleanHtml(p.body_html),
        body_text: plainText(p.body_html),
      }),
    );
  }
  if (name === "saveTemplate") {
    const p = templateSchema.parse(args[0]);
    return await rpc(
      "crm_mail_template_save",
      JSON.stringify({ ...p, body_html: cleanHtml(p.body_html) }),
      args[1] ?? false,
    );
  }
  if (name === "previewTemplate") {
    const l = args[2];
    const a = l.account_id === account.id ? account : null;
    const v = l.vendor_id === vendor.id ? vendor : null;
    const d = l.opportunity_id === deal.id ? deal : null;
    return renderContent(args[0], args[1], {
      取引先名: a?.name,
      取引先責任者名: v?.contact_name ?? a?.contact_name,
      ベンダー名: v?.name,
      ベンダーID: v?.vendor_number.toString(),
      商談名: d?.title,
      イベント名: d?.title,
      開催日: d?.event_date?.toISOString().slice(0, 10),
      開催場所: d?.venue,
      出店料: d ? "33,000円" : undefined,
      出店台数: d ? "3" : undefined,
      営業担当者名: "FestMatch担当",
      署名: "FestMatch 営業担当",
    });
  }
  if (name === "mailCommand") {
    if (["approve", "reschedule"].includes(args[2]))
      validateSend(
        (
          await db.query("select * from public.crm_mail_messages where id=$1", [
            args[0],
          ])
        ).rows[0],
      );
    return await rpc("crm_mail_command", ...args);
  }
  if (name === "linkMail")
    return await rpc(
      "crm_mail_link",
      args[0],
      args[1],
      JSON.stringify(args[2]),
    );
  if (name === "saveTask")
    return await rpc("crm_task_save", JSON.stringify(args[0]));
  if (name === "saveSettings")
    return await rpc("crm_mail_settings_save", JSON.stringify(args[0]));
  if (name === "seedTemplates") return null;
  throw Error("Unsupported sandbox action");
}
let queue = Promise.resolve();
function serial(fn) {
  const p = queue.then(fn);
  queue = p.catch(() => {});
  return p;
}
setInterval(
  () =>
    void serial(async () => {
      await db.exec("set role service_role");
      try {
        const due = (await db.query("select * from public.crm_mail_claim(5)"))
          .rows;
        for (const m of due)
          await rpc(
            "crm_mail_finish",
            m.id,
            "sent",
            "simulated-" + m.id,
            "simulated-thread-" + m.id,
            null,
          );
        await rpc("crm_mail_generate_tasks");
        await rpc("crm_mail_generate_business_tasks");
      } finally {
        await db.exec("set role authenticated");
      }
    }),
  3000,
);
http
  .createServer((req, res) => {
    void serial(async () => {
      const path = new URL(req.url, "http://127.0.0.1:4173").pathname;
      res.setHeader("Cache-Control", "no-store");
      if (await operations.handle(req, res, path)) return;
      if (path === "/app.js") {
        res.setHeader("Content-Type", "text/javascript");
        return res.end(js);
      }
      if (path === "/state") {
        res.setHeader("Content-Type", "application/json");
        return res.end(
          JSON.stringify(
            await state(
              new URL(req.url, "http://127.0.0.1:4173").searchParams.get(
                "view",
              ),
            ),
          ),
        );
      }
      if (path === "/api" && req.method === "POST") {
        if (req.headers.origin !== "http://127.0.0.1:4173") {
          res.writeHead(403);
          return res.end();
        }
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 1000000) throw Error("Too large");
        }
        try {
          const { name, args } = JSON.parse(body);
          const data = await dispatch(name, args);
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: true, data }));
        } catch (e) {
          res.end(JSON.stringify({ ok: false, message: e.message }));
        }
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(html);
    }).catch(() => {
      res.writeHead(500);
      res.end("Sandbox error");
    });
  })
  .listen(4173, "127.0.0.1", () =>
    console.log(
      "Isolated SQL/UI preview: http://127.0.0.1:4173 — fake transport only",
    ),
  );
