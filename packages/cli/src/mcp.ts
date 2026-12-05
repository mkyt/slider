import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Browser } from "playwright";
import { compileDeck, type CompiledDeck, type Diagnostic, type SlideOutput } from "@slider/core";
import { launchBrowser } from "./browser.js";
import { doctorDeck } from "./doctor.js";
import { openDeckPage } from "./export.js";
import { imageSize } from "./image-size.js";
import { htmlText } from "./notes-text.js";
import { packageInfo, templatesDir } from "./paths.js";
import { parseRange } from "./range.js";
import { baseCompileOptions } from "./server.js";
import { STEP_CODES } from "./steps.js";

/**
 * `slider mcp` (design §8.6): a Model Context Protocol server on stdio, so AI agents can read,
 * check and look at a deck slide by slide without knowing the CLI. It writes nothing: editing the
 * files is the job of the agent's own harness. The tools wrap the same
 * code as the commands (compile, doctor, steps, the export page); the guides are the AI writing
 * skill. JSON-RPC over newline-delimited stdio, written here instead of with the MCP SDK: the
 * server needs initialize, tools and resources only, and the SDK would add a dozen dependencies
 * to the published package.
 *
 * Slides are numbered 1.. in source order, hidden slides and slides made by insert rules included
 * (as the deck is compiled with `includeHidden`). `page` is the number as presented.
 */
export interface McpOptions {
  /** Directory deck paths are resolved against and must stay inside */
  root: string;
  /** Deck used when a tool call names none */
  deck?: string;
  /** Playwright browser channel for rendering */
  browser?: string;
  log?: (msg: string) => void;
}

/** Protocol versions this server speaks, newest first (it answers with the client's if listed). */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `slider decks are Markdown files with directives (layouts, slots, styles named by the theme).
Before writing, read the guide (get_guide, or the resources slider://guide/workflow and slider://guide/reference) once.
The server does not change files: edit the deck with your own file tools (deck_outline gives the lines of each slide).
A root may hold several decks: list_decks names them; pass \`deck\` to each tool unless the server was started with one.
Typical loop: deck_outline → edit → render_slide to look at the result → check_deck before finishing (aim for zero warnings).
render_overview shows many slides in one image (to review a whole deck); list_images gives the images next to the deck with their pixel sizes.
Slides are numbered from 1 in source order, hidden slides included. Render problems (overflow, fonts) need render_slide, render_overview or check_deck.
Making or changing a theme: get_guide{topic:"themes"}; deck_vocabulary shows token values, style declarations and which layouts the theme places.`;

interface ToolResult {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
  /** Advice for an unknown argument a model is likely to try, by its name */
  hints?: Record<string, string>;
  run(args: Record<string, unknown>): Promise<ToolResult>;
}

class ToolError extends Error {}

const deckProp = { deck: { type: "string", description: "Deck Markdown file, relative to the server's root (optional when the server was started with a deck)" } };
const slideProp = { slide: { type: "integer", minimum: 1, description: "Slide number: 1-based, in source order, hidden slides included (see deck_outline)" } };
const slidesProp = { slides: { type: "string", description: 'Slide numbers and ranges in source order, e.g. "1-16", "3,5,9-12", "20-" (see deck_outline)' } };
/** `file`: relative to the AI writing skill, or `docs/<name>` (copied into templates/docs/ when packed) */
const GUIDES: Record<string, { file: string; title: string; description: string }> = {
  workflow: { file: "SKILL.md", title: "Writing slider decks", description: "Workflow, writing guidelines, choosing layouts, common mistakes" },
  reference: { file: "reference.md", title: "slider language reference", description: "Syntax and vocabulary by layer: directives, slots, layouts, styles, steps, components, diagnostics" },
  themes: { file: "docs/themes.md", title: "Writing themes", description: "theme.yaml (extends, tokens, styles, layouts and slots, master elements), the CSS layers and DOM contract, fonts" },
};

function guideText(name: string): string {
  const g = GUIDES[name];
  if (!g) throw new ToolError(`unknown guide "${name}" (${Object.keys(GUIDES).join(", ")})`);
  if (g.file.startsWith("docs/")) {
    // the published package carries a copy in templates/docs/; a checkout reads the repository's docs/
    const packed = path.join(templatesDir(), g.file);
    return readFileSync(existsSync(packed) ? packed : path.join(templatesDir(), "../../..", g.file), "utf8");
  }
  return readFileSync(path.join(templatesDir(), "skills/slider-deck", g.file), "utf8");
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".avif"]);
/** Directories never searched for decks or images */
const SKIP_DIRS = new Set(["node_modules", "dist", "release"]);
const OVERVIEW_MAX = 48;
const LIST_IMAGES_MAX = 500;
const LIST_DECKS_MAX = 200;
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;
type Severity = keyof typeof SEVERITY_ORDER;

export class SliderMcp {
  readonly tools: Tool[];
  private browser?: Promise<Browser>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private opts: McpOptions) {
    this.tools = this.defineTools();
  }

  /** Close the browser (if a render opened one). */
  async close(): Promise<void> {
    const b = this.browser;
    this.browser = undefined;
    if (b) await (await b.catch(() => undefined))?.close();
  }

  /** Handle one JSON-RPC message; resolves to the response (undefined for notifications). */
  async handle(msg: unknown): Promise<object | undefined> {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return rpcError(null, -32600, "invalid request");
    const { id, method, params } = msg as { id?: string | number | null; method?: unknown; params?: Record<string, unknown> };
    const isRequest = id !== undefined && id !== null;
    if (typeof method !== "string") return isRequest ? rpcError(id, -32600, "invalid request") : undefined;
    if (!isRequest) return undefined; // notifications (initialized, cancelled, …): nothing to do
    try {
      return { jsonrpc: "2.0", id, result: await this.dispatch(method, params ?? {}) };
    } catch (e) {
      if (e instanceof RpcError) return rpcError(id, e.code, e.message);
      return rpcError(id, -32603, (e as Error).message ?? String(e));
    }
  }

  private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "initialize": {
        const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
        return {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "slider", title: "slider", version: packageInfo().version },
          instructions: INSTRUCTIONS,
        };
      }
      case "ping":
        return {};
      case "tools/list":
        return { tools: this.tools.map(({ run: _run, ...t }) => t) };
      case "tools/call": {
        const tool = this.tools.find((t) => t.name === params.name);
        if (!tool) throw new RpcError(-32602, `unknown tool: ${String(params.name)}`);
        const given = params.arguments ?? {};
        if (typeof given !== "object" || Array.isArray(given)) throw new RpcError(-32602, "tool arguments must be an object");
        const args = given as Record<string, unknown>;
        // one call at a time: they share the browser and compile the same files
        const run = this.queue.then(() => this.call(tool, args));
        this.queue = run.catch(() => {});
        return run;
      }
      case "resources/list":
        return {
          resources: Object.entries(GUIDES).map(([name, g]) => ({ uri: `slider://guide/${name}`, name, title: g.title, description: g.description, mimeType: "text/markdown" })),
        };
      case "resources/read": {
        const name = /^slider:\/\/guide\/([\w-]+)$/.exec(String(params.uri))?.[1];
        if (!name || !GUIDES[name]) throw new RpcError(-32002, `resource not found: ${String(params.uri)}`);
        return { contents: [{ uri: params.uri, mimeType: "text/markdown", text: guideText(name) }] };
      }
      case "resources/templates/list":
        return { resourceTemplates: [] };
      case "prompts/list":
        return { prompts: [] };
      default:
        throw new RpcError(-32601, `method not found: ${method}`);
    }
  }

  private async call(tool: Tool, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      checkArgs(tool, args);
      return await tool.run(args);
    } catch (e) {
      // expected problems (bad arguments) are tool errors the model can act on
      const message = e instanceof ToolError ? e.message : ((e as Error).stack ?? String(e));
      return { content: [{ type: "text", text: message }], isError: true };
    }
  }

  // ---- helpers --------------------------------------------------------------

  private deckFile(args: Record<string, unknown>): string {
    const given = typeof args.deck === "string" && args.deck ? args.deck : this.opts.deck;
    if (!given) throw new ToolError(`no deck: pass \`deck\` (the server was started without one; list_decks lists them). ${this.deckCandidates()}`);
    const file = path.resolve(this.opts.root, given);
    if (!inside(this.opts.root, file)) throw new ToolError(`${given} is outside the server's root (${this.opts.root})`);
    if (!/\.(md|markdown)$/i.test(file)) throw new ToolError(`${given}: a deck is a .md file. ${this.deckCandidates()}`);
    if (!existsSync(file)) throw new ToolError(`${given} does not exist. ${this.deckCandidates()}`);
    return file;
  }

  /** Markdown files that look like decks in the root and the folders below it (two levels), sorted. */
  private findDecks(limit: number): { files: string[]; truncated: boolean } {
    const files: string[] = [];
    let truncated = false;
    const walk = (dir: string, depth: number) => {
      let names: string[];
      try {
        names = readdirSync(dir).sort();
      } catch {
        return;
      }
      for (const n of names) {
        if (n.startsWith(".") || SKIP_DIRS.has(n) || truncated) continue;
        const f = path.join(dir, n);
        let st;
        try {
          st = statSync(f);
        } catch {
          continue;
        }
        if (st.isDirectory()) {
          if (depth < 2 && n !== "components" && n !== "themes") walk(f, depth + 1);
        } else if (/\.(md|markdown)$/i.test(n) && looksLikeDeck(f)) {
          if (files.length >= limit) truncated = true;
          else files.push(f);
        }
      }
    };
    walk(this.opts.root, 0);
    return { files, truncated };
  }

  /** The decks under the root, for error messages. */
  private deckCandidates(): string {
    const found = this.findDecks(20).files.map((f) => this.rel(f));
    return found.length ? `Decks under the root: ${found.join(", ")}` : `No deck (a .md file with frontmatter or --- slide breaks) under the root ${this.opts.root}`;
  }

  private rel(file: string): string {
    return path.relative(this.opts.root, file).split(path.sep).join("/") || ".";
  }

  private at(src: { file: string; line?: number; column?: number } | undefined): string | undefined {
    if (!src) return undefined;
    return `${this.rel(src.file)}${src.line ? `:${src.line}` : ""}${src.line && src.column ? `:${src.column}` : ""}`;
  }

  private compile(file: string): Promise<CompiledDeck> {
    return compileDeck({ ...baseCompileOptions(), file, includeHidden: true, sourceLines: true });
  }

  private slideOf(deck: CompiledDeck, n: unknown): SlideOutput {
    if (typeof n !== "number" || !Number.isInteger(n)) throw new ToolError("`slide` must be an integer (1-based)");
    const s = deck.slides[n - 1];
    if (!s) throw new ToolError(`no slide ${n}: the deck has ${deck.slides.length} slides`);
    return s;
  }

  /** Diagnostics of a slide: those tagged with it, and untagged ones inside its lines. */
  private problemsOf(deck: CompiledDeck, s: SlideOutput): Diagnostic[] {
    return deck.diagnostics.filter((d) => {
      if (d.slide !== undefined) return d.slide === s.index;
      const l = d.source?.line;
      return !!s.span && d.source?.file === s.span.file && l !== undefined && l >= s.span.start && l <= s.span.end;
    });
  }

  private problem(d: Diagnostic, slide?: number) {
    return { severity: d.severity, code: d.code, message: d.message, ...(slide !== undefined ? { slide } : {}), ...(d.source ? { at: this.at(d.source) } : {}) };
  }

  private getBrowser(): Promise<Browser> {
    if (!this.browser) {
      this.browser = launchBrowser(this.opts.browser);
      this.browser.catch(() => (this.browser = undefined));
    }
    return this.browser;
  }

  // ---- tools ----------------------------------------------------------------

  private defineTools(): Tool[] {
    const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    return [
      {
        name: "get_guide",
        title: "Read the writing guide",
        description: "The slider writing guide for AI agents. `workflow`: how to plan, write and check a deck, layouts, common mistakes. `reference`: the full language (directives, slots, styles, steps, components, diagnostics). Read both before writing a deck for the first time.",
        inputSchema: { type: "object", properties: { topic: { type: "string", enum: Object.keys(GUIDES), default: "workflow" } } },
        annotations: RO,
        run: async (a) => text(guideText(typeof a.topic === "string" ? a.topic : "workflow")),
      },
      {
        name: "list_decks",
        title: "List decks",
        description: "The decks under the server's root and the folders below it (two levels): path (pass it as `deck` to the other tools) and title. `default` marks the deck used when a call names none. A folder may hold several decks, e.g. versions of a talk.",
        inputSchema: { type: "object", properties: {} },
        annotations: RO,
        run: async () => {
          const { files, truncated } = this.findDecks(LIST_DECKS_MAX);
          const def = this.opts.deck ? path.resolve(this.opts.root, this.opts.deck) : undefined;
          return json({
            root: this.opts.root,
            decks: files.map((f) => {
              const title = frontmatterTitle(f);
              return { deck: this.rel(f), ...(title ? { title } : {}), ...(f === def ? { default: true } : {}) };
            }),
            ...(truncated ? { truncated: `only the first ${LIST_DECKS_MAX}` } : {}),
          });
        },
      },
      {
        name: "deck_outline",
        title: "Deck outline",
        description: "Every slide of the deck: number, page as presented, title, layout, steps, the file lines it is written in, and its problem count. Also the theme, size and sections. Start here.",
        inputSchema: { type: "object", properties: { ...deckProp } },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          let page = 0;
          const slides = deck.slides.map((s, i) => {
            const problems = this.problemsOf(deck, s).filter((d) => d.severity !== "info");
            return {
              slide: i + 1,
              page: s.hidden ? null : ++page,
              title: titleOf(s),
              layout: s.layout,
              ...(s.hidden ? { hidden: true } : {}),
              ...(s.steps ? { steps: s.steps } : {}),
              lines: s.span ? `${this.rel(s.span.file)}:${s.span.start}-${s.span.end}` : null,
              ...(!s.span ? { note: "no lines of its own (insert rule or split across an include)" } : {}),
              ...(problems.length ? { problems: problems.length } : {}),
            };
          });
          const general = deck.diagnostics.filter((d) => d.slide === undefined && d.severity !== "info" && !deck.slides.some((s) => this.problemsOf(deck, s).includes(d)));
          return json({
            deck: this.rel(file),
            title: deck.meta.title ?? null,
            theme: deck.theme.name,
            size: `${deck.size.width}x${deck.size.height}`,
            sections: deck.outline.sections.map((s) => ({ title: s.title, level: s.level, slide: s.slideIndex + 1 })),
            slides,
            ...(general.length ? { deckProblems: general.map((d) => this.problem(d)) } : {}),
          });
        },
      },
      {
        name: "read_slide",
        title: "Read a slide",
        description: "The Markdown source of one slide (between its `---` breaks), its file lines, its speaker notes as text, and its compile problems.",
        inputSchema: { type: "object", properties: { ...deckProp, ...slideProp }, required: ["slide"] },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          const s = this.slideOf(deck, a.slide);
          const meta = {
            slide: a.slide,
            title: titleOf(s),
            layout: s.layout,
            ...(s.hidden ? { hidden: true } : {}),
            steps: s.steps,
            problems: this.problemsOf(deck, s).map((d) => this.problem(d)),
          };
          if (!s.span) {
            return json({ ...meta, source: this.at(s.source), note: "made by an insert rule or split across an include: read the file at `source`" });
          }
          const src = readFileSync(s.span.file, "utf8");
          return {
            content: [
              { type: "text", text: JSON.stringify({ ...meta, file: this.rel(s.span.file), lines: `${s.span.start}-${s.span.end}` }, null, 2) },
              { type: "text", text: sliceLines(src, s.span) },
            ],
          };
        },
      },
      {
        name: "check_deck",
        title: "Check the deck",
        description: "Run `slider doctor`: compile problems, and (with render, the default) the problems of rendering in headless Chromium — text that still overflows after shrinking, fonts, missing glyphs — plus remote images and unused files. Errors and warnings come first; notes repeated with the same code (e.g. many unused-file) are folded into one entry. Aim for zero warnings before finishing.",
        inputSchema: {
          type: "object",
          properties: {
            ...deckProp,
            render: { type: "boolean", default: true, description: "Render in Chromium (slower; needed for overflow and font checks)" },
            fit_below: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Also list every slot that fit shrank below this scale, e.g. 0.9 (to keep text sizes even)" },
            severity: { type: "string", enum: ["error", "warning", "info"], default: "info", description: '"warning": errors and warnings only; "error": errors only; "info": everything (default)' },
            ...slidesProp,
            group: { type: "boolean", default: true, description: "Fold notes (info) that repeat a code 3 or more times into one entry; false lists each one" },
          },
        },
        hints: { slide: 'use `slides: "N"` for one slide' },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const render = a.render !== false;
          const fitBelow = typeof a.fit_below === "number" ? a.fit_below : undefined;
          const full = await this.compile(file);
          const res = await doctorDeck({ file, render, fitBelow, shared: render ? await this.getBrowser() : undefined, browser: this.opts.browser, log: this.opts.log });
          // doctor numbers slides as presented (hidden slides left out): map them to source order
          const shown = full.slides.map((s, i) => ({ s, n: i + 1 })).filter(({ s }) => !s.hidden);
          const compileFindings = full.diagnostics.map((d) => this.problem(d, d.slide !== undefined ? d.slide + 1 : undefined));
          const other = res.findings
            .filter((f) => f.origin !== "compile")
            .map((f) => ({ ...this.problem(f, f.slide !== undefined ? shown[f.slide]?.n : undefined), origin: f.origin }));
          const all = [...compileFindings, ...other].sort((x, y) => SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity]);
          const count = (sev: string) => all.filter((f) => f.severity === sev).length;
          const minSeverity = (typeof a.severity === "string" ? a.severity : "info") as Severity;
          const pick = typeof a.slides === "string" ? new Set(slideIndices(a.slides, full.slides.length).map((i) => i + 1)) : undefined;
          const kept = all.filter((f) => SEVERITY_ORDER[f.severity] <= SEVERITY_ORDER[minSeverity] && (!pick || (f.slide !== undefined && pick.has(f.slide))));
          const findings = a.group === false ? kept : groupNotes(kept);
          const shrunk = res.fitScales.filter((f) => f.scale < 1 && !f.overflow);
          const left = all.length - kept.length;
          return json({
            ok: res.ok && !count("error"),
            summary: `${count("error")} errors, ${count("warning")} warnings, ${count("info")} notes${render ? "" : " (not rendered: overflow and font checks skipped)"}`,
            ...(left ? { filtered: `${kept.length} of ${all.length} findings shown (${[minSeverity !== "info" ? `severity ${minSeverity}` : "", pick ? `slides ${a.slides}; findings without a slide left out` : ""].filter(Boolean).join(", ")})` } : {}),
            findings,
            ...(shrunk.length && fitBelow === undefined
              ? { fit: `${shrunk.length} slot(s) were shrunk to fit (smallest ${Math.round(Math.min(...shrunk.map((f) => f.scale)) * 100)}%); pass fit_below: 0.9 to list them` }
              : {}),
          });
        },
      },
      {
        name: "list_steps",
        title: "List the steps",
        description: "What appears (+), is hidden again (-), swaps (→), moves a code highlight (*) or starts a notes part (✎) at each step of each slide, with source lines and step problems (e.g. step-empty: a step where nothing changes). No browser.",
        inputSchema: { type: "object", properties: { ...deckProp, slide: { ...slideProp.slide, description: "Only this slide (default: every slide with steps)" } } },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          const pick = a.slide !== undefined ? [this.slideOf(deck, a.slide)] : deck.slides.filter((s) => s.steps || s.stepEvents.length);
          return json({
            note: "event `src` is relative to the deck's directory",
            slides: pick.map((s) => ({
              slide: deck.slides.indexOf(s) + 1,
              title: titleOf(s),
              steps: s.steps,
              events: s.stepEvents.map((e) => ({ step: e.step, kind: e.kind, label: e.label, ...(e.src ? { src: e.src } : {}) })),
              problems: deck.diagnostics.filter((d) => d.slide === s.index && STEP_CODES.has(d.code)).map((d) => this.problem(d)),
            })),
          });
        },
      },
      {
        name: "render_slide",
        title: "Render a slide",
        description: "Render one slide in headless Chromium as it is presented and return the image, with the slide's render warnings (overflow, fonts) and the slots that were shrunk to fit. Look at the image after editing. Hidden slides are not rendered.",
        inputSchema: {
          type: "object",
          properties: {
            ...deckProp,
            ...slideProp,
            step: {
              oneOf: [{ type: "integer", minimum: 0 }, { type: "string", enum: ["final", "all"] }],
              default: "final",
              description: '"final": the whole slide with every step shown (default); a number: the slide at that step (0 = before the first); "all": one image per step',
            },
            width: { type: "integer", minimum: 320, maximum: 3840, default: 1280, description: "Image width in pixels" },
          },
          required: ["slide"],
        },
        annotations: RO,
        hints: {
          range: "for several slides in one image use render_overview{slides: \"1-16\"}",
          slides: "for several slides in one image use render_overview{slides: \"1-16\"}",
        },
        run: async (a) => {
          const file = this.deckFile(a);
          const full = await this.compile(file);
          const s = this.slideOf(full, a.slide);
          if (s.hidden) throw new ToolError(`slide ${a.slide} is hidden (::slide{hidden}): it is not presented, so it is not rendered`);
          const k = full.slides.slice(0, (a.slide as number) - 1).filter((x) => !x.hidden).length;
          const width = typeof a.width === "number" ? Math.min(3840, Math.max(320, a.width)) : 1280;
          const dp = await openDeckPage({ file, shared: await this.getBrowser(), scale: (size) => width / size.width, log: this.opts.log });
          try {
            const { page, deck, ready } = dp;
            const n = await page.evaluate((i) => window.slider!.steps(i), k);
            const step = a.step ?? "final";
            let list: number[];
            if (step === "final") list = [n];
            else if (step === "all") list = [...Array(n + 1).keys()];
            else if (typeof step === "number" && Number.isInteger(step) && step >= 0 && step <= n) list = [step];
            else throw new ToolError(`step must be "final", "all" or 0..${n} (slide ${a.slide} has ${n} steps)`);
            const images: ToolResult["content"] = [];
            for (const st of list) {
              await page.evaluate(([i, x, summary]) => window.slider!.goto(i as number, x as number, { summary: !!summary }), [k, st, step === "final"] as const);
              const png = await page.screenshot({ clip: { x: 0, y: 0, ...deck.size } });
              images.push({ type: "image", data: png.toString("base64"), mimeType: "image/png" });
            }
            const info = {
              slide: a.slide,
              page: k + 1,
              title: titleOf(s),
              steps: n,
              images: list.map((st) => (step === "final" ? "all steps shown" : `step ${st}`)),
              warnings: ready.warnings.filter((w) => w.slide === k).map((w) => ({ code: w.code, message: w.message })),
              fit: ready.fitScales.filter((f) => f.slide === k && f.scale < 1).map((f) => ({ slot: f.slot, scale: f.scale, ...(f.overflow ? { overflow: true } : {}) })),
              problems: this.problemsOf(full, s).filter((d) => d.severity !== "info").map((d) => this.problem(d)),
            };
            return { content: [{ type: "text", text: JSON.stringify(info, null, 2) }, ...images] };
          } finally {
            await dp.close();
          }
        },
      },
      {
        name: "render_overview",
        title: "Render an overview",
        description: `Render several slides (each with every step shown) as one image: a grid of thumbnails labelled with their slide numbers, slides with text that still overflows framed in red. For reviewing a deck or a range at a glance; use render_slide to look closely at one. At most ${OVERVIEW_MAX} slides per call; hidden slides are left out.`,
        inputSchema: {
          type: "object",
          properties: {
            ...deckProp,
            ...slidesProp,
            cols: { type: "integer", minimum: 1, maximum: 8, default: 4, description: "Thumbnails per row" },
            width: { type: "integer", minimum: 640, maximum: 3840, default: 1600, description: "Image width in pixels" },
          },
        },
        annotations: RO,
        hints: { range: "use `slides`", slide: "use `slides`, or render_slide for one slide" },
        run: async (a) => {
          const file = this.deckFile(a);
          const full = await this.compile(file);
          const wanted = typeof a.slides === "string" ? slideIndices(a.slides, full.slides.length) : full.slides.map((_, i) => i);
          const hidden = wanted.filter((i) => full.slides[i]!.hidden).map((i) => i + 1);
          let pick = wanted.filter((i) => !full.slides[i]!.hidden);
          if (!pick.length) throw new ToolError(`no slide to render (${hidden.length ? `slide ${hidden.join(", ")} hidden` : "the deck has no slides"})`);
          const more = pick.slice(OVERVIEW_MAX);
          pick = pick.slice(0, OVERVIEW_MAX);
          const cols = Math.min(typeof a.cols === "number" ? Math.max(1, Math.min(8, a.cols)) : 4, pick.length);
          const width = typeof a.width === "number" ? Math.min(3840, Math.max(640, a.width)) : 1600;
          const gap = 12;
          const thumb = Math.floor((width - gap * (cols + 1)) / cols);
          // navigable index (as presented) of each source slide
          const nav = new Map(full.slides.map((x, i) => ({ x, i })).filter(({ x }) => !x.hidden).map(({ i }, k) => [i, k]));
          const browser = await this.getBrowser();
          const dp = await openDeckPage({ file, shared: browser, scale: (size) => thumb / size.width, log: this.opts.log });
          const cells: { n: number; png: string; overflow: boolean }[] = [];
          const info: unknown[] = [];
          try {
            const { page, deck, ready } = dp;
            for (const i of pick) {
              const k = nav.get(i)!;
              const steps = await page.evaluate((x) => window.slider!.steps(x), k);
              await page.evaluate(([x, st]) => window.slider!.goto(x, st, { summary: true }), [k, steps] as const);
              const png = await page.screenshot({ clip: { x: 0, y: 0, ...deck.size } });
              const overflow =
                ready.warnings.some((w) => w.slide === k && (w.code === "overflow" || w.code === "box-overflow")) ||
                ready.fitScales.some((f) => f.slide === k && f.overflow);
              cells.push({ n: i + 1, png: png.toString("base64"), overflow });
              info.push({ slide: i + 1, page: k + 1, title: titleOf(full.slides[i]!), ...(overflow ? { overflow: true } : {}) });
            }
          } finally {
            await dp.close();
          }
          const context = await browser.newContext({ viewport: { width, height: 100 }, deviceScaleFactor: 1 });
          let image: Buffer;
          try {
            const page = await context.newPage();
            await page.setContent(overviewHtml(cells, { cols, thumb, gap }), { waitUntil: "load" });
            image = await page.screenshot({ fullPage: true });
          } finally {
            await context.close();
          }
          const meta = {
            slides: info,
            ...(hidden.length ? { hidden: `slide ${hidden.join(", ")} not rendered (hidden)` } : {}),
            ...(more.length ? { more: `${more.length} more slide(s) not shown: call again with slides: "${more[0]! + 1}-"` } : {}),
          };
          return { content: [{ type: "text", text: JSON.stringify(meta, null, 2) }, { type: "image", data: image.toString("base64"), mimeType: "image/png" }] };
        },
      },
      {
        name: "list_images",
        title: "List images",
        description: "Image files in the deck's directory and the folders below it, with their size in pixels and bytes, and whether the deck uses them. Paths are relative to the deck's directory (as written in `![](…)`). Folders named node_modules, dist and release, and hidden ones, are skipped.",
        inputSchema: {
          type: "object",
          properties: {
            ...deckProp,
            dir: { type: "string", description: "Only this folder, relative to the deck's directory (e.g. \"images\")" },
            unused: { type: "boolean", default: false, description: "Only images the deck does not use" },
          },
        },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          const deckDir = path.dirname(file);
          const base = typeof a.dir === "string" && a.dir ? path.resolve(deckDir, a.dir) : deckDir;
          if (!inside(this.opts.root, base)) throw new ToolError(`${String(a.dir)} is outside the server's root (${this.opts.root})`);
          if (!existsSync(base) || !statSync(base).isDirectory()) throw new ToolError(`${String(a.dir)} is not a folder`);
          const used = new Set(deck.files);
          const images: { path: string; width?: number; height?: number; bytes: number; used: boolean }[] = [];
          let truncated = false;
          const walk = (dir: string, depth: number) => {
            for (const n of readdirSync(dir).sort()) {
              if (n.startsWith(".") || SKIP_DIRS.has(n)) continue;
              const f = path.join(dir, n);
              const st = statSync(f, { throwIfNoEntry: false });
              if (!st) continue;
              if (st.isDirectory()) {
                if (depth < 6) walk(f, depth + 1);
              } else if (IMAGE_EXT.has(path.extname(n).toLowerCase())) {
                const isUsed = used.has(f);
                if (a.unused === true && isUsed) continue;
                if (images.length >= LIST_IMAGES_MAX) {
                  truncated = true;
                  return;
                }
                const size = imageSize(f);
                images.push({
                  path: path.relative(deckDir, f).split(path.sep).join("/"),
                  ...(size ? { width: Math.round(size.width), height: Math.round(size.height) } : {}),
                  bytes: st.size,
                  used: isUsed,
                });
              }
            }
          };
          walk(base, 0);
          return json({
            note: "paths are relative to the deck's directory; width / height are the image's own pixels (an SVG's width / height or viewBox)",
            slideSize: `${deck.size.width}x${deck.size.height}`,
            images,
            ...(truncated ? { truncated: `only the first ${LIST_IMAGES_MAX}: pass \`dir\` to look in one folder` } : {}),
          });
        },
      },
      {
        name: "deck_vocabulary",
        title: "Names the deck can use",
        description: "The names this deck can use with its theme and plugins: layouts (with their slots and parameters, and `themed`: whether the theme places the layout or the engine's default placement is used), components (with parameters), character / paragraph / box / step / slide styles with their CSS declarations, plugin directives, and tokens with their values for this deck. Use only these names.",
        inputSchema: { type: "object", properties: { ...deckProp } },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          const v = deck.vocabulary;
          return json({
            theme: deck.theme.name,
            plugins: deck.plugins.map((p) => p.name),
            layouts: v.layouts,
            components: v.components.map((c) => ({ name: c.name, origin: c.origin, params: c.params })),
            // name → declarations (a style without declarations of its own may be drawn by the theme's CSS)
            charStyles: Object.fromEntries(v.charStyles.map((n) => [n, v.styleRules.char[n] ?? {}])),
            paragraphStyles: Object.fromEntries(v.paragraphStyles.map((n) => [n, v.styleRules.paragraph[n] ?? {}])),
            boxStyles: Object.fromEntries(v.boxStyles.map((n) => [n, v.styleRules.box[n] ?? {}])),
            stepStyles: Object.fromEntries(v.stepStyles.map((n) => [n, v.styleRules.step[n] ?? {}])),
            slideStyles: Object.fromEntries(v.slideStyles.map((n) => [n, v.styleRules.slide[n] ?? {}])),
            directives: v.directives,
            tokens: Object.fromEntries(v.tokens.map((n) => [n, v.tokenValues[n] ?? null])),
          });
        },
      },
    ];
  }
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

type Finding = { severity: Severity; code: string; message: string; slide?: number; at?: string; origin?: string };

/** Notes (info) with a code seen 3 or more times → one entry with the count, the slides and a few examples. */
function groupNotes(findings: Finding[]): unknown[] {
  const byCode = new Map<string, Finding[]>();
  for (const f of findings) if (f.severity === "info") byCode.set(f.code, [...(byCode.get(f.code) ?? []), f]);
  const out: unknown[] = [];
  const done = new Set<string>();
  for (const f of findings) {
    const same = f.severity === "info" ? byCode.get(f.code)! : [];
    if (same.length < 3) {
      out.push(f);
      continue;
    }
    if (done.has(f.code)) continue;
    done.add(f.code);
    const slides = [...new Set(same.flatMap((x) => (x.slide !== undefined ? [x.slide] : [])))];
    out.push({
      severity: "info",
      code: f.code,
      count: same.length,
      ...(slides.length ? { slides } : {}),
      examples: same.slice(0, 3).map((x) => x.message),
      note: "folded: pass group: false to list each one",
    });
  }
  return out;
}

/** The page render_overview screenshots: numbered thumbnails in a grid, overflowing slides framed in red. */
function overviewHtml(cells: { n: number; png: string; overflow: boolean }[], o: { cols: number; thumb: number; gap: number }): string {
  const items = cells
    .map(
      (c) =>
        `<div class="c"><img src="data:image/png;base64,${c.png}">${c.overflow ? '<div class="o"></div><span class="t">overflow</span>' : ""}<span class="n">${c.n}</span></div>`,
    )
    .join("");
  return `<!doctype html><html><head><style>
html, body { margin: 0; background: #d4d4d8; }
.g { display: grid; grid-template-columns: repeat(${o.cols}, ${o.thumb}px); gap: ${o.gap}px; padding: ${o.gap}px; }
.c { position: relative; width: ${o.thumb}px; box-shadow: 0 1px 3px rgb(0 0 0 / 0.3); }
.c img { display: block; width: 100%; }
.o { position: absolute; inset: 0; border: 4px solid #dc2626; }
.n, .t { position: absolute; top: 0; font: 700 16px/1 sans-serif; color: #fff; padding: 4px 7px; }
.n { left: 0; background: rgb(0 0 0 / 0.75); border-bottom-right-radius: 6px; }
.t { right: 0; background: #dc2626; border-bottom-left-radius: 6px; }
</style></head><body><div class="g">${items}</div></body></html>`;
}

function text(t: string): ToolResult {
  return { content: [{ type: "text", text: t }] };
}

function json(v: unknown): ToolResult {
  return text(JSON.stringify(v, null, 2));
}

/** The lines of a slide's span, without the blank lines around it. */
function sliceLines(text: string, span: { start: number; end: number }): string {
  return text.split("\n").slice(span.start - 1, span.end).join("\n").replace(/^(\s*\n)+/, "").trimEnd();
}

function titleOf(s: SlideOutput): string {
  const t = s.slots.find((x) => x.name === "title");
  return t ? htmlText(t.html) : "";
}

/** A Markdown file that starts with frontmatter or has a `---` slide break (READMEs and notes usually do not). */
/** `title:` of a file's YAML frontmatter, read without a YAML parser (for listing many files cheaply). */
function frontmatterTitle(file: string): string | undefined {
  try {
    const fm = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(readFileSync(file, "utf8").slice(0, 64 * 1024))?.[1];
    const v = fm && /^title:[ \t]*(.+?)[ \t]*$/m.exec(fm)?.[1];
    if (!v) return undefined;
    return v.replace(/^(["'])(.*)\1$/, "$2") || undefined;
  } catch {
    return undefined;
  }
}

function looksLikeDeck(file: string): boolean {
  try {
    const text = readFileSync(file, "utf8").slice(0, 64 * 1024);
    return /^---\r?\n/.test(text) || /\n---[ \t]*\r?\n/.test(text);
  } catch {
    return false;
  }
}

/**
 * Check a call's arguments against the tool's input schema (names, required, simple types and
 * enums), so a misspelt or unsupported argument is an error instead of being ignored.
 */
function checkArgs(tool: Tool, args: Record<string, unknown>): void {
  const props = (tool.inputSchema.properties ?? {}) as Record<string, { type?: string; enum?: unknown[] }>;
  const names = Object.keys(props);
  for (const k of Object.keys(args)) {
    if (k in props) continue;
    const hint = tool.hints?.[k];
    throw new ToolError(`${tool.name} has no argument \`${k}\` (it takes ${names.map((n) => `\`${n}\``).join(", ") || "none"})${hint ? `. ${hint}` : ""}`);
  }
  for (const k of (tool.inputSchema.required ?? []) as string[]) {
    if (args[k] === undefined) throw new ToolError(`${tool.name} needs \`${k}\``);
  }
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null) continue;
    const p = props[k]!;
    const ok =
      p.type === "string" ? typeof v === "string"
      : p.type === "integer" ? typeof v === "number" && Number.isInteger(v)
      : p.type === "number" ? typeof v === "number" && Number.isFinite(v)
      : p.type === "boolean" ? typeof v === "boolean"
      : true;
    if (!ok) throw new ToolError(`\`${k}\` must be ${p.type === "integer" ? "an integer" : `a ${p.type}`} (got ${JSON.stringify(v)})`);
    if (p.enum && !p.enum.includes(v)) throw new ToolError(`\`${k}\` must be one of ${p.enum.map((e) => JSON.stringify(e)).join(", ")} (got ${JSON.stringify(v)})`);
  }
}

/** `"1-4,7"` in source order → 0-based indices (errors without the CLI's `--range:` prefix). */
function slideIndices(spec: string, count: number): number[] {
  try {
    return parseRange(spec, count);
  } catch (e) {
    throw new ToolError(`slides: ${(e as Error).message.replace(/^--range: /, "")}`);
  }
}

function inside(root: string, file: string): boolean {
  const r = path.relative(path.resolve(root), file);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
}

/**
 * Serve MCP on stdin / stdout until stdin closes. stdout carries only protocol messages, so
 * `console.log` is sent to stderr while the server runs.
 */
export async function serveMcp(opts: McpOptions): Promise<void> {
  const out = process.stdout;
  console.log = console.error;
  const server = new SliderMcp(opts);
  const send = (m: object | undefined) => {
    if (m) out.write(JSON.stringify(m) + "\n");
  };
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const pending = new Set<Promise<void>>();
  for await (const line of rl) {
    if (!line.trim()) continue;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      send(rpcError(null, -32700, "parse error"));
      continue;
    }
    const p = (async () => {
      if (Array.isArray(msg)) {
        const res = (await Promise.all(msg.map((m) => server.handle(m)))).filter(Boolean);
        if (res.length) send(res);
      } else send(await server.handle(msg));
    })().catch((e) => opts.log?.(`mcp: ${(e as Error).stack ?? e}`));
    pending.add(p);
    void p.finally(() => pending.delete(p));
  }
  await Promise.all(pending);
  await server.close();
}
