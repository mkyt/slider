import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";
import { parseAttrTokens } from "./block-attrs.js";
import { splitColumns } from "./theme.js";
import { definePlugin, type SliderPlugin } from "./plugin.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };
const file = path.join(root, "examples/test.md");
const compile = (source: string) => compileDeck({ file, source, builtinThemes });

describe("slide splitting", () => {
  it("splits only on root-level ---", async () => {
    const d = await compile("# a\n\n---\n\n# b\n\n***\n\n:::notes\n---\n:::\n");
    expect(d.slides).toHaveLength(2);
  });
  it("records the source lines of each slide (span)", async () => {
    const src = "---\ntitle: x\n---\n\n# a\n\n---\n\n# b\ntext\n\n---\n# c\n";
    const d = await compile(src);
    expect(d.slides.map((s) => s.span && [s.span.start, s.span.end])).toEqual([[4, 6], [8, 11], [13, 13]]);
    expect(d.slides[0]!.span!.file).toBe(file);
  });
  it("reads ::slide after HTML comments at the start of a slide", async () => {
    const d = await compile("# a\n\n---\n\n<!-- the cover -->\n\n::slide{layout=title}\n\n# b\n\n:::subtitle\ns\n:::/subtitle\n");
    expect(d.diagnostics.map((x) => x.code).filter((c) => c !== "template-missing")).toEqual([]);
    expect(d.slides[1]!.layout).toBe("title");
    expect(d.slides[1]!.slots.map((s) => s.name)).toEqual(["title", "subtitle"]);
  });
  it("warns on setext headings made by ---", async () => {
    const d = await compile("# a\ntext\n---\n\n# b\n");
    expect(d.diagnostics.map((x) => x.code)).toContain("setext-heading");
  });
});

describe("slot assignment", () => {
  it("first heading → title, rest → default slot", async () => {
    const d = await compile("# T\n\nbody\n\n## sub\n");
    expect(d.slides[0]!.slots.map((s) => s.name)).toEqual(["title", "body"]);
    expect(d.slides[0]!.slots[1]!.html).toContain("<h2>sub</h2>");
  });
  it("container slots and ratio columns", async () => {
    const d = await compile("::slide{layout=two-col ratio=2:1}\n\n# T\n\nL\n\n:::right\nR\n:::\n");
    const [, left, right] = d.slides[0]!.slots;
    expect(left!.area.col).toEqual([1, 8]);
    expect(right!.area.col).toEqual([9, 12]);
  });
  it("unknown layout and slot fall back with warnings", async () => {
    const d = await compile("::slide{layout=nope}\n\n# T\n\n:::left\nx\n:::\n");
    const codes = d.diagnostics.map((x) => x.code);
    expect(codes).toContain("unknown-layout");
    expect(codes).toContain("unknown-slot");
    expect(d.slides[0]!.slots.find((s) => s.name === "body")!.html).toContain("x");
  });
  it("hidden slides are dropped", async () => {
    const d = await compile("# a\n\n---\n\n::slide{hidden}\n\n# b\n");
    expect(d.slides).toHaveLength(1);
  });
  it("includeHidden keeps hidden slides without shifting page numbers", async () => {
    const src = "# a {{slide.number}}/{{slide.total}}\n\n---\n\n::slide{hidden}\n\n# b\n\n---\n\n# c {{slide.number}}/{{slide.total}}\n";
    const d = await compileDeck({ file, source: src, builtinThemes, includeHidden: true });
    expect(d.slides.map((s) => s.hidden)).toEqual([false, true, false]);
    expect(d.html).toContain("is-hidden");
    expect(d.slides[0]!.slots[0]!.html).toContain("a 1/2");
    expect(d.slides[2]!.slots[0]!.html).toContain("c 2/2");
  });
});

describe("styles", () => {
  it("paragraph attrs and char styles", async () => {
    const d = await compile("# T\n\nlead text {.lead}\n\n:accent[x] Note:This\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('<p class="ps-lead">lead text</p>');
    expect(body).toContain('<span class="cs-accent">x</span>');
    expect(body).toContain("Note:This");
  });
  it("slide token overrides go to the slide layer", async () => {
    const d = await compile('::slide{color-accent="#f00"}\n\n# T\n');
    expect(d.css).toMatch(/@layer slide \{\s*\.slide\[data-index="0"\] \{\s*--color-accent: #f00;/);
  });
  it("template variables from frontmatter", async () => {
    const d = await compile("---\ntitle: Hello\n---\n\n# {{title}}\n");
    expect(d.slides[0]!.slots[0]!.html).toContain("Hello");
  });
  it("without the math plugin, dollar signs stay text", async () => {
    const d = await compile("# T\n\n$x_1$\n");
    expect(d.slides[0]!.slots[1]!.html).toContain("$x_1$");
  });
});

describe("helpers", () => {
  it("parseAttrTokens", () => {
    expect(parseAttrTokens('.a #b c=d e="f g"')).toEqual({ classes: ["a"], id: "b", attrs: { c: "d", e: "f g" } });
  });
  it("splitColumns", () => {
    expect(splitColumns(12, [1, 1])).toEqual([[1, 6], [7, 12]]);
    expect(splitColumns(12, [1, 4])).toEqual([[1, 2], [3, 12]]);
  });
});

describe("dependencies and assets", () => {
  it("lists local source files, including missing images, but not node_modules", async () => {
    const d = await compile("# T\n\n![](assets/pipeline.svg)\n\n![](nope.png)\n");
    expect(d.files).toContain(file);
    expect(d.files).toContain(path.join(builtinThemes.minimal, "theme.yaml"));
    expect(d.files).toContain(path.join(builtinThemes.minimal, "extra.css"));
    expect(d.files).toContain(path.join(root, "examples/assets/pipeline.svg"));
    expect(d.files).toContain(path.join(root, "examples/nope.png"));
    expect(d.files.some((f) => f.includes("node_modules"))).toBe(false);
  });
  it("registers referenced deck files and honours URL prefixes", async () => {
    const d = await compileDeck({
      file,
      source: "# T\n\n![](assets/pipeline.svg)\n",
      builtinThemes,
      deckUrlPrefix: "deck/",
      assetUrlPrefix: "assets/",
    });
    expect(d.assets["deck/assets/pipeline.svg"]).toBe(path.join(root, "examples/assets/pipeline.svg"));
    expect(d.slides[0]!.slots[1]!.html).toContain('src="deck/assets/pipeline.svg"');
    expect(Object.keys(d.assets).filter((u) => !u.startsWith("deck/")).every((u) => u.startsWith("assets/"))).toBe(true);
    expect(d.css).not.toContain("/@asset/");
  });
});

describe("plugins", () => {
  const css = path.join(root, "themes/minimal/extra.css");
  const shout = definePlugin<{ suffix: string }, { color: string }>({
    name: "shout",
    directives: { shout: { kind: "container" }, loud: { kind: "text" } },
    options: { safeParse: (v: any) => ({ success: true, data: { suffix: v?.suffix ?? "!" } }) },
    themeSchema: { key: "shout", schema: { safeParse: (v: any) => ({ success: true, data: { color: v?.color ?? "red" } }) } },
    themeCss: (t) => `.shout { color: ${t.color}; }\n`,
    assets: { css: [css] },
    client: "/abs/client.js",
    transform: {
      inlineCode: (node, ctx) => (node.value === "skip" ? undefined : { type: "element", tagName: "kbd", properties: {}, children: [{ type: "text", value: node.value }] }),
      directive: async (node, ctx) => {
        if (node.name === "loud") return { type: "text", value: String(node.children[0]?.value ?? "").toUpperCase() + ctx.options.suffix };
        ctx.addFile("data.csv");
        ctx.report("hello", { severity: "info", node });
        return { type: "element", tagName: "div", properties: { className: ["shout"] }, children: await ctx.toHast(node.children) };
      },
    },
  });
  const withPlugins = (source: string, extra: Partial<Parameters<typeof compileDeck>[0]> = {}) =>
    compileDeck({ file, source, builtinThemes, plugins: { shout }, defaultPlugins: ["shout"], ...extra });

  it("dispatches node and directive transforms, nested through ctx.toHast", async () => {
    const d = await withPlugins("---\nshout: { suffix: '?' }\n---\n\n# T\n\n:::shout\n:accent[x] {{title}} `k` :loud[hey]\n:::\n\n`skip`\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('<div class="shout"><p><span class="cs-accent">x</span>');
    expect(body).toContain("<kbd>k</kbd>");
    expect(body).toContain("HEY?");
    expect(body).toContain("<code>skip</code>"); // handler returned undefined → default
    expect(d.diagnostics.map((x) => x.code)).not.toContain("unknown-directive");
    expect(d.diagnostics.find((x) => x.code === "shout")?.message).toBe("hello");
    expect(d.files).toContain(path.join(root, "examples/data.csv"));
    expect(d.plugins).toEqual([{ name: "shout", client: "/abs/client.js" }]);
  });

  it("puts plugin CSS in the plugin layer and themeCss in the theme layer", async () => {
    const d = await withPlugins("# T\n");
    expect(d.css).toContain("@layer engine, plugin, theme, deck, slide;");
    expect(d.css).toMatch(/@layer plugin \{\n\/\* plugin shout: extra\.css \*\//);
    expect(d.css).toMatch(/@layer theme \{\n\.shout \{ color: red; \}/);
  });

  it("`<name>: false` disables a default plugin", async () => {
    const d = await withPlugins("---\nshout: false\n---\n\n# T\n\n:::shout\nx\n:::\n");
    expect(d.plugins).toEqual([]);
    expect(d.diagnostics.map((x) => x.code)).toContain("unknown-directive");
  });

  it("reports unknown plugins, reserved names and conflicts", async () => {
    const bad: SliderPlugin = { name: "bad", directives: { notes: { kind: "container" }, shout: { kind: "leaf" } }, transform: { directive: () => undefined, inlineCode: () => undefined } };
    const d = await withPlugins("---\nplugins: [bad, nope]\n---\n\n# T\n", { plugins: { shout, bad } });
    const msgs = d.diagnostics.filter((x) => x.severity === "error").map((x) => x.message);
    expect(msgs.some((m) => m.includes('unknown plugin "nope"'))).toBe(true);
    expect(msgs.some((m) => m.includes('"notes" is reserved'))).toBe(true);
    expect(msgs.some((m) => m.includes('both define directive "shout"'))).toBe(true);
    expect(msgs.some((m) => m.includes('both transform "inlineCode"'))).toBe(true);
  });

  it("a throwing transform becomes an error diagnostic and default output", async () => {
    const boom: SliderPlugin = { name: "boom", transform: { inlineCode: () => { throw new Error("kaput"); } } };
    const d = await compileDeck({ file, source: "# T\n\n`x`\n", builtinThemes, plugins: { boom }, defaultPlugins: ["boom"] });
    expect(d.diagnostics.find((x) => x.code === "plugin-error")?.message).toContain("kaput");
    expect(d.slides[0]!.slots[1]!.html).toContain("<code>x</code>");
  });
});

describe("reference definitions", () => {
  it("resolve across slides; unused and undefined ones are reported", async () => {
    const d = await compile(
      "# A\n\nsee [link][ref], ![fig][pic] and [nope][missing]\n\n---\n\n# B\n\n[ref]: https://example.com\n[pic]: assets/pipeline.svg\n[unused]: https://x\n",
    );
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('<a href="https://example.com">link</a>');
    expect(body).toContain('<img src="/@deck/assets/pipeline.svg" alt="fig">');
    expect(d.slides[1]!.slots.map((s) => s.name)).toEqual(["title"]); // definitions do not fill a slot
    expect(d.diagnostics.map((x) => `${x.code}:${x.source?.line}`)).toEqual(["unused-definition:11", "undefined-reference:3"]);
  });
});

describe("line breaks", () => {
  it("keeps line breaks inside a paragraph by default", async () => {
    const d = await compile("# T\n\none\ntwo\n{.lead}\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain("one<br>\ntwo");
    expect(body).toContain('class="ps-lead"');
  });
  it("breaks: false joins lines as in CommonMark", async () => {
    const d = await compile("---\nbreaks: false\n---\n\n# T\n\none\ntwo\n");
    expect(d.slides[0]!.slots[1]!.html).not.toContain("<br>");
  });
});

describe("unread attribute blocks", () => {
  const codes = async (src: string) => (await compile(src)).diagnostics.filter((x) => x.code === "block-attrs").map((x) => x.message);
  it("warns when there is no space before {", async () => {
    const [m] = await codes("# T\n\n（注）{.caption}\n");
    expect(m).toContain("put a space");
  });
  it("warns when a directive breaks the attribute block", async () => {
    const [m] = await codes("# T\n\n![](x.png){frame=slot:body w=100}\n");
    expect(m).toContain(":::box");
  });
  it("warns about a second attribute block after an image", async () => {
    const msgs = await codes("# T\n\n![](x.png){w=600} {.lead}\n");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('"{w=600}"');
    expect(msgs[0]).toContain("one attribute block");
  });
  it("warns about image shorthands on consecutive lines", async () => {
    const msgs = await codes("# T\n\n![](a.png){x=10 y=10 w=100}\n![](b.png){x=10 y=200 w=100}\n");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("blank line");
  });
  it("warns about box attributes on a paragraph that is not a single image", async () => {
    const [m] = await codes("# T\n\nsee ![](a.png) {x=10 w=100}\n");
    expect(m).toContain('"x w" ignored');
  });
  it("accepts shorthands separated by a blank line and images in flow cells", async () => {
    expect(await codes("# T\n\n![](a.png){x=10 y=10 w=100}\n\n![](b.png){w=50%}\n\n:::grid\n- ![](a.png){w=240}\n- ![](b.png)\n:::/grid\n")).toEqual([]);
  });
  it("reads image shorthands inside a :::block (sized in the flow, or placed relative to the block)", async () => {
    const src = "# T\n\n:::block{style=card}\n![](a.png){w=96}\n\ntext\n:::/block\n\n:::grid{cols=2}\n:::block\n![](b.png){w=120}\n\na\n:::/block\n\nb\n:::/grid\n";
    expect(await codes(src)).toEqual([]);
    const html = (await compile(src)).slides[0]!.slots.find((s) => s.name === "body")!.html;
    expect(html.match(/class="box"[^>]*style="[^"]*width:96px/)).toBeTruthy();
    expect(html).toContain("width:120px");
  });
  it("leaves template variables and read attributes alone", async () => {
    expect(await codes("# T\n\n{{title}}\n\ntext {.lead}\n\n`{.x}`\n")).toEqual([]);
  });
  it("does not warn about the attributes of a text directive at the end of a paragraph", async () => {
    expect(await codes("# T\n\nsome :accent[text]{.x}\n\n:accent[only]{data-k=v}\n")).toEqual([]);
  });
});

describe("directive kinds (design §2.2)", () => {
  const kinds = async (src: string) => (await compile(src)).diagnostics.filter((x) => x.code === "directive-kind" || x.code === "unknown-directive" || x.code === "unknown-char-style");
  it("an engine directive or slot written as the wrong kind says how to write it", async () => {
    const ds = await kinds("# T\n\n::title[x]\n\n:::slide{layout=title}\nx\n:::/slide\n\n::box{x=10}\n\n::steps\n\nsee :box[y]{x=1}\n");
    expect(ds.map((d) => d.code)).toEqual(["directive-kind", "directive-kind", "directive-kind", "directive-kind", "directive-kind"]);
    const m = ds.map((d) => d.message);
    expect(m[0]).toContain('"::title" is not the slot "title"');
    expect(m[0]).toContain(":::title … :::/title");
    expect(m[1]).toContain('"::slide{…}"');
    expect(m[4]).toContain('":box" is not "box"');
  });
  it("a slot, notes or ::slide inside another container is a position mistake, not a kind mistake", async () => {
    const ds = (await compile("# T\n\n:::block\n:::left\nx\n:::/left\n\n:::notes\nn\n:::/notes\n\n::notes[m]\n\n::slide{layout=title}\n:::/block\n")).diagnostics;
    expect(ds.filter((d) => d.code.startsWith("directive-") || d.code === "slide-directive-position").map((d) => d.code)).toEqual([
      "directive-position",
      "directive-position",
      "directive-position",
      "slide-directive-position",
    ]);
    expect(ds.find((d) => d.code === "directive-position")!.message).toContain("only at the top level of a slide");
  });
  it("classes on a character style: another character style, or a plain class with a note", async () => {
    const d = await compile("# T\n\n:accent[a]{.mark} :accent[b]{.kpi}\n");
    const html = d.slides[0]!.slots.find((s) => s.name === "body")!.html;
    expect(html).toContain('class="cs-accent cs-mark"');
    expect(html).toContain('class="cs-accent kpi"');
    const notes = d.diagnostics.filter((x) => x.code === "unknown-char-style");
    expect(notes.map((x) => [x.severity, x.message])).toEqual([["info", 'theme has no char style "kpi" (class on ":accent[…]"); kept as class']]);
  });
  it("other unknown names keep their warnings", async () => {
    expect((await kinds("# T\n\n::nope\n\nsee :nostyle[y]\n")).map((d) => d.code)).toEqual(["unknown-directive", "unknown-char-style"]);
  });
});

describe("template variables outside text (design §4.1)", () => {
  const warns = async (src: string) => (await compile(src)).diagnostics.filter((x) => x.code === "template-attr" || x.code === "template-block").map((x) => `${x.code}: ${x.message}`);
  it("warns about {{…}} in attribute values and URLs, and block tags in the deck text", async () => {
    const ms = await warns(
      '---\ntitle: X\n---\n::slide{bg="{{img}}" section="S {{title}}"}\n\n# T\n\n:::block{style=\"{{s}}\"}\nx\n:::/block\n\ntext {data-k=\"{{title}}\"}\n\n[a]({{title}})\n\n{{#each outline.sections}}y{{/each}}\n',
    );
    expect(ms).toHaveLength(5);
    expect(ms[0]).toContain('bg="{{img}}"');
    expect(ms[0]).not.toContain('section="S');
    expect(ms.some((m) => m.includes('":::block" attributes'))).toBe(true);
    expect(ms.some((m) => m.includes("data-k"))).toBe(true);
    expect(ms.some((m) => m.includes("in URLs"))).toBe(true);
    expect(ms.some((m) => m.startsWith("template-block") && m.includes("{{#each outline.sections}}"))).toBe(true);
  });
  it("leaves code alone", async () => {
    expect(await warns("# T\n\n`{{title}}` and `{{#if x}}`\n\n```\n{{#each a}}\n```\n")).toEqual([]);
  });
});

describe("image paths", () => {
  it("warns when the path differs in case from the file (case-insensitive file systems)", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-case-"));
    mkdirSync(path.join(dir, "img"));
    writeFileSync(path.join(dir, "img", "Fig.png"), "");
    const deck = path.join(dir, "deck.md");
    const d = await compileDeck({ file: deck, source: "# T\n\n![](img/fig.png)\n", builtinThemes });
    const msgs = d.diagnostics.filter((x) => x.code === "image-missing").map((x) => x.message);
    if (!existsSync(path.join(dir, "img", "fig.png"))) {
      expect(msgs[0]).toContain("not found"); // case-sensitive file system
      return;
    }
    expect(msgs[0]).toContain("img/fig.png → img/Fig.png");
    expect(d.files).toContain(path.join(dir, "img", "Fig.png"));
    expect(d.slides[0]!.slots[1]!.html).toContain("img/Fig.png");
  });
});

describe("placed slots (theme)", () => {
  it("places a slot in px on the slide frame, outside the grid", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-slot-"));
    mkdirSync(path.join(dir, "themes", "band"), { recursive: true });
    writeFileSync(
      path.join(dir, "themes", "band", "theme.yaml"),
      "name: band\nlayouts:\n  content:\n    slots:\n      title: { frame: slide, x: 0, y: 0, h: 120 }\n      foot: { anchor: nowhere }\n",
    );
    const d = await compileDeck({ file: path.join(dir, "deck.md"), source: "---\ntheme: band\n---\n\n# T\n\nbody\n", builtinThemes });
    const title = /<div class="slot slot-title"[^>]*style="([^"]*)"/.exec(d.html)![1]!;
    expect(title).toContain("position:absolute");
    expect(title).toContain("left:calc(0px - var(--margin-left))");
    expect(title).toContain("top:calc(0px - var(--margin-top))");
    expect(title).toContain("width:calc(100% + var(--margin-left) + var(--margin-right))");
    expect(title).toContain("height:120px");
    expect(/<div class="slot slot-body"[^>]*style="grid-column:1 \/ 13;grid-row:2 \/ 7"/.test(d.html)).toBe(true);
    expect(d.diagnostics.map((x) => x.code)).toContain("theme-anchor");
  });
});

describe("master elements", () => {
  it("take a class and a page-number format", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-master-"));
    mkdirSync(path.join(dir, "themes", "m"), { recursive: true });
    writeFileSync(
      path.join(dir, "themes", "m", "theme.yaml"),
      'name: m\nmaster:\n  elements:\n    - { type: text, content: "{{title}}", class: "foot foot-1" }\n    - { type: page-number, content: "{{slide.number}} / {{slide.total}}" }\n',
    );
    const d = await compileDeck({ file: path.join(dir, "deck.md"), source: "---\ntheme: m\ntitle: Deck\n---\n\n# A\n\n---\n\n# B\n", builtinThemes });
    expect(d.html).toContain('class="master-el master-text foot foot-1"');
    expect(d.html).toContain(">2 / 2</div>");
  });
  it("take a size (w / h) and stay as a band when the text is empty", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-master-size-"));
    mkdirSync(path.join(dir, "themes", "m"), { recursive: true });
    writeFileSync(
      path.join(dir, "themes", "m", "theme.yaml"),
      'name: m\nmaster:\n  elements:\n    - { type: text, anchor: bottom-left, w: 640, h: 60, class: band, content: "{{section.title}}" }\n    - { type: text, content: "{{section.title}}", class: plain }\n',
    );
    const d = await compileDeck({ file: path.join(dir, "deck.md"), source: "---\ntheme: m\n---\n\n# A\n", builtinThemes });
    expect(d.diagnostics.filter((x) => x.code === "theme-schema")).toEqual([]);
    expect(d.html).toMatch(/class="master-el master-text master-sized band" style="[^"]*width:640px;height:60px;line-height:60px"><\/div>/);
    expect(d.html).not.toContain("plain"); // no size, no text: left out as before
  });
});

describe("installed fonts", () => {
  it("passes fonts: - { system } to the renderer instead of bundling them", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { renderPage } = await import("./page.js");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-sysfont-"));
    mkdirSync(path.join(dir, "themes", "s"), { recursive: true });
    writeFileSync(path.join(dir, "themes", "s", "theme.yaml"), 'name: s\nfonts:\n  - { system: "Hiragino Sans" }\ntokens:\n  font-sans: "\'Hiragino Sans\', sans-serif"\n');
    const d = await compileDeck({ file: path.join(dir, "deck.md"), source: "---\ntheme: s\n---\n\n# T\n", builtinThemes });
    expect(d.diagnostics.filter((x) => x.severity === "error")).toEqual([]);
    expect(d.systemFonts).toEqual(["Hiragino Sans"]);
    expect(d.css).not.toContain("@font-face");
    expect(renderPage(d, { rendererUrl: "/r.js" })).toContain('"systemFonts":["Hiragino Sans"]');
  });
  it("minimal has Latin italics in its Japanese family (unicode-range)", async () => {
    const d = await compileDeck({ file: path.join(root, "examples/x.md"), source: "# T\n", builtinThemes });
    expect(d.css).toMatch(/font-family: "Noto Sans JP Variable";[^}]*source-sans-3-latin-wght-italic[^}]*font-style: italic;\n  unicode-range: U\+0000-00FF,/);
  });
  it("rejects a malformed unicode-range", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-urange-"));
    mkdirSync(path.join(dir, "themes", "s"), { recursive: true });
    writeFileSync(path.join(dir, "themes", "s", "theme.yaml"), 'name: s\nfonts:\n  - { family: X, src: ./x.woff2, unicode-range: "0041; }" }\n');
    const d = await compileDeck({ file: path.join(dir, "deck.md"), source: "---\ntheme: s\n---\n\n# T\n", builtinThemes });
    expect(d.diagnostics.some((x) => x.code === "theme-schema")).toBe(true);
    expect(d.css).not.toContain("0041; }");
  });
});

describe("theme extends (design §3.3)", () => {
  const setup = async (themes: Record<string, string>, deck = "---\ntheme: mine\n---\n\n# T\n\nx {.lead}\n") => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-extends-"));
    for (const [rel, body] of Object.entries(themes)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), body);
    }
    return compileDeck({ file: path.join(dir, "deck.md"), source: deck, builtinThemes });
  };
  it("master images: src relative to theme.yaml, served as an asset; a missing file warns", async () => {
    const d = await setup({
      "themes/mine/theme.yaml": "name: mine\nextends: minimal\nmaster:\n  elements:\n    - { type: page-number, anchor: bottom-right, x: -48, y: -28 }\n    - { type: image, src: logo.svg, anchor: top-right, x: -48, y: 32, h: 60 }\n    - { type: image, src: nope.png }\n",
      "themes/mine/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
    });
    expect(d.html).toMatch(/<img class="master-el master-image" src="\/@asset\/[0-9a-f]+\/logo\.svg" alt="" style="[^"]*height:60px">/);
    expect(Object.values(d.assets).some((f) => f.endsWith("logo.svg"))).toBe(true);
    expect(d.diagnostics.map((x) => x.code)).toEqual(["master-image"]);
  });
  it("merges onto minimal by name: tokens, styles, layout slots, fonts, css", async () => {
    const d = await setup({
      "themes/mine/theme.yaml":
        "name: mine\nextends: minimal\ntokens:\n  color-accent: \"#e11d48\"\nparagraph-styles:\n  lead: { font-size: 2em }\n  note: { color: red }\nlayouts:\n  content:\n    slots:\n      title: { col: 1..12, row: 1, style: title, valign: bottom }\ncss: ./mine.css\n",
      "themes/mine/mine.css": ".mine-rule { color: blue; }\n",
    });
    expect(d.diagnostics.filter((x) => x.severity === "error")).toEqual([]);
    expect(d.css).toContain("--color-accent: #e11d48");
    expect(d.css).toContain("--color-muted: #6b7280"); // from minimal
    expect(d.css).toMatch(/\.ps-lead[^}]*font-size: 2em/);
    expect(d.css).not.toMatch(/\.ps-lead[^}]*font-weight: 500/); // replaced, not merged
    expect(d.css).toMatch(/\.cs-mark/); // minimal's char styles stay
    expect(d.css).toContain(".mine-rule");
    expect(d.css).toContain("minimal theme: rules that do not fit"); // minimal's extra.css first
    expect(d.css).toContain("Noto Sans JP Variable");
    const html = d.slides[0]!.slots[0]!;
    expect(d.html).toContain('data-valign="bottom"');
    expect(html.name).toBe("title");
    expect(d.vocabulary.paragraphStyles).toEqual(expect.arrayContaining(["note", "caption", "lead"]));
    // two-col from minimal is still there
    const d2 = await setup({ "themes/mine/theme.yaml": "name: mine\nextends: minimal\n" }, "---\ntheme: mine\n---\n\n::slide{layout=two-col}\n\n# T\n\na\n\n:::right\nb\n:::/right\n");
    expect(d2.slides[0]!.slots.map((s) => s.name)).toEqual(["title", "left", "right"]);
  });
  it("finds components of the base theme; this theme's win", async () => {
    const d = await setup(
      {
        "themes/base/theme.yaml": "name: base\nextends: minimal\n",
        "themes/base/components/hello.md": "Hello from base\n",
        "themes/base/components/both.md": "base version\n",
        "themes/mine/theme.yaml": "name: mine\nextends: base\n",
        "themes/mine/components/both.md": "mine version\n",
      },
      "---\ntheme: mine\n---\n\n# T\n\n::hello\n\n::both\n",
    );
    expect(d.slides[0]!.slots[1]!.html).toContain("Hello from base");
    expect(d.slides[0]!.slots[1]!.html).toContain("mine version");
  });
  it("reports a missing base and a cycle", async () => {
    const d = await setup({ "themes/mine/theme.yaml": "name: mine\nextends: nowhere\n" });
    expect(d.diagnostics.find((x) => x.code === "theme-extends")?.message).toContain("theme not found: nowhere");
    const c = await setup({ "themes/mine/theme.yaml": "name: mine\nextends: other\n", "themes/other/theme.yaml": "name: other\nextends: mine\n" });
    expect(c.diagnostics.find((x) => x.code === "theme-extends")?.message).toContain("cycle");
  });
});

describe("media layout and bleeding slots (design §3.3)", () => {
  const src = (side: string) => `::slide{layout=media side=${side}}\n\n# T\n\n- a\n\n:::media\n![](p.png)\n:::/media\n\n:::caption\nc\n:::/caption\n`;
  const slot = (html: string, name: string) => html.match(new RegExp(`<div class="slot slot-${name}"[^>]*>`))![0];
  it("minimal: the media slot bleeds on the three outer sides; title, body and caption take the other half", async () => {
    const d = await compile(src("right"));
    const media = slot(d.html, "media");
    expect(media).toContain("data-bleed");
    expect(media).toContain("grid-column:7 / 13;grid-row:1 / 7");
    expect(media).toMatch(/margin-top:[^;]*;margin-right:[^;]*;margin-bottom:/);
    expect(media).not.toContain("margin-left");
    for (const s of ["title", "body", "caption"]) expect(slot(d.html, s)).toContain("grid-column:1 / 7");
    const left = await compile(src("left"));
    expect(slot(left.html, "media")).toContain("grid-column:1 / 7");
    expect(slot(left.html, "media")).toContain("margin-left");
    expect(slot(left.html, "title")).toContain("grid-column:7 / 13");
  });
  it("uses left:right grid columns for both media sides", async () => {
    const left = await compile(src("left ratio=2:1"));
    expect(slot(left.html, "media")).toContain("grid-column:1 / 9");
    expect(slot(left.html, "body")).toContain("grid-column:9 / 13");
    const right = await compile(src("right ratio=1:2"));
    expect(slot(right.html, "media")).toContain("grid-column:5 / 13");
    expect(slot(right.html, "body")).toContain("grid-column:1 / 5");
    const bad = await compile(src("left ratio=0:1"));
    expect(slot(bad.html, "media")).toContain("grid-column:1 / 7");
    expect(bad.diagnostics.filter((x) => x.code === "layout-param")).toHaveLength(1);
  });
  it("side=full: every slot spans the slide; an invalid side warns once", async () => {
    const d = await compile(src("full ratio=2:1"));
    for (const s of ["media", "title", "body"]) expect(slot(d.html, s)).toContain("grid-column:1 / 13");
    const bad = await compile(src("top"));
    expect(bad.diagnostics.filter((x) => x.code === "layout-param")).toHaveLength(1);
  });
  it("without a theme layout, the engine default keeps the title across and the caption under the media", async () => {
    const d = await compileDeck({ file, source: src("right") });
    expect(slot(d.html, "media")).not.toContain("data-bleed");
    expect(slot(d.html, "title")).toContain("grid-column:1 / 13");
    expect(slot(d.html, "body")).toContain("grid-column:1 / 7");
    expect(slot(d.html, "caption")).toContain("grid-column:7 / 13");
  });
});

describe("upscale (language §5.9)", () => {
  it("marks a standalone figure with its caption and preserves plain figures", async () => {
    const d = await compile("# T\n\n![Caption](a.png){upscale align=center crop=5}\n\n![](b.png)\n\n![](c.png){upscale=false}\n");
    expect(d.html).toContain('<figure align="center" data-figure="" data-figure-upscale="">');
    expect(d.html).toContain('object-view-box:inset(5% 5% 5% 5%)');
    expect(d.html).toContain('<figcaption class="ps-caption">Caption</figcaption>');
    expect(d.html).toContain('<p data-figure=""><img src="/@deck/b.png"');
    expect(d.html).toContain('<p data-figure=""><img src="/@deck/c.png"');
    expect(d.diagnostics.filter((x) => x.code === "block-attrs")).toHaveLength(0);
  });

  it("reports upscale when the image is not a standalone figure in a regular slot", async () => {
    const d = await compile([
      "# T", "- ![](a.png){upscale}\n\n![](b.png){upscale w=100}", "---",
      "::slide{layout=media}", ":::media\n![](c.png){upscale}\n:::/media", "---",
      "![](d.png){wrap=right w=100}\n\n![](e.png){upscale}",
    ].join("\n\n"));
    expect(d.html).not.toContain("data-figure-upscale");
    expect(d.diagnostics.filter((x) => x.code === "block-attrs" && x.message.includes("upscale"))).toHaveLength(4);
  });
});

describe("crop (language §5.9)", () => {
  it("cuts the image with object-view-box, as a figure or in a box; 1 to 4 values as in CSS", async () => {
    const d = await compile("# T\n\n![A](a.png){crop=0,50,50,0}\n\n![](b.png){crop=10% w=400}\n\n![](c.png){crop=5,10}\n");
    expect(d.html).toContain('<figure data-figure=""><img src="/@deck/a.png" alt="A" style="object-view-box:inset(0% 50% 50% 0%)">');
    expect(d.html).toMatch(/<div class="box" data-media=""[^>]*><div class="box-inner"><p data-figure=""><img src="\/@deck\/b.png" alt="" style="object-view-box:inset\(10% 10% 10% 10%\)">/);
    expect(d.html).toContain("inset(5% 10% 5% 10%)");
    expect(d.diagnostics.filter((x) => x.code === "block-attrs")).toEqual([]);
  });
  it("warns on an invalid crop and on crop outside a single image", async () => {
    const d = await compile("# T\n\n![](a.png){crop=60,0,50}\n\nText {crop=10}\n\n![](a.png){crop=1,2,3,4,5}\n");
    expect(d.diagnostics.filter((x) => x.code === "block-attrs")).toHaveLength(3);
    expect(d.html).not.toContain("object-view-box");
    expect(d.html).not.toContain('crop="');
  });
});

describe("footnotes (design §2.5)", () => {
  it("numbers deck-wide by first reference; each slide lists its notes in a reserving box at the bottom", async () => {
    const d = await compile("# A\n\nx[^b] y[^a][^b]\n\n[^a]: Note *A*.\n[^b]: Note B.\n\n---\n\n# B\n\nz[^a]\n\n:::notes\nn[^b]\n:::/notes\n");
    const [s1, s2] = d.html.split('data-index="1"');
    expect(s1).toContain('x<sup class="footnote-ref">1</sup> y<sup class="footnote-ref">2</sup><sup class="footnote-ref">,1</sup>');
    expect(s1).toMatch(/class="box box-placed slide-footnotes"[^>]*data-reserve="bottom"/);
    expect(s1).toMatch(/<li value="1">[\s\S]*Note B\.[\s\S]*<li value="2">[\s\S]*Note <em>A<\/em>/);
    expect(s2).toContain('z<sup class="footnote-ref">2</sup>');
    expect(s2).toContain('<li value="2">');
    expect(s2).not.toContain('<li value="1">');
    expect(d.html).not.toContain("data-footnotes");
    expect(d.diagnostics).toEqual([]);
  });
  it("warns on undefined, duplicate and unused footnotes", async () => {
    const d = await compile("# A\n\nx[^nope] y[^a]\n\n[^a]: one\n[^a]: two\n[^c]: unused\n");
    expect(d.diagnostics.map((x) => x.code).sort()).toEqual(["duplicate-footnote", "undefined-footnote", "unused-definition"]);
  });
});

describe("attribute blocks inside a paragraph", () => {
  it("warns when a line inside a paragraph ends with an attribute block", async () => {
    const d = await compile("# T\n\n3.2× {.lead}\nfaster {.caption}\n\nSet {x} here\nand {y=1 more\n");
    expect(d.diagnostics.map((x) => x.code)).toEqual(["block-attrs"]);
    expect(d.diagnostics[0]!.message).toContain('"{.lead}" was not read');
  });
});

describe("appendix (design §2.2)", () => {
  it("labels appendix slides A1, A2 and leaves them out of the total", async () => {
    const src = "# a\n\n---\n\n# b\n\n---\n\n::slide{appendix section=Appendix}\n\n# c\n\n---\n\n::slide{hidden}\n\n# h\n\n---\n\n# d {{slide.number}} {{slide.label}} {{slide.total}}\n";
    const d = await compile(src);
    const pages = [...d.html.matchAll(/master-page-number[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(pages).toEqual(["1", "2", "A1", "A2"]);
    expect(d.html).toContain("<h1>d 4 A2 2</h1>");
    expect(d.diagnostics).toEqual([]);
  });
  it("takes the prefix from the value; a second appendix warns", async () => {
    const d = await compile("# a\n\n---\n\n::slide{appendix=S}\n\n# b\n\n---\n\n::slide{appendix}\n\n# c\n");
    const pages = [...d.html.matchAll(/master-page-number[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(pages).toEqual(["1", "S1", "S2"]);
    expect(d.diagnostics.map((x) => x.code)).toEqual(["appendix-again"]);
  });
});

describe("footer text (minimal master)", () => {
  it("shows frontmatter footer on every slide, else the section title", async () => {
    const texts = (html: string) => [...html.matchAll(/master-text[^>]*>([^<]*)</g)].map((m) => m[1]);
    const a = await compile("---\nfooter: JSAP 2026 · 3B-04\n---\n\n::slide{section=Intro}\n\n# a\n");
    expect(texts(a.html)).toEqual(["JSAP 2026 · 3B-04"]);
    const b = await compile("::slide{section=Intro}\n\n# a\n");
    expect(texts(b.html)).toEqual(["Intro"]);
    expect([...a.diagnostics, ...b.diagnostics]).toEqual([]);
  });
});

describe("tables", () => {
  it("keeps GFM column alignment (the engine's text-align: left skips cells with align)", async () => {
    const d = await compile("# T\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n");
    expect(d.html).toContain('<td align="right">2</td>');
    expect(d.css).toContain("th:not([align]), td:not([align]) { text-align: left; }");
  });
});

describe("section ancestors (design §4.1)", () => {
  it("gives the chapter and the enclosing sections of the current one", async () => {
    const d = await compile("::slide{section=Ch1}\n\n# a\n\n---\n\n::slide{section=Sec11 level=2}\n\n# b {{section.chapter.title}} / {{section.title}}\n\n---\n\n::slide{section=Sub level=3}\n\n# c {{section.chapter.title}}\n\n---\n\n# d {{section.chapter.title}}\n");
    expect(d.html).toContain("<h1>b Ch1 / Sec11</h1>");
    expect(d.html).toContain("<h1>c Ch1</h1>");
    expect(d.html).toContain("<h1>d Ch1</h1>");
    const a = await compile("::slide{section=Only}\n\n# a {{section.chapter.title}}\n");
    expect(a.html).toContain("<h1>a Only</h1>");
  });
  it("lists the enclosing sections for components ({{#each section.ancestors}})", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(path.join(tmpdir(), "slider-anc-"));
    mkdirSync(path.join(dir, "components"));
    writeFileSync(path.join(dir, "components", "crumbs.md"), "{{#each section.ancestors}}{{title}} > {{/each}}{{section.title}}\n");
    const d = await compileDeck({ file: path.join(dir, "deck.md"), builtinThemes, source: "::slide{section=Ch1}\n\n# a\n\n---\n\n::slide{section=Sec level=2}\n\n# b\n\n---\n\n::slide{section=Sub level=3}\n\n# c\n\n::crumbs\n" });
    expect(d.html).toContain("<p>Ch1 > Sec > Sub</p>");
  });
});
