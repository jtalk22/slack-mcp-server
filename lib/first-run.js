/**
 * What a new install is told, once.
 *
 * The setup wizard used to be where a person chose where their credentials
 * live. A one-click install or the plugin never runs it: the server reads the
 * browser session on its first call and stores it in the default place, and
 * nobody was told. The first successful `slack_health_check` is the one step
 * every install reaches, because every setup path ends with "ask the agent to
 * run it". So that answer carries, one time only:
 *
 *   - where the credentials are stored and how to change that;
 *   - the command that checks the whole setup;
 *   - one line asking for a star, which SLACK_MCP_NO_UPSELL=1 leaves out.
 *
 * "Once" is kept in the metadata file beside the credentials, and in memory for
 * a process that cannot write that file.
 */

import { basename } from "node:path";
import { TOKEN_FILE, getStorageInfo, firstRunNoteShown, markFirstRunNoteShown } from "./token-store.js";

const REPO_URL = "https://github.com/jtalk22/slack-mcp-server";
const SETUP_CMD = "npx -y @jtalk22/slack-mcp --setup";
const DOCTOR_CMD = "npx -y @jtalk22/slack-mcp --doctor --security";

let toldThisProcess = false;

/** Test seam: forget that this process has already shown the note. */
export function _resetFirstRunForTests() {
  toldThisProcess = false;
}

/**
 * Say, in a sentence a person can act on, where the credentials are.
 *
 * `source` is where this process read them from (environment, file, keychain,
 * chrome-auto). `storage` is `getStorageInfo()`.
 */
export function describeStorage({ source, storage = {} }) {
  const file = `~/${basename(TOKEN_FILE)}`;
  if (source === "environment") {
    return {
      stored_in: "your MCP client's configuration, as environment variables. This server keeps no copy.",
      change_it: null,
    };
  }
  if (storage.mode === "keychain-only") {
    return {
      stored_in: "the macOS Keychain only. No credential file is written.",
      change_it: null,
    };
  }
  const keychainToo = storage.mode === "auto" && storage.keychain_available;
  return {
    stored_in: keychainToo
      ? `${file}, a file only your account can read, and the macOS Keychain.`
      : `${file}, a file only your account can read.`,
    change_it: storage.keychain_available
      ? `To keep them in the Keychain only, with no file, run \`${SETUP_CMD}\` and choose it, or set SLACK_MCP_TOKEN_STORAGE=keychain-only.`
      : null,
  };
}

export function buildFirstRunNote({ source, storage, env = process.env }) {
  const where = describeStorage({ source, storage });
  const note = {
    shown: "once, on this install's first successful health check",
    credentials_stored_in: where.stored_in,
  };
  if (where.change_it) note.to_change_that = where.change_it;
  note.to_check_your_setup = DOCTOR_CMD;
  if (env.SLACK_MCP_NO_UPSELL !== "1") {
    note.star = `Slack keeps AI search behind Business+. This one costs a star: ${REPO_URL}`;
  }
  return note;
}

/**
 * The note, the first time it is asked for on this install; null ever after.
 */
export function takeFirstRunNote(
  { source } = {},
  { shown = firstRunNoteShown, mark = markFirstRunNoteShown, storage = getStorageInfo, env = process.env } = {}
) {
  if (toldThisProcess) return null;
  let alreadyShown = false;
  try {
    alreadyShown = shown();
  } catch {
    alreadyShown = false;
  }
  if (alreadyShown) return null;

  toldThisProcess = true;
  try {
    mark();
  } catch {
    // The metadata file could not be written. The in-memory flag still keeps
    // this process from repeating the note.
  }

  let info = {};
  try {
    info = storage();
  } catch {
    info = {};
  }
  return buildFirstRunNote({ source, storage: info, env });
}
