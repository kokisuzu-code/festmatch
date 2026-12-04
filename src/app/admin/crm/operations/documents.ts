"use server";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { requireCrmAccess } from "../access";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashState } from "@/lib/crm-mail/crypto";
import { issuerSchema, invoiceFromRecord } from "../invoice-document";
import {
  id,
  type DocumentSnapshot,
  type DocRecord,
} from "@/lib/crm-operations/model";
import { emptyLink } from "@/lib/crm-mail/model";
import { saveDraft } from "../mail/actions";
import { dayJst } from "@/lib/crm-operations/availability";
import type { Invoice } from "../model";
const fail = (e: unknown) => ({
  ok: false as const,
  message:
    e instanceof z.ZodError
      ? "発行情報をご確認ください。"
      : e instanceof Error
        ? e.message
        : "書類を保存できません。",
});
export async function saveIssuer(input: unknown) {
  const { user } = await requireCrmAccess();
  try {
    const issuer = issuerSchema.parse(input);
    const { error } = await createAdminClient()
      .from("crm_document_settings")
      .upsert({
        owner_id: user.id,
        issuer,
        updated_at: new Date().toISOString(),
      });
    if (error) throw Error("発行者情報を保存できません。");
    await createAdminClient()
      .from("crm_mail_audit")
      .insert({
        actor_id: user.id,
        entity_type: "document_settings",
        entity_id: user.id,
        action: "save",
      });
    return { ok: true as const };
  } catch (e) {
    return fail(e);
  }
}
export async function prepareDocument(input: unknown) {
  const { supabase, user } = await requireCrmAccess();
  try {
    const p = z
      .object({
        kind: z.enum(["proposal", "invoice", "contract"]),
        opportunity_id: id,
        invoice_id: id.nullable().default(null),
        contract_id: id.nullable().default(null),
        issue: z.boolean().default(false),
        confirmed: z.literal(true),
      })
      .parse(input);
    const { data: d, error } = await supabase
      .from("crm_opportunities")
      .select("*")
      .eq("id", p.opportunity_id)
      .single();
    if (error || !d) throw Error("商談を取得できません。");
    const { data: a } = await supabase
      .from("crm_accounts")
      .select("name,email")
      .eq("id", d.account_id)
      .single();
    if (!a) throw Error("取引先を取得できません。");
    const now = new Date();
    const snapshot: DocumentSnapshot = {
      kind: p.kind,
      title:
        p.kind === "proposal"
          ? "キッチンカー出店提案書"
          : p.kind === "invoice"
            ? "請求書"
            : "契約内容確認書",
      filename: "",
      issued: dayJst(now),
      recipient: a.name,
      event: d.title,
      date: d.event_date ?? "未定",
      venue: d.venue,
      lines: [],
    };
    if (p.kind === "invoice") {
      if (!p.invoice_id) throw Error("請求書を選択してください。");
      const { data: i } = await supabase
        .from("crm_invoices")
        .select("*")
        .eq("id", p.invoice_id)
        .single();
      if (!i) throw Error("請求書が見つかりません。");
      let contract = i.contract_id;
      if (!contract && i.child_contract_id) {
        const { data: c } = await supabase
          .from("crm_child_contracts")
          .select("contract_id")
          .eq("id", i.child_contract_id)
          .single();
        contract = c?.contract_id;
      }
      const { data: c } = await supabase
        .from("crm_contracts")
        .select("opportunity_id")
        .eq("id", contract)
        .single();
      if (c?.opportunity_id !== d.id)
        throw Error("商談と請求書の関連を確認してください。");
      const { data: settings } = await supabase
        .from("crm_document_settings")
        .select("issuer")
        .eq("owner_id", user.id)
        .single();
      if (!settings) throw Error("先に発行者・振込先を保存してください。");
      const issuer = issuerSchema.parse(settings.issuer);
      const invoice = invoiceFromRecord(
        {
          ...i,
          ...(p.issue && i.status === "draft"
            ? { status: "issued", issued_at: now.toISOString() }
            : {}),
        } as Invoice,
        issuer,
        i.service_code,
        false,
        now,
      );
      snapshot.invoice = invoice;
      snapshot.recipient = i.billing_party;
      snapshot.filename =
        (invoice.draft ? "下書き_" : "") + "請求書_" + i.invoice_no + ".pdf";
      snapshot.lines = (i.line_items ?? []).map(
        (l: {
          label: string;
          quantity: number;
          unit_yen: number;
          tax_bps: number;
        }) =>
          `${l.label} / ${l.quantity} × ${l.unit_yen.toLocaleString("ja-JP")}円 / 税率${l.tax_bps / 100}%`,
      );
      if (i.fee_basis) snapshot.lines.push("算定対象・条件：" + i.fee_basis);
    } else if (p.kind === "proposal") {
      const { data: proposals, error: pe } = await supabase
        .from("crm_proposals")
        .select("*")
        .eq("opportunity_id", d.id)
        .not("status", "in", "(declined,withdrawn)")
        .order("created_at")
        .limit(51);
      if (pe) throw Error("提案を取得できません。");
      if ((proposals?.length ?? 0) > 50)
        throw Error("1つの提案書は50台までです。");
      if (!proposals?.length)
        throw Error("先に候補ベンダーを提案に登録してください。");
      const ids = proposals.map((p) => p.vendor_id);
      const [{ data: vendors }, { data: details }] = await Promise.all([
        supabase.from("crm_vendors").select("*").in("id", ids),
        supabase.from("crm_vendor_details").select("*").in("vendor_id", ids),
      ]);
      snapshot.vendors = proposals.map((p) => {
        const v = vendors?.find((v) => v.id === p.vendor_id),
          detail = details?.find((v) => v.vendor_id === p.vendor_id);
        return {
          name: v?.name ?? "未登録",
          number: v?.vendor_number ?? 0,
          genre: v?.category ?? "",
          menu: detail?.menu ?? "",
          conditions: [p.amount_note, detail?.conditions]
            .filter(Boolean)
            .join("\n"),
          amount:
            p.amount_yen === null
              ? "未定"
              : p.amount_yen.toLocaleString("ja-JP") +
                "円（" +
                ({
                  inclusive: "税込",
                  exclusive: "税抜",
                  undecided: "税区分未定",
                }[p.tax_basis as string] ?? "未定") +
                "）",
          response:
            {
              available: "出店可能",
              unavailable: "出店不可",
              on_hold: "条件確認中",
              unconfirmed: "未確認",
            }[p.vendor_response as string] ?? p.vendor_response,
          photos: (detail?.photo_ids ?? []).slice(0, 2),
        };
      });
      snapshot.lines = [
        "開催日・金額・候補状況は作成時点の情報です。最終条件は合意後に確定します。",
      ];
      snapshot.filename = "提案書_" + d.title + ".pdf";
    } else {
      if (!p.contract_id) throw Error("契約を選択してください。");
      const { data: c } = await supabase
        .from("crm_contracts")
        .select("*")
        .eq("id", p.contract_id)
        .eq("opportunity_id", d.id)
        .single();
      if (!c) throw Error("契約が見つかりません。");
      snapshot.lines = [
        "契約番号：" + c.contract_no,
        "状態：" +
          ({
            draft: "下書き",
            pending: "確認待ち",
            signed: "締結済み",
            fulfilled: "履行済み",
            cancelled: "キャンセル",
          }[c.status as string] ?? c.status),
        "請求方式：" +
          ({ parent: "主契約単位", child: "子契約単位", mixed: "併用" }[
            c.billing_mode as string
          ] ?? c.billing_mode),
        "この書類はCRM登録内容の確認書です。契約の締結や署名を行うものではありません。",
      ];
      snapshot.filename = "契約内容確認書_" + c.contract_no + ".pdf";
    }
    snapshot.filename = snapshot.filename
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
      .slice(0, 150);
    const fingerprint = hashState(JSON.stringify(snapshot));
    const db = createAdminClient();
    const { data: doc, error: de } = await db
      .from("crm_documents")
      .upsert(
        {
          owner_id: user.id,
          kind: p.kind,
          opportunity_id: d.id,
          invoice_id: p.kind === "invoice" ? p.invoice_id : null,
          contract_id: p.kind === "contract" ? p.contract_id : null,
          snapshot,
          fingerprint,
        },
        { onConflict: "owner_id,kind,fingerprint", ignoreDuplicates: true },
      )
      .select("*")
      .maybeSingle();
    if (de) throw Error("書類の準備に失敗しました。");
    const existing =
      doc ??
      (
        await db
          .from("crm_documents")
          .select("*")
          .eq("owner_id", user.id)
          .eq("kind", p.kind)
          .eq("fingerprint", fingerprint)
          .single()
      ).data;
    return { ok: true as const, data: existing as DocRecord };
  } catch (e) {
    return fail(e);
  }
}
export async function shareDocument(docId: string, days: number) {
  const { user } = await requireCrmAccess();
  try {
    id.parse(docId);
    z.number().int().min(1).max(30).parse(days);
    if (
      !process.env.CRM_PUBLIC_ORIGIN ||
      process.env.CRM_PUBLIC_DOCUMENTS_ENABLED !== "true"
    )
      throw Error("書類共有の公開設定が必要です。");
    const token = randomBytes(32).toString("base64url");
    const { data, error } = await createAdminClient()
      .from("crm_documents")
      .update({
        share_hash: hashState(token),
        share_expires: new Date(Date.now() + days * 86400000).toISOString(),
      })
      .eq("id", docId)
      .eq("owner_id", user.id)
      .not("attachment_id", "is", null)
      .select("id")
      .single();
    if (error || !data) throw Error("保存済みの書類を選んでください。");
    await createAdminClient()
      .from("crm_mail_audit")
      .insert({
        actor_id: user.id,
        entity_type: "document",
        entity_id: docId,
        action: "share",
      });
    return {
      ok: true as const,
      data: {
        url:
          new URL("/document", process.env.CRM_PUBLIC_ORIGIN).toString() +
          "#" +
          token,
      },
    };
  } catch (e) {
    return fail(e);
  }
}
export async function revokeDocumentShare(docId: string) {
  const { user } = await requireCrmAccess();
  try {
    id.parse(docId);
    const { error } = await createAdminClient()
      .from("crm_documents")
      .update({ share_hash: null, share_expires: null })
      .eq("id", docId)
      .eq("owner_id", user.id);
    if (error) throw Error("共有を解除できません。");
    await createAdminClient()
      .from("crm_mail_audit")
      .insert({
        actor_id: user.id,
        entity_type: "document",
        entity_id: docId,
        action: "revoke_share",
      });
    return { ok: true as const };
  } catch (e) {
    return fail(e);
  }
}
export async function draftDocumentMail(docId: string, draftId: string) {
  const { supabase, user } = await requireCrmAccess();
  try {
    id.parse(docId);
    id.parse(draftId);
    const { data: doc } = await supabase
      .from("crm_documents")
      .select("*")
      .eq("id", docId)
      .eq("owner_id", user.id)
      .single();
    if (!doc?.attachment_id) throw Error("先にPDFを保存してください。");
    const { data: d } = await supabase
      .from("crm_opportunities")
      .select("account_id")
      .eq("id", doc.opportunity_id)
      .single();
    const { data: a } = await supabase
      .from("crm_accounts")
      .select("email,name")
      .eq("id", d!.account_id)
      .single();
    const { data: i } = doc.invoice_id
      ? await supabase
          .from("crm_invoices")
          .select("billing_email,billing_party")
          .eq("id", doc.invoice_id)
          .single()
      : { data: null };
    const { data: boxes } = await supabase
      .from("crm_mailboxes")
      .select("id")
      .eq("owner_id", user.id)
      .eq("active", true)
      .limit(1);
    const { data: existing } = await supabase
      .from("crm_mail_messages")
      .select("id")
      .eq("id", draftId)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (existing) return { ok: true as const, data: { id: existing.id } };
    const result = await saveDraft({
      ...emptyLink,
      id: draftId,
      version: 0,
      connection_id: boxes?.[0]?.id ?? null,
      account_id: d!.account_id,
      opportunity_id: doc.opportunity_id,
      to_addresses: [i?.billing_email ?? a?.email ?? ""].filter(Boolean),
      cc_addresses: [],
      bcc_addresses: [],
      subject: doc.snapshot.title + "の送付",
      body_html:
        "<p>" +
        escape(i?.billing_party ?? a?.name ?? "") +
        " 御中</p><p>書類を添付いたします。内容をご確認ください。</p>",
      attachment_ids: [doc.attachment_id],
      reply_to_id: null,
    });
    if (!result.ok) throw Error(result.message);
    return { ok: true as const, data: { id: draftId } };
  } catch (e) {
    return fail(e);
  }
}
function escape(s: string) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
