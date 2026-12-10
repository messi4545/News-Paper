import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { publishIssue, validateAndNormalizeIssue } from "./update_issue.mjs";

function makeSampleIssue(overrides = {}) {
  return {
    issue_id: "2026-12-11-morning",
    date: "2026-12-11",
    edition: "morning",
    published_at: "2026-12-11T07:00:00+09:00",
    editor_note: "今朝のサンプル号です。",
    genres: [
      {
        id: "general-economy",
        label: "一般・経済",
        articles: [
          {
            headline: "テスト見出し1",
            summary: "テスト要約1です。2文目で補足を入れます。",
            key_point: "テスト要点",
            source_name: "テスト新聞",
            source_url: "https://example.com/news/1",
          },
        ],
      },
      {
        id: "ai-it",
        label: "AI・IT",
        articles: [
          {
            headline: "テスト見出し2",
            summary: "AI関連の簡潔な要約です。",
            source_name: "Tech Test",
            source_url: "https://example.com/tech/2",
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("validateAndNormalizeIssue", () => {
  it("normalizes valid issue and auto-populates edition_label", () => {
    const normalized = validateAndNormalizeIssue(
      makeSampleIssue({ edition: "evening", issue_id: "2026-12-11-evening" })
    );
    assert.equal(normalized.edition_label, "夕刊");
    assert.equal(normalized.genres.length, 2);
    assert.equal(normalized.genres[0].articles[0].headline, "テスト見出し1");
  });

  it("rejects missing or non-http(s) source_url", () => {
    const badMissing = makeSampleIssue();
    delete badMissing.genres[0].articles[0].source_url;
    assert.throws(() => validateAndNormalizeIssue(badMissing), /source_url/);

    const badScheme = makeSampleIssue();
    badScheme.genres[0].articles[0].source_url = "javascript:alert(1)";
    assert.throws(() => validateAndNormalizeIssue(badScheme), /source_url/);
  });

  it("rejects forbidden copyright fields such as full_text and image_url", () => {
    const withImage = makeSampleIssue();
    withImage.genres[0].articles[0].image_url = "https://example.com/photo.jpg";
    assert.throws(() => validateAndNormalizeIssue(withImage), /copyright compliance/);

    const withBody = makeSampleIssue();
    withBody.genres[1].articles[0].full_text = "転載された本文";
    assert.throws(() => validateAndNormalizeIssue(withBody), /copyright compliance/);
  });

  it("rejects unsafe issue_id and invalid calendar dates", () => {
    assert.throws(
      () => validateAndNormalizeIssue(makeSampleIssue({ issue_id: "../../etc/passwd" })),
      /issue_id/
    );
    assert.throws(
      () => validateAndNormalizeIssue(makeSampleIssue({ date: "2026-02-30" })),
      /date/
    );
  });

  it("rejects duplicate genre ids", () => {
    const dup = makeSampleIssue({
      genres: [
        { id: "ai-it", label: "AI・IT", articles: [] },
        { id: "ai-it", label: "AI・IT 2", articles: [] },
      ],
    });
    assert.throws(() => validateAndNormalizeIssue(dup), /duplicated/);
  });
});

describe("publishIssue", () => {
  it("writes issue file, updates latest.json, deduplicates, sorts newest-first, and enforces 30-item cap", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "newspaper-test-"));
    try {
      // Publish 32 sequential issues to test 30-item cap & descending sort
      for (let day = 1; day <= 16; day++) {
        const dd = String(day).padStart(2, "0");
        await publishIssue(
          makeSampleIssue({
            issue_id: `2026-12-${dd}-morning`,
            date: `2026-12-${dd}`,
            edition: "morning",
            published_at: `2026-12-${dd}T07:00:00+09:00`,
          }),
          { dataDir: tempDir }
        );
        await publishIssue(
          makeSampleIssue({
            issue_id: `2026-12-${dd}-evening`,
            date: `2026-12-${dd}`,
            edition: "evening",
            published_at: `2026-12-${dd}T18:00:00+09:00`,
          }),
          { dataDir: tempDir }
        );
      }

      // Re-publish an existing issue to verify deduplication
      await publishIssue(
        makeSampleIssue({
          issue_id: "2026-12-16-evening",
          date: "2026-12-16",
          edition: "evening",
          published_at: "2026-12-16T18:00:00+09:00",
          editor_note: "更新済みメモ",
        }),
        { dataDir: tempDir }
      );

      const latest = JSON.parse(await readFile(path.join(tempDir, "latest.json"), "utf8"));
      const archive = JSON.parse(await readFile(path.join(tempDir, "archive.json"), "utf8"));

      assert.equal(latest.issue_id, "2026-12-16-evening");
      assert.equal(latest.editor_note, "更新済みメモ");
      assert.equal(archive.total_issues, 30);
      assert.equal(archive.issues.length, 30);
      assert.equal(archive.issues[0].issue_id, "2026-12-16-evening");
      assert.equal(archive.issues[1].issue_id, "2026-12-16-morning");
      assert.equal(archive.issues[29].issue_id, "2026-12-02-morning");

      // Test --archive-only does not overwrite latest.json
      await publishIssue(
        makeSampleIssue({
          issue_id: "2026-12-05-morning",
          date: "2026-12-05",
          edition: "morning",
          published_at: "2026-12-05T07:00:00+09:00",
          editor_note: "過去号修正",
        }),
        { dataDir: tempDir, archiveOnly: true }
      );
      const latestAfter = JSON.parse(await readFile(path.join(tempDir, "latest.json"), "utf8"));
      assert.equal(latestAfter.issue_id, "2026-12-16-evening");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("does not write files during dryRun", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "newspaper-dryrun-"));
    try {
      await publishIssue(makeSampleIssue(), { dataDir: tempDir, dryRun: true });
      await assert.rejects(readFile(path.join(tempDir, "latest.json"), "utf8"));
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("preserves archive.json updated_at when re-publishing identical issue (idempotent)", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "newspaper-idempotent-"));
    try {
      const sample = makeSampleIssue();
      await publishIssue(sample, { dataDir: tempDir });
      const firstArchiveRaw = await readFile(path.join(tempDir, "archive.json"), "utf8");

      await new Promise((resolve) => setTimeout(resolve, 20));
      await publishIssue(sample, { dataDir: tempDir });
      const secondArchiveRaw = await readFile(path.join(tempDir, "archive.json"), "utf8");

      assert.equal(secondArchiveRaw, firstArchiveRaw);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
