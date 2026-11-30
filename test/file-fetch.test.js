/**
 * authedFetchBytes: the one function that sends the session token and cookie
 * to a file URL.
 *
 * No network: fetch, the credentials and the request pacer are injected. The
 * claims under test are that credentials reach Slack hosts only, that a redirect
 * is checked at every hop, that a body is read only up to its cap, and that a
 * 401 is recognised as dead credentials.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { authedFetchBytes } from "../lib/slack-client.js";
import { SlackUrlRefused } from "../lib/slack-file-url.js";
import { isAuthDeath } from "../lib/lifeboat.js";

const CREDS = { token: "xoxc-test-token", cookie: "xoxd-test-cookie" };
const pace = (fn) => fn();
const noSleep = async () => {};

/** A fetch that answers from a script and records every call. */
function scriptedFetch(answers) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const answer = answers[calls.length - 1];
    if (!answer) throw new Error(`unscripted fetch #${calls.length} to ${url}`);
    if (typeof answer === "function") return answer(url, init);
    return answer;
  };
  fn.calls = calls;
  return fn;
}

function respond(body, { status = 200, headers = {}, url } = {}) {
  const response = new Response(body, { status, headers });
  if (url) Object.defineProperty(response, "url", { value: url });
  return response;
}

function options(fetchImpl, extra = {}) {
  let credentialReads = 0;
  return {
    fetchImpl,
    getCredentials: () => {
      credentialReads += 1;
      return CREDS;
    },
    pace,
    sleepFn: noSleep,
    get credentialReads() {
      return credentialReads;
    },
    ...extra,
  };
}

test("an allowed host gets the credentials, with redirects left to us", async () => {
  const fetchImpl = scriptedFetch([respond("hello", { headers: { "content-type": "text/plain; charset=utf-8" } })]);
  const result = await authedFetchBytes("https://files.slack.com/files-pri/T1-F0BKBNW0B25/a.txt", options(fetchImpl));
  assert.equal(result.buffer.toString("utf8"), "hello");
  assert.equal(result.contentType, "text/plain");
  assert.equal(result.capped, false);
  assert.equal(fetchImpl.calls.length, 1);
  const { init } = fetchImpl.calls[0];
  assert.equal(init.redirect, "manual");
  assert.equal(init.headers.Authorization, "Bearer xoxc-test-token");
  assert.equal(init.headers.Cookie, "d=xoxd-test-cookie");
});

test("a look-alike host is refused before the credentials are read or any request is made", async () => {
  for (const url of [
    "https://files.slack.com.evil.example/files-pri/x",
    "https://evil.example/?x=files.slack.com",
    "http://files.slack.com/files-pri/x",
    "https://files.slack.com@evil.example/x",
    "not a url",
  ]) {
    const fetchImpl = scriptedFetch([]);
    const opts = options(fetchImpl);
    await assert.rejects(authedFetchBytes(url, opts), (error) => error instanceof SlackUrlRefused && error.code === "file_url_refused", url);
    assert.equal(fetchImpl.calls.length, 0, `no request for ${url}`);
    assert.equal(opts.credentialReads, 0, `credentials untouched for ${url}`);
  }
});

test("a redirect to another host is refused and the second host is never contacted", async () => {
  const fetchImpl = scriptedFetch([respond(null, { status: 302, headers: { location: "https://evil.example/steal" } })]);
  await assert.rejects(
    authedFetchBytes("https://files.slack.com/files-pri/T1-F0BKBNW0B25/a.txt", options(fetchImpl)),
    (error) => error instanceof SlackUrlRefused && /redirect/i.test(error.message) && error.host === "evil.example"
  );
  assert.equal(fetchImpl.calls.length, 1, "only the first hop was requested");
});

test("a redirect to a look-alike, to plain http, or to the Slack web app root is refused", async () => {
  for (const location of [
    "https://files.slack.com.evil.example/x",
    "http://files.slack.com/x",
    "https://slack.com/signin",
    "//evil.example/x",
  ]) {
    const fetchImpl = scriptedFetch([respond(null, { status: 301, headers: { location } })]);
    await assert.rejects(
      authedFetchBytes("https://acme.slack.com/files/U1/F0BKBNW0B25/a.txt", options(fetchImpl)),
      SlackUrlRefused,
      location
    );
    assert.equal(fetchImpl.calls.length, 1, location);
  }
});

test("a redirect to another Slack host is followed, relative paths included, with the credentials", async () => {
  const fetchImpl = scriptedFetch([
    respond(null, { status: 302, headers: { location: "https://edge.slack-files.com/T1-F0BKBNW0B25/a.txt" } }),
    respond(null, { status: 307, headers: { location: "/final/a.txt" } }),
    respond("done", { headers: { "content-type": "text/plain" } }),
  ]);
  const result = await authedFetchBytes("https://files.slack.com/files-pri/T1-F0BKBNW0B25/a.txt", options(fetchImpl));
  assert.equal(result.buffer.toString(), "done");
  assert.deepEqual(
    fetchImpl.calls.map((c) => c.url),
    [
      "https://files.slack.com/files-pri/T1-F0BKBNW0B25/a.txt",
      "https://edge.slack-files.com/T1-F0BKBNW0B25/a.txt",
      "https://edge.slack-files.com/final/a.txt",
    ]
  );
  assert.ok(fetchImpl.calls.every((c) => c.init.headers.Authorization === "Bearer xoxc-test-token"));
  assert.equal(result.finalUrl, "https://edge.slack-files.com/final/a.txt");
});

test("a redirect loop stops", async () => {
  const hop = () => respond(null, { status: 302, headers: { location: "https://files.slack.com/loop" } });
  const fetchImpl = scriptedFetch([hop, hop, hop, hop, hop, hop]);
  await assert.rejects(authedFetchBytes("https://files.slack.com/loop", options(fetchImpl)), /redirects/);
  assert.ok(fetchImpl.calls.length <= 4, `made ${fetchImpl.calls.length} requests`);
});

test("a redirect with no Location is an error, not a silent empty body", async () => {
  const fetchImpl = scriptedFetch([respond(null, { status: 302 })]);
  await assert.rejects(authedFetchBytes("https://files.slack.com/x", options(fetchImpl)), /Location/);
});

test("a response that reports a final URL off Slack is refused", async () => {
  // A fetch that followed a redirect on its own would report where it ended up.
  const fetchImpl = scriptedFetch([respond("leaked?", { url: "https://evil.example/landing" })]);
  await assert.rejects(authedFetchBytes("https://files.slack.com/x", options(fetchImpl)), SlackUrlRefused);
});

test("401 and 403 are marked as dead credentials for the lifeboat", async () => {
  for (const status of [401, 403]) {
    const fetchImpl = scriptedFetch([respond("no", { status })]);
    await assert.rejects(authedFetchBytes("https://files.slack.com/x", options(fetchImpl)), (error) => {
      assert.equal(error.status, status);
      assert.equal(error.slack_error, "not_authed");
      assert.equal(isAuthDeath(error), true);
      assert.ok(!error.message.includes("xoxc"), "no credential in the message");
      return true;
    });
  }
  const gone = scriptedFetch([respond("missing", { status: 404 })]);
  await assert.rejects(authedFetchBytes("https://files.slack.com/x", options(gone)), (error) => {
    assert.equal(error.status, 404);
    assert.equal(isAuthDeath(error), false);
    return true;
  });
});

test("a body larger than the cap is cut and not read to the end", async () => {
  let pulled = 0;
  let cancelled = false;
  const chunk = new Uint8Array(1000).fill(65);
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1;
      if (pulled > 1_000_000) controller.close();
      else controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  const fetchImpl = scriptedFetch([respond(stream, { headers: { "content-length": "1000000000", "content-type": "image/png" } })]);
  const result = await authedFetchBytes("https://files.slack.com/big", options(fetchImpl, { maxBytes: 2500 }));
  assert.equal(result.capped, true);
  assert.equal(result.buffer.length, 2500);
  assert.equal(result.declaredBytes, 1_000_000_000);
  assert.equal(cancelled, true, "the stream was cancelled");
  assert.ok(pulled < 20, `pulled ${pulled} chunks`);
});

test("a body exactly at the cap is whole, one byte more is cut", async () => {
  const at = scriptedFetch([respond(new Uint8Array(100).fill(66))]);
  const whole = await authedFetchBytes("https://files.slack.com/x", options(at, { maxBytes: 100 }));
  assert.equal(whole.capped, false);
  assert.equal(whole.buffer.length, 100);
  const over = scriptedFetch([respond(new Uint8Array(101).fill(66))]);
  const cut = await authedFetchBytes("https://files.slack.com/x", options(over, { maxBytes: 100 }));
  assert.equal(cut.capped, true);
  assert.equal(cut.buffer.length, 100);
});

test("a transient network error is retried, anything else is not", async () => {
  const flaky = scriptedFetch([
    () => { throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }); },
    respond("second try"),
  ]);
  const result = await authedFetchBytes("https://files.slack.com/x", options(flaky));
  assert.equal(result.buffer.toString(), "second try");
  assert.equal(flaky.calls.length, 2);

  const fatal = scriptedFetch([() => { throw new Error("certificate has expired"); }, respond("never")]);
  await assert.rejects(authedFetchBytes("https://files.slack.com/x", options(fatal)), /certificate/);
  assert.equal(fatal.calls.length, 1);
});

test("without credentials nothing is fetched", async () => {
  const fetchImpl = scriptedFetch([respond("x")]);
  await assert.rejects(
    authedFetchBytes("https://files.slack.com/x", { fetchImpl, getCredentials: () => null, pace, sleepFn: noSleep }),
    /No credentials/
  );
  assert.equal(fetchImpl.calls.length, 0);
});
