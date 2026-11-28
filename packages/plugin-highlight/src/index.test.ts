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
