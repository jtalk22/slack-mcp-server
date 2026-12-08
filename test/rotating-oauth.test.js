import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-rotating-oauth-test-"));
const EMPTY_CHROME = mkdtempSync(join(tmpdir(), "slack-mcp-rotating-oauth-chrome-"));
process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
process.env.SLACK_MCP_CHROME_USER_DATA_DIR = EMPTY_CHROME;
process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
process.env.SLACK_MCP_MIN_REQUEST_INTERVAL_MS = "0";
process.env.SLACK_MCP_TOKEN_STORAGE = "file";

const { isAppToken, isRotatingAppToken } = await import("../lib/slack-app.js");
const { wrongTokenMessage, runAppSetup } = await import("../lib/app-setup.js");
const {
  OAUTH_GRANT_FILE,
  loadOAuthRefreshGrant,
  saveOAuthRefreshGrant,
  clearOAuthRefreshGrant,
  refreshRotatingAppToken,
  _resetOAuthRefreshForTests,
} = await import("../lib/oauth-refresh.js");
const {
  TOKEN_FILE,
  saveTokens,
  loadTokensReadOnly,
  _setKeychainAdapterForTests,
  _resetMemoryTokensForTests,
} = await import("../lib/token-store.js");
const client = await import("../lib/slack-client.js");
const { isAuthDeath, buildLifeboatPayload } = await import("../lib/lifeboat.js");

const ROTATING_1 = "xoxe.xoxp-1-1111-2222-aaaaaaaaaaaaaaaaaaaaaaaa";
const ROTATING_2 = "xoxe.xoxp-1-1111-2222-bbbbbbbbbbbbbbbbbbbbbbbb";
const REFRESH_1 = "xoxe-1-refresh-first";
const REFRESH_2 = "xoxe-1-refresh-second";
const originalFetch = globalThis.fetch;
const quiet = { error() {} };

beforeEach(() => {
  _resetOAuthRefreshForTests();
  _resetMemoryTokensForTests();
  _setKeychainAdapterForTests(null);
  client.clearIdentityCaches();
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  for (const key of [
    "SLACK_TOKEN",
    "SLACK_COOKIE",
    "SLACK_MCP_XOXP_TOKEN",
    "SLACK_MCP_REFRESH_TOKEN",
    "SLACK_REFRESH_TOKEN",
    "SLACK_MCP_CLIENT_ID",
    "SLACK_CLIENT_ID",
    "SLACK_MCP_CLIENT_SECRET",
    "SLACK_CLIENT_SECRET",
  ]) {
    delete process.env[key];
  }
  for (const file of [TOKEN_FILE, OAUTH_GRANT_FILE]) {
    try { rmSync(file, { force: true }); } catch {}
  }
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("isAppToken accepts both xoxp- and xoxe.xoxp- while rejecting refresh and bot tokens", () => {
  assert.equal(isAppToken("xoxp-1234-abcd"), true);
  assert.equal(isAppToken(ROTATING_1), true);
  assert.equal(isRotatingAppToken(ROTATING_1), true);
  assert.equal(isRotatingAppToken("xoxp-1234-abcd"), false);

  for (const bad of ["xoxe-1-refresh", "xoxe.xoxb-1-bot", "xoxb-1-bot", "xoxc-1", "xoxd-1"]) {
    assert.equal(isAppToken(bad), false, bad);
  }
  assert.match(wrongTokenMessage("xoxe.xoxb-1-bot"), /bot token/);
  assert.match(wrongTokenMessage("xoxe-1-refresh"), /refresh token/);
});

test("expired xoxe.xoxp- token automatically rotates once via oauth.v2.access, persists the new single-use refresh token, and retries", async () => {
  await saveTokens(ROTATING_1, null);
  saveOAuthRefreshGrant({
    refreshToken: REFRESH_1,
    clientId: "123.456",
    clientSecret: "secret_xyz",
  });

  const seenCalls = [];
  globalThis.fetch = async (url, options) => {
    const href = String(url);
    const body = Object.fromEntries(new URLSearchParams(options.body));
    seenCalls.push({ href, auth: options.headers.Authorization, body });

    if (href.endsWith("/oauth.v2.access")) {
      assert.equal(body.grant_type, "refresh_token");
      assert.equal(body.refresh_token, REFRESH_1);
      assert.equal(body.client_id, "123.456");
      assert.equal(body.client_secret, "secret_xyz");
      return new Response(
        JSON.stringify({
          ok: true,
          access_token: ROTATING_2,
          refresh_token: REFRESH_2,
          expires_in: 43200,
          token_type: "user",
        }),
      );
    }

    if (options.headers.Authorization === `Bearer ${ROTATING_1}`) {
      return new Response(JSON.stringify({ ok: false, error: "token_expired" }));
    }
    if (options.headers.Authorization === `Bearer ${ROTATING_2}`) {
      return new Response(JSON.stringify({ ok: true, channels: [{ id: "C1", name: "general" }] }));
    }
    throw new Error("unexpected token");
  };

  const result = await client.slackAPI("users.conversations", { types: "public_channel" }, { logger: quiet });
  assert.equal(result.channels[0].id, "C1");
  assert.equal(seenCalls.length, 3, "initial call -> oauth.v2.access -> retried call");

  const storedCreds = await loadTokensReadOnly();
  assert.equal(storedCreds.token, ROTATING_2);
  assert.equal(storedCreds.kind, "app");
  assert.equal(storedCreds.cookie, null);

  const persistedGrant = JSON.parse(readFileSync(OAUTH_GRANT_FILE, "utf-8"));
  assert.equal(persistedGrant.refresh_token, REFRESH_2, "single-use refresh token rotated on disk");
  assert.ok(persistedGrant.expires_at);
});

test("concurrent callers share a single oauth.v2.access redemption so single-use refresh tokens never race", async () => {
  process.env.SLACK_MCP_XOXP_TOKEN = ROTATING_1;
  process.env.SLACK_MCP_REFRESH_TOKEN = REFRESH_1;
  process.env.SLACK_MCP_CLIENT_ID = "123.456";

  let oauthRedemptions = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith("/oauth.v2.access")) {
      oauthRedemptions += 1;
      await new Promise((r) => setTimeout(r, 20));
      const body = Object.fromEntries(new URLSearchParams(options.body));
      assert.equal("client_secret" in body, false, "PKCE public-client refreshes omit client_secret");
      return new Response(
        JSON.stringify({
          ok: true,
          authed_user: {
            id: "U1",
            access_token: ROTATING_2,
            refresh_token: REFRESH_2,
            expires_in: 43200,
            token_type: "user",
          },
        }),
      );
    }
    throw new Error("unexpected url");
  };

  const [a, b, c] = await Promise.all([
    refreshRotatingAppToken({ logger: quiet }),
    refreshRotatingAppToken({ logger: quiet }),
    refreshRotatingAppToken({ logger: quiet }),
  ]);

  assert.equal(oauthRedemptions, 1, "only one HTTP redemption sent for three concurrent callers");
  assert.equal(a.accessToken, ROTATING_2);
  assert.equal(b.refreshToken, REFRESH_2);
  assert.equal(c.accessToken, ROTATING_2);
  assert.equal(process.env.SLACK_MCP_XOXP_TOKEN, ROTATING_2);
  assert.equal(loadOAuthRefreshGrant().refreshToken, REFRESH_2);
});

test("keychain-only mode keeps OAuth refresh grants out of disk files, and checkTokenHealth rotates proactively near expiry", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "keychain-only";
  const kc = new Map();
  _setKeychainAdapterForTests({
    available: () => true,
    get: (k) => kc.get(k) || null,
    set: (k, v) => { kc.set(k, v); return true; },
    delete: (k) => { kc.delete(k); return true; },
  });

  await saveTokens(ROTATING_1, null);
  saveOAuthRefreshGrant({
    refreshToken: REFRESH_1,
    clientId: "123.456",
    clientSecret: "sec",
    expiresAt: new Date(Date.now() + 60_000).toISOString(), // expires in 1 min (< 5 min threshold)
  });

  assert.equal(existsSync(OAUTH_GRANT_FILE), false, "no plaintext OAuth grant file written in keychain-only mode");
  assert.equal(kc.get("oauth_refresh_token"), REFRESH_1);

  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/oauth.v2.access")) {
      return new Response(JSON.stringify({ ok: true, access_token: ROTATING_2, refresh_token: REFRESH_2, expires_in: 43200 }));
    }
    throw new Error("unexpected");
  };

  const health = await client.checkTokenHealth(quiet);
  assert.equal(health.healthy, true);
  assert.equal(health.rotating, true);
  assert.equal(health.refreshed, true);
  assert.equal(health.age_state, "rotating_oauth");
  assert.equal(kc.get("token"), ROTATING_2);
  assert.equal(kc.get("oauth_refresh_token"), REFRESH_2);

  clearOAuthRefreshGrant();
  assert.equal(kc.has("oauth_refresh_token"), false);
});

test("failed OAuth rotation is classified as auth death with OAuth guidance, never Chrome session advice", async () => {
  await saveTokens(ROTATING_1, null);
  saveOAuthRefreshGrant({ refreshToken: REFRESH_1, clientId: "123.456" });

  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/oauth.v2.access")) {
      return new Response(JSON.stringify({ ok: false, error: "invalid_refresh_token" }));
    }
    return new Response(JSON.stringify({ ok: false, error: "token_expired" }));
  };

  let caught = null;
  try {
    await client.slackAPI("users.conversations", {}, { logger: quiet });
  } catch (err) {
    caught = err;
  }

  assert.ok(caught);
  assert.equal(caught.code, "oauth_refresh_failed");
  assert.equal(caught.slack_error, "invalid_refresh_token");
  assert.equal(isAuthDeath(caught), true);
  const payload = buildLifeboatPayload(caught);
  assert.equal(payload.code, "oauth_refresh_failed");
  assert.doesNotMatch(payload.message + payload.next_action, /Chrome/i);
});

test("runAppSetup accepts xoxe.xoxp- and optionally records the rotation grant", async () => {
  const answers = [ROTATING_1, REFRESH_1, "999.888", "sec_777"];
  const savedGrants = [];
  const printed = [];
  const ok = await runAppSetup({
    ask: async () => answers.shift() ?? "",
    validate: async () => ({ valid: true, user: "jane", team: "Acme", scopes: [] }),
    save: async () => true,
    saveOAuthGrant: async (g) => { savedGrants.push(g); },
    print: (l = "") => printed.push(l),
    toolNames: [],
  });

  assert.equal(ok, true);
  assert.equal(savedGrants.length, 1);
  assert.deepEqual(savedGrants[0], { refreshToken: REFRESH_1, clientId: "999.888", clientSecret: "sec_777" });
});
