import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  createMoveKitClient,
  exerciseUrl,
  links,
  MOVEKIT_API_BASE_URL,
  MOVEKIT_URL,
  MoveKitError,
} from "../index.js";

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

describe("movekit core helpers", () => {
  it("preserves 0.0.2 exports and canonical links", () => {
    assert.equal(MOVEKIT_URL, "https://movekit.com");
    assert.equal(MOVEKIT_API_BASE_URL, "https://api.movekit.com/v1");
    assert.equal(exerciseUrl("barbell-squat"), "https://movekit.com/exercises/barbell-squat");
    assert.throws(() => exerciseUrl("Not A Slug!"), TypeError);
    assert.equal(links.library, "https://movekit.com/library");
    assert.equal(links.docs, "https://movekit.com/docs");
    assert.equal(links.mcp, "https://movekit.com/mcp");
  });
});

describe("MoveKitClient", () => {
  it("sends no Authorization header in keyless mode and sends Bearer token when keyed", async () => {
    const seen = [];
    const mockFetch = async (url, init) => {
      seen.push({ url, auth: init?.headers?.Authorization ?? null });
      return jsonResponse({
        data: [],
        meta: { requestId: "req_1", catalogRevision: "rev_1", account: "sample" },
        page: { limit: 10, nextCursor: null, hasMore: false, total: 0 },
      });
    };

    const keyless = createMoveKitClient({ apiKey: null, fetch: mockFetch });
    assert.equal(keyless.hasApiKey, false);
    await keyless.listExercises({ q: "squat", muscle: "Quadriceps", access: "all", limit: 10 });
    assert.equal(seen[0].auth, null);
    assert.match(seen[0].url, /\/exercises\?q=squat&muscle=Quadriceps&access=all&limit=10$/);

    const keyed = createMoveKitClient({ apiKey: "mk_live_testkey123", fetch: mockFetch });
    assert.equal(keyed.hasApiKey, true);
    await keyed.listExercises({ limit: 5 });
    assert.equal(seen[1].auth, "Bearer mk_live_testkey123");
  });

  it("walks cursor pages in iterateExercises", async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      if (!url.includes("cursor=")) {
        return jsonResponse({
          data: [{ id: "1", slug: "a" }, { id: "2", slug: "b" }],
          meta: { requestId: "req_1", catalogRevision: "rev_1" },
          page: { limit: 2, nextCursor: "cur_2", hasMore: true, total: 3 },
        });
      }
      return jsonResponse({
        data: [{ id: "3", slug: "c" }],
        meta: { requestId: "req_2", catalogRevision: "rev_1" },
        page: { limit: 2, nextCursor: null, hasMore: false, total: 3 },
      });
    };

    const client = createMoveKitClient({ apiKey: null, fetch: mockFetch });
    const items = [];
    for await (const ex of client.iterateExercises({ limit: 2 })) {
      items.push(ex.slug);
    }
    assert.deepEqual(items, ["a", "b", "c"]);
    assert.equal(calls.length, 2);
    assert.ok(calls[1].includes("cursor=cur_2"));
  });

  it("retries 429 honoring Retry-After and surfaces MoveKitError when exhausted", async () => {
    let tries = 0;
    const mockFetch = async () => {
      tries += 1;
      if (tries === 1) {
        return jsonResponse(
          { error: { code: "rate_limit_exceeded", message: "Slow down", requestId: "req_rl", retryable: true, nextAction: "Wait." } },
          429,
          { "retry-after": "0" },
        );
      }
      return jsonResponse({ data: { muscles: ["Chest"], equipment: ["Barbell"], difficulties: ["beginner"], patterns: ["Push"] }, meta: { requestId: "req_ok", catalogRevision: "r1" } });
    };

    const client = createMoveKitClient({ apiKey: null, fetch: mockFetch, maxRetries: 2 });
    const res = await client.getTaxonomies();
    assert.equal(tries, 2);
    assert.deepEqual(res.data.muscles, ["Chest"]);

    const always429 = createMoveKitClient({
      apiKey: null,
      maxRetries: 0,
      fetch: async () =>
        jsonResponse(
          { error: { code: "rate_limit_exceeded", message: "Too many requests", requestId: "req_rl2", retryable: true, nextAction: "Wait 12 seconds." } },
          429,
          { "retry-after": "12" },
        ),
    });

    await assert.rejects(
      () => always429.getTaxonomies(),
      (err) => {
        assert.ok(err instanceof MoveKitError);
        assert.equal(err.status, 429);
        assert.equal(err.code, "rate_limit_exceeded");
        assert.equal(err.retryAfter, 12);
        assert.equal(err.requestId, "req_rl2");
        assert.match(err.message, /Retry after 12s/);
        return true;
      },
    );
  });

  it("exposes purchase links on 403 asset_not_licensed and redacts keys on errors", async () => {
    const secret = "mk_live_secretValueShouldNeverLeak123456";
    const client = createMoveKitClient({
      apiKey: secret,
      maxRetries: 0,
      fetch: async (url) => {
        if (url.includes("locked-move")) {
          return jsonResponse(
            {
              error: {
                code: "asset_not_licensed",
                message: "Not in sample.",
                requestId: "req_403",
                retryable: false,
                nextAction: "Buy a pack.",
                purchase: {
                  exerciseUrl: "https://movekit.com/exercises/barbell-bench-press",
                  packs: [{ id: "pack-12", name: "Complete Pack", url: "https://movekit.com/packs" }],
                },
              },
            },
            403,
          );
        }
        return jsonResponse(
          { error: { code: "invalid_api_key", message: `Bad key ${secret}`, requestId: "req_401", retryable: false, nextAction: "Check key." } },
          401,
        );
      },
    });

    await assert.rejects(
      () => client.getExercise("locked-move"),
      (err) => {
        assert.ok(err instanceof MoveKitError);
        assert.equal(err.status, 403);
        assert.equal(err.code, "asset_not_licensed");
        assert.equal(err.purchase?.exerciseUrl, "https://movekit.com/exercises/barbell-bench-press");
        return true;
      },
    );

    await assert.rejects(
      () => client.getUsage(),
      (err) => {
        assert.ok(err instanceof MoveKitError);
        assert.equal(err.status, 401);
        assert.ok(!err.message.includes(secret), "API key must be redacted from error messages");
        assert.ok(err.message.includes("[key hidden]"));
        return true;
      },
    );
  });

  it("batches getDownloadUrls in groups of 50 and verifies downloadDelivery SHA-256 without sending auth", async () => {
    const batchSizes = [];
    const payloadBytes = Buffer.from("fake-mp4-video-content");
    const validSha = createHash("sha256").update(payloadBytes).digest("hex");
    let mediaAuthSeen = "unset";

    const mockFetch = async (url, init) => {
      if (url.endsWith("/deliveries")) {
        const body = JSON.parse(init.body);
        batchSizes.push(body.assetIds.length);
        return jsonResponse({
          data: body.assetIds.map((assetId, idx) => ({
            id: `grant_${idx}`,
            assetId,
            exerciseId: "75",
            purpose: "sync",
            url: `https://media.movekit.com/media/grant_${idx}?t=tok`,
            expiresAt: "2026-12-03T00:00:00Z",
            mediaType: "video/mp4",
            bytes: payloadBytes.length,
            sha256: validSha,
            version: "v1",
          })),
          meta: { requestId: "req_d", catalogRevision: "r1" },
        }, 201);
      }
      mediaAuthSeen = init?.headers?.Authorization ?? null;
      return new Response(payloadBytes, { status: 200, headers: { "content-type": "video/mp4" } });
    };

    const client = createMoveKitClient({ apiKey: "mk_live_abc", fetch: mockFetch });
    const ids = Array.from({ length: 65 }, (_, i) => `ex${i + 1}-video`);
    const deliveries = await client.getDownloadUrls(ids);
    assert.deepEqual(batchSizes, [50, 15]);
    assert.equal(deliveries.data.length, 65);

    const downloaded = await client.downloadDelivery(deliveries.data[0]);
    assert.equal(mediaAuthSeen, null, "Delivery URL downloads must never send Authorization header");
    assert.equal(Buffer.from(downloaded).toString(), "fake-mp4-video-content");

    await assert.rejects(
      () => client.downloadDelivery({ ...deliveries.data[0], sha256: "0".repeat(64) }),
      (err) => err instanceof MoveKitError && err.code === "checksum_mismatch",
    );
  });

  it("matches exact slugs, names, aliases, abbreviations, and typos in checkCoverage", async () => {
    const mockCatalog = {
      count: 3,
      exercises: [
        {
          id: "19",
          slug: "barbell-bench-press",
          name: "Barbell Bench Press",
          aliases: ["Bench Press", "BB Bench Press"],
          url: "https://movekit.com/exercises/barbell-bench-press",
        },
        {
          id: "75",
          slug: "dumbbell-romanian-deadlift",
          name: "Dumbbell Romanian Deadlift",
          aliases: ["DB RDL"],
          url: "https://movekit.com/exercises/dumbbell-romanian-deadlift",
        },
        {
          id: "101",
          slug: "pull-ups",
          name: "Pull Ups",
          aliases: ["Pull-Up", "Pullups"],
          url: "https://movekit.com/exercises/pull-ups",
        },
      ],
      license: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/", attribution: "MoveKit", note: "Data only." },
      about: "MoveKit",
    };

    const mockFetch = async (url) => {
      if (url.endsWith("/catalog.json")) return jsonResponse(mockCatalog);
      if (url.endsWith("/entitlements")) {
        return jsonResponse({
          data: { tenantId: "sample", grants: [], licensedExerciseIds: ["75"], upgrade: { packsUrl: "https://movekit.com/packs" } },
          meta: { requestId: "req_e", catalogRevision: "r1" },
        });
      }
      throw new Error(`Unexpected url ${url}`);
    };

    const client = createMoveKitClient({ apiKey: null, fetch: mockFetch });
    const report = await client.checkCoverage([
      "barbell-bench-press",
      "Bench Press",
      "db rdl",
      "Pull Up",
      "Barbel Bench Pres",
      "Underwater Basket Weaving",
    ]);

    assert.equal(report.total, 6);
    assert.equal(report.matchedCount, 5);
    assert.equal(report.unmatchedCount, 1);
    assert.equal(report.ownedCount, 1);
    assert.deepEqual(report.unmatched, ["Underwater Basket Weaving"]);
    assert.equal(report.matched[0].matchType, "exact_slug");
    assert.equal(report.matched[1].matchType, "alias");
    assert.equal(report.matched[2].slug, "dumbbell-romanian-deadlift");
    assert.equal(report.matched[2].owned, true);
    assert.equal(report.matched[3].slug, "pull-ups");
    assert.equal(report.matched[4].slug, "barbell-bench-press");
    assert.equal(report.matched[4].matchType, "fuzzy");
  });
});
