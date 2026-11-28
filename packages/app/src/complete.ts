/**
 * Minimal completion (design §9): directive names, attribute names and values, char styles,
 * paragraph styles. Driven by the deck's `vocabulary` (compiled by the dev server) plus the
 * engine's own directives. Schema-driven completion is future work.
 */
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import type { Vocabulary } from "./protocol.js";

export interface CompletionData {
  vocabulary?: Vocabulary;
  /** Deck-relative paths of Markdown files (for `::include{src=…}`) */
  markdownFiles?: string[];
}

type Kind = "leaf" | "container" | "text";

interface DirectiveInfo {
  name: string;
  kinds: Kind[];
  detail: string;
  attributes: Record<string, string[]>;
}

/** Attributes written without a value (`::slide{hidden}`) */
const FLAGS = new Set(["hidden"]);

const SLIDE_ATTRS: Record<string, string[]> = { layout: [], class: [], bg: [], footer: ["false"], hidden: ["true"], toc: [], section: [], level: ["2", "3"] };

function directives(data: CompletionData, layout: string): DirectiveInfo[] {
  const v = data.vocabulary;
  const layouts = v?.layouts ?? {};
  const params = layouts[layout]?.params ?? [];
  const slideAttrs: Record<string, string[]> = { ...SLIDE_ATTRS, layout: Object.keys(layouts) };
  for (const p of params) slideAttrs[p] = [];
  for (const t of v?.tokens ?? []) slideAttrs[t] ??= [];
  const out: DirectiveInfo[] = [
    { name: "slide", kinds: ["leaf"], detail: "slide settings", attributes: slideAttrs },
    { name: "notes", kinds: ["leaf", "container"], detail: "speaker notes", attributes: {} },
    { name: "include", kinds: ["leaf"], detail: "include a file", attributes: { src: data.markdownFiles ?? [] } },
    { name: "steps", kinds: ["container"], detail: "reveal items one by one", attributes: {} },
    { name: "step", kinds: ["container"], detail: "reveal at a step", attributes: { at: [] } },
  ];
  // slots of the current slide's layout
  for (const slot of layouts[layout]?.slots ?? []) out.push({ name: slot, kinds: ["container"], detail: `slot (${layout})`, attributes: {} });
  for (const d of v?.directives ?? []) {
    out.push({ name: d.name, kinds: [d.kind], detail: `plugin ${d.plugin}`, attributes: d.attributes ?? {} });
  }
  for (const c of v?.components ?? []) {
    if (out.some((d) => d.name === c.name)) continue;
    out.push({
      name: c.name,
      kinds: ["leaf", "container", "text"],
      detail: `component (${c.origin})`,
      attributes: Object.fromEntries(c.params.map((p) => [p, []])),
    });
  }
  return out;
}

/** Layout of the slide around `pos`: the nearest `::slide{layout=…}` above, up to the slide break. */
export function layoutAt(state: EditorState, pos: number): string {
  const doc = state.doc;
  const fmEnd = frontmatterEnd(state);
  for (let n = doc.lineAt(pos).number; n >= 1; n--) {
    const text = doc.line(n).text;
    if (doc.line(n).from < fmEnd) break;
    const m = /^::slide\{([^}]*)/.exec(text);
    if (m) return /(?:^|\s)layout=("?)([\w-]+)\1/.exec(m[1]!)?.[2] ?? "content";
    if (/^-{3,}\s*$/.test(text) && n !== doc.lineAt(pos).number) break;
  }
  return "content";
}

/** Offset just after the frontmatter (0 if none). */
function frontmatterEnd(state: EditorState): number {
  const doc = state.doc;
  if (doc.lines < 2 || !/^---\s*$/.test(doc.line(1).text)) return 0;
  for (let n = 2; n <= doc.lines; n++) if (/^---\s*$/.test(doc.line(n).text)) return doc.line(n).to + 1;
  return 0;
}

function options(names: Iterable<string>, type: string, detail?: (n: string) => string | undefined): Completion[] {
  return [...new Set(names)].map((label) => ({ label, type, detail: detail?.(label) }));
}

export function sliderCompletions(get: () => CompletionData) {
  return (cx: CompletionContext): CompletionResult | null => {
    const data = get();
    const state = cx.state;
    if (cx.pos < frontmatterEnd(state)) return null;
    const line = state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const layout = layoutAt(state, cx.pos);
    const all = directives(data, layout);

    // attribute value: `name{… key=val`
    let m = /(:{1,})([\w-]+)(?:\[[^\]]*\])?\{((?:[^}]*\s)?)([\w-]+)=("?)([^\s"}]*)$/.exec(before);
    if (m) {
      const kind: Kind = m[1]!.length === 1 ? "text" : m[1]!.length === 2 ? "leaf" : "container";
      const d = all.find((x) => x.name === m![2] && x.kinds.includes(kind));
      const values = d?.attributes[m[4]!] ?? [];
      if (!values.length) return null;
      return { from: cx.pos - m[6]!.length, options: options(values, "enum"), validFor: /^[\w./-]*$/ };
    }
    // attribute name: `name{… ke`
    m = /(:{1,})([\w-]+)(?:\[[^\]]*\])?\{((?:[^}]*\s)?)([\w-]*)$/.exec(before);
    if (m) {
      const kind: Kind = m[1]!.length === 1 ? "text" : m[1]!.length === 2 ? "leaf" : "container";
      const d = all.find((x) => x.name === m![2] && x.kinds.includes(kind));
      if (!d) return null;
      const used = new Set([...m[3]!.matchAll(/([\w-]+)=/g)].map((x) => x[1]));
      const names = Object.keys(d.attributes).filter((a) => !used.has(a));
      if (!names.length) return null;
      return {
        from: cx.pos - m[4]!.length,
        options: names.map((label) => ({ label, type: "property", apply: FLAGS.has(label) ? label : `${label}=` })),
        validFor: /^[\w-]*$/,
      };
    }
    // paragraph style: `text {.le`
    m = /(?:^|\s)\{\.([\w-]*)$/.exec(before);
    if (m) {
      return { from: cx.pos - m[1]!.length, options: options(data.vocabulary?.paragraphStyles ?? [], "class"), validFor: /^[\w-]*$/ };
    }
    // directive name at line start: `::na` / `:::na`
    m = /^\s*(:{2,})([\w-]*)$/.exec(before);
    if (m) {
      const kind: Kind = m[1]!.length === 2 ? "leaf" : "container";
      const list = all.filter((d) => d.kinds.includes(kind));
      return {
        from: cx.pos - m[2]!.length,
        options: list.map((d) => ({ label: d.name, type: "keyword", detail: d.detail })),
        validFor: /^[\w-]*$/,
      };
    }
    // text directive (char style / component): ` :ac` — needs a letter, or an explicit request
    m = /(?:^|[\s(「(]):([\w-]*)$/.exec(before);
    if (m && (m[1] || cx.explicit)) {
      const comps = all.filter((d) => d.kinds.includes("text") && d.detail.startsWith("component")).map((d) => d.name);
      return {
        from: cx.pos - m[1]!.length,
        options: [...options(data.vocabulary?.charStyles ?? [], "variable", () => "char style"), ...options(comps, "function", () => "component")],
        validFor: /^[\w-]*$/,
      };
    }
    return null;
  };
}
