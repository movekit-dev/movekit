/** MoveKit's website. */
export declare const MOVEKIT_URL: "https://movekit.com";

/** MoveKit API v1 base URL (control plane). */
export declare const MOVEKIT_API_BASE_URL: "https://api.movekit.com/v1";

/** Public CC BY 4.0 catalogue JSON URL (no API key required). */
export declare const MOVEKIT_CATALOG_URL: "https://movekit.com/catalog.json";

/** Public watermarked evaluation previews host (dev/staging only). */
export declare const MOVEKIT_PREVIEWS_URL: "https://previews.movekit.com";

/** MoveKit OpenAPI 3.1.2 specification URL. */
export declare const MOVEKIT_OPENAPI_URL: "https://api.movekit.com/v1/openapi.json";

/** MoveKit remote MCP server URL (Streamable HTTP). */
export declare const MOVEKIT_MCP_URL: "https://movekit.com/mcp";

/** MoveKit catalogue-only MCP server URL (no key or account). */
export declare const MOVEKIT_MCP_CATALOG_URL: "https://movekit.com/mcp/catalog";

/** The public page of one exercise animation, for example exerciseUrl("barbell-squat"). */
export declare function exerciseUrl(slug: string): string;

/** Canonical MoveKit URLs. */
export declare const links: Readonly<{
  website: string;
  library: string;
  packs: string;
  pricing: string;
  freeSample: string;
  licensing: string;
  license: string;
  docs: string;
  quickstart: string;
  hosted: string;
  api: string;
  openapi: string;
  catalog: string;
  previews: string;
  mcp: string;
  mcpCatalog: string;
  apiKeys: string;
  github: string;
  agentSkills: string;
  exerciseDatabase: string;
}>;

export type PrimaryMuscle =
  | "Adductors"
  | "Back"
  | "Biceps"
  | "Calves"
  | "Chest"
  | "Core"
  | "Forearms"
  | "Glutes"
  | "Hamstrings"
  | "Lower Back"
  | "Neck"
  | "Quadriceps"
  | "Shoulders"
  | "Tibialis"
  | "Trapezius"
  | "Triceps"
  | (string & {});

export type Equipment =
  | "Backpack"
  | "Band"
  | "Barbell"
  | "Battle Ropes"
  | "Bench"
  | "Bicycle"
  | "Bodyweight"
  | "Box"
  | "Cable Machine"
  | "Chair"
  | "Dip Bars"
  | "Dowel"
  | "Dumbbell"
  | "Foam Roller"
  | "Kettlebell"
  | "Landmine"
  | "Machine"
  | "Medicine Ball"
  | "Pole"
  | "Pull-up Bar"
  | "Sled"
  | "Slider"
  | "Squat Rack"
  | "Stability Ball"
  | "Suspension Straps"
  | "Towel"
  | "Wall"
  | "Weight Plate"
  | "Wrist Roller"
  | (string & {});

export type Difficulty = "beginner" | "intermediate" | "advanced" | (string & {});

export type MovementPattern =
  | "Cardio"
  | "Carry"
  | "Core"
  | "Hinge"
  | "Hip Abduction"
  | "Isolation"
  | "Lunge"
  | "Mobility"
  | "Plyometric"
  | "Pull"
  | "Push"
  | "Rotation"
  | "Squat"
  | "Stretch"
  | (string & {});

export type AssetMediaType = "video/mp4" | "image/jpeg" | "image/webp" | "image/png";

export type MoveKitErrorCode =
  | "invalid_request"
  | "cursor_invalid"
  | "authentication_required"
  | "invalid_api_key"
  | "insufficient_scope"
  | "purchase_required"
  | "asset_not_licensed"
  | "not_found"
  | "method_not_allowed"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limit_exceeded"
  | "sample_busy"
  | "link_limit_exceeded"
  | "api_unavailable"
  | "api_disabled"
  | "delivery_unavailable"
  | "asset_not_available"
  | "internal_error"
  | "delivery_invalid"
  | "delivery_expired"
  | "asset_mismatch"
  | "range_not_satisfiable"
  | "delivery_limit_exceeded"
  | "sync_limit_exceeded"
  | "daily_request_limit"
  | "delivery_disabled"
  | "delivery_paused_global"
  | "network_error"
  | "size_mismatch"
  | "checksum_mismatch"
  | (string & {});

export interface SampleFacts {
  exercises: number;
  catalogueTotal: number;
  packsUrl: string;
}

export interface HostedOffer {
  summary: string;
  url: string;
  promptUrl: string;
}

export interface HostedPlan {
  id: "connect" | "hosted";
  hostedStatus: "active" | "inactive" | "cancelled";
  currentPeriodEnd: string | null;
  hostedOffer?: HostedOffer;
}

export interface Meta {
  requestId: string;
  catalogRevision: string;
  account?: string;
  sample?: SampleFacts;
  hosted?: HostedOffer;
}

export interface Page {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
  total?: number;
}

export interface ExercisePreview {
  videoUrl: string;
  posterUrl: string;
}

export interface PurchasePack {
  id: string;
  name: string;
  url: string;
}

export interface PurchaseLinks {
  exerciseUrl: string;
  packs: PurchasePack[];
}

export interface Asset {
  id: string;
  version: string;
  sha256: string;
  bytes: number;
  mediaType: AssetMediaType;
}

export interface ExerciseBase {
  id: string;
  slug: string;
  name: string;
  aliases: string[];
  primaryMuscles: PrimaryMuscle[];
  secondaryMuscles: string[];
  equipment: Equipment[];
  implementsNeeded: 1 | 2 | null;
  movementPattern: MovementPattern[];
  difficulty: Difficulty;
  durationSeconds: number;
  preview: ExercisePreview;
}

export interface Exercise extends ExerciseBase {
  access: "licensed";
  introducedAt: string;
  updatedAt: string;
  version: string;
  description: string;
  instructions: string[];
  commonMistakes: string[];
  assets: Asset[];
}

export interface LockedExercise extends ExerciseBase {
  access: "locked";
  purchase: PurchaseLinks;
}

export type ExerciseListItem = Exercise | LockedExercise;

export interface ExerciseListResponse {
  data: ExerciseListItem[];
  meta: Meta;
  page: Page;
}

export interface ExerciseResponse {
  data: Exercise;
  meta: Meta;
}

export interface Taxonomies {
  muscles: PrimaryMuscle[];
  equipment: Equipment[];
  difficulties: Difficulty[];
  patterns: MovementPattern[];
}

export interface TaxonomiesResponse {
  data: Taxonomies;
  meta: Meta;
}

export interface PackOwnershipGrant {
  type: "pack";
  packId: string;
  policy: string;
  updateWindowEndsAt: string | null;
}

export interface ExerciseOwnershipGrant {
  type: "exercise";
  exerciseId: string;
  policy: string;
  updateWindowEndsAt: string | null;
}

export type OwnershipGrant = PackOwnershipGrant | ExerciseOwnershipGrant;

export interface UpgradeLinks {
  packsUrl: string;
}

export interface Entitlements {
  tenantId: string;
  grants: OwnershipGrant[];
  licensedExerciseIds: string[];
  upgrade: UpgradeLinks;
  plan?: HostedPlan;
}

export interface EntitlementsResponse {
  data: Entitlements;
  meta: Meta;
}

export interface Usage {
  rateLimit: {
    limit: number;
    windowSeconds: number;
  };
  downloads: {
    perFileVersion: number;
    requestsPerLink: number;
  };
}

export interface UsageResponse {
  data: Usage;
  meta: Meta;
}

export interface Delivery {
  id: string;
  assetId: string;
  exerciseId: string;
  purpose: "sync";
  url: string;
  expiresAt: string;
  mediaType: AssetMediaType;
  bytes: number;
  sha256: string;
  version: string;
}

export interface DeliveryListResponse {
  data: Delivery[];
  meta: Meta | null;
}

export interface EmbedMedia {
  url: string;
  mediaType: AssetMediaType;
}

export interface EmbedExercise {
  /** Stable numeric-string ID (identical to exerciseId, matching exercise-database and API v1). */
  id?: string;
  exerciseId: string;
  slug: string;
  name: string;
  version: string;
  video: EmbedMedia;
  poster: EmbedMedia;
  /** Included when calling listEmbeds({ include: "metadata" }). */
  aliases?: string[];
  primaryMuscles?: PrimaryMuscle[];
  secondaryMuscles?: string[];
  equipment?: Equipment[];
  implementsNeeded?: 1 | 2 | null;
  movementPattern?: MovementPattern[];
  difficulty?: Difficulty;
  durationSeconds?: number;
  description?: string;
  instructions?: string[];
  commonMistakes?: string[];
  updatedAt?: string;
}

export interface EmbedListResponse {
  data: EmbedExercise[];
  page: Page;
  meta?: Meta;
}

export interface CatalogExercise {
  id: string;
  slug: string;
  name: string;
  aliases: string[];
  primaryMuscles: PrimaryMuscle[];
  secondaryMuscles: string[];
  equipment: Equipment[];
  implementsNeeded: 1 | 2 | null;
  movementPattern: MovementPattern[];
  difficulty: Difficulty;
  durationSeconds: number;
  packs: string[];
  url: string;
  poster: string;
  preview: string;
}

export interface CatalogLicense {
  name: string;
  url: string;
  attribution: string;
  note: string;
}

export interface CatalogResponse {
  count: number;
  exercises: CatalogExercise[];
  license: CatalogLicense;
  about: string;
}

export type CoverageMatchType = "exact_slug" | "exact_name" | "alias" | "normalized" | "fuzzy";

export interface CoverageMatch {
  input: string;
  id: string;
  slug: string;
  name: string;
  matchType: CoverageMatchType;
  confidence: "high" | "medium";
  owned?: boolean;
  access?: "licensed" | "locked";
  url: string;
}

export interface CoverageResult {
  total: number;
  matchedCount: number;
  unmatchedCount: number;
  ownedCount?: number;
  coverageRate: number;
  catalogCount: number;
  matched: CoverageMatch[];
  unmatched: string[];
}

export interface ListExercisesParams {
  q?: string;
  muscle?: PrimaryMuscle;
  equipment?: Equipment;
  difficulty?: Difficulty;
  pattern?: MovementPattern;
  access?: "licensed" | "all";
  limit?: number;
  cursor?: string;
  updatedSince?: string;
}

export interface ListEmbedsParams {
  limit?: number;
  cursor?: string;
  updatedSince?: string;
  ids?: string | string[];
  include?: "metadata";
}

export type ExerciseMediaMode = "preview" | "local" | "hosted";

export interface ResolvedExerciseMedia {
  id: string | null;
  slug: string;
  videoUrl: string;
  posterUrl: string;
  isPreview: boolean;
  source: ExerciseMediaMode;
}

export type ExerciseLookupInput =
  | string
  | number
  | { slug?: string; id?: string | number; exerciseId?: string | number };

export interface ExerciseMediaResolverOptions {
  mode: ExerciseMediaMode;
  catalog?: unknown;
  localBaseUrl?: string;
  flattenLocalPaths?: boolean;
  previewsOrigin?: string;
  fallbackToPreview?: boolean;
  isProduction?: boolean;
}

export interface ExerciseMediaResolver {
  readonly mode: ExerciseMediaMode;
  readonly count: number;
  resolve(exerciseOrKey: ExerciseLookupInput): ResolvedExerciseMedia;
  has(exerciseOrKey: ExerciseLookupInput): boolean;
  missing(exercisesOrKeys: ExerciseLookupInput[]): string[];
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface FetchCatalogOptions extends RequestOptions {
  refresh?: boolean;
}

export interface CheckCoverageOptions extends RequestOptions {
  includeOwnership?: boolean;
  refreshCatalog?: boolean;
}

export interface DownloadDeliveryOptions extends RequestOptions {
  verifyHash?: boolean;
}

export interface MoveKitClientOptions {
  /** MoveKit API key (mk_live_...). Omit or pass null/"" for keyless sample mode. */
  apiKey?: string | null;
  /** Override API control plane base URL (default: https://api.movekit.com/v1). */
  baseUrl?: string;
  /** Override website base URL for /catalog.json (default: https://movekit.com). */
  siteUrl?: string;
  /** Custom fetch implementation for tests or edge runtimes. */
  fetch?: typeof globalThis.fetch;
  /** Request timeout in milliseconds (default: 30000). */
  timeoutMs?: number;
  /** Maximum retries on retryable 429/502/503/504 responses (default: 2). */
  maxRetries?: number;
  /** Custom User-Agent header. */
  userAgent?: string;
}

export interface MoveKitErrorDetails {
  status?: number;
  code?: MoveKitErrorCode;
  requestId?: string | null;
  retryable?: boolean;
  nextAction?: string | null;
  retryAfter?: number | null;
  purchase?: PurchaseLinks | null;
  assetId?: string | null;
}

export declare class MoveKitError extends Error {
  readonly status: number;
  readonly code: MoveKitErrorCode;
  readonly requestId: string | null;
  readonly retryable: boolean;
  readonly nextAction: string | null;
  readonly retryAfter: number | null;
  readonly purchase: PurchaseLinks | null;
  readonly assetId: string | null;
  constructor(message: string, details?: MoveKitErrorDetails);
}

export declare class MoveKitClient {
  readonly baseUrl: string;
  readonly siteUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly userAgent: string;
  readonly hasApiKey: boolean;

  constructor(options?: MoveKitClientOptions);

  listExercises(params?: ListExercisesParams, reqOptions?: RequestOptions): Promise<ExerciseListResponse>;
  iterateExercises(params?: ListExercisesParams, reqOptions?: RequestOptions): AsyncGenerator<ExerciseListItem, void, unknown>;
  getExercise(idOrSlug: string, reqOptions?: RequestOptions): Promise<ExerciseResponse>;
  getTaxonomies(reqOptions?: RequestOptions): Promise<TaxonomiesResponse>;
  getEntitlements(reqOptions?: RequestOptions): Promise<EntitlementsResponse>;
  getUsage(reqOptions?: RequestOptions): Promise<UsageResponse>;
  createDeliveries(assetIds: string[], reqOptions?: RequestOptions): Promise<DeliveryListResponse>;
  getDownloadUrls(
    input: string[] | Pick<Exercise, "assets"> | Array<Pick<Exercise, "assets">>,
    reqOptions?: RequestOptions,
  ): Promise<DeliveryListResponse>;
  downloadDelivery(
    delivery: Pick<Delivery, "url"> & Partial<Pick<Delivery, "bytes" | "sha256" | "assetId">>,
    reqOptions?: DownloadDeliveryOptions,
  ): Promise<Uint8Array>;
  listEmbeds(params?: ListEmbedsParams, reqOptions?: RequestOptions): Promise<EmbedListResponse>;
  iterateEmbeds(params?: ListEmbedsParams, reqOptions?: RequestOptions): AsyncGenerator<EmbedExercise, void, unknown>;
  fetchCatalog(reqOptions?: FetchCatalogOptions): Promise<CatalogResponse>;
  getOpenApiSpec(reqOptions?: RequestOptions): Promise<Record<string, unknown>>;
  checkCoverage(names: string[], options?: CheckCoverageOptions): Promise<CoverageResult>;
}

export declare function createMoveKitClient(options?: MoveKitClientOptions): MoveKitClient;
export declare function listExercises(params?: ListExercisesParams, options?: MoveKitClientOptions & RequestOptions): Promise<ExerciseListResponse>;
export declare function getExercise(idOrSlug: string, options?: MoveKitClientOptions & RequestOptions): Promise<ExerciseResponse>;
export declare function getTaxonomies(options?: MoveKitClientOptions & RequestOptions): Promise<TaxonomiesResponse>;
export declare function getEntitlements(options?: MoveKitClientOptions & RequestOptions): Promise<EntitlementsResponse>;
export declare function getUsage(options?: MoveKitClientOptions & RequestOptions): Promise<UsageResponse>;
export declare function createDeliveries(assetIds: string[], options?: MoveKitClientOptions & RequestOptions): Promise<DeliveryListResponse>;
export declare function getDownloadUrls(
  input: string[] | Pick<Exercise, "assets"> | Array<Pick<Exercise, "assets">>,
  options?: MoveKitClientOptions & RequestOptions,
): Promise<DeliveryListResponse>;
export declare function downloadDelivery(
  delivery: Pick<Delivery, "url"> & Partial<Pick<Delivery, "bytes" | "sha256" | "assetId">>,
  options?: MoveKitClientOptions & DownloadDeliveryOptions,
): Promise<Uint8Array>;
export declare function listEmbeds(params?: ListEmbedsParams, options?: MoveKitClientOptions & RequestOptions): Promise<EmbedListResponse>;
export declare function fetchCatalog(options?: MoveKitClientOptions & FetchCatalogOptions): Promise<CatalogResponse>;
export declare function checkCoverage(names: string[], options?: MoveKitClientOptions & CheckCoverageOptions): Promise<CoverageResult>;
export declare function getOpenApiSpec(options?: MoveKitClientOptions & RequestOptions): Promise<Record<string, unknown>>;
export declare function createExerciseMediaResolver(options: ExerciseMediaResolverOptions): ExerciseMediaResolver;
