<div align="center">

<br>

<img src="docs/assets/icon.svg" width="84" alt="Slack MCP channel mark">

<h1>Slack MCP Server</h1>

<h3>Catch up on Slack without reading it.</h3>

<p>
  <strong>25 local MCP tools</strong> for unreads, threads, workspace search, canvases, files, and replies.<br>
  Connects through your signed-in Slack Desktop or Chrome session, or a scoped Slack app.
</p>

<p>
  <a href="https://www.npmjs.com/package/@jtalk22/slack-mcp"><img src="https://img.shields.io/npm/v/@jtalk22/slack-mcp?style=flat-square&logo=npm&logoColor=white&label=npm&labelColor=1D1C1D&color=4A154B" alt="npm version"></a>&nbsp;<a href="https://npm-stat.com/charts.html?package=%40jtalk22%2Fslack-mcp"><img src="https://img.shields.io/npm/dt/%40jtalk22%2Fslack-mcp?style=flat-square&logo=npm&logoColor=white&label=downloads&labelColor=1D1C1D&color=4A154B" alt="total downloads"></a>&nbsp;<a href="https://www.npmjs.com/package/@jtalk22/slack-mcp"><img src="https://img.shields.io/npm/dw/%40jtalk22%2Fslack-mcp?style=flat-square&label=weekly&labelColor=1D1C1D&color=4A154B" alt="weekly downloads"></a>&nbsp;<a href="https://github.com/jtalk22/slack-mcp-server/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/jtalk22/slack-mcp-server/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=810%2B%20tests&labelColor=1D1C1D&color=15803D" alt="CI tests"></a>&nbsp;<a href="#provenance-dont-take-my-word-for-it"><img src="https://img.shields.io/badge/provenance-signed-4A154B?style=flat-square&labelColor=1D1C1D" alt="npm provenance signed"></a>&nbsp;<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4A154B?style=flat-square&labelColor=1D1C1D" alt="License: MIT"></a>
</p>

<p>
  <a href="#quick-start"><strong>Quick&nbsp;Start&nbsp;↓</strong></a> &nbsp;·&nbsp;
  <a href="#hosted-cloud-vs-local-cli"><strong>Hosted&nbsp;Cloud&nbsp;↗</strong></a> &nbsp;·&nbsp;
  <a href="#25-tools">25&nbsp;Tools</a> &nbsp;·&nbsp;
  <a href="#what-to-ask">Prompts</a> &nbsp;·&nbsp;
  <a href="#security-and-limits">Security</a> &nbsp;·&nbsp;
  <a href="https://jtalk22.github.io/slack-mcp-server/public/demo-video.html">▶&nbsp;3-min&nbsp;Demo</a> &nbsp;·&nbsp;
  <a href="docs/API.md">API&nbsp;Docs</a>
</p>

<br>

<p>
  <a href="https://jtalk22.github.io/slack-mcp-server/public/demo-video.html">
    <img src="docs/images/hero-v2.gif" width="760" alt="Animated demo of Slack MCP Server running slack_search_messages across months of channel history to pull an unanswered answer in one query.">
  </a>
</p>

</div>

<br>

| Why teams use it | How it works |
| :--- | :--- |
| **No app approval queue** | Reuses your local **Slack Desktop** or **Chrome** browser session on macOS and Windows — works on Slack Free without taking an app slot. |
| **Or bring a scoped Slack app** | Prefer OAuth user scopes enforced by Slack (`xoxp-` or rotating `xoxe.xoxp-`)? One command generates the manifest and stores the token. |
| **Every MCP client & runtime** | Works over `stdio`, Docker (`ghcr.io`), or stateless Streamable HTTP in **Cursor**, **Claude Code**, **VS Code**, **Windsurf**, **Codex CLI**, and **Gemini CLI**. |
| **Built for untrusted channels** | `--read-only` strips all 7 write tools, `--draft-writes` stages verified outbound drafts (`0` live posts), every message carries an origin stamp (`self`, `internal`, `external`, `bot`), and narrow profiles cut token overhead by up to **71%**. |

---

<a id="hosted-cloud-vs-local-cli"></a>

## Free Local CLI → Keep the Thread Cloud (2-Rung Step-Up Ladder)

Two complete rungs — **never a crippled local CLI, never redundant cloud plumbing**. Start free on your machine for interactive work; step up in one command when continuity, memory, and write governance must keep running while your laptop is closed:

| | **Rung 1 · Start Free Locally (`npx -y @jtalk22/slack-mcp`)** | **Rung 2 · Step Up to Keep the Thread Cloud ([mcp.revasserlabs.com](https://mcp.revasserlabs.com/?utm_source=readme_bridge&utm_medium=github))** |
| :--- | :--- | :--- |
| **When it runs** | Interactive on-demand reads, search, threads & local `slack_catch_me_up` **while your laptop & MCP client are open** | **24/7 on Cloudflare's edge** — autonomous **8:00 AM "what slipped since yesterday" push digests** & unanswered-thread SLA alerts while offline |
| **Slack auth & workspaces** | Local **Slack Desktop / Chrome** session (`0` app queue, 1 workspace/process) or your own `xoxp-` app | **1-click cookie-free Slack OAuth** across **3–10 workspaces** + **isolated multi-operator team queues** (`0` shared-token DM leaks) |
| **Memory & cross-tool drift** | Stateless pull within Slack's history window (25 local tools: 15 read-only · 7 write-path · 3 local workflows) | **24/7 Slack Events API → 365-day D1 FTS5 commitment & decision ledger** (surviving Slack Free's 90-day wipe) + **24/7 read-only `Slack × Asana / Linear / GitHub` drift** |
| **Write governance** | `--read-only`, `SLACK_MCP_WRITE_CHANNELS`, strict provenance & local **`--draft-writes`** preview receipts (`0` live posts) | **Live Slack Block Kit `[Approve & Post]` human write gates** (`X-Slack-Signature`-verified out-of-band DM cards) + **P-256 signed audit ledger** |
| **Pricing & free taste** | **$0 forever (MIT)** | **5 free 8am push briefs + 7-day rolling ledger** (no card) → **$19/mo** Individual (3 workspaces) · **$49/mo** Small Team (5 seats, 5 workspaces) · **$149/mo** Safeguard · **[Start in 1 click →](https://mcp.revasserlabs.com/setup?from=cli&utm_source=readme_bridge&utm_medium=github)** |

> **Already saved local profiles? Carry them to Keep the Thread Cloud in 1 command** *(transmits only profile name, channel IDs, and cadence — never tokens or cookies)*:
> ```sh
> npx -y @jtalk22/slack-mcp --cloud
> ```
> Or connect Remote MCP OAuth 2.1 directly (`https://mcp.revasserlabs.com/oauth/mcp`) &nbsp;·&nbsp; **[1-click Slack setup](https://mcp.revasserlabs.com/setup?from=cli&utm_source=readme_cta&utm_medium=github)** &nbsp;·&nbsp; **[Compare plans](https://mcp.revasserlabs.com/pricing?from=cli&utm_source=readme_cta&utm_medium=github)**

---

## Quick start

Requires **Node.js 20+** (Node 22/24 recommended). Follow your workspace’s acceptable-use policy; on Enterprise Grid, consider [Slack’s official MCP server](https://docs.slack.dev/ai/slack-mcp-server/).

### 1. Connect to Slack once

Extract your signed-in Slack Desktop or Chrome session locally (macOS & Windows):

```sh
npx -y @jtalk22/slack-mcp --setup
```

Prefer OAuth user scopes enforced by Slack? Run `npx -y @jtalk22/slack-mcp --setup app` *(may require workspace app approval)*.

### 2. Add to your MCP client

<p>
  <a href="https://cursor.com/en/install-mcp?name=slack&config=eyJjb21tYW5kIjoibnB4IC15IEBqdGFsazIyL3NsYWNrLW1jcCJ9"><img src="https://img.shields.io/badge/Install_in-Cursor-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in Cursor"></a>&nbsp;
  <a href="https://insiders.vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522slack%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540jtalk22%252Fslack-mcp%2522%255D%257D"><img src="https://img.shields.io/badge/Install_in-VS_Code-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in VS Code"></a>&nbsp;
  <a href="https://insiders.vscode.dev/redirect?url=vscode-insiders%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522slack%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540jtalk22%252Fslack-mcp%2522%255D%257D"><img src="https://img.shields.io/badge/Install_in-VS_Code_Insiders-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in VS Code Insiders"></a>
</p>

**Standard `mcpServers` JSON** — Cursor, Claude Desktop, Windsurf, Cline, or Gemini CLI *(VS Code `.vscode/mcp.json` uses `"servers"`; append `"--read-only"` or `"--tools=essentials"` to `args` as needed)*:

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

<details>
<summary><strong>CLI one-liners &amp; containers — Claude Code · Codex CLI · Gemini CLI · Docker</strong></summary>

<br>

*(Append `--read-only` to disable write tools, or `--tools essentials` for a 6-tool context budget.)*

**Claude Code**

```sh
claude mcp add slack -- npx -y @jtalk22/slack-mcp
```

**Codex CLI**

```sh
codex mcp add slack -- npx -y @jtalk22/slack-mcp
```

**Gemini CLI**

```sh
gemini mcp add -s user slack npx -- -y @jtalk22/slack-mcp
```

**Docker & registries**

[![Docker image](https://img.shields.io/badge/ghcr.io-published-4A154B?style=flat-square&logo=docker&logoColor=white&labelColor=1D1C1D)](https://github.com/jtalk22/slack-mcp-server/pkgs/container/slack-mcp-server)&nbsp;[![MCP Registry](https://img.shields.io/badge/MCP_Registry-listed-4A154B?style=flat-square&labelColor=1D1C1D)](https://registry.modelcontextprotocol.io/v0/servers/io.github.jtalk22%2Fslack-mcp-server/versions/latest)&nbsp;[![Glama](https://glama.ai/mcp/servers/jtalk22/slack-mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/jtalk22/slack-mcp-server)

[All client configs](docs/SETUP.md) · [Docker & Streamable HTTP](docs/DEPLOYMENT-MODES.md) · [OS & token matrix](docs/COMPATIBILITY.md) · [Migration](docs/MIGRATING.md)

</details>

### 3. Verify

Run `npx -y @jtalk22/slack-mcp --doctor` in your terminal, or ask your agent to call `slack_health_check`.

---

## 25 tools

<p align="center">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/images/diagram-tool-keys-mobile.svg">
    <img src="docs/images/diagram-tool-keys.svg" width="900" alt="System flow from Slack Workspace (Slack Desktop / Chrome Session or Scoped OAuth App) through @jtalk22/slack-mcp (25 Tools: 15 Read Tools, 7 Write Tools gated by --read-only and strict provenance, and 3 Workflow Tools) to Your MCP Client (Cursor, Claude, VS Code, Codex, Gemini).">
  </picture>
</p>

<details>
<summary><strong>Browse all 25 tools by category</strong> &nbsp;·&nbsp; 15 read-only · 7 write-path · 3 local workflows</summary>

<br>

| Category | Count | Capabilities |
| :--- | :---: | :--- |
| **Conversations & Search** | 6 | List channels/DMs, scan unreads & `@mentions`, read history, search workspace messages, expand threads, export full conversations |
| **People** | 3 | Inspect user profiles, search by name or handle, page the workspace directory |
| **Files & Canvases** | 2 | Read shared files/snippets and open Slack Canvases |
| **Health & Audit** | 4 | Verify workspace identity, check token health, refresh sessions, audit session read/write counts |
| **Guarded Writes** | 7 | Send or reply in threads, edit or delete your own messages, upload local files (up to 20 MB), add/remove reactions, mark read |
| **Workflows** | 3 | Save named channel/person profiles, list saved profiles, run cited catch-up briefs |

Paged reads — conversation lists, directory lookups, channel history, message search, and thread replies — return `next_cursor` to resume via `cursor`. Full exports (`slack_get_full_conversation`) add `truncated` + `next_cursor` when older history remains and flag `incomplete` if any thread could not be expanded.

Full schemas and return payloads → [**API Reference (`docs/API.md`)**](docs/API.md)

</details>

---

## What to ask

- **Morning triage** — *“Check my unreads and `@mentions` since yesterday. Group them into needs-my-reply vs. FYI, and link each thread.”*
- **Decision archaeology** — *“Search Slack for why we moved off Redis pub/sub last quarter and pull the thread where the tradeoff was settled.”*
- **Code ↔ incident correlation** — *“Read the latest `#incidents` thread on checkout timeouts and check whether it matches the retry budget in `src/payments.ts`.”*
- **Support queue** — *“Find questions in `#support` from the past 48 hours with zero replies, oldest first, with direct links.”*
- **Shift handoff** — *“Summarize unresolved issues in `#oncall` from the last 12 hours: what’s still broken, who owns it, and what’s unowned.”*

For recurring checks, save your priority channels, teammates, and time window as a reusable local [workflow profile](docs/USE_CASE_RECIPES.md) for cited briefs on demand — or use [scheduled delivery](https://mcp.revasserlabs.com/pricing?utm_source=readme&utm_medium=github) when your laptop is closed.

---

### Context budget & tool profiles

Every enabled tool sends its JSON schema to the model on each turn. Pass `--tools essentials` (6 core tools, **71% fewer schema tokens**) or `--tools read` (15 read-only tools, **46% fewer**) to keep context lean.

<p align="center">
  <img src="docs/images/diagram-schema-budget.svg" width="900" alt="Estimated schema tokens per turn by profile: essentials 6 tools at about 2,049 tokens or 29 percent, read 15 tools at about 3,742 or 54 percent, all 25 tools at about 6,986 or 100 percent">
</p>

---

## Security and limits

- **What can it access?** Only what your Slack account can already see. A private `xoxp-` app narrows access further to explicit OAuth scopes and checks unreads for at most 40 conversations by default (configurable up to 100). On Slack Free, the browser session uses zero app slots and respects your workspace history window.
- **Can it post as me?** By default, yes, where Slack permits. Passing `--read-only` disables and unregisters all 7 write-path tools (including reactions and marking channels read); passing `--draft-writes` (or `draft_only: true` on `slack_send_message`) previews and stages a verified outbound receipt (`writes_performed: 0, draft_staged: true`) without posting live to Slack. Call `slack_session_report` at any time to inspect read, write, and staged-draft counts.
- **How does it handle prompt injection in channels?** Everything runs locally, and returned Slack text enters your AI client’s context window — including messages from external Slack Connect guests and bots. Every message is stamped with an author trust tier (`self`, `internal`, `external`, `bot`), and strict provenance mode holds outbound writes after untrusted text is read.

<p align="center">
  <img src="docs/images/diagram-trust-boundary.svg" width="900" alt="Four authors — you, a colleague, a Slack Connect participant and a relay app — each cross the server’s trust boundary on their own track and are stamped self, internal, external or bot. All four land in one model context beside your own instructions. On the way back out, strict mode holds a send and read-only never registers the write tool.">
</p>

<a id="token-expired--oauth-lifeboat"></a><a name="token-expired--oauth-lifeboat"></a>

- **Session expired or rotated?** Slack rotates browser and desktop session tokens (`xoxc-` / `xoxd-`) periodically. Re-extract fresh credentials with `npx -y @jtalk22/slack-mcp --setup`, call `slack_refresh_tokens` on macOS or Windows, switch to a local `xoxp-` app token via `npx -y @jtalk22/slack-mcp --setup app`, or connect once through 1-click Slack OAuth on [Hosted Cloud](https://mcp.revasserlabs.com/setup?utm_source=readme_lifeboat&utm_medium=github) (free tier available, no credit card).

<a id="provenance-dont-take-my-word-for-it"></a><a name="provenance-dont-take-my-word-for-it"></a>

- **Signed supply-chain provenance** — Every npm release and multi-arch `ghcr.io` container is built on GitHub Actions via OIDC with Sigstore provenance attestations. Verify locally with `npm audit signatures`.

---

## Architecture & documentation

- **How it works** · [Two ways into Slack](docs/ARCHITECTURE.md#two-ways-into-slack) · [Local and hosted](docs/DEPLOYMENT-MODES.md#mode-matrix) · Supports [MCP 2026-07-28 and all 2025 revisions](test/mcp-era.test.js)
- **Guides** · [Setup](docs/SETUP.md) · [Workflow recipes](docs/USE_CASE_RECIPES.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Compatibility](docs/COMPATIBILITY.md)
- **Reference** · [API schemas](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Security policy](.github/SECURITY.md) · [Changelog](CHANGELOG.md)
- **Project** · [Roadmap](docs/ROADMAP.md) · [Contributing](.github/CONTRIBUTING.md) · [MIT License](LICENSE) · [Open an issue](https://github.com/jtalk22/slack-mcp-server/issues/new/choose)

<br>

<p align="center">
  <sub>Not affiliated with Slack Technologies, LLC &nbsp;·&nbsp; <a href="https://github.com/jtalk22/slack-mcp-server">Star on GitHub ★</a></sub>
</p>
