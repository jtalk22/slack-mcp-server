/**
 * slack_get_full_conversation reports `incomplete` and `skipped_threads` when a
 * thread's replies cannot be fetched. Slack is a stub here: the handler takes
 * its API function as a second argument, so nothing touches the network.
 */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { handleGetFullConversation } from "../lib/handlers.js";

const CHANNEL = "C0000AAAA";

const savedProvenance = process.env.SLACK_MCP_PROVENANCE;
afterEach(() => {
  if (savedProvenance === undefined) delete process.env.SLACK_MCP_PROVENANCE;
  else process.env.SLACK_MCP_PROVENANCE = savedProvenance;
});

function parse(result) {
  return JSON.parse(result.content[0].text);
}

// Two threaded messages and one plain one. Replies for BAD_TS fail; GOOD_TS works.
const GOOD_TS = "1712345678.000100";
const BAD_TS = "1712345679.000100";
const PLAIN_TS = "1712345680.000100";

function fakeApi({ failingThreads }) {
  return async (method, params) => {
    if (method === "conversations.history") {
      return {
        messages: [
          { ts: GOOD_TS, text: "good thread", reply_count: 1 },
          { ts: BAD_TS, text: "bad thread", reply_count: 2 },
          { ts: PLAIN_TS, text: "no thread" },
        ],
        has_more: false,
      };
    }
    if (method === "conversations.replies") {
      if (failingThreads.includes(params.ts)) throw new Error("ratelimited");
      return {
        messages: [
          { ts: params.ts, text: "parent" },
          { ts: "1712345681.000100", text: "a reply" },
        ],
      };
    }
    throw new Error(`unexpected Slack method ${method}`);
  };
}

test("a thread whose replies fail marks the export incomplete and counts it", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const out = parse(
    await handleGetFullConversation({ channel_id: CHANNEL }, fakeApi({ failingThreads: [BAD_TS] }))
  );

  assert.equal(out.incomplete, true);
  assert.equal(out.skipped_threads, 1);
  // The message itself is still exported, just without its replies.
  assert.equal(out.total_messages, 3);
  const bad = out.messages.find((m) => m.ts === BAD_TS);
  assert.deepEqual(bad.replies, []);
  const good = out.messages.find((m) => m.ts === GOOD_TS);
  assert.equal(good.replies.length, 1);
});

test("when every thread loads, the export is not marked incomplete", async () => {
  process.env.SLACK_MCP_PROVENANCE = "off";
  const out = parse(
    await handleGetFullConversation({ channel_id: CHANNEL }, fakeApi({ failingThreads: [] }))
  );

  assert.equal(out.incomplete, false);
  assert.equal(out.skipped_threads, undefined);
});
