import type { Root as HastRoot, Element, ElementContent, RootContent } from "hast";
import path from "node:path";
import type { Diagnostic, SourcePosition, StepEvent } from "./types.js";

/**
 * The step map of a slide (design §2.6): what happens at each step, read from the compiled
 * output (`data-step` / `data-step-until` / swap layers / `data-step-seq` / `data-note-step`),
 * so whatever produced the numbers (core, block attributes, plugins) is covered. Used by
 * `slider steps` and the editor (gutter, step ticks).
 */
export function stepMap(trees: HastRoot[], notes: HastRoot | undefined): StepEvent[] {
  const out: (StepEvent & { order: number })[] = [];
  let order = 0;
  const add = (e: StepEvent) => out.push({ ...e, order: order++ });

  const walk = (node: HastRoot | Element, inherited: string | undefined, swapGroup: number | undefined) => {
    for (const c of node.children as (ElementContent | RootContent)[]) {
      if (c.type !== "element") continue;
      const src = prop(c, "data-src") ?? inherited;
      const classes = classOf(c);
      const step = int(prop(c, "data-step"));
      const until = int(prop(c, "data-step-until"));
      const label = () => describe(c);
      const where = () => prop(c, "data-src") ?? firstSrc(c) ?? inherited;
      if (classes.includes("swap-layer")) {
        // the first layer shows with the swap (step 0); a layer's `until` is the next layer
        if (step !== undefined && step > 0) add({ step, kind: "swap", label: label(), src: where(), group: swapGroup });
      } else {
        if (step !== undefined && step > 0) add({ step, kind: "show", label: label(), src: where() });
        if (until !== undefined) add({ step: until, kind: "hide", label: label(), src: where() });
      }
      const seq = prop(c, "data-step-seq");
      if (seq !== undefined) {
        const values = seq.split(/\s+/).map(Number);
        const lines: string[] = [];
        const collect = (e: Element) => {
          for (const k of e.children) if (k.type === "element") (prop(k, "data-seq-on") !== undefined ? lines.push(prop(k, "data-seq-on")!) : collect(k));
        };
        collect(c);
        values.forEach((s, k) => {
          if (!Number.isInteger(s) || s <= 0) return;
          const on = lines.flatMap((l, i) => (l.split(/\s+/).includes(String(k)) ? [i + 1] : []));
          add({ step: s, kind: "code", label: `code ${on.length === lines.length ? "all lines" : on.length ? `line${on.length > 1 ? "s" : ""} ${runs(on).map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(",")}` : "no lines"}`, src: where() });
        });
      }
      // a swap container: its layers are its direct cells
      const isSwap = c.children.some((k) => k.type === "element" && classOf(k).includes("swap-layer"));
      walk(c, src, isSwap ? order : swapGroup);
    }
  };
  for (const t of trees) walk(t, undefined, undefined);

  if (notes) {
    const visitNotes = (node: HastRoot | Element) => {
      for (const c of node.children as (ElementContent | RootContent)[]) {
        if (c.type !== "element") continue;
        const n = int(prop(c, "data-note-step"));
        if (n !== undefined) {
          // a part's first block only: the marker opens the part
          const prev = out.findLast((e) => e.kind === "note");
          if (!prev || prev.step !== n) add({ step: n, kind: "note", label: `notes "${truncate(textOf(c))}"`, src: prop(c, "data-src") ?? firstSrc(c) });
          continue;
        }
        visitNotes(c);
      }
    };
    visitNotes(notes);
  }
  return out.sort((a, b) => a.step - b.step || a.order - b.order).map(({ order: _o, ...e }) => (e.group === undefined ? (delete e.group, e) : e));
}

/**
 * Checks on a slide's step map: steps where nothing on the slide changes (`step-empty`),
 * note markers past the last step (`note-step`), and a swap that changes only after every
 * other step of the slide (`swap-follow`, info: it may have been meant to follow a list).
 */
export function checkStepMap(events: StepEvent[], steps: number, ctx: { slide: number; deckDir: string; source: SourcePosition }): Diagnostic[] {
  const out: Diagnostic[] = [];
  // the event's line (with sourceLines), else the slide's
  const srcOf = (e: StepEvent | undefined): SourcePosition => {
    const m = e?.src ? /^(.*):(\d+)$/.exec(e.src) : null;
    return m ? { file: path.resolve(ctx.deckDir, m[1]!), line: Number(m[2]) } : ctx.source;
  };
  const visual = events.filter((e) => e.kind !== "note");
  const empty: number[] = [];
  for (let s = 1; s <= steps; s++) if (!visual.some((e) => e.step === s)) empty.push(s);
  for (const run of runs(empty)) {
    const notes = events.some((e) => e.kind === "note" && e.step >= run[0] && e.step <= run[1]);
    const label = run[0] === run[1] ? `step ${run[0]} changes` : `steps ${run[0]}–${run[1]} change`;
    const next = visual.find((e) => e.step > run[1]);
    out.push({
      severity: "warning",
      code: "step-empty",
      message: `${label} nothing on the slide${notes ? " (only the notes)" : ""} (does an \`at=\` after it skip a number?)`,
      slide: ctx.slide,
      source: srcOf(next),
    });
  }
  for (const e of events) {
    if (e.kind === "note" && e.step > steps) {
      out.push({ severity: "warning", code: "note-step", message: `notes mark step ${e.step}, but the slide has ${steps} step${steps === 1 ? "" : "s"}`, slide: ctx.slide, source: srcOf(e) });
    }
  }
  const groups = new Set(events.filter((e) => e.kind === "swap").map((e) => e.group));
  const others = events.filter((e) => e.kind === "show");
  for (const g of groups) {
    const swaps = events.filter((e) => e.kind === "swap" && e.group === g);
    if (!others.length) continue;
    const first = Math.min(...swaps.map((e) => e.step));
    const lastOther = Math.max(...others.map((e) => e.step));
    if (first > lastOther) {
      out.push({
        severity: "info",
        code: "swap-follow",
        message: `swap: the layers change at step${swaps.length > 1 ? "s" : ""} ${swaps.map((e) => e.step).join(", ")}, after the slide's other steps (up to ${lastOther}); to change them with a list, use \`:::swap{at=n}\``,
        slide: ctx.slide,
        source: srcOf(swaps[0]),
      });
    }
  }
  return out;
}

function runs(ns: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of ns) {
    const last = out.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

function prop(el: Element, name: string): string | undefined {
  const camel = name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const v = el.properties?.[camel] ?? el.properties?.[name];
  return v === undefined || v === null ? undefined : Array.isArray(v) ? v.join(" ") : String(v);
}

function int(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isInteger(n) ? n : undefined;
}

function classOf(el: ElementContent | RootContent): string[] {
  if (el.type !== "element") return [];
  const c = el.properties?.className;
  return Array.isArray(c) ? c.map(String) : c ? String(c).split(/\s+/) : [];
}

function firstSrc(el: Element): string | undefined {
  for (const c of el.children) {
    if (c.type !== "element") continue;
    const s = prop(c, "data-src") ?? firstSrc(c);
    if (s) return s;
  }
  return undefined;
}

/** Text of an element; KaTeX output as `$TeX$` (from its annotation). */
function textOf(node: ElementContent | RootContent, alt = true): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (classOf(node).includes("katex")) {
    const ann = findEl(node, (e) => e.tagName === "annotation");
    return ann ? `$${textOf(ann).trim()}$` : "";
  }
  if (node.tagName === "img") return alt ? String(node.properties?.alt ?? "") : "";
  // a figure's caption is its alt text: counted with the image, not as text beside it
  if (node.tagName === "figcaption") return "";
  if (String(node.properties?.ariaHidden) === "true") return "";
  const sep = /^(p|li|h[1-6]|div|tr|pre|blockquote|ul|ol)$/.test(node.tagName) ? " " : "";
  return node.children.map((c) => textOf(c, alt)).join("") + sep;
}

function findEl(el: Element, test: (e: Element) => boolean): Element | undefined {
  for (const c of el.children) {
    if (c.type !== "element") continue;
    if (test(c)) return c;
    const f = findEl(c, test);
    if (f) return f;
  }
  return undefined;
}

function truncate(s: string, n = 48): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

const NOUNS: Record<string, string> = {
  li: "item",
  p: "text",
  pre: "code",
  table: "table",
  blockquote: "quote",
  img: "image",
  svg: "figure",
  figure: "figure",
  ul: "list",
  ol: "list",
};

/** A short name of a stepped element: what it is and the start of its text. */
export function describe(el: Element): string {
  // wrappers (`div.step`, cells) with a single block: describe the block
  const kids = el.children.filter((c): c is Element => c.type === "element");
  const onlyText = el.children.every((c) => c.type !== "text" || !c.value.trim());
  if (el.tagName === "div" && kids.length === 1 && onlyText && !classOf(el).includes("box")) return describe(kids[0]!);
  const img = el.tagName === "img" ? el : onlyText && kids.length === 1 && kids[0]!.tagName === "img" ? kids[0] : findOnlyImage(el);
  if (img) {
    const srcAttr = String(img.properties?.src ?? "");
    const name = srcAttr.split(/[?#]/)[0]!.split("/").pop() ?? "";
    return `image ${name || String(img.properties?.alt ?? "")}`.trim();
  }
  const noun = /^h[1-6]$/.test(el.tagName)
    ? "heading"
    : classOf(el).includes("box")
      ? "box"
      : classOf(el).includes("katex-display") || findEl(el, (e) => classOf(e).includes("katex-display"))
        ? "math"
        : (NOUNS[el.tagName] ?? (classOf(el).includes("cell") ? "cell" : "block"));
  const text = truncate(textOf(el));
  return text ? `${noun} "${text}"` : noun;
}

/** The single image of an element without other text (a paragraph or item holding just an image). */
function findOnlyImage(el: Element): Element | undefined {
  const imgs: Element[] = [];
  const collect = (e: Element) => {
    for (const c of e.children) if (c.type === "element") (c.tagName === "img" ? imgs.push(c) : collect(c));
  };
  collect(el);
  return imgs.length === 1 && !textOf(el, false).trim() ? imgs[0] : undefined;
}
