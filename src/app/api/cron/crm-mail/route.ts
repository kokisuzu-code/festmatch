import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { validSecret } from "@/lib/crm-mail/crypto";
import { runMailWorker } from "@/lib/crm-mail/worker";
import { syncMailbox } from "@/lib/crm-mail/sync";
import { runCalendarWorker } from "@/lib/crm-operations/calendar";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function GET(request: Request) {
  if (
    !validSecret(
      request.headers.get("authorization") ?? "",
      `Bearer ${process.env.CRM_MAIL_CRON_SECRET ?? ""}`,
    ) ||
    !process.env.CRM_MAIL_CRON_SECRET
  )
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (process.env.CRM_MAIL_JOBS_ENABLED !== "true")
    return NextResponse.json({ disabled: true });
  const db = createAdminClient();
  const { data: run, error: runError } = await db
    .from("crm_mail_runs")
    .insert({})
    .select("id")
    .single();
  if (runError || !run)
    return NextResponse.json(
      { error: "実行履歴を保存できません。" },
      { status: 503 },
    );
  try {
    const calendar = await runCalendarWorker();
    const delivery = await runMailWorker();
    const { data: mailboxes } = await db
      .from("crm_mailboxes")
      .select("id")
      .eq("active", true)
      .order("last_sync_at", { ascending: true, nullsFirst: true })
      .limit(1);
    const sync = mailboxes?.[0] ? await syncMailbox(mailboxes[0].id) : null;
    const { error } = await db.rpc("crm_mail_generate_tasks");
    const { error: businessError } = await db.rpc(
      "crm_mail_generate_business_tasks",
    );
    if (error || businessError) throw Error("Task generation failed");
    await db
      .from("crm_mail_runs")
      .update({
        status: "succeeded",
        finished_at: new Date().toISOString(),
        result: { delivery, sync, calendar },
      })
      .eq("id", run.id);
    return NextResponse.json(
      { delivery, sync, calendar },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    await db
      .from("crm_mail_runs")
      .update({
        status: "failed",
        finished_at: new Date().toISOString(),
        result: { error: "処理に失敗しました。" },
      })
      .eq("id", run.id);
    return NextResponse.json(
      {
        error:
          "メール処理に失敗しました。実行履歴と接続設定を確認してください。",
      },
      { status: 500 },
    );
  }
}
