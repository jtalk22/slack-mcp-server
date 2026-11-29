/**
 * What this package says about the hosted tier, in one place.
 *
 * The package used to describe the hosted tier in eleven files, each in its
 * own words, and they drifted from the hosted product: the setup wizard and
 * the token-death message promised a Slack connection that never rotates,
 * while the hosted service was connecting with the same kind of session this
 * package uses. So every line the package prints about the hosted tier is now
 * built here, from one fact.
 *
 * The fact is `PUBLIC_METADATA.hostedSlackOAuthLive`. It mirrors the hosted
 * service's own answer at `/api/v1/slack/oauth/status` (`configured`), and
 * `scripts/check-version-parity.js` compares the two before a release.
 *
 *   false  The hosted tier connects with a Slack session, which Slack can
 *          still rotate. What it adds is the schedule. Nothing here may say
 *          or imply that it ends rotation, so the pitches that only made
 *          sense as "this fixes your expired session" print nothing.
 *   true   The hosted tier holds a Slack OAuth grant. The same surfaces say so.
 *
 * Prices, plan names and quotas are not written here or anywhere else in the
 * package. They live on the hosted pricing page, which is the only place they
 * are kept current.
 */

import { PUBLIC_METADATA } from "./public-metadata.js";

const HOSTED_HOME = "https://mcp.revasserlabs.com/";

/** The hosted link for one surface, tagged so the hosted side can tell them apart. */
export function hostedUrl(surface) {
  return `${HOSTED_HOME}?utm_source=${surface}&utm_medium=npm`;
}

/** Every place the CLI may mention the hosted tier. */
export const HOSTED_SURFACES = Object.freeze([
  "setup_complete",
  "cli_help",
  "setup_no_chrome",
  "setup_paste_failed",
  "doctor_no_tokens",
  "doctor_token_age",
]);

/**
 * The lines to print on one surface. An empty list means print nothing.
 */
export function hostedPitch(surface, { oauthLive = PUBLIC_METADATA.hostedSlackOAuthLive } = {}) {
  const url = hostedUrl(surface);
  switch (surface) {
    case "setup_complete":
      return oauthLive
        ? [
            "Want this catch-up at 8am with your laptop closed, on a Slack connection with no session to expire?",
            `Hosted tier: ${url}`,
          ]
        : ["Want this catch-up to arrive at 8am with your laptop closed?", `Hosted tier: ${url}`];

    case "cli_help":
      return oauthLive
        ? [
            `  ${url}`,
            "  Runs your saved profiles on a schedule and delivers the brief while",
            "  your laptop is closed, through Slack OAuth with no session to expire.",
          ]
        : [
            `  ${url}`,
            "  Runs your saved profiles on a schedule and delivers the brief while",
            "  your laptop is closed.",
          ];

    // These four sit where a credential step has just failed. The only honest
    // thing to offer there is a connection that does not need the step, and
    // the hosted tier offers that only once its Slack OAuth is live.
    case "setup_no_chrome":
      return oauthLive ? ["No Chrome, or not on macOS? The hosted tier connects through Slack OAuth:", `  ${url}`] : [];
    case "setup_paste_failed":
      return oauthLive ? ["Rather not paste credentials? The hosted tier connects through Slack OAuth:", `  ${url}`] : [];
    case "doctor_no_tokens":
      return oauthLive ? ["Prefer no local credentials? The hosted tier connects through Slack OAuth:", `  ${url}`] : [];
    case "doctor_token_age":
      return oauthLive
        ? [
            "Slack rotates a browser session on its own schedule. The hosted tier connects through Slack OAuth, with no session to rotate:",
            `  ${url}`,
          ]
        : [];

    default:
      throw new Error(`Unknown hosted surface: ${surface}`);
  }
}

/**
 * Wording that claims the hosted tier ends Slack's session rotation. While
 * `hostedSlackOAuthLive` is false, nothing the package prints or publishes may
 * match it. Used by the tests here and by check-public-surface-integrity.js.
 */
export const HOSTED_PERMANENCE_CLAIM =
  /permanent (hosted )?(oauth|tokens?)|never rotates|no session to (expire|rotate)|through slack oauth|uses (permanent )?oauth|bypasses chrome|no 2-week token rotation|need permanence/i;
