import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  READ_SCOPES,
  WRITE_SCOPES,
  TOOL_SCOPES,
  appManifest,
  appCreateUrl,
  isAppToken,
  parseScopes,
  missingScopesFor,
  scopeReport,
  appTokenRejectedError,
  missingScopeError,
  missingScopePayload,
  describeCredentialKind,
  SETUP_APP_COMMAND,
} from "../lib/slack-app.js";
import { TOOLS, READ_TOOLS, WRITE_PATH_TOOLS } from "../lib/tools.js";

// ---------- what an app token is ----------

test("only an xoxp- token is an app token", () => {
  assert.equal(isAppToken("xoxp-1234-abcd"), true);
  for (const other of ["xoxc-1", "xoxd-1", "xoxb-1", "xoxe-1", "", " xoxp-1", "xoxP-1", null, undefined, 42, {}]) {
    assert.equal(isAppToken(other), false, `${JSON.stringify(other)}`);
  }
});

// ---------- the table every tool is held to ----------

test("TOOL_SCOPES has an entry for every tool in lib/tools.js, and for nothing else", () => {
  const advertised = TOOLS.map((tool) => tool.name).sort();
  const covered = Object.keys(TOOL_SCOPES).sort();
  assert.deepEqual(covered, advertised, "a tool added without its scopes, or removed without its entry, fails here");
});

test("a tool that makes no Slack call needs no scope, and every other tool needs at least one", () => {
  const noCall = new Set([
    "slack_token_status",
    "slack_health_check",
    "slack_refresh_tokens",
    "slack_workflow_save",
    "slack_workflows",
    "slack_session_report",
  ]);
  for (const [name, scopes] of Object.entries(TOOL_SCOPES)) {
    if (noCall.has(name)) assert.deepEqual(scopes, [], `${name} makes no Slack call`);
    else assert.ok(scopes.length > 0, `${name} calls Slack, so it needs a scope`);
  }
});

test("every scope in the table is a scope one of the manifests grants", () => {
  const granted = new Set([...READ_SCOPES, ...WRITE_SCOPES]);
  for (const [name, scopes] of Object.entries(TOOL_SCOPES)) {
    for (const scope of scopes) assert.ok(granted.has(scope), `${name} names ${scope}, which no manifest grants`);
  }
});

// ---------- the manifests, held to the table in both directions ----------

test("the read manifest covers every scope the read tools need", () => {
  const granted = new Set(appManifest().oauth_config.scopes.user);
  for (const name of READ_TOOLS) {
    for (const scope of TOOL_SCOPES[name]) assert.ok(granted.has(scope), `${name} needs ${scope}`);
  }
});

test("the write manifest covers every scope every tool needs, the four write tools included", () => {
  const granted = new Set(appManifest({ write: true }).oauth_config.scopes.user);
  for (const name of TOOLS.map((tool) => tool.name)) {
    for (const scope of TOOL_SCOPES[name]) assert.ok(granted.has(scope), `${name} needs ${scope}`);
  }
  for (const name of WRITE_PATH_TOOLS) assert.ok(TOOL_SCOPES[name].length > 0);
});

test("the read manifest cannot write: it grants no scope a write tool needs that a read tool does not", () => {
  const readGranted = new Set(appManifest().oauth_config.scopes.user);
  const neededByReaders = new Set(READ_TOOLS.flatMap((name) => TOOL_SCOPES[name]));
  for (const name of WRITE_PATH_TOOLS) {
    const writeOnly = TOOL_SCOPES[name].filter((scope) => !neededByReaders.has(scope));
    assert.ok(writeOnly.length > 0, `${name} needs a scope no read tool needs`);
    for (const scope of writeOnly) assert.ok(!readGranted.has(scope), `${scope} must not be in the read manifest`);
  }
  assert.ok(appManifest().oauth_config.scopes.user.every((scope) => !/:write$/.test(scope)),
    "no :write scope of any kind in the read manifest");
});

test("neither manifest asks for a scope no tool uses", () => {
  const needed = new Set(Object.values(TOOL_SCOPES).flat());
  for (const [label, manifest] of [["read", appManifest()], ["write", appManifest({ write: true })]]) {
    for (const scope of manifest.oauth_config.scopes.user) {
      assert.ok(needed.has(scope), `${label} manifest asks for ${scope}, which no tool needs`);
    }
  }
});

test("the write manifest is the read manifest plus the write scopes, and nothing else", () => {
  const read = appManifest().oauth_config.scopes.user;
  const write = appManifest({ write: true }).oauth_config.scopes.user;
  assert.deepEqual(write, [...read, ...WRITE_SCOPES]);
});

test("token rotation is off in both manifests, so the token it yields does not expire", () => {
  for (const options of [{}, { write: true }]) {
    assert.equal(appManifest(options).settings.token_rotation_enabled, false);
  }
});

test("appCreateUrl decodes back to appManifest, for both manifests", () => {
  for (const options of [undefined, {}, { write: false }, { write: true }]) {
    const url = new URL(appCreateUrl(options));
    assert.equal(url.origin + url.pathname, "https://api.slack.com/apps");
    assert.equal(url.searchParams.get("new_app"), "1");
    assert.deepEqual(JSON.parse(url.searchParams.get("manifest_json")), appManifest(options ?? {}));
  }
  assert.notDeepEqual(
    JSON.parse(new URL(appCreateUrl({ write: true })).searchParams.get("manifest_json")),
    JSON.parse(new URL(appCreateUrl()).searchParams.get("manifest_json")),
    "the write link is not the read link"
  );
});

// ---------- what a token was granted ----------

test("parseScopes reads Slack's header, and tells 'no scopes' from 'no answer'", () => {
  assert.deepEqual(parseScopes("channels:read, users:read,chat:write"), ["channels:read", "users:read", "chat:write"]);
  assert.deepEqual(parseScopes(""), [], "a header with nothing in it is a token with no scopes");
  assert.equal(parseScopes(null), null, "no header is no answer");
  assert.equal(parseScopes(undefined), null);
  assert.deepEqual(parseScopes(["a", "b"]), ["a", "b"]);
  assert.deepEqual(parseScopes(new Set(["a"])), ["a"]);
});

test("missingScopesFor names what a tool needs and the token lacks", () => {
  assert.deepEqual(missingScopesFor("slack_list_users", READ_SCOPES), []);
  assert.deepEqual(missingScopesFor("slack_send_message", ["chat:write"]), ["im:write"]);
  assert.deepEqual(missingScopesFor("slack_send_message", READ_SCOPES), ["chat:write", "im:write"]);
  assert.deepEqual(missingScopesFor("slack_health_check", []), [], "a tool with no scopes lacks none");
  assert.deepEqual(missingScopesFor("slack_list_users", "users:read"), [], "a header string works too");
});

test("missingScopesFor refuses a tool it has never heard of, instead of answering 'nothing missing'", () => {
  assert.throws(() => missingScopesFor("slack_not_a_tool", READ_SCOPES), /No scope entry/);
});

test("scopeReport says which advertised tools lack a scope, and claims nothing when Slack sent none", () => {
  const names = TOOLS.map((tool) => tool.name);
  const read = scopeReport(names, READ_SCOPES);
  assert.equal(read.reported, true);
  assert.deepEqual(Object.keys(read.tools_missing_scopes).sort(), [...WRITE_PATH_TOOLS].sort());
  assert.equal(read.tools_ready, names.length - WRITE_PATH_TOOLS.length);

  const all = scopeReport(names, [...READ_SCOPES, ...WRITE_SCOPES]);
  assert.deepEqual(all.tools_missing_scopes, {});
  assert.equal(all.tools_ready, names.length);

  const unknown = scopeReport(names, null);
  assert.equal(unknown.reported, false);
  assert.equal(unknown.tools_missing_scopes, null, "no header: no tool is called short of a scope");
  assert.equal(unknown.tools_ready, null);
});

// ---------- the errors ----------

test("appTokenRejectedError carries the code, Slack's answer and what to do", () => {
  const err = appTokenRejectedError("token_revoked");
  assert.equal(err.code, "app_token_rejected");
  assert.equal(err.slack_error, "token_revoked");
  assert.match(err.next_action, /Reinstall/);
  assert.ok(err.next_action.includes(SETUP_APP_COMMAND));
});

test("missingScopeError carries the scope Slack named, what it was given and what to do", () => {
  const err = missingScopeError({ method: "conversations.history", needed: "groups:history", provided: "channels:history,users:read" });
  assert.equal(err.code, "missing_scope");
  assert.equal(err.needed, "groups:history");
  assert.equal(err.provided, "channels:history,users:read");
  assert.equal(err.method, "conversations.history");
  assert.match(err.next_action, /groups:history/);
  assert.match(err.next_action, /reinstall/i);

  const payload = missingScopePayload(err);
  assert.equal(payload.status, "error");
  assert.equal(payload.code, "missing_scope");
  assert.equal(payload.needed, "groups:history");
  assert.equal(payload.next_action, err.next_action);
});

test("missingScopeError does not invent a scope when Slack named none", () => {
  const err = missingScopeError({ method: "search.messages", needed: undefined, provided: undefined });
  assert.equal(err.needed, null);
  assert.equal(err.provided, null);
  assert.ok(!/undefined/.test(err.message + err.next_action));
});

test("each credential kind has its own description", () => {
  assert.match(describeCredentialKind("app"), /own Slack app/);
  assert.match(describeCredentialKind("session"), /browser session/);
  assert.equal(describeCredentialKind(null), "unknown");
});

// ---------- the docs say what the code does ----------

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const doc = (relPath) => readFileSync(join(ROOT, relPath), "utf8");

test("every document that tells a person to run the app setup uses the real command", () => {
  for (const relPath of ["README.md", "docs/SETUP.md", "docs/TROUBLESHOOTING.md", "docs/MIGRATING.md", ".github/SECURITY.md"]) {
    const text = doc(relPath);
    const mentions = [...text.matchAll(/npx -y @jtalk22\/slack-mcp --setup app[^\n`]*/g)].map((m) => m[0].trim());
    for (const mention of mentions) {
      assert.ok(
        mention === SETUP_APP_COMMAND || mention.startsWith(`${SETUP_APP_COMMAND} --write`) || mention.startsWith(`${SETUP_APP_COMMAND} `),
        `${relPath}: "${mention}"`
      );
    }
  }
  assert.ok(doc("docs/SETUP.md").includes(SETUP_APP_COMMAND));
});

test("the setup guide names the scopes --write adds, and how many conversation scopes there are", () => {
  const setup = doc("docs/SETUP.md");
  const conversationWrites = WRITE_SCOPES.filter((scope) => /^(channels|groups|im|mpim):write$/.test(scope));
  const singles = WRITE_SCOPES.filter((scope) => !conversationWrites.includes(scope));
  for (const scope of singles) assert.ok(setup.includes(`\`${scope}\``), `SETUP.md names ${scope}`);
  assert.equal(conversationWrites.length, 4, "the guide says four");
  assert.match(setup, /the four `:write` conversation scopes/);
});

test("the docs state the cap the code applies", async () => {
  const { APP_UNREAD_DEFAULT_CAP, APP_UNREAD_MAX_CAP } = await import("../lib/app-unreads.js");
  const setup = doc("docs/SETUP.md");
  assert.ok(setup.includes(`at most ${APP_UNREAD_DEFAULT_CAP} conversations by default`));
  assert.ok(setup.includes(`up to ${APP_UNREAD_MAX_CAP}`));
  assert.ok(doc("README.md").includes(`at most ${APP_UNREAD_DEFAULT_CAP} by default`) || doc("README.md").includes(`for at most ${APP_UNREAD_DEFAULT_CAP} conversations by default`));
});
