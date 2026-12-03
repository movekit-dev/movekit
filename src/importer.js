/**
 * MoveKit Node.js asset importer (movekit/importer).
 * Downloads licensed exercises (the 12-exercise keyless sample, or everything your API key owns)
 * into ./movekit/ with exact byte-size and SHA-256 verification and atomic writes.
 * Writes the same catalog.json, status.json, README.md, and assets/ layout as movekit/import.mjs.
 */

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createMoveKitClient, links } from "../index.js";

const MARKER = "movekit-import";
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

function assetFileName(asset) {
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

/**
 * Import licensed MoveKit exercise videos, posters, and catalog.json into a local directory.
 * Works keyless (12 sample exercises) or with MOVEKIT_API_KEY (all owned exercises).
 *
 * @param {{
 *   apiKey?: string | null,
 *   baseUrl?: string,
 *   dir?: string,
 *   assetsDir?: string,
 *   limit?: number,
 *   slugs?: string[],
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
  const client = createMoveKitClient({
    apiKey: resolved.value || null,
    baseUrl: options.baseUrl ?? process.env.MOVEKIT_API_BASE_URL,
    userAgent: `movekit-cli/1 (via=${via})`,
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
  const dryRun = Boolean(options.dryRun);
  const replaceImport = Boolean(options.replaceImport || process.env.MOVEKIT_REPLACE_IMPORT === "1");
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : () => {};

  const exercises = [];
  let account = resolved.value ? "account" : "sample";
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
      if (slugFilter && !slugFilter.has(ex.slug.toLowerCase()) && !slugFilter.has(String(ex.id))) {
        continue;
      }
      exercises.push(ex);
      if (limit > 0 && exercises.length >= limit) break;
    }
    if ((limit > 0 && exercises.length >= limit) || !pageRes.page?.hasMore || !pageRes.page?.nextCursor) {
      break;
    }
    cursor = pageRes.page.nextCursor;
  }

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
  const missingAssets = [];
  const verifiedAssets = [];

  for (const ex of exercises) {
    for (const asset of ex.assets ?? []) {
      const fileName = assetFileName(asset);
      const targetPath = path.join(assetsDir, fileName);
      const present = await fileMatches(targetPath, asset.bytes, asset.sha256);
      if (present) {
        verifiedAssets.push({ ex, asset, fileName, targetPath });
      } else {
        missingAssets.push({ ex, asset, fileName, targetPath });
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
      exerciseCount: exercises.length,
      alreadyPresentCount: verifiedAssets.length,
      wouldDownloadCount: missingAssets.length,
      bytesToDownload,
      downloadedCount: 0,
      skippedCount: verifiedAssets.length,
      bytesDownloaded: 0,
    };
  }

  await mkdir(importDir, { recursive: true });
  await mkdir(assetsDir, { recursive: true });

  const runId = randomBytes(4).toString("hex");
  let downloadedCount = 0;
  let bytesDownloaded = 0;

  if (missingAssets.length > 0) {
    const { data: deliveries } = await client.getDownloadUrls(missingAssets.map((m) => m.asset.id));
    const deliveryByAssetId = new Map(deliveries.map((d) => [d.assetId, d]));

    for (const item of missingAssets) {
      const delivery = deliveryByAssetId.get(item.asset.id);
      if (!delivery) {
        throw new Error(`movekit: missing delivery URL for asset ${item.asset.id}`);
      }
      const bytes = await client.downloadDelivery(delivery, { verifyHash: true });
      await writeAtomic(item.targetPath, bytes, runId, resolved.value);
      downloadedCount += 1;
      bytesDownloaded += bytes.byteLength;
      onProgress({
        type: "downloaded",
        exercise: item.ex.slug,
        assetId: item.asset.id,
        downloaded: downloadedCount,
        total: missingAssets.length,
        bytes: bytes.byteLength,
      });
    }
  }

  const catalogRecords = exercises.map((ex) => {
    const files = {};
    for (const asset of ex.assets ?? []) {
      const kind = asset.id.endsWith("-video") ? "video" : "poster";
      const fileName = assetFileName(asset);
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
    return {
      id: ex.id,
      slug: ex.slug,
      name: ex.name,
      aliases: ex.aliases,
      primaryMuscles: ex.primaryMuscles,
      secondaryMuscles: ex.secondaryMuscles,
      equipment: ex.equipment,
      implementsNeeded: ex.implementsNeeded,
      movementPattern: ex.movementPattern,
      difficulty: ex.difficulty,
      durationSeconds: ex.durationSeconds,
      description: ex.description,
      instructions: ex.instructions,
      commonMistakes: ex.commonMistakes,
      version: ex.version,
      files,
    };
  });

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
    exerciseCount: exercises.length,
    downloaded: downloadedCount,
    skipped: verifiedAssets.length,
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
    await writeAtomic(readmePath, buildReadme(relAssetsDir, exercises.length, mode), runId, resolved.value);
  }

  return {
    dryRun: false,
    mode,
    account,
    catalogRevision,
    dir: importDir,
    assetsDir,
    exerciseCount: exercises.length,
    alreadyPresentCount: verifiedAssets.length,
    wouldDownloadCount: missingAssets.length,
    bytesToDownload,
    downloadedCount,
    skippedCount: verifiedAssets.length,
    bytesDownloaded,
  };
}
