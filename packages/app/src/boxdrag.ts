/**
 * Dragging and resizing placed boxes in the preview (design §9).
 *
 * Runs on the preview iframe's document (same origin). A pointer drag moves the element live
 * (inline styles only); on release the new placement is handed to the editor as attribute
 * changes, which rewrites the box's `{...}` in the source. Saving rebuilds the page, so the
 * live styles never outlive the drag for long.
 *
 * - Free boxes (`x y`, any anchor / frame): move and resize, smart guides (slide, content
 *   area, slots, grid lines, other boxes), values rounded to 8px unless snapped to a guide
 * - Grid boxes (`col` / `row`): snap to cells, write `col` / `row`
 * - Wrap boxes: `y` is free, the side follows the slot half the box is over; resize `w` / `h`
 *
 * Alt disables snapping, Escape cancels a drag.
 */
import {
  diffAttrs,
  fmtCells,
  fmtLen,
  lenPx,
  nearestTrack,
  parseAnchor,
  parseCells,
  parseLen,
  placeFromRect,
  rectFromPlace,
  snapAxis,
  tracksOf,
  type Size,
  type Track,
  type Unit,
} from "./boxedit.js";
import { parseSrc, type SrcRef } from "./source.js";

export interface BoxDragHooks {
  /** The box's current attributes from the source; undefined = not editable (e.g. from a component) */
  attrs(src: SrcRef): Promise<Record<string, string> | undefined>;
  /** Apply attribute changes (null = remove) to the box at `src` */
  edit(src: SrcRef, changes: Record<string, string | null>): void;
}

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const DRAG_START = 3; // screen px before a press becomes a drag
const SNAP = 6; // screen px
const MIN = 16; // logical px

export const BOX_EDIT_CSS = `
html.is-embedded .box-placed[data-src], html.is-embedded .box-wrap[data-src] { cursor: move; }
html.is-embedded .box-placed[data-src] img, html.is-embedded .box-wrap[data-src] img { -webkit-user-drag: none; }
html.is-embedded.sl-dragging, html.is-embedded.sl-dragging * { cursor: grabbing !important; user-select: none !important; }
.sl-edit { position: absolute; inset: 0; pointer-events: none; z-index: 2147483000; }
.sl-sel { position: absolute; outline: var(--sl-px) solid #6e40c9; outline-offset: 0; }
.sl-sel.is-locked { outline-style: dashed; outline-color: #888; }
.sl-handle { position: absolute; width: calc(var(--sl-px) * 10); height: calc(var(--sl-px) * 10); margin: calc(var(--sl-px) * -5) 0 0 calc(var(--sl-px) * -5);
  background: #fff; border: var(--sl-px) solid #6e40c9; border-radius: calc(var(--sl-px) * 2); pointer-events: auto; }
.sl-sel.is-locked .sl-handle { display: none; }
.sl-handle[data-h=nw], .sl-handle[data-h=se] { cursor: nwse-resize; }
.sl-handle[data-h=ne], .sl-handle[data-h=sw] { cursor: nesw-resize; }
.sl-handle[data-h=n], .sl-handle[data-h=s] { cursor: ns-resize; }
.sl-handle[data-h=e], .sl-handle[data-h=w] { cursor: ew-resize; }
.sl-guide { position: absolute; background: #e5398f; }
.sl-cell { position: absolute; background: rgba(110, 64, 201, 0.12); outline: var(--sl-px) dashed rgba(110, 64, 201, 0.6); }
.sl-label { position: absolute; transform: translateY(-100%); font: calc(var(--sl-px) * 12) / 1.4 ui-monospace, monospace; color: #fff;
  background: #6e40c9; padding: 0 calc(var(--sl-px) * 4); white-space: nowrap; border-radius: calc(var(--sl-px) * 2); }
`;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Rect in the slide's logical px (the stage transform divided out). */
function logicalRect(el: Element, slide: HTMLElement): Rect {
  const s = slide.getBoundingClientRect();
  const k = slide.offsetWidth / (s.width || 1);
  const r = el.getBoundingClientRect();
  return { left: (r.left - s.left) * k, top: (r.top - s.top) * k, right: (r.right - s.left) * k, bottom: (r.bottom - s.top) * k };
}

/** Logical px per screen px. */
const scaleOf = (slide: HTMLElement) => slide.offsetWidth / (slide.getBoundingClientRect().width || 1);

const isEditable = (el: Element): el is HTMLElement =>
  "dataset" in el && (el.classList.contains("box-placed") || el.classList.contains("box-wrap")) && !!el.getAttribute("data-src") && !el.closest(".notes");

interface Drag {
  box: HTMLElement;
  slide: HTMLElement;
  src: SrcRef;
  handle?: Handle;
  x0: number;
  y0: number;
  k: number;
  started: boolean;
  attrs?: Record<string, string> | null; // null = not editable
  style: string | null;
  spacerStyle: string | null;
  apply?: (dx: number, dy: number, free: boolean) => Record<string, string | null>;
  changes?: Record<string, string | null>;
}

export class BoxDrag {
  private selected: HTMLElement | undefined;
  private layer: HTMLElement | undefined;
  private drag: Drag | undefined;
  private swallowClick = false;

  constructor(
    private doc: Document,
    private hooks: BoxDragHooks,
    /** `data-src` of the box to select again after a reload */
    public selectedSrc?: string,
  ) {
    const style = doc.createElement("style");
    style.textContent = BOX_EDIT_CSS;
    doc.head?.append(style);
    doc.addEventListener("pointerdown", (e) => this.down(e));
    doc.addEventListener("pointermove", (e) => this.move(e));
    doc.addEventListener("pointerup", (e) => this.up(e));
    doc.addEventListener("pointercancel", () => this.cancel());
    // an image's native drag would cancel the pointer drag
    doc.addEventListener("dragstart", (e) => {
      if ([...ancestors(e.target as Element | null)].some(isEditable)) e.preventDefault();
    });
    // a drag must not also jump to the source (the preview's click handler)
    doc.addEventListener(
      "click",
      (e) => {
        if (!this.swallowClick) return;
        this.swallowClick = false;
        e.stopImmediatePropagation();
        e.preventDefault();
      },
      true,
    );
    doc.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.drag?.started) this.cancel();
      else if (this.selected) this.select(undefined);
      else return;
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
    doc.defaultView?.addEventListener("resize", () => this.render());
    doc.defaultView?.addEventListener("slider:slidechange", () => {
      if (this.selected && !this.selected.closest(".slide.is-current")) this.select(undefined);
    });
    if (selectedSrc) {
      const el = [...doc.querySelectorAll(".slide.is-current [data-src]")].find((x) => x.getAttribute("data-src") === selectedSrc && isEditable(x));
      if (el) this.select(el as HTMLElement);
    }
  }

  // ---- selection & overlay -------------------------------------------------------

  select(box: HTMLElement | undefined) {
    this.selected = box;
    this.selectedSrc = box?.getAttribute("data-src") ?? undefined;
    this.render();
  }

  private render(guides: { x: number[]; y: number[] } = { x: [], y: [] }, cell?: Rect, label?: string) {
    const box = this.selected;
    const slide = box?.closest<HTMLElement>(".slide");
    if (!box || !slide || !box.isConnected) {
      this.layer?.remove();
      this.layer = undefined;
      return;
    }
    if (this.layer?.parentElement !== slide) {
      this.layer?.remove();
      this.layer = this.doc.createElement("div");
      this.layer.className = "sl-edit";
      slide.append(this.layer);
    }
    const layer = this.layer;
    layer.style.setProperty("--sl-px", `${scaleOf(slide)}px`);
    const r = logicalRect(box, slide);
    const pos = (el: HTMLElement, x: Rect) => Object.assign(el.style, { left: `${x.left}px`, top: `${x.top}px`, width: `${x.right - x.left}px`, height: `${x.bottom - x.top}px` });
    const parts: HTMLElement[] = [];
    if (cell) {
      const c = this.doc.createElement("div");
      c.className = "sl-cell";
      pos(c, cell);
      parts.push(c);
    }
    const sel = this.doc.createElement("div");
    sel.className = `sl-sel${this.drag?.attrs === null ? " is-locked" : ""}`;
    pos(sel, r);
    for (const h of this.handlesFor(box)) {
      const el = this.doc.createElement("div");
      el.className = "sl-handle";
      el.dataset.h = h;
      el.style.left = `${h.includes("w") ? 0 : h.includes("e") ? 100 : 50}%`;
      el.style.top = `${h.includes("n") ? 0 : h.includes("s") ? 100 : 50}%`;
      sel.append(el);
    }
    parts.push(sel);
    for (const x of guides.x) parts.push(this.line(x, 0, 0, slide.offsetHeight));
    for (const y of guides.y) parts.push(this.line(0, y, slide.offsetWidth, 0));
    if (label) {
      const l = this.doc.createElement("div");
      l.className = "sl-label";
      l.textContent = label;
      l.style.left = `${r.left}px`;
      l.style.top = `${r.top - 4 * scaleOf(slide)}px`;
      parts.push(l);
    }
    layer.replaceChildren(...parts);
  }

  private line(x: number, y: number, w: number, h: number): HTMLElement {
    const el = this.doc.createElement("div");
    el.className = "sl-guide";
    const px = "var(--sl-px)";
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: w ? `${w}px` : px, height: h ? `${h}px` : px });
    return el;
  }

  private handlesFor(box: HTMLElement): Handle[] {
    // a media box without `h` keeps its aspect ratio: no height-only handles
    const media = box.hasAttribute("data-media") && !box.hasAttribute("data-h");
    const wrap = box.classList.contains("box-wrap");
    return HANDLES.filter((h) => !(media && (h === "n" || h === "s")) && !(wrap && h.includes("n")));
  }

  // ---- pointer -----------------------------------------------------------------

  private down(e: PointerEvent) {
    if (e.button !== 0) return;
    const t = e.target as Element | null;
    const handle = t?.classList?.contains("sl-handle") ? (t.getAttribute("data-h") as Handle) : undefined;
    const box = handle ? this.selected : ([...ancestors(t)].find(isEditable) as HTMLElement | undefined);
    if (!box) {
      if (this.selected && !t?.closest?.(".sl-edit")) this.select(undefined);
      return;
    }
    const src = parseSrc(box.getAttribute("data-src"));
    const slide = box.closest<HTMLElement>(".slide");
    if (!src || !slide) return;
    if (box !== this.selected) this.select(box);
    e.preventDefault(); // no text selection
    const spacer = box.classList.contains("box-wrap") ? (box.previousElementSibling as HTMLElement | null) : null;
    const d: Drag = {
      box,
      slide,
      src,
      handle,
      x0: e.clientX,
      y0: e.clientY,
      k: scaleOf(slide),
      started: false,
      style: box.getAttribute("style"),
      spacerStyle: spacer?.classList.contains("wrap-spacer") ? spacer.getAttribute("style") : null,
    };
    this.drag = d;
    void this.hooks.attrs(src).then((a) => {
      if (this.drag !== d) return;
      d.attrs = a ?? null;
      if (!a) this.render();
    });
    box.setPointerCapture?.(e.pointerId); // the box survives redrawing the handles
  }

  private move(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    const sx = e.clientX - d.x0;
    const sy = e.clientY - d.y0;
    if (!d.started) {
      if (Math.hypot(sx, sy) < DRAG_START) return;
      d.started = true;
      this.doc.documentElement.classList.add("sl-dragging");
    }
    if (!d.attrs) return; // not loaded yet, or not editable
    d.apply ??= this.prepare(d, d.attrs);
    d.changes = d.apply(sx * d.k, sy * d.k, e.altKey);
  }

  private up(_e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    this.drag = undefined;
    this.doc.documentElement.classList.remove("sl-dragging");
    if (!d.started) return; // a click: select + jump to the source
    this.swallowClick = true;
    setTimeout(() => (this.swallowClick = false), 0);
    const changes = d.attrs && d.changes ? diffAttrs(d.attrs, d.changes, { x: "0", y: "0" }) : {};
    this.render();
    if (Object.keys(changes).length) this.hooks.edit(d.src, changes);
    else this.restore(d);
  }

  private cancel() {
    const d = this.drag;
    if (!d) return;
    this.drag = undefined;
    this.doc.documentElement.classList.remove("sl-dragging");
    if (d.started) {
      this.swallowClick = true;
      setTimeout(() => (this.swallowClick = false), 0);
    }
    this.restore(d);
    this.render();
  }

  private restore(d: Drag) {
    setAttr(d.box, "style", d.style);
    const spacer = d.box.previousElementSibling as HTMLElement | null;
    if (spacer?.classList.contains("wrap-spacer")) setAttr(spacer, "style", d.spacerStyle);
  }

  // ---- geometry --------------------------------------------------------------------

  /** Build the per-move function for this box (measures once at drag start). */
  private prepare(d: Drag, attrs: Record<string, string>): (dx: number, dy: number, free: boolean) => Record<string, string | null> {
    const { box, slide } = d;
    if (box.classList.contains("box-wrap")) return this.prepareWrap(d, attrs);
    const content = slide.querySelector<HTMLElement>(":scope > .slide-content");
    if (("col" in attrs || "row" in attrs) && content && box.parentElement === content) return this.prepareGrid(d, attrs, content);
    return this.prepareFree(d, attrs, content);
  }

  private resized(r0: Rect, dx: number, dy: number, handle: Handle | undefined): Rect {
    if (!handle) return { left: r0.left + dx, right: r0.right + dx, top: r0.top + dy, bottom: r0.bottom + dy };
    const r = { ...r0 };
    if (handle.includes("w")) r.left = Math.min(r0.left + dx, r0.right - MIN);
    if (handle.includes("e")) r.right = Math.max(r0.right + dx, r0.left + MIN);
    if (handle.includes("n")) r.top = Math.min(r0.top + dy, r0.bottom - MIN);
    if (handle.includes("s")) r.bottom = Math.max(r0.bottom + dy, r0.top + MIN);
    return r;
  }

  private prepareFree(d: Drag, attrs: Record<string, string>, content: HTMLElement | null) {
    const { box, slide } = d;
    // without `h` the height follows the content: a corner only changes the width
    const handle = d.handle && d.handle.length === 2 && !("h" in attrs) ? (d.handle.replace(/[ns]/, "") as Handle) : d.handle;
    const r0 = logicalRect(box, slide);
    const frame = frameRect(box, slide);
    const fsize: Size = { width: frame.right - frame.left, height: frame.bottom - frame.top };
    const anchor = parseAnchor(attrs.anchor);
    const unit = (k: string, fallback: Unit = "px"): Unit => parseLen(attrs[k])?.unit ?? fallback;
    const media = box.hasAttribute("data-media") && !("h" in attrs);
    const aspect = (r0.bottom - r0.top) / (r0.right - r0.left || 1);
    const guides = this.candidates(slide, box, content);
    const threshold = SNAP * d.k;
    const horiz = !handle || /[ew]/.test(handle);
    const vert = !handle || /[ns]/.test(handle) || (media && /[ew]/.test(handle));

    return (dx: number, dy: number, free: boolean) => {
      let r = this.resized(r0, dx, dy, handle);
      if (handle && media) r.bottom = r.top + (r.right - r.left) * aspect; // keeps its aspect ratio
      // snap the moving edges
      const sx = free ? undefined : snapAxis(movingEdges(r, handle, "x"), guides.x, threshold);
      const sy = free || (handle && !/[ns]/.test(handle)) ? undefined : snapAxis(movingEdges(r, handle, "y"), guides.y, threshold);
      if (sx) r = shift(r, handle, "x", sx.delta);
      if (sy) r = shift(r, handle, "y", sy.delta);

      const out: Record<string, string | null> = {};
      const width = r.right - r.left;
      let height = r.bottom - r.top;
      if (handle && horiz && /[ew]/.test(handle)) out.w = fmtLen(width, unit("w", unit("x")), fsize.width, !!sx);
      if (handle && /[ns]/.test(handle)) out.h = fmtLen(height, unit("h", unit("y")), fsize.height, !!sy);
      // live size first (the height of a box without `h` follows its content)
      if (out.w) box.style.width = `${lenPx(out.w, fsize.width)}px`;
      if (out.h) box.style.height = `${lenPx(out.h, fsize.height)}px`;
      if (handle && !out.h) height = box.getBoundingClientRect().height * d.k;
      const w = out.w ? lenPx(out.w, fsize.width) : width;
      const p = placeFromRect({ left: r.left - frame.left, top: r.top - frame.top, width: w, height }, fsize, anchor);
      // a resize can move the anchor point too (e.g. the right edge with anchor=right); a value that
      // stays (within half a px) is kept as written instead of being rounded again
      const keep = (k: "x" | "y", v: number, frame: number) => (Math.abs(v - lenPx(attrs[k] ?? "0", frame)) < 0.5 ? (attrs[k] ?? "0") : undefined);
      out.x = keep("x", p.x, fsize.width) ?? fmtLen(p.x, unit("x"), fsize.width, !!sx);
      out.y = keep("y", p.y, fsize.height) ?? fmtLen(p.y, unit("y"), fsize.height, !!sy);
      if (!vert && handle) delete out.y;
      if (handle && !horiz) delete out.x;
      const at = rectFromPlace(lenPx(out.x ?? attrs.x ?? "0", fsize.width), lenPx(out.y ?? attrs.y ?? "0", fsize.height), { width: w, height }, fsize, anchor);
      Object.assign(box.style, { left: `${at.left}px`, top: `${at.top}px`, right: "auto", bottom: "auto", transform: "none" });
      this.render(
        { x: sx ? [sx.at] : [], y: sy ? [sy.at] : [] },
        undefined,
        ["x", "y", "w", "h"].filter((k) => k in out || k in attrs).map((k) => `${k}=${out[k] ?? attrs[k]}`).join(" "),
      );
      return out;
    };
  }

  private prepareGrid(d: Drag, attrs: Record<string, string>, content: HTMLElement) {
    const { box, slide, handle } = d;
    const { cols, rows } = gridTracks(content, slide);
    const col0 = parseCells(attrs.col, cols.length);
    const row0 = parseCells(attrs.row, rows.length);
    const rowRange = /\.\./.test(attrs.row ?? "");
    const colRange = /\.\./.test(attrs.col ?? "");
    const area0 = frameRect(box, slide);

    return (dx: number, dy: number) => {
      const r = this.resized(area0, dx, dy, handle);
      const out: Record<string, string | null> = {};
      let c = col0;
      let rw = row0;
      if (col0 && (!handle || /[ew]/.test(handle))) {
        if (!handle) {
          const span = col0[1] - col0[0];
          const a = nearestTrack(cols, r.left, "start", 1, cols.length - span);
          c = [a, a + span];
        } else {
          const a = handle.includes("w") ? nearestTrack(cols, r.left, "start", 1, col0[1]) : col0[0];
          const b = handle.includes("e") ? nearestTrack(cols, r.right, "end", col0[0], cols.length) : col0[1];
          c = [a, b];
        }
        out.col = fmtCells(c[0], c[1], colRange || c[0] !== c[1]);
      }
      if (row0 && (!handle || /[ns]/.test(handle))) {
        if (!handle) {
          const span = row0[1] - row0[0];
          const a = nearestTrack(rows, r.top, "start", 1, rows.length - span);
          rw = [a, a + span];
          out.row = fmtCells(rw[0], rw[1], rowRange);
        } else {
          const a = handle.includes("n") ? nearestTrack(rows, r.top, "start", 1, row0[1]) : row0[0];
          const b = handle.includes("s") ? nearestTrack(rows, r.bottom, "end", row0[0], rows.length) : row0[1];
          rw = [a, b];
          out.row = fmtCells(a, b, true); // resizing gives the row an end: the box fills the cells
          if (!rowRange) box.style.height = "100%";
        }
      }
      if (c) box.style.gridColumn = `${c[0]} / ${c[1] + 1}`;
      if (rw) box.style.gridRow = `${rw[0]} / ${rw[1] + 1}`;
      const cc = c ?? [1, cols.length];
      const rr = rw ?? [1, rows.length];
      const cell = { left: cols[cc[0] - 1]!.start, right: cols[cc[1] - 1]!.end, top: rows[rr[0] - 1]!.start, bottom: rows[rr[1] - 1]!.end };
      this.render(undefined, cell, [out.col ?? attrs.col, out.row ?? attrs.row].map((v, i) => (v ? `${i ? "row" : "col"}=${v}` : "")).filter(Boolean).join(" "));
      return out;
    };
  }

  private prepareWrap(d: Drag, attrs: Record<string, string>) {
    const { box, slide, handle } = d;
    const slot = box.closest<HTMLElement>(".slot");
    const spacer = box.previousElementSibling?.classList.contains("wrap-spacer") ? (box.previousElementSibling as HTMLElement) : undefined;
    const r0 = logicalRect(box, slide);
    const sr = slot ? logicalRect(slot, slide) : r0;
    const bottom = parseAnchor(attrs.anchor)[0] === "bottom";
    const y0 = parseLen(attrs.y)?.n ?? 0;
    const h0 = spacer ? spacer.offsetHeight : 0;
    const side0 = attrs.wrap === "left" ? "left" : "right";
    const cs = getComputedStyle(box);
    const gapPx = side0 === "right" ? cs.marginLeft : cs.marginRight;
    const width = slot ? slot.clientWidth : 0;

    return (dx: number, dy: number) => {
      const out: Record<string, string | null> = {};
      if (!handle) {
        const y = Math.max(0, Math.round((y0 + (bottom ? -dy : dy)) / 8) * 8);
        out.y = String(y);
        const cx = (r0.left + r0.right) / 2 + dx;
        const side = cx < (sr.left + sr.right) / 2 ? "left" : "right";
        out.wrap = side;
        if (spacer) {
          spacer.style.height = `${Math.max(0, h0 + (bottom ? y0 - y : y - y0))}px`;
          spacer.style.float = side;
        }
        const inner = side === "right" ? "left" : "right";
        Object.assign(box.style, { float: side, clear: side, [`margin${cap(inner)}`]: gapPx, [`margin${cap(side)}`]: "0px" });
      } else {
        const r = this.resized(r0, dx, dy, handle);
        const unitW = parseLen(attrs.w)?.unit ?? "px";
        if (/[ew]/.test(handle)) {
          // either handle grows the box in its direction (the box stays at the slot's edge)
          const grow = r0.left - r.left + (r.right - r0.right);
          out.w = fmtLen(r0.right - r0.left + grow, unitW, width);
          box.style.width = `${lenPx(out.w, width)}px`;
        }
        if (handle.includes("s")) {
          out.h = fmtLen(r.bottom - r.top, "px", 0);
          box.style.height = `${out.h}px`;
        }
      }
      this.render(undefined, undefined, ["wrap", "y", "w", "h"].filter((k) => k in out || k in attrs).map((k) => `${k}=${out[k] ?? attrs[k]}`).join(" "));
      return out;
    };
  }

  /** Guide lines (logical px of the slide): slide, content area, slots, grid lines, other boxes. */
  private candidates(slide: HTMLElement, box: HTMLElement, content: HTMLElement | null): { x: number[]; y: number[] } {
    const x = [0, slide.offsetWidth / 2, slide.offsetWidth];
    const y = [0, slide.offsetHeight / 2, slide.offsetHeight];
    const add = (r: Rect) => {
      x.push(r.left, (r.left + r.right) / 2, r.right);
      y.push(r.top, (r.top + r.bottom) / 2, r.bottom);
    };
    if (content) {
      add(logicalRect(content, slide));
      const { cols, rows } = gridTracks(content, slide);
      for (const t of cols) x.push(t.start, t.end);
      for (const t of rows) y.push(t.start, t.end);
      for (const s of content.querySelectorAll(":scope > .slot")) add(logicalRect(s, slide));
    }
    for (const b of slide.querySelectorAll(".box-placed, .box-wrap")) {
      if (b === box || box.contains(b) || b.contains(box)) continue;
      add(logicalRect(b, slide));
    }
    return { x, y };
  }
}

function* ancestors(el: Element | null) {
  for (let e = el; e; e = e.parentElement) yield e;
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function setAttr(el: Element, name: string, v: string | null) {
  if (v === null) el.removeAttribute(name);
  else el.setAttribute(name, v);
}

/** The containing block of a placed box (its frame): a probe with the same grid area. */
function frameRect(box: HTMLElement, slide: HTMLElement): Rect {
  const parent = box.parentElement ?? slide;
  const probe = box.ownerDocument.createElement("div");
  probe.style.cssText = `position:absolute;inset:0;visibility:hidden;pointer-events:none;grid-column:${box.style.gridColumn || "auto"};grid-row:${box.style.gridRow || "auto"}`;
  parent.append(probe);
  const r = logicalRect(probe, slide);
  probe.remove();
  return r;
}

/** Column and row tracks of the content grid, in the slide's logical px. */
function gridTracks(content: HTMLElement, slide: HTMLElement): { cols: Track[]; rows: Track[] } {
  const cs = getComputedStyle(content);
  const r = logicalRect(content, slide);
  const sizes = (v: string) => v.split(/\s+/).map(parseFloat).filter((n) => !Number.isNaN(n));
  return {
    cols: tracksOf(r.left + (parseFloat(cs.paddingLeft) || 0), sizes(cs.gridTemplateColumns), parseFloat(cs.columnGap) || 0),
    rows: tracksOf(r.top + (parseFloat(cs.paddingTop) || 0), sizes(cs.gridTemplateRows), parseFloat(cs.rowGap) || 0),
  };
}

/** The edges a move / resize changes on one axis (all three for a move). */
function movingEdges(r: Rect, handle: Handle | undefined, axis: "x" | "y"): number[] {
  const [lo, hi] = axis === "x" ? [r.left, r.right] : [r.top, r.bottom];
  if (!handle) return [lo, (lo + hi) / 2, hi];
  const [a, b] = axis === "x" ? ["w", "e"] : ["n", "s"];
  const out: number[] = [];
  if (handle.includes(a)) out.push(lo);
  if (handle.includes(b)) out.push(hi);
  return out;
}

function shift(r: Rect, handle: Handle | undefined, axis: "x" | "y", delta: number): Rect {
  const out = { ...r };
  const [lo, hi, a, b] = axis === "x" ? (["left", "right", "w", "e"] as const) : (["top", "bottom", "n", "s"] as const);
  if (!handle || handle.includes(a)) out[lo] += delta;
  if (!handle || handle.includes(b)) out[hi] += delta;
  return out;
}
