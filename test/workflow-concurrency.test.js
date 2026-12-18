/**
 * Workflow concurrency and deployment guardrail tests.
 *
 * GitHub Actions concurrency groups allow at most one running run and one
 * pending run per group. Any workflow that triggers on `push` to `main` and
 * shares a static or branch-wide concurrency group across `main` commits (even
 * with `cancel-in-progress: false`, or shared with `release` runs that set
 * `cancel-in-progress: true`) can cancel a `main` push run and leave a red `✖`
 * on the commit badge (e.g. v5.7.0 run 49038888762).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const WORKFLOWS_DIR = join(ROOT, ".github", "workflows");

function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line.trimEnd();
}

function unquote(raw) {
  const s = String(raw || "").trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseLines(yamlText) {
  const out = [];
  for (const raw of String(yamlText || "").split(/\r?\n/)) {
    const cleaned = stripYamlComment(raw);
    if (!cleaned.trim()) continue;
    const indent = cleaned.match(/^ */)[0].length;
    out.push({ indent, text: cleaned.trim() });
  }
  return out;
}

function collectBlock(lines, startIndex) {
  const parentIndent = lines[startIndex].indent;
  const block = [];
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    if (lines[i].indent <= parentIndent) break;
    block.push({ index: i, ...lines[i] });
  }
  return block;
}

function parseFlowConcurrency(flowText) {
  const inner = flowText.trim().replace(/^\{|\}$/g, "");
  const out = { group: "", cancelInProgress: "" };
  for (const part of inner.split(",")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const k = part.slice(0, colon).trim();
    const v = unquote(part.slice(colon + 1));
    if (k === "group") out.group = v;
    if (k === "cancel-in-progress") out.cancelInProgress = v;
  }
  return out;
}

function parseConcurrencyAt(lines, index, scope) {
  const line = lines[index].text;
  const rest = line.slice("concurrency:".length).trim();
  if (rest) {
    if (rest.startsWith("{")) {
      return { scope, ...parseFlowConcurrency(rest) };
    }
    return { scope, group: unquote(rest), cancelInProgress: "" };
  }
  const block = collectBlock(lines, index);
  const childIndent = block[0]?.indent;
  let group = "";
  let cancelInProgress = "";
  for (let b = 0; b < block.length; b += 1) {
    const entry = block[b];
    if (entry.indent !== childIndent) continue;
    if (entry.text.startsWith("group:")) {
      group = unquote(entry.text.slice("group:".length));
    } else if (entry.text.startsWith("cancel-in-progress:")) {
      cancelInProgress = unquote(entry.text.slice("cancel-in-progress:".length));
    }
  }
  return { scope, group, cancelInProgress };
}

export function triggersOnMainPush(yamlText) {
  const lines = parseLines(yamlText);
  const onIdx = lines.findIndex((l) => l.indent === 0 && (l.text === "on:" || l.text.startsWith("on:")));
  if (onIdx === -1) return false;

  const onRest = lines[onIdx].text.slice("on:".length).trim();
  if (onRest) {
    if (onRest === "push") return true;
    if (onRest.startsWith("[")) {
      const events = onRest.replace(/^\[|\]$/g, "").split(",").map((s) => unquote(s));
      return events.includes("push");
    }
    if (onRest.startsWith("{")) {
      if (!/\bpush\s*:/.test(onRest)) return false;
      const hasTagsOnly = /\btags\s*:/.test(onRest) && !/\bbranches\s*:/.test(onRest);
      if (hasTagsOnly) return false;
      const branchesMatch = onRest.match(/\bbranches\s*:\s*\[([^\]]*)\]/);
      if (branchesMatch) {
        const branches = branchesMatch[1].split(",").map((b) => unquote(b));
        return branches.some((b) => b === "main" || b === "*" || b === "**");
      }
      return true;
    }
    return false;
  }

  const onBlock = collectBlock(lines, onIdx);
  if (onBlock.length === 0) return false;
  const eventIndent = onBlock[0].indent;
  const pushEntry = onBlock.find(
    (e) => e.indent === eventIndent && (e.text === "push:" || e.text.startsWith("push:"))
  );
  if (!pushEntry) return false;

  const pushRest = pushEntry.text.slice("push:".length).trim();
  if (pushRest.startsWith("{")) {
    const hasTagsOnly = /\btags\s*:/.test(pushRest) && !/\bbranches\s*:/.test(pushRest);
    if (hasTagsOnly) return false;
    const branchesMatch = pushRest.match(/\bbranches\s*:\s*\[([^\]]*)\]/);
    if (branchesMatch) {
      const branches = branchesMatch[1].split(",").map((b) => unquote(b));
      return branches.some((b) => b === "main" || b === "*" || b === "**");
    }
    return true;
  }

  const pushBlock = collectBlock(lines, pushEntry.index);
  if (pushBlock.length === 0) return true; // bare `push:` matches all branches including main

  const filterIndent = pushBlock[0].indent;
  let hasBranches = false;
  let hasTags = false;
  const branches = [];
  const branchesIgnore = [];

  for (let i = 0; i < pushBlock.length; i += 1) {
    const entry = pushBlock[i];
    if (entry.indent !== filterIndent) continue;
    if (entry.text.startsWith("tags:") || entry.text.startsWith("tags-ignore:")) {
      if (entry.text.startsWith("tags:")) hasTags = true;
    } else if (entry.text.startsWith("branches:")) {
      hasBranches = true;
      const rest = entry.text.slice("branches:".length).trim();
      if (rest.startsWith("[")) {
        branches.push(...rest.replace(/^\[|\]$/g, "").split(",").map((b) => unquote(b)).filter(Boolean));
      } else {
        const sub = collectBlock(lines, entry.index);
        for (const item of sub) {
          if (item.text.startsWith("-")) {
            branches.push(unquote(item.text.slice(1)));
          }
        }
      }
    } else if (entry.text.startsWith("branches-ignore:")) {
      const rest = entry.text.slice("branches-ignore:".length).trim();
      if (rest.startsWith("[")) {
        branchesIgnore.push(...rest.replace(/^\[|\]$/g, "").split(",").map((b) => unquote(b)).filter(Boolean));
      } else {
        const sub = collectBlock(lines, entry.index);
        for (const item of sub) {
          if (item.text.startsWith("-")) {
            branchesIgnore.push(unquote(item.text.slice(1)));
          }
        }
      }
    }
  }

  if (branchesIgnore.includes("main")) return false;
  if (hasBranches) {
    return branches.some((b) => b === "main" || b === "*" || b === "**");
  }
  if (hasTags) {
    // `push: { tags: [...] }` without `branches:` only runs on tag pushes.
    return false;
  }
  return true;
}

export function extractConcurrencyConfigs(yamlText) {
  const lines = parseLines(yamlText);
  const configs = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].indent === 0 && (lines[i].text === "concurrency:" || lines[i].text.startsWith("concurrency:"))) {
      configs.push(parseConcurrencyAt(lines, i, "workflow"));
    }
  }

  const jobsIdx = lines.findIndex((l) => l.indent === 0 && l.text === "jobs:");
  if (jobsIdx !== -1) {
    const jobsBlock = collectBlock(lines, jobsIdx);
    const jobIndent = jobsBlock[0]?.indent;
    for (const entry of jobsBlock) {
      if (entry.indent !== jobIndent || !entry.text.endsWith(":")) continue;
      const jobId = entry.text.slice(0, -1).trim();
      const jobChildren = collectBlock(lines, entry.index);
      const propIndent = jobChildren[0]?.indent;
      for (const child of jobChildren) {
        if (child.indent === propIndent && (child.text === "concurrency:" || child.text.startsWith("concurrency:"))) {
          configs.push(parseConcurrencyAt(lines, child.index, `jobs.${jobId}`));
        }
      }
    }
  }

  return configs;
}

export function validateWorkflowConcurrency(filename, yamlText) {
  if (!triggersOnMainPush(yamlText)) {
    return [];
  }

  const errors = [];
  for (const cfg of extractConcurrencyConfigs(yamlText)) {
    if (!cfg.group) {
      errors.push(`${filename} (${cfg.scope}): concurrency block is missing a non-empty group`);
      continue;
    }
    if (!/\bgithub\.sha\b/.test(cfg.group)) {
      errors.push(
        `${filename} (${cfg.scope}): main-push concurrency group "${cfg.group}" must key main pushes by github.sha (or omit concurrency) so queued/release runs cannot cancel main commit checks`
      );
    }
    const cip = cfg.cancelInProgress.toLowerCase();
    if (cip === "true" || cip === "${{ true }}") {
      errors.push(
        `${filename} (${cfg.scope}): main-push concurrency must not set unconditional cancel-in-progress: true`
      );
    }
  }

  return errors;
}

test("every .github/workflows workflow preserves per-commit main push checks without concurrency cancellation", () => {
  const files = readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml")).sort();
  assert.ok(files.length >= 8, "expected repository workflows to be discovered");

  const allErrors = [];
  let mainPushCount = 0;
  for (const file of files) {
    const text = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
    if (triggersOnMainPush(text)) mainPushCount += 1;
    allErrors.push(...validateWorkflowConcurrency(file, text));
  }

  assert.ok(mainPushCount >= 4, `expected at least 4 main-push workflows, found ${mainPushCount}`);
  assert.deepEqual(allErrors, []);
});

test("validateWorkflowConcurrency rejects unsafe workflow-level and job-level concurrency on main-push workflows", () => {
  // 1. Static workflow-level group shared between main push and release (the v5.7.0 run 49038888762 bug)
  const staticMainGroup = `
name: Live Browser Smoke
on:
  push:
    branches: [main]
  release:
    types: [published]
concurrency:
  group: live-browser-smoke-main
  cancel-in-progress: \${{ github.event_name == 'release' }}
jobs:
  smoke:
    runs-on: ubuntu-latest
`;
  assert.equal(validateWorkflowConcurrency("live-browser-smoke.yml", staticMainGroup).length, 1);

  // 2. Branch-ref workflow-level group without github.sha (drops pending main commits on 3+ rapid merges)
  const branchRefGroup = `
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
concurrency:
  group: ci-\${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.ref != 'refs/heads/main' }}
jobs:
  test:
    runs-on: ubuntu-latest
`;
  assert.equal(validateWorkflowConcurrency("ci.yml", branchRefGroup).length, 1);

  // 3. Bare string shorthand concurrency on bare push workflow
  const shorthandGroup = `
name: Quick Check
on: [push, pull_request]
concurrency: quick-check-group
jobs:
  check:
    runs-on: ubuntu-latest
`;
  assert.equal(validateWorkflowConcurrency("quick.yml", shorthandGroup).length, 1);

  // 4. Unconditional cancel-in-progress: true even when github.sha is present
  const unconditionalCancel = `
name: CI
on:
  push:
    branches: [main]
concurrency:
  group: ci-\${{ github.sha }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-latest
`;
  assert.equal(validateWorkflowConcurrency("ci.yml", unconditionalCancel).length, 1);

  // 5. Job-level concurrency violation inside jobs.<id>.concurrency
  const jobLevelViolation = `
name: Deploy Check
on:
  push:
    branches:
      - main
jobs:
  verify:
    runs-on: ubuntu-latest
    concurrency:
      group: verify-\${{ github.ref }}
      cancel-in-progress: false
`;
  const jobErrors = validateWorkflowConcurrency("deploy-check.yml", jobLevelViolation);
  assert.equal(jobErrors.length, 1);
  assert.match(jobErrors[0], /jobs\.verify/);

  // 6. Tag-only push workflow and PR-only workflow are allowed to use non-SHA concurrency
  const tagOnly = `
name: Docker
on:
  push:
    tags:
      - 'v*'
concurrency:
  group: docker-\${{ github.ref }}
jobs:
  build:
    runs-on: ubuntu-latest
`;
  assert.deepEqual(validateWorkflowConcurrency("docker.yml", tagOnly), []);

  const prOnly = `
name: PR Check
on:
  pull_request:
    branches: [main]
concurrency:
  group: pr-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  check:
    runs-on: ubuntu-latest
`;
  assert.deepEqual(validateWorkflowConcurrency("pr.yml", prOnly), []);
});

test("live-browser-smoke.yml and publish.yml keep deployment-wait and pure OIDC contracts intact", () => {
  const liveSmoke = readFileSync(join(WORKFLOWS_DIR, "live-browser-smoke.yml"), "utf8");
  assert.match(liveSmoke, /deployments:\s*read/, "live-browser-smoke.yml must grant deployments: read");
  assert.match(liveSmoke, /'docs\/assets\/\*\*'/, "live-browser-smoke.yml must watch docs/assets/**");
  assert.match(liveSmoke, /environment=github-pages/, "live-browser-smoke.yml must wait for github-pages deployment on push");

  const publish = readFileSync(join(WORKFLOWS_DIR, "publish.yml"), "utf8");
  assert.match(publish, /id-token:\s*write/, "publish.yml must retain id-token: write for npm OIDC");
  assert.doesNotMatch(publish, /NPM_TOKEN/, "publish.yml must not depend on an expiring NPM_TOKEN secret");
  assert.doesNotMatch(
    publish,
    /registry-url:/,
    "publish.yml must not set registry-url without NODE_AUTH_TOKEN (which writes an unset ${NODE_AUTH_TOKEN} into .npmrc)"
  );
});
