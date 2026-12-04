/**
 * MoveKit Node.js asset importer and Hosted manifest sync (movekit/importer).
 *
 * - importExercises(): downloads licensed exercises (the 12-exercise keyless sample,
 *   or everything your API key owns plus the sample) into ./movekit/ with exact
 *   byte-size and SHA-256 verification and atomic writes. Writes the same
 *   ex<id>-<kind>-<version>.<ext> filenames, catalog.json, status.json, README.md,
 *   and assets/ layout as movekit/import.mjs and import.py.
 * - syncHostedExercises(): fetches clean streaming URLs from GET /v1/embeds?include=metadata
 *   (falling back to a two-endpoint join when needed) and writes the same catalog.json
 *   shape with files.video.url / files.poster.url plus optional CSV export.
 */

import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createMoveKitClient, links } from "../index.js";

const MARKER = "movekit-import";
const HOSTED_MARKER = "movekit-sync-hosted";
const README_MARKER = "<!-- movekit-import: written by the MoveKit importer, which rewrites this file on every run. Remove this line to keep your own edits. -->";
const EXTENSIONS = {
  "video/mp4": "mp4",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/png": "png",
};

/**
 * Read MOVEKIT_API_KEY from environment, then .env.local, then .env in cwd.
 * @param {string} [cwd]
 * @returns {{ value: string, source: string }}
 */
export function resolveApiKey(cwd = process.cwd()) {
  const clean = (v) => String(v ?? "").trim().replace(/^(["'])(.*)\1$/s, "$2").trim();
  const fromEnv = clean(process.env.MOVEKIT_API_KEY ?? "");
  if (fromEnv) return { value: fromEnv, source: "environment" };

  for (const fileName of [".env.local", ".env"]) {
    let text;
    try {
      text = readFileSync(path.join(cwd, fileName), "utf8").replace(/^\uFEFF/, "");
    } catch {
      continue;
    }
    let found = null;
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?MOVEKIT_API_KEY\s*=([^\n]*)$/.exec(line);
      if (!match) continue;
      const raw = match[1].trim();
      const quoted = /^(["'])(.*?)\1/.exec(raw);
      found = quoted ? quoted[2].trim() : raw.replace(/(?:^|\s+)#.*$/, "").trim();
    }
    if (found !== null) {
      return found ? { value: found, source: fileName } : { value: "", source: "" };
    }
  }
  return { value: "", source: "" };
}

function redact(text, apiKey = "") {
  let out = String(text ?? "");
  if (apiKey) out = out.split(apiKey).join("[key hidden]");
  return out.replace(/mk_(?:live|test)_[A-Za-z0-9_-]+/g, "[key hidden]");
}

/**
 * Canonical asset filename matching movekit/import.mjs and import.py:
 * `<asset.id>-<safeVersion>.<ext>`.
 */
function assetFileName(asset) {
  const ext = EXTENSIONS[asset.mediaType] ?? "bin";
  const rawVersion = typeof asset.version === "string" && asset.version.trim()
    ? asset.version.trim()
    : (String(asset.sha256 ?? "").slice(0, 12) || "v1");
  const safeVersion = rawVersion.replace(/[^A-Za-z0-9_-]+/g, "-");
  return `${asset.id}-${safeVersion}.${ext}`;
}

/** Legacy v0.1.3 / v0.1.4 filename (`<asset.id>-<sha12>.<ext>`), reused without re-downloading. */
function legacyShaFileName(asset) {
  const ext = EXTENSIONS[asset.mediaType] ?? "bin";
  const shortHash = String(asset.sha256 ?? "").slice(0, 12) || "v1";
  return `${asset.id}-${shortHash}.${ext}`;
}

async function fileMatches(filePath, expectedBytes, expectedSha256) {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size !== expectedBytes) return false;
    const content = await readFile(filePath);
    const actual = createHash("sha256").update(content).digest("hex");
    return actual === expectedSha256.toLowerCase();
  } catch {
    return false;
  }
}

async function copyAtomic(sourcePath, targetPath, runId) {
  const tempPath = `${targetPath}.${runId}.copy.part`;
  await copyFile(sourcePath, tempPath, fsConstants.COPYFILE_EXCL);
  try {
    await rename(tempPath, targetPath);
  } catch (err) {
    await rm(tempPath, { force: true });
    throw err;
  }
}

async function writeAtomic(filePath, data, runId, apiKey = "") {
  const tempPath = `${filePath}.${runId}.part`;
  const payload = typeof data === "string" ? redact(data, apiKey) : data;
  await writeFile(tempPath, payload, { flag: "wx" });
  try {
    await rename(tempPath, filePath);
  } catch (err) {
    await rm(tempPath, { force: true });
    throw err;
  }
}

/**
 * Formula-safe CSV cell serializer (OWASP CSV injection guard: prefixes cells
 * starting with =, +, -, @, tab, or CR with a leading single quote).
 */
function csvCell(value) {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildReadme(relAssetsDir, exerciseCount, mode) {
  return [
    README_MARKER,
    "",
    "# MoveKit clips",
    "",
    `The MoveKit importer wrote this folder (${exerciseCount} exercises, mode: ${mode}).`,
    "",
    "- `catalog.json` lists every imported exercise, its muscles, equipment, instructions, and relative paths to its video and poster.",
    `- \`${relAssetsDir}/\` holds the verified MP4 videos and poster images.`,
    "- `status.json` records when the import ran and which account it used.",
    "",
    "Play the clips from your own app bundle or storage. Your shipped app never calls the MoveKit API at runtime.",
    "",
    `Docs: ${links.quickstart}`,
    `License: ${links.license}`,
    "",
  ].join("\n");
}

async function readJsonSafe(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

function normalizeVia(raw) {
  const val = String(raw ?? "").trim().toLowerCase();
  return ["prompt", "skill", "docs", "cli"].includes(val) ? val : "cli";
}

async function listAllLicensed(client) {
  const items = [];
  let account = null;
  let catalogRevision = "";
  let hostedOffer = null;
  let cursor;
  while (true) {
    const pageRes = await client.listExercises({ access: "licensed", limit: 100, cursor });
    if (pageRes.meta?.account) account = pageRes.meta.account;
    if (pageRes.meta?.catalogRevision) catalogRevision = pageRes.meta.catalogRevision;
    if (!hostedOffer && pageRes.meta?.hosted && typeof pageRes.meta.hosted === "object") {
      hostedOffer = pageRes.meta.hosted;
    }
    for (const ex of pageRes.data ?? []) {
      items.push(ex);
    }
    if (!pageRes.page?.hasMore || !pageRes.page?.nextCursor) {
      break;
    }
    cursor = pageRes.page.nextCursor;
  }
  return { items, account, catalogRevision, hostedOffer };
}

/**
 * Find an already-verified file on disk under either a legacy v0.1.3/v0.1.4 SHA12
 * filename or a previous catalog entry path so upgraders never re-download bytes.
 */
async function findReusableLocalFile(asset, assetsDir, importDir, previousCatalog) {
  const candidates = new Set();
  const legacyName = legacyShaFileName(asset);
  candidates.add(path.join(assetsDir, legacyName));

  const prevExercises = Array.isArray(previousCatalog?.exercises) ? previousCatalog.exercises : [];
  const kind = asset.id.endsWith("-video") ? "video" : "poster";
  for (const prev of prevExercises) {
    const prevFile = prev?.files?.[kind];
    if (prevFile && typeof prevFile.path === "string" && prevFile.sha256 === asset.sha256) {
      candidates.add(path.resolve(importDir, prevFile.path));
    }
  }

  for (const candidate of candidates) {
    if (await fileMatches(candidate, asset.bytes, asset.sha256)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Import licensed MoveKit exercise videos, posters, and catalog.json into a local directory.
 * Works keyless (12 sample exercises) or with MOVEKIT_API_KEY (all owned exercises plus the sample).
 *
 * @param {{
 *   apiKey?: string | null,
 *   baseUrl?: string,
 *   dir?: string,
 *   assetsDir?: string,
 *   limit?: number,
 *   slugs?: string[],
 *   includeSample?: boolean,
 *   dryRun?: boolean,
 *   via?: string,
 *   replaceImport?: boolean,
 *   cwd?: string,
 *   fetch?: typeof globalThis.fetch,
 *   onProgress?: (event: { type: string, exercise?: string, assetId?: string, downloaded?: number, total?: number, bytes?: number }) => void,
 * }} [options]
 */
export async function importExercises(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const resolved = options.apiKey !== undefined
    ? { value: options.apiKey ? String(options.apiKey).trim() : "", source: options.apiKey ? "option" : "" }
    : resolveApiKey(cwd);

  const via = normalizeVia(options.via ?? process.env.MOVEKIT_VIA);
  const baseUrl = options.baseUrl ?? process.env.MOVEKIT_API_BASE_URL;
  const userAgent = `movekit-cli/2 (via=${via})`;
  const client = createMoveKitClient({
    apiKey: resolved.value || null,
    baseUrl,
    userAgent,
    fetch: options.fetch,
  });

  const importDir = path.resolve(cwd, options.dir ?? process.env.MOVEKIT_IMPORT_DIR ?? "./movekit");
  const existingStatus = await readJsonSafe(path.join(importDir, "status.json"));
  const existingCatalog = await readJsonSafe(path.join(importDir, "catalog.json"));
  const explicitAssetsDir = options.assetsDir ?? process.env.MOVEKIT_ASSETS_DIR;
  const stickyAssetsDir = typeof existingStatus?.assetsDir === "string" && existingStatus.assetsDir.trim()
    ? path.resolve(importDir, existingStatus.assetsDir.trim())
    : null;
  const assetsDir = explicitAssetsDir
    ? path.resolve(cwd, explicitAssetsDir)
    : (stickyAssetsDir ?? path.join(importDir, "assets"));
  const relAssetsDir = path.relative(importDir, assetsDir).split(path.sep).join("/") || ".";
  const limit = Number(options.limit ?? process.env.MOVEKIT_IMPORT_LIMIT ?? 0) || 0;
  const slugFilter = Array.isArray(options.slugs) && options.slugs.length > 0
    ? new Set(options.slugs.map((s) => String(s).trim().toLowerCase()).filter(Boolean))
    : null;
  const includeSample = options.includeSample !== false;
  const dryRun = Boolean(options.dryRun);
  const replaceImport = Boolean(options.replaceImport || process.env.MOVEKIT_REPLACE_IMPORT === "1");
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : () => {};

  const primary = await listAllLicensed(client);
  let account = primary.account ?? (resolved.value ? "account" : "sample");
  let catalogRevision = primary.catalogRevision;
  const hostedOffer = primary.hostedOffer;

  const prevAccount = typeof existingCatalog?.account === "string"
    ? existingCatalog.account
    : (typeof existingStatus?.account === "string" ? existingStatus.account : "");
  const prevHasOwned = prevAccount.startsWith("acct_")
    && ((Array.isArray(existingCatalog?.exercises) && existingCatalog.exercises.length > 0) || Number(existingStatus?.exerciseCount) > 0);
  if (prevHasOwned && account !== prevAccount && !replaceImport) {
    const reason = account === "sample"
      ? "existing import belongs to a MoveKit account, but no API key was provided"
      : "existing import belongs to a different MoveKit account";
    throw new Error(
      `MoveKit import stopped: ${reason}. Set the matching MOVEKIT_API_KEY, or re-run with MOVEKIT_REPLACE_IMPORT=1 to replace it intentionally.`,
    );
  }

  const mode = account === "sample" ? "sample" : "account";

  // Match movekit/import.mjs and import.py: in account mode, also keep the
  // keyless sample exercises alongside owned exercises (tagged sample: true).
  const combined = [];
  const ownedIds = new Set();
  for (const ex of primary.items) {
    ownedIds.add(String(ex.id));
    combined.push({ ex, keyless: mode === "sample" });
  }

  let sampleClient = null;
  if (mode === "account" && includeSample) {
    sampleClient = createMoveKitClient({
      apiKey: null,
      baseUrl,
      userAgent,
      fetch: options.fetch,
    });
    try {
      const sampleRes = await listAllLicensed(sampleClient);
      if (!catalogRevision && sampleRes.catalogRevision) catalogRevision = sampleRes.catalogRevision;
      for (const ex of sampleRes.items) {
        if (!ownedIds.has(String(ex.id))) {
          combined.push({ ex, keyless: true });
        }
      }
    } catch {
      // With a key, sample listing is additive: never fail an account import if it fails.
    }
  }

  const selectedEntries = [];
  for (const entry of combined) {
    if (slugFilter && !slugFilter.has(entry.ex.slug.toLowerCase()) && !slugFilter.has(String(entry.ex.id))) {
      continue;
    }
    selectedEntries.push(entry);
    if (limit > 0 && selectedEntries.length >= limit) break;
  }

  const missingAssets = [];
  const verifiedAssets = [];
  const reusableAssets = [];

  for (const { ex, keyless } of selectedEntries) {
    for (const asset of ex.assets ?? []) {
      const fileName = assetFileName(asset);
      const targetPath = path.join(assetsDir, fileName);
      const present = await fileMatches(targetPath, asset.bytes, asset.sha256);
      if (present) {
        verifiedAssets.push({ ex, asset, fileName, targetPath, keyless });
        continue;
      }
      const reusableSource = await findReusableLocalFile(asset, assetsDir, importDir, existingCatalog);
      if (reusableSource) {
        reusableAssets.push({ ex, asset, fileName, targetPath, sourcePath: reusableSource, keyless });
      } else {
        missingAssets.push({ ex, asset, fileName, targetPath, keyless });
      }
    }
  }

  const bytesToDownload = missingAssets.reduce((sum, item) => sum + (item.asset.bytes ?? 0), 0);

  if (dryRun) {
    return {
      dryRun: true,
      mode,
      account,
      catalogRevision,
      dir: importDir,
      assetsDir,
      exerciseCount: selectedEntries.length,
      alreadyPresentCount: verifiedAssets.length + reusableAssets.length,
      wouldDownloadCount: missingAssets.length,
      bytesToDownload,
      downloadedCount: 0,
      skippedCount: verifiedAssets.length + reusableAssets.length,
      bytesDownloaded: 0,
    };
  }

  await mkdir(importDir, { recursive: true });
  await mkdir(assetsDir, { recursive: true });

  const runId = randomBytes(4).toString("hex");
  for (const item of reusableAssets) {
    if (item.sourcePath !== item.targetPath) {
      await copyAtomic(item.sourcePath, item.targetPath, runId);
    }
  }

  let downloadedCount = 0;
  let bytesDownloaded = 0;
  const totalToDownload = missingAssets.length;

  // Download account assets with the account client and sample assets keyless, matching import.mjs.
  for (const isKeylessGroup of [false, true]) {
    const group = missingAssets.filter((m) => m.keyless === isKeylessGroup);
    if (group.length === 0) continue;
    const dlClient = isKeylessGroup && sampleClient ? sampleClient : client;
    try {
      const { data: deliveries } = await dlClient.getDownloadUrls(group.map((m) => m.asset.id));
      const deliveryByAssetId = new Map(deliveries.map((d) => [d.assetId, d]));

      for (const item of group) {
        const delivery = deliveryByAssetId.get(item.asset.id);
        if (!delivery) {
          throw new Error(`movekit: missing delivery URL for asset ${item.asset.id}`);
        }
        const bytes = await dlClient.downloadDelivery(delivery, { verifyHash: true });
        await writeAtomic(item.targetPath, bytes, runId, resolved.value);
        downloadedCount += 1;
        bytesDownloaded += bytes.byteLength;
        onProgress({
          type: "downloaded",
          exercise: item.ex.slug,
          assetId: item.asset.id,
          downloaded: downloadedCount,
          total: totalToDownload,
          bytes: bytes.byteLength,
        });
      }
    } catch (err) {
      if (isKeylessGroup && mode === "account") {
        // Sample downloads are extra in account mode; do not fail owned imports.
        continue;
      }
      throw err;
    }
  }

  const catalogRecords = [];
  for (const { ex, keyless } of selectedEntries) {
    const files = {};
    for (const asset of ex.assets ?? []) {
      const kind = asset.id.endsWith("-video") ? "video" : "poster";
      const fileName = assetFileName(asset);
      const targetPath = path.join(assetsDir, fileName);
      if (keyless && mode === "account" && !(await fileMatches(targetPath, asset.bytes, asset.sha256))) {
        continue;
      }
      const relPath = relAssetsDir === "." ? fileName : `${relAssetsDir}/${fileName}`;
      files[kind] = {
        id: asset.id,
        path: relPath,
        version: asset.version,
        sha256: asset.sha256,
        bytes: asset.bytes,
        mediaType: asset.mediaType,
      };
    }
    if (keyless && mode === "account" && Object.keys(files).length === 0) {
      continue;
    }
    catalogRecords.push({
      id: ex.id,
      slug: ex.slug,
      name: ex.name,
      aliases: ex.aliases ?? [],
      primaryMuscles: ex.primaryMuscles ?? [],
      secondaryMuscles: ex.secondaryMuscles ?? [],
      equipment: ex.equipment ?? [],
      implementsNeeded: ex.implementsNeeded ?? null,
      movementPattern: ex.movementPattern ?? [],
      difficulty: ex.difficulty,
      durationSeconds: ex.durationSeconds,
      description: ex.description ?? null,
      instructions: ex.instructions ?? [],
      commonMistakes: ex.commonMistakes ?? [],
      version: ex.version ?? null,
      updatedAt: ex.updatedAt ?? null,
      files,
      ...(keyless ? { sample: true } : {}),
    });
  }

  const fromSample = catalogRecords.filter((r) => r.sample === true).length;
  const catalogJson = {
    generatedBy: MARKER,
    importedAt: new Date().toISOString(),
    account,
    catalogRevision,
    exercises: catalogRecords,
  };

  const statusJson = {
    generatedBy: MARKER,
    mode,
    account,
    catalogRevision,
    assetsDir: relAssetsDir,
    importedAt: catalogJson.importedAt,
    exerciseCount: catalogRecords.length,
    fromAccount: catalogRecords.length - fromSample,
    fromSample,
    downloaded: downloadedCount,
    skipped: verifiedAssets.length + reusableAssets.length,
    missing: [],
    readme: "README.md",
    rerun: "npx movekit import",
    ...(hostedOffer ? { hosted: hostedOffer } : {}),
  };

  await writeAtomic(path.join(importDir, "catalog.json"), `${JSON.stringify(catalogJson, null, 2)}\n`, runId, resolved.value);
  await writeAtomic(path.join(importDir, "status.json"), `${JSON.stringify(statusJson, null, 2)}\n`, runId, resolved.value);

  const readmePath = path.join(importDir, "README.md");
  let writeReadme = true;
  try {
    const existing = await readFile(readmePath, "utf8");
    if (!existing.startsWith("<!-- movekit-import:")) {
      writeReadme = false;
    }
  } catch {
    writeReadme = true;
  }
  if (writeReadme) {
    await writeAtomic(readmePath, buildReadme(relAssetsDir, catalogRecords.length, mode), runId, resolved.value);
  }

  return {
    dryRun: false,
    mode,
    account,
    catalogRevision,
    dir: importDir,
    assetsDir,
    exerciseCount: catalogRecords.length,
    alreadyPresentCount: verifiedAssets.length + reusableAssets.length,
    wouldDownloadCount: missingAssets.length,
    bytesToDownload,
    downloadedCount,
    skippedCount: verifiedAssets.length + reusableAssets.length,
    bytesDownloaded,
  };
}

/**
 * Sync clean MoveKit Hosted streaming URLs (`GET /v1/embeds?include=metadata`)
 * into the exact same `./movekit/catalog.json` layout used by `importExercises()`,
 * plus an optional formula-escaped CSV (`hosted.csv`).
 *
 * @param {{
 *   apiKey?: string | null,
 *   baseUrl?: string,
 *   dir?: string,
 *   csv?: boolean | string,
 *   limit?: number,
 *   slugs?: string[],
 *   dryRun?: boolean,
 *   via?: string,
 *   cwd?: string,
 *   fetch?: typeof globalThis.fetch,
 * }} [options]
 */
export async function syncHostedExercises(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const resolved = options.apiKey !== undefined
    ? { value: options.apiKey ? String(options.apiKey).trim() : "", source: options.apiKey ? "option" : "" }
    : resolveApiKey(cwd);

  if (!resolved.value) {
    throw new Error(
      `MoveKit sync-hosted requires MOVEKIT_API_KEY and an active MoveKit Hosted add-on. Create a key at ${links.apiKeys} and see ${links.hosted}.`,
    );
  }

  const via = normalizeVia(options.via ?? process.env.MOVEKIT_VIA);
  const client = createMoveKitClient({
    apiKey: resolved.value,
    baseUrl: options.baseUrl ?? process.env.MOVEKIT_API_BASE_URL,
    userAgent: `movekit-cli/2 (via=${via})`,
    fetch: options.fetch,
  });

  const importDir = path.resolve(cwd, options.dir ?? process.env.MOVEKIT_IMPORT_DIR ?? "./movekit");
  const limit = Number(options.limit ?? 0) || 0;
  const slugFilter = Array.isArray(options.slugs) && options.slugs.length > 0
    ? new Set(options.slugs.map((s) => String(s).trim().toLowerCase()).filter(Boolean))
    : null;
  const dryRun = Boolean(options.dryRun);

  const embeds = [];
  let account = "account";
  let catalogRevision = "";
  let cursor;
  while (true) {
    const pageRes = await client.listEmbeds({ limit: 100, cursor, include: "metadata" });
    if (pageRes.meta?.account) account = pageRes.meta.account;
    if (pageRes.meta?.catalogRevision) catalogRevision = pageRes.meta.catalogRevision;
    for (const item of pageRes.data ?? []) {
      const id = String(item.id ?? item.exerciseId ?? "");
      if (slugFilter && !slugFilter.has(String(item.slug ?? "").toLowerCase()) && !slugFilter.has(id)) {
        continue;
      }
      embeds.push(item);
      if (limit > 0 && embeds.length >= limit) break;
    }
    if ((limit > 0 && embeds.length >= limit) || !pageRes.page?.hasMore || !pageRes.page?.nextCursor) {
      break;
    }
    cursor = pageRes.page.nextCursor;
  }

  // Fallback for servers that ignore ?include=metadata: join with /v1/exercises.
  const needsFallbackJoin = embeds.some((item) => !Array.isArray(item.primaryMuscles));
  const metadataById = new Map();
  if (needsFallbackJoin) {
    const licensed = await listAllLicensed(client);
    if (!catalogRevision && licensed.catalogRevision) catalogRevision = licensed.catalogRevision;
    for (const ex of licensed.items) {
      metadataById.set(String(ex.id), ex);
    }
  }

  const records = embeds.map((item) => {
    const id = String(item.id ?? item.exerciseId ?? "");
    const extra = metadataById.get(id) ?? {};
    return {
      id,
      slug: item.slug,
      name: item.name,
      aliases: item.aliases ?? extra.aliases ?? [],
      primaryMuscles: item.primaryMuscles ?? extra.primaryMuscles ?? [],
      secondaryMuscles: item.secondaryMuscles ?? extra.secondaryMuscles ?? [],
      equipment: item.equipment ?? extra.equipment ?? [],
      implementsNeeded: item.implementsNeeded ?? extra.implementsNeeded ?? null,
      movementPattern: item.movementPattern ?? extra.movementPattern ?? [],
      difficulty: item.difficulty ?? extra.difficulty ?? null,
      durationSeconds: item.durationSeconds ?? extra.durationSeconds ?? null,
      description: item.description ?? extra.description ?? null,
      instructions: item.instructions ?? extra.instructions ?? [],
      commonMistakes: item.commonMistakes ?? extra.commonMistakes ?? [],
      version: item.version ?? extra.version ?? null,
      updatedAt: item.updatedAt ?? extra.updatedAt ?? null,
      files: {
        video: {
          url: item.video.url,
          mediaType: item.video.mediaType ?? "video/mp4",
        },
        poster: {
          url: item.poster.url,
          mediaType: item.poster.mediaType ?? "image/webp",
        },
      },
    };
  });

  const csvPath = options.csv === true
    ? path.join(importDir, "hosted.csv")
    : (typeof options.csv === "string" && options.csv.trim() ? path.resolve(cwd, options.csv.trim()) : null);

  if (dryRun) {
    return {
      dryRun: true,
      mode: "hosted",
      account,
      catalogRevision,
      dir: importDir,
      exerciseCount: records.length,
      csvPath,
    };
  }

  await mkdir(importDir, { recursive: true });
  const runId = randomBytes(4).toString("hex");
  const syncedAt = new Date().toISOString();

  const catalogJson = {
    generatedBy: HOSTED_MARKER,
    mode: "hosted",
    syncedAt,
    account,
    catalogRevision,
    exercises: records,
  };

  const statusJson = {
    generatedBy: HOSTED_MARKER,
    mode: "hosted",
    account,
    catalogRevision,
    syncedAt,
    exerciseCount: records.length,
    rerun: "npx movekit sync-hosted",
  };

  await writeAtomic(path.join(importDir, "catalog.json"), `${JSON.stringify(catalogJson, null, 2)}\n`, runId, resolved.value);
  await writeAtomic(path.join(importDir, "status.json"), `${JSON.stringify(statusJson, null, 2)}\n`, runId, resolved.value);

  if (csvPath) {
    await mkdir(path.dirname(csvPath), { recursive: true });
    const header = [
      "id",
      "slug",
      "name",
      "primaryMuscles",
      "secondaryMuscles",
      "equipment",
      "difficulty",
      "movementPattern",
      "durationSeconds",
      "videoUrl",
      "posterUrl",
    ];
    const lines = [header.join(",")];
    for (const r of records) {
      lines.push([
        csvCell(r.id),
        csvCell(r.slug),
        csvCell(r.name),
        csvCell((r.primaryMuscles ?? []).join("; ")),
        csvCell((r.secondaryMuscles ?? []).join("; ")),
        csvCell((r.equipment ?? []).join("; ")),
        csvCell(r.difficulty ?? ""),
        csvCell((r.movementPattern ?? []).join("; ")),
        csvCell(r.durationSeconds ?? ""),
        csvCell(r.files.video.url),
        csvCell(r.files.poster.url),
      ].join(","));
    }
    await writeAtomic(csvPath, `${lines.join("\n")}\n`, runId, resolved.value);
  }

  return {
    dryRun: false,
    mode: "hosted",
    account,
    catalogRevision,
    dir: importDir,
    exerciseCount: records.length,
    csvPath,
  };
}
