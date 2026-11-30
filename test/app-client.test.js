import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The client with an app token (xoxp-): no cookie on the wire, no Chrome, the
// two errors a person can act on. Fixtures only. No Slack request is made (fetch
// is replaced), no real credential or Chrome profile is read (HOME and the
// Chrome directory are empty sandboxes), and extraction is observable: it
// records its failure in getLastExtractionError(), which the session-path tests
// below use to show the instrument can see a run.
const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-app-client-test-"));
const EMPTY_CHROME = mkdtempSync(join(tmpdir(), "slack-mcp-app-client-chrome-"));
process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
process.env.SLACK_MCP_CHROME_USER_DATA_DIR = EMPTY_CHROME;
process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
process.env.SLACK_MCP_MIN_REQUEST_INTERVAL_MS = "0";
process.env.SLACK_MCP_TOKEN_STORAGE = "file";
for (const name of ["SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN", "SLACK_MCP_XOXC_TOKEN", "SLACK_MCP_XOXD_TOKEN"]) {
  delete process.env[name];
}

const client = await import("../lib/slack-client.js");
const { getLastExtractionError, _resetExtractionErrorForTests, TOKEN_FILE } = await import("../lib/token-store.js");
const { isAuthDeath, buildLifeboatPayload } = await import("../lib/lifeboat.js");
const { appTokenRejectedError } = await import("../lib/slack-app.js");

const APP = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION = "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const COOKIE = "xoxd-fixture-cookie";
const originalFetch = globalThis.fetch;
const quiet = { error() {} };

function useApp(token = APP) {
  delete process.env.SLACK_TOKEN;
  delete process.env.SLACK_COOKIE;
  process.env.SLACK_MCP_XOXP_TOKEN = token;
}
function useSession() {
  delete process.env.SLACK_MCP_XOXP_TOKEN;
  process.env.SLACK_TOKEN = SESSION;
  process.env.SLACK_COOKIE = COOKIE;
}

let calls;
function stubFetch(answer) {
  calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return answer(url, options, calls.length);
  };
}
const json = (body, headers = {}) => new Response(JSON.stringify(body), { headers });

beforeEach(() => {
  _resetExtractionErrorForTests();
  client.clearIdentityCaches();
  try { rmSync(TOKEN_FILE, { force: true }); } catch {}
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of ["SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN"]) delete process.env[name];
});

// ---------- the request ----------

test("an app token is sent as a bearer token and with no Cookie header, on every method", async () => {
  useApp();
  stubFetch(() => json({ ok: true, messages: [], user: { id: "U1" } }));

  await client.slackAPI("conversations.history", { channel: "C1" }, { logger: quiet });
  await client.slackAPI("users.info", { user: "U1" }, { logger: quiet });

  assert.equal(calls.length, 2);
  for (const { options } of calls) {
    assert.equal(options.headers.Authorization, `Bearer ${APP}`);
    assert.equal("Cookie" in options.headers, false, "no cookie of any kind");
    assert.equal(Object.keys(options.headers).some((k) => k.toLowerCase() === "cookie"), false);
  }
});

// Found against a live workspace: Slack drops `types` from a JSON body on the
// list methods and answers with public channels only, with no error to notice.
test("an app token sends every method as a form, so Slack reads the conversation types", async () => {
  useApp();
  stubFetch(() => json({ ok: true, channels: [] }));

  await client.slackAPI("users.conversations", { types: "im,mpim", exclude_archived: true, limit: 200 }, { logger: quiet });
  await client.slackAPI("conversations.list", { types: "im,mpim" }, { logger: quiet });
  await client.slackAPI("chat.postMessage", { channel: "C1", text: "hi", blocks: [{ type: "section" }] }, { logger: quiet });

  assert.equal(calls.length, 3);
  for (const { options } of calls) {
    assert.match(options.headers["Content-Type"], /^application\/x-www-form-urlencoded/);
  }
  const listing = new URLSearchParams(calls[0].options.body);
  assert.equal(listing.get("types"), "im,mpim");
  assert.equal(listing.get("exclude_archived"), "true");
  assert.equal(listing.get("limit"), "200");
  assert.equal(new URLSearchParams(calls[1].options.body).get("types"), "im,mpim");
  assert.equal(
    new URLSearchParams(calls[2].options.body).get("blocks"),
    JSON.stringify([{ type: "section" }]),
    "an array still travels as JSON inside the form",
  );
});

test("a browser session keeps JSON on the methods that always used it", async () => {
  useSession();
  stubFetch(() => json({ ok: true, channels: [] }));

  await client.slackAPI("conversations.list", { types: "im,mpim" }, { logger: quiet });
  await client.slackAPI("conversations.info", { channel: "C1" }, { logger: quiet });

  assert.match(calls[0].options.headers["Content-Type"], /^application\/json/);
  assert.deepEqual(JSON.parse(calls[0].options.body), { types: "im,mpim" });
  assert.match(calls[1].options.headers["Content-Type"], /^application\/x-www-form-urlencoded/);
});

test("a browser session still sends its cookie exactly as before", async () => {
  useSession();
  stubFetch(() => json({ ok: true, messages: [] }));

  await client.slackAPI("conversations.history", { channel: "C1" }, { logger: quiet });

  assert.equal(calls[0].options.headers.Authorization, `Bearer ${SESSION}`);
  assert.equal(calls[0].options.headers.Cookie, `d=${COOKIE}`);
});

test("a file fetch sends no Cookie header for an app token, and keeps it for a session", async () => {
  const fileUrl = "https://files.slack.com/files-pri/T1-F1/doc.txt";
  const sent = [];
  const fetchImpl = async (url, options) => {
    sent.push(options.headers);
    return new Response("hello", { status: 200, headers: { "content-type": "text/plain" } });
  };
  const pass = async (fn) => fn();

  await client.authedFetchBytes(fileUrl, { fetchImpl, pace: pass, getCredentials: () => ({ token: APP, cookie: null, kind: "app" }) });
  await client.authedFetchBytes(fileUrl, { fetchImpl, pace: pass, getCredentials: () => ({ token: SESSION, cookie: COOKIE, kind: "session" }) });
  await client.authedFetchBytes(fileUrl, { fetchImpl, pace: pass, getCredentials: () => ({ token: SESSION, cookie: COOKIE }) });

  assert.equal("Cookie" in sent[0], false);
  assert.equal(sent[0].Authorization, `Bearer ${APP}`);
  assert.equal(sent[1].Cookie, `d=${COOKIE}`);
  assert.equal(sent[2].Cookie, `d=${COOKIE}`, "a credential with no kind field is a session, as before");
});

test("a file fetch refused for an app token: 401 is a dead token, 403 is not called one", async () => {
  const fileUrl = "https://files.slack.com/files-pri/T1-F1/doc.txt";
  const pass = async (fn) => fn();
  const creds = () => ({ token: APP, cookie: null, kind: "app" });

  await assert.rejects(
    client.authedFetchBytes(fileUrl, { fetchImpl: async () => new Response("", { status: 401 }), pace: pass, getCredentials: creds }),
    (e) => e.code === "app_token_rejected" && isAuthDeath(e)
  );
  await assert.rejects(
    client.authedFetchBytes(fileUrl, { fetchImpl: async () => new Response("", { status: 403 }), pace: pass, getCredentials: creds }),
    (e) => e.code === "file_access_refused" && !isAuthDeath(e) && /files:read/.test(e.message)
  );
  // The session path keeps its old marking.
  await assert.rejects(
    client.authedFetchBytes(fileUrl, {
      fetchImpl: async () => new Response("", { status: 403 }),
      pace: pass,
      getCredentials: () => ({ token: SESSION, cookie: COOKIE, kind: "session" }),
    }),
    (e) => e.slack_error === "not_authed" && isAuthDeath(e)
  );
});

// ---------- an app token Slack no longer accepts ----------

test("each answer that means a dead app token throws app_token_rejected and never reaches Chrome", async () => {
  useApp();
  for (const slackError of ["invalid_auth", "token_revoked", "account_inactive", "not_authed", "token_expired"]) {
    stubFetch(() => json({ ok: false, error: slackError }));
    await assert.rejects(
      client.slackAPI("auth.test", {}, { logger: quiet }),
      (e) => {
        assert.equal(e.code, "app_token_rejected");
        assert.equal(e.slack_error, slackError);
        assert.match(e.next_action, /Reinstall/);
        assert.match(e.next_action, /--setup app/);
        return true;
      },
      slackError
    );
    assert.equal(calls.length, 1, `${slackError}: one request, no retry against Slack`);
  }
  assert.equal(getLastExtractionError(), null, "extractFromChrome never ran");
});

test("the instrument sees a run: a dead session token does reach Chrome, and says so", async () => {
  // The planted positive for the test above. The Chrome directory is empty, so
  // the extraction fails, and a failed extraction is what leaves an error behind.
  useSession();
  stubFetch(() => json({ ok: false, error: "invalid_auth" }));
  await assert.rejects(
    client.slackAPI("auth.test", {}, { logger: quiet }),
    (e) => e.code === "token_auth_failed" && e.slack_error === "invalid_auth"
  );
  assert.notEqual(getLastExtractionError(), null, "an extraction ran and recorded why it failed");
});

test("a dead app token's error is recognised as auth death and answered in app words, not session words", () => {
  const err = appTokenRejectedError("token_revoked");
  assert.equal(isAuthDeath(err), true, "so the dispatcher and the health check route it");
  const payload = buildLifeboatPayload(err, { now: 1, hostedOAuthLive: true });
  assert.equal(payload.code, "app_token_rejected");
  assert.equal(payload.slack_error, "token_revoked");
  const text = JSON.stringify(payload);
  assert.ok(!/re-?extract|Chrome|session token|hosted/i.test(text), `no session advice for an app token: ${text}`);
  assert.match(payload.next_action, /--setup app/);
});

// ---------- a call the app's scopes do not allow ----------

test("missing_scope throws with the scope Slack named, what it was given, and what to do", async () => {
  useApp();
  stubFetch(() => json({ ok: false, error: "missing_scope", needed: "groups:history", provided: "channels:history,users:read" }));

  await assert.rejects(
    client.slackAPI("conversations.history", { channel: "G1" }, { logger: quiet }),
    (e) => {
      assert.equal(e.code, "missing_scope");
      assert.equal(e.needed, "groups:history");
      assert.equal(e.provided, "channels:history,users:read");
      assert.equal(e.method, "conversations.history");
      assert.match(e.next_action, /groups:history/);
      assert.match(e.next_action, /reinstall/i);
      return true;
    }
  );
  assert.equal(getLastExtractionError(), null);
});

test("missing_scope from a browser session is left as Slack said it", async () => {
  useSession();
  stubFetch(() => json({ ok: false, error: "missing_scope", needed: "x:y" }));
  await assert.rejects(
    client.slackAPI("conversations.history", { channel: "G1" }, { logger: quiet }),
    (e) => e.message === "missing_scope" && e.code === undefined
  );
});

test("an ordinary Slack error under an app token is still just that error", async () => {
  useApp();
  stubFetch(() => json({ ok: false, error: "channel_not_found" }));
  await assert.rejects(
    client.slackAPI("conversations.history", { channel: "C404" }, { logger: quiet }),
    (e) => e.message === "channel_not_found" && e.code === undefined
  );
});

// ---------- health: nothing to refresh ----------

function writeStoredToken(token, updatedAt, cookie) {
  writeFileSync(TOKEN_FILE, JSON.stringify({
    SLACK_TOKEN: token,
    ...(cookie ? { SLACK_COOKIE: cookie } : {}),
    updated_at: updatedAt,
  }));
}

test("checkTokenHealth for an app token is healthy at any age and never refreshes from Chrome", async () => {
  const ancient = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
  writeStoredToken(APP, ancient);

  const health = await client.checkTokenHealth(quiet);

  assert.equal(health.healthy, true);
  assert.equal(health.kind, "app");
  assert.equal(health.expires, false);
  assert.equal(health.age_state, "does_not_expire");
  assert.equal(health.warning, false);
  assert.equal(health.critical, false);
  assert.equal(health.refreshed, undefined);
  assert.equal(getLastExtractionError(), null, "400 days old, and still Chrome was not asked");
});

test("the instrument sees a run: the same age on a browser session does try Chrome", async () => {
  const ancient = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
  writeStoredToken(SESSION, ancient, COOKIE);

  const health = await client.checkTokenHealth(quiet);

  assert.notEqual(getLastExtractionError(), null, "a session that old triggers an extraction attempt");
  assert.equal(health.kind, undefined, "and keeps its own shape");
  assert.equal(health.critical, true);
});

// ---------- what the token was granted ----------

test("getGrantedScopes reads x-oauth-scopes from auth.test and remembers it for this token", async () => {
  useApp();
  stubFetch(() => json({ ok: true, user: "u", team: "t" }, { "x-oauth-scopes": "channels:read, users:read" }));

  assert.deepEqual(await client.getGrantedScopes(), ["channels:read", "users:read"]);
  assert.deepEqual(await client.getGrantedScopes(), ["channels:read", "users:read"]);
  assert.equal(calls.length, 1, "the second answer came from memory");
  assert.equal(calls[0].url, "https://slack.com/api/auth.test");
  assert.equal("Cookie" in calls[0].options.headers, false);
});

test("granted scopes are not reused for a different token, or after a token change", async () => {
  useApp();
  stubFetch(() => json({ ok: true }, { "x-oauth-scopes": "channels:read" }));
  await client.getGrantedScopes();

  useApp("xoxp-9999-8888-7777-bbbbbbbbbbbbbbbbbbbbbbbb");
  stubFetch(() => json({ ok: true }, { "x-oauth-scopes": "users:read" }));
  assert.deepEqual(await client.getGrantedScopes(), ["users:read"], "another token, another answer");

  client.clearIdentityCaches();
  stubFetch(() => json({ ok: true }, { "x-oauth-scopes": "files:read" }));
  assert.deepEqual(await client.getGrantedScopes(), ["files:read"], "cleared with the other identity caches");
});

test("when Slack sends no scope header, scopes are null: nothing is inferred", async () => {
  useApp();
  stubFetch(() => json({ ok: true }));
  assert.equal(await client.getGrantedScopes(), null);
  assert.equal(calls.length, 1);
  stubFetch(() => json({ ok: true }));
  assert.equal(await client.getGrantedScopes(), null);
  assert.equal(calls.length, 1, "a null is not cached as an answer, so it is asked again");
});

test("isAppMode follows the credential", () => {
  useApp();
  assert.equal(client.isAppMode(), true);
  useSession();
  assert.equal(client.isAppMode(), false);
  delete process.env.SLACK_TOKEN;
  delete process.env.SLACK_COOKIE;
  assert.equal(client.isAppMode(), false, "no credential is not app mode");
});
