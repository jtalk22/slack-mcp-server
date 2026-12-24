# Contributing

Fork it. Fix it. PR it. Keep changes focused. Patches and ideas both welcome.

**How your contribution lands:** your commits stay yours. A pull request from a fork is
squash-merged with you as its author, so it shows as merged and you appear on the contributors
graph. You are also thanked in the changelog entry for the release it ships in.

**Who is credited:** people. The `attribution` check passes for a person's commits and refuses a
commit that is authored by, co-authored by or signed off by an assistant, an agent or a bot, and a
commit message that names one. Use whatever tools you like to write the change; put your own name
on it and leave theirs off.

## Setup

```bash
git clone https://github.com/jtalk22/slack-mcp-server.git
cd slack-mcp-server
npm install
```

**Requirements:** Node 20+. Unit tests use fixtures and need no Slack credentials.
Live Slack integration checks require your own session tokens (`xoxc-` + `xoxd-`).

## Development

```bash
npm start                      # MCP server on stdio
npm run web                    # REST API + Web UI (localhost:3000)
npm run build:public-pages     # Regenerate HTML from templates
```

Edit templates in `templates/public-pages/`, not the generated files in `public/`.

## Testing

```bash
npm test                       # Unit tests; no Slack credentials needed
npm run smoke:browser          # Browser smoke tests (requires Playwright)
npm run verify:public-pages    # Verify generated pages match templates
npm run verify:version-parity  # Check version consistency across files
```

## Pull requests

- One concern per PR
- Run `node --check` on modified `.js` files
- Generated pages (`public/*.html`) must match templates — run `npm run build:public-pages` before committing
- PRs are validated by CI: lint, Linux tests (Node 20, 22, 24, and 26), Windows tests (Node 24), browser smoke, and attribution checks

## Architecture

See [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) for how the codebase is structured.

Questions? [Open an issue](https://github.com/jtalk22/slack-mcp-server/issues).

## Contributors

People whose work is in this server. Until 29 November 2026 outside work was landed under the
maintainer's name and credited here. Since then a pull request from a fork merges under its
author, and this list keeps growing beside the contributors graph.

- **[@anupamme](https://github.com/anupamme)** — identifying unbounded JSON request
  bodies in the standalone Worker and proposing a request-size limit
  ([#244](https://github.com/jtalk22/slack-mcp-server/pull/244)).

- **[@bryanmwood](https://github.com/bryanmwood)** — form-encoded parameters for the Slack
  endpoints that require them, the first outside fix this server merged
  ([#8](https://github.com/jtalk22/slack-mcp-server/pull/8)).

- **[@ChocoTonic](https://github.com/ChocoTonic)** — resolving user IDs to direct-message
  conversations before sending with browser-session credentials
  ([#233](https://github.com/jtalk22/slack-mcp-server/pull/233)).

- **[@devsoniclk](https://github.com/devsoniclk)** — injectable transport and unit coverage for
  `incomplete` and `skipped_threads` in `slack_get_full_conversation`
  ([#356](https://github.com/jtalk22/slack-mcp-server/pull/356)), `truncated`/`next_cursor`
  signalling and cursor resumption for capped exports
  ([#366](https://github.com/jtalk22/slack-mcp-server/pull/366)), and creating `atomicWriteSync`
  temp files at `0600` before secret bytes hit disk
  ([#379](https://github.com/jtalk22/slack-mcp-server/pull/379)).

- **[@fredng-missionplus](https://github.com/fredng-missionplus)** — the design of the file and
  canvas reads, from a July 2026 commit in their fork
  ([#316](https://github.com/jtalk22/slack-mcp-server/pull/316)).

- **[@michaelyoussef396](https://github.com/michaelyoussef396)** — `slack_get_full_conversation` marked
  as not read-only, because it writes an export file, with a schema test for every tool
  ([#348](https://github.com/jtalk22/slack-mcp-server/pull/348)).

- **[@mkaput](https://github.com/mkaput)** — `SLACK_MCP_TEAM_ID`, which binds a server's credentials
  and its refreshes from Chrome to one Slack workspace, checked with `auth.test` before a credential
  is used, saved or migrated ([#340](https://github.com/jtalk22/slack-mcp-server/pull/340)).

- **[@rvandam](https://github.com/rvandam)** — rich Slack message fields: surfacing the
  `attachments`, `blocks`, `metadata`, `files`, and `reactions` that Slack stores outside the
  plain message `text` ([#143](https://github.com/jtalk22/slack-mcp-server/pull/143)).

- **[@sau-sua](https://github.com/sau-sua)** — Windows Chrome session extraction for DPAPI (`v10`)
  cookies via `Local State` and `node:sqlite`, with explicit detection of app-bound (`v20`) cookies
  ([#328](https://github.com/jtalk22/slack-mcp-server/issues/328)).
