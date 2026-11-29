/**
 * Pure helpers behind slack_get_file and slack_get_canvas: what kind of file
 * this is, how much of it may be returned, and who wrote it.
 *
 * Nothing here touches the network. The handlers in lib/handlers.js inject the
 * Slack API and the fetch, so every branch is testable with fakes.
 */

import {
  MESSAGE_ORIGINS,
  classifyMessageOrigin,
  isTrustedOrigin,
} from "./message-provenance.js";

/**
 * Everything a read may return is bounded, and anything cut says so.
 *
 * textChars    characters of text or canvas content returned
 * textFetch    bytes read from the network for a text file (200,000 characters
 *              fit in well under this at three bytes a character)
 * canvasFetch  bytes read for a canvas page, which is markup around its text
 * imageBytes   one embedded image
 * maxImages    images embedded as image blocks in one result
 * maxLookups   embedded images whose metadata is looked up in one canvas read
 */
export const FILE_LIMITS = Object.freeze({
  textChars: 200_000,
  textFetch: 1024 * 1024,
  canvasFetch: 4 * 1024 * 1024,
  imageBytes: 5 * 1024 * 1024,
  maxImages: 10,
  maxLookups: 25,
});

// Image types a client can display. SVG is XML text and is read as text.
export const EMBEDDABLE_IMAGE_TYPES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const TEXT_MIME_SET = new Set([
  "application/json", "application/xml", "application/javascript",
  "application/x-javascript", "application/x-sh", "application/x-yaml",
  "application/yaml", "application/csv", "application/x-ndjson",
  "image/svg+xml",
]);

const TEXT_FILETYPES = new Set([
  "text", "javascript", "js", "json", "html", "css", "csv", "tsv",
  "markdown", "md", "yaml", "yml", "xml", "python", "java", "c", "cpp",
  "go", "rust", "ruby", "php", "shell", "bash", "sql", "log", "diff",
  "patch", "ini", "toml", "typescript", "ts", "jsx", "tsx", "svg",
]);

/** True for a canvas, as Slack's file record describes one. */
export function isCanvasFile(file) {
  if (!file || typeof file !== "object") return false;
  const filetype = String(file.filetype || "").toLowerCase();
  const mode = String(file.mode || "").toLowerCase();
  return filetype === "quip" || filetype === "canvas" || mode === "quip" || mode === "canvas" || !!file.quip_thread_id;
}

/**
 * What a file is, for deciding how to read it: canvas, image, text or binary.
 * Binary means PDF, office documents, archives and anything else a tool result
 * cannot carry to the model as text or as an image.
 */
export function fileKind(file) {
  if (isCanvasFile(file)) return "canvas";
  const mime = String(file?.mimetype || "").toLowerCase();
  const filetype = String(file?.filetype || "").toLowerCase();
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return "image";
  if (
    mime.startsWith("text/") ||
    TEXT_MIME_SET.has(mime) ||
    /\+(json|xml)$/.test(mime) ||
    TEXT_FILETYPES.has(filetype) ||
    file?.mode === "snippet"
  ) {
    return "text";
  }
  return "binary";
}

/**
 * Cap text at `maxChars` UTF-16 code units without splitting a surrogate pair.
 * `sourceTruncated` is true when the caller already stopped reading the source
 * early, so the text is cut even if it fits.
 *
 * @returns {{text: string, truncated: boolean, returnedChars: number, totalChars: number|null}}
 *   totalChars is the full length when the whole source was read, else null.
 */
export function capText(text, maxChars = FILE_LIMITS.textChars, sourceTruncated = false) {
  const s = String(text ?? "");
  let end = Math.min(s.length, maxChars);
  if (end < s.length) {
    const last = s.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  }
  const cut = end < s.length;
  return {
    text: s.slice(0, end),
    truncated: cut || sourceTruncated,
    returnedChars: end,
    totalChars: sourceTruncated ? null : s.length,
  };
}

/** Decode bytes read from the network. A read cut mid-character drops the stub. */
export function decodeBytes(buffer, cutShort = false) {
  let text = new TextDecoder("utf-8").decode(buffer);
  if (cutShort) text = text.replace(/�+$/, "");
  return text;
}

/**
 * The conversations a file was shared into, from the fields files.info carries.
 * Used to ask whether any of them is shared with another workspace.
 */
export function fileConversationIds(file) {
  const ids = new Set();
  for (const key of ["channels", "groups", "ims"]) {
    for (const id of Array.isArray(file?.[key]) ? file[key] : []) {
      if (typeof id === "string" && id) ids.add(id);
    }
  }
  for (const key of ["public", "private"]) {
    const shares = file?.shares?.[key];
    if (shares && typeof shares === "object") {
      for (const id of Object.keys(shares)) ids.add(id);
    }
  }
  return [...ids];
}

/**
 * Combine per-conversation answers into one: true if any conversation is shared
 * with another workspace, null if any answer is missing or there are no
 * conversations to ask about, false only when every one is definitely not shared.
 */
export function combineSharing(answers) {
  if (!answers.length) return null;
  if (answers.some((a) => a === true)) return true;
  if (answers.some((a) => a !== false)) return null;
  return false;
}

/**
 * Whether the labelling needs the sharing state of the file's conversations.
 * A file with an uploader team id is placed by that id alone. A canvas is
 * always asked, because other people can edit it.
 */
export function needsSharingState(file, isCanvas) {
  if (isCanvas) return true;
  if (!file || typeof file !== "object") return false;
  return !!file.user && !file.user_team;
}

/**
 * Who wrote this file, relative to the home workspace.
 *
 * It reuses the message classifier on the fields a file record has: the
 * uploader (`user`), the uploader's workspace (`user_team`, playing the part of
 * a message's `team`), and `bot_id`. Like the classifier, it fails closed: a
 * label of `unknown` is untrusted, and `origin_note` says why.
 *
 * A canvas is edited by people besides its creator, and the file record names
 * only the creator. So a canvas is trusted only when its creator is inside the
 * workspace and every conversation it was shared into is confirmed not shared
 * with another workspace.
 *
 * @param {object} file the `file` object from files.info
 * @param {{homeTeamId?: string|null, selfUserId?: string|null, conversationExternallyShared?: boolean|null, isCanvas?: boolean}} [context]
 * @returns {{origin: string, author_trusted: boolean, origin_note: string|null}}
 */
export function classifyFileOrigin(file, context = {}) {
  const verdict = (origin, note = null) => ({
    origin,
    author_trusted: isTrustedOrigin(origin),
    origin_note: note,
  });

  if (!file || typeof file !== "object") {
    return verdict(MESSAGE_ORIGINS.UNKNOWN, "files.info returned no file record, so the author cannot be placed.");
  }
  if (file.is_external === true || (typeof file.external_type === "string" && file.external_type.trim() !== "")) {
    return verdict(
      MESSAGE_ORIGINS.EXTERNAL,
      `The file is hosted outside Slack (${file.external_type || "external"}); its text was not written in this workspace.`
    );
  }
  if (!file.user && !file.bot_id) {
    return verdict(MESSAGE_ORIGINS.UNKNOWN, "The file record names no uploader (no user and no bot_id), so its author cannot be placed.");
  }

  const origin = classifyMessageOrigin(
    { user: file.user, team: file.user_team, bot_id: file.bot_id, app_id: file.app_id },
    context
  );
  const sharing = context.conversationExternallyShared ?? null;

  if (context.isCanvas && isTrustedOrigin(origin) && sharing !== false) {
    return verdict(
      MESSAGE_ORIGINS.UNKNOWN,
      sharing === true
        ? "The canvas is shared into a conversation that includes another workspace, and the record names only its creator, so editors from outside cannot be ruled out."
        : "The canvas can be edited by people other than its creator, and whether it is shared with another workspace could not be confirmed."
    );
  }

  if (origin === MESSAGE_ORIGINS.UNKNOWN) {
    let why;
    if (!context.homeTeamId) {
      why = "The workspace identity (auth.test) could not be read, so no author can be placed inside the workspace.";
    } else if (!file.user_team) {
      why = `The file record carries no user_team, and the conversations it was shared into are ${
        sharing === true ? "shared with another workspace" : "not confirmed to be internal"
      }.`;
    } else {
      why = "The author could not be placed inside this workspace.";
    }
    return verdict(origin, why);
  }
  return verdict(origin);
}

/**
 * Fold the labels of several records into one: trusted only if every one is.
 * The first untrusted record's origin and note win, so the payload reports the
 * reason it is untrusted.
 */
export function worstVerdict(verdicts) {
  return verdicts.find((v) => !v.author_trusted) || verdicts[0];
}
