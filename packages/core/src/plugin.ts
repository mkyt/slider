/**
 * Plugin API (design §7.1). UNSTABLE: fixed only after the built-in plugins
 * (math, highlight, diagram, mermaid) have been written against it.
 *
 * A plugin is a plain object. Everything is optional except `name`:
 *
 * - `remark`: parser extensions (e.g. remark-math adds `$...$` syntax)
 * - `directives`: directive names the plugin owns (`::name`, `:::name`, `:name`)
 * - `transform`: mdast → hast, keyed by mdast node type, plus `directive` for owned directives
 * - `options` / `themeSchema`: validation of the deck frontmatter section `<name>:` and the
 *   theme section `<themeSchema.key>:`
 * - `assets.css`: stylesheets put in the `plugin` cascade layer (below the theme)
 * - `themeCss`: CSS generated from the theme section, put in the `theme` layer
 * - `client`: a self-contained browser ES module (`export default { selector, mount, measure }`)
 */
import type { ElementContent } from "hast";
import type { Nodes as MdastNodes, RootContent } from "mdast";
import type { Pluggable } from "unified";
import type { Diagnostic, OutlineSection, SectionState, Severity } from "./types.js";

/** Anything with zod's `safeParse` (avoids tying plugins to core's zod instance). */
export interface Schema<T> {
  safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

export type HastResult = ElementContent | ElementContent[] | undefined;

export interface TransformContext<Options = unknown, ThemeSection = unknown> {
  /** Plugin name */
  plugin: string;
  /** Validated deck frontmatter section `<name>:` */
  options: Options;
  /** Validated theme section (`themeSchema.key`) */
  theme: ThemeSection;
  /** Per-compile scratch space for this plugin (e.g. KaTeX macros defined with \gdef). */
  state: Record<string, unknown>;
  /** Deck context (design §4.1): frontmatter, current slide and section, outline */
  deck: {
    meta: Record<string, unknown>;
    slide: { index: number; number: number; label: string; total: number; appendix: boolean; id: string };
    /** Current section (`index` is -1 before the first section) */
    section: OutlineSection;
    /** Sections with their state relative to the current slide */
    outline: { sections: (OutlineSection & { state: SectionState })[] };
  };
  /** Absolute directory of the deck file */
  deckDir: string;
  /** Report a problem at `node` (or the slide). Code defaults to the plugin name. */
  report(message: string, opts?: { severity?: Severity; code?: string; node?: MdastNodes }): void;
  /** Declare a local file the output depends on (watched by `slider dev`). */
  addFile(file: string): void;
  /**
   * Serve a file to the browser (e.g. a library the client loads) and return its URL, relative
   * to the page (`/@asset/…` in dev / export, `assets/…` in a static build, which copies it).
   * Only files asked for by some transform are served / copied.
   */
  asset(file: string): string;
  /** Convert mdast children with the full pipeline (templates, styles, other plugins). */
  toHast(nodes: RootContent[]): Promise<ElementContent[]>;
}

export type TransformHandler<O = any, T = any> = (node: any, ctx: TransformContext<O, T>) => HastResult | Promise<HastResult>;

export interface DirectiveSpec {
  kind: "container" | "leaf" | "text";
  /**
   * Editor completion hints: attribute name → suggested values (empty = free-form).
   * Not validated by the engine (the transform reports bad values).
   */
  attributes?: Record<string, string[]>;
}

export interface SliderPlugin<Options = any, ThemeSection = any> {
  name: string;
  /** Extra remark plugins (syntax extensions). Applied to the whole deck. */
  remark?: Pluggable[];
  directives?: Record<string, DirectiveSpec>;
  /**
   * mdast node type → hast. The special key `directive` receives the plugin's own directives.
   * `code:<lang>` owns the code blocks of one language and takes precedence over `code`
   * (e.g. mermaid next to highlight). Returning `undefined` falls back to the default conversion.
   */
  transform?: Record<string, TransformHandler<Options, ThemeSection>>;
  /** Frontmatter section `<name>:` (absent → `{}`; `<name>: false` disables the plugin). */
  options?: Schema<Options>;
  themeSchema?: { key: string; schema: Schema<ThemeSection> };
  assets?: { css?: string[] };
  /** CSS derived from the validated theme section, emitted into the `theme` layer. */
  themeCss?: (theme: ThemeSection) => string;
  /** Absolute path of the browser client module. */
  client?: string;
}

export function definePlugin<O = Record<string, unknown>, T = undefined>(p: SliderPlugin<O, T>): SliderPlugin<O, T> {
  return p;
}

// ---------------------------------------------------------------------------
// client (browser side; types only — client modules must be self-contained)
// ---------------------------------------------------------------------------

export interface ClientContext {
  /** data-index of the slide containing the element */
  slide: number;
  /** "present" | "export" | ... */
  mode: string;
  warn(code: string, message: string): void;
}

/** `E` is HTMLElement in the browser; core has no DOM types. */
export interface ClientDefinition<E = unknown> {
  /** Elements to handle (searched inside the stage). */
  selector: string;
  /** Before fit: build DOM (e.g. render a diagram). */
  mount?(el: E, ctx: ClientContext): void | Promise<void>;
  /** After fit: measure / adjust. Awaited by ready(). */
  measure?(el: E, ctx: ClientContext): void | Promise<void>;
}

export function defineClient<E = unknown>(c: ClientDefinition<E>): ClientDefinition<E> {
  return c;
}

// ---------------------------------------------------------------------------
// registry (used by compile)
// ---------------------------------------------------------------------------

/** Directive names the engine reserves. */
export const RESERVED_DIRECTIVES = new Set([
  "slide",
  "notes",
  "include",
  "box",
  "block",
  "cols",
  "grid",
  "swap",
  "steps",
  "step",
]);

/**
 * The kinds each engine directive is written as (slot names are containers). A reserved name
 * written as another kind is not that directive; it gets a `directive-kind` warning that says
 * how to write it (design §2.2).
 */
export const ENGINE_DIRECTIVE_KINDS: Record<string, readonly ("leaf" | "container")[]> = {
  slide: ["leaf"],
  include: ["leaf"],
  notes: ["leaf", "container"],
  box: ["container"],
  block: ["container"],
  cols: ["container"],
  grid: ["container"],
  swap: ["container"],
  steps: ["container"],
  step: ["container"],
};

/** How to write an engine directive or slot `name` of the given kinds (for messages). */
export function directiveForm(name: string, kinds: readonly ("leaf" | "container")[]): string {
  return kinds.includes("leaf") ? `::${name}{…}` : `:::${name} … :::/${name}`;
}

export interface ActivePlugin {
  plugin: SliderPlugin;
  options: unknown;
  theme: unknown;
  state: Record<string, unknown>;
}

export interface PluginRegistry {
  active: ActivePlugin[];
  /** mdast node type → owner */
  nodes: Map<string, ActivePlugin>;
  /** directive name → owner */
  directives: Map<string, { owner: ActivePlugin; kind: DirectiveSpec["kind"] }>;
}

export interface ResolvePluginsInput {
  meta: Record<string, unknown>;
  /** Theme object (sections are looked up by `themeSchema.key`) */
  theme: Record<string, unknown> | undefined;
  /** Plugins that can be referenced by name */
  available: Record<string, SliderPlugin>;
  /** Enabled unless the deck says `<name>: false` */
  defaults: string[];
  /** Load a plugin that is not in `available` (path / package). */
  load?: (spec: string) => Promise<SliderPlugin>;
  /** Names that already have a meaning in the engine (slot names) */
  reserved: Set<string>;
  diagnostics: Diagnostic[];
  file: string;
}

export async function resolvePlugins(input: ResolvePluginsInput): Promise<PluginRegistry> {
  const { meta, diagnostics, file } = input;
  const err = (code: string, message: string, severity: Severity = "error") =>
    diagnostics.push({ severity, code, message, source: { file } });

  const requested: string[] = [...input.defaults];
  const listed = meta.plugins;
  if (listed !== undefined) {
    if (Array.isArray(listed) && listed.every((x) => typeof x === "string")) requested.push(...listed);
    else err("plugins", "frontmatter `plugins` must be a list of names");
  }

  const plugins: SliderPlugin[] = [];
  const seen = new Set<string>();
  for (const spec of requested) {
    let p = input.available[spec];
    if (!p && input.load && /[./\\]/.test(spec)) {
      try {
        p = await input.load(spec);
      } catch (e) {
        err("plugin-not-found", `cannot load plugin "${spec}": ${(e as Error).message}`);
        continue;
      }
    }
    if (!p) {
      err("plugin-not-found", `unknown plugin "${spec}"`);
      continue;
    }
    if (seen.has(p.name)) continue;
    seen.add(p.name);
    if (meta[p.name] === false) continue;
    plugins.push(p);
  }

  const registry: PluginRegistry = { active: [], nodes: new Map(), directives: new Map() };
  for (const plugin of plugins) {
    const validate = <T>(schema: Schema<T> | undefined, value: unknown, where: string): T => {
      if (!schema) return (value ?? {}) as T;
      const r = schema.safeParse(value ?? {});
      if (r.success) return r.data;
      for (const issue of r.error.issues) {
        err("plugin-options", `${where}: ${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`, "warning");
      }
      const fallback = schema.safeParse({});
      return (fallback.success ? fallback.data : {}) as T;
    };
    const options = validate(plugin.options, meta[plugin.name], `frontmatter ${plugin.name}`);
    const key = plugin.themeSchema?.key;
    const theme = key ? validate(plugin.themeSchema!.schema, input.theme?.[key], `theme ${key}`) : undefined;
    const active: ActivePlugin = { plugin, options, theme, state: {} };
    registry.active.push(active);

    for (const type of Object.keys(plugin.transform ?? {})) {
      if (type === "directive") continue;
      const other = registry.nodes.get(type);
      if (other) err("plugin-conflict", `plugins "${other.plugin.name}" and "${plugin.name}" both transform "${type}" nodes; "${plugin.name}" ignored`);
      else registry.nodes.set(type, active);
    }
    for (const [name, spec] of Object.entries(plugin.directives ?? {})) {
      const other = registry.directives.get(name);
      if (RESERVED_DIRECTIVES.has(name) || input.reserved.has(name)) {
        err("plugin-conflict", `plugin "${plugin.name}": directive name "${name}" is reserved by the engine`);
      } else if (other) {
        err("plugin-conflict", `plugins "${other.owner.plugin.name}" and "${plugin.name}" both define directive "${name}"; "${plugin.name}" ignored`);
      } else {
        if (!plugin.transform?.directive) err("plugin-invalid", `plugin "${plugin.name}" declares directive "${name}" without transform.directive`, "warning");
        registry.directives.set(name, { owner: active, kind: spec.kind });
      }
    }
  }
  return registry;
}
