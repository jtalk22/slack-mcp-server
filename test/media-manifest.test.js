import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "media-manifest.js");

const ASSETS = [
  ["proof-desktop-mp4", "docs/videos/slack-mcp-proof-42s.mp4"],
  ["proof-desktop-webm", "docs/videos/slack-mcp-proof-42s.webm"],
  ["proof-vertical-mp4", "docs/videos/slack-mcp-proof-20s-vertical.mp4"],
  ["proof-desktop-captions", "docs/videos/slack-mcp-proof-42s.vtt"],
  ["proof-vertical-captions", "docs/videos/slack-mcp-proof-20s-vertical.vtt"],
  ["full-demo-mp4", "docs/videos/demo-slack-mcp.mp4"],
  ["full-demo-webm", "docs/videos/demo-slack-mcp.webm"],
  ["full-demo-hq", "docs/videos/demo-slack-mcp-hq.mp4"],
  ["proof-poster", "docs/images/demo-poster.png"],
  ["social-preview", "docs/images/social-preview-v4.png"],
  ["access-path-diagram", "docs/images/diagram-oauth-comparison.svg"],
];

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "media-manifest-"));
  mkdirSync(join(root, "scripts"));
  copyFileSync(SCRIPT, join(root, "scripts", "media-manifest.js"));
  mkdirSync(join(root, "docs", "assets"), { recursive: true });
  mkdirSync(join(root, "docs", "videos"), { recursive: true });
  mkdirSync(join(root, "docs", "images"), { recursive: true });
  for (const [id, rel] of ASSETS) {
    writeFileSync(join(root, rel), `bytes-of-${id}\n`);
  }
  return root;
}

function writeManifest(root) {
  const assets = ASSETS.map(([id, rel]) => {
    const absolute = join(root, rel);
    return { id, path: rel, size_bytes: readFileSync(absolute).length, sha256: sha256(absolute) };
  });
  writeFileSync(join(root, "docs", "assets", "manifest.json"), JSON.stringify({ schema_version: 1, assets }, null, 2));
}

function runCheck(root) {
  return spawnSync(process.execPath, [join(root, "scripts", "media-manifest.js"), "--check"], {
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
  });
}

test("--check passes when every size and digest matches the manifest", () => {
  const root = makeRepo();
  writeManifest(root);
  const result = runCheck(root);
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  assert.match(result.stdout, /verified|matches/i);
});

test("--check fails with sha256 drift when a listed asset's bytes change", () => {
  const root = makeRepo();
  writeManifest(root);
  const target = join(root, ASSETS[0][1]);
  writeFileSync(target, "tampered-bytes\n");
  const result = runCheck(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sha256 drift/);
  assert.match(result.stderr, new RegExp(ASSETS[0][1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("--check fails with size drift when a listed asset is truncated", () => {
  const root = makeRepo();
  writeManifest(root);
  const target = join(root, ASSETS[8][1]);
  writeFileSync(target, "x");
  const result = runCheck(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /size drift/);
});
