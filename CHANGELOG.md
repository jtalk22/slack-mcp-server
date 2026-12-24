# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Corrections to this record

Notes below this heading are dated corrections to the entries above it.
Historical lines are never rewritten, so a reader who acted on a claim once can
still find the claim they acted on. Each note says what the entry asserted, what
is true instead, and what the evidence is.

### 2026-10-07 — gaps in the release record

Checked against `git for-each-ref refs/tags`, `git log`, the npm registry's
publish times, and the MCP Registry, all read on 2026-10-07. Nothing below is
fixed by rewriting an entry; the two items that are safely derivable are fixed
in the same change as this note, and the rest are recorded for a decision.

**Five entries are dated 2025 and the work is in 2026.** `## [1.0.0]`,
`## [1.0.5]`, `## [1.0.6]`, `## [1.1.0]` and `## [1.1.1]` carry 2025 dates.
Every other entry in the file carries 2026 and matches its tag. The repository
contains no commit dated earlier than 2026-01-03 17:23:26 +0000, which is the
initial commit, subject "Initial release: Slack MCP Server v1.0.0";
`git log --all --until=2025-12-31` returns nothing. Tag `v1.0.0` was created
2026-01-03. The npm registry, an independent record, gives 1.0.0 as published
2026-01-03T20:26:39Z, 1.0.6 as 2026-01-08T12:38:38Z, 1.1.0 as
2026-01-08T13:01:11Z and 1.1.1 as 2026-01-08T13:04:05Z.

For 1.0.6, 1.1.0 and 1.1.1 the month and day already match the publish record
exactly and only the year is wrong, so those three are year typos with
independent proof. 1.0.0 differs in both year and day: the entry says 01-06
where the tag and the publish both say 01-03. 1.1.1 is also dated before
`## [1.1.2] - 2026-01-08` while both were published within three minutes of
each other on the same day, so as written the file claims a year passed between
them. 1.0.5 was never tagged and never published — npm goes 1.0.4 to 1.0.6 —
so there is nothing independent to date it against.

Recommended correction, for the maintainer to apply or decline: set those five
years to 2026, and 1.0.0's day to 01-03. That edits five historical lines, so
it is not done here.

**Eight compare links point at tags that do not exist.** `[1.0.5]`, `[1.0.6]`,
`[1.1.0]`, `[1.1.1]`, `[1.1.2]`, `[4.1.1]`, `[4.1.2]` and `[4.2.0]` reference
one or both of `v1.0.5`, `v1.0.6`, `v1.1.0`, `v1.1.1`, `v4.1.1`, `v4.1.2`, none
of which was ever created. They resolve to a 404. They are left as they are,
because repointing a link at a different pair of tags would change what the
record says those releases contained.

**Fourteen compare links were missing and are added here.** 4.4.0 through 5.0.1
and Unreleased had none; the block stopped at 4.3.0. Every endpoint used is a
tag that exists, so these are derived, not asserted. The whole block is now in
descending order, which it was not — it ran 1.2.4 down to 1.0.0 and then
restarted at 4.3.0.

**4.2.1 and 4.2.2 have compare links and no entries.** Both were tagged
2026-04-26 and published to npm the same day. 4.2.0 had the same gap until this
change set, where its entry was reconstructed from its release-notes file; for
4.2.1 and 4.2.2 the only surviving record is the tag diff.

**Ten published versions have no entry at all**: 1.0.3, 1.0.4, 1.1.3, 1.1.8,
1.1.9, 3.2.2, 3.2.3, 3.2.5, 4.2.1 and 4.2.2. Three entries describe versions
that were never published to npm: 1.0.5, 4.1.1 and 5.0.1. Three entries have no
tag: 3.2.1, 4.1.1 and 4.1.2, though 3.2.1 and 4.1.2 were both published.

**There is no 5.0.1 anywhere outside this repository.** `package.json` says
5.0.1 and tag `v5.0.1` was created 2026-09-30, but npm's highest published
version is 5.0.0 (2026-08-24T22:56:36Z) and its `latest` tag points there. The
MCP Registry's newest entry for `io.github.jtalk22/slack-mcp-server` is 5.0.0,
flagged `isLatest`, published 2026-08-24T22:56:55Z. So the registry is not
lagging behind npm — 5.0.1 was prepared, tagged and written up, and never
shipped. Either publish it or the version in `package.json` overstates what
users can install.

**Release notes stopped being written.** `.github/` holds eight files, for
1.2.4, 2.0.0, 3.0.0, 3.1.0, 3.2.0, 3.2.4, 3.2.5 and 4.0.0. The practice then
moved into `docs/` for 4.1.2 and 4.2.0 — both folded into this file in the same
change set as this note — and stopped after that. 5.0.0 and 5.0.1 have none.
Nothing in the repository requires them, and the changelog entries from 4.6.1
onward carry the prose a release note used to; recording the gap rather than
back-filling eight months of notes.

### 2026-10-07 — the 4.1.0 "Stealth Mode" claim

Under `## [4.1.0] - 2026-04-01`, the Highlights list reads:

> - **Stealth Mode** — Session-token auth leaves zero footprint in workspace
>   admin settings. No app install, no bot user, no audit trail.

and the Changed list below it records "README: Stealth Mode framing".

Two of those three clauses are accurate; the third is false, and the framing
around all three is wrong.

"No app install" and "no bot user" were true and remain true. The local path
registers no Slack app and creates no bot identity, which is exactly why it
needs no admin approval.

"No audit trail" is false, and it states the opposite of how the server works.
The server calls Slack's Web API with the signed-in user's own session
credentials, as that user. There is no second identity that could be missing
from a record. A workspace sees the same API activity from that account that it
would see from any other client signed in as the same person, and what a
workspace retains is set by its own plan and settings — not by this package, and
not by anything this package could suppress if it wanted to. The sentence as
written reads as a feature for evading oversight. That is not what shipped and
not what the code does.

The name stays. "Stealth Mode" describes the part that is true and unusual —
no app to install, no bot identity, nothing in the workspace app directory, no
admin queue — and it is the operator's word for it (2026-10-07). What was
withdrawn on 2026-10-07 is the claim that rode along with it, not the name:
`scripts/check-public-language.sh` now blocks "no audit trail", "invisible to
admins" and "zero footprint" by pattern, and no longer blocks "stealth".

The accurate statement, and the one the rest of the documentation uses: session
credentials carry the same effective access as the signed-in browser user.

## [Unreleased]

## [5.8.1] - 2026-12-24

### Plain-English `--cloud` step-up summary and accurate Slack Free 90-day visibility on npm

Publishes the `#384` plain-English `--cloud` CLI step-up output and `README.md` / landing-page wording updates to npm, GHCR, and the Official MCP Registry: replaces `90-day wipe` phrasing with accurate Slack Free behavior (hides messages after 90 days while paid Keep the Thread plans keep captured promises and decisions searchable for 365 days), clarifies 1-click read-only Slack sign-in (no bot to install by default; workspaces requiring app approval may still ask an admin), and replaces `FTS5` and `P-256` marketing jargon in the Hosted Cloud overview table with plain-English outcome descriptions (#384).

## [5.8.0] - 2026-12-24

### Drafts before sends (`--draft-writes`), 1-click `--cloud` profile handoff, and the 2-rung local-to-cloud step-up ladder

Adds verified outbound draft staging (`draft_only: true` on `slack_send_message` and process-wide `--draft-writes` / `SLACK_MCP_DRAFT_WRITES=1`) so an operator or calling model can preview resolved conversation targets, thread replies, formatted message text, and session provenance counts (`writes_performed: 0, draft_staged: true`) without posting live to Slack or opening new DMs; adds `npx @jtalk22/slack-mcp --cloud` and non-sensitive receipt links to carry local workflow profiles (`profile`, `channels`, `cadence` — zero tokens or secrets) into 1-click Slack OAuth on Keep the Thread Cloud (`https://mcp.revasserlabs.com/setup`); retires stale browser-cookie rotation claims in `docs/SETUP.md` and `docs/TROUBLESHOOTING.md`; and reframes `README.md` and `index.html` around the 2-rung Free Local CLI to Keep the Thread Cloud step-up ladder. The local tool surface remains 25 tools (15 read-only, 7 write-path, 3 local workflow).

### Added

- **Drafts before sends (`draft_only` and `--draft-writes` / `SLACK_MCP_DRAFT_WRITES=1`)** (`lib/tools.js`, `lib/handlers.js`, `src/cli.js`, `src/server.js`, `src/server-http.js`, `src/web-server.js`, `workers/mcp-worker.js`, `docs/API.md`, `docs/ROADMAP.md`, `docs/SECURITY.md`, `.github/SECURITY.md`, `test/draft-writes.test.js`). `slack_send_message` now accepts an optional `draft_only: true` boolean parameter, and the server accepts `--draft-writes` (or `SLACK_MCP_DRAFT_WRITES=1`) as an asymmetric operator floor that `draft_only: false` cannot bypass. Staged calls resolve `#channel`, `@handle`, and Slack thread permalinks, summarize session provenance and strict-hold readiness, increment `drafts_staged` on `slack_session_report`, and return `status: "draft_staged"`, `draft_staged: true`, and `writes_performed: 0` without calling `chat.postMessage` or `conversations.open` (#382).
- **1-command `--cloud` local profile handoff and step-up receipt links** (`src/cli.js`, `scripts/setup-wizard.js`, `lib/hosted-pitch.js`, `lib/workflow-store.js`, `lib/handlers.js`, `workers/mcp-worker.js`, `test/cloud-step-up.test.js`). `npx @jtalk22/slack-mcp --cloud` inspects saved local workflow profiles in `~/.slack-mcp-workflows.json` (never reading or transmitting tokens, cookies, or secrets) and prints prefilled 1-click setup URLs (`https://mcp.revasserlabs.com/setup?from=cli&profile=...&channels=...&cadence=...&utm_source=cli_cloud_flag`). `slack_workflow_save` and staged draft receipts include single-line `cloud_step_up_url` and `next_step` fields pointing to Keep the Thread Cloud and Hosted Safeguard, suppressed automatically when `SLACK_MCP_NO_UPSELL=1` is set.

### Changed

- **2-rung Free Local CLI to Keep the Thread Cloud step-up ladder and Slack OAuth setup docs** (`README.md`, `templates/public-pages/index.html.tpl`, `index.html`, `docs/SETUP.md`, `docs/TROUBLESHOOTING.md`, `lib/hosted-pitch.js`, `lib/lifeboat.js`, `test/hosted-pitch.test.js`, `test/lifeboat.test.js`). Retires outdated documentation stating that Hosted Cloud relied on rotating browser cookies, points all CLI recovery and `token_death` lifeboat links directly to 1-click cookie-free Slack OAuth on `https://mcp.revasserlabs.com/setup`, and clarifies the boundary between Rung 1 (free local on-demand MCP while your laptop is open) and Rung 2 (Keep the Thread Cloud: 24/7 Slack Events ingestion into 365-day commitment and decision memory, autonomous 8am push digests and SLA alerts while offline, multi-workspace and isolated multi-operator team queues, 24/7 cross-tool ticket drift, and out-of-band Slack Block Kit `[Approve & Post]` human write gates) (#382).

## [5.7.2] - 2026-12-24

### Exclusive `0600` atomic token writes, live Hosted Cloud Slack OAuth parity, and CLI flag fixes

Hardens credential file creation so temporary files open exclusively at `0600` before any secret bytes reach disk, activates live Hosted Cloud Slack OAuth parity (`hostedSlackOAuthLive: true`) now that `https://mcp.revasserlabs.com/api/v1/slack/oauth/status` serves `configured: true` with Public Distribution active and Cloudflare edge schedules enabled, adds a side-by-side Hosted Cloud versus Local CLI runtime comparison near the top of `README.md`, corrects README tool-profile and client CLI flags, and ships current runtime dependency updates. The local tool surface remains 25 tools (15 read-only, 7 write-path, 3 local workflow).

### Fixed

- **Create atomic-write temp files exclusively at `0600` before writing secret bytes** (`lib/atomic-write.js`, `test/atomic-write.test.js`). `atomicWriteSync` now unlinks any stale `<store>.<pid>.tmp` path and opens a fresh inode with `{ mode: 0o600, flag: "wx" }` before writing, closing the window between `writeFileSync` and `chmodSync` where token-bearing temp files sat at the `umask` default (`0644`) or could reuse a pre-existing wider-mode file or symlink. Thanks to @devsoniclk (#379).
- **README tool-profile `--tools` flags, client CLI argument ordering, and OIDC npm propagation poll window** (`README.md`, `.github/workflows/publish.yml`, `scripts/check-public-surface-integrity.js`, `test/tool-profiles.test.js`). Replaces `--profile=essentials` (`--profile` namespaces multi-workspace credentials rather than narrowing advertised tools) with `--tools=essentials` and `--tools read`, places positional `<name> <command>` arguments before `--` in `mcp add` examples, adds static integrity checks preventing regressions, and widens the post-publish npm OIDC Sigstore propagation poll from 5 minutes to 8 minutes (`32 x 15s`) (#378).

### Changed

- **Live Hosted Cloud Slack OAuth parity and Hosted Cloud vs. Local CLI bridge** (`lib/public-metadata.js`, `README.md`, `docs/TROUBLESHOOTING.md`, `docs/DEPLOYMENT-MODES.md`, `docs/ARCHITECTURE.md`, `lib/public-pages.js`, `templates/public-pages/index.html.tpl`, `templates/public-pages/share.html.tpl`, `index.html`, `public/*.html`, `test/hosted-pitch.test.js`, `test/lifeboat.test.js`). Flips `PUBLIC_METADATA.hostedSlackOAuthLive` to `true` to match live `https://mcp.revasserlabs.com/api/v1/slack/oauth/status` (`configured: true`), activating OAuth Lifeboat and CLI recovery guidance (`SLACK_MCP_NO_UPSELL=1` continues to opt out), and adds a side-by-side Local CLI (`npx`) versus Hosted Cloud (`mcp.revasserlabs.com`) comparison table near the top of `README.md` and public documentation.
- **Dependency updates** (`package.json`, `package-lock.json`, `workers/browser-ops/package-lock.json`). Updates `hono` to `4.13.28` and `@modelcontextprotocol` / `playwright` / `express` group dependencies (#375, #380).

## [5.7.1] - 2026-12-18

### Resumable full-conversation exports, 100+ reply thread paging, and streamlined setup docs

Full channel exports (`slack_get_full_conversation`) now walk multi-page threads beyond 99 replies and return a `next_cursor` token when capped at `max_messages`, matching the cursor behavior of the other paged read tools across stdio, REST, and Cloudflare Worker deployments, alongside a reorganized client-neutral README, responsive 3-stage 25-tool system-flow vector diagrams, discovery metadata parity across macOS and Windows, and isolated release workflow concurrency. The tool surface remains 25 tools (15 read-only, 7 write-path, 3 local workflow).

### Fixed

- **Multi-page thread reply pagination and Worker `cursor` / `incomplete` parity for `slack_get_full_conversation`** (`lib/handlers.js`, `workers/mcp-worker.js`, `test/full-conversation-truncated.test.js`, `test/worker-request-limits.test.js`). `handleGetFullConversation` now walks `conversations.replies` cursors across all pages for threads exceeding 99 replies (deduplicating repeated parent messages and counting mid-thread page failures under `incomplete` / `skipped_threads`), and `workers/mcp-worker.js` declares `cursor` on `slack_get_full_conversation`, resumes history from `next_cursor`, paginates `conversations.replies` within `WORKER_SUBREQUEST_BUDGET`, and stamps `thread_replies_truncated: true` while counting every failed, rate-limited, or budget-cut thread under `incomplete` / `skipped_threads` (#368, #370, #371).
- **Truncated exports surface `next_cursor`, report truthful chunk `date_range`, and resume from `cursor`** (`lib/handlers.js`, `lib/tools.js`, `src/web-server.js`, `docs/API.md`, `docs/WEB-API.md`, `docs/USE_CASE_RECIPES.md`, `test/full-conversation-truncated.test.js`, `test/read-cursors.test.js`, `test/web-cursors.test.js`). When `slack_get_full_conversation` stops at `max_messages` with history remaining, the export now includes `truncated: true` and `next_cursor` (omitting both on complete walks), accepts `cursor` back on MCP and `GET /conversations/:id/full?cursor=` (capped at `10000` to match MCP), bounds `date_range` to the actual chunk timestamps when truncated or resumed, writes `output_file` atomically with `0600` permissions, guards against non-advancing cursors and non-root `thread_broadcast` entries, and clamps invalid `max_messages` values safely while keeping `incomplete`/`skipped_threads` semantics unchanged. Thanks to @devsoniclk (#366, #371).

### Changed

- **Client-neutral README, 25-tool system-flow diagrams, and schema-budget legibility** (`README.md`, `docs/images/diagram-tool-keys.svg`, `docs/images/diagram-tool-keys-mobile.svg`, `docs/images/diagram-schema-budget.svg`, `scripts/check-public-surface-integrity.js`, `test/tool-profiles.test.js`). Reorganizes Quick Start around single-command local session setup (`--setup`) with one-click Cursor and VS Code install links, standard `mcpServers` JSON, and single-line cross-platform CLI install commands; replaces the calculator illustration with responsive desktop and mobile 3-stage 25-tool system-flow vector diagrams; adds inline session-expiry recovery and OIDC provenance verification sections; raises `diagram-schema-budget.svg` text contrast; and locks schema-budget token figures to `lib/tools.js` (#372, #373).
- **Registry, plugin manifest, and landing-page metadata parity** (`package.json`, `server.json`, `smithery.yaml`, `index.html`, `lib/public-pages.js`, `templates/public-pages/index.html.tpl`). Updates discovery descriptions, environment variable notes, keywords, and landing-page copy to reflect automatic session extraction from Slack Desktop and Chrome on both macOS and Windows alongside `xoxp-` / `xoxe.xoxp-` scoped Slack apps.
- **Release workflow concurrency, OIDC provenance cleanup, and fork-PR committer attribution** (`.github/workflows/ci.yml`, `.github/workflows/live-browser-smoke.yml`, `.github/workflows/publish.yml`, `scripts/browser-smoke.js`, `scripts/check-owner-attribution.sh`, `test/workflow-concurrency.test.js`, `test/attribution-policy.test.js`). Isolates `main` push concurrency groups from tagged releases, hardens live GitHub Pages smoke retries, removes legacy `NODE_AUTH_TOKEN` wiring in favor of pure OIDC npm trusted publishing, and accepts owner committer attribution on merged contributor fork PRs (#367, #369, #371).

## [5.7.0] - 2026-12-12

### Slack Desktop session extraction, runtime resilience fixes, and faster CI/Docker builds

Automatic session extraction now reads the Slack desktop app alongside Chrome on macOS (Direct download and Mac App Store sandbox) and Windows (`%APPDATA%\Slack` flat root, DPAPI `v10`), fixes four runtime resilience bottlenecks (non-blocking stdio startup, Keychain read memoization and health-check debouncing, manual rotation for `xoxe.xoxp-` app tokens, and 30-second fetch timeouts with 401 refresh retry on file downloads), and shortens CI and multi-arch Docker release builds. The tool surface stays at 25 tools (15 read-only, 7 write-path, 3 local workflow).

### Added

- **Slack Desktop App session extraction** (`lib/token-store.js`, `lib/handlers.js`, `lib/tools.js`, `scripts/setup-wizard.js`, `scripts/token-cli.js`, `test/chrome-extraction.test.js`, `docs/SETUP.md`, `docs/COMPATIBILITY.md`, `docs/TROUBLESHOOTING.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/API.md`). Parameterizes Safe Storage lookups (`Slack Safe Storage` cached separately from `Chrome Safe Storage`), discovers macOS Direct (`~/Library/Application Support/Slack`), Mac App Store sandbox (`~/Library/Containers/com.tinyspeck.slackmacgap/Data/Library/Application Support/Slack`), and Windows (`%APPDATA%\Slack`) flat-root data directories, ranks candidates newest cookie DB first, and reuses the existing SQLite/WAL, LevelDB, Windows DPAPI `v10`, and `SLACK_MCP_TEAM_ID` workspace validation pipeline. Controlled by `SLACK_MCP_EXTRACTION_SOURCE=auto|chrome|slack-desktop` (default `auto` tries Chrome then Slack Desktop, including fallback when Windows Chrome uses `v20` app-bound cookies) and `SLACK_MCP_DESKTOP_DATA_DIR`. Registers `slack_desktop_not_found` and `slack_desktop_no_session` in `EXTRACTION_FIXES`, reports the winning source in `--setup`, `--refresh-tokens`, and `slack_refresh_tokens`, and adds synthetic macOS/Windows Slack Desktop tests (#326).
- **Community issue feedback link** (`scripts/setup-wizard.js`, `README.md`). Adds a direct link to the repository issue tracker in `--doctor` output and the README documentation section for reporting missing platforms, clients, or edge cases.

### Fixed

- **Non-blocking MCP stdio startup** (`src/server.js`, `test/p0-resilience.test.js`). Binds `serveStdio()` before running startup credential and health telemetry, with a 5-second timeout bound on the background health check so slow Keychain, DPAPI, or `auth.test` calls never cause MCP client `initialize` timeouts while preserving fail-closed startup exits on invalid storage modes or failed legacy migrations.
- **Keychain read memoization, debounced health checks, and serialized refresh saves** (`lib/token-store.js`, `lib/slack-client.js`, `test/p0-resilience.test.js`). Memoizes Keychain reads for 30 seconds (invalidated on `saveTokens`, `clearTokens`, writes/deletes, and auth failures, while keeping live read-back verification) and debounces background `checkTokenHealth()` calls on the `slackAPI()` hot path to eliminate repeated `/usr/bin/security` spawns per request in `keychain-only` mode. Serializes `saveTokens()` and groups extraction + save inside a single-flight mutex (`refreshSessionTokens`) so concurrent 401/`token_expired` retries never double-write.
- **Manual rotation for rotating `xoxe.xoxp-` app tokens** (`lib/handlers.js`, `lib/tools.js`, `test/p0-resilience.test.js`). `handleRefreshTokens()` (`slack_refresh_tokens`) now rotates through `oauth.v2.access` when `hasOAuthRefreshGrant()` is true, while keeping `not_applicable` (`app_token_does_not_rotate`) for non-rotating `xoxp-` app tokens.
- **Fetch timeouts, pacer slot release, and 401 retry on file downloads** (`lib/slack-client.js`, `test/p0-resilience.test.js`). Applies `AbortSignal.timeout(30_000)` to `slackAPI` and `authedFetchBytes` so hung sockets release their `requestPacer` slot cleanly via `finally`, and adds single-retry HTTP 401 credential refresh (rotating OAuth or session extraction) to `authedFetchBytes`.

### Changed

- **Faster CI, Playwright caching, and native multi-arch Docker builds** (`Dockerfile`, `.github/workflows/ci.yml`, `.github/workflows/docker-publish.yml`, `.github/workflows/live-browser-smoke.yml`, `.github/workflows/codeql.yml`, `.github/workflows/osv-scanner.yml`). Uses a native `$BUILDPLATFORM` `deps` stage in `Dockerfile` (removing QEMU emulation overhead and wasteful `mode=max` cache export while sharing Buildx cache for the single-arch smoke test), caches `~/.cache/ms-playwright` with `--only-shell chromium` fallback in CI and live browser smoke (bumping live smoke to Node 24.x and narrowing `push.paths` to Pages inputs with release concurrency), scopes `workers/browser-ops` installation and `REQUIRE_WORKER_TESTS=1` to the Node 24.x CI leg, adds code/dependency `paths:` filters to non-required CodeQL and OSV-Scanner workflows, and removes the parked review-noise-guard stub workflow.

## [5.6.0] - 2026-12-12

### Windows Chrome DPAPI session extraction

Automatic Chrome session extraction and `slack_refresh_tokens` now run on Windows in addition to macOS, reading Chrome's on-disk `Network/Cookies` (or legacy `Cookies`) database and decrypting DPAPI (`v10`, AES-256-GCM) Slack cookies via the current user's `Local State` key alongside cached `xoxc-` tokens in LevelDB. Current Chrome app-bound (`v20`) cookies are detected explicitly (`app_bound_cookie`) and routed to manual `SLACK_COOKIE` or `--setup app` without invoking DPAPI. The tool surface remains 25 tools (15 read-only, 7 write-path, 3 local workflow).

### Added

- **Windows Chrome DPAPI (`v10`) session extraction** (`lib/token-store.js`, `lib/handlers.js`, `lib/tools.js`, `scripts/setup-wizard.js`, `test/chrome-extraction.test.js`, `docs/COMPATIBILITY.md`, `docs/ARCHITECTURE.md`, `docs/SETUP.md`, `docs/TROUBLESHOOTING.md`, `README.md`, `.github/CONTRIBUTING.md`). Reads `%LOCALAPPDATA%\Google\Chrome\User Data` profiles, queries `Network/Cookies` via Node's built-in `node:sqlite` (with `sqlite3` fallback), unwraps `os_crypt.encrypted_key` through Windows `CurrentUser` DPAPI (`ProtectedData::Unprotect`), caches the key across profiles with single-retry refresh on decrypt mismatch, and pairs it with cached `xoxc-` tokens under existing `SLACK_MCP_TEAM_ID` and `SLACK_NO_AUTO_REFRESH` rules. Adds explicit recovery codes (`dpapi_timeout`, `dpapi_lookup_failed`, `node_sqlite_unavailable`, `app_bound_cookie`, `applescript_unavailable`) and synthetic Windows extraction tests. Based on work by @sau-sua (Cong Quyen) (#328).

## [5.5.2] - 2026-12-12

### Tool-schema disambiguation, Official MCP Registry OCI package, and live score badge

This patch release sharpens 11 MCP tool descriptions with explicit return-payload contracts, operational edge cases, and sibling-tool disambiguation, adds the GHCR Docker container image as an OCI package entry in the Official MCP Registry alongside the npm package, and switches the README Glama badge to the official compact score badge. No runtime handler behavior or tool names changed; the tool surface stays at 25 tools (15 read-only, 7 write-path, 3 local workflow).

### Changed

- **Tool-schema clarity and sibling disambiguation** (`lib/tools.js`, `docs/API.md`, `docs/images/diagram-schema-budget.svg`, `README.md`). Updated `slack_send_message`, `slack_add_reaction`, `slack_remove_reaction`, `slack_conversations_mark`, `slack_get_full_conversation`, `slack_search_messages`, `slack_users_info`, `slack_list_users`, `slack_conversations_history`, `slack_token_status`, and `slack_health_check` descriptions to state exact return fields, top-level versus thread reply rules, write-allowlist and strict-provenance holds, `already_reacted` and `no_reaction` errors, and when to prefer each sibling tool. Regenerated `docs/API.md` and refreshed the reproducible schema-budget chart (`node scripts/measure-tool-schema.js`).
- **Official Glama score badge and cumulative download badges** (`README.md`). Replaced the static Glama badge URL with Glama's official compact score badge (`badges/score.svg`), switched the npm badge from rolling annual downloads (`npm/dy`) to cumulative all-time downloads (`npm/dt`), and refreshed the hero counters (`55+` releases, `46,000+` total downloads, `755+` tests).

### Added

- **Official MCP Registry OCI container package and verification label** (`server.json`, `Dockerfile`, `.github/workflows/docker-publish.yml`, `.github/workflows/publish.yml`, `scripts/check-version-parity.js`, `scripts/check-public-surface-integrity.js`, `test/version-parity.test.js`, `test/docker-contract.test.js`). Added `LABEL io.modelcontextprotocol.server.name="io.github.jtalk22/slack-mcp-server"` to the container image and metadata workflow, added the `ghcr.io/jtalk22/slack-mcp-server:5.5.2` OCI package (`runtimeHint: "docker"`, `stdio`) to `server.json`, added a GHCR manifest propagation wait in `publish.yml` before `mcp-publisher publish`, and extended offline/online parity and contract tests to gate OCI tag and label alignment on every release.

## [5.5.1] - 2026-12-12

### Container lifecycle, Worker Streamable HTTP, and packaging parity

This patch release fixes container `SIGTERM` teardown and bundled template paths, restores spec-compliant JSON-RPC notification handling and `xoxp-` unread scanning in the standalone Cloudflare Worker, ships self-hosted `.woff2` fonts in the npm tarball, and adds fixture coverage for incomplete conversation exports. The tool surface stays at 25 tools (15 read-only, 7 write-path, 3 local workflow), with 757 tests on every change.

### Fixed

- **Container assets, PID 1 signal forwarding, and CI smoke checks** (`Dockerfile`, `.dockerignore`, `src/cli.js`, `.github/workflows/docker-publish.yml`). The container image now copies `templates/workflow-profiles/` (fixing `--apply-template` inside Docker), narrows `scripts/` to the four shipped runtime scripts, excludes local scratch and `.gif` media from the build context, forwards `SIGTERM`, `SIGINT`, and `SIGHUP` from PID 1 (`src/cli.js`) to the spawned child so `docker stop` exits 0 cleanly instead of hanging until `SIGKILL` (exit 137), pins `org.opencontainers.image.description` from `package.json`, and runs a sequential MCP `initialize` -> `tools/list` stdio handshake plus `SIGTERM` check in CI (#360).
- **Standalone Cloudflare Worker Streamable HTTP handshake, `xoxp-` app tokens, and subrequest budgeting** (`workers/mcp-worker.js`, `smithery.yaml`). Notification-only `POST /mcp` requests (`notifications/initialized`, `notifications/cancelled`) now return `202 Accepted` with an empty body instead of throwing `-32700` on `Response.json(undefined)`, unblocking `@modelcontextprotocol/client` `StreamableHTTPClientTransport`; added `ping`, `2025-11-25` protocol negotiation, `405` on `GET /mcp`, and `-32602` parameter guards. `slackApi` now omits `undefined` and `null` parameters when form-encoding, accepts cookie-free `xoxp-` and `xoxe.xoxp-` user tokens across the Worker and `smithery.yaml` (without empty-default regex conflicts), reconstructs app-token unreads and threaded exports within a 45-subrequest ceiling below Cloudflare Workers Free limits, survives non-JSON HTTP 429 bodies, and drops retired 4.x hosted upgrade stubs (#360).
- **Published package fonts, CLI help counts, hero posters, and Dockerfile coverage gate** (`package.json`, `scripts/setup-wizard.js`, `scripts/apply-template.js`, `lib/public-pages.js`, `scripts/check-public-surface-integrity.js`, `docs/images/`). Added `public/fonts/` to `package.json` `files[]` so `public/share.html` serves all five self-hosted `.woff2` fonts from npm installs, updated `--help` to state 15 read-only operations rather than 12, regenerated `demo-poster.png` and `social-preview-v3.png` to 25 tools, removed residual retired pricing tokens, and added a spec-accurate `Dockerfile`/`.dockerignore` coverage parser (#360).

### Added

- **Injectable transport and unit tests for `incomplete` exports in `slack_get_full_conversation`** (`lib/handlers.js`, `test/full-conversation-incomplete.test.js`). `handleGetFullConversation(args, api = slackAPI)` accepts an optional transport function matching `handleSendMessage`, covering `incomplete: true` and `skipped_threads` when a thread reply fetch fails without touching the network. Thanks to @devsoniclk (#323, #356).

## [5.5.0] - 2026-12-08

### Upload a file, count OAuth unreads fast, rotate app tokens, page the REST routes

An agent can now upload a local file alongside its answer through Slack's external-upload flow, under the same write guards and host checks as the other tools. Connecting through a private Slack app gets faster unread catch-up, search-backed thread and mention recovery, and automatic token rotation when a workspace turns OAuth rotation on. The local web server's five paged REST routes now take `cursor` and return `next_cursor` to match the MCP tools. The surface goes from 24 tools to 25 (15 read-only, 7 write-path, 3 local workflow), with 738 tests on every change.

### Added

- **`slack_upload_file`** uploads a local file (up to 20 MB) to a channel, DM or thread using Slack's external-upload flow (`files.getUploadURLExternal` followed by a raw byte POST and `files.completeUploadExternal`). The file is opened once and checked and read from that descriptor, the upload URL is checked with `assertSlackUrl` before any local bytes leave the machine, and neither the bearer token nor any cookie is sent to the pre-signed upload URL. If the bytes upload and finalization fails transiently, completion is retried once without re-uploading; if finalization still fails, `partial_upload_incomplete` returns the uploaded `file_id` and `shared: false`, and calling `slack_upload_file` with `complete_file_id` finishes sharing without uploading the bytes again. Carries MCP's destructive annotation and obeys `--read-only`, `SLACK_MCP_WRITE_CHANNELS`, the strict-provenance hold, four-way conversation addressing (ID, `#channel`, `@handle`, message link), and `slack_session_report`. `--setup app --write` adds `files:write` (#327, #354).
- **Concurrent OAuth unread counting and search-backed thread/mention recovery** (`lib/app-unreads.js`, `lib/slack-client.js`). Official OAuth user tokens use dedicated pacing (`SLACK_MCP_APP_MIN_REQUEST_INTERVAL_MS`, default 50 ms; `SLACK_MCP_APP_MAX_CONCURRENCY`, default 6) while browser sessions keep conservative pacing (350 ms / 3) for Enterprise Grid anomaly safety, and `readUnreadsForAppToken` checks conversations through a bounded worker pool (`SLACK_MCP_APP_UNREAD_CONCURRENCY`, default 6). When `search:read` is granted, `search.messages` also queries workspace-wide `@mentions` and replies in threads the signed-in user participated in after the unread cutoff, recovering thread activity across conversations outside the 40-conversation scan cap while keeping honest reporting about Slack's unsubscribed sidebar badges. Measured live on 2026-12-08 against a 44-conversation workspace (39 checked): unread scan dropped from ~25 seconds to 4.58 seconds and surfaced live unread thread replies (#353).
- **Rotating OAuth user-token (`xoxe.xoxp-`) auto-refresh** (`lib/oauth-refresh.js`). Workspaces that turn on Slack OAuth token rotation issue 12-hour `xoxe.xoxp-` user tokens paired with single-use `xoxe-1-` refresh tokens. `isAppToken` now accepts `xoxe.xoxp-`, `--setup app` prompts for the optional refresh grant (`refresh_token`, `client_id`, optional `client_secret`), and `SLACK_MCP_REFRESH_TOKEN`, `SLACK_MCP_CLIENT_ID`, and `SLACK_MCP_CLIENT_SECRET` supply it from the environment. Concurrent callers share a single-flight `oauth.v2.access` (`grant_type=refresh_token`) redemption so a single-use refresh token is never spent twice; `checkTokenHealth` rotates proactively within five minutes of expiry; `keychain-only` mode keeps refresh grants off disk; and failed rotations surface `oauth_refresh_failed` rather than Chrome extraction advice (#354).
- **Cursors on the local web server's five paged REST routes** (`src/web-server.js`). `GET /conversations`, `GET /conversations/:id/history`, `GET /conversations/:id/thread/:ts` (along with `limit`), `GET /search`, and `GET /users` forward `cursor` to the shared handlers and return HTTP 400 when a handler reports `isError` (such as `invalid_cursor` on a mismatched search cursor), closing the gap noted in 5.4.0 (#354).

## [5.4.0] - 2026-12-08

### Read to the end, fix what you sent, stay in the right workspace

Five reads now page to the end instead of stopping at one bounded page. Two new
tools correct or remove a message the signed-in user sent, and only theirs. A
server can be bound to one Slack workspace, and told to leave Chrome alone. Two
of these came from people who run this server: @mkaput's workspace binding and
@michaelyoussef396's fix to the export tool's annotation. The surface goes from
22 tools to 24.

### Added

- **Cursors on five reads.** `slack_conversations_history`, `slack_get_thread`,
  `slack_search_messages`, `slack_list_conversations` and `slack_list_users` take
  `cursor` and return `next_cursor`, null on the last page. A call without `cursor`
  sends the same request as before, and a cursor never raises a `limit` or
  `count`. Slack pages a search by number, so its cursor is made here from the
  page and the page size and bound to the query; a cursor from another search is
  refused with `invalid_cursor`. These are the MCP tools; the REST routes of
  `npm run web` do not pass `cursor` on yet (#324, #350).
- **`slack_update_message` and `slack_delete_message`** edit or delete one of the
  signed-in user's own messages and refuse any other with `not_your_message`.
  Each reads the message and compares its author with `auth.test` before
  `chat.update` or `chat.delete` is called, because a workspace admin's token can
  delete other people's messages at Slack. They carry the guards a send carries:
  `--read-only`, `SLACK_MCP_WRITE_CHANNELS`, the strict hold and the session
  receipt. A message link supplies the conversation, the timestamp and, for a
  reply, its thread. On by default, like the other write tools;
  `SLACK_MCP_EDIT_TOOLS=off` withholds both and refuses them if called. Seen live
  on 2026-12-08 with an app token: a message in a DM to self was edited, then
  deleted. 24 tools, 6 of them write-path; the read profile stays at 15
  (#325, #351).
- **`SLACK_MCP_TEAM_ID`** binds a server to one Slack workspace. A credential from
  the environment, the token file, the Keychain or memory is checked with
  `auth.test` before it is used, saved or migrated, and a refresh from Chrome
  takes only a session from that workspace; when none is found, the stored
  credentials stay as they were. `SLACK_MCP_PROFILE` keeps two workspaces apart
  in storage, and this makes sure each holds the right one. Unset, nothing
  changes. Thanks to @mkaput, who built it in their fork in September and
  brought it here (#340).

### Fixed

- **`SLACK_NO_AUTO_REFRESH` is read.** Smithery sets it when a user turns
  auto-refresh off, and nothing in `lib/` or `src/` read it, so a server with
  nothing stored read the browser session anyway. It is now checked where every
  Chrome read starts: no extraction, no proactive or auth-retry refresh, no
  background timer, and `slack_refresh_tokens` answers `auto_refresh_disabled`.
  `--setup` and `npm run tokens:auto` still read Chrome, because a person asked
  for it by name (#322, #349).
- **A tool call with no credentials answers `missing_credentials`** and names the
  setup command. It answered `tool_call_failed` and advised a retry (#349).
- **`slack_get_full_conversation` no longer claims to be read-only.** It writes a
  file when `output_file` is given. Thanks to @michaelyoussef396, whose commit
  from their fork is on `main` under their name (#332, #348).
- **Two refreshes at once share one read of Chrome.** The second came back empty
  (#340).
- **`slack_health_check` reports a credential-store failure with its code**, such
  as `keychain_migration_failed`, where it failed the call (#340).

### For contributors

- A pull request from a fork runs its checks when it opens, unless the GitHub
  account is brand new. Until 8 December every first-time contributor waited for
  a maintainer to approve them; #340 waited six days.
- `.githooks/pre-push` checks a push to a contributor's branch the way CI checks
  a fork pull request (#346).
- Six test suites written on 18 November reached `main`, and
  `check-version-parity.js` takes `--root` and `--offline`, so its test runs the
  real script in place (#347).

### Maintenance

- The browser Worker kept in `workers/browser-ops/` (not part of the npm package)
  runs `@cloudflare/puppeteer` 2.0.1, which drops `ws`, `extract-zip` and
  `basic-ftp` from its tree. It was deployed on 2026-12-08 (#305, #343).
- `cross-spawn` 7.1.2 in the development dependencies (#342), and three pinned
  Actions moved (#341).
- `loadTokens`, `loadTokensReadOnly`, `saveTokens` and `extractFromChrome` in
  `lib/token-store.js` return promises (#340).

## [5.3.0] - 2026-11-30

### Bring the tokens you have, name a channel, read a file, keep the pen

Three things a person arriving from another Slack MCP server reached for
first, and did not find, are here. Their token names are read as they are. A
channel can be named the way people name it, `#incidents`, or pointed at with
a pasted message link. And a file or a canvas can be read, which was the
most-asked-for read this server lacked. The surface goes from 20 tools to 22.

A fourth is for anyone whose browser session keeps dying, or who wants Slack
itself to hold the line on what an agent may do: a private Slack app of your
own, created from one link and read-only unless you ask for more. It was run
against a live workspace on 2026-11-30 before this release, and that run found
and fixed a fault no fixture could show.

Around those: one click installs it in Cursor or VS Code, an operator can list
the only conversations the write tools may touch, and a contributor's commits
now stay theirs.

### Security

- **`SLACK_MCP_WRITE_CHANNELS`**, an allowlist for the four write-path tools
  (`lib/write-allowlist.js`). When it lists conversation or user IDs, a send,
  a reaction or a mark-read aimed anywhere else is refused before any request
  reaches Slack, and `slack_session_report` counts it under `writes_refused`.
  The allowlist is decided before the strict hold, so a refused send cannot be
  confirmed through. A send to a person is refused before a DM is opened
  unless that person is listed. An entry that is not a Slack ID refuses every
  write and names the entry. Unset, nothing changes. `--doctor --security`
  reports the list. An allowlist for writes first appeared in
  @hxrikp1729's fork in April 2026; this one was written without having read
  it, and theirs came first.
- The browser Worker kept in this repository (`workers/browser-ops/`, not part
  of the npm package) refuses every request when its key is unset. Before, a
  deploy without the key would have answered anyone.

### Added

- One-click install links for Cursor and VS Code in the README and the setup
  guide. On macOS with Slack signed in to Chrome the server reads that session
  on its first call, so the click is the whole install.
- A plugin marketplace manifest, so a terminal client that installs plugins
  adds the server with `/plugin install slack-mcp --marketplace
  jtalk22/slack-mcp-server`. The plugin declares the same `npx` server and
  nothing else. `check-version-parity.js` fails when its version differs from
  `package.json`.
- **A channel by name, a person by handle, a message by link.** Every tool
  that takes `channel_id` also takes `#channel`, `@handle` (the DM with that
  person) and a Slack message link (`lib/conversation-ref.js`). A link carries
  its timestamp, so `slack_get_thread`, the reaction tools and
  `slack_conversations_mark` no longer require theirs when given one, and
  `slack_send_message` replies in the linked message's thread. A name is
  looked up in the conversation list and kept for ten minutes; the lookup
  never opens a DM, so only the send tool acts on a person with no DM yet. A
  name that cannot be found says how much of the list was read. The schema
  costs about 105 more estimated tokens per turn on the full profile.
- Two read tools, `slack_get_file` and `slack_get_canvas`, take a file or
  canvas ID or a Slack link. A text file comes back as text and an image as an
  image block; a canvas comes back as Markdown, plain text or HTML with its
  images listed; a PDF or office file returns its metadata and permalink only.
  Text is capped at 200,000 characters, at most 10 images of 5 MB each are
  embedded, and every cut or skipped item is reported in the result. Slack
  credentials are sent to Slack hosts only, a redirect to any other host is
  refused, and the check runs on the parsed URL. The author of a file or canvas
  is labelled with `origin` and `author_trusted` like a message, counted in the
  session receipt, and arms the strict hold when untrusted; a canvas, which
  others can edit, is trusted only when it is confirmed not shared with another
  workspace. The surface is now 22 tools, 15 of them read-only. The design
  follows the fork by @fredng-missionplus, written against 4.7.0; the canvas
  converter is rewritten as one linear pass. Thanks to @fredng-missionplus.
- **A first-run note on the first successful `slack_health_check`**
  (`lib/first-run.js`). A one-click or plugin install never runs the setup
  wizard, so it was never told where its credentials are stored or asked
  where to keep them. Once per install, the health check now says where they
  are, how to keep them in the Keychain only, and the command that checks the
  setup, with one line asking for a star that `SLACK_MCP_NO_UPSELL=1` leaves
  out. Only the tool call carries it; the web UI and the workspace resource
  do not, and a failed check does not use it up.
- **Your own Slack app, as a second way to connect.** A user token (`xoxp-`)
  from a private Slack app you create in your workspace now works beside the
  browser session, and the session stays the default. It does not expire,
  needs no Chrome and no cookie, works on any operating system, and can do
  only what its scopes allow, which Slack enforces. `npx -y @jtalk22/slack-mcp
  --setup app` prints one link that creates the app from a manifest (`--write`
  adds the write scopes), reads the token without showing it, checks it with
  Slack, prints the scopes it holds and the tools they leave out, and stores it
  in any of the three storage modes with no cookie (`lib/slack-app.js`,
  `lib/app-setup.js`). `SLACK_MCP_XOXP_TOKEN`, ignored until now, is read, as is
  `SLACK_TOKEN` on its own when it holds an `xoxp-` token. Both come before the
  `SLACK_MCP_XOXC_TOKEN` and `SLACK_MCP_XOXD_TOKEN` pair, because an app token is
  the one that does not expire; nothing is mixed across names, and a bot token
  is still not read. With an app token no `Cookie` header is sent and nothing is
  refreshed from Chrome: `slack_refresh_tokens`, `--refresh-tokens` and
  `tokens:auto` answer "not applicable", and a stored app token is replaced by
  a session only when `--setup` is asked to and the person says yes. A token
  Slack no longer accepts throws `app_token_rejected`, and a scope the app
  lacks throws `missing_scope` naming the scope Slack asked for, each with its
  next step. `slack_health_check` and `slack_token_status` report the
  credential kind, that it does not expire, the granted scopes and which
  advertised tools lack one, and `--status` and `--doctor` name the kind.
  Slack gives an app token no unread numbers and no `client.counts`, so
  `slack_conversations_unreads`, and a catch-up whose profile names no
  channels, count from `users.conversations`, `conversations.info` and
  `conversations.history` (`lib/app-unreads.js`): one call for a DM and two for
  a channel, for 40 conversations by default (`max_conversations`, at most
  100). The answer says how many it checked and how many it did not, and does
  not call an inbox empty while conversations are unchecked. Unread thread
  replies and the mention badges in Slack's sidebar are not available to an
  app token. Every request made with an app token is form-encoded
  (`lib/slack-client.js`): Slack drops the arguments of a JSON body on
  `users.conversations` and `conversations.list` and returns no error, which
  the live run caught when 14 conversations came back where 44 were asked
  for. Seen on that workspace after the fix: 44 conversations listed and 39
  checked at the default cap in about 25 seconds; a reaction attempted with
  the read-only app refused as `missing_scope`, naming `reactions:write`; all
  22 tools ready with the app made by `--write`. The schema costs about 34
  more estimated tokens per turn on the full profile.

### Fixed

- The API reference, the architecture, deployment and roadmap docs, and the
  share page still said 19 tools and 12 read-only after 5.1.0 added a read
  tool. They now say 20 and 13, the API reference and the share page take the
  numbers from `lib/tools.js`, and `check-public-surface-integrity.js` fails on
  a stale count in any doc or public page, digits or words.
- The landing page, roadmap, compatibility matrix and docs index did not
  mention the playbooks 5.2.0 shipped. They do now. The troubleshooting guide
  now names `SLACK_MCP_NO_UPSELL`, which only this changelog had documented.
- **The package no longer says the hosted tier ends session rotation.** Eleven
  files promised it: the setup wizard ("permanent tokens"), the message shown
  when a session dies ("hosted OAuth, it never rotates"), the docs, the share
  and demo pages, the access diagram and the launch copy. The hosted service's
  own status endpoint reported its Slack OAuth as not configured on
  2026-11-29, so it connects with a Slack session that Slack can still
  rotate. Every hosted line the CLI prints is now built in
  `lib/hosted-pitch.js` from one flag, `hostedSlackOAuthLive`. While it is
  false the package pitches the schedule, offers nothing hosted at the moment
  a credential step fails, and states no price, plan name or quota. A check in
  `check-public-surface-integrity.js` refuses the old wording in 36 files, and
  `check-version-parity.js` fails a release when the flag is true and the
  hosted service reports that its Slack OAuth is not configured. The flag may
  say less than the service and never more: Slack limits an app distributed
  outside its Marketplace to one `conversations.history` or
  `conversations.replies` request a minute and 15 messages a request, so a
  configured endpoint alone does not mean a customer can read at working
  speed.
- `slack_get_full_conversation` says when an export is incomplete. A thread
  whose replies could not be fetched was skipped and the export was returned
  as if whole. The result now carries `incomplete: true` and `skipped_threads`
  with the count.
- A saved profile that names a channel as `#incidents` now reads it. Every
  tool takes `#channel` since the addressing change, so a person writes a
  profile the same way, and `slack_workflow_save` stores it as written. The
  catch-up compared that entry with Slack's own name, which has no `#`, so the
  channel was never read and was listed under `channels_not_found`. A profile
  entry is now matched as an ID, a name or a `#name`, without regard to case.

### Changed

- Credentials in the environment are also read under `SLACK_MCP_XOXC_TOKEN`
  and `SLACK_MCP_XOXD_TOKEN`, the names korotovsky/slack-mcp-server uses, so a
  config written for that server works here with only its command changed.
  `SLACK_TOKEN` and `SLACK_COOKIE` win when both pairs are set, and a token
  under one name is never paired with a cookie under the other.
  `docs/MIGRATING.md` lists what carries over from that server, tool by tool,
  what changes for someone coming from a bot-token server, and what this
  server does not do.
- The README's free-plan section is rechecked against Slack's pricing page on
  2026-11-29. Slack's assistant features start on Business+ at $18 per user
  per month ($15 annual); Free has none of them and Pro has summaries only.
  Slack describes Free and Pro access to Slackbot as "a limited trial
  experience".
- Setup ends by asking for a star, on the one screen every install sees.
- **A contributor's commits stay theirs.** A fork pull request used to show a
  red `attribution` check, and the work landed under the maintainer's name
  with the pull request closed. The check now passes for a person's commits,
  on their fork, squash-merged by GitHub or rebased by the maintainer, and a
  person may be named in a co-author or sign-off line. It still refuses a
  commit authored by, co-authored by or signed off by an assistant, an agent
  or a bot, and a commit message that names one. Dependabot keeps its
  exception. `test/attribution-policy.test.js` runs the real script on real
  commits.
- `smithery.yaml` is no longer in the npm package or the Docker image, and
  the release check no longer asks Smithery whether this server is listed.
  The listing answers "Not found" (read 2026-11-29), and the check counted a
  sign-in refusal from Smithery's gateway as a live listing, so it could not
  fail. The file stays in the repository.

## [5.2.1] - 2026-11-03

### Fixed

- `slack_catch_me_up` reads the whole conversation list instead of its first
  200 entries. A profile channel past the first page was never read, and
  nothing said so. A profile with no channels also counts Slack's own unread
  badges and mentions, the source `slack_conversations_unreads` has used since
  5.1.0, so a channel you opened but were mentioned in is read. A named channel
  that still cannot be read is listed in `scope.channels_not_found` with the
  reason, and `scope.listing` says how much of the list was read. Measured on a
  live workspace on 2026-11-03, a profile with no channels read 0 conversations
  before this change and 5 after, 4 of them conversations the listing does not
  return at all.

### Changed

- `truncation.caps` in the catch-up response replaces `conversationScanLimit`
  with `listingPageSize` and `listingMaxPages`.

## [5.2.0] - 2026-11-03

### Added

- **Playbooks served by the server** (MCP Skills extension, SEP-2640, from
  `@modelcontextprotocol/server` 2.4.0): `slack-catch-up`,
  `slack-workflow-profiles` and `slack-send-safely`. Each goes out as a
  `skills/list` entry, a `skill://<name>/SKILL.md` resource and a prompt of the
  same name, all from one file. A playbook is offered only when every tool in
  its `metadata.requires-tools` is advertised, so `--read-only` never offers
  the sending one. If a later SDK refuses the experimental `attach()`, the
  server runs without the Skills methods and warns once on stderr.
- **`SLACK_MCP_SKILLS_DIR`** serves a team's own playbooks beside the bundled
  ones. Invalid playbooks, symlinked files and reused bundled names are skipped
  with a warning on stderr. `SLACK_MCP_SKILLS=off` serves none.
- **Browser-extension clients over HTTP.** `SLACK_MCP_HTTP_ALLOWED_ORIGINS`
  accepts a lowercase `<scheme>://*` for a non-web scheme, such as
  `moz-extension://*`. This is the rule `@modelcontextprotocol/server` 2.3.0
  adopted. A Firefox extension, whose ID changes on every install, can now be
  allowlisted. `http://*`, `https://*` and other wildcard shapes are ignored
  with a warning. The bearer token is still required.

### Changed

- The protocol server is now the SDK's `McpServer`, which the Skills extension
  requires. Tools and prompts keep their handlers, so `tools/list`,
  `tools/call` and the existing prompts are unchanged. Clients can notice two
  details. `resources/read` of an unknown URI answers `-32602 Resource not
  found` instead of `-32603`, and the capabilities set `listChanged` to false
  and declare the Skills extension.
- Minor GitHub Actions updates from Dependabot auto-merge again. The workflow
  compared against `github-actions`, but `dependabot/fetch-metadata` reports
  `github_actions`.
- CodeQL skips the three rules that flag reading the Slack session and sending
  it to Slack, which is what this server does.
- The browser smoke test's static server logs an error instead of returning it,
  and the social-preview script checks GitHub's image host by parsed hostname.

### Fixed

- On Windows, a save no longer fails when antivirus or the search indexer
  holds the file for a moment. Every local store (credentials, metadata, DM
  cache, workflow profiles) retries the rename on `EPERM`, `EACCES` or `EBUSY`
  for up to 310 ms. Other errors are thrown at once. 5.1.0 retried only one
  caller.

### Security

- Minimum versions rise to `@modelcontextprotocol/server` ^2.4.0,
  `@modelcontextprotocol/node` ^2.1.2 and `express` ^5.3.0. A fresh install
  now resolves past four advisories: body-parser 2.4.0 (CVE-2026-111181), zod
  4.6.7 (CVE-2023-54404), qs 6.17.1 (CVE-2026-110816) and `@hono/node-server`
  2.1.6 (CVE-2026-118663). The `@hono/node-server` fix needed the new node
  package, because 2.1.1 allowed only the affected 1.x line. `npm audit`
  reports 0.

## [5.1.0] - 2026-10-07

### The catch-up could not see what it was for

`slack_conversations_unreads` read `unread_count_display` from
`conversations.list` and filtered on it alone. Measured against a live
workspace before this release, that path returned **zero** conversations while
ten mentions were outstanding: every one of them sat in a channel whose unread
count was zero because the channel had been opened. A tool whose promise is
catching up reported nothing waiting.

It now also calls `client.counts`, the endpoint Slack's own web client uses for
its sidebar badges, and merges the two. The shapes are the measured ones, not
the documented ones — there is no documentation. Its items carry `has_unreads`,
`mention_count`, `last_read`, `latest`, `updated` and `id`, and **not**
`unread_count_display`, so `conversations.list` remains the only source of the
unread number and of names. `threads` is an object rather than a list, and with
`thread_counts_by_channel` it carries `unread_count_by_channel` and
`mention_count_by_channel`.

The same workspace after the change: 7 conversations, 10 mentions, and one
conversation the 200-item listing page never reached, now reported instead of
silently missing.

### Every message says who wrote it

Slack is a shared bus. A channel can hold Slack Connect participants from
another workspace, guests, and apps relaying content from outside Slack
entirely — and the same toolset that reads also writes. Every message now
carries `origin` (`self`, `internal`, `external`, `bot`, `unknown`) and
`author_trusted`, derived from fields Slack already returns, so classification
costs no extra API call.

Building the receipt for it exposed something worse than the gap it was built
for. Slack omits `team` from a message whose author is in the reading
workspace, so the classifier matched almost nothing: on a real 20-message
channel, 11 messages had a user and no team and all 11 were reported unknown.
More than half an ordinary channel read as unplaceable, which is not caution —
it is a label that has stopped carrying information. A conversation Slack
reports as not shared with another workspace structurally cannot hold an author
from one, so a team-less author there is internal. Same channel, same messages,
after: internal 5 to 16, unknown 11 to 0, outside-authored 15 to 4.

### Added

- **`client.counts` in `slack_conversations_unreads`** — mention counts per
  conversation, unread thread replies, and the conversations a single listing
  page never reaches, under `unreachable_from_listing`. Mentions sort above
  unread volume. A `sources` block names which endpoint answered; when
  `client.counts` throws, returns `ok:false`, or arrives without its groups,
  the tool degrades to exactly the previous view and says what is missing.
- **Message provenance** (`lib/message-provenance.js`) —
  `SLACK_MCP_PROVENANCE=off|label|strict`. `label` is the default and only adds
  keys. A batch containing outside authors carries an `untrusted_content`
  envelope. `strict` additionally holds `slack_send_message` once the session
  has read outside-authored text.
- **`slack_session_report`** — what this process did, as counts: messages read,
  how many were outside-authored and by which origin, writes attempted, writes
  held. No message text, channel name or user id is recorded.
- **`--read-only` / `SLACK_MCP_READ_ONLY=1`** — the four write-path tools are
  withheld from `tools/list` *and* refused at dispatch, because a client may
  call a name it was never offered. Applied after the tool profile resolves, so
  no profile or custom list widens it back.
- **`continuity` on `slack_catch_me_up`** — commitments someone made, asks
  nobody claimed, questions still unanswered, built from phrase and
  reply-count rules over messages the run already read. Every row carries the
  exact text that matched and a permalink to the message. The block states in
  its own words that the rules are shallow.
- **`externally_shared` on `slack_list_conversations`** — from fields
  `conversations.list` already returned, at no extra API cost.
- **A published prompt-injection corpus** (`test/injection-corpus/`,
  `docs/INJECTION-CORPUS.md`) — bidi overrides, zero-width splits, tool-call
  mimicry, attachment payloads, bot relays, Slack Connect authors, and
  attacker-settable identity fields, so other MCP authors can test their own
  servers.
- **CodeQL and OSV-Scanner** over the code and the dependency tree.
- **`--doctor --security`** — six checks with a pass, warn or fail and a one-line remedy each:
  credential storage, the plaintext file and its permissions, provenance mode, whether the write
  tools are registered, profile isolation, credential age. No letter grade, and it says why.

### Fixed

- **Five findings from the pre-release review, each with a regression test**
  (`test/review-5.1.test.js`): the provenance walker now visits replies the
  catch-up stores under `thread.replies`, so an outside-authored reply arms
  the strict hold, enters the envelope and is counted in the receipt;
  `slack_refresh_tokens` clears the identity caches before saving a new
  credential; `discover_dms` is refused in read-only mode because
  `conversations.open` is a write; a `client.counts` group that is not an
  array degrades to the listing view and names the stage
  `client.counts_missing_groups`; and the unshared-teamless branch of the
  classifier no longer fires for a message that carries a foreign `team`.
- **The strict hold could be switched off by the call it restrained.** The gate
  resolved its mode from `args.provenance`, so a request asking for `label`
  dropped out of `strict` even with `SLACK_MCP_PROVENANCE=strict` set. Both the
  gate and the read path now take the operator's configured mode and allow a
  request to tighten it, never to loosen it.
- **`slack_catch_me_up` never armed the gate.** It assembles its own provenance
  summary and returned it directly, while the session flag had a single owner
  elsewhere — so the read serving the most outside text was the one that left
  the hold disarmed.
- **The first-run screens described a path the code does not run.** The wizard
  advertised AppleScript and a live Slack tab; the default has been an on-disk
  LevelDB read needing neither. Every user-facing instruction now follows the
  structured reason code beside it rather than repeating one fixed line.
- **Setup prints the client configuration** instead of linking to a page that
  describes it.
- **Commands an `npx` user cannot run** were removed from the troubleshooting
  docs and the bug-report template; `--refresh-tokens` already existed and was
  documented nowhere.
- **A lost metadata update now retries.** The write lock gives up its wait
  budget and proceeds unlocked rather than failing, so a concurrent writer can
  land between a save and its read-back — an intermittent failure on Windows.
- **`slack_catch_me_up` classified a teamless colleague as unknown** while
  `slack_conversations_history` classified the same message as internal, so the untrusted counts
  from the two tools were different scales. Both read paths now resolve the conversation's sharing
  state.
- **Identity-keyed caches are cleared on a token refresh.** Nothing called
  `clearUserCache` or `clearWorkspaceIdentity` despite both documenting it; a
  refresh can land on a different workspace, and a stale home team id marks
  outside authors as colleagues.

### Changed

- **`--doctor --security` runs even when the credential is dead**, since four of
  its six checks need no auth; the credential-age line says `unknown` rather
  than vanishing when no timestamp is recorded; the Windows file-mode check no
  longer prescribes `chmod`; the provenance and write-tool lines say they
  describe this shell's configuration. `--security --doctor` and
  `--doctor --security` both work: the CLI and the wizard find their command
  anywhere among the flags.
- **`slack_search_messages` resolves each hit's conversation sharing state**, so
  a teamless colleague in a search result is placed the same way as in a
  history read.
- **`publish.yml` verifies `server.json` before `npm publish`**, not after.
- **20 tools**, 13 read-only, 4 write-path, 3 local workflow. The read and
  write counts now live in `lib/public-metadata.js` beside the tool count, so
  the gate that catches drift cannot itself drift.
- **The README states the free-Slack case** — what a free workspace does not
  get, checked against Slack's published plans on 2026-10-07, and what this
  gives instead at no marginal cost.
- **Credential lifetime is measured, not asserted.** The README and SECURITY.md
  said one to two weeks. On one real workspace a credential written on
  2026-07-04 still authenticated 94 days later, stated as an existence proof
  with its sample size.
- **npm publishing uses OIDC trusted publishing.** The January attempt failed
  because Node 20 bundles npm 10, which has no OIDC support; the job runs on
  Node 24. `NPM_SECRET_TOKEN` is retired.
- **The README moves again.** The hero opens on the joke — It's Tuesday, 9:07 AM, a jammed
  printer, the PIN nobody knows — and the workspace slides in beside it: two people who asked and
  got zero replies. One search scrolls five months back and lights up the post that had it all
  along, and the agent answers in words. It is a GIF because GitHub plays a GIF inline and shows
  an MP4 as a still you have to click; one purple field reads in both GitHub themes. It is drawn
  by `docs/assets/hero-v2.html` and recorded frame by frame by `scripts/record-hero.mjs`, so a
  re-record is byte-identical. It is set in Söhne and GT America Mono, read from the maintainer's
  own type library at record time; the GIF carries the pixels and the repository never carries
  the font files. Open-licence stand-ins in `docs/assets/fonts/` draw it for anyone else. The
  commands — set up, register, check your setup, read-only — sit directly under it in a real code
  block. The original mark is back, the badges carry one colour, and two diagrams fill the page:
  the trust boundary, and the schema cost per tool profile.
- **"Stealth" is back in the vocabulary**, and the claims that rode along with it are not.
  `check-public-language.sh` no longer blocks the word and now blocks "no audit trail",
  "invisible to admins" and "zero footprint" — the session is the user's own, so a workspace sees
  the same activity it would from any client signed in as that person.
- **`SECURITY.md`** lists the current versions, names two real reporting
  channels, and states what the provenance control cannot do.

## [5.0.1] - 2026-09-30

### Added

- Clickable starter prompts for catch-ups, finding decisions, and drafting replies,
  with a direct path into the interactive demo and a clearer mobile install flow.
- Complete API documentation generated from the current 19 tool schemas, with
  a parity check that keeps examples and parameter tables current.
- Native Windows tests alongside Linux on Node 20, 22, 24, and 26.

### Changed

- Setup, compatibility, workflow recipes, and hosted descriptions reflect the
  current local catch-up and managed delivery paths.
- Updated vulnerable query-string and browser-worker IP dependencies, the
  browser runtime dependency, and pinned workflow actions.


### Fixed

- Concurrent messages from the same author share a single user-name lookup,
  reducing redundant Slack requests while preserving request pacing and cache
  invalidation.

- `slack_send_message` resolves user IDs to DM conversation IDs before posting,
  avoiding `channel_not_found` with browser-session credentials. Existing channel,
  DM, and threaded reply paths remain supported. Thanks to @ChocoTonic (#233).

- The standalone Worker bounds streamed request bodies to 1 MiB, JSON nesting
  to 64 levels, and batches to 100 requests. Oversized streams are cancelled
  before parsing. Thanks to @anupamme for identifying the issue (#244).

## [5.0.0] - 2026-08-24

### Speaks MCP 2026-07-28, drops the hosted stubs

Two changes, one release. The protocol layer moves to the 2026-07-28 revision
without breaking anything that talks to it today, and the two tools that never
did any work here are gone.

### Breaking

- **`slack_smart_search` and `slack_triage` are removed.** They made no Slack
  call; the OSS handlers returned an upgrade payload pointing at a hosted tier.
  Every tool this package advertises now does its work on your machine. The
  surface is **19 tools**: 12 read-only, 4 write-path, 3 local workflow tools.
  Clients that called either name receive the same `unknown_tool` result as
  any other unknown name. `SLACK_MCP_TOOLS=all` advertises 19 (≈3,134 estimated
  schema tokens per turn, down from ≈3,600); `read` (12) and `essentials` (6)
  are unchanged.
- **HTTP mode is per-request and stateless.** `src/server-http.js` no longer
  mints an `Mcp-Session-Id`; every `POST /mcp` is answered by a fresh server
  instance, and `GET` / `DELETE` — the 2025 session operations — answer `405`.
  2025-era clients are served the same way and keep working; they simply
  never had a session here. A client that depended on the SSE `GET` stream
  for server-initiated messages will not receive them over HTTP.
- **`Access-Control-Allow-Headers` changed** for the HTTP entry: `mcp-session-id`
  is gone; `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`, and `Accept` are
  allowed. A browser-originated request whose `Origin` is outside
  `SLACK_MCP_HTTP_ALLOWED_ORIGINS` is now refused with `403` on `POST`, not
  only on preflight.
- **`@modelcontextprotocol/sdk` (v1) is no longer a dependency.** The runtime
  is `@modelcontextprotocol/server` 2.x and `@modelcontextprotocol/node` 2.x.
  Nothing in the package's public surface exposed the SDK, so this matters
  only to anyone importing internals.

### Added

- **MCP 2026-07-28 support, from the same binary as every 2025 revision.**
  stdio negotiates the era per connection (`serveStdio`, default
  `legacy: 'serve'`); HTTP serves it per request (`createMcpHandler`, default
  `legacy: 'stateless'`). On the 2026-07-28 era, `tools/list` carries
  `ttlMs: 60000, cacheScope: "public"` (the advertised surface is fixed for the
  life of a process), results carry `resultType: "complete"` and
  `_meta["io.modelcontextprotocol/serverInfo"]`, `Mcp-Method` is enforced
  against the body (`-32020` on disagreement), an unsupported revision is
  refused with `-32022`, and `server/discover` names the supported revision.
  2025-era protocol responses are byte-for-byte what they were; the one HTTP
  change a 2025 client can observe is the `WWW-Authenticate` header on the
  bearer `401`, noted below.
- **`test/mcp-era.test.js`** — the proof behind the README's claim. It drives
  the real SDK client at both eras against the in-process handler, spawns
  `src/server-http.js` and `src/server.js`, and asserts every conformance
  detail above. `check-public-surface-integrity.js` refuses a README that says
  "2026-07-28" without this file, an HTTP entry that mentions
  `sessionIdGenerator`, or any import of the v1 SDK.
- **`WWW-Authenticate` on the HTTP entry's bearer `401`** (required since the
  2025-06-18 revision) so a client can learn how to authenticate instead of
  dead-ending.
- **`lib/mcp-server.js`** — one factory both transports build from. The
  advertised tools, prompts, resources, and dispatch path can no longer drift
  between stdio and HTTP.
- **`workers/mcp-worker.js` is a version-parity surface.** The in-repo worker
  had carried `4.0.0` in three places since 4.0.0 and always answered
  `initialize` with `2024-11-05`; it now echoes the client's supported 2025
  revision and `check-version-parity.js` fails locally when its
  `WORKER_VERSION` disagrees with `package.json`.

### Changed

- The workflow-profile tool descriptions describe what runs here:
  `summary_cadence` sets `slack_catch_me_up`'s default window;
  `workflow_kind` sets the `output_contract` keys. The previous copy described
  a hosted scheduler and paid tiers inside the tool schema itself.
- README, `docs/DEPLOYMENT-MODES.md`, `docs/TROUBLESHOOTING.md`, the CLI help,
  `--apply-template` help, and the generated public pages state 19 tools and
  no longer describe placeholder tools or indexed retrieval as part of the
  local package.

## [4.9.0] - 2026-08-13

### Catch-up runs locally

`slack_catch_me_up` was a hosted-only stub: it advertised a rich contract in
every client's tool list and returned an upgrade payload. It runs locally now,
against your own session, with no hosted account and no server-side model.

The reason it can is structural. An MCP server is always called by something
that is already a language model, so summarising was never the part that needed
hosting — gathering was. This release does the gathering deterministically and
returns evidence for the caller to compose.

### Added

- **`slack_catch_me_up`, local** (`lib/catch-up.js`) — reads a saved workflow
  profile's channels since its cadence window (24h for `on_demand` and
  `daily_8am`, 7 days for `weekly_monday`, or an explicit `since`), expands
  active threads, and returns structured evidence:
  - `signals.unanswered_threads` — messages nobody replied to, plus threads
    where the only reply came from the person who opened it, ordered
    oldest-first with an age in hours.
  - `signals.priority_activity` and `signals.mentions_of_priority_people` —
    what the profile's priority people said, and where they were pinned.
  - `signals.busiest_conversations`, `signals.total_messages`.
  - `output_contract` — the keys to compose for this `workflow_kind`. They are
    deliberately **not** pre-filled; the payload is evidence, not a summary.
  - `truncation` — every cap that bound the run, reported rather than applied
    silently. A profile that names channels reads them even when Slack marks
    nothing unread, because silence in `#incidents` is itself an answer.
  - Work is bounded (12 conversations, 30 messages each, 8 expanded threads)
    because outbound calls are paced by default; an unbounded sweep of a busy
    workspace would take minutes.

### Changed

- **Positioning** — the hero led with a category claim. It now leads with the
  job, and the canonical short description carries hosted OAuth, which several
  third-party directories still deny because they scraped an older description
  and never re-synced. Landing page, share card, and registry metadata follow.
- **Tool inventory** — unchanged at 21 total (12 read-only, 4 write-path), but
  the local workflow group grows to 3 and the hosted stub group shrinks to 2.
  `slack_smart_search` and `slack_triage` remain hosted: an index and a model
  are infrastructure this package genuinely does not ship.
- `check-public-surface-integrity.js` no longer treats `slack_catch_me_up` as an
  upgrade stub, so narrowed profiles may advertise it without tripping the
  leak gate.

### Fixed

- `replaceTokens` in `lib/public-pages.js` declared an unused callback argument.
- The CI badge passed no `color` and rendered shields.io default green, the one
  palette violation in the README header.

## [4.8.0] - 2026-08-07

### Tool profiles and request pacing

No MCP tool contracts changed. This release addresses the two running costs of
a browser-session Slack server: the tool schema a client carries on every turn,
and the request velocity that Slack's session-anomaly detection watches.

### Added

- **Tool profiles (`SLACK_MCP_TOOLS` / `--tools`)** — advertise a smaller slice
  of the surface to cut per-turn tool-schema cost. `essentials` ships the six
  core tools (unread, history, search, thread, user lookup, send) at roughly
  985 estimated tokens of schema, down from about 3,600 for all 21; `read`
  advertises the 12 read-only Slack operations (~1,690); `all` remains the
  default, so
  existing installs are unchanged. A custom comma-separated allow-list is also
  accepted. Filtering narrows only the advertised `tools/list` — every handler
  stays callable. `scripts/measure-tool-schema.js` (`npm run measure:tools`)
  reproduces the numbers (a ~4-chars/token estimate, labelled as one). Files:
  `lib/tools.js`, `src/server.js`, `src/server-http.js`, `src/cli.js`,
  `scripts/setup-wizard.js`, `scripts/measure-tool-schema.js`.
- **Conservative request pacing, on by default** — outbound Slack calls are
  spaced by a minimum inter-request-start interval and capped in concurrency to
  stay under session-anomaly burst thresholds (most relevant on Enterprise
  Grid). Tunable via `SLACK_MCP_MIN_REQUEST_INTERVAL_MS` (default 350; 0
  disables) and `SLACK_MCP_MAX_CONCURRENCY` (default 3). No tool-contract
  change. Files: `lib/slack-client.js`.

### Changed

- **README** — new "Grid, credentials, and caching" section documents the
  Enterprise Grid session-anomaly risk and the pacing that mitigates it, the
  credential extraction path (Chrome LevelDB token, cookie SQLite database,
  Keychain Safe Storage, local PBKDF2 + AES-128-CBC decryption, local-only
  writes), its similarity to the access pattern credential stealers use, and
  the contents of the one user-name cache. The local/hosted split now states
  the boundary: local never contacts us, hosted never receives a browser
  cookie. Tool-profile and pacing configuration documented in README and CLI
  help.

## [4.7.0] - 2026-08-07

### The OS comes back

No MCP tool contracts changed. This release re-stages the public surface as
what made it work in the first place—the fiction of a running application—and
unifies every generated page on one design-token vocabulary.

### Changed

- **One token vocabulary** — `lib/public-pages.js` now emits a byte-identical
  `:root` block (`{{DESIGN_TOKENS}}`) and parameterized `@font-face` rules
  (`{{FONT_FACES}}`) into all six generated pages; CI asserts the canonical
  block on every page and bans retired token names in templates.
- **Proof reel re-shot as a screen-recording fiction** — the whole 42-second
  reel now lives inside one persistent faux-macOS window on a midnight-blue
  desktop: traffic lights, tools chip, fake input bar, timecode ticker. Grain
  overlay, solid full-bleed poster scenes, and italic-serif numerals removed;
  the system register (success green, link blue, clay assistant accent)
  returns inside app chrome. Scene marks, still branches, and the
  deterministic completion contract are unchanged.
- **Walkthrough restyled onto the shared vocabulary** — sans type inside the
  window, system-register accents, midnight desk bed; every scenario,
  control, easter egg, and the pinned narrative clock preserved.
- **App icon** — ink square, paper hashtag, one vermilion notification-badge
  dot (3 colors, down from 7); favicon and inline copies regenerated.
- **README rebuilt** — roughly half the visible length; deep material moved
  into collapsible sections with anchored headings kept visible; badge row
  re-inked (weekly-downloads badge, estate colors, registry badge linking to
  the live server record); Glama rating card added to Security.
- **Registry metadata unified** — `glama.json` pruned to the schema's minimal
  claim contract; the Docker image OCI description label now carries the
  canonical short description (CI-enforced); the publish workflow verifies the
  live npm description matches `package.json` after publish.
- **Docker build context** — marketing video renditions excluded via
  `.dockerignore`; they remain canonical on GitHub Pages.

## [4.6.2] - 2026-08-05

### The public surface catches up to the system underneath

No MCP tool contracts changed. This release turns the project's browser-session
engine, credential lifecycle, full-fidelity reads, guarded actions, and typed
workflows into a clearer install story and a legible proof experience.

### Changed

- **Category-defining public position** — the README, package metadata, CLI
  help, setup guide, compatibility matrix, registry metadata, and landing page
  now lead with the admin-free local path instead of a generic tool count or
  hosted pricing.
- **42-second proof reel + 20-second vertical cut** — one repo-owned HTML
  timeline produces a large-type desktop trailer, a recomposed mobile version,
  WebVTT captions, the README poster, and the GitHub social preview. The full
  3:24 walkthrough remains available as secondary proof.
- **Own-estate design system** — every public page, both proof videos, the
  poster, the social preview, and the access-path diagram now run on a single
  token system: Nyght Serif display, Roobert body, Roobert Mono labels, and an
  ink/bone/vermilion/amber palette. Self-hosted subset webfonts (~48 KB total)
  replace the previous stock pairing and the demo page's Google Fonts CDN
  dependency.
- **One accurate flagship diagram** — preserves the historical split-screen
  energy while replacing stale claims about Slack's official MCP with a current
  integration-path versus session-path comparison.
- **Generated media manifest** — `scripts/media-manifest.js` derives duration,
  dimensions, codecs, frame rate, bitrate, file sizes, caption counts, and image
  dimensions from the actual assets; CI and release preflight now reject drift.
- **Install UX** — `npx --setup` remains primary, the global-install path is
  documented, every supported client has a configuration recipe, and setup
  completion ends with restart plus `slack_health_check`.
- **Runtime posture** — Node 22/24 are recommended; v4 keeps Node 20
  compatibility, while CI verifies Node 20, 22, 24, and 26.

### Fixed

- **Dependabot false-red runs** — auto-merge requires both a Dependabot-authored
  PR and a Dependabot workflow actor, so maintainer branch updates skip instead
  of failing strict commit verification. The ineffective Actions self-approval
  step is gone and the policy has a regression verifier.
- **Root dependency advisory** — the supported MCP SDK dependency graph now
  resolves `@hono/node-server` 2.1.0; root and browser-worker audits are clean.

## [4.6.1] - 2026-08-04

### Shelf Repair — the discovery surfaces catch up to the product

No runtime changes to the stdio server. This release refreshes every surface a
new user meets before their first `npx`: the hosted-eval worker, the MCP
registry metadata, and the demo pages.

### Changed
- **Hosted-eval worker reaches tool parity + the upgrade path** (`workers/mcp-worker.js`) —
  the Smithery/hosted-eval worker now exposes 19 tools: the full 16-tool Slack
  read/write surface plus the 3 discoverable hosted upgrade stubs
  (`slack_smart_search`, `slack_catch_me_up`, `slack_triage`) with the same
  `tool_requires_hosted` payload the stdio server returns. Deployed to a fresh
  script name (`slack-mcp-oss`); `compatibility_date` bumped 2024-01-01 → 2026-08-01.
- **MCP registry description no longer reads as paid-only** (`server.json`) —
  "Free OSS + hosted tier from $19/mo" was being mirrored by downstream
  directories as "no free tier or trial available" for the hosted remote.
  Now: free OSS AND a hosted free tier, stated separately.
- **Smithery listing copy refreshed** (`smithery.yaml` + live listing) — stale
  "$9/mo Pro" corrected to $19/mo; description leads with session-tokens-not-OAuth
  and names the hosted tier.
- **Interactive demo no longer opens on a secrets-mining frame**
  (`public/demo.html`) — "Find the API Key — search DMs for sensitive
  information" reframed as self-directed retrieval and demoted to last;
  List Channels leads.
- **README surfaces the hosted option at the install decision point** — one
  compact pointer after the Install walkthrough; the candor framing stays.

## [4.6.0] - 2026-07-22

### Workspace Profiles + Chrome Extraction Overhaul

Two community-driven improvements: run work and personal Slack side-by-side, and extraction that tells you why it failed.

### Added
- **Workspace profiles** (`SLACK_MCP_PROFILE=work`, or `--profile work` on any CLI command) — every storage surface (token file, metadata sidecar, write lock, Keychain service) gets its own namespace, so multiple MCP server instances (work + personal) run side-by-side without sharing or overwriting each other's credentials (#164, requested by @iloveitaly). Pair with `SLACK_MCP_CHROME_PROFILE` to point each profile's extraction at the matching Chrome profile. Invalid profile names fail closed at startup. `slack_token_status` reports the active namespace under `storage.profile`; `--doctor` and `tokens:status` print it.
- **`SLACK_MCP_KEYCHAIN_TIMEOUT_MS`** — configurable timeout for the Chrome Safe Storage Keychain lookup (default 15000, up from a hard 5000 that real-world Keychains were observed to exceed at 4.9s).
- Chrome-extraction test rig (`test/chrome-extraction.test.js`) — builds a synthetic Chrome estate (real SQLite cookie DB with a genuine v10 AES-128-CBC-encrypted cookie, real LevelDB-style token log) and drives the actual extraction pipeline with only the Keychain lookup faked. Extraction was previously untestable without a live Chrome.

### Fixed
- **Chrome Safe Storage key looked up once per process, not once per profile per path** (#168) — the key is per-machine; it is now cached (refreshed once if a decrypt fails, in case Chrome re-keyed), and a fatal Keychain failure (timeout, denied) aborts the run instead of re-prompting for every profile and again in the AppleScript fallback.
- **Extraction failures name their cause** (#168) — every cookie-extraction failure carries a machine-usable reason (`no_cookie_db`, `no_slack_cookie_row`, `keychain_timeout`, `keychain_lookup_failed`, `cookie_decrypt_failed`, `unsupported_cookie_format`, …) and the final error lists per-profile reasons instead of collapsing everything into `extraction_failed_all_paths`.
- **AppleScript token read runs once per extraction, not once per profile** — it talks to the running Chrome app, not a profile directory, so repeating it per profile only multiplied prompts and wall-clock.

## [4.5.0] - 2026-07-21

### Keychain-Only Credential Storage — zero plaintext on disk, every failure loud

### Added
- **Keychain-only credential storage** (`SLACK_MCP_TOKEN_STORAGE=keychain-only`, macOS) — credentials live exclusively in the macOS Keychain and no plaintext token file is ever written (#162). `--setup`, `slack_refresh_tokens`, and automatic refresh work unchanged. An existing `~/.slack-mcp-tokens.json` is migrated into the Keychain on first load and removed only after both entries verify by read-back; a failed migration leaves the file untouched and reports `keychain_migration_failed`, and a verified migration whose file removal fails reports `plaintext_removal_failed` with the exact cleanup command — removal is attempted, never assumed. Keychain writes are verified and fail loudly (`keychain_write_failed`) instead of falling back to plaintext. Non-secret bookkeeping (token timestamp, auto-heal telemetry) moves to `~/.slack-mcp-meta.json` so `slack_token_status` age reporting and stuck-detection keep working.
- **`SLACK_MCP_TOKEN_STORAGE=file`** — token file only, the Keychain is never touched (no Keychain prompts; useful on shared machines and in CI). Default remains `auto` (file + Keychain), the previous behavior unchanged.
- **Setup wizard storage prompt (macOS)** — `--setup` asks where credentials should live (token file + Keychain backup, or Keychain only) and persists the choice in `~/.slack-mcp-meta.json`, so the MCP server, CLI, and any LaunchAgent follow it without plumbing an env var into each client config. `SLACK_MCP_TOKEN_STORAGE` overrides the persisted choice when set.
- `slack_token_status` reports the active backend under `storage` (`mode`, `mode_source`, `keychain_available`, `plaintext_file_present`); `--doctor` and `npm run tokens:status` print the storage mode with its origin (env var, setup choice, or default) and warn when a plaintext file is pending migration.
- Unit tests (`test/token-store.test.js`) covering mode parsing and precedence (env > persisted > default), verified writes, migration (success and failure paths), plaintext-file removal, telemetry routing, and fail-closed handling of unrecognized mode values from either source.
- End-to-end tests (`test/e2e-storage-modes.test.js`) that boot the real MCP server over stdio in a sandboxed HOME and assert what a client actually observes: backend reporting in each mode, a persisted setup choice reaching the server with no env var set, fail-closed startup on a typo'd mode, and a failed migration leaving the legacy file intact.

- **Cross-process write lock** — the token file and metadata sidecar are shared by the MCP server, the CLI, and any LaunchAgent refresh; read-modify-write cycles are now serialized through an `O_EXCL` lock file with stale-holder takeover, so concurrent writers can no longer silently drop each other's fields. Availability wins over strictness: an unlockable HOME degrades to the previous unlocked behavior. Regression-tested with two real processes interleaving 150 writes each (`test/meta-write-lock.test.js`).
- **In-memory last-known-good tokens** — when a freshly extracted token pair cannot be persisted (e.g. locked Keychain in keychain-only mode), the process now serves the fresh tokens from memory instead of discarding them: the auth-failure retry uses the new credentials rather than re-reading the stale persisted copy and failing again. Cleared automatically once persistence recovers. `slack_token_status` surfaces the condition as `storage.unpersisted_fresh_tokens`.

### Fixed
- **Silent plaintext-file leftovers** — in keychain-only mode, a failure to delete the plaintext token file (after migration or refresh) previously passed silently, so the mode could report success while credentials remained on disk and every subsequent load re-attempted migration. Both paths now throw `plaintext_removal_failed` with the exact manual cleanup command. (Adversarial-review finding on #163.)
- **Auto-heal no longer reports success when persistence fails** — proactive refresh and the `invalid_auth` retry path previously recorded a clean heal (`error: null`) and returned "Tokens refreshed successfully" even when `saveTokens()` threw. Telemetry now records the persistence error (stuck-detection can trip), and the health payload reports `persisted: false` with an honest message. (Adversarial-review finding on #163.)
- **Setup wizard hardening** — `keychain-only` is rejected up front on platforms without a macOS Keychain instead of collecting credentials that cannot be saved; the storage prompt re-prompts on any answer other than `1`/`2` instead of silently selecting plaintext storage; and save failures during setup print the action that fixes them (unlock the Keychain / manual file cleanup) instead of a raw stack trace.
- **`tokens:clear` honesty** — only a missing file counts as "nothing to delete"; permission/I-O failures are reported and the command exits non-zero instead of printing "All tokens cleared" over leftover secrets. `tokens:status` now warns about a lingering plaintext file even when no credentials load — the moment it matters most.
- **LaunchAgent example plist** — the optional `EnvironmentVariables` block in `docs/SETUP.md` is now a sibling of `ProgramArguments` (it was nested inside the array, which launchd rejects when uncommented). Verified with `plutil -lint` in both commented and uncommented form.

### Changed
- Keychain writes use `security add-generic-password -U` (update-in-place) instead of delete-then-add, removing the window where a failed add after a successful delete lost the entry.

## [4.4.3] - 2026-07-03

### Added
- **OAuth Lifeboat — token-death detection + recovery guidance** (`lib/lifeboat.js`). When a tool call fails because the Slack session token has expired or been revoked (`invalid_auth`, `not_authed`, `token_expired`, `token_revoked`, `account_inactive`, or an HTTP 401), the server now returns a helpful recovery message instead of a raw Slack error. The message names what happened, gives the self-fix first (re-extract via `npx -y @jtalk22/slack-mcp --setup`, or `slack_refresh_tokens` on macOS), and offers the permanent fix second (hosted OAuth, which does not rotate — free tier, no card). Wired into both transports (stdio + HTTP) and the `slack_health_check` connectivity test.
- **Throttle + opt-out** — the long-form message appears at most once per process per hour; subsequent auth failures in that window return a one-line version so agents in retry loops do not spam. `SLACK_MCP_NO_UPSELL=1` drops the hosted-option paragraph while keeping the self-fix guidance.
- Unit tests (`test/lifeboat.test.js`) covering the classifier (every auth-death code, non-auth errors, HTTP 401, the wrapped `token_auth_failed`), the hourly throttle, and the opt-out env var.

## [4.4.2] - 2026-07-02

### Fixed
- **HTTP transport dispatches all 21 advertised tools** — `slack_workflow_save`, `slack_workflows`, and the three hosted upgrade stubs previously returned `unknown_tool` over HTTP. Both transports now route through a shared handler map, with a schema test guarding against future drift between `tools/list` and the dispatch surface.
- **Worker tool contracts** — `slack_users_search` paginates `users.list` (explicit scan cap + `truncated` flag) and honors `limit`; `slack_conversations_unreads` returns the documented shape (`total_unread_conversations` + per-conversation entries) instead of a raw counts dump, with DM display names resolved concurrently.
- **Token extraction robustness** — LevelDB extraction now returns the newest token instead of the oldest (fixes stale-token `invalid_auth` after re-login); Chrome cookie snapshots include the `-wal`/`-shm` sidecars so extraction works while Chrome is running; extraction temp directories are removed instead of leaking.
- **Workflow store safety** — a corrupt profile store is quarantined aside (`.corrupt-<timestamp>`) with a warning instead of being silently replaced on the next save; saves are atomic (temp file + rename).
- **Status widget hardening** — remote `/status` fields render as text nodes; docs links are validated `https://` URLs.
- `conversations.history` only sets `inclusive` when a boundary timestamp is provided; empty user-search queries are rejected instead of matching everyone.

## [4.4.1] - 2026-07-02

### Changed
- Copy accuracy pass across every shipped surface: the scheduled morning catch-up DM is described as in development everywhere (no dated rollout claims), and one canonical package description is enforced across `package.json`, `server.json`, and `glama.json`.

## [4.4.0] - 2026-06-09

### Added
- `include_rich_message_fields` (opt-in) on `slack_conversations_history`, `slack_get_full_conversation`, `slack_get_thread`, and `slack_search_messages`: surfaces `attachments`, `blocks`, `files`, `reactions`, `metadata`, `subtype`, `bot_id`, `app_id`, and `team`. Independent `include_all_metadata` adds the full `event_payload`. (#143, thanks @rvandam)
- Unit test suite (`node --test`, wired into CI) covering the rich-fields merge helper and tool schemas.

## [4.3.0] - 2026-05-12

### Added
- **`--refresh-tokens` CLI flag** — `npx -y @jtalk22/slack-mcp --refresh-tokens` now runs the Chrome auto-extract path (equivalent to `npm run tokens:auto`). Closes the gap between the wizard-only `--setup` flag and the unscheduled-by-default token-refresh capability. Designed to be called from a LaunchAgent, cron, or CI to keep tokens fresh while Claude is closed for weeks at a time.
- **Token-refresh LaunchAgent docs** (`docs/SETUP.md`) — Optional macOS LaunchAgent template that runs `--refresh-tokens` twice a day, regardless of whether Claude is running. Closes the "tokens expired after vacation" failure mode. Honest about the trade-off (Chrome must be running for extraction to succeed).

### Changed
- **Tool count in maintainer docs** — `CLAUDE.md` updated from 16 to 21 tools, regrouped into Slack reads (12) / Slack writes (4) / workflow primitives (2) / hosted-brain upgrade stubs (3). Aligns with README's Tools section.
- **README clarity** — Workflow Primitives heading no longer pinned to "(new in 4.2)" — version info moved into body copy. Footer math clarified: "16 Slack tools (12 read, 4 write)" replaces the ambiguous "all 16 read/write Slack tools". "What's New in 4.2.0" section now collapsible (`<details>`) — sets a maintenance pattern for future release-note rollups.

### Fixed
- **SETUP.md troubleshooting** — "Verify the path to server.js is correct" replaced with "Verify JSON syntax in your client's MCP config", aligning with the npx invocation pattern that's already canonical elsewhere in the docs.

## [4.2.0] - 2026-04-26

### Workflow profiles, templates, and a tool surface that says what it cannot do

This release had no changelog entry for the first five months of its life; the
record of it was a separate release-notes file and three compare links. The
entry below is that file, folded in. Two workflow-profile primitives and six
packaged templates ship free and local; three tools that needed an index and a
model ship as stubs that name the upgrade instead of failing silently. Both of
those stub tools were removed outright in 5.0.0.

### Release notes, folded from `docs/RELEASE-NOTES-v4.2.0.md`

Published as `docs/RELEASE-NOTES-v4.2.0.md` and folded in here on 2026-10-07,
when the separate release-notes file was retired. This version had no changelog
entry of its own until that fold, though the compare link below has always been
here. The text is as published in April 2026: its prices, tier names, tool
counts and roadmap dates were current then and are not current now (the surface
is 19 tools as of 5.0.0). Client and vendor product names were replaced with the
transport or tier they describe; no claim was changed.

**Workflow primitives + paid stubs + 6 templates. Structured JSON, not message dumps.**

---

#### The axiom

A Slack catch-up that returns a wall of recent messages is a transcript, not an answer. Operators don't ask "what was said in #incident-room?" — they ask "what is open, who owns it, what's the next action?" Two different shapes. The first is what the MCP returned for a year. The second is what every actual workflow needs.

The bug class: tools that hand back narrative when the workflow needs structure. A support inbox catch-up should return `{open_threads, ack_lag, owner_gaps, escalations, next_actions}` — not paragraphs that the operator then has to re-parse into the same shape. The workflow_kind taxonomy makes the structure explicit, so the model returns it instead of the operator extracting it.

v4.2.0 is the structural fix. v4.2 reorchestrates the hosted tier model around it. v4.3 (Q2 2026) adds the scheduled morning catch-up DM that turns this into a daily habit.

---

#### What's new — v4.2.0

Three structural shifts. The OSS package gets new primitives that work standalone and gracefully degrade into discoverable upgrade stubs when the hosted retrieval tier isn't reachable.

##### 1. Workflow profile primitives (free in OSS)

Two new tools ship in the OSS package:

- `slack_workflow_save` — define a named profile bound to a `workflow_kind` (`support_inbox`, `incident_room`, `exec_brief`, `product_launch_watch`, or `custom`), a list of channels, optional priority people, retention mode, and summary cadence. Stored at `~/.slack-mcp-workflows.json`. Local. Yours.
- `slack_workflows` — list saved profiles.

Profiles are the routing surface. Once a profile is saved, paid tools (`slack_catch_me_up`, `slack_smart_search`, `slack_triage`) target it by name and return JSON shaped to the `workflow_kind`. The shape contract is part of the tool description, so MCP clients can present structured output directly.

##### 2. Six packaged templates

Apply with one command at install time:

```
npx -y @jtalk22/slack-mcp --apply-template <template-name> --channels C012,C067
```

| Template | workflow_kind | Use case |
|---|---|---|
| `oncall-handoff` | `incident_room` | Engineering handoffs, on-call queue, postmortems |
| `support-triage` | `support_inbox` | CX/support backlog, ack lag, owner gaps |
| `exec-monday` | `exec_brief` | Weekly exec brief, decisions, risks, asks |
| `sprint-tracker` | `product_launch_watch` | Launch readiness, blockers, metrics |
| `customer-feedback` | `custom` | Voice-of-customer rollups |
| `incident-room` | `incident_room` | Live incidents, timeline, owner gaps |

Templates set sensible defaults. Channels are bound at apply time. Profile name can be overridden via `--profile-name`.

##### 3. Three discoverable upgrade stubs

The hosted retrieval tier (`slack_smart_search`, `slack_catch_me_up`, `slack_triage`) is hosted-only — semantic search over a Vectorize index, structured catch-up output, multi-channel triage scoring. In OSS, these tools surface as discoverable stubs that return a structured `tool_requires_hosted` payload with the signup URL, free quota details, and Pro value prop. No silent failure. The MCP client sees the stub, knows the upgrade path, and the operator can route to `mcp.revasserlabs.com` to enable the full surface.

This is the right shape for OSS↔hosted boundaries: the OSS package is honest about what it can and can't do; the upgrade is one click away; the hosted tier delivers what self-host structurally cannot.

##### Total tool surface

**21 tools.** 16 read/write Slack tools (the existing surface from v4.1.x) + 2 workflow profile primitives (new, free) + 3 discoverable upgrade stubs (new, free OSS, paid hosted).

---

#### v4.2 hosted tier reorchestration

This release ships alongside the v5 hosted pricing model that went live on `mcp.revasserlabs.com` this week.

| Tier | Price | What it covers |
|---|---|---|
| Self-host (OSS) | Free (MIT) | Local stdio, all 21 tools (16 read/write + 2 primitives + 3 discoverable stubs) |
| Hosted Free | $0 (no card) | Email signup, 1 workspace, 10 smart_search/mo + 3 catch_me_up/mo + 5 triage/day. All 5 workflow profile types. 7-day index retention. |
| Hosted Pro | $9/mo | Unlimited hosted retrieval tools, permanent OAuth (no 2-week token rotation), 90-day Vectorize retention, 2 workspaces. Scheduled morning catch-up DM at 8am workspace tz **rolling out Q2 2026**. |
| Hosted Team | $49/mo flat | Pro + shared workflow profiles + audit log + 24h support + scheduled catch-up to channel + 5 workspaces |
| Ops engagement | from $199/mo (custom) | SLA, custom retention, SOC2 evidence path, multi-tenant isolation, 10+ workspaces, dedicated workflow tuning |

**Rolling out Q2 2026 — explicit caveat:** the scheduled morning catch-up DM at 8am workspace time is named in the Pro tier description because it is the daily-habit lever the architecture is designed around. The Cloudflare Cron handler that posts the structured brief to your Slack DM ships in **v4.3.0 (Q2 2026)**. Until then, Pro at $9/mo unlocks unlimited hosted retrieval tools (the differentiator from Free); the morning DM is forward-looking. Free $0 is fully functional today. Pro is a real upgrade today (unlimited credits, permanent OAuth, 90-day retention, 2 workspaces). The morning DM joins in v4.3.0.

We chose to ship v4.2.0 today rather than wait for the morning DM build because the workflow primitives are the structural foundation everything else depends on. Operators using Free or Pro today get real value; the morning DM lands when it lands.

---

#### Honest tradeoff

The v4.2.0 release widens the OSS surface (16 → 21 tools) without widening what self-host can structurally do. The 3 new tools that ship paid-only as hosted features (`slack_smart_search`, `slack_catch_me_up`, `slack_triage`) land in OSS as discoverable stubs that return a `tool_requires_hosted` payload pointing at signup. No silent failure. No bait-and-switch. The reader's MCP client sees the stub, knows the upgrade path, and routes the operator to mcp.revasserlabs.com when the hosted retrieval tier is the right move.

**What v4.2.0 adds to self-host (free, MIT):**

- 2 new workflow profile primitives — `slack_workflow_save`, `slack_workflows`. 5 named workflow_kind shapes, each returning a 4–5-key JSON contract.
- 6 packaged templates that bind a `workflow_kind` to a channel set in 30 seconds: `npx -y @jtalk22/slack-mcp --apply-template exec-monday --channels C012,C067`.
- 3 discoverable upgrade stubs that surface the hosted brain at the tool-list level instead of in marketing copy.

The v4.1.x carry-over (LevelDB token extraction, multi-profile Chrome enumeration, explicit shutdown handlers — all detailed under [4.1.2](#412---2026-04-12)) ships unchanged.

**What self-host structurally cannot do — and where hosted picks up:**

- Semantic search across Slack history. Vectorize is stateful and hosted-only.
- Connect hosted-web MCP clients. Their MCP transport is HTTP; self-host is stdio. This is a transport contract difference, not a configuration issue.
- Live in the Anthropic MCP Directory. The Directory's OAuth 2.1 bridge is a hosted-side surface; an npm package can't satisfy it.
- Persist credentials in encrypted at-rest storage that the operator never touches. Self-host writes tokens to `~/.slack-mcp-tokens.json` with `chmod 600`; hosted writes to AES-256-GCM-encrypted Cloudflare D1.
- Eliminate the 2-week token rotation cycle. Self-host re-pastes when Slack rotates the session; hosted holds an OAuth grant.

**What hosted does NOT own yet:** server-side OAuth refresh for tokens that pre-date the OAuth grant — operators connecting via session paste still re-paste on rotation, just like self-host. v4.1.3 territory.

**What v4.3.0 closes (Q2 2026):** the daily-habit lever. Pro tier names "scheduled morning catch-up DM at 8am workspace time" today; the Cloudflare Cron handler that posts the brief lands in v4.3.0. Until then, Pro $9/mo is real (unlimited hosted retrieval tools, permanent OAuth, 90-day Vectorize, 2 workspaces) and the morning DM is forward-looking — same shape v4.1.2 used for the `last_verified_with_slack_at` field.

---

#### Install

```bash
npx -y @jtalk22/slack-mcp
```

##### Apply a template at install time

```bash
npx -y @jtalk22/slack-mcp --apply-template support-triage --channels C012345,C067890
```

##### stdio client config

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

##### Other stdio clients

Same config block — all support stdio MCP.

---

#### Links

- GitHub: https://github.com/jtalk22/slack-mcp-server
- Hosted: https://mcp.revasserlabs.com
- Pricing: https://mcp.revasserlabs.com/pricing
- Full changelog: this file.
- Previous release: [4.1.2](#412---2026-04-12)

## [4.1.2] - 2026-04-12

### Fixed
- **LevelDB token extraction** — Reads session tokens directly from Chrome's LevelDB store (`{ChromeProfile}/Local Storage/leveldb/*.{ldb,log}`). Pure Node.js implementation, no AppleScript, no live Slack tab required. AppleScript path demoted to fallback.
- **Multi-profile Chrome enumeration** — Walks `Local State` → `profile.info_cache`, ranks candidate profiles by Cookies file mtime (freshest wins). Three new env vars for explicit override: `SLACK_MCP_CHROME_USER_DATA_DIR`, `SLACK_MCP_CHROME_PROFILE`, `SLACK_MCP_EXTRACTION_MODE`.
- **Explicit shutdown handlers** — SIGTERM, SIGINT, SIGHUP, stdin EOF, and stdin error all trigger clean exit. Closes the 53-orphan zombie-process bug where `unref()` on the background timer failed to exit because `StdioServerTransport` held the event loop open.

### Release notes, folded from `docs/RELEASE-NOTES-v4.1.2.md`

Published as `docs/RELEASE-NOTES-v4.1.2.md` and folded in here on 2026-10-07,
when the separate release-notes file was retired. The text is as published in
April 2026: its prices, tier names and roadmap dates were current then and are
not current now. Client and vendor product names were replaced with the
transport or tier they describe; no claim was changed.

**LevelDB extraction, multi-profile enumeration, zero zombies.**

---

#### The axiom

A status channel that reports without verifying against ground truth is a zombie signal. It can report green forever after the underlying reality has stopped.

The bug class: status systems track `last_attempt_at`, not `last_verified_ground_truth_at`. The two are not the same. An attempt succeeds when the status update writes; ground truth changes only when the underlying action observably affects the world. When those decouple, the status layer becomes fiction with a timestamp.

Three concurrent instances landed the same week: a pharmacy delivery system that "confirmed delivery with signature" for medication that was never in inventory; a Slack token-refresh loop that ran every four hours for 12 days without ever talking to Slack; and a Node process tree that grew to 53 zombie children because `unref()` was the documented exit path but `StdioServerTransport` kept the event loop open.

One bug class, three skins. The fix: persist `last_verified_ground_truth_at` separately from `last_attempt_at`. Escalate when the gap crosses a threshold.

---

#### The empirical proof — v4.1.2

Three structural fixes, each mapped to a status-channel divergence the maintainer hit and traced.

##### 1. LevelDB token extraction

**What broke:** AppleScript-based extraction required a live Slack tab open in Chrome and the `Allow JavaScript from Apple Events` flag enabled. Neither of those is guaranteed — and neither shows up in `slack_token_status`. The refresh loop ran. Tokens didn't change. Status said green.

**What changed:** The server now reads tokens directly from Chrome's LevelDB store (`{ChromeProfile}/Local Storage/leveldb/*.{ldb,log}`) using a pure Node.js implementation. No live tab, no AppleScript flag, no platform restriction. AppleScript is demoted to fallback for cases where LevelDB is locked.

##### 2. Multi-profile Chrome enumeration

**What broke:** Single-profile extraction picked the wrong Chrome profile on machines with multiple profiles (work + personal). Wrong profile = stale or absent tokens.

**What changed:** The server now walks `Local State` → `profile.info_cache`, ranks all candidate profiles by Cookies file mtime, and selects the freshest. Three env vars for explicit override:

```
SLACK_MCP_CHROME_USER_DATA_DIR   # path to Chrome user data dir
SLACK_MCP_CHROME_PROFILE         # profile folder name (e.g. "Profile 1")
SLACK_MCP_EXTRACTION_MODE        # leveldb | applescript | auto (default: auto)
```

##### 3. Explicit shutdown handlers

**What broke:** The background timer used `unref()` so Node would exit when nothing else was running. `StdioServerTransport` kept the event loop alive. Exit never happened. Restart accumulated 53 orphaned Node processes, oldest running for 2+ days.

**What changed:** Explicit handlers registered for SIGTERM, SIGINT, SIGHUP, stdin EOF, and stdin error. Each calls `process.exit(0)`. The process exits within milliseconds of receiving any shutdown signal. Zero zombies.

##### Also in v4.1.1 (shipped same release cycle)

- `last_auto_heal_attempt`, `last_auto_heal_error`, `stuck_since` fields in token store — surfaced by `slack_token_status`
- Structured `token_auth_failed` error code with `next_action` route-to-fix payload — no more swallowed generic errors

---

#### Honest tradeoff

This release fixes the local-machine pain points the maintainer can reach into and fix directly.

**What self-host (free) owns:** LevelDB extraction (no AppleScript dependency), multi-profile enumeration, zombie-free process lifecycle, structured error codes, auto-heal telemetry. Full 16-tool surface. MIT licensed.

**What hosted owns that self-host structurally cannot:**

- Managed MCP endpoint on the public internet — required for hosted-web MCP clients. The stdio transport that self-host uses cannot satisfy their HTTP transport contract. This is not a configuration issue; it is a transport contract difference.
- OAuth 2.1 bridge into the Anthropic MCP Directory — the only path for hosted-web MCP clients to connect without running a local server.
- Encrypted credential storage (AES-256-GCM in Cloudflare D1) — credentials never touch your filesystem.
- Stripe subscription billing and SLA guarantees.
- Structural absence of the zombie-process class — Cloudflare Workers are stateless per-request isolates. The `unref()` race condition is impossible by construction, not because we fixed it.

**What hosted does NOT own (yet):**

- Token acquisition — the user still pastes `xoxc-`/`xoxd-` from DevTools Console at setup time. Same browser dependency as self-host.
- Server-side token refresh — when Slack rotates your session, you re-paste. This is v4.1.3 territory.

---

#### Tier mapping (current — see v4.2 for the active model)

This v4.1.2 release predates the v4.2 pricing reorchestration. As of v4.2 the
hosted tiers are: Free $0 (no card, monthly model credits), Pro $9/mo (unlimited
+ scheduled morning catch-up DM), Team $49/mo flat (5 workspaces + shared
profiles + audit log), Ops from $199/mo custom (SLA, retention, SOC2,
multi-tenant isolation). See https://mcp.revasserlabs.com/pricing for live
plans and v4.2 release notes for the workflow profile primitives + paid stub
discoverability changes that landed alongside the pricing change.

| Tier | Who it serves |
|------|--------------|
| Self-host (free, MIT) | Developers, power users, local-first setups, and anyone who wants the workflow profile primitives + 3 discoverable upgrade stubs without the hosted brain |
| Hosted Free ($0, no card) | Anyone validating the hosted retrieval tier with monthly credits — 10 smart_search + 3 catch_me_up + 5 triage/day |
| Hosted Pro ($9/mo) | Solo operators who want unlimited hosted retrieval tools and the scheduled morning catch-up DM at 8am workspace time |
| Hosted Team ($49/mo flat) | 2-10 person ops squads needing shared workflow profiles + audit log + 24h support across 5 workspaces |
| Ops engagement (from $199/mo, custom) | 10+ workspace organizations with SLA, custom retention, SOC2 evidence, or multi-tenant isolation requirements |

---

#### What's next — v4.1.3

The axiom fix lands in both self-host and hosted. The missing field is `last_verified_with_slack_at` — a real Slack API call timestamp, not a refresh-function-returned timestamp.

- **Self-host:** Auto-heal loop re-verifies against a live Slack API call before marking tokens healthy. `slack_token_status` reports both `last_auto_heal_attempt` and `last_verified_with_slack_at`.
- **Hosted:** Status API exposes drift between last refresh attempt and last verified ground truth. Dashboard flags when the gap crosses threshold.

This closes the feedback loop that v4.1.1 instrumented but didn't complete.

---

#### Install

```bash
npx @jtalk22/slack-mcp
```

##### stdio client config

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

##### Other stdio clients

Same config block — all three support stdio MCP.

##### Explicit Chrome profile override

```bash
SLACK_MCP_CHROME_USER_DATA_DIR="$HOME/Library/Application Support/Google/Chrome" \
SLACK_MCP_CHROME_PROFILE="Profile 1" \
SLACK_MCP_EXTRACTION_MODE="leveldb" \
npx @jtalk22/slack-mcp
```

---

#### Links

- GitHub: https://github.com/jtalk22/slack-mcp-server
- Hosted tiers and releases: https://mcp.revasserlabs.com/releases
- Full changelog: this file.

## [4.1.1] - 2026-04-12

### Added
- **Auto-heal telemetry** — Token store now persists `last_auto_heal_attempt`, `last_auto_heal_error`, and `stuck_since` fields. Surfaces via `slack_token_status`.
- **Structured `token_auth_failed` error code** — Auth failure response includes `next_action` route-to-fix payload so callers know exactly what to do (re-extract vs re-paste vs re-auth).

### Fixed
- **Error surface hardening** — Auth failures no longer swallowed as generic MCP errors; structured codes propagate to the client.

## [4.1.0] - 2026-04-01

### Highlights
- **Chrome DB decryption** — Session cookie extracted directly from Chrome's encrypted SQLite store (PBKDF2 + AES-128-CBC from macOS Keychain). No DevTools, no manual copy-paste.
- **Stealth Mode** — Session-token auth leaves zero footprint in workspace admin settings. No app install, no bot user, no audit trail.
- **Codex CLI support** — Config examples and confirmed compatibility.

### Changed
- README: Stealth Mode framing, Codex CLI quick start, expanded comparison table
- Diagram: Updated to show Chrome DB decryption flow, dark theme, attribution updated (version number dropped to prevent staleness)
- Landing page: Cloud messaging updated for hosted product direction
- Launch posts: Rewritten to lead with Chrome DB decryption (technical hook)
- Docs: Stale Cloud pricing removed from SETUP, TROUBLESHOOTING, DEPLOYMENT-MODES, ARCHITECTURE
- Demo assets rebranded: `demo-claude-*` → `demo-slack-mcp-*` (files, URLs, OG tags, scripts, templates) — client-agnostic naming
- Video polish: color grade, contrast +12%, sharpen, vignette, CRF 18 encode (2.5× bitrate) across all 5 video assets
- First 2s trimmed from recordings (stale badge eliminated)
- Old `demo-claude.html` preserved as redirect to canonical URL

### Removed
- 13 hash-named `.webm` iteration recordings (80.7MB) — stale pipeline artifacts, preserved in git history

### Fixed
- HttpOnly cookie extraction — The `d` cookie was always HttpOnly; `document.cookie` never worked for extraction. Now reads Chrome's encrypted SQLite DB directly.

## [4.0.0] - 2026-03-30

### Highlights
- **Monday Morning demo** — 7-scenario interactive narrative: triage 47 unreads, find a lost printer PIN, reply to incidents, export for post-mortems — without opening Slack once.
- **H.264 video pipeline** — `npm run record-demo` auto-encodes MP4 from Playwright recordings. Demo video page serves MP4 first with WebM fallback.
- **16 tools, one command** — `npx -y @jtalk22/slack-mcp --setup` gets you running with any MCP client: Claude, Cursor, Copilot, Gemini, Windsurf.
- **Schema.org SEO** — VideoObject markup on demo-video.html for Google rich results.
- **Play button poster** — README poster image composites a play button overlay for click-through.

### Changed
- **README rewritten** — Leads with the problem (Slack's OAuth is broken with Claude Code). Multi-client positioning, comparison diagram, demo video above the fold.
- **Landing page** — Hero rewritten to lead with differentiation, not features. Demo is the primary CTA.
- **Version bumped to 4.0.0** across package.json, server.json, glama.json

### Security
- **File permissions** — `fs.chmodSync` added to token file writes
- **API key redaction** — Dashboard URL prints truncated key
- **Integer validation** — `safeParseInt` guards numeric API parameters

### Compatibility
- No MCP tool names were removed or renamed. All 16 tools unchanged.
- All CLI entry points unchanged (`--setup`, `--status`, `--doctor`, `web`, `http`).

## [3.2.4] - 2026-03-11

### Fixed
- **Release integrity** — Runtime version emitters now resolve from `package.json`, restoring parity for CLI output, Docker smoke tests, and hosted runtime metadata.
- **Public surface drift** — Current README, marketing pages, setup docs, and hosted offering claims were aligned so self-hosted and managed offerings no longer contradict each other.

### Added
- **Public surface integrity gate** — CI and release preflight now validate current-version surfaces, hosted tool-count claims, and core metadata parity before release.
- **Attribution guardrail regression check** — CI and release preflight now verify the Dependabot skip conditions and main-branch owner enforcement remain intact.
- **Current release docs** — Added a `v3.2.4` release-note block and a same-day release runbook covering the Docker tag push vs GitHub Release sequencing.
- **Support routing visibility** — Deployment intake and support-boundary guidance are now elevated across the current repo trust surfaces.

## [3.2.1] - 2026-03-10

### Fixed
- **Safety annotations** — `destructiveHint: true` on 4 write-path tools (send_message, add_reaction, remove_reaction, conversations_mark). MCP clients now prompt for confirmation before write operations.

### Changed
- **README restructured** — 571 → ~180 lines. Annotation table, collapsible install configs, modern MCP patterns. Architecture and internals moved to docs/ARCHITECTURE.md.
- **SECURITY.md updated** — Version table current (3.x), professional language throughout.
- **Setup wizard tagline** — Removed "bypasses OAuth" phrasing.
- **Disclaimer reframed** — Professional language replacing "unofficial APIs."

## [3.2.0] - 2026-03-10

### Added
- **`slack_add_reaction`** — Add emoji reactions to messages
- **`slack_remove_reaction`** — Remove emoji reactions from messages
- **`slack_conversations_mark`** — Mark a conversation as read up to a timestamp
- **`slack_conversations_unreads`** — Priority-sorted unread inbox across all channels and DMs
- **`slack_users_search`** — Search workspace users by name, display name, or email
- REST endpoints: `POST /reactions`, `DELETE /reactions`, `POST /conversations/:id/mark`, `GET /conversations/unreads`, `GET /users/search`

### Fixed
- **server-http.js tool parity** — Hosted HTTP transport now dispatches all 16 tools (was missing reactions, mark, unreads, search)
- **Background timer crash** — `setInterval` callback in server.js wrapped in try/catch to prevent unhandled rejection
- **Express route ordering** — `/users/search` registered before `/users/:id` to prevent "search" matching as user ID

### Changed
- Tool count: 11 → 16 across all three transports (stdio, web, hosted HTTP)
- Hosted endpoint docs added to SETUP.md, DEPLOYMENT-MODES.md, and TROUBLESHOOTING.md

### Compatibility
- No MCP tool renames or removals. Fully backwards compatible.

## [3.1.0] - 2026-03-10

### Added
- **Hosted endpoint surface** — landing page with hosted endpoint and post-checkout key delivery
- **Homepage hosted CTA** — `index.html` links to hosted page
- **README hosted section** — link to hosted endpoint
- **Revenue Protection** — plan-based tool gating, D1 rate limit persistence, timing-safe admin auth
- **OAuth 2.1 + PKCE S256** — MCP Registry remote endpoint at `mcp.revasserlabs.com/oauth/mcp`
- **MCP Registry v3.1.0 published** with `remotes` section

### Security
- XSS fix: conversation names, user names, and channel names now escaped in web dashboard
- Shell injection fix: Keychain functions use `execFileSync` with array args instead of string interpolation
- Undefined param fix: `null`/`undefined` values no longer sent as literal `"undefined"` to Slack API
- JSON parse guard: non-JSON Slack responses now throw descriptive error instead of crashing
- `formatTimestamp` guards against NaN/undefined input

### Compatibility
- No MCP tool renames or removals. All 11 local tools unchanged.
- Hosted endpoint adds compound workflow tools for team deployments.

## [3.0.0] - 2026-02-28

### Changed
- **Hosted `/mcp` now requires auth** — `Authorization: Bearer` header mandatory for HTTP transport
- **CORS allowlisting** — hosted endpoint requires `SLACK_MCP_HTTP_ALLOWED_ORIGINS`
- Structured auth/CORS error responses for missing token config, invalid bearer, and denied origin
- Publish payload reduced by curating packaged files

### Added
- Web verification checks demo media reachability
- Worker compatibility for tool-facing contracts (`channel_id|channel`, `user_id|user`)

### Breaking (Hosted Only)
- Existing hosted deployments must set `SLACK_MCP_HTTP_AUTH_TOKEN` and `SLACK_MCP_HTTP_ALLOWED_ORIGINS` before upgrade
- Local `stdio` and `web` paths unchanged — no migration required

### Compatibility
- No MCP tool renames or removals

## [2.0.0] - 2026-02-26

### Fixed
- Enforced read-only `--status` behavior in install-flow verification for both local and published `npx` paths.
- Added deterministic `--doctor` runtime failure coverage (`exit 3`) using explicit connectivity test wiring.
- Standardized MCP transport tool-call failures with structured error payloads (`status`, `code`, `message`, `next_action`).

### Improved
- Added explicit `unknown_age` token-state semantics when credential timestamps are unavailable.
- Normalized web API error responses to structured diagnostics for auth, validation, and runtime failures.
- Added `verify:version-parity` script and report generation for npm/MCP registry/local metadata parity checks.
- Updated public metadata surface for distribution (`server.json` title, website URL, icon metadata).

### Compatibility
- No MCP tool renames or removals.

## [1.2.4] - 2026-02-26

### Fixed
- Made `--status` deterministic and read-only (no Chrome extraction side effects).
- Standardized `--doctor` behavior with explicit missing/invalid/runtime exit-code coverage in install-flow verification.
- Corrected token-age handling so missing timestamps report unknown age instead of false critical warnings.
- Added explicit Apple Events remediation guidance for Chrome extraction failures.

### Improved
- Unified health/status JSON shape across CLI handlers and web endpoints (`status`, `code`, `message`, `next_action`).
- Kept MCP tool contracts stable while improving runtime diagnostics and operator guidance.

### Compatibility
- No MCP tool renames or removals.

## [1.2.3] - 2026-02-25

### Improved
- Added concise issue/release follow-up templates and communication style guidance for faster post-publish bug handling.
- Added free local-first proof surfaces: README 30-second proof, HN launch kit, docs index, and demo CTA alignment.
- Added clean-room install verifier script (`scripts/verify-install-flow.js`) and CI coverage on Node 20.
- Added `--doctor` CLI diagnostics with deterministic exit codes and next-step guidance.

### Compatibility
- No API or MCP tool schema changes.

## [1.2.2] - 2026-02-25

### Improved
- Aligned CLI/setup guidance to `npx -y @jtalk22/slack-mcp` across docs and runtime messaging
- Removed stale token refresh command references
- Added deployment mode, support boundary, and use case recipe docs
- Added demo CTA strip and deployment intake issue template for qualified team rollout requests

### Compatibility
- No API or MCP tool schema changes

## [1.2.1] - 2026-02-24

### Fixed
- Form-encoded params for Slack endpoints that reject JSON (`conversations.replies`, `search.messages`, `search.all`, `search.files`, `users.info`) with server + worker parity
- Default package CLI entrypoint so `npx @jtalk22/slack-mcp` resolves consistently
- Unified CLI dispatch for stdio default plus `web`, `http`, `--setup`, `--status`, `--version`
- Setup wizard now reliably restores environment state after token validation and renders color interpolation correctly

### Security / Runtime
- Upgraded `@modelcontextprotocol/sdk` to `1.27.0`
- Docker base image updated to Node 20
- Setup/README runtime baseline aligned to Node 20+

## [1.2.0] - 2026-01-17

### Added
- **Interactive Setup Wizard** (`npx @jtalk22/slack-mcp --setup`)
  - Platform detection (macOS vs Linux/Windows)
  - macOS: Auto-extracts tokens from Chrome via AppleScript
  - Linux/Windows: Guided step-by-step manual entry
  - Token validation against Slack API before saving
  - Visual feedback with colored output
- New CLI commands: `--setup`, `--status`, `--version`, `--help`
- New bin entry: `slack-mcp-setup`
- New npm script: `npm run setup`

### Changed
- **Node.js 20+ required** (Node 18 EOL October 2025)
- Version bump across all files (package.json, server.json, server-http.js)

### Developer Experience
- Single-command setup replaces multi-step manual token extraction
- Consistent CLI interface for common operations

## [1.1.7] - 2026-01-08

### Fixed
- Version numbers now consistent across all files
- Error messages reference correct commands (`npm run tokens:auto`)
- Documentation updated with correct setup instructions
- `output_file` description reflects security-restricted path

### Changed
- Verification scripts use generic messages (not version-specific)
- `token-cli.js` uses shared `KEYCHAIN_SERVICE` constant
- `handlers.js` uses ES module import for `execSync`

### Documentation
- Added `slack_token_status` to API reference
- Fixed clone URL in SETUP.md
- Updated TROUBLESHOOTING.md with current API key behavior

## [1.1.6] - 2026-01-08

### Changed
- Web server binds to `127.0.0.1` (localhost only)
- CORS accepts localhost origins only
- File exports write to `~/.slack-mcp-exports/`

## [1.1.5] - 2026-01-08

### Changed
- README badges use pure markdown for mobile compatibility
- Simplified glama.json configuration

## [1.1.4] - 2026-01-08

### Changed
- Expanded npm keywords for discoverability
- Added Open Graph meta tags to demo page
- Enhanced Dockerfile with OCI labels

## [1.1.2] - 2026-01-08

### Changed
- Homepage in package.json now points to live demo for npm discoverability

## [1.1.1] - 2025-01-08

### Fixed
- User profile card now renders correctly in "Who is Alex?" scenario
- `showUserCard()` dynamically renders card instead of manipulating hidden element

## [1.1.0] - 2025-01-08

### Added
- **Magic Link**: One-click dashboard URL with embedded API key
- **Interactive Simulator**: Split-screen MCP client + Slack demo with 3 scenarios
- **Auth Modal**: Secure key entry with localStorage persistence
- **Reset Demo** button for simulator restart
- `scripts/verify-web.js` for automated Web UI testing
- URL parameter detection (`?key=`) with auto-save to localStorage
- Key stripped from URL after save (security polish)
- 401/403 handling clears invalid keys and re-prompts

### Changed
- Faster animation timings (~40% snappier scenarios)
- Anonymized mock data (replaced PII with generic names)
- Web server prints Magic Link to stderr for clean output
- Demo scenarios: "Find API Key", "List Channels", "Who is Alex?"

## [1.0.6] - 2025-01-08

### Added
- **Zombie Process Protection**: `unref()` on background timers
- **Atomic File Writes**: temp-file-then-rename pattern
- **Mutex Lock**: Prevents concurrent Chrome token extraction
- **Platform Detection**: `IS_MACOS` check for osascript features
- **Robust Boolean Parsing**: `parseBool()` handles LLM input variations
- `isAutoRefreshAvailable()` export for platform checks
- `scripts/verify-v106.js` verification script
- Background token health monitoring (every 4 hours)

### Changed
- DM cache uses atomic writes
- `handleRefreshTokens` returns helpful message on non-macOS

### Fixed
- Process no longer hangs after MCP transport closes
- No more `.tmp` file artifacts on crash
- Race conditions in token refresh eliminated

## [1.0.5] - 2025-01-07

### Added
- LRU user cache with TTL (500 users, 1-hour expiry)
- Network error retry with exponential backoff + jitter
- Token health monitoring with age warnings
- `slack_token_status` tool for detailed diagnostics
- `slack_list_users` with pagination (500+ users supported)

### Changed
- Improved error messages for token expiration
- Better rate limit handling

## [1.0.0] - 2025-01-06

### Added
- Initial release
- MCP server with stdio transport
- Web UI with REST API
- 10 Slack tools:
  - `slack_health_check`
  - `slack_refresh_tokens`
  - `slack_list_conversations`
  - `slack_conversations_history`
  - `slack_get_full_conversation`
  - `slack_search_messages`
  - `slack_send_message`
  - `slack_get_thread`
  - `slack_users_info`
  - `slack_list_users`
- Browser token extraction (macOS)
- Multi-layer token persistence (env, file, keychain)
- Auto-refresh from Chrome

[Unreleased]: https://github.com/jtalk22/slack-mcp-server/compare/v5.8.1...HEAD
[5.8.1]: https://github.com/jtalk22/slack-mcp-server/compare/v5.8.0...v5.8.1
[5.8.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.7.2...v5.8.0
[5.7.2]: https://github.com/jtalk22/slack-mcp-server/compare/v5.7.1...v5.7.2
[5.7.1]: https://github.com/jtalk22/slack-mcp-server/compare/v5.7.0...v5.7.1
[5.7.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.6.0...v5.7.0
[5.6.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.5.2...v5.6.0
[5.5.2]: https://github.com/jtalk22/slack-mcp-server/compare/v5.5.1...v5.5.2
[5.5.1]: https://github.com/jtalk22/slack-mcp-server/compare/v5.5.0...v5.5.1
[5.5.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.4.0...v5.5.0
[5.4.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.3.0...v5.4.0
[5.3.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.2.1...v5.3.0
[5.2.1]: https://github.com/jtalk22/slack-mcp-server/compare/v5.2.0...v5.2.1
[5.2.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.1.0...v5.2.0
[5.1.0]: https://github.com/jtalk22/slack-mcp-server/compare/v5.0.1...v5.1.0
[5.0.1]: https://github.com/jtalk22/slack-mcp-server/compare/v5.0.0...v5.0.1
[5.0.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.9.0...v5.0.0
[4.9.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.8.0...v4.9.0
[4.8.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.7.0...v4.8.0
[4.7.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.6.2...v4.7.0
[4.6.2]: https://github.com/jtalk22/slack-mcp-server/compare/v4.6.1...v4.6.2
[4.6.1]: https://github.com/jtalk22/slack-mcp-server/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.5.0...v4.6.0
[4.5.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.4.3...v4.5.0
[4.4.3]: https://github.com/jtalk22/slack-mcp-server/compare/v4.4.2...v4.4.3
[4.4.2]: https://github.com/jtalk22/slack-mcp-server/compare/v4.4.1...v4.4.2
[4.4.1]: https://github.com/jtalk22/slack-mcp-server/compare/v4.4.0...v4.4.1
[4.4.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.2.2...v4.3.0
[4.2.2]: https://github.com/jtalk22/slack-mcp-server/compare/v4.2.1...v4.2.2
[4.2.1]: https://github.com/jtalk22/slack-mcp-server/compare/v4.2.0...v4.2.1
[4.2.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.1.2...v4.2.0
[4.1.2]: https://github.com/jtalk22/slack-mcp-server/compare/v4.1.1...v4.1.2
[4.1.1]: https://github.com/jtalk22/slack-mcp-server/compare/v4.1.0...v4.1.1
[4.1.0]: https://github.com/jtalk22/slack-mcp-server/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/jtalk22/slack-mcp-server/compare/v3.2.5...v4.0.0
[3.2.4]: https://github.com/jtalk22/slack-mcp-server/compare/v3.2.3...v3.2.4
[3.2.0]: https://github.com/jtalk22/slack-mcp-server/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/jtalk22/slack-mcp-server/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/jtalk22/slack-mcp-server/compare/v2.0.0...v3.0.0
[2.0.0]: https://github.com/jtalk22/slack-mcp-server/compare/v1.2.4...v2.0.0
[1.2.4]: https://github.com/jtalk22/slack-mcp-server/compare/v1.2.3...v1.2.4
[1.2.3]: https://github.com/jtalk22/slack-mcp-server/compare/v1.2.2...v1.2.3
[1.2.2]: https://github.com/jtalk22/slack-mcp-server/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/jtalk22/slack-mcp-server/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.9...v1.2.0
[1.1.7]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.6...v1.1.7
[1.1.6]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.5...v1.1.6
[1.1.5]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.4...v1.1.5
[1.1.4]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.2...v1.1.4
[1.1.2]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/jtalk22/slack-mcp-server/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/jtalk22/slack-mcp-server/compare/v1.0.6...v1.1.0
[1.0.6]: https://github.com/jtalk22/slack-mcp-server/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/jtalk22/slack-mcp-server/compare/v1.0.0...v1.0.5
[1.0.0]: https://github.com/jtalk22/slack-mcp-server/releases/tag/v1.0.0
