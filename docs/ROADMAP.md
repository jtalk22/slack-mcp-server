# Roadmap

The local package helps an agent read Slack, find the thread behind a decision,
and finish an approved conversation. The next improvements build on that job.
The [latest release](https://github.com/jtalk22/slack-mcp-server/releases/latest)
and [changelog](../CHANGELOG.md) describe what is available now.

## Available now

- 24 local tools across Slack reads (files and canvases included), writes, workflow profiles, and catch-up.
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
  read-only unless you add the write scopes, and it does not expire.
- Source-linked catch-up evidence gathered locally for your calling agent.
- Three bundled playbooks for catch-up, workflow profiles and safe sending,
  served as MCP skills, resources and prompts. Add your own with
  `SLACK_MCP_SKILLS_DIR`.
- 6-tool `essentials` and 15-tool `read` profiles for a smaller tool schema.
- Automatic macOS Chrome extraction, isolated workspace profiles, and selectable
  credential storage; manual credentials on Windows and Linux.
- stdio and self-hosted HTTP with shared handlers and protocol conformance tests.

## Next improvements

| Improvement | User benefit | Delivery requirement |
|---|---|---|
| Cursor support across history, threads, search, and listings | Continue a long conversation without starting over or losing the next page | Return continuation information, keep reads bounded, and test multi-page fixtures |
| File upload using Slack's current upload flow | Send the report or artifact alongside the explanation | Use the external-upload API and test partial-upload recovery |
| Automatic setup beyond Chrome on macOS | Set up from the Slack desktop app, or on Windows, without pasting credentials | Keep the named failure codes, keep everything on the machine, and test against a synthetic estate |
| Drafts before sends | Have the agent write a reply that you send yourself from Slack | A Slack-native draft, under the same guards as the write tools |

These are candidates, not release promises. Specific requests and reproducible
examples belong in [GitHub issues](https://github.com/jtalk22/slack-mcp-server/issues).

## Recurring workflows

The optional [hosted service](https://mcp.revasserlabs.com/workflows?utm_source=roadmap&utm_medium=github) provides
read-only Shadow Reports, scheduled briefs, shared profiles and signed
delivery. The local package works independently of that service.
