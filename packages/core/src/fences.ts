import type { Root } from "mdast";
import { visit } from "unist-util-visit";

/**
 * Pairing of container directive fences (design §2.8).
 *
 * remark-directive pairs fences by length, like code fences: a closing `:::` closes the
 * outermost open container whose fence is not longer, so nesting needs longer fences outside
 * (`::::step` around `:::box`). Instead we pair fences with a stack before parsing:
 *
 * - `:::/name` closes the innermost open `name` (containers opened inside it are closed too,
 *   with a warning); it is the recommended way to close
 * - a bare `:::` closes the innermost open container (one whose opening fence is not longer)
 *
 * and then rewrite the fence lengths so remark-directive sees the same nesting: each container
 * gets one colon more than the longest container inside it. Only fence lines change and the
 * line count stays the same, so line numbers (source mapping, diagnostics) are kept.
 */

export interface FenceIssue {
  code: "directive-close-mismatch" | "directive-close-stray" | "directive-unclosed";
  message: string;
  /** 1-based */
  line: number;
  column: number;
}

const OPEN = /^([ \t]*)(:{3,})([A-Za-z][\w-]*)([^\n]*)$/;
const CLOSE_NAMED = /^([ \t]*)(:{3,})\/([A-Za-z][\w-]*)[ \t]*\r?$/;
const CLOSE_BARE = /^([ \t]*)(:{3,})[ \t]*\r?$/;
const ANY_FENCE = /^[ \t]*:{3,}/m;

interface Open {
  name: string;
  /** 0-based line of the opening fence */
  line: number;
  indent: string;
  /** colons as written */
  written: number;
  /** longest fence among the containers inside */
  inner: number;
  rest: string;
}

/**
 * @param skipped 0-based lines that are not Markdown flow (code, math, HTML, frontmatter; see
 *   `opaqueLines`); called only when the source has fence-like lines
 */
export function pairDirectiveFences(src: string, skipped: () => Set<number>): { text: string; issues: FenceIssue[] } {
  if (!ANY_FENCE.test(src)) return { text: src, issues: [] };
  const skip = skipped();
  const lines = src.split("\n");
  const out = [...lines];
  const issues: FenceIssue[] = [];
  const stack: Open[] = [];

  const close = (o: Open): number => {
    const len = Math.max(o.written, o.inner + 1);
    out[o.line] = o.indent + ":".repeat(len) + o.name + o.rest;
    const parent = stack.at(-1);
    if (parent) parent.inner = Math.max(parent.inner, len);
    return len;
  };
  /** Close stack[i..]; returns the fence length of stack[i]. */
  const closeFrom = (i: number, at: number, closer: string): number => {
    const inner = stack.slice(i + 1).map((o) => o.name);
    if (inner.length) {
      issues.push({
        code: "directive-close-mismatch",
        message: `${closer} also closes ${inner.map((n) => `:::${n}`).join(", ")} opened inside :::${stack[i]!.name}; close ${inner.length > 1 ? "them" : "it"} first (:::/${inner.at(-1)})`,
        line: at + 1,
        column: 1,
      });
    }
    let len = 0;
    while (stack.length > i) len = close(stack.pop()!);
    return len;
  };

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    if (skip.has(n)) {
      // a `:::` line inside a code block would still close the container around it
      const m = CLOSE_BARE.exec(line);
      const top = stack.at(-1);
      if (m && top) top.inner = Math.max(top.inner, m[2]!.length);
      continue;
    }
    const eol = line.endsWith("\r") ? "\r" : "";
    let m = CLOSE_NAMED.exec(line);
    if (m) {
      const [, indent, , name] = m;
      let i = stack.length - 1;
      while (i >= 0 && stack[i]!.name !== name) i--;
      if (i < 0) {
        issues.push({ code: "directive-close-stray", message: `:::/${name} has no open :::${name} to close; the line is ignored`, line: n + 1, column: indent!.length + 1 });
        out[n] = eol;
        continue;
      }
      out[n] = indent + ":".repeat(closeFrom(i, n, `:::/${name}`)) + eol;
      continue;
    }
    m = CLOSE_BARE.exec(line);
    if (m) {
      const [, indent, colons] = m;
      let i = stack.length - 1;
      while (i >= 0 && stack[i]!.written > colons!.length) i--;
      if (i < 0) continue; // not a closing fence for anything open: Markdown text, as before
      out[n] = indent + ":".repeat(closeFrom(i, n, colons!)) + eol;
      continue;
    }
    m = OPEN.exec(line);
    if (m) stack.push({ indent: m[1]!, written: m[2]!.length, name: m[3]!, rest: m[4]!, line: n, inner: 0 });
  }
  for (const o of stack) {
    issues.push({ code: "directive-unclosed", message: `:::${o.name} is never closed; it runs to the end of the file (close it with :::/${o.name})`, line: o.line + 1, column: o.indent.length + 1 });
  }
  while (stack.length) close(stack.pop()!);
  return { text: out.join("\n"), issues };
}

/**
 * 0-based lines of blocks whose content is not Markdown flow (fences inside them are text).
 * `tree` must be parsed **without** remark-directive: with it, a `:::` inside a code block can
 * close the container around it and break the code block.
 */
export function opaqueLines(tree: Root): Set<number> {
  const lines = new Set<number>();
  visit(tree, (node) => {
    if (!["code", "math", "html", "yaml", "toml"].includes(node.type) || !node.position) return;
    for (let l = node.position.start.line; l <= node.position.end.line; l++) lines.add(l - 1);
  });
  return lines;
}
