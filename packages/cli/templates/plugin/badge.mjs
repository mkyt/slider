/**
 * An example deck-local plugin: turns `:badge[new]` / `:badge[deprecated]{tone=warn}` into small labels.
 * See slider's docs/plugins.md for how to write plugins.
 *
 * - A plugin is a plain object (the default export); nothing needs to be imported
 * - Enabled with `plugins: [./plugins/badge.mjs]` in the frontmatter; `slider dev` picks up changes
 * - `badge: { tone: info }` in the frontmatter becomes the options (`badge: false` disables it)
 */
import { fileURLToPath } from "node:url";

const TONES = ["info", "warn", "ok"];

/** @type {import("@slider/core").SliderPlugin<{ tone: string }>} */
export default {
  name: "badge",
  // The directives this plugin owns. attributes are completion hints for the GUI editor (not validated)
  directives: { badge: { kind: "text", attributes: { tone: TONES } } },
  // Validates `badge:` in the frontmatter (anything with safeParse works; zod is not required)
  options: {
    safeParse(v) {
      const o = /** @type {Record<string, unknown>} */ (v ?? {});
      const tone = o.tone ?? "info";
      if (typeof tone !== "string" || !TONES.includes(tone))
        return { success: false, error: { issues: [{ path: ["tone"], message: `one of ${TONES.join(", ")}` }] } };
      return { success: true, data: { tone } };
    },
  },
  transform: {
    // Receives only this plugin's directive (:badge). Returns hast
    async directive(node, ctx) {
      let tone = node.attributes?.tone ?? ctx.options.tone;
      if (!TONES.includes(tone)) {
        ctx.report(`unknown tone "${tone}"`, { node, code: "badge-tone" });
        tone = ctx.options.tone;
      }
      return {
        type: "element",
        tagName: "span",
        properties: { className: ["badge", `badge-${tone}`] },
        // Convert the contents through the normal pipeline (character styles, math, other plugins)
        children: await ctx.toHast(node.children),
      };
    },
  },
  // The default look, in the plugin layer (below the theme). Theme CSS can override it
  assets: { css: [fileURLToPath(new URL("./badge.css", import.meta.url))] },
};
