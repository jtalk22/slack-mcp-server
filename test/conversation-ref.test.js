import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  parseSlackLink,
  resolveConversationRef,
  clearConversationRefCache,
  ConversationRefError,
} from "../lib/conversation-ref.js";
import { addressed } from "../lib/handlers.js";

// A workspace small enough to read: three channels across two pages, three
// people, one DM. `calls` records every request, so a test can say what a
// lookup cost and that nothing was written.
function fakeSlack() {
  const calls = [];
  const channels = [
    { id: "C0000AAAA", name: "general" },
    { id: "C0000BBBB", name: "incidents" },
    { id: "C0000CCCC", name: "launch" },
  ];
  const ims = [{ id: "D0000MARI", is_im: true, user: "U0000MARI" }];
  const members = [
    { id: "U0000MARI", name: "maria", real_name: "Maria Ortiz", profile: { display_name: "Maria" } },
    { id: "U0000SAM1", name: "sam.k", real_name: "Sam King", profile: { display_name: "Sam" } },
    { id: "U0000SAM2", name: "sam.l", real_name: "Sam Lee", profile: { display_name: "Sam" } },
    { id: "U0000GONE", name: "gone", deleted: true, profile: { display_name: "Gone" } },
  ];
  const api = async (method, params = {}) => {
    calls.push({ method, params });
    if (method === "conversations.list") {
      if (params.types === "im") return { channels: ims, response_metadata: { next_cursor: "" } };
      // Two pages, so a lookup has to follow the cursor.
      if (!params.cursor) return { channels: channels.slice(0, 2), response_metadata: { next_cursor: "page2" } };
      return { channels: channels.slice(2), response_metadata: { next_cursor: "" } };
    }
    if (method === "users.list") return { members, response_metadata: { next_cursor: "" } };
    throw new Error(`unexpected call to ${method}`);
  };
  return { api, calls };
}

beforeEach(() => clearConversationRefCache());

test("a message link gives the conversation and the message's timestamp", () => {
  assert.deepEqual(
    parseSlackLink("https://acme.slack.com/archives/C0123ABCD/p1712345678000100"),
    { channelId: "C0123ABCD", ts: "1712345678.000100", threadTs: null }
  );
});

test("a link to a reply also gives the thread it sits in", () => {
  assert.deepEqual(
    parseSlackLink("https://acme.slack.com/archives/C0123ABCD/p1712345999000200?thread_ts=1712345678.000100&cid=C0123ABCD"),
    { channelId: "C0123ABCD", ts: "1712345999.000200", threadTs: "1712345678.000100" }
  );
});

test("a channel link and a client link are read too", () => {
  assert.deepEqual(parseSlackLink("https://acme.slack.com/archives/C0123ABCD"),
    { channelId: "C0123ABCD", ts: null, threadTs: null });
  assert.deepEqual(parseSlackLink("https://app.slack.com/client/T0123ABCD/C0123ABCD"),
    { channelId: "C0123ABCD", ts: null, threadTs: null });
  assert.deepEqual(parseSlackLink("https://app.slack.com/client/T0123ABCD/C0123ABCD/thread/C0123ABCD-1712345678.000100"),
    { channelId: "C0123ABCD", ts: "1712345678.000100", threadTs: "1712345678.000100" });
  assert.deepEqual(parseSlackLink("https://acme.enterprise.slack.com/archives/C0123ABCD/p1712345678000100"),
    { channelId: "C0123ABCD", ts: "1712345678.000100", threadTs: null });
});

test("a link that only mentions slack.com somewhere is not a Slack link", () => {
  assert.equal(parseSlackLink("https://evil.example/archives/C0123ABCD/p1712345678000100"), null);
  assert.equal(parseSlackLink("https://evil.example/?next=https://acme.slack.com/archives/C0123ABCD"), null);
  assert.equal(parseSlackLink("https://acme.slack.com.evil.example/archives/C0123ABCD"), null);
  assert.equal(parseSlackLink("https://notslack.com/archives/C0123ABCD"), null);
  assert.equal(parseSlackLink("https://acme.slack.com/files/U1/F1/report.pdf"), null);
  assert.equal(parseSlackLink("C0123ABCD"), null);
  assert.equal(parseSlackLink(undefined), null);
});

test("a malformed thread_ts on a link is dropped, not passed to Slack", () => {
  const link = parseSlackLink("https://acme.slack.com/archives/C0123ABCD/p1712345678000100?thread_ts=1712345678");
  assert.equal(link.threadTs, null);
  assert.equal(link.ts, "1712345678.000100");
});

test("an ID costs no request and comes back as it went in", async () => {
  const { api, calls } = fakeSlack();
  for (const id of ["C0000AAAA", "D0000MARI", "G0000PRIV"]) {
    const ref = await resolveConversationRef(id, api);
    assert.equal(ref.channelId, id);
    assert.equal(ref.from, "id");
  }
  assert.equal(calls.length, 0);
});

test("anything unrecognized is handed on unchanged, with no request", async () => {
  const { api, calls } = fakeSlack();
  for (const value of ["U0000MARI", "general", "", "   ", "#", "@", 42, null, undefined]) {
    const ref = await resolveConversationRef(value, api);
    assert.equal(ref.from, "unchanged");
    assert.equal(ref.channelId, value);
  }
  assert.equal(calls.length, 0);
});

test("#name finds the channel, on whichever page it sits, whatever its case", async () => {
  const { api, calls } = fakeSlack();
  assert.equal((await resolveConversationRef("#incidents", api)).channelId, "C0000BBBB");
  assert.equal((await resolveConversationRef("#Launch", api)).channelId, "C0000CCCC");
  assert.ok(calls.every((c) => c.method === "conversations.list"));
});

test("a name already resolved is not looked up again, until the cache is cleared", async () => {
  const { api, calls } = fakeSlack();
  await resolveConversationRef("#general", api);
  const after = calls.length;
  await resolveConversationRef("#general", api);
  assert.equal(calls.length, after);
  clearConversationRefCache();
  await resolveConversationRef("#general", api);
  assert.ok(calls.length > after);
});

test("a cached name expires after ten minutes", async () => {
  const { api, calls } = fakeSlack();
  const t0 = 1_000_000;
  await resolveConversationRef("#general", api, { now: t0 });
  const after = calls.length;
  await resolveConversationRef("#general", api, { now: t0 + 9 * 60 * 1000 });
  assert.equal(calls.length, after);
  await resolveConversationRef("#general", api, { now: t0 + 11 * 60 * 1000 });
  assert.ok(calls.length > after);
});

test("a channel that is not there says so, and says the whole list was read", async () => {
  const { api } = fakeSlack();
  await assert.rejects(
    () => resolveConversationRef("#nope", api),
    (error) => {
      assert.ok(error instanceof ConversationRefError);
      assert.equal(error.code, "channel_not_found");
      assert.equal(error.extra.list_read_to_end, true);
      assert.equal(error.extra.conversations_read, 3);
      return true;
    }
  );
});

test("a channel missing from a list too long to finish says the list was not finished", async () => {
  const endless = async () => ({
    channels: [{ id: "C0000XXXX", name: "other" }],
    response_metadata: { next_cursor: "more" },
  });
  await assert.rejects(
    () => resolveConversationRef("#nope", endless),
    (error) => {
      assert.equal(error.code, "channel_not_found");
      assert.equal(error.extra.list_read_to_end, false);
      assert.match(error.message, /not read to its end/);
      return true;
    }
  );
});

test("@handle gives the person and the DM with them", async () => {
  const { api } = fakeSlack();
  assert.deepEqual(await resolveConversationRef("@maria", api), {
    channelId: "D0000MARI", userId: "U0000MARI", ts: null, threadTs: null, from: "person",
  });
});

test("@handle for someone with no DM yet gives the person and no conversation", async () => {
  const { api, calls } = fakeSlack();
  const ref = await resolveConversationRef("@sam.k", api);
  assert.equal(ref.userId, "U0000SAM1");
  assert.equal(ref.channelId, null);
  assert.ok(!calls.some((c) => c.method === "conversations.open"), "a lookup must never open a DM");
});

test("a display name two people share is refused, with both named", async () => {
  const { api } = fakeSlack();
  await assert.rejects(
    () => resolveConversationRef("@Sam", api),
    (error) => {
      assert.equal(error.code, "ambiguous_person");
      assert.deepEqual(error.extra.candidates.map((c) => c.id), ["U0000SAM1", "U0000SAM2"]);
      return true;
    }
  );
});

test("a display name one person has resolves; a deleted account never does", async () => {
  const { api } = fakeSlack();
  assert.equal((await resolveConversationRef("@Maria Ortiz", api)).userId, "U0000MARI");
  await assert.rejects(() => resolveConversationRef("@gone", api), (e) => e.code === "person_not_found");
});

// ---- the wrapper every channel-taking tool runs through ----

function recorder() {
  const seen = [];
  const handler = async (args) => {
    seen.push(args);
    return { content: [{ type: "text", text: "{}" }] };
  };
  return { handler, seen };
}

function payload(result) {
  return JSON.parse(result.content[0].text);
}

test("the handler receives an ID whatever the caller passed", async () => {
  const { api } = fakeSlack();
  const { handler, seen } = recorder();
  const wrapped = addressed(handler, {}, api);
  await wrapped({ channel_id: "#incidents", limit: 5 });
  await wrapped({ channel_id: "@maria" });
  await wrapped({ channel_id: "https://acme.slack.com/archives/C0123ABCD/p1712345678000100" });
  await wrapped({ channel_id: "C0000AAAA" });
  assert.deepEqual(seen.map((a) => a.channel_id), ["C0000BBBB", "D0000MARI", "C0123ABCD", "C0000AAAA"]);
  assert.equal(seen[0].limit, 5, "other arguments pass through");
});

test("a link fills a timestamp the caller left out, and never overrides one they gave", async () => {
  const { api } = fakeSlack();
  const link = "https://acme.slack.com/archives/C0123ABCD/p1712345999000200?thread_ts=1712345678.000100";

  const thread = recorder();
  await addressed(thread.handler, { fill: "thread_ts", prefer: "thread", mustFill: true }, api)({ channel_id: link });
  assert.equal(thread.seen[0].thread_ts, "1712345678.000100", "a thread tool takes the thread");

  const react = recorder();
  await addressed(react.handler, { fill: "timestamp", mustFill: true }, api)({ channel_id: link, reaction: "eyes" });
  assert.equal(react.seen[0].timestamp, "1712345999.000200", "a message tool takes the message");

  const given = recorder();
  await addressed(given.handler, { fill: "timestamp", mustFill: true }, api)({ channel_id: link, timestamp: "1700000000.000001" });
  assert.equal(given.seen[0].timestamp, "1700000000.000001");
});

test("a tool that needs a timestamp and got neither a timestamp nor a link says which argument", async () => {
  const { api } = fakeSlack();
  const { handler, seen } = recorder();
  const result = await addressed(handler, { fill: "timestamp", mustFill: true }, api)({ channel_id: "C0000AAAA", reaction: "eyes" });
  assert.equal(result.isError, true);
  assert.equal(payload(result).code, "missing_timestamp");
  assert.match(payload(result).message, /timestamp/);
  assert.equal(seen.length, 0, "the handler is not called");
});

test("only the send tool is handed a person with no DM; every other tool stops", async () => {
  const { api } = fakeSlack();
  const send = recorder();
  await addressed(send.handler, { fill: "thread_ts", prefer: "thread", openDm: true }, api)({ channel_id: "@sam.k", text: "hi" });
  assert.equal(send.seen[0].channel_id, "U0000SAM1", "the send handler opens the DM for a user ID");

  const read = recorder();
  const result = await addressed(read.handler, {}, api)({ channel_id: "@sam.k" });
  assert.equal(result.isError, true);
  assert.equal(payload(result).code, "no_dm_yet");
  assert.equal(read.seen.length, 0);
});

test("a name that cannot be found is an error result, not a thrown one", async () => {
  const { api } = fakeSlack();
  const { handler, seen } = recorder();
  const result = await addressed(handler, {}, api)({ channel_id: "#nope" });
  assert.equal(result.isError, true);
  assert.equal(payload(result).code, "channel_not_found");
  assert.ok(payload(result).next_action);
  assert.equal(seen.length, 0);
});

test("an error from Slack itself still propagates, so the auth path keeps working", async () => {
  const dead = async () => { throw new Error("invalid_auth"); };
  const { handler } = recorder();
  await assert.rejects(() => addressed(handler, {}, dead)({ channel_id: "#general" }), /invalid_auth/);
});

test("a call with no channel_id reaches the handler untouched", async () => {
  const { api, calls } = fakeSlack();
  const { handler, seen } = recorder();
  await addressed(handler, {}, api)({});
  await addressed(handler, {}, api)(undefined);
  assert.equal(seen.length, 2);
  assert.equal(calls.length, 0);
});
