import { fromHtml } from "hast-util-from-html";
import type { Element, Nodes, RootContent } from "hast";
import type { CompiledDeck } from "@slider/core";

const BLOCK = new Set(["p", "div", "section", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr", "figure", "ul", "ol", "li", "hr"]);

type Node = Nodes | RootContent;

function classes(el: Element): string[] {
  const c = el.properties.className;
  return Array.isArray(c) ? c.map(String) : typeof c === "string" ? (c as string).split(" ") : [];
}

function textOf(n: Node): string {
  if (n.type === "text") return n.value;
  if (n.type === "element" && n.tagName === "br") return " ";
  return "children" in n ? n.children.map((c) => textOf(c as RootContent)).join("") : "";
}

function find(n: Node, test: (e: Element) => boolean): Element | undefined {
  if (n.type === "element" && test(n)) return n;
  if (!("children" in n)) return undefined;
  for (const c of n.children) {
    const r = find(c as RootContent, test);
    if (r) return r;
  }
  return undefined;
}

/**
 * Speaker notes HTML (`SlideOutput.notes`) → plain text for PPTX notes.
 * Paragraphs become lines, list items get bullets (indented by depth), math shows its TeX source.
 *
 * `markdown`: for `export --notes`: `- ` bullets, a blank line between blocks (so paragraphs stay
 * paragraphs) and code in fences.
 */
export function notesToText(html: string, opts: { markdown?: boolean } = {}): string {
  const md = !!opts.markdown;
  const lines: string[] = [];
  let line = "";
  const flush = () => {
    if (line.trim()) lines.push(line.replace(/\s+$/, ""));
    line = "";
  };
  /** end of a block: a blank line in Markdown (not between list items) */
  const gap = () => {
    if (md && lines.length && lines.at(-1) !== "") lines.push("");
  };
  const walk = (node: Node, depth: number, inLi = false) => {
    if (node.type === "text") {
      const t = node.value.replace(/\s*\n\s*/g, " ");
      // whitespace between tags adds nothing at the start of a line or after a space
      if (!t.trim() && (!line || line.endsWith(" "))) return;
      line += t;
      return;
    }
    if (node.type === "root") {
      for (const c of node.children) walk(c, depth, inLi);
      return;
    }
    if (node.type !== "element") return;
    const cls = classes(node);
    if (cls.includes("katex-display") || cls.includes("katex")) {
      // KaTeX keeps the TeX source in the MathML annotation
      const tex = textOf(find(node, (e) => e.tagName === "annotation") ?? { type: "text", value: "" });
      line += cls.includes("katex-display") ? `$$${tex}$$` : `$${tex}$`;
      return;
    }
    if (node.tagName === "br") return flush();
    if (node.tagName === "pre") {
      flush();
      const code = textOf(node).replace(/\n$/, "").split("\n");
      lines.push(...(md ? ["```", ...code, "```"] : code));
      if (!inLi) gap();
      return;
    }
    const block = BLOCK.has(node.tagName);
    // a paragraph at the start of a list item stays on the bullet's line
    if (block && !/^\s*(?:•|-) $/.test(line)) flush();
    if (node.tagName === "li") line += `${"  ".repeat(Math.max(0, depth - 1))}${md ? "- " : "• "}`;
    const list = node.tagName === "ul" || node.tagName === "ol";
    const d = list ? depth + 1 : depth;
    for (const c of node.children) walk(c, d, inLi || node.tagName === "li");
    if (block) flush();
    // a block ends a paragraph; inside a list the items stay together
    if (block && !inLi && node.tagName !== "li") gap();
  };
  walk(fromHtml(html, { fragment: true }), 0);
  flush();
  while (lines.at(-1) === "") lines.pop();
  return lines.join("\n");
}

/** Text of an HTML fragment (a slide title), whitespace collapsed. */
export function htmlText(html: string): string {
  return textOf(fromHtml(html, { fragment: true })).replace(/\s+/g, " ").trim();
}

/**
 * `export --notes`: the speaker notes of the deck as one Markdown file. One `##` heading per
 * slide (its number as in the presentation and its title), then its notes.
 * `indices`: which navigable slides (0-based); default every one.
 */
export function notesMarkdown(deck: Pick<CompiledDeck, "slides" | "meta">, indices?: number[]): string {
  const slides = deck.slides.filter((s) => !s.hidden);
  const pick = indices ? new Set(indices) : undefined;
  const title = typeof deck.meta.title === "string" ? deck.meta.title : "";
  const out: string[] = [`# ${title ? `${title}: ` : ""}speaker notes`, ""];
  slides.forEach((s, i) => {
    if (pick && !pick.has(i)) return;
    const t = s.slots.find((x) => x.name === "title");
    const name = t ? htmlText(t.html) : "";
    out.push(`## ${i + 1}${name ? `. ${name}` : ""}`, "");
    const notes = s.notes ? notesToText(s.notes, { markdown: true }) : "";
    out.push(notes || "_(no notes)_", "");
  });
  return out.join("\n");
}
