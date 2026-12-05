import os from "node:os";
import path from "node:path";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { SliderMcp } from "./mcp.js";
import { deleteSlide, insertSlide, replaceSlide, slideText } from "./slide-edit.js";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const DECK = "---\ntitle: T\n---\n\n# One\n\n---\n\n::slide{hidden}\n\n# Two\n\n---\n\n# Three\n\ntext\n";

function setup(deck = DECK) {
  dir = mkdtempSync(path.join(os.tmpdir(), "slider-mcp-"));
  writeFileSync(path.join(dir, "slides.md"), deck);
  return { root: dir, server: new SliderMcp({ root: dir, deck: "slides.md" }), read: () => readFileSync(path.join(dir!, "slides.md"), "utf8") };
}

let id = 0;
async function call(server: SliderMcp, name: string, args: Record<string, unknown> = {}) {
  const res = (await server.handle({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } })) as {
    result: { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
  };
  return res.result;
}
const parse = (r: { content: { text?: string }[] }, i = 0) => JSON.parse(r.content[i]!.text!);

describe("slide-edit", () => {
  const text = "---\na: 1\n---\n\n# A\n\n---\n\n# B\n";
  const a = { start: 4, end: 6 };
  const b = { start: 8, end: 9 };
  it("reads a slide without the blank lines around it", () => {
    expect(slideText(text, a)).toBe("# A");
  });
  it("replaces, splits and keeps the rest", () => {
    expect(replaceSlide(text, a, "# X\n\n---\n\n# Y\n\n").text).toBe("---\na: 1\n---\n\n# X\n\n---\n\n# Y\n\n---\n\n# B\n");
    expect(replaceSlide(text, b, "# Z").text).toBe("---\na: 1\n---\n\n# A\n\n---\n\n# Z\n");
  });
  it("inserts before and after", () => {
    expect(insertSlide(text, a, "# N", "before").text).toBe("---\na: 1\n---\n\n# N\n\n---\n\n# A\n\n---\n\n# B\n");
    expect(insertSlide(text, a, "# N", "after").text).toBe("---\na: 1\n---\n\n# A\n\n---\n\n# N\n\n---\n\n# B\n");
    expect(insertSlide(text, b, "# N", "after").text).toBe("---\na: 1\n---\n\n# A\n\n---\n\n# B\n\n---\n\n# N\n");
  });
  it("deletes a slide with one break", () => {
    expect(deleteSlide(text, a).text).toBe("---\na: 1\n---\n\n# B\n");
    expect(deleteSlide(text, b).text).toBe("---\na: 1\n---\n\n# A\n");
  });
  it("refuses an empty replacement", () => {
    expect(() => replaceSlide(text, a, "\n\n")).toThrow(/empty/);
  });
});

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
      expect.arrayContaining(["deck_outline", "read_slide", "write_slide", "insert_slide", "delete_slide", "check_deck", "list_steps", "render_slide", "deck_vocabulary", "get_guide"]),
    );
    const guide = (await server.handle({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "slider://guide/reference" } })) as { result: { contents: { text: string }[] } };
    expect(guide.result.contents[0]!.text).toContain("::slide");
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

  it("reads, writes, inserts and deletes slides", async () => {
    const { server, read } = setup();
    const r = await call(server, "read_slide", { slide: 3 });
    expect(r.content[1]!.text).toBe("# Three\n\ntext");
    const { version } = parse(r);

    const w = parse(await call(server, "write_slide", { slide: 3, markdown: "# Third\n\n:nope[x]", version }));
    expect(w.slides[0].title).toBe("Third");
    expect(w.slides[0].problems.map((p: { code: string }) => p.code)).toContain("unknown-char-style");
    expect(read()).toMatch(/# Third\n\n:nope\[x\]\n$/);

    // the old version is refused now
    const stale = await call(server, "write_slide", { slide: 3, markdown: "# X", version });
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toMatch(/changed since/);

    const ins = parse(await call(server, "insert_slide", { after: 0, markdown: "# Zero" }));
    expect(ins.slides.map((s: { slide: number }) => s.slide)).toEqual([1]);
    expect(ins.slideCount).toBe(4);

    await call(server, "delete_slide", { slide: 3 });
    const titles = parse(await call(server, "deck_outline")).slides.map((s: { title: string }) => s.title);
    expect(titles).toEqual(["Zero", "One", "Third"]);
    expect(read()).toBe("---\ntitle: T\n---\n\n# Zero\n\n---\n\n# One\n\n---\n\n# Third\n\n:nope[x]\n");
  });

  it("edits slides written in an included file", async () => {
    const { root, server } = setup("# A\n\n---\n\n::include{src=inc.md}\n");
    writeFileSync(path.join(root, "inc.md"), "# B\n\n---\n\n# C\n");
    const o = parse(await call(server, "deck_outline"));
    expect(o.slides.map((s: { lines: string }) => s.lines)).toEqual(["slides.md:1-2", "inc.md:1-2", "inc.md:4-5"]);
    await call(server, "write_slide", { slide: 3, markdown: "# C2" });
    await call(server, "insert_slide", { after: 2, markdown: "# B2" });
    expect(readFileSync(path.join(root, "inc.md"), "utf8")).toBe("# B\n\n---\n\n# B2\n\n---\n\n# C2\n");
    expect(readFileSync(path.join(root, "slides.md"), "utf8")).toBe("# A\n\n---\n\n::include{src=inc.md}\n");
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
    expect(v.charStyles).toContain("accent");
    const c = parse(await call(server, "check_deck", { render: false }));
    expect(c.summary).toMatch(/^0 errors, 0 warnings/);
  });
});
