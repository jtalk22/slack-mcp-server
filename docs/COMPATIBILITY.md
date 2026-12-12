# Compatibility Matrix

The local package is a stdio MCP server. Client support is classified by the evidence maintained in this repository rather than by logo availability.

| Client | Transport | Configuration | Evidence level |
|---|---|---|---|
| Claude Desktop | stdio | Desktop MCP JSON | Verified |
| Claude Code | stdio | `claude mcp add`, the `slack-mcp` plugin, or `~/.claude.json` | Documented |
| Cursor | stdio | one-click link or `.cursor/mcp.json` | Documented |
| GitHub Copilot in VS Code | stdio | one-click link or `.vscode/mcp.json` | Documented |
| Windsurf | stdio | `~/.codeium/windsurf/mcp_config.json` | Documented |
| Gemini CLI | stdio | `~/.gemini/settings.json` | Documented |
| Codex CLI | stdio | `codex mcp add` or `~/.codex/config.toml` | Documented |
| Other stdio MCP clients | stdio | command + args | Protocol-compatible |
| Local browser UI | local web | `npx -y @jtalk22/slack-mcp web` | Verified |
| Self-hosted HTTP | Streamable HTTP | `node src/server-http.js` | Verified with operator configuration |
| Hosted | Streamable HTTP | OAuth connection | Managed service |

## Runtime support

| Runtime | Posture |
|---|---|
| Node 20 | Supported and CI-tested; prefer Node 22 or 24 for new installations |
| Node 22 | Recommended and CI-tested |
| Node 24 | Recommended and CI-tested |
| Node 26 | CI-tested current release line |

## Credential support

Two kinds of credential work on every platform below: a browser session (`xoxc-` token with its `xoxd-` cookie) and a user token (`xoxp-`) from [your own Slack app](SETUP.md#your-own-slack-app), which needs no cookie.

| Platform | Browser / desktop session, automatic extraction | Your own Slack app | Storage |
|---|---|---|---|
| macOS + Chrome or Slack Desktop | Yes (Chrome profiles, Slack Desktop Direct, and Mac App Store sandbox) | Yes | `auto`, `keychain-only`, or `file` |
| Windows + Chrome or Slack Desktop | Yes, for DPAPI (`v10`) cookies (Chrome `v20` app-bound cookies fall back to Slack Desktop, manual `SLACK_COOKIE`, or `--setup app`) | Yes | environment or file |
| Linux | No | Yes | environment or file |
| Docker/CI | No | Yes | mounted file or environment |

The credential sits below the MCP layer, so every client in the table above behaves the same with either. A bot token (`xoxb-`) is not supported.

With an app token, unread counts are counted from message history and capped, and unread thread replies and the mention badges in Slack's sidebar are not available. The answer says what it did not check. `--setup app` is the same on every platform; `slack_refresh_tokens` rotates `xoxe.xoxp-` app tokens when a refresh grant is configured, and answers "not applicable" for non-rotating `xoxp-` app tokens.

## Playbooks

The bundled playbooks are served three ways. A client needs only one.

- Prompts, from `prompts/list`
- Resources at `skill://<name>/SKILL.md`, from `resources/list`
- The MCP Skills extension (SEP-2640), from `skills/list`

How a client shows them is up to the client. `test/skills.test.js` covers all
three on the server side.

## Verification contract

For every client:

1. `npx -y @jtalk22/slack-mcp --version` succeeds in the same environment the client launches.
2. The MCP configuration starts `npx -y @jtalk22/slack-mcp` through stdio.
3. The client is fully restarted after configuration.
4. `slack_health_check` returns the expected Slack workspace and user.
5. `slack_list_conversations` returns readable workspace data.

A new named client should not be promoted in the README hero until a configuration recipe and working receipt exist.

See [SETUP.md](SETUP.md) for copy-paste configurations and [DEPLOYMENT-MODES.md](DEPLOYMENT-MODES.md) for web, HTTP, Docker, and hosted transports.
