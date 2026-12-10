import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  buildTargetFilenames,
  createServiceAccountJwt,
  getJstDateString,
  parseCliArgs,
  parseServiceAccountJson,
  selectLatestFilesByName,
} from "./fetch_from_drive.mjs";

describe("fetch_from_drive helpers", () => {
  it("formats JST date string accurately across UTC day boundary", () => {
    // 2026-12-10T22:05:00Z is 2026-12-11T07:05:00+09:00 (JST)
    const utcEvening = new Date("2026-12-10T22:05:00Z");
    assert.equal(getJstDateString(utcEvening), "2026-12-11");

    // 2026-12-10T09:05:00Z is 2026-12-10T18:05:00+09:00 (JST)
    const utcMorning = new Date("2026-12-10T09:05:00Z");
    assert.equal(getJstDateString(utcMorning), "2026-12-10");
  });

  it("builds target filenames in chronological order", () => {
    assert.deepEqual(buildTargetFilenames("2026-12-11", ""), [
      "2026-12-11-morning.json",
      "2026-12-11-evening.json",
    ]);
    assert.deepEqual(buildTargetFilenames("2026-12-11", "morning"), [
      "2026-12-11-morning.json",
    ]);
    assert.deepEqual(buildTargetFilenames("2026-12-11", "evening"), [
      "2026-12-11-evening.json",
    ]);
    assert.throws(() => buildTargetFilenames("2026-02-30", ""), /Invalid target date/);
    assert.throws(() => buildTargetFilenames("2026-12-11", "noon"), /Invalid target edition/);
  });

  it("parses CLI arguments and overrides environment variables", () => {
    const parsed = parseCliArgs(
      ["--date", "2026-12-12", "--edition=evening"],
      { TARGET_DATE: "2026-12-10", TARGET_EDITION: "morning" }
    );
    assert.equal(parsed.date, "2026-12-12");
    assert.equal(parsed.edition, "evening");
  });

  it("deduplicates Drive files by name keeping latest modifiedTime in morning->evening order", () => {
    const selected = selectLatestFilesByName(
      [
        { id: "e1", name: "2026-12-11-evening.json", modifiedTime: "2026-12-11T09:00:00Z" },
        { id: "m-old", name: "2026-12-11-morning.json", modifiedTime: "2026-12-10T22:00:00Z" },
        { id: "m-new", name: "2026-12-11-morning.json", modifiedTime: "2026-12-10T22:10:00Z" },
        { id: "other", name: "2026-12-10-evening.json", modifiedTime: "2026-12-10T09:00:00Z" },
      ],
      ["2026-12-11-morning.json", "2026-12-11-evening.json"]
    );
    assert.deepEqual(
      selected.map((f) => f.id),
      ["m-new", "e1"]
    );
  });

  it("signs a valid RS256 OAuth2 JWT with drive.readonly scope", () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });

    const sa = parseServiceAccountJson(
      JSON.stringify({
        client_email: "nikkan-digest-reader@nikkan-digest-news.iam.gserviceaccount.com",
        private_key: privateKey,
      })
    );

    const jwt = createServiceAccountJwt(sa, 1700000000);
    const parts = jwt.split(".");
    assert.equal(parts.length, 3);

    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    assert.equal(header.alg, "RS256");
    assert.equal(payload.iss, sa.clientEmail);
    assert.equal(payload.scope, "https://www.googleapis.com/auth/drive.readonly");
    assert.equal(payload.exp, 1700003600);

    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    assert.equal(verifier.verify(publicKey, Buffer.from(parts[2], "base64url")), true);
  });
});
