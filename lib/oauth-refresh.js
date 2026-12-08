/**
 * Rotating OAuth User Token Refresh (`xoxe.xoxp-` + `xoxe-1-` via `oauth.v2.access`).
 *
 * Workspaces whose admins enforce Slack OAuth token rotation issue 12-hour
 * `xoxe.xoxp-...` user access tokens paired with single-use `xoxe-1-...`
 * refresh tokens. Redeeming a refresh token revokes it immediately and returns
 * both a new `access_token` and a new `refresh_token`.
 *
 * Guarantees:
 *   1. Single-flight mutex: concurrent 401/token_expired callers share one
 *      `oauth.v2.access` call so a single-use refresh token is never spent twice.
 *   2. Storage-mode parity: in `keychain-only` mode, refresh material lives
 *      exclusively in the macOS Keychain (never touching disk); in `file`/`auto`
 *      modes it writes atomically (`0o600`) to `~/.slack-mcp-oauth[-profile].json`.
 *   3. Environment override rotation: when credentials originate from
 *      `SLACK_MCP_REFRESH_TOKEN` + `SLACK_MCP_CLIENT_ID`, the rotated single-use
 *      refresh token and new `xoxe.xoxp-` access token are retained in-process
 *      so subsequent 12-hour rotations use the newest token rather than the
 *      initial environment string.
 */

import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { atomicWriteSync } from "./atomic-write.js";
import { isAppToken, SETUP_APP_COMMAND } from "./slack-app.js";
import {
  ACTIVE_PROFILE,
  getStorageMode,
  getFromKeychain,
  saveToKeychain,
  deleteFromKeychain,
  saveTokens,
  invalidateWorkspaceValidation,
} from "./token-store.js";

const PROFILE_SUFFIX = ACTIVE_PROFILE ? `-${ACTIVE_PROFILE}` : "";
export const OAUTH_GRANT_FILE = join(homedir(), `.slack-mcp-oauth${PROFILE_SUFFIX}.json`);

const KC_REFRESH = "oauth_refresh_token";
const KC_CLIENT_ID = "oauth_client_id";
const KC_CLIENT_SECRET = "oauth_client_secret";
const KC_EXPIRES_AT = "oauth_expires_at";

let inMemoryGrant = null;
let refreshInFlight = null;

export function _resetOAuthRefreshForTests() {
  inMemoryGrant = null;
  refreshInFlight = null;
}

export function isRefreshToken(value) {
  return typeof value === "string" && /^xoxe-/.test(value.trim());
}

function envGrant(env = process.env) {
  const refreshToken = (env.SLACK_MCP_REFRESH_TOKEN || env.SLACK_REFRESH_TOKEN || "").trim();
  const clientId = (env.SLACK_MCP_CLIENT_ID || env.SLACK_CLIENT_ID || "").trim();
  const clientSecret = (env.SLACK_MCP_CLIENT_SECRET || env.SLACK_CLIENT_SECRET || "").trim() || null;
  if (!refreshToken || !clientId) return null;
  return {
    refreshToken,
    clientId,
    clientSecret,
    expiresAt: null,
    source: "environment",
  };
}

function fileGrant() {
  if (!existsSync(OAUTH_GRANT_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(OAUTH_GRANT_FILE, "utf-8"));
    if (!raw?.refresh_token || !raw?.client_id) return null;
    return {
      refreshToken: String(raw.refresh_token).trim(),
      clientId: String(raw.client_id).trim(),
      clientSecret: raw.client_secret ? String(raw.client_secret).trim() : null,
      expiresAt: raw.expires_at || null,
      source: "file",
    };
  } catch {
    return null;
  }
}

function keychainGrant() {
  const refreshToken = getFromKeychain(KC_REFRESH);
  const clientId = getFromKeychain(KC_CLIENT_ID);
  if (!refreshToken || !clientId) return null;
  const clientSecret = getFromKeychain(KC_CLIENT_SECRET) || null;
  const expiresAt = getFromKeychain(KC_EXPIRES_AT) || null;
  return {
    refreshToken: refreshToken.trim(),
    clientId: clientId.trim(),
    clientSecret: clientSecret ? clientSecret.trim() : null,
    expiresAt,
    source: "keychain",
  };
}

/** Read the active OAuth refresh grant (in-memory rotated state wins over initial env/disk). */
export function loadOAuthRefreshGrant() {
  if (inMemoryGrant) return inMemoryGrant;
  const fromEnv = envGrant();
  if (fromEnv) return fromEnv;

  const mode = getStorageMode();
  if (mode === "keychain-only") {
    return keychainGrant();
  }
  const fromFile = fileGrant();
  if (fromFile) return fromFile;
  if (mode === "auto") return keychainGrant();
  return null;
}

export function hasOAuthRefreshGrant() {
  return Boolean(loadOAuthRefreshGrant());
}

/** Persist an OAuth refresh grant according to the active storage mode. */
export function saveOAuthRefreshGrant({ refreshToken, clientId, clientSecret = null, expiresAt = null }) {
  const cleanRefresh = String(refreshToken || "").trim();
  const cleanClientId = String(clientId || "").trim();
  const cleanSecret = clientSecret ? String(clientSecret).trim() : null;

  if (!isRefreshToken(cleanRefresh) || !cleanClientId) {
    const err = new Error("A rotating OAuth grant requires an xoxe- refresh token and the app's client_id.");
    err.code = "invalid_oauth_grant";
    throw err;
  }

  const mode = getStorageMode();
  if (mode === "keychain-only") {
    const okRefresh = saveToKeychain(KC_REFRESH, cleanRefresh);
    const okClient = saveToKeychain(KC_CLIENT_ID, cleanClientId);
    if (cleanSecret) saveToKeychain(KC_CLIENT_SECRET, cleanSecret);
    else deleteFromKeychain(KC_CLIENT_SECRET);
    if (expiresAt) saveToKeychain(KC_EXPIRES_AT, expiresAt);
    else deleteFromKeychain(KC_EXPIRES_AT);

    if (!okRefresh || !okClient || getFromKeychain(KC_REFRESH) !== cleanRefresh) {
      const err = new Error("Could not persist rotating OAuth grant to the macOS Keychain.");
      err.code = "keychain_write_failed";
      throw err;
    }
    try {
      if (existsSync(OAUTH_GRANT_FILE)) unlinkSync(OAUTH_GRANT_FILE);
    } catch {}
    inMemoryGrant = { refreshToken: cleanRefresh, clientId: cleanClientId, clientSecret: cleanSecret, expiresAt, source: "keychain" };
    return;
  }

  const payload = {
    refresh_token: cleanRefresh,
    client_id: cleanClientId,
    ...(cleanSecret ? { client_secret: cleanSecret } : {}),
    ...(expiresAt ? { expires_at: expiresAt } : {}),
    updated_at: new Date().toISOString(),
  };
  atomicWriteSync(OAUTH_GRANT_FILE, JSON.stringify(payload, null, 2));
  if (mode === "auto") {
    saveToKeychain(KC_REFRESH, cleanRefresh);
    saveToKeychain(KC_CLIENT_ID, cleanClientId);
    if (cleanSecret) saveToKeychain(KC_CLIENT_SECRET, cleanSecret);
    else deleteFromKeychain(KC_CLIENT_SECRET);
    if (expiresAt) saveToKeychain(KC_EXPIRES_AT, expiresAt);
  }
  inMemoryGrant = { refreshToken: cleanRefresh, clientId: cleanClientId, clientSecret: cleanSecret, expiresAt, source: "file" };
}

export function clearOAuthRefreshGrant() {
  inMemoryGrant = null;
  try {
    if (existsSync(OAUTH_GRANT_FILE)) unlinkSync(OAUTH_GRANT_FILE);
  } catch {}
  deleteFromKeychain(KC_REFRESH);
  deleteFromKeychain(KC_CLIENT_ID);
  deleteFromKeychain(KC_CLIENT_SECRET);
  deleteFromKeychain(KC_EXPIRES_AT);
}

function buildRefreshFailure(slackError) {
  const err = new Error(
    `Slack OAuth token rotation failed (${slackError}). The single-use refresh token may have expired or been redeemed elsewhere.`
  );
  err.code = "oauth_refresh_failed";
  err.slack_error = slackError;
  err.next_action = `Reinstall or re-authorize your Slack app and run \`${SETUP_APP_COMMAND}\` (or update SLACK_MCP_REFRESH_TOKEN).`;
  return err;
}

async function performRefresh({ fetchImpl = fetch, logger = console } = {}) {
  const grant = loadOAuthRefreshGrant();
  if (!grant) return null;

  const oauthUrl = process.env.SLACK_MCP_OAUTH_URL || "https://slack.com/api/oauth.v2.access";
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: grant.refreshToken,
    client_id: grant.clientId,
    ...(grant.clientSecret ? { client_secret: grant.clientSecret } : {}),
  });

  let response;
  try {
    response = await fetchImpl(oauthUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (networkErr) {
    throw buildRefreshFailure(networkErr?.message || "network_error");
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw buildRefreshFailure(`http_${response.status}`);
  }

  if (!response.ok || !data?.ok) {
    throw buildRefreshFailure(data?.error || `http_${response.status}`);
  }

  const userBlock = data?.authed_user?.access_token ? data.authed_user : data;
  const accessToken = userBlock?.access_token;
  if (!isAppToken(accessToken)) {
    const err = new Error(
      "Slack oauth.v2.access returned a non-user token (expected xoxp- or xoxe.xoxp-). Use a user-token refresh grant rather than a bot token."
    );
    err.code = "oauth_refresh_failed";
    err.slack_error = "invalid_token_type";
    err.next_action = `Provide a user OAuth refresh token from your Slack app via \`${SETUP_APP_COMMAND}\`.`;
    throw err;
  }

  const nextRefreshToken = (userBlock?.refresh_token || data?.refresh_token || grant.refreshToken).trim();
  const expiresInSec = Number(userBlock?.expires_in ?? data?.expires_in);
  const expiresAt = Number.isFinite(expiresInSec) && expiresInSec > 0
    ? new Date(Date.now() + expiresInSec * 1000).toISOString()
    : null;

  // Update in-memory grant FIRST so the single-use refresh token is never
  // replayed even if disk/Keychain persistence fails or credentials came from env.
  inMemoryGrant = {
    refreshToken: nextRefreshToken,
    clientId: grant.clientId,
    clientSecret: grant.clientSecret,
    expiresAt,
    source: grant.source,
  };

  // If the access token came from environment variables, update the active env
  // slot in-process so loadTokens() serves the fresh access token immediately.
  if (isAppToken(process.env.SLACK_TOKEN)) {
    process.env.SLACK_TOKEN = accessToken;
  } else if (isAppToken(process.env.SLACK_MCP_XOXP_TOKEN)) {
    process.env.SLACK_MCP_XOXP_TOKEN = accessToken;
  }
  if (process.env.SLACK_MCP_REFRESH_TOKEN) process.env.SLACK_MCP_REFRESH_TOKEN = nextRefreshToken;
  if (process.env.SLACK_REFRESH_TOKEN) process.env.SLACK_REFRESH_TOKEN = nextRefreshToken;

  invalidateWorkspaceValidation();

  if (grant.source !== "environment") {
    try {
      saveOAuthRefreshGrant({
        refreshToken: nextRefreshToken,
        clientId: grant.clientId,
        clientSecret: grant.clientSecret,
        expiresAt,
      });
      await saveTokens(accessToken, null);
    } catch (persistErr) {
      logger.error?.(`Rotated OAuth token active in memory, but persistence failed: ${persistErr.message}`);
    }
  }

  return {
    accessToken,
    refreshToken: nextRefreshToken,
    expiresAt,
  };
}

/** Single-flight OAuth token rotation. Concurrent callers share one redemption. */
export async function refreshRotatingAppToken(options = {}) {
  if (!hasOAuthRefreshGrant()) return null;
  if (!refreshInFlight) {
    refreshInFlight = performRefresh(options).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}
