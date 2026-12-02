/**
 * The preview: the deck page itself (`/?embed=app`) in an iframe — the same page, renderer and
 * serving code as `slider dev` and export (design principle 3).
 *
 * Reloads are double-buffered: the new page loads in a hidden iframe and replaces the visible
 * one once `slider.ready` resolves, so editing does not flash.
 */
import { formatPosition, parseSrc, type Anchor, type SrcRef } from "./source.js";
import type { PreviewApi, RenderWarning } from "./protocol.js";
import { BoxDrag, type BoxDragHooks } from "./boxdrag.js";

export interface PreviewHooks {
  /** Click on an element with a source position */
  onJump(src: SrcRef, slide: number): void;
  /** Slide or step changed inside the preview (not by `goto`) */
  onNavigate(slide: number, step: number): void;
  /** A page finished rendering (warnings of `slider.ready`) */
  onReady(warnings: RenderWarning[], ok: boolean): void;
  /** Keyboard shortcuts pressed inside the preview */
  onKey(e: KeyboardEvent): boolean;
  /** Dragging / resizing placed boxes (design §9) */
  boxes: BoxDragHooks;
}

const READY_TIMEOUT = 8000;

/** Styles the editor adds to the preview document (hover outline for click-to-source). */
const PREVIEW_CSS = `
html.is-embedded [data-src]:hover { outline: 2px solid rgba(110, 64, 201, 0.45); outline-offset: 2px; cursor: pointer; }
html.is-embedded .slide[data-src]:hover { outline: none; }
html.is-embedded .sl-step-hl, html.is-embedded .sl-step-hl:hover { outline: 3px solid rgba(250, 204, 21, 0.95); outline-offset: -3px; background-color: rgba(250, 204, 21, 0.12); }
`;

export class Preview {
  private frame: HTMLIFrameElement | undefined;
  private pending: HTMLIFrameElement | undefined;
  private programmatic = 0;
  private generation = 0;
  private boxDrag: BoxDrag | undefined;

  constructor(
    private host: HTMLElement,
    private hooks: PreviewHooks,
  ) {}

  private api(f = this.frame): PreviewApi | undefined {
    return (f?.contentWindow as (Window & { slider?: PreviewApi }) | null)?.slider;
  }

  position(): { slide: number; step: number } | undefined {
    const api = this.api();
    return api ? { slide: api.current(), step: api.step() } : undefined;
  }

  /** Load (or reload) the deck page, keeping the current position. */
  reload() {
    const gen = ++this.generation;
    this.pending?.remove();
    const pos = this.position();
    const f = document.createElement("iframe");
    f.className = "preview-frame is-loading";
    f.title = "preview";
    f.src = `/?embed=app${pos ? formatPosition(pos.slide, pos.step) : ""}`;
    this.pending = f;
    this.host.append(f);
    f.addEventListener("load", async () => {
      const api = this.api(f);
      let warnings: RenderWarning[] = [];
      let ok = !!api;
      if (api) {
        try {
          warnings = (await Promise.race([api.ready, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), READY_TIMEOUT))])).warnings;
        } catch {
          ok = false;
        }
      }
      if (gen !== this.generation) return; // superseded by a newer reload
      this.attach(f);
      const old = this.frame;
      this.frame = f;
      this.pending = undefined;
      f.classList.remove("is-loading");
      old?.remove();
      this.hooks.onReady(warnings, ok);
    }, { once: true });
  }

  private attach(f: HTMLIFrameElement) {
    const doc = f.contentDocument;
    const win = f.contentWindow;
    if (!doc || !win) return;
    const style = doc.createElement("style");
    style.textContent = PREVIEW_CSS;
    doc.head?.append(style);
    // keeps the selected box across reloads (it is found again by its data-src)
    this.boxDrag = new BoxDrag(doc, this.hooks.boxes, this.boxDrag?.selectedSrc);
    doc.addEventListener("click", (e) => {
      const el = (e.target as Element | null)?.closest?.("[data-src]");
      const src = parseSrc(el?.getAttribute("data-src"));
      if (!el || !src) return;
      const slideEl = el.closest(".slide");
      const slides = [...doc.querySelectorAll(".slider-stage > .slide")];
      this.hooks.onJump(src, slideEl ? slides.indexOf(slideEl) : -1);
    });
    doc.addEventListener("keydown", (e) => {
      if (this.hooks.onKey(e)) e.preventDefault();
    });
    win.addEventListener("slider:slidechange", (e) => {
      if (this.programmatic) return;
      const d = (e as CustomEvent<{ index: number; step: number }>).detail;
      this.hooks.onNavigate(d.index, d.step);
    });
  }

  /** Elements with a source position, in document order */
  anchors(): Anchor[] {
    const doc = this.frame?.contentDocument;
    if (!doc) return [];
    const slides = [...doc.querySelectorAll(".slider-stage > .slide")];
    const out: Anchor[] = [];
    slides.forEach((s, i) => {
      const own = parseSrc(s.getAttribute("data-src"));
      if (own) out.push({ src: own, slide: i });
      for (const el of s.querySelectorAll("[data-src]")) {
        if (el.closest(".notes")) continue;
        const src = parseSrc(el.getAttribute("data-src"));
        if (src) out.push({ src, slide: i });
      }
    });
    return out;
  }

  /** Go to a position even on the current slide (step bar, step gutter); no onNavigate. */
  show(slide: number, step: number) {
    const api = this.api();
    if (!api) return;
    this.programmatic++;
    try {
      api.goto(slide, step);
    } finally {
      this.programmatic--;
    }
  }

  /**
   * Outline what changes at `step` of `slide` (design §9): elements revealed at it
   * (`data-step`), hidden again (`data-step-until`) and code blocks whose highlight moves.
   * `undefined` clears the outline.
   */
  highlightStep(slide: number, step: number | undefined) {
    const doc = this.frame?.contentDocument;
    if (!doc) return;
    for (const el of doc.querySelectorAll(".sl-step-hl")) el.classList.remove("sl-step-hl");
    if (step === undefined || step < 1) return;
    const s = doc.querySelectorAll(".slider-stage > .slide")[slide];
    if (!s) return;
    // a swap layer's until is the next layer's step: that one is outlined instead
    const sel = `[data-step="${step}"], :not(.swap-layer)[data-step-until="${step}"], [data-step-seq~="${step}"]`;
    for (const el of s.querySelectorAll(sel)) if (!el.closest(".notes")) el.classList.add("sl-step-hl");
  }

  goto(slide: number, step = Infinity) {
    const api = this.api();
    if (!api || slide === api.current()) return;
    this.programmatic++;
    try {
      api.goto(slide, step);
    } finally {
      this.programmatic--;
    }
  }
}
