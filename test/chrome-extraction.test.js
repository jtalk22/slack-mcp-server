import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir, platform } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { pbkdf2Sync, createCipheriv, randomBytes } from "node:crypto";

// Chrome credential extraction was untestable before #168: every failure
// collapsed to null and the pipeline needed a real Chrome install. This rig
// builds a synthetic Chrome estate — a REAL SQLite cookie DB holding a
// genuine v10 AES-128-CBC-encrypted cookie, and a REAL LevelDB-style log with
// a cached xoxc token — and drives the actual extraction code with only the
// Safe Storage Keychain lookup faked. It proves the #168 fixes: one Keychain
// lookup per run (not per profile), fatal Keychain failures abort instead of
// prompt-storming, and every failure names its cause.

const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-chrome-test-"));
process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
delete process.env.SLACK_TOKEN;
delete process.env.SLACK_COOKIE;
delete process.env.SLACK_MCP_XOXC_TOKEN;
delete process.env.SLACK_MCP_XOXD_TOKEN;

const {
  extractFromChrome,
  getLastExtractionError,
  _setSafeStorageAdapterForTests,
  _setExtractionPlatformForTests,
  _setWindowsKeyAdapterForTests,
  _extractCookieForProfileForTests,
} = await import("../lib/token-store.js");

let HAS_NODE_SQLITE = false;
try {
  await import("node:sqlite");
  HAS_NODE_SQLITE = true;
} catch {}

const PASSWORD = "test-safe-storage-password";
const COOKIE_VALUE = "xoxd-e2e-extraction-cookie";
const CACHED_TOKEN = "xoxc-1111-2222-3333-" + "a".repeat(40);

const HAS_SQLITE = spawnSync("sqlite3", ["--version"], { stdio: "ignore" }).status === 0;
const IS_MACOS = platform() === "darwin";

function encryptV10(value, password) {
  const key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
  const ciphertext = Buffer.concat([cipher.update(value, "utf-8"), cipher.final()]);
  return Buffer.concat([Buffer.from("v10"), ciphertext]);
}

function encryptWindowsV10(value, key) {
  const nonce = Buffer.alloc(12, 7);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(value, "utf-8"), cipher.final()]);
  return Buffer.concat([Buffer.from("v10"), nonce, ciphertext, cipher.getAuthTag()]);
}

async function writeCookieDb(cookiePath, hex) {
  mkdirSync(dirname(cookiePath), { recursive: true });
  if (HAS_NODE_SQLITE) {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(cookiePath);
    db.exec("CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB);");
    db.prepare("INSERT INTO cookies (host_key, name, encrypted_value) VALUES (?, ?, ?)").run(
      ".slack.com",
      "d",
      Buffer.from(hex, "hex")
    );
    db.close();
    return;
  }
  execFileSync("sqlite3", [
    cookiePath,
    "CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB);" +
    `INSERT INTO cookies VALUES ('.slack.com', 'd', X'${hex}');`
  ]);
}

/** Build a profile dir with a real cookie DB; optionally a LevelDB token log. */
function buildProfile(base, name, { cookie = true, token = false, password = PASSWORD } = {}) {
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  if (cookie) {
    const blob = encryptV10(COOKIE_VALUE, password).toString("hex");
    execFileSync("sqlite3", [join(dir, "Cookies"),
      "CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB);" +
      `INSERT INTO cookies VALUES ('.slack.com', 'd', X'${blob}');`
    ]);
  }
  if (token) {
    const ldb = join(dir, "Local Storage", "leveldb");
    mkdirSync(ldb, { recursive: true });
    writeFileSync(join(ldb, "000003.log"), Buffer.from(`junk-prefix ${CACHED_TOKEN} junk-suffix`, "binary"));
  }
  return dir;
}

function fakeSafeStorage({ password = PASSWORD, fail = null } = {}) {
  return {
    calls: 0,
    getKey() {
      this.calls++;
      if (fail === "timeout") throw Object.assign(new Error("spawnSync security ETIMEDOUT"), { killed: true });
      if (fail === "denied") throw new Error("security: SecKeychainSearchCopyNext");
      return password;
    },
  };
}

function chromeBase() {
  const base = mkdtempSync(join(tmpdir(), "slack-mcp-chrome-base-"));
  process.env.SLACK_MCP_CHROME_USER_DATA_DIR = base;
  return base;
}

beforeEach(() => {
  _setSafeStorageAdapterForTests(null);
  _setExtractionPlatformForTests(null);
  _setWindowsKeyAdapterForTests(null);
  delete process.env.SLACK_MCP_CHROME_USER_DATA_DIR;
  delete process.env.SLACK_MCP_CHROME_PROFILE;
  delete process.env.SLACK_MCP_EXTRACTION_MODE;
  delete process.env.SLACK_MCP_KEYCHAIN_TIMEOUT_MS;
});

// ---------- profile-level taxonomy (any OS with sqlite3) ----------

test("cookie extraction decrypts a real v10 blob and names every failure cause", { skip: !HAS_SQLITE }, () => {
  const base = chromeBase();
  const adapter = fakeSafeStorage();
  _setSafeStorageAdapterForTests(adapter);

  // Success: real SQLite DB, real AES round-trip.
  const good = buildProfile(base, "Good");
  assert.deepEqual(_extractCookieForProfileForTests(good), { cookie: COOKIE_VALUE, reason: null });

  // Missing DB and empty DB name their causes instead of returning bare null.
  assert.equal(_extractCookieForProfileForTests(join(base, "Missing")).reason, "no_cookie_db");
  const empty = join(base, "Empty");
  mkdirSync(empty, { recursive: true });
  execFileSync("sqlite3", [join(empty, "Cookies"), "CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB);"]);
  assert.equal(_extractCookieForProfileForTests(empty).reason, "no_slack_cookie_row");
});

test("the Safe Storage key is looked up once and cached across profiles", { skip: !HAS_SQLITE }, () => {
  const base = chromeBase();
  const adapter = fakeSafeStorage();
  _setSafeStorageAdapterForTests(adapter);

  const a = buildProfile(base, "ProfileA");
  const b = buildProfile(base, "ProfileB");

  assert.equal(_extractCookieForProfileForTests(a).cookie, COOKIE_VALUE);
  assert.equal(_extractCookieForProfileForTests(b).cookie, COOKIE_VALUE);
  assert.equal(adapter.calls, 1, "second profile must reuse the cached key — one Keychain hit per run");
});

test("a decrypt failure refetches the key once, then reports cookie_decrypt_failed", { skip: !HAS_SQLITE }, () => {
  const base = chromeBase();
  const adapter = fakeSafeStorage({ password: "wrong-password" });
  _setSafeStorageAdapterForTests(adapter);

  const dir = buildProfile(base, "ReKeyed"); // encrypted with PASSWORD, adapter serves wrong-password
  const result = _extractCookieForProfileForTests(dir);
  assert.equal(result.reason, "cookie_decrypt_failed");
  assert.equal(adapter.calls, 2, "exactly one forced refresh after a decrypt failure — no retry storm");
});

test("a Keychain lookup failure is classified, not swallowed", { skip: !HAS_SQLITE }, () => {
  const base = chromeBase();
  _setSafeStorageAdapterForTests(fakeSafeStorage({ fail: "timeout" }));
  assert.equal(_extractCookieForProfileForTests(buildProfile(base, "T")).reason, "keychain_timeout");

  _setSafeStorageAdapterForTests(fakeSafeStorage({ fail: "denied" }));
  assert.equal(_extractCookieForProfileForTests(buildProfile(base, "D")).reason, "keychain_lookup_failed");
});

// ---------- full pipeline (macOS only: the pipeline is platform-gated) ----------

test("full extraction succeeds end-to-end from a synthetic Chrome estate", { skip: !IS_MACOS || !HAS_SQLITE }, async () => {
  const base = chromeBase();
  process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { NoToken: {}, Full: {} } } }));
  const adapter = fakeSafeStorage();
  _setSafeStorageAdapterForTests(adapter);

  buildProfile(base, "NoToken", { cookie: true, token: false });
  buildProfile(base, "Full", { cookie: true, token: true });

  const result = await extractFromChrome();
  assert.ok(result, `extraction failed: ${JSON.stringify(getLastExtractionError())}`);
  assert.equal(result.token, CACHED_TOKEN);
  assert.equal(result.cookie, COOKIE_VALUE);
  assert.equal(result.extraction_mode, "leveldb");
  assert.equal(adapter.calls, 1, "one Keychain lookup even when multiple profiles decrypt");
});

test("a fatal Keychain failure aborts the run — no per-profile prompt storm", { skip: !IS_MACOS || !HAS_SQLITE }, async () => {
  const base = chromeBase();
  process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { A: {}, B: {}, C: {} } } }));
  const adapter = fakeSafeStorage({ fail: "timeout" });
  _setSafeStorageAdapterForTests(adapter);

  for (const name of ["A", "B", "C"]) buildProfile(base, name);

  const result = await extractFromChrome();
  assert.equal(result, null);
  assert.equal(getLastExtractionError().code, "keychain_timeout");
  assert.match(getLastExtractionError().detail, /SLACK_MCP_KEYCHAIN_TIMEOUT_MS/);
  assert.equal(adapter.calls, 1, "three profiles must not mean three slow Keychain attempts");
});

test("per-profile failure reasons surface in the final extraction error", { skip: !IS_MACOS || !HAS_SQLITE }, async () => {
  const base = chromeBase();
  process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { OnlyCookie: {} } } }));
  _setSafeStorageAdapterForTests(fakeSafeStorage());

  buildProfile(base, "OnlyCookie", { cookie: true, token: false });

  assert.equal((await extractFromChrome()), null);
  const err = getLastExtractionError();
  assert.equal(err.code, "leveldb_no_matching_profile");
  assert.match(err.detail, /OnlyCookie: cookie ok, no cached xoxc token/);
});

// ---------- Windows DPAPI (v10) extraction (#328) ----------

test("windows extraction decrypts a DPAPI v10 cookie from Network/Cookies", { skip: !HAS_NODE_SQLITE && !HAS_SQLITE }, async () => {
  const key = randomBytes(32);
  const base = chromeBase();
  process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { Default: {} } } }));
  _setExtractionPlatformForTests("win32");
  let keyCalls = 0;
  _setWindowsKeyAdapterForTests({ getKey() { keyCalls++; return key; } });

  const dir = buildProfile(base, "Default", { cookie: false, token: true });
  await writeCookieDb(join(dir, "Network", "Cookies"), encryptWindowsV10(COOKIE_VALUE, key).toString("hex"));

  const result = await extractFromChrome();
  assert.ok(result, `extraction failed: ${JSON.stringify(getLastExtractionError())}`);
  assert.equal(result.token, CACHED_TOKEN);
  assert.equal(result.cookie, COOKIE_VALUE);
  assert.equal(result.extraction_mode, "leveldb");
  assert.equal(keyCalls, 1);
});

test("windows DPAPI key is cached across profiles and refetched once on decrypt mismatch", { skip: !HAS_NODE_SQLITE && !HAS_SQLITE }, async () => {
  const goodKey = randomBytes(32);
  const wrongKey = randomBytes(32);
  const base = chromeBase();
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { A: {}, B: {} } } }));
  _setExtractionPlatformForTests("win32");

  let calls = 0;
  _setWindowsKeyAdapterForTests({ getKey() { calls++; return goodKey; } });
  const a = buildProfile(base, "A", { cookie: false });
  const b = buildProfile(base, "B", { cookie: false });
  await writeCookieDb(join(a, "Network", "Cookies"), encryptWindowsV10(COOKIE_VALUE, goodKey).toString("hex"));
  await writeCookieDb(join(b, "Network", "Cookies"), encryptWindowsV10(COOKIE_VALUE, goodKey).toString("hex"));

  assert.equal(_extractCookieForProfileForTests(a).cookie, COOKIE_VALUE);
  assert.equal(_extractCookieForProfileForTests(b).cookie, COOKIE_VALUE);
  assert.equal(calls, 1, "cached DPAPI key should be reused across profiles");

  calls = 0;
  _setWindowsKeyAdapterForTests({ getKey() { calls++; return wrongKey; } });
  assert.equal(_extractCookieForProfileForTests(a).reason, "cookie_decrypt_failed");
  assert.equal(calls, 2, "decrypt mismatch should force exactly one key refresh");
});

test("windows app-bound v20 cookies are refused without invoking DPAPI", { skip: !HAS_NODE_SQLITE && !HAS_SQLITE }, async () => {
  const base = chromeBase();
  process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { Default: {} } } }));
  _setExtractionPlatformForTests("win32");
  _setWindowsKeyAdapterForTests({ getKey() { throw new Error("DPAPI should not be called for v20"); } });

  const dir = buildProfile(base, "Default", { cookie: false, token: true });
  await writeCookieDb(join(dir, "Cookies"), Buffer.concat([Buffer.from("v20"), Buffer.alloc(32, 1)]).toString("hex"));

  assert.equal(await extractFromChrome(), null);
  assert.equal(getLastExtractionError().code, "app_bound_cookie");
});

test("windows fatal DPAPI timeout aborts multi-profile scan after one attempt", { skip: !HAS_NODE_SQLITE && !HAS_SQLITE }, async () => {
  const key = randomBytes(32);
  const base = chromeBase();
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { A: {}, B: {} } } }));
  _setExtractionPlatformForTests("win32");
  let calls = 0;
  _setWindowsKeyAdapterForTests({
    getKey() {
      calls++;
      throw Object.assign(new Error("spawnSync powershell.exe ETIMEDOUT"), { killed: true });
    }
  });

  const a = buildProfile(base, "A", { cookie: false, token: true });
  const b = buildProfile(base, "B", { cookie: false, token: true });
  await writeCookieDb(join(a, "Network", "Cookies"), encryptWindowsV10(COOKIE_VALUE, key).toString("hex"));
  await writeCookieDb(join(b, "Network", "Cookies"), encryptWindowsV10(COOKIE_VALUE, key).toString("hex"));

  assert.equal(await extractFromChrome(), null);
  assert.equal(getLastExtractionError().code, "dpapi_timeout");
  assert.equal(calls, 1);
});

test("windows reports applescript_unavailable when SLACK_MCP_EXTRACTION_MODE=applescript", async () => {
  const base = chromeBase();
  process.env.SLACK_MCP_EXTRACTION_MODE = "applescript";
  writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { Default: {} } } }));
  _setExtractionPlatformForTests("win32");

  assert.equal(await extractFromChrome(), null);
  assert.equal(getLastExtractionError().code, "applescript_unavailable");
});
