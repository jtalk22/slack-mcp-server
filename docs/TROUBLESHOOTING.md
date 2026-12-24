# Troubleshooting Guide

Common issues and their solutions.

---

## Install Flow Sanity Check

If first-run setup is failing, validate command resolution in a clean directory:

```bash
tmpdir="$(mktemp -d)"
cd "$tmpdir"
npx -y @jtalk22/slack-mcp --version
npx -y @jtalk22/slack-mcp --help
npx -y @jtalk22/slack-mcp --doctor
```

Expected:
- `--version` and `--help` exit `0`
- `--doctor` exits with one of:
  - `0` ready
  - `1` missing credentials
  - `2` invalid/expired credentials
  - `3` connectivity/runtime issue
- `--status` is read-only and never attempts Chrome extraction.

If `--version` fails here, the issue is install/runtime path, not Slack credentials.

---

## Hosted Version

The hosted version is live at [mcp.revasserlabs.com](https://mcp.revasserlabs.com/?utm_source=troubleshooting&utm_medium=github). It connects through official 1-click read-only Slack OAuth (with optional scheduled posting and legacy session fallback), runs saved profiles on Cloudflare's edge schedule, and delivers the brief while your laptop is closed — with zero background Node processes or cron jobs on your computer. Its plans, prices and limits are on its [pricing page](https://mcp.revasserlabs.com/pricing?utm_source=troubleshooting&utm_medium=github), the one place they are kept current.

The OSS package keeps the local-machine path and ships no placeholder tools: every tool it advertises runs on your machine.

---

## DMs Not Showing Up

**Symptom:** `slack_list_conversations` returns channels but no DMs.

**Cause:** Slack's `conversations.list` API doesn't return IMs when using xoxc browser tokens.

**Solution:** This is handled automatically. The server discovers DMs by calling `conversations.open` for each user in your workspace. This happens in `lib/handlers.js`.

If DMs still don't appear:
1. Check you're requesting the right types: `slack_list_conversations types=im,mpim`
2. Verify the user exists: `slack_list_users`

---

## Rate Limiting Errors

**Symptom:** `{"error":"ratelimited"}` in API responses.

**Cause:** Slack limits API calls, especially when listing many users/DMs.

**Solution:** The client (`lib/slack-client.js`) implements automatic retry with exponential backoff:
- First retry: Wait 5 seconds
- Second retry: Wait 10 seconds
- Third retry: Wait 15 seconds

If you still hit limits, reduce batch sizes:
```
slack_list_conversations limit=50
```

---

## Token Expiration

This section is about a browser session. An app token from [your own Slack app](SETUP.md#your-own-slack-app) does not expire; see [App token errors](#app-token-errors).

**Symptom:** `invalid_auth` or `token_expired` errors.

**Cause:** Slack rotated or revoked the browser session. How long one lasts varies; on one real workspace a credential stayed valid for over 90 days, and yours may rotate sooner.

**Solution:** The server has 4 layers of token recovery:

1. **Environment variables** - From MCP config (Claude Desktop)
2. **Token file** - `~/.slack-mcp-tokens.json`
3. **macOS Keychain** - Encrypted persistent storage
4. **Chrome auto-extraction** - Fallback when all else fails

**To refresh tokens:**
```bash
# Option 1: In Claude Code/Desktop
slack_refresh_tokens

# Option 2: Package setup wizard
npx -y @jtalk22/slack-mcp --setup

# Option 3: Diagnostics check
npx -y @jtalk22/slack-mcp --doctor

# Option 4: Chrome extraction only, no prompts
npx -y @jtalk22/slack-mcp --refresh-tokens

# Option 5: Read-only credential check (never extracts from Chrome)
npx -y @jtalk22/slack-mcp --status
```

`--setup` extracts from Chrome and falls back to manual entry if that finds nothing. `--refresh-tokens` does the extraction alone and prints the reason code when it fails.

From a git checkout the same work is `npm run tokens:auto`, `npm run tokens:refresh`, and `npm run tokens:status`. Those scripts do not exist for an `npx` install.

When a call fails on an expired session, the error lists these refresh steps. The full message appears once an hour per process. Later failures in that hour get one line, so an agent retrying in a loop is not flooded. Because Hosted Cloud ([`mcp.revasserlabs.com/setup`](https://mcp.revasserlabs.com/setup?utm_source=troubleshooting&utm_medium=github)) connects via 1-click read-only Slack OAuth (with no local browser-cookie rotation) and delivers scheduled 8am push briefs while your laptop is closed, the error also includes that option after the local refresh steps; `SLACK_MCP_NO_UPSELL=1` suppresses that offer and keeps only the local refresh steps.

---

## Web Server Issues

### Server Stops When Terminal Closes

**Solution:** Use LaunchAgent for persistence:

```bash
# Create LaunchAgent
cat > ~/Library/LaunchAgents/com.slack-web-api.plist << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.slack-web-api</string>
    <key>ProgramArguments</key>
    <array>
        <string>/opt/homebrew/bin/node</string>
        <string>/Users/YOUR_USERNAME/slack-mcp-server/src/web-server.js</string>
    </array>
    <key>WorkingDirectory</key>
    <string>/Users/YOUR_USERNAME/slack-mcp-server</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
</dict>
</plist>
EOF

launchctl load ~/Library/LaunchAgents/com.slack-web-api.plist
```

### API Key Invalid

The web server generates a unique API key on first run, stored in `~/.slack-mcp-api-key`.

The key is printed to the console when you start the server:
```
Dashboard: http://localhost:3000/?key=smcp_xxxxxxxxxxxx
API Key:   smcp_xxxxxxxxxxxx
```

You can also set a custom key:
```bash
SLACK_API_KEY=your-custom-key npx -y @jtalk22/slack-mcp web
```

### Can't Connect to localhost:3000

Check if the server is running:
```bash
# Get your API key from ~/.slack-mcp-api-key
curl http://localhost:3000/health -H "Authorization: Bearer $(cat ~/.slack-mcp-api-key)"
```

Check LaunchAgent status:
```bash
launchctl list | grep slack-web-api
```

Check logs:
```bash
cat /tmp/slack-web-api.log
cat /tmp/slack-web-api.error.log
```

### Hosted HTTP `/mcp` Returns 503 or 401

If you run `node src/server-http.js`, `/mcp` is protected by default.

`503 http_auth_token_missing` means you did not set:

```bash
SLACK_MCP_HTTP_AUTH_TOKEN=change-this
```

`401 unauthorized` means your request is missing or using the wrong bearer token.

Example request:

```bash
curl http://localhost:3000/mcp \
  -H "Authorization: Bearer $SLACK_MCP_HTTP_AUTH_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0.0"}}}'
```

For local-only testing (not remote exposure), you can opt out:

```bash
SLACK_MCP_HTTP_INSECURE=1 node src/server-http.js
```

---

## Claude Desktop Issues

### Slack Tools Not Appearing

**Symptom:** Claude Desktop doesn't show Slack tools after adding config.

**Solutions:**

1. **Fully restart Claude Desktop:**
   - Cmd+Q (don't just close window)
   - Reopen the app

2. **Check config syntax:**
   ```bash
   cat ~/Library/Application\ Support/Claude/claude_desktop_config.json | python -m json.tool
   ```

3. **Check MCP logs:**
   ```bash
   cat ~/Library/Logs/Claude/mcp-server-slack.log
   ```

4. **Verify node path:**
   ```bash
   which node
   # Use this full path in config
   ```

### MCP Server Crashes on Start

**Check the log:**
```bash
tail -50 ~/Library/Logs/Claude/mcp-server-slack.log
```

**Common causes:**
- Node.js not found (use full path like `/opt/homebrew/bin/node`)
- Missing tokens in env section
- Invalid JSON syntax in config

---

## Chrome or Slack Desktop Extraction Fails

**Symptom:** `slack_refresh_tokens` returns "Could not extract tokens from Chrome or Slack Desktop"

**Requirements for the default path** (LevelDB — no AppleScript, no live tab):

1. Either Google Chrome (signed into `app.slack.com`) **or** the Slack desktop app (macOS Direct `~/Library/Application Support/Slack`, Mac App Store `~/Library/Containers/com.tinyspeck.slackmacgap/Data/Library/Application Support/Slack`, or Windows `%APPDATA%\Slack`)
2. Signed into Slack at least once so the session exists on disk

Neither Chrome nor Slack Desktop needs to be running. The token is read from on-disk Local Storage and the cookie from the Cookies database (`Chrome Safe Storage` or `Slack Safe Storage` on macOS; DPAPI `v10` on Windows). Set `SLACK_MCP_EXTRACTION_SOURCE=auto|chrome|slack-desktop` (default `auto` tries Chrome then Slack Desktop) or `SLACK_MCP_DESKTOP_DATA_DIR` to point at a non-standard Slack Desktop data directory.

**Additional requirements for the Chrome AppleScript fallback**, used only on macOS when no Chrome profile has a cached token on disk, or when forced with `SLACK_MCP_EXTRACTION_MODE=applescript`:

3. Chrome running with a live Slack tab at `app.slack.com` (not the desktop app)
4. In the Chrome menu, enable `View > Developer > Allow JavaScript from Apple Events`
5. Automation permission granted to the terminal running the command

Set `SLACK_MCP_EXTRACTION_MODE=leveldb` to skip the AppleScript fallback entirely.

**Read the reason code.** Every extraction failure names its stage. Find the `code` in the error and take that row — the instruction for one code never applies to another:

| Code | Meaning | Fix |
|------|---------|-----|
| `extraction_failed_all_paths` | No Chrome profile yielded both a cookie and a token | Sign in to Slack at app.slack.com in Chrome once, then retry |
| `leveldb_no_matching_profile` | Same, with `SLACK_MCP_EXTRACTION_MODE=leveldb` | Sign in to Slack at app.slack.com in Chrome once, then retry. `SLACK_MCP_CHROME_PROFILE` pins one profile |
| `no_chrome_profiles` | No Chrome profile directories found | Set `SLACK_MCP_CHROME_USER_DATA_DIR` to the Chrome user-data directory on this machine |
| `apple_events_javascript_disabled` | The AppleScript fallback ran and Chrome refused it | In Chrome: `View > Developer > Allow JavaScript from Apple Events`, then retry. Or set `SLACK_MCP_EXTRACTION_MODE=leveldb` to skip AppleScript |
| `chrome_not_ready` | AppleScript found Chrome not running or with no windows | Open Google Chrome with a Slack tab at app.slack.com, then retry |
| `chrome_extraction_timeout` | The AppleScript token read timed out | Open Slack in Chrome, then retry |
| `keychain_access_denied` | Chrome's Safe Storage key was refused | Grant this terminal Full Disk Access in System Settings → Privacy & Security, then retry |
| `keychain_timeout` | The Safe Storage key lookup exceeded the timeout | Unlock the macOS Keychain and retry, or raise `SLACK_MCP_KEYCHAIN_TIMEOUT_MS` (default 15000) |
| `keychain_lookup_failed` | The Keychain refused the Safe Storage key | Unlock the macOS Keychain and allow this terminal Keychain access in System Settings → Privacy & Security |
| `dpapi_timeout` | Windows PowerShell DPAPI decryption exceeded the timeout | Retry Chrome extraction, or raise `SLACK_MCP_KEYCHAIN_TIMEOUT_MS` (default 15000) |
| `dpapi_lookup_failed` | Could not read Chrome's DPAPI `encrypted_key` from `Local State` | Sign in to Slack at app.slack.com in Chrome as the current Windows user, then retry |
| `node_sqlite_unavailable` | Windows cookie query could not load `node:sqlite` or `sqlite3` | Run under Node.js 22.5+ (built-in `node:sqlite`) or install `sqlite3` on `PATH`, then retry |
| `app_bound_cookie` | Windows Chrome encrypted the Slack cookie with app-bound encryption (`v20`) | Paste `SLACK_COOKIE` manually, or connect via `npx -y @jtalk22/slack-mcp --setup app` |
| `applescript_unavailable` | `SLACK_MCP_EXTRACTION_MODE=applescript` was requested on Windows | Unset `SLACK_MCP_EXTRACTION_MODE` (or set `leveldb`) on Windows and retry |
| `auto_refresh_disabled` | `SLACK_NO_AUTO_REFRESH` is set, so the server does not read Chrome | Store credentials with `npx -y @jtalk22/slack-mcp --setup`, or unset `SLACK_NO_AUTO_REFRESH` |
| `unsupported_platform` | Not macOS or Windows | Enter the token manually, or set `SLACK_TOKEN` and `SLACK_COOKIE` in the environment |
| `chrome_extraction_failed` | Chrome returned an error that fits no case above | Read the `detail` field for the underlying Chrome error, then retry |
| `workspace_mismatch` | Extracted Chrome session belongs to a different workspace than `SLACK_MCP_TEAM_ID` | Sign in to the workspace matching `SLACK_MCP_TEAM_ID` in Chrome, then retry, or update `SLACK_MCP_TEAM_ID` |
| `workspace_auth_failed` | Slack rejected the Chrome candidate during workspace verification | Refresh Slack in Chrome and retry |
| `workspace_validation_failed` | Could not reach Slack to verify `SLACK_MCP_TEAM_ID` | Check network connectivity and retry |
| `slack_desktop_not_found` | Slack Desktop data directory was not found on disk | Install and sign in to the Slack desktop app, or set `SLACK_MCP_DESKTOP_DATA_DIR` to its data directory |
| `slack_desktop_no_session` | Slack Desktop directory exists but held no usable cookie + `xoxc-` token pair | Open the Slack desktop app and sign in once, then retry. Set `SLACK_MCP_EXTRACTION_SOURCE=chrome` to read Chrome instead |

The `detail` field of `extraction_failed_all_paths` and `leveldb_no_matching_profile` breaks the failure down per Chrome profile. Those per-profile reasons are:

| Reason | Meaning | Fix |
|--------|---------|-----|
| `no_cookie_db` | Profile has no Cookies database | Point `SLACK_MCP_CHROME_USER_DATA_DIR` / `SLACK_MCP_CHROME_PROFILE` at the right Chrome |
| `no_slack_cookie_row` | No Slack `d` cookie in that profile | Sign into app.slack.com in that Chrome profile |
| `no_xoxd_in_cookie` | The `d` cookie decrypted but holds no `xoxd-` value | Sign in to Slack again in that profile so a `xoxd-` cookie is issued |
| `cookie_query_timeout` | The `sqlite3` query exceeded its 5s timeout | Retry. The query runs against a copy in the temp directory, so Chrome being open is not the cause |
| `cookie_query_failed` | The `sqlite3` query returned an error | Confirm `sqlite3` is on `PATH`; the query reads a copy of the profile's Cookies database |
| `cookie_value_malformed` | The stored cookie value is under 4 bytes | Sign in to Slack again in that profile so the `d` cookie is written in full |
| `unsupported_cookie_format` | The cookie lacks Chrome's `v10` prefix | Only `v10` (AES-128-CBC) is decrypted — use manual token entry for that profile |
| `cookie_decrypt_failed` | Cookie wouldn't decrypt with the Safe Storage key | Chrome may have re-keyed — restart Chrome, sign into Slack again, retry |
| `cookie_extraction_failed` | The cookie read failed for an unclassified reason | Retry; if it persists, use manual token entry |
| `cookie ok, no cached xoxc token in LevelDB` | Cookie found but no cached token on disk | Open Slack in Chrome once so the token gets cached, or use AppleScript mode |

The Safe Storage key is looked up once per run and cached, so a failing Keychain produces one clear error — not a password prompt per profile.

---

## App token errors

These come from a user token (`xoxp-`, or rotating `xoxe.xoxp-`) made by [your own Slack app](SETUP.md#your-own-slack-app). A browser session never produces them.

### `missing_scope`

**Symptom:** a tool returns `code: "missing_scope"` with `needed` (the scope Slack named) and `provided` (the scopes the token has).

**Cause:** the app was created without a scope this call needs. The read-only app has no write scope on purpose, so a send, a reaction or a mark-as-read fails this way, and that is Slack holding the line.

**Fix:** in your app, open **OAuth & Permissions**, add the scope named in `needed` under **User Token Scopes**, and reinstall the app to your workspace. If Slack shows a new User OAuth Token afterwards, run `npx -y @jtalk22/slack-mcp --setup app` to store it. To start with the write scopes, run it with `--write`. `slack_health_check` lists every tool the token's scopes leave out before you hit one.

### `app_token_rejected`

**Symptom:** a tool returns `code: "app_token_rejected"`, with `slack_error` set to `invalid_auth`, `token_revoked`, `account_inactive`, `not_authed` or `token_expired`.

**Cause:** Slack no longer accepts the token. It does not expire, so the usual causes are that the app was uninstalled or deleted, its token was revoked, or the account was deactivated.

**Fix:** reinstall the app (**Install App**, then **Reinstall**), copy the User OAuth Token again, and run `npx -y @jtalk22/slack-mcp --setup app`. Nothing is refreshed from Chrome for an app token, by design: a browser session saved over it would change who this server acts as.

### `oauth_refresh_failed`

**Symptom:** a tool returns `code: "oauth_refresh_failed"` when using a rotating app token (`xoxe.xoxp-`).

**Cause:** Slack rejected the `oauth.v2.access` refresh grant (for example `invalid_refresh_token` if the single-use `xoxe-` refresh token was already spent outside this server, or `invalid_client_id`).

**Fix:** copy a fresh `xoxe.xoxp-` access token and `xoxe-` refresh token from your app's **OAuth & Permissions** page and run `npx -y @jtalk22/slack-mcp --setup app`, or update `SLACK_MCP_XOXP_TOKEN`, `SLACK_MCP_REFRESH_TOKEN`, and `SLACK_MCP_CLIENT_ID`.

### Unread counts look short

With an app token `slack_conversations_unreads` counts from message history, for at most 40 conversations unless `max_conversations` is raised (up to 100). Read `unreads_read` in the answer: it says how many conversations were checked and how many were not, and `all_clear` is true only when everything was checked and nothing is waiting. Unread thread replies and the mention badges in Slack's sidebar are not available to an app token.

---

## Why a browser session, or your own Slack app?

**Question:** Why not only a Slack app with OAuth?

**Answer:** Both are offered. A user token from your own Slack app reads your DMs, private channels and public channels as you, within the scopes you gave it, and it does not expire. The cost is setup, and in some workspaces an admin has to approve the app. The browser session needs no app and no approval and sees what you see in Slack's web interface, but Slack rotates it and macOS is the only platform that reads it automatically.

**Trade-offs:**

| | Browser session | Your own Slack app |
|---|---|---|
| Setup | None on macOS | About two minutes of clicks |
| Admin approval | None | Some workspaces require it |
| Lifetime | Rotates on Slack's schedule | Does not expire |
| Limits | Your own access | Your access and the app's scopes, enforced by Slack |
| Platforms | Automatic on macOS and Windows (DPAPI v10) | Any |
| Unread counts | Slack's own | Counted from history, capped |

---

## Getting Help

1. Check logs:
   - MCP: `~/Library/Logs/Claude/mcp-server-slack.log`
   - Web: `/tmp/slack-web-api.log`

2. Check the runtime and the credential in one pass:
   ```bash
   npx -y @jtalk22/slack-mcp --doctor
   ```

3. Verify the credential without touching Chrome:
   ```bash
   npx -y @jtalk22/slack-mcp --status
   ```

4. Start the server by hand. On stderr it prints the credential source, the
   active tool profile, and a `slack-mcp-server v… running` line; it then waits
   on stdin for an MCP client:
   ```bash
   npx -y @jtalk22/slack-mcp
   ```
