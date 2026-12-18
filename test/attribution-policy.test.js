import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Who may be credited for a commit (scripts/check-owner-attribution.sh):
// people, always; an assistant, an agent or a bot, never. Each case makes one
// real commit in a throwaway repository and runs the real script on it.

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "check-owner-attribution.sh");
const skip = process.platform === "win32" ? "the script is bash; the Linux and macOS runs cover it" : false;

const OWNER = { name: "jtalk22", email: "owner@example.com" };
const GITHUB = { name: "GitHub", email: "noreply@github.com" };
const PERSON = { name: "Maria Ortiz", email: "maria@example.com" };

const repos = [];
after(() => {
  for (const dir of repos) {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

// No global or system git config reaches these repositories, so the result
// does not depend on who runs the suite.
const CLEAN_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function git(dir, args, env = {}) {
  const result = spawnSync("git", args, { cwd: dir, env: { ...process.env, ...CLEAN_GIT, ...env }, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

function commit(dir, { author, committer, message }) {
  writeFileSync(join(dir, "file.txt"), `${Math.random()}\n`);
  git(dir, ["add", "file.txt"]);
  git(dir, ["commit", "-q", "-m", message], {
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: committer.name,
    GIT_COMMITTER_EMAIL: committer.email,
  });
}

/** Run the script on one commit. `fork` says whether this is a fork pull request. */
function check({ author, committer = author, message = "fix: a change", fork = false, ownerEmailKnown = true, expectedEmail, allowGithubWebCommitter = true }) {
  const dir = mkdtempSync(join(tmpdir(), "attribution-"));
  repos.push(dir);
  git(dir, ["init", "-q", "-b", "main"]);
  commit(dir, { author: OWNER, committer: OWNER, message: "chore: base" });
  commit(dir, { author, committer, message });
  const resolvedExpectedEmail = expectedEmail !== undefined
    ? expectedEmail
    : (ownerEmailKnown ? OWNER.email : "");
  const result = spawnSync("bash", [SCRIPT, "HEAD~1..HEAD"], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      ...CLEAN_GIT,
      EXPECTED_GIT_NAME: OWNER.name,
      // A fork pull request does not receive the repository's variables.
      EXPECTED_GIT_EMAIL: resolvedExpectedEmail,
      IS_FORK_PR: fork ? "true" : "false",
      SKIP_LOCAL_CONFIG_CHECK: "1",
      ALLOW_GITHUB_WEB_COMMITTER: allowGithubWebCommitter ? "1" : "0",
    },
  });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

const forkPr = (extra) => check({ fork: true, ownerEmailKnown: false, ...extra });

test("the owner's own commit passes", { skip }, () => {
  assert.equal(check({ author: OWNER }).ok, true);
});

test("a person's commit passes on their fork pull request", { skip }, () => {
  const result = forkPr({ author: PERSON });
  assert.equal(result.ok, true, result.output);
});

test("the owner's commit onto a contributor's fork pull request passes when owner email is withheld", { skip }, () => {
  const direct = forkPr({ author: OWNER });
  assert.equal(direct.ok, true, direct.output);

  const withoutWebFlag = forkPr({ author: OWNER, allowGithubWebCommitter: false });
  assert.equal(withoutWebFlag.ok, true, withoutWebFlag.output);

  const noreply = forkPr({ author: { name: OWNER.name, email: "141901428+jtalk22@users.noreply.github.com" } });
  assert.equal(noreply.ok, true, noreply.output);

  const viaGithubWeb = forkPr({ author: OWNER, committer: GITHUB });
  assert.equal(viaGithubWeb.ok, true, viaGithubWeb.output);

  const rebasedContributor = forkPr({ author: PERSON, committer: OWNER });
  assert.equal(rebasedContributor.ok, true, rebasedContributor.output);

  const rebasedContributorNoreply = forkPr({
    author: PERSON,
    committer: { name: OWNER.name, email: "141901428+jtalk22@users.noreply.github.com" },
  });
  assert.equal(rebasedContributorNoreply.ok, true, rebasedContributorNoreply.output);

  // Mixed fork PR branch: contributor commit followed by maintainer polish commit.
  const dir = mkdtempSync(join(tmpdir(), "attribution-mixed-"));
  repos.push(dir);
  git(dir, ["init", "-q", "-b", "main"]);
  commit(dir, { author: OWNER, committer: OWNER, message: "chore: base" });
  commit(dir, { author: PERSON, committer: PERSON, message: "fix: contributor change" });
  commit(dir, { author: OWNER, committer: OWNER, message: "test: maintainer follow-up" });
  const mixed = spawnSync("bash", [SCRIPT, "HEAD~2..HEAD"], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      ...CLEAN_GIT,
      EXPECTED_GIT_NAME: OWNER.name,
      EXPECTED_GIT_EMAIL: "",
      IS_FORK_PR: "true",
      SKIP_LOCAL_CONFIG_CHECK: "1",
      ALLOW_GITHUB_WEB_COMMITTER: "1",
    },
  });
  assert.equal(mixed.status, 0, `${mixed.stdout}${mixed.stderr}`);
});

test("an owner-authored commit on a fork pull request still requires the owner or GitHub as committer", { skip }, () => {
  const result = forkPr({ author: OWNER, committer: PERSON });
  assert.equal(result.ok, false);
  assert.match(result.output, /has committer/);
  assert.match(result.output, /\(expected 'jtalk22'\)/);
});

test("an owner-named commit on a fork pull request cannot carry an agent or empty address", { skip }, () => {
  const agentAuthor = forkPr({ author: { name: OWNER.name, email: "bot@anthropic.com" } });
  assert.equal(agentAuthor.ok, false);
  assert.match(agentAuthor.output, /assistant, an agent or a bot/);

  const agentCommitter = forkPr({ author: OWNER, committer: { name: OWNER.name, email: "bot@anthropic.com" } });
  assert.equal(agentCommitter.ok, false);
  assert.match(agentCommitter.output, /has committer/);

  const emptyAuthorEmail = forkPr({ author: { name: OWNER.name, email: "" }, committer: OWNER });
  assert.equal(emptyAuthorEmail.ok, false);
});

test("an owner-named commit with an unexpected email, wrong casing, or missing owner email cannot pass via contributor fallbacks", { skip }, () => {
  const wrongOwner = { name: OWNER.name, email: "other@example.com" };

  const direct = check({ author: wrongOwner });
  assert.equal(direct.ok, false);
  assert.match(direct.output, /has author 'jtalk22 <other@example\.com>' \(expected 'jtalk22 <owner@example\.com>'\)/);
  assert.doesNotMatch(direct.output, /by contributor 'jtalk22'/);

  // Squash-merge / GitHub web commit on main must not accept an owner-named author with the wrong email.
  const viaGithubOnMain = check({ author: wrongOwner, committer: GITHUB });
  assert.equal(viaGithubOnMain.ok, false);
  assert.match(viaGithubOnMain.output, /has author 'jtalk22 <other@example\.com>'/);

  // Rebase onto main by the owner must not accept an owner-named author with the wrong email.
  const viaOwnerRebaseOnMain = check({ author: wrongOwner, committer: OWNER });
  assert.equal(viaOwnerRebaseOnMain.ok, false);
  assert.match(viaOwnerRebaseOnMain.output, /has author 'jtalk22 <other@example\.com>'/);

  // Local pre-push to a fork (IS_FORK_PR=true with local owner email known) still enforces owner email.
  const localForkPushWrongAuthor = check({ author: wrongOwner, fork: true, ownerEmailKnown: true });
  assert.equal(localForkPushWrongAuthor.ok, false);
  assert.match(localForkPushWrongAuthor.output, /has author 'jtalk22 <other@example\.com>'/);

  const localForkPushWrongCommitter = check({ author: PERSON, committer: wrongOwner, fork: true, ownerEmailKnown: true });
  assert.equal(localForkPushWrongCommitter.ok, false);
  assert.match(localForkPushWrongCommitter.output, /has committer 'jtalk22 <other@example\.com>'/);

  // Case-variant handle spoofing ("JTalk22") cannot masquerade as an external contributor on fork PRs or main.
  const caseSpoofOnFork = forkPr({ author: { name: "JTalk22", email: "other@example.com" }, committer: PERSON });
  assert.equal(caseSpoofOnFork.ok, false);
  assert.match(caseSpoofOnFork.output, /expected exact owner name 'jtalk22'/);

  const caseSpoofOnMain = check({ author: { name: "JTalk22", email: OWNER.email }, committer: GITHUB });
  assert.equal(caseSpoofOnMain.ok, false);

  const missingOwnerEmail = check({ author: OWNER, fork: false, ownerEmailKnown: false });
  assert.equal(missingOwnerEmail.ok, false);
  assert.match(missingOwnerEmail.output, /Missing EXPECTED_GIT_EMAIL/);

  const whitespaceOwnerEmail = check({ author: OWNER, fork: false, expectedEmail: "   " });
  assert.equal(whitespaceOwnerEmail.ok, false);
  assert.match(whitespaceOwnerEmail.output, /Missing EXPECTED_GIT_EMAIL/);
});

test("an assistant, an agent or a bot is refused as committer of a person's fork commit", { skip }, () => {
  const result = forkPr({ author: PERSON, committer: { name: "Claude", email: "noreply@anthropic.com" } });
  assert.equal(result.ok, false);
  assert.match(result.output, /has committer 'Claude <noreply@anthropic\.com>'/);
});

test("a person's commit passes when GitHub squash-merges it", { skip }, () => {
  const result = check({ author: PERSON, committer: GITHUB });
  assert.equal(result.ok, true, result.output);
});

test("a person's commit passes when the owner rebases it", { skip }, () => {
  const result = check({ author: PERSON, committer: OWNER });
  assert.equal(result.ok, true, result.output);
});

test("a person may be named as a co-author", { skip }, () => {
  const result = check({ author: OWNER, message: "fix: a change\n\nCo-authored-by: Maria Ortiz <maria@example.com>" });
  assert.equal(result.ok, true, result.output);
});

test("a person's commit pushed to a branch of this repository by someone else is refused", { skip }, () => {
  // Not a fork pull request, not GitHub, not the owner: nobody else may push here.
  const result = check({ author: PERSON, committer: PERSON });
  assert.equal(result.ok, false);
  assert.match(result.output, /has committer/);
});

const AGENTS = [
  { name: "Claude", email: "noreply@anthropic.com" },
  { name: "copilot-swe-agent[bot]", email: "198982749+Copilot@users.noreply.github.com" },
  { name: "Copilot", email: "copilot@github.com" },
  { name: "ChatGPT", email: "noreply@openai.com" },
  { name: "Codex", email: "codex@openai.com" },
  { name: "google-labs-jules[bot]", email: "161369871+google-labs-jules[bot]@users.noreply.github.com" },
  { name: "devin-ai-integration[bot]", email: "158243242+devin-ai-integration[bot]@users.noreply.github.com" },
  { name: "Cursor Agent", email: "cursoragent@cursor.com" },
  { name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" },
  { name: "Gemini", email: "gemini@google.com" },
  { name: "aider", email: "aider@aider.chat" },
  { name: "My AI Assistant", email: "me@example.com" },
  { name: "Claude Code", email: "someone@example.com" },
  { name: "claude", email: "someone@example.com" },
  { name: "Research Agent", email: "someone@example.com" },
];

test("an assistant, an agent or a bot is never accepted as author, on a fork or on main", { skip }, () => {
  for (const agent of AGENTS) {
    const onFork = forkPr({ author: agent });
    assert.equal(onFork.ok, false, `fork: ${agent.name} must be refused`);
    assert.match(onFork.output, /assistant, an agent or a bot/, agent.name);

    const squashed = check({ author: agent, committer: GITHUB });
    assert.equal(squashed.ok, false, `squash: ${agent.name} must be refused`);
  }
});

// People whose names or addresses share a word with a tool. Refusing them would
// turn away the contributors this rule exists to credit.
const PEOPLE_WHO_LOOK_LIKE_TOOLS = [
  { name: "Maria Ortiz", email: "maria@startup.ai" },
  { name: "Ai Weiwei", email: "ai@weiwei.example" },
  { name: "Jules Verne", email: "jules@verne.example" },
  { name: "Devin Booker", email: "devin@example.com" },
  { name: "Claude Dupont", email: "claude@dupont.example" },
  { name: "Abbot Costello", email: "abbot@example.com" },
  { name: "Gemma Chan", email: "gemma@example.com" },
];

test("a person whose name or address shares a word with a tool is still a person", { skip }, () => {
  for (const person of PEOPLE_WHO_LOOK_LIKE_TOOLS) {
    const onFork = forkPr({ author: person });
    assert.equal(onFork.ok, true, `${person.name} <${person.email}>: ${onFork.output}`);
    const asCoauthor = check({ author: OWNER, message: `fix: a change\n\nCo-authored-by: ${person.name} <${person.email}>` });
    assert.equal(asCoauthor.ok, true, `co-author ${person.name}: ${asCoauthor.output}`);
  }
});

test("an assistant, an agent or a bot is never accepted as co-author, whoever wrote the commit", { skip }, () => {
  for (const agent of AGENTS) {
    const trailer = `Co-authored-by: ${agent.name} <${agent.email}>`;
    for (const author of [OWNER, PERSON]) {
      const result = check({
        author,
        committer: author === OWNER ? OWNER : GITHUB,
        message: `fix: a change\n\n${trailer}`,
      });
      assert.equal(result.ok, false, `${agent.name} as co-author of ${author.name}`);
    }
  }
});

test("one agent among several co-authors refuses the commit and names the line", { skip }, () => {
  const result = check({
    author: OWNER,
    message: "fix: a change\n\nCo-authored-by: Maria Ortiz <maria@example.com>\nco-authored-by: Claude <noreply@anthropic.com>",
  });
  assert.equal(result.ok, false);
  assert.match(result.output, /co-authored-by: Claude/i);
  assert.doesNotMatch(result.output, /Maria Ortiz/);
});

test("a sign-off or a review trailer is held to the same rule as a co-author", { skip }, () => {
  const person = check({ author: OWNER, message: "fix: a change\n\nSigned-off-by: Maria Ortiz <maria@startup.ai>\nReviewed-by: Jules Verne <jules@verne.example>" });
  assert.equal(person.ok, true, person.output);
  for (const trailer of ["Signed-off-by: Claude <noreply@anthropic.com>", "Reviewed-by: copilot-swe-agent[bot] <198982749+Copilot@users.noreply.github.com>"]) {
    const agent = check({ author: OWNER, message: `fix: a change\n\n${trailer}` });
    assert.equal(agent.ok, false, trailer);
    assert.match(agent.output, /in a trailer/);
  }
});

test("a tool named in the message itself is refused even when a trailer is clean", { skip }, () => {
  const result = check({ author: OWNER, message: "fix: written with Copilot\n\nCo-authored-by: Maria Ortiz <maria@startup.ai>" });
  assert.equal(result.ok, false);
  assert.match(result.output, /disallowed attribution markers/);
});

test("the tool-name markers are still refused in a commit message", { skip }, () => {
  for (const message of ["fix: thing\n\nGenerated with a tool", "fix: thing written by Claude", "fix: ask GPT", "fix: Copilot did it", "fix: an AI wrote this"]) {
    assert.equal(check({ author: OWNER, message }).ok, false, message);
    assert.equal(forkPr({ author: PERSON, message }).ok, false, `fork: ${message}`);
  }
});

test("Dependabot keeps its exception, as author and as co-author", { skip }, () => {
  const dependabot = { name: "dependabot[bot]", email: "49699333+dependabot[bot]@users.noreply.github.com" };
  const authored = check({ author: dependabot, committer: GITHUB, message: "build(deps): bump a thing" });
  assert.equal(authored.ok, true, authored.output);
  const trailer = check({
    author: OWNER,
    message: "build(deps): bump a thing\n\nCo-authored-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>",
  });
  assert.equal(trailer.ok, true, trailer.output);
  // The sign-off Dependabot really writes, read from this repository's history.
  const signedOff = check({
    author: dependabot,
    committer: GITHUB,
    message: "build(deps): bump a thing\n\nSigned-off-by: dependabot[bot] <support@github.com>",
  });
  assert.equal(signedOff.ok, true, signedOff.output);
});

test("a name that merely looks like Dependabot is not the exception", { skip }, () => {
  const fake = { name: "dependabot[bot]", email: "someone@example.com" };
  assert.equal(check({ author: fake, committer: GITHUB }).ok, false);
  assert.equal(check({ author: OWNER, message: "fix: x\n\nCo-authored-by: dependabot[bot] <someone@example.com>" }).ok, false);
});

test("an author with no name or no email is refused", { skip }, () => {
  assert.equal(forkPr({ author: { name: "Maria Ortiz", email: "" }, committer: PERSON }).ok, false);
});
