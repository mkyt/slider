/**
 * slider renderer — framework-free DOM runtime shared by preview, presentation and export.
 *
 * - Slides are laid out at a fixed logical size and displayed with transform: scale().
 * - All slides are always laid out (non-current ones are visibility:hidden), so every slide
 *   can be measured.
 * - ready(): fonts → images → fit → window.__sliderReady
 * - Position is (slide, step) (design §2.6). Step 0 is the slide's initial state; an element
 *   with data-step=n is revealed from step n on. URL hash: `#slide` or `#slide.step` (1-based slide).
 * - Windows of the same deck (audience / presenter) stay in sync over a BroadcastChannel.
 * - `?embed=app`: the preview inside the GUI editor. The editor drives it (position, reload),
 *   so there is no warning overlay, no self-reload and no window sync.
 */

import { startDev, type DevConfig } from "./dev.js";
import { startPresenter } from "./presenter.js";
import { startControls, type Controls } from "./controls.js";
import { markOutline, startHandout, type OutlineEntry } from "./print.js";
import { applyStep, stepsOf, parsePosition, formatPosition } from "./steps.js";

export interface RendererConfig {
  size: { width: number; height: number };
  slideCount: number;
  lang: string;
  /** Plugin client modules (url, or inline source in a static build) */
  plugins?: { name: string; url?: string; source?: string }[];
  /** Installed font families the theme declares (`fonts: - { system: … }`): checked, not bundled */
  systemFonts?: string[];
  /** Baked fit scales (`slider build --bake-fit`): "<slide data-index>/<slot>" → scale */
  fit?: Record<string, number>;
  /** Present only when served by `slider dev` */
  dev?: DevConfig;
}

export interface RenderWarning {
  code: string;
  message: string;
  slide?: number;
  slot?: string;
}

export interface FitResult {
  slide: number;
  slot: string;
  scale: number;
  overflow: boolean;
  group?: string;
}

export interface ReadyResult {
  fitScales: FitResult[];
  warnings: RenderWarning[];
}

/**
 * `single`: one slide at a time (presentation). `all`: every slide in the flow, one per page
 * (PDF). `handout`: every slide at its last step with its speaker notes below, on A4 pages.
 */
export type View = "single" | "all" | "handout";

export interface ViewOptions {
  /** "all" view only: `final` = one page per slide (all steps shown); `all` = one page per step */
  steps?: "final" | "all";
  /** "all" / "handout": only these slides (indices into the navigable slides); default every one */
  slides?: number[];
  /** "all" / "handout": mark the headings for a PDF outline built from these sections */
  outline?: OutlineEntry[];
}

/** Detail of the `slider:slidechange` event (fired on any slide or step change). */
export interface SlideChangeDetail {
  /** index into the navigable slides */
  index: number;
  step: number;
  /** number of steps of this slide (positions are 0..steps) */
  steps: number;
  slide: HTMLElement;
}

declare global {
  interface Window {
    __sliderReady?: ReadyResult;
    slider?: SliderApi;
  }
}

export interface SliderApi {
  readonly config: RendererConfig;
  readonly mode: string;
  readonly ready: Promise<ReadyResult>;
  /** index of the current slide among the navigable slides */
  current(): number;
  step(): number;
  /** Number of steps of a slide (default: the current one) */
  steps(slide?: number): number;
  count(): number;
  /**
   * Go to a slide (0-based) and step (default 0; clamped, `Infinity` = last step). `summary`:
   * show the slide as a whole, without past / current step states (export of one page per slide)
   */
  goto(slide: number, step?: number, opts?: { summary?: boolean }): void;
  /** Next step, or the next slide */
  next(): void;
  /** Previous step, or the previous slide at its last step */
  prev(): void;
  setView(view: View, opts?: ViewOptions): void;
  /** Open the presenter window */
  openPresenter(): Window | null;
}

const FIT_STEP = 0.05;
const OVERFLOW_TOLERANCE = 1.5; // px

function readConfig(): RendererConfig {
  const el = document.getElementById("slider-config");
  if (!el?.textContent) throw new Error("slider: #slider-config not found");
  return JSON.parse(el.textContent) as RendererConfig;
}

// ---------------------------------------------------------------------------
// fit
// ---------------------------------------------------------------------------

function overflows(slot: HTMLElement, inner: HTMLElement): boolean {
  // offsetHeight / scrollWidth are layout px (unaffected by the stage transform).
  // clientHeight includes padding (a `reserve` box pads the slot): measure the content box.
  const cs = getComputedStyle(slot);
  const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  return (
    inner.offsetHeight > slot.clientHeight - pad + OVERFLOW_TOLERANCE ||
    inner.scrollWidth > inner.clientWidth + OVERFLOW_TOLERANCE ||
    figureOverflows(inner)
  );
}

/**
 * With a figure (§2.4) the inner and the containers on the way to the figure are flex columns
 * that shrink to the slot, so their own heights no longer show an overflow (a figure at its
 * minimum height, or text below it): compare each one's content with its height.
 */
function figureOverflows(inner: HTMLElement): boolean {
  if (!inner.querySelector("[data-figure]")) return false;
  const path = [inner, ...inner.querySelectorAll<HTMLElement>(":is(.box, .box-inner, .cell, .step[data-step], .flow):has([data-figure])")];
  return path.some((el) => el.scrollHeight > el.clientHeight + OVERFLOW_TOLERANCE);
}

function setScale(slot: HTMLElement, scale: number) {
  slot.style.setProperty("--fit-scale", String(scale));
}

/** Quantized candidate scales: 1, 0.95, ..., minScale */
export function candidateScales(minScale: number): number[] {
  const out: number[] = [];
  const steps = Math.floor((1 - minScale) / FIT_STEP + 1e-9);
  for (let i = 0; i <= steps; i++) out.push(Math.round((1 - i * FIT_STEP) * 100) / 100);
  if (out.at(-1)! - minScale > 1e-9) out.push(minScale);
  return out;
}

function fitSlot(slot: HTMLElement, inner: HTMLElement, minScale: number): { scale: number; overflow: boolean } {
  setScale(slot, 1);
  if (!overflows(slot, inner)) return { scale: 1, overflow: false };
  const c = candidateScales(minScale);
  // binary search for the largest scale that fits (assumes monotonicity)
  let lo = 0; // known overflowing
  let hi = c.length - 1;
  setScale(slot, c[hi]!);
  if (overflows(slot, inner)) return { scale: c[hi]!, overflow: true };
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    setScale(slot, c[mid]!);
    if (overflows(slot, inner)) lo = mid;
    else hi = mid;
  }
  setScale(slot, c[hi]!);
  return { scale: c[hi]!, overflow: false };
}

/**
 * Figures in the flow shrink to the height left in the slot (design §2.4), but not below
 * `--figure-min-height` — or their own height, when that is smaller (CSS cannot say "the smaller
 * of 4em and my content"). Record each figure's unshrunk height for that floor.
 */
const FIGURE_SELECTOR = ".slot-inner [data-figure]";
function measureFigures(root: ParentNode) {
  for (const fig of root.querySelectorAll<HTMLElement>(FIGURE_SELECTOR)) {
    fig.classList.add("figure-measure");
    fig.style.setProperty("--figure-natural", `${fig.offsetHeight}px`);
    fig.classList.remove("figure-measure");
  }
}

function runFit(root: ParentNode, warnings: RenderWarning[], baked?: Record<string, number>): FitResult[] {
  const results: FitResult[] = [];
  // slots, and placed boxes with a fixed height (fit=shrink, or just checked for overflow)
  const slots = [...root.querySelectorAll<HTMLElement>(".slot, .box-placed[data-h]")].filter((el) =>
    el.querySelector(":scope > .slot-inner, :scope > .box-inner"),
  );
  for (const slot of slots) {
    const inner = slot.querySelector<HTMLElement>(":scope > .slot-inner, :scope > .box-inner")!;
    const slideEl = slot.closest<HTMLElement>(".slide");
    const slide = Number(slideEl?.dataset.index ?? -1);
    const name = slot.dataset.slot ?? `box-${slot.dataset.box ?? ""}`;
    const group = slot.dataset.fitGroup || undefined;
    if (slot.dataset.fit !== "shrink") {
      setScale(slot, 1);
      results.push({ slide, slot: name, scale: 1, overflow: overflows(slot, inner), group });
      continue;
    }
    const fixed = baked?.[`${slide}/${name}`];
    if (fixed !== undefined) {
      // baked (already includes fit-group): apply, only check
      setScale(slot, fixed);
      results.push({ slide, slot: name, scale: fixed, overflow: overflows(slot, inner), group });
      continue;
    }
    const min = Number(slot.dataset.minScale ?? "0.5");
    const r = fitSlot(slot, inner, Number.isFinite(min) ? min : 0.5);
    results.push({ slide, slot: name, ...r, group });
  }

  // fit-group: align every slot of the group to the smallest scale
  const groups = new Map<string, number>();
  for (const r of results) if (r.group) groups.set(r.group, Math.min(groups.get(r.group) ?? 1, r.scale));
  if (groups.size) {
    results.forEach((r, i) => {
      if (!r.group) return;
      const s = groups.get(r.group)!;
      if (s !== r.scale) {
        r.scale = s;
        setScale(slots[i]!, s);
      }
    });
  }

  results.forEach((r, i) => {
    const slot = slots[i]!;
    slot.classList.toggle("is-overflowing", r.overflow);
    if (r.overflow) {
      const box = slot.classList.contains("box");
      warnings.push({
        code: box ? "box-overflow" : "overflow",
        message: box
          ? `slide ${r.slide + 1}: ${boxLabel(slot)} content overflows its height${slot.dataset.fit === "shrink" ? ` even at scale ${r.scale}` : " (fit=shrink to shrink it)"}`
          : `slide ${r.slide + 1}: slot "${r.slot}" overflows even at scale ${r.scale}`,
        slide: r.slide,
        slot: r.slot,
      });
    }
  });
  return results;
}

// ---------------------------------------------------------------------------
// boxes (design §6.2 / §6.3)
// ---------------------------------------------------------------------------

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function boxLabel(box: HTMLElement): string {
  const src = box.dataset.src;
  return src ? `box (${src})` : `box ${Number(box.dataset.box ?? 0) + 1}`;
}

/** Rect in the slide's logical px (the stage transform divided out). */
function logicalRect(el: Element, slide: HTMLElement): Rect {
  const s = slide.getBoundingClientRect();
  const k = slide.offsetWidth / (s.width || 1);
  const r = el.getBoundingClientRect();
  return { left: (r.left - s.left) * k, top: (r.top - s.top) * k, right: (r.right - s.left) * k, bottom: (r.bottom - s.top) * k };
}

const intersects = (a: Rect, b: Rect, tol = 0.5) =>
  a.left < b.right - tol && b.left < a.right - tol && a.top < b.bottom - tol && b.top < a.bottom - tol;

function slotsOf(slide: HTMLElement, box: HTMLElement, boxRect: Rect): HTMLElement[] {
  const all = [...slide.querySelectorAll<HTMLElement>(":scope > .slide-content > .slot")];
  const target = box.dataset.target;
  if (target) return all.filter((s) => s.dataset.slot === target);
  return all.filter((s) => intersects(logicalRect(s, slide), boxRect));
}

/**
 * `reserve`: pad the side of each overlapped slot (or `target`) so its text clears the box.
 * Several boxes on the same side of a slot: the one reaching furthest in wins (max).
 * `wrap` with anchor=bottom: size the spacer so the box ends `y` above the slot's bottom.
 */
function layoutBoxes(root: HTMLElement, warnings: RenderWarning[]) {
  for (const slide of root.querySelectorAll<HTMLElement>(":scope > .slide")) {
    const pads = new Map<HTMLElement, Record<string, number>>();
    for (const box of slide.querySelectorAll<HTMLElement>(".box-placed[data-reserve]")) {
      const side = box.dataset.reserve!;
      const b = logicalRect(box, slide);
      const gap = parseFloat(getComputedStyle(box).getPropertyValue("--box-gap")) || 0;
      const targets = slotsOf(slide, box, b);
      // footnotes reserve their height wherever they are; nothing to warn about when no slot reaches down
      if (!targets.length && !box.classList.contains("slide-footnotes")) {
        warnings.push({ code: "box-reserve", message: `slide ${Number(slide.dataset.index) + 1}: ${boxLabel(box)} reserves space but overlaps no slot`, slide: Number(slide.dataset.index) });
      }
      for (const slot of targets) {
        const r = logicalRect(slot, slide);
        const need = side === "right" ? r.right - b.left : side === "left" ? b.right - r.left : side === "top" ? b.bottom - r.top : r.bottom - b.top;
        const p = pads.get(slot) ?? {};
        p[side] = Math.max(p[side] ?? 0, need + gap);
        pads.set(slot, p);
      }
    }
    for (const [slot, p] of pads) {
      for (const [side, v] of Object.entries(p)) {
        const prop = `padding${side[0]!.toUpperCase()}${side.slice(1)}` as "paddingLeft";
        slot.style[prop] = `${Math.max(0, Math.round(v))}px`;
      }
    }
  }
  sizeWrapSpacers(root);
}

function sizeWrapSpacers(root: HTMLElement) {
  for (const spacer of root.querySelectorAll<HTMLElement>(".wrap-spacer[data-anchor=bottom]")) {
    const box = spacer.nextElementSibling as HTMLElement | null;
    const slot = spacer.closest<HTMLElement>(".slot");
    if (!box || !slot) continue;
    const cs = getComputedStyle(slot);
    const avail = slot.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    const y = Number(spacer.dataset.y ?? 0);
    const mb = parseFloat(getComputedStyle(box).marginBottom) || 0;
    spacer.style.height = `${Math.max(0, avail - box.offsetHeight - mb - y)}px`;
  }
}

/**
 * `frame=#id` (design §6.2): after fit, put the box in a `.box-frame` laid over the element with
 * that id, so its `x y w h anchor` (and %) work against the element as against any frame. For an
 * image, or a figure / media box holding one, the frame is the area the picture covers (not the
 * letterboxed element box of `object-fit: contain`).
 */
function frameBoxesToElements(root: HTMLElement, warnings: RenderWarning[]) {
  for (const slide of root.querySelectorAll<HTMLElement>(":scope > .slide")) {
    const layer = slide.querySelector<HTMLElement>(":scope > .slide-boxes");
    if (!layer) continue;
    for (const box of [...layer.querySelectorAll<HTMLElement>(':scope > .box-placed[data-frame^="#"]')]) {
      const id = box.dataset.frame!.slice(1);
      const target = [...slide.querySelectorAll<HTMLElement>(`#${CSS.escape(id)}`)].find((el) => el !== box && !box.contains(el));
      if (!target) {
        warnings.push({ code: "box-frame-missing", message: `slide ${Number(slide.dataset.index) + 1}: ${boxLabel(box)}: no element #${id} on the slide; placed against the slide`, slide: Number(slide.dataset.index) });
        continue;
      }
      const r = pictureRect(target, slide) ?? logicalRect(target, slide);
      const frame = document.createElement("div");
      frame.className = "box-frame";
      frame.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.right - r.left}px;height:${r.bottom - r.top}px`;
      layer.insertBefore(frame, box);
      frame.append(box);
    }
  }
}

/** The area an image draws in (object-fit contain / cover, object-position, object-view-box). */
function pictureRect(target: HTMLElement, slide: HTMLElement): Rect | undefined {
  const img = target instanceof HTMLImageElement ? target : target.matches("[data-figure], .box[data-media]") ? target.querySelector("img") : null;
  if (!img || !img.naturalWidth || !img.naturalHeight) return undefined;
  const b = logicalRect(img, slide);
  const bw = b.right - b.left;
  const bh = b.bottom - b.top;
  const cs = getComputedStyle(img);
  let nw = img.naturalWidth;
  let nh = img.naturalHeight;
  const view = /inset\(([^)]*)\)/.exec(cs.getPropertyValue("object-view-box"));
  if (view) {
    const [t = 0, r = t, bo = t, l = r] = view[1]!.split(/\s+/).map((v) => parseFloat(v) / 100);
    nw *= 1 - l - r;
    nh *= 1 - t - bo;
  }
  const fit = cs.objectFit;
  if (fit === "fill" || fit === "cover") return b;
  const s = fit === "none" ? 1 : Math.min(bw / nw, bh / nh, fit === "scale-down" ? 1 : Infinity);
  const rw = nw * s;
  const rh = nh * s;
  const [px = "50%", py = "50%"] = cs.objectPosition.split(/\s+/);
  const at = (v: string, free: number) => (v.endsWith("%") ? (free * parseFloat(v)) / 100 : parseFloat(v) || 0);
  const ox = at(px, bw - rw);
  const oy = at(py, bh - rh);
  return { left: b.left + ox, top: b.top + oy, right: b.left + ox + rw, bottom: b.top + oy + rh };
}

/** Overlay boxes over slot text (§6.3), and boxes that leave the slide. */
function detectOverlaps(root: HTMLElement, warnings: RenderWarning[]) {
  for (const slide of root.querySelectorAll<HTMLElement>(":scope > .slide")) {
    const n = Number(slide.dataset.index);
    const W = slide.offsetWidth;
    const H = slide.offsetHeight;
    for (const box of slide.querySelectorAll<HTMLElement>(".box-placed")) {
      if (box.parentElement?.closest(".box")) continue; // positioned inside another box
      const b = logicalRect(box, slide);
      if (box.dataset.frame !== "slide" && (b.left < -1 || b.top < -1 || b.right > W + 1 || b.bottom > H + 1)) {
        warnings.push({ code: "box-outside", message: `slide ${n + 1}: ${boxLabel(box)} extends past the slide`, slide: n });
      }
      if (box.dataset.overlap === "allow") continue;
      const hit = new Set<string>();
      for (const slot of slide.querySelectorAll<HTMLElement>(":scope > .slide-content > .slot")) {
        if (!intersects(logicalRect(slot, slide), b)) continue;
        if (textHits(slot, slide, b)) hit.add(slot.dataset.slot ?? "");
      }
      box.classList.toggle("is-overlapping", hit.size > 0);
      if (hit.size) {
        warnings.push({
          code: "box-overlap",
          message: `slide ${n + 1}: ${boxLabel(box)} overlaps text in slot ${[...hit].map((s) => `"${s}"`).join(", ")} (reserve / wrap, or overlap=allow)`,
          slide: n,
        });
      }
    }
  }
}

function textHits(slot: HTMLElement, slide: HTMLElement, b: Rect): boolean {
  const s = slide.getBoundingClientRect();
  const k = slide.offsetWidth / (s.width || 1);
  const walker = document.createTreeWalker(slot, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.nodeValue?.trim()) continue;
    if (t.parentElement?.closest(".box")) continue;
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) {
      const lr = { left: (r.left - s.left) * k, top: (r.top - s.top) * k, right: (r.right - s.left) * k, bottom: (r.bottom - s.top) * k };
      if (intersects(lr, b, 1)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// fonts & images
// ---------------------------------------------------------------------------

const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-monospace", "ui-sans-serif", "ui-serif", "math", "emoji"]);

function firstFamily(fontFamily: string): string | undefined {
  for (const part of fontFamily.split(",")) {
    const f = part.trim().replace(/^['"]|['"]$/g, "");
    if (f) return f;
  }
  return undefined;
}

/**
 * Make sure every (family, weight, style) actually used is loaded for the characters it renders.
 * `document.fonts.ready` alone is not enough with unicode-range subsets.
 */
/**
 * Whether an installed font family is available: text drawn with `"family", <generic>` differs from
 * `<generic>` for at least one generic family (a missing family falls back to the generic one).
 */
function isFontInstalled(family: string): boolean {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return true;
  const sample = "mmmmmmmmmmlli WW 0123 あア漢字";
  for (const generic of ["monospace", "serif", "sans-serif"]) {
    ctx.font = `72px ${generic}`;
    const base = ctx.measureText(sample).width;
    ctx.font = `72px ${JSON.stringify(family)}, ${generic}`;
    if (ctx.measureText(sample).width !== base) return true;
  }
  return false;
}

async function loadUsedFonts(root: HTMLElement, warnings: RenderWarning[], systemFonts: string[] = []) {
  await document.fonts.ready;
  const used = new Map<string, { family: string; chars: Set<string>; slide: number }>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue ?? "";
    if (!text.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest(".notes")) continue;
    const cs = getComputedStyle(el);
    const family = firstFamily(cs.fontFamily);
    if (!family) continue;
    const key = `${cs.fontStyle} ${cs.fontWeight} 16px "${family}"`;
    let entry = used.get(key);
    if (!entry) {
      entry = { family, chars: new Set(), slide: Number(el.closest<HTMLElement>(".slide")?.dataset.index ?? -1) };
      used.set(key, entry);
    }
    for (const ch of text) if (!/\s/.test(ch)) entry.chars.add(ch);
  }

  const bundled = new Set<string>();
  document.fonts.forEach((f) => bundled.add(f.family.replace(/^['"]|['"]$/g, "")));
  const system = new Set(systemFonts);
  const checked = new Set<string>();

  await Promise.all(
    [...used].map(async ([font, { family, chars, slide }]) => {
      if (GENERIC.has(family)) return;
      if (system.has(family)) {
        if (!checked.has(family)) {
          checked.add(family);
          if (!isFontInstalled(family)) {
            warnings.push({ code: "font-system-missing", message: `font "${family}" (fonts: system) is not installed on this machine; a fallback font is used`, slide });
          }
        }
        return;
      }
      if (!bundled.has(family)) {
        warnings.push({ code: "font-not-bundled", message: `font "${family}" is not bundled (system font fallback); bundle it, or declare an installed font in the theme with \`fonts: - { system: "${family}" }\``, slide });
        return;
      }
      const text = [...chars].join("");
      try {
        await document.fonts.load(font, text);
      } catch (e) {
        warnings.push({ code: "font-not-loaded", message: `failed to load ${font}: ${String(e)}`, slide });
        return;
      }
      if (!document.fonts.check(font, text)) {
        warnings.push({ code: "font-not-loaded", message: `font not loaded: ${font}`, slide });
      }
    }),
  );
}

async function decodeAllImages(root: HTMLElement, warnings: RenderWarning[]) {
  const imgs = [...root.querySelectorAll("img")];
  await Promise.all(
    imgs.map(async (img) => {
      img.loading = "eager";
      try {
        await img.decode();
      } catch {
        const slide = Number(img.closest<HTMLElement>(".slide")?.dataset.index ?? -1);
        warnings.push({ code: "image-failed", message: `image failed to load: ${img.getAttribute("src")}`, slide });
      }
    }),
  );
}

// ---------------------------------------------------------------------------
// plugin clients
// ---------------------------------------------------------------------------

/** Mirrors ClientDefinition in @slider/core (the renderer has no runtime dependency on it). */
interface PluginClient {
  selector: string;
  mount?(el: HTMLElement, ctx: ClientContext): void | Promise<void>;
  measure?(el: HTMLElement, ctx: ClientContext): void | Promise<void>;
}

interface ClientContext {
  slide: number;
  mode: string;
  warn(code: string, message: string): void;
}

interface LoadedClient {
  name: string;
  client: PluginClient;
}

async function loadClients(config: RendererConfig, warnings: RenderWarning[]): Promise<LoadedClient[]> {
  const out = await Promise.all(
    (config.plugins ?? []).map(async (p): Promise<LoadedClient | undefined> => {
      // Inline sources (static build) go through a blob URL: import() of file:// is blocked.
      const url = p.url ?? URL.createObjectURL(new Blob([p.source ?? ""], { type: "text/javascript" }));
      try {
        const mod = (await import(/* @vite-ignore */ url)) as { default?: PluginClient };
        if (!mod.default || typeof mod.default.selector !== "string") throw new Error("no default-exported client");
        return { name: p.name, client: mod.default };
      } catch (e) {
        warnings.push({ code: "plugin-client", message: `plugin "${p.name}": client failed to load: ${String(e)}` });
        return undefined;
      } finally {
        if (!p.url) URL.revokeObjectURL(url);
      }
    }),
  );
  return out.filter((c): c is LoadedClient => !!c);
}

/** Run one hook of every client on its elements. Errors become warnings; never rejects. */
async function runClients(
  phase: "mount" | "measure",
  clients: LoadedClient[],
  root: HTMLElement,
  mode: string,
  warnings: RenderWarning[],
) {
  const tasks: Promise<void>[] = [];
  for (const { name, client } of clients) {
    const hook = client[phase];
    if (!hook) continue;
    for (const el of root.querySelectorAll<HTMLElement>(client.selector)) {
      const slide = Number(el.closest<HTMLElement>(".slide")?.dataset.index ?? -1);
      const ctx: ClientContext = { slide, mode, warn: (code, message) => warnings.push({ code, message, slide }) };
      tasks.push(
        (async () => {
          try {
            await hook.call(client, el, ctx);
          } catch (e) {
            warnings.push({ code: "plugin-client", message: `plugin "${name}" ${phase} failed: ${String(e)}`, slide });
          }
        })(),
      );
    }
  }
  await Promise.all(tasks);
}

// ---------------------------------------------------------------------------
// viewer
// ---------------------------------------------------------------------------

interface SyncMessage {
  type: "hello" | "goto" | "blank";
  from: string;
  index?: number;
  step?: number;
  on?: boolean;
}

function start(): SliderApi {
  const config = readConfig();
  const params = new URLSearchParams(location.search);
  const mode = params.get("mode") ?? "present";
  const embedded = params.get("embed") === "app";
  const html = document.documentElement;
  html.classList.add(`mode-${mode}`);
  if (embedded) html.classList.add("is-embedded");

  const stage = document.querySelector<HTMLElement>(".slider-stage");
  if (!stage) throw new Error("slider: .slider-stage not found");
  const slides = [...stage.querySelectorAll<HTMLElement>(":scope > .slide")];
  // Hidden slides only reach the page in dev preview (includeHidden), where they are navigable.
  const list = config.dev ? slides : slides.filter((s) => !s.classList.contains("is-hidden"));

  let view: View = "single";
  let index = -1;
  let step = 0;
  /** Where the stage is fitted: the window, or a box (presenter) */
  let viewport: () => { width: number; height: number } = () => ({ width: window.innerWidth, height: window.innerHeight });

  const rescale = () => {
    if (view !== "single") {
      stage.style.transform = "";
      return;
    }
    const { width, height } = config.size;
    const box = viewport();
    const s = Math.min(box.width / width, box.height / height);
    const x = (box.width - width * s) / 2;
    const y = (box.height - height * s) / 2;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  };

  // ---- sync between windows (audience ⇄ presenter) ---------------------------
  const self = Math.random().toString(36).slice(2);
  let channel: BroadcastChannel | undefined;
  if (mode !== "export" && !embedded && typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(`slider:${location.pathname}`);
    } catch {
      channel = undefined; // e.g. opaque origins
    }
  }
  const post = (m: Omit<SyncMessage, "from">) => channel?.postMessage({ ...m, from: self });

  const stepsAt = (i: number) => (list[i] ? stepsOf(list[i]) : 0);

  const goto = (i: number, s = 0, remote = false, summary = false) => {
    if (list.length === 0) return;
    const next = Math.max(0, Math.min(list.length - 1, Math.trunc(i) || 0));
    const max = stepsAt(next);
    const st = s === Infinity ? max : Math.max(0, Math.min(max, Math.trunc(s) || 0));
    for (const el of slides) el.classList.remove("is-current");
    const slide = list[next]!;
    slide.classList.add("is-current");
    applyStep(slide, st, { summary });
    const changed = next !== index || st !== step;
    index = next;
    step = st;
    if (mode !== "export") history.replaceState(null, "", location.pathname + location.search + formatPosition(index, step));
    if (!changed) return;
    if (!remote) post({ type: "goto", index, step });
    window.dispatchEvent(new CustomEvent<SlideChangeDetail>("slider:slidechange", { detail: { index, step, steps: max, slide } }));
  };
  const next = () => {
    if (step < stepsAt(index)) goto(index, step + 1);
    else if (index < list.length - 1) goto(index + 1, 0);
  };
  const prev = () => {
    if (step > 0) goto(index, step - 1);
    else if (index > 0) goto(index - 1, Infinity);
  };

  channel?.addEventListener("message", (e: MessageEvent<SyncMessage>) => {
    const m = e.data;
    if (!m || m.from === self) return;
    if (m.type === "hello") {
      post({ type: "goto", index, step });
      if (controls?.blank()) post({ type: "blank", on: true });
    } else if (m.type === "goto" && typeof m.index === "number") goto(m.index, m.step ?? 0, true);
    else if (m.type === "blank") controls?.setBlank(!!m.on, true);
  });

  // "all" view: one page per slide (PDF). With steps=all, step clones are inserted before each slide.
  // "handout": every slide at its last step, followed by its notes (print.ts).
  let clones: HTMLElement[] = [];
  let undoView: (() => void)[] = [];
  const setView = (v: View, opts: ViewOptions = {}) => {
    for (const c of clones) c.remove();
    clones = [];
    for (const f of undoView.reverse()) f();
    undoView = [];
    view = v;
    const paged = v === "all" || v === "handout";
    html.classList.toggle("view-all", paged);
    html.classList.toggle("view-handout", v === "handout");
    if (paged) {
      const keep = opts.slides ? new Set(opts.slides) : undefined;
      const shown = list.filter((_, i) => !keep || keep.has(i));
      for (const el of list) {
        if (shown.includes(el)) continue;
        el.classList.add("is-excluded");
        undoView.push(() => el.classList.remove("is-excluded"));
      }
      for (const el of shown) {
        const n = stepsOf(el);
        if (v === "all" && opts.steps === "all") {
          for (let k = 0; k < n; k++) {
            const c = el.cloneNode(true) as HTMLElement;
            c.removeAttribute("id");
            for (const x of c.querySelectorAll("[id]")) x.removeAttribute("id");
            c.classList.add("is-step-clone");
            applyStep(c, k);
            el.before(c);
            clones.push(c);
          }
        }
        // one page per slide: the slide as a whole; with steps=all the last page is the last step
        applyStep(el, n, { summary: !(v === "all" && opts.steps === "all") });
      }
      if (v === "handout") {
        undoView.push(startHandout(stage, shown.map((el) => ({ el, number: list.indexOf(el) + 1 })), list.length, config.size));
      }
      if (opts.outline) {
        // pages in order: the step clones come first, so a slide's bookmark points at its step 0
        const pages = [...stage.querySelectorAll<HTMLElement>(":scope > .slide")].filter((s) => clones.includes(s) || shown.includes(s));
        undoView.push(markOutline(pages, opts.outline));
      }
    } else if (index >= 0) {
      applyStep(list[index]!, step);
    }
    rescale();
  };

  const openPresenter = () => {
    const url = new URL(location.href);
    url.searchParams.set("mode", "presenter");
    url.hash = formatPosition(index, step);
    return window.open(url.href, "slider-presenter", "popup=yes,width=1400,height=860");
  };

  const initial = parsePosition(location.hash);
  // every slide starts fully revealed (what you see when coming back to it)
  for (const el of list) applyStep(el, stepsOf(el), { summary: true });
  goto(initial?.index ?? 0, initial?.step ?? 0, true);
  setView((params.get("view") as View | null) ?? "single");
  window.addEventListener("resize", rescale);

  // overview, go to, fullscreen, blackout, swipe (not in the editor's preview: the editor drives it)
  let controls: Controls | undefined;
  if (mode !== "export" && !embedded) {
    controls = startControls({
      html,
      stage,
      list,
      size: config.size,
      position: () => ({ index, step }),
      goto: (i, s) => goto(i, s),
      next,
      prev,
      rescale,
      postBlank: (on) => post({ type: "blank", on }),
      presenter: mode === "presenter",
    });
  }

  if (mode !== "export") {
    window.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (controls?.key(e)) {
        e.preventDefault();
        return;
      }
      switch (e.key) {
        case "ArrowRight":
        case "PageDown":
        case " ":
        case "Enter":
          next();
          break;
        case "ArrowLeft":
        case "PageUp":
        case "Backspace":
          prev();
          break;
        case "ArrowDown":
          goto(index + 1, 0);
          break;
        case "ArrowUp":
          goto(index - 1, Infinity);
          break;
        case "Home":
          goto(0, 0);
          break;
        case "End":
          goto(list.length - 1, Infinity);
          break;
        case "p":
          if (mode === "presenter") return;
          openPresenter();
          break;
        default:
          return;
      }
      e.preventDefault();
    });
    window.addEventListener("hashchange", () => {
      const p = parsePosition(location.hash);
      if (p) goto(p.index, p.step);
    });
  }

  const ready = (async (): Promise<ReadyResult> => {
    const warnings: RenderWarning[] = [];
    const clients = loadClients(config, warnings);
    await loadUsedFonts(stage, warnings, config.systemFonts ?? []);
    await decodeAllImages(stage, warnings);
    // mount after fonts (clients may measure text, e.g. diagram layout); before fit
    // clients may add data-step elements (e.g. diagram connectors): re-apply the step state
    const reapplySteps = () => {
      for (const el of list) {
        if (el === list[index] && view === "single") applyStep(el, step);
        else applyStep(el, stepsOf(el), { summary: true });
      }
    };
    await runClients("mount", await clients, stage, mode, warnings);
    reapplySteps();
    layoutBoxes(stage, warnings);
    measureFigures(stage);
    const fitScales = runFit(stage, warnings, config.fit);
    sizeWrapSpacers(stage); // the box's caption may have shrunk with the slot
    await runClients("measure", await clients, stage, mode, warnings);
    reapplySteps();
    frameBoxesToElements(stage, warnings);
    detectOverlaps(stage, warnings);
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    const result = { fitScales, warnings };
    for (const w of warnings) console.warn(`[slider] ${w.code}: ${w.message}`);
    window.__sliderReady = result;
    html.classList.add("is-ready");
    return result;
  })();

  if (mode === "presenter") {
    startPresenter({
      config,
      stage,
      list,
      ready,
      position: () => ({ index, step }),
      stepsAt,
      setViewport: (f) => {
        viewport = f;
        rescale();
      },
    });
  }

  if (config.dev && mode !== "export") {
    startDev(config.dev, {
      ready,
      current: () => index,
      gotoIndex: (n) => goto(list.findIndex((s) => Number(s.dataset.index) === n), 0),
      slides: list,
      overlay: mode !== "presenter" && !embedded,
      liveReload: !embedded,
    });
  }

  post({ type: "hello" });

  return {
    config,
    mode,
    ready,
    current: () => index,
    step: () => step,
    steps: (i?: number) => stepsAt(i ?? index),
    count: () => list.length,
    goto: (i, s, o) => goto(i, s, false, !!o?.summary),
    next,
    prev,
    setView,
    openPresenter,
  };
}

window.slider = start();
