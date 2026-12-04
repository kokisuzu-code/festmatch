import Link from "next/link";
import { requireCrmAccess } from "../access";
import OperationsWorkspace from "./workspace";
import "../crm.css";
import "../mail/mail.css";
import "./operations.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "営業業務 | FestMatch CRM",
  robots: { index: false, follow: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase, user } = await requireCrmAccess(),
    q = await searchParams;
  const results = await Promise.all([
    supabase.rpc("crm_sales_metrics"),
    supabase.from("crm_accounts").select("*").order("name").limit(1000),
    supabase
      .from("crm_opportunities")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(1000),
    supabase.from("crm_vendors").select("*").order("vendor_number").limit(1000),
    supabase.from("crm_vendor_details").select("*").limit(1000),
    supabase.from("crm_proposals").select("*").limit(1000),
    supabase.from("crm_contracts").select("*").limit(1000),
    supabase
      .from("crm_invoices")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("crm_mail_templates")
      .select("id,name,folder")
      .order("name")
      .limit(500),
    supabase
      .from("crm_mailboxes")
      .select("id,email,active,granted_scopes")
      .limit(20),
    supabase
      .from("crm_calendar_settings")
      .select("*")
      .eq("owner_id", user.id)
      .maybeSingle(),
    supabase
      .from("crm_bookings")
      .select(
        "id,organization,contact_name,starts_at,ends_at,status,sync_state,revision,last_error,opportunity_id",
      )
      .order("starts_at", { ascending: false })
      .limit(500),
    supabase
      .from("crm_documents")
      .select(
        "id,kind,opportunity_id,invoice_id,contract_id,attachment_id,snapshot,created_at,share_expires",
      )
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("crm_document_settings")
      .select("issuer")
      .eq("owner_id", user.id)
      .maybeSingle(),
    supabase
      .from("crm_vendor_invitations")
      .select(
        "id,proposal_id,expires_at,revoked,response,conditions,comment,answered_at,mail_id",
      )
      .order("expires_at", { ascending: false })
      .limit(500),
    supabase
      .from("crm_mail_attachments")
      .select("id,name,mime")
      .in("mime", ["image/png", "image/jpeg"])
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  if (results.some((r) => r.error))
    return (
      <main className="crm">
        <h1>営業業務</h1>
        <p role="alert">
          追加機能のデータベース準備が必要です。既存CRMは引き続き利用できます。
        </p>
        <Link href="/admin/crm">CRMに戻る</Link>
      </main>
    );
  const [
    metrics,
    accounts,
    deals,
    vendors,
    details,
    proposals,
    contracts,
    invoices,
    templates,
    mailboxes,
    calendar,
    bookings,
    documents,
    issuer,
    invitations,
    photos,
  ] = results;
  return (
    <OperationsWorkspace
      userId={user.id}
      initialView={typeof q.view === "string" ? q.view : "home"}
      initialDeal={typeof q.deal === "string" ? q.deal : ""}
      initialAccount={typeof q.account === "string" ? q.account : ""}
      initialVendor={typeof q.vendor === "string" ? q.vendor : ""}
      initialMail={typeof q.mail === "string" ? q.mail : ""}
      metrics={metrics.data}
      accounts={accounts.data ?? []}
      deals={deals.data ?? []}
      vendors={vendors.data ?? []}
      details={details.data ?? []}
      proposals={proposals.data ?? []}
      contracts={contracts.data ?? []}
      invoices={invoices.data ?? []}
      templates={templates.data ?? []}
      mailboxes={mailboxes.data ?? []}
      calendar={calendar.data}
      bookings={bookings.data ?? []}
      documents={documents.data ?? []}
      issuer={issuer.data?.issuer ?? null}
      invitations={invitations.data ?? []}
      photos={photos.data ?? []}
      publicOrigin={process.env.CRM_PUBLIC_ORIGIN ?? ""}
      aiEnabled={
        process.env.CRM_AI_ENABLED === "true" && !!process.env.OPENAI_API_KEY
      }
    />
  );
}
