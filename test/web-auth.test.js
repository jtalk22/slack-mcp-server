import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const API_KEY = "smcp_test_key_12345";
const PORT = 3991;
const BASE = `http://127.0.0.1:${PORT}`;

let child;

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/`);
      if (res.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("web server did not start");
}

before(async () => {
  const home = mkdtempSync(join(tmpdir(), "slack-mcp-home-"));
  child = spawn(process.execPath, ["src/web-server.js"], {
    env: {
      ...process.env,
      SLACK_API_KEY: API_KEY,
      PORT: String(PORT),
      HOME: home,
      USERPROFILE: home,
      // File storage and no inherited credentials: the authorised request below
      // reaches the handler, which must never find a real Keychain entry or token.
      SLACK_MCP_TOKEN_STORAGE: "file",
      SLACK_MCP_PROFILE: "",
      SLACK_TOKEN: "",
      SLACK_COOKIE: "",
      SLACK_MCP_XOXP_TOKEN: "",
      SLACK_MCP_XOXC_TOKEN: "",
      SLACK_MCP_XOXD_TOKEN: "",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  await waitForServer();
});

after(() => {
  if (child) child.kill("SIGKILL");
});

test("a request with no bearer key gets 401 and an unauthorized body", async () => {
  const res = await fetch(`${BASE}/health`);
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.status, "error");
  assert.equal(body.code, "unauthorized");
});

test("a request with a wrong bearer key gets 401", async () => {
  const res = await fetch(`${BASE}/health`, {
    headers: { Authorization: "Bearer smcp_wrong_key" },
  });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.code, "unauthorized");
});

test("a request with a non-bearer authorization header gets 401", async () => {
  const res = await fetch(`${BASE}/health`, {
    headers: { Authorization: `Basic ${API_KEY}` },
  });
  assert.equal(res.status, 401);
});

test("the exact key passes the gate and reaches the handler", async () => {
  const res = await fetch(`${BASE}/health`, {
    headers: { Authorization: `Bearer ${API_KEY}` },
  });
  assert.notEqual(res.status, 401);
  const body = await res.json();
  assert.notEqual(body.code, "unauthorized");
});
