# FestMatch CRM / LINE連携 開発・接続手順

作業日：2026-12-08（日本時間）。本番DB・本番デプロイ・外部LINE送信は未実施。

## 現状の確認と実装先

- 実CRM：`kokisuzu-code/festmatch`。PR #38〜#42 の積み上げブランチ `feat/crm-business-automation`、開始コミット `a11eedd` を基準に `feat/crm-line-integration` を作成。
- 実装：Next.js App Router / Supabase Auth・Postgres・Storage。CRMは既存 `requireCrmAccess()`（プロフィールのadminと `is_platform_admin()` の両方）を再利用。
- CRMの主催者・商談・数値IDベンダー・提案・活動・PDF・メールを再利用。LINE用の新CRM、AI、LINE WORKS、ベンダーの自動重複登録は作成しない。
- CRMベンダー `crm_vendors` とSaaS登録 `vendors(profile_id)` に対応列がなかったため、管理者の確認済み対応表を追加。名前やメールだけでは自動統合しない。
- 既存の確認用Siteは別のReact静的チェックアウト。ブラウザ保存・架空データのみ。最新の商談内メール、右側テンプレート編集、AIを省いたナビゲーションを維持し、実装と同じLINEコンポーネントを接続未設定アダプターで掲載。
- Vercel `festmatch` の環境変数名を確認：LINE設定なし。Supabaseの `festmatch-staging` はINACTIVE。本番の関数定義を読む問い合わせは接続認証エラーで取得できず、今回本番のテーブル内容・顧客データは使用していない。既存ソースの認証仕様と隔離DBで検証。

## 操作

1. 商談名を押し、全画面詳細の **LINEで打診** を選ぶ。
2. 提案ベンダーを選ぶ。数字ID・名前・LINE連携状態・金額・税込税別・回答期限を確認。
3. 左側で5種類のテンプレートを選び、右側で本文を編集。営業時間・設備等、既存データにない項目は担当者が入力。
4. 差し込み・送信内容を確認。未入力は警告して送信を停止。人間の確認後、下書き保存／承認して送信待ちに登録。
5. 履歴を更新し、宛先別の結果を確認。**LINE API受付済みは到達・既読の表示ではない**。
6. ベンダー名 → LINE・詳細で連携状態、未分類返信、添付を確認。自由文は直近商談へ推測登録せず、既存の提案関係がある商談へ手動分類。
7. 参加希望・辞退・条件相談ボタンの回答は、打診・条件版・ベンダーが一致した場合のみ反映。参加希望は提案の回答「出店可能」であり、採用・出店確定・契約・請求は実行しない。

複数ベンダーは1件ずつ確認して下書き・送信。履歴と結果は宛先ごと。大量一括送信画面は追加していない。

## P0の実装内容

- 既存ベンダー認証＋LINE公式アカウント連携フロー。本人のLINEチャットから「連携」を受信 → 短期リンク発行 → 既存ベンダーログイン → LINE側本人確認 → 検証済みWebhookで紐づけ。
- 一度限りのnonce、短期期限、チャネル・プロバイダー範囲、過去の所属を残す連携履歴。解除と再連携。ブロック・解除後の古い送信は自動再開しない。
- サーバー下書き、明示承認、条件スナップショット、送信キュー、初回から同一UUIDの再試行キー、最大5回・23時間以内の再試行。429は自動再送しない。権限／宛先／条件は実行時にも確認。
- Webhookの元バイト列HMAC検証、受信の永続化が成功してから200、イベントID重複排除、サーバージョブによる処理・再試行。失敗イベントの手動再処理。
- テキスト・画像・ファイル受信。10MiB上限。添付は非公開Storage、管理者認証付き取得。取り消しは本文・添付表示を消し、tombstoneで遅延・再送からの復活を防止。ダウンロード済みの相手端末上のファイルを回収する機能ではない。
- 明確な引用IDがある返信のみ同じ打診の商談へ自動紐づけ。その他はベンダー内で未分類。未連携の連絡先も管理者に表示。
- 期限切れ、古い提示条件、募集終了、確定後、別人、逆順回答を拒否。無効回答も理由付きで記録。
- 5種類の編集可能LINEテンプレート。メールの件名・CC/BCCは表示しない。
- 既存 `crm_activities` と統合タイムラインにLINEメタ情報を追加。本文はLINE履歴で閲覧し、取消後に古い本文をタイムラインへ残さない。
- 保存済みPDFの案内は、対象ベンダーのログイン・連携ID・期限で制限する7日間の書類リンク。案件詳細も本人認証と期限付きで、送った内容だけを表示。内部メモ・他社条件は自動取得しない。

## DB変更（未適用）

順序：既存 `schema-review.sql` → `mail-schema-review.sql` → `operations-schema-review.sql` → `line-schema-review.sql` → `line-documents-review.sql` → `line-storage-review.sql`。

- LINE用13テーブル：対応表、連絡先、連携履歴、nonce、連携要求、テンプレート、送信、Webhook、受信、取消墓標、回答履歴、監査、書類共有。
- 既存活動表：LINE種別、任意のシステムactor、LINEメッセージ・送信・ベンダー参照を追加。統合活動ビューはsecurity-invokerを維持。
- 公開匿名・通常ユーザーのアクセスを拒否。サービス用RPCは `service_role` のみ。管理操作RPCは既存管理者判定必須。本人の解除RPCは自身の連携だけ対象。
- `crm-line-private` バケットは非公開。ブラウザに直接Storage権限や署名URLを渡さない。既存のStorageポリシーに広範囲の許可がないか検証してから接続。取消削除との整合上、オブジェクトバージョニングはOFFで設定。
- 既存金額、手数料率・算定対象、契約、Stripe設定は変更しない。

SQLは既存PRと同じレビュー候補として保存。実ステージングで適用検証・advisors確認後、正式マイグレーションへ移す。本番へそのまま流さない。

## 外部接続で必要な設定

設定はVercel等のサーバー環境変数に入力し、チャットへ秘密値を書かない。

| 設定 | 用途 |
|---|---|
| `LINE_CHANNEL_ID` / `LINE_PROVIDER_ID` | 対象Messaging APIチャネル・プロバイダー |
| `LINE_CHANNEL_SECRET` | Webhookの署名検証 |
| `LINE_CHANNEL_ACCESS_TOKEN` | サーバーだけでMessaging APIを呼ぶ |
| `LINE_BOT_USER_ID` | Webhookのdestination検証（bot情報APIで確認） |
| `CRM_LINE_ORIGIN` | 検証環境の固定HTTPSオリジン。プレビューごとの一時URLは使わない |
| `CRM_LINE_CRON_SECRET` | ジョブ専用Bearer秘密値 |
| `CRM_LINE_JOBS_ENABLED` | 初期false。DB・Storage設定とジョブ準備後にtrue |
| `CRM_LINE_SEND_ENABLED` | 初期false。承認済みのテスト宛先を確認してからtrue |

既存のSupabase接続設定も必要。ステージングを復旧するか、独立した検証DBを用意する。既存のVercelプレビュー設定をそのまま検証用DBだと扱わない。

Webhook URL：`https://<検証環境>/api/line/webhook`。LINE側でWebhook利用と再送を設定し、検証ボタン（空のevents）でも200になることを確認。グループチャットは本実装の対象外。

ジョブ：`GET https://<検証環境>/api/cron/crm-line` を1分間隔で、`Authorization: Bearer <CRM_LINE_CRON_SECRET>` 付きでサーバーから呼ぶ。既存 `vercel.json` は日次・月次のみで、LINE用の分単位Cronは未設定。Vercel契約プランを確定できていないため、課金・アップグレードやジョブ追加は実行していない。既存メールの秘密値検証・サーバージョブ構成を再利用し、独立したキュー・起動スイッチにしている。

LINE公式アカウントのプラン・上限と、返信の自動応答設定も管理画面で確認する。プランを自動変更する処理はない。

## 実LINE確認の結果

**未実施。テスト送信も0件。** チャネル、秘密値、固定Webhook URL、検証DB・Storage・Cron、利用を承認したテスト用LINE宛先が未接続のため。画面確認サイトの操作や模擬HTTP応答を、実LINE到達成功として扱っていない。

接続後は、管理者とテストベンダーの2セッション＋テストLINEを使い、以下A01〜A13を端末で通す。正式ベンダーへの送信はその後。実送受信の承認は本番反映の承認と別。

## 受入条件・検証対応

| ID | 今回の検証 | 実接続で残る確認 |
|---|---|---|
| A01 | 既存アカウント対応表・nonce連携・重複作成なしをSQL検証 | LINEログイン→accountLinkの往復 |
| A02 | 改ざん・期限切れ・再使用nonceの拒否 | LINE実端末で期限・再利用 |
| A03 | 作成・差し込み・人間承認・未接続で送信不可の画面確認、HTTP送信処理のテスト | 実LINEでの受信 |
| A04 | メッセージ保存・非公開添付ジョブ・取得権限・取消を実装 | 実画像・ファイルをLINEから受信→Storage→ダウンロード |
| A05 | 同じベンダーの2商談を分離した回答反映をSQL検証 | 2商談の実ボタン回答 |
| A06 | 自由文は未分類、引用だけ自動分類、無関係商談への手動分類拒否 | 実返信と手動紐づけ |
| A07 | 参加希望が契約・商談確定を変更しないSQL検証 | 実端末の案内文確認 |
| A08 | 別人・期限切れ・旧条件・募集終了・確定後の拒否 | 実LINEの古いボタン操作 |
| A09 | 元本文署名、重複、逆順のテスト。永続化後にのみ受領 | LINE再送の実確認 |
| A10 | DBの排他claim・受付履歴の一意性、タイムアウト→同一本文/宛先/キー→409受付の模擬HTTP検証 | LINE APIの実障害・再送挙動 |
| A11 | 通常ベンダー・主催者のRLS拒否、文書の本人/期限/解除チェック、取消墓標 | 実Auth/Storageポリシー、端末の画像・ファイル取消 |
| A12 | 未設定で送信無効、解除・ブロックで停止、過去所属維持を検証 | 実ブロック・解除・再連携 |
| A13 | 既存テスト一式、型検査、商談全画面・LINE導線・既存メールUIの確認 | 実Supabase接続の回帰テスト |
| A14 | P1予約送信は今回の対象外 | 日時指定・変更・取消・予約実行の実装と検証は未実施 |

受入条件全体は実接続確認待ちで、P0完成扱い・本番反映可とはしていない。

## 変更ファイル

- `src/lib/crm-line/*`：署名、正規化、差し込み、権限境界、Messaging API、ワーカー、テンプレート。
- `src/app/admin/crm/line/*`：管理者アクション、商談内作成画面、返信・履歴・連携管理、受信添付取得。
- `src/app/api/line/webhook/route.ts`：永続Webhook受付。
- `src/app/api/cron/crm-line/route.ts`、`src/proxy.ts`：認証付きサーバージョブ。
- `src/app/vendor/line/*`：既存ログインでのLINE連携、本人解除、案件案内・書類閲覧。
- `src/app/admin/crm/console.tsx`、`vendor-workspace.tsx`、`src/app/vendor/settings/page.tsx`：既存画面への導線。
- `docs/crm/line-*-review.sql`、`tests/crm-line*.test.mjs`：DB候補・隔離テスト。
- 確認Site：同じLINE作成コンポーネントとブラウザ内テンプレート編集アダプター。LINE送信は常時無効。

## 残る制限

- P1の日時指定予約は未実装。今回の送信待ちは即時送信ジョブであり、予約送信ではない。
- 既存ログインがないベンダーは既存登録と管理者の本人対応確認を先に行う。LINE表示名だけによる救済連携は用意しない。
- LINE担当者は当面1ベンダーにつき1連携。複数担当者の権限設計は未拡張。
- 履歴表示は送受信各最新100件、既存登録選択は最大1000件。全文検索・ページ送りは未実装。
- 検証環境のDB・秘密値・Storage・ジョブ・LINE実送受信が未確認のため、本番不可。既存CRM PR群も未マージ。

## 参照した公式仕様

- https://developers.line.biz/en/docs/messaging-api/linking-accounts/
- https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/
- https://developers.line.biz/en/docs/messaging-api/receiving-messages/
- https://developers.line.biz/en/docs/messaging-api/retrying-api-request/
- https://developers.line.biz/en/reference/messaging-api/
- https://developers.line.biz/en/docs/messaging-api/pricing/
- https://supabase.com/changelog.md
- https://supabase.com/docs/guides/storage/security/access-control

## 今回の確認結果（最終）

- 全体の自動テスト：119件中118件成功、実Supabase接続を要する既存1件をスキップ。LINE追加テスト15件は成功。
- `tsc --noEmit` 成功。LINE追加部分のESLint成功。`git diff --check` 成功。
- 確認用Siteのproduction bundleビルド成功。ブラウザで全画面商談、LINE作成、左右テンプレート編集、保存・再選択・再読み込み、差し込み警告、未接続時の送信禁止、ベンダー連携表示、商談内メール切替、検索条件とリスト形式の保持を確認。
- Next.jsのローカルビルドは既存の外部取得でECONNRESETが発生し、完了を確認できず。Vercelの対象ブランチビルド結果をPRに記録する。
- 確認用URL：https://festmatch-crm-review-dec03.kokisuzuno0817.chatgpt.site
- このURLは画面レビュー用。実LINE・本番DBへ接続した検証結果ではない。
