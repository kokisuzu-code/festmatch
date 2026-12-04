import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import MailWorkspace from "../../src/app/admin/crm/mail/workspace";
function App() {
  const [props, setProps] = useState<
    Parameters<typeof MailWorkspace>[0] | null
  >(null);
  useEffect(() => {
    const refresh = () =>
      fetch("/state" + window.location.search)
        .then((r) => r.json())
        .then(setProps);
    void refresh();
    window.addEventListener("crm-refresh", refresh);
    return () => window.removeEventListener("crm-refresh", refresh);
  }, []);
  return (
    <>
      <div
        style={{ background: "#fff2d1", padding: "10px 20px", fontSize: 13 }}
      >
        隔離DBでの動作確認用です。架空データのみ使用。保存はこのローカルサーバーのDBに反映され、送信は模擬処理です。外部メールは送信しません。
      </div>
      {props ? <MailWorkspace {...props} /> : <p>DBを読み込み中…</p>}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
