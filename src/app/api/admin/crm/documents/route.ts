import { requireCrmAccess } from "@/app/admin/crm/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { id } from "@/lib/crm-operations/model";
export async function POST(request: Request) {
  const { supabase, user } = await requireCrmAccess();
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin)
      return new Response("Forbidden", { status: 403 });
    if (Number(request.headers.get("content-length") ?? 0) > 5500000)
      throw Error("PDFは5MBまでです。");
    const form = await request.formData(),
      docId = id.parse(form.get("document_id")),
      file = form.get("file");
    if (!(file instanceof File) || file.size > 5242880)
      throw Error("PDFは5MBまでです。");
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-")))
      throw Error("PDF形式をご確認ください。");
    const { data: doc } = await supabase
      .from("crm_documents")
      .select("*")
      .eq("id", docId)
      .eq("owner_id", user.id)
      .single();
    if (!doc) throw Error("書類が見つかりません。");
    if (doc.attachment_id) return Response.json({ id: doc.attachment_id });
    const path = user.id + "/documents/" + docId;
    const db = createAdminClient();
    const { error: uploadError } = await db.storage
      .from("crm-mail-private")
      .upload(path, bytes, { contentType: "application/pdf", upsert: false });
    if (
      uploadError &&
      uploadError.message !== "The resource already exists" &&
      ("statusCode" in uploadError ? String(uploadError.statusCode) : "") !==
        "409"
    )
      throw Error("PDF保存に失敗しました。");
    const { data, error } = await supabase.rpc("crm_document_finish", {
      p_id: docId,
      p_size: file.size,
    });
    if (error)
      throw Error(
        "請求情報が変更されたか、保存に失敗しました。内容を再確認して書類を作成してください。",
      );
    return Response.json({ id: data });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "保存に失敗しました。" },
      { status: 400 },
    );
  }
}
