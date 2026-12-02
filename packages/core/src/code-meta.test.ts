import { describe, expect, it } from "vitest";
import { codeLang, codeMeta, highlightLines, isHighlight } from "./code-meta.js";

describe("code block attributes (design §2.9)", () => {
  it("reads a leading highlight and key=value attributes", () => {
    expect(codeMeta({ lang: "ts", meta: "{2-3|5 at=3 lines=true start=12}" })).toEqual({
      highlight: ["2-3", "5"],
      attrs: { at: "3", lines: "true", start: "12" },
      classes: [],
      id: undefined,
    });
    expect(codeMeta({ lang: "ts", meta: "{lines=true .wide}" })).toMatchObject({ highlight: undefined, attrs: { lines: "true" }, classes: ["wide"] });
  });
  it("reads a block written without a language", () => {
    const node = { lang: "{2,4-5}", meta: null };
    expect(codeMeta(node)?.highlight).toEqual(["2,4-5"]);
    expect(codeLang(node)).toBe("");
    expect(codeLang({ lang: "py" })).toBe("py");
  });
  it("ignores info strings that are not one attribute block", () => {
    expect(codeMeta({ lang: "ts", meta: null })).toBeUndefined();
    expect(codeMeta({ lang: "ts", meta: "title=a.ts" })).toBeUndefined();
  });
  it("validates highlights", () => {
    expect(isHighlight(["2-3", "5", "all"])).toBe(true);
    expect(isHighlight(["none"])).toBe(true);
    expect(isHighlight(["2-"])).toBe(false);
    expect(isHighlight(["a"])).toBe(false);
  });
  it("expands segments to lines", () => {
    const bad: number[] = [];
    expect([...highlightLines("1,3-4,9", 5, (n) => bad.push(n))]).toEqual([1, 3, 4]);
    expect(bad).toEqual([9]);
    expect([...highlightLines("all", 3)]).toEqual([1, 2, 3]);
    expect([...highlightLines("none", 3)]).toEqual([]);
    expect([...highlightLines("4-2", 5)]).toEqual([2, 3, 4]);
  });
});
