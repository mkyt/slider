import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };
const file = path.join(root, "examples/test.md");
const compile = (source: string) => compileDeck({ file, source, builtinThemes });
const body = (d: Awaited<ReturnType<typeof compile>>, i = 0) => d.slides[i]!.slots.find((s) => s.name === "body")!.html;
const codes = (d: Awaited<ReturnType<typeof compile>>) => d.diagnostics.map((x) => x.code);

describe("flow containers (design §2.4)", () => {
  it("cols: blocks are cells, ratio becomes fr columns, a :::block is the cell itself", async () => {
    const d = await compile("# T\n\n:::cols{ratio=2:1 gap=l}\n:::block{style=callout}\n### H\n\ntext\n:::/block\n![](a.png)\n:::/cols\n");
    const html = body(d);
    expect(html).toContain('<div class="flow flow-cols" style="grid-template-columns:minmax(0, 2fr) minmax(0, 1fr);--flow-gap:var(--space-l)">');
    expect(html).toMatch(/<div class="box bs-callout block cell"[^>]*><div class="box-inner"><h3>H<\/h3>/);
    expect(html).toContain('<div class="cell"><p data-figure=""><img src=');
    expect(codes(d)).not.toContain("unknown-directive");
    expect(codes(d)).not.toContain("cols-count");
  });
  it("cols: ratio and cell count differ → cols-count; no ratio → equal columns", async () => {
    const d = await compile("# T\n\n:::cols{ratio=2:1}\none\n\ntwo\n\nthree\n:::/cols\n\n:::cols\na\n\nb\n\nc\n:::/cols\n");
    expect(codes(d)).toContain("cols-count");
    expect(body(d)).toContain("grid-template-columns:minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)");
  });
  it("grid: a single list gives one cell per item; default columns as diagram cards", async () => {
    const d = await compile("# T\n\n:::grid{valign=center align=center}\n- a {.lead}\n- b\n- c\n- d\n- e\n:::/grid\n");
    const html = body(d);
    expect(html).toContain('data-valign="center" data-align="center"');
    expect(html).toContain("grid-template-columns:repeat(3, minmax(0, 1fr))");
    expect(html).toContain('<div class="cell"><p class="ps-lead">a</p></div>');
    expect(html).not.toContain("<ul");
  });
  it("grid{steps} numbers the cells", async () => {
    const d = await compile("# T\n\n:::grid{steps}\n- a\n- b\n:::/grid\n");
    expect(body(d)).toContain('<div class="cell" data-step="1">');
    expect(body(d)).toContain('<div class="cell" data-step="2">');
    expect(d.slides[0]!.steps).toBe(2);
  });
  it("images on consecutive lines in a flow container warn (flow-images)", async () => {
    const d = await compile("# T\n\n:::grid\n![](a.png)\n![](b.png)\n:::/grid\n");
    expect(codes(d)).toContain("flow-images");
  });
  it("unknown and invalid attributes warn", async () => {
    const d = await compile("# T\n\n:::grid{cols=x gap=huge foo=1}\n- a\n- b\n:::/grid\n");
    expect(codes(d).filter((c) => c === "flow-attr")).toHaveLength(3);
    expect(body(d)).toContain('data-foo="1"');
  });
  it("a placed box inside a flow container leaves it and is not a cell", async () => {
    const d = await compile("# T\n\n:::cols\na\n\nb\n\n![](f.png){x=100 y=100 w=200}\n:::/cols\n");
    expect(body(d)).toContain("grid-template-columns:minmax(0, 1fr) minmax(0, 1fr)");
    expect(body(d)).not.toContain("box-placed");
    expect(d.html).toContain("box-placed");
  });
});

describe(":::block (design §2.4)", () => {
  it("is an in-flow box; placement attributes warn and are ignored", async () => {
    const d = await compile("# T\n\n:::block{x=10 style=callout}\ntext\n:::/block\n");
    expect(body(d)).toMatch(/<div class="box bs-callout block"/);
    expect(body(d)).not.toContain("box-placed");
    expect(codes(d)).toContain("block");
  });
  it("a :::box without placement attributes warns (box-in-flow) and is rendered as a block", async () => {
    const d = await compile("# T\n\n:::box{style=callout z=2}\ntext\n:::/box\n");
    expect(d.diagnostics.find((x) => x.code === "box-in-flow")?.severity).toBe("warning");
    expect(body(d)).toContain('class="box bs-callout block"');
    expect(codes(d)).toContain("block"); // z only means something for a placed box
    const ok = await compile("# T\n\n:::box{x=10 y=10}\ntext\n:::/box\n\n![](a.png){w=50%}\n");
    expect(codes(ok)).not.toContain("box-in-flow");
  });
});

describe(":::swap (design §2.6)", () => {
  it("the first layer shows from step 0, each further layer takes the next step and hides the previous one", async () => {
    const d = await compile("# T\n\n:::swap\n- ![](a.png)\n- ![](b.png)\n- ![](c.png)\n:::/swap\n");
    const html = body(d);
    expect(html).toContain('<div class="flow flow-swap">');
    expect(html).toContain('<div class="cell swap-layer" data-step="0" data-step-until="1">');
    expect(html).toContain('<div class="cell swap-layer" data-step="1" data-step-until="2">');
    expect(html).toContain('<div class="cell swap-layer" data-step="2">');
    expect(d.slides[0]!.steps).toBe(2);
  });
  it("at= follows a :::steps list; content after the swap continues the numbering", async () => {
    const d = await compile("# T\n\n:::steps\n- one\n- two\n- three\n:::/steps\n\n:::swap{at=2}\nA\n\nB\n\nC\n:::/swap\n\n:::step\nlast\n:::/step\n");
    const html = body(d);
    expect(html).toContain('data-step="0" data-step-until="2"');
    expect(html).toContain('data-step="2" data-step-until="3"');
    expect(html).toMatch(/<div class="cell swap-layer" data-step="3"><p>C/);
    expect(html).toContain('<div class="step" data-step="4"><p>last</p></div>');
  });
  it("a :::step{at} layer keeps its number; decreasing steps warn", async () => {
    const d = await compile("# T\n\n:::swap\nA\n\n:::step{at=3}\nB\n:::/step\n:::/swap\n");
    expect(body(d)).toContain('data-step="0" data-step-until="3"');
    expect(body(d)).toMatch(/<div class="step cell swap-layer" data-step="3">/);
    const bad = await compile("# T\n\n:::step{at=5}\nx\n:::/step\n\n:::swap\nA\n\n:::step{at=2}\nB\n:::/step\n\nC\n:::/swap\n");
    expect(codes(bad)).not.toContain("swap-order");
    const worse = await compile("# T\n\n:::swap\nA\n\n:::step{at=4}\nB\n:::/step\n\n:::step{at=2}\nC\n:::/step\n:::/swap\n");
    expect(codes(worse)).toContain("swap-order");
  });
  it("one layer warns (swap-layers)", async () => {
    const d = await compile("# T\n\n:::swap\nonly\n:::/swap\n");
    expect(codes(d)).toContain("swap-layers");
  });
});

describe("figures in the flow (design §2.4)", () => {
  it("marks a paragraph of one image, not an image inside text", async () => {
    const path = await import("node:path");
    const { compileDeck } = await import("./compile.js");
    const root = path.resolve(import.meta.dirname, "../../..");
    const d = await compileDeck({
      file: path.join(root, "examples/test.md"),
      source: "# T\n\n![](a.png)\n\ntext ![](b.png) here\n\n- ![](c.png)\n",
      builtinThemes: { minimal: path.join(root, "themes/minimal") },
    });
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('<p data-figure=""><img src="/@deck/a.png"');
    expect(body).toContain("<p>text <img");
    expect(body).toContain('<li><img src="/@deck/c.png"');
    expect(d.css).toContain("--figure-min-height");
  });
});

describe("figure alignment (language §5.9)", () => {
  it("keeps align= on a figure paragraph, puts it on in-flow boxes and blocks, warns on placed ones", async () => {
    const path = await import("node:path");
    const { compileDeck } = await import("./compile.js");
    const root = path.resolve(import.meta.dirname, "../../..");
    const d = await compileDeck({
      file: path.join(root, "examples/test.md"),
      source: "# T\n\n![](a.png){align=center}\n\n![](b.png){w=50% align=right}\n\n:::block{align=center w=40%}\nx\n:::/block\n\n![](c.png){x=10 y=10 align=center}\n\n![](d.png){w=10 align=middle}\n",
      builtinThemes: { minimal: path.join(root, "themes/minimal") },
    });
    const html = d.html;
    expect(html).toContain('<p align="center" data-figure=""><img src="/@deck/a.png"');
    expect(html).toMatch(/<div class="box" data-media="" data-w="" data-align="right" style="width:50%">/);
    expect(html).toMatch(/<div class="box block" data-w="" data-align="center"/);
    const msgs = d.diagnostics.filter((x) => x.code === "box").map((x) => x.message);
    expect(msgs.some((m) => m.includes("`align` only applies in the flow"))).toBe(true);
    expect(msgs.some((m) => m.includes('align="middle"'))).toBe(true);
    expect(d.css).toContain("--figure-align: left");
  });
});

describe("figure captions (language §5.9)", () => {
  it("makes a lone image with alt text a figure; the caption keeps its markup and takes the caption style", async () => {
    const path = await import("node:path");
    const { compileDeck } = await import("./compile.js");
    const root = path.resolve(import.meta.dirname, "../../..");
    const d = await compileDeck({
      file: path.join(root, "examples/test.md"),
      source: "# T\n\n![Li~2~MnO~3~ *in situ*](a.png){align=center}\n\ntext ![inline](b.png)\n\n![](c.png)\n",
      builtinThemes: { minimal: path.join(root, "themes/minimal") },
    });
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('<figure align="center" data-figure=""><img src="/@deck/a.png" alt="Li2MnO3 in situ"><figcaption class="ps-caption">Li<sub>2</sub>MnO<sub>3</sub> <em>in situ</em></figcaption></figure>');
    expect(body).toContain('<p>text <img src="/@deck/b.png" alt="inline"></p>');
    expect(body).toContain('<p data-figure=""><img src="/@deck/c.png" alt=""></p>');
    expect(d.css).toContain("counter-increment: figure");
  });
});
