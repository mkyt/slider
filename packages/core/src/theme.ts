import { readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { AssetMap, Diagnostic } from "./types.js";
import { ANCHOR_NAMES, readAnchor } from "./anchor.js";
import { cssWithAssets, registerAsset, type AssetSink } from "./css-assets.js";

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const Range = z.union([z.number().int(), z.string().regex(/^\d+(\.\.\d+)?$/)]);
const CssDecls = z.record(z.string(), z.union([z.string(), z.number()]));

export const SlotSpecSchema = z
  .object({
    col: Range.optional(),
    row: Range.optional(),
    style: z.string().optional(),
    fit: z.enum(["shrink", "none"]).optional(),
    "min-scale": z.number().min(0.1).max(1).optional(),
    "fit-group": z.boolean().optional(),
    valign: z.enum(["top", "center", "bottom"]).optional(),
    /** Template used when the slot has no content, e.g. "{{author}}" */
    content: z.string().optional(),
    /**
     * Placement in logical px instead of grid cells alone (design §3.2): offsets from `anchor` of
     * `frame` (the grid area of `col` / `row`, else the content area; or the whole slide).
     * Width and height default to the frame's.
     */
    x: z.number().optional(),
    y: z.number().optional(),
    w: z.number().positive().optional(),
    h: z.number().positive().optional(),
    anchor: z.string().optional(),
    frame: z.enum(["content", "slide"]).optional(),
  })
  .strict();

export const LayoutSpecSchema = z
  .object({
    params: z.record(z.string(), z.object({ default: z.string().optional() })).optional(),
    slots: z.record(z.string(), SlotSpecSchema).default({}),
    css: CssDecls.optional(),
  })
  .strict();

const Box4 = z.union([z.number(), z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number(), z.number(), z.number()])]);

export const FontSchema = z.union([
  z.object({
    family: z.string(),
    src: z.string(),
    weight: z.union([z.number(), z.string()]).optional(),
    style: z.string().optional(),
    /** CSS `unicode-range`: the face is used only for these characters (e.g. Latin italics added to a CJK family) */
    "unicode-range": z.string().regex(/^\s*[Uu]\+[0-9A-Fa-f?]{1,6}(-[0-9A-Fa-f]{1,6})?(\s*,\s*[Uu]\+[0-9A-Fa-f?]{1,6}(-[0-9A-Fa-f]{1,6})?)*\s*$/, "a list of U+XXXX or U+XXXX-YYYY").optional(),
  }).strict(),
  /** A stylesheet containing @font-face rules (e.g. a fontsource package). Relative urls are served as assets. */
  z.object({ css: z.string() }).strict(),
  /**
   * A font installed on the machine, by family name (design §3.3): not bundled, so exports depend on
   * the machine. The renderer reports `font-system-missing` when it is not installed.
   */
  z.object({ system: z.string().min(1) }).strict(),
]);

export const MasterElementSchema = z
  .object({
    type: z.enum(["page-number", "text"]),
    frame: z.enum(["slide", "content"]).default("slide"),
    anchor: z.string().default("top-left"),
    x: z.number().default(0),
    y: z.number().default(0),
    /** Size in logical px (design §3.3): a band of fixed size, drawn even when its text is empty */
    w: z.number().positive().optional(),
    h: z.number().positive().optional(),
    style: z.string().optional(),
    /** Template. For `page-number` the default is "{{slide.number}}" */
    content: z.string().optional(),
    /** Extra class names (space-separated), for theme CSS that styles one element */
    class: z.string().optional(),
  })
  .strict();

export const ThemeSchema = z
  .object({
    name: z.string(),
    grid: z.object({ gap: z.number().default(24), margin: Box4.default([80, 96]) }).strict().default({ gap: 24, margin: [80, 96] }),
    fonts: z.array(FontSchema).default([]),
    tokens: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
    "paragraph-styles": z.record(z.string(), CssDecls).default({}),
    "char-styles": z.record(z.string(), CssDecls).default({}),
    /** `:::box{style=<name>}` → `.bs-<name>` (design §2.4) */
    "box-styles": z.record(z.string(), CssDecls).default({}),
    /**
     * Looks of the step states (design §2.6): `step-style: <name>` (deck / slide) or
     * `:::steps{style=<name>}` → `.ss-<name>`. `past`: revealed at an earlier step; `current`:
     * revealed at this step. Not-yet-revealed and `until`-hidden elements stay hidden.
     */
    "step-styles": z.record(z.string(), z.object({ past: CssDecls.optional(), current: CssDecls.optional() }).strict()).default({}),
    master: z
      .object({
        background: z.string().optional(),
        elements: z.array(MasterElementSchema).default([]),
      })
      .strict()
      .default({ elements: [] }),
    layouts: z.record(z.string(), LayoutSpecSchema).default({}),
    css: z.string().optional(),
  })
  // plugin-defined sections (diagram:, highlight:, ...) are allowed
  .catchall(z.unknown());

export type Theme = z.infer<typeof ThemeSchema>;
export type SlotSpec = z.infer<typeof SlotSpecSchema>;
export type LayoutSpec = z.infer<typeof LayoutSpecSchema>;
export type MasterElement = z.infer<typeof MasterElementSchema>;

export interface LoadedTheme {
  theme: Theme;
  dir: string;
  file: string;
}

// ---------------------------------------------------------------------------
// Engine contract: layout kinds and slot names are fixed by the engine.
// ---------------------------------------------------------------------------

export interface LayoutContract {
  slots: string[];
  defaultSlot: string | null;
  params: string[];
}

export const LAYOUTS: Record<string, LayoutContract> = {
  title: { slots: ["title", "subtitle", "meta"], defaultSlot: "subtitle", params: [] },
  section: { slots: ["title", "subtitle"], defaultSlot: "subtitle", params: ["number"] },
  content: { slots: ["title", "body"], defaultSlot: "body", params: [] },
  "two-col": { slots: ["title", "left", "right"], defaultSlot: "left", params: ["ratio"] },
  compare: { slots: ["title", "left-head", "left", "right-head", "right"], defaultSlot: "left", params: ["ratio"] },
  media: { slots: ["title", "media", "caption", "body"], defaultSlot: "body", params: ["side"] },
  statement: { slots: ["body"], defaultSlot: "body", params: ["align"] },
  agenda: { slots: ["title", "body"], defaultSlot: "body", params: [] },
  blank: { slots: [], defaultSlot: null, params: [] },
};

export const ALL_SLOT_NAMES = new Set(Object.values(LAYOUTS).flatMap((l) => l.slots));

/** Layouts that hide master elements (footer, page number) by default. */
export const MASTERLESS_LAYOUTS = new Set(["title", "section"]);

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export interface ThemeResolveOptions {
  deckDir: string;
  /** name → directory containing theme.yaml */
  builtinThemes?: Record<string, string>;
}

export function resolveThemeDir(name: string, opts: ThemeResolveOptions): string | undefined {
  const candidates: string[] = [];
  if (name.startsWith(".") || name.startsWith("/") || name.includes(path.sep)) {
    candidates.push(path.resolve(opts.deckDir, name));
  } else {
    candidates.push(path.join(opts.deckDir, "themes", name));
    const builtin = opts.builtinThemes?.[name];
    if (builtin) candidates.push(builtin);
  }
  for (const c of candidates) {
    const dir = existsSync(c) && statSync(c).isFile() ? path.dirname(c) : c;
    if (existsSync(path.join(dir, "theme.yaml"))) return dir;
  }
  return undefined;
}

export function loadTheme(dir: string, diagnostics: Diagnostic[]): LoadedTheme {
  const file = path.join(dir, "theme.yaml");
  const raw = parseYaml(readFileSync(file, "utf8")) ?? {};
  const parsed = ThemeSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      diagnostics.push({
        severity: "error",
        code: "theme-schema",
        message: `${file}: ${issue.path.join(".") || "(root)"}: ${issue.message}`,
        source: { file },
      });
    }
    // fall back to an empty theme so the deck still renders
    return { theme: ThemeSchema.parse({ name: path.basename(dir) }), dir, file };
  }
  for (const [name, layout] of Object.entries(parsed.data.layouts)) {
    const contract = LAYOUTS[name];
    if (!contract) {
      diagnostics.push({
        severity: "warning",
        code: "theme-layout",
        message: `${file}: layouts.${name}: unknown layout (${Object.keys(LAYOUTS).join(" / ")}); layout kinds are fixed by the engine, so this entry is never used`,
        source: { file },
      });
      continue;
    }
    for (const slot of Object.keys(layout.slots)) {
      if (contract.slots.includes(slot)) continue;
      diagnostics.push({
        severity: "warning",
        code: "theme-layout",
        message: `${file}: layouts.${name}.slots.${slot}: "${name}" has no slot "${slot}" (${contract.slots.join(" / ") || "no slots"}); this entry is never used`,
        source: { file },
      });
    }
    for (const [slot, spec] of Object.entries(layout.slots)) {
      if (spec.anchor === undefined || readAnchor(spec.anchor)) continue;
      diagnostics.push({
        severity: "warning",
        code: "theme-anchor",
        message: `${file}: layouts.${name}.slots.${slot}: unknown anchor "${spec.anchor}" (${ANCHOR_NAMES}); using top-left`,
        source: { file },
      });
      spec.anchor = "top-left";
    }
  }
  parsed.data.master.elements.forEach((el, i) => {
    if (readAnchor(el.anchor)) return;
    diagnostics.push({
      severity: "warning",
      code: "theme-anchor",
      message: `${file}: master.elements.${i}: unknown anchor "${el.anchor}" (${ANCHOR_NAMES}); using top-left`,
      source: { file },
    });
    el.anchor = "top-left";
  });
  return { theme: parsed.data, dir, file };
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** True when a slot spec places the slot in px (`x y w h anchor frame`) rather than by grid cells alone. */
export function isPlacedSlot(spec: SlotSpec): boolean {
  return ["x", "y", "w", "h", "anchor", "frame"].some((k) => spec[k as keyof SlotSpec] !== undefined);
}

/**
 * CSS of a placed slot. The slot stays a child of `.slide-content` (fit, reserve and the editor find
 * it there) and is absolutely positioned: in its grid area when `col` / `row` are given, else in the
 * content area; `frame: slide` extends the frame by the margins to the whole slide.
 */
export function placedSlotCss(spec: SlotSpec, area: { col: [number, number]; row: [number, number] }): string[] {
  const [v, hz] = readAnchor(spec.anchor ?? "top-left") ?? ["top", "left"];
  const x = spec.x ?? 0;
  const y = spec.y ?? 0;
  const out = ["position:absolute"];
  if (spec.frame === "slide") {
    // offsets from the slide's edges, expressed against the content area (the containing block)
    const edge = (len: number, margin: string) => `calc(${len}px - var(--margin-${margin}))`;
    const mid = (len: number, a: string, b: string) => `calc(50% + (var(--margin-${b}) - var(--margin-${a})) / 2 + ${len}px)`;
    out.push(hz === "left" ? `left:${edge(x, "left")}` : hz === "right" ? `right:${edge(-x, "right")}` : `left:${mid(x, "left", "right")}`);
    out.push(v === "top" ? `top:${edge(y, "top")}` : v === "bottom" ? `bottom:${edge(-y, "bottom")}` : `top:${mid(y, "top", "bottom")}`);
    out.push(`width:${spec.w !== undefined ? `${spec.w}px` : "calc(100% + var(--margin-left) + var(--margin-right))"}`);
    out.push(`height:${spec.h !== undefined ? `${spec.h}px` : "calc(100% + var(--margin-top) + var(--margin-bottom))"}`);
  } else {
    if (spec.col !== undefined || spec.row !== undefined) {
      out.push(`grid-column:${area.col[0]} / ${area.col[1] + 1}`, `grid-row:${area.row[0]} / ${area.row[1] + 1}`);
    }
    out.push(hz === "left" ? `left:${x}px` : hz === "right" ? `right:${-x}px` : `left:calc(50% + ${x}px)`);
    out.push(v === "top" ? `top:${y}px` : v === "bottom" ? `bottom:${-y}px` : `top:calc(50% + ${y}px)`);
    out.push(`width:${spec.w !== undefined ? `${spec.w}px` : "100%"}`, `height:${spec.h !== undefined ? `${spec.h}px` : "100%"}`);
  }
  const tx = hz === "center" ? "-50%" : "0";
  const ty = v === "center" ? "-50%" : "0";
  if (tx !== "0" || ty !== "0") out.push(`transform:translate(${tx},${ty})`);
  return out;
}

export function parseRange(v: string | number | undefined, fallback: [number, number]): [number, number] {
  if (v === undefined) return fallback;
  if (typeof v === "number") return [v, v];
  const [a, b] = v.split("..").map(Number);
  return [a!, b ?? a!];
}

export function marginBox(m: Theme["grid"]["margin"]): [number, number, number, number] {
  if (typeof m === "number") return [m, m, m, m];
  if (m.length === 2) return [m[0], m[1], m[0], m[1]];
  return m as [number, number, number, number];
}

/** `2:1` → [2, 1]. Invalid → undefined. */
export function parseRatio(r: string | undefined): [number, number] | undefined {
  if (!r) return undefined;
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(r.trim());
  if (!m) return undefined;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a > 0 && b > 0 ? [a, b] : undefined;
}

/**
 * Split `cols` grid columns by a ratio. The left part gets round(cols * a / (a + b)),
 * clamped so both sides get at least one column.
 */
export function splitColumns(cols: number, ratio: [number, number]): [[number, number], [number, number]] {
  const left = Math.min(cols - 1, Math.max(1, Math.round((cols * ratio[0]) / (ratio[0] + ratio[1]))));
  return [
    [1, left],
    [left + 1, cols],
  ];
}

// ---------------------------------------------------------------------------
// CSS generation
// ---------------------------------------------------------------------------

function decls(obj: Record<string, string | number>, indent = "    "): string {
  return Object.entries(obj)
    .map(([k, v]) => `${indent}${k}: ${v};`)
    .join("\n");
}

export function tokensToCss(selector: string, tokens: Record<string, string | number>, indent = "  "): string {
  const entries = Object.entries(tokens);
  if (entries.length === 0) return "";
  return `${indent}${selector} {\n${entries.map(([k, v]) => `${indent}  --${k}: ${v};`).join("\n")}\n${indent}}\n`;
}

function cssIdent(name: string): string {
  return name.replace(/[^\w-]/g, "_");
}

export interface ThemeCssResult {
  fontFaces: string;
  layer: string;
  /** Family names of `fonts: - { system: … }` (installed fonts, not bundled) */
  systemFonts: string[];
}

const require = createRequire(import.meta.url);

/**
 * Resolve a theme-relative path or a package specifier. Packages are looked up from the theme
 * directory first, then from `fallbackDirs` (the built-in themes), so a local theme copied from
 * a built-in one (`slider init --theme <name>`) can keep using the fonts shipped with slider.
 */
function resolveThemePath(spec: string, themeDir: string, fallbackDirs: string[] = []): string {
  if (spec.startsWith(".") || spec.startsWith("/")) return path.resolve(themeDir, spec);
  return require.resolve(spec, { paths: [themeDir, ...fallbackDirs] });
}

/** The `format()` hint for a font file, by extension (none when unknown: the browser sniffs it). */
function fontFormat(file: string): string {
  const f = ({ ".woff2": "woff2", ".woff": "woff", ".otf": "opentype", ".ttf": "truetype", ".ttc": "collection" } as Record<string, string>)[path.extname(file).toLowerCase()];
  return f ? ` format("${f}")` : "";
}

export function themeToCss(
  loaded: LoadedTheme,
  size: { width: number; height: number },
  assets: AssetSink,
  diagnostics: Diagnostic[],
  /** Directories to resolve font packages from when the theme directory has none */
  fallbackDirs: string[] = [],
): ThemeCssResult {
  const { theme, dir } = loaded;
  const fontFaces: string[] = [];
  const systemFonts: string[] = [];

  for (const font of theme.fonts) {
    if ("system" in font) {
      systemFonts.push(font.system);
      continue;
    }
    if ("css" in font) {
      let file: string;
      try {
        file = resolveThemePath(font.css, dir, fallbackDirs);
      } catch {
        diagnostics.push({ severity: "error", code: "font-missing", message: `font stylesheet not found: ${font.css}`, source: { file: loaded.file } });
        continue;
      }
      fontFaces.push(cssWithAssets(file, assets, diagnostics));
    } else {
      let file: string;
      try {
        file = resolveThemePath(font.src, dir, fallbackDirs);
      } catch {
        file = path.resolve(dir, font.src);
      }
      if (!existsSync(file)) {
        diagnostics.push({ severity: "error", code: "font-missing", message: `font file not found: ${font.src}`, source: { file: loaded.file } });
        continue;
      }
      const url = registerAsset(assets, file);
      fontFaces.push(
        `@font-face {\n  font-family: ${JSON.stringify(font.family)};\n  src: url(${JSON.stringify(url)})${fontFormat(file)};\n` +
          (font.weight !== undefined ? `  font-weight: ${font.weight};\n` : "") +
          (font.style ? `  font-style: ${font.style};\n` : "") +
          (font["unicode-range"] ? `  unicode-range: ${font["unicode-range"]};\n` : "") +
          `  font-display: block;\n}\n`,
      );
    }
  }

  const [mt, mr, mb, ml] = marginBox(theme.grid.margin);
  let out = "";
  out += tokensToCss(":root", {
    ...theme.tokens,
    "grid-gap": `${theme.grid.gap}px`,
    "margin-top": `${mt}px`,
    "margin-right": `${mr}px`,
    "margin-bottom": `${mb}px`,
    "margin-left": `${ml}px`,
  });
  for (const [name, d] of Object.entries(theme["paragraph-styles"])) {
    out += `  .ps-${cssIdent(name)} {\n${decls(d)}\n  }\n`;
  }
  for (const [name, d] of Object.entries(theme["char-styles"])) {
    out += `  .cs-${cssIdent(name)} {\n${decls(d)}\n  }\n`;
  }
  for (const [name, d] of Object.entries(theme["box-styles"])) {
    out += `  .bs-${cssIdent(name)} {\n${decls(d)}\n  }\n`;
  }
  for (const [name, d] of Object.entries(theme["step-styles"])) {
    // the class sits on the stepped element itself (:::steps{style}) or on an ancestor (slide)
    for (const state of ["past", "current"] as const) {
      const decl = d[state];
      if (!decl) continue;
      const ss = `.ss-${cssIdent(name)}`;
      out += `  ${ss}.step-${state}, ${ss} .step-${state} {\n${decls(decl)}\n  }\n`;
    }
  }
  if (theme.master.background) {
    out += `  .slide {\n    background: ${theme.master.background};\n  }\n`;
  }
  for (const [name, layout] of Object.entries(theme.layouts)) {
    if (layout.css) out += `  .slide.layout-${cssIdent(name)} {\n${decls(layout.css)}\n  }\n`;
  }
  out += `  @page {\n    size: ${size.width}px ${size.height}px;\n    margin: 0;\n  }\n`;

  if (theme.css) {
    const file = path.resolve(dir, theme.css);
    if (existsSync(file)) out += cssWithAssets(file, assets, diagnostics);
    else diagnostics.push({ severity: "warning", code: "theme-css-missing", message: `theme css not found: ${theme.css}`, source: { file: loaded.file } });
  }

  return { fontFaces: fontFaces.join("\n"), layer: out, systemFonts };
}

