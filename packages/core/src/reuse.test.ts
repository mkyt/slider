import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";
import { definePlugin } from "./plugin.js";
import { renderTemplate } from "./template.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };

/** Write files into a fresh directory and compile `deck.md`. */
async function deck(files: Record<string, string>, extra: Partial<Parameters<typeof compileDeck>[0]> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "slider-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  const d = await compileDeck({ file: path.join(dir, "deck.md"), builtinThemes, ...extra });
  return { d, dir, codes: d.diagnostics.map((x) => x.code), body: (i: number, slot = "body") => d.slides[i]!.slots.find((s) => s.name === slot)?.html ?? "" };
}

describe("template engine", () => {
  it("each / if / else / standalone lines / attribute positions", () => {
    const src = "{{#each items}}\n- {{name}}{{#if @last}}.{{else}},{{/if}} {x={{x}} y={{y}}}\n{{/each}}\n";
    const out = renderTemplate(src, [{ items: [{ name: "a", x: "1" }, { name: "b", x: 'q"' }] }]);
    expect(out).toBe('- a, {x="1"}\n- b. {x="q&quot;"}\n');
  });
  it("reports unclosed blocks and missing variables", () => {
    const errors: string[] = [];
    const missing: string[] = [];
    renderTemplate("{{#if a}}{{b}}", [{ a: true }], { onError: (m) => errors.push(m), onMissing: (n) => missing.push(n) });
    expect(errors[0]).toContain("unclosed");
    expect(missing).toEqual(["b"]);
  });
});

describe("include", () => {
  it("expands files into slides, rebases image URLs, keeps per-file positions", async () => {
    const { d, codes, body } = await deck({
      "deck.md": "---\nwho: World\n---\n# A\n\n---\n\n::include{src=parts/p.md}\n\n---\n\n# D\n",
      "parts/p.md": "# B {{who}}\n\n![](img.png)\n\n---\n\n# C\n\n::nope\n",
      "parts/img.png": "",
    });
    expect(d.slides.map((s) => s.slots[0]!.html)).toEqual(["<h1>A</h1>", "<h1>B World</h1>", "<h1>C</h1>", "<h1>D</h1>"]);
    expect(body(1)).toContain('src="/@deck/parts/img.png"');
    expect(d.slides[1]!.source.file).toMatch(/parts\/p\.md$/);
    const unknown = d.diagnostics.find((x) => x.code === "unknown-directive")!;
    expect(unknown.source).toMatchObject({ line: 9 });
    expect(unknown.source!.file).toMatch(/parts\/p\.md$/);
    expect(d.files.some((f) => f.endsWith("parts/p.md"))).toBe(true);
    expect(codes).not.toContain("image-missing");
  });
  it("takes no parameters: other attributes warn (include-attr) and {{name}} stays a deck variable", async () => {
    const { d, codes, body } = await deck({
      "deck.md": "# A\n\n::include{src=p.md who=World}\n",
      "p.md": "hello {{who}}\n",
    });
    expect(codes).toEqual(expect.arrayContaining(["include-attr", "template-missing"]));
    expect(d.diagnostics.find((x) => x.code === "include-attr")!.message).toContain("component");
    expect(body(0)).toBe("<p>hello </p>");
  });
  it("detects cycles, missing files and frontmatter", async () => {
    const { codes, d } = await deck({
      "deck.md": "# A\n\n::include{src=a.md}\n\n::include{src=missing.md}\n",
      "a.md": "---\nx: 1\n---\n\nfrom a\n\n::include{src=b.md}\n",
      "b.md": "::include{src=a.md}\n",
    });
    expect(codes).toEqual(expect.arrayContaining(["include-cycle", "include-not-found", "include-frontmatter"]));
    expect(d.files.some((f) => f.endsWith("missing.md"))).toBe(true);
    expect(d.diagnostics.find((x) => x.code === "include-cycle")!.message).toContain("a.md → b.md → a.md");
  });
});

describe("deck context", () => {
  it("collects sections with per-slide state", async () => {
    const src = [
      "# intro {{outline.sections.0.state}}",
      "::slide{layout=section #s1}\n\n# One",
      "# in one {{section.title}} {{outline.sections.0.state}}/{{outline.sections.1.state}}",
      '::slide{layout=section toc="2"}\n\n# Two',
      "# in two {{outline.sections.0.state}}/{{outline.sections.1.state}}",
    ].join("\n\n---\n\n");
    const { d } = await deck({ "deck.md": src });
    expect(d.outline.sections.map((s) => [s.id, s.title, s.tocTitle, s.slideIndex])).toEqual([
      ["s1", "One", "One", 1],
      ["section-2", "Two", "2", 3],
    ]);
    expect(d.slides[0]!.slots[0]!.html).toContain("intro upcoming");
    expect(d.slides[2]!.slots[0]!.html).toContain("in one One current/upcoming");
    expect(d.slides[4]!.slots[0]!.html).toContain("in two done/current");
  });
  it("starts a section at any slide with a section attribute", async () => {
    const src = [
      '::slide{layout=agenda section="Chapter 1" #c1}\n\n# Contents\n\n::agenda',
      "# a {{section.title}}",
      "::slide{section}\n\n# Chapter 2",
      "# b {{section.title}}",
      '::slide{layout=section section="Three" toc="3"}\n\n# Long title',
      "::slide{section}\n\n:::box{x=0 y=0 w=10 h=10}\nno title\n:::",
    ].join("\n\n---\n\n");
    const { d, codes, body } = await deck({ "deck.md": src });
    expect(d.outline.sections.map((s) => [s.id, s.title, s.tocTitle, s.slideIndex])).toEqual([
      ["c1", "Chapter 1", "Chapter 1", 0],
      ["section-2", "Chapter 2", "Chapter 2", 2],
      ["section-3", "Three", "3", 4],
      ["section-4", "", "", 5],
    ]);
    expect(body(0)).toContain('<li data-state="current" data-level="1" data-depth="0">Chapter 1</li>');
    expect(d.slides[1]!.slots[0]!.html).toContain("a Chapter 1");
    expect(d.slides[3]!.slots[0]!.html).toContain("b Chapter 2");
    expect(codes).toContain("section-title");
    expect(codes).not.toContain("unknown-slide-attr");
  });
  it("exposes the outline to plugins", async () => {
    let seen: unknown;
    const spy = definePlugin({ name: "spy", transform: { inlineCode: (_n, ctx) => ((seen = ctx.deck.outline.sections.map((s) => s.state)), undefined) } });
    await deck({ "deck.md": "::slide{layout=section}\n\n# S\n\n---\n\n# x\n\n`c`\n" }, { plugins: { spy }, defaultPlugins: ["spy"] });
    expect(seen).toEqual(["current"]);
  });
});

describe("components", () => {
  it("deck components with params, children and nested calls", async () => {
    const { body, codes } = await deck({
      "deck.md": "# T\n\n::::callout{title=Note}\nBody **bold**\n\n:::callout{title=Inner}\nNested\n:::\n::::\n\n:badge[new]{color=red}\n",
      "components/callout.md": "---\nparams:\n  title: { required: true }\n---\n:::block{style=callout}\n**{{title}}**\n\n{{children}}\n:::\n",
      "components/badge.md": "---\nparams:\n  color: { default: gray }\n---\n:mark[{{children}}]{data-color={{color}}}\n",
    });
    const html = body(0);
    expect(html).toContain('<div class="box bs-callout block"><div class="box-inner"><p><strong>Note</strong></p><p>Body <strong>bold</strong></p>');
    expect(html).toContain("<strong>Inner</strong></p><p>Nested</p>");
    expect(html).toContain('<span data-data-color="red" class="cs-mark">new</span>');
    expect(codes).not.toContain("component-cycle");
  });
  it("drops attributes whose param is unset and puts children inline with {.attrs}", async () => {
    const { d } = await deck({
      "deck.md": "# T\n\n:::figure{src=a.png x=10}\nCaption\n:::\n",
      "a.png": "",
      "components/figure.md":
        "---\nparams:\n  src: { required: true }\n  x: {}\n  y: {}\n  cite: {}\n---\n:::box{x={{x}} y={{y}} style=figure}\n![]({{src}})\n\n{{#if children}}{{children}} {.caption}{{/if}}\n\n{{#if cite}}Source: {{cite}}{{/if}}\n:::\n",
    });
    // x is set, y is not: a placed box at (10, 0) in the content area
    expect(d.html).toContain(
      '<div class="box box-placed bs-figure" data-frame="content" data-box="0" style="left:10px;top:0px"><div class="box-inner"><p data-figure=""><img src="/@deck/a.png" alt=""></p><p class="ps-caption">Caption</p></div></div>',
    );
  });
  it("warns about params, cycles and shadowed plugin directives", async () => {
    const shout = definePlugin({ name: "shout", directives: { shout: { kind: "leaf" } }, transform: { directive: () => undefined } });
    const { codes, d } = await deck(
      {
        "deck.md": "# T\n\n::need{bogus=1}\n\n::loop\n\n::shout\n",
        "components/need.md": "---\nparams:\n  a: { required: true }\n---\nx\n",
        "components/loop.md": "::loop\n",
        "components/shout.md": "mine\n",
      },
      { plugins: { shout }, defaultPlugins: ["shout"] },
    );
    expect(d.diagnostics.filter((x) => x.code === "component-param").map((x) => x.message)).toEqual([
      'component "need": missing required parameter "a"',
      'component "need": unknown parameter "bogus"',
    ]);
    expect(codes).toContain("component-cycle");
    expect(codes).toContain("component-conflict");
    expect(d.slides[0]!.slots[1]!.html).toContain("mine");
  });
  it("{{children}} right after a colon is still replaced", async () => {
    const { body } = await deck({
      "deck.md": "# T\n\n:::note\nKID\n:::/note\n",
      "components/note.md": "注:{{children}} / A:**{{children}}**\n",
    });
    expect(body(0)).toBe("<p>注:KID / A:<strong>KID</strong></p>");
  });
  it("warns that the label of a container call is not used (component-label)", async () => {
    const { codes, body } = await deck({
      "deck.md": "# T\n\n:::note[label]\nKID\n:::/note\n\n::note[leaf label]\n",
      "components/note.md": "[{{children}}]\n",
    });
    expect(codes.filter((c) => c === "component-label")).toHaveLength(1);
    expect(body(0)).toBe("<p>[KID]</p>\n<p>[leaf label]</p>");
  });
  it("watches the candidate path of an unknown directive", async () => {
    const { d, dir } = await deck({ "deck.md": "# T\n\n::later\n" });
    expect(d.files).toContain(path.join(dir, "components/later.md"));
  });
});

describe("agenda depth", () => {
  it("::agenda{depth=1} marks items so CSS leaves out deeper sections", async () => {
    const d = await compileDeck({ file: path.join(root, "examples/test.md"), builtinThemes, source: "# C\n\n::agenda{depth=1}\n\n---\n\n::slide{section=A}\n\n# a\n\n---\n\n::slide{section=A1 level=2}\n\n# b\n" });
    expect(d.html).toContain('<li data-state="upcoming" data-level="2" data-depth="1">A1</li>');
    expect(d.css).toContain('li[data-depth="1"]:not([data-level="1"])');
  });
});

describe("insert rules and agenda", () => {
  const src = [
    "---",
    "insert:",
    "  - before: { layout: section }",
    "    slide: { layout: agenda }",
    '    body: "::agenda"',
    "---",
    "",
    "# Intro",
    "",
    "---",
    "",
    "::slide{layout=section}",
    "",
    "# One",
    "",
    "---",
    "",
    '::slide{layout=section toc="Second"}',
    "",
    "# Two",
    "",
    "---",
    "",
    "::slide{layout=section hidden}",
    "",
    "# Hidden",
  ].join("\n");

  it("inserts an agenda before each section, highlighting the upcoming one", async () => {
    const { d, codes, body } = await deck({ "deck.md": src });
    expect(d.slides.map((s) => s.layout)).toEqual(["content", "agenda", "section", "agenda", "section"]);
    expect(d.slides[1]!.slots[0]!.html).toBe("<h1>Contents</h1>");
    expect(body(1)).toBe('<ul>\n<li data-state="current" data-level="1" data-depth="0">One</li>\n<li data-state="upcoming" data-level="1" data-depth="0">Second</li>\n</ul>');
    expect(body(3)).toContain('<li data-state="done" data-level="1" data-depth="0">One</li>\n<li data-state="current" data-level="1" data-depth="0">Second</li>');
    expect(d.slides[1]!.source.line).toBe(2);
    expect(codes).not.toContain("template-missing");
  });
  it("inserted slides inherit hidden", async () => {
    const { d } = await deck({ "deck.md": src }, { includeHidden: true });
    expect(d.slides.map((s) => s.hidden)).toEqual([false, false, false, false, false, true, true]);
  });
  it("validates rules", async () => {
    const { d } = await deck({ "deck.md": "---\ninsert:\n  - { body: x }\n  - { after: { kind: x }, body: y }\n---\n\n# a\n" });
    const msgs = d.diagnostics.filter((x) => x.code === "insert").map((x) => x.message);
    expect(msgs).toEqual(["insert: rule 1 needs exactly one of `before` / `after`", 'insert: rule 2: unknown condition "kind"']);
    expect(d.slides).toHaveLength(2);
  });
});

describe("list item attributes", () => {
  it("attrs on the first paragraph of an item go to the <li>", async () => {
    const { body } = await deck({ "deck.md": "# T\n\n- one {data-state=done .lead}\n- two\n" });
    expect(body(0)).toContain('<li data-state="done" class="ps-lead">one</li>');
  });
});

describe("editor support", () => {
  it("sourceLines stamps data-src on slides and blocks (include files too)", async () => {
    const { d } = await deck(
      {
        "deck.md": "# A\n\ntext\n\n- x\n- y\n\n---\n\n::include{src=part.md}\n",
        "part.md": "# B\n\n```js\n1\n```\n",
      },
      { sourceLines: true },
    );
    expect(d.html).toContain('data-src="deck.md:1"');
    expect(d.slides[0]!.slots[1]!.html).toContain('<p data-src="deck.md:3">');
    expect(d.slides[0]!.slots[1]!.html).toContain('<li data-src="deck.md:5">');
    expect(d.slides[1]!.slots[0]!.html).toContain('data-src="part.md:1"');
    expect(d.slides[1]!.slots[1]!.html).toContain(`<code class="language-js" data-src="part.md:3">`);
  });
  it("off by default; vocabulary lists layouts, components and styles", async () => {
    const { d } = await deck({ "deck.md": "# A\n", "components/card.md": "---\nparams:\n  title: {}\n---\n{{title}}\n" });
    expect(d.html).not.toContain("data-src");
    expect(d.vocabulary.layouts["two-col"]!.slots).toContain("right");
    expect(d.vocabulary.components).toContainEqual({ name: "card", origin: "deck", params: ["title"], used: false });
    expect(d.vocabulary.components.map((c) => c.name)).toContain("agenda");
    expect(d.vocabulary.charStyles.length).toBeGreaterThan(0);
  });
});

describe("section levels", () => {
  it("nests sections with level=2 and marks the enclosing chapter", async () => {
    const path = await import("node:path");
    const { compileDeck } = await import("./compile.js");
    const root = path.resolve(import.meta.dirname, "../../..");
    const src = [
      "::slide{section=A}\n\n# a",
      "::slide{section=B}\n\n# b",
      '::slide{section="B1" level=2}\n\n# b1',
      '::slide{section="B2" level=2}\n\n::agenda',
      "::slide{section=C}\n\n# c",
      "::slide{level=2}\n\n# stray",
    ].join("\n\n---\n\n");
    const d = await compileDeck({ file: path.join(root, "examples/test.md"), source: src, builtinThemes: { minimal: path.join(root, "themes/minimal") } });
    const s = d.outline.sections.map((x) => [x.title, x.level, x.number, x.parent]);
    expect(s).toEqual([
      ["A", 1, 1, ""],
      ["B", 1, 2, ""],
      ["B1", 2, 1, "section-2"],
      ["B2", 2, 2, "section-2"],
      ["C", 1, 3, ""],
    ]);
    const agenda = d.slides[3]!.slots.find((x) => x.name === "body")!.html;
    expect(agenda).toContain('data-state="done" data-level="1" data-depth="0">A');
    expect(agenda).toContain('data-state="ancestor" data-level="1" data-depth="0">B');
    expect(agenda).toContain('data-state="done" data-level="2" data-depth="0">B1');
    expect(agenda).toContain('data-state="current" data-level="2" data-depth="0">B2');
    expect(d.diagnostics.map((x) => x.code)).toContain("section-level");
  });
});
