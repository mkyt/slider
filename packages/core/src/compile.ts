import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import remarkDirective from "remark-directive";
import { remarkAltChildren, remarkSubSup } from "./subsup.js";
import { toHast } from "mdast-util-to-hast";
import { toHtml } from "hast-util-to-html";
import { visit, SKIP } from "unist-util-visit";
import { parse as parseYaml } from "yaml";
import type { Root, RootContent, Heading, Paragraph, Text, PhrasingContent, Definition, FootnoteDefinition, FootnoteReference, Nodes as MdastNodes } from "mdast";
import type { ContainerDirective, LeafDirective, TextDirective } from "mdast-util-directive";
import type { Element, ElementContent, Root as HastRoot, Properties } from "hast";

import { remarkBlockAttrs, remarkHardBreaks, type BlockAttrs } from "./block-attrs.js";
import {
  LAYOUTS,
  ALL_SLOT_NAMES,
  MASTERLESS_LAYOUTS,
  loadTheme,
  resolveThemeDir,
  ENGINE_TOKENS,
  ENGINE_TOKEN_DEFAULTS,
  themeToCss,
  tokensToCss,
  parseRange,
  parseRatio,
  splitColumns,
  isPlacedSlot,
  placedSlotCss,
  type LoadedTheme,
  type SlotSpec,
  type MasterElement,
} from "./theme.js";
import { cssWithAssets, registerAsset, type AssetSink } from "./css-assets.js";
import { engineCss } from "./engine-css.js";
import { interpolate, renderTemplate, type TemplateContext } from "./template.js";
import { expandIncludes, type IncludeEnv } from "./include.js";
import { ComponentRegistry, expandComponents } from "./components.js";
import { fileOf, stampPosition } from "./source-map.js";
import { stepMap, checkStepMap } from "./step-map.js";
import { assignSteps, countSteps, inheritStep, markNoteSteps, noteStepOf, stepOf, stepProps, stepStylesOf } from "./steps.js";
import { BOX_ONLY_ATTRS, boxProperties, boxSpecOf, imageBox, isBox, isMediaBox, parseAnchor, parseBox, placeCss, wrapSpacerHtml, type BoxSpec } from "./box.js";
import { opaqueLines, pairDirectiveFences } from "./fences.js";
import { CELL_NODE, cellClassesOf, flowOf, isBlockBox, prepareFlow } from "./flow.js";
import { directiveForm, ENGINE_DIRECTIVE_KINDS, resolvePlugins, RESERVED_DIRECTIVES, type ActivePlugin, type PluginRegistry, type SliderPlugin, type TransformContext, type TransformHandler } from "./plugin.js";
import type { AssetMap, CompiledDeck, OutlineSection, SectionState, DeckGrid, DeckSize, Diagnostic, GridArea, SlideOutput, SlotOutput } from "./types.js";

export interface CompileOptions {
  /** Absolute path of the deck file (used for relative paths and diagnostics). */
  file: string;
  /** Source text; read from `file` when omitted. */
  source?: string;
  /** Built-in themes: name → directory containing theme.yaml */
  builtinThemes?: Record<string, string>;
  /** URL prefix under which the deck directory is served. */
  deckUrlPrefix?: string;
  /** URL prefix for theme / library assets (fonts, CSS images). Default "/@asset/". */
  assetUrlPrefix?: string;
  /** Keep `hidden` slides in the output (preview). Default false. */
  includeHidden?: boolean;
  /** Plugins the deck can enable by name (`plugins: [name]`). */
  plugins?: Record<string, SliderPlugin>;
  /** Plugins enabled unless the deck disables them with `<name>: false`. */
  defaultPlugins?: string[];
  /**
   * Editor support (GUI): stamp `data-src="<path relative to the deck dir>:<line>"` on slides
   * and block elements, for click → source jumps. Off for exports. Default false.
   */
  sourceLines?: boolean;
}

const SLIDE_ATTRS = new Set(["layout", "id", "class", "style", "appendix", "bg", "footer", "hidden", "toc", "section", "level", "step-style"]);

export async function compileDeck(opts: CompileOptions): Promise<CompiledDeck> {
  const file = path.resolve(opts.file);
  const deckDir = path.dirname(file);
  const source = opts.source ?? readFileSync(file, "utf8");
  const diagnostics: Diagnostic[] = [];
  const assets: AssetMap = {};
  const sink: AssetSink = { map: assets, prefix: opts.assetUrlPrefix ?? "/@asset/" };
  /** Local files the output depends on (watched by `slider dev`). Missing files are included too. */
  const files = new Set<string>([file]);
  const deckUrlPrefix = opts.deckUrlPrefix ?? "/@deck/";
  const refs: DeckRefs = { files, assets };

  // ---- frontmatter ---------------------------------------------------------
  // Read before parsing: it decides which plugins (and so which syntax extensions) apply.
  let meta: Record<string, unknown> = {};
  const fm = FRONTMATTER_RE.exec(source);
  if (fm) {
    try {
      const v = parseYaml(fm[1] ?? "");
      if (v !== null && typeof v === "object" && !Array.isArray(v)) meta = v as Record<string, unknown>;
      else if (v != null) throw new Error("must be a mapping");
    } catch (e) {
      diagnostics.push({ severity: "error", code: "frontmatter", message: `frontmatter: ${(e as Error).message}`, source: { file, line: 1 } });
    }
  }

  const lang = typeof meta.lang === "string" ? meta.lang : "ja";
  const size = parseSize(meta.size, diagnostics, file);
  const grid = parseGrid(meta.grid, diagnostics, file);

  // ---- theme ---------------------------------------------------------------
  const themeName = typeof meta.theme === "string" ? meta.theme : "minimal";
  let loaded: LoadedTheme | undefined;
  const themeDir = resolveThemeDir(themeName, { deckDir, builtinThemes: opts.builtinThemes });
  if (themeDir) {
    loaded = loadTheme(themeDir, diagnostics, { deckDir, builtinThemes: opts.builtinThemes });
    for (const f of [...loaded.files, ...loaded.cssFiles]) files.add(f);
  }
  else {
    diagnostics.push({ severity: "error", code: "theme-not-found", message: `theme not found: ${themeName}`, source: { file } });
    const fallback = opts.builtinThemes?.minimal;
    if (fallback) loaded = loadTheme(fallback, diagnostics, { deckDir, builtinThemes: opts.builtinThemes });
  }
  const theme = loaded?.theme;
  // master images (design §3.3): served as theme assets; a missing file warns once
  const masterImages = new Map<MasterElement, string>();
  for (const el of theme?.master.elements ?? []) {
    if (el.type !== "image") continue;
    if (!el.src) diagnostics.push({ severity: "warning", code: "master-image", message: "master element of type image has no src", source: { file } });
    else if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(el.src)) masterImages.set(el, el.src);
    else if (!existsSync(el.src)) diagnostics.push({ severity: "warning", code: "master-image", message: `master image not found: ${el.src}`, source: { file } });
    else {
      masterImages.set(el, registerAsset(sink, el.src));
      files.add(el.src);
    }
  }
  const knownTokens = new Set([...Object.keys(theme?.tokens ?? {}), ...ENGINE_TOKENS]);

  // ---- plugins -------------------------------------------------------------
  const registry = await resolvePlugins({
    meta,
    theme: theme as Record<string, unknown> | undefined,
    available: opts.plugins ?? {},
    defaults: opts.defaultPlugins ?? [],
    load: (spec) => loadPluginModule(spec, deckDir, files),
    reserved: ALL_SLOT_NAMES,
    diagnostics,
    file,
  });

  // ---- parse + include -----------------------------------------------------
  // `~x~` is subscript (subsup.ts), so GFM strikethrough needs two tildes (design §2.1)
  const processor = unified().use(remarkParse).use(remarkFrontmatter, ["yaml"]).use(remarkGfm, { singleTilde: false }).use(remarkSubSup).use(remarkAltChildren).use(remarkDirective);
  for (const a of registry.active) for (const r of a.plugin.remark ?? []) processor.use(r as never);
  processor.use(remarkBlockAttrs);
  // line breaks inside paragraphs are kept unless the deck says `breaks: false` (design §2.1)
  if (meta.breaks !== false) processor.use(remarkHardBreaks);
  // the same syntax without directives, to find code / math / HTML blocks before pairing fences
  const flowOnly = unified().use(remarkParse).use(remarkFrontmatter, ["yaml"]).use(remarkGfm, { singleTilde: false });
  for (const a of registry.active) for (const r of a.plugin.remark ?? []) flowOnly.use(r as never);
  const sources = new Map<string, string>([[file, source]]);
  // fences are paired with a stack first (`:::/name`, fences.ts); `srcFile` gets the diagnostics,
  // and `sources` keeps the text that was parsed (offsets in the tree refer to it)
  const parseMd = async (src: string, srcFile?: string) => {
    const { text, issues } = pairDirectiveFences(src, () => opaqueLines(flowOnly.parse(src) as Root));
    if (srcFile) {
      sources.set(srcFile, text);
      for (const i of issues) diagnostics.push({ severity: "warning", code: i.code, message: i.message, source: { file: srcFile, line: i.line, column: i.column } });
    }
    return (await processor.run(processor.parse(text), text)) as Root;
  };
  const tree = await parseMd(source, file);
  const top: Root = { type: "root", children: tree.children.filter((n) => n.type !== "yaml") };
  await expandIncludes(top, { parse: parseMd, deckDir, file, diagnostics, files, sources });
  const sourceOf = (n: RootContent) => sources.get(fileOf(n, file)) ?? "";
  const definitions = collectDefinitions(top, { file, deckDir, deckUrlPrefix, diagnostics, refs });
  const footnotes = collectFootnotes(top, file, diagnostics);

  // ---- split into slides ---------------------------------------------------
  // each chunk remembers the breaks around it, for its source span (`SlideOutput.span`)
  const chunks: { nodes: RootContent[]; prev?: RootContent; next?: RootContent }[] = [{ nodes: [] }];
  for (const node of top.children) {
    if (node.type === "thematicBreak" && isSlideBreak(node, sourceOf(node))) {
      chunks.at(-1)!.next = node;
      chunks.push({ nodes: [], prev: node });
      continue;
    }
    if (node.type === "heading" && node.depth === 2 && isSetextDash(node, sourceOf(node))) {
      diagnostics.push({
        severity: "warning",
        code: "setext-heading",
        message: "a line followed by `---` became a heading; add a blank line before `---` to split slides",
        source: pos(file, node),
      });
    }
    chunks.at(-1)!.nodes.push(node);
  }
  // a leading `---` right after frontmatter would create an empty first slide
  const nonEmpty = chunks.filter((c, i) => c.nodes.length > 0 || i > 0 || chunks.length === 1);
  const bodyStart = (tree.children.find((n) => n.type === "yaml")?.position?.end.line ?? 0) + 1;
  /**
   * The lines a slide is written in: between the breaks around it when they are in the slide's
   * file, else from its first to its last node (so an `::include` line next to it is not part of
   * it), and the frontmatter / end of the deck file. A slide whose first and last nodes are in
   * different files (it starts in the deck and ends in an included file) has no span.
   */
  const spanOf = (c: (typeof chunks)[number]): SlideOutput["span"] => {
    const first = c.nodes[0]?.position;
    const last = c.nodes.at(-1)?.position;
    if (!first || !last) return undefined;
    const f = fileOf(c.nodes[0], file);
    if (fileOf(c.nodes.at(-1), file) !== f) return undefined;
    const text = sources.get(f) ?? "";
    const lineCount = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    const start = c.prev && fileOf(c.prev, file) === f ? c.prev.position!.end.line + 1 : !c.prev && f === file ? bodyStart : first.start.line;
    const end = c.next && fileOf(c.next, file) === f ? c.next.position!.start.line - 1 : !c.next && f === file ? lineCount : last.end.line;
    return { file: f, start, end };
  };

  // ---- slide config --------------------------------------------------------
  const makeDraft = (nodes: RootContent[], extraAttrs?: Record<string, string>): Draft => {
    const rest = [...nodes];
    let attrs: Record<string, string> = { ...extraAttrs };
    // HTML comments before `::slide` (a note heading the slide) do not count as its first element
    const firstAt = rest.findIndex((n) => !isHtmlComment(n));
    const first = rest[firstAt];
    if (first?.type === "leafDirective" && first.name === "slide") {
      attrs = { ...attrs, ...Object.fromEntries(Object.entries(first.attributes ?? {}).map(([k, v]) => [k, v ?? ""])) };
      // `section="…"` takes frontmatter values (design §4.1); other slide attributes are used as written
      const templated = Object.entries(attrs).filter(([k, v]) => k !== "section" && v.includes("{{"));
      if (templated.length) {
        diagnostics.push({
          severity: "warning",
          code: "template-attr",
          message: `"::slide" attributes: {{…}} is not replaced in attribute values (only in text and section=): ${templated.map(([k, v]) => `${k}="${v}"`).join(" ")}`,
          source: pos(file, first),
        });
      }
      rest.splice(firstAt, 1);
    }
    for (const n of rest) {
      if (n.type === "leafDirective" && n.name === "slide") {
        diagnostics.push({ severity: "warning", code: "slide-directive-position", message: "`::slide{...}` must be the first element of a slide; ignored", source: pos(file, n) });
      }
    }
    let layout = attrs.layout || "content";
    if (!LAYOUTS[layout]) {
      diagnostics.push({ severity: "warning", code: "unknown-layout", message: `unknown layout "${layout}", falling back to "content"`, source: pos(file, first) });
      layout = "content";
    }
    const contract = LAYOUTS[layout]!;
    const themeLayout = theme?.layouts[layout];
    const params: Record<string, string> = {};
    for (const p of contract.params) {
      const v = attrs[p] ?? themeLayout?.params?.[p]?.default;
      if (v !== undefined) params[p] = v;
    }
    return { nodes: rest.filter((n) => !(n.type === "leafDirective" && n.name === "slide")), attrs, layout, params, title: slideTitle(rest, layout), source: pos(file, first ?? rest[0]) };
  };
  const base = nonEmpty.map((c) => ({ ...makeDraft(c.nodes), span: spanOf(c) }));

  // ---- insert rules (design §4.3) --------------------------------------------
  const drafts = await applyInsertRules(base, meta.insert, {
    makeDraft,
    line: frontmatterKeyLine(fm?.[1], "insert"),
    file,
    diagnostics,
    include: { parse: parseMd, deckDir, file, diagnostics, files, sources },
  });

  // ---- hidden slides -------------------------------------------------------
  const visible = drafts.filter((d) => opts.includeHidden || !isTrue(d.attrs.hidden));

  // ---- outline (deck context, design §4.1) ---------------------------------
  // Page numbers count only non-hidden slides, so preview (includeHidden) and export agree.
  // From the first `::slide{appendix}` on, slides are the appendix (design §2.2): labelled A1, A2 …
  // (or the attribute's value as the prefix) and left out of the total
  const appendixAt = visible.findIndex((d) => d.attrs.appendix !== undefined && !isFalse(d.attrs.appendix));
  const appendixValue = appendixAt < 0 ? "" : visible[appendixAt]!.attrs.appendix!;
  const appendixPrefix = appendixValue && appendixValue !== "true" ? appendixValue : "A";
  for (const [i, d] of visible.entries()) {
    if (d.attrs.appendix !== undefined && i !== appendixAt) {
      diagnostics.push({ severity: "warning", code: "appendix-again", message: "the appendix already started on an earlier slide; `appendix` here has no effect", slide: i, source: d.source });
    }
  }
  const isAppendix = (i: number) => appendixAt >= 0 && i >= appendixAt;
  const total = visible.filter((d, i) => !isTrue(d.attrs.hidden) && !isAppendix(i)).length;
  const numbers: number[] = [];
  const labels: string[] = [];
  {
    let shown = 0;
    let extra = 0;
    for (const [i, d] of visible.entries()) {
      const hidden = isTrue(d.attrs.hidden);
      numbers.push(hidden ? shown : ++shown);
      if (isAppendix(i)) labels.push(`${appendixPrefix}${hidden ? extra : ++extra}`);
      else labels.push(String(numbers[i]));
    }
  }
  const outline: OutlineSection[] = [];
  const sectionOfDraft = new Map<Draft, OutlineSection>();
  /** open sections by level (index 0 = level 1) and the count of sections per level under them */
  const open: OutlineSection[] = [];
  const counts: number[] = [];
  for (const [index, d] of visible.entries()) {
    // a section starts at a `layout=section` slide, or at any slide with `section` / `section="Title"`
    const named = d.attrs.section;
    const starts = d.layout === "section" || named !== undefined;
    if (d.attrs.level !== undefined && !starts) {
      diagnostics.push({ severity: "warning", code: "section-level", message: "`level` has no effect: this slide does not start a section (add `section` or `layout=section`)", slide: index, source: d.source });
    }
    if (!starts || isTrue(d.attrs.hidden)) continue;
    let level = 1;
    if (d.attrs.level !== undefined) {
      const n = Number(d.attrs.level);
      if (Number.isInteger(n) && n >= 1) level = n;
      else diagnostics.push({ severity: "warning", code: "section-level", message: `invalid section level "${d.attrs.level}" (an integer >= 1); using 1`, slide: index, source: d.source });
    }
    // a level deeper than the open ones nests under the deepest open section
    level = Math.min(level, open.length + 1);
    open.length = level - 1;
    counts.length = level;
    counts[level - 1] = (counts[level - 1] ?? 0) + 1;
    const title = interpolate(named || d.title, { ...meta, meta }).trim();
    if (!title) {
      diagnostics.push({ severity: "warning", code: "section-title", message: "this slide starts a section but has no title; write `section=\"Title\"`", slide: index, source: d.source });
    }
    const entry: OutlineSection = {
      id: d.attrs.id || `section-${outline.length + 1}`,
      title,
      tocTitle: d.attrs.toc || title,
      index: outline.length,
      number: counts[level - 1]!,
      level,
      parent: open[level - 2]?.id ?? "",
      slideIndex: index,
      page: numbers[index]!,
    };
    open[level - 1] = entry;
    outline.push(entry);
    sectionOfDraft.set(d, entry);
  }
  // each slide belongs to the latest section; a slide inserted *before* a section belongs to it
  const sectionOf: (OutlineSection | undefined)[] = [];
  {
    let cur: OutlineSection | undefined;
    for (const d of visible) {
      cur = sectionOfDraft.get(d) ?? (d.insertedBefore && sectionOfDraft.get(d.insertedBefore)) ?? cur;
      sectionOf.push(cur);
    }
  }

  const components = new ComponentRegistry(
    {
      deck: path.join(deckDir, "components"),
      theme: loaded?.componentDirs,
      builtin: BUILTIN_COMPONENTS,
    },
    files,
    diagnostics,
  );
  const reservedNames = new Set([...RESERVED_DIRECTIVES, ...ALL_SLOT_NAMES]);
  const srcOf = opts.sourceLines ? (f: string, line: number | undefined) => sourceAttr(deckDir, f, line) : undefined;
  const pluginDirectives = new Set(registry.directives.keys());
  const warned = new Set<string>();

  // ---- build output ----------------------------------------------------------
  const slides: SlideOutput[] = [];
  const stage: Element = h("div", { className: ["slider-stage"] }, []);
  let slideCss = "";

  for (const [index, d] of visible.entries()) {
    const cur = sectionOf[index];
    const ancestors = new Set<string>();
    for (let s = cur; s?.parent; s = outline.find((o) => o.id === s!.parent)) ancestors.add(s.parent);
    const sections = outline.map((s) => ({
      ...s,
      state: (!cur
        ? "upcoming"
        : s.index === cur.index
          ? "current"
          : ancestors.has(s.id) && s.index < cur.index
            ? "ancestor"
            : s.index < cur.index
              ? "done"
              : "upcoming") as SectionState,
    }));
    const empty = { id: "", title: "", tocTitle: "", index: -1, number: 0, level: 0, parent: "", slideIndex: -1, page: 0 };
    // the sections enclosing the current one, outermost first (design §4.1): chapter and section
    // titles together (`{{section.chapter.title}}`, `{{#each section.ancestors}}`)
    const enclosing = outline.filter((o) => ancestors.has(o.id)).sort((a, b) => a.level - b.level);
    const section = cur ? { ...cur, ancestors: enclosing, chapter: enclosing[0] ?? cur } : { ...empty, ancestors: [], chapter: empty };
    const ctx: TemplateContext = {
      ...meta,
      meta,
      slide: { index, number: numbers[index]!, label: labels[index]!, total, appendix: isAppendix(index), id: d.attrs.id ?? "" },
      section,
      outline: { sections },
    };
    const onMissing = (name: string, n?: { position?: unknown }) =>
      diagnostics.push({ severity: "warning", code: "template-missing", message: `unknown template variable {{${name}}}`, slide: index, source: pos(file, n as RootContent) });
    const prep: PrepareCtx = { ctx, onMissing, theme: loaded, deckDir, deckUrlPrefix, diagnostics, slide: index, file, refs, registry, meta, sink, definitions, srcOf, grid };

    // components (design §4.2), then slot assignment (so a component may provide the title)
    const expanded: Root = { type: "root", children: structuredClone(d.nodes) as Root["children"] };
    await expandComponents(expanded as never, {
      registry: components,
      parse: parseMd,
      scope: ctx,
      reserved: reservedNames,
      pluginDirectives,
      diagnostics,
      slide: index,
      file,
      warned,
    });
    // flow containers and :::block (design §2.4): cells first, so steps can number them
    prepareFlow(expanded, { diagnostics, slide: index, file, grid });
    assignSteps(expanded, { diagnostics, slide: index, file });
    // footnotes (design §2.5): numbered marks in the text, the notes in a box at the slide's bottom
    footnoteBox(expanded, footnotes, (m, n) => diagnostics.push({ severity: "warning", code: "undefined-footnote", message: m, slide: index, source: pos(file, n) }));
    // placed boxes leave the flow before slot assignment (design §2.4)
    const placed = extractBoxes(expanded, grid, (m, n) => diagnostics.push({ severity: "warning", code: "box", message: m, slide: index, source: pos(file, n) }));
    const { slots: draftSlots, notes: draftNotes } = assignSlots(expanded.children, d.layout, diagnostics, file);

    const classes = ["slide", `layout-${d.layout}`];
    if (d.attrs.class) classes.push(...d.attrs.class.split(/\s+/).filter(Boolean));
    if (isTrue(d.attrs.hidden)) classes.push("is-hidden");
    // slide style (design §3.3): a named look for the whole slide (dark, on a photo)
    for (const sl of (d.attrs.style ?? "").split(/\s+/).filter(Boolean)) {
      if (!theme?.["slide-styles"][sl]) diagnostics.push({ severity: "warning", code: "unknown-slide-style", message: `theme has no slide style "${sl}"`, slide: index, source: d.source });
      classes.push(`sls-${sl}`);
    }
    // step style (design §2.6): the slide's, else the deck's
    const stepStyle = d.attrs["step-style"] ?? (typeof meta["step-style"] === "string" ? meta["step-style"] : undefined);
    for (const st of (stepStyle ?? "").split(/\s+/).filter(Boolean)) {
      if (st === "none") continue;
      if (!theme?.["step-styles"][st]) diagnostics.push({ severity: "warning", code: "unknown-step-style", message: `theme has no step style "${st}"`, slide: index, source: d.source });
      classes.push(`ss-${st}`);
    }

    // tokens & unknown attributes
    const slideTokens: Record<string, string> = {};
    const contract = LAYOUTS[d.layout]!;
    for (const [k, v] of Object.entries(d.attrs)) {
      if (SLIDE_ATTRS.has(k) || contract.params.includes(k)) continue;
      if (knownTokens.has(k)) slideTokens[k] = v;
      else diagnostics.push({ severity: "warning", code: "unknown-slide-attr", message: `unknown ::slide attribute "${k}"`, slide: index, source: d.source });
    }
    if (Object.keys(slideTokens).length) slideCss += tokensToCss(`.slide[data-index="${index}"]`, slideTokens);

    const style: string[] = [];
    if (d.attrs.bg) style.push(backgroundCss(d.attrs.bg, deckDir, deckUrlPrefix, knownTokens, refs));

    const slotOutputs: SlotOutput[] = [];
    const slotHasts: HastRoot[] = [];
    const contentEl = h("div", { className: ["slide-content"] }, []);
    const themeLayout = theme?.layouts[d.layout];
    const specOf = (slotName: string): SlotSpec => ({ ...DEFAULT_SLOT_SPECS[d.layout]?.[slotName], ...themeLayout?.slots[slotName] });
    const layoutWarnings = new Set<string>();
    const areaOf = (slotName: string) =>
      slotArea(d.layout, slotName, specOf(slotName), d.params, grid, specOf("media").row, (m) => {
        if (layoutWarnings.has(m)) return;
        layoutWarnings.add(m);
        diagnostics.push({ severity: "warning", code: "layout-param", message: m, slide: index, source: d.source });
      });

    // wrap boxes float at the start of their slot's flow (design §6.2)
    for (const b of placed.filter((b) => b.spec.mode === "wrap").reverse()) {
      let target = b.spec.target ?? b.slot ?? contract.defaultSlot;
      if (target && !contract.slots.includes(target)) {
        diagnostics.push({ severity: "warning", code: "box", message: `box: layout "${d.layout}" has no slot "${target}" to wrap; using "${contract.defaultSlot ?? "(none)"}"`, slide: index, source: pos(file, b.node) });
        target = contract.defaultSlot;
      }
      if (!target) {
        diagnostics.push({ severity: "warning", code: "box", message: `box: layout "${d.layout}" has no slot to wrap; box dropped`, slide: index, source: pos(file, b.node) });
        continue;
      }
      if (!draftSlots.has(target)) draftSlots.set(target, []);
      draftSlots.get(target)!.unshift({ type: "html", value: wrapSpacerHtml(b.spec) }, b.node);
    }

    for (const slotName of contract.slots) {
      const spec = specOf(slotName);
      let nodes = draftSlots.get(slotName);
      if ((!nodes || nodes.length === 0) && spec.content) {
        const text = interpolate(spec.content, ctx, (n) => onMissing(n)).trim();
        if (text) nodes = [{ type: "paragraph", children: [{ type: "text", value: text }] }];
      }
      if (!nodes || nodes.length === 0) continue;

      const area = areaOf(slotName);
      const styleName = spec.style ?? (slotName === "title" ? "title" : "body");
      if (theme && !theme["paragraph-styles"][styleName]) {
        diagnostics.push({ severity: "info", code: "unknown-paragraph-style", message: `theme has no paragraph style "${styleName}" (slot ${d.layout}.${slotName})`, slide: index });
      }

      const root: Root = { type: "root", children: structuredClone(nodes) as Root["children"] };
      await prepareMdast(root, { ...prep, upscaleFigures: !spec.bleed && !nodes.some((n) => boxSpecOf(n)?.mode === "wrap") });
      const hast = toSlotHast(root);
      slotHasts.push(hast);
      const html = toHtml(hast, { allowDangerousHtml: true });

      const fit = spec.fit ?? "none";
      const minScale = spec["min-scale"] ?? 0.5;
      const fitGroup = spec["fit-group"] ?? false;
      const valign = spec.valign ?? "top";
      slotOutputs.push({ name: slotName, html, area, fit, minScale, fitGroup, valign });

      contentEl.children.push(
        h(
          "div",
          {
            className: ["slot", `slot-${slotName}`],
            dataSlot: slotName,
            dataFit: fit,
            dataMinScale: String(minScale),
            dataFitGroup: fitGroup ? `${d.layout}/${slotName}` : undefined,
            dataValign: valign,
            dataBleed: spec.bleed && !isPlacedSlot(spec) ? "" : undefined,
            style: isPlacedSlot(spec)
              ? placedSlotCss(spec, area).join(";")
              : `grid-column:${area.col[0]} / ${area.col[1] + 1};grid-row:${area.row[0]} / ${area.row[1] + 1}` + (spec.bleed ? bleedCss(area, grid) : ""),
          },
          [h("div", { className: ["slot-inner", `ps-${styleName}`] }, hast.children as ElementContent[])],
        ),
      );
    }

    // overlay / reserve boxes: absolutely placed over the content area or the slide
    const slideBoxes: ElementContent[] = [];
    let boxIndex = 0;
    for (const b of placed.filter((b) => b.spec.mode !== "wrap")) {
      const frame = b.spec.frame;
      let area: GridArea | undefined;
      if (b.spec.col || b.spec.row) {
        area = { col: b.spec.col ?? [1, grid.cols], row: b.spec.row ?? [1, grid.rows] };
      } else if (frame.kind === "slot") {
        if (contract.slots.includes(frame.slot)) area = areaOf(frame.slot);
        else {
          diagnostics.push({ severity: "warning", code: "box", message: `box: layout "${d.layout}" has no slot "${frame.slot}"; placed in the content area`, slide: index, source: pos(file, b.node) });
          b.spec.frame = { kind: "content" };
        }
      }
      b.node.data = { ...b.node.data, sliderBoxArea: area, sliderBoxIndex: boxIndex++ } as never;
      const root: Root = { type: "root", children: [b.node] };
      await prepareMdast(root, prep);
      const hast = toSlotHast(root);
      slotHasts.push(hast);
      (b.spec.frame.kind === "slide" || b.spec.frame.kind === "element" ? slideBoxes : contentEl.children).push(...(hast.children as ElementContent[]));
    }

    const steps = countSteps(slotHasts);
    const slideEl = h(
      "section",
      {
        className: classes,
        id: d.attrs.id || undefined,
        dataIndex: String(index),
        dataLayout: d.layout,
        dataSteps: steps ? String(steps) : undefined,
        dataSrc: srcOf?.(d.source.file, d.source.line),
        ...Object.fromEntries(Object.entries(d.params).map(([k, v]) => [`data-param-${k}`, v])),
        style: style.join(";") || undefined,
      },
      [contentEl],
    );

    // master elements
    const showMaster = d.attrs.footer !== undefined ? !isFalse(d.attrs.footer) : !MASTERLESS_LAYOUTS.has(d.layout);
    if (showMaster && theme?.master.elements.length) {
      slideEl.children.push(masterHast(theme.master.elements, ctx, (n) => onMissing(n), masterImages));
    }
    if (slideBoxes.length) slideEl.children.push(h("div", { className: ["slide-boxes"] }, slideBoxes));

    let notesHtml: string | undefined;
    let notesHast: HastRoot | undefined;
    if (draftNotes.length) {
      const root: Root = { type: "root", children: structuredClone(draftNotes) as Root["children"] };
      const marked = markNoteSteps(root);
      await prepareMdast(root, prep);
      if (marked) {
        visit(root, "listItem", (li) => {
          const n = noteStepOf(li);
          if (n !== undefined) li.data = { ...li.data, hProperties: { ...li.data?.hProperties, "data-note-step": String(n) } };
        });
      }
      const hast = toSlotHast(root);
      notesHast = hast;
      notesHtml = toHtml(hast, { allowDangerousHtml: true });
      slideEl.children.push(h("aside", { className: ["notes"] }, hast.children as ElementContent[]));
    }

    const stepEvents = stepMap(slotHasts, notesHast);
    diagnostics.push(...checkStepMap(stepEvents, steps, { slide: index, deckDir, source: d.source }));

    stage.children.push(slideEl);
    slides.push({
      index,
      id: d.attrs.id,
      layout: d.layout,
      params: d.params,
      classes,
      hidden: isTrue(d.attrs.hidden),
      showMaster,
      steps,
      slots: slotOutputs,
      notes: notesHtml,
      stepEvents,
      source: d.source,
      span: d.span,
    });
  }

  // ---- CSS -----------------------------------------------------------------
  let pluginCss = "";
  let pluginThemeCss = "";
  for (const a of registry.active) {
    for (const f of a.plugin.assets?.css ?? []) {
      if (!existsSync(f)) {
        diagnostics.push({ severity: "error", code: "plugin-asset-missing", message: `plugin "${a.plugin.name}": stylesheet not found: ${f}`, source: { file } });
        continue;
      }
      files.add(f);
      pluginCss += `/* plugin ${a.plugin.name}: ${path.basename(f)} */\n${cssWithAssets(f, sink, diagnostics)}\n`;
    }
    // watched like the plugin's stylesheets (dev reloads when a deck-local client changes)
    if (a.plugin.client && existsSync(a.plugin.client)) files.add(a.plugin.client);
    if (a.plugin.themeCss) pluginThemeCss += a.plugin.themeCss(a.theme);
  }
  const themeCss = loaded ? themeToCss(loaded, size, sink, diagnostics, Object.values(opts.builtinThemes ?? {})) : { fontFaces: "", layer: "", systemFonts: [] };
  const deckTokens = (meta.tokens as Record<string, string | number> | undefined) ?? {};
  for (const k of Object.keys(deckTokens)) {
    if (!knownTokens.has(k)) diagnostics.push({ severity: "info", code: "unknown-token", message: `deck token "${k}" is not defined by the theme`, source: { file } });
  }
  const css = [
    "@layer engine, plugin, theme, deck, slide;",
    themeCss.fontFaces,
    `@layer engine {\n${engineCss(size, grid)}\n}`,
    `@layer plugin {\n${pluginCss}}`,
    `@layer theme {\n${pluginThemeCss}${themeCss.layer}}`,
    `@layer deck {\n${tokensToCss(":root", deckTokens)}}`,
    `@layer slide {\n${slideCss}}`,
  ].join("\n\n");

  for (const f of Object.values(assets)) files.add(f);

  return {
    meta,
    lang,
    size,
    grid,
    theme: { name: loaded?.theme.name ?? themeName, dir: loaded?.dir ?? "" },
    slides,
    html: toHtml(stage, { allowDangerousHtml: true }),
    css,
    assets,
    outline: { sections: outline },
    plugins: registry.active.map((a) => ({ name: a.plugin.name, client: a.plugin.client })),
    systemFonts: themeCss.systemFonts,
    vocabulary: {
      layouts: Object.fromEntries(Object.entries(LAYOUTS).map(([k, v]) => [k, { slots: v.slots, params: v.params, themed: !!theme?.layouts[k] }])),
      directives: [...registry.directives].map(([name, r]) => ({
        name,
        kind: r.kind,
        plugin: r.owner.plugin.name,
        attributes: r.owner.plugin.directives?.[name]?.attributes,
      })),
      components: components.list(),
      charStyles: Object.keys(theme?.["char-styles"] ?? {}),
      paragraphStyles: Object.keys(theme?.["paragraph-styles"] ?? {}),
      boxStyles: Object.keys(theme?.["box-styles"] ?? {}),
      stepStyles: Object.keys(theme?.["step-styles"] ?? {}),
      slideStyles: Object.keys(theme?.["slide-styles"] ?? {}),
      tokens: [...knownTokens].sort(),
      tokenValues: { ...ENGINE_TOKEN_DEFAULTS, ...(theme?.tokens ?? {}), ...Object.fromEntries(Object.entries(deckTokens).filter(([k]) => knownTokens.has(k))) },
      styleRules: {
        char: theme?.["char-styles"] ?? {},
        paragraph: theme?.["paragraph-styles"] ?? {},
        box: theme?.["box-styles"] ?? {},
        step: theme?.["step-styles"] ?? {},
        slide: theme?.["slide-styles"] ?? {},
      },
    },
    files: [...files].filter((f) => !f.split(path.sep).includes("node_modules")).sort(),
    diagnostics,
  };
}

// ---------------------------------------------------------------------------

/** Built-in components (agenda, ...), shipped with core. */
const BUILTIN_COMPONENTS = fileURLToPath(new URL("../components/", import.meta.url));

interface Draft {
  nodes: RootContent[];
  attrs: Record<string, string>;
  layout: string;
  params: Record<string, string>;
  /** Title for the outline, from the source before component expansion */
  title: string;
  source: { file: string; line?: number };
  /** Set on slides made by an insert rule `before:` (the slide it was inserted before) */
  insertedBefore?: Draft;
  /** Source lines of the slide (not on slides made by insert rules) */
  span?: SlideOutput["span"];
}

/** Title as slot assignment will see it: `:::title`, else the first heading (if the layout has a title). */
function slideTitle(nodes: RootContent[], layout: string): string {
  const explicit = nodes.find((n) => n.type === "containerDirective" && n.name === "title");
  if (explicit) return plainText(explicit as { children?: unknown[] });
  if (!LAYOUTS[layout]?.slots.includes("title")) return "";
  const heading = nodes.find((n) => n.type === "heading");
  return heading ? plainText(heading as { children?: unknown[] }) : "";
}

/** Slot assignment (design §2.3). */
function assignSlots(nodes: RootContent[], layout: string, diagnostics: Diagnostic[], file: string): { slots: Map<string, RootContent[]>; notes: RootContent[] } {
  const contract = LAYOUTS[layout]!;
  const slots = new Map<string, RootContent[]>();
  const notes: RootContent[] = [];
  const push = (slot: string, n: RootContent | RootContent[]) => {
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot)!.push(...(Array.isArray(n) ? n : [n]));
  };
  const explicitTitle = nodes.some((n) => n.type === "containerDirective" && n.name === "title");
  let titleTaken = explicitTitle || !contract.slots.includes("title");

  for (const n of nodes) {
    if (n.type === "leafDirective" && n.name === "slide") continue;
    if ((n.type === "containerDirective" || n.type === "leafDirective") && n.name === "notes") {
      notes.push(...(n.type === "containerDirective" ? (n.children as RootContent[]) : [{ type: "paragraph", children: n.children } as RootContent]));
      continue;
    }
    if (n.type === "containerDirective" && ALL_SLOT_NAMES.has(n.name)) {
      if (contract.slots.includes(n.name)) push(n.name, n.children as RootContent[]);
      else {
        diagnostics.push({
          severity: "warning",
          code: "unknown-slot",
          message: `layout "${layout}" has no slot "${n.name}"; content moved to "${contract.defaultSlot ?? "(none)"}"`,
          source: pos(file, n),
        });
        if (contract.defaultSlot) push(contract.defaultSlot, n.children as RootContent[]);
      }
      continue;
    }
    if (!titleTaken && n.type === "heading") {
      titleTaken = true;
      push("title", n);
      continue;
    }
    if (contract.defaultSlot) push(contract.defaultSlot, n);
    else if (!isHtmlComment(n)) {
      diagnostics.push({ severity: "warning", code: "content-dropped", message: `layout "${layout}" has no slots; content ignored`, source: pos(file, n) });
    }
  }
  return { slots, notes };
}

function isHtmlComment(n: RootContent): boolean {
  return n.type === "html" && /^<!--[\s\S]*-->$/.test(n.value.trim());
}

interface InsertEnv {
  makeDraft: (nodes: RootContent[], attrs?: Record<string, string>) => Draft;
  /** Line of `insert:` in the deck file (inserted content is reported there) */
  line: number | undefined;
  file: string;
  diagnostics: Diagnostic[];
  include: IncludeEnv;
}

interface InsertRule {
  where: "before" | "after";
  match: { layout?: string; id?: string };
  slide: Record<string, string>;
  body: string;
}

/**
 * `insert:` rules (design §4.3): add a slide before / after every slide that matches.
 * Inserted slides inherit `hidden` from their target and are not matched again.
 */
async function applyInsertRules(drafts: Draft[], spec: unknown, env: InsertEnv): Promise<Draft[]> {
  if (spec === undefined) return drafts;
  const at = { file: env.file, line: env.line };
  const warn = (m: string) => env.diagnostics.push({ severity: "warning", code: "insert", message: `insert: ${m}`, source: at });
  if (!Array.isArray(spec)) {
    warn("must be a list of rules");
    return drafts;
  }
  const rules: InsertRule[] = [];
  for (const [i, r] of spec.entries()) {
    if (r === null || typeof r !== "object") {
      warn(`rule ${i + 1} is not a mapping`);
      continue;
    }
    const o = r as Record<string, unknown>;
    const where = "before" in o ? "before" : "after" in o ? "after" : undefined;
    if (!where || ("before" in o && "after" in o)) {
      warn(`rule ${i + 1} needs exactly one of \`before\` / \`after\``);
      continue;
    }
    const cond = (o[where] ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(cond)) if (k !== "layout" && k !== "id") warn(`rule ${i + 1}: unknown condition "${k}"`);
    for (const k of Object.keys(o)) if (!["before", "after", "slide", "body"].includes(k)) warn(`rule ${i + 1}: unknown key "${k}"`);
    const slide: Record<string, string> = {};
    for (const [k, v] of Object.entries((o.slide ?? {}) as Record<string, unknown>)) slide[k] = v === true ? "" : String(v);
    rules.push({
      where,
      match: { layout: cond.layout === undefined ? undefined : String(cond.layout), id: cond.id === undefined ? undefined : String(cond.id) },
      slide,
      body: typeof o.body === "string" ? o.body : "",
    });
  }
  if (!rules.length) return drafts;

  const make = async (rule: InsertRule, target: Draft): Promise<Draft> => {
    const tree = await env.include.parse(rule.body);
    const root: Root = { type: "root", children: tree.children.filter((n) => n.type !== "yaml") };
    stampPosition(root, at.line ? { start: { line: at.line, column: 1 }, end: { line: at.line, column: 1 }, file: env.file } as never : undefined);
    await expandIncludes(root, env.include);
    const attrs = { ...rule.slide };
    if (isTrue(target.attrs.hidden)) attrs.hidden = "true";
    const d = env.makeDraft(root.children, attrs);
    d.source = at;
    if (rule.where === "before") d.insertedBefore = target;
    return d;
  };
  const matches = (rule: InsertRule, d: Draft) =>
    (rule.match.layout === undefined || rule.match.layout === d.layout) && (rule.match.id === undefined || rule.match.id === d.attrs.id);

  const out: Draft[] = [];
  for (const d of drafts) {
    for (const rule of rules) if (rule.where === "before" && matches(rule, d)) out.push(await make(rule, d));
    out.push(d);
    for (const rule of rules) if (rule.where === "after" && matches(rule, d)) out.push(await make(rule, d));
  }
  return out;
}

/** 1-based line of a top-level key in the frontmatter (the file's line, counting the opening `---`). */
function frontmatterKeyLine(fm: string | undefined, key: string): number | undefined {
  if (!fm) return undefined;
  const i = fm.split(/\r?\n/).findIndex((l) => l.startsWith(`${key}:`));
  return i < 0 ? undefined : i + 2;
}

/** YAML frontmatter at the very start (same rule as remark-frontmatter). */
const FRONTMATTER_RE = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;


/** Engine fallback geometry. Theme slot specs are merged on top. */
const DEFAULT_SLOT_SPECS: Record<string, Record<string, SlotSpec>> = {
  title: {
    title: { col: "1..12", row: "2..3", style: "title", valign: "bottom", fit: "shrink" },
    subtitle: { col: "1..12", row: 4, style: "subtitle", fit: "shrink" },
    meta: { col: "1..12", row: "5..6", style: "caption", valign: "bottom" },
  },
  section: {
    title: { col: "1..12", row: "2..4", style: "title", valign: "bottom", fit: "shrink" },
    subtitle: { col: "1..12", row: 5, style: "subtitle" },
  },
  content: {
    title: { col: "1..12", row: 1, style: "title", valign: "center", fit: "shrink" },
    body: { col: "1..12", row: "2..6", style: "body", fit: "shrink" },
  },
  "two-col": {
    title: { col: "1..12", row: 1, style: "title", valign: "center", fit: "shrink" },
    left: { row: "2..6", style: "body", fit: "shrink" },
    right: { row: "2..6", style: "body", fit: "shrink" },
  },
  compare: {
    title: { col: "1..12", row: 1, style: "title", valign: "center", fit: "shrink" },
    "left-head": { row: 2, style: "subtitle", valign: "bottom" },
    left: { row: "3..6", style: "body", fit: "shrink" },
    "right-head": { row: 2, style: "subtitle", valign: "bottom" },
    right: { row: "3..6", style: "body", fit: "shrink" },
  },
  media: {
    title: { col: "1..12", row: 1, style: "title", valign: "center", fit: "shrink" },
    body: { row: "2..6", style: "body", fit: "shrink" },
    media: { row: "2..5", style: "body" },
    caption: { row: 6, style: "caption" },
  },
  statement: {
    body: { col: "1..12", row: "1..6", style: "statement", valign: "center", fit: "shrink" },
  },
  agenda: {
    title: { col: "1..12", row: 1, style: "title", valign: "center", fit: "shrink" },
    body: { col: "1..12", row: "2..6", style: "body", fit: "shrink" },
  },
};

/** Negative margins that take a bleeding slot to the slide's edge on the sides where it meets the grid's edge. */
function bleedCss(area: GridArea, grid: DeckGrid): string {
  const out: string[] = [];
  if (area.row[0] === 1) out.push("margin-top:calc(-1 * var(--margin-top))");
  if (area.col[1] === grid.cols) out.push("margin-right:calc(-1 * var(--margin-right))");
  if (area.row[1] === grid.rows) out.push("margin-bottom:calc(-1 * var(--margin-bottom))");
  if (area.col[0] === 1) out.push("margin-left:calc(-1 * var(--margin-left))");
  return out.map((d) => `;${d}`).join("");
}

function slotArea(
  layout: string,
  slot: string,
  spec: SlotSpec,
  params: Record<string, string>,
  grid: DeckGrid,
  mediaRow: SlotSpec["row"],
  warn: (m: string) => void,
): GridArea {
  const full: [number, number] = [1, grid.cols];
  let col = parseRange(spec.col, full);
  const row = parseRange(spec.row, [1, grid.rows]);

  const ratioOf = (): [number, number] => {
    const r = parseRatio(params.ratio ?? "1:1");
    if (!r) {
      warn(`invalid ratio "${params.ratio}", using 1:1`);
      return [1, 1];
    }
    return r;
  };
  if (layout === "two-col" || layout === "compare") {
    if (slot !== "title") {
      const [l, r] = splitColumns(grid.cols, ratioOf());
      col = slot.startsWith("left") ? l : r;
    }
  } else if (layout === "media") {
    // The ratio divides left and right, with media on the selected side. Slots in the media rows
    // take the opposite side; the others span the slide or sit under media.
    const side = params.side ?? "right";
    if (slot === "media" && side !== "left" && side !== "right" && side !== "full") warn(`invalid side "${side}", using right`);
    const [l, r] = splitColumns(grid.cols, side === "full" ? [1, 1] : ratioOf());
    const [mediaCol, otherCol] = side === "left" ? [l, r] : [r, l];
    const m = parseRange(mediaRow, [1, grid.rows]);
    if (side === "full") col = full;
    else if (slot === "media") col = mediaCol;
    else if (row[0] <= m[1] && m[0] <= row[1]) col = otherCol;
    else if (slot !== "title") col = mediaCol;
  }
  const clamp = (v: [number, number], max: number): [number, number] => {
    const a = Math.min(Math.max(1, v[0]), max);
    return [a, Math.min(Math.max(a, v[1]), max)];
  };
  return { col: clamp(col, grid.cols), row: clamp(row, grid.rows) };
}

interface PrepareCtx {
  upscaleFigures?: boolean;
  ctx: TemplateContext;
  onMissing: (name: string, node?: { position?: unknown }) => void;
  theme: LoadedTheme | undefined;
  deckDir: string;
  deckUrlPrefix: string;
  diagnostics: Diagnostic[];
  slide: number;
  file: string;
  refs: DeckRefs;
  registry: PluginRegistry;
  meta: Record<string, unknown>;
  /** Theme / library asset sink (plugin `ctx.asset`) */
  sink: AssetSink;
  /** Link / image reference definitions of the whole deck (`[id]: url`) */
  definitions: Definition[];
  /** `data-src` value for a position (editor support; undefined = off) */
  srcOf?: (file: string, line: number | undefined) => string | undefined;
  grid: DeckGrid;
}

interface PluginJob {
  node: MdastNodes;
  parent: { children: unknown[] };
  owner: ActivePlugin;
  handler: TransformHandler | undefined;
}

/** Marks a node a plugin declined (handler returned undefined): convert it the default way. */
const DECLINED = "sliderDeclined";

/**
 * Template interpolation, directive → element mapping, block attrs, image URLs, and plugin
 * transforms. Plugin-owned nodes are collected first (their subtrees are left to the plugin,
 * which may call ctx.toHast on children) and transformed in source order afterwards.
 */
async function prepareMdast(root: Root, p: PrepareCtx): Promise<void> {
  const charStyles = p.theme?.theme["char-styles"] ?? {};
  const paraStyles = p.theme?.theme["paragraph-styles"] ?? {};
  const boxStyles = p.theme?.theme["box-styles"] ?? {};
  const stepStyles = p.theme?.theme["step-styles"] ?? {};
  const jobs: PluginJob[] = [];
  const checked = new Set<string>();
  const checkStepStyles = (node: MdastNodes) => {
    for (const st of stepStylesOf(node)) {
      if (stepStyles[st] || checked.has(st)) continue;
      checked.add(st); // once per slide (a list's items share their container's styles)
      p.diagnostics.push({ severity: "warning", code: "unknown-step-style", message: `theme has no step style "${st}"`, slide: p.slide, source: pos(p.file, node as RootContent) });
    }
  };

  visit(root, (node, index, parent) => {
    const declined = (node.data as Record<string, unknown> | undefined)?.[DECLINED] === true;
    const isDirective = node.type === "containerDirective" || node.type === "leafDirective" || node.type === "textDirective";
    if (parent && !declined) {
      if (isDirective) {
        const d = node as ContainerDirective | LeafDirective | TextDirective;
        const reg = p.registry.directives.get(d.name);
        if (reg) {
          const kind = d.type === "containerDirective" ? "container" : d.type === "leafDirective" ? "leaf" : "text";
          if (kind === reg.kind) {
            jobs.push({ node, parent, owner: reg.owner, handler: reg.owner.plugin.transform?.directive });
            return SKIP;
          }
          p.diagnostics.push({
            severity: "warning",
            code: "directive-kind",
            message: `"${d.name}" (plugin ${reg.owner.plugin.name}) is a ${reg.kind} directive, not ${kind}`,
            slide: p.slide,
            source: pos(p.file, d),
          });
        }
      } else {
        // `code:<lang>` (one language) takes precedence over `code` (all code blocks)
        const lang = node.type === "code" && node.lang ? `code:${node.lang.toLowerCase()}` : undefined;
        const key = lang && p.registry.nodes.has(lang) ? lang : node.type;
        const owner = p.registry.nodes.get(key);
        if (owner) {
          jobs.push({ node, parent, owner, handler: owner.plugin.transform?.[key] });
          return SKIP;
        }
      }
    }

    if (isDirective && !declined) {
      const d = node as Directive;
      const name = isBlockBox(d) ? "block" : d.name; // :::block is a box internally (flow.ts)
      checkTemplateAttrs(d.attributes, `"${directivePrefix(d)}${name}" attributes`, node as RootContent, p);
    }
    if (node.type === "text") {
      if (node.value.includes("{{")) {
        const block = TEMPLATE_BLOCK_TAG.exec(node.value);
        if (block) {
          p.diagnostics.push({
            severity: "warning",
            code: "template-block",
            message: `"${block[0]}" is left as text: {{#each}} / {{#if}} work only in component templates (components/<name>.md); the deck text replaces {{variable}} only`,
            slide: p.slide,
            source: pos(p.file, node),
          });
        }
        node.value = interpolate(node.value, p.ctx, (n) => p.onMissing(n, node));
      }
      return;
    }
    if (node.type === "textDirective") {
      const d = node as TextDirective;
      const hasAttrs = d.attributes && Object.keys(d.attributes).length > 0;
      if (!declined && !charStyles[d.name] && d.children.length === 0 && !hasAttrs && parent && index !== undefined) {
        // `Note:This` — not meant as a directive; restore the text
        parent.children.splice(index, 1, { type: "text", value: `:${d.name}` } as Text as never);
        return [SKIP, index];
      }
      if (!declined && !charStyles[d.name]) {
        const kinds = engineKindsOf(d.name);
        if (kinds) {
          p.diagnostics.push({ severity: "warning", code: "directive-kind", message: kindMessage(d, kinds), slide: p.slide, source: pos(p.file, d) });
        } else {
          p.diagnostics.push({ severity: "warning", code: "unknown-char-style", message: `theme has no char style "${d.name}"`, slide: p.slide, source: pos(p.file, d) });
        }
      }
      // classes on a character style: another character style (`:accent[x]{.mark}`) or a plain class,
      // as `{.name}` on a paragraph is a paragraph style or a plain class
      const { class: cls, ...rest } = d.attributes ?? {};
      const classes = (cls ?? "").split(/\s+/).filter(Boolean).map((c) => {
        if (charStyles[c]) return `cs-${c}`;
        p.diagnostics.push({ severity: "info", code: "unknown-char-style", message: `theme has no char style "${c}" (class on ":${d.name}[…]"); kept as class`, slide: p.slide, source: pos(p.file, d) });
        return c;
      });
      d.data = { hName: "span", hProperties: directiveProps(rest, [`cs-${d.name}`, ...classes]) };
      return;
    }
    if (node.type === "containerDirective" && node.name === "box" && !declined) {
      const spec =
        boxSpecOf(node) ??
        parseBox(node.attributes, p.grid, (m) => p.diagnostics.push({ severity: "warning", code: "box", message: m, slide: p.slide, source: pos(p.file, node) }));
      if (spec.style && !boxStyles[spec.style]) {
        p.diagnostics.push({ severity: "info", code: "unknown-box-style", message: `theme has no box style "${spec.style}"; kept as class bs-${spec.style}`, slide: p.slide, source: pos(p.file, node) });
      }
      const data = (node.data ?? {}) as { sliderBoxArea?: GridArea; sliderBoxIndex?: number };
      const media = isMediaBox(node);
      const props = boxProperties(spec, {
        area: data.sliderBoxArea,
        index: data.sliderBoxIndex,
        media,
        imageUrl: spec.shape === "alpha" ? firstImageUrl(node, p) : undefined,
        step: stepProps(node) as Properties | undefined,
      });
      if (spec.shape === "alpha" && !media) {
        p.diagnostics.push({ severity: "warning", code: "box", message: "box: shape=alpha needs a box holding a single image", slide: p.slide, source: pos(p.file, node) });
      }
      checkStepStyles(node);
      const extra = [...(isBlockBox(node) ? ["block"] : []), ...(cellClassesOf(node) ?? [])];
      if (extra.length) props.className = [...((props.className as string[] | undefined) ?? []), ...extra];
      node.data = { ...node.data, hName: "div", hProperties: props };
      // the label (`:::block[Definition 1]{style=definition}`) is the box's title (language §5.4)
      for (const c of node.children) {
        if ((c.data as { directiveLabel?: boolean } | undefined)?.directiveLabel) c.data = { ...c.data, hName: "div", hProperties: { className: ["box-title"] } };
      }
      node.children = [{ type: BOX_INNER, data: { hProperties: { className: ["box-inner"] } }, children: node.children } as never];
      return;
    }
    if (node.type === "containerDirective" && node.name === "step" && stepOf(node) !== undefined) {
      const { at: _at, until: _until, style: _style, ...attrs } = node.attributes ?? {};
      const props = directiveProps(attrs, ["step", ...(cellClassesOf(node) ?? [])]);
      checkStepStyles(node);
      node.data = { ...node.data, hName: "div", hProperties: { ...props, ...stepProps(node, props.className as string[]) } };
      return;
    }
    const flow = flowOf(node);
    if (node.type === "containerDirective" && flow) {
      node.data = { ...node.data, hName: "div", hProperties: flow.props };
      return;
    }
    if ((node.type as string) === CELL_NODE) {
      const cls = cellClassesOf(node) ?? ["cell"];
      checkStepStyles(node);
      node.data = { ...node.data, hName: "div", hProperties: { className: cls, ...stepProps(node, cls) } };
      return;
    }
    if (node.type === "containerDirective" || node.type === "leafDirective") {
      const d = node as ContainerDirective | LeafDirective;
      if (!declined) {
        const kinds = engineKindsOf(d.name);
        const kind = d.type === "containerDirective" ? "container" : "leaf";
        if (kinds?.includes(kind)) p.diagnostics.push(positionDiagnostic(d, p));
        else if (kinds) p.diagnostics.push({ severity: "warning", code: "directive-kind", message: kindMessage(d, kinds), slide: p.slide, source: pos(p.file, d) });
        else p.diagnostics.push({ severity: "warning", code: "unknown-directive", message: `unknown directive "${d.name}" rendered as a plain block`, slide: p.slide, source: pos(p.file, d) });
      }
      d.data = { hName: "div", hProperties: directiveProps(d.attributes, [`d-${d.name}`]) };
      return;
    }
    if (node.type === "paragraph" || node.type === "heading" || node.type === "listItem") {
      const issue = (node.data as { blockAttrsIssue?: string } | undefined)?.blockAttrsIssue;
      if (issue) p.diagnostics.push({ severity: "warning", code: "block-attrs", message: issue, slide: p.slide, source: pos(p.file, node) });
      const attrs = (node.data as { blockAttrs?: BlockAttrs } | undefined)?.blockAttrs;
      if (attrs) checkTemplateAttrs({ ...attrs.attrs, id: attrs.id, class: attrs.classes.join(" ") }, "attributes", node, p);
      const figure = node.type === "paragraph" && isLoneImage(node);
      const upscale = isTrue(attrs?.attrs.upscale);
      const canUpscale = figure && parent === root && p.upscaleFigures;
      if (attrs) delete attrs.attrs.upscale;
      if (upscale && !canUpscale) {
        p.diagnostics.push({ severity: "warning", code: "block-attrs", message: "`upscale` needs an image in its own paragraph directly in a non-bleeding slot with no wrap box or explicit image box; ignored", slide: p.slide, source: pos(p.file, node) });
      }
      // crop= left on the paragraph: not a single image (a lone image's crop moved to the image)
      if (attrs && "crop" in attrs.attrs) {
        p.diagnostics.push({ severity: "warning", code: "block-attrs", message: `"crop" ignored: it works only on a single image (\`![](fig.png){crop=0,50,50,0}\`)`, slide: p.slide, source: pos(p.file, node) });
        delete attrs.attrs.crop;
      }
      // box attributes on a paragraph that is not a lone image (the image shorthand did not apply)
      const boxOnly = node.type === "paragraph" && !issue ? Object.keys(attrs?.attrs ?? {}).filter((k) => BOX_ONLY_ATTRS.has(k)) : [];
      if (boxOnly.length) {
        p.diagnostics.push({
          severity: "warning",
          code: "block-attrs",
          message: `"${boxOnly.join(" ")}" ignored: box attributes at the end of a paragraph work only when the paragraph is a single image (the image shorthand); use ":::box{...}" for other content`,
          slide: p.slide,
          source: pos(p.file, node),
        });
      }
      if (attrs) {
        const classes = attrs.classes.map((c) => {
          if (paraStyles[c]) return `ps-${c}`;
          p.diagnostics.push({ severity: "info", code: "unknown-paragraph-style", message: `theme has no paragraph style "${c}"; kept as class`, slide: p.slide, source: pos(p.file, node) });
          return c;
        });
        node.data = { ...node.data, hProperties: { ...attrs.attrs, id: attrs.id, className: classes.length ? classes : undefined } };
      }
      // a paragraph of one image is a figure: it takes the height left in the slot (design §2.4);
      // with alt text it is a <figure> whose caption is the alt (language §5.9)
      if (figure) {
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataFigure: "", ...(upscale && canUpscale ? { dataFigureUpscale: "" } : {}) } };
        const img = node.children.find((c) => c.type === "image" || c.type === "imageReference") as (PhrasingContent & { alt?: string | null; data?: { altChildren?: PhrasingContent[] } }) | undefined;
        if (img?.alt?.trim()) {
          const caption = img.data?.altChildren?.length ? structuredClone(img.data.altChildren) : [{ type: "text", value: img.alt } as Text];
          node.data.hName = "figure";
          node.children = [img, { type: "figcaption", data: { hName: "figcaption", hProperties: paraStyles.caption ? { className: ["ps-caption"] } : {} }, children: caption } as never];
        }
      }
      const own = node.data?.hProperties?.className as string[] | undefined;
      const sp = stepProps(node, own ?? []);
      if (sp) {
        checkStepStyles(node);
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, ...sp } };
      }
      return;
    }
    if ((node.type === "image" || node.type === "link" || node.type === "definition") && node.url.includes("{{")) {
      p.diagnostics.push({ severity: "warning", code: "template-attr", message: `"${node.url}": {{…}} is not replaced in URLs (only in text)`, slide: p.slide, source: pos(p.file, node) });
    }
    if ((node.type === "image" || node.type === "imageReference") && (node.data as { sliderCrop?: string } | undefined)?.sliderCrop !== undefined) {
      const raw = (node.data as { sliderCrop: string }).sliderCrop;
      const inset = cropInset(raw);
      if (inset) node.data = { ...node.data, hProperties: { ...node.data?.hProperties, style: `object-view-box:inset(${inset})` } };
      else p.diagnostics.push({ severity: "warning", code: "block-attrs", message: `crop="${raw}": write 1 to 4 percentages, top,right,bottom,left as in CSS (crop=0,50,50,0 keeps the top-left quarter); ignored`, slide: p.slide, source: pos(p.file, node) });
    }
    if (node.type === "image") {
      node.url = resolveDeckUrl(
        node.url,
        p.deckDir,
        p.deckUrlPrefix,
        (m) => p.diagnostics.push({ severity: "warning", code: "image-missing", message: m, slide: p.slide, source: pos(p.file, node) }),
        p.refs,
      );
      return;
    }
  });

  if (p.srcOf) stampSourceLines(root, p);
  // references resolve against the whole deck (definitions render nothing)
  if (p.definitions.length) root.children.push(...(structuredClone(p.definitions) as Root["children"]));

  for (const job of jobs) {
    const name = job.owner.plugin.name;
    let out: ElementContent | ElementContent[] | undefined;
    try {
      out = job.handler ? await job.handler(job.node, pluginContext(job.owner, p)) : undefined;
    } catch (e) {
      p.diagnostics.push({
        severity: "error",
        code: "plugin-error",
        message: `plugin "${name}" failed on ${job.node.type}: ${(e as Error).message}`,
        slide: p.slide,
        source: pos(p.file, job.node as RootContent),
      });
      out = undefined;
    }
    const i = job.parent.children.indexOf(job.node);
    if (i < 0) continue;
    if (out === undefined) {
      // default conversion of the node and its subtree, without asking the plugin again
      job.node.data = { ...job.node.data, [DECLINED]: true } as never;
      await prepareMdast({ type: "root", children: [job.node as RootContent] }, p);
      continue;
    }
    const outs = Array.isArray(out) ? out : [out];
    const src = p.srcOf?.(fileOf(job.node as RootContent, p.file), job.node.position?.start.line);
    if (src && BLOCK_TYPES.has(job.node.type)) {
      for (const o of outs) if (o.type === "element" && o.properties.dataSrc === undefined) o.properties.dataSrc = src;
    }
    job.parent.children.splice(i, 1, { type: HAST_NODE, data: { hast: outs } });
  }
}

function pluginContext(a: ActivePlugin, p: PrepareCtx): TransformContext {
  const slide = p.ctx.slide as TransformContext["deck"]["slide"];
  const section = p.ctx.section as TransformContext["deck"]["section"];
  const outline = p.ctx.outline as TransformContext["deck"]["outline"];
  return {
    plugin: a.plugin.name,
    options: a.options,
    theme: a.theme,
    state: a.state,
    deck: { meta: p.meta, slide, section, outline },
    deckDir: p.deckDir,
    report: (message, o) =>
      p.diagnostics.push({
        severity: o?.severity ?? "warning",
        code: o?.code ?? a.plugin.name,
        message,
        slide: p.slide,
        source: pos(p.file, o?.node as RootContent | undefined),
      }),
    addFile: (f) => p.refs.files.add(path.resolve(p.deckDir, f)),
    asset: (f) => registerAsset(p.sink, path.resolve(p.deckDir, f)),
    toHast: async (nodes) => {
      const root: Root = { type: "root", children: structuredClone(nodes) as Root["children"] };
      await prepareMdast(root, p);
      return toSlotHast(root).children as ElementContent[];
    },
  };
}

/** Load a deck-local (or package) plugin module; its default export is the plugin. */
async function loadPluginModule(spec: string, deckDir: string, files: Set<string>): Promise<SliderPlugin> {
  let abs: string;
  if (spec.startsWith(".") || path.isAbsolute(spec)) abs = path.resolve(deckDir, spec);
  else abs = createRequire(path.join(deckDir, "noop.js")).resolve(spec);
  files.add(abs);
  // bust the ESM cache so `slider dev` picks up edits to a local plugin
  const url = pathToFileURL(abs);
  url.searchParams.set("t", String(statSync(abs).mtimeMs));
  const mod = (await import(url.href)) as { default?: SliderPlugin };
  if (!mod.default || typeof mod.default.name !== "string") throw new Error("module has no default-exported plugin");
  return mod.default;
}

/** Block nodes that get `data-src` (editor support). */
const BLOCK_TYPES = new Set(["paragraph", "heading", "list", "listItem", "blockquote", "code", "table", "math", "html", "thematicBreak", "containerDirective", "leafDirective"]);

export function sourceAttr(deckDir: string, file: string, line: number | undefined): string | undefined {
  if (line === undefined) return undefined;
  return `${path.relative(deckDir, file).split(path.sep).join("/")}:${line}`;
}

/** Stamp `data-src` on block nodes (after their hProperties are final; plugin-owned nodes are skipped). */
function stampSourceLines(root: Root, p: PrepareCtx) {
  visit(root, (node) => {
    if (!BLOCK_TYPES.has(node.type)) return;
    if ((node.type === "containerDirective" || node.type === "leafDirective") && !node.data?.hName) return; // plugin job
    const src = p.srcOf!(fileOf(node as RootContent, p.file), node.position?.start.line);
    if (!src) return;
    const data = (node.data ?? {}) as { hProperties?: Properties };
    node.data = { ...data, hProperties: { ...data.hProperties, "data-src": src } } as never;
  });
}

type Directive = ContainerDirective | LeafDirective | TextDirective;

/** `{{#each …}}`, `{{#if …}}`, `{{/each}}`, `{{/if}}`, `{{else}}`: component templates only. */
const TEMPLATE_BLOCK_TAG = /\{\{\s*(?:#each|#if|\/each|\/if|else)\b[^}]*\}\}/;

function directivePrefix(d: Directive): string {
  return d.type === "containerDirective" ? ":::" : d.type === "leafDirective" ? "::" : ":";
}

/** Kinds of an engine directive or slot name (undefined for other names). */
function engineKindsOf(name: string): readonly ("leaf" | "container")[] | undefined {
  return ENGINE_DIRECTIVE_KINDS[name] ?? (ALL_SLOT_NAMES.has(name) ? ["container"] : undefined);
}

/** `::title` / `:::slide` / `:box[…]`: a reserved name written as the wrong kind (design §2.2). */
function kindMessage(d: Directive, kinds: readonly ("leaf" | "container")[]): string {
  const what = ENGINE_DIRECTIVE_KINDS[d.name] ? `"${d.name}"` : `the slot "${d.name}"`;
  const kind = (k: string) => (k === "leaf" ? "a leaf directive (::)" : "a container (:::)");
  return `"${directivePrefix(d)}${d.name}" is not ${what}: it is written as ${kinds.map(kind).join(" or ")}, "${directiveForm(d.name, kinds)}"; rendered as a plain ${d.type === "textDirective" ? "span" : "block"}`;
}

/**
 * The right kind in the wrong place: slots, `notes` and `::slide` are read only at the top level
 * of a slide (design §2.3), so one nested in another container reaches here unprocessed.
 */
function positionDiagnostic(d: Directive, p: PrepareCtx): Diagnostic {
  const at = { slide: p.slide, source: pos(p.file, d as RootContent) };
  if (d.name === "slide") return { severity: "warning", code: "slide-directive-position", message: "`::slide{...}` must be the first element of a slide; ignored", ...at };
  const what = ENGINE_DIRECTIVE_KINDS[d.name] ? `"${d.name}"` : `the slot "${d.name}"`;
  return { severity: "warning", code: "directive-position", message: `"${directivePrefix(d)}${d.name}" is ${what} only at the top level of a slide, not inside another container; rendered as a plain block`, ...at };
}

/** `{{…}}` is replaced in text only; in an attribute value it stays as written (design §4.1). */
function checkTemplateAttrs(attrs: Record<string, string | null | undefined> | null | undefined, where: string, node: RootContent, p: PrepareCtx): void {
  const bad = Object.entries(attrs ?? {}).filter(([, v]) => typeof v === "string" && v.includes("{{"));
  if (!bad.length) return;
  p.diagnostics.push({
    severity: "warning",
    code: "template-attr",
    message: `${where}: {{…}} is not replaced in attribute values (only in text): ${bad.map(([k, v]) => `${k}="${v}"`).join(" ")}`,
    slide: p.slide,
    source: pos(p.file, node),
  });
}

function directiveProps(attrs: Record<string, string | null | undefined> | null | undefined, classes: string[]): Properties {
  const props: Properties = {};
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (k === "class") classes.push(...(v ?? "").split(/\s+/).filter(Boolean));
    else if (k === "id") props.id = v ?? undefined;
    else props[`data-${k}`] = v ?? "";
  }
  props.className = classes;
  return props;
}

/** mdast node carrying hast produced by a plugin. */
const HAST_NODE = "sliderHast";

function toSlotHast(root: Root): HastRoot {
  return toHast(root, {
    allowDangerousHtml: true,
    handlers: { [HAST_NODE]: (_state: unknown, node: { data: { hast: ElementContent[] } }) => node.data.hast } as never,
  }) as HastRoot;
}

function masterHast(elements: MasterElement[], ctx: TemplateContext, onMissing: (n: string) => void, images: Map<MasterElement, string>): Element {
  const slideFrame: ElementContent[] = [];
  const contentFrame: ElementContent[] = [];
  for (const el of elements) {
    if (el.type === "image") {
      const src = images.get(el);
      if (!src) continue;
      const style = [anchorCss(el.anchor, el.x, el.y)];
      if (el.w !== undefined) style.push(`width:${el.w}px`);
      if (el.h !== undefined) style.push(`height:${el.h}px`);
      const classes = ["master-el", "master-image", ...(el.class?.split(/\s+/).filter(Boolean) ?? [])];
      (el.frame === "content" ? contentFrame : slideFrame).push(h("img", { className: classes, src, alt: "", style: style.join(";") }, []));
      continue;
    }
    const template = el.content ?? (el.type === "page-number" ? "{{slide.label}}" : "");
    // block templates too: `{{#if footer}}{{footer}}{{else}}{{section.title}}{{/if}}`
    const text = renderTemplate(template, [ctx], { onMissing });
    // an element with a size is a band: it stays even when its text is empty
    const sized = el.w !== undefined || el.h !== undefined;
    if (!text.trim() && !sized) continue;
    const classes = ["master-el", `master-${el.type}`, ...(sized ? ["master-sized"] : []), ...(el.style ? [`ps-${el.style}`] : []), ...(el.class?.split(/\s+/).filter(Boolean) ?? [])];
    const style = [anchorCss(el.anchor, el.x, el.y)];
    if (el.w !== undefined) style.push(`width:${el.w}px`);
    // one line (master elements do not wrap): the line box fills the height, so the text is centered
    if (el.h !== undefined) style.push(`height:${el.h}px`, `line-height:${el.h}px`);
    const node = h(
      "div",
      { className: classes, style: style.join(";") },
      text.trim() ? [{ type: "text", value: text }] : [],
    );
    (el.frame === "content" ? contentFrame : slideFrame).push(node);
  }
  const children: ElementContent[] = [...slideFrame];
  if (contentFrame.length) children.push(h("div", { className: ["master-content"] }, contentFrame));
  return h("div", { className: ["master"] }, children);
}

/** Absolute placement relative to an anchor point of the frame (master elements). */
export function anchorCss(anchor: string, x: number, y: number): string {
  return placeCss(parseAnchor(anchor), { n: x, unit: "px" }, { n: y, unit: "px" }).join(";");
}

/** mdast node for `.box-inner` (the measured content of a box). */
const BOX_INNER = "sliderBoxInner";

interface PlacedBox {
  node: ContainerDirective & RootContent;
  spec: BoxSpec;
  /** slot container the box was written in (`:::right` ... `::::box{wrap=left}`) */
  slot?: string;
}

/**
 * Take placed boxes (design §2.4) out of the slide's flow, at any depth except inside another
 * box (a box placed inside a box is positioned relative to it) and inside notes. A box inside a
 * step container inherits its step.
 */
function extractBoxes(root: Root, grid: DeckGrid, warn: (m: string, n: RootContent) => void): PlacedBox[] {
  const out: PlacedBox[] = [];
  const walk = (parent: { children: RootContent[] }, slot: string | undefined, stepNode: RootContent | undefined, top: boolean) => {
    for (let i = 0; i < parent.children.length; i++) {
      const n = parent.children[i]!;
      if (n.type === "containerDirective" && n.name === "notes") continue;
      const short = imageBox(n);
      if (short) parent.children[i] = short;
      if (short || isBox(n)) {
        const box = short ?? (n as ContainerDirective & RootContent);
        const spec = parseBox(box.attributes, grid, (m) => warn(m, box));
        box.data = { ...box.data, sliderBox: spec } as never;
        if (spec.placed && stepNode && stepOf(box) === undefined) inheritStep(box, stepNode);
        // image shorthands inside a box (an in-flow :::block, a card) are boxes too; a placed one
        // stays inside, positioned relative to that box like a :::box written there
        expandImageBoxes(box);
        if (spec.placed) {
          out.push({ node: box, spec, slot });
          parent.children.splice(i--, 1);
        }
        continue;
      }
      if (!("children" in n) || !Array.isArray(n.children)) continue;
      const inSlot = top && n.type === "containerDirective" && ALL_SLOT_NAMES.has(n.name) ? n.name : slot;
      walk(n as { children: RootContent[] }, inSlot, stepOf(n) !== undefined ? n : stepNode, false);
    }
  };
  walk(root, undefined, undefined, true);
  return out;
}

/**
 * `crop=t,r,b,l` (language §5.9): percentages cut from each side, 1 to 4 values as in CSS `inset`.
 * Returns the `inset()` arguments, or undefined when invalid (out of range, nothing left).
 */
export function cropInset(raw: string): string | undefined {
  const parts = raw.split(/[\s,]+/).filter(Boolean).map((s) => s.replace(/%$/, ""));
  if (parts.length < 1 || parts.length > 4 || parts.some((s) => !/^\d+(\.\d+)?$/.test(s))) return undefined;
  const n = parts.map(Number);
  const [t, r = t, b = t, l = r] = n as [number, number?, number?, number?];
  if (t! + b! >= 100 || r! + l! >= 100) return undefined;
  return [t, r, b, l].map((v) => `${v}%`).join(" ");
}

/** A paragraph whose only content is one image (whitespace and line breaks aside). */
function isLoneImage(n: Paragraph): boolean {
  const inl = n.children.filter((c) => !((c.type === "text" && !c.value.trim()) || c.type === "break"));
  return inl.length === 1 && (inl[0]!.type === "image" || inl[0]!.type === "imageReference");
}

function expandImageBoxes(parent: { children: RootContent[] }): void {
  for (let i = 0; i < parent.children.length; i++) {
    const n = parent.children[i]!;
    if (n.type === "containerDirective" && n.name === "notes") continue;
    const short = imageBox(n);
    if (short) parent.children[i] = short;
    else if ("children" in n && Array.isArray(n.children)) expandImageBoxes(n as { children: RootContent[] });
  }
}

function firstImageUrl(box: ContainerDirective, p: PrepareCtx): string | undefined {
  let url: string | undefined;
  visit(box, "image", (img) => {
    url ??= resolveDeckUrl(img.url, p.deckDir, p.deckUrlPrefix, () => {});
  });
  return url;
}

/**
 * Reference definitions (`[id]: url`) are document-wide in Markdown, but slides are converted
 * separately: take them out of the flow, resolve image URLs once, and hand them to every slot.
 * Also reports definitions nobody uses and `[text][id]` references to an undefined id (which
 * the parser leaves as plain text).
 */
function collectDefinitions(
  top: Root,
  o: { file: string; deckDir: string; deckUrlPrefix: string; diagnostics: Diagnostic[]; refs: DeckRefs },
): Definition[] {
  const defs: Definition[] = [];
  const used = new Set<string>();
  const images = new Set<string>();
  const texts: Text[] = [];
  visit(top, (n) => {
    if (n.type === "definition") defs.push(n);
    else if (n.type === "linkReference" || n.type === "imageReference") {
      used.add(n.identifier);
      if (n.type === "imageReference") images.add(n.identifier);
    } else if (n.type === "text" && n.value.includes("][")) texts.push(n);
  });
  top.children = top.children.filter((n) => n.type !== "definition");
  const defined = new Set(defs.map((d) => d.identifier));
  for (const d of defs) {
    if (images.has(d.identifier)) {
      d.url = resolveDeckUrl(
        d.url,
        o.deckDir,
        o.deckUrlPrefix,
        (m) => o.diagnostics.push({ severity: "warning", code: "image-missing", message: m, source: pos(o.file, d) }),
        o.refs,
      );
    }
    if (!used.has(d.identifier)) {
      o.diagnostics.push({ severity: "info", code: "unused-definition", message: `reference definition [${d.label ?? d.identifier}] is never used`, source: pos(o.file, d) });
    }
  }
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  for (const t of texts) {
    for (const m of t.value.matchAll(/(!?)\[([^[\]\n]+)\]\[([^[\]\n]*)\]/g)) {
      const id = normalize(m[3] || m[2]!);
      if (!defined.has(id)) {
        o.diagnostics.push({ severity: "warning", code: "undefined-reference", message: `${m[1] ? "image" : "link"} reference [${m[3] || m[2]}] is not defined`, source: pos(o.file, t) });
      }
    }
  }
  return defs;
}

interface Footnote {
  def: FootnoteDefinition;
  /** deck-wide number, in the order of first reference */
  n: number;
}

/**
 * Footnote definitions (`[^id]: text`) are deck-wide, like reference definitions: take them out
 * of the flow and number them in the order they are first referenced in the deck (design §2.5).
 */
function collectFootnotes(top: Root, file: string, diagnostics: Diagnostic[]): Map<string, Footnote> {
  const defs = new Map<string, FootnoteDefinition>();
  visit(top, "footnoteDefinition", (d: FootnoteDefinition, i, parent) => {
    if (!defs.has(d.identifier)) defs.set(d.identifier, d);
    else diagnostics.push({ severity: "warning", code: "duplicate-footnote", message: `footnote [^${d.label ?? d.identifier}] is defined more than once; the first is used`, source: pos(file, d) });
    parent!.children.splice(i!, 1);
    return [SKIP, i!];
  });
  const out = new Map<string, Footnote>();
  visit(top, "footnoteReference", (r: FootnoteReference) => {
    const def = defs.get(r.identifier);
    if (def && !out.has(r.identifier)) out.set(r.identifier, { def, n: out.size + 1 });
  });
  for (const [id, d] of defs) {
    if (!out.has(id)) diagnostics.push({ severity: "info", code: "unused-definition", message: `footnote [^${d.label ?? id}] is never referenced`, source: pos(file, d) });
  }
  return out;
}

/**
 * Turn the slide's footnote references into numbered marks, and put the notes they refer to in a
 * placed box at the bottom of the content area that reserves its height (`reserve=bottom`), so
 * the slots above end before it. References in speaker notes get the mark only.
 */
function footnoteBox(root: Root, footnotes: Map<string, Footnote>, warn: (m: string, n: RootContent) => void): void {
  const listed: Footnote[] = [];
  const walk = (parent: { children: RootContent[] }, inNotes: boolean) => {
    for (let i = 0; i < parent.children.length; i++) {
      const n = parent.children[i]!;
      if (n.type === "footnoteReference") {
        const f = footnotes.get(n.identifier);
        if (!f) {
          warn(`footnote [^${n.label ?? n.identifier}] is not defined`, n);
          parent.children[i] = { type: "text", value: `[^${n.label ?? n.identifier}]`, position: n.position } as RootContent;
          continue;
        }
        if (!inNotes && !listed.includes(f)) listed.push(f);
        // marks side by side read as one number ("21"): separate them with a comma
        const prev = parent.children[i - 1] as { type: string } | undefined;
        parent.children[i] = {
          type: "footnoteMark",
          data: { hName: "sup", hProperties: { className: ["footnote-ref"] } },
          children: [{ type: "text", value: (prev?.type === "footnoteMark" ? "," : "") + String(f.n) }],
          position: n.position,
        } as never;
        continue;
      }
      // GFM reads [^id] as a reference only when the file defines it: left as text otherwise
      if (n.type === "text") {
        for (const m of n.value.matchAll(/\[\^([^\]\s]+)\]/g)) warn(`footnote [^${m[1]}] is not defined`, n);
        continue;
      }
      if ("children" in n && Array.isArray(n.children)) walk(n as { children: RootContent[] }, inNotes || (n.type === "containerDirective" || n.type === "leafDirective") && n.name === "notes");
    }
  };
  walk(root, false);
  if (!listed.length) return;
  const items = listed.map((f) => ({
    type: "listItem",
    spread: false,
    data: { hProperties: { value: f.n } },
    children: structuredClone(f.def.children),
  }));
  root.children.push({
    type: "containerDirective",
    name: "box",
    attributes: { anchor: "bottom-left", w: "100%", reserve: "bottom", gap: "s", class: "slide-footnotes" },
    children: [{ type: "list", ordered: true, spread: false, children: items } as never],
  } as ContainerDirective & RootContent);
}

/** Where referenced deck files are recorded: watch list + served asset map. */
interface DeckRefs {
  files: Set<string>;
  assets: AssetMap;
}

function resolveDeckUrl(url: string, deckDir: string, prefix: string, warn: (m: string) => void, refs?: DeckRefs): string {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url) || url.startsWith("/")) return url;
  const clean = decodeURIComponent(url.split(/[?#]/)[0]!);
  const abs = path.resolve(deckDir, clean);
  if (!abs.startsWith(deckDir + path.sep)) {
    warn(`image outside the deck directory is not served: ${url}`);
    return url;
  }
  // case-insensitive file systems (macOS, Windows) find `Fig.png` as `fig.png`; Linux does not
  const real = existsSync(abs) ? onDiskCase(deckDir, abs) : abs;
  if (real !== abs) {
    warn(`image path differs in case from the file: ${url} → ${path.relative(deckDir, real).split(path.sep).join("/")} (breaks on case-sensitive file systems)`);
  }
  refs?.files.add(real);
  const served = prefix + path.relative(deckDir, real).split(path.sep).map(encodeURIComponent).join("/");
  if (!existsSync(abs)) warn(`image not found: ${url}`);
  else if (refs) refs.assets[served] = real;
  return served;
}

/** `abs` (an existing path under `dir`) spelled as the directory entries spell it. */
function onDiskCase(dir: string, abs: string): string {
  let cur = dir;
  for (const seg of path.relative(dir, abs).split(path.sep)) {
    if (seg === "." || seg === "") continue;
    let names: string[] = [];
    try {
      names = readdirSync(cur);
    } catch {
      return abs;
    }
    // only case counts here (a name in another Unicode normalization form is the same file)
    const exact = names.some((n) => n.normalize() === seg.normalize()) ? seg : names.find((n) => n.normalize().toLowerCase() === seg.normalize().toLowerCase());
    cur = path.join(cur, exact ?? seg);
  }
  return cur;
}

function backgroundCss(bg: string, deckDir: string, prefix: string, tokens: Set<string>, refs?: DeckRefs): string {
  if (tokens.has(bg)) return `background:var(--${bg})`;
  if (/\.(png|jpe?g|gif|svg|webp|avif)$/i.test(bg)) {
    const url = resolveDeckUrl(bg, deckDir, prefix, () => {}, refs);
    return `background:center / cover no-repeat url(${JSON.stringify(url)})`;
  }
  return `background:${bg.replace(/[;{}]/g, "")}`;
}

function parseSize(v: unknown, diagnostics: Diagnostic[], file: string): DeckSize {
  const height = 1080;
  if (v === undefined) return { width: 1920, height };
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(v));
  if (!m) {
    diagnostics.push({ severity: "warning", code: "size", message: `invalid size "${String(v)}", using 16:9`, source: { file } });
    return { width: 1920, height };
  }
  return { width: Math.round((height * Number(m[1])) / Number(m[2])), height };
}

function parseGrid(v: unknown, diagnostics: Diagnostic[], file: string): DeckGrid {
  if (v === undefined) return { cols: 12, rows: 6 };
  const m = /^(\d+)x(\d+)$/.exec(String(v));
  if (!m || Number(m[1]) < 2 || Number(m[2]) < 1) {
    diagnostics.push({ severity: "warning", code: "grid", message: `invalid grid "${String(v)}", using 12x6`, source: { file } });
    return { cols: 12, rows: 6 };
  }
  return { cols: Number(m[1]), rows: Number(m[2]) };
}

function isSlideBreak(node: RootContent, source: string): boolean {
  const s = node.position?.start.offset;
  const e = node.position?.end.offset;
  if (s === undefined || e === undefined) return false;
  return /^-{3,}$/.test(source.slice(s, e).trim());
}

function isSetextDash(node: Heading, source: string): boolean {
  const s = node.position?.start.offset;
  const e = node.position?.end.offset;
  if (s === undefined || e === undefined) return false;
  const lines = source.slice(s, e).split("\n");
  return lines.length > 1 && /^\s*-{3,}\s*$/.test(lines.at(-1)!);
}

/** Text of a node for titles: a line break (`<br>`, a hard break) is a space, other raw HTML is dropped. */
function plainText(node: { children?: unknown[] }): string {
  const walk = (n: { type?: string; children?: unknown[]; value?: unknown }): string => {
    if (n.type === "break") return " ";
    if (n.type === "html") return /^<br\s*\/?>$/i.test(String(n.value).trim()) ? " " : "";
    if (typeof n.value === "string") return n.value;
    return (n.children ?? []).map((c) => walk(c as { children?: unknown[] })).join("");
  };
  return walk(node).replace(/\s+/g, " ").trim();
}

function pos(file: string, node: RootContent | PhrasingContent | undefined): { file: string; line?: number; column?: number } {
  return { file: fileOf(node, file), line: node?.position?.start.line, column: node?.position?.start.column };
}

function isTrue(v: string | undefined): boolean {
  return v !== undefined && v !== "false" && v !== "0" && v !== "no";
}
function isFalse(v: string | undefined): boolean {
  return v === "false" || v === "0" || v === "no";
}

function h(tagName: string, properties: Properties, children: ElementContent[]): Element {
  const props: Properties = {};
  for (const [k, v] of Object.entries(properties)) if (v !== undefined) props[k] = v;
  return { type: "element", tagName, properties: props, children };
}
