import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const SCRIPT = resolve(fileURLToPath(import.meta.url), "../../scripts/cloudflare-browser-tool.js");

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: "", CLOUDFLARE_API_TOKEN: "" },
  });
}

test("an invalid --schema value exits 1 with a message, not a SyntaxError stack", () => {
  const result = runCli(["json", "https://example.com/", "--schema", "{not-json"]);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.length > 0, "an error message must be printed");
  assert.doesNotMatch(result.stderr, /SyntaxError[\s\S]*at\s+\S+\(/, "no uncaught stack trace");
  assert.doesNotMatch(result.stderr, /throw new SyntaxError/);
});

test("a valid --schema value is accepted past the parse step", () => {
  const result = runCli(["json", "https://example.com/", "--schema", '{"title":"string"}']);
  // Parsing succeeded; the run stops later at the missing credentials, still exiting 1.
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing CLOUDFLARE_ACCOUNT_ID/);
  assert.doesNotMatch(result.stderr, /SyntaxError/);
});

test("a truncated --schema value also exits 1 with a message", () => {
  const result = runCli(["json", "https://example.com/", "--schema", '{"title":']);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.length > 0);
  assert.doesNotMatch(result.stderr, /SyntaxError[\s\S]*at\s+\S+\(/);
});
