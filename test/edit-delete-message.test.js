/**
 * Editing and deleting your own messages (slack_update_message,
 * slack_delete_message).
 *
 * The promise under test is narrower than "the tools work": a message that is
 * not the signed-in user's is never changed, whatever the token could do, and
 * each of the three configured guards (read-only, the write allowlist, strict
 * provenance) stops the write before any request reaches Slack. Slack is a
 * recording stub here; nothing in this file touches the network, the Keychain,
 * the token file or Chrome.
 */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  TOOL_HANDLERS,
  handleUpdateMessage,
  handleDeleteMessage,
  noteUntrustedPayload,
  resetUntrustedContentSeen,
  resetSessionReceipt,
  sessionReport,
} from "../lib/handlers.js";
import { dispatchToolCall } from "../lib/mcp-server.js";
import { WRITE_CHANNELS_ENV } from "../lib/write-allowlist.js";
import {
  TOOLS,
  READ_TOOLS,
  ESSENTIALS_TOOLS,
  WRITE_PATH_TOOLS,
  getActiveToolProfile,
  isWritePathTool,
} from "../lib/tools.js";

const ME = "U0000ME";
const THEM = "U0000THEM";
const CHANNEL = "C0000AAAA";
const TS = "1712345678.000100";
const PARENT_TS = "1712345600.000050";

const ENV_KEYS = [WRITE_CHANNELS_ENV, "SLACK_MCP_READ_ONLY", "SLACK_MCP_PROVENANCE"];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetSessionReceipt();
  resetUntrustedContentSeen();
});

const payload = (result) => JSON.parse(result.content[0].text);
const identity = (selfUserId = ME) => async () => ({ homeTeamId: "T0000HOME", selfUserId, workspaceUrl: null });

/**
 * A Slack that records every call. `author` is who wrote the message the
 * server will read before it changes anything; `thread` holds replies, which
 * conversations.history does not return.
 */
function fakeSlack({ author = ME, inChannel = true, replies = null, failWith = null } = {}) {
  const calls = [];
  const api = async (method, params) => {
    calls.push({ method, params });
    if (method === "conversations.history") {
      return { messages: inChannel ? [{ ts: params.oldest, user: author, text: "old text" }] : [] };
    }
    if (method === "conversations.replies") {
      return { messages: replies ?? [{ ts: params.ts, user: ME, text: "parent" }, { ts: params.oldest, user: author, text: "a reply" }] };
    }
    if (method === "chat.update" || method === "chat.delete") {
      if (failWith) throw new Error(failWith);
      return method === "chat.update"
        ? { ok: true, channel: params.channel, ts: params.ts, text: params.text }
        : { ok: true, channel: params.channel, ts: params.ts };
    }
    throw new Error("unexpected call: " + method);
  };
  return { api, calls, methods: () => calls.map((c) => c.method) };
}

const BOTH = [
  ["slack_update_message", handleUpdateMessage, { channel_id: CHANNEL, timestamp: TS, text: "fixed" }],
  ["slack_delete_message", handleDeleteMessage, { channel_id: CHANNEL, timestamp: TS }],
];

// ---- the tools are write-path tools, by every list that says so ----

test("both tools are destructive write-path tools, outside the read and essentials profiles", () => {
  for (const name of ["slack_update_message", "slack_delete_message"]) {
    const tool = TOOLS.find((t) => t.name === name);
    assert.ok(tool, name);
    assert.equal(tool.annotations.destructiveHint, true, name);
    assert.equal(tool.annotations.readOnlyHint, false, name);
    assert.ok(WRITE_PATH_TOOLS.includes(name), name);
    assert.ok(isWritePathTool(name), name);
    assert.ok(!READ_TOOLS.includes(name), name);
    assert.ok(!ESSENTIALS_TOOLS.includes(name), name);
    assert.equal(typeof TOOL_HANDLERS[name], "function", name);
  }
});

test("only the conversation (and the text, for an edit) is required, because a message link can supply the timestamp", () => {
  const update = TOOLS.find((t) => t.name === "slack_update_message").inputSchema;
  const remove = TOOLS.find((t) => t.name === "slack_delete_message").inputSchema;
  assert.deepEqual(update.required, ["channel_id", "text"]);
  assert.deepEqual(remove.required, ["channel_id"]);
  for (const schema of [update, remove]) {
    assert.match(schema.properties.channel_id.description, /message link/);
    assert.ok(schema.properties.timestamp && schema.properties.thread_ts && schema.properties.provenance && schema.properties.confirm_untrusted_context);
  }
});

// ---- guard 1: read-only ----

test("--read-only withholds both tools from tools/list", () => {
  const profile = getActiveToolProfile(["node", "server.js", "--read-only"], {});
  const names = profile.tools.map((t) => t.name);
  for (const name of ["slack_update_message", "slack_delete_message"]) {
    assert.ok(!names.includes(name), name);
    assert.ok(profile.withheld.includes(name), name);
  }
});

test("a read-only run refuses both tools at dispatch, even for a name it never offered, and Slack is never reached", async () => {
  process.env.SLACK_MCP_READ_ONLY = "1";
  for (const [name, , args] of BOTH) {
    const result = await dispatchToolCall(name, args);
    assert.equal(result.isError, true, name);
    assert.equal(payload(result).code, "read_only", name);
  }
  assert.equal(sessionReport().writes_attempted, 0, "refused before a handler ran");
});

// ---- guard 2: the write allowlist ----

for (const [name, handler, args] of BOTH) {
  test(name + " outside SLACK_MCP_WRITE_CHANNELS is refused before any request reaches Slack, and the receipt counts it", async () => {
    process.env[WRITE_CHANNELS_ENV] = "C0000OTHER";
    const slack = fakeSlack();
    const result = await handler(args, slack.api, { getIdentity: identity() });
    assert.equal(result.isError, true);
    assert.equal(payload(result).code, "write_not_allowed");
    assert.equal(slack.calls.length, 0, "not even the read of the target");
    const report = sessionReport();
    assert.equal(report.writes_attempted, 1);
    assert.equal(report.writes_refused, 1);
  });

  test(name + " inside SLACK_MCP_WRITE_CHANNELS goes ahead", async () => {
    process.env[WRITE_CHANNELS_ENV] = "C0000OTHER," + CHANNEL;
    const slack = fakeSlack();
    const result = await handler(args, slack.api, { getIdentity: identity() });
    assert.notEqual(result.isError, true);
    assert.equal(sessionReport().writes_refused, 0);
  });

  test(name + " is refused for an invalid allowlist, even for a listed conversation", async () => {
    process.env[WRITE_CHANNELS_ENV] = CHANNEL + ",general";
    const slack = fakeSlack();
    const result = await handler(args, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "write_allowlist_invalid");
    assert.equal(slack.calls.length, 0);
  });
}

// ---- guard 3: strict provenance ----

for (const [name, handler, args] of BOTH) {
  test(name + " is held under strict provenance once outside text was read, and a confirmation releases it", async () => {
    process.env.SLACK_MCP_PROVENANCE = "strict";
    noteUntrustedPayload({ untrusted_content: { untrusted_message_count: 1, origins: { external: 1 } } });
    const slack = fakeSlack();

    const held = await handler(args, slack.api, { getIdentity: identity() });
    assert.equal(payload(held).status, "held");
    assert.equal(payload(held).reason, "untrusted_context");
    assert.match(payload(held).confirmation_is_advisory, new RegExp(name));
    assert.equal(slack.calls.length, 0, "a held write reads nothing and changes nothing");
    assert.equal(sessionReport().writes_held, 1);

    const released = await handler({ ...args, confirm_untrusted_context: true }, slack.api, { getIdentity: identity() });
    assert.notEqual(released.isError, true);
    assert.ok(slack.methods().includes(name === "slack_update_message" ? "chat.update" : "chat.delete"));
  });

  test(name + ": a call cannot ask for a looser mode than the operator set", async () => {
    process.env.SLACK_MCP_PROVENANCE = "strict";
    noteUntrustedPayload({ untrusted_content: { untrusted_message_count: 1, origins: { external: 1 } } });
    const slack = fakeSlack();
    const result = await handler({ ...args, provenance: "off" }, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).status, "held");
    assert.equal(slack.calls.length, 0);
  });

  test(name + ": the allowlist is decided before the hold, so a refused write cannot be confirmed through", async () => {
    process.env.SLACK_MCP_PROVENANCE = "strict";
    process.env[WRITE_CHANNELS_ENV] = "C0000OTHER";
    noteUntrustedPayload({ untrusted_content: { untrusted_message_count: 1, origins: { external: 1 } } });
    const slack = fakeSlack();
    const result = await handler({ ...args, confirm_untrusted_context: true }, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "write_not_allowed");
    assert.equal(slack.calls.length, 0);
  });
}

// ---- guard 4, the one these tools add: only the signed-in user's own message ----

for (const [name, handler, args] of BOTH) {
  test(name + " refuses a message someone else wrote, and never calls chat.update or chat.delete", async () => {
    const slack = fakeSlack({ author: THEM });
    const result = await handler(args, slack.api, { getIdentity: identity() });
    assert.equal(result.isError, true);
    assert.equal(payload(result).status, "refused");
    assert.equal(payload(result).code, "not_your_message");
    assert.deepEqual(slack.methods(), ["conversations.history"], "read the target, changed nothing");
    const report = sessionReport();
    assert.equal(report.writes_attempted, 1);
    assert.equal(report.writes_refused, 1);
  });

  test(name + " refuses a message that cannot be found", async () => {
    const slack = fakeSlack({ inChannel: false });
    const result = await handler(args, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "message_not_found");
    assert.deepEqual(slack.methods(), ["conversations.history"]);
    assert.equal(sessionReport().writes_refused, 1);
  });

  test(name + " refuses when it cannot tell who it is signed in as, rather than guessing", async () => {
    const slack = fakeSlack();
    for (const lookup of [async () => ({ selfUserId: null }), async () => null, async () => ({})]) {
      const result = await handler(args, slack.api, { getIdentity: lookup });
      assert.equal(payload(result).code, "identity_unavailable");
    }
    assert.equal(slack.calls.length, 0, "no read, no change");
  });

  test(name + " does not take a message with no author for the user's own", async () => {
    const calls = [];
    const api = async (method, params) => {
      calls.push(method);
      return { messages: [{ ts: params.oldest, bot_id: "B0000BOT", text: "from an integration" }] };
    };
    const result = await handler(args, api, { getIdentity: identity() });
    assert.equal(payload(result).code, "not_your_message");
    assert.deepEqual(calls, ["conversations.history"]);
  });
}

// ---- the accepted path ----

test("an own message is edited: the target is read, then chat.update gets the new text", async () => {
  const slack = fakeSlack();
  const result = await handleUpdateMessage({ channel_id: CHANNEL, timestamp: TS, text: "the correction" }, slack.api, { getIdentity: identity() });
  assert.notEqual(result.isError, true);
  assert.deepEqual(slack.calls, [
    { method: "conversations.history", params: { channel: CHANNEL, oldest: TS, latest: TS, inclusive: true, limit: 1 } },
    { method: "chat.update", params: { channel: CHANNEL, ts: TS, text: "the correction" } },
  ]);
  assert.deepEqual(payload(result), { status: "updated", channel: CHANNEL, ts: TS, message: "the correction" });
  const report = sessionReport();
  assert.equal(report.writes_attempted, 1);
  assert.equal(report.writes_refused, 0);
  assert.equal(report.writes_held, 0);
});

test("an own message is deleted: the target is read, then chat.delete gets its channel and ts", async () => {
  const slack = fakeSlack();
  const result = await handleDeleteMessage({ channel_id: CHANNEL, timestamp: TS }, slack.api, { getIdentity: identity() });
  assert.notEqual(result.isError, true);
  assert.deepEqual(slack.calls, [
    { method: "conversations.history", params: { channel: CHANNEL, oldest: TS, latest: TS, inclusive: true, limit: 1 } },
    { method: "chat.delete", params: { channel: CHANNEL, ts: TS } },
  ]);
  assert.deepEqual(payload(result), { status: "deleted", channel: CHANNEL, ts: TS });
  assert.equal(sessionReport().writes_attempted, 1);
});

test("a reply inside a thread is read from the thread, and edited when it is the user's own", async () => {
  const slack = fakeSlack();
  const result = await handleUpdateMessage({ channel_id: CHANNEL, timestamp: TS, thread_ts: PARENT_TS, text: "fixed" }, slack.api, { getIdentity: identity() });
  assert.notEqual(result.isError, true);
  assert.equal(slack.calls[0].method, "conversations.replies");
  assert.equal(slack.calls[0].params.ts, PARENT_TS);
  assert.equal(slack.calls[0].params.oldest, TS);
  assert.equal(slack.calls[1].method, "chat.update");
  assert.equal(slack.calls[1].params.ts, TS);
  assert.equal("thread_ts" in slack.calls[1].params, false, "the thread only locates the message");
});

test("the thread parent is not mistaken for the reply: a reply someone else wrote is refused even when the parent is the user's", async () => {
  const slack = fakeSlack({ author: THEM });
  const result = await handleDeleteMessage({ channel_id: CHANNEL, timestamp: TS, thread_ts: PARENT_TS }, slack.api, { getIdentity: identity() });
  assert.equal(payload(result).code, "not_your_message");
  assert.deepEqual(slack.methods(), ["conversations.replies"]);
});

// ---- addressing: a link, a name, a person ----

const LINK = "https://acme.slack.com/archives/" + CHANNEL + "/p1712345678000100";
const REPLY_LINK = LINK + "?thread_ts=" + PARENT_TS + "&cid=" + CHANNEL;

test("a message link stands in for the conversation and the timestamp, in both tools", async () => {
  const edit = fakeSlack();
  const edited = await TOOL_HANDLERS.slack_update_message({ channel_id: LINK, text: "fixed" }, edit.api, { getIdentity: identity() });
  assert.equal(payload(edited).status, "updated");
  assert.deepEqual(edit.calls[1], { method: "chat.update", params: { channel: CHANNEL, ts: TS, text: "fixed" } });

  const remove = fakeSlack();
  const removed = await TOOL_HANDLERS.slack_delete_message({ channel_id: LINK }, remove.api, { getIdentity: identity() });
  assert.equal(payload(removed).status, "deleted");
  assert.deepEqual(remove.calls[1], { method: "chat.delete", params: { channel: CHANNEL, ts: TS } });
});

test("a link to a reply also supplies its thread, so the reply is found", async () => {
  const slack = fakeSlack();
  const result = await TOOL_HANDLERS.slack_delete_message({ channel_id: REPLY_LINK }, slack.api, { getIdentity: identity() });
  assert.equal(payload(result).status, "deleted");
  assert.equal(slack.calls[0].method, "conversations.replies");
  assert.equal(slack.calls[0].params.ts, PARENT_TS);
  assert.equal(slack.calls[1].params.ts, TS);
});

test("a timestamp the caller passes beats the link's, and the thread is not taken from a link for a different message", async () => {
  const slack = fakeSlack();
  const other = "1712345999.000200";
  await TOOL_HANDLERS.slack_delete_message({ channel_id: REPLY_LINK, timestamp: other }, slack.api, { getIdentity: identity() });
  assert.equal(slack.calls[0].method, "conversations.history");
  assert.equal(slack.calls[0].params.oldest, other);
  assert.equal(slack.calls[1].params.ts, other);
});

test("a link to a message in an unlisted conversation is refused by the allowlist, after the link is resolved", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000OTHER";
  const slack = fakeSlack();
  const result = await TOOL_HANDLERS.slack_update_message({ channel_id: LINK, text: "fixed" }, slack.api, { getIdentity: identity() });
  assert.equal(payload(result).code, "write_not_allowed");
  assert.match(payload(result).message, new RegExp(CHANNEL));
  assert.equal(slack.calls.length, 0);
});

test("with no link and no timestamp, the call says which argument is missing", async () => {
  const slack = fakeSlack();
  for (const name of ["slack_update_message", "slack_delete_message"]) {
    const result = await TOOL_HANDLERS[name]({ channel_id: CHANNEL, text: "fixed" }, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "missing_timestamp", name);
  }
  assert.equal(slack.calls.length, 0);
});

// ---- bad arguments never reach Slack ----

test("a user ID is not a conversation: both tools ask for the DM's ID", async () => {
  process.env[WRITE_CHANNELS_ENV] = "U0000MARI";
  const slack = fakeSlack();
  for (const [, handler, args] of BOTH) {
    const result = await handler({ ...args, channel_id: "U0000MARI" }, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "conversation_required");
  }
  assert.equal(slack.calls.length, 0);
});

test("a malformed timestamp is refused before the target is read", async () => {
  const slack = fakeSlack();
  for (const [, handler, args] of BOTH) {
    const result = await handler({ ...args, timestamp: "yesterday" }, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "invalid_timestamp");
  }
  assert.equal(slack.calls.length, 0);
});

test("an empty new text is refused before the target is read", async () => {
  const slack = fakeSlack();
  for (const text of ["", "   ", undefined]) {
    const result = await handleUpdateMessage({ channel_id: CHANNEL, timestamp: TS, text }, slack.api, { getIdentity: identity() });
    assert.equal(payload(result).code, "text_required");
  }
  assert.equal(slack.calls.length, 0);
});

// ---- what Slack says when it declines ----

for (const code of ["cant_update_message", "edit_window_closed", "message_not_found", "is_inactive", "msg_too_long"]) {
  test("Slack's " + code + " on an edit comes back as a named result, not a stack trace", async () => {
    const slack = fakeSlack({ failWith: code });
    const result = await handleUpdateMessage({ channel_id: CHANNEL, timestamp: TS, text: "fixed" }, slack.api, { getIdentity: identity() });
    assert.equal(result.isError, true);
    assert.equal(payload(result).code, code);
    assert.ok(payload(result).next_action);
  });
}

test("Slack's cant_delete_message on a delete comes back as a named result", async () => {
  const slack = fakeSlack({ failWith: "cant_delete_message" });
  const result = await handleDeleteMessage({ channel_id: CHANNEL, timestamp: TS }, slack.api, { getIdentity: identity() });
  assert.equal(payload(result).code, "cant_delete_message");
});

test("any other Slack failure is thrown, so the dispatcher's own handling (dead token, missing scope) applies", async () => {
  const slack = fakeSlack({ failWith: "ratelimited" });
  await assert.rejects(handleDeleteMessage({ channel_id: CHANNEL, timestamp: TS }, slack.api, { getIdentity: identity() }), /ratelimited/);
});

// ---- the receipt ----

test("the receipt counts every attempt, refusal and hold across both tools, and records no text", async () => {
  const slack = fakeSlack();
  await handleUpdateMessage({ channel_id: CHANNEL, timestamp: TS, text: "secret correction" }, slack.api, { getIdentity: identity() });
  await handleDeleteMessage({ channel_id: CHANNEL, timestamp: TS }, fakeSlack({ author: THEM }).api, { getIdentity: identity() });
  process.env[WRITE_CHANNELS_ENV] = "C0000OTHER";
  await handleDeleteMessage({ channel_id: CHANNEL, timestamp: TS }, slack.api, { getIdentity: identity() });
  delete process.env[WRITE_CHANNELS_ENV];
  process.env.SLACK_MCP_PROVENANCE = "strict";
  noteUntrustedPayload({ untrusted_content: { untrusted_message_count: 1, origins: { external: 1 } } });
  await handleUpdateMessage({ channel_id: CHANNEL, timestamp: TS, text: "held text" }, slack.api, { getIdentity: identity() });

  const report = sessionReport();
  assert.equal(report.writes_attempted, 4);
  assert.equal(report.writes_refused, 2);
  assert.equal(report.writes_held, 1);
  const text = JSON.stringify(report);
  assert.ok(!text.includes("secret correction") && !text.includes("held text") && !text.includes(CHANNEL));
});
