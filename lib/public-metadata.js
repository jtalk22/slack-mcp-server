import { readFileSync } from "node:fs";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
);

export const RELEASE_VERSION = packageJson.version;

export const PUBLIC_METADATA = Object.freeze({
  projectName: "slack-mcp-server",
  packageName: packageJson.name,
  canonicalShortDescription: packageJson.description,
  canonicalRepoUrl: "https://github.com/jtalk22/slack-mcp-server",
  canonicalSiteUrl: "https://mcp.revasserlabs.com",
  cloudPricingUrl: "https://mcp.revasserlabs.com/pricing",
  cloudDocsUrl: "https://mcp.revasserlabs.com/docs",
  cloudSecurityUrl: "https://mcp.revasserlabs.com/security",
  cloudSupportUrl: "https://mcp.revasserlabs.com/support",
  cloudStatusUrl: "https://mcp.revasserlabs.com/status",
  supportEmail: "support@revasserlabs.com",
  selfHostedToolCount: 25,
  // Hardcoding these in the gate is what let five surfaces drift apart. They
  // live here, with the tool count, so one edit moves every claim at once.
  readOnlyToolCount: 15,
  writePathToolCount: 7,
  // Whether the hosted tier connects to Slack through OAuth, as its own status
  // endpoint reports it (`configured`). Read on 2026-11-29: false. The hosted
  // tier connects with a Slack session, which Slack can still rotate. Every
  // sentence the package prints about the hosted tier is built from this
  // (lib/hosted-pitch.js), and scripts/check-version-parity.js fails a release
  // when this is true and that endpoint says false.
  //
  // `configured: true` there is necessary and not enough: it means two secrets
  // are set. Slack limits an app distributed outside its Marketplace to one
  // conversations.history or conversations.replies request a minute and 15
  // messages a request, and bars it from the Real-time Search API and from
  // Slack's own MCP server; an app used inside its own workspace keeps 50+ a
  // minute and 1,000 messages (docs.slack.dev, read 2026-11-29). Set this to
  // true once a workspace other than the app's own has connected through
  // OAuth and a catch-up over several channels has been seen to finish.
  hostedSlackOAuthLive: false,
  hostedSlackOAuthStatusUrl: "https://mcp.revasserlabs.com/api/v1/slack/oauth/status",
});
