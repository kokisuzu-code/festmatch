import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Workspace from "../../src/app/admin/crm/operations/workspace";
function App() {
  const [p, setP] = useState<Parameters<typeof Workspace>[0] | null>(null);
  useEffect(() => {
    const refresh = () =>
      fetch("/operations-state" + location.search)
        .then((r) => r.json())
        .then(setP);
    void refresh();
    window.addEventListener("crm-refresh", refresh);
    return () => window.removeEventListener("crm-refresh", refresh);
  }, []);
  return (
    <>
      <div
        style={{ background: "#fff2d1", padding: "10px 20px", fontSize: 13 }}
      >
        隔離DBによる操作確認。架空データのみ。Gmail・Googleカレンダー・OpenAIとの通信は行いません。
      </div>
      {p ? <Workspace {...p} /> : <p>データを読み込み中…</p>}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
