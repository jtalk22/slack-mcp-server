# CLAUDE.md

This file provides maintainer-oriented context for automated edits in this repository.

## Project Scope

Slack MCP server with two ways to connect: a browser session (`xoxc-` + `xoxd-`,
the default) or a user token (`xoxp-`) from a Slack app the person creates in
their own workspace. Works with any MCP client via stdio transport, or via
hosted HTTP for browser-based clients.

## Build and Run

```bash
npm install
npm start                      # MCP server on stdio
npm run web                    # REST API + Web UI (localhost:3000)
npm run tokens:auto            # Auto-extract from Chrome (macOS)
npm run tokens:status          # Check token health
npx -y @jtalk22/slack-mcp --setup app [--write]   # own-Slack-app setup
```

## Installation Paths

```bash
npx -y @jtalk22/slack-mcp      # package entrypoint
docker pull ghcr.io/jtalk22/slack-mcp-server:latest
```

## MCP Tools (25 total)

**Slack reads (15):**

| Tool | Purpose |
|------|---------|
| `slack_health_check` | Verify token validity and show workspace info |
| `slack_token_status` | Token age, health, cache stats |
| `slack_refresh_tokens` | Auto-extract fresh tokens from Chrome (macOS) |
| `slack_list_conversations` | List DMs and channels with resolved names |
| `slack_conversations_history` | Get messages from a channel or DM |
| `slack_get_full_conversation` | Export full history with threads |
| `slack_search_messages` | Search across workspace |
| `slack_get_thread` | Get thread replies |
| `slack_users_info` | Get user details |
| `slack_list_users` | List workspace users (paginated, 500+) |
| `slack_users_search` | Search by name, display name, or email |
| `slack_conversations_unreads` | Channels/DMs with unread messages |
| `slack_session_report` | What this process read, sent and held, as counts (reads no Slack data) |
| `slack_get_file` | Read a file by ID or link: text as text, images as image blocks, canvas redirected, other binaries as metadata and permalink |
| `slack_get_canvas` | Read a canvas by ID or link as Markdown, text or HTML, with its images listed and optionally embedded |

**Slack writes (7):** `slack_send_message`, `slack_update_message`, `slack_delete_message`, `slack_upload_file`, `slack_add_reaction`, `slack_remove_reaction`, `slack_conversations_mark` — all carry MCP `destructive` safety annotation.

**Workflow primitives (2):** `slack_workflow_save`, `slack_workflows` — bind a `workflow_kind` (`incident_room`, `exec_brief`, `support_inbox`, `product_launch_watch`, `custom`) to channels + priority people + retention + cadence. Stored locally at `~/.slack-mcp-workflows.json`.

**Local catch-up (1):** `slack_catch_me_up` — reads a saved profile's scope and returns structured evidence (`lib/catch-up.js`). There are no hosted upgrade stubs in the package since 5.0.0; every advertised tool runs locally.

**Skills (3) and prompts:** `skills/<name>/SKILL.md` (`slack-catch-up`,
`slack-workflow-profiles`, `slack-send-safely`) go out through the MCP Skills
extension (SEP-2640), as `skill://` resources, and as prompts of the same
name, from `lib/skills.js`. A skill is offered only when every tool in its
`metadata.requires-tools` is advertised. Every other tool it names must be in
`metadata.optional-tools`, and its text must say what to do without it; the
test checks this on every built-in surface. `SLACK_MCP_SKILLS_DIR` adds an
operator's folder of skills, and bundled names win a collision.
`SLACK_MCP_SKILLS=off` serves none.

## Token Persistence Layers

1. Environment variables: `SLACK_TOKEN` + `SLACK_COOKIE` (a session), or
   `SLACK_TOKEN` alone holding an `xoxp-` token; then `SLACK_MCP_XOXP_TOKEN`;
   then `SLACK_MCP_XOXC_TOKEN` + `SLACK_MCP_XOXD_TOKEN`. An app token wins over
   the other server's session pair. Nothing is mixed across names.
2. Token file (`~/.slack-mcp-tokens.json`)
3. macOS Keychain
4. Chrome auto-extraction (macOS only; never for an app token)

Every credential object carries `kind: "session" | "app"`, read off the token
prefix (`isAppToken`, `lib/slack-app.js`). An app credential has `cookie: null`
in every storage mode; a session token with no cookie is invalid everywhere
(`hasUsableCredential`, `credentialFrom`, `normalizeForSave` in
`lib/token-store.js`).

Storage backend: `auto` (file + Keychain, default), `keychain-only` (Keychain
exclusively, no plaintext file, verified writes, legacy file migrated in and
removed after verification — a removal failure throws `plaintext_removal_failed`
rather than passing silently — bookkeeping in `~/.slack-mcp-meta.json`), or
`file` (Keychain never touched). On macOS, `--setup` asks and persists the
choice in the meta file; the `SLACK_MCP_TOKEN_STORAGE` env var overrides.
Unrecognized values from either source fail closed at startup. Sidecar writes
are serialized across processes via an `O_EXCL` lock file; a failed persist
keeps fresh tokens in memory (`storage.unpersisted_fresh_tokens`) so the
auth-retry path never reuses stale credentials.

## Architecture Notes

- Session-based access uses browser tokens (`xoxc-` + `xoxd-`).
- Token lifecycle is time-bounded and may require refresh.
- Own-Slack-app access uses a user token (`xoxp-`), sent with no `Cookie`
  header. It does not expire, is never refreshed from Chrome and is never
  replaced by a session unless the person chooses that in `--setup`. Auth
  failures throw `app_token_rejected`, scope failures `missing_scope` (with
  `needed`), both with a `next_action`.
- Reliability controls include atomic file writes, mutex locking, and cached lookups.

## Structure

```text
src/
  server.js        MCP server entry point (stdio, era-negotiated via serveStdio)
  server-http.js   Streamable HTTP entry (stateless per request, MCP 2026-07-28)
  web-server.js    REST API + Web UI
lib/
  mcp-server.js    shared protocol-server factory (McpServer) both transports build from
  skills.js        loads skills/ + SLACK_MCP_SKILLS_DIR, filters by advertised tools
  token-store.js   token persistence
  slack-client.js  Slack API client and retry logic
  tools.js         MCP tool definitions
  handlers.js      MCP tool handlers
  slack-app.js     manifest, scopes, TOOL_SCOPES, error builders for an own-Slack-app token
  app-unreads.js   unread counts from documented methods (an app token has no client.counts)
  app-setup.js     steps, hidden prompt and checks behind `--setup app`
  slack-file-url.js  host check for file URLs, file ID and link parsing
  file-reads.js    file kinds, size limits and author labels for file reads
  canvas-format.js canvas HTML to Markdown/text conversion
skills/            bundled SKILL.md playbooks (shipped in the npm files list and the Docker image)
```

## Claude Code Integration

The repo includes `.claude/settings.json` for local MCP server registration.
Tokens load from `~/.slack-mcp-tokens.json` or `SLACK_TOKEN`/`SLACK_COOKIE` env vars.

## Gotchas

- **`main` is branch-protected.** Direct pushes are rejected
  (`remote rejected ... protected branch hook declined`) regardless of what a
  generic "push straight to main" doctrine says. Every change goes through a PR,
  including one-line doc fixes. Squash-merge means the feature branch is not an
  ancestor of `main` afterwards, so `git branch -d` refuses it — use `-D` once
  the PR is merged.
- **The protocol claim is CI-gated.** `README.md` may say "2026-07-28" only
  while `test/mcp-era.test.js` exists and passes; `src/server-http.js` must not
  contain `sessionIdGenerator` (there is no session to mint) and nothing under
  `src/` or `lib/` may import the retired `@modelcontextprotocol/sdk` v1
  package. The SDK is v2 (`@modelcontextprotocol/server` + `/node`; `/client`
  is a devDependency for the era test).
- **Tool profiles must agree with the README's counts.** `SLACK_MCP_TOOLS`
  selects `all` (25) / `read` (15) / `essentials` (6) or a custom list.
  `READ_TOOLS` is an explicit list, deliberately NOT derived from the
  `readOnlyHint` annotation — that annotation is a safety signal, and deriving
  the surface from it once shipped tools that made no Slack call to users who
  narrowed their surface to save schema cost. `check-public-surface-integrity.js`
  gates counts, name rot, and the absence of any paid-tier tool;
  `npm run measure:tools` prints the schema cost per profile.
- **An app token is a different path, and tests hold it there.**
  `TOOL_SCOPES` (`lib/slack-app.js`) must name every tool in `lib/tools.js`;
  `test/slack-app.test.js` fails when a tool is added without its scopes, and
  checks both manifests against the table in both directions (no missing scope,
  no unused one, no write scope in the read manifest). `client.counts` is never
  called with an app token (`readClientCounts(api, { appMode })`), and
  `conversations.list` carries no unread numbers for one, so the unread tool and
  a catch-up with no named channels use `lib/app-unreads.js`. That read was run
  against a live workspace on 2026-11-30 (44 conversations, 39 checked at the
  default cap in about 25 seconds). The run found one defect the fixtures could
  not: with an app token Slack drops the arguments of a JSON body on
  `users.conversations` and `conversations.list` without an error, so `types`
  was ignored and only public channels came back. `slackAPI` therefore sends
  every method form-encoded when `creds.kind === "app"`; do not add a JSON-only
  path for an app token. Seen live: `client.counts` answers
  `not_allowed_token_type`, `conversations.info` carries `last_read` for a
  channel and `unread_count_display` for a DM, a write without its scope
  answers `missing_scope` with `needed`. Not seen live: a group DM with unread
  messages, a canvas read, and any write. A new code path that reads or sends a
  credential must send no `Cookie` header when `creds.cookie` is null.
- **Edit and delete are own-message tools, and the own-message check is here.**
  `slack_update_message` and `slack_delete_message` (`guardOwnMessageWrite` in
  `lib/handlers.js`) apply the same guards as a send in the same order (read-only
  at dispatch, then `SLACK_MCP_WRITE_CHANNELS`, then the strict-provenance hold,
  shared with the send through `heldWrite`), then read the target
  (`conversations.history`, or `conversations.replies` when `thread_ts` is
  given or a reply link carries it) and compare its `user` with the memoized
  `auth.test` user id before calling `chat.update` / `chat.delete`. Slack's own
  rule for a user token is "what that user can delete", which for an admin
  includes other people's messages, so never drop the pre-read and lean on
  Slack's refusal. An unknown identity refuses (`identity_unavailable`); it never
  passes. Both are in `WRITE_PATH_TOOLS`, not in `ESSENTIALS_TOOLS` (the
  essentials profile is read-plus-reply, and the gate pins it at six). Their
  `TOOL_SCOPES` carry `chat:write` plus the history scopes the pre-read needs.
  The browser-session behaviour of `chat.update` / `chat.delete` was read from
  Slack's docs on 2026-12-08 and has not been seen live.
- **Branch names must not contain "claude"** (or other AI-tool markers). The
  attribution guardrail scans commit messages; `gh pr update-branch` writes
  "Merge branch 'main' into <branch>", so a marker in the branch name fails CI
  on the merge commit. Rebase instead of merge-updating if it happens.
- **Public pages are generated.** Never edit root `index.html` or `public/*.html`
  directly — edit `templates/public-pages/*.tpl` + `lib/public-pages.js`, run
  `node scripts/generate-public-pages.js`, commit templates and outputs together.
- **README claims are CI-gated.** `check-public-surface-integrity.js` greps for
  the counts in `lib/public-metadata.js` ("25 tools", "15 read-only",
  "7 write-path"); `check-public-language.sh` bans hype words, in `skills/`
  too. Run both before pushing copy changes.
- **File and canvas reads send credentials to a URL, so the URL is checked.**
  `authedFetchBytes` (`lib/slack-client.js`) parses the URL with
  `assertSlackUrl` (`lib/slack-file-url.js`) before it reads the credentials:
  https, a hostname that is exactly `files.slack.com` or `slack-files.com` or
  ends in `.slack.com` / `.slack-files.com`, no userinfo, default port. Redirects
  are followed by hand and every hop is checked. Never loosen this to a substring
  test on the URL string. A file or canvas is labelled with `origin` and
  `author_trusted` like a message and counted in the session receipt; a canvas is
  trusted only when its conversations are confirmed unshared, because others edit it.
- **What the package says about the hosted tier comes from one flag.**
  `PUBLIC_METADATA.hostedSlackOAuthLive` (`lib/public-metadata.js`) mirrors
  `configured` at the hosted tier's `/api/v1/slack/oauth/status`. It was false
  on 2026-11-29: hosted connects with a Slack session, which Slack can still
  rotate. Every hosted line the CLI prints is built in `lib/hosted-pitch.js`.
  While the flag is false, `check-public-surface-integrity.js` fails on any
  wording that says hosted ends rotation ("permanent OAuth", "never rotates"),
  and no file states a hosted price or plan name. `check-version-parity.js`
  fails when the flag is true and the live endpoint says `configured: false`;
  the flag may lag the endpoint (`hostedFlagVerdict` in `lib/hosted-pitch.js`).
  `"configured": true` is necessary and not enough: it means two secrets are
  set on the hosted worker, and the hosted setup page then offers OAuth to
  every visitor. Slack limits an app distributed outside its Marketplace to one
  `conversations.history` or `conversations.replies` request a minute and 15
  messages a request, and bars it from the Real-time Search API and from
  Slack's own MCP server ("unlisted apps are prohibited from using MCP"); an
  app used inside its own workspace keeps 50+ a minute and 1,000 messages. A
  Marketplace listing needs 10 active workspaces and 20 monthly active users
  (docs.slack.dev: the 2025-05-29 rate-limit notice, the Real-time Search
  page, the MCP server page and the Marketplace guidelines, read 2026-11-29).
  Flip the flag once a workspace other than the app's own has connected
  through OAuth and a catch-up over several channels has been seen to finish.
- **Skills are prose about real tools, and a test holds them to it.**
  `test/skills.test.js` fails when a `SKILL.md` names a tool that does not
  exist, when its workflow-kind key table differs from `structuredKeysFor()`,
  or when its template table differs from `templates/workflow-profiles/`.
  Renaming a tool or a key means editing the skills in the same change.
- **Demo video is reproducible.** `scripts/record-demo.js` re-captures the whole
  demo deterministically (webm master → renditions). Chapter `data-t` values in
  `demo-video.html.tpl` and `.vtt` cue times are hand-mapped to real scene
  boundaries — re-verify both against extracted frames after any re-capture.
- **Never `gh pr merge --delete-branch` a PR whose branch is the BASE of a
  stacked PR.** GitHub closes the child PR unrecoverably (a closed PR whose base
  branch died cannot be retargeted or reopened). Recover with
  `git rebase --onto origin/main <old-base-tip-sha> <child-branch>` (use the old
  base's tip COMMIT SHA — the deleted branch name may no longer resolve; find it
  via the local branch, reflog, or the merged PR's head SHA), force-push-with-lease,
  and open a replacement PR. Merge stacked chains bottom-up without `--delete-branch`,
  or let the child auto-retarget first.
- **Glama builds are not our Dockerfile.** The glama.ai listing generates its own
  image (debian + Node, `git clone` + `pnpm install`) from settings in the claimed
  admin panel — repo `.dockerignore`/Dockerfile changes don't affect it. Build
  failures there are usually their builder's infra; re-run via admin → Dockerfile
  → Build & Release.
- **`workers/browser-ops/` is NOT dead code — do not delete it.** It looks
  abandoned from inside this repo: no workflow references it, nothing runs
  `wrangler deploy`, and the only commits since it was added are Dependabot
  bumps. It is nevertheless **deployed** as the `slack-browser-ops` Worker and
  consumed **cross-repo** by `revereveal/portfolio` → `grant-brief`, which binds
  it as a service (`BROWSER_OPS_KEY`, header `x-browser-key`) and budgets
  "5–20 browser-ops calls" per agent run for portal status checks. Deleting it
  breaks the grant pipeline. Its `@cloudflare/puppeteer` → `extract-zip` alert
  (#51, CVE-2026-56876) was dismissed as `not_used`, not fixed: `extract-zip`
  only loads via puppeteer's Node launcher classes, while `index.js` calls
  `puppeteer.launch(env.BROWSER)` through the Workers entry point to remote
  Browser Rendering, and `workerd` cannot spawn processes or unzip anyway.
  `workers/` is absent from the npm `files` whitelist, so it never ships to
  package consumers. Re-open the alert if this ever runs under Node.
  (`scripts/cloudflare-browser-tool.js` is a separate path — it calls
  Cloudflare's REST Browser Rendering API directly and is unaffected.)
