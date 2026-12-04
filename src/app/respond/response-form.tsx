"use client";
import { useEffect, useState } from "react";
type Invite = {
  event: { title: string; event_date: string; venue: string };
  vendor: { name: string; vendor_number: number };
  amount_yen: number | null;
  amount_note: string;
  tax_basis: string;
  due: string;
  answered: boolean;
  response: string | null;
  expires: string;
};
async function api(body: unknown) {
  const r = await fetch("/api/crm/vendor-response", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  return d;
}
export default function ResponseForm() {
  const [token, setToken] = useState(""),
    [data, setData] = useState<Invite | null>(null),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  useEffect(() => {
    const t = location.hash.slice(1);
    void api({ token: t })
      .then((d) => {
        setToken(t);
        setData(d);
      })
      .catch((e) => setNotice(e.message));
  }, []);
  return (
    <main className="ops ops-public">
      <h1>出店可否のご回答</h1>
      {notice && <p role="status">{notice}</p>}
      {data && (
        <>
          <h2>{data.event.title}</h2>
          <p>
            {data.vendor.name} 様 / ベンダーID {data.vendor.vendor_number}
          </p>
          <p>
            開催日：{data.event.event_date ?? "未定"}
            <br />
            開催場所：{data.event.venue}
            <br />
            提示金額：
            {data.amount_yen === null
              ? "未定"
              : data.amount_yen.toLocaleString("ja-JP") + "円"}
            （
            {{ inclusive: "税込", exclusive: "税抜", undecided: "税区分未定" }[
              data.tax_basis
            ] ?? "未定"}
            ）<br />
            {data.amount_note}
          </p>
          <p>回答期限：{data.due}</p>
          {data.answered || saved ? (
            <p role="status">
              回答を受け付けました。条件変更は担当者へご連絡ください。
            </p>
          ) : (
            <form
              className="ops-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                setBusy(true);
                setNotice("");
                void api({
                  token,
                  response: f.get("response"),
                  conditions: f.get("conditions"),
                  comment: f.get("comment"),
                })
                  .then(() => setSaved(true))
                  .catch((e) => setNotice(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              <label>
                出店可否
                <select name="response">
                  <option value="available">出店可能</option>
                  <option value="conditional">条件次第で可能</option>
                  <option value="unavailable">出店不可</option>
                </select>
              </label>
              <label>
                希望条件
                <textarea name="conditions" maxLength={2000} />
              </label>
              <label>
                コメント
                <textarea name="comment" maxLength={4000} />
              </label>
              <p>この回答だけで出店契約が確定するものではありません。</p>
              <button disabled={busy}>回答を送信</button>
            </form>
          )}
        </>
      )}
    </main>
  );
}
