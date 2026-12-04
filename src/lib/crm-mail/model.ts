export type MailLink = {
  account_id: string | null;
  vendor_id: string | null;
  opportunity_id: string | null;
  proposal_id: string | null;
};
export type Attachment = {
  id: string;
  name: string;
  size: number;
  mime: string;
};
export type MailStatus =
  | "draft"
  | "scheduled"
  | "processing"
  | "sent"
  | "failed"
  | "cancelled"
  | "received"
  | "uncertain";
export type Mail = MailLink & {
  id: string;
  owner_id: string;
  connection_id: string | null;
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  from_address: string;
  reply_to_addresses?: string[];
  subject: string;
  body_html: string;
  body_text: string;
  attachment_ids: string[];
  status: MailStatus;
  scheduled_at: string | null;
  sent_at: string | null;
  received_at: string | null;
  approved_at: string | null;
  gmail_id: string | null;
  gmail_thread_id: string | null;
  internet_message_id: string;
  reply_to_id: string | null;
  in_reply_to: string | null;
  archived: boolean;
  needs_reply: boolean;
  last_error: string | null;
  attempts: number;
  version: number;
  created_at: string;
  updated_at: string;
};
export type Template = {
  id: string;
  name: string;
  folder: string;
  subject: string;
  body_html: string;
  attachment_ids: string[];
  favorite: boolean;
  updated_at: string;
  updated_by: string;
  version: number;
};
export type Task = MailLink & {
  id: string;
  title: string;
  owner_id: string;
  due_at: string | null;
  priority: "low" | "normal" | "high";
  status: "open" | "done" | "cancelled";
  notes: string;
  source_mail_id: string | null;
  dedupe_key: string | null;
  version: number;
  updated_at: string;
};
export type Mailbox = {
  id: string;
  email: string;
  owner_id: string;
  active: boolean;
  last_sync_at: string | null;
  sync_error: string | null;
};
export type MailSettings = {
  owner_id: string;
  sender_name: string;
  signature_html: string;
  followup_enabled: boolean;
  followup_days: number;
  reply_task_enabled: boolean;
  rules?: Record<string, { enabled: boolean; days: number }>;
};
export const mailStatusLabels: Record<MailStatus, string> = {
  draft: "下書き",
  scheduled: "予約送信待ち",
  processing: "送信処理中",
  sent: "送信済み",
  failed: "送信失敗",
  cancelled: "キャンセル",
  received: "受信",
  uncertain: "送信結果の確認待ち",
};
export const mergeFields = [
  "取引先名",
  "取引先責任者名",
  "ベンダー名",
  "ベンダーID",
  "商談名",
  "イベント名",
  "開催日",
  "開催場所",
  "想定来場者数",
  "出店料",
  "出店台数",
  "回答期限",
  "商談予約URL",
  "提案書URL",
  "契約書URL",
  "請求書URL",
  "営業担当者名",
  "署名",
] as const;
export type MergeValues = Partial<Record<(typeof mergeFields)[number], string>>;
export function mergeText(
  text: string,
  values: MergeValues,
  escape: (value: string) => string = (s) => s,
) {
  const missing = new Set<string>();
  const rendered = text.replace(
    /\{\{\s*([^{}]+?)\s*\}\}/g,
    (match, key: string) => {
      const value = values[key as keyof MergeValues];
      if (value === undefined || value.trim() === "") {
        missing.add(key);
        return match;
      }
      return escape(value);
    },
  );
  return { rendered, missing: [...missing] };
}
export const emptyLink: MailLink = {
  account_id: null,
  vendor_id: null,
  opportunity_id: null,
  proposal_id: null,
};
export function jstInputToIso(input: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input))
    throw Error("日本時間で日時を指定してください。");
  const d = new Date(input + ":00+09:00");
  if (
    !Number.isFinite(d.getTime()) ||
    new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 16) !== input
  )
    throw Error("日時が正しくありません。");
  return d.toISOString();
}
export function isoToJstInput(input: string | null) {
  return input
    ? new Date(new Date(input).getTime() + 9 * 3600000)
        .toISOString()
        .slice(0, 16)
    : "";
}

export const businessRules = [
  ["vendor_wait", "ベンダー回答確認（回答期限未設定時の待機日数）", 5],
  ["proposal_ready", "候補の回答が揃った商談の提案作成", 0],
  ["invoice_create", "契約締結後の請求書発行確認", 0],
  ["payment_overdue", "入金期限超過の確認（猶予日数）", 0],
  ["event_thanks", "イベント終了後のお礼（待機日数）", 0],
  ["next_event", "次回開催確認（翌年同日の何日前・目安）", 60],
] as const;
