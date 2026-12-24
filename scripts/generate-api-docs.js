#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { ESSENTIALS_TOOLS, READ_TOOLS, TOOLS } from "../lib/tools.js";

const target = new URL("../docs/API.md", import.meta.url);
const notes = {
  slack_refresh_tokens: "Automatic extraction uses Slack credentials already stored in a macOS Chrome profile. A live Slack tab and browser scripting permission are not required. On Windows or Linux, refresh your manually supplied session credentials.",
  slack_list_conversations: "DM discovery is opt-in with `discover_dms`. Leave it off for the fastest listing; enable it when you need to find DM conversations not already cached.",
  slack_conversations_history: "For larger exports, use `slack_get_full_conversation`. Set `resolve_users=false` when user IDs are enough and you want to avoid name-lookup requests.",
  slack_send_message: "Supports both top-level sends and thread replies (`thread_ts`, or a Slack thread/message link in `channel_id`). Pass `draft_only: true` — or start the server with `--draft-writes` / `SLACK_MCP_DRAFT_WRITES=1` — to resolve the target conversation, inspect session provenance, and return a verified staged receipt (`status: \"draft_staged\"`, `draft_staged: true`, `writes_performed: 0`) without calling `chat.postMessage` or opening a new DM.",
  slack_get_full_conversation: "The export reads history up to `max_messages` and can include thread replies. `output_file` writes a JSON export under `~/.slack-mcp-exports/`.",
  slack_get_file: "Reads at most 200,000 characters of a text file and says `truncated: true` with the full size when it cuts. An image comes back as an MCP image block up to 5 MB; a larger or undisplayable one is listed with the reason. A canvas is redirected to `slack_get_canvas`. A PDF, office file or other binary returns metadata and the permalink only. `origin` and `author_trusted` label the uploader as they do on a message, and a missing field reports `unknown` with `origin_note` saying why. Slack credentials are sent only to `files.slack.com`, `*.slack.com`, `slack-files.com` and `*.slack-files.com` over https, and a redirect to any other host is refused.",
  slack_get_canvas: "Slack has no API method for a canvas body, so this reads the HTML its file URL serves and converts it. Text is capped at 200,000 characters. `images` lists each embedded image, with `block_index` pointing to its image block when `include_image_data` is set; at most 10 images of 5 MB each are embedded and every skipped one is listed with its reason. A canvas can be edited by people other than its creator, so it is labelled `author_trusted: true` only when its creator is inside the workspace and every conversation it is shared into is confirmed not shared with another workspace; an untrusted embedded image makes the whole result untrusted.",
  slack_update_message: "Acts only on a message the signed-in user wrote. The server reads the target first (`conversations.history`, or `conversations.replies` when `thread_ts` is given or the link is to a reply) and compares its author with the signed-in user's ID; a message by anyone else returns `not_your_message` and a message that cannot be found returns `message_not_found`, in both cases with nothing changed. The write allowlist and `--read-only` apply, and strict provenance holds the edit like a send. Slack's own limits still apply and come back as named codes: `cant_update_message`, `edit_window_closed`, `is_inactive`, `msg_too_long`. Sending only text replaces the message's blocks. Needs the `chat:write` scope.",
  slack_delete_message: "Acts only on a message the signed-in user wrote, checked the same way as `slack_update_message`, even where Slack would let the token delete other people's messages (an admin's can). A deleted message cannot be restored. The write allowlist and `--read-only` apply, and strict provenance holds the delete like a send. Slack's refusals come back as named codes: `cant_delete_message`, `message_not_found`, `is_inactive`. Needs the `chat:write` scope.",
  slack_upload_file: "Uploads a local non-empty file up to 20 MB via `files.getUploadURLExternal` and `files.completeUploadExternal`, validating the returned upload URL with `assertSlackUrl` before transferring bytes. Carries `--read-only`, `SLACK_MCP_WRITE_CHANNELS`, strict-provenance hold, and session-receipt counting. If bytes reach Slack's upload URL and completion fails, returns `partial_upload_incomplete` naming `file_id` so the caller can finalize with `complete_file_id` without re-uploading. Needs `files:write` (and `im:write` when opening a new DM by user ID).",
  slack_workflow_save: "Saves a local workflow profile in `~/.slack-mcp-workflows.json`. Cadence selects the default catch-up window; scheduling is provided separately by hosted. This tool does not post to Slack.",
  slack_catch_me_up: "Reads a saved profile and returns `scope`, `signals`, `continuity`, `conversations`, `output_contract`, and `truncation`. Your calling agent composes the brief from this evidence and cites the source messages. Defaults to 24 hours, or 7 days for a weekly profile. The whole conversation list is read; a channel the profile names that cannot be read is listed in `scope.channels_not_found` with the reason, and `scope.listing` says how much of the list was read. A missing profile returns `profile_not_found` with available profiles and a next action. No hosted account or server-side model is needed.",
};

function cell(value) {
  return String(value ?? "").replaceAll("|", "\\|").replace(/\s+/g, " ").trim();
}

function typeOf(schema) {
  return schema.type === "array" ? `array<${schema.items?.type || "unknown"}>` : schema.type;
}

const sections = TOOLS.map((tool) => {
  const required = new Set(tool.inputSchema.required || []);
  const parameters = Object.entries(tool.inputSchema.properties || {});
  const lines = [`### ${tool.name}`, "", tool.description, ""];
  if (tool.annotations.destructiveHint) {
    lines.push("**Writes to Slack.** Ask your client to require approval before executing this tool.", "");
  }
  if (parameters.length) {
    lines.push("| Parameter | Type | Required | Description |", "|---|---|---|---|");
    for (const [name, schema] of parameters) {
      const choices = schema.enum || schema.items?.enum;
      const extra = choices ? ` Values: ${choices.map((value) => `\`${value}\``).join(", ")}.` : "";
      lines.push(`| \`${name}\` | ${cell(typeOf(schema))} | ${required.has(name) ? "yes" : "no"} | ${cell(schema.description)}${cell(extra) ? " " + cell(extra) : ""} |`);
    }
    lines.push("");
  } else {
    lines.push("**Parameters:** None.", "");
  }
  if (notes[tool.name]) lines.push(notes[tool.name], "");
  return lines.join("\n");
});

const result = [
  "# API Reference", "",
  "<!-- Generated from lib/tools.js by scripts/generate-api-docs.js. -->", "",
  `The local package exposes ${TOOLS.length} tools. Parameter names, required fields, and descriptions below are generated from the same schemas your MCP client receives.`, "",
  "## Reading results", "",
  "Tools return MCP text content containing JSON. Parse `result.content[0].text` to read the payload; tool errors may set `isError`. The protocol layer adds the metadata required by the negotiated MCP revision.", "",
  "Slack timestamps such as `oldest`, `latest`, and `thread_ts` are Unix seconds in string form. The catch-up tool's `since` accepts ISO 8601. Opt into `include_rich_message_fields` to retain attachments, blocks, metadata, files, and reactions on supported reads.", "",
  "History, thread, search, conversation-list and user-list reads return `next_cursor`, which is null on the last page. Pass it back as `cursor` to continue; a cursor never raises the `limit` or `count` that bounds a page. `slack_get_full_conversation` omits `truncated` and `next_cursor` when complete, and includes both when it stops at `max_messages` with older history remaining (pass `next_cursor` back as `cursor`, using a distinct `output_file` per page if saving).", "",
  "## Choosing a tool profile", "",
  `\`SLACK_MCP_TOOLS=all\` advertises all ${TOOLS.length} tools. \`essentials\` advertises ${ESSENTIALS_TOOLS.length} common tools; \`read\` advertises the ${READ_TOOLS.length} read-only tools. Run \`npm run measure:tools\` to compare estimated schema tokens. These profiles narrow discovery; use your client's approval controls to govern writes.`, "",
  "## First useful workflow", "",
  "1. Run `slack_health_check` to verify the connection.",
  "2. Save a profile with `slack_workflow_save`, for example:", "",
  "```json", '{"profile_name":"morning","workflow_kind":"exec_brief","channels":["C012345"]}', "```", "",
  "3. Call `slack_catch_me_up` with `profile_name=\"morning\"`, then ask your agent to compose the brief with links to the evidence. Use `slack_workflows` to find saved profiles.", "",
  "## Tools", "",
  sections.join("\n---\n\n"), "",
  "## Maintaining this reference", "",
  "Edit tool schemas in `lib/tools.js`, then run `npm run build:api-docs`. CI checks the generated reference with `npm run verify:api-docs`.", "",
].join("\n");

if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== result) {
    console.error("API reference is out of date. Run npm run build:api-docs.");
    process.exitCode = 1;
  } else console.log(`API reference matches all ${TOOLS.length} tool schemas.`);
} else {
  writeFileSync(target, result);
  console.log(`Generated API reference for ${TOOLS.length} tools.`);
}
