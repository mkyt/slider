import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { diffText, parseSrc, slideAt } from "./source.js";
import { directiveCategory, helpAt, layoutAt, openContainers, sliderCompletions } from "./complete.js";
import type { Vocabulary } from "./protocol.js";
import { diffAttrs, findBoxAttrs, fmtCells, fmtLen, nearestTrack, parseAnchor, parseCells, placeFromRect, rectFromPlace, snapAxis, tracksOf, updateAttrBlock } from "./boxedit.js";

describe("source mapping", () => {
  it("parses data-src (paths may contain colons)", () => {
    expect(parseSrc("deck.md:12")).toEqual({ rel: "deck.md", line: 12 });
    expect(parseSrc("a:b/c.md:3")).toEqual({ rel: "a:b/c.md", line: 3 });
    expect(parseSrc("nope")).toBeUndefined();
  });
  it("finds the slide of a line: nearest anchor above, last on ties, per file", () => {
    const a = (rel: string, line: number, slide: number) => ({ src: { rel, line }, slide });
    const anchors = [a("d.md", 16, 0), a("d.md", 18, 0), a("d.md", 1, 1) /* inserted agenda */, a("d.md", 24, 2), a("p.md", 1, 3), a("d.md", 30, 4)];
    expect(slideAt(anchors, "d.md", 20)).toBe(0);
    expect(slideAt(anchors, "d.md", 24)).toBe(2);
    expect(slideAt(anchors, "d.md", 99)).toBe(4);
    expect(slideAt(anchors, "d.md", 10)).toBe(1);
    expect(slideAt(anchors, "p.md", 5)).toBe(3);
    expect(slideAt(anchors, "x.md", 5)).toBeUndefined();
  });
  it("diffText makes one minimal replacement", () => {
    expect(diffText("abc", "abc")).toBeUndefined();
    expect(diffText("hello world", "hello brave world")).toEqual({ from: 6, to: 6, insert: "brave " });
    expect(diffText("aXa", "aa")).toEqual({ from: 1, to: 2, insert: "" });
  });
});

const vocabulary: Vocabulary = {
  layouts: { content: { slots: ["title", "body"], params: [], themed: true }, "two-col": { slots: ["title", "left", "right"], params: ["ratio"], themed: false } },
  directives: [{ name: "diagram", kind: "container", plugin: "diagram", attributes: { type: ["process", "cycle"], dir: ["row", "column"] } }],
  components: [{ name: "quote", origin: "deck", params: ["by"], used: true }],
  charStyles: ["accent", "mark"],
  paragraphStyles: ["lead", "small"],
  boxStyles: ["card", "callout"],
  stepStyles: ["dim"],
  slideStyles: ["inverse"],
  tokens: ["color-accent"],
  tokenValues: { "color-accent": "#2563eb" },
  styleRules: { char: {}, paragraph: {}, box: {}, step: {}, slide: {} },
};

function complete(doc: string, explicit = false) {
  const pos = doc.indexOf("|");
  const state = EditorState.create({ doc: doc.replace("|", "") });
  const r = sliderCompletions(() => ({ vocabulary, markdownFiles: ["parts/a.md"] }))(new CompletionContext(state, pos, explicit));
  return r ? r.options.map((o) => o.label) : null;
}

describe("directive categories (editor colors)", () => {
  const cat = (name: string, kind: "leaf" | "container" | "text") => directiveCategory({ vocabulary }, name, kind);
  it("follows the compiler's resolution order and kinds", () => {
    expect([cat("slide", "leaf"), cat("notes", "container"), cat("box", "container"), cat("left", "container")]).toEqual(["structure", "structure", "engine", "slot"]);
    expect([cat("quote", "text"), cat("diagram", "container"), cat("accent", "text")]).toEqual(["component", "plugin", "char-style"]);
    // the wrong kind is not that directive
    expect([cat("slide", "container"), cat("title", "leaf"), cat("box", "leaf"), cat("diagram", "leaf"), cat("nope", "container"), cat("nope", "text")]).toEqual(Array(6).fill("unknown"));
    expect(directiveCategory({}, "slide", "leaf")).toBeUndefined(); // no build yet
  });
});

describe("completion", () => {
  it("closing fences: open containers, innermost first", () => {
    expect(complete(":::steps\n:::step\nA\n:::/|")).toEqual(["step", "steps"]);
    expect(complete(":::steps\n:::step\nA\n:::/step\n:::/|")).toEqual(["steps"]);
    expect(complete(":::left\nA\n:::\n:::/|")).toBeNull();
  });
  it("open containers skip fenced code and pair bare and named closes", () => {
    const open = (doc: string) => openContainers(EditorState.create({ doc }), doc.length);
    expect(open("---\ntheme: x\n---\n:::step\n```\n:::box\n:::\n```\n:::box\n:::\n")).toEqual(["step"]);
    expect(open(":::a\n:::b\n:::c\n:::/b\n")).toEqual(["a"]);
  });
  it("container names on an empty line also insert the closing line", () => {
    const pos = 3;
    const state = EditorState.create({ doc: ":::" });
    const r = sliderCompletions(() => ({ vocabulary }))(new CompletionContext(state, pos, false));
    expect(typeof r!.options.find((o) => o.label === "steps")!.apply).toBe("function");
    const s2 = EditorState.create({ doc: ":::{x=1}" });
    const r2 = sliderCompletions(() => ({ vocabulary }))(new CompletionContext(s2, 3, false));
    expect(r2!.options.find((o) => o.label === "steps")!.apply).toBeUndefined();
  });
  it("directive names by colon count; slots follow the slide's layout", () => {
    expect(complete("::sl|")).toEqual(expect.arrayContaining(["slide", "include", "notes", "quote"]));
    expect(complete("::sl|")).not.toContain("diagram");
    expect(complete(":::|")).toEqual(expect.arrayContaining(["diagram", "steps", "title", "body", "quote"]));
    expect(complete("::slide{layout=two-col}\n\n:::|")).toEqual(expect.arrayContaining(["left", "right"]));
    expect(complete("::slide{layout=two-col}\n\n---\n\n:::|")).not.toContain("left");
  });
  it("attribute names and values", () => {
    expect(complete("::slide{|")).toEqual(expect.arrayContaining(["layout", "hidden", "color-accent"]));
    expect(complete("::slide{layout=|")).toEqual(["content", "two-col"]);
    expect(complete("::slide{layout=two-col |")).toContain("ratio");
    expect(complete("::slide{layout=two-col |")).not.toContain("layout");
    expect(complete(':::diagram{type="cy|')).toEqual(["process", "cycle"]);
    expect(complete("::include{src=|")).toEqual(["parts/a.md"]);
    expect(complete("::quote{|")).toEqual(["by"]);
  });
  it("paragraph and char styles; nothing in the frontmatter or after a bare colon", () => {
    expect(complete("text {.|")).toEqual(["lead", "small"]);
    expect(complete("text :ac|")).toEqual(["accent", "mark", "quote"]);
    expect(complete("Note:|")).toBeNull();
    expect(complete("---\ntheme: x\n::sl|\n---\n")).toBeNull();
  });
  it("box attributes: names with docs, values, conflicts", () => {
    expect(complete(":::box{|")).toEqual(expect.arrayContaining(["x", "y", "w", "h", "anchor", "frame", "col", "row", "reserve", "wrap", "style", "fit"]));
    expect(complete(":::box{|")).not.toContain("shape"); // only with wrap
    expect(complete(":::box{anchor=|")).toEqual(expect.arrayContaining(["top-left", "bottom-right", "center"]));
    expect(complete(":::box{style=|")).toEqual(["card", "callout"]);
    expect(complete("::slide{layout=two-col}\n\n:::box{frame=slot:|")).toEqual(["content", "slide", "slot:title", "slot:left", "slot:right"]);
    const wrap = complete(":::box{wrap=right |")!;
    expect(wrap).toEqual(expect.arrayContaining(["shape", "target", "gap", "y"]));
    expect(wrap).not.toContain("x");
    expect(wrap).not.toContain("reserve");
    expect(complete(":::box{col=8..12 |")).not.toContain("frame");
    expect(complete(":::block{|")).toEqual(["w", "h", "fit", "align", "style", "id", "class"]);
    expect(complete(":::steps{style=|")).toEqual(["dim"]);
    expect(complete(":::cols{|")).toEqual(expect.arrayContaining(["ratio", "gap", "valign", "align", "steps"]));
    const pos = 7;
    const r = sliderCompletions(() => ({ vocabulary }))(new CompletionContext(EditorState.create({ doc: ":::box{" }), pos, false))!;
    const x = r.options.find((o) => o.label === "x")!;
    expect(x.detail).toBe("px | %");
    expect(typeof x.info).toBe("function");
  });
  it("image shorthand takes box attributes; {. stays a paragraph style", () => {
    expect(complete("![](a.png){x=10 |")).toEqual(expect.arrayContaining(["y", "w", "reserve"]));
    expect(complete("![](a.png){x=10 |")).not.toContain("x");
    expect(complete("![](a.png){reserve=|")).toEqual(["left", "right", "top", "bottom"]);
    expect(complete("![](a.png) {.|")).toEqual(["lead", "small"]);
  });
  it("hover help for directive names, attribute names and values", () => {
    const help = (doc: string) => {
      const pos = doc.indexOf("|");
      return helpAt(EditorState.create({ doc: doc.replace("|", "") }), pos, { vocabulary });
    };
    expect(help(":::b|ox{x=1}")).toMatchObject({ title: ":::box", detail: "placed box" });
    expect(help(":::box{x=1 anc|hor=center}")).toMatchObject({ title: "anchor" });
    expect(help(":::box{fit=sh|rink h=200}")).toMatchObject({ title: "fit=shrink" });
    expect(help("![](a.png){w=640 res|erve=right}")).toMatchObject({ title: "reserve" });
    expect(help("![](a.png){frame=slot:body w|=6}")).toMatchObject({ title: "w" });
    expect(help("::slide{la|yout=content}")).toMatchObject({ title: "layout" });
    expect(help("plain te|xt")).toBeUndefined();
    expect(help(":::diagram{ty|pe=cycle}")).toBeUndefined(); // plugin attributes have no docs
  });
  it("layoutAt stops at the slide break", () => {
    const state = EditorState.create({ doc: "::slide{layout=two-col}\n\nx\n\n---\n\ny" });
    expect(layoutAt(state, 3)).toBe("two-col");
    expect(layoutAt(state, state.doc.length)).toBe("content");
  });
});

describe("box editing", () => {
  const deck = ["# Slide", "", ":::box{x=1120 y=360 w=640 .note #fig}", "![](a.png)", ":::", "", "![Fig](b.png){x=10 y=20 reserve=right}", "", "::::box[cap]{x=\"10%\" style=card}", "::::"].join("\n");
  it("finds the attribute block of a directive or the image shorthand", () => {
    const d = findBoxAttrs(deck, 3)!;
    expect(d.kind).toBe("directive");
    expect(deck.slice(d.from, d.to)).toBe("{x=1120 y=360 w=640 .note #fig}");
    expect(d.attrs).toEqual({ x: "1120", y: "360", w: "640" });
    const i = findBoxAttrs(deck, 7)!;
    expect(i.kind).toBe("image");
    expect(deck.slice(i.from, i.to)).toBe("{x=10 y=20 reserve=right}");
    expect(findBoxAttrs(deck, 9)!.attrs).toEqual({ x: "10%", style: "card" });
    expect(findBoxAttrs(deck, 1)).toBeUndefined();
    expect(findBoxAttrs(deck, 4)).toBeUndefined(); // no attribute block on the image line
  });
  it("rewrites attributes in place, appends new ones, keeps other tokens", () => {
    expect(updateAttrBlock("{x=1120 y=360 w=640 .note #fig}", { x: "1000", h: "200", w: null })).toBe("{x=1000 y=360 .note #fig h=200}");
    expect(updateAttrBlock('{label="a b" x=1}', { label: "c d" })).toBe('{label="c d" x=1}');
    expect(diffAttrs({ x: "8", w: "640" }, { x: "8", y: "0", w: "648" }, { x: "0", y: "0" })).toEqual({ w: "648" });
  });
  it("converts between a rect and x / y for an anchor", () => {
    const frame = { width: 1000, height: 500 };
    const r = { left: 600, top: 300, width: 200, height: 100 };
    for (const a of ["top-left", "bottom-right", "center", "top", "right"]) {
      const anchor = parseAnchor(a);
      const p = placeFromRect(r, frame, anchor);
      expect(rectFromPlace(p.x, p.y, r, frame, anchor)).toEqual({ left: 600, top: 300 });
    }
    expect(placeFromRect(r, frame, parseAnchor("bottom-right"))).toEqual({ x: -200, y: -100 });
    expect(parseAnchor("bottom-center")).toEqual(parseAnchor("bottom"));
    expect(parseAnchor("middle")).toEqual(["top", "left"]);
    expect(placeFromRect(r, frame, parseAnchor("center"))).toEqual({ x: 200, y: 100 });
  });
  it("rounds to 8px (or 0.5%), exact when snapped", () => {
    expect(fmtLen(1123, "px", 0)).toBe("1120");
    expect(fmtLen(1123.4, "px", 0, true)).toBe("1123");
    expect(fmtLen(-37, "px", 0)).toBe("-40");
    expect(fmtLen(333, "%", 1000)).toBe("33.5%");
    expect(fmtLen(333, "%", 1000, true)).toBe("33.3%");
  });
  it("snaps to the closest guide within the threshold", () => {
    expect(snapAxis([100, 150, 200], [205, 400], 6)).toEqual({ delta: 5, at: 205 });
    expect(snapAxis([100], [110], 6)).toBeUndefined();
  });
  it("finds grid cells", () => {
    const t = tracksOf(0, [100, 100, 100], 20);
    expect(t[1]).toEqual({ start: 120, end: 220 });
    expect(nearestTrack(t, 130, "start")).toBe(2);
    expect(nearestTrack(t, 330, "end", 2)).toBe(3);
    expect(parseCells("2..9", 6)).toEqual([2, 6]);
    expect(fmtCells(3, 3, false)).toBe("3");
    expect(fmtCells(3, 4, false)).toBe("3..4");
  });
});
