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

function splitTopLevelCommas(text) {
  const parts = [];
  let quote = null;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "{" || ch === "(" || ch === "[") depth += 1;
    else if (ch === "}" || ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseFlowConcurrency(flowText) {
  const inner = flowText.trim().replace(/^\{|\}$/g, "");
  const out = { group: "", cancelInProgress: "" };
  for (const part of splitTopLevelCommas(inner)) {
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

export function triggersOnReleaseOrTag(yamlText) {
  const lines = parseLines(yamlText);
  const onIdx = lines.findIndex((l) => l.indent === 0 && (l.text === "on:" || l.text.startsWith("on:")));
  if (onIdx === -1) return false;

  const onRest = lines[onIdx].text.slice("on:".length).trim();
  if (onRest) {
    if (onRest === "release") return true;
    if (onRest.startsWith("[")) {
      const events = onRest.replace(/^\[|\]$/g, "").split(",").map((s) => unquote(s));
      return events.includes("release");
    }
    if (onRest.startsWith("{")) {
      return /\brelease\s*:/.test(onRest) || /\btags\s*:/.test(onRest);
    }
    return false;
  }

  const onBlock = collectBlock(lines, onIdx);
  if (onBlock.length === 0) return false;
  const eventIndent = onBlock[0].indent;
  for (const entry of onBlock) {
    if (entry.indent === eventIndent && (entry.text === "release:" || entry.text.startsWith("release:"))) {
      return true;
    }
    if (entry.indent === eventIndent && (entry.text === "push:" || entry.text.startsWith("push:"))) {
      const pushRest = entry.text.slice("push:".length).trim();
      if (pushRest.startsWith("{") && /\btags\s*:/.test(pushRest)) return true;
      const pushBlock = collectBlock(lines, entry.index);
      if (pushBlock.some((p) => p.text.startsWith("tags:"))) return true;
    }
  }
  return false;
}

function tokenizeExpression(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    if (/\s/.test(expr[i])) {
      i += 1;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "&&" || two === "||") {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if (expr[i] === "!" || expr[i] === "(" || expr[i] === ")") {
      tokens.push({ type: expr[i], value: expr[i] });
      i += 1;
      continue;
    }
    if (expr[i] === "'" || expr[i] === '"') {
      const q = expr[i];
      i += 1;
      let val = "";
      let closed = false;
      while (i < expr.length) {
        if (q === "'" && expr[i] === "'" && expr[i + 1] === "'") {
          val += "'";
          i += 2;
          continue;
        }
        if (expr[i] === q) {
          closed = true;
          i += 1;
          break;
        }
        val += expr[i];
        i += 1;
      }
      if (!closed) return null;
      tokens.push({ type: "string", value: val });
      continue;
    }
    const numMatch = expr.slice(i).match(/^\d+(?:\.\d+)?/);
    if (numMatch) {
      tokens.push({ type: "number", value: Number(numMatch[0]) });
      i += numMatch[0].length;
      continue;
    }
    const idMatch = expr.slice(i).match(/^[A-Za-z_][A-Za-z0-9_.-]*/);
    if (idMatch) {
      tokens.push({ type: "ident", value: idMatch[0] });
      i += idMatch[0].length;
      continue;
    }
    return null;
  }
  return tokens;
}

function resolveContextPath(ctx, path) {
  let cur = ctx;
  for (const seg of path.split(".")) {
    if (cur == null || typeof cur !== "object" || !(seg in cur)) return "";
    cur = cur[seg];
  }
  return cur;
}

function evaluateGhaExpression(expr, ctx) {
  const tokens = tokenizeExpression(expr);
  if (!tokens || tokens.length === 0) return { ok: false, value: undefined };
  let pos = 0;

  function parseOr() {
    let left = parseAnd();
    while (pos < tokens.length && tokens[pos].type === "op" && tokens[pos].value === "||") {
      pos += 1;
      const right = parseAnd();
      left = Boolean(left) ? left : right;
    }
    return left;
  }

  function parseAnd() {
    let left = parseEq();
    while (pos < tokens.length && tokens[pos].type === "op" && tokens[pos].value === "&&") {
      pos += 1;
      const right = parseEq();
      left = Boolean(left) ? right : left;
    }
    return left;
  }

  function parseEq() {
    let left = parseUnary();
    while (
      pos < tokens.length &&
      tokens[pos].type === "op" &&
      (tokens[pos].value === "==" || tokens[pos].value === "!=")
    ) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parseUnary();
      const eq =
        typeof left === "string" && typeof right === "string"
          ? left.toLowerCase() === right.toLowerCase()
          : left === right;
      left = op === "==" ? eq : !eq;
    }
    return left;
  }

  function parseUnary() {
    if (pos < tokens.length && tokens[pos].type === "!") {
      pos += 1;
      return !Boolean(parseUnary());
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = tokens[pos];
    if (!tok) throw new Error("unexpected end of expression");
    if (tok.type === "(") {
      pos += 1;
      const inner = parseOr();
      if (!tokens[pos] || tokens[pos].type !== ")") throw new Error("unclosed (");
      pos += 1;
      return inner;
    }
    pos += 1;
    if (tok.type === "string" || tok.type === "number") return tok.value;
    if (tok.type === "ident") {
      const lower = tok.value.toLowerCase();
      if (lower === "true") return true;
      if (lower === "false") return false;
      if (lower === "null") return null;
      return resolveContextPath(ctx, tok.value);
    }
    throw new Error(`unexpected token ${tok.type}`);
  }

  try {
    const value = parseOr();
    if (pos !== tokens.length) return { ok: false, value: undefined };
    return { ok: true, value };
  } catch {
    return { ok: false, value: undefined };
  }
}

function evaluateGroupTemplate(template, ctx) {
  let ok = true;
  const rendered = String(template).replace(/\$\{\{([\s\S]*?)\}\}/g, (_m, inner) => {
    const res = evaluateGhaExpression(inner, ctx);
    if (!res.ok) {
      ok = false;
      return "";
    }
    return String(res.value ?? "");
  });
  return { ok, value: rendered };
}

function evaluateCancelInProgress(raw, ctx) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { ok: true, value: false };
  const lower = trimmed.toLowerCase();
  if (lower === "true") return { ok: true, value: true };
  if (lower === "false") return { ok: true, value: false };
  const singleExpr = trimmed.match(/^\$\{\{([\s\S]*?)\}\}$/);
  if (singleExpr) {
    const res = evaluateGhaExpression(singleExpr[1], ctx);
    return { ok: res.ok, value: Boolean(res.value) };
  }
  const tpl = evaluateGroupTemplate(trimmed, ctx);
  return { ok: tpl.ok, value: tpl.value.trim().toLowerCase() === "true" };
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

  const alsoTriggersReleaseOrTag = triggersOnReleaseOrTag(yamlText);
  const shaA = "1111111111111111111111111111111111111111";
  const shaB = "2222222222222222222222222222222222222222";
  const ctxMainA = {
    github: { workflow: filename, ref: "refs/heads/main", ref_name: "main", sha: shaA, event_name: "push" },
  };
  const ctxMainB = {
    github: { workflow: filename, ref: "refs/heads/main", ref_name: "main", sha: shaB, event_name: "push" },
  };
  const ctxReleaseSameSha = {
    github: { workflow: filename, ref: "refs/tags/v5.8.0", ref_name: "v5.8.0", sha: shaA, event_name: "release" },
  };

  const errors = [];
  for (const cfg of extractConcurrencyConfigs(yamlText)) {
    if (!cfg.group) {
      errors.push(`${filename} (${cfg.scope}): concurrency block is missing a non-empty group`);
      continue;
    }
    const groupA = evaluateGroupTemplate(cfg.group, ctxMainA);
    const groupB = evaluateGroupTemplate(cfg.group, ctxMainB);
    if (!groupA.ok || !groupB.ok || !groupA.value || groupA.value === groupB.value) {
      errors.push(
        `${filename} (${cfg.scope}): main-push concurrency group "${cfg.group}" must evaluate to a distinct per-commit group across main pushes (e.g. keyed by github.sha on refs/heads/main, or omit concurrency)`
      );
    } else if (alsoTriggersReleaseOrTag) {
      const groupRelease = evaluateGroupTemplate(cfg.group, ctxReleaseSameSha);
      if (!groupRelease.ok || groupRelease.value === groupA.value) {
        errors.push(
          `${filename} (${cfg.scope}): concurrency group "${cfg.group}" collides between main push and release/tag on the same commit SHA ("${groupA.value}")`
        );
      }
    }

    const cancelMain = evaluateCancelInProgress(cfg.cancelInProgress, ctxMainA);
    if (!cancelMain.ok || cancelMain.value) {
      errors.push(
        `${filename} (${cfg.scope}): main-push concurrency must not evaluate cancel-in-progress to true on refs/heads/main`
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

  // 7. Same-SHA collision between main push and release even when github.sha is in the group
  const sameShaPushRelease = `
name: Live Browser Smoke
on:
  push:
    branches: [main]
  release:
    types: [published]
concurrency:
  group: live-\${{ github.sha }}
  cancel-in-progress: \${{ github.event_name == 'release' }}
jobs:
  smoke:
    runs-on: ubuntu-latest
`;
  const sameShaErrors = validateWorkflowConcurrency("live-browser-smoke.yml", sameShaPushRelease);
  assert.equal(sameShaErrors.length, 1);
  assert.match(sameShaErrors[0], /collides between main push and release\/tag/);

  // 8. Inverted ternary that mentions github.sha only off main + conditional cancel-in-progress that fires on main
  const invertedTernaryAndMainCancel = `
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
concurrency:
  group: ci-\${{ github.ref != 'refs/heads/main' && github.sha || github.ref }}
  cancel-in-progress: \${{ github.ref == 'refs/heads/main' }}
jobs:
  test:
    runs-on: ubuntu-latest
`;
  assert.equal(validateWorkflowConcurrency("ci.yml", invertedTernaryAndMainCancel).length, 2);
});

test("live-browser-smoke.yml and publish.yml keep deployment-wait and pure OIDC contracts intact", () => {
  const liveSmoke = readFileSync(join(WORKFLOWS_DIR, "live-browser-smoke.yml"), "utf8");
  assert.match(liveSmoke, /deployments:\s*read/, "live-browser-smoke.yml must grant deployments: read");
  assert.match(liveSmoke, /'docs\/assets\/\*\*'/, "live-browser-smoke.yml must watch docs/assets/**");
  assert.match(liveSmoke, /environment=github-pages/, "live-browser-smoke.yml must wait for github-pages deployment on push");
  assert.match(liveSmoke, /if ! DEPLOYS=/, "live-browser-smoke.yml must tolerate transient gh api errors while polling deployments");

  const publish = readFileSync(join(WORKFLOWS_DIR, "publish.yml"), "utf8");
  assert.match(publish, /id-token:\s*write/, "publish.yml must retain id-token: write for npm OIDC");
  assert.doesNotMatch(publish, /NPM_TOKEN/, "publish.yml must not depend on an expiring NPM_TOKEN secret");
  assert.doesNotMatch(
    publish,
    /registry-url:/,
    "publish.yml must not set registry-url without NODE_AUTH_TOKEN (which writes an unset ${NODE_AUTH_TOKEN} into .npmrc)"
  );
});
