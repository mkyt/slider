import os from "node:os";
import path from "node:path";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import { baseCompileOptions } from "./server.js";
import { styleguideMarkdown } from "./styleguide.js";
import { checkGlyphs, doctorDeck, fitFindings } from "./doctor.js";

const root = path.resolve(import.meta.dirname, "../../..");
let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("styleguide", () => {
  it("generates a deck that covers every layout and compiles cleanly", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "slider-sg-"));
    const file = path.join(dir, "styleguide.md");
    const { markdown } = styleguideMarkdown({ theme: "minimal", outFile: file });
    writeFileSync(file, markdown);
    const deck = await compileDeck({ ...baseCompileOptions(), file });
    expect(deck.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    expect(new Set(deck.slides.map((s) => s.layout))).toEqual(
      new Set(["title", "section", "content", "two-col", "compare", "media", "statement", "agenda", "blank"]),
    );
    for (const t of ["process", "cards", "matrix", "cycle", "hierarchy"]) expect(deck.html).toContain(`dg-${t}`);
    expect(deck.html).toContain('class="mermaid"');
  });
  it("refers to a local theme by a relative path", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "slider-sg-"));
    mkdirSync(path.join(dir, "mytheme"));
    writeFileSync(path.join(dir, "mytheme/theme.yaml"), "name: mine\n");
    const { markdown } = styleguideMarkdown({ theme: path.join(dir, "mytheme"), outFile: path.join(dir, "out/sg.md") });
    expect(markdown).toMatch(/^---\ntheme: \.\.\/mytheme\n/);
  });
});

describe("doctor", () => {
  it("static checks: unused components / images, remote images, references", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "slider-doctor-"));
    mkdirSync(path.join(dir, "components"));
    mkdirSync(path.join(dir, "img"));
    copyFileSync(path.join(root, "examples/assets/pipeline.svg"), path.join(dir, "img/a.svg"));
    copyFileSync(path.join(root, "examples/assets/pipeline.svg"), path.join(dir, "img/b.svg"));
    writeFileSync(path.join(dir, "components/used.md"), "used\n");
    writeFileSync(path.join(dir, "components/spare.md"), "spare\n");
    writeFileSync(path.join(dir, "deck.md"), "# T\n\n::used\n\n![](img/a.svg)\n\n![](https://example.com/x.png)\n\n[x][nope]\n");
    const res = await doctorDeck({ file: path.join(dir, "deck.md"), render: false });
    const codes = res.findings.map((f) => `${f.code}:${f.message}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^undefined-reference:/),
        expect.stringMatching(/^remote-image:.*example\.com/),
        'unused-component:component "spare" is never used',
        "unused-file:img/b.svg is not used by the deck",
      ]),
    );
    expect(codes.some((c) => c.includes('"used"') || c.includes("a.svg"))).toBe(false);
    expect(res.ok).toBe(true);
  });
  it("glyph check reads the cmap of the deck's font files (a bundled fallback counts)", async () => {
    const deck = await compileDeck({ ...baseCompileOptions(), file: path.join(root, "examples/test.md"), source: "# T\n\n$x$\n" });
    const r = checkGlyphs(deck, [
      { families: ["Noto Sans JP Variable"], chars: [["日", 0], ["😀", 1], ["A", 0]] },
      { families: ["JetBrains Mono Variable", "Noto Sans JP Variable"], chars: [["日", 2], ["x", 2]] },
      { families: ["KaTeX_Main"], chars: [["x", 3], ["語", 3]] },
    ]);
    expect(r).toEqual([
      { family: "Noto Sans JP Variable", chars: ["😀"], slide: 1 },
      { family: "KaTeX_Main", chars: ["語"], slide: 3 },
    ]);
  });
  it("--fit-below lists shrunk slots and boxes in slide order, with title and source", async () => {
    const deck = await compileDeck({ ...baseCompileOptions(), file: path.join(root, "examples/test.md"), source: "# A\n\nx\n\n---\n\n# B\n\ny\n" });
    const r = fitFindings(
      deck,
      [
        { slide: 1, slot: "body", scale: 0.85, overflow: false },
        { slide: 0, slot: "body", scale: 0.95, overflow: false },
        { slide: 0, slot: "box-0", scale: 0.8, overflow: false, group: "g" },
        { slide: 1, slot: "title", scale: 0.5, overflow: true }, // already an overflow warning
        { slide: 1, slot: "left", scale: 1, overflow: false },
      ],
      { 0: "A", 1: "  B\n" },
      0.9,
    );
    expect(r.map((f) => [f.slide, f.message, f.source?.line])).toEqual([
      [0, 'box 1 shrunk to 80% (fit-group "g") — "A"', 1],
      [1, 'slot "body" shrunk to 85% — "B"', 7],
    ]);
    expect(r.every((f) => f.code === "fit-shrunk" && f.severity === "info")).toBe(true);
  });
});
