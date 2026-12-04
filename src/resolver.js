/**
 * Unified exercise media resolver for MoveKit (zero runtime dependencies;
 * works in Node 20+, Deno, Bun, React, Next.js, Expo, and edge runtimes).
 *
 * Accepts any MoveKit catalogue format:
 *   - exercise-database (`data/exercises.json`) or `https://movekit.com/catalog.json`
 *   - `npx movekit import` (`./movekit/catalog.json`)
 *   - `npx movekit sync-hosted` (`./movekit/catalog.json`)
 *   - Paid Pack ZIP `metadata.json` (bare array with `videoFile` / `posterFile`)
 *   - `GET /v1/embeds` or `GET /v1/exercises` `{ data: [...] }` responses
 *
 * Switching an app from free watermarked previews to self-hosted paid files or
 * MoveKit Hosted is a single `mode` change ("preview" -> "local" | "hosted")
 * with no player code changes.
 */

const DEFAULT_PREVIEWS_ORIGIN = "https://previews.movekit.com";
const DEFAULT_LOCAL_BASE_URL = "/movekit";
const VALID_MODES = new Set(["preview", "local", "hosted"]);

function trimTrailingSlashes(value) {
  return String(value ?? "").replace(/\/+$/, "");
}

function joinUrlPath(base, rel) {
  const cleanRel = String(rel ?? "").replace(/^\.?\/+/, "");
  if (!base) return cleanRel;
  return `${trimTrailingSlashes(base)}/${cleanRel}`;
}

function basenameOf(filePath) {
  const normalized = String(filePath ?? "").replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function extractRows(catalog) {
  if (!catalog) return [];
  if (Array.isArray(catalog)) return catalog;
  if (typeof catalog === "object") {
    if (Array.isArray(catalog.exercises)) return catalog.exercises;
    if (Array.isArray(catalog.data)) return catalog.data;
  }
  throw new TypeError(
    "movekit: createExerciseMediaResolver expected catalog to be an array or an object with .exercises or .data",
  );
}

function isProductionEnv(explicit) {
  if (typeof explicit === "boolean") return explicit;
  return typeof process !== "undefined" && process?.env?.NODE_ENV === "production";
}

function normalizeLookupKey(input) {
  if (typeof input === "string" || typeof input === "number") {
    const trimmed = String(input).trim();
    return { key: trimmed.toLowerCase(), raw: trimmed, slug: null, id: null };
  }
  if (input && typeof input === "object") {
    const slug = typeof input.slug === "string" && input.slug.trim() ? input.slug.trim() : null;
    const rawId = input.id ?? input.exerciseId;
    const id = rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim() : null;
    const key = (slug ?? id ?? "").toLowerCase();
    return { key, raw: slug ?? id ?? "", slug, id };
  }
  return { key: "", raw: "", slug: null, id: null };
}

function resolvePreviewUrls(entry, fallbackSlug, previewsOrigin) {
  const slug = entry?.slug ?? fallbackSlug;
  if (entry && typeof entry.preview === "string" && typeof entry.poster === "string") {
    return { videoUrl: entry.preview, posterUrl: entry.poster };
  }
  if (entry?.preview && typeof entry.preview === "object") {
    const videoUrl = entry.preview.videoUrl;
    const posterUrl = entry.preview.posterUrl;
    if (typeof videoUrl === "string" && typeof posterUrl === "string") {
      return { videoUrl, posterUrl };
    }
  }
  if (!slug) return null;
  const origin = trimTrailingSlashes(previewsOrigin);
  return {
    videoUrl: `${origin}/exercises/${encodeURIComponent(slug)}/video.mp4`,
    posterUrl: `${origin}/exercises/${encodeURIComponent(slug)}/poster-thumb.webp`,
  };
}

function resolveLocalUrls(entry, localBaseUrl, flattenLocalPaths) {
  if (!entry || typeof entry !== "object") return null;

  // Format 1: `npx movekit import` / `import.mjs` (`files.video.path`, `files.poster.path`)
  const importerVideoPath = entry.files?.video?.path;
  const importerPosterPath = entry.files?.poster?.path;
  if (typeof importerVideoPath === "string" && typeof importerPosterPath === "string") {
    if (localBaseUrl === "") {
      return { videoUrl: importerVideoPath, posterUrl: importerPosterPath };
    }
    const videoPart = flattenLocalPaths === false ? importerVideoPath : basenameOf(importerVideoPath);
    const posterPart = flattenLocalPaths === false ? importerPosterPath : basenameOf(importerPosterPath);
    return {
      videoUrl: joinUrlPath(localBaseUrl, videoPart),
      posterUrl: joinUrlPath(localBaseUrl, posterPart),
    };
  }

  // Format 2: Paid Pack ZIP `metadata.json` (`videoFile`, `posterFile`)
  if (typeof entry.videoFile === "string" && typeof entry.posterFile === "string") {
    const videoPart = flattenLocalPaths === true ? basenameOf(entry.videoFile) : entry.videoFile;
    const posterPart = flattenLocalPaths === true ? basenameOf(entry.posterFile) : entry.posterFile;
    return {
      videoUrl: joinUrlPath(localBaseUrl, videoPart),
      posterUrl: joinUrlPath(localBaseUrl, posterPart),
    };
  }

  return null;
}

function resolveHostedUrls(entry) {
  if (!entry || typeof entry !== "object") return null;

  // Format 1: `npx movekit sync-hosted` (`files.video.url`, `files.poster.url`)
  const syncedVideo = entry.files?.video?.url;
  const syncedPoster = entry.files?.poster?.url;
  if (typeof syncedVideo === "string" && typeof syncedPoster === "string") {
    return { videoUrl: syncedVideo, posterUrl: syncedPoster };
  }

  // Format 2: direct `GET /v1/embeds` record (`video.url`, `poster.url`)
  const embedVideo = entry.video?.url;
  const embedPoster = entry.poster?.url;
  if (typeof embedVideo === "string" && typeof embedPoster === "string") {
    return { videoUrl: embedVideo, posterUrl: embedPoster };
  }

  return null;
}

/**
 * Create a unified media resolver across MoveKit's preview, local (self-hosted),
 * and hosted delivery modes.
 *
 * @param {{
 *   mode: "preview" | "local" | "hosted",
 *   catalog?: unknown,
 *   localBaseUrl?: string,
 *   flattenLocalPaths?: boolean,
 *   previewsOrigin?: string,
 *   fallbackToPreview?: boolean,
 *   isProduction?: boolean,
 * }} options
 */
export function createExerciseMediaResolver(options) {
  if (!options || typeof options !== "object") {
    throw new TypeError("movekit: createExerciseMediaResolver requires an options object");
  }
  const {
    mode,
    catalog,
    localBaseUrl = DEFAULT_LOCAL_BASE_URL,
    flattenLocalPaths,
    previewsOrigin = DEFAULT_PREVIEWS_ORIGIN,
    fallbackToPreview = false,
  } = options;

  if (!VALID_MODES.has(mode)) {
    throw new TypeError(`movekit: invalid media resolver mode "${mode}" (expected "preview", "local", or "hosted")`);
  }

  const production = isProductionEnv(options.isProduction);
  if (fallbackToPreview && production && mode !== "preview") {
    throw new Error(
      "movekit: fallbackToPreview is disabled in production (NODE_ENV=production). Watermarked previews on previews.movekit.com are for development and staging only. Import or sync the missing exercises with MOVEKIT_API_KEY, or remove fallbackToPreview.",
    );
  }

  const rows = extractRows(catalog);
  const bySlug = new Map();
  const byId = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (typeof row.slug === "string" && row.slug.trim()) {
      bySlug.set(row.slug.trim().toLowerCase(), row);
    }
    const rawId = row.id ?? row.exerciseId;
    if (rawId !== undefined && rawId !== null && String(rawId).trim()) {
      byId.set(String(rawId).trim(), row);
    }
  }

  function findEntry(exerciseOrKey) {
    const lookup = normalizeLookupKey(exerciseOrKey);
    if (lookup.slug && bySlug.has(lookup.slug.toLowerCase())) {
      return { entry: bySlug.get(lookup.slug.toLowerCase()), lookup };
    }
    if (lookup.id && byId.has(lookup.id)) {
      return { entry: byId.get(lookup.id), lookup };
    }
    if (lookup.key && bySlug.has(lookup.key)) {
      return { entry: bySlug.get(lookup.key), lookup };
    }
    if (lookup.raw && byId.has(lookup.raw)) {
      return { entry: byId.get(lookup.raw), lookup };
    }
    return { entry: null, lookup };
  }

  function mediaForEntry(entry, lookup) {
    if (mode === "preview") {
      const urls = resolvePreviewUrls(entry, lookup.slug ?? (lookup.key && !/^\d+$/.test(lookup.key) ? lookup.key : null), previewsOrigin);
      return urls ? { ...urls, isPreview: true, source: "preview" } : null;
    }
    if (mode === "local") {
      const urls = resolveLocalUrls(entry, localBaseUrl, flattenLocalPaths);
      return urls ? { ...urls, isPreview: false, source: "local" } : null;
    }
    if (mode === "hosted") {
      const urls = resolveHostedUrls(entry);
      return urls ? { ...urls, isPreview: false, source: "hosted" } : null;
    }
    return null;
  }

  function resolve(exerciseOrKey) {
    const { entry, lookup } = findEntry(exerciseOrKey);
    if (!lookup.raw) {
      throw new TypeError("movekit: resolve() requires an exercise object, slug, or id");
    }

    const direct = mediaForEntry(entry, lookup);
    if (direct) {
      return {
        id: entry?.id !== undefined && entry?.id !== null
          ? String(entry.id)
          : (entry?.exerciseId !== undefined && entry?.exerciseId !== null ? String(entry.exerciseId) : lookup.id),
        slug: entry?.slug ?? lookup.slug ?? lookup.raw,
        videoUrl: direct.videoUrl,
        posterUrl: direct.posterUrl,
        isPreview: direct.isPreview,
        source: direct.source,
      };
    }

    if (fallbackToPreview && !production) {
      const fallbackSlug = entry?.slug ?? lookup.slug ?? (!/^\d+$/.test(lookup.raw) ? lookup.raw : null);
      const previewUrls = resolvePreviewUrls(entry, fallbackSlug, previewsOrigin);
      if (previewUrls) {
        return {
          id: entry?.id !== undefined && entry?.id !== null ? String(entry.id) : lookup.id,
          slug: fallbackSlug ?? lookup.raw,
          videoUrl: previewUrls.videoUrl,
          posterUrl: previewUrls.posterUrl,
          isPreview: true,
          source: "preview",
        };
      }
    }

    const hint = mode === "hosted"
      ? "Run `npx movekit sync-hosted` with MOVEKIT_API_KEY and an active MoveKit Hosted add-on"
      : "Run `npx movekit import` with MOVEKIT_API_KEY or pass a Paid Pack ZIP metadata.json";
    const slugForLink = entry?.slug ?? lookup.slug ?? (!/^\d+$/.test(lookup.raw) ? lookup.raw : null);
    const urlHint = slugForLink ? ` Purchase or inspect at https://movekit.com/exercises/${slugForLink}.` : "";
    const err = new Error(`movekit: no ${mode} media found for "${lookup.raw}". ${hint}.${urlHint}`);
    err.code = "asset_not_licensed";
    throw err;
  }

  function has(exerciseOrKey) {
    const { entry, lookup } = findEntry(exerciseOrKey);
    if (!lookup.raw) return false;
    return mediaForEntry(entry, lookup) !== null;
  }

  function missing(exercisesOrKeys) {
    if (!Array.isArray(exercisesOrKeys)) {
      throw new TypeError("movekit: missing() expects an array of exercises, slugs, or ids");
    }
    const out = [];
    for (const item of exercisesOrKeys) {
      if (!has(item)) {
        const lookup = normalizeLookupKey(item);
        out.push(lookup.slug ?? lookup.raw);
      }
    }
    return out;
  }

  return Object.freeze({
    mode,
    count: Math.max(bySlug.size, byId.size),
    resolve,
    has,
    missing,
  });
}
