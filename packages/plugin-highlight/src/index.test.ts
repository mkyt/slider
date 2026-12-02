import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import highlight from "./index.js";

const root = path.resolve(import.meta.dirname, "../../..");
const file = path.join(root, "examples/test.md");
const compile = (source: string) =>
  compileDeck({ file, source, builtinThemes: { minimal: path.join(root, "themes/minimal") }, plugins: { highlight }, defaultPlugins: ["highlight"] });

describe("plugin-highlight", () => {
  it("highlights fenced code with css-variable tokens", async () => {
    const d = await compile("# T\n\n```ts\nconst x = 1\n```\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain('<pre class="shiki css-variables"');
    expect(body).toContain('data-lang="ts"');
    expect(body).toContain("var(--shiki-token-keyword)");
    expect(body).not.toContain("tabindex");
  });
  it("unknown languages fall back to plain text with an info diagnostic", async () => {
    const d = await compile("# T\n\n```nosuchlang\na < b\n```\n\n```\nplain\n```\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain("a &#x3C; b");
    expect(d.diagnostics.filter((x) => x.code === "highlight-lang")).toHaveLength(1);
  });
  it("exposes the client and the theme token CSS", async () => {
    const d = await compile("# T\n");
    expect(d.plugins[0]!.client).toMatch(/client\.js$/);
    expect(d.css).toMatch(/@layer plugin \{[\s\S]*--shiki-token-keyword: var\(--color-accent\)/);
  });
});

describe("code block attributes (design §2.9)", () => {
  it("stepped highlights become data-step-seq / data-seq-on", async () => {
    const d = await compile("# T\n\n```ts {1|2-3|all}\nconst a = 1\nconst b = 2\nconst c = 3\n```\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toMatch(/<pre class="shiki css-variables has-highlight"[^>]*data-step-seq="0 1 2"/);
    expect(body.match(/data-seq-on="[^"]*"/g)).toEqual(['data-seq-on="0 2"', 'data-seq-on="1 2"', 'data-seq-on="1 2"']);
    expect(d.slides[0]!.steps).toBe(2);
  });
  it("line numbers start at start=", async () => {
    const d = await compile("# T\n\n```py {start=98}\na\nb\nc\n```\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toContain("has-line-numbers");
    expect(body).toContain('style="counter-reset: line 97; --line-number-digits: 3"');
    expect(d.diagnostics).toEqual([]);
  });
  it("warns about bad highlights, lines past the end and unknown attributes", async () => {
    const d = await compile("# T\n\n```ts {2-x}\na\n```\n\n```ts {5 foo=1}\na\n```\n");
    expect(d.diagnostics.filter((x) => x.code === "code-attr").map((x) => x.message)).toEqual([
      expect.stringContaining("line highlight is"),
      expect.stringContaining('unknown code block attribute "foo"'),
      expect.stringContaining("line 5 is past the last line (1)"),
    ]);
  });
});
