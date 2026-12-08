/**
 * Setting up your own Slack app: the steps, the hidden prompt for the token,
 * the check against Slack, and what the token can and cannot do.
 *
 * The wizard (scripts/setup-wizard.js) calls this for `--setup app` and for the
 * two places the ordinary wizard offers it. Everything that touches the
 * terminal, Slack or storage is passed in, so the whole flow runs against
 * fakes in test/app-setup.test.js, and no token is ever printed by this file:
 * what it prints about a token is whether Slack accepted it.
 */

import { appCreateUrl, appManifest, isAppToken, isRotatingAppToken, parseScopes, scopeReport, SETUP_APP_COMMAND, WRITE_SCOPES } from "./slack-app.js";
import { WRITE_PATH_TOOLS } from "./tools.js";

const API_APPS_URL = "https://api.slack.com/apps";

/**
 * auth.test for either kind of credential. A cookie is sent only when there is
 * one. For an OAuth token Slack reports the granted scopes in the
 * `x-oauth-scopes` response header; `scopes` is null when it sent none.
 *
 * @returns {Promise<{ valid: boolean, error?: string, user?: string, team?: string, userId?: string, scopes?: string[]|null }>}
 */
export async function authTest({ token, cookie = null, url = "https://slack.com/api/auth.test", fetchImpl = fetch }) {
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        ...(cookie ? { "Cookie": `d=${cookie}` } : {}),
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({}),
    });
    const result = await response.json();
    if (!result.ok) return { valid: false, error: result.error || "auth.test_failed" };
    return {
      valid: true,
      user: result.user,
      team: result.team,
      ...(result.team_id ? { teamId: result.team_id } : {}),
      userId: result.user_id,
      scopes: parseScopes(response.headers?.get?.("x-oauth-scopes") ?? null),
    };
  } catch (e) {
    return { valid: false, error: e.message };
  }
}

/**
 * Read one secret from the terminal without echoing it.
 *
 * On a terminal the keys are read raw and nothing is written back. On a pipe
 * (a script, a test) one line is read; nothing is echoed there either, because
 * nothing is typed. Ctrl+C cancels and rejects with `code: "cancelled"`.
 *
 * @param {object} options
 * @param {string} options.prompt
 * @param {NodeJS.ReadStream} [options.input]
 * @param {{ write: (text: string) => unknown }} [options.output]
 * @returns {Promise<string>}
 */
export function readSecret({ prompt, input = process.stdin, output = process.stdout }) {
  return new Promise((resolve, reject) => {
    output.write(prompt);
    input.setEncoding?.("utf8");

    let value = "";
    let settled = false;
    const tty = Boolean(input.isTTY);

    const finish = (settle, result) => {
      if (settled) return;
      settled = true;
      input.removeListener("data", onData);
      input.removeListener("end", onEnd);
      if (tty) input.setRawMode(false);
      input.pause();
      // A paused pipe still holds the process open when whoever started us keeps
      // the other end open (a script, a harness). Nothing here wants stdin again.
      input.unref?.();
      output.write("\n");
      settle(result);
    };

    // A pasted block can arrive with bracketed-paste markers or carry arrow
    // keys; neither is part of the secret.
    const clean = (chunk) => String(chunk).replace(/\u001b\[(?:20[01]~|[0-9;]*[A-Za-z~])/g, "");

    function onData(chunk) {
      for (const ch of clean(chunk)) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish(resolve, value.trim());
        if (ch === "\u0003") {
          const cancelled = new Error("cancelled");
          cancelled.code = "cancelled";
          return finish(reject, cancelled);
        }
        if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (ch >= " ") value += ch;
      }
    }

    function onEnd() {
      finish(resolve, value.trim());
    }

    input.ref?.();
    if (tty) input.setRawMode(true);
    input.on("data", onData);
    input.on("end", onEnd);
    input.resume();
  });
}

/** The manifest as JSON a person can paste into "From a manifest". */
export function manifestText(options = {}) {
  return JSON.stringify(appManifest(options), null, 2);
}

/**
 * The steps, as lines to print. Nothing here is a secret: the manifest names
 * scopes, and the link is the manifest in a URL.
 */
export function appSetupLines({ write = false } = {}) {
  const lines = [
    "Connect with your own Slack app",
    "A user token from an app you create in your own workspace. It does not expire,",
    "needs no Chrome and no cookie, works on any operating system, and can do only",
    "what its scopes allow. Slack enforces that, not this server.",
    "",
    "1. Open this link. It fills in the app for you:",
    "",
    `   ${appCreateUrl({ write })}`,
    "",
    `   If the link does not fill in the form, open ${API_APPS_URL}, choose Create New App,`,
    "   then From a manifest, and paste this:",
    "",
    ...manifestText({ write }).split("\n").map((line) => `   ${line}`),
    "",
    "2. Pick your workspace, then click Next, then Create and Install.",
    "3. Slack opens a window that asks for permission. Click Allow.",
    "4. Click Go to App Settings, open OAuth & Permissions in the sidebar and copy the",
    "   User OAuth Token (Slack's newer screens call it the Workspace token).",
    "   It starts with xoxp-.",
    "   If Slack shows Create in place of Create and Install, click it, then",
    "   Install to Workspace, then Allow.",
    "",
    write
      ? `This app can also write: it adds ${WRITE_SCOPES.join(", ")}.`
      : "This app is read-only: it has no write scope, so the seven write tools cannot work, whatever a model asks for.",
    write
      ? `For the read-only app, run \`${SETUP_APP_COMMAND}\` without --write.`
      : `For the write tools too, run \`${SETUP_APP_COMMAND} --write\`.`,
    "Some workspaces need an admin to approve a new app. If Allow is not offered, ask one, then run this again.",
    "",
  ];
  return lines;
}

/**
 * What the granted scopes mean for the tools on offer, as lines to print.
 *
 * Write tools missing from a read-only app are the design, so they are said
 * that way. Anything else missing is a scope to add.
 */
export function scopeSummaryLines({ scopes, toolNames }) {
  if (scopes === null) {
    return ["Slack did not report this token's scopes, so no tool is marked as missing one."];
  }
  const lines = [`Granted scopes (${scopes.length}): ${scopes.join(", ") || "none"}`];
  const report = scopeReport(toolNames, scopes);
  const missing = report.tools_missing_scopes;
  const writeTools = new Set(WRITE_PATH_TOOLS);
  const missingNames = Object.keys(missing);
  if (missingNames.length === 0) {
    lines.push(`All ${toolNames.length} tools have their scopes.`);
    return lines;
  }
  const readOnlyBecauseDesigned = missingNames.every((name) => writeTools.has(name));
  lines.push(`${report.tools_ready} of ${toolNames.length} tools have their scopes. These do not:`);
  for (const name of missingNames) lines.push(`  ${name} needs ${missing[name].join(", ")}`);
  lines.push(
    readOnlyBecauseDesigned
      ? "That is how a read-only app is meant to look. Run setup again with --write to add them."
      : "Add the missing scopes under OAuth & Permissions, then reinstall the app."
  );
  return lines;
}

/** What to say about a token that is not an app token, by what it looks like. */
export function wrongTokenMessage(token) {
  if (!token) return "Nothing was entered.";
  if (/^(?:xoxb-|xoxe\.xoxb-)/.test(token)) {
    return "That is a bot token (xoxb-). A bot acts as the app, not as you. Copy the User OAuth Token instead, which starts with xoxp-.";
  }
  if (/^xoxe-/.test(token)) {
    return "That is an OAuth refresh token (xoxe-), not the User OAuth Token. Paste the access token (xoxp- or xoxe.xoxp-) first.";
  }
  if (/^xox[cd]-/.test(token)) {
    return "That is a browser-session credential, not an app token. Run the setup without `app` to use it, or copy the User OAuth Token (xoxp-) from your app.";
  }
  return "A User OAuth Token starts with xoxp- (or xoxe.xoxp- when rotation is enabled). Open OAuth & Permissions in your app and copy the one labelled User OAuth Token.";
}

/** What a failed auth.test means for an app token, in a sentence. */
export function rejectedTokenMessage(error) {
  if (error === "invalid_auth" || error === "not_authed") {
    return "Slack does not accept that token. Copy the User OAuth Token again, in full, from OAuth & Permissions.";
  }
  if (error === "token_revoked" || error === "account_inactive") {
    return `Slack says the token is no longer valid (${error}). Reinstall the app and copy the new User OAuth Token.`;
  }
  if (error === "workspace_mismatch") {
    return "This token belongs to a different Slack workspace than SLACK_MCP_TEAM_ID. Provide a User OAuth Token from the configured workspace or update SLACK_MCP_TEAM_ID.";
  }
  return `Slack could not check the token (${error}). Check your network and try again.`;
}

/**
 * The whole app path: print the steps, read the token without echo, check it
 * with Slack, say what it can do, store it.
 *
 * @param {object} io
 * @param {boolean} [io.write]
 * @param {(prompt: string) => Promise<string>} io.ask  hidden input
 * @param {(token: string) => Promise<{ valid: boolean, error?: string, user?: string, team?: string, scopes?: string[]|null }>} io.validate
 * @param {(token: string) => boolean} io.save  true when the token was stored
 * @param {(line?: string) => void} io.print
 * @param {string[]} io.toolNames  the tools this server is advertising
 * @returns {Promise<boolean>} true when the token was checked and stored
 */
export async function runAppSetup({ write = false, ask, validate, save, saveOAuthGrant = null, print, toolNames }) {
  for (const line of appSetupLines({ write })) print(line);

  let token;
  try {
    token = await ask("Paste the User OAuth Token (typing is hidden): ");
  } catch (e) {
    if (e?.code === "cancelled") {
      print("Cancelled. Nothing was saved.");
      return false;
    }
    throw e;
  }
  print(token ? `Received ${token.length} characters.` : "Nothing received.");

  if (!isAppToken(token)) {
    print(wrongTokenMessage(token));
    return false;
  }

  print("Checking with Slack...");
  const checked = await validate(token);
  if (!checked.valid) {
    print(`Slack did not accept the token: ${checked.error}`);
    print(rejectedTokenMessage(checked.error));
    return false;
  }
  print(`Workspace: ${checked.team}`);
  print(`User: ${checked.user}`);
  for (const line of scopeSummaryLines({ scopes: checked.scopes ?? null, toolNames })) print(line);

  const savedOk = await save(token);
  if (!savedOk) return false;

  if (isRotatingAppToken(token) && typeof saveOAuthGrant === "function") {
    print();
    print("This is a rotating User OAuth Token (xoxe.xoxp-, expires in 12 hours).");
    print("Optional: enter your app's Refresh Token (xoxe-1-...) and Client ID to rotate automatically (press Enter to skip).");
    try {
      const refreshToken = await ask("Paste Refresh Token (xoxe-..., Enter to skip): ");
      if (refreshToken) {
        const clientId = await ask("Paste App Client ID: ");
        const clientSecret = await ask("Paste App Client Secret (Enter to skip for PKCE): ");
        if (clientId) {
          await saveOAuthGrant({ refreshToken, clientId, clientSecret: clientSecret || null });
          print("Saved OAuth rotation grant for automatic 12-hour refresh.");
        }
      }
    } catch (e) {
      if (e?.code !== "cancelled") throw e;
    }
  }

  return true;
}
