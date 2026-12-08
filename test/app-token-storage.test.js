import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// An app token (xoxp-) is stored with no cookie, in every storage mode, and a
// session token with no cookie is still refused. token-store computes its paths
// from homedir() at import time, so the sandbox HOME is set before it loads;
// node --test runs each file in its own process.
const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-app-storage-test-"));
const EMPTY_CHROME = mkdtempSync(join(tmpdir(), "slack-mcp-app-storage-chrome-"));
process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
// If anything here reached for Chrome it would find nothing, and say so in
// getLastExtractionError(); no real profile or Keychain is ever read.
process.env.SLACK_MCP_CHROME_USER_DATA_DIR = EMPTY_CHROME;
process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
for (const name of [
  "SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXC_TOKEN", "SLACK_MCP_XOXD_TOKEN",
  "SLACK_MCP_XOXP_TOKEN", "SLACK_MCP_TOKEN_STORAGE", "SLACK_MCP_PROFILE",
]) delete process.env[name];

const {
  saveTokens,
  loadTokens,
  loadTokensReadOnly,
  credentialKind,
  getLastExtractionError,
  _setKeychainAdapterForTests,
  _resetMemoryTokensForTests,
  TOKEN_FILE,
  META_FILE,
} = await import("../lib/token-store.js");

const APP = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION = "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const COOKIE = "xoxd-test-cookie-value";

function fakeKeychain({ failSet = false, lieOnGet = false, canDelete = true } = {}) {
  const store = new Map();
  const calls = { get: 0, set: 0, delete: 0 };
  const adapter = {
    store,
    calls,
    available: () => true,
    get(key) { calls.get += 1; return lieOnGet ? null : (store.get(key) ?? null); },
    set(key, value) {
      calls.set += 1;
      if (failSet) return false;
      store.set(key, value);
      return true;
    },
  };
  if (canDelete) adapter.delete = (key) => { calls.delete += 1; return store.delete(key); };
  return adapter;
}

const logger = { error() {} };

beforeEach(() => {
  delete process.env.SLACK_MCP_TOKEN_STORAGE;
  for (const name of ["SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN", "SLACK_MCP_XOXC_TOKEN", "SLACK_MCP_XOXD_TOKEN"]) {
    delete process.env[name];
  }
  _setKeychainAdapterForTests(null);
  _resetMemoryTokensForTests();
  for (const f of [TOKEN_FILE, META_FILE]) {
    try { rmSync(f, { recursive: true, force: true }); } catch {}
  }
});

afterEach(() => {
  _setKeychainAdapterForTests(null);
});

// ---------- a round trip in each of the three modes ----------

test("file mode: an app token round-trips with no cookie, and the Keychain is never touched", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  const kc = fakeKeychain();
  _setKeychainAdapterForTests(kc);

  await saveTokens(APP, null);

  const onDisk = JSON.parse(readFileSync(TOKEN_FILE, "utf-8"));
  assert.equal(onDisk.SLACK_TOKEN, APP);
  assert.equal("SLACK_COOKIE" in onDisk, false, "no cookie key is written");
  assert.deepEqual(kc.calls, { get: 0, set: 0, delete: 0 }, "file mode leaves the Keychain alone");

  const creds = await loadTokensReadOnly();
  assert.equal(creds.kind, "app");
  assert.equal(creds.token, APP);
  assert.equal(creds.cookie, null);
  assert.equal(creds.source, "file");
  assert.equal(credentialKind(), "app");
});

test("auto mode: an app token goes to the file and the Keychain, with no cookie in either", async () => {
  const kc = fakeKeychain();
  _setKeychainAdapterForTests(kc);

  await saveTokens(APP, null);

  assert.equal(JSON.parse(readFileSync(TOKEN_FILE, "utf-8")).SLACK_TOKEN, APP);
  assert.equal(kc.store.get("token"), APP);
  assert.equal(kc.store.has("cookie"), false);

  // From the file first, as before.
  assert.equal((await loadTokensReadOnly()).kind, "app");
  // And from the Keychain alone once the file is gone.
  rmSync(TOKEN_FILE);
  const fromKeychain = await loadTokensReadOnly();
  assert.equal(fromKeychain.kind, "app");
  assert.equal(fromKeychain.source, "keychain");
  assert.equal(fromKeychain.cookie, null);
});

test("keychain-only mode: an app token is verified in the Keychain, and no file is written", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  const kc = fakeKeychain();
  _setKeychainAdapterForTests(kc);

  await saveTokens(APP, null);

  assert.equal(existsSync(TOKEN_FILE), false, "no plaintext file");
  assert.equal(kc.store.get("token"), APP);
  assert.equal(kc.store.has("cookie"), false);
  assert.ok(JSON.parse(readFileSync(META_FILE, "utf-8")).updated_at, "the timestamp goes to the sidecar");

  const creds = await loadTokensReadOnly();
  assert.equal(creds.kind, "app");
  assert.equal(creds.source, "keychain");
  assert.equal(creds.cookie, null);
  assert.ok(creds.updatedAt);
});

test("keychain-only mode: an app token whose write cannot be verified is an error, as a session's is", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  _setKeychainAdapterForTests(fakeKeychain({ failSet: true }));
  await assert.rejects(() => saveTokens(APP, null), (e) => e.code === "keychain_write_failed");
  assert.equal(existsSync(TOKEN_FILE), false);

  _setKeychainAdapterForTests(fakeKeychain({ lieOnGet: true }));
  await assert.rejects(() => saveTokens(APP, null), (e) => e.code === "keychain_write_failed");
});

test("keychain-only mode: a legacy file holding an app token is migrated in and removed", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  const kc = fakeKeychain();
  _setKeychainAdapterForTests(kc);
  writeFileSync(TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: APP, updated_at: "2026-11-01T00:00:00.000Z" }));

  const creds = await loadTokensReadOnly();

  assert.equal(creds.kind, "app");
  assert.equal(creds.source, "keychain");
  assert.equal(kc.store.get("token"), APP);
  assert.equal(existsSync(TOKEN_FILE), false, "the plaintext file is gone after the verified migration");
});

test("when persistence fails, the app token is still served from memory as an app token", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  _setKeychainAdapterForTests(fakeKeychain({ failSet: true }));
  await assert.rejects(() => saveTokens(APP, null), (e) => e.code === "keychain_write_failed");

  const creds = await loadTokensReadOnly();
  assert.equal(creds.kind, "app");
  assert.equal(creds.cookie, null);
  assert.equal(creds.source, "memory");
});

// ---------- an app token never inherits a cookie ----------

test("saving an app token over a session leaves no cookie in the file or the Keychain", async () => {
  const kc = fakeKeychain();
  _setKeychainAdapterForTests(kc);
  await saveTokens(SESSION, COOKIE);
  assert.equal(kc.store.get("cookie"), COOKIE);

  await saveTokens(APP, null);

  assert.equal("SLACK_COOKIE" in JSON.parse(readFileSync(TOKEN_FILE, "utf-8")), false);
  assert.equal(kc.store.has("cookie"), false, "the earlier session's cookie is removed from the Keychain");
  assert.equal((await loadTokensReadOnly()).kind, "app");
});

test("keychain-only mode: saving an app token over a session removes the session's cookie from the Keychain", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  const kc = fakeKeychain();
  _setKeychainAdapterForTests(kc);
  await saveTokens(SESSION, COOKIE);
  assert.equal(kc.store.get("cookie"), COOKIE);

  await saveTokens(APP, null);

  assert.equal(kc.store.get("token"), APP);
  assert.equal(kc.store.has("cookie"), false, "the old cookie does not sit beside the new credential");
  assert.equal(existsSync(TOKEN_FILE), false);
});

test("a cookie handed in with an app token is dropped, not stored", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  await saveTokens(APP, COOKIE);
  assert.equal("SLACK_COOKIE" in JSON.parse(readFileSync(TOKEN_FILE, "utf-8")), false);
  assert.equal((await loadTokensReadOnly()).cookie, null);
});

test("a cookie left in the Keychain beside an app token is never loaded with it", async () => {
  // An adapter that cannot delete: the stale session cookie stays put.
  const kc = fakeKeychain({ canDelete: false });
  _setKeychainAdapterForTests(kc);
  kc.store.set("cookie", COOKIE);
  await saveTokens(APP, null);
  assert.equal(kc.store.get("cookie"), COOKIE, "the fake could not remove it");

  rmSync(TOKEN_FILE);
  const creds = await loadTokensReadOnly();
  assert.equal(creds.kind, "app");
  assert.equal(creds.cookie, null, "the kind comes from the token, so the stale cookie is ignored");
});

test("a hand-edited file with a cookie beside an app token loads as an app token with no cookie", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  writeFileSync(TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: APP, SLACK_COOKIE: COOKIE }));
  const creds = await loadTokensReadOnly();
  assert.equal(creds.kind, "app");
  assert.equal(creds.cookie, null);
});

test("saving a session over an app token replaces it whole", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  await saveTokens(APP, null);
  await saveTokens(SESSION, COOKIE);
  const creds = await loadTokensReadOnly();
  assert.equal(creds.kind, "session");
  assert.equal(creds.token, SESSION);
  assert.equal(creds.cookie, COOKIE);
});

// ---------- nothing looser: a session token with no cookie stays invalid ----------

test("a session token with no cookie is refused at save, and nothing is written", async () => {
  for (const mode of ["file", "auto", "keychain-only"]) {
    process.env.SLACK_MCP_TOKEN_STORAGE = mode;
    const kc = fakeKeychain();
    _setKeychainAdapterForTests(kc);
    for (const cookie of [null, undefined, ""]) {
      await assert.rejects(() => saveTokens(SESSION, cookie), (e) => e.code === "invalid_credentials", `${mode} / ${JSON.stringify(cookie)}`);
    }
    assert.equal(existsSync(TOKEN_FILE), false, `${mode}: no file`);
    assert.equal(kc.store.size, 0, `${mode}: nothing in the Keychain`);
  }
  await assert.rejects(() => saveTokens("", COOKIE), (e) => e.code === "invalid_credentials");
});

test("a stored session token with no cookie is not a credential, in each place it could be stored", async () => {
  // file
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  writeFileSync(TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: SESSION }));
  assert.equal(await loadTokensReadOnly(), null);
  assert.equal(credentialKind(), null);

  // auto: the Keychain fallback
  process.env.SLACK_MCP_TOKEN_STORAGE = "auto";
  rmSync(TOKEN_FILE);
  const kc = fakeKeychain();
  kc.store.set("token", SESSION);
  _setKeychainAdapterForTests(kc);
  assert.equal(await loadTokensReadOnly(), null);

  // keychain-only
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  assert.equal(await loadTokensReadOnly(), null);

  // keychain-only: a legacy file of the same shape is not migrated either
  writeFileSync(TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: SESSION }));
  assert.equal(await loadTokensReadOnly(), null);
  assert.equal(existsSync(TOKEN_FILE), true, "an unusable file is left alone, not 'migrated' into nothing");
});

// ---------- a refresh never replaces an app token ----------

test("loadTokens(true) hands back the stored app token and never reaches for Chrome", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  await saveTokens(APP, null);
  const before = readFileSync(TOKEN_FILE, "utf-8");

  const creds = await loadTokens(true, logger);

  assert.equal(creds.kind, "app");
  assert.equal(creds.token, APP);
  assert.equal(getLastExtractionError(), null, "extractFromChrome never ran");
  assert.equal(readFileSync(TOKEN_FILE, "utf-8"), before, "the stored token is untouched");
});

test("loadTokens(true) hands back an app token set in the environment, too", async () => {
  process.env.SLACK_MCP_XOXP_TOKEN = APP;
  const creds = await loadTokens(true, logger);
  assert.equal(creds.kind, "app");
  assert.equal(creds.source, "environment");
  assert.equal(getLastExtractionError(), null);
});

test("the instrument works: with a session or nothing stored, a forced refresh does reach for Chrome", async () => {
  // The planted positive for the two assertions above. Nothing is stored, the
  // Chrome directory is empty, so the extraction fails and records why.
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  assert.equal(await loadTokens(true, logger), null);
  assert.notEqual(getLastExtractionError(), null, "an extraction run leaves its error behind");

  await saveTokens(SESSION, COOKIE);
  assert.equal(await loadTokens(true, logger), null, "a stored session is not an app token, so the refresh goes to Chrome");
  assert.notEqual(getLastExtractionError(), null);
});

test("an app token in the environment beats a stored session; a stored app token beats nothing", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  await saveTokens(SESSION, COOKIE);
  process.env.SLACK_MCP_XOXP_TOKEN = APP;
  assert.equal((await loadTokensReadOnly()).token, APP);
  assert.equal((await loadTokensReadOnly()).source, "environment");
  delete process.env.SLACK_MCP_XOXP_TOKEN;
  assert.equal((await loadTokensReadOnly()).kind, "session");
});
