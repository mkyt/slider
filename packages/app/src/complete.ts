/**
 * Completion and hover help (design §9): directive names, attribute names and values, char
 * styles, paragraph styles. Driven by the deck's `vocabulary` (compiled by the dev server) plus
 * the engine's own directives, whose attributes carry short docs (`ATTR_DOCS` below; shown in the
 * completion popup and when hovering a name). Schema-driven completion is future work.
 */
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { hoverTooltip, type EditorView } from "@codemirror/view";
import type { Vocabulary } from "./protocol.js";

export interface CompletionData {
  vocabulary?: Vocabulary;
  /** Deck-relative paths of Markdown files (for `::include{src=…}`) */
  markdownFiles?: string[];
}

type Kind = "leaf" | "container" | "text";

export interface AttrInfo {
  /** Suggested values (empty = free-form) */
  values: string[];
  /** One-line summary next to the name (`px | %`) */
  detail?: string;
  doc?: string;
  /** Docs of individual values */
  valueDocs?: Record<string, string>;
}

export interface DirectiveInfo {
  name: string;
  kinds: Kind[];
  detail: string;
  doc?: string;
  attributes: Record<string, AttrInfo>;
}

/** Attributes usually written without a value (`::slide{hidden}`, `:::cols{steps}`): completed bare */
const BARE = new Set(["hidden", "steps", "section", "upscale"]);

const GAPS = ["s", "m", "l"];
const VALIGNS = ["top", "center", "bottom"];
const ALIGNS = ["left", "center", "right"];
const ANCHORS = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];

const attr = (doc: string, values: string[] = [], detail?: string, valueDocs?: Record<string, string>): AttrInfo => ({ values, doc, detail, valueDocs });
const free = (names: Iterable<string>, doc?: string): Record<string, AttrInfo> => Object.fromEntries([...names].map((n) => [n, { values: [], doc }]));

const ID_CLASS = {
  id: attr("Element id (`{#id}` in an attribute block)."),
  class: attr("Classes, space-separated."),
};

/** `w` / `h` / `fit` / `style` / `id` / `class`: shared by `:::box` and `:::block`. */
function sizeAttrs(boxStyles: string[], shrink: boolean): Record<string, AttrInfo> {
  const fitDocs: Record<string, string> = {
    contain: "the single image fits inside the box (default)",
    cover: "the single image covers the box, cropped",
    fill: "the single image is stretched to the box",
  };
  return {
    w: attr("Width in logical px (default unit) or `%` of the frame. A box holding one image scales it to this width.", [], "px | %"),
    h: attr("Height in logical px or `%`. Without it the height follows the content.", [], "px | %"),
    fit: attr(
      shrink
        ? "`shrink`: shrink the text to fit a fixed `h` (placed boxes only). `contain` / `cover` / `fill`: how a single image fills a box with a fixed `h`."
        : "How a single image fills a block with a fixed `h` (`object-fit`).",
      shrink ? ["shrink", "contain", "cover", "fill"] : ["contain", "cover", "fill"],
      undefined,
      shrink ? { shrink: "shrink the text to fit the fixed height `h`", ...fitDocs } : fitDocs,
    ),
    align: attr(
      "In the flow: `left`, `center` or `right` — where a block narrower than the slot, or a figure, sits across (not for placed boxes).",
      ["left", "center", "right"],
    ),
    style: attr("A box style of the theme (`box-styles` in theme.yaml → `.bs-<name>`).", boxStyles),
    ...ID_CLASS,
  };
}

/** Attributes of a placed box (`:::box{…}` and the image shorthand `![](…){…}`), design §2.4. */
function boxAttrs(boxStyles: string[], slots: string[]): Record<string, AttrInfo> {
  return {
    x: attr("Horizontal offset from the anchor, in logical px (default unit) or `%`. Negative values go left. Ignored with `wrap`.", [], "px | %"),
    y: attr("Vertical offset from the anchor, in logical px or `%`. With `wrap`: px from the target slot's top (bottom with `anchor=bottom`).", [], "px | %"),
    ...sizeAttrs(boxStyles, true),
    anchor: attr("Reference point of the frame that `x` / `y` offset from (default `top-left`).", ANCHORS),
    frame: attr(
      "Reference area: `content` (default; inside the margins), `slide` (the whole slide, for bleeds), `slot:<name>` (a slot's grid area) or `#<id>` (an element of the slide, e.g. a figure with `{#fig}`: annotations follow it).",
      ["content", "slide", ...slots.map((s) => `slot:${s}`)],
      undefined,
      { content: "the area inside the margins (default)", slide: "the whole slide, for bleeds" },
    ),
    col: attr("Columns of the standard grid, 1-based and inclusive (`8..12`, or one column `3`). Replaces `frame`.", [], "a..b"),
    row: attr("Rows of the standard grid (`2`: the height follows the content; `2..5`: the box fills the cells).", [], "a..b"),
    z: attr("Stacking order (default: source order). Negative goes behind the slot text.", [], "integer"),
    reserve: attr("Shrink the overlapped slot on this side, so the text makes room for the box.", ["left", "right", "top", "bottom"]),
    wrap: attr("Float the box at the target slot's left or right edge; the text wraps around it. `x` is ignored, `y` is px from the slot's top.", ["left", "right"]),
    gap: attr("Space between the text and the box with `reserve` / `wrap`: `s`, `m` (default), `l` or logical px.", GAPS),
    shape: attr(
      "With `wrap`: the outline the text follows (`shape-outside`).",
      ["alpha", "circle", "ellipse"],
      undefined,
      { alpha: "along the image's transparency", circle: "a circle in the box", ellipse: "an ellipse in the box" },
    ),
    target: attr("With `reserve` / `wrap`: the slot to act on (default: the slot the box is written in, else the layout's default slot).", slots),
    overlap: attr("`allow`: no overlap warning (stamps, labels meant to sit on text).", ["allow", "warn"]),
  };
}

/** Box attribute names that make no sense next to the ones already written (not offered). */
function boxConflicts(used: Set<string>): Set<string> {
  const out = new Set<string>();
  const add = (...k: string[]) => k.forEach((x) => out.add(x));
  if (used.has("wrap")) add("reserve", "x", "col", "row", "frame");
  if (used.has("reserve")) add("wrap");
  if (!used.has("wrap")) add("shape");
  if (!used.has("wrap") && !used.has("reserve")) add("target", "gap");
  if (used.has("col") || used.has("row")) add("frame");
  if (used.has("frame")) add("col", "row");
  if (["x", "y", "anchor", "frame", "col", "row", "reserve", "wrap"].some((k) => used.has(k))) add("align");
  if (used.has("align")) add("x", "y", "anchor", "frame", "col", "row", "reserve", "wrap", "z");
  return out;
}

const STEP_DOCS = {
  at: "Step number where the content appears (integer ≥ 1; default: the next number).",
  until: "Step number from which the content is hidden again.",
};

/**
 * What a directive name resolves to (design §2.2), for coloring it in the editor. Follows the
 * compiler's order: engine directives and slots (only as their own kind), components, plugin
 * directives, then (text only) char styles. `undefined` until the first build brings a vocabulary.
 */
export type DirectiveCategory = "structure" | "engine" | "slot" | "component" | "plugin" | "char-style" | "unknown";

const STRUCTURE_KINDS: Record<string, Kind[]> = { slide: ["leaf"], include: ["leaf"], notes: ["leaf", "container"] };
const ENGINE_NAMES = new Set(["box", "block", "cols", "grid", "swap", "steps", "step"]);

export function directiveCategory(data: CompletionData, name: string, kind: Kind): DirectiveCategory | undefined {
  const v = data.vocabulary;
  if (!v) return undefined;
  const slots = new Set(Object.values(v.layouts ?? {}).flatMap((l) => l.slots));
  if (STRUCTURE_KINDS[name]) return STRUCTURE_KINDS[name]!.includes(kind) ? "structure" : "unknown";
  if (ENGINE_NAMES.has(name)) return kind === "container" ? "engine" : "unknown";
  if (slots.has(name)) return kind === "container" ? "slot" : kind === "text" && v.charStyles?.includes(name) ? "char-style" : "unknown";
  if (v.components?.some((c) => c.name === name)) return "component";
  const plugin = v.directives?.find((d) => d.name === name);
  if (plugin) return plugin.kind === kind ? "plugin" : "unknown";
  if (kind === "text" && v.charStyles?.includes(name)) return "char-style";
  return "unknown";
}

function directives(data: CompletionData, layout: string): DirectiveInfo[] {
  const v = data.vocabulary;
  const layouts = v?.layouts ?? {};
  const slots = layouts[layout]?.slots ?? [];
  const boxStyles = v?.boxStyles ?? [];
  const stepStyles = v?.stepStyles ?? [];
  const slideAttrs: Record<string, AttrInfo> = {
    layout: attr("The slide's layout (decides the slots).", Object.keys(layouts)),
    class: attr("Classes on the slide's section element."),
    bg: attr("Background: an image path or a color."),
    footer: attr("`false` hides the theme's master elements (footer) on this slide.", ["false", "true"]),
    hidden: attr("Leave this slide out of the output.", ["true"]),
    appendix: attr("Start the appendix here: this and the following slides are labelled A1, A2 … (or `appendix=S` → S1) and left out of `{{slide.total}}`.", ["true"]),
    toc: attr("Short name of the section in the table of contents."),
    section: attr("Start a section at this slide (`section` alone: titled by the slide's title; `section=\"Title\"`)."),
    level: attr("Section level: `2` puts the section inside the previous chapter.", ["2", "3"]),
    "step-style": attr("Step style of the theme for this slide's steps (`none` turns the deck's off).", ["none", ...stepStyles]),
    style: attr("Slide style of the theme (`slide-styles`): a named look for the whole slide, e.g. `inverse` (dark) or `on-photo`.", v?.slideStyles ?? []),
  };
  for (const p of layouts[layout]?.params ?? []) {
    slideAttrs[p] ??= p === "ratio"
      ? attr("Left-to-right grid column ratio (default: 1:1). On media, applies to side=left or side=right.", ["1:1", "2:1", "1:2"], "left:right")
      : attr(`Parameter of the \`${layout}\` layout.`);
  }
  for (const t of v?.tokens ?? []) slideAttrs[t] ??= attr("Theme token override for this slide.", [], "token");
  const flowAttrs = (extra: Record<string, AttrInfo>): Record<string, AttrInfo> => ({
    ...extra,
    gap: attr("Space between cells: `s`, `m` (default), `l` or logical px.", GAPS),
    valign: attr("Vertical alignment of the cells' content (default: cells stretch, content at the top).", VALIGNS),
    align: attr("Horizontal alignment of text and inline images (default `left`).", ALIGNS),
  });
  const out: DirectiveInfo[] = [
    { name: "slide", kinds: ["leaf"], detail: "slide settings", doc: "Settings of the current slide; put it first in the slide.", attributes: slideAttrs },
    { name: "notes", kinds: ["leaf", "container"], detail: "speaker notes", doc: "Speaker notes (`[step]` at the start of a paragraph begins the part for the next step).", attributes: {} },
    { name: "include", kinds: ["leaf"], detail: "include a file", doc: "Insert another Markdown file here (no parameters: for a reusable part with parameters, write a component).", attributes: { src: attr("Path of the Markdown file, relative to this file.", data.markdownFiles ?? []) } },
    {
      name: "steps",
      kinds: ["container"],
      detail: "reveal items one by one",
      doc: "Reveals the top-level list items (or blocks) one step at a time.",
      attributes: {
        at: attr("Step number of the first item (default: the next number)."),
        until: attr(STEP_DOCS.until + " Must come after the last item."),
        style: attr("Step style of the theme (`step-styles`), e.g. dim past items.", stepStyles),
      },
    },
    {
      name: "step",
      kinds: ["container"],
      detail: "reveal at a step",
      doc: "Shows its content from a step on (and, with `until`, hides it again).",
      attributes: { at: attr(STEP_DOCS.at), until: attr(STEP_DOCS.until), style: attr("Step style of the theme (`step-styles`).", stepStyles) },
    },
    {
      name: "box",
      kinds: ["container"],
      detail: "placed box",
      doc: "A box placed by coordinates (`x y w h`, `anchor`, `frame`) or on the grid (`col row`), out of the text flow. `reserve` / `wrap` make the text give way.",
      attributes: boxAttrs(boxStyles, slots),
    },
    {
      name: "block",
      kinds: ["container"],
      detail: "container in the flow",
      doc: "A container in the text flow: a cell of `cols` / `grid`, or a framed group with `style`.",
      attributes: sizeAttrs(boxStyles, false),
    },
    {
      name: "cols",
      kinds: ["container"],
      detail: "columns",
      doc: "One row of columns. Cells: the items of a single list, else each block (group blocks with `:::block`).",
      attributes: flowAttrs({
        ratio: attr("Column widths as parts (`2:1`, `1:2:1`; default: equal).", ["1:1", "2:1", "1:2", "1:1:1"], "a:b"),
        steps: attr("Reveal the cells one by one (`steps=n` starts at step n)."),
      }),
    },
    {
      name: "grid",
      kinds: ["container"],
      detail: "grid of cells",
      doc: "Equal cells wrapping into rows. Cells: the items of a single list, else each block.",
      attributes: flowAttrs({
        cols: attr("Number of columns (default: one row up to 4 cells, then balanced rows).", [], "n"),
        steps: attr("Reveal the cells one by one (`steps=n` starts at step n)."),
      }),
    },
    {
      name: "swap",
      kinds: ["container"],
      detail: "layers shown one at a time",
      doc: "Layers in one place; each step shows the next layer only. The container is as large as its largest layer.",
      attributes: { at: attr("Step number of the second layer (to follow a `:::steps` list)."), valign: attr("Vertical alignment of the layers.", VALIGNS), align: attr("Horizontal alignment of the layers.", ALIGNS) },
    },
  ];
  // slots of the current slide's layout
  for (const slot of slots) out.push({ name: slot, kinds: ["container"], detail: `slot (${layout})`, doc: `Content for the \`${slot}\` slot of the \`${layout}\` layout.`, attributes: {} });
  for (const d of v?.directives ?? []) {
    out.push({ name: d.name, kinds: [d.kind], detail: `plugin ${d.plugin}`, attributes: Object.fromEntries(Object.entries(d.attributes ?? {}).map(([k, vals]) => [k, { values: vals }])) });
  }
  for (const c of v?.components ?? []) {
    if (out.some((d) => d.name === c.name)) continue;
    out.push({
      name: c.name,
      kinds: ["leaf", "container", "text"],
      detail: `component (${c.origin})`,
      doc: c.params.length ? `Parameters: ${c.params.join(", ")}.` : undefined,
      attributes: free(c.params, "Component parameter."),
    });
  }
  return out;
}

/** The image shorthand `![](…){…}`: an image whose attribute block holds box attributes. */
function imageShorthand(data: CompletionData, layout: string): DirectiveInfo {
  const box = directives(data, layout).find((d) => d.name === "box")!;
  const crop = attr("Cut the image: percentages from top, right, bottom, left as in CSS (`crop=0,50,50,0` keeps the top-left quarter; 1 to 4 values). The figure takes the cropped part's shape.", [], "t,r,b,l %");
  const upscale = attr("Enlarge a standalone image to the space left in its slot, preserving its aspect ratio and caption.");
  return { ...box, attributes: { ...box.attributes, crop, upscale }, name: "image", kinds: ["text"], detail: "image shorthand", doc: "Box attributes after an image (alone in its paragraph) make it a placed box: `![](fig.png){x=1120 y=360 w=640}`." };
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

/**
 * Container directives open at the start of `pos`'s line, innermost last. Pairs fences the way
 * core does (`:::/name` closes by name, a bare `:::` the innermost; design §2.8) and skips fenced
 * code.
 */
export function openContainers(state: EditorState, pos: number): string[] {
  const doc = state.doc;
  const stack: string[] = [];
  let fence: string | undefined;
  const fm = frontmatterEnd(state);
  for (let n = fm ? doc.lineAt(Math.min(fm, doc.length)).number : 1; n < doc.lineAt(pos).number; n++) {
    const text = doc.line(n).text;
    const f = /^\s*(`{3,}|~{3,})/.exec(text);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && /^\s*[`~]+\s*$/.test(text)) fence = undefined;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    let m = /^\s*:{3,}\/([\w-]+)\s*$/.exec(text);
    if (m) {
      const i = stack.lastIndexOf(m[1]!);
      if (i >= 0) stack.length = i;
      continue;
    }
    if (/^\s*:{3,}\s*$/.test(text)) {
      stack.pop();
      continue;
    }
    m = /^\s*:{3,}([A-Za-z][\w-]*)/.exec(text);
    if (m) stack.push(m[1]!);
  }
  return stack;
}

/** Completing a container name on an otherwise empty line also adds its closing line `:::/name`. */
function withClosingLine(name: string, indent: string) {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    const line = view.state.doc.lineAt(from);
    view.dispatch({
      changes: [
        { from, to, insert: name },
        { from: line.to, insert: `\n\n${indent}:::/${name}` },
      ],
      selection: { anchor: from + name.length },
    });
  };
}

/** Offset just after the frontmatter (0 if none). */
function frontmatterEnd(state: EditorState): number {
  const doc = state.doc;
  if (doc.lines < 2 || !/^---\s*$/.test(doc.line(1).text)) return 0;
  for (let n = 2; n <= doc.lines; n++) if (/^---\s*$/.test(doc.line(n).text)) return doc.line(n).to + 1;
  return 0;
}

/** Help as DOM: `code` spans in backticks. */
export function helpNode(title: string, detail: string | undefined, doc: string | undefined): HTMLElement {
  const el = document.createElement("div");
  el.className = "cm-slider-help";
  const h = el.appendChild(document.createElement("div"));
  h.className = "cm-slider-help-title";
  h.appendChild(document.createElement("code")).textContent = title;
  if (detail) h.appendChild(document.createElement("span")).textContent = detail;
  if (doc) {
    const p = el.appendChild(document.createElement("div"));
    doc.split("`").forEach((part, i) => {
      if (!part) return;
      if (i % 2) p.appendChild(document.createElement("code")).textContent = part;
      else p.appendChild(document.createTextNode(part));
    });
  }
  return el;
}

const info = (title: string, detail?: string, doc?: string) => (doc ? () => helpNode(title, detail, doc) : undefined);

function options(names: Iterable<string>, type: string, detail?: (n: string) => string | undefined): Completion[] {
  return [...new Set(names)].map((label) => ({ label, type, detail: detail?.(label) }));
}

const kindOf = (colons: string): Kind => (colons.length === 1 ? "text" : colons.length === 2 ? "leaf" : "container");

/** The directive whose attribute block `before` (a line prefix) ends inside, and that block's text so far. */
function attrTarget(before: string, all: DirectiveInfo[], image: () => DirectiveInfo): { d: DirectiveInfo | undefined; inside: string } | undefined {
  const m = /(:{1,})([\w-]+)(?:\[[^\]]*\])?\{([^}]*)$/.exec(before);
  if (m) {
    const kind = kindOf(m[1]!);
    return { d: all.find((x) => x.name === m[2] && x.kinds.includes(kind)), inside: m[3]! };
  }
  const im = /!\[[^\]]*\]\([^)]*\)\{([^}]*)$/.exec(before);
  if (im && !/^\s*[.#]/.test(im[1]!)) return { d: image(), inside: im[1]! };
  return undefined;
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
    let m: RegExpExecArray | null;

    const target = attrTarget(before, all, () => imageShorthand(data, layout));
    if (target) {
      const { d, inside } = target;
      if (!d) return null;
      // attribute value: `… key=val`
      m = /(?:^|\s)([\w-]+)=("?)([^\s"}]*)$/.exec(inside);
      if (m) {
        const a = d.attributes[m[1]!];
        if (!a?.values.length) return null;
        return {
          from: cx.pos - m[3]!.length,
          options: [...new Set(a.values)].map((label) => ({ label, type: "enum", info: info(`${m![1]}=${label}`, undefined, a.valueDocs?.[label]) })),
          validFor: /^[\w./:-]*$/,
        };
      }
      // attribute name: `… ke`
      m = /(?:^|\s)([\w-]*)$/.exec(inside);
      if (!m) return null;
      const used = new Set([...inside.matchAll(/(?:^|\s)([\w-]+)(?==|\s|$)/g)].map((x) => x[1]!));
      used.delete(m[1]!);
      const hide = d.name === "box" || d.name === "image" ? boxConflicts(used) : new Set<string>();
      const names = Object.keys(d.attributes).filter((a) => !used.has(a) && !hide.has(a));
      if (!names.length) return null;
      return {
        from: cx.pos - m[1]!.length,
        options: names.map((label) => {
          const a = d.attributes[label]!;
          return { label, type: "property", detail: a.detail, info: info(label, a.detail, a.doc), apply: BARE.has(label) ? label : `${label}=` };
        }),
        validFor: /^[\w-]*$/,
      };
    }
    // paragraph style: `text {.le`
    m = /(?:^|\s)\{\.([\w-]*)$/.exec(before);
    if (m) {
      return { from: cx.pos - m[1]!.length, options: options(data.vocabulary?.paragraphStyles ?? [], "class"), validFor: /^[\w-]*$/ };
    }
    // closing fence: `:::/na` → the open containers, innermost first
    m = /^\s*:{3,}\/([\w-]*)$/.exec(before);
    if (m) {
      const open = openContainers(state, cx.pos).reverse();
      if (!open.length) return null;
      return {
        from: cx.pos - m[1]!.length,
        options: [...new Set(open)].map((label, i) => ({ label, type: "keyword", detail: i === 0 ? "innermost" : undefined, boost: -i })),
        validFor: /^[\w-]*$/,
      };
    }
    // directive name at line start: `::na` / `:::na`
    m = /^(\s*)(:{2,})([\w-]*)$/.exec(before);
    if (m) {
      const kind: Kind = m[2]!.length === 2 ? "leaf" : "container";
      const list = all.filter((d) => d.kinds.includes(kind));
      const closes = kind === "container" && line.text.slice(cx.pos - line.from).trim() === "";
      return {
        from: cx.pos - m[3]!.length,
        options: list.map((d) => ({
          label: d.name,
          type: "keyword",
          detail: d.detail,
          info: info(`${m![2]}${d.name}`, d.detail, d.doc),
          apply: closes ? withClosingLine(d.name, m![1]!) : undefined,
        })),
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

export interface Help {
  from: number;
  to: number;
  title: string;
  detail?: string;
  doc?: string;
}

/**
 * Help for the word at `pos`: a directive name, or an attribute name / value in a directive's or an
 * image shorthand's attribute block. Undefined when there is nothing to say.
 */
export function helpAt(state: EditorState, pos: number, data: CompletionData): Help | undefined {
  if (pos < frontmatterEnd(state)) return undefined;
  const line = state.doc.lineAt(pos);
  const text = line.text;
  const at = pos - line.from;
  const layout = layoutAt(state, pos);
  let all: DirectiveInfo[] | undefined;
  const list = () => (all ??= directives(data, layout));

  const inBlock = (d: DirectiveInfo | undefined, blockFrom: number, block: string): Help | undefined => {
    if (!d) return undefined;
    for (const a of block.matchAll(/([\w-]+)(?:=("[^"]*"|[^\s}]*))?/g)) {
      const s = blockFrom + a.index!;
      const nameEnd = s + a[1]!.length;
      const end = s + a[0].length;
      if (at < s || at > end) continue;
      const info = d.attributes[a[1]!];
      if (!info) return undefined;
      const value = a[2]?.replace(/^"|"$/g, "");
      if (at > nameEnd && value && info.valueDocs?.[value]) {
        return { from: line.from + nameEnd + 1, to: line.from + end, title: `${a[1]}=${value}`, doc: info.valueDocs[value] };
      }
      if (!info.doc) return undefined;
      return { from: line.from + s, to: line.from + end, title: a[1]!, detail: info.detail, doc: info.doc };
    }
    return undefined;
  };

  for (const m of text.matchAll(/(:{1,3})([A-Za-z][\w-]*)(\[[^\]]*\])?(\{[^}]*\}?)?/g)) {
    const start = m.index!;
    if (at < start || at > start + m[0].length) continue;
    const kind = kindOf(m[1]!);
    if (kind !== "text" && text.slice(0, start).trim()) continue;
    const d = list().find((x) => x.name === m[2] && x.kinds.includes(kind));
    if (!d) continue;
    const nameFrom = start + m[1]!.length;
    if (at <= nameFrom + m[2]!.length) {
      return { from: line.from + start, to: line.from + nameFrom + m[2]!.length, title: `${m[1]}${d.name}`, detail: d.detail, doc: d.doc };
    }
    if (m[4]) {
      const blockFrom = nameFrom + m[2]!.length + (m[3]?.length ?? 0) + 1;
      return inBlock(d, blockFrom, m[4].slice(1));
    }
    return undefined;
  }
  for (const m of text.matchAll(/!\[[^\]]*\]\([^)]*\)(\{[^}]*\}?)/g)) {
    const blockFrom = m.index! + m[0].length - m[1]!.length + 1;
    if (at < blockFrom || at > m.index! + m[0].length) continue;
    if (/^\s*[.#]/.test(m[1]!.slice(1))) return undefined;
    return inBlock(imageShorthand(data, layout), blockFrom, m[1]!.slice(1));
  }
  return undefined;
}

/** Hover tooltips with `helpAt`. */
export function sliderHover(get: () => CompletionData) {
  return hoverTooltip((view: EditorView, pos: number) => {
    const h = helpAt(view.state, pos, get());
    if (!h) return null;
    return { pos: h.from, end: h.to, above: true, create: () => ({ dom: helpNode(h.title, h.detail, h.doc) }) };
  });
}
