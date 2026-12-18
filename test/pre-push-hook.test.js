import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The pre-push hook checks attribution the way CI would check the branch it
// pushes: strictly for this repository, as a fork pull request anywhere else.
// On 8 December 2026 a maintainer push of a one-line fix to a contributor's
// pull request branch was refused locally for the contributor's own commits,
// which CI had already passed. Each case runs the real hook in a throwaway
// repository holding one contributor commit.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const skip = process.platform === "win32" ? "the hook is bash; the Linux and macOS runs cover it" : false;
const OWNER = { name: "jtalk22", email: "owner@example.com" };
const PERSON = { name: "Maria Ortiz", email: "maria@example.com" };
const CLEAN_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const repos = [];
after(() => { for (const dir of repos) rmSync(dir, { recursive: true, force: true }); });

function git(dir, args, env = {}) {
  const result = spawnSync("git", args, { cwd: dir, env: { ...process.env, ...CLEAN_GIT, ...env }, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
}

function repoWithCommits(commits) {
  const dir = mkdtempSync(join(tmpdir(), "pre-push-"));
  repos.push(dir);
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.name", OWNER.name]);
  git(dir, ["config", "user.email", OWNER.email]);
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, ".githooks"));
  copyFileSync(join(ROOT, "scripts", "check-owner-attribution.sh"), join(dir, "scripts", "check-owner-attribution.sh"));
  copyFileSync(join(ROOT, ".githooks", "pre-push"), join(dir, ".githooks", "pre-push"));
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "chore: base"]);
  commits.forEach(({ author, committer = author, file }, idx) => {
    writeFileSync(join(dir, file || `change-${idx}.txt`), `a change ${idx}\n`);
    git(dir, ["add", file || `change-${idx}.txt`]);
    git(dir, ["commit", "-q", "-m", `fix: change ${idx}`], {
      GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email,
    });
  });
  return dir;
}

function prePush(url, env = {}, commits = [{ author: PERSON, file: "theirs.txt" }]) {
  const dir = repoWithCommits(commits);
  const { IS_FORK_PR, ...inherited } = process.env;
  const result = spawnSync("bash", [join(dir, ".githooks", "pre-push"), "target", url], {
    cwd: dir, encoding: "utf8", env: { ...inherited, ...CLEAN_GIT, ...env },
  });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

test("a push to a contributor's fork is checked as a fork pull request, so their commits pass", { skip }, () => {
  const result = prePush("git@github.com:maria/slack-mcp-server.git");
  assert.equal(result.ok, true, result.output);
  assert.match(result.output, /checking as a fork pull request/);
});

test("a maintainer polish commit on top of a contributor's branch passes pre-push to their fork, while a wrong owner email is refused", { skip }, () => {
  const validPolish = prePush("git@github.com:maria/slack-mcp-server.git", {}, [
    { author: PERSON, file: "theirs.txt" },
    { author: OWNER, file: "polish.txt" },
  ]);
  assert.equal(validPolish.ok, true, validPolish.output);

  const wrongOwnerEmail = prePush("git@github.com:maria/slack-mcp-server.git", {}, [
    { author: PERSON, file: "theirs.txt" },
    { author: { name: OWNER.name, email: "wrong@example.com" }, file: "polish.txt" },
  ]);
  assert.equal(wrongOwnerEmail.ok, false);
  assert.match(wrongOwnerEmail.output, /has author 'jtalk22 <wrong@example\.com>'/);
});

for (const url of [
  "git@github.com:jtalk22/slack-mcp-server.git",
  "https://github.com/jtalk22/slack-mcp-server",
  "https://github.com/JTalk22/Slack-MCP-Server.git",
]) {
  test(`a push to this repository stays strict (${url})`, { skip }, () => {
    const result = prePush(url);
    assert.equal(result.ok, false);
    assert.match(result.output, /has committer/);
  });
}

test("an IS_FORK_PR the caller set is left as it is", { skip }, () => {
  const result = prePush("git@github.com:maria/slack-mcp-server.git", { IS_FORK_PR: "false" });
  assert.equal(result.ok, false);
});
