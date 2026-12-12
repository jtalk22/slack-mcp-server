<div align="center">

[![npm version](https://img.shields.io/npm/v/@jtalk22/slack-mcp?style=flat-square&logo=npm&logoColor=white&label=npm&labelColor=1D1C1D&color=4A154B)](https://www.npmjs.com/package/@jtalk22/slack-mcp)&nbsp;[![total downloads](https://img.shields.io/npm/dt/%40jtalk22%2Fslack-mcp?style=flat-square&logo=npm&logoColor=white&label=total%20downloads&labelColor=1D1C1D&color=4A154B)](https://npm-stat.com/charts.html?package=%40jtalk22%2Fslack-mcp)&nbsp;[![weekly downloads](https://img.shields.io/npm/dw/%40jtalk22%2Fslack-mcp?style=flat-square&label=weekly&labelColor=1D1C1D&color=4A154B)](https://www.npmjs.com/package/@jtalk22/slack-mcp)&nbsp;[![Node](https://img.shields.io/node/v/%40jtalk22%2Fslack-mcp?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=1D1C1D&color=4A154B)](https://nodejs.org)&nbsp;[![License: MIT](https://img.shields.io/badge/license-MIT-4A154B?style=flat-square&labelColor=1D1C1D)](LICENSE)

[![Docker image](https://img.shields.io/badge/ghcr.io-published-4A154B?style=flat-square&logo=docker&logoColor=white&labelColor=1D1C1D)](https://github.com/jtalk22/slack-mcp-server/pkgs/container/slack-mcp-server)&nbsp;[![MCP Registry](https://img.shields.io/badge/MCP_Registry-listed-4A154B?style=flat-square&labelColor=1D1C1D)](https://registry.modelcontextprotocol.io/v0/servers/io.github.jtalk22%2Fslack-mcp-server/versions/latest)&nbsp;[![Glama](https://glama.ai/mcp/servers/jtalk22/slack-mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/jtalk22/slack-mcp-server)&nbsp;[![CI](https://img.shields.io/github/actions/workflow/status/jtalk22/slack-mcp-server/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=CI&labelColor=1D1C1D)](https://github.com/jtalk22/slack-mcp-server/actions/workflows/ci.yml)&nbsp;[![npm provenance signed](https://img.shields.io/badge/provenance-signed-4A154B?style=flat-square&labelColor=1D1C1D)](#provenance-dont-take-my-word-for-it)

<img src="docs/assets/icon.svg" width="88" alt="Slack MCP channel mark">

<h1>Slack MCP Server</h1>

<h3>Catch up on Slack without reading it.</h3>

<p>Unreads, threads, and search — in your agent’s context, from the session you already have.<br>No Slack app. No admin queue. No Business+ invoice.</p>

<p><a href="https://github.com/jtalk22/slack-mcp-server/releases"><img src="https://img.shields.io/badge/55%2B-releases_in_11_months-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="More than 55 releases in 11 months"></a> <a href="https://www.npmjs.com/package/@jtalk22/slack-mcp"><img src="https://img.shields.io/badge/46%2C000%2B-total_downloads-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="More than 46,000 total downloads"></a> <a href="https://github.com/jtalk22/slack-mcp-server/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/755%2B-tests_on_every_change-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="More than 755 tests on every change"></a></p>

<p><strong>Copied whole by two projects. Republished on npm by a third.</strong><br>That is what the MIT licence is for.</p>

<p><a href="https://jtalk22.github.io/slack-mcp-server/public/demo-video.html"><img src="docs/images/hero-v2.gif" width="720" alt="On purple: It’s Tuesday, 9:07 AM. A jammed printer, nobody knows the PIN, and the guy who did left five months ago. The workspace slides in beside it: two people asked the same question and got zero replies. You type: after the weekend I had, and now the bloody printer is acting up, find the admin PIN. One search, slack_search_messages, scrolls five months back and lights up Dave’s post in #facilities from 12 October, zero reactions. The agent answers: found it, 4729. Five months, three people, one printer. Tape it to the printer."></a></p>

</div>

**Set it up, then register it with your client.**

```sh
npx -y @jtalk22/slack-mcp --setup
```

```sh
claude mcp add slack -- npx -y @jtalk22/slack-mcp
```

Or add it in one click. On macOS with Slack signed in to Chrome, the server reads that session on its first call, so the click is the whole install.

<p><a href="https://cursor.com/en/install-mcp?name=slack&config=eyJjb21tYW5kIjoibnB4IC15IEBqdGFsazIyL3NsYWNrLW1jcCJ9"><img src="https://img.shields.io/badge/Install_in-Cursor-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in Cursor"></a> <a href="https://insiders.vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522slack%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540jtalk22%252Fslack-mcp%2522%255D%257D"><img src="https://img.shields.io/badge/Install_in-VS_Code-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in VS Code"></a> <a href="https://insiders.vscode.dev/redirect?url=vscode-insiders%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522slack%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540jtalk22%252Fslack-mcp%2522%255D%257D"><img src="https://img.shields.io/badge/Install_in-VS_Code_Insiders-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in VS Code Insiders"></a></p>

Check where your credentials are stored and how old they are, or run it read-only so your agent can read Slack but never post.

```sh
npx -y @jtalk22/slack-mcp --doctor --security
```

```sh
npx -y @jtalk22/slack-mcp --read-only
```

On **Enterprise Grid**, Slack can end a session it sees being automated. Use [Slack's official MCP server](https://docs.slack.dev/ai/slack-mcp-server/) there.

<p align="center"><kbd>Claude Code</kbd> <kbd>Claude Desktop</kbd> <kbd>Cursor</kbd> <kbd>Copilot</kbd> <kbd>Windsurf</kbd> <kbd>Gemini CLI</kbd> <kbd>Codex CLI</kbd> <kbd>any stdio MCP client</kbd></p>

<p align="center"><a href="CHANGELOG.md#550---2026-12-08"><strong>What’s new in 5.5</strong></a> · <a href="https://jtalk22.github.io/slack-mcp-server/public/demo-video.html">▶ the whole morning in three minutes</a> · <a href="https://jtalk22.github.io/slack-mcp-server/public/demo-slack-mcp.html">interactive walkthrough</a> · <a href="docs/SETUP.md">setup guide</a></p>

---

## If your workspace is on Slack's free plan

Checked against Slack's pricing page on 2026-11-29.

A free workspace keeps 90 days of message history and 10 app integrations. In the AI section of Slack's own pricing table, every row in the Free column is a dash. Pro, at $8.75 per user per month, adds thread and channel summaries and stops there. The AI people actually want — AI search across the workspace, daily recaps, file summaries, Slackbot acting as an agent — starts on Business+ at $18 per user per month ($15 on annual billing). Slack's answer for Free and Pro, on the same page, is "a limited trial experience" of Slackbot. So a ten-person free workspace that wants an AI it can ask about its own Slack is looking at $1,800 a year, and the cheaper upgrade does not get them there.

This package gives that workspace an agent over the same Slack for nothing, running on the AI subscription its people already pay for. Three things follow from how it works:

- **It installs no Slack app, so it uses none of your 10 app slots.** If your workspace is already at the cap, this is the only way left to add an integration at all. (That is the browser-session path. [Your own Slack app](#two-ways-to-connect) takes one slot.)
- **It needs no admin approval**, because it is not an app anyone has to approve. It reads Slack through your own browser session, with exactly the access you already have and nothing more.
- **It can export what you can still see.** On a free plan, history older than 90 days stops being reachable — Slack's own free export covers public channels only and is admin-only, so DMs and private channels are not in it. `slack_get_full_conversation` writes them out with their threads while they are still inside the window. It cannot retrieve anything already past the line; nothing can.

The browser-session route is not a workaround to apologise for. For a workspace Slack's own AI does not serve, it is the only route there is.

---

## Two ways into Slack

[Slack's official MCP server](https://docs.slack.dev/ai/slack-mcp-server/) is an app your workspace admin [approves and controls](https://docs.slack.dev/ai/slackbot-mcp-client/admin-approval/). Use it when your organisation wants a sanctioned integration. This server uses the browser session already in Chrome instead, so there is no app to install and no admin to ask, and it runs as a local command for any stdio MCP client. It acts as you, with exactly your access.

Already running another Slack MCP server? [What carries over](docs/MIGRATING.md), including the token names you already use.

<details>
<summary><strong>Side by side: the managed integration path vs. the local session path</strong></summary>
<br>

| | Slack official MCP | **Slack MCP Server — local** |
|---|---|---|
| Starting point | A Slack-managed remote integration | The Slack session already in Chrome, or a private app you create |
| Workspace control | Governed by workspace integration settings | **No Slack app or admin request for the browser-session path** |
| Transport | Streamable HTTP | **Local stdio (plus stateless self-hosted HTTP)** |
| Client surface | Slack's supported partner integrations | **Any stdio MCP client** |
| Authentication | OAuth | **Existing browser session, or your own Slack app (`xoxp-` / `xoxe.xoxp-`)** |
| Credential lifetime | Managed OAuth | Session health checks + macOS refresh, or non-expiring / `oauth.v2.access` auto-rotated app token |
| Product surface | Broad Slack-native capabilities | **25 tools across read, act, and automate** |
| Protocol | Slack-managed | **MCP 2026-07-28 and every 2025 revision, from the same binary** |
| Runtime | Slack-managed | **MIT code on your machine** |

</details>

<details>
<summary><strong>Is the local path against Slack's terms?</strong></summary>
<br>

Treat browser-session automation as an acceptable-use decision for you and your workspace. The server acts as your signed-in Slack identity and cannot read a channel you cannot read or act as another user. It does not evade server-side retention, DLP, compliance exports, or audit controls.

"No admin request" means there is no Slack app installation to approve. It does not mean workspace activity disappears from Slack's systems. If your policy requires a sanctioned integration, use Slack's official MCP server.
</details>

---

## Two ways to connect

**Hand an agent your Slack and keep the pen.** The server reads Slack as you. It gets your credential from one of two places, and the browser session is the default.

| | Browser session (default) | Your own Slack app |
|---|---|---|
| What it is | The Slack session already in Chrome | A user token (`xoxp-`, or rotating `xoxe.xoxp-`) from a private app you create in your own workspace |
| Setup | `--setup`, or nothing at all on macOS | `--setup app`: about two minutes of clicks in Slack |
| Admin approval | None | Some workspaces need an admin to approve a new app |
| Lifetime | Slack rotates it; the server refreshes it on macOS | Does not expire (or rotates via `oauth.v2.access` when token rotation is enabled) |
| What limits it | Your own access | Your own access and the scopes you gave the app; Slack enforces them |
| Operating systems | Automatic on macOS; elsewhere you paste a token and a cookie | Any |

Start with the session if you want no setup. Choose your own app when the session keeps dying (since 16 November 2026, fresh desktop Chrome and Edge sign-ins bind to an in-browser key whose `dbd` cookie expires about 30 minutes after Chrome closes), when you are on Windows or Linux, or when you want Slack itself to hold the line on what an agent may do: the read-only app has no write scope, so a send fails at Slack whatever a model asks for. This was run against a live workspace before 5.3 shipped and re-measured in 5.5 with concurrent OAuth pacing and search-backed thread recovery: a reaction attempted with the read-only app came back `missing_scope`, naming `reactions:write`, and 44 conversations were read and counted in 4.58 seconds (down from about 25 seconds), surfacing unread thread replies alongside channel and DM unreads.

```sh
npx -y @jtalk22/slack-mcp --setup app            # a read-only app
npx -y @jtalk22/slack-mcp --setup app --write    # adds the scopes the seven write tools need
```

`--setup app` prints one link that creates the app with its scopes filled in, then the clicks (Create and Install, Allow, copy the User OAuth Token). It reads the token without showing it, checks it with Slack, prints which scopes it was granted and which tools lack one, and stores it where `--setup` stores a session. If you turned on OAuth token rotation in Slack (`xoxe.xoxp-`), the wizard also stores the `xoxe-` refresh token and Client ID so the server rotates automatically through `oauth.v2.access` (or pass `SLACK_MCP_REFRESH_TOKEN` and `SLACK_MCP_CLIENT_ID` in the environment). To keep credentials out of storage, set `SLACK_MCP_XOXP_TOKEN` (or `SLACK_TOKEN` on its own) to the token in your client's environment. A bot token (`xoxb-`) is not supported.

What an app token does differently, and cannot do:

- **Unread counts are rebuilt, and capped.** Slack gives an app token no unread numbers, so `slack_conversations_unreads` counts them from `conversations.info` and `conversations.history`: one call for a DM, two for a channel, for at most 40 conversations by default (`max_conversations`, up to 100). The answer says how many it checked and how many it did not, and never calls an inbox empty while conversations are unchecked.
- **Slack's sidebar mention badges and unsubscribed thread badges are not available.** Mentions are counted from message text instead, and when `search:read` is granted, `search.messages` also checks workspace-wide mentions and replies in threads you participated in.
- **A scope the app lacks is named.** Slack answers `missing_scope` and this server returns the scope to add and reminds you to reinstall the app. `slack_health_check` lists the tools your token's scopes leave out.
- **Nothing is refreshed from Chrome.** `slack_refresh_tokens` answers "not applicable", and a browser session never replaces a stored app token unless you choose that in `--setup`.
- **One app slot is used.** On a free workspace that is one of the 10.
- **You can end access at once** by removing the app in Slack.

---

## Install

**Node 22 or 24 recommended. Node 20+ is supported and CI-tested.**

```bash
npx -y @jtalk22/slack-mcp --setup
```

Prefer a persistent CLI: `npm install -g @jtalk22/slack-mcp` then `slack-mcp --setup`.

One line per client, where the client has one:

| Client | Add the server |
|---|---|
| Claude Code | `claude mcp add slack -- npx -y @jtalk22/slack-mcp` |
| Claude Code, as a plugin | `/plugin install slack-mcp --marketplace jtalk22/slack-mcp-server` |
| Codex CLI | `codex mcp add slack -- npx -y @jtalk22/slack-mcp` |
| Cursor, VS Code | the buttons at the top of this page |

The plugin adds the same server and updates with each release. On Claude Code before 2.1.275, run `/plugin marketplace add jtalk22/slack-mcp-server`, then `/plugin install slack-mcp@jtalk22`.

Then:

1. Copy the stdio command `--setup` prints when it finishes.
2. Paste it into your client, or run the `claude mcp add` line it prints.
3. Fully restart the client.
4. Ask the agent to run `slack_health_check`.
5. A workspace name in the response means the connection is live.

The first time it succeeds, that answer also says where your credentials are stored, how to move them to the Keychain only, and the command that checks your setup. It says so once per install. A one-click or plugin install never runs the setup wizard, so this is where it learns what the wizard would have asked.

Per-client configuration keys are in the [setup guide](docs/SETUP.md).

Use the same server command everywhere:

```json
{
  "command": "npx",
  "args": ["-y", "@jtalk22/slack-mcp"]
}
```

On macOS, setup can extract from Chrome and persist the selected storage backend. On other platforms, provide `SLACK_TOKEN` and `SLACK_COOKIE` through the client's environment configuration. Docker, HTTP, and detailed client examples live in [docs/SETUP.md](docs/SETUP.md) and [docs/DEPLOYMENT-MODES.md](docs/DEPLOYMENT-MODES.md).

<details>
<summary><strong>Client configuration matrix</strong></summary>
<br>

| Client | Configuration surface | Status |
|---|---|---|
| Claude Code | `claude mcp add`, the `slack-mcp` plugin, or `~/.claude.json` | Documented |
| Claude Desktop | Desktop MCP configuration | Verified |
| Cursor | one-click link or `.cursor/mcp.json` | Documented |
| GitHub Copilot | one-click link or `.vscode/mcp.json` | Documented |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | Documented |
| Gemini CLI | `~/.gemini/settings.json` | Documented |
| Codex CLI | `codex mcp add` or `~/.codex/config.toml` | Documented |
| Other clients | Any stdio MCP configuration | Protocol-compatible |

</details>

---

## 25 tools: read, act, automate

Read channels, DMs, threads and search; act with a reply, a file upload, a reaction, a correction or deletion of your own message, or a read-state change; run the catch-up and typed workflows locally. The surface is **25 tools** today: **15 read-only** operations, **7 write-path** tools that each carry an MCP destructive annotation so clients can gate workspace writes, and 3 local workflow tools. One of the reads is `slack_session_report`, which reads nothing from Slack: it returns what this process has done, as counts. Every tool does its work here — reads Slack or local state — and none is a placeholder for something you would have to pay for. Every tool that takes a channel takes it four ways: an ID, `#channel`, `@handle` for the DM with that person, or a Slack message link pasted as it is. A link also carries its timestamp, so "react to this" needs nothing else. Four read tools accept `include_rich_message_fields: true` to surface attachments, blocks, files, reactions, and metadata—complete inputs and response contracts live in [docs/API.md](docs/API.md).

Speaks MCP **2026-07-28** and every 2025 revision from the same binary — era-negotiated over stdio, stateless per request over HTTP (no `Mcp-Session-Id`; `GET`/`DELETE` answer 405). The claim is a test, not a sentence: [`test/mcp-era.test.js`](test/mcp-era.test.js) drives the real SDK client at both eras against the real entry points.

<p align="center">
</p>

**Advertising fewer tools.** Every tool the server advertises sends its schema to the model on every turn, before you ask anything. `SLACK_MCP_TOOLS=essentials` advertises six (unread, history, search, thread, user lookup, send); `SLACK_MCP_TOOLS=read` the 15 read-only operations; `--tools=slack_x,slack_y` an explicit set. The default is all 25. Filtering changes what is advertised, not what is callable.

<img src="docs/images/diagram-schema-budget.svg" width="900" alt="Estimated schema tokens per turn by profile: essentials 6 tools at about 1,925 tokens or 29 percent, read 15 tools at about 3,631 or 54 percent, all 25 tools at about 6,750 or 100 percent">

<details>
<summary><strong>The full tool inventory</strong></summary>
<br>

### 15 read-only operations

| Tool | Purpose |
|---|---|
| `slack_health_check` | Verify credentials and workspace identity |
| `slack_token_status` | Inspect credential age, health, cache, profile, and storage state |
| `slack_refresh_tokens` | Refresh local credentials from the Chrome browser session (macOS, or Windows DPAPI v10)—reads Slack, writes only local state |
| `slack_list_conversations` | List channels and DMs |
| `slack_conversations_history` | Read channel or DM history with optional rich fields |
| `slack_get_full_conversation` | Export complete history and threads |
| `slack_search_messages` | Search across the workspace |
| `slack_get_thread` | Read all replies in a thread |
| `slack_users_info` | Resolve a user |
| `slack_list_users` | Page through large workspace directories |
| `slack_users_search` | Search users by name, display name, or email |
| `slack_conversations_unreads` | Prioritize conversations with unread messages |
| `slack_session_report` | Counts of what this process read, sent and held; reads nothing from Slack |
| `slack_get_file` | Read a file by ID or link: text as text, images as images, a canvas redirected, other binaries as metadata and permalink |
| `slack_get_canvas` | Read a canvas by ID or link as Markdown, text or HTML, with its images listed and optionally embedded |

### Act in the workspace — 7 write-path tools

| Tool | Purpose | MCP safety |
|---|---|---|
| `slack_send_message` | Send to a channel or DM | destructive |
| `slack_update_message` | Edit one of your own messages; refuses anyone else's, whatever the token could do | destructive |
| `slack_delete_message` | Delete one of your own messages; refuses anyone else's, whatever the token could do | destructive |
| `slack_upload_file` | Upload a local file (up to 20 MB) to a channel, DM or thread via Slack's external-upload flow | destructive |
| `slack_add_reaction` | Add an emoji reaction | destructive |
| `slack_remove_reaction` | Remove an emoji reaction | destructive |
| `slack_conversations_mark` | Mark a conversation read | destructive |

`slack_update_message` and `slack_delete_message` read the target first and act only when its author is the signed-in user. A workspace admin's token can delete other people's messages; through this server it cannot. Slack's own limits still apply on top: the workspace's edit window, an archived channel, a message type Slack does not let anyone edit. An edit sent as text replaces the message's blocks. Both obey `--read-only` and `SLACK_MCP_WRITE_CHANNELS`, take a message link in place of conversation and timestamp, and are counted in `slack_session_report`. Both are on by default, like the other write tools; `SLACK_MCP_EDIT_TOOLS=off` withholds them from every profile and refuses them if called, while sending and reactions stay.

`slack_upload_file` uses Slack's external-upload flow (`files.getUploadURLExternal` followed by `files.completeUploadExternal`), checks the upload URL against Slack's hosts before sending any local bytes, caps files at 20 MB, and obeys `--read-only`, `SLACK_MCP_WRITE_CHANNELS`, and the strict-provenance hold. If the bytes upload and finalization fails transiently, it retries completion once and otherwise returns `partial_upload_incomplete` with `file_id`, so calling `slack_upload_file` with `complete_file_id` finishes sharing without re-uploading.

### Automate locally — 3 workflow tools

| Tool | Purpose |
|---|---|
| `slack_workflow_save` | Save a typed workflow profile to `~/.slack-mcp-workflows.json` |
| `slack_workflows` | List saved workflow profiles |
| `slack_catch_me_up` | Read a profile's channels since its cadence window and return structured catch-up evidence |

`slack_refresh_tokens` reads Slack and writes only local credential state.

</details>

---

## Typed workflows: Slack in, JSON out

Bind a workflow kind to channels, priority people, retention, and cadence. `slack_catch_me_up` then reads that scope locally and hands your agent the evidence: which threads went unanswered and for how long, what your priority people said or were pinned on, which conversations actually moved. It does the gathering; your agent writes the summary against the contract below.

There is no server-side model in that path, because there does not need to be one — the client calling this server is already a language model. Hosted adds what needs a server: running the same catch-up on a schedule while your laptop is shut.

```bash
npx -y @jtalk22/slack-mcp --apply-template oncall-handoff --channels C012345,C067890
```

<details>
<summary><strong>Workflow contracts and shipped templates</strong></summary>
<br>

| Workflow kind | Contract |
|---|---|
| `incident_room` | `{incident_summary, timeline, open_risks, owner_gaps, next_actions}` |
| `exec_brief` | `{summary, decisions, risks, asks, action_items}` |
| `support_inbox` | `{open_threads, ack_lag, owner_gaps, escalations, next_actions}` |
| `product_launch_watch` | `{launch_signals, feedback_themes, blockers, metrics, next_actions}` |
| `custom` | `{summary, highlights, open_questions, next_actions}` |

Six editable templates ship in the package: `oncall-handoff`, `support-triage`, `exec-monday`, `sprint-tracker`, `customer-feedback`, and `incident-room`.

</details>

---

## Playbooks for your agent

Three playbooks ship with the server, so an agent learns how to use these tools with nothing installed in the client.

- `slack-catch-up` walks the agent through finding or creating the right workflow profile, running `slack_catch_me_up`, and citing the message behind every line. On a narrowed tool profile it builds the same answer from unreads, history and threads.
- `slack-workflow-profiles` covers choosing the kind, channels, priority people and cadence for a profile, or starting from a template.
- `slack-send-safely` keeps writes to what you ask for, explains a held send, and points to `slack_session_report` for what the session did.

Clients get them through the MCP Skills extension (SEP-2640: `skills/list`, `skills/get`), as `skill://<name>/SKILL.md` resources, or as prompts of the same name. A playbook is offered only when its tools are, so a read-only server never offers the sending playbook and the `essentials` profile never offers profile setup.

Add your team's own with `SLACK_MCP_SKILLS_DIR=/path/to/skills`, a folder of playbook folders that each hold a `SKILL.md`. They are checked at startup and served beside the bundled ones. An invalid one, or one that reuses a bundled name, is skipped with a warning on stderr. `SLACK_MCP_SKILLS=off` turns playbooks off.

---

## Security and provenance

Every message this server returns becomes text in a model's context, next to your own instructions. Slack is a shared bus: a channel can hold Slack Connect participants from another workspace, guests, and apps relaying content from outside Slack entirely — and the same toolset that reads also writes. That adjacency is the risk worth naming.

- Credential files are owner-only; Keychain-only mode keeps plaintext credentials and OAuth refresh grants off disk.
- Configuration fails closed for unknown storage modes, workspace-team mismatches, and invalid profiles.
- Writes are atomic, local file uploads read from a single opened file descriptor, and shared credential state is process-locked.
- Inbound file downloads and outbound external-upload URLs are parsed and checked against Slack's hosts (`assertSlackUrl`) before any credential or local file byte leaves the machine; upload transfers never send bearer or cookie headers to pre-signed URLs.
- The local web server binds to localhost; workspace write tools carry destructive annotations, and edit/delete tools pre-read the target message so even an admin token cannot alter someone else's post.
- Every release publishes from CI with npm provenance.

<p align="center">
  <img src="docs/images/diagram-trust-boundary.svg" width="900" alt="Four authors — you, a colleague, a Slack Connect participant and a relay app — each cross the server’s trust boundary on their own track and are stamped self, internal, external or bot. All four land in one model context beside your own instructions. On the way back out, strict mode holds a send and read-only never registers the write tool.">
</p>

<details>
<summary><strong>Author labels on every message</strong></summary>

Each message carries `origin` (`self`, `internal`, `external`, `bot`, `unknown`) and `author_trusted`, derived from fields Slack already returns, so it costs no extra API call. `bot` outranks workspace membership, because an app inside your workspace routinely relays words written outside it. A batch containing outside authors carries an `untrusted_content` envelope naming the count.

It fails closed: an author this server cannot positively place inside your workspace is reported untrusted. The exception is a conversation Slack reports as not shared with any other workspace — one of those structurally cannot hold an outside author, so a colleague with no team id on their message is called internal rather than unknown. When that lookup fails, the label stays unknown.

`SLACK_MCP_PROVENANCE=off|label|strict`. `label` is the default and only adds keys. A per-call `provenance` argument may tighten the mode and never loosen it, because a caller asking for fewer labels may be repeating something it read.

</details>

<details>
<summary><strong>What the labels cannot do</strong></summary>

A label is advice to the model reading it. It is unsigned, it can be stripped by anything downstream, and it raises the cost of an injected instruction without making one impossible.

`strict` mode additionally holds `slack_send_message`, `slack_update_message`, `slack_delete_message`, and `slack_upload_file` once the session has read outside-authored text (messages, files, or canvases). The hold is released by `confirm_untrusted_context`, which the caller sets — so it interrupts the write and puts it on the record in `slack_session_report`, but it cannot prove a human approved it.

Two surfaces are still unlabelled, and knowing that is better than assuming otherwise: user display names, real names and titles from the user tools, and channel topics and purposes from `slack_list_conversations`, are attacker-settable free text that reaches the model without an origin stamp.

</details>

<details>
<summary><strong>Read-only mode, for when a label is not enough</strong></summary>

```bash
npx -y @jtalk22/slack-mcp --read-only          # or SLACK_MCP_READ_ONLY=1
```

The seven write-path tools are withheld from `tools/list` *and* refused at dispatch, because a client can call a name it was never offered. The filter is applied after the tool profile resolves, so no profile or custom tool list widens it back. An absent tool needs no trust in the model that would have called it.

</details>

<details>
<summary><strong>A write allowlist, for an agent that should post in one place</strong></summary>

```bash
SLACK_MCP_WRITE_CHANNELS=C0123ABCD,D0456EFGH npx -y @jtalk22/slack-mcp
```

The seven write-path tools act only on the conversations and user IDs listed. A call aimed anywhere else is refused before any request reaches Slack, and `slack_session_report` counts it. Reading is unaffected. An entry that is not a Slack ID refuses every write and names the entry, so a typo cannot widen the list. `--doctor --security` shows the list this shell would run with.

</details>

<details>
<summary><strong>The receipt</strong></summary>

`slack_session_report` returns what this process actually did: messages read (a file or canvas read counts as one), how many were outside-authored and by which origin, writes attempted, writes held, writes refused (by the allowlist, or because a message to edit or delete was not yours or was not found). Counts only — no message text, no channel name, no user id. A label is a claim about one message; this is the claim about the session, and it is how you check afterwards whether outside text reached the model and whether anything tried to send on the back of it.

</details>

### Verify the release

```bash
npm audit signatures
```

A clean result means the package you installed was built and signed by this repository's release workflow. Read the code before giving it your Slack session. Full policy: [SECURITY.md](.github/SECURITY.md).

---

## How it works

Five parts sit under the tools: extraction from Chrome, credential storage, reads, writes, and typed workflow output. All of it is plain JavaScript in this repository.

<details>
<summary><strong>The five parts</strong></summary>
<br>

### 1. Extraction from Chrome

`--setup` turns the Slack identity Chrome already holds into a local MCP server:

- finds the newest `xoxc-` token in Chrome's on-disk LevelDB;
- snapshots the cookie SQLite database with its WAL sidecars;
- retrieves Chrome Safe Storage from the macOS Keychain;
- runs Chrome-compatible PBKDF2 + AES-128-CBC decryption locally;
- requires no DevTools, clipboard step, browser flag, or live Slack tab;
- names the failed extraction stage—`keychain_timeout`, `no_slack_cookie_row`, `cookie_decrypt_failed`, and more—instead of returning one opaque error.

### 2. Credential storage

Slack session credentials rotate. The server handles that with:

- `auto`, `keychain-only`, and `file` storage backends;
- owner-only token files and a Keychain-only path with no plaintext credentials on disk;
- atomic file writes, verified Keychain migration, cross-process locks, and refresh mutexes;
- proactive health checks and automatic macOS refresh;
- last-known-good in-memory credentials when persistence is temporarily unavailable;
- isolated profiles for work and personal Slack;
- fail-closed handling for invalid storage or profile configuration.

### 3. Reads

Read DMs and channels, search the workspace, export complete histories with threads, inspect unread state, and resolve users. Opt into blocks, attachments, files, reactions, metadata, and bot/app markers when text alone is not the real message. Open a file or a canvas by ID or link with `slack_get_file` and `slack_get_canvas`. Text is capped at 200,000 characters and a cut says so; at most ten images of 5 MB each are embedded; a PDF or office file returns its metadata and permalink only. Credentials are sent to Slack hosts only, redirects included. The author of a file or canvas is labelled like the author of a message, and a canvas, which others can edit, is trusted only when it is confirmed not shared with another workspace.

### 4. Writes

Send a reply, edit or delete one of your own messages, upload a local file, add or remove a reaction, and mark a conversation read. Every write tool carries MCP's destructive annotation, so compatible clients ask before running it.

### 5. Typed workflow output

Save workflow profiles for incident rooms, executive briefs, support inboxes, launch watches, and your own. Profiles are local JSON; the hosted tier can deliver them as scheduled briefs.

</details>

---

## Credentials

The server checks these in order and uses the first it finds.

| | Source | Where it comes from |
|---|---|---|
| 1 | `SLACK_TOKEN` + `SLACK_COOKIE`; or an app token (`xoxp-` / `xoxe.xoxp-`) in `SLACK_TOKEN` or `SLACK_MCP_XOXP_TOKEN` on its own | your client's environment configuration |
| 2 | Token file | written by `--setup`, `chmod 600` |
| 3 | macOS Keychain | written by `--setup` |
| 4 | Chrome extraction | macOS, or Windows (DPAPI v10 cookies), run on demand |

An app token (`xoxp-`) is a credential on its own and never takes a cookie. It does not expire, so none of the refresh steps in this section apply to it; see [Two ways to connect](#two-ways-to-connect). Session credentials expire, and how long they last varies: one written on 2026-07-04 still worked on 2026-10-07. `slack_token_status` shows the age of yours. When Slack rejects it (`invalid_auth`, `not_authed`, `token_expired`, `token_revoked`, `account_inactive` or HTTP 401), run `npx -y @jtalk22/slack-mcp --setup`. On macOS, `slack_refresh_tokens` or `--refresh-tokens` refreshes without leaving your client, and the optional LaunchAgent in [docs/SETUP.md](docs/SETUP.md) keeps an idle install working.

<details>
<summary><strong>Enterprise Grid, extraction, and caching</strong></summary>
<br>

**Enterprise Grid.** Grid runs aggressive session-anomaly detection. Browser-session automation can trip it, which flags the session and kills it, regardless of which tool drives the traffic. Outbound calls are paced by default to stay under burst thresholds (`SLACK_MCP_MIN_REQUEST_INTERVAL_MS`, default 350; `SLACK_MCP_MAX_CONCURRENCY`, default 3). Pacing lowers that risk; it does not remove it. On Grid, use Slack's official MCP server.

**Credential extraction.** `--setup` reads the newest `xoxc-` token from Chrome's on-disk LevelDB, snapshots the cookie SQLite database, retrieves Chrome Safe Storage from the macOS Keychain, and runs PBKDF2 + AES-128-CBC decryption locally. It writes the token file, Keychain entries, and non-secret metadata. It transmits nothing — the server talks to Slack and nowhere else.

**This is the same access pattern credential stealers use.** Chrome App-Bound Encryption exists to make this class of read harder, and infostealer families (Lumma, Vidar, Meduza) bypass it to lift live sessions. The mechanism here is comparable. What differs is that you run it, on your own machine, against your own session, and nothing leaves the host. The source is plain JavaScript in this repository; audit it before handing it a live session.

**User cache.** One cache exists: user-name lookups, populated on demand, 500 entries maximum, one-hour TTL. No message content, no channel history, and no persistent copy of the workspace is stored.

</details>

<details>
<summary><strong>Storage modes and multi-workspace profiles</strong></summary>
<br>

| Mode | Behavior |
|---|---|
| `auto` | Token file plus Keychain backup |
| `keychain-only` | Keychain only; verified writes and no plaintext credential file |
| `file` | Owner-only token file; Keychain is never touched |

The selected backend is remembered in non-secret metadata and used by the server, CLI, and optional refresh job. An unrecognized mode fails at startup instead of silently downgrading storage.

```json
{
  "mcpServers": {
    "slack-work": {
      "command": "npx",
      "args": ["-y", "@jtalk22/slack-mcp"],
      "env": { "SLACK_MCP_PROFILE": "work", "SLACK_MCP_TEAM_ID": "T0123456789" }
    },
    "slack-personal": {
      "command": "npx",
      "args": ["-y", "@jtalk22/slack-mcp"],
      "env": { "SLACK_MCP_PROFILE": "personal", "SLACK_MCP_TEAM_ID": "T9876543210" }
    }
  }
}
```

Each profile gets its own token file, Keychain entries, metadata, and lock. **`SLACK_MCP_PROFILE` only names storage; it does not select a Slack workspace.** Set `SLACK_MCP_TEAM_ID` to bind each instance to its intended workspace, especially when both workspaces share Chrome's `Default` profile. Replace the example IDs above with the `T…` workspace ID from each workspace's `https://app.slack.com/client/T…/…` URL. Add `SLACK_MCP_CHROME_PROFILE` when the workspaces live in different Chrome profiles.

With a team binding, stored credentials (environment, file, Keychain, or memory) must pass Slack `auth.test` for that team before use. Refresh checks cached candidates and live-tab fallbacks, skipping expired tokens and other workspaces. If no matching session can be verified, it leaves existing credentials untouched. Manual saves and legacy file-to-Keychain migration enforce the same check. Successful identity checks are reused for the same credential pair within a process; extraction rechecks candidates. Network or auth verification failures fail closed. Without `SLACK_MCP_TEAM_ID`, existing unbound behavior is retained.

Use the same `SLACK_MCP_PROFILE` **and** `SLACK_MCP_TEAM_ID` in the MCP client, setup/refresh CLI, and any scheduled refresh job. The team binding is an environment setting, not persisted in the profile. Restart the MCP instance after changing it. For example:

```sh
SLACK_MCP_PROFILE=work SLACK_MCP_TEAM_ID=T0123456789 \
  SLACK_MCP_TOKEN_STORAGE=keychain-only npm run tokens:auto
```

For an existing mixed-up profile, configure its intended team ID and run refresh with that workspace signed into Chrome. A mismatched environment credential override must be corrected or removed explicitly because it takes precedence over stored credentials.

</details>

---

## Local and hosted

The package runs on your machine, talks only to Slack, and is free under the MIT license. The hosted tier runs on a schedule instead, so the brief arrives while your laptop is closed:

- catch-up on a schedule, in your timezone;
- briefs built from your saved workflow profiles;
- profiles shared across a team;
- delivery to Slack or a signed webhook.

The package works without the hosted tier.

[Hosted pricing →](https://mcp.revasserlabs.com/pricing?utm_source=readme&utm_medium=github)

---

## Documentation

[Setup](docs/SETUP.md) · [API](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Compatibility](docs/COMPATIBILITY.md) · [Deployment modes](docs/DEPLOYMENT-MODES.md) · [Recipes](docs/USE_CASE_RECIPES.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Migrating](docs/MIGRATING.md) · [Roadmap](docs/ROADMAP.md)

## Contributing

PRs are welcome. Read [CONTRIBUTING.md](.github/CONTRIBUTING.md) and run `node --check` on touched JavaScript before submitting.

## License

MIT — see [LICENSE](LICENSE).

## Disclaimer

Not affiliated with Slack Technologies, Inc. This server uses browser-session credentials. Review your workspace's acceptable-use policy before running it.

---

<div align="center">

**Your Slack. Your agent. One command.**

If this removes a Slack tab from your day, [star the repository](https://github.com/jtalk22/slack-mcp-server). Stars are how the next admin-blocked developer finds the local path.

</div>
