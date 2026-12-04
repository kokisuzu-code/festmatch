import "server-only";
import { createAdminClient } from "../supabase/admin";
import { accessToken } from "../crm-mail/gmail";
import { decryptToken } from "../crm-mail/crypto";
import { escapeHtml } from "../crm-mail/content";
import { availableSlots, stableEventId, type Busy } from "./availability";
import type { CalendarSettings, Booking } from "./model";
export const calendarScopes = [
  "https://www.googleapis.com/auth/calendar.freebusy",
  "https://www.googleapis.com/auth/calendar.events.owned",
];
export class CalendarError extends Error {
  constructor(public status: number) {
    super("Googleカレンダーとの通信に失敗しました。");
  }
}
export async function calendarRequest<T>(
  token: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const r = await fetch("https://www.googleapis.com/calendar/v3/" + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new CalendarError(r.status);
  return r.status === 204 ? (undefined as T) : r.json();
}
export async function calendarBusy(
  s: CalendarSettings,
  from: string,
  to: string,
): Promise<Busy[]> {
  const db = createAdminClient();
  const { data: box } = await db
    .from("crm_mailboxes")
    .select("active,granted_scopes")
    .eq("id", s.connection_id)
    .eq("owner_id", s.owner_id)
    .single();
  if (
    !box?.active ||
    !calendarScopes.every((x) => box.granted_scopes?.includes(x))
  )
    throw Error("カレンダー接続を確認してください。");
  const token = await accessToken(s.connection_id);
  const ids = [...new Set([s.calendar_id, ...s.busy_calendar_ids])];
  const r = await calendarRequest<{
    calendars: Record<string, { busy: Busy[]; errors?: unknown[] }>;
  }>(token, "freeBusy", "POST", {
    timeMin: from,
    timeMax: to,
    timeZone: "Asia/Tokyo",
    items: ids.map((id) => ({ id })),
  });
  const busy: Busy[] = [];
  for (const id of ids) {
    const c = r.calendars?.[id];
    if (!c || c.errors?.length || !Array.isArray(c.busy))
      throw Error("空き時間を確認できません。");
    busy.push(...c.busy);
  }
  return busy;
}
export async function publicCalendar(slug: string) {
  if (process.env.CRM_PUBLIC_BOOKING_ENABLED !== "true")
    throw Error("予約受付は準備中です。");
  const db = createAdminClient();
  const { data: s, error } = await db
    .from("crm_calendar_settings")
    .select("*")
    .eq("slug", slug)
    .eq("enabled", true)
    .single();
  if (error || !s) throw Error("予約受付は停止中です。");
  return s as CalendarSettings;
}
export async function slotsFor(
  s: CalendarSettings,
  day: string,
  minutes: number,
) {
  const from = new Date(day + "T00:00:00+09:00"),
    to = new Date(from.getTime() + 86400000);
  if (!Number.isFinite(from.getTime())) throw Error("日付を確認してください。");
  const busy = await calendarBusy(
    s,
    new Date(from.getTime() - 7200000).toISOString(),
    new Date(to.getTime() + 7200000).toISOString(),
  );
  const { data: bookings, error } = await createAdminClient()
    .from("crm_bookings")
    .select(
      "status,sync_state,blocked_from,blocked_until,old_blocked_from,old_blocked_until",
    )
    .eq("owner_id", s.owner_id)
    .in("status", ["pending", "confirmed", "cancelled"])
    .limit(10000);
  if (error || (bookings?.length ?? 0) >= 10000)
    throw Error("空き時間を確認できません。");
  for (const b of bookings ?? []) {
    if (b.status === "cancelled" && b.sync_state === "done") continue;
    busy.push({ start: b.blocked_from, end: b.blocked_until });
    if (b.old_blocked_from)
      busy.push({ start: b.old_blocked_from, end: b.old_blocked_until });
  }
  return availableSlots(s, day, minutes, busy);
}
export async function runCalendarWorker() {
  if (process.env.CRM_CALENDAR_SYNC_ENABLED !== "true")
    return { disabled: true };
  const db = createAdminClient();
  const { data, error } = await db.rpc("crm_booking_claim");
  if (error) throw Error("予約キューを取得できません。");
  let synced = 0;
  for (const b of (data ?? []) as Booking[]) {
    try {
      const token = await accessToken(b.connection_id);
      const eventId = stableEventId(b.id),
        base = `calendars/${encodeURIComponent(b.calendar_id)}/events`,
        path = base + "/" + eventId;
      if (b.status === "cancelled") {
        try {
          await calendarRequest(token, path + "?sendUpdates=none", "DELETE");
        } catch (e) {
          if (!(e instanceof CalendarError && [404, 410].includes(e.status)))
            throw e;
        }
      } else {
        const event = {
          id: eventId,
          summary: "FestMatch 商談 / " + b.organization,
          description: `担当者: ${b.contact_name}\nメール: ${b.email}\nCRM予約ID: ${b.id}`,
          start: { dateTime: b.starts_at, timeZone: "Asia/Tokyo" },
          end: { dateTime: b.ends_at, timeZone: "Asia/Tokyo" },
          visibility: "private",
          extendedProperties: {
            private: { festmatchBooking: b.id, revision: String(b.revision) },
          },
        };
        let existing: {
          id: string;
          extendedProperties?: { private?: Record<string, string> };
        } | null = null;
        try {
          existing = await calendarRequest(token, path);
        } catch (e) {
          if (!(e instanceof CalendarError && e.status === 404)) throw e;
        }
        if (existing) {
          if (existing.extendedProperties?.private?.festmatchBooking !== b.id)
            throw Error("Calendar ID collision");
          await calendarRequest(
            token,
            path + "?sendUpdates=none",
            "PUT",
            event,
          );
        } else {
          // Recheck external busy events just before first creation; own retries use the stable event ID.
          const { data: settings, error: settingsError } = await db
            .from("crm_calendar_settings")
            .select("*")
            .eq("owner_id", b.owner_id)
            .single();
          if (settingsError || !settings)
            throw Error("Calendar settings missing");
          const busy = await calendarBusy(
            {
              ...settings,
              connection_id: b.connection_id,
              calendar_id: b.calendar_id,
            },
            b.blocked_from,
            b.blocked_until,
          );
          if (
            busy.some(
              (x) =>
                new Date(x.start) < new Date(b.blocked_until) &&
                new Date(x.end) > new Date(b.blocked_from),
            )
          )
            throw Error("Calendar is no longer free");
          try {
            await calendarRequest(
              token,
              base + "?sendUpdates=none",
              "POST",
              event,
            );
          } catch (e) {
            if (!(e instanceof CalendarError && e.status === 409)) throw e;
            const check = await calendarRequest<{
              extendedProperties?: { private?: Record<string, string> };
            }>(token, path);
            if (check.extendedProperties?.private?.festmatchBooking !== b.id)
              throw Error("Calendar collision");
            await calendarRequest(
              token,
              path + "?sendUpdates=none",
              "PUT",
              event,
            );
          }
        }
      }
      const { error: finishError } = await db.rpc("crm_booking_finish", {
        p_id: b.id,
        p_revision: b.revision,
        p_error: null,
      });
      if (finishError) throw Error("同期結果を保存できません。");
      synced++;
    } catch {
      await db.rpc("crm_booking_finish", {
        p_id: b.id,
        p_revision: b.revision,
        p_error:
          "Googleカレンダーの接続・空き時間・権限を確認し、再試行してください。",
      });
    }
  }
  await prepareBookingNotices();
  return { synced };
}
export async function prepareBookingNotices() {
  const origin = process.env.CRM_PUBLIC_ORIGIN;
  if (!origin) return;
  const db = createAdminClient();
  const { data: items, error } = await db
    .from("crm_booking_notices")
    .select("id,booking_id,revision,kind,due_at")
    .is("message_id", null)
    .eq("superseded", false)
    .limit(20);
  if (error) throw Error("予約通知を取得できません。");
  for (const n of items ?? []) {
    const { data: b } = await db
      .from("crm_bookings")
      .select("*")
      .eq("id", n.booking_id)
      .eq("revision", n.revision)
      .single();
    if (!b) continue;
    const manage =
      new URL("/book/manage", origin).toString() +
      "#" +
      decryptToken(b.manage_cipher);
    const when = new Date(b.starts_at).toLocaleString("ja-JP", {
      timeZone: "Asia/Tokyo",
    });
    const title =
      n.kind === "cancel"
        ? "商談予約のキャンセル"
        : n.kind === "change"
          ? "商談日時変更のご案内"
          : n.kind === "reminder"
            ? "商談前日のご案内"
            : "商談予約の受付完了";
    const text = `${b.organization}\n${b.contact_name} 様\n\n${title}\n日時（日本時間）: ${when}\n\n日程変更・キャンセル: ${manage}\n\nFestMatch`;
    const { error: e } = await db.rpc("crm_booking_notice_draft", {
      p_id: n.id,
      p_subject: title,
      p_body: "<p>" + escapeHtml(text).replaceAll("\n", "<br>") + "</p>",
      p_text: text,
    });
    if (e) throw Error("予約通知の下書きを保存できません。");
  }
}
