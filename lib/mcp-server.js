/**
 * Shared MCP server factory.
 *
 * Both transports — stdio (src/server.js) and Streamable HTTP
 * (src/server-http.js) — build their protocol server here, so the advertised
 * surface, the prompts, the resources, and the dispatch path cannot drift
 * between them. The factory is also what the tests drive in-process.
 *
 * The server speaks MCP 2026-07-28 and every 2025 revision from the same
 * instance: the SDK selects the era per connection (stdio) or per request
 * (HTTP), and the handlers registered here are written once for both.
 *
 * The container is `McpServer` because the Skills extension attaches to one.
 * Tools and prompts stay on raw request handlers over `mcp.server`: the tool
 * schemas are hand-written JSON Schema and dispatch carries the read-only
 * refusal and the lifeboat, none of which `registerTool` would add.
 */

import { McpServer } from "@modelcontextprotocol/server";

import { RELEASE_VERSION } from "./public-metadata.js";
import { getActiveToolProfile, isReadOnlyRun, isWritePathTool, EDIT_TOOLS, editToolsDisabled } from "./tools.js";
import {
  TOOL_HANDLERS,
  handleHealthCheck,
  handleListConversations,
} from "./handlers.js";
import { isAuthDeath, lifeboatResponse } from "./lifeboat.js";
import { missingScopePayload } from "./slack-app.js";
import {
  SERVED_SKILLS,
  servableSkills,
  skillPromptMessages,
  skillPrompts,
  skillsExtensionFor,
} from "./skills.js";

export const SERVER_NAME = "slack-mcp-server";
export const SERVER_VERSION = RELEASE_VERSION;

// tools/list is static for the life of a process (the profile is resolved once
// at startup and TOOLS is a constant), so the 2026-07-28 cache hint can say so:
// a shared cache may hold it for a minute. Responses to 2025-era requests never
// carry cache fields, so this is invisible to older clients.
export const TOOLS_LIST_CACHE_HINT = Object.freeze({ ttlMs: 60_000, cacheScope: "public" });

// MCP Prompts - predefined prompt templates for common Slack operations
export const PROMPTS = [
  {
    name: "search-recent",
    description: "Search workspace for messages from the past week",
    arguments: [
      {
        name: "query",
        description: "Search terms to look for",
        required: true
      }
    ]
  },
  {
    name: "summarize-channel",
    description: "Get recent activity from a channel for summarization",
    arguments: [
      {
        name: "channel_id",
        description: "Channel ID to summarize",
        required: true
      },
      {
        name: "days",
        description: "Number of days to look back (default 7)",
        required: false
      }
    ]
  },
  {
    name: "find-messages-from",
    description: "Find all messages from a specific user",
    arguments: [
      {
        name: "username",
        description: "Username or display name to search for",
        required: true
      }
    ]
  }
];

// MCP Resources - data sources the server provides
export const RESOURCES = [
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

function errorResult(code, message, nextAction) {
  return {
    content: [{
      type: "text",
      text: JSON.stringify({ status: "error", code, message, next_action: nextAction }, null, 2)
    }],
    isError: true
  };
}

/**
 * Dispatch one tools/call through the shared handler map. Exported so the
 * transports and the tests share a single failure contract.
 */
export async function dispatchToolCall(name, args) {
  // A read-only run withholds the write tools from tools/list, but a client is
  // free to call a name it was never offered. Refuse here too, so the promise
  // holds at the only place that can keep it.
  if (isReadOnlyRun() && isWritePathTool(name)) {
    return errorResult(
      "read_only",
      `${name} is a write tool and this server is running read-only.`,
      "Restart without --read-only or SLACK_MCP_READ_ONLY to enable write tools."
    );
  }

  if (editToolsDisabled() && EDIT_TOOLS.includes(name)) {
    return errorResult(
      "edit_tools_off",
      `${name} is turned off on this server (SLACK_MCP_EDIT_TOOLS=off).`,
      "Remove SLACK_MCP_EDIT_TOOLS=off and restart to edit and delete your own messages."
    );
  }

  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    return errorResult("unknown_tool", `Unknown tool: ${name}`, "Use tools/list to discover available tools.");
  }
  try {
    return await handler(args);
  } catch (error) {
    // OAuth Lifeboat: dead session token → recovery guidance, not a raw error.
    if (isAuthDeath(error)) {
      return lifeboatResponse(error);
    }
    // An app token whose scopes do not allow the call: name the scope.
    if (error?.code === "missing_scope") {
      return { content: [{ type: "text", text: JSON.stringify(missingScopePayload(error), null, 2) }], isError: true };
    }
    // Nothing stored, and nothing extracted (or SLACK_NO_AUTO_REFRESH set):
    // retrying will not help, setting up will.
    if (error?.code === "missing_credentials") {
      return errorResult("missing_credentials", String(error.message), "Run npx -y @jtalk22/slack-mcp --setup");
    }
    return errorResult("tool_call_failed", String(error?.message || error), "Retry the call and include full arguments.");
  }
}

function promptMessages(name, args) {
  switch (name) {
    case "search-recent": {
      const query = args?.query || "";
      const oneWeekAgo = Math.floor(Date.now() / 1000) - (7 * 24 * 60 * 60);
      return [{
        role: "user",
        content: {
          type: "text",
          text: `Search Slack for "${query}" from the past week. Use the slack_search_messages tool with query: "${query} after:${new Date(oneWeekAgo * 1000).toISOString().split('T')[0]}"`
        }
      }];
    }
    case "summarize-channel": {
      const channelId = args?.channel_id || "";
      const days = parseInt(args?.days, 10) || 7;
      const since = Math.floor(Date.now() / 1000) - (days * 24 * 60 * 60);
      return [{
        role: "user",
        content: {
          type: "text",
          text: `Get the last ${days} days of messages from channel ${channelId} and provide a summary. Use slack_conversations_history with channel_id: "${channelId}" and oldest: "${since}"`
        }
      }];
    }
    case "find-messages-from": {
      const username = args?.username || "";
      return [{
        role: "user",
        content: {
          type: "text",
          text: `Find messages from ${username}. Use slack_search_messages with query: "from:@${username}"`
        }
      }];
    }
    default:
      throw new Error(`Unknown prompt: ${name}`);
  }
}

const RESOURCE_READERS = {
  "slack://workspace/info": () => handleHealthCheck(),
  "slack://conversations/list": () =>
    handleListConversations({ types: "im,mpim,public_channel,private_channel", limit: 50 }),
};

// The SDK marks SkillsExtension.attach() @experimental: "how an extension is
// wired to a server may change in a minor release". The dependency range
// admits any 2.x, so a fresh install can meet a newer wiring than the one
// tested here. If attach throws, this server keeps serving tools, prompts
// (skill prompts included) and the slack:// resources without the Skills
// methods. It says so once on stderr and never fails the connection.
let attachFailureReported = false;

function attachSkills(extension, mcp) {
  if (!extension) return;
  try {
    extension.attach(mcp);
  } catch (error) {
    if (!attachFailureReported) {
      attachFailureReported = true;
      console.error(`skills: the Skills extension was not attached (${error?.message || error}); tools, prompts and resources are unaffected`);
    }
  }
}

/**
 * Build a protocol server carrying the advertised tool surface plus the
 * prompts, resources and skills. Cheap to construct — the HTTP entry builds one
 * per request (the 2026-07-28 stateless idiom) and stdio pins one per
 * connection.
 *
 * @param {object} [options]
 * @param {Array} [options.tools] tools to advertise; defaults to the active profile
 * @param {Array|null} [options.skills] loaded skills (lib/skills.js) to offer,
 *   filtered to the ones whose required tools are advertised; defaults to the
 *   bundled and SLACK_MCP_SKILLS_DIR skills, and `null` offers none
 */
export function createSlackMcpServer({ tools, skills } = {}) {
  const advertised = tools ?? getActiveToolProfile().tools;
  const served = skills === null
    ? []
    : servableSkills(skills ?? SERVED_SKILLS, advertised.map((tool) => tool.name));
  const prompts = [...PROMPTS, ...skillPrompts(served, PROMPTS.map((prompt) => prompt.name))];

  // listChanged is false on purpose. The surface is fixed for the life of a
  // process and nothing here sends a list_changed notification. McpServer
  // advertises `true` unless told otherwise, which would be a claim this server
  // never keeps.
  const mcp = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: {
        tools: { listChanged: false },
        prompts: { listChanged: false },
        resources: { listChanged: false },
      },
      cacheHints: { "tools/list": TOOLS_LIST_CACHE_HINT },
    }
  );
  const server = mcp.server;

  server.setRequestHandler("tools/list", async () => ({ tools: advertised }));
  server.setRequestHandler("tools/call", async (request) => {
    const { name, arguments: args } = request.params;
    return dispatchToolCall(name, args);
  });
  server.setRequestHandler("prompts/list", async () => ({ prompts }));
  server.setRequestHandler("prompts/get", async (request) => {
    const { name, arguments: args } = request.params;
    const builtIn = PROMPTS.some((prompt) => prompt.name === name);
    return {
      messages: (!builtIn && skillPromptMessages(served, name, args)) || promptMessages(name, args)
    };
  });

  for (const resource of RESOURCES) {
    const { uri, name, ...metadata } = resource;
    mcp.registerResource(name, uri, metadata, async () => {
      const result = await RESOURCE_READERS[uri]();
      return { contents: [{ uri, mimeType: resource.mimeType, text: result.content[0].text }] };
    });
  }

  attachSkills(skillsExtensionFor(served), mcp);

  return mcp;
}
