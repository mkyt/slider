import { fromHtml } from "hast-util-from-html";
import type { Element, Nodes, RootContent } from "hast";

const BLOCK = new Set(["p", "div", "section", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr", "figure", "ul", "ol", "li", "hr"]);

type Node = Nodes | RootContent;

function classes(el: Element): string[] {
  const c = el.properties.className;
  return Array.isArray(c) ? c.map(String) : typeof c === "string" ? (c as string).split(" ") : [];
}

function textOf(n: Node): string {
  if (n.type === "text") return n.value;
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
 */
export function notesToText(html: string): string {
  const lines: string[] = [];
  let line = "";
  const flush = () => {
    if (line.trim()) lines.push(line.replace(/\s+$/, ""));
    line = "";
  };
  const walk = (node: Node, depth: number) => {
    if (node.type === "text") {
      line += node.value.replace(/\s*\n\s*/g, " ");
      return;
    }
    if (node.type === "root") {
      for (const c of node.children) walk(c, depth);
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
      lines.push(...textOf(node).replace(/\n$/, "").split("\n"));
      return;
    }
    const block = BLOCK.has(node.tagName);
    if (block) flush();
    if (node.tagName === "li") line += `${"  ".repeat(Math.max(0, depth - 1))}• `;
    const d = node.tagName === "ul" || node.tagName === "ol" ? depth + 1 : depth;
    for (const c of node.children) walk(c, d);
    if (block) flush();
  };
  walk(fromHtml(html, { fragment: true }), 0);
  flush();
  return lines.join("\n");
}
