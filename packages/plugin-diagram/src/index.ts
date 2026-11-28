/**
 * plugin-diagram: SmartArt-like diagrams from a bullet list (design §7.2).
 *
 *   :::diagram{type=process steps}
 *   - Collect
 *     gather the logs
 *   - Analyze
 *   - Report
 *   :::
 *
 * Each top-level list item is a node: the first line is the label, the rest (following lines,
 * further paragraphs, nested lists) is the body. Structure (DOM, layout attributes, connector
 * edges) is decided here; the look comes from CSS (`diagram.css` in the plugin layer, then the
 * theme). Connectors are drawn by the client after fit, as an SVG overlay.
 *
 * DOM contract:
 *   .dg.dg-<type>[data-variant][data-edges="0>1 1>2"][data-route]  style="--dg-count; --dg-cols; ..."
 *     .dg-node[data-index][data-level][data-palette][data-step]
 *       .dg-label  .dg-body
 *     .dg-axis.dg-axis-x / .dg-axis-y (matrix)
 *     .dg-subtree[data-step] > .dg-node + .dg-children > .dg-subtree ... (hierarchy)
 *     svg.dg-connectors > g.dg-edge[data-step] > path.dg-connector + path.dg-arrowhead (client)
 *
 * Theme section:
 *   diagram: { color: var(--color-accent), palette: ["#2563eb", "#0d9488", ...] }
 *
 * Unknown types render as a plain list (with a warning).
 */
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Element, ElementContent, Properties } from "hast";
import type { ListItem, PhrasingContent, RootContent } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import { definePlugin, stepOf, type BlockAttrs, type TransformContext } from "@slider/core";

const ThemeSection = z
  .object({
    /** Main colour of diagrams (`--dg-color`) */
    color: z.string().optional(),
    /** Node colours (`--dg-palette-N`); nodes cycle through them */
    palette: z.array(z.string()).min(1).optional(),
  })
  .strict();
type ThemeSection = z.infer<typeof ThemeSection>;

const Options = z.object({}).strict();
type Options = z.infer<typeof Options>;

type Ctx = TransformContext<Options, ThemeSection>;

/** Palette size of diagram.css (a theme palette replaces it). */
const DEFAULT_PALETTE = 6;

const COMMON_ATTRS = new Set(["type", "variant", "steps", "id", "class"]);

export interface DiagramNode {
  /** Pre-order index over all nodes of the diagram */
  index: number;
  /** 1 = top-level item */
  level: number;
  label: ElementContent[];
  body: ElementContent[];
  /** Nested items (only for types that read nesting as structure, e.g. hierarchy) */
  children: DiagramNode[];
  item: ListItem;
}

interface Layout {
  /** Extra properties of the .dg element */
  props?: Properties;
  /** CSS custom properties (structural: counts, columns) */
  vars?: Record<string, string | number>;
  /** Connector edges (node index → node index), drawn by the client */
  edges?: [number, number][];
  /** Extra children after the nodes */
  extra?: ElementContent[];
  /** Per-node inline custom properties (structural: position in a cycle) */
  nodeVars?: (n: DiagramNode) => Record<string, string | number>;
  /** Palette slot of a node (0-based, before the modulo). Default: its index */
  palette?: (n: DiagramNode) => number;
  /** Render the nodes yourself (default: the top-level nodes in order) */
  render?: (node: (n: DiagramNode) => Element) => ElementContent[];
}

interface DiagramType {
  attrs: string[];
  /** Nested lists are child nodes instead of part of the body */
  nested?: boolean;
  layout(nodes: DiagramNode[], attr: (name: string) => string | undefined, ctx: Ctx, node: ContainerDirective): Layout;
}

const intAttr = (v: string | undefined, name: string, ctx: Ctx, node: ContainerDirective): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (Number.isInteger(n) && n >= 1) return n;
  ctx.report(`diagram: \`${name}=${v}\` must be an integer >= 1; ignored`, { code: "diagram-attr", node });
  return undefined;
};

const sequence = (nodes: DiagramNode[]): [number, number][] => nodes.slice(1).map((n, i) => [nodes[i]!.index, n.index]);

function walk(nodes: DiagramNode[], f: (n: DiagramNode, parent?: DiagramNode) => void, parent?: DiagramNode): void {
  for (const n of nodes) {
    f(n, parent);
    walk(n.children, f, n);
  }
}

export const TYPES: Record<string, DiagramType> = {
  /** Steps in a row (or column) joined by arrows */
  process: {
    attrs: ["dir"],
    layout(nodes, attr, ctx, node) {
      let dir = attr("dir") ?? "row";
      if (dir !== "row" && dir !== "column") {
        ctx.report(`diagram: \`dir=${dir}\` must be row or column; using row`, { code: "diagram-attr", node });
        dir = "row";
      }
      return { props: { dataDir: dir }, edges: sequence(nodes) };
    },
  },
  /** Cards in a grid */
  cards: {
    attrs: ["cols"],
    layout(nodes, attr, ctx, node) {
      const n = nodes.length;
      const cols = intAttr(attr("cols"), "cols", ctx, node) ?? Math.ceil(n / Math.ceil(n / 4));
      return { vars: { "--dg-cols": cols, "--dg-rows": Math.ceil(n / cols) } };
    },
  },
  /** Quadrants (2×2 by default) with optional axis labels */
  matrix: {
    attrs: ["cols", "x", "y"],
    layout(nodes, attr, ctx, node) {
      const n = nodes.length;
      const cols = intAttr(attr("cols"), "cols", ctx, node) ?? Math.ceil(Math.sqrt(n));
      const extra: ElementContent[] = [];
      const props: Properties = {};
      for (const axis of ["x", "y"] as const) {
        const v = attr(axis);
        if (!v) continue;
        props[`data-axis-${axis}`] = "";
        extra.push(h("div", { className: ["dg-axis", `dg-axis-${axis}`] }, [{ type: "text", value: v }]));
      }
      const rows = Math.ceil(n / cols);
      return { props, vars: { "--dg-cols": cols, "--dg-rows": rows, "--dg-axis-row": rows + 1 }, extra };
    },
  },
  /** Nodes on an ellipse, clockwise from the top, joined in a loop */
  cycle: {
    attrs: [],
    layout(nodes) {
      const edges = sequence(nodes);
      if (nodes.length > 2) edges.push([nodes[nodes.length - 1]!.index, nodes[0]!.index]);
      return { edges, nodeVars: (n) => ({ "--dg-i": n.index }) };
    },
  },
  /** A tree (nested lists), top down; several top-level items make a forest */
  hierarchy: {
    attrs: [],
    nested: true,
    layout(nodes) {
      const edges: [number, number][] = [];
      let depth = 1;
      walk(nodes, (n, parent) => {
        if (parent) edges.push([parent.index, n.index]);
        depth = Math.max(depth, n.level);
      });
      const subtree = (n: DiagramNode, node: (n: DiagramNode) => Element): Element => {
        const kids = n.children.length ? [h("div", { className: ["dg-children"] }, n.children.map((c) => subtree(c, node)))] : [];
        const el = node(n);
        // the top-level step is on the subtree so the whole branch appears together
        const step = el.properties.dataStep;
        delete el.properties.dataStep;
        return h("div", { className: ["dg-subtree"], dataStep: step }, [el, ...kids]);
      };
      return {
        props: { dataRoute: "elbow" },
        vars: { "--dg-depth": depth },
        edges,
        palette: (n) => n.level - 1,
        render: (node) => nodes.map((n) => subtree(n, node)),
      };
    },
  },
};

/** First line of the item's first paragraph = label; the rest of the item = body (and nested lists, if `nested`). */
export function splitItem(li: ListItem, nested = false): { label: PhrasingContent[]; body: RootContent[]; children: ListItem[] } {
  const all = li.children as RootContent[];
  const children = nested ? all.flatMap((c) => (c.type === "list" ? c.children : [])) : [];
  const blocks = nested ? all.filter((c) => c.type !== "list") : all;
  const [first, ...rest] = blocks;
  if (!first || first.type !== "paragraph") return { label: [], body: blocks, children };
  const label: PhrasingContent[] = [];
  const after: PhrasingContent[] = [];
  let split = false;
  for (const c of first.children) {
    if (split) after.push(c);
    else if (c.type === "break") split = true;
    else if (c.type === "text" && c.value.includes("\n")) {
      const k = c.value.indexOf("\n");
      const a = c.value.slice(0, k).trimEnd();
      const b = c.value.slice(k + 1);
      if (a) label.push({ ...c, value: a });
      if (b) after.push({ ...c, value: b });
      split = true;
    } else label.push(c);
  }
  const body: RootContent[] = after.length ? [{ type: "paragraph", children: after }, ...rest] : rest;
  return { label, body, children };
}

async function buildNodes(items: ListItem[], ctx: Ctx, nested: boolean, level = 1, counter = { n: 0 }): Promise<DiagramNode[]> {
  const out: DiagramNode[] = [];
  for (const item of items) {
    const { label, body, children } = splitItem(item, nested);
    // phrasing goes through a paragraph: at the root, to-hast puts "\n" between inline nodes
    const p = label.length ? await ctx.toHast([{ type: "paragraph", children: label }]) : [];
    const labelHast = p.flatMap((e) => (e.type === "element" ? e.children : [e]));
    const node: DiagramNode = { index: counter.n++, level, label: labelHast, body: body.length ? await ctx.toHast(body) : [], children: [], item };
    out.push(node);
    node.children = await buildNodes(children, ctx, nested, level + 1, counter);
  }
  return out;
}

function nodeElement(n: DiagramNode, palette: number, slot: number, vars: Record<string, string | number> | undefined): Element {
  const attrs = (n.item.data as { blockAttrs?: BlockAttrs } | undefined)?.blockAttrs;
  const step = stepOf(n.item);
  const children: ElementContent[] = [];
  if (n.label.length) children.push(h("div", { className: ["dg-label"] }, n.label));
  if (n.body.length) children.push(h("div", { className: ["dg-body"] }, n.body));
  return h(
    "div",
    {
      ...attrs?.attrs,
      id: attrs?.id,
      className: ["dg-node", ...(attrs?.classes ?? [])],
      dataIndex: String(n.index),
      dataLevel: String(n.level),
      dataPalette: String((slot % palette) + 1),
      dataStep: step === undefined ? undefined : String(step),
      style: vars ? styleOf(vars) : undefined,
    },
    children,
  );
}

const styleOf = (vars: Record<string, string | number>) =>
  Object.entries(vars)
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");

export async function transformDiagram(node: ContainerDirective, ctx: Ctx): Promise<ElementContent | undefined> {
  const attrs = node.attributes ?? {};
  const type = attrs.type ?? "";
  const spec = TYPES[type];
  if (!spec) {
    const known = Object.keys(TYPES).join(", ");
    ctx.report(type ? `unknown diagram type "${type}" (known: ${known}); rendered as a list` : `diagram needs a type (${known}); rendered as a list`, {
      code: "diagram-type",
      node,
    });
    return undefined;
  }
  const allowed = new Set([...COMMON_ATTRS, ...spec.attrs]);
  for (const k of Object.keys(attrs)) {
    if (!allowed.has(k)) ctx.report(`diagram ${type}: unknown attribute "${k}"`, { code: "diagram-attr", node });
  }

  const items: ListItem[] = [];
  let ignored = 0;
  for (const c of node.children as RootContent[]) {
    if (c.type === "list") items.push(...c.children);
    else ignored++;
  }
  if (ignored) ctx.report(`diagram ${type}: only list items become nodes; ${ignored} other block${ignored > 1 ? "s" : ""} ignored`, { code: "diagram-content", node });
  if (!items.length) {
    ctx.report(`diagram ${type}: no list items`, { code: "diagram-content", node });
    return undefined;
  }

  const nodes = await buildNodes(items, ctx, spec.nested ?? false);
  const layout = spec.layout(nodes, (k) => attrs[k] ?? undefined, ctx, node);
  const palette = ctx.theme?.palette?.length ?? DEFAULT_PALETTE;
  const render = (n: DiagramNode) => nodeElement(n, palette, layout.palette?.(n) ?? n.index, layout.nodeVars?.(n));
  let count = 0;
  walk(nodes, () => count++);
  const classes = (attrs.class ?? "").split(/\s+/).filter(Boolean);
  return h(
    "div",
    {
      id: attrs.id ?? undefined,
      className: ["dg", `dg-${type}`, ...classes],
      dataVariant: attrs.variant || undefined,
      dataEdges: layout.edges?.length ? layout.edges.map(([a, b]) => `${a}>${b}`).join(" ") : undefined,
      ...layout.props,
      style: styleOf({ "--dg-count": count, ...layout.vars }),
    },
    [...(layout.render ? layout.render(render) : nodes.map(render)), ...(layout.extra ?? [])],
  );
}

export default definePlugin<Options, ThemeSection>({
  name: "diagram",
  options: Options,
  themeSchema: { key: "diagram", schema: ThemeSection },
  directives: {
    diagram: {
      kind: "container",
      attributes: { type: Object.keys(TYPES), dir: ["row", "column"], cols: [], x: [], y: [], steps: [], variant: [] },
    },
  },
  transform: { directive: (node: ContainerDirective, ctx) => transformDiagram(node, ctx) },
  assets: { css: [fileURLToPath(new URL("../diagram.css", import.meta.url))] },
  themeCss: (theme) => {
    const decls: string[] = [];
    if (theme.color) decls.push(`--dg-color: ${theme.color};`);
    theme.palette?.forEach((c, i) => decls.push(`--dg-palette-${i + 1}: ${c};`));
    let css = decls.length ? `  .dg {\n${decls.map((d) => `    ${d}`).join("\n")}\n  }\n` : "";
    // diagram.css maps data-palette 1..6; a longer palette needs the rest
    for (let i = DEFAULT_PALETTE + 1; i <= (theme.palette?.length ?? 0); i++) {
      css += `  .dg-node[data-palette="${i}"] { --dg-node-color: var(--dg-palette-${i}); }\n`;
    }
    return css;
  },
  client: fileURLToPath(new URL("./client.js", import.meta.url)),
});

function h(tagName: string, properties: Properties, children: ElementContent[]): Element {
  return { type: "element", tagName, properties, children };
}
