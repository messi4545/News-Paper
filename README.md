# 日刊ダイジェスト — Automated Web Newspaper MVP (Firebase Hosting)

広告なし・高コントラスト・1日2回発行（朝刊 / 夕刊）の静的デジタル新聞 MVP（Phase 1 Beta）です。
Firebase Hosting（Spark 無料プラン）のみで動作する完全静的構成（HTML / CSS / Vanilla JS + JSON）を採用しており、サーバー保守やビルドパイプラインなしで日次自動更新できます。

---

## ディレクトリ構成

```text
News-Paper/
├── firebase.json                         # Firebase Hosting 設定（/data/**/*.json は no-cache）
├── .firebaserc                           # Firebase プロジェクト紐付け設定
├── package.json                          # 依存ゼロのnpmスクリプト（test / validate / publish-issue / preview）
├── README.md                             # セットアップ & Muse 日次運用ランブック
├── .github/workflows/
│   ├── ci.yml                            # Push / PR 時のユニットテスト & JSON全件整合性チェック
│   └── deploy-hosting.yml                # main 更新時の Firebase Hosting 自動デプロイ（Secret設定で有効化）
├── docs/
│   ├── gemini_context/
│   │   └── 2026-12-10_web-newspaper-firebase-mvp.md
│   └── gemini_public_edition_prompt.md   # 公開版専用 Gemini Scheduled Task プロンプトテンプレート
├── scripts/
│   ├── update_issue.mjs                  # 新規号JSONの検証・latest.json / archive.json 更新スクリプト
│   ├── validate_all.mjs                  # public/data/ 配下の全JSON整合性・著作権チェック
│   └── update_issue.test.mjs             # Node標準 test runner によるユニット＆結合テスト
└── public/
    ├── index.html                        # 紙面HTMLシェル
    ├── 404.html                          # 紙面デザイン統一の404ページ
    ├── robots.txt                        # クローラー許可設定
    ├── styles.css                        # 編集デザイン・レスポンシブ＆印刷対応CSS
    ├── app.js                            # JSON読込・ジャンルタブ・バックナンバー切替・文字サイズ切替
    └── data/
        ├── latest.json                   # 最新号データ（トップページ表示対象）
        ├── archive.json                  # 過去号インデックス（最新30号を保持）
        └── issues/
            ├── 2026-12-10-morning.json
            └── 2026-12-09-evening.json
```

---

## 運用ポリシー（必須ルール）

1. **個人向けニュースレターとの完全分離**
   - 個人用の `めっし新聞アーカイブ` Google Drive フォルダおよびプロンプトは**一切流用しません**。
   - 公開版専用の Google Drive フォルダ **`日刊ダイジェスト_公開版`** から構造化 JSON（ファイル名規則: `YYYY-MM-DD-morning.json` / `YYYY-MM-DD-evening.json`）を取得し、個人・地域情報（転職、転居、ローカルセール等）は含めません。
2. **著作権・法的コンプライアンス**
   - 記事本文の転載やニュース画像の直リンク・コピーは**禁止**です。
   - 各記事には **AI生成の独自見出し・簡潔な独自要約（2〜3文）・出典メディア名・出典公式URL（`source_url`）** のみを掲載します。
   - `scripts/update_issue.mjs` は `body` / `full_text` / `image_url` 等の禁止フィールドを検知した場合にエラー終了します。
   - すべての外部リンクは `target="_blank" rel="noopener noreferrer"` 付きで出力されます。

---

## ローカルプレビュー

Node.js 22 以上（標準モジュールのみ、`npm install` 不要）でそのまま動作します。

```bash
# 方法1: Python 標準HTTPサーバーで即時プレビュー
python3 -m http.server 8080 --directory public

# 方法2: Firebase Hosting エミュレータで本番相当（ヘッダ含む）を確認
npx firebase-tools emulators:start --only hosting
```

ブラウザで `http://localhost:8080`（エミュレータ時は `http://localhost:5000`）を開き、以下を確認してください：
- デスクトップ（2カラム新聞レイアウト）/ モバイル（1カラム）の表示
- ジャンルタブ（`すべて` / `一般・経済` / `AI・IT`）の切替
- バックナンバー選択による過去号表示（`?issue=<issue_id>`）および「最新号に戻る」
- 外部リンク属性（`target="_blank" rel="noopener noreferrer"`）

---

## Firebase Hosting 構成・デプロイ（Spark 無料プラン）

- **Firebase Project ID**: `nikkan-digest-news`（`.firebaserc` に設定済み）
- **本番公開 URL**: https://nikkan-digest-news.web.app

ローカルから手動デプロイする場合：

```bash
# 1. Firebase CLI ログイン（初回のみ）
npx -y firebase-tools@latest login

# 2. 事前検証 & デプロイ
npm test && npm run validate
npx -y firebase-tools@latest deploy --only hosting
```

※ Windows PowerShell で実行ポリシーにより `npx.ps1` がブロックされる場合は `npx.cmd -y firebase-tools@latest ...` を使用してください。

---

## Muse 日次自動運用ランブック

### 1. 入力 JSON フォーマット

公開版専用 Google Drive フォルダ（**`日刊ダイジェスト_公開版`**）に格納する 1 号分の JSON（推奨ファイル名: `YYYY-MM-DD-morning.json` / `YYYY-MM-DD-evening.json`）は以下のスキーマに準拠します。

```json
{
  "issue_id": "2026-12-10-evening",
  "date": "2026-12-10",
  "edition": "evening",
  "edition_label": "夕刊",
  "published_at": "2026-12-10T18:00:00+09:00",
  "editor_note": "今夕の主要トピックを3分で把握できるダイジェストです。",
  "genres": [
    {
      "id": "general-economy",
      "label": "一般・経済",
      "articles": [
        {
          "headline": "AI要約による簡潔な見出し",
          "summary": "本文転載は避け、背景と要点のみを2〜3文で簡潔にまとめる。",
          "key_point": "一言ポイント（任意）",
          "source_name": "出典メディア名",
          "published_at": "2026-12-10T16:30:00+09:00",
          "source_url": "https://example.com/article"
        }
      ]
    },
    {
      "id": "ai-it",
      "label": "AI・IT",
      "articles": []
    }
  ]
}
```

#### フィールド仕様

| フィールド | 必須 | 説明 |
| --- | :---: | --- |
| `issue_id` | 必須 | 一意ID（英数字・`-`・`_`、3〜64文字。推奨: `YYYY-MM-DD-morning` / `YYYY-MM-DD-evening`） |
| `date` | 必須 | 発行日（`YYYY-MM-DD`） |
| `edition` | 必須 | `"morning"`（朝刊）または `"evening"`（夕刊） |
| `edition_label` | 任意 | 表示ラベル（省略時は `"朝刊"` / `"夕刊"` を自動設定） |
| `published_at` | 必須 | 発行日時（ISO-8601、例: `2026-12-10T07:00:00+09:00`） |
| `editor_note` | 任意 | 紙面上部に表示する編集メモ |
| `genres[].id` | 必須 | ジャンル識別子（例: `general-economy`, `ai-it`）。将来ジャンルを5件等に増やしてもUIは自動でタブ生成します |
| `genres[].label` | 必須 | ジャンル表示名 |
| `articles[].headline` | 必須 | 独自見出し |
| `articles[].summary` | 必須 | 独自要約（2〜3文） |
| `articles[].key_point` | 任意 | 一言ポイント |
| `articles[].source_name` | 必須 | 出典メディア名 |
| `articles[].published_at` | 任意 | 記事公開日時（ISO-8601） |
| `articles[].source_url` | 必須 | `http://` または `https://` で始まる出典公式URL |

### 2. 日次更新〜デプロイ（ワンコマンド手順）

```bash
# 事前検証のみ行いたい場合（ファイルは書き換えません）
node scripts/update_issue.mjs /path/to/new-issue.json --dry-run

# 本番更新 + Firebase Hosting デプロイ（1コマンド）
node scripts/update_issue.mjs /path/to/new-issue.json && npm run validate && npx -y firebase-tools@latest deploy --only hosting
```

`scripts/update_issue.mjs` は以下を自動実行します：
1. 必須項目・URL形式・著作権禁止フィールドの厳格バリデーション
2. `public/data/issues/<issue_id>.json` の保存（同ID再実行時は上書き）
3. `public/data/latest.json` の更新（`--archive-only` 指定時はスキップ）
4. `public/data/archive.json` への先頭追加・重複排除・降順ソート（最新30号まで保持）

`firebase.json` により `/data/**/*.json` には `Cache-Control: no-cache, max-age=0` が付与されるため、デプロイ直後から読者に最新号が反映されます。

### 3. 公開版 Gemini Scheduled Task プロンプト

個人版ニュースレターと完全に分離された公開版 JSON 生成プロンプトは [docs/gemini_public_edition_prompt.md](docs/gemini_public_edition_prompt.md) を参照してください。

---

## テスト・データ検証 & GitHub Actions 自動デプロイ

```bash
# スクリプトのユニット・結合テストを実行（外部依存なし）
npm test

# public/data/ 配下の全号JSONと archive.json / latest.json の整合性・著作権チェック
npm run validate
```

### GitHub Actions による Firebase Hosting 自動デプロイ（任意）

本リポジトリには2つのワークフローが含まれています：
- `.github/workflows/ci.yml`: `main` への push / PR ごとに `npm test` と `npm run validate` を自動実行します。
- `.github/workflows/deploy-hosting.yml`: `public/` または `firebase.json` が `main` に push された際、自動で Firebase Hosting へデプロイします。

自動デプロイを有効にするには、GCP IAM で最小権限（`roles/firebasehosting.admin` / Firebase Hosting 管理者）のサービスアカウント JSON を発行し、GitHub リポジトリの **Settings → Secrets and variables → Actions** に以下を登録してください（未登録時は安全にスキップされます）：
1. **Secrets** に `FIREBASE_SERVICE_ACCOUNT`（発行したサービスアカウント JSON の全文）を登録
2. **Variables** に `FIREBASE_PROJECT_ID`（`nikkan-digest-news`）を登録

※ ダウンロードしたサービスアカウント JSON はリポジトリへ絶対にコミットせず、登録後にローカルからも削除してください。

