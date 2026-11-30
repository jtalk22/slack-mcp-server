# Slack MCP — launch and distribution kit

## 5.3.0 — the launch, in posting order

Tuesday 1 December 2026, 9–10 AM US Eastern. The release went out on Monday 30 November, so the package has a day of real installs behind it. The day is yours to move; the copy does not name it.

Recheck before posting: `npm view @jtalk22/slack-mcp version` must say 5.3.0, and every number below was read on 29 November 2026 and should be read again. Post in this order on the same morning: the GitHub release (already out), then Hacker News, then X with the hero GIF, then LinkedIn. Reddit the next morning.

### Hacker News (Show HN)

**Title (78 characters):** Show HN: Slack MCP – an agent reads your Slack via your browser session, no app

**Link:** https://github.com/jtalk22/slack-mcp-server (the repository, never a release tag)

**Body:**

I built this because Slack's AI search, daily recaps and Slackbot start on Business+, and its own pricing page offers a free or Pro workspace "a limited trial experience". It is an MCP server that gives Claude Code, Cursor or any stdio client your Slack (unreads, threads, search, files, catch-up) through the session you already have in Chrome, with no Slack app and no admin approval. It runs locally and talks to Slack and nowhere else.

5.3.0 is out. What changed:

- You can say `#incidents`, `@maria`, or paste a message link, anywhere a channel ID used to be required. A link carries its timestamp, so "reply to this" needs nothing else. On my workspace a channel name resolved in 307 ms, and from a cache after that.
- It reads files and canvases: text as text, an image as an image, a PDF as its metadata. Your credentials are sent to Slack's file hosts only, checked on the parsed URL at every redirect.
- `SLACK_MCP_WRITE_CHANNELS` lists the only conversations the agent may write to. Anything else is refused before a request leaves, and the session report counts it.
- If you already run a Slack MCP server on browser tokens, your `SLACK_MCP_XOXC_TOKEN` and `SLACK_MCP_XOXD_TOKEN` work as they are. There is a migration page with a tool-by-tool table, including what this server does not do.
- If you would rather not hand over a browser session at all, `--setup app` makes a private Slack app from one link. The read-only one has no write scope, so Slack refuses a post, not my code. I ran it against my own workspace before shipping, which is how I learned that Slack silently ignores JSON arguments on two of its list methods.
- One click installs it in Cursor or VS Code. The first health check then tells you where your credentials were stored, because a one-click install never asked.
- A pull request from a fork is now merged with its author's name on it. The file and canvas reads started in someone else's fork.

Limits, stated plainly: this is session-cookie automation, and the credential is your Chrome session, decrypted on your Mac with Chrome's Safe Storage key from your Keychain — the same read infostealers do, except you run it and nothing leaves the host. An author label is advice to the model; the guarantees that do not depend on the model are `--read-only` and the write allowlist. The canvas reader has met test fixtures and not yet a live canvas. The source is plain JavaScript; audit it before handing it a session.

It is one person's project: 51 releases in 47 weeks, 33,950 downloads, 576 tests. Two projects vendored the whole codebase and a third republished it on npm, which is what the MIT licence is for.

    npx -y @jtalk22/slack-mcp --setup

**First comment, posted right after:** The thing I expect to be asked about: yes, this is session-cookie automation, and Enterprise Grid's anomaly detection can flag it. Requests are paced to stay under burst thresholds, and on Grid I say use the official Slack MCP instead. The README says so in the same words.

### X — a thread of seven, the hero GIF on the first

1. It's Tuesday, 9:07 AM. A jammed printer. Nobody knows the PIN. The guy who did left five months ago. Your agent finds it in one Slack search — signed in as you, no Slack app, no admin queue. slack-mcp 5.3 is out. 🧵

2. Say `#incidents`. Say `@maria`. Or paste the message link someone sent you. Every tool that wanted a channel ID takes all three now, and a link carries its own timestamp.

3. It reads files and canvases. Text as text, images as images. Your Slack credentials go to Slack's file hosts and nowhere else — checked on the parsed URL, at every redirect.

4. `SLACK_MCP_WRITE_CHANNELS=C0123,D0456`. The agent may write there and nowhere else. A refused write never leaves your machine, and the session report counts it.

5. Want Slack itself to say no? `--setup app` makes a private, read-only Slack app from one link. No write scope. The agent can ask to post all day. Slack refuses, and names the scope it lacks.

6. Already running a Slack MCP server? Your `SLACK_MCP_XOXC_TOKEN`, `SLACK_MCP_XOXD_TOKEN` and `SLACK_MCP_XOXP_TOKEN` work here as they are. Change one line.

7. 51 releases in 47 weeks. 33,950 downloads. 576 tests. One maintainer. Two projects copied it whole and a third republished it on npm. That's what MIT is for.

npx -y @jtalk22/slack-mcp --setup · MIT · signed releases · github.com/jtalk22/slack-mcp-server

### LinkedIn

slack-mcp 5.3.0 is out. It gives an agent — Claude Code, Cursor, any MCP client — your Slack through the browser session you already have: unreads, threads, search, files, catch-up. No Slack app, no bot token, no admin approval.

It exists because Slack's AI search, recaps and Slackbot start on Business+, and a free or Pro workspace is offered a limited trial. This runs locally, on the model subscription you already pay for.

What 5.3 adds: you can name a channel the way people do, `#incidents`, or paste a message link. It reads files and canvases, and sends your credentials only to Slack. You can list the only channels the agent may write to. If you would rather Slack held the line, one link now makes a private, read-only Slack app of your own: it has no write scope, so Slack refuses a post whatever a model asks for. And if you already run a Slack MCP server, your existing token names work unchanged.

It is MIT, the releases are signed, and the limits are written down in SECURITY.md. One maintainer, 51 releases and more than 30,000 downloads since January, and I ran the new connection against my own workspace before it shipped.

npx -y @jtalk22/slack-mcp --setup
github.com/jtalk22/slack-mcp-server

### Reddit — r/ClaudeAI, then r/mcp, then r/selfhosted

**Title:** Slack MCP server that needs no Slack app — 5.3 takes #channel names and message links, reads files and canvases, and can run on a read-only Slack app that cannot post

**Body:** the Hacker News body, with the first line changed to "I built this because Slack's AI search needs a Business+ plan, and the Claude Code I already pay for can do the job."

### Listings, the same week

- **wong2/awesome-mcp-servers** lists one Slack server and not this one. The line for the pull request: `**[Slack (browser session)](https://github.com/jtalk22/slack-mcp-server)** - Slack through your own browser session: unreads, threads, search, files and catch-up, with no Slack app or admin approval. Author labels on every message, a read-only mode and a write allowlist.`
- **punkpeye/awesome-mcp-servers** already lists this repository. No pull request needed; the description there can be refreshed with the line above.
- **Docker MCP catalog** (`docker/mcp-registry`): its Slack entry is the archived reference server. Submit `ghcr.io/jtalk22/slack-mcp-server`.
- **Plugin directories**: submit the `slack-mcp` plugin to Anthropic's directory and to Cursor's marketplace.

### What to measure, against 29 November 2026

33 stars · 24 forks · 33,950 npm downloads since 3 January · a median day of 84 downloads in November · 176 unique cloners in 14 days · 54 public repositories that reference it.

---

## 5.1.0 — the splash, in posting order

Recheck live numbers before posting: `npm view @jtalk22/slack-mcp version` must say 5.1.0, and the weekly download badge is the figure to quote. Post in this order on the same morning, Tuesday to Thursday, 9–10 AM US Eastern: the GitHub release, then Hacker News, then X with the hero GIF, then LinkedIn. Reddit the next morning. The awesome-list pull request any day.

### Hacker News (Show HN)

**Title (78 characters):** Show HN: Slack MCP – an agent reads your Slack via your browser session, no app

**Body:**

I built this because Slack's own AI search needs a Business+ plan, and a free or Pro workspace gets none of it. It is an MCP server that gives Claude Code, Cursor or any stdio client your Slack (unreads, threads, search, catch-up) through the session you already have in Chrome, with no Slack app and no admin approval. It runs locally and talks to Slack and nowhere else.

5.1.0 is out today. What changed, measured on a real workspace:

- The catch-up could not see mentions or thread replies. It filtered on `unread_count_display` from `conversations.list`, which is zero the moment a channel has been opened. Before: 0 conversations reported while 10 mentions waited. It now also reads `client.counts`, the endpoint Slack's own web client uses for its sidebar badges. After: 7 conversations, 10 mentions.
- Every message now says who wrote it: you, a colleague, someone from another company over Slack Connect, or a bot. Building it found that Slack omits the team field for authors inside your own workspace, so a naive classifier calls half your colleagues unknown. A channel Slack reports as not shared cannot hold an outside author, so those are colleagues. On a 20-message channel, unknowns went from 11 to 0.
- `--read-only`: the four write tools are not registered, and refused if a client calls one anyway. The one guarantee that does not depend on the model behaving.
- `--doctor --security`: six checks of your own setup, each with the command that tightens it.
- Commitments, owner gaps and open questions from the catch-up, each row with the text that matched and a permalink. The rules are shallow and the output says so.
- A published prompt-injection corpus — bidi overrides, zero-width splits, tool-call mimicry, bot relays — so other MCP authors can test their servers.

Limits, stated plainly: `client.counts` is undocumented and can change without notice. An author label is advice to the model; the only guarantee that does not depend on the model is `--read-only`. The credential is your Chrome session, decrypted on your Mac with Chrome's Safe Storage key from your Keychain — the same read infostealers do, except you run it and nothing leaves the host. The source is plain JavaScript; audit it before handing it a session.

    npx -y @jtalk22/slack-mcp --setup

https://github.com/jtalk22/slack-mcp-server

**First comment, posted right after:** The thing I expect to be asked about: yes, this is session-cookie automation, and Enterprise Grid's anomaly detection can flag it. Requests are paced to stay under burst thresholds, and on Grid I say use the official Slack MCP instead. The README says so in the same words.

### X — a thread of six, the hero GIF on the first

1. It's Tuesday, 9:07 AM. A jammed printer. Nobody knows the PIN. The guy who did left five months ago. Your agent finds it in one Slack search — signed in as you, no Slack app, no admin queue. slack-mcp 5.1 is out. 🧵

2. The catch-up could not see mentions. It read conversations.list, which reports zero unread the moment a channel has been opened. Measured: 0 conversations while 10 mentions waited. 5.1 reads the endpoint Slack's own sidebar badges use. After: 7 conversations, 10 mentions.

3. Every message now says who wrote it: you, a colleague, someone from another company, or a bot. Slack Connect text and relay bots reach your model with the label on. Found on the way: Slack omits the team field for your own colleagues, so a naive classifier calls half of them unknown. 11 → 0.

4. --read-only. The write tools are never registered, and refused if called. The one guarantee that does not depend on the model behaving. --doctor --security runs six checks of your own setup, each with the command that tightens it.

5. Slack's own AI search is a Business+ feature, $1,800 a year for ten people. A free workspace gets none of it. This runs on the model subscription you already pay for, and installs no Slack app, so it uses none of a free plan's ten app slots.

6. npx -y @jtalk22/slack-mcp --setup · MIT · 20+ tools · signed releases · github.com/jtalk22/slack-mcp-server

### LinkedIn

slack-mcp 5.1.0 is out. It gives an AI agent — Claude Code, Cursor, any MCP client — your Slack through the browser session you already have: unreads, threads, search, catch-up. No Slack app, no bot token, no admin approval.

It exists because Slack's own AI search needs a Business+ plan, and a free or Pro workspace gets none of it. This runs locally, on the model subscription you already pay for.

What 5.1 fixes, measured on a real workspace: the catch-up could not see mentions or thread replies — 0 reported while 10 waited; now 7 conversations and 10 mentions. Every message now says who wrote it, so text from outside your workspace reaches the model labelled. A read-only mode removes the write tools entirely. A security doctor checks your own setup and prints the command that tightens each warning.

It is MIT, the releases are signed, and the limits are written down in SECURITY.md.

npx -y @jtalk22/slack-mcp --setup
github.com/jtalk22/slack-mcp-server

### Reddit — r/ClaudeAI, then r/mcp

**Title:** Slack MCP server that needs no Slack app — 5.1 adds mention-aware catch-up, author labels on every message, and a read-only mode

**Body:** the Hacker News body, with the first line changed to "I built this because Slack's own AI search needs a Business+ plan, and the Claude Code I already pay for can do the job."

### awesome-mcp-servers — the one line for the pull request

- [jtalk22/slack-mcp-server](https://github.com/jtalk22/slack-mcp-server) 📇 🍎 🏠 - Slack through your own browser session: unreads, threads, search, catch-up and guarded writes, with no Slack app or admin approval. Every message labelled by author; a read-only mode.

### The GitHub social card

`docs/images/social-preview-v4.png` is the hero's hook frame at GitHub's card size, 1280 × 640. Upload it once at Settings → General → Social preview; every link to the repository on X, LinkedIn, Slack and HN then shows it.

---

This is a copy bank, not canonical product documentation. Recheck live pricing, version, and download numbers immediately before publishing.

## The positioning in one sentence

Slack’s operating layer for AI agents: ask what happened, get the receipts, and close the approved loop—locally through the browser session you already have, or hosted on a schedule while your laptop is closed.

## The audience split

| Audience | Lead with | Do not lead with |
|---|---|---|
| Developers blocked by app governance | One command, no Slack app/admin queue, real local tool surface | Hosted pricing |
| Security-conscious self-hosters | Local credentials, Keychain-only mode, readable implementation, provenance | “AI brain” language |
| Engineering and operations leads | Incident reconstruction, unread triage, owners, risks, decisions, approved actions | Protocol transport |
| Support, product, and executive teams | Typed workflows, indexing, schedules, shared profiles, continuity | A fixed tool count |
| Business buyers | Slack as operating memory; scheduled briefs; unattended workflows | `stdio` |

`20 tools` is the current inventory, not the category. Say **“20 tools today”** when the count matters. The durable promise is that Slack becomes usable operating context and approved action for an agent.

---

## Show HN

**Title:** Show HN: Give a local AI agent your Slack context without registering an app

**Body:**

It’s Tuesday, 9:07 AM. You ask: “What blew up overnight?”

The useful answer is not a generic summary. It is: the P1 started at 02:14, Kai owned it, it resolved at 03:47, step 4 in the runbook is still wrong, and your CTO is also waiting for the printer PIN someone buried in `#facilities` five months ago.

I built an open-source Slack MCP server for that workflow:

```bash
npx -y @jtalk22/slack-mcp --setup
```

The local path uses the Slack identity Chrome already has, so there is no Slack app to register, no OAuth scope review, and no admin queue. It ships 20 tools today: DMs, channels, unread inventory, search, full histories and threads, users, rich message fields, exports, replies, reactions, read-state changes, and typed workflow profiles.

The part I spent most of the time on is underneath the demo:

- newest-token extraction from Chrome LevelDB;
- cookie SQLite snapshots with WAL sidecars;
- Chrome Safe Storage through macOS Keychain;
- PBKDF2 + AES-128-CBC decryption locally;
- Keychain-only storage, atomic writes, and cross-process locks;
- token health, automatic refresh, structured failure codes, and isolated workspace profiles;
- destructive MCP annotations on every workspace write path;
- npm provenance so the published package traces to the repository commit and CI run.

The honest trade-off: browser-session credentials rotate. Local is best when a person is driving the workflow and wants control now. The optional hosted path runs the same profiles on a schedule and adds hosted briefs, shared profiles, and signed delivery for work that must run unattended. It connects with a Slack session too, so it does not end rotation. The open-source package is complete; hosted sells continuity and intelligence, not ordinary Slack access.

The proof reel is intentionally less corporate than that paragraph: a database outage, a runbook with a creative relationship to truth, and a five-month printer mystery—all through the shipped tool names.

GitHub: https://github.com/jtalk22/slack-mcp-server

npm: https://www.npmjs.com/package/@jtalk22/slack-mcp

42-second proof: https://jtalk22.github.io/slack-mcp-server/public/demo-video.html

---

## r/selfhosted

**Title:** Slack for local AI agents — no app registration, Keychain-only storage, 20 tools today

**Body:**

I built a local-first MCP server that turns the Slack session already in Chrome into agent-readable context and approved actions.

```bash
npx -y @jtalk22/slack-mcp --setup
```

No Slack app registration or admin approval on the local path. The server can search messages, read DMs/channels/full threads, inventory unreads, recover rich attachment-only alerts, export histories, look up users, reply, react, mark handled conversations read, and save typed workflow profiles.

Credential handling is local and auditable: Chrome LevelDB + cookie SQLite/WAL → macOS Keychain → PBKDF2/AES decryption. Storage can be Keychain-only, file-only, or automatic. Writes are atomic, shared state is process-locked, refresh is mutexed, and extraction failures identify the actual failed stage.

The browser-session trade-off is real: Slack rotates those credentials. The server monitors health and refreshes automatically on macOS, but a long-running unattended workflow is better served by the optional hosted permanent-OAuth path. Local stays MIT-licensed and complete.

Works with Claude Code/Desktop, Cursor, Copilot, Windsurf, Gemini CLI, Codex CLI, and other stdio MCP clients. Also ships Docker and self-hosted HTTP modes.

GitHub: https://github.com/jtalk22/slack-mcp-server

Setup: https://github.com/jtalk22/slack-mcp-server/blob/main/docs/SETUP.md

---

## Business / LinkedIn founder post

Most companies do not need another Slack bot. They need Slack to stop being an interruption stream and start behaving like operating memory.

That means an agent should be able to answer:

- What actually happened overnight?
- Who owns the open risk?
- What did we decide, and where is the receipt?
- Which support threads are unowned?
- What changed in the launch channels?
- Which approved loop can I close now?

Slack MCP now handles that as a real operating layer. The free open-source path gives a developer or solo operator control immediately through the Slack session already in Chrome—no app-registration project and no admin queue. The hosted path exists for the business case: scheduled incident/support/exec briefs, shared workflow profiles, and continuity across workspaces.

The current local surface is 20 tools. The count will change. The job does not: turn Slack into context, decisions, and approved action without making someone live in Slack.

The new 42-second cut starts where work actually starts: Tuesday, 9:07 AM, a database outage, a lying runbook, and a printer PIN that has been waiting in `#facilities` for five months.

Watch: https://jtalk22.github.io/slack-mcp-server/public/demo-video.html

GitHub: https://github.com/jtalk22/slack-mcp-server

Hosted: https://mcp.revasserlabs.com

---

## Short post / X / Bluesky

It’s Tuesday, 9:07 AM.

A database fell over. The runbook lied. The printer PIN has been sitting in `#facilities` for five months.

Slack MCP turns that mess into a brief with receipts, then closes only the loops you approve.

Local: no Slack app/admin queue.

Hosted: the same brief, on a schedule, with your laptop closed.

20 tools today. One command.

`npx -y @jtalk22/slack-mcp --setup`

https://github.com/jtalk22/slack-mcp-server

---

## Dated traction option

Use this only in a founder-progress post, not as evergreen hero copy:

> As of November 29, 2026: 33,950 npm downloads since January 3, across 50 published versions. A typical day now brings 84 downloads, against 22 in January. GitHub’s private traffic view shows 987 clones from 176 unique cloners in the last 14 days, and the repository has 24 forks.

Why: npm downloads are publicly queryable and belong in the dynamic README/site proof. GitHub clone traffic is strong founder evidence but private, volatile, and not independently reproducible by a reader.

The public npm API passed 30,000 in November 2026, so “30,000+ downloads” is accurate from November 29, 2026. Do not round up to the next ten thousand until the API shows it. The typical-day figures are the median of npm’s daily counts for the month, which a single busy day does not move.

---

## Messaging guardrails

**Say:**

- “Slack’s operating layer for AI agents.”
- “Ask what happened. Get receipts. Close the loop.”
- “No Slack app or admin queue on the local path.”
- “The current local surface ships 20 tools today.”
- “Local gives control now; hosted gives unattended continuity.”
- “Hosted adds the schedule: saved profiles run daily or weekly, a hosted model writes the brief, and it is delivered to Slack or a signed webhook.”
- “Session credentials carry the same effective access as the signed-in browser user.”
- “Check your workspace acceptable-use policy.”

**Do not say:**

- A download figure above what the public npm API shows. “30,000+” is true as of November 29, 2026.
- Any claim that the local path is unseen by a workspace or leaves no record. It calls Slack as the
  signed-in user with that user’s own session, so a workspace sees the same API activity it would see
  from any client signed in as that person. `check-public-language.sh` blocks the three usual phrasings
  by pattern, which is why they are described here rather than quoted.
- **“Stealth” is allowed and is the right word** for what is true: no app to install, no bot identity,
  nothing in the workspace app directory, no admin queue. Say that; never say unseen.
- “Steals,” “captures,” “hack,” or “exploit.”
- “Unlimited” without the live fair-use qualifier.
- “Hosted fixes token refresh,” or any claim that hosted ends session rotation. The hosted status endpoint reported its Slack OAuth as not configured on November 29, 2026: it connects with a Slack session, which Slack can still rotate. `lib/hosted-pitch.js` holds the rule and CI enforces it.
- “Any MCP client” in a business headline. Name the job first; keep `stdio` in the compatibility proof.

**Voice:**

Technically exact, dryly human, founder-built. One nerd joke is memorable. Five become copywriting.
