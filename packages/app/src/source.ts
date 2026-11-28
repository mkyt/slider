/**
 * Source mapping between the editor and the preview (pure; no DOM, no CodeMirror).
 *
 * The dev server compiles with `sourceLines`, so slides and block elements carry
 * `data-src="<path relative to the deck dir>:<line>"`.
 */

export interface SrcRef {
  /** Path relative to the deck directory (`/`-separated) */
  rel: string;
  /** 1-based line */
  line: number;
}

export function parseSrc(attr: string | null | undefined): SrcRef | undefined {
  if (!attr) return undefined;
  const m = /^(.*):(\d+)$/.exec(attr);
  if (!m || !m[1]) return undefined;
  return { rel: m[1], line: Number(m[2]) };
}

/** An element of the preview with a source position, in document order. */
export interface Anchor {
  src: SrcRef;
  /** Position of its slide in the navigable slide list */
  slide: number;
}

/**
 * The slide showing `line` of `rel`: the anchor of that file with the largest line ≤ `line`
 * (the last one in document order on ties, e.g. a section slide after the agenda inserted
 * before it). Undefined when nothing of the file precedes the line (frontmatter, other files).
 */
export function slideAt(anchors: Anchor[], rel: string, line: number): number | undefined {
  let best: Anchor | undefined;
  for (const a of anchors) {
    if (a.src.rel !== rel || a.src.line > line) continue;
    if (!best || a.src.line >= best.src.line) best = a;
  }
  return best?.slide;
}

/** A single replacement turning `a` into `b` (common prefix / suffix), or undefined if equal. */
export function diffText(a: string, b: string): { from: number; to: number; insert: string } | undefined {
  if (a === b) return undefined;
  let start = 0;
  const min = Math.min(a.length, b.length);
  while (start < min && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}

/** `#3` / `#3.2` (1-based slide), as the renderer writes it. */
export function formatPosition(index: number, step: number): string {
  return `#${index + 1}${step > 0 ? `.${step}` : ""}`;
}
