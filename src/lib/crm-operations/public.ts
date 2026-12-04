import "server-only";
import { createHmac } from "node:crypto";
import { createAdminClient } from "../supabase/admin";
export async function publicGuard(request: Request, scope: string, max = 30) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    throw Error("このページから操作してください。");
  const key = process.env.CRM_PUBLIC_RATE_KEY;
  if (!key) throw Error("公開フォームは準備中です。");
  const identity = process.env.VERCEL
    ? (request.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim()
    : "local";
  const bucket = createHmac("sha256", key)
    .update(scope + ":" + identity)
    .digest("hex");
  const { data, error } = await createAdminClient().rpc("crm_public_limit", {
    p_bucket: bucket,
    p_max: max,
    p_seconds: 60,
  });
  if (error || !data)
    throw Error("操作が集中しています。少し時間を置いてください。");
}
export function privateJson(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
export const publicTokenPattern = /^[A-Za-z0-9_-]{43}$/;
