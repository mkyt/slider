import type { Root, Paragraph, Heading, Text, ListItem } from "mdast";
import { visit } from "unist-util-visit";

/**
 * Trailing block attributes: `paragraph text {.lead #id key=value}`.
 *
 * remark-directive does not cover this, so we handle it here. The attribute
 * block must be the last thing in the paragraph / heading and be preceded by
 * whitespace (or be the whole line). Parsed attributes are stored on
 * `node.data.blockAttrs` and consumed later by the slide compiler.
 *
 * In a list item, attributes on its *first* paragraph belong to the item (`<li>`):
 * `- item {data-state=current}`. (In tight lists the paragraph has no element of its own.)
 */

export interface BlockAttrs {
  id?: string;
  classes: string[];
  attrs: Record<string, string>;
}

const TOKEN = String.raw`(?:[.#][\w-]+|[\w-]+=(?:"[^"]*"|'[^']*'|[^\s"'}]+))`;
const TRAILING = new RegExp(String.raw`(^|\s)\{\s*(${TOKEN}(?:\s+${TOKEN})*)\s*\}\s*$`);
const TOKEN_G = new RegExp(TOKEN, "g");

export function parseAttrTokens(src: string): BlockAttrs {
  const out: BlockAttrs = { classes: [], attrs: {} };
  for (const m of src.matchAll(TOKEN_G)) {
    const tok = m[0];
    if (tok.startsWith(".")) out.classes.push(tok.slice(1));
    else if (tok.startsWith("#")) out.id = tok.slice(1);
    else {
      const eq = tok.indexOf("=");
      let v = tok.slice(eq + 1);
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      out.attrs[tok.slice(0, eq)] = v;
    }
  }
  return out;
}

/** Try to strip a trailing `{...}` from the last text child. Returns the attrs or undefined. */
export function extractTrailingAttrs(node: Paragraph | Heading): BlockAttrs | undefined {
  const last = node.children.at(-1);
  if (!last || last.type !== "text") return undefined;
  const text = last as Text;
  const m = TRAILING.exec(text.value);
  if (!m) return undefined;
  const attrs = parseAttrTokens(m[2]!);
  text.value = text.value.slice(0, m.index + m[1]!.length).replace(/\s+$/, "");
  if (text.value === "") node.children.pop();
  return attrs;
}

/**
 * A trailing `{...}` that looks like attributes but was not read as such (design §2.5). Without
 * this, the braces stay in the text with no other sign; the reason says how to fix it.
 */
const LOOKS_LIKE_ATTRS = /(^|[\s\S])\{(\s*(?:[.#][\w-]|[\w-]+=)[^{}\n]*)\}\s*$/;

function unreadAttrsReason(node: Paragraph | Heading, source: string): string | undefined {
  const end = node.position?.end.offset;
  if (!source || end === undefined) return undefined;
  const line = source.slice(source.lastIndexOf("\n", end - 1) + 1, end);
  const m = LOOKS_LIKE_ATTRS.exec(line);
  if (!m) return undefined;
  const block = `{${m[2]}}`;
  if (/:[A-Za-z]/.test(m[2]!)) {
    return `"${block}" was not read as attributes: ":name" inside it is parsed as a directive; write the value as a container (":::box{...}") instead`;
  }
  // `![](x.png){...}` (an image or link right before) needs no space
  if (m[1] && !/[\s)]/.test(m[1])) return `"${block}" was not read as attributes: put a space before "{"`;
  return `"${block}" was not read as attributes: it contains Markdown syntax`;
}

export function remarkBlockAttrs() {
  return (tree: Root, file?: { value?: unknown }) => {
    const source = typeof file?.value === "string" ? file.value : "";
    visit(tree, (node) => {
      if (node.type !== "paragraph" && node.type !== "heading") return;
      const attrs = extractTrailingAttrs(node);
      if (!attrs) {
        const reason = unreadAttrsReason(node, source);
        if (reason) {
          node.data ??= {};
          (node.data as { blockAttrsIssue?: string }).blockAttrsIssue = reason;
        }
        return;
      }
      node.data ??= {};
      (node.data as { blockAttrs?: BlockAttrs }).blockAttrs = attrs;
    });
    visit(tree, "listItem", (item: ListItem) => {
      const first = item.children[0];
      const attrs = (first?.data as { blockAttrs?: BlockAttrs } | undefined)?.blockAttrs;
      if (!first || !attrs) return;
      delete (first.data as { blockAttrs?: BlockAttrs }).blockAttrs;
      item.data ??= {};
      (item.data as { blockAttrs?: BlockAttrs }).blockAttrs = attrs;
    });
  };
}

/**
 * Line breaks inside a paragraph are kept (`breaks`, design §2.1): a soft line break becomes a
 * hard one. Runs after `remarkBlockAttrs`, so attributes on the line after a paragraph still work.
 */
export function remarkHardBreaks() {
  return (tree: Root) => {
    visit(tree, "text", (node: Text, index, parent) => {
      if (!parent || index === undefined || !node.value.includes("\n")) return;
      const parts = node.value.split(/\r?\n/);
      const out: (Text | { type: "break" })[] = [];
      parts.forEach((value, i) => {
        if (i > 0) out.push({ type: "break" });
        if (value) out.push({ type: "text", value });
      });
      (parent.children as unknown[]).splice(index, 1, ...out);
      return index + out.length;
    });
  };
}
