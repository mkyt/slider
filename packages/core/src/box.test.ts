import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";
import { parseBox, placeCss, parseAnchor } from "./box.js";
import { loadTheme } from "./theme.js";
import type { Diagnostic } from "./types.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };
const grid = { cols: 12, rows: 6 };

async function deck(md: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "slider-box-"));
  writeFileSync(path.join(dir, "deck.md"), md);
  writeFileSync(path.join(dir, "a.png"), "");
  const d = await compileDeck({ file: path.join(dir, "deck.md"), builtinThemes });
  const slide = (i: number) => d.html.split("<section").slice(1)[i] ?? "";
  return { d, slide, codes: d.diagnostics.map((x) => x.code), messages: d.diagnostics.map((x) => x.message) };
}

describe("anchors", () => {
  it("accept spelled-out centers and either order as aliases", () => {
    expect(parseAnchor("bottom-center")).toEqual(["bottom", "center"]);
    expect(parseAnchor("bottom")).toEqual(["bottom", "center"]);
    expect(parseAnchor("center-left")).toEqual(["center", "left"]);
    expect(parseAnchor("left-top")).toEqual(["top", "left"]);
    expect(parseAnchor("center-center")).toEqual(["center", "center"]);
    for (const bad of ["middle", "top-bottom", "left-right", "top-left-x", ""]) expect(parseAnchor(bad)).toEqual(["top", "left"]);
    const warns: string[] = [];
    expect(parseBox({ x: "0", anchor: "top-center" }, grid, (m) => warns.push(m)).anchor).toEqual(["top", "center"]);
    expect(parseBox({ wrap: "left", anchor: "bottom-center" }, grid, (m) => warns.push(m)).anchor).toEqual(["bottom", "left"]);
    expect(warns).toEqual([]);
  });
  it("a theme master element with an unknown anchor warns at load and falls back to top-left", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "slider-theme-"));
    writeFileSync(
      path.join(dir, "theme.yaml"),
      "name: t\nmaster:\n  elements:\n    - { type: text, anchor: bottom-center, content: a }\n    - { type: text, anchor: bottom-middle, content: b }\n",
    );
    const diagnostics: Diagnostic[] = [];
    const { theme } = loadTheme(dir, diagnostics);
    expect(theme.master.elements.map((e) => e.anchor)).toEqual(["bottom-center", "top-left"]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ severity: "warning", code: "theme-anchor" });
    expect(diagnostics[0]!.message).toMatch(/master\.elements\.1: unknown anchor "bottom-middle"/);
  });
});

describe("theme layouts", () => {
  it("unknown layouts and slots in a theme warn at load (layout kinds are fixed by the engine)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "slider-theme-"));
    writeFileSync(
      path.join(dir, "theme.yaml"),
      "name: t\nlayouts:\n  content:\n    slots:\n      title: { row: 1 }\n      aside: { row: 2 }\n  quote:\n    slots:\n      body: { row: 2..6 }\n",
    );
    const diagnostics: Diagnostic[] = [];
    loadTheme(dir, diagnostics);
    expect(diagnostics.map((d) => [d.code, d.message.match(/layouts\.[\w.-]+/)?.[0]])).toEqual([
      ["theme-layout", "layouts.content.slots.aside"],
      ["theme-layout", "layouts.quote"],
    ]);
  });
});

describe("parseBox", () => {
  it("placement attributes make a placed overlay; none make a flow container", () => {
    expect(parseBox({ style: "callout" }, grid, () => {}).placed).toBe(false);
    const s = parseBox({ x: "10%", y: "-40", w: "640", anchor: "bottom-right" }, grid, () => {});
    expect(s).toMatchObject({ placed: true, mode: "overlay", x: { n: 10, unit: "%" }, y: { n: -40, unit: "px" }, w: { n: 640, unit: "px" } });
    expect(placeCss(s.anchor, s.x, s.y)).toEqual(["right:-10%", "bottom:40px"]);
    expect(placeCss(parseAnchor("center"), { n: 0, unit: "px" }, { n: 20, unit: "px" })).toEqual([
      "left:calc(50% + 0px)",
      "top:calc(50% + 20px)",
      "transform:translate(-50%,-50%)",
    ]);
  });
  it("grid ranges, reserve / wrap and invalid values", () => {
    const warns: string[] = [];
    const s = parseBox({ col: "8..20", row: "2", reserve: "right", w: "-3", anchor: "middle", fit: "shrink", bogus: "1" }, grid, (m) => warns.push(m));
    expect(s).toMatchObject({ col: [8, 12], row: [2, 2], rowEnd: false, mode: "reserve", side: "right", shrink: false, extra: { bogus: "1" } });
    expect(s.w).toBeUndefined();
    expect(warns.join("\n")).toMatch(/invalid w/);
    expect(warns.join("\n")).toMatch(/unknown anchor/);
    expect(warns.join("\n")).toMatch(/fit=shrink needs/);
    expect(warns.join("\n")).toMatch(/unknown attribute "bogus"/);
    const w = parseBox({ wrap: "left", y: "10%", shape: "circle" }, grid, (m) => warns.push(m));
    expect(w).toMatchObject({ mode: "wrap", side: "left", y: { n: 0, unit: "px" }, shape: "circle()" });
  });
});

describe(":::box in a deck", () => {
  it("takes a placed box out of slot assignment and puts it in the content grid", async () => {
    const { d, slide, codes } = await deck("# T\n\nBody\n\n:::box{x=1120 y=360 w=640}\n![](a.png)\n:::\n");
    expect(d.slides[0]!.slots.map((s) => s.name)).toEqual(["title", "body"]);
    expect(d.slides[0]!.slots[1]!.html).not.toContain("box");
    expect(slide(0)).toContain(
      '<div class="box box-placed" data-frame="content" data-media="" data-w="" data-box="0" style="left:1120px;top:360px;width:640px"><div class="box-inner"><p data-figure=""><img src="/@deck/a.png" alt=""></p></div></div></div>',
    );
    expect(codes).not.toContain("unknown-directive");
  });
  it("an image with only style= is an in-flow box with that box style; align= alone stays a figure", async () => {
    const { d, codes } = await deck("# T\n\n![](a.png){style=card}\n\n![](a.png){align=center}\n");
    const html = d.slides[0]!.slots[1]!.html;
    expect(html).toContain('<div class="box bs-card" data-media=""><div class="box-inner"><p data-figure="">');
    expect(html).toContain('<p align="center" data-figure="">');
    expect(html).not.toContain('style="card"');
    expect(codes).toEqual([]);
  });
  it("frame=#id goes to the slide layer with data-frame, for the renderer to lay over the element", async () => {
    const { slide, codes } = await deck("# T\n\n![](a.png){#fig}\n\n:::box{frame=#fig x=10% y=20% w=30%}\nA\n:::/box\n\n:::box{frame=#1bad}\nB\n:::/box\n");
    expect(slide(0)).toMatch(/<div class="slide-boxes"><div class="box box-placed" data-frame="#fig"[^>]*style="left:10%;top:20%;width:30%"/);
    expect(slide(0)).toContain('<p id="fig" data-figure="">');
    expect(codes).toEqual(["box"]);
  });
  it("the label of a block or box is its title", async () => {
    const { d } = await deck("# T\n\n:::block[Definition *1*]{style=callout}\nBody\n:::/block\n");
    expect(d.slides[0]!.slots[1]!.html).toBe('<div class="box bs-callout block"><div class="box-inner"><div class="box-title">Definition <em>1</em></div><p>Body</p></div></div>');
  });
  it("a block is a styled container in the flow", async () => {
    const { d, codes } = await deck("# T\n\n:::block{style=callout}\nNote\n:::\n");
    expect(d.slides[0]!.slots[1]!.html).toBe('<div class="box bs-callout block"><div class="box-inner"><p>Note</p></div></div>');
    expect(codes).not.toContain("unknown-box-style");
  });
  it("grid placement, slot frames and the slide frame", async () => {
    const { slide } = await deck(
      "::slide{layout=two-col}\n\n# T\n\nL\n\n:::right\nR\n:::\n\n:::box{col=8..12 row=2..3}\nG\n:::\n\n:::box{frame=slot:right anchor=bottom-right w=200}\nS\n:::\n\n:::box{frame=slide x=0 y=0 w=100% h=40 z=-1}\n:::\n",
    );
    const s = slide(0);
    expect(s).toContain('data-box="0" style="grid-column:8 / 13;grid-row:2 / 4;left:0px;top:0px;width:100%;height:100%"');
    expect(s).toMatch(/data-frame="slot:right"[^>]*style="grid-column:7 \/ 13;grid-row:2 \/ 7;right:0px;bottom:0px;width:200px;height:100%"/);
    expect(s).toMatch(/<div class="slide-boxes"><div class="box box-placed" data-frame="slide"[^>]*style="left:0px;top:0px;width:100%;height:40px;z-index:-1"/);
  });
  it("wrap floats the box at the start of the slot it was written in", async () => {
    const { d } = await deck("::slide{layout=two-col}\n\n# T\n\nL\n\n::::right\nText\n\n:::box{wrap=right y=40 w=300 gap=s}\n![](a.png)\n:::\n::::\n");
    const right = d.slides[0]!.slots.find((s) => s.name === "right")!.html;
    expect(right).toMatch(/^<span class="wrap-spacer" style="float:right;width:0;height:40px"><\/span>\n<div class="box box-wrap" data-wrap="right"/);
    expect(right).toContain("float:right;clear:right;margin-left:var(--space-s);margin-bottom:var(--space-s);width:300px");
    expect(right).toContain("<p>Text</p>");
  });
  it("a placed box inside a step container inherits the step; reserve keeps its side", async () => {
    const { d, slide } = await deck("# T\n\nA\n\n::::step\n:::box{x=10 y=10 reserve=right}\nB\n:::\n::::\n");
    expect(d.slides[0]!.steps).toBe(1);
    expect(slide(0)).toMatch(/class="box box-placed" data-reserve="right" data-frame="content" data-box="0" data-step="1"/);
  });
  it("shorthand: an image with box attributes is a box around it", async () => {
    const { d, slide } = await deck(
      "# T\n\nBody\n\n![](a.png){x=1120 y=360 w=640 .shadow}\n\n![](a.png){w=50%}\n\n![](a.png){.lead}\n\n::::step\n![](a.png){anchor=bottom-right}\n::::\n",
    );
    expect(slide(0)).toContain(
      '<div class="box box-placed shadow" data-frame="content" data-media="" data-w="" data-box="0" style="left:1120px;top:360px;width:640px"><div class="box-inner"><p data-figure=""><img src="/@deck/a.png" alt=""></p></div></div>',
    );
    expect(slide(0)).toMatch(/data-box="1" data-step="1" style="right:0px;bottom:0px"/);
    const body = d.slides[0]!.slots[1]!.html;
    // w only: an in-flow box; classes / ids only: still a paragraph style
    expect(body).toContain('<div class="box" data-media="" data-w="" style="width:50%"><div class="box-inner"><p data-figure=""><img src="/@deck/a.png" alt=""></p></div></div>');
    expect(body).toContain('<p class="ps-lead" data-figure=""><img src="/@deck/a.png" alt=""></p>');
  });
  it("warns about a slot frame the layout does not have", async () => {
    const { messages } = await deck("# T\n\n:::box{frame=slot:left x=0}\nX\n:::\n");
    expect(messages).toContain('box: layout "content" has no slot "left"; placed in the content area');
  });
});
