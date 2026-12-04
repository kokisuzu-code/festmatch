"use client";
import { useState } from "react";
export default function DocumentDownload() {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  return (
    <main className="ops ops-public">
      <h1>FestMatch 共有書類</h1>
      <p>有効期限内の共有書類をダウンロードできます。</p>
      {notice && <p role="status">{notice}</p>}
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setNotice("");
          try {
            const r = await fetch("/api/crm/document", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token: location.hash.slice(1) }),
            });
            if (!r.ok) throw Error((await r.json()).error);
            const blob = await r.blob(),
              url = URL.createObjectURL(blob),
              a = document.createElement("a");
            const filename = r.headers
              .get("content-disposition")
              ?.split("filename*=UTF-8''")[1];
            a.download = filename
              ? decodeURIComponent(filename)
              : "FestMatch書類.pdf";
            a.href = url;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            setNotice("ダウンロードを開始しました。");
          } catch (e) {
            setNotice(e instanceof Error ? e.message : "取得できません。");
          } finally {
            setBusy(false);
          }
        }}
      >
        PDFをダウンロード
      </button>
    </main>
  );
}
