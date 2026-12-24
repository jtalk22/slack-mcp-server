# Roadmap

The local package helps an agent read Slack, find the thread behind a decision,
and finish an approved conversation. The next improvements build on that job.
The [latest release](https://github.com/jtalk22/slack-mcp-server/releases/latest)
and [changelog](../CHANGELOG.md) describe what is available now.

## Available now

- 25 local tools across Slack reads (files and canvases included), writes, workflow profiles, and catch-up.
- Drafts before sends (`draft_only: true` on `slack_send_message`, or operator-enforced `--draft-writes` / `SLACK_MCP_DRAFT_WRITES=1`): resolves the target conversation and thread, summarizes session author/untrusted-context provenance, and returns a verified outbound receipt (`status: "draft_staged"`, `draft_staged: true`, `writes_performed: 0`, `formatted_text`) without posting live to Slack or opening new DMs. Obeys `--read-only` and `SLACK_MCP_WRITE_CHANNELS`, serving as the local preview counterpart to Hosted Safeguard's out-of-band Slack Block Kit human `[Approve & Post]` approval gates.
- Guarded local file upload (`slack_upload_file`, up to 20 MB) using Slack's external-upload flow (`files.getUploadURLExternal` + `files.completeUploadExternal`), host-checked before local bytes leave the machine, with partial-upload recovery via `complete_file_id` and full `--read-only`, `SLACK_MCP_WRITE_CHANNELS`, and strict-provenance guards.
- Edit and delete your own messages (`slack_update_message`, `slack_delete_message`): the
  message is read first and changed only when the signed-in user wrote it. Both
  obey `--read-only` and `SLACK_MCP_WRITE_CHANNELS` and are counted in the session
  report.
- A conversation named four ways: an ID, `#channel`, `@handle`, or a pasted
  Slack message link.
- `SLACK_MCP_WRITE_CHANNELS`, a list of the only conversations the write tools
  may touch, beside `--read-only`.
- One-click install for Cursor and VS Code, and a plugin for Claude Code.
- A second way to connect: a private Slack app of your own (`--setup app`),
  read-only unless you add the write scopes, supporting both non-expiring `xoxp-`
  tokens and rotating `xoxe.xoxp-` OAuth user tokens (auto-refreshed via
  `oauth.v2.access`), with concurrent OAuth unread counting and search-backed
  thread/mention recovery.
- `SLACK_MCP_TEAM_ID`, which binds a server to one workspace, and `SLACK_NO_AUTO_REFRESH`,
  which keeps it out of Chrome.
- Source-linked catch-up evidence gathered locally for your calling agent.
- Three bundled playbooks for catch-up, workflow profiles and safe sending,
  served as MCP skills, resources and prompts. Add your own with
  `SLACK_MCP_SKILLS_DIR`.
- 6-tool `essentials` and 15-tool `read` profiles for a smaller tool schema.
- Automatic macOS and Windows session extraction from Chrome and the Slack desktop app (macOS Direct, Mac App Store sandbox, and Windows DPAPI `v10`), isolated workspace profiles, and selectable credential storage; manual credentials on Linux.
- stdio and self-hosted HTTP with shared handlers and protocol conformance tests.
- Cursors on history, threads, search and the conversation and user lists across both MCP tools and the local web REST endpoints: each returns `next_cursor` (null at the end), and passing it as `cursor` reads the next page within the same limits.

## Next improvements

| Improvement | User benefit | Delivery requirement |
|---|---|---|
| Local draft queue export | Review multiple staged `--draft-writes` receipts across a triage run in one pass | Optional local JSON receipt log with `0600` atomic writes, off by default |

These are candidates, not release promises. Specific requests and reproducible
examples belong in [GitHub issues](https://github.com/jtalk22/slack-mcp-server/issues).

## Recurring workflows and write governance

The optional [hosted service](https://mcp.revasserlabs.com/?utm_source=roadmap&utm_medium=github) connects via
1-click read-only Slack OAuth (no local cookie rotation) and provides scheduled
8am push briefs while your laptop is closed, multi-workspace continuity, shared
team workflow profiles, P-256 signed delivery, and Safeguard out-of-band Slack
Block Kit human `[Approve & Post]` write-approval gates. The local package works
independently of that service.
