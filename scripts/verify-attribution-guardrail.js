#!/usr/bin/env node

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const WORKFLOW_PATH = resolve(ROOT, ".github", "workflows", "attribution-guardrail.yml");
const REPORT_PATH = resolve(ROOT, "output", "release-health", "attribution-guardrail-check.md");

const workflow = readFileSync(WORKFLOW_PATH, "utf8");
const script = readFileSync(resolve(ROOT, "scripts", "check-owner-attribution.sh"), "utf8");

const checks = [
  {
    name: "Dependabot actor skip",
    ok: workflow.includes("github.actor != 'dependabot[bot]'"),
    details: "Job must skip when the workflow actor is Dependabot.",
  },
  {
    name: "Dependabot PR author skip",
    ok: workflow.includes("github.event.pull_request.user.login != 'dependabot[bot]'"),
    details: "Job must skip pull requests authored by Dependabot.",
  },
  {
    name: "Main push trigger",
    ok: /on:\s*\n\s*push:\s*\n\s*branches:\s*\[main\]/m.test(workflow),
    details: "Workflow must still run on pushes to main.",
  },
  {
    name: "Main PR trigger",
    ok: /pull_request:\s*\n\s*branches:\s*\[main\]/m.test(workflow),
    details: "Workflow must still run on pull requests targeting main.",
  },
  {
    name: "Owner attribution step present",
    ok: workflow.includes("bash scripts/check-owner-attribution.sh"),
    details: "Workflow must keep the owner-attribution enforcement step.",
  },
  // The rule since 2026-11-29: people are credited, an assistant, an agent or a
  // bot never is. These keep an edit from dropping either half without notice.
  {
    name: "Agents refused as author",
    ok: script.includes("is_agent_identity") && script.includes("is_allowed_contributor_author"),
    details: "The script must still tell a person from an assistant, an agent or a bot before accepting an author.",
  },
  {
    name: "Agents refused in trailers",
    ok: script.includes("agent_trailer_lines") && /co-authored-by\|signed-off-by/.test(script),
    details: "Co-authored-by, Signed-off-by and similar trailers must still be checked for who they name.",
  },
  {
    name: "Tool names refused in commit messages",
    ok: /BANNED_REGEX='[^']*generated with[^']*claude[^']*copilot/.test(script),
    details: "The commit-message marker list must still be enforced.",
  },
  {
    name: "Policy test present",
    ok: (() => {
      try {
        return readFileSync(resolve(ROOT, "test", "attribution-policy.test.js"), "utf8").includes("check-owner-attribution.sh");
      } catch {
        return false;
      }
    })(),
    details: "test/attribution-policy.test.js must exist and run the real script.",
  },
];

const lines = [
  "# Attribution Guardrail Regression Check",
  "",
  `- Generated: ${new Date().toISOString()}`,
  "",
  "| Check | Status | Details |",
  "|---|---|---|",
  ...checks.map((check) => `| ${check.name} | ${check.ok ? "pass" : "fail"} | ${check.details} |`),
  "",
];

mkdirSync(dirname(REPORT_PATH), { recursive: true });
writeFileSync(REPORT_PATH, `${lines.join("\n")}\n`, "utf8");
console.log(`Wrote ${REPORT_PATH}`);

if (checks.some((check) => !check.ok)) {
  process.exit(1);
}
