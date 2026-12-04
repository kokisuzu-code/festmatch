# 営業業務の追加機能：接続と検証

PR #38 → #39 → #40 の既存CRMを拡張する。別のCRMや別の顧客DBは作らない。本番へのSQL適用・外部メール送信・OAuth同意・本番デプロイは、この開発では実施していない。

## 追加した画面・機能

| 画面 | 内容 |
|---|---|
| `/admin/crm/operations` | 全12指標と商談パイプライン、件数から対象一覧、月間の確定売上計上 |
| `?view=timeline` | メール、通話、メモ、ToDo、提案、契約、請求、入金、予約、書類、売上の履歴。取引先・商談・ベンダー・種類で絞り込み、50件単位 |
| `?view=calendar` | Google接続、曜日・時間帯・時間長・間隔・締切・受付期間・リマインド設定、予約一覧と手動商談紐づけ、同期失敗の再試行 |
| `?view=outreach` | エリア・ジャンル・車両・実績・条件・不可日による絞り込み、最大20件の個別下書き、期限付き回答URL、提案への回答反映 |
| `?view=documents` | 提案書、請求書、契約内容確認書のPDF生成・非公開保存・メール下書き添付・期限付き共有と解除 |
| `?view=ai` | 営業メール、返信案、メール・商談要約、次回アクション、ベンダー推薦、提案文、通話メモ、タスク優先順位。送信データの事前表示と承認 |
| 既存メール画面 | 受信添付の所有者チェック付きダウンロード、統合履歴・AIへの導線 |
| 既存商談詳細 | 全画面を維持し、履歴・打診・書類・AIへの導線を追加 |
| `/book/[slug]` / `/book/manage` | 公開空き枠、予約、変更、キャンセル。個人の予定の内容は公開しない |
| `/respond` / `/document` | URLフラグメント内の期限付きトークンで、そのベンダーの案件または共有書類だけを参照 |

初期受付は月・水・金19:30〜20:30、土日10:00〜17:00（JST）。設定で変更できる。売上は取扱総額や入金額と混同せず、確認済みの売上計上を集計する。手数料率20%は請求額へ自動適用しない。明細・税率・請求先・算定対象を入力して確認した金額を使う。

## DB・Storage

隔離したSupabase検証プロジェクトへ、以下の順に適用する。すでに適用済みのSQLを再実行しない。

1. `docs/crm/schema-review.sql`
2. `docs/crm/mail-schema-review.sql`
3. `docs/crm/operations-schema-review.sql`

追加テーブルは `crm_received_files`, `crm_vendor_details`, `crm_calendar_settings`, `crm_bookings`, `crm_booking_notices`, `crm_outreach_batches`, `crm_vendor_invitations`, `crm_document_settings`, `crm_documents`, `crm_revenue_entries`, `crm_ai_runs`, `crm_public_limits`。既存の請求明細・算定対象、受信添付走査状態、Google同意スコープを追加。2つのsecurity-invokerビューと、予約・回答・集計・書類確定用RPCを追加する。

一般主催者・ベンダーには内部テーブルの権限を付与しない。authenticatedの読取りは内部管理者と所有者に限定（共通の取引先・商談・売上は内部管理者で共有）。公開フォームはservice roleを持つサーバー側の、用途・トークン・有効期限を検証する処理を通す。ブラウザへservice roleやOAuthトークンを渡さない。

添付は既存のprivate Storage bucket `crm-mail-private` を使用。PDFは `<owner>/documents/<document-id>` に保存し、通常は認証済み所有者のみ取得できる。共有URLを作った書類のみ、有効期限付きで公開ハンドラーから取得可能。共有解除後は取得不可。

## 環境変数とGoogle設定

既存メール設定は [mail-setup.md](./mail-setup.md) を参照。新しい設定はすべてサーバー側に置き、初期状態では機能フラグをfalseにする。

| 変数 | 用途 |
|---|---|
| `CRM_PUBLIC_ORIGIN` | 検証環境の正しいHTTPS origin。予約・回答・書類URLの生成先 |
| `CRM_PUBLIC_RATE_KEY` | 公開フォームのIPハッシュ用ランダム秘密値。APIキーとは別に作成 |
| `CRM_PUBLIC_BOOKING_ENABLED` | 公開予約フォームを有効化 |
| `CRM_CALENDAR_SYNC_ENABLED` | カレンダーワーカーを有効化 |
| `CRM_PUBLIC_RESPONSES_ENABLED` | ベンダー回答フォームを有効化 |
| `CRM_PUBLIC_DOCUMENTS_ENABLED` | 書類共有を有効化 |
| `CRM_AI_ENABLED` | 明示操作によるAI生成を有効化 |
| `OPENAI_API_KEY` | 既存OpenAI接続を利用。検証用の利用上限を設定 |
| `OPENAI_CRM_MODEL` | Responses APIとstructured outputs対応モデル。初期値 `gpt-4.1-mini` |

Google CloudでGmail APIとGoogle Calendar APIを有効にし、既存のCRM用OAuthクライアントを使用する。カレンダー接続ボタンから進んだ場合のみ、既存Gmailの権限に `calendar.freebusy` と `calendar.events.owned` を追加する。Gmail接続だけではカレンダー権限を要求しない。個人用カレンダーを含めて空き時間照会したい場合は、接続アカウントから照会可能なカレンダーIDを設定する。書き込み先は接続アカウントが所有するカレンダーに限る。

同意するGoogleアカウント・追加権限は管理者が確認する。既存接続は追加スコープへの再同意が必要。受信添付取得は既存gmail.readonlyの範囲。

## ブラウザ外の実行・重複防止

`GET /api/cron/crm-mail` を認証付きで定期実行する。予約送信と同じ基盤を使用。`CRM_MAIL_JOBS_ENABLED=true` が必要。Vercelの契約プランで必要頻度のCronが利用できるか未確定のため、Cronの追加契約・設定は行っていない。分単位のCronか信頼できる外部ジョブを選び、秘密値を管理してから有効化する。既存の廃止Cronとは分け、新しいエンドポイントだけがログインリダイレクト・410応答を避け、独立したBearer認証を行う。

- DBでカレンダー所有者の行をロックし、同時予約の重複を拒否。Googleのfree/busyも照会する。
- 予約ID由来の安定したGoogleイベントIDを使い、タイムアウト後の再実行で重複イベントを作らない。リビジョンと5分リースで処理。失敗は最大5回、5分間隔で再試行し、重複しない確認ToDoを作成する。
- Googleへの作成直前にも空き時間を再照会する。ただし、Googleで人間が同時に予定を作る操作と、CRMのDB取引は原子的にはできない。直前の外部変更による競合が残り得る。
- 日時変更後もGoogle同期完了までは旧枠を保持。キャンセルも外部削除完了までは枠を保持。
- 予約完了・変更・キャンセル・リマインドは、予約ID＋リビジョン＋通知種類で一意のメール下書きを作成する。初期は人間の承認が必須。承認されない通知は送信されない。すでに送信中・送信済みの通知は取り消せない。
- 一括打診はバッチIDで重複実行を防ぐ。各下書きは宛先1件・CC/BCCなし。再打診時は未回答の旧URLを無効化する。回答済みURLへの再回答は拒否。
- PDFのスナップショットと請求額を確認後に確定する。再保存は同じ添付IDを返す。通信失敗時は同じ操作IDで再試行する。
- AIは承認済み入力スナップショットを1回だけ実行。タイムアウト時に有料呼出しを自動再試行しない。入力候補にないベンダーID、未完了・不正な出力は採用しない。自動送信や自動契約確定は行わない。

## 確認状況と残る作業

自動テストはPGlite上の実SQL/RLS/RPCで検証する。実Supabase認証・Storage・Google・OpenAIの統合テストとは区別する。ローカルUI検証用 `scripts/crm-operations-sandbox` は本番コンポーネント＋PGliteで保存を確認するアダプターであり、Next.js本番ルートには含まれない。外部通信はしない。

接続後に必ず実施する項目：

- 管理者・一般主催者・一般ベンダーの3アカウントでNext.js/RLS/Storage境界を確認。
- 承認済み検証宛先で受信添付（入れ子・インライン部を含む）を取得し、別所有者が取得できないことを確認。
- 検証用Googleカレンダーで二重予約、変更、キャンセル、競合、タイムアウト後の安定ID再実行を確認。
- ブラウザを閉じ、CronでGoogle同期・承認済み予約メールの送信・リマインドを確認。送信済みIDの重複がないことを確認。
- 2つの検証ベンダーへの個別メール、URL期限切れ・解除・他ベンダー情報非表示を確認。
- 提案書・請求書PDFをprivate Storageへ保存し、メール添付・共有解除を確認。
- 架空案件でAIの実生成を行い、内容確認後の下書き保存を確認。

### 制限・未実装

- 電子署名・契約の法的締結は今回の追加対象に含まない。「契約内容確認書」はCRMの登録内容をまとめたPDF。
- メールの受信添付は最大25MB。既存メールの添付メタデータを1回5件ずつ補完。初回メール同期の30日範囲や削除追従の制約は既存どおり。インライン画像の本文内自動表示やウイルス検査は未実装。
- 取引先責任者の独立マスター、他の営業担当者への割当は未実装。
- 書類共有URLは明示作成時に表示し、添付メールは既存の下書き機能へ連携。テンプレートへの書類URL自動差し込みは未対応。未入力は既存の送信前検証で止める。商談予約URLは公開中の自分の設定から差し込む。
- 商談予定の指標はCRM予約が対象。Googleの個人予定を営業ホームへ取り込むものではない。
- 選択肢は最大1,000件、予約・書類等の管理一覧は最新500件。ホーム集計は全件。大規模運用時の一覧検索・ページ分割は追加改善が必要。
- AI候補は最新全件ではなく最大60ベンダー、履歴30件・ToDo30件。結果は推薦候補で、出店可否や契約条件の確定ではない。
- 公開フォームのアクセス制限はIP単位のDBレート制限。Vercel以外では入口プロキシのIP信頼設定を確認する。不要なアップロード・レート制限履歴・AI入力履歴の保持期間と削除ジョブは運用開始前に決める。
- 本番反映は不可（レビュー待ち）。本番DB適用、サービス接続と実機確認、実送信テスト、最後に本番反映の承認が必要。

## 参照した公式仕様

- https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query
- https://developers.google.com/workspace/calendar/api/v3/reference/events/insert
- https://developers.google.com/workspace/calendar/api/auth
- https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments/get
- https://developers.openai.com/api/reference/resources/responses/methods/create
