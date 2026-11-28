import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import diagram from "./index.js";

const root = path.resolve(import.meta.dirname, "../../..");
const file = path.join(root, "examples/test.md");
const compile = (source: string) =>
  compileDeck({ file, source, builtinThemes: { minimal: path.join(root, "themes/minimal") }, plugins: { diagram }, defaultPlugins: ["diagram"] });
const body = (d: Awaited<ReturnType<typeof compile>>, i = 0) => d.slides[i]!.slots.find((s) => s.name === "body")!.html;

describe("plugin-diagram", () => {
  it("turns list items into nodes: first line = label, rest = body", async () => {
    const d = await compile("# T\n\n:::diagram{type=process}\n- Collect **fast**\n  gather the logs\n\n  - details\n- Analyze\n- Report {.x}\n:::\n");
    const html = body(d);
    expect(html).toContain('<div class="dg dg-process" data-edges="0>1 1>2" data-dir="row" style="--dg-count: 3">');
    expect(html).toContain('<div class="dg-node" data-index="0" data-level="1" data-palette="1"><div class="dg-label">Collect <strong>fast</strong></div>');
    expect(html).toMatch(/<div class="dg-body"><p>gather the logs<\/p>\s*<ul>\s*<li>details<\/li>/);
    expect(html).toContain('<div class="dg-node x" data-index="2" data-level="1" data-palette="3"><div class="dg-label">Report</div></div>');
    expect(d.diagnostics).toEqual([]);
    expect(d.plugins).toEqual([{ name: "diagram", client: expect.stringMatching(/client\.js$/) }]);
    expect(d.css).toMatch(/@layer plugin \{[\s\S]*\.dg-process/);
  });

  it("cards and matrix set their grid; matrix axis labels", async () => {
    const d = await compile("# T\n\n:::diagram{type=cards}\n- a\n- b\n- c\n- d\n- e\n:::\n\n---\n\n# U\n\n:::diagram{type=matrix x=\"Importance →\" y=Urgency}\n- a\n- b\n- c\n- d\n:::\n");
    expect(body(d)).toContain('style="--dg-count: 5; --dg-cols: 3; --dg-rows: 2"');
    const m = body(d, 1);
    expect(m).toContain('data-axis-x="" data-axis-y=""');
    expect(m).toContain("--dg-cols: 2; --dg-rows: 2; --dg-axis-row: 3");
    expect(m).toContain('<div class="dg-axis dg-axis-x">Importance →</div><div class="dg-axis dg-axis-y">Urgency</div>');
    expect(m).not.toContain("data-edges");
  });

  it("`steps` reveals nodes one by one after earlier steps", async () => {
    const d = await compile("# T\n\n:::step\nfirst\n:::\n\n:::diagram{type=process steps}\n- a\n- b\n:::\n");
    const html = body(d);
    expect(html).toContain('data-index="0" data-level="1" data-palette="1" data-step="2"');
    expect(html).toContain('data-index="1" data-level="1" data-palette="2" data-step="3"');
    expect(d.slides[0]!.steps).toBe(3);
  });

  it("unknown type renders a plain list and warns; bad attributes warn", async () => {
    const d = await compile("# T\n\n:::diagram{type=venn steps}\n- a\n- b\n:::\n\n:::diagram{type=process dir=diag foo=1}\n- a\n\npara\n:::\n");
    const html = body(d);
    expect(html).toMatch(/<div data-type="venn" data-steps="" class="d-diagram">\s*<ul>\s*<li data-step="1">a<\/li>/);
    expect(html).toContain('data-dir="row"');
    expect(d.diagnostics.map((x) => x.code)).toEqual(["diagram-type", "diagram-attr", "diagram-content", "diagram-attr"]);
    expect(d.diagnostics[0]!.source?.line).toBe(3);
  });

  it("cycle closes the loop and positions nodes by index", async () => {
    const d = await compile("# T\n\n:::diagram{type=cycle}\n- a\n- b\n- c\n:::\n");
    const html = body(d);
    expect(html).toContain('data-edges="0>1 1>2 2>0"');
    expect(html).toContain('data-index="2" data-level="1" data-palette="3" style="--dg-i: 2"');
  });

  it("hierarchy reads nesting as a tree; steps reveal whole top-level branches", async () => {
    const d = await compile("# T\n\n:::diagram{type=hierarchy steps}\n- root\n  note\n  - a\n    - a1\n  - b\n- other\n:::\n");
    const html = body(d);
    expect(html).toContain('data-edges="0>1 1>2 0>3" data-route="elbow" style="--dg-count: 5; --dg-depth: 3"');
    expect(html).toContain(
      '<div class="dg-subtree" data-step="1"><div class="dg-node" data-index="0" data-level="1" data-palette="1"><div class="dg-label">root</div><div class="dg-body"><p>note</p></div></div><div class="dg-children"><div class="dg-subtree">',
    );
    expect(html).toContain('<div class="dg-node" data-index="2" data-level="3" data-palette="3"><div class="dg-label">a1</div></div>');
    expect(html).toContain('<div class="dg-subtree" data-step="2"><div class="dg-node" data-index="4" data-level="1" data-palette="1">');
    expect(d.slides[0]!.steps).toBe(2);
  });

  it("theme section sets colours and extends the palette", async () => {
    const css = diagram.themeCss!({ color: "red", palette: ["#111", "#222", "#333", "#444", "#555", "#666", "#777"] });
    expect(css).toContain("--dg-color: red;");
    expect(css).toContain("--dg-palette-7: #777;");
    expect(css).toContain('.dg-node[data-palette="7"] { --dg-node-color: var(--dg-palette-7); }');
  });
});
