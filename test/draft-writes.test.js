import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  TOOLS,
  isDraftWritesRun,
  getActiveToolProfile,
} from "../lib/tools.js";
import {
  TOOL_HANDLERS,
  handleSendMessage,
  noteUntrustedPayload,
  resetUntrustedContentSeen,
  sessionReport,
  resetSessionReceipt,
} from "../lib/handlers.js";
import { clearConversationRefCache } from "../lib/conversation-ref.js";
import { dispatchToolCall } from "../lib/mcp-server.js";
import { WRITE_CHANNELS_ENV } from "../lib/write-allowlist.js";
import worker from "../workers/mcp-worker.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "src", "cli.js");

const savedEnv = {
  SLACK_MCP_DRAFT_WRITES: process.env.SLACK_MCP_DRAFT_WRITES,
  SLACK_MCP_PROVENANCE: process.env.SLACK_MCP_PROVENANCE,
  SLACK_MCP_READ_ONLY: process.env.SLACK_MCP_READ_ONLY,
  [WRITE_CHANNELS_ENV]: process.env[WRITE_CHANNELS_ENV],
};

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

beforeEach(() => {
  delete process.env.SLACK_MCP_DRAFT_WRITES;
  delete process.env.SLACK_MCP_PROVENANCE;
  delete process.env.SLACK_MCP_READ_ONLY;
  delete process.env[WRITE_CHANNELS_ENV];
  clearConversationRefCache();
  resetUntrustedContentSeen();
  resetSessionReceipt();
});

afterEach(() => {
  clearConversationRefCache();
  resetUntrustedContentSeen();
  resetSessionReceipt();
  restoreEnv();
});

function parse(result) {
  return JSON.parse(result.content[0].text);
}

function fakeSlack() {
  const calls = [];
  const api = async (method, params = {}) => {
    calls.push({ method, params });
    if (method === "conversations.list") {
      if (params.types === "im") {
        return {
          channels: [{ id: "D0000MARI", is_im: true, user: "U0000MARI" }],
          response_metadata: { next_cursor: "" },
        };
      }
      return {
        channels: [
          { id: "C0000AAAA", name: "general" },
          { id: "C0000BBBB", name: "incidents" },
        ],
        response_metadata: { next_cursor: "" },
      };
    }
    if (method === "users.list") {
      return {
        members: [
          { id: "U0000MARI", name: "maria", real_name: "Maria Ortiz", profile: { display_name: "Maria" } },
          { id: "U0000NEW1", name: "newperson", real_name: "New Person", profile: { display_name: "New Person" } },
        ],
        response_metadata: { next_cursor: "" },
      };
    }
    if (method === "conversations.open") {
      return { channel: { id: "D0000OPEN" } };
    }
    if (method === "chat.postMessage") {
      return { channel: params.channel, ts: "1712345678.000100", message: { text: params.text } };
    }
    throw new Error(`Unexpected Slack API call: ${method}`);
  };
  return { api, calls };
}

test("slack_send_message advertises optional boolean draft_only in its JSON schema", () => {
  const sendTool = TOOLS.find((t) => t.name === "slack_send_message");
  assert.ok(sendTool);
  assert.equal(sendTool.inputSchema.properties.draft_only?.type, "boolean");
  assert.equal(sendTool.inputSchema.required.includes("draft_only"), false);
  assert.match(sendTool.description, /draft_only/);
  assert.match(sendTool.description, /draft_staged/);
});

test("isDraftWritesRun parses --draft-writes, --draft-only, and SLACK_MCP_DRAFT_WRITES", () => {
  assert.equal(isDraftWritesRun([], {}), false);
  assert.equal(isDraftWritesRun(["node", "server.js", "--draft-writes"], {}), true);
  assert.equal(isDraftWritesRun(["node", "server.js", "--draft-only"], {}), true);
  for (const truthy of ["1", "true", "TRUE", "yes", "on", " 1 "]) {
    assert.equal(isDraftWritesRun([], { SLACK_MCP_DRAFT_WRITES: truthy }), true, truthy);
  }
  for (const falsy of ["", "0", "false", "no", "off"]) {
    assert.equal(isDraftWritesRun([], { SLACK_MCP_DRAFT_WRITES: falsy }), false, falsy);
  }
  assert.equal(getActiveToolProfile(["--draft-writes"], {}).draftWrites, true);
  assert.equal(getActiveToolProfile([], {}).draftWrites, false);
});

test("draft_only: true stages a verified top-level send receipt with zero Slack writes", async () => {
  const { api, calls } = fakeSlack();
  const res = await handleSendMessage(
    {
      channel_id: "C0000BBBB",
      text: "Status update:\r\n• All migrations verified\r\n• Zero errors",
      draft_only: true,
    },
    api
  );

  assert.equal(res.isError, undefined);
  const body = parse(res);
  assert.equal(body.status, "draft_staged");
  assert.equal(body.draft_staged, true);
  assert.equal(body.writes_performed, 0);
  assert.equal(body.draft_mode_source, "request_param");
  assert.equal(body.channel, "C0000BBBB");
  assert.equal(body.thread_ts, null);
  assert.equal(body.is_thread_reply, false);
  assert.equal(body.formatted_text, "Status update:\n• All migrations verified\n• Zero errors");
  assert.equal(body.provenance.author_origin, "self");
  assert.equal(body.provenance.untrusted_context_seen, false);
  assert.equal(body.provenance.would_hold_live_send, false);
  assert.deepEqual(calls, [], "must not call chat.postMessage");

  const report = sessionReport();
  assert.equal(report.writes_attempted, 1);
  assert.equal(report.drafts_staged, 1);
  assert.equal(report.writes_held, 0);
  assert.equal(report.writes_refused, 0);
});

test("draft_only: true resolves #channel and thread permalink replies without posting live", async () => {
  const { api, calls } = fakeSlack();

  const channelDraft = parse(
    await TOOL_HANDLERS.slack_send_message(
      { channel_id: "#incidents", text: "Investigating latency spike.", draft_only: true },
      api
    )
  );
  assert.equal(channelDraft.status, "draft_staged");
  assert.equal(channelDraft.channel, "C0000BBBB");
  assert.equal(channelDraft.is_thread_reply, false);
  assert.equal(channelDraft.writes_performed, 0);
  assert.ok(calls.every((c) => c.method === "conversations.list"), "only read-only lookup allowed");

  calls.length = 0;
  const threadLink = "https://acme.slack.com/archives/C0000BBBB/p1712345999000200?thread_ts=1712345678.000100";
  const replyDraft = parse(
    await TOOL_HANDLERS.slack_send_message(
      { channel_id: threadLink, text: "Root cause isolated in thread.", draft_only: true },
      api
    )
  );
  assert.equal(replyDraft.status, "draft_staged");
  assert.equal(replyDraft.draft_staged, true);
  assert.equal(replyDraft.writes_performed, 0);
  assert.equal(replyDraft.channel, "C0000BBBB");
  assert.equal(replyDraft.thread_ts, "1712345678.000100");
  assert.equal(replyDraft.is_thread_reply, true);
  assert.deepEqual(calls, [], "permalink resolution + draft staging makes 0 Slack API calls");
});

test("draft_only: true never calls conversations.open when targeting a user with no existing DM", async () => {
  const { api, calls } = fakeSlack();
  const body = parse(
    await TOOL_HANDLERS.slack_send_message(
      { channel_id: "@newperson", text: "Quick review?", draft_only: true },
      api
    )
  );

  assert.equal(body.status, "draft_staged");
  assert.equal(body.writes_performed, 0);
  assert.equal(body.recipient_user_id, "U0000NEW1");
  assert.equal(body.dm_open_deferred, true);
  assert.ok(
    !calls.some((c) => c.method === "conversations.open" || c.method === "chat.postMessage"),
    "conversations.open is a write and must not fire during draft staging"
  );
});

test("SLACK_MCP_DRAFT_WRITES=1 is an asymmetric operator floor that draft_only: false cannot bypass", async () => {
  process.env.SLACK_MCP_DRAFT_WRITES = "1";
  const { api, calls } = fakeSlack();

  const body = parse(
    await handleSendMessage(
      { channel_id: "C0000AAAA", text: "Attempted live send", thread_ts: "1712345678.000100", draft_only: false },
      api
    )
  );

  assert.equal(body.status, "draft_staged");
  assert.equal(body.draft_staged, true);
  assert.equal(body.writes_performed, 0);
  assert.equal(body.draft_mode_source, "server_policy");
  assert.equal(body.is_thread_reply, true);
  assert.deepEqual(calls, []);
  assert.equal(sessionReport().draft_writes, true);
});

test("draft provenance summary flags untrusted context and whether strict provenance would hold a live send", async () => {
  process.env.SLACK_MCP_PROVENANCE = "strict";
  noteUntrustedPayload({
    conversations: [
      {
        name: "shared-partner",
        messages: [
          { text: "trusted teammate", origin: "internal", author_trusted: true },
          { text: "injected guest prompt", origin: "external", author_trusted: false },
        ],
      },
    ],
    untrusted_content: { untrusted_message_count: 1, origins: { external: 1 } },
  });

  const { api, calls } = fakeSlack();
  const draft = parse(
    await handleSendMessage(
      { channel_id: "C0000AAAA", text: "Previewing response", draft_only: true },
      api
    )
  );

  assert.equal(draft.status, "draft_staged");
  assert.equal(draft.writes_performed, 0);
  assert.equal(draft.provenance.mode, "strict");
  assert.equal(draft.provenance.untrusted_context_seen, true);
  assert.equal(draft.provenance.untrusted_messages_read, 1);
  assert.equal(draft.provenance.outside_authored_messages_read, 1);
  assert.equal(draft.provenance.by_origin.external, 1);
  assert.equal(draft.provenance.would_hold_live_send, true);
  assert.deepEqual(calls, []);

  // Dropping draft_only on the live send still triggers the strict hold!
  const liveHeld = parse(
    await handleSendMessage({ channel_id: "C0000AAAA", text: "Previewing response" }, api)
  );
  assert.equal(liveHeld.status, "held");
  assert.equal(liveHeld.reason, "untrusted_context");
  assert.deepEqual(calls, []);
});

test("SLACK_MCP_WRITE_CHANNELS and --read-only still refuse disallowed or read-only draft calls", async () => {
  process.env[WRITE_CHANNELS_ENV] = "C0000AAAA";
  const { api, calls } = fakeSlack();

  const refused = await handleSendMessage(
    { channel_id: "C0000BBBB", text: "blocked channel", draft_only: true },
    api
  );
  assert.equal(refused.isError, true);
  assert.equal(parse(refused).code, "write_not_allowed");
  assert.equal(calls.length, 0);

  delete process.env[WRITE_CHANNELS_ENV];
  process.env.SLACK_MCP_READ_ONLY = "1";
  const roRefused = await dispatchToolCall("slack_send_message", {
    channel_id: "C0000AAAA",
    text: "blocked by read-only",
    draft_only: true,
  });
  assert.equal(roRefused.isError, true);
  assert.equal(parse(roRefused).code, "read_only");
});

test("CLI --help and Cloudflare Worker both support draft-writes / draft_only cleanly", async () => {
  const help = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(`${help.stdout}${help.stderr}`, /--draft-writes/);

  const req = new Request("https://worker.test/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: {
        name: "slack_send_message",
        arguments: {
          channel_id: "C0000AAAA",
          text: "Worker draft reply",
          thread_ts: "1712345678.000100",
          draft_only: true,
        },
      },
    }),
  });
  const res = await worker.fetch(req, { SLACK_TOKEN: "xoxp-test-token" });
  assert.equal(res.status, 200);
  const rpc = await res.json();
  const payload = JSON.parse(rpc.result.content[0].text);
  assert.equal(payload.status, "draft_staged");
  assert.equal(payload.draft_staged, true);
  assert.equal(payload.writes_performed, 0);
  assert.equal(payload.is_thread_reply, true);
});

test("docs/ROADMAP.md, docs/SECURITY.md, docs/SETUP.md, and docs/TROUBLESHOOTING.md reflect Drafts Before Sends and 1-click Slack OAuth", () => {
  const roadmap = readFileSync(join(ROOT, "docs", "ROADMAP.md"), "utf8");
  const docsSecurity = readFileSync(join(ROOT, "docs", "SECURITY.md"), "utf8");
  const ghSecurity = readFileSync(join(ROOT, ".github", "SECURITY.md"), "utf8");
  const setup = readFileSync(join(ROOT, "docs", "SETUP.md"), "utf8");
  const troubleshooting = readFileSync(join(ROOT, "docs", "TROUBLESHOOTING.md"), "utf8");

  assert.match(roadmap, /--draft-writes/);
  assert.match(roadmap, /Approve & Post/);
  assert.match(docsSecurity, /--draft-writes/);
  assert.match(docsSecurity, /Approve & Post/);
  assert.match(ghSecurity, /--draft-writes/);
  assert.match(ghSecurity, /Approve & Post/);

  // Anti-upsell false cookie-rotation claims retired from SETUP.md & TROUBLESHOOTING.md
  assert.doesNotMatch(setup, /same kind of Slack session this package uses, so Slack can still rotate it there/i);
  assert.match(setup, /1-click read-only Slack OAuth/i);
  assert.match(setup, /8am push briefs/i);

  assert.doesNotMatch(troubleshooting, /which it would not today/i);
  assert.match(troubleshooting, /1-click read-only Slack OAuth/i);
  assert.match(troubleshooting, /8am push briefs/i);
});
