import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import math from "./index.js";

const root = path.resolve(import.meta.dirname, "../../..");
const file = path.join(root, "examples/test.md");
const compile = (source: string) =>
  compileDeck({ file, source, builtinThemes: { minimal: path.join(root, "themes/minimal") }, plugins: { math }, defaultPlugins: ["math"] });

describe("plugin-math", () => {
  it("has a client that shrinks wide display formulas", () => {
    expect(math.client).toMatch(/client\.js$/);
  });
  it("renders inline and display math, reports errors", async () => {
    const d = await compile("# T\n\n$x_1$ and $\\frac{$\n\n$$\na^2\n$$\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('class="katex"');
    expect(body).toContain('<div class="math-display"><span class="katex-display">');
    expect(d.diagnostics.find((x) => x.code === "math")?.source?.line).toBe(3);
  });
  it("treats a paragraph of only $$…$$ as display math", async () => {
    const d = await compile("# T\n\n$$\\sum_i x_i$$\n\ntext $$y$$ here\n\n$z$\n\n- $$w$$\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body.match(/class="math-display"/g)?.length).toBe(2);
    expect(body).toMatch(/text <span class="katex">/);
    expect(body).toMatch(/<p><span class="katex">/);
  });
  it("uses frontmatter macros and shares \\gdef across slides", async () => {
    const d = await compile('---\nmath:\n  macros: { "\\\\R": "\\\\mathbb{R}" }\n---\n\n$\\R \\gdef\\Z{\\mathbb{Z}}$\n\n---\n\n$\\Z$\n');
    expect(d.diagnostics.filter((x) => x.code === "math")).toEqual([]);
    expect(d.slides[1]!.slots[0]!.html).toContain("mathbb");
  });
  it("ships KaTeX CSS in the plugin layer", async () => {
    const d = await compile("# T\n");
    expect(d.css).toMatch(/@layer plugin \{[\s\S]*\.katex/);
    expect(d.plugins).toEqual([{ name: "math", client: expect.stringMatching(/client\.js$/) }]);
  });
  it("math: false keeps dollars as text", async () => {
    const d = await compile("---\nmath: false\n---\n\n# T\n\n$x$\n");
    expect(d.slides[0]!.slots[1]!.html).toContain("$x$");
  });
});
