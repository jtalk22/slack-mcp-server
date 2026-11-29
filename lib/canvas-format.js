/**
 * Canvas HTML to Markdown or plain text.
 *
 * Slack has no API method that returns a canvas body. The content is served as
 * HTML from the file's private URL: a tree of headings, paragraphs, lists,
 * quotes and tables. This module reads that HTML in one linear pass and writes
 * Markdown or plain text, with no HTML-parser dependency.
 *
 * Design after the fork by @fredng-missionplus (4.7.0), which used a chain of
 * regular expressions. A canvas is text someone else wrote and this server
 * reads it on the operator's machine, so the converter is a single scan:
 * no pattern can be made to backtrack across a large document, and nested
 * lists keep their depth.
 *
 * The shape of the HTML is taken from that fork's code and has not been checked
 * against a live canvas here. Markup the converter does not know is dropped and
 * its text is kept.
 */

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  copy: "©", reg: "®", trade: "™",
};

/** Decode HTML entities in one pass, so "&amp;lt;" becomes "&lt;" and stops. */
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0) return "�";
      return String.fromCodePoint(code);
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

const attrPatterns = new Map();

function attrValue(attrs, name) {
  let pattern = attrPatterns.get(name);
  if (!pattern) {
    pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
    attrPatterns.set(name, pattern);
  }
  const m = pattern.exec(attrs || "");
  if (!m) return "";
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? "");
}

/**
 * Split HTML into text, open and close tokens in one pass. A tag runs from "<"
 * to the next ">"; a "<" that does not start a tag is text. Comments are
 * dropped, and so is everything inside <script> and <style>.
 */
function* tokenize(html) {
  const n = html.length;
  let i = 0;
  let noMoreTags = false;
  let lower = null; // lower-cased copy, made once and only if a script or style appears
  while (i < n) {
    const lt = noMoreTags ? -1 : html.indexOf("<", i);
    if (lt === -1) {
      yield { type: "text", text: html.slice(i) };
      return;
    }
    if (lt > i) yield { type: "text", text: html.slice(i, lt) };

    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end === -1) return;
      i = end + 3;
      continue;
    }

    const next = html.charCodeAt(lt + 1);
    const startsTag = (next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 47 /* / */ || next === 33 /* ! */;
    const gt = startsTag ? html.indexOf(">", lt + 1) : -1;
    if (!startsTag || gt === -1) {
      // Not a tag. With no ">" anywhere after this point, none of the later
      // "<" can start one either, so the rest is text and the scan stays linear.
      if (startsTag && gt === -1) noMoreTags = true;
      yield { type: "text", text: "<" };
      i = lt + 1;
      continue;
    }

    const inner = html.slice(lt + 1, gt);
    i = gt + 1;
    const m = /^(\/?)([a-zA-Z][a-zA-Z0-9]*)([\s\S]*)$/.exec(inner);
    if (!m) continue; // <!DOCTYPE ...> and the like
    const name = m[2].toLowerCase();
    if (!m[1] && (name === "script" || name === "style")) {
      lower ??= html.toLowerCase();
      const close = lower.indexOf(`</${name}`, i);
      if (close === -1) return;
      const closeEnd = html.indexOf(">", close);
      i = closeEnd === -1 ? n : closeEnd + 1;
      continue;
    }
    yield { type: m[1] ? "close" : "open", name, attrs: m[3], selfClosing: /\/\s*$/.test(m[3]) };
  }
}

/** The Slack file ID an <img> points at, from its alt placeholder or its src. */
function imageFileId(attrs) {
  const alt = attrValue(attrs, "alt");
  const placeholder = alt.match(/_SLACK_FILE_ALT_PLACEHOLDER_(F[A-Z0-9]{7,14})/i);
  if (placeholder) return placeholder[1].toUpperCase();
  const src = attrValue(attrs, "src");
  const fromSrc = src.match(/[-/](F[A-Z0-9]{7,14})(?=[-./?#]|$)/);
  return fromSrc ? fromSrc[1] : null;
}

function imageAlt(attrs) {
  const alt = attrValue(attrs, "alt");
  return /^_SLACK_FILE_ALT_PLACEHOLDER_/i.test(alt) ? "" : alt;
}

/**
 * Embedded images in canvas HTML, in document order.
 * @param {string} html
 * @returns {Array<{file_id: string|null, src: string, alt: string}>}
 */
export function extractCanvasImages(html) {
  if (!html) return [];
  const out = [];
  for (const token of tokenize(String(html))) {
    if (token.type === "open" && token.name === "img") {
      out.push({
        file_id: imageFileId(token.attrs),
        src: attrValue(token.attrs, "src"),
        alt: imageAlt(token.attrs),
      });
    }
  }
  return out;
}

const HEADING_LEVEL = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 4, h6: 4 };
const BLOCK_TAGS = new Set(["p", "div", "section", "article", "header", "footer", "figure", "figcaption"]);

function isChecked(attrs) {
  return /checked\s*=\s*["']?(true|checked)|class\s*=\s*["'][^"']*\bchecked\b/i.test(attrs);
}

function isTodo(attrs) {
  return /\btodo\b|\bunchecked\b|checkbox|checklist/i.test(attrs);
}

/**
 * Convert canvas HTML to Markdown (default) or plain text.
 *
 * Plain text keeps list markers and tables but drops heading marks, emphasis,
 * quote marks and image syntax.
 *
 * @param {string} html raw canvas HTML
 * @param {"markdown"|"text"} [format="markdown"]
 * @returns {string}
 */
export function canvasHtmlToText(html, format = "markdown") {
  if (!html) return "";
  const plain = format === "text";
  const lines = [];

  let cur = "";
  let prefix = "";
  let quoteDepth = 0;
  const lists = []; // { ordered, count, todo }
  const links = []; // { href, start }
  let table = null; // { rows, row, cellOpen }
  let tableNesting = 0;
  let pre = null; // string being collected

  // An emphasis mark closes before the whitespace that trails the text, so
  // "<b>Role: </b>x" reads "**Role:** x", which Markdown accepts, and not
  // "**Role: **x", which it does not.
  function emphasis(md, open) {
    if (plain) return;
    if (open) {
      cur += md;
      return;
    }
    const trailing = /\s*$/.exec(cur)[0];
    cur = cur.slice(0, cur.length - trailing.length) + md + trailing;
  }

  function flush() {
    const text = cur.replace(/[ \t ]+/g, " ").trim();
    cur = "";
    const marker = prefix;
    prefix = "";
    if (!text) return;
    const quote = !plain && quoteDepth > 0 ? "> ".repeat(quoteDepth) : "";
    lines.push(`${quote}${marker}${text}`);
  }

  function gap() {
    flush();
    lines.push("");
  }

  function closeCell() {
    if (table && table.cellOpen) {
      // Backslashes first, then pipes: escaping only the pipe would let a cell
      // that ends in a backslash swallow the escape and break the row.
      const text = cur.replace(/\s+/g, " ").trim().replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
      table.row.push(text || " ");
      table.cellOpen = false;
      cur = "";
    }
  }

  function closeRow() {
    closeCell();
    if (table && table.row) {
      if (table.row.length) table.rows.push(table.row);
      table.row = null;
    }
  }

  function emitTable() {
    closeRow();
    cur = "";
    const rows = table.rows;
    table = null;
    if (!rows.length) return;
    const width = Math.max(...rows.map((r) => r.length));
    const padded = rows.map((r) => [...r, ...Array(width - r.length).fill(" ")]);
    if (plain) {
      for (const r of padded) lines.push(r.join(" | "));
    } else {
      lines.push(`| ${padded[0].join(" | ")} |`);
      lines.push(`| ${Array(width).fill("---").join(" | ")} |`);
      for (const r of padded.slice(1)) lines.push(`| ${r.join(" | ")} |`);
    }
    lines.push("");
  }

  for (const token of tokenize(String(html))) {
    if (pre !== null) {
      if (token.type === "close" && token.name === "pre") {
        const body = pre.replace(/^\n+|\s+$/g, "");
        pre = null;
        if (body) lines.push(...(plain ? [] : ["```"]), ...body.split("\n"), ...(plain ? [] : ["```"]), "");
      } else if (token.type === "text") {
        pre += decodeEntities(token.text);
      } else if (token.type === "open" && token.name === "br") {
        pre += "\n";
      }
      continue;
    }

    if (token.type === "text") {
      cur += decodeEntities(token.text).replace(/\s+/g, " ");
      continue;
    }

    const { name } = token;
    const open = token.type === "open";

    // Inside a table cell, block markup only separates words.
    if (table && (name in HEADING_LEVEL || ["p", "div", "li", "ul", "ol", "blockquote"].includes(name) || (name === "br" && open))) {
      cur += " ";
      continue;
    }

    if (name in HEADING_LEVEL) {
      if (open) {
        gap();
        prefix = plain ? "" : `${"#".repeat(HEADING_LEVEL[name])} `;
      } else {
        gap();
      }
      continue;
    }

    switch (name) {
      case "br":
        if (open) cur += " ";
        break;
      case "table":
        if (open) {
          tableNesting += 1;
          if (tableNesting === 1) {
            gap();
            table = { rows: [], row: null, cellOpen: false };
          }
        } else if (tableNesting > 0) {
          tableNesting -= 1;
          if (tableNesting === 0 && table) emitTable();
        }
        break;
      case "tr":
        if (table && tableNesting === 1) {
          closeRow();
          if (open) table.row = [];
        }
        break;
      case "td":
      case "th":
        if (table && tableNesting === 1) {
          closeCell();
          if (open) {
            if (!table.row) table.row = [];
            table.cellOpen = true;
            cur = "";
          }
        }
        break;
      case "ul":
      case "ol":
        flush();
        if (open) {
          lists.push({ ordered: name === "ol", count: 0, todo: isTodo(token.attrs) });
        } else {
          lists.pop();
          if (lists.length === 0) lines.push("");
        }
        break;
      case "li":
        flush();
        if (open) {
          const list = lists[lists.length - 1] || { ordered: false, count: 0, todo: false };
          list.count += 1;
          const indent = "  ".repeat(Math.max(0, lists.length - 1));
          let marker;
          if (list.ordered) marker = `${list.count}. `;
          else if (isChecked(token.attrs)) marker = "- [x] ";
          else if (list.todo || isTodo(token.attrs)) marker = "- [ ] ";
          else marker = "- ";
          prefix = indent + marker;
        }
        break;
      case "blockquote":
        gap();
        quoteDepth = Math.max(0, quoteDepth + (open ? 1 : -1));
        break;
      case "pre":
        if (open) {
          gap();
          pre = "";
        }
        break;
      case "b":
      case "strong":
        if (!token.selfClosing) emphasis("**", open);
        break;
      case "i":
      case "em":
        if (!token.selfClosing) emphasis("*", open);
        break;
      case "code":
      case "tt":
        emphasis("`", open);
        break;
      case "a":
        if (open) {
          links.push({ href: attrValue(token.attrs, "href"), start: cur.length });
        } else {
          const link = links.pop();
          if (link) {
            const label = cur.slice(link.start).trim();
            const useHref = link.href && !link.href.startsWith("#");
            let rendered;
            if (!useHref) rendered = label;
            else if (!label) rendered = link.href;
            else if (label === link.href) rendered = label;
            else rendered = plain ? `${label} (${link.href})` : `[${label}](${link.href})`;
            cur = cur.slice(0, link.start) + rendered;
          }
        }
        break;
      case "img": {
        if (!open) break;
        const alt = imageAlt(token.attrs);
        const ref = imageFileId(token.attrs) || attrValue(token.attrs, "src");
        if (plain) cur += alt ? `[image: ${alt}] ` : "[image] ";
        else if (ref) cur += `![${alt}](${ref}) `;
        break;
      }
      default:
        if (BLOCK_TAGS.has(name)) gap();
        break;
    }
  }

  if (pre !== null && pre.trim()) {
    lines.push(...(plain ? [] : ["```"]), ...pre.trim().split("\n"), ...(plain ? [] : ["```"]));
  }
  if (table) emitTable();
  flush();

  return lines.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
