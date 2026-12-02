import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "./compile.js";

const root = path.resolve(import.meta.dirname, "../../..");
const builtinThemes = { minimal: path.join(root, "themes/minimal") };
const file = path.join(root, "examples/test.md");
const compile = (source: string) => compileDeck({ file, source, builtinThemes });
const body = (d: Awaited<ReturnType<typeof compile>>, i = 0) => d.slides[i]!.slots.find((s) => s.name === "body")!.html;

describe("steps (design §2.6)", () => {
  it(":::steps numbers top-level list items and wraps other blocks; the container is unwrapped", async () => {
    const d = await compile("# T\n\n:::steps\n- a {.lead}\n- b\n  - nested\n\npara\n:::\n");
    const html = body(d);
    expect(html).toContain('<li class="ps-lead" data-step="1">a</li>');
    expect(html).toMatch(/<li data-step="2">b/);
    expect(html).toContain("<li>nested</li>");
    expect(html).toContain('<div class="step" data-step="3"><p>para</p></div>');
    expect(html).not.toContain("d-steps");
    expect(d.slides[0]!.steps).toBe(3);
    expect(d.html).toContain('data-steps="3"');
    expect(d.diagnostics).toEqual([]);
  });
  it(":::step continues after the largest step; at= sets it explicitly", async () => {
    const d = await compile("# T\n\n:::steps{at=2}\n- a\n:::\n\n:::step\nnext\n:::\n\n:::step{at=1 .x}\nfirst\n:::\n");
    const html = body(d);
    expect(html).toContain('<li data-step="2">a</li>');
    expect(html).toContain('<div class="step" data-step="3"><p>next</p></div>');
    expect(html).toContain('<div class="step x" data-step="1"><p>first</p></div>');
    expect(d.slides[0]!.steps).toBe(3);
  });
  it("numbering is per slide and spans slots; block attrs count too", async () => {
    const src = "::slide{layout=two-col}\n\n# T\n\n:::step\nL\n:::\n\n:::right\n:::step\nR\n:::\n:::\n\n---\n\n# U\n\nshown later {data-step=2}\n";
    const d = await compile(src);
    expect(d.slides[0]!.slots.find((s) => s.name === "right")!.html).toContain('data-step="2"');
    expect(d.slides[0]!.steps).toBe(2);
    expect(d.slides[1]!.steps).toBe(2);
  });
  it("slides without steps have 0; notes are not numbered; bad at= warns", async () => {
    const d = await compile("# T\n\n:::notes\n:::steps\n- n\n:::\n:::\n\n---\n\n# U\n\n:::step{at=0}\nx\n:::\n");
    expect(d.slides[0]!.steps).toBe(0);
    expect(d.slides[0]!.notes).toContain("<li>n</li>");
    expect(d.html).not.toContain('data-steps="0"');
    expect(d.slides[1]!.steps).toBe(1);
    expect(d.diagnostics.map((x) => x.code)).toEqual(["step-at"]);
  });
  it("a `steps` attribute numbers the top-level items of a container's lists in place", async () => {
    const d = await compile("# T\n\n:::step\nfirst\n:::\n\n:::box-like{steps}\n- a\n  - nested\n- b\n:::\n\n:::other{steps=5}\n- c\n:::\n");
    const html = body(d);
    expect(html).toMatch(/<li data-step="2">a/);
    expect(html).toContain("<li>nested</li>");
    expect(html).toContain('<li data-step="3">b</li>');
    expect(html).toContain('<li data-step="5">c</li>');
    expect(d.slides[0]!.steps).toBe(5);
  });
});

describe("code block highlight steps (design §2.9)", () => {
  it("numbers every highlight segment after the first, continuing the slide's steps", async () => {
    const d = await compile("# T\n\n:::step\nfirst\n:::/step\n\n```ts {2-3|5|all}\na\n```\n\n:::step\nlast\n:::/step\n");
    expect(d.slides[0]!.steps).toBe(4);
    expect(body(d)).toContain('<div class="step" data-step="4"><p>last</p></div>');
  });
  it("at= sets the first change; static highlights and notes take no steps", async () => {
    const d = await compile("# T\n\n```ts {1,3}\na\n```\n\n```ts {1|2 at=3}\na\n```\n\n:::notes\n```ts {1|2}\nx\n```\n:::/notes\n\n:::step\nnext\n:::/step\n\n---\n\n# U\n\n```{1|2 at=0}\nx\n```\n\n:::step\nnext\n:::/step\n");
    // without the highlight plugin the steps are numbered but not rendered: look at what follows
    expect(body(d)).toContain('data-step="4"');
    expect(body(d, 1)).toContain('data-step="2"');
    expect(d.diagnostics.map((x) => x.code)).toEqual(["step-at"]);
  });
});
