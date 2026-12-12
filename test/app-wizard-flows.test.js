import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir, platform } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { READ_SCOPES } from "../lib/slack-app.js";

// The ordinary wizard's two doors to the app path, and the one question it asks
// before a session replaces a stored app token. Each runs the real wizard in a
// sandboxed HOME against a stand-in for Slack on the loopback, answering its
// prompts one at a time (a piped readline reads ahead, so answers are sent only
// when the prompt that wants them has appeared). No real credential, Chrome
// profile or Slack request is involved. The same script runs on macOS and
// Windows, where Chrome extraction fails first and the wizard offers the app
// path, and elsewhere, where it offers the app path straight away.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const SUPPORTS_CHROME_EXTRACTION = platform() === "darwin" || platform() === "win32";

const sandboxes = [];
const servers = [];
after(() => {
  for (const dir of sandboxes) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  for (const server of servers) server.close();
});

async function standInForSlack() {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    res.setHeader("content-type", "application/json");
    res.setHeader("x-oauth-scopes", READ_SCOPES.join(","));
    res.end(JSON.stringify({ ok: true, user: "jane", team: "Acme", user_id: "U_JANE" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return { requests, url: `http://127.0.0.1:${server.address().port}/api/auth.test` };
}

function sandbox(authUrl) {
  const home = mkdtempSync(join(tmpdir(), "slack-mcp-wizard-flow-"));
  const chrome = mkdtempSync(join(tmpdir(), "slack-mcp-wizard-flow-chrome-"));
  sandboxes.push(home, chrome);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const name of [
    "SLACK_TOKEN", "SLACK_COOKIE", "SLACK_MCP_XOXC_TOKEN", "SLACK_MCP_XOXD_TOKEN", "SLACK_MCP_XOXP_TOKEN",
    "SLACK_MCP_PROFILE", "SLACK_MCP_READ_ONLY", "SLACK_MCP_TOOLS",
  ]) delete env[name];
  return {
    home,
    env: {
      ...env,
      SLACK_MCP_TOKEN_STORAGE: "file",
      SLACK_MCP_AUTH_TEST_URL: authUrl,
      SLACK_MCP_CHROME_USER_DATA_DIR: chrome,
      SLACK_MCP_EXTRACTION_MODE: "leveldb",
      SLACK_MCP_NO_UPSELL: "1",
    },
  };
}

/**
 * Run the wizard and answer its prompts in order. `answers` is a list of
 * [prompt pattern, reply]; a "Press Enter to continue" prompt is always
 * answered, because only some platforms show it.
 */
function drive(args, env, answers, { timeoutMs = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(ROOT, "scripts/setup-wizard.js"), ...args], { env, cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let next = 0;
    let scanFrom = 0;
    let enterAnswered = 0;
    const timer = setTimeout(() => { child.kill(); reject(new Error(`timed out waiting for ${answers[next]?.[0]}\n${out}\n${err}`)); }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      out += chunk;
      const enterPrompts = (out.match(/Press Enter to continue/g) || []).length;
      while (enterAnswered < enterPrompts) { enterAnswered += 1; child.stdin.write("\n"); }
      while (next < answers.length) {
        const [pattern, reply] = answers[next];
        const hit = out.slice(scanFrom).search(pattern);
        if (hit < 0) break;
        scanFrom += hit + 1;
        child.stdin.write(reply);
        next += 1;
      }
    });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, out, err, unanswered: answers.slice(next).map((a) => String(a[0])) }); });
  });
}

test("where Chrome cannot supply a session, the wizard offers the app path, and takes the token with no cookie", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandbox(slack.url);

  const run = await drive(["--setup"], env, [
    [/Use your own Slack app instead\?.*\(y\/n\)/, "y\n"],
    [/typing is hidden/, `${APP}\n`],
  ]);

  assert.deepEqual(run.unanswered, []);
  assert.equal(run.code, 0, run.out + run.err);
  assert.ok(!(run.out + run.err).includes(APP), "the token is never printed");
  assert.match(run.out, /Workspace: Acme/);
  assert.match(run.out, /Setup complete/);
  const file = JSON.parse(readFileSync(join(home, ".slack-mcp-tokens.json"), "utf-8"));
  assert.equal(file.SLACK_TOKEN, APP);
  assert.equal("SLACK_COOKIE" in file, false);
  assert.equal("cookie" in slack.requests[0].headers, false);
});

test("declining the offer goes on to the manual prompt, and an xoxp- token pasted there asks for no cookie", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandbox(slack.url);

  const answers = [[/Use your own Slack app instead\?.*\(y\/n\)/, "n\n"]];
  // On macOS and Windows the wizard then asks whether to try manual entry.
  if (SUPPORTS_CHROME_EXTRACTION) answers.push([/Try manual entry instead\?/, "y\n"]);
  answers.push([/Paste token:/, `${APP}\n`]);

  const run = await drive(["--setup"], env, answers);

  assert.deepEqual(run.unanswered, []);
  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /That is an app token \(xoxp-\)\. No cookie is needed\./);
  assert.ok(!/Paste cookie/.test(run.out), "no cookie is asked for");
  assert.ok(!/Extracting session cookie/.test(run.out), "and none is looked for in Chrome");
  const file = JSON.parse(readFileSync(join(home, ".slack-mcp-tokens.json"), "utf-8"));
  assert.equal(file.SLACK_TOKEN, APP);
  assert.equal("SLACK_COOKIE" in file, false);
});

test("a stored app token is replaced by a session only when the person says yes", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandbox(slack.url);
  const tokenFile = join(home, ".slack-mcp-tokens.json");
  writeFileSync(tokenFile, JSON.stringify({ SLACK_TOKEN: APP, updated_at: "2026-11-01T00:00:00.000Z" }));
  const before = readFileSync(tokenFile, "utf-8");

  const run = await drive(["--setup"], env, [[/Replace it\?.*\(y\/n\)/, "n\n"]]);

  assert.deepEqual(run.unanswered, []);
  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /An app token from your own Slack app is stored/);
  assert.match(run.out, /Nothing changed/);
  assert.equal(readFileSync(tokenFile, "utf-8"), before, "the stored app token is untouched");
  assert.ok(!/Press Enter to continue|Attempting|Checking for Chrome/.test(run.out), "nothing else was started");
});

test("the instrument sees a run: with a session stored the wizard does not ask that question", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandbox(slack.url);
  writeFileSync(join(home, ".slack-mcp-tokens.json"), JSON.stringify({
    SLACK_TOKEN: "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa",
    SLACK_COOKIE: "xoxd-fixture",
    updated_at: "2026-11-01T00:00:00.000Z",
  }));

  const run = await drive(["--setup"], env, [[/Use your own Slack app instead\?.*\(y\/n\)/, "n\n"], [/Try manual entry instead\?|Paste token:/, "n\n"]]);

  assert.ok(!/Replace it\?/.test(run.out), "a session is not replaced on a question about an app token");
  assert.ok(!/An app token from your own Slack app is stored/.test(run.out));
});

test("`--setup app` over a stored session says it will replace it, and does", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandbox(slack.url);
  const tokenFile = join(home, ".slack-mcp-tokens.json");
  writeFileSync(tokenFile, JSON.stringify({
    SLACK_TOKEN: "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa",
    SLACK_COOKIE: "xoxd-fixture",
    updated_at: "2026-11-01T00:00:00.000Z",
  }));

  const run = await drive(["--setup", "app"], env, [[/typing is hidden/, `${APP}\n`]]);

  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /A browser session is stored\. A successful setup replaces it with the app token\./);
  const file = JSON.parse(readFileSync(tokenFile, "utf-8"));
  assert.equal(file.SLACK_TOKEN, APP);
  assert.equal("SLACK_COOKIE" in file, false, "the old cookie is gone with the old session");
});

test("the npx entry point passes `--setup app --write` through to the wizard", async () => {
  const slack = await standInForSlack();
  const { env } = sandbox(slack.url);
  const run = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(ROOT, "src/cli.js"), "--setup", "app", "--write"], { env, cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error(out)); }, 25000);
    child.stdout.on("data", (d) => { out += d; if (/typing is hidden/.test(out) && !child.stdin.writableEnded) child.stdin.end(`${APP}\n`); });
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
  assert.equal(run.code, 0, run.out);
  assert.ok(run.out.includes(encodeURIComponent('"chat:write"')), "the write link was printed");
  assert.ok(existsSync(join(sandboxes[sandboxes.length - 2], ".slack-mcp-tokens.json")));
});
