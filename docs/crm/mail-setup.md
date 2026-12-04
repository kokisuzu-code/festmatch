# Phase 1 接続・リリース手順

現時点では本番反映不可です。共有DBへの適用、Google接続、実送受信、外部Cron設定は未実施です。

## 非本番DB

1. 本番顧客データを含まないSupabaseの検証プロジェクトを使用する。
2. PR #38の `schema-review.sql`、続けて `mail-schema-review.sql` を適用する。すでに基礎CRMがある環境では差分を正式マイグレーションへ変換する。これらはまだreview SQLで、既存DBへそのまま再適用しない。
3. Storageに非公開バケット `crm-mail-private` を作成する（ファイル上限5MB）。公開ポリシー・ブラウザへの直接書込ポリシーは追加しない。添付の入出力は管理者チェック付きAPIのみ。
4. 管理者、一般主催者、一般ベンダーでRLS・Server Actions・添付APIを検証する。ローカルPGliteテストは本番の `is_platform_admin` 定義やSupabase Storage自体を代替しない。

## Google OAuth

Google Cloudで専用プロジェクトのGmail APIを有効化し、WebアプリのOAuthクライアントを作成する。許可リダイレクトURIを次に合わせる。

`https://<検証用の固定ホスト>/api/admin/crm/gmail/callback`

サーバー専用環境変数（NEXT_PUBLICを付けない）:

| 変数 | 内容 |
|---|---|
| GOOGLE_CRM_CLIENT_ID | Google OAuthクライアントID |
| GOOGLE_CRM_CLIENT_SECRET | クライアントシークレット |
| GOOGLE_CRM_REDIRECT_URI | 上記の完全一致URL |
| CRM_GMAIL_ALLOWED_EMAIL | 接続を許可するFestMatch専用Gmail 1件 |
| CRM_TOKEN_ENCRYPTION_KEY | 暗号学的乱数32バイトのbase64。トークンはAES-256-GCMで保存。変更時は再接続または再暗号化が必要 |
| CRM_MAIL_CRON_SECRET | サーバージョブを呼び出す十分長いランダム秘密値 |
| CRM_MAIL_JOBS_ENABLED | 検証とスケジューラ設定完了後のみ true |
| CRM_MAIL_SEND_ENABLED | 実送信承認を得た後のみ true。それまでは false |

既存のSupabase URL、公開キー、サービスロールキーを検証プロジェクトに向ける。新規OAuthトークンを既存ログインのGoogle連携と共用しない。

必要権限は `gmail.send` と `gmail.readonly`。Gmail上の既読・削除・アーカイブ変更は行わず、CRM内で分類する。署名もCRMで管理する。OAuth同意画面の公開範囲・テストユーザー・検証要否を管理者が確認する。Googleのテストモードではリフレッシュトークンの有効期間制限があるため継続運用設定が必要。

管理画面「メール設定」で接続を開始する。専用Gmailの選択と同意は管理者が行う。接続できたら、承認済みの検証宛先だけで実送受信テストを行う。ユーザーの依頼どおり、本番のテストメール送信には別途承認が必要。

## 予約実行基盤

`GET /api/cron/crm-mail` を1分ごとに、`Authorization: Bearer <CRM_MAIL_CRON_SECRET>` 付きで呼び出す。

- Vercel team情報の取得はできたが、接続ツールの応答には契約プランが含まれていなかった。日次Cronだけでは日時予約を満たさないため、既存 `vercel.json` への頻回Cron追加は保留。
- Vercel Pro等の分単位Cronを利用する場合、Vercelが付ける `CRON_SECRET` とアプリの `CRM_MAIL_CRON_SECRET` を同じ秘密値に設定し、承認後にcron項目を追加する。
- 別の信頼できるCron／ジョブ基盤でも同じエンドポイントを呼べる。使用するプラン・料金・非本番の保護を確認してから有効化する。
- 実行履歴は `crm_mail_runs`、レコード変更は `crm_mail_audit`。頻度はベストエフォートで、指定時刻ぴったりの配送を保証しない。
- 1回につき送信2件、結果不明の照合5件、受信同期1アカウント。初回同期は直近30日をページ分割、以後はGmail historyId差分。大量利用へ拡張する場合はキュー分離が必要。
- Gmailの送信結果が不明な場合は `uncertain` に隔離し、Message-IDの送信済み検索で回復する。未発見を理由に自動再送しない。429の明確な拒否のみ最大3回まで待機再試行する。
- 未返信再アプローチと仲介業務6ルールは初期OFF。返信タスクはON。メール設定で変更する。次回開催ルールは前回開催日の翌年同日を目安にするため、実際の開催日を人間が確認する。

## 検証コマンド

```
npm test
npx tsc --noEmit
npx eslint src/app/admin/crm/mail src/lib/crm-mail src/app/api/admin/crm
npm run build
```

`node scripts/crm-mail-sandbox/server.mjs` は本番コンポーネントとreview SQLを使う独立したローカルQA用サーバー。127.0.0.1:4173、架空データ、PGlite、外部通信なしの模擬送信。Server ActionsはQA用HTTPアダプターに差し替えるため、Next.js認証・Google OAuth・Supabase Storageの実接続テストは別途必須。このサーバーはNext.jsルートではなく、本番デプロイに含まれない。

## 未実装・制限

- 取引先責任者の独立マスター、他担当者へのタスク割当、カレンダー由来の商談予定、月間会計売上・全項目を網羅する営業ホームは後続。
- 想定来場者数・予約URL・提案書URL・契約書URL・請求書URLは、既存CRMに確定した対応項目がないため未入力警告の対象。自動で値を捏造しない。
- 受信メールの添付ダウンロード／インライン画像、Gmailでの既読／削除同期、30日より古いメールの初回インポート、削除済みメールの追従は未対応。
- メールからのワンクリック商談化、既存の通話等とメールを混ぜた単一タイムラインは後続。商談詳細から関連メールの履歴画面へ遷移できる。
- 最新メール／テンプレート／ToDo500件、取引先／商談1000件まで。上限は画面に明示。件数増加時はサーバー検索・ページネーションへ変更する。
- 添付はPDF・PNG・JPEG・TXT・CSV、1件5MB・合計10MB。ファイルのウイルス検査、不要アップロードの自動削除は後続。共有テンプレートの添付はアップロードした管理者のみ参照できる。
- 次のPhaseでGoogleカレンダー予約、ベンダー一括打診・回答URL、書類生成と添付を実装する。AI支援はPhase 3。

## 公式仕様の参照

- https://developers.google.com/workspace/gmail/api/guides/sending
- https://developers.google.com/workspace/gmail/api/guides/sync
- https://developers.google.com/identity/protocols/oauth2/web-server
- https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing
