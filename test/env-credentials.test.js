import { test } from "node:test";
import assert from "node:assert/strict";

import { envCredentials } from "../lib/token-store.js";

// envCredentials takes the environment as an argument, so these tests never
// read or change the environment the suite runs in.

test("this server's own names are read", () => {
  assert.deepEqual(
    envCredentials({ SLACK_TOKEN: "xoxc-own", SLACK_COOKIE: "xoxd-own" }),
    { token: "xoxc-own", cookie: "xoxd-own", kind: "session", source: "environment" }
  );
});

test("the names korotovsky/slack-mcp-server uses are read", () => {
  assert.deepEqual(
    envCredentials({ SLACK_MCP_XOXC_TOKEN: "xoxc-other", SLACK_MCP_XOXD_TOKEN: "xoxd-other" }),
    { token: "xoxc-other", cookie: "xoxd-other", kind: "session", source: "environment" }
  );
});

test("this server's own names win when both pairs are set", () => {
  const creds = envCredentials({
    SLACK_TOKEN: "xoxc-own",
    SLACK_COOKIE: "xoxd-own",
    SLACK_MCP_XOXC_TOKEN: "xoxc-other",
    SLACK_MCP_XOXD_TOKEN: "xoxd-other",
  });
  assert.equal(creds.token, "xoxc-own");
  assert.equal(creds.cookie, "xoxd-own");
});

test("a token under one name is never paired with a cookie under the other", () => {
  assert.equal(envCredentials({ SLACK_TOKEN: "xoxc-own", SLACK_MCP_XOXD_TOKEN: "xoxd-other" }), null);
  assert.equal(envCredentials({ SLACK_MCP_XOXC_TOKEN: "xoxc-other", SLACK_COOKIE: "xoxd-own" }), null);
});

test("half a pair, an empty value, or nothing at all is no credential", () => {
  assert.equal(envCredentials({ SLACK_MCP_XOXC_TOKEN: "xoxc-other" }), null);
  assert.equal(envCredentials({ SLACK_MCP_XOXC_TOKEN: "xoxc-other", SLACK_MCP_XOXD_TOKEN: "" }), null);
  assert.equal(envCredentials({ SLACK_TOKEN: "", SLACK_COOKIE: "" }), null);
  assert.equal(envCredentials({}), null);
});

test("a half-set own pair falls through to a complete pair under the other names", () => {
  const creds = envCredentials({
    SLACK_TOKEN: "xoxc-own",
    SLACK_MCP_XOXC_TOKEN: "xoxc-other",
    SLACK_MCP_XOXD_TOKEN: "xoxd-other",
  });
  assert.equal(creds.token, "xoxc-other");
  assert.equal(creds.cookie, "xoxd-other");
});

// ---------- app tokens (xoxp-, from the person's own Slack app) ----------

test("SLACK_MCP_XOXP_TOKEN is an app credential with no cookie", () => {
  assert.deepEqual(
    envCredentials({ SLACK_MCP_XOXP_TOKEN: "xoxp-app" }),
    { token: "xoxp-app", cookie: null, kind: "app", source: "environment" }
  );
});

test("SLACK_TOKEN alone is an app credential when its value is an app token", () => {
  assert.deepEqual(
    envCredentials({ SLACK_TOKEN: "xoxp-app" }),
    { token: "xoxp-app", cookie: null, kind: "app", source: "environment" }
  );
});

test("an app token under SLACK_TOKEN never takes the cookie beside it", () => {
  const creds = envCredentials({ SLACK_TOKEN: "xoxp-app", SLACK_COOKIE: "xoxd-own" });
  assert.equal(creds.kind, "app");
  assert.equal(creds.cookie, null, "the cookie is dropped, not sent with an app token");
});

test("an app token wins over the other server's session pair", () => {
  const creds = envCredentials({
    SLACK_MCP_XOXP_TOKEN: "xoxp-app",
    SLACK_MCP_XOXC_TOKEN: "xoxc-other",
    SLACK_MCP_XOXD_TOKEN: "xoxd-other",
  });
  assert.equal(creds.kind, "app");
  assert.equal(creds.token, "xoxp-app");
});

test("this server's own session pair still comes before an app token under the other name", () => {
  const creds = envCredentials({
    SLACK_TOKEN: "xoxc-own",
    SLACK_COOKIE: "xoxd-own",
    SLACK_MCP_XOXP_TOKEN: "xoxp-app",
  });
  assert.equal(creds.kind, "session");
  assert.equal(creds.token, "xoxc-own");
});

test("a half-set own pair falls through to an app token", () => {
  const creds = envCredentials({ SLACK_TOKEN: "xoxc-own", SLACK_MCP_XOXP_TOKEN: "xoxp-app" });
  assert.equal(creds.kind, "app");
  assert.equal(creds.token, "xoxp-app");
});

test("a value under SLACK_MCP_XOXP_TOKEN that is not an app token is not read", () => {
  assert.equal(envCredentials({ SLACK_MCP_XOXP_TOKEN: "xoxc-wrong-place" }), null);
  assert.equal(envCredentials({ SLACK_MCP_XOXP_TOKEN: "xoxb-a-bot" }), null);
  assert.equal(envCredentials({ SLACK_MCP_XOXP_TOKEN: "" }), null);
});

test("a bot token is never read, under any name", () => {
  assert.equal(envCredentials({ SLACK_MCP_XOXB_TOKEN: "xoxb-a-bot" }), null);
  assert.equal(envCredentials({ SLACK_TOKEN: "xoxb-a-bot" }), null);
});

test("an app token is never paired with a cookie from the other server's names", () => {
  const creds = envCredentials({ SLACK_MCP_XOXP_TOKEN: "xoxp-app", SLACK_MCP_XOXD_TOKEN: "xoxd-other" });
  assert.equal(creds.kind, "app");
  assert.equal(creds.cookie, null);
});

test("a session token with no cookie is no credential, whatever its name", () => {
  assert.equal(envCredentials({ SLACK_TOKEN: "xoxc-own" }), null);
  assert.equal(envCredentials({ SLACK_MCP_XOXC_TOKEN: "xoxc-other" }), null);
});
