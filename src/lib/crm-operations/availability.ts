import type { CalendarSettings } from "./model.ts";
export type Busy = { start: string; end: string };
const min = 60000;
export function dayJst(date: Date) {
  return new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}
export function overlaps(a: number, b: number, c: number, d: number) {
  return a < d && b > c;
}
export function availableSlots(
  settings: Pick<
    CalendarSettings,
    "windows" | "durations" | "buffer_minutes" | "lead_hours" | "horizon_days"
  >,
  day: string,
  duration: number,
  busy: Busy[],
  now = new Date(),
) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !settings.durations.includes(duration as 15 | 30 | 60)
  )
    return [];
  const base = new Date(day + "T00:00:00+09:00");
  if (!Number.isFinite(base.getTime()) || dayJst(base) !== day) return [];
  const weekday = new Date(base.getTime() + 9 * 3600000).getUTCDay(),
    slots = new Set<string>();
  for (const w of settings.windows.filter((w) => w.day === weekday)) {
    const start = Date.parse(`${day}T${w.start}:00+09:00`),
      end = Date.parse(`${day}T${w.end}:00+09:00`);
    for (let t = start; t + duration * min <= end; t += 15 * min) {
      if (
        t < now.getTime() + settings.lead_hours * 3600000 ||
        t > now.getTime() + settings.horizon_days * 86400000
      )
        continue;
      const a = t - settings.buffer_minutes * min,
        b = t + (duration + settings.buffer_minutes) * min;
      if (
        busy.some((x) => overlaps(a, b, Date.parse(x.start), Date.parse(x.end)))
      )
        continue;
      slots.add(new Date(t).toISOString());
    }
  }
  return [...slots].sort();
}
export function stableEventId(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error("Invalid ID");
  return "fm" + id.replaceAll("-", "").toLowerCase();
}
export function invoiceAmounts(
  lines: { quantity: number; unit_yen: number; tax_bps: number }[],
) {
  if (!lines.length || lines.length > 30)
    throw Error("請求明細を1〜30行入力してください。");
  let net = 0,
    tax = 0;
  for (const l of lines) {
    if (
      !Number.isInteger(l.quantity) ||
      l.quantity < 1 ||
      l.quantity > 10000 ||
      !Number.isInteger(l.unit_yen) ||
      l.unit_yen < 0 ||
      ![0, 800, 1000].includes(l.tax_bps)
    )
      throw Error("明細の数量・単価・税率を確認してください。");
    const n = l.quantity * l.unit_yen;
    net += n;
    tax += Math.floor((n * l.tax_bps) / 10000);
  }
  if (net > 2147483647 || tax > 2147483647)
    throw Error("金額が上限を超えています。");
  return { net, tax, total: net + tax };
}
