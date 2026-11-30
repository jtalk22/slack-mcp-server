/**
 * Where the write tools may act.
 *
 * `SLACK_MCP_WRITE_CHANNELS` is a comma-separated list of conversation IDs
 * (C…, D…, G…) and user IDs (U…, W…). When it is set, the four write tools act
 * only on what it lists; a call aimed anywhere else is refused before any
 * request reaches Slack. When it is unset or empty, nothing changes.
 *
 * It sits between the two controls that already exist. Read-only removes the
 * write tools altogether. Strict provenance holds a send for a person to
 * confirm. This one lets an agent post in the channels an operator chose and
 * nowhere else, and it does not depend on the model reading a label.
 *
 * It fails closed. An entry that is not an ID cannot be matched against the
 * IDs Slack uses, so a list containing one refuses every write and says which
 * entry is wrong, instead of quietly allowing a narrower or wider set than the
 * operator meant.
 */

export const WRITE_CHANNELS_ENV = "SLACK_MCP_WRITE_CHANNELS";

const ID = /^[CDGUW][A-Z0-9]{2,}$/;

/**
 * @returns {{ active: boolean, allowed: string[], invalid: string[] }}
 */
export function readWriteAllowlist(env = process.env) {
  const raw = typeof env[WRITE_CHANNELS_ENV] === "string" ? env[WRITE_CHANNELS_ENV] : "";
  const entries = raw.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) return { active: false, allowed: [], invalid: [] };
  return {
    active: true,
    allowed: [...new Set(entries.filter((entry) => ID.test(entry)))],
    invalid: entries.filter((entry) => !ID.test(entry)),
  };
}

/**
 * Decide one write. Returns null when it may go ahead, or the refusal to
 * return to the caller.
 */
export function refuseWrite(target, env = process.env) {
  const list = readWriteAllowlist(env);
  if (!list.active) return null;

  if (list.invalid.length > 0) {
    return {
      status: "refused",
      code: "write_allowlist_invalid",
      message:
        `${WRITE_CHANNELS_ENV} contains ${list.invalid.length === 1 ? "an entry that is" : "entries that are"} not a Slack ID: ` +
        `${list.invalid.join(", ")}. Every write is refused until it is corrected.`,
      next_action:
        `Set ${WRITE_CHANNELS_ENV} to conversation IDs (C…, D…, G…) or user IDs (U…) separated by commas, and restart. slack_list_conversations returns the IDs.`,
    };
  }

  if (typeof target === "string" && list.allowed.includes(target)) return null;

  return {
    status: "refused",
    code: "write_not_allowed",
    message: `This server writes only to the conversations in ${WRITE_CHANNELS_ENV}, and ${target || "this target"} is not one of them.`,
    allowed: list.allowed,
    next_action:
      "Tell the operator the write was refused by configuration. Do not retry it against a different conversation unless they ask for that.",
  };
}
