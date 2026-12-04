import { readBoundedJson } from "@/lib/crm-operations/boundaries";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashState, encryptToken } from "@/lib/crm-mail/crypto";
import {
  publicGuard,
  privateJson,
  publicTokenPattern,
} from "@/lib/crm-operations/public";
import { publicCalendar, slotsFor } from "@/lib/crm-operations/calendar";
import { dayJst } from "@/lib/crm-operations/availability";
import type { Booking, CalendarSettings } from "@/lib/crm-operations/model";
export const maxDuration = 60;
const uuid = z.string().uuid(),
  token = z.string().regex(publicTokenPattern),
  start = z.string().datetime({ offset: true });
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("slots"),
    slug: uuid,
    day: z.string().date(),
    minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  }),
  z.object({
    action: z.literal("reserve"),
    slug: uuid,
    id: uuid,
    token,
    starts_at: start,
    minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    organization: z.string().trim().min(1).max(160),
    contact_name: z.string().trim().min(1).max(100),
    email: z.string().email().max(254),
    notes: z.string().max(2000),
    consent: z.literal(true),
  }),
  z.object({ action: z.literal("manage"), token }),
  z.object({
    action: z.literal("change"),
    token,
    revision: z.number().int().positive(),
    starts_at: start.nullable(),
  }),
]);
export async function POST(request: Request) {
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 12000)
      throw Error("入力が長すぎます。");
    const p = schema.parse(await readBoundedJson(request));
    await publicGuard(
      request,
      "booking-" + p.action,
      p.action === "reserve" ? 5 : 30,
    );
    const db = createAdminClient();
    if (p.action === "slots") {
      const s = await publicCalendar(p.slug);
      return privateJson({
        title: s.title,
        durations: s.durations,
        slots: await slotsFor(s, p.day, p.minutes),
      });
    }
    if (p.action === "reserve") {
      const { data: existing } = await db
        .from("crm_bookings")
        .select("id,status,starts_at,ends_at")
        .eq("id", p.id)
        .eq("manage_hash", hashState(p.token))
        .maybeSingle();
      if (existing) return privateJson(existing);
      const s = await publicCalendar(p.slug);
      const iso = new Date(p.starts_at).toISOString();
      if (!(await slotsFor(s, dayJst(new Date(iso)), p.minutes)).includes(iso))
        throw Error("この時間は予約できません。空き時間を再取得してください。");
      const { data, error } = await db.rpc("crm_booking_reserve", {
        p: {
          ...p,
          starts_at: iso,
          manage_hash: hashState(p.token),
          manage_cipher: encryptToken(p.token),
        },
      });
      if (error)
        throw Error(
          "先に予約が入ったか、受付条件が変わりました。再度ご確認ください。",
        );
      return privateJson({
        id: data.id,
        status: data.status,
        starts_at: data.starts_at,
        ends_at: data.ends_at,
      });
    }
    const { data: row } = await db
      .from("crm_bookings")
      .select("*")
      .eq("manage_hash", hashState(p.token))
      .gt("manage_expires", new Date().toISOString())
      .single();
    if (!row) throw Error("URLが無効か、有効期限が切れています。");
    const b = row as Booking;
    const { data: settings } = await db
      .from("crm_calendar_settings")
      .select("*")
      .eq("owner_id", b.owner_id)
      .single();
    const s = settings as CalendarSettings;
    if (p.action === "manage")
      return privateJson({
        id: b.id,
        status: b.status,
        sync_state: b.sync_state,
        organization: b.organization,
        contact_name: b.contact_name,
        starts_at: b.starts_at,
        ends_at: b.ends_at,
        revision: b.revision,
        slug: s.slug,
        minutes: (Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 60000,
      });
    if (process.env.CRM_PUBLIC_BOOKING_ENABLED !== "true")
      throw Error("現在変更を受け付けられません。担当者へご連絡ください。");
    if (p.starts_at) {
      const iso = new Date(p.starts_at).toISOString();
      if (
        !(
          await slotsFor(
            s,
            dayJst(new Date(iso)),
            (Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 60000,
          )
        ).includes(iso)
      )
        throw Error("この時間は予約できません。");
    }
    const { data, error } = await db.rpc("crm_booking_change", {
      p_hash: hashState(p.token),
      p_revision: p.revision,
      p_start: p.starts_at,
    });
    if (error)
      throw Error(
        "予約が変更されたか、変更できない時間です。再読み込みしてください。",
      );
    return privateJson({
      id: data.id,
      status: data.status,
      revision: data.revision,
    });
  } catch (e) {
    return privateJson(
      {
        error:
          e instanceof z.ZodError
            ? "入力内容をご確認ください。"
            : e instanceof Error
              ? e.message
              : "処理に失敗しました。",
      },
      400,
    );
  }
}
