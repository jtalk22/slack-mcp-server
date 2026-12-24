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
  // endpoint reports it (`configured`). Verified live on 2026-12-24: true
  // (`https://mcp.revasserlabs.com/api/v1/slack/oauth/status` returns
  // `configured: true`, Public Distribution active). Every sentence the package
  // prints about the hosted tier is built from this (`lib/hosted-pitch.js`),
  // and `scripts/check-version-parity.js` fails a release if this is true while
  // that endpoint reports `configured: false`.
  hostedSlackOAuthLive: true,
  hostedSlackOAuthStatusUrl: "https://mcp.revasserlabs.com/api/v1/slack/oauth/status",
});
