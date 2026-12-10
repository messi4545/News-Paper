#!/usr/bin/env node
/**
 * Issue Publisher & Validator for Automated Web Newspaper MVP.
 *
 * Usage:
 *   node scripts/update_issue.mjs <path-to-issue.json> [--dry-run] [--archive-only]
 *
 * Validates required fields and copyright compliance constraints, saves the
 * normalized issue under public/data/issues/<issue_id>.json, updates
 * public/data/latest.json, and updates public/data/archive.json (max 30 issues).
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_ARCHIVE_ISSUES = 30;
const VALID_EDITIONS = new Set(["morning", "evening"]);
const DEFAULT_EDITION_LABELS = {
  morning: "朝刊",
  evening: "夕刊",
};
const FORBIDDEN_ARTICLE_FIELDS = [
  "body",
  "full_text",
  "full_body",
  "content",
  "html",
  "image",
  "image_url",
  "thumbnail",
  "thumbnail_url",
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(PROJECT_ROOT, "public", "data");
const ISSUES_DIR = path.join(DATA_DIR, "issues");
const LATEST_PATH = path.join(DATA_DIR, "latest.json");
const ARCHIVE_PATH = path.join(DATA_DIR, "archive.json");

function printUsage() {
  console.log(`Usage:
  node scripts/update_issue.mjs <issue.json> [options]

Options:
  --dry-run       Validate input and print summary without writing files
  --archive-only  Add/update issue in archive without overwriting latest.json
  --help, -h      Show this help message
`);
}

function parseArgs(argv) {
  const args = {
    inputPath: null,
    dryRun: false,
    archiveOnly: false,
    help: false,
  };

  for (const token of argv) {
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--archive-only") {
      args.archiveOnly = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token.startsWith("-")) {
      throw new Error(`Unknown option: ${token}`);
    } else if (!args.inputPath) {
      args.inputPath = token;
    } else {
      throw new Error(`Unexpected extra argument: ${token}`);
    }
  }

  return args;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function isValidIsoTimestamp(value) {
  if (!isNonEmptyString(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

function isValidHttpUrl(value) {
  if (!isNonEmptyString(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateAndNormalizeIssue(raw) {
  const errors = [];

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Issue JSON root must be an object.");
  }

  if (!isNonEmptyString(raw.issue_id) || !/^[a-zA-Z0-9_-]{3,64}$/.test(raw.issue_id.trim())) {
    errors.push(
      'Field "issue_id" is required and must match /^[a-zA-Z0-9_-]{3,64}$/ (e.g. "2026-12-10-morning").'
    );
  }

  if (!isValidCalendarDate(raw.date)) {
    errors.push('Field "date" is required and must be a valid YYYY-MM-DD date.');
  }

  if (!isNonEmptyString(raw.edition) || !VALID_EDITIONS.has(raw.edition.trim())) {
    errors.push('Field "edition" is required and must be either "morning" or "evening".');
  }

  if (raw.edition_label !== undefined && !isNonEmptyString(raw.edition_label)) {
    errors.push('Field "edition_label" must be a non-empty string when provided.');
  }

  if (!isValidIsoTimestamp(raw.published_at)) {
    errors.push(
      'Field "published_at" is required and must be a valid ISO-8601 timestamp (e.g. "2026-12-10T07:00:00+09:00").'
    );
  }

  if (raw.editor_note !== undefined && typeof raw.editor_note !== "string") {
    errors.push('Field "editor_note" must be a string when provided.');
  }

  if (!Array.isArray(raw.genres) || raw.genres.length === 0) {
    errors.push('Field "genres" is required and must be a non-empty array.');
  }

  const seenGenreIds = new Set();
  const normalizedGenres = [];

  if (Array.isArray(raw.genres)) {
    raw.genres.forEach((genre, gIdx) => {
      const gPrefix = `genres[${gIdx}]`;
      if (!genre || typeof genre !== "object" || Array.isArray(genre)) {
        errors.push(`${gPrefix} must be an object.`);
        return;
      }

      if (!isNonEmptyString(genre.id) || !/^[a-zA-Z0-9_-]{1,40}$/.test(genre.id.trim())) {
        errors.push(`${gPrefix}.id is required and must match /^[a-zA-Z0-9_-]{1,40}$/.`);
      } else {
        const cleanId = genre.id.trim();
        if (seenGenreIds.has(cleanId)) {
          errors.push(`${gPrefix}.id "${cleanId}" is duplicated.`);
        }
        seenGenreIds.add(cleanId);
      }

      if (!isNonEmptyString(genre.label)) {
        errors.push(`${gPrefix}.label is required and must be a non-empty string.`);
      }

      if (!Array.isArray(genre.articles)) {
        errors.push(`${gPrefix}.articles is required and must be an array.`);
        return;
      }

      const normalizedArticles = [];
      genre.articles.forEach((article, aIdx) => {
        const aPrefix = `${gPrefix}.articles[${aIdx}]`;
        if (!article || typeof article !== "object" || Array.isArray(article)) {
          errors.push(`${aPrefix} must be an object.`);
          return;
        }

        for (const forbidden of FORBIDDEN_ARTICLE_FIELDS) {
          if (article[forbidden] !== undefined && article[forbidden] !== null && article[forbidden] !== "") {
            errors.push(
              `${aPrefix}.${forbidden} is disallowed by copyright compliance policy (summaries & canonical source_url only, no full article body or hotlinked images).`
            );
          }
        }

        if (!isNonEmptyString(article.headline)) {
          errors.push(`${aPrefix}.headline is required and must be a non-empty string.`);
        }
        if (!isNonEmptyString(article.summary)) {
          errors.push(`${aPrefix}.summary is required and must be a non-empty string.`);
        }
        if (!isNonEmptyString(article.source_name)) {
          errors.push(`${aPrefix}.source_name is required and must be a non-empty string.`);
        }
        if (!isValidHttpUrl(article.source_url)) {
          errors.push(`${aPrefix}.source_url is required and must be a valid http(s) URL.`);
        }
        if (article.key_point !== undefined && typeof article.key_point !== "string") {
          errors.push(`${aPrefix}.key_point must be a string when provided.`);
        }
        if (article.published_at !== undefined && !isValidIsoTimestamp(article.published_at)) {
          errors.push(`${aPrefix}.published_at must be a valid ISO-8601 timestamp when provided.`);
        }

        const cleanArticle = {
          headline: typeof article.headline === "string" ? article.headline.trim() : "",
          summary: typeof article.summary === "string" ? article.summary.trim() : "",
        };
        if (typeof article.key_point === "string" && article.key_point.trim().length > 0) {
          cleanArticle.key_point = article.key_point.trim();
        }
        cleanArticle.source_name =
          typeof article.source_name === "string" ? article.source_name.trim() : "";
        if (typeof article.published_at === "string" && article.published_at.trim().length > 0) {
          cleanArticle.published_at = article.published_at.trim();
        }
        cleanArticle.source_url =
          typeof article.source_url === "string" ? article.source_url.trim() : "";

        normalizedArticles.push(cleanArticle);
      });

      normalizedGenres.push({
        id: typeof genre.id === "string" ? genre.id.trim() : "",
        label: typeof genre.label === "string" ? genre.label.trim() : "",
        articles: normalizedArticles,
      });
    });
  }

  if (errors.length > 0) {
    const formatted = errors.map((err, i) => `  ${i + 1}. ${err}`).join("\n");
    throw new Error(`Validation failed (${errors.length} error${errors.length === 1 ? "" : "s"}):\n${formatted}`);
  }

  const edition = raw.edition.trim();
  const editionLabel = isNonEmptyString(raw.edition_label)
    ? raw.edition_label.trim()
    : DEFAULT_EDITION_LABELS[edition];

  return {
    issue_id: raw.issue_id.trim(),
    date: raw.date.trim(),
    edition,
    edition_label: editionLabel,
    published_at: raw.published_at.trim(),
    editor_note: typeof raw.editor_note === "string" ? raw.editor_note.trim() : "",
    genres: normalizedGenres,
  };
}

function buildArchiveEntry(issue) {
  const totalArticles = issue.genres.reduce((sum, g) => sum + g.articles.length, 0);
  const firstArticle = issue.genres.find((g) => g.articles.length > 0)?.articles[0];

  return {
    issue_id: issue.issue_id,
    date: issue.date,
    edition: issue.edition,
    edition_label: issue.edition_label,
    published_at: issue.published_at,
    editor_note: issue.editor_note,
    top_headline: firstArticle ? firstArticle.headline : "",
    article_count: totalArticles,
    genres: issue.genres.map((g) => ({
      id: g.id,
      label: g.label,
      count: g.articles.length,
    })),
    path: `data/issues/${issue.issue_id}.json`,
  };
}

async function readExistingArchiveMeta(archivePath) {
  try {
    const raw = await readFile(archivePath, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { issues: parsed, updatedAt: null, maxItems: null };
    }
    if (parsed && Array.isArray(parsed.issues)) {
      return {
        issues: parsed.issues,
        updatedAt: typeof parsed.updated_at === "string" ? parsed.updated_at : null,
        maxItems: typeof parsed.max_items === "number" ? parsed.max_items : null,
      };
    }
    return { issues: [], updatedAt: null, maxItems: null };
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { issues: [], updatedAt: null, maxItems: null };
    }
    throw new Error(`Failed to read existing archive.json: ${err.message}`);
  }
}

function sortArchiveIssuesDesc(entries) {
  return [...entries].sort((a, b) => {
    const timeA = Date.parse(a.published_at || a.date || 0) || 0;
    const timeB = Date.parse(b.published_at || b.date || 0) || 0;
    if (timeB !== timeA) {
      return timeB - timeA;
    }
    return String(b.issue_id || "").localeCompare(String(a.issue_id || ""));
  });
}

async function writePrettyJson(targetPath, data) {
  await writeFile(targetPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function publishIssue(rawInput, options = {}) {
  const {
    dataDir = DATA_DIR,
    dryRun = false,
    archiveOnly = false,
    maxArchiveIssues = MAX_ARCHIVE_ISSUES,
  } = options;

  const issuesDir = path.join(dataDir, "issues");
  const latestPath = path.join(dataDir, "latest.json");
  const archivePath = path.join(dataDir, "archive.json");

  const issue = validateAndNormalizeIssue(rawInput);
  const newEntry = buildArchiveEntry(issue);
  const existingArchive = await readExistingArchiveMeta(archivePath);
  const existingIssues = existingArchive.issues;

  const deduped = existingIssues.filter((item) => item && item.issue_id !== issue.issue_id);
  const updatedIssues = sortArchiveIssuesDesc([newEntry, ...deduped]).slice(0, maxArchiveIssues);

  const archiveUnchanged =
    existingArchive.updatedAt !== null &&
    existingArchive.maxItems === maxArchiveIssues &&
    JSON.stringify(existingIssues) === JSON.stringify(updatedIssues);

  const archivePayload = {
    updated_at: archiveUnchanged ? existingArchive.updatedAt : new Date().toISOString(),
    max_items: maxArchiveIssues,
    total_issues: updatedIssues.length,
    issues: updatedIssues,
  };

  const issueTargetPath = path.join(issuesDir, `${issue.issue_id}.json`);

  if (!dryRun) {
    await mkdir(issuesDir, { recursive: true });
    await writePrettyJson(issueTargetPath, issue);
    if (!archiveOnly) {
      await writePrettyJson(latestPath, issue);
    }
    await writePrettyJson(archivePath, archivePayload);
  }

  return {
    issue,
    archiveEntry: newEntry,
    archivePayload,
    issueTargetPath,
    latestPath,
    archivePath,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }
  if (!args.inputPath) {
    printUsage();
    throw new Error("Missing required argument: <issue.json>");
  }

  const resolvedInput = path.resolve(process.cwd(), args.inputPath);
  const rawText = await readFile(resolvedInput, "utf8");

  let parsedInput;
  try {
    parsedInput = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON in "${args.inputPath}": ${err.message}`);
  }

  const { issue, archiveEntry, archivePayload, issueTargetPath, latestPath, archivePath } =
    await publishIssue(parsedInput, {
      dryRun: args.dryRun,
      archiveOnly: args.archiveOnly,
    });

  if (args.dryRun) {
    console.log(`[DRY RUN] Validation succeeded for "${issue.issue_id}" (${issue.date} ${issue.edition_label}).`);
    console.log(`  Articles: ${archiveEntry.article_count} across ${issue.genres.length} genre(s)`);
    console.log(`  Would write: ${path.relative(PROJECT_ROOT, issueTargetPath)}`);
    if (!args.archiveOnly) {
      console.log(`  Would update: ${path.relative(PROJECT_ROOT, latestPath)}`);
    }
    console.log(
      `  Would update: ${path.relative(PROJECT_ROOT, archivePath)} (${archivePayload.total_issues} issue(s) retained)`
    );
    return;
  }

  console.log(`Published issue "${issue.issue_id}" (${issue.date} ${issue.edition_label}).`);
  console.log(`  Articles: ${archiveEntry.article_count} across ${issue.genres.length} genre(s)`);
  console.log(`  Issue file:   ${path.relative(PROJECT_ROOT, issueTargetPath)}`);
  if (!args.archiveOnly) {
    console.log(`  Latest file:  ${path.relative(PROJECT_ROOT, latestPath)}`);
  } else {
    console.log(`  Latest file:  (skipped due to --archive-only)`);
  }
  console.log(
    `  Archive file: ${path.relative(PROJECT_ROOT, archivePath)} (${archivePayload.total_issues}/${MAX_ARCHIVE_ISSUES} issues)`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
