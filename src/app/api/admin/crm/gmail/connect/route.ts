import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireCrmAccess } from "@/app/admin/crm/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptToken, hashState } from "@/lib/crm-mail/crypto";
import { calendarScopes } from "@/lib/crm-operations/calendar";
import { gmailScopes } from "@/lib/crm-mail/gmail";
export async function GET(request: Request) {
  const calendarRequested = new URL(request.url).searchParams.get("calendar") === "1";
  const { user } = await requireCrmAccess();
  const redirectUri = process.env.GOOGLE_CRM_REDIRECT_URI;
  if (
    !process.env.GOOGLE_CRM_CLIENT_ID ||
    !process.env.GOOGLE_CRM_CLIENT_SECRET ||
    !redirectUri ||
    !process.env.CRM_TOKEN_ENCRYPTION_KEY
  )
    return NextResponse.json(
      { error: "Google OAuth設定が必要です。" },
      { status: 503 },
    );
  const state = randomBytes(32).toString("base64url"),
    verifier = randomBytes(32).toString("base64url");
  const db = createAdminClient();
  await db
    .from("crm_mail_oauth_states")
    .delete()
    .lt("expires_at", new Date().toISOString());
  const { error } = await db
    .from("crm_mail_oauth_states")
    .insert({
      state_hash: hashState(state),
      calendar_requested: calendarRequested,
      owner_id: user.id,
      verifier_cipher: encryptToken(verifier),
      expires_at: new Date(Date.now() + 600000).toISOString(),
    });
  if (error)
    return NextResponse.json(
      { error: "接続準備に失敗しました。" },
      { status: 503 },
    );
  (await cookies()).set("crm_google_state", state, {
    httpOnly: true,
    secure: new URL(redirectUri).protocol === "https:",
    sameSite: "lax",
    path: "/api/admin/crm/gmail",
    maxAge: 600,
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CRM_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [...gmailScopes, ...(calendarRequested ? calendarScopes : [])].join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: Buffer.from(hashState(verifier), "hex").toString(
      "base64url",
    ),
    code_challenge_method: "S256",
  }).toString();
  return NextResponse.redirect(url);
}
