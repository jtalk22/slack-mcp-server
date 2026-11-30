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
 *
 * It costs one call per conversation for a DM and two for a channel, so it is
 * capped. The cap is part of the answer: what was checked, what was not, and
 * why, are returned with the counts, because a short list from a capped read
 * must never pass for an empty inbox.
 *
 * What it cannot see, and says so: unread thread replies (no documented method
 * returns them) and the mention badges Slack draws in its sidebar. Mentions are
 * counted from message text instead, where the person is named with `<@ID>`.
 *
 * `api` is injected, as everywhere in lib/, so this runs against fixtures.
 */

import { conversationType } from "./conversation-scan.js";
import { isAuthDeath } from "./lifeboat.js";

export const APP_UNREAD_DEFAULT_CAP = 40;
export const APP_UNREAD_MAX_CAP = 100;

// One conversations.history call per channel, so the count tops out here and
// is reported as a lower bound when Slack says there is more.
const HISTORY_COUNT_LIMIT = 100;
const LISTING_PAGE_SIZE = 200;
const LISTING_MAX_PAGES = 10;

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
  "users.conversations, then conversations.info for each conversation, then conversations.history for each channel (documented methods only)";

export const APP_UNREAD_UNAVAILABLE = Object.freeze([
  "unread thread replies: no documented method returns them to an app token",
  "the mention badges in Slack's sidebar (client.counts): not available to an app token",
]);

/** The cap to use: the default for anything unusable, the maximum for anything larger. */
export function normalizeUnreadCap(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return APP_UNREAD_DEFAULT_CAP;
  return Math.min(n, APP_UNREAD_MAX_CAP);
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

/**
 * Find what is waiting, as far as an app token can see.
 *
 * @param {object} options
 * @param {(method: string, params?: object, options?: object) => Promise<object>} options.api
 * @param {(userId: string) => Promise<string>} options.resolve  user id to a name, for DMs
 * @param {string|null} [options.selfUserId]  the signed-in user, for mentions and for leaving out their own messages
 * @param {string} [options.types]  comma-separated: im, mpim, private_channel, public_channel
 * @param {number} [options.maxConversations]  how many to check (default 40, at most 100)
 */
export async function readUnreadsForAppToken({
  api,
  resolve,
  selfUserId = null,
  types,
  maxConversations,
}) {
  const cap = normalizeUnreadCap(maxConversations);
  const listing = await listMemberConversations(api, requestedApiTypes(types));

  const ranked = listing.channels
    .map((c, order) => ({ id: c.id, type: conversationType(c), user: c.user || null, name: c.name || null, order }))
    .sort((a, b) => (TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type)) || (a.order - b.order));
  const toCheck = ranked.slice(0, cap);
  let notChecked = ranked.slice(cap);

  const waiting = [];
  const couldNotCheck = [];
  let checked = 0;
  let stoppedBecause = null;

  for (let i = 0; i < toCheck.length; i += 1) {
    const entry = toCheck[i];
    try {
      const counted = await countOne({ api, entry, selfUserId });
      checked += 1;
      if (counted.unread > 0 || (counted.mentions || 0) > 0) {
        const dmUser = counted.info.user || entry.user;
        waiting.push({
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
      if (error?.code === "missing_scope" || isAuthDeath(error)) throw error;
      couldNotCheck.push({ id: entry.id, type: entry.type, error: error?.slack_error || error?.code || error?.message || String(error) });
      if (error?.message === "ratelimited") {
        // Slack has stopped answering for now. The rest are reported as not
        // checked instead of waiting out a back-off for each one.
        stoppedBecause = "ratelimited";
        notChecked = [...toCheck.slice(i + 1), ...notChecked];
        break;
      }
    }
  }

  waiting.sort((a, b) =>
    ((b.mention_count || 0) - (a.mention_count || 0)) || (b.unread_count - a.unread_count)
  );

  const notCheckedByType = {};
  for (const entry of notChecked) notCheckedByType[entry.type] = (notCheckedByType[entry.type] || 0) + 1;

  return {
    method: APP_UNREAD_METHOD,
    conversations: waiting,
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
  parts.push("DM counts are Slack's own; a channel is counted from the messages after last_read, up to 100, and a count marked as a lower bound has more behind it.");
  parts.push(`Not available to an app token: ${read.not_available_to_an_app_token.join("; ")}.`);
  return parts.join(" ");
}
