/**
 * Browser client of plugin-mermaid. Self-contained (type-only imports): loaded with import()
 * or inlined into a static build. Mermaid itself is a classic script (`data-lib`, served with
 * `ctx.asset`), which also loads from file:// in a static build.
 */
import type { ClientDefinition } from "@slider/core";
import type { MermaidConfig } from "./index.js";

interface MermaidApi {
  initialize(config: Record<string, unknown>): void;
  render(id: string, text: string): Promise<{ svg: string }>;
}

declare global {
  // set by mermaid.min.js
  var mermaid: MermaidApi | undefined;
}

/** Mermaid's own font size; the SVG is then sized in em (`scale` em per 16 px). */
const BASE_FONT = 16;

let library: Promise<MermaidApi> | undefined;
function loadLibrary(url: string): Promise<MermaidApi> {
  library ??= new Promise<MermaidApi>((resolve, reject) => {
    if (globalThis.mermaid) return resolve(globalThis.mermaid);
    const s = document.createElement("script");
    s.src = url;
    s.onload = () => (globalThis.mermaid ? resolve(globalThis.mermaid) : reject(new Error("mermaid did not register itself")));
    s.onerror = () => reject(new Error(`cannot load ${url}`));
    document.head.append(s);
  });
  return library;
}

/** mermaid.render is not re-entrant (global config, temporary DOM): one diagram at a time. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

let canvas: CanvasRenderingContext2D | null | undefined;
/** Resolve a CSS colour expression (var(), color-mix(), names) to #rrggbb / rgba() for Mermaid. */
function resolveColor(el: HTMLElement, value: string): string {
  const probe = document.createElement("span");
  probe.style.color = value;
  if (!probe.style.color) return value; // not a colour: leave it to mermaid
  probe.style.display = "none";
  el.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  canvas ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  if (!canvas) return computed;
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = computed;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data as unknown as [number, number, number, number];
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return a === 255 ? `#${hex(r)}${hex(g)}${hex(b)}` : `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
}

let counter = 0;

export default {
  selector: ".mermaid[data-lib]",
  async mount(el, ctx) {
    const source = el.querySelector<HTMLElement>(":scope > .mermaid-source");
    const text = source?.textContent ?? "";
    if (!source || !text.trim()) return;
    let config: MermaidConfig;
    try {
      config = JSON.parse(el.dataset.config ?? "{}") as MermaidConfig;
    } catch {
      config = { theme: "base", scale: 0.7, variables: {} };
    }
    let api: MermaidApi;
    try {
      api = await loadLibrary(el.dataset.lib!);
    } catch (e) {
      ctx.warn("mermaid-load", `mermaid library failed to load: ${(e as Error).message}`);
      return;
    }

    const fontFamily = typeof config.variables.fontFamily === "string" ? config.variables.fontFamily : getComputedStyle(el).fontFamily;
    const variables: Record<string, unknown> = { fontSize: `${BASE_FONT}px` };
    for (const [k, v] of Object.entries(config.variables)) variables[k] = typeof v === "string" && k !== "fontFamily" ? resolveColor(el, v) : v;
    variables.fontFamily = fontFamily;
    // bundled fonts are loaded per character (unicode-range subsets): load what the labels use
    await document.fonts.load(`${BASE_FONT}px ${fontFamily}`, text).catch(() => []);

    const id = `mermaid-${ctx.slide}-${counter++}`;
    try {
      const { svg } = await serial(async () => {
        api.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          suppressErrorRendering: true,
          theme: config.theme,
          themeVariables: variables,
          fontFamily,
        });
        return api.render(id, text);
      });
      const tpl = document.createElement("template");
      tpl.innerHTML = svg;
      const el2 = tpl.content.querySelector("svg");
      if (!el2) throw new Error("no svg in mermaid output");
      const box = el2.viewBox.baseVal;
      const width = box && box.width ? box.width : parseFloat(el2.style.maxWidth) || 0;
      el2.removeAttribute("height");
      el2.setAttribute("width", "100%");
      el2.style.removeProperty("max-width");
      // the svg sets its own font-size (16px): size a wrapper in the surrounding text's em instead
      const wrap = document.createElement("div");
      wrap.className = "mermaid-svg";
      if (width) wrap.style.width = `${Math.round((width / BASE_FONT) * config.scale * 1000) / 1000}em`;
      wrap.append(el2);
      source.replaceWith(wrap);
      el.classList.add("is-rendered");
    } catch (e) {
      document.getElementById(`d${id}`)?.remove();
      const msg = String((e as Error)?.message ?? e).split("\n").filter(Boolean).slice(0, 3).join(" ");
      ctx.warn("mermaid-error", `slide ${ctx.slide + 1}: mermaid: ${msg}`);
    }
  },
} satisfies ClientDefinition<HTMLElement>;
