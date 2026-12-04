import Link from "next/link";
import { cleanHtml } from "@/lib/crm-mail/content";
import { requireCrmAccess } from "../access";
import MailWorkspace from "./workspace";
import type {
  Mail,
  Template,
  Task,
  Mailbox,
  MailSettings,
  Attachment,
} from "@/lib/crm-mail/model";
import type { Account, Vendor, Deal, Proposal } from "../model";
import "../crm.css";
import "./mail.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "メール・営業活動 | FestMatch CRM",
  robots: { index: false, follow: false },
};
export default async function MailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase, user } = await requireCrmAccess();
  const query = await searchParams;
  const [
    mail,
    templates,
    tasks,
    boxes,
    settings,
    attachments,
    accounts,
    vendors,
    deals,
    proposals,
    received,
  ] = await Promise.all([
    supabase
      .from("crm_mail_messages")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(500),
    supabase
      .from("crm_mail_templates")
      .select("*")
      .order("folder")
      .order("name")
      .limit(500),
    supabase
      .from("crm_tasks")
      .select("*")
      .order("due_at", { ascending: true, nullsFirst: false })
      .limit(500),
    supabase.from("crm_mailboxes").select("*").limit(20),
    supabase
      .from("crm_mail_settings")
      .select("*")
      .eq("owner_id", user.id)
      .maybeSingle(),
    supabase
      .from("crm_mail_attachments")
      .select("id,name,size,mime")
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("crm_accounts").select("*").order("name").limit(1000),
    supabase.from("crm_vendors").select("*").order("vendor_number").limit(1000),
    supabase.from("crm_opportunities").select("*").limit(1000),
    supabase.from("crm_proposals").select("*").limit(1000),
    supabase.from("crm_received_files").select("id,message_id,name,mime,size,part_id,gmail_attachment_id").limit(5000),
  ]);
  if (
    [
      mail,
      templates,
      tasks,
      boxes,
      settings,
      attachments,
      accounts,
      vendors,
      deals,
      proposals,
      received,
    ].some((r) => r.error)
  )
    return (
      <main className="crm">
        <h1>メール・営業活動</h1>
        <p role="alert">
          営業活動用データベースの準備が必要です。既存CRMは引き続き利用できます。
        </p>
        <Link href="/admin/crm">CRMに戻る</Link>
      </main>
    );
  const setup = {
    oauth: !!(
      process.env.GOOGLE_CRM_CLIENT_ID &&
      process.env.GOOGLE_CRM_CLIENT_SECRET &&
      process.env.GOOGLE_CRM_REDIRECT_URI &&
      process.env.CRM_TOKEN_ENCRYPTION_KEY &&
      process.env.CRM_GMAIL_ALLOWED_EMAIL
    ),
    send: process.env.CRM_MAIL_SEND_ENABLED === "true",
    jobs: process.env.CRM_MAIL_JOBS_ENABLED === "true",
  };
  return (
    <MailWorkspace
      userId={user.id}
      initialView={typeof query.view === "string" ? query.view : "inbox"}
      context={{
        account_id: typeof query.account === "string" ? query.account : null,
        vendor_id: typeof query.vendor === "string" ? query.vendor : null,
        opportunity_id: typeof query.deal === "string" ? query.deal : null,
        proposal_id: typeof query.proposal === "string" ? query.proposal : null,
      }}
      mails={(mail.data as Mail[]).map((m) => ({
        ...m,
        body_html: cleanHtml(m.body_html),
      }))}
      templates={(templates.data as Template[]).map((t) => ({
        ...t,
        body_html: cleanHtml(t.body_html),
      }))}
      tasks={tasks.data as Task[]}
      mailboxes={boxes.data as Mailbox[]}
      settings={
        (settings.data
          ? {
              ...settings.data,
              signature_html: cleanHtml(settings.data.signature_html),
            }
          : {
              owner_id: user.id,
              sender_name: "",
              signature_html: "",
              followup_enabled: false,
              followup_days: 5,
              reply_task_enabled: true,
            }) as MailSettings
      }
      attachments={attachments.data as Attachment[]}
      accounts={accounts.data as Account[]}
      vendors={vendors.data as Vendor[]}
      deals={deals.data as Deal[]}
      proposals={proposals.data as Proposal[]}
      receivedFiles={received.data ?? []}
      setup={setup}
    />
  );
}
