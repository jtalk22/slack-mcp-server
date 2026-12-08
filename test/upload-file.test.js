/**
 * Guarded local file upload (slack_upload_file, GitHub issue #327).
 *
 * Verifies:
 *   1. Profile & safety metadata (destructive write-path tool, 20 MB limit stated,
 *      excluded from read and essentials profiles).
 *   2. Write guards in dispatch order: --read-only, SLACK_MCP_WRITE_CHANNELS,
 *      and strict provenance hold after untrusted external content.
 *   3. Local file checks (missing, directory, 0-byte, > 20 MB) before any Slack call.
 *   4. Host check on upload_url via assertSlackUrl before any local bytes leave
 *      the machine, and no Authorization/Cookie leak on the raw byte transfer.
 *   5. Full external-upload flow (files.getUploadURLExternal -> byte POST ->
 *      files.completeUploadExternal), including DM resolution and message-link
 *      thread addressing.
 *   6. Partial-upload recovery: automatic one-shot completion retry on transient
 *      error, structured partial_upload_incomplete error when finalization still
 *      fails, and zero-reupload resumption via complete_file_id.
 */

import { test, afterEach, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  TOOL_HANDLERS,
  UPLOAD_MAX_BYTES,
  addressed,
  handleUploadFile,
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
import { TOOL_SCOPES, WRITE_SCOPES } from "../lib/slack-app.js";

const CHANNEL = "C0123UPLOAD";
const OTHER_CHANNEL = "C0999OTHER";
const USER_ID = "U0123PERSON";
const DM_ID = "D0123OPENED";
const FILE_ID = "F0123ABCDEF";
const UPLOAD_URL = "https://files.slack.com/upload/v1/ticket-abc-123";

const ENV_KEYS = [WRITE_CHANNELS_ENV, "SLACK_MCP_READ_ONLY", "SLACK_MCP_PROVENANCE"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

let scratchDir;
let sampleFile;
let emptyFile;
let oversizedFile;
let subDir;

before(() => {
  scratchDir = mkdtempSync(join(tmpdir(), "slack-mcp-upload-test-"));
  sampleFile = join(scratchDir, "report.txt");
  writeFileSync(sampleFile, "Quarterly incident summary\nLine two\n", "utf8");

  emptyFile = join(scratchDir, "empty.txt");
  writeFileSync(emptyFile, "", "utf8");

  oversizedFile = join(scratchDir, "oversized.bin");
  writeFileSync(oversizedFile, "x", "utf8");
  truncateSync(oversizedFile, UPLOAD_MAX_BYTES + 1);

  subDir = join(scratchDir, "nested-dir");
  mkdirSync(subDir);
});

after(() => {
  if (scratchDir) rmSync(scratchDir, { recursive: true, force: true });
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  resetSessionReceipt();
  resetUntrustedContentSeen();
});

const payload = (result) => JSON.parse(result.content[0].text);

function fakeUploadRig({
  uploadUrl = UPLOAD_URL,
  fileId = FILE_ID,
  transferStatus = 200,
  transferThrows = null,
  completeFailures = 0,
  completeError = () => new Error("internal_error"),
} = {}) {
  const apiCalls = [];
  const fetchCalls = [];
  let remainingCompleteFailures = completeFailures;

  const api = async (method, params) => {
    apiCalls.push({ method, params });
    if (method === "conversations.open") {
      return { ok: true, channel: { id: DM_ID } };
    }
    if (method === "files.getUploadURLExternal") {
      return { ok: true, upload_url: uploadUrl, file_id: fileId };
    }
    if (method === "files.completeUploadExternal") {
      if (remainingCompleteFailures > 0) {
        remainingCompleteFailures -= 1;
        throw completeError();
      }
      const first = params.files?.[0] || {};
      return {
        ok: true,
        files: [
          {
            id: first.id || fileId,
            name: "report.txt",
            title: first.title || "report.txt",
            size: 36,
            permalink: `https://revasser.slack.com/files/U01/${first.id || fileId}/report.txt`,
          },
        ],
      };
    }
    throw new Error(`Unexpected Slack method: ${method}`);
  };

  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    if (transferThrows) throw transferThrows;
    return {
      ok: transferStatus >= 200 && transferStatus < 300,
      status: transferStatus,
      text: async () => "OK - 36",
      body: { cancel: async () => {} },
    };
  };

  return { api, fetchImpl, apiCalls, fetchCalls };
}

// ---- 1. Profile, annotations, and scopes ----

test("slack_upload_file is a destructive write-path tool with stated 20 MB limit and OAuth scopes", () => {
  const tool = TOOLS.find((t) => t.name === "slack_upload_file");
  assert.ok(tool, "slack_upload_file exists in TOOLS");
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.match(tool.description, /20 MB/, "description states the 20 MB size limit");
  assert.ok(WRITE_PATH_TOOLS.includes("slack_upload_file"));
  assert.ok(isWritePathTool("slack_upload_file"));
  assert.ok(!READ_TOOLS.includes("slack_upload_file"));
  assert.ok(!ESSENTIALS_TOOLS.includes("slack_upload_file"));
  assert.equal(typeof TOOL_HANDLERS.slack_upload_file, "function");
  assert.deepEqual(tool.inputSchema.required, ["channel_id"]);
  assert.ok(tool.inputSchema.properties.file_path);
  assert.ok(tool.inputSchema.properties.complete_file_id);
  assert.ok(WRITE_SCOPES.includes("files:write"));
  assert.deepEqual(TOOL_SCOPES.slack_upload_file, ["files:write", "im:write"]);
});

// ---- 2. Write guards ----

test("--read-only withholds slack_upload_file from tools/list and refuses direct dispatch", async () => {
  const profile = getActiveToolProfile(["node", "server.js", "--read-only"], {});
  assert.ok(!profile.tools.some((t) => t.name === "slack_upload_file"));

  process.env.SLACK_MCP_READ_ONLY = "1";
  const res = await dispatchToolCall("slack_upload_file", {
    channel_id: CHANNEL,
    file_path: sampleFile,
  });
  assert.equal(res.isError, true);
  assert.equal(payload(res).code, "read_only");
  assert.equal(sessionReport().writes_attempted, 0);
});

test("SLACK_MCP_WRITE_CHANNELS refuses an unlisted target before reading file_path or calling Slack", async () => {
  process.env[WRITE_CHANNELS_ENV] = CHANNEL;
  const rig = fakeUploadRig();

  const res = await handleUploadFile(
    { channel_id: OTHER_CHANNEL, file_path: join(scratchDir, "does-not-exist.txt") },
    rig.api,
    { fetchImpl: rig.fetchImpl }
  );
  assert.equal(res.isError, true);
  assert.equal(payload(res).code, "write_not_allowed");
  assert.equal(rig.apiCalls.length, 0);
  assert.equal(rig.fetchCalls.length, 0);
  assert.equal(sessionReport().writes_attempted, 1);
  assert.equal(sessionReport().writes_refused, 1);
});

test("strict provenance holds slack_upload_file after untrusted content until confirmed", async () => {
  process.env.SLACK_MCP_PROVENANCE = "strict";
  noteUntrustedPayload({
    untrusted_content: { count: 1, origins: { external: 1 } },
    messages: [{ origin: "external", author_trusted: false }],
  });

  const rig = fakeUploadRig();
  const held = await handleUploadFile(
    { channel_id: CHANNEL, file_path: sampleFile, initial_comment: "Attached" },
    rig.api,
    { fetchImpl: rig.fetchImpl }
  );
  const heldBody = payload(held);
  assert.equal(heldBody.status, "held");
  assert.equal(rig.apiCalls.length, 0);
  assert.equal(rig.fetchCalls.length, 0);
  assert.equal(sessionReport().writes_held, 1);

  const released = await handleUploadFile(
    {
      channel_id: CHANNEL,
      file_path: sampleFile,
      initial_comment: "Attached",
      confirm_untrusted_context: true,
    },
    rig.api,
    { fetchImpl: rig.fetchImpl }
  );
  assert.equal(released.isError, undefined);
  assert.equal(payload(released).status, "uploaded");
  assert.equal(rig.apiCalls.length, 2);
  assert.equal(rig.fetchCalls.length, 1);
});

// ---- 3. Local file & argument validation ----

test("validates conversation_required, missing_file_path, invalid_file_id, file_not_found, directory, empty, and >20 MB", async () => {
  const rig = fakeUploadRig();

  const badChannel = await handleUploadFile({ channel_id: "not-a-channel", file_path: sampleFile }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(badChannel.isError, true);
  assert.equal(payload(badChannel).code, "conversation_required");

  const missingPath = await handleUploadFile({ channel_id: CHANNEL }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(missingPath.isError, true);
  assert.equal(payload(missingPath).code, "missing_file_path");

  const badFileId = await handleUploadFile({ channel_id: CHANNEL, complete_file_id: "not-an-id" }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(badFileId.isError, true);
  assert.equal(payload(badFileId).code, "invalid_file_id");

  const missingFile = await handleUploadFile({ channel_id: CHANNEL, file_path: join(scratchDir, "missing.pdf") }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(missingFile.isError, true);
  assert.equal(payload(missingFile).code, "file_not_found");

  const dirRes = await handleUploadFile({ channel_id: CHANNEL, file_path: subDir }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(dirRes.isError, true);
  assert.equal(payload(dirRes).code, "not_a_regular_file");

  const emptyRes = await handleUploadFile({ channel_id: CHANNEL, file_path: emptyFile }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(emptyRes.isError, true);
  assert.equal(payload(emptyRes).code, "file_empty");

  const hugeRes = await handleUploadFile({ channel_id: CHANNEL, file_path: oversizedFile }, rig.api, { fetchImpl: rig.fetchImpl });
  assert.equal(hugeRes.isError, true);
  const hugeBody = payload(hugeRes);
  assert.equal(hugeBody.code, "file_too_large");
  assert.equal(hugeBody.max_bytes, UPLOAD_MAX_BYTES);
  assert.equal(hugeBody.size_bytes, UPLOAD_MAX_BYTES + 1);

  assert.equal(rig.apiCalls.length, 0, "no Slack API call was made for any invalid local input");
  assert.equal(rig.fetchCalls.length, 0, "no upload byte transfer was attempted");
});

// ---- 4. Upload URL host safety & transfer failures ----

test("refuses non-Slack or non-HTTPS upload_url before sending any local file bytes", async () => {
  for (const untrusted of [
    "https://evil.example.com/upload/v1/abc",
    "http://files.slack.com/upload/v1/abc",
    "https://files.slack.com.evil.example/upload/v1/abc",
    "https://user:pass@files.slack.com/upload/v1/abc",
  ]) {
    const rig = fakeUploadRig({ uploadUrl: untrusted });
    const res = await handleUploadFile(
      { channel_id: CHANNEL, file_path: sampleFile },
      rig.api,
      { fetchImpl: rig.fetchImpl }
    );
    assert.equal(res.isError, true, untrusted);
    const body = payload(res);
    assert.equal(body.code, "upload_url_refused", untrusted);
    assert.equal(body.shared, false, untrusted);
    assert.equal(rig.fetchCalls.length, 0, `zero bytes sent to ${untrusted}`);
    assert.deepEqual(rig.apiCalls.map((c) => c.method), ["files.getUploadURLExternal"]);
  }
});

test("reports upload_transfer_failed on HTTP 500 or network error without calling completeUploadExternal", async () => {
  const httpFailRig = fakeUploadRig({ transferStatus: 503 });
  const httpRes = await handleUploadFile(
    { channel_id: CHANNEL, file_path: sampleFile },
    httpFailRig.api,
    { fetchImpl: httpFailRig.fetchImpl }
  );
  assert.equal(httpRes.isError, true);
  assert.equal(payload(httpRes).code, "upload_transfer_failed");
  assert.equal(payload(httpRes).http_status, 503);
  assert.equal(payload(httpRes).shared, false);
  assert.deepEqual(httpFailRig.apiCalls.map((c) => c.method), ["files.getUploadURLExternal"]);

  const netFailRig = fakeUploadRig({ transferThrows: new Error("ECONNRESET") });
  const netRes = await handleUploadFile(
    { channel_id: CHANNEL, file_path: sampleFile },
    netFailRig.api,
    { fetchImpl: netFailRig.fetchImpl }
  );
  assert.equal(netRes.isError, true);
  assert.equal(payload(netRes).code, "upload_transfer_failed");
  assert.match(payload(netRes).message, /ECONNRESET/);
  assert.deepEqual(netFailRig.apiCalls.map((c) => c.method), ["files.getUploadURLExternal"]);
});

// ---- 5. Happy path: external upload, DM user resolution, and message-link thread addressing ----

test("uploads file bytes via getUploadURLExternal -> raw POST (no auth leak) -> completeUploadExternal", async () => {
  const rig = fakeUploadRig();
  const res = await handleUploadFile(
    {
      channel_id: CHANNEL,
      file_path: sampleFile,
      title: "Q4 Incident Summary",
      initial_comment: "Here is the summary.",
      thread_ts: "1712345678.000100",
      alt_text: "Text summary",
    },
    rig.api,
    { fetchImpl: rig.fetchImpl }
  );

  assert.equal(res.isError, undefined);
  const body = payload(res);
  assert.equal(body.status, "uploaded");
  assert.equal(body.resumed, false);
  assert.equal(body.file_id, FILE_ID);
  assert.equal(body.channel, CHANNEL);
  assert.equal(body.thread_ts, "1712345678.000100");
  assert.equal(body.size_bytes, 36);
  assert.match(body.permalink, /^https:\/\/revasser\.slack\.com\/files\//);

  assert.deepEqual(rig.apiCalls.map((c) => c.method), [
    "files.getUploadURLExternal",
    "files.completeUploadExternal",
  ]);
  assert.deepEqual(rig.apiCalls[0].params, {
    filename: "report.txt",
    length: 36,
    alt_txt: "Text summary",
  });
  assert.deepEqual(rig.apiCalls[1].params, {
    files: [{ id: FILE_ID, title: "Q4 Incident Summary" }],
    channel_id: CHANNEL,
    thread_ts: "1712345678.000100",
    initial_comment: "Here is the summary.",
  });

  assert.equal(rig.fetchCalls.length, 1);
  assert.equal(rig.fetchCalls[0].url, UPLOAD_URL);
  assert.equal(rig.fetchCalls[0].init.method, "POST");
  assert.equal("Authorization" in rig.fetchCalls[0].init.headers, false, "no bearer token sent to upload URL");
  assert.equal("Cookie" in rig.fetchCalls[0].init.headers, false, "no session cookie sent to upload URL");
  assert.equal(Buffer.isBuffer(rig.fetchCalls[0].init.body), true);
  assert.equal(rig.fetchCalls[0].init.body.length, 36);
});

test("resolves a Slack user ID to a DM channel and extracts parent thread_ts from a message link", async () => {
  const dmRig = fakeUploadRig();
  const dmRes = await handleUploadFile(
    { channel_id: USER_ID, file_path: sampleFile },
    dmRig.api,
    { fetchImpl: dmRig.fetchImpl }
  );
  assert.equal(payload(dmRes).status, "uploaded");
  assert.equal(payload(dmRes).channel, DM_ID);
  assert.deepEqual(dmRig.apiCalls.map((c) => c.method), [
    "conversations.open",
    "files.getUploadURLExternal",
    "files.completeUploadExternal",
  ]);

  const linkRig = fakeUploadRig();
  const wrapped = addressed(
    (a) => handleUploadFile(a, linkRig.api, { fetchImpl: linkRig.fetchImpl }),
    { fill: "thread_ts", prefer: "thread", openDm: true },
    linkRig.api
  );
  const linkRes = await wrapped({
    channel_id: `https://revasser.slack.com/archives/${CHANNEL}/p1712345678000200?thread_ts=1712345600.000050&cid=${CHANNEL}`,
    file_path: sampleFile,
  });
  const linkBody = payload(linkRes);
  assert.equal(linkBody.status, "uploaded");
  assert.equal(linkBody.channel, CHANNEL);
  assert.equal(linkBody.thread_ts, "1712345600.000050");
});

// ---- 6. Partial-upload recovery (#327) ----

test("transient completeUploadExternal failure automatically retries once without re-uploading bytes", async () => {
  const rig = fakeUploadRig({ completeFailures: 1 });
  const res = await handleUploadFile(
    { channel_id: CHANNEL, file_path: sampleFile },
    rig.api,
    { fetchImpl: rig.fetchImpl }
  );

  assert.equal(res.isError, undefined);
  assert.equal(payload(res).status, "uploaded");
  assert.equal(rig.fetchCalls.length, 1, "file bytes uploaded only once");
  assert.deepEqual(rig.apiCalls.map((c) => c.method), [
    "files.getUploadURLExternal",
    "files.completeUploadExternal",
    "files.completeUploadExternal",
  ]);
});

test("persistent completeUploadExternal failure returns partial_upload_incomplete, and complete_file_id finalizes without re-uploading", async () => {
  const failingRig = fakeUploadRig({ completeFailures: 2 });
  const partialRes = await handleUploadFile(
    { channel_id: CHANNEL, file_path: sampleFile, title: "Draft Deck" },
    failingRig.api,
    { fetchImpl: failingRig.fetchImpl }
  );

  assert.equal(partialRes.isError, true);
  const partial = payload(partialRes);
  assert.equal(partial.code, "partial_upload_incomplete");
  assert.equal(partial.stage, "complete_upload");
  assert.equal(partial.file_id, FILE_ID);
  assert.equal(partial.channel_id, CHANNEL);
  assert.equal(partial.bytes_uploaded, 36);
  assert.equal(partial.shared, false);
  assert.match(partial.next_action, /complete_file_id/);
  assert.equal(failingRig.fetchCalls.length, 1);

  // Now finalize using complete_file_id without file_path or re-uploading bytes
  const resumeRig = fakeUploadRig();
  const resumedRes = await handleUploadFile(
    {
      channel_id: CHANNEL,
      complete_file_id: partial.file_id,
      title: "Draft Deck",
      initial_comment: "Finalized after transient outage.",
    },
    resumeRig.api,
    { fetchImpl: resumeRig.fetchImpl }
  );

  assert.equal(resumedRes.isError, undefined);
  const resumed = payload(resumedRes);
  assert.equal(resumed.status, "uploaded");
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.file_id, FILE_ID);
  assert.equal(resumeRig.fetchCalls.length, 0, "zero bytes re-uploaded on resume");
  assert.deepEqual(resumeRig.apiCalls.map((c) => c.method), ["files.completeUploadExternal"]);
  assert.deepEqual(resumeRig.apiCalls[0].params, {
    files: [{ id: FILE_ID, title: "Draft Deck" }],
    channel_id: CHANNEL,
    initial_comment: "Finalized after transient outage.",
  });
});
