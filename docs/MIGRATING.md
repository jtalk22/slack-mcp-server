# Coming from another Slack MCP server

What carries over, what is named differently, and what this server does not do.
Checked against each project's README on 2026-11-29.

## From korotovsky/slack-mcp-server

If you run it with browser-session tokens, change the command and keep the rest.
This server reads `SLACK_MCP_XOXC_TOKEN` and `SLACK_MCP_XOXD_TOKEN` as they are.

```json
{
  "mcpServers": {
    "slack": {
      "command": "npx",
      "args": ["-y", "@jtalk22/slack-mcp"],
      "env": {
        "SLACK_MCP_XOXC_TOKEN": "xoxc-...",
        "SLACK_MCP_XOXD_TOKEN": "xoxd-..."
      }
    }
  }
}
```

Ask the agent to run `slack_health_check`. A workspace name in the answer means
the connection is live.

On macOS with Slack signed in to Chrome you can drop the `env` block. Run
`npx -y @jtalk22/slack-mcp --setup` once and the server reads the session from
Chrome, stores it, and refreshes it when Slack rotates it.

If you run it with a user token from a Slack app (`xoxp-`), keep the same name:

```json
"env": { "SLACK_MCP_XOXP_TOKEN": "xoxp-..." }
```

The token is used alone, with no cookie and no Chrome, and it does not expire.
To make the app and its token in the first place, see
[Your own Slack app](SETUP.md#your-own-slack-app).

### Tool names

Agents read tool names from the server, so most prompts need no change. A saved
prompt or an allowlist that names a tool does.

| There | Here |
|---|---|
| `conversations_history` | `slack_conversations_history` |
| `conversations_replies` | `slack_get_thread` |
| `conversations_search_messages` | `slack_search_messages` |
| `conversations_unreads` | `slack_conversations_unreads` |
| `conversations_add_message` | `slack_send_message` |
| `conversations_mark` | `slack_conversations_mark` |
| `channels_list` | `slack_list_conversations` |
| `reactions_add`, `reactions_remove` | `slack_add_reaction`, `slack_remove_reaction` |
| `users_search` | `slack_users_search` |
| `usergroups_list` and the other `usergroups_` tools | not here |
| `saved_list`, `saved_update`, `saved_clear_completed` | not here |
| `attachment_get_data` | `slack_get_file`, which takes a file ID or link, returns text and images, and returns metadata only for a PDF or office file. `slack_get_canvas` reads a canvas |

### What behaves differently

- **Channels are addressed the same way.** `#general` and `@name` work here
  too, as does an ID or a Slack message link. A link carries its timestamp, so
  a reply, a reaction or a thread read needs nothing else. A name is looked up
  in Slack's conversation list and kept for ten minutes.
- **Write tools are on by default.** There, posting, reactions and marking read
  stay off until an environment variable turns each on. Here the seven write
  tools are advertised with MCP's destructive annotation, so a client asks
  before running one. To have none of them, start the server with `--read-only`
  or `SLACK_MCP_READ_ONLY=1`. To allow them in named conversations only, set
  `SLACK_MCP_WRITE_CHANNELS` to those IDs.
- **No directory is loaded at startup.** The server checks its credential when
  it starts and does not load the user or channel list. User names are looked
  up when a message needs one and kept for an hour, 500 at most. Calls to Slack
  are spaced 350 ms apart with at most three in flight
  (`SLACK_MCP_MIN_REQUEST_INTERVAL_MS`, `SLACK_MCP_MAX_CONCURRENCY`).
- **Results are JSON**, not CSV.
- **A user token is read; a bot token is not.** `SLACK_MCP_XOXP_TOKEN` is read
  as it is there, and the token is used on its own. The order is: this server's
  own `SLACK_TOKEN` with `SLACK_COOKIE` (or `SLACK_TOKEN` alone when it holds an
  `xoxp-` token), then `SLACK_MCP_XOXP_TOKEN`, then the
  `SLACK_MCP_XOXC_TOKEN` and `SLACK_MCP_XOXD_TOKEN` pair. An app token comes
  before the other server's session pair because it is the one that does not
  expire. Nothing is mixed: a token under one name is never paired with a
  cookie under another, and a user token never takes a cookie.
  `SLACK_MCP_XOXB_TOKEN` is ignored, so a config that sets only that has no
  credential here. With none of these set, the server looks for stored
  credentials and, on macOS, for a Chrome session.
- **Unreads work differently with a user token.** Slack gives an app token no
  unread numbers, so `slack_conversations_unreads` counts them from message
  history for at most 40 conversations (`max_conversations`, up to 100) and
  says how many it did not check. Unread thread replies and the mention badges
  in Slack's sidebar are not available.
- **Transports are stdio and Streamable HTTP.** There is no SSE. HTTP answers
  only a request that carries the bearer token set in
  `SLACK_MCP_HTTP_AUTH_TOKEN`; see [DEPLOYMENT-MODES.md](DEPLOYMENT-MODES.md).
- **No proxy, custom TLS or user-agent settings.** `SLACK_MCP_PROXY`,
  `SLACK_MCP_CUSTOM_TLS` and `SLACK_MCP_USER_AGENT` are not read.
- **The `slack://<workspace>/channels` and `/users` resources are not served.**
  Use `slack_list_conversations` and `slack_list_users`.
- **Enterprise Grid.** Slack can end a browser session it sees being automated.
  On Grid, use [Slack's official MCP server](https://docs.slack.dev/ai/slack-mcp-server/).

### What you get here that has no counterpart there

- `slack_catch_me_up`: one call that reads a saved set of channels and returns
  unanswered threads, mentions and what your priority people said as structured
  evidence. Each commitment, unclaimed ask and open question carries a link to
  its message.
- An author label on every message (`self`, `internal`, `external`, `bot`), and
  a strict mode that holds a send after the session has read text written
  outside your workspace.
- `--doctor --security`, six checks of your own setup.
- Credentials kept in the macOS Keychain with no plaintext file
  (`SLACK_MCP_TOKEN_STORAGE=keychain-only`).
- MCP 2026-07-28 and every 2025 revision from the same binary.

## From a bot-token server

`@modelcontextprotocol/server-slack` and `@zencoderai/slack-mcp-server` run as a
Slack app's bot, configured with `SLACK_BOT_TOKEN` (`xoxb-`) and
`SLACK_TEAM_ID`. This server does not read a bot token. It acts as you, through
your own browser session or a user token from your own Slack app, so nothing in
the `env` block carries over.

```json
{
  "mcpServers": {
    "slack": {
      "command": "npx",
      "args": ["-y", "@jtalk22/slack-mcp"]
    }
  }
}
```

Run `npx -y @jtalk22/slack-mcp --setup` first. On Windows and Linux it asks for
your `xoxc-` token and `xoxd-` cookie; on macOS it reads them from Chrome. If
you would rather have a token that does not expire and needs no cookie, run
`npx -y @jtalk22/slack-mcp --setup app` and it walks you through making the app.

What changes:

- The agent sees what you see: your DMs, group DMs and private channels, not
  only the channels a bot was invited to.
- Search works. Slack does not let a bot token call `search.messages`.
- Messages and reactions are yours, under your name, not a bot's.
- With the browser session there is no Slack app to install and no admin
  approval to wait for. The session rotates, so the server checks its health and
  refreshes it on macOS. With your own Slack app there is one to create, an
  admin may have to approve it, and the token does not rotate.

Keep a bot-token server, or use Slack's official one, when the messages should
come from a bot or when your workspace requires an approved app.
