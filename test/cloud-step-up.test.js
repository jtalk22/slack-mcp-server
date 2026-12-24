import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCloudStepUpUrl,
  buildSafeguardStepUpUrl,
  cloudUpsellAllowed,
  formatCloudStepUpLines,
  hostedPitch,
  HOSTED_SURFACES,
} from "../lib/hosted-pitch.js";
import { handleWorkflowSave, handleSendMessage, resetSessionReceipt, resetUntrustedContentSeen } from "../lib/handlers.js";
import worker from "../workers/mcp-worker.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "src", "cli.js");

let tempDir = null;
const savedEnv = {
  SLACK_MCP_WORKFLOWS_PATH: process.env.SLACK_MCP_WORKFLOWS_PATH,
  SLACK_MCP_NO_UPSELL: process.env.SLACK_MCP_NO_UPSELL,
  SLACK_MCP_DRAFT_WRITES: process.env.SLACK_MCP_DRAFT_WRITES,
};

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "slack-mcp-cloud-stepup-"));
  process.env.SLACK_MCP_WORKFLOWS_PATH = join(tempDir, "workflows.json");
  delete process.env.SLACK_MCP_NO_UPSELL;
  delete process.env.SLACK_MCP_DRAFT_WRITES;
  resetSessionReceipt();
  resetUntrustedContentSeen();
});

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

function parse(result) {
  return JSON.parse(result.content[0].text);
}

test("buildCloudStepUpUrl formats base and profile-prefilled /setup URLs without any secret fields", () => {
  assert.equal(
    buildCloudStepUpUrl(),
    "https://mcp.revasserlabs.com/setup?from=cli&utm_source=cli_cloud_flag"
  );

  assert.equal(
    buildCloudStepUpUrl({
      profileName: "standup",
      channels: ["C123", "C456"],
      cadence: "daily_8am",
      utmSource: "cli_cloud_flag",
    }),
    "https://mcp.revasserlabs.com/setup?from=cli&profile=standup&channels=C123,C456&cadence=daily_8am&utm_source=cli_cloud_flag"
  );

  assert.equal(
    buildCloudStepUpUrl({
      profileName: "exec morning brief",
      channels: ["C012345"],
      cadence: "weekly_monday",
      utmSource: "workflow_save",
    }),
    "https://mcp.revasserlabs.com/setup?from=cli&profile=exec%20morning%20brief&channels=C012345&cadence=weekly_monday&utm_source=workflow_save"
  );

  assert.equal(
    buildSafeguardStepUpUrl(),
    "https://mcp.revasserlabs.com/pricing?from=cli_draft&utm_source=draft_writes"
  );
});

test("npx slack-mcp --cloud prints base step-up link when no local profile exists and never leaks secrets", () => {
  const secretToken = "xoxc-999999999-secret-do-not-leak";
  const secretCookie = "xoxd-888888888-secret-cookie-do-not-leak";

  const res = spawnSync(process.execPath, [CLI, "--cloud"], {
    encoding: "utf8",
    env: {
      ...process.env,
      SLACK_MCP_WORKFLOWS_PATH: join(tempDir, "empty-workflows.json"),
      SLACK_TOKEN: secretToken,
      SLACK_COOKIE: secretCookie,
      // Explicit --cloud must ALWAYS print even when SLACK_MCP_NO_UPSELL=1 is set!
      SLACK_MCP_NO_UPSELL: "1",
    },
  });

  assert.equal(res.status, 0, res.stderr);
  const out = `${res.stdout}${res.stderr}`;
  assert.match(out, /Keep the Thread — Local CLI to Cloud Step-Up Ladder/);
  assert.ok(out.includes("https://mcp.revasserlabs.com/setup?from=cli&utm_source=cli_cloud_flag"));
  assert.equal(out.includes(secretToken), false, "must never read or print SLACK_TOKEN");
  assert.equal(out.includes(secretCookie), false, "must never read or print SLACK_COOKIE");
});

test("npx slack-mcp --cloud reads saved local profiles and prints prefilled 1-click /setup step-up URLs", async () => {
  await handleWorkflowSave({
    profile_name: "standup",
    workflow_kind: "exec_brief",
    channels: ["C123", "C789"],
    priority_people: ["U_SECRET_PERSON_NOT_IN_URL"],
    summary_cadence: "daily_8am",
  });

  const res = spawnSync(process.execPath, [CLI, "--cloud"], {
    encoding: "utf8",
    env: {
      ...process.env,
      SLACK_MCP_WORKFLOWS_PATH: process.env.SLACK_MCP_WORKFLOWS_PATH,
    },
  });

  assert.equal(res.status, 0, res.stderr);
  assert.ok(
    res.stdout.includes(
      "https://mcp.revasserlabs.com/setup?from=cli&profile=standup&channels=C123,C789&cadence=daily_8am&utm_source=cli_cloud_flag"
    ),
    res.stdout
  );
  assert.equal(res.stdout.includes("U_SECRET_PERSON_NOT_IN_URL"), false, "only profile, channels, and cadence appear in URL");
});

test("slack_workflow_save includes prefilled cloud_step_up_url + next_step and honors SLACK_MCP_NO_UPSELL=1", async () => {
  const saved = parse(
    await handleWorkflowSave({
      profile_name: "oncall-watch",
      workflow_kind: "incident_room",
      channels: ["C0111", "C0222"],
      summary_cadence: "daily_8am",
    })
  );

  assert.equal(saved.ok, true);
  assert.equal(
    saved.cloud_step_up_url,
    "https://mcp.revasserlabs.com/setup?from=cli&profile=oncall-watch&channels=C0111,C0222&cadence=daily_8am&utm_source=workflow_save"
  );
  assert.match(saved.next_step, /autonomous 8am push delivery with your laptop closed/i);
  assert.match(saved.next_step, /365-day commitment memory/i);

  process.env.SLACK_MCP_NO_UPSELL = "1";
  const quiet = parse(
    await handleWorkflowSave({
      profile_name: "oncall-watch-quiet",
      workflow_kind: "incident_room",
      channels: ["C0111"],
      summary_cadence: "daily_8am",
    })
  );
  assert.equal(quiet.ok, true);
  assert.equal(quiet.cloud_step_up_url, undefined);
  assert.equal(quiet.next_step, undefined);
});

test("draft_only / --draft-writes receipts include Hosted Safeguard step-up link and honor SLACK_MCP_NO_UPSELL=1", async () => {
  const noopApi = async (method) => {
    throw new Error(`unexpected ${method}`);
  };

  const staged = parse(
    await handleSendMessage(
      { channel_id: "C0000AAAA", text: "Draft reply", draft_only: true },
      noopApi
    )
  );
  assert.equal(staged.status, "draft_staged");
  assert.equal(
    staged.cloud_step_up_url,
    "https://mcp.revasserlabs.com/pricing?from=cli_draft&utm_source=draft_writes"
  );
  assert.match(staged.next_step, /\[Approve & Post\]/);
  assert.match(staged.next_step, /Hosted Safeguard/);

  process.env.SLACK_MCP_NO_UPSELL = "1";
  const quietStaged = parse(
    await handleSendMessage(
      { channel_id: "C0000AAAA", text: "Draft reply", draft_only: true },
      noopApi
    )
  );
  assert.equal(quietStaged.status, "draft_staged");
  assert.equal(quietStaged.cloud_step_up_url, undefined);
  assert.equal(quietStaged.next_step, undefined);

  // Worker parity for SLACK_MCP_NO_UPSELL=1
  const makeReq = () =>
    new Request("https://worker.test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "slack_send_message",
          arguments: { channel_id: "C0000AAAA", text: "Worker draft", draft_only: true },
        },
      }),
    });

  const workerWithHint = JSON.parse(
    (await (await worker.fetch(makeReq(), { SLACK_TOKEN: "xoxp-test" })).json()).result.content[0].text
  );
  assert.equal(
    workerWithHint.cloud_step_up_url,
    "https://mcp.revasserlabs.com/pricing?from=cli_draft&utm_source=draft_writes"
  );

  const workerQuiet = JSON.parse(
    (await (await worker.fetch(makeReq(), { SLACK_TOKEN: "xoxp-test", SLACK_MCP_NO_UPSELL: "1" })).json()).result.content[0].text
  );
  assert.equal(workerQuiet.cloud_step_up_url, undefined);
});

test("automatic hostedPitch surfaces return empty when SLACK_MCP_NO_UPSELL=1 while formatCloudStepUpLines still renders", () => {
  assert.equal(cloudUpsellAllowed({ SLACK_MCP_NO_UPSELL: "1" }, { oauthLive: true }), false);
  for (const surface of HOSTED_SURFACES) {
    assert.deepEqual(hostedPitch(surface, { oauthLive: true, env: { SLACK_MCP_NO_UPSELL: "1" } }), []);
  }
  const explicitLines = formatCloudStepUpLines([]);
  assert.ok(explicitLines.some((line) => line.includes("https://mcp.revasserlabs.com/setup?from=cli")));
});

test("README.md and index.html present the 2-Rung Free Local -> Keep the Thread Cloud Step-Up Ladder in honest plain English", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const indexHtml = readFileSync(join(ROOT, "index.html"), "utf8");

  for (const doc of [readme, indexHtml]) {
    assert.match(doc, /npx -y @jtalk22\/slack-mcp --cloud/);
    assert.match(doc, /365 days/i);
    assert.match(doc, /hides messages after 90 days/i);
    assert.doesNotMatch(doc, /90-day (?:history )?wipe/i);
    assert.doesNotMatch(doc, /\bFTS5\b/);
    assert.doesNotMatch(doc, /\bP-256\b/);
    assert.match(doc, /no bot to install by default; workspaces that require app approval may still ask an admin/i);
    assert.match(doc, /\[Approve &(?:amp;)? Post\]/);
    assert.match(doc, /\$19/);
    assert.match(doc, /\$49/);
    assert.match(doc, /\$149/);
  }
});
