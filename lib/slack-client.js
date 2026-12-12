/**
 * Slack API Client
 *
 * Handles all Slack API communication with:
 * - Automatic token refresh on auth failure
 * - User name caching with LRU + TTL
 * - Rate limiting
 * - Network error retry with exponential backoff
 * - Proactive token health checking
 *
 * Two credential kinds (lib/token-store.js): a browser session (token and
 * cookie, refreshed from Chrome when Slack rotates it) and an app token (a
 * token alone, from the person's own Slack app). An app token is never sent
 * with a cookie, never refreshed from Chrome, and never replaced by what Chrome
 * holds: when Slack stops accepting it the error says so and says what to do.
 */

import {
  loadTokens,
  invalidateWorkspaceValidation,
  refreshSessionTokens,
  getLastExtractionError,
  fixForExtractionCode,
  saveAutoHealTelemetry,
  credentialKind,
} from "./token-store.js";
import { clearConversationRefCache } from "./conversation-ref.js";
import { assertSlackUrl, SlackUrlRefused } from "./slack-file-url.js";
import { APP_AUTH_ERRORS, appTokenRejectedError, isRotatingAppToken, missingScopeError, parseScopes } from "./slack-app.js";
import { hasOAuthRefreshGrant, loadOAuthRefreshGrant, refreshRotatingAppToken } from "./oauth-refresh.js";

// ============ Configuration ============

const TOKEN_WARNING_AGE = 10 * 24 * 60 * 60 * 1000;   // 10 days
const TOKEN_CRITICAL_AGE = 13 * 24 * 60 * 60 * 1000;  // 13 days
const STUCK_THRESHOLD_MS = 24 * 60 * 60 * 1000;       // Escalate to 'stuck' after 24h of repeated auto-heal failures
const REFRESH_COOLDOWN = 60 * 60 * 1000;        // 1 hour between refresh attempts
const PROACTIVE_HEALTH_CHECK_DEBOUNCE_MS = 5 * 60 * 1000; // 5 minutes between background checks from slackAPI
const DEFAULT_FETCH_TIMEOUT_MS = 30_000;        // 30s timeout so hung sockets never leak pacer slots
const USER_CACHE_MAX_SIZE = 500;
const USER_CACHE_TTL = 60 * 60 * 1000;          // 1 hour

const RETRYABLE_NETWORK_ERRORS = [
  'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  'ECONNREFUSED', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT'
];

function isRetryableFetchError(networkError) {
  return (
    networkError?.name === 'TimeoutError' ||
    RETRYABLE_NETWORK_ERRORS.some(e =>
      networkError?.message?.includes(e) ||
      networkError?.code === e ||
      networkError?.cause?.code === e
    )
  );
}

// Slack API methods that require form-encoded params instead of JSON
const FORM_ENCODED_METHODS = new Set([
  "conversations.replies",
  "search.messages",
  "search.all",
  "search.files",
  "users.info",
  "conversations.info",
  "files.info",
  "files.getUploadURLExternal",
  "files.completeUploadExternal",
]);

let lastRefreshAttempt = 0;
let lastProactiveHealthCheck = 0;
let proactiveHealthCheckInFlight = null;

/** Test seam: reset the proactive checkTokenHealth debounce timer. */
export function _resetHealthCheckDebounceForTests() {
  lastProactiveHealthCheck = 0;
  proactiveHealthCheckInFlight = null;
}

/**
 * Debounced wrapper used on the slackAPI() hot path so bursts of API calls do
 * not re-read credentials / Keychain on every request. Direct callers
 * (handleTokenStatus, startup, 4h interval) call checkTokenHealth() directly.
 */
function scheduleProactiveHealthCheck(minIntervalMs = PROACTIVE_HEALTH_CHECK_DEBOUNCE_MS) {
  const now = Date.now();
  if (proactiveHealthCheckInFlight) return proactiveHealthCheckInFlight;
  if (minIntervalMs > 0 && now - lastProactiveHealthCheck < minIntervalMs) return null;
  lastProactiveHealthCheck = now;
  const run = checkTokenHealth({ error: () => {} })
    .catch(() => {})
    .finally(() => {
      if (proactiveHealthCheckInFlight === run) proactiveHealthCheckInFlight = null;
    });
  proactiveHealthCheckInFlight = run;
  return run;
}

// ============ Conservative request pacing ============
// Slack's session-anomaly detection — most aggressively on Enterprise Grid —
// reacts to burst velocity, not only to the documented per-method rate limits.
// By default we space outbound request STARTS by a minimum interval and cap
// concurrent in-flight requests. Both are configurable; set the interval to 0
// to disable spacing entirely.

function readIntEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const REQUEST_PACING = Object.freeze({
  minIntervalMs: Math.max(0, readIntEnv("SLACK_MCP_MIN_REQUEST_INTERVAL_MS", 350)),
  maxConcurrency: Math.max(1, readIntEnv("SLACK_MCP_MAX_CONCURRENCY", 3)),
});

// An internal workspace OAuth app token (xoxp-) is governed by Slack's
// documented Tier 2-4 quotas (50-100+ req/min) rather than browser-session
// velocity checks, so it uses a tighter default interval and wider concurrency.
// Respects SLACK_MCP_MIN_REQUEST_INTERVAL_MS=0 in unit tests when the app-only
// override is not explicitly set.
export const APP_REQUEST_PACING = Object.freeze({
  minIntervalMs: Math.max(
    0,
    readIntEnv("SLACK_MCP_APP_MIN_REQUEST_INTERVAL_MS", Math.min(50, REQUEST_PACING.minIntervalMs)),
  ),
  maxConcurrency: Math.max(1, readIntEnv("SLACK_MCP_APP_MAX_CONCURRENCY", 5)),
});

/**
 * Build a request pacer: a scheduler that caps concurrency and spaces request
 * starts by a minimum interval. Injectable clock/sleep make it deterministically
 * testable. Returns a `schedule(fn)` that resolves with fn()'s result once a
 * slot is free and the interval has elapsed.
 */
export function createRequestPacer({
  minIntervalMs = 0,
  maxConcurrency = Infinity,
  sleepFn = sleep,
  now = () => Date.now(),
} = {}) {
  const cap = maxConcurrency > 0 ? maxConcurrency : Infinity;
  let active = 0;
  let lastStart = Number.NEGATIVE_INFINITY;
  const waiters = [];

  function acquire() {
    if (active < cap) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiters.push(resolve));
  }

  function release() {
    active -= 1;
    const next = waiters.shift();
    if (next) {
      active += 1;
      next();
    }
  }

  async function schedule(fn) {
    await acquire();
    try {
      if (minIntervalMs > 0) {
        // Gate on the ACTUAL previous start, re-checking after every sleep.
        // Reserving nominal wake times instead would bunch requests whenever
        // the event loop stalls longer than the interval (synchronous PBKDF2
        // during token extraction can do exactly that): several sleeps would
        // expire together and fire at once — the burst this exists to prevent.
        // The check and the claim below sit in one synchronous block, so two
        // callers waking in the same tick cannot both pass.
        for (;;) {
          const t = now();
          const earliest = lastStart + minIntervalMs;
          if (t >= earliest) {
            lastStart = t;
            break;
          }
          await sleepFn(earliest - t);
        }
      }
      return await fn();
    } finally {
      release();
    }
  }

  schedule.stats = () => ({ active, cap, minIntervalMs, queued: waiters.length });
  return schedule;
}

// Process-wide pacers applied to outbound Slack HTTP requests, selected by credential kind.
const requestPacer = createRequestPacer(REQUEST_PACING);
const appRequestPacer = createRequestPacer(APP_REQUEST_PACING);

// ============ LRU Cache with TTL ============

class LRUCache {
  constructor(maxSize = 500, ttlMs = 60 * 60 * 1000) {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
    this.cache = new Map();
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      this.cache.delete(key);
      return null;
    }
    // Move to end (most recently used)
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    // Delete if exists (to update position)
    this.cache.delete(key);
    // Evict oldest if at capacity
    if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      this.cache.delete(firstKey);
    }
    this.cache.set(key, {
      value,
      expiry: Date.now() + this.ttlMs
    });
  }

  has(key) {
    return this.get(key) !== null;
  }

  get size() { return this.cache.size; }

  clear() { this.cache.clear(); }

  stats() {
    return { size: this.cache.size, maxSize: this.maxSize, ttlMs: this.ttlMs };
  }
}

// User cache with LRU + TTL
const userCache = new LRUCache(USER_CACHE_MAX_SIZE, USER_CACHE_TTL);
const userLookups = new Map();

// ============ Token Health ============

/**
 * Check token health and attempt proactive refresh if needed
 */
export async function checkTokenHealth(logger = console) {
  const silentLogger = { error: () => {}, warn: () => {}, log: () => {} };
  const creds = await loadTokens(false, silentLogger, { autoExtract: false });

  if (!creds) {
    return {
      healthy: false,
      reason: 'no_tokens',
      age_known: false,
      age_state: 'missing',
      message: 'No credentials found'
    };
  }

  const updatedAtMs = creds.updatedAt ? new Date(creds.updatedAt).getTime() : Number.NaN;
  const hasKnownAge = Number.isFinite(updatedAtMs);
  const tokenAge = hasKnownAge ? Date.now() - updatedAtMs : null;
  const ageHours = hasKnownAge
    ? Math.round(tokenAge / (60 * 60 * 1000) * 10) / 10
    : null;

  // An app token never refreshes from Chrome. A standard xoxp- token does not
  // expire; a rotating xoxe.xoxp- token refreshes via oauth.v2.access when a
  // refresh grant is configured.
  if (creds.kind === "app") {
    if (isRotatingAppToken(creds.token)) {
      let grant = loadOAuthRefreshGrant();
      let refreshed = false;
      const expiresMs = grant?.expiresAt ? new Date(grant.expiresAt).getTime() : Number.NaN;
      if (grant && Number.isFinite(expiresMs) && expiresMs - Date.now() <= 5 * 60 * 1000) {
        try {
          await refreshRotatingAppToken({ logger });
          clearIdentityCaches();
          grant = loadOAuthRefreshGrant();
          refreshed = true;
        } catch (refreshErr) {
          logger.error?.(`Proactive OAuth token rotation failed: ${refreshErr.message}`);
        }
      }
      return {
        healthy: true,
        kind: "app",
        rotating: true,
        refreshed,
        expires: true,
        refresh_configured: Boolean(grant),
        expires_at: grant?.expiresAt || null,
        age_hours: ageHours,
        age_known: hasKnownAge,
        age_state: "rotating_oauth",
        warning: !grant,
        critical: false,
        stuck: false,
        source: creds.source,
        updated_at: creds.updatedAt || null,
        last_auto_heal_attempt: null,
        last_auto_heal_error: null,
        stuck_since: null,
        message: grant
          ? "Rotating OAuth app token (xoxe.xoxp-): refreshes automatically via oauth.v2.access."
          : "Rotating OAuth app token (xoxe.xoxp-) without SLACK_MCP_REFRESH_TOKEN + SLACK_MCP_CLIENT_ID configured; will expire in 12 hours unless rotation credentials are provided.",
      };
    }

    return {
      healthy: true,
      kind: "app",
      expires: false,
      age_hours: ageHours,
      age_known: hasKnownAge,
      age_state: 'does_not_expire',
      warning: false,
      critical: false,
      stuck: false,
      source: creds.source,
      updated_at: creds.updatedAt || null,
      last_auto_heal_attempt: null,
      last_auto_heal_error: null,
      stuck_since: null,
      message: 'App token: it does not expire, so nothing is refreshed. slack_health_check asks Slack whether it still works.'
    };
  }

  // Read auto-heal telemetry (only populated when source is "file")
  let lastAutoHealAttempt = creds.lastAutoHealAttempt || null;
  let lastAutoHealError = creds.lastAutoHealError || null;
  let stuckSince = creds.stuckSince || null;

  // Attempt proactive refresh if token is getting old
  if (hasKnownAge && tokenAge > TOKEN_WARNING_AGE && Date.now() - lastRefreshAttempt > REFRESH_COOLDOWN) {
    lastRefreshAttempt = Date.now();
    const attemptAt = new Date().toISOString();
    logger.error?.(`Token is ${ageHours}h old, attempting proactive refresh...`);

    const { tokens: newTokens, persistError } = await refreshSessionTokens({
      onBeforeSave: clearIdentityCaches,
      onAfterSave: clearIdentityCaches,
    });
    if (newTokens) {
      const sourceLabel = newTokens.source === 'slack-desktop' ? 'Slack Desktop' : 'Chrome';
      if (persistError) {
        logger.error?.(`Refreshed tokens could not be persisted: ${persistError.message}`);
      }
      const persistErrorCode = persistError ? (persistError.code || 'token_persist_failed') : null;
      saveAutoHealTelemetry({ attemptAt, error: persistErrorCode });
      if (!persistError) {
        logger.error?.(`Proactively refreshed tokens from ${sourceLabel}`);
      }
      const persistStuckSince = persistError
        ? (lastAutoHealError === persistErrorCode ? stuckSince : attemptAt)
        : null;
      return {
        healthy: true,
        refreshed: true,
        persisted: !persistError,
        persist_error: persistErrorCode,
        age_hours: 0,
        age_known: true,
        age_state: 'fresh',
        source: newTokens.source === 'slack-desktop' ? 'slack-desktop-auto' : 'chrome-auto',
        last_auto_heal_attempt: attemptAt,
        last_auto_heal_error: persistErrorCode,
        stuck_since: persistStuckSince,
        message: persistError
          ? `Tokens refreshed in memory, but could not be persisted: ${persistError.message}`
          : 'Tokens refreshed successfully'
      };
    } else {
      const extractionError = getLastExtractionError();
      const errorCode = extractionError?.code || 'chrome_extraction_failed';
      saveAutoHealTelemetry({ attemptAt, error: errorCode });
      lastAutoHealAttempt = attemptAt;
      if (lastAutoHealError !== errorCode) {
        stuckSince = attemptAt;
      }
      lastAutoHealError = errorCode;
      logger.error?.(`Could not refresh session tokens: ${extractionError?.message || 'unknown error'}`);
    }
  }

  const stuckSinceMs = stuckSince ? new Date(stuckSince).getTime() : Number.NaN;
  const isStuck = Number.isFinite(stuckSinceMs)
    && (Date.now() - stuckSinceMs) > STUCK_THRESHOLD_MS
    && !!lastAutoHealError;

  return {
    healthy: !hasKnownAge || tokenAge < TOKEN_CRITICAL_AGE,
    age_hours: ageHours,
    age_known: hasKnownAge,
    age_state: isStuck
      ? 'stuck'
      : !hasKnownAge
        ? 'unknown'
        : tokenAge > TOKEN_CRITICAL_AGE
          ? 'critical'
          : tokenAge > TOKEN_WARNING_AGE
            ? 'warning'
            : 'healthy',
    warning: hasKnownAge && tokenAge > TOKEN_WARNING_AGE,
    critical: hasKnownAge && tokenAge > TOKEN_CRITICAL_AGE,
    stuck: isStuck,
    source: creds.source,
    updated_at: creds.updatedAt,
    last_auto_heal_attempt: lastAutoHealAttempt,
    last_auto_heal_error: lastAutoHealError,
    stuck_since: stuckSince,
    // The fix follows lastAutoHealError. This line used to hardcode the
    // AppleScript dev-flag instruction, so a run that failed with
    // extraction_failed_all_paths (no Slack cookie in any Chrome profile) was
    // told to change a Chrome setting for a path it never reached.
    message: isStuck
      ? `Auto-heal has been failing since ${stuckSince} (last error: ${lastAutoHealError}). ${fixForExtractionCode(lastAutoHealError)}`
      : !hasKnownAge
        ? 'Token age unknown (missing timestamp) - auth can still be valid'
        : tokenAge > TOKEN_CRITICAL_AGE
          ? 'Token may expire soon - open Slack in Chrome'
          : tokenAge > TOKEN_WARNING_AGE
            ? 'Token is getting old - will auto-refresh if Slack tab is open'
            : 'Token is healthy'
  };
}

/**
 * Forget everything keyed to the identity behind the old token.
 *
 * The user cache, the memoized workspace identity and the conversation-sharing
 * answers are all true only for the credential that produced them. A refresh
 * can land on a different workspace, and a stale `homeTeamId` or a stale
 * "this channel is not shared" is a fail-open: authors from outside would be
 * reported as colleagues. Called on every successful token refresh.
 */
export function clearIdentityCaches() {
  clearUserCache();
  clearWorkspaceIdentity();
  clearConversationCache();
  clearConversationRefCache();
  clearGrantedScopes();
  lastProactiveHealthCheck = 0;
}

/**
 * Make an authenticated Slack API call
 * Features: auth retry, rate limit handling, network error retry
 */
export async function slackAPI(method, params = {}, options = {}) {
  // `onResponse(response)` lets a caller read a header (auth.test's
  // x-oauth-scopes) without every call returning more than Slack's JSON.
  const {
    retryOnAuthFail = true,
    retryCount = 0,
    maxRetries = 3,
    logger = console,
    onResponse,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    sleepFn = sleep,
    pace,
  } = options;

  const creds = await loadTokens(false, logger);
  if (!creds) {
    throw Object.assign(new Error("No credentials available. Run npx -y @jtalk22/slack-mcp --setup or open Slack in Chrome."), { code: "missing_credentials" });
  }

  // Proactive token health check (debounced & non-blocking, only on first attempt)
  if (retryCount === 0) {
    scheduleProactiveHealthCheck();
  }

  // An app token (xoxp-) is sent form-encoded on every method. Slack reads a
  // JSON body only on the methods that document one; on the rest it drops the
  // arguments without an error. Seen on a live workspace on 30 November 2026:
  // `types` on users.conversations and conversations.list arrived as JSON and
  // 14 public channels came back, with no DM, group DM or private channel; the
  // same call as a form returned all 44. Every method accepts a form.
  const useForm = FORM_ENCODED_METHODS.has(method) || creds.kind === "app";

  let response;
  try {
    const headers = {
      "Authorization": `Bearer ${creds.token}`,
    };
    // A cookie goes with a browser session and with nothing else. An app token
    // is a complete credential, and Slack has no use for a cookie beside it.
    if (creds.cookie) headers["Cookie"] = `d=${creds.cookie}`;

    let body;
    if (useForm) {
      // URLSearchParams coerces non-primitives to "[object Object]",
      // so stringify any arrays/objects before encoding.
      const safeParams = {};
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) continue;
        safeParams[key] = (typeof value === "object")
          ? JSON.stringify(value)
          : String(value);
      }
      headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8";
      body = new URLSearchParams(safeParams).toString();
    } else {
      headers["Content-Type"] = "application/json; charset=utf-8";
      body = JSON.stringify(params);
    }

    // Route through the pacer: caps concurrency and spaces request starts.
    // Official OAuth app tokens use APP_REQUEST_PACING; sessions use REQUEST_PACING.
    // AbortSignal.timeout bounds hung sockets so the pacer's finally-block always
    // releases its concurrency slot.
    const activePacer = pace ?? (creds.kind === "app" ? appRequestPacer : requestPacer);
    response = await activePacer(() => fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers,
      body,
      ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    }));
  } catch (networkError) {
    // Retry on network errors with exponential backoff + jitter
    if (retryCount < maxRetries) {
      if (isRetryableFetchError(networkError) || networkError.message?.includes('fetch')) {
        const backoff = Math.min(1000 * Math.pow(2, retryCount), 10000);
        const jitter = Math.random() * 1000;
        logger.error?.(`Network error on ${method}: ${networkError.message}, retry ${retryCount + 1}/${maxRetries} in ${Math.round(backoff + jitter)}ms`);
        await sleepFn(backoff + jitter);
        return slackAPI(method, params, { ...options, retryCount: retryCount + 1 });
      }
    }
    throw networkError;
  }

  if (typeof onResponse === "function") onResponse(response);

  let data;
  try {
    data = await response.json();
  } catch (parseError) {
    throw new Error(`Slack API ${method} returned non-JSON (HTTP ${response.status}): ${parseError.message}`);
  }

  if (!data.ok) {
    // Handle rate limiting with exponential backoff
    if (data.error === "ratelimited" && retryCount < maxRetries) {
      const retryAfter = parseInt(response.headers.get("Retry-After") || "5", 10);
      const backoff = Math.min(retryAfter * 1000, 30000) * (retryCount + 1);
      const jitter = Math.random() * 1000;
      logger.error?.(`Rate limited on ${method}, waiting ${Math.round(backoff + jitter)}ms before retry ${retryCount + 1}/${maxRetries}`);
      await sleep(backoff + jitter);
      return slackAPI(method, params, { ...options, retryCount: retryCount + 1 });
    }

    // An app token never touches Chrome. When Slack OAuth token rotation is
    // configured (xoxe.xoxp- + xoxe- refresh token), rotate once via oauth.v2.access.
    if (creds.kind === "app") {
      if (
        (data.error === "token_expired" || data.error === "invalid_auth") &&
        retryOnAuthFail &&
        hasOAuthRefreshGrant()
      ) {
        const rotated = await refreshRotatingAppToken({ logger });
        if (rotated) {
          clearIdentityCaches();
          return slackAPI(method, params, { ...options, retryOnAuthFail: false });
        }
      }
      if (APP_AUTH_ERRORS.has(data.error)) throw appTokenRejectedError(data.error);
      if (data.error === "missing_scope") {
        throw missingScopeError({ method, needed: data.needed, provided: data.provided });
      }
    }

    // Handle auth errors with auto-retry (extraction + save serialized inside one mutex)
    if ((data.error === "invalid_auth" || data.error === "token_expired") && retryOnAuthFail) {
      invalidateWorkspaceValidation();
      logger.error?.("Token expired, attempting Chrome / Slack Desktop auto-extraction...");
      const attemptAt = new Date().toISOString();
      const { tokens: refreshedTokens, persistError } = await refreshSessionTokens({
        onBeforeSave: clearIdentityCaches,
        onAfterSave: clearIdentityCaches,
      });
      if (refreshedTokens) {
        if (persistError) {
          logger.error?.(`Refreshed tokens could not be persisted (${persistError.message}) — retrying with in-memory tokens.`);
        }
        saveAutoHealTelemetry({ attemptAt, error: persistError ? (persistError.code || 'token_persist_failed') : null });
        // Retry the request
        return slackAPI(method, params, { ...options, retryOnAuthFail: false });
      }
      const extractionError = getLastExtractionError() || {
        code: 'chrome_extraction_failed',
        message: 'Auto-heal attempted but no structured error surfaced.',
        detail: null
      };
      saveAutoHealTelemetry({ attemptAt, error: extractionError.code });
      const err = new Error(
        `Slack auth failed (${data.error}) and auto-heal could not refresh tokens: ${extractionError.message}`
      );
      err.code = 'token_auth_failed';
      err.slack_error = data.error;
      err.extraction_error = extractionError;
      // One instruction, chosen by the code that actually failed, instead of a
      // three-way list whose first two options only exist in a git checkout.
      err.next_action = fixForExtractionCode(extractionError.code);
      throw err;
    }
    throw new Error(data.error || "Slack API error");
  }

  return data;
}

// ============ Private file fetches ============

const MAX_FILE_REDIRECTS = 3;
const DEFAULT_FILE_FETCH_BYTES = 5 * 1024 * 1024;

/**
 * Read at most `maxBytes` of a response body. Stops reading, and says so, as
 * soon as the body is larger; the rest is never downloaded.
 */
async function readBodyCapped(response, maxBytes) {
  const declared = Number.parseInt(response.headers.get("content-length") || "", 10);
  const declaredBytes = Number.isFinite(declared) ? declared : null;
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();

  if (!response.body || typeof response.body.getReader !== "function") {
    const whole = Buffer.from(await response.arrayBuffer());
    const capped = whole.length > maxBytes;
    return { buffer: capped ? whole.subarray(0, maxBytes) : whole, capped, declaredBytes, contentType };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let capped = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    if (total + chunk.length > maxBytes) {
      chunks.push(chunk.subarray(0, maxBytes - total));
      total = maxBytes;
      capped = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { buffer: Buffer.concat(chunks, total), capped, declaredBytes, contentType };
}

/**
 * Fetch a private Slack file URL with the session token and cookie.
 *
 * The credentials go to Slack and nowhere else. The URL is parsed and its host
 * checked (lib/slack-file-url.js) BEFORE the credentials are read, redirects are
 * followed by hand and every hop is checked the same way, and a response that
 * reports a different final URL is refused. A refusal throws SlackUrlRefused
 * (code `file_url_refused`).
 *
 * Reads at most `maxBytes` and reports whether it stopped early. A 401 or 403
 * is marked `not_authed` so the server-layer lifeboat recognises dead tokens.
 *
 * @param {string} url
 * @param {object} [options]
 * @param {number} [options.maxBytes=5242880]
 * @param {typeof fetch} [options.fetchImpl]    test seam
 * @param {() => ({token: string, cookie: string}|null)} [options.getCredentials] test seam
 * @param {(fn: () => Promise<any>) => Promise<any>} [options.pace] test seam; defaults to the process pacer
 * @param {(ms: number) => Promise<void>} [options.sleepFn] test seam
 * @param {number} [options.maxRetries=2]
 * @returns {Promise<{buffer: Buffer, capped: boolean, declaredBytes: number|null, contentType: string, finalUrl: string}>}
 */
export async function authedFetchBytes(url, options = {}) {
  const {
    maxBytes = DEFAULT_FILE_FETCH_BYTES,
    fetchImpl = fetch,
    getCredentials,
    refreshCredentials,
    retryOnAuthFail,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    pace,
    sleepFn = sleep,
    maxRetries = 2,
    logger = console,
  } = options;

  const usingDefaultCredentials = typeof getCredentials !== "function";
  const effectiveGetCredentials = usingDefaultCredentials ? () => loadTokens(false, logger) : getCredentials;
  const effectiveRetryOnAuthFail = retryOnAuthFail ?? (usingDefaultCredentials || typeof refreshCredentials === "function");

  let current = assertSlackUrl(url);
  let creds = await effectiveGetCredentials();
  if (!creds) {
    throw Object.assign(new Error("No credentials available. Run npx -y @jtalk22/slack-mcp --setup or open Slack in Chrome."), { code: "missing_credentials" });
  }
  let activePacer = pace ?? (creds.kind === "app" ? appRequestPacer : requestPacer);
  let authRefreshed = false;

  async function tryRefreshAfter401() {
    if (typeof refreshCredentials === "function") {
      return await refreshCredentials(creds);
    }
    if (creds.kind === "app") {
      if (!hasOAuthRefreshGrant()) return null;
      const rotated = await refreshRotatingAppToken({ fetchImpl, logger });
      if (!rotated) return null;
      clearIdentityCaches();
      return (await effectiveGetCredentials()) || { token: rotated.accessToken, cookie: null, kind: "app" };
    }
    invalidateWorkspaceValidation();
    const attemptAt = new Date().toISOString();
    const { tokens: refreshedTokens, persistError } = await refreshSessionTokens({
      onBeforeSave: clearIdentityCaches,
      onAfterSave: clearIdentityCaches,
    });
    if (!refreshedTokens) {
      const extractionError = getLastExtractionError();
      saveAutoHealTelemetry({ attemptAt, error: extractionError?.code || "chrome_extraction_failed" });
      return null;
    }
    saveAutoHealTelemetry({ attemptAt, error: persistError ? (persistError.code || "token_persist_failed") : null });
    return { token: refreshedTokens.token, cookie: refreshedTokens.cookie, kind: "session" };
  }

  for (let hop = 0; ; hop += 1) {
    let response;
    for (let attempt = 0; ; attempt += 1) {
      try {
        response = await activePacer(() => fetchImpl(current.href, {
          headers: {
            "Authorization": `Bearer ${creds.token}`,
            // A browser session only; an app token is sent without a cookie.
            ...(creds.cookie ? { "Cookie": `d=${creds.cookie}` } : {}),
          },
          redirect: "manual",
          ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
        }));
        break;
      } catch (networkError) {
        if (!isRetryableFetchError(networkError) || attempt >= maxRetries) throw networkError;
        await sleepFn(Math.min(1000 * 2 ** attempt, 10000) + Math.random() * 500);
      }
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel?.().catch(() => {});
      const location = response.headers.get("location");
      if (!location) throw new Error(`File fetch got HTTP ${response.status} with no Location header.`);
      if (hop >= MAX_FILE_REDIRECTS) throw new Error(`File fetch followed more than ${MAX_FILE_REDIRECTS} redirects.`);
      let target;
      try {
        target = new URL(location, current).href;
      } catch {
        throw new SlackUrlRefused("Refused a redirect whose target could not be parsed.", { reason: "unparseable" });
      }
      try {
        current = assertSlackUrl(target);
      } catch (refused) {
        refused.message = `Refused a redirect: ${refused.message}`;
        throw refused;
      }
      continue;
    }

    // A fetch that followed a redirect on its own reports the URL it ended on.
    if (response.url) assertSlackUrl(response.url);

    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      if (response.status === 401 && effectiveRetryOnAuthFail && !authRefreshed) {
        authRefreshed = true;
        const refreshed = await tryRefreshAfter401();
        if (refreshed?.token) {
          creds = refreshed;
          activePacer = pace ?? (creds.kind === "app" ? appRequestPacer : requestPacer);
          current = assertSlackUrl(url);
          hop = -1;
          continue;
        }
      }
      if (creds.kind === "app") {
        // A 401 is a token Slack does not accept. A 403 can be that, or a token
        // without files:read, or a file this person cannot see; it is not
        // reported as a dead token.
        if (response.status === 401) throw appTokenRejectedError("not_authed");
        if (response.status === 403) {
          const refused = new Error(
            `Slack refused the file download (HTTP 403) for ${current.hostname}. The app token may lack the files:read scope, or this file is not visible to you.`
          );
          refused.code = "file_access_refused";
          refused.http_status = 403;
          refused.next_action = "Check that the app has files:read under User Token Scopes, and that you can open the file in Slack.";
          throw refused;
        }
      }
      const err = new Error(`File fetch failed (HTTP ${response.status}) for ${current.hostname}`);
      err.status = response.status;
      err.http_status = response.status;
      if (response.status === 401 || response.status === 403) err.slack_error = "not_authed";
      throw err;
    }

    const body = await readBodyCapped(response, maxBytes);
    return { ...body, finalUrl: current.href };
  }
}

/**
 * Resolve user ID to real name (with LRU caching)
 */
export async function resolveUser(userId, options = {}) {
  if (!userId) return "unknown";

  const cached = userCache.get(userId);
  if (cached) return cached;

  const pending = userLookups.get(userId);
  if (pending) return pending;

  // A history page resolves many authors concurrently. Share the first lookup
  // until it fills the cache instead of queueing one Slack call per message.
  const lookup = (async () => {
    let name;
    try {
      const result = await slackAPI("users.info", { user: userId }, options);
      name = result.user?.real_name || result.user?.name || userId;
    } catch {
      name = userId;
    }
    // clearUserCache may have invalidated this request while it was in flight.
    if (userLookups.get(userId) === lookup) userCache.set(userId, name);
    return name;
  })();
  userLookups.set(userId, lookup);
  try {
    return await lookup;
  } finally {
    if (userLookups.get(userId) === lookup) userLookups.delete(userId);
  }
}

/**
 * Clear the user cache
 */
export function clearUserCache() {
  userCache.clear();
  userLookups.clear();
}

/**
 * Get user cache stats
 */
export function getUserCacheStats() {
  return userCache.stats();
}

// The home workspace id and the signed-in user id, needed to tell an author
// inside this workspace from a Slack Connect author. Both come from one
// auth.test and never change for the life of a token, so the call is shared the
// same way user lookups are and then memoized.
let workspaceIdentity = null;
let workspaceIdentityLookup = null;

/**
 * Resolve the home team id and own user id (one auth.test, then cached).
 *
 * Never throws: provenance classification must not be able to fail a read. On
 * error it returns empty ids, which the classifier treats as "cannot place this
 * author inside the workspace" and reports untrusted.
 *
 * @returns {Promise<{homeTeamId: string|null, selfUserId: string|null, workspaceUrl: string|null}>}
 */
export async function getWorkspaceIdentity() {
  if (workspaceIdentity) return workspaceIdentity;
  if (workspaceIdentityLookup) return workspaceIdentityLookup;

  const lookup = (async () => {
    let identity = { homeTeamId: null, selfUserId: null, workspaceUrl: null };
    try {
      const result = await slackAPI("auth.test", {}, { retryOnAuthFail: false });
      identity = { homeTeamId: result.team_id || null, selfUserId: result.user_id || null, workspaceUrl: result.url || null };
      // Only memoize a real answer; a failed probe must be retried next read.
      if (workspaceIdentityLookup === lookup) workspaceIdentity = identity;
    } catch {
      // Leave workspaceIdentity unset so the next call retries.
    }
    return identity;
  })();
  workspaceIdentityLookup = lookup;
  try {
    return await lookup;
  } finally {
    if (workspaceIdentityLookup === lookup) workspaceIdentityLookup = null;
  }
}

// ============ Credential kind and granted scopes ============

/** True when the stored or configured credential is an app token. Never throws. */
export function isAppMode() {
  try {
    return credentialKind() === "app";
  } catch {
    // An unreadable credential store fails the call itself with its own error.
    return false;
  }
}

const SCOPES_CACHE_TTL_MS = 10 * 60 * 1000;
let grantedScopesCache = null;

// Keyed by the active token in process memory so scopes learned for one
// credential are never reported for another (the wizard can store a different
// app's token while a server is running).
async function currentToken() {
  return (await loadTokens(false, { error: () => {} }, { autoExtract: false }))?.token ?? null;
}

/** Forget the granted scopes (call after a token change). */
export function clearGrantedScopes() {
  grantedScopesCache = null;
}

/**
 * auth.test, with the scopes Slack reports for an OAuth token in the
 * `x-oauth-scopes` header. The scopes are remembered for the current token.
 *
 * `scopes` is null when Slack sent no such header; nothing is inferred then.
 *
 * @returns {Promise<{ result: object, scopes: string[]|null }>}
 */
export async function authTestWithScopes(api = slackAPI) {
  let header = null;
  const result = await api("auth.test", {}, {
    retryOnAuthFail: false,
    onResponse: (response) => { header = response?.headers?.get?.("x-oauth-scopes") ?? null; },
  });
  const scopes = parseScopes(header);
  const token = await currentToken();
  if (token && scopes) grantedScopesCache = { token, scopes, at: Date.now() };
  return { result, scopes };
}

/**
 * The scopes the current token was granted: from memory when auth.test already
 * answered for this token in the last ten minutes, otherwise one auth.test.
 *
 * @returns {Promise<string[]|null>}
 */
export async function getGrantedScopes({ api = slackAPI } = {}) {
  const token = await currentToken();
  if (
    grantedScopesCache &&
    token &&
    grantedScopesCache.token === token &&
    Date.now() - grantedScopesCache.at < SCOPES_CACHE_TTL_MS
  ) {
    return grantedScopesCache.scopes;
  }
  return (await authTestWithScopes(api)).scopes;
}

// Whether a conversation can contain an author from outside this workspace.
// Cached per channel for the life of the user cache, because it changes about
// as often as a channel is created and every message in a read asks the same
// question.
const sharedConversationCache = new LRUCache(USER_CACHE_MAX_SIZE, USER_CACHE_TTL);

/**
 * True when a conversation is shared with another workspace, false when it is
 * not, null when it could not be determined.
 *
 * The null matters. Slack omits `team` from a message whose author is in the
 * reading workspace, so without this a channel of ordinary colleagues reads as
 * entirely unplaceable. Knowing the conversation cannot contain an outsider is
 * what lets those authors be called internal instead of unknown — and when the
 * answer is null, the classifier keeps failing closed.
 */
export async function isConversationExternallyShared(channelId, options = {}) {
  if (!channelId) return null;
  const cached = sharedConversationCache.get(channelId);
  if (cached !== null) return cached.value;

  try {
    const result = await slackAPI("conversations.info", { channel: channelId }, { retryOnAuthFail: false, ...options });
    const c = result.channel || {};
    const shared = !!(c.is_ext_shared || c.is_shared || (c.shared_team_ids || []).length > 1 || (c.connected_team_ids || []).length > 0);
    sharedConversationCache.set(channelId, { value: shared });
    return shared;
  } catch {
    // Not cached: a failed probe must be retried, never remembered as an answer.
    return null;
  }
}

/** Forget what is known about conversation sharing (call after a token change). */
export function clearConversationCache() {
  sharedConversationCache.clear();
}

/**
 * Forget the cached workspace identity (call after a token change).
 */
export function clearWorkspaceIdentity() {
  workspaceIdentity = null;
  workspaceIdentityLookup = null;
}

/**
 * Format a Slack timestamp to ISO string
 */
export function formatTimestamp(ts) {
  const parsed = parseFloat(ts);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed * 1000).toISOString();
}

/**
 * Convert ISO date to Slack timestamp
 */
export function toSlackTimestamp(isoDate) {
  return (new Date(isoDate).getTime() / 1000).toString();
}

/**
 * Sleep for rate limiting
 */
export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
