#!/usr/bin/env node
/**
 * Fetch Daily Digest Issue JSON(s) directly from Google Drive using Node.js standard libraries only.
 *
 * Environment variables:
 *   GDRIVE_SERVICE_ACCOUNT_JSON  Google Cloud Service Account JSON string (required)
 *   GDRIVE_FOLDER_ID             Google Drive folder ID containing public issue JSONs (required)
 *   TARGET_DATE                  Optional YYYY-MM-DD (defaults to today in Asia/Tokyo / JST)
 *   TARGET_EDITION               Optional "morning" | "evening" | "all" (defaults to all available for date)
 *   GITHUB_OUTPUT                Optional path to GitHub Actions step output file
 *
 * CLI arguments (override environment variables):
 *   --date YYYY-MM-DD
 *   --edition morning|evening|all
 *   --out-dir <path>             Defaults to .tmp/ under project root
 *   --help, -h
 *
 * Behavior:
 *   - Uses RS256 JWT (node:crypto) + fetch() to obtain an OAuth2 access token
 *     (scope: https://www.googleapis.com/auth/drive.readonly).
 *   - Searches for matching issue JSON files (YYYY-MM-DD-morning.json / YYYY-MM-DD-evening.json)
 *     directly inside GDRIVE_FOLDER_ID.
 *   - If no matching files exist yet in Drive, exits cleanly with code 0 and outputs found=false
 *     so workflows can skip downstream steps without failing.
 *   - Downloads matching file(s) into .tmp/, validates JSON syntax via JSON.parse(),
 *     and emits found/count/files/issues outputs (chronological order: morning before evening).
 */

import crypto from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const VALID_EDITIONS = new Set(["morning", "evening", "all"]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DEFAULT_TMP_DIR = path.join(PROJECT_ROOT, ".tmp");

function printUsage() {
  console.log(`Usage:
  node scripts/fetch_from_drive.mjs [--date YYYY-MM-DD] [--edition morning|evening|all] [--out-dir <dir>]

Environment variables:
  GDRIVE_SERVICE_ACCOUNT_JSON  Service Account JSON credentials (required)
  GDRIVE_FOLDER_ID             Target Google Drive folder ID (required)
  TARGET_DATE                  Target date in YYYY-MM-DD (JST, optional)
  TARGET_EDITION               Target edition: morning | evening | all (optional)
`);
}

export function parseCliArgs(argv, env = process.env) {
  const result = {
    date: (env.TARGET_DATE || "").trim(),
    edition: (env.TARGET_EDITION || "").trim().toLowerCase(),
    outDir: DEFAULT_TMP_DIR,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      result.help = true;
    } else if (token === "--date") {
      const value = argv[++i];
      if (!value) {
        throw new Error("Missing value for --date");
      }
      result.date = value.trim();
    } else if (token.startsWith("--date=")) {
      result.date = token.slice("--date=".length).trim();
    } else if (token === "--edition") {
      const value = argv[++i];
      if (!value) {
        throw new Error("Missing value for --edition");
      }
      result.edition = value.trim().toLowerCase();
    } else if (token.startsWith("--edition=")) {
      result.edition = token.slice("--edition=".length).trim().toLowerCase();
    } else if (token === "--out-dir") {
      const value = argv[++i];
      if (!value) {
        throw new Error("Missing value for --out-dir");
      }
      result.outDir = path.resolve(process.cwd(), value.trim());
    } else if (token.startsWith("--out-dir=")) {
      result.outDir = path.resolve(process.cwd(), token.slice("--out-dir=".length).trim());
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return result;
}

export function getJstDateString(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

export function isValidCalendarDate(dateStr) {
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

export function buildTargetFilenames(date, edition = "") {
  if (!isValidCalendarDate(date)) {
    throw new Error(`Invalid target date "${date}". Expected YYYY-MM-DD.`);
  }
  const normalizedEdition = (edition || "").trim().toLowerCase();
  if (normalizedEdition && !VALID_EDITIONS.has(normalizedEdition)) {
    throw new Error(
      `Invalid target edition "${edition}". Expected "morning", "evening", "all", or empty.`
    );
  }

  if (normalizedEdition === "morning") {
    return [`${date}-morning.json`];
  }
  if (normalizedEdition === "evening") {
    return [`${date}-evening.json`];
  }
  // Chronological order: morning first, evening second so latest.json ends on evening when both exist.
  return [`${date}-morning.json`, `${date}-evening.json`];
}

export function parseServiceAccountJson(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error("Environment variable GDRIVE_SERVICE_ACCOUNT_JSON is required.");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.trim());
  } catch (err) {
    throw new Error(`GDRIVE_SERVICE_ACCOUNT_JSON is not valid JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("GDRIVE_SERVICE_ACCOUNT_JSON must be a JSON object.");
  }
  if (typeof parsed.client_email !== "string" || !parsed.client_email.trim()) {
    throw new Error("Service account JSON is missing client_email.");
  }
  if (typeof parsed.private_key !== "string" || !parsed.private_key.trim()) {
    throw new Error("Service account JSON is missing private_key.");
  }
  const privateKey = parsed.private_key.includes("\\n")
    ? parsed.private_key.replace(/\\n/g, "\n")
    : parsed.private_key;

  return {
    clientEmail: parsed.client_email.trim(),
    privateKey,
    tokenUri:
      typeof parsed.token_uri === "string" && parsed.token_uri.trim()
        ? parsed.token_uri.trim()
        : DEFAULT_TOKEN_URI,
  };
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function createServiceAccountJwt(serviceAccount, nowSec = Math.floor(Date.now() / 1000)) {
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: serviceAccount.clientEmail,
    scope: DRIVE_READONLY_SCOPE,
    aud: serviceAccount.tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(payload)
  )}`;

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(serviceAccount.privateKey);

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

async function fetchAccessToken(serviceAccount, fetchImpl = fetch) {
  const assertion = createServiceAccountJwt(serviceAccount);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const res = await fetchImpl(serviceAccount.tokenUri, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`OAuth2 token request failed (${res.status}): ${text}`);
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`OAuth2 token response was not valid JSON: ${err.message}`);
  }
  if (!data?.access_token) {
    throw new Error("OAuth2 token response did not include access_token.");
  }
  return data.access_token;
}

function escapeDriveQueryValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function selectLatestFilesByName(files, targetFilenames) {
  const bestByName = new Map();
  for (const file of files) {
    if (!file || !file.id || !file.name) continue;
    if (!targetFilenames.includes(file.name)) continue;

    const existing = bestByName.get(file.name);
    if (!existing) {
      bestByName.set(file.name, file);
      continue;
    }
    const existingTime = Date.parse(existing.modifiedTime || 0) || 0;
    const candidateTime = Date.parse(file.modifiedTime || 0) || 0;
    if (candidateTime > existingTime) {
      bestByName.set(file.name, file);
    }
  }

  // Return strictly in targetFilenames order (morning before evening).
  return targetFilenames.map((name) => bestByName.get(name)).filter(Boolean);
}

async function searchTargetFiles(accessToken, folderId, targetFilenames, fetchImpl = fetch) {
  const escapedFolderId = escapeDriveQueryValue(folderId);
  const nameClauses = targetFilenames
    .map((name) => `name = '${escapeDriveQueryValue(name)}'`)
    .join(" or ");
  const query = `'${escapedFolderId}' in parents and trashed = false and (${nameClauses})`;

  const params = new URLSearchParams({
    q: query,
    fields: "files(id,name,mimeType,modifiedTime,size)",
    orderBy: "modifiedTime desc",
    pageSize: "50",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });

  const res = await fetchImpl(`${DRIVE_FILES_API}?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Google Drive search failed (${res.status}): ${text}`);
  }

  const data = JSON.parse(text);
  const files = Array.isArray(data?.files) ? data.files : [];
  return selectLatestFilesByName(files, targetFilenames);
}

async function downloadDriveFileText(accessToken, file, fetchImpl = fetch) {
  const isGoogleDoc = file.mimeType === "application/vnd.google-apps.document";
  const url = isGoogleDoc
    ? `${DRIVE_FILES_API}/${encodeURIComponent(file.id)}/export?mimeType=text/plain`
    : `${DRIVE_FILES_API}/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;

  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Failed to download "${file.name}" (${file.id}) [${res.status}]: ${text}`);
  }
  return text.replace(/^\uFEFF/, "");
}

async function writeGithubOutputs(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;

  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`);
  await appendFile(outputPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), process.env);
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const folderId = (process.env.GDRIVE_FOLDER_ID || "").trim();
  if (!folderId) {
    throw new Error("Environment variable GDRIVE_FOLDER_ID is required.");
  }

  const serviceAccount = parseServiceAccountJson(process.env.GDRIVE_SERVICE_ACCOUNT_JSON);
  const targetDate = args.date || getJstDateString();
  const targetFilenames = buildTargetFilenames(targetDate, args.edition);

  console.log(
    `Searching Google Drive folder (${folderId}) for date=${targetDate}, candidates=[${targetFilenames.join(
      ", "
    )}]...`
  );

  const accessToken = await fetchAccessToken(serviceAccount);
  const matchedFiles = await searchTargetFiles(accessToken, folderId, targetFilenames);

  if (matchedFiles.length === 0) {
    console.log(
      `未着のためスキップ: 対象ファイル (${targetFilenames.join(", ")}) はまだ Google Drive に存在しません。`
    );
    await writeGithubOutputs({
      found: "false",
      count: "0",
      files: "",
      issues: "",
    });
    return;
  }

  await mkdir(args.outDir, { recursive: true });

  const downloadedRelativePaths = [];
  const issueIds = [];

  for (const file of matchedFiles) {
    console.log(`Downloading ${file.name} (id=${file.id}, modifiedTime=${file.modifiedTime || "unknown"})...`);
    const rawText = await downloadDriveFileText(accessToken, file);

    try {
      JSON.parse(rawText);
    } catch (err) {
      throw new Error(`Downloaded file "${file.name}" is not valid JSON: ${err.message}`);
    }

    const outPath = path.join(args.outDir, file.name);
    await writeFile(outPath, rawText, "utf8");

    const relPath = path.relative(PROJECT_ROOT, outPath).replace(/\\/g, "/");
    downloadedRelativePaths.push(relPath);
    issueIds.push(file.name.replace(/\.json$/i, ""));
    console.log(`Saved & syntax-checked: ${relPath}`);
  }

  await writeGithubOutputs({
    found: "true",
    count: String(downloadedRelativePaths.length),
    files: downloadedRelativePaths.join(" "),
    issues: issueIds.join(","),
  });

  console.log(`Done: fetched ${downloadedRelativePaths.length} issue JSON file(s).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
