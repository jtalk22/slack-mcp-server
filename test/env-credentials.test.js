import { test } from "node:test";
import assert from "node:assert/strict";

import { envCredentials } from "../lib/token-store.js";

// envCredentials takes the environment as an argument, so these tests never
// read or change the environment the suite runs in.

test("this server's own names are read", () => {
  assert.deepEqual(
    envCredentials({ SLACK_TOKEN: "xoxc-own", SLACK_COOKIE: "xoxd-own" }),
    { token: "xoxc-own", cookie: "xoxd-own", source: "environment" }
  );
});

test("the names korotovsky/slack-mcp-server uses are read", () => {
  assert.deepEqual(
    envCredentials({ SLACK_MCP_XOXC_TOKEN: "xoxc-other", SLACK_MCP_XOXD_TOKEN: "xoxd-other" }),
    { token: "xoxc-other", cookie: "xoxd-other", source: "environment" }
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
