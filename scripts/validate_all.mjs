#!/usr/bin/env node
/**
 * Validates all published newspaper JSON data under public/data/ for CI and pre-deploy checks:
 * - public/data/latest.json schema & copyright compliance
 * - Every file under public/data/issues/*.json
 * - public/data/archive.json structure, uniqueness, 30-item cap, and cross-file consistency
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateAndNormalizeIssue } from "./update_issue.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(PROJECT_ROOT, "public", "data");
const ISSUES_DIR = path.join(DATA_DIR, "issues");
const LATEST_PATH = path.join(DATA_DIR, "latest.json");
const ARCHIVE_PATH = path.join(DATA_DIR, "archive.json");

async function readJson(filePath) {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function main() {
  const errors = [];

  // 1. Validate latest.json
  let latestIssue = null;
  try {
    const rawLatest = await readJson(LATEST_PATH);
    latestIssue = validateAndNormalizeIssue(rawLatest);
  } catch (err) {
    errors.push(`public/data/latest.json: ${err.message}`);
  }

  // 2. Validate every file in public/data/issues/*.json
  const issueMap = new Map();
  const entries = await readdir(ISSUES_DIR);
  const jsonFiles = entries.filter((name) => name.endsWith(".json")).sort();

  if (jsonFiles.length === 0) {
    errors.push("public/data/issues/ contains no JSON issue files.");
  }

  for (const filename of jsonFiles) {
    const fullPath = path.join(ISSUES_DIR, filename);
    try {
      const parsed = await readJson(fullPath);
      const normalized = validateAndNormalizeIssue(parsed);
      const expectedName = `${normalized.issue_id}.json`;
      if (filename !== expectedName) {
        errors.push(`public/data/issues/${filename}: filename does not match issue_id "${normalized.issue_id}".`);
      }
      issueMap.set(normalized.issue_id, normalized);
    } catch (err) {
      errors.push(`public/data/issues/${filename}: ${err.message}`);
    }
  }

  // 3. Validate latest.json matches its issue file
  if (latestIssue) {
    if (!issueMap.has(latestIssue.issue_id)) {
      errors.push(
        `public/data/latest.json references issue_id "${latestIssue.issue_id}" which is missing from public/data/issues/.`
      );
    }
  }

  // 4. Validate archive.json
  try {
    const archive = await readJson(ARCHIVE_PATH);
    const items = Array.isArray(archive) ? archive : archive?.issues;
    if (!Array.isArray(items) || items.length === 0) {
      errors.push("public/data/archive.json must contain a non-empty issues array.");
    } else {
      if (items.length > 30) {
        errors.push(`public/data/archive.json exceeds maximum 30 issues (found ${items.length}).`);
      }
      const seenIds = new Set();
      items.forEach((item, idx) => {
        if (!item?.issue_id) {
          errors.push(`archive.json issues[${idx}] is missing issue_id.`);
          return;
        }
        if (seenIds.has(item.issue_id)) {
          errors.push(`archive.json has duplicate issue_id "${item.issue_id}".`);
        }
        seenIds.add(item.issue_id);

        if (!issueMap.has(item.issue_id)) {
          errors.push(`archive.json references missing issue file for "${item.issue_id}".`);
        }
        const expectedPath = `data/issues/${item.issue_id}.json`;
        if (item.path !== expectedPath) {
          errors.push(`archive.json issues[${idx}].path should be "${expectedPath}", got "${item.path}".`);
        }
      });

      if (latestIssue && !seenIds.has(latestIssue.issue_id)) {
        errors.push(`latest.json issue_id "${latestIssue.issue_id}" is not listed in archive.json.`);
      }
    }
  } catch (err) {
    errors.push(`public/data/archive.json: ${err.message}`);
  }

  if (errors.length > 0) {
    console.error(`Data validation failed (${errors.length} error${errors.length === 1 ? "" : "s"}):`);
    errors.forEach((e, i) => console.error(`  ${i + 1}. ${e}`));
    process.exit(1);
  }

  console.log(
    `OK: Validated latest.json ("${latestIssue.issue_id}"), ${issueMap.size} issue file(s), and archive.json.`
  );
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
