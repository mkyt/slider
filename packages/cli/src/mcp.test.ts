import os from "node:os";
import path from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { SliderMcp } from "./mcp.js";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const DECK = "---\ntitle: T\n---\n\n# One\n\n---\n\n::slide{hidden}\n\n# Two\n\n---\n\n# Three\n\ntext\n";

function setup(deck = DECK) {
  dir = mkdtempSync(path.join(os.tmpdir(), "slider-mcp-"));
  writeFileSync(path.join(dir, "slides.md"), deck);
  return { root: dir, server: new SliderMcp({ root: dir, deck: "slides.md" }) };
}

let id = 0;
async function call(server: SliderMcp, name: string, args: Record<string, unknown> = {}) {
  const res = (await server.handle({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } })) as {
    result: { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
  };
  return res.result;
}
const parse = (r: { content: { text?: string }[] }, i = 0) => JSON.parse(r.content[i]!.text!);

describe("slider mcp", () => {
  it("initializes and lists tools and guides", async () => {
    const { server } = setup();
    const init = (await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })) as {
      result: { protocolVersion: string; capabilities: object; instructions: string };
    };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.capabilities).toHaveProperty("tools");
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    const tools = (await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as { result: { tools: { name: string }[] } };
    expect(tools.result.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["list_decks", "deck_outline", "read_slide", "check_deck", "list_steps", "render_slide", "deck_vocabulary", "get_guide"]),
    );
    const guide = (await server.handle({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "slider://guide/reference" } })) as { result: { contents: { text: string }[] } };
    expect(guide.result.contents[0]!.text).toContain("::slide");
    expect(tools.result.tools.map((t) => t.name).filter((n) => /write|insert|delete/.test(n))).toEqual([]);
    const bad = (await server.handle({ jsonrpc: "2.0", id: 4, method: "nope" })) as { error: { code: number } };
    expect(bad.error.code).toBe(-32601);
  });

  it("outlines the deck in source order, hidden slides included", async () => {
    const { server } = setup();
    const o = parse(await call(server, "deck_outline"));
    expect(o.slides.map((s: { slide: number; page: number | null; title: string }) => [s.slide, s.page, s.title])).toEqual([
      [1, 1, "One"],
      [2, null, "Two"],
      [3, 2, "Three"],
    ]);
    expect(o.slides[2].lines).toBe("slides.md:14-17");
  });

  it("reads one slide", async () => {
    const { server } = setup();
    const r = await call(server, "read_slide", { slide: 3 });
    expect(parse(r)).toMatchObject({ file: "slides.md", lines: "14-17" });
    expect(r.content[1]!.text).toBe("# Three\n\ntext");
  });

  it("locates slides written in an included file", async () => {
    const { root, server } = setup("# A\n\n---\n\n::include{src=inc.md}\n");
    writeFileSync(path.join(root, "inc.md"), "# B\n\n---\n\n# C\n");
    const o = parse(await call(server, "deck_outline"));
    expect(o.slides.map((s: { lines: string }) => s.lines)).toEqual(["slides.md:1-2", "inc.md:1-2", "inc.md:4-5"]);
    expect((await call(server, "read_slide", { slide: 3 })).content[1]!.text).toBe("# C");
  });

  it("rejects decks outside the root and bad slide numbers", async () => {
    const { server } = setup();
    expect((await call(server, "deck_outline", { deck: "../x.md" })).isError).toBe(true);
    const r = await call(server, "read_slide", { slide: 9 });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/3 slides/);
  });

  it("lists steps and vocabulary, and checks without rendering", async () => {
    const { server } = setup("# S\n\n:::steps\n- a\n- b\n:::\n");
    const st = parse(await call(server, "list_steps"));
    expect(st.slides[0].steps).toBe(2);
    expect(st.slides[0].events.map((e: { kind: string }) => e.kind)).toEqual(["show", "show"]);
    const v = parse(await call(server, "deck_vocabulary"));
    expect(Object.keys(v.layouts)).toContain("two-col");
    expect(Object.keys(v.charStyles)).toContain("accent");
    const c = parse(await call(server, "check_deck", { render: false }));
    expect(c.summary).toMatch(/^0 errors, 0 warnings/);
  });

  it("rejects unknown and mistyped arguments", async () => {
    const { server } = setup();
    const r = await call(server, "render_slide", { slide: 1, range: "1-4" });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/no argument `range`.*render_overview/s);
    const t = await call(server, "read_slide", { slide: "2" });
    expect(t.isError).toBe(true);
    expect(t.content[0]!.text).toMatch(/`slide` must be an integer/);
    expect((await call(server, "check_deck", { render: false, severity: "loud" })).content[0]!.text).toMatch(/one of/);
    expect((await call(server, "read_slide", {})).content[0]!.text).toMatch(/needs `slide`/);
  });

  it("names the decks under the root when none is given", async () => {
    const { root } = setup();
    mkdirSync(path.join(root, "talks"));
    writeFileSync(path.join(root, "talks", "b.md"), "# B\n\n---\n\n# C\n");
    writeFileSync(path.join(root, "README.md"), "# Readme\n\ntext\n");
    const server = new SliderMcp({ root });
    const r = await call(server, "deck_outline");
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/Decks under the root: slides\.md, talks\/b\.md$/);
    expect((await call(server, "deck_outline", { deck: "nope.md" })).content[0]!.text).toMatch(/does not exist\. Decks under the root/);
  });

  it("lists the decks under the root with their titles", async () => {
    const { root } = setup();
    mkdirSync(path.join(root, "v2"));
    writeFileSync(path.join(root, "v2", "slides.md"), '---\ntitle: "Lecture (v2)"\n---\n\n# A\n');
    writeFileSync(path.join(root, "notes.md"), "# Notes\n\ntext\n");
    const l = parse(await call(new SliderMcp({ root, deck: "slides.md" }), "list_decks"));
    expect(l.decks).toEqual([
      { deck: "slides.md", title: "T", default: true },
      { deck: "v2/slides.md", title: "Lecture (v2)" },
    ]);
    const server = new SliderMcp({ root });
    expect(parse(await call(server, "list_decks")).decks.some((d: { default?: boolean }) => d.default)).toBe(false);
    expect(parse(await call(server, "deck_outline", { deck: "v2/slides.md" })).title).toBe("Lecture (v2)");
    expect((await call(server, "deck_outline")).content[0]!.text).toMatch(/list_decks/);
  });

  it("folds repeated notes and filters findings by severity and slides", async () => {
    const { root, server } = setup("![](img/a.png)\n\n---\n\n# Two\n\n:nope[x]\n");
    mkdirSync(path.join(root, "img"));
    for (const n of ["a", "b", "c", "d", "e"]) writeFileSync(path.join(root, "img", `${n}.png`), PNG_1x1);
    const c = parse(await call(server, "check_deck", { render: false }));
    const unused = c.findings.find((f: { code: string }) => f.code === "unused-file");
    expect(unused).toMatchObject({ count: 4, examples: expect.any(Array) });
    const each = parse(await call(server, "check_deck", { render: false, group: false }));
    expect(each.findings.filter((f: { code: string }) => f.code === "unused-file")).toHaveLength(4);
    const warn = parse(await call(server, "check_deck", { render: false, severity: "warning" }));
    expect(warn.findings.every((f: { severity: string }) => f.severity !== "info")).toBe(true);
    expect(warn.filtered).toMatch(/severity warning/);
    const one = parse(await call(server, "check_deck", { render: false, slides: "2" }));
    expect(one.findings.length).toBeGreaterThan(0);
    expect(one.findings.every((f: { slide?: number }) => f.slide === 2)).toBe(true);
  });

  it("lists images with their pixel sizes", async () => {
    const { root, server } = setup("![](img/a.png)\n");
    mkdirSync(path.join(root, "img"));
    writeFileSync(path.join(root, "img", "a.png"), PNG_1x1);
    writeFileSync(path.join(root, "img", "b.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"></svg>');
    mkdirSync(path.join(root, "node_modules"));
    writeFileSync(path.join(root, "node_modules", "x.png"), PNG_1x1);
    const r = parse(await call(server, "list_images"));
    expect(r.images).toEqual([
      { path: "img/a.png", width: 1, height: 1, bytes: PNG_1x1.length, used: true },
      { path: "img/b.svg", width: 200, height: 100, bytes: expect.any(Number), used: false },
    ]);
    expect(parse(await call(server, "list_images", { unused: true })).images.map((i: { path: string }) => i.path)).toEqual(["img/b.svg"]);
  });

  it("gives token values, style declarations and the layouts the theme places", async () => {
    const { server } = setup("---\ntokens:\n  color-accent: \"#ff0000\"\n---\n\n# A\n");
    const v = parse(await call(server, "deck_vocabulary"));
    expect(v.tokens["color-accent"]).toBe("#ff0000");
    expect(v.tokens["figure-min-height"]).toBe("4em");
    expect(v.layouts.content.themed).toBe(true);
    expect(v.layouts.blank.themed).toBe(false);
    expect(v.charStyles.accent).toHaveProperty("color");
    expect(parse(await call(server, "deck_vocabulary")).tokens).not.toHaveProperty("nope");
  });

  it("serves the themes guide", async () => {
    const { server } = setup();
    expect((await call(server, "get_guide", { topic: "themes" })).content[0]!.text).toMatch(/^# Writing themes/);
  });

  it("reads a line break in a title as a space", async () => {
    const { server } = setup("# fMRI Analysis<br>with emphasis\n\n---\n\n::slide{layout=section}\n\n# Part<br/>One\n");
    const o = parse(await call(server, "deck_outline"));
    expect(o.slides.map((s: { title: string }) => s.title)).toEqual(["fMRI Analysis with emphasis", "Part One"]);
    expect(o.sections.map((s: { title: string }) => s.title)).toEqual(["Part One"]);
  });
});

// a 1×1 transparent PNG
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
