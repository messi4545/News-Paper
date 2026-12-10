# Automated Web Newspaper MVP (Firebase Hosting) - Antigravity Handoff Context

- **Date**: 2026-12-10
- **Target Path**: `docs/gemini_context/2026-12-10_web-newspaper-firebase-mvp.md`
- **Status**: Ready for Implementation

## 1. 目的・背景 (Objective & Background)

Build a zero-cost, low-maintenance public Web Newspaper MVP (Phase 1 Beta) derived from the existing daily automated newsletter workflow (`Gemini Scheduled Task -> Google Drive -> Muse`).

- **Primary Goal**: Ship a live, auto-updatable static web newspaper URL on Firebase Hosting (Spark free plan) with minimal operational effort, serving both as a working beta prototype and a technical portfolio piece.
- **Target Concept**: Clutter-free, ad-free "Morning & Evening Digital Newspaper" for users fatigued by bloated news apps (e.g., SmartNews).
- **Out of Scope for Phase 1**: Stripe billing, user authentication, VPS hosting, and native mobile apps. Validate readability and automated daily delivery first before considering monetization or Specified Commercial Transactions Act (特商法) compliance.

## 2. 設計仕様・決定事項 (Design Specs & Decisions)

- **Hosting & Infrastructure**:
  - Use **Firebase Hosting (Spark Plan / Free Tier)**. Do NOT provision a VPS or backend server.
  - Keep the frontend 100% static (`HTML` + `CSS` + vanilla `JS`). Avoid heavy frontend frameworks or complex build pipelines so Muse can deploy updates reliably.
- **Data-Driven Static Architecture**:
  - Decouple content from UI: render articles client-side from `public/data/latest.json` and `public/data/archive.json`.
  - Daily update flow (operated by Muse): fetch latest structured issue from a **dedicated public Google Drive folder** -> run helper script (`scripts/publish_issue.mjs` or `.py`) to update `latest.json` & `archive.json` -> run `firebase deploy --only hosting`.
- **Strict Separation from Personal Newsletter**:
  - Do NOT reuse the personal `めっし新聞アーカイブ` Drive folder or prompt. Public editions must exclude all personal/local data (job search, relocation, local deals).
- **Initial Genre Scope (Phase 1)**:
  - Start with 2 fixed genres (extensible to 5 later):
    1. `general-economy`: 一般ニュース＋経済 (General & Economy)
    2. `ai-it`: AI・ITニュース (AI & Tech)
  - Publish twice daily: `morning` (朝刊 ~07:00 JST) and `evening` (夕刊 ~18:00 JST).
- **Copyright & Legal Compliance (Mandatory)**:
  - Never reproduce full article bodies or hotlink/copy news outlet images.
  - Each article entry must contain strictly: AI-generated original title, concise original summary (3–4 lines), source publisher name, published date/time, and direct canonical `source_url`.
- **UI/UX Requirements**:
  - Mobile-first, clean newspaper aesthetic (high-contrast typography, generous whitespace, zero clutter).
  - Include: Edition header (Date + 朝刊/夕刊 badge), Genre filter tabs, Top headline highlight, compact article cards with external source links (`target="_blank" rel="noopener noreferrer"`), and a simple past-issues archive selector.
  - Set `Cache-Control: no-cache` for `/data/*.json` in `firebase.json` so updated editions appear immediately.

## 3. 成果物・参照コード (Deliverables & Reference Artifacts)

### Target Project Structure

```text
web-newspaper-mvp/
├── firebase.json
├── .firebaserc
├── README.md                    # Setup & Muse daily deploy runbook
├── scripts/
│   └── update_issue.mjs         # Validates new issue JSON, updates latest.json & archive.json
└── public/
    ├── index.html               # Newspaper UI shell
    ├── styles.css               # Clean editorial typography & responsive layout
    ├── app.js                   # Fetches JSON, handles genre tabs & archive switching
    └── data/
        ├── latest.json          # Current active edition (Morning or Evening)
        ├── archive.json         # Index of past editions (last 14–30 issues)
        └── issues/
            └── 2026-12-10-morning.json
```

### Data Schema (`public/data/latest.json` & `public/data/issues/<id>.json`)

```json
{
  "issue_id": "2026-12-10-morning",
  "date": "2026-12-10",
  "edition": "morning",
  "edition_label": "朝刊",
  "published_at": "2026-12-10T07:00:00+09:00",
  "editor_note": "今朝の主要トピックを3分で把握できるダイジェストです。",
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

### Firebase Configuration (`firebase.json`)

```json
{
  "hosting": {
    "public": "public",
    "ignore": [
      "firebase.json",
      "**/.*",
      "**/node_modules/**"
    ],
    "headers": [
      {
        "source": "/data/**/*.json",
        "headers": [
          {
            "key": "Cache-Control",
            "value": "no-cache, max-age=0"
          }
        ]
      }
    ]
  }
}
```

## 4. 実装タスクリスト (Implementation ToDos)

- [ ] **Scaffold Project**: Create the `web-newspaper-mvp/` directory structure, `firebase.json`, and sample data (`public/data/latest.json`, `public/data/archive.json`, `public/data/issues/2026-12-10-morning.json`).
- [ ] **Build Static Frontend**: Implement `public/index.html`, `public/styles.css`, and `public/app.js` with responsive mobile-first newspaper typography, genre tabs (`一般・経済` / `AI・IT`), edition header, and archive switcher.
- [ ] **Create Issue Update Script**: Implement `scripts/update_issue.mjs` to accept a new issue JSON file, validate required fields (including `source_url` presence), save it under `public/data/issues/`, update `latest.json`, and prepend to `archive.json` (retaining latest 30 issues).
- [ ] **Local Preview & Verification**: Run local preview (`firebase emulators:start --only hosting` or local static server) and verify desktop/mobile layout, genre switching, archive loading, and external link attributes.
- [ ] **Firebase Project Setup & Initial Deploy**: Initialize Firebase Hosting (link to a new or existing Spark-plan Firebase project via Firebase CLI / Firebase MCP) and execute initial `firebase deploy --only hosting`.
- [ ] **Document Muse Automation Runbook**: Write `README.md` detailing the exact JSON input format and single-command update + deploy flow (`node scripts/update_issue.mjs <file> && firebase deploy --only hosting`) for Muse handoff.
- [ ] **Verify Live URL**: Confirm the live `*.web.app` URL loads cleanly on mobile and desktop with zero console errors, ready to share as Beta v0.1.
