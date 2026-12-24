import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  hostedPitch,
  hostedUrl,
  hostedFlagVerdict,
  HOSTED_SURFACES,
  HOSTED_PERMANENCE_CLAIM,
} from "../lib/hosted-pitch.js";
import { PUBLIC_METADATA } from "../lib/public-metadata.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.js");
const FAILURE_SURFACES = ["setup_no_chrome", "setup_paste_failed", "doctor_no_tokens", "doctor_token_age"];

test("the package's one fact about the hosted tier matches its live status endpoint (2026-12-24)", () => {
  // Changing this is a product decision with a release check behind it
  // (scripts/check-version-parity.js), not something a refactor may flip.
  assert.equal(PUBLIC_METADATA.hostedSlackOAuthLive, true);
  assert.match(PUBLIC_METADATA.hostedSlackOAuthStatusUrl, /^https:\/\/mcp\.revasserlabs\.com\/api\/v1\/slack\/oauth\/status$/);
});

test("while the hosted tier connects with a Slack session, no surface says it ends rotation", () => {
  for (const surface of HOSTED_SURFACES) {
    for (const line of hostedPitch(surface, { oauthLive: false })) {
      assert.doesNotMatch(line, HOSTED_PERMANENCE_CLAIM, `${surface}: ${line}`);
    }
  }
});

test("where a credential step has just failed, the hosted tier is not offered until it can skip that step", () => {
  for (const surface of FAILURE_SURFACES) {
    assert.deepEqual(hostedPitch(surface, { oauthLive: false }), [], surface);
    const live = hostedPitch(surface, { oauthLive: true });
    assert.ok(live.length > 0, `${surface} speaks once the hosted tier connects through Slack OAuth`);
    assert.ok(live.some((line) => line.includes(hostedUrl(surface))), `${surface} carries its own tagged link`);
  }
});

test("the two places that always mention the hosted tier pitch the schedule", () => {
  for (const surface of ["setup_complete", "cli_help"]) {
    const lines = hostedPitch(surface, { oauthLive: false });
    assert.ok(lines.some((line) => line.includes(hostedUrl(surface))), `${surface} links with its own tag`);
    assert.match(lines.join(" "), /8am|schedule/, surface);
  }
});

test("no surface states a price, a plan name or a quota", () => {
  for (const oauthLive of [false, true]) {
    for (const surface of HOSTED_SURFACES) {
      const text = hostedPitch(surface, { oauthLive }).join(" ");
      assert.doesNotMatch(text, /\$\d|\/mo\b|\bPro\b|\bTeam\b|\bIndividual\b|free AI calls|requests\/mo/, `${surface}: ${text}`);
    }
  }
});

test("every link points directly to 1-click /setup and is tagged with the surface it sits on", () => {
  assert.equal(hostedUrl("cli_help"), "https://mcp.revasserlabs.com/setup?utm_source=cli_help&utm_medium=npm");
  assert.equal(new Set(HOSTED_SURFACES.map(hostedUrl)).size, HOSTED_SURFACES.length);
  for (const surface of HOSTED_SURFACES) {
    assert.match(hostedUrl(surface), /^https:\/\/mcp\.revasserlabs\.com\/setup\?utm_source=/);
  }
});

test("when hosted Slack OAuth is live, every surface highlights 1-click cookie-free Slack OAuth and scheduled 8am briefs", () => {
  for (const surface of HOSTED_SURFACES) {
    const text = hostedPitch(surface, { oauthLive: true }).join(" ");
    assert.match(text, /1[- ]click/i, `${surface}: mentions 1-click`);
    assert.match(text, /cookie-free Slack OAuth/i, `${surface}: mentions cookie-free Slack OAuth`);
    assert.match(text, /8am/i, `${surface}: mentions 8am briefs`);
    assert.ok(text.includes("https://mcp.revasserlabs.com/setup?utm_source="), `${surface}: links to /setup`);
  }
});

test("a surface nobody defined is an error, not a silent blank", () => {
  assert.throws(() => hostedPitch("somewhere_new"), /Unknown hosted surface/);
});

test("the claim pattern catches each wording that was found in the package", () => {
  for (const claim of [
    "switch to hosted OAuth (it never rotates)",
    "Want permanent tokens, semantic search, and workflow continuity?",
    "Hosted tier uses permanent OAuth:",
    "Hosted tier uses OAuth:",
    "Hosted tier bypasses Chrome entirely:",
    "permanent OAuth (no 2-week token rotation)",
    "NEED PERMANENCE LATER?",
    "connects in 1 click through cookie-free Slack OAuth",
  ]) {
    assert.match(claim, HOSTED_PERMANENCE_CLAIM, claim);
  }
  for (const fine of [
    "Runs your saved profiles on a schedule and delivers the brief while your laptop is closed.",
    "It connects with a Slack session, as this package does, so Slack can still rotate it there.",
    "Catch up on Slack without reading it. Unreads, threads, search. Browser-session or hosted OAuth.",
  ]) {
    assert.doesNotMatch(fine, HOSTED_PERMANENCE_CLAIM, fine);
  }
});

test("the real --help prints the schedule and live Slack OAuth pitch, with no price literal", () => {
  const result = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  const text = `${result.stdout}${result.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
  assert.match(text, /Hosted tier:/);
  assert.match(text, /mcp\.revasserlabs\.com\/setup\?utm_source=cli_help/);
  assert.match(text, /on a schedule/);
  assert.match(text, /through cookie-free Slack OAuth with no session to expire/);
  assert.doesNotMatch(text, /\$\d/);
});

// The flag may say less than the hosted service and never more. `configured`
// means two secrets are set, which is necessary and not enough, so a flag
// that lags the endpoint passes and a flag that leads it fails a release.
test("the release check fails only when the package claims more than the hosted service reports", () => {
  assert.equal(hostedFlagVerdict(false, false).ok, true);
  assert.equal(hostedFlagVerdict(true, true).ok, true);

  const leads = hostedFlagVerdict(true, false);
  assert.equal(leads.ok, false);
  assert.match(leads.note, /configured: false/);

  const lags = hostedFlagVerdict(false, true);
  assert.equal(lags.ok, true);
  assert.match(lags.note, /not announced here yet/);
});

test("a hosted status that was not read decides nothing, whatever the flag says", () => {
  for (const flag of [true, false]) {
    for (const unread of [null, undefined, "true", 1]) {
      const verdict = hostedFlagVerdict(flag, unread);
      assert.equal(verdict.ok, true, `${flag} / ${String(unread)}`);
      assert.match(verdict.note, /not read/);
    }
  }
});
