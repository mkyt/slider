import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { diffText, parseSrc, slideAt } from "./source.js";
import { layoutAt, sliderCompletions } from "./complete.js";
import type { Vocabulary } from "./protocol.js";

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
  layouts: { content: { slots: ["title", "body"], params: [] }, "two-col": { slots: ["title", "left", "right"], params: ["ratio"] } },
  directives: [{ name: "diagram", kind: "container", plugin: "diagram", attributes: { type: ["process", "cycle"], dir: ["row", "column"] } }],
  components: [{ name: "quote", origin: "deck", params: ["by"], used: true }],
  charStyles: ["accent", "mark"],
  paragraphStyles: ["lead", "small"],
  tokens: ["color-accent"],
};

function complete(doc: string, explicit = false) {
  const pos = doc.indexOf("|");
  const state = EditorState.create({ doc: doc.replace("|", "") });
  const r = sliderCompletions(() => ({ vocabulary, markdownFiles: ["parts/a.md"] }))(new CompletionContext(state, pos, explicit));
  return r ? r.options.map((o) => o.label) : null;
}

describe("completion", () => {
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
  it("layoutAt stops at the slide break", () => {
    const state = EditorState.create({ doc: "::slide{layout=two-col}\n\nx\n\n---\n\ny" });
    expect(layoutAt(state, 3)).toBe("two-col");
    expect(layoutAt(state, state.doc.length)).toBe("content");
  });
});
