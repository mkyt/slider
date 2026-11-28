/**
 * Logic-less templates (design §4.2).
 *
 * - `interpolate`: `{{name}}` / `{{a.b.c}}` in text nodes of the deck (after parsing)
 * - `renderTemplate`: component bodies, rendered as Markdown *text* before parsing.
 *   Supports `{{var}}`, `{{#each path}}…{{/each}}`, `{{#if path}}…{{else}}…{{/if}}` and
 *   `{{children}}` (emitted as a marker that the caller replaces with mdast after parsing).
 *   Nothing else: computation belongs in plugins.
 */
export type TemplateContext = Record<string, unknown>;

const VAR = /\{\{\s*([\w.@-]+)\s*\}\}/g;

export function lookup(ctx: TemplateContext, name: string): unknown {
  let cur: unknown = ctx;
  for (const key of name.split(".")) {
    if (cur === null || typeof cur !== "object" || !(key in (cur as object))) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

export function stringify(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

export function interpolate(src: string, ctx: TemplateContext, onMissing?: (name: string) => void): string {
  return src.replace(VAR, (_, name: string) => {
    const v = lookup(ctx, name);
    if (v === undefined || v === null) {
      onMissing?.(name);
      return "";
    }
    return stringify(v);
  });
}

// ---------------------------------------------------------------------------
// block templates
// ---------------------------------------------------------------------------

type TNode =
  | { t: "text"; v: string }
  | { t: "var"; name: string }
  | { t: "each"; path: string; body: TNode[] }
  | { t: "if"; path: string; then: TNode[]; else: TNode[] };

const TAG = /\{\{\s*(#each|#if|\/each|\/if|else)?\s*([\w.@-]*)\s*\}\}/g;

export interface RenderOptions {
  /** Escape a value placed in Markdown text (not in an attribute). */
  escape?: (v: string) => string;
  /** Emitted for `{{children}}`. */
  childrenMarker?: string;
  onMissing?: (name: string) => void;
  onError?: (message: string) => void;
}

/** Truthiness for `{{#if}}`: empty string, "false", empty list, null/undefined are false. */
export function truthy(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === "" || v === "false") return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function parseTemplate(src: string, onError: (m: string) => void): TNode[] {
  const root: TNode[] = [];
  const stack: { node: Extract<TNode, { t: "each" | "if" }>; target: TNode[] }[] = [];
  let target = root;
  let last = 0;
  for (const m of src.matchAll(TAG)) {
    const kw = m[1];
    let start = m.index;
    let end = start + m[0].length;
    if (kw) {
      // a block tag alone on its line takes the whole line (no stray blank lines in lists)
      const lineStart = src.lastIndexOf("\n", start - 1) + 1;
      const nl = src.indexOf("\n", end);
      const lineEnd = nl < 0 ? src.length : nl;
      if (lineStart >= last && /^[ \t]*$/.test(src.slice(lineStart, start)) && /^[ \t]*$/.test(src.slice(end, lineEnd))) {
        start = lineStart;
        end = nl < 0 ? src.length : nl + 1;
      }
    }
    if (start > last) target.push({ t: "text", v: src.slice(last, start) });
    last = end;
    const arg = m[2] ?? "";
    if (!kw) {
      if (arg) target.push({ t: "var", name: arg });
      continue;
    }
    if (kw === "#each" || kw === "#if") {
      if (!arg) onError(`{{${kw}}} needs a variable`);
      const node: Extract<TNode, { t: "each" | "if" }> =
        kw === "#each" ? { t: "each", path: arg, body: [] } : { t: "if", path: arg, then: [], else: [] };
      target.push(node);
      stack.push({ node, target });
      target = node.t === "each" ? node.body : node.then;
    } else if (kw === "else") {
      const top = stack.at(-1);
      if (top?.node.t !== "if") onError("{{else}} outside {{#if}}");
      else target = top.node.else;
    } else {
      const want = kw === "/each" ? "each" : "if";
      const top = stack.pop();
      if (!top || top.node.t !== want) {
        onError(`unexpected {{${kw}}}`);
        if (top) stack.push(top);
        continue;
      }
      target = top.target;
    }
  }
  if (last < src.length) target.push({ t: "text", v: src.slice(last) });
  for (const s of stack) onError(`unclosed {{#${s.node.t} ${s.node.path}}}`);
  return root;
}

/** Look a name up through nested scopes (innermost last). `this` is the current `each` item. */
function resolve(scopes: TemplateContext[], name: string): unknown {
  const key = name.split(".")[0]!;
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i]!;
    if (key in s) return lookup(s, name);
  }
  return undefined;
}

/** `key=` right before a variable → attribute position (directive / block attrs). */
const ATTR_BEFORE = /(^|[\s{])[\w-]+=$/;

export function renderTemplate(src: string, scopes: TemplateContext[], opts: RenderOptions = {}): string {
  const escape = opts.escape ?? ((v) => v);
  const tree = parseTemplate(src, opts.onError ?? (() => {}));
  let out = "";

  const walk = (nodes: TNode[], scopes: TemplateContext[]) => {
    for (const n of nodes) {
      if (n.t === "text") out += n.v;
      else if (n.t === "var") {
        if (n.name === "children") {
          if (truthy(resolve(scopes, "children"))) out += opts.childrenMarker ?? "";
          continue;
        }
        const v = resolve(scopes, n.name);
        const missing = v === undefined || v === null;
        if (ATTR_BEFORE.test(out)) {
          // unset attribute → drop `key=` entirely; otherwise quote the value
          if (missing || v === "") out = out.replace(/(\{?)\s*[\w-]+=$/, "$1");
          else out += `"${stringify(v).replace(/"/g, "&quot;")}"`;
          continue;
        }
        if (missing) {
          opts.onMissing?.(n.name);
          continue;
        }
        out += escape(stringify(v));
      } else if (n.t === "if") {
        walk(truthy(resolve(scopes, n.path)) ? n.then : n.else, scopes);
      } else {
        const list = resolve(scopes, n.path);
        if (list === undefined || list === null) {
          opts.onMissing?.(n.path);
          continue;
        }
        if (!Array.isArray(list)) {
          opts.onError?.(`{{#each ${n.path}}}: not a list`);
          continue;
        }
        list.forEach((item, i) => {
          const scope: TemplateContext = {
            ...(item !== null && typeof item === "object" && !Array.isArray(item) ? (item as TemplateContext) : {}),
            this: item,
            "@index": i,
            "@number": i + 1,
            "@first": i === 0,
            "@last": i === list.length - 1,
          };
          walk(n.body, [...scopes, scope]);
        });
      }
    }
  };
  walk(tree, scopes);
  return out;
}

/** Backslash-escape Markdown / directive syntax in a value placed into template text. */
export function escapeMarkdown(v: string): string {
  return v.replace(/[\\`*_[\]<>{}$:|~#!&]/g, "\\$&");
}
