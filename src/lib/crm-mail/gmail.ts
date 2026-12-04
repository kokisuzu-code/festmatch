import "server-only";
import { createAdminClient } from "../supabase/admin";
import { decryptToken } from "./crypto";
export const gmailScopes = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];
export class GmailError extends Error {
  status: number;
  constructor(status: number) {
    super(`Gmail API (${status})`);
    this.status = status;
  }
}
export async function accessToken(connectionId: string) {
  const db = createAdminClient();
  const [{ data: b }, { data: s }] = await Promise.all([
    db.from("crm_mailboxes").select("active").eq("id", connectionId).single(),
    db
      .from("crm_mail_secrets")
      .select("refresh_cipher")
      .eq("connection_id", connectionId)
      .single(),
  ]);
  if (!b?.active || !s)
    throw Error("Gmail接続が無効です。再接続してください。");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CRM_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CRM_CLIENT_SECRET ?? "",
      refresh_token: decryptToken(s.refresh_cipher),
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!response.ok) throw new GmailError(response.status);
  const token = await response.json();
  if (typeof token.access_token !== "string")
    throw Error("Gmail認証に失敗しました。");
  return token.access_token as string;
}
export async function gmailRequest<T>(
  token: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/" + path,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok) throw new GmailError(response.status);
  return response.json();
}
