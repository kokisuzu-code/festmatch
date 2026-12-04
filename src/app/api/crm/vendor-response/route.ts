import { readBoundedJson } from "@/lib/crm-operations/boundaries";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashState } from "@/lib/crm-mail/crypto";
import {
  publicGuard,
  privateJson,
  publicTokenPattern,
} from "@/lib/crm-operations/public";
const schema = z.object({
  token: z.string().regex(publicTokenPattern),
  response: z.enum(["available", "conditional", "unavailable"]).optional(),
  conditions: z.string().max(2000).default(""),
  comment: z.string().max(4000).default(""),
});
export async function POST(request: Request) {
  try {
    if (process.env.CRM_PUBLIC_RESPONSES_ENABLED !== "true")
      throw Error("回答受付は準備中です。");
    if (Number(request.headers.get("content-length") ?? 0) > 16000)
      throw Error("入力が長すぎます。");
    await publicGuard(request, "vendor-response", 15);
    const p = schema.parse(await readBoundedJson(request)),
      db = createAdminClient();
    const { data: i } = await db
      .from("crm_vendor_invitations")
      .select("id,proposal_id,response,answered_at,expires_at")
      .eq("token_hash", hashState(p.token))
      .eq("revoked", false)
      .gt("expires_at", new Date().toISOString())
      .single();
    if (!i) throw Error("URLが無効か、有効期限が切れています。");
    if (p.response) {
      const { error } = await db.rpc("crm_vendor_answer", {
        p_hash: hashState(p.token),
        p_response: p.response,
        p_conditions: p.conditions,
        p_comment: p.comment,
      });
      if (error) throw Error("回答済みか、URLの有効期限が切れました。");
      return privateJson({ saved: true });
    }
    const { data: proposal } = await db
      .from("crm_proposals")
      .select(
        "opportunity_id,vendor_id,amount_yen,amount_note,tax_basis,response_due",
      )
      .eq("id", i.proposal_id)
      .single();
    if (!proposal) throw Error("案件を取得できません。");
    const [{ data: deal }, { data: vendor }] = await Promise.all([
      db
        .from("crm_opportunities")
        .select("title,event_date,venue")
        .eq("id", proposal.opportunity_id)
        .single(),
      db
        .from("crm_vendors")
        .select("name,vendor_number")
        .eq("id", proposal.vendor_id)
        .single(),
    ]);
    return privateJson({
      event: deal,
      vendor,
      amount_yen: proposal.amount_yen,
      amount_note: proposal.amount_note,
      tax_basis: proposal.tax_basis,
      due: proposal.response_due,
      answered: !!i.answered_at,
      response: i.response,
      expires: i.expires_at,
    });
  } catch (e) {
    return privateJson(
      {
        error:
          e instanceof z.ZodError
            ? "入力内容をご確認ください。"
            : e instanceof Error
              ? e.message
              : "回答を保存できません。",
      },
      400,
    );
  }
}
