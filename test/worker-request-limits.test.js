import test from "node:test";
import assert from "node:assert/strict";
import worker from "../workers/mcp-worker.js";

const maxBytes = 1024 * 1024;
const requestBody = (body, headers = {}) => new Request("https://worker.test/mcp", {
  method: "POST", body, headers, duplex: "half"
});
const call = request => worker.fetch(request, {});
const initialize = extra => JSON.stringify({
  jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", ...extra }
});

test("normal initialization and small batches still work", async () => {
  const response = await call(requestBody(initialize()));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.protocolVersion, "2025-06-18");
  const batch = await call(requestBody(`[${initialize()},${initialize()}]`));
  assert.equal((await batch.json()).length, 2);
});

test("declared oversized body is cancelled without consuming it", async () => {
  let cancelled = false;
  let pulled = false;
  const body = new ReadableStream({
    pull() { pulled = true; },
    cancel() { cancelled = true; }
  }, { highWaterMark: 0 });
  const response = await call(requestBody(body, { "content-length": String(maxBytes + 1) }));
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error.code, -32600);
  assert.equal(cancelled, true);
  assert.equal(pulled, false);
});

test("chunked body without a size header stops at the limit", async () => {
  let reads = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      reads++;
      controller.enqueue(new Uint8Array(256 * 1024).fill(32));
    },
    cancel() { cancelled = true; }
  }, { highWaterMark: 0 });
  const response = await call(requestBody(body));
  assert.equal(response.status, 413);
  assert.equal(reads, 5);
  assert.equal(cancelled, true);
});

test("UTF-8 bytes count even when the declared length is small", async () => {
  const body = initialize({ label: "😀".repeat(270000) });
  assert.ok(body.length < maxBytes);
  assert.ok(new TextEncoder().encode(body).byteLength > maxBytes);
  const response = await call(requestBody(body, { "content-length": "1" }));
  assert.equal(response.status, 413);
});

test("exactly 1 MiB is accepted and one extra byte is rejected", async () => {
  const body = initialize();
  const padded = body + " ".repeat(maxBytes - body.length);
  assert.equal((await call(requestBody(padded))).status, 200);
  assert.equal((await call(requestBody(padded + " "))).status, 413);
});

test("UTF-8 split across stream chunks is decoded correctly", async () => {
  const bytes = new TextEncoder().encode(initialize({ label: "😀" }));
  const emojiStart = bytes.indexOf(0xf0);
  const body = new ReadableStream({ start(controller) {
    controller.enqueue(bytes.slice(0, emojiStart + 1));
    controller.enqueue(bytes.slice(emojiStart + 1));
    controller.close();
  } });
  assert.equal((await call(requestBody(body))).status, 200);
});

test("deep nesting is rejected before dispatch, string braces are allowed", async () => {
  const nested = '['.repeat(65) + '0' + ']'.repeat(65);
  const response = await call(requestBody(nested));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.message, "Request nesting too deep");
  const quoted = initialize({ label: '[{'.repeat(200) + '\\"' });
  assert.equal((await call(requestBody(quoted))).status, 200);
});

test("batch size is bounded independently of body bytes", async () => {
  const valid = `[${Array(100).fill(initialize()).join(",")}]`;
  const invalid = `[${Array(101).fill(initialize()).join(",")}]`;
  assert.equal((await call(requestBody(valid))).status, 200);
  assert.equal((await call(requestBody(invalid))).status, 400);
  assert.equal((await call(requestBody("[]"))).status, 400);
});

test("malformed JSON and invalid request entries have JSON-RPC errors", async () => {
  const malformed = await call(requestBody("{"));
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, -32700);
  const invalid = await call(requestBody("[null,42]"));
  assert.deepEqual((await invalid.json()).map(entry => entry.error.code), [-32600, -32600]);
});

test("worker advertises no hosted upgrade stubs and sends app tokens form-encoded without a Cookie header", async () => {
  const listRes = await call(requestBody(JSON.stringify({
    jsonrpc: "2.0", id: 2, method: "tools/list", params: {}
  })));
  assert.equal(listRes.status, 200);
  const tools = (await listRes.json()).result.tools;
  const names = tools.map((t) => t.name);
  assert.equal(names.includes("slack_smart_search"), false);
  assert.equal(names.includes("slack_triage"), false);

  const origFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, headers: init?.headers || {}, body: init?.body });
    return new Response(JSON.stringify({ ok: true, channels: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };
  try {
    // 1. xoxp- app token with NO cookie works, sends form-encoded body, and omits Cookie header even if SLACK_COOKIE is present
    const appCall = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "slack_list_conversations", arguments: { types: "public_channel,im", limit: 10 } }
      })),
      { SLACK_TOKEN: "xoxp-111-222-333-app", SLACK_COOKIE: "xoxd-stale-session-cookie" }
    );
    assert.equal(appCall.status, 200);
    const appJson = await appCall.json();
    assert.notEqual(appJson.result?.isError, true);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].headers.Cookie, undefined, "app token must never send a Cookie header");
    assert.match(seen[0].headers["Content-Type"], /application\/x-www-form-urlencoded/);

    // 2. xoxc- session token WITHOUT cookie is rejected before hitting Slack
    const sessionMissingCookie = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "slack_list_conversations", arguments: {} }
      })),
      { SLACK_TOKEN: "xoxc-111-222-333-session" }
    );
    const missingBody = await sessionMissingCookie.json();
    assert.equal(missingBody.result?.isError, true);
    assert.match(missingBody.result?.content?.[0]?.text || "", /missing_credentials/);
    assert.equal(seen.length, 1, "must not call Slack when session cookie is missing");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("worker slackApi omits undefined and null parameters across form-encoded and JSON calls", async () => {
  const origFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, headers: init?.headers || {}, body: String(init?.body || "") });
    if (url.endsWith("/chat.postMessage")) {
      return Response.json({ ok: true, ts: "1700000001.000100" });
    }
    if (url.endsWith("/conversations.history")) {
      const hasCursor = String(init?.body || "").includes("cursor=page2");
      return Response.json({
        ok: true,
        messages: [{ ts: hasCursor ? "2" : "1", text: "hello" }],
        response_metadata: { next_cursor: hasCursor ? "" : "page2" }
      });
    }
    if (url.endsWith("/users.list")) {
      return Response.json({
        ok: true,
        members: [{ id: "U1", name: "alice", real_name: "Alice Smith", profile: { email: "alice@example.com" } }],
        response_metadata: { next_cursor: "" }
      });
    }
    return Response.json({ ok: true });
  };

  try {
    const appEnv = { SLACK_TOKEN: "xoxe.xoxp-1-rotating-app-token" };
    const sessionEnv = { SLACK_TOKEN: "xoxc-111-222-333-session", SLACK_COOKIE: "xoxd-cookie" };

    // 1. slack_send_message with omitted thread_ts under app token (form-encoded)
    await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "slack_send_message", arguments: { channel_id: "C123", text: "ship it" } }
      })),
      appEnv
    );
    const sendFormParams = new URLSearchParams(seen[0].body);
    assert.equal(sendFormParams.get("channel"), "C123");
    assert.equal(sendFormParams.get("text"), "ship it");
    assert.equal(sendFormParams.has("thread_ts"), false, "omitted thread_ts must not serialize as thread_ts=undefined");
    assert.doesNotMatch(seen[0].body, /undefined|null/);

    // 2. slack_send_message with explicit thread_ts: null under session token (JSON)
    await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "slack_send_message", arguments: { channel_id: "C123", text: "top-level", thread_ts: null } }
      })),
      sessionEnv
    );
    const sendJson = JSON.parse(seen[1].body);
    assert.deepEqual(sendJson, { channel: "C123", text: "top-level" });

    // 3. slack_get_full_conversation without oldest/latest under app token (form-encoded, 2 pages)
    const exportRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C123" } }
      })),
      appEnv
    );
    const exportPayload = JSON.parse((await exportRes.json()).result.content[0].text);
    assert.equal(exportPayload.count, 2);
    const page1Params = new URLSearchParams(seen[2].body);
    assert.equal(page1Params.has("oldest"), false);
    assert.equal(page1Params.has("latest"), false);
    assert.equal(page1Params.has("cursor"), false, "page 1 must not send cursor=undefined");
    const page2Params = new URLSearchParams(seen[3].body);
    assert.equal(page2Params.get("cursor"), "page2");

    // 4. slack_users_search page 1 under app token (form-encoded)
    const usersRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "slack_users_search", arguments: { query: "alice" } }
      })),
      appEnv
    );
    const usersPayload = JSON.parse((await usersRes.json()).result.content[0].text);
    assert.equal(usersPayload.total_matches, 1);
    const usersFormParams = new URLSearchParams(seen[4].body);
    assert.equal(usersFormParams.get("limit"), "200");
    assert.equal(usersFormParams.has("cursor"), false, "users.list page 1 must not send cursor=undefined");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("worker slack_conversations_unreads computes unreads for app tokens via documented methods and enforces subrequest budget", async () => {
  const origFetch = globalThis.fetch;
  let seen = [];

  // Scenario A: xoxp- app token with unread DM, unread channel with @mention + self message, active thread reply, and beyond-cap mention
  globalThis.fetch = async (url, init) => {
    const method = url.replace("https://slack.com/api/", "");
    const params = new URLSearchParams(String(init?.body || ""));
    seen.push({ method, params, headers: init?.headers || {} });

    if (method === "auth.test") {
      return Response.json({ ok: true, user_id: "USELF", team_id: "T1" });
    }
    if (method === "users.conversations") {
      return Response.json({
        ok: true,
        channels: [
          { id: "C_GEN", name: "general", is_channel: true },
          { id: "C_QUIET", name: "quiet", is_channel: true },
          { id: "D_ALICE", is_im: true, user: "UALICE" },
          { id: "C_BEYOND", name: "beyond-cap", is_channel: true },
        ],
        response_metadata: { next_cursor: "" },
      });
    }
    if (method === "conversations.info") {
      const ch = params.get("channel");
      if (ch === "D_ALICE") {
        return Response.json({
          ok: true,
          channel: { id: "D_ALICE", is_im: true, user: "UALICE", last_read: "100.0", unread_count_display: 3, latest: { ts: "105.0" } },
        });
      }
      if (ch === "C_GEN") {
        return Response.json({ ok: true, channel: { id: "C_GEN", name: "general", last_read: "200.0" } });
      }
      if (ch === "C_QUIET") {
        return Response.json({ ok: true, channel: { id: "C_QUIET", name: "quiet", last_read: "300.0" } });
      }
      if (ch === "C_BEYOND") {
        return Response.json({ ok: true, channel: { id: "C_BEYOND", name: "beyond-cap", last_read: "400.0" } });
      }
    }
    if (method === "conversations.history") {
      const ch = params.get("channel");
      if (ch === "C_GEN") {
        return Response.json({
          ok: true,
          messages: [
            { ts: "203.0", user: "USELF", text: "my own message must not count as unread" },
            { ts: "202.0", user: "UBOB", text: "hey <@USELF> need sign-off" },
            { ts: "201.0", user: "UBOB", text: "deploy finished" },
          ],
          has_more: false,
        });
      }
      if (ch === "C_QUIET") {
        return Response.json({ ok: true, messages: [], has_more: false });
      }
    }
    if (method === "search.messages") {
      const q = params.get("query") || "";
      if (q === "<@USELF>") {
        return Response.json({
          ok: true,
          messages: {
            matches: [
              { ts: "405.0", user: "UCAROL", text: "ping <@USELF>", channel: { id: "C_BEYOND", name: "beyond-cap" } },
            ],
          },
        });
      }
      return Response.json({
        ok: true,
        messages: {
          matches: [
            {
              ts: "305.0",
              thread_ts: "290.0",
              user: "UDAVE",
              text: "replied in thread",
              permalink: "https://example.slack.com/archives/C_QUIET/p305000000?thread_ts=290.0",
              channel: { id: "C_QUIET", name: "quiet" },
            },
          ],
        },
      });
    }
    if (method === "users.info") {
      return Response.json({ ok: true, user: { id: "UALICE", real_name: "Alice Nguyen", name: "alice" } });
    }
    return Response.json({ ok: false, error: `unexpected_method_${method}` });
  };

  try {
    const res = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: { max_conversations: 3 } }
      })),
      { SLACK_TOKEN: "xoxp-111-222-333-app", SLACK_COOKIE: "xoxd-ignored" }
    );
    const json = await res.json();
    assert.notEqual(json.result?.isError, true);
    const payload = JSON.parse(json.result.content[0].text);

    assert.equal(seen.some((s) => s.method === "conversations.list"), false, "app mode must not rely on conversations.list");
    assert.equal(seen.every((s) => s.headers.Cookie === undefined), true, "app mode must never send Cookie header");
    assert.equal(
      seen.filter((s) => s.method === "conversations.history" && s.params.get("channel") === "D_ALICE").length,
      0,
      "DM with numeric unread_count_display must not spend an extra conversations.history subrequest"
    );

    assert.equal(payload.total_unread_conversations, 4);
    assert.equal(payload.total_mentions, 2);
    assert.equal(payload.all_clear, false);
    const byId = new Map(payload.conversations.map((c) => [c.id, c]));
    assert.equal(byId.get("D_ALICE")?.name, "Alice Nguyen");
    assert.equal(byId.get("D_ALICE")?.unread_count, 3);
    assert.equal(byId.get("C_GEN")?.unread_count, 2, "self-authored messages after last_read must be excluded");
    assert.equal(byId.get("C_GEN")?.mention_count, 1);
    assert.equal(byId.get("C_QUIET")?.unread_thread_replies, 1);
    assert.equal(byId.get("C_BEYOND")?.counted_by, "search.messages");
    assert.equal(payload.threads?.reply_count, 1);
    assert.equal(payload.unreads_read.conversations_checked, 3);
    assert.equal(payload.unreads_read.conversations_not_checked, 1);
    assert.equal(payload.unreads_read.subrequests_used, seen.length);

    // Scenario B: Large workspace stress test (250 member conversations across 2 pages + caller requesting max_conversations: 100)
    seen = [];
    globalThis.fetch = async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));
      seen.push({ method, params });

      if (method === "auth.test") return Response.json({ ok: true, user_id: "USELF" });
      if (method === "users.conversations") {
        const isPage2 = params.get("cursor") === "cur_2";
        const channels = isPage2
          ? Array.from({ length: 50 }, (_, i) => ({ id: `C_P2_${i}`, name: `chan-p2-${i}`, is_channel: true }))
          : [
              ...Array.from({ length: 8 }, (_, i) => ({ id: `D_${i}`, is_im: true, user: `U_${i}` })),
              ...Array.from({ length: 192 }, (_, i) => ({ id: `C_P1_${i}`, name: `chan-p1-${i}`, is_channel: true })),
            ];
        return Response.json({
          ok: true,
          channels,
          response_metadata: { next_cursor: isPage2 ? "" : "cur_2" },
        });
      }
      if (method === "conversations.info") {
        const ch = params.get("channel") || "";
        if (ch.startsWith("D_")) {
          return Response.json({
            ok: true,
            channel: { id: ch, is_im: true, user: `U_${ch.slice(2)}`, last_read: "100.0", unread_count_display: 2, latest: { ts: "110.0" } },
          });
        }
        return Response.json({ ok: true, channel: { id: ch, name: ch, last_read: "100.0" } });
      }
      if (method === "conversations.history") {
        return Response.json({
          ok: true,
          messages: [{ ts: "120.0", user: "UOTHER", text: "unread message" }],
          has_more: false,
        });
      }
      if (method === "search.messages") {
        return Response.json({
          ok: true,
          messages: {
            matches: Array.from({ length: 10 }, (_, i) => ({
              ts: "150.0",
              user: "UOTHER",
              text: "ping <@USELF>",
              channel: { id: `C_EXTRA_${i}`, name: `extra-${i}` },
            })),
          },
        });
      }
      if (method === "users.info") {
        const u = params.get("user") || "U";
        return Response.json({ ok: true, user: { id: u, real_name: `User ${u}` } });
      }
      return Response.json({ ok: true });
    };

    const stressRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: { max_conversations: 100 } }
      })),
      { SLACK_TOKEN: "xoxp-111-222-333-app" }
    );
    const stressPayload = JSON.parse((await stressRes.json()).result.content[0].text);
    assert.ok(
      seen.length <= 45,
      `Worker app-mode unreads must stay safely under Cloudflare's 50-subrequest limit; used ${seen.length}`
    );
    assert.equal(stressPayload.unreads_read.subrequests_used, seen.length);
    assert.equal(
      stressPayload.unreads_read.conversations_checked +
        stressPayload.unreads_read.conversations_not_checked +
        stressPayload.unreads_read.could_not_check.length,
      250,
      "checked + not_checked + could_not_check must account for all 250 listed conversations"
    );
    assert.ok(stressPayload.total_unread_conversations >= 20);

    // Scenario C: Missing search:read scope degrades gracefully, while missing history scope fails fast
    seen = [];
    globalThis.fetch = async (url) => {
      const method = url.replace("https://slack.com/api/", "");
      seen.push(method);
      if (method === "auth.test") return Response.json({ ok: true, user_id: "USELF" });
      if (method === "users.conversations") {
        return Response.json({ ok: true, channels: [{ id: "D1", is_im: true, user: "U1" }], response_metadata: { next_cursor: "" } });
      }
      if (method === "conversations.info") {
        return Response.json({ ok: true, channel: { id: "D1", is_im: true, user: "U1", last_read: "1.0", unread_count_display: 1 } });
      }
      if (method === "search.messages") {
        return Response.json({ ok: false, error: "missing_scope", needed: "search:read" });
      }
      if (method === "users.info") {
        return Response.json({ ok: true, user: { id: "U1", real_name: "Pat" } });
      }
      return Response.json({ ok: true });
    };

    const noSearchRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: {} }
      })),
      { SLACK_TOKEN: "xoxp-111-222-333-app" }
    );
    const noSearchJson = await noSearchRes.json();
    assert.notEqual(noSearchJson.result?.isError, true);
    const noSearchPayload = JSON.parse(noSearchJson.result.content[0].text);
    assert.equal(noSearchPayload.total_unread_conversations, 1);
    assert.equal(noSearchPayload.unreads_read.search_stage, "missing_scope");

    // Missing history scope on conversations.history must fail fast rather than report 0 unreads
    globalThis.fetch = async (url) => {
      const method = url.replace("https://slack.com/api/", "");
      if (method === "auth.test") return Response.json({ ok: true, user_id: "USELF" });
      if (method === "users.conversations") {
        return Response.json({ ok: true, channels: [{ id: "C1", name: "general", is_channel: true }], response_metadata: { next_cursor: "" } });
      }
      if (method === "conversations.info") {
        return Response.json({ ok: true, channel: { id: "C1", name: "general", last_read: "10.0" } });
      }
      if (method === "conversations.history") {
        return Response.json({ ok: false, error: "missing_scope", needed: "channels:history" });
      }
      return Response.json({ ok: true });
    };

    const missingHistoryRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 23,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: {} }
      })),
      { SLACK_TOKEN: "xoxp-111-222-333-app" }
    );
    const missingHistoryJson = await missingHistoryRes.json();
    assert.equal(missingHistoryJson.result?.isError, true);
    assert.equal(JSON.parse(missingHistoryJson.result.content[0].text).error, "missing_scope");

    // Scenario D: Session mode with 60 unread DMs stays within 45 subrequests and sorts highest unread first
    let sessionSubrequests = 0;
    globalThis.fetch = async (url) => {
      sessionSubrequests += 1;
      const method = url.replace("https://slack.com/api/", "");
      if (method === "conversations.list") {
        return Response.json({
          ok: true,
          channels: Array.from({ length: 60 }, (_, i) => ({
            id: `D_SESS_${i}`,
            is_im: true,
            user: `U_SESS_${i}`,
            unread_count_display: i + 1,
          })),
        });
      }
      return Response.json({ ok: true, user: { real_name: "Resolved DM User" } });
    };

    const sessRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 24,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: { limit: 50 } }
      })),
      { SLACK_TOKEN: "xoxc-111-222-333-session", SLACK_COOKIE: "xoxd-cookie" }
    );
    const sessPayload = JSON.parse((await sessRes.json()).result.content[0].text);
    assert.ok(sessionSubrequests <= 45, `Session-mode unreads exceeded subrequest budget: ${sessionSubrequests}`);
    assert.equal(sessPayload.total_unread_conversations, 60);
    assert.equal(sessPayload.conversations.length, 50);
    assert.equal(sessPayload.conversations[0].unread_count, 60);
    assert.equal(sessPayload.conversations[0].name, "Resolved DM User");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("worker /.well-known/mcp-config has valid defaults, accepts empty slackCookie for app tokens, and works with blank slackCookie query param", async () => {
  const cfgRes = await worker.fetch(new Request("https://worker.test/.well-known/mcp-config"), {});
  assert.equal(cfgRes.status, 200);
  const { configSchema } = await cfgRes.json();
  const props = configSchema.properties;

  assert.equal("default" in props.slackToken, false, "slackToken must not set default: '' against a non-empty token pattern");
  assert.equal("default" in props.slackCookie, false, "slackCookie must not set default: ''");
  for (const [propName, prop] of Object.entries(props)) {
    if ("default" in prop && typeof prop.pattern === "string") {
      const re = new RegExp(prop.pattern);
      assert.equal(
        re.test(String(prop.default)),
        true,
        `${propName} default ${JSON.stringify(prop.default)} violates its own pattern ${prop.pattern}`
      );
    }
  }

  const cookieRe = new RegExp(props.slackCookie.pattern);
  assert.equal(cookieRe.test(""), true, "slackCookie pattern must accept empty string when connecting with an xoxp- app token");
  assert.equal(cookieRe.test("xoxd-valid-session-cookie"), true);
  assert.equal(cookieRe.test("not-an-xoxd-cookie"), false);
  assert.equal(cookieRe.test(" "), false);

  const origFetch = globalThis.fetch;
  const seenHeaders = [];
  globalThis.fetch = async (_url, init) => {
    seenHeaders.push(init?.headers || {});
    return Response.json({ ok: true, user: "alice" });
  };
  try {
    const queryRes = await worker.fetch(
      new Request("https://worker.test/mcp?slackToken=xoxp-123-456-app&slackCookie=", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 30,
          method: "tools/call",
          params: { name: "slack_health_check", arguments: {} }
        }),
      }),
      {}
    );
    const queryJson = await queryRes.json();
    assert.notEqual(queryJson.result?.isError, true);
    assert.equal(seenHeaders.length, 1);
    assert.equal(seenHeaders[0].Cookie, undefined);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("worker completes full MCP Streamable HTTP handshake with @modelcontextprotocol/client, returns 202 for notifications, supports ping and 2025-11-25, and guards missing params", async () => {
  const { Client, StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");

  const transport = new StreamableHTTPClientTransport(new URL("https://worker.test/mcp"), {
    fetch: (url, init) => worker.fetch(new Request(url, init), {}),
  });
  const client = new Client({ name: "streamable-http-test", version: "1.0.0" });
  await client.connect(transport);
  const listedTools = await client.listTools();
  assert.equal(listedTools.tools.length, 16);
  const listedPrompts = await client.listPrompts();
  assert.equal(listedPrompts.prompts.length, 3);
  const listedResources = await client.listResources();
  assert.equal(listedResources.resources.length, 2);
  await client.ping();
  await transport.close();

  // Single notification -> 202 Accepted with empty body
  const initNotif = await call(requestBody(JSON.stringify({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  })));
  assert.equal(initNotif.status, 202);
  assert.equal(await initNotif.text(), "");

  // Other notifications (e.g. notifications/cancelled) -> 202 Accepted with empty body, never -32601
  const cancelNotif = await call(requestBody(JSON.stringify({
    jsonrpc: "2.0",
    method: "notifications/cancelled",
    params: { requestId: 99 },
  })));
  assert.equal(cancelNotif.status, 202);
  assert.equal(await cancelNotif.text(), "");

  // GET /mcp -> 405 Method Not Allowed per MCP Streamable HTTP spec
  const getRes = await worker.fetch(new Request("https://worker.test/mcp", { method: "GET" }), {});
  assert.equal(getRes.status, 405);
  assert.match(getRes.headers.get("Allow") || "", /POST/);

  // 2025-11-25 protocol negotiation
  const init202511 = await call(requestBody(JSON.stringify({
    jsonrpc: "2.0",
    id: 100,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } },
  })));
  assert.equal((await init202511.json()).result.protocolVersion, "2025-11-25");

  // Batch mixing notification + missing-params calls returns per-item -32602 errors without crashing or replying to notifications
  const mixedBatch = await call(requestBody(JSON.stringify([
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 101, method: "tools/call" },
    { jsonrpc: "2.0", id: 102, method: "prompts/get", params: {} },
    { jsonrpc: "2.0", id: 103, method: "resources/read", params: null },
    { jsonrpc: "2.0", id: 104, method: "ping" },
  ])));
  assert.equal(mixedBatch.status, 200);
  const batchJson = await mixedBatch.json();
  assert.equal(batchJson.length, 4, "notification in batch must not emit a response entry");
  assert.equal(batchJson[0].id, 101);
  assert.equal(batchJson[0].error.code, -32602);
  assert.equal(batchJson[1].id, 102);
  assert.equal(batchJson[1].error.code, -32602);
  assert.equal(batchJson[2].id, 103);
  assert.equal(batchJson[2].error.code, -32602);
  assert.deepEqual(batchJson[3], { jsonrpc: "2.0", id: 104, result: {} });
});

test("worker handleWorkerAppUnreads handles DM lacking unread_count_display at scanBudgetLimit boundary, prioritizes top-ranked DM names, resolves search DM thread users, and survives non-JSON 429s", async () => {
  const origFetch = globalThis.fetch;

  try {
    // 1. DM lacking unread_count_display right at scanBudgetLimit === 37 + priority DM name resolution under tight budget
    // auth.test (1) + users.conversations p1+p2 (2) = 3 subrequests before scan.
    // 16 channels (16 * 2 = 32 subrequests -> 35) + 2 DMs:
    //   D_FIRST has unread_count_display: 1 (1 subrequest -> 36)
    //   D_BOUNDARY lacks unread_count_display at subrequests=36 -> conversations.info brings subrequests to 37 (=== scanBudgetLimit),
    //   so conversations.history would be 38 > 37 and must stop cleanly with subrequest_budget!
    let calls = 0;
    globalThis.fetch = async (url, init) => {
      calls += 1;
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));

      if (method === "auth.test") return Response.json({ ok: true, user_id: "USELF" });
      if (method === "users.conversations") {
        const isPage2 = params.get("cursor") === "p2";
        if (!isPage2) {
          return Response.json({
            ok: true,
            channels: [
              { id: "D_LOW", is_im: true, user: "ULOW" },
              { id: "D_BOUNDARY", is_im: true, user: "UBOUND" },
              ...Array.from({ length: 16 }, (_, i) => ({ id: `C_${i}`, name: `c-${i}`, is_channel: true })),
            ],
            response_metadata: { next_cursor: "p2" },
          });
        }
        return Response.json({
          ok: true,
          channels: [{ id: "C_EXTRA", name: "extra", is_channel: true }],
          response_metadata: { next_cursor: "" },
        });
      }
      if (method === "conversations.info") {
        const ch = params.get("channel");
        if (ch === "D_LOW") {
          return Response.json({
            ok: true,
            channel: { id: "D_LOW", is_im: true, user: "ULOW", last_read: "100.0", unread_count_display: 1, latest: { ts: "101.0" } },
          });
        }
        if (ch === "D_BOUNDARY") {
          // Delay D_BOUNDARY so all 16 channels consume budget up to 36 first, leaving info=37 right at scanBudgetLimit!
          await new Promise((r) => setTimeout(r, 15));
          return Response.json({
            ok: true,
            channel: { id: "D_BOUNDARY", is_im: true, user: "UBOUND", last_read: "100.0" },
          });
        }
        if (ch === "D_SEARCH_THREAD") {
          return Response.json({
            ok: true,
            channel: { id: "D_SEARCH_THREAD", is_im: true, user: "UTHREAD", last_read: "100.0", unread_count_display: 9, latest: { ts: "150.0" } },
          });
        }
        return Response.json({ ok: true, channel: { id: ch, name: ch, last_read: "100.0" } });
      }
      if (method === "conversations.history") {
        return Response.json({ ok: true, messages: [], has_more: false });
      }
      if (method === "search.messages") {
        const q = params.get("query") || "";
        if (q.includes("is:thread")) {
          return Response.json({
            ok: true,
            messages: {
              matches: [
                {
                  ts: "150.0",
                  thread_ts: "120.0",
                  user: "UTHREAD",
                  text: "reply in DM thread <@USELF>",
                  channel: { id: "D_SEARCH_THREAD", is_im: true, user: "UTHREAD" },
                },
              ],
            },
          });
        }
        return Response.json({ ok: true, messages: { matches: [] } });
      }
      if (method === "users.info") {
        const u = params.get("user");
        return Response.json({ ok: true, user: { id: u, real_name: `Resolved ${u}` } });
      }
      return Response.json({ ok: true });
    };

    const res = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 201,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: { max_conversations: 18, limit: 1 } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    );
    const payload = JSON.parse((await res.json()).result.content[0].text);
    assert.ok(calls <= 45, `used ${calls} subrequests (must be <= 45)`);
    assert.equal(payload.unreads_read.subrequests_used, calls);
    assert.equal(payload.unreads_read.stopped_because, "subrequest_budget");
    assert.equal(
      payload.unreads_read.conversations_checked +
        payload.unreads_read.conversations_not_checked +
        payload.unreads_read.could_not_check.length,
      19,
      "D_BOUNDARY stopped before conversations.history must still be accounted for in not_checked"
    );
    // D_SEARCH_THREAD (mention=1, unread=9) ranks ahead of D_LOW (unread=1) and its DM user UTHREAD is resolved on both conversations and threads!
    assert.equal(payload.conversations[0].id, "D_SEARCH_THREAD");
    assert.equal(payload.conversations[0].name, "Resolved UTHREAD");
    assert.equal(payload.threads?.items?.[0]?.channel_name, "Resolved UTHREAD");

    // 2. Priority DM name resolution when unread DMs exceed remaining subrequest budget
    const resolvedOrder = [];
    globalThis.fetch = async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));
      if (method === "auth.test") return Response.json({ ok: true, user_id: "USELF" });
      if (method === "users.conversations") {
        return Response.json({
          ok: true,
          channels: Array.from({ length: 20 }, (_, i) => ({ id: `D_${i}`, is_im: true, user: `U_${i}` })),
          response_metadata: { next_cursor: "" },
        });
      }
      if (method === "conversations.info") {
        const ch = params.get("channel") || "D_0";
        const idx = Number(ch.split("_")[1] || 0);
        // Make highest-unread DMs (D_18=99, D_19=100) resolve LAST in async order
        if (idx >= 18) await new Promise((r) => setTimeout(r, 10));
        return Response.json({
          ok: true,
          channel: { id: ch, is_im: true, user: `U_${idx}`, last_read: "10.0", unread_count_display: idx + 1, latest: { ts: "20.0" } },
        });
      }
      if (method === "search.messages") {
        // Return 3 beyond-cap unread channels so extraInfoLookups spends 3 more subrequests:
        // Total before users.info = 1 (auth) + 1 (list) + 20 (info) + 2 (search) + 3 (extra info) = 27 -> 18 users.info left for 20 DMs!
        return Response.json({
          ok: true,
          messages: {
            matches: [0, 1, 2].map((i) => ({
              ts: "30.0",
              user: "UOTHER",
              text: "hi <@USELF>",
              channel: { id: `C_BEY_${i}`, name: `bey-${i}` },
            })),
          },
        });
      }
      if (method === "users.info") {
        const u = params.get("user");
        resolvedOrder.push(u);
        return Response.json({ ok: true, user: { id: u, real_name: `Name ${u}` } });
      }
      return Response.json({ ok: true });
    };

    const prioRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 202,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: { max_conversations: 20, limit: 5 } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    );
    const prioPayload = JSON.parse((await prioRes.json()).result.content[0].text);
    const topDms = prioPayload.conversations.filter((c) => c.type === "dm");
    assert.equal(topDms[0].id, "D_19");
    assert.equal(topDms[0].name, "Name U_19", "highest-unread DM must get its display name resolved even if its conversations.info finished last");
    assert.equal(topDms[1].id, "D_18");
    assert.equal(topDms[1].name, "Name U_18");

    // 3. Non-JSON HTTP 429 from Slack edge degrades cleanly as ratelimited instead of throwing SyntaxError
    globalThis.fetch = async (url) => {
      const method = url.replace("https://slack.com/api/", "");
      if (method === "auth.test") return Response.json({ ok: true, user_id: "USELF" });
      if (method === "users.conversations") {
        return Response.json({
          ok: true,
          channels: [{ id: "C1", name: "general", is_channel: true }],
          response_metadata: { next_cursor: "" },
        });
      }
      return new Response("<html>Too Many Requests</html>", { status: 429, headers: { "Content-Type": "text/html" } });
    };

    const rlRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 203,
        method: "tools/call",
        params: { name: "slack_conversations_unreads", arguments: {} },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    );
    const rlJson = await rlRes.json();
    assert.notEqual(rlJson.result?.isError, true, "non-JSON 429 during conversation scan must degrade gracefully, not fail with SyntaxError");
    const rlPayload = JSON.parse(rlJson.result.content[0].text);
    assert.equal(rlPayload.unreads_read.stopped_because, "ratelimited");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("worker slack_get_full_conversation enforces subrequest budget, clamps invalid max_messages, and expands include_threads", async () => {
  const origFetch = globalThis.fetch;

  try {
    // 1. include_threads expansion + negative max_messages fallback
    let calls = [];
    globalThis.fetch = async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));
      calls.push({ method, params });
      if (method === "conversations.history") {
        return Response.json({
          ok: true,
          messages: [
            { ts: "100.0", text: "parent with replies", reply_count: 2 },
            { ts: "90.0", text: "plain message" },
          ],
          response_metadata: { next_cursor: "" },
        });
      }
      if (method === "conversations.replies") {
        return Response.json({
          ok: true,
          messages: [
            { ts: "100.0", text: "parent with replies" },
            { ts: "101.0", thread_ts: "100.0", text: "reply 1" },
            { ts: "102.0", thread_ts: "100.0", text: "reply 2" },
          ],
        });
      }
      return Response.json({ ok: true });
    };

    const withThreadsRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 301,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C1", max_messages: -5, include_threads: true } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    );
    const withThreads = JSON.parse((await withThreadsRes.json()).result.content[0].text);
    assert.ok(Number(calls[0].params.get("limit")) > 0, "negative max_messages must fall back to positive default, never negative limit");
    assert.equal(withThreads.count, 2);
    assert.equal(withThreads.messages[0].thread_replies?.length, 2);

    // 2. 10,000-message request stops cleanly at 45 subrequests instead of exceeding Cloudflare's 50-subrequest ceiling
    let pageCalls = 0;
    globalThis.fetch = async () => {
      pageCalls += 1;
      return Response.json({
        ok: true,
        messages: Array.from({ length: 100 }, (_, i) => ({ ts: `${pageCalls}.${i}`, text: "m" })),
        response_metadata: { next_cursor: `cur_${pageCalls + 1}` },
      });
    };

    const cappedRes = await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 302,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_HUGE", max_messages: 10000 } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    );
    const capped = JSON.parse((await cappedRes.json()).result.content[0].text);
    assert.equal(pageCalls, 45, "must cap outbound subrequests at WORKER_SUBREQUEST_BUDGET (45)");
    assert.equal(capped.truncated, true);
    assert.equal(capped.stopped_because, "subrequest_budget");
    assert.equal(capped.next_cursor, "cur_46");
    assert.equal(capped.count, 4500);

    // 3. Schema declares optional cursor on slack_get_full_conversation, and passing next_cursor resumes older pages
    const listRes = await call(requestBody(JSON.stringify({
      jsonrpc: "2.0",
      id: 303,
      method: "tools/list",
      params: {},
    })));
    const exportSchema = (await listRes.json()).result.tools.find((t) => t.name === "slack_get_full_conversation");
    assert.equal(exportSchema.inputSchema.properties.cursor?.type, "string");
    assert.equal((exportSchema.inputSchema.required || []).includes("cursor"), false);

    const historyCursors = [];
    globalThis.fetch = async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));
      if (method === "conversations.history") {
        historyCursors.push(params.get("cursor"));
        const cur = params.get("cursor") || "";
        if (!cur) {
          return Response.json({
            ok: true,
            messages: [{ ts: "200.0", text: "newest" }],
            has_more: true,
            response_metadata: { next_cursor: "W-CUR-2" },
          });
        }
        return Response.json({
          ok: true,
          messages: [{ ts: "100.0", text: "older" }],
          has_more: false,
          response_metadata: { next_cursor: "" },
        });
      }
      return Response.json({ ok: true });
    };

    const firstChunk = JSON.parse((await (await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 304,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_RESUME", max_messages: 1, cursor: "   ", include_threads: false } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    )).json()).result.content[0].text);
    assert.equal(firstChunk.truncated, true);
    assert.equal(firstChunk.next_cursor, "W-CUR-2");
    assert.deepEqual(firstChunk.messages.map((m) => m.text), ["newest"]);

    const resumedChunk = JSON.parse((await (await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 305,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_RESUME", max_messages: 5, cursor: firstChunk.next_cursor, include_threads: false } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    )).json()).result.content[0].text);
    assert.equal("truncated" in resumedChunk, false);
    assert.equal("next_cursor" in resumedChunk, false);
    assert.deepEqual(resumedChunk.messages.map((m) => m.text), ["older"]);
    assert.deepEqual(historyCursors, [null, "W-CUR-2"]);

    // 4. Multi-page conversations.replies (>199 replies) + failed thread incomplete/skipped_threads parity
    const replyCalls = [];
    globalThis.fetch = async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));
      if (method === "conversations.history") {
        return Response.json({
          ok: true,
          messages: [
            { ts: "500.0", thread_ts: "500.0", text: "big thread", reply_count: 250 },
            { ts: "400.0", thread_ts: "400.0", text: "broken thread", reply_count: 2 },
          ],
          has_more: false,
          response_metadata: { next_cursor: "" },
        });
      }
      if (method === "conversations.replies") {
        const ts = params.get("ts");
        const cur = params.get("cursor") || "";
        replyCalls.push({ ts, cur });
        if (ts === "400.0") {
          return Response.json({ ok: false, error: "thread_not_found" });
        }
        if (!cur) {
          return Response.json({
            ok: true,
            messages: [
              { ts: "500.0", text: "big thread" },
              ...Array.from({ length: 199 }, (_, i) => ({ ts: `500.${i + 1}`, thread_ts: "500.0", text: `r-${i + 1}` })),
            ],
            has_more: true,
            response_metadata: { next_cursor: "W-R2" },
          });
        }
        return Response.json({
          ok: true,
          messages: [
            { ts: "500.0", text: "big thread" },
            ...Array.from({ length: 51 }, (_, i) => ({ ts: `500.${i + 200}`, thread_ts: "500.0", text: `r-${i + 200}` })),
          ],
          has_more: false,
          response_metadata: { next_cursor: "" },
        });
      }
      return Response.json({ ok: true });
    };

    const multiThread = JSON.parse((await (await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 306,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_THREADS" } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    )).json()).result.content[0].text);
    assert.deepEqual(replyCalls, [
      { ts: "500.0", cur: "" },
      { ts: "500.0", cur: "W-R2" },
      { ts: "400.0", cur: "" },
    ]);
    assert.equal(multiThread.messages[0].thread_replies.length, 250);
    assert.equal(multiThread.incomplete, true);
    assert.equal(multiThread.skipped_threads, 1);

    // 5. Subrequest budget exhaustion mid-thread sets truncated: true and stopped_because: "subrequest_budget"
    let midThreadSubrequests = 0;
    globalThis.fetch = async (url) => {
      midThreadSubrequests += 1;
      const method = url.replace("https://slack.com/api/", "");
      if (method === "conversations.history") {
        return Response.json({
          ok: true,
          messages: [{ ts: "900.0", thread_ts: "900.0", text: "huge thread", reply_count: 10000 }],
          has_more: false,
          response_metadata: { next_cursor: "" },
        });
      }
      return Response.json({
        ok: true,
        messages: [
          { ts: "900.0", text: "huge thread" },
          { ts: `900.${midThreadSubrequests}`, thread_ts: "900.0", text: "reply" },
        ],
        has_more: true,
        response_metadata: { next_cursor: `R_NEXT_${midThreadSubrequests}` },
      });
    };

    const midThreadBudget = JSON.parse((await (await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 307,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_MID_BUDGET" } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    )).json()).result.content[0].text);
    assert.equal(midThreadSubrequests, 45, "must stop mid-thread at WORKER_SUBREQUEST_BUDGET (45)");
    assert.equal(midThreadBudget.truncated, true);
    assert.equal(midThreadBudget.stopped_because, "subrequest_budget");
    assert.equal(midThreadBudget.incomplete, true);
    assert.equal(midThreadBudget.skipped_threads, 1);
    assert.equal(midThreadBudget.messages[0].thread_replies.length, 44);
    assert.equal(midThreadBudget.messages[0].thread_replies_truncated, true);

    // 6. Simultaneous max_messages truncation (next_cursor present) + subrequest_budget exhaustion across threads
    let chunkBudgetCalls = 0;
    globalThis.fetch = async (url) => {
      chunkBudgetCalls += 1;
      const method = url.replace("https://slack.com/api/", "");
      if (method === "conversations.history") {
        return Response.json({
          ok: true,
          messages: Array.from({ length: 46 }, (_, i) => ({
            ts: `${2000 - i}.0`,
            thread_ts: `${2000 - i}.0`,
            text: `msg-${i}`,
            reply_count: 2,
          })),
          has_more: true,
          response_metadata: { next_cursor: "W-NEXT-CHUNK" },
        });
      }
      return Response.json({
        ok: true,
        messages: [
          { ts: "2000.0", text: "parent" },
          { ts: `2000.${chunkBudgetCalls}`, text: "reply" },
        ],
        has_more: false,
        response_metadata: { next_cursor: "" },
      });
    };

    const chunkBudget = JSON.parse((await (await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 308,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_CHUNK_BUDGET", max_messages: 46 } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    )).json()).result.content[0].text);
    assert.equal(chunkBudgetCalls, 45);
    assert.equal(chunkBudget.truncated, true);
    assert.equal(chunkBudget.stopped_because, "subrequest_budget");
    assert.equal(chunkBudget.next_cursor, "W-NEXT-CHUNK");
    assert.equal(chunkBudget.incomplete, true, "unexpanded threads in a paged chunk must mark incomplete: true before caller advances next_cursor");
    assert.equal(chunkBudget.skipped_threads, 2);
    assert.equal(chunkBudget.messages[43].thread_replies_truncated, undefined);
    assert.equal(chunkBudget.messages[44].thread_replies_truncated, true);
    assert.equal(chunkBudget.messages[45].thread_replies_truncated, true);

    // 7. ratelimited on page 2 of thread 1 marks partial thread_replies_truncated and counts all remaining unexpanded threads
    globalThis.fetch = async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = new URLSearchParams(String(init?.body || ""));
      if (method === "conversations.history") {
        return Response.json({
          ok: true,
          messages: [
            { ts: "300.0", thread_ts: "300.0", text: "t1", reply_count: 250 },
            { ts: "250.0", thread_ts: "300.0", subtype: "thread_broadcast", text: "broadcast", reply_count: 250 },
            { ts: "200.0", thread_ts: "200.0", text: "t2", reply_count: 3 },
            { ts: "100.0", thread_ts: "100.0", text: "t3", reply_count: 3 },
          ],
          has_more: false,
          response_metadata: { next_cursor: "" },
        });
      }
      if (!params.get("cursor")) {
        return Response.json({
          ok: true,
          messages: [{ ts: "300.0", text: "t1" }, { ts: "300.1", thread_ts: "300.0", text: "r1" }],
          has_more: true,
          response_metadata: { next_cursor: "R-RL-2" },
        });
      }
      return Response.json({ ok: false, error: "ratelimited" });
    };

    const rlThreads = JSON.parse((await (await worker.fetch(
      requestBody(JSON.stringify({
        jsonrpc: "2.0",
        id: 309,
        method: "tools/call",
        params: { name: "slack_get_full_conversation", arguments: { channel_id: "C_RL_THREADS" } },
      })),
      { SLACK_TOKEN: "xoxp-111-222-app" }
    )).json()).result.content[0].text);
    assert.equal(rlThreads.truncated, true);
    assert.equal(rlThreads.stopped_because, "ratelimited");
    assert.equal(rlThreads.incomplete, true);
    assert.equal(rlThreads.skipped_threads, 3, "partial thread + 2 aborted root threads = 3 skipped_threads (excluding non-root broadcast)");
    assert.deepEqual(rlThreads.messages[0].thread_replies.map((r) => r.text), ["r1"]);
    assert.equal(rlThreads.messages[0].thread_replies_truncated, true);
    assert.equal(rlThreads.messages[1].thread_replies_truncated, undefined, "non-root broadcast entry must not be marked");
    assert.equal(rlThreads.messages[2].thread_replies_truncated, true);
    assert.equal(rlThreads.messages[3].thread_replies_truncated, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});
