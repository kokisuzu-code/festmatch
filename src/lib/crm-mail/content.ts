import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { mergeText, type MergeValues } from "./model.ts";

export const cleanHtml = (html: string) =>
  sanitizeHtml(html, {
    allowedTags: [
      "p",
      "div",
      "br",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "ul",
      "ol",
      "li",
      "blockquote",
      "a",
    ],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["https", "http", "mailto"],
    allowProtocolRelative: false,
  }).replace(/\n/g, "<br>");
export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const plainText = (html: string) =>
  sanitizeHtml(
    html
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(p|div|li|blockquote)>/gi, "\n"),
    { allowedTags: [], allowedAttributes: {} },
  )
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
const address = z
  .string()
  .trim()
  .email()
  .max(254)
  .refine((v) => !/[\r\n]/.test(v));
export const addresses = z.array(address).max(20);
export const linkSchema = z.object({
  account_id: z.string().uuid().nullable(),
  vendor_id: z.string().uuid().nullable(),
  opportunity_id: z.string().uuid().nullable(),
  proposal_id: z.string().uuid().nullable(),
});
export const draftSchema = linkSchema.extend({
  id: z.string().uuid(),
  version: z.number().int().min(0),
  connection_id: z.string().uuid().nullable(),
  to_addresses: z.array(z.string().max(254)).max(20),
  cc_addresses: z.array(z.string().max(254)).max(20),
  bcc_addresses: z.array(z.string().max(254)).max(20),
  subject: z
    .string()
    .max(500)
    .refine((v) => !/[\r\n]/.test(v)),
  body_html: z.string().max(200000),
  attachment_ids: z.array(z.string().uuid()).max(10),
  reply_to_id: z.string().uuid().nullable(),
});
export const templateSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().min(0),
  name: z.string().trim().min(1).max(160),
  folder: z.string().max(100),
  subject: z
    .string()
    .max(500)
    .refine((v) => !/[\r\n]/.test(v)),
  body_html: z.string().max(200000),
  attachment_ids: z.array(z.string().uuid()).max(10),
  favorite: z.boolean(),
});
export function renderContent(
  subject: string,
  body: string,
  values: MergeValues,
) {
  const s = mergeText(subject, values);
  const b = mergeText(cleanHtml(body), values, escapeHtml);
  return {
    subject: s.rendered,
    body_html: cleanHtml(b.rendered),
    missing: [...new Set([...s.missing, ...b.missing])],
  };
}
export function validateSend(m: {
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  subject: string;
  body_html: string;
}) {
  addresses.min(1).parse(m.to_addresses);
  addresses.parse(m.cc_addresses);
  addresses.parse(m.bcc_addresses);
  if (
    m.to_addresses.length + m.cc_addresses.length + m.bcc_addresses.length >
    20
  )
    throw Error("1通の宛先は合計20件までです。");
  if (!m.subject.trim() || /[\r\n]/.test(m.subject) || !plainText(m.body_html))
    throw Error("件名と本文を入力してください。");
  if (
    /\{\{|\}\}|【[^】]*(?:記入|確認)[^】]*】/.test(
      m.subject + " " + m.body_html,
    )
  )
    throw Error("未入力の差し込み項目があります。内容を確認してください。");
}
export type MimeAttachment = { name: string; mime: string; data: Uint8Array };
export function buildMime(
  m: {
    id: string;
    from_address: string;
    to_addresses: string[];
    cc_addresses: string[];
    bcc_addresses: string[];
    subject: string;
    body_html: string;
    internet_message_id: string;
    in_reply_to: string | null;
  },
  files: MimeAttachment[],
) {
  validateSend(m);
  for (const value of [
    m.from_address,
    m.internet_message_id,
    m.in_reply_to ?? "",
  ])
    if (/[\r\n]/.test(value)) throw Error("不正なヘッダーです。");
  address.parse(m.from_address);
  const boundary = "fm_" + m.id.replace(/-/g, "");
  const alt = boundary + "_alt";
  const b64 = (s: string | Uint8Array) =>
    Buffer.from(s)
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? "";
  const headers = [
    `From: ${m.from_address}`,
    `To: ${m.to_addresses.join(", ")}`,
    m.cc_addresses.length ? `Cc: ${m.cc_addresses.join(", ")}` : "",
    m.bcc_addresses.length ? `Bcc: ${m.bcc_addresses.join(", ")}` : "",
    `Subject: =?UTF-8?B?${Buffer.from(m.subject).toString("base64")}?=`,
    `Message-ID: ${m.internet_message_id}`,
    m.in_reply_to
      ? `In-Reply-To: ${m.in_reply_to}\r\nReferences: ${m.in_reply_to}`
      : "",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ].filter(Boolean);
  let raw =
    headers.join("\r\n") +
    `\r\n\r\n--${boundary}\r\nContent-Type: multipart/alternative; boundary="${alt}"\r\n\r\n`;
  for (const [mime, body] of [
    ["text/plain", plainText(m.body_html)],
    ["text/html", cleanHtml(m.body_html)],
  ])
    raw += `--${alt}\r\nContent-Type: ${mime}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body)}\r\n`;
  raw += `--${alt}--\r\n`;
  for (const f of files) {
    const name = encodeURIComponent(f.name).replace(/'/g, "%27");
    raw += `--${boundary}\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename*=UTF-8''${name}\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(f.data)}\r\n`;
  }
  raw += `--${boundary}--\r\n`;
  return Buffer.from(raw).toString("base64url");
}
