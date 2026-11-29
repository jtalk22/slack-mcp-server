/**
 * Slack file URLs and file references.
 *
 * Two jobs, both about not trusting a string.
 *
 * 1. The host check. Reading a file means sending the session token and cookie
 *    to a URL, and that URL comes out of an API response or a model's tool
 *    argument. Credentials go to Slack and nowhere else, so every authenticated
 *    fetch asks `assertSlackUrl` first. The check runs on the parsed URL: the
 *    scheme must be https and the hostname must be a Slack host exactly, never
 *    a substring of the URL text.
 *
 * 2. The reference parser. `slack_get_file` and `slack_get_canvas` accept a bare
 *    file ID or a link to the file. A link is only read for the ID in its path,
 *    and only after its host passes the same check.
 */

// A file or canvas ID: "F" followed by uppercase letters and digits
// (for example F0BKBNW0B25).
const FILE_ID = /^F[A-Z0-9]{7,14}$/;

/**
 * True when `hostname` is files.slack.com, any *.slack.com host, slack-files.com
 * or any *.slack-files.com host.
 *
 * Every label must be non-empty, so ".slack.com" and "a..slack.com" fail.
 * A trailing dot fails too: this fails closed on forms nobody needs.
 */
export function isSlackFileHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  if (host.split(".").some((label) => label.length === 0)) return false;
  return (
    host === "files.slack.com" ||
    host.endsWith(".slack.com") ||
    host === "slack-files.com" ||
    host.endsWith(".slack-files.com")
  );
}

/** The error thrown when a URL may not receive Slack credentials. */
export class SlackUrlRefused extends Error {
  constructor(message, { host = null, reason = "host_not_allowed" } = {}) {
    super(message);
    this.name = "SlackUrlRefused";
    this.code = "file_url_refused";
    this.host = host;
    this.reason = reason;
  }
}

/**
 * Parse `input` and require that it may receive Slack credentials: https, a
 * Slack host, the default port, and no userinfo. Returns the parsed URL.
 * Throws SlackUrlRefused otherwise.
 *
 * The message names the host and never echoes the whole URL, because a query
 * string can carry a signed token.
 */
export function assertSlackUrl(input) {
  let url;
  try {
    url = new URL(String(input));
  } catch {
    throw new SlackUrlRefused("Refused to send Slack credentials: the file URL could not be parsed.", {
      reason: "unparseable",
    });
  }
  if (url.protocol !== "https:") {
    throw new SlackUrlRefused(
      `Refused to send Slack credentials over ${url.protocol.replace(/:$/, "")}: file URLs must be https.`,
      { host: url.hostname, reason: "not_https" }
    );
  }
  if (url.username || url.password) {
    throw new SlackUrlRefused("Refused to send Slack credentials to a URL that carries a username or password.", {
      host: url.hostname,
      reason: "userinfo",
    });
  }
  if (url.port && url.port !== "443") {
    throw new SlackUrlRefused(`Refused to send Slack credentials to ${url.hostname} on port ${url.port}.`, {
      host: url.hostname,
      reason: "port",
    });
  }
  if (!isSlackFileHost(url.hostname)) {
    throw new SlackUrlRefused(
      `Refused to send Slack credentials to ${url.hostname}: only files.slack.com, *.slack.com, slack-files.com and *.slack-files.com are allowed.`,
      { host: url.hostname, reason: "host_not_allowed" }
    );
  }
  return url;
}

/** True when `input` passes assertSlackUrl. */
export function isSlackUrl(input) {
  try {
    assertSlackUrl(input);
    return true;
  } catch {
    return false;
  }
}

function refError(code, message, nextAction) {
  return { ok: false, code, message, next_action: nextAction };
}

/**
 * Read a file or canvas reference.
 *
 * Accepts a bare ID, or a Slack link whose path holds the ID:
 *   https://<team>.slack.com/files/<user>/<file>/<name>
 *   https://<team>.slack.com/docs/<team_id>/<file>
 *   https://files.slack.com/files-pri/<team_id>-<file>/<name>
 * (also files-tmb and files-pub). A Slack-formatted `<url|label>` is unwrapped.
 *
 * @param {unknown} raw
 * @returns {{ok: true, id: string, source: "id"|"link"} | {ok: false, code: string, message: string, next_action: string}}
 */
export function parseSlackFileRef(raw) {
  let input = typeof raw === "string" ? raw.trim() : "";
  if (!input) {
    return refError(
      "missing_reference",
      "A file ID or a Slack link to the file is required.",
      "Pass an ID such as F0BKBNW0B25, or the file's Slack link."
    );
  }

  const wrapped = input.match(/^<([^>|]+)(?:\|[^>]*)?>$/);
  if (wrapped) input = wrapped[1].trim();

  if (FILE_ID.test(input)) return { ok: true, id: input, source: "id" };

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    return refError(
      "invalid_file_id",
      "That is neither a file ID (F followed by capital letters and digits) nor a link.",
      "Pass an ID such as F0BKBNW0B25, or the file's Slack link."
    );
  }

  let url;
  try {
    url = assertSlackUrl(input);
  } catch (error) {
    return refError(
      "invalid_file_link",
      `${error.message} Links are only read when they point at Slack.`,
      "Pass the file ID, or a link from your own workspace."
    );
  }

  const parts = url.pathname.split("/").filter(Boolean);
  const [area, second, third] = parts;
  let id = null;
  if ((area === "docs" || area === "files") && FILE_ID.test(third || "")) {
    id = third;
  } else if (area === "files-pri" || area === "files-tmb" || area === "files-pub") {
    const m = /^[TE][A-Z0-9]+-(F[A-Z0-9]{7,14})(?:-[A-Za-z0-9]+)?$/.exec(second || "");
    if (m && FILE_ID.test(m[1])) id = m[1];
  }
  if (!id) {
    return refError(
      "invalid_file_link",
      "No file ID was found in that link's path.",
      "Use a link of the form https://<team>.slack.com/files/<user>/<file> or /docs/<team_id>/<file>, or pass the ID."
    );
  }
  return { ok: true, id, source: "link" };
}
