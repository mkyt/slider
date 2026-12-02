import type { Code, Root, RootContent, ListItem } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Root as HastRoot, Element } from "hast";
import { visit } from "unist-util-visit";
import { fileOf } from "./source-map.js";
import type { Diagnostic } from "./types.js";
import { codeMeta, isHighlight } from "./code-meta.js";
import { cellClassesOf, flowOf } from "./flow.js";

/**
 * Step numbers (design §2.6). A slide starts at step 0; an element with `data-step=n` is
 * revealed from step n on. Numbers are assigned per slide in source order:
 *
 * - `:::steps` is unwrapped: every top-level list item of its lists, and every other block,
 *   gets the next number (blocks are wrapped in a `step` container). `at=n` sets the first one.
 * - `:::step{at=n}` reveals its content at n (default: the next number) as `<div class="step">`.
 * - Any other container directive with a `steps` attribute (`:::diagram{type=process steps}`)
 *   keeps its shape; the top-level items of its direct lists get the next numbers (`steps=n`
 *   starts at n). Plugins read them with `stepOf(listItem)` and put `data-step` on their output.
 * - A code block with a stepped line highlight (```` ```ts {2-3|5|all} ````, design §2.9): every
 *   segment after the first gets the next number (`at=n` sets the first). The highlight plugin
 *   reads them with `codeStepsOf(code)` and writes `data-step-seq`.
 *
 * `:::steps` / `:::step` also take `until=n` (hidden again from step n on; `:::step{until=n}`
 * without `at` is shown from the start) and `style=name` (a theme step style, design §2.6).
 *
 * The number lives in `data.sliderStep` (until / style in `sliderStepUntil` / `sliderStepStyle`);
 * prepareMdast turns them into `data-step` / `data-step-until` / `ss-<name>` (see stepProps).
 * Inside `:::notes` the step containers are unwrapped and not numbered.
 */
export function assignSteps(root: Root, env: { diagnostics: Diagnostic[]; slide: number; file: string }): void {
  let max = 0;
  const atOf = (d: ContainerDirective, key = "at"): number | undefined => {
    const v = d.attributes?.[key];
    if (key === "steps" && v === "") return undefined;
    if (v === undefined || v === null) return undefined;
    const n = Number(v);
    if (Number.isInteger(n) && n >= 1) return n;
    env.diagnostics.push({
      severity: "warning",
      code: "step-at",
      message: `:::${d.name}{${key}=${v}}: \`${key}\` must be an integer >= 1; using the next step`,
      slide: env.slide,
      source: { file: fileOf(d, env.file), line: d.position?.start.line, column: d.position?.start.column },
    });
    return undefined;
  };
  const mark = (n: { data?: object }, step: number, extra: StepExtra = {}) => {
    n.data = { ...n.data, sliderStep: step, sliderStepUntil: extra.until, sliderStepStyle: extra.style } as never;
    max = Math.max(max, step); // until does not move the next number (countSteps counts it)
  };
  /** `until` / `style` of a step container; `first` is its first step (to check until > at). */
  const extraOf = (d: ContainerDirective, first: number | undefined): StepExtra => {
    const out: StepExtra = {};
    const u = d.attributes?.until;
    if (u !== undefined && u !== null) {
      const n = Number(u);
      if (Number.isInteger(n) && n >= 1 && (first === undefined || n > first)) out.until = n;
      else
        env.diagnostics.push({
          severity: "warning",
          code: "step-until",
          message: `:::${d.name}{until=${u}}: \`until\` must be an integer greater than the step it appears at; ignored`,
          slide: env.slide,
          source: { file: fileOf(d, env.file), line: d.position?.start.line, column: d.position?.start.column },
        });
    }
    const st = d.attributes?.style;
    if (st) out.style = st.split(/\s+/).filter(Boolean);
    return out;
  };

  const codeSteps = (n: Code) => {
    const meta = codeMeta(n);
    if (!meta?.highlight || meta.highlight.length < 2 || !isHighlight(meta.highlight)) return;
    let next = max + 1;
    const at = meta.attrs.at;
    if (at !== undefined) {
      const v = Number(at);
      if (Number.isInteger(v) && v >= 1) next = v;
      else
        env.diagnostics.push({
          severity: "warning",
          code: "step-at",
          message: `code block {at=${at}}: \`at\` must be an integer >= 1; using the next step`,
          slide: env.slide,
          source: { file: fileOf(n, env.file), line: n.position?.start.line, column: n.position?.start.column },
        });
    }
    const nums = meta.highlight.slice(1).map(() => next++);
    n.data = { ...n.data, sliderCodeSteps: nums } as never;
    max = Math.max(max, nums.at(-1)!);
  };

  /**
   * `:::swap` (design §2.6): the first layer has no step of its own (0), every further one the
   * next number (`at=n` numbers the second layer), a `:::step{at}` layer its own; each layer is
   * hidden again (`until`) when the next one appears, so only the last revealed layer shows.
   */
  const swapSteps = (n: ContainerDirective) => {
    const layers = (n.children as RootContent[]).filter((c) => cellClassesOf(c));
    let next = atOf(n) ?? max + 1;
    const nums = layers.map((l, i) => {
      const own = l.type === "containerDirective" && l.name === "step" && l.attributes?.at != null ? atOf(l) : undefined;
      const num = own ?? (i === 0 ? 0 : next);
      if (i > 0 || own !== undefined) next = num + 1;
      return num;
    });
    if (nums.some((x, i) => i > 0 && x <= nums[i - 1]!)) {
      env.diagnostics.push({
        severity: "warning",
        code: "swap-order",
        message: `swap: the layers' steps (${nums.join(", ")}) do not increase; a layer is shown only until the next one appears`,
        slide: env.slide,
        source: { file: fileOf(n, env.file), line: n.position?.start.line, column: n.position?.start.column },
      });
    }
    layers.forEach((l, i) => {
      const own = l.type === "containerDirective" && l.name === "step" ? extraOf(l, nums[i]) : {};
      const following = nums[i + 1];
      const until = own.until ?? (following !== undefined && following > nums[i]! ? following : undefined);
      mark(l, nums[i]!, { ...own, until });
    });
  };

  const walk = (parent: { children: RootContent[] }) => {
    for (let i = 0; i < parent.children.length; i++) {
      const n = parent.children[i]!;
      if (n.type === "code") {
        codeSteps(n);
        continue;
      }
      if (n.type === "containerDirective" && n.name === "notes") {
        unwrapSteps(n as { children: RootContent[] });
        continue;
      }
      if (n.type === "containerDirective" && n.name === "steps") {
        let next = atOf(n) ?? max + 1;
        const blocks = (n.children as RootContent[]).filter((c) => !(c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel);
        const count = blocks.reduce((k, c) => k + (c.type === "list" ? c.children.length : 1), 0);
        // until must come after the last item (every item is hidden again at once)
        const extra = extraOf(n, next + count - 1);
        const out: RootContent[] = [];
        for (const c of blocks) {
          if (c.type === "list") {
            for (const li of c.children as ListItem[]) mark(li, next++, extra);
            out.push(c);
          } else {
            const wrap: ContainerDirective = { type: "containerDirective", name: "step", attributes: {}, children: [c as never], position: c.position };
            mark(wrap, next++, extra);
            out.push(wrap as RootContent);
          }
        }
        parent.children.splice(i, 1, ...out);
        for (const o of out) if ("children" in o) walk(o as { children: RootContent[] });
        i += out.length - 1;
        continue;
      }
      if (n.type === "containerDirective" && n.name === "step" && (n.data as { sliderStep?: number } | undefined)?.sliderStep === undefined) {
        const hasUntil = n.attributes?.until !== undefined && n.attributes?.until !== null;
        // `:::step{until=n}` alone: shown from the start (step 0) until n
        const at = atOf(n) ?? (hasUntil && n.attributes?.at == null ? 0 : max + 1);
        mark(n, at, extraOf(n, at));
      }
      if (n.type === "containerDirective" && flowOf(n)?.kind === "swap") {
        swapSteps(n);
      } else if (n.type === "containerDirective" && n.name !== "step" && n.attributes && "steps" in n.attributes) {
        let next = atOf(n, "steps") ?? max + 1;
        for (const c of n.children as RootContent[]) {
          if (c.type === "list") for (const li of c.children as ListItem[]) mark(li, next++);
          // cells of a flow container (design §2.4); a `:::step` cell keeps its own number
          else if (cellClassesOf(c) && !(c.type === "containerDirective" && c.name === "step")) mark(c, next++);
        }
      }
      if ("children" in n && Array.isArray(n.children)) walk(n as { children: RootContent[] });
    }
  };
  walk(root);
}

interface StepExtra {
  until?: number;
  style?: string[];
}

/**
 * hast properties for a node numbered by assignSteps: `data-step`, `data-step-until` and the
 * class names of its step styles (`ss-<name>`). `classes` are merged in (the node's own).
 */
export function stepProps(node: { data?: unknown }, classes: string[] = []): Record<string, string | string[] | undefined> | undefined {
  const d = node.data as { sliderStep?: number; sliderStepUntil?: number; sliderStepStyle?: string[] } | undefined;
  if (d?.sliderStep === undefined) return undefined;
  const cls = [...classes, ...(d.sliderStepStyle ?? []).map((s) => `ss-${s}`)];
  return {
    "data-step": String(d.sliderStep),
    "data-step-until": d.sliderStepUntil !== undefined ? String(d.sliderStepUntil) : undefined,
    className: cls.length ? cls : undefined,
  } as never;
}

/** Step styles named by a node (`:::steps{style=…}`), to check them against the theme. */
export function stepStylesOf(node: { data?: unknown }): string[] {
  return (node.data as { sliderStepStyle?: string[] } | undefined)?.sliderStepStyle ?? [];
}

/** Copy the step data of `from` (a step container) to `to` (a box taken out of it). */
export function inheritStep(to: { data?: unknown }, from: { data?: unknown }): void {
  const d = from.data as { sliderStep?: number; sliderStepUntil?: number; sliderStepStyle?: string[] } | undefined;
  if (d?.sliderStep === undefined) return;
  to.data = { ...(to.data as object), sliderStep: d.sliderStep, sliderStepUntil: d.sliderStepUntil, sliderStepStyle: d.sliderStepStyle };
}

/** Step number assigned by assignSteps (`data.sliderStep`), for plugins that own the node. */
export function stepOf(node: { data?: unknown }): number | undefined {
  return (node.data as { sliderStep?: number } | undefined)?.sliderStep;
}

/**
 * Step numbers of a code block's highlight segments after the first (assigned by assignSteps),
 * or undefined when the block has no stepped highlight (or sits in notes).
 */
export function codeStepsOf(node: { data?: unknown }): number[] | undefined {
  return (node.data as { sliderCodeSteps?: number[] } | undefined)?.sliderCodeSteps;
}

/** Notes have no steps: `:::steps` / `:::step` inside them just render their content. */
function unwrapSteps(parent: { children: RootContent[] }): void {
  parent.children = parent.children.flatMap((n) => {
    if (n.type === "containerDirective" && (n.name === "steps" || n.name === "step")) {
      const inner = { children: (n.children as RootContent[]).filter((c) => !(c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel) };
      unwrapSteps(inner);
      return inner.children;
    }
    if ("children" in n && Array.isArray(n.children)) unwrapSteps(n as { children: RootContent[] });
    return [n];
  });
}

/**
 * Number of steps of a slide: the largest `data-step` in its output (also from block attrs /
 * plugins), or the largest value of a `data-step-seq` (state sequences such as code highlights).
 */
export function countSteps(trees: HastRoot[]): number {
  let max = 0;
  for (const t of trees) {
    visit(t, "element", (el: Element) => {
      const v = el.properties?.dataStep ?? el.properties?.["data-step"];
      const n = Number(v);
      if (v !== undefined && Number.isInteger(n) && n > max) max = n;
      const until = Number(el.properties?.dataStepUntil ?? el.properties?.["data-step-until"]);
      if (Number.isInteger(until) && until > max) max = until;
      const seq = el.properties?.dataStepSeq ?? el.properties?.["data-step-seq"];
      if (seq !== undefined) for (const x of String(seq).split(/\s+/).map(Number)) if (Number.isInteger(x) && x > max) max = x;
    });
  }
  return max;
}

const NOTE_MARK = /^\[step(?::(\d+))?\]/;

/**
 * Step markers in speaker notes (design §2.6): a paragraph (or list item) starting with `[step]`
 * or `[step:n]` begins the part of the notes that belongs to the next step (or step n); what
 * comes before the first marker belongs to step 0. The markers are removed. Top-level blocks
 * are wrapped in `<div class="note-step" data-note-step=n>`; top-level list items get
 * `data.sliderNoteStep` (see noteStepProps), since a list cannot be split. Returns whether
 * the notes had any marker (otherwise nothing is changed).
 */
export function markNoteSteps(root: { children: RootContent[] }): boolean {
  type Unit = { node: RootContent | ListItem; step: number };
  const units: Unit[] = [];
  let cur = 0;
  let found = false;
  const take = (node: RootContent | ListItem): number | undefined => {
    const para = node.type === "paragraph" ? node : node.type === "listItem" && node.children[0]?.type === "paragraph" ? node.children[0] : undefined;
    const t = para?.children[0];
    if (!para || t?.type !== "text") return undefined;
    // remark-directive reads the `:3` of `[step:3]` as a text directive: join it back
    const [, d, rest] = para.children;
    if (t.value === "[step" && d?.type === "textDirective" && /^\d+$/.test(d.name) && !d.children.length && rest?.type === "text" && rest.value.startsWith("]")) {
      if (Object.keys(d.attributes ?? {}).length === 0) {
        t.value += `:${d.name}${rest.value}`;
        para.children.splice(1, 2);
      }
    }
    const m = NOTE_MARK.exec(t.value);
    if (!m) return undefined;
    t.value = t.value.slice(m[0].length).replace(/^[ \t]+/, "");
    if (!t.value) {
      para.children.shift();
      // `[step]` alone on its line, text on the next (a hard break between them)
      if (para.children[0]?.type === "break") para.children.shift();
      const next = para.children[0];
      if (next?.type === "text") next.value = next.value.replace(/^\s+/, "");
    }
    found = true;
    return m[1] !== undefined ? Number(m[1]) : cur + 1;
  };
  for (const n of root.children) {
    if (n.type === "list") {
      for (const li of n.children) {
        cur = take(li) ?? cur;
        units.push({ node: li, step: cur });
      }
    } else {
      cur = take(n) ?? cur;
      units.push({ node: n, step: cur });
    }
  }
  if (!found) return false;
  for (const u of units) if (u.node.type === "listItem") u.node.data = { ...u.node.data, sliderNoteStep: u.step } as never;
  root.children = root.children.flatMap((n): RootContent[] => {
    if (n.type === "list") return [n];
    const step = units.find((u) => u.node === n)!.step;
    // a paragraph that held only the marker
    if (n.type === "paragraph" && n.children.length === 0) return [];
    return [{ type: "sliderNoteStep", data: { hName: "div", hProperties: { className: ["note-step"], "data-note-step": String(step) } }, children: [n] } as never];
  });
  return true;
}

/** `data-note-step` of a list item marked by markNoteSteps (merged after prepareMdast). */
export function noteStepOf(node: { data?: unknown }): number | undefined {
  return (node.data as { sliderNoteStep?: number } | undefined)?.sliderNoteStep;
}
