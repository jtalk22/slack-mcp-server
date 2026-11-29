import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { readWriteAllowlist, refuseWrite, WRITE_CHANNELS_ENV } from "../lib/write-allowlist.js";
import { handleSendMessage, sessionReport, resetSessionReceipt } from "../lib/handlers.js";
import { dispatchToolCall } from "../lib/mcp-server.js";
import { WRITE_PATH_TOOLS } from "../lib/tools.js";

const saved = process.env[WRITE_CHANNELS_ENV];
afterEach(() => {
  if (saved === undefined) delete process.env[WRITE_CHANNELS_ENV];
  else process.env[WRITE_CHANNELS_ENV] = saved;
  resetSessionReceipt();
});

function payload(result) {
  return JSON.parse(result.content[0].text);
}

// A Slack that records what it was asked and answers a send.
function fakeSlack() {
  const calls = [];
  const api = async (method, params) => {
    calls.push({ method, params });
    if (method === "conversations.open") return { channel: { id: "D0000OPEN" } };
    return { channel: params.channel, ts: "1712345678.000100", message: { text: params.text } };
  };
  return { api, calls };
}

// ---- reading the list ----

test("unset, empty and blank all mean no allowlist", () => {
  for (const env of [{}, { [WRITE_CHANNELS_ENV]: "" }, { [WRITE_CHANNELS_ENV]: "  ,  , " }]) {
    assert.deepEqual(readWriteAllowlist(env), { active: false, allowed: [], invalid: [] });
    assert.equal(refuseWrite("C0000ANY", env), null);
  }
});

test("IDs are read with their spaces trimmed and repeats dropped", () => {
  const list = readWriteAllowlist({ [WRITE_CHANNELS_ENV]: " C0000AAAA, D0000BBBB ,U0000CCCC,C0000AAAA" });
  assert.equal(list.active, true);
  assert.deepEqual(list.allowed, ["C0000AAAA", "D0000BBBB", "U0000CCCC"]);
  assert.deepEqual(list.invalid, []);
});

test("a listed conversation may be written to; an unlisted one may not", () => {
  const env = { [WRITE_CHANNELS_ENV]: "C0000AAAA,D0000BBBB" };
  assert.equal(refuseWrite("C0000AAAA", env), null);
  assert.equal(refuseWrite("D0000BBBB", env), null);

  const refusal = refuseWrite("C0000OTHER", env);
  assert.equal(refusal.status, "refused");
  assert.equal(refusal.code, "write_not_allowed");
  assert.deepEqual(refusal.allowed, ["C0000AAAA", "D0000BBBB"]);
  assert.match(refusal.message, /C0000OTHER/);
});

test("a target that is missing or not a string is refused when a list is set", () => {
  const env = { [WRITE_CHANNELS_ENV]: "C0000AAAA" };
  for (const target of [undefined, null, "", 42, {}]) {
    assert.equal(refuseWrite(target, env).code, "write_not_allowed");
  }
});

test("matching is exact: a prefix, a suffix or another case is a different conversation", () => {
  const env = { [WRITE_CHANNELS_ENV]: "C0000AAAA" };
  for (const near of ["C0000AAA", "C0000AAAAA", "c0000aaaa", " C0000AAAA", "C0000AAAA,C0000OTHER"]) {
    assert.equal(refuseWrite(near, env).code, "write_not_allowed", near);
  }
});

test("one entry that is not an ID refuses every write, the listed ones included", () => {
  const env = { [WRITE_CHANNELS_ENV]: "C0000AAAA,#general" };
  const list = readWriteAllowlist(env);
  assert.deepEqual(list.invalid, ["#general"]);

  for (const target of ["C0000AAAA", "C0000OTHER"]) {
    const refusal = refuseWrite(target, env);
    assert.equal(refusal.code, "write_allowlist_invalid");
    assert.match(refusal.message, /#general/);
  }
});

// ---- the handlers ----

test("a send to a listed conversation goes to Slack", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA";
  const { api, calls } = fakeSlack();
  const result = await handleSendMessage({ channel_id: "C0000AAAA", text: "hello" }, api);
  assert.equal(payload(result).status, "sent");
  assert.deepEqual(calls.map((c) => c.method), ["chat.postMessage"]);
  assert.equal(sessionReport().writes_refused, 0);
});

test("a send to an unlisted conversation never reaches Slack, and the receipt counts it", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA";
  const { api, calls } = fakeSlack();
  const result = await handleSendMessage({ channel_id: "C0000OTHER", text: "hello" }, api);
  assert.equal(result.isError, true);
  assert.equal(payload(result).code, "write_not_allowed");
  assert.equal(calls.length, 0);

  const report = sessionReport();
  assert.equal(report.writes_attempted, 1);
  assert.equal(report.writes_refused, 1);
  assert.equal(report.writes_held, 0);
});

test("a send to a person needs that person listed, and is refused before a DM is opened", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA";
  const unlisted = fakeSlack();
  const refused = await handleSendMessage({ channel_id: "U0000MARI", text: "hello" }, unlisted.api);
  assert.equal(payload(refused).code, "write_not_allowed");
  assert.equal(unlisted.calls.length, 0, "conversations.open is itself a write");

  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA,U0000MARI";
  const listed = fakeSlack();
  const sent = await handleSendMessage({ channel_id: "U0000MARI", text: "hello" }, listed.api);
  assert.equal(payload(sent).status, "sent");
  assert.deepEqual(listed.calls.map((c) => c.method), ["conversations.open", "chat.postMessage"]);
});

test("the allowlist is decided before the strict hold, so a refused send cannot be confirmed through", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA";
  const { api, calls } = fakeSlack();
  const result = await handleSendMessage(
    { channel_id: "C0000OTHER", text: "hello", provenance: "strict", confirm_untrusted_context: true },
    api
  );
  assert.equal(payload(result).code, "write_not_allowed");
  assert.equal(calls.length, 0);
});

test("every write tool is refused at dispatch for an unlisted conversation", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA";
  const args = { channel_id: "C0000OTHER", text: "hello", timestamp: "1712345678.000100", reaction: "eyes" };
  for (const name of WRITE_PATH_TOOLS) {
    const result = await dispatchToolCall(name, args);
    assert.equal(result.isError, true, name);
    assert.equal(payload(result).code, "write_not_allowed", name);
  }
  assert.equal(sessionReport().writes_refused, WRITE_PATH_TOOLS.length);
});

test("with an invalid list, every write tool is refused at dispatch even for a listed conversation", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA,general";
  const args = { channel_id: "C0000AAAA", text: "hello", timestamp: "1712345678.000100", reaction: "eyes" };
  for (const name of WRITE_PATH_TOOLS) {
    const result = await dispatchToolCall(name, args);
    assert.equal(payload(result).code, "write_allowlist_invalid", name);
  }
});
