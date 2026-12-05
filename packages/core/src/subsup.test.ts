import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };
const file = path.join(root, "examples/test.md");
const body = async (md: string) => (await compileDeck({ file, source: `# T\n\n${md}\n`, builtinThemes })).slides[0]!.slots[1]!.html;

describe("subscript and superscript", () => {
  it("reads ~x~ and ^x^", async () => {
    expect(await body("H~2~O and 10^-3^ S/cm, Li~2~MnO~3~")).toBe("<p>H<sub>2</sub>O and 10<sup>-3</sup> S/cm, Li<sub>2</sub>MnO<sub>3</sub></p>");
  });
  it("keeps ~~x~~ as strikethrough", async () => {
    expect(await body("~~gone~~ and ~~a ~b~ c~~")).toBe("<p><del>gone</del> and <del>a <sub>b</sub> c</del></p>");
  });
  it("leaves lone markers, spaced content and code alone", async () => {
    expect(await body("~10 min, x^2, a ~b c~ d, `H~2~O`, ^^x^^")).toBe("<p>~10 min, x^2, a ~b c~ d, <code>H~2~O</code>, ^^x^^</p>");
  });
  it("reads escapes inside and outside", async () => {
    expect(await body("P~a\\ b~ and 2\\^10^ and x^a\\^b^")).toBe("<p>P<sub>a b</sub> and 2^10^ and x<sup>a^b</sup></p>");
  });
  it("does not touch footnote references", async () => {
    const html = await body("text[^1]\n\n[^1]: note");
    expect(html).not.toContain("<sup>1]");
  });
  it("works inside char styles and headings", async () => {
    const d = await compileDeck({ file, source: "# CO~2~ levels\n\n:accent[H~2~O]\n", builtinThemes });
    expect(d.slides[0]!.slots[0]!.html).toContain("CO<sub>2</sub>");
    expect(d.slides[0]!.slots[1]!.html).toContain("H<sub>2</sub>O");
  });
});
