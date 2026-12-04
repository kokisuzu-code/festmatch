import "server-only";
import { createAdminClient } from "../supabase/admin";
import { accessToken, gmailRequest, GmailError } from "./gmail";
import { buildMime } from "./content";
import { sendFailure } from "./delivery";
import type { Mail } from "./model";

export async function runMailWorker() {
  const db = createAdminClient();
  if (process.env.CRM_MAIL_SEND_ENABLED !== "true") return { disabled: true };
  const { data, error } = await db.rpc("crm_mail_claim", { p_limit: 2 });
  if (error) throw Error("メールキューを取得できません。");
  let sent = 0,
    failed = 0;
  for (const m of (data ?? []) as Mail[]) {
    let token: string, raw: string;
    try {
      token = await accessToken(m.connection_id!);
      const files = [];
      for (const id of m.attachment_ids) {
        const { data: a } = await db
          .from("crm_mail_attachments")
          .select("*")
          .eq("id", id)
          .eq("owner_id", m.owner_id)
          .single();
        if (!a) throw Error("Attachment missing");
        const { data: file, error: downloadError } = await db.storage
          .from("crm-mail-private")
          .download(a.storage_path);
        if (downloadError || !file) throw Error("Attachment unavailable");
        files.push({
          name: a.name,
          mime: a.mime,
          data: new Uint8Array(await file.arrayBuffer()),
        });
      }
      raw = buildMime(m, files);
    } catch {
      await db.rpc("crm_mail_finish", {
        p_id: m.id,
        p_status: "failed",
        p_error:
          "送信前の準備に失敗しました。Gmail接続と添付ファイルをご確認ください。",
      });
      failed++;
      continue;
    }
    try {
      const receipt = await gmailRequest<{ id: string; threadId: string }>(
        token,
        "messages/send",
        { raw, ...(m.gmail_thread_id ? { threadId: m.gmail_thread_id } : {}) },
      );
      if (!receipt.id) throw Error("No receipt");
      const { error: finishError } = await db.rpc("crm_mail_finish", {
        p_id: m.id,
        p_status: "sent",
        p_gmail_id: receipt.id,
        p_thread: receipt.threadId,
      });
      if (finishError) throw Error("Receipt persistence failed");
      sent++;
    } catch (e) {
      const status = sendFailure(
        e instanceof GmailError ? e.status : null,
        m.attempts,
      );
      await db.rpc("crm_mail_finish", {
        p_id: m.id,
        p_status: status,
        p_error:
          status === "uncertain"
            ? "送信結果を確定できません。自動再送せずGmail履歴を照合します。"
            : status === "scheduled"
              ? "Gmailが送信を制限しています。待機後に再試行します。"
              : "Gmailが送信を受け付けませんでした。接続と宛先をご確認ください。",
      });
      failed++;
    }
  }
  // Reconcile only by a stable Message-ID. An empty result is never permission to resend.
  const { data: uncertain } = await db
    .from("crm_mail_messages")
    .select("*")
    .eq("status", "uncertain")
    .order("updated_at")
    .limit(5);
  for (const m of (uncertain ?? []) as Mail[]) {
    try {
      const token = await accessToken(m.connection_id!);
      const found = await gmailRequest<{
        messages?: { id: string; threadId: string }[];
      }>(
        token,
        "messages?" +
          new URLSearchParams({
            q: `in:sent rfc822msgid:${m.internet_message_id}`,
            maxResults: "2",
          }),
      );
      if (found.messages?.length === 1)
        await db.rpc("crm_mail_finish", {
          p_id: m.id,
          p_status: "sent",
          p_gmail_id: found.messages[0].id,
          p_thread: found.messages[0].threadId,
        });
    } catch {
      /* keep uncertain; never retry a possibly accepted send */
    }
  }
  return { sent, failed };
}
