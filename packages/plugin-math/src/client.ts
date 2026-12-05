/**
 * Browser client of plugin-math: a display formula wider than where it is shrinks on its own to
 * that width, before fit, so one wide matrix does not make fit shrink the whole slot. Not below
 * MIN_SCALE: past that, fit takes over (and reports). Self-contained (type-only imports).
 */
import type { ClientDefinition } from "@slider/core";

const MIN_SCALE = 0.5;

const client: ClientDefinition<HTMLElement> = {
  selector: ".katex-display",
  mount(el) {
    el.style.fontSize = "";
    const avail = el.clientWidth;
    const need = el.scrollWidth;
    if (!avail || need <= avail + 1) return;
    const r = Math.max(MIN_SCALE, Math.floor((avail / need) * 100) / 100);
    el.style.fontSize = `${r}em`;
    el.dataset.mathScale = String(r);
  },
};

export default client;
