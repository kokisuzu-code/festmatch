// Local QA adapter: real UI + SQL, never deployed as a route. No external providers.
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import {
  vendorDetailsSchema,
  calendarSettingsSchema,
} from "../../src/lib/crm-operations/model.ts";
import { invoiceAmounts } from "../../src/lib/crm-operations/availability.ts";
export async function operationsSandbox(
  db,
  admin,
  box,
  account,
  deal,
  vendor,
  rpc,
) {
  await db.exec("reset role");
  await db.exec(
    await readFile("docs/crm/operations-schema-review.sql", "utf8"),
  );
  const vendor2 = (
    await db.query(
      "insert into crm_vendors(name,category,email) values('サンプルクレープ','スイーツ','crepe@example.invalid') returning *",
    )
  ).rows[0];
  await db.query(
    "insert into crm_vendor_details(vendor_id,areas,genres,menu,conditions,experience) values($1,ARRAY['神奈川県'],ARRAY['丼・ごはん'],'からあげ丼・おにぎり','電源100V','少年スポーツ大会'),($2,ARRAY['神奈川県'],ARRAY['スイーツ'],'クレープ','電源100V','ダンス発表会')",
    [vendor.id, vendor2.id],
  );
  await db.query(
    "insert into crm_calendar_settings(owner_id,connection_id) values($1,$2)",
    [admin, box],
  );
  await db.query(
    "insert into crm_tasks(owner_id,title,account_id,opportunity_id,due_at,priority) values($1,'今夜：出店条件を確認',$2,$3,current_date,'high')",
    [admin, account.id, deal.id],
  );
  await db.query(
    "insert into crm_activities(opportunity_id,actor_id,kind,body) values($1,$2,'note','日中の電話対応は不要。夜間のオンライン商談を希望。')",
    [deal.id, admin],
  );
  await db.exec("set role authenticated");
  const files = new Map();
  const names = [
    "getTimeline",
    "getWorkItems",
    "saveVendorDetails",
    "saveCalendarSettings",
    "retryCalendarBooking",
    "linkBooking",
    "createOutreach",
    "revokeInvitation",
    "recordRevenue",
    "createInvoice",
    "createContract",
    "saveIssuer",
    "prepareDocument",
    "shareDocument",
    "revokeDocumentShare",
    "draftDocumentMail",
    "prepareAi",
    "generateAi",
    "aiToDraft",
    "addActivity",
  ];
  const bridge = names
    .map(
      (n) =>
        `export const ${n}=(...args)=>fetch('/operations-api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'${n}',args})}).then(r=>r.json());`,
    )
    .join("\n");
  const bundle = await build({
    entryPoints: ["scripts/crm-operations-sandbox/client.tsx"],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    loader: { ".png": "dataurl" },
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [
      {
        name: "qa-adapters",
        setup(b) {
          b.onResolve({ filter: /^next\/(navigation|link|image)$/ }, (a) => ({
            path: a.path,
            namespace: "next",
          }));
          b.onLoad({ filter: /.*/, namespace: "next" }, (a) => ({
            contents: a.path.endsWith("image")
              ? "import React from 'react';export default function Image({unoptimized,...p}){return React.createElement('img',p)}"
              : a.path.endsWith("navigation")
                ? "export function useRouter(){return {refresh(){window.dispatchEvent(new Event('crm-refresh'))},push(url){location.href=url}}}"
                : "import React from 'react';export default function Link(p){return React.createElement('a',p)}",
            loader: "js",
            resolveDir: process.cwd(),
          }));
          b.onResolve({ filter: /^\.\.?\/(actions|documents|ai)$/ }, (a) =>
            a.importer.endsWith("/operations/workspace.tsx")
              ? { path: "bridge", namespace: "qa" }
              : null,
          );
          b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
            contents: bridge,
            loader: "js",
          }));
        },
      },
    ],
  });
  const css = (
    await Promise.all(
      [
        "src/app/admin/crm/crm.css",
        "src/app/admin/crm/mail/mail.css",
        "src/app/admin/crm/operations/operations.css",
      ].map((f) => readFile(f, "utf8")),
    )
  ).join("\n");
  const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FestMatch 営業業務・隔離検証</title><style>body{margin:0}${css}</style><div id="root"></div><script src="/operations.js"></script></html>`;
  const rows = async (t) => (await db.query("select * from public." + t)).rows;
  async function state(view) {
    return {
      userId: admin,
      initialView: view || "home",
      initialDeal: deal.id,
      initialAccount: "",
      initialVendor: "",
      initialMail: "",
      metrics: (await rpc("crm_sales_metrics")).crm_sales_metrics,
      accounts: await rows("crm_accounts"),
      deals: await rows("crm_opportunities"),
      vendors: await rows("crm_vendors"),
      details: await rows("crm_vendor_details"),
      proposals: await rows("crm_proposals"),
      contracts: await rows("crm_contracts"),
      invoices: await rows("crm_invoices"),
      templates: await rows("crm_mail_templates"),
      mailboxes: await rows("crm_mailboxes"),
      calendar: (await rows("crm_calendar_settings"))[0],
      bookings: await rows("crm_bookings"),
      documents: await rows("crm_documents"),
      issuer: (await rows("crm_document_settings"))[0]?.issuer ?? null,
      invitations: await rows("crm_vendor_invitations"),
      photos: [],
      publicOrigin: "http://127.0.0.1:4173",
      aiEnabled: false,
    };
  }
  async function asService(fn) {
    await db.exec("set role service_role");
    try {
      return await fn();
    } finally {
      await db.exec("set role authenticated");
    }
  }
  async function dispatch(name, args) {
    const p = args[0];
    if (name === "getWorkItems")
      return {
        items: (
          await db.query(
            "select * from crm_work_items where metric=$1 order by at limit 50 offset $2",
            [p, (args[1] || 0) * 50],
          )
        ).rows,
        more: false,
      };
    if (name === "getTimeline") {
      const filters = [],
        vals = [];
      for (const k of [
        "account_id",
        "vendor_id",
        "opportunity_id",
        "proposal_id",
      ])
        if (p[k]) {
          vals.push(p[k]);
          filters.push(k + "=$" + vals.length);
        }
      if (p.kind !== "all") {
        vals.push(p.kind);
        filters.push("kind=$" + vals.length);
      }
      return {
        items: (
          await db.query(
            "select * from crm_activity_stream" +
              (filters.length ? " where " + filters.join(" and ") : "") +
              " order by at desc limit 50",
            vals,
          )
        ).rows,
        more: false,
      };
    }
    if (name === "saveVendorDetails") {
      const x = vendorDetailsSchema.parse(p);
      return asService(async () => {
        const keys = Object.keys(x);
        await db.query(
          `insert into crm_vendor_details(${keys.join(",")}) values(${keys.map((_, i) => "$" + (i + 1)).join(",")}) on conflict(vendor_id) do update set ${keys
            .filter((k) => k !== "vendor_id")
            .map((k) => k + "=excluded." + k)
            .join(",")}`,
          Object.values(x),
        );
        return null;
      });
    }
    if (name === "saveCalendarSettings") {
      const x = calendarSettingsSchema.parse(p);
      return asService(async () => {
        const keys = Object.keys(x).filter((k) => k !== "version");
        return (
          await db.query(
            `update crm_calendar_settings set ${keys.map((k, i) => k + "=$" + (i + 1)).join(",")},version=version+1 where owner_id=$${keys.length + 1} and version=$${keys.length + 2} returning *`,
            [
              ...keys.map((k) =>
                k === "windows" ? JSON.stringify(x[k]) : x[k],
              ),
              admin,
              x.version,
            ],
          )
        ).rows[0];
      });
    }
    if (name === "recordRevenue")
      return asService(() =>
        db.query(
          "insert into crm_revenue_entries(id,actor_id,opportunity_id,amount_yen,recognized_on,memo) values($1,$2,$3,$4,$5,$6) on conflict(id) do nothing",
          [
            p.id,
            admin,
            p.opportunity_id,
            p.amount_yen,
            p.recognized_on,
            p.memo,
          ],
        ),
      );
    if (name === "createContract")
      return asService(
        async () =>
          (
            await db.query(
              "insert into crm_contracts(contract_no,account_id,opportunity_id,billing_mode) values($1,$2,$3,'parent') returning id",
              ["QA-" + randomUUID(), account.id, p],
            )
          ).rows[0],
      );
    if (name === "createInvoice") {
      const a = invoiceAmounts(p.lines);
      return asService(async () => {
        await db.query(
          "insert into crm_invoices(id,invoice_no,contract_id,billing_party,billing_email,service_code,obligation_key,net_yen,tax_yen,due_date,payment_method,line_items,fee_basis) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'bank',$11,$12) on conflict(id) do nothing",
          [
            p.id,
            "QA-" + p.id,
            p.contract_id,
            p.billing_party,
            p.billing_email,
            p.service_code,
            "qa:" + p.id,
            a.net,
            a.tax,
            p.due_date,
            JSON.stringify(p.lines),
            p.fee_basis,
          ],
        );
        return { id: p.id };
      });
    }
    if (name === "saveIssuer")
      return asService(() =>
        db.query(
          "insert into crm_document_settings(owner_id,issuer) values($1,$2) on conflict(owner_id) do update set issuer=excluded.issuer",
          [admin, JSON.stringify(p)],
        ),
      );
    if (name === "prepareDocument") {
      if (p.kind !== "proposal")
        throw Error(
          "この隔離UIでは提案PDFを検証します。請求確定はSQLテスト対象です。",
        );
      const proposals = await rows("crm_proposals"),
        vendors = await rows("crm_vendors"),
        details = await rows("crm_vendor_details");
      const snapshot = {
        kind: "proposal",
        title: "キッチンカー出店提案書",
        filename: "検証用提案書.pdf",
        issued: "2026-12-04",
        recipient: account.name,
        event: deal.title,
        date: "2027-03-21",
        venue: deal.venue,
        lines: ["検証用の架空データです。"],
        vendors: proposals.map((v) => {
          const item = vendors.find((x) => x.id === v.vendor_id),
            d = details.find((x) => x.vendor_id === v.vendor_id);
          return {
            name: item.name,
            number: item.vendor_number,
            genre: item.category,
            menu: d?.menu ?? "",
            conditions: d?.conditions ?? "",
            amount: "33,000円",
            response: "確認待ち",
            photos: [],
          };
        }),
      };
      return asService(
        async () =>
          (
            await db.query(
              "insert into crm_documents(owner_id,kind,opportunity_id,snapshot,fingerprint) values($1,'proposal',$2,$3,$4) returning *",
              [admin, deal.id, JSON.stringify(snapshot), randomUUID()],
            )
          ).rows[0],
      );
    }
    if (name === "createOutreach") {
      const expires = new Date(Date.now() + 7 * 86400000).toISOString();
      const vendors = await rows("crm_vendors");
      const items = p.vendor_ids.map((id) => {
        const v = vendors.find((v) => v.id === id),
          token = randomBytes(32).toString("base64url");
        return {
          id: randomUUID(),
          vendor_id: id,
          due: p.due,
          hash: createHash("sha256").update(token).digest("hex"),
          expires,
          draft: {
            id: randomUUID(),
            version: 0,
            connection_id: box,
            account_id: account.id,
            opportunity_id: deal.id,
            vendor_id: id,
            proposal_id: null,
            to_addresses: [v.email],
            cc_addresses: [],
            bcc_addresses: [],
            subject: "出店可否の確認",
            body_html: "<p>" + v.name + " 様</p><p>検証用出店打診</p>",
            body_text: "検証用出店打診",
            attachment_ids: [],
            reply_to_id: null,
          },
        };
      });
      const result = await db.query(
        "select * from crm_outreach_create($1,$2,$3)",
        [p.batch_id, deal.id, JSON.stringify(items)],
      );
      return { mail_ids: result.rows.map((r) => r.mail_id) };
    }
    if (name === "revokeInvitation")
      return asService(() =>
        db.query("update crm_vendor_invitations set revoked=true where id=$1", [
          p,
        ]),
      );
    if (name === "prepareAi")
      return {
        id: randomUUID(),
        input_text: JSON.stringify(
          { purpose: p.mode, deal: deal.title, instructions: p.instructions },
          null,
          2,
        ),
      };
    throw Error(
      "この操作は実サービス接続後に確認します。外部への通信は行っていません。",
    );
  }
  return {
    async handle(req, res, path) {
      if (path === "/operations.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bundle.outputFiles[0].text);
        return true;
      }
      if (path === "/operations-state") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify(
            await state(
              new URL(req.url, "http://localhost").searchParams.get("view"),
            ),
          ),
        );
        return true;
      }
      if (path === "/operations-api") {
        let text = "";
        for await (const chunk of req) text += chunk;
        try {
          const { name, args } = JSON.parse(text);
          res.end(
            JSON.stringify({ ok: true, data: await dispatch(name, args) }),
          );
        } catch (e) {
          res.end(JSON.stringify({ ok: false, message: e.message }));
        }
        return true;
      }
      if (path === "/api/admin/crm/documents") {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const request = new Request("http://localhost", {
          method: "POST",
          headers: req.headers,
          body: Buffer.concat(chunks),
        });
        const form = await request.formData(),
          id = form.get("document_id"),
          file = form.get("file");
        files.set(id, Buffer.from(await file.arrayBuffer()));
        await rpc("crm_document_finish", id, file.size);
        res.end(JSON.stringify({ id }));
        return true;
      }
      if (path === "/api/admin/crm/mail-attachments") {
        const id = new URL(req.url, "http://localhost").searchParams.get("id");
        if (files.has(id)) {
          res.setHeader("Content-Type", "application/pdf");
          res.end(files.get(id));
          return true;
        }
      }
      if (path === "/operations" || path === "/admin/crm/operations") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(html);
        return true;
      }
      return false;
    },
  };
}
