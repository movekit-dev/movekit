import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createExerciseMediaResolver } from "../index.js";

const EXERCISE_DB_CATALOG = {
  count: 2,
  exercises: [
    {
      id: "1",
      slug: "barbell-bench-press",
      name: "Barbell Bench Press",
      poster: "https://previews.movekit.com/exercises/barbell-bench-press/poster-thumb.webp",
      preview: "https://previews.movekit.com/exercises/barbell-bench-press/video.mp4",
    },
    {
      id: "75",
      slug: "cable-row-bar-standing-row",
      name: "Cable Row Bar Standing Row",
      poster: "https://previews.movekit.com/exercises/cable-row-bar-standing-row/poster-thumb.webp",
      preview: "https://previews.movekit.com/exercises/cable-row-bar-standing-row/video.mp4",
    },
  ],
};

const LOCAL_IMPORT_CATALOG = {
  generatedBy: "movekit-import",
  exercises: [
    {
      id: "75",
      slug: "cable-row-bar-standing-row",
      name: "Cable Row Bar Standing Row",
      files: {
        video: { path: "../public/movekit/ex75-video-v1.mp4", bytes: 100, sha256: "abc", mediaType: "video/mp4" },
        poster: { path: "../public/movekit/ex75-poster-v1.webp", bytes: 50, sha256: "def", mediaType: "image/webp" },
      },
    },
  ],
};

const PAID_ZIP_METADATA = [
  {
    id: "1",
    slug: "barbell-bench-press",
    name: "Barbell Bench Press",
    videoFile: "barbell-bench-press.mp4",
    posterFile: "posters/barbell-bench-press.png",
  },
];

const HOSTED_SYNC_CATALOG = {
  generatedBy: "movekit-sync-hosted",
  mode: "hosted",
  exercises: [
    {
      id: "1",
      slug: "barbell-bench-press",
      name: "Barbell Bench Press",
      files: {
        video: { url: "https://media.movekit.com/e/tok/video.mp4", mediaType: "video/mp4" },
        poster: { url: "https://media.movekit.com/e/tok/poster.webp", mediaType: "image/webp" },
      },
    },
  ],
};

const EMBEDS_RESPONSE = {
  data: [
    {
      id: "75",
      exerciseId: "75",
      slug: "cable-row-bar-standing-row",
      name: "Cable Row Bar Standing Row",
      version: "v1",
      video: { url: "https://media.movekit.com/e/tok75/video.mp4", mediaType: "video/mp4" },
      poster: { url: "https://media.movekit.com/e/tok75/poster.webp", mediaType: "image/webp" },
    },
  ],
};

describe("createExerciseMediaResolver", () => {
  it("resolves preview mode from exercise-database catalog and deterministic slug fallback", () => {
    const resolver = createExerciseMediaResolver({ mode: "preview", catalog: EXERCISE_DB_CATALOG });
    assert.equal(resolver.mode, "preview");
    assert.equal(resolver.count, 2);

    const bySlug = resolver.resolve("barbell-bench-press");
    assert.deepEqual(bySlug, {
      id: "1",
      slug: "barbell-bench-press",
      videoUrl: "https://previews.movekit.com/exercises/barbell-bench-press/video.mp4",
      posterUrl: "https://previews.movekit.com/exercises/barbell-bench-press/poster-thumb.webp",
      isPreview: true,
      source: "preview",
    });

    const byId = resolver.resolve("75");
    assert.equal(byId.slug, "cable-row-bar-standing-row");

    const unlisted = resolver.resolve("pull-ups");
    assert.equal(unlisted.videoUrl, "https://previews.movekit.com/exercises/pull-ups/video.mp4");
    assert.equal(unlisted.isPreview, true);
  });

  it("resolves local mode from movekit/catalog.json and Paid Pack ZIP metadata.json", () => {
    const fromImport = createExerciseMediaResolver({
      mode: "local",
      catalog: LOCAL_IMPORT_CATALOG,
      localBaseUrl: "/movekit",
    });
    assert.deepEqual(fromImport.resolve("cable-row-bar-standing-row"), {
      id: "75",
      slug: "cable-row-bar-standing-row",
      videoUrl: "/movekit/ex75-video-v1.mp4",
      posterUrl: "/movekit/ex75-poster-v1.webp",
      isPreview: false,
      source: "local",
    });
    assert.equal(fromImport.has("75"), true);
    assert.equal(fromImport.has("barbell-bench-press"), false);
    assert.deepEqual(fromImport.missing(["cable-row-bar-standing-row", "barbell-bench-press"]), ["barbell-bench-press"]);

    const fromZip = createExerciseMediaResolver({
      mode: "local",
      catalog: PAID_ZIP_METADATA,
      localBaseUrl: "/assets/movekit",
    });
    assert.deepEqual(fromZip.resolve({ id: "1", slug: "barbell-bench-press" }), {
      id: "1",
      slug: "barbell-bench-press",
      videoUrl: "/assets/movekit/barbell-bench-press.mp4",
      posterUrl: "/assets/movekit/posters/barbell-bench-press.png",
      isPreview: false,
      source: "local",
    });
  });

  it("resolves hosted mode from sync-hosted catalog.json and raw /v1/embeds responses", () => {
    const fromSync = createExerciseMediaResolver({ mode: "hosted", catalog: HOSTED_SYNC_CATALOG });
    assert.deepEqual(fromSync.resolve("1"), {
      id: "1",
      slug: "barbell-bench-press",
      videoUrl: "https://media.movekit.com/e/tok/video.mp4",
      posterUrl: "https://media.movekit.com/e/tok/poster.webp",
      isPreview: false,
      source: "hosted",
    });

    const fromEmbeds = createExerciseMediaResolver({ mode: "hosted", catalog: EMBEDS_RESPONSE });
    assert.equal(fromEmbeds.resolve("cable-row-bar-standing-row").videoUrl, "https://media.movekit.com/e/tok75/video.mp4");
  });

  it("allows fallbackToPreview in dev only and blocks it in production", () => {
    const devResolver = createExerciseMediaResolver({
      mode: "local",
      catalog: LOCAL_IMPORT_CATALOG,
      fallbackToPreview: true,
      isProduction: false,
    });
    const fallback = devResolver.resolve("barbell-bench-press");
    assert.equal(fallback.isPreview, true);
    assert.equal(fallback.source, "preview");
    assert.equal(fallback.videoUrl, "https://previews.movekit.com/exercises/barbell-bench-press/video.mp4");

    assert.throws(
      () =>
        createExerciseMediaResolver({
          mode: "local",
          catalog: LOCAL_IMPORT_CATALOG,
          fallbackToPreview: true,
          isProduction: true,
        }),
      /fallbackToPreview is disabled in production/,
    );

    const strict = createExerciseMediaResolver({
      mode: "hosted",
      catalog: HOSTED_SYNC_CATALOG,
      isProduction: true,
    });
    assert.throws(() => strict.resolve("pull-ups"), /npx movekit sync-hosted/);
  });
});
