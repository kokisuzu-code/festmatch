"use server";
import { z } from "zod";
import { randomUUID, randomBytes } from "node:crypto";
import { requireCrmAccess } from "../access";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  id,
  linkInput,
  vendorDetailsSchema,
  calendarSettingsSchema,
  metricLabels,
} from "@/lib/crm-operations/model";
import { hashState } from "@/lib/crm-mail/crypto";
import { escapeHtml, plainText, validateSend } from "@/lib/crm-mail/content";
import { previewTemplate } from "../mail/actions";
import { calendarScopes } from "@/lib/crm-operations/calendar";
import { invoiceAmounts } from "@/lib/crm-operations/availability";
const err = (e: unknown) => ({
  ok: false as const,
  message:
    e instanceof z.ZodError
      ? "入力内容を確認してください。"
      : e instanceof Error
        ? e.message
        : "処理に失敗しました。",
});
function check(e: unknown) {
  if (e)
    throw Error(
      "保存・読み込みに失敗しました。権限・データベース設定・更新競合をご確認ください。",
    );
}
export async function getTimeline(input: unknown) {
  const { supabase } = await requireCrmAccess();
  try {
    const p = linkInput
      .extend({
        page: z.number().int().min(0).max(10000).default(0),
        kind: z.string().max(30).default("all"),
      })
      .parse(input);
    let q = supabase
      .from("crm_activity_stream")
      .select("*")
      .order("at", { ascending: false })
      .order("id")
      .range(p.page * 50, p.page * 50 + 50);
    for (const k of [
      "account_id",
      "vendor_id",
      "opportunity_id",
      "proposal_id",
    ] as const)
      if (p[k]) q = q.eq(k, p[k]);
    if (p.kind !== "all") q = q.eq("kind", p.kind);
    const { data, error } = await q;
    check(error);
    return {
      ok: true as const,
      data: {
        items: (data ?? []).slice(0, 50),
        more: (data ?? []).length > 50,
      },
    };
  } catch (e) {
    return err(e);
  }
}
export async function getWorkItems(metric: string, page = 0) {
  const { supabase } = await requireCrmAccess();
  try {
    if (!Object.hasOwn(metricLabels, metric)) throw Error("Invalid metric");
    z.number().int().min(0).max(10000).parse(page);
    const { data, error } = await supabase
      .from("crm_work_items")
      .select("*")
      .eq("metric", metric)
      .order("at", { ascending: true, nullsFirst: false })
      .order("id")
      .range(page * 50, page * 50 + 50);
    check(error);
    return {
      ok: true as const,
      data: {
        items: (data ?? []).slice(0, 50),
        more: (data ?? []).length > 50,
      },
    };
  } catch (e) {
    return err(e);
  }
}
export async function saveVendorDetails(input: unknown) {
  const { supabase, user } = await requireCrmAccess();
  try {
    const p = vendorDetailsSchema.parse(input);
    if (p.photo_ids.length) {
      const { data, error } = await supabase
        .from("crm_mail_attachments")
        .select("id,mime")
        .in("id", p.photo_ids)
        .eq("owner_id", user.id);
      check(error);
      if (
        data?.length !== p.photo_ids.length ||
        data.some((f) => !["image/png", "image/jpeg"].includes(f.mime))
      )
        throw Error("ご自身がアップロードしたPNG・JPEGを選んでください。");
    }
    const db = createAdminClient();
    check(
      (
        await db
          .from("crm_vendor_details")
          .upsert({ ...p, updated_at: new Date().toISOString() })
      ).error,
    );
    check(
      (
        await db.from("crm_mail_audit").insert({
          actor_id: user.id,
          entity_type: "vendor_details",
          entity_id: p.vendor_id,
          action: "save",
        })
      ).error,
    );
    return { ok: true as const };
  } catch (e) {
    return err(e);
  }
}
export async function saveCalendarSettings(input: unknown) {
  const { supabase, user } = await requireCrmAccess();
  try {
    const p = calendarSettingsSchema.parse(input);
    const { data: box, error } = await supabase
      .from("crm_mailboxes")
      .select("id,active,granted_scopes")
      .eq("id", p.connection_id)
      .eq("owner_id", user.id)
      .single();
    check(error);
    if (
      p.enabled &&
      (!box?.active ||
        !calendarScopes.every((s) => box.granted_scopes?.includes(s)))
    )
      throw Error("先に「Googleカレンダーを接続」から権限を許可してください。");
    if (
      p.enabled &&
      (!process.env.CRM_PUBLIC_ORIGIN ||
        process.env.CRM_PUBLIC_BOOKING_ENABLED !== "true" ||
        process.env.CRM_CALENDAR_SYNC_ENABLED !== "true")
    )
      throw Error("公開URL・予約受付・カレンダー同期の環境設定が必要です。");
    const db = createAdminClient();
    const { version, ...fields } = p;
    const r =
      version === 0
        ? await db
            .from("crm_calendar_settings")
            .insert({ ...fields, owner_id: user.id })
            .select("*")
            .single()
        : await db
            .from("crm_calendar_settings")
            .update({ ...fields, version: version + 1 })
            .eq("owner_id", user.id)
            .eq("version", version)
            .select("*")
            .single();
    check(r.error);
    check(
      (
        await db.from("crm_mail_audit").insert({
          actor_id: user.id,
          entity_type: "calendar_settings",
          action: "save",
          detail: p.enabled ? "enabled" : "disabled",
        })
      ).error,
    );
    return { ok: true as const, data: r.data };
  } catch (e) {
    return err(e);
  }
}
export async function retryCalendarBooking(bookingId: string) {
  const { user } = await requireCrmAccess();
  try {
    id.parse(bookingId);
    const { data, error } = await createAdminClient()
      .from("crm_bookings")
      .update({
        sync_state: "pending",
        attempts: 0,
        next_attempt_at: new Date().toISOString(),
      })
      .eq("id", bookingId)
      .eq("owner_id", user.id)
      .eq("sync_state", "failed")
      .select("id")
      .single();
    check(error);
    if (!data) throw Error("再試行できる予約ではありません。");
    return { ok: true as const };
  } catch (e) {
    return err(e);
  }
}
export async function linkBooking(bookingId: string, dealId: string) {
  const { supabase, user } = await requireCrmAccess();
  try {
    id.parse(bookingId);
    id.parse(dealId);
    const { data: d, error } = await supabase
      .from("crm_opportunities")
      .select("id,account_id")
      .eq("id", dealId)
      .single();
    check(error);
    const { data, error: e } = await createAdminClient()
      .from("crm_bookings")
      .update({ opportunity_id: d!.id, account_id: d!.account_id })
      .eq("id", bookingId)
      .eq("owner_id", user.id)
      .select("id")
      .single();
    check(e);
    if (!data) throw Error("予約が見つかりません。");
    return { ok: true as const };
  } catch (e) {
    return err(e);
  }
}
export async function createOutreach(input: unknown) {
  const { supabase, user } = await requireCrmAccess();
  try {
    const p = z
      .object({
        batch_id: id,
        opportunity_id: id,
        vendor_ids: z.array(id).min(1).max(20),
        template_id: id,
        connection_id: id,
        due: z.string().date(),
        days: z.number().int().min(1).max(30),
      })
      .parse(input);
    if (new Set(p.vendor_ids).size !== p.vendor_ids.length)
      throw Error("ベンダーが重複しています。");
    const origin = process.env.CRM_PUBLIC_ORIGIN;
    if (!origin || process.env.CRM_PUBLIC_RESPONSES_ENABLED !== "true")
      throw Error("回答フォームの公開設定が必要です。");
    const [
      { data: t, error: te },
      { data: vendors, error: ve },
      { data: box, error: be },
    ] = await Promise.all([
      supabase
        .from("crm_mail_templates")
        .select("*")
        .eq("id", p.template_id)
        .single(),
      supabase.from("crm_vendors").select("*").in("id", p.vendor_ids),
      supabase
        .from("crm_mailboxes")
        .select("id")
        .eq("id", p.connection_id)
        .eq("owner_id", user.id)
        .eq("active", true)
        .single(),
    ]);
    check(te || ve || be);
    if (!t || !box || vendors?.length !== p.vendor_ids.length)
      throw Error("テンプレート・送信元・ベンダーを確認してください。");
    const rows = [];
    for (const v of vendors) {
      z.string().email().parse(v.email);
      const token = randomBytes(32).toString("base64url"),
        invitationId = randomUUID();
      const { data: proposal } = await supabase
        .from("crm_proposals")
        .select("id")
        .eq("opportunity_id", p.opportunity_id)
        .eq("vendor_id", v.id)
        .maybeSingle();
      const { data: deal, error: de } = await supabase
        .from("crm_opportunities")
        .select("account_id")
        .eq("id", p.opportunity_id)
        .single();
      check(de);
      const link = {
        account_id: deal!.account_id,
        opportunity_id: p.opportunity_id,
        vendor_id: v.id,
        proposal_id: proposal?.id ?? null,
      };
      const body = t.body_html.replaceAll("{{回答期限}}", escapeHtml(p.due));
      const rendered = await previewTemplate(
        t.subject.replaceAll("{{回答期限}}", p.due),
        body,
        link,
      );
      if (!rendered.ok) throw Error(rendered.message);
      if (rendered.data.missing.length)
        throw Error(v.name + "：未入力 " + rendered.data.missing.join("、"));
      const responseUrl = new URL("/respond", origin).toString() + "#" + token;
      const html =
        rendered.data.body_html +
        `<p>出店可否のご回答：<a href="${escapeHtml(responseUrl)}">回答フォーム</a><br>回答期限：${escapeHtml(p.due)}（URLの有効期限は発行から${p.days}日間）</p>`;
      const draft = {
        id: randomUUID(),
        version: 0,
        connection_id: p.connection_id,
        ...link,
        to_addresses: [v.email],
        cc_addresses: [],
        bcc_addresses: [],
        subject: rendered.data.subject,
        body_html: html,
        body_text: plainText(html),
        attachment_ids: t.attachment_ids,
        reply_to_id: null,
      };
      validateSend(draft);
      rows.push({
        id: invitationId,
        vendor_id: v.id,
        due: p.due,
        hash: hashState(token),
        expires: new Date(
          Math.min(
            Date.now() + p.days * 86400000,
            Date.parse(p.due + "T23:59:59+09:00"),
          ),
        ).toISOString(),
        draft,
      });
    }
    if (rows.some((r) => Date.parse(r.expires) <= Date.now()))
      throw Error("回答期限は未来の日付を指定してください。");
    const { data, error } = await supabase.rpc("crm_outreach_create", {
      p_batch: p.batch_id,
      p_deal: p.opportunity_id,
      p_rows: rows,
    });
    check(error);
    return { ok: true as const, data: data as string[] };
  } catch (e) {
    return err(e);
  }
}
export async function revokeInvitation(invitationId: string) {
  const { user } = await requireCrmAccess();
  try {
    id.parse(invitationId);
    const { data, error } = await createAdminClient()
      .from("crm_vendor_invitations")
      .update({ revoked: true })
      .eq("id", invitationId)
      .eq("owner_id", user.id)
      .select("id")
      .single();
    check(error);
    if (!data) throw Error("回答URLが見つかりません。");
    return { ok: true as const };
  } catch (e) {
    return err(e);
  }
}
export async function recordRevenue(input: unknown) {
  const { user } = await requireCrmAccess();
  try {
    const p = z
      .object({
        id,
        opportunity_id: id.nullable(),
        invoice_id: id.nullable(),
        amount_yen: z
          .number()
          .int()
          .min(-2147483647)
          .max(2147483647)
          .refine((n) => n !== 0),
        recognized_on: z.string().date(),
        memo: z.string().trim().min(1).max(1000),
        confirmed: z.literal(true),
      })
      .parse(input);
    const { confirmed, ...row } = p;
    void confirmed;
    const db = createAdminClient();
    if (p.invoice_id) {
      const { data: invoice, error } = await db
        .from("crm_invoices")
        .select("contract_id,child_contract_id")
        .eq("id", p.invoice_id)
        .single();
      check(error);
      let contractId = invoice?.contract_id;
      if (invoice?.child_contract_id) {
        const { data: child, error: childError } = await db
          .from("crm_child_contracts")
          .select("contract_id")
          .eq("id", invoice.child_contract_id)
          .single();
        check(childError);
        contractId = child?.contract_id;
      }
      const { data: contract, error: contractError } = await db
        .from("crm_contracts")
        .select("opportunity_id")
        .eq("id", contractId)
        .single();
      check(contractError);
      if (p.opportunity_id && contract?.opportunity_id !== p.opportunity_id)
        throw Error("請求書と商談が一致していません。");
      row.opportunity_id = contract?.opportunity_id ?? null;
    }
    check(
      (
        await db
          .from("crm_revenue_entries")
          .upsert(
            { ...row, actor_id: user.id },
            { onConflict: "id", ignoreDuplicates: true },
          )
      ).error,
    );
    check(
      (
        await db.from("crm_mail_audit").insert({
          actor_id: user.id,
          entity_type: "revenue",
          entity_id: p.id,
          action: "record",
        })
      ).error,
    );
    return { ok: true as const };
  } catch (e) {
    return err(e);
  }
}
export async function createInvoice(input: unknown) {
  const { supabase, user } = await requireCrmAccess();
  try {
    const p = z
      .object({
        id,
        contract_id: id,
        billing_party: z.string().trim().min(1).max(160),
        billing_email: z.string().email(),
        service_code: z.string().trim().min(1).max(100),
        due_date: z.string().date(),
        fee_basis: z.string().trim().min(1).max(500),
        lines: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(200),
              quantity: z.number().int(),
              unit_yen: z.number().int(),
              tax_bps: z.number().int(),
            }),
          )
          .min(1)
          .max(30),
        confirmed: z.literal(true),
      })
      .parse(input);
    const amounts = invoiceAmounts(p.lines);
    const { data: c, error } = await supabase
      .from("crm_contracts")
      .select("id")
      .eq("id", p.contract_id)
      .single();
    check(error);
    if (!c) throw Error("契約を選択してください。");
    const db = createAdminClient();
    const { data, error: e } = await db
      .from("crm_invoices")
      .upsert(
        {
          id: p.id,
          invoice_no:
            "FM-" + p.id.replaceAll("-", "").slice(0, 16).toUpperCase(),
          contract_id: p.contract_id,
          billing_party: p.billing_party,
          billing_email: p.billing_email,
          service_code: p.service_code,
          obligation_key: "crm-manual:" + p.id,
          net_yen: amounts.net,
          tax_yen: amounts.tax,
          due_date: p.due_date,
          payment_method: "bank",
          status: "draft",
          line_items: p.lines,
          fee_basis: p.fee_basis,
        },
        { onConflict: "id", ignoreDuplicates: true },
      )
      .select("id")
      .maybeSingle();
    check(e);
    check(
      (
        await db
          .from("crm_mail_audit")
          .insert({
            actor_id: user.id,
            entity_type: "invoice",
            entity_id: p.id,
            action: "draft",
          })
      ).error,
    );
    return { ok: true as const, data: { id: data?.id ?? p.id } };
  } catch (e) {
    return err(e);
  }
}
export async function createContract(dealId: string, billingMode: string) {
  const { supabase, user } = await requireCrmAccess();
  try {
    id.parse(dealId);
    z.enum(["parent", "child", "mixed"]).parse(billingMode);
    const { data: d, error } = await supabase
      .from("crm_opportunities")
      .select("account_id")
      .eq("id", dealId)
      .single();
    check(error);
    const contractId = randomUUID();
    const { error: e } = await createAdminClient()
      .from("crm_contracts")
      .insert({
        id: contractId,
        contract_no:
          "FMC-" + contractId.replaceAll("-", "").slice(0, 16).toUpperCase(),
        opportunity_id: dealId,
        account_id: d!.account_id,
        billing_mode: billingMode,
        status: "draft",
      });
    check(e);
    check(
      (
        await createAdminClient().from("crm_mail_audit").insert({
          actor_id: user.id,
          entity_type: "contract",
          entity_id: contractId,
          action: "draft",
        })
      ).error,
    );
    return { ok: true as const, data: { id: contractId } };
  } catch (e) {
    return err(e);
  }
}
