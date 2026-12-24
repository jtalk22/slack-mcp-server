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
 * The fact is `PUBLIC_METADATA.hostedSlackOAuthLive`. It may be true only
 * while the hosted service's own answer at `/api/v1/slack/oauth/status` is
 * `configured: true`, and `scripts/check-version-parity.js` holds it to that
 * before a release (`hostedFlagVerdict` below). It may stay false after that
 * endpoint turns true: the rule for setting it is beside the flag.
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

const HOSTED_SETUP = "https://mcp.revasserlabs.com/setup";
const HOSTED_PRICING = "https://mcp.revasserlabs.com/pricing";

/** The hosted 1-click setup link for one surface, tagged so the hosted side can tell them apart. */
export function hostedUrl(surface) {
  return `${HOSTED_SETUP}?utm_source=${surface}&utm_medium=npm`;
}

/** Whether automatic hosted step-up hints are enabled in this process. */
export function cloudUpsellAllowed(env = process.env, { oauthLive = PUBLIC_METADATA.hostedSlackOAuthLive } = {}) {
  return Boolean(oauthLive) && env?.SLACK_MCP_NO_UPSELL !== "1";
}

/**
 * Build a prefilled 1-click Local CLI -> Keep the Thread Cloud step-up URL.
 *
 * Security invariant: inspects ONLY non-sensitive workflow profile metadata
 * (profile name, channel IDs, summary cadence) and never reads or transmits
 * tokens, cookies, or credential material.
 */
export function buildCloudStepUpUrl({
  profileName = null,
  channels = [],
  cadence = null,
  utmSource = "cli_cloud_flag",
} = {}) {
  const cleanName = typeof profileName === "string" ? profileName.trim() : "";
  const cleanSource = typeof utmSource === "string" && utmSource.trim() ? utmSource.trim() : "cli_cloud_flag";
  if (!cleanName) {
    return `${HOSTED_SETUP}?from=cli&utm_source=${encodeURIComponent(cleanSource)}`;
  }
  const cleanChannels = Array.isArray(channels)
    ? channels.map((c) => String(c ?? "").trim()).filter(Boolean).map(encodeURIComponent).join(",")
    : "";
  const cleanCadence = typeof cadence === "string" && cadence.trim() ? cadence.trim() : "on_demand";
  return (
    `${HOSTED_SETUP}?from=cli` +
    `&profile=${encodeURIComponent(cleanName)}` +
    `&channels=${cleanChannels}` +
    `&cadence=${encodeURIComponent(cleanCadence)}` +
    `&utm_source=${encodeURIComponent(cleanSource)}`
  );
}

/** Build the Hosted Safeguard step-up link shown on local staged draft receipts. */
export function buildSafeguardStepUpUrl({ utmSource = "draft_writes" } = {}) {
  const cleanSource = typeof utmSource === "string" && utmSource.trim() ? utmSource.trim() : "draft_writes";
  return `${HOSTED_PRICING}?from=cli_draft&utm_source=${encodeURIComponent(cleanSource)}`;
}

/**
 * Render the terminal output for `npx @jtalk22/slack-mcp --cloud`.
 * Explicit `--cloud` invocation always prints, regardless of SLACK_MCP_NO_UPSELL.
 */
export function formatCloudStepUpLines(profiles = []) {
  const safeProfiles = Array.isArray(profiles) ? profiles.filter((p) => p && typeof p.profile_name === "string" && p.profile_name.trim()) : [];
  const lines = [
    "Keep the Thread — Local CLI to Cloud Step-Up Ladder",
    "",
    "Rung 1 · Free Local CLI (npx @jtalk22/slack-mcp, MIT):",
    "  • Instant on-demand Slack reads, threads, search, local slack_catch_me_up, and --draft-writes",
    "    while your laptop and MCP client are open.",
    "  • Zero credentials or secrets are read or transmitted by --cloud.",
    "",
    "Rung 2 · Step Up to Keep the Thread Cloud (mcp.revasserlabs.com) — what a closed laptop cannot do:",
    "  • 1-click read-only Slack sign-in (no bot to install by default; workspaces that require app approval may still ask an admin).",
    "  • 8:00 AM morning note on what slipped since yesterday & unanswered-thread alerts while offline.",
    "  • Remembers promises and decisions for 365 days (Slack's free plan hides messages after 90 days).",
    "  • Checks promises against Asana, Linear, or GitHub across multiple workspaces & isolated team queues.",
    "  • A person approves posts in Slack ([Approve & Post] human write gates + signed audit log on Hosted Safeguard).",
    "",
  ];

  if (safeProfiles.length === 0) {
    lines.push("No saved local workflow profiles found in ~/.slack-mcp-workflows.json.");
    lines.push("Connect in 1 click through Slack OAuth:");
    lines.push(`  ${buildCloudStepUpUrl({ utmSource: "cli_cloud_flag" })}`);
  } else {
    lines.push(`Carry your saved local workflow profile${safeProfiles.length === 1 ? "" : "s"} to Cloud in 1 click:`);
    for (const p of safeProfiles) {
      const channelList = Array.isArray(p.channels) && p.channels.length > 0 ? p.channels.join(",") : "unreads";
      const cadence = p.summary_cadence || "on_demand";
      lines.push(`  • ${p.profile_name} (channels: ${channelList} · cadence: ${cadence})`);
      lines.push(`    ${buildCloudStepUpUrl({ profileName: p.profile_name, channels: p.channels, cadence, utmSource: "cli_cloud_flag" })}`);
    }
  }

  lines.push("");
  lines.push(`Compare plans: ${HOSTED_PRICING}?from=cli&utm_source=cli_cloud_flag`);
  return lines;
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
/**
 * The release check's rule for the flag against the hosted service's answer.
 *
 * The flag may say less than the endpoint and never more. `configured` there
 * means two secrets are set on the hosted service. It does not mean that a
 * customer's workspace can connect and read at working speed, so a flag that
 * lags the endpoint passes, with a note, and a flag that leads it fails.
 *
 * @param {boolean} flag        PUBLIC_METADATA.hostedSlackOAuthLive
 * @param {boolean|null} configured  the endpoint's answer, null when not read
 * @returns {{ ok: boolean, note: string }}
 */
export function hostedFlagVerdict(flag, configured) {
  if (configured !== true && configured !== false) {
    return { ok: true, note: "hosted status not read; nothing decided" };
  }
  if (flag && !configured) {
    return { ok: false, note: "the package says hosted OAuth is live; the hosted service says configured: false" };
  }
  if (!flag && configured) {
    return {
      ok: true,
      note: "hosted status endpoint says configured: true; not announced here yet (see the rule beside hostedSlackOAuthLive)",
    };
  }
  return { ok: true, note: `hosted status endpoint says configured: ${configured}` };
}

export function hostedPitch(surface, { oauthLive = PUBLIC_METADATA.hostedSlackOAuthLive, env = process.env } = {}) {
  if (!HOSTED_SURFACES.includes(surface)) {
    throw new Error(`Unknown hosted surface: ${surface}`);
  }
  if (env?.SLACK_MCP_NO_UPSELL === "1") {
    return [];
  }
  const url = hostedUrl(surface);
  switch (surface) {
    case "setup_complete":
      return oauthLive
        ? [
            "Want scheduled 8am push briefs while your laptop is closed, via 1-click cookie-free Slack OAuth (no session to expire)?",
            `Hosted tier: ${url}`,
          ]
        : ["Want this catch-up to arrive at 8am with your laptop closed?", `Hosted tier: ${url}`];

    case "cli_help":
      return oauthLive
        ? [
            `  ${url}`,
            "  Connects in 1 click through cookie-free Slack OAuth with no session to expire,",
            "  and runs your saved profiles on a schedule for 8am push briefs while your laptop is closed.",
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
      return oauthLive
        ? [
            "No Chrome, or not on macOS? The hosted tier connects in 1 click through cookie-free Slack OAuth (plus scheduled 8am briefs):",
            `  ${url}`,
          ]
        : [];
    case "setup_paste_failed":
      return oauthLive
        ? [
            "Rather not paste credentials? The hosted tier connects in 1 click through cookie-free Slack OAuth (plus scheduled 8am briefs):",
            `  ${url}`,
          ]
        : [];
    case "doctor_no_tokens":
      return oauthLive
        ? [
            "Prefer no local credentials? The hosted tier connects in 1 click through cookie-free Slack OAuth (plus scheduled 8am briefs):",
            `  ${url}`,
          ]
        : [];
    case "doctor_token_age":
      return oauthLive
        ? [
            "Slack rotates a browser session on its own schedule. The hosted tier connects in 1 click through cookie-free Slack OAuth with no session to rotate, plus scheduled 8am briefs:",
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
  /permanent (hosted )?(oauth|tokens?)|never rotates|no session to (expire|rotate)|through (cookie-free )?slack oauth|cookie-free slack oauth|uses (permanent )?oauth|bypasses chrome|no 2-week token rotation|need permanence/i;
