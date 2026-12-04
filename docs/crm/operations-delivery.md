# FestMatch CRM 追加開発報告（2026年12月4日）

既存のSalesforce風CRMへ7領域を接続した。コード・DB定義・画面・隔離検証まで実施。本番反映と外部サービスの実接続確認は未実施。

## 実装済み

- 受信添付：Gmailの入れ子MIMEから取得情報を保存。認証と所有者確認後にダウンロード。
- 統合活動履歴：メール、通話、ToDo、面談、メモ、提案、契約、請求、入金、予約、書類、売上を商談・取引先・ベンダーで絞り込み。
- 営業ホーム：12指標と商談パイプライン。対象一覧へ絞り込み。月間売上は確認済みの計上額を使用。
- カレンダー予約：公開空き枠、予約、変更、キャンセル、Google同期、再試行、通知・リマインドの下書き、設定画面。
- 一括打診：条件でベンダーを選び、個別下書きと期限付き回答URLを作成。回答はその提案だけ更新。
- 書類連携：提案書・請求書・契約内容確認書のPDF作成、private保存、メール下書き添付、期限付き共有。確認済み明細から請求額を計算。
- AI支援：9用途の生成、送信前の入力確認、生成結果の検証、メール下書きへの採用。自動送信なし。

## PR・プレビュー

- [PR #41：処理基盤](https://github.com/kokisuzu-code/festmatch/pull/41)（#40 の続き）
- [PR #42：画面統合・通知キュー修正](https://github.com/kokisuzu-code/festmatch/pull/42)（#41 の続き）
- [Vercelの確認用ブランチ](https://festmatch-git-feat-crm-business-automation-nittyuu.vercel.app)
- ローカル画面確認：`http://127.0.0.1:4173/operations`（この作業環境内の隔離DB。外部サービスは呼ばない）

Vercelプレビューは追加SQL・OAuth等が未設定のため、そのまま業務利用できる環境ではない。保護設定も維持する。ローカル確認画面は実コンポーネントを使用するが、Server Actionsの接続は検証用アダプターなので、実Supabase/Google/Storageの試験を代替しない。

## 検証

- 自動テスト：103件成功・1件スキップ（実Supabase環境が必要な既存テスト）。
- 新機能9テスト：予約競合、再実行、通知重複、旧通知の除外、個別打診と回答の隔離、PDF確定と請求スナップショット、RLS、AIの不正出力、公開JSONサイズ制限、Cron独立認証を確認。
- TypeScript型チェック・対象Lint・差分の空白チェック：成功。
- ブラウザ：全指標表示と対象タスク、統合履歴、受付時間の保存、2件の個別下書き、提案PDF作成・保存、AI入力確認と未接続時の生成無効化を確認。
- ローカルのNext.jsビルドでは外部取得に `ECONNRESET` が発生。ビルドの最終状態はVercelの各PRチェックとログを確認する。

## 変更ファイル・DB

主な変更先：

- `src/app/admin/crm/operations/`：営業ホーム・各画面・管理者Server Actions
- `src/lib/crm-operations/`：空き枠、Google同期、添付、PDF、入力・AI検証
- `src/app/api/crm/`：予約・ベンダー回答・書類取得の公開ハンドラー
- `src/app/api/admin/crm/`：受信添付・PDF保存・OAuth権限追加
- `src/app/book/`, `src/app/respond/`, `src/app/document/`, `src/components/crm/`：外部公開フォーム
- `src/app/admin/crm/console.tsx`, `src/app/admin/crm/mail/`：既存CRMへの導線
- `src/lib/crm-mail/sync.ts`, `src/app/api/cron/crm-mail/route.ts`, `src/proxy.ts`：同期と定期実行
- `docs/crm/operations-schema-review.sql`：12テーブル、既存4テーブルへの列追加、2ビュー、RPC・RLS。**本番未適用**
- `tests/crm-operations.test.mjs`, `scripts/crm-operations-sandbox/`：自動テストと隔離UI検証
- `.env.local.example`, `docs/crm/operations-setup.md`：設定例・接続手順・制限

## 必要な設定と残存課題

実SupabaseへのSQL/Storage設定、Google Calendar APIの有効化と管理者OAuth同意、分単位Cron、検証用メール宛先、OpenAI接続と利用上限が必要。設定後、実際の受信添付・予約・変更・キャンセル・ブラウザを閉じた予約送信・PDF添付・AI生成を確認する。

未実装は、電子署名、責任者の独立マスター、担当者間の割当、書類URLのテンプレート自動差し込み、ウイルス検査・データ保持期間の自動削除、大量データ向け全一覧ページネーション。契約PDFは「内容確認書」であり電子契約ではない。Googleでの人手の予定追加とCRM予約を完全に同時排他にはできない。予約通知は初期設定で人間の送信承認が必要。

**本番反映：レビュー・接続試験・承認が終わるまで保留。** 画面確認後、本番DB変更・外部メールテスト・本番反映はそれぞれ実行対象を明示して進める。詳細は [接続手順](./operations-setup.md) を参照。
