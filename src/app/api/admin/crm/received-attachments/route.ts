import { requireCrmAccess } from "@/app/admin/crm/access";
import { accessToken, gmailRequest } from "@/lib/crm-mail/gmail";
import { findMimePart, type MimePart } from "@/lib/crm-operations/attachments";
import { id } from "@/lib/crm-operations/model";
export async function GET(request: Request) {
  const { supabase, user } = await requireCrmAccess();
  const fileId = new URL(request.url).searchParams.get("id");
  if (!id.safeParse(fileId).success)
    return new Response("Not found", { status: 404 });
  const { data: a } = await supabase
    .from("crm_received_files")
    .select("*")
    .eq("id", fileId!)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!a) return new Response("Not found", { status: 404 });
  if (a.size > 25 * 1024 * 1024)
    return new Response("25MBを超える添付はGmailから取得してください。", {
      status: 413,
    });
  const { data: m } = await supabase
    .from("crm_mail_messages")
    .select("connection_id,gmail_id")
    .eq("id", a.message_id)
    .eq("owner_id", user.id)
    .single();
  if (!m?.gmail_id || !m.connection_id)
    return new Response("Not found", { status: 404 });
  try {
    const token = await accessToken(m.connection_id);
    let body: { data?: string; size?: number } | undefined;
    if (a.gmail_attachment_id)
      body = await gmailRequest(
        token,
        `messages/${encodeURIComponent(m.gmail_id)}/attachments/${encodeURIComponent(a.gmail_attachment_id)}`,
      );
    else {
      const msg = await gmailRequest<{ payload: MimePart }>(
        token,
        `messages/${encodeURIComponent(m.gmail_id)}?format=full`,
      );
      body = findMimePart(msg.payload, a.part_id)?.body;
    }
    if (
      !body?.data ||
      (body.size ?? 0) > 25 * 1024 * 1024 ||
      body.data.length > 36 * 1024 * 1024
    )
      throw Error("Unavailable");
    const bytes = Buffer.from(body.data, "base64url");
    if (bytes.length > 25 * 1024 * 1024) throw Error("Too large");
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.name).replace(/'/g, "%27")}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch {
    return new Response(
      "添付を取得できません。Gmailの接続と元メールをご確認ください。",
      { status: 502 },
    );
  }
}
