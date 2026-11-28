import { describe, expect, it } from "vitest";
import { notesToText } from "./notes-text.js";

describe("notesToText", () => {
  it("paragraphs, nested lists and inline markup", () => {
    const html = "<p>Say: <strong>slowly</strong>\nmore</p>\n<ul>\n<li>First\n<ul><li>Nested</li></ul></li>\n<li>Second</li>\n</ul>";
    expect(notesToText(html)).toBe("Say: slowly more\n• First\n  • Nested\n• Second");
  });
  it("math shows its TeX source", () => {
    const html =
      '<p>Formula <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html">x2</span></span> here</p>';
    expect(notesToText(html)).toBe("Formula $x^2$ here");
  });
});
