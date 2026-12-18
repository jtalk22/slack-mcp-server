import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  TOOLS,
  ESSENTIALS_TOOLS,
  READ_TOOLS,
  readOnlyToolNames,
  resolveToolProfile,
  getActiveToolProfile,
} from "../lib/tools.js";
import {
  measureToolProfileBudgets,
  verifySchemaBudgetSurface,
} from "../scripts/check-public-surface-integrity.js";

test("default (empty / 'all') advertises the full canonical surface", () => {
  for (const value of ["", "all", "  ALL ", undefined, null]) {
    const r = resolveToolProfile(value);
    assert.equal(r.profile, "all", `value ${JSON.stringify(value)} → all`);
    assert.equal(r.tools.length, TOOLS.length);
    assert.equal(r.tools, TOOLS, "returns the canonical array by reference for 'all'");
  }
});

test("essentials is the six-tool common-case slice", () => {
  const r = resolveToolProfile("essentials");
  assert.equal(r.profile, "essentials");
  assert.deepEqual(r.tools.map((t) => t.name).sort(), [...ESSENTIALS_TOOLS].sort());
  assert.ok(r.tools.length < TOOLS.length, "essentials is a strict subset");
  const names = new Set(r.tools.map((t) => t.name));
  assert.ok(names.has("slack_send_message"), "the one JTBD write is present");
  assert.ok(!names.has("slack_add_reaction"), "non-core writes are excluded");
});

test("read profile is the 15 read-only operations", () => {
  const r = resolveToolProfile("read");
  assert.equal(r.profile, "read");
  assert.deepEqual(r.tools.map((t) => t.name).sort(), [...READ_TOOLS].sort());
  assert.equal(r.tools.length, 15, "must match the README\'s read-only table");
  assert.ok(!r.tools.some((t) => t.name === "slack_send_message"), "no write tools in read profile");
});

test("no profile advertises a hosted upgrade stub — the surface is Slack-only", () => {
  // 5.0.0 removed the two tools that made no Slack call and returned an
  // upgrade payload. Nothing in any profile may point at a paid tier again.
  const retired = ["slack_smart_search", "slack_triage"];
  for (const profile of ["all", "read", "essentials"]) {
    const names = resolveToolProfile(profile).tools.map((t) => t.name);
    for (const stub of retired) {
      assert.ok(!names.includes(stub), `${profile} must not advertise ${stub}`);
    }
  }
  assert.equal(TOOLS.length, 25, "25 tools: 15 read + 7 write + 3 local workflow");
  for (const tool of TOOLS) {
    assert.ok(!/hosted-only|upgrade to Pro|\$19\/mo|signup/i.test(tool.description), `${tool.name} description must not advertise a paid tier`);
  }
});

test("read profile excludes every tool that writes to the workspace", () => {
  const writeTools = TOOLS
    .filter((t) => t.annotations?.destructiveHint === true)
    .map((t) => t.name);
  const readNames = resolveToolProfile("read").tools.map((t) => t.name);
  for (const name of writeTools) {
    assert.ok(!readNames.includes(name), `read must not include write tool ${name}`);
  }
});

test("READ_TOOLS and ESSENTIALS_TOOLS contain no unknown names (no rot)", () => {
  const known = new Set(TOOLS.map((t) => t.name));
  for (const name of [...READ_TOOLS, ...ESSENTIALS_TOOLS]) {
    assert.ok(known.has(name), `${name} must exist in TOOLS`);
  }
  assert.equal(new Set(READ_TOOLS).size, READ_TOOLS.length, "no duplicates in READ_TOOLS");
});

test("custom comma list keeps known tools in canonical order and drops unknown", () => {
  const r = resolveToolProfile("slack_get_thread, slack_send_message, not_a_tool");
  assert.equal(r.profile, "custom");
  // Canonical order: send_message precedes get_thread in TOOLS.
  assert.deepEqual(r.tools.map((t) => t.name), ["slack_send_message", "slack_get_thread"]);
  assert.deepEqual(r.dropped, ["not_a_tool"]);
  assert.match(r.warning, /dropped unknown tool/);
});

test("a value that matches nothing falls back to all, never to zero", () => {
  const r = resolveToolProfile("totally_unknown_value");
  assert.equal(r.profile, "all");
  assert.equal(r.tools.length, TOOLS.length);
  assert.ok(r.warning, "the fallback is surfaced, not silent");
});

test("getActiveToolProfile: cli --tools beats env, env beats default", () => {
  const viaCli = getActiveToolProfile(["node", "server.js", "--tools=essentials"], { SLACK_MCP_TOOLS: "read" });
  assert.equal(viaCli.profile, "essentials");
  assert.equal(viaCli.source, "cli");

  const viaCliSpace = getActiveToolProfile(["node", "server.js", "--tools", "read"], {});
  assert.equal(viaCliSpace.profile, "read");
  assert.equal(viaCliSpace.source, "cli");

  const viaEnv = getActiveToolProfile(["node", "server.js"], { SLACK_MCP_TOOLS: "read" });
  assert.equal(viaEnv.profile, "read");
  assert.equal(viaEnv.source, "env");

  const dflt = getActiveToolProfile(["node", "server.js"], {});
  assert.equal(dflt.profile, "all");
  assert.equal(dflt.source, "default");
});

test("--tools with a missing operand never swallows the following option", () => {
  for (const trailing of ["--setup", "--profile=work", "--doctor"]) {
    const r = getActiveToolProfile(["node", "server.js", "--tools", trailing], {});
    assert.equal(r.profile, "all", `--tools ${trailing} must not resolve a profile`);
    assert.equal(r.source, "default", `--tools ${trailing} must not count as a cli value`);
  }
  // Trailing --tools with nothing after it is equally a missing operand.
  const bare = getActiveToolProfile(["node", "server.js", "--tools"], {});
  assert.equal(bare.source, "default");
});

test("cli rejects --tools/--profile with a missing operand instead of eating the next flag", () => {
  const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
  for (const argv of [["--tools", "--setup"], ["--profile", "--setup"], ["--tools"]]) {
    const r = spawnSync(process.execPath, [cli, ...argv], { encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 1, `${argv.join(" ")} must exit 1`);
    assert.match(r.stderr, /requires a value/, `${argv.join(" ")} must explain the missing value`);
  }
});

test("slack_get_file and slack_get_canvas are in the read and all profiles and not in essentials", () => {
  const fileTools = ["slack_get_file", "slack_get_canvas"];
  const namesOf = (profile) => resolveToolProfile(profile).tools.map((t) => t.name);
  for (const profile of ["all", "read"]) {
    for (const name of fileTools) {
      assert.ok(namesOf(profile).includes(name), `${profile} advertises ${name}`);
    }
  }
  for (const name of fileTools) {
    assert.ok(!namesOf("essentials").includes(name), `essentials must not advertise ${name}`);
    assert.ok(READ_TOOLS.includes(name), `READ_TOOLS names ${name} explicitly`);
  }
  assert.ok(readOnlyToolNames().includes("slack_get_file") && readOnlyToolNames().includes("slack_get_canvas"));
});

test("essentials tool names all exist in the canonical surface (no rot)", () => {
  const known = new Set(TOOLS.map((t) => t.name));
  for (const name of ESSENTIALS_TOOLS) {
    assert.ok(known.has(name), `${name} must exist in TOOLS`);
  }
});

// SLACK_MCP_EDIT_TOOLS=off: the operator's opt-out for editing and deleting
// their own messages, which are on by default like the other write tools.
test("SLACK_MCP_EDIT_TOOLS=off withholds edit and delete from every profile and leaves the other writes", async () => {
  const { isWritePathTool } = await import("../lib/tools.js");
  for (const value of ["off", "0", "false", "NO", " off "]) {
    const r = getActiveToolProfile([], { SLACK_MCP_EDIT_TOOLS: value });
    const names = r.tools.map((t) => t.name);
    assert.ok(!names.includes("slack_update_message") && !names.includes("slack_delete_message"), value);
    assert.ok(names.includes("slack_send_message") && names.includes("slack_add_reaction"), value);
    assert.deepEqual(r.withheld, ["slack_update_message", "slack_delete_message"]);
    assert.equal(r.editToolsOff, true);
  }
  const custom = getActiveToolProfile([], { SLACK_MCP_EDIT_TOOLS: "off", SLACK_MCP_TOOLS: "slack_delete_message,slack_send_message" });
  assert.deepEqual(custom.tools.map((t) => t.name), ["slack_send_message"], "a custom list cannot bring them back");
  const both = getActiveToolProfile(["--read-only"], { SLACK_MCP_EDIT_TOOLS: "off" });
  assert.ok(!both.tools.some((t) => isWritePathTool(t.name)));
  assert.equal(new Set(both.withheld).size, both.withheld.length, "each withheld tool is named once");
});

test("edit and delete are on by default and for any value other than an off word", () => {
  for (const env of [{}, { SLACK_MCP_EDIT_TOOLS: "" }, { SLACK_MCP_EDIT_TOOLS: "on" }, { SLACK_MCP_EDIT_TOOLS: "1" }]) {
    const r = getActiveToolProfile([], env);
    const names = r.tools.map((t) => t.name);
    assert.ok(names.includes("slack_update_message") && names.includes("slack_delete_message"), JSON.stringify(env));
    assert.equal(r.editToolsOff, false);
  }
});

test("a client calling an edit tool the operator turned off is refused before any handler runs", async () => {
  const { dispatchToolCall } = await import("../lib/mcp-server.js");
  process.env.SLACK_MCP_EDIT_TOOLS = "off";
  try {
    for (const name of ["slack_update_message", "slack_delete_message"]) {
      const result = await dispatchToolCall(name, { channel_id: "C123", timestamp: "1712345678.000100", text: "x" });
      assert.equal(result.isError, true);
      assert.equal(JSON.parse(result.content[0].text).code, "edit_tools_off");
    }
  } finally {
    delete process.env.SLACK_MCP_EDIT_TOOLS;
  }
});

test("diagram-schema-budget.svg and README alt text match live tool-profile schema token estimates", () => {
  const readmeText = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const svgText = readFileSync(new URL("../docs/images/diagram-schema-budget.svg", import.meta.url), "utf8");
  const budgets = measureToolProfileBudgets();

  assert.deepEqual(
    verifySchemaBudgetSurface({ readmeText, svgText, budgets }),
    [],
    "README.md and docs/images/diagram-schema-budget.svg must stay synchronized with scripts/measure-tool-schema.js"
  );

  // Verify negative drift detection across README alt text, SVG <desc>, bar geometry, and labels.
  assert.ok(
    verifySchemaBudgetSurface({
      readmeText: readmeText.replace(budgets.read.formattedTokens, "9,999"),
      svgText,
      budgets,
    }).some((m) => m.includes("README.md alt drift for read"))
  );
  assert.ok(
    verifySchemaBudgetSurface({
      readmeText,
      svgText: svgText.replace(`width="${budgets.read.barWidth}"`, 'width="400"'),
      budgets,
    }).some((m) => m.includes("bar-2 width drift for read"))
  );
  assert.ok(
    verifySchemaBudgetSurface({
      readmeText,
      svgText: svgText.replace(`x="${budgets.essentials.labelX}"`, 'x="999"'),
      budgets,
    }).some((m) => m.includes("value label drift for essentials"))
  );
  assert.ok(
    verifySchemaBudgetSurface({
      readmeText,
      svgText: svgText.replace('x="1080" y="154"', 'x="1100" y="154"'),
      budgets,
    }).some((m) => m.includes("percentage label drift for essentials"))
  );
  assert.ok(
    verifySchemaBudgetSurface({
      readmeText: readmeText.replace("--tools essentials", "--profile essentials"),
      svgText,
      budgets,
    }).some((m) => m.includes("instead of --tools"))
  );
  for (const badGeminiCmd of [
    "gemini mcp add slack -- npx -y @jtalk22/slack-mcp",
    "gemini mcp add -s user slack -- npx -y @jtalk22/slack-mcp",
  ]) {
    assert.ok(
      verifySchemaBudgetSurface({
        readmeText: readmeText.replace(
          "gemini mcp add -s user slack npx -- -y @jtalk22/slack-mcp",
          badGeminiCmd
        ),
        svgText,
        budgets,
      }).some((m) => m.includes("gemini mcp add command places '--' before <commandOrUrl>")),
      `must reject broken command: ${badGeminiCmd}`
    );
  }
});
