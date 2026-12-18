import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Cursors on the five paged reads, walked page by page through the real client
// with fetch replaced: no Slack request is made, and no real credential, token
// file, Keychain entry or Chrome profile is read. Each walk runs once with an
// app token (sent form-encoded, no Cookie) and once with a browser session.
const SANDBOX = mkdtempSync(join(tmpdir(), "slack-mcp-cursor-test-"));
const EMPTY_CHROME = mkdtempSync(join(tmpdir(), "slack-mcp-cursor-chrome-"));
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
const { TOKEN_FILE, _resetExtractionErrorForTests } = await import("../lib/token-store.js");
const { READ_SCOPES } = await import("../lib/slack-app.js");
const { TOOLS } = await import("../lib/tools.js");
const { resetLifeboatThrottle } = await import("../lib/lifeboat.js");

const APP = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION = "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const COOKIE = "xoxd-fixture-cookie";
const DM_CACHE = join(SANDBOX, ".slack-mcp-dm-cache.json");
const originalFetch = globalThis.fetch;

const KINDS = {
  app() {
    delete process.env.SLACK_TOKEN;
    delete process.env.SLACK_COOKIE;
    process.env.SLACK_MCP_XOXP_TOKEN = APP;
  },
  session() {
    delete process.env.SLACK_MCP_XOXP_TOKEN;
    process.env.SLACK_TOKEN = SESSION;
    process.env.SLACK_COOKIE = COOKIE;
  },
};

const AUTH_OK = { ok: true, user: "jane", user_id: "U_SELF", team: "Acme", team_id: "T1", url: "https://acme.slack.com/" };

/** Replace fetch with a router by Slack method name; returns the request log. */
function slack(routes) {
  const log = [];
  globalThis.fetch = async (url, options) => {
    const method = String(url).replace("https://slack.com/api/", "");
    const contentType = options.headers["Content-Type"] || "";
    const form = contentType.includes("x-www-form-urlencoded");
    const params = form ? Object.fromEntries(new URLSearchParams(options.body)) : JSON.parse(options.body || "{}");
    log.push({ method, params, form, headers: options.headers });
    const route = { "auth.test": AUTH_OK, "conversations.info": { ok: true, channel: { id: "C1" } }, "users.info": { ok: true, user: { id: "U1", real_name: "Una", profile: {} } }, ...routes }[method];
    if (!route) return new Response(JSON.stringify({ ok: false, error: "unknown_method" }));
    const body = typeof route === "function" ? route(params) : route;
    const headers = method === "auth.test" ? { "x-oauth-scopes": READ_SCOPES.join(",") } : {};
    return new Response(JSON.stringify(body), { headers });
  };
  log.of = (method) => log.filter((r) => r.method === method);
  return log;
}

/** A cursor-paginated Slack collection: Slack's own cursors, opaque to the server. */
function cursorPages(items, perPage, key) {
  return (params) => {
    const start = params.cursor ? Number(Buffer.from(params.cursor, "base64url").toString().replace("at:", "")) : 0;
    const size = Math.min(Number(params.limit) || perPage, perPage);
    const end = Math.min(start + size, items.length);
    return {
      ok: true,
      [key]: items.slice(start, end),
      has_more: end < items.length,
      response_metadata: { next_cursor: end < items.length ? Buffer.from("at:" + end).toString("base64url") : "" },
    };
  };
}

const text = (result) => JSON.parse(result.content[0].text);
const once = (list) => assert.equal(new Set(list).size, list.length, "an item came back twice: " + list.join(","));

/** Call fn(cursor) until next_cursor is null; returns every page. */
async function walk(fn, { maxPages = 20 } = {}) {
  const pages = [];
  let cursor;
  do {
    const page = text(await fn(cursor));
    pages.push(page);
    cursor = page.next_cursor;
    assert.ok(pages.length <= maxPages, "walk did not end");
  } while (cursor);
  return pages;
}

beforeEach(() => {
  _resetExtractionErrorForTests();
  client.clearIdentityCaches();
  resetLifeboatThrottle();
  try { rmSync(TOKEN_FILE, { force: true }); } catch {}
  try { rmSync(DM_CACHE, { force: true }); } catch {}
  delete process.env.SLACK_MCP_READ_ONLY;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of ["SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXP_TOKEN", "SLACK_MCP_READ_ONLY"]) delete process.env[name];
});

// ---------- the schema ----------

test("the paged reads take a cursor and say how to continue; no other tool does", () => {
  // slack_get_full_conversation joins them because a truncated export returns a
  // next_cursor, and a cursor no tool accepts cannot be resumed from.
  const paged = ["slack_conversations_history", "slack_get_thread", "slack_search_messages", "slack_list_conversations", "slack_list_users", "slack_get_full_conversation"];
  for (const tool of TOOLS) {
    const has = Boolean(tool.inputSchema.properties?.cursor);
    assert.equal(has, paged.includes(tool.name), tool.name);
    if (has) {
      assert.equal(tool.inputSchema.properties.cursor.type, "string");
      assert.match(tool.description, /next_cursor as cursor/, tool.name);
      assert.ok(!(tool.inputSchema.required || []).includes("cursor"));
    }
  }
});

for (const [kind, use] of Object.entries(KINDS)) {
  // An app token is form-encoded on every method; a session only on the few that need it.
  const sentAs = (r) => { if (kind === "app") assert.equal(r.form, true, "app request encoding for " + r.method); };
  const cookieOk = (log) => assert.ok(log.every((r) => ("Cookie" in r.headers) === (kind === "session")), kind + " cookie header");

  // ---------- history ----------

  test("history (" + kind + "): walking the cursors returns every message once and ends with null", async () => {
    use();
    const all = Array.from({ length: 7 }, (_, i) => ({ ts: "100" + i + ".000000", user: "U1", text: "m" + i }));
    const log = slack({ "conversations.history": cursorPages(all, 3, "messages") });

    const pages = await walk((cursor) => handlers.handleConversationsHistory({ channel_id: "C1ABCDEFG", limit: 3, resolve_users: false, ...(cursor ? { cursor } : {}) }));

    assert.deepEqual(pages.map((p) => p.message_count), [3, 3, 1]);
    const ts = pages.flatMap((p) => p.messages.map((m) => m.ts));
    assert.deepEqual(ts, all.map((m) => m.ts));
    once(ts);
    assert.equal(pages.at(-1).next_cursor, null);
    assert.equal(pages.at(-1).has_more, false);
    const sent = log.of("conversations.history");
    assert.equal(sent.length, 3);
    assert.equal("cursor" in sent[0].params, false);
    assert.equal(sent[1].params.cursor, pages[0].next_cursor);
    assert.equal(sent[2].params.cursor, pages[1].next_cursor);
    assert.ok(sent.every((r) => String(r.params.limit) === "3"), "the page size never grows with a cursor");
    sent.forEach(sentAs);
    cookieOk(log);
  });

  test("history (" + kind + "): a cursor keeps oldest and latest, the boundary flag and the default limit", async () => {
    use();
    const log = slack({ "conversations.history": cursorPages([{ ts: "1.0", user: "U1", text: "a" }], 50, "messages") });
    await handlers.handleConversationsHistory({ channel_id: "C1ABCDEFG", oldest: "1", latest: "9", cursor: "abc", resolve_users: false });
    const sent = log.of("conversations.history")[0].params;
    assert.equal(String(sent.limit), "50");
    assert.equal(sent.cursor, "abc");
    assert.equal(String(sent.oldest), "1");
    assert.equal(String(sent.latest), "9");
    assert.ok(String(sent.inclusive) === "true");
  });

  // ---------- thread ----------

  test("thread (" + kind + "): walking the cursors returns the parent and every reply once, even when Slack repeats the parent", async () => {
    use();
    const parent = { ts: "2000.000000", thread_ts: "2000.000000", user: "U1", text: "parent" };
    const replies = Array.from({ length: 5 }, (_, i) => ({ ts: "2001.00000" + i, thread_ts: "2000.000000", user: "U1", text: "r" + i }));
    const log = slack({
      "conversations.replies": (params) => {
        const page = cursorPages(replies, 2, "messages")(params);
        // Slack's page: the parent leads every page.
        page.messages = [parent, ...page.messages];
        return page;
      },
    });

    const pages = await walk((cursor) => handlers.handleGetThread({ channel_id: "C1ABCDEFG", thread_ts: "2000.000000", ...(cursor ? { cursor } : {}) }));

    const ts = pages.flatMap((p) => p.messages.map((m) => m.ts));
    assert.deepEqual(ts, [parent.ts, ...replies.map((m) => m.ts)]);
    once(ts);
    assert.equal(pages[0].messages[0].is_parent, true);
    assert.equal(pages.at(-1).next_cursor, null);
    const sent = log.of("conversations.replies");
    assert.equal(sent.length, 3);
    assert.equal("cursor" in sent[0].params, false);
    assert.equal(sent[1].params.cursor, pages[0].next_cursor);
    sent.forEach(sentAs);
    cookieOk(log);
  });

  // ---------- search ----------

  test("search (" + kind + "): walking the cursors returns every hit once, by the documented page and pages", async () => {
    use();
    const hits = Array.from({ length: 5 }, (_, i) => ({ ts: "300" + i + ".000000", user: "U1", text: "hit " + i, channel: { id: "C1", name: "general" }, permalink: "https://acme.slack.com/p" + i }));
    const log = slack({
      "search.messages": (params) => {
        const count = Number(params.count);
        const page = Number(params.page || 1);
        return {
          ok: true,
          query: params.query,
          messages: {
            total: hits.length,
            paging: { count, total: hits.length, page, pages: Math.ceil(hits.length / count) },
            matches: hits.slice((page - 1) * count, page * count),
          },
        };
      },
    });

    const pages = await walk((cursor) => handlers.handleSearchMessages({ query: "hit", count: 2, ...(cursor ? { cursor } : {}) }));

    assert.deepEqual(pages.map((p) => p.matches.length), [2, 2, 1]);
    const ts = pages.flatMap((p) => p.matches.map((m) => m.ts));
    assert.deepEqual(ts, hits.map((m) => m.ts));
    once(ts);
    assert.equal(pages.at(-1).next_cursor, null);
    const sent = log.of("search.messages");
    assert.deepEqual(sent.map((r) => r.params.page), [undefined, "2", "3"]);
    sent.forEach(sentAs);
    cookieOk(log);
  });

  test("search (" + kind + "): a cursor never widens the page size, and a cursor from another search is refused without a request", async () => {
    use();
    const log = slack({
      "search.messages": (params) => ({
        ok: true,
        messages: { total: 9, paging: { count: Number(params.count), page: Number(params.page || 1), pages: Math.ceil(9 / Number(params.count)), total: 9 }, matches: [] },
      }),
    });
    const first = text(await handlers.handleSearchMessages({ query: "hit", count: 3 }));
    assert.ok(first.next_cursor);

    await handlers.handleSearchMessages({ query: "hit", count: 100, cursor: first.next_cursor });
    assert.equal(Number(log.of("search.messages")[1].params.count), 3);

    for (const cursor of [first.next_cursor, "not-a-cursor", Buffer.from(JSON.stringify({ p: 2, n: 100000, q: "x" })).toString("base64url")]) {
      const refused = await handlers.handleSearchMessages({ query: "other", cursor });
      assert.equal(refused.isError, true);
      assert.equal(text(refused).code, "invalid_cursor");
    }
    assert.equal(log.filter((r) => r.method === "search.messages").length, 2, "refused cursors made no search request");
  });

  // ---------- list_conversations ----------

  test("list_conversations (" + kind + "): walking the cursors returns every conversation once, the cached DMs on the first page only", async () => {
    use();
    const channels = Array.from({ length: 5 }, (_, i) => ({ id: "C" + i, name: "chan" + i, is_channel: true }));
    channels.splice(3, 0, { id: "D_CACHED_IN_LIST", is_im: true, user: "U1" });
    writeFileSync(DM_CACHE, JSON.stringify({
      updated: Date.now(),
      dms: {
        D_CACHED_IN_LIST: { id: "D_CACHED_IN_LIST", name: "Una", type: "dm", user_id: "U1" },
        D_CACHED_ONLY: { id: "D_CACHED_ONLY", name: "Bo", type: "dm", user_id: "U2" },
      },
    }));
    const log = slack({ "conversations.list": cursorPages(channels, 2, "channels") });

    const pages = await walk((cursor) => handlers.handleListConversations({ types: "public_channel", limit: 2, ...(cursor ? { cursor } : {}) }));

    const ids = pages.flatMap((p) => p.conversations.map((c) => c.id));
    once(ids);
    assert.deepEqual([...ids].sort(), [...channels.map((c) => c.id), "D_CACHED_ONLY"].sort());
    assert.equal(pages.at(-1).next_cursor, null);
    assert.ok(pages.slice(1).every((p) => p.conversations.every((c) => c.id !== "D_CACHED_ONLY")));
    const sent = log.of("conversations.list");
    assert.equal(sent.length, 3);
    assert.equal("cursor" in sent[0].params, false);
    assert.equal(sent[1].params.cursor, pages[0].next_cursor);
    assert.ok(sent.every((r) => String(r.params.limit) === "2"));
    sent.forEach(sentAs);
    cookieOk(log);
  });

  test("list_conversations (" + kind + "): a cursor does not start DM discovery again", async () => {
    use();
    const log = slack({ "conversations.list": { ok: true, channels: [] }, "users.list": { ok: true, members: [{ id: "U9", name: "x" }] }, "conversations.open": { ok: true, channel: { id: "D9" } } });
    await handlers.handleListConversations({ types: "im", discover_dms: true, cursor: "abc" });
    assert.deepEqual(log.map((r) => r.method).filter((m) => m !== "auth.test"), ["conversations.list"]);
  });

  // ---------- list_users ----------

  test("list_users (" + kind + "): a limit that stops before the end returns the cursor, and walking returns every user once", async () => {
    use();
    const members = Array.from({ length: 11 }, (_, i) => ({ id: "U" + i, name: "u" + i, real_name: "User " + i, profile: {} }));
    members[2].deleted = true;
    members[6].is_bot = true;
    const page = cursorPages(members, 4, "members");
    const log = slack({ "users.list": page });
    const kept = members.filter((m) => !m.deleted && !m.is_bot).map((m) => m.id);

    const pages = await walk((cursor) => handlers.handleListUsers({ limit: 3, ...(cursor ? { cursor } : {}) }));

    assert.ok(pages.every((p) => p.count <= 3), "a cursor never raises the limit");
    assert.ok(pages.slice(0, -1).every((p) => p.count === 3 && p.next_cursor));
    const ids = pages.flatMap((p) => p.users.map((u) => u.id));
    assert.deepEqual(ids, kept);
    once(ids);
    assert.equal(pages.at(-1).next_cursor, null);
    log.of("users.list").forEach(sentAs);
    cookieOk(log);
  });

  test("list_users (" + kind + "): a limit past the end reads to the end in one call and returns null", async () => {
    use();
    const members = Array.from({ length: 9 }, (_, i) => ({ id: "U" + i, name: "u" + i, profile: {} }));
    const log = slack({ "users.list": cursorPages(members, 4, "members") });
    const body = text(await handlers.handleListUsers({}));
    assert.equal(body.count, 9);
    assert.equal(body.next_cursor, null);
    assert.equal(log.of("users.list").length, 3);
  });

  // ---------- full_conversation ----------

  test("full_conversation (" + kind + "): walking truncated exports via next_cursor returns every message once and omits truncated at the end", async () => {
    use();
    // Slack history serves newest-first; each export sorts its batch oldest-first.
    const newestFirst = Array.from({ length: 7 }, (_, i) => ({ ts: String(1700000010 - i) + ".000000", user: "U1", text: "m" + (7 - i) }));
    const log = slack({ "conversations.history": cursorPages(newestFirst, 2, "messages") });

    const exports = await walk((cursor) =>
      handlers.handleGetFullConversation({
        channel_id: "C1ABCDEFG",
        max_messages: 3,
        include_threads: false,
        ...(cursor ? { cursor } : {}),
      })
    );

    assert.deepEqual(exports.map((e) => e.total_messages), [3, 3, 1]);
    assert.equal(exports[0].truncated, true);
    assert.equal(exports[1].truncated, true);
    assert.equal("truncated" in exports[2], false);
    assert.equal("next_cursor" in exports[2], false);
    const ts = exports.flatMap((e) => e.messages.map((m) => m.ts));
    once(ts);
    assert.deepEqual([...ts].sort(), newestFirst.map((m) => m.ts).sort());
    const sent = log.of("conversations.history");
    assert.equal("cursor" in sent[0].params, false);
    sent.forEach(sentAs);
    cookieOk(log);
  });

  // ---------- no cursor: the request and the result are what they were ----------

  test("without a cursor (" + kind + ") each request carries the parameters it carried before, and every earlier field is still there", async () => {
    use();
    const log = slack({
      "conversations.history": { ok: true, messages: [{ ts: "1.0", user: "U1", text: "a" }], has_more: false },
      "conversations.replies": { ok: true, messages: [{ ts: "2.0", user: "U1", text: "a" }] },
      "search.messages": { ok: true, messages: { total: 1, paging: { page: 1, pages: 1, count: 20, total: 1 }, matches: [{ ts: "3.0", user: "U1", text: "a", channel: { id: "C1", name: "c" } }] } },
      "conversations.list": { ok: true, channels: [{ id: "C1", name: "c" }] },
      "users.list": { ok: true, members: [{ id: "U1", name: "u", profile: {} }] },
    });

    const history = text(await handlers.handleConversationsHistory({ channel_id: "C1ABCDEFG", resolve_users: false }));
    const thread = text(await handlers.handleGetThread({ channel_id: "C1ABCDEFG", thread_ts: "2.0" }));
    const search = text(await handlers.handleSearchMessages({ query: "a" }));
    const list = text(await handlers.handleListConversations({ types: "public_channel" }));
    const users = text(await handlers.handleListUsers({}));

    const keys = (m) => Object.keys(log.of(m)[0].params).sort();
    assert.deepEqual(keys("conversations.history"), ["channel", "include_all_metadata", "limit"]);
    assert.deepEqual(keys("conversations.replies"), ["channel", "include_all_metadata", "ts"]);
    assert.deepEqual(keys("search.messages"), ["count", "query", "sort", "sort_dir"]);
    assert.deepEqual(keys("conversations.list"), ["exclude_archived", "limit", "types"]);
    assert.deepEqual(keys("users.list"), ["limit"]);

    for (const [name, body, fields] of [
      ["history", history, ["channel", "message_count", "has_more", "messages"]],
      ["thread", thread, ["channel", "thread_ts", "message_count", "messages"]],
      ["search", search, ["query", "total", "matches"]],
      ["list", list, ["count", "conversations", "cached_dms"]],
      ["users", users, ["count", "users"]],
    ]) {
      for (const field of fields) assert.ok(field in body, name + " lost " + field);
      assert.equal(body.next_cursor, null, name + " next_cursor at the end");
    }
  });
}
