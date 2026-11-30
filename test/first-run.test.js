import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { buildFirstRunNote, describeStorage, takeFirstRunNote, _resetFirstRunForTests } from "../lib/first-run.js";
import { withFirstRunNote } from "../lib/handlers.js";

beforeEach(() => _resetFirstRunForTests());

const AUTO = { mode: "auto", keychain_available: true };
const ok = (extra = {}) => ({ content: [{ type: "text", text: JSON.stringify({ status: "ok", team: "Acme", token_source: "file", ...extra }) }] });
const payload = (result) => JSON.parse(result.content[0].text);

// A store that remembers, like the metadata file does.
function memory(initial = false) {
  let value = initial;
  return { shown: () => value, mark: () => { value = true; }, storage: () => AUTO };
}

test("the default install is told its credentials are in a file and the Keychain, and how to change that", () => {
  const where = describeStorage({ source: "chrome-auto", storage: AUTO });
  assert.match(where.stored_in, /~\/\.slack-mcp-tokens.*\.json, a file only your account can read, and the macOS Keychain\./);
  assert.match(where.change_it, /keychain-only/);
});

test("the path names the home directory as ~, never the account's real path", () => {
  const where = describeStorage({ source: "file", storage: AUTO });
  assert.ok(where.stored_in.startsWith("~/"));
  assert.doesNotMatch(where.stored_in, /\/Users\/|\/home\/|[A-Z]:\\/);
});

test("each storage mode is described as it is", () => {
  assert.match(describeStorage({ source: "keychain", storage: { mode: "keychain-only", keychain_available: true } }).stored_in, /Keychain only\. No credential file/);
  assert.equal(describeStorage({ source: "keychain", storage: { mode: "keychain-only", keychain_available: true } }).change_it, null);

  const fileOnly = describeStorage({ source: "file", storage: { mode: "file", keychain_available: true } });
  assert.doesNotMatch(fileOnly.stored_in, /and the macOS Keychain/);

  const noKeychain = describeStorage({ source: "file", storage: { mode: "auto", keychain_available: false } });
  assert.doesNotMatch(noKeychain.stored_in, /Keychain/);
  assert.equal(noKeychain.change_it, null, "no Keychain to move to on this platform");

  const env = describeStorage({ source: "environment", storage: AUTO });
  assert.match(env.stored_in, /environment variables\. This server keeps no copy\./);
  assert.equal(env.change_it, null);
});

test("the note carries the star line unless the operator opted out", () => {
  const withStar = buildFirstRunNote({ source: "file", storage: AUTO, env: {} });
  assert.match(withStar.star, /costs a star: https:\/\/github\.com\/jtalk22\/slack-mcp-server$/);
  assert.match(withStar.to_check_your_setup, /--doctor --security/);

  const optedOut = buildFirstRunNote({ source: "file", storage: AUTO, env: { SLACK_MCP_NO_UPSELL: "1" } });
  assert.equal(optedOut.star, undefined);
  assert.ok(optedOut.credentials_stored_in, "the storage facts are not an upsell and stay");
  assert.ok(optedOut.to_check_your_setup);
});

test("the note is handed out once per install", () => {
  const store = memory();
  assert.ok(takeFirstRunNote({ source: "file" }, { ...store, env: {} }));
  assert.equal(takeFirstRunNote({ source: "file" }, { ...store, env: {} }), null);

  // A new process on the same install: the in-memory flag is gone, the stored one is not.
  _resetFirstRunForTests();
  assert.equal(takeFirstRunNote({ source: "file" }, { ...store, env: {} }), null);
});

test("an install that was already told is never told again", () => {
  assert.equal(takeFirstRunNote({ source: "file" }, { ...memory(true), env: {} }), null);
});

test("a metadata file that cannot be read or written does not repeat the note within a process", () => {
  const broken = {
    shown: () => { throw new Error("EACCES"); },
    mark: () => { throw new Error("EROFS"); },
    storage: () => { throw new Error("no storage"); },
  };
  const first = takeFirstRunNote({ source: "environment" }, { ...broken, env: {} });
  assert.ok(first, "the note is still given");
  assert.ok(first.credentials_stored_in);
  assert.equal(takeFirstRunNote({ source: "environment" }, { ...broken, env: {} }), null);
});

test("the first successful health check carries the note, and the second does not", async () => {
  const store = memory();
  const take = (who) => takeFirstRunNote(who, { ...store, env: {} });
  const handler = withFirstRunNote(async () => ok(), take);

  const first = payload(await handler());
  assert.equal(first.status, "ok");
  assert.equal(first.team, "Acme", "the health check's own fields are kept");
  assert.ok(first.first_run.credentials_stored_in);

  const second = payload(await handler());
  assert.equal(second.first_run, undefined);
});

test("a failed health check never carries the note and never uses it up", async () => {
  const store = memory();
  const take = (who) => takeFirstRunNote(who, { ...store, env: {} });
  const failing = withFirstRunNote(async () => ({ content: [{ type: "text", text: JSON.stringify({ status: "error", code: "auth_failed" }) }], isError: true }), take);
  assert.equal(payload(await failing()).first_run, undefined);
  assert.equal(store.shown(), false, "still unshown, so the first success will carry it");

  const notOk = withFirstRunNote(async () => ({ content: [{ type: "text", text: JSON.stringify({ status: "unknown_age" }) }] }), take);
  assert.equal(payload(await notOk()).first_run, undefined);
  assert.equal(store.shown(), false);

  const working = withFirstRunNote(async () => ok({ token_source: "environment" }), take);
  const first = payload(await working());
  assert.match(first.first_run.credentials_stored_in, /environment variables/);
});

test("a result that is not JSON passes through untouched", async () => {
  const odd = { content: [{ type: "text", text: "not json" }] };
  const handler = withFirstRunNote(async () => odd, () => { throw new Error("must not be asked"); });
  assert.equal(await handler(), odd);
});
