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
    // (no highlight plugin here, so the code steps look empty to the step map)
    expect(d.diagnostics.map((x) => x.code).filter((c) => c !== "step-empty")).toEqual(["step-at"]);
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
    // (no highlight plugin here, so the code steps look empty to the step map)
    expect(d.diagnostics.map((x) => x.code).filter((c) => c !== "step-empty")).toEqual(["step-at"]);
  });
});

describe("until= and step styles (design §2.6)", () => {
  it("until hides a step again; it counts as a step; :::step{until} alone starts at 0", async () => {
    const d = await compile("# T\n\n:::step{until=3}\nfirst\n:::/step\n\n:::steps{until=4}\n- a\n- b\n:::/steps\n");
    const html = body(d);
    expect(html).toContain('<div class="step" data-step="0" data-step-until="3"><p>first</p></div>');
    expect(html).toContain('<li data-step="1" data-step-until="4">a</li>');
    expect(html).toContain('<li data-step="2" data-step-until="4">b</li>');
    expect(d.slides[0]!.steps).toBe(4);
    expect(d.diagnostics).toEqual([]);
  });
  it("until not after the step warns and is ignored", async () => {
    const d = await compile("# T\n\n:::step{at=2 until=2}\nx\n:::/step\n\n:::steps{until=1}\n- a\n- b\n:::/steps\n");
    expect(body(d)).not.toContain("data-step-until");
    expect(d.diagnostics.map((x) => x.code)).toEqual(["step-until", "step-until", "step-empty"]);
  });
  it("style= puts ss-<name> on stepped elements; slide / deck step-style on the section", async () => {
    const d = await compile("---\nstep-style: dim\n---\n\n# T\n\n:::steps{style=focus}\n- a {.lead}\n:::/steps\n\n:::step{style=highlight .x}\ny\n:::/step\n\n---\n\n::slide{step-style=none}\n\n# U\n");
    const html = body(d);
    expect(html).toContain('<li class="ps-lead ss-focus" data-step="1">a</li>');
    expect(html).toContain('<div class="step x ss-highlight" data-step="2">');
    expect(d.slides[0]!.classes).toContain("ss-dim");
    expect(d.slides[1]!.classes).not.toContain("ss-dim");
    expect(d.css).toContain(".ss-dim.step-past, .ss-dim .step-past");
    expect(d.diagnostics).toEqual([]);
  });
  it("an unknown step style warns once", async () => {
    const d = await compile("# T\n\n:::steps{style=nope}\n- a\n- b\n:::/steps\n");
    expect(d.diagnostics.map((x) => x.code)).toEqual(["unknown-step-style"]);
  });
  it("::slide{style=} adds sls-<name>; an unknown slide style warns; theme CSS maps tokens", async () => {
    const d = await compile("::slide{style=inverse}\n\n# T\n\n---\n\n::slide{style=nope}\n\n# U\n");
    expect(d.slides[0]!.classes).toContain("sls-inverse");
    expect(d.slides[1]!.classes).toContain("sls-nope");
    expect(d.diagnostics.map((x) => x.code)).toEqual(["unknown-slide-style"]);
    expect(d.css).toMatch(/\.slide\.sls-inverse \{[^}]*--color-bg: #111827/);
    expect(d.css).toMatch(/\.slide\.sls-on-photo \{[^}]*--bg-dim: rgb\(0 0 0 \/ 0\.5\)/);
    expect(d.vocabulary.slideStyles).toEqual(["inverse", "accent", "on-photo"]);
  });
  it("a placed box inside a step container inherits until and style", async () => {
    const d = await compile("# T\n\n:::step{at=1 until=2 style=dim}\n![](a.png){x=0 y=0 w=100}\n:::/step\n");
    expect(d.html).toMatch(/class="box box-placed ss-dim"[^>]*data-step="1" data-step-until="2"/);
  });
});

describe("step markers in notes (design §2.6)", () => {
  it("[step] / [step:n] split the notes by step; markers are removed", async () => {
    const d = await compile("# T\n\n:::notes\nintro\n\n[step] first\n\nmore of first\n\n[step:3]\n\n- c\n- [step] d\n:::/notes\n");
    const notes = d.slides[0]!.notes!;
    expect(notes).toContain('<div class="note-step" data-note-step="0"><p>intro</p></div>');
    expect(notes).toContain('<div class="note-step" data-note-step="1"><p>first</p></div>');
    expect(notes).toContain('<div class="note-step" data-note-step="1"><p>more of first</p></div>');
    expect(notes).toContain('<li data-note-step="3">c</li>');
    expect(notes).toContain('<li data-note-step="4">d</li>');
    expect(notes).not.toContain("[step");
    expect(d.slides[0]!.steps).toBe(0);
  });
  it("a marker on its own line before text; notes without markers are unchanged", async () => {
    const d = await compile("# T\n\n:::notes\n[step]\nnext\n:::/notes\n\n---\n\n# U\n\n:::notes\nplain [step] text\n:::/notes\n");
    expect(d.slides[0]!.notes).toContain('<div class="note-step" data-note-step="1"><p>next</p></div>');
    expect(d.slides[1]!.notes).toBe("<p>plain [step] text</p>");
  });
});
