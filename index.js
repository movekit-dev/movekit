/**
 * Official MoveKit SDK (universal ES module, zero runtime dependencies, Node 20+).
 * Works keyless out of the box against the 12-exercise sample and the full public catalogue,
 * and scales to every exercise you own with MOVEKIT_API_KEY.
 */

import { matchExerciseCoverage } from "./src/coverage.js";
export { createExerciseMediaResolver } from "./src/resolver.js";

/** MoveKit's website. */
export const MOVEKIT_URL = "https://movekit.com";

/** MoveKit API v1 base URL (control plane). */
export const MOVEKIT_API_BASE_URL = "https://api.movekit.com/v1";

/** Public CC BY 4.0 catalogue JSON (no API key required). */
export const MOVEKIT_CATALOG_URL = `${MOVEKIT_URL}/catalog.json`;

/** Public watermarked evaluation previews host (dev/staging only). */
export const MOVEKIT_PREVIEWS_URL = "https://previews.movekit.com";

/** MoveKit OpenAPI 3.1.2 contract URL. */
export const MOVEKIT_OPENAPI_URL = `${MOVEKIT_API_BASE_URL}/openapi.json`;

/** MoveKit MCP server URL (Streamable HTTP, works keyless or with Bearer token). */
export const MOVEKIT_MCP_URL = `${MOVEKIT_URL}/mcp`;

/** MoveKit catalogue-only MCP server URL (no key or account). */
export const MOVEKIT_MCP_CATALOG_URL = `${MOVEKIT_URL}/mcp/catalog`;

const SDK_VERSION = "0.2.0";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 30_000;
const DELIVERY_BATCH_LIMIT = 50;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ASSET_ID_PATTERN = /^ex\d+-(?:video|poster)$/;

/**
 * The public page of one exercise animation, for example exerciseUrl("barbell-squat").
 * @param {string} slug lowercase words joined by hyphens
 * @returns {string}
 */
export function exerciseUrl(slug) {
  if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) {
    throw new TypeError(`movekit: "${slug}" is not an exercise slug (lowercase words joined by hyphens)`);
  }
  return `${MOVEKIT_URL}/exercises/${slug}`;
}

/** Canonical MoveKit URLs. */
export const links = Object.freeze({
  website: MOVEKIT_URL,
  library: `${MOVEKIT_URL}/library`,
  packs: `${MOVEKIT_URL}/packs`,
  pricing: `${MOVEKIT_URL}/pricing`,
  freeSample: `${MOVEKIT_URL}/free-sample`,
  licensing: `${MOVEKIT_URL}/licensing`,
  license: `${MOVEKIT_URL}/license`,
  docs: `${MOVEKIT_URL}/docs`,
  quickstart: `${MOVEKIT_URL}/docs/quickstart`,
  hosted: `${MOVEKIT_URL}/add-ons/hosted`,
  api: MOVEKIT_API_BASE_URL,
  openapi: MOVEKIT_OPENAPI_URL,
  catalog: MOVEKIT_CATALOG_URL,
  previews: MOVEKIT_PREVIEWS_URL,
  mcp: MOVEKIT_MCP_URL,
  mcpCatalog: MOVEKIT_MCP_CATALOG_URL,
  apiKeys: `${MOVEKIT_URL}/account/purchases?from=api#api-keys`,
  github: "https://github.com/movekit-dev",
  agentSkills: "https://github.com/movekit-dev/agent-skills",
  exerciseDatabase: "https://github.com/movekit-dev/exercise-database",
});

/** Redact any MoveKit API key shape so keys never leak in error strings. */
function redactSecrets(text, apiKey = "") {
  let out = String(text ?? "");
  if (apiKey) out = out.split(apiKey).join("[key hidden]");
  return out.replace(/mk_(?:live|test)_[A-Za-z0-9_-]+/g, "[key hidden]");
}

function trimTrailingSlashes(url) {
  return String(url).replace(/\/+$/, "");
}

function readEnvApiKey() {
  if (typeof process === "undefined" || !process?.env) return "";
  const raw = process.env.MOVEKIT_API_KEY;
  return typeof raw === "string" ? raw.trim() : "";
}

/** Parse Retry-After header (delta-seconds or HTTP-date) into seconds, or null. */
function parseRetryAfterSeconds(headerValue) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return null;
}

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("Aborted"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("movekit: Web Crypto API (crypto.subtle) is unavailable in this runtime");
  }
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Structured error thrown for MoveKit API and download failures. */
export class MoveKitError extends Error {
  /**
   * @param {string} message
   * @param {{
   *   status?: number,
   *   code?: string,
   *   requestId?: string | null,
   *   retryable?: boolean,
   *   nextAction?: string | null,
   *   retryAfter?: number | null,
   *   purchase?: { exerciseUrl: string, packs: Array<{ id: string, name: string, url: string }> } | null,
   *   assetId?: string | null,
   * }} [details]
   */
  constructor(message, details = {}) {
    super(redactSecrets(message));
    this.name = "MoveKitError";
    this.status = details.status ?? 0;
    this.code = details.code ?? "unknown_error";
    this.requestId = details.requestId ?? null;
    this.retryable = Boolean(details.retryable);
    this.nextAction = details.nextAction ? redactSecrets(details.nextAction) : null;
    this.retryAfter = details.retryAfter ?? null;
    this.purchase = details.purchase ?? null;
    this.assetId = details.assetId ?? null;
  }
}

/**
 * Format an actionable error message for common HTTP status codes.
 */
function buildErrorMessage(status, payload, retryAfter) {
  const err = payload && typeof payload === "object" && payload.error ? payload.error : null;
  const code = err?.code ?? `http_${status}`;
  const base = err?.message ?? `MoveKit API request failed with HTTP ${status}`;
  const action = err?.nextAction ? ` ${err.nextAction}` : "";

  if (status === 401) {
    return `${base} (${code}). Pass apiKey to createMoveKitClient({ apiKey }) or set MOVEKIT_API_KEY from ${links.apiKeys}.${action}`;
  }
  if (status === 403 && code === "asset_not_licensed" && err?.purchase?.exerciseUrl) {
    return `${base} (${code}). Preview or purchase at ${err.purchase.exerciseUrl}.${action}`;
  }
  if (status === 429) {
    const waitHint = retryAfter !== null ? ` Retry after ${retryAfter}s.` : "";
    return `${base} (${code}).${waitHint}${action}`;
  }
  return `${base} (${code}).${action}`.trim();
}

/**
 * Client for the MoveKit Exercise Animation API and public catalogue.
 */
export class MoveKitClient {
  /**
   * @param {{
   *   apiKey?: string | null,
   *   baseUrl?: string,
   *   siteUrl?: string,
   *   fetch?: typeof globalThis.fetch,
   *   timeoutMs?: number,
   *   maxRetries?: number,
   *   userAgent?: string,
   * }} [options]
   */
  constructor(options = {}) {
    // Explicit null or "" forces keyless sample mode even when MOVEKIT_API_KEY is set.
    if (options.apiKey === null || options.apiKey === "") {
      this._apiKey = "";
    } else if (typeof options.apiKey === "string") {
      this._apiKey = options.apiKey.trim();
    } else {
      this._apiKey = readEnvApiKey();
    }

    this.baseUrl = trimTrailingSlashes(options.baseUrl ?? MOVEKIT_API_BASE_URL);
    this.siteUrl = trimTrailingSlashes(options.siteUrl ?? MOVEKIT_URL);
    this._fetch = options.fetch ?? globalThis.fetch;
    if (typeof this._fetch !== "function") {
      throw new Error("movekit: global fetch is unavailable; pass a custom fetch implementation or use Node 20+");
    }
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.userAgent = options.userAgent ?? `movekit-js/${SDK_VERSION}`;
    this._catalogCache = null;
  }

  /** True when the client carries an API key (false = keyless sample mode). */
  get hasApiKey() {
    return Boolean(this._apiKey);
  }

  /**
   * Perform an HTTP request with timeout, retry on retryable 429/5xx, and typed error parsing.
   */
  async _requestJson(url, { method = "GET", body, auth = true, signal } = {}) {
    const headers = {
      Accept: "application/json",
      "User-Agent": this.userAgent,
    };
    if (auth && this._apiKey) {
      headers.Authorization = `Bearer ${this._apiKey}`;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let attempt = 0;
    while (true) {
      const controller = new AbortController();
      const timeout = this.timeoutMs > 0
        ? setTimeout(() => controller.abort(new Error(`Request timed out after ${this.timeoutMs}ms`)), this.timeoutMs)
        : null;

      const onExternalAbort = () => controller.abort(signal.reason ?? new Error("Aborted"));
      if (signal) {
        if (signal.aborted) {
          if (timeout) clearTimeout(timeout);
          throw signal.reason ?? new Error("Aborted");
        }
        signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      let response;
      try {
        response = await this._fetch(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (networkErr) {
        if (timeout) clearTimeout(timeout);
        if (signal) signal.removeEventListener("abort", onExternalAbort);
        if (signal?.aborted) throw networkErr;
        if (attempt < this.maxRetries) {
          attempt += 1;
          await sleep(Math.min(1000 * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS), signal);
          continue;
        }
        throw new MoveKitError(
          `Network error calling MoveKit: ${redactSecrets(networkErr instanceof Error ? networkErr.message : String(networkErr), this._apiKey)}`,
          { status: 0, code: "network_error", retryable: true },
        );
      }

      if (timeout) clearTimeout(timeout);
      if (signal) signal.removeEventListener("abort", onExternalAbort);

      const retryAfter = parseRetryAfterSeconds(response.headers.get("retry-after"));
      const headerRequestId = response.headers.get("x-request-id");

      let payload = null;
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("json")) {
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
      } else {
        const text = await response.text().catch(() => "");
        try {
          payload = text ? JSON.parse(text) : null;
        } catch {
          payload = text ? { error: { message: text.slice(0, 300) } } : null;
        }
      }

      if (response.ok) {
        return payload;
      }

      const apiErr = payload && typeof payload === "object" && payload.error ? payload.error : null;
      const retryable = typeof apiErr?.retryable === "boolean"
        ? apiErr.retryable
        : RETRYABLE_STATUSES.has(response.status);

      if (retryable && attempt < this.maxRetries && RETRYABLE_STATUSES.has(response.status)) {
        attempt += 1;
        const delayMs = retryAfter !== null
          ? Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS)
          : Math.min(1000 * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
        await sleep(delayMs, signal);
        continue;
      }

      throw new MoveKitError(buildErrorMessage(response.status, payload, retryAfter), {
        status: response.status,
        code: apiErr?.code ?? `http_${response.status}`,
        requestId: apiErr?.requestId ?? headerRequestId,
        retryable,
        nextAction: apiErr?.nextAction ?? null,
        retryAfter,
        purchase: apiErr?.purchase ?? null,
        assetId: apiErr?.assetId ?? null,
      });
    }
  }

  /**
   * List and search published exercises (GET /v1/exercises).
   * Works keyless: returns the 12 sample exercises by default, or all catalogue exercises with access: "all".
   * @param {{
   *   q?: string,
   *   muscle?: string,
   *   equipment?: string,
   *   difficulty?: string,
   *   pattern?: string,
   *   access?: "licensed" | "all",
   *   limit?: number,
   *   cursor?: string,
   *   updatedSince?: string,
   * }} [params]
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async listExercises(params = {}, reqOptions = {}) {
    const query = new URLSearchParams();
    for (const key of ["q", "muscle", "equipment", "difficulty", "pattern", "access", "cursor", "updatedSince"]) {
      if (params[key] !== undefined && params[key] !== null && params[key] !== "") {
        query.set(key, String(params[key]));
      }
    }
    if (params.limit !== undefined && params.limit !== null) {
      query.set("limit", String(params.limit));
    }
    const qs = query.toString();
    const url = `${this.baseUrl}/exercises${qs ? `?${qs}` : ""}`;
    return this._requestJson(url, { signal: reqOptions.signal });
  }

  /**
   * Async generator that walks every page of GET /v1/exercises using page.nextCursor.
   * @param {Parameters<MoveKitClient["listExercises"]>[0]} [params]
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async *iterateExercises(params = {}, reqOptions = {}) {
    let cursor = params.cursor;
    while (true) {
      const response = await this.listExercises({ ...params, cursor }, reqOptions);
      for (const item of response.data ?? []) {
        yield item;
      }
      if (!response.page?.hasMore || !response.page?.nextCursor) {
        break;
      }
      cursor = response.page.nextCursor;
    }
  }

  /**
   * Get full metadata and asset descriptors for one owned exercise by id or canonical slug (GET /v1/exercises/{id}).
   * @param {string} idOrSlug
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async getExercise(idOrSlug, reqOptions = {}) {
    const id = String(idOrSlug ?? "").trim();
    if (!id) {
      throw new TypeError("movekit: getExercise requires a non-empty exercise id or slug");
    }
    const url = `${this.baseUrl}/exercises/${encodeURIComponent(id)}`;
    return this._requestJson(url, { signal: reqOptions.signal });
  }

  /**
   * List accepted muscle, equipment, difficulty, and movement pattern filter values (GET /v1/taxonomies).
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async getTaxonomies(reqOptions = {}) {
    return this._requestJson(`${this.baseUrl}/taxonomies`, { signal: reqOptions.signal });
  }

  /**
   * Get the account's purchase grants, licensed exercise ids, and Hosted status (GET /v1/entitlements).
   * Works keyless (returns the sample account's 12 exercises).
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async getEntitlements(reqOptions = {}) {
    return this._requestJson(`${this.baseUrl}/entitlements`, { signal: reqOptions.signal });
  }

  /**
   * Get rate limit and download quota rules for an authenticated account (GET /v1/usage).
   * Requires MOVEKIT_API_KEY.
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async getUsage(reqOptions = {}) {
    return this._requestJson(`${this.baseUrl}/usage`, { signal: reqOptions.signal });
  }

  /**
   * Create short-lived (300s) download links for 1 to 50 owned asset ids (POST /v1/deliveries).
   * @param {string[]} assetIds
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async createDeliveries(assetIds, reqOptions = {}) {
    if (!Array.isArray(assetIds) || assetIds.length === 0) {
      throw new TypeError("movekit: createDeliveries requires a non-empty array of assetIds");
    }
    if (assetIds.length > DELIVERY_BATCH_LIMIT) {
      throw new RangeError(`movekit: createDeliveries accepts at most ${DELIVERY_BATCH_LIMIT} assetIds per request; use getDownloadUrls() for automatic batching`);
    }
    for (const id of assetIds) {
      if (typeof id !== "string" || !ASSET_ID_PATTERN.test(id)) {
        throw new TypeError(`movekit: invalid assetId "${id}" (expected format ex<id>-video or ex<id>-poster)`);
      }
    }
    return this._requestJson(`${this.baseUrl}/deliveries`, {
      method: "POST",
      body: { assetIds },
      signal: reqOptions.signal,
    });
  }

  /**
   * Ergonomic helper to generate signed download URLs for an Exercise, array of Exercises,
   * or any number of assetIds (auto-batched in chunks of 50).
   * @param {string[] | { assets?: Array<{ id: string }> } | Array<{ assets?: Array<{ id: string }> }>} input
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async getDownloadUrls(input, reqOptions = {}) {
    const assetIds = [];
    const seen = new Set();
    const pushId = (id) => {
      if (typeof id === "string" && !seen.has(id)) {
        seen.add(id);
        assetIds.push(id);
      }
    };

    if (Array.isArray(input)) {
      for (const item of input) {
        if (typeof item === "string") {
          pushId(item);
        } else if (item && Array.isArray(item.assets)) {
          for (const asset of item.assets) pushId(asset?.id);
        }
      }
    } else if (input && typeof input === "object" && Array.isArray(input.assets)) {
      for (const asset of input.assets) pushId(asset?.id);
    }

    if (assetIds.length === 0) {
      throw new TypeError("movekit: getDownloadUrls requires asset ids or exercises with assets");
    }

    const deliveries = [];
    let lastMeta = null;
    for (let i = 0; i < assetIds.length; i += DELIVERY_BATCH_LIMIT) {
      const batch = assetIds.slice(i, i + DELIVERY_BATCH_LIMIT);
      const res = await this.createDeliveries(batch, reqOptions);
      deliveries.push(...(res.data ?? []));
      lastMeta = res.meta ?? lastMeta;
    }
    return { data: deliveries, meta: lastMeta };
  }

  /**
   * Download a delivered media file from its signed URL without sending the API key,
   * verifying exact byte length and SHA-256 checksum.
   * @param {{ url: string, bytes?: number, sha256?: string, assetId?: string }} delivery
   * @param {{ verifyHash?: boolean, signal?: AbortSignal }} [reqOptions]
   * @returns {Promise<Uint8Array>}
   */
  async downloadDelivery(delivery, reqOptions = {}) {
    if (!delivery || typeof delivery.url !== "string" || !delivery.url) {
      throw new TypeError("movekit: downloadDelivery requires a delivery object with a url");
    }
    const verifyHash = reqOptions.verifyHash !== false;
    const response = await this._fetch(delivery.url, {
      method: "GET",
      headers: { "User-Agent": this.userAgent },
      redirect: "error",
      signal: reqOptions.signal,
    });
    if (!response.ok) {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const retryAfter = parseRetryAfterSeconds(response.headers.get("retry-after"));
      throw new MoveKitError(buildErrorMessage(response.status, payload, retryAfter), {
        status: response.status,
        code: payload?.error?.code ?? `http_${response.status}`,
        requestId: payload?.error?.requestId ?? response.headers.get("x-request-id"),
        retryable: payload?.error?.retryable ?? RETRYABLE_STATUSES.has(response.status),
        nextAction: payload?.error?.nextAction ?? null,
        retryAfter,
      });
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (typeof delivery.bytes === "number" && bytes.byteLength !== delivery.bytes) {
      throw new MoveKitError(
        `Downloaded size mismatch for ${delivery.assetId ?? "asset"}: expected ${delivery.bytes} bytes, got ${bytes.byteLength}`,
        { status: 0, code: "size_mismatch", retryable: true, assetId: delivery.assetId ?? null },
      );
    }
    if (verifyHash && typeof delivery.sha256 === "string" && delivery.sha256) {
      const actualHash = await sha256Hex(bytes);
      if (actualHash !== delivery.sha256.toLowerCase()) {
        throw new MoveKitError(
          `SHA-256 verification failed for ${delivery.assetId ?? "asset"}: expected ${delivery.sha256}, got ${actualHash}`,
          { status: 0, code: "checksum_mismatch", retryable: true, assetId: delivery.assetId ?? null },
        );
      }
    }
    return bytes;
  }

  /**
   * List Hosted streaming clip URLs for a MoveKit Hosted subscriber (GET /v1/embeds).
   * Requires MOVEKIT_API_KEY and an active MoveKit Hosted add-on.
   * Pass `include: "metadata"` to include muscles, equipment, instructions, and descriptions in one pass.
   * @param {{ limit?: number, cursor?: string, updatedSince?: string, ids?: string | string[], include?: "metadata" }} [params]
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async listEmbeds(params = {}, reqOptions = {}) {
    const query = new URLSearchParams();
    if (params.limit !== undefined && params.limit !== null) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", String(params.cursor));
    if (params.updatedSince) query.set("updatedSince", String(params.updatedSince));
    if (Array.isArray(params.ids) && params.ids.length > 0) {
      query.set("ids", params.ids.join(","));
    } else if (typeof params.ids === "string" && params.ids.trim()) {
      query.set("ids", params.ids.trim());
    }
    if (params.include) query.set("include", String(params.include));
    const qs = query.toString();
    return this._requestJson(`${this.baseUrl}/embeds${qs ? `?${qs}` : ""}`, { signal: reqOptions.signal });
  }

  /**
   * Async generator walking every page of GET /v1/embeds.
   * @param {{ limit?: number, cursor?: string, updatedSince?: string, ids?: string | string[], include?: "metadata" }} [params]
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async *iterateEmbeds(params = {}, reqOptions = {}) {
    let cursor = params.cursor;
    while (true) {
      const response = await this.listEmbeds({ ...params, cursor }, reqOptions);
      for (const item of response.data ?? []) {
        yield item;
      }
      if (!response.page?.hasMore || !response.page?.nextCursor) {
        break;
      }
      cursor = response.page.nextCursor;
    }
  }

  /**
   * Fetch the full public CC BY 4.0 MoveKit catalogue metadata (no API key required).
   * @param {{ refresh?: boolean, signal?: AbortSignal }} [reqOptions]
   */
  async fetchCatalog(reqOptions = {}) {
    if (this._catalogCache && !reqOptions.refresh) {
      return this._catalogCache;
    }
    const url = `${this.siteUrl}/catalog.json`;
    const data = await this._requestJson(url, { auth: false, signal: reqOptions.signal });
    this._catalogCache = data;
    return data;
  }

  /**
   * Fetch the live MoveKit OpenAPI 3.1.2 specification (no API key required).
   * @param {{ signal?: AbortSignal }} [reqOptions]
   */
  async getOpenApiSpec(reqOptions = {}) {
    return this._requestJson(`${this.baseUrl}/openapi.json`, { auth: false, signal: reqOptions.signal });
  }

  /**
   * Compare a list of exercise names against the full public MoveKit catalogue,
   * optionally annotating which matches are licensed on the current account (or sample).
   * @param {string[]} names
   * @param {{ includeOwnership?: boolean, refreshCatalog?: boolean, signal?: AbortSignal }} [options]
   */
  async checkCoverage(names, options = {}) {
    const includeOwnership = options.includeOwnership !== false;
    const [catalog, entitlements] = await Promise.all([
      this.fetchCatalog({ refresh: options.refreshCatalog, signal: options.signal }),
      includeOwnership
        ? this.getEntitlements({ signal: options.signal }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const ownedIds = entitlements?.data?.licensedExerciseIds
      ? new Set(entitlements.data.licensedExerciseIds)
      : null;
    return matchExerciseCoverage(names, catalog.exercises ?? [], ownedIds);
  }
}

/**
 * Create a MoveKit API client. Omit apiKey to run keyless against the 12-exercise sample
 * and full public catalogue.
 * @param {ConstructorParameters<typeof MoveKitClient>[0]} [options]
 * @returns {MoveKitClient}
 */
export function createMoveKitClient(options = {}) {
  return new MoveKitClient(options);
}

// Top-level convenience functions (each creates a lightweight client with optional overrides).
export function listExercises(params = {}, options = {}) {
  return createMoveKitClient(options).listExercises(params, options);
}

export function getExercise(idOrSlug, options = {}) {
  return createMoveKitClient(options).getExercise(idOrSlug, options);
}

export function getTaxonomies(options = {}) {
  return createMoveKitClient(options).getTaxonomies(options);
}

export function getEntitlements(options = {}) {
  return createMoveKitClient(options).getEntitlements(options);
}

export function getUsage(options = {}) {
  return createMoveKitClient(options).getUsage(options);
}

export function createDeliveries(assetIds, options = {}) {
  return createMoveKitClient(options).createDeliveries(assetIds, options);
}

export function getDownloadUrls(input, options = {}) {
  return createMoveKitClient(options).getDownloadUrls(input, options);
}

export function downloadDelivery(delivery, options = {}) {
  return createMoveKitClient(options).downloadDelivery(delivery, options);
}

export function listEmbeds(params = {}, options = {}) {
  return createMoveKitClient(options).listEmbeds(params, options);
}

export function fetchCatalog(options = {}) {
  return createMoveKitClient(options).fetchCatalog(options);
}

export function checkCoverage(names, options = {}) {
  return createMoveKitClient(options).checkCoverage(names, options);
}

export function getOpenApiSpec(options = {}) {
  return createMoveKitClient(options).getOpenApiSpec(options);
}
