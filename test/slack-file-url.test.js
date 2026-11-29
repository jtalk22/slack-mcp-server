/**
 * The host check and the file reference parser.
 *
 * Reading a file sends the session token and cookie to a URL, so the check on
 * that URL is the control. Every test here is a way to make a URL that is not
 * Slack's read as Slack's: look-alike hosts, a host hidden in a path or query,
 * userinfo, a plain-http scheme, a port.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSlackFileHost,
  assertSlackUrl,
  isSlackUrl,
  parseSlackFileRef,
  SlackUrlRefused,
} from "../lib/slack-file-url.js";

const ALLOWED = [
  "https://files.slack.com/files-pri/T0123ABCD-F0BKBNW0B25/report.txt",
  "https://acme.slack.com/files/U0123ABCD/F0BKBNW0B25/report.txt",
  "https://acme.enterprise.slack.com/docs/T0123ABCD/F0BKBNW0B25",
  "https://FILES.SLACK.COM/files-pri/x",
  "https://slack-files.com/T0123ABCD-F0BKBNW0B25-abc",
  "https://edge.slack-files.com/T0123ABCD-F0BKBNW0B25-abc",
  "https://files.slack.com:443/x",
];

const LOOK_ALIKES = [
  ["files.slack.com.evil.example as a suffix label", "https://files.slack.com.evil.example/files-pri/x"],
  ["the Slack host only in the query", "https://evil.example/?x=files.slack.com"],
  ["the Slack host only in the path", "https://evil.example/files.slack.com/x"],
  ["the Slack host only in the fragment", "https://evil.example/#files.slack.com"],
  ["plain http", "http://files.slack.com/files-pri/x"],
  ["userinfo that spells a Slack host in front of another", "https://files.slack.com@evil.example/x"],
  ["userinfo in front of a real Slack host", "https://user:pass@files.slack.com/x"],
  ["a backslash that turns the Slack host into a path", "https://evil.example\\@files.slack.com/x"],
  ["slack.com as a label of another domain", "https://slack.com.evil.example/x"],
  ["a domain that merely ends in the letters", "https://notslack.com/x"],
  ["a domain that merely ends in slack-files.com", "https://evilslack-files.com/x"],
  ["a different TLD", "https://files.slack.net/x"],
  ["a non-default port on a Slack host", "https://files.slack.com:8443/x"],
  ["an empty first label", "https://.slack.com/x"],
  ["an empty middle label", "https://a..slack.com/x"],
  ["a trailing dot", "https://files.slack.com./x"],
  ["a percent-encoded dot that decodes to a look-alike", "https://files.slack.com%2eevil.example/x"],
  ["an IP address", "https://127.0.0.1/files.slack.com"],
  ["a file URL", "file:///etc/passwd"],
  ["a javascript URL", "javascript:alert(1)//files.slack.com"],
  ["bare slack.com, which is the web app and not a file host", "https://slack.com/x"],
  ["not a URL at all", "files.slack.com/x"],
];

test("Slack hosts pass", () => {
  for (const url of ALLOWED) {
    assert.equal(isSlackUrl(url), true, url);
    assert.doesNotThrow(() => assertSlackUrl(url), url);
  }
});

test("look-alike hosts and unsafe forms are refused with a named error", () => {
  for (const [why, url] of LOOK_ALIKES) {
    assert.equal(isSlackUrl(url), false, `${why}: ${url}`);
    assert.throws(
      () => assertSlackUrl(url),
      (error) => error instanceof SlackUrlRefused && error.code === "file_url_refused",
      `${why}: ${url}`
    );
  }
});

test("a refusal names the host and never echoes the query string", () => {
  try {
    assertSlackUrl("https://evil.example/path?token=xoxc-secret-value");
    assert.fail("should have thrown");
  } catch (error) {
    assert.match(error.message, /evil\.example/);
    assert.ok(!error.message.includes("xoxc-secret-value"));
    assert.equal(error.host, "evil.example");
  }
});

test("isSlackFileHost judges a hostname, not a string that contains one", () => {
  assert.equal(isSlackFileHost("files.slack.com"), true);
  assert.equal(isSlackFileHost("a.b.slack.com"), true);
  assert.equal(isSlackFileHost("slack-files.com"), true);
  assert.equal(isSlackFileHost("x.slack-files.com"), true);
  assert.equal(isSlackFileHost("files.slack.com.evil.example"), false);
  assert.equal(isSlackFileHost("slack.com"), false);
  assert.equal(isSlackFileHost(""), false);
  assert.equal(isSlackFileHost(undefined), false);
});

test("a bare file ID is accepted", () => {
  assert.deepEqual(parseSlackFileRef("F0BKBNW0B25"), { ok: true, id: "F0BKBNW0B25", source: "id" });
  assert.deepEqual(parseSlackFileRef("  F0BKBNW0B25\n"), { ok: true, id: "F0BKBNW0B25", source: "id" });
});

test("links to files, canvases and file URLs give their ID", () => {
  const cases = [
    ["https://acme.slack.com/files/U0123ABCD/F0BKBNW0B25/report.txt", "F0BKBNW0B25"],
    ["https://acme.slack.com/files/U0123ABCD/F0BKBNW0B25", "F0BKBNW0B25"],
    ["https://acme.slack.com/docs/T0123ABCD/F0BKBNW0B25", "F0BKBNW0B25"],
    ["https://app.slack.com/docs/T0123ABCD/F0BKBNW0B25?focus_section_id=temp:C:abc", "F0BKBNW0B25"],
    ["https://files.slack.com/files-pri/T0123ABCD-F0BKBNW0B25/download/a.png", "F0BKBNW0B25"],
    ["https://files.slack.com/files-tmb/T0123ABCD-F0BKBNW0B25-0a1b2c3d4e/a_360.png", "F0BKBNW0B25"],
    ["<https://acme.slack.com/docs/T0123ABCD/F0BKBNW0B25|My canvas>", "F0BKBNW0B25"],
  ];
  for (const [link, id] of cases) {
    const parsed = parseSlackFileRef(link);
    assert.equal(parsed.ok, true, link);
    assert.equal(parsed.id, id, link);
    assert.equal(parsed.source, "link");
  }
});

test("a link on a host that is not Slack is refused, even with a good ID in it", () => {
  for (const link of [
    "https://evil.example/files/U0123ABCD/F0BKBNW0B25/x",
    "https://files.slack.com.evil.example/files/U0123ABCD/F0BKBNW0B25/x",
    "https://evil.example/?u=https://acme.slack.com/docs/T0123ABCD/F0BKBNW0B25",
    "http://acme.slack.com/docs/T0123ABCD/F0BKBNW0B25",
  ]) {
    const parsed = parseSlackFileRef(link);
    assert.equal(parsed.ok, false, link);
    assert.equal(parsed.code, "invalid_file_link", link);
  }
});

test("an ID in the query string or the wrong part of the path is not read", () => {
  for (const link of [
    "https://acme.slack.com/archives/C0123ABCD/p1700000000000100?file=F0BKBNW0B25",
    "https://acme.slack.com/messages/F0BKBNW0B25",
    "https://acme.slack.com/docs/T0123ABCD",
    "https://acme.slack.com/files/U0123ABCD",
    "https://files.slack.com/files-pri/not-an-id/x",
  ]) {
    const parsed = parseSlackFileRef(link);
    assert.equal(parsed.ok, false, link);
    assert.equal(parsed.code, "invalid_file_link", link);
  }
});

test("things that are neither an ID nor a link are refused, not passed to Slack as they are", () => {
  for (const [input, code] of [
    ["", "missing_reference"],
    ["   ", "missing_reference"],
    [undefined, "missing_reference"],
    [null, "missing_reference"],
    [42, "missing_reference"],
    ["f0bkbnw0b25", "invalid_file_id"],
    ["U0BKBNW0B25", "invalid_file_id"],
    ["F123", "invalid_file_id"],
    ["F0BKBNW0B25 and something else", "invalid_file_id"],
    ["../../etc/passwd", "invalid_file_id"],
  ]) {
    const parsed = parseSlackFileRef(input);
    assert.equal(parsed.ok, false, String(input));
    assert.equal(parsed.code, code, String(input));
  }
});
