/**
 * Your own Slack app: the manifest, the link that creates it, and what each
 * tool needs from it.
 *
 * The second way to connect, beside the browser session. A person creates a
 * private Slack app in their own workspace from this manifest and installs it;
 * Slack then shows a user token (`xoxp-`). That token acts as the person, like
 * the session does, with three differences that matter:
 *
 *   - it does not expire (token rotation is off in the manifest), so nothing
 *     has to be refreshed from a browser;
 *   - it can do only what its scopes allow, and Slack enforces that, so the
 *     read-only manifest cannot write whatever this server or a model does;
 *   - Slack treats it as an app built by its own workspace, with the ordinary
 *     documented rate limits.
 *
 * One source for all of it: the setup wizard builds its link from here, the
 * health check reads its scope table from here, and the docs are checked
 * against it by test/slack-app.test.js.
 */

/** The command that stores an app token. */
export const SETUP_APP_COMMAND = "npx -y @jtalk22/slack-mcp --setup app";

/**
 * Whether a token is a user token from a Slack app (`xoxp-` or rotating
 * `xoxe.xoxp-`).
 *
 * The prefix is the only test. It is also what decides, everywhere else, that
 * the credential carries no cookie: a browser session (`xoxc-`) cannot work
 * without its cookie, and an app token is never sent with one.
 */
export function isAppToken(token) {
  return typeof token === "string" && /^(?:xoxp-|xoxe\.xoxp-)/.test(token);
}

/** Whether an app user token uses Slack OAuth token rotation (`xoxe.xoxp-`). */
export function isRotatingAppToken(token) {
  return typeof token === "string" && /^xoxe\.xoxp-/.test(token);
}

/** User scopes the read tools need. */
export const READ_SCOPES = Object.freeze([
  "channels:history",
  "groups:history",
  "im:history",
  "mpim:history",
  "channels:read",
  "groups:read",
  "im:read",
  "mpim:read",
  "users:read",
  "users:read.email",
  "search:read",
  "files:read",
]);

/** User scopes the write tools add. */
export const WRITE_SCOPES = Object.freeze([
  "chat:write",
  "reactions:write",
  "files:write",
  "channels:write",
  "groups:write",
  "im:write",
  "mpim:write",
]);

/**
 * The manifest Slack creates the app from.
 *
 * @param {{ write?: boolean }} [options] include the write scopes
 */
export function appManifest({ write = false } = {}) {
  return {
    display_information: {
      name: "Slack MCP (your own app)",
      description: "Lets the slack-mcp server on your machine read Slack as you.",
      background_color: "#1D1C1D",
    },
    oauth_config: {
      scopes: {
        user: write ? [...READ_SCOPES, ...WRITE_SCOPES] : [...READ_SCOPES],
      },
    },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

/** The link that opens Slack's "create an app" page with the manifest filled in. */
export function appCreateUrl(options = {}) {
  const manifest = encodeURIComponent(JSON.stringify(appManifest(options)));
  return `https://api.slack.com/apps?new_app=1&manifest_json=${manifest}`;
}

// ============ What each tool needs ============

const CONVERSATION_READ = ["channels:read", "groups:read", "im:read", "mpim:read"];
const HISTORY = ["channels:history", "groups:history", "im:history", "mpim:history"];

/**
 * The user scopes each tool needs, by tool name. A tool that makes no Slack
 * call maps to an empty list. Every tool in lib/tools.js has an entry, and
 * test/slack-app.test.js fails when one is added without it.
 *
 * Coarse on purpose: a conversation tool lists the scope for every
 * conversation type, because the tool can be pointed at any of them. Whoever
 * made the app from the manifest has them all. For anyone who made it by hand,
 * a call Slack refuses names the one scope it needed (`missing_scope`).
 *
 * The `*:read` scopes appear on every tool that labels authors, because the
 * label for a colleague in a channel comes from conversations.info. Without
 * the scope the call still works and the author reads as `unknown`, which is
 * untrusted: a worse answer, not a failed one.
 */
export const TOOL_SCOPES = Object.freeze({
  slack_token_status: [],
  slack_health_check: [],
  slack_refresh_tokens: [],
  slack_list_conversations: [...CONVERSATION_READ, "users:read"],
  slack_conversations_history: [...HISTORY, ...CONVERSATION_READ, "users:read"],
  slack_get_full_conversation: [...HISTORY, ...CONVERSATION_READ, "users:read"],
  slack_search_messages: ["search:read", ...CONVERSATION_READ, "users:read"],
  slack_users_info: ["users:read", "users:read.email"],
  slack_send_message: ["chat:write", "im:write"],
  slack_upload_file: ["files:write", "im:write"],
  // chat.update and chat.delete need chat:write. Both read the target first
  // (conversations.history, or conversations.replies for a thread reply) to
  // check it is the signed-in user's own, so they need the history scopes too.
  slack_update_message: ["chat:write", ...HISTORY],
  slack_delete_message: ["chat:write", ...HISTORY],
  slack_get_thread: [...HISTORY, ...CONVERSATION_READ, "users:read"],
  slack_get_file: ["files:read", ...CONVERSATION_READ, "users:read"],
  slack_get_canvas: ["files:read", ...CONVERSATION_READ, "users:read"],
  slack_list_users: ["users:read"],
  slack_add_reaction: ["reactions:write"],
  slack_remove_reaction: ["reactions:write"],
  slack_conversations_mark: ["channels:write", "groups:write", "im:write", "mpim:write"],
  // An app token has no unread numbers in conversations.list, so the unread
  // count is built from users.conversations, conversations.info and
  // conversations.history (lib/app-unreads.js).
  slack_conversations_unreads: [...CONVERSATION_READ, ...HISTORY, "users:read"],
  slack_users_search: ["users:read", "users:read.email"],
  slack_workflow_save: [],
  slack_workflows: [],
  slack_catch_me_up: [...CONVERSATION_READ, ...HISTORY, "users:read"],
  slack_session_report: [],
});

/** Turn `x-oauth-scopes` (or any list) into an array; null when Slack said nothing. */
export function parseScopes(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(String);
  if (value instanceof Set) return [...value].map(String);
  return String(value).split(",").map((scope) => scope.trim()).filter(Boolean);
}

/**
 * The scopes a tool needs that the token does not have.
 *
 * Throws for a name that is not in TOOL_SCOPES: an empty answer for an unknown
 * tool would read as "nothing missing".
 */
export function missingScopesFor(toolName, grantedScopes) {
  if (!Object.hasOwn(TOOL_SCOPES, toolName)) {
    throw new Error(`No scope entry for tool "${toolName}". Add it to TOOL_SCOPES in lib/slack-app.js.`);
  }
  const granted = new Set(parseScopes(grantedScopes) || []);
  return TOOL_SCOPES[toolName].filter((scope) => !granted.has(scope));
}

/**
 * For a list of tool names, which ones lack a scope and which ones.
 * `granted` null means Slack did not report scopes, and nothing is claimed.
 */
export function scopeReport(toolNames, granted) {
  const scopes = parseScopes(granted);
  if (scopes === null) {
    return { reported: false, tools_missing_scopes: null, tools_ready: null };
  }
  const missing = {};
  for (const name of toolNames) {
    const lacking = missingScopesFor(name, scopes);
    if (lacking.length) missing[name] = lacking;
  }
  return {
    reported: true,
    tools_missing_scopes: missing,
    tools_ready: toolNames.length - Object.keys(missing).length,
  };
}

// ============ What goes wrong, in words a person can act on ============

/** Slack's answers to a token that no longer works. */
export const APP_AUTH_ERRORS = new Set([
  "invalid_auth",
  "token_revoked",
  "account_inactive",
  "not_authed",
  "token_expired",
]);

/**
 * The error for an app token Slack no longer accepts.
 *
 * Nothing is refreshed from Chrome: the session path is not this credential's
 * to heal, and a browser session saved over an app token would change who the
 * server acts as without anyone choosing it.
 */
export function appTokenRejectedError(slackError) {
  const err = new Error(
    `Slack no longer accepts this app token (${slackError}). An app token does not expire, so the usual causes are that the app was uninstalled, its token revoked, or the account deactivated.`
  );
  err.code = "app_token_rejected";
  err.slack_error = slackError;
  err.next_action =
    `Reinstall the app to your workspace (Install App, then Reinstall) and copy the User OAuth Token again, or run \`${SETUP_APP_COMMAND}\` to enter it.`;
  return err;
}

/** The error for a call the app's scopes do not allow. */
export function missingScopeError({ method, needed, provided }) {
  const neededText = typeof needed === "string" && needed ? needed : "an unnamed scope";
  const err = new Error(`Slack refused ${method}: this app token is missing the scope ${neededText}.`);
  err.code = "missing_scope";
  err.slack_error = "missing_scope";
  err.method = method;
  err.needed = typeof needed === "string" && needed ? needed : null;
  err.provided = typeof provided === "string" ? provided : null;
  err.next_action =
    `In your Slack app, open OAuth & Permissions, add ${neededText} under User Token Scopes, and reinstall the app to the workspace. ` +
    `If Slack shows a new User OAuth Token afterwards, run \`${SETUP_APP_COMMAND}\` to store it.`;
  return err;
}

/** The tool result for a `missing_scope` error. */
export function missingScopePayload(error) {
  return {
    status: "error",
    code: "missing_scope",
    message: error.message,
    method: error.method || null,
    needed: error.needed ?? null,
    provided: error.provided ?? null,
    next_action: error.next_action,
  };
}

/** How each credential kind is described to a person. */
export function describeCredentialKind(kind) {
  if (kind === "app") return "your own Slack app (a user token that does not expire)";
  if (kind === "session") return "browser session (Slack rotates it)";
  return "unknown";
}
