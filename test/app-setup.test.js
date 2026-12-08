import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  authTest,
  readSecret,
  runAppSetup,
  appSetupLines,
  scopeSummaryLines,
  wrongTokenMessage,
  rejectedTokenMessage,
} from "../lib/app-setup.js";
import { appCreateUrl, READ_SCOPES, WRITE_SCOPES, SETUP_APP_COMMAND } from "../lib/slack-app.js";
import { TOOLS } from "../lib/tools.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP = "xoxp-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa";
const TOOL_NAMES = TOOLS.map((tool) => tool.name);

// ---------- the hidden prompt ----------

function fakeTerminal() {
  const input = new EventEmitter();
  input.isTTY = true;
  input.rawModes = [];
  input.paused = 0;
  input.setRawMode = (on) => { input.rawModes.push(on); };
  input.setEncoding = () => {};
  input.resume = () => {};
  input.pause = () => { input.paused += 1; };
  const written = [];
  const output = { write: (text) => { written.push(String(text)); } };
  return { input, output, written };
}

test("on a terminal the token is read key by key and never written back", async () => {
  const { input, output, written } = fakeTerminal();
  const pending = readSecret({ prompt: "Token: ", input, output });
  for (const ch of APP) input.emit("data", ch);
  input.emit("data", "\r");

  assert.equal(await pending, APP);
  assert.equal(written.join(""), "Token: \n", "the prompt and a newline, and nothing of the token");
  assert.deepEqual(input.rawModes, [true, false], "raw mode is on while typing and off after");
  assert.equal(input.paused, 1);
  assert.equal(input.listenerCount("data"), 0, "no listener is left on stdin");
});

test("a pasted token, with bracketed-paste markers and Enter in the same chunk, is read whole", async () => {
  const { input, output, written } = fakeTerminal();
  const pending = readSecret({ prompt: "> ", input, output });
  input.emit("data", `\u001b[200~${APP}\u001b[201~\r`);
  assert.equal(await pending, APP);
  assert.ok(!written.join("").includes("xoxp"));
});

test("backspace removes the last key, and arrow keys are not part of the token", async () => {
  const { input, output } = fakeTerminal();
  const pending = readSecret({ prompt: "> ", input, output });
  input.emit("data", "xoxp-abX");
  input.emit("data", "\u007f");
  input.emit("data", "\u001b[A");
  input.emit("data", "c\n");
  assert.equal(await pending, "xoxp-abc");
});

test("Ctrl+C cancels, restores the terminal and leaves nothing listening", async () => {
  const { input, output } = fakeTerminal();
  const pending = readSecret({ prompt: "> ", input, output });
  input.emit("data", "xoxp-par");
  input.emit("data", "\u0003");
  await assert.rejects(pending, (e) => e.code === "cancelled");
  assert.deepEqual(input.rawModes, [true, false]);
  assert.equal(input.listenerCount("data"), 0);
});

test("on a pipe one line is read, and the prompt is the only thing written", async () => {
  const input = new PassThrough();
  const written = [];
  const pending = readSecret({ prompt: "Token: ", input, output: { write: (t) => written.push(String(t)) } });
  input.write(`${APP}\nsecond line that is ignored\n`);
  assert.equal(await pending, APP);
  assert.equal(written.join(""), "Token: \n");
});

test("on a pipe that ends without a newline, what arrived is the answer", async () => {
  const input = new PassThrough();
  const pending = readSecret({ prompt: "> ", input, output: { write() {} } });
  input.end(APP);
  assert.equal(await pending, APP);
});

// ---------- auth.test ----------

test("authTest sends no Cookie for an app token and one for a session, and reads the scopes header", async () => {
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push(options.headers);
    return new Response(JSON.stringify({ ok: true, user: "jane", team: "Acme", user_id: "U1" }), {
      headers: { "x-oauth-scopes": "channels:read,users:read" },
    });
  };

  const app = await authTest({ token: APP, cookie: null, fetchImpl });
  assert.deepEqual(app, { valid: true, user: "jane", team: "Acme", userId: "U1", scopes: ["channels:read", "users:read"] });
  assert.equal("Cookie" in seen[0], false);
  assert.equal(seen[0].Authorization, `Bearer ${APP}`);

  await authTest({ token: "xoxc-1", cookie: "xoxd-1", fetchImpl });
  assert.equal(seen[1].Cookie, "d=xoxd-1");
});

test("authTest reports Slack's error, a network failure, and no scope header, each as itself", async () => {
  const bad = await authTest({ token: APP, fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: "invalid_auth" })) });
  assert.deepEqual(bad, { valid: false, error: "invalid_auth" });

  const down = await authTest({ token: APP, fetchImpl: async () => { throw new Error("getaddrinfo ENOTFOUND"); } });
  assert.equal(down.valid, false);
  assert.match(down.error, /ENOTFOUND/);

  const quiet = await authTest({ token: APP, fetchImpl: async () => new Response(JSON.stringify({ ok: true, user: "u", team: "t" })) });
  assert.equal(quiet.valid, true);
  assert.equal(quiet.scopes, null, "no header is null, not an empty list");
});

// ---------- the steps ----------

test("the steps carry the link, the clicks, the fallback manifest and the admin-approval caveat", () => {
  const text = appSetupLines({ write: false }).join("\n");
  assert.ok(text.includes(appCreateUrl({ write: false })), "the one link");
  for (const click of ["Create and Install", "Allow", "Go to App Settings", "OAuth & Permissions", "User OAuth Token", "Workspace token", "Install to Workspace", "xoxp-"]) {
    assert.ok(text.includes(click), `names "${click}"`);
  }
  assert.ok(text.includes('"token_rotation_enabled": false'), "the manifest is printed for the case where the link does not fill the form");
  assert.match(text, /admin to approve/);
  assert.match(text, /read-only/);
  assert.ok(text.includes(`${SETUP_APP_COMMAND} --write`));
  assert.ok(!/approved by Slack|sanctioned|endorsed/i.test(text), "no claim about Slack's view of this server");
});

test("--write prints the write link and says what it adds", () => {
  const text = appSetupLines({ write: true }).join("\n");
  assert.ok(text.includes(appCreateUrl({ write: true })));
  assert.ok(!text.includes(appCreateUrl({ write: false })));
  for (const scope of WRITE_SCOPES) assert.ok(text.includes(scope), scope);
  assert.ok(!text.includes("read-only: it has no write scope"));
});

// ---------- what the scopes mean ----------

test("a read-only grant is described as read-only by design, naming the seven write tools", () => {
  const lines = scopeSummaryLines({ scopes: [...READ_SCOPES], toolNames: TOOL_NAMES }).join("\n");
  assert.match(lines, /18 of 25 tools have their scopes/);
  for (const tool of ["slack_send_message", "slack_update_message", "slack_delete_message", "slack_upload_file", "slack_add_reaction", "slack_remove_reaction", "slack_conversations_mark"]) {
    assert.ok(lines.includes(tool), tool);
  }
  assert.match(lines, /how a read-only app is meant to look/);
});

test("a full grant says every tool has its scopes", () => {
  const lines = scopeSummaryLines({ scopes: [...READ_SCOPES, ...WRITE_SCOPES], toolNames: TOOL_NAMES }).join("\n");
  assert.match(lines, /All 25 tools have their scopes/);
});

test("a missing read scope is a scope to add, not a design", () => {
  const scopes = READ_SCOPES.filter((s) => s !== "search:read");
  const lines = scopeSummaryLines({ scopes, toolNames: TOOL_NAMES }).join("\n");
  assert.match(lines, /slack_search_messages needs search:read/);
  assert.match(lines, /Add the missing scopes/);
  assert.ok(!/meant to look/.test(lines));
});

test("when Slack reports no scopes, no tool is called short of one", () => {
  const lines = scopeSummaryLines({ scopes: null, toolNames: TOOL_NAMES }).join("\n");
  assert.match(lines, /did not report/);
  assert.ok(!/needs/.test(lines));
});

test("a wrong kind of token is named for what it is", () => {
  assert.match(wrongTokenMessage("xoxb-1"), /bot token/);
  assert.match(wrongTokenMessage("xoxc-1"), /browser-session/);
  assert.match(wrongTokenMessage("xoxd-1"), /browser-session/);
  assert.match(wrongTokenMessage("hello"), /starts with xoxp-/);
  assert.match(wrongTokenMessage(""), /Nothing was entered/);
  assert.match(rejectedTokenMessage("invalid_auth"), /Copy the User OAuth Token again/);
  assert.match(rejectedTokenMessage("token_revoked"), /Reinstall/);
  assert.match(rejectedTokenMessage("workspace_mismatch"), /SLACK_MCP_TEAM_ID/);
  assert.doesNotMatch(rejectedTokenMessage("workspace_mismatch"), /network/i);
  assert.match(rejectedTokenMessage("fetch failed"), /network/);
});

// ---------- the whole flow, against fakes ----------

function flow({ token, valid = { valid: true, user: "jane", team: "Acme", scopes: [...READ_SCOPES] }, saveResult = true, askThrows = null }) {
  const printed = [];
  const events = { validated: [], saved: [] };
  const io = {
    ask: async () => { if (askThrows) throw askThrows; return token; },
    validate: async (t) => { events.validated.push(t); return valid; },
    save: (t) => { events.saved.push(t); return saveResult; },
    print: (line = "") => { printed.push(line); },
    toolNames: TOOL_NAMES,
  };
  return { io, printed, events };
}

test("the flow checks the token with Slack, says what it can do, stores it, and never prints it", async () => {
  const { io, printed, events } = flow({ token: APP });
  assert.equal(await runAppSetup(io), true);

  assert.deepEqual(events.validated, [APP]);
  assert.deepEqual(events.saved, [APP]);
  const text = printed.join("\n");
  assert.ok(!text.includes(APP), "the token is not printed anywhere");
  assert.ok(!text.includes("xoxp-1111"), "not even a prefix of it");
  assert.match(text, /Workspace: Acme/);
  assert.match(text, /User: jane/);
  assert.match(text, /Granted scopes \(12\)/);
  assert.match(text, /18 of 25 tools/);
  assert.match(text, /Received \d+ characters/);
});

test("a token of the wrong kind is refused before Slack is asked or anything is stored", async () => {
  for (const token of ["xoxb-1-2-3", "xoxc-1-2-3-abcdef", "xoxd-abc", "hello", ""]) {
    const { io, printed, events } = flow({ token });
    assert.equal(await runAppSetup(io), false, JSON.stringify(token));
    assert.deepEqual(events.validated, [], "Slack is not asked");
    assert.deepEqual(events.saved, [], "nothing is stored");
    assert.ok(printed.length > 0);
  }
});

test("a token Slack rejects is not stored, and the reason is said", async () => {
  const { io, printed, events } = flow({ token: APP, valid: { valid: false, error: "invalid_auth" } });
  assert.equal(await runAppSetup(io), false);
  assert.deepEqual(events.saved, []);
  const text = printed.join("\n");
  assert.match(text, /invalid_auth/);
  assert.match(text, /Copy the User OAuth Token again/);
  assert.ok(!text.includes(APP));
});

test("cancelling at the prompt stores nothing", async () => {
  const { io, printed, events } = flow({ token: "", askThrows: Object.assign(new Error("cancelled"), { code: "cancelled" }) });
  assert.equal(await runAppSetup(io), false);
  assert.deepEqual(events.validated, []);
  assert.deepEqual(events.saved, []);
  assert.match(printed.join("\n"), /Nothing was saved/);
});

test("a store that fails is a failed setup, not a success", async () => {
  const { io } = flow({ token: APP, saveResult: false });
  assert.equal(await runAppSetup(io), false);
});

// ---------- the real wizard, against a stand-in for Slack on the loopback ----------

const sandboxes = [];
const servers = [];
after(() => {
  for (const dir of sandboxes) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  for (const server of servers) server.close();
});

/** A server that answers auth.test the way Slack does for an OAuth token. */
async function standInForSlack({ ok = true, scopes = READ_SCOPES.join(",") } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    res.setHeader("content-type", "application/json");
    if (ok) res.setHeader("x-oauth-scopes", scopes);
    res.end(JSON.stringify(ok ? { ok: true, user: "jane", team: "Acme", user_id: "U_JANE" } : { ok: false, error: "invalid_auth" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return { requests, url: `http://127.0.0.1:${server.address().port}/api/auth.test` };
}

function sandboxEnv(authUrl, extra = {}) {
  const home = mkdtempSync(join(tmpdir(), "slack-mcp-app-wizard-"));
  const chrome = mkdtempSync(join(tmpdir(), "slack-mcp-app-wizard-chrome-"));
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
      ...extra,
    },
  };
}

function run(script, args, { env, input = "" }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(ROOT, script), ...args], { env, cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error(`timed out\n${stdout}\n${stderr}`)); }, 20000);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(input);
  });
}

test("--setup app stores an app token with no cookie, checks it without one, and prints nothing secret", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandboxEnv(slack.url);

  const result = await run("scripts/setup-wizard.js", ["--setup", "app"], { env, input: `${APP}\n` });

  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.ok(!(result.stdout + result.stderr).includes(APP), "the token never reaches the screen");
  assert.match(result.stdout, /api\.slack\.com\/apps\?new_app=1&manifest_json=/);
  assert.match(result.stdout, /Workspace: Acme/);
  assert.match(result.stdout, /Granted scopes \(12\)/);
  assert.match(result.stdout, /Setup complete/);
  assert.match(result.stdout, /claude mcp add slack/);

  const file = JSON.parse(readFileSync(join(home, ".slack-mcp-tokens.json"), "utf-8"));
  assert.equal(file.SLACK_TOKEN, APP);
  assert.equal("SLACK_COOKIE" in file, false);

  assert.equal(slack.requests.length, 1);
  assert.equal(slack.requests[0].headers.authorization, `Bearer ${APP}`);
  assert.equal("cookie" in slack.requests[0].headers, false, "Slack was never sent a cookie");
});

test("--setup app --write prints the write link", async () => {
  const slack = await standInForSlack({ scopes: [...READ_SCOPES, ...WRITE_SCOPES].join(",") });
  const { env } = sandboxEnv(slack.url);
  const result = await run("scripts/setup-wizard.js", ["--setup", "app", "--write"], { env, input: `${APP}\n` });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(encodeURIComponent('"chat:write"')));
  assert.match(result.stdout, /All 25 tools have their scopes/);
});

test("--setup app with a token Slack rejects exits 1 and writes nothing", async () => {
  const slack = await standInForSlack({ ok: false });
  const { home, env } = sandboxEnv(slack.url);
  const result = await run("scripts/setup-wizard.js", ["--setup", "app"], { env, input: `${APP}\n` });
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stdout, /invalid_auth/);
  assert.equal(existsSync(join(home, ".slack-mcp-tokens.json")), false);
  assert.ok(!(result.stdout + result.stderr).includes(APP));
});

test("--setup app with a session token pasted in refuses it and writes nothing", async () => {
  const slack = await standInForSlack();
  const { home, env } = sandboxEnv(slack.url);
  const result = await run("scripts/setup-wizard.js", ["--setup", "app"], { env, input: "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa\n" });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /browser-session credential/);
  assert.equal(slack.requests.length, 0, "Slack was not asked");
  assert.equal(existsSync(join(home, ".slack-mcp-tokens.json")), false);
});

test("--status names the credential kind and the scopes, and asks Slack without a cookie", async () => {
  const slack = await standInForSlack();
  const { env } = sandboxEnv(slack.url, { SLACK_MCP_XOXP_TOKEN: APP });
  const result = await run("scripts/setup-wizard.js", ["--status"], { env });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Credential: your own Slack app/);
  assert.match(result.stdout, /Status: VALID|VALID/);
  assert.match(result.stdout, /Granted scopes \(12\)/);
  assert.equal("cookie" in slack.requests[0].headers, false);
  assert.ok(!result.stdout.includes(APP));
});

test("--status for a browser session is unchanged in what it sends: the cookie goes along, and the kind is named", async () => {
  const slack = await standInForSlack({ scopes: "" });
  const { env } = sandboxEnv(slack.url, { SLACK_TOKEN: "xoxc-1111-2222-3333-aaaaaaaaaaaaaaaaaaaaaaaa", SLACK_COOKIE: "xoxd-fixture-cookie" });
  const result = await run("scripts/setup-wizard.js", ["--status"], { env });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Credential: browser session/);
  assert.equal(slack.requests[0].headers.cookie, "d=xoxd-fixture-cookie");
  assert.ok(!/Granted scopes/.test(result.stdout), "scopes are an app token's business");
});

test("--doctor --security says an app token does not expire and what write access it has", async () => {
  const slack = await standInForSlack();
  const { env } = sandboxEnv(slack.url, { SLACK_MCP_XOXP_TOKEN: APP });
  const result = await run("scripts/setup-wizard.js", ["--doctor", "--security"], { env });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Credential: your own Slack app/);
  assert.match(result.stdout, /Credential lifetime: does not expire/);
  assert.match(result.stdout, /Write access: none/);
});

test("--doctor --security warns when the app can write", async () => {
  const slack = await standInForSlack({ scopes: [...READ_SCOPES, ...WRITE_SCOPES].join(",") });
  const { env } = sandboxEnv(slack.url, { SLACK_MCP_XOXP_TOKEN: APP });
  const result = await run("scripts/setup-wizard.js", ["--doctor", "--security"], { env });
  assert.match(result.stdout, /Write access: chat:write/);
});

test("--doctor with a dead app token points at the app setup, not the session one", async () => {
  const slack = await standInForSlack({ ok: false });
  const { env } = sandboxEnv(slack.url, { SLACK_MCP_XOXP_TOKEN: APP });
  const result = await run("scripts/setup-wizard.js", ["--doctor"], { env });
  assert.equal(result.code, 2, result.stdout);
  assert.match(result.stdout, /--setup app/);
});

test("--help names both ways to connect and the app setup command", async () => {
  const slack = await standInForSlack();
  const { env } = sandboxEnv(slack.url);
  const result = await run("scripts/setup-wizard.js", ["--help"], { env });
  assert.match(result.stdout, /Two ways to connect/);
  assert.match(result.stdout, /--setup app/);
  assert.match(result.stdout, /SLACK_MCP_XOXP_TOKEN/);
});

// ---------- the token CLI leaves an app token alone ----------

test("tokens auto and tokens refresh answer 'not applicable' for an app token, touch nothing, and never reach Chrome", async () => {
  const { home, env } = sandboxEnv("http://127.0.0.1:9/never", { SLACK_MCP_XOXP_TOKEN: APP });
  for (const command of ["auto", "refresh"]) {
    const result = await run("scripts/token-cli.js", [command], { env });
    assert.equal(result.code, 0, `${command}: ${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /Not applicable: an app token does not rotate\. Nothing was changed\./);
    assert.ok(!/Attempting Chrome|Manual Token Entry/.test(result.stdout), `${command} did not start`);
  }
  assert.deepEqual(readdirSync(home).filter((f) => f.startsWith(".slack-mcp")), [], "no credential or metadata file was written");
});

test("the instrument sees a run: without an app token, tokens auto does start its Chrome extraction", async () => {
  const { env } = sandboxEnv("http://127.0.0.1:9/never");
  const result = await run("scripts/token-cli.js", ["auto"], { env });
  assert.match(result.stdout, /Attempting Chrome auto-extraction/);
  assert.equal(result.code, 1, "and, with an empty Chrome directory, fails as it always did");
});
