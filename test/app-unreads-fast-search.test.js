import { test } from "node:test";
import assert from "node:assert/strict";

import {
  APP_UNREAD_DEFAULT_CONCURRENCY,
  readUnreadsForAppToken,
} from "../lib/app-unreads.js";
import { APP_REQUEST_PACING, REQUEST_PACING } from "../lib/slack-client.js";
import { handleConversationsUnreads } from "../lib/handlers.js";
import { assembleCatchUp, resolveSince } from "../lib/catch-up.js";
import { missingScopeError, appTokenRejectedError } from "../lib/slack-app.js";

const SELF = "U_SELF";
const resolve = async (id) => `name:${id}`;
const IDENTITY = async () => ({ selfUserId: SELF, homeTeamId: "T_HOME", workspaceUrl: "https://acme.slack.com/" });

function buildWorkspace(convos, { searchMatches = {}, delayMs = 0, searchError = null } = {}) {
  const byId = new Map(convos.map((c) => [c.id, c]));
  let inFlight = 0;
  let maxInFlight = 0;
  const calls = [];

  const flags = (c) => ({
    id: c.id,
    ...(c.kind === "im" ? { is_im: true, user: c.user } : {}),
    ...(c.kind === "mpim" ? { is_mpim: true, name: c.name } : {}),
    ...(c.kind === "private" ? { is_private: true, name: c.name } : {}),
    ...(c.kind === "public" ? { name: c.name } : {}),
  });

  const api = async (method, params = {}) => {
    calls.push({ method, params });
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    try {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

      if (method === "users.conversations") {
        return { ok: true, channels: convos.map(flags), response_metadata: { next_cursor: "" } };
      }
      if (method === "search.messages") {
        if (searchError) throw searchError;
        const list = typeof searchMatches === "function"
          ? searchMatches(params.query)
          : (params.query.includes("is:thread") ? (searchMatches.threads || []) : (searchMatches.mentions || []));
        return {
          ok: true,
          messages: { total: list.length, paging: { page: 1, pages: 1, count: 40, total: list.length }, matches: list },
        };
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
            ...(c.is_ext_shared !== undefined ? { is_ext_shared: c.is_ext_shared } : {}),
          },
        };
      }
      if (method === "conversations.history") {
        const list = params.oldest && c.historyByOldest?.[params.oldest]
          ? c.historyByOldest[params.oldest]
          : (c.messages || []);
        return { ok: true, messages: list, has_more: Boolean(c.has_more) };
      }
      if (method === "conversations.replies") {
        return { ok: true, messages: c.threads?.[params.ts] || [] };
      }
      throw new Error(`unexpected ${method}`);
    } finally {
      inFlight -= 1;
    }
  };

  api.calls = calls;
  api.maxInFlight = () => maxInFlight;
  return api;
}

test("APP_REQUEST_PACING allows wider concurrency and tighter spacing than browser-session REQUEST_PACING", () => {
  assert.equal(APP_UNREAD_DEFAULT_CONCURRENCY, 4);
  assert.ok(APP_REQUEST_PACING.maxConcurrency > REQUEST_PACING.maxConcurrency);
  assert.ok(APP_REQUEST_PACING.minIntervalMs <= 50);
});

test("bounded concurrency scans multiple conversations in parallel while keeping deterministic priority and counts", async () => {
  const convos = Array.from({ length: 12 }, (_, i) => ({
    id: `C${i}`,
    kind: "public",
    name: `chan-${i}`,
    last_read: "100.0",
    messages: i % 3 === 0 ? [{ ts: "150.0", user: "U_A", text: i === 6 ? `<@${SELF}> urgent` : "update" }] : [],
  }));
  const api = buildWorkspace(convos, { delayMs: 12 });

  const result = await readUnreadsForAppToken({
    api,
    resolve,
    selfUserId: SELF,
    concurrency: 4,
    includeSearch: false,
  });

  assert.equal(api.maxInFlight(), 4, "four conversation workers run concurrently");
  assert.equal(result.conversations_checked, 12);
  assert.equal(result.conversations.length, 4);
  assert.equal(result.conversations[0].id, "C6", "mentioned channel still sorts to the top");
});

test("rate limiting under parallel concurrency stops dequeueing and accounts for every conversation", async () => {
  const limited = new Error("ratelimited");
  const convos = Array.from({ length: 10 }, (_, i) => ({
    id: `C${i}`,
    kind: "public",
    name: `chan-${i}`,
    last_read: "100.0",
    ...(i === 2 ? { fail: limited } : {}),
    messages: [],
  }));
  const api = buildWorkspace(convos, { delayMs: 5 });

  const result = await readUnreadsForAppToken({
    api,
    resolve,
    selfUserId: SELF,
    concurrency: 3,
  });

  assert.equal(result.stopped_because, "ratelimited");
  assert.equal(result.could_not_check.length, 1);
  assert.equal(
    result.conversations_checked + result.could_not_check.length + result.conversations_not_checked,
    convos.length,
    "every listed conversation is accounted for across checked, failed, and not-checked",
  );
});

test("search.messages surfaces unread @mentions beyond the 40-conversation cap and ignores already-read mentions", async () => {
  const convos = Array.from({ length: 45 }, (_, i) => ({
    id: `C${i}`,
    kind: "public",
    name: `chan-${i}`,
    last_read: "200.0",
    messages: [],
  }));

  const api = buildWorkspace(convos, {
    searchMatches: {
      mentions: [
        // Unread mention in C44 (outside top 40 cap)
        { ts: "250.0", user: "U_COLLEAGUE", text: `hey <@${SELF}> check deploy`, channel: { id: "C44", name: "chan-44" } },
        // Already-read mention in C43 (ts <= last_read) -> must be excluded
        { ts: "180.0", user: "U_COLLEAGUE", text: `old <@${SELF}> ping`, channel: { id: "C43", name: "chan-43" } },
        // Self-authored message mentioning self -> must be excluded
        { ts: "260.0", user: SELF, text: `note to <@${SELF}>`, channel: { id: "C42", name: "chan-42" } },
      ],
      threads: [],
    },
  });

  const res = await handleConversationsUnreads({}, api, resolve, { appMode: true, getIdentity: IDENTITY });
  const body = JSON.parse(res.content[0].text);

  assert.equal(body.unreads_read.conversations_checked, 40);
  assert.equal(body.unreads_read.search_stage, "ok");
  assert.equal(body.sources["search.messages"], "ok");
  assert.equal(body.conversations.length, 1);
  assert.equal(body.conversations[0].id, "C44");
  assert.equal(body.conversations[0].mention_count, 1);
  assert.equal(body.conversations[0].unread_count, 1);
  assert.equal(body.conversations[0].unread_count_is_lower_bound, true);
  assert.equal(body.conversations[0].counted_by, "search.messages");
  assert.equal(body.threads, null, "no thread replies means threads stays null");
});

test("search.messages recovers unread thread replies on older threads without double-counting top-level unreads", async () => {
  const convos = [
    // C1 has 0 top-level unreads after last_read=200.0, so conversations.history returns []
    { id: "C1", kind: "public", name: "incidents", last_read: "200.0", messages: [] },
    // C2 has 1 top-level unread mention at ts=210.0 that conversations.history already sees
    {
      id: "C2",
      kind: "public",
      name: "general",
      last_read: "200.0",
      messages: [{ ts: "210.0", user: "U_BOB", text: `<@${SELF}> top-level question` }],
    },
  ];

  const api = buildWorkspace(convos, {
    searchMatches: {
      mentions: [
        // Same top-level mention in C2 -> must NOT be double-counted
        { ts: "210.0", user: "U_BOB", text: `<@${SELF}> top-level question`, channel: { id: "C2", name: "general" } },
        // Unread thread reply mentioning SELF in C1 on older thread 150.0
        {
          ts: "240.0",
          user: "U_ALICE",
          text: `<@${SELF}> fix landed`,
          channel: { id: "C1", name: "incidents" },
          permalink: "https://acme.slack.com/archives/C1/p1700000240000000?thread_ts=150.0&cid=C1",
        },
      ],
      threads: [
        // Same thread reply at 240.0 (deduplicated across mention + thread queries)
        {
          ts: "240.0",
          user: "U_ALICE",
          text: `<@${SELF}> fix landed`,
          channel: { id: "C1", name: "incidents" },
          permalink: "https://acme.slack.com/archives/C1/p1700000240000000?thread_ts=150.0&cid=C1",
        },
        // Second unread thread reply at 235.0 without a direct mention
        {
          ts: "235.0",
          user: "U_CAROL",
          text: "investigating",
          channel: { id: "C1", name: "incidents" },
          permalink: "https://acme.slack.com/archives/C1/p1700000235000000?thread_ts=150.0&cid=C1",
        },
        // Own reply at 245.0 -> ignored
        {
          ts: "245.0",
          user: SELF,
          text: "thanks",
          channel: { id: "C1", name: "incidents" },
          permalink: "https://acme.slack.com/archives/C1/p1700000245000000?thread_ts=150.0&cid=C1",
        },
      ],
    },
  });

  const res = await handleConversationsUnreads({}, api, resolve, { appMode: true, getIdentity: IDENTITY });
  const body = JSON.parse(res.content[0].text);

  assert.equal(body.total_unread_conversations, 2);
  assert.equal(body.total_mentions, 2, "1 top-level in C2 + 1 thread reply mention in C1 (not double-counted)");

  const c1 = body.conversations.find((c) => c.id === "C1");
  const c2 = body.conversations.find((c) => c.id === "C2");
  assert.equal(c1.unread_count, 2);
  assert.equal(c1.unread_thread_replies, 2);
  assert.equal(c1.mention_count, 1);
  assert.equal(c2.unread_count, 1);
  assert.equal(c2.mention_count, 1);

  assert.ok(body.threads, "unread thread summary is populated");
  assert.equal(body.threads.has_unreads, true);
  assert.equal(body.threads.source, "search.messages");
  assert.equal(body.threads.reply_count, 2);
  assert.equal(body.threads.mention_count, 1);
  assert.deepEqual(body.threads.unread_count_by_channel, { C1: 2 });
  assert.equal(body.threads.items.length, 1);
  assert.equal(body.threads.items[0].thread_ts, "150.0");
  assert.equal(body.threads.items[0].latest_reply_ts, "240.0");
});

test("missing search:read scope degrades gracefully while a dead app token still throws", async () => {
  const convos = [{ id: "D1", kind: "im", user: "U_F", last_read: "1.0", unread_count_display: 2 }];

  const noSearchScope = buildWorkspace(convos, {
    searchError: missingScopeError({ method: "search.messages", needed: "search:read", provided: "im:read" }),
  });
  const okBody = JSON.parse(
    (await handleConversationsUnreads({}, noSearchScope, resolve, { appMode: true, getIdentity: IDENTITY })).content[0].text,
  );
  assert.equal(okBody.total_unread_conversations, 1);
  assert.equal(okBody.sources["search.messages"], "missing_scope");

  const revoked = buildWorkspace(convos, {
    searchError: appTokenRejectedError("token_revoked"),
  });
  await assert.rejects(
    handleConversationsUnreads({}, revoked, resolve, { appMode: true, getIdentity: IDENTITY }),
    (err) => err.code === "app_token_rejected",
  );
});

test("assembleCatchUp in appMode expands older threads with fresh unread replies discovered via search.messages", async () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const since = resolveSince({ profile: { summary_cadence: "on_demand" }, now });
  const oldRootTs = String(since.epoch - 7200);
  const lastReadTs = String(since.epoch - 1800);
  const freshReplyTs = String(since.epoch + 600);

  const api = buildWorkspace(
    [
      {
        id: "C1",
        kind: "public",
        name: "incidents",
        last_read: lastReadTs,
        is_ext_shared: true,
        // No top-level messages since `since.epoch` or `last_read`
        messages: [],
        threads: {
          [oldRootTs]: [
            { ts: oldRootTs, user: SELF, team: "T_HOME", text: "Deploying 5.4.0" },
            { ts: freshReplyTs, user: "U_EXT", team: "T_VENDOR", text: `<@${SELF}> seeing elevated latency` },
          ],
        },
      },
    ],
    {
      searchMatches: {
        mentions: [],
        threads: [
          {
            ts: freshReplyTs,
            user: "U_EXT",
            text: `<@${SELF}> seeing elevated latency`,
            channel: { id: "C1", name: "incidents" },
            permalink: `https://acme.slack.com/archives/C1/p1?thread_ts=${oldRootTs}&cid=C1`,
          },
        ],
      },
    },
  );

  const bundle = await assembleCatchUp({
    profile: { profile_name: "ops", workflow_kind: "incident_room", channels: [], priority_people: [] },
    since,
    now,
    deps: {
      structuredKeys: ["summary"],
      resolveUser: resolve,
      slackAPI: api,
      getWorkspaceIdentity: IDENTITY,
      isConversationExternallyShared: async () => true,
      provenance: "strict",
      appMode: true,
    },
  });

  assert.equal(bundle.conversations.length, 1);
  assert.equal(bundle.conversations[0].id, "C1");
  assert.equal(bundle.conversations[0].messages.length, 1);
  assert.equal(bundle.conversations[0].messages[0].ts, oldRootTs);
  assert.equal(bundle.conversations[0].messages[0].thread.reply_count, 1);
  assert.equal(bundle.conversations[0].messages[0].thread.replies[0].ts, freshReplyTs);
  assert.equal(bundle.conversations[0].messages[0].thread.replies[0].origin, "external");
  assert.equal(bundle.untrusted_content.untrusted_message_count, 1);
});
