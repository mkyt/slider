import path from "node:path";
import { describe, expect, it } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import type { Root, RootContent } from "mdast";
import { opaqueLines, pairDirectiveFences } from "./fences.js";
import { compileDeck } from "./compile.js";

const pair = (src: string) => {
  return pairDirectiveFences(src, () => opaqueLines(unified().use(remarkParse).parse(src) as Root));
};
const text = (src: string) => pair(src).text;
const codes = (src: string) => pair(src).issues.map((i) => i.code);

/** directive tree as `name(child, …)` with paragraphs as their text */
function shape(src: string): string {
  const tree = unified().use(remarkParse).use(remarkDirective).parse(pair(src).text) as Root;
  const walk = (n: RootContent): string => {
    if (n.type === "containerDirective") return `${n.name}(${n.children.map(walk).join(", ")})`;
    if (n.type === "paragraph") return n.children.map((c) => ("value" in c ? c.value : "")).join("");
    return n.type;
  };
  return tree.children.map(walk).join(", ");
}

describe("directive fence pairing", () => {
  it("leaves sources without nesting unchanged", () => {
    const src = ":::left\nL\n:::\n\n:::right\nR\n:::\n";
    expect(text(src)).toBe(src);
    expect(codes(src)).toEqual([]);
  });
  it("a bare ::: closes the innermost container", () => {
    expect(shape(":::step\nA\n\n:::box{x=1}\nB\n:::\n\nC\n:::\n")).toBe("step(A, box(B), C)");
  });
  it(":::/name closes by name and lengthens the outer fences", () => {
    const src = ":::step\nA\n\n:::box{x=1}\nB\n:::/box\n\nC\n:::/step\n";
    expect(text(src)).toBe("::::step\nA\n\n:::box{x=1}\nB\n:::\n\nC\n::::\n");
    expect(shape(src)).toBe("step(A, box(B), C)");
  });
  it("three levels, and pasting a block at any depth", () => {
    const block = ":::box\nB\n:::/box";
    expect(shape(`:::steps\n:::step\n${block}\n:::/step\n:::/steps\n`)).toBe("steps(step(box(B)))");
    expect(shape(`${block}\n`)).toBe("box(B)");
    expect(text(`:::steps\n:::step\n${block}\n:::/step\n:::/steps\n`).split("\n")[0]).toBe(":::::steps");
  });
  it("keeps explicit fence lengths (the old way of nesting)", () => {
    const src = "::::step\nA\n\n:::box\nB\n:::\n\nC\n::::\n";
    expect(text(src)).toBe(src);
    expect(shape(src)).toBe("step(A, box(B), C)");
  });
  it("a mismatched name closes the inner containers too, with a warning", () => {
    const r = pair(":::step\n:::box\nB\n:::/step\n");
    expect(r.issues.map((i) => [i.code, i.line])).toEqual([["directive-close-mismatch", 4]]);
    expect(shape(":::step\n:::box\nB\n:::/step\n\nafter\n")).toBe("step(box(B)), after");
  });
  it("a stray :::/name is dropped with a warning", () => {
    const r = pair("A\n\n:::/box\n");
    expect(r.issues.map((i) => i.code)).toEqual(["directive-close-stray"]);
    expect(r.text).toBe("A\n\n\n");
  });
  it("warns about unclosed containers", () => {
    expect(pair("text\n\n:::box\nB\n").issues.map((i) => [i.code, i.line])).toEqual([["directive-unclosed", 3]]);
  });
  it("ignores fences in code blocks, math and HTML", () => {
    const src = ":::step\n```md\n:::box\n:::/box\n:::\n```\n:::/step\n";
    expect(codes(src)).toEqual([]);
    expect(shape(src)).toBe("step(code)");
    expect(text(src).split("\n")[0]).toBe("::::step");
  });
  it("works inside list items (indented fences)", () => {
    expect(shape(":::steps\n- a\n\n  :::box\n  B\n  :::/box\n:::/steps\n")).toBe("steps(list)");
  });
  it("keeps the line count and CRLF line ends", () => {
    const src = ":::step\r\n:::box\r\nB\r\n:::/box\r\n:::/step\r\n";
    const out = text(src);
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
    expect(out).toBe("::::step\r\n:::box\r\nB\r\n:::\r\n::::\r\n");
  });
});

describe("fence pairing in the compiler", () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const builtinThemes = { minimal: path.join(root, "themes/minimal") };
  const file = path.join(root, "examples/test.md");
  const compile = (source: string) => compileDeck({ file, source, builtinThemes });

  it("nested step + box with :::/name", async () => {
    const d = await compile("# T\n\n:::step\nA\n\n:::box{style=callout}\nB\n:::/box\n\nC\n:::/step\n");
    const html = d.slides[0]!.slots.find((s) => s.name === "body")!.html;
    expect(html).toMatch(/data-step="1"[\s\S]*B[\s\S]*C/);
    expect(d.diagnostics.filter((x) => x.code.startsWith("directive-"))).toEqual([]);
  });
  it("reports fence problems with the line", async () => {
    const d = await compile("# T\n\n:::step\n:::box\nB\n:::/step\n");
    expect(d.diagnostics.find((x) => x.code === "directive-close-mismatch")?.source).toMatchObject({ file, line: 6 });
  });
});
