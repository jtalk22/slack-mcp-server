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

/** User scopes the four write tools add. */
export const WRITE_SCOPES = Object.freeze([
  "chat:write",
  "reactions:write",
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
