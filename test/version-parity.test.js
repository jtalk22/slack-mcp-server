import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The release gate on version parity, run as the release runs it: the real
// script from its place in this repository, pointed with --root at a fixture
// holding the four files that carry a version, and --offline so no registry or
// hosted endpoint is read. The script imports from lib/, so a copy of it in a
// scratch directory would test nothing (it broke that way once).

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "check-version-parity.js");
const REPORT = join("output", "release-health", "version-parity.md");

function fixture({ pkg = "5.3.0", server = pkg, serverPackage = pkg, ociIdentifier = null, worker = pkg, plugin = pkg } = {}) {
  const root = mkdtempSync(join(tmpdir(), "version-parity-"));
  mkdirSync(join(root, "workers"), { recursive: true });
  mkdirSync(join(root, "plugins", "slack-mcp", ".claude-plugin"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@jtalk22/slack-mcp", version: pkg }));
  const packages = [{ version: serverPackage }];
  if (ociIdentifier !== null) {
    packages.push({ registryType: "oci", identifier: ociIdentifier });
  }
  writeFileSync(join(root, "server.json"), JSON.stringify({
    name: "io.github.jtalk22/slack-mcp-server",
    version: server,
    websiteUrl: "https://example.com",
    description: "A fixture",
    packages,
  }));
  writeFileSync(join(root, "workers", "mcp-worker.js"), `const WORKER_VERSION = "${worker}";\n`);
  writeFileSync(join(root, "plugins", "slack-mcp", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "slack-mcp", version: plugin }));
  return root;
}

function run(root) {
  const result = spawnSync(process.execPath, [SCRIPT, "--root", root, "--offline", "--out", REPORT], { encoding: "utf8" });
  const report = readFileSync(join(root, REPORT), "utf8");
  rmSync(root, { recursive: true, force: true });
  return { status: result.status, report, stderr: result.stderr };
}

test("every local version agreeing passes, and offline reads no external surface", () => {
  const { status, report, stderr } = run(fixture());
  assert.equal(status, 0, stderr);
  assert.match(report, /Local metadata parity: pass/);
  assert.match(report, /External parity: not checked \(--offline\)/);
  assert.match(report, /\| npm dist-tag latest \| n\/a \| not read \|/);
});

for (const [label, versions, name] of [
  ["the worker literal", { worker: "4.0.0" }, "package.json vs workers/mcp-worker.js WORKER_VERSION"],
  ["the plugin manifest", { plugin: "5.2.1" }, "package.json vs plugins/slack-mcp plugin.json"],
  ["server.json", { server: "5.2.1" }, "package.json vs server.json"],
  ["the server.json package entry", { serverPackage: "5.2.1" }, "package.json vs server.json package"],
  ["the server.json OCI package tag", { ociIdentifier: "ghcr.io/jtalk22/slack-mcp-server:5.2.1" }, "package.json vs server.json oci package"],
]) {
  test(`${label} behind package.json is a hard failure naming it`, () => {
    const { status, report } = run(fixture(versions));
    assert.equal(status, 1);
    assert.match(report, /Local metadata parity: fail/);
    assert.ok(report.includes(name), `report names ${name}`);
  });
}
