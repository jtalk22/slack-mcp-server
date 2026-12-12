/**
 * Container, packaging, and registry build contract tests.
 *
 * Keeps Dockerfile, .dockerignore, package.json files[], smithery.yaml,
 * workers/mcp-worker.js, and .github/workflows/docker-publish.yml aligned with
 * runtime asset paths, MCP lifecycle initialization ordering, app-token formats,
 * and the single-source hosted-tier contract.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

import { findUncoveredPackageFiles, isDockerIgnored } from "../scripts/check-public-surface-integrity.js";

const ROOT = join(import.meta.dirname, "..");

function read(relPath) {
  return readFileSync(join(ROOT, relPath), "utf8");
}

function normalizeRel(p) {
  return p.replace(/^\.\//, "").replace(/\/+$/, "");
}

test("Dockerfile copies every runtime path declared in package.json files[] to its exact workdir path", () => {
  const pkg = JSON.parse(read("package.json"));
  const dockerfile = read("Dockerfile");
  const dockerignore = read(".dockerignore");

  const uncovered = findUncoveredPackageFiles({
    rootDir: ROOT,
    packageFiles: pkg.files || [],
    dockerfileText: dockerfile,
    dockerignoreText: dockerignore,
  });

  assert.deepEqual(
    uncovered,
    [],
    `Every file shipped in package.json files[] must land at its exact repo-relative path in the Docker image and not be excluded by .dockerignore; uncovered: ${uncovered.join(", ")}`
  );
});

test("findUncoveredPackageFiles catches destination mismatches, multi-stage --from, and .dockerignore conflicts while supporting continuations and JSON COPY", () => {
  const syntheticDirs = new Set(["src", "templates", "templates/workflow-profiles", "docs", "skills", "skills/slack-catch-up"]);
  const syntheticFiles = [
    "src/cli.js",
    "scripts/apply-template.js",
    "templates/workflow-profiles/oncall-handoff.json",
    "docs/SETUP.md",
    "skills/slack-catch-up/SKILL.md",
    "README.md",
  ];

  // 1. Directory flattened into ./ instead of ./templates/workflow-profiles MUST fail
  const flattened = findUncoveredPackageFiles({
    packageFiles: ["templates/workflow-profiles/"],
    concreteFiles: ["templates/workflow-profiles/oncall-handoff.json"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY templates/workflow-profiles ./",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(flattened, ["templates/workflow-profiles/oncall-handoff.json"]);

  // 2. File copied into ./ instead of ./scripts/ MUST fail
  const wrongFileDest = findUncoveredPackageFiles({
    packageFiles: ["scripts/apply-template.js"],
    concreteFiles: ["scripts/apply-template.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY scripts/apply-template.js ./",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(wrongFileDest, ["scripts/apply-template.js"]);

  // 3. Multi-stage COPY --from=builder is NOT a repo build-context copy and MUST fail
  const fromOtherStage = findUncoveredPackageFiles({
    packageFiles: ["src/"],
    concreteFiles: ["src/cli.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY --from=builder /build/src ./src",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(fromOtherStage, ["src/cli.js"]);

  // 4. .dockerignore excluding a copied file MUST fail
  const ignoredConflict = findUncoveredPackageFiles({
    packageFiles: ["docs/SETUP.md", "skills/", "README.md"],
    concreteFiles: ["docs/SETUP.md", "skills/slack-catch-up/SKILL.md", "README.md"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY docs ./docs",
      "COPY skills ./skills",
      "COPY README.md ./README.md",
    ].join("\n"),
    dockerignoreText: [
      "*.md",
      "!README.md",
      "docs/SETUP.md",
    ].join("\n"),
  });
  assert.deepEqual(ignoredConflict, ["docs/SETUP.md"]);

  // 5. Multi-line backslash continuation (with embedded comment) and JSON-array COPY MUST pass
  const validAdvancedSyntax = findUncoveredPackageFiles({
    packageFiles: syntheticFiles,
    concreteFiles: syntheticFiles,
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY --chown=node:node \\",
      "  # inline comment inside continuation",
      "  src \\",
      "  ./src",
      "COPY [\"templates/workflow-profiles\", \"./templates/workflow-profiles\"]",
      "COPY scripts/apply-template.js ./scripts/",
      "COPY docs/SETUP.md ./docs/SETUP.md",
      "COPY skills ./skills",
      "COPY README.md ./",
    ].join("\n"),
    dockerignoreText: [
      "*.md",
      "!README.md",
    ].join("\n"),
  });
  assert.deepEqual(validAdvancedSyntax, []);
});

test("Dockerfile does not copy maintainer-only scripts outside package.json files[], and .dockerignore excludes heavy marketing GIFs", () => {
  const dockerfile = read("Dockerfile");
  assert.doesNotMatch(
    dockerfile,
    /^COPY\s+scripts\/?\s+\.\/scripts\/?\s*$/im,
    "Dockerfile should copy only the runtime scripts declared in package.json files[], not maintainer-only release/CI scripts"
  );

  const dockerignore = read(".dockerignore");
  const lines = new Set(
    dockerignore
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
  );

  const requiredExclusions = [
    ".mcpregistry_*",
    ".env.*",
    "*.tgz",
    ".cache",
    ".claude",
    "output",
    "test",
    "workers",
    "docs/poster",
    "docs/images/*.gif",
    "docs/images/social-preview-v3.png",
    "docs/release-health/social-proof-*",
  ];
  const missing = requiredExclusions.filter((rule) => !lines.has(rule));
  assert.deepEqual(
    missing,
    [],
    `.dockerignore is missing required exclusions: ${missing.join(", ")}`
  );

  for (const mustKeep of ["skills", "skills/", "**/*.md", "templates", "templates/", "templates/workflow-profiles"]) {
    assert.equal(
      lines.has(mustKeep),
      false,
      `.dockerignore must not exclude bundled runtime path/pattern: ${mustKeep}`
    );
  }
});

test("every relative url(...) asset referenced by shipped public/*.html files is covered by package.json files[]", () => {
  const pkg = JSON.parse(read("package.json"));
  const shippedEntries = (pkg.files || []).map(normalizeRel);
  const isCoveredByFiles = (relPath) =>
    shippedEntries.some((entry) => relPath === entry || relPath.startsWith(`${entry}/`));

  const shippedPublicHtml = shippedEntries.filter((e) => e.startsWith("public/") && e.endsWith(".html"));
  assert.ok(shippedPublicHtml.length > 0, "expected shipped public/*.html entries");

  const missing = [];
  for (const htmlRel of shippedPublicHtml) {
    const html = read(htmlRel);
    const htmlDir = posix.dirname(htmlRel);
    for (const match of html.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
      const ref = match[1].trim();
      if (!ref || /^(?:https?:|data:|#)/i.test(ref)) continue;
      const cleanRef = ref.split(/[?#]/)[0];
      const resolvedRel = posix.normalize(posix.join(htmlDir, cleanRef));
      if (!existsSync(join(ROOT, resolvedRel))) {
        missing.push(`${htmlRel} -> ${resolvedRel} (missing on disk)`);
      } else if (!isCoveredByFiles(resolvedRel)) {
        missing.push(`${htmlRel} -> ${resolvedRel} (not in package.json files[])`);
      }
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Shipped public HTML references relative assets excluded from package.json files[]: ${missing.join(", ")}`
  );
});

test("docker-publish.yml pins OCI description and runs sequential MCP initialize-before-requests stdio smoke test", () => {
  const workflow = read(".github/workflows/docker-publish.yml");

  assert.match(
    workflow,
    /org\.opencontainers\.image\.description=\$\{\{\s*steps\.[a-zA-Z0-9_-]+\.outputs\.description\s*\}\}/,
    "docker-publish.yml must explicitly pin org.opencontainers.image.description from package.json"
  );

  assert.doesNotMatch(
    workflow,
    /printf\s+[\s\S]*?\|\s*docker\s+run\s+--rm\s+-i/,
    "docker-publish.yml must not pipe initialize + tools/list + immediate stdin EOF in one shot before initialize responds"
  );
  assert.match(
    workflow,
    /spawn\(["']docker["']/,
    "docker-publish.yml should drive docker run -i interactively so tools/list is sent after initialize responds"
  );
  assert.match(workflow, /"method"\s*:\s*"initialize"|method:\s*"initialize"/);
  assert.match(workflow, /"method"\s*:\s*"tools\/list"|method:\s*"tools\/list"/);
});

test("shipped runtime files, worker template, and smithery.yaml have no retired pricing/stubs and accept app tokens", () => {
  const pkg = JSON.parse(read("package.json"));
  const runtimeFiles = [
    ...readdirSync(join(ROOT, "src")).filter((f) => f.endsWith(".js")).map((f) => `src/${f}`),
    ...readdirSync(join(ROOT, "lib")).filter((f) => f.endsWith(".js")).map((f) => `lib/${f}`),
    ...(pkg.files || []).filter((e) => e.startsWith("scripts/")),
    ...readdirSync(join(ROOT, "templates", "workflow-profiles")).filter((f) => f.endsWith(".json")).map((f) => `templates/workflow-profiles/${f}`),
    "workers/mcp-worker.js",
  ];

  const leaks = [];
  for (const rel of runtimeFiles) {
    const text = read(rel);
    if (/\$\d+\/mo\b|\bPro or Team\b|\d+\s+AI tool calls|tool_requires_hosted|slack_smart_search|slack_triage/i.test(text)) {
      leaks.push(rel);
    }
  }
  assert.deepEqual(leaks, [], `Retired pricing, quota, or hosted-stub copy found in: ${leaks.join(", ")}`);

  const smithery = read("smithery.yaml");
  const workerSrc = read("workers/mcp-worker.js");
  for (const [label, source] of [["smithery.yaml", smithery], ["workers/mcp-worker.js", workerSrc]]) {
    assert.doesNotMatch(
      source,
      /\^xoxc-\.\*\$/,
      `${label} must not restrict slackToken pattern exclusively to xoxc- when xoxp- and xoxe.xoxp- app tokens are supported`
    );
    const patternMatch = source.match(/pattern:\s*("[^"]+")/);
    assert.ok(patternMatch, `${label} should declare a double-quoted slackToken pattern`);
    const decodedPattern = JSON.parse(patternMatch[1]);
    const tokenRe = new RegExp(decodedPattern);
    assert.ok(tokenRe.test("xoxc-123-456-789-abcdef"), `${label} pattern must accept xoxc- session tokens`);
    assert.ok(tokenRe.test("xoxp-123-456-789-abcdef"), `${label} pattern must accept xoxp- app tokens`);
    assert.ok(tokenRe.test("xoxe.xoxp-1-abcdef"), `${label} pattern must accept rotating xoxe.xoxp- app tokens`);
    assert.equal(tokenRe.test("xoxeXxoxp-1-abcdef"), false, `${label} pattern must escape the dot in xoxe.xoxp-`);

    const allPatterns = Array.from(source.matchAll(/pattern:\s*("[^"]+")/g), (m) => JSON.parse(m[1]));
    assert.equal(allPatterns.length, 2, `${label} should declare patterns for slackToken and slackCookie`);
    const cookieRe = new RegExp(allPatterns[1]);
    assert.equal(cookieRe.test(""), true, `${label} slackCookie pattern must allow empty string when using an xoxp- app token`);
    assert.equal(cookieRe.test("xoxd-browser-session-cookie"), true, `${label} slackCookie pattern must accept xoxd- cookies`);
    assert.equal(cookieRe.test("invalid-cookie"), false, `${label} slackCookie pattern must reject non-xoxd strings`);
    assert.doesNotMatch(
      source,
      /pattern:\s*"[^"]+"[\s\S]{0,40}?default:\s*""/,
      `${label} must not pair a regex pattern with default: ""`
    );
  }
});

test("parseDockerfileRepoCopies resolves all copies against the final runtime WORKDIR across multiple WORKDIR transitions", () => {
  const syntheticDirs = new Set(["src", "lib"]);

  // 1. Subsequent WORKDIR /app/subdir moves runtime cwd away from earlier /app/src copy -> must flag uncovered
  const movedAway = findUncoveredPackageFiles({
    packageFiles: ["src/"],
    concreteFiles: ["src/cli.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY src ./src",
      "WORKDIR /app/subdir",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(movedAway, ["src/cli.js"]);

  // 2. Copy into /srv/app/src under WORKDIR /srv, then switch WORKDIR /srv/app and copy lib -> both land in final WORKDIR
  const convergedToFinalWorkdir = findUncoveredPackageFiles({
    packageFiles: ["src/", "lib/", "README.md"],
    concreteFiles: ["src/cli.js", "lib/tools.js", "README.md"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /srv",
      "COPY src ./app/src",
      "COPY README.md ./app/",
      "WORKDIR app",
      "COPY lib ./lib",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(convergedToFinalWorkdir, []);

  // 3. Copy to absolute path /app/src BEFORE any WORKDIR, followed by WORKDIR /app -> covered relative to final /app
  const copyBeforeWorkdir = findUncoveredPackageFiles({
    packageFiles: ["src/"],
    concreteFiles: ["src/cli.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "COPY src /app/src",
      "WORKDIR /app",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(copyBeforeWorkdir, []);

  // 4. Earlier build stage copies are discarded when final FROM stage begins
  const multiStageReset = findUncoveredPackageFiles({
    packageFiles: ["src/"],
    concreteFiles: ["src/cli.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine AS builder",
      "WORKDIR /app",
      "COPY src ./src",
      "FROM node:26-alpine",
      "WORKDIR /app",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(multiStageReset, ["src/cli.js"]);

  // 5. Stage inheriting from a named stage alias (FROM base) retains inherited WORKDIR and COPY files
  const stageAliasInheritance = findUncoveredPackageFiles({
    packageFiles: ["src/", "lib/"],
    concreteFiles: ["src/cli.js", "lib/tools.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine AS base",
      "WORKDIR /app",
      "COPY src ./src",
      "FROM base AS runtime",
      "COPY lib ./lib",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(stageAliasInheritance, []);

  // 6. ARG/ENV variable expansion ($VAR, ${VAR}, ${VAR:-default}) and wildcard COPY globs (scripts/*.js)
  const envAndGlobCopies = findUncoveredPackageFiles({
    packageFiles: ["src/", "scripts/setup-wizard.js", "scripts/apply-template.js"],
    concreteFiles: ["src/cli.js", "scripts/setup-wizard.js", "scripts/apply-template.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "ARG BASE_DIR=/opt",
      "FROM node:26-alpine",
      "ARG BASE_DIR",
      "ENV APP_ROOT=${BASE_DIR}/slack-mcp",
      "WORKDIR $APP_ROOT",
      "COPY ${SRC_DIR:-src} ./src",
      "COPY scripts/*.js ./scripts/",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(envAndGlobCopies, []);

  // 7. Later COPY clobbering an earlier valid COPY with a different source file flags uncovered
  const clobberedCopy = findUncoveredPackageFiles({
    packageFiles: ["src/"],
    concreteFiles: ["src/cli.js", "src/server.js"],
    isDirectory: (p) => syntheticDirs.has(p),
    dockerfileText: [
      "FROM node:26-alpine",
      "WORKDIR /app",
      "COPY src ./src",
      "COPY fixtures/fake-cli.js ./src/cli.js",
    ].join("\n"),
    dockerignoreText: "",
  });
  assert.deepEqual(clobberedCopy, ["src/cli.js"]);

  // 8. Root-anchored leading-slash rules in .dockerignore (/src, !/README.md) match Docker preprocessing
  assert.equal(isDockerIgnored("src/cli.js", "/src"), true);
  assert.equal(isDockerIgnored("README.md", "/*.md\n!/README.md"), false);
  assert.equal(isDockerIgnored("CHANGELOG.md", "/*.md\n!/README.md"), true);
});

test(
  "src/cli.js forwards SIGTERM to the spawned MCP server child and exits 0 cleanly",
  { skip: process.platform === "win32" ? "Windows TerminateProcess does not deliver POSIX SIGTERM; Linux and macOS runs cover it" : false },
  async () => {
  const child = spawn(process.execPath, [join(ROOT, "src", "cli.js")], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, SLACK_TOKEN: "", SLACK_COOKIE: "", SLACK_NO_AUTO_REFRESH: "true" },
  });

  let stderr = "";
  const started = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for server startup; stderr=${stderr}`)), 8000);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      if (stderr.includes("running")) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  await started;
  const exited = new Promise((resolve) => {
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
  child.kill("SIGTERM");
  const { code, signal } = await exited;
  assert.equal(code, 0, `expected exit code 0 on SIGTERM, got code=${code} signal=${signal} stderr=${stderr}`);
  assert.equal(signal, null);
  assert.match(stderr, /slack-mcp-server exiting: SIGTERM/);
});

test("Dockerfile, docker-publish.yml, and server.json declare matching MCP Registry OCI metadata", () => {
  const pkg = JSON.parse(read("package.json"));
  const serverMeta = JSON.parse(read("server.json"));
  const dockerfile = read("Dockerfile");
  const workflow = read(".github/workflows/docker-publish.yml");

  assert.ok(
    dockerfile.includes(`LABEL io.modelcontextprotocol.server.name="${serverMeta.name}"`),
    "Dockerfile must stamp io.modelcontextprotocol.server.name matching server.json name"
  );
  assert.ok(
    workflow.includes(`io.modelcontextprotocol.server.name=${serverMeta.name}`),
    "docker-publish.yml must stamp io.modelcontextprotocol.server.name matching server.json name"
  );

  const npmPkg = (serverMeta.packages || []).find((p) => p?.registryType === "npm");
  const ociPkg = (serverMeta.packages || []).find((p) => p?.registryType === "oci");
  assert.ok(npmPkg, "server.json must declare an npm stdio package");
  assert.equal(npmPkg.version, pkg.version);
  assert.equal(npmPkg.transport?.type, "stdio");
  assert.ok(ociPkg, "server.json must declare an oci stdio package");
  assert.equal(ociPkg.identifier, `ghcr.io/jtalk22/slack-mcp-server:${pkg.version}`);
  assert.equal(ociPkg.runtimeHint, "docker");
  assert.equal(ociPkg.transport?.type, "stdio");
});
