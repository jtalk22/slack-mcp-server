import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The tools as a person with an app token meets them, through the real client
// with fetch replaced: no Slack request is made and no real credential or Chrome
// profile is read. See test/app-client.test.js for the same setup, and its
// account of how a Chrome run is made visible.
const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-app-tools-test-"));
const EMPTY_CHROME = mkdtempSync(join(tmpdir(), "slack-mcp-app-tools-chrome-"));
process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
process.env.SLACK_MCP_CHROME_USER_DATA_DIR = EMPTY_CHROME;
process.env.SLACK_MCP_EXTRACTION_MODE = "leveldb";
process.env.SLACK_MCP_MIN_REQUEST_INTERVAL_MS = "0";
process.env.SLACK_MCP_TOKEN_STORAGE = "file";
process.env.SLACK_MCP_NO_UPSELL = "1";
for (const name of ["SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN", "SLACK_MCP_XOXC_TOKEN", "SLACK_MCP_XOXD_TOKEN", "SLACK_MCP_READ_ONLY"]) {
  delete process.env[name];
}

const client = await import("../lib/slack-client.js");
const handlers = await import("../lib/handlers.js");
const { dispatchToolCall } = await import("../lib/mcp-server.js");
const { getLastExtractionError, _resetExtractionErrorForTests, TOKEN_FILE } = await import("../lib/token-store.js");
const { READ_SCOPES, WRITE_SCOPES } = await import("../lib/slack-app.js");
const { TOOLS, READ_TOOLS, WRITE_PATH_TOOLS } = await import("../lib/tools.js");
const { resetLifeboatThrottle } = await import("../lib/lifeboat.js");

const APP = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION = "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const COOKIE = "xoxd-fixture-cookie";
const originalFetch = globalThis.fetch;

function useApp() {
  delete process.env.SLACK_TOKEN;
  delete process.env.SLACK_COOKIE;
  process.env.SLACK_MCP_XOXP_TOKEN = APP;
}
function useSession() {
  delete process.env.SLACK_MCP_XOXP_TOKEN;
  process.env.SLACK_TOKEN = SESSION;
  process.env.SLACK_COOKIE = COOKIE;
}

/** Replace fetch with a router by Slack method name. Returns the log of requests. */
function slack(routes, { scopes = READ_SCOPES.join(",") } = {}) {
  const log = [];
  globalThis.fetch = async (url, options) => {
    const method = String(url).replace("https://slack.com/api/", "");
    const contentType = options.headers["Content-Type"] || "";
    const params = contentType.includes("x-www-form-urlencoded")
      ? Object.fromEntries(new URLSearchParams(options.body))
      : JSON.parse(options.body || "{}");
    log.push({ method, params, headers: options.headers });
    const route = routes[method];
    if (!route) return new Response(JSON.stringify({ ok: false, error: "unknown_method" }));
    const body = typeof route === "function" ? route(params) : route;
    const headers = method === "auth.test" && scopes !== null ? { "x-oauth-scopes": scopes } : {};
    return new Response(JSON.stringify(body), { headers });
  };
  log.methods = () => log.map((r) => r.method);
  return log;
}

const text = (result) => JSON.parse(result.content[0].text);

beforeEach(() => {
  _resetExtractionErrorForTests();
  client.clearIdentityCaches();
  resetLifeboatThrottle();
  try { rmSync(TOKEN_FILE, { force: true }); } catch {}
  delete process.env.SLACK_MCP_READ_ONLY;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of ["SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN", "SLACK_MCP_READ_ONLY"]) delete process.env[name];
});

const AUTH_OK = { ok: true, user: "jane", user_id: "U_SELF", team: "Acme", team_id: "T1", url: "https://acme.slack.com/" };

// ---------- slack_health_check ----------

test("health check in app mode reports the kind, no expiry, the scopes, and the tools that lack one", async () => {
  useApp();
  const log = slack({ "auth.test": AUTH_OK });

  const body = text(await handlers.handleHealthCheck());

  assert.equal(body.status, "ok");
  assert.equal(body.user, "jane");
  assert.equal(body.credential_kind, "app");
  assert.equal(body.token_expires, false);
  assert.deepEqual(body.granted_scopes, READ_SCOPES);
  assert.equal(body.tools_ready, TOOLS.length - WRITE_PATH_TOOLS.length);
  assert.deepEqual(Object.keys(body.tools_missing_scopes).sort(), [
    "slack_add_reaction", "slack_conversations_mark", "slack_delete_message", "slack_remove_reaction", "slack_send_message", "slack_update_message", "slack_upload_file",
  ]);
  assert.deepEqual(body.tools_missing_scopes.slack_send_message, ["chat:write", "im:write"]);
  assert.equal(log.length, 1, "one auth.test supplies all of it");
  assert.equal("Cookie" in log[0].headers, false);
});

test("health check with the write scopes lists no tool as short of one", async () => {
  useApp();
  slack({ "auth.test": AUTH_OK }, { scopes: [...READ_SCOPES, ...WRITE_SCOPES].join(",") });
  const body = text(await handlers.handleHealthCheck());
  assert.deepEqual(body.tools_missing_scopes, {});
  assert.equal(body.tools_ready, TOOLS.length);
});

test("a read-only run advertises no write tool, so none is listed as short of a scope", async () => {
  useApp();
  process.env.SLACK_MCP_READ_ONLY = "1";
  slack({ "auth.test": AUTH_OK });
  const body = text(await handlers.handleHealthCheck());
  assert.deepEqual(body.tools_missing_scopes, {});
  assert.equal(body.tools_ready, TOOLS.length - WRITE_PATH_TOOLS.length);
});

test("when Slack sends no scope header, health check says so and marks no tool", async () => {
  useApp();
  slack({ "auth.test": AUTH_OK }, { scopes: null });
  const body = text(await handlers.handleHealthCheck());
  assert.equal(body.granted_scopes, null);
  assert.match(body.scopes_note, /did not report scopes/);
  assert.equal(body.tools_missing_scopes, null);
  assert.equal(body.tools_ready, null);
});

test("health check with a dead app token answers in app words, with no Chrome and no hosted pitch", async () => {
  useApp();
  slack({ "auth.test": { ok: false, error: "token_revoked" } });
  const result = await handlers.handleHealthCheck();
  const body = text(result);
  assert.equal(result.isError, true);
  assert.equal(body.code, "app_token_rejected");
  assert.equal(body.slack_error, "token_revoked");
  assert.match(body.next_action, /--setup app/);
  assert.equal(getLastExtractionError(), null);
});

test("health check in session mode keeps exactly its old fields", async () => {
  useSession();
  const log = slack({ "auth.test": AUTH_OK });
  const body = text(await handlers.handleHealthCheck());
  assert.deepEqual(Object.keys(body).sort(), [
    "code", "message", "status", "team", "team_id", "token_source", "token_updated", "user", "user_id",
  ]);
  assert.equal(log[0].headers.Cookie, `d=${COOKIE}`);
});

// ---------- slack_token_status ----------

test("token status in app mode: kind, no expiry, scopes, tool report, nothing to refresh", async () => {
  useApp();
  const log = slack({ "auth.test": AUTH_OK });

  const body = text(await handlers.handleTokenStatus());

  assert.equal(body.status, "healthy");
  assert.equal(body.credential_kind, "app");
  assert.equal(body.token_expires, false);
  assert.deepEqual(body.granted_scopes, READ_SCOPES);
  assert.equal(body.tools_ready, TOOLS.length - WRITE_PATH_TOOLS.length);
  assert.ok(body.tools_missing_scopes.slack_send_message);
  assert.equal(body.auto_refresh.enabled, false);
  assert.match(body.auto_refresh.requires, /Not applicable: an app token does not rotate/);
  assert.equal(log.length, 1);
  assert.equal(getLastExtractionError(), null);

  await handlers.handleTokenStatus();
  assert.equal(log.length, 1, "the scopes are remembered, so a second call asks Slack nothing");
});

test("token status with a dead app token says rejected, as an error", async () => {
  useApp();
  slack({ "auth.test": { ok: false, error: "invalid_auth" } });
  const result = await handlers.handleTokenStatus();
  assert.equal(result.isError, true);
  assert.equal(text(result).status, "rejected");
  assert.equal(text(result).code, "app_token_rejected");
});

test("token status in session mode keeps its old fields and makes no Slack call", async () => {
  useSession();
  const log = slack({ "auth.test": AUTH_OK });
  const body = text(await handlers.handleTokenStatus());
  assert.deepEqual(Object.keys(body).sort(), [
    "auto_refresh", "cache", "code", "details", "message", "next_action", "status", "storage", "token",
  ]);
  assert.equal(body.credential_kind, undefined);
  assert.equal(log.length, 0);
});

// ---------- slack_refresh_tokens ----------

test("refresh in app mode says it is not applicable and changes nothing", async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = "file";
  writeFileSync(TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: APP, updated_at: "2026-11-01T00:00:00.000Z" }));
  const before = readFileSync(TOKEN_FILE, "utf-8");
  const log = slack({});

  const result = await handlers.handleRefreshTokens();
  const body = text(result);

  assert.notEqual(result.isError, true, "it is an answer, not a failure");
  assert.equal(body.status, "not_applicable");
  assert.match(body.message, /Not applicable: an app token does not rotate\. Nothing was changed\./);
  assert.match(body.next_action, /--setup app/);
  assert.equal(readFileSync(TOKEN_FILE, "utf-8"), before, "the stored token is byte for byte the same");
  assert.equal(getLastExtractionError(), null, "Chrome was not consulted");
  assert.equal(log.length, 0, "and nothing was sent to Slack");
});

test("refresh with an app token in the environment is not applicable either, and writes nothing", async () => {
  useApp();
  const result = await handlers.handleRefreshTokens();
  assert.equal(text(result).status, "not_applicable");
  assert.equal(existsSync(TOKEN_FILE), false);
  assert.equal(getLastExtractionError(), null);
});

test("the instrument sees a run: refresh with a session stored does go to Chrome", async () => {
  writeFileSync(TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: SESSION, SLACK_COOKIE: COOKIE }));
  const result = await handlers.handleRefreshTokens();
  if (process.platform === "darwin" || process.platform === "win32") {
    assert.notEqual(getLastExtractionError(), null, "an extraction ran");
    assert.equal(result.isError, true);
  } else {
    assert.equal(text(result).code, "unsupported_platform", "off macOS/Windows the old answer, unchanged");
  }
  assert.notEqual(text(result).status, "not_applicable");
});

// ---------- errors through the dispatcher ----------

test("a missing_scope inside a tool reaches the caller as a structured error naming the scope", async () => {
  useApp();
  slack({ "conversations.history": { ok: false, error: "missing_scope", needed: "groups:history", provided: "channels:history" } });

  const result = await dispatchToolCall("slack_conversations_history", { channel_id: "G1ABCDEFG" });
  const body = text(result);

  assert.equal(result.isError, true);
  assert.equal(body.code, "missing_scope");
  assert.equal(body.needed, "groups:history");
  assert.equal(body.provided, "channels:history");
  assert.equal(body.method, "conversations.history");
  assert.match(body.next_action, /groups:history/);
});

test("a dead app token inside a tool reaches the caller as app_token_rejected, not as session advice", async () => {
  useApp();
  slack({ "conversations.history": { ok: false, error: "invalid_auth" } });
  const result = await dispatchToolCall("slack_conversations_history", { channel_id: "C1ABCDEFG" });
  const body = text(result);
  assert.equal(result.isError, true);
  assert.equal(body.code, "app_token_rejected");
  assert.ok(!/Chrome|re-extract|session/i.test(JSON.stringify(body)), JSON.stringify(body));
  assert.equal(getLastExtractionError(), null);
});

test("an ordinary failure still reaches the caller as tool_call_failed", async () => {
  useApp();
  slack({ "conversations.history": { ok: false, error: "channel_not_found" } });
  const body = text(await dispatchToolCall("slack_conversations_history", { channel_id: "C1ABCDEFG" }));
  assert.equal(body.code, "tool_call_failed");
});

test("DM discovery stopped by a missing scope says so, instead of finding nothing in silence", async () => {
  const { missingScopeError } = await import("../lib/slack-app.js");
  const api = async (method) => {
    if (method === "conversations.list") return { channels: [] };
    if (method === "users.list") return { members: [{ id: "U_X", name: "x" }] };
    if (method === "conversations.open") throw missingScopeError({ method, needed: "im:write", provided: "im:read" });
    throw new Error(`unexpected ${method}`);
  };
  const body = text(await handlers.handleListConversations({ types: "im", discover_dms: true }, api));
  assert.equal(body.discover_dms_stopped.code, "missing_scope");
  assert.equal(body.discover_dms_stopped.needed, "im:write");

  // The same walk with an ordinary failure is skipped silently, as it always was.
  const plain = async (method) => {
    if (method === "conversations.list") return { channels: [] };
    if (method === "users.list") return { members: [{ id: "U_X", name: "x" }] };
    if (method === "conversations.open") throw new Error("user_disabled");
    throw new Error(`unexpected ${method}`);
  };
  const quiet = text(await handlers.handleListConversations({ types: "im", discover_dms: true }, plain));
  assert.equal(quiet.discover_dms_stopped, undefined);
});

// ---------- unreads and catch-up through the real client ----------

const CHANNELS_FOR_UNREADS = {
  "auth.test": AUTH_OK,
  "users.conversations": { ok: true, channels: [{ id: "C1", name: "incidents" }, { id: "D1", is_im: true, user: "U_F" }], response_metadata: { next_cursor: "" } },
  "conversations.info": (params) => params.channel === "D1"
    ? { ok: true, channel: { id: "D1", is_im: true, user: "U_F", unread_count_display: 2, last_read: "1.0" } }
    : { ok: true, channel: { id: "C1", name: "incidents", last_read: "1.0" } },
  "conversations.history": { ok: true, messages: [{ ts: "3.0", user: "U_A", text: "<@U_SELF> look" }], has_more: false },
  "users.info": (params) => ({ ok: true, user: { id: params.user, real_name: `Person ${params.user}` } }),
};

test("slack_conversations_unreads with an app token uses the documented methods end to end, with no cookie and no client.counts", async () => {
  useApp();
  const log = slack(CHANNELS_FOR_UNREADS);

  const body = text(await handlers.TOOL_HANDLERS.slack_conversations_unreads({}));

  assert.equal(body.total_unread_conversations, 2);
  assert.equal(body.total_mentions, 1);
  const names = Object.fromEntries(body.conversations.map((c) => [c.id, c.name]));
  assert.equal(names.D1, "Person U_F");
  assert.equal(names.C1, "incidents");
  assert.equal(body.sources["client.counts"], "client.counts_not_available_to_app_token");
  assert.ok(!log.methods().includes("client.counts"));
  assert.ok(!log.methods().includes("conversations.list"));
  assert.ok(log.every((r) => !("Cookie" in r.headers)), "no request carried a cookie");
  assert.equal(body.unreads_read.conversations_checked, 2);
});

test("slack_conversations_unreads with a session still reads conversations.list and client.counts", async () => {
  useSession();
  const log = slack({
    "conversations.list": { ok: true, channels: [{ id: "C1", name: "general", unread_count_display: 3 }] },
    "client.counts": { ok: true, channels: [{ id: "C1", has_unreads: true, mention_count: 1 }], mpims: [], ims: [] },
  });
  const body = text(await handlers.TOOL_HANDLERS.slack_conversations_unreads({}));
  assert.deepEqual([...new Set(log.methods())].sort(), ["client.counts", "conversations.list"]);
  assert.equal(body.conversations[0].unread_count, 3);
  assert.equal(body.unreads_read, undefined);
  assert.ok(log.every((r) => r.headers.Cookie === `d=${COOKIE}`));
});

test("slack_catch_me_up with an app token and a profile that names no channels finds the unread ones the documented way", async () => {
  useApp();
  const saved = text(await handlers.handleWorkflowSave({
    profile_name: "app-mode-test",
    workflow_kind: "custom",
    channels: [],
    priority_people: [],
  }));
  assert.equal(saved.ok, true, JSON.stringify(saved));

  const recent = String(Date.now() / 1000 - 600);
  const log = slack({
    ...CHANNELS_FOR_UNREADS,
    "conversations.history": (params) => params.oldest === "1.0"
      ? { ok: true, messages: [{ ts: "3.0", user: "U_A", text: "x" }], has_more: false }
      : { ok: true, messages: [{ ts: recent, user: "U_A", text: "db down" }], has_more: false },
    "conversations.info": (params) => params.channel === "D1"
      ? { ok: true, channel: { id: "D1", is_im: true, user: "U_F", unread_count_display: 2, last_read: "1.0" } }
      : { ok: true, channel: { id: "C1", name: "incidents", last_read: "1.0", is_ext_shared: false } },
  });

  const body = text(await handlers.handleCatchMeUp({ profile_name: "app-mode-test", since: new Date(Date.now() - 3600_000).toISOString() }));

  assert.equal(body.scope.listing.conversations_checked, 2);
  assert.equal(body.scope.listing.unread_badges, "client.counts_not_available_to_app_token");
  assert.ok(body.conversations.some((c) => c.id === "C1"));
  assert.ok(!log.methods().includes("client.counts"));
  assert.ok(!log.methods().includes("conversations.list"));
  assert.ok(log.every((r) => !("Cookie" in r.headers)));
});

// ---------- the other tools carry no cookie either ----------

test("every read tool's request in app mode is sent without a cookie", async () => {
  useApp();
  const log = slack({
    "auth.test": AUTH_OK,
    "conversations.list": { ok: true, channels: [] },
    "conversations.history": { ok: true, messages: [] },
    "conversations.replies": { ok: true, messages: [] },
    "conversations.info": { ok: true, channel: { id: "C1" } },
    "search.messages": { ok: true, messages: { total: 0, matches: [] } },
    "users.info": { ok: true, user: { id: "U1", profile: {} } },
    "users.list": { ok: true, members: [] },
  });
  await handlers.handleListConversations({ types: "public_channel" });
  await handlers.handleConversationsHistory({ channel_id: "C1ABCDEFG" });
  await handlers.handleGetThread({ channel_id: "C1ABCDEFG", thread_ts: "1.0" });
  await handlers.handleSearchMessages({ query: "x" });
  await handlers.handleUsersInfo({ user_id: "U1" });
  await handlers.handleListUsers({});
  assert.ok(log.length >= 6);
  assert.ok(log.every((r) => !Object.keys(r.headers).some((k) => k.toLowerCase() === "cookie")), log.methods().join(","));
  assert.ok(log.every((r) => r.headers.Authorization === `Bearer ${APP}`));
  assert.equal(READ_TOOLS.length, 15);
});
