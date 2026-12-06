import type { RootContent } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Properties } from "hast";
import { parseRange } from "./theme.js";
import { ANCHOR_NAMES, readAnchor, type Anchor } from "./anchor.js";
import type { DeckGrid, GridArea } from "./types.js";

/**
 * `:::box` (design §2.4, §6.2).
 *
 * - With a placement attribute (`x y anchor frame col row reserve wrap`) the box is taken out of
 *   slot assignment and positioned absolutely (overlay / reserve) or floated into a slot (wrap).
 * - Without one it is a plain block container in the flow (`style=` picks a theme box style).
 *
 * The spec is parsed once (`parseBox`) and kept in `data.sliderBox`; `boxProperties` turns it
 * into the element's properties when the slot (or the box layer) is converted.
 */

/** A length in logical px or % of the frame. */
export interface Len {
  n: number;
  unit: "px" | "%";
}

export type BoxFrame = { kind: "content" } | { kind: "slide" } | { kind: "slot"; slot: string } | { kind: "element"; id: string };
export type Side = "left" | "right" | "top" | "bottom";

export interface BoxSpec {
  placed: boolean;
  mode: "flow" | "overlay" | "reserve" | "wrap";
  /** reserve: the side of the slot to shrink; wrap: the edge the box floats to */
  side?: Side;
  frame: BoxFrame;
  x: Len;
  y: Len;
  w?: Len;
  h?: Len;
  anchor: Anchor;
  /** grid placement (frame = these cells) */
  col?: [number, number];
  row?: [number, number];
  /** row given with an end (`row=2..5`): the box fills the cells' height */
  rowEnd: boolean;
  z?: number;
  /** text fit inside a fixed height */
  shrink: boolean;
  /** `fit=contain|cover|fill` for a box that holds a single image */
  objectFit?: string;
  /** CSS length of the gap kept to text (reserve / wrap) */
  gap: string;
  /** wrap: CSS `shape-outside` (or "alpha" = the image's transparency) */
  shape?: string;
  /** slot name (reserve / wrap target) */
  target?: string;
  allowOverlap: boolean;
  /** in-flow box / block: its horizontal place in the flow (and of the figures inside) */
  align?: "left" | "center" | "right";
  style?: string;
  id?: string;
  classes: string[];
  /** unknown attributes, passed through as data-* */
  extra: Record<string, string>;
}

export type { Anchor } from "./anchor.js";
export { parseAnchor } from "./anchor.js";

const PLACEMENT = ["x", "y", "anchor", "frame", "col", "row", "reserve", "wrap"];
const KNOWN = new Set([...PLACEMENT, "w", "h", "z", "fit", "gap", "shape", "target", "overlap", "align", "style", "id", "class"]);

/** Attributes that also mean something on a plain paragraph (`align` on a figure, language §5.9). */
const PARAGRAPH_ATTRS = new Set(["style", "id", "class", "align"]);
/** Box attributes that mean nothing on a plain paragraph. */
export const BOX_ONLY_ATTRS = new Set([...KNOWN].filter((k) => !PARAGRAPH_ATTRS.has(k)));
const SPACE_NAMES: Record<string, string> = { s: "var(--space-s)", m: "var(--space-m)", l: "var(--space-l)" };

/**
 * Shorthand: a paragraph holding only an image, with box attributes in its trailing block
 * attributes (`![](fig.png){x=1120 y=360 w=640}`), is a box around that image.
 * Returns the box node, or undefined when the paragraph is not one.
 */
export function imageBox(n: RootContent): (ContainerDirective & RootContent) | undefined {
  if (n.type !== "paragraph") return undefined;
  const data = n.data as { blockAttrs?: { id?: string; classes: string[]; attrs: Record<string, string> }; sliderStep?: number } | undefined;
  const ba = data?.blockAttrs;
  // `style=` alone makes a box too (an image with a box style: `{style=avatar}`); id, class and
  // align alone keep the plain figure
  if (!ba || !Object.keys(ba.attrs).some((k) => KNOWN.has(k) && (k === "style" || !PARAGRAPH_ATTRS.has(k)))) return undefined;
  const inl = n.children.filter((c) => !(c.type === "text" && !c.value.trim()));
  if (inl.length !== 1 || (inl[0]!.type !== "image" && inl[0]!.type !== "imageReference")) return undefined;
  const attributes: Record<string, string> = { ...ba.attrs };
  if (ba.id) attributes.id = ba.id;
  if (ba.classes.length) attributes.class = ba.classes.join(" ");
  const { blockAttrs: _b, sliderStep, ...rest } = data!;
  const para = { ...n, data: rest } as RootContent;
  // Keep upscale on the paragraph so the compiler can warn about the combination.
  if (attributes.upscale !== undefined) {
    Object.assign(rest, { blockAttrs: { classes: [], attrs: { upscale: attributes.upscale } } });
    delete attributes.upscale;
  }
  return {
    type: "containerDirective",
    name: "box",
    attributes,
    children: [para as never],
    position: n.position,
    data: sliderStep === undefined ? {} : ({ sliderStep } as never),
  } as ContainerDirective & RootContent;
}

/** Whether box attributes place the box (take it out of the flow). */
export function hasPlacement(attrs: Record<string, string | null | undefined> | null | undefined): boolean {
  return PLACEMENT.some((k) => k in (attrs ?? {}));
}

/** Attributes a `:::block` (in-flow container) takes; the other box attributes only mean something for a placed box. */
export const BLOCK_ATTRS = new Set(["w", "h", "fit", "align", "style", "id", "class"]);

export function isBox(n: RootContent): boolean {
  return n.type === "containerDirective" && n.name === "box";
}

export function boxSpecOf(n: { data?: unknown }): BoxSpec | undefined {
  return (n.data as { sliderBox?: BoxSpec } | undefined)?.sliderBox;
}

export function parseBox(attrs: Record<string, string | null | undefined> | null | undefined, grid: DeckGrid, warn: (m: string) => void): BoxSpec {
  const a: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs ?? {})) a[k] = v ?? "";
  const placed = PLACEMENT.some((k) => k in a);
  const spec: BoxSpec = {
    placed,
    mode: placed ? "overlay" : "flow",
    frame: { kind: "content" },
    x: { n: 0, unit: "px" },
    y: { n: 0, unit: "px" },
    anchor: ["top", "left"],
    rowEnd: false,
    shrink: false,
    gap: SPACE_NAMES.m!,
    allowOverlap: false,
    classes: [],
    extra: {},
  };

  const len = (k: string, signed: boolean): Len | undefined => {
    if (!(k in a)) return undefined;
    const m = /^(-?\d+(?:\.\d+)?)(px|%)?$/.exec(a[k]!.trim());
    if (!m || (!signed && Number(m[1]) < 0)) {
      warn(`box: invalid ${k}="${a[k]}" (logical px or %${signed ? "" : ", not negative"}); ignored`);
      return undefined;
    }
    return { n: Number(m[1]), unit: (m[2] as "px" | "%" | undefined) ?? "px" };
  };
  spec.x = len("x", true) ?? spec.x;
  spec.y = len("y", true) ?? spec.y;
  spec.w = len("w", false);
  spec.h = len("h", false);

  if ("anchor" in a) {
    const anchor = readAnchor(a.anchor!);
    if (anchor) spec.anchor = anchor;
    else warn(`box: unknown anchor "${a.anchor}" (${ANCHOR_NAMES}); using top-left`);
  }

  if ("frame" in a) {
    const f = a.frame!;
    if (f === "content" || f === "slide") spec.frame = { kind: f };
    else if (f.startsWith("slot:") && f.length > 5) spec.frame = { kind: "slot", slot: f.slice(5) };
    // an element of the slide by id (`![](f.svg){#fig1}`): placed by the renderer, after fit
    else if (/^#[A-Za-z_][\w-]*$/.test(f)) spec.frame = { kind: "element", id: f.slice(1) };
    else warn(`box: unknown frame "${f}" (content, slide, slot:<name>, #<id>); using content`);
  }

  if ("col" in a || "row" in a) {
    if ("frame" in a) warn("box: `col` / `row` place the box on the grid; `frame` is ignored");
    spec.frame = { kind: "content" };
    const range = (k: "col" | "row", max: number): [number, number] | undefined => {
      if (!(k in a)) return undefined;
      if (!/^\d+(\.\.\d+)?$/.test(a[k]!.trim())) {
        warn(`box: invalid ${k}="${a[k]}" (n or a..b, 1-based)`);
        return undefined;
      }
      const r = parseRange(a[k]!.trim(), [1, max]);
      const lo = Math.min(Math.max(1, r[0]), max);
      return [lo, Math.min(Math.max(lo, r[1]), max)];
    };
    spec.col = range("col", grid.cols);
    spec.row = range("row", grid.rows);
    spec.rowEnd = /\.\./.test(a.row ?? "");
  }

  if ("reserve" in a && "wrap" in a) warn("box: `reserve` and `wrap` cannot be combined; using wrap");
  if ("wrap" in a) {
    if (a.wrap === "left" || a.wrap === "right") {
      spec.mode = "wrap";
      spec.side = a.wrap;
      if ("x" in a) warn("box: `x` is ignored with `wrap` (the box sits at the slot's edge)");
      if ("col" in a || "row" in a || "frame" in a) warn("box: `col` / `row` / `frame` are ignored with `wrap` (use `target`)");
      if (spec.anchor[0] === "center" || spec.anchor[1] === "right") warn(`box: with \`wrap\`, anchor is top or bottom; "${a.anchor}" ignored`);
      spec.anchor = [spec.anchor[0] === "bottom" ? "bottom" : "top", "left"];
      if (spec.y.unit === "%" || spec.y.n < 0) {
        warn("box: with `wrap`, `y` is a non-negative distance in logical px from the slot's top (bottom with anchor=bottom)");
        spec.y = { n: 0, unit: "px" };
      }
    } else warn(`box: wrap="${a.wrap}" must be left or right; placed as an overlay`);
  } else if ("reserve" in a) {
    const s = a.reserve!;
    if (s === "left" || s === "right" || s === "top" || s === "bottom") {
      spec.mode = "reserve";
      spec.side = s;
    } else warn(`box: reserve="${s}" must be left, right, top or bottom; placed as an overlay`);
  }

  if ("z" in a) {
    const z = Number(a.z);
    if (Number.isInteger(z)) spec.z = z;
    else warn(`box: z="${a.z}" must be an integer`);
  }

  if ("fit" in a) {
    const f = a.fit!;
    if (f === "shrink") {
      if (!placed || !spec.h || spec.mode === "wrap") warn("box: fit=shrink needs a placed box with a fixed height `h`");
      else spec.shrink = true;
    } else if (f === "contain" || f === "cover" || f === "fill") spec.objectFit = f;
    else warn(`box: unknown fit "${f}" (shrink, contain, cover, fill)`);
  }

  if ("gap" in a) {
    const g = a.gap!.trim();
    if (SPACE_NAMES[g]) spec.gap = SPACE_NAMES[g]!;
    else if (/^\d+(\.\d+)?(px)?$/.test(g)) spec.gap = `${parseFloat(g)}px`;
    else warn(`box: gap="${g}" must be s, m, l or logical px`);
  }

  if ("shape" in a) {
    const s = a.shape!.trim();
    if (spec.mode !== "wrap") warn("box: `shape` only applies with `wrap`");
    else if (s === "alpha" || s === "circle" || s === "ellipse") spec.shape = s === "alpha" ? s : `${s}()`;
    else if (/^(polygon|circle|ellipse|inset)\([^;{}]*\)$/.test(s)) spec.shape = s;
    else warn(`box: unknown shape "${s}" (alpha, circle, ellipse, polygon(...))`);
  }

  if ("target" in a) {
    if (spec.mode === "wrap" || spec.mode === "reserve") spec.target = a.target;
    else warn("box: `target` only applies with `reserve` / `wrap`");
  }
  if ("overlap" in a) {
    if (a.overlap === "allow") spec.allowOverlap = true;
    else if (a.overlap !== "warn") warn(`box: overlap="${a.overlap}" must be allow or warn`);
  }
  if ("align" in a) {
    const al = a.align!.trim();
    if (placed) warn("box: `align` only applies in the flow (a placed box is positioned with x / anchor)");
    else if (al === "left" || al === "center" || al === "right") spec.align = al;
    else warn(`box: align="${al}" must be left, center or right`);
  }
  if (a.style) spec.style = a.style;
  if (a.id) spec.id = a.id;
  if (a.class) spec.classes.push(...a.class.split(/\s+/).filter(Boolean));

  for (const [k, v] of Object.entries(a)) {
    if (KNOWN.has(k)) continue;
    warn(`box: unknown attribute "${k}"`);
    spec.extra[k] = v;
  }
  if (!placed && (spec.z !== undefined)) warn("box: `z` only applies to a placed box (give x / y, col / row, ...)");
  return spec;
}

const css = (l: Len, sign = 1) => `${sign * l.n}${l.unit}`;

/** Absolute placement relative to an anchor point of the containing block. */
export function placeCss(anchor: Anchor, x: Len, y: Len): string[] {
  const [v, hz] = anchor;
  const out: string[] = [];
  if (hz === "left") out.push(`left:${css(x)}`);
  else if (hz === "right") out.push(`right:${css(x, -1)}`);
  else out.push(`left:calc(50% + ${css(x)})`);
  if (v === "top") out.push(`top:${css(y)}`);
  else if (v === "bottom") out.push(`bottom:${css(y, -1)}`);
  else out.push(`top:calc(50% + ${css(y)})`);
  const tx = hz === "center" ? "-50%" : "0";
  const ty = v === "center" ? "-50%" : "0";
  if (tx !== "0" || ty !== "0") out.push(`transform:translate(${tx},${ty})`);
  return out;
}

/** True when the box holds exactly one image (and nothing else): the image fills the box. */
export function isMediaBox(box: ContainerDirective): boolean {
  const kids = box.children.filter((c) => !(c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel);
  if (kids.length !== 1 || kids[0]!.type !== "paragraph") return false;
  const inl = kids[0]!.children.filter((c) => !(c.type === "text" && !c.value.trim()));
  return inl.length === 1 && (inl[0]!.type === "image" || inl[0]!.type === "imageReference");
}

/**
 * Element properties of a box. `area` is the grid area of the frame (grid placement or
 * `frame=slot:<name>`); `index` numbers the placed boxes of a slide (fit / warnings).
 */
export function boxProperties(spec: BoxSpec, o: { area?: GridArea; index?: number; media: boolean; imageUrl?: string; step?: Properties }): Properties {
  const classes = ["box"];
  if (spec.placed) classes.push(spec.mode === "wrap" ? "box-wrap" : "box-placed");
  if (spec.style) classes.push(`bs-${spec.style}`);
  classes.push(...spec.classes);
  const style: string[] = [];
  const props: Properties = { className: classes, id: spec.id };

  if (spec.mode === "overlay" || spec.mode === "reserve") {
    const area = o.area;
    if (area) {
      style.push(`grid-column:${area.col[0]} / ${area.col[1] + 1}`, `grid-row:${area.row[0]} / ${area.row[1] + 1}`);
    }
    style.push(...placeCss(spec.anchor, spec.x, spec.y));
    const grid = spec.col !== undefined || spec.row !== undefined || spec.frame.kind === "slot";
    if (spec.w) style.push(`width:${css(spec.w)}`);
    else if (grid) style.push("width:100%");
    if (spec.h) style.push(`height:${css(spec.h)}`);
    else if (spec.frame.kind === "slot" || spec.rowEnd) style.push("height:100%");
    if (spec.z !== undefined) style.push(`z-index:${spec.z}`);
    if (spec.mode === "reserve") props.dataReserve = spec.side;
    if (spec.target) props.dataTarget = spec.target;
    props.dataFrame = spec.frame.kind === "slot" ? `slot:${spec.frame.slot}` : spec.frame.kind === "element" ? `#${spec.frame.id}` : spec.frame.kind;
  } else if (spec.mode === "wrap") {
    const side = spec.side!;
    const inner = side === "right" ? "left" : "right";
    style.push(`float:${side}`, `clear:${side}`, `margin-${inner}:${spec.gap}`, `margin-bottom:${spec.gap}`);
    if (spec.w) style.push(`width:${css(spec.w)}`);
    if (spec.h) style.push(`height:${css(spec.h)}`);
    if (spec.shape) {
      const shape = spec.shape === "alpha" ? (o.imageUrl ? `url(${JSON.stringify(o.imageUrl)})` : undefined) : spec.shape;
      if (shape) style.push(`shape-outside:${shape}`, `shape-margin:${spec.gap}`, "shape-image-threshold:0.5");
    }
    props.dataWrap = side;
    if (spec.anchor[0] === "bottom") props.dataAnchor = "bottom";
    if (spec.target) props.dataTarget = spec.target;
  } else {
    if (spec.w) style.push(`width:${css(spec.w)}`);
    if (spec.h) style.push(`height:${css(spec.h)}`);
  }

  if (spec.mode === "reserve") style.push(`--box-gap:${spec.gap}`);
  if (spec.objectFit) style.push(`--box-object-fit:${spec.objectFit}`);
  if (o.media) props.dataMedia = "";
  if (spec.w) props.dataW = "";
  if (spec.h) props.dataH = "";
  if (spec.shrink) props.dataFit = "shrink";
  if (spec.allowOverlap) props.dataOverlap = "allow";
  if (spec.align) props.dataAlign = spec.align;
  if (o.index !== undefined) props.dataBox = String(o.index);
  if (o.step) {
    const { className, ...rest } = o.step;
    Object.assign(props, rest);
    if (Array.isArray(className)) classes.push(...(className as string[])); // step style classes
  }
  for (const [k, v] of Object.entries(spec.extra)) props[`data-${k}`] = v;
  if (style.length) props.style = style.join(";");
  return props;
}

/** The spacer that pushes a `wrap` box down to `y` (design §6.2). */
export function wrapSpacerHtml(spec: BoxSpec): string {
  // anchor=bottom: the renderer sets the height once the slot and the box are measured
  const bottom = spec.anchor[0] === "bottom";
  const attrs = bottom ? ` data-anchor="bottom" data-y="${spec.y.n}"` : "";
  return `<span class="wrap-spacer" style="float:${spec.side};width:0;height:${bottom ? 0 : spec.y.n}px"${attrs}></span>`;
}
