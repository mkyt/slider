import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Browser } from "playwright";
import { compileDeck, type CompiledDeck, type Diagnostic, type SlideOutput } from "@slider/core";
import { launchBrowser } from "./browser.js";
import { doctorDeck } from "./doctor.js";
import { openDeckPage } from "./export.js";
import { htmlText } from "./notes-text.js";
import { packageInfo, templatesDir } from "./paths.js";
import { baseCompileOptions, contentVersion, EDITABLE } from "./server.js";
import { deleteSlide, insertSlide, replaceSlide, SlideEditError, slideText, type EditResult } from "./slide-edit.js";
import { STEP_CODES } from "./steps.js";

/**
 * `slider mcp` (design §8.6): a Model Context Protocol server on stdio, so AI agents can read,
 * edit, check and look at a deck slide by slide without knowing the CLI. The tools wrap the same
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
Typical loop: deck_outline → read_slide → write_slide / insert_slide / delete_slide (pass the version from read_slide) → render_slide to look at the result → check_deck before finishing (aim for zero warnings).
Slides are numbered from 1 in source order, hidden slides included. Edit tools return the compile problems of the edited slides; render problems (overflow, fonts) need render_slide or check_deck.`;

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
  run(args: Record<string, unknown>): Promise<ToolResult>;
}

class ToolError extends Error {}

const deckProp = { deck: { type: "string", description: "Deck Markdown file, relative to the server's root (optional when the server was started with a deck)" } };
const slideProp = { slide: { type: "integer", minimum: 1, description: "Slide number: 1-based, in source order, hidden slides included (see deck_outline)" } };
const versionProp = {
  version: { type: "string", description: "The version read_slide returned for this slide's file. The edit is refused if the file changed since (re-read it then)" },
};

const GUIDES: Record<string, { file: string; title: string; description: string }> = {
  workflow: { file: "SKILL.md", title: "Writing slider decks", description: "Workflow, writing guidelines, choosing layouts, common mistakes" },
  reference: { file: "reference.md", title: "slider language reference", description: "Syntax and vocabulary by layer: directives, slots, layouts, styles, steps, components, diagnostics" },
};

function guideText(name: string): string {
  const g = GUIDES[name];
  if (!g) throw new ToolError(`unknown guide "${name}" (${Object.keys(GUIDES).join(", ")})`);
  return readFileSync(path.join(templatesDir(), "skills/slider-deck", g.file), "utf8");
}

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
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        // one call at a time: edits read, write and recompile the same files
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
      return await tool.run(args);
    } catch (e) {
      // expected problems (bad arguments, changed files) are tool errors the model can act on
      const message = e instanceof ToolError || e instanceof SlideEditError ? e.message : ((e as Error).stack ?? String(e));
      return { content: [{ type: "text", text: message }], isError: true };
    }
  }

  // ---- helpers --------------------------------------------------------------

  private deckFile(args: Record<string, unknown>): string {
    const given = typeof args.deck === "string" && args.deck ? args.deck : this.opts.deck;
    if (!given) throw new ToolError("no deck: pass `deck` (the server was started without one)");
    const file = path.resolve(this.opts.root, given);
    if (!inside(this.opts.root, file)) throw new ToolError(`${given} is outside the server's root (${this.opts.root})`);
    if (!/\.(md|markdown)$/i.test(file)) throw new ToolError(`${given}: a deck is a .md file`);
    if (!existsSync(file)) throw new ToolError(`${given} does not exist`);
    return file;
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

  private editable(s: SlideOutput, n: number): NonNullable<SlideOutput["span"]> {
    if (!s.span) {
      throw new ToolError(
        `slide ${n} has no source lines of its own: it is made by an insert rule (frontmatter \`insert:\`), or it starts in one file and ends in an \`::include\`d one. Edit the file at ${this.at(s.source)} instead`,
      );
    }
    if (!EDITABLE.has(path.extname(s.span.file).toLowerCase()) || !inside(this.opts.root, s.span.file)) {
      throw new ToolError(`slide ${n} is written in ${s.span.file}, which this server does not edit (outside the root)`);
    }
    return s.span;
  }

  /** Read the slide's file, checking the version the caller read. */
  private readChecked(file: string, version: unknown): string {
    const text = readFileSync(file, "utf8");
    if (typeof version === "string" && version && version !== contentVersion(text)) {
      throw new ToolError(`${this.rel(file)} changed since it was read (version ${version}, now ${contentVersion(text)}); read the slide again`);
    }
    return text;
  }

  /** Write an edit, recompile, and report the slides now in the written lines. */
  private async afterEdit(deckFile: string, file: string, edit: EditResult, what: string): Promise<ToolResult> {
    writeFileSync(file, edit.text);
    const deck = await this.compile(deckFile);
    const touched = deck.slides
      .map((s, i) => ({ s, n: i + 1 }))
      .filter(({ s }) => s.span && s.span.file === file && s.span.start <= Math.max(edit.end, edit.start) && s.span.end >= edit.start);
    const result = {
      ok: true,
      did: what,
      file: this.rel(file),
      version: contentVersion(edit.text),
      slideCount: deck.slides.length,
      slides: touched.map(({ s, n }) => ({
        slide: n,
        title: titleOf(s),
        lines: `${s.span!.start}-${s.span!.end}`,
        problems: this.problemsOf(deck, s).map((d) => this.problem(d)),
      })),
      deckErrors: deck.diagnostics.filter((d) => d.severity === "error").length,
      hint: "render_slide to look at it; check_deck for overflow and other render problems",
    };
    return json(result);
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
    const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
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
              ...(!s.span ? { note: "no lines of its own (insert rule or split across an include): not editable with the slide tools" } : {}),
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
        description: "The Markdown source of one slide (between its `---` breaks), its file lines, the file version (pass it to the edit tools), its speaker notes as text, and its compile problems.",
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
            return json({ ...meta, editable: false, source: this.at(s.source), note: "made by an insert rule or split across an include: read the file at `source`" });
          }
          const src = readFileSync(s.span.file, "utf8");
          return {
            content: [
              { type: "text", text: JSON.stringify({ ...meta, file: this.rel(s.span.file), lines: `${s.span.start}-${s.span.end}`, version: contentVersion(src) }, null, 2) },
              { type: "text", text: slideText(src, s.span) },
            ],
          };
        },
      },
      {
        name: "write_slide",
        title: "Replace a slide",
        description: "Replace the Markdown of one slide (everything between its `---` breaks, including `::slide{…}`, notes and `::include` lines). To split it into several slides, separate them with a `---` line (blank lines around it). Do not include the breaks around the slide. Returns the problems of the slides written.",
        inputSchema: {
          type: "object",
          properties: { ...deckProp, ...slideProp, markdown: { type: "string", description: "The new Markdown of the slide" }, ...versionProp },
          required: ["slide", "markdown"],
        },
        annotations: WRITE,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          const span = this.editable(this.slideOf(deck, a.slide), a.slide as number);
          const src = this.readChecked(span.file, a.version);
          return this.afterEdit(file, span.file, replaceSlide(src, span, String(a.markdown ?? "")), `replaced slide ${a.slide}`);
        },
      },
      {
        name: "insert_slide",
        title: "Insert a slide",
        description: "Insert new slides after slide `after` (0 = before the first slide). The Markdown may hold several slides separated by `---` lines. The new slides go into the same file as the slide `after` (for 0, the first slide).",
        inputSchema: {
          type: "object",
          properties: {
            ...deckProp,
            after: { type: "integer", minimum: 0, description: "Insert after this slide number (0 = at the start)" },
            markdown: { type: "string", description: "Markdown of the new slide(s)" },
            ...versionProp,
          },
          required: ["after", "markdown"],
        },
        annotations: WRITE,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          const after = a.after;
          if (typeof after !== "number" || !Number.isInteger(after) || after < 0) throw new ToolError("`after` must be an integer >= 0");
          const n = after === 0 ? 1 : after;
          const span = this.editable(this.slideOf(deck, n), n);
          const src = this.readChecked(span.file, a.version);
          const edit = insertSlide(src, span, String(a.markdown ?? ""), after === 0 ? "before" : "after");
          return this.afterEdit(file, span.file, edit, after === 0 ? "inserted at the start" : `inserted after slide ${after}`);
        },
      },
      {
        name: "delete_slide",
        title: "Delete a slide",
        description: "Delete one slide and one of the `---` breaks around it.",
        inputSchema: { type: "object", properties: { ...deckProp, ...slideProp, ...versionProp }, required: ["slide"] },
        annotations: WRITE,
        run: async (a) => {
          const file = this.deckFile(a);
          const deck = await this.compile(file);
          if (deck.slides.length < 2) throw new ToolError("the deck has only one slide");
          const span = this.editable(this.slideOf(deck, a.slide), a.slide as number);
          const src = this.readChecked(span.file, a.version);
          const edit = deleteSlide(src, span);
          writeFileSync(span.file, edit.text);
          const after = await this.compile(file);
          return json({ ok: true, did: `deleted slide ${a.slide}`, file: this.rel(span.file), version: contentVersion(edit.text), slideCount: after.slides.length });
        },
      },
      {
        name: "check_deck",
        title: "Check the deck",
        description: "Run `slider doctor`: compile problems, and (with render, the default) the problems of rendering in headless Chromium — text that still overflows after shrinking, fonts, missing glyphs — plus remote images and unused files. Aim for zero warnings before finishing.",
        inputSchema: {
          type: "object",
          properties: {
            ...deckProp,
            render: { type: "boolean", default: true, description: "Render in Chromium (slower; needed for overflow and font checks)" },
            fit_below: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Also list every slot that fit shrank below this scale, e.g. 0.9 (to keep text sizes even)" },
          },
        },
        annotations: RO,
        run: async (a) => {
          const file = this.deckFile(a);
          const render = a.render !== false;
          const fitBelow = typeof a.fit_below === "number" ? a.fit_below : undefined;
          const full = await this.compile(file);
          const res = await doctorDeck({ file, render, fitBelow, shared: render ? await this.getBrowser() : undefined, browser: this.opts.browser, log: this.opts.log });
          // doctor numbers slides as presented (hidden slides left out): map them to source order
          const shown = full.slides.map((s, i) => ({ s, n: i + 1 })).filter(({ s }) => !s.hidden);
          const order = { error: 0, warning: 1, info: 2 } as const;
          const compileFindings = full.diagnostics.map((d) => this.problem(d, d.slide !== undefined ? d.slide + 1 : undefined));
          const other = res.findings
            .filter((f) => f.origin !== "compile")
            .map((f) => ({ ...this.problem(f, f.slide !== undefined ? shown[f.slide]?.n : undefined), origin: f.origin }));
          const findings = [...compileFindings, ...other].sort((x, y) => order[x.severity] - order[y.severity]);
          const count = (sev: string) => findings.filter((f) => f.severity === sev).length;
          const shrunk = res.fitScales.filter((f) => f.scale < 1 && !f.overflow);
          return json({
            ok: res.ok && !count("error"),
            summary: `${count("error")} errors, ${count("warning")} warnings, ${count("info")} notes${render ? "" : " (not rendered: overflow and font checks skipped)"}`,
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
        name: "deck_vocabulary",
        title: "Names the deck can use",
        description: "The names this deck can use with its theme and plugins: layouts (with their slots and parameters), components (with parameters), character / paragraph / box / step styles, plugin directives and tokens. Use only these names.",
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
            charStyles: v.charStyles,
            paragraphStyles: v.paragraphStyles,
            boxStyles: v.boxStyles,
            stepStyles: v.stepStyles,
            directives: v.directives,
            tokens: v.tokens,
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

function text(t: string): ToolResult {
  return { content: [{ type: "text", text: t }] };
}

function json(v: unknown): ToolResult {
  return text(JSON.stringify(v, null, 2));
}

function titleOf(s: SlideOutput): string {
  const t = s.slots.find((x) => x.name === "title");
  return t ? htmlText(t.html) : "";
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
