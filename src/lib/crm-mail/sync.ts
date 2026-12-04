import "server-only";
import {
  receivedFileMetadata,
  type MimePart,
} from "../crm-operations/attachments";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "../supabase/admin";
import { accessToken, gmailRequest, GmailError } from "./gmail";
import { cleanHtml, plainText, escapeHtml } from "./content";
import { uniqueThreadLink } from "./delivery";
import { emptyLink, type MailLink } from "./model";

type Part = MimePart & {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
};
type GmailMessage = {
  id: string;
  threadId: string;
  internalDate: string;
  labelIds?: string[];
  payload: Part;
};
function partsText(p: Part, type: string): string {
  return (
    (p.mimeType === type && p.body?.data
      ? Buffer.from(p.body.data, "base64url").toString("utf8")
      : "") + (p.parts ?? []).map((part) => partsText(part, type)).join("\n")
  );
}
function emailAddresses(value: string) {
  return [
    ...new Set(
      (
        value.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ??
        []
      ).map((s) => s.toLowerCase()),
    ),
  ].slice(0, 20);
}
export async function syncMailbox(connectionId: string) {
  const db = createAdminClient();
  const { data: lock, error } = await db.rpc("crm_mail_sync_claim", {
    p_connection: connectionId,
  });
  if (error || !lock?.length) return { busy: true };
  const state = lock[0];
  try {
    const { data: mailbox } = await db
      .from("crm_mailboxes")
      .select("id,email,owner_id")
      .eq("id", connectionId)
      .eq("active", true)
      .single();
    if (!mailbox) throw Error("Inactive");
    const token = await accessToken(connectionId);
    let ids: string[] = [],
      next: string | null = null,
      history = state.history_id as string | null,
      start = state.sync_start_history as string | null;
    if (!history) {
      if (!start) {
        start = (await gmailRequest<{ historyId: string }>(token, "profile"))
          .historyId;
        await db
          .from("crm_mail_secrets")
          .update({ sync_start_history: start })
          .eq("connection_id", connectionId);
      }
      const page = await gmailRequest<{
        messages?: { id: string }[];
        nextPageToken?: string;
      }>(
        token,
        "messages?" +
          new URLSearchParams({
            q: "newer_than:30d -in:spam -in:trash",
            maxResults: "10",
            ...(state.sync_cursor ? { pageToken: state.sync_cursor } : {}),
          }),
      );
      ids = (page.messages ?? []).map((m) => m.id);
      next = page.nextPageToken ?? null;
      if (!next) history = start;
    } else {
      const page = await gmailRequest<{
        history?: { messagesAdded?: { message: { id: string } }[] }[];
        nextPageToken?: string;
        historyId: string;
      }>(
        token,
        "history?" +
          new URLSearchParams({
            startHistoryId: history,
            historyTypes: "messageAdded",
            maxResults: "10",
            ...(state.sync_cursor ? { pageToken: state.sync_cursor } : {}),
          }),
      );
      ids = [
        ...new Set(
          (page.history ?? []).flatMap((h) =>
            (h.messagesAdded ?? []).map((v) => v.message.id),
          ),
        ),
      ];
      next = page.nextPageToken ?? null;
      if (!next) history = page.historyId;
    }
    // Backfill MIME metadata for messages imported before attachment support.
    const { data: backfill, error: backfillError } = await db
      .from("crm_mail_messages")
      .select("gmail_id")
      .eq("connection_id", connectionId)
      .eq("received_files_scanned", false)
      .not("gmail_id", "is", null)
      .order("created_at")
      .limit(5);
    if (backfillError) throw Error("添付情報の同期対象を取得できません。");
    ids = [
      ...new Set([
        ...ids,
        ...(backfill ?? []).map((m) => m.gmail_id as string),
      ]),
    ];
    for (const id of ids) {
      // A received message can have the same id as a sent receipt; never overwrite approval or links.
      const { data: existing } = await db
        .from("crm_mail_messages")
        .select("id,received_files_scanned")
        .eq("connection_id", connectionId)
        .eq("gmail_id", id)
        .maybeSingle();
      if (existing?.received_files_scanned) continue;
      const m = await gmailRequest<GmailMessage>(
        token,
        `messages/${encodeURIComponent(id)}?format=full`,
      );
      if (m.labelIds?.some((l) => ["SPAM", "TRASH", "DRAFT"].includes(l))) {
        if (existing)
          await db
            .from("crm_mail_messages")
            .update({ received_files_scanned: true })
            .eq("id", existing.id);
        continue;
      }
      const saveFiles = async (messageId: string) => {
        const files = receivedFileMetadata(m.payload);
        if (files.length) {
          const { error } = await db.from("crm_received_files").upsert(
            files.map((f) => ({
              ...f,
              owner_id: mailbox.owner_id,
              message_id: messageId,
            })),
            { onConflict: "message_id,part_id" },
          );
          if (error) throw Error("受信添付の情報を保存できません。");
        }
        const { error } = await db
          .from("crm_mail_messages")
          .update({ received_files_scanned: true })
          .eq("id", messageId);
        if (error) throw Error("受信添付の同期状態を保存できません。");
      };
      if (existing) {
        await saveFiles(existing.id);
        continue;
      }
      const header = (name: string) =>
        m.payload.headers?.find(
          (h) => h.name.toLowerCase() === name.toLowerCase(),
        )?.value ?? "";
      const from = emailAddresses(header("From"))[0] ?? "";
      const sent = m.labelIds?.includes("SENT") ?? false;
      const html = cleanHtml(
        partsText(m.payload, "text/html") ||
          "<p>" +
            escapeHtml(partsText(m.payload, "text/plain")).replace(
              /\n/g,
              "<br>",
            ) +
            "</p>",
      );
      const { data: thread } = await db
        .from("crm_mail_messages")
        .select("account_id,vendor_id,opportunity_id,proposal_id")
        .eq("connection_id", connectionId)
        .eq("gmail_thread_id", m.threadId)
        .limit(1000);
      let link: MailLink = uniqueThreadLink(thread ?? []) ?? { ...emptyLink };
      // Never infer an opportunity from an address. Ambiguous existing threads stay unclassified.
      if (!thread?.length && !sent && from) {
        const [{ data: accounts }, { data: vendors }] = await Promise.all([
          db
            .from("crm_accounts")
            .select("id")
            .ilike("email", from.replace(/[%_]/g, "\\$&"))
            .limit(2),
          db
            .from("crm_vendors")
            .select("id")
            .ilike("email", from.replace(/[%_]/g, "\\$&"))
            .limit(2),
        ]);
        if ((accounts?.length ?? 0) + (vendors?.length ?? 0) === 1)
          link = {
            ...emptyLink,
            account_id: accounts?.[0]?.id ?? null,
            vendor_id: vendors?.[0]?.id ?? null,
          };
      }
      const when = new Date(Number(m.internalDate)).toISOString();
      const to = emailAddresses(header("To")),
        cc = emailAddresses(header("Cc")).slice(0, 20 - to.length);
      const { error: insertError } = await db.from("crm_mail_messages").upsert(
        {
          id: randomUUID(),
          owner_id: mailbox.owner_id,
          connection_id: connectionId,
          ...link,
          from_address: from,
          reply_to_addresses: emailAddresses(header("Reply-To")),
          to_addresses: to,
          cc_addresses: cc,
          bcc_addresses: [],
          subject: header("Subject")
            .replace(/[\r\n]/g, " ")
            .slice(0, 500),
          body_html: html.slice(0, 200000),
          body_text: plainText(html).slice(0, 200000),
          internet_message_id:
            header("Message-ID")
              .replace(/[\r\n]/g, "")
              .slice(0, 998) || `<gmail-${id}@crm.festmatch.invalid>`,
          in_reply_to:
            header("In-Reply-To")
              .replace(/[\r\n]/g, "")
              .slice(0, 998) || null,
          gmail_id: id,
          gmail_thread_id: m.threadId,
          status: sent ? "sent" : "received",
          sent_at: sent ? when : null,
          received_at: sent ? null : when,
          needs_reply: !sent,
        },
        { onConflict: "connection_id,gmail_id", ignoreDuplicates: true },
      );
      if (insertError) throw Error("受信履歴を保存できません。");
      const { data: persisted } = await db
        .from("crm_mail_messages")
        .select("id")
        .eq("connection_id", connectionId)
        .eq("gmail_id", id)
        .single();
      if (!persisted) throw Error("受信履歴を確認できません。");
      await saveFiles(persisted.id);
    }
    const { error: saveError } = await db
      .from("crm_mail_secrets")
      .update({
        history_id: history,
        sync_cursor: next,
        sync_start_history: next ? start : null,
        sync_lease_until: null,
      })
      .eq("connection_id", connectionId);
    if (saveError) throw Error("Cursor save failed");
    await db
      .from("crm_mailboxes")
      .update({ last_sync_at: new Date().toISOString(), sync_error: null })
      .eq("id", connectionId);
    return { imported: ids.length, more: !!next };
  } catch (e) {
    if (e instanceof GmailError && e.status === 404)
      await db
        .from("crm_mail_secrets")
        .update({
          history_id: null,
          sync_cursor: null,
          sync_start_history: null,
        })
        .eq("connection_id", connectionId);
    await db
      .from("crm_mailboxes")
      .update({
        sync_error: "受信同期に失敗しました。再接続または再同期してください。",
      })
      .eq("id", connectionId);
    await db
      .from("crm_mail_secrets")
      .update({ sync_lease_until: null })
      .eq("connection_id", connectionId);
    return { error: true };
  }
}
