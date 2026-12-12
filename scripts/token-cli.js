#!/usr/bin/env node
/**
 * Token CLI - Manage Slack tokens
 */

import { credentialKind, loadTokensReadOnly, saveTokens, extractFromChrome, getLastExtractionError, fixForExtractionCode, getFromFile, getStorageInfo, TOKEN_FILE, META_FILE, KEYCHAIN_SERVICE } from "../lib/token-store.js";
import { slackAPI } from "../lib/slack-client.js";
import { SETUP_APP_COMMAND, describeCredentialKind } from "../lib/slack-app.js";
import { OAUTH_GRANT_FILE, clearOAuthRefreshGrant } from "../lib/oauth-refresh.js";
import * as readline from "readline";

const command = process.argv[2];

async function main() {
  switch (command) {
    case "status":
      await showStatus();
      break;
    case "refresh":
      if (refusedForAppToken()) break;
      await manualRefresh();
      break;
    case "auto":
      if (refusedForAppToken()) break;
      await autoExtract();
      break;
    case "clear":
      await clearTokens();
      break;
    default:
      console.log("Usage: token-cli.js <command>");
      console.log("");
      console.log("Commands:");
      console.log("  status   Check current token status");
      console.log("  refresh  Manually enter new tokens");
      console.log("  auto     Auto-extract from Chrome");
      console.log("  clear    Remove all stored tokens");
  }
}

/**
 * `refresh` and `auto` both end by saving a browser session over whatever is
 * stored. With an app token stored that would change who the server acts as,
 * and nothing has to be refreshed: an app token does not rotate. They answer
 * and change nothing. Going back to a browser session is a choice made in the
 * setup wizard, where it is asked for by name.
 */
function refusedForAppToken() {
  if (credentialKind() !== "app") return false;
  console.log("Not applicable: an app token does not rotate. Nothing was changed.");
  console.log(`If Slack rejects the token, reinstall the app and run: ${SETUP_APP_COMMAND}`);
  console.log("To go back to a browser session, run: npx -y @jtalk22/slack-mcp --setup");
  return true;
}

function storageModeLine() {
  const storage = getStorageInfo();
  const sourceLabel = storage.mode_source === "env"
    ? "from SLACK_MCP_TOKEN_STORAGE"
    : storage.mode_source === "persisted"
      ? "chosen during setup"
      : "default";
  const profileSuffix = storage.profile ? ` · profile: ${storage.profile}` : "";
  return { storage, line: `${storage.mode} (${sourceLabel})${profileSuffix}` };
}

async function showStatus() {
  const creds = await loadTokensReadOnly();
  // Storage info is read AFTER the load so it reflects a migration the load
  // may have just performed (plaintext_file_present would otherwise be stale).
  const { storage, line } = storageModeLine();
  const warnLingeringPlaintext = () => {
    if (storage.mode === "keychain-only" && storage.plaintext_file_present) {
      console.log("WARNING: plaintext token file still present at", TOKEN_FILE);
    }
  };

  if (!creds) {
    console.log("No tokens found");
    console.log("Storage mode:", line);
    // A leftover secret file matters MOST when no credentials load — warn
    // before returning, not only on the happy path.
    warnLingeringPlaintext();
    console.log("");
    console.log("Run one of:");
    console.log("  npm run tokens:auto    (signed into Slack in Chrome)");
    console.log("  npm run tokens:refresh (manual entry)");
    return;
  }

  console.log("Token source:", creds.source);
  console.log("Credential:", describeCredentialKind(creds.kind));
  console.log("Storage mode:", line);
  if (creds.source === "file") {
    console.log("Token file:", TOKEN_FILE);
  }
  warnLingeringPlaintext();
  console.log("");

  try {
    const result = await slackAPI("auth.test", {}, { retryOnAuthFail: false });
    console.log("Status: VALID");
    console.log("User:", result.user);
    console.log("Team:", result.team);
    console.log("User ID:", result.user_id);
  } catch (e) {
    console.log("Status: INVALID");
    console.log("Error:", e.message);
  }
}

async function manualRefresh() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.log("Manual Token Entry");
  console.log("==================");
  console.log("");
  console.log("Get tokens from Chrome DevTools:");
  console.log("1. Open https://app.slack.com");
  console.log("2. F12 → Application → Cookies → find 'd' cookie");
  console.log("3. F12 → Console → run:");
  console.log("   JSON.parse(localStorage.localConfig_v2).teams[Object.keys(JSON.parse(localStorage.localConfig_v2).teams)[0]].token");
  console.log("");

  const question = (prompt) => new Promise(resolve => rl.question(prompt, resolve));

  const token = await question("Enter XOXC token: ");
  const cookie = await question("Enter XOXD cookie: ");

  rl.close();

  if (!token.startsWith("xoxc-") || !cookie.startsWith("xoxd-")) {
    console.log("");
    console.log("Invalid tokens. Token should start with xoxc-, cookie with xoxd-");
    process.exit(1);
  }

  await saveTokens(token, cookie);
  console.log("");
  console.log("Tokens saved!");

  try {
    const result = await slackAPI("auth.test", {});
    console.log("Verified as:", result.user, "@", result.team);
  } catch (e) {
    console.log("Warning: Tokens may be invalid:", e.message);
  }
}

async function autoExtract() {
  // Reachable from an npx install as `npx -y @jtalk22/slack-mcp
  // --refresh-tokens` (src/cli.js), so this path may not name `npm run`, and
  // it may not print the AppleScript requirements as if they were the default:
  // extraction reads Chrome's on-disk session first.
  console.log("Attempting Chrome auto-extraction (with Slack Desktop fallback)...");
  console.log("Requires: signed into Slack in Chrome or the Slack desktop app at least once.");
  console.log("");

  const tokens = await extractFromChrome({ userInitiated: true });
  if (!tokens) {
    const extractionError = getLastExtractionError();
    console.log("Failed to extract tokens from Chrome or Slack Desktop.");
    if (extractionError) {
      console.log("Code:", extractionError.code);
      console.log("Reason:", extractionError.message);
      if (extractionError.detail) console.log("Detail:", extractionError.detail);
    }
    console.log("Fix:", fixForExtractionCode(extractionError?.code));
    console.log("");
    console.log("Or enter the token by hand: npx -y @jtalk22/slack-mcp --setup");
    process.exit(1);
  }

  await saveTokens(tokens.token, tokens.cookie);
  const sourceLabel = tokens.source === "slack-desktop" ? "Slack Desktop" : "Chrome";
  console.log(`Tokens extracted from ${sourceLabel} and saved!`);

  try {
    const result = await slackAPI("auth.test", {});
    console.log("Verified as:", result.user, "@", result.team);
  } catch (e) {
    console.log("Warning: Tokens may be invalid:", e.message);
  }
}

async function clearTokens() {
  const fs = await import("fs");
  const { spawnSync } = await import("child_process");

  // Only a missing file (ENOENT) counts as "nothing to delete" — a permission
  // or I/O failure leaves secrets/state behind and must not be reported as a
  // completed cleanup.
  let cleanupFailed = false;
  const removeFile = (path, label) => {
    try {
      fs.unlinkSync(path);
      console.log(`Deleted ${label}`);
    } catch (e) {
      if (e.code === "ENOENT") {
        console.log(`No ${label} to delete`);
      } else {
        console.error(`Could not delete ${label} at ${path}: ${e.message}`);
        cleanupFailed = true;
      }
    }
  };

  removeFile(TOKEN_FILE, "token file");
  removeFile(META_FILE, "metadata file");
  removeFile(OAUTH_GRANT_FILE, "OAuth grant file");
  clearOAuthRefreshGrant();

  const securityArgs = (account) => ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account];
  const tokenResult = spawnSync("security", securityArgs("token"), { stdio: "ignore" });
  const cookieResult = spawnSync("security", securityArgs("cookie"), { stdio: "ignore" });
  if (tokenResult.status === 0 || cookieResult.status === 0) {
    console.log("Deleted keychain entries");
  } else {
    console.log("No keychain entries to delete");
  }

  if (cleanupFailed) {
    console.error("Token cleanup INCOMPLETE — see errors above.");
    process.exit(1);
  }
  console.log("All tokens cleared");
}

main().catch(e => {
  console.error("Error:", e.message);
  process.exit(1);
});
