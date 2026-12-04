"use client";
import { useState } from "react";
import Link from "next/link";
import BrandMark from "@/components/BrandMark";
import { useRouter } from "next/navigation";
import {
  getTimeline,
  getWorkItems,
  saveVendorDetails,
  saveCalendarSettings,
  retryCalendarBooking,
  linkBooking,
  createOutreach,
  revokeInvitation,
  recordRevenue,
  createInvoice,
  createContract,
} from "./actions";
import {
  saveIssuer,
  prepareDocument,
  shareDocument,
  revokeDocumentShare,
  draftDocumentMail,
} from "./documents";
import { prepareAi, generateAi, aiToDraft } from "./ai";
import { addActivity } from "../actions";
import {
  metricLabels,
  timelineLabels,
  aiModes,
  type AiMode,
  type AiOutput,
  type VendorDetails,
  type CalendarSettings,
  type DocRecord,
  type TimelineItem,
} from "@/lib/crm-operations/model";
import { renderDocumentPdf } from "@/lib/crm-operations/pdf";
import { emptyIssuer, type InvoiceIssuer } from "../invoice-document";
import {
  stages,
  yen,
  type Account,
  type Deal,
  type Vendor,
  type Proposal,
  type Contract,
  type Invoice,
} from "../model";
type WorkItem = {
  id: string;
  title: string;
  body: string;
  at: string | null;
  opportunity_id: string | null;
};
type Props = {
  userId: string;
  initialView: string;
  initialDeal: string;
  initialAccount: string;
  initialVendor: string;
  initialMail: string;
  metrics: {
    counts: Record<string, number>;
    monthly_revenue: number;
    pipeline: { stage: string; count: number; estimated_yen: number }[];
  };
  accounts: Account[];
  deals: Deal[];
  vendors: Vendor[];
  details: VendorDetails[];
  proposals: Proposal[];
  contracts: Contract[];
  invoices: Invoice[];
  templates: { id: string; name: string; folder: string }[];
  mailboxes: {
    id: string;
    email: string;
    active: boolean;
    granted_scopes?: string[];
  }[];
  calendar: CalendarSettings | null;
  bookings: {
    id: string;
    organization: string;
    contact_name: string;
    starts_at: string;
    ends_at: string;
    status: string;
    sync_state: string;
    last_error: string | null;
    opportunity_id: string | null;
  }[];
  documents: DocRecord[];
  issuer: InvoiceIssuer | null;
  invitations: {
    id: string;
    proposal_id: string;
    expires_at: string;
    revoked: boolean;
    response: string | null;
    conditions: string;
    comment: string;
    answered_at: string | null;
    mail_id: string;
  }[];
  photos: { id: string; name: string; mime: string }[];
  publicOrigin: string;
  aiEnabled: boolean;
};
const nav = [
  ["home", "営業ホーム"],
  ["timeline", "活動履歴"],
  ["calendar", "カレンダー・予約"],
  ["outreach", "ベンダー一括打診"],
  ["documents", "書類・請求"],
  ["ai", "AI支援"],
] as const;
const date = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "未設定";
const textArray = (s: string) =>
  s
    .split(/[、,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
export default function OperationsWorkspace(p: Props) {
  const router = useRouter();
  const [view, setView] = useState(p.initialView),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [deal, setDeal] = useState(p.initialDeal),
    [account, setAccount] = useState(p.initialAccount),
    [vendor, setVendor] = useState(p.initialVendor);
  const [metric, setMetric] = useState(""),
    [work, setWork] = useState<WorkItem[]>([]),
    [workPage, setWorkPage] = useState(0),
    [workMore, setWorkMore] = useState(false);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]),
    [timelinePage, setTimelinePage] = useState(0),
    [timelineMore, setTimelineMore] = useState(false),
    [kind, setKind] = useState("all");
  const [cal, setCal] = useState<CalendarSettings>(
    p.calendar ?? {
      owner_id: p.userId,
      slug: "",
      version: 0,
      connection_id: p.mailboxes.find((b) => b.active)?.id ?? "",
      enabled: false,
      calendar_id: "primary",
      busy_calendar_ids: ["primary"],
      title: "FestMatch オンライン商談",
      windows: [
        { day: 1, start: "19:30", end: "20:30" },
        { day: 3, start: "19:30", end: "20:30" },
        { day: 5, start: "19:30", end: "20:30" },
        { day: 6, start: "10:00", end: "17:00" },
        { day: 0, start: "10:00", end: "17:00" },
      ],
      durations: [15, 30, 60],
      buffer_minutes: 15,
      lead_hours: 24,
      horizon_days: 60,
      reminder_hours: 24,
    },
  );
  const [bookingDeal, setBookingDeal] = useState("");
  const [revenueRequest, setRevenueRequest] = useState("");
  const [invoiceRequest, setInvoiceRequest] = useState("");
  const [area, setArea] = useState(""),
    [genre, setGenre] = useState(""),
    [vehicle, setVehicle] = useState(""),
    [experience, setExperience] = useState(""),
    [condition, setCondition] = useState(""),
    [availableOnly, setAvailableOnly] = useState(true),
    [chosen, setChosen] = useState<string[]>([]),
    [editVendor, setEditVendor] = useState<VendorDetails | null>(null);
  const [template, setTemplate] = useState(""),
    [mailbox, setMailbox] = useState(
      p.mailboxes.find((b) => b.active)?.id ?? "",
    ),
    [due, setDue] = useState(""),
    [days, setDays] = useState(14),
    [batchId, setBatchId] = useState("");
  const [issuer, setIssuer] = useState<InvoiceIssuer>(p.issuer ?? emptyIssuer),
    [docKind, setDocKind] = useState<"proposal" | "invoice" | "contract">(
      "proposal",
    ),
    [invoice, setInvoice] = useState(""),
    [contract, setContract] = useState(""),
    [issue, setIssue] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [shareUrl, setShareUrl] = useState(""),
    [docDrafts, setDocDrafts] = useState<Record<string, string>>({});
  const [lines, setLines] = useState([
    { label: "仲介手数料", quantity: 1, unit_yen: 0, tax_bps: 1000 },
  ]);
  const [aiMode, setAiMode] = useState<AiMode>("sales"),
    [instructions, setInstructions] = useState(""),
    [aiPrepared, setAiPrepared] = useState<{
      id: string;
      input_text: string;
    } | null>(null),
    [aiConsent, setAiConsent] = useState(false),
    [aiResult, setAiResult] = useState<AiOutput | null>(null),
    [aiDraft, setAiDraft] = useState("");
  const currentDeal = p.deals.find((d) => d.id === deal),
    currentAccount = p.accounts.find((a) => a.id === currentDeal?.account_id);
  async function run<T extends { ok: boolean; message?: string }>(
    fn: () => Promise<T>,
    done?: (r: T) => void,
  ) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fn();
      if (r.ok) {
        done?.(r);
        setNotice("保存・処理が完了しました。");
        router.refresh();
      } else setNotice(r.message ?? "処理できませんでした。");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "通信に失敗しました。");
    } finally {
      setBusy(false);
    }
  }
  async function loadMetric(key: string, page = 0) {
    await run(
      () => getWorkItems(key, page),
      (r) => {
        if (r.ok) {
          setMetric(key);
          setWork(r.data.items as WorkItem[]);
          setWorkPage(page);
          setWorkMore(r.data.more);
        }
      },
    );
  }
  async function loadTimeline(page = 0) {
    await run(
      () =>
        getTimeline({
          account_id: account || null,
          vendor_id: vendor || null,
          opportunity_id: deal || null,
          proposal_id: null,
          page,
          kind,
        }),
      (r) => {
        if (r.ok) {
          setTimeline(r.data.items as TimelineItem[]);
          setTimelinePage(page);
          setTimelineMore(r.data.more);
        }
      },
    );
  }
  const filteredVendors = p.vendors.filter((v) => {
    const d = p.details.find((x) => x.vendor_id === v.id);
    return (
      (!availableOnly || d?.accepting !== false) &&
      (!currentDeal?.event_date ||
        !d?.blocked_dates.includes(currentDeal.event_date)) &&
      (!area || d?.areas.some((a) => a.includes(area))) &&
      (!genre ||
        [v.category, ...(d?.genres ?? [])].some((g) => g.includes(genre))) &&
      (!vehicle || d?.vehicle.includes(vehicle)) &&
      (!experience || d?.experience.includes(experience)) &&
      (!condition || d?.conditions.includes(condition))
    );
  });
  const dealSelect = (
    <label>
      関連商談
      <select
        value={deal}
        onChange={(e) => {
          setDeal(e.target.value);
          setChosen([]);
          setConfirmed(false);
        }}
      >
        <option value="">商談を選択</option>
        {p.deals.map((d) => (
          <option key={d.id} value={d.id}>
            {d.title}
          </option>
        ))}
      </select>
    </label>
  );
  async function makePdf() {
    await run(
      async () => {
        const r = await prepareDocument({
          kind: docKind,
          opportunity_id: deal,
          invoice_id: invoice || null,
          contract_id: contract || null,
          issue,
          confirmed,
        });
        if (!r.ok) return r;
        const doc = r.data;
        if (!doc.attachment_id) {
          const blob = await renderDocumentPdf(doc.snapshot),
            form = new FormData();
          form.set("document_id", doc.id);
          form.set("file", blob, doc.snapshot.filename);
          const response = await fetch("/api/admin/crm/documents", {
            method: "POST",
            body: form,
          });
          const result = await response.json();
          if (!response.ok) throw Error(result.error);
        }
        return { ok: true as const };
      },
      () => setConfirmed(false),
    );
  }
  return (
    <main className="ops">
      <header className="ops-header">
        <BrandMark href="/admin/crm" />
        <span>営業業務</span>
        <Link href="/admin/crm">CRMに戻る</Link>
        <Link href="/admin/crm/mail">メール</Link>
      </header>
      {notice && (
        <p className="ops-notice" role="status">
          {notice}
        </p>
      )}
      <div className="ops-layout">
        <nav className="ops-nav" aria-label="営業業務メニュー">
          {nav.map(([k, l]) => (
            <button
              key={k}
              aria-current={view === k ? "page" : undefined}
              onClick={() => {
                setView(k);
                setNotice("");
              }}
            >
              {l}
            </button>
          ))}
          <Link href="/admin/crm/mail?view=templates">メールテンプレート</Link>
          <Link href="/admin/crm/mail?view=tasks">ToDo</Link>
        </nav>
        <div className="ops-main">
          {p.deals.length >= 1000 && (
            <p>
              選択肢は最新1,000件までです。ホームの集計件数は全件を対象としています。
            </p>
          )}
          {view === "home" && (
            <>
              <h1>今夜対応する業務</h1>
              <div className="ops-counters">
                {Object.entries(metricLabels).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => loadMetric(key)}
                    disabled={busy}
                  >
                    {label}
                    <strong>
                      {key === "monthly_revenue"
                        ? yen(p.metrics.monthly_revenue)
                        : (p.metrics.counts[key] ?? 0)}
                    </strong>
                  </button>
                ))}
              </div>
              <p>
                <small>
                  月間売上は「売上計上」に登録した確定額です。出店料の取扱総額・見込手数料・入金額とは分けて集計します。商談予定はCRMに登録された予約が対象です。
                </small>
              </p>
              {metric && (
                <section className="ops-panel">
                  <h2>{metricLabels[metric]}</h2>
                  <RecordTable items={work} />
                  <Pager
                    page={workPage}
                    more={workMore}
                    busy={busy}
                    onPage={(n) => loadMetric(metric, n)}
                  />
                </section>
              )}
              <h2>商談パイプライン</h2>
              <table>
                <thead>
                  <tr>
                    <th>ステージ</th>
                    <th>商談数</th>
                    <th>見込手数料</th>
                  </tr>
                </thead>
                <tbody>
                  {p.metrics.pipeline.map((s) => (
                    <tr key={s.stage}>
                      <td>
                        {stages.find((x) => x[0] === s.stage)?.[1] ?? s.stage}
                      </td>
                      <td>
                        <Link href={`/admin/crm?stage=${s.stage}`}>
                          {s.count}
                        </Link>
                      </td>
                      <td>{yen(s.estimated_yen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <details className="ops-panel">
                <summary>売上計上を登録</summary>
                <form
                  className="ops-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const form = e.currentTarget;
                    const requestId = revenueRequest || crypto.randomUUID();
                    setRevenueRequest(requestId);
                    void run(
                      () =>
                        recordRevenue({
                          id: requestId,
                          opportunity_id: deal || null,
                          invoice_id: null,
                          amount_yen: Number(f.get("amount")),
                          recognized_on: f.get("day"),
                          memo: f.get("memo"),
                          confirmed: f.get("confirmed") === "on",
                        }),
                      () => {
                        setRevenueRequest("");
                        form.reset();
                      },
                    );
                  }}
                >
                  {dealSelect}
                  <label>
                    計上日
                    <input name="day" type="date" required />
                  </label>
                  <label>
                    売上額（円・訂正は負数）
                    <input name="amount" type="number" required />
                  </label>
                  <label>
                    計上根拠・メモ
                    <textarea name="memo" required />
                  </label>
                  <label>
                    <input name="confirmed" type="checkbox" required />
                    計上額と根拠を確認しました
                  </label>
                  <button disabled={busy}>売上を登録</button>
                </form>
              </details>
            </>
          )}
          {view === "timeline" && (
            <>
              <h1>統合活動履歴</h1>
              <div className="ops-grid">
                {dealSelect}
                <label>
                  主催者
                  <select
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="">すべて</option>
                    {p.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  ベンダー
                  <select
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                  >
                    <option value="">すべて</option>
                    {p.vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.vendor_number} / {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  活動の種類
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="all">すべて</option>
                    {Object.entries(timelineLabels).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="ops-row">
                <button onClick={() => loadTimeline()} disabled={busy}>
                  履歴を表示
                </button>
              </div>
              <ul className="ops-timeline">
                {timeline.map((a, i) => (
                  <li key={a.kind + a.id + i}>
                    <small>
                      {date(a.at)} / {timelineLabels[a.kind] ?? a.kind}
                    </small>
                    <h2>{a.title}</h2>
                    <p>{a.body}</p>
                    {a.opportunity_id && (
                      <Link href={`/admin/crm?deal=${a.opportunity_id}`}>
                        関連商談を開く
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
              <Pager
                page={timelinePage}
                more={timelineMore}
                busy={busy}
                onPage={loadTimeline}
              />
              <details className="ops-panel">
                <summary>通話・面談・メモを記録</summary>
                <form
                  className="ops-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run(
                      () => addActivity(deal, f),
                      () => void loadTimeline(),
                    );
                  }}
                >
                  <label>
                    活動
                    <select name="kind">
                      <option value="phone">通話</option>
                      <option value="meeting">面談</option>
                      <option value="note">メモ</option>
                    </select>
                  </label>
                  <label>
                    内容
                    <textarea name="body" required maxLength={4000} />
                  </label>
                  <button disabled={busy || !deal}>商談に記録</button>
                </form>
              </details>
            </>
          )}
          {view === "calendar" && (
            <>
              <h1>カレンダー・商談予約</h1>
              <p>
                初期の受付は月・水・金の夜と土日です。日本時間で変更できます。外部ページには空き枠だけを表示します。
              </p>
              <div className="ops-row">
                <Link href="/api/admin/crm/gmail/connect?calendar=1">
                  Googleカレンダーを接続
                </Link>
                {cal.slug && p.publicOrigin && (
                  <a
                    href={`${p.publicOrigin}/book/${cal.slug}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    公開予約ページ
                  </a>
                )}
              </div>
              <details className="ops-panel">
                <summary>受付設定</summary>
                <form
                  className="ops-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      () => saveCalendarSettings(cal),
                      (r) => {
                        if (r.ok) setCal(r.data);
                      },
                    );
                  }}
                >
                  <label>
                    接続アカウント
                    <select
                      value={cal.connection_id}
                      onChange={(e) =>
                        setCal({ ...cal, connection_id: e.target.value })
                      }
                    >
                      <option value="">選択</option>
                      {p.mailboxes.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.email}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    予約を公開
                    <input
                      type="checkbox"
                      checked={cal.enabled}
                      onChange={(e) =>
                        setCal({ ...cal, enabled: e.target.checked })
                      }
                    />
                  </label>
                  <label>
                    予約ページの見出し
                    <input
                      value={cal.title}
                      onChange={(e) =>
                        setCal({ ...cal, title: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    書き込み先カレンダーID
                    <input
                      value={cal.calendar_id}
                      onChange={(e) =>
                        setCal({ ...cal, calendar_id: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    空き時間確認用カレンダーID（1行1件）
                    <textarea
                      value={cal.busy_calendar_ids.join("\n")}
                      onChange={(e) =>
                        setCal({
                          ...cal,
                          busy_calendar_ids: e.target.value.split("\n"),
                        })
                      }
                    />
                  </label>
                  <div className="ops-grid">
                    {(
                      [
                        "buffer_minutes",
                        "lead_hours",
                        "horizon_days",
                        "reminder_hours",
                      ] as const
                    ).map((k, i) => (
                      <label key={k}>
                        {
                          [
                            "予約前後の余裕（分）",
                            "受付締切（時間前）",
                            "受付期間（日先まで）",
                            "リマインド（時間前）",
                          ][i]
                        }
                        <input
                          type="number"
                          value={cal[k]}
                          onChange={(e) =>
                            setCal({ ...cal, [k]: Number(e.target.value) })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <div className="ops-row">
                    {([15, 30, 60] as const).map((n) => (
                      <label key={n}>
                        <input
                          type="checkbox"
                          checked={cal.durations.includes(n)}
                          onChange={(e) =>
                            setCal({
                              ...cal,
                              durations: e.target.checked
                                ? [...cal.durations, n]
                                : cal.durations.filter((x) => x !== n),
                            })
                          }
                        />
                        {n}分
                      </label>
                    ))}
                  </div>
                  {cal.windows.map((w, i) => (
                    <div className="ops-row" key={i}>
                      <select
                        aria-label="曜日"
                        value={w.day}
                        onChange={(e) =>
                          setCal({
                            ...cal,
                            windows: cal.windows.map((x, j) =>
                              j === i
                                ? { ...x, day: Number(e.target.value) }
                                : x,
                            ),
                          })
                        }
                      >
                        {["日", "月", "火", "水", "木", "金", "土"].map(
                          (d, n) => (
                            <option key={d} value={n}>
                              {d}
                            </option>
                          ),
                        )}
                      </select>
                      <input
                        aria-label="受付開始"
                        type="time"
                        value={w.start}
                        onChange={(e) =>
                          setCal({
                            ...cal,
                            windows: cal.windows.map((x, j) =>
                              j === i ? { ...x, start: e.target.value } : x,
                            ),
                          })
                        }
                      />
                      <span>〜</span>
                      <input
                        aria-label="受付終了"
                        type="time"
                        value={w.end}
                        onChange={(e) =>
                          setCal({
                            ...cal,
                            windows: cal.windows.map((x, j) =>
                              j === i ? { ...x, end: e.target.value } : x,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setCal({
                            ...cal,
                            windows: cal.windows.filter((_, j) => j !== i),
                          })
                        }
                      >
                        削除
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setCal({
                        ...cal,
                        windows: [
                          ...cal.windows,
                          { day: 6, start: "10:00", end: "17:00" },
                        ],
                      })
                    }
                  >
                    受付時間を追加
                  </button>
                  <p>
                    予約に伴う通知・リマインドは下書きとして作成されます。メール画面で内容と送信日時を承認してください。
                  </p>
                  <button disabled={busy}>設定を保存</button>
                </form>
              </details>
              <h2>予約一覧</h2>
              <label>
                紐づけ先の商談
                <select
                  value={bookingDeal}
                  onChange={(e) => setBookingDeal(e.target.value)}
                >
                  <option value="">選択してください</option>
                  {p.deals.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="ops-table">
                <table>
                  <thead>
                    <tr>
                      <th>日時</th>
                      <th>主催者・担当者</th>
                      <th>状態</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.bookings.map((b) => (
                      <tr key={b.id}>
                        <td>{date(b.starts_at)}</td>
                        <td>
                          {b.organization} / {b.contact_name}
                        </td>
                        <td>
                          {{
                            confirmed: "確定",
                            pending: "同期待ち",
                            cancelled: "キャンセル",
                            failed: "失敗",
                          }[b.status] ?? b.status}{" "}
                          / {b.sync_state}
                          <p>{b.last_error}</p>
                        </td>
                        <td>
                          <button
                            disabled={busy || !bookingDeal}
                            onClick={() =>
                              run(() => linkBooking(b.id, bookingDeal))
                            }
                          >
                            選択した商談に紐づけ
                          </button>
                          {b.sync_state === "failed" && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                run(() => retryCalendarBooking(b.id))
                              }
                            >
                              同期を再試行
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {view === "outreach" && (
            <>
              <h1>ベンダー一括打診</h1>
              <p>
                選択したベンダーごとに個別の下書きと回答URLを作成します。送信前にメール画面で宛先・本文を確認してください。
              </p>
              {dealSelect}
              <div className="ops-grid">
                {[
                  [area, setArea, "対応エリア"],
                  [genre, setGenre, "ジャンル"],
                  [vehicle, setVehicle, "車両情報"],
                  [experience, setExperience, "過去実績"],
                  [condition, setCondition, "出店条件"],
                ].map(([v, set, label]) => (
                  <label key={label as string}>
                    {label as string}
                    <input
                      value={v as string}
                      onChange={(e) =>
                        (set as (s: string) => void)(e.target.value)
                      }
                    />
                  </label>
                ))}
              </div>
              <div className="ops-row">
                <label>
                  <input
                    type="checkbox"
                    checked={availableOnly}
                    onChange={(e) => setAvailableOnly(e.target.checked)}
                  />
                  受付中のベンダーのみ
                </label>
                <span>
                  {currentDeal?.event_date
                    ? "開催日 " +
                      currentDeal.event_date +
                      " の不可日登録も除外します。"
                    : "開催日のある商談を選ぶと不可日を除外します。"}
                </span>
              </div>
              <div className="ops-table">
                <table>
                  <thead>
                    <tr>
                      <th>選択</th>
                      <th>ID・ベンダー</th>
                      <th>ジャンル</th>
                      <th>対応エリア</th>
                      <th>情報</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredVendors.map((v) => {
                      const d = p.details.find((x) => x.vendor_id === v.id);
                      return (
                        <tr key={v.id}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={v.name + "を選択"}
                              checked={chosen.includes(v.id)}
                              onChange={(e) =>
                                setChosen(
                                  e.target.checked
                                    ? [...chosen, v.id]
                                    : chosen.filter((x) => x !== v.id),
                                )
                              }
                            />
                          </td>
                          <td>
                            {v.vendor_number} / {v.name}
                            <br />
                            {v.email || "メール未登録"}
                          </td>
                          <td>{v.category}</td>
                          <td>{d?.areas.join("、") || "未登録"}</td>
                          <td>
                            <button
                              onClick={() =>
                                setEditVendor(
                                  d ?? {
                                    vendor_id: v.id,
                                    areas: [],
                                    genres: [],
                                    vehicle: "",
                                    menu: "",
                                    conditions: "",
                                    experience: "",
                                    accepting: true,
                                    blocked_dates: [],
                                    photo_ids: [],
                                  },
                                )
                              }
                            >
                              出店情報を編集
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {editVendor && (
                <section className="ops-panel">
                  <h2>ベンダー出店情報</h2>
                  <form
                    className="ops-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(
                        () => saveVendorDetails(editVendor),
                        () => setEditVendor(null),
                      );
                    }}
                  >
                    <div className="ops-grid">
                      <label>
                        対応エリア（カンマ区切り）
                        <input
                          value={editVendor.areas.join(",")}
                          onChange={(e) =>
                            setEditVendor({
                              ...editVendor,
                              areas: textArray(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        ジャンル（カンマ区切り）
                        <input
                          value={editVendor.genres.join(",")}
                          onChange={(e) =>
                            setEditVendor({
                              ...editVendor,
                              genres: textArray(e.target.value),
                            })
                          }
                        />
                      </label>
                    </div>
                    {(
                      ["vehicle", "menu", "conditions", "experience"] as const
                    ).map((k, i) => (
                      <label key={k}>
                        {
                          [
                            "車両情報",
                            "メニュー",
                            "出店条件",
                            "過去の出店実績",
                          ][i]
                        }
                        <textarea
                          value={editVendor[k]}
                          onChange={(e) =>
                            setEditVendor({
                              ...editVendor,
                              [k]: e.target.value,
                            })
                          }
                        />
                      </label>
                    ))}
                    <label>
                      出店できない日（1行1件 YYYY-MM-DD）
                      <textarea
                        value={editVendor.blocked_dates.join("\n")}
                        onChange={(e) =>
                          setEditVendor({
                            ...editVendor,
                            blocked_dates: e.target.value
                              .split("\n")
                              .filter(Boolean),
                          })
                        }
                      />
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={editVendor.accepting}
                        onChange={(e) =>
                          setEditVendor({
                            ...editVendor,
                            accepting: e.target.checked,
                          })
                        }
                      />
                      新規出店の受付中
                    </label>
                    <fieldset>
                      <legend>
                        提案書に使う画像（メール添付でアップロード済みの画像）
                      </legend>
                      {p.photos.map((f) => (
                        <label key={f.id}>
                          <input
                            type="checkbox"
                            checked={editVendor.photo_ids.includes(f.id)}
                            onChange={(e) =>
                              setEditVendor({
                                ...editVendor,
                                photo_ids: e.target.checked
                                  ? [...editVendor.photo_ids, f.id]
                                  : editVendor.photo_ids.filter(
                                      (x) => x !== f.id,
                                    ),
                              })
                            }
                          />
                          {f.name}
                        </label>
                      ))}
                    </fieldset>
                    <div className="ops-row">
                      <button disabled={busy}>保存</button>
                      <button type="button" onClick={() => setEditVendor(null)}>
                        閉じる
                      </button>
                    </div>
                  </form>
                </section>
              )}
              <section className="ops-panel">
                <h2>選択中 {chosen.length} 件 / 最大20件</h2>
                <div className="ops-grid">
                  <label>
                    テンプレート
                    <select
                      value={template}
                      onChange={(e) => setTemplate(e.target.value)}
                    >
                      <option value="">選択</option>
                      {p.templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.folder} / {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    送信元
                    <select
                      value={mailbox}
                      onChange={(e) => setMailbox(e.target.value)}
                    >
                      <option value="">選択</option>
                      {p.mailboxes
                        .filter((b) => b.active)
                        .map((b) => (
                          <option value={b.id} key={b.id}>
                            {b.email}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    回答期限
                    <input
                      type="date"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </label>
                  <label>
                    URLの最大有効日数
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value))}
                    />
                  </label>
                </div>
                <div className="ops-row">
                  <button
                    disabled={
                      busy ||
                      !deal ||
                      !chosen.length ||
                      chosen.length > 20 ||
                      !template ||
                      !due ||
                      !mailbox
                    }
                    onClick={() => {
                      const requestId = batchId || crypto.randomUUID();
                      setBatchId(requestId);
                      void run(
                        () =>
                          createOutreach({
                            batch_id: requestId,
                            opportunity_id: deal,
                            vendor_ids: chosen,
                            template_id: template,
                            connection_id: mailbox,
                            due,
                            days,
                          }),
                        () => {
                          setChosen([]);
                          setBatchId("");
                        },
                      );
                    }}
                  >
                    個別の下書きを作成
                  </button>
                  <Link href="/admin/crm/mail?view=draft">
                    下書きを確認・承認する
                  </Link>
                </div>
              </section>
              <h2>回答状況</h2>
              <div className="ops-table">
                <table>
                  <thead>
                    <tr>
                      <th>商談・ベンダー</th>
                      <th>回答</th>
                      <th>希望条件・コメント</th>
                      <th>有効期限</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.invitations
                      .filter(
                        (i) =>
                          !deal ||
                          p.proposals.find((x) => x.id === i.proposal_id)
                            ?.opportunity_id === deal,
                      )
                      .map((i) => {
                        const proposal = p.proposals.find(
                          (x) => x.id === i.proposal_id,
                        );
                        return (
                          <tr key={i.id}>
                            <td>
                              {
                                p.deals.find(
                                  (d) => d.id === proposal?.opportunity_id,
                                )?.title
                              }
                              <br />
                              {
                                p.vendors.find(
                                  (v) => v.id === proposal?.vendor_id,
                                )?.name
                              }
                            </td>
                            <td>
                              {i.revoked
                                ? "URL無効"
                                : i.response
                                  ? ({
                                      available: "出店可能",
                                      conditional: "条件次第",
                                      unavailable: "出店不可",
                                    }[i.response] ?? i.response)
                                  : "回答待ち"}
                            </td>
                            <td>
                              {i.conditions}
                              <br />
                              {i.comment}
                            </td>
                            <td>{date(i.expires_at)}</td>
                            <td>
                              <button
                                disabled={busy || i.revoked}
                                onClick={() =>
                                  run(() => revokeInvitation(i.id))
                                }
                              >
                                URLを無効化
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {view === "documents" && (
            <>
              <h1>書類・請求</h1>
              {dealSelect}
              <p>
                商談に登録された情報から作成し、PDFを非公開保存します。請求額・請求先・算定対象は確認済みの入力値を使います。
              </p>
              <details className="ops-panel">
                <summary>請求書の発行者・振込先</summary>
                <form
                  className="ops-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(() => saveIssuer(issuer));
                  }}
                >
                  <div className="ops-grid">
                    {Object.entries({
                      name: "発行者名",
                      address: "発行者住所",
                      email: "連絡先メール",
                      registration: "登録番号（任意）",
                      bank: "銀行名",
                      branch: "支店名",
                      account: "口座番号（7桁）",
                      accountName: "口座名義",
                    }).map(([k, l]) => (
                      <label key={k}>
                        {l}
                        <input
                          value={issuer[k as keyof InvoiceIssuer]}
                          onChange={(e) =>
                            setIssuer({ ...issuer, [k]: e.target.value })
                          }
                        />
                      </label>
                    ))}
                    <label>
                      口座種別
                      <select
                        value={issuer.accountType}
                        onChange={(e) =>
                          setIssuer({
                            ...issuer,
                            accountType: e.target.value as "普通" | "当座",
                          })
                        }
                      >
                        <option>普通</option>
                        <option>当座</option>
                      </select>
                    </label>
                  </div>
                  <button disabled={busy}>発行者情報を保存</button>
                </form>
              </details>
              <details className="ops-panel">
                <summary>契約・請求明細を登録</summary>
                <div className="ops-row">
                  <button
                    disabled={busy || !deal}
                    onClick={() =>
                      run(
                        () => createContract(deal, "parent"),
                        (r) => {
                          if (r.ok) setContract(r.data.id);
                        },
                      )
                    }
                  >
                    この商談に契約の下書きを作る
                  </button>
                  <small>契約を締結する操作ではありません。</small>
                </div>
                <form
                  className="ops-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    const requestId = invoiceRequest || crypto.randomUUID();
                    setInvoiceRequest(requestId);
                    void run(
                      () =>
                        createInvoice({
                          id: requestId,
                          contract_id: f.get("contract_id"),
                          billing_party: f.get("billing_party"),
                          billing_email: f.get("billing_email"),
                          service_code: f.get("service_code"),
                          due_date: f.get("due_date"),
                          fee_basis: f.get("fee_basis"),
                          lines,
                          confirmed: f.get("confirmed") === "on",
                        }),
                      (r) => {
                        if (r.ok) {
                          setInvoice(r.data.id);
                          setDocKind("invoice");
                          setInvoiceRequest("");
                          form.reset();
                        }
                      },
                    );
                  }}
                >
                  <label>
                    契約
                    <select
                      name="contract_id"
                      required
                      value={contract}
                      onChange={(e) => setContract(e.target.value)}
                    >
                      <option value="">選択</option>
                      {p.contracts
                        .filter((c) => c.opportunity_id === deal)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.contract_no}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="ops-grid">
                    <label>
                      請求先
                      <input
                        key={deal + "name"}
                        name="billing_party"
                        defaultValue={currentAccount?.name}
                        required
                      />
                    </label>
                    <label>
                      請求先メール
                      <input
                        key={deal + "email"}
                        name="billing_email"
                        type="email"
                        defaultValue={currentAccount?.email}
                        required
                      />
                    </label>
                    <label>
                      件名
                      <input
                        name="service_code"
                        defaultValue="キッチンカー出店仲介料"
                        required
                      />
                    </label>
                    <label>
                      支払期限
                      <input type="date" name="due_date" required />
                    </label>
                  </div>
                  <label>
                    手数料の算定対象・条件
                    <textarea
                      name="fee_basis"
                      required
                      placeholder="例：合意済みの出店料を算定対象とする。負担者・税区分・手数料率を記載。"
                    />
                  </label>
                  {lines.map((l, i) => (
                    <div className="ops-row" key={i}>
                      <input
                        aria-label="明細名"
                        value={l.label}
                        onChange={(e) =>
                          setLines(
                            lines.map((x, j) =>
                              j === i ? { ...x, label: e.target.value } : x,
                            ),
                          )
                        }
                      />
                      <input
                        aria-label="数量"
                        type="number"
                        value={l.quantity}
                        min={1}
                        onChange={(e) =>
                          setLines(
                            lines.map((x, j) =>
                              j === i
                                ? { ...x, quantity: Number(e.target.value) }
                                : x,
                            ),
                          )
                        }
                      />
                      <input
                        aria-label="税抜単価"
                        type="number"
                        value={l.unit_yen}
                        min={0}
                        onChange={(e) =>
                          setLines(
                            lines.map((x, j) =>
                              j === i
                                ? { ...x, unit_yen: Number(e.target.value) }
                                : x,
                            ),
                          )
                        }
                      />
                      <select
                        aria-label="税率"
                        value={l.tax_bps}
                        onChange={(e) =>
                          setLines(
                            lines.map((x, j) =>
                              j === i
                                ? { ...x, tax_bps: Number(e.target.value) }
                                : x,
                            ),
                          )
                        }
                      >
                        <option value={1000}>10%</option>
                        <option value={800}>8%</option>
                        <option value={0}>0%</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setLines(lines.filter((_, j) => j !== i))
                        }
                      >
                        削除
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setLines([
                        ...lines,
                        { label: "", quantity: 1, unit_yen: 0, tax_bps: 1000 },
                      ])
                    }
                  >
                    明細を追加
                  </button>
                  <p>
                    合計（税込）{" "}
                    {yen(
                      lines.reduce(
                        (n, l) =>
                          n +
                          l.quantity * l.unit_yen +
                          Math.floor(
                            (l.quantity * l.unit_yen * l.tax_bps) / 10000,
                          ),
                        0,
                      ),
                    )}
                  </p>
                  <label>
                    <input type="checkbox" name="confirmed" required />
                    請求先・算定対象・金額・税区分を確認しました
                  </label>
                  <button disabled={busy || !deal}>請求書の下書きを登録</button>
                </form>
              </details>
              <section className="ops-panel">
                <h2>PDF生成・保存</h2>
                <div className="ops-grid">
                  <label>
                    書類
                    <select
                      value={docKind}
                      onChange={(e) => {
                        setDocKind(e.target.value as typeof docKind);
                        setConfirmed(false);
                      }}
                    >
                      <option value="proposal">提案書</option>
                      <option value="invoice">請求書</option>
                      <option value="contract">契約内容確認書</option>
                    </select>
                  </label>
                  {docKind === "invoice" && (
                    <label>
                      請求書
                      <select
                        value={invoice}
                        onChange={(e) => {
                          setInvoice(e.target.value);
                          setConfirmed(false);
                        }}
                      >
                        <option value="">選択</option>
                        {p.invoices.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.invoice_no} / {i.billing_party} /{" "}
                            {yen(i.total_yen)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {docKind === "contract" && (
                    <label>
                      契約
                      <select
                        value={contract}
                        onChange={(e) => setContract(e.target.value)}
                      >
                        <option value="">選択</option>
                        {p.contracts
                          .filter((c) => c.opportunity_id === deal)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.contract_no}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>
                {docKind === "invoice" && (
                  <label>
                    <input
                      type="checkbox"
                      checked={issue}
                      onChange={(e) => {
                        setIssue(e.target.checked);
                        setConfirmed(false);
                      }}
                    />
                    確認済みの請求書を正式発行する（未選択なら下書きPDF）
                  </label>
                )}
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  対象商談・金額・書類内容を確認しました
                </label>
                <button
                  disabled={busy || !deal || !confirmed}
                  onClick={makePdf}
                >
                  PDFを作成・保存
                </button>
              </section>
              {shareUrl && (
                <p>
                  共有URL（有効期限7日・URLを知る相手のみ閲覧可）：
                  <a href={shareUrl} target="_blank" rel="noreferrer">
                    書類を開く
                  </a>
                </p>
              )}
              <div className="ops-table">
                <table>
                  <thead>
                    <tr>
                      <th>書類</th>
                      <th>商談</th>
                      <th>作成日</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.documents
                      .filter((d) => !deal || d.opportunity_id === deal)
                      .map((d) => (
                        <tr key={d.id}>
                          <td>{d.snapshot.title}</td>
                          <td>
                            {
                              p.deals.find((x) => x.id === d.opportunity_id)
                                ?.title
                            }
                          </td>
                          <td>{date(d.created_at)}</td>
                          <td>
                            {d.attachment_id ? (
                              <>
                                <a
                                  href={`/api/admin/crm/mail-attachments?id=${d.attachment_id}`}
                                >
                                  PDFを取得
                                </a>{" "}
                                <button
                                  disabled={busy}
                                  onClick={() => {
                                    const draftId =
                                      docDrafts[d.id] ?? crypto.randomUUID();
                                    setDocDrafts({
                                      ...docDrafts,
                                      [d.id]: draftId,
                                    });
                                    void run(
                                      () => draftDocumentMail(d.id, draftId),
                                      (r) => {
                                        if (r.ok)
                                          router.push(
                                            "/admin/crm/mail?view=draft",
                                          );
                                      },
                                    );
                                  }}
                                >
                                  メールに添付
                                </button>
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    run(
                                      () => shareDocument(d.id, 7),
                                      (r) => {
                                        if (r.ok) setShareUrl(r.data.url);
                                      },
                                    )
                                  }
                                >
                                  7日間の共有URL
                                </button>
                                {d.share_expires && (
                                  <button
                                    disabled={busy}
                                    onClick={() =>
                                      run(() => revokeDocumentShare(d.id))
                                    }
                                  >
                                    共有を解除
                                  </button>
                                )}
                              </>
                            ) : (
                              <span>PDF生成待ち</span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {view === "ai" && (
            <>
              <h1>AIによる営業支援</h1>
              <p>
                生成結果は候補です。事実・金額・条件を確認してから採用してください。AIがメールを送信したり、契約・請求を確定したりすることはありません。
              </p>
              {!p.aiEnabled && (
                <p role="status">
                  AI接続は未設定です。対象情報の確認まで行えます。
                </p>
              )}
              <div className="ops-grid">
                {dealSelect}
                <label>
                  支援内容
                  <select
                    value={aiMode}
                    onChange={(e) => {
                      setAiMode(e.target.value as AiMode);
                      setAiPrepared(null);
                      setAiResult(null);
                      setAiConsent(false);
                    }}
                  >
                    {aiModes.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {p.initialMail && <p>選択したメールも対象に含めます。</p>}
              <label>
                依頼内容・整理したい通話メモ
                <textarea
                  maxLength={4000}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="例：次に主催者へ確認する事項を整理してください。"
                />
              </label>
              <div className="ops-row">
                <button
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        prepareAi({
                          mode: aiMode,
                          opportunity_id: deal || null,
                          mail_id: p.initialMail || null,
                          instructions,
                        }),
                      (r) => {
                        if (r.ok) {
                          setAiPrepared(r.data);
                          setAiResult(null);
                          setAiConsent(false);
                          setAiDraft("");
                        }
                      },
                    )
                  }
                >
                  AIへ渡す情報を確認
                </button>
              </div>
              {aiPrepared && (
                <section className="ops-panel">
                  <h2>OpenAIへ送信する情報</h2>
                  <pre>{aiPrepared.input_text}</pre>
                  <label>
                    <input
                      type="checkbox"
                      checked={aiConsent}
                      onChange={(e) => setAiConsent(e.target.checked)}
                    />
                    上記の情報をOpenAIへ送信して生成することを確認しました
                  </label>
                  <button
                    disabled={busy || !aiConsent || !p.aiEnabled}
                    onClick={() =>
                      run(
                        () => generateAi(aiPrepared.id, aiConsent),
                        (r) => {
                          if (r.ok) setAiResult(r.data);
                        },
                      )
                    }
                  >
                    生成する
                  </button>
                </section>
              )}
              {aiResult && (
                <section className="ops-panel">
                  <h2>{aiResult.title}</h2>
                  <pre>{aiResult.body}</pre>
                  <p>{aiResult.summary}</p>
                  <ul>
                    {aiResult.actions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                  {aiResult.vendor_ids.map((id) => (
                    <p key={id}>
                      候補：{p.vendors.find((v) => v.id === id)?.vendor_number}{" "}
                      / {p.vendors.find((v) => v.id === id)?.name}
                    </p>
                  ))}
                  <button
                    disabled={busy}
                    onClick={() => {
                      const draftId = aiDraft || crypto.randomUUID();
                      setAiDraft(draftId);
                      void run(
                        () => aiToDraft(aiPrepared!.id, draftId),
                        (r) => {
                          if (r.ok) router.push("/admin/crm/mail?view=draft");
                        },
                      );
                    }}
                  >
                    結果をメールの下書きにする
                  </button>
                  <p>
                    <small>
                      メール画面で編集・プレビュー・送信承認を行えます。
                    </small>
                  </p>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
function Pager({
  page,
  more,
  busy,
  onPage,
}: {
  page: number;
  more: boolean;
  busy: boolean;
  onPage: (n: number) => void;
}) {
  return (
    <div className="ops-row">
      <button disabled={page === 0 || busy} onClick={() => onPage(page - 1)}>
        前へ
      </button>
      <span>{page + 1}ページ</span>
      <button disabled={!more || busy} onClick={() => onPage(page + 1)}>
        次へ
      </button>
    </div>
  );
}
function RecordTable({ items }: { items: WorkItem[] }) {
  return (
    <div className="ops-table">
      <table>
        <thead>
          <tr>
            <th>対象</th>
            <th>内容</th>
            <th>日時・期限</th>
            <th>商談</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r, i) => (
            <tr key={r.id + i}>
              <td>{r.title}</td>
              <td>{r.body}</td>
              <td>{date(r.at)}</td>
              <td>
                {r.opportunity_id ? (
                  <Link href={`/admin/crm?deal=${r.opportunity_id}`}>
                    商談を開く
                  </Link>
                ) : (
                  "未分類"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!items.length && <p>該当するレコードはありません。</p>}
    </div>
  );
}
