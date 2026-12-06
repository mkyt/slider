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

const TOKEN = String.raw`(?:[.#][\w-]+|[\w-]+=(?:"[^"]*"|'[^']*'|[^\s"'}]+)|upscale(?=\s|\}|$))`;
const TRAILING = new RegExp(String.raw`(^|\s)\{\s*(${TOKEN}(?:\s+${TOKEN})*)\s*\}\s*$`);
const TOKEN_G = new RegExp(TOKEN, "g");

export function parseAttrTokens(src: string): BlockAttrs {
  const out: BlockAttrs = { classes: [], attrs: {} };
  for (const m of src.matchAll(TOKEN_G)) {
    const tok = m[0];
    if (tok.startsWith(".")) out.classes.push(tok.slice(1));
    else if (tok.startsWith("#")) out.id = tok.slice(1);
    else if (tok === "upscale") out.attrs.upscale = "";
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
const LOOKS_LIKE_ATTRS = /(^|[\s\S])\{(\s*(?:[.#][\w-]|[\w-]+=|upscale\b)[^{}\n]*)\}\s*$/;

function unreadAttrsReason(node: Paragraph | Heading, source: string): string | undefined {
  const end = node.position?.end.offset;
  if (!source || end === undefined) return undefined;
  // `:name[label]{k=v}` at the end: remark-directive already read the braces as the directive's attributes
  if (node.children.at(-1)?.type === ("textDirective" as string)) return undefined;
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

const LEADING = new RegExp(String.raw`^\{\s*${TOKEN}(?:\s+${TOKEN})*\s*\}`);

/**
 * An attribute block right after an image (or link) that is not at the end of the paragraph
 * stays as text: only the last `{...}` of a paragraph is read (design §2.5). Seen when porting:
 * `![](a.png){w=600} {.center}` (two blocks) and two image shorthands on consecutive lines
 * (one paragraph; the first image's attributes are printed and the second is not a box).
 */
function strayAttrsReason(node: Paragraph | Heading): string | undefined {
  const kids = node.children;
  for (let i = 0; i + 1 < kids.length; i++) {
    const k = kids[i]!;
    const next = kids[i + 1]!;
    if (k.type !== "image" && k.type !== "imageReference" && k.type !== "link" && k.type !== "linkReference") continue;
    if (next.type !== "text") continue;
    const m = LEADING.exec(next.value);
    if (!m) continue;
    const images = kids.filter((c) => c.type === "image" || c.type === "imageReference").length;
    if (images > 1) {
      return `"${m[0]}" was not read as attributes: images on consecutive lines are one paragraph and only its last "{...}" is read; put a blank line between the images`;
    }
    return `"${m[0]}" was not read as attributes: a paragraph takes one attribute block, at its end; write all the attributes in that one block`;
  }
  // `3.2× {.kpi}` ⏎ `label {.caption}`: consecutive lines are one paragraph (breaks keep the line
  // break), so the block at the end of an inner line is text
  for (const k of kids) {
    if (k.type !== "text") continue;
    const m = /[ \t](\{(?:[.#][\w-]|[\w-]+=)[^{}\n]*\})[ \t]*\n/.exec(k.value);
    if (m) return `"${m[1]}" was not read as attributes: consecutive lines are one paragraph and only its end takes a "{...}"; put a blank line after this line to make it a paragraph of its own`;
  }
  return undefined;
}

export function remarkBlockAttrs() {
  return (tree: Root, file?: { value?: unknown }) => {
    const source = typeof file?.value === "string" ? file.value : "";
    visit(tree, (node) => {
      if (node.type !== "paragraph" && node.type !== "heading") return;
      const attrs = extractTrailingAttrs(node);
      const stray = strayAttrsReason(node);
      if (stray) {
        node.data ??= {};
        (node.data as { blockAttrsIssue?: string }).blockAttrsIssue = stray;
      }
      if (!attrs) {
        const reason = stray ? undefined : unreadAttrsReason(node, source);
        if (reason) {
          node.data ??= {};
          (node.data as { blockAttrsIssue?: string }).blockAttrsIssue = reason;
        }
        return;
      }
      node.data ??= {};
      (node.data as { blockAttrs?: BlockAttrs }).blockAttrs = attrs;
      // crop= belongs to the image itself, whether the paragraph stays a figure or becomes a box
      if (node.type === "paragraph" && "crop" in attrs.attrs) {
        const inl = node.children.filter((c) => !(c.type === "text" && !c.value.trim()));
        const img = inl.length === 1 && (inl[0]!.type === "image" || inl[0]!.type === "imageReference") ? inl[0]! : undefined;
        if (img) {
          img.data = { ...img.data, sliderCrop: attrs.attrs.crop } as never;
          delete attrs.attrs.crop;
        }
      }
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
