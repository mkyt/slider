import type { Root, RootContent, ListItem, Paragraph } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Properties } from "hast";
import { BLOCK_ATTRS, hasPlacement, imageBox, parseBox } from "./box.js";
import { fileOf } from "./source-map.js";
import type { DeckGrid, Diagnostic } from "./types.js";

/**
 * Flow containers and `:::block` (design §2.4).
 *
 * Runs on a slide's mdast after component expansion and before step numbering:
 *
 * - `:::block` becomes an in-flow box (`name: "box"`, `data.sliderBlock`); attributes that only
 *   mean something for a placed box warn (`block`) and are dropped. A `:::box` without placement
 *   attributes gives the warning `box-in-flow` and is treated as a block.
 * - `:::cols` / `:::grid` / `:::swap` get their cells: the items of a single list, else the blocks
 *   (a `:::block` / `:::box` / `:::step` child is the cell itself). Cells carry `data.sliderCell`
 *   (the class names to add); plain cells are `sliderCell` nodes rendered as `div.cell`. The
 *   container gets `data.sliderFlow` and its hast properties (prepareMdast keeps them).
 *
 * Step numbers of cells (`steps` on cols / grid) and of swap layers are assigned by assignSteps.
 */
export type FlowKind = "cols" | "grid" | "swap";

export interface FlowData {
  kind: FlowKind;
  props: Properties;
}

export const FLOW_KINDS = new Set<string>(["cols", "grid", "swap"]);
export const CELL_NODE = "sliderCell";

const ATTRS: Record<FlowKind, string[]> = {
  cols: ["ratio", "gap", "valign", "align", "steps", "id", "class"],
  grid: ["cols", "gap", "valign", "align", "steps", "id", "class"],
  swap: ["at", "valign", "align", "id", "class"],
};
const SPACE: Record<string, string> = { s: "var(--space-s)", m: "var(--space-m)", l: "var(--space-l)" };
const VALIGN: Record<string, string> = { top: "start", center: "center", bottom: "end" };
const ALIGN = new Set(["left", "center", "right"]);

interface Env {
  diagnostics: Diagnostic[];
  slide: number;
  file: string;
  grid: DeckGrid;
}

export function prepareFlow(root: Root, env: Env): void {
  const diag = (severity: Diagnostic["severity"], code: string, message: string, n: RootContent) =>
    env.diagnostics.push({ severity, code, message, slide: env.slide, source: { file: fileOf(n, env.file), line: n.position?.start.line, column: n.position?.start.column } });

  const walk = (parent: { children: RootContent[] }) => {
    for (const n of parent.children) {
      if (n.type === "containerDirective") {
        if (n.name === "block") toBlock(n, diag);
        else if (n.name === "box" && !hasPlacement(n.attributes) && !(n.data as { sliderBlock?: boolean } | undefined)?.sliderBlock) {
          diag(
            "warning",
            "box-in-flow",
            ":::box needs placement attributes (x y anchor frame col row reserve wrap); rendered as a :::block — write :::block for a container in the flow",
            n,
          );
          toBlock(n, diag);
        }
        else if (FLOW_KINDS.has(n.name)) toFlow(n, env, diag);
      }
      if ("children" in n && Array.isArray(n.children)) walk(n as { children: RootContent[] });
    }
  };
  walk(root);
}

type Diag = (severity: Diagnostic["severity"], code: string, message: string, n: RootContent) => void;

function toBlock(n: ContainerDirective, diag: Diag): void {
  const attrs: Record<string, string | null | undefined> = {};
  const dropped: string[] = [];
  for (const [k, v] of Object.entries(n.attributes ?? {})) {
    if (BLOCK_ATTRS.has(k)) attrs[k] = v;
    else dropped.push(k);
  }
  if (dropped.length) {
    diag(
      "warning",
      "block",
      `block: ${dropped.map((k) => `\`${k}\``).join(", ")} ignored (a block stays in the flow; use :::box to place it)`,
      n as RootContent,
    );
  }
  n.name = "box";
  n.attributes = attrs;
  n.data = { ...n.data, sliderBlock: true } as never;
}

function toFlow(n: ContainerDirective, env: Env, diag: Diag): void {
  const kind = n.name as FlowKind;
  const self = n as RootContent;
  const known = ATTRS[kind];
  const a: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.attributes ?? {})) a[k] = v ?? "";
  const extra: Record<string, string> = {};
  for (const k of Object.keys(a)) {
    if (known.includes(k)) continue;
    diag("warning", "flow-attr", `${kind}: unknown attribute \`${k}\` (${known.join(", ")}); passed through as data-${k}`, self);
    extra[k] = a[k]!;
  }

  // cells
  const blocks = (n.children as RootContent[]).filter((c) => !(c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel);
  const inFlow = blocks.filter((c) => !isPlaced(c, env.grid));
  const placed = blocks.filter((c) => isPlaced(c, env.grid));
  const cls = kind === "swap" ? ["cell", "swap-layer"] : ["cell"];
  let cells: RootContent[];
  if (inFlow.length === 1 && inFlow[0]!.type === "list") {
    cells = (inFlow[0]!.children as ListItem[]).map((li) => cellOf(li.children as RootContent[], cls, li, li.data));
  } else {
    cells = inFlow.map((c) => {
      if (c.type === "paragraph") checkImages(c, kind, diag);
      if (c.type === "containerDirective" && c.name === "block") toBlock(c, diag);
      if (c.type === "containerDirective" && (c.name === "box" || c.name === "step")) {
        c.data = { ...c.data, sliderCell: cls } as never;
        return c;
      }
      return cellOf([c], cls, c);
    });
  }
  // placed boxes stay where they were written (they leave the flow later)
  n.children = [...cells, ...placed] as never;

  // look
  const style: string[] = [];
  const props: Properties = {};
  const classes = ["flow", `flow-${kind}`];
  if (a.class) classes.push(...a.class.split(/\s+/).filter(Boolean));
  if (a.id) props.id = a.id;
  if (kind === "cols") {
    let parts: number[] | undefined;
    if ("ratio" in a) {
      parts = parseParts(a.ratio!);
      if (!parts) diag("warning", "flow-attr", `cols: invalid ratio="${a.ratio}" (positive numbers joined by ":", e.g. 2:1); using equal columns`, self);
    }
    if (parts && parts.length !== cells.length) {
      diag(
        "warning",
        "cols-count",
        `cols: ratio=${a.ratio} has ${parts.length} columns but there are ${cells.length} cells (wrap a column of several blocks in :::block)`,
        self,
      );
    }
    const cols = parts ?? Array.from({ length: Math.max(1, cells.length) }, () => 1);
    style.push(`grid-template-columns:${cols.map((p) => `minmax(0, ${p}fr)`).join(" ")}`);
  } else if (kind === "grid") {
    let cols: number | undefined;
    if ("cols" in a) {
      const v = Number(a.cols);
      if (Number.isInteger(v) && v >= 1) cols = v;
      else diag("warning", "flow-attr", `grid: invalid cols="${a.cols}" (an integer >= 1); using the default`, self);
    }
    const count = Math.max(1, cells.length);
    cols ??= Math.ceil(count / Math.ceil(count / 4));
    style.push(`grid-template-columns:repeat(${cols}, minmax(0, 1fr))`);
  }
  if ("gap" in a) {
    const g = a.gap!.trim();
    if (SPACE[g]) style.push(`--flow-gap:${SPACE[g]}`);
    else if (/^\d+(\.\d+)?(px)?$/.test(g)) style.push(`--flow-gap:${parseFloat(g)}px`);
    else diag("warning", "flow-attr", `${kind}: gap="${g}" must be s, m, l or logical px`, self);
  }
  if ("valign" in a) {
    if (VALIGN[a.valign!]) props.dataValign = a.valign;
    else diag("warning", "flow-attr", `${kind}: valign="${a.valign}" must be top, center or bottom`, self);
  }
  if ("align" in a) {
    if (ALIGN.has(a.align!)) props.dataAlign = a.align;
    else diag("warning", "flow-attr", `${kind}: align="${a.align}" must be left, center or right`, self);
  }
  if (kind === "swap" && cells.length < 2) diag("warning", "swap-layers", `swap: ${cells.length} layer${cells.length === 1 ? "" : "s"}; a swap shows its layers one at a time and needs at least two`, self);
  for (const [k, v] of Object.entries(extra)) props[`data-${k}`] = v;
  props.className = classes;
  if (style.length) props.style = style.join(";");
  n.data = { ...n.data, sliderFlow: { kind, props } satisfies FlowData } as never;
}

function cellOf(children: RootContent[], cls: string[], at: { position?: RootContent["position"] }, data?: unknown): RootContent {
  // a list item's block attributes (`- text {.lead}`) stay with its first paragraph
  const ba = (data as { blockAttrs?: unknown } | undefined)?.blockAttrs;
  const first = children[0];
  if (ba && first?.type === "paragraph" && !(first.data as { blockAttrs?: unknown } | undefined)?.blockAttrs) {
    first.data = { ...first.data, blockAttrs: ba } as never;
  }
  return { type: CELL_NODE, children, position: at.position, data: { sliderCell: cls } } as never;
}

/** A placed box (or image shorthand) inside a flow container is not a cell. */
function isPlaced(n: RootContent, grid: DeckGrid): boolean {
  const box = imageBox(n) ?? (n.type === "containerDirective" && n.name === "box" ? n : undefined);
  return !!box && hasPlacement(box.attributes) && parseBox(box.attributes, grid, () => {}).placed;
}

/** Several images on consecutive lines are one paragraph, so one cell (design §2.4). */
function checkImages(p: Paragraph, kind: FlowKind, diag: Diag): void {
  let images = 0;
  for (const c of p.children) {
    if (c.type === "image" || c.type === "imageReference") images++;
    else if (c.type === "break" || (c.type === "text" && !c.value.trim())) continue;
    else return;
  }
  if (images >= 2) {
    diag(
      "warning",
      "flow-images",
      `${kind}: ${images} images in one paragraph form one cell; write them as a list (- ![](…)) or separate them with blank lines`,
      p,
    );
  }
}

function parseParts(r: string): number[] | undefined {
  const parts = r.trim().split(":");
  if (parts.length < 1 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return undefined;
  const nums = parts.map(Number);
  return nums.every((x) => x > 0) ? nums : undefined;
}

/** Class names a cell gets (`cell`, `swap-layer`), or undefined when the node is not a cell. */
export function cellClassesOf(node: { data?: unknown }): string[] | undefined {
  return (node.data as { sliderCell?: string[] } | undefined)?.sliderCell;
}

export function flowOf(node: { data?: unknown }): FlowData | undefined {
  return (node.data as { sliderFlow?: FlowData } | undefined)?.sliderFlow;
}

export function isBlockBox(node: { data?: unknown }): boolean {
  return (node.data as { sliderBlock?: boolean } | undefined)?.sliderBlock === true;
}
