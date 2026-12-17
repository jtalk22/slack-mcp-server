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

import { handleGetFullConversation } from "../lib/handlers.js";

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
