import { readBoundedJson } from "@/lib/crm-operations/boundaries";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashState } from "@/lib/crm-mail/crypto";
import {
  publicGuard,
  publicTokenPattern,
  privateJson,
} from "@/lib/crm-operations/public";
export async function POST(request: Request) {
  try {
    if (process.env.CRM_PUBLIC_DOCUMENTS_ENABLED !== "true")
      throw Error("共有を停止しています。");
    await publicGuard(request, "document", 15);
    const { token } = z
      .object({ token: z.string().regex(publicTokenPattern) })
      .parse(await readBoundedJson(request));
    const db = createAdminClient();
    const { data: d } = await db
      .from("crm_documents")
      .select("attachment_id")
      .eq("share_hash", hashState(token))
      .gt("share_expires", new Date().toISOString())
      .single();
    if (!d?.attachment_id) throw Error("URLが無効か、有効期限が切れています。");
    const { data: a } = await db
      .from("crm_mail_attachments")
      .select("storage_path,name")
      .eq("id", d.attachment_id)
      .single();
    if (!a) throw Error("書類が見つかりません。");
    const { data: file, error } = await db.storage
      .from("crm-mail-private")
      .download(a.storage_path);
    if (error || !file) throw Error("書類を取得できません。");
    return new Response(await file.arrayBuffer(), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.name).replace(/'/g, "%27")}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (e) {
    return privateJson(
      { error: e instanceof Error ? e.message : "取得できません。" },
      400,
    );
  }
}
