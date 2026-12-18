<div align="center">

[![npm version](https://img.shields.io/npm/v/@jtalk22/slack-mcp?style=flat-square&logo=npm&logoColor=white&label=npm&labelColor=1D1C1D&color=4A154B)](https://www.npmjs.com/package/@jtalk22/slack-mcp)&nbsp;[![total downloads](https://img.shields.io/npm/dt/%40jtalk22%2Fslack-mcp?style=flat-square&logo=npm&logoColor=white&label=total%20downloads&labelColor=1D1C1D&color=4A154B)](https://npm-stat.com/charts.html?package=%40jtalk22%2Fslack-mcp)&nbsp;[![weekly downloads](https://img.shields.io/npm/dw/%40jtalk22%2Fslack-mcp?style=flat-square&label=weekly&labelColor=1D1C1D&color=4A154B)](https://www.npmjs.com/package/@jtalk22/slack-mcp)&nbsp;[![Node](https://img.shields.io/node/v/%40jtalk22%2Fslack-mcp?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=1D1C1D&color=4A154B)](https://nodejs.org)&nbsp;[![License: MIT](https://img.shields.io/badge/license-MIT-4A154B?style=flat-square&labelColor=1D1C1D)](LICENSE)

<img src="docs/assets/icon.svg" width="88" alt="Slack MCP channel mark">

<h1>Slack MCP Server</h1>

<h3>Catch up on Slack without reading it.</h3>

<p>Ask your agent what changed, who needs a reply, and where to find the thread.<br>Runs locally. Works on Slack’s free plan.</p>

<p><a href="https://jtalk22.github.io/slack-mcp-server/public/demo-video.html"><img src="docs/images/hero-v2.gif" width="720" alt="On purple: It’s Tuesday, 9:07 AM. A jammed printer, nobody knows the PIN, and the guy who did left five months ago. The workspace slides in beside it: two people asked the same question and got zero replies. You type: after the weekend I had, and now the bloody printer is acting up, find the admin PIN. One search, slack_search_messages, scrolls five months back and lights up Dave’s post in #facilities from 12 October, zero reactions. The agent answers: found it, 4729. Five months, three people, one printer. Tape it to the printer."></a></p>

</div>

<p align="center"><a href="#quick-start"><strong>Quick start ↓</strong></a> · <a href="https://jtalk22.github.io/slack-mcp-server/public/demo-video.html">▶ 3-min demo</a> · <a href="https://jtalk22.github.io/slack-mcp-server/public/demo-slack-mcp.html">Walkthrough</a></p>

> “I’ve been out since Friday. **What’s still waiting on me?**”
>
> **Example reply** · Maya needs your sign-off in `#launch` by noon. The printer’s fixed.

<p align="center"><a href="https://github.com/jtalk22/slack-mcp-server/releases"><img alt="More than 55 releases in 11 months" src="https://img.shields.io/badge/55%2B-releases_in_11_months-4A154B?style=for-the-badge&amp;labelColor=1D1C1D" width="201"/></a> <a href="https://www.npmjs.com/package/@jtalk22/slack-mcp"><img alt="More than 46,000 total downloads" src="https://img.shields.io/badge/46%2C000%2B-total_downloads-4A154B?style=for-the-badge&amp;labelColor=1D1C1D" width="194"/></a> <a href="https://github.com/jtalk22/slack-mcp-server/actions/workflows/ci.yml"><img alt="More than 810 tests on every change" src="https://img.shields.io/badge/810%2B-tests_on_every_change-4A154B?style=for-the-badge&amp;labelColor=1D1C1D" width="210"/></a></p>

## Quick start

Use **Node.js 20+** and follow your workspace’s policy. On Enterprise Grid, use [Slack’s official MCP server](https://docs.slack.dev/ai/slack-mcp-server/).

The default connection uses your browser session and can act as you. For a first run, try **Claude Code with a read-only Slack app**. Your workspace may require app approval.

```sh
npx -y @jtalk22/slack-mcp --setup app
claude mcp add slack -- npx -y @jtalk22/slack-mcp --read-only
```

Restart Claude Code and ask it to run `slack_health_check`. If it names your workspace, you’re ready to ask what you missed.

**Cursor and VS Code** · These buttons use the default settings. [Read-only setup](docs/SETUP.md)

<p align="center"><a href="https://cursor.com/en/install-mcp?name=slack&config=eyJjb21tYW5kIjoibnB4IC15IEBqdGFsazIyL3NsYWNrLW1jcCJ9"><img src="https://img.shields.io/badge/Install_in-Cursor-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in Cursor"></a> <a href="https://insiders.vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522slack%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540jtalk22%252Fslack-mcp%2522%255D%257D"><img src="https://img.shields.io/badge/Install_in-VS_Code-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in VS Code"></a> <a href="https://insiders.vscode.dev/redirect?url=vscode-insiders%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522slack%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540jtalk22%252Fslack-mcp%2522%255D%257D"><img src="https://img.shields.io/badge/Install_in-VS_Code_Insiders-4A154B?style=for-the-badge&labelColor=1D1C1D" alt="Install in VS Code Insiders"></a></p>

<details>
<summary><strong>Other clients and packages</strong></summary>

<p align="center"><kbd>Claude Code</kbd> <kbd>Claude Desktop</kbd> <kbd>Cursor</kbd> <kbd>Copilot</kbd> <kbd>Windsurf</kbd> <kbd>Gemini CLI</kbd> <kbd>Codex CLI</kbd> <kbd>any stdio MCP client</kbd></p>

<div align="center">

[![Docker image](https://img.shields.io/badge/ghcr.io-published-4A154B?style=flat-square&logo=docker&logoColor=white&labelColor=1D1C1D)](https://github.com/jtalk22/slack-mcp-server/pkgs/container/slack-mcp-server)&nbsp;[![MCP Registry](https://img.shields.io/badge/MCP_Registry-listed-4A154B?style=flat-square&labelColor=1D1C1D)](https://registry.modelcontextprotocol.io/v0/servers/io.github.jtalk22%2Fslack-mcp-server/versions/latest)&nbsp;[![Glama](https://glama.ai/mcp/servers/jtalk22/slack-mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/jtalk22/slack-mcp-server)

</div>

[Client setup](docs/SETUP.md) · [Docker and HTTP](docs/DEPLOYMENT-MODES.md) · [Compatibility](docs/COMPATIBILITY.md) · [Migration](docs/MIGRATING.md)

**How it works** · [Two ways into Slack](docs/ARCHITECTURE.md#two-ways-into-slack) · [Local and hosted](docs/DEPLOYMENT-MODES.md#mode-matrix)

The server supports [MCP 2026-07-28 and all 2025 revisions](test/mcp-era.test.js).

</details>

## 25 tools

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/diagram-tool-keys-mobile.svg">
  <img src="docs/images/diagram-tool-keys.svg" width="900" alt="One key per tool. 15 read tools search conversations, files, and canvases. 7 write tools let you reply, react, edit, or share files. 3 workflow tools save, list, and run briefs.">
</picture>

**Example prompts**

- **Before stand-up** — “We agreed to ship on Friday. Which Friday? Link me to the decision.”
- **Support queue** — “Which questions in #support have gone a day without a reply? Oldest first.”
- **At handoff** — “What’s still broken in #oncall? Who’s on it, and what needs an owner?”

Ask the same thing every morning? Save your channels, people, and time window as a [workflow](docs/USE_CASE_RECIPES.md). Your agent can cite the original threads in each brief. [Scheduled delivery](https://mcp.revasserlabs.com/pricing?utm_source=readme&utm_medium=github) works with your laptop closed.

<details>
<summary><strong>See all 25 tools by job</strong></summary>

15 read-only tools · 7 write-path tools · 3 local workflows

| Job | What the tools do |
|---|---|
| Conversations · 6 | List conversations, find unreads, read history, search messages, open a thread, export a conversation with replies |
| People · 3 | Look up a person, search by name, browse the directory |
| Files · 2 | Read a file or open a canvas |
| Checks · 4 | Check workspace identity, inspect connection status, refresh access, review session activity |
| Writes · 7 | Send, edit or delete your own message, upload a file, add or remove a reaction, mark a conversation read |
| Workflows · 3 | Save a profile, list profiles, run a catch-up |

Paged reads — conversation lists, directory reads, history, message search, and threads — return `next_cursor` to resume via `cursor`, while full exports add `truncated` (with `next_cursor` when older history remains) and mark `incomplete` when any thread could not be expanded.

[Tool names, inputs, and responses](docs/API.md)

</details>

### Tool profiles

Your agent receives a description of each tool on every turn. A smaller profile saves context without changing permissions.

<img src="docs/images/diagram-schema-budget.svg" width="900" alt="Estimated schema tokens per turn by profile: essentials 6 tools at about 1,925 tokens or 28 percent, read 15 tools at about 3,742 or 55 percent, all 25 tools at about 6,862 or 100 percent">

## Access and limits

**What can it see?** Your Slack access sets the limit. A private app can narrow it further and counts unreads for at most 40 conversations by default. On Slack Free, the browser option uses no app slot. It can’t recover messages outside your history window.

**Can it post as me?** Yes, by default, where Slack permits it. The `--read-only` flag blocks all seven write tools, including reactions and marking messages read. Ask for `slack_session_report` to see counts of reads and attempted writes.

**Where do messages go?** The server runs locally. Messages it returns enter your AI client’s context, including text from guests and bots. Author labels help your agent tell who wrote what. They can’t guarantee it will ignore instructions in a message.

<p align="center">
  <img src="docs/images/diagram-trust-boundary.svg" width="900" alt="Four authors — you, a colleague, a Slack Connect participant and a relay app — each cross the server’s trust boundary on their own track and are stamped self, internal, external or bot. All four land in one model context beside your own instructions. On the way back out, strict mode holds a send and read-only never registers the write tool.">
</p>

<a name="provenance-dont-take-my-word-for-it"></a>

[![CI](https://img.shields.io/github/actions/workflow/status/jtalk22/slack-mcp-server/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=CI&labelColor=1D1C1D)](https://github.com/jtalk22/slack-mcp-server/actions/workflows/ci.yml)&nbsp;[![npm provenance signed](https://img.shields.io/badge/provenance-signed-4A154B?style=flat-square&labelColor=1D1C1D)](#provenance-dont-take-my-word-for-it) &nbsp; [Changelog](CHANGELOG.md)

## Documentation

<a name="token-expired--oauth-lifeboat"></a>

**Guides** · [Setup](docs/SETUP.md) · [Recipes](docs/USE_CASE_RECIPES.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

**Reference** · [API](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](.github/SECURITY.md)

**Project** · [Roadmap](docs/ROADMAP.md) · [Contribute](.github/CONTRIBUTING.md) · [MIT license](LICENSE)

**Feedback** · Missing a platform, client, or edge case? [Open an issue](https://github.com/jtalk22/slack-mcp-server/issues/new/choose)

<sub>Not affiliated with Slack · <a href="https://github.com/jtalk22/slack-mcp-server">Star on GitHub</a></sub>
