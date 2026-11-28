/**
 * plugin-mermaid: ```mermaid fenced code blocks drawn with Mermaid in the browser.
 *
 * Owns `code:mermaid` (takes precedence over plugin-highlight's `code`). The transform emits
 *
 *   <div class="mermaid" data-lib="<url of mermaid.min.js>" data-config="{...}">
 *     <pre class="mermaid-source"><code>graph LR; A-->B</code></pre>
 *   </div>
 *
 * and the client replaces the <pre> with the SVG in `mount` (before fit, so the slot fit sees
 * the diagram). The library (≈5 MB) is served with `ctx.asset()`, so only decks that contain a
 * mermaid block load it (and a static build only copies it then). If the library fails to load
 * or the diagram does not parse, the source stays visible and a render warning is reported.
 *
 * Size: the SVG is sized in em (Mermaid's own font size = 1em × `scale`), so diagram text
 * follows the surrounding paragraph style and the slot fit shrinks the diagram with the text.
 *
 * Theme section (all optional):
 *   mermaid:
 *     theme: base                 # mermaid theme; `base` takes the variables below
 *     scale: 0.7                  # diagram text size relative to the surrounding text
 *     variables:                  # mermaid themeVariables; CSS values (var(), color-mix()) allowed
 *       primaryColor: color-mix(in srgb, var(--color-accent) 14%, var(--color-bg))
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Element } from "hast";
import type { Code } from "mdast";
import { definePlugin } from "@slider/core";

const require = createRequire(import.meta.url);

const ThemeSection = z
  .object({
    theme: z.enum(["base", "default", "neutral", "dark", "forest"]).default("base"),
    scale: z.number().positive().max(4).default(0.7),
    variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  })
  .strict();
type ThemeSection = z.infer<typeof ThemeSection>;

const Options = z.object({}).strict();
type Options = z.infer<typeof Options>;

/**
 * Defaults for the `base` theme, from the slider theme tokens. Resolved by the client in the
 * diagram's own context (slide token overrides apply).
 */
export const DEFAULT_VARIABLES: Record<string, string> = {
  background: "var(--color-bg)",
  primaryColor: "color-mix(in srgb, var(--color-accent) 14%, var(--color-bg))",
  primaryBorderColor: "var(--color-accent)",
  primaryTextColor: "var(--color-fg)",
  secondaryColor: "color-mix(in srgb, var(--color-muted, gray) 14%, var(--color-bg))",
  secondaryBorderColor: "var(--color-muted, gray)",
  tertiaryColor: "var(--color-bg)",
  lineColor: "var(--color-fg)",
  textColor: "var(--color-fg)",
};

/** What the client receives in `data-config` */
export interface MermaidConfig {
  theme: ThemeSection["theme"];
  scale: number;
  variables: Record<string, string | number | boolean>;
}

/**
 * The UMD bundle the client loads. Shipped in `vendor/` (copied at build time), so the `mermaid`
 * package (≈120 MB with its dependencies) is only a devDependency. Falls back to the package
 * in a workspace that has not been built yet.
 */
export function mermaidLibrary(): string {
  const vendored = fileURLToPath(new URL("../vendor/mermaid.min.js", import.meta.url));
  return existsSync(vendored) ? vendored : require.resolve("mermaid/dist/mermaid.min.js");
}

export default definePlugin<Options, ThemeSection>({
  name: "mermaid",
  options: Options,
  themeSchema: { key: "mermaid", schema: ThemeSection },
  assets: { css: [fileURLToPath(new URL("../mermaid.css", import.meta.url))] },
  transform: {
    "code:mermaid": (node: Code, ctx): Element => {
      const config: MermaidConfig = {
        theme: ctx.theme.theme,
        scale: ctx.theme.scale,
        variables: ctx.theme.theme === "base" ? { ...DEFAULT_VARIABLES, ...ctx.theme.variables } : ctx.theme.variables,
      };
      if (!node.value.trim()) ctx.report("empty mermaid block", { code: "mermaid-empty", node });
      return {
        type: "element",
        tagName: "div",
        properties: { className: ["mermaid"], dataLib: ctx.asset(mermaidLibrary()), dataConfig: JSON.stringify(config) },
        children: [
          {
            type: "element",
            tagName: "pre",
            properties: { className: ["mermaid-source"] },
            children: [{ type: "element", tagName: "code", properties: {}, children: [{ type: "text", value: node.value }] }],
          },
        ],
      };
    },
  },
  client: fileURLToPath(new URL("./client.js", import.meta.url)),
});
