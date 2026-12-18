import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-web-cursor-test-"));
const API_KEY = "smcp_web_cursor_test_key";
process.env.HOME = SANDBOX;
process.env.USERPROFILE = SANDBOX;
process.env.SLACK_API_KEY = API_KEY;
process.env.SLACK_MCP_XOXP_TOKEN = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
process.env.SLACK_MCP_TOKEN_STORAGE = "file";
process.env.SLACK_MCP_MIN_REQUEST_INTERVAL_MS = "0";

const { app } = await import("../src/web-server.js");
const { READ_SCOPES } = await import("../lib/slack-app.js");
const client = await import("../lib/slack-client.js");

const realFetch = globalThis.fetch;
let server;
let baseUrl;
let slackRoutes = {};

function cursorCollection(items, perPage, key) {
  return (params) => {
    const start = params.cursor
      ? Number(Buffer.from(params.cursor, "base64url").toString().replace("at:", ""))
      : 0;
    const size = Math.min(Number(params.limit) || perPage, perPage);
    const end = Math.min(start + size, items.length);
    return {
      ok: true,
      [key]: items.slice(start, end),
      has_more: end < items.length,
      response_metadata: {
        next_cursor: end < items.length ? Buffer.from(`at:${end}`).toString("base64url") : "",
      },
    };
  };
}

before(async () => {
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    if (!href.startsWith("https://slack.com/api/")) {
      return realFetch(url, options);
    }
    const method = href.replace("https://slack.com/api/", "");
    const contentType = options.headers?.["Content-Type"] || "";
    const params = contentType.includes("x-www-form-urlencoded")
      ? Object.fromEntries(new URLSearchParams(options.body))
      : JSON.parse(options.body || "{}");

    const defaults = {
      "auth.test": { ok: true, user: "jane", user_id: "U_SELF", team: "Acme", team_id: "T1", url: "https://acme.slack.com/" },
      "conversations.info": { ok: true, channel: { id: "C00001111", name: "general", is_ext_shared: false } },
      "users.info": (p) => ({ ok: true, user: { id: p.user, real_name: `User ${p.user}`, profile: {} } }),
    };
    const route = slackRoutes[method] ?? defaults[method];
    if (!route) return new Response(JSON.stringify({ ok: false, error: "unknown_method" }));
    const body = typeof route === "function" ? route(params) : route;
    const headers = method === "auth.test" ? { "x-oauth-scopes": READ_SCOPES.join(",") } : {};
    return new Response(JSON.stringify(body), { headers });
  };

  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

beforeEach(() => {
  slackRoutes = {};
  client.clearIdentityCaches();
  try { rmSync(join(SANDBOX, ".slack-mcp-dm-cache.json"), { force: true }); } catch {}
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  rmSync(SANDBOX, { recursive: true, force: true });
});

async function apiGet(path) {
  const res = await realFetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${API_KEY}` },
  });
  return { status: res.status, body: await res.json() };
}

test("REST /conversations/:id/history walks pages via cursor and next_cursor", async () => {
  slackRoutes["conversations.history"] = cursorCollection(
    [
      { ts: "1700000005.0", user: "U1", text: "m5" },
      { ts: "1700000004.0", user: "U1", text: "m4" },
      { ts: "1700000003.0", user: "U1", text: "m3" },
    ],
    2,
    "messages",
  );

  const p1 = await apiGet("/conversations/C00001111/history?limit=2");
  assert.equal(p1.status, 200);
  assert.equal(p1.body.messages.length, 2);
  assert.ok(p1.body.next_cursor);

  const p2 = await apiGet(`/conversations/C00001111/history?limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`);
  assert.equal(p2.status, 200);
  assert.equal(p2.body.messages.length, 1);
  assert.equal(p2.body.next_cursor, null);
});

test("REST /conversations/:id/thread/:ts passes limit and cursor across pages", async () => {
  slackRoutes["conversations.replies"] = cursorCollection(
    [
      { ts: "1700000001.0", thread_ts: "1700000001.0", user: "U1", text: "root" },
      { ts: "1700000002.0", thread_ts: "1700000001.0", user: "U1", text: "r1" },
      { ts: "1700000003.0", thread_ts: "1700000001.0", user: "U1", text: "r2" },
    ],
    2,
    "messages",
  );

  const p1 = await apiGet("/conversations/C00001111/thread/1700000001.0?limit=2");
  assert.equal(p1.status, 200);
  assert.equal(p1.body.messages.length, 2);
  assert.ok(p1.body.next_cursor);

  const p2 = await apiGet(`/conversations/C00001111/thread/1700000001.0?limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`);
  assert.equal(p2.status, 200);
  assert.equal(p2.body.messages.length, 1);
  assert.equal(p2.body.next_cursor, null);
});

test("REST /search walks minted search cursors and rejects a mismatched cursor with 400", async () => {
  slackRoutes["search.messages"] = (params) => {
    const page = Number(params.page) || 1;
    const all = [
      { ts: "1700000002.0", user: "U1", text: "alpha", channel: { id: "C00001111", name: "general" } },
      { ts: "1700000001.0", user: "U1", text: "beta", channel: { id: "C00001111", name: "general" } },
    ];
    return {
      ok: true,
      messages: {
        total: 2,
        paging: { page, pages: 2, count: 1, total: 2 },
        matches: [all[page - 1]],
      },
    };
  };

  const p1 = await apiGet("/search?q=deploy&count=1");
  assert.equal(p1.status, 200);
  assert.equal(p1.body.matches.length, 1);
  assert.ok(p1.body.next_cursor);

  const p2 = await apiGet(`/search?q=deploy&count=1&cursor=${encodeURIComponent(p1.body.next_cursor)}`);
  assert.equal(p2.status, 200);
  assert.equal(p2.body.matches[0].text, "beta");
  assert.equal(p2.body.next_cursor, null);

  // Cursor minted for q=deploy must be rejected with HTTP 400 when used on q=other
  const wrongQuery = await apiGet(`/search?q=other&count=1&cursor=${encodeURIComponent(p1.body.next_cursor)}`);
  assert.equal(wrongQuery.status, 400);
  assert.equal(wrongQuery.body.code, "invalid_cursor");
});

test("REST /conversations and /users pass cursor through and treat blank cursor as first page", async () => {
  slackRoutes["conversations.list"] = cursorCollection(
    [{ id: "C1", name: "one" }, { id: "C2", name: "two" }, { id: "C3", name: "three" }],
    2,
    "channels",
  );
  slackRoutes["users.list"] = cursorCollection(
    [
      { id: "U1", name: "a", real_name: "Alice", profile: {} },
      { id: "U2", name: "b", real_name: "Bob", profile: {} },
      { id: "U3", name: "c", real_name: "Carol", profile: {} },
    ],
    2,
    "members",
  );

  const c1 = await apiGet("/conversations?types=public_channel&limit=2");
  assert.equal(c1.status, 200);
  assert.ok(c1.body.next_cursor);
  const c2 = await apiGet(`/conversations?types=public_channel&limit=2&cursor=${encodeURIComponent(c1.body.next_cursor)}`);
  assert.equal(c2.status, 200);
  assert.equal(c2.body.conversations.length, 1);
  assert.equal(c2.body.next_cursor, null);

  const u1 = await apiGet("/users?limit=2");
  assert.equal(u1.status, 200);
  assert.ok(u1.body.next_cursor);
  const u2 = await apiGet(`/users?limit=2&cursor=${encodeURIComponent(u1.body.next_cursor)}`);
  assert.equal(u2.status, 200);
  assert.equal(u2.body.users.length, 1);
  assert.equal(u2.body.next_cursor, null);

  const blank = await apiGet("/users?limit=2&cursor=%20");
  assert.equal(blank.status, 200);
  assert.equal(blank.body.users.length, 2);
});

test("REST /conversations/:id/full marks truncated exports, resumes via cursor, and caps max_messages at 10000", async () => {
  let seenLimits = [];
  const baseRoute = cursorCollection(
    [
      { ts: "1700000005.0", user: "U1", text: "m5" },
      { ts: "1700000004.0", user: "U1", text: "m4" },
      { ts: "1700000003.0", user: "U1", text: "m3" },
    ],
    2,
    "messages",
  );
  slackRoutes["conversations.history"] = (params) => {
    seenLimits.push(Number(params.limit));
    return baseRoute(params);
  };

  const p1 = await apiGet("/conversations/C00001111/full?max_messages=2&include_threads=false");
  assert.equal(p1.status, 200);
  assert.equal(p1.body.total_messages, 2);
  assert.equal(p1.body.truncated, true);
  assert.ok(p1.body.next_cursor);
  assert.deepEqual(p1.body.messages.map((m) => m.text), ["m4", "m5"]);

  const p2 = await apiGet(
    `/conversations/C00001111/full?max_messages=2&include_threads=false&cursor=${encodeURIComponent(p1.body.next_cursor)}`
  );
  assert.equal(p2.status, 200);
  assert.equal(p2.body.total_messages, 1);
  assert.equal("truncated" in p2.body, false);
  assert.equal("next_cursor" in p2.body, false);
  assert.deepEqual(p2.body.messages.map((m) => m.text), ["m3"]);

  // Blank cursor and oversized max_messages=50000 (+ repeated output_file query array safely ignored)
  seenLimits = [];
  const full = await apiGet(
    "/conversations/C00001111/full?max_messages=50000&include_threads=false&cursor=%20%20&output_file=a.json&output_file=b.json"
  );
  assert.equal(full.status, 200);
  assert.equal(full.body.total_messages, 3);
  assert.equal("truncated" in full.body, false);
  assert.equal("saved_to" in full.body, false);
  assert.deepEqual(seenLimits, [100, 100]);
});
