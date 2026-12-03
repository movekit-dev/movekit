import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { importExercises, resolveApiKey } from "../src/importer.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("movekit/importer", () => {
  it("downloads verified files, writes catalog/status/README, skips on re-run, and respects custom README", async () => {
    const tempDir = await mkdtemp(path.join(tmpdir(), "movekit-importer-test-"));
    const videoBytes = Buffer.from("mock-h264-mp4-data");
    const posterBytes = Buffer.from("mock-webp-poster-data");
    const videoSha = createHash("sha256").update(videoBytes).digest("hex");
    const posterSha = createHash("sha256").update(posterBytes).digest("hex");

    let deliveryCalls = 0;
    const mockFetch = async (url, init) => {
      if (url.includes("/exercises")) {
        return jsonResponse({
          data: [
            {
              id: "75",
              slug: "cable-row-bar-standing-row",
              name: "Cable Row Bar Standing Row",
              aliases: ["Standing Cable Row"],
              primaryMuscles: ["Back"],
              secondaryMuscles: ["Biceps"],
              equipment: ["Cable Machine"],
              implementsNeeded: null,
              movementPattern: ["Pull"],
              difficulty: "beginner",
              durationSeconds: 5.8,
              description: "Standing cable row.",
              instructions: ["Pull."],
              commonMistakes: ["Lean back."],
              version: "v1",
              access: "licensed",
              assets: [
                { id: "ex75-video", version: "v1", sha256: videoSha, bytes: videoBytes.length, mediaType: "video/mp4" },
                { id: "ex75-poster", version: "v1", sha256: posterSha, bytes: posterBytes.length, mediaType: "image/webp" },
              ],
            },
          ],
          meta: { requestId: "req_1", catalogRevision: "rev_test", account: "sample" },
          page: { limit: 100, nextCursor: null, hasMore: false, total: 1 },
        });
      }
      if (url.endsWith("/deliveries")) {
        deliveryCalls += 1;
        const { assetIds } = JSON.parse(init.body);
        return jsonResponse({
          data: assetIds.map((assetId) => ({
            id: `grant_${assetId}`,
            assetId,
            exerciseId: "75",
            purpose: "sync",
            url: `https://media.movekit.com/media/${assetId}`,
            expiresAt: "2026-12-03T00:00:00Z",
            mediaType: assetId.endsWith("video") ? "video/mp4" : "image/webp",
            bytes: assetId.endsWith("video") ? videoBytes.length : posterBytes.length,
            sha256: assetId.endsWith("video") ? videoSha : posterSha,
            version: "v1",
          })),
          meta: { requestId: "req_2", catalogRevision: "rev_test" },
        }, 201);
      }
      if (url.endsWith("/ex75-video")) return new Response(videoBytes, { status: 200 });
      if (url.endsWith("/ex75-poster")) return new Response(posterBytes, { status: 200 });
      throw new Error(`Unexpected URL ${url}`);
    };

    try {
      // Dry run writes nothing
      const dry = await importExercises({ cwd: tempDir, apiKey: null, dryRun: true, fetch: mockFetch });
      assert.equal(dry.dryRun, true);
      assert.equal(dry.wouldDownloadCount, 2);
      assert.equal(deliveryCalls, 0);

      // Real import downloads both files
      const first = await importExercises({ cwd: tempDir, apiKey: null, fetch: mockFetch });
      assert.equal(first.exerciseCount, 1);
      assert.equal(first.downloadedCount, 2);
      assert.equal(first.skippedCount, 0);
      assert.equal(deliveryCalls, 1);

      const catalog = JSON.parse(await readFile(path.join(tempDir, "movekit/catalog.json"), "utf8"));
      assert.equal(catalog.generatedBy, "movekit-import");
      assert.equal(catalog.exercises.length, 1);
      assert.match(catalog.exercises[0].files.video.path, /^assets\/ex75-video-.*\.mp4$/);

      const status = JSON.parse(await readFile(path.join(tempDir, "movekit/status.json"), "utf8"));
      assert.equal(status.mode, "sample");
      assert.equal(status.downloaded, 2);

      // User replaces README without marker: re-run must preserve it and skip verified files
      await writeFile(path.join(tempDir, "movekit/README.md"), "# My custom docs\n");
      const second = await importExercises({ cwd: tempDir, apiKey: null, fetch: mockFetch });
      assert.equal(second.downloadedCount, 0);
      assert.equal(second.skippedCount, 2);
      assert.equal(deliveryCalls, 1, "No deliveries requested when all files match SHA-256");
      const customReadme = await readFile(path.join(tempDir, "movekit/README.md"), "utf8");
      assert.equal(customReadme, "# My custom docs\n");

      // .env.local key resolution
      await writeFile(path.join(tempDir, ".env.local"), 'MOVEKIT_API_KEY="mk_live_from_env_local" # comment\n');
      const savedEnv = process.env.MOVEKIT_API_KEY;
      delete process.env.MOVEKIT_API_KEY;
      try {
        const key = resolveApiKey(tempDir);
        assert.equal(key.value, "mk_live_from_env_local");
        assert.equal(key.source, ".env.local");
      } finally {
        if (savedEnv !== undefined) process.env.MOVEKIT_API_KEY = savedEnv;
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps assetsDir sticky, sends MOVEKIT_VIA user-agent, saves hosted offer, and protects account imports", async () => {
    const tempDir = await mkdtemp(path.join(tmpdir(), "movekit-importer-guard-"));
    const videoBytes = Buffer.from("mock-h264-mp4-data-2");
    const videoSha = createHash("sha256").update(videoBytes).digest("hex");
    let seenUserAgent = "";
    let currentAccount = "acct_0123456789abcdef";

    const mockFetch = async (url, init) => {
      if (url.includes("/exercises")) {
        seenUserAgent = init?.headers?.["User-Agent"] ?? "";
        return jsonResponse({
          data: [
            {
              id: "75",
              slug: "cable-row-bar-standing-row",
              name: "Cable Row Bar Standing Row",
              aliases: [],
              primaryMuscles: ["Back"],
              secondaryMuscles: ["Biceps"],
              equipment: ["Cable Machine"],
              implementsNeeded: null,
              movementPattern: ["Pull"],
              difficulty: "beginner",
              durationSeconds: 5.8,
              description: "Standing cable row.",
              instructions: ["Pull."],
              commonMistakes: ["Lean back."],
              version: "v1",
              access: "licensed",
              assets: [{ id: "ex75-video", version: "v1", sha256: videoSha, bytes: videoBytes.length, mediaType: "video/mp4" }],
            },
          ],
          meta: {
            requestId: "req_1",
            catalogRevision: "rev_test",
            account: currentAccount,
            hosted: { summary: "MoveKit Hosted serves clips from URLs.", url: "https://movekit.com/add-ons/hosted", promptUrl: "https://movekit.com/docs/hosted.md" },
          },
          page: { limit: 100, nextCursor: null, hasMore: false, total: 1 },
        });
      }
      if (url.endsWith("/deliveries")) {
        return jsonResponse({
          data: [{ id: "grant_1", assetId: "ex75-video", exerciseId: "75", purpose: "sync", url: "https://media.movekit.com/media/ex75-video", expiresAt: "2026-12-03T00:00:00Z", mediaType: "video/mp4", bytes: videoBytes.length, sha256: videoSha, version: "v1" }],
          meta: { requestId: "req_2", catalogRevision: "rev_test" },
        }, 201);
      }
      if (url.endsWith("/ex75-video")) return new Response(videoBytes, { status: 200 });
      throw new Error(`Unexpected URL ${url}`);
    };

    try {
      const first = await importExercises({
        cwd: tempDir,
        apiKey: "mk_live_testkey",
        assetsDir: "public/movekit",
        via: "prompt",
        fetch: mockFetch,
      });
      assert.match(seenUserAgent, /via=prompt/);
      assert.equal(first.assetsDir, path.join(tempDir, "public/movekit"));

      const status = JSON.parse(await readFile(path.join(tempDir, "movekit/status.json"), "utf8"));
      assert.equal(status.assetsDir, "../public/movekit");
      assert.equal(status.hosted.url, "https://movekit.com/add-ons/hosted");

      // Re-run without assetsDir stays in public/movekit and skips existing file
      const sticky = await importExercises({ cwd: tempDir, apiKey: "mk_live_testkey", fetch: mockFetch });
      assert.equal(sticky.assetsDir, path.join(tempDir, "public/movekit"));
      assert.equal(sticky.skippedCount, 1);

      // Dropping key refuses to overwrite account import with sample
      currentAccount = "sample";
      await assert.rejects(
        () => importExercises({ cwd: tempDir, apiKey: null, fetch: mockFetch }),
        /MOVEKIT_REPLACE_IMPORT=1/,
      );

      // Explicit replaceImport allows switching
      const replaced = await importExercises({ cwd: tempDir, apiKey: null, replaceImport: true, fetch: mockFetch });
      assert.equal(replaced.mode, "sample");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
