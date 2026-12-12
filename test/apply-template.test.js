import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "apply-template.js");

function runScript(home, args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf-8",
  });
}

test("--channels 'C1, C2' yields two trimmed channel ids in the saved profile", () => {
  const home = mkdtempSync(join(tmpdir(), "apply-template-"));
  const res = runScript(home, ["oncall-handoff", "--channels", " C1, C2 "]);
  assert.equal(res.status, 0, res.stderr);
  const store = join(home, ".slack-mcp-workflows.json");
  assert.ok(existsSync(store), "profile store must be written");
  const saved = JSON.parse(readFileSync(store, "utf-8"));
  const profiles = saved.profiles || saved;
  const entry = Array.isArray(profiles) ? profiles[0] : Object.values(profiles)[0];
  assert.deepEqual(entry.channels, ["C1", "C2"]);
});

test("a missing template file exits 1 and writes no profile", () => {
  const home = mkdtempSync(join(tmpdir(), "apply-template-"));
  const res = runScript(home, ["no-such-template"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /not found/i);
  assert.equal(existsSync(join(home, ".slack-mcp-workflows.json")), false);
});

test("--apply-template with --channels prints no price, plan name, or call quota", () => {
  const home = mkdtempSync(join(tmpdir(), "apply-template-"));
  const res = runScript(home, ["oncall-handoff", "--channels", "C1,C2"]);
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(
    `${res.stdout}\n${res.stderr}`,
    /\$\d|\/mo\b|\bPro\b|\bTeam\b|free tier|\d+\s+AI tool calls/i,
    "local profile CLI output must not state hosted prices, plan names, or call quotas"
  );
});

test("shipped workflow profile templates state no price, plan name, or call quota", async () => {
  const { readdirSync } = await import("node:fs");
  const dir = join(import.meta.dirname, "..", "templates", "workflow-profiles");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 6, "expected bundled workflow profile templates");
  for (const file of files) {
    const raw = readFileSync(join(dir, file), "utf-8");
    assert.doesNotMatch(
      raw,
      /\$\d|\/mo\b|\bPro\b|\bTeam\b|free tier|\(in development\)/i,
      `templates/workflow-profiles/${file} must not state hosted prices, plan names, or retired roadmap notes`
    );
  }
});
