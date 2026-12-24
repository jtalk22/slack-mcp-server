#!/usr/bin/env node
/**
 * Slack MCP Server
 *
 * A Model Context Protocol server for Slack integration.
 * Provides read/write access to Slack messages, channels, and users.
 *
 * Features:
 * - Automatic token refresh from Chrome
 * - LRU user cache with TTL
 * - Network error retry with exponential backoff
 * - Background token health monitoring
 *
 * Speaks MCP 2026-07-28 and every 2025 revision over the same stdio pipe:
 * the SDK's stdio entry reads the client's opening message, selects the era,
 * and pins one server instance for the life of the connection.
 */

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { pathToFileURL } from "node:url";

import { loadTokensReadOnly, autoRefreshDisabled, getStorageMode } from "../lib/token-store.js";
import { checkTokenHealth } from "../lib/slack-client.js";
import { getActiveToolProfile, isDraftWritesRun } from "../lib/tools.js";
import { RELEASE_VERSION } from "../lib/public-metadata.js";
import { createSlackMcpServer, SERVER_NAME } from "../lib/mcp-server.js";

const SERVER_VERSION = RELEASE_VERSION;

// Background refresh interval (4 hours)
const BACKGROUND_REFRESH_INTERVAL = 4 * 60 * 60 * 1000;

// Upper bound for non-blocking startup health telemetry so slow Keychain/DPAPI
// or network probes never stall startup diagnostics.
const DEFAULT_STARTUP_HEALTH_TIMEOUT_MS = 5_000;

function readStartupHealthTimeoutMs() {
  const raw = Number(process.env.SLACK_MCP_STARTUP_HEALTH_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_STARTUP_HEALTH_TIMEOUT_MS;
}

// Resolve the advertised tool surface once per process. SLACK_MCP_TOOLS (or
// --tools=…) can narrow it to cut per-turn schema cost; the default is the full
// surface. Handlers stay fully wired regardless of what is advertised.
const ACTIVE_TOOLS = getActiveToolProfile();

function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([
    promise.then((value) => ({ timedOut: false, value })),
    timeout,
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Non-blocking, timeout-bounded startup credential & health telemetry.
 * Runs AFTER serveStdio() binds stdio so slow auth.test / Keychain / Chrome
 * probes can never cause an MCP client's `initialize` handshake to time out.
 */
export async function runStartupDiagnostics({
  loadCreds = loadTokensReadOnly,
  checkHealth = checkTokenHealth,
  timeoutMs = readStartupHealthTimeoutMs(),
  logger = console,
  onFatalError = (error) => {
    logger.error?.("Fatal error:", error);
    process.exit(1);
  },
} = {}) {
  let credentials;
  try {
    credentials = await loadCreds();
  } catch (error) {
    if (!error?.code?.startsWith("workspace_")) {
      onFatalError(error);
      return { status: "fatal", error };
    }
    logger.error?.(error.message);
    credentials = null; // Keep recovery tools available for a mismatched/expired store.
  }

  if (!credentials) {
    logger.error?.("WARNING: No Slack credentials found at startup");
    logger.error?.("Use npx -y @jtalk22/slack-mcp --setup to configure credentials");
    return { status: "missing" };
  }

  logger.error?.(`Credentials loaded from: ${credentials.source}`);
  if (credentials.kind === "app") {
    // Said at startup so a person reading the client's log knows which path
    // this is. checkTokenHealth below and the timer after it do nothing for
    // an app token: it does not expire, and Chrome is never consulted.
    logger.error?.("Credential: your own Slack app (a user token that does not expire)");
  }

  // Timeout-bounded startup health telemetry
  try {
    const raced = await withTimeout(checkHealth({ error: () => {} }), timeoutMs);
    if (raced.timedOut) {
      logger.error?.(`Startup token health check timed out after ${timeoutMs}ms; continuing in background`);
      return { status: "timeout", credentials };
    }
    const health = raced.value;
    if (health?.warning) {
      logger.error?.(`Token age: ${health.age_hours}h - ${health.message}`);
    }
    return { status: "ok", credentials, health };
  } catch (err) {
    logger.error?.(`Startup health check failed: ${err?.message || err}`);
    return { status: "health_error", credentials, error: err };
  }
}

// Main entry point
async function main() {
  // Validate storage mode synchronously up front so typos fail closed
  // immediately before binding stdio (no network or subprocess I/O).
  getStorageMode();

  // SLACK_NO_AUTO_REFRESH: no background refresh, and the log says so once.
  const autoRefreshOff = autoRefreshDisabled();
  if (autoRefreshOff) {
    console.error("Chrome/Slack Desktop auto-refresh is off (SLACK_NO_AUTO_REFRESH): this server will not read local sessions.");
  }

  // Background token health check (every 4 hours)
  // unref() alone doesn't prevent the stdio transport from keeping the event
  // loop alive after the MCP client disconnects — we add explicit shutdown
  // handlers below to kill zombie processes on stdin EOF and signals.
  const backgroundTimer = autoRefreshOff ? null : setInterval(async () => {
    try {
      const health = await checkTokenHealth(console);
      if (health.refreshed) {
        console.error("Background: tokens refreshed successfully");
      } else if (health.critical) {
        console.error("Background: tokens critical - open Slack in Chrome or Slack Desktop");
      }
    } catch (err) {
      console.error(`Background health check failed: ${err.message}`);
    }
  }, BACKGROUND_REFRESH_INTERVAL);
  backgroundTimer?.unref();

  // Explicit shutdown path prevents the zombie-process pileup we were seeing
  // when Claude Code or another MCP client disconnected without signalling.
  // The stdio transport doesn't exit the event loop on its own when stdin EOFs.
  let shuttingDown = false;
  const shutdown = (reason) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try { clearInterval(backgroundTimer); } catch {}
    console.error(`slack-mcp-server exiting: ${reason}`);
    process.exit(0);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGHUP", () => shutdown("SIGHUP"));
  process.stdin.on("end", () => shutdown("stdin end (MCP client disconnected)"));
  process.stdin.on("error", (err) => shutdown(`stdin error: ${err?.message || err}`));

  // Surface which tool profile is active so a narrowed surface is never a
  // silent surprise (and a mistyped SLACK_MCP_TOOLS says so out loud).
  if (ACTIVE_TOOLS.warning) console.error(`Tool profile: ${ACTIVE_TOOLS.warning}`);
  console.error(
    `Tool profile: ${ACTIVE_TOOLS.profile} (${ACTIVE_TOOLS.tools.length} tools, source: ${ACTIVE_TOOLS.source})`
  );
  if (isDraftWritesRun()) {
    console.error("Draft-writes mode active (--draft-writes / SLACK_MCP_DRAFT_WRITES): outbound sends stage verified draft receipts without posting live to Slack.");
  }

  // Bind stdio BEFORE any startup credential/health I/O so MCP `initialize`
  // responds immediately and never times out behind auth.test or Keychain.
  serveStdio(() => createSlackMcpServer({ tools: ACTIVE_TOOLS.tools }), {
    onerror: (error) => console.error(`stdio transport: ${error?.message || error}`),
  });
  console.error(`${SERVER_NAME} v${SERVER_VERSION} running`);

  // Run credential/health telemetry non-blocking after stdio is live.
  void runStartupDiagnostics();
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main().catch(error => {
    console.error("Fatal error:", error);
    process.exit(1);
  });
}

/**
 * Smithery sandbox server for capability scanning
 * Returns a server instance with mock config for tool discovery
 */
export function createSandboxServer() {
  return createSlackMcpServer({ tools: ACTIVE_TOOLS.tools });
}
