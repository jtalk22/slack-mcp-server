/**
 * Slack MCP Server - Cloudflare Worker
 *
 * Exposes MCP tools via Streamable HTTP transport for Smithery/hosted deployments.
 * User credentials passed via headers or session.
 */

// Release version. The worker is a self-contained bundle (no lib/ import), so
// this literal is gated by scripts/check-version-parity.js against package.json.
const WORKER_VERSION = "5.8.0";

// 2025-era revisions this hand-rolled JSON-RPC endpoint speaks. A client's
// requested revision is echoed when supported; otherwise the oldest common one.
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

// MCP Prompts
const PROMPTS = [
  {
    name: "search-recent",
    description: "Search workspace for messages from the past week",
    arguments: [{ name: "query", description: "Search terms to look for", required: true }]
  },
  {
    name: "summarize-channel",
    description: "Get recent activity from a channel for summarization",
    arguments: [
      { name: "channel_id", description: "Channel ID to summarize", required: true },
      { name: "days", description: "Number of days to look back (default 7)", required: false }
    ]
  },
  {
    name: "find-messages-from",
    description: "Find all messages from a specific user",
    arguments: [{ name: "username", description: "Username or display name to search for", required: true }]
  }
];

// MCP Resources
const RESOURCES = [
  {
    uri: "slack://workspace/info",
    name: "Workspace Info",
    description: "Current workspace name, team, and authenticated user",
    mimeType: "application/json"
  },
  {
    uri: "slack://conversations/list",
    name: "Conversations",
    description: "List of available channels and DMs",
    mimeType: "application/json"
  }
];

const TOOLS = [
  {
    name: "slack_token_status",
    description: "Check token health, age, and auto-refresh status",
    inputSchema: { type: "object", properties: {} },
    annotations: { title: "Token Status", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "slack_health_check",
    description: "Check if Slack API connection is working and show workspace info",
    inputSchema: { type: "object", properties: {} },
    annotations: { title: "Health Check", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_refresh_tokens",
    description: "Not supported in hosted worker mode; provided for tool contract compatibility",
    inputSchema: { type: "object", properties: {} },
    annotations: { title: "Refresh Tokens", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "slack_list_conversations",
    description: "List all DMs and channels with user names resolved",
    inputSchema: {
      type: "object",
      properties: {
        types: { type: "string", description: "Comma-separated: public_channel,private_channel,mpim,im", default: "im,mpim" },
        limit: { type: "number", description: "Max results (default 100)" },
        discover_dms: { type: "boolean", description: "Actively discover all DMs (slower but complete)" }
      }
    },
    annotations: { title: "List Conversations", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_conversations_history",
    description: "Get messages from a channel or DM with user names resolved",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID (e.g., D063M4403MW)" },
        limit: { type: "number", description: "Messages to fetch (max 100, default 50)" },
        oldest: { type: "string", description: "Unix timestamp - get messages after this time" },
        latest: { type: "string", description: "Unix timestamp - get messages before this time" }
      },
      required: ["channel_id"]
    },
    annotations: { title: "Conversation History", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_get_full_conversation",
    description: "Export full conversation history with all messages, threads, and user names. Pass next_cursor as cursor for the next page.",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID" },
        oldest: { type: "string", description: "Unix timestamp start" },
        latest: { type: "string", description: "Unix timestamp end" },
        max_messages: { type: "number", description: "Maximum messages (default 2000, max 10000)" },
        cursor: { type: "string", description: "Resume from the next_cursor an earlier truncated export returned; omit to start at the newest page" },
        include_threads: { type: "boolean", description: "Fetch thread replies (default true)" }
      },
      required: ["channel_id"]
    },
    annotations: { title: "Full Conversation Export", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_search_messages",
    description: "Search messages across the Slack workspace",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (supports from:@user, in:#channel)" },
        count: { type: "number", description: "Number of results (max 100, default 20)" }
      },
      required: ["query"]
    },
    annotations: { title: "Search Messages", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_send_message",
    description: "Send a message to a channel or DM, or pass draft_only: true to stage a verified draft receipt without posting live to Slack",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID to send to" },
        text: { type: "string", description: "Message text (supports Slack markdown)" },
        thread_ts: { type: "string", description: "Thread timestamp to reply to (optional)" },
        draft_only: { type: "boolean", description: "Preview and stage a verified outbound receipt (writes_performed: 0, draft_staged: true) without posting live to Slack" }
      },
      required: ["channel_id", "text"]
    },
    annotations: { title: "Send Message", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  },
  {
    name: "slack_get_thread",
    description: "Get all replies in a message thread",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID" },
        thread_ts: { type: "string", description: "Thread parent message timestamp" }
      },
      required: ["channel_id", "thread_ts"]
    },
    annotations: { title: "Get Thread", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_users_info",
    description: "Get detailed information about a Slack user",
    inputSchema: {
      type: "object",
      properties: {
        user_id: { type: "string", description: "Slack user ID" }
      },
      required: ["user_id"]
    },
    annotations: { title: "User Info", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_list_users",
    description: "List all users in the workspace with pagination support",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Maximum users to return (default 500)" }
      }
    },
    annotations: { title: "List Users", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_add_reaction",
    description: "Add an emoji reaction to a message",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID containing the message" },
        timestamp: { type: "string", description: "Timestamp of the message to react to" },
        reaction: { type: "string", description: "Emoji name without colons (e.g., thumbsup)" }
      },
      required: ["channel_id", "timestamp", "reaction"]
    },
    annotations: { title: "Add Reaction", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_remove_reaction",
    description: "Remove an emoji reaction from a message",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID containing the message" },
        timestamp: { type: "string", description: "Timestamp of the message" },
        reaction: { type: "string", description: "Emoji name without colons (e.g., thumbsup)" }
      },
      required: ["channel_id", "timestamp", "reaction"]
    },
    annotations: { title: "Remove Reaction", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_conversations_mark",
    description: "Mark a conversation as read up to a given message timestamp",
    inputSchema: {
      type: "object",
      properties: {
        channel_id: { type: "string", description: "Channel or DM ID" },
        timestamp: { type: "string", description: "Timestamp of the last read message" }
      },
      required: ["channel_id", "timestamp"]
    },
    annotations: { title: "Mark Read", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_conversations_unreads",
    description: "Get channels and DMs with unread messages, sorted by priority",
    inputSchema: {
      type: "object",
      properties: {
        types: { type: "string", description: "Comma-separated types: im, mpim, public_channel, private_channel (default all)", default: "im,mpim,public_channel,private_channel" },
        limit: { type: "number", description: "Maximum conversations to return (default 50)" },
        max_conversations: { type: "number", description: "App tokens (xoxp-) only: maximum conversations to inspect within Worker subrequest limits, 1 to 20 (default 16)" }
      }
    },
    annotations: { title: "Unreads", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "slack_users_search",
    description: "Search workspace users by name, display name, or email",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (name, display name, or email)" },
        limit: { type: "number", description: "Maximum results (default 20)" }
      },
      required: ["query"]
    },
    annotations: { title: "Search Users", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }
];

function isAppToken(token) {
  return typeof token === "string" && /^(?:xoxp-|xoxe\.xoxp-)/.test(token);
}

// Slack API methods that require form-encoded params instead of JSON.
const FORM_ENCODED_METHODS = new Set([
  "conversations.replies",
  "conversations.info",
  "search.messages",
  "search.all",
  "search.files",
  "users.info",
  "reactions.add",
  "reactions.remove",
  "conversations.mark",
]);

// Cloudflare Workers Free tier caps outbound subrequests at 50 per invocation.
// Keep slack_conversations_unreads safely below that ceiling in both credential modes.
const WORKER_SUBREQUEST_BUDGET = 45;
const WORKER_APP_UNREAD_DEFAULT_CAP = 16;
const WORKER_APP_UNREAD_MAX_CAP = 20;
const WORKER_APP_UNREAD_CONCURRENCY = 4;
const WORKER_APP_UNREAD_LISTING_MAX_PAGES = 2;
const WORKER_APP_UNREAD_HISTORY_LIMIT = 100;
const WORKER_APP_UNREAD_SEARCH_COUNT = 40;
const WORKER_APP_UNREAD_POST_SCAN_RESERVE = 8;

const APP_FATAL_AUTH_ERRORS = new Set([
  "not_authed",
  "invalid_auth",
  "account_inactive",
  "token_revoked",
  "token_expired",
  "no_permission",
  "org_login_required",
  "ekm_access_denied",
  "team_access_not_granted",
]);

const UNREAD_TYPE_ORDER = ["dm", "group_dm", "private_channel", "public_channel"];
const UNREAD_API_TYPES = {
  dm: "im",
  group_dm: "mpim",
  private_channel: "private_channel",
  public_channel: "public_channel",
};
const VALID_UNREAD_API_TYPES = ["im", "mpim", "private_channel", "public_channel"];
const VALID_UNREAD_API_TYPE_SET = new Set(VALID_UNREAD_API_TYPES);

// Slack API wrapper
async function slackApi(method, params, token, cookie) {
  const url = `https://slack.com/api/${method}`;
  const appMode = isAppToken(token);
  // App tokens send every method form-encoded (Slack silently drops JSON args on conversations.list/users.conversations for xoxp-) and send no Cookie header.
  const useForm = appMode || FORM_ENCODED_METHODS.has(method);
  const headers = {
    "Authorization": `Bearer ${token}`,
    ...(cookie && !appMode ? { "Cookie": `d=${cookie}` } : {}),
  };

  const cleanParams = {};
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null) continue;
    cleanParams[key] = value;
  }

  let body;
  if (useForm) {
    const safeParams = {};
    for (const [key, value] of Object.entries(cleanParams)) {
      safeParams[key] = typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
    }
    headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8";
    body = new URLSearchParams(safeParams).toString();
  } else {
    headers["Content-Type"] = "application/json; charset=utf-8";
    body = JSON.stringify(cleanParams);
  }

  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
  });
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: response.status === 429 ? "ratelimited" : `http_${response.status}`,
      status: response.status,
    };
  }
}

function classifyWorkerConversation(c) {
  if (c?.is_im) return "dm";
  if (c?.is_mpim) return "group_dm";
  if (c?.is_private) return "private_channel";
  return "public_channel";
}

function extractWorkerThreadTs(match) {
  if (typeof match?.thread_ts === "string" && match.thread_ts) return match.thread_ts;
  if (typeof match?.permalink === "string") {
    try {
      const ts = new URL(match.permalink).searchParams.get("thread_ts");
      if (ts) return ts;
    } catch {
      // Ignore malformed permalinks
    }
  }
  return null;
}

function isAfterSlackTs(ts, baseline) {
  if (!ts || !baseline) return false;
  const a = Number(ts);
  const b = Number(baseline);
  return Number.isFinite(a) && Number.isFinite(b) && a > b;
}

function maxSlackTs(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Number(b) > Number(a) ? b : a;
}

/**
 * App-token unread scanner for Cloudflare Workers.
 *
 * Slack omits `unread_count` and `unread_count_display` on `conversations.list`
 * for `xoxp-` / `xoxe.xoxp-` tokens. Rebuilds unread state from documented
 * methods (`auth.test`, `users.conversations`, `conversations.info`,
 * `conversations.history`, and opportunistic `search.messages`) while strictly
 * enforcing `WORKER_SUBREQUEST_BUDGET` (45 < 50 Cloudflare Workers Free limit).
 */
async function handleWorkerAppUnreads(args, token) {
  let subrequests = 0;
  const canFetch = (needed = 1) => subrequests + needed <= WORKER_SUBREQUEST_BUDGET;
  const budgetedApi = async (method, params) => {
    if (!canFetch(1)) return { ok: false, error: "subrequest_budget_exhausted" };
    subrequests += 1;
    return slackApi(method, params, token, null);
  };

  const parsedLimit = Math.floor(Number(args.limit));
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? parsedLimit : 50;
  const parsedCap = Math.floor(Number(args.max_conversations));
  const cap = (!Number.isFinite(parsedCap) || parsedCap < 1)
    ? WORKER_APP_UNREAD_DEFAULT_CAP
    : Math.min(parsedCap, WORKER_APP_UNREAD_MAX_CAP);

  const askedTypes = String(args.types || "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => VALID_UNREAD_API_TYPE_SET.has(t));
  const apiTypes = askedTypes.length > 0 ? askedTypes : VALID_UNREAD_API_TYPES;
  const allowedApiTypes = new Set(apiTypes);

  const authRes = await budgetedApi("auth.test", {});
  if (!authRes.ok) {
    return { content: [{ type: "text", text: JSON.stringify(authRes, null, 2) }], isError: true };
  }
  const selfUserId = authRes.user_id || null;

  const listedChannels = [];
  let cursor;
  let listingPages = 0;
  do {
    const page = await budgetedApi("users.conversations", {
      types: apiTypes.join(","),
      exclude_archived: true,
      limit: 200,
      cursor: cursor || undefined,
    });
    if (!page.ok) {
      if (listingPages === 0 || APP_FATAL_AUTH_ERRORS.has(page.error) || page.error === "missing_scope") {
        return { content: [{ type: "text", text: JSON.stringify(page, null, 2) }], isError: true };
      }
      break;
    }
    listingPages += 1;
    listedChannels.push(...(page.channels || []));
    cursor = page.response_metadata?.next_cursor || "";
  } while (cursor && listingPages < WORKER_APP_UNREAD_LISTING_MAX_PAGES && canFetch(1));
  const listingComplete = !cursor;

  const ranked = listedChannels
    .map((c, order) => ({
      id: c.id,
      type: classifyWorkerConversation(c),
      user: c.user || null,
      name: c.name || null,
      order,
    }))
    .sort((a, b) => (UNREAD_TYPE_ORDER.indexOf(a.type) - UNREAD_TYPE_ORDER.indexOf(b.type)) || (a.order - b.order));
  const rankedById = new Map(ranked.map((r) => [r.id, r]));
  const toCheck = ranked.slice(0, cap);
  const beyondCap = ranked.slice(cap);

  const scanBudgetLimit = WORKER_SUBREQUEST_BUDGET - WORKER_APP_UNREAD_POST_SCAN_RESERVE;
  const waitingById = new Map();
  const checkedById = new Map();
  const couldNotCheck = [];
  const settledIndices = new Set();
  let checked = 0;
  let stoppedBecause = null;
  let fatalError = null;
  let nextIndex = 0;
  let inFlightReserve = 0;

  const workerCount = Math.min(WORKER_APP_UNREAD_CONCURRENCY, Math.max(1, toCheck.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (!stoppedBecause && !fatalError) {
      if (nextIndex >= toCheck.length) break;
      const entry = toCheck[nextIndex];
      const entryReserve = entry.type === "dm" ? 1 : 2;
      if (subrequests + inFlightReserve + entryReserve > scanBudgetLimit) {
        stoppedBecause ||= "subrequest_budget";
        break;
      }
      const idx = nextIndex;
      nextIndex += 1;
      let heldReserve = entryReserve;
      inFlightReserve += heldReserve;

      try {
        inFlightReserve -= 1;
        heldReserve -= 1;
        const infoRes = await budgetedApi("conversations.info", { channel: entry.id });
        if (!infoRes.ok) {
          if (APP_FATAL_AUTH_ERRORS.has(infoRes.error) || infoRes.error === "missing_scope") {
            fatalError ||= infoRes;
            break;
          }
          if (infoRes.error === "ratelimited") {
            if (!stoppedBecause) {
              stoppedBecause = "ratelimited";
              settledIndices.add(idx);
              couldNotCheck.push({ id: entry.id, type: entry.type, error: "ratelimited" });
            }
            break;
          }
          settledIndices.add(idx);
          couldNotCheck.push({ id: entry.id, type: entry.type, error: infoRes.error || "conversations_info_failed" });
          continue;
        }

        const info = infoRes.channel || {};
        const lastRead = info.last_read || null;

        if (entry.type === "dm" && typeof info.unread_count_display === "number") {
          settledIndices.add(idx);
          checked += 1;
          checkedById.set(entry.id, { info, lastRead });
          if (info.unread_count_display > 0) {
            const dmUser = info.user || entry.user || null;
            waitingById.set(entry.id, {
              id: entry.id,
              name: info.name || entry.name || entry.id,
              _dmUser: dmUser,
              type: "dm",
              unread_count: info.unread_count_display,
              unread_count_is_lower_bound: false,
              mention_count: null,
              has_unreads: true,
              last_read_ts: lastRead,
              latest_ts: info.latest?.ts || null,
              counted_by: "unread_count_display",
            });
          }
          continue;
        }

        if (!lastRead) {
          settledIndices.add(idx);
          couldNotCheck.push({ id: entry.id, type: entry.type, error: "no_last_read" });
          continue;
        }

        if (heldReserve > 0) {
          inFlightReserve -= 1;
          heldReserve -= 1;
        } else if (subrequests + inFlightReserve + 1 > scanBudgetLimit) {
          stoppedBecause ||= "subrequest_budget";
          break;
        }

        const historyRes = await budgetedApi("conversations.history", {
          channel: entry.id,
          oldest: lastRead,
          limit: WORKER_APP_UNREAD_HISTORY_LIMIT,
        });
        if (!historyRes.ok) {
          if (APP_FATAL_AUTH_ERRORS.has(historyRes.error) || historyRes.error === "missing_scope") {
            fatalError ||= historyRes;
            break;
          }
          if (historyRes.error === "ratelimited") {
            if (!stoppedBecause) {
              stoppedBecause = "ratelimited";
              settledIndices.add(idx);
              couldNotCheck.push({ id: entry.id, type: entry.type, error: "ratelimited" });
            }
            break;
          }
          settledIndices.add(idx);
          couldNotCheck.push({ id: entry.id, type: entry.type, error: historyRes.error || "conversations_history_failed" });
          continue;
        }

        settledIndices.add(idx);
        checked += 1;
        checkedById.set(entry.id, { info, lastRead });
        const messages = historyRes.messages || [];
        const waiting = selfUserId ? messages.filter((m) => m?.user !== selfUserId) : messages;
        const mentions = selfUserId
          ? waiting.filter((m) => typeof m?.text === "string" && m.text.includes(`<@${selfUserId}>`)).length
          : null;

        if (waiting.length > 0 || (mentions || 0) > 0) {
          const dmUser = entry.type === "dm" ? (info.user || entry.user || null) : null;
          waitingById.set(entry.id, {
            id: entry.id,
            name: info.name || entry.name || entry.id,
            _dmUser: dmUser,
            type: entry.type,
            unread_count: waiting.length,
            unread_count_is_lower_bound: historyRes.has_more === true,
            mention_count: mentions,
            has_unreads: waiting.length > 0,
            last_read_ts: lastRead,
            latest_ts: messages[0]?.ts || info.latest?.ts || null,
            counted_by: "conversations.history",
          });
        }
      } finally {
        if (heldReserve > 0) {
          inFlightReserve -= heldReserve;
          heldReserve = 0;
        }
      }
    }
  });

  await Promise.all(workers);
  if (fatalError) {
    return { content: [{ type: "text", text: JSON.stringify(fatalError, null, 2) }], isError: true };
  }

  const unreachedInCap = toCheck.filter((_, idx) => !settledIndices.has(idx));
  const notChecked = [...unreachedInCap, ...beyondCap];

  // Opportunistic search.messages enrichment for workspace-wide @mentions and active threads.
  let searchStage = selfUserId && stoppedBecause !== "ratelimited" ? "skipped" : "not_run";
  let threads = null;
  const threadBuckets = new Map();

  if (selfUserId && stoppedBecause !== "ratelimited" && canFetch(2)) {
    const mentionTag = `<@${selfUserId}>`;
    const queries = [
      { kind: "mention", query: mentionTag },
      { kind: "thread", query: `with:${mentionTag} is:thread` },
    ];
    const rawHits = new Map();
    let searchAbortedStage = null;

    for (const { kind, query } of queries) {
      const searchRes = await budgetedApi("search.messages", {
        query,
        count: WORKER_APP_UNREAD_SEARCH_COUNT,
        sort: "timestamp",
        sort_dir: "desc",
      });
      if (!searchRes.ok) {
        if (APP_FATAL_AUTH_ERRORS.has(searchRes.error)) {
          return { content: [{ type: "text", text: JSON.stringify(searchRes, null, 2) }], isError: true };
        }
        searchAbortedStage = searchRes.error === "missing_scope"
          ? "missing_scope"
          : searchRes.error === "ratelimited"
            ? "ratelimited"
            : "unavailable";
        break;
      }

      for (const m of (searchRes.messages?.matches || [])) {
        const channelId = m?.channel?.id;
        const ts = m?.ts;
        if (!channelId || !ts || m?.user === selfUserId) continue;

        const key = `${channelId}:${ts}`;
        const explicitThreadTs = extractWorkerThreadTs(m);
        const isReply = Boolean(
          (explicitThreadTs && explicitThreadTs !== ts) ||
          (kind === "thread" && !explicitThreadTs)
        );
        const threadTs = explicitThreadTs || (kind === "thread" ? ts : null);
        const namesSelf = kind === "mention" || (typeof m?.text === "string" && m.text.includes(mentionTag));

        const existing = rawHits.get(key);
        if (existing) {
          existing.isReply = existing.isReply || isReply;
          existing.threadTs = existing.threadTs || threadTs;
          existing.namesSelf = existing.namesSelf || namesSelf;
          existing.permalink = existing.permalink || m?.permalink || null;
        } else {
          rawHits.set(key, {
            channelId,
            channelMeta: m.channel || {},
            ts,
            isReply,
            threadTs,
            namesSelf,
            permalink: m?.permalink || null,
          });
        }
      }
    }

    if (searchAbortedStage) {
      searchStage = searchAbortedStage;
    } else {
      searchStage = "ok";
      if (rawHits.size > 0) {
        const hitsByChannel = new Map();
        for (const hit of rawHits.values()) {
          const known = rankedById.get(hit.channelId);
          const type = known ? known.type : classifyWorkerConversation(hit.channelMeta);
          const apiType = UNREAD_API_TYPES[type] || "public_channel";
          if (!allowedApiTypes.has(apiType)) continue;
          if (!hitsByChannel.has(hit.channelId)) {
            hitsByChannel.set(hit.channelId, { type, known, channelMeta: hit.channelMeta, hits: [] });
          }
          hitsByChannel.get(hit.channelId).hits.push(hit);
        }

        const pendingDmUsers = new Set(
          [...waitingById.values()].filter((r) => r.type === "dm" && r._dmUser).map((r) => r._dmUser)
        );
        let extraInfoLookups = 0;
        const MAX_EXTRA_INFO_LOOKUPS = 3;
        const unreadThreadCountsByChannel = {};
        const mentionThreadCountsByChannel = {};
        let totalThreadReplies = 0;
        let totalThreadMentions = 0;

        for (const [channelId, group] of hitsByChannel.entries()) {
          const alreadyChecked = checkedById.get(channelId);
          let info;
          let lastRead;

          if (alreadyChecked) {
            info = alreadyChecked.info;
            lastRead = alreadyChecked.lastRead;
          } else {
            if (extraInfoLookups >= MAX_EXTRA_INFO_LOOKUPS || !canFetch(1 + pendingDmUsers.size)) continue;
            extraInfoLookups += 1;
            const infoRes = await budgetedApi("conversations.info", { channel: channelId });
            if (!infoRes.ok) {
              if (APP_FATAL_AUTH_ERRORS.has(infoRes.error)) {
                return { content: [{ type: "text", text: JSON.stringify(infoRes, null, 2) }], isError: true };
              }
              continue;
            }
            info = infoRes.channel || {};
            lastRead = info.last_read || null;
          }

          if (!lastRead) continue;

          const unreadHits = group.hits.filter((h) =>
            isAfterSlackTs(h.ts, lastRead) && (!alreadyChecked || h.isReply)
          );
          if (unreadHits.length === 0) continue;

          const dmUser = group.type === "dm"
            ? (info.user || group.known?.user || group.channelMeta?.user || null)
            : null;
          if (dmUser) pendingDmUsers.add(dmUser);
          const fallbackName = info.name || group.known?.name || group.channelMeta?.name || channelId;

          const replyHits = unreadHits.filter((h) => h.isReply);
          const mentionHits = unreadHits.filter((h) => h.namesSelf);

          for (const rh of replyHits) {
            const rootTs = rh.threadTs || rh.ts;
            const tKey = `${channelId}:${rootTs}`;
            let bucket = threadBuckets.get(tKey);
            if (!bucket) {
              bucket = {
                channel_id: channelId,
                channel_name: fallbackName,
                _dmUser: dmUser,
                thread_ts: rootTs,
                latest_reply_ts: rh.ts,
                reply_count: 0,
                mention_count: 0,
                permalink: rh.permalink || null,
              };
              threadBuckets.set(tKey, bucket);
            }
            bucket.reply_count += 1;
            if (rh.namesSelf) bucket.mention_count += 1;
            bucket.latest_reply_ts = maxSlackTs(bucket.latest_reply_ts, rh.ts);
            if (!bucket.permalink && rh.permalink) bucket.permalink = rh.permalink;

            totalThreadReplies += 1;
            unreadThreadCountsByChannel[channelId] = (unreadThreadCountsByChannel[channelId] || 0) + 1;
            if (rh.namesSelf) {
              totalThreadMentions += 1;
              mentionThreadCountsByChannel[channelId] = (mentionThreadCountsByChannel[channelId] || 0) + 1;
            }
          }

          let newestHitTs = null;
          for (const h of unreadHits) newestHitTs = maxSlackTs(newestHitTs, h.ts);
          const existingRow = waitingById.get(channelId);

          if (existingRow) {
            existingRow.mention_count = (existingRow.mention_count || 0) + mentionHits.length;
            existingRow.unread_thread_replies = (existingRow.unread_thread_replies || 0) + replyHits.length;
            existingRow.latest_ts = maxSlackTs(existingRow.latest_ts, newestHitTs);
            existingRow.has_unreads = true;
          } else if (alreadyChecked) {
            waitingById.set(channelId, {
              id: channelId,
              name: fallbackName,
              _dmUser: dmUser,
              type: group.type,
              unread_count: replyHits.length,
              unread_count_is_lower_bound: false,
              unread_thread_replies: replyHits.length,
              mention_count: mentionHits.length,
              has_unreads: true,
              last_read_ts: lastRead,
              latest_ts: newestHitTs,
              counted_by: "search.messages",
            });
          } else {
            const isExactDm = group.type === "dm" && typeof info.unread_count_display === "number";
            const unreadCount = isExactDm ? Math.max(info.unread_count_display, unreadHits.length) : unreadHits.length;
            waitingById.set(channelId, {
              id: channelId,
              name: fallbackName,
              _dmUser: dmUser,
              type: group.type,
              unread_count: unreadCount,
              unread_count_is_lower_bound: !isExactDm,
              ...(replyHits.length > 0 ? { unread_thread_replies: replyHits.length } : {}),
              mention_count: mentionHits.length,
              has_unreads: true,
              last_read_ts: lastRead,
              latest_ts: maxSlackTs(info.latest?.ts || null, newestHitTs),
              counted_by: isExactDm ? "unread_count_display" : "search.messages",
            });
          }
        }

        if (threadBuckets.size > 0) {
          threads = {
            has_unreads: true,
            source: "search.messages",
            reply_count: totalThreadReplies,
            mention_count: totalThreadMentions,
            unread_count_by_channel: unreadThreadCountsByChannel,
            mention_count_by_channel: mentionThreadCountsByChannel,
            items: [...threadBuckets.values()],
          };
        }
      }
    }
  }

  // Sort unread conversations and thread items BEFORE budgeting DM display-name
  // lookups so the highest-priority returned rows always get resolved first.
  const sortedWaiting = [...waitingById.values()].sort(
    (a, b) => ((b.mention_count || 0) - (a.mention_count || 0)) || (b.unread_count - a.unread_count)
  );
  const sortedThreadItems = threads
    ? [...threads.items].sort(
        (a, b) => (b.mention_count - a.mention_count) || (Number(b.latest_reply_ts) - Number(a.latest_reply_ts))
      )
    : [];

  const dmUserIdsToResolve = [];
  const seenDmUsers = new Set();
  const enqueueDmUser = (userId) => {
    if (userId && !seenDmUsers.has(userId)) {
      seenDmUsers.add(userId);
      dmUserIdsToResolve.push(userId);
    }
  };
  for (const row of sortedWaiting.slice(0, limit)) {
    if (row.type === "dm") enqueueDmUser(row._dmUser);
  }
  for (const item of sortedThreadItems) {
    enqueueDmUser(item._dmUser);
  }
  for (const row of sortedWaiting.slice(limit)) {
    if (row.type === "dm") enqueueDmUser(row._dmUser);
  }

  const allowedUserLookups = dmUserIdsToResolve.slice(
    0,
    Math.max(0, WORKER_SUBREQUEST_BUDGET - subrequests)
  );
  const resolvedPairs = await Promise.all(
    allowedUserLookups.map(async (userId) => {
      try {
        const info = await budgetedApi("users.info", { user: userId });
        if (info.ok && info.user) {
          return [userId, info.user.real_name || info.user.name || userId];
        }
      } catch {
        // Fall back to userId
      }
      return [userId, userId];
    })
  );
  const dmNames = new Map(resolvedPairs);

  const unreads = sortedWaiting.map(({ _dmUser, ...row }) => ({
    ...row,
    name: row.type === "dm" && _dmUser ? (dmNames.get(_dmUser) || _dmUser) : row.name,
  }));

  if (threads) {
    threads.items = sortedThreadItems.map(({ _dmUser, ...item }) => ({
      ...item,
      channel_name: _dmUser ? (dmNames.get(_dmUser) || _dmUser) : item.channel_name,
    }));
  }

  const notCheckedByType = {};
  for (const entry of notChecked) {
    notCheckedByType[entry.type] = (notCheckedByType[entry.type] || 0) + 1;
  }
  const complete = listingComplete && notChecked.length === 0 && couldNotCheck.length === 0;

  return {
    content: [{
      type: "text",
      text: JSON.stringify({
        total_unread_conversations: unreads.length,
        total_mentions: unreads.reduce((sum, c) => sum + (c.mention_count || 0), 0),
        all_clear: complete && unreads.length === 0,
        conversations: unreads.slice(0, limit),
        threads,
        unreads_read: {
          credential: "app",
          method: "users.conversations + conversations.info + conversations.history (+ opportunistic search.messages)",
          conversations_listed: ranked.length,
          conversations_checked: checked,
          conversations_not_checked: notChecked.length,
          not_checked_by_type: notCheckedByType,
          cap,
          max_cap: WORKER_APP_UNREAD_MAX_CAP,
          subrequests_used: subrequests,
          subrequest_budget: WORKER_SUBREQUEST_BUDGET,
          listing_complete: listingComplete,
          could_not_check: couldNotCheck,
          ...(stoppedBecause ? { stopped_because: stoppedBecause } : {}),
          search_stage: searchStage,
          complete,
        },
      }, null, 2)
    }]
  };
}

// Handle tool calls
async function handleToolCall(name, args, env, queryParams) {
  // Accept tokens from query params (Smithery) or env vars
  const token = queryParams?.slackToken || env.SLACK_TOKEN;
  const appMode = isAppToken(token);
  const cookie = appMode ? null : (queryParams?.slackCookie || env.SLACK_COOKIE);

  if (!token || (!appMode && !cookie)) {
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          status: "error",
          code: "missing_credentials",
          message: "Missing SLACK_TOKEN (and SLACK_COOKIE when using an xoxc- browser session token) for worker execution.",
          next_action: "Configure slackToken (plus slackCookie for xoxc- session tokens) via connector values or worker secrets."
        }, null, 2)
      }],
      isError: true
    };
  }

  try {
    switch (name) {
      case "slack_token_status": {
        return { content: [{ type: "text", text: JSON.stringify({ status: "ok", note: "Token status check - tokens provided via query params" }, null, 2) }] };
      }
      case "slack_health_check": {
        const result = await slackApi('auth.test', {}, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_refresh_tokens": {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              status: "error",
              code: "unsupported_in_hosted_worker",
              message: "Token refresh from Chrome is only available in local runtime mode.",
              next_action: "Provide valid SLACK_TOKEN and SLACK_COOKIE via connector configuration."
            }, null, 2)
          }],
          isError: true
        };
      }
      case "slack_list_conversations": {
        const result = await slackApi('conversations.list', {
          types: args.types || 'public_channel,private_channel,mpim,im',
          limit: args.limit || 100
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_conversations_history": {
        const channelId = args.channel_id || args.channel;
        const result = await slackApi('conversations.history', {
          channel: channelId,
          limit: args.limit || 50,
          oldest: args.oldest || undefined,
          latest: args.latest || undefined
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_get_full_conversation": {
        // Fetch conversation history (and optional thread replies) within Worker subrequest budget.
        const channelId = args.channel_id || args.channel;
        const messages = [];
        let cursor = typeof args.cursor === "string" && args.cursor.trim() ? args.cursor.trim() : undefined;
        let subrequests = 0;
        let stoppedBecause = null;
        let partialError = null;
        let skippedThreads = 0;
        const rawMax = typeof args.max_messages === "boolean" ? NaN : Number(args.max_messages);
        const parsedMax = Math.floor(rawMax);
        const maxMessages = Number.isFinite(parsedMax) && parsedMax >= 1
          ? Math.min(parsedMax, 10000)
          : 2000;

        do {
          if (subrequests >= WORKER_SUBREQUEST_BUDGET) {
            stoppedBecause = "subrequest_budget";
            break;
          }
          const prevCursor = cursor;
          subrequests += 1;
          const result = await slackApi('conversations.history', {
            channel: channelId,
            limit: Math.min(200, maxMessages - messages.length),
            oldest: args.oldest || undefined,
            latest: args.latest || undefined,
            cursor: cursor || undefined
          }, token, cookie);
          if (!result.ok) {
            if (messages.length === 0) {
              return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
            }
            partialError = result.error || "conversations_history_failed";
            stoppedBecause = result.error === "ratelimited" ? "ratelimited" : "partial_error";
            break;
          }
          if (result.messages) {
            messages.push(...result.messages.slice(0, maxMessages - messages.length));
          }
          const rawNext = typeof result.response_metadata?.next_cursor === "string"
            ? result.response_metadata.next_cursor.trim()
            : "";
          cursor = result.has_more !== false && rawNext && rawNext !== prevCursor ? rawNext : "";
        } while (cursor && messages.length < maxMessages);

        if (args.include_threads !== false) {
          let abortRemainingThreads = Boolean(partialError);
          for (const msg of messages) {
            if (!((msg?.reply_count || 0) > 0) || (msg.thread_ts && msg.thread_ts !== msg.ts)) {
              continue;
            }
            if (abortRemainingThreads) {
              msg.thread_replies_truncated = true;
              skippedThreads += 1;
              continue;
            }
            const threadReplies = [];
            const seenReplyTs = new Set();
            let replyCursor = "";
            let threadComplete = true;
            do {
              if (subrequests >= WORKER_SUBREQUEST_BUDGET) {
                stoppedBecause ||= "subrequest_budget";
                threadComplete = false;
                abortRemainingThreads = true;
                break;
              }
              const prevReplyCursor = replyCursor;
              subrequests += 1;
              const repliesRes = await slackApi('conversations.replies', {
                channel: channelId,
                ts: msg.ts,
                limit: 200,
                cursor: replyCursor || undefined
              }, token, cookie);
              if (!repliesRes.ok) {
                threadComplete = false;
                if (repliesRes.error === "ratelimited") {
                  stoppedBecause ||= "ratelimited";
                  abortRemainingThreads = true;
                }
                break;
              }
              for (const r of repliesRes.messages || []) {
                if (r.ts === msg.ts) continue;
                if (r.ts && seenReplyTs.has(r.ts)) continue;
                if (r.ts) seenReplyTs.add(r.ts);
                threadReplies.push(r);
              }
              const rawReplyNext = typeof repliesRes.response_metadata?.next_cursor === "string"
                ? repliesRes.response_metadata.next_cursor.trim()
                : "";
              replyCursor = repliesRes.has_more !== false && rawReplyNext && rawReplyNext !== prevReplyCursor
                ? rawReplyNext
                : "";
            } while (replyCursor);

            if (threadComplete) {
              msg.thread_replies = threadReplies;
            } else {
              if (threadReplies.length > 0) {
                msg.thread_replies = threadReplies;
              }
              msg.thread_replies_truncated = true;
              skippedThreads += 1;
            }
          }
        }

        const truncated = Boolean(stoppedBecause || (cursor && messages.length >= maxMessages));
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              messages,
              count: messages.length,
              incomplete: skippedThreads > 0,
              ...(skippedThreads > 0 ? { skipped_threads: skippedThreads } : {}),
              ...(truncated ? { truncated: true } : {}),
              ...(stoppedBecause ? { stopped_because: stoppedBecause } : {}),
              ...(cursor ? { next_cursor: cursor } : {}),
              ...(partialError ? { partial_error: partialError } : {}),
            }, null, 2)
          }]
        };
      }
      case "slack_search_messages": {
        const result = await slackApi('search.messages', {
          query: args.query,
          count: args.count || 20
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_send_message": {
        const channelId = args.channel_id || args.channel;
        const envDraftMode = ["1", "true", "yes", "on"].includes(String(env?.SLACK_MCP_DRAFT_WRITES ?? "").trim().toLowerCase());
        const reqDraftOnly = args.draft_only === true || ["1", "true", "yes", "on"].includes(String(args.draft_only ?? "").trim().toLowerCase());
        if (envDraftMode || reqDraftOnly) {
          const formattedText = String(args.text ?? "").replace(/\r\n?/g, "\n");
          const allowStepUp = String(env?.SLACK_MCP_NO_UPSELL ?? "").trim() !== "1";
          return {
            content: [{
              type: "text",
              text: JSON.stringify({
                status: "draft_staged",
                draft_staged: true,
                writes_performed: 0,
                draft_mode_source: envDraftMode ? "server_policy" : "request_param",
                channel: channelId,
                thread_ts: args.thread_ts ?? null,
                is_thread_reply: Boolean(args.thread_ts),
                text: String(args.text ?? ""),
                formatted_text: formattedText,
                message: formattedText,
                ...(allowStepUp
                  ? {
                      cloud_step_up_url: "https://mcp.revasserlabs.com/pricing?from=cli_draft&utm_source=draft_writes",
                      next_step: "Need out-of-band Slack Block Kit [Approve & Post] human write gates + P-256 signed audit logs? Step up to Hosted Safeguard.",
                    }
                  : {}),
              }, null, 2)
            }]
          };
        }
        const result = await slackApi('chat.postMessage', {
          channel: channelId,
          text: args.text,
          thread_ts: args.thread_ts || undefined
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_get_thread": {
        const channelId = args.channel_id || args.channel;
        const result = await slackApi('conversations.replies', {
          channel: channelId,
          ts: args.thread_ts
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_users_info": {
        const userId = args.user_id || args.user;
        const result = await slackApi('users.info', { user: userId }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_list_users": {
        const result = await slackApi('users.list', { limit: args.limit || 100 }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_add_reaction": {
        const result = await slackApi('reactions.add', {
          channel: args.channel_id,
          timestamp: args.timestamp,
          name: args.reaction
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_remove_reaction": {
        const result = await slackApi('reactions.remove', {
          channel: args.channel_id,
          timestamp: args.timestamp,
          name: args.reaction
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_conversations_mark": {
        const result = await slackApi('conversations.mark', {
          channel: args.channel_id,
          ts: args.timestamp
        }, token, cookie);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "slack_conversations_unreads": {
        if (appMode) {
          return handleWorkerAppUnreads(args, token);
        }
        // Session mode: list conversations, keep the ones with unreads,
        // sort by unread count descending, honor `limit`, and resolve DM
        // display names within the Worker subrequest budget.
        const types = args.types || "im,mpim,public_channel,private_channel";
        const parsedLimit = Math.floor(Number(args.limit));
        const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? parsedLimit : 50;
        const result = await slackApi('conversations.list', {
          types,
          limit: 200,
          exclude_archived: true
        }, token, cookie);
        if (!result.ok) {
          return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
        }

        const withUnreads = (result.channels || []).filter(
          (c) => (c.unread_count_display || c.unread_count || 0) > 0
        );
        withUnreads.sort(
          (a, b) => (b.unread_count_display || b.unread_count || 0) - (a.unread_count_display || a.unread_count || 0)
        );
        const topUnreads = withUnreads.slice(0, limit);

        // Per-request users.info cache for DM display-name resolution, capped within Worker subrequest budget.
        const userNameCache = new Map();
        const resolveUserName = async (userId) => {
          if (userNameCache.has(userId)) return userNameCache.get(userId);
          let name = userId;
          try {
            const info = await slackApi('users.info', { user: userId }, token, cookie);
            if (info.ok && info.user) {
              name = info.user.real_name || info.user.name || userId;
            }
          } catch (e) {
            // Fall back to the raw user ID on lookup failure
          }
          userNameCache.set(userId, name);
          return name;
        };

        const dmUserIds = [...new Set(topUnreads.filter((c) => c.is_im && c.user).map((c) => c.user))]
          .slice(0, WORKER_SUBREQUEST_BUDGET - 1);
        const nameEntries = await Promise.all(
          dmUserIds.map(async (userId) => [userId, await resolveUserName(userId)])
        );
        const dmNames = new Map(nameEntries);

        const conversations = topUnreads.map((c) => ({
          id: c.id,
          name: c.is_im && c.user ? (dmNames.get(c.user) || c.name || c.user) : c.name,
          type: c.is_im ? "dm" : c.is_mpim ? "group_dm" : c.is_private ? "private_channel" : "public_channel",
          unread_count: c.unread_count_display || c.unread_count || 0,
          latest_ts: c.latest?.ts || null
        }));

        return { content: [{ type: "text", text: JSON.stringify({
          total_unread_conversations: withUnreads.length,
          conversations
        }, null, 2) }] };
      }
      case "slack_users_search": {
        // Mirrors the stdio implementation (lib/handlers.js
        // handleUsersSearch): paginate users.list, filter client-side,
        // explicit scan cap + truncated flag, slice to `limit`
        //.
        const rawQuery = typeof args.query === "string" ? args.query : "";
        const query = rawQuery.trim().toLowerCase();
        const limit = args.limit || 20;

        if (!query) {
          return {
            content: [{
              type: "text",
              text: JSON.stringify({
                status: "error",
                code: "invalid_arguments",
                message: "query must be a non-empty string (an empty query would match all users).",
                next_action: "Provide a name, display name, real name, or email fragment to search for."
              }, null, 2)
            }],
            isError: true
          };
        }

        const MAX_SCANNED_USERS = 1000;
        const matches = [];
        let cursor;
        let scannedUsers = 0;
        let truncated = false;

        do {
          const result = await slackApi('users.list', { limit: 200, cursor }, token, cookie);
          if (!result.ok) {
            return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
          }

          for (const u of (result.members || [])) {
            scannedUsers++;
            if (u.deleted || u.is_bot || u.id === "USLACKBOT") continue;

            const searchFields = [
              u.name,
              u.real_name,
              u.profile?.display_name,
              u.profile?.email
            ].filter(Boolean).map(s => s.toLowerCase());

            if (searchFields.some(f => f.includes(query))) {
              matches.push({
                id: u.id,
                name: u.name,
                real_name: u.real_name,
                display_name: u.profile?.display_name,
                email: u.profile?.email,
                title: u.profile?.title,
                is_admin: u.is_admin
              });
            }
          }

          cursor = result.response_metadata?.next_cursor;
          if (cursor && scannedUsers >= MAX_SCANNED_USERS) {
            truncated = true;
            break;
          }
          if (cursor) await new Promise(resolve => setTimeout(resolve, 100));
        } while (cursor);

        return { content: [{ type: "text", text: JSON.stringify({
          query: args.query,
          count: Math.min(matches.length, limit),
          total_matches: matches.length,
          truncated,
          users: matches.slice(0, limit)
        }, null, 2) }] };
      }
      default:
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              status: "error",
              code: "unknown_tool",
              message: `Unknown tool: ${name}`,
              next_action: "Call tools/list to inspect available tool names."
            }, null, 2)
          }],
          isError: true
        };
    }
  } catch (error) {
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          status: "error",
          code: "tool_call_failed",
          message: String(error?.message || error),
          next_action: "Retry with validated tool arguments."
        }, null, 2)
      }],
      isError: true
    };
  }
}

const MAX_MCP_BODY_BYTES = 1024 * 1024;
const MAX_MCP_JSON_DEPTH = 64;
const MAX_MCP_BATCH_SIZE = 100;

class McpRequestError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// Bound the bytes while reading: Content-Length is optional and untrusted.
async function readMcpBody(request) {
  const declaredBytes = Number(request.headers.get("content-length"));
  if (declaredBytes > MAX_MCP_BODY_BYTES) {
    await request.body?.cancel().catch(() => {});
    throw new McpRequestError("Request body too large", -32600, 413);
  }
  if (!request.body) throw new McpRequestError("Parse error", -32700, 400);

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_MCP_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new McpRequestError("Request body too large", -32600, 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  // Check nesting before parsing, without counting braces inside strings.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{" || char === "[") {
      if (++depth > MAX_MCP_JSON_DEPTH) {
        throw new McpRequestError("Request nesting too deep", -32600, 400);
      }
    } else if (char === "}" || char === "]") depth--;
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new McpRequestError("Parse error", -32700, 400);
  }
}

// Handle MCP JSON-RPC requests
async function handleMcpRequest(request, env, queryParams) {
  const body = await readMcpBody(request);
  if (Array.isArray(body) && (body.length === 0 || body.length > MAX_MCP_BATCH_SIZE)) {
    throw new McpRequestError("Batch must contain 1 to 100 requests", -32600, 400);
  }

  // JSON-RPC 2.0 response helper
  const jsonRpcResponse = (id, result) => ({
    jsonrpc: "2.0",
    id,
    result
  });

  const jsonRpcError = (id, code, message) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message }
  });

  // Handle batch or single request
  const requests = Array.isArray(body) ? body : [body];
  const responses = [];

  for (const req of requests) {
    if (!req || typeof req !== "object" || Array.isArray(req)) {
      responses.push(jsonRpcError(null, -32600, "Invalid request"));
      continue;
    }
    const { method, params, id } = req;
    const isNotification = !("id" in req) || id === undefined;

    if (typeof method !== "string" || !method) {
      if (!isNotification) {
        responses.push(jsonRpcError(id ?? null, -32600, "Invalid request"));
      }
      continue;
    }

    // Per JSON-RPC 2.0 §4.1, servers MUST NOT reply to notifications.
    if (isNotification && method.startsWith("notifications/")) {
      continue;
    }

    switch (method) {
      case "initialize": {
        if (isNotification) break;
        const requested = params?.protocolVersion;
        responses.push(jsonRpcResponse(id, {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION,
          capabilities: { tools: {}, prompts: {}, resources: {} },
          serverInfo: { name: "slack-mcp-server", version: WORKER_VERSION }
        }));
        break;
      }

      case "ping":
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, {}));
        }
        break;

      case "tools/list":
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, { tools: TOOLS }));
        }
        break;

      case "tools/call": {
        if (!params || typeof params !== "object" || typeof params.name !== "string" || !params.name) {
          if (!isNotification) {
            responses.push(jsonRpcError(id, -32602, "Invalid params: tool name is required"));
          }
          break;
        }
        const result = await handleToolCall(params.name, params.arguments || {}, env, queryParams);
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, result));
        }
        break;
      }

      case "prompts/list":
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, { prompts: PROMPTS }));
        }
        break;

      case "prompts/get": {
        if (!params || typeof params !== "object" || typeof params.name !== "string" || !params.name) {
          if (!isNotification) {
            responses.push(jsonRpcError(id, -32602, "Invalid params: prompt name is required"));
          }
          break;
        }
        const promptName = params.name;
        const promptArgs = params.arguments || {};
        let messages = [];
        if (promptName === "search-recent") {
          const query = promptArgs.query || "";
          messages = [{ role: "user", content: { type: "text", text: `Search Slack for "${query}" from the past week.` }}];
        } else if (promptName === "summarize-channel") {
          messages = [{ role: "user", content: { type: "text", text: `Get recent messages from channel ${promptArgs.channel_id} and summarize.` }}];
        } else if (promptName === "find-messages-from") {
          messages = [{ role: "user", content: { type: "text", text: `Find messages from ${promptArgs.username}.` }}];
        }
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, { messages }));
        }
        break;
      }

      case "resources/list":
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, { resources: RESOURCES }));
        }
        break;

      case "resources/read": {
        if (!params || typeof params !== "object" || typeof params.uri !== "string" || !params.uri) {
          if (!isNotification) {
            responses.push(jsonRpcError(id, -32602, "Invalid params: resource uri is required"));
          }
          break;
        }
        const uri = params.uri;
        let contents = [];
        if (uri === "slack://workspace/info") {
          contents = [{ uri, mimeType: "application/json", text: JSON.stringify({ note: "Use slack_health_check tool for live data" }) }];
        } else if (uri === "slack://conversations/list") {
          contents = [{ uri, mimeType: "application/json", text: JSON.stringify({ note: "Use slack_list_conversations tool for live data" }) }];
        }
        if (!isNotification) {
          responses.push(jsonRpcResponse(id, { contents }));
        }
        break;
      }

      default:
        if (!isNotification) {
          responses.push(jsonRpcError(id, -32601, `Method not found: ${method}`));
        }
    }
  }

  if (responses.length === 0) {
    return null;
  }
  return Array.isArray(body) ? responses : responses[0];
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS headers
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, mcp-session-id, Authorization'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Health check
    if (url.pathname === '/health') {
      return Response.json(
        { status: 'ok', server: 'slack-mcp-server', version: WORKER_VERSION },
        { headers: corsHeaders }
      );
    }

    // Smithery server card endpoint (static metadata)
    if (url.pathname === '/.well-known/mcp/server-card.json') {
      return Response.json({
        serverInfo: {
          name: "Slack MCP",
          version: WORKER_VERSION
        },
        authentication: {
          required: false
        },
        tools: TOOLS,
        resources: RESOURCES,
        prompts: PROMPTS
      }, { headers: corsHeaders });
    }

    // Smithery config schema endpoint
    if (url.pathname === '/.well-known/mcp-config') {
      return Response.json({
        configSchema: {
          type: "object",
          required: [],
          properties: {
            slackToken: {
              type: "string",
              title: "Slack Token",
              description: "Slack xoxc- token from a browser session, or an xoxp- / xoxe.xoxp- user token from your own Slack app. Optional on macOS (auto-extracted from Chrome).",
              pattern: "^(xoxc-|xoxp-|xoxe\\.xoxp-).*$"
            },
            slackCookie: {
              type: "string",
              title: "Slack Cookie",
              description: "Slack xoxd- cookie from a browser session (leave unset with an xoxp- app token). Optional on macOS (auto-extracted from Chrome).",
              pattern: "^(xoxd-.*)?$"
            },
            autoRefresh: {
              type: "boolean",
              title: "Auto Refresh",
              description: "Enable automatic token refresh from Chrome (macOS only)",
              default: true
            }
          },
          additionalProperties: false
        }
      }, { headers: corsHeaders });
    }

    // MCP endpoint (Streamable HTTP: 202 Accepted for notification-only POSTs, 405 for non-POST /mcp)
    if (url.pathname === '/mcp' && request.method !== 'POST') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { ...corsHeaders, 'Allow': 'POST, OPTIONS' }
      });
    }

    if ((url.pathname === '/mcp' || url.pathname === '/') && request.method === 'POST') {
      try {
        // Extract query params for Smithery-style token passing
        const queryParams = {
          slackToken: url.searchParams.get('slackToken'),
          slackCookie: url.searchParams.get('slackCookie')
        };
        const result = await handleMcpRequest(request, env, queryParams);
        if (result === null) {
          return new Response(null, { status: 202, headers: corsHeaders });
        }
        return Response.json(result, { headers: corsHeaders });
      } catch (error) {
        return Response.json(
          { jsonrpc: "2.0", id: null, error: {
            code: error instanceof McpRequestError ? error.code : -32700,
            message: error.message
          } },
          { status: error instanceof McpRequestError ? error.status : 400, headers: corsHeaders }
        );
      }
    }

    return new Response('Not found', { status: 404, headers: corsHeaders });
  }
};
