import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { launchBrowser } from "./browser.js";
import pptxgenjs from "pptxgenjs";
import type { CompiledDeck, Diagnostic } from "@slider/core";
import { serveDeck } from "./server.js";
import { notesMarkdown, notesToText } from "./notes-text.js";
import { parseRange } from "./range.js";

export interface ExportOptions {
  file: string;
  outDir: string;
  pdf: boolean;
  png: boolean;
  /** PPTX with one full-slide PNG per page and the speaker notes (design §8) */
  pptx?: boolean;
  /** deviceScaleFactor for PNG / PPTX images */
  scale: number;
  /** Playwright browser channel, e.g. "chrome" to use the installed Chrome */
  browser?: string;
  /** `final` (default): one page / PNG per slide with every step shown; `all`: one per step */
  steps?: "final" | "all";
  /** Speaker notes as Markdown (`<deck>-notes.md`) */
  notes?: boolean;
  /** A4 PDF with each slide and its notes (`<deck>-handout.pdf`) */
  handout?: boolean;
  /** Only these slides: `1,6-8` (numbers as presented; hidden slides are not counted) */
  range?: string;
  /** PDF bookmarks from the sections and slide titles (default true) */
  outline?: boolean;
  log?: (msg: string) => void;
}

export interface ReadyResult {
  fitScales: { slide: number; slot: string; scale: number; overflow: boolean; group?: string }[];
  warnings: { code: string; message: string; slide?: number }[];
}

/** Render warnings that make an export unusable. */
export const FATAL_RENDER = new Set(["font-not-loaded"]);

export interface ExportResult {
  files: string[];
  diagnostics: Diagnostic[];
  ready: ReadyResult;
  ok: boolean;
}

export interface DeckPage {
  page: Page;
  deck: CompiledDeck;
  ready: ReadyResult;
  close(): Promise<void>;
}

/**
 * Serve the deck (the same serving code as dev) and open it in headless Chromium with
 * `?mode=export`, waiting for `window.__sliderReady`. Shared by export, doctor and build --bake-fit.
 */
export async function openDeckPage(opts: {
  file: string;
  browser?: string;
  /** A running browser to open the page in (kept open by `close()`); else one is launched */
  shared?: Browser;
  scale?: number | ((size: { width: number; height: number }) => number);
  log?: (m: string) => void;
}): Promise<DeckPage> {
  const log = opts.log ?? (() => {});
  const server = await serveDeck({ file: opts.file });
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  const closeBrowser = async () => {
    if (opts.shared) await context?.close();
    else await browser?.close();
  };
  try {
    const deck = await server.deck();
    const { width, height } = deck.size;
    browser = opts.shared ?? (await launchBrowser(opts.browser));
    const scale = typeof opts.scale === "function" ? opts.scale(deck.size) : (opts.scale ?? 1);
    context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
    const page = await context.newPage();
    page.on("pageerror", (e) => log(`page error: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") log(`console: ${m.text()}`);
    });
    await page.emulateMedia({ media: "screen" });
    await page.goto(`${server.url}?mode=export`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__sliderReady !== undefined, null, { timeout: 60_000 });
    const ready = (await page.evaluate(() => window.__sliderReady)) as ReadyResult;
    return {
      page,
      deck,
      ready,
      close: async () => {
        await closeBrowser();
        await server.close();
      },
    };
  } catch (e) {
    await closeBrowser();
    await server.close();
    throw e;
  }
}

/** Each page of the deck as shown (slide × step), in order. `pick`: navigable slides to include. */
async function* shots(page: Page, steps: "final" | "all", size: { width: number; height: number }, pick?: number[]) {
  const count = await page.evaluate(() => window.slider!.count());
  // data-index of the navigable slides (= SlideOutput.index)
  const indices = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".slider-stage > .slide:not(.is-hidden)")].map((s) => Number(s.dataset.index)),
  );
  for (let i = 0; i < count; i++) {
    if (pick && !pick.includes(i)) continue;
    const n = await page.evaluate((k) => window.slider!.steps(k), i);
    // final: the last step only; all: every step 0..n
    const list = steps === "all" && n > 0 ? [...Array(n + 1).keys()] : [n];
    for (const s of list) {
      // one page per slide: the slide as a whole (a step style does not dim it)
      await page.evaluate(([k, st, summary]) => window.slider!.goto(k as number, st as number, { summary: !!summary }), [i, s, steps === "final"] as const);
      const png = await page.screenshot({ clip: { x: 0, y: 0, ...size } });
      yield { slide: i, index: indices[i] ?? i, step: s, steps: n, multi: list.length > 1, png };
    }
  }
}

/** Navigable slide count and `--range` → indices (undefined = every slide). Throws on a bad range. */
function rangeOf(deck: CompiledDeck, range: string | undefined): number[] | undefined {
  if (range === undefined) return undefined;
  return parseRange(range, deck.slides.filter((s) => !s.hidden).length);
}

/** Sections of the deck → PDF outline entries for the renderer (`setView(…, { outline })`). */
function outlineOf(deck: CompiledDeck) {
  return deck.outline.sections.map((s) => ({ slide: s.slideIndex, level: s.level }));
}

export class ExportOptionError extends Error {}

export async function exportDeck(opts: ExportOptions): Promise<ExportResult> {
  const log = opts.log ?? (() => {});
  const files: string[] = [];
  const base = path.basename(opts.file, path.extname(opts.file));
  const writeNotes = async (deck: CompiledDeck, pick: number[] | undefined) => {
    const out = path.join(opts.outDir, `${base}-notes.md`);
    await writeFile(out, notesMarkdown(deck, pick));
    files.push(out);
  };

  // notes only: no browser needed
  if (!opts.pdf && !opts.png && !opts.pptx && !opts.handout) {
    const server = await serveDeck({ file: opts.file });
    try {
      const deck = await server.deck();
      let pick: number[] | undefined;
      try {
        pick = rangeOf(deck, opts.range);
      } catch (e) {
        throw new ExportOptionError((e as Error).message);
      }
      const ok = !deck.diagnostics.some((d) => d.severity === "error");
      await mkdir(opts.outDir, { recursive: true });
      if (ok && opts.notes) await writeNotes(deck, pick);
      return { files, diagnostics: deck.diagnostics, ready: { fitScales: [], warnings: [] }, ok };
    } finally {
      await server.close();
    }
  }

  const dp = await openDeckPage({ file: opts.file, browser: opts.browser, scale: opts.scale, log });
  try {
    const { page, deck, ready } = dp;
    const size = deck.size;
    let pick: number[] | undefined;
    try {
      pick = rangeOf(deck, opts.range);
    } catch (e) {
      throw new ExportOptionError((e as Error).message);
    }
    const outline = opts.outline === false ? undefined : outlineOf(deck);
    await mkdir(opts.outDir, { recursive: true });

    const fatal = ready.warnings.filter((w) => FATAL_RENDER.has(w.code));
    const compileErrors = deck.diagnostics.filter((d) => d.severity === "error");
    const ok = fatal.length === 0 && compileErrors.length === 0;

    await writeFile(path.join(opts.outDir, "fit-report.json"), JSON.stringify(ready, null, 2) + "\n");

    const steps = opts.steps ?? "final";
    const pdfOptions = { preferCSSPageSize: true, printBackground: true, outline: !!outline, tagged: !!outline };
    if (ok && opts.pdf) {
      await page.evaluate((o) => window.slider!.setView("all", o), { steps, slides: pick, outline });
      const out = path.join(opts.outDir, `${base}.pdf`);
      await page.pdf({ path: out, ...pdfOptions });
      files.push(out);
      await page.evaluate(() => window.slider!.setView("single"));
    }
    if (ok && opts.handout) {
      await page.evaluate((o) => window.slider!.setView("handout", o), { slides: pick, outline });
      // the notes were not shown before: let their fonts (unicode-range subsets) load
      await page.evaluate(async () => {
        void document.body.offsetHeight;
        await document.fonts.ready;
      });
      const out = path.join(opts.outDir, `${base}-handout.pdf`);
      await page.pdf({ path: out, ...pdfOptions });
      files.push(out);
      await page.evaluate(() => window.slider!.setView("single"));
    }
    if (ok && opts.notes) await writeNotes(deck, pick);
    if (ok && (opts.png || opts.pptx)) {
      const dir = path.join(opts.outDir, `${base}-png`);
      if (opts.png) {
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
      }
      const pptx = opts.pptx ? newPresentation(deck) : undefined;
      const notesOf = new Map(deck.slides.map((s) => [s.index, s.notes ? notesToText(s.notes) : ""]));
      for await (const shot of shots(page, steps, size, pick)) {
        if (opts.png) {
          // NNN.png, or NNN-S.png per step (sorts before the next slide)
          const suffix = shot.multi ? `-${String(shot.step).padStart(String(shot.steps).length, "0")}` : "";
          const out = path.join(dir, `${String(shot.slide + 1).padStart(3, "0")}${suffix}.png`);
          await writeFile(out, shot.png);
          files.push(out);
        }
        if (pptx) {
          const slide = pptx.p.addSlide();
          slide.addImage({ data: `image/png;base64,${shot.png.toString("base64")}`, x: 0, y: 0, w: pptx.w, h: pptx.h });
          const notes = notesOf.get(shot.index);
          if (notes) slide.addNotes(notes);
        }
      }
      if (pptx) {
        const out = path.join(opts.outDir, `${base}.pptx`);
        await writeFile(out, (await pptx.p.write({ outputType: "nodebuffer" })) as Buffer);
        files.push(out);
      }
    }
    return { files, diagnostics: deck.diagnostics, ready, ok };
  } finally {
    await dp.close();
  }
}

// pptxgenjs ships ESM at runtime but CJS-style types (`export default` read as `.default` under NodeNext)
const PptxGenJS = ((pptxgenjs as unknown as { default?: unknown }).default ?? pptxgenjs) as typeof pptxgenjs.default;

/** A presentation whose page has the deck's aspect ratio (height 7.5 in, like PowerPoint's 16:9). */
function newPresentation(deck: CompiledDeck) {
  const p = new PptxGenJS();
  const h = 7.5;
  const w = Math.round((h * deck.size.width * 1000) / deck.size.height) / 1000;
  p.defineLayout({ name: "SLIDER", width: w, height: h });
  p.layout = "SLIDER";
  if (typeof deck.meta.title === "string") p.title = deck.meta.title;
  if (typeof deck.meta.author === "string") p.author = deck.meta.author;
  return { p, w, h };
}

declare global {
  interface Window {
    __sliderReady?: unknown;
    slider?: {
      count(): number;
      steps(slide: number): number;
      goto(slide: number, step?: number, opts?: { summary?: boolean }): void;
      setView(v: "single" | "all" | "handout", opts?: { steps?: "final" | "all"; slides?: number[]; outline?: { slide: number; level: number }[] }): void;
    };
  }
}
