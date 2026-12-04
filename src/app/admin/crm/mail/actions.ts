"use server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { requireCrmAccess } from "../access";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  cleanHtml,
  draftSchema,
  templateSchema,
  plainText,
  validateSend,
  linkSchema,
  renderContent,
} from "@/lib/crm-mail/content";
import { initialTemplates } from "@/lib/crm-mail/templates";
import { decryptToken } from "@/lib/crm-mail/crypto";
import { runMailWorker } from "@/lib/crm-mail/worker";
import { syncMailbox } from "@/lib/crm-mail/sync";
import type { MergeValues } from "@/lib/crm-mail/model";
function failure(error: unknown) {
  return {
    ok: false as const,
    message:
      error instanceof z.ZodError
        ? "入力形式を確認してください。"
        : error instanceof Error
          ? error.message
          : "保存できませんでした。",
  };
}
function dbCheck(error: unknown) {
  if (error)
    throw Error(
      "保存できませんでした。他の画面で更新された可能性があります。再読み込みして確認してください。",
    );
}
export async function saveDraft(input: unknown) {
  const { supabase } = await requireCrmAccess();
  try {
    const p = draftSchema.parse(input);
    const body_html = cleanHtml(p.body_html);
    const { data, error } = await supabase.rpc("crm_mail_save_draft", {
      p: { ...p, body_html, body_text: plainText(body_html) },
    });
    dbCheck(error);
    return { ok: true as const, data };
  } catch (e) {
    return failure(e);
  }
}
export async function saveTemplate(input: unknown, remove = false) {
  const { supabase } = await requireCrmAccess();
  try {
    const p = templateSchema.parse(input);
    const { data, error } = await supabase.rpc("crm_mail_template_save", {
      p: { ...p, body_html: cleanHtml(p.body_html) },
      p_delete: remove,
    });
    dbCheck(error);
    return { ok: true as const, data };
  } catch (e) {
    return failure(e);
  }
}
export async function seedTemplates() {
  const { supabase } = await requireCrmAccess();
  try {
    for (const [folder, name, subject, text] of initialTemplates) {
      const hex = createHash("sha256")
        .update("festmatch-template-v1:" + name)
        .digest("hex");
      const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      const { data: exists } = await supabase
        .from("crm_mail_templates")
        .select("id")
        .eq("id", id)
        .maybeSingle();
      if (exists) continue;
      const { error } = await supabase.rpc("crm_mail_template_save", {
        p: {
          id,
          version: 0,
          name,
          folder,
          subject,
          body_html: "<p>" + text.replace(/\n/g, "<br>") + "</p>",
          attachment_ids: [],
          favorite: false,
        },
        p_delete: false,
      });
      dbCheck(error);
    }
    return { ok: true as const };
  } catch (e) {
    return failure(e);
  }
}
export async function mailCommand(
  id: string,
  version: number,
  action: string,
  when: string | null = null,
) {
  const { supabase, user } = await requireCrmAccess();
  try {
    z.string().uuid().parse(id);
    z.number().int().positive().parse(version);
    z.enum([
      "approve",
      "reschedule",
      "cancel",
      "edit",
      "archive",
      "handled",
    ]).parse(action);
    if (action === "approve" || action === "reschedule") {
      if (
        process.env.CRM_MAIL_SEND_ENABLED !== "true" ||
        process.env.CRM_MAIL_JOBS_ENABLED !== "true"
      )
        throw Error(
          "Gmail送信とサーバー実行基盤の設定完了後に利用できます。下書きは保存できます。",
        );
      const { data: m, error } = await supabase
        .from("crm_mail_messages")
        .select("*")
        .eq("id", id)
        .eq("owner_id", user.id)
        .eq("version", version)
        .single();
      dbCheck(error);
      if (!m) throw Error("メールを取得できません。");
      validateSend(m);
      z.string().datetime({ offset: true }).parse(when);
    }
    const { data, error } = await supabase.rpc("crm_mail_command", {
      p_id: id,
      p_version: version,
      p_action: action,
      p_when: when,
    });
    dbCheck(error);
    if (action === "approve" && when && new Date(when).getTime() <= Date.now())
      await runMailWorker();
    return { ok: true as const, data };
  } catch (e) {
    return failure(e);
  }
}
export async function linkMail(id: string, version: number, input: unknown) {
  const { supabase } = await requireCrmAccess();
  try {
    z.string().uuid().parse(id);
    z.number().int().positive().parse(version);
    const { error } = await supabase.rpc("crm_mail_link", {
      p_id: id,
      p_version: version,
      p_link: linkSchema.parse(input),
    });
    dbCheck(error);
    return { ok: true as const };
  } catch (e) {
    return failure(e);
  }
}
export async function saveTask(input: unknown) {
  const { supabase } = await requireCrmAccess();
  try {
    const p = linkSchema
      .extend({
        id: z.string().uuid(),
        version: z.number().int().min(0),
        title: z.string().trim().min(1).max(200),
        due_at: z.string().datetime({ offset: true }).nullable(),
        priority: z.enum(["low", "normal", "high"]),
        status: z.enum(["open", "done", "cancelled"]),
        notes: z.string().max(5000),
        source_mail_id: z.string().uuid().nullable(),
      })
      .parse(input);
    const { data, error } = await supabase.rpc("crm_task_save", { p });
    dbCheck(error);
    return { ok: true as const, data };
  } catch (e) {
    return failure(e);
  }
}
export async function saveSettings(input: unknown) {
  const { supabase } = await requireCrmAccess();
  try {
    const p = z
      .object({
        sender_name: z.string().max(100),
        signature_html: z.string().max(10000),
        followup_enabled: z.boolean(),
        followup_days: z.number().int().min(1).max(90),
        reply_task_enabled: z.boolean(),
        rules: z
          .record(
            z.enum([
              "vendor_wait",
              "proposal_ready",
              "invoice_create",
              "payment_overdue",
              "event_thanks",
              "next_event",
            ]),
            z.object({
              enabled: z.boolean(),
              days: z.number().int().min(0).max(365),
            }),
          )
          .optional(),
      })
      .parse(input);
    const { error } = await supabase.rpc("crm_mail_settings_save", {
      p: { ...p, signature_html: cleanHtml(p.signature_html) },
    });
    dbCheck(error);
    return { ok: true as const };
  } catch (e) {
    return failure(e);
  }
}
export async function disconnectGmail(id: string) {
  const { supabase, user } = await requireCrmAccess();
  try {
    z.string().uuid().parse(id);
    const { data: b } = await supabase
      .from("crm_mailboxes")
      .select("id")
      .eq("id", id)
      .eq("owner_id", user.id)
      .single();
    if (!b) throw Error("接続が見つかりません。");
    const db = createAdminClient();
    // Stop future claims first. An already accepted send cannot be recalled.
    const { error } = await db
      .from("crm_mailboxes")
      .update({ active: false })
      .eq("id", id)
      .eq("owner_id", user.id);
    dbCheck(error);
    const { data: secret } = await db
      .from("crm_mail_secrets")
      .select("refresh_cipher")
      .eq("connection_id", id)
      .maybeSingle();
    if (secret) {
      try {
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: decryptToken(secret.refresh_cipher),
          }),
          signal: AbortSignal.timeout(10000),
        });
      } catch {
        /* local access is disabled even if Google is unreachable */
      }
    }
    await db.from("crm_mail_secrets").delete().eq("connection_id", id);
    await db
      .from("crm_mail_messages")
      .update({
        status: "cancelled",
        approved_at: null,
        last_error: "Gmail接続が解除されました。",
      })
      .eq("connection_id", id)
      .eq("status", "scheduled");
    return { ok: true as const };
  } catch (e) {
    return failure(e);
  }
}
export async function syncGmail(id: string) {
  const { supabase, user } = await requireCrmAccess();
  z.string().uuid().parse(id);
  const { data: b } = await supabase
    .from("crm_mailboxes")
    .select("id")
    .eq("id", id)
    .eq("owner_id", user.id)
    .eq("active", true)
    .single();
  if (!b) return { ok: false as const, message: "接続が見つかりません。" };
  const result = await syncMailbox(id);
  if ("error" in result)
    return { ok: false as const, message: "受信同期に失敗しました。" };
  const { error } = await createAdminClient().rpc("crm_mail_generate_tasks");
  if (error)
    return {
      ok: false as const,
      message: "同期後のタスク生成に失敗しました。",
    };
  return { ok: true as const };
}
export async function previewTemplate(
  subject: string,
  body: string,
  link: unknown,
) {
  const { supabase, user } = await requireCrmAccess();
  try {
    const l = linkSchema.parse(link);
    z.string().max(500).parse(subject);
    z.string().max(200000).parse(body);
    const [{ data: a }, { data: v }, { data: d }, { data: p }, { data: s }] =
      await Promise.all([
        l.account_id
          ? supabase
              .from("crm_accounts")
              .select("*")
              .eq("id", l.account_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        l.vendor_id
          ? supabase
              .from("crm_vendors")
              .select("*")
              .eq("id", l.vendor_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        l.opportunity_id
          ? supabase
              .from("crm_opportunities")
              .select("*")
              .eq("id", l.opportunity_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        l.proposal_id
          ? supabase
              .from("crm_proposals")
              .select("*")
              .eq("id", l.proposal_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("crm_mail_settings")
          .select("*")
          .eq("owner_id", user.id)
          .maybeSingle(),
      ]);
    const { data: booking } =
      process.env.CRM_PUBLIC_BOOKING_ENABLED === "true" &&
      process.env.CRM_PUBLIC_ORIGIN
        ? await supabase
            .from("crm_calendar_settings")
            .select("slug")
            .eq("owner_id", user.id)
            .eq("enabled", true)
            .maybeSingle()
        : { data: null };
    const values: MergeValues = {
      商談予約URL: booking
        ? new URL(
            "/book/" + booking.slug,
            process.env.CRM_PUBLIC_ORIGIN,
          ).toString()
        : undefined,
      取引先名: a?.name,
      取引先責任者名: v?.contact_name || a?.contact_name,
      ベンダー名: v?.name,
      ベンダーID: v?.vendor_number?.toString(),
      商談名: d?.title,
      イベント名: d?.title,
      開催日: d?.event_date,
      開催場所: d?.venue,
      出店料: d
        ? Number(d.booth_fee_yen).toLocaleString("ja-JP") + "円"
        : undefined,
      出店台数: d?.expected_units?.toString(),
      回答期限: p?.response_due,
      営業担当者名: s?.sender_name,
      署名: s ? plainText(s.signature_html) : undefined,
    };
    return { ok: true as const, data: renderContent(subject, body, values) };
  } catch (e) {
    return failure(e);
  }
}
