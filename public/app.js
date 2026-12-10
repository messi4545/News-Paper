/**
 * 日刊ダイジェスト — Client Application
 *
 * Pure static vanilla JS:
 * - Fetches data/latest.json and data/archive.json
 * - Dynamically builds genre filter tabs from issue.genres (ready for 2 -> 5+ genres)
 * - Supports archive switching & URL query param (?issue=<issue_id>)
 * - Persists font size preference in localStorage
 * - Uses safe DOM node creation only (zero innerHTML for data)
 */

(() => {
  "use strict";

  const ALL_GENRE_ID = "all";
  const FONT_STORAGE_KEY = "daily-digest-font-scale";
  const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];

  const state = {
    currentIssue: null,
    latestIssueId: null,
    archiveIssues: [],
    activeGenreId: ALL_GENRE_ID,
    isViewingArchive: false,
  };

  const dom = {
    root: document.documentElement,
    editionBadge: document.getElementById("edition-badge"),
    issueDate: document.getElementById("issue-date"),
    publishedTime: document.getElementById("published-time"),
    articleCountSummary: document.getElementById("article-count-summary"),
    issueIdDisplay: document.getElementById("issue-id-display"),
    editorNoteBar: document.getElementById("editor-note-bar"),
    editorNoteText: document.getElementById("editor-note-text"),
    genreTabs: document.getElementById("genre-tabs"),
    archiveSelect: document.getElementById("archive-select"),
    pastIssueBanner: document.getElementById("past-issue-banner"),
    pastIssueText: document.getElementById("past-issue-text"),
    backToLatestBtn: document.getElementById("back-to-latest-btn"),
    loadingState: document.getElementById("loading-state"),
    errorState: document.getElementById("error-state"),
    errorMessage: document.getElementById("error-message"),
    retryBtn: document.getElementById("retry-btn"),
    paperContent: document.getElementById("paper-content"),
    leadStorySection: document.getElementById("lead-story-section"),
    genreSections: document.getElementById("genre-sections"),
    fontButtons: document.querySelectorAll(".font-toggle-btn"),
    backToTop: document.getElementById("back-to-top"),
  };

  /* ------------------------------------------------------------------------
     Utilities
     ------------------------------------------------------------------------ */

  function sanitizeUrl(url) {
    if (typeof url !== "string") {
      return null;
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.href;
      }
      return null;
    } catch {
      return null;
    }
  }

  function formatJapaneseDate(dateStr) {
    if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return dateStr || "";
    }
    const [year, month, day] = dateStr.split("-").map(Number);
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    const weekday = WEEKDAYS_JA[utcDate.getUTCDay()] || "";
    return `${year}年${month}月${day}日（${weekday}）`;
  }

  function formatShortDate(dateStr) {
    if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return dateStr || "";
    }
    return dateStr.replaceAll("-", "/");
  }

  function formatJstTime(isoString) {
    if (!isoString) {
      return "";
    }
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    try {
      const formatter = new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      return `${formatter.format(date)} JST`;
    } catch {
      return "";
    }
  }

  function formatArticleTimestamp(isoString) {
    if (!isoString) {
      return "";
    }
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    try {
      const formatter = new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      return formatter.format(date);
    } catch {
      return "";
    }
  }

  function getTotalArticleCount(issue) {
    if (!issue || !Array.isArray(issue.genres)) {
      return 0;
    }
    return issue.genres.reduce(
      (sum, genre) => sum + (Array.isArray(genre.articles) ? genre.articles.length : 0),
      0
    );
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} (${url})`);
    }
    return response.json();
  }

  function getRequestedIssueIdFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const issueId = params.get("issue");
    if (issueId && /^[a-zA-Z0-9_-]{3,64}$/.test(issueId)) {
      return issueId;
    }
    return null;
  }

  function syncIssueParamInUrl(issueId, isLatest) {
    const url = new URL(window.location.href);
    if (isLatest || !issueId) {
      url.searchParams.delete("issue");
    } else {
      url.searchParams.set("issue", issueId);
    }
    window.history.pushState({ issueId: isLatest ? null : issueId }, "", url);
  }

  /* ------------------------------------------------------------------------
     Font Scale Preference
     ------------------------------------------------------------------------ */

  function applyFontScale(scale) {
    const normalized = scale === "large" ? "large" : "normal";
    dom.root.setAttribute("data-font-scale", normalized);
    dom.fontButtons.forEach((btn) => {
      const active = btn.dataset.scale === normalized;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    try {
      window.localStorage.setItem(FONT_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage access restrictions
    }
  }

  function initFontScale() {
    let saved = "normal";
    try {
      saved = window.localStorage.getItem(FONT_STORAGE_KEY) || "normal";
    } catch {
      saved = "normal";
    }
    applyFontScale(saved);

    dom.fontButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        applyFontScale(btn.dataset.scale);
      });
    });
  }

  /* ------------------------------------------------------------------------
     UI State Helpers
     ------------------------------------------------------------------------ */

  function showLoading() {
    dom.loadingState.hidden = false;
    dom.errorState.hidden = true;
    dom.paperContent.hidden = true;
  }

  function showError(message) {
    dom.loadingState.hidden = true;
    dom.paperContent.hidden = true;
    dom.errorState.hidden = false;
    dom.errorMessage.textContent = message;
  }

  function showContent() {
    dom.loadingState.hidden = true;
    dom.errorState.hidden = true;
    dom.paperContent.hidden = false;
  }

  /* ------------------------------------------------------------------------
     Rendering: Masthead, Tabs, Archive Selector, Articles
     ------------------------------------------------------------------------ */

  function renderHeader(issue) {
    const edition = issue.edition === "evening" ? "evening" : "morning";
    const editionLabel = issue.edition_label || (edition === "evening" ? "夕刊" : "朝刊");

    dom.root.setAttribute("data-edition", edition);
    dom.editionBadge.setAttribute("data-edition", edition);
    dom.editionBadge.textContent = editionLabel;

    const formattedDate = formatJapaneseDate(issue.date);
    dom.issueDate.textContent = formattedDate;
    dom.issueDate.setAttribute("datetime", issue.date || "");

    const timeText = formatJstTime(issue.published_at);
    dom.publishedTime.textContent = timeText ? `${timeText} 発行` : "定期発行";

    const totalCount = getTotalArticleCount(issue);
    dom.articleCountSummary.textContent = `全 ${totalCount} 本`;
    dom.issueIdDisplay.textContent = issue.issue_id || "";

    document.title = `${formattedDate} ${editionLabel} | 日刊ダイジェスト`;

    if (issue.editor_note && issue.editor_note.trim().length > 0) {
      dom.editorNoteText.textContent = issue.editor_note.trim();
      dom.editorNoteBar.hidden = false;
    } else {
      dom.editorNoteBar.hidden = true;
    }

    const isPast = Boolean(state.latestIssueId && issue.issue_id !== state.latestIssueId);
    state.isViewingArchive = isPast;
    if (isPast) {
      dom.pastIssueText.textContent = `バックナンバー（${formattedDate} ${editionLabel}）を表示しています`;
      dom.pastIssueBanner.hidden = false;
    } else {
      dom.pastIssueBanner.hidden = true;
    }
  }

  function renderGenreTabs(issue) {
    const genres = Array.isArray(issue.genres) ? issue.genres : [];
    const totalCount = getTotalArticleCount(issue);

    // Ensure activeGenreId exists in the current issue
    const validIds = new Set([ALL_GENRE_ID, ...genres.map((g) => g.id)]);
    if (!validIds.has(state.activeGenreId)) {
      state.activeGenreId = ALL_GENRE_ID;
    }

    dom.genreTabs.replaceChildren();

    const tabDefinitions = [
      { id: ALL_GENRE_ID, label: "すべて", count: totalCount },
      ...genres.map((g) => ({
        id: g.id,
        label: g.label,
        count: Array.isArray(g.articles) ? g.articles.length : 0,
      })),
    ];

    tabDefinitions.forEach((tab) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `tab-${tab.id}`;
      btn.className = "genre-tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(state.activeGenreId === tab.id));
      if (state.activeGenreId === tab.id) {
        btn.classList.add("is-active");
      }

      const labelSpan = document.createElement("span");
      labelSpan.textContent = tab.label;

      const countSpan = document.createElement("span");
      countSpan.className = "genre-tab-count";
      countSpan.textContent = String(tab.count);

      btn.append(labelSpan, countSpan);

      btn.addEventListener("click", () => {
        if (state.activeGenreId === tab.id) {
          return;
        }
        state.activeGenreId = tab.id;
        renderGenreTabs(state.currentIssue);
        renderIssueBody(state.currentIssue);
      });

      dom.genreTabs.appendChild(btn);
    });
  }

  function renderArchiveSelect() {
    dom.archiveSelect.replaceChildren();

    if (!state.archiveIssues.length && state.currentIssue) {
      const opt = document.createElement("option");
      opt.value = state.currentIssue.issue_id;
      opt.textContent = `${formatShortDate(state.currentIssue.date)} ${state.currentIssue.edition_label}（最新）`;
      dom.archiveSelect.appendChild(opt);
      dom.archiveSelect.disabled = true;
      return;
    }

    dom.archiveSelect.disabled = false;
    state.archiveIssues.forEach((entry, idx) => {
      const opt = document.createElement("option");
      opt.value = entry.issue_id;
      const suffix = idx === 0 ? "（最新）" : "";
      opt.textContent = `${formatShortDate(entry.date)} ${entry.edition_label}${suffix}`;
      if (state.currentIssue && entry.issue_id === state.currentIssue.issue_id) {
        opt.selected = true;
      }
      dom.archiveSelect.appendChild(opt);
    });
  }

  function createExternalAnchor(url, text, className) {
    const safeUrl = sanitizeUrl(url);
    if (!safeUrl) {
      const span = document.createElement("span");
      if (className) {
        span.className = className;
      }
      span.textContent = text;
      return span;
    }
    const anchor = document.createElement("a");
    if (className) {
      anchor.className = className;
    }
    anchor.href = safeUrl;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = text;
    return anchor;
  }

  function createKeyPointBox(keyPoint) {
    if (!keyPoint || !keyPoint.trim()) {
      return null;
    }
    const box = document.createElement("div");
    box.className = "key-point-box";

    const tag = document.createElement("span");
    tag.className = "key-point-tag";
    tag.textContent = "要点";

    const text = document.createElement("span");
    text.textContent = keyPoint.trim();

    box.append(tag, text);
    return box;
  }

  function createMetaRow(article, linkLabel) {
    const row = document.createElement("div");
    row.className = "article-meta-row";

    const sourceInfo = document.createElement("div");
    sourceInfo.className = "source-info";

    const sourceName = document.createElement("span");
    sourceName.className = "source-name";
    sourceName.textContent = `出典：${article.source_name || "外部メディア"}`;
    sourceInfo.appendChild(sourceName);

    const formattedTime = formatArticleTimestamp(article.published_at);
    if (formattedTime) {
      const timeEl = document.createElement("time");
      timeEl.className = "article-time";
      timeEl.setAttribute("datetime", article.published_at);
      timeEl.textContent = formattedTime;
      sourceInfo.appendChild(timeEl);
    }

    row.appendChild(sourceInfo);

    const safeUrl = sanitizeUrl(article.source_url);
    if (safeUrl) {
      const link = document.createElement("a");
      link.className = "source-link";
      link.href = safeUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      const labelSpan = document.createElement("span");
      labelSpan.textContent = linkLabel;

      const arrow = document.createElement("span");
      arrow.className = "source-link-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "↗";

      link.append(labelSpan, arrow);
      row.appendChild(link);
    }

    return row;
  }

  function buildLeadStory(article, genreLabel) {
    const el = document.createElement("article");
    el.className = "lead-story";

    const kickerRow = document.createElement("div");
    kickerRow.className = "lead-kicker-row";

    const flag = document.createElement("span");
    flag.className = "lead-flag";
    flag.textContent = "一面トップ";

    const genre = document.createElement("span");
    genre.className = "lead-genre-label";
    genre.textContent = genreLabel;

    kickerRow.append(flag, genre);

    const heading = document.createElement("h2");
    heading.className = "lead-headline";
    heading.appendChild(createExternalAnchor(article.source_url, article.headline));

    const summary = document.createElement("p");
    summary.className = "lead-summary";
    summary.textContent = article.summary;

    el.append(kickerRow, heading, summary);

    const keyPointBox = createKeyPointBox(article.key_point);
    if (keyPointBox) {
      el.appendChild(keyPointBox);
    }

    el.appendChild(createMetaRow(article, "出典元で詳しく読む"));
    return el;
  }

  function buildArticleCard(article, displayIndex) {
    const card = document.createElement("article");
    card.className = "article-card";

    const header = document.createElement("div");
    header.className = "article-card-header";

    const num = document.createElement("span");
    num.className = "article-num";
    num.textContent = String(displayIndex).padStart(2, "0");

    const title = document.createElement("h3");
    title.className = "article-card-headline";
    title.appendChild(createExternalAnchor(article.source_url, article.headline));

    header.append(num, title);

    const summary = document.createElement("p");
    summary.className = "article-card-summary";
    summary.textContent = article.summary;

    card.append(header, summary);

    const keyPointBox = createKeyPointBox(article.key_point);
    if (keyPointBox) {
      card.appendChild(keyPointBox);
    }

    card.appendChild(createMetaRow(article, "元記事を読む"));
    return card;
  }

  function renderIssueBody(issue) {
    dom.leadStorySection.replaceChildren();
    dom.genreSections.replaceChildren();

    const genres = Array.isArray(issue.genres) ? issue.genres : [];
    const visibleGenres =
      state.activeGenreId === ALL_GENRE_ID
        ? genres
        : genres.filter((g) => g.id === state.activeGenreId);

    // Pick the first available article in the active view as the Lead Story
    let leadPicked = null;
    for (const g of visibleGenres) {
      if (Array.isArray(g.articles) && g.articles.length > 0) {
        leadPicked = {
          genreId: g.id,
          genreLabel: g.label,
          article: g.articles[0],
        };
        break;
      }
    }

    if (leadPicked) {
      dom.leadStorySection.hidden = false;
      dom.leadStorySection.appendChild(
        buildLeadStory(leadPicked.article, leadPicked.genreLabel)
      );
    } else {
      dom.leadStorySection.hidden = true;
    }

    let renderedAnySection = false;

    visibleGenres.forEach((genre) => {
      const allArticles = Array.isArray(genre.articles) ? genre.articles : [];
      const isLeadGenre = Boolean(leadPicked && leadPicked.genreId === genre.id);
      const remainingArticles = isLeadGenre ? allArticles.slice(1) : allArticles;

      // Skip rendering an empty genre section if its only article was promoted to Lead Story
      if (isLeadGenre && remainingArticles.length === 0 && state.activeGenreId !== ALL_GENRE_ID) {
        renderedAnySection = true;
        return;
      }

      const section = document.createElement("section");
      section.className = "genre-section";
      section.setAttribute("aria-labelledby", `section-heading-${genre.id}`);

      const headingRow = document.createElement("div");
      headingRow.className = "genre-heading-row";

      const heading = document.createElement("h2");
      heading.id = `section-heading-${genre.id}`;
      heading.className = "genre-heading";
      heading.textContent = genre.label;

      const countEl = document.createElement("span");
      countEl.className = "genre-section-count";
      countEl.textContent = `${allArticles.length} 本`;

      headingRow.append(heading, countEl);
      section.appendChild(headingRow);

      if (remainingArticles.length === 0) {
        const empty = document.createElement("p");
        empty.className = "empty-genre-note";
        empty.textContent = isLeadGenre
          ? "このジャンルの記事は一面トップに掲載しています。"
          : "この号に該当ジャンルの記事はありません。";
        section.appendChild(empty);
      } else {
        const grid = document.createElement("div");
        grid.className = "article-grid";
        remainingArticles.forEach((article, idx) => {
          const articleNumber = isLeadGenre ? idx + 2 : idx + 1;
          grid.appendChild(buildArticleCard(article, articleNumber));
        });
        section.appendChild(grid);
      }

      dom.genreSections.appendChild(section);
      renderedAnySection = true;
    });

    if (!leadPicked && !renderedAnySection) {
      const empty = document.createElement("p");
      empty.className = "empty-genre-note";
      empty.textContent = "掲載されている記事がありません。";
      dom.genreSections.appendChild(empty);
    }
  }

  /* ------------------------------------------------------------------------
     Data Loading & Navigation
     ------------------------------------------------------------------------ */

  async function loadIssueById(issueId, { updateUrl = true } = {}) {
    showLoading();
    try {
      const isLatest = !issueId || issueId === state.latestIssueId;
      const targetUrl = isLatest ? "data/latest.json" : `data/issues/${issueId}.json`;
      const issue = await fetchJson(targetUrl);

      state.currentIssue = issue;
      if (isLatest) {
        state.latestIssueId = issue.issue_id;
      }

      if (updateUrl) {
        syncIssueParamInUrl(issue.issue_id, issue.issue_id === state.latestIssueId);
      }

      renderHeader(issue);
      renderGenreTabs(issue);
      renderArchiveSelect();
      renderIssueBody(issue);
      showContent();
    } catch (err) {
      showError(`紙面データを読み込めませんでした（${err.message}）。`);
    }
  }

  async function bootstrap() {
    showLoading();
    try {
      const [latestIssue, archiveData] = await Promise.all([
        fetchJson("data/latest.json"),
        fetchJson("data/archive.json").catch(() => ({ issues: [] })),
      ]);

      state.latestIssueId = latestIssue.issue_id;
      state.archiveIssues = Array.isArray(archiveData)
        ? archiveData
        : Array.isArray(archiveData.issues)
        ? archiveData.issues
        : [];

      const requestedId = getRequestedIssueIdFromUrl();
      if (requestedId && requestedId !== state.latestIssueId) {
        await loadIssueById(requestedId, { updateUrl: false });
        return;
      }

      state.currentIssue = latestIssue;
      renderHeader(latestIssue);
      renderGenreTabs(latestIssue);
      renderArchiveSelect();
      renderIssueBody(latestIssue);
      showContent();
    } catch (err) {
      showError(`紙面データの初期化に失敗しました（${err.message}）。`);
    }
  }

  function bindEvents() {
    dom.archiveSelect.addEventListener("change", (event) => {
      const selectedId = event.target.value;
      if (!selectedId || (state.currentIssue && selectedId === state.currentIssue.issue_id)) {
        return;
      }
      loadIssueById(selectedId, { updateUrl: true });
    });

    dom.backToLatestBtn.addEventListener("click", () => {
      if (state.latestIssueId) {
        loadIssueById(state.latestIssueId, { updateUrl: true });
      }
    });

    dom.retryBtn.addEventListener("click", () => {
      const requestedId = getRequestedIssueIdFromUrl();
      if (requestedId && state.latestIssueId && requestedId !== state.latestIssueId) {
        loadIssueById(requestedId, { updateUrl: false });
      } else {
        bootstrap();
      }
    });

    dom.backToTop.addEventListener("click", (event) => {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    window.addEventListener("popstate", () => {
      const requestedId = getRequestedIssueIdFromUrl();
      if (requestedId) {
        loadIssueById(requestedId, { updateUrl: false });
      } else if (state.latestIssueId) {
        loadIssueById(state.latestIssueId, { updateUrl: false });
      }
    });
  }

  initFontScale();
  bindEvents();
  bootstrap();
})();
