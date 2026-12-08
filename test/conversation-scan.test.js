import { test } from "node:test";
import assert from "node:assert/strict";
import { scanConversations, readClientCounts } from "../lib/conversation-scan.js";

test("paging stops with end_of_list when a page has no next cursor", async () => {
  const pages = [
    { channels: [{ id: "C1" }, { id: "C2" }], response_metadata: { next_cursor: "next" } },
    { channels: [{ id: "C3" }], response_metadata: { next_cursor: "" } },
  ];
  let calls = 0;
  const api = async (method, args) => {
    assert.equal(method, "conversations.list");
    assert.equal(args.limit, 200);
    if (calls === 0) assert.equal(args.cursor, undefined);
    if (calls === 1) assert.equal(args.cursor, "next");
    return pages[calls++];
  };
  const result = await scanConversations(api);
  assert.equal(calls, 2);
  assert.deepEqual(result.channels.map((c) => c.id), ["C1", "C2", "C3"]);
  assert.equal(result.pages, 2);
  assert.equal(result.stopped, "end_of_list");
});

test("a non-array counts group yields counts_missing_groups and an empty index", async () => {
  const api = async () => ({ ok: true, channels: { C1: { has_unreads: true } } });
  const { counts, countsById, stage } = await readClientCounts(api);
  assert.equal(stage, "client.counts_missing_groups");
  assert.equal(counts, null);
  assert.equal(countsById.size, 0);
});

test("array groups are indexed by id and reported as ok", async () => {
  const api = async () => ({
    ok: true,
    channels: [{ id: "C1", has_unreads: true }],
    ims: [{ id: "D1", mention_count: 2 }],
  });
  const { counts, countsById, stage } = await readClientCounts(api);
  assert.equal(stage, "ok");
  assert.ok(counts);
  assert.equal(countsById.get("C1").has_unreads, true);
  assert.equal(countsById.get("D1").mention_count, 2);
  assert.equal(countsById.size, 2);
});
