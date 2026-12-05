export type Severity = "error" | "warning" | "info";

export interface SourcePosition {
  file: string;
  line?: number;
  column?: number;
}

export interface Diagnostic {
  severity: Severity;
  code: string;
  message: string;
  /** 0-based slide index, if the diagnostic belongs to a slide */
  slide?: number;
  source?: SourcePosition;
}

export interface DeckSize {
  width: number;
  height: number;
}

export interface DeckGrid {
  cols: number;
  rows: number;
}

/** Resolved placement of a slot inside the content grid (1-based, inclusive). */
export interface GridArea {
  col: [number, number];
  row: [number, number];
}

export interface SlotOutput {
  name: string;
  html: string;
  area: GridArea;
  style?: string;
  fit: "shrink" | "none";
  minScale: number;
  fitGroup: boolean;
  valign: "top" | "center" | "bottom";
}

export interface SlideOutput {
  index: number;
  id?: string;
  layout: string;
  params: Record<string, string>;
  classes: string[];
  hidden: boolean;
  showMaster: boolean;
  /** Number of steps (largest `data-step`; 0 = no steps). Positions are 0..steps (design §2.6). */
  steps: number;
  slots: SlotOutput[];
  notes?: string;
  /** What happens at each step (design §2.6), sorted by step; empty without steps or note markers. */
  stepEvents: StepEvent[];
  source: SourcePosition;
  /**
   * The lines of the source the slide is written in (1-based, inclusive): everything between the
   * `---` breaks around it, or the frontmatter / end of the deck file. Where a break is in another
   * file (the slide begins or ends an `::include`d file), the span stops at the slide's first /
   * last node instead. Replacing these lines replaces the slide (`slider mcp` edits slides this
   * way). Missing on slides made by insert rules, and on a slide that starts in one file and ends
   * in another.
   */
  span?: { file: string; start: number; end: number };
}

/**
 * One change at a step (design §2.6, `slider steps`): `show` an element appears, `hide` it is
 * hidden again (`until`), `swap` a `:::swap` layer replaces the previous one, `code` a code
 * block's line highlight moves, `note` a part of the speaker notes (`[step]`) begins.
 */
export interface StepEvent {
  step: number;
  kind: "show" | "hide" | "swap" | "code" | "note";
  /** Short name of the element: what it is and the start of its text (`item "Add a cache"`). */
  label: string;
  /** `"<path relative to the deck dir>:<line>"`; only when compiled with `sourceLines`. */
  src?: string;
  /** swap events of the same `:::swap` share it */
  group?: number;
}

/** A section of the deck: starts at a (non-hidden) slide with `layout=section` or a `section` attribute (design §4.1). */
export interface OutlineSection {
  /** `::slide{#id}`, or `section-<number>` */
  id: string;
  /** `::slide{section="..."}`, or the slide's title */
  title: string;
  /** `::slide{toc="..."}`, or the title */
  tocTitle: string;
  /** 0-based, over all sections */
  index: number;
  /** 1-based, among the sections of the same level under the same parent */
  number: number;
  /** 1 = chapter; `::slide{level=2}` = a section inside the previous level-1 section, and so on */
  level: number;
  /** id of the enclosing section (the nearest earlier one with a lower level), "" at the top */
  parent: string;
  /** data-index of the section slide */
  slideIndex: number;
  /** page number of the section slide */
  page: number;
}

/** `ancestor`: a section that encloses the current one (its chapter) */
export type SectionState = "done" | "current" | "ancestor" | "upcoming";

/** Map of served URL path → absolute file path */
export type AssetMap = Record<string, string>;

export interface CompiledDeck {
  meta: Record<string, unknown>;
  lang: string;
  size: DeckSize;
  grid: DeckGrid;
  theme: { name: string; dir: string };
  slides: SlideOutput[];
  /** Deck outline (sections). Per-slide `state` exists only in templates / plugin ctx. */
  outline: { sections: OutlineSection[] };
  /** HTML of the stage (all slides) */
  html: string;
  /** Complete deck CSS (engine + theme + deck + slide layers) */
  css: string;
  assets: AssetMap;
  /** Enabled plugins, in order; `client` is the absolute path of the browser module. */
  plugins: { name: string; client?: string }[];
  /** Installed (not bundled) font families the theme declares with `fonts: - { system: … }` */
  systemFonts: string[];
  /** Local source files the output depends on, outside node_modules (watch list for dev). */
  files: string[];
  diagnostics: Diagnostic[];
  /** Names the deck can use, for editor completion (GUI). */
  vocabulary: Vocabulary;
}

export interface Vocabulary {
  /** Layouts of the engine; `themed`: the theme (or a theme it extends) places them, else the engine's default placement */
  layouts: Record<string, { slots: string[]; params: string[]; themed: boolean }>;
  /** Directives owned by enabled plugins */
  directives: { name: string; kind: "container" | "leaf" | "text"; plugin: string; attributes?: Record<string, string[]> }[];
  /** Components found in the deck / theme / built-in component directories (first one wins) */
  components: { name: string; origin: "deck" | "theme" | "builtin"; params: string[]; used: boolean }[];
  charStyles: string[];
  paragraphStyles: string[];
  /** Theme box styles (`style=` of `:::box` / `:::block`) */
  boxStyles: string[];
  /** Theme step styles (`style=` of `:::steps` / `:::step`, `::slide{step-style=}`) */
  stepStyles: string[];
  /** `slide-styles` of the theme (`::slide{style=…}`) */
  slideStyles: string[];
  /** Theme and engine tokens (usable as `::slide` attributes and in `tokens:`) */
  tokens: string[];
  /** Value of each token for this deck: the engine default, the theme's, then the frontmatter `tokens:` */
  tokenValues: Record<string, string | number>;
  /** Declarations of the theme's styles, by kind and name (what each style looks like) */
  styleRules: {
    char: Record<string, Record<string, string | number>>;
    paragraph: Record<string, Record<string, string | number>>;
    box: Record<string, Record<string, string | number>>;
    step: Record<string, { past?: Record<string, string | number>; current?: Record<string, string | number> }>;
    slide: Record<string, Record<string, string | number>>;
  };
}

/** Data handed to the browser renderer as JSON. */
export interface RendererConfig {
  size: DeckSize;
  slideCount: number;
  lang: string;
  /** Plugin client modules: loaded from `url`, or from inline `source` (static build). */
  plugins?: { name: string; url?: string; source?: string }[];
  /** Installed font families the theme declares (`fonts: - { system: … }`): checked, not bundled */
  systemFonts?: string[];
  /**
   * Fit scales computed ahead of time (`slider build --bake-fit`): `"<slide data-index>/<slot>"` →
   * scale. The renderer applies them instead of searching (design §6.1).
   */
  fit?: Record<string, number>;
  /** Dev preview: live reload + warning overlay */
  dev?: {
    /** Server-sent events endpoint that emits `reload` */
    events: string;
    /** Compile diagnostics shown in the overlay */
    diagnostics: Diagnostic[];
  };
}
