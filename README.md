# movekit

Official zero-dependency TypeScript/JavaScript SDK and CLI for the [MoveKit](https://movekit.com) Exercise Animation API: **588 looping 3D exercise animation videos** (high-resolution H.264 MP4 + first-frame posters + muscles, equipment, difficulty, and coaching instructions across 16 primary muscles and 29 equipment types).

Works **keyless out of the box** against the 12-exercise sample account and the full 588-exercise public catalogue. Add `MOVEKIT_API_KEY` (included with any MoveKit pack or single exercise purchase) to access and import every exercise you own.

- **Docs:** [movekit.com/docs](https://movekit.com/docs)
- **API Reference & OpenAPI 3.1:** [api.movekit.com/v1/openapi.json](https://api.movekit.com/v1/openapi.json)
- **Public Catalogue JSON (CC BY 4.0 data):** [movekit.com/catalog.json](https://movekit.com/catalog.json)
- **MCP Server (keyless Streamable HTTP):** `https://movekit.com/mcp`
- **Agent Skills & Claude/Codex Plugin:** [github.com/movekit-dev/agent-skills](https://github.com/movekit-dev/agent-skills)
- **Static JSON/CSV Exercise Database:** [github.com/movekit-dev/exercise-database](https://github.com/movekit-dev/exercise-database)

## 30-second keyless quickstart

### CLI (no install or API key needed)

```bash
# Search all 588 exercises
npx movekit search "bench press" --equipment dumbbell

# Inspect an exercise's muscles, equipment, and coaching cues
npx movekit info cable-row-bar-standing-row

# Check coverage of your app's exercise list against MoveKit
npx movekit check "Bench Press" "Pull Ups" "Romanian Deadlift" "Goblet Squat"

# Import the 12 sample MP4 clips, posters, and catalog.json into ./movekit/
npx movekit import
```

### TypeScript / JavaScript SDK (Node 20+, zero dependencies)

```bash
npm install movekit
```

```ts
import { createMoveKitClient } from "movekit";

// Works keyless (12 sample exercises + full 588-exercise catalog metadata).
// Pass { apiKey: process.env.MOVEKIT_API_KEY } for all exercises you own.
const movekit = createMoveKitClient();

// 1. Search all 588 exercises with filters
const { data } = await movekit.listExercises({
  q: "squat",
  muscle: "Quadriceps",
  access: "all",
  limit: 10,
});

// 2. Get full metadata + assets for an owned or sample exercise
const { data: exercise } = await movekit.getExercise("cable-row-bar-standing-row");

// 3. Check how well MoveKit covers your existing workout list
const report = await movekit.checkCoverage([
  "Bench Press",
  "Pull Ups",
  "Bulgarian Split Squat",
  "Plank",
]);
console.log(`${report.matchedCount}/${report.total} matched`);
```

### Plain cURL (no key needed)

```bash
curl "https://api.movekit.com/v1/exercises?limit=1"
```

## CLI reference

| Command | What it does |
| --- | --- |
| `npx movekit search <query>` | Search all 588 exercises (`--muscle`, `--equipment`, `--difficulty`, `--pattern`, `--licensed`, `--limit`, `--json`) |
| `npx movekit list` | List licensed/sample exercises, or all 588 with `--all` |
| `npx movekit info <slug\|id>` | Print full metadata, instructions, common mistakes, and asset hashes |
| `npx movekit check <names...>` | Match exercise names (or `--file exercises.txt`) against all 588 exercises and your ownership |
| `npx movekit taxonomies` | Print all 16 primary muscles, 29 equipment types, 3 difficulties, and 14 movement patterns |
| `npx movekit import` | Download verified MP4 clips, posters, and `catalog.json` into `./movekit/` (`--dry-run`, `--dir`, `--assets-dir`, `--limit`, `--slugs`) |
| `npx movekit status` | Show sample vs authenticated account mode, owned count, Hosted status, and limits |

`movekit` automatically reads `MOVEKIT_API_KEY` from your environment, `.env.local`, or `.env` (never keep an API key inside shipped mobile or web bundles).

## SDK API

Create a client with `createMoveKitClient(options?)` or import top-level helpers directly from `"movekit"`. All core SDK exports use standard Web `fetch` and `crypto.subtle` with zero Node-only imports; filesystem importing lives in `"movekit/importer"`.

| Method | Endpoint / Source | Description |
| --- | --- | --- |
| `listExercises(params?)` | `GET /v1/exercises` | Search and filter with cursor pagination (`q`, `muscle`, `equipment`, `difficulty`, `pattern`, `access`, `limit`, `cursor`, `updatedSince`) |
| `iterateExercises(params?)` | `GET /v1/exercises` | Async generator walking all pages via `page.nextCursor` |
| `getExercise(idOrSlug)` | `GET /v1/exercises/{id}` | Full owned/sample exercise metadata, instructions, common mistakes, and asset descriptors |
| `getTaxonomies()` | `GET /v1/taxonomies` | Accepted muscle, equipment, difficulty, and movement pattern filter values |
| `getEntitlements()` | `GET /v1/entitlements` | Account purchase grants, licensed exercise IDs, and MoveKit Hosted plan status |
| `getUsage()` | `GET /v1/usage` | Account rate limits and per-file-version download caps (requires API key) |
| `createDeliveries(assetIds)` | `POST /v1/deliveries` | Issue short-lived (300s) signed download links for 1 to 50 owned assets |
| `getDownloadUrls(input)` | `POST /v1/deliveries` | Auto-batched download URL helper accepting an `Exercise`, `Exercise[]`, or `assetIds[]` |
| `downloadDelivery(delivery)` | `GET /media/{grantId}` | Download bytes without sending `Authorization`, verifying exact byte size and SHA-256 |
| `listEmbeds(params?)` | `GET /v1/embeds` | List MoveKit Hosted streaming URLs (`media.movekit.com`) for Hosted subscribers |
| `fetchCatalog()` | `GET /catalog.json` | Fetch all 588 public exercise metadata records (keyless, CC BY 4.0 data) |
| `checkCoverage(names)` | `/catalog.json` + `/v1/entitlements` | Match exercise names (exact slug, name, alias, normalized, fuzzy) with optional ownership |
| `getOpenApiSpec()` | `GET /v1/openapi.json` | Fetch the live OpenAPI 3.1.2 contract |
| `importExercises(options?)` | `movekit/importer` | Node.js build-time importer writing `movekit/assets/`, `catalog.json`, and `status.json` |

### Error handling and rate limits

All non-2xx responses throw a typed `MoveKitError` with `status`, `code`, `requestId`, `retryable`, `nextAction`, `retryAfter` (parsed from `Retry-After` on 429/503), and `purchase` (on 403 `asset_not_licensed`). Retryable 429/502/503/504 responses are retried automatically up to `maxRetries` (default `2`).

```ts
import { createMoveKitClient, MoveKitError } from "movekit";

const movekit = createMoveKitClient();

try {
  await movekit.getExercise("barbell-bench-press");
} catch (err) {
  if (err instanceof MoveKitError && err.code === "asset_not_licensed") {
    console.log("Not in current account. Preview:", err.purchase?.exerciseUrl);
  }
}
```

### Build-time asset import (Node.js)

```ts
import { importExercises } from "movekit/importer";

const summary = await importExercises({
  dir: "./movekit",
  assetsDir: "./public/movekit",
});
console.log(`Imported ${summary.exerciseCount} exercises (${summary.downloadedCount} new files)`);
```

## Exercise JSON schema

Every owned or sample exercise returned by `GET /v1/exercises/{id}` follows this structure:

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Stable numeric-string ID (use as your database cache key) |
| `slug` | `string` | Canonical URL slug (accepted anywhere an ID is accepted) |
| `name` | `string` | Display name |
| `aliases` | `string[]` | Common alternate names and abbreviations |
| `primaryMuscles` | `string[]` | Primary target muscles (16 canonical values) |
| `secondaryMuscles` | `string[]` | Supporting muscle groups |
| `equipment` | `string[]` | Equipment used (29 canonical values) |
| `implementsNeeded` | `1 \| 2 \| null` | `2` for a matched pair of dumbbells/kettlebells, `1` for one, `null` otherwise |
| `movementPattern` | `string[]` | Movement patterns (`Push`, `Pull`, `Squat`, `Hinge`, `Lunge`, `Core`, etc.) |
| `difficulty` | `string` | `beginner`, `intermediate`, or `advanced` |
| `durationSeconds` | `number` | Clip duration in seconds |
| `description` | `string` | Concise anatomical description of the movement |
| `instructions` | `string[]` | Step-by-step coaching cues in order |
| `commonMistakes` | `string[]` | Form mistakes to avoid |
| `preview` | `{ videoUrl, posterUrl }` | Public watermarked preview URLs |
| `assets` | `Asset[]` | Clean licensed `ex<id>-video` (`video/mp4`) and `ex<id>-poster` (first-frame `image/webp`) with `version`, `bytes`, and `sha256` |

### Sample JSON record

```json
{
  "id": "75",
  "slug": "cable-row-bar-standing-row",
  "name": "Cable Row Bar Standing Row",
  "aliases": [
    "Standing Cable Row",
    "Standing Neutral-Grip Cable Row"
  ],
  "primaryMuscles": ["Back"],
  "secondaryMuscles": ["Biceps"],
  "equipment": ["Cable Machine"],
  "implementsNeeded": null,
  "movementPattern": ["Pull"],
  "difficulty": "beginner",
  "durationSeconds": 5.8,
  "access": "licensed",
  "description": "A standing cable row using a paired neutral-grip handle to pull toward the torso while the feet stay planted.",
  "instructions": [
    "Attach a paired neutral-grip row handle and set the pulley so the cable runs toward your mid-torso.",
    "Hold the upright grips with your palms facing each other and step back until the cable is taut."
  ],
  "commonMistakes": [
    "Leaning far backward to move the handle.",
    "Shrugging the shoulders throughout the pull."
  ],
  "assets": [
    {
      "id": "ex75-video",
      "version": "golden-release-20261004:ae121e3065d855ff190bcdbe66cc267172046f2ec09f9d189f8007bbf49b715d",
      "sha256": "d74cedbbfbc4d6d93afd73cbbf4ca7e6d4ef1d876d12be14913c617974ba8109",
      "bytes": 1843302,
      "mediaType": "video/mp4"
    }
  ]
}
```

## Framework player examples

MoveKit clips are landscape 16:9 H.264 MP4 videos paired with exact first-frame posters. Play them muted and looping inline so they behave like crisp, lightweight GIFs at a fraction of the file size.

### React / Next.js

```tsx
export function ExerciseClip({ videoSrc, posterSrc, name }: {
  videoSrc: string;
  posterSrc: string;
  name: string;
}) {
  return (
    <video
      src={videoSrc}
      poster={posterSrc}
      aria-label={`${name} demonstration`}
      autoPlay
      loop
      muted
      playsInline
      style={{ aspectRatio: "16 / 9", width: "100%", borderRadius: 12 }}
    />
  );
}
```

### React Native / Expo (`expo-video`)

```tsx
import { useVideoPlayer, VideoView } from "expo-video";

export function ExerciseClip({ source }: { source: number | { uri: string } }) {
  const player = useVideoPlayer(source, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });

  return (
    <VideoView
      player={player}
      nativeControls={false}
      contentFit="contain"
      style={{ width: "100%", aspectRatio: 16 / 9 }}
    />
  );
}
```

### Flutter (`video_player`)

```dart
final controller = VideoPlayerController.asset('assets/movekit/ex75-video.mp4')
  ..setLooping(true)
  ..setVolume(0);
await controller.initialize();
controller.play();
```

### SwiftUI (`AVKit`)

```swift
import AVKit
import SwiftUI

// Load from local bundle or MoveKit Hosted URL using AVQueuePlayer + AVPlayerLooper
let item = AVPlayerItem(url: clipURL)
let player = AVQueuePlayer(playerItem: item)
player.isMuted = true
let looper = AVPlayerLooper(player: player, templateItem: item)
player.play()
```

Full platform guides (including Jetpack Compose and reduced-motion handling) live in [movekit-dev/agent-skills](https://github.com/movekit-dev/agent-skills) and [movekit.com/docs/guides/show-clips](https://movekit.com/docs/guides/show-clips).

## AI coding agents & MCP server

Connect MoveKit directly to Claude Code, Cursor, Codex, VS Code, or ChatGPT without an API key:

```bash
# Install the MoveKit agent skill (Claude Code, Cursor, Codex, Copilot, Gemini CLI)
npx skills add movekit-dev/agent-skills

# Or add the remote MCP server in Claude Code
claude mcp add --transport http movekit https://movekit.com/mcp

# Or in Codex CLI
codex mcp add movekit --url https://movekit.com/mcp
```

For AI fitness coaches and workout chatbots, the public catalogue MCP endpoint (`https://movekit.com/mcp/catalog`) exposes read-only search, coverage checking, form cues, and interactive workout cards (`search_exercises`, `get_exercise`, `get_exercise_cues`, `check_coverage`, `list_filters`, `render_workout_plan`, `show_exercise`, `browse_exercises`).

## Self-Hosted vs MoveKit Hosted

Every MoveKit pack or single exercise is a one-time purchase that includes API access. Choose how your app delivers the clips:

| | Self-Hosted (default) | MoveKit Hosted (optional add-on) |
| --- | --- | --- |
| **How clips play** | Imported into your app bundle or your own CDN/S3/R2 storage; works offline | Served from MoveKit streaming URLs (`media.movekit.com`) with no video in your bundle |
| **Best for** | Fixed workout libraries, offline mobile apps, zero recurring media cost | AI workout coaches or open-ended exercise pickers showing any owned clip on demand |
| **Pricing** | One-time clip/pack purchase (API access included, no monthly fee) | Optional monthly add-on from US$29/mo (25 GB), US$99/mo (100 GB), or US$299/mo (500 GB) in US list prices, localized by country |
| **Setup** | `npx movekit import` | `GET /v1/embeds` via `client.listEmbeds()` |

## License

- **SDK, CLI, and importer code in this repository:** [MIT License](./LICENSE).
- **Public catalogue metadata (`https://movekit.com/catalog.json`):** CC BY 4.0 data-only (attribution: `MoveKit, https://movekit.com`). Does not grant rights to MoveKit videos or poster artwork.
- **MoveKit 3D exercise videos, posters, and licensed exercise copy:** Covered by the [MoveKit License Agreement](https://movekit.com/license), NOT MIT or CC BY. Commercial use in apps, websites, courses, and client projects requires a MoveKit purchase; no attribution is required for licensed clips, and raw media files may not be redistributed or used for AI model training.
