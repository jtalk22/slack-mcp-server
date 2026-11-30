/**
 * Unread conversations with an app token, from documented methods only.
 *
 * With an app token conversations.list carries no unread numbers and
 * client.counts is not available, so the session path would report an empty
 * inbox for a full one. These tests hold the replacement (lib/app-unreads.js)
 * to its promises: it counts, it says what it left unchecked, and an empty
 * answer is called empty only when everything was read.
 *
 * Shapes follow Slack's documentation for users.conversations,
 * conversations.info (last_read; unread_count_display for DMs) and
 * conversations.history. They have NOT been checked against a live workspace.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  APP_UNREAD_DEFAULT_CAP,
  APP_UNREAD_MAX_CAP,
  normalizeUnreadCap,
  readUnreadsForAppToken,
  describeAppUnreads,
} from "../lib/app-unreads.js";
import { handleConversationsUnreads } from "../lib/handlers.js";
import { readClientCounts } from "../lib/conversation-scan.js";
import { assembleCatchUp, resolveSince } from "../lib/catch-up.js";
import { missingScopeError, appTokenRejectedError } from "../lib/slack-app.js";

const SELF = "U_SELF";
const resolve = async (id) => `name:${id}`;

/**
 * A workspace as the three methods describe it. `convos` is
 * { id, kind: "im"|"mpim"|"private"|"public", name?, user?, last_read?, unread_count_display?, messages? , has_more? }.
 */
function workspace(convos, { pageSize = 200 } = {}) {
  const calls = [];
  const flags = (c) => ({
    id: c.id,
    ...(c.kind === "im" ? { is_im: true, user: c.user } : {}),
    ...(c.kind === "mpim" ? { is_mpim: true, name: c.name } : {}),
    ...(c.kind === "private" ? { is_private: true, name: c.name } : {}),
    ...(c.kind === "public" ? { name: c.name } : {}),
  });
  const byId = new Map(convos.map((c) => [c.id, c]));

  const api = async (method, params = {}) => {
    calls.push({ method, params });
    if (method === "users.conversations") {
      const start = Number(params.cursor || 0);
      const page = convos.slice(start, start + pageSize);
      const next = start + pageSize < convos.length ? String(start + pageSize) : "";
      return { ok: true, channels: page.map(flags), response_metadata: { next_cursor: next } };
    }
    const c = byId.get(params.channel);
    if (!c) throw new Error("channel_not_found");
    if (c.fail) throw c.fail;
    if (method === "conversations.info") {
      return {
        ok: true,
        channel: {
          ...flags(c),
          ...(c.last_read !== undefined ? { last_read: c.last_read } : {}),
          ...(c.unread_count_display !== undefined ? { unread_count_display: c.unread_count_display } : {}),
        },
      };
    }
    if (method === "conversations.history") {
      return { ok: true, messages: c.messages || [], has_more: Boolean(c.has_more) };
    }
    throw new Error(`unexpected method ${method}`);
  };
  api.calls = calls;
  api.called = (method) => calls.filter((c) => c.method === method);
  return api;
}

const msg = (ts, user, text = "hi") => ({ ts, user, text });

async function read(api, options = {}) {
  return readUnreadsForAppToken({ api, resolve, selfUserId: SELF, ...options });
}

// ---------- counting ----------

test("a DM is counted from Slack's own unread_count_display, with no history call", async () => {
  const api = workspace([{ id: "D1", kind: "im", user: "U_FRIEND", last_read: "100.0", unread_count_display: 3 }]);
  const result = await read(api);

  assert.equal(result.conversations.length, 1);
  const dm = result.conversations[0];
  assert.equal(dm.id, "D1");
  assert.equal(dm.type, "dm");
  assert.equal(dm.name, "name:U_FRIEND");
  assert.equal(dm.unread_count, 3);
  assert.equal(dm.unread_count_is_lower_bound, false);
  assert.equal(dm.counted_by, "unread_count_display");
  assert.equal(api.called("conversations.history").length, 0);
});

test("a channel is counted from the messages after last_read, one history call, newest limit 100", async () => {
  const api = workspace([{
    id: "C1", kind: "public", name: "incidents", last_read: "1700000000.000100",
    messages: [msg("1700000300.0", "U_A"), msg("1700000200.0", "U_B"), msg("1700000100.5", "U_A")],
  }]);
  const result = await read(api);

  const history = api.called("conversations.history");
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].params, { channel: "C1", oldest: "1700000000.000100", limit: 100 });
  const row = result.conversations[0];
  assert.equal(row.unread_count, 3);
  assert.equal(row.unread_count_is_lower_bound, false);
  assert.equal(row.counted_by, "conversations.history");
  assert.equal(row.last_read_ts, "1700000000.000100");
  assert.equal(row.latest_ts, "1700000300.0", "the first message history returns is the newest");
});

test("your own messages are not waiting for you, and a mention is a message that names you", async () => {
  const api = workspace([{
    id: "C1", kind: "public", name: "ops", last_read: "10.0",
    messages: [
      msg("14.0", "U_A", `<@${SELF}> can you look?`),
      msg("13.0", SELF, "on it"),
      msg("12.0", "U_B", `cc <@${SELF}> and <@U_X>`),
      msg("11.0", "U_B", "unrelated"),
    ],
  }]);
  const row = (await read(api)).conversations[0];
  assert.equal(row.unread_count, 3, "the message you wrote yourself is not counted");
  assert.equal(row.mention_count, 2);
});

test("a message that names someone else, or only looks like your id, is not a mention", async () => {
  const api = workspace([{
    id: "C1", kind: "public", name: "ops", last_read: "10.0",
    messages: [msg("11.0", "U_A", "<@U_SELF2> hi"), msg("12.0", "U_A", "U_SELF without brackets")],
  }]);
  const row = (await read(api)).conversations[0];
  assert.equal(row.unread_count, 2);
  assert.equal(row.mention_count, 0);
});

test("when history says there is more, the count is a lower bound", async () => {
  const messages = Array.from({ length: 100 }, (_, i) => msg(`${200 - i}.0`, "U_A"));
  const api = workspace([{ id: "C1", kind: "public", name: "busy", last_read: "1.0", messages, has_more: true }]);
  const row = (await read(api)).conversations[0];
  assert.equal(row.unread_count, 100);
  assert.equal(row.unread_count_is_lower_bound, true);
});

test("a group DM is counted like a channel, from last_read", async () => {
  const api = workspace([{ id: "G1", kind: "mpim", name: "mpdm-a--b", last_read: "5.0", messages: [msg("6.0", "U_A")] }]);
  const row = (await read(api)).conversations[0];
  assert.equal(row.type, "group_dm");
  assert.equal(row.counted_by, "conversations.history");
  assert.equal(row.unread_count, 1);
});

test("a DM whose answer carries no number falls back to counting from last_read", async () => {
  const api = workspace([{ id: "D1", kind: "im", user: "U_F", last_read: "5.0", messages: [msg("6.0", "U_F"), msg("7.0", "U_F")] }]);
  const row = (await read(api)).conversations[0];
  assert.equal(row.unread_count, 2);
  assert.equal(row.counted_by, "conversations.history");
});

test("conversations with nothing waiting are checked and left out of the list", async () => {
  const api = workspace([
    { id: "C1", kind: "public", name: "quiet", last_read: "9.0", messages: [] },
    { id: "D1", kind: "im", user: "U_F", unread_count_display: 0, last_read: "9.0" },
  ]);
  const result = await read(api);
  assert.deepEqual(result.conversations, []);
  assert.equal(result.conversations_checked, 2);
  assert.equal(result.complete, true, "everything listed was read and nothing is waiting: an empty inbox");
});

test("mentions first, then volume", async () => {
  const api = workspace([
    { id: "C1", kind: "public", name: "loud", last_read: "1.0", messages: [msg("3.0", "U_A"), msg("2.0", "U_A"), msg("2.5", "U_A")] },
    { id: "C2", kind: "public", name: "named", last_read: "1.0", messages: [msg("3.0", "U_A", `<@${SELF}>`)] },
  ]);
  const ids = (await read(api)).conversations.map((c) => c.id);
  assert.deepEqual(ids, ["C2", "C1"]);
});

test("without the signed-in user id mentions are not counted, and nothing of yours is dropped", async () => {
  const api = workspace([{ id: "C1", kind: "public", name: "ops", last_read: "1.0", messages: [msg("3.0", SELF), msg("2.0", "U_A", `<@${SELF}>`)] }]);
  const result = await readUnreadsForAppToken({ api, resolve, selfUserId: null });
  assert.equal(result.mentions_counted, false);
  assert.equal(result.conversations[0].mention_count, null, "null is 'not counted', never 0");
  assert.equal(result.conversations[0].unread_count, 2);
  assert.match(describeAppUnreads(result), /Mentions were not counted/);
});

// ---------- the cap, and what it leaves out ----------

test("the cap is applied and the rest is reported as not checked, by type", async () => {
  const api = workspace([
    { id: "C1", kind: "public", name: "a", last_read: "1.0", messages: [] },
    { id: "C2", kind: "public", name: "b", last_read: "1.0", messages: [] },
    { id: "P1", kind: "private", name: "c", last_read: "1.0", messages: [] },
    { id: "G1", kind: "mpim", name: "d", last_read: "1.0", messages: [] },
    { id: "D1", kind: "im", user: "U_F", unread_count_display: 0 },
  ]);
  const result = await read(api, { maxConversations: 2 });

  assert.equal(result.cap, 2);
  assert.equal(result.conversations_listed, 5);
  assert.equal(result.conversations_checked, 2);
  assert.equal(result.conversations_not_checked, 3);
  assert.deepEqual(result.not_checked_by_type, { private_channel: 1, public_channel: 2 });
  assert.equal(result.complete, false, "an empty list from a capped read is not an empty inbox");
  assert.match(describeAppUnreads(result), /3 were not checked because of the cap of 2/);
});

test("people are checked before rooms: DMs, then group DMs, then private channels, then public", async () => {
  // Listed in the opposite order on purpose.
  const api = workspace([
    { id: "C1", kind: "public", name: "a", last_read: "1.0", messages: [] },
    { id: "P1", kind: "private", name: "b", last_read: "1.0", messages: [] },
    { id: "G1", kind: "mpim", name: "c", last_read: "1.0", messages: [] },
    { id: "D1", kind: "im", user: "U_F", unread_count_display: 0 },
  ]);
  await read(api, { maxConversations: 100 });
  const order = api.called("conversations.info").map((c) => c.params.channel);
  assert.deepEqual(order, ["D1", "G1", "P1", "C1"]);
});

test("the cap defaults to 40, never exceeds 100, and treats nonsense as the default", () => {
  assert.equal(APP_UNREAD_DEFAULT_CAP, 40);
  assert.equal(APP_UNREAD_MAX_CAP, 100);
  assert.equal(normalizeUnreadCap(undefined), 40);
  assert.equal(normalizeUnreadCap(null), 40);
  assert.equal(normalizeUnreadCap("abc"), 40);
  assert.equal(normalizeUnreadCap(0), 40);
  assert.equal(normalizeUnreadCap(-5), 40);
  assert.equal(normalizeUnreadCap(7), 7);
  assert.equal(normalizeUnreadCap("12"), 12);
  assert.equal(normalizeUnreadCap(100), 100);
  assert.equal(normalizeUnreadCap(5000), 100);
});

test("the default cap checks 40 of 45, and says 5 were not checked", async () => {
  const convos = Array.from({ length: 45 }, (_, i) => ({ id: `C${i}`, kind: "public", name: `c${i}`, last_read: "1.0", messages: [] }));
  const result = await read(workspace(convos));
  assert.equal(result.conversations_checked, 40);
  assert.equal(result.conversations_not_checked, 5);
  assert.equal(result.complete, false);
});

test("a long member list is read page by page, and a list cut short by the page cap says so", async () => {
  const convos = Array.from({ length: 450 }, (_, i) => ({ id: `C${i}`, kind: "public", name: `c${i}`, last_read: "1.0", messages: [] }));
  const api = workspace(convos, { pageSize: 200 });
  const result = await read(api, { maxConversations: 3 });
  assert.equal(api.called("users.conversations").length, 3, "three pages of 200 reach 450");
  assert.equal(result.conversations_listed, 450);
  assert.equal(result.listing_complete, true);

  // A listing that never ends stops at ten pages and says it was cut short.
  const endless = async (method, params) => {
    if (method === "users.conversations") {
      return { channels: [{ id: `C${params.cursor || 0}`, name: "x" }], response_metadata: { next_cursor: "more" } };
    }
    return { channel: { last_read: "1.0" }, messages: [] };
  };
  const cut = await read(endless, { maxConversations: 1 });
  assert.equal(cut.listing_complete, false);
  assert.equal(cut.complete, false);
  assert.match(describeAppUnreads(cut), /cut short/);
});

test("only the requested types are listed, and an unknown type list falls back to all four", async () => {
  const a = workspace([]);
  await read(a, { types: "im,public_channel" });
  assert.equal(a.called("users.conversations")[0].params.types, "im,public_channel");

  const b = workspace([]);
  await read(b, { types: "nonsense" });
  assert.equal(b.called("users.conversations")[0].params.types, "im,mpim,private_channel,public_channel");
});

// ---------- failures say what they are ----------

test("a missing_scope from Slack surfaces as missing_scope, from the listing and from a conversation", async () => {
  const scopeError = missingScopeError({ method: "conversations.info", needed: "groups:read", provided: "channels:read" });

  const listing = async () => { throw missingScopeError({ method: "users.conversations", needed: "im:read", provided: "" }); };
  await assert.rejects(read(listing), (e) => e.code === "missing_scope" && e.needed === "im:read");

  const api = workspace([
    { id: "C1", kind: "public", name: "a", last_read: "1.0", messages: [] },
    { id: "P1", kind: "private", name: "b", fail: scopeError },
  ]);
  await assert.rejects(read(api), (e) => e.code === "missing_scope" && e.needed === "groups:read");
});

test("a rejected app token stops the read as itself", async () => {
  const api = workspace([{ id: "C1", kind: "public", name: "a", fail: appTokenRejectedError("token_revoked") }]);
  await assert.rejects(read(api), (e) => e.code === "app_token_rejected");
});

test("one conversation Slack cannot open is reported and skipped, and the read is no longer complete", async () => {
  const api = workspace([
    { id: "C1", kind: "public", name: "gone", fail: Object.assign(new Error("channel_not_found"), {}) },
    { id: "C2", kind: "public", name: "ok", last_read: "1.0", messages: [msg("2.0", "U_A")] },
  ]);
  const result = await read(api);
  assert.equal(result.conversations.length, 1);
  assert.deepEqual(result.could_not_check, [{ id: "C1", type: "public_channel", error: "channel_not_found" }]);
  assert.equal(result.conversations_checked, 1);
  assert.equal(result.complete, false);
});

test("a conversation with no last_read cannot be counted, and says so", async () => {
  const api = workspace([{ id: "C1", kind: "public", name: "odd" }]);
  const result = await read(api);
  assert.equal(result.could_not_check[0].error, "no_last_read");
  assert.equal(result.complete, false);
});

test("rate limiting stops the read and reports the rest as not checked, instead of waiting out each one", async () => {
  const limited = Object.assign(new Error("ratelimited"), {});
  const api = workspace([
    { id: "D1", kind: "im", user: "U_F", unread_count_display: 1 },
    { id: "C1", kind: "public", name: "a", fail: limited },
    { id: "C2", kind: "public", name: "b", last_read: "1.0", messages: [] },
    { id: "C3", kind: "public", name: "c", last_read: "1.0", messages: [] },
  ]);
  const result = await read(api);
  assert.equal(result.stopped_because, "ratelimited");
  assert.equal(result.conversations_checked, 1);
  assert.equal(result.conversations_not_checked, 2);
  assert.equal(result.could_not_check.length, 1);
  assert.equal(api.called("conversations.info").length, 2, "C2 and C3 were never asked about");
  assert.match(describeAppUnreads(result), /rate limiting/);
});

// ---------- the handler's answer ----------

const INFO_ONLY_IDENTITY = async () => ({ selfUserId: SELF });

test("the handler answers from the documented method, says so, and never calls client.counts", async () => {
  const api = workspace([
    { id: "D1", kind: "im", user: "U_F", unread_count_display: 2 },
    { id: "C1", kind: "public", name: "incidents", last_read: "1.0", messages: [msg("2.0", "U_A", `<@${SELF}> look`)] },
  ]);
  const result = await handleConversationsUnreads({}, api, resolve, { appMode: true, getIdentity: INFO_ONLY_IDENTITY });
  const body = JSON.parse(result.content[0].text);

  assert.equal(body.total_unread_conversations, 2);
  assert.equal(body.total_mentions, 1, "a DM's null mention count adds nothing");
  assert.equal(body.all_clear, false);
  assert.equal(body.threads, null);
  assert.equal(body.sources["client.counts"], "client.counts_not_available_to_app_token");
  assert.equal(api.called("client.counts").length, 0);
  assert.equal(api.called("conversations.list").length, 0, "the session path's listing is not used");

  const info = body.unreads_read;
  assert.match(info.method, /conversations\.info/);
  assert.match(info.method, /conversations\.history/);
  assert.equal(info.conversations_checked, 2);
  assert.equal(info.conversations_not_checked, 0);
  assert.equal(info.cap, 40);
  assert.ok(info.not_available_to_an_app_token.some((s) => /thread replies/.test(s)));
  assert.match(info.note, /thread replies/);
});

test("an empty answer from a capped read is not 'all clear'", async () => {
  const convos = Array.from({ length: 5 }, (_, i) => ({ id: `C${i}`, kind: "public", name: `c${i}`, last_read: "1.0", messages: [] }));
  const api = workspace(convos);

  const capped = JSON.parse((await handleConversationsUnreads({ max_conversations: 2 }, api, resolve, { appMode: true, getIdentity: INFO_ONLY_IDENTITY })).content[0].text);
  assert.equal(capped.total_unread_conversations, 0);
  assert.equal(capped.all_clear, false, "three conversations were never looked at");
  assert.equal(capped.unreads_read.conversations_not_checked, 3);
  assert.match(capped.unreads_read.note, /3 were not checked because of the cap of 2/);

  const full = JSON.parse((await handleConversationsUnreads({ max_conversations: 100 }, api, resolve, { appMode: true, getIdentity: INFO_ONLY_IDENTITY })).content[0].text);
  assert.equal(full.total_unread_conversations, 0);
  assert.equal(full.all_clear, true, "everything was read and nothing is waiting");
});

test("limit trims the rows and not the counts; max_conversations and types reach the read", async () => {
  const convos = Array.from({ length: 4 }, (_, i) => ({ id: `C${i}`, kind: "public", name: `c${i}`, last_read: "1.0", messages: [msg("2.0", "U_A")] }));
  const api = workspace(convos);
  const body = JSON.parse((await handleConversationsUnreads({ limit: 2, types: "public_channel", max_conversations: 3 }, api, resolve, { appMode: true, getIdentity: INFO_ONLY_IDENTITY })).content[0].text);
  assert.equal(body.total_unread_conversations, 3);
  assert.equal(body.conversations.length, 2);
  assert.equal(api.called("users.conversations")[0].params.types, "public_channel");
});

test("a missing_scope inside the handler reaches the caller as an error, not as an empty inbox", async () => {
  const api = async (method) => {
    if (method === "users.conversations") throw missingScopeError({ method, needed: "channels:read", provided: "" });
    throw new Error("unexpected");
  };
  await assert.rejects(
    handleConversationsUnreads({}, api, resolve, { appMode: true, getIdentity: INFO_ONLY_IDENTITY }),
    (e) => e.code === "missing_scope" && e.needed === "channels:read"
  );
});

test("the session path is untouched: an injected api with no appMode asked for still uses conversations.list and client.counts", async () => {
  const calls = [];
  const api = async (method) => {
    calls.push(method);
    if (method === "conversations.list") return { channels: [{ id: "C1", name: "general", unread_count_display: 4 }] };
    if (method === "client.counts") return { ok: true, channels: [{ id: "C1", has_unreads: true, mention_count: 1 }], mpims: [], ims: [] };
    throw new Error(`unexpected ${method}`);
  };
  const body = JSON.parse((await handleConversationsUnreads({}, api, resolve)).content[0].text);
  assert.deepEqual(calls.sort(), ["client.counts", "conversations.list"]);
  assert.equal(body.conversations[0].unread_count, 4);
  assert.equal(body.unreads_read, undefined);
  assert.equal(body.sources["client.counts"], "ok");
});

// ---------- client.counts in app mode ----------

test("readClientCounts makes no call in app mode and names the reason, and still calls in session mode", async () => {
  let called = 0;
  const api = async () => { called += 1; return { ok: true, channels: [], mpims: [], ims: [] }; };

  const app = await readClientCounts(api, { appMode: true });
  assert.equal(called, 0, "no request leaves for Slack");
  assert.equal(app.stage, "client.counts_not_available_to_app_token");
  assert.equal(app.counts, null);
  assert.equal(app.countsById.size, 0);

  const session = await readClientCounts(api);
  assert.equal(called, 1, "the same function does call in session mode");
  assert.equal(session.stage, "ok");
});

// ---------- catch-up ----------

const NOW = new Date("2026-08-13T12:00:00.000Z");
const since = resolveSince({ profile: { summary_cadence: "on_demand" }, now: NOW });
const nowEpoch = NOW.getTime() / 1000;

function catchUpApi(convos) {
  const base = workspace(convos);
  const api = async (method, params = {}) => {
    if (method === "conversations.list") {
      base.calls.push({ method, params });
      return { channels: convos.map((c) => ({ id: c.id, name: c.name, ...(c.kind === "im" ? { is_im: true, user: c.user } : {}) })) };
    }
    if (method === "conversations.history" && params.oldest === String(since.epoch)) {
      base.calls.push({ method, params });
      const c = convos.find((x) => x.id === params.channel);
      return { messages: c.recent || [] };
    }
    return base(method, params);
  };
  api.calls = base.calls;
  api.called = base.called;
  return api;
}

test("a catch-up with an app token and no named channels finds what is waiting through the documented method, and says how much it read", async () => {
  const api = catchUpApi([
    { id: "C1", kind: "public", name: "incidents", last_read: "1.0", messages: [msg("2.0", "U_A", `<@${SELF}>`)], recent: [{ ts: String(nowEpoch - 3600), user: "U_A", text: "db down" }] },
    { id: "C2", kind: "public", name: "quiet", last_read: "1.0", messages: [] },
  ]);

  const bundle = await assembleCatchUp({
    profile: { profile_name: "p", workflow_kind: "custom", channels: [], priority_people: [] },
    since,
    now: NOW,
    deps: {
      structuredKeys: ["summary"],
      resolveUser: resolve,
      slackAPI: api,
      getWorkspaceIdentity: async () => ({ homeTeamId: "T1", selfUserId: SELF, workspaceUrl: null }),
      appMode: true,
    },
  });

  assert.equal(bundle.conversations.length, 1);
  assert.equal(bundle.conversations[0].id, "C1");
  assert.equal(bundle.conversations[0].messages[0].text, "db down");
  const listing = bundle.scope.listing;
  assert.equal(listing.conversations_checked, 2);
  assert.equal(listing.conversations_not_checked, 0);
  assert.equal(listing.complete, true);
  assert.equal(listing.unread_badges, "client.counts_not_available_to_app_token");
  assert.match(listing.note, /thread replies/);
  assert.equal(api.called("client.counts").length, 0);
  assert.equal(api.called("conversations.list").length, 0, "the member list came from users.conversations");
});

test("a catch-up whose unread read was capped says conversations were not checked", async () => {
  const convos = Array.from({ length: 45 }, (_, i) => ({ id: `C${i}`, kind: "public", name: `c${i}`, last_read: "1.0", messages: [] }));
  const bundle = await assembleCatchUp({
    profile: { profile_name: "p", workflow_kind: "custom", channels: [], priority_people: [] },
    since,
    now: NOW,
    deps: { structuredKeys: [], resolveUser: resolve, slackAPI: catchUpApi(convos), appMode: true },
  });
  assert.equal(bundle.conversations.length, 0);
  assert.equal(bundle.scope.listing.complete, false);
  assert.equal(bundle.scope.listing.conversations_not_checked, 5);
  assert.equal(bundle.truncation.unread_conversations_not_checked, 5);
});

test("a catch-up that names its channels reads them in app mode without client.counts or the unread read", async () => {
  const api = catchUpApi([{ id: "C1", kind: "public", name: "incidents", recent: [{ ts: String(nowEpoch - 60), user: "U_A", text: "hello" }] }]);
  const bundle = await assembleCatchUp({
    profile: { profile_name: "p", workflow_kind: "custom", channels: ["incidents"], priority_people: [] },
    since,
    now: NOW,
    deps: { structuredKeys: [], resolveUser: resolve, slackAPI: api, appMode: true },
  });
  assert.equal(bundle.conversations[0].messages[0].text, "hello");
  assert.equal(api.called("client.counts").length, 0);
  assert.equal(api.called("users.conversations").length, 0);
  assert.equal(bundle.scope.listing.unread_method, undefined, "a named profile does not use the unread read");
});

test("without appMode the catch-up reads the listing and client.counts as before", async () => {
  const calls = [];
  const slackAPI = async (method, params = {}) => {
    calls.push(method);
    if (method === "conversations.list") return { channels: [{ id: "C1", name: "general", unread_count_display: 2 }] };
    if (method === "client.counts") return { ok: true, channels: [{ id: "C1", has_unreads: true, mention_count: 0 }], mpims: [], ims: [] };
    if (method === "conversations.history") return { messages: [{ ts: String(nowEpoch - 60), user: "U_A", text: "x" }] };
    throw new Error(`unexpected ${method}`);
  };
  const bundle = await assembleCatchUp({
    profile: { profile_name: "p", workflow_kind: "custom", channels: [], priority_people: [] },
    since,
    now: NOW,
    deps: { structuredKeys: [], resolveUser: resolve, slackAPI },
  });
  assert.ok(calls.includes("client.counts"));
  assert.ok(!calls.includes("users.conversations"));
  assert.equal(bundle.scope.listing.unread_badges, "ok");
  assert.equal(bundle.scope.listing.conversations_scanned, 1);
});
