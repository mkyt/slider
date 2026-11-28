/**
 * plugin-math: TeX math with KaTeX (`$...$`, `$$...$$`).
 *
 * Deck frontmatter:
 *   math:
 *     macros: { "\\R": "\\mathbb{R}" }
 *   math: false            # disable (dollar signs stay text)
 *
 * KaTeX's HTML and CSS come from the same package version (rehype-katex bundles its own
 * KaTeX, which broke subscripts against a newer stylesheet).
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import katex from "katex";
import remarkMath from "remark-math";
import { z } from "zod";
import type { ElementContent } from "hast";
import type { InlineMath, Math } from "mdast-util-math";
import { definePlugin, type TransformContext } from "@slider/core";

const require = createRequire(import.meta.url);

const Options = z
  .object({
    macros: z.record(z.string(), z.string()).default({}),
  })
  .strict();
type Options = z.infer<typeof Options>;

type Ctx = TransformContext<Options, undefined>;

/** Macros are shared by all formulas of a deck (so `\gdef` carries over, as in KaTeX). */
function macrosOf(ctx: Ctx): Record<string, string> {
  return (ctx.state.macros ??= { ...ctx.options.macros }) as Record<string, string>;
}

/** Render TeX. Errors are reported and rendered in red (never break the deck). */
export function renderTex(tex: string, displayMode: boolean, macros: Record<string, string>, warn: (m: string) => void): string {
  const opts = { displayMode, macros, strict: "ignore" as const, output: "html" as const };
  try {
    return katex.renderToString(tex, { ...opts, throwOnError: true });
  } catch (e) {
    warn((e as Error).message);
    return katex.renderToString(tex, { ...opts, throwOnError: false });
  }
}

function render(node: Math | InlineMath, ctx: Ctx, display: boolean): ElementContent {
  const html = renderTex(node.value, display, macrosOf(ctx), (m) => ctx.report(m, { code: "math", node }));
  const raw = { type: "raw", value: html } as unknown as ElementContent;
  return display ? { type: "element", tagName: "div", properties: { className: ["math-display"] }, children: [raw] } : raw;
}

export default definePlugin<Options, undefined>({
  name: "math",
  remark: [remarkMath],
  options: Options,
  assets: {
    css: [require.resolve("katex/dist/katex.css"), fileURLToPath(new URL("../math.css", import.meta.url))],
  },
  transform: {
    math: (node: Math, ctx) => render(node, ctx, true),
    inlineMath: (node: InlineMath, ctx) => render(node, ctx, false),
  },
});
