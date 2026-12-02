import type { Code, Root, RootContent, ListItem } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Root as HastRoot, Element } from "hast";
import { visit } from "unist-util-visit";
import { fileOf } from "./source-map.js";
import type { Diagnostic } from "./types.js";
import { codeMeta, isHighlight } from "./code-meta.js";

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
 * The number lives in `data.sliderStep`; prepareMdast turns it into `data-step`.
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
  const mark = (n: { data?: object }, step: number) => {
    n.data = { ...n.data, sliderStep: step } as never;
    max = Math.max(max, step);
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
        const out: RootContent[] = [];
        for (const c of n.children as RootContent[]) {
          if ((c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel) continue;
          if (c.type === "list") {
            for (const li of c.children as ListItem[]) mark(li, next++);
            out.push(c);
          } else {
            const wrap: ContainerDirective = { type: "containerDirective", name: "step", attributes: {}, children: [c as never], position: c.position };
            mark(wrap, next++);
            out.push(wrap as RootContent);
          }
        }
        parent.children.splice(i, 1, ...out);
        for (const o of out) if ("children" in o) walk(o as { children: RootContent[] });
        i += out.length - 1;
        continue;
      }
      if (n.type === "containerDirective" && n.name === "step" && (n.data as { sliderStep?: number } | undefined)?.sliderStep === undefined) {
        mark(n, atOf(n) ?? max + 1);
      }
      if (n.type === "containerDirective" && n.name !== "step" && n.attributes && "steps" in n.attributes) {
        let next = atOf(n, "steps") ?? max + 1;
        for (const c of n.children as RootContent[]) {
          if (c.type === "list") for (const li of c.children as ListItem[]) mark(li, next++);
        }
      }
      if ("children" in n && Array.isArray(n.children)) walk(n as { children: RootContent[] });
    }
  };
  walk(root);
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
      const seq = el.properties?.dataStepSeq ?? el.properties?.["data-step-seq"];
      if (seq !== undefined) for (const x of String(seq).split(/\s+/).map(Number)) if (Number.isInteger(x) && x > max) max = x;
    });
  }
  return max;
}
