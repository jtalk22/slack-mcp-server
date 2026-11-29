/**
 * A conversation, however the caller names it.
 *
 * Slack's API takes a conversation ID. People, and the agents working for
 * them, have a channel name, a colleague's handle, or a link someone pasted.
 * This turns each of those into the ID, in one place, so every tool that takes
 * `channel_id` accepts all four:
 *
 *   C0123ABCD                                    an ID, passed through untouched
 *   #incidents                                   a channel name
 *   @maria                                       a person, meaning the DM with them
 *   https://acme.slack.com/archives/C0123/p171…  a message link
 *
 * Anything that is none of these is passed through unchanged, so a value this
 * module does not recognize reaches Slack exactly as it did before.
 *
 * Nothing here writes to Slack. A person with no DM yet resolves to their user
 * ID and no conversation; the send tool opens the DM, a read tool reports that
 * there is none.
 */

import { scanConversations } from "./conversation-scan.js";

// Slack IDs are upper case. Matching either case would call the word "general" an ID.
const CONVERSATION_ID = /^[CDG][A-Z0-9]{2,}$/;
const TS = /^\d{10}\.\d{6}$/;

// users.list answers 200 a page. 25 pages is 5,000 people, about nine seconds
// at the default pacing, and it is paid once per handle for ten minutes.
export const HANDLE_PAGE_SIZE = 200;
export const HANDLE_MAX_PAGES = 25;

const CACHE_TTL_MS = 10 * 60 * 1000;
const channelByName = new Map();
const userByHandle = new Map();
const dmByUser = new Map();

function cacheGet(map, key, now) {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (now - hit.at > CACHE_TTL_MS) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet(map, key, value, now) {
  map.set(key, { value, at: now });
}

/**
 * Forget every name this process has resolved. A name is true only for the
 * workspace that answered it, so this runs wherever the identity caches are
 * cleared: on every successful credential refresh.
 */
export function clearConversationRefCache() {
  channelByName.clear();
  userByHandle.clear();
  dmByUser.clear();
}

/** An address that was understood and could not be resolved. */
export class ConversationRefError extends Error {
  constructor(code, message, nextAction, extra = {}) {
    super(message);
    this.name = "ConversationRefError";
    this.code = code;
    this.nextAction = nextAction;
    this.extra = extra;
  }
}

/**
 * Read a Slack link. Returns null for anything that is not one.
 *
 * Two shapes carry a conversation:
 *   /archives/<conversation>/p<ts without its dot>[?thread_ts=<ts>]
 *   /client/<team>/<conversation>[/thread/<conversation>-<ts>]
 *
 * The host is checked on the parsed URL, never by searching the string, so
 * `https://evil.example/?x=acme.slack.com/archives/C1` is not a Slack link.
 */
export function parseSlackLink(ref) {
  if (typeof ref !== "string" || !/^https?:\/\//i.test(ref.trim())) return null;
  let url;
  try {
    url = new URL(ref.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "slack.com" && !host.endsWith(".slack.com")) return null;

  const archive = url.pathname.match(/^\/archives\/([CDG][A-Z0-9]{2,})(?:\/p(\d{10})(\d{6}))?\/?$/i);
  if (archive) {
    const threadParam = url.searchParams.get("thread_ts");
    return {
      channelId: archive[1].toUpperCase(),
      ts: archive[2] ? `${archive[2]}.${archive[3]}` : null,
      threadTs: threadParam && TS.test(threadParam) ? threadParam : null,
    };
  }

  const client = url.pathname.match(
    /^\/client\/[TE][A-Z0-9]{2,}\/([CDG][A-Z0-9]{2,})(?:\/thread\/[CDG][A-Z0-9]{2,}-(\d{10}\.\d{6}))?\/?$/i
  );
  if (client) {
    return {
      channelId: client[1].toUpperCase(),
      ts: client[2] || null,
      threadTs: client[2] || null,
    };
  }

  return null;
}

async function findChannelByName(name, api, now) {
  const key = name.toLowerCase();
  const cached = cacheGet(channelByName, key, now);
  if (cached) return cached;

  const matches = (c) => typeof c?.name === "string" && c.name.toLowerCase() === key;
  const scan = await scanConversations(api, {
    types: "public_channel,private_channel",
    until: (channels) => channels.some(matches),
  });
  const found = scan.channels.find(matches);
  if (!found) {
    const readAll = scan.stopped === "end_of_list";
    throw new ConversationRefError(
      "channel_not_found",
      readAll
        ? `No channel named #${name} is visible to this account.`
        : `No channel named #${name} in the first ${scan.channels.length} conversations Slack listed. The list is longer than that and was not read to its end.`,
      "Check the spelling, or pass the channel ID. slack_list_conversations returns IDs.",
      { conversations_read: scan.channels.length, list_read_to_end: readAll }
    );
  }
  cacheSet(channelByName, key, found.id, now);
  return found.id;
}

function describeUser(u) {
  return {
    id: u.id,
    handle: u.name,
    display_name: u.profile?.display_name || null,
    real_name: u.real_name || null,
  };
}

async function findUserByHandle(handle, api, now) {
  const key = handle.toLowerCase();
  const cached = cacheGet(userByHandle, key, now);
  if (cached) return cached;

  const same = (value) => typeof value === "string" && value.trim().toLowerCase() === key;
  const byDisplayName = [];
  let cursor;
  let pages = 0;
  let readAll = false;

  while (pages < HANDLE_MAX_PAGES) {
    const page = await api("users.list", { limit: HANDLE_PAGE_SIZE, ...(cursor ? { cursor } : {}) });
    pages += 1;
    for (const u of page?.members || []) {
      if (u.deleted) continue;
      // A handle is unique in a workspace, so the first match is the answer.
      if (same(u.name)) {
        cacheSet(userByHandle, key, u.id, now);
        return u.id;
      }
      if (same(u.profile?.display_name) || same(u.real_name)) byDisplayName.push(u);
    }
    cursor = page?.response_metadata?.next_cursor || "";
    if (!cursor) {
      readAll = true;
      break;
    }
  }

  if (byDisplayName.length === 1) {
    cacheSet(userByHandle, key, byDisplayName[0].id, now);
    return byDisplayName[0].id;
  }
  if (byDisplayName.length > 1) {
    throw new ConversationRefError(
      "ambiguous_person",
      `@${handle} matches ${byDisplayName.length} people by display name.`,
      "Pass the handle or the user ID of the one you mean.",
      { candidates: byDisplayName.slice(0, 5).map(describeUser) }
    );
  }
  throw new ConversationRefError(
    "person_not_found",
    readAll
      ? `Nobody with the handle or display name @${handle} is in this workspace's directory.`
      : `Nobody matching @${handle} in the first ${pages * HANDLE_PAGE_SIZE} people Slack listed. The directory is longer than that and was not read to its end.`,
    "Check the spelling, or find the person with slack_users_search and pass their user ID.",
    { directory_read_to_end: readAll }
  );
}

async function findDmWithUser(userId, api, now) {
  const cached = cacheGet(dmByUser, userId, now);
  if (cached) return cached;
  const matches = (c) => c?.user === userId;
  const scan = await scanConversations(api, {
    types: "im",
    until: (channels) => channels.some(matches),
  });
  const found = scan.channels.find(matches);
  if (!found) return null;
  cacheSet(dmByUser, userId, found.id, now);
  return found.id;
}

/**
 * Resolve one address.
 *
 * @returns {Promise<{
 *   channelId: string|null,   the conversation, or null for a person with no DM yet
 *   userId: string|null,      set when the address was a person
 *   ts: string|null,          the message a link points at
 *   threadTs: string|null,    the thread a link points into
 *   from: "id"|"link"|"channel_name"|"person"|"unchanged"
 * }>}
 */
export async function resolveConversationRef(ref, api, { now = Date.now() } = {}) {
  const unchanged = { channelId: ref, userId: null, ts: null, threadTs: null, from: "unchanged" };
  if (typeof ref !== "string") return unchanged;
  const value = ref.trim();
  if (!value) return unchanged;

  if (CONVERSATION_ID.test(value)) {
    return { ...unchanged, channelId: value, from: "id" };
  }

  const link = parseSlackLink(value);
  if (link) {
    return { channelId: link.channelId, userId: null, ts: link.ts, threadTs: link.threadTs, from: "link" };
  }

  if (value.startsWith("#") && value.length > 1) {
    const channelId = await findChannelByName(value.slice(1), api, now);
    return { ...unchanged, channelId, from: "channel_name" };
  }

  if (value.startsWith("@") && value.length > 1) {
    const userId = await findUserByHandle(value.slice(1), api, now);
    const channelId = await findDmWithUser(userId, api, now);
    return { channelId, userId, ts: null, threadTs: null, from: "person" };
  }

  return unchanged;
}
