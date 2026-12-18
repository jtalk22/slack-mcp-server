/**
 * slack_get_full_conversation stops walking at `max_messages`. When Slack still
 * has history behind the cursor at that point, the export must say so: without
 * it a truncated export cannot be told apart from a complete one.
 *
 * Slack is a stub here: the handler takes its API function as a second
 * argument, so nothing touches the network.
 */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";

import { handleGetFullConversation } from "../lib/handlers.js";
import { formatTimestamp } from "../lib/slack-client.js";

const CHANNEL = "C0000AAAA";
const CURSOR = "TEAM-CURSOR-PAGE-2";

const savedProvenance = process.env.SLACK_MCP_PROVENANCE;
afterEach(() => {
  if (savedProvenance === undefined) delete process.env.SLACK_MCP_PROVENANCE;
  else process.env.SLACK_MCP_PROVENANCE = savedProvenance;
});

function parse(result) {
  return JSON.parse(result.content[0].text);
}

/** A channel with `total` messages; Slack reports more history when `more` is set. */
function fakeApi({ total, more }) {
  const messages = Array.from({ length: total }, (_, i) => ({
    ts: `${1712345600 + i}.000100`,
    text: `message ${i}`,
  }));
  return async (method) => {
    if (method === "conversations.history") {
      return more
        ? { messages, has_more: true, response_metadata: { next_cursor: CURSOR } }
        : { messages, has_more: false, response_metadata: {} };
    }
    throw new Error(`unexpected Slack method ${method}`);
  };
}

test("an export cut off at max_messages says it is truncated and keeps the cursor", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const out = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, max_messages: 2, include_threads: false },
      fakeApi({ total: 2, more: true })
    )
  );

  assert.equal(out.total_messages, 2);
  assert.equal(out.truncated, true);
  assert.equal(out.next_cursor, CURSOR);
  // The whole key set, so a later change that drops the cursor fails here.
  assert.deepEqual(Object.keys(out).sort(), [
    "channel",
    "date_range",
    "exported_at",
    "incomplete",
    "messages",
    "next_cursor",
    "total_messages",
    "truncated",
  ]);
});

test("a complete walk carries neither truncated nor next_cursor", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const out = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, max_messages: 10, include_threads: false },
      fakeApi({ total: 2, more: false })
    )
  );

  assert.equal(out.total_messages, 2);
  assert.equal(out.incomplete, false);
  assert.equal("truncated" in out, false);
  assert.equal("next_cursor" in out, false);
});

test("a next_cursor from an earlier export resumes the walk there", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const seen = [];
  const api = async (method, params) => {
    seen.push(params);
    // The resumed page is the last one.
    return { messages: [{ ts: "1712345600.000100", text: "older" }], has_more: false };
  };

  const out = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, cursor: CURSOR, include_threads: false },
      api
    )
  );

  assert.equal(seen[0].cursor, CURSOR, "the first page must start from the cursor");
  assert.equal("truncated" in out, false, "a resumed walk that finished is not truncated");
  assert.equal("next_cursor" in out, false);
});

test("a call without a cursor still starts at the newest page", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const seen = [];
  const api = async (method, params) => {
    seen.push(params);
    return { messages: [{ ts: "1712345600.000100", text: "newest" }], has_more: false };
  };

  await handleGetFullConversation({ channel_id: CHANNEL, include_threads: false }, api);

  assert.equal(seen[0].cursor, undefined, "no cursor is sent when the caller gave none");
});

test("blank cursor is treated as omitted", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const seen = [];
  const api = async (method, params) => {
    seen.push(params);
    return { messages: [{ ts: "1712345600.000100", text: "newest" }], has_more: false };
  };

  await handleGetFullConversation(
    { channel_id: CHANNEL, cursor: "   ", include_threads: false },
    api
  );

  assert.equal(seen[0].cursor, undefined);
});

test("non-positive or invalid max_messages falls back to the positive default instead of falsely reporting truncated", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  for (const badMax of [-5, 0, "abc", true, false, ""]) {
    const seen = [];
    const api = async (method, params) => {
      seen.push(params);
      return { messages: [{ ts: "1712345600.000100", text: "only" }], has_more: false };
    };

    const out = parse(
      await handleGetFullConversation(
        { channel_id: CHANNEL, max_messages: badMax, include_threads: false },
        api
      )
    );

    assert.equal(seen.length, 1, `max_messages=${badMax} must still query Slack`);
    assert.equal(seen[0].limit, 100);
    assert.equal(out.total_messages, 1);
    assert.equal("truncated" in out, false, `max_messages=${badMax} must not report truncated`);
    assert.equal("next_cursor" in out, false);
  }
});

test("walking across truncated exports via next_cursor yields every message once", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  // Slack returns newest-first pages; each export sorts its batch oldest-first.
  const pages = {
    "": {
      messages: [
        { ts: "1712345605.000100", text: "m5" },
        { ts: "1712345604.000100", text: "m4" },
      ],
      has_more: true,
      response_metadata: { next_cursor: "CUR-2" },
    },
    "CUR-2": {
      messages: [
        { ts: "1712345603.000100", text: "m3" },
        { ts: "1712345602.000100", text: "m2" },
      ],
      has_more: true,
      response_metadata: { next_cursor: "CUR-3" },
    },
    "CUR-3": {
      messages: [{ ts: "1712345601.000100", text: "m1" }],
      has_more: false,
      response_metadata: {},
    },
  };
  const api = async (method, params) => {
    if (method !== "conversations.history") throw new Error(`unexpected ${method}`);
    return pages[params.cursor || ""];
  };

  const first = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, max_messages: 2, include_threads: false },
      api
    )
  );
  assert.equal(first.truncated, true);
  assert.equal(first.next_cursor, "CUR-2");
  assert.deepEqual(first.messages.map((m) => m.text), ["m4", "m5"]);

  const rest = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, max_messages: 10, cursor: first.next_cursor, include_threads: false },
      api
    )
  );
  assert.equal("truncated" in rest, false);
  assert.equal("next_cursor" in rest, false);
  assert.deepEqual(rest.messages.map((m) => m.text), ["m1", "m2", "m3"]);
});

test("truncated and incomplete signals coexist independently when a thread fails before the cap", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const api = async (method) => {
    if (method === "conversations.history") {
      return {
        messages: [
          { ts: "1712345602.000100", text: "threaded", reply_count: 2 },
          { ts: "1712345601.000100", text: "plain" },
        ],
        has_more: true,
        response_metadata: { next_cursor: CURSOR },
      };
    }
    if (method === "conversations.replies") {
      throw new Error("ratelimited");
    }
    throw new Error(`unexpected Slack method ${method}`);
  };

  const out = parse(
    await handleGetFullConversation({ channel_id: CHANNEL, max_messages: 2 }, api)
  );

  assert.equal(out.incomplete, true);
  assert.equal(out.skipped_threads, 1);
  assert.equal(out.truncated, true);
  assert.equal(out.next_cursor, CURSOR);
});

test("date_range reflects actual chunk boundaries when truncated or resumed, even when oldest and latest are provided", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const REQ_OLDEST = "1712345000";
  const REQ_LATEST = "1712346000";
  const pages = {
    "": {
      messages: [
        { ts: "1712345605.000100", text: "m5" },
        { ts: "1712345604.000100", text: "m4" },
      ],
      has_more: true,
      response_metadata: { next_cursor: "CUR-MID" },
    },
    "CUR-MID": {
      messages: [
        { ts: "1712345603.000100", text: "m3" },
        { ts: "1712345602.000100", text: "m2" },
      ],
      has_more: true,
      response_metadata: { next_cursor: "CUR-END" },
    },
    "CUR-END": {
      messages: [{ ts: "1712345601.000100", text: "m1" }],
      has_more: false,
      response_metadata: {},
    },
  };
  const api = async (method, params) => {
    if (method !== "conversations.history") throw new Error(`unexpected ${method}`);
    return pages[params.cursor || ""];
  };

  // Chunk 1: truncated (not resumed) -> oldest is actual oldest message in chunk, latest is requested latest
  const c1 = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, oldest: REQ_OLDEST, latest: REQ_LATEST, max_messages: 2, include_threads: false },
      api
    )
  );
  assert.equal(c1.date_range.oldest, formatTimestamp("1712345604.000100"));
  assert.equal(c1.date_range.latest, formatTimestamp(REQ_LATEST));

  // Chunk 2: resumed AND truncated -> both boundaries reflect actual chunk messages
  const c2 = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, oldest: REQ_OLDEST, latest: REQ_LATEST, max_messages: 2, cursor: c1.next_cursor, include_threads: false },
      api
    )
  );
  assert.equal(c2.date_range.oldest, formatTimestamp("1712345602.000100"));
  assert.equal(c2.date_range.latest, formatTimestamp("1712345603.000100"));

  // Chunk 3: resumed and complete -> oldest is requested oldest, latest is actual newest message in resumed chunk
  const c3 = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, oldest: REQ_OLDEST, latest: REQ_LATEST, max_messages: 2, cursor: c2.next_cursor, include_threads: false },
      api
    )
  );
  assert.equal(c3.date_range.oldest, formatTimestamp(REQ_OLDEST));
  assert.equal(c3.date_range.latest, formatTimestamp("1712345601.000100"));
});

test("whitespace-only or non-advancing next_cursor terminates cleanly without reporting truncated", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";

  // 1. Whitespace-only next_cursor with has_more: true
  const blankCursorOut = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, max_messages: 1, include_threads: false },
      async () => ({
        messages: [{ ts: "1712345600.000100", text: "m1" }],
        has_more: true,
        response_metadata: { next_cursor: "   " },
      })
    )
  );
  assert.equal("truncated" in blankCursorOut, false);
  assert.equal("next_cursor" in blankCursorOut, false);

  // 2. Non-advancing next_cursor equal to the incoming cursor
  let calls = 0;
  const stuckOut = parse(
    await handleGetFullConversation(
      { channel_id: CHANNEL, cursor: "STUCK-CUR", max_messages: 10, include_threads: false },
      async () => {
        calls += 1;
        return {
          messages: [{ ts: "1712345600.000100", text: "m1" }],
          has_more: true,
          response_metadata: { next_cursor: "  STUCK-CUR  " },
        };
      }
    )
  );
  assert.equal(calls, 1, "non-advancing cursor must stop immediately rather than loop");
  assert.equal("truncated" in stuckOut, false);
  assert.equal("next_cursor" in stuckOut, false);
});

test("non-root thread_broadcast entries do not trigger conversations.replies or increment skipped_threads", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const replyTsSeen = [];
  const api = async (method, params) => {
    if (method === "conversations.history") {
      return {
        messages: [
          // Root parent message
          { ts: "1712345600.000100", thread_ts: "1712345600.000100", text: "root", reply_count: 1 },
          // Non-root thread_broadcast message appearing in channel history
          { ts: "1712345605.000200", thread_ts: "1712345600.000100", subtype: "thread_broadcast", text: "broadcast reply", reply_count: 1 },
        ],
        has_more: false,
      };
    }
    if (method === "conversations.replies") {
      replyTsSeen.push(params.ts);
      if (params.ts !== "1712345600.000100") throw new Error("thread_not_found");
      return {
        messages: [
          { ts: "1712345600.000100", text: "root" },
          { ts: "1712345605.000200", text: "broadcast reply" },
        ],
      };
    }
    throw new Error(`unexpected ${method}`);
  };

  const out = parse(await handleGetFullConversation({ channel_id: CHANNEL, include_threads: true }, api));
  assert.deepEqual(replyTsSeen, ["1712345600.000100"]);
  assert.equal(out.incomplete, false);
  assert.equal(out.skipped_threads, undefined);
});

test("output_file writes atomically inside sandboxed HOME/USERPROFILE with restricted POSIX permissions", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const sandboxHome = mkdtempSync(join(tmpdir(), "slack-mcp-export-home-"));
  const origHome = process.env.HOME;
  const origUserProfile = process.env.USERPROFILE;
  process.env.HOME = sandboxHome;
  process.env.USERPROFILE = sandboxHome;

  try {
    const out = parse(
      await handleGetFullConversation(
        {
          channel_id: CHANNEL,
          include_threads: false,
          output_file: "../traversal/chunk-1.json",
        },
        fakeApi({ total: 2, more: false })
      )
    );

    const expectedPath = join(sandboxHome, ".slack-mcp-exports", "chunk-1.json");
    assert.equal(out.saved_to, expectedPath);
    const diskPayload = JSON.parse(readFileSync(expectedPath, "utf8"));
    assert.equal(diskPayload.channel, CHANNEL);
    assert.equal(diskPayload.total_messages, 2);
    if (platform() === "darwin" || platform() === "linux") {
      assert.equal(statSync(expectedPath).mode & 0o777, 0o600);
    }

    // Dot-only filenames ("." / "...") fall back safely to export.json instead of targeting exportDir (EISDIR)
    for (const dotName of [".", "...", "./."]) {
      const dotOut = parse(
        await handleGetFullConversation(
          { channel_id: CHANNEL, include_threads: false, output_file: dotName },
          fakeApi({ total: 1, more: false })
        )
      );
      assert.equal(dotOut.saved_to, join(sandboxHome, ".slack-mcp-exports", "export.json"));
    }

    // Whitespace-only or non-string output_file values are ignored rather than crashing or creating blank filenames
    for (const ignored of ["   ", ["a.json", "b.json"], 123]) {
      const noSaveOut = parse(
        await handleGetFullConversation(
          { channel_id: CHANNEL, include_threads: false, output_file: ignored },
          fakeApi({ total: 1, more: false })
        )
      );
      assert.equal("saved_to" in noSaveOut, false);
    }
  } finally {
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (origUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = origUserProfile;
    rmSync(sandboxHome, { recursive: true, force: true });
  }
});

test("handleGetFullConversation paginates multi-page conversations.replies without duplicating the repeated parent", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const ROOT_TS = "1712345600.000100";
  const parent = { ts: ROOT_TS, thread_ts: ROOT_TS, text: "thread root", reply_count: 120 };
  const allReplies = Array.from({ length: 120 }, (_, i) => ({
    ts: `1712345601.${String(i + 1).padStart(6, "0")}`,
    thread_ts: ROOT_TS,
    text: `reply-${i + 1}`,
  }));

  const replyCursorsSeen = [];
  const api = async (method, params) => {
    if (method === "conversations.history") {
      return { messages: [parent], has_more: false };
    }
    if (method === "conversations.replies") {
      replyCursorsSeen.push(params.cursor);
      const start = params.cursor === "R-PAGE-2" ? 50 : params.cursor === "R-PAGE-3" ? 100 : 0;
      const slice = allReplies.slice(start, start + 50);
      const next = start === 0 ? "R-PAGE-2" : start === 50 ? "R-PAGE-3" : "";
      return {
        // Slack repeats the parent at index 0 of every conversations.replies page.
        messages: [parent, ...slice],
        has_more: Boolean(next),
        response_metadata: { next_cursor: next },
      };
    }
    throw new Error(`unexpected ${method}`);
  };

  const out = parse(await handleGetFullConversation({ channel_id: CHANNEL }, api));
  assert.deepEqual(replyCursorsSeen, [undefined, "R-PAGE-2", "R-PAGE-3"]);
  assert.equal(out.incomplete, false);
  assert.equal(out.skipped_threads, undefined);
  assert.equal(out.messages.length, 1);
  assert.equal(out.messages[0].replies.length, 120);
  assert.equal(out.messages[0].replies[0].text, "reply-1");
  assert.equal(out.messages[0].replies[119].text, "reply-120");
  assert.equal(out.messages[0].replies.some((r) => r.ts === ROOT_TS), false);
});

test("mid-thread conversations.replies failure on a later page marks incomplete and counts skipped_threads while keeping fetched replies", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const ROOT_TS = "1712345600.000100";
  const parent = { ts: ROOT_TS, thread_ts: ROOT_TS, text: "long thread", reply_count: 150 };

  const api = async (method, params) => {
    if (method === "conversations.history") {
      return { messages: [parent], has_more: false };
    }
    if (method === "conversations.replies") {
      if (!params.cursor) {
        return {
          messages: [
            parent,
            { ts: "1712345601.000001", thread_ts: ROOT_TS, text: "page-1-reply" },
          ],
          has_more: true,
          response_metadata: { next_cursor: "R-FAIL" },
        };
      }
      throw new Error("ratelimited");
    }
    throw new Error(`unexpected ${method}`);
  };

  const out = parse(await handleGetFullConversation({ channel_id: CHANNEL }, api));
  assert.equal(out.incomplete, true);
  assert.equal(out.skipped_threads, 1);
  assert.deepEqual(out.messages[0].replies.map((r) => r.text), ["page-1-reply"]);
});
