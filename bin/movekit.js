#!/usr/bin/env node
/**
 * MoveKit CLI (npx movekit ...)
 * Search the full MoveKit exercise catalogue, inspect metadata, check exercise coverage,
 * and import licensed videos and posters into ./movekit/ (keyless 12-exercise sample
 * or all owned clips with MOVEKIT_API_KEY).
 */

import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMoveKitClient, links, MoveKitError } from "../index.js";
import { importExercises, resolveApiKey, syncHostedExercises } from "../src/importer.js";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

function redact(text, apiKey = "") {
  let out = String(text ?? "");
  if (apiKey) out = out.split(apiKey).join("[key hidden]");
  return out.replace(/mk_(?:live|test)_[A-Za-z0-9_-]+/g, "[key hidden]");
}

function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1e3) return `${Math.ceil(bytes / 1e3)} kB`;
  return `${bytes} B`;
}

function printHelp() {
  const text = `movekit v${VERSION} - Official MoveKit Exercise Animation CLI

Usage:
  movekit <command> [arguments] [options]

Commands:
  search <query>     Search all MoveKit exercises (works keyless)
  list               List licensed exercises (or all with --all)
  info <slug|id>     Show exercise metadata, muscles, equipment, and assets
  check <names...>   Check coverage of exercise names against MoveKit
  taxonomies         List valid muscle, equipment, difficulty, and pattern filters
  import             Download sample (12) or owned videos, posters, and catalog.json
  sync-hosted        Sync MoveKit Hosted streaming URLs into catalog.json (optional --csv)
  status             Show account mode (sample vs keyed), owned count, and limits

Common options:
  --muscle <name>      Filter by primary muscle (e.g. Chest, Quadriceps, quads)
  --equipment <name>   Filter by equipment (e.g. Dumbbell, Barbell, Bodyweight)
  --difficulty <lvl>   Filter by difficulty (beginner, intermediate, advanced)
  --pattern <name>     Filter by movement pattern (Push, Pull, Squat, Hinge, ...)
  --limit <n>          Maximum items to show, import, or sync
  --all                Include locked catalogue exercises (for list)
  --licensed           Restrict search results to licensed/sample exercises
  --dir <path>         Output folder (default: ./movekit)
  --assets-dir <path>  Media folder (default: <dir>/assets, for import)
  --csv [path]         Also write a formula-safe CSV manifest (for sync-hosted)
  --slugs <a,b>        Comma-separated slugs/ids to import or sync
  --dry-run            Preview files and size without writing (for import, sync-hosted)
  --file <path>        Read exercise names from a text or JSON file (for check)
  --no-ownership       Skip account entitlement check (for check)
  --json               Output machine-readable JSON
  --help, -h           Show this help
  --version, -v        Show CLI version

Authentication:
  No API key is required to start. Without a key, MoveKit answers as the 12-exercise
  sample account and searches the full public catalogue.
  To use all exercises you own, set MOVEKIT_API_KEY in your environment, .env.local, or .env.
  Create a key: ${links.apiKeys}
  Docs: ${links.docs}
`;
  process.stdout.write(text);
}

/**
 * Parse CLI argv into { command, positionals, flags }.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  const valueFlags = new Set([
    "muscle",
    "equipment",
    "difficulty",
    "pattern",
    "limit",
    "dir",
    "assets-dir",
    "slugs",
    "file",
    "base-url",
  ]);
  const boolFlags = new Set([
    "all",
    "licensed",
    "dry-run",
    "json",
    "strict",
    "no-ownership",
    "help",
    "version",
  ]);
  const optionalValueFlags = new Set(["csv"]);

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h") {
      flags.help = true;
      i += 1;
      continue;
    }
    if (arg === "-v") {
      flags.version = true;
      i += 1;
      continue;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      if (optionalValueFlags.has(key)) {
        if (eq >= 0) {
          flags[key] = arg.slice(eq + 1);
          i += 1;
        } else {
          const next = argv[i + 1];
          if (next !== undefined && !next.startsWith("-")) {
            flags[key] = next;
            i += 2;
          } else {
            flags[key] = true;
            i += 1;
          }
        }
        continue;
      }
      if (boolFlags.has(key)) {
        flags[key] = true;
        i += 1;
        continue;
      }
      if (valueFlags.has(key)) {
        if (eq >= 0) {
          flags[key] = arg.slice(eq + 1);
          i += 1;
        } else {
          const next = argv[i + 1];
          if (next === undefined || next.startsWith("--")) {
            throw new Error(`Missing value for --${key}`);
          }
          flags[key] = next;
          i += 2;
        }
        continue;
      }
      throw new Error(`Unknown option --${key}. Run "movekit --help" for usage.`);
    }
    positionals.push(arg);
    i += 1;
  }

  const command = positionals.shift() ?? "";
  return { command, positionals, flags };
}

function makeClient(flags, cwd) {
  const resolved = resolveApiKey(cwd);
  return {
    apiKey: resolved.value,
    keySource: resolved.source,
    client: createMoveKitClient({
      apiKey: resolved.value || null,
      baseUrl: flags["base-url"] ?? process.env.MOVEKIT_API_BASE_URL,
    }),
  };
}

function renderExerciseRow(ex) {
  const access = ex.access === "licensed" ? "[licensed]" : "[catalog]";
  const muscles = (ex.primaryMuscles ?? []).join(", ");
  const equip = (ex.equipment ?? []).join(", ");
  return `${access.padEnd(10)} ${ex.slug.padEnd(36)} ${ex.name} (${muscles} | ${equip})`;
}

async function cmdSearch(positionals, flags, client) {
  const q = positionals.join(" ").trim();
  const limit = flags.limit ? Number(flags.limit) : 20;
  if (!q && !flags.muscle && !flags.equipment && !flags.difficulty && !flags.pattern) {
    throw new Error('Usage: movekit search <query> [--muscle ...] [--equipment ...] [--limit 20]');
  }
  const res = await client.listExercises({
    q: q || undefined,
    muscle: flags.muscle,
    equipment: flags.equipment,
    difficulty: flags.difficulty,
    pattern: flags.pattern,
    access: flags.licensed ? "licensed" : "all",
    limit,
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  const total = res.page?.total ?? res.data.length;
  process.stdout.write(`Found ${total} exercise${total === 1 ? "" : "s"} (showing ${res.data.length}):\n\n`);
  for (const ex of res.data) {
    process.stdout.write(`${renderExerciseRow(ex)}\n`);
  }
  if (res.data.length === 0) {
    process.stdout.write("No matching exercises. Try a broader query or run \"movekit taxonomies\".\n");
  }
}

async function cmdList(flags, client) {
  const limit = flags.limit ? Number(flags.limit) : 50;
  const res = await client.listExercises({
    muscle: flags.muscle,
    equipment: flags.equipment,
    difficulty: flags.difficulty,
    pattern: flags.pattern,
    access: flags.all ? "all" : "licensed",
    limit,
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  const mode = res.meta?.account === "sample" ? "sample account (12 exercises)" : `account ${res.meta?.account ?? "licensed"}`;
  const scope = flags.all ? "full catalogue" : mode;
  const total = res.page?.total ?? res.data.length;
  process.stdout.write(`MoveKit exercises (${scope}, ${total} matching, showing ${res.data.length}):\n\n`);
  for (const ex of res.data) {
    process.stdout.write(`${renderExerciseRow(ex)}\n`);
  }
  if (!flags.all && res.meta?.account === "sample") {
    const catalogueLabel = res.meta.sample?.catalogueTotal ? `all ${res.meta.sample.catalogueTotal} exercises` : "the full catalogue";
    process.stdout.write(`\nTip: pass --all to browse ${catalogueLabel}, or set MOVEKIT_API_KEY to list every exercise you own.\n`);
  }
}

async function cmdInfo(positionals, flags, client) {
  const idOrSlug = positionals[0];
  if (!idOrSlug) {
    throw new Error("Usage: movekit info <slug-or-id> [--json]");
  }

  let exercise = null;
  let source = "api";
  try {
    const res = await client.getExercise(idOrSlug);
    exercise = res.data;
  } catch (err) {
    if (!flags.strict && err instanceof MoveKitError && err.code === "asset_not_licensed") {
      const catalog = await client.fetchCatalog();
      const target = idOrSlug.toLowerCase();
      const found = (catalog.exercises ?? []).find(
        (item) => item.slug.toLowerCase() === target || String(item.id) === target,
      );
      if (found) {
        exercise = { ...found, access: "locked", purchase: err.purchase };
        source = "catalog";
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  if (flags.json) {
    process.stdout.write(`${JSON.stringify({ source, data: exercise }, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${exercise.name} (${exercise.slug}, id: ${exercise.id})\n`);
  process.stdout.write(`Access: ${exercise.access === "licensed" ? "licensed (full metadata + assets)" : "catalog preview (not in current account)"}\n`);
  process.stdout.write(`Primary muscles: ${(exercise.primaryMuscles ?? []).join(", ")}\n`);
  if ((exercise.secondaryMuscles ?? []).length > 0) {
    process.stdout.write(`Secondary muscles: ${exercise.secondaryMuscles.join(", ")}\n`);
  }
  process.stdout.write(`Equipment: ${(exercise.equipment ?? []).join(", ")}\n`);
  process.stdout.write(`Difficulty: ${exercise.difficulty} | Pattern: ${(exercise.movementPattern ?? []).join(", ")} | Duration: ${exercise.durationSeconds}s\n`);
  if ((exercise.aliases ?? []).length > 0) {
    process.stdout.write(`Aliases: ${exercise.aliases.join(", ")}\n`);
  }
  if (exercise.description) {
    process.stdout.write(`\nDescription:\n  ${exercise.description}\n`);
  }
  if ((exercise.instructions ?? []).length > 0) {
    process.stdout.write("\nInstructions:\n");
    exercise.instructions.forEach((step, idx) => {
      process.stdout.write(`  ${idx + 1}. ${step}\n`);
    });
  }
  if ((exercise.commonMistakes ?? []).length > 0) {
    process.stdout.write("\nCommon mistakes:\n");
    exercise.commonMistakes.forEach((m) => {
      process.stdout.write(`  - ${m}\n`);
    });
  }
  if ((exercise.assets ?? []).length > 0) {
    process.stdout.write("\nAssets:\n");
    for (const a of exercise.assets) {
      process.stdout.write(`  - ${a.id} (${a.mediaType}, ${formatBytes(a.bytes)}, sha256:${a.sha256.slice(0, 12)}...)\n`);
    }
  }
  if (exercise.purchase?.exerciseUrl || exercise.url) {
    process.stdout.write(`\nPage: ${exercise.purchase?.exerciseUrl ?? exercise.url}\n`);
  }
}

async function cmdCheck(positionals, flags, client, cwd) {
  let names = [...positionals];
  if (flags.file) {
    const content = readFileSync(path.resolve(cwd, flags.file), "utf8").trim();
    if (content.startsWith("[")) {
      const parsed = JSON.parse(content);
      if (!Array.isArray(parsed)) throw new Error(`${flags.file}: expected a JSON array of exercise names`);
      names.push(...parsed.map(String));
    } else {
      names.push(...content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    }
  }
  if (names.length === 0) {
    throw new Error('Usage: movekit check "Bench Press" "Pull Ups" ... (or --file exercises.txt)');
  }

  const report = await client.checkCoverage(names, {
    includeOwnership: !flags["no-ownership"],
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const pct = Math.round(report.coverageRate * 100);
  process.stdout.write(`Coverage: ${report.matchedCount}/${report.total} matched (${pct}%) against ${report.catalogCount} MoveKit exercises`);
  if (typeof report.ownedCount === "number") {
    process.stdout.write(` | ${report.ownedCount} licensed on this account`);
  }
  process.stdout.write("\n\n");

  for (const m of report.matched) {
    const status = m.owned === true ? "[licensed]" : m.owned === false ? "[catalog] " : "[matched] ";
    process.stdout.write(`${status} ${m.input} -> ${m.slug} (${m.name}, ${m.matchType})\n`);
  }
  if (report.unmatched.length > 0) {
    process.stdout.write("\nUnmatched:\n");
    for (const u of report.unmatched) {
      process.stdout.write(`  - ${u}\n`);
    }
  }
}

async function cmdTaxonomies(flags, client) {
  const res = await client.getTaxonomies();
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }
  const { muscles, equipment, difficulties, patterns } = res.data;
  process.stdout.write(`Primary muscles (${muscles.length}):\n  ${muscles.join(", ")}\n\n`);
  process.stdout.write(`Equipment (${equipment.length}):\n  ${equipment.join(", ")}\n\n`);
  process.stdout.write(`Difficulties (${difficulties.length}):\n  ${difficulties.join(", ")}\n\n`);
  process.stdout.write(`Movement patterns (${patterns.length}):\n  ${patterns.join(", ")}\n`);
}

async function cmdStatus(flags, client, keySource) {
  const entitlements = await client.getEntitlements();
  let usage = null;
  if (client.hasApiKey) {
    usage = await client.getUsage().catch(() => null);
  }
  const summary = {
    mode: entitlements.data.tenantId === "sample" ? "sample" : "account",
    keySource: keySource || "none",
    entitlements: entitlements.data,
    usage: usage?.data ?? null,
    meta: entitlements.meta,
  };

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  process.stdout.write(`Mode: ${summary.mode} (key: ${summary.keySource})\n`);
  process.stdout.write(`Licensed exercises: ${entitlements.data.licensedExerciseIds.length}\n`);
  if (entitlements.data.plan) {
    process.stdout.write(`Hosted plan: ${entitlements.data.plan.id} (${entitlements.data.plan.hostedStatus})\n`);
  }
  if (usage?.data) {
    process.stdout.write(`Rate limit: ${usage.data.rateLimit.limit} req / ${usage.data.rateLimit.windowSeconds}s\n`);
    process.stdout.write(`Download cap: ${usage.data.downloads.perFileVersion} downloads per file version/month\n`);
  } else {
    const catalogueTotal = entitlements.meta?.sample?.catalogueTotal;
    const totalLabel = catalogueTotal ? `${catalogueTotal} exercises` : "full catalogue";
    process.stdout.write(`Catalog total: ${totalLabel} (${links.packs})\n`);
  }
}

async function cmdImport(flags, cwd) {
  const slugs = flags.slugs ? String(flags.slugs).split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const result = await importExercises({
    cwd,
    baseUrl: flags["base-url"],
    dir: flags.dir,
    assetsDir: flags["assets-dir"],
    limit: flags.limit ? Number(flags.limit) : undefined,
    slugs,
    dryRun: Boolean(flags["dry-run"]),
    onProgress: flags.json
      ? undefined
      : (ev) => {
          if (ev.type === "downloaded") {
            process.stderr.write(`  [${ev.downloaded}/${ev.total}] ${ev.assetId} (${formatBytes(ev.bytes)})\n`);
          }
        },
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (result.dryRun) {
    process.stdout.write(`Dry run (${result.mode}, ${result.exerciseCount} exercises):\n`);
    process.stdout.write(`  Target folder: ${result.dir}\n`);
    process.stdout.write(`  Already verified: ${result.alreadyPresentCount} files\n`);
    process.stdout.write(`  Would download: ${result.wouldDownloadCount} files (${formatBytes(result.bytesToDownload)})\n`);
    return;
  }

  process.stdout.write(`Imported ${result.exerciseCount} exercises (${result.mode}) into ${result.dir}\n`);
  process.stdout.write(`  Downloaded: ${result.downloadedCount} files (${formatBytes(result.bytesDownloaded)})\n`);
  process.stdout.write(`  Already up to date: ${result.skippedCount} files\n`);
  process.stdout.write(`  Manifest: ${path.join(result.dir, "catalog.json")}\n`);
}

async function cmdSyncHosted(flags, cwd) {
  const slugs = flags.slugs ? String(flags.slugs).split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const result = await syncHostedExercises({
    cwd,
    baseUrl: flags["base-url"],
    dir: flags.dir,
    csv: flags.csv,
    limit: flags.limit ? Number(flags.limit) : undefined,
    slugs,
    dryRun: Boolean(flags["dry-run"]),
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (result.dryRun) {
    process.stdout.write(`Dry run (hosted, ${result.exerciseCount} exercises):\n`);
    process.stdout.write(`  Target folder: ${result.dir}\n`);
    if (result.csvPath) process.stdout.write(`  CSV output: ${result.csvPath}\n`);
    return;
  }

  process.stdout.write(`Synced ${result.exerciseCount} MoveKit Hosted exercises into ${result.dir}\n`);
  process.stdout.write(`  Manifest: ${path.join(result.dir, "catalog.json")}\n`);
  if (result.csvPath) {
    process.stdout.write(`  CSV: ${result.csvPath}\n`);
  }
}

export async function runCli(argv = process.argv.slice(2), cwd = process.cwd()) {
  const { command, positionals, flags } = parseCliArgs(argv);
  if (flags.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (flags.help || !command || command === "help") {
    printHelp();
    return;
  }

  const { client, apiKey, keySource } = makeClient(flags, cwd);
  try {
    switch (command) {
      case "search":
        await cmdSearch(positionals, flags, client);
        break;
      case "list":
        await cmdList(flags, client);
        break;
      case "info":
        await cmdInfo(positionals, flags, client);
        break;
      case "check":
        await cmdCheck(positionals, flags, client, cwd);
        break;
      case "taxonomies":
        await cmdTaxonomies(flags, client);
        break;
      case "status":
      case "entitlements":
        await cmdStatus(flags, client, keySource);
        break;
      case "import":
        await cmdImport(flags, cwd);
        break;
      case "sync-hosted":
        await cmdSyncHosted(flags, cwd);
        break;
      default:
        throw new Error(`Unknown command "${command}". Run "movekit --help" for usage.`);
    }
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err), apiKey);
    process.stderr.write(`Error: ${message}\n`);
    if (err instanceof MoveKitError && err.requestId) {
      process.stderr.write(`Request ID: ${err.requestId}\n`);
    }
    process.exitCode = 1;
  }
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectExecution()) {
  runCli();
}
