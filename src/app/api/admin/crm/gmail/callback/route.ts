import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireCrmAccess } from "@/app/admin/crm/access";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  decryptToken,
  encryptToken,
  hashState,
  validSecret,
} from "@/lib/crm-mail/crypto";
import { calendarScopes } from "@/lib/crm-operations/calendar";
import { gmailRequest, gmailScopes } from "@/lib/crm-mail/gmail";
export async function GET(request: Request) {
  const { user } = await requireCrmAccess();
  const url = new URL(request.url);
  const jar = await cookies();
  const state = url.searchParams.get("state") ?? "",
    code = url.searchParams.get("code");
  const expected = jar.get("crm_google_state")?.value ?? "";
  jar.delete("crm_google_state");
  if (!validSecret(state, expected) || !code)
    return NextResponse.json(
      { error: "接続がキャンセルされたか、有効期限が切れています。" },
      { status: 400 },
    );
  const db = createAdminClient();
  const { data: stored } = await db
    .from("crm_mail_oauth_states")
    .delete()
    .eq("state_hash", hashState(state))
    .eq("owner_id", user.id)
    .gt("expires_at", new Date().toISOString())
    .select()
    .maybeSingle();
  if (!stored)
    return NextResponse.json(
      { error: "接続を最初からやり直してください。" },
      { status: 400 },
    );
  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CRM_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CRM_CLIENT_SECRET ?? "",
        redirect_uri: process.env.GOOGLE_CRM_REDIRECT_URI ?? "",
        code,
        code_verifier: decryptToken(stored.verifier_cipher),
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    const token = await response.json();
    if (
      !response.ok ||
      typeof token.refresh_token !== "string" ||
      ![...gmailScopes, ...(stored.calendar_requested ? calendarScopes : [])].every((s) => (token.scope ?? "").split(" ").includes(s))
    )
      throw Error("Incomplete grant");
    const profile = await gmailRequest<{ emailAddress: string }>(
      token.access_token,
      "profile",
    );
    // Explicit allowlist prevents accidental connection of personal Gmail.
    if (
      !process.env.CRM_GMAIL_ALLOWED_EMAIL ||
      profile.emailAddress.toLowerCase() !==
        process.env.CRM_GMAIL_ALLOWED_EMAIL.toLowerCase()
    )
      throw Error("Mailbox not allowed");
    const { data: b, error } = await db
      .from("crm_mailboxes")
      .upsert(
        { owner_id: user.id, email: profile.emailAddress, active: false },
        { onConflict: "owner_id,email" },
      )
      .select("id")
      .single();
    if (error || !b) throw Error("DB");
    const { error: se } = await db
      .from("crm_mail_secrets")
      .upsert(
        {
          connection_id: b.id,
          refresh_cipher: encryptToken(token.refresh_token),
        },
        { onConflict: "connection_id" },
      );
    if (se) throw Error("DB");
    const { error: be } = await db
      .from("crm_mailboxes")
      .update({ active: true, sync_error: null, granted_scopes: token.scope.split(" ") })
      .eq("id", b.id);
    if (be) throw Error("DB");
    return NextResponse.redirect(
      new URL(
        "/admin/crm/mail?view=settings",
        process.env.GOOGLE_CRM_REDIRECT_URI,
      ),
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "接続できませんでした。専用Gmailの許可設定・権限・OAuth設定をご確認ください。",
      },
      { status: 400 },
    );
  }
}
