"use client";
import { useEffect, useState } from "react";
type Managed = {
  id: string;
  organization: string;
  contact_name: string;
  starts_at: string;
  ends_at: string;
  revision: number;
  slug: string;
  minutes: 15 | 30 | 60;
  status: string;
  sync_state: string;
};
async function api(p: unknown) {
  const r = await fetch("/api/crm/booking", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(p),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error ?? "受付できませんでした。");
  return d;
}
const when = (s: string) =>
  new Date(s).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
function secret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
export default function BookingForm({
  slug = "",
  manage = false,
}: {
  slug?: string;
  manage?: boolean;
}) {
  const [token, setToken] = useState(() => (manage ? "" : secret())),
    [requestId] = useState(() => crypto.randomUUID()),
    [record, setRecord] = useState<Managed | null>(null),
    [day, setDay] = useState(""),
    [minutes, setMinutes] = useState<15 | 30 | 60>(30),
    [slots, setSlots] = useState<string[]>([]),
    [selected, setSelected] = useState(""),
    [title, setTitle] = useState("FestMatch 商談予約"),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  useEffect(() => {
    if (manage) {
      const t = window.location.hash.slice(1);
      if (t)
        void api({ action: "manage", token: t })
          .then((d) => {
            setToken(t);
            setRecord(d);
            setMinutes(d.minutes);
          })
          .catch((e) => setNotice(e.message));
    }
  }, [manage]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "処理できませんでした。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ops ops-public">
      <h1>{manage ? "予約の変更・キャンセル" : title}</h1>
      <p>日時は日本時間です。私的な予定の内容は公開されません。</p>
      {notice && (
        <p role="status" className="ops-notice">
          {notice}
        </p>
      )}
      {manage && record && (
        <section className="ops-panel">
          <h2>
            {record.organization} / {record.contact_name} 様
          </h2>
          <p>
            {when(record.starts_at)} 〜 {when(record.ends_at)}
          </p>
          <p>
            状態：
            {{
              pending: "カレンダー同期待ち",
              confirmed: "予約確定",
              cancelled: "キャンセル",
              failed: "要確認",
            }[record.status] ?? record.status}
          </p>
        </section>
      )}
      {saved ? (
        <section>
          <h2>受付内容を保存しました</h2>
          <p>
            カレンダーへの反映待ちです。受付通知は担当者の確認後にメールでお送りします。下の変更・キャンセルURLを控えてください。
          </p>
          <a href={"/book/manage#" + token}>予約の確認・変更・キャンセル</a>
        </section>
      ) : (
        (!manage || record) &&
        record?.status !== "cancelled" && (
          <>
            <div className="ops-grid">
              <label>
                希望日
                <input
                  type="date"
                  value={day}
                  onChange={(e) => {
                    setDay(e.target.value);
                    setSlots([]);
                    setSelected("");
                  }}
                />
              </label>
              <label>
                商談時間
                <select
                  value={minutes}
                  disabled={manage}
                  onChange={(e) => {
                    setMinutes(Number(e.target.value) as typeof minutes);
                    setSlots([]);
                    setSelected("");
                  }}
                >
                  <option value={15}>15分</option>
                  <option value={30}>30分</option>
                  <option value={60}>60分</option>
                </select>
              </label>
            </div>
            <div className="ops-row">
              <button
                disabled={busy || !day}
                onClick={() =>
                  run(async () => {
                    const d = await api({
                      action: "slots",
                      slug: record?.slug ?? slug,
                      day,
                      minutes,
                    });
                    setTitle(d.title);
                    setSlots(d.slots);
                    setSelected("");
                    if (!d.slots.length)
                      setNotice(
                        "この日の空き枠はありません。別の日をご確認ください。",
                      );
                  })
                }
              >
                空き時間を確認
              </button>
            </div>
            <div className="slots">
              {slots.map((s) => (
                <button
                  key={s}
                  aria-pressed={selected === s}
                  onClick={() => setSelected(s)}
                >
                  {new Date(s).toLocaleTimeString("ja-JP", {
                    timeZone: "Asia/Tokyo",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {selected === s ? " ✓" : ""}
                </button>
              ))}
            </div>
            {manage ? (
              <div className="ops-row">
                <button
                  disabled={busy || !selected}
                  onClick={() =>
                    run(async () => {
                      await api({
                        action: "change",
                        token,
                        revision: record!.revision,
                        starts_at: selected,
                      });
                      setSaved(true);
                    })
                  }
                >
                  この日時へ変更
                </button>
                <button
                  disabled={busy || !record}
                  onClick={() =>
                    run(async () => {
                      if (!window.confirm("この商談予約をキャンセルしますか？"))
                        return;
                      await api({
                        action: "change",
                        token,
                        revision: record!.revision,
                        starts_at: null,
                      });
                      setRecord({ ...record!, status: "cancelled" });
                      setNotice("キャンセルを受け付けました。");
                    })
                  }
                >
                  予約をキャンセル
                </button>
              </div>
            ) : (
              <form
                className="ops-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(async () => {
                    await api({
                      action: "reserve",
                      id: requestId,
                      slug,
                      token,
                      starts_at: selected,
                      minutes,
                      organization: f.get("organization"),
                      contact_name: f.get("contact_name"),
                      email: f.get("email"),
                      notes: f.get("notes"),
                      consent: f.get("consent") === "on",
                    });
                    setSaved(true);
                  });
                }}
              >
                <h2>ご連絡先</h2>
                <label>
                  団体・会社名
                  <input name="organization" maxLength={160} required />
                </label>
                <label>
                  お名前
                  <input name="contact_name" maxLength={100} required />
                </label>
                <label>
                  メールアドレス
                  <input name="email" type="email" maxLength={254} required />
                </label>
                <label>
                  ご相談内容
                  <textarea name="notes" maxLength={2000} />
                </label>
                <label>
                  <input name="consent" type="checkbox" required />
                  予約情報をFestMatchのCRMと担当者のGoogleカレンダーに登録することに同意します。
                </label>
                <button disabled={busy || !selected || !token}>
                  選択した日時で予約
                </button>
              </form>
            )}
          </>
        )
      )}
      <p>
        <small>
          予約の反映に問題がある場合は、FestMatchの担当者へご連絡ください。平日日中の即時対応は行っていません。
        </small>
      </p>
    </main>
  );
}
