/**
 * Canvas HTML to Markdown and plain text.
 *
 * The converter reads markup a stranger can write, so besides the formatting
 * cases there are tests that it stays linear on hostile input and that it never
 * decodes an entity twice.
 *
 * Ported from the fork by @fredng-missionplus (commit 7ac08919), whose sample
 * canvas is kept as the first fixture.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasHtmlToText, extractCanvasImages, decodeEntities } from "../lib/canvas-format.js";

const SAMPLE = `<div class="quip-canvas-content">
  <h1 id="a">Team Hub</h1>
  <h2 id="b">Practices</h2>
  <ul id="c"><li value='1'><span>Tip 1</span><br/></li><li><span>Tip 2</span></li></ul>
  <p id="d" class="line"><b>Role: </b>Designer</p>
  <blockquote><p class="line">&#8220;A quote&#8221; &amp; more</p></blockquote>
  <table><tr><td><p>Event</p></td><td><p>When</p></td></tr><tr><td><p>Launch</p></td><td><p>Friday</p></td></tr></table>
</div>`;

test("markdown covers headings, lists, bold, quotes, tables and entities", () => {
  const md = canvasHtmlToText(SAMPLE, "markdown");
  assert.match(md, /^# Team Hub$/m, "h1 becomes #");
  assert.match(md, /^## Practices$/m, "h2 becomes ##");
  assert.match(md, /^- Tip 1$/m, "list item");
  assert.match(md, /^- Tip 2$/m, "second list item");
  assert.match(md, /\*\*Role:\*\* Designer/, "bold survives and closes before the space");
  assert.match(md, /^> “A quote” & more$/m, "blockquote and entity decode");
  assert.match(md, /^\| Event \| When \|$/m, "table header row");
  assert.match(md, /^\| --- \| --- \|$/m, "table separator");
  assert.match(md, /^\| Launch \| Friday \|$/m, "table body row");
  assert.ok(!/<\/?[a-z][^>]*>/i.test(md), "no raw HTML tags remain");
});

test("text format drops markup marks and keeps the words", () => {
  const txt = canvasHtmlToText(SAMPLE, "text");
  assert.ok(!txt.includes("#"), "no heading marks");
  assert.ok(!txt.includes("**"), "no bold marks");
  assert.ok(!/^>/m.test(txt), "no quote marks");
  assert.ok(txt.includes("Team Hub") && txt.includes("Tip 1") && txt.includes("Designer"));
  assert.match(txt, /Event \| When/, "table cells are still separated");
  assert.ok(!txt.includes("---"), "no markdown table rule");
});

const IMG_HTML = `<div class="quip-canvas-content">
  <p class="line"><img src='/collab-slack-blob/aAW9/F0BKMURQA5A?size_name=thumb_1024' alt="_SLACK_FILE_ALT_PLACEHOLDER_F0BKMURQA5A" width='64' height='46'></p>
  <p class="line"><img src='https://x.example/img.png' alt="a diagram"></p>
  <p class="line"><img src='https://files.slack.com/files-pri/T0123ABCD-F0ZZZZZZZZ9/chart.png'></p>
</div>`;

test("embedded images are found in order with their file IDs", () => {
  const imgs = extractCanvasImages(IMG_HTML);
  assert.equal(imgs.length, 3);
  assert.equal(imgs[0].file_id, "F0BKMURQA5A", "ID from the alt placeholder");
  assert.equal(imgs[0].alt, "", "placeholder alt is cleared");
  assert.equal(imgs[1].file_id, null, "no Slack ID in an outside URL");
  assert.equal(imgs[1].alt, "a diagram");
  assert.equal(imgs[2].file_id, "F0ZZZZZZZZ9", "ID from a files-pri path");
});

test("images stay in the text as references instead of being dropped", () => {
  const md = canvasHtmlToText(IMG_HTML, "markdown");
  assert.match(md, /!\[\]\(F0BKMURQA5A\)/);
  assert.match(md, /!\[a diagram\]\(https:\/\/x\.example\/img\.png\)/);
  const txt = canvasHtmlToText(IMG_HTML, "text");
  assert.match(txt, /\[image\]/, "an unnamed image is labelled");
  assert.match(txt, /\[image: a diagram\]/);
});

test("empty and missing input give an empty string", () => {
  assert.equal(canvasHtmlToText("", "markdown"), "");
  assert.equal(canvasHtmlToText(null, "markdown"), "");
  assert.deepEqual(extractCanvasImages(null), []);
});

test("nested lists keep their depth, ordered lists count, to-dos carry their state", () => {
  const html = `<ul><li>one<ul><li>one.a</li><li>one.b</li></ul></li><li>two</li></ul>
    <ol><li>first</li><li>second</li></ol>
    <ul class="checklist"><li class="checked">done</li><li>open</li></ul>`;
  const md = canvasHtmlToText(html);
  assert.match(md, /^- one$/m);
  assert.match(md, /^ {2}- one\.a$/m, "nested item is indented");
  assert.match(md, /^ {2}- one\.b$/m);
  assert.match(md, /^- two$/m, "an item after a nested list returns to the outer level");
  assert.match(md, /^1\. first$/m);
  assert.match(md, /^2\. second$/m);
  assert.match(md, /^- \[x\] done$/m);
  assert.match(md, /^- \[ \] open$/m);
});

test("links become Markdown links, or the bare address when they have no text", () => {
  const md = canvasHtmlToText('<p>See <a href="https://example.com/a?b=1&amp;c=2">the doc</a> and <a href="https://example.com/x"></a>.</p>');
  assert.equal(md, "See [the doc](https://example.com/a?b=1&c=2) and https://example.com/x.");
  const txt = canvasHtmlToText('<p><a href="https://example.com/a">the doc</a></p>', "text");
  assert.equal(txt, "the doc (https://example.com/a)");
});

test("an entity is decoded once: &amp;lt; stays the text &lt;", () => {
  assert.equal(decodeEntities("&amp;lt;b&amp;gt;"), "&lt;b&gt;");
  assert.equal(canvasHtmlToText("<p>&amp;lt;script&amp;gt;</p>"), "&lt;script&gt;");
  assert.equal(decodeEntities("&#x1F600; &#0; &#xD800; &#99999999;"), "\u{1F600} � � �");
  assert.equal(decodeEntities("&unknown; &amp;"), "&unknown; &");
});

test("script and style content is dropped, text around it is kept", () => {
  const md = canvasHtmlToText('<p>before</p><script>alert("x")</script><style>p{color:red}</style><p>after</p>');
  assert.match(md, /before/);
  assert.match(md, /after/);
  assert.ok(!/alert|color/.test(md));
});

test("table cells escape the pipe and a short row is padded", () => {
  const md = canvasHtmlToText("<table><tr><th>a|b</th><th>c</th></tr><tr><td>1</td></tr></table>");
  assert.match(md, /^\| a\\\|b \| c \|$/m);
  assert.match(md, /^\| 1 \| {3}\|$/m, "the missing cell is padded");
});

test("a code block is fenced in Markdown and plain in text", () => {
  const html = "<pre>line one\nline  two</pre><p>after</p>";
  assert.match(canvasHtmlToText(html), /```\nline one\nline {2}two\n```/);
  const txt = canvasHtmlToText(html, "text");
  assert.ok(!txt.includes("```") && txt.includes("line  two"));
});

test("hostile input stays linear: unclosed tags, bare angle brackets, no closing bracket", () => {
  const cases = {
    unclosedParagraphs: "<p>".repeat(300_000),
    unclosedLists: "<ul><li>".repeat(150_000),
    bareAngles: "<".repeat(2_000_000),
    noClosingBracket: "<div ".repeat(300_000),
    unclosedComments: "<!--".repeat(300_000),
    deepTables: "<table><tr><td>".repeat(50_000),
    manyScripts: "<script>x</script>".repeat(100_000),
    unclosedLinks: "<a href='x'>y".repeat(100_000),
  };
  for (const [name, html] of Object.entries(cases)) {
    const started = Date.now();
    canvasHtmlToText(html, "markdown");
    extractCanvasImages(html);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 3000, `${name} took ${elapsed} ms`);
  }
});

test("a table cell keeps its pipes and backslashes without breaking the row", () => {
  const md = canvasHtmlToText("<table><tr><td>a\\b|c</td><td>ends in a backslash\\</td></tr></table>");
  // Each backslash is doubled and each pipe escaped, so the cell that ends in a
  // backslash cannot escape the column separator that follows it.
  assert.equal(md.split("\n")[0], "| a\\\\b\\|c | ends in a backslash\\\\ |");
});
