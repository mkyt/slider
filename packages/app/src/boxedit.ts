/**
 * Box editing in the GUI (design §9): the pure part (no DOM, no CodeMirror).
 *
 * - Finding a box's attribute block in the source (`:::box{...}` or the image shorthand
 *   `![](fig.png){...}`) and rewriting attributes in it, keeping the other tokens as written
 * - Converting between a rectangle in the frame and `x y` for an anchor (the inverse of the
 *   core's `placeCss`), rounding, snapping to guides, grid cells
 */

// ---- attribute blocks ------------------------------------------------------------

export interface AttrBlock {
  kind: "directive" | "image";
  /** Offsets of `{...}` in the text (from = the `{`, to = after the `}`) */
  from: number;
  to: number;
  attrs: Record<string, string>;
}

const BRACES = String.raw`\{(?:[^{}"'\n]|"[^"\n]*"|'[^'\n]*')*\}`;
const DIRECTIVE = new RegExp(String.raw`^(\s*:{3,}box(?:\[[^\]\n]*\])?)(${BRACES})`);
const TRAILING = new RegExp(String.raw`(^|[\s)\]])(${BRACES})\s*$`); // after the image: `![](a.png){...}`
const TOKEN = /(?:[^\s"']+|"[^"]*"|'[^']*')+/g;

/** The attribute block of the box whose source starts on `line` (1-based), if it is editable. */
export function findBoxAttrs(text: string, line: number): AttrBlock | undefined {
  const lines = text.split("\n");
  if (line < 1 || line > lines.length) return undefined;
  let offset = 0;
  for (let i = 0; i < line - 1; i++) offset += lines[i]!.length + 1;
  const first = lines[line - 1]!;
  const d = DIRECTIVE.exec(first);
  if (d) {
    const from = offset + d[1]!.length;
    return { kind: "directive", from, to: from + d[2]!.length, attrs: attrsOf(d[2]!) };
  }
  // image shorthand: a paragraph starting with an image; the block ends its last line
  if (!/^\s*!\[/.test(first)) return undefined;
  let found: AttrBlock | undefined;
  for (let i = line - 1, off = offset; i < lines.length && lines[i]!.trim() !== ""; off += lines[i]!.length + 1, i++) {
    const m = TRAILING.exec(lines[i]!);
    if (!m) continue;
    const from = off + m.index + m[1]!.length;
    found = { kind: "image", from, to: from + m[2]!.length, attrs: attrsOf(m[2]!) };
  }
  return found;
}

function tokens(block: string): string[] {
  return block.slice(1, -1).match(TOKEN) ?? [];
}

function keyOf(tok: string): string | undefined {
  return /^([\w:-]+)=/.exec(tok)?.[1] ?? (/^[\w:-]+$/.test(tok) ? tok : undefined);
}

function unquote(v: string): string {
  return (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v;
}

function attrsOf(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const tok of tokens(block)) {
    const k = keyOf(tok);
    if (!k) continue;
    const eq = tok.indexOf("=");
    out[k] = eq < 0 ? "" : unquote(tok.slice(eq + 1));
  }
  return out;
}

const quote = (v: string) => (/^[^\s"'{}]+$/.test(v) ? v : `"${v.replace(/"/g, "'")}"`);

/**
 * Rewrite attributes of a `{...}` block: a string sets (in place, or appended in the order
 * given), null removes. Other tokens (`.class`, `#id`, unknown attributes) stay as written.
 */
export function updateAttrBlock(block: string, changes: Record<string, string | null>): string {
  const toks = tokens(block);
  const done = new Set<string>();
  const out: string[] = [];
  for (const tok of toks) {
    const k = keyOf(tok);
    if (k === undefined || !(k in changes)) {
      out.push(tok);
      continue;
    }
    if (done.has(k)) continue; // duplicate key: keep one
    done.add(k);
    const v = changes[k];
    if (v !== null && v !== undefined) out.push(`${k}=${quote(v)}`);
  }
  for (const [k, v] of Object.entries(changes)) {
    if (!done.has(k) && v !== null) out.push(`${k}=${quote(v)}`);
  }
  return `{${out.join(" ")}}`;
}

/** Only the entries of `next` that differ from `cur` (missing keys count as `defaults`). */
export function diffAttrs(cur: Record<string, string>, next: Record<string, string | null>, defaults: Record<string, string> = {}): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(next)) {
    const now = cur[k] ?? defaults[k] ?? null;
    if (v === null ? k in cur : v !== now) out[k] = v;
  }
  return out;
}

// ---- coordinates -------------------------------------------------------------------

export type Unit = "px" | "%";
export interface Len {
  n: number;
  unit: Unit;
}
export type Anchor = [v: "top" | "center" | "bottom", h: "left" | "center" | "right"];

export function parseLen(s: string | undefined): Len | undefined {
  const m = /^(-?\d+(?:\.\d+)?)(px|%)?$/.exec((s ?? "").trim());
  return m ? { n: Number(m[1]), unit: (m[2] as Unit | undefined) ?? "px" } : undefined;
}

/** Same reading as the core's `parseAnchor` (unknown values → top-left). */
export function parseAnchor(s: string | undefined): Anchor {
  if (!s) return ["top", "left"];
  if (s === "center") return ["center", "center"];
  const parts = s.split("-");
  let v: Anchor[0] = "top";
  let h: Anchor[1] = "left";
  for (const p of parts) {
    if (p === "top" || p === "bottom") v = p;
    else if (p === "left" || p === "right") h = p;
  }
  if (parts.length === 1 && (parts[0] === "top" || parts[0] === "bottom")) h = "center";
  if (parts.length === 1 && (parts[0] === "left" || parts[0] === "right")) v = "center";
  return [v, h];
}

const axisPos = (a: "start" | "center" | "end", start: number, size: number, frame: number) =>
  a === "start" ? start : a === "end" ? start + size - frame : start + size / 2 - frame / 2;
const axisStart = (a: "start" | "center" | "end", pos: number, size: number, frame: number) =>
  a === "start" ? pos : a === "end" ? pos + frame - size : pos + frame / 2 - size / 2;
const hAxis = (h: Anchor[1]) => (h === "left" ? "start" : h === "right" ? "end" : "center");
const vAxis = (v: Anchor[0]) => (v === "top" ? "start" : v === "bottom" ? "end" : "center");

export interface Size {
  width: number;
  height: number;
}
export interface Box extends Size {
  left: number;
  top: number;
}

/** `x y` (px) that put a box of this rect (relative to the frame) at its place for `anchor`. */
export function placeFromRect(r: Box, frame: Size, anchor: Anchor): { x: number; y: number } {
  return { x: axisPos(hAxis(anchor[1]), r.left, r.width, frame.width), y: axisPos(vAxis(anchor[0]), r.top, r.height, frame.height) };
}

/** The inverse: the box's top-left (relative to the frame) for `x y` (px). */
export function rectFromPlace(x: number, y: number, size: Size, frame: Size, anchor: Anchor): { left: number; top: number } {
  return { left: axisStart(hAxis(anchor[1]), x, size.width, frame.width), top: axisStart(vAxis(anchor[0]), y, size.height, frame.height) };
}

/** Logical px rounded to `GRID_STEP` (exact = snapped to a guide: whole px). */
export const GRID_STEP = 8;

const trim = (n: number) => String(Number(n.toFixed(2)));

/** A length in px of the frame, written in `unit` (px: 8px steps; %: 0.5% steps; exact: finer). */
export function fmtLen(px: number, unit: Unit, frame: number, exact = false): string {
  if (unit === "%") {
    const p = frame ? (px / frame) * 100 : 0;
    const step = exact ? 0.1 : 0.5;
    return `${trim(Math.round(p / step) * step)}%`;
  }
  return trim(exact ? Math.round(px) : Math.round(px / GRID_STEP) * GRID_STEP);
}

/** The px value of a written length. */
export function lenPx(s: string, frame: number): number {
  const l = parseLen(s);
  if (!l) return 0;
  return l.unit === "%" ? (l.n / 100) * frame : l.n;
}

/**
 * Snap one axis: the candidate line closest to any of `edges` within `threshold`.
 * Returns the shift to apply and the line, or undefined.
 */
export function snapAxis(edges: number[], candidates: number[], threshold: number): { delta: number; at: number } | undefined {
  let best: { delta: number; at: number } | undefined;
  for (const e of edges) {
    for (const c of candidates) {
      const d = c - e;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, at: c };
    }
  }
  return best;
}

// ---- grid ---------------------------------------------------------------------------

/** Tracks of one grid axis: start / end of each cell, in the slide's logical px. */
export interface Track {
  start: number;
  end: number;
}

export function tracksOf(origin: number, sizes: number[], gap: number): Track[] {
  const out: Track[] = [];
  let p = origin;
  for (const s of sizes) {
    out.push({ start: p, end: p + s });
    p += s + gap;
  }
  return out;
}

/** 1-based index of the track whose `edge` is closest to `v`, within [lo, hi]. */
export function nearestTrack(tracks: Track[], v: number, edge: "start" | "end", lo = 1, hi = tracks.length): number {
  let best = lo;
  let dist = Infinity;
  for (let i = lo; i <= hi; i++) {
    const d = Math.abs(tracks[i - 1]![edge] - v);
    if (d < dist) {
      dist = d;
      best = i;
    }
  }
  return best;
}

export function parseCells(s: string | undefined, max: number): [number, number] | undefined {
  const m = /^(\d+)(?:\.\.(\d+))?$/.exec((s ?? "").trim());
  if (!m) return undefined;
  const lo = Math.min(Math.max(1, Number(m[1])), max);
  return [lo, Math.min(Math.max(lo, Number(m[2] ?? m[1])), max)];
}

export function fmtCells(a: number, b: number, range: boolean): string {
  return a === b && !range ? String(a) : `${a}..${b}`;
}
