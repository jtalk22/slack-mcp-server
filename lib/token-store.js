/**
 * Token Storage Module
 *
 * Multi-layer token persistence:
 * 1. Environment variables (highest priority)
 * 2. Token file (~/.slack-mcp-tokens.json)
 * 3. macOS Keychain (most secure)
 * 4. Chrome auto-extraction (fallback)
 *
 * Two kinds of credential live here. A browser session is a token (`xoxc-`)
 * with its cookie (`xoxd-`). An app token (`xoxp-`, from the person's own Slack
 * app, lib/slack-app.js) is a token alone. Every credential object carries
 * `kind: "session" | "app"`, and the kind is read off the token's prefix, so
 * a stored cookie can never turn an app token into half a session.
 *
 * Storage backend selection (SLACK_MCP_TOKEN_STORAGE):
 *   auto          - file + Keychain, file read first (default, original behavior)
 *   keychain-only - credentials live exclusively in the macOS Keychain;
 *                   no plaintext token file is ever written, and a legacy
 *                   file is migrated in and removed after verification (#162)
 *   file          - file only; the Keychain is never touched
 *
 * In keychain-only mode, non-secret bookkeeping (token timestamp, auto-heal
 * telemetry) moves to ~/.slack-mcp-meta.json so token-age reporting and
 * stuck-detection keep working without credentials touching disk.
 */

import { readFileSync, writeFileSync, existsSync, unlinkSync, rmSync, copyFileSync, mkdtempSync, statSync, readdirSync } from "fs";
import { homedir, platform, tmpdir } from "os";
import { dirname, join } from "path";
import { execFileSync } from "child_process";
import { pbkdf2Sync, createDecipheriv } from "crypto";
import { atomicWriteSync, sleepSync } from "./atomic-write.js";
import { isAppToken } from "./slack-app.js";

/**
 * Optional workspace/profile namespace (#164): SLACK_MCP_PROFILE=work (or
 * `--profile work` on the CLI) gives every storage surface — token file,
 * metadata sidecar, write lock, Keychain service — its own namespace, so
 * multiple server instances (work + personal) run side-by-side without
 * sharing or overwriting each other's credentials. Fail-closed like the
 * storage mode: an invalid profile name dies at startup rather than silently
 * writing to the default namespace.
 */
function resolveProfile() {
  const raw = (process.env.SLACK_MCP_PROFILE || "").trim().toLowerCase();
  if (!raw) return "";
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(raw)) {
    const err = new Error(
      `Invalid SLACK_MCP_PROFILE "${raw}". Use 1-32 characters: letters, digits, "-", "_" (must start alphanumeric). ` +
      "Refusing to guess for a credential-storage namespace."
    );
    err.code = "invalid_profile";
    throw err;
  }
  return raw;
}

const ACTIVE_PROFILE = resolveProfile();
const EXPECTED_TEAM_ID = (process.env.SLACK_MCP_TEAM_ID || "").trim();
if (EXPECTED_TEAM_ID && !/^T[A-Z0-9]+$/.test(EXPECTED_TEAM_ID)) {
  const err = new Error("Invalid SLACK_MCP_TEAM_ID. Use the Slack workspace ID (T followed by uppercase letters/digits).");
  err.code = "invalid_team_id";
  throw err;
}

// Cache only a successful identity check, keyed by the entire credential pair.
// A different pair (including another process's refresh) must be checked again.
let verifiedCredentials = null;
export async function validateWorkspace(token, cookie = null) {
  if (!EXPECTED_TEAM_ID) return;
  const effectiveCookie = isAppToken(token) ? null : cookie;
  if (verifiedCredentials?.token === token && verifiedCredentials?.cookie === effectiveCookie) return;
  let result;
  try {
    const authTestUrl = process.env.SLACK_MCP_AUTH_TEST_URL || "https://slack.com/api/auth.test";
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    if (effectiveCookie) headers.Cookie = `d=${effectiveCookie}`;
    const response = await fetch(authTestUrl, {
      method: "POST",
      headers,
      body: "{}",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("HTTP failure");
    result = await response.json();
  } catch {
    throw Object.assign(new Error("Could not verify Slack workspace; credentials were not accepted."), { code: "workspace_validation_failed" });
  }
  if (!result?.ok) {
    throw Object.assign(new Error("Slack rejected credentials during workspace validation."), { code: "workspace_auth_failed" });
  }
  if (result.team_id !== EXPECTED_TEAM_ID) {
    throw Object.assign(new Error(`Credentials do not belong to SLACK_MCP_TEAM_ID=${EXPECTED_TEAM_ID}.`), { code: "workspace_mismatch" });
  }
  verifiedCredentials = { token, cookie: effectiveCookie };
}

export function invalidateWorkspaceValidation() {
  verifiedCredentials = null;
  keychainReadCache.clear();
}
const PROFILE_SUFFIX = ACTIVE_PROFILE ? `-${ACTIVE_PROFILE}` : "";

const TOKEN_FILE = join(homedir(), `.slack-mcp-tokens${PROFILE_SUFFIX}.json`);
const META_FILE = join(homedir(), `.slack-mcp-meta${PROFILE_SUFFIX}.json`);
const KEYCHAIN_SERVICE = `slack-mcp-server${PROFILE_SUFFIX}`;

// Platform detection
const IS_MACOS = platform() === 'darwin';
const IS_WINDOWS = platform() === 'win32';

// Last-known-good tokens for THIS process, populated only when a save could
// not be persisted (e.g. locked Keychain in keychain-only mode). Serving them
// keeps a successful extraction usable — the auth-retry path would otherwise
// re-read the stale persisted credentials and fail again with invalid_auth.
// Cleared on the next successful save so refreshes from another process
// (LaunchAgent, CLI) are picked up again once persistence recovers.
let memoryTokens = null;
// Monotonic counter incremented on every persisted keychain-only save so an
// in-flight legacy migration cannot overwrite a newer credential written while
// the legacy file's auth.test was awaiting.
let keychainSaveGeneration = 0;

/** Test seam: clear the in-memory fallback between unit tests. */
export function _resetMemoryTokensForTests() {
  memoryTokens = null;
  keychainReadCache.clear();
  invalidateWorkspaceValidation();
}

// ============ Storage Mode ============

const STORAGE_MODE_ALIASES = {
  "": "auto",
  "auto": "auto",
  "default": "auto",
  "keychain-only": "keychain-only",
  "keychain": "keychain-only",
  "file": "file",
  "file-only": "file",
};

/**
 * Resolve the storage mode with its source. Precedence:
 *   1. SLACK_MCP_TOKEN_STORAGE env var (authoritative override)
 *   2. Persisted choice from the setup wizard (~/.slack-mcp-meta.json)
 *   3. Default: auto
 *
 * Fails closed on unrecognized values from either source: a typo in a
 * security setting must never silently downgrade to writing plaintext
 * credentials.
 */
export function getStorageModeDetail() {
  const rawEnv = (process.env.SLACK_MCP_TOKEN_STORAGE || "").toLowerCase().trim();
  if (rawEnv) {
    const mode = STORAGE_MODE_ALIASES[rawEnv];
    if (!mode) {
      const err = new Error(
        `Unrecognized SLACK_MCP_TOKEN_STORAGE value "${rawEnv}". ` +
        `Valid values: auto (file + Keychain, default), keychain-only (macOS Keychain only, no plaintext file), file (token file only). ` +
        `Refusing to guess for a credential-storage setting.`
      );
      err.code = "invalid_token_storage_mode";
      throw err;
    }
    return { mode, source: "env" };
  }

  const rawPersisted = String(getMeta().storage_mode || "").toLowerCase().trim();
  if (rawPersisted) {
    const mode = STORAGE_MODE_ALIASES[rawPersisted];
    if (!mode) {
      const err = new Error(
        `Unrecognized storage_mode "${rawPersisted}" in ${META_FILE}. ` +
        `Valid values: auto, keychain-only, file. Fix or remove the entry, ` +
        `or set SLACK_MCP_TOKEN_STORAGE to override.`
      );
      err.code = "invalid_token_storage_mode";
      throw err;
    }
    return { mode, source: "persisted" };
  }

  return { mode: "auto", source: "default" };
}

export function getStorageMode() {
  return getStorageModeDetail().mode;
}

/**
 * Persist the storage mode chosen in the setup wizard, so every process
 * (MCP server, CLI, LaunchAgent) agrees on where credentials live without
 * plumbing an env var into each client config. SLACK_MCP_TOKEN_STORAGE
 * still overrides when set.
 */
export function setPersistedStorageMode(mode) {
  const normalized = STORAGE_MODE_ALIASES[String(mode || "").toLowerCase().trim()];
  if (!normalized) {
    const err = new Error(`Cannot persist unrecognized storage mode "${mode}". Valid values: auto, keychain-only, file.`);
    err.code = "invalid_token_storage_mode";
    throw err;
  }
  // saveMeta is best-effort by design; a persisted security choice is not.
  //
  // Under contention the write lock gives up its wait budget and proceeds
  // unlocked rather than failing — availability over strictness — which means a
  // concurrent writer can land between this save and its read-back and the
  // field is simply lost. That is a lost update, not a broken disk, so it is
  // worth retrying: a second attempt almost always wins an uncontended lock.
  // Observed as an intermittent failure on the Windows CI runner, where the
  // slower filesystem makes the 2 s budget expire far more often. A rename
  // briefly refused by a Windows file lock is retried inside atomicWriteSync;
  // this loop covers what that cannot, a write that landed and was then
  // overwritten by an unlocked concurrent writer.
  let lastSeen = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    saveMeta({ storage_mode: normalized });
    lastSeen = getMeta().storage_mode;
    if (lastSeen === normalized) return normalized;
    sleepSync(25 * (attempt + 1));
  }

  const err = new Error(
    `Could not persist storage mode to ${META_FILE} after 3 attempts (last read back: ${JSON.stringify(lastSeen)}).`
  );
  err.code = "storage_mode_persist_failed";
  throw err;
}

function defaultChromeBase(host = extractionPlatform()) {
  if (host === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
    return join(localAppData, 'Google', 'Chrome', 'User Data');
  }
  return join(homedir(), 'Library', 'Application Support', 'Google', 'Chrome');
}

// Slack xoxc- token regex: 3 numeric segments then a hex signature
const XOXC_TOKEN_RE = /xoxc-[0-9]+-[0-9]+-[0-9]+-[a-f0-9]{20,}/g;

// Refresh locks to prevent concurrent extraction or save races
let refreshInProgress = null;
let refreshSaveInProgress = null;
let saveQueue = Promise.resolve();
let lastExtractionError = null;

// ============ Keychain Storage (macOS only) ============

// Short-TTL in-process memoization for Keychain reads so keychain-only mode
// does not spawn `/usr/bin/security` multiple times on every Slack API call.
// Invalidated on saveTokens, clearTokens, saveToKeychain, deleteFromKeychain,
// and auth failures (invalidateWorkspaceValidation).
const DEFAULT_KEYCHAIN_CACHE_TTL_MS = 30_000;
let keychainCacheTtlMs = DEFAULT_KEYCHAIN_CACHE_TTL_MS;
const keychainReadCache = new Map();

export function invalidateKeychainCache(key = null) {
  if (key) {
    keychainReadCache.delete(key);
  } else {
    keychainReadCache.clear();
  }
}

/** Test seam: adjust Keychain read cache TTL (ms); pass null to restore default (30s). */
export function _setKeychainCacheTtlForTests(ttlMs) {
  keychainCacheTtlMs = ttlMs === null || ttlMs === undefined ? DEFAULT_KEYCHAIN_CACHE_TTL_MS : Math.max(0, Number(ttlMs) || 0);
  keychainReadCache.clear();
}

/**
 * Default adapter shells out to /usr/bin/security. Writes use -U
 * (update-in-place) instead of delete-then-add: the old sequence had a
 * window where a failed add after a successful delete lost the entry —
 * tolerable when the token file backed it up, not when the Keychain is
 * the only store.
 */
const systemKeychainAdapter = {
  available: () => IS_MACOS,
  get(key) {
    try {
      const result = execFileSync(
        "security",
        ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", key, "-w"],
        { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
      );
      return result.trim();
    } catch (e) {
      return null;
    }
  },
  set(key, value) {
    try {
      execFileSync(
        "security",
        ["add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", key, "-w", value],
        { stdio: 'pipe' }
      );
      return true;
    } catch (e) {
      return false;
    }
  },
  delete(key) {
    try {
      execFileSync(
        "security",
        ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", key],
        { stdio: 'pipe' }
      );
      return true;
    } catch (e) {
      return false;
    }
  },
};

let keychain = systemKeychainAdapter;

/**
 * Test seam: swap the Keychain adapter for an in-memory fake so the
 * keychain-only flow (verification, migration, file removal) is unit-testable
 * on any platform without touching a real Keychain. Pass null to restore.
 */
export function _setKeychainAdapterForTests(adapter) {
  keychain = adapter || systemKeychainAdapter;
  keychainReadCache.clear();
}

export function isKeychainAvailable() {
  return keychain.available();
}

export function getFromKeychain(key, { bypassCache = false } = {}) {
  if (!keychain.available()) return null;
  const now = Date.now();
  if (!bypassCache && keychainCacheTtlMs > 0) {
    const cached = keychainReadCache.get(key);
    if (cached && now < cached.expiresAt) return cached.value;
  }
  const value = keychain.get(key);
  if (keychainCacheTtlMs > 0) {
    keychainReadCache.set(key, { value, expiresAt: now + keychainCacheTtlMs });
  }
  return value;
}

export function saveToKeychain(key, value) {
  if (!keychain.available()) return false;
  keychainReadCache.delete(key);
  return keychain.set(key, value);
}

/**
 * Remove one Keychain entry. An adapter without `delete` (the in-memory fakes
 * older tests use) answers false rather than throwing: this is only ever
 * cleanup, never the thing a caller depends on.
 */
export function deleteFromKeychain(key) {
  keychainReadCache.delete(key);
  if (!keychain.available() || typeof keychain.delete !== "function") return false;
  return keychain.delete(key);
}

/**
 * Remove stored credentials (token file, Keychain entries, in-memory fallback)
 * and invalidate the Keychain read cache and workspace validation cache.
 */
export function clearTokens() {
  memoryTokens = null;
  invalidateWorkspaceValidation();
  keychainReadCache.clear();
  let removedFile = false;
  try {
    unlinkSync(TOKEN_FILE);
    removedFile = true;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const deletedToken = deleteFromKeychain("token");
  const deletedCookie = deleteFromKeychain("cookie");
  return { removedFile, deletedKeychain: deletedToken || deletedCookie };
}

// ============ File Storage ============

export function getFromFile() {
  if (!existsSync(TOKEN_FILE)) return null;
  try {
    const data = JSON.parse(readFileSync(TOKEN_FILE, "utf-8"));
    return {
      token: data.SLACK_TOKEN,
      cookie: data.SLACK_COOKIE,
      updatedAt: data.updated_at || data.UPDATED_AT || null,
      lastAutoHealAttempt: data.last_auto_heal_attempt || null,
      lastAutoHealError: data.last_auto_heal_error || null,
      stuckSince: data.stuck_since || null
    };
  } catch (e) {
    return null;
  }
}

// ============ Metadata Sidecar (keychain-only mode) ============

/**
 * Non-secret bookkeeping for keychain-only mode: token timestamp plus
 * auto-heal telemetry. Contains no credentials — it exists so
 * slack_token_status age reporting and stuck-detection survive the removal
 * of the plaintext token file.
 */
function getMeta() {
  if (!existsSync(META_FILE)) return {};
  try {
    return JSON.parse(readFileSync(META_FILE, "utf-8"));
  } catch (e) {
    return {};
  }
}

function saveMeta(patch) {
  try {
    withWriteLock(() => {
      const merged = { ...getMeta(), ...patch };
      atomicWriteSync(META_FILE, JSON.stringify(merged, null, 2));
    });
  } catch (e) {
    // Best-effort: metadata must never block credential persistence.
  }
}

// ============ First-run note ============

/** True once this install has been shown its first-run note (lib/first-run.js). */
export function firstRunNoteShown() {
  return Boolean(getMeta().first_run_note_at);
}

/** Record that the first-run note has been shown. Best-effort, like all metadata. */
export function markFirstRunNoteShown() {
  saveMeta({ first_run_note_at: new Date().toISOString() });
}

// ============ Cross-process write lock ============

const WRITE_LOCK_FILE = join(homedir(), `.slack-mcp-write${PROFILE_SUFFIX}.lock`);
const WRITE_LOCK_STALE_MS = 10_000;
const WRITE_LOCK_WAIT_MS = 2_000;

/**
 * Serialize writes to the token/metadata files across processes — the MCP
 * server, the CLI, and a LaunchAgent refresh can all run concurrently, and an
 * unserialized read-modify-write on the sidecar silently drops the other
 * writer's fields. O_EXCL lock file with stale takeover.
 *
 * Availability wins over strictness: if the lock cannot be created at all
 * (read-only HOME) or the holder never frees it within the wait budget, the
 * write proceeds unlocked — exactly the pre-lock behavior.
 */
function withWriteLock(fn) {
  const deadline = Date.now() + WRITE_LOCK_WAIT_MS;
  let locked = false;
  while (!locked) {
    try {
      writeFileSync(WRITE_LOCK_FILE, String(process.pid), { flag: "wx" });
      locked = true;
    } catch (e) {
      if (e.code !== "EEXIST") break; // cannot lock here at all — proceed unlocked
      try {
        if (Date.now() - statSync(WRITE_LOCK_FILE).mtimeMs > WRITE_LOCK_STALE_MS) {
          unlinkSync(WRITE_LOCK_FILE); // dead holder — take over
          continue;
        }
      } catch {
        continue; // lock vanished between attempts — retry immediately
      }
      if (Date.now() > deadline) break; // live but slow holder — proceed unlocked
      sleepSync(15);
    }
  }
  try {
    return fn();
  } finally {
    if (locked) {
      try { unlinkSync(WRITE_LOCK_FILE); } catch {}
    }
  }
}

/**
 * Persist auto-heal telemetry.
 * Best-effort: silent on failure (tokens are more important than metadata).
 * error === null indicates a successful auto-heal; any non-null string is an
 * error code (e.g. "apple_events_javascript_disabled"). When the error code
 * changes, stuck_since is reset; when it stays the same across attempts,
 * stuck_since is preserved so downstream consumers can detect a long-running
 * stuck state.
 *
 * Destination follows the storage mode: the token file in auto/file mode
 * (unchanged), the metadata sidecar in keychain-only mode — where the token
 * file deliberately does not exist.
 */
export function saveAutoHealTelemetry({ attemptAt, error }) {
  try {
    if (getStorageMode() === "keychain-only") {
      const meta = getMeta();
      const patch = { last_auto_heal_attempt: attemptAt };
      if (error) {
        if (meta.last_auto_heal_error !== error) {
          patch.stuck_since = attemptAt;
        }
        patch.last_auto_heal_error = error;
      } else {
        patch.last_auto_heal_error = null;
        patch.stuck_since = null;
      }
      saveMeta(patch);
      return;
    }

    if (!existsSync(TOKEN_FILE)) return;
    withWriteLock(() => {
      const data = JSON.parse(readFileSync(TOKEN_FILE, "utf-8"));
      data.last_auto_heal_attempt = attemptAt;
      if (error) {
        if (data.last_auto_heal_error !== error) {
          data.stuck_since = attemptAt;
        }
        data.last_auto_heal_error = error;
      } else {
        data.last_auto_heal_error = null;
        data.stuck_since = null;
      }
      atomicWriteSync(TOKEN_FILE, JSON.stringify(data, null, 2));
    });
  } catch (e) {
    // Silent: telemetry must never break the auto-heal hot path.
  }
}

export function saveToFile(token, cookie) {
  const data = {
    SLACK_TOKEN: token,
    // An app token has no cookie to write, and none is kept from an earlier
    // session: the file is rewritten whole.
    SLACK_COOKIE: isAppToken(token) ? undefined : cookie,
    updated_at: new Date().toISOString()
  };
  // Locked so a concurrent telemetry read-modify-write can't interleave.
  withWriteLock(() => atomicWriteSync(TOKEN_FILE, JSON.stringify(data, null, 2)));
}

// ============ Chrome Extraction ============

// Multiple localStorage paths Slack might use (for robustness)
const SLACK_TOKEN_PATHS = [
  `JSON.parse(localStorage.localConfig_v2).teams[Object.keys(JSON.parse(localStorage.localConfig_v2).teams)[0]].token`,
  `JSON.parse(localStorage.localConfig_v3).teams[Object.keys(JSON.parse(localStorage.localConfig_v3).teams)[0]].token`,
  `JSON.parse(localStorage.getItem('reduxPersist:localConfig'))?.teams?.[Object.keys(JSON.parse(localStorage.getItem('reduxPersist:localConfig'))?.teams || {})[0]]?.token`,
  `window.boot_data?.api_token`,
];

// Fallback profile list used when Local State JSON can't be read
const FALLBACK_CHROME_PROFILES = ['Default', 'Profile 1', 'Profile 2', 'Profile 3', 'Profile 4', 'Profile 5'];

// ============ Chrome profile discovery ============

/**
 * Resolve the Chrome user-data directory.
 * Override with SLACK_MCP_CHROME_USER_DATA_DIR for non-standard installations
 * (e.g. a portable Chrome, a test profile, or a Chrome Canary layout).
 */
function getChromeBase() {
  return process.env.SLACK_MCP_CHROME_USER_DATA_DIR || defaultChromeBase();
}

/**
 * Extraction mode config:
 *   "auto"       - LevelDB first, AppleScript fallback (default)
 *   "leveldb"    - On-disk only, never touch AppleScript (CI-safe, headless-safe)
 *   "applescript"- Legacy AppleScript-only path
 */
function getExtractionMode() {
  const mode = (process.env.SLACK_MCP_EXTRACTION_MODE || 'auto').toLowerCase();
  return ['auto', 'leveldb', 'applescript'].includes(mode) ? mode : 'auto';
}

/**
 * Extraction source config (SLACK_MCP_EXTRACTION_SOURCE):
 *   "auto"          - Chrome first, then Slack Desktop (default)
 *   "chrome"        - Chrome only
 *   "slack-desktop" - Slack Desktop only (alias: "desktop")
 */
export function getExtractionSource() {
  const raw = (process.env.SLACK_MCP_EXTRACTION_SOURCE || 'auto').toLowerCase().trim();
  if (raw === 'slack-desktop' || raw === 'desktop') return 'slack-desktop';
  if (raw === 'chrome') return 'chrome';
  return 'auto';
}

/**
 * Candidate Slack Desktop data directories (flat root: Cookies / Network/Cookies,
 * Local Storage/leveldb, and Windows Local State live directly inside the root).
 * Override with SLACK_MCP_DESKTOP_DATA_DIR for non-standard installs or tests.
 */
function defaultSlackDesktopCandidates(host = extractionPlatform()) {
  if (host === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    return [{ label: 'Slack Desktop', dir: join(appData, 'Slack') }];
  }
  if (host === 'darwin') {
    return [
      { label: 'Slack Desktop', dir: join(homedir(), 'Library', 'Application Support', 'Slack') },
      {
        label: 'Slack Desktop (App Store)',
        dir: join(homedir(), 'Library', 'Containers', 'com.tinyspeck.slackmacgap', 'Data', 'Library', 'Application Support', 'Slack'),
      },
    ];
  }
  return [];
}

function getSlackDesktopCandidates(host = extractionPlatform()) {
  const override = (process.env.SLACK_MCP_DESKTOP_DATA_DIR || '').trim();
  if (override) {
    return [{ label: 'Slack Desktop', dir: override }];
  }
  return defaultSlackDesktopCandidates(host);
}

/**
 * Enumerate all Chrome profiles present on this machine, newest cookie DB first.
 * SLACK_MCP_CHROME_PROFILE can pin a single profile (exact directory name).
 * Falls back to the legacy hardcoded list if Local State is unreadable.
 */
function enumerateChromeProfiles() {
  const envProfile = process.env.SLACK_MCP_CHROME_PROFILE;
  if (envProfile) return [envProfile];

  const base = getChromeBase();
  const localStatePath = join(base, 'Local State');

  let profiles = [];
  try {
    const localState = JSON.parse(readFileSync(localStatePath, 'utf-8'));
    profiles = Object.keys(localState.profile?.info_cache || {});
  } catch {
    profiles = [...FALLBACK_CHROME_PROFILES];
  }

  if (profiles.length === 0) profiles = [...FALLBACK_CHROME_PROFILES];

  // Rank profiles by cookie-db mtime descending so the freshest Slack session wins.
  const ranked = profiles.map(p => {
    const cookiePath = cookieDatabasePath(join(base, p));
    let mtime = 0;
    try { if (cookiePath) mtime = statSync(cookiePath).mtimeMs; } catch {}
    return { name: p, mtime };
  });
  ranked.sort((a, b) => b.mtime - a.mtime);
  return ranked.map(x => x.name);
}

function normalizeExtractionError(error) {
  const raw = String(error?.message || error || "");

  if (raw.includes("Executing JavaScript through AppleScript is turned off")) {
    return {
      code: "apple_events_javascript_disabled",
      message: "Chrome needs one setting enabled for token extraction.",
      detail: "In Chrome: View > Developer > Allow JavaScript from Apple Events. Cookie extraction works without this — only the token needs it."
    };
  }

  if (raw.includes("Application isn't running") || raw.includes("Google Chrome got an error")) {
    return {
      code: "chrome_not_ready",
      message: "Chrome is not running or has no windows open.",
      detail: "Open Google Chrome with a Slack tab at app.slack.com."
    };
  }

  if (raw.toLowerCase().includes("timed out")) {
    return {
      code: "chrome_extraction_timeout",
      message: "Chrome token extraction timed out.",
      detail: "Ensure Slack is open in Chrome and retry."
    };
  }

  if (raw.includes("Chrome Safe Storage")) {
    return {
      code: "keychain_access_denied",
      message: "Could not access Chrome's encryption key in Keychain.",
      detail: "You may need to allow terminal access in System Settings > Privacy > Full Disk Access."
    };
  }

  return {
    code: "chrome_extraction_failed",
    message: "Chrome token extraction failed.",
    detail: raw || "Unknown extraction error."
  };
}

// ============ Safe Storage key (#168, #326) ============

const CHROME_SAFE_STORAGE_SERVICE = 'Chrome Safe Storage';
const SLACK_SAFE_STORAGE_SERVICE = 'Slack Safe Storage';

/**
 * Safe Storage passwords ('Chrome Safe Storage', 'Slack Safe Storage') are
 * per-MACHINE and per-app, not per-profile, and a Keychain lookup can be slow
 * (observed 4.9s against a 5s timeout) and can prompt. Each service is cached
 * in its own slot at most once per process, and refreshed once if a decrypt
 * fails (app re-keyed).
 */
const systemSafeStorageAdapter = {
  getKey(timeoutMs, service = CHROME_SAFE_STORAGE_SERVICE) {
    return execFileSync('security', [
      'find-generic-password', '-s', service, '-w'
    ], { encoding: 'utf-8', timeout: timeoutMs }).trim();
  }
};

let safeStorageAdapter = systemSafeStorageAdapter;
const safeStorageKeyCache = new Map();

/** Test seam: swap the Safe Storage lookup; pass null to restore. */
export function _setSafeStorageAdapterForTests(adapter) {
  safeStorageAdapter = adapter || systemSafeStorageAdapter;
  safeStorageKeyCache.clear();
}

function safeStorageTimeoutMs() {
  const raw = Number(process.env.SLACK_MCP_KEYCHAIN_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 15000;
}

function getSafeStorageKey(serviceOrOptions = CHROME_SAFE_STORAGE_SERVICE, maybeOptions = {}) {
  const opts = typeof serviceOrOptions === 'string'
    ? { service: serviceOrOptions, ...maybeOptions }
    : (serviceOrOptions || {});
  const service = opts.service || CHROME_SAFE_STORAGE_SERVICE;
  const forceRefresh = Boolean(opts.forceRefresh);
  if (!forceRefresh && safeStorageKeyCache.has(service)) return safeStorageKeyCache.get(service).password;
  const password = safeStorageAdapter.getKey(safeStorageTimeoutMs(), service);
  safeStorageKeyCache.set(service, { password });
  return password;
}

function isTimeoutError(e) {
  return Boolean(e?.killed) || /ETIMEDOUT|timed? ?out/i.test(String(e?.message || e));
}

// ============ Platform & Windows DPAPI extraction (#328) ============

let extractionPlatformOverride = null;
const windowsKeyCache = new Map();

export function _setExtractionPlatformForTests(value) {
  extractionPlatformOverride = value || null;
  safeStorageKeyCache.clear();
  windowsKeyCache.clear();
}

function extractionPlatform() {
  return extractionPlatformOverride || platform();
}

function cookieDatabasePath(profileDir) {
  const network = join(profileDir, 'Network', 'Cookies');
  if (existsSync(network)) return network;
  const legacy = join(profileDir, 'Cookies');
  if (existsSync(legacy)) return legacy;
  return null;
}

function dpapiUnprotect(blob) {
  const b64 = blob.toString('base64');
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    `$in = [Convert]::FromBase64String('${b64}')`,
    '$out = [System.Security.Cryptography.ProtectedData]::Unprotect($in, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Convert]::ToBase64String($out)',
  ].join('\n');
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  const out = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded,
  ], { encoding: 'utf-8', timeout: safeStorageTimeoutMs(), windowsHide: true }).trim();
  return Buffer.from(out, 'base64');
}

const systemWindowsKeyAdapter = {
  getKey(userDataDir) {
    const localState = JSON.parse(readFileSync(join(userDataDir, 'Local State'), 'utf-8'));
    const raw = Buffer.from(localState?.os_crypt?.encrypted_key || '', 'base64');
    if (raw.subarray(0, 5).toString('utf-8') !== 'DPAPI') {
      throw new Error('Chrome encrypted_key is not DPAPI');
    }
    const key = dpapiUnprotect(raw.subarray(5));
    if (key.length !== 32) throw new Error('Chrome cookie key is not 32 bytes');
    return key;
  },
};

let windowsKeyAdapter = systemWindowsKeyAdapter;

export function _setWindowsKeyAdapterForTests(adapter) {
  windowsKeyAdapter = adapter || systemWindowsKeyAdapter;
  windowsKeyCache.clear();
}

function getWindowsCookieKey(userDataDir, { forceRefresh = false } = {}) {
  if (!forceRefresh && windowsKeyCache.has(userDataDir)) return windowsKeyCache.get(userDataDir);
  const key = windowsKeyAdapter.getKey(userDataDir);
  windowsKeyCache.set(userDataDir, key);
  return key;
}

function xoxdFromText(text) {
  if (!text) return { cookie: null, reason: 'cookie_decrypt_failed' };
  const xoxdIndex = text.indexOf('xoxd-');
  if (xoxdIndex < 0) return { cookie: null, reason: 'no_xoxd_in_cookie' };
  return { cookie: text.substring(xoxdIndex), reason: null };
}

function decryptWindowsV10Cookie(encrypted, userDataDir) {
  const prefix = encrypted.subarray(0, 3).toString('utf-8');
  if (prefix === 'v20') return { cookie: null, reason: 'app_bound_cookie' };
  if (prefix !== 'v10') return { cookie: null, reason: 'unsupported_cookie_format' };
  if (encrypted.length < 3 + 12 + 16) return { cookie: null, reason: 'cookie_value_malformed' };

  const decryptWith = (key) => {
    try {
      const nonce = encrypted.subarray(3, 15);
      const tag = encrypted.subarray(encrypted.length - 16);
      const data = encrypted.subarray(15, encrypted.length - 16);
      const decipher = createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf-8');
    } catch {
      return null;
    }
  };

  let key;
  try {
    key = getWindowsCookieKey(userDataDir);
  } catch (e) {
    return { cookie: null, reason: isTimeoutError(e) ? 'dpapi_timeout' : 'dpapi_lookup_failed' };
  }

  let text = decryptWith(key);
  if (text === null) {
    try {
      text = decryptWith(getWindowsCookieKey(userDataDir, { forceRefresh: true }));
    } catch {
      text = null;
    }
    if (text === null) return { cookie: null, reason: 'cookie_decrypt_failed' };
  }
  return xoxdFromText(text);
}

function querySlackDCookieHex(dbPath) {
  if (extractionPlatform() === 'win32') {
    const script = [
      "import { DatabaseSync } from 'node:sqlite';",
      'const db = new DatabaseSync(process.argv[1], { readOnly: true });',
      'const row = db.prepare("SELECT hex(encrypted_value) AS h FROM cookies WHERE host_key LIKE \'%.slack.com%\' AND name = \'d\' LIMIT 1").get();',
      "process.stdout.write(row && row.h ? row.h : '');",
    ].join('\n');
    try {
      return execFileSync(process.execPath, ['--input-type=module', '-e', script, dbPath], {
        encoding: 'utf-8',
        timeout: 5000,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
    } catch (e) {
      const detail = `${e.stderr || ''} ${e.message || ''}`;
      if (/node:sqlite|ERR_UNKNOWN_BUILTIN_MODULE/.test(detail)) {
        try {
          return execFileSync('sqlite3', [
            dbPath,
            "SELECT hex(encrypted_value) FROM cookies WHERE host_key LIKE '%.slack.com%' AND name = 'd' LIMIT 1;",
          ], { encoding: 'utf-8', timeout: 5000, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
        } catch {
          const err = new Error('node:sqlite unavailable');
          err.code = 'node_sqlite_unavailable';
          throw err;
        }
      }
      throw e;
    }
  }

  return execFileSync('sqlite3', [
    dbPath,
    "SELECT hex(encrypted_value) FROM cookies WHERE host_key LIKE '%.slack.com%' AND name = 'd' LIMIT 1;",
  ], { encoding: 'utf-8', timeout: 5000 }).trim();
}

/**
 * Extract the Slack `d` cookie from a specific Chrome profile's cookie DB.
 * Returns { cookie, reason }: the decrypted xoxd- string, or a machine-usable
 * failure reason — every failure path names its cause instead of collapsing
 * to null, so extraction errors can finally say WHY (#168).
 *
 * Chrome holds a WAL lock on the live DB; we copy-then-query for safety.
 */
function extractCookieForProfile(
  profileDir,
  userDataDir = dirname(profileDir),
  safeStorageService = CHROME_SAFE_STORAGE_SERVICE
) {
  const cookiesPath = cookieDatabasePath(profileDir);
  if (!cookiesPath) return { cookie: null, reason: 'no_cookie_db' };

  const tmpDir = mkdtempSync(join(tmpdir(), 'slack-mcp-'));
  const tmpDb = join(tmpDir, 'Cookies');
  try {
    copyFileSync(cookiesPath, tmpDb);
    // Chrome keeps recent writes in the SQLite WAL sidecar until the next
    // checkpoint — copy Cookies-wal (and -shm) too when present so the
    // snapshot isn't stale.
    for (const suffix of ['-wal', '-shm']) {
      const sidecarPath = `${cookiesPath}${suffix}`;
      if (existsSync(sidecarPath)) {
        try { copyFileSync(sidecarPath, `${tmpDb}${suffix}`); } catch {}
      }
    }

    let queryResult;
    try {
      queryResult = querySlackDCookieHex(tmpDb);
    } catch (e) {
      if (e.code === 'node_sqlite_unavailable') return { cookie: null, reason: 'node_sqlite_unavailable' };
      return { cookie: null, reason: isTimeoutError(e) ? 'cookie_query_timeout' : 'cookie_query_failed' };
    }

    if (!queryResult) return { cookie: null, reason: 'no_slack_cookie_row' };

    const encrypted = Buffer.from(queryResult, 'hex');
    if (encrypted.length < 4) return { cookie: null, reason: 'cookie_value_malformed' };

    if (extractionPlatform() === 'win32') {
      return decryptWindowsV10Cookie(encrypted, userDataDir);
    }

    let safeStoragePassword;
    try {
      safeStoragePassword = getSafeStorageKey(safeStorageService);
    } catch (e) {
      return { cookie: null, reason: isTimeoutError(e) ? 'keychain_timeout' : 'keychain_lookup_failed' };
    }

    // macOS Chromium/Electron cookies: v10 prefix + AES-128-CBC
    const prefix = encrypted.subarray(0, 3).toString('utf-8');
    if (prefix !== 'v10') return { cookie: null, reason: 'unsupported_cookie_format' };

    const ciphertext = encrypted.subarray(3);
    const decryptWith = (password) => {
      try {
        const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
        const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf-8');
      } catch {
        return null;
      }
    };

    let text = decryptWith(safeStoragePassword);
    if (text === null) {
      // App may have re-keyed since the password was cached — refetch once.
      try {
        text = decryptWith(getSafeStorageKey(safeStorageService, { forceRefresh: true }));
      } catch {
        text = null;
      }
      if (text === null) return { cookie: null, reason: 'cookie_decrypt_failed' };
    }

    const xoxdIndex = text.indexOf('xoxd-');
    if (xoxdIndex < 0) return { cookie: null, reason: 'no_xoxd_in_cookie' };
    return { cookie: text.substring(xoxdIndex), reason: null };
  } catch (e) {
    return { cookie: null, reason: 'cookie_extraction_failed' };
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * Test seam: the profile-level extractor has no platform gate (unlike the
 * full pipeline), so its failure taxonomy and Safe Storage caching are
 * testable on any OS with sqlite3 present.
 */
export function _extractCookieForProfileForTests(
  profileDir,
  userDataDir = dirname(profileDir),
  safeStorageService = CHROME_SAFE_STORAGE_SERVICE
) {
  return extractCookieForProfile(profileDir, userDataDir, safeStorageService);
}

// A dead Keychain or DPAPI lookup affects every profile identically — stop the
// run instead of hammering the lookup once per profile per path.
const FATAL_COOKIE_REASONS = new Set([
  'keychain_timeout',
  'keychain_lookup_failed',
  'dpapi_timeout',
  'dpapi_lookup_failed',
]);

function fatalCookieKeyError(reason, { service = CHROME_SAFE_STORAGE_SERVICE, appLabel = 'Chrome' } = {}) {
  if (reason === 'dpapi_timeout') {
    return {
      code: 'dpapi_timeout',
      message: `Reading the ${appLabel} cookie key from Windows DPAPI timed out.`,
      detail: `PowerShell took longer than ${safeStorageTimeoutMs()}ms. Retry, or raise SLACK_MCP_KEYCHAIN_TIMEOUT_MS.`
    };
  }
  if (reason === 'dpapi_lookup_failed') {
    return {
      code: 'dpapi_lookup_failed',
      message: `Could not read ${appLabel}'s cookie key from Local State.`,
      detail: `Sign into Slack in ${appLabel} once. The key is the DPAPI encrypted_key in Local State, read as the current user.`
    };
  }
  return fatalKeychainError(reason, service, appLabel);
}

function noMatchingProfileError(profileReasons) {
  if (profileReasons.length > 0 && profileReasons.every((r) => r.endsWith('node_sqlite_unavailable'))) {
    return {
      code: 'node_sqlite_unavailable',
      message: 'Windows cookie reading needs Node.js 22.5 or newer (or sqlite3 on PATH).',
      detail: "This process reads Chrome's cookie database with node:sqlite. Upgrade Node or install sqlite3, then retry."
    };
  }
  if (profileReasons.length > 0 && profileReasons.every((r) => r.endsWith('app_bound_cookie'))) {
    return {
      code: 'app_bound_cookie',
      message: 'Chrome is protecting the Slack cookie with app-bound encryption.',
      detail: `Windows auto-refresh reads a DPAPI (v10) cookie and the xoxc token in Local Storage. It does not decrypt app-bound (v20) cookies. Set SLACK_COOKIE, or run --setup app. Per-profile: ${profileReasons.join('; ')}`
    };
  }
  return {
    code: 'leveldb_no_matching_profile',
    message: 'No Chrome profile had both a Slack cookie and a cached xoxc- token on disk.',
    detail: `Per-profile: ${profileReasons.join('; ') || 'none checked'}. Open Slack in Chrome and sign in once, then retry. SLACK_MCP_CHROME_PROFILE can pin a specific profile.`
  };
}

function fatalKeychainError(reason, service = CHROME_SAFE_STORAGE_SERVICE, appLabel = 'Chrome') {
  return reason === 'keychain_timeout'
    ? {
        code: 'keychain_timeout',
        message: `The ${service} key lookup timed out.`,
        detail: `The macOS Keychain took longer than ${safeStorageTimeoutMs()}ms to return ${appLabel}'s encryption key. Retry, unlock the Keychain, or raise SLACK_MCP_KEYCHAIN_TIMEOUT_MS.`
      }
    : {
        code: 'keychain_lookup_failed',
        message: `Could not read ${service} from the Keychain.`,
        detail: 'Unlock the macOS Keychain and allow this terminal Keychain access (System Settings > Privacy & Security), then retry.'
      };
}

/**
 * Extract Slack xoxc- tokens by reading the on-disk LevelDB for a profile.
 * This is the preferred path:
 *   - No AppleScript required
 *   - No "Allow JavaScript from Apple Events" Chrome dev flag required
 *   - No live Slack tab required — the token just has to have been cached
 *     at some point during normal use
 *   - Works headlessly, works in CI, works when Chrome is closed
 *
 * Scan newest-first, retaining all distinct candidates so workspace validation
 * can skip another workspace or an expired token without trusting cache order.
 */
function extractTokensFromLevelDB(profileDir) {
  const ldbDir = join(profileDir, 'Local Storage', 'leveldb');
  if (!existsSync(ldbDir)) return [];

  let files;
  try {
    files = readdirSync(ldbDir)
      .filter(f => /\.(ldb|log)$/.test(f))
      .map(f => {
        const p = join(ldbDir, f);
        let mtime = 0;
        try { mtime = statSync(p).mtimeMs; } catch {}
        return { path: p, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }

  const candidates = new Set();
  for (const f of files) {
    try {
      // Binary encoding avoids UTF-8 re-interpretation of snappy-compressed blocks
      const txt = readFileSync(f.path).toString('binary');
      XOXC_TOKEN_RE.lastIndex = 0;
      const matches = txt.match(XOXC_TOKEN_RE);
      // LevelDB .log/.ldb files append newer records after older ones, so
      // the LAST match in a file is the most recently cached token — the
      // first match can be a stale, already-rotated token.
      if (matches) for (const token of matches.reverse()) candidates.add(token);
    } catch {
      continue;
    }
  }
  return [...candidates];
}

/**
 * Extract Slack token from Chrome via AppleScript (reads localStorage).
 * Uses strict URL matching to avoid hitting non-Slack tabs.
 */
const runChromeScript = (script) => execFileSync('osascript', ['-e', script], {
  encoding: 'utf-8', timeout: 8000, stdio: ['pipe', 'pipe', 'pipe'],
});
let chromeScript = runChromeScript;
export function _setChromeScriptAdapterForTests(adapter) {
  chromeScript = adapter || runChromeScript;
}

function extractTokensFromChrome() {
  const paths = EXPECTED_TEAM_ID ? [
    `JSON.parse(localStorage.localConfig_v2).teams['${EXPECTED_TEAM_ID}'].token`,
    `JSON.parse(localStorage.localConfig_v3).teams['${EXPECTED_TEAM_ID}'].token`,
    `JSON.parse(localStorage.getItem('reduxPersist:localConfig')).teams['${EXPECTED_TEAM_ID}'].token`,
    'window.boot_data?.api_token',
  ] : SLACK_TOKEN_PATHS;
  const tokenPathsJS = paths.map((path) =>
    `try { var token = ${path}; if (token && token.startsWith('xoxc-')) tokens.push(token); } catch(e) {}`
  ).join(' ');
  // Collect from every Slack tab: the first tab may belong to another workspace.
  const script = `tell application "Google Chrome"
  set results to ""
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t starts with "https://app.slack.com/" then
        try
          set tokens to execute t javascript "(function() { var tokens = []; ${tokenPathsJS} return JSON.stringify(tokens); })()"
          set results to results & tokens & linefeed
        end try
      end if
    end repeat
  end repeat
  return results
end tell`;
  return [...new Set(chromeScript(script).trim().split('\n').filter(Boolean)
    .flatMap(line => JSON.parse(line)))].filter(token => typeof token === 'string' && token.startsWith('xoxc-'));
}

/**
 * Extract tokens from Chrome (macOS and Windows).
 *
 * Two extraction paths:
 *
 *   1. LevelDB (preferred, default "auto" mode tries this first):
 *      Cookie: Reads the encrypted SQLite cookie DB. macOS decrypts with the
 *              Chrome Safe Storage key from Keychain. Windows decrypts a
 *              DPAPI (v10) cookie; app-bound (v20) cookies are not decrypted.
 *      Token:  Reads the on-disk LevelDB under Local Storage and regex-matches
 *              any cached xoxc- token. Works without a live Slack tab, without
 *              the AppleScript dev flag, and works when Chrome is closed.
 *
 *   2. AppleScript (macOS legacy fallback, or forced with SLACK_MCP_EXTRACTION_MODE=applescript):
 *      Cookie: Same SQLite-backed path.
 *      Token:  Drives Chrome via AppleScript to run JS against localStorage.
 *              Requires Chrome > View > Developer > "Allow JavaScript from
 *              Apple Events" AND a live app.slack.com tab. Kept because it
 *              can find a live session that has not yet reached the disk cache.
 *              With SLACK_MCP_TEAM_ID, select that team from localStorage and
 *              verify the candidate/cookie pair before returning it.
 *
 * Environment overrides:
 *   SLACK_MCP_CHROME_USER_DATA_DIR  - base Chrome dir (macOS default ~/Library/Application Support/Google/Chrome, Windows default %LOCALAPPDATA%\Google\Chrome\User Data)
 *   SLACK_MCP_CHROME_PROFILE        - pin a single profile directory name
 *   SLACK_MCP_EXTRACTION_MODE       - auto | leveldb | applescript
 */
async function acceptsCandidate(token, cookie) {
  try {
    await validateWorkspace(token, cookie);
    lastExtractionError = null;
    return true;
  } catch (error) {
    lastExtractionError = {
      code: error.code,
      message: error.message,
      detail: "No verified session for the configured workspace was selected. Existing credentials are unchanged.",
    };
    return false;
  }
}

async function extractFromSlackDesktopInternal(host) {
  const candidates = getSlackDesktopCandidates(host);
  const existing = candidates.filter((c) => existsSync(c.dir));
  if (existing.length === 0) {
    return {
      result: null,
      installed: false,
      error: {
        code: "slack_desktop_not_found",
        message: "Slack Desktop data directory was not found.",
        detail: `Checked: ${candidates.map((c) => c.dir).join(', ') || 'none'}. Install and sign in to Slack Desktop, or set SLACK_MCP_DESKTOP_DATA_DIR.`,
      },
    };
  }

  // Rank candidates by cookie-db mtime descending so the freshest Slack Desktop
  // installation (Direct vs Mac App Store) wins.
  const ranked = existing.map((c) => {
    const cookiePath = cookieDatabasePath(c.dir);
    let mtime = 0;
    try { if (cookiePath) mtime = statSync(cookiePath).mtimeMs; } catch {}
    return { ...c, mtime };
  });
  ranked.sort((a, b) => b.mtime - a.mtime);

  const desktopReasons = [];
  for (const candidate of ranked) {
    // Slack Desktop uses a flat root: Cookies / Network/Cookies, Local Storage,
    // and (on Windows) Local State all sit directly inside candidate.dir.
    const { cookie, reason } = extractCookieForProfile(candidate.dir, candidate.dir, SLACK_SAFE_STORAGE_SERVICE);
    if (!cookie) {
      if (FATAL_COOKIE_REASONS.has(reason)) {
        return {
          result: null,
          installed: true,
          error: fatalCookieKeyError(reason, { service: SLACK_SAFE_STORAGE_SERVICE, appLabel: 'Slack Desktop' }),
        };
      }
      desktopReasons.push(`${candidate.label}: ${reason}`);
      continue;
    }

    const tokens = extractTokensFromLevelDB(candidate.dir);
    if (!tokens.length) {
      desktopReasons.push(`${candidate.label}: cookie ok, no cached xoxc token in LevelDB`);
      continue;
    }

    for (const token of tokens) {
      if (await acceptsCandidate(token, cookie)) {
        return {
          result: { token, cookie, source: 'slack-desktop', profile: candidate.label, extraction_mode: 'leveldb' },
          installed: true,
          error: null,
        };
      }
      if (lastExtractionError?.code === 'workspace_validation_failed') {
        return { result: null, installed: true, error: lastExtractionError };
      }
    }
  }

  if (lastExtractionError) {
    return { result: null, installed: true, error: lastExtractionError };
  }
  if (desktopReasons.length > 0 && desktopReasons.every((r) => r.endsWith('node_sqlite_unavailable'))) {
    return { result: null, installed: true, error: noMatchingProfileError(desktopReasons) };
  }
  if (desktopReasons.length > 0 && desktopReasons.every((r) => r.endsWith('app_bound_cookie'))) {
    return { result: null, installed: true, error: noMatchingProfileError(desktopReasons) };
  }
  return {
    result: null,
    installed: true,
    error: {
      code: "slack_desktop_no_session",
      message: "Slack Desktop did not have both a Slack cookie and a cached xoxc- token on disk.",
      detail: `Checked: ${desktopReasons.join('; ') || 'none'}. Open the Slack desktop app and sign in once, then retry.`,
    },
  };
}

async function extractFromChromeOnlyInternal(host) {
  const mode = getExtractionMode();
  const base = getChromeBase();
  const profiles = enumerateChromeProfiles();

  if (profiles.length === 0) {
    lastExtractionError = {
      code: "no_chrome_profiles",
      message: "No Chrome profiles found.",
      detail: `Looked under ${base}. Set SLACK_MCP_CHROME_USER_DATA_DIR if Chrome is installed elsewhere.`
    };
    return { result: null, hadSlackData: false };
  }

  // Per-profile failure reasons, so the final error can say WHY instead of
  // collapsing everything into a generic all-paths failure (#168).
  const profileReasons = [];

  // --- Path 1: LevelDB (no AppleScript, no live tab needed) ---
  if (mode === 'leveldb' || mode === 'auto') {
    for (const profileName of profiles) {
      const profileDir = join(base, profileName);
      const { cookie, reason } = extractCookieForProfile(profileDir, base);
      if (!cookie) {
        if (FATAL_COOKIE_REASONS.has(reason)) {
          lastExtractionError = fatalCookieKeyError(reason);
          return { result: null, hadSlackData: true };
        }
        profileReasons.push(`${profileName}: ${reason}`);
        continue;
      }
      const tokens = extractTokensFromLevelDB(profileDir);
      if (!tokens.length) {
        profileReasons.push(`${profileName}: cookie ok, no cached xoxc token in LevelDB`);
        continue;
      }
      for (const token of tokens) {
        if (await acceptsCandidate(token, cookie)) {
          return {
            result: { token, cookie, source: 'chrome', profile: profileName, extraction_mode: 'leveldb' },
            hadSlackData: true,
          };
        }
        if (lastExtractionError?.code === 'workspace_validation_failed') {
          return { result: null, hadSlackData: true };
        }
      }
    }

    if (mode === 'leveldb') {
      lastExtractionError ||= noMatchingProfileError(profileReasons);
      const hadSlackData = profileReasons.some((r) => !r.endsWith(': no_cookie_db') && !r.endsWith(': no_slack_cookie_row'));
      return { result: null, hadSlackData };
    }
    // Fall through to AppleScript on macOS. Windows has no AppleScript path.
  }

  // --- Path 2: AppleScript + SQLite (macOS legacy, requires live tab + dev flag) ---
  if ((mode === 'applescript' || mode === 'auto') && host === 'darwin') {
    // Read live tabs once, then validate each candidate with each profile's cookie.
    // A token and cookie from different sessions must never be assumed to pair.
    let tokens;
    for (const profileName of profiles) {
      const { cookie, reason } = extractCookieForProfile(join(base, profileName), base);
      if (!cookie) {
        if (FATAL_COOKIE_REASONS.has(reason)) {
          lastExtractionError = fatalCookieKeyError(reason);
          return { result: null, hadSlackData: true };
        }
        if (mode === 'applescript') profileReasons.push(`${profileName}: ${reason}`);
        continue;
      }
      if (tokens === undefined) {
        try {
          tokens = extractTokensFromChrome();
        } catch (e) {
          lastExtractionError ||= normalizeExtractionError(e);
          return { result: null, hadSlackData: true };
        }
      }
      for (const token of tokens) {
        if (await acceptsCandidate(token, cookie)) {
          return {
            result: { token, cookie, source: 'chrome', profile: profileName, extraction_mode: 'applescript' },
            hadSlackData: true,
          };
        }
        if (lastExtractionError?.code === 'workspace_validation_failed') {
          return { result: null, hadSlackData: true };
        }
      }
      if (!tokens.length) {
        lastExtractionError ||= {
          code: "apple_events_javascript_disabled",
          message: "Cookie extracted, but AppleScript could not read the Slack token from localStorage.",
          detail: "Enable Chrome > View > Developer > Allow JavaScript from Apple Events, then retry. Or set SLACK_MCP_EXTRACTION_MODE=leveldb to skip AppleScript entirely."
        };
        return { result: null, hadSlackData: true };
      }
    }
  }

  if (!lastExtractionError) {
    if (host === 'win32' && mode === 'applescript') {
      lastExtractionError = {
        code: "applescript_unavailable",
        message: "AppleScript extraction does not run on Windows.",
        detail: "Unset SLACK_MCP_EXTRACTION_MODE, or set it to leveldb. Sign into Slack in Chrome once so the session is on disk."
      };
    } else if (host === 'win32') {
      lastExtractionError = noMatchingProfileError(profileReasons);
    } else {
      lastExtractionError = {
        code: "extraction_failed_all_paths",
        message: "Could not extract Slack credentials via LevelDB or AppleScript.",
        detail: `Per-profile: ${profileReasons.join('; ') || `profiles checked: ${profiles.join(', ')}`}. Ensure you are logged into Slack at app.slack.com in Chrome at least once.`
      };
    }
  }
  const hadSlackData = Boolean(
    lastExtractionError && !['no_chrome_profiles', 'leveldb_no_matching_profile', 'extraction_failed_all_paths'].includes(lastExtractionError.code)
  ) || profileReasons.some((r) => !r.endsWith(': no_cookie_db') && !r.endsWith(': no_slack_cookie_row'));
  return { result: null, hadSlackData };
}

async function extractFromChromeInternal() {
  lastExtractionError = null;
  invalidateWorkspaceValidation();

  const host = extractionPlatform();
  if (host !== 'darwin' && host !== 'win32') {
    lastExtractionError = {
      code: "unsupported_platform",
      message: "Automatic session extraction is only available on macOS and Windows.",
      detail: "Use manual token setup on this platform, or set SLACK_TOKEN and SLACK_COOKIE env vars."
    };
    return null;
  }

  const source = getExtractionSource();
  if (source === 'slack-desktop') {
    const desktop = await extractFromSlackDesktopInternal(host);
    if (desktop.result) {
      lastExtractionError = null;
      return desktop.result;
    }
    lastExtractionError = desktop.error;
    return null;
  }

  const chrome = await extractFromChromeOnlyInternal(host);
  if (chrome.result) return chrome.result;
  if (source === 'chrome') return null;

  const chromeError = lastExtractionError;
  if (chromeError?.code === 'workspace_validation_failed' || getExtractionMode() === 'applescript') {
    return null;
  }

  // Auto mode fallback: try Slack Desktop (#326) when Chrome had no usable session.
  lastExtractionError = null;
  const desktop = await extractFromSlackDesktopInternal(host);
  if (desktop.result) {
    lastExtractionError = null;
    return desktop.result;
  }

  if (!desktop.installed) {
    lastExtractionError = chromeError;
    return null;
  }

  if (!chrome.hadSlackData && desktop.error) {
    lastExtractionError = desktop.error;
    return null;
  }

  lastExtractionError = chromeError
    ? {
        ...chromeError,
        detail: desktop.error
          ? `${chromeError.detail} Slack Desktop fallback: ${desktop.error.message}`
          : chromeError.detail,
      }
    : desktop.error;
  return null;
}

/**
 * Extract tokens from Chrome or Slack Desktop with mutex lock.
 * Prevents concurrent extraction attempts (race condition fix).
 */
/**
 * SLACK_NO_AUTO_REFRESH turns off every browser/desktop read the server starts
 * on its own or an agent asks for: the extraction when nothing is stored, the
 * proactive and auth-retry refreshes, the background check and
 * slack_refresh_tokens. A person running --setup or `npm run tokens:auto` asks
 * for the read by name, so those pass { userInitiated: true } and still run
 * (#322). Smithery sets this name.
 */
export function autoRefreshDisabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.SLACK_NO_AUTO_REFRESH ?? "").trim());
}

export async function extractFromChrome({ userInitiated = false } = {}) {
  if (!userInitiated && autoRefreshDisabled()) {
    lastExtractionError = {
      code: "auto_refresh_disabled",
      message: "SLACK_NO_AUTO_REFRESH is set, so the server does not read Chrome or Slack Desktop.",
      detail: "Store credentials with npx -y @jtalk22/slack-mcp --setup, or unset SLACK_NO_AUTO_REFRESH.",
    };
    return null;
  }
  // Share an in-flight validation/extraction with foreground and background callers.
  if (refreshInProgress) return refreshInProgress;

  try {
    refreshInProgress = extractFromChromeInternal();
    return await refreshInProgress;
  } finally {
    refreshInProgress = null;
  }
}

/**
 * Single-flight session extraction + persistence. Concurrent 401/token_expired
 * callers share both the extraction AND the saveTokens() call inside one mutex
 * so they never double-write the token file or macOS Keychain.
 */
export async function refreshSessionTokens({ userInitiated = false, onBeforeSave = null, onAfterSave = null } = {}) {
  if (!userInitiated && autoRefreshDisabled()) {
    lastExtractionError = {
      code: "auto_refresh_disabled",
      message: "SLACK_NO_AUTO_REFRESH is set, so the server does not read Chrome or Slack Desktop.",
      detail: "Store credentials with npx -y @jtalk22/slack-mcp --setup, or unset SLACK_NO_AUTO_REFRESH.",
    };
    return { tokens: null, persistError: null };
  }
  if (refreshSaveInProgress) return refreshSaveInProgress;

  const run = (async () => {
    const tokens = await extractFromChrome({ userInitiated });
    if (!tokens) return { tokens: null, persistError: null };
    try { onBeforeSave?.(tokens); } catch {}
    let persistError = null;
    try {
      await saveTokens(tokens.token, tokens.cookie);
    } catch (e) {
      persistError = e;
    }
    try { onAfterSave?.(tokens, persistError); } catch {}
    return { tokens, persistError };
  })();

  refreshSaveInProgress = run;
  try {
    return await run;
  } finally {
    if (refreshSaveInProgress === run) refreshSaveInProgress = null;
  }
}

export function getLastExtractionError() {
  return lastExtractionError;
}

/**
 * Test seam: forget the last extraction error. A run of the extractor always
 * leaves one behind when it fails, so a test that must show Chrome was never
 * consulted clears it first and then asserts it is still empty.
 */
export function _resetExtractionErrorForTests() {
  lastExtractionError = null;
}

/**
 * One fix instruction per extraction reason code.
 *
 * Every user-facing surface (the setup wizard, slack_token_status,
 * slack_refresh_tokens, the auto-heal stuck message) reads this table instead
 * of hand-writing advice for one code and defaulting the rest. That defaulting
 * was the bug: a failure whose real cause was "no Slack cookie in any Chrome
 * profile" was answered with the AppleScript dev-flag instruction, which fixes
 * a different code and names a path the run never reached.
 *
 * Each line restates what that code's own `detail` already says. Nothing here
 * adds a new claim about the user's machine, and no two codes share a line —
 * test/extraction-fix-coverage.test.js enforces both the coverage and the
 * distinctness against the `code:` literals in this file.
 */
const EXTRACTION_FIXES = {
  auto_refresh_disabled:
    "SLACK_NO_AUTO_REFRESH is set, so the server leaves Chrome alone. Store credentials with npx -y @jtalk22/slack-mcp --setup, or unset it.",
  unsupported_platform:
    "Enter the token manually, or set SLACK_TOKEN and SLACK_COOKIE in the environment.",
  no_chrome_profiles:
    "Set SLACK_MCP_CHROME_USER_DATA_DIR to the Chrome user-data directory on this machine.",
  leveldb_no_matching_profile:
    "Sign in to Slack at app.slack.com in Chrome once, then retry. SLACK_MCP_CHROME_PROFILE pins one profile.",
  extraction_failed_all_paths:
    "Sign in to Slack at app.slack.com in Chrome once, then retry.",
  apple_events_javascript_disabled:
    "In Chrome: View > Developer > Allow JavaScript from Apple Events, then retry. Or set SLACK_MCP_EXTRACTION_MODE=leveldb to skip AppleScript.",
  chrome_not_ready:
    "Open Google Chrome with a Slack tab at app.slack.com, then retry.",
  chrome_extraction_timeout:
    "Open Slack in Chrome, then retry.",
  keychain_access_denied:
    "Grant this terminal Full Disk Access in System Settings > Privacy & Security, then retry.",
  keychain_timeout:
    "Unlock the macOS Keychain and retry, or raise SLACK_MCP_KEYCHAIN_TIMEOUT_MS.",
  keychain_lookup_failed:
    "Unlock the macOS Keychain and allow this terminal Keychain access in System Settings > Privacy & Security.",
  dpapi_timeout:
    "Retry Chrome extraction, or raise SLACK_MCP_KEYCHAIN_TIMEOUT_MS if PowerShell DPAPI decryption is slow.",
  dpapi_lookup_failed:
    "Sign in to Slack at app.slack.com in Chrome as the current Windows user so Local State holds a DPAPI cookie key, then retry.",
  node_sqlite_unavailable:
    "Run under Node.js 22.5 or newer (for built-in node:sqlite) or install sqlite3 on PATH, then retry.",
  app_bound_cookie:
    "Chrome encrypted the Slack cookie with Windows app-bound encryption (v20); paste SLACK_COOKIE manually or connect via npx -y @jtalk22/slack-mcp --setup app.",
  applescript_unavailable:
    "AppleScript runs only on macOS; unset SLACK_MCP_EXTRACTION_MODE (or set it to leveldb) on Windows and retry.",
  chrome_extraction_failed:
    "Chrome returned an error outside the known cases; the error's detail field names it. Retry, and open an issue with that detail if it repeats.",
  workspace_mismatch:
    "Sign in to the workspace matching SLACK_MCP_TEAM_ID in Chrome, then retry, or update SLACK_MCP_TEAM_ID.",
  workspace_auth_failed:
    "The session in Chrome was rejected by Slack during workspace verification. Refresh Slack in Chrome and retry.",
  workspace_validation_failed:
    "Could not reach Slack to verify SLACK_MCP_TEAM_ID. Check network connectivity and retry.",
  slack_desktop_not_found:
    "Install and sign in to the Slack desktop app, or set SLACK_MCP_DESKTOP_DATA_DIR to its data directory.",
  slack_desktop_no_session:
    "Open the Slack desktop app and sign in to your workspace once, then retry. Set SLACK_MCP_EXTRACTION_SOURCE=chrome to read Chrome instead.",
};

// Not positional: these lines are read in contexts that print no detail
// alongside them (the auto-heal stuck message, slack_token_status next_action),
// so neither may point at text that is not on the screen.
const UNKNOWN_EXTRACTION_FIX =
  "No fix is mapped for this code. Look it up in the reason-code table in docs/TROUBLESHOOTING.md.";

/**
 * The one-line fix for an extraction reason code. An unrecognized or missing
 * code falls back to "read the detail" — never to another code's advice.
 */
export function fixForExtractionCode(code) {
  return EXTRACTION_FIXES[code] || UNKNOWN_EXTRACTION_FIX;
}

/** Test seam: the full code -> fix table, for coverage assertions. */
export function _extractionFixTableForTests() {
  return { ...EXTRACTION_FIXES };
}

/**
 * Check if auto-refresh is available on this platform
 */
export function isAutoRefreshAvailable() {
  const host = extractionPlatform();
  return host === 'darwin' || host === 'win32';
}

// ============ Credential shape ============

/**
 * Whether a token and cookie make a credential this server can use: an app
 * token on its own, or a session token with its cookie. A session token with
 * no cookie is not one, and neither is an empty token.
 */
export function hasUsableCredential(token, cookie) {
  return Boolean(token) && (isAppToken(token) || Boolean(cookie));
}

/**
 * Build a credential object, or null when the pair is not usable.
 *
 * The kind comes from the token's prefix. An app token carries no cookie even
 * when one was handed in, because a cookie stored beside it (an earlier session
 * left in the Keychain, a hand-edited file) must never be sent to Slack as if
 * the two belonged together.
 */
export function credentialFrom(token, cookie, extra = {}) {
  if (!hasUsableCredential(token, cookie)) return null;
  return isAppToken(token)
    ? { token, cookie: null, kind: "app", ...extra }
    : { token, cookie, kind: "session", ...extra };
}

/**
 * Check a pair before it is written, and drop the cookie from an app token.
 * Throws for a session token with no cookie: saved, it would be a file the
 * loader refuses, reported to the caller as a success.
 */
function normalizeForSave(token, cookie) {
  if (!token) {
    const err = new Error("Cannot save an empty token.");
    err.code = "invalid_credentials";
    throw err;
  }
  if (isAppToken(token)) return { token, cookie: null };
  if (!cookie) {
    const err = new Error(
      "A browser-session token (xoxc-) is saved with its cookie (xoxd-). Only an app token (xoxp-) is saved without one."
    );
    err.code = "invalid_credentials";
    throw err;
  }
  return { token, cookie };
}

// ============ Keychain-Only Mode ============

function keychainUnavailableError() {
  const err = new Error(
    "SLACK_MCP_TOKEN_STORAGE=keychain-only requires the macOS Keychain, which is not available on this platform. " +
    "Unset SLACK_MCP_TOKEN_STORAGE, or set it to \"file\" to use the token file."
  );
  err.code = "keychain_unavailable";
  return err;
}

/**
 * Write both credentials to the Keychain and verify by reading them back.
 * Throws on any failure — in keychain-only mode there is no file backstop,
 * so an unverified write must never be reported as success.
 */
function writeKeychainVerified(token, cookie) {
  if (!keychain.available()) throw keychainUnavailableError();

  const app = isAppToken(token);
  const wroteToken = saveToKeychain("token", token);
  // An app token has no cookie to write. An earlier session's cookie is removed
  // so it does not sit beside the new credential; if the Keychain refuses, the
  // loader still ignores it, because an app token never takes a cookie.
  if (app) deleteFromKeychain("cookie");
  const wroteCookie = app ? true : saveToKeychain("cookie", cookie);
  const readToken = getFromKeychain("token", { bypassCache: true });
  const readCookie = app ? cookie : getFromKeychain("cookie", { bypassCache: true });

  if (!wroteToken || !wroteCookie || readToken !== token || readCookie !== cookie) {
    const err = new Error(
      "Keychain write could not be verified (keychain-only mode). No plaintext file was written. " +
      "Check that the Keychain is unlocked and that this process is allowed to use it, then retry."
    );
    err.code = "keychain_write_failed";
    throw err;
  }
}

/**
 * Remove the plaintext token file, failing LOUDLY if it survives. In
 * keychain-only mode a silent removal failure would mean reporting success
 * while credentials remain on disk — the exact guarantee this mode exists to
 * provide — and every subsequent load would re-attempt migration, spawning
 * `security` subprocesses on the request hot path. An already-gone file
 * (ENOENT, or another process removed it first) is success, not failure.
 */
function removePlaintextTokenFileOrThrow() {
  try {
    unlinkSync(TOKEN_FILE);
  } catch (e) {
    if (e.code === "ENOENT" || !existsSync(TOKEN_FILE)) return;
    const err = new Error(
      `keychain-only mode: credentials are safely in the Keychain, but the plaintext token file ${TOKEN_FILE} ` +
      `could not be removed (${e.message}). Delete it manually (rm "${TOKEN_FILE}") so credentials do not remain ` +
      "on disk in plaintext."
    );
    err.code = "plaintext_removal_failed";
    throw err;
  }
}

/**
 * One-time migration for keychain-only mode: import an existing plaintext
 * token file into the Keychain, then remove it — but only after both entries
 * verify by read-back (#162). On failure the file is left untouched.
 */
function migrateFileTokensToKeychain(fileTokens) {
  try {
    writeKeychainVerified(fileTokens.token, isAppToken(fileTokens.token) ? null : fileTokens.cookie);
  } catch (e) {
    const err = new Error(
      `keychain-only mode: could not migrate ${TOKEN_FILE} into the Keychain (${e.message}) ` +
      "The plaintext file was left in place. Fix Keychain access and retry, or unset SLACK_MCP_TOKEN_STORAGE."
    );
    err.code = "keychain_migration_failed";
    throw err;
  }

  // Preserve timestamp + telemetry before the file goes away.
  saveMeta({
    updated_at: fileTokens.updatedAt || new Date().toISOString(),
    last_auto_heal_attempt: fileTokens.lastAutoHealAttempt || null,
    last_auto_heal_error: fileTokens.lastAutoHealError || null,
    stuck_since: fileTokens.stuckSince || null
  });

  removePlaintextTokenFileOrThrow();
}

/**
 * Storage-backend summary for status surfaces (slack_token_status, CLI).
 * plaintext_file_present is the honest signal: in keychain-only mode it
 * should read false once migration has run.
 */
export function getStorageInfo() {
  const { mode, source } = getStorageModeDetail();
  return {
    mode,
    mode_source: source,
    // Workspace/profile namespace (#164); null = the default namespace.
    profile: ACTIVE_PROFILE || null,
    team_id: EXPECTED_TEAM_ID || null,
    keychain_available: keychain.available(),
    plaintext_file_present: existsSync(TOKEN_FILE),
    // True while this process is serving freshly extracted tokens that could
    // not be persisted (e.g. locked Keychain) — the persistent store is stale.
    unpersisted_fresh_tokens: Boolean(memoryTokens)
  };
}

// ============ Environment Credentials ============

// Browser-session pairs, under each name a client config may already carry
// them. The first is this server's own. The second is the pair
// korotovsky/slack-mcp-server reads, so a config written for that server works
// here with only its command changed. A pair is used whole: a token under one
// name is never matched with a cookie under the other.
const SESSION_PAIR_NAMES = [
  { token: "SLACK_TOKEN", cookie: "SLACK_COOKIE" },
  { token: "SLACK_MCP_XOXC_TOKEN", cookie: "SLACK_MCP_XOXD_TOKEN" }
];

// The app token (`xoxp-`) from the person's own Slack app: a token with no
// cookie. SLACK_TOKEN may carry it too, alone, so a config that already sets
// SLACK_TOKEN only has to change its value. korotovsky's server reads it from
// SLACK_MCP_XOXP_TOKEN. SLACK_MCP_XOXB_TOKEN (a bot token) is not read: a bot
// acts as the app, not as the person, which is not what these tools assume.
const OWN_TOKEN_NAME = "SLACK_TOKEN";
const APP_TOKEN_NAME = "SLACK_MCP_XOXP_TOKEN";

/**
 * Credentials from the environment, in this order:
 *
 *   1. SLACK_TOKEN with SLACK_COOKIE (a session), or SLACK_TOKEN alone when its
 *      value is an app token;
 *   2. SLACK_MCP_XOXP_TOKEN, an app token;
 *   3. SLACK_MCP_XOXC_TOKEN with SLACK_MCP_XOXD_TOKEN, a session.
 *
 * An app token wins over the other server's session pair (3) because it is the
 * one that does not expire. This server's own session pair (1) still wins over
 * an app token set under the other name, so a config that sets both keeps doing
 * what it did.
 *
 * Nothing is mixed. A token under one name is never paired with a cookie under
 * another, an app token never takes a cookie, and a value that is not an `xoxp-`
 * token is not read from SLACK_MCP_XOXP_TOKEN.
 */
export function envCredentials(env = process.env) {
  const source = "environment";

  const own = env[OWN_TOKEN_NAME];
  if (own) {
    if (isAppToken(own)) return credentialFrom(own, null, { source });
    if (env[SESSION_PAIR_NAMES[0].cookie]) {
      return credentialFrom(own, env[SESSION_PAIR_NAMES[0].cookie], { source });
    }
  }

  if (isAppToken(env[APP_TOKEN_NAME])) {
    return credentialFrom(env[APP_TOKEN_NAME], null, { source });
  }

  const other = SESSION_PAIR_NAMES[1];
  if (env[other.token] && env[other.cookie]) {
    return credentialFrom(env[other.token], env[other.cookie], { source });
  }
  return null;
}

// ============ Main Token Loader ============

/**
 * The Keychain's credential, or null. The cookie entry is looked up only for a
 * session token: an app token has none, and each lookup is a subprocess.
 */
function keychainCredential(extra, { bypassCache = false } = {}) {
  const token = getFromKeychain("token", { bypassCache });
  if (!token) return null;
  return credentialFrom(token, isAppToken(token) ? null : getFromKeychain("cookie", { bypassCache }), extra);
}

function readStoredTokensSync() {
  const fromEnv = envCredentials();
  if (fromEnv) return fromEnv;

  // Only populated while persistence is failing (see saveTokens): the freshest
  // credentials this process has seen beat the stale persisted copy, so an
  // auth-failure retry actually uses the tokens that were just extracted.
  if (memoryTokens) {
    return memoryTokens;
  }

  const mode = getStorageMode();

  if (mode === "keychain-only") {
    const meta = getMeta();
    const fromKeychain = keychainCredential({
      source: "keychain",
      updatedAt: meta.updated_at || null,
      lastAutoHealAttempt: meta.last_auto_heal_attempt || null,
      lastAutoHealError: meta.last_auto_heal_error || null,
      stuckSince: meta.stuck_since || null
    });
    if (fromKeychain) return fromKeychain;
    const legacy = getFromFile();
    return credentialFrom(legacy?.token, legacy?.cookie, {
      source: "file",
      updatedAt: legacy?.updatedAt,
      lastAutoHealAttempt: legacy?.lastAutoHealAttempt,
      lastAutoHealError: legacy?.lastAutoHealError,
      stuckSince: legacy?.stuckSince
    });
  }

  const fileTokens = getFromFile();
  const fromFile = credentialFrom(fileTokens?.token, fileTokens?.cookie, {
    source: "file",
    updatedAt: fileTokens?.updatedAt,
    lastAutoHealAttempt: fileTokens?.lastAutoHealAttempt,
    lastAutoHealError: fileTokens?.lastAutoHealError,
    stuckSince: fileTokens?.stuckSince
  });
  if (fromFile) return fromFile;

  if (mode === "auto") {
    return keychainCredential({ source: "keychain" });
  }

  return null;
}

function readKeychainWithMeta({ bypassCache = false } = {}) {
  const meta = getMeta();
  return keychainCredential({
    source: "keychain",
    updatedAt: meta.updated_at || null,
    lastAutoHealAttempt: meta.last_auto_heal_attempt || null,
    lastAutoHealError: meta.last_auto_heal_error || null,
    stuckSince: meta.stuck_since || null
  }, { bypassCache });
}

function sameCredential(a, b) {
  return Boolean(a && b) && a.token === b.token && (a.cookie ?? null) === (b.cookie ?? null);
}

async function getStoredTokens() {
  const fromEnv = envCredentials();
  if (fromEnv) return fromEnv;

  // Only populated while persistence is failing (see saveTokens): the freshest
  // credentials this process has seen beat the stale persisted copy, so an
  // auth-failure retry actually uses the tokens that were just extracted.
  if (memoryTokens) {
    return memoryTokens;
  }

  const mode = getStorageMode();

  if (mode === "keychain-only") {
    // Legacy plaintext file present? Migrate it in, verified, then remove it.
    const legacy = getFromFile();
    if (hasUsableCredential(legacy?.token, legacy?.cookie)) {
      const saveGenBefore = keychainSaveGeneration;
      const beforeKeychain = readKeychainWithMeta({ bypassCache: true });
      let legacyValid = false;
      let legacyError = null;
      try {
        await validateWorkspace(legacy.token, legacy.cookie);
        legacyValid = true;
      } catch (error) {
        legacyError = error;
      }

      if (legacyValid) {
        // Re-check before migrating: a concurrent saveTokens() (or another
        // process) may have written a newer credential while validateWorkspace
        // awaited. Leaving it in place prevents reverting to the stale file.
        const currentKeychain = readKeychainWithMeta({ bypassCache: true });
        const keychainChanged =
          keychainSaveGeneration !== saveGenBefore ||
          (currentKeychain && !sameCredential(currentKeychain, beforeKeychain));
        if (!keychainChanged) {
          migrateFileTokensToKeychain(legacy);
        }
      } else {
        // A rejected legacy file must not hide valid Keychain credentials (for
        // example after a replacement save whose plaintext removal failed).
        // Leave the rejected file untouched and validate the Keychain copy
        // independently; surface the legacy error only when no valid Keychain
        // credential is available.
        const existing = readKeychainWithMeta({ bypassCache: true });
        if (existing) {
          try {
            await validateWorkspace(existing.token, existing.cookie);
            return existing;
          } catch (existingError) {
            if (existingError?.code === "workspace_validation_failed") throw existingError;
            // Fall through to throw the legacy validation error below.
          }
        }
        throw legacyError;
      }
    }

    return readKeychainWithMeta();
  }

  return readStoredTokensSync();
}

export async function loadTokensReadOnly() {
  const credentials = await getStoredTokens();
  if (credentials) await validateWorkspace(credentials.token, credentials.cookie);
  return credentials;
}

/**
 * "app", "session", or null when no credential is stored or set. Answers from
 * what is stored; it never starts an extraction.
 */
export function credentialKind() {
  return readStoredTokensSync()?.kind ?? null;
}

export async function loadTokens(forceRefresh = false, logger = console, options = {}) {
  const { autoExtract = true } = options;
  if (!forceRefresh) {
    try {
      const storedTokens = await loadTokensReadOnly();
      if (storedTokens) return storedTokens;
    } catch (error) {
      // An explicitly supplied environment pair or app token must be corrected
      // by its owner. Network failures also must not trigger extraction.
      if (
        !autoExtract ||
        autoRefreshDisabled() ||
        envCredentials() ||
        credentialKind() === "app" ||
        !["workspace_mismatch", "workspace_auth_failed"].includes(error.code)
      ) {
        throw error;
      }
    }
  } else if (credentialKind() === "app") {
    // An app token does not rotate, so a forced refresh has nothing to do, and
    // a browser session extracted from Chrome must never be saved over it.
    return await loadTokensReadOnly();
  }

  if (!autoExtract || autoRefreshDisabled()) return null;

  logger.error?.("Attempting Chrome / Slack Desktop auto-extraction...");
  const { tokens: extractedTokens, persistError } = await refreshSessionTokens();
  if (extractedTokens) {
    const sourceLabel = extractedTokens.source === "slack-desktop" ? "Slack Desktop" : "Chrome";
    logger.error?.(`Successfully extracted tokens from ${sourceLabel}!`);
    // Persistence failure (e.g. locked Keychain in keychain-only mode) must
    // not discard a successful extraction — the session proceeds in memory
    // and the next call re-extracts.
    if (persistError) {
      logger.error?.(`Extracted tokens could not be persisted: ${persistError.message}`);
    }
    return {
      token: extractedTokens.token,
      cookie: extractedTokens.cookie,
      kind: "session",
      source: extractedTokens.source === "slack-desktop" ? "slack-desktop-auto" : "chrome-auto"
    };
  }

  if (lastExtractionError?.code === "apple_events_javascript_disabled") {
    logger.error?.(lastExtractionError.message);
    logger.error?.(lastExtractionError.detail);
  }

  return null;
}

async function saveTokensUnlocked(token, cookie) {
  ({ token, cookie } = normalizeForSave(token, cookie));
  // Validate before any write or in-memory fallback, including manual setup.
  await validateWorkspace(token, cookie);
  const mode = getStorageMode();
  keychainReadCache.clear();

  try {
    if (mode === "keychain-only") {
      writeKeychainVerified(token, cookie);
      keychainSaveGeneration += 1;
      saveMeta({ updated_at: new Date().toISOString() });
      // A refresh must never resurrect the plaintext file; removal happens
      // strictly after the verified Keychain write above, and a removal
      // failure is loud — never a silent plaintext leftover.
      if (existsSync(TOKEN_FILE)) {
        removePlaintextTokenFileOrThrow();
      }
    } else {
      saveToFile(token, cookie);
      if (mode === "auto") {
        saveToKeychain("token", token);
        if (cookie) saveToKeychain("cookie", cookie);
        else deleteFromKeychain("cookie");
      }
    }
    // Persistence succeeded: the persistent store is authoritative again, and
    // refreshes written by other processes must be visible on the next load.
    memoryTokens = null;
    keychainReadCache.clear();
  } catch (e) {
    keychainReadCache.clear();
    if (e.code === "plaintext_removal_failed") {
      // The credentials DID reach the Keychain — only the plaintext cleanup
      // failed. The persistent store is current, so no memory fallback:
      // holding one would misreport unpersisted_fresh_tokens.
      memoryTokens = null;
    } else {
      // Persistence failed: keep the freshest credentials available to this
      // process so the session (and the auth-failure retry) can proceed,
      // then rethrow so callers report the failure honestly.
      memoryTokens = {
        token,
        cookie,
        kind: cookie ? "session" : "app",
        source: "memory",
        updatedAt: new Date().toISOString()
      };
    }
    throw e;
  }
}

export async function saveTokens(token, cookie) {
  const run = saveQueue.then(
    () => saveTokensUnlocked(token, cookie),
    () => saveTokensUnlocked(token, cookie)
  );
  // Keep subsequent callers moving even if this save fails.
  saveQueue = run.then(() => {}, () => {});
  return run;
}

export { TOKEN_FILE, META_FILE, KEYCHAIN_SERVICE, ACTIVE_PROFILE, EXPECTED_TEAM_ID };
