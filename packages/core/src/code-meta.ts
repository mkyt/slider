/**
 * Code block attributes (design §2.9): the info string after the language takes one attribute
 * block. Its leading positional value is the line highlight, as in Marp and Slidev — line
 * numbers and ranges separated by `,`, steps separated by `|`, plus `all` / `none`. The rest is
 * slider's own `key=value` form:
 *
 *   ```ts {2-3|5|all}
 *   ```ts {2-3|5 at=3 lines=true start=12}
 *
 * Core reads it to number the highlight steps (steps.ts); the highlight plugin renders it.
 */
import type { Code } from "mdast";
import { parseAttrTokens } from "./block-attrs.js";

export interface CodeMeta {
  /** Highlight segments (`2-3|5|all` → ["2-3", "5", "all"]); undefined without a highlight */
  highlight?: string[];
  attrs: Record<string, string>;
  /** Classes and id written in the block (`.x` / `#id`) */
  classes: string[];
  id?: string;
}

const SEGMENT = String.raw`(?:all|none|\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)`;
const HIGHLIGHT = new RegExp(String.raw`^${SEGMENT}(?:\|${SEGMENT})*$`);

/**
 * The attribute block of a code node, or undefined when it has none. A block with no language
 * (```` ```{2,3} ````) arrives in `lang`; it is read the same way.
 */
export function codeMeta(node: Pick<Code, "lang" | "meta">): CodeMeta | undefined {
  const raw = [node.lang?.startsWith("{") ? node.lang : "", node.meta ?? ""].join(" ").trim();
  const m = /^\{([^{}]*)\}$/.exec(raw);
  if (!m) return undefined;
  return parseCodeMeta(m[1]!);
}

/** The inside of the braces. */
export function parseCodeMeta(src: string): CodeMeta {
  let rest = src.trim();
  let highlight: string[] | undefined;
  const first = /^\S+/.exec(rest)?.[0];
  if (first && !first.includes("=") && !/^[.#]/.test(first)) {
    rest = rest.slice(first.length);
    highlight = first.replace(/\s/g, "").split("|");
  }
  const { attrs, classes, id } = parseAttrTokens(rest);
  return { highlight, attrs, classes, id };
}

/** Whether a highlight value is well formed (`2-3|5|all`). */
export function isHighlight(segments: string[]): boolean {
  return HIGHLIGHT.test(segments.join("|"));
}

/** The language of a code node, ignoring an attribute block written without a language. */
export function codeLang(node: Pick<Code, "lang">): string {
  return node.lang?.startsWith("{") ? "" : (node.lang ?? "");
}

/**
 * Lines (1-based positions in the block) a segment highlights: `all` → every line,
 * `none` → no line. Lines past the end are dropped and reported through `outOfRange`.
 */
export function highlightLines(segment: string, lineCount: number, outOfRange?: (line: number) => void): Set<number> {
  const out = new Set<number>();
  if (segment === "none") return out;
  if (segment === "all") {
    for (let i = 1; i <= lineCount; i++) out.add(i);
    return out;
  }
  for (const part of segment.split(",")) {
    const [a, b] = part.split("-").map(Number) as [number, number | undefined];
    const lo = Math.min(a, b ?? a);
    const hi = Math.max(a, b ?? a);
    for (let i = lo; i <= hi; i++) {
      if (i >= 1 && i <= lineCount) out.add(i);
      else outOfRange?.(i);
    }
  }
  return out;
}
