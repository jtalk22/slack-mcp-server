#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PUBLIC_METADATA, RELEASE_VERSION } from "../lib/public-metadata.js";
import { DESIGN_TOKENS } from "../lib/public-pages.js";
import { TOOLS, READ_TOOLS, ESSENTIALS_TOOLS, resolveToolProfile } from "../lib/tools.js";
import { HOSTED_PERMANENCE_CLAIM, HOSTED_SURFACES, hostedPitch } from "../lib/hosted-pitch.js";
import { buildLifeboatPayload, resetLifeboatThrottle } from "../lib/lifeboat.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const REPORT_PATH = resolve(ROOT, "output", "release-health", "public-surface-integrity.md");

function read(relPath) {
  return readFileSync(join(ROOT, relPath), "utf8");
}

function semverLiterals(text) {
  return Array.from(text.matchAll(/\bv\d+\.\d+\.\d+\b/g), (match) => match[0]);
}

function runNode(args) {
  const result = spawnSync("node", args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  });

  return {
    status: result.status ?? 1,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim(),
  };
}

function check(results, name, ok, details) {
  results.push({ name, ok, details });
}

function normalizeRelPath(p) {
  const raw = String(p || "").trim().replace(/^(?:\.\/|\/)+/, "").replace(/\/+$/, "");
  if (!raw || raw === ".") return "";
  const cleaned = posix.normalize(raw).replace(/^(?:\.\/|\/)+/, "").replace(/\/+$/, "");
  return cleaned === "." ? "" : cleaned;
}

function dockerignorePatternToRegExp(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          out += "(?:.+/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$+?.()|{}[]".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  out += "$";
  return new RegExp(out);
}

export function isDockerIgnored(relPath, dockerignoreText = "") {
  const target = normalizeRelPath(relPath);
  if (!target) return false;
  const parts = target.split("/");
  const prefixes = parts.map((_, idx) => parts.slice(0, idx + 1).join("/"));

  let ignored = false;
  let excludedParent = null;

  for (const rawLine of String(dockerignoreText || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    const pat = normalizeRelPath(negated ? line.slice(1) : line);
    if (!pat) continue;
    const re = dockerignorePatternToRegExp(pat);

    if (!negated) {
      for (const prefix of prefixes) {
        if (re.test(prefix)) {
          ignored = true;
          if (prefix !== target && (excludedParent === null || prefix.length < excludedParent.length)) {
            excludedParent = prefix;
          }
          break;
        }
      }
    } else {
      if (excludedParent && !re.test(excludedParent)) {
        // Docker's filepath.Walk skips an excluded parent directory unless the directory itself is un-ignored.
        continue;
      }
      if (prefixes.some((prefix) => re.test(prefix))) {
        ignored = false;
        if (excludedParent && re.test(excludedParent)) excludedParent = null;
      }
    }
  }

  return ignored;
}

function expandPackageFilesOnDisk(rootDir, packageFiles) {
  const out = [];
  const walk = (relDir) => {
    for (const entry of readdirSync(join(rootDir, relDir), { withFileTypes: true })) {
      const childRel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) walk(childRel);
      else if (entry.isFile()) out.push(childRel);
    }
  };
  for (const rawEntry of packageFiles) {
    const entry = normalizeRelPath(rawEntry);
    if (!entry) continue;
    const abs = join(rootDir, entry);
    if (!existsSync(abs)) {
      out.push(entry);
      continue;
    }
    const st = statSync(abs);
    if (st.isDirectory()) walk(entry);
    else out.push(entry);
  }
  return Array.from(new Set(out));
}

function expandDockerVars(input, vars) {
  return String(input || "").replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:[-+])([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (_full, bracedName, op, opVal, bareName) => {
      const name = bracedName || bareName;
      const val = vars.get(name) ?? "";
      if (op === ":-") return val !== "" ? val : (opVal ?? "");
      if (op === ":+") return val !== "" ? (opVal ?? "") : "";
      return val;
    }
  );
}

function tokenizeDockerfileWords(text) {
  const tokens = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < text.length) {
        cur += text[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function parseEnvAssignments(rest, targetMap) {
  const trimmed = rest.trim();
  if (!trimmed) return;
  const firstTokenEnd = trimmed.search(/\s/);
  const firstToken = firstTokenEnd === -1 ? trimmed : trimmed.slice(0, firstTokenEnd);
  if (!firstToken.includes("=")) {
    if (firstTokenEnd === -1) return;
    const rawVal = trimmed.slice(firstTokenEnd).trim().replace(/^["']|["']$/g, "");
    targetMap.set(firstToken, expandDockerVars(rawVal, targetMap));
    return;
  }
  for (const tok of tokenizeDockerfileWords(trimmed)) {
    const eq = tok.indexOf("=");
    if (eq <= 0) continue;
    const key = tok.slice(0, eq);
    const val = expandDockerVars(tok.slice(eq + 1), targetMap);
    targetMap.set(key, val);
  }
}

export function parseDockerfileRepoCopies(
  dockerfileText,
  { isDirectory = () => false, candidateFiles = null } = {}
) {
  const logicalLines = [];
  let pending = "";
  for (const rawLine of String(dockerfileText || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (pending) {
        logicalLines.push(pending.trim());
        pending = "";
      }
      continue;
    }
    if (trimmed.startsWith("#")) continue;
    if (/\\\s*$/.test(rawLine)) {
      pending += ` ${rawLine.replace(/\\\s*$/, "").trim()}`;
    } else {
      pending += ` ${trimmed}`;
      logicalLines.push(pending.trim());
      pending = "";
    }
  }
  if (pending) logicalLines.push(pending.trim());

  let seenFrom = false;
  let currentAlias = null;
  const globalArgs = new Map();
  const namedStages = new Map();

  let workdir = "/";
  let createdAbsDirs = new Set(["/"]);
  let absMappings = [];
  let vars = new Map();

  const snapshotCurrentStage = () => {
    if (seenFrom && currentAlias) {
      namedStages.set(currentAlias, {
        workdir,
        createdAbsDirs: new Set(createdAbsDirs),
        absMappings: [...absMappings],
        vars: new Map(vars),
      });
    }
  };

  const markAbsDir = (absDir) => {
    let cur = posix.normalize(absDir);
    while (true) {
      createdAbsDirs.add(cur);
      const parent = posix.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  };

  const normalizedCandidates = Array.isArray(candidateFiles)
    ? Array.from(new Set(candidateFiles.map(normalizeRelPath).filter(Boolean)))
    : [];

  for (const line of logicalLines) {
    const fromMatch = line.match(/^FROM\s+(.+)$/i);
    if (fromMatch) {
      snapshotCurrentStage();
      seenFrom = true;
      let fromRest = fromMatch[1].trim();
      while (fromRest.startsWith("--")) {
        const fm = fromRest.match(/^--[^\s]+\s+([\s\S]*)$/);
        if (!fm) break;
        fromRest = fm[1].trim();
      }
      const parts = fromRest.split(/\s+/);
      const baseRef = expandDockerVars(parts[0] || "", globalArgs).toLowerCase();
      currentAlias = parts.length >= 3 && /^as$/i.test(parts[1]) ? parts[2].toLowerCase() : null;

      const parentStage = namedStages.get(baseRef);
      if (parentStage) {
        workdir = parentStage.workdir;
        createdAbsDirs = new Set(parentStage.createdAbsDirs);
        absMappings = [...parentStage.absMappings];
        vars = new Map(parentStage.vars);
      } else {
        workdir = "/";
        createdAbsDirs = new Set(["/"]);
        absMappings = [];
        vars = new Map();
      }
      continue;
    }

    const argMatch = line.match(/^ARG\s+(.+)$/i);
    if (argMatch) {
      const targetMap = seenFrom ? vars : globalArgs;
      for (const tok of tokenizeDockerfileWords(argMatch[1])) {
        const eq = tok.indexOf("=");
        if (eq === -1) {
          if (seenFrom && !vars.has(tok) && globalArgs.has(tok)) {
            vars.set(tok, globalArgs.get(tok));
          }
        } else if (eq > 0) {
          const key = tok.slice(0, eq);
          const val = expandDockerVars(tok.slice(eq + 1), seenFrom ? vars : globalArgs);
          targetMap.set(key, val);
        }
      }
      continue;
    }

    const envMatch = line.match(/^ENV\s+(.+)$/i);
    if (envMatch) {
      parseEnvAssignments(envMatch[1], vars);
      continue;
    }

    const workdirMatch = line.match(/^WORKDIR\s+(.+)$/i);
    if (workdirMatch) {
      const arg = expandDockerVars(workdirMatch[1].trim().replace(/^["']|["']$/g, ""), vars);
      if (arg) {
        workdir = posix.resolve(workdir, arg);
        markAbsDir(workdir);
      }
      continue;
    }

    const copyMatch = line.match(/^COPY\s+(.+)$/i);
    if (!copyMatch) continue;

    let rest = copyMatch[1].trim();
    let fromOtherStage = false;
    while (rest.startsWith("--")) {
      const flagMatch = rest.match(/^(--[^\s]+)\s+([\s\S]*)$/);
      if (!flagMatch) break;
      if (flagMatch[1].toLowerCase().startsWith("--from")) {
        fromOtherStage = true;
      }
      rest = flagMatch[2].trim();
    }
    if (fromOtherStage) continue;

    let tokens;
    if (rest.startsWith("[")) {
      try {
        const parsed = JSON.parse(rest);
        if (!Array.isArray(parsed)) continue;
        tokens = parsed.map((t) => expandDockerVars(String(t), vars));
      } catch {
        continue;
      }
    } else {
      tokens = tokenizeDockerfileWords(rest).map((t) => expandDockerVars(t, vars)).filter(Boolean);
    }
    if (tokens.length < 2) continue;

    const rawSources = tokens.slice(0, -1);
    const rawDest = tokens[tokens.length - 1];
    const absDest = posix.resolve(workdir, rawDest);
    const explicitDirDest =
      rawDest === "." ||
      rawDest === ".." ||
      rawDest.endsWith("/") ||
      rawDest.endsWith("/.") ||
      rawDest.endsWith("/..") ||
      rawSources.length > 1;
    if (explicitDirDest) markAbsDir(absDest);

    for (const rawSrc of rawSources) {
      const src = normalizeRelPath(rawSrc);
      if (/[*?]/.test(src)) {
        const globRe = dockerignorePatternToRegExp(src);
        const matchedFiles = normalizedCandidates.filter((cand) => globRe.test(cand));
        const destIsDir = explicitDirDest || createdAbsDirs.has(absDest);
        if (!destIsDir) continue;
        markAbsDir(absDest);
        for (const matched of matchedFiles) {
          const absDestFile = posix.join(absDest, posix.basename(matched));
          absMappings.push({ kind: "file", srcFile: matched, absDestFile });
          markAbsDir(posix.dirname(absDestFile));
        }
        continue;
      }
      if (src === "" || isDirectory(src)) {
        absMappings.push({ kind: "dir", srcPrefix: src, absDestDir: absDest });
        markAbsDir(absDest);
      } else {
        const destIsDir = explicitDirDest || createdAbsDirs.has(absDest);
        const absDestFile = destIsDir
          ? posix.join(absDest, posix.basename(src))
          : absDest;
        absMappings.push({ kind: "file", srcFile: src, absDestFile });
        markAbsDir(posix.dirname(absDestFile));
      }
    }
  }

  const finalWorkdir = workdir;
  const isInsideFinalWorkdir = (absPath) =>
    finalWorkdir === "/"
      ? absPath.startsWith("/")
      : absPath === finalWorkdir || absPath.startsWith(`${finalWorkdir}/`);
  const toFinalWorkdirRel = (absPath) => {
    if (absPath === finalWorkdir) return "";
    return finalWorkdir === "/" ? absPath.slice(1) : absPath.slice(finalWorkdir.length + 1);
  };

  const mappings = [];
  for (const m of absMappings) {
    if (m.kind === "dir") {
      if (!isInsideFinalWorkdir(m.absDestDir)) continue;
      mappings.push({
        kind: "dir",
        srcPrefix: m.srcPrefix,
        destPrefix: toFinalWorkdirRel(m.absDestDir),
      });
    } else {
      if (!isInsideFinalWorkdir(m.absDestFile)) continue;
      const destFile = toFinalWorkdirRel(m.absDestFile);
      if (!destFile) continue;
      mappings.push({
        kind: "file",
        srcFile: m.srcFile,
        destFile,
      });
    }
  }

  return mappings;
}

export function findUncoveredPackageFiles({
  rootDir = null,
  packageFiles = [],
  concreteFiles = null,
  dockerfileText = "",
  dockerignoreText = "",
  isDirectory = null,
} = {}) {
  const dirCheck =
    isDirectory ||
    ((rel) => {
      if (!rootDir) return false;
      const abs = join(rootDir, rel);
      return existsSync(abs) && statSync(abs).isDirectory();
    });

  const filesToCheck =
    concreteFiles ||
    (rootDir
      ? expandPackageFilesOnDisk(rootDir, packageFiles)
      : packageFiles.map(normalizeRelPath).filter(Boolean));

  const mappings = parseDockerfileRepoCopies(dockerfileText, {
    isDirectory: dirCheck,
    candidateFiles: filesToCheck,
  });
  const uncovered = [];

  for (const rawFile of filesToCheck) {
    const relFile = normalizeRelPath(rawFile);
    if (!relFile) continue;
    if (isDockerIgnored(relFile, dockerignoreText)) {
      uncovered.push(relFile);
      continue;
    }
    let landsAtExactPath = false;
    for (const m of mappings) {
      if (m.kind === "file") {
        if (m.destFile === relFile) {
          landsAtExactPath = m.srcFile === relFile;
        }
        continue;
      }
      if (m.srcPrefix === "") {
        const landed = m.destPrefix ? `${m.destPrefix}/${relFile}` : relFile;
        if (landed === relFile) landsAtExactPath = true;
        continue;
      }
      if (relFile !== m.srcPrefix && !relFile.startsWith(`${m.srcPrefix}/`)) {
        continue;
      }
      const suffix = relFile === m.srcPrefix ? "" : relFile.slice(m.srcPrefix.length + 1);
      const landed = suffix
        ? (m.destPrefix ? `${m.destPrefix}/${suffix}` : suffix)
        : m.destPrefix;
      if (landed === relFile) {
        landsAtExactPath = true;
      }
    }
    if (!landsAtExactPath) {
      uncovered.push(relFile);
    }
  }

  return uncovered;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function measureToolProfileBudgets(resolveProfileFn = resolveToolProfile) {
  const RAIL_X = 240;
  const RAIL_WIDTH = 860;
  const LABEL_GAP = 20;

  const measureOne = (profile) => {
    const { tools } = resolveProfileFn(profile);
    const payload = JSON.stringify(
      tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      }))
    );
    return {
      profile,
      tools: tools.length,
      chars: payload.length,
      estTokens: Math.round(payload.length / 4),
    };
  };

  const all = measureOne("all");
  const readProfile = measureOne("read");
  const essentials = measureOne("essentials");

  const withLayout = (row, barClass, descLabel) => {
    const pct = all.estTokens ? Math.round((row.estTokens / all.estTokens) * 100) : 0;
    const barWidth = all.estTokens ? Math.round((row.estTokens / all.estTokens) * RAIL_WIDTH) : 0;
    const labelX = RAIL_X + barWidth + LABEL_GAP;
    return {
      ...row,
      barClass,
      descLabel,
      pct,
      barWidth,
      labelX,
      formattedTokens: row.estTokens.toLocaleString("en-US"),
    };
  };

  return {
    essentials: withLayout(essentials, "bar-1", "Essentials"),
    read: withLayout(readProfile, "bar-2", "Read"),
    all: withLayout(all, "bar-3", "All"),
  };
}

export function verifySchemaBudgetSurface({
  readmeText,
  svgText,
  budgets = measureToolProfileBudgets(),
} = {}) {
  const mismatches = [];
  const rows = [budgets.essentials, budgets.read, budgets.all];

  const imgMatch = String(readmeText || "").match(
    /<img\b[^>]*\bsrc="docs\/images\/diagram-schema-budget\.svg"[^>]*>/i
  );
  const altText = imgMatch?.[0]?.match(/\balt="([^"]*)"/i)?.[1] ?? "";
  if (!altText) {
    mismatches.push('README.md missing <img src="docs/images/diagram-schema-budget.svg" alt="...">');
  } else {
    for (const row of rows) {
      const altPattern = new RegExp(
        `\\b${escapeRegExp(row.profile)}\\s+${row.tools}\\s+tools\\s+at\\s+about\\s+${escapeRegExp(row.formattedTokens)}(?:\\s+tokens)?\\s+or\\s+${row.pct}\\s+percent\\b`
      );
      if (!altPattern.test(altText)) {
        mismatches.push(
          `README.md alt drift for ${row.profile} (expected ${row.tools} tools, ${row.formattedTokens} tokens, ${row.pct} percent)`
        );
      }
    }
  }

  const descText = String(svgText || "").match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i)?.[1] ?? "";
  if (!descText) {
    mismatches.push("docs/images/diagram-schema-budget.svg missing <desc>");
  } else {
    for (const row of rows) {
      const descPattern = new RegExp(
        `\\b${escapeRegExp(row.descLabel)}\\s+advertises\\s+${row.tools}\\s+tools\\s+at\\s+about\\s+${escapeRegExp(row.formattedTokens)}(?:\\s+(?:estimated\\s+)?tokens)?,\\s+(?:the\\s+full\\s+)?${row.pct}\\s+percent\\b`
      );
      if (!descPattern.test(descText)) {
        mismatches.push(
          `diagram-schema-budget.svg <desc> drift for ${row.profile} (expected ${row.tools} tools, ${row.formattedTokens} tokens, ${row.pct} percent)`
        );
      }
    }
  }

  const svg = String(svgText || "");
  for (const row of rows) {
    const barRe = new RegExp(
      `<rect\\s+class="${escapeRegExp(row.barClass)}"\\s+x="240"\\s+y="(\\d+)"\\s+width="${row.barWidth}"\\s+height="30"\\s+rx="4"\\s*\\/>`
    );
    const valRe = new RegExp(
      `<text\\s+class="t-val ink"\\s+x="${row.labelX}"\\s+y="\\d+">${escapeRegExp(row.formattedTokens)}<\\/text>`
    );
    const pctRe = new RegExp(
      `<text\\s+class="t-unit[^"]*"\\s+x="1080"\\s+y="\\d+"\\s+text-anchor="end"[^>]*>${row.pct}%<\\/text>`
    );
    if (!barRe.test(svg)) {
      mismatches.push(
        `diagram-schema-budget.svg ${row.barClass} width drift for ${row.profile} (expected width="${row.barWidth}")`
      );
    }
    if (!valRe.test(svg)) {
      mismatches.push(
        `diagram-schema-budget.svg value label drift for ${row.profile} (expected x="${row.labelX}" and "${row.formattedTokens}")`
      );
    }
    if (!pctRe.test(svg)) {
      mismatches.push(
        `diagram-schema-budget.svg percentage label drift for ${row.profile} (expected x="1080" and "${row.pct}%")`
      );
    }
  }

  const readmeStr = String(readmeText || "");
  if (/--profile(?:=|\s+)(?:essentials|essential|read|read-only|readonly|all)\b/i.test(readmeStr)) {
    mismatches.push(
      "README.md passes a tool-profile name to --profile (workspace credential namespace) instead of --tools"
    );
  }
  if (!/--tools(?:=|\s+)essentials\b/.test(readmeStr) || !/--tools(?:=|\s+)read\b/.test(readmeStr)) {
    mismatches.push("README.md must document --tools essentials and --tools read for tool-profile narrowing");
  }
  const geminiValueFlags = new Set([
    "-s", "--scope", "-t", "--transport", "--type", "-e", "--env",
    "-H", "--header", "--timeout", "--description", "--include-tools", "--exclude-tools",
  ]);
  for (const rawLine of readmeStr.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!/^gemini\s+mcp\s+add\b/.test(line)) continue;
    const tokens = line.split(/\s+/).slice(3);
    const dashDashIdx = tokens.indexOf("--");
    if (dashDashIdx === -1) continue;
    let positionalsBeforeSeparator = 0;
    for (let i = 0; i < dashDashIdx; i += 1) {
      const tok = tokens[i];
      if (geminiValueFlags.has(tok)) {
        i += 1;
      } else if (!tok.startsWith("-")) {
        positionalsBeforeSeparator += 1;
      }
    }
    if (positionalsBeforeSeparator < 2) {
      mismatches.push(
        "README.md gemini mcp add command places '--' before <commandOrUrl> (yargs requires <name> <commandOrUrl> before '--')"
      );
    }
  }

  return mismatches;
}

function buildReport(results) {
  const lines = [
    "# Public Surface Integrity",
    "",
    `- Generated: ${new Date().toISOString()}`,
    `- Release version: ${RELEASE_VERSION}`,
    "",
    "| Check | Status | Details |",
    "|---|---|---|",
  ];

  for (const result of results) {
    lines.push(`| ${result.name} | ${result.ok ? "pass" : "fail"} | ${result.details} |`);
  }

  lines.push("");
  return `${lines.join("\n")}\n`;
}

function main() {
  const results = [];
  const packageJson = JSON.parse(read("package.json"));
  const packageLock = JSON.parse(read("package-lock.json"));
  const serverMeta = JSON.parse(read("server.json"));
  const glamaMeta = JSON.parse(read("glama.json"));

  check(
    results,
    "package.json version",
    packageJson.version === RELEASE_VERSION,
    `expected ${RELEASE_VERSION}, found ${packageJson.version}`
  );
  check(
    results,
    "package-lock root version",
    packageLock.version === RELEASE_VERSION && packageLock.packages?.[""]?.version === RELEASE_VERSION,
    `root=${packageLock.version}, package=${packageLock.packages?.[""]?.version ?? "n/a"}`
  );
  const npmPkg = (serverMeta.packages || []).find((p) => p?.registryType === "npm") || serverMeta.packages?.[0];
  const ociPkg = (serverMeta.packages || []).find((p) => p?.registryType === "oci");
  const expectedOciId = `ghcr.io/jtalk22/slack-mcp-server:${RELEASE_VERSION}`;
  check(
    results,
    "server.json version parity",
    serverMeta.version === RELEASE_VERSION &&
      npmPkg?.version === RELEASE_VERSION &&
      Boolean(ociPkg) &&
      ociPkg?.identifier === expectedOciId,
    `root=${serverMeta.version}, npm=${npmPkg?.version ?? "n/a"}, oci=${ociPkg?.identifier ?? "missing"}`
  );
  check(
    results,
    "description parity",
    packageJson.description === PUBLIC_METADATA.canonicalShortDescription &&
      serverMeta.description === PUBLIC_METADATA.canonicalShortDescription,
    `package=${packageJson.description}; server=${serverMeta.description}`
  );
  // Glama's live schema defines only maintainers; everything else it reads
  // from the repository directly, so the file stays a minimal claim contract.
  check(
    results,
    "glama minimal contract",
    Array.isArray(glamaMeta.maintainers) && glamaMeta.maintainers.includes("jtalk22"),
    `maintainers=${JSON.stringify(glamaMeta.maintainers ?? null)}`
  );

  const dockerfile = read("Dockerfile");
  const dockerignore = existsSync(join(ROOT, ".dockerignore")) ? read(".dockerignore") : "";
  check(
    results,
    "Dockerfile LABEL description parity",
    dockerfile.includes(`LABEL org.opencontainers.image.description="${PUBLIC_METADATA.canonicalShortDescription}"`),
    "OCI image description label must carry the canonical short description"
  );
  check(
    results,
    "Dockerfile MCP registry server-name label",
    dockerfile.includes(`LABEL io.modelcontextprotocol.server.name="${serverMeta.name}"`),
    `Dockerfile must declare LABEL io.modelcontextprotocol.server.name="${serverMeta.name}" for MCP Registry OCI verification`
  );
  const uncopiedPackageFiles = findUncoveredPackageFiles({
    rootDir: ROOT,
    packageFiles: packageJson.files || [],
    dockerfileText: dockerfile,
    dockerignoreText: dockerignore,
  });
  check(
    results,
    "Dockerfile copies every package.json files[] runtime path",
    uncopiedPackageFiles.length === 0,
    uncopiedPackageFiles.length === 0
      ? `${(packageJson.files || []).length} package entries covered by COPY and not excluded by .dockerignore`
      : `missing or excluded from Docker image: ${uncopiedPackageFiles.join(", ")}`
  );

  const cliVersionResult = runNode(["src/cli.js", "--version"]);
  check(
    results,
    "CLI version output",
    cliVersionResult.status === 0 && cliVersionResult.stdout.includes(`slack-mcp-server v${RELEASE_VERSION}`),
    cliVersionResult.stdout || cliVersionResult.stderr || "no output"
  );

  for (const runtimePath of ["src/server.js", "src/server-http.js", "src/web-server.js", "scripts/setup-wizard.js"]) {
    const source = read(runtimePath);
    check(
      results,
      `${runtimePath} uses release metadata`,
      source.includes("RELEASE_VERSION"),
      "expected RELEASE_VERSION import/usage"
    );
  }

  for (const marketingPath of [
    "index.html",
    "README.md",
    "public/share.html",
    "public/demo.html",
    "public/demo-video.html",
    "public/proof-reel.html",
    "public/demo-slack-mcp.html",
  ]) {
    const versions = semverLiterals(read(marketingPath));
    check(
      results,
      `${marketingPath} version-neutral`,
      versions.length === 0,
      versions.length === 0 ? "no hard-coded release literal" : versions.join(", ")
    );
  }

  const apiDocs = runNode(["scripts/generate-api-docs.js", "--check"]);
  check(results, "API reference matches tool schemas", apiDocs.status === 0,
    apiDocs.stdout || apiDocs.stderr || "no output");

  // Every tool count written into the docs and the generated pages, held to the
  // code. Only the README was checked before, and after 5.1.0 added a read tool
  // four other files kept saying 19 and 12 (found 2026-11-03).
  const countSurfaces = [
    "README.md",
    "index.html",
    ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`),
    ...readdirSync(join(ROOT, "public")).filter((f) => f.endsWith(".html")).map((f) => `public/${f}`),
  ];
  const expectedCounts = {
    all: PUBLIC_METADATA.selfHostedToolCount,
    read: PUBLIC_METADATA.readOnlyToolCount,
    write: PUBLIC_METADATA.writePathToolCount,
    essentials: ESSENTIALS_TOOLS.length,
    workflow: PUBLIC_METADATA.selfHostedToolCount - PUBLIC_METADATA.readOnlyToolCount - PUBLIC_METADATA.writePathToolCount,
  };
  const countPhrases = [
    [/`all` \((\d+)\)/g, ["all"]],
    [/`read` \((\d+)\)/g, ["read"]],
    [/`essentials` \((\d+)\)/g, ["essentials"]],
    [/(\d+)-tool `read`/g, ["read"]],
    [/(\d+)-tool `essentials`/g, ["essentials"]],
    [/(\d+) tools \((\d+) read \+ (\d+) write \+ (\d+) local workflow/g, ["all", "read", "write", "workflow"]],
    [/(\d+) read, (\d+) write, (\d+) local workflow/g, ["read", "write", "workflow"]],
    [/advertises all (\d+) tools/g, ["all"]],
    [/advertises the (\d+) read-only tools/g, ["read"]],
    // Spelled-out forms ("Nineteen local tools", "twelve-tool `read`").
    [/\b([A-Za-z]+|\d+) local tools\b/g, ["all"]],
    [/\b([A-Za-z]+)-tool `read`/g, ["read"]],
    [/\b([A-Za-z]+)-tool `essentials`/g, ["essentials"]],
  ];
  const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
    "twenty", "twenty-one", "twenty-two", "twenty-three", "twenty-four", "twenty-five"];
  const asNumber = (token) => (/^\d+$/.test(token) ? Number(token) : NUMBER_WORDS.indexOf(token.toLowerCase()));
  const staleCounts = [];
  for (const file of countSurfaces) {
    if (!existsSync(join(ROOT, file))) continue;
    const text = read(file);
    for (const [pattern, kinds] of countPhrases) {
      for (const match of text.matchAll(pattern)) {
        kinds.forEach((kind, i) => {
          const value = asNumber(match[i + 1]);
          if (value === -1) return; // a word that is not a number ("three local tools" counts; "the local tools" does not)
          if (value !== expectedCounts[kind]) {
            staleCounts.push(`${file}: "${match[0]}" (${kind} is ${expectedCounts[kind]})`);
          }
        });
      }
    }
  }
  check(
    results,
    "Tool counts in docs and public pages",
    staleCounts.length === 0,
    staleCounts.length ? staleCounts.join("; ") : `${countSurfaces.length} files agree with lib/tools.js`
  );

  const readme = read("README.md");
  check(
    results,
    "README tool count",
    readme.includes(`${PUBLIC_METADATA.selfHostedToolCount} tools`) &&
      readme.includes(`${PUBLIC_METADATA.readOnlyToolCount} read-only`) &&
      readme.includes(`${PUBLIC_METADATA.writePathToolCount} write-path`),
    "README must state tool count and safety annotation breakdown"
  );
  check(
    results,
    "README session auth",
    /session-based auth|session tokens|browser-session credentials|browser session/i.test(readme),
    "README should describe session-based authentication approach"
  );
  check(
    results,
    "README category thesis",
    readme.includes("Catch up on Slack without reading it.") &&
      readme.includes("How it works") &&
      readme.includes("Two ways into Slack") &&
      readme.includes("Local and hosted"),
    "README must lead with the job it does, plus systems proof and the local/hosted value split"
  );
  check(
    results,
    "README download proof",
    readme.includes("img.shields.io/npm/dw/%40jtalk22%2Fslack-mcp"),
    "README must use the dynamic weekly npm download badge"
  );

  // Tool profiles must agree with the counts the README publishes, and must
  // never advertise a hosted upgrade stub to someone who narrowed their surface
  // to save schema cost. Both sides drifted once; this is the gate.
  check(
    results,
    "tool profile counts match published claims",
    TOOLS.length === PUBLIC_METADATA.selfHostedToolCount &&
      READ_TOOLS.length === PUBLIC_METADATA.readOnlyToolCount &&
      ESSENTIALS_TOOLS.length === 6,
    `all=${TOOLS.length} (claimed ${PUBLIC_METADATA.selfHostedToolCount}), read=${READ_TOOLS.length} (claimed ${PUBLIC_METADATA.readOnlyToolCount}), essentials=${ESSENTIALS_TOOLS.length}`
  );

  const schemaBudgets = measureToolProfileBudgets();
  const schemaBudgetDrift = verifySchemaBudgetSurface({
    readmeText: readme,
    svgText: read("docs/images/diagram-schema-budget.svg"),
    budgets: schemaBudgets,
  });
  check(
    results,
    "schema-budget diagram and README alt text match lib/tools.js",
    schemaBudgetDrift.length === 0,
    schemaBudgetDrift.length === 0
      ? `essentials=${schemaBudgets.essentials.formattedTokens} (${schemaBudgets.essentials.pct}%), read=${schemaBudgets.read.formattedTokens} (${schemaBudgets.read.pct}%), all=${schemaBudgets.all.formattedTokens} (${schemaBudgets.all.pct}%)`
      : `${schemaBudgetDrift.join("; ")} — run node scripts/measure-tool-schema.js`
  );

  // 5.0.0 removed the hosted upgrade stubs. No profile — including "all" —
  // may advertise a tool that exists to point at a paid tier, and no handler
  // may return an upgrade payload in place of doing the work.
  const retiredStubs = ["slack_smart_search", "slack_triage"];
  const stubLeaks = ["all", "read", "essentials"].flatMap((profile) =>
    resolveToolProfile(profile)
      .tools.map((tool) => tool.name)
      .filter((name) => retiredStubs.includes(name))
      .map((name) => `${profile}:${name}`)
  );
  const paidTierDescriptions = TOOLS
    .filter((tool) => /hosted-only|upgrade to Pro|\$19\/mo|signup|free tier/i.test(tool.description))
    .map((tool) => tool.name);
  const handlersSource = read("lib/handlers.js");
  const upgradePayloadMarkers = ["tool_requires_hosted", "signup_url", "pro_value_prop"].filter((m) => handlersSource.includes(m));
  const shippedScriptAndTemplatePaths = [
    ...(packageJson.files || []).filter((entry) => entry.startsWith("scripts/") && existsSync(join(ROOT, entry))),
    ...readdirSync(join(ROOT, "templates", "workflow-profiles"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => `templates/workflow-profiles/${f}`),
  ];
  const shippedRuntimeAndWorkerPaths = [
    ...readdirSync(join(ROOT, "src")).filter((f) => f.endsWith(".js")).map((f) => `src/${f}`),
    ...readdirSync(join(ROOT, "lib")).filter((f) => f.endsWith(".js")).map((f) => `lib/${f}`),
    ...shippedScriptAndTemplatePaths,
    ...(existsSync(join(ROOT, "workers", "mcp-worker.js")) ? ["workers/mcp-worker.js"] : []),
  ];
  const shippedPlanPriceLeaks = Array.from(
    new Set([
      ...shippedRuntimeAndWorkerPaths.filter((relPath) =>
        /\$\d+\/mo\b|\bPro or Team\b|\d+\s+AI tool calls|tool_requires_hosted|slack_smart_search|slack_triage/i.test(read(relPath))
      ),
      ...shippedScriptAndTemplatePaths.filter((relPath) => /free tier/i.test(read(relPath))),
    ])
  );
  check(
    results,
    "no hosted upgrade stub in any profile",
    stubLeaks.length === 0 &&
      paidTierDescriptions.length === 0 &&
      upgradePayloadMarkers.length === 0 &&
      shippedPlanPriceLeaks.length === 0,
    [
      stubLeaks.length ? `advertised: ${stubLeaks.join(", ")}` : "",
      paidTierDescriptions.length ? `paid-tier copy in: ${paidTierDescriptions.join(", ")}` : "",
      upgradePayloadMarkers.length ? `upgrade payload markers in lib/handlers.js: ${upgradePayloadMarkers.join(", ")}` : "",
      shippedPlanPriceLeaks.length ? `price/plan/quota copy in shipped assets: ${shippedPlanPriceLeaks.join(", ")}` : "",
    ].filter(Boolean).join("; ") || "every advertised tool and shipped template/script does its own work"
  );

  // The protocol claim is a test, not a sentence. The README may say
  // 2026-07-28 only while the proof exists; the HTTP entry may not mint a
  // session; nothing may still import the retired v1 SDK.
  const eraTestExists = existsSync(join(ROOT, "test", "mcp-era.test.js"));
  check(
    results,
    "README protocol claim is backed by test/mcp-era.test.js",
    readme.includes("2026-07-28") && eraTestExists,
    eraTestExists ? "claim and proof both present" : "README claims 2026-07-28 without test/mcp-era.test.js"
  );
  const httpSource = read("src/server-http.js");
  check(
    results,
    "HTTP entry is stateless",
    !httpSource.includes("sessionIdGenerator") && httpSource.includes("createMcpHandler"),
    "src/server-http.js must serve per request via createMcpHandler and never mint a session"
  );
  const v1Importers = ["src", "lib"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".js"))
      .map((name) => `${dir}/${name}`)
      .filter((relPath) => read(relPath).includes("@modelcontextprotocol/sdk"))
  );
  check(
    results,
    "no import of the retired @modelcontextprotocol/sdk v1 package",
    v1Importers.length === 0 && !Object.keys(packageJson.dependencies || {}).includes("@modelcontextprotocol/sdk"),
    v1Importers.length === 0 ? "runtime is on SDK v2" : v1Importers.join(", ")
  );

  const unknownProfileNames = [...READ_TOOLS, ...ESSENTIALS_TOOLS].filter(
    (name) => !TOOLS.some((tool) => tool.name === name)
  );
  check(
    results,
    "profile tool names all resolve",
    unknownProfileNames.length === 0,
    unknownProfileNames.length === 0 ? "no rotted names" : unknownProfileNames.join(", ")
  );

  // A script the public docs invite people to run must actually ship in the
  // package. The token-cost claim is only as good as the reader's ability to
  // reproduce it from what they installed.
  const publishedScripts = (packageJson.files || []).filter((entry) => entry.startsWith("scripts/"));
  const docInvitedScripts = Array.from(
    new Set(Array.from(readme.matchAll(/scripts\/([a-z0-9-]+\.js)/g), (match) => `scripts/${match[1]}`))
  );
  const unshippedInvited = docInvitedScripts.filter((path) => !publishedScripts.includes(path));
  check(
    results,
    "README-invited scripts ship in the package",
    unshippedInvited.length === 0,
    unshippedInvited.length === 0
      ? `${docInvitedScripts.length} referenced, all in files[]`
      : `not published: ${unshippedInvited.join(", ")}`
  );

  const cliHelpResult = runNode(["src/cli.js", "--help"]);
  check(
    results,
    "CLI client-neutral help",
    cliHelpResult.status === 0 &&
      cliHelpResult.stdout.includes(`${PUBLIC_METADATA.selfHostedToolCount} tools for any stdio MCP client`) &&
      cliHelpResult.stdout.includes(`'read' advertises the ${PUBLIC_METADATA.readOnlyToolCount}`) &&
      cliHelpResult.stdout.includes(`'all' is the default (${PUBLIC_METADATA.selfHostedToolCount})`) &&
      !cliHelpResult.stdout.includes("Full Slack access for Claude"),
    cliHelpResult.stdout || cliHelpResult.stderr || "no output"
  );

  // One design-token vocabulary: the shared :root block from lib/public-pages.js
  // must appear byte-identical on every generated page.
  for (const pagePath of [
    "index.html",
    "public/share.html",
    "public/demo.html",
    "public/demo-video.html",
    "public/proof-reel.html",
    "public/demo-slack-mcp.html",
  ]) {
    check(
      results,
      `${pagePath} canonical design tokens`,
      read(pagePath).includes(DESIGN_TOKENS),
      "expected the shared :root vocabulary emitted by {{DESIGN_TOKENS}}"
    );
  }

  // Retired token names must not re-enter the templates.
  const fossilTokens = ["--teal", "--coral", "--ground", "--bg-primary", "--accent", "--claude-orange"];
  for (const templateName of readdirSync(join(ROOT, "templates", "public-pages"))) {
    const templateSource = read(join("templates", "public-pages", templateName));
    const fossilsFound = fossilTokens.filter((token) => templateSource.includes(token));
    check(
      results,
      `templates/public-pages/${templateName} fossil-token free`,
      fossilsFound.length === 0,
      fossilsFound.length === 0 ? "no retired token names" : fossilsFound.join(", ")
    );
  }

  const proofReel = read("public/proof-reel.html");
  check(
    results,
    "Proof reel contract",
    proofReel.includes("47 unread") &&
      proofReel.includes("slack_conversations_unreads") &&
      proofReel.includes("slack_conversations_mark") &&
      proofReel.includes("reel-complete"),
    "proof reel must show the outcome, real tool names, and deterministic completion state"
  );

  const docsIndex = read("docs/INDEX.md");
  check(
    results,
    "Docs index core links",
    docsIndex.includes("Setup Guide") &&
      docsIndex.includes("Architecture") &&
      docsIndex.includes("Troubleshooting"),
    "docs/INDEX.md must link core documentation"
  );

  const supportBoundaries = read("docs/SUPPORT-BOUNDARIES.md");
  check(
    results,
    "Support boundaries company-led",
    supportBoundaries.includes("Operated by Revasser") &&
      !supportBoundaries.includes("Maintained by James Lambert"),
    "docs/SUPPORT-BOUNDARIES.md must use company-led support wording"
  );

  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  // The hosted tier connects with a Slack session, which Slack can still
  // rotate (PUBLIC_METADATA.hostedSlackOAuthLive is false). While that is so,
  // nothing this repository publishes or prints may say the hosted tier ends
  // rotation. Two lines describe Slack's own server, not the hosted tier, and
  // are allowed by their exact text; every hit and every allowance is printed.
  if (!PUBLIC_METADATA.hostedSlackOAuthLive) {
    const aboutSlacksOwnServer = new Set([
      '<text x="328" y="565" class="mono muted" font-size="11" text-anchor="middle">PERMANENT OAUTH · ORGANIZATION GOVERNANCE</text>',
    ]);
    const hostedOAuthWording = /managed oauth|hosted oauth/i;
    const files = [
      "README.md",
      "index.html",
      "smithery.yaml",
      "lib/public-pages.js",
      ".github/launch-posts.md",
      ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`),
      ...readdirSync(join(ROOT, "docs", "images")).filter((f) => f.endsWith(".svg")).map((f) => `docs/images/${f}`),
      ...readdirSync(join(ROOT, "templates", "public-pages")).map((f) => `templates/public-pages/${f}`),
      ...readdirSync(join(ROOT, "public")).filter((f) => f.endsWith(".html")).map((f) => `public/${f}`),
    ];
    const hits = [];
    const allowed = [];
    for (const rel of files) {
      read(rel).split("\n").forEach((line, index) => {
        // The package description names the OAuth that guards the hosted MCP
        // endpoint, which is real; it says nothing about the Slack connection.
        const text = line.split(PUBLIC_METADATA.canonicalShortDescription).join("");
        const claims = HOSTED_PERMANENCE_CLAIM.test(text) || (/hosted/i.test(text) && hostedOAuthWording.test(text));
        if (!claims) return;
        if (aboutSlacksOwnServer.has(line.trim())) {
          allowed.push(`${rel}:${index + 1}`);
          return;
        }
        hits.push(`${rel}:${index + 1}`);
      });
    }
    for (const surface of HOSTED_SURFACES) {
      for (const line of hostedPitch(surface, { oauthLive: false })) {
        if (HOSTED_PERMANENCE_CLAIM.test(line)) hits.push(`hostedPitch(${surface})`);
      }
    }
    resetLifeboatThrottle();
    const lifeboat = JSON.stringify(buildLifeboatPayload({ slack_error: "token_expired" }, { now: 1, hostedOAuthLive: false }));
    resetLifeboatThrottle();
    if (HOSTED_PERMANENCE_CLAIM.test(lifeboat) || /revasserlabs/.test(lifeboat)) hits.push("the token-death message");
    check(
      results,
      "Hosted tier is not said to end session rotation",
      hits.length === 0,
      hits.length
        ? `claims at: ${hits.join(", ")}`
        : `${files.length} files, ${HOSTED_SURFACES.length} CLI surfaces and the token-death message read; allowed as Slack's own server: ${allowed.join(", ") || "none"}`
    );
  }

  writeFileSync(REPORT_PATH, buildReport(results), "utf8");
  console.log(`Wrote ${REPORT_PATH}`);

  if (results.some((result) => !result.ok)) {
    process.exit(1);
  }
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main();
}
