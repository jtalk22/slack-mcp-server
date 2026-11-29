#!/usr/bin/env node

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");

import { PUBLIC_METADATA } from "../lib/public-metadata.js";

const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const serverMeta = JSON.parse(readFileSync(join(repoRoot, "server.json"), "utf8"));

const outputArg = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]
  : process.argv.includes("--public")
    ? "output/release-health/version-parity.md"
    : "output/release-health/version-parity.md";
const allowPropagation = process.argv.includes("--allow-propagation");

const mcpServerName = serverMeta.name;
const expectedWebsiteUrl = serverMeta.websiteUrl;
const expectedDescriptionPrefix = serverMeta.description;
const smitheryEndpoint = "https://server.smithery.ai/jtalk22/slack-mcp-server";
const smitheryListingUrl = "https://smithery.ai/server/jtalk22/slack-mcp-server";

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchStatus(url) {
  const res = await fetch(url);
  const text = await res.text().catch(() => "");
  return { ok: res.ok, status: res.status, text };
}

function row(surface, version, status, note = "") {
  return `| ${surface} | ${version || "n/a"} | ${status} | ${note} |`;
}

async function main() {
  const localVersion = pkg.version;
  const localServerVersion = serverMeta.version;
  const localServerPkgVersion = serverMeta.packages?.[0]?.version || null;

  let npmVersion = null;
  let mcpRegistryVersion = null;
  let mcpRegistryWebsiteUrl = null;
  let mcpRegistryDescription = null;
  let smitheryReachable = null;
  let smitheryStatus = null;
  let npmError = null;
  let mcpError = null;
  let smitheryError = null;

  try {
    const npmMeta = await fetchJson(`https://registry.npmjs.org/${encodeURIComponent(pkg.name)}`);
    npmVersion = npmMeta?.["dist-tags"]?.latest || null;
  } catch (error) {
    npmError = String(error?.message || error);
  }

  try {
    const registry = await fetchJson(
      `https://registry.modelcontextprotocol.io/v0/servers/${encodeURIComponent(mcpServerName)}/versions/latest`
    );
    mcpRegistryVersion = registry?.server?.version || null;
    mcpRegistryWebsiteUrl = registry?.server?.websiteUrl || null;
    mcpRegistryDescription = registry?.server?.description || null;
  } catch (error) {
    mcpError = String(error?.message || error);
  }

  try {
    const apiResult = await fetchStatus(smitheryEndpoint);
    smitheryStatus = apiResult.status;
    if (apiResult.ok) {
      smitheryReachable = true;
    } else if (apiResult.status === 401 || apiResult.status === 403) {
      // Auth-gated endpoint still indicates the listing endpoint is live.
      smitheryReachable = true;
    } else {
      const listingResult = await fetchStatus(smitheryListingUrl);
      smitheryStatus = `${apiResult.status} (api), ${listingResult.status} (listing)`;
      smitheryReachable = listingResult.ok && listingResult.text.length > 0;
    }
  } catch (error) {
    smitheryError = String(error?.message || error);
  }

  // The in-repo Cloudflare worker (workers/mcp-worker.js) is a self-contained
  // bundle and cannot import lib/public-metadata.js, so it carries a literal.
  // It drifted to 4.0.0 once and stayed there for months; gate it here.
  const workerSource = readFileSync(join(repoRoot, "workers", "mcp-worker.js"), "utf8");
  const workerVersion = workerSource.match(/const WORKER_VERSION = "([^"]+)"/)?.[1] || null;

  // The plugin manifest pins the version a plugin install reports. A release
  // that forgets it leaves plugin users on the old number, so gate it here.
  const pluginManifest = JSON.parse(
    readFileSync(join(repoRoot, "plugins", "slack-mcp", ".claude-plugin", "plugin.json"), "utf8")
  );
  const pluginVersion = pluginManifest.version || null;

  // The package's one fact about the hosted tier, against the hosted tier's
  // own answer. A service that cannot be reached decides nothing; a service
  // that answers and disagrees fails the check in either direction, because
  // the package would be promising too much or selling the hosted tier short.
  let hostedOAuthConfigured = null;
  let hostedOAuthNote = "";
  try {
    const hostedStatus = await fetchStatus(PUBLIC_METADATA.hostedSlackOAuthStatusUrl);
    if (hostedStatus.ok) {
      hostedOAuthConfigured = JSON.parse(hostedStatus.text).configured === true;
    } else {
      hostedOAuthNote = `not read: HTTP ${hostedStatus.status}`;
    }
  } catch (error) {
    hostedOAuthNote = `not read: ${String(error?.message || error)}`;
  }
  const hostedOAuthAgrees =
    hostedOAuthConfigured === null || hostedOAuthConfigured === PUBLIC_METADATA.hostedSlackOAuthLive;

  const parityChecks = [
    { name: "package.json vs server.json", ok: localVersion === localServerVersion },
    { name: "package.json vs server.json package", ok: localVersion === localServerPkgVersion },
    { name: "package.json vs workers/mcp-worker.js WORKER_VERSION", ok: workerVersion === localVersion },
    { name: "package.json vs plugins/slack-mcp plugin.json", ok: pluginVersion === localVersion },
    { name: "hostedSlackOAuthLive vs the hosted tier's own status", ok: hostedOAuthAgrees },
    { name: "npm latest", ok: npmVersion === localVersion },
    { name: "MCP registry latest", ok: mcpRegistryVersion === localVersion },
    { name: "MCP registry websiteUrl", ok: mcpRegistryWebsiteUrl === expectedWebsiteUrl },
    {
      name: "MCP registry description prefix",
      ok: typeof mcpRegistryDescription === "string" && mcpRegistryDescription.startsWith(expectedDescriptionPrefix),
    },
  ];

  const externalMismatchNames = new Set([
    "npm latest",
    "MCP registry latest",
    "MCP registry websiteUrl",
    "MCP registry description prefix",
  ]);
  const registryDescriptionDrift =
    !(typeof mcpRegistryDescription === "string" && mcpRegistryDescription.startsWith(expectedDescriptionPrefix));
  const externalMismatches = parityChecks
    .filter((check) => !check.ok && externalMismatchNames.has(check.name));
  const hardFailures = parityChecks
    .filter((check) => !check.ok && !externalMismatchNames.has(check.name));

  const now = new Date().toISOString();
  const lines = [
    "# Version Parity Report",
    "",
    `- Generated: ${now}`,
    `- Local target version: ${localVersion}`,
    "",
    "## Surface Matrix",
    "",
    "| Surface | Version | Status | Notes |",
    "|---|---|---|---|",
    row(
      "package.json",
      localVersion,
      "ok"
    ),
    row(
      "server.json (root)",
      localServerVersion,
      localServerVersion === localVersion ? "ok" : "mismatch"
    ),
    row(
      "server.json (package entry)",
      localServerPkgVersion,
      localServerPkgVersion === localVersion ? "ok" : "mismatch"
    ),
    row(
      "workers/mcp-worker.js WORKER_VERSION",
      workerVersion,
      workerVersion === localVersion ? "ok" : "mismatch",
      "self-contained worker bundle carries a literal"
    ),
    row(
      "plugins/slack-mcp plugin.json",
      pluginVersion,
      pluginVersion === localVersion ? "ok" : "mismatch",
      "version a plugin install reports"
    ),
    row(
      "hostedSlackOAuthLive (lib/public-metadata.js)",
      String(PUBLIC_METADATA.hostedSlackOAuthLive),
      hostedOAuthAgrees ? "ok" : "mismatch",
      hostedOAuthConfigured === null
        ? hostedOAuthNote
        : `hosted status endpoint says configured: ${hostedOAuthConfigured}`
    ),
    row(
      "npm dist-tag latest",
      npmVersion,
      npmVersion === localVersion ? "ok" : "mismatch",
      npmError ? `fetch_error: ${npmError}` : ""
    ),
    row(
      "MCP Registry latest",
      mcpRegistryVersion,
      mcpRegistryVersion === localVersion ? "ok" : "mismatch",
      mcpError ? `fetch_error: ${mcpError}` : ""
    ),
    row(
      "MCP Registry websiteUrl",
      mcpRegistryWebsiteUrl,
      mcpRegistryWebsiteUrl === expectedWebsiteUrl ? "ok" : "mismatch",
      `expected: ${expectedWebsiteUrl}`
    ),
    row(
      "MCP Registry description",
      mcpRegistryDescription,
      typeof mcpRegistryDescription === "string" && mcpRegistryDescription.startsWith(expectedDescriptionPrefix)
        ? "ok"
        : "mismatch",
      `expected_prefix: ${expectedDescriptionPrefix}`
    ),
    row(
      "Smithery endpoint",
      "n/a",
      smitheryReachable ? "reachable" : "unreachable",
      smitheryError
        ? `check_error: ${smitheryError}`
        : `status: ${smitheryStatus ?? "unknown"}; version check is manual.`
    ),
    "",
    "## Interpretation",
    "",
    hardFailures.length === 0
      ? "- Local metadata parity: pass."
      : `- Local metadata parity: fail (${hardFailures.map((f) => f.name).join(", ")}).`,
    externalMismatches.length === 0
      ? "- External parity: pass."
      : `- External parity mismatch: ${externalMismatches.map((f) => f.name).join(", ")}.`,
    "",
    "## Actionable Drift Notes",
    "",
    mcpRegistryWebsiteUrl === expectedWebsiteUrl
      ? "- MCP registry `websiteUrl` matches local metadata."
      : "- MCP registry `websiteUrl` drift detected. Re-publish metadata-bearing release info with `bash scripts/publish-mcp-registry.sh` after `mcp-publisher login`.",
    typeof mcpRegistryDescription === "string" && mcpRegistryDescription.startsWith(expectedDescriptionPrefix)
      ? "- MCP registry description prefix matches local metadata."
      : (mcpRegistryVersion === localVersion && registryDescriptionDrift
          ? "- MCP registry description drift detected. Registry metadata for the same version cannot be republished; carry the new description on the next publishable version."
          : "- MCP registry description drift detected. Align registry listing description with local `server.json` wording."),
    externalMismatches.length === 0
      ? "- Propagation mode: not needed (external parity is already aligned)."
      : (allowPropagation
          ? "- Propagation mode enabled: external mismatch accepted temporarily."
          : "- Propagation mode disabled: external mismatch is a release gate failure."),
  ];

  const outPath = join(repoRoot, outputArg);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${lines.join("\n")}\n`, "utf8");
  console.log(`Wrote ${outputArg}`);

  if (hardFailures.length > 0) {
    process.exit(1);
  }
  if (!allowPropagation && externalMismatches.length > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
