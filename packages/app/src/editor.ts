/** CodeMirror 6 setup for slider decks. */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension, RangeSet, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  gutter,
  GutterMarker,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { Subscript, Superscript, type MarkdownConfig } from "@lezer/markdown";
import { directiveCategory, sliderCompletions, sliderHover, type CompletionData } from "./complete.js";

/** YAML frontmatter at the top of the file (lezer-markdown would read it as hr + setext heading). */
const Frontmatter: MarkdownConfig = {
  defineNodes: [{ name: "Frontmatter", style: t.meta }],
  parseBlock: [
    {
      name: "Frontmatter",
      before: "HorizontalRule",
      parse(cx, line) {
        if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text)) return false;
        const from = cx.lineStart;
        while (cx.nextLine()) {
          if (/^---\s*$/.test(line.text)) {
            const to = cx.lineStart + line.text.length;
            cx.nextLine();
            cx.addElement(cx.elt("Frontmatter", from, to));
            return true;
          }
        }
        cx.addElement(cx.elt("Frontmatter", from, cx.prevLineEnd()));
        return true;
      },
    },
  ],
};

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700", fontSize: "1.15em", color: "var(--hl-heading)" },
  { tag: [t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "700", color: "var(--hl-heading)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--hl-link)" },
  { tag: t.monospace, color: "var(--hl-code)" },
  { tag: t.meta, color: "var(--hl-meta)" },
  { tag: [t.processingInstruction, t.contentSeparator], color: "var(--hl-mark)" },
  { tag: t.quote, color: "var(--hl-quote)" },
  { tag: t.list, color: "var(--hl-mark)" },
  { tag: t.comment, color: "var(--hl-meta)" },
]);

/**
 * Directives, attribute blocks and template variables (not part of the Markdown grammar).
 * Directive names are colored by what they resolve to (`directiveCategory`, design §9):
 * structure, engine container, slot, component, plugin, char style or unknown.
 */
const SLIDER_SYNTAX = /^(\s*)(:{2,})(\/?)([\w-]*)|(:)([\w-]+)(?=[[{])|(\{[.#]?[\w-][^{}\n]*\})|(\{\{[^}\n]*\}\})/gm;

function sliderSyntaxPlugin(data: () => CompletionData) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      // every update: a new build (diagnostics transaction) may bring a vocabulary that recolors names
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.transactions.length) this.decorations = this.build(u.view);
      }
      build(view: EditorView): DecorationSet {
        const b = new RangeSetBuilder<Decoration>();
        const d = data();
        let last = -1;
        const mark = (from: number, to: number, cls: string) => {
          if (to <= from || from < last) return; // RangeSetBuilder takes sorted, non-overlapping ranges
          b.add(from, to, Decoration.mark({ class: cls }));
          last = to;
        };
        const category = (name: string, kind: "leaf" | "container" | "text") => {
          const c = name ? directiveCategory(d, name, kind) : undefined;
          return c ? ` cm-sl-cat-${c}` : "";
        };
        const doc = view.state.doc;
        for (const r of view.visibleRanges) {
          // whole lines, so `^` means a line start
          const from = doc.lineAt(r.from).from;
          const text = doc.sliceString(from, doc.lineAt(r.to).to);
          for (const m of text.matchAll(SLIDER_SYNTAX)) {
            const at = from + m.index;
            if (m[2] !== undefined) {
              const start = at + m[1]!.length;
              const colons = m[2].length + m[3]!.length;
              const kind = m[2].length >= 3 || m[3] ? "container" : "leaf";
              mark(start, start + colons, "cm-sl-directive");
              mark(start + colons, start + colons + m[4]!.length, `cm-sl-directive${category(m[4]!, kind)}`);
            } else if (m[5] !== undefined) {
              mark(at, at + 1 + m[6]!.length, `cm-sl-text-directive${category(m[6]!, "text")}`);
            } else if (m[7] !== undefined) mark(at, at + m[7].length, "cm-sl-attrs");
            else mark(at, at + m[8]!.length, "cm-sl-var");
          }
        }
        return b.finish();
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/** Slide breaks (`---` outside the frontmatter) get a full-width rule. */
const slideBreaks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const b = new RangeSetBuilder<Decoration>();
      const doc = view.state.doc;
      const inFm = doc.lines > 1 && /^---\s*$/.test(doc.line(1).text);
      let fmEnd = 1;
      if (inFm) {
        for (let n = 2; n <= doc.lines; n++) {
          if (/^---\s*$/.test(doc.line(n).text)) {
            fmEnd = n;
            break;
          }
        }
      }
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to; ) {
          const line = doc.lineAt(pos);
          if ((!inFm || line.number > fmEnd) && /^---\s*$/.test(line.text)) b.add(line.from, line.from, Decoration.line({ class: "cm-sl-break" }));
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// ---- step gutter (design §9): what happens at which step, from the last build -----------

/** The step events of one source line (one slide) */
export interface StepMark {
  line: number;
  /** data-index of the slide */
  slide: number;
  events: { step: number; kind: string; label: string }[];
}

const KIND_MARK: Record<string, string> = { show: "+", hide: "−", swap: "→", code: "*", note: "✎" };

class StepMarker extends GutterMarker {
  constructor(readonly mark: StepMark) {
    super();
  }
  eq(o: GutterMarker): boolean {
    return o instanceof StepMarker && JSON.stringify(o.mark) === JSON.stringify(this.mark);
  }
  toDOM(): Node {
    const el = document.createElement("span");
    el.className = "cm-sl-steps";
    // one chip per step; several events of a step share it (the title lists them)
    const byStep = new Map<number, StepMark["events"]>();
    for (const e of this.mark.events) byStep.set(e.step, [...(byStep.get(e.step) ?? []), e]);
    for (const [step, evs] of byStep) {
      const chip = document.createElement("span");
      const kind = evs.every((e) => e.kind === evs[0]!.kind) ? evs[0]!.kind : "mixed";
      chip.className = `cm-sl-step k-${kind}`;
      chip.dataset.step = String(step);
      chip.textContent = `${KIND_MARK[kind] ?? ""}${step}`;
      chip.title = evs.map((e) => `step ${e.step}: ${KIND_MARK[e.kind]} ${e.label}`).join("\n") + "\nclick: show this step";
      el.append(chip);
    }
    return el;
  }
}

const setStepMarksEffect = StateEffect.define<StepMark[]>();

/** Step markers by line; mapped through edits until the next build replaces them. */
const stepMarksField = StateField.define<RangeSet<StepMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) {
      if (!e.is(setStepMarksEffect)) continue;
      const doc = tr.state.doc;
      const b = new RangeSetBuilder<StepMarker>();
      for (const m of [...e.value].sort((a, b) => a.line - b.line)) {
        if (m.line < 1 || m.line > doc.lines) continue;
        b.add(doc.line(m.line).from, doc.line(m.line).from, new StepMarker(m));
      }
      return b.finish();
    }
    return tr.docChanged ? set.map(tr.changes) : set;
  },
});

export function withStepMarks(marks: StepMark[]) {
  return { effects: setStepMarksEffect.of(marks) };
}

function stepGutter(hooks: EditorHooks): Extension {
  const at = (view: EditorView, from: number, target: EventTarget | null) => {
    const chip = (target as HTMLElement | null)?.closest?.(".cm-sl-step") as HTMLElement | null;
    if (!chip) return undefined;
    let mark: StepMark | undefined;
    view.state.field(stepMarksField).between(from, from, (_f, _t, v) => void (mark = v.mark));
    return mark && { slide: mark.slide, step: Number(chip.dataset.step) };
  };
  return [
    stepMarksField,
    gutter({
      class: "cm-sl-step-gutter",
      markers: (v) => v.state.field(stepMarksField),
      domEventHandlers: {
        mousedown(view, line, e) {
          const hit = at(view, line.from, e.target);
          if (!hit) return false;
          hooks.onStep?.(hit.slide, hit.step, "click");
          return true;
        },
        mouseover(view, line, e) {
          const hit = at(view, line.from, e.target);
          hooks.onStep?.(hit?.slide ?? -1, hit?.step ?? -1, hit ? "enter" : "leave");
          return false;
        },
        mouseout(_view, _line, e) {
          if (!(e as MouseEvent).relatedTarget || !((e as MouseEvent).relatedTarget as HTMLElement).closest?.(".cm-sl-step")) hooks.onStep?.(-1, -1, "leave");
          return false;
        },
      },
    }),
  ];
}

/**
 * Dark tooltips (completion, its info, hover help, lint). CodeMirror's base theme paints tooltips
 * light with a scoped, more specific selector, so plain CSS in style.css does not win.
 */
const tooltipTheme = EditorView.theme(
  {
    ".cm-tooltip": { backgroundColor: "var(--bg-3)", border: "1px solid var(--line)", color: "var(--fg)" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "rgba(139, 92, 246, 0.4)", color: "var(--fg)" },
    ".cm-tooltip.cm-completionInfo": { padding: "0" },
    ".cm-diagnostic": { color: "var(--fg)" },
  },
  { dark: true },
);

export interface EditorHooks {
  /** A step chip in the gutter: click shows that step; enter / leave preview it */
  onStep?: (slide: number, step: number, action: "click" | "enter" | "leave") => void;
  completion: () => CompletionData;
  onChange: (state: EditorState) => void;
  /** Cursor moved (also after edits) */
  onCursor: (state: EditorState) => void;
  save: () => void;
}

/** Extensions of every document state (one state per open file; the view is shared). */
export function editorExtensions(hooks: EditorHooks, lang: "markdown" | "plain"): Extension[] {
  return [
    lang === "markdown" ? stepGutter(hooks) : [],
    lineNumbers(),
    highlightActiveLineGutter(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    EditorView.lineWrapping,
    lintGutter(),
    tooltipTheme,
    syntaxHighlighting(highlight),
    lang === "markdown" ? [markdown({ base: markdownLanguage, extensions: [Frontmatter, Subscript, Superscript] }), sliderSyntaxPlugin(hooks.completion), slideBreaks] : [],
    lang === "markdown" ? [autocompletion({ override: [sliderCompletions(hooks.completion)], icons: false }), sliderHover(hooks.completion)] : [],
    keymap.of([
      { key: "Mod-s", preventDefault: true, run: () => (hooks.save(), true) },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) hooks.onChange(u.state);
      if (u.selectionSet || u.docChanged) hooks.onCursor(u.state);
    }),
  ];
}

export function createState(text: string, hooks: EditorHooks, lang: "markdown" | "plain"): EditorState {
  return EditorState.create({ doc: text, extensions: editorExtensions(hooks, lang) });
}

export function languageOf(path: string): "markdown" | "plain" {
  return /\.(md|markdown)$/i.test(path) ? "markdown" : "plain";
}

export interface LineDiagnostic {
  line: number;
  column?: number;
  severity: "error" | "warning" | "info";
  message: string;
  source?: string;
}

/** Line-based diagnostics → CodeMirror ranges (clamped: the buffer may be ahead of the build). */
export function toCmDiagnostics(state: EditorState, list: LineDiagnostic[]): CmDiagnostic[] {
  const doc = state.doc;
  return list.map((d) => {
    const line = doc.line(Math.max(1, Math.min(doc.lines, d.line)));
    const from = Math.min(line.to, line.from + Math.max(0, (d.column ?? 1) - 1));
    return { from, to: line.to > from ? line.to : from, severity: d.severity, message: d.message, source: d.source };
  });
}

export function withDiagnostics(state: EditorState, list: LineDiagnostic[]) {
  return setDiagnostics(state, toCmDiagnostics(state, list));
}
