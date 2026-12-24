#!/usr/bin/env node
/**
 * slack-mcp-server Setup Wizard
 *
 * Interactive setup that:
 * - Detects platform
 * - Auto-extracts tokens on macOS
 * - Guides manual entry on Linux/Windows
 * - Validates tokens against Slack API
 * - Saves to ~/.slack-mcp-tokens.json
 *
 * `--setup app` is the other way to connect: a user token (xoxp-) from a Slack
 * app the person creates in their own workspace (lib/slack-app.js,
 * lib/app-setup.js). It needs no Chrome and no cookie.
 */

import { platform } from "os";
import * as readline from "readline";
import {
  envCredentials,
  saveTokens,
  extractFromChrome,
  getLastExtractionError,
  fixForExtractionCode,
  isAutoRefreshAvailable,
  TOKEN_FILE,
  getFromFile,
  getFromKeychain,
  getStorageMode,
  getStorageModeDetail,
  setPersistedStorageMode,
  credentialFrom,
  hasUsableCredential,
  ACTIVE_PROFILE,
  EXPECTED_TEAM_ID,
} from "../lib/token-store.js";
import { PUBLIC_METADATA, RELEASE_VERSION } from "../lib/public-metadata.js";
import { isReadOnlyRun, WRITE_PATH_TOOLS, getActiveToolProfile } from "../lib/tools.js";
import { isAppToken, describeCredentialKind, SETUP_APP_COMMAND, WRITE_SCOPES } from "../lib/slack-app.js";
import { authTest, readSecret, runAppSetup, scopeSummaryLines } from "../lib/app-setup.js";
import { saveOAuthRefreshGrant } from "../lib/oauth-refresh.js";
import { readWriteAllowlist, WRITE_CHANNELS_ENV } from "../lib/write-allowlist.js";
import { hostedPitch, formatCloudStepUpLines } from "../lib/hosted-pitch.js";
import { listProfiles as listSavedWorkflowProfiles } from "../lib/workflow-store.js";
import { resolveGateMode } from "../lib/message-provenance.js";
import { statSync } from "fs";

const IS_MACOS = platform() === 'darwin';

// Validate the storage mode up front so a bad SLACK_MCP_TOKEN_STORAGE value
// fails with the clear one-line error instead of a mid-wizard stack trace.
// Read live (not cached) everywhere below: the wizard can change the
// persisted mode mid-run.
try {
  getStorageMode();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

// keychain-only is a macOS-only backend. Fail here — before any credentials
// are collected — instead of gathering valid tokens that cannot be saved.
if (!IS_MACOS && getStorageMode() === 'keychain-only') {
  const origin = getStorageModeDetail().source === 'env'
    ? 'Unset SLACK_MCP_TOKEN_STORAGE, or set it to "file" or "auto".'
    : 'Remove the storage_mode entry from ~/.slack-mcp-meta.json, or set SLACK_MCP_TOKEN_STORAGE=file to override.';
  console.error(`keychain-only token storage requires the macOS Keychain, which is not available on this platform. ${origin}`);
  process.exit(1);
}

function isKeychainOnly() {
  return getStorageMode() === 'keychain-only';
}

function storageDestination() {
  return isKeychainOnly() ? 'the macOS Keychain (keychain-only mode)' : TOKEN_FILE;
}

function savedMessage() {
  return isKeychainOnly()
    ? 'Tokens saved to the macOS Keychain — no plaintext file written'
    : 'Tokens saved with chmod 600';
}

/**
 * Persist tokens with a friendly failure path: saveTokens() throws in
 * keychain-only mode when the Keychain is locked/unavailable or a leftover
 * plaintext file cannot be removed. A first-run stack trace for a locked
 * Keychain is the worst possible setup experience — translate each failure
 * into the action that fixes it. The success message only prints after the
 * save (including plaintext removal) fully succeeded.
 */
async function persistTokens(token, cookie) {
  print();
  print(`Writing to ${storageDestination()}...`);
  try {
    await saveTokens(token, cookie);
  } catch (e) {
    error(`Could not save tokens: ${e.message}`);
    if (e.code === 'keychain_write_failed' || e.code === 'keychain_unavailable') {
      print('Unlock the macOS Keychain (open Keychain Access, or log in again), then re-run --setup.');
      print('Or re-run --setup and choose option 1 to store tokens in a file instead.');
    } else if (e.code === 'plaintext_removal_failed') {
      print('Your tokens ARE saved in the Keychain — but the old plaintext token file could not be removed.');
    }
    return false;
  }
  success(savedMessage());
  return true;
}
const VERSION = RELEASE_VERSION;
const MIN_NODE_MAJOR = 20;
const AUTH_TEST_URL = process.env.SLACK_MCP_AUTH_TEST_URL || "https://slack.com/api/auth.test";

// ANSI colors
const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
};

function print(msg = '') {
  console.log(msg);
}

// The hosted tier, where this surface may mention it at all. What is said is
// decided in lib/hosted-pitch.js; a surface with nothing true to offer prints
// nothing, not even the blank line that would have introduced it.
function printHostedPitch(surface) {
  const lines = hostedPitch(surface);
  if (lines.length === 0) return;
  print();
  for (const line of lines) print(`${colors.dim}${line}${colors.reset}`);
}

function printBox(lines, width = 60) {
  const border = '─'.repeat(width);
  print(`┌${border}┐`);
  for (const line of lines) {
    const padding = ' '.repeat(Math.max(0, width - line.length));
    print(`│ ${line}${padding}│`);
  }
  print(`└${border}┘`);
}

function success(msg) {
  print(`${colors.green}✓${colors.reset} ${msg}`);
}

function warn(msg) {
  print(`${colors.yellow}⚠${colors.reset} ${msg}`);
}

function error(msg) {
  print(`${colors.red}✗${colors.reset} ${msg}`);
}

function info(msg) {
  print(`${colors.blue}ℹ${colors.reset} ${msg}`);
}

async function question(rl, prompt) {
  return new Promise(resolve => rl.question(prompt, resolve));
}

async function pressEnterToContinue(rl) {
  await question(rl, `\n${colors.dim}[Press Enter to continue, Ctrl+C to cancel]${colors.reset}`);
}

// auth.test for either kind of credential: a cookie goes along only when there
// is one, and an app token's granted scopes come back with the answer.
async function validateTokens(token, cookie) {
  const result = await authTest({ token, cookie, url: AUTH_TEST_URL });
  if (result.valid && EXPECTED_TEAM_ID && result.teamId !== EXPECTED_TEAM_ID) {
    return { valid: false, error: "workspace_mismatch" };
  }
  return result;
}

/**
 * Ask where credentials should live and remember the answer, so the choice
 * follows every process (MCP server, CLI, LaunchAgent) without plumbing an
 * env var into each client config. Skipped when SLACK_MCP_TOKEN_STORAGE is
 * set — the env var is the authoritative override — and on platforms
 * without a Keychain, where the token file is the only option.
 */
async function chooseStorageMode(rl) {
  if (!IS_MACOS) return;

  const detail = getStorageModeDetail();
  if (detail.source === 'env') {
    info(`Storage mode: ${detail.mode} (set via SLACK_MCP_TOKEN_STORAGE — overrides the setup choice)`);
    return;
  }

  const current = detail.mode;
  const defaultChoice = current === 'keychain-only' ? '2' : '1';
  print();
  print(`${colors.bold}Where should your Slack tokens be stored?${colors.reset}`);
  print(`  1) Token file (chmod 600) + macOS Keychain backup${current !== 'keychain-only' ? `  ${colors.dim}(current)${colors.reset}` : ''}`);
  print(`  2) macOS Keychain only — no plaintext file on disk${current === 'keychain-only' ? `  ${colors.dim}(current)${colors.reset}` : ''}`);
  print();

  // Accept only 1, 2, or Enter-for-default: for a credential-storage choice a
  // typo must re-prompt, never silently select plaintext storage.
  let mode = null;
  while (mode === null) {
    const answer = (await question(rl, `Choice [${defaultChoice}]: `)).trim() || defaultChoice;
    if (answer === '1') mode = 'auto';
    else if (answer === '2') mode = 'keychain-only';
    else warn(`"${answer}" is not an option — answer 1 or 2.`);
  }
  setPersistedStorageMode(mode);

  if (mode === 'keychain-only') {
    success('Keychain-only storage selected — credentials never touch a plaintext file.');
  }
  print();
}

// ============ Your own Slack app ============

/**
 * The app path: print the steps, read the token without echo, check it with
 * Slack, store it. `--write` asks for the manifest that also has the write
 * scopes. No readline interface is open while it runs, because the hidden
 * prompt reads the keys itself and an open interface would echo them.
 */
async function runAppFlow() {
  const write = process.argv.includes("--write");
  return runAppSetup({
    write,
    ask: (prompt) => readSecret({ prompt }),
    validate: (token) => validateTokens(token, null),
    save: (token) => persistTokens(token, null),
    saveOAuthGrant: (grant) => saveOAuthRefreshGrant(grant),
    print,
    toolNames: getActiveToolProfile().tools.map((tool) => tool.name),
  });
}

async function askYesNo(rl, prompt) {
  return (await question(rl, prompt)).trim().toLowerCase() === "y";
}

/**
 * Offer the app path where the browser path cannot work or just did not. The
 * interface is closed before it runs (see runAppFlow). Returns the result of
 * the app flow, or null when the offer was declined.
 */
async function offerAppPath(rl, why) {
  print();
  info(why);
  const yes = await askYesNo(
    rl,
    `Use your own Slack app instead? It needs no Chrome and no cookie, and does not expire. (y/n): `
  );
  if (!yes) return null;
  rl.close();
  print();
  return await runAppFlow();
}

async function runMacOSSetup(rl) {
  const onWindows = platform() === 'win32';
  print();
  info(onWindows ? "Detected platform: Windows" : "Detected platform: macOS");
  info(onWindows
    ? "Auto-extraction reads Chrome or Slack Desktop on disk (DPAPI v10 cookies; Chrome v20 app-bound cookies fall back to Slack Desktop, app, or manual setup)"
    : "Auto-extraction reads Chrome or Slack Desktop on disk; Chrome AppleScript is the fallback");
  print();
  print("Requirements (either one):");
  print("  • Signed into Slack at app.slack.com in Chrome at least once, OR");
  print("  • Signed into the Slack desktop app (macOS Direct / App Store, or Windows)");
  print();
  print(`${colors.dim}Chrome and Slack Desktop can be closed — the token comes from Local Storage${colors.reset}`);
  print(`${colors.dim}on disk and the cookie from the Cookies database (use SLACK_MCP_EXTRACTION_SOURCE${colors.reset}`);
  if (onWindows) {
    print(`${colors.dim}=chrome|slack-desktop to pin one). Chrome v20 cookies still need Slack Desktop, manual SLACK_COOKIE, or --setup app.${colors.reset}`);
  } else {
    print(`${colors.dim}=chrome|slack-desktop to pin one). Only the Chrome AppleScript fallback needs a live tab and the${colors.reset}`);
    print(`${colors.dim}View > Developer > Allow JavaScript from Apple Events flag.${colors.reset}`);
  }

  await pressEnterToContinue(rl);

  print();
  print("Checking for Chrome or Slack Desktop...");

  // Check Chrome (and Slack Desktop in auto mode)
  const tokens = await extractFromChrome({ userInitiated: true });

  if (!tokens) {
    const extractionError = getLastExtractionError();
    print();
    error("Could not extract tokens from Chrome or Slack Desktop.");
    if (extractionError) {
      print(`Reason: ${extractionError.message}`);
      if (extractionError.detail) {
        print(`Detail: ${extractionError.detail}`);
      }
    }
    print();
    // The instruction comes from the reason code, so a cookie-missing failure
    // is never answered with the AppleScript dev-flag fix for a path the run
    // did not reach. The AppleScript box stays behind its own code.
    print(`${colors.bold}Fix:${colors.reset} ${fixForExtractionCode(extractionError?.code)}`);
    if (extractionError?.code === "apple_events_javascript_disabled") {
      print();
      printBox([
        "Chrome needs one setting enabled (one-time only):",
        "",
        "1. Open Chrome",
        "2. Menu bar: View → Developer → Allow JavaScript",
        "   from Apple Events  ✓",
        "3. Run this command again",
      ], 55);
      print();
      print("Once enabled, --setup extracts tokens automatically.");
      print("No DevTools, no copy-paste, just one command.");
    } else {
      printHostedPitch("setup_no_chrome");
    }
    print();

    const viaApp = await offerAppPath(rl, "Your own Slack app is the other way to connect.");
    if (viaApp !== null) return viaApp;

    const retry = await question(rl, "Try manual entry instead? (y/n): ");
    if (retry.toLowerCase() === 'y') {
      return await runManualSetup(rl);
    }
    return false;
  }

  const sourceLabel = tokens.source === 'slack-desktop' ? 'Slack Desktop' : 'Chrome';
  success(`Extracted session from ${sourceLabel}${tokens.profile ? ` (${tokens.profile})` : ''}`);
  success(`Extracted token: ${tokens.token.substring(0, 20)}...`);
  success(`Extracted cookie: ${tokens.cookie.substring(0, 20)}...`);

  print();
  print("Validating against Slack API...");

  const validation = await validateTokens(tokens.token, tokens.cookie);

  if (!validation.valid) {
    error(`Token validation failed: ${validation.error}`);
    print();
    print("Try refreshing your Slack tab and running again.");
    return false;
  }

  success(`Workspace: ${validation.team}`);
  success(`User: ${validation.user}`);

  return persistTokens(tokens.token, tokens.cookie);
}

/** An app token pasted into the ordinary prompt: check it, say what it can do, store it. */
async function finishPastedAppToken(token) {
  print();
  print("That is an app token (xoxp-). No cookie is needed.");
  print("Validating against Slack API...");
  const validation = await validateTokens(token, null);
  if (!validation.valid) {
    error(`Token validation failed: ${validation.error}`);
    return false;
  }
  success(`Workspace: ${validation.team}`);
  success(`User: ${validation.user}`);
  for (const line of scopeSummaryLines({
    scopes: validation.scopes ?? null,
    toolNames: getActiveToolProfile().tools.map((tool) => tool.name),
  })) print(line);
  return persistTokens(token, null);
}

async function runManualSetup(rl) {
  print();
  if (IS_MACOS) {
    info("Switching to manual token entry...");
    info("Note: On macOS, the session cookie can be extracted automatically.");
  } else {
    info(`Detected platform: ${platform()}`);
    warn("Auto-extraction not available on this platform.");
  }

  const consoleHotkey = IS_MACOS ? "Cmd+Option+J" : "Ctrl+Shift+J";
  // Token-only one-liner (cookie is HttpOnly and cannot be read via document.cookie)
  const oneLiner = `copy(JSON.parse(localStorage.localConfig_v2).teams[Object.keys(JSON.parse(localStorage.localConfig_v2).teams)[0]].token)`;

  print();
  print(`${colors.bold}Quick extract (recommended):${colors.reset}`);
  print();
  print(`  1. Open Chrome → ${colors.cyan}app.slack.com${colors.reset} (must be logged in)`);
  print(`  2. Press ${colors.cyan}${consoleHotkey}${colors.reset} to open the Console`);
  print(`  3. Paste this one-liner and press Enter:`);
  print();
  printBox([oneLiner], oneLiner.length + 4);
  print();
  print(`  4. Your token is now on the clipboard. Paste below.`);
  if (IS_MACOS) {
    print(`  ${colors.dim}(Cookie will be extracted automatically from Chrome)${colors.reset}`);
  }
  print();
  print(`${colors.dim}(Or paste a JSON object with token+cookie, or a raw xoxc- token)${colors.reset}`);
  print(`${colors.dim}(A User OAuth Token, xoxp-, from your own Slack app also works here and needs no cookie. To hide it as you paste, run \`${SETUP_APP_COMMAND}\`.)${colors.reset}`);
  print();

  const input = await question(rl, `${colors.bold}Paste token:${colors.reset} `);
  const trimmed = input.trim();

  // An app token is a whole credential. No cookie is asked for, and none is
  // looked for in Chrome.
  if (isAppToken(trimmed)) return await finishPastedAppToken(trimmed);

  let token, cookie;

  // Try JSON parse first (legacy one-liner output or manual JSON)
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed.token) token = parsed.token;
      if (parsed.cookie) cookie = parsed.cookie;
    } catch (_) {
      // Not valid JSON — fall through to raw token
    }
  }

  // A JSON object whose token is an app token carries no cookie that matters.
  if (isAppToken(token)) return await finishPastedAppToken(token);

  // Treat as raw token
  if (!token) {
    token = trimmed;
    if (!token.startsWith('xoxc-')) {
      error("Invalid input. Expected a token starting with 'xoxc-' (or 'xoxp-' from your own Slack app)");
      return false;
    }
  }

  // On macOS, try to extract cookie from Chrome or Slack Desktop automatically
  if (!cookie && IS_MACOS) {
    print();
    print("Extracting session cookie from Chrome or Slack Desktop...");
    const chromeTokens = await extractFromChrome({ userInitiated: true });
    if (chromeTokens?.cookie) {
      cookie = chromeTokens.cookie;
      const sourceLabel = chromeTokens.source === 'slack-desktop' ? 'Slack Desktop' : 'Chrome';
      success(`Cookie extracted from ${sourceLabel} automatically`);
    } else {
      warn("Could not extract cookie automatically.");
      print(`  Paste the cookie manually. In Chrome: ${colors.cyan}Application${colors.reset} tab → ${colors.cyan}Cookies${colors.reset} → find '${colors.cyan}d${colors.reset}'`);
      print();
      const cookieInput = await question(rl, `${colors.bold}Paste cookie (xoxd-...):${colors.reset} `);
      cookie = cookieInput.trim();
    }
  }

  // Non-macOS: always ask for cookie
  if (!cookie) {
    print();
    print(`Paste the cookie. In Chrome: ${colors.cyan}Application${colors.reset} tab → ${colors.cyan}Cookies${colors.reset} → find '${colors.cyan}d${colors.reset}'`);
    print();
    const cookieInput = await question(rl, `${colors.bold}Paste cookie (xoxd-...):${colors.reset} `);
    cookie = cookieInput.trim();
  }

  if (!cookie.startsWith('xoxd-')) {
    error("Invalid cookie. Cookie should start with 'xoxd-'");
    return false;
  }

  print();
  print("Validating against Slack API...");

  const validation = await validateTokens(token, cookie);

  if (!validation.valid) {
    error(`Token validation failed: ${validation.error}`);
    print();
    print("Common issues:");
    print("  • Tokens expired - try refreshing Slack and copying again");
    print("  • Wrong workspace - make sure you copied from the right tab");
    print("  • Incomplete copy - ensure you got the full token/cookie");
    printHostedPitch("setup_paste_failed");
    return false;
  }

  success(`Workspace: ${validation.team}`);
  success(`User: ${validation.user}`);

  return persistTokens(token, cookie);
}

/**
 * The stdio command an MCP client has to register, printed on the last screen
 * of setup instead of linked from it. Setup used to end with a URL to
 * docs/SETUP.md, which means the one thing the user still needs is the one
 * thing the screen does not have.
 *
 * `--profile` is appended whenever a profile is active: src/cli.js maps it to
 * SLACK_MCP_PROFILE for the child process, so the client must pass it on every
 * start or the server reads the default namespace instead of the one the
 * credentials were just written to.
 */
function clientConfigArgs() {
  const args = ["-y", "@jtalk22/slack-mcp"];
  if (ACTIVE_PROFILE) args.push("--profile", ACTIVE_PROFILE);
  return args;
}

function printClientConfig() {
  const args = clientConfigArgs();
  print("Register this stdio command in your MCP client:");
  print();
  print(`  ${colors.cyan}{${colors.reset}`);
  print(`  ${colors.cyan}  "command": "npx",${colors.reset}`);
  print(`  ${colors.cyan}  "args": [${args.map(a => `"${a}"`).join(", ")}]${colors.reset}`);
  print(`  ${colors.cyan}}${colors.reset}`);
  print();
  print("Claude Code does it in one command:");
  print();
  print(`  ${colors.cyan}claude mcp add slack -- npx ${args.join(" ")}${colors.reset}`);
}

async function showStatus() {
  const creds = getDoctorCredentials();

  if (!creds) {
    error("No tokens found");
    print("Code: missing_credentials");
    print("Message: No credentials available from environment, file, or keychain.");
    print();
    print("Run setup wizard: npx -y @jtalk22/slack-mcp --setup");
    process.exit(1);
  }

  print(`Token source: ${creds.source}`);
  print(`Credential: ${describeCredentialKind(creds.kind)}`);
  if (creds.path) {
    print(`Token file: ${creds.path}`);
  }
  if (creds.updatedAt) {
    print(`Last updated: ${creds.updatedAt}`);
  }
  print();

  const result = await validateTokens(creds.token, creds.cookie);
  if (!result.valid) {
    error("Status: INVALID");
    print("Code: auth_failed");
    print(`Error: ${result.error}`);
    print();
    print(creds.kind === "app"
      ? `Reinstall the app and enter the token again: ${SETUP_APP_COMMAND}`
      : "Run setup wizard to refresh: npx -y @jtalk22/slack-mcp --setup");
    process.exit(1);
  }

  success("Status: VALID");
  print("Code: ok");
  print("Message: Slack auth valid.");
  print(`User: ${result.user}`);
  print(`Team: ${result.team}`);
  print(`User ID: ${result.userId}`);
  if (creds.kind === "app") {
    print();
    for (const line of scopeSummaryLines({
      scopes: result.scopes ?? null,
      toolNames: getActiveToolProfile().tools.map((tool) => tool.name),
    })) print(line);
  }
}

// The Keychain's credential for the doctor. The cookie entry is read only for a
// session token; an app token has none.
function doctorKeychainCredential() {
  const token = getFromKeychain("token");
  if (!token) return null;
  return credentialFrom(token, isAppToken(token) ? null : getFromKeychain("cookie"), { source: "keychain" });
}

function getDoctorCredentials() {
  const fromEnv = envCredentials();
  if (fromEnv) return fromEnv;

  // The doctor is read-only, so in keychain-only mode it checks the Keychain
  // first and flags a lingering plaintext file instead of migrating it here —
  // migration runs on the next server start or token save.
  if (isKeychainOnly()) {
    const legacy = getFromFile();
    const pendingMigration = hasUsableCredential(legacy?.token, legacy?.cookie);
    const fromKeychain = doctorKeychainCredential();
    if (fromKeychain) return { ...fromKeychain, pendingMigration };
    if (pendingMigration) {
      return credentialFrom(legacy.token, legacy.cookie, {
        source: "file",
        path: TOKEN_FILE,
        updatedAt: legacy.updatedAt,
        pendingMigration: true,
      });
    }
    return null;
  }

  const fileTokens = getFromFile();
  const fromFile = credentialFrom(fileTokens?.token, fileTokens?.cookie, {
    source: "file",
    path: TOKEN_FILE,
    updatedAt: fileTokens?.updatedAt,
  });
  if (fromFile) return fromFile;

  if (IS_MACOS) return doctorKeychainCredential();

  return null;
}

function classifyAuthError(rawError) {
  const msg = String(rawError || "").toLowerCase();
  if (
    msg.includes("invalid_auth") ||
    msg.includes("token_expired") ||
    msg.includes("token_revoked") ||
    msg.includes("not_authed") ||
    msg.includes("account_inactive")
  ) {
    return 2;
  }
  return 3;
}

function parseNodeMajor() {
  return Number.parseInt(process.versions.node.split(".")[0], 10);
}


// ============ --doctor --security ============
//
// No letter grade. A grade invites a reader to feel finished; what they need is
// which line is wrong and the one command that fixes it. Each check reports
// pass, warn or fail and carries its own fix.

function checkLine(state, label, detail, fix) {
  const mark = state === "pass" ? `${colors.green}\u2713${colors.reset}`
    : state === "warn" ? `${colors.yellow}!${colors.reset}`
    : `${colors.red}\u2717${colors.reset}`;
  print(`${mark} ${label}`);
  if (detail) print(`  ${colors.dim}${detail}${colors.reset}`);
  // A passing line does not get a "Fix"; what it gets is the next notch up,
  // which the reader may decline on purpose.
  if (fix) print(`  ${colors.bold}${state === "pass" ? "Tighten" : "Fix"}:${colors.reset} ${fix}`);
}

async function runSecurityReport(creds, scopes = null) {
  print();
  print(`${colors.bold}Security posture${colors.reset}`);
  print();

  const storage = getStorageModeDetail();
  if (storage.mode === "keychain-only") {
    checkLine("pass", "Credential storage: keychain-only", "No plaintext credential file is written.");
  } else {
    checkLine("warn", `Credential storage: ${storage.mode}`,
      `Credentials are written to ${TOKEN_FILE}. Anything running as you can read them.`,
      IS_MACOS ? "SLACK_MCP_TOKEN_STORAGE=keychain-only npx -y @jtalk22/slack-mcp --setup"
               : "Keychain-only storage is macOS only. Restrict the file and the account instead.");
  }

  let mode = null;
  try { mode = statSync(TOKEN_FILE).mode & 0o777; } catch { /* absent is the good case for keychain-only */ }
  if (mode !== null && process.platform === "win32") {
    // POSIX mode bits mean nothing on Windows; the file exists, and that is all this can say.
    checkLine(storage.mode === "keychain-only" ? "fail" : "warn", "Plaintext credential file: present",
      `At ${TOKEN_FILE}. Restrict it with the file's own permissions; chmod does not apply here.`);
  } else if (mode === null) {
    checkLine("pass", "Plaintext credential file: absent", `Nothing at ${TOKEN_FILE}.`);
  } else if (mode === 0o600) {
    checkLine(storage.mode === "keychain-only" ? "fail" : "pass",
      `Plaintext credential file: present, mode 600`,
      storage.mode === "keychain-only"
        ? "Keychain-only mode is set but the file is still here — the migration has not completed."
        : `Owner-only at ${TOKEN_FILE}.`,
      storage.mode === "keychain-only" ? `rm ${TOKEN_FILE}  # after confirming the Keychain entry exists` : null);
  } else {
    checkLine("fail", `Plaintext credential file: mode ${mode.toString(8)}`,
      "Readable by more than you.", `chmod 600 ${TOKEN_FILE}`);
  }

  // These two read this shell's environment and flags, not the MCP client's
  // server entry, so they describe how this doctor process is configured.
  const provenance = resolveGateMode(process.env);
  if (provenance === "strict") {
    checkLine("pass", "Provenance: strict (as this shell is configured)",
      "Messages are labelled, and a send is held once outside-authored text has been read. The hold is released by a flag the caller sets, so it records a send rather than proving a human approved it.");
  } else if (provenance === "label") {
    checkLine("pass", "Provenance: label (default, as this shell is configured)",
      "Every message carries origin and author_trusted. No send is held.",
      "SLACK_MCP_PROVENANCE=strict  # also hold sends after reading outside-authored text");
  } else {
    checkLine("fail", "Provenance: off",
      "Messages reach the model with no author label at all.",
      "unset SLACK_MCP_PROVENANCE  # the default, label, only adds keys");
  }

  if (isReadOnlyRun()) {
    checkLine("pass", "Write tools: not registered",
      `read-only is on, so ${WRITE_PATH_TOOLS.length} write tools are withheld and refused at dispatch.`);
  } else {
    const allowlist = readWriteAllowlist();
    if (allowlist.active && allowlist.invalid.length > 0) {
      checkLine("fail", `Write tools: ${WRITE_CHANNELS_ENV} is invalid, so every write is refused`,
        `Not a Slack ID: ${allowlist.invalid.join(", ")}.`,
        `${WRITE_CHANNELS_ENV}=C0123ABCD,D0456EFGH  # conversation or user IDs, comma-separated`);
    } else if (allowlist.active) {
      checkLine("pass", `Write tools: limited to ${allowlist.allowed.length} conversation${allowlist.allowed.length === 1 ? "" : "s"} (as this shell is configured)`,
        `${WRITE_PATH_TOOLS.join(", ")} act only on ${allowlist.allowed.join(", ")}. Your MCP client's own env or args may differ.`);
    } else {
      checkLine("warn", "Write tools: registered (as this shell is configured)",
        `${WRITE_PATH_TOOLS.join(", ")} are callable. Your MCP client's own env or args may differ.`,
        `npx -y @jtalk22/slack-mcp --read-only  # if this agent only needs to read, or ${WRITE_CHANNELS_ENV}=<ids> to name where it may write`);
    }
  }

  if (ACTIVE_PROFILE) {
    checkLine("pass", `Profile isolation: ${ACTIVE_PROFILE}`,
      "Credentials are namespaced, so another profile's session is a separate file.");
  } else {
    checkLine("warn", "Profile isolation: none",
      "One credential set is shared by every client on this machine.",
      "npx -y @jtalk22/slack-mcp --profile work  # keep workspaces apart");
  }

  if (creds?.kind === "app") {
    checkLine("pass", "Credential lifetime: does not expire",
      "An app token stays valid until the app is uninstalled or its token is revoked. Removing the app in Slack ends this server's access at once.");
    if (scopes === null) {
      checkLine("warn", "Write access: unknown",
        "Slack did not report this token's scopes, so what it may write cannot be said.");
    } else {
      const writable = WRITE_SCOPES.filter((scope) => scopes.includes(scope));
      if (writable.length === 0) {
        checkLine("pass", "Write access: none",
          "The app has no write scope. Slack refuses every send, reaction and mark-as-read, whatever a model asks for.");
      } else {
        checkLine("warn", `Write access: ${writable.join(", ")}`,
          "The app can post, react and mark conversations read as you.",
          `${SETUP_APP_COMMAND}  # from the read-only manifest, to remove them`);
      }
    }
  } else if (creds?.updatedAt) {
    const days = Math.round((Date.now() - new Date(creds.updatedAt).getTime()) / 86400000);
    checkLine("pass", `Credential age: ${days} day${days === 1 ? "" : "s"}`,
      "Age is reported, not judged. A session's real lifetime varies and this project no longer claims a number for it; what matters is whether Slack still accepts it, which the auth check above answers.");
  } else {
    checkLine("warn", "Credential age: unknown",
      "No write timestamp is recorded for this credential, so its age cannot be reported.",
      "npx -y @jtalk22/slack-mcp --setup  # re-saving records the time");
  }

  print();
  print(`${colors.dim}Nothing above is a score. Each warn is a trade you may have made on purpose.${colors.reset}`);
}

async function runDoctor() {
  print(`${colors.bold}slack-mcp-server doctor${colors.reset}`);
  print();

  const nodeMajor = parseNodeMajor();
  if (Number.isNaN(nodeMajor) || nodeMajor < MIN_NODE_MAJOR) {
    error(`Node.js ${process.versions.node} detected (requires Node ${MIN_NODE_MAJOR}+)`);
    print("Code: runtime_node_unsupported");
    print();
    print("Next action:");
    print(`  npx -y @jtalk22/slack-mcp --doctor  # rerun after upgrading Node ${MIN_NODE_MAJOR}+`);
    process.exit(3);
  }
  success(`Node.js ${process.versions.node} (supported)`);

  const creds = getDoctorCredentials();
  if (!creds) {
    error("Credentials: not found");
    print("Code: missing_credentials");
    print();
    print("Next action:");
    print("  npx -y @jtalk22/slack-mcp --setup");
    printHostedPitch("doctor_no_tokens");
    print();
    print(`${colors.dim}Missing a platform, client, or edge case? Open an issue: ${PUBLIC_METADATA.canonicalRepoUrl}/issues${colors.reset}`);
    process.exit(1);
  }

  success(`Credentials loaded from: ${creds.source}`);
  print(`Credential: ${describeCredentialKind(creds.kind)}`);
  if (creds.path) {
    print(`Path: ${creds.path}`);
  }
  if (creds.updatedAt) {
    print(`Last updated: ${creds.updatedAt}`);
  }
  const storageDetail = getStorageModeDetail();
  const sourceLabel = storageDetail.source === 'env'
    ? 'from SLACK_MCP_TOKEN_STORAGE'
    : storageDetail.source === 'persisted'
      ? 'chosen during setup'
      : 'default';
  print(`Storage mode: ${storageDetail.mode} (${sourceLabel})`);
  if (ACTIVE_PROFILE) {
    print(`Profile: ${ACTIVE_PROFILE}`);
  }
  if (isKeychainOnly() && creds.pendingMigration) {
    warn(`Plaintext token file still present at ${TOKEN_FILE} — it will be migrated into the Keychain and removed on the next server start or token refresh.`);
  }

  print();
  print("Validating Slack auth...");
  const validation = await validateTokens(creds.token, creds.cookie);
  if (!validation.valid) {
    const exitCode = classifyAuthError(validation.error);
    error(`Slack auth failed: ${validation.error}`);
    print(`Code: ${exitCode === 2 ? "auth_invalid" : "runtime_auth_check_failed"}`);
    if (process.argv.includes("--security")) {
      // The posture is most useful exactly when the credential is dead; none of
      // these checks needs Slack to answer.
      await runSecurityReport(creds);
    }
    print();
    print("Next action:");
    if (exitCode === 2) {
      print(creds.kind === "app"
        ? `  ${SETUP_APP_COMMAND}  # after reinstalling the app, to enter its token`
        : "  npx -y @jtalk22/slack-mcp --setup");
      if (creds.kind !== "app") printHostedPitch("doctor_token_age");
    } else {
      print("  Check network connectivity and retry:");
      print("  npx -y @jtalk22/slack-mcp --doctor");
    }
    process.exit(exitCode);
  }

  success(`Slack auth valid for ${validation.user} @ ${validation.team}`);
  print("Code: ok");
  if (creds.kind === "app") {
    print();
    for (const line of scopeSummaryLines({
      scopes: validation.scopes ?? null,
      toolNames: getActiveToolProfile().tools.map((tool) => tool.name),
    })) print(line);
  }

  if (process.argv.includes("--security")) {
    await runSecurityReport(creds, creds.kind === "app" ? (validation.scopes ?? null) : null);
  }
  print();
  print("Ready. Next command:");
  print("  npx -y @jtalk22/slack-mcp");
  print();
  print(`${colors.dim}Missing a platform, client, or edge case? Open an issue: ${PUBLIC_METADATA.canonicalRepoUrl}/issues${colors.reset}`);
  process.exit(0);
}

async function showHelp() {
  print(`${colors.bold}slack-mcp-server v${VERSION}${colors.reset}`);
  print();
  print(`Turn your existing Slack browser session into ${PUBLIC_METADATA.selfHostedToolCount} tools for any stdio MCP client.`);
  print();
  print(`${colors.bold}Usage:${colors.reset}`);
  print("  npx -y @jtalk22/slack-mcp             Start MCP server (stdio)");
  print("  npx -y @jtalk22/slack-mcp --read-only Start MCP server with all write tools disabled");
  print("  npx -y @jtalk22/slack-mcp --draft-writes   Stage outbound sends as verified drafts (0 live posts)");
  print("  npx -y @jtalk22/slack-mcp --setup     Interactive token setup wizard");
  print("  npx -y @jtalk22/slack-mcp --setup app Connect with a Slack app you create in your own workspace");
  print("                                        (add --write to include the write scopes)");
  print("  npx -y @jtalk22/slack-mcp --status    Check token health");
  print("  npx -y @jtalk22/slack-mcp --doctor    Run runtime and auth diagnostics");
  print("  npx -y @jtalk22/slack-mcp --doctor --security   ...and report the security posture");
  print("  npx -y @jtalk22/slack-mcp --refresh-tokens   Re-extract from Chrome or Slack Desktop");
  print("  npx -y @jtalk22/slack-mcp --cloud     Print 1-click Keep the Thread Cloud step-up link for local profiles");
  print("  npx -y @jtalk22/slack-mcp --version   Print version");
  print("  npx -y @jtalk22/slack-mcp --help      Show this help");
  print();
  print(`${colors.bold}Two ways to connect:${colors.reset}`);
  print("  Browser session  No app, no admin approval. Slack rotates it; macOS and Windows read Chrome or Slack Desktop.");
  print("  Your own app     A user token (xoxp-) from an app you create in two minutes. It does");
  print("                   not expire, needs no Chrome or cookie, and works on any OS. Slack");
  print("                   enforces its scopes. Some workspaces need an admin to approve the app.");
  print("                   Set SLACK_MCP_XOXP_TOKEN (or SLACK_TOKEN) to use it without storing it.");
  print();
  print(`${colors.bold}Multiple workspaces:${colors.reset}`);
  print("  Add --profile <name> to any command (or set SLACK_MCP_PROFILE) to");
  print("  keep credentials in a separate namespace per workspace — e.g.");
  print("  --setup --profile work, then a second server with --profile personal.");
  print();
  print(`${colors.bold}Tool selection:${colors.reset}`);
  print("  --tools essentials (or SLACK_MCP_TOOLS=essentials) advertises the six");
  print(`  core tools to cut per-turn schema cost; 'read' advertises the ${PUBLIC_METADATA.readOnlyToolCount}`);
  print(`  read-only Slack operations; 'all' is the default (${PUBLIC_METADATA.selfHostedToolCount}). Every handler`);
  print("  stays callable whichever surface is advertised.");
  print();
  print(`${colors.bold}Request pacing:${colors.reset}`);
  print("  Outbound Slack calls are paced by default. Tune with");
  print("  SLACK_MCP_MIN_REQUEST_INTERVAL_MS (default 350, 0 disables) and");
  print("  SLACK_MCP_MAX_CONCURRENCY (default 3).");
  print();
  // These are git-checkout scripts. Labelled as such because the documented
  // install is `npx -y @jtalk22/slack-mcp`, where no package.json scripts
  // exist and `npm run …` cannot work.
  print(`${colors.bold}From a git checkout (not available to an npx install):${colors.reset}`);
  print("  npm start              Start MCP server");
  print("  npm run web            Start REST API + Web UI (port 3000)");
  print("  npm run tokens:auto    Auto-extract from Chrome (macOS)");
  print("  npm run tokens:status  Check token health");
  print();
  print(`${colors.bold}More info:${colors.reset}`);
  print("  https://github.com/jtalk22/slack-mcp-server");
  print();
  print(`${colors.bold}Hosted tier:${colors.reset}`);
  for (const line of hostedPitch("cli_help")) print(line);
}

async function showCloudStepUp() {
  // Security invariant: --cloud inspects ONLY non-sensitive local workflow profile
  // metadata (name, channel IDs, summary cadence) and never loads tokens or cookies.
  const listed = listSavedWorkflowProfiles();
  const profiles = listed.ok ? listed.profiles : [];
  for (const line of formatCloudStepUpLines(profiles)) {
    print(line);
  }
}

async function main() {
  const args = process.argv.slice(2);
  // The command may sit anywhere among the flags (`--security --doctor`);
  // modifiers such as --security and --profile are read where they apply.
  const COMMANDS = new Set(["--setup", "setup", "--status", "status", "--doctor", "doctor", "--cloud", "cloud", "--version", "-v", "--help", "-h", "help"]);
  const command = args.find((a) => COMMANDS.has(a)) ?? args[0];

  switch (command) {
    case '--setup':
    case 'setup':
      if (args.includes("app")) {
        await runAppCommand();
        return;
      }
      break; // Continue to wizard
    case '--status':
    case 'status':
      await showStatus();
      return;
    case '--doctor':
    case 'doctor':
      await runDoctor();
      return;
    case '--cloud':
    case 'cloud':
      await showCloudStepUp();
      return;
    case '--version':
    case '-v':
      print(`slack-mcp-server v${VERSION}`);
      return;
    case '--help':
    case '-h':
    case 'help':
      await showHelp();
      return;
    default:
      if (command) {
        error(`Unknown command: ${command}`);
        print();
      }
      await showHelp();
      return;
  }

  // Run setup wizard
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  print();
  printBox([
    `🔧 slack-mcp-server Setup Wizard v${VERSION}`,
    '',
    'This wizard will extract your Slack session tokens',
    'from Chrome or Slack Desktop and configure the server.',
  ], 58);
  print(`${colors.dim}Prefer your own Slack app? ${SETUP_APP_COMMAND}${colors.reset}`);

  try {
    let success;

    // An app token is replaced by a browser session only by saying so here:
    // nothing else in this package does it (slack_refresh_tokens and
    // `tokens:auto` stop at "not applicable").
    if (!(await confirmReplacingAppToken(rl))) {
      print("Nothing changed.");
      return;
    }

    await chooseStorageMode(rl);
    info(`Tokens will be stored in: ${storageDestination()}`);

    if (isAutoRefreshAvailable()) {
      success = await runMacOSSetup(rl);
    } else {
      // No Chrome extraction here, so the app path is offered first.
      success = await offerAppPath(rl, `Chrome auto-extraction is only available on macOS and Windows (this is ${platform()}).`);
      if (success === null) success = await runManualSetup(rl);
    }

    print();
    if (success) {
      printSetupDone();
    } else {
      print(`${colors.red}Setup failed.${colors.reset} See errors above.`);
      process.exit(1);
    }
  } finally {
    rl.close();
  }
}

/**
 * Ask before a browser session is saved over a stored app token. The ordinary
 * wizard is where a person chooses to go back to a session, and this is that
 * choice. A token set in the environment is not replaced by anything stored, so
 * it is only mentioned.
 */
async function confirmReplacingAppToken(rl) {
  const existing = getDoctorCredentials();
  if (existing?.kind !== "app") return true;
  if (existing.source === "environment") {
    warn("An app token is set in the environment. It takes priority over anything saved here.");
    return true;
  }
  warn("An app token from your own Slack app is stored. Continuing replaces it with a browser session.");
  return await askYesNo(rl, "Replace it? (y/n): ");
}

/**
 * `--setup app`: no readline interface is open while the token is typed. One is
 * opened for the storage question only when that question will be asked (macOS,
 * no SLACK_MCP_TOKEN_STORAGE), because an interface reads ahead on a pipe.
 */
async function runAppCommand() {
  print();
  printBox([`slack-mcp-server Setup: your own Slack app v${VERSION}`], 58);

  const existing = getDoctorCredentials();
  if (existing?.source === "environment") {
    warn("Credentials are set in the environment. They take priority over the token saved here, so remove them from your client's config for this setup to take effect.");
  } else if (existing?.kind === "session") {
    info("A browser session is stored. A successful setup replaces it with the app token.");
  }

  if (IS_MACOS && getStorageModeDetail().source !== 'env') {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      await chooseStorageMode(rl);
    } finally {
      rl.close();
    }
  } else {
    await chooseStorageMode(null);
  }
  info(`The token will be stored in: ${storageDestination()}`);
  print();

  let ok;
  try {
    ok = await runAppFlow();
  } catch (e) {
    error(`Error: ${e.message}`);
    ok = false;
  }

  print();
  if (!ok) {
    print(`${colors.red}Setup failed.${colors.reset} See errors above.`);
    process.exit(1);
  }
  printSetupDone();
}

/** The last screen of a setup that worked: the client config, what to do next. */
function printSetupDone() {
  print(`${colors.green}${colors.bold}Setup complete!${colors.reset}`);
  print();
  printClientConfig();
  print();
  print("Then:");
  print("  • Fully restart the client (quit it, do not just close the window)");
  print("  • Ask the agent to run slack_health_check — a workspace name means it is live");
  print();
  print(`${colors.dim}Verify credentials any time: npx -y @jtalk22/slack-mcp --status${colors.reset}`);
  print(`${colors.dim}Per-client config keys (Cursor, VS Code, Windsurf, Docker, HTTP):${colors.reset}`);
  print(`${colors.dim}  https://github.com/jtalk22/slack-mcp-server/blob/main/docs/SETUP.md${colors.reset}`);
  print();
  print("Slack keeps AI search behind Business+. This one costs a star:");
  print(`  ${colors.cyan}https://github.com/jtalk22/slack-mcp-server${colors.reset}`);
  print();
  for (const line of hostedPitch("setup_complete")) print(`${colors.dim}${line}${colors.reset}`);
}

main().catch(e => {
  error(`Error: ${e.message}`);
  process.exit(1);
});
