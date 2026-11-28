/**
 * Browser client of plugin-highlight. Must stay self-contained (type-only imports):
 * it is loaded as-is with import() or inlined into a static build.
 */
import type { ClientDefinition } from "@slider/core";

export default {
  selector: "pre.shiki",
  measure(el, ctx) {
    // A wrapped inline .line is at least one line-height taller than its font's content box.
    // (getClientRects() is unreliable here: font fallback splits a line into several rects.)
    // offsetHeight is in layout px, unaffected by the stage transform and fit scale alike.
    const fontSize = parseFloat(getComputedStyle(el).fontSize);
    let wrapped = 0;
    for (const line of el.querySelectorAll<HTMLElement>(".line")) {
      if (line.offsetHeight > fontSize * 2) wrapped++;
    }
    if (wrapped > 0) {
      const lang = el.dataset.lang ? ` (${el.dataset.lang})` : "";
      ctx.warn("code-wrap", `slide ${ctx.slide + 1}: ${wrapped} code line${wrapped > 1 ? "s" : ""}${lang} wrapped; shorten them or use a smaller style`);
    }
  },
} satisfies ClientDefinition<HTMLElement>;
