import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";
import type { Browser } from "playwright";
import { compileDeck, type CompiledDeck, type Diagnostic, type Severity } from "@slider/core";
import { baseCompileOptions } from "./server.js";
import { FATAL_RENDER, openDeckPage, type ReadyResult } from "./export.js";

/**
 * `slider doctor` (design §8.1): the problems the dev warning panel shows (compile diagnostics +
 * render warnings from the same page in headless Chromium), plus checks too slow or too noisy
 * for every rebuild: missing glyphs in bundled fonts, remote images, and deck files nobody uses.
 */
export interface DoctorOptions {
  file: string;
  /** Open the deck in headless Chromium (render warnings, glyph check). Default true. */
  render?: boolean;
  browser?: string;
  /** A running browser to render in (left open) */
  shared?: Browser;
  /** List every slot / box that fit shrank below this scale (0 < scale <= 1) as `fit-shrunk` (info). */
  fitBelow?: number;
  log?: (msg: string) => void;
}

export interface Finding extends Diagnostic {
  /** compile = the deck's diagnostics; render = ready() warnings; doctor = checks of this command */
  origin: "compile" | "render" | "doctor";
}

export interface DoctorResult {
  findings: Finding[];
  /** No errors (compile errors, fatal render warnings) */
  ok: boolean;
  /** Fit results of the render (empty with render: false) */
  fitScales: ReadyResult["fitScales"];
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".avif"]);

/** Severity of render warnings in the report */
const RENDER_SEVERITY: Record<string, Severity> = { "font-not-loaded": "error" };

export async function doctorDeck(opts: DoctorOptions): Promise<DoctorResult> {
  const file = path.resolve(opts.file);
  const findings: Finding[] = [];
  let deck: CompiledDeck;
  let ready: ReadyResult | undefined;
  let glyphs: GlyphReport[] = [];
  let titles: Record<number, string> = {};

  if (opts.render !== false) {
    const dp = await openDeckPage({ file, browser: opts.browser, shared: opts.shared, log: opts.log });
    try {
      deck = dp.deck;
      ready = dp.ready;
      glyphs = checkGlyphs(deck, await dp.page.evaluate(collectUsedChars));
      if (opts.fitBelow !== undefined) titles = await dp.page.evaluate(collectTitles);
    } finally {
      await dp.close();
    }
  } else {
    deck = await compileDeck({ ...baseCompileOptions(), file });
  }

  for (const d of deck.diagnostics) findings.push({ ...d, origin: "compile" });
  for (const w of ready?.warnings ?? []) {
    findings.push({ severity: RENDER_SEVERITY[w.code] ?? "warning", code: w.code, message: w.message, slide: w.slide !== undefined && w.slide >= 0 ? w.slide : undefined, origin: "render" });
  }
  for (const g of glyphs) {
    const chars = g.chars.slice(0, 12).map((c) => `"${c}" U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
    findings.push({
      severity: "warning",
      code: "font-glyph-missing",
      message: `font "${g.family}" has no glyph for ${chars.join(", ")}${g.chars.length > 12 ? ` and ${g.chars.length - 12} more` : ""}; a system font is used instead`,
      slide: g.slide >= 0 ? g.slide : undefined,
      origin: "doctor",
    });
  }
  if (opts.fitBelow !== undefined) findings.push(...fitFindings(deck, ready?.fitScales ?? [], titles, opts.fitBelow));
  findings.push(...staticChecks(deck, file));

  const ok = !findings.some((f) => f.severity === "error" || (f.origin === "render" && FATAL_RENDER.has(f.code)));
  return { findings, ok, fitScales: ready?.fitScales ?? [] };
}

/**
 * `--fit-below`: slots / boxes that fit shrank below `below` (and that fit, so no overflow
 * warning covers them), in slide order. Shrinking is not a problem by itself, but lecture decks
 * want even text sizes, and the export log is the only other place that shows it.
 */
export function fitFindings(deck: CompiledDeck, fits: ReadyResult["fitScales"], titles: Record<number, string>, below: number): Finding[] {
  const sourceOf = new Map(deck.slides.map((s) => [s.index, s.source]));
  return fits
    .filter((f) => f.scale < below && !f.overflow)
    .sort((a, b) => a.slide - b.slide)
    .map((f) => {
      const title = titles[f.slide]?.replace(/\s+/g, " ").trim();
      const what = f.slot.startsWith("box-") ? `box ${Number(f.slot.slice(4)) + 1}` : `slot "${f.slot}"`;
      return {
        severity: "info" as const,
        code: "fit-shrunk",
        message: `${what} shrunk to ${Math.round(f.scale * 100)}%${f.group ? ` (fit-group "${f.group}")` : ""}${title ? ` — "${title.length > 40 ? title.slice(0, 39) + "…" : title}"` : ""}`,
        slide: f.slide >= 0 ? f.slide : undefined,
        source: f.slide >= 0 ? sourceOf.get(f.slide) : undefined,
        origin: "doctor" as const,
      };
    });
}

/** Text of each slide's title slot by data-index (runs in the page). */
export function collectTitles(): Record<number, string> {
  const out: Record<number, string> = {};
  for (const s of document.querySelectorAll<HTMLElement>(".slider-stage > .slide")) {
    const t = s.querySelector<HTMLElement>(':scope .slot[data-slot="title"] > .slot-inner');
    if (t?.textContent?.trim()) out[Number(s.dataset.index)] = t.textContent;
  }
  return out;
}

/** Checks on the compiled deck and the file system (no browser). */
function staticChecks(deck: CompiledDeck, file: string): Finding[] {
  const out: Finding[] = [];
  const deckDir = path.dirname(file);
  const used = new Set(deck.files);

  // remote images: fetched at render time, so offline / later renders may differ
  const remote = new Set<string>();
  for (const m of deck.html.matchAll(/<img\b[^>]*\bsrc="(https?:\/\/[^"]+)"/g)) remote.add(m[1]!);
  for (const m of deck.css.matchAll(/url\("?(https?:\/\/[^")]+)"?\)/g)) remote.add(m[1]!);
  for (const url of remote) {
    out.push({ severity: "warning", code: "remote-image", message: `remote image ${url}: downloaded on every render; copy it into the deck directory`, origin: "doctor" });
  }

  // deck components nobody calls
  for (const c of deck.vocabulary.components) {
    if (c.origin === "deck" && !c.used) {
      const f = path.join(deckDir, "components", `${c.name}.md`);
      out.push({ severity: "info", code: "unused-component", message: `component "${c.name}" is never used`, source: { file: f }, origin: "doctor" });
    }
  }

  // images next to the ones the deck uses, but not used themselves (folders the deck draws from only:
  // the deck directory itself holds outputs and unrelated files)
  const imageDirs = new Set(
    [...used].filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase()) && f.startsWith(deckDir + path.sep)).map((f) => path.dirname(f)),
  );
  imageDirs.delete(deckDir);
  for (const dir of imageDirs) {
    for (const f of listDir(dir)) {
      if (IMAGE_EXT.has(path.extname(f).toLowerCase()) && !used.has(f)) {
        out.push({ severity: "info", code: "unused-file", message: `${path.relative(deckDir, f)} is not used by the deck`, source: { file: f }, origin: "doctor" });
      }
    }
  }
  return out;
}

function listDir(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((n) => !n.startsWith("."))
    .map((n) => path.join(dir, n))
    .filter((f) => statSync(f).isFile());
}

export interface GlyphReport {
  family: string;
  chars: string[];
  /** data-index of the first slide where a missing glyph appears */
  slide: number;
}

/**
 * Characters each bundled family must draw (runs in the page, after ready()): text nodes of the
 * stage by the first family of their computed font-family. Families that are not bundled are
 * already reported by the renderer (`font-not-bundled`).
 */
export function collectUsedChars(): { families: string[]; chars: [string, number][] }[] {
  const bundled = new Set<string>();
  document.fonts.forEach((f) => bundled.add(f.family.replace(/^['"]|['"]$/g, "")));
  const stage = document.querySelector(".slider-stage");
  if (!stage) return [];
  const groups = new Map<string, Map<string, number>>();
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest(".notes, .is-step-clone") || !n.nodeValue?.trim()) continue;
    // the bundled families of the font-family list, in order (a bundled fallback counts)
    const families = getComputedStyle(el).fontFamily.split(",").map((f) => f.trim().replace(/^['"]|['"]$/g, ""));
    if (!bundled.has(families[0] ?? "")) continue;
    const key = families.filter((f) => bundled.has(f)).join(",");
    let g = groups.get(key);
    if (!g) groups.set(key, (g = new Map()));
    const slide = Number(el.closest<HTMLElement>(".slide")?.dataset.index ?? -1);
    for (const ch of n.nodeValue) if (!/[\s\p{Cc}\p{Cf}\p{M}]/u.test(ch) && !g.has(ch)) g.set(ch, slide);
  }
  return [...groups].map(([key, chars]) => ({ families: key.split(","), chars: [...chars] }));
}

/**
 * Which used characters no font file of their family has a glyph for (the browser then draws
 * them with some system font). Reads the cmap of every @font-face source in the deck CSS.
 * Comparing renderings in the page does not work: per-character system fallback depends on the
 * primary font, so "font, fallback" and "fallback" may draw a missing character differently.
 */
export function checkGlyphs(deck: CompiledDeck, used: { families: string[]; chars: [string, number][] }[]): GlyphReport[] {
  const filesOf = new Map<string, string[]>();
  for (const block of deck.css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const family = /font-family:\s*(['"]?)([^;'"]+)\1\s*;/.exec(block[1]!)?.[2]?.trim();
    if (!family) continue;
    for (const m of block[1]!.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
      const file = deck.assets[m[2]!];
      if (file) filesOf.set(family, [...(filesOf.get(family) ?? []), file]);
    }
  }
  const byFamily = new Map<string, GlyphReport>();
  for (const { families, chars } of used) {
    const fonts = families.flatMap((f) => filesOf.get(f) ?? []).map(openFont).filter((f): f is FontLike => !!f);
    if (!fonts.length) continue; // not ours to judge (no readable source)
    const missing = chars.filter(([ch]) => !fonts.some((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)!)));
    if (!missing.length) continue;
    const family = families[0]!;
    const r = byFamily.get(family) ?? { family, chars: [], slide: missing[0]![1] };
    for (const [c] of missing) if (!r.chars.includes(c)) r.chars.push(c);
    byFamily.set(family, r);
  }
  return [...byFamily.values()];
}

interface FontLike {
  hasGlyphForCodePoint(cp: number): boolean;
}

const fontCache = new Map<string, FontLike | null>();
function openFont(file: string): FontLike | null {
  if (!fontCache.has(file)) {
    let font: FontLike | null = null;
    try {
      const f = fontkit.openSync(file) as FontLike | { fonts: FontLike[] };
      font = "fonts" in f ? (f.fonts[0] ?? null) : f;
    } catch {
      font = null;
    }
    fontCache.set(file, font);
  }
  return fontCache.get(file)!;
}
