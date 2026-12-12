import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, platform } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { pbkdf2Sync, createCipheriv } from "node:crypto";

// Sandbox HOME before loading token-store so nothing touches real user files.
const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-p0-test-"));
const EMPTY_CHROME = mkdtempSync(join(tmpdir(), "slack-mcp-p0-chrome-"));
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = join(ROOT, "src", "server.js");

process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
process.env.SLACK_MCP_CHROME_USER_DATA_DIR = EMPTY_CHROME;
process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
process.env.SLACK_MCP_MIN_REQUEST_INTERVAL_MS = "0";
process.env.SLACK_MCP_APP_MIN_REQUEST_INTERVAL_MS = "0";
process.env.SLACK_MCP_TOKEN_STORAGE = "file";
for (const key of [
  "SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN",
  "SLACK_MCP_XOXC_TOKEN", "SLACK_MCP_XOXD_TOKEN",
  "SLACK_MCP_REFRESH_TOKEN", "SLACK_REFRESH_TOKEN",
  "SLACK_MCP_CLIENT_ID", "SLACK_CLIENT_ID",
  "SLACK_MCP_CLIENT_SECRET", "SLACK_CLIENT_SECRET",
  "SLACK_MCP_TEAM_ID", "SLACK_MCP_DESKTOP_DATA_DIR", "SLACK_MCP_EXTRACTION_SOURCE",
]) {
  delete process.env[key];
}

const store = await import("../lib/token-store.js");
const client = await import("../lib/slack-client.js");
const handlers = await import("../lib/handlers.js");
const oauth = await import("../lib/oauth-refresh.js");
const { runStartupDiagnostics } = await import("../src/server.js");
const { isAuthDeath } = await import("../lib/lifeboat.js");

const SESSION_1 = "xoxc-1111-2222-3333-" + "a".repeat(40);
const SESSION_2 = "xoxc-1111-2222-3333-" + "b".repeat(40);
const COOKIE_1 = "xoxd-p0-cookie-1";
const COOKIE_2 = "xoxd-p0-cookie-2";
const ROTATING_1 = "xoxe.xoxp-1-1111-2222-" + "c".repeat(32);
const ROTATING_2 = "xoxe.xoxp-1-1111-2222-" + "d".repeat(32);
const REFRESH_1 = "xoxe-1-refresh-p0-1";
const REFRESH_2 = "xoxe-1-refresh-p0-2";
const originalFetch = globalThis.fetch;
const quiet = { error() {} };
const HAS_SQLITE = spawnSync("sqlite3", ["--version"], { stdio: "ignore" }).status === 0;
const IS_MACOS = platform() === "darwin";

function makeCountingKeychain(initial = {}) {
  const map = new Map(Object.entries(initial));
  const counts = { get: 0, set: 0, delete: 0, getByKey: {}, setByKey: {} };
  return {
    map,
    counts,
    available: () => true,
    get(key) {
      counts.get += 1;
      counts.getByKey[key] = (counts.getByKey[key] || 0) + 1;
      return map.get(key) ?? null;
    },
    set(key, value) {
      counts.set += 1;
      counts.setByKey[key] = (counts.setByKey[key] || 0) + 1;
      map.set(key, value);
      return true;
    },
    delete(key) {
      counts.delete += 1;
      map.delete(key);
      return true;
    },
  };
}

beforeEach(() => {
  globalThis.fetch = originalFetch;
  store._setKeychainAdapterForTests(null);
  store._setKeychainCacheTtlForTests(null);
  store._setSafeStorageAdapterForTests(null);
  store._setExtractionPlatformForTests(null);
  store._resetMemoryTokensForTests();
  store._resetExtractionErrorForTests();
  oauth._resetOAuthRefreshForTests();
  client.clearIdentityCaches();
  client._resetHealthCheckDebounceForTests();
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  process.env.SLACK_MCP_CHROME_USER_DATA_DIR = EMPTY_CHROME;
  delete process.env.SLACK_MCP_DESKTOP_DATA_DIR;
  delete process.env.SLACK_MCP_EXTRACTION_SOURCE;
  for (const key of [
    "SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN",
    "SLACK_MCP_REFRESH_TOKEN", "SLACK_MCP_CLIENT_ID", "SLACK_MCP_CLIENT_SECRET",
  ]) {
    delete process.env[key];
  }
  for (const file of [store.TOKEN_FILE, store.META_FILE, oauth.OAUTH_GRANT_FILE]) {
    try { rmSync(file, { force: true }); } catch {}
  }
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ---------- 1. Non-blocking startup + timeout-bounded health telemetry ----------

test("runStartupDiagnostics bounds slow health telemetry with timeoutMs instead of hanging", async () => {
  const logs = [];
  const start = Date.now();
  let slowTimer = null;
  try {
    const result = await runStartupDiagnostics({
      loadCreds: async () => ({ token: SESSION_1, cookie: COOKIE_1, kind: "session", source: "file" }),
      checkHealth: () => new Promise((resolve) => { slowTimer = setTimeout(resolve, 5000); }),
      timeoutMs: 40,
      logger: { error: (...args) => logs.push(args.join(" ")) },
      onFatalError: () => { throw new Error("should not be fatal"); },
    });
    const elapsed = Date.now() - start;
    assert.equal(result.status, "timeout");
    assert.ok(elapsed < 1000, `expected bounded timeout, took ${elapsed}ms`);
    assert.ok(logs.some((l) => /timed out/i.test(l)));
  } finally {
    if (slowTimer) clearTimeout(slowTimer);
  }
});

test("runStartupDiagnostics invokes onFatalError on non-workspace fatal errors and preserves recovery on workspace_ errors", async () => {
  const workspaceLogs = [];
  let fatalCalled = false;
  const wsRes = await runStartupDiagnostics({
    loadCreds: async () => { throw Object.assign(new Error("wrong workspace"), { code: "workspace_mismatch" }); },
    timeoutMs: 50,
    logger: { error: (...args) => workspaceLogs.push(args.join(" ")) },
    onFatalError: () => { fatalCalled = true; },
  });
  assert.equal(wsRes.status, "missing");
  assert.equal(fatalCalled, false);
  assert.ok(workspaceLogs.some((l) => l.includes("wrong workspace")));

  let fatalErr = null;
  const fatalRes = await runStartupDiagnostics({
    loadCreds: async () => { throw Object.assign(new Error("could not migrate"), { code: "keychain_migration_failed" }); },
    timeoutMs: 50,
    logger: quiet,
    onFatalError: (err) => { fatalErr = err; },
  });
  assert.equal(fatalRes.status, "fatal");
  assert.equal(fatalErr?.code, "keychain_migration_failed");
});

test("e2e: src/server.js binds serveStdio and answers MCP initialize before slow startup auth.test completes", async () => {
  const home = mkdtempSync(join(tmpdir(), "slack-mcp-startup-race-"));
  const mock = join(home, "slow-auth.mjs");
  // Delay auth.test by 2000ms: if serveStdio waited on loadTokensReadOnly(),
  // initialize could never finish under 1000ms.
  writeFileSync(
    mock,
    `globalThis.fetch = async () => { await new Promise((r) => setTimeout(r, 2000)); return { ok: true, json: async () => ({ ok: true, team_id: "TWORK" }) }; };`
  );
  writeFileSync(
    join(home, ".slack-mcp-tokens.json"),
    JSON.stringify({ SLACK_TOKEN: SESSION_1, SLACK_COOKIE: COOKIE_1, updated_at: new Date().toISOString() })
  );

  try {
    const start = Date.now();
    const { response, elapsedMs } = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [SERVER], {
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          SLACK_TOKEN: "",
          SLACK_COOKIE: "",
          SLACK_MCP_TOKEN_STORAGE: "file",
          SLACK_MCP_TEAM_ID: "TWORK",
          SLACK_MCP_STARTUP_HEALTH_TIMEOUT_MS: "200",
          NODE_OPTIONS: `--import=${pathToFileURL(mock).href}`,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`initialize timed out; stderr=${stderr}`));
      }, 5000);
      child.stderr.on("data", (d) => { stderr += d; });
      child.stdout.on("data", (d) => {
        stdout += d;
        const nl = stdout.indexOf("\n");
        if (nl >= 0) {
          clearTimeout(timer);
          const line = stdout.slice(0, nl).trim();
          child.kill();
          resolve({ response: JSON.parse(line), elapsedMs: Date.now() - start });
        }
      });
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.stdin.write(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "p0-startup-test", version: "1.0.0" },
        },
      }) + "\n");
    });

    assert.equal(response.result?.serverInfo?.name, "slack-mcp-server");
    assert.ok(elapsedMs < 1500, `expected initialize to respond before 2000ms auth.test delay, took ${elapsedMs}ms`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------- 2. Keychain read memoization + invalidation + debounced checkTokenHealth ----------

test("keychain-only mode memoizes Keychain reads (30s TTL) and debounces checkTokenHealth across slackAPI bursts", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  const kc = makeCountingKeychain({ token: SESSION_1, cookie: COOKIE_1 });
  store._setKeychainAdapterForTests(kc);

  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, channels: [] }));

  for (let i = 0; i < 5; i += 1) {
    await client.slackAPI("conversations.list", {}, { logger: quiet });
  }
  // Wait a tick for the fire-and-forget debounced checkTokenHealth to finish.
  await new Promise((r) => setTimeout(r, 20));

  // Before this fix, 5 slackAPI() calls spawned 4 * 5 = 20 Keychain lookups.
  // With 30s memoization + debounced health check, token + cookie are read ONCE each.
  assert.equal(kc.counts.getByKey.token, 1, `expected 1 Keychain token read, saw ${kc.counts.getByKey.token}`);
  assert.equal(kc.counts.getByKey.cookie, 1, `expected 1 Keychain cookie read, saw ${kc.counts.getByKey.cookie}`);

  // saveTokens invalidates the cache (and writeKeychainVerified reads back live).
  await store.saveTokens(SESSION_2, COOKIE_2);
  const afterSave = await store.loadTokensReadOnly();
  assert.equal(afterSave.token, SESSION_2);
  assert.equal(afterSave.cookie, COOKIE_2);

  // clearTokens deletes Keychain entries and invalidates the cache immediately.
  const cleared = store.clearTokens();
  assert.equal(cleared.deletedKeychain, true);
  assert.equal(store.getFromKeychain("token"), null);
  assert.equal(store.getFromKeychain("cookie"), null);
});

test("Keychain read cache expires after its TTL", async () => {
  const kc = makeCountingKeychain({ token: SESSION_1 });
  store._setKeychainAdapterForTests(kc);
  store._setKeychainCacheTtlForTests(25);

  assert.equal(store.getFromKeychain("token"), SESSION_1);
  assert.equal(store.getFromKeychain("token"), SESSION_1);
  assert.equal(kc.counts.get, 1);

  await new Promise((r) => setTimeout(r, 40));
  kc.map.set("token", SESSION_2);
  assert.equal(store.getFromKeychain("token"), SESSION_2);
  assert.equal(kc.counts.get, 2);
});

// ---------- 3. Serialized saveTokens inside refresh mutex ----------

test("concurrent 401/token_expired slackAPI calls share one extraction and one saveTokens write", { skip: !IS_MACOS || !HAS_SQLITE }, async () => {
  const base = mkdtempSync(join(tmpdir(), "slack-mcp-p0-mutex-"));
  try {
    process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
    process.env.SLACK_MCP_CHROME_USER_DATA_DIR = base;
    process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
    process.env.SLACK_MCP_EXTRACTION_SOURCE = "chrome";

    const password = "mutex-safe-storage-pw";
    const profileDir = join(base, "Default");
    mkdirSync(join(profileDir, "Local Storage", "leveldb"), { recursive: true });
    writeFileSync(join(base, "Local State"), JSON.stringify({ profile: { info_cache: { Default: {} } } }));
    const key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
    const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    const blob = Buffer.concat([Buffer.from("v10"), cipher.update(COOKIE_2, "utf-8"), cipher.final()]).toString("hex");
    execFileSync("sqlite3", [
      join(profileDir, "Cookies"),
      `CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB); INSERT INTO cookies VALUES ('.slack.com', 'd', X'${blob}');`,
    ]);
    writeFileSync(join(profileDir, "Local Storage", "leveldb", "000001.log"), Buffer.from(`x ${SESSION_2} y`, "binary"));

    let safeStorageCalls = 0;
    store._setSafeStorageAdapterForTests({
      getKey() {
        safeStorageCalls += 1;
        return password;
      },
    });
    const kc = makeCountingKeychain({ token: SESSION_1, cookie: COOKIE_1 });
    store._setKeychainAdapterForTests(kc);

    globalThis.fetch = async (url, options) => {
      if (options.headers.Authorization === `Bearer ${SESSION_1}`) {
        return new Response(JSON.stringify({ ok: false, error: "token_expired" }));
      }
      if (options.headers.Authorization === `Bearer ${SESSION_2}`) {
        return new Response(JSON.stringify({ ok: true, echoed: url }));
      }
      throw new Error(`unexpected auth header: ${options.headers.Authorization}`);
    };

    const results = await Promise.all([
      client.slackAPI("auth.test", {}, { logger: quiet }),
      client.slackAPI("auth.test", {}, { logger: quiet }),
      client.slackAPI("auth.test", {}, { logger: quiet }),
    ]);

    assert.equal(results.length, 3);
    assert.ok(results.every((r) => r.ok === true));
    assert.equal(safeStorageCalls, 1, "extraction ran once");
    assert.equal(kc.counts.setByKey.token, 1, `saveTokens wrote token once instead of double-writing (saw ${kc.counts.setByKey.token})`);
    assert.equal(kc.counts.setByKey.cookie, 1, `saveTokens wrote cookie once instead of double-writing (saw ${kc.counts.setByKey.cookie})`);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// ---------- 4. handleRefreshTokens() for rotating xoxe.xoxp- app tokens ----------

test("handleRefreshTokens rotates an xoxe.xoxp- app token when hasOAuthRefreshGrant() is true", async () => {
  await store.saveTokens(ROTATING_1, null);
  oauth.saveOAuthRefreshGrant({
    refreshToken: REFRESH_1,
    clientId: "123.456",
    clientSecret: "sec_xyz",
  });

  globalThis.fetch = async (url, options) => {
    const href = String(url);
    if (href.endsWith("/oauth.v2.access")) {
      return new Response(JSON.stringify({
        ok: true,
        access_token: ROTATING_2,
        refresh_token: REFRESH_2,
        expires_in: 43200,
        token_type: "user",
      }));
    }
    if (href.endsWith("/auth.test")) {
      assert.equal(options.headers.Authorization, `Bearer ${ROTATING_2}`);
      return new Response(JSON.stringify({ ok: true, user: "jane", team: "Acme", user_id: "U1", team_id: "T1" }));
    }
    throw new Error(`unexpected url ${href}`);
  };

  const response = await handlers.handleRefreshTokens();
  assert.notEqual(response.isError, true);
  const body = JSON.parse(response.content[0].text);
  assert.equal(body.status, "ok");
  assert.equal(body.code, "refreshed");
  assert.equal(body.credential_kind, "app");
  assert.equal(body.source, "oauth-refresh");
  assert.equal(body.user, "jane");
  assert.equal(body.team, "Acme");
  assert.ok(body.expires_at);

  const stored = await store.loadTokensReadOnly();
  assert.equal(stored.token, ROTATING_2);
  assert.equal(oauth.loadOAuthRefreshGrant().refreshToken, REFRESH_2);
});

test("handleRefreshTokens surfaces oauth_refresh_failed when rotating xoxe.xoxp- fails", async () => {
  await store.saveTokens(ROTATING_1, null);
  oauth.saveOAuthRefreshGrant({ refreshToken: REFRESH_1, clientId: "123.456" });

  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/oauth.v2.access")) {
      return new Response(JSON.stringify({ ok: false, error: "invalid_refresh_token" }));
    }
    throw new Error(`unexpected url ${url}`);
  };

  const response = await handlers.handleRefreshTokens();
  assert.equal(response.isError, true);
  const body = JSON.parse(response.content[0].text);
  assert.equal(body.code, "oauth_refresh_failed");
  assert.equal(body.slack_error, "invalid_refresh_token");
});

// ---------- 5. AbortSignal.timeout + pacer release + authedFetchBytes 401 retry ----------

test("slackAPI enforces AbortSignal.timeout and releases its requestPacer slot on timeout", async () => {
  process.env.SLACK_TOKEN = SESSION_1;
  process.env.SLACK_COOKIE = COOKIE_1;

  const pacer = client.createRequestPacer({ minIntervalMs: 0, maxConcurrency: 1 });
  let sawSignal = false;
  globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => {
    sawSignal = options?.signal instanceof AbortSignal;
    const keepAlive = setTimeout(() => {}, 5000);
    options?.signal?.addEventListener("abort", () => {
      clearTimeout(keepAlive);
      reject(options.signal.reason);
    }, { once: true });
  });

  await assert.rejects(
    client.slackAPI("auth.test", {}, { timeoutMs: 25, maxRetries: 0, pace: pacer, logger: quiet }),
    (err) => err?.name === "TimeoutError"
  );
  assert.equal(sawSignal, true, "fetch must receive an AbortSignal");
  assert.equal(pacer.stats().active, 0, "pacer concurrency slot must be released after timeout");

  // Confirm the maxConcurrency=1 pacer is not wedged after a timeout.
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }));
  const next = await client.slackAPI("auth.test", {}, { timeoutMs: 500, maxRetries: 0, pace: pacer, logger: quiet });
  assert.equal(next.ok, true);
  assert.equal(pacer.stats().active, 0);
});

test("authedFetchBytes enforces AbortSignal.timeout and releases its pacer slot on timeout", async () => {
  const pacer = client.createRequestPacer({ minIntervalMs: 0, maxConcurrency: 1 });
  let sawSignal = false;
  const hangingFetch = (_url, init) => new Promise((_resolve, reject) => {
    sawSignal = init?.signal instanceof AbortSignal;
    const keepAlive = setTimeout(() => {}, 5000);
    init?.signal?.addEventListener("abort", () => {
      clearTimeout(keepAlive);
      reject(init.signal.reason);
    }, { once: true });
  });

  await assert.rejects(
    client.authedFetchBytes("https://files.slack.com/files-pri/T1-F1/a.txt", {
      fetchImpl: hangingFetch,
      getCredentials: () => ({ token: SESSION_1, cookie: COOKIE_1, kind: "session" }),
      pace: pacer,
      timeoutMs: 25,
      maxRetries: 0,
      sleepFn: async () => {},
    }),
    (err) => err?.name === "TimeoutError"
  );
  assert.equal(sawSignal, true, "authedFetchBytes must pass an AbortSignal to fetch");
  assert.equal(pacer.stats().active, 0, "pacer concurrency slot must be released after timeout");
});

test("authedFetchBytes retries once after refreshing credentials on HTTP 401", async () => {
  const seenAuth = [];
  let refreshCalls = 0;
  const fetchImpl = async (_url, init) => {
    seenAuth.push({ auth: init.headers.Authorization, cookie: init.headers.Cookie });
    if (init.headers.Authorization === `Bearer ${SESSION_1}`) {
      return new Response("unauthorized", { status: 401 });
    }
    return new Response("fresh-bytes", { status: 200, headers: { "content-type": "text/plain" } });
  };

  const result = await client.authedFetchBytes("https://files.slack.com/files-pri/T1-F1/doc.txt", {
    fetchImpl,
    getCredentials: () => ({ token: SESSION_1, cookie: COOKIE_1, kind: "session" }),
    refreshCredentials: async () => {
      refreshCalls += 1;
      return { token: SESSION_2, cookie: COOKIE_2, kind: "session" };
    },
    pace: (fn) => fn(),
    sleepFn: async () => {},
  });

  assert.equal(refreshCalls, 1);
  assert.equal(result.buffer.toString("utf8"), "fresh-bytes");
  assert.deepEqual(seenAuth, [
    { auth: `Bearer ${SESSION_1}`, cookie: `d=${COOKIE_1}` },
    { auth: `Bearer ${SESSION_2}`, cookie: `d=${COOKIE_2}` },
  ]);
});

test("authedFetchBytes stops after one failed 401 refresh and throws auth death", async () => {
  let refreshCalls = 0;
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return new Response("unauthorized", { status: 401 });
  };

  await assert.rejects(
    client.authedFetchBytes("https://files.slack.com/files-pri/T1-F1/doc.txt", {
      fetchImpl,
      getCredentials: () => ({ token: SESSION_1, cookie: COOKIE_1, kind: "session" }),
      refreshCredentials: async () => {
        refreshCalls += 1;
        return { token: SESSION_2, cookie: COOKIE_2, kind: "session" };
      },
      pace: (fn) => fn(),
      sleepFn: async () => {},
    }),
    (err) => err.status === 401 && isAuthDeath(err)
  );
  assert.equal(refreshCalls, 1, "must refresh at most once");
  assert.equal(fetchCalls, 2, "initial 401 + single retry");
});

test("authedFetchBytes rotates a rotating xoxe.xoxp- app token on HTTP 401 using default credentials", async () => {
  await store.saveTokens(ROTATING_1, null);
  oauth.saveOAuthRefreshGrant({ refreshToken: REFRESH_1, clientId: "123.456" });

  const fetchImpl = async (url, init) => {
    const href = String(url);
    if (href.endsWith("/oauth.v2.access")) {
      return new Response(JSON.stringify({
        ok: true,
        access_token: ROTATING_2,
        refresh_token: REFRESH_2,
        expires_in: 43200,
      }));
    }
    if (init.headers.Authorization === `Bearer ${ROTATING_1}`) {
      return new Response("expired", { status: 401 });
    }
    if (init.headers.Authorization === `Bearer ${ROTATING_2}`) {
      return new Response("rotated-file-bytes", { status: 200, headers: { "content-type": "text/plain" } });
    }
    throw new Error(`unexpected request to ${href}`);
  };

  const result = await client.authedFetchBytes("https://files.slack.com/files-pri/T1-F1/report.txt", {
    fetchImpl,
    pace: (fn) => fn(),
    sleepFn: async () => {},
    logger: quiet,
  });

  assert.equal(result.buffer.toString("utf8"), "rotated-file-bytes");
  assert.equal((await store.loadTokensReadOnly()).token, ROTATING_2);
});

test("saveTokens serializes concurrent saves without interleaving Keychain writes", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  const events = [];
  const map = new Map();
  store._setKeychainAdapterForTests({
    available: () => true,
    get: (k) => map.get(k) ?? null,
    set: (k, v) => {
      events.push(`set:${k}:${v.slice(-4)}`);
      map.set(k, v);
      return true;
    },
    delete: (k) => { map.delete(k); return true; },
  });

  await Promise.all([
    store.saveTokens(SESSION_1, COOKIE_1),
    store.saveTokens(SESSION_2, COOKIE_2),
  ]);

  // First save writes token+cookie completely before second save writes token+cookie.
  assert.deepEqual(events, [
    `set:token:${SESSION_1.slice(-4)}`,
    `set:cookie:${COOKIE_1.slice(-4)}`,
    `set:token:${SESSION_2.slice(-4)}`,
    `set:cookie:${COOKIE_2.slice(-4)}`,
  ]);
  assert.equal((await store.loadTokensReadOnly()).token, SESSION_2);
});

test("handleRefreshTokens reports source slack-desktop when refreshing from Slack Desktop", { skip: !HAS_SQLITE }, async () => {
  const desktopDir = mkdtempSync(join(tmpdir(), "slack-mcp-p0-refresh-desktop-"));
  try {
    process.env.SLACK_MCP_EXTRACTION_SOURCE = "slack-desktop";
    process.env.SLACK_MCP_DESKTOP_DATA_DIR = desktopDir;
    store._setExtractionPlatformForTests("darwin");
    const pw = "desktop-refresh-pw";
    store._setSafeStorageAdapterForTests({ getKey: (_t, s) => (s === "Slack Safe Storage" ? pw : "wrong") });

    mkdirSync(join(desktopDir, "Network"), { recursive: true });
    mkdirSync(join(desktopDir, "Local Storage", "leveldb"), { recursive: true });
    const key = pbkdf2Sync(pw, "saltysalt", 1003, 16, "sha1");
    const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    const blob = Buffer.concat([Buffer.from("v10"), cipher.update(COOKIE_2, "utf-8"), cipher.final()]).toString("hex");
    execFileSync("sqlite3", [
      join(desktopDir, "Network", "Cookies"),
      `CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB); INSERT INTO cookies VALUES ('.slack.com', 'd', X'${blob}');`,
    ]);
    writeFileSync(join(desktopDir, "Local Storage", "leveldb", "000001.log"), Buffer.from(`a ${SESSION_2} b`, "binary"));

    globalThis.fetch = async (url) => {
      if (String(url).endsWith("/auth.test")) {
        return new Response(JSON.stringify({ ok: true, user: "desktop-user", team: "DesktopTeam" }));
      }
      throw new Error(`unexpected ${url}`);
    };

    const res = await handlers.handleRefreshTokens();
    assert.notEqual(res.isError, true);
    const body = JSON.parse(res.content[0].text);
    assert.equal(body.code, "refreshed");
    assert.equal(body.source, "slack-desktop");
    assert.match(body.message, /Slack Desktop/);
    assert.equal(body.user, "desktop-user");
    assert.equal(body.team, "DesktopTeam");
  } finally {
    rmSync(desktopDir, { recursive: true, force: true });
  }
});

test("doctor prints the lightweight community issue feedback link", () => {
  const home = mkdtempSync(join(tmpdir(), "slack-mcp-doctor-link-"));
  try {
    const out = spawnSync(process.execPath, [join(ROOT, "scripts", "setup-wizard.js"), "--doctor"], {
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        SLACK_TOKEN: "",
        SLACK_COOKIE: "",
        SLACK_MCP_XOXP_TOKEN: "",
        SLACK_MCP_XOXC_TOKEN: "",
        SLACK_MCP_XOXD_TOKEN: "",
        SLACK_MCP_TOKEN_STORAGE: "file",
      },
      encoding: "utf8",
    });
    assert.equal(out.status, 1);
    const issueLine = out.stdout.split(/\r?\n/).find((line) => line.includes("Open an issue:"));
    assert.ok(issueLine, `expected issue feedback line in doctor output: ${out.stdout}`);
    const parsedUrl = new URL(issueLine.slice(issueLine.indexOf("https://")).replace(/\x1b\[[0-9;]*m/g, "").trim());
    assert.equal(parsedUrl.protocol, "https:");
    assert.equal(parsedUrl.hostname, "github.com");
    assert.equal(parsedUrl.pathname, "/jtalk22/slack-mcp-server/issues");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
