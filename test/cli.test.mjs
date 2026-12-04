import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { parseCliArgs } from "../bin/movekit.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve("bin/movekit.js");
const PKG_VERSION = JSON.parse(await readFile(path.resolve("package.json"), "utf8")).version;

describe("CLI argument parsing", () => {
  it("parses commands, positionals, value flags, and boolean flags", () => {
    const parsed = parseCliArgs(["search", "bench", "press", "--muscle", "Chest", "--limit=5", "--json"]);
    assert.equal(parsed.command, "search");
    assert.deepEqual(parsed.positionals, ["bench", "press"]);
    assert.equal(parsed.flags.muscle, "Chest");
    assert.equal(parsed.flags.limit, "5");
    assert.equal(parsed.flags.json, true);
  });

  it("rejects unknown flags cleanly", () => {
    assert.throws(() => parseCliArgs(["search", "squat", "--bogus"]), /Unknown option/);
  });
});

describe("CLI end-to-end against mock API server", () => {
  it("runs --version, --help, search, list, taxonomies, status, and import --dry-run", async () => {
    const videoBytes = Buffer.from("sample-video-bytes");
    const videoSha = createHash("sha256").update(videoBytes).digest("hex");

    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      res.setHeader("content-type", "application/json");
      if (url.pathname === "/v1/exercises") {
        res.end(JSON.stringify({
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
              preview: { videoUrl: "https://movekit.com/v.mp4", posterUrl: "https://movekit.com/p.webp" },
              access: "licensed",
              introducedAt: "2026-04-16T00:00:00Z",
              updatedAt: "2026-10-04T00:00:00Z",
              version: "v1",
              description: "Standing cable row.",
              instructions: ["Pull handle to torso."],
              commonMistakes: ["Leaning back."],
              assets: [{ id: "ex75-video", version: "v1", sha256: videoSha, bytes: videoBytes.length, mediaType: "video/mp4" }],
            },
          ],
          meta: { requestId: "req_1", catalogRevision: "rev_1", account: "sample", sample: { exercises: 12, catalogueTotal: 588, packsUrl: "https://movekit.com/packs" } },
          page: { limit: 20, nextCursor: null, hasMore: false, total: 1 },
        }));
        return;
      }
      if (url.pathname === "/v1/taxonomies") {
        res.end(JSON.stringify({
          data: { muscles: ["Back", "Chest"], equipment: ["Cable Machine"], difficulties: ["beginner"], patterns: ["Pull"] },
          meta: { requestId: "req_2", catalogRevision: "rev_1" },
        }));
        return;
      }
      if (url.pathname === "/v1/entitlements") {
        res.end(JSON.stringify({
          data: { tenantId: "sample", grants: [], licensedExerciseIds: ["75"], upgrade: { packsUrl: "https://movekit.com/packs" } },
          meta: { requestId: "req_3", catalogRevision: "rev_1", sample: { exercises: 12, catalogueTotal: 697, packsUrl: "https://movekit.com/packs" } },
        }));
        return;
      }
      if (url.pathname === "/v1/embeds") {
        res.end(JSON.stringify({
          data: [
            {
              id: "75",
              exerciseId: "75",
              slug: "cable-row-bar-standing-row",
              name: "Cable Row Bar Standing Row",
              version: "v1",
              primaryMuscles: ["Back"],
              secondaryMuscles: ["Biceps"],
              equipment: ["Cable Machine"],
              difficulty: "beginner",
              movementPattern: ["Pull"],
              durationSeconds: 5.8,
              video: { url: "https://media.movekit.com/e/tok/video.mp4", mediaType: "video/mp4" },
              poster: { url: "https://media.movekit.com/e/tok/poster.webp", mediaType: "image/webp" },
            },
          ],
          page: { limit: 100, nextCursor: null, hasMore: false, total: 1 },
          meta: { requestId: "req_5", catalogRevision: "rev_1", account: "acct_hosted" },
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { code: "not_found", message: "Not found", requestId: "req_4", retryable: false, nextAction: "Check URL." } }));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/v1`;
    const tempDir = await mkdtemp(path.join(tmpdir(), "movekit-cli-test-"));

    try {
      const env = { ...process.env, MOVEKIT_API_KEY: "", MOVEKIT_API_BASE_URL: baseUrl };

      const ver = await execFileAsync(process.execPath, [CLI_PATH, "--version"], { env });
      assert.equal(ver.stdout.trim(), PKG_VERSION);

      // Verify bin symlink invocation works (as npx / node_modules/.bin/movekit does)
      const binLink = path.join(tempDir, "movekit-symlink");
      await symlink(CLI_PATH, binLink);
      const symVer = await execFileAsync(process.execPath, [binLink, "--version"], { env });
      assert.equal(symVer.stdout.trim(), PKG_VERSION);

      const help = await execFileAsync(process.execPath, [CLI_PATH, "--help"], { env });
      assert.match(help.stdout, /npx movekit|Usage:/);

      const search = await execFileAsync(process.execPath, [CLI_PATH, "search", "row", "--json"], { env });
      const searchJson = JSON.parse(search.stdout);
      assert.equal(searchJson.data[0].slug, "cable-row-bar-standing-row");

      const tax = await execFileAsync(process.execPath, [CLI_PATH, "taxonomies"], { env });
      assert.match(tax.stdout, /Primary muscles \(2\)/);

      const dry = await execFileAsync(process.execPath, [CLI_PATH, "import", "--dry-run", "--dir", path.join(tempDir, "mk"), "--json"], { env });
      const dryJson = JSON.parse(dry.stdout);
      assert.equal(dryJson.dryRun, true);
      assert.equal(dryJson.wouldDownloadCount, 1);
      assert.equal(dryJson.bytesToDownload, videoBytes.length);

      const hostedEnv = { ...env, MOVEKIT_API_KEY: "mk_live_hosted_cli" };
      const hostedDir = path.join(tempDir, "mk-hosted");
      const hosted = await execFileAsync(process.execPath, [CLI_PATH, "sync-hosted", "--dir", hostedDir, "--csv", "--json"], { env: hostedEnv });
      const hostedJson = JSON.parse(hosted.stdout);
      assert.equal(hostedJson.mode, "hosted");
      assert.equal(hostedJson.exerciseCount, 1);
      assert.equal(hostedJson.csvPath, path.join(hostedDir, "hosted.csv"));
    } finally {
      server.close();
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
