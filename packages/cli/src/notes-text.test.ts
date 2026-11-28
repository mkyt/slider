import { describe, expect, it } from "vitest";
import { notesToText } from "./notes-text.js";

describe("notesToText", () => {
  it("paragraphs, nested lists and inline markup", () => {
    const html = "<p>話すこと: <strong>ゆっくり</strong>\n続き</p>\n<ul>\n<li>一つ目\n<ul><li>入れ子</li></ul></li>\n<li>二つ目</li>\n</ul>";
    expect(notesToText(html)).toBe("話すこと: ゆっくり 続き\n• 一つ目\n  • 入れ子\n• 二つ目");
  });
  it("math shows its TeX source", () => {
    const html =
      '<p>式 <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html">x2</span></span> です</p>';
    expect(notesToText(html)).toBe("式 $x^2$ です");
  });
});
