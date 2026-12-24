# Write Governance & Security Controls

For vulnerability reporting and supported release lines, see the repository [Security Policy](../.github/SECURITY.md).

## Local Write Controls (`@jtalk22/slack-mcp`)

Because Slack channels and Slack Connect threads mix trusted teammate messages with external guests, webhooks, and bots inside the calling model's context window, the local server layers four operator-controlled boundaries:

1. **Read-Only Mode (`--read-only` / `SLACK_MCP_READ_ONLY=1`):** Unregisters all 7 write-path tools from `tools/list` and refuses them at dispatch (`code: "read_only"`).
2. **Conversation Write Allowlist (`SLACK_MCP_WRITE_CHANNELS`):** Restricts all write tools to an explicit comma-separated allowlist of conversation or user IDs (`C…`, `D…`, `G…`, `U…`), refusing unlisted targets before any Slack API call leaves the machine.
3. **Drafts Before Sends (`--draft-writes` / `SLACK_MCP_DRAFT_WRITES=1` and `draft_only: true`):**
   - Per-call `draft_only: true` on `slack_send_message` (for top-level posts or `thread_ts` / message-link thread replies) resolves the destination, summarizes session author and untrusted-context provenance, and returns a verified outbound receipt (`status: "draft_staged"`, `draft_staged: true`, `writes_performed: 0`, `formatted_text`) without calling `chat.postMessage` or opening new DMs.
   - Process-wide `--draft-writes` (or `SLACK_MCP_DRAFT_WRITES=1`) enforces draft staging as an asymmetric operator floor: even if a prompt-injected model passes `draft_only: false`, zero live messages are posted (`writes_performed: 0`).
4. **Provenance Labels & Strict Hold (`SLACK_MCP_PROVENANCE=strict`):** Stamps `origin` (`self`, `internal`, `external`, `bot`, `unknown`) and `author_trusted` on read messages, holds live writes once outside-authored text enters the session, and tracks counts in `slack_session_report` (`messages_read`, `untrusted_messages_read`, `writes_attempted`, `writes_held`, `writes_refused`, `drafts_staged`).

## Local `--draft-writes` vs. Hosted Safeguard Out-of-Band Gates

| Control | Local CLI (`--draft-writes` / `draft_only: true`) | Hosted Safeguard ([`mcp.revasserlabs.com`](https://mcp.revasserlabs.com/security?utm_source=docs_security&utm_medium=github)) |
| :--- | :--- | :--- |
| **How outbound sends pause** | Stages a verified JSON draft receipt (`writes_performed: 0, draft_staged: true`) locally; never posts to Slack | Intercepts agent writes into `pending_approvals` and DMs a human approver an out-of-band Slack Block Kit `[Approve & Post]` / `[Reject]` card |
| **Who releases the send** | Operator reviews the staged draft in their MCP client and posts manually (or restarts without `--draft-writes`) | Executes **only** after an `X-Slack-Signature`-verified human click on Slack's interactivity callback (`confirm_untrusted_context` cannot release it) |
| **Audit receipt** | In-process `slack_session_report` counters (no message text persisted) | P-256 cryptographically signed `audit_ledger` receipt binding approver identity, payload hash, and execution timestamp |
