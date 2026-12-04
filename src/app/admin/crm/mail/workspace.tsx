"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import RichEditor from "./editor";
import { replyRecipients } from "@/lib/crm-mail/delivery";
import {
  saveDraft,
  saveTemplate,
  seedTemplates,
  mailCommand,
  linkMail,
  saveTask,
  saveSettings,
  disconnectGmail,
  syncGmail,
  previewTemplate,
} from "./actions";
import {
  businessRules,
  emptyLink,
  mailStatusLabels,
  mergeFields,
  jstInputToIso,
  isoToJstInput,
  type Mail,
  type Template,
  type Task,
  type Mailbox,
  type MailSettings,
  type MailLink,
  type Attachment,
} from "@/lib/crm-mail/model";
import type { Account, Vendor, Deal, Proposal } from "../model";
type Props = {
  receivedFiles?: import("@/lib/crm-operations/model").ReceivedFile[];
  userId: string;
  initialView: string;
  context: MailLink;
  mails: Mail[];
  templates: Template[];
  tasks: Task[];
  mailboxes: Mailbox[];
  settings: MailSettings;
  attachments: Attachment[];
  accounts: Account[];
  vendors: Vendor[];
  deals: Deal[];
  proposals: Proposal[];
  setup: { oauth: boolean; send: boolean; jobs: boolean };
};
type Draft = MailLink & {
  id: string;
  version: number;
  connection_id: string | null;
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  subject: string;
  body_html: string;
  attachment_ids: string[];
  reply_to_id: string | null;
};
const folders = [
  ["inbox", "受信トレイ"],
  ["unanswered", "未返信"],
  ["sent", "送信済み"],
  ["scheduled", "予約送信"],
  ["draft", "下書き"],
  ["failed", "送信失敗"],
  ["unclassified", "未分類"],
  ["cancelled", "キャンセル"],
  ["archive", "アーカイブ"],
] as const;
const formatDate = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "未設定";
const payload = (d: Draft) => JSON.stringify({ ...d, version: 0 });
function ContextFields({
  value,
  change,
  accounts,
  vendors,
  deals,
  proposals,
}: {
  value: MailLink;
  change: (v: MailLink) => void;
  accounts: Account[];
  vendors: Vendor[];
  deals: Deal[];
  proposals: Proposal[];
}) {
  const normalize = (l: MailLink) => {
    const p = proposals.find((x) => x.id === l.proposal_id);
    const d = deals.find(
      (x) => x.id === (p?.opportunity_id ?? l.opportunity_id),
    );
    return {
      ...l,
      proposal_id: p?.id ?? null,
      opportunity_id: d?.id ?? null,
      account_id: d?.account_id ?? l.account_id,
      vendor_id: p?.vendor_id ?? l.vendor_id,
    };
  };
  return (
    <div className="mail-context">
      <label>
        主催者
        <select
          value={value.account_id ?? ""}
          onChange={(e) =>
            change({
              ...value,
              account_id: e.target.value || null,
              opportunity_id: null,
              proposal_id: null,
            })
          }
        >
          <option value="">未分類</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        商談
        <select
          value={value.opportunity_id ?? ""}
          onChange={(e) => {
            const d = deals.find((d) => d.id === e.target.value);
            change({
              ...value,
              opportunity_id: d?.id ?? null,
              account_id: d?.account_id ?? value.account_id,
              proposal_id: null,
            });
          }}
        >
          <option value="">紐づけなし</option>
          {deals
            .filter(
              (d) => !value.account_id || d.account_id === value.account_id,
            )
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
        </select>
      </label>
      <label>
        ベンダー
        <select
          value={value.vendor_id ?? ""}
          onChange={(e) =>
            change({
              ...value,
              vendor_id: e.target.value || null,
              proposal_id: null,
            })
          }
        >
          <option value="">紐づけなし</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.vendor_number} / {v.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        提案
        <select
          value={value.proposal_id ?? ""}
          onChange={(e) =>
            change(normalize({ ...value, proposal_id: e.target.value || null }))
          }
        >
          <option value="">紐づけなし</option>
          {proposals
            .filter(
              (p) =>
                (!value.opportunity_id ||
                  p.opportunity_id === value.opportunity_id) &&
                (!value.vendor_id || p.vendor_id === value.vendor_id),
            )
            .map((p) => (
              <option key={p.id} value={p.id}>
                {deals.find((d) => d.id === p.opportunity_id)?.title} /{" "}
                {vendors.find((v) => v.id === p.vendor_id)?.name}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
}

function AttachmentList({
  ids,
  remove,
  files,
}: {
  ids: string[];
  remove?: (id: string) => void;
  files: Attachment[];
}) {
  return (
    <ul className="mail-attachments">
      {ids.map((id) => (
        <li key={id}>
          <a href={"/api/admin/crm/mail-attachments?id=" + id}>
            {files.find((f) => f.id === id)?.name ?? "添付ファイル"}
          </a>
          {remove && (
            <button type="button" onClick={() => remove(id)}>
              取り外す
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function MailWorkspace(props: Props) {
  const {
    userId,
    mails,
    templates,
    tasks,
    mailboxes,
    accounts,
    vendors,
    deals,
    proposals,
    setup,
  } = props;
  const router = useRouter();
  const [view, setView] = useState(
    props.initialView === "compose" ? "draft" : props.initialView,
  );
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const saved = useRef("");
  const saving = useRef<Promise<Draft | null> | null>(null);
  const [recovery, setRecovery] = useState<Draft | null>(null);
  const [saveState, setSaveState] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState(props.attachments);
  const [template, setTemplate] = useState<Template | null>(null);
  const [templateQuery, setTemplateQuery] = useState("");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [folder, setFolder] = useState("all");
  const [settings, setSettings] = useState(props.settings);
  const [task, setTask] = useState<Task | null>(null);
  const [taskFilter, setTaskFilter] = useState("open");
  const [preview, setPreview] = useState<{
    subject: string;
    body_html: string;
    missing: string[];
  } | null>(null);
  const [schedule, setSchedule] = useState("");
  const [approved, setApproved] = useState(false);
  const [link, setLink] = useState<MailLink>({ ...emptyLink });
  const [changeTime, setChangeTime] = useState("");
  const selectedMail = mails.find((m) => m.id === selected);
  const backupKey = `festmatch-mail-unsaved:${userId}`;
  const persist = useCallback(async (): Promise<Draft | null> => {
    if (saving.current) {
      await saving.current;
      return draftRef.current;
    }
    const current = draftRef.current;
    if (!current || saved.current === payload(current)) return current;
    const snapshot = payload(current);
    setSaveState("保存中…");
    const promise = (async () => {
      try {
        const result = await saveDraft(current);
        if (!result.ok) {
          setSaveState(result.message);
          return null;
        }
        const next = { ...current, version: result.data.version };
        saved.current = snapshot;
        if (draftRef.current?.id === current.id) {
          draftRef.current = { ...draftRef.current, version: next.version };
          setDraft(draftRef.current);
        }
        setSaveState("保存済み");
        if (draftRef.current && payload(draftRef.current) === snapshot)
          sessionStorage.removeItem(backupKey);
        return next;
      } catch {
        setSaveState("保存に失敗しました。入力はこのタブに保持されています。");
        return null;
      }
    })();
    saving.current = promise;
    try {
      return await promise;
    } finally {
      saving.current = null;
    }
  }, [backupKey]);
  const flush = async () => {
    for (let i = 0; i < 4; i++) {
      const result = await persist();
      if (!draftRef.current || saved.current === payload(draftRef.current))
        return result;
      if (!result) return null;
    }
    return null;
  };
  function editDraft(next: Draft | null) {
    draftRef.current = next;
    setDraft(next);
    setPreview(null);
    setApproved(false);
  }
  useEffect(() => {
    if (!draft) return;
    if (saved.current !== payload(draft)) {
      try {
        sessionStorage.setItem(backupKey, JSON.stringify(draft));
      } catch {
        /* quota/private mode: unload warning still protects unsaved input */
      }
    }
    const timer = setTimeout(() => {
      void persist();
    }, 800);
    return () => clearTimeout(timer);
  }, [draft, persist, backupKey]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (draftRef.current && saved.current !== payload(draftRef.current)) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  // The session backup is an external store, read only after hydration.
  useEffect(() => {
    try {
      const value = sessionStorage.getItem(backupKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (value) setRecovery(JSON.parse(value));
    } catch {
      /* invalid backup */
    }
  }, [backupKey]);
  const normalize = (l: MailLink) => {
    const p = proposals.find((x) => x.id === l.proposal_id);
    const d = deals.find(
      (x) => x.id === (p?.opportunity_id ?? l.opportunity_id),
    );
    return {
      ...l,
      proposal_id: p?.id ?? null,
      opportunity_id: d?.id ?? null,
      account_id: d?.account_id ?? l.account_id,
      vendor_id: p?.vendor_id ?? l.vendor_id,
    };
  };
  const makeDraft = (context: MailLink): Draft => {
    const l = normalize(context);
    const target = l.vendor_id
      ? vendors.find((v) => v.id === l.vendor_id)
      : accounts.find((a) => a.id === l.account_id);
    return {
      ...l,
      id: crypto.randomUUID(),
      version: 0,
      connection_id: mailboxes.find((b) => b.active)?.id ?? null,
      to_addresses: target?.email ? [target.email] : [],
      cc_addresses: [],
      bcc_addresses: [],
      subject: "",
      body_html: settings.signature_html
        ? "<p><br></p>" + settings.signature_html
        : "",
      attachment_ids: [],
      reply_to_id: null,
    };
  };
  const initialOpened = useRef(false);
  // Initialize a composer from the server-provided navigation context once per mount.
  useEffect(() => {
    if (!initialOpened.current && props.initialView === "compose") {
      initialOpened.current = true;
      editDraft(makeDraft(props.context));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Context is read once on page entry.
  async function run(
    fn: () => Promise<{ ok: boolean; message?: string }>,
    success?: () => void,
  ) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fn();
      if (r.ok) {
        success?.();
        router.refresh();
      } else setNotice(r.message ?? "処理に失敗しました。");
    } catch {
      setNotice("通信に失敗しました。再度お試しください。");
    } finally {
      setBusy(false);
    }
  }
  async function newDraft(l: MailLink = emptyLink) {
    if (draftRef.current && !(await flush())) return;
    saved.current = "";
    editDraft(makeDraft(l));
    setSelected(null);
    setSchedule("");
    setSaveState("未保存");
  }
  async function closeDraft() {
    if (!(await flush())) return;
    editDraft(null);
    setPreview(null);
    router.refresh();
  }
  function patchDraft(p: Partial<Draft>) {
    // Async previews/uploads may finish after autosave advanced the version.
    // Always merge into the current draft, never the render that started them.
    if (draftRef.current) editDraft({ ...draftRef.current, ...p });
  }
  function composeReply(m: Mail, all = false, forward = false) {
    const d = makeDraft(m);
    const own = mailboxes
      .find((b) => b.id === m.connection_id)
      ?.email.toLowerCase();
    d.connection_id = m.connection_id;
    d.reply_to_id = forward ? null : m.id;
    Object.assign(d, forward ? { to_addresses: [], cc_addresses: [] } : replyRecipients(m, own ?? "", all));
    setSchedule("");
    d.subject =
      (forward ? "Fwd: " : "Re: ") + m.subject.replace(/^(Re:|Fwd:)\s*/i, "");
    d.body_html =
      "<p><br></p>" +
      settings.signature_html +
      "<blockquote>" +
      m.body_html +
      "</blockquote>";
    saved.current = "";
    editDraft(d);
  }
  async function applyTemplate(t: Template) {
    if (!draft) return;
    setBusy(true);
    try {
      const r = await previewTemplate(t.subject, t.body_html, draft);
      if (r.ok) {
        patchDraft({
          subject: r.data.subject,
          body_html:
            r.data.body_html +
            (t.body_html.includes("{{署名}}")
              ? ""
              : "<p><br></p>" + settings.signature_html),
          attachment_ids: t.attachment_ids,
        });
        setNotice(
          r.data.missing.length
            ? "未入力: " + r.data.missing.join("、")
            : "テンプレートを反映しました。",
        );
      } else setNotice(r.message);
    } finally {
      setBusy(false);
    }
  }
  async function showPreview() {
    const d = await flush();
    if (!d) return;
    setBusy(true);
    try {
      const r = await previewTemplate(d.subject, d.body_html, d);
      if (r.ok) {
        if (r.data.subject !== d.subject || r.data.body_html !== d.body_html) {
          patchDraft({ subject: r.data.subject, body_html: r.data.body_html });
          if (!(await flush())) return;
        }
        setPreview(r.data);
        setNotice(r.data.missing.length ? "未入力: " + r.data.missing.join("、") : "");
        setApproved(false);
      } else setNotice(r.message);
    } finally {
      setBusy(false);
    }
  }
  async function approveSend() {
    const d = await flush();
    if (!d || !approved || !preview) return;
    let when: string;
    try {
      when = schedule ? jstInputToIso(schedule) : new Date().toISOString();
    } catch {
      setNotice("予約日時を確認してください。");
      return;
    }
    await run(
      () => mailCommand(d.id, d.version, "approve", when),
      () => {
        editDraft(null);
        setPreview(null);
        setView(schedule ? "scheduled" : "sent");
        setSelected(null);
        setNotice(
          schedule
            ? "送信予約を保存しました。"
            : "送信処理を実行しました。送信状況をご確認ください。",
        );
      },
    );
  }
  async function upload(file: File | null, target: "draft" | "template") {
    if (!file) return;
    setBusy(true);
    try {
      const data = new FormData();
      data.set("file", file);
      const response = await fetch("/api/admin/crm/mail-attachments", {
        method: "POST",
        body: data,
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setFiles((f) => [result, ...f]);
      if (target === "draft" && draft)
        patchDraft({ attachment_ids: [...draft.attachment_ids, result.id] });
      if (target === "template" && template)
        setTemplate({
          ...template,
          attachment_ids: [...template.attachment_ids, result.id],
        });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "添付保存に失敗しました。");
    } finally {
      setBusy(false);
    }
  }
  function startTask(m?: Mail) {
    setTask({
      ...emptyLink,
      ...(m
        ? {
            account_id: m.account_id,
            vendor_id: m.vendor_id,
            opportunity_id: m.opportunity_id,
            proposal_id: m.proposal_id,
          }
        : {}),
      id: crypto.randomUUID(),
      version: 0,
      owner_id: userId,
      title: m ? "返信対応: " + m.subject : "",
      due_at: null,
      priority: "normal",
      status: "open",
      notes: "",
      source_mail_id: m?.id ?? null,
      dedupe_key: null,
      updated_at: "",
    });
    setView("tasks");
  }
  const filtered = mails.filter(
    (m) =>
      [m.subject, m.from_address, ...m.to_addresses, m.body_text]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (view === "archive" ? m.archived : !m.archived) &&
      (view === "inbox"
        ? m.status === "received"
        : view === "unanswered"
          ? m.needs_reply
          : view === "unclassified"
            ? !m.account_id && !m.vendor_id
            : view === "failed"
              ? ["failed", "uncertain"].includes(m.status)
              : view === "archive"
                ? true
                : view === "activity"
                  ? !props.context.opportunity_id ||
                    m.opportunity_id === props.context.opportunity_id
                  : m.status === view),
  );
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tokyo",
  }).format(new Date());
  const dateKey = (s: string | null) =>
    s
      ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(
          new Date(s),
        )
      : "";
  const openTasks = tasks.filter((t) => t.status === "open");
  const dueTasks = openTasks.filter(
    (t) => t.due_at && dateKey(t.due_at) <= today,
  );
  const visibleTasks = tasks.filter(
    (t) =>
      (taskFilter === "all" || taskFilter === "overdue"
        ? taskFilter === "all" ||
          (t.status === "open" && !!t.due_at && dateKey(t.due_at) < today)
        : taskFilter === "today"
          ? t.status === "open" && dateKey(t.due_at) === today
          : t.status === taskFilter) &&
      [t.title, t.notes].join(" ").includes(query),
  );
  return (
    <main className="crm mail-app">
      <header className="crm-header">
        <Link href="/admin/crm" className="crm-brand">
          FestMatch <span>営業活動</span>
        </Link>
        <Link href="/admin/crm">CRMに戻る</Link>
        <button onClick={() => void newDraft()}>メール作成</button>
      </header>
      {notice && (
        <p className="crm-notice" role="status">
          {notice}
        </p>
      )}
      {[mails, templates, tasks].some((r) => r.length >= 500) && (
        <p role="alert">最新500件を表示しています。件数は表示範囲内です。</p>
      )}
      {recovery && !draft && (
        <p role="status">
          未保存の入力があります。
          <button
            onClick={() => {
              saved.current = "";
              editDraft(recovery);
              setRecovery(null);
            }}
          >
            入力を復元
          </button>
          <button
            onClick={() => {
              sessionStorage.removeItem(backupKey);
              setRecovery(null);
            }}
          >
            破棄
          </button>
        </p>
      )}
      <div className="mail-layout">
        <nav className="mail-folders" aria-label="営業活動メニュー">
          <button
            aria-current={view === "home" ? "page" : undefined}
            onClick={() => {
              router.push("/admin/crm/operations?view=home");
              setQuery("");
            }}
          >
            営業ホーム
          </button>
          {folders.map(([key, label]) => (
            <button
              key={key}
              aria-current={view === key ? "page" : undefined}
              onClick={() => {
                setView(key);
                setQuery("");
                setSelected(null);
              }}
            >
              {label}
            </button>
          ))}
          <hr />
          <button
            onClick={() => {
              setView("templates");
              setQuery("");
            }}
          >
            メールテンプレート
          </button>
          <button
            onClick={() => {
              setView("tasks");
              setQuery("");
            }}
          >
            ToDo
          </button>
          <button onClick={() => setView("settings")}>メール設定</button>
        </nav>
        <section className="mail-main">
          {view === "home" ? (
            <>
              <h1>今夜対応する業務</h1>
              <div className="mail-summary">
                {[
                  [
                    "unanswered",
                    "未返信",
                    mails.filter((m) => m.needs_reply && !m.archived).length,
                  ],
                  [
                    "today",
                    "本日のToDo",
                    openTasks.filter((t) => dateKey(t.due_at) === today).length,
                  ],
                  [
                    "overdue",
                    "期限超過",
                    openTasks.filter(
                      (t) => t.due_at && dateKey(t.due_at) < today,
                    ).length,
                  ],
                  [
                    "scheduled",
                    "予約送信待ち",
                    mails.filter((m) => m.status === "scheduled").length,
                  ],
                  [
                    "failed",
                    "送信失敗・確認待ち",
                    mails.filter((m) =>
                      ["failed", "uncertain"].includes(m.status),
                    ).length,
                  ],
                ].map(([key, label, count]) => (
                  <button
                    key={String(key)}
                    onClick={() => {
                      if (key === "today" || key === "overdue") {
                        setTaskFilter(String(key));
                        setView("tasks");
                      } else setView(String(key));
                      setQuery("");
                    }}
                  >
                    {label}
                    <strong>{count}</strong>
                  </button>
                ))}
              </div>
              <h2>対応期限を迎えたToDo</h2>
              <ul>
                {dueTasks.map((t) => (
                  <li key={t.id}>
                    <button
                      onClick={() => {
                        setTask(t);
                        setView("tasks");
                      }}
                    >
                      {t.title}
                    </button>{" "}
                    {formatDate(t.due_at)}
                  </li>
                ))}
              </ul>
              <p>
                <Link href="/admin/crm">商談・提案・請求状況を確認する</Link>
              </p>
            </>
          ) : view === "templates" ? (
            <>
              <div className="crm-title">
                <h1>メールテンプレート</h1>
                <button
                  onClick={() =>
                    setTemplate({
                      id: crypto.randomUUID(),
                      version: 0,
                      name: "",
                      folder: "主催者",
                      subject: "",
                      body_html: "",
                      attachment_ids: [],
                      favorite: false,
                      updated_by: userId,
                      updated_at: "",
                    })
                  }
                >
                  新規作成
                </button>
                <button disabled={busy} onClick={() => void run(seedTemplates)}>
                  初期17件を追加
                </button>
              </div>
              <div className="crm-toolbar">
                <input
                  aria-label="テンプレート検索"
                  placeholder="名前・件名で検索"
                  value={templateQuery}
                  onChange={(e) => setTemplateQuery(e.target.value)}
                />
                <select
                  aria-label="フォルダ"
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                >
                  <option value="all">すべてのフォルダ</option>
                  {[...new Set(templates.map((t) => t.folder))].map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={favoriteOnly}
                    onChange={(e) => setFavoriteOnly(e.target.checked)}
                  />
                  お気に入りのみ
                </label>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>名前</th>
                    <th>フォルダ</th>
                    <th>更新日時</th>
                    <th>更新者</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {templates
                    .filter(
                      (t) =>
                        (!favoriteOnly || t.favorite) &&
                        (folder === "all" || t.folder === folder) &&
                        (t.name + t.subject).includes(templateQuery),
                    )
                    .map((t) => (
                      <tr key={t.id}>
                        <td>
                          <button
                            className="crm-link"
                            onClick={() => {
                              setTemplate(t);
                              setPreview(null);
                            }}
                          >
                            {t.favorite ? "★ " : ""}
                            {t.name}
                          </button>
                        </td>
                        <td>{t.folder}</td>
                        <td>{formatDate(t.updated_at)}</td>
                        <td>
                          {t.updated_by === userId
                            ? "自分"
                            : (t.updated_by?.slice(0, 8) ?? "初期設定")}
                        </td>
                        <td>
                          <button
                            onClick={() =>
                              setTemplate({
                                ...t,
                                id: crypto.randomUUID(),
                                version: 0,
                                name: t.name + "（コピー）",
                              })
                            }
                          >
                            複製
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {template && (
                <section className="mail-editor-panel">
                  <h2>テンプレート編集</h2>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(
                        () => saveTemplate(template),
                        () => {
                          setTemplate(null);
                          setPreview(null);
                        },
                      );
                    }}
                  >
                    <div className="mail-context">
                      <label>
                        名前
                        <input
                          required
                          value={template.name}
                          onChange={(e) =>
                            setTemplate({ ...template, name: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        フォルダ
                        <input
                          value={template.folder}
                          onChange={(e) =>
                            setTemplate({ ...template, folder: e.target.value })
                          }
                        />
                      </label>
                    </div>
                    <label>
                      件名
                      <input
                        value={template.subject}
                        onChange={(e) =>
                          setTemplate({ ...template, subject: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      差し込み項目
                      <select
                        value=""
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            body_html:
                              template.body_html +
                              "<p>{{" +
                              e.target.value +
                              "}}</p>",
                          })
                        }
                      >
                        <option value="">末尾に挿入</option>
                        {mergeFields.map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </label>
                    <RichEditor
                      key={template.id}
                      value={template.body_html}
                      onChange={(body_html) =>
                        setTemplate({ ...template, body_html })
                      }
                    />
                    <label>
                      <input
                        type="checkbox"
                        checked={template.favorite}
                        onChange={(e) =>
                          setTemplate({
                            ...template,
                            favorite: e.target.checked,
                          })
                        }
                      />
                      お気に入り
                    </label>
                    <AttachmentList
                      ids={template.attachment_ids}
                      files={files}
                      remove={(id) =>
                        setTemplate({
                          ...template,
                          attachment_ids: template.attachment_ids.filter(
                            (i) => i !== id,
                          ),
                        })
                      }
                    />
                    <label>
                      添付
                      <input
                        type="file"
                        onChange={(e) =>
                          void upload(e.target.files?.[0] ?? null, "template")
                        }
                      />
                    </label>
                    <div className="crm-toolbar">
                      <button disabled={busy} className="crm-primary">
                        保存
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const r = await previewTemplate(
                              template.subject,
                              template.body_html,
                              emptyLink,
                            );
                            if (r.ok) setPreview(r.data);
                            return r;
                          })
                        }
                      >
                        プレビュー
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTemplate(null);
                          setPreview(null);
                        }}
                      >
                        閉じる
                      </button>
                      {template.version > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (confirm("このテンプレートを削除しますか？"))
                              void run(
                                () => saveTemplate(template, true),
                                () => setTemplate(null),
                              );
                          }}
                        >
                          削除
                        </button>
                      )}
                    </div>
                  </form>
                  {preview && (
                    <div>
                      <h3>{preview.subject}</h3>
                      <div
                        dangerouslySetInnerHTML={{ __html: preview.body_html }}
                      />
                    </div>
                  )}
                </section>
              )}
            </>
          ) : view === "tasks" ? (
            <>
              <div className="crm-title">
                <h1>ToDo</h1>
                <button onClick={() => startTask()}>タスク作成</button>
              </div>
              <div className="crm-toolbar">
                <input
                  aria-label="タスク検索"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select
                  aria-label="タスク状態"
                  value={taskFilter}
                  onChange={(e) => setTaskFilter(e.target.value)}
                >
                  {[
                    ["open", "未完了"],
                    ["today", "本日"],
                    ["overdue", "期限超過"],
                    ["done", "完了"],
                    ["all", "すべて"],
                  ].map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>タスク</th>
                    <th>期限（日本時間）</th>
                    <th>優先度</th>
                    <th>担当</th>
                    <th>状態</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTasks.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <button onClick={() => setTask(t)}>{t.title}</button>
                      </td>
                      <td>{formatDate(t.due_at)}</td>
                      <td>
                        {{ low: "低", normal: "通常", high: "高" }[t.priority]}
                      </td>
                      <td>自分</td>
                      <td>
                        {
                          { open: "未完了", done: "完了", cancelled: "取消" }[
                            t.status
                          ]
                        }
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {task && (
                <form
                  className="mail-editor-panel"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      () => saveTask(task),
                      () => setTask(null),
                    );
                  }}
                >
                  <label>
                    タスク名
                    <input
                      required
                      value={task.title}
                      onChange={(e) =>
                        setTask({ ...task, title: e.target.value })
                      }
                    />
                  </label>
                  <ContextFields
                    value={task}
                    change={(v) => setTask({ ...task, ...v })}
                    accounts={accounts}
                    vendors={vendors}
                    deals={deals}
                    proposals={proposals}
                  />
                  <label>
                    期限（日本時間）
                    <input
                      type="datetime-local"
                      value={isoToJstInput(task.due_at)}
                      onChange={(e) => {
                        try {
                          setTask({
                            ...task,
                            due_at: e.target.value
                              ? jstInputToIso(e.target.value)
                              : null,
                          });
                        } catch {
                          setNotice("日時を確認してください。");
                        }
                      }}
                    />
                  </label>
                  <label>
                    優先度
                    <select
                      value={task.priority}
                      onChange={(e) =>
                        setTask({
                          ...task,
                          priority: e.target.value as Task["priority"],
                        })
                      }
                    >
                      <option value="low">低</option>
                      <option value="normal">通常</option>
                      <option value="high">高</option>
                    </select>
                  </label>
                  <label>
                    状態
                    <select
                      value={task.status}
                      onChange={(e) =>
                        setTask({
                          ...task,
                          status: e.target.value as Task["status"],
                        })
                      }
                    >
                      <option value="open">未完了</option>
                      <option value="done">完了</option>
                      <option value="cancelled">取消</option>
                    </select>
                  </label>
                  <label>
                    メモ
                    <textarea
                      value={task.notes}
                      onChange={(e) =>
                        setTask({ ...task, notes: e.target.value })
                      }
                    />
                  </label>
                  <button disabled={busy}>保存</button>
                  <button type="button" onClick={() => setTask(null)}>
                    閉じる
                  </button>
                </form>
              )}
            </>
          ) : view === "settings" ? (
            <>
              <h1>メール設定</h1>
              <p>Gmailは営業メール、既存のResendはシステム通知に使用します。</p>
              <p>
                OAuth設定：{setup.oauth ? "準備済み" : "未設定"} ／ 送信：
                {setup.send ? "有効" : "停止中"} ／ サーバー処理：
                {setup.jobs ? "有効" : "停止中"}
              </p>
              {setup.oauth ? (
                <a href="/api/admin/crm/gmail/connect">専用Gmailを接続する</a>
              ) : (
                <p>
                  Google OAuth・暗号化キー・専用メールアドレスの設定が必要です。
                </p>
              )}
              {mailboxes.map((b) => (
                <div key={b.id}>
                  <p>
                    {b.email} / {b.active ? "接続中" : "解除済み"} / 最終同期：
                    {formatDate(b.last_sync_at)}
                  </p>
                  {b.sync_error && <p role="alert">{b.sync_error}</p>}
                  <button
                    disabled={busy || !b.active}
                    onClick={() => void run(() => syncGmail(b.id))}
                  >
                    受信を同期
                  </button>
                  <button
                    disabled={busy || !b.active}
                    onClick={() => {
                      if (
                        confirm(
                          "Gmail連携を解除し、送信待ちの予約をキャンセルしますか？送信処理中のメールは取り消せません。",
                        )
                      )
                        void run(() => disconnectGmail(b.id));
                    }}
                  >
                    接続解除
                  </button>
                </div>
              ))}
              <form
                className="mail-editor-panel"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () => saveSettings(settings),
                    () => setNotice("設定を保存しました。"),
                  );
                }}
              >
                <label>
                  営業担当者名
                  <input
                    value={settings.sender_name}
                    onChange={(e) =>
                      setSettings({ ...settings, sender_name: e.target.value })
                    }
                  />
                </label>
                <h2>署名</h2>
                <RichEditor
                  label="署名"
                  value={settings.signature_html}
                  onChange={(signature_html) =>
                    setSettings({ ...settings, signature_html })
                  }
                />
                <h2>タスク自動生成</h2>
                <label>
                  <input
                    type="checkbox"
                    checked={settings.reply_task_enabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        reply_task_enabled: e.target.checked,
                      })
                    }
                  />
                  受信メールの返信対応タスク
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={settings.followup_enabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        followup_enabled: e.target.checked,
                      })
                    }
                  />
                  未返信の送信メールから再アプローチタスク
                </label>
                <label>
                  返信を待つ日数
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={settings.followup_days}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        followup_days: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <h2>仲介業務のタスク</h2>
                {businessRules.map(([key, label, days]) => (
                  <div key={key} className="mail-context">
                    <label>
                      <input
                        type="checkbox"
                        checked={settings.rules?.[key]?.enabled ?? false}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            rules: {
                              ...settings.rules,
                              [key]: {
                                enabled: e.target.checked,
                                days: settings.rules?.[key]?.days ?? days,
                              },
                            },
                          })
                        }
                      />
                      {label}
                    </label>
                    {!["proposal_ready", "invoice_create"].includes(key) && (
                      <label>
                        日数
                        <input
                          type="number"
                          min={0}
                          max={365}
                          value={settings.rules?.[key]?.days ?? days}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              rules: {
                                ...settings.rules,
                                [key]: {
                                  enabled:
                                    settings.rules?.[key]?.enabled ?? false,
                                  days: Number(e.target.value),
                                },
                              },
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                ))}
                <p>
                  タスク生成のみ行い、メール送信・請求書発行・入金処理は自動実行しません。
                </p>
                <button className="crm-primary" disabled={busy}>
                  設定を保存
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="crm-title">
                <h1>
                  {folders.find((f) => f[0] === view)?.[1] ??
                    (view === "activity" ? "商談のメール履歴" : "メール")}
                </h1>
                <input
                  aria-label="メール検索"
                  placeholder="件名・宛先・本文で検索"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div
                className={"mail-columns" + (full ? " mail-reader-full" : "")}
              >
                <div className="mail-list">
                  {filtered.length === 0 && <p>メールはありません。</p>}
                  {filtered.map((m) => (
                    <button
                      key={m.id}
                      aria-current={selected === m.id ? "true" : undefined}
                      onClick={() => {
                        setSelected(m.id);
                        setLink({
                          account_id: m.account_id,
                          vendor_id: m.vendor_id,
                          opportunity_id: m.opportunity_id,
                          proposal_id: m.proposal_id,
                        });
                        setChangeTime(isoToJstInput(m.scheduled_at));
                      }}
                    >
                      <strong>{m.subject || "（件名なし）"}</strong>
                      <span>{m.from_address || m.to_addresses.join(", ")}</span>
                      <small>
                        {mailStatusLabels[m.status]} ／{" "}
                        {formatDate(m.received_at ?? m.sent_at ?? m.updated_at)}
                      </small>
                    </button>
                  ))}
                </div>
                <article className="mail-reader">
                  {selectedMail ? (
                    <>
                      <div className="crm-title">
                        <h2>{selectedMail.subject || "（件名なし）"}</h2>
                        <button onClick={() => setFull(!full)}>
                          {full ? "一覧に戻る" : "全画面"}
                        </button>
                      </div>
                      <p>
                        {mailStatusLabels[selectedMail.status]} /{" "}
                        {formatDate(selectedMail.scheduled_at)}
                      </p>
                      <p>
                        送信元：{selectedMail.from_address}
                        <br />
                        宛先：{selectedMail.to_addresses.join(", ")}
                        <br />
                        CC：{selectedMail.cc_addresses.join(", ")}
                        <br />
                        BCC：{selectedMail.bcc_addresses.join(", ")}
                      </p>
                      {selectedMail.last_error && (
                        <p className="crm-error" role="alert">
                          {selectedMail.last_error}
                        </p>
                      )}
                      <div className="crm-toolbar">
                        {selectedMail.status === "draft" ? (
                          <button
                            onClick={() => {
                              saved.current = payload(selectedMail);
                              setSchedule("");
                              editDraft(selectedMail);
                            }}
                          >
                            下書きを編集
                          </button>
                        ) : (
                          <>
                            <button onClick={() => composeReply(selectedMail)}>
                              返信
                            </button>
                            <button
                              onClick={() => composeReply(selectedMail, true)}
                            >
                              全員に返信
                            </button>
                            <button
                              onClick={() =>
                                composeReply(selectedMail, false, true)
                              }
                            >
                              転送
                            </button>
                          </>
                        )}
                        <button onClick={() => startTask(selectedMail)}>
                          ToDo作成
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(() =>
                              mailCommand(
                                selectedMail.id,
                                selectedMail.version,
                                "archive",
                              ),
                            )
                          }
                        >
                          {selectedMail.archived
                            ? "アーカイブを解除"
                            : "アーカイブ"}
                        </button>
                        {(props.receivedFiles ?? []).filter(f => f.message_id === selectedMail.id).map(f => <p key={f.id}><a href={`/api/admin/crm/received-attachments?id=${f.id}`}>受信添付：{f.name}（{Math.ceil(f.size / 1024)} KB）</a></p>)}
                        <Link href={`/admin/crm/operations?view=timeline&deal=${selectedMail.opportunity_id ?? ""}&account=${selectedMail.account_id ?? ""}&vendor=${selectedMail.vendor_id ?? ""}`}>統合活動履歴</Link>
                        <Link href={`/admin/crm/operations?view=ai&mail=${selectedMail.id}&deal=${selectedMail.opportunity_id ?? ""}`}>AIで返信案・要約</Link>
                        {selectedMail.needs_reply && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                mailCommand(
                                  selectedMail.id,
                                  selectedMail.version,
                                  "handled",
                                ),
                              )
                            }
                          >
                            対応済みにする
                          </button>
                        )}
                      </div>
                      {["failed", "cancelled"].includes(
                        selectedMail.status,
                      ) && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(
                              () =>
                                mailCommand(
                                  selectedMail.id,
                                  selectedMail.version,
                                  "edit",
                                ),
                              () => setView("draft"),
                            )
                          }
                        >
                          下書きに戻して再確認
                        </button>
                      )}
                      {selectedMail.status === "scheduled" && (
                        <div className="crm-toolbar">
                          <label>
                            予約日時（日本時間）
                            <input
                              type="datetime-local"
                              value={changeTime}
                              onChange={(e) => setChangeTime(e.target.value)}
                            />
                          </label>
                          <button
                            disabled={busy}
                            onClick={() => {
                              try {
                                const when = jstInputToIso(changeTime);
                                void run(() =>
                                  mailCommand(
                                    selectedMail.id,
                                    selectedMail.version,
                                    "reschedule",
                                    when,
                                  ),
                                );
                              } catch {
                                setNotice("日時を確認してください。");
                              }
                            }}
                          >
                            日時を変更
                          </button>
                          <button
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                mailCommand(
                                  selectedMail.id,
                                  selectedMail.version,
                                  "cancel",
                                ),
                              )
                            }
                          >
                            予約をキャンセル
                          </button>
                        </div>
                      )}
                      <div
                        className="mail-body"
                        dangerouslySetInnerHTML={{
                          __html: selectedMail.body_html,
                        }}
                      />
                      <AttachmentList
                        ids={selectedMail.attachment_ids}
                        files={files}
                      />
                      <details>
                        <summary>関連先・活動履歴の紐づけ</summary>
                        <ContextFields
                          value={link}
                          change={setLink}
                          accounts={accounts}
                          vendors={vendors}
                          deals={deals}
                          proposals={proposals}
                        />
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(() =>
                              linkMail(
                                selectedMail.id,
                                selectedMail.version,
                                link,
                              ),
                            )
                          }
                        >
                          紐づけを保存
                        </button>
                        <p>取引先が同じでも、商談は自動で推測しません。</p>
                      </details>
                      <h3>同じスレッドの履歴</h3>
                      {mails
                        .filter(
                          (m) =>
                            m.connection_id === selectedMail.connection_id &&
                            m.gmail_thread_id &&
                            m.gmail_thread_id === selectedMail.gmail_thread_id,
                        )
                        .map((m) => (
                          <p key={m.id}>
                            {formatDate(m.received_at ?? m.sent_at)}{" "}
                            {mailStatusLabels[m.status]}：{m.subject}
                          </p>
                        ))}
                    </>
                  ) : (
                    <p>メールを選択してください。</p>
                  )}
                </article>
              </div>
            </>
          )}
        </section>
      </div>
      {draft && (
        <section
          className="mail-compose"
          role="dialog"
          aria-modal="true"
          aria-label="メール作成"
        >
          <div className="crm-title">
            <h1>メール作成</h1>
            <span role="status">{saveState}</span>
            <button disabled={busy} onClick={() => void closeDraft()}>
              保存して閉じる
            </button>
          </div>
          {notice && <p role="status">{notice}</p>}
          {!preview ? (
            <>
              <div className="mail-context">
                <label>
                  送信元
                  <select
                    value={draft.connection_id ?? ""}
                    onChange={(e) =>
                      patchDraft({ connection_id: e.target.value || null })
                    }
                  >
                    <option value="">Gmail接続を選択</option>
                    {mailboxes
                      .filter((b) => b.active)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.email}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  テンプレート
                  <select
                    value=""
                    onChange={(e) => {
                      const t = templates.find((t) => t.id === e.target.value);
                      if (t) void applyTemplate(t);
                    }}
                  >
                    <option value="">選択してください</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.folder} / {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {(["to_addresses", "cc_addresses", "bcc_addresses"] as const).map(
                (key, i) => (
                  <label key={key}>
                    {["宛先", "CC", "BCC"][i]}
                    <input
                      aria-label={["宛先", "CC", "BCC"][i]}
                      value={draft[key].join(", ")}
                      onChange={(e) =>
                        patchDraft({
                          [key]: e.target.value
                            .split(",")
                            .map((s) => s.trimStart()),
                        })
                      }
                      onBlur={() =>
                        patchDraft({
                          [key]: draft[key]
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </label>
                ),
              )}
              <label>
                件名
                <input
                  value={draft.subject}
                  onChange={(e) => patchDraft({ subject: e.target.value })}
                />
              </label>
              <label>
                差し込み項目
                <select
                  value=""
                  onChange={(e) =>
                    patchDraft({
                      body_html:
                        draft.body_html + "<p>{{" + e.target.value + "}}</p>",
                    })
                  }
                >
                  <option value="">末尾に挿入</option>
                  {mergeFields.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
              <RichEditor
                key={draft.id}
                value={draft.body_html}
                onChange={(body_html) => patchDraft({ body_html })}
              />
              <AttachmentList
                ids={draft.attachment_ids}
                files={files}
                remove={(id) =>
                  patchDraft({
                    attachment_ids: draft.attachment_ids.filter(
                      (i) => i !== id,
                    ),
                  })
                }
              />
              <label>
                ファイル添付（各5MB・合計10MBまで）
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.txt,.csv"
                  disabled={busy}
                  onChange={(e) =>
                    void upload(e.target.files?.[0] ?? null, "draft")
                  }
                />
              </label>
              <details>
                <summary>関連先</summary>
                <ContextFields
                  value={draft}
                  change={(v) => patchDraft(v)}
                  accounts={accounts}
                  vendors={vendors}
                  deals={deals}
                  proposals={proposals}
                />
              </details>
              <div className="crm-toolbar">
                <button disabled={busy} onClick={() => void persist()}>
                  下書き保存
                </button>
                <button
                  disabled={busy}
                  className="crm-primary"
                  onClick={() => void showPreview()}
                >
                  送信前プレビュー
                </button>
              </div>
            </>
          ) : (
            <>
              <h2>{preview.subject}</h2>
              <p>
                宛先：{draft.to_addresses.join(", ")}
                <br />
                CC：{draft.cc_addresses.join(", ")}
                <br />
                BCC：{draft.bcc_addresses.join(", ")}
              </p>
              <div
                className="mail-body"
                dangerouslySetInnerHTML={{ __html: preview.body_html }}
              />
              <AttachmentList ids={draft.attachment_ids} files={files} />
              {preview.missing.length > 0 && (
                <p role="alert" className="crm-error">
                  未入力：{preview.missing.join("、")}
                  。編集画面で補ってください。
                </p>
              )}
              <label>
                予約日時（日本時間・空欄なら即時送信）
                <input
                  type="datetime-local"
                  value={schedule}
                  onChange={(e) => {
                    setSchedule(e.target.value);
                    setApproved(false);
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                宛先・本文・添付・送信日時を確認し、送信を承認する
              </label>
              {(!setup.send || !setup.jobs) && (
                <p role="alert">
                  Gmail送信・サーバー実行基盤の設定待ちです。下書きは保存できます。
                </p>
              )}
              <div className="crm-toolbar">
                <button
                  disabled={busy}
                  onClick={() => {
                    setPreview(null);
                    setApproved(false);
                  }}
                >
                  編集に戻る
                </button>
                <button
                  className="crm-primary"
                  disabled={
                    busy ||
                    !approved ||
                    preview.missing.length > 0 ||
                    !setup.send ||
                    !setup.jobs
                  }
                  onClick={() => void approveSend()}
                >
                  {schedule ? "承認して予約する" : "承認して今すぐ送信"}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </main>
  );
}
