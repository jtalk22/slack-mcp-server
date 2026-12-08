/**
 * What is waiting for you, read with an app token from documented methods only.
 *
 * Slack's own sidebar counts come from `client.counts`, which an app token is
 * not given, and `conversations.list` carries no unread numbers for one. The
 * session path reads both. Run unchanged with an app token, it would answer
 * "nothing unread" for every workspace, which is a wrong answer. This is the
 * replacement, and it is built from what Slack documents:
 *
 *   users.conversations      the conversations the person is a member of
 *   conversations.info       `last_read` for any conversation, and
 *                            `unread_count_display` for a DM
 *   conversations.history    the messages after `last_read`, to count them
 *   search.messages          opportunistic enrichment (when `search:read` is
 *                            granted) for `<@SELF>` mentions across the whole
 *                            workspace and `with:<@SELF> is:thread` replies in
 *                            threads the person has participated in
 *
 * Conversation checks run with bounded concurrency when requested by callers
 * (`APP_UNREAD_DEFAULT_CONCURRENCY`), while keeping `concurrency = 1` as the
 * direct function default for deterministic single-step callers.
 *
 * `api` is injected, as everywhere in lib/, so this runs against fixtures.
 */

import { conversationType } from "./conversation-scan.js";
import { isAuthDeath } from "./lifeboat.js";

export const APP_UNREAD_DEFAULT_CAP = 40;
export const APP_UNREAD_MAX_CAP = 100;
export const APP_UNREAD_DEFAULT_CONCURRENCY = 4;
export const APP_UNREAD_SEARCH_INFO_CAP = 10;

// One conversations.history call per channel, so the count tops out here and
// is reported as a lower bound when Slack says there is more.
const HISTORY_COUNT_LIMIT = 100;
const LISTING_PAGE_SIZE = 200;
const LISTING_MAX_PAGES = 10;
const SEARCH_COUNT_LIMIT = 40;

// The order conversations are checked in when the cap cannot reach them all:
// people first, then the rooms.
const TYPE_ORDER = ["dm", "group_dm", "private_channel", "public_channel"];
const API_TYPES = {
  dm: "im",
  group_dm: "mpim",
  private_channel: "private_channel",
  public_channel: "public_channel",
};
const API_TYPE_NAMES = new Set(Object.values(API_TYPES));

export const APP_UNREAD_METHOD =
  "users.conversations, then conversations.info for each conversation, then conversations.history for each channel (plus opportunistic search.messages for mentions and active threads)";

export const APP_UNREAD_UNAVAILABLE = Object.freeze([
  "unread thread replies in threads you have not posted in or been mentioned in: no documented method returns Slack's sidebar thread badges to an app token",
  "the mention badges in Slack's sidebar (client.counts): not available to an app token",
]);

/** The cap to use: the default for anything unusable, the maximum for anything larger. */
export function normalizeUnreadCap(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return APP_UNREAD_DEFAULT_CAP;
  return Math.min(n, APP_UNREAD_MAX_CAP);
}

function normalizeConcurrency(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 16);
}

function requestedApiTypes(types) {
  const asked = String(types || "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => API_TYPE_NAMES.has(t));
  return asked.length ? asked : [...API_TYPE_NAMES];
}

/** Every page of users.conversations, up to a page cap that is reported. */
async function listMemberConversations(api, types) {
  const channels = [];
  let cursor = "";
  let pages = 0;
  do {
    const page = await api("users.conversations", {
      types: types.join(","),
      exclude_archived: true,
      limit: LISTING_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
    pages += 1;
    channels.push(...(page?.channels || []));
    cursor = page?.response_metadata?.next_cursor || "";
  } while (cursor && pages < LISTING_MAX_PAGES);
  return { channels, pages, complete: !cursor };
}

/**
 * Count what is waiting in one conversation.
 *
 * A DM carries its own number (`unread_count_display`). Everything else, and a
 * DM whose answer carries no number, is counted from the messages after
 * `last_read`. The person's own messages are not counted: this server posts
 * without moving `last_read`, and a message you sent is not waiting for you.
 */
async function countOne({ api, entry, selfUserId }) {
  const info = ((await api("conversations.info", { channel: entry.id })) || {}).channel || {};
  const lastRead = info.last_read || null;

  if (entry.type === "dm" && typeof info.unread_count_display === "number") {
    return {
      info,
      lastRead,
      unread: info.unread_count_display,
      lowerBound: false,
      mentions: null,
      latest: info.latest?.ts || null,
      countedBy: "unread_count_display",
    };
  }

  if (!lastRead) {
    const err = new Error("Slack returned no last_read for this conversation, so there is nothing to count from.");
    err.code = "no_last_read";
    throw err;
  }

  const history = await api("conversations.history", {
    channel: entry.id,
    oldest: lastRead,
    limit: HISTORY_COUNT_LIMIT,
  });
  const messages = history?.messages || [];
  const waiting = selfUserId ? messages.filter((m) => m?.user !== selfUserId) : messages;
  const mentions = selfUserId
    ? waiting.filter((m) => typeof m?.text === "string" && m.text.includes(`<@${selfUserId}>`)).length
    : null;
  return {
    info,
    lastRead,
    unread: waiting.length,
    lowerBound: history?.has_more === true,
    mentions,
    latest: messages[0]?.ts || null,
    countedBy: "conversations.history",
  };
}

function extractThreadTs(match) {
  if (typeof match?.thread_ts === "string" && match.thread_ts) return match.thread_ts;
  if (typeof match?.permalink === "string") {
    try {
      const parsed = new URL(match.permalink);
      const ts = parsed.searchParams.get("thread_ts");
      if (ts) return ts;
    } catch {
      // Malformed permalink — ignore and fall back to null.
    }
  }
  return null;
}

function isAfterTs(ts, baseline) {
  if (!ts || !baseline) return false;
  const a = Number(ts);
  const b = Number(baseline);
  return Number.isFinite(a) && Number.isFinite(b) && a > b;
}

function maxTs(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Number(b) > Number(a) ? b : a;
}

/**
 * Opportunistic search.messages enrichment for workspace-wide @mentions and
 * replies in threads the signed-in user has participated in.
 *
 * Gracefully degrades when `search:read` is absent (`missing_scope`), rate
 * limited, or unstubbed in unit-test fakes, while still rethrowing auth death.
 */
async function enrichFromSearch({
  api,
  resolve,
  selfUserId,
  allowedApiTypes,
  rankedById,
  checkedById,
  waitingById,
}) {
  const mentionTag = `<@${selfUserId}>`;
  const queries = [
    { kind: "mention", query: mentionTag },
    { kind: "thread", query: `with:${mentionTag} is:thread` },
  ];

  const rawHits = new Map();
  for (const { kind, query } of queries) {
    let response;
    try {
      response = await api("search.messages", {
        query,
        count: SEARCH_COUNT_LIMIT,
        sort: "timestamp",
        sort_dir: "desc",
      });
    } catch (error) {
      if (isAuthDeath(error)) throw error;
      if (error?.code === "missing_scope") return { stage: "missing_scope", threads: null };
      if (error?.message === "ratelimited") return { stage: "ratelimited", threads: null };
      return { stage: "unavailable", threads: null };
    }

    const matches = response?.messages?.matches || [];
    for (const m of matches) {
      const channelId = m?.channel?.id;
      const ts = m?.ts;
      if (!channelId || !ts || m?.user === selfUserId) continue;

      const key = `${channelId}:${ts}`;
      const explicitThreadTs = extractThreadTs(m);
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

  if (rawHits.size === 0) {
    return { stage: "ok", threads: null };
  }

  // Group hits by channel so each beyond-cap channel costs at most one conversations.info lookup.
  const hitsByChannel = new Map();
  for (const hit of rawHits.values()) {
    const known = rankedById.get(hit.channelId);
    const type = known ? known.type : conversationType(hit.channelMeta);
    const apiType = API_TYPES[type] || "public_channel";
    if (!allowedApiTypes.has(apiType)) continue;
    if (!hitsByChannel.has(hit.channelId)) {
      hitsByChannel.set(hit.channelId, { type, known, channelMeta: hit.channelMeta, hits: [] });
    }
    hitsByChannel.get(hit.channelId).hits.push(hit);
  }

  let extraLookups = 0;
  const threadBuckets = new Map();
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
      if (extraLookups >= APP_UNREAD_SEARCH_INFO_CAP) continue;
      extraLookups += 1;
      try {
        info = ((await api("conversations.info", { channel: channelId })) || {}).channel || {};
      } catch (error) {
        if (isAuthDeath(error)) throw error;
        continue;
      }
      lastRead = info.last_read || null;
    }

    if (!lastRead) continue;

    // For an already-checked conversation, conversations.history already counted
    // top-level messages after last_read; only thread replies were invisible to it.
    const unreadHits = group.hits.filter((h) =>
      isAfterTs(h.ts, lastRead) && (!alreadyChecked || h.isReply)
    );
    if (unreadHits.length === 0) continue;

    const dmUser = info.user || group.known?.user || group.channelMeta?.user || null;
    const channelName = group.type === "dm" && dmUser
      ? await resolve(dmUser)
      : (info.name || group.known?.name || group.channelMeta?.name || channelId);

    const replyHits = unreadHits.filter((h) => h.isReply);
    const mentionHits = unreadHits.filter((h) => h.namesSelf);

    for (const rh of replyHits) {
      const rootTs = rh.threadTs || rh.ts;
      const tKey = `${channelId}:${rootTs}`;
      let bucket = threadBuckets.get(tKey);
      if (!bucket) {
        bucket = {
          channel_id: channelId,
          channel_name: channelName,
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
      bucket.latest_reply_ts = maxTs(bucket.latest_reply_ts, rh.ts);
      if (!bucket.permalink && rh.permalink) bucket.permalink = rh.permalink;

      totalThreadReplies += 1;
      unreadThreadCountsByChannel[channelId] = (unreadThreadCountsByChannel[channelId] || 0) + 1;
      if (rh.namesSelf) {
        totalThreadMentions += 1;
        mentionThreadCountsByChannel[channelId] = (mentionThreadCountsByChannel[channelId] || 0) + 1;
      }
    }

    const existingRow = waitingById.get(channelId);
    let newestHitTs = null;
    for (const h of unreadHits) newestHitTs = maxTs(newestHitTs, h.ts);

    if (existingRow) {
      // Only unread thread replies reach here for an already-checked row.
      existingRow.mention_count = (existingRow.mention_count || 0) + mentionHits.length;
      existingRow.unread_thread_replies = (existingRow.unread_thread_replies || 0) + replyHits.length;
      existingRow.latest_ts = maxTs(existingRow.latest_ts, newestHitTs);
      existingRow.has_unreads = true;
    } else if (alreadyChecked) {
      // Checked channel had 0 top-level unreads, but has unread thread replies!
      const row = {
        id: channelId,
        name: channelName,
        type: group.type,
        unread_count: replyHits.length,
        unread_count_is_lower_bound: false,
        unread_thread_replies: replyHits.length,
        mention_count: mentionHits.length,
        has_unreads: true,
        last_read_ts: lastRead,
        latest_ts: newestHitTs,
        counted_by: "search.messages",
      };
      waitingById.set(channelId, row);
    } else {
      // Beyond-cap conversation discovered via search.messages.
      const isExactDm = group.type === "dm" && typeof info.unread_count_display === "number";
      const unreadCount = isExactDm ? Math.max(info.unread_count_display, unreadHits.length) : unreadHits.length;
      const row = {
        id: channelId,
        name: channelName,
        type: group.type,
        unread_count: unreadCount,
        unread_count_is_lower_bound: !isExactDm,
        ...(replyHits.length > 0 ? { unread_thread_replies: replyHits.length } : {}),
        mention_count: mentionHits.length,
        has_unreads: true,
        last_read_ts: lastRead,
        latest_ts: maxTs(info.latest?.ts || null, newestHitTs),
        counted_by: isExactDm ? "unread_count_display" : "search.messages",
      };
      waitingById.set(channelId, row);
    }
  }

  const items = [...threadBuckets.values()].sort((a, b) =>
    (b.mention_count - a.mention_count) || (Number(b.latest_reply_ts) - Number(a.latest_reply_ts))
  );

  const threads = items.length > 0
    ? {
        has_unreads: true,
        source: "search.messages",
        reply_count: totalThreadReplies,
        mention_count: totalThreadMentions,
        unread_count_by_channel: unreadThreadCountsByChannel,
        mention_count_by_channel: mentionThreadCountsByChannel,
        items,
      }
    : null;

  return { stage: "ok", threads };
}

/**
 * Find what is waiting, as far as an app token can see.
 *
 * @param {object} options
 * @param {(method: string, params?: object, options?: object) => Promise<object>} options.api
 * @param {(userId: string) => Promise<string>} options.resolve  user id to a name, for DMs
 * @param {string|null} [options.selfUserId]  the signed-in user, for mentions and for leaving out their own messages
 * @param {string} [options.types]  comma-separated: im, mpim, private_channel, public_channel
 * @param {number} [options.maxConversations]  how many to check (default 40, at most 100)
 * @param {number} [options.concurrency]  parallel conversation checks (default 1; handlers pass 4)
 * @param {boolean} [options.includeSearch]  enrich with search.messages when selfUserId is present (default true)
 */
export async function readUnreadsForAppToken({
  api,
  resolve,
  selfUserId = null,
  types,
  maxConversations,
  concurrency = 1,
  includeSearch = true,
}) {
  const cap = normalizeUnreadCap(maxConversations);
  const workerLimit = normalizeConcurrency(concurrency);
  const apiTypes = requestedApiTypes(types);
  const allowedApiTypes = new Set(apiTypes);
  const listing = await listMemberConversations(api, apiTypes);

  const ranked = listing.channels
    .map((c, order) => ({ id: c.id, type: conversationType(c), user: c.user || null, name: c.name || null, order }))
    .sort((a, b) => (TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type)) || (a.order - b.order));
  const rankedById = new Map(ranked.map((r) => [r.id, r]));
  const toCheck = ranked.slice(0, cap);
  let notChecked = ranked.slice(cap);

  const waitingById = new Map();
  const checkedById = new Map();
  const couldNotCheck = [];
  let checked = 0;
  let stoppedBecause = null;
  let fatalError = null;
  let nextIndex = 0;
  const processedIndices = new Set();

  const workerCount = Math.min(workerLimit, Math.max(1, toCheck.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (!stoppedBecause && !fatalError) {
      const i = nextIndex;
      if (i >= toCheck.length) break;
      nextIndex += 1;
      processedIndices.add(i);
      const entry = toCheck[i];
      try {
        const counted = await countOne({ api, entry, selfUserId });
        if (fatalError) break;
        checked += 1;
        checkedById.set(entry.id, { info: counted.info, lastRead: counted.lastRead });
        if (counted.unread > 0 || (counted.mentions || 0) > 0) {
          const dmUser = counted.info.user || entry.user;
          waitingById.set(entry.id, {
            id: entry.id,
            name: entry.type === "dm" && dmUser ? await resolve(dmUser) : (counted.info.name || entry.name),
            type: entry.type,
            unread_count: counted.unread,
            unread_count_is_lower_bound: counted.lowerBound,
            mention_count: counted.mentions,
            has_unreads: counted.unread > 0,
            last_read_ts: counted.lastRead,
            latest_ts: counted.latest,
            counted_by: counted.countedBy,
          });
        }
      } catch (error) {
        // A scope the app lacks, or a token Slack no longer accepts, is the same
        // answer for every conversation after this one: say it once, as itself.
        if (error?.code === "missing_scope" || isAuthDeath(error)) {
          fatalError ||= error;
          break;
        }
        if (error?.message === "ratelimited") {
          if (!stoppedBecause) {
            stoppedBecause = "ratelimited";
            couldNotCheck.push({ id: entry.id, type: entry.type, error: "ratelimited" });
          } else {
            processedIndices.delete(i);
          }
          break;
        }
        couldNotCheck.push({ id: entry.id, type: entry.type, error: error?.slack_error || error?.code || error?.message || String(error) });
      }
    }
  });

  await Promise.all(workers);
  if (fatalError) throw fatalError;

  if (stoppedBecause) {
    const skippedInCap = toCheck.filter((_, idx) => !processedIndices.has(idx));
    notChecked = [...skippedInCap, ...notChecked];
  }

  let searchResult = { stage: selfUserId && includeSearch && !stoppedBecause ? "skipped" : "not_run", threads: null };
  if (selfUserId && includeSearch && !stoppedBecause) {
    searchResult = await enrichFromSearch({
      api,
      resolve,
      selfUserId,
      allowedApiTypes,
      rankedById,
      checkedById,
      waitingById,
    });
  }

  const waiting = [...waitingById.values()];
  waiting.sort((a, b) =>
    ((b.mention_count || 0) - (a.mention_count || 0)) || (b.unread_count - a.unread_count)
  );

  const notCheckedByType = {};
  for (const entry of notChecked) notCheckedByType[entry.type] = (notCheckedByType[entry.type] || 0) + 1;

  return {
    method: APP_UNREAD_METHOD,
    conversations: waiting,
    threads: searchResult.threads,
    search_stage: searchResult.stage,
    cap,
    max_cap: APP_UNREAD_MAX_CAP,
    conversations_listed: ranked.length,
    conversations_checked: checked,
    conversations_not_checked: notChecked.length,
    not_checked_by_type: notCheckedByType,
    could_not_check: couldNotCheck,
    listing_complete: listing.complete,
    stopped_because: stoppedBecause,
    mentions_counted: Boolean(selfUserId),
    // True only when every conversation Slack listed was read and none failed:
    // the one case in which an empty list means an empty inbox.
    complete: listing.complete && notChecked.length === 0 && couldNotCheck.length === 0,
    not_available_to_an_app_token: [...APP_UNREAD_UNAVAILABLE],
  };
}

/**
 * The line that goes beside the counts. It names what was left out, so a
 * reader who sees few rows knows whether that is the whole inbox.
 */
export function describeAppUnreads(read) {
  const parts = [
    `Counted ${read.conversations_checked} of ${read.conversations_listed} conversations you are a member of, with ${read.method}.`,
  ];
  if (read.conversations_not_checked > 0) {
    parts.push(
      read.stopped_because === "ratelimited"
        ? `${read.conversations_not_checked} were not checked because Slack began rate limiting; retry in a minute.`
        : `${read.conversations_not_checked} were not checked because of the cap of ${read.cap}; raise max_conversations (at most ${read.max_cap}) or narrow types.`
    );
  }
  if (!read.listing_complete) parts.push("The member list itself was cut short, so more conversations exist than were listed.");
  if (read.could_not_check.length > 0) parts.push(`${read.could_not_check.length} could not be read (see could_not_check).`);
  if (!read.mentions_counted) parts.push("Mentions were not counted: the signed-in user id was not available.");
  if (read.search_stage === "ok") {
    parts.push("Workspace-wide mentions and replies in threads you participated in were also checked via search.messages.");
  }
  parts.push("DM counts are Slack's own; a channel is counted from the messages after last_read, up to 100, and a count marked as a lower bound has more behind it.");
  parts.push(`Not available to an app token: ${read.not_available_to_an_app_token.join("; ")}.`);
  return parts.join(" ");
}
