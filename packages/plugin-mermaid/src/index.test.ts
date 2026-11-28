import path from "node:path";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileDeck } from "@slider/core";
import highlight from "@slider/plugin-highlight";
import mermaid from "./index.js";

const root = path.resolve(import.meta.dirname, "../../..");
const file = path.join(root, "examples/test.md");
const compile = (source: string) =>
  compileDeck({
    file,
    source,
    builtinThemes: { minimal: path.join(root, "themes/minimal") },
    plugins: { highlight, mermaid },
    defaultPlugins: ["highlight", "mermaid"],
  });

describe("plugin-mermaid", () => {
  it("owns mermaid code blocks next to highlight, and serves the library as an asset", async () => {
    const d = await compile("# T\n\n```mermaid\ngraph LR\n  A --> B\n```\n\n```ts\nconst x = 1\n```\n");
    const body = d.slides[0]!.slots[1]!.html;
    expect(body).toMatch(/<div class="mermaid" data-lib="\/@asset\/[0-9a-f]+\/mermaid\.min\.js" data-config="[^"]*&#x22;scale&#x22;:0\.7/);
    expect(body).toContain('<pre class="mermaid-source"><code>graph LR\n  A --> B</code></pre>');
    expect(body).toContain('<pre class="shiki'); // the ts block is still highlighted
    const lib = Object.entries(d.assets).find(([u]) => u.endsWith("/mermaid.min.js"));
    expect(lib && existsSync(lib[1])).toBe(true);
    expect(d.diagnostics.filter((x) => x.severity !== "info")).toEqual([]);
  });
  it("does not serve the library when the deck has no mermaid block", async () => {
    const d = await compile("# T\n\ntext\n");
    expect(Object.keys(d.assets).some((u) => u.endsWith("mermaid.min.js"))).toBe(false);
  });
  it("theme variables and the default theme", async () => {
    const d = await compile("---\nmermaid: false\n---\n# T\n\n```mermaid\ngraph LR\n```\n");
    // disabled: falls back to highlight (mermaid is a Shiki language)
    expect(d.slides[0]!.slots[1]!.html).toContain('data-lang="mermaid"');
  });
});
