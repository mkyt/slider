/**
 * Logic-less components (design §4.2): user-defined directives written in Markdown.
 *
 * ```markdown
 * <!-- components/callout.md -->
 * ---
 * params:
 *   title: { required: true }
 * ---
 * :::box{style=callout}
 * **{{title}}**
 *
 * {{children}}
 * :::
 * ```
 *
 * Called as `::name{...}` / `:::name{...} … :::` / `:name[label]{...}`. The body is rendered as
 * text (variables, each, if) and parsed; `{{children}}` is then replaced by the caller's mdast,
 * so the caller's content keeps its own positions and nesting. Every other node of the result
 * gets the call site's position.
 *
 * Lookup: deck `components/` → theme `components/` → built-in. A component shadows a plugin
 * directive of the same name (warning). Slot names and reserved directives are never components.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type { Paragraph, PhrasingContent, Root, RootContent, Text } from "mdast";
import type { ContainerDirective, LeafDirective, TextDirective } from "mdast-util-directive";
import type { Diagnostic } from "./types.js";
import { fileOf, stampPosition, type FilePosition } from "./source-map.js";
import { escapeMarkdown, renderTemplate, stringify, type TemplateContext } from "./template.js";

export interface ComponentParam {
  default?: string;
  required?: boolean;
}

export interface ComponentDef {
  name: string;
  file: string;
  origin: "deck" | "theme" | "builtin";
  params: Record<string, ComponentParam>;
  body: string;
}

const FRONTMATTER_RE = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;
const NAME_RE = /^[A-Za-z][\w-]*$/;

export interface ComponentDirs {
  deck: string;
  /** the theme's components, then those of the themes it extends */
  theme?: string[];
  builtin?: string;
}

export class ComponentRegistry {
  private cache = new Map<string, ComponentDef | null>();
  /** Names looked up while expanding (not by `list()`) */
  private used = new Set<string>();
  private listing = false;

  constructor(
    private dirs: ComponentDirs,
    private files: Set<string>,
    private diagnostics: Diagnostic[],
  ) {}

  get(name: string): ComponentDef | undefined {
    if (!NAME_RE.test(name)) return undefined;
    if (!this.listing) this.used.add(name);
    if (this.cache.has(name)) return this.cache.get(name) ?? undefined;
    let def: ComponentDef | undefined;
    const deckFile = path.join(this.dirs.deck, `${name}.md`);
    // watch the deck candidate (and the directory) so creating it later triggers a rebuild
    this.files.add(this.dirs.deck);
    this.files.add(deckFile);
    const candidates: [ComponentDef["origin"], string | undefined][] = [
      ["deck", deckFile],
      ...(this.dirs.theme ?? []).map((d): [ComponentDef["origin"], string] => ["theme", path.join(d, `${name}.md`)]),
      ["builtin", this.dirs.builtin && path.join(this.dirs.builtin, `${name}.md`)],
    ];
    for (const [origin, f] of candidates) {
      if (!f || !existsSync(f)) continue;
      this.files.add(f);
      def = this.load(name, f, origin);
      break;
    }
    this.cache.set(name, def ?? null);
    return def;
  }

  /** Every component visible to the deck (for editor completion). Loads each one. */
  list(): { name: string; origin: ComponentDef["origin"]; params: string[]; used: boolean }[] {
    const names = new Set<string>();
    for (const dir of [this.dirs.deck, ...(this.dirs.theme ?? []), this.dirs.builtin]) {
      if (!dir || !existsSync(dir)) continue;
      for (const f of readdirSync(dir)) if (f.endsWith(".md")) names.add(f.slice(0, -3));
    }
    const out: { name: string; origin: ComponentDef["origin"]; params: string[]; used: boolean }[] = [];
    this.listing = true;
    try {
      for (const name of [...names].sort()) {
        const def = this.get(name);
        if (def) out.push({ name, origin: def.origin, params: Object.keys(def.params), used: this.used.has(name) });
      }
    } finally {
      this.listing = false;
    }
    return out;
  }

  private load(name: string, file: string, origin: ComponentDef["origin"]): ComponentDef {
    const src = readFileSync(file, "utf8");
    const m = FRONTMATTER_RE.exec(src);
    const params: Record<string, ComponentParam> = {};
    if (m) {
      try {
        const fm = (parseYaml(m[1] ?? "") ?? {}) as { params?: Record<string, unknown> };
        for (const [k, v] of Object.entries(fm.params ?? {})) {
          const spec = (v ?? {}) as { default?: unknown; required?: unknown };
          params[k] = {
            default: spec.default === undefined || spec.default === null ? undefined : stringify(spec.default),
            required: spec.required === true,
          };
        }
      } catch (e) {
        this.diagnostics.push({ severity: "error", code: "component", message: `component "${name}": frontmatter: ${(e as Error).message}`, source: { file, line: 1 } });
      }
    }
    return { name, file, origin, params, body: m ? src.slice(m[0].length) : src };
  }
}

// ---------------------------------------------------------------------------
// expansion
// ---------------------------------------------------------------------------

export interface ExpandEnv {
  registry: ComponentRegistry;
  /** Parse Markdown with the deck's processor. */
  parse: (src: string, srcFile?: string) => Promise<Root>;
  /** Deck context (meta, outline, slide, section) */
  scope: TemplateContext;
  /** Names that are never components (slots, reserved directives) */
  reserved: Set<string>;
  /** Directive names owned by plugins (shadowing warns) */
  pluginDirectives: Set<string>;
  diagnostics: Diagnostic[];
  slide: number;
  file: string;
  /** Names already warned about (shadowing) */
  warned: Set<string>;
}

type Directive = ContainerDirective | LeafDirective | TextDirective;
type Parent = { children: (RootContent | PhrasingContent)[] };

const MARKER = "children";
const MAX_DEPTH = 32;

/** Expand component calls in `parent.children` (recursively), in place. */
export async function expandComponents(parent: Parent, env: ExpandEnv, stack: string[] = []): Promise<void> {
  for (let i = 0; i < parent.children.length; i++) {
    const node = parent.children[i]!;
    const isDirective = node.type === "containerDirective" || node.type === "leafDirective" || node.type === "textDirective";
    const def = isDirective ? lookupComponent(node as Directive, env) : undefined;
    if (!def) {
      if ("children" in node && Array.isArray(node.children)) await expandComponents(node as Parent, env, stack);
      continue;
    }
    const d = node as Directive;
    if (stack.includes(def.name) || stack.length >= MAX_DEPTH) {
      env.diagnostics.push({
        severity: "error",
        code: "component-cycle",
        message: `component "${def.name}" expands into itself (${[...stack, def.name].join(" → ")})`,
        slide: env.slide,
        source: at(d, env.file),
      });
      parent.children.splice(i, 1);
      i--;
      continue;
    }
    // the caller's content first (with the caller's stack), then the component's own output
    await expandComponents(d as Parent, env, stack);
    const out = await renderComponent(def, d, env);
    await expandComponents({ children: out } as Parent, env, [...stack, def.name]);
    parent.children.splice(i, 1, ...out);
    i += out.length - 1;
  }
}

function lookupComponent(d: Directive, env: ExpandEnv): ComponentDef | undefined {
  if (env.reserved.has(d.name)) return undefined;
  // `Note:This` is not a call: a text directive needs a label or attributes
  if (d.type === "textDirective" && d.children.length === 0 && Object.keys(d.attributes ?? {}).length === 0) return undefined;
  const def = env.registry.get(d.name);
  if (def && env.pluginDirectives.has(d.name) && !env.warned.has(d.name)) {
    env.warned.add(d.name);
    env.diagnostics.push({
      severity: "warning",
      code: "component-conflict",
      message: `component "${d.name}" (${path.basename(def.file)}) shadows the plugin directive of the same name`,
      source: at(d, env.file),
    });
  }
  return def;
}

async function renderComponent(def: ComponentDef, d: Directive, env: ExpandEnv): Promise<(RootContent | PhrasingContent)[]> {
  const warn = (code: string, message: string, severity: Diagnostic["severity"] = "warning") =>
    env.diagnostics.push({ severity, code, message: `component "${def.name}": ${message}`, slide: env.slide, source: at(d, env.file) });

  // ---- params
  const given = Object.fromEntries(Object.entries(d.attributes ?? {}).map(([k, v]) => [k, v ?? ""]));
  const params: Record<string, string | undefined> = {};
  for (const [k, spec] of Object.entries(def.params)) {
    const v = given[k] ?? spec.default;
    if (v === undefined && spec.required) warn("component-param", `missing required parameter "${k}"`);
    params[k] = v;
  }
  for (const k of Object.keys(given)) {
    if (!(k in def.params)) warn("component-param", `unknown parameter "${k}"`);
  }

  // ---- children: block content (container) or the label (leaf / text)
  let children: RootContent[];
  if (d.type === "containerDirective") {
    const isLabel = (c: RootContent) => c.type === "paragraph" && (c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel === true;
    if ((d.children as RootContent[]).some(isLabel)) {
      warn("component-label", `the label of a container call (":::${def.name}[…]") is not used; pass it as a parameter or write it in the content`);
    }
    children = (d.children as RootContent[]).filter((c) => !isLabel(c));
  } else {
    children = d.children.length ? [{ type: "paragraph", children: d.children as PhrasingContent[] }] : [];
  }

  // ---- render + parse
  const text = renderTemplate(def.body, [env.scope, { ...params, children: children.length > 0 }], {
    escape: escapeMarkdown,
    childrenMarker: MARKER,
    onMissing: (name) => warn("template-missing", `unknown template variable {{${name}}}`),
    onError: (m) => warn("component-template", m, "error"),
  });
  const tree = await env.parse(text);
  const position = d.position ? ({ ...d.position, file: fileOf(d, env.file) } as FilePosition) : undefined;
  stampPosition(tree, position);
  insertChildren(tree, children, () => warn("component-children", "block content used inline; only the text is kept", "info"));
  const blocks = tree.children.filter((n) => n.type !== "yaml");

  if (d.type !== "textDirective") return blocks;
  // inline call: the output must be a single paragraph
  if (blocks.length === 0) return [];
  if (blocks.length > 1 || blocks[0]!.type !== "paragraph") warn("component-inline", "inline call produced block content; only the first paragraph is kept");
  const first = blocks.find((b) => b.type === "paragraph") as Paragraph | undefined;
  return first?.children ?? [];
}

/** Replace the `{{children}}` marker with the caller's nodes (cloned per use). */
function insertChildren(tree: Root, children: RootContent[], onInlineBlocks: () => void): void {
  const inlineOf = (): PhrasingContent[] => {
    if (children.length === 1 && children[0]!.type === "paragraph") return structuredClone(children[0]!.children);
    if (children.length) onInlineBlocks();
    const out: PhrasingContent[] = [];
    for (const c of children) {
      if (c.type !== "paragraph" && c.type !== "heading") continue;
      if (out.length) out.push({ type: "text", value: " " });
      out.push(...structuredClone(c.children));
    }
    return out;
  };

  const walk = (parent: Parent) => {
    for (let i = 0; i < parent.children.length; i++) {
      let n = parent.children[i]!;
      // `注:{{children}}`: remark-directive reads `:` + the marker as a text directive with no label
      // or attributes (not a call; it would become the text `:name` later, marker included)
      if (n.type === "textDirective" && n.name.includes(MARKER) && n.children.length === 0 && Object.keys(n.attributes ?? {}).length === 0) {
        n = { type: "text", value: `:${n.name}`, position: n.position } as Text;
        parent.children[i] = n;
      }
      // a paragraph that is only the marker → the caller's blocks
      if (n.type === "paragraph" && n.children.length === 1 && n.children[0]!.type === "text" && n.children[0]!.value.trim() === MARKER) {
        if (children.length === 1 && children[0]!.type === "paragraph") {
          n.children = structuredClone(children[0]!.children); // keeps the template's {.attrs}
          continue;
        }
        const blocks = structuredClone(children);
        parent.children.splice(i, 1, ...blocks);
        i += blocks.length - 1;
        continue;
      }
      if (n.type === "text" && n.value.includes(MARKER)) {
        const parts = n.value.split(MARKER);
        const repl: PhrasingContent[] = [];
        parts.forEach((p, k) => {
          if (k > 0) repl.push(...inlineOf());
          if (p) repl.push({ ...(n as Text), value: p });
        });
        parent.children.splice(i, 1, ...repl);
        i += repl.length - 1;
        continue;
      }
      if ("children" in n && Array.isArray(n.children)) walk(n as Parent);
    }
  };
  walk(tree as Parent);
}

function at(node: { position?: FilePosition } | undefined, file: string) {
  return { file: fileOf(node, file), line: node?.position?.start.line, column: node?.position?.start.column };
}
