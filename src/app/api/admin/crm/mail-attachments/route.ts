import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireCrmAccess } from "@/app/admin/crm/access";
import { createAdminClient } from "@/lib/supabase/admin";
export async function POST(request: Request) {
  const { user } = await requireCrmAccess();
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  if (Number(request.headers.get("content-length") ?? 0) > 5500000)
    return NextResponse.json({ error: "5MBまでです。" }, { status: 413 });
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || file.size > 5242880)
    return NextResponse.json(
      { error: "添付は1ファイル5MBまでです。" },
      { status: 400 },
    );
  const allowed: Record<string, string> = {
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    txt: "text/plain",
    csv: "text/csv",
  };
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!allowed[ext])
    return NextResponse.json(
      { error: "PDF・PNG・JPEG・テキスト・CSVを添付できます。" },
      { status: 400 },
    );
  const bytes = Buffer.from(await file.arrayBuffer());
  if (
    (ext === "pdf" && !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) ||
    (ext === "png" &&
      !bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    (["jpg", "jpeg"].includes(ext) &&
      !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255))
  )
    return NextResponse.json(
      { error: "ファイル形式が一致しません。" },
      { status: 400 },
    );
  const id = randomUUID(),
    path = `${user.id}/${id}`;
  const name = file.name.replace(/[\r\n\x00-\x1f/\\]/g, "_").slice(0, 160);
  const db = createAdminClient();
  const { error: uploadError } = await db.storage
    .from("crm-mail-private")
    .upload(path, bytes, {
      contentType: "application/octet-stream",
      upsert: false,
    });
  if (uploadError)
    return NextResponse.json(
      { error: "添付保存に失敗しました。ストレージ設定を確認してください。" },
      { status: 500 },
    );
  const { error } = await db
    .from("crm_mail_attachments")
    .insert({
      id,
      owner_id: user.id,
      name,
      mime: allowed[ext],
      size: file.size,
      storage_path: path,
    });
  if (error) {
    await db.storage.from("crm-mail-private").remove([path]);
    return NextResponse.json(
      { error: "添付を登録できません。" },
      { status: 500 },
    );
  }
  return NextResponse.json({ id, name, mime: allowed[ext], size: file.size });
}
export async function GET(request: Request) {
  const { supabase, user } = await requireCrmAccess();
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id))
    return new Response("Not found", { status: 404 });
  const { data: a } = await supabase
    .from("crm_mail_attachments")
    .select("storage_path,name")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!a) return new Response("Not found", { status: 404 });
  const { data: file } = await createAdminClient()
    .storage.from("crm-mail-private")
    .download(a.storage_path);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(await file.arrayBuffer(), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.name).replace(/'/g, "%27")}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
