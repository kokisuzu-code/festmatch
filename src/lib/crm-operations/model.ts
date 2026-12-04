import { z } from "zod";
export const id = z.string().uuid();
export const linkInput = z.object({
  account_id: id.nullable().default(null),
  vendor_id: id.nullable().default(null),
  opportunity_id: id.nullable().default(null),
  proposal_id: id.nullable().default(null),
});
const short = z.string().trim().max(2000);
export const vendorDetailsSchema = z.object({
  vendor_id: id,
  areas: z.array(z.string().trim().min(1).max(80)).max(47),
  genres: z.array(z.string().trim().min(1).max(80)).max(30),
  vehicle: short,
  menu: short,
  conditions: short,
  experience: short,
  accepting: z.boolean(),
  blocked_dates: z.array(z.string().date()).max(365),
  photo_ids: z.array(id).max(5),
});
export type VendorDetails = z.infer<typeof vendorDetailsSchema>;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const calendarSettingsSchema = z.object({
  connection_id: id,
  enabled: z.boolean(),
  calendar_id: z.string().trim().min(1).max(254),
  busy_calendar_ids: z.array(z.string().trim().min(1).max(254)).min(1).max(10),
  title: z.string().trim().min(1).max(160),
  windows: z
    .array(
      z
        .object({ day: z.number().int().min(0).max(6), start: time, end: time })
        .refine((w) => w.end > w.start, "受付終了は開始より後にしてください。"),
    )
    .max(21),
  durations: z
    .array(z.union([z.literal(15), z.literal(30), z.literal(60)]))
    .min(1)
    .max(3),
  buffer_minutes: z.number().int().min(0).max(120),
  lead_hours: z.number().int().min(1).max(720),
  horizon_days: z.number().int().min(1).max(180),
  reminder_hours: z.number().int().min(1).max(168),
  version: z.number().int().min(0),
});
export type CalendarSettings = z.infer<typeof calendarSettingsSchema> & {
  owner_id: string;
  slug: string;
};
export type Booking = {
  id: string;
  owner_id: string;
  account_id: string | null;
  opportunity_id: string | null;
  lead_id: string | null;
  organization: string;
  contact_name: string;
  email: string;
  notes: string;
  starts_at: string;
  ends_at: string;
  blocked_from: string;
  blocked_until: string;
  old_blocked_from: string | null;
  old_blocked_until: string | null;
  manage_cipher: string;
  manage_expires: string;
  status: "pending" | "confirmed" | "cancelled" | "failed";
  revision: number;
  sync_state: string;
  attempts: number;
  last_error: string | null;
  calendar_id: string;
  connection_id: string;
};
export type ReceivedFile = {
  id: string;
  message_id: string;
  part_id: string;
  gmail_attachment_id: string | null;
  name: string;
  mime: string;
  size: number;
};
export type DocRecord = {
  id: string;
  kind: "proposal" | "invoice" | "contract";
  opportunity_id: string;
  invoice_id: string | null;
  contract_id: string | null;
  attachment_id: string | null;
  snapshot: DocumentSnapshot;
  created_at: string;
  share_expires: string | null;
};
export type DocumentSnapshot = {
  title: string;
  filename: string;
  kind: "proposal" | "invoice" | "contract";
  issued: string;
  recipient: string;
  event: string;
  date: string;
  venue: string;
  lines: string[];
  vendors?: {
    name: string;
    number: number;
    genre: string;
    menu: string;
    conditions: string;
    amount: string;
    response: string;
    photos: string[];
  }[];
  invoice?: import("../../app/admin/crm/invoice-document").InvoiceDocument;
};
export const aiModes = [
  ["sales", "営業メール"],
  ["reply", "返信案"],
  ["mail_summary", "メール要約"],
  ["deal_summary", "商談履歴要約"],
  ["next_action", "次回アクション"],
  ["vendors", "候補ベンダー推薦"],
  ["proposal", "提案書の文章"],
  ["call_notes", "通話メモ整理"],
  ["priority", "タスクの優先順位"],
] as const;
export type AiMode = (typeof aiModes)[number][0];
export const aiOutputSchema = z.object({
  title: z.string().max(200),
  body: z.string().max(16000),
  summary: z.string().max(4000),
  actions: z.array(z.string().max(500)).max(12),
  vendor_ids: z.array(id).max(20),
});
export type AiOutput = z.infer<typeof aiOutputSchema>;
export type TimelineItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  at: string;
  opportunity_id: string | null;
  account_id: string | null;
  vendor_id: string | null;
  proposal_id: string | null;
};
export const timelineLabels: Record<string, string> = {
  email_sent: "メール送信",
  email_received: "メール受信",
  email_draft: "メール下書き",
  phone: "通話",
  meeting: "商談・面談",
  note: "メモ",
  task: "ToDo",
  proposal: "提案",
  contract: "契約",
  invoice: "請求書",
  payment: "入金・返金",
  booking: "商談予約",
  document: "保存書類",
  revenue: "売上計上",
};
export const metricLabels: Record<string, string> = {
  unanswered: "未返信メール",
  today_tasks: "本日のToDo",
  overdue_tasks: "期限超過タスク",
  scheduled: "予約送信待ち",
  failed: "送信失敗・確認待ち",
  today_meetings: "本日の商談予定",
  week_meetings: "今週の商談予定",
  vendor_wait: "ベンダー回答待ち",
  proposal_wait: "提案待ち商談",
  contract_wait: "契約待ち商談",
  unpaid: "未入金請求書",
  monthly_revenue: "月間売上（計上済み）",
};
